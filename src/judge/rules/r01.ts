/**
 * R01 车身出线 —— 不合格。
 *
 * 判据：对**当前库位**每条 `judge === "body"` 的线，逐子步算车身四角的有向距离，
 * 越过线**外沿**超过 `TOL` 即触发；取扫掠区间内最不利的时刻作为证据。
 *
 * **启用条件**：只在 `track.rules` 里有 `R01` 且没被显式关掉时才判
 * （依据规则表 §2 覆盖矩阵——坡道/曲线/直角的规则集里本来就没有 R01）。
 *
 * **作用域（2026-12-13 修）**：多库场地里，每条 body 线只对**它自己的那个库**生效。
 * 每条线的 `insideNormal` 指向它所在库的内部，所以"车身在这条线的非法侧"只在
 * 单库世界里等价于"出线"。模型补到左右两库之后实测：车正常停在左库
 * （y = 2.91）会被判 `R01 车身出线（lib_left，253.3 cm）`——这正是缺了作用域。
 *
 * 现在的做法：按相位机给出的**当前/目标库**（`activeLib`）过滤线；
 * 在车道里（APPROACH / DONE）不判任何 body 线。
 *
 * **相位掩码（2026-12-16 接）**：`track.rules.R01.masks` 是 `相位 → 参与判定的 body 线 id`。
 *   - 键存在且是数组 → 那个相位只判列出来的线（`[]` = 全不判）
 *   - 相位不在 masks 里 → 该相位**不设掩码**（照旧全判）——没实测过的相位不预先掩蔽
 *   - 没有 masks → 与之前完全一样
 * 侧方 `docs/phases.md` §3 的表：APPROACH 全不判（车在车道里）、REV_IN/IN_SPOT 判三条、
 * DONE 不判；`EXIT` 仍是"待实测"，故意没写进 masks（保持全判）。
 *
 * **线段距离（2026-12-18）**：库位线是**一段**（例如侧方 spot_right 只在 y 6..8.51 内），
 * 用无限直线会把"车在车道里、x 已经越过 7.71"的倒车起步判成出线 4.15m。
 * 和 R02/R18 一样改用 `minSegmentDistance`（投影落段外 → 该段不判）。
 *
 * 关键点（规则表 §3.R01 的"边界与坑"）：
 *  - 出线是「任一时刻越线即挂」，不是「结束时越线」，所以必须扫掠而不是取末帧；
 *  - 库位开口一侧没有线，开口边不能进 bodyLines，否则车头出库必被误判。
 */

import { bodyCentroid, bodyCorners, lerpPose, minSegmentDistance, SUBSTEPS, TOL } from "../geometry.ts";
import type { PhaseTrack } from "../state.ts";
import type { FieldLine, Pose, Region, TrackLike, VehicleSpec, Violation } from "../types.ts";

/** 该帧"生效的库"：REV_IN 时取即将进入的库，IN/EXIT 时取当前库；车道里（APPROACH/DONE）为 null */
function activeLibraryIndex(pt: PhaseTrack, frames: Pose[], libs: Region[], v: VehicleSpec): (string | null)[] {
  const tr = pt.transitions;
  const out: (string | null)[] = new Array(frames.length).fill(null);

  for (let i = 0; i < frames.length; i++) {
    const phase = pt.phases[i];
    if (phase === "APPROACH" || phase === "DONE") continue; // 车道里不判

    const t = frames[i].t;
    // 最近一次已发生的带库迁移（IN 或 OUT）
    let lib: string | null = null;
    for (let j = tr.length - 1; j >= 0; j--) {
      if (tr[j].t <= t + 1e-9 && tr[j].libId) {
        lib = tr[j].libId ?? null;
        break;
      }
    }
    // 还在倒车、尚未进库：认"最近的那个库"。不能用"未来第一个 IN"——
    // 车倒向未入位就退出时，未来第一个 IN 是另一个库，会把当前库的线全放掉。
    //
    // 用**库位中心**的距离，不用到多边形的距离：车在车道里（x < 0）时，
    // 到两个库多边形的距离都被 x 方向主导（都是 4.5 m），会并列；
    // 而库位中心的 y 差能把它分开（右库中心 y=0、左库 y=2.91）。
    if (phase === "REV_IN" || lib === null) {
      const c = bodyCentroid(frames[i], v);
      let best: string | null = null;
      let bestD = Infinity;
      for (const l of libs) {
        const cx = l.polygon.reduce((s2, p2) => s2 + p2[0], 0) / l.polygon.length;
        const cy = l.polygon.reduce((s2, p2) => s2 + p2[1], 0) / l.polygon.length;
        const d = Math.hypot(c[0] - cx, c[1] - cy);
        if (d < bestD) { bestD = d; best = l.id; }
      }
      lib = best;
    }
    out[i] = lib;
  }
  return out;
}

export function judgeR01(
  frames: Pose[],
  track: TrackLike,
  v: VehicleSpec,
  tol = TOL,
  pt?: PhaseTrack,
): Violation[] {
  const cfg = (track.rules?.R01 ?? undefined) as
    | { enabled?: boolean; masks?: Partial<Record<string, string[]>> }
    | undefined;
  if (!cfg || cfg.enabled === false) return []; // 该项目不启用 R01（覆盖矩阵说了算）
  const masks = cfg.masks;

  const lines = track.lines as FieldLine[];
  const bodyLines = lines.filter((l) => l.judge === "body" && (l.insideNormal[0] !== 0 || l.insideNormal[1] !== 0));
  if (bodyLines.length === 0) return [];

  // 有 libId 的线要按库作用域过滤；一个 libId 都没有（例如侧方当前的数据）就按老行为判
  const scoped = bodyLines.some((l) => l.libId);
  const active = pt && scoped ? activeLibraryIndex(pt, frames, (track.regions ?? []).filter((r) => r.tags?.includes("library")), v) : null;

  const out: Violation[] = [];

  for (const line of bodyLines) {
    // 该线是否在这一帧生效
    const lineActive = (i: number): boolean => {
      if (active) {
        if (active[i] === null) return false; // 车在车道 / 已出库
        if (line.libId && line.libId !== active[i]) return false;
      }
      if (masks && pt) {
        const list = masks[pt.phases[i]];
        // list === undefined → 这个相位没有掩码（待实测），照旧判
        if (list !== undefined && !list.includes(line.id)) return false;
      }
      return true;
    };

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
        if (!lineActive(i)) continue;
        const d = minSegmentDistance(bodyCorners(pose, v), line);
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
