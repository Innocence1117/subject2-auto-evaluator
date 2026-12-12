/**
 * R01 车身出线 —— 不合格。
 *
 * 判据：对每条 `judge === "body"` 的线，逐子步算车身四角的有向距离，
 * 越过线**外沿**超过 `TOL` 即触发；取扫掠区间内最不利的时刻作为证据。
 *
 * **启用条件（2026-12-11 补）**：只在 `track.rules` 里有 `R01` 且没被显式关掉时才判。
 * 依据是规则表 §2 的覆盖矩阵——坡道/曲线/直角的规则集里本来就没有 R01。
 * 之前只看 `judge === "body"` 而不看 `rules`，坡道的 5 条边线被标成 body，
 * 结果是"沿坡道压边"会报 `R01 车身出线`，可坡道根本没有这条规则（实测侵入 77.8 cm）。
 * r04/r06 一开始就按 `rules` 判断，只有 r01 漏了，这次补齐。
 *
 * ⚠️ **已知限制：R01 是单库作用域**（2026-12-12 实测）。
 * 每条 body 线的 `insideNormal` 指向**它所在那个库**的内部，所以"车身在这条线的非法侧"
 * 只在单库世界里等价于"出线"。模型补到左右两库之后：
 *
 *     车正常停在左库（y = 2.91）→ R01 车身出线（lib_left，侵入 253.3 cm）
 *
 * 因为 `lib_left` 的合法侧是 `y < 1.08`（右库内部）。**合入 lib_L 之前必须先做按库作用域**：
 * 给 body 线标 `libId`，R01 只判"当前/目标库"的线（相位机的 IN/OUT 事件已经能给出是哪个库）。
 * 在那之前 `tracks/reverse_park.json` **不要**加 lib_L，否则两库世界的每条轨迹都会红。
 *
 * 关键点（规则表 §3.R01 的"边界与坑"）：
 *  - 出线是「任一时刻越线即挂」，不是「结束时越线」，所以必须扫掠而不是取末帧；
 *  - 库位开口一侧没有线，开口边不能进 bodyLines，否则车头出库必被误判。
 */

import { bodyCorners, lerpPose, minSignedDistance, SUBSTEPS, TOL } from "../geometry.ts";
import type { FieldLine, Pose, TrackLike, VehicleSpec, Violation } from "../types.ts";

export function judgeR01(
  frames: Pose[],
  track: TrackLike,
  v: VehicleSpec,
  tol = TOL,
): Violation[] {
  const cfg = (track.rules?.R01 ?? undefined) as { enabled?: boolean } | undefined;
  if (!cfg || cfg.enabled === false) return []; // 该项目不启用 R01（覆盖矩阵说了算）

  const lines = track.lines as FieldLine[];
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
