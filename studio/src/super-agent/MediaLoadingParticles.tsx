import { useEffect, useRef } from 'react';

type RgbTuple = [number, number, number];

function parseRgbCss(raw: string, fallback: RgbTuple): RgbTuple {
  const s = raw.trim();
  if (!s) return fallback;
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return [
        Number.parseInt(hex[0] + hex[0], 16),
        Number.parseInt(hex[1] + hex[1], 16),
        Number.parseInt(hex[2] + hex[2], 16),
      ];
    }
    if (hex.length >= 6) {
      return [
        Number.parseInt(hex.slice(0, 2), 16),
        Number.parseInt(hex.slice(2, 4), 16),
        Number.parseInt(hex.slice(4, 6), 16),
      ];
    }
  }
  const m = s.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (m) {
    return [Math.round(Number(m[1])), Math.round(Number(m[2])), Math.round(Number(m[3]))];
  }
  return fallback;
}

function readBrandRgb(el: Element | null): RgbTuple {
  if (typeof window === 'undefined' || !el) return [62, 232, 88];
  const styles = window.getComputedStyle(el);
  const raw = styles.getPropertyValue('--motion-accent') || styles.getPropertyValue('--motion-brand');
  const parsed = parseRgbCss(raw, [0, 255, 8]);
  return [
    Math.round(parsed[0] * 0.78 + 56),
    Math.round(parsed[1] * 0.84 + 24),
    Math.round(parsed[2] * 0.78 + 76),
  ];
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function rgbStr([r, g, b]: RgbTuple, alpha?: number): string {
  return alpha === undefined ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

export function ParticleMatrixVisualCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = prefersReducedMotion();
    let rafId = 0;

    const draw = (now: number) => {
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw > 0 && ch > 0) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(cw * dpr);
        const h = Math.round(ch * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cw, ch);

        const t = reduced ? 1.8 : now * 0.001;
        const sweepNorm = ((t * 0.46) % 1.65) - 0.32;
        const brand = readBrandRgb(canvas);
        const dotRgb: RgbTuple = [
          Math.round(brand[0] * 0.35 + 165),
          Math.round(brand[1] * 0.35 + 170),
          Math.round(brand[2] * 0.35 + 165),
        ];

        const sp = 10;
        const cols = Math.max(2, Math.ceil(cw / sp));
        const rows = Math.max(2, Math.ceil(ch / sp));
        const offX = (cw - (cols - 1) * sp) / 2;
        const offY = (ch - (rows - 1) * sp) / 2;

        for (let r = 0; r < rows; r++) {
          const ny = rows > 1 ? r / (rows - 1) : 0.5;
          const vEdge = Math.sin(ny * Math.PI);
          for (let c = 0; c < cols; c++) {
            const nx = cols > 1 ? c / (cols - 1) : 0.5;
            const dx = (nx - sweepNorm) + (ny - 0.5) * 0.06;
            const ridge = Math.exp(-(dx * dx) / 0.052);
            const intensity = ridge * (0.55 + 0.45 * vEdge);
            ctx.fillStyle = rgbStr(dotRgb, 0.045 + intensity * 0.72);
            ctx.beginPath();
            ctx.arc(offX + c * sp, offY + r * sp, 0.68 + intensity * 1.15, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      if (!reduced) rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return <canvas ref={canvasRef} className="om-sa-particles-canvas" aria-hidden="true" />;
}

export function ParticleMatrixAudioCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = prefersReducedMotion();
    let rafId = 0;

    const draw = (now: number) => {
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw > 0 && ch > 0) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(cw * dpr);
        const h = Math.round(ch * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cw, ch);

        const t = reduced ? 2.8 : now * 0.001;
        const cycle = (t * 0.19 + 0.34) % 1.18;
        const sharedProg = Math.min(1.06, cycle);
        const cycleFade = cycle > 1.0 ? Math.max(0, 1 - (cycle - 1.0) / 0.18) : 1;
        const sweepNorm = ((t * 0.46) % 1.65) - 0.32;

        const brand = readBrandRgb(canvas);
        const dotRgb: RgbTuple = [
          Math.round(brand[0] * 0.35 + 165),
          Math.round(brand[1] * 0.35 + 170),
          Math.round(brand[2] * 0.35 + 165),
        ];

        const bgGrad = ctx.createLinearGradient(0, 0, cw * sharedProg + 26, 0);
        bgGrad.addColorStop(0, rgbStr(brand, 0.018 * cycleFade));
        bgGrad.addColorStop(0.75, rgbStr(brand, 0.036 * cycleFade));
        bgGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, cw, ch);

        const sp = 8.5;
        const rows = 4;
        const cols = Math.max(2, Math.ceil(cw / sp));
        const offX = (cw - (cols - 1) * sp) / 2;
        const offY = (ch - (rows - 1) * sp) / 2;

        for (let c = 0; c < cols; c++) {
          const nx = cols > 1 ? c / (cols - 1) : 0;
          const dist = sharedProg - nx;
          const fill = Math.max(0, Math.min(1, (dist + 0.08) / 0.16)) * cycleFade;
          const eq = 0.45 + 0.55 * (Math.sin(c * 0.55 - t * 4.0) * 0.5 + 0.5);
          const ridge = Math.exp(-Math.pow(nx - sweepNorm, 2) / 0.045);
          const frontGlow = Math.exp(-Math.pow(dist, 2) / 0.004) * cycleFade;
          for (let r = 0; r < rows; r++) {
            const cd = Math.abs(r - (rows - 1) * 0.5) / ((rows - 1) * 0.5);
            const st = fill * (1 - cd * (0.65 - eq * 0.45)) * (0.28 + 0.42 * ridge + 0.45 * frontGlow);
            ctx.fillStyle = rgbStr(dotRgb, 0.04 + st * 0.46);
            ctx.beginPath();
            ctx.arc(offX + c * sp, offY + r * sp, 0.62 + st * 1.0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      if (!reduced) rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return <canvas ref={canvasRef} className="om-sa-particles-canvas" aria-hidden="true" />;
}
