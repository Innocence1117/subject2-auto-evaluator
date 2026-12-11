# 轮廓坐标契约（王梓钰 → 叶惠坤）

> 目的：回答本周任务第 3 项「我导出的轮廓坐标能不能直接喂给 Canvas 2D 画法」。
> 结论：**能**。`tests/canvas2d_smoke.html` 用原生 Canvas 2D 消费同一份数据，逐条画出三个项目。
>
> **2026-12-11 补**：判定层从 12-08 起只读 `tracks/*.json`，但**显示不能一律跟着换**——
> `tracks/s_curve.json` 的 `lines` 只剩首尾两点（一条 24.19 m 的弦），曲线要画 `outline/` 或 `arcs`。
> 按项目的分工见 §3.5。

## 1. 数据在哪

| 文件 | 用途 |
|---|---|
| `track/track.wang.json` | **唯一真相源**：尺寸参数 + 解析圆弧，改尺寸只改这里 |
| `outline/outline.json` | 由生成器导出的轮廓坐标（几何 + 标注 + 元信息） |
| `outline/outline.js` | 同一份数据挂到 `window.TRACK_OUTLINE`，供 HTML 直接 `<script src>` 加载，绕开 `file://` 的 fetch 限制 |

生成方式（改完尺寸跑这两条）：

```bash
python scripts/generate_outline.py
/d/blender/blender.exe -b -P blender/build_white_models.py
python scripts/annotate_renders.py
```

## 2. 坐标系（与 `coords.md` / 规则表 §1 一致）

- 单位 **m**，角度 **rad**；内部不出现 cm / 度 / km/h。
- 每个项目各自局部坐标：`x` 为行车方向、`y` 为横向（左正）、`z` 竖直向上；右手系。
- **Canvas 2D 的 y 向下**，所以映射要翻转：

```js
const s  = Math.min(W / bboxW, H / bboxH) * 0.9;   // px per meter
const px = W / 2 + (x - cx) * s;
const py = H / 2 - (y - cy) * s;                    // 注意这里是减号
```

`renders/cameras.json` 里给了 Blender 正交相机的 `center` / `pxPerMeter`，
若想让 2D 图与 Blender 渲染图逐像素对齐，可以直接复用那组参数。

## 3. 数据结构

```
projects.<id>
  ground.type = "strip"   → ground.left / ground.right : [[x,y,z], ...]  (等长，桥接成条带)
  ground.type = "polygon" → ground.points               : [[x,y,z], ...]  (闭合多边形)
  lines[]                 → { id, kind, judge, width, left:[[x,y,z]...], right:[[x,y,z]...] }
  poles[]                 → { id, x, y, z, radius, height }   (仅坡道)
  arcs[]                  → { id, center:[x,y], outerRadius, innerRadius,
                              startAngle, endAngle, direction }  (仅曲线)
  annotations[]           → 渲染图尺寸标注，前端不用
```

`lines[].left/right` 是同一条标线两侧的轮廓点（间距 = `width`）。
画一条标线就是 `left` 正序 + `right` 逆序闭合成多边形后 `fill()`：

```js
ctx.beginPath();
line.left.forEach(([x, y], i) => i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y)));
[...line.right].reverse().forEach(([x, y]) => ctx.lineTo(px(x), py(y)));
ctx.closePath(); ctx.fill();
```

`judge` 字段沿用规则表 §2：

| 值 | 含义 | 现有例子 |
|---|---|---|
| `'wheel'` | 车轮轧线（R02） | 直角四条边、侧方车道边 |
| `'body'` | 车身出线（R01） | 倒库三条库位边、坡道边线 |
| `'none'` | **不参与判定** | 倒库入口门线 `lib_mouth`、车道边 `lane_near`、曲线两条采样折线 |

**`'none'` 不等于"不画"**：显示层要照常画出来（入口门线、车道边线都是画面的一部分），
它只是判定不读。前端别用 `filter(l => l.judge !== 'none')` 过滤渲染列表 —— 那样倒库会缺两道线。

本周只画，不判定；12 月判定层接上后可直接复用同一个 `lineId`。

### 3.5 按项目选数据源（别按直觉统一读 `tracks/`）

`tracks/*.json` 是判定层的真相源，但它的 `FieldLine` 只有 `a`/`b` 两个端点，**装不下折线**。
所以显示层要分项目取数据：

| 项目 | 画线用 | 说明 |
|---|---|---|
| 倒库 `reverse_park` / 侧方 `parallel_park` | `tracks` 的 `lines` | 直线段，`a`/`b` + `width` 画条带即可 |
| 坡道 `hill_start` | `tracks` 的 `lines` | 同上；坡道的 `slope` 只影响 3D，2D 是水平投影 |
| 直角 `right_angle` | `tracks` 的 `lines`（**4 段**） | L 形已被拆成 `ra_edge_outer_bottom` / `ra_edge_outer_right` / `ra_edge_inner_bottom` / `ra_edge_inner_right`。旧的 `ra_edge_outer`、`ra_edge_inner` 已不存在，别再按这两个 id 取 |
| 曲线 `s_curve` | **`outline/` 的 `lines`（183 点）或 `arcs`** | **不要用 `tracks/s_curve.json` 的 `lines`** |

