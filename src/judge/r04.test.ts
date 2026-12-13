/**
 * R04 项目超时的用例回归。
 *
 * 三层：
 *   1. 真实用例 RP-TIME-01（该挂的必须挂，且 tStart 必须是「首次进区」时刻）
 *   2. 真实用例 RP-STD-01（4 s 的合格轨迹，必须**不**被判超时 —— 假阳性守卫）
 *   3. 合成轨迹（合成比造 JSON 快）：排队不计时、210 s 边界、开关、缺区域、缺限值
 *
 * 第 3 层里「排队 600 s + 项目 200 s 必须通过」是最重要的一条：
 * 真实录制的轨迹前面一定有候考/驶入段，如果实现拿「末帧 − 首帧」当耗时，
 * 全部真实轨迹都会被判超时，而 RP-TIME-01 本身抓不到这个错（它头尾都在区内）。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { judge, VEHICLE } from "./engine.ts";
import { judgeR04 } from "./rules/r04.ts";
import type { Pose, TrackLike } from "./types.ts";

interface TrajectoryFile {
  caseId: string;
  project: string;
  dt?: number;
  frames: Array<{ t?: number; x: number; y: number; theta: number; v?: number }>;
}

function load<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf-8")) as T;
}

function toFrames(traj: TrajectoryFile): Pose[] {
  return traj.frames.map((f, i) => ({
    t: f.t ?? i * (traj.dt ?? 1 / 20),
    x: f.x,
    y: f.y,
    theta: f.theta,
    v: f.v,
  }));
}

const RP = load<TrackLike>("tracks/reverse_park.json");

// ---- 合成轨迹：先站着（区外），再站着（区内），全程不动 ----
const OUT_X = -9.0; // 质心 −10.24，在触发区（x ≥ −6.71）外
const IN_X = -4.5; // 质心 −5.74，在触发区内
const DT = 0.25; // 二进制精确，边界用例不会被浮点误差搅坏

function makeTraj(outsideSec: number, insideSec: number): Pose[] {
  const nOut = Math.round(outsideSec / DT);
  const nIn = Math.round(insideSec / DT);
  const frames: Pose[] = [];
  for (let i = 0; i <= nOut + nIn; i++) {
    frames.push({
      t: Math.round(i * DT * 10000) / 10000,
      x: i < nOut ? OUT_X : IN_X,
      y: 0,
      theta: Math.PI,
    });
  }
  return frames;
}

describe("R04 项目超时 · 真实用例", () => {
  it("RP-TIME-01：不合格，且只由 R04 触发", () => {
    const traj = load<TrajectoryFile>("cases/RP-TIME-01/trajectory.json");
    const result = judge(RP, toFrames(traj));

    expect(result.verdict).toBe("fail");
    expect(result.violations.map((v) => v.ruleId)).toEqual(["R04"]);
    expect(result.failReason).toContain("R04");
    expect(result.failReason).toContain("214.9s"); // 5 Hz 量化后是 214.95
  });

  it("RP-TIME-01：起止时刻与超时量都对得上（tStart 是首次进区，不是首帧）", () => {
    const traj = load<TrajectoryFile>("cases/RP-TIME-01/trajectory.json");
    const v = judge(RP, toFrames(traj)).violations[0];

    expect(v.tStart).toBeCloseTo(0.05, 1); // 两库轨迹从车道起步，首帧即在触发区内
    expect(v.tEnd).toBeCloseTo(215.0, 1);
    expect(v.lineId).toBe("reverse_park_zone");
    expect(v.part).toBe("body");
    expect(v.penetration).toBe(0); // 时序规则没有几何深度

    expect(v.timing).toBeDefined();
    // 5 Hz 一格 0.2 s：耗时量到 214.95，跟 215 的差就是采样粒度，容差别卡在边界上
    expect(Math.abs(v.timing!.duration - 215.0)).toBeLessThanOrEqual(0.1);
    expect(v.timing!.limit).toBe(210);
    expect(Math.abs(v.timing!.overrun - 5.0)).toBeLessThanOrEqual(0.1);
  });

  it("RP-TIME-01：采样率确实是 5Hz（这条用例的一半意义在这里）", () => {
    const traj = load<TrajectoryFile>("cases/RP-TIME-01/trajectory.json");
    expect(traj.dt).toBeCloseTo(0.2, 6);
    const frames = toFrames(traj);
    expect(frames).toHaveLength(1089);
    // 同样的 217 s 在 20 Hz 下要 4300 帧以上；5 Hz 这份 JSON 小一个量级
    expect(frames.length).toBeLessThan(1200);
  });

  it("RP-STD-01：30 秒的两库标准轨迹不许被判超时（假阳性守卫）", () => {
    const traj = load<TrajectoryFile>("cases/RP-STD-01/trajectory.json");
    const result = judge(RP, toFrames(traj));

    expect(result.verdict).toBe("pass");
    expect(result.violations.filter((v) => v.ruleId === "R04")).toHaveLength(0);
  });
});

describe("R04 项目超时 · 计时口径", () => {
  it("排队 600s + 项目内 200s → 通过（210/90s 是项目内时长，不含排队）", () => {
    const result = judgeR04(makeTraj(600, 200), RP, VEHICLE);
    expect(result).toHaveLength(0);
  });

  it("排队 100s + 项目内 300s → 挂，耗时记 300s（排队不计入）", () => {
    const [v] = judgeR04(makeTraj(100, 300), RP, VEHICLE);
    expect(v).toBeDefined();
    expect(v.tStart).toBeCloseTo(100, 2); // 首次进区时刻
    expect(v.timing!.duration).toBeCloseTo(300, 2); // 不是 400
    expect(v.timing!.overrun).toBeCloseTo(90, 2);
  });

  it("正好 210s → 不判（严格大于，等号不挂）", () => {
    expect(judgeR04(makeTraj(0, 210), RP, VEHICLE)).toHaveLength(0);
  });

  it("210.25s → 判（超 0.25s 也算超）", () => {
    const [v] = judgeR04(makeTraj(0, 210.25), RP, VEHICLE);
    expect(v.timing!.overrun).toBeCloseTo(0.25, 2);
  });

  it("完成条件时刻可由 state.ts 传入（缺省才用末帧）", () => {
    // 区内待了 300s，但 60s 时就算完成 → 不判
    const frames = makeTraj(0, 300);
    expect(judgeR04(frames, RP, VEHICLE, { completeAt: () => 60 })).toHaveLength(0);
    // 返回 null 表示判不出 → 退回末帧，仍然要判
    expect(judgeR04(frames, RP, VEHICLE, { completeAt: () => null })).toHaveLength(1);
  });
});

describe("R04 项目超时 · 开关与缺数据", () => {
  it("track 里 R04.enabled=false → 不判", () => {
    const off: TrackLike = { ...RP, rules: { ...RP.rules, R04: { enabled: false } } };
    expect(judgeR04(makeTraj(0, 300), off, VEHICLE)).toHaveLength(0);
  });

  it("项目不配限值（坡道/曲线/直角）→ 不判，也不崩", () => {
    const hill = load<TrackLike>("tracks/hill_start.json");
    expect(judgeR04(makeTraj(0, 300), hill, VEHICLE)).toHaveLength(0);
  });

  it("没有 zone 区域 → 不判（不拿首帧凑一个 t0）", () => {
    const noZone: TrackLike = { ...RP, regions: [] };
    expect(judgeR04(makeTraj(0, 300), noZone, VEHICLE)).toHaveLength(0);
  });

  it("全程没进过触发区 → 不判（只录了候考段）", () => {
    const outsideOnly = makeTraj(300, 0);
    for (const f of outsideOnly) f.x = OUT_X;
    expect(judgeR04(outsideOnly, RP, VEHICLE)).toHaveLength(0);
  });

  it("限值可由 track 覆盖：R04.limit=180 → 200s 就挂", () => {
    const tight: TrackLike = { ...RP, rules: { ...RP.rules, R04: { enabled: true, limit: 180 } } };
    const [v] = judgeR04(makeTraj(0, 200), tight, VEHICLE);
    expect(v.timing!.limit).toBe(180);
    expect(v.timing!.overrun).toBeCloseTo(20, 2);
  });
});
