import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { WebSource } from "@secho/contracts";
import type { ChatToolOutput, WebSearchProvider } from "@secho/core";

export function extractWebSources(text: string, now: Date): WebSource[] {
  let title = "网页来源";
  const sources = new Map<string, WebSource>();
  for (const line of text.split("\n")) {
    if (line.startsWith("Title: ")) title = line.slice(7).trim();
    else if (line.startsWith("# ")) title = line.slice(2).trim();
    else if (line.startsWith("URL: ")) {
      try {
        const url = new URL(line.slice(5).trim());
        if (url.protocol !== "https:" && url.protocol !== "http:") continue;
        sources.set(url.href, {
          url: url.href,
          title: title.slice(0, 500),
          retrievedAt: now.toISOString(),
        });
      } catch {
        continue;
      }
    } else if (line.startsWith("Published: ")) {
      const last = [...sources.values()].at(-1);
      if (last) last.publishedAt = line.slice(11).trim().slice(0, 100);
    }
  }
  return [...sources.values()].slice(0, 5);
}

export class ExaSearchProvider implements WebSearchProvider {
  private readonly cache = new Map<string, { expires: number; result: ChatToolOutput }>();
  async call(
    name: "web_search_exa" | "web_fetch_exa",
    args: Record<string, unknown>,
    apiKey: string | null,
    signal?: AbortSignal,
  ): Promise<ChatToolOutput> {
    const key = JSON.stringify([apiKey, name, args]);
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return structuredClone(cached.result);
    const controller = new AbortController();
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(), 20000);
    const client = new Client({ name: "secho-search", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL("https://mcp.exa.ai/mcp"), {
      requestInit: { headers: apiKey ? { "x-api-key": apiKey } : {} },
      fetch: (url, init) =>
        fetch(url, {
          ...init,
          signal: init?.signal ? AbortSignal.any([combined, init.signal]) : combined,
          redirect: "error",
        }),
    });
    try {
      await client.connect(transport);
      const response = await client.callTool({ name, arguments: args });
      const content = z
        .array(z.object({ type: z.string(), text: z.string().optional() }))
        .parse(response.content);
      const text = content
        .filter((item) => item.type === "text")
        .map((item) => item.text ?? "")
        .join("\n")
        .slice(0, 14000);
      const result: ChatToolOutput = {
        text,
        sources: extractWebSources(text, new Date()),
        isError: response.isError === true || !text.trim(),
      };
      if (!result.isError) {
        if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, { expires: Date.now() + 600000, result: structuredClone(result) });
      }
      return result;
    } finally {
      clearTimeout(timer);
      await client.close();
    }
  }
}
