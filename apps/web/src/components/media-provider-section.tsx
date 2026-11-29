import type { MediaProviderConfigDto, MediaProviderTestResultDto } from "@secho/contracts";
import { useState } from "react";
import {
  buildCreateMediaProviderInput,
  buildUpdateMediaProviderInput,
  mappingSummary,
  type MediaProviderFormValues,
} from "../lib/media-provider.ts";
import {
  useActivateMediaProvider,
  useCreateMediaProvider,
  useDeleteMediaProvider,
  useMediaProviders,
  useTestMediaProvider,
  useUpdateMediaProvider,
} from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";
import { MediaProviderForm } from "./media-provider-form.tsx";

const ACTION_CLASS_NAME =
  "rounded-full px-2.5 py-1 text-xs text-muted transition-colors hover:bg-canvas/60 hover:text-ink disabled:opacity-40";

interface TestResultState {
  providerId: string;
  result: MediaProviderTestResultDto;
}

export function MediaProviderSection() {
  const providers = useMediaProviders();
  const createProvider = useCreateMediaProvider();
  const updateProvider = useUpdateMediaProvider();
  const deleteProvider = useDeleteMediaProvider();
  const activateProvider = useActivateMediaProvider();
  const testProvider = useTestMediaProvider();
  const [formOpen, setFormOpen] = useState(false);
  const [editingConfig, setEditingConfig] = useState<MediaProviderConfigDto | null>(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestResultState | null>(null);

  const openCreate = () => {
    createProvider.reset();
    updateProvider.reset();
    setEditingConfig(null);
    setFormOpen(true);
  };

  const openEdit = (config: MediaProviderConfigDto) => {
    createProvider.reset();
    updateProvider.reset();
    setEditingConfig(config);
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingConfig(null);
    createProvider.reset();
    updateProvider.reset();
  };

  const submitForm = (values: MediaProviderFormValues): string | null => {
    if (editingConfig === null) {
      const built = buildCreateMediaProviderInput(values);
      if (!built.ok) return built.error;
      createProvider.mutate(built.input, { onSuccess: closeForm });
      return null;
    }
    const built = buildUpdateMediaProviderInput(values);
    if (!built.ok) return built.error;
    updateProvider.mutate(
      { providerId: editingConfig.id, input: built.input },
      {
        onSuccess: closeForm,
      },
    );
    return null;
  };

  const runTest = (providerId: string) => {
    setTestResult(null);
    testProvider.mutate(providerId, {
      onSuccess: (result) => setTestResult({ providerId, result }),
    });
  };

  const list = providers.data ?? [];

  return (
    <section aria-label="媒体生成" className="mt-10 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="text-sm font-medium text-ink">媒体生成</h2>
        {!formOpen && !providers.isPending && providers.error === null && (
          <button
            type="button"
            onClick={openCreate}
            className="text-xs text-accent transition-opacity hover:opacity-80"
          >
            新建配置
          </button>
        )}
      </div>

      {providers.isPending ? (
        <div className="flex justify-center py-8 text-muted">
          <LoadingDots />
        </div>
      ) : providers.error !== null ? (
        <ErrorBar
          message={providers.error.message}
          action="重试"
          onAction={() => {
            void providers.refetch();
          }}
        />
      ) : formOpen ? (
        <MediaProviderForm
          config={editingConfig}
          saving={createProvider.isPending || updateProvider.isPending}
          serverError={
            (editingConfig === null ? createProvider.error : updateProvider.error)?.message ?? null
          }
          onSubmit={submitForm}
          onCancel={closeForm}
        />
      ) : list.length === 0 ? (
        <div className="flex flex-col gap-3 rounded-2xl bg-panel/70 p-4">
          <p className="text-xs leading-relaxed text-muted">
            在 Windows 电脑运行 ComfyUI 后填写 Base URL 与 API 工作流
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="self-start rounded-xl bg-accent px-4 py-2 text-sm font-medium text-canvas transition-opacity hover:opacity-90"
          >
            填写 ComfyUI 配置
          </button>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((provider) => {
            const testing = testProvider.isPending && testProvider.variables === provider.id;
            const rowTestResult = testResult?.providerId === provider.id ? testResult.result : null;
            return (
              <li
                key={provider.id}
                className="flex flex-col gap-2 rounded-2xl bg-panel/70 px-3.5 py-3"
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">{provider.name}</span>
                  {provider.isActive && (
                    <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                      激活
                    </span>
                  )}
                </div>
                <p className="break-all text-xs text-muted">{provider.baseUrl}</p>
                <p className="break-all text-[11px] leading-relaxed text-muted/70">
                  {mappingSummary(provider.mapping)}
                </p>
                <div className="flex flex-wrap items-center gap-1">
                  {!provider.isActive && (
                    <button
                      type="button"
                      onClick={() => activateProvider.mutate(provider.id)}
                      disabled={activateProvider.isPending}
                      className={ACTION_CLASS_NAME}
                    >
                      激活
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => runTest(provider.id)}
                    disabled={testing}
                    className={ACTION_CLASS_NAME}
                  >
                    {testing ? "测试中…" : "测试连接"}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(provider)}
                    className={ACTION_CLASS_NAME}
                  >
                    编辑
                  </button>
                  {confirmingDeleteId === provider.id ? (
                    <span className="flex items-center gap-2 pl-1 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          deleteProvider.mutate(provider.id, {
                            onSuccess: () => setConfirmingDeleteId(null),
                          })
                        }
                        disabled={deleteProvider.isPending}
                        className="text-danger transition-opacity hover:opacity-80 disabled:opacity-40"
                      >
                        {deleteProvider.isPending ? "删除中" : "确认删除"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingDeleteId(null)}
                        className="text-muted transition-colors hover:text-ink"
                      >
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingDeleteId(provider.id)}
                      className={ACTION_CLASS_NAME}
                    >
                      删除
                    </button>
                  )}
                </div>
                {rowTestResult !== null && (
                  <p
                    role="status"
                    className={`break-words text-xs ${rowTestResult.ok ? "text-ink/70" : "text-danger"}`}
                  >
                    {rowTestResult.ok ? "连接成功" : "连接失败"}
                    {rowTestResult.message.length > 0 ? `：${rowTestResult.message}` : ""}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {testProvider.error !== null && (
        <ErrorBar message={testProvider.error.message} onClose={() => testProvider.reset()} />
      )}
      {deleteProvider.error !== null && (
        <ErrorBar message={deleteProvider.error.message} onClose={() => deleteProvider.reset()} />
      )}
      {activateProvider.error !== null && (
        <ErrorBar
          message={activateProvider.error.message}
          onClose={() => activateProvider.reset()}
        />
      )}
    </section>
  );
}
