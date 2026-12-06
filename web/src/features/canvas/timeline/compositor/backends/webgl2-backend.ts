/**
 * WebGL2 后备后端：视频帧上传为纹理，contain/transform/alpha/顺序由 shader + blend 处理。
 * 纹理按预乘 alpha 解释（`VideoLayer.bitmap` 契约），混合使用 ONE 而非 SRC_ALPHA。
 */
import { frameKeyString } from "../../frame-service/frame-key";
import { DEFAULT_MEMORY_BUDGET } from "../../frame-service/memory-governor";
import type { Canvas2DCompositorOptions, CompositorBackend, RenderDescriptor } from "../types";
import { resizeBackingPixels } from "./backing";
import { TextureLru } from "./texture-lru";
import { layerQuad } from "./webgl2-viewport";

interface TextureEntry {
  readonly texture: WebGLTexture;
  readonly signature: string;
}

const DEG = Math.PI / 180;

const VERTEX = `#version 300 es
in vec2 position;
out vec2 uv;
uniform vec2 descriptorSize;
uniform vec2 center;
uniform vec2 halfSize;
uniform vec2 scale;
uniform float rotate;
void main() {
  vec2 local = position * halfSize * scale;
  float c = cos(rotate);
  float s = sin(rotate);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 world = center + rotated;
  vec2 clip = vec2(
    world.x / descriptorSize.x * 2.0 - 1.0,
    1.0 - world.y / descriptorSize.y * 2.0
  );
  gl_Position = vec4(clip, 0.0, 1.0);
  uv = position * 0.5 + 0.5;
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 uv;
uniform sampler2D frameTexture;
uniform float alpha;
out vec4 color;
void main() {
  // 顶点着色器的 position.y=-1 对应画面顶部，与纹理 v=0（图像首行）同一朝向：
  // 这里必须直接按 uv 采样，不能再翻转 v，否则图层上下颠倒。
  vec4 texel = texture(frameTexture, uv);
  // 位图已是预乘 alpha：透明度必须同时缩放 rgb 与 a，不能再让混合阶段乘一次 alpha。
  color = vec4(texel.rgb * alpha, texel.a * alpha);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("WebGL2 shader allocation failed");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "unknown shader error";
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

export class WebGL2Backend implements CompositorBackend {
  readonly kind = "webgl2" as const;
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly buffer: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private readonly textures: TextureLru<TextureEntry>;
  private readonly uniforms: {
    alpha: WebGLUniformLocation | null;
    frameTexture: WebGLUniformLocation | null;
    descriptorSize: WebGLUniformLocation | null;
    center: WebGLUniformLocation | null;
    halfSize: WebGLUniformLocation | null;
    scale: WebGLUniformLocation | null;
    rotate: WebGLUniformLocation | null;
  };

  constructor(options: Canvas2DCompositorOptions) {
    this.canvas = options.canvas;
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    this.textures = new TextureLru<TextureEntry>({
      maxBytes: DEFAULT_MEMORY_BUDGET.exactAndTextureBytes,
      onEvict: (entry) => gl.deleteTexture(entry.texture),
    });
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram();
    if (!program) throw new Error("WebGL2 program allocation failed");
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? "WebGL2 link failed");
    }
    this.program = program;
    const buffer = gl.createBuffer();
    const vao = gl.createVertexArray();
    if (!buffer || !vao) throw new Error("WebGL2 buffer allocation failed");
    this.buffer = buffer;
    this.vao = vao;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const location = gl.getAttribLocation(program, "position");
    if (location < 0) {
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      throw new Error("WebGL2 position attribute unavailable");
    }
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.enable(gl.BLEND);
    // 预乘 alpha 合成：src 已含 alpha，混合因子不再乘 src.a。
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.uniforms = {
      alpha: gl.getUniformLocation(program, "alpha"),
      frameTexture: gl.getUniformLocation(program, "frameTexture"),
      descriptorSize: gl.getUniformLocation(program, "descriptorSize"),
      center: gl.getUniformLocation(program, "center"),
      halfSize: gl.getUniformLocation(program, "halfSize"),
      scale: gl.getUniformLocation(program, "scale"),
      rotate: gl.getUniformLocation(program, "rotate"),
    };
  }

  static isSupported(canvas: HTMLCanvasElement): boolean {
    return Boolean(canvas.getContext("webgl2"));
  }

  resize(width: number, height: number): void {
    const backing = resizeBackingPixels(this.canvas, width, height);
    if (backing.changed) {
      this.gl.viewport(0, 0, backing.width, backing.height);
    }
  }

  render(descriptor: RenderDescriptor): void {
    const { gl, canvas, uniforms } = this;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform1i(uniforms.frameTexture, 0);
    gl.uniform2f(uniforms.descriptorSize, descriptor.width, descriptor.height);
    for (const layer of descriptor.layers) {
      const signature = `${layer.bitmap.width}x${layer.bitmap.height}`;
      const id = `${frameKeyString(layer.frameKey)}|${signature}`;
      let entry = this.textures.peek(id);
      if (!entry) {
        const texture = gl.createTexture();
        if (!texture) throw new Error("WebGL2 texture allocation failed");
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.bitmap);
        entry = { texture, signature };
        this.textures.set(id, entry, layer.bitmap.width * layer.bitmap.height * 4);
      } else {
        this.textures.touch(id);
      }
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      gl.uniform1f(uniforms.alpha, layer.opacity);
      const quad = layerQuad(layer);
      gl.uniform2f(uniforms.center, quad.centerX, quad.centerY);
      gl.uniform2f(uniforms.halfSize, quad.halfWidth, quad.halfHeight);
      gl.uniform2f(uniforms.scale, quad.scaleX, quad.scaleY);
      gl.uniform1f(uniforms.rotate, quad.rotate * DEG);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const { gl } = this;
    this.textures.clear();
    gl.deleteBuffer(this.buffer);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}
