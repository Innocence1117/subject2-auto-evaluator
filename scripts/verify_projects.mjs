// 五项目冒烟：每份 track 各跑一条最短轨迹，确认「能判定、不崩、结论在预期内」。
//
//   node scripts/verify_projects.mjs
//
// 这不是用例（用例在 cases/，逐条人工标注）。冒烟只回答一个问题：
// **五份 track 拿去判定，会不会崩、会不会给出明显不对的结论。**
// 所以每个项目只需要一条"能开过去"的轨迹；结论与预期不符就直接非零退出。
//
// 两条纪律：
//  1. 预期表是**钉住的真相**。侧方那条「已知问题」在 12-16 修掉
//     （spot_back 开口边改 none + R01 相位掩码）后，这一行从「fail / R01」改成「pass」——
//     改的时候你会在 diff 里看到；哪天再有别的项目变红，冒烟就会非零退出。
//  2. 轨迹全部由 spawn 推导、参数写死，可复现（不变量 I1）。
//
// 注：本文件是 .mjs（纯 JS），不要写 TS 类型语法 —— node 的类型擦除只作用于 .ts。
import { readFileSync } from "node:fs";

const { judge } = await import("../src/judge/engine.ts");

const load = (p) => JSON.parse(readFileSync(p, "utf-8"));
const DT = 0.1;

const round = (x, n = 4) => {
  const k = 10 ** n;
  return Math.round(x * k) / k;
};

/** 从 spawn 起沿车头方向直行；drift 是每米横移量（m/m），默认 0 */
function straight(track, seconds, speed, drift = 0) {
  const s = track.spawn;
  const frames = [];
  const n = Math.round(seconds / DT);
  for (let i = 0; i <= n; i++) {
    const d = speed * i * DT;
    frames.push({
      t: round(i * DT, 3),
      x: round(s.x + Math.cos(s.theta) * d, 4),
      y: round(s.y + Math.sin(s.theta) * d + drift * d, 4),
      theta: s.theta,
      v: speed,
    });
  }
  return frames;
}

/** 用例轨迹 → 帧序列。倒库直接用已有用例，别自己造一条假轨迹骗过自己 */
function fromCase(caseId) {
  const traj = load(`cases/${caseId}/trajectory.json`);
  const dt = traj.dt ?? 1 / 20;
  return traj.frames.map((f, i) => ({
    t: f.t ?? i * dt,
    x: f.x,
    y: f.y,
    theta: f.theta,
    v: f.v,
  }));
}

/**
 * 预期表。字段：
 *   project  项目 id（= tracks/<id>.json）
 *   source   轨迹从哪来（报告里要能追溯）
 *   frames   track → 帧序列
 *   verdict  期望结论
 *   ruleIds  期望的违规 ruleId（排序后逐项比较；空数组 = 不该有任何违规）
 *   known    已知问题：不是"忽略"，而是"当前已知会这样，原因写在这"
 */
const EXPECT = [
  {
    project: "reverse_park",
    source: 'cases/RP-STD-01（已有的"该过"对照组，真入库）',
    frames: () => fromCase("RP-STD-01"),
    verdict: "pass",
    ruleIds: [],
  },
  {
    project: "parallel_park",
    source: "合成：从 spawn 沿 +x 直行 1.0 m（车在车道里的最小动作）",
    frames: (t) => straight(t, 1.25, 0.8),
    verdict: "pass",
    ruleIds: [],
    // 12-16 收掉的老已知问题：spot_back 是开口边（judge 改 none）+ R01 相位掩码
    // （APPROACH 全部不判）。两条都在 tracks/parallel_park.json 里，见 phases.md §3。
  },
  {
    project: "hill_start",
    source: "合成：从 spawn 沿 +x 上坡 8 m（1.6 m/s × 5 s）",
    frames: (t) => straight(t, 5, 1.6),
    verdict: "pass",
    ruleIds: [],
  },
  {
    project: "s_curve",
    source: "合成：从 spawn 沿 +x 直行 8 m（不沿弯道走 —— 2026-12-17 R02 上线后会判压线）",
    frames: (t) => straight(t, 5, 1.6),
    verdict: "fail",
    ruleIds: ["R02", "R02", "R02", "R02"], // 4 个轮都压出 arc1 外沿
  },
  {
    project: "right_angle",
    source: "合成：从 spawn 沿 +x 直行 8 m（不拐弯 —— 2026-12-17 R02 上线后会判压线）",
    frames: (t) => straight(t, 5, 1.6),
    verdict: "fail",
    ruleIds: ["R02", "R02", "R02", "R02", "R02", "R02"], // 出弯的 6 处轮-线组合
  },
];

const displayWidth = (s) => [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x1100 ? 2 : 1), 0);
const pad = (s, w) => String(s) + " ".repeat(Math.max(0, w - displayWidth(String(s))));

let failed = 0;
let known = 0;
const rows = [];

for (const e of EXPECT) {
  const track = load(`tracks/${e.project}.json`);
  const frames = e.frames(track);
  let verdict = "—";
  let got = [];
  let lines = [];
  let note = "";

  try {
    const result = judge(track, frames);
    verdict = result.verdict;
    got = result.violations.map((v) => v.ruleId).sort();
    lines = result.violations.map((v) => `${v.ruleId}@${v.lineId}`);
    const want = [...e.ruleIds].sort();
    const ok = verdict === e.verdict && JSON.stringify(got) === JSON.stringify(want);
    if (ok) {
      note = e.known ? "⚠ 已知问题" : "✅";
      if (e.known) known++;
    } else {
      note = `❌ 期望 ${e.verdict} [${want.join(",") || "无"}]，实际 ${verdict} [${got.join(",") || "无"}]`;
      failed++;
    }
  } catch (err) {
    note = `❌ 抛异常：${err.message}`;
    failed++;
  }

  rows.push([pad(e.project, 14), pad(frames.length, 6), pad(verdict, 5), pad(got.join(",") || "—", 10), note].join(""));
  rows.push(`  └ 轨迹：${e.source}`);
  if (lines.length > 0) rows.push(`  └ 违规：${lines.join("、")}`);
  if (e.known && note.startsWith("⚠")) rows.push(`  └ 已知：${e.known}`);
}

console.log("五项目冒烟（每份 track 一条最短轨迹，验「能判定、不崩、结论在预期内」）\n");
console.log([pad("项目", 14), pad("帧数", 6), pad("结论", 5), pad("违规", 10), "判定"].join(""));
console.log("-".repeat(80));
for (const r of rows) console.log(r);
console.log();
console.log(`共 ${EXPECT.length} 个项目：${EXPECT.length - failed - known} 通过、${known} 已知问题、${failed} 不符预期`);

if (failed > 0) {
  console.log("\n不符预期的项目会让本脚本以非零退出 —— 要么代码坏了，要么预期表该更新了。");
  process.exit(1);
}
