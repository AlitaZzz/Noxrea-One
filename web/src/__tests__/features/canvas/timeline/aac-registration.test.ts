import { registerAacEncoder } from "@mediabunny/aac-encoder";
import { canEncodeAudio } from "mediabunny";
import { describe, expect, it } from "vitest";

describe("AAC 扩展注册", () => {
  it("注册后 canEncodeAudio 对 48kHz 双声道 AAC 返回可用", async () => {
    // 时间线导出依赖该扩展摆脱浏览器原生 AAC；注册是全局能力且无注销 API
    registerAacEncoder();
    expect(
      await canEncodeAudio("aac", { sampleRate: 48000, numberOfChannels: 2 }),
    ).toBe(true);
  });
});
