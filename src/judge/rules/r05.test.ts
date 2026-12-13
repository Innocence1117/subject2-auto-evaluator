/**
 * R05 顺序判定的回归。
 *
 * 两库数据还没到（陈林楠 12-12 检查点未交），所以这里用**合成的相位迁移**验证判据：
 * 等 lib_L 进了数据，只需要把 `rules.R05.sequence` 填成四段，一行代码都不用改。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VEHICLE, judge } from "../engine.ts";
import { buildPhases } from "../state.ts";
import { judgeR05, phaseEvents } from "./r05.ts";
import type { PhaseTrack, Transition } from "../state.ts";
import type { Pose, TrackLike } from "../types.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;
const RP = load<TrackLike>("tracks/reverse_park.json");

/** 造一条相位迁移序列（只填 R05 关心的事件，其余字段给占位） */
function makePt(events: string[]): PhaseTrack {
  const pose: Pose = { t: 0, x: 0, y: 0, theta: 0 };
  const transitions: Transition[] = [{ from: null, to: "APPROACH", t: 0, pose, reason: "起点" }];
  let t = 10;
  for (const ev of events) {
    const [kind, libId] = ev.split(":");
    transitions.push({
      from: kind === "IN" ? "REV_IN" : "IN_LIB",
      to: kind === "IN" ? "IN_LIB" : "EXIT",
      t,
      pose,
      reason: ev,
      libId,
    });
    t += 10;
  }
  return { transitions, phases: ["APPROACH"] };
}

const TWO_LIB = ["IN:lib_R", "OUT:lib_R", "IN:lib_L", "OUT:lib_L"];
const trackWith = (sequence: string[]): TrackLike => ({
  ...RP,
  rules: { ...RP.rules, R05: { enabled: true, sequence } },
});

const framesStub = (): Pose[] => [
  { t: 0, x: 0, y: 0, theta: 0 },
  { t: 30, x: 0, y: 0, theta: 0 },
];

describe("R05 顺序判定（合成相位）", () => {
  it("事件摊平：IN/OUT 各带库位 id", () => {
    expect(phaseEvents(makePt(TWO_LIB))).toEqual(TWO_LIB);
  });

  it("先右后左 → 通过", () => {
    expect(judgeR05(framesStub(), trackWith(TWO_LIB), makePt(TWO_LIB))).toHaveLength(0);
  });

  it("先左后右 → 挂（RP-ORD-01 就是这种）", () => {
    const wrong = ["IN:lib_L", "OUT:lib_L", "IN:lib_R", "OUT:lib_R"];
    const [v] = judgeR05(framesStub(), trackWith(TWO_LIB), makePt(wrong));
    expect(v).toBeDefined();
    expect(v.ruleId).toBe("R05");
    expect(v.tStart).toBe(10); // 证据落在第一个对不上的事件
  });

  it("只完成右库 → 不算顺序错（缺的那步归 R06 管，不重复判）", () => {
    // 规则表原文是"实际序列不是期望序列的子序列才触发"；少做一步属于 R06「未完全入位」
    const onlyRight = ["IN:lib_R", "OUT:lib_R"];
    expect(judgeR05(framesStub(), trackWith(TWO_LIB), makePt(onlyRight))).toHaveLength(0);
  });

  it("子序列语义：中间夹无关事件不影响", () => {
    const withNoise = ["IN:lib_R", "OUT:lib_R", "IN:lib_L", "OUT:lib_L"];
    expect(judgeR05(framesStub(), trackWith(TWO_LIB), makePt(withNoise))).toHaveLength(0);
  });

  it("单库降级：sequence 缺省或为空 → 都不判（R05 与 R06 不重复报）", () => {
    const pt = makePt(["IN:lib_R", "OUT:lib_R"]);
    expect(judgeR05(framesStub(), trackWith([]), pt)).toHaveLength(0);
    // tracks 里的 sequence 可能被写成 []，也可能整个字段缺省（2026-12-12 同步陈林楠的提交后是缺省），
    // 两种都得静默 —— 所以这里验行为，不锁字段
    expect(judgeR05(framesStub(), RP, pt)).toHaveLength(0);
  });

  it("enabled=false → 不判", () => {
    const off: TrackLike = { ...RP, rules: { ...RP.rules, R05: { enabled: false, sequence: TWO_LIB } } };
    expect(judgeR05(framesStub(), off, makePt(["IN:lib_L"]))).toHaveLength(0);
  });
});

describe("R05 与真实轨迹的衔接（单库）", () => {
  const caseFrames = (id: string): Pose[] => {
    const traj = load<{ dt?: number; frames: Array<{ t?: number; x: number; y: number; theta: number; v?: number }> }>(
      `cases/${id}/trajectory.json`,
    );
    const dt = traj.dt ?? 1 / 20;
    return traj.frames.map((f, i) => ({ t: f.t ?? i * dt, x: f.x, y: f.y, theta: f.theta, v: f.v }));
  };

  it("倒库四条用例的结论没被 R05 带偏（单库降级下 R05 静默）", () => {
    const expectRules: Record<string, string[]> = {
      "RP-STD-01": [],
      "RP-BODY-01": ["R01"],
      "RP-TIME-01": ["R04"],
      "RP-NOTIN-01": ["R06"],
    };
    for (const [id, rules] of Object.entries(expectRules)) {
      const r = judge(RP, caseFrames(id));
      expect(r.violations.map((v) => v.ruleId).sort(), id).toEqual(rules.sort());
    }
  });

  it("状态机能给出库位事件（为第二库到位后的 R05 备好）", () => {
    const frames = caseFrames("RP-STD-01");
    const pt = buildPhases(frames, RP, { vehicle: VEHICLE });
    expect(phaseEvents(pt)).toEqual(["IN:lib_R", "OUT:lib_R", "IN:lib_L", "OUT:lib_L"]);
  });
});
