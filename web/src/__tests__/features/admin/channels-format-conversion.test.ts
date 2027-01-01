import {
  buildExecutionTemplate,
  type ChannelModelRecord,
  defaultChannelSchema,
  defaultTextCapabilities,
  type ExecutionMapping,
} from "@leosa/shared/channels";
import { describe, expect, it } from "vitest";

import {
  channelModelDraftOf,
  convertDraftReferenceMappingsForFormat,
  missingReferenceTargetSources,
  reconcileReferenceVideoModes,
  referenceMappingsSnapshot,
  setDraftEndpointFormat,
  withReferenceMappings,
} from "@/features/admin/channels/channels-drafts";

const TS = "2026-12-22T00:00:00.000Z";

function modelOf(overrides: Partial<ChannelModelRecord> = {}): ChannelModelRecord {
  const capability = overrides.capability ?? "image";
  const protocol = overrides.protocol ?? "openai-image";
  const upstreamModelKey = overrides.upstreamModelKey ?? "flux-pro";
  return {
    id: "cm_1",
    channelId: "ch_1",
    upstreamModelKey,
    capability,
    protocol,
    enabled: true,
    paramSchema: defaultChannelSchema(capability, upstreamModelKey),
    videoModes: null,
    textCapabilities: capability === "text" ? defaultTextCapabilities() : null,
    executionConfig: buildExecutionTemplate(protocol, capability, upstreamModelKey),
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  };
}

