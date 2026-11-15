import type { ApiError, ApiErrorCode } from "@secho/contracts";
import {
  CharacterCardError,
  ChatServiceError,
  LlmSettingsError,
  PersonaEditError,
  PersonaEvolutionError,
} from "@secho/core";
import { ZodError } from "zod";

export class HttpError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = "HttpError";
  }
}

function chatServiceErrorStatus(code: ChatServiceError["code"]): number {
  switch (code) {
    case "character_not_found":
    case "conversation_not_found":
    case "version_not_found":
    case "snapshot_not_found":
    case "branch_not_found":
    case "memory_not_found":
    case "invalid_bind_code":
    case "link_not_found":
      return 404;
    case "regenerate_target_invalid":
    case "context_budget_exceeded":
    case "telegram_not_configured":
    case "chat_already_linked":
      return 400;
  }
}

export function toApiError(error: unknown): { status: number; body: ApiError } {
  if (error instanceof HttpError)
    return { status: error.status, body: { code: error.code, message: error.message } };
  if (error instanceof ChatServiceError)
    return {
      status: chatServiceErrorStatus(error.code),
      body: {
        code: chatServiceErrorStatus(error.code) === 404 ? "not_found" : "bad_request",
        message: error.message,
      },
    };
  if (error instanceof LlmSettingsError) {
    const status = error.code === "settings_unavailable" ? 409 : 400;
    return {
      status,
      body: { code: status === 409 ? "conflict" : "bad_request", message: error.message },
    };
  }
  if (error instanceof PersonaEditError) {
    const status = error.code === "llm_failed" ? 502 : 400;
    return {
      status,
      body: { code: status === 502 ? "bad_gateway" : "bad_request", message: error.message },
    };
  }
  if (error instanceof PersonaEvolutionError) {
    const notFound = error.code === "update_not_found";
    return {
      status: notFound ? 404 : 400,
      body: { code: notFound ? "not_found" : "bad_request", message: error.message },
    };
  }
  if (error instanceof CharacterCardError)
    return { status: 400, body: { code: "bad_request", message: error.message } };
  if (error instanceof ZodError)
    return {
      status: 400,
      body: { code: "bad_request", message: error.issues[0]?.message ?? "请求参数无效" },
    };
  return { status: 500, body: { code: "internal", message: "服务器内部错误" } };
}
