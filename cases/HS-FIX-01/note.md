# HS-FIX-01 · 坡道 · 前保险杠越过桩杆线 60cm（R09）

**期望结论**：不合格（`R09@hill_stop_pole_line`，t=17.6 s，偏离 0.60 m）。

## 这条测什么
把停车点往后推 **沿坡 60cm**（x_stop = X_STD + 0.60·cos(坡角)），d = +0.60 > dFail 0.50 → R09 不合格。
其余同 HS-STD-01（右 25cm、停 1.45s、准时起步）→ **只报 R09 一条**。

## 为什么用 cos
`slope.note`：沿坡距离 = dx / cos(atan(grade))（grade=0.10 → 0.099669 rad）。
`0.60·cos` 的水平位移 → 除以 cos 后正好 0.6000m。
