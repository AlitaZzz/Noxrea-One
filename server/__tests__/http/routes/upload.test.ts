import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  persist: vi.fn(),
  save: vi.fn(),
  probeUpload: vi.fn(),
  aggregate: vi.fn(),
  findUnique: vi.fn(),
  userFindUnique: vi.fn(),
  projectFindFirst: vi.fn(),
  redisGet: vi.fn(),
  redisSet: vi.fn(),
}));

vi.mock("@server/core/settings", async () => (await import("../../helpers/settings")).settingsModuleMock());

vi.mock("@server/core/database/client", () => ({
  prisma: {
    fileObject: { findUnique: mocks.findUnique, aggregate: mocks.aggregate },
    user: { findUnique: mocks.userFindUnique },
    canvasProject: { findFirst: mocks.projectFindFirst },
  },
}));

vi.mock("@server/core/redis/client", () => ({
  getRequestPathRedis: () => ({ get: mocks.redisGet, set: mocks.redisSet }),
}));

vi.mock("@server/core/config", () => ({
  getConfig: () => ({
    UPLOAD_BATCH_MAX_MB: 2,
    UPLOAD_DERIVED_BODY_MAX_MB: 32,
    UPLOAD_DIR: "uploads",
    LOG_LEVEL: "silent",
    ALLOW_INSECURE_SECRETS: true,
  }),
}));

vi.mock("@server/http/middleware/auth", () => ({
  authenticateRequest: mocks.authenticate,
}));

vi.mock("@server/services/storage/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@server/services/storage/service")>();
  // 真实 LocalStorageBackend 实例（media-source 按原型判型），仅覆写 put 为 spy；
  // 本测试不触盘：put 被覆写，源解析只做 key→路径换算
  const { LocalStorageBackend } = await import("@server/services/storage/backends/local");
  const backend = new LocalStorageBackend(process.cwd());
  (backend as unknown as { put: unknown }).put = mocks.save;
  return {
    ...actual,
    getStorageBackend: () => backend,
  };
});

vi.mock("@server/services/storage/persist", () => ({
  persistFileObject: mocks.persist,
}));
vi.mock("@server/services/storage/file-object-reservation", () => ({
  reserveAndWriteFileObject: async (_input: unknown, write: () => Promise<void>) => {
    await write();
  },
}));

vi.mock("@server/services/storage/media-probe", () => ({
  probeUploadVideo: mocks.probeUpload,
}));

import { router } from "@server/http/routes/upload";
import { resetTestSettings } from "../../helpers/settings";

const MB = 1024 * 1024;

beforeEach(() => {
  vi.clearAllMocks();
  resetTestSettings({
    "upload.max_file_mb": 1,
    "upload.batch_max_files": 20,
    "upload.batch_max_concurrent": 1,
    "upload.batch_max_pending": 2,
  });
  mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000001" } });
  mocks.persist.mockResolvedValue({ width: null, height: null, duration: null });
  mocks.probeUpload.mockResolvedValue(undefined);
  mocks.aggregate.mockResolvedValue({ _sum: { size: null } });
  // 配额判定去重感知（quota.ts findQuotaViolation）：中转通道净增内容预检会查既有行，默认未命中
  mocks.findUnique.mockResolvedValue(null);
  // 用户未设置专属配额（quota_bytes NULL）→ 跟随全局默认 storage.quota.default_mb
  mocks.userFindUnique.mockResolvedValue(null);
  mocks.projectFindFirst.mockResolvedValue({
    canvasData: JSON.stringify({ nodes: [{ id: "timeline-1", type: "timeline-node" }] }),
  });
  mocks.redisSet.mockResolvedValue("OK");
  mocks.redisGet.mockResolvedValue(null);
});

const errorOf = async (res: Response): Promise<{ error: string; ctx?: unknown }> =>
  (await res.json()) as { error: string; ctx?: unknown };

