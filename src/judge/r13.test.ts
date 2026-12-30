/**
 * R13 直角转弯转向灯 —— 扣 10 分（两条独立：not_on/wrong_side 与 not_off）。
 *
 * 2026-12-30：按王梓钰 12-23 预审实现：
 *   δ = 前轮转角（frontWheelDeg，不是方向盘角）；tTurn 还要 v>0.2
 *   「已出弯」= 四角全出 right_angle_zone；side 从 corner.direction 读
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { judge } from "./engine.ts";
import { judgeR13 } from "./rules/r13.ts";
import { VEHICLE } from "./engine.ts";
import type { Pose, TrackLike } from "./types.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;
const RA = load<TrackLike>("tracks/right_angle.json");

interface RawFrame { t?: number; x: number; y: number; theta: number; v?: number; signal?: "left" | "right" | "none"; frontWheelDeg?: number }
function stdFrames(): Pose[] {
  const tr = load<{ frames: RawFrame[] }>("cases/RA-STD-01/trajectory.json");
  return tr.frames as Pose[];
}
const withSignal = (fr: Pose[], fn: (f: Pose, i: number) => Pose["signal"]): Pose[] =>
  fr.map((f, i) => ({ ...f, signal: fn(f, i) }));

describe("R13 直角转弯转向灯", () => {
  it("RA-STD-01（合格司机：转前 3s 开左灯、转完关）→ 不判 R13，仍 100 分", () => {
    const r = judge(RA, stdFrames());
    expect(r.violations.filter((v) => v.ruleId === "R13")).toHaveLength(0);
    expect(r.verdict).toBe("pass");
    expect(r.score).toBe(100);
  });

  it("未开灯 → R13 not_on，扣 10，90 分，tStart = tTurn = 4.2", () => {
    const r = judge(RA, withSignal(stdFrames(), () => "none"));
    const x = r.violations.filter((v) => v.ruleId === "R13");
    expect(x).toHaveLength(1);
    expect(x[0].lineId).toBe("R13.not_on");
    expect(x[0].points).toBe(10);
    expect(x[0].verdict).toBe("deduct");
    expect(x[0].tStart).toBe(4.2);
    expect(r.score).toBe(90);
    expect(r.verdict).toBe("pass");
  });

  it("亮右灯 → wrong_side（不是 not_on）", () => {
    const r = judge(RA, withSignal(stdFrames(), (f) => (f.signal === "left" ? "right" : f.signal)));
    const x = r.violations.filter((v) => v.ruleId === "R13");
    expect(x).toHaveLength(1);
    expect(x[0].lineId).toBe("R13.wrong_side");
  });

  it("转完一直不关灯 → R13 not_off，tStart = tStraight = 11.0", () => {
    const fr = stdFrames().map((f) => ({ ...f, signal: (f.signal === "left" ? "left" : "none") as any }));
    // 把 tTurn 之后（含出弯后）的灯一直保持 left
    const turn = 4.2;
    for (const f of fr) if (f.t >= turn) f.signal = "left";
    const r = judge(RA, fr);
    const x = r.violations.filter((v) => v.ruleId === "R13");
    expect(x).toHaveLength(1);
    expect(x[0].lineId).toBe("R13.not_off");
    expect(x[0].tStart).toBe(11.0);
    expect(x[0].points).toBe(10);
  });

  it("两条独立：前段没开灯 + 转完不关灯 → 两条 R13 同时在（不能按 ruleId 去重）", () => {
    const fr = stdFrames().map((f) => ({ ...f, signal: (f.t >= 8.0 ? "left" : "none") as any }));
    const r = judge(RA, fr);
    const x = r.violations.filter((v) => v.ruleId === "R13");
    expect(x.map((v) => v.lineId).sort()).toEqual(["R13.not_off", "R13.not_on"]);
    expect(r.score).toBe(80); // 100 − 10 − 10 = 80，仍 ≥80 合格
  });

  it("v ≤ 0.2 时打方向不算 tTurn（防静止打方向误触发）", () => {
    const fr = stdFrames().map((f) => ({ ...f, v: 0.1 }));
    expect(judgeR13(fr, RA, VEHICLE)).toHaveLength(0);
  });

  it("没有 frontWheelDeg 的旧轨迹 → 不判（不把「没数据」当「没开灯」）", () => {
    const fr = stdFrames().map(({ frontWheelDeg, ...rest }) => rest as Pose);
    expect(judgeR13(fr, RA, VEHICLE)).toHaveLength(0);
  });

  it("R13 disabled → 不判", () => {
    const off: TrackLike = { ...RA, rules: { ...RA.rules, R13: { enabled: false } } };
    expect(judge(off, withSignal(stdFrames(), () => "none")).violations.filter((v) => v.ruleId === "R13")).toHaveLength(0);
  });

  it("side 不写死：corner.direction=right 时，左灯会被判 wrong_side", () => {
    const right: TrackLike = { ...RA, corner: { ...(RA as any).corner, direction: "right" } } as any;
    const x = judgeR13(stdFrames(), right, VEHICLE).filter((v) => v.ruleId === "R13");
    expect(x).toHaveLength(1);
    expect(x[0].lineId).toBe("R13.wrong_side");
  });

  it("没完全出弯前不判 not_off：截到 t<11.0（未出弯）并保持 left → 不报 not_off", () => {
    const fr = stdFrames().filter((f) => f.t < 11.0).map((f) => ({ ...f, signal: (f.t >= 4.2 ? "left" : "none") as any }));
    const x = judgeR13(fr, RA, VEHICLE).filter((v) => v.ruleId === "R13");
    expect(x.some((v) => v.lineId === "R13.not_off")).toBe(false);
  });
});
