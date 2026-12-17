/**
 * R02 车轮轧道路边缘线（曲线 / 直角）—— **不合格**。
 *
 * 判据：4 个轮胎矩形（0.600 × 0.190，轮心在后轴 ±trackWidth/2 与 wheelbase 处）任一：
 *   - 越过 `judge:"wheel"` 的折线**外沿** > TOL（直角那 4 段线）；
 *   - 越出**弧带**（内半径 R−w/2 … 外半径 R+w/2）> TOL（曲线那 2 段弧）。
 *
 * 两条纪律：
 *  1. **曲线不能用 lines 判**：`tracks/s_curve.json` 的 lines 是弦（judge none），只有两个端点，
 *     判定必须用 `arcs` 的解析解。弧角**带符号**（a1−a0，负=顺时针，arc2 就是顺时针）。
 *  2. 圆弧不离散成折线：128 段折线弦高仍有 0.9cm，和 2cm 容差同量级。
 *
 * 第一版没有做前轮转向角（阿克曼）：Pose 没有转向角字段，轮矩形按车身朝向。
 * 轮心位置是对的（内轮差来自后轴位置），只是前轮矩形少转一个角——留待真实轨迹再调。
 */
import { SUBSTEPS, TOL, arcPenetration, lerpPose, minSegmentDistance, wheelRects } from "../geometry.ts";
import type { Pose, TrackLike, VehicleSpec, Violation } from "../types.ts";

interface Acc {
  part: string;
  lineId: string;
  tStart: number;
  tEnd: number;
  pen: number;
  t: number;
  pose: Pose;
}

export function judgeR02(frames: Pose[], track: TrackLike, v: VehicleSpec, tol = TOL): Violation[] {
  const cfg = track.rules?.R02 as { enabled?: boolean } | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const wheelLines = track.lines.filter((l) => l.judge === "wheel");
  const arcs = track.arcs ?? [];
  if (wheelLines.length === 0 && arcs.length === 0) return [];

  const acc = new Map<string, Acc>();
  const hit = (part: string, lineId: string, pen: number, pose: Pose) => {
    const key = `${part}|${lineId}`;
    let a = acc.get(key);
    if (!a) {
      a = { part, lineId, tStart: pose.t, tEnd: pose.t, pen, t: pose.t, pose };
      acc.set(key, a);
    }
    a.tEnd = pose.t;
    if (pen > a.pen) {
      a.pen = pen;
      a.t = pose.t;
      a.pose = pose;
    }
  };

  for (let i = 0; i < frames.length - 1; i++) {
    for (let s = 0; s <= SUBSTEPS; s++) {
      const pose = s === 0 ? frames[i] : lerpPose(frames[i], frames[i + 1], s / SUBSTEPS);
      const wheels = wheelRects(pose, v);
      for (const w of wheels) {
        for (const line of wheelLines) {
          const d = minSegmentDistance(w.corners, line);
          if (d <= -tol) hit(w.id, line.id, -d, pose);
        }
        for (const arc of arcs) {
          let pen = 0;
          for (const c of w.corners) pen = Math.max(pen, arcPenetration(c, arc));
          if (pen > tol) hit(w.id, arc.id, pen, pose);
        }
      }
    }
  }

  return [...acc.values()].map((a) => ({
    ruleId: "R02",
    tStart: round2(a.tStart),
    tEnd: round2(a.tEnd),
    penetration: round4(a.pen),
    part: a.part,
    lineId: a.lineId,
    worst: { t: round2(a.t), pose: a.pose },
  }));
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;
