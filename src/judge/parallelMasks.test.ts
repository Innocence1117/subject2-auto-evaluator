/**
 * 侧方停车的相位与 R01 相位掩码（2026-12-16）。
 *
 * 要守住的三件事：
 *  1. 车在车道里（APPROACH）**不再**被 R01 误判 —— 这是 12-11 记下的那条已知问题；
 *  2. 掩码是"掩蔽"，不是"关掉 R01"：IN_SPOT 里真压线仍然要判（该过的过、该挂的挂）；
 *  3. 侧方走得出 `APPROACH → REV_IN → IN_SPOT` 这条迁移 —— 这是侧方 6 条用例的地基。
 *
 * 轨迹是合成的最小动作（不是用例，没有 expected.json）：从 spawn 前进到车位上方，
 * 斜着倒进库位，停住。只验相位机 + 掩码，不验"像不像真人开".
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VEHICLE, judge } from "./engine.ts";
import { buildPhases } from "./state.ts";
import type { Pose, TrackLike } from "./types.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;
const PP = load<TrackLike>("tracks/parallel_park.json");

/** 从 (2.0, 10.2) 起，按段生成 0.1s 一帧的位姿；theta 固定 0（车头 +x） */
function pathFrames(segs: Array<{ to: [number, number]; n: number }>): Pose[] {
  const out: Pose[] = [{ t: 0, x: 2.0, y: 10.2, theta: 0 }];
  let x = 2.0;
  let y = 10.2;
  let t = 0;
  for (const s of segs) {
    for (let i = 1; i <= s.n; i++) {
      const k = i / s.n;
      t = Math.round((t + 0.1) * 100) / 100;
      out.push({ t, x: x + (s.to[0] - x) * k, y: y + (s.to[1] - y) * k, theta: 0 });
    }
    x = s.to[0];
    y = s.to[1];
  }
  return out;
}

/** 前进到 (4.0,10.2) → 斜着倒进库位中心 (3.6,7.3) → 停 0.5s */
function approachAndPark(): Pose[] {
  return pathFrames([
    { to: [4.0, 10.2], n: 10 },
    { to: [3.6, 7.3], n: 20 },
    { to: [3.6, 7.3], n: 5 },
  ]);
}

describe("侧方 · 相位机（12-16）", () => {
  it("从车道倒进库位 → APPROACH → REV_IN → IN_SPOT，且全程不误判", () => {
    const frames = approachAndPark();
    const pt = buildPhases(frames, PP, { vehicle: VEHICLE });
    expect(pt.transitions.map((x) => x.to)).toEqual(["APPROACH", "REV_IN", "IN_SPOT"]);
    expect(pt.transitions.find((x) => x.to === "IN_SPOT")?.libId).toBe("lib_P");

    const r = judge(PP, frames);
    expect(r.verdict).toBe("pass");
    expect(r.violations).toHaveLength(0);
  });
});

describe("侧方 · R01 相位掩码", () => {
  it("APPROACH 不判：车道里把车开到车位正上方（x=6），有掩码 → 通过", () => {
    const frames = pathFrames([{ to: [6.0, 10.2], n: 20 }]);
    const pt = buildPhases(frames, PP, { vehicle: VEHICLE });
    expect(pt.phases[pt.phases.length - 1]).toBe("APPROACH");
    expect(judge(PP, frames).violations.filter((v) => v.ruleId === "R01")).toHaveLength(0);
  });

  it("把 masks 去掉，同一段车道轨迹就会报 R01@spot_right（证明掩码真的在起作用）", () => {
    // ⚠️ 2026-12-18：R01 改用线段距离后，"车在车道里（y>8.51）" 已不在 spot_right 的线段投影里，
    // 不再越线（那原本是无限直线的假阳性）。这里改用一个确实把车身探进线带的 APPROACH 位姿：
    // (4.4, 9.0) 的车身角落在 spot_right 段（y 6..8.51）的投影内 → 没有掩码会报。
    const noMask: TrackLike = {
      ...PP,
      rules: { ...PP.rules, R01: { enabled: true } }, // 不带 masks
    };
    const frames = [
      { t: 0, x: 4.4, y: 9.0, theta: 0 },
      { t: 0.05, x: 4.4, y: 9.0, theta: 0 },
    ];
    const r = judge(noMask, frames);
    expect(r.violations.some((v) => v.ruleId === "R01" && v.lineId === "spot_right")).toBe(true);
    // 有 masks（APPROACH: []）→ 不判
    expect(judge(PP, frames).violations.filter((v) => v.ruleId === "R01")).toHaveLength(0);
  });

  it("IN_SPOT 仍然要判：进去之后再倒过头（后角越过 spot_left）→ 报 R01", () => {
    const frames = approachAndPark();
    const extra = frames[frames.length - 1];
    let t = extra.t;
    for (let i = 1; i <= 14; i++) {
      t = Math.round((t + 0.1) * 100) / 100;
      frames.push({ t, x: 3.6 - 0.2 * i, y: 7.3, theta: 0 });
    }
    const pt = buildPhases(frames, PP, { vehicle: VEHICLE });
    const r = judge(PP, frames);
    const r01 = r.violations.filter((v) => v.ruleId === "R01");
    expect(r01.length).toBeGreaterThan(0);
    // 违规发生在 IN_SPOT 相位里（不是 APPROACH）
    const idx = frames.findIndex((f) => f.t >= r01[0].tStart);
    expect(pt.phases[idx]).toBe("IN_SPOT");
  });
});

describe("侧方 · 数据契约（lib_P 与 masks）", () => {
  it("spot_back 是开口边 → judge 必须是 none", () => {
    expect(PP.lines.find((l) => l.id === "spot_back")?.judge).toBe("none");
  });

  it("lib_P 存在、tags 含 library、是 CCW 的内沿矩形", () => {
    const lib = (PP.regions ?? []).find((r) => r.id === "lib_P");
    expect(lib).toBeTruthy();
    expect(lib!.tags).toContain("library");
    const xs = lib!.polygon.map((p) => p[0]);
    const ys = lib!.polygon.map((p) => p[1]);
    expect(Math.min(...xs)).toBeCloseTo(0.075, 3);
    expect(Math.max(...xs)).toBeCloseTo(7.635, 3);
    expect(Math.min(...ys)).toBeCloseTo(6.075, 3);
    expect(Math.max(...ys)).toBeCloseTo(8.51, 3);
  });

  it("masks 里列出的线必须都是 body 线（写错 id 会静默失效）", () => {
    const masks = (PP.rules as Record<string, { masks?: Record<string, string[]> }>).R01?.masks!;
    expect(masks).toBeTruthy();
    for (const ids of Object.values(masks)) {
      for (const id of ids) {
        const line = PP.lines.find((l) => l.id === id);
        expect(line, `mask 里的线 ${id} 不存在`).toBeTruthy();
        expect(line!.judge).toBe("body");
      }
    }
    // EXIT 留“待实测”：故意不写 → 没有掩码 → 照旧全判
    expect(masks.EXIT).toBeUndefined();
  });
});
