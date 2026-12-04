/**
 * ADR-002: RAG Answer Engine Orchestrator
 * Connects Retrieval Engine, Evidence Verification, AI Provider, and Telemetry.
 */

import {
  IRetrievalEngine,
  IAIProvider,
  RagAnswerResponse,
  RetrievalQuery,
  RagCitation
} from '../types/ragTypes';
import { GeminiProvider } from '../providers/aiProvider';
import { LocalGroundedEngine } from './localGroundedEngine';

export interface AnswerEngineOptions {
  retrievalEngine: IRetrievalEngine;
  primaryProvider?: IAIProvider;
  geminiApiKey?: string;
  minEvidenceScore?: number;
}

export class AnswerEngine {
  private retrievalEngine: IRetrievalEngine;
  private primaryProvider?: IAIProvider;
  private localEngine: LocalGroundedEngine;
  private minEvidenceScore: number;

  constructor(options: AnswerEngineOptions) {
    this.retrievalEngine = options.retrievalEngine;
    this.localEngine = new LocalGroundedEngine();
    this.minEvidenceScore = options.minEvidenceScore ?? 0.25;

    if (options.primaryProvider) {
      this.primaryProvider = options.primaryProvider;
    } else if (options.geminiApiKey) {
      this.primaryProvider = new GeminiProvider(options.geminiApiKey);
    }
  }

