/**
 * R07 侧方出库转向灯（扣 10 分）的回归（2026-12-18）。
 *
 * 判据：tTurn = 出库（EXIT）后第一个 |delta|>5° 的帧；
 *       要求 [tTurn−3.0, tTurn] 整段 signal 都是 "left"。
 * 守住：
 *   - PP-STD-01 该过（窗口从 tExit−3.0 起 left）；
 *   - PP-SIG-01 未开灯 → not_on，扣 10；
 *   - 亮右灯 → wrong_side；
 *   - 只亮 1 秒（不足 3 秒）→ 也判；
 *   - 没有转向动作（delta 全 0）→ 不判；没有 EXIT → 不判。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VEHICLE, judge } from "./engine.ts";
import { buildPhases } from "./state.ts";
import type { Pose, TrackLike } from "./types.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;
const PP = load<TrackLike>("tracks/parallel_park.json");

interface RawFrame { t?: number; x: number; y: number; theta: number; v?: number; delta?: number; signal?: "left" | "right" | "none" }
function framesOf(id: string): Pose[] {
  const t = load<{ dt?: number; frames: RawFrame[] }>(`cases/${id}/trajectory.json`);
  const dt = t.dt ?? 0.05;
  return t.frames.map((f, i) => ({ t: f.t ?? i * dt, x: f.x, y: f.y, theta: f.theta, v: f.v, delta: f.delta, signal: f.signal }));
}

/** 把 STD 的 signal 改成别的（返回新数组） */
function withSignal(fr: Pose[], f: (x: Pose) => Pose["signal"]): Pose[] {
  return fr.map((p) => ({ ...p, signal: f(p) }));
}

describe("R07 侧方出库转向灯", () => {
  it("PP-STD-01：出库前 3 秒开左灯、出库打方向 → 不判", () => {
    const r = judge(PP, framesOf("PP-STD-01"));
    expect(r.violations.filter((v) => v.ruleId === "R07")).toHaveLength(0);
    expect(r.verdict).toBe("pass");
    expect(r.score).toBe(100);
  });

  it("PP-SIG-01：全程没开灯 → R07 not_on，扣 10 分，90 分", () => {
    const r = judge(PP, framesOf("PP-SIG-01"));
    const r07 = r.violations.filter((v) => v.ruleId === "R07");
    expect(r07).toHaveLength(1);
    expect(r07[0].lineId).toBe("R07.not_on");
    expect(r07[0].points).toBe(10);
    expect(r07[0].verdict).toBe("deduct");
    expect(r07[0].tStart).toBe(11.65);
    expect(r.score).toBe(90);
    expect(r.verdict).toBe("pass");
  });

  it("亮的是右灯 → wrong_side（不是 not_on）", () => {
    const fr = withSignal(framesOf("PP-STD-01"), (p) => (p.signal === "left" ? "right" : p.signal));
    const r = judge(PP, fr);
    const r07 = r.violations.filter((v) => v.ruleId === "R07");
    expect(r07).toHaveLength(1);
    expect(r07[0].lineId).toBe("R07.wrong_side");
  });

  it("只亮最后 1 秒（不足 3 秒）→ 仍判（窗口要全程 left）", () => {
    // STD 的 tTurn=11.65；窗口 [8.65,11.65]。只让 [10.6,11.65] 亮 → 不满足。
    const base = framesOf("PP-STD-01");
    const fr = withSignal(base, (p) => (p.t >= 10.6 && p.t <= 11.65 ? "left" : "none"));
    const r = judge(PP, fr);
    expect(r.violations.some((v) => v.ruleId === "R07" && v.lineId === "R07.not_on")).toBe(true);
  });

  it("没有转向动作（delta 全 0）→ 不判", () => {
    const fr = framesOf("PP-STD-01").map((p) => ({ ...p, delta: 0 }));
    expect(judge(PP, fr).violations.filter((v) => v.ruleId === "R07")).toHaveLength(0);
  });

  it("没有出库动作（轨迹停在 IN_SPOT）→ 不判", () => {
    const fr = framesOf("PP-STD-01");
    const pt = buildPhases(fr, PP, { vehicle: VEHICLE });
    const iExit = pt.transitions.find((x) => x.to === "EXIT")!.t;
    const part = fr.filter((p) => p.t < iExit);
    const r = judge(PP, part);
    expect(r.violations.filter((v) => v.ruleId === "R07")).toHaveLength(0);
  });

  it("rules.R07 disabled → 不判", () => {
    const off: TrackLike = { ...PP, rules: { ...PP.rules, R07: { enabled: false } } };
    expect(judge(off, framesOf("PP-SIG-01")).violations.filter((v) => v.ruleId === "R07")).toHaveLength(0);
  });
});
