# -*- coding: utf-8 -*-
"""侧方停车 7 条用例的轨迹生成器（2026-12-18）。

七条（规矩：除了该挂的那条，别的都不许有违规；每条都有该过/该挂的对照）：

    PP-STD-01    标准通过                                  pass 100
    PP-BODY-01   车身出线（R01）                           fail
    PP-WHEEL-01  行驶中车轮触轧车道边缘线（R18）            pass 90
    PP-TOUCH-01  行驶中车身触碰库位边线（R19）              pass 90
    PP-STOP-01   入库途中停车 2.5 s（R03）                  pass 95
    PP-TIME-01   慢速蠕行 → 项目超时（R04，限 90s）         fail
    PP-SIG-01    出库没开左转向灯（R07）                    pass 90

几何来源：**两段等半径圆弧**（倒车入位），再从同一条路径原样倒着开出来（出库）。
    起点 (x0, 10.2, θ=0) → 倒车弧1 κ1 → 倒车弧2 κ2 → 终点 (tx, ty, θ=0)
    κ1, s1, κ2, s2 是用 Gauss-Newton 解"终点 = 目标"得到的边界值（s 为负 = 倒车）。
    出库：从终点沿同一路径正向开回去（弧序反：κ2→κ1，s 取正）。

**为什么这样解**：终点必须落在 lib_P 内（四角全进），而且整个倒车过程车身不能碰
spot_front/left/right（线段距离）；起点的 x0 与终点 (tx,ty) 在可行域里试出来。

转向灯与方向盘转角（R07 要的字段，Pose 可选字段）：
    signal: t ≥ tExit−3.0 起全部 "left"（标准动作：出库前 3 秒开左灯）
    delta : 出库第一段弧 +120°（左打），第二段弧 −120°（回正）；其余 0
    → tTurn = 出库后第一帧 |delta|>5°，窗口 [tTurn−3, tTurn] 全是 left → 通过
    PP-SIG-01 把 signal 全改成 none → R07 not_on，扣 10

跑法：  python3 scripts/make_case_pp_cases.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DT = 0.05
SPEED = 1.2

# (x0, tx, ty, k1, s1, k2, s2) —— 解出来的圆弧参数（s 负 = 倒车）
CFG = {
    "PP-STD-01":   (8.0, 2.6, 7.3, -0.308757, -3.192388, 0.308757, -3.192393),
    "PP-BODY-01":  (8.5, 3.0, 7.3, -0.300052, -3.234286, 0.300051, -3.234292),
    "PP-WHEEL-01": (7.8, 2.6, 7.1, -0.338336, -3.177828, 0.338335, -3.177833),
    "PP-TOUCH-01": (7.8, 2.0, 6.95, -0.294102, -3.473296, 0.294100, -3.473308),
}


def arc(state, k, s):
    x, y, th = state
    if abs(k) < 1e-12:
        return (x + s * math.cos(th), y + s * math.sin(th), th)
    th2 = th + k * s
    return (
        x + (math.sin(th2) - math.sin(th)) / k,
        y + (-math.cos(th2) + math.cos(th)) / k,
        th2,
    )


def build(cfg, speed=SPEED):
    """生成几何帧（还没 decoration）。返回 (frames, meta)。"""
    x0, tx, ty, k1, s1, k2, s2 = cfg
    frames = []
    t = 0.0

    def add(x, y, th, v=0.0):
        nonlocal t
        t = round(t + DT, 4)
        frames.append({"t": t, "x": round(x, 5), "y": round(y, 5), "theta": round(th, 6), "v": v})

    # A. 车道里前进（spawn 2.0 → x0）
    add(2.0, 10.2, 0.0, 0.0)
    nA = round((x0 - 2.0) / speed / DT)
    for i in range(1, nA + 1):
        add(2.0 + (x0 - 2.0) * i / nA, 10.2, 0.0, speed)

    # B. 倒车：弧1，弧2
    st = (x0, 10.2, 0.0)
    for (k, s) in [(k1, s1), (k2, s2)]:
        n = round(abs(s) / speed / DT)
        for _ in range(n):
            st = arc(st, k, s / n)
            add(st[0], st[1], st[2], -speed)
    i_in_spot = len(frames)

    # C. 停稳 1.2 s（完成条件要 1 s）
    for _ in range(round(1.2 / DT)):
        add(st[0], st[1], st[2], 0.0)

    # D. 出库：沿原路开回去（弧序反、s 取正）
    i_exit = len(frames)
    exit_delta = []
    for (k, s) in [(k2, -s2), (k1, -s1)]:
        n = round(abs(s) / speed / DT)
        for _ in range(n):
            st = arc(st, k, s / n)
            add(st[0], st[1], st[2], speed)
            exit_delta.append(120 if k > 0 else -120)
    i_exit_arcs_end = len(frames)

    # E. 车道里向前开走（DONE）
    nE = round((12.0 - x0) / speed / DT)
    for i in range(1, nE + 1):
        add(x0 + (12.0 - x0) * i / nE, 10.2, 0.0, speed)

    meta = {
        "i_in_spot": i_in_spot,
        "i_exit": i_exit,
        "i_exit_arcs_end": i_exit_arcs_end,
        "exit_delta": exit_delta,
    }
    return frames, meta


def decorate(frames, meta, signal_on=True):
    """填 delta / signal（R07 的输入）。signal_on=False → 全程 none（PP-SIG-01）。"""
    t_exit = frames[meta["i_exit"]]["t"]
    t_on = round(t_exit - 3.0 - 1e-9, 4)
    for i, f in enumerate(frames):
        f["delta"] = 0
        if meta["i_exit"] <= i < meta["i_exit_arcs_end"]:
            f["delta"] = meta["exit_delta"][i - meta["i_exit"]]
        f["signal"] = "left" if (signal_on and f["t"] >= t_on) else "none"
        if signal_on and f["t"] >= t_on:
            f["signal"] = "left"


def insert_pause(frames, meta, at_t=7.5, seconds=2.5):
    """在 REV_IN 途中插一段停车（R03：不享白名单）。返回新的 meta。"""
    idx = next(i for i, f in enumerate(frames) if f["t"] >= at_t)
    pose = frames[idx - 1]
    n = round(seconds / DT)
    extra = []
    tt = pose["t"]
    for _ in range(n):
        tt = round(tt + DT, 4)
        extra.append({"t": tt, "x": pose["x"], "y": pose["y"], "theta": pose["theta"], "v": 0.0})
    tail = frames[idx:]
    for f in tail:
        f["t"] = round(f["t"] + seconds, 4)
    new = frames[:idx] + extra + tail
    m2 = dict(meta)
    m2["i_in_spot"] += n
    m2["i_exit"] += n
    m2["i_exit_arcs_end"] += n
    return new, m2


def write(case_id, frames, note):
    out = ROOT / "cases" / case_id
    out.mkdir(parents=True, exist_ok=True)
    (out / "trajectory.json").write_text(json.dumps({
        "caseId": case_id,
        "project": "parallel_park",
        "dt": DT,
        "note": note,
        "frames": frames,
    }, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"  {case_id:14} {len(frames):5} 帧 / {frames[-1]['t']:7.1f}s")


def main():
    print("生成侧方停车 7 条用例：")
    # 1) STD
    fr, meta = build(CFG["PP-STD-01"]); decorate(fr, meta)
    write("PP-STD-01", fr, "两段圆弧倒车入位 → 停稳 1.2s → 出库：标准通过")

    # 2) BODY — 同一套几何，终点靠到使车身越出 spot_right
    fr, meta = build(CFG["PP-BODY-01"]); decorate(fr, meta)
    write("PP-BODY-01", fr, "终点偏右 0.4m：倒车中车身越出库位右边线（R01）")

    # 3) WHEEL — 车轮轧 lane_outer
    fr, meta = build(CFG["PP-WHEEL-01"]); decorate(fr, meta)
    write("PP-WHEEL-01", fr, "入位过程中左前轮轧上车道边缘线 lane_outer（R18，扣 10 分）")

    # 4) TOUCH — 车身触碰 spot_front
    fr, meta = build(CFG["PP-TOUCH-01"]); decorate(fr, meta)
    write("PP-TOUCH-01", fr, "车尾停得靠下：车身角点进入 spot_front 的 0.15 线带（R19，扣 10 分）")

    # 5) STOP — 在 REV_IN 中途停 2.5s
    fr, meta = build(CFG["PP-STD-01"]); decorate(fr, meta)
    fr, meta = insert_pause(fr, meta, at_t=7.5, seconds=2.5); decorate(fr, meta)
    write("PP-STOP-01", fr, "倒车入库途中停 2.5s（还没入位，不享白名单）→ R03 扣 5 分，95 分")

    # 6) TIME — 全段 0.13 m/s 慢速 → 到 IN_SPOT 已经 95s
    fr, meta = build(CFG["PP-STD-01"], speed=0.13); decorate(fr, meta)
    write("PP-TIME-01", fr, "全程 0.13 m/s 慢速蠕行：到入位已约 95s（限 90s）→ R04")

    # 7) SIG — 同 STD 但全程没开转向灯
    fr, meta = build(CFG["PP-STD-01"]); decorate(fr, meta, signal_on=False)
    write("PP-SIG-01", fr, "同 PP-STD-01，但出库全程没开左转向灯 → R07 扣 10 分，90 分")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
