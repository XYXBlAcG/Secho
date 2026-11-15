import {
  saveTelegramSettingsInputSchema,
  type TelegramLinkDto,
  type TelegramLinkStatus,
} from "@secho/contracts";

export const TELEGRAM_TOKEN_PLACEHOLDER = "粘贴 BotFather 给的 Token，保存后不可回显";

export function telegramTokenLabel(tokenHint: string | null): string {
  return tokenHint === null ? "已保存 Bot Token" : `已保存 ${tokenHint}`;
}

export function validateTelegramBotToken(value: string): string | null {
  const botToken = value.trim();
  if (botToken.length === 0) return "粘贴 Bot Token";
  return saveTelegramSettingsInputSchema.safeParse({ botToken }).success
    ? null
    : "Token 格式不正确";
}

export function telegramChatLabel(link: Pick<TelegramLinkDto, "chatId" | "username">): string {
  return link.username === null ? `…${link.chatId.slice(-4)}` : `@${link.username}`;
}

export function telegramLinkStatusLabel(status: TelegramLinkStatus): string {
  return status === "active" ? "已绑定" : "已解绑";
}

export function sortTelegramLinks(links: readonly TelegramLinkDto[]): TelegramLinkDto[] {
  return [...links].sort((left, right) => {
    if (left.status !== right.status) return left.status === "active" ? -1 : 1;
    return Date.parse(right.linkedAt) - Date.parse(left.linkedAt);
  });
}

export function isBindCodeExpired(expiresAt: string, now: number): boolean {
  return Date.parse(expiresAt) <= now;
}

export function formatBindCodeCountdown(expiresAt: string, now: number): string {
  const remainingMs = Date.parse(expiresAt) - now;
  if (remainingMs <= 0) return "已过期";
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `剩余 ${minutes}:${String(seconds).padStart(2, "0")}`;
}
