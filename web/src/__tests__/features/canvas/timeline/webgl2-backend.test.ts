import { describe, expect, it, vi } from "vitest";

import { WebGL2Backend } from "@/features/canvas/timeline/compositor/backends/webgl2-backend";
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
  } as unknown as HTMLCanvasElement;
}

function descriptor(opacity: number): RenderDescriptor {
  const layer: VideoLayer = {
    kind: "image",
    frameKey: { mediaId: "alpha", tick: 0, quality: "exact" } as unknown as VideoLayer["frameKey"],
    bitmap: { width: 1920, height: 1080 } as ImageBitmap,
    sourceRect: { x: 0, y: 0, width: 1920, height: 1080 },
    targetRect: { x: 0, y: 0, width: 904, height: 508.5 },
    transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotate: 0 },
    opacity,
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
});
