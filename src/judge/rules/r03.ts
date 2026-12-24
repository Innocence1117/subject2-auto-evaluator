/**
 * R03 中途停车超过 2s —— **扣分**（每次 5 分，可累计，次数无上限）。
 *
 * 判据（规则表 §3.R03，2026-11-16 教练逐条确认过）：
 *   窗口 = 连续满足 `|v| < vStop` 的时段；窗口 ≥ `tStop` 记一次。
 *   **白名单**（按相位）里的停稳不计：
 *     倒库 —— 右库入位后、左库入位后、两次换向点各一次；
 *     其余项目 —— 见规则表表格（曲线/直角全程不得停）。
 *   白名单停稳的时长**计入**项目总限时（R04 会抓），但**不计**中途停车。
 *
 * 三个容易写错的地方：
 *  1. `v` 可能是轨迹里的可选字段。没有时用位移反推（`Δp·车头方向 / Δt`），
 *     否则会漏掉一整类输入的停车判定；
 *  2. 白名单是"每个位置一次"：入位后停了又停、换向点停了又停，**第二次起要判**；
 *  3. 区间按"窗口原样"报（tStart/tEnd），报告里要能看出停了多久。
 */

import type { PhaseTrack } from "../state.ts";
import { findHillStop } from "./hill.ts";
import type { Pose, TrackLike, Violation } from "../types.ts";

export interface R03Config {
  enabled?: boolean;
  /** 判定停车用的速度阈值，m/s */
  vStop?: number;
  /** 停多久算"中途停车"，s */
  tStop?: number;
  /** 每次扣多少分 */
  pointsPerStop?: number;
}

export interface StopWindow {
  tStart: number;
  tEnd: number;
  duration: number;
  /** 窗口中点所处的相位 */
  phase: string;
}

/** 逐帧速度：优先用轨迹里的 v，缺失则用位移与车头方向反推 */
function speeds(frames: Pose[]): number[] {
  return frames.map((f, i) => {
    if (typeof f.v === "number") return Math.abs(f.v);
    if (i === 0) return 0;
    const a = frames[i - 1];
    const dt = f.t - a.t;
    if (dt <= 0) return 0;
    const dx = f.x - a.x;
    const dy = f.y - a.y;
    return Math.abs((dx * Math.cos(f.theta) + dy * Math.sin(f.theta)) / dt);
  });
}

/** 换向点（前进↔倒车）的时刻：白名单里"换向点各一次"靠它 */
function reversalTimes(frames: Pose[]): number[] {
  const out: number[] = [];
  let last: "f" | "b" | null = null;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.hypot(dx, dy) < 1e-6) continue;
    const dot = dx * Math.cos(b.theta) + dy * Math.sin(b.theta);
    if (Math.abs(dot) < 1e-6) continue;
    const dir = dot > 0 ? "f" : "b";
    if (last && dir !== last) out.push(b.t);
    last = dir;
  }
  return out;
}

export function findStops(frames: Pose[], vStop: number, tStop: number, phaseAt: (t: number) => string): StopWindow[] {
  const v = speeds(frames);
  const out: StopWindow[] = [];
  let start: number | null = null;

  const close = (endT: number) => {
    if (start === null) return;
    const duration = endT - start;
    if (duration >= tStop - 1e-9 && duration > 0) {
      out.push({
        tStart: round2(start),
        tEnd: round2(endT),
        duration: round2(duration),
        phase: phaseAt((start + endT) / 2),
      });
    }
    start = null;
  };

  for (let i = 0; i < frames.length; i++) {
    if (v[i] < vStop) {
      if (start === null) start = frames[i].t;
    } else {
      close(frames[i].t);
    }
  }
  close(frames[frames.length - 1].t);
  return out;
}

export function judgeR03(frames: Pose[], track: TrackLike, pt: PhaseTrack): Violation[] {
  const cfg = (track.rules?.R03 ?? undefined) as R03Config | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const vStop = cfg.vStop ?? 0.1;
  const tStop = cfg.tStop ?? 2.0;
  const points = cfg.pointsPerStop ?? 5;

  const phaseAt = (t: number): string => {
    // 找最近帧的相位
    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t < t) lo = mid + 1;
      else hi = mid;
    }
    return pt.phases[lo] ?? "APPROACH";
  };

  const stops = findStops(frames, vStop, tStop, phaseAt);
  const reversals = reversalTimes(frames);

  // 坡道：「定点停稳一次（含熄火后重新点火期间）」是规定动作，整段豁免 R03。
  // 坡道没有库位相位（phaseAt 一直 APPROACH），所以不走 phase 白名单，单独认那一段停稳。
  // `findHillStop` = 最后一段 |v|<0.05 持续≥1s 的停稳（先中途停再定点停时，取定点停那一 段）。
  const hillStop = track.project === "hill_start" ? findHillStop(frames) : null;

  // 白名单："每个位置只许一次"
  const usedSlot = new Set<string>();
  const usedReversal = new Set<number>();

  const out: Violation[] = [];
  for (const s of stops) {
    if (hillStop && s.tStart <= hillStop.t1 + 1e-9 && s.tEnd >= hillStop.t0 - 1e-9) continue; // 定点停稳
    const atSlot = s.phase === "IN_LIB" || s.phase === "IN_SPOT";
    if (atSlot) {
      const key = `slot:${s.phase}`;
      if (!usedSlot.has(key)) {
        usedSlot.add(key); // 入位后停稳：豁免一次
        continue;
      }
    }
    const nearReversal = reversals.findIndex((tr) => Math.abs(tr - s.tStart) <= 1.0);
    if (nearReversal >= 0 && !usedReversal.has(nearReversal)) {
      usedReversal.add(nearReversal); // 换向点：豁免一次
      continue;
    }
    const worstPose = frames.find((f) => f.t >= s.tStart) ?? frames[frames.length - 1];
    out.push({
      ruleId: "R03",
      tStart: s.tStart,
      tEnd: s.tEnd,
      penetration: 0,
      part: "body",
      lineId: "R03.stop",
      verdict: "deduct",
      points,
      worst: { t: s.tStart, pose: worstPose },
    });
  }
  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
