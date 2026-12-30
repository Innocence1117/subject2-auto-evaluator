/**
 * 判定命令行入口 —— 不需要浏览器、不需要显卡。
 *
 *   node cli/judge.ts <track> <trajectory>              # JSON 报告（短格式）
 *   node cli/judge.ts <track> <trajectory> --full       # 附带每条违规的完整证据
 *   node cli/judge.ts <track> <trajectory> --out r.json # 同时写文件
 *
 * 要求 Node ≥ 22.18（原生支持直接运行 .ts）。
 * 报告是给"复核的人"看的，所以除了结论，还要能回答：
 *   哪条规则、在哪一秒、哪个部位、哪条线/哪个库、差多少、扣几分。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { judge, VEHICLE } from "../src/judge/engine.ts";
import { buildPhases, completionTime } from "../src/judge/state.ts";
import type { Pose, TrackLike } from "../src/judge/types.ts";

interface TrajectoryFile {
  caseId: string;
  project: string;
  dt?: number;
  frames: Array<{ t?: number; x: number; y: number; theta: number; v?: number; delta?: number; signal?: "left" | "right" | "none"; frontWheelDeg?: number }>;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch (e) {
    throw new Error(`读不了 ${path}：${(e as Error).message}`);
  }
}

function main(argv: string[]): number {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const args = argv.filter((a) => !a.startsWith("--"));
  const full = flags.has("--full") || flags.has("--cost") || flags.has("-f");
  const outIdx = argv.indexOf("--out");
  const outPath = outIdx >= 0 ? argv[outIdx + 1] : null;

  if (args.length < 2) {
    console.error("用法：node cli/judge.ts <track.json> <trajectory.json> [--full] [--out <报告.json>]");
    return 2;
  }

  const [trackPath, trajPath] = args;
  const track = readJson(trackPath) as TrackLike & { project: string };
  const traj = readJson(trajPath) as TrajectoryFile;

  if (track.project !== traj.project) {
    console.error(`项目不匹配：track=${track.project} trajectory=${traj.project}`);
    return 2;
  }

  const dt = traj.dt ?? 1 / 20;
  const frames: Pose[] = traj.frames.map((f, i) => ({
    t: f.t ?? i * dt,
    x: f.x,
    y: f.y,
    theta: f.theta,
    v: f.v,
    ...(f.delta !== undefined ? { delta: f.delta } : {}),
    ...(f.signal !== undefined ? { signal: f.signal } : {}),
    ...(f.frontWheelDeg !== undefined ? { frontWheelDeg: f.frontWheelDeg } : {}),
  }));

  const result = judge(track, frames);
  const phases = buildPhases(frames, track, { vehicle: VEHICLE });
  const completion = completionTime(phases, track);

  const byRule: Record<string, number> = {};
  let deducted = 0;
  for (const v of result.violations) {
    byRule[v.ruleId] = (byRule[v.ruleId] ?? 0) + 1;
    deducted += v.points ?? 0;
  }

  const short = result.violations.map((v) => ({
    ruleId: v.ruleId,
    tStart: v.tStart,
    tEnd: v.tEnd,
    lineId: v.lineId,
    part: v.part,
    penetration: v.penetration,
    ...(v.points !== undefined ? { points: v.points } : {}),
    ...(v.timing ? { timing: v.timing } : {}),
  }));

  const report = {
    meta: {
      caseId: traj.caseId,
      project: track.project,
      vehicle: "C1-新桑塔纳",
      judgeVersion: "0.3.0",
      frames: frames.length,
      dt,
    },
    result: {
      verdict: result.verdict,
      score: result.score,
      passLine: 80,
      failReason: result.failReason ?? null,
    },
    summary: {
      violationCount: result.violations.length,
      byRule,
      deducted,
      // 完成时刻：两库倒库取最后一次出库；拿不到就是 null（报告里要能看出来）
      completionTime: completion,
      phaseCount: phases.transitions.length,
    },
    phases: phases.transitions.map((x) => ({
      from: x.from,
      to: x.to,
      t: x.t,
      ...(x.libId ? { libId: x.libId } : {}),
      reason: x.reason,
    })),
    violations: full ? result.violations : short,
  };

  const text = JSON.stringify(report, null, 2) + "\n";
  process.stdout.write(text);
  if (outPath) {
    writeFileSync(outPath, text, "utf-8");
    console.error(`报告已写入 ${outPath}`);
  }
  return 0; // 判定结论不是进程错误
}

process.exit(main(process.argv.slice(2)));
