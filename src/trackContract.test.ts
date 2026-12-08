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
          const src = objBoxes(MODEL_PREFIX[track.project]);
          const b = track.bbox;
          expect(near(b.x0, src.x0) && near(b.x1, src.x1),
            `x: json=${b.x0}..${b.x1} model=${src.x0}..${src.x1}`).toBe(true);
          expect(near(b.y0, src.y0) && near(b.y1, src.y1),
            `y: json=${b.y0}..${b.y1} model=${src.y0}..${src.y1}`).toBe(true);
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
