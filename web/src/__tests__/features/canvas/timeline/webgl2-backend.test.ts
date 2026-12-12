import { describe, expect, it, vi } from "vitest";

import { WebGL2Backend } from "@/features/canvas/timeline/compositor/backends/webgl2-backend";
import { TimelineCompositor } from "@/features/canvas/timeline/compositor/compositor";
import type { RenderDescriptor, VideoLayer } from "@/features/canvas/timeline/compositor/types";

function createGl() {
  return {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    TEXTURE_2D: 0x0de1,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    LINEAR: 0x2601,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLE_STRIP: 0x0005,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    RGBA8: 0x8058,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    MAX_TEXTURE_SIZE: 0x0d33,
    getParameter: vi.fn(() => 4096),
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    getShaderInfoLog: vi.fn(() => ""),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({})),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ""),
    deleteProgram: vi.fn(),
    createBuffer: vi.fn(() => ({})),
    createVertexArray: vi.fn(() => ({})),
    bindVertexArray: vi.fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    getAttribLocation: vi.fn(() => 0),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    enable: vi.fn(),
    blendFuncSeparate: vi.fn(),
    createTexture: vi.fn(() => ({})),
    bindTexture: vi.fn(),
    activeTexture: vi.fn(),
    disable: vi.fn(),
    bindFramebuffer: vi.fn(),
    createFramebuffer: vi.fn(() => ({})),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: vi.fn(() => 0x8cd5),
    texStorage2D: vi.fn(),
    deleteFramebuffer: vi.fn(),
    pixelStorei: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    getUniformLocation: vi.fn(() => ({})),
    uniform1i: vi.fn(),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    viewport: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    useProgram: vi.fn(),
    drawArrays: vi.fn(),
    deleteTexture: vi.fn(),
    deleteBuffer: vi.fn(),
    deleteVertexArray: vi.fn(),
  };
}

function createCanvas(gl: ReturnType<typeof createGl>): HTMLCanvasElement {
  return {
    width: 904,
    height: 509,
    style: {},
    getContext: vi.fn((type: string) => (type === "webgl2" ? gl : null)),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as HTMLCanvasElement;
}

function descriptor(
  opacity: number,
  blendMode: VideoLayer["blendMode"] = "normal",
): RenderDescriptor {
  const layer: VideoLayer = {
    kind: "image",
    frameKey: { mediaId: "alpha", tick: 0, quality: "exact" } as unknown as VideoLayer["frameKey"],
    bitmap: { width: 1920, height: 1080 } as ImageBitmap,
    sourceRect: { x: 0, y: 0, width: 1920, height: 1080 },
    targetRect: { x: 0, y: 0, width: 904, height: 508.5 },
    transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotate: 0 },
    opacity,
    blendMode,
    alpha: true,
    clipId: "clip",
    trackId: "track",
  };
  return {
    tick: 0,
    revision: 1,
    width: 904,
    height: 508.5,
    background: "#000000",
    layers: [layer],
  };
}

