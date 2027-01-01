/**
 * 生成设置归一化纯函数测试：
 * 只纠正已持久化的非法值；未持久化字段不物化默认值；空节点占位比例仅在
 * 目录变化 / 生效模型变化 / 合法比例变更时校正，且尺寸确有差异才返回。
 * 视频模式按目录 videoModes（规则 17）：非法 videoMode 收敛到当前素材可用的模式，
 * 无可用模式时不写破坏值。
 */
import { describe, expect, it } from "vitest";

import { type GenSettingsContext, normalizeGenSettings } from "@/features/canvas/shared/gen-settings-normalize";
import type { CatalogModelOption } from "@/features/canvas/shared/model-catalog";
import { ratioToNodeSize } from "@/features/canvas/shared/ratio-size-pure";
import type { AnyNode } from "@/features/canvas/types";
import { NODE_TYPE } from "@/lib/constants";
import type { VideoModes } from "@/lib/types/models";

const VIDEO_MODES: VideoModes = {
  supported: ["text_to_video", "image_to_video", "first_last_frame", "omni_reference"],
  default: "image_to_video",
  limits: { omni_reference: { maxImages: 4 } },
};

function modelOption(over: Partial<CatalogModelOption> & Pick<CatalogModelOption, "optionId" | "schema" | "videoModes">): CatalogModelOption {
  return {
    value: over.optionId,
    modelCode: over.optionId,
    modelName: over.optionId,
    optionName: "默认",
    description: "",
    tags: [],
    textCapabilities: null,
    ...over,
  };
}

const models: CatalogModelOption[] = [
  modelOption({
    optionId: "opt-a",
    modelCode: "a",
    modelName: "a",
    schema: {
      version: 1,
      fields: [
        { key: "quality", label: "质量", type: "select", options: ["standard", "high"], default: "standard" },
        { key: "ratio", label: "画幅比例", type: "select", options: ["16:9", "9:16"], default: "16:9" },
      ],
    },
    videoModes: null,
  }),
  modelOption({
    optionId: "opt-b",
    modelCode: "b",
    modelName: "b",
    schema: {
      version: 1,
      fields: [{ key: "ratio", label: "画幅比例", type: "select", options: ["1:1"], default: "1:1" }],
    },
    videoModes: null,
  }),
  modelOption({
    optionId: "opt-v",
    modelCode: "v",
    modelName: "v",
    schema: {
      version: 1,
      fields: [{ key: "ratio", label: "画幅比例", type: "select", options: ["16:9"], default: "16:9" }],
    },
    videoModes: VIDEO_MODES,
  }),
  modelOption({
    optionId: "opt-n",
    modelCode: "n",
    modelName: "n",
    schema: {
      version: 1,
      fields: [
        { key: "seconds", label: "时长", type: "slider", min: 4, max: 30, step: 1, default: 5 },
        { key: "temperature", label: "温度", type: "number", min: 0, max: 2, step: 0.1, default: 0.7 },
        { key: "generateAudio", label: "生成音频", type: "switch", default: false },
      ],
    },
    videoModes: null,
  }),
];

function makeCtx(
  nodes: AnyNode[] = [],
  edges: { source: string; target: string }[] = [],
  catalogModels: CatalogModelOption[] = models,
): GenSettingsContext {
  return { models: catalogModels, nodes, edges };
}

function imageNode(options: { id?: string; src?: string; style?: Record<string, number> } = {}): AnyNode {
  return {
    id: options.id ?? "img-node",
    type: NODE_TYPE.IMAGE,
    position: { x: 0, y: 0 },
    style: options.style,
    data: {
      label: "",
      src: options.src ?? "",
      lockAspectRatio: false,
      naturalWidth: 0,
      naturalHeight: 0,
    },
  } as unknown as AnyNode;
}

function videoNode(): AnyNode {
  return {
    id: "vid-node",
    type: NODE_TYPE.VIDEO,
    position: { x: 0, y: 0 },
    data: { label: "", src: "", naturalWidth: 0, naturalHeight: 0 },
  } as unknown as AnyNode;
}

function imageSettings(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: "image", prompt: "", modelKey: "opt-a", refOrder: [], ...over };
}

function videoSettings(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "video",
    prompt: "",
    modelKey: "opt-v",
    refOrder: [],
    refAudioOrder: [],
    refVideoOrder: [],
    ...over,
  };
}

/** 构造目标视频节点 + 若干上游图片节点与连线 */
function videoWithImages(count: number): { node: AnyNode; ctx: GenSettingsContext } {
  const node = videoNode();
  const upstream = Array.from({ length: count }, (_, i) =>
    imageNode({ id: `up-${i}`, src: `https://cdn.example/${i}.png` }));
  const edges = upstream.map((n) => ({ source: n.id, target: node.id }));
  return { node, ctx: makeCtx([node, ...upstream], edges) };
}

