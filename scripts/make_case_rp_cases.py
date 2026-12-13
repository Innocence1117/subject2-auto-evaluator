# -*- coding: utf-8 -*-
"""倒库五条用例的轨迹生成器（两库世界，2026-12-13 起）。

一条共用动作：车道 → 倒进一个库 → 出库 → 车道内横移对准另一个库 → 倒进 → 出库。
五条用例只在这个骨架上改一处：

    RP-STD-01   右 → 左，标准动作            期望：通过
    RP-ORD-01   左 → 右（顺序反了）          期望：R05
    RP-BODY-01  右库入库时横向偏移 0.62 m    期望：R01（车身越出库位线）
    RP-NOTIN-01 左库只倒到一半就退出         期望：R06（未完全入位）
    RP-TIME-01  先倒库，在库里停 ≈185 s      期望：R04（项目超时 210 s，5 Hz 采样）

口径：
  右库中心线 y = ±1.155（库内 y ∈ [-1.08, 1.08]）；左库沿 +y 平移 2.91（库内 y ∈ [1.83, 3.99]）。
  车头朝 -x，倒车即 +x。速度单位 m/s，倒车时 v 取负。

跑法：
    python3 scripts/make_case_rp_cases.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PI = math.pi
Y_R, Y_L = 0.0, 2.91
LANE_X, IN_X = -4.5, 3.9
DT20 = 1 / 20


def seg(start, end, speed, theta):
    (x0, y0), (x1, y1) = start, end
    if speed <= 0:
        raise SystemExit(f"speed 必须为正（方向由 theta 决定），收到 {speed}")
    dist = math.hypot(x1 - x0, y1 - y0)
    n = max(1, int(round(dist / speed / DT20)))
    return [((x0 + (x1 - x0) * (i / n), y0 + (y1 - y0) * (i / n), theta), speed) for i in range(1, n + 1)]


def pivot(pos, th0, th1, seconds=1.4):
    n = int(round(seconds / DT20))
    return [((pos[0], pos[1], th0 + (th1 - th0) * (i / n)), 0.0) for i in range(1, n + 1)]


def dwell(pos, seconds, theta=PI):
    n = max(1, int(round(seconds / DT20)))
    return [((pos[0], pos[1], theta), 0.0) for _ in range(n)]


def enter_and_leave(y: float, *, enter_y_offset: float = 0.0, stop_short: bool = False,
                    dwell_inside: float = 0.0, pause_mid: float = 0.0, pause_at_x: float = -0.5):
    """进一个库再出来。

    enter_y_offset 让入库过程横向偏（造 R01）；stop_short 只倒一半（造 R06）；
    pause_mid 在入库途中停 N 秒（造 R03：停下时还没完全入位，不享"入位后停稳"白名单）。
    """
    deep = 1.0 if stop_short else IN_X          # 倒到哪为止（后轴 x）
    if pause_mid > 0:
        plan = seg((LANE_X, y), (pause_at_x, y + enter_y_offset), 1.4, PI)
        plan += dwell((pause_at_x, y + enter_y_offset), pause_mid)
        plan += seg((pause_at_x, y + enter_y_offset), (deep, y + enter_y_offset), 1.4, PI)
        plan += seg((deep, y + enter_y_offset), (LANE_X, y + enter_y_offset), 1.4, PI)
        return plan
    plan = seg((LANE_X, y), (deep, y + enter_y_offset), 1.4, PI)
    if dwell_inside:
        plan += dwell((deep, y + enter_y_offset), dwell_inside)
    plan += seg((deep, y + enter_y_offset), (LANE_X, y + enter_y_offset), 1.4, PI)
    return plan


def two_lib(first_y: float, second_y: float, *, first_kw=None, second_kw=None):
    first_kw, second_kw = first_kw or {}, second_kw or {}
    plan = []
    plan += enter_and_leave(first_y, **first_kw)
    # 上一次入库若带横向偏移，车实际停在 first_y + offset，横移必须从这里接上
    end_y = first_y + first_kw.get("enter_y_offset", 0.0)
    # 横移方向决定车头：朝 +y 开就摆 +π/2，朝 -y 开就摆 -π/2。
    # （朝错方向会被相位机判成"倒车"，横移途中就会误开 R01——ORD 用例踩过这个坑）
    dy = second_y - end_y
    face = PI / 2 if dy >= 0 else -PI / 2
    plan += pivot((LANE_X, end_y), PI, face)
    plan += seg((LANE_X, end_y), (LANE_X, second_y), 0.9, face)
    plan += pivot((LANE_X, second_y), face, PI)
    plan += enter_and_leave(second_y, **second_kw)
    return plan


def frames_of(plan, dt):
    frames, t, prev = [], 0.0, None
    for (x, y, th), speed in plan:
        t = round(t + dt, 4)
        if prev is None or speed == 0:
            v = 0.0
        else:
            dx, dy = x - prev[0], y - prev[1]
            v = speed if dx * math.cos(th) + dy * math.sin(th) >= 0 else -speed
        frames.append({"t": t, "x": round(x, 4), "y": round(y, 4), "theta": round(th, 6), "v": round(v, 3)})
        prev = (x, y)
    return frames


def resample(frames, target_dt):
    """把 20 Hz 的帧按时间抽成 target_dt 的采样（保留首末帧）"""
    out, next_t = [frames[0]], target_dt
    for f in frames[1:]:
        if f["t"] >= next_t - 1e-9:
            out.append(f)
            next_t = round(next_t + target_dt, 4)
    if out[-1] is not frames[-1]:
        out.append(frames[-1])
    return out


def write(case_id, frames, note, dt):
    out = ROOT / "cases" / case_id
    out.mkdir(parents=True, exist_ok=True)
    (out / "trajectory.json").write_text(json.dumps({
        "caseId": case_id, "project": "reverse_park", "dt": round(dt, 6), "note": note, "frames": frames,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"  {case_id:12} {len(frames):5} 帧 / {frames[-1]['t']:7.1f}s @ {1/dt:.0f}Hz")


def main() -> int:
    print("生成倒库用例（两库世界）：")
    write("RP-STD-01", frames_of(two_lib(Y_R, Y_L), DT20),
          "两库标准动作：右库 → 出库 → 左库 → 出库，应通过", DT20)
    write("RP-ORD-01", frames_of(two_lib(Y_L, Y_R), DT20),
          "先左库后右库，顺序错，应判 R05", DT20)
    write("RP-BODY-01", frames_of(two_lib(Y_R, Y_L, first_kw={"enter_y_offset": 0.62}), DT20),
          "右库入库时向右偏 0.62 m，车身越出库位线（R01）；其余动作标准", DT20)
    write("RP-NOTIN-01", frames_of(two_lib(Y_R, Y_L, second_kw={"stop_short": True}), DT20),
          "左库只倒到后轴 x=1.0 就退出，全程未完全进入左库（R06）", DT20)
    write("RP-STOP-01", frames_of(two_lib(Y_R, Y_L, first_kw={"pause_mid": 2.5}), DT20),
          "右库入库途中（后轴 x=-0.5，尚未完全入位）停 2.5 s，属中途停车（R03，扣 5 分）", DT20)

    # 超时：在右库里停 185 s，凑满 210 s 限时以上；按 5 Hz 采样（R04 只关心进出时刻）
    plan = two_lib(Y_R, Y_L, first_kw={"dwell_inside": 187.4})
    f20 = frames_of(plan, DT20)
    f5 = resample(f20, 0.2)
    write("RP-TIME-01", f5, "右库入库后在库内停 185 s，项目内耗时 ≈215 s，超 210 s（R04）；5 Hz 采样", 0.2)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
