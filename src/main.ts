import { judge } from './judge/engine.ts';
import { VEHICLE } from './judge/engine.ts';
import { adviceFor, ruleNameOf } from './report/advice.ts';
import { snapshotSvg } from './report/snapshot.ts';
import { renderReportHtml } from './report/report.ts';
import { initialDrive, inputFromKeys, stepDrive, toPose } from './sim/drive.ts';

const W = 800;
const H = 600;

const canvas = document.createElement('canvas');
canvas.width = W;
canvas.height = H;
document.body.style.margin = '0';
document.body.style.background = '#111';
document.body.appendChild(canvas);
const ctx = canvas.getContext('2d')!;

// ── 1. 模式：?mode=replay&case=RP-BODY-01，否则静态 ──
const qs = new URLSearchParams(location.search);
const mode = qs.get('mode') ?? 'static';
const caseId = qs.get('case') ?? '';

const allTracks = import.meta.glob('../tracks/*.json', { eager: true }) as Record<
  string,
  { default: any }
>;
const allCases = import.meta.glob('../cases/*/trajectory.json', { eager: true }) as Record<
  string,
  { default: any }
>;

let traj: any = null;
if (mode === 'replay') {
  traj = allCases[`../cases/${caseId}/trajectory.json`]?.default ?? null;
  if (!traj) {
    document.body.innerHTML = `<pre style="color:#f66;padding:20px">找不到用例：${caseId}</pre>`;
    throw new Error(`no such case: ${caseId}`);
  }
}

const project = traj?.project ?? qs.get('project') ?? 'reverse_park';
const track = allTracks[`../tracks/${project}.json`]?.default;
if (!track) {
  document.body.innerHTML = `<pre style="color:#f66;padding:20px">找不到场地：${project}</pre>`;
  throw new Error(`no such track: ${project}`);
}
const result = traj ? judge(track, traj.frames) : null;

// ── 2. 视窗（含出发点）──
const PAD = 5;
const sp = track.spawn;
const x0 = Math.min(track.bbox.x0, sp.x - PAD);
const x1 = Math.max(track.bbox.x1, sp.x + PAD);
const y0 = Math.min(track.bbox.y0, sp.y - PAD);
const y1 = Math.max(track.bbox.y1, sp.y + PAD);
const cx = (x0 + x1) / 2;
const cy = (y0 + y1) / 2;
const s = Math.min(W / (x1 - x0), H / (y1 - y0)) * 0.9;

const px = (x: number) => W / 2 + (x - cx) * s;
const py = (y: number) => H / 2 - (y - cy) * s;

