/**
 * `tracks/*.json` 的字段契约（zod）。
 *
 * 这是"场地尺寸单一真相源"的守卫：判定、渲染、三维加载全部读这份数据，
 * 字段一旦写错就在加载时炸，而不是等到判定结果莫名其妙。
 *
 * 与 `src/schema.ts` 的关系：那边是早期的雏形（只有 id/vehicle/lines），
 * 这里补齐到 coords.md §5.2 的完整字段。迁移完成后 schema.ts 应删掉，只留这一份。
 */

import { z } from "zod";

const Vec2 = z.tuple([z.number(), z.number()]);

/** 合法侧单位法向：|n| 必须接近 1（横线参照线的 0 法向除外） */
const NormalVec2 = Vec2.refine(
  ([x, y]) => (x === 0 && y === 0) || Math.abs(Math.hypot(x, y) - 1) < 1e-6,
  { message: "insideNormal 必须是单位向量，或用 [0,0] 表示不判压线" },
);

export const FieldLineSchema = z.object({
  id: z.string().min(1),
  kind: z.string().default("solid"),
  a: Vec2,
  b: Vec2,
  width: z.number().positive(),
  insideNormal: NormalVec2,
  judge: z.enum(["body", "wheel", "none"]),
  /** 这条线属于哪个库位（多库场地用；倒库的 libId 就是 regions 的 id） */
  libId: z.string().optional(),
});

/**
 * 圆弧：`a0` → `a1` 是**带符号**的扫角，`a1 − a0` 为正表示逆时针、为负表示顺时针。
 *
 * 不要假设 `a1 > a0`：`tracks/s_curve.json` 的 `arc2` 就是顺时针（a0 = 2.356, a1 = 0）。
 * 判定实现要按 atan2 差值处理并保留符号，否则会把 S 弯的第二个弯判到反方向去。
 * 这条约定有测试守着：`trackContract.test.ts` 的「圆弧扫角带符号」。
 */
export const ArcSchema = z.object({
  id: z.string().min(1),
  center: Vec2,
  radius: z.number().positive(),
  a0: z.number(),
  a1: z.number(),
  width: z.number().positive(),
  side: z.enum(["in", "out", "both"]),
});

export const PoleSchema = z.object({
  id: z.string().min(1),
  p: Vec2,
  radius: z.number().positive(),
});

export const PoseSchema = z.object({
  x: z.number(),
  y: z.number(),
  theta: z.number(),
});

/** 局部坐标 → 考场坐标：先转 dtheta，再平移 */
export const ToExamFrameSchema = z.object({
  dx: z.number(),
  dy: z.number(),
  dtheta: z.number(),
});

export const SlopeSchema = z.object({
  grade: z.number().min(0).lt(1),
  angleRad: z.number(),
  slopeLength: z.number().positive(),
  horizontalRun: z.number().positive(),
  rise: z.number().positive(),
  note: z.string().optional(),
});

export const PROJECTS = [
  "reverse_park",
  "parallel_park",
  "hill_start",
  "s_curve",
  "right_angle",
] as const;

export const TrackSchema = z.object({
  schema: z.literal("track/1.0"),
  project: z.enum(PROJECTS),
  label: z.string(),
  units: z.literal("m"),
  sources: z.record(z.string(), z.unknown()),
  toExamFrame: ToExamFrameSchema,
  spawn: PoseSchema,
  regions: z.array(
    z.object({
      id: z.string(),
      polygon: z.array(Vec2).min(3),
      tags: z.array(z.string()),
    }),
  ),
  lines: z.array(FieldLineSchema),
  arcs: z.array(ArcSchema),
  poles: z.array(PoleSchema),
  /**
   * 该项目**启用的规则**（键是 ruleId）。规则表 §2 的覆盖矩阵是唯一依据：
   * 键不在里面就是「这个项目不判这条规则」，不是「还没配」。
   * 判定层一律按这里判断启停（R01/R04/R06 都读），别只看线的 `judge` 字段 ——
   * `judge` 只说明线的类型，说明不了项目启不启这条规则。
   */
  rules: z.record(z.string(), z.record(z.string(), z.unknown())),
  bbox: z.object({ x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() }),
  /** 仅坡道：2D 坐标是水平投影，坡度必须另存，否则 R09 的沿坡距离算不对 */
  slope: SlopeSchema.optional(),
  /** 仅直角：拐角参数；direction 决定 R13 判哪一侧的灯（left / right） */
  corner: z.object({
    angleDeg: z.number(),
    innerFillet: z.number(),
    approachLength: z.number(),
    direction: z.enum(["left", "right"]).optional(),
  }).optional(),
  /** 数据本身已知的问题，进 CI 时只提示不失败 */
  openQuestions: z.array(z.string()).optional(),
});

export type Track = z.infer<typeof TrackSchema>;