describe("POST /api/files/upload 体积校验", () => {
  it("Content-Length 已超限（含 multipart 余量）时 413，不进入 multipart 解析", async () => {
    // 声明 4MB > 2MB 批次限制 + 1MB 余量：必须在缓冲整个请求体之前拒绝
    const res = await router.request("/api/files/upload", {
      method: "POST",
      headers: { "content-length": String(4 * MB) },
      body: "x".repeat(1024),
    });
    expect(res.status).toBe(413);
    const body = await errorOf(res);
    expect(body.error).toBe("upload.batch_too_large");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("Content-Length 在余量内但单文件超限时返回逐项失败", async () => {
    // 1.5MB：请求总长低于 2MB 预检阈值，走到逐字段 size 校验才拒绝
    const form = new FormData();
    form.append("file", new File([new Uint8Array(1.5 * MB).fill(0x61)], "a.png", { type: "image/png" }));
    const res = await router.request("/api/files/upload", {
      method: "POST",
      body: form,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ ok: boolean; error?: { code: string } }> } };
    expect(body.data.items[0]).toMatchObject({ ok: false, error: { code: "upload.file_too_large" } });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("一个请求返回批次内每个文件的独立结果", async () => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" }));
    form.append("file", new File([new Uint8Array([4, 5, 6])], "b.png", { type: "image/png" }));

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ index: number; ok: boolean }> } };
    expect(body.data.items).toHaveLength(2);
    expect(body.data.items).toEqual([
      expect.objectContaining({ index: 0, ok: true }),
      expect.objectContaining({ index: 1, ok: true }),
    ]);
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });

  it("批次超过文件数上限时在解析后拒绝整个请求", async () => {
    const form = new FormData();
    for (let i = 0; i < 21; i++) {
      form.append("file", new File([new Uint8Array([1])], `${i}.png`, { type: "image/png" }));
    }

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(413);
    expect((await errorOf(res)).error).toBe("upload.batch_too_large");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("请求体在余量内但批次总字节超限时由 handler 复验拒绝", async () => {
    // 2 × 1.2MB = 2.4MB：超过 2MB 批次总字节上限，但低于 bodyLimit 的 3MB 预检阈值，
    // 必须走到 handler 的 totalBytes 复验分支才拒绝
    const form = new FormData();
    form.append("file", new File([new Uint8Array(1.2 * MB).fill(0x61)], "a.png", { type: "image/png" }));
    form.append("file", new File([new Uint8Array(1.2 * MB).fill(0x62)], "b.png", { type: "image/png" }));

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(413);
    expect((await errorOf(res)).error).toBe("upload.batch_too_large");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("重复内容文件复用同一存储对象（哈希幂等）", async () => {
    const form = new FormData();
    const content = new Uint8Array([7, 8, 9, 10]);
    form.append("file", new File([content], "a.png", { type: "image/png" }));
    form.append("file", new File([content], "b.png", { type: "image/png" }));

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ index: number; ok: boolean }> } };
    expect(body.data.items.every((item) => item.ok)).toBe(true);
    // 相同内容 -> 相同哈希 -> 相同 storageKey；存储层与持久化各自按 key 幂等
    expect(mocks.save).toHaveBeenCalledTimes(2);
    const keys = mocks.save.mock.calls.map((call) => call[0]);
    expect(keys[0]).toBe(keys[1]);
  });

  it("混合合法、超限和不支持文件：合法成功，错误文件各自返回独立原因", async () => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1, 2, 3])], "ok.png", { type: "image/png" }));
    // SVG 已移出上传白名单：扩展名与 MIME 双双拒绝
    form.append("file", new File([new Uint8Array([1, 2, 3])], "vector.svg", { type: "image/svg+xml" }));
    form.append("file", new File([new Uint8Array(1.5 * MB)], "huge.png", { type: "image/png" }));

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ index: number; ok: boolean; error?: { code: string } }> } };
    expect(body.data.items[0]).toMatchObject({ index: 0, ok: true });
    expect(body.data.items[1]).toMatchObject({ index: 1, ok: false, error: { code: "upload.unsupported_type" } });
    expect(body.data.items[2]).toMatchObject({ index: 2, ok: false, error: { code: "upload.file_too_large" } });
    // 仅合法文件落盘
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it("未携带文件时请求级失败", async () => {
    const res = await router.request("/api/files/upload", { method: "POST", body: new FormData() });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).error).toBe("upload.no_file");
  });

  it("文件数恰好在上限内时整批成功", async () => {
    const form = new FormData();
    for (let i = 0; i < 20; i++) {
      form.append("file", new File([new Uint8Array([i])], `${i}.png`, { type: "image/png" }));
    }

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ ok: boolean }> } };
    expect(body.data.items).toHaveLength(20);
    expect(body.data.items.every((item) => item.ok)).toBe(true);
  });

  it("同一用户并发批次按 FIFO 排队，队列满时超额请求收到 429", async () => {
    mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-000000000063" } });
    const saveOrder: string[] = [];
    let releaseSave!: () => void;
    let markSaveStarted!: () => void;
    const saveStarted = new Promise<void>((resolve) => { markSaveStarted = resolve; });
    const saveReleased = new Promise<void>((resolve) => { releaseSave = resolve; });
    mocks.save.mockImplementation(async (key: string) => {
      saveOrder.push(key);
      markSaveStarted();
      await saveReleased;
    });

    const formOf = (byte: number) => {
      const f = new FormData();
      f.append("file", new File([new Uint8Array([byte])], `${byte}.png`, { type: "image/png" }));
      return f;
    };
    // 并发 1：first 占用槽位，second/third 排队（upload.batch_max_pending=2），fourth 超额
    const first = router.request("/api/files/upload", { method: "POST", body: formOf(1) });
    await saveStarted;
    const second = router.request("/api/files/upload", { method: "POST", body: formOf(2) });
    const third = router.request("/api/files/upload", { method: "POST", body: formOf(3) });
    // 宏任务等待：微任务队列清空后 second/third 均已入队
    await new Promise((resolve) => setTimeout(resolve, 0));
    const fourth = router.request("/api/files/upload", { method: "POST", body: formOf(4) });
    // 429 拒绝不依赖槽位，先于 releaseSave 确定性完成（避免与槽位释放竞争）
    const fourthRes = await fourth;
    expect(fourthRes.status).toBe(429);
    expect(((await fourthRes.json()) as { error: string }).error).toBe("upload.too_many_pending");
    // 验收标准：429 带可计算的重试信息
    expect(fourthRes.headers.get("Retry-After")).toBe("1");

    releaseSave();
    for (const r of [first, second, third]) expect((await r).status).toBe(200);

    // FIFO：save（即获得槽位）的顺序与排队顺序一致
    const keys = await Promise.all(
      [first, second, third].map(async (r) => {
        const body = (await (await r).json()) as { data: { items: Array<{ data: { key: string } }> } };
        return body.data.items[0].data.key;
      }),
    );
    expect(saveOrder).toEqual(keys);
  });

  describe("derived 中转授权", () => {
    const authHeader = { "x-leosa-derived-authorization": "server-issued-token" };
    const authRecord = JSON.stringify({
      userId: "01900000-0000-7000-8000-000000000001",
      purpose: "timeline-export",
      projectId: "p1",
      intentId: "intent-1",
      timelineNodeId: "timeline-1",
    });

    async function issueAuth(): Promise<void> {
      const res = await router.request("/api/files/upload-derived-authorization", {
        method: "POST",
        body: JSON.stringify({
          project_id: "p1",
          timeline_node_id: "timeline-1",
          intent_id: "intent-1",
          purpose: "timeline-export",
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { authorization: string } };
      expect(body.data.authorization).toBeTruthy();
    }

    it("授权端点拒绝超过 JSON 体积上限的请求体", async () => {
      const res = await router.request("/api/files/upload-derived-authorization", {
        method: "POST",
        headers: { "content-length": String(128 * 1024) },
        body: "{}",
      });
      expect(res.status).toBe(413);
      expect((await errorOf(res)).error).toBe("common.body_too_large");
      expect(mocks.redisSet).not.toHaveBeenCalled();
    });

    it("签发前校验画布归属与节点存在", async () => {
      mocks.projectFindFirst.mockResolvedValueOnce(null);
      const res = await router.request("/api/files/upload-derived-authorization", {
        method: "POST",
        body: JSON.stringify({
          project_id: "p1",
          timeline_node_id: "timeline-1",
          intent_id: "intent-1",
          purpose: "timeline-export",
        }),
      });
      expect(res.status).toBe(404);
      expect((await errorOf(res)).error).toBe("canvas.project_not_found");
      expect(mocks.redisSet).not.toHaveBeenCalled();
    });

    it("无授权时 ?source=derived 不能放宽单文件或批次体积限制", async () => {
      const form = new FormData();
      form.append("file", new File([new Uint8Array(1.5 * MB)], "export.mp4", { type: "video/mp4" }));
      const res = await router.request("/api/files/upload?source=derived", { method: "POST", body: form });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { items: Array<{ ok: boolean; error?: { code: string } }> } };
      expect(body.data.items[0]).toMatchObject({ ok: false, error: { code: "upload.file_too_large" } });
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("无授权时 ?source=derived 仍是普通加工来源，按普通限制上传并记录来源", async () => {
      const form = new FormData();
      form.append("file", new File([new Uint8Array(64)], "crop.png", { type: "image/png" }));
      const res = await router.request("/api/files/upload?source=derived", { method: "POST", body: form });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { items: Array<{ ok: boolean }> } };
      expect(body.data.items[0].ok).toBe(true);
      expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({ source: "derived" }));
    });

    it("持有效授权时按独立请求体上限分派，单文件大小不受普通上限约束", async () => {
      await issueAuth();
      mocks.redisGet.mockResolvedValueOnce(authRecord);
      const form = new FormData();
      form.append("file", new File([new Uint8Array(1.5 * MB)], "export.mp4", { type: "video/mp4" }));
      const res = await router.request("/api/files/upload?source=derived", {
        method: "POST",
        headers: authHeader,
        body: form,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { items: Array<{ ok: boolean }> } };
      expect(body.data.items[0].ok).toBe(true);
      expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({ source: "derived" }));
      expect(mocks.save).toHaveBeenCalledTimes(1);
    });

    it("derived 批次超限的 413 携带 derived 限额，而非普通批次限额", async () => {
      await issueAuth();
      mocks.redisGet.mockResolvedValueOnce(authRecord);
      // 普通批次为 20 个文件 / 2MB；derived 为单文件批次 / 32MB 请求体
      const form = new FormData();
      form.append("file", new File([new Uint8Array([1])], "a.mp4", { type: "video/mp4" }));
      form.append("file", new File([new Uint8Array([2])], "b.mp4", { type: "video/mp4" }));
      const res = await router.request("/api/files/upload?source=derived", {
        method: "POST",
        headers: authHeader,
        body: form,
      });
      expect(res.status).toBe(413);
      expect(await errorOf(res)).toMatchObject({
        error: "upload.batch_too_large",
        ctx: { files: 1, totalMb: 32 },
      });
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("derived 请求体预检超限的 413 同样携带 derived 限额", async () => {
      await issueAuth();
      mocks.redisGet.mockResolvedValueOnce(authRecord);
      // 声明 34MB > derived 32MB + 1MB 余量；普通通道只有 2MB，若用错限额文案会失真
      const res = await router.request("/api/files/upload?source=derived", {
        method: "POST",
        headers: { ...authHeader, "content-length": String(34 * MB) },
        body: "x".repeat(1024),
      });
      expect(res.status).toBe(413);
      expect(await errorOf(res)).toMatchObject({
        error: "upload.batch_too_large",
        ctx: { files: 1, totalMb: 32 },
      });
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("授权失效时不回退普通上传，也不提权", async () => {
      const form = new FormData();
      form.append("file", new File([new Uint8Array([1])], "export.mp4", { type: "video/mp4" }));
      const res = await router.request("/api/files/upload?source=derived", {
        method: "POST",
        headers: authHeader,
        body: form,
      });
      expect(res.status).toBe(403);
      expect((await errorOf(res)).error).toBe("upload.authorization_invalid");
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it("配额不足时 derived 上传仍被拒绝", async () => {
      await issueAuth();
      mocks.redisGet.mockResolvedValueOnce(authRecord);
      resetTestSettings({
        "upload.max_file_mb": 1,
        "upload.batch_max_files": 20,
        "upload.batch_max_concurrent": 1,
        "upload.batch_max_pending": 2,
        "storage.quota.default_mb": 1,
      });
      mocks.aggregate.mockResolvedValue({ _sum: { size: BigInt(1048576) } });
      const form = new FormData();
      form.append("file", new File([new Uint8Array(1000)], "export.mp4", { type: "video/mp4" }));
      const res = await router.request("/api/files/upload?source=derived", {
        method: "POST",
        headers: authHeader,
        body: form,
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { items: Array<{ error?: { code: string } }> } };
      expect(body.data.items[0].error?.code).toBe("upload.quota_exceeded");
      expect(mocks.save).not.toHaveBeenCalled();
    });
  });

  it("无 Content-Length 的超限请求在达到批次上限后停止读取", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let pulls = 0;
    let readPastLimit = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(chunk);
        if (pulls === 8) controller.close();
      },
      cancel() { readPastLimit = pulls > 4; },
    }, { highWaterMark: 0 });
    const request = new Request("http://localhost/api/files/upload", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=missing" },
      body,
      duplex: "half",
    } as RequestInit & { duplex: "half" });

    const response = await router.fetch(request);

    expect(response.status).toBe(413);
    expect(readPastLimit).toBe(false);
    expect(pulls).toBe(4);
  });

  it("队列已满时 chunked 请求在读取任何 body 字节前返回 429", async () => {
    const { waitForUserConcurrency } = await import("@server/core/ratelimit/concurrency");
    mocks.authenticate.mockResolvedValue({ user: { id: "201" } });
    const release = await waitForUserConcurrency("upload", "201", 1, undefined, 2);
    const waiting = [
      waitForUserConcurrency("upload", "201", 1, undefined, 2),
      waitForUserConcurrency("upload", "201", 1, undefined, 2),
    ];
    let pulled = 0;
    const request = new Request("http://localhost/api/files/upload", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=test" },
      body: new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); } }, { highWaterMark: 0 }),
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    try {
      const response = await router.fetch(request);
      expect(response.status).toBe(429);
      expect(pulled).toBe(0);
    } finally {
      release();
      for (const pending of waiting) (await pending)();
    }
  });

  it.each([
    ["vector.svg", "image/png", "<svg xmlns='http://www.w3.org/2000/svg'/>"],
    ["vector.png", "image/svg+xml", "<svg/>"],
    ["vector.png", "image/png", "<?xml version='1.0'?><!--comment--><svg/>"],
    ["vector.png", "image/png", " ".repeat(9000) + "<svg/>"],
  ])("拒绝 SVG 伪装：%s / %s", async (name, type, content) => {
    const form = new FormData();
    form.append("file", new File([content], name, { type }));
    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ ok: boolean; error?: { code: string } }> } };
    expect(body.data.items[0]).toMatchObject({ ok: false, error: { code: "upload.unsupported_type" } });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("拒绝 UTF-16 编码的改名 SVG", async () => {
    const form = new FormData();
    form.append("file", new File([Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<svg/>", "utf16le")])], "vector.png", { type: "image/png" }));
    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    const body = (await res.json()) as { data: { items: Array<{ error?: { code: string } }> } };
    expect(body.data.items[0].error?.code).toBe("upload.unsupported_type");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("视频探测完成前不释放批次租约，完成后保留截断提示", async () => {
    mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-0000000000ca" } });
    let finish!: (warning: { declared: number; decodable: number }) => void;
    // 门槛内聚于 probeUploadVideo 后调用方无条件调用：仅首个调用（视频）挂起，
    // 后续调用（非视频 key 即时 undefined / 同批其他文件）落回 mockResolvedValue(undefined)
    mocks.probeUpload.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1])], "video.mp4", { type: "video/mp4" }));
    const video = router.request("/api/files/upload", { method: "POST", body: form });
    await vi.waitFor(() => expect(mocks.probeUpload).toHaveBeenCalledTimes(1));
    // 属主随体检透传（媒体池个人名额按用户计费）
    expect(mocks.probeUpload.mock.calls[0][1]).toBe("01900000-0000-7000-8000-0000000000ca");
    const imageForm = new FormData();
    imageForm.append("file", new File([new Uint8Array([2])], "image.png", { type: "image/png" }));
    const next = router.request("/api/files/upload", { method: "POST", body: imageForm });
    await new Promise((r) => setTimeout(r, 10));
    expect(mocks.save).toHaveBeenCalledTimes(1);
    finish({ declared: 10, decodable: 5 });
    const res = await video;
    const body = (await res.json()) as { data: { items: Array<{ data?: { media_warning?: unknown } }> } };
    expect(body.data.items[0].data?.media_warning).toEqual({ declared: 10, decodable: 5 });
    expect((await next).status).toBe(200);
    expect(mocks.save).toHaveBeenCalledTimes(2);
  });

  it("视频体检未返回警告：上传成功且无截断提示（池过载跳过体检的下游语义）", async () => {
    mocks.authenticate.mockResolvedValue({ user: { id: "01900000-0000-7000-8000-0000000000cb" } });
    mocks.probeUpload.mockResolvedValue(undefined);
    const form = new FormData();
    form.append("file", new File([new Uint8Array([1])], "video.mp4", { type: "video/mp4" }));

    const res = await router.request("/api/files/upload", { method: "POST", body: form });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ ok: boolean; data?: { media_warning?: unknown } }> } };
    expect(body.data.items[0].ok).toBe(true);
    expect(body.data.items[0].data?.media_warning).toBeUndefined();
  });
});

