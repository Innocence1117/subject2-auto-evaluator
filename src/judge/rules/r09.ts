/**
 * R09 坡道 · 前保险杠未定于桩杆线 · 阶梯
 *
 * 依据 GA 1026—2022 §6.2.3.3 a)/d)：「前后超出 50cm 的，不合格」「不超出 50cm 的，扣 10 分」。
 * 另有**项目自定加严**的满分带 ±5cm（GA 原文没有这一档，王梓钰 12-23 复核要求标注）。
 *
 * 判：在**定点停稳**那一刻（`|v|<0.05` 连续 1s；多段停稳取最后一段），
 *   d = (前保险杠中点 x − 桩杆线 x) / cos(坡角)   // 沿坡，前为正
 *   |d| > dFail(0.50) → 不合格；|d| > bandFull(0.05) → 扣 10；否则满分。
 *
 * 「前保险杠中点」= 后轴中心 + (轴距 + 前悬)·车头方向 = x + 3.473（θ=0）。
 * 只判这一次（不是「全程取最差」）——规则表 §R09 「判定时刻」。
 */
import type { Pose, TrackLike, VehicleSpec, Violation } from "../types.ts";
import { findHillStop, frontBumper, slopeCos } from "./hill.ts";

interface R09Config {
  enabled?: boolean;
  bandFull?: number;
  dFail?: number;
  points?: number;
}

export function judgeR09(frames: Pose[], track: TrackLike, v: VehicleSpec): Violation[] {
  const cfg = track.rules?.R09 as R09Config | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const bandFull = cfg.bandFull ?? 0.05;
  const dFail = cfg.dFail ?? 0.5;
  const points = cfg.points ?? 10;

  const stop = findHillStop(frames);
  if (!stop) return [];

  const line = track.lines.find((l) => l.id === "hill_stop_pole_line");
  if (!line) return [];

  const pose = frames[stop.i0];
  const front = frontBumper(pose, v);
  const d = (front[0] - line.a[0]) / slopeCos(track);
  const a = Math.abs(d);
  if (a <= bandFull) return []; // 满分带

  const fail = a > dFail;
  return [
    {
      ruleId: "R09",
      tStart: round2(stop.t0),
      tEnd: round2(stop.t0),
      penetration: round4(a),
      part: "前保险杠",
      lineId: line.id,
      verdict: fail ? "fail" : "deduct",
      ...(fail ? {} : { points }),
      worst: { t: round2(stop.t0), pose },
    },
  ];
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 10000) / 10000;
