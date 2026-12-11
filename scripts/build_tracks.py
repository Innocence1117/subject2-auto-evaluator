# -*- coding: utf-8 -*-
"""把王梓钰的 outline / track.wang.json 转成项目中统一的 tracks/*.json。

单一真相源的落点：`tracks/*.json` 是判定的唯一输入，模型/渲染都是它的派生物。
转换规则与坐标约定见 docs/coords.md §5。

用法：
    python scripts/build_tracks.py            # 生成 tracks/hill_start.json 等三个
    python scripts/build_tracks.py --check    # 只校验不写盘

数据来源：
    track/track.wang.json   尺寸参数（人读，带依据）
    outline/outline.json    轮廓坐标（由生成器从上面导出）
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC_TRACK = ROOT / "track" / "track.wang.json"
SRC_OUTLINE = ROOT / "outline" / "outline.json"
OUT_DIR = ROOT / "tracks"

SCHEMA = "track/1.0"

# 每条线的合法侧法向（局部坐标，指向场地内侧）。
# 必须显式给出：signed distance 的符号决定"压线/出线"，不能靠猜。
INSIDE_NORMAL = {
    "hill_edge_left": [0.0, -1.0],
    "hill_edge_right": [0.0, 1.0],
    "hill_stop_pole_line": [0.0, 0.0],      # 横向参照线，不判压线
    "hill_control_line_before": [0.0, 0.0],
    "hill_control_line_after": [0.0, 0.0],
    "ra_edge_outer": [0.0, 1.0],
    "ra_edge_inner": [0.0, -1.0],
}

# 各项目启用的规则（与规则表 §2 覆盖矩阵一致）
RULES = {
    "hill_start": ["R03", "R09", "R10", "R11", "R12"],
    "s_curve": ["R02", "R03"],
    "right_angle": ["R02", "R03", "R13"],
}


def centerline_2d(line: dict) -> list[list[float]]:
    """outline 的线是 left/right 两条 3D 折线，取中线的 (x, y) 投影。

    3D 的 z 是高度（坡道会变），2D 判定不需要；坡道的坡度另存 slope 字段。
    """
    left, right = line["left"], line["right"]
    pts = []
    for lp, rp in zip(left, right):
        pts.append([round((lp[0] + rp[0]) / 2, 6), round((lp[1] + rp[1]) / 2, 6)])
    return pts


def normal_toward(a: list[float], b: list[float], target: list[float]) -> list[float]:
    """垂直于 a→b、且指向 target 一侧的单位法向。"""
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy) or 1.0
    nx, ny = -dy / length, dx / length
    mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    if (target[0] - mid[0]) * nx + (target[1] - mid[1]) * ny < 0:
        nx, ny = -nx, -ny
    # + 0.0 是为了把 -0.0 归一成 0.0（JSON 里 -0.0 会原样写出去，看着像错）
    return [round(nx, 6) + 0.0, round(ny, 6) + 0.0]


def _segments(pts: list[list[float]]) -> list[tuple[list[float], list[float]]]:
    """中心线折线 → 首尾相接的线段（丢掉零长度段）"""
    segs = []
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        if math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9:
            segs.append((a, b))
    return segs


def _deviation(pts: list[list[float]]) -> float:
    """中间点偏离"首尾连线"的最大距离（m）。>0 说明这条折线有拐点。"""
    if len(pts) <= 2:
        return 0.0
    a, b = pts[0], pts[-1]
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy)
    if length == 0:
        return float("inf")
    return max(abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / length for p in pts[1:-1])


# 拐点段的名字：不写名字就退化成 _0/_1，语义会丢
SEGMENT_NAMES = {
    "ra_edge_outer": ["bottom", "right"],
    "ra_edge_inner": ["bottom", "right"],
}


def to_field_lines(line: dict, anchor: list[float] | None = None) -> list[dict]:
    """outline 的一条线 → 若干条 FieldLine。

    `FieldLine` 只有 a/b 两个端点，**装不下拐点**。所以：
      - 直线：1 条，行为与以前一致；
      - 有拐点 + judge != "none"：按段拆开，每段各自算 insideNormal
        （表里的单一法向对应不了 L 形，直接忽略并提示）；
      - 有拐点 + judge == "none"：只作显示，保留首尾两点，但会吼一声。

    2026-12-11 修：以前一律取 pts[0]/pts[-1]，把直角的 L 形边压成对角线，
    R02 会沿不存在的对角线判压线（王梓钰复核时发现）。
    """
    pts = centerline_2d(line)
    judge = line.get("judge", "none")
    dev = _deviation(pts)
    straight = dev <= 1e-6

    if not straight and judge == "none":
        print(f"    ! {line['id']}：折线偏离首尾连线 {dev:.3f} m，但 judge=none，"
              f"只保留首尾两点（显示用，判定不读）")
        straight = True  # 走下面的单条分支

    if straight:
        a, b = pts[0], pts[-1]
        n = INSIDE_NORMAL.get(line["id"])
        if n is None:
            if anchor is None:
                raise SystemExit(f"缺少 insideNormal 约定且无锚点：{line['id']}")
            n = normal_toward(a, b, anchor)
        return [{
            "id": line["id"],
            "kind": line.get("kind", "solid"),
            "a": a,
            "b": b,
            "width": round(float(line["width"]), 4),
            "insideNormal": n,
            "judge": judge,
        }]

    # 有拐点的判定线：逐段拆，法向逐段按锚点算
    if line["id"] in INSIDE_NORMAL:
        print(f"    ! {line['id']}：折线有拐点（偏离 {dev:.3f} m），"
              f"表里的单一法向作废，改为逐段按路面内部重算")
    if anchor is None:
        raise SystemExit(f"折线 {line['id']} 需要拆段，但没给锚点")

    names = SEGMENT_NAMES.get(line["id"], [])
    segs = _segments(pts)
    if names and len(names) != len(segs):
        raise SystemExit(f"{line['id']} 配了 {len(names)} 个段名，实际 {len(segs)} 段")

    out = []
    for k, (a, b) in enumerate(segs):
        suffix = names[k] if names else str(k)
        out.append({
            "id": f"{line['id']}_{suffix}",
            "kind": line.get("kind", "solid"),
            "a": a,
            "b": b,
            "width": round(float(line["width"]), 4),
            "insideNormal": normal_toward(a, b, anchor),
            "judge": judge,
        })
    return out


def bbox_of(points: list[list[float]]) -> tuple[float, float, float, float]:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return min(xs), min(ys), max(xs), max(ys)


def ground_polygon(ground: dict) -> list[list[float]]:
    """把 ground 统一成闭合多边形（两种形态：strip 双折线 / polygon 点列）。"""
    if ground.get("type") == "strip" and "left" in ground:
        left = [[p[0], p[1]] for p in ground["left"]]
        right = [[p[0], p[1]] for p in ground["right"]]
        pts = left + right[::-1]
    else:
        pts = [[p[0], p[1]] for p in ground["points"]]
    return [[round(x, 6), round(y, 6)] for x, y in pts]


def build(project: str, dims: dict, outline: dict) -> dict:
    poly0 = ground_polygon(outline["ground"])
    anchor = [sum(p[0] for p in poly0) / len(poly0), sum(p[1] for p in poly0) / len(poly0)]
    # 曲线：判定只走 arcs（解析解）；outline 那两条折线是圆弧采样，只作显示。
    # 必须在转换前就降级 —— 否则会被当成"有拐点的判定线"拆成 360 多段。
    src_lines = outline["lines"]
    if project == "s_curve":
        src_lines = [{**l, "judge": "none"} for l in src_lines]

    lines = []
    for l in src_lines:
        lines.extend(to_field_lines(l, anchor))

    arcs = []
    for a in outline.get("arcs", []):
        # outline 给的是圆环带：outer/inner 半径；转成"中心半径 + 带宽"
        radius = (a["outerRadius"] + a["innerRadius"]) / 2
        width = a["outerRadius"] - a["innerRadius"]
        arcs.append({
            "id": a["id"],
            "center": [round(a["center"][0], 6), round(a["center"][1], 6)],
            "radius": round(radius, 6),
            "a0": round(a["startAngle"], 6),
            "a1": round(a["endAngle"], 6),
            "width": round(width, 4),
            "side": "both",          # 内外两缘都判（曲线两侧都不能压）
        })

    poles = [
        {"id": p["id"], "p": [round(p["x"], 6), round(p["y"], 6)],
         "radius": round(p["radius"], 4)}
        for p in outline.get("poles", [])
    ]

    poly = ground_polygon(outline["ground"])
    x0, y0, x1, y1 = bbox_of(poly)

    out = {
        "schema": SCHEMA,
        "project": project,
        "label": dims.get("label", project),
        "units": "m",
        "sources": {
            "geometry": "GA 1029—2022 表10/11/12、图9/10/11",
            "judging": dims.get("clauses", {}),
            "generatedFrom": ["track/track.wang.json", "outline/outline.json"],
        },
        # 局部坐标 → 考场坐标：暂全零，由加载层统一吸收（coords.md §5.1）
        "toExamFrame": {"dx": 0.0, "dy": 0.0, "dtheta": 0.0},
        # 车辆初始位姿（后轴中心）。初值由几何推出，联调时再校。
        "spawn": {
            "x": round(x0 - 3.0, 3),
            "y": round((y0 + y1) / 2, 3),
            "theta": 0.0,
        },
        "regions": [{"id": f"{project}_zone", "polygon": poly, "tags": ["zone"]}],
        "lines": lines,
        "arcs": arcs,
        "poles": poles,
        "rules": {rid: {"enabled": True} for rid in RULES.get(project, [])},
        "bbox": {"x0": round(x0, 4), "y0": round(y0, 4), "x1": round(x1, 4), "y1": round(y1, 4)},
    }

    # 坡道：坡度必须留在数据里，2D 投影会把它压平
    if project == "hill_start":
        out["slope"] = {
            "grade": dims["grade"],
            "angleRad": round(dims["angleRad"], 6),
            "slopeLength": dims["slopeLength"],
            "horizontalRun": round(dims["horizontalRun"], 6),
            "rise": round(dims["rise"], 6),
            "note": "2D 坐标是水平投影；R09/R11/R12 的沿坡距离 = dx / cos(atan(grade))",
        }

    # 曲线：不要用 outline 里那两条折线（弦高 0.9cm，与 2cm 容差同量级）
    if project == "s_curve":
        out["note"] = "lines 仅供显示参考，判定只用 arcs（解析解）"
        for l in out["lines"]:
            l["judge"] = "none"

    if project == "right_angle":
        out["corner"] = {
            "angleDeg": dims.get("cornerAngleDeg"),
            "innerFillet": dims.get("innerCornerFillet"),
            "approachLength": dims.get("approachLength"),
        }

    return out


def main() -> int:
    track = json.loads(SRC_TRACK.read_text(encoding="utf-8"))
    outline = json.loads(SRC_OUTLINE.read_text(encoding="utf-8"))

    check_only = "--check" in sys.argv
    OUT_DIR.mkdir(exist_ok=True)

    written = []
    for project, dims in track["projects"].items():
        if project not in outline["projects"]:
            print(f"跳过 {project}：outline 里没有")
            continue
        data = build(project, dims, outline["projects"][project])
        target = OUT_DIR / f"{project}.json"
        if not check_only:
            target.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        written.append((target.name, len(data["lines"]), len(data["arcs"]), len(data["poles"]),
                        data["bbox"]))

    for name, nl, na, npo, bb in written:
        print(f"{'✓' if not check_only else '·'} {name}: lines={nl} arcs={na} poles={npo} "
              f"bbox=({bb['x0']},{bb['y0']})..({bb['x1']},{bb['y1']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


# ---------------------------------------------------------------------------
# 倒库 / 侧方：没有 outline，尺寸直接取自 models/场地白模.obj 的实测包围盒
# （2026-11-16 由 OBJ 顶点算出；2D 约定 y_2d = -z_3d）
# ---------------------------------------------------------------------------

MANUAL = {
    "reverse_park": {
        "label": "倒车入库",
        "rules": ["R01", "R03", "R04", "R05", "R06"],
        "spawn": {"x": -3.0, "y": 0.0, "theta": 0.0},
        "lines": [
            # 库位（模型只有一个库：X 0.00–5.17，宽 2.31）
            {"id": "lib_left",   "a": [0.0, 1.155],   "b": [5.17, 1.155],  "judge": "body",  "n": [0.0, -1.0]},
            {"id": "lib_right",  "a": [0.0, -1.155],  "b": [5.17, -1.155], "judge": "body",  "n": [0.0, 1.0]},
            {"id": "lib_back",   "a": [5.17, -1.155], "b": [5.17, 1.155],  "judge": "body",  "n": [-1.0, 0.0]},
            {"id": "lib_mouth",  "a": [0.0, -1.155],  "b": [0.0, 1.155],   "judge": "none",  "n": [1.0, 0.0]},
            # 车道（6.71 宽）与控制线
            {"id": "lane_near",  "a": [0.0, -4.50],   "b": [0.0, 4.50],    "judge": "none",  "n": [1.0, 0.0]},
            {"id": "lane_far",   "a": [-6.71, -4.50], "b": [-6.71, 4.50],  "judge": "wheel", "n": [1.0, 0.0]},
            {"id": "lane_left",  "a": [-6.71, 4.50],  "b": [0.0, 4.50],    "judge": "wheel", "n": [0.0, -1.0]},
            {"id": "lane_right", "a": [-6.71, -4.50], "b": [0.0, -4.50],   "judge": "wheel", "n": [0.0, 1.0]},
        ],
        "openQuestions": [
            "模型里只有 1 个库位，规则书要求左右两库（序 0.60 间距）——R05 顺序判定需要第二库，待陈林楠补模型后再补数据",
        ],
    },
    "parallel_park": {
        "label": "侧方停车",
        "rules": ["R01", "R03", "R04", "R07", "R08"],
        "spawn": {"x": 2.0, "y": 10.2, "theta": 0.0},
        "lines": [
            {"id": "spot_front", "a": [0.0, 6.00],    "b": [7.71, 6.00],   "judge": "body",  "n": [0.0, 1.0]},
            {"id": "spot_back",  "a": [0.0, 8.51],    "b": [7.71, 8.51],   "judge": "body",  "n": [0.0, -1.0]},
            {"id": "spot_left",  "a": [0.0, 6.00],    "b": [0.0, 8.51],    "judge": "body",  "n": [1.0, 0.0]},
            {"id": "spot_right", "a": [7.71, 6.00],   "b": [7.71, 8.51],   "judge": "body",  "n": [-1.0, 0.0]},
            {"id": "lane_outer", "a": [0.0, 11.87],   "b": [19.6, 11.87],  "judge": "wheel", "n": [0.0, -1.0]},
            {"id": "lane_end_l", "a": [0.0, 8.51],    "b": [0.0, 11.87],   "judge": "wheel", "n": [1.0, 0.0]},
            {"id": "lane_end_r", "a": [19.6, 8.51],   "b": [19.6, 11.87],  "judge": "wheel", "n": [-1.0, 0.0]},
        ],
        "openQuestions": [
            "库位前端 4 根桩杆未建模（R08 需要），待补 poles 后启用",
        ],
    },
}


def build_manual(project: str) -> dict:
    m = MANUAL[project]
    lines = [
        {"id": l["id"], "kind": "solid", "a": l["a"], "b": l["b"], "width": 0.15,
         "insideNormal": l["n"], "judge": l["judge"]}
        for l in m["lines"]
    ]
    xs = [c for l in m["lines"] for c in (l["a"][0], l["b"][0])]
    ys = [c for l in m["lines"] for c in (l["a"][1], l["b"][1])]
    poly = [[min(xs), min(ys)], [max(xs), min(ys)], [max(xs), max(ys)], [min(xs), max(ys)]]
    return {
        "schema": SCHEMA,
        "project": project,
        "label": m["label"],
        "units": "m",
        "sources": {
            "geometry": "models/场地白模.obj 实测包围盒（2D 约定 y = -z_3d）",
            "judging": {"project_rules": m["rules"]},
        },
        "toExamFrame": {"dx": 0.0, "dy": 0.0, "dtheta": 0.0},
        "spawn": m["spawn"],
        "regions": [{"id": f"{project}_zone", "polygon": poly, "tags": ["zone"]}],
        "lines": lines,
        "arcs": [],
        "poles": [],
        "rules": {r: {"enabled": True} for r in m["rules"]},
        "bbox": {"x0": min(xs), "y0": min(ys), "x1": max(xs), "y1": max(ys)},
        "openQuestions": m["openQuestions"],
    }


def main_manual() -> int:
    OUT_DIR.mkdir(exist_ok=True)
    for project in MANUAL:
        data = build_manual(project)
        (OUT_DIR / f"{project}.json").write_text(
            json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        bb = data["bbox"]
        print(f"✓ {project}.json: lines={len(data['lines'])} "
              f"bbox=({bb['x0']},{bb['y0']})..({bb['x1']},{bb['y1']})")
    return 0
