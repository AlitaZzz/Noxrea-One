/**
 * WebGL2 后备后端：视频帧上传为纹理，contain/transform/alpha/顺序由 shader + blend 处理。
 * 纹理按预乘 alpha 解释（`VideoLayer.bitmap` 契约），`normal` 混合使用 ONE 而非 SRC_ALPHA。
 *
 * 非 `normal` 混合模式使用离屏合成：
 * - 只要当前帧包含非 normal 图层，整帧从黑色背景开始在 scene 纹理中合成；
 * - 非 normal 图层先以透明背景绘入 layer 纹理（预乘 alpha，已应用
 *   transform/opacity），再由全屏 blend pass 读取 scene + layer，在 ping-pong
 *   scene 纹理间输出；
 * - 帧末用全屏 copy pass 把 scene 纹理绘回 default framebuffer。
 *   不能用 `copyTexSubImage2D`/`blitFramebuffer` 读写默认画布：默认画布可能
 *   带 MSAA，从默认 framebuffer 复制到单采样纹理、或 blit 到单采样 FBO 都会
 *   触发 INVALID_OPERATION。
 * 纯 normal 项目仍直接绘制到 default framebuffer，不产生额外 pass。
 */
import { type TimelineBlendMode, timelineBlendModeToShaderCode } from "../../blend-mode";
import { frameKeyString } from "../../frame-service/frame-key";
import { sourceTextureBudgetBytes } from "../../frame-service/memory-governor";
import type {
  Canvas2DCompositorOptions,
  CompositorBackend,
  RenderDescriptor,
  VideoLayer,
} from "../types";
import { resizeBackingPixels } from "./backing";
import { TextureLru } from "./texture-lru";
import { layerQuad } from "./webgl2-viewport";

interface TextureEntry {
  readonly texture: WebGLTexture;
  readonly signature: string;
}

interface SceneTargets {
  readonly width: number;
  readonly height: number;
  readonly textures: readonly [WebGLTexture, WebGLTexture];
  readonly framebuffers: readonly [WebGLFramebuffer, WebGLFramebuffer];
  readonly layerTexture: WebGLTexture;
  readonly layerFramebuffer: WebGLFramebuffer;
  current: 0 | 1;
}

const DEG = Math.PI / 180;

const LAYER_VERTEX = `#version 300 es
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

const LAYER_FRAGMENT = `#version 300 es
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

const PASS_VERTEX = `#version 300 es
in vec2 position;
out vec2 uv;
void main() {
  uv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const COPY_FRAGMENT = `#version 300 es
