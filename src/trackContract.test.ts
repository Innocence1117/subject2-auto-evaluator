/**
 * 场地数据一致性测试 —— "单一真相源"的守卫。
 *
 * 两件事：
 *  1. 每个 `tracks/*.json` 都通过 zod 校验（字段写错立刻红）；
 *  2. 每个文件的 `bbox` 与它的**几何来源**对得上——
 *     倒库 / 侧方 → `models/场地白模.obj` 的实测包围盒
 *     坡道 / 曲线 / 直角 → `outline/outline.json` 的轮廓包围盒
 *
 * 为什么需要第 2 条：JSON 和模型是两处维护的。没有这条测试，改了一边忘了另一边，
 * 表现是"画面上车轮压线、判定说没压"，而这种错不会自己报警。
 */

import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { TrackSchema, type Track } from "./trackSchema";

const TOL = 0.02; // 2cm：手抄 4 位小数，留一点余量

const TRACK_DIR = "tracks";
const MODEL_OBJ = "models/场地白模.obj";
const OUTLINE = "outline/outline.json";

/** 每个项目在模型 OBJ 里对应的 object 名前缀 */
const MODEL_PREFIX: Record<string, string[]> = {
  reverse_park: ["Garage", "LaneFar", "LaneSide"],
  parallel_park: ["Spot", "LaneOuter", "LaneEnd"],
};

type Box = { x0: number; y0: number; x1: number; y1: number };

function loadTracks(): Array<[string, Track]> {
  return readdirSync(TRACK_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const raw = JSON.parse(readFileSync(`${TRACK_DIR}/${f}`, "utf-8"));
      return [f, TrackSchema.parse(raw)] as [string, Track];
    });
}

/** 解析 OBJ：按面索引回溯顶点，得到每个 object 的包围盒（2D 约定 y = -z） */
function objBoxes(prefixes: string[]): Box {
  const text = readFileSync(MODEL_OBJ, "utf-8");
  const verts: Array<[number, number, number]> = [];
  const objects: Record<string, Set<number>> = {};
  let current: string | null = null;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("v ")) {
      const p = line.split(/\s+/);
      verts.push([Number(p[1]), Number(p[2]), Number(p[3])]);
    } else if (line.startsWith("o ")) {
      current = line.slice(2).trim();
      objects[current] ??= new Set();
    } else if (line.startsWith("f ") && current) {
      for (const token of line.split(/\s+/).slice(1)) {
        const i = Number(token.split("/")[0]);
        objects[current].add(i > 0 ? i - 1 : verts.length + i);
      }
    }
  }

  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [name, idxs] of Object.entries(objects)) {
    if (!prefixes.some((p) => name.startsWith(p))) continue;
    for (const i of idxs) {
      const v = verts[i];
      if (!v) continue;
      const x = v[0];
      const y = -v[2]; // 3D z → 2D y
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
    }
  }
  return box;
}

/** outline 里某个项目所有点（线 / 弧 / 桩杆）的包围盒 */
function outlineBox(project: string): Box {
  const o = JSON.parse(readFileSync(OUTLINE, "utf-8"));
  const p = o.projects[project];
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const push = (x: number, y: number) => {
    box.x0 = Math.min(box.x0, x);
    box.x1 = Math.max(box.x1, x);
    box.y0 = Math.min(box.y0, y);
    box.y1 = Math.max(box.y1, y);
  };
  for (const line of p.lines ?? []) {
    for (const pt of [...line.left, ...line.right]) push(pt[0], pt[1]);
  }
  for (const pole of p.poles ?? []) push(pole.x, pole.y);
  return box;
}

const near = (a: number, b: number) => Math.abs(a - b) <= TOL;

