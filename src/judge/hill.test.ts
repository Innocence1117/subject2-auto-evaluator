/**
 * 坡道 R09–R12 的回归（2026-12-25）—— 6 条 HS 用例 + 边界。
 *
 * R09 前保险杠未定于桩杆线：|d|>50cm 不合格 / >5cm 扣10 / ≤5cm 满分
 * R10 停车后右侧距边缘线：>50cm 不合格 / >30cm 扣10
 * R11 起步后溜：>30cm 不合格 / ≤30cm 扣10
 * R12 起步超 30s：t0+30 时沿坡位移仍 <0.5m 不合格
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { judge } from "./engine.ts";
import { findHillStop } from "./rules/hill.ts";
import type { Pose, TrackLike } from "./types.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;
const HS = load<TrackLike>("tracks/hill_start.json");

interface RawFrame { t?: number; x: number; y: number; theta: number; v?: number }
function framesOf(id: string): Pose[] {
  const t = load<{ dt?: number; frames: RawFrame[] }>(`cases/${id}/trajectory.json`);
  const dt = t.dt ?? 0.05;
  return t.frames.map((f, i) => ({ t: f.t ?? i * dt, x: f.x, y: f.y, theta: f.theta, v: f.v }));
}

describe("坡道 6 条用例（HS-*）", () => {
  it("HS-STD-01：标准通过 100（d=0、右 25cm、停稳 1.45s、准时起步）", () => {
    const r = judge(HS, framesOf("HS-STD-01"));
    expect(r.violations).toHaveLength(0);
    expect(r.verdict).toBe("pass");
    expect(r.score).toBe(100);
  });

  it("HS-FIX-01：前保险杠越过桩杆线 60cm → R09 不合格，只此一条", () => {
    const r = judge(HS, framesOf("HS-FIX-01"));
    expect(r.verdict).toBe("fail");
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0].ruleId).toBe("R09");
    expect(r.violations[0].verdict).toBe("fail");
    expect(r.violations[0].penetration).toBeCloseTo(0.6, 3);
    expect(r.violations[0].lineId).toBe("hill_stop_pole_line");
    expect(r.violations[0].part).toBe("前保险杠");
  });

  it("HS-SIDE-01：右侧距 40cm → R10 扣 10 分，90 分", () => {
    const r = judge(HS, framesOf("HS-SIDE-01"));
    expect(r.verdict).toBe("pass");
    expect(r.score).toBe(90);
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0].ruleId).toBe("R10");
    expect(r.violations[0].points).toBe(10);
    expect(r.violations[0].verdict).toBe("deduct");
    expect(r.violations[0].lineId).toBe("hill_edge_right");
    expect(r.violations[0].penetration).toBeCloseTo(0.4, 3);
  });

  it("HS-ROLL-01：后溜 45cm → R11 不合格；penetration = 0.45", () => {
    const r = judge(HS, framesOf("HS-ROLL-01"));
    expect(r.verdict).toBe("fail");
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0].ruleId).toBe("R11");
    expect(r.violations[0].penetration).toBeCloseTo(0.45, 2);
  });

  it("HS-TIME-01：停稳 35s 未起步 → R12（t=47.1）；不误报 R03", () => {
    const r = judge(HS, framesOf("HS-TIME-01"));
    expect(r.verdict).toBe("fail");
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0].ruleId).toBe("R12");
    expect(r.violations[0].tStart).toBe(47.1);
    expect(r.violations.some((v) => v.ruleId === "R03")).toBe(false);
  });

  it("HS-STOP-01：行进中停 2.5s → 只报 R03（5 分），定点停稳不判", () => {
    const r = judge(HS, framesOf("HS-STOP-01"));
    expect(r.verdict).toBe("pass");
    expect(r.score).toBe(95);
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0].ruleId).toBe("R03");
    expect(r.violations[0].tStart).toBe(9.2);
    expect(r.violations[0].points).toBe(5);
  });
});

describe("R09–R12 边界", () => {
  it("R09：|d| 在 0.05—0.50 → 扣 10 而不是不合格（把 STD 整体 +0.2m）", () => {
    const fr = framesOf("HS-STD-01").map((p) => ({ ...p, x: p.x + 0.2 }));
    const r = judge(HS, fr);
    expect(r.violations.map((v) => v.ruleId)).toEqual(["R09"]);
    expect(r.violations[0].verdict).toBe("deduct");
    expect(r.violations[0].points).toBe(10);
    expect(r.score).toBe(90);
    expect(r.verdict).toBe("pass");
  });

  it("没有停稳（全程在开）→ R09–R12 都不判", () => {
    const fr: Pose[] = [];
    for (let i = 0; i < 60; i++) fr.push({ t: i * 0.05, x: 2 + 1.2 * i * 0.05, y: 0, theta: 0, v: 1.2 });
    const r = judge(HS, fr);
    expect(r.violations.filter((v) => ["R09", "R10", "R11", "R12"].includes(v.ruleId))).toHaveLength(0);
  });

  it("findHillStop 取最后一段停稳（HS-STOP-01 有 2.5s 中途停 + 1.45s 定点停 → 取后者）", () => {
    const s = findHillStop(framesOf("HS-STOP-01"))!;
    expect(s.t0).toBe(19.55); // 17.1 + 中途停 2.5s = 19.55（定点停稳）
    expect(s.t1 - s.t0).toBeGreaterThan(1.39);
  });

  it("R09 disabled → 不判（HS-FIX 的轨迹也不报）", () => {
    const off: TrackLike = { ...HS, rules: { ...HS.rules, R09: { enabled: false } } };
    const r = judge(off, framesOf("HS-FIX-01"));
    expect(r.violations.filter((v) => v.ruleId === "R09")).toHaveLength(0);
  });
});
