/**
 * R02 / R18 / R19 的回归（2026-12-17）。
 *
 *  R02 车轮轧道路边缘线 —— 曲线 / 直角，不合格
 *  R18 侧方 · 车轮触轧道路边缘线或库位边线 —— 扣 10 分/次
 *  R19 侧方 · 车身触碰库位边线 —— 扣 10 分/次
 *
 * 三条共用同一套"轮胎矩形"几何；曲线用 arc 的解析解，不能用弦。
 * 最要守住的是：**直角/侧方的边是线段，不是无限直线**（用半平面会误判底部直道）；
 * 以及弧角带符号（arc2 顺时针）。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { VEHICLE, judge } from "./engine.ts";
import { angleInArc, arcPenetration, minSegmentDistance, polygonBoundaryDistance, wheelRects, WHEEL_LENGTH, WHEEL_WIDTH } from "./geometry.ts";
import { judgeR02 } from "./rules/r02.ts";
import { judgeR18 } from "./rules/r18.ts";
import { judgeR19 } from "./rules/r19.ts";
import type { Pose, TrackLike } from "./types.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;
const SC = load<TrackLike>("tracks/s_curve.json");
const RA = load<TrackLike>("tracks/right_angle.json");
const PP = load<TrackLike>("tracks/parallel_park.json");

const at = (t: number, x: number, y: number, theta = 0): Pose => ({ t, x, y, theta });

/** 两帧同一姿态（只有"不动"的一瞬间，用来做单点几何测试） */
const still = (x: number, y: number, theta = 0): Pose[] => [at(0, x, y, theta), at(0.1, x, y, theta)];

describe("轮胎几何 · wheelRects", () => {
  it("4 个轮：后轴 ±trackWidth/2，前轴 + wheelbase；尺寸 0.600 × 0.190", () => {
    const w = wheelRects(at(0, 0, 0), VEHICLE);
    expect(w.map((x) => x.id)).toEqual(["左后轮", "右后轮", "左前轮", "右前轮"]);
    expect(w[0].center[0]).toBeCloseTo(0, 5);
    expect(w[0].center[1]).toBeCloseTo(0.71, 5);
    expect(w[2].center[0]).toBeCloseTo(2.603, 5);
    expect(w[2].center[1]).toBeCloseTo(0.71, 5);
    expect(WHEEL_LENGTH).toBe(0.6);
    expect(WHEEL_WIDTH).toBe(0.19);
    // 角点张成的包围盒 = 0.60 × 0.19
    const xs = w[0].corners.map((c) => c[0]);
    const ys = w[0].corners.map((c) => c[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.6, 5);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.19, 5);
  });

  it("theta=π/2 时，左后轮的中心从 (0,0.71) 转到 (−0.71,0)", () => {
    const w = wheelRects(at(0, 0, 0, Math.PI / 2), VEHICLE)[0];
    expect(w.center[0]).toBeCloseTo(-0.71, 5);
    expect(w.center[1]).toBeCloseTo(0, 5);
  });
});

describe("圆弧：带符号的扫角 + 弧带", () => {
  it("arc1 逆时针（−π→−0.785）在范围内；arc2 顺时针（2.356→0）也按符号判", () => {
    expect(angleInArc(-1.5, -3.141593, -0.785398)).toBe(true);
    expect(angleInArc(0.3, -3.141593, -0.785398)).toBe(false); // 右上角：不在 arc1
    expect(angleInArc(1.178097, 2.356194, 0)).toBe(true); // arc2 中点（CW）
    expect(angleInArc(3.0, 2.356194, 0)).toBe(false); // 不是"abs 的 225°"
  });

  it("arc2 的中点 (17.832,−2.819) 在带内；错按 CCW 225° 的中点 (19.206,−12.636) 不在", () => {
    const arc2 = SC.arcs![1];
    expect(arcPenetration([17.8322, -2.8194], arc2)).toBe(0);
    expect(arcPenetration([19.2056, -12.6361], arc2)).toBe(0); // 角不在扫角区 → 不算越界
    expect(arcPenetration([17.8322, -2.8194], arc2)).toBeLessThanOrEqual(0);
  });

  it("arc2 的越界深度：外沿 7.5、内沿 4.0", () => {
    const arc2 = SC.arcs![1];
    const c = arc2.center;
    // 在 CW 中角的射线上放一个半径 7.6 的点（超出外沿 0.1）
    const th = 1.178097;
    const pOut = [c[0] + 7.6 * Math.cos(th), c[1] + 7.6 * Math.sin(th)];
    const pIn = [c[0] + 3.9 * Math.cos(th), c[1] + 3.9 * Math.sin(th)];
    expect(arcPenetration(pOut as [number, number], arc2)).toBeCloseTo(0.1, 3);
    expect(arcPenetration(pIn as [number, number], arc2)).toBeCloseTo(0.1, 3);
  });
});

