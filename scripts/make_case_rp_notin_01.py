# -*- coding: utf-8 -*-
"""生成用例 RP-NOTIN-01（倒车入库 · 未完全入位）的轨迹。

构造思路（可复现）：
    车从车道倒进库口，**只倒到后轴 x = 1.0 就挂前进挡退回车道**。
    此时车头（前伸 3.473 m）在 x = -2.47，离库口还有 2.47 m —— 全程没有任何
    一帧车身完全在库位内，R06（存在性判定）必须触发。

为什么这样造：
  * R06 的判据是"项目过程中**是否存在**某一时刻车身完全在库位内"，
    所以这条用例的关键不是末帧姿态，而是**全程都没进去**。
  * 末段是"前进出库"而不是"原地不动"：真实的不入位就是倒一半又开出去，
    原地不动那种轨迹会把 R03（中途停车）也拖进来，混淆主因。
  * 全程 y = 0、不碰库位线 → R01 不触发，这条用例只测 R06。

跑法：
    python3 scripts/make_case_rp_notin_01.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "cases" / "RP-NOTIN-01"

DT = 1 / 20          # 20 Hz，与硬指标一致
START_X = -4.5       # 车道内
TURN_X = 1.0         # 最深处：后轴到 1.0 就退回（车头仍在 -2.47，没进库口）
OUT_X = -4.0         # 退回车道
T_REVERSE = 5.0      # 倒车段 5 s
T_FORWARD = 4.0      # 前进退库段 4 s

# 车身几何（与 src/judge/engine.ts 的 VEHICLE 一致），用于自查
FRONT_REACH = 2.603 + 0.87   # 轴距 + 前悬 = 3.473
REAR_REACH = 1.0


def main() -> int:
    out_frames = []
    n1 = int(T_REVERSE / DT)
    n2 = int(T_FORWARD / DT)
    # 倒车段：匀速 +x，车头朝 -x
    for i in range(n1 + 1):
        t = i * DT
        s = i / n1
        out_frames.append({
            "t": round(t, 4),
            "x": round(START_X + (TURN_X - START_X) * s, 4),
            "y": 0.0,
            "theta": round(math.pi, 6),
            "v": round((TURN_X - START_X) / T_REVERSE, 3),
        })
    # 前进退库段：匀速 -x（车头本身朝 -x，所以是"往前开出去"）
    for i in range(1, n2 + 1):
        t = T_REVERSE + i * DT
        s = i / n2
        out_frames.append({
            "t": round(t, 4),
            "x": round(TURN_X + (OUT_X - TURN_X) * s, 4),
            "y": 0.0,
            "theta": round(math.pi, 6),
            "v": round(-(TURN_X - OUT_X) / T_FORWARD, 3),
        })

    # ---- 自查：最深处车头仍未过库口（x=0），否则这条用例测不到"不入" ----
    deepest = max(f["x"] for f in out_frames)
    nose_at_deepest = deepest - FRONT_REACH
    if nose_at_deepest >= -0.02:
        raise SystemExit(f"最深时车头在 x={nose_at_deepest:.2f}，已经进库口了，用例无效")

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "trajectory.json").write_text(
        json.dumps({
            "caseId": "RP-NOTIN-01",
            "project": "reverse_park",
            "dt": round(DT, 6),
            "note": "倒到后轴 x=1.0 就退回车道，全程车头都没过库口（x=0），R06 必须触发",
            "frames": out_frames,
        }, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"写出 {OUT/'trajectory.json'}（{len(out_frames)} 帧 @ 20Hz）")
    print(f"最深后轴 x={deepest}，车头 x={nose_at_deepest:+.2f}（离库口还差 {-nose_at_deepest:.2f} m）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