precision mediump float;
in vec2 uv;
uniform sampler2D sceneTexture;
out vec4 color;
void main() {
  color = texture(sceneTexture, uv);
}`;

const BLEND_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D baseTexture;
uniform sampler2D layerTexture;
uniform int blendMode;
out vec4 outColor;

float lum(vec3 color) {
  return dot(color, vec3(0.3, 0.59, 0.11));
}

vec3 clipColor(vec3 color) {
  float l = lum(color);
  float n = min(min(color.r, color.g), color.b);
  float x = max(max(color.r, color.g), color.b);
  if (n < 0.0) color = l + (color - l) * l / (l - n);
  if (x > 1.0) color = l + (color - l) * (1.0 - l) / (x - l);
  return clamp(color, 0.0, 1.0);
}

vec3 setLum(vec3 color, float l) {
  return clipColor(color + (l - lum(color)));
}

float sat(vec3 color) {
  return max(max(color.r, color.g), color.b) - min(min(color.r, color.g), color.b);
}

vec3 setSat(vec3 color, float s) {
  float mn = min(min(color.r, color.g), color.b);
  float mx = max(max(color.r, color.g), color.b);
  if (mx > mn) return (color - mn) * s / (mx - mn);
  return vec3(0.0);
}

vec3 blendHardLight(vec3 cb, vec3 cs) {
  vec3 low = 2.0 * cb * cs;
  vec3 high = 1.0 - 2.0 * (1.0 - cb) * (1.0 - cs);
  return mix(low, high, step(vec3(0.5), cs));
}

vec3 blendOverlay(vec3 cb, vec3 cs) {
  vec3 low = 2.0 * cb * cs;
  vec3 high = 1.0 - 2.0 * (1.0 - cb) * (1.0 - cs);
  return mix(low, high, step(vec3(0.5), cb));
}

vec3 blendSoftLight(vec3 cb, vec3 cs) {
  vec3 d = mix(((16.0 * cb - 12.0) * cb + 4.0) * cb, sqrt(cb), step(vec3(0.25), cb));
  vec3 low = cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb);
  vec3 high = cb + (2.0 * cs - 1.0) * (d - cb);
  return mix(low, high, step(vec3(0.5), cs));
}

vec3 blendColorDodge(vec3 cb, vec3 cs) {
  vec3 result = min(vec3(1.0), cb / max(vec3(1.0) - cs, vec3(1e-6)));
  // 规范分支优先级：Cb == 0 先于 Cs == 1。mix 后写者覆盖先写者，
  // 因此 Cb == 0 必须最后应用。
  result = mix(result, vec3(1.0), step(vec3(1.0), cs));
  result = mix(result, vec3(0.0), step(cb, vec3(0.0)));
  return result;
}

vec3 blendColorBurn(vec3 cb, vec3 cs) {
  vec3 result = 1.0 - min(vec3(1.0), (1.0 - cb) / max(cs, vec3(1e-6)));
  // 规范分支优先级：Cb == 1 先于 Cs == 0。mix 后写者覆盖先写者，
  // 因此 Cb == 1 必须最后应用。
  result = mix(result, vec3(0.0), step(cs, vec3(0.0)));
  result = mix(result, vec3(1.0), step(vec3(1.0), cb));
  return result;
}

vec3 blendColor(int mode, vec3 cb, vec3 cs) {
  if (mode == 1) return min(cb, cs);
  if (mode == 2) return cb * cs;
  if (mode == 3) return blendColorBurn(cb, cs);
  if (mode == 4) return max(cb, cs);
  if (mode == 5) return cb + cs - cb * cs;
  if (mode == 7) return blendColorDodge(cb, cs);
  if (mode == 8) return blendOverlay(cb, cs);
  if (mode == 9) return blendSoftLight(cb, cs);
  if (mode == 10) return blendHardLight(cb, cs);
  if (mode == 11) return abs(cb - cs);
  if (mode == 12) return cb + cs - 2.0 * cb * cs;
  if (mode == 13) return setLum(setSat(cs, sat(cb)), lum(cb));
  if (mode == 14) return setLum(setSat(cb, sat(cs)), lum(cb));
  if (mode == 15) return setLum(cs, lum(cb));
  if (mode == 16) return setLum(cb, lum(cs));
  return cs;
}

void main() {
  vec4 base = texture(baseTexture, uv);
  vec4 layer = texture(layerTexture, uv);
  // plus-lighter 是合成操作，不是可分离 blend function：按预乘通道直接相加。
  if (blendMode == 6) {
    outColor = clamp(base + layer, 0.0, 1.0);
    return;
  }
  vec3 cb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  vec3 cs = layer.a > 0.0 ? layer.rgb / layer.a : vec3(0.0);
  vec3 blended = blendColor(blendMode, cb, cs);
  float ao = layer.a + base.a * (1.0 - layer.a);
  vec3 co = layer.a * (1.0 - base.a) * cs
    + layer.a * base.a * blended
    + (1.0 - layer.a) * base.a * cb;
  outColor = vec4(clamp(co, 0.0, 1.0), clamp(ao, 0.0, 1.0));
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

function linkProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
): WebGLProgram {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error("WebGL2 program allocation failed");
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "WebGL2 link failed";
    gl.deleteProgram(program);
    throw new Error(log);
  }
  return program;
}

function createQuadVao(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  buffer: WebGLBuffer,
): WebGLVertexArrayObject {
  const vao = gl.createVertexArray();
  if (!vao) throw new Error("WebGL2 vertex array allocation failed");
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const location = gl.getAttribLocation(program, "position");
  if (location < 0) {
    gl.deleteVertexArray(vao);
    throw new Error("WebGL2 position attribute unavailable");
  }
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return vao;
}

function configureTexture(gl: WebGL2RenderingContext, texture: WebGLTexture): void {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
}

/** WebGL2 最低保证的纹理边长（OpenGL ES 3.0）；查询失败时回退。 */
const FALLBACK_MAX_TEXTURE_SIZE = 2048;

function readMaxTextureSize(gl: WebGL2RenderingContext): number {
  try {
    const value = gl.getParameter(gl.MAX_TEXTURE_SIZE) as unknown;
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return Math.floor(value);
    }
  } catch {
    // 能力查询失败按 WebGL2 最低保证回退，不影响上下文可用性。
  }
  return FALLBACK_MAX_TEXTURE_SIZE;
}

export class WebGL2Backend implements CompositorBackend {
  readonly kind = "webgl2" as const;
  readonly textureCapabilities: { readonly maxTextureSize: number };
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly buffer: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private readonly blendProgram: WebGLProgram;
  private readonly blendVao: WebGLVertexArrayObject;
  private readonly copyProgram: WebGLProgram;
  private readonly copyVao: WebGLVertexArrayObject;
  private readonly copyUniforms: { sceneTexture: WebGLUniformLocation | null };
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
  private readonly blendUniforms: {
    baseTexture: WebGLUniformLocation | null;
    layerTexture: WebGLUniformLocation | null;
    blendMode: WebGLUniformLocation | null;
  };
  private scene: SceneTargets | null = null;

  constructor(options: Canvas2DCompositorOptions) {
    this.canvas = options.canvas;
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    this.textureCapabilities = { maxTextureSize: readMaxTextureSize(gl) };
    this.textures = new TextureLru<TextureEntry>({
      maxBytes: sourceTextureBudgetBytes({
        backingWidth: 0,
        backingHeight: 0,
        hasBlendLayer: false,
      }),
      onEvict: (entry) => gl.deleteTexture(entry.texture),
    });
    this.program = linkProgram(gl, LAYER_VERTEX, LAYER_FRAGMENT);
    this.blendProgram = linkProgram(gl, PASS_VERTEX, BLEND_FRAGMENT);
    this.copyProgram = linkProgram(gl, PASS_VERTEX, COPY_FRAGMENT);
    const buffer = gl.createBuffer();
    if (!buffer) throw new Error("WebGL2 buffer allocation failed");
    this.buffer = buffer;
    this.vao = createQuadVao(gl, this.program, buffer);
    this.blendVao = createQuadVao(gl, this.blendProgram, buffer);
    this.copyVao = createQuadVao(gl, this.copyProgram, buffer);
    gl.enable(gl.BLEND);
    // 预乘 alpha 合成：src 已含 alpha，混合因子不再乘 src.a。
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.uniforms = {
      alpha: gl.getUniformLocation(this.program, "alpha"),
      frameTexture: gl.getUniformLocation(this.program, "frameTexture"),
      descriptorSize: gl.getUniformLocation(this.program, "descriptorSize"),
      center: gl.getUniformLocation(this.program, "center"),
      halfSize: gl.getUniformLocation(this.program, "halfSize"),
      scale: gl.getUniformLocation(this.program, "scale"),
      rotate: gl.getUniformLocation(this.program, "rotate"),
    };
    this.blendUniforms = {
      baseTexture: gl.getUniformLocation(this.blendProgram, "baseTexture"),
      layerTexture: gl.getUniformLocation(this.blendProgram, "layerTexture"),
      blendMode: gl.getUniformLocation(this.blendProgram, "blendMode"),
    };
    this.copyUniforms = {
      sceneTexture: gl.getUniformLocation(this.copyProgram, "sceneTexture"),
    };
  }

  static isSupported(canvas: HTMLCanvasElement): boolean {
    return Boolean(canvas.getContext("webgl2"));
  }

  resize(width: number, height: number): void {
    const backing = resizeBackingPixels(this.canvas, width, height);
    if (this.scene && (this.scene.width !== backing.width || this.scene.height !== backing.height)) {
      this.disposeScene();
    }
    if (backing.changed) {
      this.gl.viewport(0, 0, backing.width, backing.height);
    }
  }

  render(descriptor: RenderDescriptor): void {
    const { gl, canvas } = this;
    const hasBlendLayer = descriptor.layers.some((layer) => layer.blendMode !== "normal");
    if (!hasBlendLayer) {
      // 纯 normal 帧不再需要混合场景：释放场景纹理并恢复完整纹理预算。
      // 否则 LRU 上限会停留在上一次混合帧的收缩值，拒绝按当前 normal 容量
      // 采样的合法帧（预览纹理预算 §3.1）。
      this.disposeScene();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      for (const layer of descriptor.layers) {
        this.drawLayer(descriptor, layer, true);
      }
      gl.bindVertexArray(null);
      return;
    }

    const scene = this.ensureScene(canvas.width, canvas.height);
    this.bindSceneTarget(scene, scene.current);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const layer of descriptor.layers) {
      if (layer.blendMode === "normal") {
        this.bindSceneTarget(scene, scene.current);
        this.drawLayer(descriptor, layer, true);
        continue;
      }
      this.renderLayerToTexture(descriptor, layer, scene);
      this.blendScene(scene, layer.blendMode);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.copyProgram);
    gl.bindVertexArray(this.copyVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.textures[scene.current]);
    gl.uniform1i(this.copyUniforms.sceneTexture, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const { gl } = this;
    this.disposeScene();
    this.textures.clear();
    gl.deleteBuffer(this.buffer);
    gl.deleteVertexArray(this.vao);
    gl.deleteVertexArray(this.blendVao);
    gl.deleteVertexArray(this.copyVao);
    gl.deleteProgram(this.program);
    gl.deleteProgram(this.blendProgram);
    gl.deleteProgram(this.copyProgram);
  }

  private drawLayer(
    descriptor: RenderDescriptor,
    layer: VideoLayer,
    blend: boolean,
  ): void {
    const { gl, uniforms } = this;
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(uniforms.descriptorSize, descriptor.width, descriptor.height);
    if (blend) gl.enable(gl.BLEND);
    else gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textureFor(layer));
    gl.uniform1i(uniforms.frameTexture, 0);
    gl.uniform1f(uniforms.alpha, layer.opacity);
    const quad = layerQuad(layer);
    gl.uniform2f(uniforms.center, quad.centerX, quad.centerY);
    gl.uniform2f(uniforms.halfSize, quad.halfWidth, quad.halfHeight);
    gl.uniform2f(uniforms.scale, quad.scaleX, quad.scaleY);
    gl.uniform1f(uniforms.rotate, quad.rotate * DEG);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private textureFor(layer: VideoLayer): WebGLTexture {
    const { gl } = this;
    const signature = `${layer.bitmap.width}x${layer.bitmap.height}`;
    const id = `${frameKeyString(layer.frameKey)}|${signature}`;
    const existing = this.textures.peek(id);
    if (existing) {
      this.textures.touch(id);
      return existing.texture;
    }
    const texture = gl.createTexture();
    if (!texture) throw new Error("WebGL2 texture allocation failed");
    try {
      configureTexture(gl, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.bitmap);
      this.textures.set(id, { texture, signature }, layer.bitmap.width * layer.bitmap.height * 4);
    } catch (error) {
      gl.deleteTexture(texture);
      throw error;
    }
    return texture;
  }

  private renderLayerToTexture(
    descriptor: RenderDescriptor,
    layer: VideoLayer,
    scene: SceneTargets,
  ): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.layerFramebuffer);
    gl.viewport(0, 0, scene.width, scene.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drawLayer(descriptor, layer, false);
  }

  private blendScene(scene: SceneTargets, blendMode: TimelineBlendMode): void {
    const { gl, blendUniforms } = this;
    const target = (1 - scene.current) as 0 | 1;
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.framebuffers[target]);
    gl.viewport(0, 0, scene.width, scene.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.blendProgram);
    gl.bindVertexArray(this.blendVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, scene.textures[scene.current]);
    gl.uniform1i(blendUniforms.baseTexture, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, scene.layerTexture);
    gl.uniform1i(blendUniforms.layerTexture, 1);
    gl.uniform1i(blendUniforms.blendMode, timelineBlendModeToShaderCode(blendMode));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND);
    scene.current = target;
  }

  private bindSceneTarget(scene: SceneTargets, index: 0 | 1): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.framebuffers[index]);
    gl.viewport(0, 0, scene.width, scene.height);
  }

  private ensureScene(width: number, height: number): SceneTargets {
    if (this.scene && this.scene.width === width && this.scene.height === height) {
      return this.scene;
    }
    this.disposeScene();
    const { gl } = this;
    const sourceBytes = sourceTextureBudgetBytes({
      backingWidth: width,
      backingHeight: height,
      hasBlendLayer: true,
    });
    if (sourceBytes <= 0) {
      throw new Error("WebGL2 blend scene textures exceed texture budget");
    }
    const createTexture = (): WebGLTexture => {
      const texture = gl.createTexture();
      if (!texture) throw new Error("WebGL2 scene texture allocation failed");
      configureTexture(gl, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
      return texture;
    };
    const createFramebuffer = (texture: WebGLTexture): WebGLFramebuffer => {
      const framebuffer = gl.createFramebuffer();
      if (!framebuffer) throw new Error("WebGL2 framebuffer allocation failed");
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        texture,
        0,
      );
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(framebuffer);
        throw new Error("WebGL2 blend framebuffer incomplete");
      }
      return framebuffer;
    };
    const textures: WebGLTexture[] = [];
    const framebuffers: WebGLFramebuffer[] = [];
    try {
      const first = createTexture();
      textures.push(first);
      const second = createTexture();
      textures.push(second);
      const layer = createTexture();
      textures.push(layer);
      const firstFramebuffer = createFramebuffer(first);
      framebuffers.push(firstFramebuffer);
      const secondFramebuffer = createFramebuffer(second);
      framebuffers.push(secondFramebuffer);
      const layerFramebuffer = createFramebuffer(layer);
      framebuffers.push(layerFramebuffer);
      const scene: SceneTargets = {
        width,
        height,
        textures: [first, second],
        framebuffers: [firstFramebuffer, secondFramebuffer],
        layerTexture: layer,
        layerFramebuffer,
        current: 0,
      };
      // scene/layer 纹理占用总预算的一部分，源纹理 LRU 按统一预算函数同步收缩。
      this.textures.setMaxBytes(sourceBytes);
      this.scene = scene;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return scene;
    } catch (error) {
      for (const framebuffer of framebuffers) gl.deleteFramebuffer(framebuffer);
      for (const texture of textures) gl.deleteTexture(texture);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      throw error;
    }
  }

  private disposeScene(): void {
    const scene = this.scene;
    if (!scene) return;
    const { gl } = this;
    for (const framebuffer of scene.framebuffers) gl.deleteFramebuffer(framebuffer);
    gl.deleteFramebuffer(scene.layerFramebuffer);
    for (const texture of scene.textures) gl.deleteTexture(texture);
    gl.deleteTexture(scene.layerTexture);
    this.scene = null;
    this.textures.setMaxBytes(sourceTextureBudgetBytes({
      backingWidth: 0,
      backingHeight: 0,
      hasBlendLayer: false,
    }));
  }
}
