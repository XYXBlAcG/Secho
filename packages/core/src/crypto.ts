import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const CIPHER = "aes-256-gcm";
const SALT = "secho:secrets:v1";
const INFO = "secho:llm-provider-settings";
const IV_BYTES = 12;

export class SecretDecryptionError extends Error {
  constructor(message = "密钥解密失败") {
    super(message);
    this.name = "SecretDecryptionError";
  }
}

export interface SecretCipher {
  encrypt(plaintext: string): string;
  decrypt(payload: string): string;
}

export function maskSecret(secret: string): string {
  return secret.length <= 4 ? "…" : `…${secret.slice(-4)}`;
}

export function createSecretCipher(material: string): SecretCipher {
  if (material.trim().length < 32) throw new Error("加密密钥材料至少 32 字符");
  const key = Buffer.from(hkdfSync("sha256", material, SALT, INFO, 32));
  return {
    encrypt(plaintext: string): string {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(CIPHER, key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return [
        "v1",
        iv.toString("base64url"),
        cipher.getAuthTag().toString("base64url"),
        ciphertext.toString("base64url"),
      ].join(".");
    },
    decrypt(payload: string): string {
      const parts = payload.split(".");
      if (parts.length !== 4 || parts[0] !== "v1") throw new SecretDecryptionError("密文格式无效");
      const [, iv, tag, data] = parts;
      if (!iv || !tag || !data) throw new SecretDecryptionError("密文格式无效");
      try {
        const decipher = createDecipheriv(CIPHER, key, Buffer.from(iv, "base64url"));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([
          decipher.update(Buffer.from(data, "base64url")),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        throw new SecretDecryptionError();
      }
    },
  };
}
