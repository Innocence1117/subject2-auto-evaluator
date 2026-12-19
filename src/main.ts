// src/main.ts
import { VEHICLE } from './judge/engine.ts';//引入车辆数据

const W = 800;
const H = 600;

const canvas = document.createElement('canvas');
canvas.width = W;
canvas.height = H;
document.body.style.margin = '0';
document.body.style.background = '#111';
document.body.appendChild(canvas);
const ctx = canvas.getContext('2d')!;

//  1. 载入场地数据
const all = import.meta.glob('../tracks/*.json', { eager: true }) as Record<
  string,
  { default: any }
>;
const project = new URLSearchParams(location.search).get('project') ?? 'reverse_park';
const track = all[`../tracks/${project}.json`].default;

// 2. 米 → 像素
const sp = track.spawn;              
const PAD = 5;                       // 出发点周围多留 5 米，保证车身可见

const x0 = Math.min(track.bbox.x0, sp.x - PAD);
const x1 = Math.max(track.bbox.x1, sp.x + PAD);
const y0 = Math.min(track.bbox.y0, sp.y - PAD);
const y1 = Math.max(track.bbox.y1, sp.y + PAD);

const cx = (x0 + x1) / 2;
const cy = (y0 + y1) / 2;
const s = Math.min(W / (x1 - x0), H / (y1 - y0)) * 0.9; // px per meter

const px = (x: number) => W / 2 + (x - cx) * s;
const py = (y: number) => H / 2 - (y - cy) * s;          // 注意减号
//  3. 背景 + 1 米网格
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

// 4. 区域淡色填充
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

//  5. 标线：有 arcs 画弧，没有就画直线 
if (track.arcs?.length) {
  for (const a of track.arcs) {
    const sweep = a.a1 - a.a0;                 // 负 = 顺时针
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
    ctx.lineWidth = line.width * s;            // 0.15 × 60 = 9px
    ctx.strokeStyle = line.judge === 'none' ? '#8a8a8a' : '#e6e6e6';
    ctx.stroke();
  }
}
 for (const p of track.poles ?? []) {
    ctx.beginPath();
    ctx.arc(px(p.p[0]), py(p.p[1]), Math.max(2, p.radius * s), 0, Math.PI * 2);
    ctx.fillStyle = '#8a8a8a';
    ctx.fill();
}

//  6. 车身：以后轴中心为基准 
const LEN = VEHICLE.length;
const WID = VEHICLE.width;
const REAR = VEHICLE.rearOverhang;

ctx.save();
ctx.translate(px(sp.x), py(sp.y));
ctx.rotate(-sp.theta);
ctx.fillStyle = '#00a86b';
ctx.fillRect(-REAR * s, (-WID / 2) * s, LEN * s, WID * s);
ctx.strokeStyle = '#7dffc4';
ctx.lineWidth = 2;
ctx.strokeRect(-REAR * s, (-WID / 2) * s, LEN * s, WID * s);
ctx.restore();

//  7. 左上角标注 
ctx.fillStyle = '#ccc';
ctx.font = '14px sans-serif';
ctx.fillText(`${track.label} · ${project} · 1 格 = 1m`, 12, 22);