describe("场地数据一致性（单一真相源）", () => {
  const tracks = loadTracks().map(([f, t]) => ({ file: f, track: t }));

  it("五个项目齐了", () => {
    expect(tracks).toHaveLength(5);
    const names = tracks.map((t) => t.track.project).sort();
    expect(names).toEqual(
      ["hill_start", "parallel_park", "reverse_park", "right_angle", "s_curve"].sort(),
    );
  });

  for (const { file, track } of tracks) {
    describe(file, () => {
      // 只有「手写」的两个项目需要和模型比对：
      // 倒库 / 侧方的 JSON 是按 OBJ 实测坐标手抄的，两处独立维护，会走样。
      // 坡道 / 曲线 / 直角由 scripts/build_tracks.py 从 outline.json 直接生成，
      // 与源数据同源，比对只会引入"中心线 vs 外沿"这类口径噪声。
      if (MODEL_PREFIX[track.project]) {
        it("bbox 与 models/场地白模.obj 的实测范围对得上", () => {
          // **bbox 的口径是「外沿」**（含标线宽），与模型的实测包围盒同源、直接相等。
          // 2026-12-12 陈林楠把线宽从 3cm 改到 15cm 时把 bbox 一起改成外沿，这条才对得上。
          // 与之相对：`regions[].polygon`（判定用的区域）仍按**中心线**给，
          // 两者差半个线宽 —— 下面那条测试专门守这个差。
          const src = objBoxes(MODEL_PREFIX[track.project]);
          const b = track.bbox;
          expect(near(b.x0, src.x0) && near(b.x1, src.x1),
            `x: json=${b.x0}..${b.x1} model=${src.x0}..${src.x1}`).toBe(true);
          expect(near(b.y0, src.y0) && near(b.y1, src.y1),
            `y: json=${b.y0}..${b.y1} model=${src.y0}..${src.y1}`).toBe(true);
        });

        it("bbox 按外沿、zone 按中心线，两者差半个线宽（口径别混）", () => {
          const zone = track.regions.find((r) => r.tags.includes("zone"));
          if (!zone) return;
          const half = Math.max(...track.lines.map((l) => l.width)) / 2;
          const zx = zone.polygon.map((p) => p[0]);
          const zy = zone.polygon.map((p) => p[1]);
          // bbox 比 zone 每边多出半个线宽；容差仍是 2cm
          expect(near(Math.min(...zx) - half, track.bbox.x0), "zone.x0 − half ≠ bbox.x0").toBe(true);
          expect(near(Math.max(...zx) + half, track.bbox.x1), "zone.x1 + half ≠ bbox.x1").toBe(true);
          expect(near(Math.min(...zy) - half, track.bbox.y0), "zone.y0 − half ≠ bbox.y0").toBe(true);
          expect(near(Math.max(...zy) + half, track.bbox.y1), "zone.y1 + half ≠ bbox.y1").toBe(true);
        });
      } else {
        it("bbox 是有限值（自动生成，与 outline 同源）", () => {
          for (const v of Object.values(track.bbox)) expect(Number.isFinite(v)).toBe(true);
        });
      }

      it("坡道必须有 slope 字段（否则 R09 的沿坡距离算不对）", () => {
        if (track.project !== "hill_start") return;
        expect(track.slope).toBeTruthy();
        expect(track.slope!.grade).toBeCloseTo(0.1, 6);
        // 水平投影 + 竖向升高 = 斜长
        const hyp = Math.hypot(track.slope!.horizontalRun, track.slope!.rise);
        expect(Math.abs(hyp - track.slope!.slopeLength)).toBeLessThan(0.01);
      });

      it("曲线只用 arcs 判定，lines 不得参与", () => {
        if (track.project !== "s_curve") return;
        expect(track.arcs.length).toBeGreaterThan(0);
        expect(track.lines.every((l) => l.judge === "none")).toBe(true);
      });

      it("每条 line 的法向合法（单位向量或 0）", () => {
        for (const l of track.lines) {
          const len = Math.hypot(l.insideNormal[0], l.insideNormal[1]);
          expect(len === 0 || Math.abs(len - 1) < 1e-6, `${l.id} 法向长度 ${len}`).toBe(true);
        }
      });

      it("已知问题已登记（不阻塞 CI，仅提示）", () => {
        for (const q of track.openQuestions ?? []) console.warn(`[${file}] ${q}`);
      });
    });
  }
});

/**
 * 直角转弯：L 形的两条判断线必须拆成 4 段。
 *
 * 2026-12-11 补。以前 `scripts/build_tracks.py` 的 `to_field_line()` 只取折线首尾点，
 * 把 L 形压成了对角线——四条边变成两条斜线，R02 会沿"不存在的对角线"判压线，
 * 弯道里正常行驶也可能被误判。这条测试的作用是：以后任何人再把折线压平，CI 立刻红。
 */
