import { apiErrorSchema, type ApiErrorCode } from "@chatbot/contracts";

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;

  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof ApiError && error.code === "unauthorized";
}

export async function readApiError(response: Response): Promise<ApiError> {
  const payload: unknown = await response.json().catch(() => undefined);
  const parsed = apiErrorSchema.safeParse(payload);
  if (parsed.success) return new ApiError(response.status, parsed.data.code, parsed.data.message);
  return new ApiError(response.status, "internal", `请求失败（${response.status}）`);
}
