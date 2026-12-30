/**
 * 判定引擎入口。
 *
 * 已接入 R01（车身出线）、R04（项目超时）、R06（未完全入位），其余规则按同一形状往里加：
 *   export function judgeRxx(frames, track, v, tol): Violation[]
 * 引擎只负责「跑规则 → 汇总 → 出结论」，不含任何几何细节。
 *
 * 不变量（coords.md §4）：
 *  I1 同一轨迹两次判定结果逐字段一致 —— 无随机数、无墙钟
 *  I3 不 import Three.js / DOM —— 所以本文件能在 node 里直接跑
 */

import { TOL } from "./geometry.ts";
import { judgeR01 } from "./rules/r01.ts";
import { judgeR04 } from "./rules/r04.ts";
import { judgeR06 } from "./rules/r06.ts";
import { buildPhases, completionTime } from "./state.ts";
import { judgeR05 } from "./rules/r05.ts";
import { judgeR03 } from "./rules/r03.ts";
import { judgeR02 } from "./rules/r02.ts";
import { judgeR18 } from "./rules/r18.ts";
import { judgeR19 } from "./rules/r19.ts";
import { judgeR07 } from "./rules/r07.ts";
import { judgeR09 } from "./rules/r09.ts";
import { judgeR10 } from "./rules/r10.ts";
import { judgeR11 } from "./rules/r11.ts";
import { judgeR12 } from "./rules/r12.ts";
import { judgeR13 } from "./rules/r13.ts";
import type { JudgeResult, Pose, TrackLike, VehicleSpec, Violation } from "./types.ts";

/** 参考车：大众新桑塔纳（coords.md §2） */
export const VEHICLE: VehicleSpec = {
  length: 4.473,
  width: 1.706,
  wheelbase: 2.603,
  frontOverhang: 0.87,
  rearOverhang: 1.0,
  trackWidth: 1.42,
};

export const PASS_LINE = 80;

/**
 * 判"不合格"（而非扣分）的规则。
 * 加新规则时只改这里 + `failReasonOf`，别在下面写一串 if。
 */
const FAIL_RULES = new Set(["R01", "R02", "R04", "R05", "R06"]);

/** 一句话理由 —— 报告页直接展示，必须能自己讲清楚，不靠读者去查代码 */
function failReasonOf(x: Violation): string {
  switch (x.ruleId) {
    case "R01":
      return `R01 车身出线（${x.lineId}，最大侵入 ${(x.penetration * 100).toFixed(1)}cm）`;
    case "R04": {
      const t = x.timing;
      return t
        ? `R04 项目超时（耗时 ${t.duration.toFixed(1)}s / 限 ${t.limit}s，超 ${t.overrun.toFixed(1)}s）`
        : "R04 项目超时";
    }
    case "R02":
      return `R02 车轮轧道路边缘线（${x.part}，${x.lineId}，侵入 ${(x.penetration * 100).toFixed(1)}cm）`;
    case "R18":
      return `R18 车轮触轧道路边缘线或库位边线（${x.part}，${x.lineId}，扣 ${x.points ?? 10} 分）`;
    case "R19":
      return `R19 车身触碰库位边线（${x.lineId}，扣 ${x.points ?? 10} 分）`;
    case "R07":
      return `R07 出库转向灯（${x.lineId === "R07.wrong_side" ? "用错侧" : "未开左灯"}，扣 ${x.points ?? 10} 分）`;
    case "R09": {
      const d = (x.penetration * 100).toFixed(1);
      return x.verdict === "fail"
        ? `R09 前保险杠未定于桩杆线（偏离 ${d}cm > 50cm，不合格）`
        : `R09 前保险杠未定于桩杆线（偏离 ${d}cm，扣 ${x.points ?? 10} 分）`;
    }
    case "R10": {
      const d = (x.penetration * 100).toFixed(1);
      return x.verdict === "fail"
        ? `R10 停车后车身右侧距边缘线 ${d}cm > 50cm，不合格`
        : `R10 停车后车身右侧距边缘线 ${d}cm，扣 ${x.points ?? 10} 分`;
    }
    case "R11":
      return x.verdict === "fail"
        ? `R11 起步时车辆后溜 ${(x.penetration * 100).toFixed(0)}cm > 30cm，不合格`
        : `R11 起步时车辆后溜 ${(x.penetration * 100).toFixed(0)}cm，扣 ${x.points ?? 10} 分`;
    case "R12":
      return "R12 起步超过 30s（停稳后 30s 时沿坡前方位移仍 < 0.5m）";
    case "R13": {
      if (x.lineId === "R13.not_off") return `R13 直角转弯转向灯（转完未关灯，扣 ${x.points ?? 10} 分）`;
      return `R13 直角转弯转向灯（${x.lineId === "R13.wrong_side" ? "用错侧" : "未开灯"}，扣 ${x.points ?? 10} 分）`;
    }
    case "R03":
      return `R03 中途停车（${x.tStart.toFixed(2)}s 起停 ${(x.tEnd - x.tStart).toFixed(1)}s，扣 ${x.points ?? 5} 分）`;
    case "R05":
      return "R05 不按规定路线、顺序行驶（实际入/出库顺序与规则不符）";
    case "R06":
      return `R06 未完全入位（${x.lineId}，车身离入位还差 ${(x.penetration * 100).toFixed(0)}cm）`;
    default:
      return `${x.ruleId} 违规`;
  }
}

