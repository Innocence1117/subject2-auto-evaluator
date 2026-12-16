/**
 * R06 未完全入位 —— 不合格。
 *
 * 命名（2026-12-10 定）：GA 1026—2022 条款里写「倒车不入」，但本规则判的是**存在性**
 * （全程没有一帧车身四角全在库位内），会同时命中「出线不多但未越出界」和「压着库位线停住」
 * 这两种其实倒进去了的情形，所以口径名改用「未完全入位」。ruleId 仍是 R06。
 *
 * 判据（规则表 §3.R06，2026-11-16 已改为"存在性"）：
 *   项目过程中**是否存在某个时刻，车身四角全部落在库位内**（离库位内沿 ≥ tol）。
 *   一次都没有 → 触发。
 *
 * 为什么是"存在性"而不是"末帧状态"或"面积比 0.98"：
 *  - 末帧判会 100% 假阳性 —— 出库之后车身当然不在库里；
 *  - 面积比 0.98 与 R01 高度重叠，而且 0.98 相当于放过 9cm 探出，与 2cm 容差口径冲突。
 *
 * 库位从哪来：`track.regions[]` 里 `tags` 含 `library` 的那几个（第二库位到来后，
 * 一个库一条，各自独立判）。polygon 必须给**内沿**（中心线已经减掉半线宽），
 * 因为判定界取标线外沿。内沿与库位线的一致性由 `trackContract.test.ts` 守着。
 *
 * 与 R01 的关系：出线的车当然也没"完全入位"，两条会同时成立。去重在**引擎**里做
 * （同一动作不重复判罚），本文件只老实判几何，不掺判罚口径。
 */

import { bodyCorners, polygonSignedDistance } from "../geometry.ts";
import type { Pose, Region, TrackLike, VehicleSpec, Violation } from "../types.ts";

/** 取项目的库位区域：tags 含 "library"。倒库/侧方一般各 1—2 个。 */
export function pickLibraries(regions: Region[] | undefined): Region[] {
  return (regions ?? []).filter((r) => r.tags?.includes("library"));
}

export interface R06Config {
  /** 缺省视为开；显式 false 才关 */
  enabled?: boolean;
}

export interface R06Options {
  tol?: number;
}

export function judgeR06(
  frames: Pose[],
  track: TrackLike,
  v: VehicleSpec,
  tol = 0.02,
  opts: R06Options & { libraries?: Region[] } = {},
): Violation[] {
  // 覆盖矩阵说了算：`rules` 里没有 R06 就是这个项目**不判**这条规则（例如侧方停车）。
  // 以前 `?? {}` 让"没配"等价于"开"，`lib_P` 一加进来，侧方立刻被误判 R06——
  // 和 R01 踩的是同一个坑，所以这里跟 R01 一样改成"必须显式配置"。
  const cfg = track.rules?.R06 as R06Config | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const libs = opts.libraries ?? pickLibraries(track.regions);
  if (libs.length === 0) return []; // 没有库位数据就不判，别猜

  const t = opts.tol ?? tol;
  const out: Violation[] = [];

  for (const lib of libs) {
    let best = -Infinity; // 历史最"深"的一帧：四角到内沿的最小有向距离取最大
    let bestT = frames[0]?.t ?? 0;
    let bestPose: Pose | null = null;

    for (const f of frames) {
      // 车身四角到库位内沿的最小有向距离；四角都 ≥ tol 才算"完全在库内"
      let worstCorner = Infinity;
      for (const c of bodyCorners(f, v)) {
        const d = polygonSignedDistance(c, lib.polygon);
        if (d < worstCorner) worstCorner = d;
      }
      if (worstCorner > best) {
        best = worstCorner;
        bestT = f.t;
        bestPose = f;
      }
      if (worstCorner >= t) break; // 存在性成立，不必再看完
    }

    if (best >= t) continue;

    out.push({
      ruleId: "R06",
      tStart: round2(bestT), // 最接近入位的那一帧
      tEnd: round2(bestT),
      penetration: round4(Math.max(0, -best)), // 差多少：离"完全入位"还差几米
      part: "body",
      lineId: lib.id,
      worst: { t: round2(bestT), pose: bestPose ?? frames[0] },
    });
  }

  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;
