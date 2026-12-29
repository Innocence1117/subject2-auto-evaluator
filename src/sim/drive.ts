/**
 * P0-2 可驾驶车辆模型 —— 后轴参考点的自行车模型 + 键盘输入整形。
 *
 * 依据 plans/C-科目二自动评判.md §4.3（参数表 / 离散形式 / 输入整形）：
 *
 *   v_{k+1}     = clamp(v_k + a_k·dt, −v_rev, v_max)
 *   θ_{k+1}     = θ_k + (v_{k+1}/l)·tan δ_k·dt
 *   x_{k+1}     = x_k + v_{k+1}·cos θ_{k+1}·dt
 *   y_{k+1}     = y_k + v_{k+1}·sin θ_{k+1}·dt
 *
 * 半隐式欧拉（θ_{k+1} 再算位置），dt = 1/60。
 * 键盘是 0/1 输入，直接映射会让方向盘瞬间打满：
 *   · 方向盘目标：以 90°/s 趋近（steerCmd 阶梯），再经一阶低通 τ = 0.08s → steer
 *   · 方向盘 ±540°，转向比 540/35 ⇒ δ = steer/15.43，clamp 到 ±35°
 *   · 加速度目标限速率 3 m/s³；v_max 5.5、倒车 1.4；制动 −3、紧急 −6
 *
 * 纯函数、无 DOM（不变量 I3）：node 里可以单测，main.ts 的键盘只负责喂 input。
 */
import type { Pose } from "../judge/types.ts";
import { VEHICLE } from "../judge/engine.ts";

export const DRIVE = {
  /** 定步长 60Hz */
  dt: 1 / 60,
  /** 最大前轮转角（度） */
  maxFrontWheelDeg: 35,
  /** 方向盘总转角（度） */
  maxSteerDeg: 540,
  /** 转向比 i = 540 / 35（δ = steer / i） */
  steerRatio: 540 / 35,
  /** 方向盘目标趋近速度（度/秒） */
  steerRateDegPerS: 90,
  /** 方向盘一阶低通时间常数（秒） */
  steerTauS: 0.08,
  vMax: 5.5,
  vRev: 1.4,
  aMax: 1.5,
  aBrake: 3.0,
  aEmergency: 6.0,
  /** 加速度目标变化率上限（m/s³） */
  jerk: 3.0,
} as const;

export interface DriveState {
  t: number;
  /** 后轴中心 */
  x: number;
  y: number;
  /** 航向（rad） */
  theta: number;
  /** 带符号速度（m/s）：负 = 倒车 */
  v: number;
  /** 方向盘转角（度）：正 = 向左 */
  steer: number;
  /** 方向盘「目标」经 90°/s 限速后的值（一阶低通的输入）；同为正 = 向左 */
  steerCmd: number;
  /** 前轮转角（rad）：δ = clamp(steer / i, ±35°) */
  delta: number;
  /** 当前加速度（m/s²） */
  acc: number;
}

export interface DriveInput {
  /** 油门 */
  throttle?: boolean;
  /** 刹车：前进时 −3 m/s²；停住后继续按 = 倒车（−1.5 m/s² → 至 −1.4 m/s） */
  brake?: boolean;
  /** 倒车（可不按 brake 直接用） */
  reverse?: boolean;
  /** 左打方向（目标 +540°） */
  left?: boolean;
  /** 右打方向（目标 −540°） */
  right?: boolean;
  /** 紧急制动 −6 m/s² */
  emergency?: boolean;
}

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const DEG = Math.PI / 180;

/** 从 spawn 生成初始状态（t=0，静止、方向盘回正） */
export function initialDrive(spawn: { x: number; y: number; theta: number }): DriveState {
  return {
    t: 0,
    x: spawn.x,
    y: spawn.y,
    theta: spawn.theta,
    v: 0,
    steer: 0,
    steerCmd: 0,
    delta: 0,
    acc: 0,
  };
}