describe("right_angle：L 形边必须拆成段", () => {
  const track = JSON.parse(readFileSync("tracks/right_angle.json", "utf-8")) as Track;
  const zone = track.regions.find((r) => r.tags.includes("zone"))!;
  const wheel = track.lines.filter((l) => l.judge === "wheel");

  const segDistance = (p: [number, number], a: [number, number], b: [number, number]) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  };
  const boundaryDistance = (p: [number, number]) => {
    let best = Infinity;
    for (let i = 0; i < zone.polygon.length; i++) {
      const a = zone.polygon[i];
      const b = zone.polygon[(i + 1) % zone.polygon.length];
      best = Math.min(best, segDistance(p, a as [number, number], b as [number, number]));
    }
    return best;
  };

  it("四条边，且每条都是水平或垂直的一段（不出现斜线）", () => {
    expect(wheel).toHaveLength(4);
    for (const l of wheel) {
      const horizontal = Math.abs(l.a[1] - l.b[1]) < 1e-9;
      const vertical = Math.abs(l.a[0] - l.b[0]) < 1e-9;
      expect(horizontal || vertical, `${l.id} 是斜线 ${JSON.stringify(l.a)}→${JSON.stringify(l.b)}`).toBe(true);
    }
  });

  it("两端点与中点在场地边界上（对角线会被这条抓住）", () => {
    for (const l of wheel) {
      const mid: [number, number] = [(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2];
      for (const p of [l.a, l.b, mid]) {
        const d = boundaryDistance(p as [number, number]);
        expect(d, `${l.id} 的点 ${JSON.stringify(p)} 离场地边界 ${d.toFixed(3)} m`).toBeLessThan(0.01);
      }
    }
  });

  it("每条边长度对得上：外缘两段各 L，内缘两段各 L−W（对角线会短 5.8 m）", () => {
    const L = track.corner!.approachLength!; // 直段长，6.8
    // 路宽 W：内缘底边的 y（zone 里内角那两个点的纵坐标）
    const W = Math.max(...zone.polygon.map((p) => p[1] as number).filter((y) => y < L - 1e-9));
    const lengths = wheel.map((l) => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1])).sort((a, b) => b - a);
    expect(lengths[0]).toBeCloseTo(L, 6); // 外缘竖边
    expect(lengths[1]).toBeCloseTo(L, 6); // 外缘横边
    expect(lengths[2]).toBeCloseTo(L - W, 6); // 内缘竖边
    expect(lengths[3]).toBeCloseTo(L - W, 6); // 内缘横边
    // 压成对角线时总长只有 2×L×√2/… ≈ 14.1，会掉进这里
    expect(lengths.reduce((a, b) => a + b, 0)).toBeCloseTo(2 * L + 2 * (L - W), 6);
  });

  it("法向指向场内：中点沿法向走 10cm 仍在场地内", () => {
    for (const l of wheel) {
      const mid: [number, number] = [(l.a[0] + l.b[0]) / 2, (l.a[1] + l.b[1]) / 2];
      const probe: [number, number] = [
        mid[0] + l.insideNormal[0] * 0.1,
        mid[1] + l.insideNormal[1] * 0.1,
      ];
      // 射线法判点是否在多边形内
      let inside = false;
      for (let i = 0, j = zone.polygon.length - 1; i < zone.polygon.length; j = i++) {
        const [xi, yi] = zone.polygon[i];
        const [xj, yj] = zone.polygon[j];
        if (yi > probe[1] !== yj > probe[1] && probe[0] < ((xj - xi) * (probe[1] - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      expect(inside, `${l.id} 的法向指向场外`).toBe(true);
    }
  });
});

/**
 * 曲线：圆弧的 a0 → a1 是**带符号**的扫角。
 * s_curve 的 arc2 是顺时针（a0 > a1），判定实现不能默认按逆时针解释
 * ——王梓钰 12-11 复核时提醒的坑。
 */
describe("s_curve：圆弧扫角带符号", () => {
  const track = JSON.parse(readFileSync("tracks/s_curve.json", "utf-8")) as Track;

  it("arc1 逆时针 +135°，arc2 顺时针 −135°", () => {
    expect(track.arcs).toHaveLength(2);
    const [a1, a2] = track.arcs;
    expect(a1.a1 - a1.a0).toBeCloseTo((3 / 8) * 2 * Math.PI, 5);
    expect(a2.a1 - a2.a0).toBeCloseTo((-3 / 8) * 2 * Math.PI, 5);
  });
});
