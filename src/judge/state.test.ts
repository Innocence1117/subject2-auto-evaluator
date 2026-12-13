/**
 * 相位状态机的回归。
 *
 * 它服务的三件事：R04 的完成时刻、R03 的白名单停稳点（按相位豁免）、R01 的相位掩码。
 * 所以这里最重要的不是"能吐序列"，而是：
 *   - 没完成的时候不许瞎编 DONE（RP-STD-01 只入位不出库）；
 *   - 倒一半又开出去要能退回 APPROACH（RP-NOTIN-01 就是这种），而不是卡在 REV_IN。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VEHICLE, judge } from "./engine.ts";
import { buildPhases, completionTime } from "./state.ts";
import type { Pose, TrackLike } from "./types.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;
const RP = load<TrackLike>("tracks/reverse_park.json");

function caseFrames(id: string): Pose[] {
  const traj = load<{ dt?: number; frames: Array<{ t?: number; x: number; y: number; theta: number; v?: number }> }>(
    `cases/${id}/trajectory.json`,
  );
  const dt = traj.dt ?? 1 / 20;
  return traj.frames.map((f, i) => ({ t: f.t ?? i * dt, x: f.x, y: f.y, theta: f.theta, v: f.v }));
}

/** 造一条"倒进库（后轴到 xInside）→ 停 dwell 秒 → 开回车道"的轨迹 */
function roundTrip(xInside: number, dwell = 2): Pose[] {
  const frames: Pose[] = [];
  const push = (t: number, x: number) => frames.push({ t: Math.round(t * 100) / 100, x, y: 0, theta: Math.PI });
  const steps = 20;
  for (let i = 0; i <= steps; i++) push(i * 0.2, -4.5 + (xInside + 4.5) * (i / steps));
  let t = steps * 0.2;
  for (let i = 1; i <= dwell * 5; i++) push(t + i * 0.2, xInside); // 停住
  t += dwell;
  for (let i = 1; i <= steps; i++) push(t + i * 0.2, xInside + (-4.5 - xInside) * (i / steps));
  return frames;
}

describe("相位机 · 倒库单库", () => {
  it("倒入库再开出 → APPROACH → REV_IN → IN_LIB → EXIT → DONE", () => {
    const pt = buildPhases(roundTrip(3.9), RP, { vehicle: VEHICLE });
    expect(pt.transitions.map((x) => x.to)).toEqual(["APPROACH", "REV_IN", "IN_LIB", "EXIT", "DONE"]);
    // 第一段的 from 必须是 null，其余首尾相接
    expect(pt.transitions[0].from).toBeNull();
    for (let i = 1; i < pt.transitions.length; i++) {
      expect(pt.transitions[i].from).toBe(pt.transitions[i - 1].to);
    }
  });

  it("只倒进库、不出库 → 停在 IN_LIB，不许编 DONE", () => {
    // 车道 → 倒进右库（y=0）后停住：没有出库动作，就不该有完成时刻
    const frames: Pose[] = [];
    for (let i = 0; i <= 40; i++) frames.push({ t: i * 0.2, x: -4.5 + 8.4 * (i / 40), y: 0, theta: Math.PI });
    const pt = buildPhases(frames, RP, { vehicle: VEHICLE });
    expect(pt.transitions.map((x) => x.to)).toEqual(["APPROACH", "REV_IN", "IN_LIB"]);
    expect(completionTime(pt, RP)).toBeNull();
  });

  it("RP-NOTIN-01 左库倒一半又开出去 → 退回 APPROACH（不卡在 REV_IN）", () => {
    const pt = buildPhases(caseFrames("RP-NOTIN-01"), RP, { vehicle: VEHICLE });
    const seq = pt.transitions.map((x) => x.to);
    expect(seq[0]).toBe("APPROACH");
    expect(seq).toContain("REV_IN");
    expect(seq[seq.length - 1]).toBe("APPROACH");
    // 右库是完整入位的；左库从未进入（没有 lib_L 的 IN_LIB）
    expect(pt.transitions.some((x) => x.to === "IN_LIB" && x.libId === "lib_R")).toBe(true);
    expect(pt.transitions.some((x) => x.to === "IN_LIB" && x.libId === "lib_L")).toBe(false);
  });

  it("逐帧相位与轨迹等长，且每帧都有相位", () => {
    const frames = caseFrames("RP-STD-01");
    const pt = buildPhases(frames, RP, { vehicle: VEHICLE });
    expect(pt.phases).toHaveLength(frames.length);
    expect(pt.phases.every((p) => typeof p === "string")).toBe(true);
  });

  it("完成时刻取 DONE 那一刻（不再用末帧）", () => {
    const frames = roundTrip(3.9);
    const pt = buildPhases(frames, RP, { vehicle: VEHICLE });
    const done = pt.transitions.find((x) => x.to === "DONE")!;
    expect(completionTime(pt, RP)).toBeCloseTo(done.t, 2);
    expect(done.t).toBeLessThan(frames[frames.length - 1].t); // 严格早于末帧
  });
});

describe("相位机 · 与 R04 的衔接", () => {
  it("RP-TIME-01 有完整出入库 → 完成时刻取最后一次出库，R04 照常判超时", () => {
    const frames = caseFrames("RP-TIME-01");
    const pt = buildPhases(frames, RP, { vehicle: VEHICLE });
    const done = pt.transitions.filter((x) => x.to === "DONE");
    expect(done.length).toBeGreaterThanOrEqual(2); // 两个库各出一次
    expect(completionTime(pt, RP)).toBeCloseTo(done[done.length - 1].t, 2);

    const r = judge(RP, frames);
    expect(r.verdict).toBe("fail");
    expect(r.violations.filter((v) => v.ruleId === "R04")).toHaveLength(1);
  });

  it("倒库三条用例的结论都没被相位改动带偏", () => {
    const expectations: Record<string, string[]> = {
      "RP-STD-01": [],
      "RP-BODY-01": ["R01"],
      "RP-TIME-01": ["R04"],
      "RP-NOTIN-01": ["R06"],
    };
    for (const [id, rules] of Object.entries(expectations)) {
      const r = judge(RP, caseFrames(id));
      expect(r.violations.map((v) => v.ruleId).sort(), id).toEqual(rules.sort());
    }
  });
});
