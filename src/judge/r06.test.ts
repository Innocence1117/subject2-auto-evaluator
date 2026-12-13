/**
 * R06 未完全入位的用例回归。
 *
 * 判据是"存在性"：项目过程中**是否存在某一时刻车身四角全在库位内**。
 * 因此这个文件里最重要的不是"该挂的挂了"，而是这几条反向断言：
 *   - 入位之后再出库 → 必须**通过**（末帧在库外是正常流程，用末帧判会 100% 假阳性）
 *   - 出线的车（RP-BODY-01）→ R06 不重复报（与 R01 去重，判罚口径在引擎里）
 *   - 长时间停着的合规车（RP-TIME-01）→ R06 不该被"停太久"带出来
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { judge, VEHICLE } from "./engine.ts";
import { bodyCorners, polygonSignedDistance } from "./geometry.ts";
import { judgeR06, pickLibraries } from "./rules/r06.ts";
import type { Pose, Region, TrackLike } from "./types.ts";

interface TrajectoryFile {
  caseId: string;
  project: string;
  dt?: number;
  frames: Array<{ t?: number; x: number; y: number; theta: number; v?: number }>;
}

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;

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
const judgeCase = (id: string) => judge(RP, toFrames(load<TrajectoryFile>(`cases/${id}/trajectory.json`)));

/** 库位内沿多边形（和 tracks/reverse_park.json 的 lib_R 同源算法） */
function libPolygon(): Region {
  const [lib] = pickLibraries(RP.regions);
  expect(lib, "tracks/reverse_park.json 必须有 tags 含 library 的区域").toBeDefined();
  return lib;
}

/** 造一条"直线倒进库内（后轴到 xInside）再原路出库"的轨迹 */
function makeTraj(xInside: number, dt = 0.25): Pose[] {
  const frames: Pose[] = [];
  const push = (t: number, x: number) => frames.push({ t, x, y: 0, theta: Math.PI });
  const steps = 20;
  for (let i = 0; i <= steps; i++) push(i * dt, -4.5 + (xInside + 4.5) * (i / steps));
  for (let i = 1; i <= steps; i++) push((steps + i) * dt, xInside + (-4.5 - xInside) * (i / steps));
  return frames;
}

describe("R06 未完全入位 · 真实用例", () => {
  it("RP-NOTIN-01：不合格，且只由 R06 触发", () => {
    const r = judgeCase("RP-NOTIN-01");
    expect(r.verdict).toBe("fail");
    expect(r.violations.map((v) => v.ruleId)).toEqual(["R06"]);
    expect(r.failReason).toContain("R06");
    expect(r.failReason).toContain("247cm"); // 车头离库口 2.47 m
  });

  it("RP-NOTIN-01：证据落在最深的那一帧（不是末帧）", () => {
    const [v] = judgeCase("RP-NOTIN-01").violations;
    expect(v.lineId).toBe("lib_L"); // 左库只倒到一半，未完全入位的是左库
    expect(v.part).toBe("body");
    expect(v.tStart).toBeCloseTo(22.0, 1); // 左库倒到最深那一帧
    expect(v.penetration).toBeCloseTo(2.473, 2);
  });

  it("RP-STD-01：真的入库了（车头进库口）→ 通过", () => {
    const r = judgeCase("RP-STD-01");
    expect(r.verdict).toBe("pass");
    expect(r.violations.filter((v) => v.ruleId === "R06")).toHaveLength(0);
  });

  it("RP-TIME-01：停得久不等于没入位 → 不报 R06", () => {
    const r = judgeCase("RP-TIME-01");
    expect(r.violations.filter((v) => v.ruleId === "R06")).toHaveLength(0);
  });

  it("RP-BODY-01：出线与未完全入位不重复判（同一动作只报主因 R01）", () => {
    const r = judgeCase("RP-BODY-01");
    expect(r.violations.map((v) => v.ruleId)).toEqual(["R01"]);
  });
});

