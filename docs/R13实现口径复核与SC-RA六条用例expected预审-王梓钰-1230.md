# R13 实现口径复核 + SC 3 / RA 3 六条用例 expected 预审 · 王梓钰

> 依据：本周任务表 20261229—0103（考试周前收口版）· 数据 · 约 1h
> 完成日期：2026-12-30 · GitHub：`wzy-2008`
> 复核基线：`main` 提交 `73a0b64c90`（R13 直角转向灯，14/15 · 201 tests）、GA 1026—2022 原文、`docs/科目二扣分规则表-对内版.md`、`docs/cases.md`、`tracks/right_angle.json`

---

## 意见一：R13 实现口径复核（DDL 12-30）

**一句话意见**：δ = 前轮转角 `frontWheelDeg`、两条独立 violation 不去重、side 读 `corner.direction` 三条全部按 12-23 预审落地；「已出弯」改用 `right_angle_zone` 是**对的修正**（我 12-23 建议的 `right_angle_road` 不成立）；仅剩 `T_hold=3.0s` 的国标来源标注和一处代码注释残留需补。

### 逐条对照 12-23 预审意见

| 12-23 预审条目 | 实现（`src/judge/rules/r13.ts`） | 结论 |
|---|---|---|
| 2. δ 须明确为**前轮转角**，不是方向盘角 ±540°；`v > 0.2` 防静止打方向 | 新增独立字段 `Pose.frontWheelDeg`（`src/judge/types.ts:21`），与 `Pose.delta`（方向盘角）分离；`iTurn` 判 `abs(frontWheelDeg) > steerDeg && v > 0.2`；缺该字段的旧轨迹 `iTurn < 0` 直接不判，不把「没数据」当「没开灯」 | ✅ 通过 |
| 3. 两条独立扣分项，同 `ruleId` 可多条，**不能按 ruleId 去重** | ① `not_on` / `wrong_side` 与 ② `not_off` 分别 `out.push`，无去重；`r13.test.ts` 有「两条独立 → 80 分」单测 | ✅ 通过 |
| 4. `side` 不写死左转，从 `corner.direction` 读 | `direction === "right" ? "right" : "left"`；单测 `direction=right` 时左灯判 `wrong_side` | ✅ 通过 |
| 5. `T_off=3.0` 是宽限窗口，不是额外扣分项 | `win2 = [tStraight, tStraight + tOff]` 全程亮才记 `not_off`，扣 10 分 | ✅ 通过 |
| 3. 「已出弯」按车尾完全驶出 **`right_angle_road`** 判 | 实现改用 **`right_angle_zone`**，四角全在 zone 外 | ✅ **实现正确，原预审建议需修正**（理由见下） |
| 1. `T_hold = 3.0s` 不是 GA 1026 科目二原文，属项目加严，须标注来源 | 沿用规则表 `T_hold=3.0`，注释依据只引 §6.2.3.6 b)/c)，未标注 3s 来源 | ⚠️ 待补标注（不影响判定） |

### 需要修订的一处预审结论：「已出弯」区域

我 12-23 建议用 `right_angle_road`，**经核对 `tracks/right_angle.json` 的几何，该建议不成立**，实现改得好：

- `right_angle_zone` = L 形项目区：`[[0,0],[6.8,0],[6.8,6.8],[3.2,6.8],[3.2,3.6],[0,3.6]]`（转弯段终点 y = 6.8）
- `right_angle_road` = 12-18 给 R02 凹角补的延长路：`[[-5,0],[6.8,0],[6.8,12],[3.2,12],[3.2,3.6],[-5,3.6]]`（延长到 y = 12.0）

若按 `right_angle_road` 判出弯，车尾要开过 y = 12 才算「出弯」，而那一刻 R02 早已判「开出路面」（车轮越过 y = 12 边界），`not_off` 会永远来不及触发或只能与 R02 不合格同时出现。按 `right_angle_zone` 判「车尾完全驶出直角项目区」，与 `docs/phases.md` 的完成条件一致，tStraight = 11.0s 落在合理位置。**此条以本次复核结论为准，替换 12-23 预审意见第 3 条。**

### 两处小提醒（不阻塞 01-03 验收）

1. **`T_hold=3.0s` 的依据标注**：GA 1026—2022 §6.2.3.6 b) 只要求「转弯前不使用或错误使用转向灯的，扣 10 分」，**无 3 秒条款**；「开转向灯少于 3s 即转向」出自 **§6.3.2.1.2 w)（科目三通用评判，扣 10 分）**。沿用 3s 窗口与 R07 侧方一致、口径可自洽，但规则表 R13 与 `r13.ts` 注释里应注明「3s 窗口为项目加严，参考 §6.3.2.1.2 w)」，避免答辩时被问「提前 2 秒开灯为什么也扣 10」。
2. **代码注释残留**：`src/judge/rules/r13.ts` 第 10 行、第 17 行仍写「四角全在 `right_angle_road` 外」「用 `right_angle_road` 区域」，而实际代码第 83 行用的是 `right_angle_zone`（第 80–82 行注释已解释原因）。建议把顶部两处注释同步改成 `right_angle_zone`，免得代码自相矛盾。另外 `docs/cases.md` 冒烟表直角行仍写「R13 仍未实现」，可顺手更新。

