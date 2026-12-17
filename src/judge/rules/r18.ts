/**
 * R18 侧方停车 · 行驶中车轮触轧道路边缘线或库位边线 —— **扣 10 分/次**。
 *
 * 依据：GA 1026—2022 §6.2.3.4 c)「行驶中车轮触轧道路边缘线或库位边线的，每次扣 10 分」。
 * （与 R02 同几何，**罚则不同**：R02 是曲线/直角的"不合格"，这里是侧方的"每次扣 10 分"。）
 *
 * 判哪些线：`tracks/parallel_park.json` 里所有 `judge !== "none"` 的线 —— 3 条车道边缘
 * （lane_outer/lane_end_l/lane_end_r）+ 3 条库位边线（spot_front/left/right）。开口边 spot_back 是 none，不判。
 */
import { SUBSTEPS, TOL, lerpPose, minSegmentDistance, wheelRects } from "../geometry.ts";
import type { Pose, TrackLike, VehicleSpec, Violation } from "../types.ts";

interface Acc { part: string; lineId: string; tStart: number; tEnd: number; pen: number; t: number; pose: Pose; }

export function judgeR18(frames: Pose[], track: TrackLike, v: VehicleSpec, tol = TOL): Violation[] {
  const cfg = track.rules?.R18 as { enabled?: boolean; points?: number } | undefined;
  if (!cfg || cfg.enabled === false) return [];
  const points = cfg.points ?? 10;

  const lines = track.lines.filter((l) => l.judge !== "none");
  if (lines.length === 0) return [];

  const acc = new Map<string, Acc>();
  const hit = (part: string, lineId: string, pen: number, pose: Pose) => {
    const key = `${part}|${lineId}`;
    const a = acc.get(key);
    if (!a) acc.set(key, { part, lineId, tStart: pose.t, tEnd: pose.t, pen, t: pose.t, pose });
    else {
      a.tEnd = pose.t;
      if (pen > a.pen) { a.pen = pen; a.t = pose.t; a.pose = pose; }
    }
  };

  for (let i = 0; i < frames.length - 1; i++) {
    for (let s = 0; s <= SUBSTEPS; s++) {
      const pose = s === 0 ? frames[i] : lerpPose(frames[i], frames[i + 1], s / SUBSTEPS);
      for (const w of wheelRects(pose, v)) {
        for (const line of lines) {
          const d = minSegmentDistance(w.corners, line);
          if (d <= -tol) hit(w.id, line.id, -d, pose);
        }
      }
    }
  }

  return [...acc.values()].map((a) => ({
    ruleId: "R18",
    tStart: round2(a.tStart),
    tEnd: round2(a.tEnd),
    penetration: round4(a.pen),
    part: a.part,
    lineId: a.lineId,
    verdict: "deduct" as const,
    points,
    worst: { t: round2(a.t), pose: a.pose },
  }));
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;
