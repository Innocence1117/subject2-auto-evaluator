/**
 * P0-6 报告 · 单文件 HTML（离线可开，零外链、零脚本）。
 *
 * `renderReportHtml(track, caseId, result)` 把判定结果变成一个独立 HTML：
 *   · 结论条（verdict / score / failReason）
 *   · 违规时间轴（红点 + 时刻）
 *   · 每条违规一张证据卡：规则名 + 规则号 + t（2 位小数）+ 部位 + 线/区域 +
 *     侵入深度 + 扣分 + **内联 SVG 俯视截图** + 一句建议
 * 单份报告控制在 300KB 以内（硬指标）；不给 `suggestion` 留空。
 */
import type { JudgeResult, TrackLike, Violation } from "../judge/types.ts";
import { adviceFor, ruleNameOf } from "./advice.ts";
import { snapshotSvg } from "./snapshot.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const depthOf = (v: Violation) => (v.penetration ? `${(v.penetration * 100).toFixed(1)} cm` : "—");

const CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;font:14px/1.6 system-ui,-apple-system,"PingFang SC",sans-serif;background:#f4f6f8;color:#17202a}
main{max-width:860px;margin:0 auto;padding:24px 16px 48px}
h1{font-size:22px;margin:0 0 4px}
.sub{color:#5b6b7a;font-size:13px}
.banner{border-radius:12px;padding:16px 20px;margin:16px 0;color:#fff}
.banner.pass{background:#127a4b}.banner.fail{background:#b3261e}
.banner .v{font-size:28px;font-weight:800;letter-spacing:1px}
.banner .s{font-size:15px;margin-left:12px}
.banner .r{margin-top:6px;font-size:13px;opacity:.95}
.timeline{position:relative;height:30px;background:#e3e8ed;border-radius:6px;margin:14px 0 4px}
.timeline .dot{position:absolute;top:50%;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:#e02424;display:block}
.timeline .tl{display:flex;justify-content:space-between;font-size:11px;color:#5b6b7a}
.card{background:#fff;border:1px solid #d9e0e5;border-radius:10px;padding:14px 16px;margin:14px 0;page-break-inside:avoid}
.card h2{font-size:16px;margin:0 0 2px}
.card .meta{font-size:12px;color:#5b6b7a;margin-bottom:8px}
.card .grid{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start}
.card .shot{flex:0 0 360px;max-width:100%}
.card .shot svg{width:100%;height:auto;border:1px solid #e3e8ed;border-radius:6px}
.card dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:13px}
.card dt{color:#5b6b7a}.card dd{margin:0}
.advice{margin:10px 0 0;padding:8px 10px;background:#f0f7f2;border-left:3px solid #127a4b;border-radius:4px}
footer{font-size:11px;color:#788;margin-top:24px}
@media print{body{background:#fff}.card{break-inside:avoid}}
`;

function cardHtml(track: TrackLike, v: Violation): string {
  const shot = snapshotSvg(track, v);
  const pts = v.points !== undefined ? `${v.points} 分` : "—";
  const verdict = v.verdict === "fail" || v.verdict === undefined ? "不合格" : "扣分";
  return (
    `<section class="card">` +
    `<h2>${esc(v.ruleId)} ${esc(ruleNameOf(v.ruleId))}</h2>` +
    `<div class="meta">第 ${v.tStart.toFixed(2)} 秒 · ${esc(v.part)} · ${esc(v.lineId)}</div>` +
    `<div class="grid"><div class="shot">${shot}</div>` +
    `<dl><dt>规则</dt><dd>${esc(v.ruleId)} ${esc(ruleNameOf(v.ruleId))}</dd>` +
    `<dt>时刻</dt><dd>${v.tStart.toFixed(2)} s</dd>` +
    `<dt>部位</dt><dd>${esc(v.part)}</dd>` +
    `<dt>触发对象</dt><dd>${esc(v.lineId)}</dd>` +
    `<dt>侵入深度</dt><dd>${depthOf(v)}</dd>` +
    `<dt>判定</dt><dd>${verdict}${v.points !== undefined ? ` · 扣 ${v.points} 分` : ""}</dd></dl></div>` +
    `<p class="advice"><b>建议：</b>${esc(adviceFor(v))}</p>` +
    `</section>`
  );
}

export function renderReportHtml(track: TrackLike, caseId: string, result: JudgeResult): string {
  const label = (track as any).label ?? track.project;
  const tmax = result.violations.reduce((m, v) => Math.max(m, v.tEnd, v.tStart), 0) || 1;
  const dots = result.violations
    .map((v) => `<span class="dot" style="left:${((v.tStart / tmax) * 100).toFixed(1)}%" title="${esc(v.ruleId)} @ ${v.tStart.toFixed(2)}s"></span>`)
    .join("");
  const cards = result.violations.map((v) => cardHtml(track, v)).join("");
  return (
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>判定报告 · ${esc(caseId)}</title><style>${CSS}</style></head><body><main>` +
    `<h1>科目二自动评判 · 判定报告</h1>` +
    `<div class="sub">${esc(label)} · ${esc(caseId)} · ${esc(track.project)} · 规则版本 v1.2</div>` +
    `<div class="banner ${result.verdict}"><span class="v">${result.verdict === "pass" ? "通过" : "不合格"}</span>` +
    `<span class="s">${result.score} 分</span>` +
    (result.failReason ? `<div class="r">${esc(result.failReason)}</div>` : "") +
    `</div>` +
    `<div class="timeline">${dots}</div><div class="tl"><span>0s</span><span>${tmax.toFixed(1)}s</span></div>` +
    cards +
    `<footer>本报告由判定引擎（无 DOM 纯函数）自动生成；不涵盖车辆状态类项目（安全带、车门、熄火、挡位、驻车制动）。</footer>` +
    `</main></body></html>`
  );
}
