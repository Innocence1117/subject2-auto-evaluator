/**
 * R01 车身出线的用例回归。
 *
 * 两条对照：
 *   RP-BODY-01  该挂的必须挂（车身右侧越线 24cm）
 *   RP-STD-01   该过的必须过（同一条路线，居中入库）
 *
 * 第二条比第一条更重要：只有"该挂的挂了"不能证明判定器有效，
 * 一个永远返回不合格的实现也能通过第一条。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { judge } from "./engine.ts";
import type { Pose } from "./types.ts";

interface TrajectoryFile {
  caseId: string;
  project: string;
  dt?: number;
  frames: Array<{ t?: number; x: number; y: number; theta: number; v?: number }>;
}

interface ExpectedFile {
  caseId: string;
  project: string;
  verdict: "pass" | "fail";
  violations: Array<{
    ruleId: string;
    lineId?: string;
    part?: string;
    tStart?: number;
    penetration?: number;
  }>;
  tolerance?: { tStart?: number; penetration?: number };
  labeledBy?: string;
}

const CASES = ["RP-BODY-01", "RP-STD-01"];

function load<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf-8")) as T;
}

describe("R01 车身出线", () => {
  for (const id of CASES) {
    describe(id, () => {
      const traj = load<TrajectoryFile>(`cases/${id}/trajectory.json`);
      const expected = load<ExpectedFile>(`cases/${id}/expected.json`);
      const track = load<{ project: string; lines: never[] }>(
        `tracks/${expected.project}.json`,
      );
      const frames: Pose[] = traj.frames.map((f, i) => ({
        t: f.t ?? i * (traj.dt ?? 1 / 20),
        x: f.x,
        y: f.y,
        theta: f.theta,
        v: f.v,
      }));

      it("结论与人工标注一致", () => {
        const result = judge(track as never, frames);
        expect(result.verdict, result.failReason ?? "").toBe(expected.verdict);
      });

      it("违规条目对得上（规则、部位、时刻、深度）", () => {
        const result = judge(track as never, frames);
        expect(result.violations).toHaveLength(expected.violations.length);

        expected.violations.forEach((want, i) => {
          const got = result.violations[i];
          expect(got.ruleId).toBe(want.ruleId);
          if (want.lineId) expect(got.lineId).toBe(want.lineId);
          if (want.part) expect(got.part).toBe(want.part);
          if (want.tStart !== undefined) {
            expect(Math.abs(got.tStart - want.tStart)).toBeLessThanOrEqual(
              expected.tolerance?.tStart ?? 0.1,
            );
          }
          if (want.penetration !== undefined) {
            expect(Math.abs(got.penetration - want.penetration)).toBeLessThanOrEqual(
              expected.tolerance?.penetration ?? 0.02,
            );
          }
        });
      });

      it("标注人已署名（硬指标要求人工先判）", () => {
        expect(expected.labeledBy).toBeTruthy();
      });
    });
  }
});

/**
 * R01 的启用条件：**覆盖矩阵说了算**（2026-12-11 补）。
 *
 * 以前 r01 只看线的 `judge === "body"`，不看 `track.rules`；而坡道的 5 条边线恰好都标着
 * `body`，于是"沿坡道压边"会报 `R01 车身出线` —— 坡道的规则集里根本没有 R01。
 * r04/r06 一开始就按 `rules` 判断，只有 r01 漏了。
 */
describe("R01 只在该项目启用时才判", () => {
  const hill = JSON.parse(readFileSync("tracks/hill_start.json", "utf-8")) as TrackLike;
  const rp = JSON.parse(readFileSync("tracks/reverse_park.json", "utf-8")) as TrackLike;

  /** 沿坡道向前开、缓慢向右偏 —— 学员最常见的压边动作 */
  const crossHill = (): Pose[] => {
    const frames: Pose[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = i * 0.5;
      frames.push({ t, x: 2 + 1.6 * t, y: 0.6 + 0.05 * t, theta: 0 });
    }
    return frames;
  };

  const rpBodyFrames = (): Pose[] => {
    const traj = JSON.parse(readFileSync("cases/RP-BODY-01/trajectory.json", "utf-8")) as TrajectoryFile;
    return traj.frames.map((f, i) => ({
      t: f.t ?? i * (traj.dt ?? 1 / 20),
      x: f.x,
      y: f.y,
      theta: f.theta,
      v: f.v,
    }));
  };

  it("坡道：车身压边不报 R01（实测侵入 77.8cm 也不报）", () => {
    const r = judge(hill, crossHill());
    expect(r.violations.filter((v) => v.ruleId === "R01")).toHaveLength(0);
    expect(r.verdict).toBe("pass");
  });

  it("坡道的线确实标着 body —— 拦住的是 rules，不是数据碰巧没线", () => {
    expect(hill.lines.some((l) => l.judge === "body")).toBe(true);
    expect(hill.rules?.R01).toBeUndefined();
  });

  it("同一份 body 线，把 R01 写进 rules 就会判（证明没把功能关死）", () => {
    const enabled: TrackLike = { ...hill, rules: { ...hill.rules, R01: { enabled: true } } };
    expect(judge(enabled, crossHill()).violations.some((v) => v.ruleId === "R01")).toBe(true);
  });

  it("倒库：显式 enabled=false 时不报 R01", () => {
    const off: TrackLike = { ...rp, rules: { ...rp.rules, R01: { enabled: false } } };
    const r = judge(off, rpBodyFrames());
    expect(r.violations.filter((v) => v.ruleId === "R01")).toHaveLength(0);
  });

  it("倒库：默认配置下仍报 R01（对照组，没误伤）", () => {
    const r = judge(rp, rpBodyFrames());
    expect(r.violations.filter((v) => v.ruleId === "R01")).toHaveLength(1);
  });
});
