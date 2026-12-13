/**
 * 相位状态机骨架（先按单库）。
 *
 * 为什么要有它：规则表 §1 定了「任何持续型规则必须带 `phases` 掩码」，§3.R01 坑③
 * 又说「侧方出库阶段车身必然越过库位前端线，需按相位关闭」。相位就是这套东西的地基。
 * 具体判据写在 `docs/phases.md`，这里只负责把它算出来。
 *
 * 迁移（倒库单库）：
 *
 *     APPROACH ──倒车──▶ REV_IN ──四角入位──▶ IN_LIB ──前进──▶ EXIT ──四角出位──▶ DONE
 *        ▲                 │
 *        └──未入位就前进────┘  （唯一的回退：倒一半又开出来）
 *
 * 侧方的同名相位 `IN_LIB` 叫 `IN_SPOT`（见 phases.md §2），按项目的 `project` 决定。
 *
 * 三条实现纪律：
 *  1. **入位/出位不写第二套**：复用 R06 的 `polygonSignedDistance` + `bodyCorners`，
 *     否则 R06 和相位会对同一条轨迹给出不同结论。
 *  2. **前进/倒车只看位姿**：用相邻帧位移与车头方向的点积符号，不依赖轨迹里可选的 `v`。
 *  3. **可复现**：无随机、无墙钟（不变量 I1）。
 */
import { bodyCentroid, bodyCorners, pointInPolygon, polygonSignedDistance } from "./geometry.ts";
import type { Pose, Region, TrackLike, VehicleSpec } from "./types.ts";

/** 倒库用 IN_LIB，侧方用 IN_SPOT；其余相位两项目共用 */
export type Phase = "APPROACH" | "REV_IN" | "IN_LIB" | "IN_SPOT" | "EXIT" | "DONE";

export interface Transition {
  from: Phase | null;
  to: Phase;
  t: number;
  pose: Pose;
  /** 为什么迁（写进报告与排错用，别只留个枚举） */
  reason: string;
  /** 迁到 IN_* / EXIT / DONE 时，是哪个库位（R05 判顺序要用；不是库位相位则为空） */
  libId?: string;
}

export interface PhaseTrack {
  transitions: Transition[];
  /** 与 frames 等长的逐帧相位，规则里按帧取掩码用 */
  phases: Phase[];
}

export interface StateOptions {
  tol?: number;
  vehicle: VehicleSpec;
  /** 库位区域；缺省从 track.regions 里取 tags 含 library 的 */
  libraries?: Region[];
}

/** 入位判据：四角到库位内沿的最小有向距离都 ≥ tol（与 R06 同一套） */
function fullyInside(pose: Pose, lib: Region, v: VehicleSpec, tol: number): boolean {
  return bodyCorners(pose, v).every((c) => polygonSignedDistance(c, lib.polygon) >= tol);
}

/** 出位判据：四角全在库位外（任一角在内即仍算在内） */
function fullyOutside(pose: Pose, lib: Region, v: VehicleSpec): boolean {
  return bodyCorners(pose, v).every((c) => polygonSignedDistance(c, lib.polygon) < 0);
}

/** 前进 = 位移与车头方向同向；恰好为零（停住）不算换向 */
function direction(a: Pose, b: Pose): "forward" | "backward" | "still" {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.hypot(dx, dy) < 1e-6) return "still";
  // 用**当前帧**的朝向：车头方向在段与段之间可能瞬时变化（原地摆正那一刻），
  // 拿上一帧的朝向做点积会在换向点附近抖成 0，把"横移"误判成"倒车"。
  const dot = dx * Math.cos(b.theta) + dy * Math.sin(b.theta);
  if (Math.abs(dot) < 1e-6) return "still";
  return dot > 0 ? "forward" : "backward";
}

