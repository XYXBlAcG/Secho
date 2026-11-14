import { describe, expect, it } from "vitest";
import { SecretDecryptionError, createSecretCipher } from "./crypto.ts";

const material = "0123456789abcdef0123456789abcdef";

describe("createSecretCipher", () => {
  it("round trips secrets", () => {
    const cipher = createSecretCipher(material);
    const encrypted = cipher.encrypt("sk-test-secret-value");
    expect(encrypted).not.toContain("sk-test-secret-value");
    expect(cipher.decrypt(encrypted)).toBe("sk-test-secret-value");
  });

  it("uses a fresh IV per encryption", () => {
    const cipher = createSecretCipher(material);
    expect(cipher.encrypt("same")).not.toBe(cipher.encrypt("same"));
  });

  it("detects tampering", () => {
    const cipher = createSecretCipher(material);
    const encrypted = cipher.encrypt("secret");
    const tampered = `${encrypted.slice(0, -2)}aa`;
    expect(() => cipher.decrypt(tampered)).toThrow(SecretDecryptionError);
  });

  it("rejects other key material", () => {
    const encrypted = createSecretCipher(material).encrypt("secret");
    const other = createSecretCipher("ffffffffffffffffffffffffffffffff");
    expect(() => other.decrypt(encrypted)).toThrow(SecretDecryptionError);
  });

  it("requires at least 32 characters of key material", () => {
    expect(() => createSecretCipher("short")).toThrow(/32/);
  });
});
