/**
 * R04 项目超时 —— 不合格。
 *
 * 判据（规则表 §3.R04 / §4）：
 *  - 计时起点 `t0`：车身**质心**首次落在 `regions[]` 里 tags 含 `zone` 的
 *    多边形内的那一帧。用区域多边形，不用坐标阈值（车斜着进场时阈值判不准）。
 *  - 计时终点 `t1`：完成条件满足的时刻。`state.ts` 没做完之前用**末帧**近似，
 *    有一个洞在那里而不是假装算过 —— 出库之后还在动的车会被算成"还在项目内"。
 *  - 判定：`t1 − t0 > limit` 才挂。**严格大于**，正好 210.000s 不判。
 *
 * 210/90s 是"项目内"时长，不含排队：车在区外待多久都不计时。所以不能拿
 * "末帧时刻 − 首帧时刻" 当耗时，那样排队也计入，真实录制的轨迹会集体误判。
 *
 * 关键点（规则表 §3.R04 的"边界与坑"）：
 *  - 触发区是区域多边形 → 必须是 `pointInPolygon`，不是 bbox 比较；
 *  - 全程没进过区（例如只录了候考段）→ 不判，返回空，不要用首帧凑一个 t0；
 *  - 项目不配 `limit`（坡道 / 曲线 / 直角）→ 不判，返回空。
 */

import { bodyCentroid, pointInPolygon } from "../geometry.ts";
import type { Pose, Region, TrackLike, VehicleSpec, Violation } from "../types.ts";

/** 各项目的允许时间，s。来源：规则表 §6 `rules.json` 的 `R04.limit` */
export const TIME_LIMIT: Record<string, number> = {
  reverse_park: 210,
  parallel_park: 90,
};

export interface R04Config {
  /** 缺省视为开；显式 false 才关 */
  enabled?: boolean;
  /** 覆盖 `TIME_LIMIT`；源数据里一般不写，留给调试与换车型 */
  limit?: number;
}

export interface R04Options {
  /**
   * 完成条件的时刻。缺省 = 末帧（`state.ts` 完成后由引擎传入真实完成时刻）。
   * 返回 null 表示"判定不出完成条件"，此时退回末帧。
   */
  completeAt?: (frames: Pose[]) => number | null;
  /** 覆盖 `TIME_LIMIT`（测试与换车型用） */
  limit?: number;
}

/** 取项目的触发区：tags 含 "zone" 的那一个。多个时取第一个（并在报告里可见 id）。 */
export function pickZone(regions: Region[]): Region | undefined {
  return regions.find((r) => r.tags?.includes("zone"));
}

export function judgeR04(
  frames: Pose[],
  track: TrackLike,
  v: VehicleSpec,
  opts: R04Options = {},
): Violation[] {
  const cfg = (track.rules?.R04 ?? {}) as R04Config;
  if (cfg.enabled === false) return [];

  const limit = opts.limit ?? (typeof cfg.limit === "number" ? cfg.limit : TIME_LIMIT[track.project]);
  if (limit === undefined) return []; // 该项目本身不判超时

  const zone = pickZone(track.regions ?? []);
  if (!zone) return []; // 没有触发区就不计时，别拿首帧凑

  // t0 = 质心首次进区的那一帧
  const t0 = frames.find((f) => pointInPolygon(bodyCentroid(f, v), zone.polygon))?.t;
  if (t0 === undefined) return []; // 全程没进区，不属于"项目内"

  const t1 = opts.completeAt?.(frames) ?? frames[frames.length - 1].t;
  if (t1 <= t0) return []; // 轨迹退化（时间倒退或单帧），不判

  const duration = t1 - t0;
  if (!(duration > limit)) return []; // 严格大于：正好等于限值不判

  const endPose = frames[frames.length - 1];
  return [
    {
      ruleId: "R04",
      tStart: round2(t0),
      tEnd: round2(t1),
      penetration: 0, // 纯时序规则，无几何深度
      part: "body",
      lineId: zone.id,
      timing: {
        duration: round2(duration),
        limit,
        overrun: round2(duration - limit),
      },
      worst: { t: round2(t1), pose: endPose },
    },
  ];
}

const round2 = (x: number) => Math.round(x * 100) / 100;
