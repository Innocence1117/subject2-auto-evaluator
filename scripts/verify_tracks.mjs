// 校验 tracks/*.json 与其几何来源一致（node 直接跑，不依赖 vitest）
import { readFileSync, readdirSync } from "node:fs";
const TOL = 0.02;
const files = readdirSync("tracks").filter(f => f.endsWith(".json"));

function objBoxes(prefixes) {
  const text = readFileSync("models/场地白模.obj", "utf-8");
  const verts = [], objects = {}; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("v ")) { const p = line.split(/\s+/); verts.push([+p[1], +p[2], +p[3]]); }
    else if (line.startsWith("o ")) { cur = line.slice(2).trim(); objects[cur] ??= new Set(); }
    else if (line.startsWith("f ") && cur) {
      for (const t of line.split(/\s+/).slice(1)) { const i = +t.split("/")[0]; objects[cur].add(i > 0 ? i - 1 : verts.length + i); }
    }
  }
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [n, ix] of Object.entries(objects)) {
    if (!prefixes.some(p => n.startsWith(p))) continue;
    for (const i of ix) { const v = verts[i]; if (!v) continue;
      const x = v[0], y = -v[2];
      b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x);
      b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); }
  }
  return b;
}

function outlineBox(project) {
  const o = JSON.parse(readFileSync("outline/outline.json", "utf-8"));
  const p = o.projects[project];
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const push = (x, y) => { b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); };
  for (const l of p.lines ?? []) for (const pt of [...l.left, ...l.right]) push(pt[0], pt[1]);
  for (const pole of p.poles ?? []) push(pole.x, pole.y);
  return b;
}

const MODEL_PREFIX = {
  reverse_park: ["Garage", "LaneFar", "LaneSide"],
  parallel_park: ["Spot", "LaneOuter", "LaneEnd"],
};

let pass = 0, fail = 0;
for (const f of files) {
  const t = JSON.parse(readFileSync(`tracks/${f}`, "utf-8"));
  const prefixes = MODEL_PREFIX[t.project];
  const b = t.bbox;
  if (!prefixes) {
    const finite = Object.values(b).every(Number.isFinite);
    if (finite) pass++; else fail++;
    console.log(`${finite ? "✓" : "✗"} ${f.padEnd(20)} 自动生成，bbox 有限；lines=${t.lines.length} arcs=${t.arcs.length}`);
    continue;
  }
  const src = objBoxes(prefixes);
  const okx = Math.abs(b.x0 - src.x0) <= TOL && Math.abs(b.x1 - src.x1) <= TOL;
  const oky = Math.abs(b.y0 - src.y0) <= TOL && Math.abs(b.y1 - src.y1) <= TOL;
  if (okx && oky) pass++; else fail++;
  console.log(`${okx && oky ? "✓" : "✗"} ${f.padEnd(20)} json=(${b.x0},${b.y0})..(${b.x1},${b.y1})  src=(${src.x0.toFixed(2)},${src.y0.toFixed(2)})..(${src.x1.toFixed(2)},${src.y1.toFixed(2)})`);

  const bad = t.lines.filter(l => { const L = Math.hypot(l.insideNormal[0], l.insideNormal[1]); return !(L === 0 || Math.abs(L - 1) < 1e-6); });
  if (bad.length) { console.log("   ✗ 法向非法:", bad.map(l => l.id)); fail++; }

  if (t.project === "hill_start") {
    const s = t.slope, hyp = Math.hypot(s.horizontalRun, s.rise);
    const ok = Math.abs(hyp - s.slopeLength) < 0.01;
    console.log(`   坡道 slope: grade=${s.grade}, 斜长校验 ${ok ? "✓" : "✗"} (${hyp.toFixed(3)} vs ${s.slopeLength})`);
    if (!ok) fail++;
  }
  if (t.project === "s_curve") {
    const okLines = t.lines.every(l => l.judge === "none");
    console.log(`   曲线 lines 不参与判定: ${okLines ? "✓" : "✗"}；arcs=${t.arcs.length}`);
    if (!okLines) fail++;
  }
}
console.log(`\n通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