export function buildPhases(
  frames: Pose[],
  track: TrackLike,
  opts: StateOptions,
): PhaseTrack {
  const tol = opts.tol ?? 0.02;
  const v = opts.vehicle;
  const libs = opts.libraries ?? (track.regions ?? []).filter((r) => r.tags?.includes("library"));
  const inSlotName: Phase = track.project === "parallel_park" ? "IN_SPOT" : "IN_LIB";

  const transitions: Transition[] = [];
  const phases: Phase[] = [];

  // 触发区：车身质心进区才算项目开始（与 R04 同一判据）
  const zone = (track.regions ?? []).find((r) => r.tags?.includes("zone"));

  let cur: Phase | null = null;
  /** 当前正在"哪个库"里 / 刚进过哪个库 —— 单库时只有一个，多库时按最近入位的那个 */
  let lib: Region | null = null;

  const go = (to: Phase, t: number, pose: Pose, reason: string, libId?: string) => {
    if (cur === to) return;
    transitions.push({ from: cur, to, t: round2(t), pose, reason, libId });
    cur = to;
  };

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const prev = i > 0 ? frames[i - 1] : null;
    const dir = prev ? direction(prev, f) : "still";

    // 还没开始：质心进触发区才算 APPROACH
    if (cur === null) {
      const started = zone ? pointInPolygon(bodyCentroid(f, v), zone.polygon) : true;
      if (started) go("APPROACH", f.t, f, "车身质心进入触发区");
      phases.push(cur ?? "APPROACH");
      continue;
    }

    const insideLib = lib ? fullyInside(f, lib, v, tol) : false;
    const anyLib =
      lib ??
      libs.find((l) => fullyInside(f, l, v, tol)) ??
      null;
    if (anyLib && anyLib !== lib) lib = anyLib;

    switch (cur) {
      case "APPROACH":
        if (dir === "backward") go("REV_IN", f.t, f, "开始倒车");
        break;
      case "REV_IN":
        if (anyLib && fullyInside(f, anyLib, v, tol)) {
          lib = anyLib;
          go(inSlotName, f.t, f, `车身四角进入 ${anyLib.id}`, anyLib.id);
        } else if (dir === "forward") {
          // 唯一的回退：倒一半又开出去（RP-NOTIN-01 就是这种）
          go("APPROACH", f.t, f, "未入位即前进，退回车道");
        }
        break;
      case "IN_LIB":
      case "IN_SPOT":
        if (lib && dir === "forward") go("EXIT", f.t, f, "入库完成后起步出库", lib.id);
        break;
      case "EXIT":
        if (lib && fullyOutside(f, lib, v)) go("DONE", f.t, f, `车身完全离开 ${lib.id}`, lib.id);
        break;
      case "DONE":
        // 两库场地：出库之后还要再倒进另一个库（右→左）。这里允许重新开始。
        // 必须把 lib 清空，否则 REV_IN 里 `lib ?? find(...)` 会一直认着上一个库。
        if (dir === "backward") {
          lib = null;
          go("REV_IN", f.t, f, "出库后再次倒车入库");
        }
        break;
    }
    phases.push(cur);
  }

  return { transitions, phases };
}

/**
 * 项目完成时刻（供 R04 的 `completeAt` 用）。拿不到就给 null，让调用方回退末帧。
 *
 * 依据规则表 §4「完成条件」：
 *  - 倒库：左库入位后出库（单库降级 = 入位后出库）→ 取 DONE 的时刻
 *  - 侧方：车身完全在车位内 + 停稳 1 s → 取进 IN_SPOT 的时刻 + 1 s
 */
export function completionTime(pt: PhaseTrack, track: TrackLike): number | null {
  if (track.project === "parallel_park") {
    const t = pt.transitions.find((x) => x.to === "IN_SPOT")?.t;
    return t === undefined ? null : round2(t + 1.0);
  }
  // 倒库：取**最后一次出库**。单库时这就是 DONE；两库时是左库那次出库之后的 DONE
  const done = pt.transitions.filter((x) => x.to === "DONE");
  return done.length ? done[done.length - 1].t : null;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
