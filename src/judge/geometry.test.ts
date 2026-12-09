/**
 * 几何内核里非"距离"那几个函数的回归。
 *
 * `pointInPolygon` 是 R04 触发区判定的唯一入口，写错了整条超时规则就废了：
 * 少判一次进区 = 该挂的不挂，多判一次 = 排队时间被算进项目。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { bodyCentroid, pointInPolygon } from "./geometry.ts";
import { VEHICLE } from "./engine.ts";
import type { Vec2 } from "./types.ts";

const SQUARE: Vec2[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

// 凹多边形：C 形，中间那块凹进去，射线法要能判成"外"
const C_SHAPE: Vec2[] = [
  [0, 0],
  [3, 0],
  [3, 1],
  [1, 1],
  [1, 2],
  [3, 2],
  [3, 3],
  [0, 3],
];

describe("pointInPolygon（射线法）", () => {
  it("矩形内 / 外", () => {
    expect(pointInPolygon([0, 0], SQUARE)).toBe(true);
    expect(pointInPolygon([0.99, 0.99], SQUARE)).toBe(true);
    expect(pointInPolygon([1.01, 0], SQUARE)).toBe(false);
    expect(pointInPolygon([5, 5], SQUARE)).toBe(false);
  });

  it("凹多边形的缺口要判成外（不是拿 bbox 糊）", () => {
    expect(pointInPolygon([0.5, 0.5], C_SHAPE)).toBe(true); // 左侧竖臂
    expect(pointInPolygon([2, 0.5], C_SHAPE)).toBe(true); // 下横臂
    expect(pointInPolygon([2, 2.5], C_SHAPE)).toBe(true); // 上横臂
    expect(pointInPolygon([2, 1.5], C_SHAPE)).toBe(false); // 缺口里
  });

  it("倒序绕向的多边形结果一致（点数顺序不影响内外）", () => {
    const reversed = [...SQUARE].reverse();
    expect(pointInPolygon([0, 0], reversed)).toBe(true);
    expect(pointInPolygon([2, 0], reversed)).toBe(false);
  });

  it("倒车入库触发区：车道在内、库尾之后在外", () => {
    // 与 tracks/reverse_park.json 的 reverse_park_zone 一致
    const zone: Vec2[] = [
      [-6.71, -4.5],
      [5.17, -4.5],
      [5.17, 4.5],
      [-6.71, 4.5],
    ];
    expect(pointInPolygon([-3, 0], zone)).toBe(true); // spawn
    expect(pointInPolygon([5.0, 4.4], zone)).toBe(true);
    expect(pointInPolygon([-7.0, 0], zone)).toBe(false);
    expect(pointInPolygon([0, 5.0], zone)).toBe(false);
  });
});

describe("bodyCentroid", () => {
  it("车头朝 +x 时质心在后轴中心前方 1.2365 m", () => {
    const c = bodyCentroid({ t: 0, x: 0, y: 0, theta: 0 }, VEHICLE);
    expect(c[0]).toBeCloseTo(VEHICLE.length / 2 - VEHICLE.rearOverhang, 10);
    expect(c[0]).toBeCloseTo(1.2365, 4);
    expect(c[1]).toBeCloseTo(0, 10);
  });

  it("车头朝 −x（倒车入库姿态）时质心在后方，符号要翻", () => {
    const c = bodyCentroid({ t: 0, x: 0, y: 0, theta: Math.PI }, VEHICLE);
    expect(c[0]).toBeCloseTo(-1.2365, 4);
    expect(c[1]).toBeCloseTo(0, 10);
  });

  it("1.2365 与 assets.manifest.json 的 translateToRearAxle 是同一个数", () => {
    const manifest = JSON.parse(readFileSync("assets.manifest.json", "utf-8")) as {
      assets: Record<string, { origin?: { translateToRearAxle?: number[] } }>;
    };
    const car = manifest.assets["models/最简桑塔纳白模.obj"];
    const offset = bodyCentroid({ t: 0, x: 0, y: 0, theta: 0 }, VEHICLE)[0];
    expect(offset).toBeCloseTo(car.origin!.translateToRearAxle![0], 4);
  });
});
