/**
 * ADR-002 Phase 02: Persistent Storage Layer
 * Connects Supabase PostgreSQL tables when configured, with seamless offline local storage fallback.
 */

import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { getSupabaseAdmin } from '../../lib/supabaseBackend';
import { handleGetCmsArticles } from '../../lib/cmsBackend';
import {
  RealKnowledgeDocument,
  DocumentChunk,
  DocumentApprovalStatus,
  RagUserFeedback,
  RagAnalyticsSummary
} from '../types/ragTypes';
import { documentRegistry } from '../knowledge/documentRegistry';
import { documentIngestion } from '../ingestion/documentIngestion';

/**
 * Custom Error Class for Database Persistence Operations
 */
export class PersistenceError extends Error {
  public statusCode: number;
  public code: 'PERSISTENCE_UNAVAILABLE' | 'DATABASE_REJECTED' | 'NETWORK_ERROR';
  public details?: { code?: string; message?: string; hint?: string };

  constructor(
    message: string,
    statusCode: number,
    code: 'PERSISTENCE_UNAVAILABLE' | 'DATABASE_REJECTED' | 'NETWORK_ERROR',
    details?: { code?: string; message?: string; hint?: string }
  ) {
    super(message);
    this.name = 'PersistenceError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class PersistentRagStore {
  private isSupabaseLive: boolean = false;
  private isStoreInitialized: boolean = false;
  private initPromise: Promise<void> | null = null;
  private localChunks: Map<string, DocumentChunk[]> = new Map(); // documentId -> DocumentChunk[]
  private localFeedbacks: RagUserFeedback[] = [];
  private localRetrievalLogs: Array<{
    query: string;
    evidenceFound: boolean;
    modelUsed: string;
    chunksRetrieved: number;
    chunksUsed: number;
    retrievalTimeMs: number;
    generationTimeMs: number;
    totalTimeMs: number;
    timestamp: string;
  }> = [];

  constructor() {
    this.isSupabaseLive = isSupabaseConfigured;
  }

  /**
   * Prefer privileged server-side service_role client on API routes so RLS never hides PENDING_REVIEW docs from Admin operations.
   */
  private getDbClient() {
    return getSupabaseAdmin() || supabase;
  }

  /**
   * Safe auto-initialization guard (idempotent)
   */
  public async ensureInitialized(): Promise<void> {
    if (this.isStoreInitialized) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        await this.initialize();
        this.isStoreInitialized = true;
      })();
    }
    await this.initPromise;
  }

  /**
   * Initialize store and sync with document registry
   */
  public async initialize(): Promise<void> {
    await documentRegistry.initialize();

    // In local mode, pre-generate chunks for all seed documents
    const allDocs = documentRegistry.getAllDocuments();
    for (const doc of allDocs) {
      if (!this.localChunks.has(doc.documentId)) {
        const chunks = documentIngestion.reprocessDocument(doc);
        this.localChunks.set(doc.documentId, chunks);
      }
    }

    // Attempt Supabase sync if configured
    if (this.isSupabaseLive) {
      try {
        const db = this.getDbClient();
        const { error } = await db
          .from('rag_documents')
          .select('document_id')
          .limit(1);

        if (error) {
          console.warn('[PersistentRagStore] Supabase table rag_documents not ready yet. Using local persistent store:', error.message);
          this.isSupabaseLive = false;
        }
      } catch (e) {
        this.isSupabaseLive = false;
      }
    }
    this.isStoreInitialized = true;
  }

  /**
   * Helper to strip internal administrative IDs from public outputs
   */
  private sanitizeForPublic(doc: RealKnowledgeDocument): RealKnowledgeDocument {
    const sanitized = { ...doc };
    delete sanitized.uploadedBy;
    delete sanitized.approverId;
    delete sanitized.rejectionReason;
    return sanitized;
  }

  /**
   * Retrieve all documents (with optional approval status filter and public privacy gate)
   */
  public async getDocuments(
    statusFilter?: DocumentApprovalStatus,
    publicOnly: boolean = false
  ): Promise<RealKnowledgeDocument[]> {
    await this.ensureInitialized();
    let dbDocs: RealKnowledgeDocument[] = [];

    if (this.isSupabaseLive) {
      try {
        const db = this.getDbClient();
        let query = db.from('rag_documents').select('*');
        if (publicOnly) {
          query = query.eq('approval_status', 'APPROVED').eq('is_allowed_for_rag', true);
        } else if (statusFilter) {
          query = query.eq('approval_status', statusFilter);
        }
        const { data, error } = await query;
        if (!error && data && data.length > 0) {
          dbDocs = data.map(this.mapDbToDocument);
        }
      } catch (err) {
        console.warn('[PersistentRagStore] Error fetching from Supabase, using local registry:', err);
      }
    }

    // Always retrieve base/seed documents from documentRegistry (46 total standard items)
    const seedDocs = documentRegistry.getAllDocuments(publicOnly ? 'APPROVED' : statusFilter);
    const dbMap = new Map(dbDocs.map(d => [d.documentId, d]));

    // Seamless Merge: start with seed documents overlaid by Supabase DB records if present
    const mergedMap = new Map<string, RealKnowledgeDocument>();

    for (const seed of seedDocs) {
      if (dbMap.has(seed.documentId)) {
        mergedMap.set(seed.documentId, dbMap.get(seed.documentId)!);
      } else {
        mergedMap.set(seed.documentId, seed);
      }
    }

    // Include any custom documents uploaded directly to Supabase that were not in seed
    for (const dbDoc of dbDocs) {
      if (!mergedMap.has(dbDoc.documentId)) {
        mergedMap.set(dbDoc.documentId, dbDoc);
      }
    }

    let finalDocs = Array.from(mergedMap.values()).filter(
      (d) => !(d.metadata && (d.metadata as any).deleted === true)
    );

    if (statusFilter) {
      finalDocs = finalDocs.filter(d => d.approvalStatus === statusFilter);
    }

    if (publicOnly) {
      return finalDocs
        .filter(d => d.approvalStatus === 'APPROVED' && d.isAllowedForRag === true)
        .map(d => this.sanitizeForPublic(d));
    }

    return finalDocs;
  }

  /**
   * Retrieve a single document by ID (with public privacy gate)
   */
  public async getDocumentById(
    docId: string,
    publicOnly: boolean = false
  ): Promise<RealKnowledgeDocument | undefined> {
    await this.ensureInitialized();
    let doc: RealKnowledgeDocument | undefined;

    if (this.isSupabaseLive) {
      try {
        const db = this.getDbClient();
        let query = db
          .from('rag_documents')
          .select('*')
          .eq('document_id', docId);

        if (publicOnly) {
          query = query.eq('approval_status', 'APPROVED').eq('is_allowed_for_rag', true);
        }

        const { data, error } = await query.maybeSingle();
        if (!error && data) {
          doc = this.mapDbToDocument(data);
          // Hydrate into in-memory documentRegistry on cold serverless instances so approve/reject/delete never miss custom docs
          documentRegistry.hydrateDocument(doc);
        }
      } catch (err) {
        // Fallback
      }
    }

    if (!doc) {
      doc = documentRegistry.getDocumentById(docId);
    }

    if (!doc) return undefined;

    if (publicOnly) {
      if (doc.approvalStatus !== 'APPROVED' || !doc.isAllowedForRag) {
        return undefined; // Hide unapproved document from public visitors
      }
      return this.sanitizeForPublic(doc);
    }

    return doc;
  }

  /**
   * Save a newly ingested document & its chunks
   */
  public async saveIngestedDocument(
    doc: RealKnowledgeDocument,
    chunks: DocumentChunk[]
  ): Promise<{ localSaved: boolean; remoteSaved: boolean; remoteError?: string }> {
    await this.ensureInitialized();
    documentRegistry.hydrateDocument(doc);
    this.localChunks.set(doc.documentId, chunks);

    if (!this.isSupabaseLive) {
      return {
        localSaved: true,
        remoteSaved: false,
        remoteError: 'Supabase STAGING chưa sẵn sàng hoặc bảng dữ liệu rag_documents chưa tồn tại'
      };
    }

    // 1. Insert or update document (auto-fallback if optional provenance columns are missing)
    try {
      const db = this.getDbClient();
      const baseRow = {
        document_id: doc.documentId,
        title: doc.title,
        description: doc.description,
        document_type: doc.documentType,
        category: doc.category,
        author: doc.author,
        publisher: doc.publisher,
        source_url: doc.sourceUrl,
        original_file_name: doc.originalFileName,
        mime_type: doc.mimeType,
        checksum: doc.checksum,
        file_size: doc.fileSize,
        approval_status: doc.approvalStatus,
        is_allowed_for_rag: doc.isAllowedForRag,
        version: doc.version,
        topics: doc.topics,
        content: doc.content,
        chunks_count: chunks.length,
        metadata: doc.metadata || {},
        updated_at: new Date().toISOString()
      };

      let { error: docError } = await db.from('rag_documents').upsert({
        ...baseRow,
        uploaded_by: doc.uploadedBy,
        uploaded_by_name: doc.uploadedByName
      }, { onConflict: 'document_id' });

      if (docError && /uploaded_by/i.test(docError.message || '')) {
        const retry = await db.from('rag_documents').upsert(baseRow, { onConflict: 'document_id' });
        docError = retry.error;
      }

      if (docError) {
        console.warn('[PersistentRagStore] Error upserting document to Supabase:', docError.message);
        return { localSaved: true, remoteSaved: false, remoteError: docError.message };
      }

      // 2. Insert chunks
      if (chunks.length > 0) {
        const dbChunks = chunks.map(c => ({
          chunk_id: c.id,
          document_id: c.documentId,
          document_title: c.documentTitle,
          content: c.content,
          section_or_page: c.sectionOrPage,
          topic: c.topic,
          source_status: c.sourceStatus,
          provenance_locator: c.provenanceLocator,
          token_estimate: c.tokenEstimate || 0,
          metadata: c.metadata || {}
        }));

        const { error: chunkError } = await db
          .from('rag_document_chunks')
          .upsert(dbChunks, { onConflict: 'chunk_id' });
        if (chunkError) {
          console.warn('[PersistentRagStore] Error upserting chunks to Supabase:', chunkError.message);
          return { localSaved: true, remoteSaved: false, remoteError: chunkError.message };
        }
      }

      return { localSaved: true, remoteSaved: true };
    } catch (err: any) {
      console.warn('[PersistentRagStore] Error writing to Supabase, saved locally:', err);
      return { localSaved: true, remoteSaved: false, remoteError: err?.message };
    }
  }

  /**
   * Sync all registered documents and chunks to remote Supabase database
   */
  public async syncAllToRemote(): Promise<{
    success: boolean;
    syncedDocs: number;
    syncedChunks: number;
    errors: string[];
  }> {
    const health = await this.checkStagingHealth();
    if (!health.isSupabaseLive) {
      return {
        success: false,
        syncedDocs: 0,
        syncedChunks: 0,
        errors: [`Supabase STAGING chưa sẵn sàng: ${health.error || 'Schema cache missing'}`]
      };
    }

    const allDocs = documentRegistry.getAllDocuments();
    let syncedDocs = 0;
    let syncedChunks = 0;
    const errors: string[] = [];

    for (const doc of allDocs) {
      let chunks = this.localChunks.get(doc.documentId);
      if (!chunks || chunks.length === 0) {
        chunks = documentIngestion.reprocessDocument(doc);
        this.localChunks.set(doc.documentId, chunks);
      }
      const res = await this.saveIngestedDocument(doc, chunks);
      if (res.remoteSaved) {
        syncedDocs++;
        syncedChunks += chunks.length;
      } else if (res.remoteError) {
        errors.push(`${doc.documentId}: ${res.remoteError}`);
      }
    }

    return {
      success: errors.length === 0,
      syncedDocs,
      syncedChunks,
      errors
    };
  }

  /**
   * Update document approval status (Four-Eyes governance)
   */
  public async updateDocumentStatus(
    docId: string,
    newStatus: DocumentApprovalStatus,
    operatorName: string,
    rejectionReason?: string,
    operatorId?: string,
    allowSelfApprove: boolean = false,
    skipRemote: boolean = false
  ): Promise<RealKnowledgeDocument> {
    await this.ensureInitialized();
    // Ensure custom document loaded from Supabase is hydrated in memory before status transition
    if (!documentRegistry.getDocumentById(docId)) {
      const remoteDoc = await this.getDocumentById(docId, false);
      if (remoteDoc) {
        documentRegistry.hydrateDocument(remoteDoc);
      }
    }
    let updatedDoc: RealKnowledgeDocument;

    if (newStatus === 'APPROVED') {
      updatedDoc = documentRegistry.approveDocument(docId, operatorName, operatorId, allowSelfApprove);
    } else if (newStatus === 'REJECTED') {
      updatedDoc = documentRegistry.rejectDocument(docId, operatorName, rejectionReason || 'Không đạt chuẩn', operatorId);
    } else if (newStatus === 'ARCHIVED') {
      updatedDoc = documentRegistry.archiveDocument(docId);
    } else {
      const doc = documentRegistry.getDocumentById(docId);
      if (!doc) throw new Error(`Document ${docId} not found`);
      doc.approvalStatus = newStatus;
      doc.isAllowedForRag = false;
      updatedDoc = doc;
    }

    // Update chunks status locally (or generate if missing)
    if (!this.localChunks.has(docId)) {
      const chunks = documentIngestion.reprocessDocument(updatedDoc);
      this.localChunks.set(docId, chunks);
    }
    const chunks = this.localChunks.get(docId) || [];
    for (const c of chunks) {
      c.sourceStatus = newStatus;
    }

    // Update Supabase if available (skip when browser is only syncing after server API already persisted)
    if (!skipRemote && this.isSupabaseLive) {
      const db = this.getDbClient();
      const { error: upDocErr } = await db
        .from('rag_documents')
        .upsert({
          document_id: updatedDoc.documentId,
          title: updatedDoc.title,
          description: updatedDoc.description,
          document_type: updatedDoc.documentType,
          category: updatedDoc.category,
          author: updatedDoc.author,
          publisher: updatedDoc.publisher,
          source_url: updatedDoc.sourceUrl,
          original_file_name: updatedDoc.originalFileName,
          mime_type: updatedDoc.mimeType,
          checksum: updatedDoc.checksum,
          file_size: updatedDoc.fileSize,
          approval_status: updatedDoc.approvalStatus,
          is_allowed_for_rag: updatedDoc.isAllowedForRag,
          version: updatedDoc.version,
          approved_by: updatedDoc.approvedBy,
          approved_at: updatedDoc.approvedAt,
          rejection_reason: updatedDoc.rejectionReason,
          topics: updatedDoc.topics,
          content: updatedDoc.content,
          chunks_count: chunks.length,
          metadata: updatedDoc.metadata || {},
          updated_at: updatedDoc.updatedAt
        }, { onConflict: 'document_id' });

      if (upDocErr) {
        throw new Error(`Không thể cập nhật trạng thái tài liệu trên Supabase: ${upDocErr.message}`);
      }

      if (chunks.length > 0) {
        const dbChunks = chunks.map(c => ({
          chunk_id: c.id,
          document_id: c.documentId,
          document_title: c.documentTitle,
          content: c.content,
          section_or_page: c.sectionOrPage,
          topic: c.topic,
          source_status: updatedDoc.approvalStatus,
          provenance_locator: c.provenanceLocator,
          token_estimate: c.tokenEstimate || 0,
          metadata: c.metadata || {}
        }));
        const { error: upChunkErr } = await db
          .from('rag_document_chunks')
          .upsert(dbChunks, { onConflict: 'chunk_id' });
        if (upChunkErr) {
          console.warn('[PersistentRagStore] Supabase chunk status update warning:', upChunkErr.message);
        }
      }
    }

    return updatedDoc;
  }

  /**
   * Delete document permanently from local chunks, documentRegistry, and remote Supabase tables
   */
  public async deleteDocument(docId: string, skipRemote: boolean = false): Promise<boolean> {
    await this.ensureInitialized();
    const existingSeedDoc = documentRegistry.getDocumentById(docId);
    this.localChunks.delete(docId);
    const removed = documentRegistry.deleteDocument(docId);

    if (!skipRemote && this.isSupabaseLive) {
      const client = this.getDbClient();
      const { error: chunkErr } = await client.from('rag_document_chunks').delete().eq('document_id', docId);
      if (chunkErr) {
        console.warn('[PersistentRagStore] Supabase chunks delete warning:', chunkErr.message);
      }
      try {
        await client.from('rag_document_versions').delete().eq('document_id', docId);
      } catch {}
      try {
        await client.from('rag_ingestion_jobs').delete().eq('document_id', docId);
      } catch {}
      // If the document is a built-in seed document, mark it ARCHIVED/soft-deleted tombstone in metadata,
      // or hard-delete custom DOC-REAL-* documents cleanly from rag_documents.
      const isSeedDoc = !docId.startsWith('DOC-REAL-');
      if (isSeedDoc) {
        const seedDoc = existingSeedDoc;
        await client.from('rag_documents').upsert({
          document_id: docId,
          title: seedDoc?.title || docId,
          document_type: seedDoc?.documentType || 'article',
          author: seedDoc?.author || 'Hệ thống',
          original_file_name: seedDoc?.originalFileName || `${docId.toLowerCase()}.md`,
          mime_type: seedDoc?.mimeType || 'text/markdown',
          checksum: seedDoc?.checksum || `deleted-${docId}`,
          file_size: seedDoc?.fileSize || 1,
          approval_status: 'ARCHIVED',
          is_allowed_for_rag: false,
          version: seedDoc?.version || 1,
          content: seedDoc?.content || '[Đã xóa]',
          chunks_count: 0,
          metadata: { ...(seedDoc?.metadata || {}), deleted: true, deletedAt: new Date().toISOString() },
          updated_at: new Date().toISOString()
        }, { onConflict: 'document_id' });
      } else {
        const { error: docErr } = await client.from('rag_documents').delete().eq('document_id', docId);
        if (docErr) {
          throw new Error(`Lỗi xóa tài liệu trên Supabase: ${docErr.message}`);
        }
      }
    }

    return removed;
  }

  /**
   * Strip markdown images/video tags/alignment wrappers from CMS articles for clean RAG indexing
   */
  private stripCmsMarkup(raw: string): string {
    return (raw || '')
      .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
      .replace(/\[VIDEO:[^\]]+\]/gi, ' ')
      .replace(/\[\/?(left|center|right|justify)\]/gi, '\n')
      .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Get all approved chunks for retrieval indexing:
   * Automatically merges:
   *   1) Approved RAG documents (45 built-in corpus + custom uploaded rag_documents)
   *   2) ALL published CMS articles from the website (Auto-Sync CMS -> Chatbot, zero double-entry!)
   */
  public async getAllApprovedChunks(): Promise<DocumentChunk[]> {
    const approvedDocs = await this.getDocuments('APPROVED', true);
    const result: DocumentChunk[] = [];
    const seenTitles = new Set<string>();

    for (const doc of approvedDocs) {
      documentRegistry.hydrateDocument(doc);
      seenTitles.add((doc.title || '').trim().toLowerCase());
      let chunks = this.localChunks.get(doc.documentId);
      if (!chunks || chunks.length === 0) {
        chunks = documentIngestion.reprocessDocument(doc);
        this.localChunks.set(doc.documentId, chunks);
      }
      result.push(...chunks);
    }

    // Auto-Sync published CMS articles directly into Chatbot knowledge base
    if (this.isSupabaseLive) {
      try {
        const cmsRes = await handleGetCmsArticles({ publishedOnly: true });
        if (cmsRes.success && Array.isArray(cmsRes.articles)) {
          for (const art of cmsRes.articles) {
            if (!art || art.status !== 'published') continue;
            const cleanBody = this.stripCmsMarkup(art.content || '');
            const combinedText = [art.title, art.summary, cleanBody, art.references ? `Nguồn tham khảo: ${art.references}` : '']
              .filter(Boolean)
              .join('\n\n')
              .trim();
            if (combinedText.length < 40) continue;

            const cmsDocId = `CMS-${art.id || art.slug}`;
            const dateStr = (art.updated_at || art.created_at || '2026-11-30').slice(0, 10);
            const deepLink = `/?tu-lieu=${encodeURIComponent(art.id || art.slug)}#resources`;

            const cmsDoc: RealKnowledgeDocument = {
              documentId: cmsDocId,
              title: art.title,
              description: art.summary || '',
              documentType: art.category === 'book' ? 'book' : 'article',
              category: art.topic || 'Không gian văn hóa Hồ Chí Minh',
              author: art.author_name || 'Ban Biên Tập THCS Nguyễn Trung Trực',
              publisher: 'Bài viết đã duyệt 4 mắt trên Website Trường THCS Nguyễn Trung Trực',
              sourceUrl: deepLink,
              originalFileName: `${art.slug || cmsDocId}.md`,
              mimeType: 'text/markdown',
              checksum: `cms-${cmsDocId}-${dateStr}`,
              fileSize: combinedText.length,
              createdAt: art.created_at || dateStr,
              updatedAt: art.updated_at || dateStr,
              approvalStatus: 'APPROVED',
              isAllowedForRag: true,
              version: 1,
              topics: [art.topic || 'Không gian văn hóa Hồ Chí Minh', art.category || 'article'].filter(Boolean),
              content: combinedText,
              chunksCount: 0,
              metadata: {
                dateOrEra: dateStr,
                sourceType: 'cms_article',
                articleId: art.id || art.slug
              }
            };

            const cached = this.localChunks.get(cmsDocId);
            const cachedUpdatedAt = cached?.[0]?.metadata?.updatedAt;
            let cmsChunks = cached;
            if (!cmsChunks || cmsChunks.length === 0 || cachedUpdatedAt !== cmsDoc.updatedAt) {
              cmsChunks = documentIngestion.reprocessDocument(cmsDoc).map((c) => ({
                ...c,
                metadata: {
                  ...(c.metadata || {}),
                  sourceUrl: deepLink,
                  sourceType: 'cms_article',
                  updatedAt: cmsDoc.updatedAt
                }
              }));
              this.localChunks.set(cmsDocId, cmsChunks);
            }
            result.push(...cmsChunks);
          }
        }
      } catch (cmsSyncErr) {
        console.warn('[PersistentRagStore] CMS auto-sync warning:', cmsSyncErr);
      }
    }

    return result;
  }

  /**
   * Get chunks for a specific document
   */
  public getChunksByDocumentId(docId: string): DocumentChunk[] {
    if (!this.localChunks.has(docId)) {
      const doc = documentRegistry.getDocumentById(docId);
      if (doc) {
        const chunks = documentIngestion.reprocessDocument(doc);
        this.localChunks.set(docId, chunks);
      }
    }
    return this.localChunks.get(docId) || [];
  }

  /**
   * Log retrieval query telemetry
   */
  public async logRetrieval(log: {
    query: string;
    evidenceFound: boolean;
    modelUsed: string;
    chunksRetrieved: number;
    chunksUsed: number;
    retrievalTimeMs: number;
    generationTimeMs: number;
    totalTimeMs: number;
  }): Promise<void> {
    const timestamp = new Date().toISOString();
    this.localRetrievalLogs.unshift({
      ...log,
      timestamp
    });
    if (this.localRetrievalLogs.length > 200) {
      this.localRetrievalLogs.pop();
    }

    if (this.isSupabaseLive) {
      try {
        await supabase.from('rag_retrieval_logs').insert([{ ...log, created_at: timestamp }]);
      } catch (e) {
        // Non-blocking telemetry
      }
    }
  }

  /**
   * Phase 04: Save user feedback on answer quality
   * Strictly enforces real persistence into Supabase public.rag_user_feedback.
   * Does NOT swallow errors or treat in-memory storage as persistence.
   */
  public async saveFeedback(feedback: RagUserFeedback): Promise<void> {
    // 1. Verify privileged Supabase Admin client availability
    const supabaseAdmin = getSupabaseAdmin();
    if (!supabaseAdmin) {
      console.warn('[PersistentStore] Supabase Admin Client is unavailable (missing credentials). Rejecting persistent feedback save.');
      throw new PersistenceError(
        'Dịch vụ lưu trữ cơ sở dữ liệu tạm thời chưa sẵn sàng (Chưa cấu hình Supabase Admin).',
        503,
        'PERSISTENCE_UNAVAILABLE'
      );
    }

    // 2. Perform INSERT into public.rag_user_feedback
    let insertResult: { data: any; error: any };
    try {
      insertResult = await supabaseAdmin.from('rag_user_feedback').insert([{
        id: feedback.id,
        query: feedback.query,
        answer_snippet: feedback.answerSnippet,
        is_helpful: feedback.isHelpful,
        category: feedback.category,
        comment: feedback.comment,
        user_role: feedback.userRole,
        created_at: feedback.createdAt
      }]);
    } catch (netErr: any) {
      console.error('[PersistentStore] Network/connection exception during feedback insert:', netErr?.message || netErr);
      throw new PersistenceError(
        'Lỗi kết nối mạng khi gửi dữ liệu phản hồi tới cơ sở dữ liệu.',
        500,
        'NETWORK_ERROR',
        { message: netErr?.message }
      );
    }

    // 3. Inspect database response error (Mandatory error check)
    if (insertResult.error) {
      const dbErr = insertResult.error;
      console.error(`[PersistentStore] Supabase INSERT rejected: code=${dbErr.code}, message=${dbErr.message}, hint=${dbErr.hint || 'none'}`);
      throw new PersistenceError(
        'Cơ sở dữ liệu từ chối lưu phản hồi.',
        502,
        'DATABASE_REJECTED',
        {
          code: dbErr.code,
          message: dbErr.message,
          hint: dbErr.hint
        }
      );
    }

    // 4. ONLY UPON CONFIRMED INSERT: Update local in-memory cache marked as persisted: true
    const persistedRecord: RagUserFeedback = {
      ...feedback,
      persisted: true
    };
    this.localFeedbacks.unshift(persistedRecord);
    if (this.localFeedbacks.length > 200) {
      this.localFeedbacks.pop();
    }
  }

  /**
   * Phase 04: Operational Analytics Summary for Pilot Dashboard
   */
  public async getAnalytics(): Promise<RagAnalyticsSummary> {
    const allDocs = await this.getDocuments(undefined, false);
    const approvedDocs = allDocs.filter(d => d.approvalStatus === 'APPROVED');
    const pendingDocs = allDocs.filter(d => d.approvalStatus === 'PENDING_REVIEW');
    const rejectedDocs = allDocs.filter(d => d.approvalStatus === 'REJECTED');
    const archivedDocs = allDocs.filter(d => d.approvalStatus === 'ARCHIVED');

    let totalChunks = 0;
    for (const doc of approvedDocs) {
      const chunks = this.getChunksByDocumentId(doc.documentId);
      totalChunks += chunks.length || doc.chunksCount || 0;
    }

    const totalLogged = this.localRetrievalLogs.length;
    const evidenceFoundCount = this.localRetrievalLogs.filter(l => l.evidenceFound).length;
    const fallbackCount = totalLogged - evidenceFoundCount;
    const evidenceRatePercent = totalLogged > 0 ? Math.round((evidenceFoundCount / totalLogged) * 100) : 100;

    const ungroundedQueries = this.localRetrievalLogs
      .filter(l => !l.evidenceFound)
      .slice(0, 15)
      .map(l => ({ query: l.query, timestamp: l.timestamp }));

    let totalFeedback = this.localFeedbacks.length;
    let helpfulCount = this.localFeedbacks.filter(f => f.isHelpful).length;
    let recentComments = this.localFeedbacks
      .filter(f => f.comment && f.comment.trim().length > 0)
      .slice(0, 10)
      .map(f => ({
        comment: f.comment!,
        isHelpful: f.isHelpful,
        category: f.category,
        createdAt: f.createdAt
      }));

    let isPersistedSource = false;
    let analyticsDataSource: 'supabase_persistent' | 'local_in_memory_unpersisted' = 'local_in_memory_unpersisted';

    // If server-side service_role client is active, query remote statistics securely
    const supabaseAdmin = getSupabaseAdmin();
    if (supabaseAdmin) {
      try {
        const { data: remoteData, error: remoteErr, count } = await supabaseAdmin
          .from('rag_user_feedback')
          .select('is_helpful, comment, category, created_at', { count: 'exact' })
          .order('created_at', { ascending: false })
          .limit(20);

        if (remoteErr) {
          console.warn('[PersistentStore] Remote feedback analytics query returned error:', remoteErr.message);
        } else if (typeof count === 'number') {
          totalFeedback = count;
          isPersistedSource = true;
          analyticsDataSource = 'supabase_persistent';
          if (remoteData && remoteData.length > 0) {
            helpfulCount = remoteData.filter((r: any) => r.is_helpful).length;
            recentComments = remoteData
              .filter((r: any) => r.comment && r.comment.trim().length > 0)
              .slice(0, 10)
              .map((r: any) => ({
                comment: r.comment,
                isHelpful: r.is_helpful,
                category: r.category,
                createdAt: r.created_at
              }));
          } else {
            helpfulCount = 0;
            recentComments = [];
          }
        }
      } catch (e: any) {
        console.warn('[PersistentStore] Remote feedback analytics query exception:', e?.message);
      }
    }

    const unhelpfulCount = totalFeedback - helpfulCount;
    const satisfactionRatePercent = totalFeedback > 0 ? Math.round((helpfulCount / totalFeedback) * 100) : 100;

    const health = await this.checkStagingHealth();

    return {
      documents: {
        total: allDocs.length,
        approved: approvedDocs.length,
        pending: pendingDocs.length,
        rejected: rejectedDocs.length,
        archived: archivedDocs.length
      },
      totalChunks,
      queries: {
        totalLogged,
        evidenceFoundCount,
        fallbackCount,
        evidenceRatePercent
      },
      ungroundedQueries,
      feedback: {
        total: totalFeedback,
        helpfulCount,
        unhelpfulCount,
        satisfactionRatePercent,
        recentComments,
        dataSource: analyticsDataSource,
        isPersisted: isPersistedSource
      },
      databaseHealth: {
        status: health.status,
        isSupabaseLive: health.isSupabaseLive
      }
    };
  }

  /**
   * Health and connectivity status for Staging operations
   */
  public async checkStagingHealth(): Promise<{
    status: 'healthy' | 'degraded' | 'offline';
    isSupabaseLive: boolean;
    error?: string;
  }> {
    if (!this.isSupabaseLive) {
      return {
        status: 'degraded',
        isSupabaseLive: false,
        error: 'Cơ sở dữ liệu đám mây Supabase chưa được cấu hình hoặc bảng dữ liệu chưa sẵn sàng.'
      };
    }

    try {
      const { error } = await supabase.from('rag_documents').select('document_id').limit(1);
      if (error) {
        return {
          status: 'degraded',
          isSupabaseLive: false,
          error: `Lỗi truy vấn bảng rag_documents: ${error.message}`
        };
      }
      return {
        status: 'healthy',
        isSupabaseLive: true
      };
    } catch (e: any) {
      return {
        status: 'offline',
        isSupabaseLive: false,
        error: e?.message || 'Lỗi kết nối Supabase'
      };
    }
  }

  public isDatabaseConnected(): boolean {
    return this.isSupabaseLive;
  }

  private mapDbToDocument(data: any): RealKnowledgeDocument {
    return {
      documentId: data.document_id,
      title: data.title,
      description: data.description,
      documentType: data.document_type,
      category: data.category,
      author: data.author,
      publisher: data.publisher,
      sourceUrl: data.source_url,
      originalFileName: data.original_file_name,
      mimeType: data.mime_type,
      checksum: data.checksum,
      fileSize: Number(data.file_size || 0),
      createdAt: data.created_at,
      updatedAt: data.updated_at,
      approvalStatus: data.approval_status,
      isAllowedForRag: data.is_allowed_for_rag,
      version: data.version,
      uploadedBy: data.uploaded_by,
      uploadedByName: data.uploaded_by_name,
      approvedBy: data.approved_by,
      approverId: data.approver_id,
      approvedAt: data.approved_at,
      rejectionReason: data.rejection_reason,
      topics: data.topics || [],
      content: data.content,
      chunksCount: data.chunks_count || 0,
      metadata: data.metadata || {}
    };
  }
}

// Global Singleton Persistent Store
export const persistentRagStore = new PersistentRagStore();