describe("POST /api/files/upload 存储配额（specs/storage/storage-user-quota.md 规则 3）", () => {
  const quotaSettings = {
    "upload.max_file_mb": 1,
    "upload.batch_max_files": 20,
    "upload.batch_max_concurrent": 1,
    "upload.batch_max_pending": 2,
    "storage.quota.default_mb": 1,
  };

  it("配额启用时超限文件被隔离拒绝并携带用量上下文，同批其余文件正常落盘", async () => {
    resetTestSettings(quotaSettings);
    // 块内并发共享用量快照（FILE_PROCESS_CONCURRENCY=3）：两文件同块，均按 used=819200 预检
    mocks.aggregate.mockResolvedValue({ _sum: { size: BigInt(819200) } });
    const form = new FormData();
    form.append("file", new File([new Uint8Array(100000)], "small.png", { type: "image/png" }));
    form.append("file", new File([new Uint8Array(300000)], "big.png", { type: "image/png" }));

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { items: Array<{ index: number; ok: boolean; error?: { code: string; ctx?: Record<string, number> } }> };
    };
    expect(body.data.items[0]).toMatchObject({ index: 0, ok: true });
    expect(body.data.items[1]).toMatchObject({
      index: 1,
      ok: false,
      error: { code: "upload.quota_exceeded", ctx: { usedBytes: 819200, quotaBytes: 1048576 } },
    });
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it("跨块顺序推进：先前块的落库增量计入后续块预检", async () => {
    resetTestSettings(quotaSettings);
    let used = 0;
    mocks.aggregate.mockImplementation(async () => ({ _sum: { size: BigInt(used) } }));
    mocks.persist.mockImplementation(async (p: { size: number }) => {
      used += p.size;
      return { width: null, height: null, duration: null };
    });
    const form = new FormData();
    // 0.25MB × 4 + 0.375MB、配额 1MB：块1（0-2）快照 used=0 全放行 → 落库至 0.75MB；
    // 块2（3-4）共享快照 used=0.75：文件3 相等放行（1.0MB == quota）、文件4 超限拒绝
    for (let i = 0; i < 4; i++) {
      form.append("file", new File([new Uint8Array(262144)], `${i}.png`, { type: "image/png" }));
    }
    form.append("file", new File([new Uint8Array(393216)], "big.png", { type: "image/png" }));

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { items: Array<{ index: number; ok: boolean; error?: { code: string } }> };
    };
    expect(body.data.items.map((item) => item.ok)).toEqual([true, true, true, true, false]);
    expect(body.data.items[4].error?.code).toBe("upload.quota_exceeded");
    expect(mocks.save).toHaveBeenCalledTimes(4);
  });

  it("超限用户重复添加既有内容：幂等重添加不产生净增占用，跳过判定直接落盘", async () => {
    resetTestSettings(quotaSettings);
    // findUnique 命中既有行（任意 hash 即视为同内容重添加），即便用量已恰好占满也放行
    mocks.findUnique.mockResolvedValue({ userId: "01900000-0000-7000-8000-000000000001", hash: "dup", size: BigInt(100000) });
    mocks.aggregate.mockResolvedValue({ _sum: { size: BigInt(1048576) } });
    const form = new FormData();
    form.append("file", new File([new Uint8Array(100000)], "dup.png", { type: "image/png" }));

    const res = await router.request("/api/files/upload", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: Array<{ ok: boolean }> } };
    expect(body.data.items[0]?.ok).toBe(true);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    // 命中既有行即豁免：连用量聚合都不需要
    expect(mocks.aggregate).not.toHaveBeenCalled();
  });
});
