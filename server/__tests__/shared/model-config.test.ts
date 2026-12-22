/**
 * shared/channels 管理端复用工具契约测试：API Key 掩码。
 */
import { describe, expect, it } from "vitest";

import { maskApiKey } from "@leosa/shared/channels";

describe("maskApiKey", () => {
  it("空值与不超过 8 位的密钥整体掩码为 8 个星号", () => {
    expect(maskApiKey("")).toBe("********");
    expect(maskApiKey("12345678")).toBe("********");
    expect(maskApiKey("abc")).toBe("********");
  });

  it("超过 8 位保留前 4 后 4，中间等长星号保持原长度", () => {
    expect(maskApiKey("123456789")).toBe("1234*6789");
    expect(maskApiKey("sk-1234567890")).toBe("sk-1*****7890");
    const masked = maskApiKey("sk-abcdefghijklmnopqrstuvwxyz");
    expect(masked).toHaveLength("sk-abcdefghijklmnopqrstuvwxyz".length);
    expect(masked.startsWith("sk-a")).toBe(true);
    expect(masked.endsWith("wxyz")).toBe(true);
    expect(masked).not.toContain("defgh");
  });
});