---

## 意见二：SC 3 + RA 3 六条用例 expected 预审（DDL 01-03）

> 截至 12-30 20:47，`cases/` 下尚无 `SC-STOP-01`、`SC-EDGE-01`、`SC-SUS-01`、`RA-SIG-01`、`RA-SIG-02`、`RA-STOP-01` 六个目录。本条按 `docs/cases.md` 与规则表先给出 expected 口径，待林呈睿 01-02 / 01-03 落地后按此逐条对账，无需重做。

**一句话意见**：6 条 expected 的分值和 `violations.ruleId` 与规则表一致；关键是把 `SC-EDGE-01` 的 1cm 容差反例、`SC-SUS-01` 的区间字段、以及 `RA-SIG-01/02` 各自只出一条 `R13` 这三点写死，别让对照组串味。

| 用例 | 期望结论 | `expected.json` 建议写明的 `violations` | 构造/核验要点 |
|---|---|---|---|
| `SC-STOP-01` | 扣 5 分，95 分 | 1 条 `R03`（`verdict: "deduct"`, `points: 5`） | 弯中**行进中**停车 2.5s（v < 0.10 m/s 持续 ≥ 2.0s）；不得落在任何允许停稳白名单；不应带出 `R02` |
| `SC-EDGE-01` | 通过，100 分 | `[]` | **容差反例**：擦线 1cm < R02 `tol = 0.02`，必须不判；若误判即说明 tol 或轮矩形算错 |
| `SC-SUS-01` | 不合格 | 1 条 `R02`（`verdict: "fail"`），且校验 `tStart` / `tEnd` 区间（约 1.8s）与 `penetration > 0.02` | 连续压线 1.8s 必须给**区间**不是单点；1.8s < R03 的 2.0s 停车阈值，不应带出 `R03` |
| `RA-SIG-01` | 扣 10 分，90 分 | 恰好 1 条 `R13`，`lineId: "R13.not_on"` | 转向前未开左灯；**出弯后必须关灯**，否则 ② 触发变 80 分；同时不得触发 `R02` |
| `RA-SIG-02` | 扣 10 分，90 分 | 恰好 1 条 `R13`，`lineId: "R13.not_off"` | 只造「转完未关」这一项；**`tTurn - 3.0` 到 `tTurn` 左灯必须全程亮**，否则 ① 触发变 80 分；不得触发 `R02` |
| `RA-STOP-01` | 扣 5 分，95 分 | 1 条 `R03`（`points: 5`） | 转弯中停车 2.5s；**标准开灯**（转前 3s 开左灯、出弯后关），不得误触发 `R13`；不得触发 `R02` |

**共性提醒**：每条 `expected.json` 都写明 `violations[].ruleId`（以及 R13 的 `lineId`），便于 `verify_cases` 精确比对；`RA-SIG-01/02` 两条虽各自只出 1 条 `R13`，但「同 `ruleId` 可多条」已在 `r13.test.ts` 单测覆盖（两条都犯 → 80 分）。

---

## 可以直接发群里的版本

> 本周两条数据复核都交了：
> **1. R13 实现口径（12-30）**：δ = 前轮转角 `frontWheelDeg`、两条独立不按 ruleId 去重、side 读 `corner.direction`，都按 12-23 预审落地了；「已出弯」改用 `right_angle_zone` 是对的（我 12-23 建议的 `right_angle_road` 延长到 y=12，车开到那儿 R02 早已判出路面，我这处修正一下）。只需补两点：① `T_hold=3.0s` 不是科目二原文，出自科目三 §6.3.2.1.2 w)，属项目加严要标注；② `r13.ts` 顶部两行注释还写着 `right_angle_road`，顺手同步成 `right_angle_zone`。
> **2. SC 3 + RA 3 六条 expected 预审（01-03）**：分值与 ruleId 与规则表一致；重点是 `SC-EDGE-01` 的 1cm 容差反例必须 0 违规、`SC-SUS-01` 要给压线区间而不是单点、`RA-SIG-01/02` 各自只出一条 R13（别让对照组串味）。详细表在 `docs/R13实现口径复核与SC-RA六条用例expected预审-王梓钰-1230.md`。
>
> 已推 main，作者 wzy-2008。
