/**
 * 二维几何内核 —— 判定的全部数学都在这里，不依赖 DOM / Three.js。
 *
 * 设计见 docs/coords.md：
 *  - 车身是矩形，参考点是后轴中心
 *  - 判定界取标线**外沿**，越过外沿 2cm 才算违规
 *  - 低采样率靠扫掠（相邻帧之间插子步）
 */

import type { FieldLine, Pose, Vec2, VehicleSpec } from "./types";

export const TOL = 0.02; // 建模容差 2cm
export const SUBSTEPS = 4; // 扫掠子步数

/** 绕原点旋转 */
export function rotate(p: Vec2, theta: number): Vec2 {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
}

/** 车身四角（世界坐标，逆时针） */
export function bodyCorners(pose: Pose, v: VehicleSpec): Vec2[] {
  const halfW = v.width / 2;
  const local: Vec2[] = [
    [-v.rearOverhang, -halfW],
    [v.wheelbase + v.frontOverhang, -halfW],
    [v.wheelbase + v.frontOverhang, halfW],
    [-v.rearOverhang, halfW],
  ];
  return local.map((p) => {
    const r = rotate(p, pose.theta);
    return [pose.x + r[0], pose.y + r[1]] as Vec2;
  });
}

/**
 * 凸多边形对半平面的有向距离闭式解：角点到直线取最小值。
 *
 * 返回 >0 表示完全在合法侧；<0 表示已越界，绝对值是侵入深度。
 * 线以"中心线 + 半宽"建模，判定界是**外沿**，所以要把半宽减掉。
 */
export function minSignedDistance(poly: Vec2[], line: FieldLine): number {
  const [nx, ny] = line.insideNormal;
  if (nx === 0 && ny === 0) return Infinity; // 该线不判压线
  const half = line.width / 2;
  let min = Infinity;
  for (const p of poly) {
    const d = nx * (p[0] - line.a[0]) + ny * (p[1] - line.a[1]);
    if (d < min) min = d;
  }
  // 越过的深度从"外沿"起算
  return min + half;
}

/** Andrew monotone chain 凸包（后续轮询、轮胎判定会用到） */
export function convexHull(points: Vec2[]): Vec2[] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length <= 2) return pts;
  const cross = (o: Vec2, a: Vec2, b: Vec2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** 位姿插值：位置线性，角度走最短弧 */
export function lerpPose(a: Pose, b: Pose, s: number): Pose {
  let dTheta = b.theta - a.theta;
  while (dTheta > Math.PI) dTheta -= 2 * Math.PI;
  while (dTheta < -Math.PI) dTheta += 2 * Math.PI;
  return {
    t: a.t + (b.t - a.t) * s,
    x: a.x + (b.x - a.x) * s,
    y: a.y + (b.y - a.y) * s,
    theta: a.theta + dTheta * s,
  };
}

/**
 * 相邻两帧之间的扫掠：在子步上取车身角点，返回这些角点的集合。
 * （对"角点到直线取最小有向距离"来说，子步角点集合与凸包等价，且更省。）
 */
export function sweepCorners(a: Pose, b: Pose, v: VehicleSpec, substeps = SUBSTEPS): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i <= substeps; i++) {
    out.push(...bodyCorners(lerpPose(a, b, i / substeps), v));
  }
  return out;
}

/**
 * 车身几何中心（矩形均匀，即"质心"）。
 *
 * 与后轴中心的距离 = 车长/2 − 后悬 = 1.2365 m，正是 `assets.manifest.json`
 * 里登记的 `translateToRearAxle` —— 两处对不上说明车型参数被改过。
 *
 * 项目触发区的进出判定用质心（规则表 §4），**不要**拿后轴中心直接当车身位置。
 */
export function bodyCentroid(pose: Pose, v: VehicleSpec): Vec2 {
  const r = rotate([v.length / 2 - v.rearOverhang, 0], pose.theta);
  return [pose.x + r[0], pose.y + r[1]];
}

/**
 * 点是否在多边形内（射线法，偶奇规则）。
 *
 * 用于"车身是否进入项目触发区"。边界上的点**不保证**稳定落在内或外，
 * 所以调用方不要指望用它做"压线"判定 —— 压线用 `minSignedDistance`。
 * 射线法对凹多边形同样成立（如坡道那张 8 边形）。
 */
export function pointInPolygon(p: Vec2, polygon: Vec2[]): boolean {
  const [x, y] = p;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    // 只数"向上穿过的边"，且交点必须在 p 的右边
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * 点到**凸**多边形的有向距离：>0 在内、<0 在外，绝对值是到最近边的距离。
 *
 * 要求多边形按 CCW 给出（coords.md §5.2 的 `Region.polygon` 约定）：
 * CCW 时每条有向边的左侧就是内部，左法向 = (-dy, dx)。
 *
 * 用于 R06「车身是否完全在库内」——判定界取线的**外沿**，
 * 所以库位多边形本身就应该是内沿（中心线 ± 半宽算过再喂进来）。
 * 凹多边形不能用这个（会给出偏大的值），凹的要逐边判。
 */
export function polygonSignedDistance(p: Vec2, polygon: Vec2[]): number {
  let min = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const d = (-dy * (p[0] - a[0]) + dx * (p[1] - a[1])) / len;
    if (d < min) min = d;
  }
  return min;
}

/** 点到线段的最短距离（轮胎 / 桩杆判定用） */
export function pointSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// ─────────────────────── 轮胎几何（R02 / R18 共用）───────────────────────

/** 轮胎矩形：0.600 × 0.190（规则表 §1）；单位 m */
export const WHEEL_LENGTH = 0.6;
export const WHEEL_WIDTH = 0.19;

