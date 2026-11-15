export type ChatServiceErrorCode =
  | "character_not_found"
  | "conversation_not_found"
  | "conversation_busy"
  | "regenerate_target_invalid"
  | "version_not_found"
  | "snapshot_not_found"
  | "branch_not_found"
  | "memory_not_found"
  | "context_budget_exceeded"
  | "telegram_not_configured"
  | "invalid_bind_code"
  | "chat_already_linked"
  | "link_not_found";

export class ChatServiceError extends Error {
  readonly code: ChatServiceErrorCode;

  constructor(code: ChatServiceErrorCode, message: string) {
    super(message);
    this.name = "ChatServiceError";
    this.code = code;
  }
}