describe("渠道模型格式切换草稿辅助", () => {
  it("setDraftEndpointFormat 写入 multipart 覆盖、删除 json 覆盖并保留其他端点", () => {
    const base = channelModelDraftOf(modelOf());
    const withEdits = setDraftEndpointFormat(
      setDraftEndpointFormat(base, "image.generations", "multipart"),
      "image.edits",
      "multipart",
    );
    expect(withEdits.executionConfig.requestFormats).toEqual({
      "image.generations": "multipart",
      "image.edits": "multipart",
    });
    expect(base.executionConfig.requestFormats).toBeUndefined();
    const jsonEdits = setDraftEndpointFormat(withEdits, "image.edits", "json");
    expect(jsonEdits.executionConfig.requestFormats).toEqual({ "image.generations": "multipart" });
    const allJson = setDraftEndpointFormat(jsonEdits, "image.generations", "json");
    expect(allJson.executionConfig.requestFormats).toBeUndefined();
  });

  it("参考映射快照替换只影响参考素材行并保持非参考映射位置", () => {
    const base = channelModelDraftOf(modelOf());
    const snapshot = referenceMappingsSnapshot(base);
    expect(snapshot).toEqual([{ source: "refImages", target: "image_urls", kind: "array" }]);
    snapshot[0]!.target = "pics[]";
    expect(base.executionConfig.mappings.find((mapping) => mapping.source === "refImages")?.target).toBe("image_urls");

    const restored = withReferenceMappings(base, [
      { source: "refImages", target: "image[]", kind: "file[]", singleTarget: "image" },
    ]);
    expect(restored.executionConfig.mappings.map((mapping) => mapping.source)).toEqual(
      base.executionConfig.mappings.map((mapping) => mapping.source),
    );
    expect(restored.executionConfig.mappings.find((mapping) => mapping.source === "ratio")).toEqual(
      base.executionConfig.mappings.find((mapping) => mapping.source === "ratio"),
    );
    expect(restored.executionConfig.mappings.find((mapping) => mapping.source === "refImages")).toEqual({
      source: "refImages",
      target: "image[]",
      kind: "file[]",
      singleTarget: "image",
    });
  });

  it("convertDraftReferenceMappingsForFormat 按当前开放视频模式生成 multipart 分支", () => {
    const videoTemplate = buildExecutionTemplate("openai-video", "video", "sora-2");
    const draft = channelModelDraftOf(
      modelOf({
        capability: "video",
        protocol: "openai-video",
        upstreamModelKey: "sora-2",
        videoModes: { supported: ["image_to_video", "first_last_frame"], default: "image_to_video", limits: {} },
        executionConfig: videoTemplate,
      }),
    );
    const converted = convertDraftReferenceMappingsForFormat(draft, "multipart");
    const refImages = converted.executionConfig.mappings.find((mapping) => mapping.source === "refImages");
    expect(refImages).toMatchObject({
      kind: "byVideoMode",
      byVideoMode: {
        image_to_video: { target: "first_frame", kind: "file[]" },
        first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last_frame"] },
      },
    });
    expect(converted.executionConfig.mappings.filter((mapping) => mapping.source.startsWith("ref")).length).toBe(3);
    expect(draft.executionConfig.mappings.find((mapping) => mapping.source === "refImages")?.kind).toBe("byVideoMode");
  });

  it("reconcileReferenceVideoModes 按当前开放模式补齐缺失分支并保留已有编辑", () => {
    const draft = channelModelDraftOf(
      modelOf({
        capability: "video",
        protocol: "openai-video",
        upstreamModelKey: "sora-2",
        videoModes: {
          supported: ["image_to_video", "first_last_frame"],
          default: "image_to_video",
          limits: {},
        },
        executionConfig: buildExecutionTemplate("openai-video", "video", "sora-2"),
      }),
    );
    const result = reconcileReferenceVideoModes(
      draft,
      [
        {
          source: "refImages",
          target: "",
          kind: "byVideoMode",
          byVideoMode: {
            image_to_video: { target: "custom_frame", kind: "file[]", singleTarget: "frame" },
          },
        },
        { source: "refVideos", target: "", kind: "byVideoMode", byVideoMode: {} },
        { source: "ratio", target: "size", kind: "single" },
      ],
      "multipart",
    );
    expect(result[0]).toEqual({
      source: "refImages",
      target: "",
      kind: "byVideoMode",
      byVideoMode: {
        image_to_video: { target: "custom_frame", kind: "file[]", singleTarget: "frame" },
        first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last_frame"] },
      },
    });
    expect(result[1]?.byVideoMode).toEqual({});
    expect(result[2]).toEqual({ source: "ratio", target: "size", kind: "single" });
  });

  it("missingReferenceTargetSources 检测空白目标名与不完整 pair / byVideoMode 分支", () => {
    const mappings: ExecutionMapping[] = [
      { source: "ratio", target: "", kind: "single" },
      { source: "refImages", target: "", kind: "file[]" },
      { source: "refVideos", target: "", kind: "file-pair", pair: ["first_frame", ""] },
      {
        source: "refAudios",
        target: "",
        kind: "byVideoMode",
        byVideoMode: {
          omni_reference: { target: "", kind: "file[]" },
          video_extend: { target: "", kind: "file[]" },
        },
      },
    ];
    expect(missingReferenceTargetSources(mappings, ["image_to_video", "omni_reference"])).toEqual([
      "refImages",
      "refVideos",
      "refAudios",
    ]);
    expect(
      missingReferenceTargetSources(
        [
          { source: "refImages", target: "image[]", kind: "file[]", singleTarget: "image" },
          {
            source: "refAudios",
            target: "",
            kind: "byVideoMode",
            byVideoMode: { video_extend: { target: "", kind: "file[]" } },
          },
        ],
        ["omni_reference"],
      ),
    ).toEqual(["refAudios"]);
    expect(
      missingReferenceTargetSources(
        [
          {
            source: "refImages",
            target: "",
            kind: "byVideoMode",
            byVideoMode: {
              first_last_frame: { target: "", kind: "file-pair", pair: ["first_frame", "last_frame"] },
              omni_reference: { target: "image[]", kind: "file[]" },
            },
          },
        ],
        ["first_last_frame"],
      ),
    ).toEqual([]);
  });
});
