import { describe, expect, it } from "vitest";
import { CHARACTER_ADDRESS_MAX_LENGTH, parseCharacterAddressInput } from "./address.ts";

describe("parseCharacterAddressInput", () => {
  it("去掉首尾空白后保存", () => {
    expect(parseCharacterAddressInput("  阿澄 ")).toEqual({ address: "阿澄", error: null });
  });

  it("空串与纯空白清空称呼", () => {
    expect(parseCharacterAddressInput("")).toEqual({ address: null, error: null });
    expect(parseCharacterAddressInput("   ")).toEqual({ address: null, error: null });
  });

  it("允许最长 24 字", () => {
    const address = "澄".repeat(CHARACTER_ADDRESS_MAX_LENGTH);
    expect(parseCharacterAddressInput(address)).toEqual({ address, error: null });
  });

  it("超过 24 字时报错且不返回称呼", () => {
    const address = "澄".repeat(CHARACTER_ADDRESS_MAX_LENGTH + 1);
    expect(parseCharacterAddressInput(address)).toEqual({
      address: null,
      error: `称呼最多 ${CHARACTER_ADDRESS_MAX_LENGTH} 字`,
    });
  });

  it("按 trim 后的长度判断", () => {
    const address = "澄".repeat(CHARACTER_ADDRESS_MAX_LENGTH);
    expect(parseCharacterAddressInput(`  ${address}  `).error).toBeNull();
  });
});
