import {
  CHAT_STICKER_EMOJI,
  CHAT_STICKER_INTENTS,
  splitChatReply,
  type ChatStickerIntent,
} from "@secho/contracts";

const STICKER_INTENT_SET: ReadonlySet<string> = new Set(CHAT_STICKER_INTENTS);

function isChatStickerIntent(intent: string): intent is ChatStickerIntent {
  return STICKER_INTENT_SET.has(intent);
}

export function renderStickerIntentMarkers(raw: string): string {
  return raw.replace(/<secho:sticker:([^>]*)>/g, (_, captured: string) => {
    const intent = captured.trim();
    return isChatStickerIntent(intent) ? CHAT_STICKER_EMOJI[intent] : "";
  });
}

export function displayAssistantText(raw: string): string {
  return splitChatReply(renderStickerIntentMarkers(raw), { allowMultiple: false })[0] ?? "";
}

export function appendAssistantDelta(currentRaw: string, delta: string): string {
  return currentRaw + delta;
}