describe("normalizeGenSettings", () => {
  it("非生成节点不处理", () => {
    const audio = {
      id: "aud-node",
      type: NODE_TYPE.AUDIO,
      position: { x: 0, y: 0 },
      data: { label: "", src: "" },
    } as unknown as AnyNode;
    expect(normalizeGenSettings(audio, imageSettings(), makeCtx())).toBeNull();
  });

  it("模型目录未就绪时保持现状", () => {
    expect(
      normalizeGenSettings(
        imageNode(),
        imageSettings({ modelKey: "gone/model" }),
        { ...makeCtx(), models: [] },
      ),
    ).toBeNull();
  });

  it("悬空 modelKey 回退到第一个可用选项", () => {
    const result = normalizeGenSettings(
      imageNode(),
      imageSettings({ modelKey: "gone/model" }),
      makeCtx(),
    );
    expect(result?.genSettings?.modelKey).toBe("opt-a");
  });

  it("空 modelKey 物化为回退链解析出的模型并写回节点", () => {
    const result = normalizeGenSettings(imageNode(), imageSettings({ modelKey: "" }), makeCtx());
    expect(result?.genSettings?.modelKey).toBe("opt-a");
    expect(
      normalizeGenSettings(imageNode(), imageSettings({ modelKey: undefined }), makeCtx())?.genSettings?.modelKey,
    ).toBe("opt-a");
  });

  it("字段值越界纠偏到默认值，且二次归一化幂等", () => {
    const first = normalizeGenSettings(imageNode(), imageSettings({ quality: "ultra" }), makeCtx());
    expect(first?.genSettings).toMatchObject({ quality: "standard" });

    const second = normalizeGenSettings(imageNode(), first!.genSettings!, makeCtx());
    expect(second).toBeNull();
  });

  it("合法字段值不写回", () => {
    expect(
      normalizeGenSettings(imageNode(), imageSettings({ quality: "high" }), makeCtx()),
    ).toBeNull();
  });

  it("数值字段越界夹取、非法回退默认值，开关非布尔回退默认值，且二次归一化幂等", () => {
    const first = normalizeGenSettings(
      imageNode(),
      imageSettings({
        modelKey: "opt-n",
        seconds: 99,
        temperature: "hot",
        generateAudio: "yes",
      }),
      makeCtx(),
    );
    expect(first?.genSettings).toMatchObject({
      seconds: 30,
      temperature: 0.7,
      generateAudio: false,
    });
    const second = normalizeGenSettings(imageNode(), first!.genSettings!, makeCtx());
    expect(second).toBeNull();
  });

  it("数值字段低于下限夹取到 min，合法数值与布尔值不写回", () => {
    const low = normalizeGenSettings(
      imageNode(),
      imageSettings({ modelKey: "opt-n", seconds: 1 }),
      makeCtx(),
    );
    expect(low?.genSettings).toMatchObject({ seconds: 4 });
    expect(
      normalizeGenSettings(
        imageNode(),
        imageSettings({ modelKey: "opt-n", seconds: 12, temperature: 1.5, generateAudio: true }),
        makeCtx(),
      ),
    ).toBeNull();
  });

  it("比例值越界纠偏时同步空节点占位框", () => {
    const result = normalizeGenSettings(
      imageNode({ style: { width: 10, height: 10 } }),
      imageSettings({ ratio: "4:3" }),
      makeCtx(),
    );
    expect(result?.genSettings?.ratio).toBe("16:9");
    expect(result?.applyRatio).toBe("16:9");
  });

  it("非法 videoMode 随上游素材收敛，合法值保持不写", () => {
    const { node, ctx } = videoWithImages(1);
    expect(normalizeGenSettings(node, videoSettings({ videoMode: "image_to_video" }), ctx)).toBeNull();
    expect(
      normalizeGenSettings(node, videoSettings({ videoMode: "text_to_video" }), ctx)?.genSettings?.videoMode,
    ).toBe("image_to_video");
  });

  it("无可用视频模式时不写入破坏值", () => {
    const { node, ctx } = videoWithImages(5);
    const settings = videoSettings({ videoMode: "omni_reference" });
    expect(normalizeGenSettings(node, settings, ctx)).toBeNull();
  });

  it("未持久化 videoMode 不物化默认值", () => {
    const { node, ctx } = videoWithImages(0);
    expect(normalizeGenSettings(node, videoSettings({ videoMode: undefined }), ctx)).toBeNull();
    expect(normalizeGenSettings(node, videoSettings(), ctx)).toBeNull();
  });

  it("写入入口：合法比例变更时让空节点占位框跟随（尺寸确有差异）", () => {
    const node = imageNode({ style: { width: 10, height: 10 } });
    const previous = imageSettings({ ratio: "16:9" });
    const result = normalizeGenSettings(node, imageSettings({ ratio: "9:16" }), makeCtx(), { previous });
    expect(result?.applyRatio).toBe("9:16");
    expect(result?.genSettings).toBeUndefined();
  });

  it("写入入口：比例未变化或占位框尺寸已一致时不返回 applyRatio", () => {
    const node = imageNode({ style: { width: 10, height: 10 } });
    const previous = imageSettings({ ratio: "16:9" });
    expect(normalizeGenSettings(node, imageSettings({ ratio: "16:9" }), makeCtx(), { previous })).toBeNull();

    const size = ratioToNodeSize("9:16")!;
    const matched = imageNode({ style: { width: size.width, height: size.height } });
    expect(
      normalizeGenSettings(matched, imageSettings({ ratio: "9:16" }), makeCtx(), { previous }),
    ).toBeNull();
  });

  it("写入入口：有内容节点修改比例不校正占位框", () => {
    const node = imageNode({ src: "https://cdn.example/a.png", style: { width: 10, height: 10 } });
    expect(
      normalizeGenSettings(
        node,
        imageSettings({ ratio: "9:16" }),
        makeCtx(),
        { previous: imageSettings({ ratio: "16:9" }) },
      ),
    ).toBeNull();
  });

  it("目录变化时空节点占位框跟随模型默认比例（尺寸确有差异）", () => {
    const size = ratioToNodeSize("16:9")!;
    const node = imageNode({ style: { width: size.width + 100, height: size.height } });
    const result = normalizeGenSettings(node, imageSettings(), makeCtx(), { placeholder: true });
    expect(result?.applyRatio).toBe("16:9");
    expect(result?.genSettings).toBeUndefined();
  });

  it("尺寸已经一致时不产生写入", () => {
    const size = ratioToNodeSize("16:9")!;
    const node = imageNode({ style: { width: size.width, height: size.height } });
    expect(normalizeGenSettings(node, imageSettings(), makeCtx(), { placeholder: true })).toBeNull();
  });

  it("连线变化不重排用户调整过的占位框", () => {
    expect(
      normalizeGenSettings(
        imageNode({ style: { width: 10, height: 10 } }),
        imageSettings(),
        makeCtx(),
        { placeholder: false },
      ),
    ).toBeNull();
  });

  it("有内容节点不校正占位框", () => {
    const node = imageNode({ src: "https://cdn.example/a.png", style: { width: 10, height: 10 } });
    expect(normalizeGenSettings(node, imageSettings(), makeCtx(), { placeholder: true })).toBeNull();
  });

  it("写入入口仅在生效模型变化时校正占位框", () => {
    const node = imageNode({ style: { width: 10, height: 10 } });
    const previous = imageSettings({ modelKey: "opt-a" });

    // 改提示词：生效模型不变 → 不动占位框
    expect(
      normalizeGenSettings(node, imageSettings({ prompt: "hi" }), makeCtx(), { previous }),
    ).toBeNull();

    // 切换模型：新模型默认比例落位
    const switched = normalizeGenSettings(node, imageSettings({ modelKey: "opt-b" }), makeCtx(), {
      previous,
    });
    expect(switched?.applyRatio).toBe("1:1");
  });

  it("图片 auto 自动尺寸不参与比例换算与占位框尺寸校正", () => {
    const autoModel = modelOption({
      optionId: "opt-auto",
      modelCode: "auto",
      modelName: "auto",
      schema: {
        version: 1,
        fields: [{ key: "ratio", label: "画幅比例", type: "select", options: ["16:9", "auto"], default: "auto" }],
      },
      videoModes: null,
    });
    const catalog = [autoModel, ...models];
    expect(ratioToNodeSize("auto")).toBeNull();

    // 默认比例为 auto：空节点占位框不变，也不返回 applyRatio
    expect(
      normalizeGenSettings(
        imageNode({ style: { width: 10, height: 10 } }),
        imageSettings({ modelKey: "opt-auto" }),
        makeCtx([], [], catalog),
        { placeholder: true },
      ),
    ).toBeNull();

    // schema 声明 auto 时已持久化的 auto 视为合法，不写回也不改占位框
    expect(
      normalizeGenSettings(
        imageNode({ style: { width: 10, height: 10 } }),
        imageSettings({ modelKey: "opt-auto", ratio: "auto" }),
        makeCtx([], [], catalog),
        { placeholder: true },
      ),
    ).toBeNull();

    // 未声明 auto 的模型持久化 auto：按 schema 回退到默认数字比例并校正占位框
    const fallback = normalizeGenSettings(
      imageNode({ style: { width: 10, height: 10 } }),
      imageSettings({ modelKey: "opt-a", ratio: "auto" }),
      makeCtx(),
      { placeholder: true },
    );
    expect(fallback?.genSettings?.ratio).toBe("16:9");
    expect(fallback?.applyRatio).toBe("16:9");
  });
});
