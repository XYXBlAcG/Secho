export type ChatServiceErrorCode =
  | "invalid_input"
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
  | "link_not_found"
  | "message_not_found"
  | "not_proactive_message"
  | "proactive_feedback_exists"
  | "media_provider_missing"
  | "media_not_configured"
  | "media_generation_failed"
  | "media_asset_not_found"
  | "reference_image_not_found";

export class ChatServiceError extends Error {
  readonly code: ChatServiceErrorCode;

  constructor(code: ChatServiceErrorCode, message: string) {
    super(message);
    this.name = "ChatServiceError";
    this.code = code;
  }
}
