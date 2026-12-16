"use client";

import { useEffect, useRef } from "react";

import { useThemeMode } from "@/components/ui/theme-mode";

const PARTICLE_COUNT = 4200;
const PARTICLE_COUNT_COMPACT = 2400;
const WORDMARK_MAX_WIDTH = 760 * 0.42;
const GATHER_DURATION = 800;
const GATHER_DELAY_MAX = 50;
const SOLID_START = 400;
const SOLID_DURATION = 600;
const TOTAL_DURATION = SOLID_START + SOLID_DURATION;

interface Particle {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  seed: number;
  seed2: number;
  delay: number;
}

interface Glyph {
  canvas: HTMLCanvasElement;
  data: Uint8ClampedArray<ArrayBuffer>;
  minx: number;
  miny: number;
  bw: number;
  bh: number;
}

function rand(a: number, b: number) {
  return a + Math.random() * (b - a);
}

function clamp01(x: number) {
  return Math.max(0, Math.min(1, x));
}

function ease(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function wordFilter(blur: number) {
  return `blur(${blur}px) drop-shadow(0 0 16px color-mix(in srgb, currentColor 16%, transparent))`;
}

function buildGlyph(): Glyph {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 200;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Unable to create glyph canvas context");
  ctx.fillStyle = "#fff";
  ctx.font = "italic 800 132px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("Leosa", 360, 100);
  const data = ctx.getImageData(0, 0, 720, 200).data;
  let minx = 720;
  let maxx = 0;
  let miny = 200;
  let maxy = 0;
  for (let y = 0; y < 200; y++) {
    for (let x = 0; x < 720; x++) {
      if (data[(y * 720 + x) * 4 + 3] > 40) {
        minx = Math.min(minx, x);
        maxx = Math.max(maxx, x);
        miny = Math.min(miny, y);
        maxy = Math.max(maxy, y);
      }
    }
  }
  return {
    canvas,
    data,
    minx,
    miny,
    bw: maxx - minx + 1,
    bh: maxy - miny + 1,
  };
}

function sampleWordPoints(glyph: Glyph, count: number, width: number): Array<[number, number]> {
  const { data, minx, miny, bw, bh } = glyph;
  const scale = width / bw;
  const points: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    let x = minx;
    let y = miny;
    let guard = 0;
    do {
      x = minx + Math.floor(Math.random() * bw);
      y = miny + Math.floor(Math.random() * bh);
      guard++;
    } while (data[(y * 720 + x) * 4 + 3] <= 40 && guard < 100);
    points.push([
      (x + 0.5 - (minx + bw / 2)) * scale + rand(-0.6, 0.6),
      (y + 0.5 - (miny + bh / 2)) * scale + rand(-0.6, 0.6),
    ]);
  }
  return points;
}

function dustyPoint(w: number, h: number): [number, number] {
  const cx = w / 2;
  const cy = h / 2;
  const angle = rand(0, Math.PI * 2);
  const spread = Math.pow(Math.random(), 0.78);
  const wave = 1 + 0.1 * Math.sin(angle * 5 + 1.7) + 0.07 * Math.cos(angle * 9 - 0.8);
  let x = cx + Math.cos(angle) * w * 0.44 * spread * wave + rand(-18, 18);
  let y = cy + Math.sin(angle) * h * 0.47 * spread * wave + rand(-18, 18);
  x = Math.max(18, Math.min(w - 18, x));
  y = Math.max(18, Math.min(h - 18, y));
  return [x - cx, y - cy];
}

function wordmarkWidthFor(w: number) {
  return Math.min(WORDMARK_MAX_WIDTH, Math.max(120, w * 0.72));
}

function drawWordmark(
  word: HTMLCanvasElement,
  glyph: Glyph,
  width: number,
  height: number,
  color: string,
  dpr: number,
) {
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));
  if (word.width !== pixelWidth) word.width = pixelWidth;
  if (word.height !== pixelHeight) word.height = pixelHeight;
  word.style.width = `${width}px`;
  word.style.height = `${height}px`;
  const ctx = word.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(glyph.canvas, glyph.minx, glyph.miny, glyph.bw, glyph.bh, 0, 0, pixelWidth, pixelHeight);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  ctx.globalCompositeOperation = "source-over";
}

interface Props {
  /** 入场动画落定（含 reduced-motion 直接呈现）时调用，每次挂载仅触发一次 */
  onComplete?: () => void;
}

/**
 * 画布门页中央动效：满屏漂浮星尘直接汇聚并固化为实体 Leosa。
 * 视觉内容由 Canvas 绘制，语义文本与失败重试由 CanvasLoader 负责。
 */
