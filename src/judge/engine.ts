/**
 * 判定引擎入口。
 *
 * 现在只接了 R01（车身出线），其余规则按同一形状往里加：
 *   export function judgeRxx(frames, track, v, tol): Violation[]
 * 引擎只负责「跑规则 → 汇总 → 出结论」，不含任何几何细节。
 *
 * 不变量（coords.md §4）：
 *  I1 同一轨迹两次判定结果逐字段一致 —— 无随机数、无墙钟
 *  I3 不 import Three.js / DOM —— 所以本文件能在 node 里直接跑
 */

import { TOL } from "./geometry.ts";
import { judgeR01 } from "./rules/r01.ts";
import type { FieldLine, JudgeResult, Pose, TrackLike, VehicleSpec, Violation } from "./types.ts";

/** 参考车：大众新桑塔纳（coords.md §2） */
export const VEHICLE: VehicleSpec = {
  length: 4.473,
  width: 1.706,
  wheelbase: 2.603,
  frontOverhang: 0.87,
  rearOverhang: 1.0,
  trackWidth: 1.42,
};

export const PASS_LINE = 80;

export interface JudgeOptions {
  vehicle?: VehicleSpec;
  tol?: number;
}

export function judge(track: TrackLike, frames: Pose[], opts: JudgeOptions = {}): JudgeResult {
  const v = opts.vehicle ?? VEHICLE;
  const tol = opts.tol ?? TOL;

  if (frames.length < 2) {
    throw new Error("轨迹至少需要 2 帧");
  }

  const violations: Violation[] = [
    ...judgeR01(frames, track.lines as FieldLine[], v, tol),
    // R02…R14 待接入
  ];

  // 按发生时刻排序，报告里时间轴才对得上
  violations.sort((a, b) => a.tStart - b.tStart);

  const failed = violations.find((x) => x.ruleId === "R01");
  if (failed) {
    return {
      verdict: "fail",
      score: 0,
      failReason: `${failed.ruleId} 车身出线（${failed.lineId}，最大侵入 ${(failed.penetration * 100).toFixed(1)}cm）`,
      violations,
    };
  }

  return { verdict: "pass", score: 100, violations };
}
