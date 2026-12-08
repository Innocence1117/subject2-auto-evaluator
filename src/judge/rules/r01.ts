/**
 * R01 车身出线 —— 不合格。
 *
 * 判据：对每条 `judge === "body"` 的线，逐子步算车身四角的有向距离，
 * 越过线**外沿**超过 `TOL` 即触发；取扫掠区间内最不利的时刻作为证据。
 *
 * 关键点（规则表 §3.R01 的"边界与坑"）：
 *  - 出线是「任一时刻越线即挂」，不是「结束时越线」，所以必须扫掠而不是取末帧；
 *  - 库位开口一侧没有线，开口边不能进 bodyLines，否则车头出库必被误判。
 */

import { bodyCorners, lerpPose, minSignedDistance, SUBSTEPS, TOL } from "../geometry.ts";
import type { FieldLine, Pose, VehicleSpec, Violation } from "../types.ts";

export function judgeR01(
  frames: Pose[],
  lines: FieldLine[],
  v: VehicleSpec,
  tol = TOL,
): Violation[] {
  const bodyLines = lines.filter((l) => l.judge === "body" && (l.insideNormal[0] !== 0 || l.insideNormal[1] !== 0));
  const out: Violation[] = [];

  for (const line of bodyLines) {
    let tStart: number | null = null;
    let tEnd = 0;
    let worstDepth = 0;
    let worstT = 0;
    let worstPose: Pose | null = null;

    for (let i = 0; i < frames.length - 1; i++) {
      const a = frames[i];
      const b = frames[i + 1];
      for (let s = 0; s <= SUBSTEPS; s++) {
        const pose = s === 0 ? a : lerpPose(a, b, s / SUBSTEPS);
        const d = minSignedDistance(bodyCorners(pose, v), line);
        if (d <= -tol) {
          if (tStart === null) tStart = pose.t;
          tEnd = pose.t;
          if (-d > worstDepth) {
            worstDepth = -d;
            worstT = pose.t;
            worstPose = pose;
          }
        }
      }
    }

    if (tStart !== null && worstPose) {
      out.push({
        ruleId: "R01",
        tStart: round2(tStart),
        tEnd: round2(tEnd),
        penetration: round4(worstDepth),
        part: "body",
        lineId: line.id,
        worst: { t: round2(worstT), pose: worstPose },
      });
    }
  }

  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;
