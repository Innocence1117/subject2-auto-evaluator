/**
 * R10 坡道 · 停车后车身右侧距边缘线 · 阶梯
 *
 * 依据 GA 1026—2022 §6.2.3.3 b)/e) 与 §5.2.4「车身距离右侧道路边缘线不应超过 30cm」：
 *   d_r > 0.50 → 不合格；d_r > 0.30 → 扣 10；≤ 0.30 → 不判。
 *
 * 判：定点停稳那一刻，**车体右侧两个角点**到 `hill_edge_right`（y=−1.6）的有向距离取最小。
 *   - **只取右边缘线**：`hill_edge_left` 也是 judge:body，但不能把左侧距离也并进 min
 *     （王梓钰 12-23 复核：§5.2.4 只讲右侧；否则另一边靠得近会被误判）。
 *   - 距离用的是「标线外沿」口径（`segmentSignedDistance` 已含 width/2 = 0.075）。
 *   - 车身角（半宽 0.853）> 轮胎外沿（0.805），按车角判，写在文档里。
 */
import type { Pose, TrackLike, VehicleSpec, Violation } from "../types.ts";
import { bodyCorners, minSegmentDistance } from "../geometry.ts";
import { findHillStop } from "./hill.ts";

interface R10Config {
  enabled?: boolean;
  d30?: number;
  d50?: number;
  points?: number;
}

export function judgeR10(frames: Pose[], track: TrackLike, v: VehicleSpec): Violation[] {
  const cfg = track.rules?.R10 as R10Config | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const d30 = cfg.d30 ?? 0.3;
  const d50 = cfg.d50 ?? 0.5;
  const points = cfg.points ?? 10;

  const stop = findHillStop(frames);
  if (!stop) return [];

  const line = track.lines.find((l) => l.id === "hill_edge_right");
  if (!line) return [];

  const pose = frames[stop.i0];
  const corners = bodyCorners(pose, v);
  // 右侧方向 = 车体局部 −y 的世界方向：rotate([0,−1],θ) = (sinθ, −cosθ)
  const rx = Math.sin(pose.theta);
  const ry = -Math.cos(pose.theta);
  const right = corners.filter(
    (c) => (c[0] - pose.x) * rx + (c[1] - pose.y) * ry > 0,
  );
  const d = minSegmentDistance(right, line);
  if (!Number.isFinite(d)) return []; // 角点全投影出段 → 这不算这条线的数
  if (d >= 0 && d <= d30) return []; // 合法（含正好 30cm）

  const fail = d > d50 || d < 0;
  return [
    {
      ruleId: "R10",
      tStart: round2(stop.t0),
      tEnd: round2(stop.t0),
      penetration: round4(Math.abs(d)),
      part: "body",
      lineId: line.id,
      verdict: fail ? "fail" : "deduct",
      ...(fail ? {} : { points }),
      worst: { t: round2(stop.t0), pose },
    },
  ];
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;
