# -*- coding: utf-8 -*-
"""生成用例 RP-TIME-01（倒车入库 · 项目超时）的轨迹。

构造思路（可复现，不靠真人驾驶）：
    1. 0 — 8 s：车从场地东侧（x = −9.0，**在触发区外**）一路倒车到库内居中位
       （x = 2.2, y = 0），与 RP-STD-01 的终点姿态相同，所以 R01 不触发；
    2. 8 s — 末尾：原地停稳不动，让步进表走到"项目内耗时 = 215 s"。

为什么这么造：
  * R04 的判据是"**项目内**耗时"，不是"末帧时刻 − 首帧时刻"。起点放在触发区外
    正好把这条口径测出来：首帧 t=0 落在区内的话，t0 与 0 重合，写错也看不出来。
  * 采样率 **5 Hz**（dt = 0.2 s）。R04 只关心进出时刻，不需要密采样：20 Hz 会是
    4301 帧、几百 KB 的 JSON，5 Hz 只要 1089 帧。5 Hz 下 t0 有 0.2 s 的量化误差，
    所以 expected.json 的 tStart 容差写 0.2。
  * 215 s 是"车停着不动"凑出来的。代价：R03（中途停车）接入后这条用例会**同时**
    触发 R03（长停 209 s）。这是预期内的，届时更新 expected.json 加一条 R03，
    **不要改轨迹** —— 改成动的就凑不出 215 s 了。

跑法：
    python3 scripts/make_case_rp_time_01.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "cases" / "RP-TIME-01"

DT = 1 / 5           # 5 Hz —— 见上面"为什么"
ZONE_ID = "reverse_park_zone"

# 起点在触发区（x ≥ −6.71）之外；终点与 RP-STD-01 一致：库内居中
START_X = -9.0
END_X = 3.9          # 与 RP-STD-01 同一终点：车头在 x=0.427，真正入库
MOVE_S = 8.0         # 走完这段用 8 s
TOTAL_S = 217.2      # t0 = 2.2 s（首次进区），故项目内耗时 = 215.0 s

# 质心相对后轴中心的前移量（车长/2 − 后悬 = 4.473/2 − 1.0）
CENTROID_OFFSET = 4.473 / 2 - 1.0


def rear_x(t: float) -> float:
    """t 时刻后轴中心的 x（车头朝 −x，倒车即 +x 方向）"""
    if t >= MOVE_S:
        return END_X
    s = t / MOVE_S
    return START_X + (END_X - START_X) * s


def centroid_x(t: float) -> float:
    """车头朝 −x 时，质心在后轴中心**前方** 1.2365 m，即 x 更小"""
    return rear_x(t) - CENTROID_OFFSET


def inside_zone(p, polygon) -> bool:
    """射线法（与 src/judge/geometry.ts 的 pointInPolygon 同算法，用于自查）"""
    x, y = p
    inside = False
    j = len(polygon) - 1
    for i in range(len(polygon)):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def main() -> int:
    zone = next(
        r for r in json.loads((ROOT / "tracks" / "reverse_park.json").read_text("utf-8"))["regions"]
        if "zone" in r["tags"]
    )
    n = int(round(TOTAL_S / DT))
    frames = []
    for i in range(n + 1):
        t = round(i * DT, 4)
        x = round(rear_x(t), 4)
        # 匀速倒车；停稳后 v = 0
        v = round((END_X - START_X) / MOVE_S, 3) if t < MOVE_S else 0.0
        frames.append({
            "t": t,
            "x": x,
            "y": 0.0,
            "theta": round(math.pi, 6),
            "v": v,
        })

    # ---- 自查：t0 与项目内耗时，必须与 expected.json 对得上 ----
    t0 = next((f["t"] for f in frames if inside_zone((centroid_x(f["t"]), 0.0), zone["polygon"])), None)
    if t0 is None:
        raise SystemExit("车全程没进触发区，用例无效")
    duration = frames[-1]["t"] - t0
    if not (214.9 < duration < 215.1):
        raise SystemExit(f"项目内耗时 {duration:.3f}s 不是 215s 口径，检查 TOTAL_S")

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "trajectory.json").write_text(
        json.dumps({
            "caseId": "RP-TIME-01",
            "project": "reverse_park",
            "dt": round(DT, 6),
            "note": "进区后 215s 才完成（限 210s）；5Hz 采样；末段为原地停稳",
            "frames": frames,
        }, ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
    size_kb = (OUT / "trajectory.json").stat().st_size / 1024
    print(f"写出 {OUT/'trajectory.json'}（{len(frames)} 帧 @ 5Hz，{size_kb:.0f} KB）")
    print(f"t0 = {t0}s（首次进区），t1 = {frames[-1]['t']}s，项目内耗时 = {duration:.1f}s，超 5s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
