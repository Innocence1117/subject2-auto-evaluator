# -*- coding: utf-8 -*-
"""生成用例 RP-BODY-01（倒车入库 · 车身出线）的轨迹。

构造思路（不靠真人驾驶，可复现）：
    车从车道沿 +x 倒进库位，同时向左偏移。**车身右侧**在接近库底时
    越过库位左边线（lib_left，y = +1.155），侵入约 30cm，超过 2cm 容差。

采样率 20Hz —— 与硬指标「每秒 20 次」一致，而不是 60Hz。
这样这条用例同时也验证了「低采样率下不靠扫掠也会漏判」的前提。
"""
from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "cases" / "RP-BODY-01"

DT = 1 / 20          # 20 Hz
DURATION = 4.0       # s
START = (-4.5, 0.0)  # 后轴中心起点（车道内）
# 终点：后轴停在 3.9 —— 车头（3.473 前伸）落在 x=0.427，**真正进了库口**。
# 早先用 2.2 时车头探出库口 1.27 m，车身从未"完全在库内"，R06（未完全入位）一接入就挂。
# 倒库的可行区间是后轴 x ∈ [3.49, 4.08]（车头不出库口、车尾不压库底），3.9 是中间偏后。
END = (3.9, 0.62)    # 向右偏 0.62 m，使车身右侧越线 → R01

# 对照组：同一条路线但居中入库，应当判定通过（防止 R01 误报）
STD_END = (3.9, 0.0)


def main() -> int:
    frames = []
    n = int(DURATION / DT) + 1
    for i in range(n):
        s = i / (n - 1)
        # 缓入缓出，看起来像倒车而不是匀速平移
        e = s * s * (3 - 2 * s)
        x = START[0] + (END[0] - START[0]) * e
        y = START[1] + (END[1] - START[1]) * e
        # 车头朝 -x（倒车入库），带一点方向修正
        theta = math.pi + 0.03 * math.sin(s * math.pi)
        frames.append({
            "t": round(i * DT, 4),
            "x": round(x, 4),
            "y": round(y, 4),
            "theta": round(theta, 6),
            "v": round(-0.9 * (1 - 0.5 * s), 3),   # 倒车，速度递减
        })

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "trajectory.json").write_text(
        json.dumps({
            "caseId": "RP-BODY-01",
            "project": "reverse_park",
            "dt": round(DT, 6),
            "note": "车身右侧越过库位左边线，侵入约 24cm",
            "frames": frames,
        }, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"写出 {OUT/'trajectory.json'}（{len(frames)} 帧，{DURATION}s @ 20Hz）")

    # ---- 对照组 RP-STD-01：居中入库，不应触发任何违规 ----
    std = []
    for i in range(n):
        s2 = i / (n - 1)
        e = s2 * s2 * (3 - 2 * s2)
        x = START[0] + (STD_END[0] - START[0]) * e
        y = START[1] + (STD_END[1] - START[1]) * e
        std.append({
            "t": round(i * DT, 4),
            "x": round(x, 4),
            "y": round(y, 4),
            "theta": round(math.pi, 6),
            "v": round(-0.9 * (1 - 0.5 * s2), 3),
        })
    std_dir = ROOT / "cases" / "RP-STD-01"
    std_dir.mkdir(parents=True, exist_ok=True)
    (std_dir / "trajectory.json").write_text(
        json.dumps({
            "caseId": "RP-STD-01",
            "project": "reverse_park",
            "dt": round(DT, 6),
            "note": "居中入库的对照组，应判定通过",
            "frames": std,
        }, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"写出 {std_dir/'trajectory.json'}（对照组）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