/** 一步（默认 dt=1/60）；不修改入参，返回新状态。 */
export function stepDrive(s: DriveState, input: DriveInput = {}, dt = DRIVE.dt): DriveState {
  // ── 1. 方向盘：原始目标 ±540°，以 90°/s 趋近 → steerCmd；再一阶低通 τ=0.08 → steer
  const raw = ((input.left ? 1 : 0) - (input.right ? 1 : 0)) * DRIVE.maxSteerDeg;
  const maxStep = DRIVE.steerRateDegPerS * dt;
  const steerCmd = s.steerCmd + clamp(raw - s.steerCmd, -maxStep, maxStep);
  const alpha = 1 - Math.exp(-dt / DRIVE.steerTauS);
  const steer = s.steer + (steerCmd - s.steer) * alpha;

  // ── 2. 前轮转角：δ = steer / i，clamp ±35°（弧度）
  const deltaDeg = clamp(steer / DRIVE.steerRatio, -DRIVE.maxFrontWheelDeg, DRIVE.maxFrontWheelDeg);
  const delta = deltaDeg * DEG;

  // ── 3. 加速度：目标 → jerk 限速（3 m/s³）
  let aTarget = 0;
  if (input.emergency) aTarget = -DRIVE.aEmergency;
  else if (input.brake) aTarget = s.v > 0 ? -DRIVE.aBrake : -DRIVE.aMax;
  else if (input.reverse) aTarget = -DRIVE.aMax;
  else if (input.throttle) aTarget = DRIVE.aMax;

  const acc = s.acc + clamp(aTarget - s.acc, -DRIVE.jerk * dt, DRIVE.jerk * dt);
  let v = clamp(s.v + acc * dt, -DRIVE.vRev, DRIVE.vMax);
  // 刹车只把它刹停，不会穿到倒车（继续按住才会进入倒车）
  if (input.brake && !input.emergency && s.v > 0 && v < 0) v = 0;

  // ── 4. 后轴自行车模型（半隐式：先用新 v 更新 θ，再用 θ_{k+1} 更新位置）
  const theta = s.theta + (v / VEHICLE.wheelbase) * Math.tan(delta) * dt;
  const x = s.x + v * Math.cos(theta) * dt;
  const y = s.y + v * Math.sin(theta) * dt;

  return { t: s.t + dt, x, y, theta, v, steer, steerCmd, delta, acc };
}

/** 把 drive 状态转成判定引擎的 Pose（判定读同一份位姿帧） */
export function toPose(s: DriveState): Pose {
  return { t: s.t, x: s.x, y: s.y, theta: s.theta, v: s.v };
}

/** 键盘 → DriveInput（main.ts 的 keydown/keyup 直接用它） */
export function inputFromKeys(keys: Set<string>): DriveInput {
  return {
    throttle: keys.has("w") || keys.has("ArrowUp"),
    brake: keys.has("s") || keys.has("ArrowDown"),
    left: keys.has("a") || keys.has("ArrowLeft"),
    right: keys.has("d") || keys.has("ArrowRight"),
    emergency: keys.has(" "),
  };
}

/**
 * 阿克曼转角（一阶）：只用于「哪个轮」的位置/朝向；后轴轨迹由自行车模型唯一确定。
 *   内轮 δ_i = atan(l / (R − w_t/2))， 外轮 δ_o = atan(l / (R + w_t/2))，R = l / tan δ
 * 返回弧度；δ=0 → 两角都是 0。
 */
export function ackermannAngles(deltaRad: number, vehicle = VEHICLE): { inner: number; outer: number } {
  if (Math.abs(deltaRad) < 1e-12) return { inner: 0, outer: 0 };
  const l = vehicle.wheelbase;
  const R = Math.abs(l / Math.tan(deltaRad)); // 转弯半径（取正）
  const s = Math.sign(deltaRad);
  // 内轮（半径 R−w_t/2）转得更大；外轮（R+w_t/2）更小。按转向方向带符号返回。
  return {
    inner: s * Math.atan(l / (R - vehicle.trackWidth / 2)),
    outer: s * Math.atan(l / (R + vehicle.trackWidth / 2)),
  };
}
