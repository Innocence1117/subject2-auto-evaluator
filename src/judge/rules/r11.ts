/**
 * R11 坡道 · 起步时车辆后溜 · 阶梯
 *
 * 依据：**GA 1026—2022 §6.2.2.1 g)**「起步时车辆后溜距离大于 30cm 的，不合格」与
 * **§6.2.2.2 d)**「小于或等于 30cm 的，扣 10 分」。
 * （这两条在**科目二通用评判 §6.2.2**，不在 §6.2.3.3；规则表原文写错了，
 *   王梓钰 12-23 复核指出 —— 这里按 §6.2.2 写。）
 *
 * 判：区间 = 从定点停稳 t₀ 到「沿坡向前位移首次 > 0.5m」。
 *   该区间内沿坡向**后**的最大位移 s_max：
 *     s_max > 0.30 → 不合格；0 < s_max ≤ 0.30 → 扣 10。
 *   若全程没有「起步成功」（位移一直 < 0.5m）→ 不判 R11（那是 R12 的活）。
 */
import type { Pose, TrackLike, VehicleSpec, Violation } from "../types.ts";
import { findHillStop, slopeCos } from "./hill.ts";

interface R11Config {
  enabled?: boolean;
  dFail?: number;
  points?: number;
  /** 起步成功判据（沿坡向前位移）——缺省 0.5m */
  startDist?: number;
}

export function judgeR11(frames: Pose[], track: TrackLike, _v: VehicleSpec): Violation[] {
  const cfg = track.rules?.R11 as R11Config | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const dFail = cfg.dFail ?? 0.3;
  const points = cfg.points ?? 10;
  const startDist = cfg.startDist ?? 0.5;

  const stop = findHillStop(frames);
  if (!stop) return [];

  const cos = slopeCos(track);
  const x0 = frames[stop.i0].x;

  // 起点之后，第一次「沿坡向前位移 > 0.5m」
  let j = -1;
  for (let i = stop.i0; i < frames.length; i++) {
    if ((frames[i].x - x0) / cos > startDist) {
      j = i;
      break;
    }
  }
  if (j < 0) return []; // 没起步 → 不判（归 R12）

  // 区间里向后位移的最大值
  let maxBack = 0;
  let arg = stop.i0;
  for (let i = stop.i0; i <= j; i++) {
    const back = (x0 - frames[i].x) / cos;
    if (back > maxBack) {
      maxBack = back;
      arg = i;
    }
  }
  if (maxBack <= 1e-9) return [];

  const fail = maxBack > dFail;
  return [
    {
      ruleId: "R11",
      tStart: round2(stop.t0),
      tEnd: round2(frames[arg].t),
      penetration: round4(maxBack),
      part: "body",
      lineId: "R11.rollback",
      verdict: fail ? "fail" : "deduct",
      ...(fail ? {} : { points }),
      worst: { t: round2(frames[arg].t), pose: frames[arg] },
    },
  ];
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;
