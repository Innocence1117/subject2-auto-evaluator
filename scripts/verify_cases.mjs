// 用 node 复现 r01.test.ts 的断言，验证 expected.json 与引擎输出一致
import { readFileSync } from "node:fs";
const load = p => JSON.parse(readFileSync(p, "utf-8"));
const { judge } = await import("../src/judge/engine.ts");

let pass = 0, fail = 0;
const ok = (m, c, d="") => { if (c) { pass++; console.log("  ✓ " + m); } else { fail++; console.log("  ✗ " + m + " " + d); } };

for (const id of ["RP-BODY-01", "RP-STD-01", "RP-TIME-01", "RP-NOTIN-01", "RP-ORD-01", "RP-STOP-01", "PP-STD-01", "PP-BODY-01", "PP-WHEEL-01", "PP-TOUCH-01", "PP-STOP-01", "PP-TIME-01", "PP-SIG-01", "SC-STD-01", "SC-PENL-01", "SC-PENR-01", "RA-STD-01", "RA-PENI-01", "RA-PENO-01", "PP-EXIT-01", "HS-STD-01", "HS-FIX-01", "HS-SIDE-01", "HS-ROLL-01", "HS-TIME-01", "HS-STOP-01", "SC-STOP-01", "SC-EDGE-01", "SC-SUS-01", "RA-SIG-01", "RA-SIG-02", "RA-STOP-01"]) {
  const traj = load(`cases/${id}/trajectory.json`);
  const exp = load(`cases/${id}/expected.json`);
  const track = load(`tracks/${exp.project}.json`);
  const frames = traj.frames.map((f, i) => ({ t: f.t ?? i * (traj.dt ?? 0.05), x: f.x, y: f.y, theta: f.theta, v: f.v, ...(f.delta !== undefined ? { delta: f.delta } : {}), ...(f.signal !== undefined ? { signal: f.signal } : {}), ...(f.frontWheelDeg !== undefined ? { frontWheelDeg: f.frontWheelDeg } : {}) }));
  const r = judge(track, frames);
  console.log(`\n== ${id}`);
  ok("结论一致", r.verdict === exp.verdict, `got=${r.verdict} want=${exp.verdict}`);
  if (typeof exp.score === "number") ok(`分数=${exp.score}`, r.score === exp.score, `got=${r.score}`);
  ok("违规条数一致", r.violations.length === exp.violations.length, `got=${r.violations.length}`);
  exp.violations.forEach((w, i) => {
    const g = r.violations[i];
    if (!g) return;
    ok(`ruleId=${w.ruleId}`, g.ruleId === w.ruleId);
    if (w.lineId) ok(`lineId=${w.lineId}`, g.lineId === w.lineId, `got=${g.lineId}`);
    if (w.tStart !== undefined) ok(`tStart≈${w.tStart}`, Math.abs(g.tStart - w.tStart) <= (exp.tolerance?.tStart ?? 0.1), `got=${g.tStart}`);
    if (w.penetration !== undefined) ok(`penetration≈${w.penetration}`, Math.abs(g.penetration - w.penetration) <= (exp.tolerance?.penetration ?? 0.02), `got=${g.penetration}`);
  });
  ok("标注人已署名", !!exp.labeledBy);
}
console.log(`\n通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