  /**
   * Process user question through full RAG pipeline
   */
  public async answerQuestion(query: string, options?: Partial<RetrievalQuery>): Promise<RagAnswerResponse> {
    const startTime = Date.now();
    const cleanQuery = (query || '').trim();

    if (!cleanQuery) {
      return {
        query: '',
        answer: 'Vui lòng nhập câu hỏi để tìm kiếm và giải đáp từ kho tư liệu Không gian Văn hóa Hồ Chí Minh.',
        citations: [],
        evidenceFound: false,
        conflictDetected: false,
        modelUsed: 'None',
        metrics: {
          retrievalTimeMs: 0,
          generationTimeMs: 0,
          totalTimeMs: 0,
          chunksEvaluated: 0,
          chunksRetrieved: 0,
          chunksUsedInAnswer: 0
        },
        governanceNotice: 'ADR-002 Phase 01: Chế độ RAG Thực nghiệm nội bộ',
        timestamp: new Date().toISOString()
      };
    }

    // Step 1: Retrieval (expand common Vietnamese historical intents + enrich short follow-ups)
    const retrievalStart = Date.now();
    const expandHistoricalQuery = (q: string): string => {
      const lower = q.toLowerCase();
      const extras: string[] = [];
      if (/ng[aà]y sinh|sinh nh[aậ]t|sinh n[aă]m|sinh ra/.test(lower)) {
        extras.push('tiểu sử Chủ tịch Hồ Chí Minh sinh ngày 19/5/1890 Kim Liên Nam Đàn Nghệ An');
      }
      if (/ng[aà]y m[aấ]t|qua đ[oờ]i|t[ừu] tr[aầ]n/.test(lower)) {
        extras.push('tiểu sử Chủ tịch Hồ Chí Minh qua đời 2/9/1969 Di chúc');
      }
      if (/t[eê]n th[aậ]t|t[eê]n g[oọ]i|b[uú]t danh|t[eê]n kh[aá]c/.test(lower)) {
        extras.push('Nguyễn Sinh Cung Nguyễn Tất Thành Nguyễn Ái Quốc Hồ Chí Minh tiểu sử');
      }
      if (/qu[eê] qu[aá]n|qu[eê] h[uư][oơ]ng|l[aà]ng sen/.test(lower)) {
        extras.push('Làng Sen Hoàng Trù Kim Liên Nam Đàn Nghệ An tiểu sử');
      }
      if (/t[iì]m đ[uư][oờ]ng c[uứ]u n[uư][oớ]c|b[eế]n nh[aà] r[oồ]ng|1911/.test(lower)) {
        extras.push('5/6/1911 Bến Nhà Rồng ra đi tìm đường cứu nước Nguyễn Tất Thành');
      }
      if (/qu[oố]c kh[aá]nh|2\/9|tuy[eê]n ng[oô]n/.test(lower)) {
        extras.push('Tuyên ngôn Độc lập 2/9/1945 Quảng trường Ba Đình khai sinh nước Việt Nam Dân chủ Cộng hòa');
      }
      if (/đ[iị]a ch[iỉ]|tr[uư][oờ]ng.*ở đ[aâ]u/.test(lower)) {
        extras.push('Trường THCS Nguyễn Trung Trực 364 Đường Lê Thị Riêng Phường Thới An');
      }
      return extras.length > 0 ? `${q} ${extras.join(' ')}` : q;
    };

    let effectiveRetrievalQuery = expandHistoricalQuery(cleanQuery);
    if (Array.isArray(options?.history) && options!.history.length > 0 && cleanQuery.split(/\s+/).length <= 12) {
      const lastUserTurn = [...options!.history].reverse().find((h) => h.role === 'user');
      if (lastUserTurn?.text) {
        effectiveRetrievalQuery = `${lastUserTurn.text} ${effectiveRetrievalQuery}`;
      }
    }

    let retrievedChunks = await this.retrievalEngine.retrieve({
      query: effectiveRetrievalQuery,
      topK: options?.topK || 6,
      categoryFilter: options?.categoryFilter,
      topicFilter: options?.topicFilter,
      minScore: options?.minScore || 0.15
    });
    const retrievalTimeMs = Date.now() - retrievalStart;

    const allChunksCount = this.retrievalEngine.getAllChunks().length;

    // Step 2: Check primary cloud provider availability first
    const primaryAvailable = this.primaryProvider ? await this.primaryProvider.isAvailable() : false;
    const topScore = retrievedChunks.length > 0 ? retrievedChunks[0].score : 0;
    const evidenceFound = retrievedChunks.length > 0 && topScore >= this.minEvidenceScore;

    // Only short-circuit when NO cloud LLM is available and evidence is absent
    if (!evidenceFound && !primaryAvailable) {
      const fallbackResult = this.localEngine.synthesize(cleanQuery, []);
      const totalTimeMs = Date.now() - startTime;

      return {
        query: cleanQuery,
        answer: fallbackResult.answer,
        citations: [],
        evidenceFound: false,
        conflictDetected: false,
        modelUsed: fallbackResult.modelUsed,
        metrics: {
          retrievalTimeMs,
          generationTimeMs: 0,
          totalTimeMs,
          chunksEvaluated: allChunksCount,
          chunksRetrieved: 0,
          chunksUsedInAnswer: 0
        },
        governanceNotice: 'ADR-002 Phase 01: Không tìm thấy bằng chứng phù hợp trong kho tư liệu đã duyệt',
        timestamp: new Date().toISOString()
      };
    }

    // Step 3: Generation
    const genStart = Date.now();
    let answerText = '';
    let modelName = '';
    let citations: RagCitation[] = [];
    let providerErrorNotice = '';

    // Check if primary cloud provider is available
    let usedProvider = false;
    if (this.primaryProvider && primaryAvailable) {
      try {
        const cloudRes = await this.primaryProvider.generateGroundedAnswer(cleanQuery, retrievedChunks, {
          history: options?.history,
          userRole: options?.userRole
        });
        answerText = cloudRes.answer;
        modelName = cloudRes.modelUsed;
        citations = cloudRes.citations;
        usedProvider = true;
      } catch (err: any) {
        providerErrorNotice = err?.message ? String(err.message).slice(0, 180) : 'Provider error';
        console.warn('[RAG AnswerEngine] Primary provider error, falling back to local grounded engine:', providerErrorNotice);
      }
    }

    // Fallback to deterministic local grounded engine
    let finalEvidenceFound = retrievedChunks.length > 0;
    if (!usedProvider) {
      const localRes = this.localEngine.synthesize(cleanQuery, retrievedChunks);
      answerText = localRes.answer;
      modelName = localRes.modelUsed;
      citations = localRes.citations;
      finalEvidenceFound = localRes.evidenceFound;
    }

    const generationTimeMs = Date.now() - genStart;
    const totalTimeMs = Date.now() - startTime;

    return {
      query: cleanQuery,
      answer: answerText,
      citations,
      evidenceFound: finalEvidenceFound,
      conflictDetected: false,
      modelUsed: modelName,
      metrics: {
        retrievalTimeMs,
        generationTimeMs,
        totalTimeMs,
        chunksEvaluated: allChunksCount,
        chunksRetrieved: retrievedChunks.length,
        chunksUsedInAnswer: citations.length
      },
      governanceNotice: providerErrorNotice
        ? `Chế độ dự phòng nội bộ (Gemini tạm gián đoạn: ${providerErrorNotice})`
        : 'Dữ liệu trích xuất có căn cứ từ kho tư liệu & bài viết đã duyệt của Không gian Văn hóa Hồ Chí Minh – THCS Nguyễn Trung Trực',
      timestamp: new Date().toISOString()
    };
  }
}
