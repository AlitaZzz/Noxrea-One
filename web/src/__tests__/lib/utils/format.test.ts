/**
 * 通用格式化工具回归测试：字节大小格式化（admin 资源页与通用展示共用）。
 */
import { describe, expect, it } from "vitest";

import { formatBytes,formatByteSize } from "@/lib/utils/format";

describe("formatByteSize / formatBytes", () => {
  it("按 B → PB 单位换算：<100 保留一位小数，>=100 取整，B 不带小数", () => {
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(1023)).toBe("1023 B");
    expect(formatByteSize(1024)).toBe("1.0 KB");
    expect(formatByteSize(1536)).toBe("1.5 KB");
    expect(formatByteSize(1024 * 100)).toBe("100 KB");
    expect(formatByteSize(1024 * 1024 * 1.5)).toBe("1.5 MB");
    expect(formatByteSize(1024 ** 5)).toBe("1.0 PB");
    // 超出内置最大单位时保持 PB 并取整
    expect(formatByteSize(1024 ** 6)).toBe("1024 PB");
  });

  it("formatBytes 对缺失、非正与非法输入返回空串", () => {
    expect(formatBytes()).toBe("");
    expect(formatBytes(null)).toBe("");
    expect(formatBytes(0)).toBe("");
    expect(formatBytes(-1024)).toBe("");
    expect(formatBytes(Number.NaN)).toBe("");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(1024 * 200)).toBe("200 KB");
  });
});
