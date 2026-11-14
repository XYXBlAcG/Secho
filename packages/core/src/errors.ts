export type ChatServiceErrorCode =
  | "character_not_found"
  | "conversation_not_found"
  | "regenerate_target_invalid"
  | "context_budget_exceeded";

export class ChatServiceError extends Error {
  readonly code: ChatServiceErrorCode;

  constructor(code: ChatServiceErrorCode, message: string) {
    super(message);
    this.name = "ChatServiceError";
    this.code = code;
  }
}
