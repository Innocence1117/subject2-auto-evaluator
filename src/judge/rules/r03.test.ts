/**
 * R03 中途停车的回归。
 *
 * 这条是**扣分**规则（不是不合格）：每次 5 分、可累计、跌破 80 才判不合格。
 * 最容易写错的三处，测试各守一条：
 *  1. 白名单是"每个位置只许一次"——入位后停了又停，第二次起要判；
 *  2. 轨迹里 `v` 缺失时要能用位移反推（否则整类输入漏判）；
 *  3. 阈值边界：1.9 s 不判、2.1 s 判。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VEHICLE, judge } from "../engine.ts";
import { buildPhases } from "../state.ts";
import { findStops, judgeR03 } from "./r03.ts";
import type { Pose, TrackLike } from "../types.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;
const RP = load<TrackLike>("tracks/reverse_park.json");

function caseFrames(id: string): Pose[] {
  const traj = load<{ dt?: number; frames: Array<{ t?: number; x: number; y: number; theta: number; v?: number }> }>(
    `cases/${id}/trajectory.json`,
  );
  const dt = traj.dt ?? 1 / 20;
  return traj.frames.map((f, i) => ({ t: f.t ?? i * dt, x: f.x, y: f.y, theta: f.theta, v: f.v }));
}

/** 造一条"倒入库（后轴到 3.9）→ 停 dwell 秒 → 开出"的轨迹；reverse=false 时去掉 v 字段 */
function roundTrip(dwell: number, withV = true): Pose[] {
  const frames: Pose[] = [];
  const push = (t: number, x: number, v: number) => {
    const f: Pose = { t: Math.round(t * 100) / 100, x, y: 0, theta: Math.PI };
    if (withV) f.v = v;
    frames.push(f);
  };
  const n = 20;
  for (let i = 0; i <= n; i++) push(i * 0.2, -4.5 + 8.4 * (i / n), -1.4);
  const tIn = n * 0.2;
  for (let i = 1; i <= Math.round(dwell / 0.2); i++) push(tIn + i * 0.2, 3.9, 0);
  const tOut = tIn + dwell;
  for (let i = 1; i <= n; i++) push(tOut + i * 0.2, 3.9 - 8.4 * (i / n), 1.4);
  return frames;
}


/** 造一条"倒进右库的途中（后轴 x=-0.5，还没完全入位）停 pause 秒"的轨迹 —— 不享白名单 */
function entryPause(pause: number, withV = true): Pose[] {
  const frames: Pose[] = [];
  const push = (t: number, x: number, v: number) => {
    const f: Pose = { t: Math.round(t * 100) / 100, x, y: 0, theta: Math.PI };
    if (withV) f.v = v;
    frames.push(f);
  };
  const n1 = 12; // -4.5 → -0.5
  for (let i = 0; i <= n1; i++) push(i * 0.2, -4.5 + 4.0 * (i / n1), -1.4);
  const t1 = n1 * 0.2;
  const m = Math.round(pause / 0.2);
  for (let i = 1; i <= m; i++) push(t1 + i * 0.2, -0.5, 0);
  const t2 = t1 + m * 0.2;
  const n2 = 6; // -0.5 → 3.9
  for (let i = 1; i <= n2; i++) push(t2 + i * 0.2, -0.5 + 4.4 * (i / n2), -1.4);
  const n3 = 20; // 出库
  for (let i = 1; i <= n3; i++) push(t2 + n2 * 0.2 + i * 0.2, 3.9 - 8.4 * (i / n3), 1.4);
  return frames;
}

describe("R03 中途停车（扣分）", () => {
  it("RP-STOP-01：入库途中停 2.5 s → 扣 5 分，95 分，仍判合格", () => {
    const r = judge(RP, caseFrames("RP-STOP-01"));
    expect(r.verdict).toBe("pass");
    expect(r.score).toBe(95);
    const r03 = r.violations.filter((v) => v.ruleId === "R03");
    expect(r03).toHaveLength(1);
    expect(r03[0].points).toBe(5);
    expect(r03[0].verdict).toBe("deduct");
  });

  it("RP-TIME-01 的 187 s 停在库里、属「入位后停稳」→ 不判 R03（但 R04 照判）", () => {
    const r = judge(RP, caseFrames("RP-TIME-01"));
    expect(r.violations.filter((v) => v.ruleId === "R03")).toHaveLength(0);
    expect(r.violations.filter((v) => v.ruleId === "R04")).toHaveLength(1);
  });

  it("入位后停稳只豁免一次：停两次 → 第二次判", () => {
    // 入位后停 2.5 s（豁免），出库到车道再停 2.5 s（不是入位、也不在换向点）→ 判一次
    const frames = roundTrip(2.5);
    const t = frames[frames.length - 1].t;
    for (let i = 1; i <= 13; i++) frames.push({ t: Math.round((t + i * 0.2) * 100) / 100, x: -4.5, y: 0, theta: Math.PI, v: 0 });
    const pt = buildPhases(frames, RP, { vehicle: VEHICLE });
    expect(judgeR03(frames, RP, pt)).toHaveLength(1);
  });

  it("轨迹里没有 v 字段时，用位移反推也要能判出来", () => {
    const frames = entryPause(2.5, false);
    const pt = buildPhases(frames, RP, { vehicle: VEHICLE });
    expect(judgeR03(frames, RP, pt)).toHaveLength(1);
  });

  it("阈值：入库途中停 1.9 s 不判，2.1 s 判", () => {
    const short = entryPause(1.9);
    const long = entryPause(2.1);
    expect(judgeR03(short, RP, buildPhases(short, RP, { vehicle: VEHICLE }))).toHaveLength(0);
    expect(judgeR03(long, RP, buildPhases(long, RP, { vehicle: VEHICLE }))).toHaveLength(1);
  });

  it("findStops 把窗口原样报出来（报告里要能看出停了多久）", () => {
    const frames = roundTrip(2.6);
    const stops = findStops(frames, 0.1, 2.0, () => "REV_IN");
    expect(stops).toHaveLength(1);
    expect(stops[0].duration).toBeGreaterThanOrEqual(2.0);
  });

  it("enabled=false → 不判", () => {
    const off: TrackLike = { ...RP, rules: { ...RP.rules, R03: { enabled: false } } };
    const frames = caseFrames("RP-STOP-01");
    const pt = buildPhases(frames, off, { vehicle: VEHICLE });
    expect(judgeR03(frames, off, pt)).toHaveLength(0);
  });
});