describe("R06 未完全入位 · 存在性口径", () => {
  it("入位之后再出库 → 必须通过（末帧在库外是正常流程）", () => {
    const traj = makeTraj(3.9); // 倒到后轴 3.9 = 完全入位，然后原路退出
    const last = traj[traj.length - 1];
    expect(last.x).toBeCloseTo(-4.5, 6); // 末帧确实在库外
    expect(judgeR06(traj, RP, VEHICLE, 0.02, { libraries: [libPolygon()] })).toHaveLength(0);
  });

  it("只倒到一半就出库 → 必须挂（车头没过库口）", () => {
    expect(judgeR06(makeTraj(1.0), RP, VEHICLE, 0.02, { libraries: [libPolygon()] })).toHaveLength(1);
  });

  it("刚好压线不算入位：车侧在库位线内沿上 → 挂", () => {
    const lib = libPolygon();
    const yIn = lib.polygon[0][1]; // -1.08
    // 后轴 y = yIn - 车宽/2 + 1cm → 车身一侧刚刚越过内沿 1cm
    const y = Math.abs(yIn) - VEHICLE.width / 2 + 0.01;
    const frames: Pose[] = [
      { t: 0, x: 3.9, y, theta: Math.PI },
      { t: 1, x: 3.9, y, theta: Math.PI },
    ];
    const [v] = judgeR06(frames, RP, VEHICLE, 0.02, { libraries: [libPolygon()] });
    expect(v).toBeDefined();
    expect(v.penetration).toBeCloseTo(0.01, 2);
  });

  it("车比库位宽时不可能完全入位 → 挂（换车型的兜底）", () => {
    const wide = { ...VEHICLE, width: 2.2 };
    expect(judgeR06(makeTraj(3.9), RP, wide, 0.02, { libraries: [libPolygon()] })).toHaveLength(1);
  });
});

describe("R06 未完全入位 · 开关与数据", () => {
  it("track 里 R06.enabled=false → 不判", () => {
    const off: TrackLike = { ...RP, rules: { ...RP.rules, R06: { enabled: false } } };
    expect(judgeR06(makeTraj(1.0), off, VEHICLE)).toHaveLength(0);
  });

  it("没有 library 区域 → 不判（没数据就不猜）", () => {
    const noLib: TrackLike = { ...RP, regions: [] };
    expect(judgeR06(makeTraj(1.0), noLib, VEHICLE)).toHaveLength(0);
  });

  it("库位多边形与库位线一致：内沿 = 中心线 − 半线宽", () => {
    const lib = libPolygon();
    const lines = new Map((RP.lines as Array<{ id: string; a: [number, number]; width: number }>).map(
      (l) => [l.id, l],
    ));
    const half = lines.get("lib_left")!.width / 2;
    const yLine = lines.get("lib_left")!.a[1];
    const xBack = lines.get("lib_back")!.a[0];
    const xs = lib.polygon.map((p) => p[0]);
    const ys = lib.polygon.map((p) => p[1]);
    expect(Math.max(...ys)).toBeCloseTo(yLine - half, 6);
    expect(Math.min(...ys)).toBeCloseTo(-(yLine - half), 6);
    expect(Math.max(...xs)).toBeCloseTo(xBack - half, 6);
    expect(Math.min(...xs)).toBeCloseTo(0, 6); // 开口在 x=0，没有线
  });

  it("四角都在库内时 polygonSignedDistance 为正，出去为负", () => {
    const lib = libPolygon();
    const corners = bodyCorners({ t: 0, x: 3.9, y: 0, theta: Math.PI }, VEHICLE);
    for (const c of corners) expect(polygonSignedDistance(c, lib.polygon)).toBeGreaterThan(0.02);
    const noseOut = bodyCorners({ t: 0, x: 1.0, y: 0, theta: Math.PI }, VEHICLE);
    expect(Math.min(...noseOut.map((c) => polygonSignedDistance(c, lib.polygon)))).toBeLessThan(0);
  });
});
