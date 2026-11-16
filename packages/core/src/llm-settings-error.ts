export type LlmSettingsErrorCode =
  | "invalid_settings"
  | "missing_api_key"
  | "settings_unavailable"
  | "config_not_found"
  | "name_conflict";

export class LlmSettingsError extends Error {
  readonly code: LlmSettingsErrorCode;

  constructor(code: LlmSettingsErrorCode, message: string) {
    super(message);
    this.name = "LlmSettingsError";
    this.code = code;
  }
}
