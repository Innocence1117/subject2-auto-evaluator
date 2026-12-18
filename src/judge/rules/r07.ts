/**
 * R07 侧方停车 · 出库不使用 / 错误使用转向灯 —— **扣 10 分**。
 *
 * 依据 GA 1026—2022 §6.2.3.4 e)「出库时不使用或错误使用转向灯的，扣 10 分」。
 *
 * 判据（规则表 §3.R07）：
 *   tTurn = 出库开始（相位机的 EXIT）之后，**方向盘转角首次 |δ| > 5°** 的时刻；
 *   要求左转向灯在 [tTurn − 3.0s, tTurn] 整个窗口里都亮着（isHighOn）。
 *   不亮 → not_on；亮的是右灯 → wrong_side；两者都扣 10 分。
 *
 * 三个坑：
 *  1. tTurn 用"方向盘转角首次 > 5°"，不是"车身开始转向"——更早、对学生更严；
 *  2. 窗口 3 秒**跨相位**：tTurn 前 3 秒通常还在 IN_SPOT 里（灯要在出库前就开）；
 *  3. 没有转向动作（|δ| 始终 ≤5°）→ 这条不判（没有"转向前"这回事）。
 *
 * `delta` / `signal` 是轨迹帧的可选字段（Pose 里）；缺省 delta=0、signal="none"。
 * 没有 signal 字段 = 没有灯信号 = 没开灯（不是"不判"）。
 */
import type { PhaseTrack } from "../state.ts";
import type { Pose, TrackLike, Violation } from "../types.ts";

interface R07Config {
  enabled?: boolean;
  /** 开灯要提前多少秒，默认 3.0 */
  tHold?: number;
  /** 方向盘转角阈值（度），默认 5 */
  steerDeg?: number;
  /** 扣分，默认 10 */
  points?: number;
}

export function judgeR07(frames: Pose[], track: TrackLike, pt: PhaseTrack): Violation[] {
  const cfg = track.rules?.R07 as R07Config | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const tHold = cfg.tHold ?? 3.0;
  const steerDeg = cfg.steerDeg ?? 5;
  const points = cfg.points ?? 10;

  // 出库开始时刻：相位机第一次进 EXIT
  const exit = pt.transitions.find((x) => x.to === "EXIT");
  if (!exit) return [];
  const tExitStart = exit.t;

  // 出库后方向盘第一次超过 5°
  const iTurn = frames.findIndex((f) => f.t > tExitStart && Math.abs(f.delta ?? 0) > steerDeg);
  if (iTurn < 0) return []; // 没有转向动作 → 不判

  const tTurn = frames[iTurn].t;
  const win = frames.filter((f) => f.t >= tTurn - tHold - 1e-9 && f.t <= tTurn + 1e-9);
  const leftOn = win.length > 0 && win.every((f) => f.signal === "left");
  if (leftOn) return [];

  const wrongSide = win.some((f) => f.signal === "right");
  return [
    {
      ruleId: "R07",
      tStart: round2(tTurn),
      tEnd: round2(tTurn),
      penetration: 0,
      part: "转向灯",
      lineId: wrongSide ? "R07.wrong_side" : "R07.not_on",
      verdict: "deduct",
      points,
      worst: { t: round2(tTurn), pose: frames[iTurn] },
    },
  ];
}

const round2 = (x: number) => Math.round(x * 100) / 100;
