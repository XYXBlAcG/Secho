import { z } from "zod";
import type { SpeechProfile } from "./speech.ts";

export const CHAT_SPLIT_MARKER = "<secho:split>";
export const CHAT_STICKER_MARKER_PREFIX = "<secho:sticker:";
export const CHAT_STICKER_MARKER_SUFFIX = ">";
export const CHAT_NATIVE_PROTOCOL_VERSION = "chat-native-v2";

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

export const chatStickerIntentSchema = z.enum(CHAT_STICKER_INTENTS);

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
  "- 像真人发消息一样用口语直接回应，句长、标点和语气词随角色，不必把所有人都写成短句。",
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
    "- 分段时把 <secho:split> 单独放一行，作为两段之间的分隔。需要稍后补一句时可在下一段前用 <secho:delay:1200>，最多5000毫秒，不写打字或停顿的旁白。",
    `- 贴纸白名单：${STICKER_MARKER_LIST}；标记单独放一行，只在角色习惯与当前情绪合适时使用，不按固定次数发送。`,
    "- 想单独发大 emoji 时用 <secho:emoji:🥺>，独占一行。",
  ].join("\n"),
  web: [
    "渠道：Web 聊天室。",
    "- 每次只输出一条消息，不要分段，不要输出 <secho:split> 标记。",
    "- 不要输出贴纸标记，表情只用普通 emoji，尽量少用。",
  ].join("\n"),
};

export function getChatNativeProtocolRules(channel: ChatChannel, speech?: SpeechProfile): string {
  const style = speech
    ? [
        channel === "telegram"
          ? speech.cadence === "bursty"
            ? "消息习惯：轻快连发，可以说完一个意思后再补一句；句内逗号连接的内容不必拆开。"
            : speech.cadence === "slow"
              ? "消息习惯：完整地慢慢说，不刻意拆短句。"
              : "消息习惯：从容，有自己的长短句节奏，不强行拆成短句。"
          : "",
        speech.emojiRate === 0
          ? "不用普通emoji。"
          : speech.emojiRate < 0.3
            ? "普通emoji偶尔用，不必每次出现。"
            : "情绪合适时可以用emoji。",
        channel === "telegram"
          ? speech.stickerRate === 0
            ? "不要输出贴纸意图。"
            : "贴纸只在情绪合适时用，可以连续多次不用。"
          : "",
        speech.typoRate === 0
          ? "不用故意造错字。"
          : "极偶尔允许口误后自己更正，不改动姓名、数字和链接。",
        speech.fillers.length
          ? `语气词参考：${speech.fillers.join("、")}。按语境自然选择，不每条套用。`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  return [CHAT_NATIVE_COMMON_RULES, CHANNEL_PROTOCOL_RULES[channel], style]
    .filter(Boolean)
    .join("\n");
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
    .replace(/<secho:delay:[^>]*>/g, "")
    .replace(/<secho:sticker:[^>]*>/g, "")
    .replace(/<secho:emoji:([^>]*)>/g, "$1")
    .replace(/<secho:[^>]*$/g, "")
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

export interface ReplyFragment {
  text: string;
  delayMs: number;
}

export function parseReplyFragments(raw: string): ReplyFragment[] {
  const fragments: ReplyFragment[] = [];
  let delayMs = 0;
  for (const token of raw.split(/(<secho:(?:split|delay:\d+)>)/u)) {
    if (token === CHAT_SPLIT_MARKER) continue;
    const delay = /^<secho:delay:(\d+)>$/u.exec(token);
    if (delay) {
      delayMs = Math.min(5000, Number(delay[1]));
      continue;
    }
    const text = stripActionText(stripChatMarkers(token));
    if (text) {
      fragments.push({ text, delayMs });
      delayMs = 0;
    }
  }
  return fragments;
}

export function publicReplyText(raw: string): string {
  return stripActionText(stripChatMarkers(raw));
}

export function splitChatReply(text: string, options: { allowMultiple: boolean }): string[] {
  if (options.allowMultiple) return parseReplyFragments(text).map((fragment) => fragment.text);
  const cleaned = stripActionText(stripChatMarkers(text));
  return cleaned ? [cleaned] : [];
}
