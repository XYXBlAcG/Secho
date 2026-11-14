import type { EmbeddingProvider } from "@secho/core";
import { LlmError } from "@secho/contracts";

export interface OpenAIEmbeddingOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  dimensions: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface EmbeddingResponse {
  data?: Array<{ embedding?: unknown }>;
}

const DEFAULT_TIMEOUT_MS = 20000;

export function createEmbeddingProvider(options: OpenAIEmbeddingOptions): EmbeddingProvider {
  const baseUrl = options.baseUrl.trim().replace(/\/+$/, "");
  const apiKey = options.apiKey.trim();
  const model = options.model.trim();
  if (!baseUrl || !apiKey || !model) throw new LlmError("Embedding Provider 配置不完整", "network");
  const dimensions = options.dimensions;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  return {
    dimensions,
    async embed(texts: string[]): Promise<number[][]> {
      if (texts.length === 0) return [];
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${baseUrl}/embeddings`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, input: texts }),
          signal: controller.signal,
        });
        if (!response.ok)
          throw new LlmError(
            `Embedding 请求失败：HTTP ${response.status}`,
            "http",
            response.status,
          );
        const data = (await response.json()) as EmbeddingResponse;
        const rows = data.data;
        if (!Array.isArray(rows) || rows.length !== texts.length)
          throw new LlmError("Embedding 返回数量不匹配", "invalid-output");
        return rows.map((row, index) => {
          const embedding = row.embedding;
          if (!Array.isArray(embedding) || embedding.some((value) => typeof value !== "number"))
            throw new LlmError(`Embedding 第 ${index + 1} 条格式无效`, "invalid-output");
          const vector = embedding as number[];
          if (vector.length !== dimensions)
            throw new LlmError("Embedding 维度与配置不一致", "invalid-output");
          return vector;
        });
      } catch (error) {
        if (error instanceof LlmError) throw error;
        if (controller.signal.aborted) throw new LlmError("Embedding 请求超时", "timeout");
        throw new LlmError("Embedding 网络请求失败", "network");
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
