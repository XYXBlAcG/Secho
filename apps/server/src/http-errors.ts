import type { ApiError, ApiErrorCode } from "@secho/contracts";
import {
  CharacterCardError,
  ChatServiceError,
  EvalServiceError,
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

function toChatServiceApiError(error: ChatServiceError): { status: number; body: ApiError } {
  switch (error.code) {
    case "character_not_found":
    case "conversation_not_found":
    case "version_not_found":
    case "snapshot_not_found":
    case "branch_not_found":
    case "memory_not_found":
    case "invalid_bind_code":
    case "link_not_found":
    case "message_not_found":
    case "media_asset_not_found":
      return { status: 404, body: { code: "not_found", message: error.message } };
    case "conversation_busy":
      return { status: 409, body: { code: "conversation_busy", message: error.message } };
    case "invalid_input":
    case "regenerate_target_invalid":
    case "context_budget_exceeded":
    case "telegram_not_configured":
    case "chat_already_linked":
    case "not_proactive_message":
    case "proactive_feedback_exists":
    case "media_provider_missing":
    case "media_not_configured":
      return { status: 400, body: { code: "bad_request", message: error.message } };
    case "media_generation_failed":
      return { status: 502, body: { code: "bad_gateway", message: error.message } };
    case "reference_image_not_found":
      return { status: 404, body: { code: "not_found", message: error.message } };
  }
}

export function toApiError(error: unknown): { status: number; body: ApiError } {
  if (error instanceof HttpError)
    return { status: error.status, body: { code: error.code, message: error.message } };
  if (error instanceof ChatServiceError) return toChatServiceApiError(error);
  if (error instanceof LlmSettingsError) {
    switch (error.code) {
      case "config_not_found":
        return { status: 404, body: { code: "not_found", message: error.message } };
      case "settings_unavailable":
        return { status: 409, body: { code: "conflict", message: error.message } };
      case "name_conflict":
        return { status: 400, body: { code: "conflict", message: error.message } };
      case "invalid_settings":
      case "missing_api_key":
        return { status: 400, body: { code: "bad_request", message: error.message } };
    }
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
  if (error instanceof EvalServiceError) {
    switch (error.code) {
      case "run_not_found":
      case "case_not_found":
      case "rating_not_found":
        return { status: 404, body: { code: "not_found", message: error.message } };
      case "rating_exists":
      case "case_incomplete":
        return { status: 409, body: { code: "conflict", message: error.message } };
    }
  }
  if (error instanceof CharacterCardError)
    return { status: 400, body: { code: "bad_request", message: error.message } };
  if (error instanceof ZodError)
    return {
      status: 400,
      body: { code: "bad_request", message: error.issues[0]?.message ?? "请求参数无效" },
    };
  if (
    error instanceof Error &&
    "statusCode" in error &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  )
    return {
      status: error.statusCode,
      body: {
        code: "bad_request",
        message: error.statusCode === 413 ? "图片不能超过10MB" : error.message,
      },
    };
  return { status: 500, body: { code: "internal", message: "服务器内部错误" } };
}
