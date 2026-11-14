export const CHARACTER_ADDRESS_MAX_LENGTH = 24;

export interface ParsedCharacterAddress {
  address: string | null;
  error: string | null;
}

export function parseCharacterAddressInput(raw: string): ParsedCharacterAddress {
  const trimmed = raw.trim();
  if (trimmed.length > CHARACTER_ADDRESS_MAX_LENGTH) {
    return { address: null, error: `称呼最多 ${CHARACTER_ADDRESS_MAX_LENGTH} 字` };
  }
  return { address: trimmed.length === 0 ? null : trimmed, error: null };
}