为什么曲线例外（2026-12-11 实测数据）：

| 来源 | 点数 | 长度 | 形状 |
|---|---|---|---|
| `outline/projects.s_curve.lines[].left/right` | 183 | 折线 33.095 m | 真 S（1.5° 采样） |
| `tracks/s_curve.json` 的 `lines[]` | 2（只有 `a`、`b`） | 弦 24.189 m（`a=[0,3]` → `b=[19.632,-11.132]`） | **一根直线** |
| 两者最大偏离 | — | **5.553 m** | S 的中段离弦 5.5 米 |

画 `tracks` 那条弦，等于把 S 弯画成一根斜直线，中段偏出去半个路宽。
`tracks` 里的 `arcs` 也够画（`center` / `radius` / `width` / `a0` / `a1`），但**两个字段要先分清**：

| 字段 | 值 | 是什么 |
|---|---|---|
| `arcs[].radius` | 5.75 | **中心线半径**（m） |
| `arcs[].width` | 3.5 | **路宽 / 带宽**（m），不是描边宽度 |
| `lines[].width` | 0.15 | **标线宽**（m），这个才对应 `ctx.lineWidth` |

所以「`radius ± width/2`」= 7.5 / 4.0 就是内外两条边线。别把 `arcs.width` 当 `lineWidth`
写进 `ctx.stroke` —— 那样会画出一条 3.5 m 宽的实心带，整条路被涂满。
画边线就取半径 7.5 和 4.0 各描一次、`lineWidth = 0.15`。

**圆弧的角度约定（画弧必看）**：`outline` 的 `arcs[]` 有 `direction` 字段（`'ccw'` / `'cw'`）；
`tracks` 的 `arcs[]` 没有这个字段，但 `a0 → a1` **保留了符号**——`a1 − a0 > 0` 是逆时针、
`< 0` 是顺时针（`s_curve` 的 `arc2` 就是 `a0 = 2.356 → a1 = 0`，顺时针）。
用 `ctx.arc()` 时要按符号选 sweep 方向，别默认逆时针：

```js
// a = tracks/s_curve.json 的 arcs[i]
// 注意：a.center 是**圆弧圆心**，不是 §2 那个视图中心 cx/cy —— 两者同名过，最容易混
const sweep = a.a1 - a.a0;                                   // 负值 = 顺时针
// y 翻转后：角度取负；逆时针标志 = (sweep > 0)
ctx.arc(px(a.center[0]), py(a.center[1]), a.radius * s, -a.a0, -a.a1, sweep > 0);
```

若改用 `outline` 的 `arcs`：字段名是 `center` / `startAngle` / `endAngle` / `direction`
（半径在 `outerRadius` / `innerRadius`，没有 `radius`），角度差法与符号完全一致，
把 `a.a0/a.a1` 换成 `startAngle/endAngle` 即可；`direction` 可直接用来判断方向，
不必再算差值。

## 4. 两条硬约束

1. **曲线必须用解析圆，不要用导出的折线做判定。**
   `lines` 里的折线按 1.5° 采样，只供显示；`arcs` 才是判定依据
   （规则表 3.R02：128 段折线弦高 0.9cm，与 0.02m 容差同量级，会误判）。
   Canvas 2D 侧画弧的**唯一权威写法在 §3.5**（含 center/radius/width 的区分与方向参数），
   这里不再另给一套 —— 两套写法各自能画对，但从一套取参数、照另一套写就会出岔子。
2. **标线判定界取外沿**：条带已经把 0.15m 线宽画出来了，别再按中心线 ±0.075 估。

## 5. 已核对 / 待确认

- ✅ `tests/canvas2d_smoke.html` 打开即画出三个项目，坐标全部有限值，无 NaN。
- ✅ `tests/verify.mjs` 会证伪：改 `track.wang.json` 任一尺寸而忘记重跑生成器，测试立刻红。
- ✅ 直角直段 **6.80**（12-10 组内拍板，GA 1029 表12 现行下限）；`tracks/right_angle.json`
  已按 6.8 重跑，L 形边拆成 4 段（见 §3.5）。
- ⚠️ 若 Canvas 已经按 `tracks/s_curve.json` 的 `lines` 画曲线，画出来是一根 24.19 m 的直线，
  S 中段偏 5.55 m；改成读 `outline/` 或 `arcs`。
- ⚠️ 坡道车道宽任务表未给，按 GA 1029 下限 3.2 建模，等谭云嘉的考场公示平面图。
