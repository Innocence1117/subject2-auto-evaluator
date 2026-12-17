/**
 * R19 侧方停车 · 行驶中车身触碰库位边线 —— **扣 10 分/次**。
 *
 * 依据：GA 1026—2022 §6.2.3.4 d)「行驶中车身触碰库位边线的，每次扣 10 分」。
 *
 * 与 R01 的界线（同一个 minSegmentDistance 标尺）：
 *   d ≤ −TOL        → R01 车身**出线**（不合格）
 *   −TOL < d ≤ width → R19 车身**触碰**边线带（扣 10 分/次）——线带 0.15m 宽
 *   d > width        → 没事
 * 所以 R19 只判"压到线带里、但还没出外沿"的证据；R01 已经报了的轨迹，R19 不再叠
 * （引擎里做去重，同 R06 的做法）。
 *
 * 只判库位**边线**（judge === "body" 的 spot_front/left/right），车道边缘线不属这条。
 */
import { SUBSTEPS, TOL, bodyCorners, lerpPose, minSegmentDistance } from "../geometry.ts";
import type { Pose, TrackLike, VehicleSpec, Violation } from "../types.ts";

interface Acc { lineId: string; tStart: number; tEnd: number; pen: number; t: number; pose: Pose; }

export function judgeR19(frames: Pose[], track: TrackLike, v: VehicleSpec, tol = TOL): Violation[] {
  const cfg = track.rules?.R19 as { enabled?: boolean; points?: number } | undefined;
  if (!cfg || cfg.enabled === false) return [];
  const points = cfg.points ?? 10;

  const lines = track.lines.filter((l) => l.judge === "body");
  if (lines.length === 0) return [];

  const acc = new Map<string, Acc>();
  const hit = (lineId: string, pen: number, pose: Pose) => {
    const a = acc.get(lineId);
    if (!a) acc.set(lineId, { lineId, tStart: pose.t, tEnd: pose.t, pen, t: pose.t, pose });
    else {
      a.tEnd = pose.t;
      if (pen > a.pen) { a.pen = pen; a.t = pose.t; a.pose = pose; }
    }
  };

  for (let i = 0; i < frames.length - 1; i++) {
    for (let s = 0; s <= SUBSTEPS; s++) {
      const pose = s === 0 ? frames[i] : lerpPose(frames[i], frames[i + 1], s / SUBSTEPS);
      const corners = bodyCorners(pose, v);
      for (const line of lines) {
        const d = minSegmentDistance(corners, line);
        if (d <= line.width && d > -tol) hit(line.id, line.width - d, pose);
      }
    }
  }

  return [...acc.values()].map((a) => ({
    ruleId: "R19",
    tStart: round2(a.tStart),
    tEnd: round2(a.tEnd),
    penetration: round4(a.pen),
    part: "body",
    lineId: a.lineId,
    verdict: "deduct" as const,
    points,
    worst: { t: round2(a.t), pose: a.pose },
  }));
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;
