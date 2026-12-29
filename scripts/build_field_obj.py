# -*- coding: utf-8 -*-
"""
从 outline/outline.json 生成坡道/曲线/直角的场地白模 OBJ（纯文本，单位 m）。

数据源与约定（见 docs/coords.md §5/§6、docs/DIMENSIONS.md）：
  - 几何来自 outline/outline.json（与 track/track.wang.json 同源，build_tracks.py 由它生成
    tracks/*.json），因此尺寸天然与 track.bbox 一致；本脚本不写死尺寸数字。
  - outline 用 Blender Z-up (x, y, z)，z 是高度；OBJ 契约是 Y-up (x, height, −y)：
    地面 Y=0、车头 +X、车身左侧 = −Z。映射 (x, y, z) -> (x, z, −y)（docs/coords.md §1）。
  - 白模 = 地面 + 标线条带 + 坡道桩杆，无材质/灯光/贴图；桩杆按 outline 的 poles 生成，
    object 名与既有白模一致（hill_start_hill_pole_left / hill_start_hill_pole_right）。
  - 顶点全部写在前面，随后每个 object 的 o / f 段（匹配 src/modelContract.ts 的解析）。

用法（Git Bash）：
  python scripts/build_field_obj.py
输出：
  models/hill_start.obj  models/s_curve.obj  models/right_angle.obj
"""
import json
import math
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTLINE = os.path.join(ROOT, "outline", "outline.json")
MODEL_DIR = os.path.join(ROOT, "models")
PROJECTS = ("hill_start", "s_curve", "right_angle")


# ---------- OBJ 写出器：顶点在前、面在后 ----------
class ObjWriter:
    def __init__(self):
        self.verts = []       # [(x, y, z), ...] 已换算成 Y-up
        self.groups = []      # [(name, [face token lists]), ...]
        self._cur = None

    def v(self, x, y, z):
        """输入为 outline 的 Blender (x, y, z)，输出 Y-up (x, z, −y)（docs/coords.md §1）。"""
        self.verts.append((x, z, -y))
        return len(self.verts)  # OBJ 索引从 1 开始

    def group(self, name):
        self._cur = (name, [])
        self.groups.append(self._cur)
        return self

    def face(self, indices):
        self._cur[1].append(list(indices))

    def strip(self, left, right):
        """left/right 为等长 3D 点列；生成连接到地面的条带四边形。"""
        n = len(left)
        li = [self.v(*p) for p in left]
        ri = [self.v(*p) for p in right]
        for i in range(n - 1):
            self.face([li[i], li[i + 1], ri[i + 1], ri[i]])

    def polygon(self, points):
        ids = [self.v(*p) for p in points]
        self.face(ids)

    def cylinder(self, x, y, z0, radius, height, segments=16):
        """竖直圆柱：底面高度 z0、顶面 z0+height，圆心 (x, y)、半径 radius。"""
        bot, top = [], []
        for k in range(segments):
            a = 2 * math.pi * k / segments
            px, py = x + radius * math.cos(a), y + radius * math.sin(a)
            bot.append(self.v(px, py, z0))
            top.append(self.v(px, py, z0 + height))
        for k in range(segments):
            j = (k + 1) % segments
            self.face([bot[k], bot[j], top[j], top[k]])
        self.face(top)
        self.face(list(reversed(bot)))

    def arc_strip(self, center, r_outer, r_inner, a0, a1, direction, height=0.0,
                  steps=None):
        """把解析圆弧采样成条带；direction=ccw/cw 决定角度走向。
        outline 的圆弧在 xy 平面、center=[cx, cy]，高度恒为 height。"""
        delta = (a1 - a0) % (2 * math.pi) if direction == "ccw" else (a0 - a1) % (2 * math.pi)
        if delta <= 1e-9:
            delta = 2 * math.pi
        nseg = steps or max(8, int(math.ceil(math.degrees(delta) / 1.5)))
        sign = 1 if direction == "ccw" else -1
        cx, cy = center
        outer, inner = [], []
        for k in range(nseg + 1):
            a = a0 + sign * delta * k / nseg
            outer.append([cx + r_outer * math.cos(a), cy + r_outer * math.sin(a), height])
            inner.append([cx + r_inner * math.cos(a), cy + r_inner * math.sin(a), height])
        self.strip(outer, inner)

    def render(self, header):
        out = [header]
        out += ["v %.6f %.6f %.6f" % p for p in self.verts]
        for name, faces in self.groups:
            out.append("o " + name)
            for f in faces:
                out.append("f " + " ".join(str(i) for i in f))
        return "\n".join(out) + "\n"


def build(key, proj):
    w = ObjWriter()
    g = proj["ground"]
    w.group(key + "_Ground")
    if g["type"] == "strip":
        w.strip(g["left"], g["right"])
    else:
        w.polygon(g["points"])

    # 标线：left/right 是 outline 算好的 3D 点列（已含坡面 z 与 0.01 抬高）
    for ln in proj.get("lines", []):
        w.group(key + "_" + ln["id"])
        w.strip(ln["left"], ln["right"])

    # 立体桩杆（坡道）：按 outline 的 poles 生成，object 名与既有白模一致
    for pole in proj.get("poles", []):
        w.group(key + "_" + pole["id"])
        w.cylinder(pole["x"], pole["y"], pole["z"], pole["radius"], pole["height"])

    # 圆弧（曲线）：用解析内外半径采样成路面边界条带
    for arc in proj.get("arcs", []):
        w.group(key + "_" + arc["id"])
        w.arc_strip(arc["center"], arc["outerRadius"], arc["innerRadius"],
                    arc["startAngle"], arc["endAngle"], arc["direction"], 0.0)

    header = (
        "# Field white-box: %s, ground + lines only, unit = meter\n"
        "# Generated from outline/outline.json by scripts/build_field_obj.py\n"
        "# Axis: +X = car heading, +Y = up (ground Y=0), +Z = −2D y (left = −Z)\n"
        "# Source tracks/%s.json bbox = %s\n"
    ) % (key, key, json.dumps(proj.get("_bbox", {}), ensure_ascii=False))
    return w.render(header), w


def main():
    doc = json.load(open(OUTLINE, encoding="utf-8"))
    os.makedirs(MODEL_DIR, exist_ok=True)
    tracks = {}
    for key in PROJECTS:
        tp = os.path.join(ROOT, "tracks", key + ".json")
        tracks[key] = json.load(open(tp, encoding="utf-8"))["bbox"]

    report = []
    for key in PROJECTS:
        proj = doc["projects"][key]
        proj["_bbox"] = tracks[key]
        text, w = build(key, proj)
        path = os.path.join(MODEL_DIR, key + ".obj")
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        xs = [p[0] for p in w.verts]
        ys = [p[1] for p in w.verts]
        zs = [p[2] for p in w.verts]
        bb = tracks[key]
        report.append(
            "%-12s verts=%4d faces=%4d | OBJ X[%.4f,%.4f] Y[%.4f,%.4f] Z[%.4f,%.4f] "
            "| track bbox x[%.4f,%.4f] y[%.4f,%.4f]"
            % (key, len(w.verts), sum(len(f) for _, f in w.groups),
               min(xs), max(xs), min(ys), max(ys), min(zs), max(zs),
               bb["x0"], bb["x1"], bb["y0"], bb["y1"])
        )
    print("生成完成：")
    for r in report:
        print("  " + r)


if __name__ == "__main__":
    main()
