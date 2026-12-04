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

let cachedWorkingGeminiModel: string | null = null;

async function discoverFlashModels(apiKey: string): Promise<string[]> {
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    if (!res.ok) return [];
    const data = await res.json();
    const models: any[] = Array.isArray(data?.models) ? data.models : [];
    const flashNames = models
      .filter((m) => {
        const name = String(m?.name || '').replace(/^models\//, '');
        const methods: string[] = Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        return (
          methods.includes('generateContent') &&
          /^gemini-.*flash/i.test(name) &&
          !/(tts|image|audio|live|embedding|vision|001)/i.test(name)
        );
      })
      .map((m) => String(m.name).replace(/^models\//, ''));

    // Prefer newest stable flash models first
    flashNames.sort((a, b) => {
      const aLite = a.includes('lite') ? 1 : 0;
      const bLite = b.includes('lite') ? 1 : 0;
      if (aLite !== bLite) return aLite - bLite;
      return b.localeCompare(a);
    });
    return flashNames.slice(0, 3);
  } catch {
    return [];
  }
}

/**
 * Google Gemini Provider Adapter (Self-healing Gemini Flash with auto-discovery)
 */
export class GeminiProvider implements IAIProvider {
  public providerName = 'Google Gemini Flash';
  private explicitApiKey?: string;
  private model: string;

  constructor(apiKey?: string, model?: string) {
    this.explicitApiKey = apiKey;
    const envModel = (globalThis as any).process?.env?.GEMINI_MODEL;
    this.model = model || envModel || 'gemini-flash-latest';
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

    // Select at most 2 distinct highest-scoring sources so citations stay concise and never duplicate the same article
    const selectedChunks: ScoredChunk[] = [];
    const seenDocIds = new Set<string>();
    for (const sc of contextChunks) {
      if (seenDocIds.has(sc.chunk.documentId)) continue;
      seenDocIds.add(sc.chunk.documentId);
      selectedChunks.push(sc);
      if (selectedChunks.length >= 2) break;
    }

    // Build concise context snippet from the top 1-2 unique sources
    const contextSnippet = selectedChunks
      .map(
        (sc, idx) =>
          `[${idx + 1}] Nguồn: ${sc.chunk.documentTitle} (${sc.chunk.sectionOrPage})\nNội dung: ${sc.chunk.content.slice(0, 1000)}`
      )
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

    const initialModels = Array.from(
      new Set(
        [cachedWorkingGeminiModel, this.model, 'gemini-flash-latest', 'gemini-flash-lite-latest'].filter(
          (m): m is string => Boolean(m)
        )
      )
    );
    let candidateText = '';
    let usedModel = this.model;
    const errors: string[] = [];
    let authFailed = false;

    const tryModel = async (modelName: string): Promise<boolean> => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
      const generationConfig: Record<string, any> = {
        temperature: 0.25,
        maxOutputTokens: 1200
      };
      // Disable hidden thinking tokens on Gemini 2.5 Flash so responses stay fast (~1.5-2.5s)
      if (/^gemini-2\.5-flash/i.test(modelName) && !/lite/i.test(modelName)) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);

      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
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
      } catch (fetchErr: any) {
        errors.push(`${modelName}: ${fetchErr?.name === 'AbortError' ? 'timeout 12s' : fetchErr?.message || 'network error'}`);
        return false;
      } finally {
        clearTimeout(timeoutId);
      }

      if (response.ok) {
        const data = await response.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        const text = parts
          .filter((p: any) => typeof p?.text === 'string' && !p?.thought)
          .map((p: any) => p.text)
          .join('')
          .trim();
        if (text) {
          candidateText = text;
          usedModel = modelName;
          cachedWorkingGeminiModel = modelName;
          return true;
        }
        errors.push(`${modelName}: empty (${data.candidates?.[0]?.finishReason || 'unknown'})`);
        return false;
      }

      let detail = '';
      try {
        const errJson = await response.json();
        detail = errJson?.error?.message ? ` - ${String(errJson.error.message).slice(0, 100)}` : '';
      } catch {}
      errors.push(`${modelName}: HTTP ${response.status}${detail}`);
      if (response.status === 401 || response.status === 403) {
        authFailed = true;
      }
      return false;
    };

    for (const modelName of initialModels) {
      if (await tryModel(modelName)) break;
      if (authFailed) break;
    }

    // Self-healing fallback: dynamically discover available Flash models for this API key
    if (!candidateText && !authFailed) {
      const discovered = await discoverFlashModels(apiKey);
      for (const modelName of discovered) {
        if (initialModels.includes(modelName)) continue;
        if (await tryModel(modelName)) break;
        if (authFailed) break;
      }
    }

    if (!candidateText.trim()) {
      throw new Error(`Gemini API error: ${errors.join(' | ') || 'Empty response'}`);
    }

    // Generate concise citations matching the 1-2 selected unique sources
    const citations: RagCitation[] = selectedChunks.map((sc, idx) => ({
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
