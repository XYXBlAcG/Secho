import { z } from "zod";

export const CHAT_SPLIT_MARKER = "<secho:split>";
export const CHAT_STICKER_MARKER_PREFIX = "<secho:sticker:";
export const CHAT_STICKER_MARKER_SUFFIX = ">";
export const CHAT_NATIVE_PROTOCOL_VERSION = "chat-native-v1";

export const CHAT_STICKER_INTENTS = [
  "开心",
  "委屈",
  "得意",
  "害羞",
  "无语",
  "吃饭",
  "生气",
  "晚安",
] as const;
export type ChatStickerIntent = (typeof CHAT_STICKER_INTENTS)[number];

export const CHAT_STICKER_EMOJI: Record<ChatStickerIntent, string> = {
  开心: "😄",
  委屈: "🥺",
  得意: "😏",
  害羞: "😳",
  无语: "😑",
  吃饭: "🍚",
  生气: "😤",
  晚安: "🌙",
};

export const chatChannelSchema = z.enum(["web", "telegram"]);
export type ChatChannel = z.infer<typeof chatChannelSchema>;

const ACTION_SPAN_PATTERN = /[（(][^（()）]*[)）]/g;
const BLANK_LINE_PATTERN = /\n{3,}/g;

const CHAT_NATIVE_COMMON_RULES = [
  "你正在即时通讯里聊天，不是写小说：",
  "- 像真人发消息一样用口语直接回应，句子短，可以用语气词和省略号。",
  "- 不要写括号动作或神态（例如（微笑）（歪头）），不要写旁白，不要替对方说话或行动。",
  "- 不要解释设定、不要分析对话、不要把性格标签说出来。",
  "- emoji 只在情绪自然时偶尔用，不要每句都加。",
].join("\n");

const STICKER_MARKER_LIST = CHAT_STICKER_INTENTS.map((intent) => `<secho:sticker:${intent}>`).join(
  "、",
);

const CHANNEL_PROTOCOL_RULES: Record<ChatChannel, string> = {
  telegram: [
    "渠道：Telegram 私聊。",
    "- 每次 1-3 句，最多 4 段短消息连发，没必要就不分段。",
    "- 分段时把 <secho:split> 单独放一行，作为两段之间的分隔。",
    `- 贴纸白名单：${STICKER_MARKER_LIST}；标记单独放一行，大约每 3-5 次回复用一次。`,
    "- 想单独发大 emoji 时用 <secho:emoji:🥺>，独占一行。",
  ].join("\n"),
  web: [
    "渠道：Web 聊天室。",
    "- 每次只输出一条消息，不要分段，不要输出 <secho:split> 标记。",
    "- 不要输出贴纸标记，表情只用普通 emoji，尽量少用。",
  ].join("\n"),
};

export function getChatNativeProtocolRules(channel: ChatChannel): string {
  return [CHAT_NATIVE_COMMON_RULES, CHANNEL_PROTOCOL_RULES[channel]].join("\n");
}

export function stripActionText(text: string): string {
  return text
    .replace(ACTION_SPAN_PATTERN, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(BLANK_LINE_PATTERN, "\n\n")
    .trim();
}

export function stripChatMarkers(text: string): string {
  return text
    .split(CHAT_SPLIT_MARKER)
    .join("\n")
    .replace(/<secho:sticker:[^>]*>/g, "")
    .replace(/<secho:emoji:([^>]*)>/g, "$1")
    .trim();
}

export function extractStickerIntents(text: string): string[] {
  const intents: string[] = [];
  for (const match of text.matchAll(/<secho:sticker:([^>]*)>/g)) {
    const intent = match[1]?.trim();
    if (intent && !intents.includes(intent)) intents.push(intent);
  }
  return intents;
}

export function splitChatReply(text: string, options: { allowMultiple: boolean }): string[] {
  if (!options.allowMultiple) {
    const cleaned = stripActionText(stripChatMarkers(text));
    return cleaned.length > 0 ? [cleaned] : [];
  }
  const segments = text
    .split(CHAT_SPLIT_MARKER)
    .map((segment) => stripActionText(stripChatMarkers(segment)))
    .filter((segment) => segment.length > 0);
  return segments;
}
