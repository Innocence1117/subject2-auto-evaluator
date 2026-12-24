/**
 * 坡道定点停车与起步（R09–R12）共用的小工具。
 *
 * 四条规则都从「**定点停稳**」这一刻取值：R09/R10 量停稳时的位姿，
 * R11/R12 以该时刻 t₀ 为起点量之后的位移。所以「停稳怎么算」只能有一份实现。
 *
 * 「停稳」= `|v| < 0.05 m/s` 连续 ≥ 1s（规则表 §R09「判定时刻」）。
 * 坡道轨迹里可能还有一次中途停车（HS-STOP-01）——**取最后一段满足 1s 的停稳**当作
 * 定点停稳（学员是先停一下再定点停）；R03 的白名单也按同一段豁免。
 */
import type { Pose, TrackLike, Vec2, VehicleSpec } from "../types.ts";

export interface HillStop {
  /** 停稳窗口首/末帧的 index */
  i0: number;
  i1: number;
  t0: number;
  t1: number;
}

/** 逐帧速率：优先用轨迹的 `v`，没有就按位移反推（与 R03 同一套口径） */
export function hillSpeeds(frames: Pose[]): number[] {
  return frames.map((f, i) => {
    if (typeof f.v === "number") return Math.abs(f.v);
    if (i === 0) return 0;
    const a = frames[i - 1];
    const dt = f.t - a.t;
    if (dt <= 0) return 0;
    return Math.abs(
      ((f.x - a.x) * Math.cos(f.theta) + (f.y - a.y) * Math.sin(f.theta)) / dt,
    );
  });
}

/** 找「最后一段」满足 |v|<vStop 且持续 ≥hold 秒的停稳窗口（没有 → null）。 */
export function findHillStop(
  frames: Pose[],
  vStop = 0.05,
  hold = 1.0,
): HillStop | null {
  const v = hillSpeeds(frames);
  const runs: HillStop[] = [];
  let s = -1;
  for (let i = 0; i < frames.length; i++) {
    if (v[i] < vStop) {
      if (s < 0) s = i;
    } else if (s >= 0) {
      runs.push({ i0: s, i1: i - 1, t0: frames[s].t, t1: frames[i - 1].t });
      s = -1;
    }
  }
  if (s >= 0) {
    runs.push({ i0: s, i1: frames.length - 1, t0: frames[s].t, t1: frames[frames.length - 1].t });
  }
  const ok = runs.filter((r) => r.t1 - r.t0 >= hold - 1e-9);
  return ok.length ? ok[ok.length - 1] : null;
}

/** 沿坡向前的距离换算：2D 坐标是水平投影，沿坡 = dx / cos(θ坡)。 */
export function slopeCos(track: TrackLike): number {
  const angle = track.slope?.angleRad ?? Math.atan(track.slope?.grade ?? 0);
  return Math.cos(angle);
}

/** 前保险杠中点的 2D 坐标（后轴中心 + (轴距+前悬)·车头方向）。 */
export function frontBumper(pose: Pose, v: VehicleSpec): Vec2 {
  const d = v.wheelbase + v.frontOverhang; // 2.603 + 0.870 = 3.473
  return [pose.x + d * Math.cos(pose.theta), pose.y + d * Math.sin(pose.theta)];
}
