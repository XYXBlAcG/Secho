import type { SaveTelegramSettingsInput, TelegramSettingsDto } from "@secho/contracts";
import { maskSecret } from "./crypto.ts";
import type { SecretCipher } from "./crypto.ts";
import type { TelegramBotSettingsRecord } from "./entities.ts";
import type { Clock, TelegramRepository } from "./ports.ts";

const SETTINGS_ID = "singleton";

export interface TelegramSettingsDependencies {
  settings: TelegramRepository;
  cipher: SecretCipher;
  clock: Clock;
}

function toDto(record: TelegramBotSettingsRecord): TelegramSettingsDto {
  return {
    hasToken: true,
    tokenHint: record.tokenHint,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export class TelegramSettingsService {
  private readonly deps: TelegramSettingsDependencies;

  constructor(deps: TelegramSettingsDependencies) {
    this.deps = deps;
  }

  async get(): Promise<TelegramSettingsDto> {
    const record = await this.deps.settings.findSettings();
    if (record === null) return { hasToken: false, tokenHint: null, updatedAt: null };
    return toDto(record);
  }

  async getToken(): Promise<string | null> {
    const record = await this.deps.settings.findSettings();
    return record === null ? null : this.deps.cipher.decrypt(record.tokenCiphertext);
  }

  async save(input: SaveTelegramSettingsInput, updatedBy: string): Promise<TelegramSettingsDto> {
    const record = await this.deps.settings.upsertSettings({
      id: SETTINGS_ID,
      tokenCiphertext: this.deps.cipher.encrypt(input.botToken),
      tokenHint: maskSecret(input.botToken),
      updatedBy,
      updatedAt: this.deps.clock.now(),
    });
    return toDto(record);
  }

  async clear(): Promise<void> {
    await this.deps.settings.deleteSettings();
  }
}