describe("WebGL2Backend 预乘 alpha 合成（媒体引擎 §6）", () => {
  it("shader 同时缩放 rgb 与 alpha，混合因子使用 ONE", () => {
    const gl = createGl();
    new WebGL2Backend({ canvas: createCanvas(gl) });

    const fragment = gl.shaderSource.mock.calls
      .map((call) => call[1] as string)
      .find((source) => source.includes("frameTexture"));

    expect(fragment).toContain("color = vec4(texel.rgb * alpha, texel.a * alpha);");
    expect(gl.blendFuncSeparate).toHaveBeenCalledWith(
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );
  });

  it("纹理 v 轴与顶点 position.y 同向，画面不上下翻转", () => {
    const gl = createGl();
    new WebGL2Backend({ canvas: createCanvas(gl) });

    const sources = gl.shaderSource.mock.calls.map((call) => call[1] as string);
    const vertex = sources.find((source) => source.includes("gl_Position"));
    const fragment = sources.find((source) => source.includes("frameTexture"));
    // position.y=-1 映射到画面顶部，uv.y=0 对应图像首行；片元必须直接采样 uv
    expect(vertex).toContain("uv = position * 0.5 + 0.5;");
    expect(fragment).toContain("texture(frameTexture, uv)");
    expect(fragment).not.toContain("1.0 - uv.y");
  });

  it("图层 opacity 同时作用于预乘 rgb 与 alpha", () => {
    const gl = createGl();
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });

    backend.render(descriptor(0.5));

    expect(gl.uniform1f).toHaveBeenCalledWith(expect.anything(), 0.5);
    expect(gl.drawArrays).toHaveBeenCalledWith(gl.TRIANGLE_STRIP, 0, 4);
  });

  it("顶点 uniform 使用元素中心、基础半尺寸、缩放与旋转", () => {
    const gl = createGl();
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });
    const base = descriptor(1);
    const layer = base.layers[0]!;
    backend.render({
      ...base,
      layers: [{
        ...layer,
        targetRect: { x: 100, y: 50, width: 800, height: 400 },
        transform: {
          positionX: 30,
          positionY: -20,
          scaleX: 2,
          scaleY: 0.5,
          rotate: 90,
        },
      }],
    });

    expect(gl.uniform2f).toHaveBeenCalledWith(expect.anything(), 904, 508.5);
    expect(gl.uniform2f).toHaveBeenCalledWith(expect.anything(), 530, 230);
    expect(gl.uniform2f).toHaveBeenCalledWith(expect.anything(), 400, 200);
    expect(gl.uniform2f).toHaveBeenCalledWith(expect.anything(), 2, 0.5);
    expect(gl.uniform1f).toHaveBeenCalledWith(expect.anything(), Math.PI / 2);
  });

  it("blend 着色器覆盖 17 种模式，plus-lighter 按预乘通道相加", () => {
    const gl = createGl();
    new WebGL2Backend({ canvas: createCanvas(gl) });

    const fragment = gl.shaderSource.mock.calls
      .map((call) => call[1] as string)
      .find((source) => source.includes("blendMode == 6"));
    if (!fragment) throw new Error("blend shader missing");

    expect(fragment).toContain("uniform int blendMode;");
    expect(fragment).toContain("outColor = clamp(base + layer, 0.0, 1.0);");
    expect(fragment).toContain("setLum(setSat(cs, sat(cb)), lum(cb))");
    expect(fragment).toContain("setLum(setSat(cb, sat(cs)), lum(cb))");
    expect(fragment).toContain("setLum(cs, lum(cb))");
    expect(fragment).toContain("setLum(cb, lum(cs))");
    expect(fragment).toContain("layer.a * (1.0 - base.a) * cs");
    // 分支优先级：color-dodge 的 Cb==0 必须先于 Cs==1，color-burn 的
    // Cb==1 必须先于 Cs==0；后应用的分支在 shader 中必须排在后面。
    const dodge = fragment.slice(
      fragment.indexOf("vec3 blendColorDodge"),
      fragment.indexOf("vec3 blendColorBurn"),
    );
    expect(dodge.indexOf("step(vec3(1.0), cs)")).toBeLessThan(
      dodge.indexOf("step(cb, vec3(0.0))"),
    );
    const burn = fragment.slice(
      fragment.indexOf("vec3 blendColorBurn"),
      fragment.indexOf("vec3 blendColor("),
    );
    expect(burn.indexOf("step(cs, vec3(0.0))")).toBeLessThan(
      burn.indexOf("step(vec3(1.0), cb)"),
    );
  });

  it("纯 normal 图层直接绘制到 default framebuffer，不分配离屏纹理", () => {
    const gl = createGl();
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });

    backend.render(descriptor(1));

    expect(gl.createFramebuffer).not.toHaveBeenCalled();
    expect(gl.texStorage2D).not.toHaveBeenCalled();
    expect(gl.drawArrays).toHaveBeenCalledTimes(1);
  });

  it("非 normal 图层整帧离屏合成并回写 default framebuffer", () => {
    const gl = createGl();
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });

    backend.render(descriptor(1, "multiply"));

    // 两张 scene ping-pong 纹理 + 一张透明 layer 纹理，各自一个 FBO。
    expect(gl.texStorage2D).toHaveBeenCalledTimes(3);
    expect(gl.createFramebuffer).toHaveBeenCalledTimes(3);
    // 图层 pass + 全屏混合 pass + 回写 default framebuffer 的 copy pass。
    expect(gl.drawArrays).toHaveBeenCalledTimes(3);
    const copyFragment = gl.shaderSource.mock.calls
      .map((call) => call[1] as string)
      .find((source) => source.includes("uniform sampler2D sceneTexture"));
    expect(copyFragment).toContain("color = texture(sceneTexture, uv);");
  });

  it("含非 normal 图层时前置 normal 图层也直接绘入 scene，不读取默认 framebuffer", () => {
    const gl = createGl();
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });
    const base = descriptor(1, "normal");
    const layer = base.layers[0]!;

    backend.render({
      ...base,
      layers: [
        { ...layer, clipId: "normal-first", blendMode: "normal" },
        { ...layer, clipId: "blend-second", blendMode: "multiply" },
      ],
    });

    // normal 图层 + 离屏图层 + 混合 pass + 回写 copy pass。
    expect(gl.drawArrays).toHaveBeenCalledTimes(4);
    // 默认 framebuffer 只作为最终 copy pass 的目标；mock 不提供
    // copyTexSubImage2D/blitFramebuffer，从默认画布读回的回归会直接失败。
    expect(gl.bindFramebuffer).toHaveBeenCalledWith(gl.FRAMEBUFFER, null);
  });

  it("连续混合在 ping-pong 间交替，后续 normal 图层绘制进当前场景", () => {
    const gl = createGl();
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });
    const base = descriptor(1, "screen");
    const layer = base.layers[0]!;

    backend.render({
      ...base,
      layers: [
        { ...layer, clipId: "a", blendMode: "screen" },
        { ...layer, clipId: "b", blendMode: "hue" },
        { ...layer, clipId: "c", blendMode: "normal" },
      ],
    });

    expect(gl.texStorage2D).toHaveBeenCalledTimes(3);
    // 两次图层绘制 + 两次混合 + 一次 normal 图层 + 一次回写 copy pass。
    expect(gl.drawArrays).toHaveBeenCalledTimes(6);
    expect(gl.uniform1i).toHaveBeenCalledWith(expect.anything(), 13);
    expect(gl.uniform1i).toHaveBeenCalledWith(expect.anything(), 5);
    // 首个非 normal 之后的 normal 图层必须绑定场景 FBO，而不是 default framebuffer。
    expect(gl.bindFramebuffer).toHaveBeenCalledWith(gl.FRAMEBUFFER, expect.anything());
  });
});

