/**
 * ADR-002: AI Provider Layer Abstraction
 * Supports Local Grounded Fallback, Google Gemini API, and extensible custom LLM endpoints.
 */

import { IAIProvider, ScoredChunk, RagCitation, RagChatTurn } from '../types/ragTypes';
import { LocalGroundedEngine } from '../engine/localGroundedEngine';
import { RAG_SYSTEM_PROMPT, buildUserPrompt } from '../engine/promptTemplates';

/**
 * Local Grounded Provider (Zero external dependencies, 100% offline DEV mode)
 */
export class LocalGroundedProvider implements IAIProvider {
  public providerName = 'Local Grounded Engine (Offline DEV)';
  private engine: LocalGroundedEngine;

  constructor() {
    this.engine = new LocalGroundedEngine();
  }

  public async isAvailable(): Promise<boolean> {
    return true; // Always available
  }

  public async generateGroundedAnswer(
    query: string,
    contextChunks: ScoredChunk[]
  ): Promise<{
    answer: string;
    modelUsed: string;
    citations: RagCitation[];
  }> {
    const res = this.engine.synthesize(query, contextChunks);
    return {
      answer: res.answer,
      modelUsed: res.modelUsed,
      citations: res.citations
    };
  }
}

function resolveGeminiApiKey(explicitKey?: string): string {
  if (explicitKey && explicitKey.trim().length > 10) return explicitKey.trim();
  try {
    const procEnv = (globalThis as any).process?.env;
    if (procEnv?.GEMINI_API_KEY) return String(procEnv.GEMINI_API_KEY).trim();
    if (procEnv?.GOOGLE_AI_API_KEY) return String(procEnv.GOOGLE_AI_API_KEY).trim();
    if (procEnv?.VITE_GEMINI_API_KEY) return String(procEnv.VITE_GEMINI_API_KEY).trim();
  } catch {}
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GEMINI_API_KEY) {
      return String((import.meta as any).env.VITE_GEMINI_API_KEY).trim();
    }
  } catch {}
  return '';
}

/**
 * Google Gemini Provider Adapter (Gemini 2.5 Flash with automatic fallback to 2.0 Flash)
 */
export class GeminiProvider implements IAIProvider {
  public providerName = 'Google Gemini 2.5 Flash';
  private explicitApiKey?: string;
  private model: string;

  constructor(apiKey?: string, model?: string) {
    this.explicitApiKey = apiKey;
    const envModel = (globalThis as any).process?.env?.GEMINI_MODEL;
    this.model = model || envModel || 'gemini-2.5-flash';
  }

  public async isAvailable(): Promise<boolean> {
    const key = resolveGeminiApiKey(this.explicitApiKey);
    return Boolean(key && key.length > 10);
  }

  public async generateGroundedAnswer(
    query: string,
    contextChunks: ScoredChunk[],
    options?: {
      history?: RagChatTurn[];
      userRole?: 'student' | 'teacher' | 'guest';
    }
  ): Promise<{
    answer: string;
    modelUsed: string;
    citations: RagCitation[];
  }> {
    const apiKey = resolveGeminiApiKey(this.explicitApiKey);
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    // Build context snippet
    const contextSnippet = contextChunks
      .map((sc, idx) => `[${idx + 1}] Nguồn: ${sc.chunk.documentTitle} (${sc.chunk.sectionOrPage})\nNội dung: ${sc.chunk.content}`)
      .join('\n\n');

    const historyText =
      Array.isArray(options?.history) && options!.history.length > 0
        ? options!.history
            .slice(-6)
            .map((h) => `${h.role === 'user' ? 'Người hỏi' : 'Trợ lý'}: ${h.text.slice(0, 350)}`)
            .join('\n')
        : undefined;

    const promptText = buildUserPrompt(query, contextSnippet, {
      historyText,
      userRole: options?.userRole
    });

    const candidateModels = Array.from(
      new Set([this.model, 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'])
    );
    let candidateText = '';
    let usedModel = this.model;
    let lastErr = '';

    for (const modelName of candidateModels) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
      const generationConfig: Record<string, any> = {
        temperature: 0.25,
        maxOutputTokens: 2048
      };
      if (modelName.startsWith('gemini-2.5')) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: RAG_SYSTEM_PROMPT }]
          },
          contents: [
            { role: 'user', parts: [{ text: promptText }] }
          ],
          generationConfig
        })
      });

      if (response.ok) {
        const data = await response.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        candidateText = parts
          .filter((p: any) => typeof p?.text === 'string' && !p?.thought)
          .map((p: any) => p.text)
          .join('')
          .trim();
        usedModel = modelName;
        if (candidateText) break;
        lastErr = `${modelName}: Empty text (finishReason=${data.candidates?.[0]?.finishReason || 'unknown'})`;
      } else {
        let detail = '';
        try {
          const errJson = await response.json();
          detail = errJson?.error?.message ? ` - ${String(errJson.error.message).slice(0, 140)}` : '';
        } catch {}
        lastErr = `${modelName}: HTTP ${response.status}${detail}`;
        if (response.status === 401 || response.status === 403) {
          break; // Invalid API key, don't retry other models
        }
      }
    }

    if (!candidateText.trim()) {
      throw new Error(`Gemini API error: ${lastErr || 'Empty response'}`);
    }

    // Generate citations matching context chunks
    const citations: RagCitation[] = contextChunks.map((sc, idx) => ({
      citationId: `[${idx + 1}]`,
      chunkId: sc.chunk.id,
      documentId: sc.chunk.documentId,
      documentTitle: sc.chunk.documentTitle,
      authorOrSource: (sc.chunk.metadata?.authorOrSource as string) || 'Tư liệu Không gian Văn hóa HCM',
      dateOrEra: (sc.chunk.metadata?.dateOrEra as string) || 'Tư liệu chính thống',
      sectionOrPage: sc.chunk.sectionOrPage,
      snippet: sc.chunk.content.substring(0, 180) + '...',
      confidenceScore: sc.score,
      verificationStatus: sc.chunk.sourceStatus === 'APPROVED' ? 'VERIFIED' : 'CAUTION',
      sourceUrl: (sc.chunk.metadata?.sourceUrl as string) || undefined
    }));

    return {
      answer: candidateText.trim(),
      modelUsed: `Google Gemini (${usedModel})`,
      citations
    };
  }
}
