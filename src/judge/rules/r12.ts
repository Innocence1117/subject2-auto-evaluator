/**
 * R12 坡道 · 起步超过 30s · 不合格
 *
 * 依据 GA 1026—2022 §5.2.4「起步时间不应超过 30s」、§6.2.3.3 c)「起步超过规定时间，不合格」。
 *
 * 判：t₀ = 定点停稳时刻；若 `t₀ + tStart(30s)` 时，沿坡向前位移仍 < startDist(0.5m) → 触发。
 * **计时不重开**：t₀ 是车辆停稳那一刻。中途熄火、重新点火、拉手刹、等语音，
 * 全用同一段 30 秒（2026-11-16 教练确认）——这里只看绝对时刻，不做任何重置。
 *
 * 与 R11 共用「位移 > 0.5m」判据，但方向相反：R11 看「向后倒了多少」，
 * R12 看「向前有没有走到 0.5m」。
 */
import type { Pose, TrackLike, VehicleSpec, Violation } from "../types.ts";
import { findHillStop, slopeCos } from "./hill.ts";

interface R12Config {
  enabled?: boolean;
  tStart?: number;
  startDist?: number;
}

export function judgeR12(frames: Pose[], track: TrackLike, _v: VehicleSpec): Violation[] {
  const cfg = track.rules?.R12 as R12Config | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const tLimit = cfg.tStart ?? 30;
  const startDist = cfg.startDist ?? 0.5;

  const stop = findHillStop(frames);
  if (!stop) return [];

  const tTrigger = stop.t0 + tLimit;
  const k = frames.findIndex((f) => f.t >= tTrigger - 1e-9);
  if (k < 0) return []; // 轨迹还没录到 30s 就结束 → 不判

  const cos = slopeCos(track);
  const disp = (frames[k].x - frames[stop.i0].x) / cos;
  if (disp >= startDist) return [];

  return [
    {
      ruleId: "R12",
      tStart: round2(tTrigger),
      tEnd: round2(tTrigger),
      penetration: 0,
      part: "body",
      lineId: "R12.timeout",
      verdict: "fail",
      worst: { t: round2(tTrigger), pose: frames[k] },
    },
  ];
}

const round2 = (x: number) => Math.round(x * 100) / 100;
