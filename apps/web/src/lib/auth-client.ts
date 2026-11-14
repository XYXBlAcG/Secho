import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({ baseURL: "" });

const AUTH_ERROR_TEXT: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "邮箱或密码错误",
  INVALID_EMAIL: "邮箱格式不正确",
  INVALID_PASSWORD: "密码错误",
  PASSWORD_TOO_SHORT: "密码至少 8 位",
  PASSWORD_TOO_LONG: "密码过长",
  USER_ALREADY_EXISTS: "该邮箱已注册",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "该邮箱已注册",
  MISSING_FIELD: "请填写完整",
};

export function formatAuthError(error: {
  message?: string | undefined;
  code?: string | undefined;
}): string {
  const mapped = error.code === undefined ? undefined : AUTH_ERROR_TEXT[error.code];
  return mapped ?? error.message ?? "操作失败，请重试";
}
