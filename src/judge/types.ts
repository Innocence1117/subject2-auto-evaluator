/** 判定层共用类型。纯数据，不依赖 DOM / Three.js。 */

export type Vec2 = [number, number];

/** 一帧位姿：后轴中心 + 车头方向（弧度） */
export interface Pose {
  t: number;
  x: number;
  y: number;
  theta: number;
  /** 带符号速度，m/s；倒车为负 */
  v?: number;
  /** 方向盘转角（度）：正 = 向左，负 = 向右。可选；缺省视为 0（R07 用） */
  delta?: number;
  /** 该采样点的转向灯状态。可选；缺省按 "none"（R07 用） */
  signal?: "left" | "right" | "none";
  /**
   * 前轮转角（度），正 = 向左。R13 用（δ_turn=5° 是这个，不是方向盘角）。
   * 与 `delta`（方向盘转角）区分：δ = steerWheel / 15.43，±35° clamp。
   */
  frontWheelDeg?: number;
}

/** 场地线（与 tracks/*.json 的 FieldLine 同构） */
export interface FieldLine {
  id: string;
  kind?: string;
  a: Vec2;
  b: Vec2;
  width: number;
  /** 指向合法一侧的单位法向；[0,0] 表示该线不判压线 */
  insideNormal: Vec2;
  judge: "body" | "wheel" | "none";
  /**
   * 这条线属于哪个库位（`regions[].id`）。多库场地（倒库左右两库）**必须给**：
   * 否则车正常停在左库，也会落在右库那条线的"非法侧"被判出线。
   */
  libId?: string;
}

/** 参考车几何（换车型时换这一份） */
export interface VehicleSpec {
  length: number;
  width: number;
  wheelbase: number;
  frontOverhang: number;
  rearOverhang: number;
  trackWidth: number;
}

/** 场地区域（触发区 / 库位 / 车道），与 tracks/*.json 的 `regions[]` 同构 */
export interface Region {
  id: string;
  polygon: Vec2[];
  tags: string[];
}

/**
 * 纯时序规则的量化证据，单位 s（目前只有 R04 用）。
 *
 * 几何违规的证据是"越界多深"（`penetration`），时序违规的证据是"拖了多久"，
 * 两者形状不同，所以分开留字段，而不是把秒塞进米里。
 */
export interface TimingEvidence {
  /** 项目内耗时 = tEnd − tStart */
  duration: number;
  /** 该项目的允许时间 */
  limit: number;
  /** 超时量 = duration − limit（>0 才成立） */
  overrun: number;
}

/** 一条违规。字段与规则表 §5 对齐，缺一即视为实现不合规。 */
export interface Violation {
  ruleId: string;
  /** 秒，0.01 精度 */
  tStart: number;
  tEnd: number;
  /** 越界深度，m，取全程最大值；纯时序规则（R04）无几何深度，记 0 */
  penetration: number;
  /** 哪个部位：body / 左前轮 / 右后轮 … */
  part: string;
  /** 触发对象 id：线 id；时序规则的触发区（区域 id）；（原 R08 的桩杆 id，R08 已于 2026-12-17 停用） */
  lineId: string;
  /** 时序规则的"拖了多久"（R04）；几何违规不需要这个字段 */
  timing?: TimingEvidence;
  /**
   * 这是"扣分"还是"不合格"（规则表 §5 的 `verdict`）：
   *  `fail` 不合格（R01/R04/R05/R06…）、`deduct` 扣分（R03 等）。
   * 引擎按它算分：100 − Σpoints，跌破 80 判不合格。
   */
  verdict?: "fail" | "deduct";
  /** 扣分值（正数，例如 5）；不合格规则不填 */
  points?: number;
  worst: { t: number; pose: Pose };
}

export interface ArcSpec {
  id: string;
  center: Vec2;
  radius: number;
  a0: number;
  a1: number;
  width: number;
  side?: string;
}

export interface SlopeSpec {
  grade: number;
  angleRad: number;
  slopeLength: number;
  horizontalRun: number;
  rise: number;
  note?: string;
}

export interface TrackLike {
  project: string;
  lines: FieldLine[];
  /** 曲线行驶的圆弧（R02 用；lines 是弦，判不了） */
  arcs?: ArcSpec[];
  /** 判定用的区域多边形（R04 的触发区在 tags 里含 "zone"） */
  regions?: Region[];
  /** 坡道（R09/R11/R12 的沿坡距离换算用） */
  slope?: SlopeSpec;
  rules?: Record<string, unknown>;
}

export interface JudgeResult {
  verdict: "pass" | "fail";
  /** 满分 100；只有扣分类规则会改它 */
  score: number;
  failReason?: string;
  violations: Violation[];
}