export interface WheelRect {
  /** 报告里的 part 字段：左前轮 / 右前轮 / 左后轮 / 右后轮 */
  id: string;
  center: Vec2;
  /** 4 个角点（逆时针） */
  corners: Vec2[];
}

/**
 * 四个轮胎矩形。轮心位置：后轴 `(0, ±trackWidth/2)`、前轴 `(wheelbase, ±trackWidth/2)`。
 * 左 = 车头方向的左侧（y+，θ=0 时）。
 *
 * ⚠️ 第一版：轮矩形**按车身朝向**（没转前轮转角）。
 * Pose 没有转向角字段——"阿克曼角"要从曲率 `Δθ/Δs` 反推，留到有真实轨迹再调；
 * 这不影响"轮心位置"（内轮差来自后轴位置，不是转向角），只是前轮矩形少转一个角。
 */
export function wheelRects(pose: Pose, v: VehicleSpec): WheelRect[] {
  const half = v.trackWidth / 2;
  const hl = WHEEL_LENGTH / 2;
  const hw = WHEEL_WIDTH / 2;
  const defs = [
    { id: "左后轮", cx: 0, cy: half },
    { id: "右后轮", cx: 0, cy: -half },
    { id: "左前轮", cx: v.wheelbase, cy: half },
    { id: "右前轮", cx: v.wheelbase, cy: -half },
  ];
  const c = Math.cos(pose.theta);
  const s = Math.sin(pose.theta);
  const tf = (x: number, y: number): Vec2 => [pose.x + x * c - y * s, pose.y + x * s + y * c];
  return defs.map(({ id, cx, cy }) => ({
    id,
    center: tf(cx, cy),
    corners: [
      tf(cx - hl, cy - hw),
      tf(cx + hl, cy - hw),
      tf(cx + hl, cy + hw),
      tf(cx - hl, cy + hw),
    ],
  }));
}

// ─────────────────────────── 圆弧带（R02 的曲线） ───────────────────────────

export interface ArcLike {
  id: string;
  center: Vec2;
  radius: number;
  a0: number;
  a1: number;
  width: number;
  side?: string;
}

const TWO_PI = Math.PI * 2;

/** 有向角差归到 [0, 2π) */
function wrap01(a: number): number {
  let t = a % TWO_PI;
  if (t < 0) t += TWO_PI;
  return t;
}

/**
 * 点角 φ 是否在弧的扫角区间内。**带符号**：a1 − a0 > 0 逆时针、< 0 顺时针。
 * 不能 abs()、不能假设 a1 > a0（s_curve 的 arc2 就是顺时针）。
 */
export function angleInArc(phi: number, a0: number, a1: number): boolean {
  const sweep = a1 - a0;
  if (sweep >= 0) return wrap01(phi - a0) <= sweep + 1e-12;
  return wrap01(a0 - phi) <= -sweep + 1e-12;
}

/**
 * 点到弧带（内半径 radius−width/2 … 外半径 radius+width/2）的**越界深度**：
 * 0 = 在路带内（或不在扫角区内）；>0 = 越出内沿或外沿，单位为 m。
 * 弧带就是"路"——车在带内合法，出带即压线。
 */
export function arcPenetration(p: Vec2, arc: ArcLike): number {
  const cx = arc.center[0];
  const cy = arc.center[1];
  const dx = p[0] - cx;
  const dy = p[1] - cy;
  const r = Math.hypot(dx, dy);
  const phi = Math.atan2(dy, dx);
  if (!angleInArc(phi, arc.a0, arc.a1)) return 0;
  const outer = arc.radius + arc.width / 2;
  const inner = arc.radius - arc.width / 2;
  if (r > outer) return r - outer;
  if (r < inner) return inner - r;
  return 0;
}

/**
 * **线段**有向距离（R02 / R18 / R19 用；R01 的库位线是半平面式的，继续用 minSignedDistance）。
 *
 * 为什么不能拿无限直线：直角转弯的 `ra_edge_inner_right` 是 x=3.2 上从 y=3.6 到 6.8 的**一段**。
 * 车在底部直道（y<3.6）时，无限直线模型照样按 x 判，会把正常行驶判成压线（实测 0.425m）。
 * 所以投影落在段外 → 本段不判（相邻段负责）。返回：>0 合法侧；≤ −tol 越外沿；否则负得越多越深。
 */
export function segmentSignedDistance(p: Vec2, line: FieldLine): number {
  const [ax, ay] = line.a;
  const [bx, by] = line.b;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Infinity;
  const t = ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2;
  if (t < 0 || t > 1) return Infinity; // 投影在段外 → 这一段的边不在这里
  const [nx, ny] = line.insideNormal;
  return (p[0] - ax) * nx + (p[1] - ay) * ny + line.width / 2;
}

/** 一组点（轮胎矩形 / 车身四角）到线段的最小有向距离 */
export function minSegmentDistance(points: Vec2[], line: FieldLine): number {
  let min = Infinity;
  for (const p of points) {
    const d = segmentSignedDistance(p, line);
    if (d < min) min = d;
  }
  return min;
}

/**
 * 点到**多边形边界**的带符号距离（正 = 在多边形内）。
 *
 * 凹多边形（右直角的 L 形路面）不能用"每条边半平面取 min"：车过了拐角、在上方而 x 略小于 3.2 时，
 * `inner_bottom`(y=3.6) 的半平面会算出 7.23m 的假侵入。真距离 = 点到最近边界的欧氏距离。
 */
export function polygonBoundaryDistance(p: Vec2, polygon: Vec2[]): number {
  const inside = pointInPolygon(p, polygon);
  let dmin = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const d = pointSegmentDistance(p, a, b);
    if (d < dmin) dmin = d;
  }
  return inside ? dmin : -dmin;
}
