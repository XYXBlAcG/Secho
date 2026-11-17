import { z } from "zod";
import { stableHash } from "companion-core";
import {
  stripActionText,
  stripChatMarkers,
  parseReplyFragments,
  type ReplyFragment,
  type ChatChannel,
} from "./chat-native.ts";
import { speechProfileSchema, type SpeechProfile } from "./speech.ts";

export const chatDeliverySchema = z.object({
  text: z.string().min(1),
  delayMs: z.number().int().min(0).max(5000),
  typingAfterMs: z.number().int().nonnegative(),
  sendAfterMs: z.number().int().nonnegative(),
});
export type ChatDelivery = z.infer<typeof chatDeliverySchema>;

export function fragmentReply(
  raw: string,
  speech: SpeechProfile | undefined,
  channel: ChatChannel,
): ReplyFragment[] {
  const profile = speech ?? speechProfileSchema.parse({});
  if (channel === "web") {
    const text = stripActionText(stripChatMarkers(raw));
    return text ? [{ text, delayMs: 0 }] : [];
  }
  const fragments: ReplyFragment[] = [];
  for (const { text, delayMs: requestedDelay } of parseReplyFragments(raw)) {
    let delayMs = requestedDelay;
    const probability = Number.parseInt(stableHash(text).slice(0, 8), 16) / 0xffffffff;
    const split = profile.cadence !== "slow" && probability < profile.fragmentRate;
    const links: string[] = [];
    const prefix = `URL${stableHash(text)}`;
    const protectedText = text.replace(/https?:\/\/[^\s，。！？；、]+/gu, (url) => {
      links.push(url);
      return `${prefix}N${links.length - 1}END`;
    });
    let sentences = split
      ? [...new Intl.Segmenter("zh", { granularity: "sentence" }).segment(protectedText)].map(
          (part) => part.segment.trim(),
        )
      : [protectedText];
    if (split && profile.cadence === "bursty") {
      sentences = sentences.flatMap((sentence) => {
        if (Array.from(sentence).length <= 28) return [sentence];
        const units = sentence.match(
          /https?:\/\/[^\s，。！？；、]+|\d+(?:\.\d+)+|[^，；、]+[，；、]?/gu,
        ) ?? [sentence];
        return units;
      });
    }
    for (const sentence of sentences) {
      const omit =
        Number.parseInt(stableHash(`punctuation/${sentence}`).slice(0, 8), 16) / 0xffffffff <
        profile.punctuationless;
      const content = (omit ? sentence.replace(/[。.!！；;]+$/u, "") : sentence).replace(
        new RegExp(`${prefix}N(\\d+)END`, "g"),
        (_match, index: string) => links[Number(index)]!,
      );
      if (content) fragments.push({ text: content, delayMs });
      delayMs = 0;
    }
  }
  if (fragments.length <= 4) return fragments;
  return [
    ...fragments.slice(0, 3),
    {
      text: fragments
        .slice(3)
        .map((part) => part.text)
        .join("\n"),
      delayMs: fragments[3]!.delayMs,
    },
  ];
}

export function planChatDelivery(
  raw: string,
  speech: SpeechProfile | undefined,
  channel: ChatChannel,
): ChatDelivery[] {
  const profile = speech ?? speechProfileSchema.parse({});
  let cursor = 0;
  const pace = profile.cadence === "bursty" ? 0.75 : profile.cadence === "slow" ? 1.5 : 1;
  return fragmentReply(raw, profile, channel).map((fragment, index) => {
    if (channel === "web") return { ...fragment, typingAfterMs: 0, sendAfterMs: 0 };
    const jitter =
      Number.parseInt(stableHash(`${index}/${fragment.text}`).slice(0, 8), 16) / 0xffffffff;
    const length = Array.from(fragment.text).length;
    const typingAfterMs = cursor + fragment.delayMs;
    const duration = Math.round(Math.min(3000, length * 40 * pace) + 200 + jitter * 600);
    const sendAfterMs = typingAfterMs + duration;
    cursor = sendAfterMs + Math.round(Math.min(1500, 300 + length * 15) + jitter * 300);
    return { ...fragment, typingAfterMs, sendAfterMs };
  });
}
