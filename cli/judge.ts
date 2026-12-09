/**
 * 判定命令行入口 —— 不需要浏览器、不需要显卡。
 *
 *   node cli/judge.ts tracks/reverse_park.json cases/RP-BODY-01/trajectory.json
 *   node cli/judge.ts <track> <trajectory> --cost          # 附带逐条证据
 *
 * 要求 Node ≥ 22.18（原生支持直接运行 .ts）。
 * 输出：一份 JSON 判定报告，可被 CI / 报告页直接消费。
 */

import { readFileSync } from "node:fs";
import { judge, VEHICLE } from "../src/judge/engine.ts";
import type { Pose } from "../src/judge/types.ts";

interface TrajectoryFile {
  caseId: string;
  project: string;
  dt?: number;
  frames: Array<{ t?: number; x: number; y: number; theta: number; v?: number }>;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch (e) {
    throw new Error(`读不了 ${path}：${(e as Error).message}`);
  }
}

function main(argv: string[]): number {
  const args = argv.filter((a) => !a.startsWith("--"));
  const showCost = argv.includes("--cost");
  if (args.length < 2) {
    console.error("用法：node cli/judge.ts <track.json> <trajectory.json> [--cost]");
    return 2;
  }

  const [trackPath, trajPath] = args;
  const track = readJson(trackPath) as { project: string; lines: unknown[] };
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
  }));

  const result = judge(track as never, frames);

  const report = {
    meta: {
      caseId: traj.caseId,
      project: track.project,
      vehicle: "C1-新桑塔纳",
      judgeVersion: "0.1.0",
      frames: frames.length,
      dt,
    },
    result: {
      verdict: result.verdict,
      score: result.score,
      passLine: 80,
      failReason: result.failReason ?? null,
    },
    violations: showCost
      ? result.violations
      : result.violations.map((v) => ({
          ruleId: v.ruleId,
          tStart: v.tStart,
          tEnd: v.tEnd,
          penetration: v.penetration,
          part: v.part,
          lineId: v.lineId,
          // 时序证据（R04）不能在这层丢掉，否则报告只剩一个 ruleId
          timing: v.timing ?? null,
        })),
  };

  console.log(JSON.stringify(report, null, 2));
  return result.verdict === "fail" ? 0 : 0; // 判定结论不是进程错误
}

process.exit(main(process.argv.slice(2)));