/** 把触发的那条线/弧/区域描成红色 */
function drawHighlight(id: string | null) {
  if (!id) return;
  ctx.save();
  ctx.strokeStyle = '#ff3b30';
  ctx.lineWidth = Math.max(4, 0.15 * s + 2);

  // 1) 普通标线（R01 / R09 / R10 / R18 / R19）
  const line = track.lines?.find((l: any) => l.id === id);
  if (line) {
    ctx.beginPath();
    ctx.moveTo(px(line.a[0]), py(line.a[1]));
    ctx.lineTo(px(line.b[0]), py(line.b[1]));
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 2) 圆弧（R02 曲线）
  const arc = track.arcs?.find((a: any) => a.id === id);
  if (arc) {
    const sweep = arc.a1 - arc.a0;
    for (const r of [arc.radius + arc.width / 2, arc.radius - arc.width / 2]) {
      ctx.beginPath();
      ctx.arc(px(arc.center[0]), py(arc.center[1]), r * s, -arc.a0, -arc.a1, sweep > 0);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // 3) 区域（R04 的 zone、R06 的库位、直角 R02 的 road）
  const reg = track.regions?.find((r: any) => r.id === id);
  if (reg) {
    ctx.beginPath();
    reg.polygon.forEach(([x, y]: [number, number], i: number) =>
      i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y)),
    );
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}
// ── 3. 画一帧：pose 可以是 spawn，也可以是轨迹里的一帧 ──
function draw(
  pose: { x: number; y: number; theta: number; t?: number },
  hl: string | null = null,) {
  // 背景 + 网格
  ctx.fillStyle = '#1b1b1b';
  ctx.fillRect(0, 0, W, H);
  for (let x = Math.ceil(x0); x <= x1; x++) {
    ctx.strokeStyle = x % 5 === 0 ? '#4a4a4a' : '#2e2e2e';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(x), py(y0));
    ctx.lineTo(px(x), py(y1));
    ctx.stroke();
  }
  for (let y = Math.ceil(y0); y <= y1; y++) {
    ctx.strokeStyle = y % 5 === 0 ? '#4a4a4a' : '#2e2e2e';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(x0), py(y));
    ctx.lineTo(px(x1), py(y));
    ctx.stroke();
  }

  // 区域
  for (const r of track.regions ?? []) {
    ctx.beginPath();
    r.polygon.forEach(([x, y]: [number, number], i: number) =>
      i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y)),
    );
    ctx.closePath();
    ctx.fillStyle = r.tags?.includes('library')
      ? 'rgba(0, 168, 107, 0.14)'
      : 'rgba(255, 255, 255, 0.03)';
    ctx.fill();
  }

  // 标线
  if (track.arcs?.length) {
    for (const a of track.arcs) {
      const sweep = a.a1 - a.a0;
      for (const r of [a.radius + a.width / 2, a.radius - a.width / 2]) {
        ctx.beginPath();
        ctx.arc(px(a.center[0]), py(a.center[1]), r * s, -a.a0, -a.a1, sweep > 0);
        ctx.lineWidth = 0.15 * s;
        ctx.strokeStyle = '#e6e6e6';
        ctx.stroke();
      }
    }
  } else {
    for (const line of track.lines) {
      ctx.beginPath();
      ctx.moveTo(px(line.a[0]), py(line.a[1]));
      ctx.lineTo(px(line.b[0]), py(line.b[1]));
      ctx.lineWidth = line.width * s;
      ctx.strokeStyle = line.judge === 'none' ? '#8a8a8a' : '#e6e6e6';
      ctx.stroke();
    }
  }

  // 桩杆
  for (const p of track.poles ?? []) {
    ctx.beginPath();
    ctx.arc(px(p.p[0]), py(p.p[1]), Math.max(2, p.radius * s), 0, Math.PI * 2);
    ctx.fillStyle = '#8a8a8a';
    ctx.fill();
  }

  // 车身
  const LEN = VEHICLE.length;
  const WID = VEHICLE.width;
  const REAR = VEHICLE.rearOverhang;
  ctx.save();
  ctx.translate(px(pose.x), py(pose.y));
  ctx.rotate(-pose.theta);
  ctx.fillStyle = '#00a86b';
  ctx.fillRect(-REAR * s, (-WID / 2) * s, LEN * s, WID * s);
  ctx.strokeStyle = '#7dffc4';
  ctx.lineWidth = 2;
  ctx.strokeRect(-REAR * s, (-WID / 2) * s, LEN * s, WID * s);
  ctx.restore();

  // 左上角标注
  ctx.fillStyle = '#ccc';
  ctx.font = '14px sans-serif';
  const t = pose.t !== undefined ? ` · t=${pose.t.toFixed(2)}s` : '';
  ctx.fillText(`${track.label} · ${project}${traj ? ` · ${caseId}${t}` : ''}`, 12, 22);
  drawHighlight(hl);
}

// ── 4. 驱动：静态画一次；回放时用滑条切帧 ──
let frameIndex = 0;
let highlightId: string | null = null;

function currentPose() {
  if (traj) {
    const f = traj.frames[frameIndex];
    return { x: f.x, y: f.y, theta: f.theta, t: f.t };
  }
  return track.spawn;
}


