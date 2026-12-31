/**
 * R13 直角转弯转向灯 —— 各扣 10 分（两条独立）。
 *
 * 依据 GA 1026—2022 §6.2.3.6 b)「转弯前不使用或错误使用转向灯的，扣 10 分」
 *                 §6.2.3.6 c)「转弯后不关闭转向灯的，扣 10 分」；§5.2.7 操作要求。
 *
 * 判据（规则表 §3.R13 + 王梓钰 12-23 预审）：
 *   tTurn     = first |δ| > 5° 且 v > 0.2        （δ = **前轮转角**，不是方向盘角 ±540°）
 *   ① 未开/错开： [tTurn − 3.0, tTurn] 里 side 方向的灯不是全程亮 → not_on / wrong_side，扣 10
 *   tStraight = t > tTurn 且 |δ| < 2° 且**已出弯**（四角全在 right_angle_zone 外）
 *   ② 转完未关： [tStraight, tStraight + 3.0] 里 side 方向的灯全程亮 → not_off，扣 10
 *
 * 三条坑（都来自 12-23 预审）：
 *  - `Pose.delta` 是「方向盘转角（度）」；R13 的 δ 是**前轮转角** → 用单独字段 `frontWheelDeg`（度）。
 *  - `side` 不写死左转：读 `track.corner.direction`（当前 right_angle 数据 = "left"）。
 *  - 两条是独立扣分项；同一份报告可以出现两条 R13（不要按 ruleId 去重）。
 *  - 「已出弯」不能拍脑袋：用 `right_angle_zone`（L 形项目区）四角全出去才算。
 *    （不能把 `right_angle_road` 当"直角区"：那是 12-18 为 R02 凹角补的延长路 y→12，车开过 12 会先吃 R02。）
 *  - T_hold=3.0s 不是 GA 1026 科目二原文（§6.2.3.6 只说「转弯前使用」）；
 *    「开灯少于 3s」出自 §6.3.2.1.2 w)（科目三通用评判）→ **项目加严**，与 R07 同口径。
 *
 * 没有 `frontWheelDeg` 的旧轨迹 → tTurn 找不到 → 不判（不把「没数据」当「没开灯」）。
 */
import { bodyCorners, polygonBoundaryDistance } from "../geometry.ts";
import type { Pose, Region, TrackLike, VehicleSpec, Violation } from "../types.ts";

interface R13Config {
  enabled?: boolean;
  /** 开灯窗口（tTurn 前多少秒），默认 3.0 */
  tHold?: number;
  /** 转完关灯宽限（tStraight 后多少秒），默认 3.0 */
  tOff?: number;
  /** 前轮转角触发阈值（度），默认 5 */
  steerDeg?: number;
  /** 回正阈值（度），默认 2 */
  straightDeg?: number;
  points?: number;
}

export function judgeR13(frames: Pose[], track: TrackLike, v: VehicleSpec): Violation[] {
  const cfg = track.rules?.R13 as R13Config | undefined;
  if (!cfg || cfg.enabled === false) return [];

  const tHold = cfg.tHold ?? 3.0;
  const tOff = cfg.tOff ?? 3.0;
  const steerDeg = cfg.steerDeg ?? 5;
  const straightDeg = cfg.straightDeg ?? 2;
  const points = cfg.points ?? 10;

  // 转向方向来自数据，不写死左转（当前直角 = 左转）
  const direction = (track as unknown as { corner?: { direction?: string } }).corner?.direction;
  const side = direction === "right" ? "right" : "left";
  const other = side === "left" ? "right" : "left";

  const iTurn = frames.findIndex(
    (f) => Math.abs(f.frontWheelDeg ?? 0) > steerDeg && (f.v ?? 0) > 0.2,
  );
  if (iTurn < 0) return []; // 没有转向动作 / 没有前轮转角数据 → 不判

  const tTurn = frames[iTurn].t;
  const out: Violation[] = [];

  // ① 转向前 3 秒，side 灯要全程亮
  const win = frames.filter((f) => f.t >= tTurn - tHold - 1e-9 && f.t <= tTurn + 1e-9);
  const on = win.length > 0 && win.every((f) => f.signal === side);
  if (!on) {
    const wrong = win.some((f) => f.signal === other);
    out.push({
      ruleId: "R13",
      tStart: round2(tTurn),
      tEnd: round2(tTurn),
      penetration: 0,
      part: "转向灯",
      lineId: wrong ? "R13.wrong_side" : "R13.not_on",
      verdict: "deduct",
      points,
      worst: { t: round2(tTurn), pose: frames[iTurn] },
    });
  }

  // ② 转完未关：先找「已出弯」+ 前轮回正 的第一帧
  //
  // 「已出弯」用 **right_angle_zone**（原 L 形项目区，y ≤ 6.8）判「车尾完全驶出直角区」。
  // 不能用 right_angle_road：它是 12-18 给 R02 的凹角补的「延长路」（到 y=12）——
  // 拿它当"直角区"，车要开过 y=12 才算出去，而那一刻 R02 会判「开出路面」。
  const zone = (track.regions ?? []).find((r) => r.id === "right_angle_zone");
  if (zone) {
    const outside = (f: Pose) =>
      bodyCorners(f, v).every((c) => polygonBoundaryDistance(c, zone.polygon) < 0);
    const iStraight = frames.findIndex(
      (f, i) => i > iTurn && Math.abs(f.frontWheelDeg ?? 0) < straightDeg && outside(f),
    );
    if (iStraight >= 0) {
      const ts = frames[iStraight].t;
      const win2 = frames.filter((f) => f.t >= ts - 1e-9 && f.t <= ts + tOff + 1e-9);
      const stillOn = win2.length > 0 && win2.every((f) => f.signal === side);
      if (stillOn) {
        out.push({
          ruleId: "R13",
          tStart: round2(ts),
          tEnd: round2(ts + tOff),
          penetration: 0,
          part: "转向灯",
          lineId: "R13.not_off",
          verdict: "deduct",
          points,
          worst: { t: round2(ts), pose: frames[iStraight] },
        });
      }
    }
  }

  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
