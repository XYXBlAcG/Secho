import {
  chatModeForConversation,
  IMAGE_MAX_BYTES,
  IMAGE_MAX_COUNT,
  imageMediaTypeSchema,
  type ChatMode,
  type ImageAttachmentDto,
} from "@secho/contracts";
import { uploadChatImage } from "../lib/api.ts";
import type { ChatStreamEvent, MessageDto, ProactiveFeedbackRating } from "@secho/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import {
  ApiError,
  regenerate,
  sendMessage,
  retryChatTurn,
  type StreamHandlers,
} from "../lib/api.ts";
import { isUnauthorizedError } from "../lib/api-error.ts";
import { authClient } from "../lib/auth-client.ts";
import { adjacentBranchId, type BranchDirection } from "../lib/branches.ts";
import { messageMediaViews, showsAiGeneratedLabel } from "../lib/chat-media.ts";
import { chatModeLabel, latestConversationByCharacterAndMode } from "../lib/conversations.ts";
import { appendAssistantDelta, displayAssistantText } from "../lib/native.ts";
import {
  queryKeys,
  useChatTurn,
  useConversationOverview,
  useConversations,
  useCreateConversation,
  useMessageBranches,
  useMessages,
  useSubmitProactiveFeedback,
  useSwitchActiveLeaf,
} from "../lib/queries.ts";
import {
  IDLE_PROACTIVE_FEEDBACK,
  transitionProactiveFeedback,
  type ProactiveFeedbackState,
} from "../lib/proactive.ts";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import { ErrorBar } from "../components/error-bar.tsx";
import { LoadingDots } from "../components/loading-dots.tsx";
import { ChatMediaRequest } from "../components/chat-media-request.tsx";
import { ConversationSwitcher } from "../components/conversation-switcher.tsx";
import { MessageBranchNav } from "../components/message-branch-nav.tsx";
import { ChatSticker } from "../components/chat-sticker.tsx";
import { MessageSnapshotDrawer } from "../components/message-snapshot-drawer.tsx";
import { ProactiveFeedback } from "../components/proactive-feedback.tsx";
import { ProactivePanel } from "../components/proactive-panel.tsx";

const EMPTY_MESSAGES: MessageDto[] = [];

export function ChatRoute() {
  const { conversationId } = useParams();
  if (!conversationId) return <Navigate to="/" replace />;
  return <ChatPage key={conversationId} conversationId={conversationId} />;
}