export interface JudgeOptions {
  vehicle?: VehicleSpec;
  tol?: number;
}

export function judge(track: TrackLike, frames: Pose[], opts: JudgeOptions = {}): JudgeResult {
  const v = opts.vehicle ?? VEHICLE;
  const tol = opts.tol ?? TOL;

  if (frames.length < 2) {
    throw new Error("轨迹至少需要 2 帧");
  }

  // 相位：R04 的完成时刻要用，后续 R03/R05 也读它
  const phaseTrack = buildPhases(frames, track, { vehicle: v, tol });

  // 第 5 个参数是相位机：多库场地里 R01 只判"当前/目标库"的线（见 r01.ts 文件头）
  const r01 = judgeR01(frames, track, v, tol, phaseTrack);

  // R06（未完全入位）与 R01 去重：出线的车当然也没"完全入位"，两条会同时成立。
  // 同一动作不重复判罚（科目二这么记），报告里也要能说清主因 ——
  // 所以 R01 已判出线时不再叠「未完全入位」。
  // TODO：第二库位到来后（R05）要改成**按库**去重，别让左库出线掩盖右库没进。
  const r06 = judgeR06(frames, track, v, tol);
  // R02 车轮轧道路边缘线（曲线用 arcs 解析解、直角用 4 段 wheel 线）
  const r02 = judgeR02(frames, track, v, tol);
  // R18/R19 是侧方的扣分项（GA 1026—2022 §6.2.3.4 c) d)）
  const r18 = judgeR18(frames, track, v, tol);
  const r19 = judgeR19(frames, track, v, tol);

  const violations: Violation[] = [
    ...r01,
    ...(r01.length > 0 ? [] : r06),
    ...r02,
    ...r18,
    // R19 与 R01 去重：出线的车当然也"触碰"了线带，同一动作不重复判
    ...(r01.length > 0 ? [] : r19),
    // R04 的 t1 以前只能用末帧近似（轨迹录到哪算哪）。现在换成真正的完成时刻：
    // 拿不到（没完成/单库没出库）时 completionTime 返回 null，r04 自动回退末帧。
    ...judgeR04(frames, track, v, { completeAt: () => completionTime(phaseTrack, track) }),
    // R05 靠相位机的事件序列判顺序；sequence 为空（单库降级）时直接返回空
    ...judgeR05(frames, track, phaseTrack),
    // R03 是扣分规则（不直接判不合格），分数在下面统一算
    ...judgeR03(frames, track, phaseTrack),
    // R07 侧方出库转向灯（扣 10 分；需要帧里的 delta / signal）
    ...judgeR07(frames, track, phaseTrack),
    // 坡道 4 条：R09 前保险杠未定于桩杆线 / R10 右侧距 / R11 后溜 / R12 起步超 30s
    ...judgeR09(frames, track, v),
    ...judgeR10(frames, track, v),
    ...judgeR11(frames, track, v),
    ...judgeR12(frames, track, v),
    // R13 直角转弯转向灯（前轮转角 + 信号；两条独立扣分项）
    ...judgeR13(frames, track, v),
    // R14 待接入
  ];

  // 按发生时刻排序，报告里时间轴才对得上
  violations.sort((a, b) => a.tStart - b.tStart);

  // 计分（规则表 §1/§5）：100 − Σ扣分；跌破 80 判不合格
  const deducted = violations.reduce((sum, x) => sum + (x.points ?? 0), 0);
  const score = Math.max(0, 100 - deducted);

  // 阶梯罚则（R09/R10/R11）同一个 ruleId 既可能是不合格、也可能是扣 10 分 ——
  // 所以先看 violation 自己的 `verdict`；没写的（旧规则）才回退到 FAIL_RULES。
  const failed = violations.find(
    (x) => x.verdict === "fail" || (x.verdict === undefined && FAIL_RULES.has(x.ruleId)),
  );
  if (failed) {
    return {
      verdict: "fail",
      score: 0,
      failReason: failReasonOf(failed),
      violations,
    };
  }

  if (score < PASS_LINE) {
    const first = violations.find((x) => (x.points ?? 0) > 0);
    return {
      verdict: "fail",
      score,
      failReason: `${first ? first.ruleId + " 累计扣分" : "扣分"} ${deducted} 分，剩 ${score} 分（低于及格线 ${PASS_LINE}）`,
      violations,
    };
  }

  return {
    verdict: "pass",
    score,
    failReason: deducted > 0 ? `扣 ${deducted} 分，剩 ${score} 分` : undefined,
    violations,
  };
}
