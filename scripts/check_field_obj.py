# -*- coding: utf-8 -*-
"""
尺寸一致性自检：三个场地 OBJ 的【地面 object】包围盒必须等于 tracks/*.json 的 bbox。

为什么看地面 object 而不是整体 box：标线画在边界线上，外缘会各超出半个线宽
（坡道/直角 0.15/2=0.075），这是物理真实且既有 OBJ 也如此；地面才是场地尺寸真相。

用法：
  python scripts/check_field_obj.py
退出码：全部一致 0，否则 1（可直接进 CI）。
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOL = 0.001
PROJECTS = ("hill_start", "s_curve", "right_angle")


def parse_obj(text):
    verts = []
    obj_idx = {}
    cur = None
    for raw in text.split("\n"):
        s = raw.strip()
        if s.startswith("v "):
            p = s.split()
            verts.append([float(p[1]), float(p[2]), float(p[3])])
        elif s.startswith("o "):
            cur = s[2:].strip()
            obj_idx.setdefault(cur, set())
        elif s.startswith("f ") and cur:
            for tok in s.split()[1:]:
                idx = int(tok.split("/")[0])
                obj_idx[cur].add(idx - 1 if idx > 0 else len(verts) + idx)
    return verts, obj_idx


def box_of(verts, idxs):
    pts = [verts[i] for i in idxs if 0 <= i < len(verts)]
    return [(min(p[a] for p in pts), max(p[a] for p in pts)) for a in range(3)]


def main():
    failed = 0
    print("尺寸一致性自检（地面 object vs tracks bbox，容差 %.3f m）\n" % TOL)
    print("%-12s %-6s %-22s %-22s %s" % ("项目", "轴", "OBJ 地面", "track bbox", "判定"))
    print("-" * 78)
    for key in PROJECTS:
        verts, obj_idx = parse_obj(open(os.path.join(ROOT, "models", key + ".obj"), encoding="utf-8").read())
        ground = key + "_Ground"
        if ground not in obj_idx:
            print("%-12s %s" % (key, "❌ 找不到 object " + ground))
            failed += 1
            continue
        b = box_of(verts, obj_idx[ground])
        t = json.load(open(os.path.join(ROOT, "tracks", key + ".json"), encoding="utf-8"))["bbox"]
        # OBJ: X=axis0, Z=axis2；docs/coords.md §1 规定 OBJ.z = −2D.y，故 Z 跟 −t.y1/−t.y0 比
        checks = [
            ("X", b[0][0], b[0][1], t["x0"], t["x1"]),
            ("Z", b[2][0], b[2][1], -t["y1"], -t["y0"]),
        ]
        for axis, o0, o1, t0, t1 in checks:
            ok = abs(o0 - t0) <= TOL and abs(o1 - t1) <= TOL
            print("%-12s %-6s [%8.4f,%8.4f]  [%8.4f,%8.4f]  %s"
                  % (key, axis, o0, o1, t0, t1, "✅" if ok else "❌"))
            if not ok:
                failed += 1
        # 坡道额外验坡面抬升高度 = rise
        if key == "hill_start":
            rise = json.load(open(os.path.join(ROOT, "tracks", key + ".json"), encoding="utf-8"))["slope"]["rise"]
            gy1 = b[1][1]
            ok = abs(gy1 - rise) <= TOL
            print("%-12s %-6s 地面最高Y=%8.4f  rise=%8.4f  %s"
                  % (key, "rise", gy1, rise, "✅" if ok else "❌"))
            if not ok:
                failed += 1
            # 坡道桩杆：防生成器漏建立体桩杆（会导致整体 Z 从 ±1.9 缩到 ±1.675）
            td = json.load(open(os.path.join(ROOT, "tracks", key + ".json"), encoding="utf-8"))
            for pole in td["poles"]:
                name = key + "_" + pole["id"]
                ok = name in obj_idx
                print("%-12s %-6s 桩杆 object %-30s %s" % (key, "poles", name, "✅" if ok else "❌"))
                if not ok:
                    failed += 1
            exp_z0 = min(-p["p"][1] - p["radius"] for p in td["poles"])
            exp_z1 = max(-p["p"][1] + p["radius"] for p in td["poles"])
            whole = box_of(verts, range(len(verts)))
            ok = abs(whole[2][0] - exp_z0) <= TOL and abs(whole[2][1] - exp_z1) <= TOL
            print("%-12s %-6s 整体Z[%8.4f,%8.4f] 期望[%8.4f,%8.4f]  %s"
                  % (key, "poles", whole[2][0], whole[2][1], exp_z0, exp_z1, "✅" if ok else "❌"))
            if not ok:
                failed += 1
    print("\n" + ("全部一致：3 个场地 OBJ 尺寸与 track.bbox 吻合。" if failed == 0
                  else "有 %d 项不一致。" % failed))
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