export function ChatPage({ conversationId }: { conversationId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const overview = useConversationOverview(conversationId);
  const conversationsQuery = useConversations();
  const createConversation = useCreateConversation();
  const messagesQuery = useMessages(conversationId);
  const turn = useChatTurn(conversationId);
  const [draft, setDraft] = useState("");
  const [images, setImages] = useState<ImageAttachmentDto[]>([]);
  const [uploading, setUploading] = useState(false);
  const reportError = (caught: unknown, fallback: string) => {
    if (isUnauthorizedError(caught)) {
      void navigate("/login");
      return;
    }
    setError(caught instanceof Error ? caught.message : fallback);
  };
  const uploadImages = async (files: FileList | null) => {
    if (!files || uploading) return;
    const selected = Array.from(files);
    if (images.length + selected.length > IMAGE_MAX_COUNT) {
      setError(`每轮最多${IMAGE_MAX_COUNT}张图片`);
      return;
    }
    if (
      selected.some(
        (file) => !imageMediaTypeSchema.safeParse(file.type).success || file.size > IMAGE_MAX_BYTES,
      )
    ) {
      setError(`请选择${IMAGE_MAX_BYTES / (1024 * 1024)}MB以内的JPEG、PNG或WebP图片`);
      return;
    }
    setUploading(true);
    try {
      const uploaded = await Promise.all(
        selected.map((file) => uploadChatImage(conversationId, file)),
      );
      setImages((current) => [...current, ...uploaded]);
    } catch (error) {
      reportError(error, "图片上传失败");
    } finally {
      setUploading(false);
    }
  };
  const [streaming, setStreaming] = useState(false);
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshotMessageId, setSnapshotMessageId] = useState<string | null>(null);
  const [proactiveOpen, setProactiveOpen] = useState(false);
  const [feedbackStates, setFeedbackStates] = useState<Record<string, ProactiveFeedbackState>>({});
  const submitProactiveFeedback = useSubmitProactiveFeedback();
  const abortRef = useRef<AbortController | null>(null);
  const sendTail = useRef<Promise<unknown>>(Promise.resolve());
  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesKey = queryKeys.messages(conversationId);
  const messages = messagesQuery.data ?? EMPTY_MESSAGES;
  const lastMessage = messages.at(-1);
  const switchLeaf = useSwitchActiveLeaf(conversationId);
  const waiting = turn.data?.status === "pending" || turn.data?.status === "generating";
  const branches = useMessageBranches(
    conversationId,
    streaming || typing || waiting ? null : (lastMessage?.id ?? null),
  );
  const characterId = overview.data?.character.id ?? "";
  const characterName = overview.data?.character.name;

  const mutateMessages = (update: (current: MessageDto[]) => MessageDto[]) => {
    queryClient.setQueryData<MessageDto[]>(messagesKey, (current) => update(current ?? []));
  };

  const run = async (
    start: (handlers: StreamHandlers) => Promise<void>,
    placeholderParentId: string | null,
    placeholderSenderId: string,
  ) => {
    if (abortRef.current !== null) return;
    setError(null);
    setStreaming(true);
    setTyping(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let placeholderId: string | null = null;
    const removePlaceholder = () => {
      if (placeholderId === null) return;
      const failedId = placeholderId;
      mutateMessages((current) => current.filter((message) => message.id !== failedId));
    };
    try {
      await start({
        signal: controller.signal,
        onEvent: (event: ChatStreamEvent) => {
          if (event.type === "message.start") {
            placeholderId = event.messageId;
            setTyping(false);
            mutateMessages((current) => [
              ...current.filter((message) => message.id !== event.messageId),
              {
                id: event.messageId,
                conversationId,
                parentId: placeholderParentId,
                senderType: "character",
                senderId: placeholderSenderId,
                content: "",
                promptSnapshotId: event.snapshotId,
                createdAt: new Date().toISOString(),
              },
            ]);
            return;
          }
          if (event.type === "message.delta") {
            if (placeholderId === null) return;
            const draftingId = placeholderId;
            mutateMessages((current) =>
              current.map((message) =>
                message.id === draftingId
                  ? { ...message, content: appendAssistantDelta(message.content, event.text) }
                  : message,
              ),
            );
            return;
          }
          if (event.type === "message.done") {
            mutateMessages((current) =>
              current.map((message) => (message.id === event.message.id ? event.message : message)),
            );
            return;
          }
          removePlaceholder();
          setError(event.message);
        },
      });
    } catch (caught) {
      if (!controller.signal.aborted) {
        if (isUnauthorizedError(caught)) {
          void navigate("/login", { replace: true });
        } else {
          setError(caught instanceof Error ? caught.message : "网络异常，请重试");
        }
        removePlaceholder();
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
      setTyping(false);
      await queryClient.invalidateQueries({ queryKey: messagesKey });
      await queryClient.invalidateQueries({ queryKey: queryKeys.conversationList });
    }
  };

  const send = async () => {
    const content = draft.trim();
    const userId = session.data?.user.id;
    if ((!content.length && !images.length) || uploading || userId === undefined) return;
    const sentImages = images;
    const optimisticUser: MessageDto = {
      id: crypto.randomUUID(),
      conversationId,
      parentId: lastMessage?.id ?? null,
      senderType: "user",
      senderId: userId,
      content,
      ...(sentImages.length ? { attachments: sentImages } : {}),
      promptSnapshotId: null,
      createdAt: new Date().toISOString(),
    };
    mutateMessages((current) => [...current, optimisticUser]);
    setDraft("");
    setImages([]);
    try {
      const accepted = sendTail.current.then(() =>
        sendMessage(
          conversationId,
          content,
          optimisticUser.id,
          sentImages.map((image) => image.id),
        ),
      );
      sendTail.current = accepted.catch(() => {});
      await accepted;
      await queryClient.invalidateQueries({ queryKey: messagesKey });
      await queryClient.invalidateQueries({ queryKey: ["conversations", conversationId, "turn"] });
    } catch (caught) {
      mutateMessages((current) => current.filter((message) => message.id !== optimisticUser.id));
      reportError(caught, "发送失败");
      setDraft((current) => current || content);
      setImages((current) => [...sentImages, ...current].slice(0, IMAGE_MAX_COUNT));
    }
  };

  const regenerateLast = async () => {
    const target = messages.at(-1);
    if (target === undefined || target.senderType !== "character" || abortRef.current !== null)
      return;
    mutateMessages((current) => current.filter((message) => message.id !== target.id));
    await run(
      (handlers) => regenerate(conversationId, target.id, handlers),
      target.parentId,
      target.senderId,
    );
  };

  const sendProactiveFeedback = (messageId: string, rating: ProactiveFeedbackRating) => {
    const current = feedbackStates[messageId] ?? IDLE_PROACTIVE_FEEDBACK;
    if (current.status === "submitting" || current.status === "recorded") return;
    setFeedbackStates((states) => ({
      ...states,
      [messageId]: transitionProactiveFeedback(current, { type: "submit", rating }),
    }));
    submitProactiveFeedback.mutate(
      { messageId, rating },
      {
        onSuccess: () => {
          setFeedbackStates((states) => ({
            ...states,
            [messageId]: transitionProactiveFeedback(states[messageId] ?? IDLE_PROACTIVE_FEEDBACK, {
              type: "recorded",
            }),
          }));
        },
        onError: (error) => {
          setFeedbackStates((states) => ({
            ...states,
            [messageId]: transitionProactiveFeedback(states[messageId] ?? IDLE_PROACTIVE_FEEDBACK, {
              type: "failed",
              message: error instanceof Error ? error.message : "反馈失败，请重试",
            }),
          }));
        },
      },
    );
  };

  const switchBranch = (direction: BranchDirection) => {
    const window = branches.data;
    if (window === undefined || switchLeaf.isPending) return;
    const targetId = adjacentBranchId(window, direction);
    if (targetId === null) return;
    switchLeaf.mutate(targetId);
  };

  useEffect(() => {
    if (turn.data?.activeLeafMessageId !== undefined)
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(conversationId) });
  }, [turn.data?.activeLeafMessageId, conversationId, queryClient]);

  useEffect(() => {
    const container = scrollRef.current;
    if (container === null) return;
    container.scrollTop = container.scrollHeight;
  }, [messages, typing]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    setSnapshotMessageId(null);
    setProactiveOpen(false);
    setFeedbackStates({});
  }, [conversationId]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send();
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  if (
    isUnauthorizedError(overview.error) ||
    isUnauthorizedError(messagesQuery.error) ||
    isUnauthorizedError(turn.error)
  ) {
    return <Navigate to="/login" replace />;
  }

  const conversationMissing = [messagesQuery.error, turn.error].some(
    (error) => error instanceof ApiError && error.code === "not_found",
  );
  const canRegenerate = !streaming && !waiting && lastMessage?.senderType === "character";
  const currentMode = overview.data
    ? chatModeForConversation(overview.data.conversation.mode)
    : null;
  const otherMode: ChatMode | null =
    currentMode === null ? null : currentMode === "work" ? "companion" : "work";
  const openOtherMode = () => {
    if (characterId.length === 0 || otherMode === null) return;
    const existing = latestConversationByCharacterAndMode(
      conversationsQuery.data ?? [],
      characterId,
      otherMode,
    );
    if (existing !== undefined) {
      void navigate(`/chat/${existing.id}`);
      return;
    }
    createConversation.mutate(
      { characterId, mode: otherMode },
      { onSuccess: (conversation) => void navigate(`/chat/${conversation.id}`) },
    );
  };

  return (
    <main className="flex h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-2xl items-center gap-1 px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2">
        <Link
          to="/"
          aria-label="返回角色"
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink"
        >
          ←
        </Link>
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink/90">{characterName}</p>
        {currentMode !== null && otherMode !== null && (
          <button
            type="button"
            onClick={openOtherMode}
            disabled={createConversation.isPending}
            title={`切换到${chatModeLabel(otherMode)}`}
            className="shrink-0 rounded-full px-2.5 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
          >
            {chatModeLabel(currentMode)}
          </button>
        )}
        {characterId.length > 0 && currentMode !== null && (
          <ConversationSwitcher
            characterId={characterId}
            conversationId={conversationId}
            mode={currentMode}
          />
        )}
        {characterId.length > 0 && (
          <button
            type="button"
            onClick={() => setProactiveOpen(true)}
            aria-label="主动消息"
            className="shrink-0 rounded-full px-3 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            主动消息
          </button>
        )}
        {characterId.length > 0 && (
          <Link
            to={`/memory/${characterId}`}
            className="shrink-0 rounded-full px-3 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink"
          >
            记忆
          </Link>
        )}
        <ThemeToggle />
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 py-3">
          {conversationMissing ? (
            <div className="flex flex-col items-center gap-4 pt-24">
              <p className="text-sm text-muted">会话不存在</p>
              <Link
                to="/"
                className="rounded-full bg-panel px-4 py-2 text-sm text-ink transition-colors hover:bg-panel/70"
              >
                返回角色
              </Link>
            </div>
          ) : messagesQuery.isPending ? (
            <div className="flex justify-center pt-24 text-muted">
              <LoadingDots />
            </div>
          ) : (
            <>
              {messages.map((message) => (
                <Fragment key={message.id}>
                  <MessageBubble
                    message={message}
                    onShowSnapshot={setSnapshotMessageId}
                    feedbackState={feedbackStates[message.id] ?? IDLE_PROACTIVE_FEEDBACK}
                    onFeedback={sendProactiveFeedback}
                  />
                  {message.id === lastMessage?.id &&
                    branches.data !== undefined &&
                    branches.data.total > 1 && (
                      <MessageBranchNav
                        index={branches.data.index}
                        total={branches.data.total}
                        align={message.senderType === "user" ? "end" : "start"}
                        pending={switchLeaf.isPending}
                        onSwitch={switchBranch}
                      />
                    )}
                </Fragment>
              ))}
              {(typing || waiting) && <TypingBubble />}
              {canRegenerate && (
                <button
                  type="button"
                  onClick={() => {
                    void regenerateLast();
                  }}
                  className="self-start rounded-full px-3 py-1.5 text-xs text-muted transition-colors hover:bg-panel hover:text-ink"
                >
                  重新生成
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {switchLeaf.error !== null && (
        <div className="mx-auto w-full max-w-2xl px-4 pb-2">
          <ErrorBar message={switchLeaf.error.message} onClose={() => switchLeaf.reset()} />
        </div>
      )}

      {messagesQuery.error !== null &&
        !conversationMissing &&
        !isUnauthorizedError(messagesQuery.error) && (
          <div className="mx-auto w-full max-w-2xl px-4 pb-2">
            <ErrorBar
              message={messagesQuery.error.message}
              action="重试"
              onAction={() => {
                void messagesQuery.refetch();
              }}
            />
          </div>
        )}

      {turn.data?.status === "failed" && (
        <div className="mx-auto w-full max-w-2xl px-4 pb-2">
          <ErrorBar
            message={turn.data.error ?? "生成失败"}
            action="重试"
            onAction={() => {
              void retryChatTurn(conversationId)
                .then(() =>
                  queryClient.invalidateQueries({
                    queryKey: ["conversations", conversationId, "turn"],
                  }),
                )
                .catch((caught) => reportError(caught, "重试失败"));
            }}
          />
        </div>
      )}

      {error !== null && (
        <div className="mx-auto w-full max-w-2xl px-4 pb-2">
          <ErrorBar message={error} onClose={() => setError(null)} />
        </div>
      )}

      {!conversationMissing && (
        <div className="mx-auto w-full max-w-2xl shrink-0 px-3 pt-1 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          {images.length > 0 && (
            <div className="mb-2 flex gap-2">
              {images.map((image) => (
                <div key={image.id} className="relative">
                  <img
                    src={`/api/images/${image.id}`}
                    alt="待发送图片"
                    className="size-20 rounded-xl object-cover"
                  />
                  <button
                    type="button"
                    aria-label="移除图片"
                    onClick={() =>
                      setImages((current) => current.filter((item) => item.id !== image.id))
                    }
                    className="absolute right-0 top-0 rounded-full bg-panel px-2 text-ink"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          <form onSubmit={submit} className="flex items-end gap-2">
            <ChatMediaRequest conversationId={conversationId} />
            <label className="flex h-11 shrink-0 cursor-pointer items-center px-2 text-sm text-muted">
              {uploading ? "上传中…" : "图片"}
              <input
                type="file"
                aria-label="添加图片"
                className="sr-only"
                accept="image/jpeg,image/png,image/webp"
                multiple
                disabled={uploading || images.length >= 4}
                onChange={(event) => {
                  void uploadImages(event.target.files);
                  event.target.value = "";
                }}
              />
            </label>
            <textarea
              aria-label="消息"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              rows={1}
              placeholder="说点什么…"
              className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl bg-panel px-4 py-2.5 text-[15px] leading-6 text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30"
            />
            <button
              type="submit"
              disabled={uploading || (!draft.trim().length && !images.length)}
              className="h-11 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-30"
            >
              发送
            </button>
          </form>
        </div>
      )}

      <MessageSnapshotDrawer
        conversationId={conversationId}
        characterId={characterId}
        messageId={snapshotMessageId}
        onClose={() => setSnapshotMessageId(null)}
      />

      {characterId.length > 0 && (
        <ProactivePanel
          characterId={characterId}
          open={proactiveOpen}
          onClose={() => setProactiveOpen(false)}
        />
      )}
    </main>
  );
}

function MessageBubble({
  message,
  onShowSnapshot,
  feedbackState,
  onFeedback,
}: {
  message: MessageDto;
  onShowSnapshot: (messageId: string) => void;
  feedbackState: ProactiveFeedbackState;
  onFeedback: (messageId: string, rating: ProactiveFeedbackRating) => void;
}) {
  if (message.senderType === "user") {
    return (
      <div className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-accent px-3.5 py-2 text-[15px] leading-relaxed text-canvas">
        {message.attachments?.map((image) => (
          <a key={image.id} href={`/api/images/${image.id}`} target="_blank" rel="noreferrer">
            <img
              loading="lazy"
              src={`/api/images/${image.id}`}
              alt="发送的图片"
              className="mb-1 max-h-72 rounded-xl"
            />
          </a>
        ))}
        {message.content}
      </div>
    );
  }
  if (message.senderType === "system") {
    return <div className="self-center text-xs text-muted">{message.content}</div>;
  }
  const text = displayAssistantText(message.content);
  const mediaViews = messageMediaViews(message);
  return (
    <div className="flex max-w-[85%] flex-col gap-1 self-start">
      {(message.content.length > 0 || mediaViews.length === 0) && (
        <div className="whitespace-pre-wrap break-words rounded-2xl rounded-bl-sm bg-panel px-3.5 py-2 text-[15px] leading-relaxed text-ink">
          {message.content.length === 0 ? <LoadingDots className="py-1 text-muted" /> : text}
        </div>
      )}
      {mediaViews.length > 0 && (
        <div className="flex flex-col gap-1">
          {mediaViews.map((view) => (
            <a key={view.id} href={view.src} target="_blank" rel="noreferrer">
              <img
                loading="lazy"
                src={view.src}
                alt={view.alt}
                className="max-h-72 max-w-full rounded-xl"
              />
            </a>
          ))}
          {showsAiGeneratedLabel(message) && (
            <span className="px-1 text-[11px] text-muted/60">AI 生成</span>
          )}
        </div>
      )}
      {message.stickers?.length ? (
        <div className="flex flex-wrap gap-1 px-1">
          {message.stickers.map((intent, index) => (
            <ChatSticker
              key={`${intent}-${index}`}
              conversationId={message.conversationId}
              intent={intent}
            />
          ))}
        </div>
      ) : null}
      {message.sources?.length ? (
        <details className="px-1 text-xs text-muted">
          <summary className="cursor-pointer">来源</summary>
          {message.sources.map((source, index) => (
            <a
              key={`${source.url}-${index}`}
              href={source.url}
              target="_blank"
              rel="noreferrer"
              className="block py-1 underline"
            >
              {source.title}
            </a>
          ))}
        </details>
      ) : null}
      {message.proactiveTriggerId != null && (
        <ProactiveFeedback
          state={feedbackState}
          onSubmit={(rating) => onFeedback(message.id, rating)}
        />
      )}
      {message.promptSnapshotId !== null && (
        <button
          type="button"
          onClick={() => onShowSnapshot(message.id)}
          className="self-start px-1 text-[11px] text-muted/50 transition-colors hover:text-muted"
        >
          详情
        </button>
      )}
    </div>
  );
}

function TypingBubble() {
  return (
    <div className="self-start rounded-2xl rounded-bl-sm bg-panel px-3.5 py-2 text-muted">
      <LoadingDots />
    </div>
  );
}
