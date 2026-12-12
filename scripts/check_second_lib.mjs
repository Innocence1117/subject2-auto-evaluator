// 第二库位检查点：陈林楠的第二库到了没，到了之后要改什么。
//
//   node scripts/check_second_lib.mjs
//
// 任务表 12-12 的检查点原来靠人记得问。这个脚本把它自动化：直接读模型和 tracks，
// 告出「几个库」「还差什么」「到了之后按什么顺序改」。
//
// 判定方式不依赖对象命名（陈林楠可能叫 GarageLeft2、也可能叫 GarageLeft.001）：
// 从 OBJ 里筛出「x 跨度大、y 很窄」的面片 —— 那就是横向的库位线，数它的条数。
// 单库 = 2 条（左右各一条）；两库 = 4 条。
import { readFileSync } from "node:fs";

const OBJ = process.argv[2] ?? "models/场地白模.obj";
const TRACK = process.argv[3] ?? "tracks/reverse_park.json";

/** 解析 OBJ：顶点是全局的，`o` 只切分面；所以要按「面引用到的顶点」算每组的包围盒 */
function objObjects(path) {
  const vs = [];
  const faces = new Map(); // 对象名 → 顶点下标数组
  let cur = "(default)";
  for (const raw of readFileSync(path, "utf-8").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("o ")) {
      cur = line.slice(2).trim();
      if (!faces.has(cur)) faces.set(cur, new Set());
    } else if (line.startsWith("v ")) {
      const [, x, y, z] = line.split(/\s+/);
      vs.push([parseFloat(x), parseFloat(y), parseFloat(z)]);
    } else if (line.startsWith("f ")) {
      if (!faces.has(cur)) faces.set(cur, new Set());
      const set_ = faces.get(cur);
      for (const tok of line.slice(2).trim().split(/\s+/)) {
        const idx = parseInt(tok.split("/")[0], 10);
        if (Number.isFinite(idx)) set_.add(idx - 1); // OBJ 下标从 1 开始
      }
    }
  }

  const out = [];
  for (const [name, idxSet] of faces) {
    const pts = [...idxSet].map((i) => vs[i]).filter(Boolean);
    if (pts.length === 0) continue;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const zs = pts.map((p) => p[2]);
    out.push({
      name,
      xSpan: Math.max(...xs) - Math.min(...xs),
      ySpan: Math.max(...ys) - Math.min(...ys),
      zSpan: Math.max(...zs) - Math.min(...zs),
      yCenter: (Math.max(...ys) + Math.min(...ys)) / 2,
      zCenter: (Math.max(...zs) + Math.min(...zs)) / 2,
    });
  }
  return out;
}

const objs = objObjects(OBJ);

// 先读 tracks，用它的库位线 y 反推「库位线该出现在哪些 z 上」。
// 3D 里 z = -y(2D)，所以库位线中心 z = ∓1.155；第二库按任务表沿 +y 平移 2.91 m。
const track = JSON.parse(readFileSync(TRACK, "utf-8"));
const libLeft = track.lines.find((l) => l.id === "lib_left");
const y1 = libLeft.a[1]; // 1.155
const SHIFT = 2.91; // 任务表：库宽 2.31 + 净距 0.60
// 注意符号：3D 里 z = -y(2D)。第二库沿 +y 平移 2.91 → 在 z 上落在 **-1.755 / -4.065**，
// 所以范围是「-（y1 + 平移）到 +y1」，不是反过来（写反了单库测不出来，两库会误判成单库）
const zLo = -(y1 + SHIFT + 0.2);
const zHi = y1 + 0.2;

// 横向库位线：沿 X 拉得长（>4m）、很薄（y/z 跨度都 <0.3m）、且 z 落在库位线该在的范围里
// （这一步把车道边线 ±4.5 和侧方那几条 -6/-8.51/-11.87 排除掉）
const transverse = objs.filter(
  (o) => o.xSpan > 4 && o.ySpan < 0.3 && o.zSpan < 0.3 && o.zCenter >= zLo && o.zCenter <= zHi,
);
const zCenters = [...new Set(transverse.map((o) => Math.round(o.zCenter * 1000) / 1000))].sort((a, b) => a - b);

const libs = track.regions.filter((r) => r.tags.includes("library"));
const lineWidth = track.lines.find((l) => l.id === "lib_left")?.width;

console.log("第二库位检查点\n");
console.log(`模型 ${OBJ}`);
console.log(`  · 横向库位线 ${transverse.length} 条（单库应为 2 条，两库应为 4 条）`);
console.log(`  · 这些线在 3D 里的 z 中心：${zCenters.join(", ") || "（没找到）"}`);
console.log(`  · 库位线宽（来自 tracks）：${lineWidth} m`);
console.log(`\ntracks ${TRACK}`);
console.log(`  · 库位区域 ${libs.length} 个：${libs.map((l) => l.id).join(", ")}`);

// 单库 / 两库 判定
const objHasTwo = zCenters.length >= 4;
const trackHasTwo = libs.length >= 2;

console.log("\n结论");
if (!objHasTwo && !trackHasTwo) {
  console.log("  ❌ 单库。第二库位没到 —— R05 按单库降级：只能判「有没有入库」，判不了「先右后左」。");
  console.log("     到了之后按这个顺序改：");
  console.log("     1) 跑 `python3 scripts/derive_second_lib.py`，核对 2.91 m 平移与模型实测是否一致");
  console.log("     2) 把 lib_L 写进 tracks/reverse_park.json（tags: [\"library\", \"L\"]）");
  console.log("     3) 改 rules.R05.sequence 为两库序列（R05 代码是数据驱动的，不用改代码）");
  console.log("     4) `pnpm test` —— trackContract 里「库位多边形 = 中心线 − 半线宽」会替你核对");
} else if (objHasTwo && !trackHasTwo) {
  console.log("  ⚠️ 模型已是两库，tracks 还只有 1 个库位区域。");
  console.log("     下一步：`python3 scripts/derive_second_lib.py` 生成 lib_L 片段，核对后写进 tracks。");
} else if (objHasTwo && trackHasTwo) {
  console.log("  ✅ 两库齐了（模型 " + zCenters.length + " 条横向线 / tracks " + libs.length + " 个区域）。");
  console.log("     下一步：确认 rules.R05.sequence 是两库序列，然后造 RP-ORD-01（先左后右）。");
} else {
  console.log("  ⚠️ tracks 有两个库位区域，但模型里只有 " + zCenters.length + " 条横向库位线。");
  console.log("     这两边不一致，先查模型导出，别急着改判定。");
}

// 标线宽：任务表要求陈林楠顺手把 3cm 改成 15cm
if (Math.abs((lineWidth ?? 0) - 0.15) > 1e-9) {
  console.log(`\n⚠️ 注意：tracks 里的库位线宽是 ${lineWidth} m，规范是 0.15 m。`);
}
console.log("\n（这个脚本只读，不改任何文件。判定为“单库”时，R05 的产出主要是框架，真正价值在两库版。）");