/** 时间 → 最接近的帧号 */
function frameOfTime(t: number) {
  let best = 0;
  let bestD = Infinity;
  traj.frames.forEach((f: any, i: number) => {
    const d = Math.abs(f.t - t);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

let slider: HTMLInputElement | null = null;

if (traj) {
  slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(traj.frames.length - 1);
  slider.value = '0';
  slider.style.display = 'block';
  slider.style.width = `${W}px`;
  document.body.appendChild(slider);

  slider.addEventListener('input', () => {
    frameIndex = Number(slider!.value);
    highlightId = null;                       // 手动拖滑条时取消高亮
    draw(currentPose(), null);
  });

  // 时间轴红点：每个违规一个点
  if (result) {
    const t0 = traj.frames[0].t;
    const t1 = traj.frames[traj.frames.length - 1].t;

    const bar = document.createElement('div');
    bar.style.cssText = `position:relative;width:${W}px;height:24px;background:#222;`;
    document.body.appendChild(bar);

    result.violations.forEach((v: any) => {
      const dot = document.createElement('div');
      dot.title = `${v.ruleId} @ ${v.tStart.toFixed(2)}s`;
      dot.style.cssText =
        `position:absolute;left:${((v.tStart - t0) / (t1 - t0)) * 100}%;top:50%;` +
        `width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;` +
        `background:#ff3b30;cursor:pointer;`;
      dot.addEventListener('click', () => {
        frameIndex = frameOfTime(v.tStart);
        highlightId = v.lineId;
        slider!.value = String(frameIndex);
        draw(currentPose(), highlightId);
      });
      bar.appendChild(dot);
    });
  }
}

// ── 5. 证据卡 ──
function adviceOf(ruleId: string) {
  return adviceFor({ ruleId });
}

if (traj && result) {
  // 每条违规的俯视截图：headless 的 SVG 快照（车身/四轮/红色触发线/侵入 hatch）
  const thumbs: string[] = result.violations.map((v: any) =>
    'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(snapshotSvg(track, v)),
  );
  frameIndex = 0;
  highlightId = null;

  const cards = document.createElement('div');
  cards.style.cssText = `display:flex;flex-wrap:wrap;gap:10px;width:${W}px;padding:8px 0;`;
  document.body.appendChild(cards);

  result.violations.forEach((v: any, i: number) => {
    const card = document.createElement('div');
    card.style.cssText =
      `width:240px;background:#1c1c1c;color:#ddd;border:1px solid #333;` +
      `border-radius:8px;padding:8px;font:13px/1.5 sans-serif;cursor:pointer;`;
    const depth = v.penetration ? `${(v.penetration * 100).toFixed(1)} cm` : '—';
    card.innerHTML = `
      <img src="${thumbs[i]}" style="width:100%;display:block;border-radius:4px;margin-bottom:6px">
      <div><b style="color:#ff6b6b">${v.ruleId} ${ruleNameOf(v.ruleId)}</b> · ${v.tStart.toFixed(2)}s · ${v.part}</div>
      <div>${v.lineId} · 侵入 ${depth}${v.points !== undefined ? ' · 扣 ' + v.points + ' 分' : ''}</div>
      <div style="color:#999">${adviceOf(v.ruleId)}</div>
    `;
    card.addEventListener('click', () => {
      frameIndex = frameOfTime(v.tStart);
      highlightId = v.lineId;
      slider!.value = String(frameIndex);
      draw(currentPose(), highlightId);
    });
    cards.appendChild(card);
  });

  // P0-6 报告导出：单文件 HTML（<300KB），离线可开
  const exportBtn = document.createElement('button');
  exportBtn.textContent = '下载报告 HTML';
  exportBtn.style.cssText = 'display:block;margin:8px 0 16px;padding:8px 14px;font-size:14px;cursor:pointer;';
  exportBtn.addEventListener('click', () => {
    const html = renderReportHtml(track, caseId, result);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    a.download = `${caseId}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  document.body.appendChild(exportBtn);
}

draw(currentPose());

// ── 6. P0-2 键盘可驾驶：?mode=drive&project=reverse_park ──
if (mode === 'drive') {
  const keys = new Set<string>();
  window.addEventListener('keydown', (ev) => {
    const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    keys.add(k);
    if (k === ' ' || k.startsWith('Arrow')) ev.preventDefault();
  });
  window.addEventListener('keyup', (ev) => {
    keys.delete(ev.key.length === 1 ? ev.key.toLowerCase() : ev.key);
  });

  let st = initialDrive(track.spawn);
  let accT = 0;
  let last = performance.now();
  const DT = 1 / 60;

  const loop = (now: number) => {
    accT += (now - last) / 1000;
    last = now;
    // 固定 60Hz 步长（掉帧也不改步长）
    let n = 0;
    while (accT >= DT && n < 8) {
      st = stepDrive(st, inputFromKeys(keys));
      accT -= DT;
      n++;
    }
    draw(toPose(st));
    ctx.fillStyle = '#ffe082';
    ctx.font = '14px sans-serif';
    ctx.fillText(
      `v=${st.v.toFixed(2)} m/s · 方向盘 ${st.steer.toFixed(0)}° · δ ${((st.delta * 180) / Math.PI).toFixed(1)}° · W/S 油门刹车 A/D 转向 空格急刹`,
      12,
      42,
    );
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}