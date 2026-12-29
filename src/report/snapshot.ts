/**
 * P0-6 报告 · 俯视截图（SVG 字符串，零依赖、headless 可跑）。
 *
 * 每条违规一张：把最不利时刻的位姿画出来 ——
 *   灰色场地标线 / 红色触发线（line / arc / region）、车身矩形、
 *   四个轮胎矩形、1m 比例尺；线类违规还把「侵入部分」按斜线填充
 *   （Sutherland–Hodgman 把车身/轮胎多边形裁到非法半平面里）。
 *
 * 不读 DOM、不调 Canvas → node 里能直接生成，测试可断言字符串。
 */
import { bodyCorners, wheelRects } from "../judge/geometry.ts";
import { VEHICLE } from "../judge/engine.ts";
import type { FieldLine, TrackLike, Vec2, VehicleSpec, Violation } from "../judge/types.ts";
import { ruleNameOf } from "./advice.ts";

export interface SnapshotOptions {
  width?: number;
  height?: number;
  /** 视窗半宽（米）：默认 4.5 → 9m 宽 */
  halfWidthM?: number;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const f = (n: number) => (Math.round(n * 100) / 100).toString();

/** 点到 line 的「带符号距离」（外沿口径）：<0 = 已进入非法侧 */
function lineDepth(p: Vec2, line: FieldLine): number {
  const [nx, ny] = line.insideNormal;
  return (p[0] - line.a[0]) * nx + (p[1] - line.a[1]) * ny + line.width / 2;
}

/** Sutherland–Hodgman：把多边形裁到「d(p) < 0」（非法侧） */
function clipIllegal(poly: Vec2[], line: FieldLine): Vec2[] {
  const out: Vec2[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const da = lineDepth(a, line);
    const db = lineDepth(b, line);
    const ina = da < 0;
    const inb = db < 0;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function pts(poly: Vec2[], tx: (x: number) => number, ty: (y: number) => number): string {
  return poly.map(([x, y]) => `${f(tx(x))},${f(ty(y))}`).join(" ");
}

function sampleArc(a: { center: Vec2; radius: number; a0: number; a1: number }, r: number, n = 32): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const ang = a.a0 + ((a.a1 - a.a0) * i) / n;
    out.push([a.center[0] + r * Math.cos(ang), a.center[1] + r * Math.sin(ang)]);
  }
  return out;
}

export function snapshotSvg(
  track: TrackLike,
  v: Violation,
  opts: SnapshotOptions = {},
  vehicle: VehicleSpec = VEHICLE,
): string {
  const W = opts.width ?? 360;
  const H = opts.height ?? 280;
  const pose = v.worst?.pose ?? { t: 0, x: 0, y: 0, theta: 0 };
  const halfW = opts.halfWidthM ?? 4.5;
  const scale = W / (2 * halfW); // px per m
  const halfH = H / 2 / scale;

  const cx = pose.x;
  const cy = pose.y;
  const tx = (x: number) => (x - (cx - halfW)) * scale;
  const ty = (y: number) => H - (y - (cy - halfH)) * scale;

  const body = bodyCorners(pose, vehicle);
  const wheels = wheelRects(pose, vehicle);
  const triggerLine = track.lines?.find((l) => l.id === v.lineId);
  const triggerArc = (track as any).arcs?.find((a: any) => a.id === v.lineId);
  const triggerRegion = track.regions?.find((r) => r.id === v.lineId);

  const parts: string[] = [];

  // 背景 + 1m 网格
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`);
  const gx0 = Math.ceil(cx - halfW), gx1 = Math.floor(cx + halfW);
  for (let gx = gx0; gx <= gx1; gx++) {
    parts.push(`<line x1="${f(tx(gx))}" y1="0" x2="${f(tx(gx))}" y2="${H}" stroke="#eceff1" stroke-width="1"/>`);
  }
  for (let gy = Math.ceil(cy - halfH); gy <= Math.floor(cy + halfH); gy++) {
    parts.push(`<line x1="0" y1="${f(ty(gy))}" x2="${W}" y2="${f(ty(gy))}" stroke="#eceff1" stroke-width="1"/>`);
  }

  // 场地：有弧就画弧带，否则画线
  const arcs = (track as any).arcs as any[] | undefined;
  if (arcs?.length) {
    for (const a of arcs) {
      for (const r of [a.radius + a.width / 2, a.radius - a.width / 2]) {
        const p = sampleArc(a, r);
        parts.push(
          `<polyline points="${pts(p, tx, ty)}" fill="none" stroke="#b0bec5" stroke-width="${f(Math.max(2, a.width * scale))}"/>`,
        );
      }
    }
  }
  for (const l of track.lines ?? []) {
    const col = l.judge === "none" ? "#cfd8dc" : "#90a4ae";
    parts.push(
      `<line x1="${f(tx(l.a[0]))}" y1="${f(ty(l.a[1]))}" x2="${f(tx(l.b[0]))}" y2="${f(ty(l.b[1]))}" stroke="${col}" stroke-width="${f(Math.max(2, l.width * scale))}" stroke-linecap="butt"/>`,
    );
  }
  for (const r of track.regions ?? []) {
    parts.push(
      `<polygon points="${pts(r.polygon, tx, ty)}" fill="none" stroke="#cfd8dc" stroke-width="1" stroke-dasharray="4 3"/>`,
    );
  }

  // 红色触发对象
  if (triggerLine) {
    parts.push(
      `<line x1="${f(tx(triggerLine.a[0]))}" y1="${f(ty(triggerLine.a[1]))}" x2="${f(tx(triggerLine.b[0]))}" y2="${f(ty(triggerLine.b[1]))}" stroke="#e02424" stroke-width="${f(Math.max(4, triggerLine.width * scale * 1.5))}" stroke-linecap="butt"/>`,
    );
  } else if (triggerArc) {
    for (const r of [triggerArc.radius + triggerArc.width / 2, triggerArc.radius - triggerArc.width / 2]) {
      const p = sampleArc(triggerArc, r);
      parts.push(`<polyline points="${pts(p, tx, ty)}" fill="none" stroke="#e02424" stroke-width="4"/>`);
    }
  } else if (triggerRegion) {
    parts.push(
      `<polygon points="${pts(triggerRegion.polygon, tx, ty)}" fill="none" stroke="#e02424" stroke-width="3"/>`,
    );
  }

  // 侵入部分（斜线填充）—— 只有线类 + body/轮 的 part 才裁得出来
  const isWheelPart = wheels.some((w) => w.id === v.part);
  if (triggerLine && (v.part === "body" || isWheelPart)) {
    const clipTargets: Vec2[][] = v.part === "body" ? [body] : wheels.filter((w) => w.id === v.part).map((w) => w.corners);
    for (const poly of clipTargets) {
      const clipped = clipIllegal(poly, triggerLine);
      if (clipped.length >= 3) {
        parts.push(`<polygon points="${pts(clipped, tx, ty)}" fill="url(#hatch)" stroke="#e02424" stroke-width="1.2"/>`);
      }
    }
  }

  // 车体
  const bodyBad = v.part === "body";
  parts.push(
    `<polygon points="${pts(body, tx, ty)}" fill="${bodyBad ? "#ffe1de" : "#dff2e8"}" fill-opacity="0.85" stroke="${bodyBad ? "#e02424" : "#0b7a4b"}" stroke-width="2"/>`,
  );
  // 四轮（part 是哪个轮就标红）
  for (const w of wheels) {
    const bad = w.id === v.part;
    parts.push(
      `<polygon data-wheel="${esc(w.id)}" points="${pts(w.corners, tx, ty)}" fill="${bad ? "#e02424" : "#546e7a"}" stroke="${bad ? "#b71c1c" : "#263238"}" stroke-width="1"/>`,
    );
  }

  // 标题 / 数值
  const pct = v.penetration ? `${f(v.penetration * 100)}cm` : "—";
  parts.push(
    `<text x="8" y="17" font-size="13" font-family="system-ui,sans-serif" font-weight="700" fill="#111">${esc(v.ruleId)} · ${esc(ruleNameOf(v.ruleId))}</text>`,
  );
  parts.push(
    `<text x="8" y="33" font-size="11" font-family="system-ui,sans-serif" fill="#555">t=${v.tStart.toFixed(2)}s · ${esc(v.part)} · 侵入 ${pct}</text>`,
  );

  // 1m 比例尺
  parts.push(`<line x1="10" y1="${H - 10}" x2="${f(10 + scale)}" y2="${H - 10}" stroke="#111" stroke-width="2"/>`);
  parts.push(`<text x="${f(12 + scale)}" y="${H - 7}" font-size="10" font-family="system-ui,sans-serif" fill="#111">1 m</text>`);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(v.ruleId)} snapshot">` +
    `<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<rect width="6" height="6" fill="#ffd7d2"/><line x1="0" y1="0" x2="0" y2="6" stroke="#e02424" stroke-width="2"/></pattern></defs>` +
    parts.join("") +
    `</svg>`
  );
}
