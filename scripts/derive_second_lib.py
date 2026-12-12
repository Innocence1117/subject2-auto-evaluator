# -*- coding: utf-8 -*-
"""从 lib_R 推出第二库位 lib_L（沿 2D +y 平移 2.91 m）。

    python3 scripts/derive_second_lib.py            # 只打印，不写文件
    python3 scripts/derive_second_lib.py --write    # 写进 tracks/reverse_park.json

依据（本周任务表 §二 · 陈林楠）：第二库位 = 复制现有库位，沿 2D **+y 平移 2.91 m**
（库宽 2.31 + 净距 0.60）。

⚠️ 这是**推算值**，不是模型实测值。陈林楠的模型到位后，必须先核对下面 4 个数
（脚本结尾会打清单），一致才 `--write`；不一致以模型为准，改这里的 SHIFT。

为什么不直接改 JSON：`lib_L` 一旦写进去，R05 的顺序判定就会按两库跑。用没核过的
推算值去判顺序，等于把"判得对"建在一个假设上。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TRACK = ROOT / "tracks" / "reverse_park.json"

SHIFT = 2.91  # 库宽 2.31 + 净距 0.60（任务表）
GAP = 0.60  # 净距，用于校验


def main() -> int:
    track = json.loads(TRACK.read_text(encoding="utf-8"))
    libs = [r for r in track["regions"] if "library" in r["tags"]]
    if len(libs) >= 2:
        print("tracks 里已经有两个库位区域，不需要再推：", [l["id"] for l in libs])
        return 0

    lib_r = next(r for r in libs if r["id"] == "lib_R")
    poly = lib_r["polygon"]
    ys = [p[1] for p in poly]
    xs = [p[0] for p in poly]
    y_min, y_max = min(ys), max(ys)
    depth = max(xs) - min(xs)
    width_inner = y_max - y_min  # 内沿宽（lib_R 的 polygon 本身就是内沿）

    # 口径换算：任务表的「库宽 2.31 + 净距 0.60」是**中心线**口径，
    # 而 lib_R 的 polygon 是**内沿**（中心线 − 半线宽）。两者差一条线宽，混了就差 15cm。
    lines = {l["id"]: l for l in track["lines"]}
    half = lines["lib_left"]["width"] / 2
    width_center = (lines["lib_left"]["a"][1] - lines["lib_right"]["a"][1])  # 2.31
    gap_center = SHIFT - width_center                                       # 0.60
    gap_inner = SHIFT - width_inner                                         # 0.75
    gap_edges = SHIFT - width_center - 2 * half                             # 0.45（两条标线外侧边缘之间）

    lib_l = {
        "id": "lib_L",
        "polygon": [[round(p[0], 4), round(p[1] + SHIFT, 4)] for p in poly],
        "tags": ["library", "L"],
    }
    l_ys = [p[1] for p in lib_l["polygon"]]
    gap = min(l_ys) - y_max

    print("lib_R（现有，**内沿**）：y ∈ [%.3f, %.3f]，内沿宽 %.3f，深 %.3f" % (y_min, y_max, width_inner, depth))
    print("lib_L（推算，内沿）    ：y ∈ [%.3f, %.3f]" % (min(l_ys), max(l_ys)))
    print("平移量 %.2f m = 中心线库宽 %.2f + 中心线净距 %.2f" % (SHIFT, width_center, gap_center))
    print("  换算（三种口径，量模型时别混）：")
    print("    中心线净距            %.3f m  ← 任务表说的 0.60" % gap_center)
    print("    标线外侧边缘净距       %.3f m  （= 中心线净距 − 一个线宽 %.2f）" % (gap_edges, 2 * half))
    print("    库位内沿净距（脚本用） %.3f m  （= 中心线净距 + 一个线宽；lib_R 的 polygon 是内沿）" % gap_inner)

    ok = True
    if abs(gap_center - GAP) > 1e-6:
        print("  ✗ 中心线净距对不上 —— SHIFT 或中心线库宽有问题，先查，别写")
        ok = False
    if abs(gap_inner - (min(l_ys) - y_max)) > 1e-6:
        print("  ✗ 内沿净距算错了（平移后的多边形与换算不一致）")
        ok = False
    zone = next(r for r in track["regions"] if "zone" in r["tags"])
    z_ys = [p[1] for p in zone["polygon"]]
    if max(l_ys) > max(z_ys):
        print("  ✗ lib_L 超出触发区（y 上限 %.3f > %.3f）" % (max(l_ys), max(z_ys)))
        ok = False
    if min([p[0] for p in lib_l["polygon"]]) < 0:
        print("  ✗ lib_L 的 x 越过了库口（x < 0），库位该和 lib_R 同 x 范围")
        ok = False

    print("\n要写进 tracks 的片段：")
    print(json.dumps(lib_l, ensure_ascii=False, indent=2))

    print("\n模型到位后必须核对的 4 个数（量出来和这里不一致就以模型为准，改 SHIFT）：")
    print("  1) 库宽（中心线到中心线） 应为 %.3f m；内沿到内沿则是 %.3f m" % (width_center, width_inner))
    print("  2) 库深                   应为 %.3f m（内沿到库底内沿）" % depth)
    print("  3) 两库中心线净距         应为 %.3f m（标线外缘之间是 %.3f m）" % (gap_center, gap_edges))
    print("  4) 库 2 的 y 范围          应是 [%.3f, %.3f]（内沿）" % (min(l_ys), max(l_ys)))

    if "--write" not in sys.argv:
        print("\n（没加 --write，什么都没写。核对完再加。）")
        return 0 if ok else 1

    if not ok:
        print("\n校验没过，拒绝写入。")
        return 1

    track["regions"].append(lib_l)
    TRACK.write_text(json.dumps(track, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("\n已写入 %s：regions 现在有 %d 个库位" % (TRACK, len(libs) + 1))
    print("下一步：改 rules.R05.sequence 为两库序列，然后 pnpm test")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
