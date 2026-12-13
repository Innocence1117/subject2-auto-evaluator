/**
 * R05 不按规定路线、顺序行驶（倒车入库）—— 不合格。
 *
 * 判据（规则表 §3.R05 原文）："若实际序列**不是**上表的子序列 → 触发"。
 * 也就是说：实际做出来的动作，必须按期望顺序出现；**少做一步不算顺序错**
 * （那是 R06"未完全入位"或 R01 的活，不能一条轨迹判两遍同一件事）。
 * 期望序列放数据里（`track.rules.R05.sequence`），别写死在代码：
 * 换考场、加库位都只改 JSON。
 *
 *   IN:lib_R → OUT:lib_R → IN:lib_L → OUT:lib_L
 *
 * **单库降级**：第二库位没到之前，`sequence` 给空数组 —— R05 直接不判。
 * 这不是偷懒：单库时唯一能断言的"顺序"就是"有没有入过库"，而那正是 R06 的判据，
 * 重复报两条没有意义（同一动作不重复判罚，和 R01/R06 去重同一个道理）。
 *
 * 事件从相位机来（`state.ts`），不另造一套识别 —— 否则 R05 和 R03 的白名单
 * 会对同一条轨迹给出不同的相位。
 */

import type { Pose, TrackLike, Violation } from "../types.ts";
import type { PhaseTrack } from "../state.ts";

export interface R05Config {
  enabled?: boolean;
  /** 期望序列；元素形如 `IN:<libId>` / `OUT:<libId>`。空数组 = 不判（单库降级） */
  sequence?: string[];
}

/** 把相位迁移摊平成一串事件（只取与库位有关的） */
export function phaseEvents(pt: PhaseTrack): string[] {
  const out: string[] = [];
  for (const x of pt.transitions) {
    if ((x.to === "IN_LIB" || x.to === "IN_SPOT") && x.libId) out.push(`IN:${x.libId}`);
    // 只在 EXIT 发 OUT：DONE 总是紧跟 EXIT，两处都发会重复一次
    if (x.to === "EXIT" && x.libId) out.push(`OUT:${x.libId}`);
  }
  return out;
}

/** 期望序列是否是实际序列的**子序列**（按顺序出现，允许中间夹别的事件） */
function isSubsequence(expected: string[], actual: string[]): boolean {
  let i = 0;
  for (const a of actual) {
    if (i < expected.length && a === expected[i]) i++;
  }
  return i === expected.length;
}

export function judgeR05(
  frames: Pose[],
  track: TrackLike,
  pt: PhaseTrack,
): Violation[] {
  const cfg = (track.rules?.R05 ?? undefined) as R05Config | undefined;
  if (!cfg || cfg.enabled === false) return [];
  const expected = cfg.sequence ?? [];
  if (expected.length === 0) return []; // 单库降级：顺序无从判

  const actual = phaseEvents(pt);
  // 实际序列是期望序列的子序列 → 顺序没问题（缺的步骤由 R01/R06 负责）
  if (isSubsequence(actual, expected)) return [];

  // 找到第一个对不上的位置，证据落在那一刻
  let i = 0;
  let at = 0;
  for (const x of pt.transitions) {
    const ev = x.libId && (x.to === "IN_LIB" || x.to === "IN_SPOT") ? `IN:${x.libId}`
      : x.libId && (x.to === "EXIT" || x.to === "DONE") ? `OUT:${x.libId}` : null;
    if (!ev) continue;
    if (i < expected.length && ev === expected[i]) i++;
    else {
      at = x.t;
      break;
    }
  }
  const t = at || pt.transitions[pt.transitions.length - 1]?.t || frames[frames.length - 1].t;

  return [{
    ruleId: "R05",
    tStart: Math.round(t * 100) / 100,
    tEnd: Math.round(t * 100) / 100,
    penetration: 0, // 顺序错没有几何深度，理由同 R04
    part: "body",
    lineId: "R05.sequence",
    worst: { t: Math.round(t * 100) / 100, pose: frames[frames.length - 1] },
  }];
}