describe("线段距离：直角/侧方的边是线段，不是无限直线", () => {
  const innerRight = RA.lines.find((l) => l.id === "ra_edge_inner_right")!;

  it("车在底部直道（y<3.6）时，投影在段外 → 这段线不判（Infinity）", () => {
    expect(minSegmentDistance([[2.9, 1.0]], innerRight)).toBe(Infinity);
  });

  it("车在上段（y=4）却走到 x<3.2 → 判（负距离）", () => {
    expect(minSegmentDistance([[2.9, 4.0]], innerRight)).toBeLessThan(0);
    expect(minSegmentDistance([[3.5, 4.0]], innerRight)).toBeGreaterThan(0);
  });
});

describe("R02 车轮轧道路边缘线（曲线 / 直角）", () => {
  it("凹角：车在弯上方、x 略<3.2 时用多边形边界距离（真距离，不是 inner_bottom 半平面的 7.23m）", () => {
    const road = RA.regions!.find((r) => r.tags?.includes("road"))!;
    const sd = polygonBoundaryDistance([3.15, 8.0], road.polygon);
    expect(sd).toBeLessThan(0);   // 在路面外
    expect(sd).toBeGreaterThan(-2); // 不是 7.23 那种假侵入
  });

  it("直角：车轮压出外底边（y=0）→ 报 R02，part 是具体轮胎", () => {
    const v = judgeR02(still(3, 0.6), RA, VEHICLE);
    expect(v.length).toBeGreaterThan(0);
    expect(v[0].ruleId).toBe("R02");
    // 2026-12-18：直角改用 road 多边形的边界距离 → lineId 是区域 id（凹角修法）
    expect(v[0].lineId).toBe("right_angle_road");
    expect(["右后轮", "右前轮"]).toContain(v[0].part);
    expect(v[0].penetration).toBeCloseTo(0.13, 2);
  });

  it("直角：在底部直道中间（合法位置）→ 不判（无限直线模型会误报 0.425m）", () => {
    expect(judgeR02(still(1.5, 1.8), RA, VEHICLE)).toHaveLength(0);
  });

  it("曲线：车轮越出 arc1 外沿 → 报 R02@arc1", () => {
    const v = judgeR02(still(7.5, -6.95), SC, VEHICLE);
    expect(v.length).toBeGreaterThan(0);
    expect(v.every((x) => x.lineId === "arc1")).toBe(true);
  });

  it("曲线：在弧带中线（合法位置）→ 不判", () => {
    expect(judgeR02(still(7.5, -5.75), SC, VEHICLE)).toHaveLength(0);
  });

  it("没配 R02 的项目（侧方）→ 不判", () => {
    expect(judgeR02(still(2, 11.2), PP, VEHICLE)).toHaveLength(0);
  });

  it("R02 在引擎里是「不合格」", () => {
    const r = judge(RA, still(3, 0.6));
    expect(r.verdict).toBe("fail");
    expect(r.failReason).toContain("R02");
  });
});

describe("R18 侧方 · 车轮触轧道路边缘线或库位边线（扣 10 分/次）", () => {
  it("车轮压上 lane_outer → R18@lane_outer，扣 10 分（两轮 → 20 分，score 80）", () => {
    const r = judge(PP, still(2, 11.2));
    const r18 = r.violations.filter((v) => v.ruleId === "R18");
    expect(r18.length).toBeGreaterThan(0);
    expect(r18[0].lineId).toBe("lane_outer");
    expect(r18[0].points).toBe(10);
    expect(r18[0].verdict).toBe("deduct");
    expect(r.score).toBe(80);
    expect(r.verdict).toBe("pass");
  });

  it("车轮压上库位边线 spot_front → 也属于 R18（库位边线不是只有车道线）", () => {
    const v = judgeR18(still(3, 6.7), PP, VEHICLE);
    expect(v.some((x) => x.lineId === "spot_front")).toBe(true);
  });

  it("正常在车道里（spawn）→ 没有 R18", () => {
    expect(judgeR18(still(2, 10.2), PP, VEHICLE)).toHaveLength(0);
  });
});

describe("R19 侧方 · 车身触碰库位边线（扣 10 分/次）", () => {
  it("车身角点进入 0.15 线带 → R19@spot_front，扣 10 分", () => {
    const r = judge(PP, still(3, 6.92));
    const r19 = r.violations.filter((v) => v.ruleId === "R19");
    expect(r19).toHaveLength(1);
    expect(r19[0].lineId).toBe("spot_front");
    expect(r19[0].points).toBe(10);
    expect(r.score).toBe(90);
  });

  it("离得远一点（y=7.0）→ 不判", () => {
    expect(judgeR19(still(3, 7.0), PP, VEHICLE)).toHaveLength(0);
  });

  it("已经出线（d ≤ −tol）→ R19 不报，那是 R01 的事", () => {
    expect(judgeR19(still(3, 6.5), PP, VEHICLE)).toHaveLength(0);
  });
});
