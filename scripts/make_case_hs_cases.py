# -*- coding: utf-8 -*-
"""坡道定点停车与起步 6 条用例（HS-*）的轨迹生成器（2026-12-24—25）。

    HS-STD-01    标准通过 (100)
    HS-FIX-01    前保险杠越过桩杆线 60cm → R09 不合格
    HS-SIDE-01   停车后车身右侧距边缘线 40cm → R10 扣 10 (90)
    HS-ROLL-01   起步后溜 45cm → R11 不合格
    HS-TIME-01   停稳后 35s 未起步 → R12 不合格
    HS-STOP-01   行进中停车 2.5s → R03 扣 5 (95)

几何：坡道 x 轴 0..27.9，坡脚 x=4.0、坡顶 x=23.900744（坡长 20，水平投影 19.900744，10%）。
桩杆线中心 x=20.915632（沿坡 17.0m）。后轴中心 + 3.473 = 前保险杠（轴距 2.603 + 前悬 0.87）。
停稳用「|v|<0.05 连续 ≥1s」；轨迹里用 v=0 的帧串造。

关键坐标：
    标准：x_stop = 20.915632 − 3.473 = 17.442632（d=0）
    FIX ：x_stop += 0.60（d=+0.60）
    SIDE：y_stop = −0.422 → d_r = y + 0.822 = 0.40
    STD ：y_stop = −0.572 → d_r = 0.25
    停稳 1.45s（30 个 v=0 帧）：满足 R09「停稳 ≥1s」，又 < R03 的 2s 阈值
    时间步：20Hz（dt=0.05）

跑法：python3 scripts/make_case_hs_cases.py
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DT = 0.05
STOP_LINE_X = 20.915632
FRONT = 3.473
X_STD = round(STOP_LINE_X - FRONT, 6)
Y_STD = -0.572   # d_r = 0.25
Y_SIDE = -0.422  # d_r = 0.40


class Builder:
    def __init__(self):
        self.frames = []
        self.t = 0.0
        self.x = -3.0
        self.y = 0.0

    def add(self, v, n, step=None):
        """n 帧，每帧 t += DT，x += step（缺省 v*DT）。v 写进帧里。"""
        if step is None:
            step = v * DT
        for _ in range(n):
            self.t = round(self.t + DT, 4)
            self.x = round(self.x + step, 5)
            self.frames.append({"t": self.t, "x": self.x, "y": self.y, "theta": 0.0, "v": round(v, 4)})

    def move_to(self, xtarget, y=None, v=1.2):
        """匀速开到 x=xtarget（正好落在 xtarget，最后一帧步长均分）。"""
        if y is not None:
            self.y = y
        dist = xtarget - self.x
        n = max(1, round(abs(dist) / (v * DT)))
        step = dist / n
        vv = abs(step) / DT
        self.add(vv, n, step)
        # 逐帧 round(x,5) 会累积 (n 帧最多几 mm) 的误差 → 最后一帧直接钉到目标值
        self.frames[-1]["x"] = round(xtarget, 5)
        self.x = self.frames[-1]["x"]

    def still(self, seconds):
        for _ in range(round(seconds / DT)):
            self.t = round(self.t + DT, 4)
            self.frames.append({"t": self.t, "x": self.x, "y": self.y, "theta": 0.0, "v": 0.0})


def write(case_id, b, note):
    out = ROOT / "cases" / case_id
    out.mkdir(parents=True, exist_ok=True)
    (out / "trajectory.json").write_text(json.dumps({
        "caseId": case_id, "project": "hill_start", "dt": DT, "note": note,
        "frames": b.frames,
    }, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"  {case_id:12} {len(b.frames):4} 帧 / {b.t:6.1f}s")


def main():
    print("生成坡道 6 条用例：")

    # --- HS-STD-01 ---
    b = Builder(); b.move_to(X_STD, Y_STD); b.still(1.45)
    # 起步：向前开 4m（>0.5m = 完成）
    n = round(4.0 / (1.2 * DT)); b.add(1.2, n, 4.0 / n)
    write("HS-STD-01", b, "坡道标准：前保险杠压桩杆线（d=0）、右侧 25cm、停稳 1.45s 后起步")

    # --- HS-FIX-01 ---
    # 「越过桩杆线 60cm」按沿坡距离算：沿坡 = dx/cos → 水平位移 = 0.60*cos
    import math
    b = Builder(); b.move_to(X_STD + 0.60 * math.cos(0.09966865249116204), Y_STD); b.still(1.45)
    n = round(4.0 / (1.2 * DT)); b.add(1.2, n, 4.0 / n)
    write("HS-FIX-01", b, "前保险杠越过桩杆线 60cm（>50）→ R09 不合格")

    # --- HS-SIDE-01 ---
    b = Builder(); b.move_to(X_STD, Y_SIDE); b.still(1.45)
    n = round(4.0 / (1.2 * DT)); b.add(1.2, n, 4.0 / n)
    write("HS-SIDE-01", b, "停车后车身右侧距边缘线 40cm（30—50 档）→ R10 扣 10，90 分")

    # --- HS-ROLL-01 ---
    b = Builder(); b.move_to(X_STD, Y_STD); b.still(1.45)
    # 向后溜 45cm（沿坡）：dx = 0.45*cos(坡角) = 0.447715
    import math
    cosang = math.cos(0.09966865249116204)   # slope.angleRad of hill_start
    back = 0.45 * cosang
    n = 8; b.add(back / (n * DT), n, -back / n)
    # 再向前（从 −0.45 回到 +0.6 沿坡）——
    fwd = 1.05 / cosang
    n = round(fwd / (1.2 * DT)); b.add(1.2, n, fwd / n)
    write("HS-ROLL-01", b, "起步后溜 45cm（>30）→ R11 不合格")

    # --- HS-TIME-01 ---
    b = Builder(); b.move_to(X_STD, Y_STD)
    b.still(35.0)
    write("HS-TIME-01", b, "停稳后 35s 未起步（t0+30 时位移 0<0.5m）→ R12 不合格")

    # --- HS-STOP-01 ---
    b = Builder(); b.move_to(8.0, Y_STD)
    b.still(2.5)                 # 中途停车 2.5s（R03）
    b.move_to(X_STD, Y_STD); b.still(1.45)
    n = round(4.0 / (1.2 * DT)); b.add(1.2, n, 4.0 / n)
    write("HS-STOP-01", b, "行进中停车 2.5s → R03 扣 5，95 分（定点停稳不判）")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
