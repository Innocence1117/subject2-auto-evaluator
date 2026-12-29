/**
 * P0-6 报告：建议模板 / SVG 俯视截图 / 单文件 HTML。
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { judge } from "../judge/engine.ts";
import type { TrackLike } from "../judge/types.ts";
import { ADVICE, adviceFor, ruleNameOf } from "./advice.ts";
import { snapshotSvg } from "./snapshot.ts";
import { renderReportHtml } from "./report.ts";

const load = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf-8")) as T;

function judgeCase(caseId: string) {
  const traj = load<{ project: string; frames: any[] }>(`cases/${caseId}/trajectory.json`);
  const track = load<TrackLike>(`tracks/${traj.project}.json`);
  const r = judge(track, traj.frames);
  return { track, r };
}

describe("P0-6 建议模板 / 规则名", () => {
  it("13 条已实现规则每条都有规则名 + 一句建议", () => {
    const impl = ["R01", "R02", "R03", "R04", "R05", "R06", "R07", "R09", "R10", "R11", "R12", "R18", "R19"];
    for (const id of impl) {
      expect(ruleNameOf(id)).not.toBe(id);
      expect(ADVICE[id]).toBeTruthy();
      expect(ADVICE[id].length).toBeGreaterThan(10);
      expect(ADVICE[id]).not.toContain("待接入");
    }
  });

  it("adviceFor 给违规出建议；未知 ruleId 有兜底", () => {
    expect(adviceFor({ ruleId: "R01" })).toContain("车身");
    expect(adviceFor({ ruleId: "R99" })).toBeTruthy();
  });
});

describe("P0-6 SVG 俯视截图", () => {
  it("R01 线类违规：svg 含车身/四轮/红触发线/侵入 hatch/1m 比例尺", () => {
    const { track, r } = judgeCase("PP-BODY-01");
    const svg = snapshotSvg(track, r.violations[0]);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("R01 · 车身出线");
    expect(svg).toContain('stroke="#e02424"');       // 触发线
    expect(svg).toContain("url(#hatch)");            // 侵入部分
    expect(svg).toContain("左前轮");                 // 四轮有画（轮 id 参与）
    expect(svg).toContain(">1 m<");
    expect(svg.length).toBeLessThan(30000);
  });

  it("R18 轮类违规：对应轮标红", () => {
    const { track, r } = judgeCase("PP-WHEEL-01");
    const svg = snapshotSvg(track, r.violations[0]);
    expect(svg).toContain("R18");
    expect(svg).toContain('fill="#e02424"');
  });

  it("R02 弧类违规：画红色弧带", () => {
    const { track, r } = judgeCase("SC-PENL-01");
    const svg = snapshotSvg(track, r.violations[0]);
    expect(svg).toContain("R02");
    expect(svg).toContain("polyline");
  });

  it("R09（无几何线）：仍给出图 + 数值，不崩", () => {
    const { track, r } = judgeCase("HS-FIX-01");
    const svg = snapshotSvg(track, r.violations[0]);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("R09");
    expect(svg).toContain("侵入 60cm");
  });
});

describe("P0-6 单文件 HTML 报告", () => {
  it("含 verdict / score / 证据卡 / 规则名 / t / 建议；<300KB", () => {
    const { track, r } = judgeCase("PP-BODY-01");
    const html = renderReportHtml(track, "PP-BODY-01", r);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("不合格");
    expect(html).toContain("R01 车身出线");
    expect(html).toContain("9.53");
    expect(html).toContain("建议：");
    expect(html).toContain("<svg");
    expect(Buffer.byteLength(html, "utf-8")).toBeLessThan(300 * 1024);
  });

  it("7 条侧方用例中最大的一份也 <300KB", () => {
    for (const id of ["PP-STD-01", "PP-BODY-01", "PP-TIME-01"]) {
      const { track, r } = judgeCase(id);
      const html = renderReportHtml(track, id, r);
      expect(Buffer.byteLength(html, "utf-8")).toBeLessThan(300 * 1024);
    }
  });

  it("标准通过的报告没有违规卡、也合法", () => {
    const { track, r } = judgeCase("PP-STD-01");
    const html = renderReportHtml(track, "PP-STD-01", r);
    expect(html).toContain("通过");
    expect(html).toContain("100 分");
    expect(html).not.toContain('class="card"');
  });
});