export default function CanvasEntryParticles({ onComplete }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wordRef = useRef<HTMLCanvasElement>(null);
  const onCompleteRef = useRef(onComplete);
  const notifiedRef = useRef(false);
  const theme = useThemeMode();

  useEffect(() => {
    onCompleteRef.current = onComplete;
  });

  useEffect(() => {
    const host = hostRef.current!;
    const canvas = canvasRef.current!;
    const word = wordRef.current!;
    const ctx = canvas.getContext("2d")!;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const glyph = buildGlyph();
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles: Particle[] = [];
    let foreground = "#fff";
    let raf = 0;
    let initRaf = 0;
    let completeRaf = 0;
    let start = 0;

    function notifyComplete() {
      if (notifiedRef.current) return;
      notifiedRef.current = true;
      onCompleteRef.current?.();
    }

    function resize(force = false) {
      const rect = host.getBoundingClientRect();
      const nextWidth = Math.max(1, rect.width);
      const nextHeight = Math.max(1, rect.height);
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      const sizeChanged = nextWidth !== width || nextHeight !== height || nextDpr !== dpr;
      if (!force && !sizeChanged) return false;
      width = nextWidth;
      height = nextHeight;
      dpr = nextDpr;
      if (sizeChanged || !canvas.width || !canvas.height) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      foreground = getComputedStyle(host).color;
      const wordWidth = wordmarkWidthFor(width);
      drawWordmark(word, glyph, wordWidth, glyph.bh * (wordWidth / glyph.bw), foreground, dpr);
      if (sizeChanged || particles.length === 0) {
        const targets = sampleWordPoints(glyph, width < 640 ? PARTICLE_COUNT_COMPACT : PARTICLE_COUNT, wordWidth);
        particles = targets.map((target) => {
          const [x, y] = dustyPoint(width, height);
          return {
            x,
            y,
            z: rand(0.22, 1),
            nx: target[0],
            ny: target[1],
            seed: rand(0, 6.28),
            seed2: rand(0, 6.28),
            delay: rand(0, GATHER_DELAY_MAX),
          };
        });
      }
      return sizeChanged;
    }

    function frame(now: number) {
      if (!start) start = now;
      const t = now - start;
      ctx.clearRect(0, 0, width, height);
      const cx = width / 2;
      const cy = height / 2;
      const reveal = clamp01((t - SOLID_START) / SOLID_DURATION);
      const revealEase = ease(reveal);
      const particleFade = 1 - revealEase;
      if (particleFade > 0) {
        for (const p of particles) {
          const phase = clamp01((t - p.delay) / GATHER_DURATION);
          const gather = ease(Math.pow(phase, 1.05));
          const driftX = (Math.sin(t * 0.00042 + p.seed) * 18 + Math.sin(t * 0.00019 + p.seed2) * 7) * p.z;
          const driftY = (Math.cos(t * 0.00037 + p.seed2) * 15 + Math.cos(t * 0.00023 + p.seed) * 6) * p.z;
          const sleep = 1 - gather;
          const baseX = p.x + driftX * sleep;
          const baseY = p.y + driftY * sleep;
          const px = baseX + (p.nx - baseX) * gather;
          const py = baseY + (p.ny - baseY) * gather;
          const halo = Math.exp(-Math.pow((phase - 0.42) / 0.26, 2)) * 0.72;
          const base = 0.08 + 0.2 * p.z + halo;
          const alpha = (base + (0.98 - base) * gather) * particleFade;
          const size = 0.35 + 0.65 * p.z + halo * 0.25 + (1.35 - (0.35 + 0.65 * p.z + halo * 0.25)) * gather;
          ctx.globalAlpha = alpha;
          ctx.fillStyle = foreground;
          ctx.beginPath();
          ctx.arc(cx + px, cy + py, size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      word.style.opacity = String(revealEase);
      word.style.filter = wordFilter(9 * (1 - revealEase));
      if (t < TOTAL_DURATION) {
        raf = requestAnimationFrame(frame);
      } else {
        raf = 0;
        // 末帧先上屏，下一帧再通知父级，避免最终实体现帧被卸载跳过
        completeRaf = requestAnimationFrame(() => {
          completeRaf = 0;
          notifyComplete();
        });
      }
    }

    function play() {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(completeRaf);
      raf = 0;
      completeRaf = 0;
      if (reducedMotion.matches) {
        ctx.clearRect(0, 0, width, height);
        word.style.opacity = "1";
        word.style.filter = wordFilter(0);
        notifyComplete();
        return;
      }
      start = 0;
      word.style.opacity = "0";
      word.style.filter = wordFilter(9);
      raf = requestAnimationFrame(frame);
    }

    let initialized = false;
    const observer = new ResizeObserver(() => {
      const changed = resize();
      if (changed && initialized) play();
    });
    observer.observe(host);
    const onMotionChange = () => play();
    reducedMotion.addEventListener("change", onMotionChange);
    word.style.opacity = "0";
    word.style.filter = wordFilter(9);
    // 等 ThemeModeSync 写入 .dark/.light 后再取主题前景色
    initRaf = requestAnimationFrame(() => {
      resize(true);
      initialized = true;
      play();
    });

    return () => {
      cancelAnimationFrame(initRaf);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(completeRaf);
      observer.disconnect();
      reducedMotion.removeEventListener("change", onMotionChange);
    };
  }, [theme]);

  return (
    <div ref={hostRef} className="canvas-loader-stage">
      <canvas ref={canvasRef} className="canvas-loader-particles" />
      <canvas ref={wordRef} className="canvas-loader-wordmark" />
    </div>
  );
}
