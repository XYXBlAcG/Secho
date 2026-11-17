import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchSearchSettings, saveSearchSettings, testSearchSettings } from "../lib/api.ts";
import { ErrorBar } from "./error-bar.tsx";

export function SearchSettingsSection() {
  const client = useQueryClient();
  const settings = useQuery({ queryKey: ["settings", "search"], queryFn: fetchSearchSettings });
  const [apiKey, setApiKey] = useState("");
  const save = useMutation({
    mutationFn: saveSearchSettings,
    onSuccess: async () => {
      setApiKey("");
      await client.invalidateQueries({ queryKey: ["settings", "search"] });
    },
  });
  const test = useMutation({ mutationFn: testSearchSettings });
  return (
    <section aria-label="联网搜索" className="mt-10 flex flex-col gap-3">
      <h2 className="px-1 text-sm font-medium text-ink">联网搜索</h2>
      {settings.error ? (
        <ErrorBar message={settings.error.message} />
      ) : settings.data ? (
        <>
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={settings.data.enabled}
              disabled={save.isPending}
              onChange={(event) => save.mutate({ enabled: event.target.checked })}
            />
            Exa 搜索与网页读取
          </label>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (apiKey.trim())
                save.mutate({ enabled: settings.data.enabled, apiKey: apiKey.trim() });
            }}
          >
            <input
              aria-label="Exa API Key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={settings.data.apiKeyHint ?? "API Key（可选）"}
              className="min-w-0 flex-1 rounded-xl bg-panel px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={!apiKey.trim() || save.isPending}
              className="px-2 text-sm disabled:opacity-40"
            >
              保存
            </button>
            {settings.data.hasApiKey ? (
              <button
                type="button"
                disabled={save.isPending}
                onClick={() => save.mutate({ enabled: settings.data.enabled, apiKey: null })}
                className="text-sm text-muted"
              >
                清除
              </button>
            ) : null}
          </form>
          <div className="flex items-center gap-3 text-sm">
            <button
              type="button"
              disabled={!settings.data.enabled || test.isPending}
              onClick={() => test.mutate()}
              className="text-accent disabled:opacity-40"
            >
              {test.isPending ? "连接中…" : "测试连接"}
            </button>
            {test.data ? <span role="status">{test.data.message}</span> : null}
          </div>
        </>
      ) : null}
      {save.error || test.error ? <ErrorBar message={(save.error ?? test.error)!.message} /> : null}
    </section>
  );
}