describe("WebGL2Backend 设备纹理能力（预览纹理预算 §3.4）", () => {
  it("查询 MAX_TEXTURE_SIZE 并暴露只读能力", () => {
    const gl = createGl();
    gl.getParameter.mockReturnValue(4096);
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });

    expect(gl.getParameter).toHaveBeenCalledWith(gl.MAX_TEXTURE_SIZE);
    expect(backend.textureCapabilities).toEqual({ maxTextureSize: 4096 });
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "查询返回非法值 %s 时回退 2048",
    (value) => {
      const gl = createGl();
      gl.getParameter.mockReturnValue(value);
      const backend = new WebGL2Backend({ canvas: createCanvas(gl) });
      expect(backend.textureCapabilities).toEqual({ maxTextureSize: 2048 });
    },
  );

  it("查询抛错时回退 2048", () => {
    const gl = createGl();
    gl.getParameter.mockImplementation(() => {
      throw new Error("context lost");
    });
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });
    expect(backend.textureCapabilities).toEqual({ maxTextureSize: 2048 });
  });
});

describe("WebGL2Backend 混合场景容量生命周期（预览纹理预算 §3.1）", () => {
  it("纯 normal 渲染释放混合场景并恢复完整纹理预算", () => {
    const gl = createGl();
    const backend = new WebGL2Backend({ canvas: createCanvas(gl) });
    const base = descriptor(1, "multiply");
    const blendLayer = base.layers[0]!;
    // 先建立混合场景：源纹理 LRU 收缩为 128 MiB − 3×backing（904×509）。
    backend.render({
      ...base,
      layers: [{ ...blendLayer, bitmap: { width: 100, height: 100 } as ImageBitmap }],
    });
    expect(gl.texStorage2D).toHaveBeenCalledTimes(3);

    // 132,000,000 B 低于完整 128 MiB，但高于混合场景的收缩容量。
    // 纯 normal 帧必须先释放场景、恢复完整预算，否则 LRU 拒绝合法纹理。
    const normalLarge = {
      ...blendLayer,
      blendMode: "normal" as const,
      bitmap: { width: 6000, height: 5500 } as ImageBitmap,
    };
    expect(() => backend.render({ ...base, layers: [normalLarge] })).not.toThrow();
    // 两张 scene 纹理与一张 layer 纹理随场景释放。
    expect(gl.deleteTexture).toHaveBeenCalledTimes(3);

    // 后续混合帧重新创建场景。
    backend.render({ ...base, layers: [blendLayer] });
    expect(gl.texStorage2D).toHaveBeenCalledTimes(6);
  });
});

describe("TimelineCompositor 上屏纹理预算校验（预览纹理预算 §1.6）", () => {
  it("混合图层按收缩容量拒绝旧容量大帧，normal 帧仍通过", () => {
    const gl = createGl();
    gl.getParameter.mockReturnValue(8192);
    const compositor = new TimelineCompositor(createCanvas(gl));
    const base = descriptor(1);
    const layer = base.layers[0]!;
    // 8100×4000×4 ≈ 129.6 MB：低于 128 MiB，但超过混合场景的收缩容量。
    const large = { ...layer, bitmap: { width: 8100, height: 4000 } as ImageBitmap };

    expect(compositor.fitsTextureBudget({ ...base, layers: [large] })).toBe(true);
    expect(compositor.fitsTextureBudget({
      ...base,
      layers: [{ ...large, blendMode: "multiply" }],
    })).toBe(false);
  });

  it("设备边长上限同时作用于视觉层与文本层", () => {
    const gl = createGl();
    const compositor = new TimelineCompositor(createCanvas(gl));
    const base = descriptor(1);
    const layer = base.layers[0]!;
    const oversizedEdge = { ...layer, bitmap: { width: 4097, height: 1 } as ImageBitmap };

    expect(compositor.fitsTextureBudget({ ...base, layers: [oversizedEdge] })).toBe(false);
    // 文本层同样上传为纹理，超过设备边长上限必须拒绝，避免分配失败。
    expect(compositor.fitsTextureBudget({
      ...base,
      layers: [{ ...oversizedEdge, kind: "text" }],
    })).toBe(false);
  });
});
