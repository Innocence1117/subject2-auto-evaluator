/**
 * P0-2 车辆模型的验收测试（2026-12-29）。
 *   直行 10m 横向偏差 <1cm · 60Hz 定步长 · 最大前轮转角 ≤35° · 限速 5.5/倒车 1.4
 */
import { describe, expect, it } from "vitest";

import { DRIVE, ackermannAngles, initialDrive, inputFromKeys, stepDrive, toPose } from "./drive.ts";
import { VEHICLE } from "../judge/engine.ts";

const start = () => initialDrive({ x: 0, y: 0, theta: 0 });

describe("P0-2 车辆模型", () => {
  it("60Hz 定步长：60 步 = 1.000s", () => {
    let s = start();
    for (let i = 0; i < 60; i++) s = stepDrive(s, {});
    expect(s.t).toBeCloseTo(1, 6);
    expect(DRIVE.dt).toBeCloseTo(1 / 60, 12);
  });

  it("直行 10m：横向偏差 < 1cm（全程 θ=0）", () => {
    let s = start();
    for (let i = 0; i < 1000 && s.x < 10; i++) s = stepDrive(s, { throttle: true });
    expect(s.x).toBeGreaterThanOrEqual(10);
    expect(Math.abs(s.y)).toBeLessThan(0.01);
    expect(Math.abs(s.theta)).toBeLessThan(1e-12);
  });

  it("方向盘：目标 90°/s 趋近 + 一阶低通 τ=0.08（1s 后 steerCmd=90°、steer 落后）", () => {
    let s = start();
    for (let i = 0; i < 60; i++) s = stepDrive(s, { left: true });
    expect(s.steerCmd).toBeCloseTo(90, 3);
    expect(s.steer).toBeGreaterThan(0);
    expect(s.steer).toBeLessThan(s.steerCmd);
    expect(s.steer).toBeGreaterThan(60);
  });

  it("最大前轮转角 ≤35°（δ = steer/15.43，clamp）", () => {
    let s = start();
    let maxDeg = 0;
    for (let i = 0; i < 600; i++) {
      s = stepDrive(s, { left: true });
      maxDeg = Math.max(maxDeg, Math.abs(s.delta) / (Math.PI / 180));
    }
    expect(maxDeg).toBeLessThanOrEqual(35 + 1e-9);
    expect(maxDeg).toBeCloseTo(35, 1);
    expect(s.steer).toBeCloseTo(540, 1);
  });

  it("限速：前进 ≤5.5 m/s，倒车 ≤1.4 m/s", () => {
    let s = start();
    for (let i = 0; i < 1200; i++) s = stepDrive(s, { throttle: true });
    expect(s.v).toBeLessThanOrEqual(5.5 + 1e-12);
    expect(s.v).toBeCloseTo(5.5, 1);

    let r = start();
    let minV = 0;
    for (let i = 0; i < 900; i++) { r = stepDrive(r, { brake: true }); minV = Math.min(minV, r.v); }
    expect(minV).toBeGreaterThanOrEqual(-1.4 - 1e-12);
    expect(r.v).toBeCloseTo(-1.4, 1);
  });

  it("向左打方向 → θ 增加（左转）；δ=35° → R=l/tanδ≈3.717m", () => {
    let s = start();
    for (let i = 0; i < 300; i++) s = stepDrive(s, { throttle: true, left: true });
    expect(s.theta).toBeGreaterThan(0);
    const R = VEHICLE.wheelbase / Math.tan((35 * Math.PI) / 180);
    expect(R).toBeCloseTo(3.717, 2);
  });

  it("阿克曼：内轮角 > 外轮角；cot δ_o − cot δ_i = w_t/l", () => {
    const d = (35 * Math.PI) / 180;
    const { inner, outer } = ackermannAngles(d);
    expect(inner).toBeGreaterThan(d);
    expect(outer).toBeLessThan(d);
    expect(inner).toBeGreaterThan(outer);
    expect(1 / Math.tan(outer) - 1 / Math.tan(inner)).toBeCloseTo(1.42 / 2.603, 4);
  });

  it("键盘映射：WASD / 方向键 / 空格", () => {
    const keys = new Set(["w", "ArrowLeft", " "]);
    expect(inputFromKeys(keys)).toMatchObject({ throttle: true, left: true, emergency: true });
    expect(inputFromKeys(new Set()).throttle).toBe(false);
  });

  it("toPose 给判定引擎的形状（t,x,y,theta,v）", () => {
    const s = stepDrive(start(), { throttle: true });
    expect(toPose(s)).toMatchObject({ t: s.t, x: s.x, y: s.y, theta: s.theta, v: s.v });
  });
});
