/**
 * shared/model-config 纯函数契约测试：
 * API Key 掩码、baseUrl → host、model-ui 通配匹配与 [specific, fallback] 解析。
 * 服务端 getModelParams 与前端 findModelParams 共用这些实现，任何语义变化两端同步。
 */
import { describe, expect, it } from "vitest";

import {
  findModelUiHost,
  findModelUiModel,
  hostFromBaseUrl,
  isProviderProtocol,
  maskApiKey,
  matchModelUiPatternKey,
  normalizeCapability,
  resolveModelUiRaw,
} from "@leosa/shared/model-config";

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

describe("hostFromBaseUrl", () => {
  it("合法 URL 提取 hostname（含端口与大小写归一）", () => {
    expect(hostFromBaseUrl("https://api.example.com/v1")).toBe("api.example.com");
    expect(hostFromBaseUrl("HTTPS://API.Example.com:8443/openai")).toBe("api.example.com");
  });

  it("非法 URL 原样返回，供调用方按字符串匹配兜底", () => {
    expect(hostFromBaseUrl("not a url")).toBe("not a url");
    expect(hostFromBaseUrl("")).toBe("");
  });
});

describe("matchModelUiPatternKey", () => {
  it("支持 | 分隔多模式与 * / ? 通配，并转义正则元字符", () => {
    expect(matchModelUiPatternKey("api.example.com", "api.example.com")).toBe(true);
    expect(matchModelUiPatternKey("api.example.com", "apiXexample.com")).toBe(false);
    expect(matchModelUiPatternKey("*.example.com", "a.b.example.com")).toBe(true);
    expect(matchModelUiPatternKey("*.example.com", "example.com")).toBe(false);
    expect(matchModelUiPatternKey("gpt-?.5", "gpt-4.5")).toBe(true);
    expect(matchModelUiPatternKey("gpt-?.5", "gpt-45")).toBe(false);
    expect(matchModelUiPatternKey("foo.com | *.bar.com", "api.bar.com")).toBe(true);
    expect(matchModelUiPatternKey("foo.com | *.bar.com", "baz.com")).toBe(false);
  });

  it("全空模式不匹配任何输入", () => {
    expect(matchModelUiPatternKey("|", "anything")).toBe(false);
    expect(matchModelUiPatternKey("  |  ", "")).toBe(false);
  });
});

describe("findModelUiHost", () => {
  it("跳过 _ 开头的内部键，返回第一个命中的 host 模型表", () => {
    const tree = {
      _default: { llm: {} },
      _endpoints: { llm: {} },
      "api.example.com|*.example.org": { "gpt-4": { llm: { level: 1 } } },
      "*.example.org": { "*": { llm: { level: 2 } } },
    };
    expect(findModelUiHost(tree, "api.example.com")).toEqual({
      hostKey: "api.example.com|*.example.org",
      models: { "gpt-4": { llm: { level: 1 } } },
    });
    // 第一个命中的 host 定案，不再尝试后续 host
    expect(findModelUiHost(tree, "a.example.org")?.hostKey).toBe("api.example.com|*.example.org");
  });

  it("命中键的值不是对象时跳过，继续匹配后续 host；全不匹配返回 null", () => {
    const tree = {
      "*.example.com": ["invalid"],
      "api.example.com": { m: {} },
    };
    expect(findModelUiHost(tree, "api.example.com")?.hostKey).toBe("api.example.com");
    expect(findModelUiHost(tree, "other.net")).toBeNull();
  });
});

describe("findModelUiModel", () => {
  it("精确名优先于通配，且跳过 _ 内部键", () => {
    const models = {
      _hidden: { llm: { source: "hidden" } },
      "*": { llm: { source: "wild" } },
      "gpt-4": { llm: { source: "exact" } },
    };
    expect(findModelUiModel(models, "gpt-4")).toEqual({
      modelKey: "gpt-4",
      caps: { llm: { source: "exact" } },
    });
    expect(findModelUiModel(models, "gpt-4o")?.modelKey).toBe("*");
    // 内部元数据键即使与模型名完全相同也不得走精确匹配命中
    expect(findModelUiModel({ _hidden: { llm: { source: "hidden" } } }, "_hidden")).toBeNull();
  });

  it("精确键对应的值非对象时继续按通配匹配", () => {
    const models = {
      "gpt-4": "broken",
      "gpt-*": { llm: { source: "wild" } },
    };
    expect(findModelUiModel(models, "gpt-4")?.modelKey).toBe("gpt-*");
  });
});

describe("resolveModelUiRaw", () => {
  const tree = {
    _default: {
      llm: { source: "default-llm" },
      image: { source: "default-image" },
    },
    "api.example.com": {
      "gpt-4": { llm: { source: "specific-llm" } },
      "gpt-*": { image: { source: "wild-image" } },
    },
    "*.other.com": {
      "*": { llm: { source: "other-llm" } },
    },
  };

  it("命中 host + 精确模型 + 能力：返回 specific 与 _default fallback", () => {
    expect(resolveModelUiRaw(tree, "api.example.com", "gpt-4", "llm")).toEqual({
      specific: { source: "specific-llm" },
      fallback: { source: "default-llm" },
    });
  });

  it("模型命中但缺少目标能力：回退 _default，不再匹配同 host 其他通配模型", () => {
    expect(resolveModelUiRaw(tree, "api.example.com", "gpt-4", "image")).toEqual({
      specific: null,
      fallback: { source: "default-image" },
    });
  });

  it("精确未命中时按通配模型匹配", () => {
    expect(resolveModelUiRaw(tree, "api.example.com", "gpt-5", "image")).toEqual({
      specific: { source: "wild-image" },
      fallback: { source: "default-image" },
    });
  });

  it("host 通配命中与 host 未命中均正确回落 _default", () => {
    expect(resolveModelUiRaw(tree, "api.other.com", "anything", "llm")).toEqual({
      specific: { source: "other-llm" },
      fallback: { source: "default-llm" },
    });
    expect(resolveModelUiRaw(tree, "unknown.net", "gpt-4", "llm")).toEqual({
      specific: null,
      fallback: { source: "default-llm" },
    });
  });

  it("host 为 null（无供应商）直接走 _default；缺少 _default 时 fallback 为 null", () => {
    expect(resolveModelUiRaw(tree, null, "gpt-4", "llm")).toEqual({
      specific: null,
      fallback: { source: "default-llm" },
    });
    expect(resolveModelUiRaw({ "api.example.com": { m: { llm: { a: 1 } } } }, null, "m", "llm"))
      .toEqual({ specific: null, fallback: null });
    expect(resolveModelUiRaw({}, "api.example.com", "m", "llm")).toEqual({
      specific: null,
      fallback: null,
    });
  });

  it("_default 下能力条目非对象时按缺失处理", () => {
    expect(resolveModelUiRaw({ _default: { llm: "bad" } }, null, "m", "llm")).toEqual({
      specific: null,
      fallback: null,
    });
  });
});

describe("normalizeCapability / isProviderProtocol", () => {
  it("前端/DB 的 text 能力归一为 model-ui 的 llm，其余原样", () => {
    expect(normalizeCapability("text")).toBe("llm");
    expect(normalizeCapability("image")).toBe("image");
    expect(normalizeCapability("video")).toBe("video");
    expect(normalizeCapability("llm")).toBe("llm");
  });

  it("只接受已注册协议", () => {
    expect(isProviderProtocol("openai")).toBe(true);
    expect(isProviderProtocol("ark")).toBe(true);
    expect(isProviderProtocol("anthropic")).toBe(false);
    expect(isProviderProtocol(null)).toBe(false);
  });
});
