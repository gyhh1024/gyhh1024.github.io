---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 6
series_title: 计算机图形学
tags: [计算机图形学, PBR, 光线追踪, 渲染]
title: 计算机图形学 06 · 辐射度量学与渲染方程
summary: 系统定义立体角、辐射通量、辐射强度、辐照度与辐射率，推导朗伯余弦与平方反比衰减、BRDF 三条物理属性，逐项拆解 Kajiya 渲染方程与直接/间接光照。
---

## 本章目标与前置知识

第 5 章的 Phong / Blinn-Phong 能画出像样的光影，但“光强”只是经验参数：不区分总功率、传播距离与表面朝向，也无法解释漫反射为何除以 $\pi$、高光为何不守恒。本章改用物理语言：先用**立体角**丈量方向空间，再用**辐射通量、辐射强度、辐照度、辐射率**描述能量分布，随后引出 **BRDF** 与物理渲染的基石——**Kajiya 渲染方程**。第 7、8 章将在这套记号上展开。

学完本章后，你应当能够：

1. 由球面微元推导 $d\omega=\sin\theta\,d\theta\,d\varphi$，计算球面、半球、圆锥与投影立体角。
2. 定义 $\Phi$、$I$、$E$、$L$ 及其单位与积分关系，解释辐射率沿光线不变。
3. 推导平方反比与 Lambert 余弦律，区分入射/出射余弦并计算 $L_o$。
4. 定义 BRDF，验证非负、互易与能量守恒，掌握半球反射率积分。
5. 逐项拆解 Kajiya 渲染方程，解释 $L_i$ 自洽、直接/间接光与 Neumann 展开。
6. 手算给定场景的出射辐射率，并对应到路径追踪的蒙特卡洛采样。

前置知识：第 1 章的向量点积与叉积、第 5 章的 Lambert 与 Phong 光照、定积分与极坐标变换。

---

## 立体角：用球面面积丈量方向空间

一束光朝哪个方向传播，本质上是在一个二维方向空间里选点。把所有单位方向向量的终点铺在单位球面上，方向就对应球面上的点；一个方向集合的“大小”就是它在球面上覆盖的面积占比。**立体角（Solid Angle）** $\Omega$ 定义为球面面积 $A$ 与半径平方之比：

$$
\Omega = \frac{A}{r^2}, \qquad d\omega = \frac{dA_\perp}{r^2}
$$

其中 $dA_\perp$ 是垂直于观测方向的小面积。立体角无量纲，但工程上常用球面度 $\mathrm{sr}$ 标记。由于面积按 $r^2$ 缩放，同一锥体在任意半径上截出的立体角相同，这正是 $r^2$ 出现在分母中的原因。

在球坐标下，极角 $\theta\in[0,\pi]$ 从 $+z$ 轴量起，方位角 $\varphi\in[0,2\pi]$ 在 $xy$ 平面内量起。纬度圈半径为 $r\sin\theta$，因此球面上一小片区域的南北边长为 $r\,d\theta$、东西边长为 $r\sin\theta\,d\varphi$，面积为

$$
dA = (r\,d\theta)(r\sin\theta\,d\varphi) = r^2\sin\theta\,d\theta\,d\varphi
\implies
d\omega = \sin\theta\,d\theta\,d\varphi
$$

这里的 $\sin\theta$ 是最容易被忽略的雅可比因子：越靠近两极，同样的 $d\varphi$ 对应的纬圈越短，方向越“挤”。由此可以立刻算出几个常用积分：

$$
\int_0^{2\pi}\int_0^\pi \sin\theta\,d\theta\,d\varphi = 4\pi, \qquad
\int_0^{2\pi}\int_0^{\pi/2} \sin\theta\,d\theta\,d\varphi = 2\pi
$$

半角为 $\alpha$ 的圆锥所张立体角为

$$
\Omega_{\text{cone}}(\alpha) = \int_0^{2\pi}\int_0^\alpha \sin\theta\,d\theta\,d\varphi = 2\pi(1-\cos\alpha)
$$

当 $\alpha$ 很小时，$1-\cos\alpha \approx \alpha^2/2$，于是 $\Omega \approx \pi\alpha^2$，与平面圆盘面积公式 $\pi\alpha^2$ 一致——小立体角下方向空间近似平坦。代入 $\alpha = 30^\circ$ 得 $\Omega \approx 2\pi(1-0.8660) \approx 0.8418\ \mathrm{sr}$，约占整个球面 $4\pi$ 的 $6.70\%$；$\alpha = 45^\circ$ 时 $\Omega\approx1.8403\ \mathrm{sr}$，接近半球 $2\pi$ 的 $29.29\%$。

### 投影立体角：余弦加权后的方向面积

若表面法线为 $\hat{\mathbf{n}}$、方向与法线夹角为 $\theta$，则实际参与照明的不是“立体角”本身，而是**投影立体角** $\cos\theta\,d\omega$——因为斜射时同一立体角对应的光束截面在表面上被摊大。对整个上半球积分：

$$
\int_{\mathcal{H}^2}\cos\theta\,d\omega
= \int_0^{2\pi}\int_0^{\pi/2}\cos\theta\sin\theta\,d\theta\,d\varphi
= 2\pi\cdot\frac{1}{2} = \pi
$$

这个 $\pi$ 正是第 5 章 Lambert 公式中 $L_d = \frac{\rho}{\pi}E$ 的来源，下一章也会以 $\int_{\mathcal{H}^2}\cos\theta\,d\omega=\pi$ 作为余弦加权重要性采样的归一化常数。若限制在极角 $\theta\le\theta_{\max}$ 的范围内，则

$$
\int_0^{2\pi}\int_0^{\theta_{\max}}\cos\theta\sin\theta\,d\theta\,d\varphi = \pi\sin^2\theta_{\max}
$$

例如 $\theta_{\max}=60^\circ$ 时投影立体角为 $0.75\pi\approx2.3562\ \mathrm{sr}$，而相应的普通立体角为 $2\pi(1-\cos60^\circ)=\pi\approx3.1416\ \mathrm{sr}$；两者不相等，不能混用。

```svg
<!-- caption: 图 6-1：球面立体角的微分几何——纬圈半径为 r sinθ，因此 dA = r² sinθ dθ dφ、dω = sinθ dθ dφ；对半球再乘 cosθ 积分得到 π -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="sa-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>

  <!-- 左侧：圆锥与球冠 -->
  <rect x="20" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">立体角 Ω = A / r²：用球面面积度量方向</text>

  <!-- 球体：圆心 (150,180) 半径 82 -->
  <circle cx="150" cy="180" r="82" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <ellipse cx="150" cy="180" rx="82" ry="20" fill="none" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <!-- 极轴 -->
  <line x1="150" y1="78" x2="150" y2="272" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <text x="150" y="70" font-size="10" fill="var(--svg-muted)" text-anchor="middle">z 轴</text>

  <!-- 半角 α=50° 的球冠：缘 y=127.3，半宽 62.8 -->
  <path d="M 87.2 127.3 A 62.8 18 0 0 0 212.8 127.3 A 82 82 0 0 0 87.2 127.3 Z"
        fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <!-- 圆锥母线 -->
  <line x1="150" y1="180" x2="87.2" y2="127.3" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <line x1="150" y1="180" x2="212.8" y2="127.3" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <!-- α 角弧 -->
  <path d="M 150 146 A 34 34 0 0 0 124 158.2" fill="none" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="134" y="148" font-size="11" fill="var(--svg-amber)" text-anchor="middle">α</text>
  <text x="200" y="143" font-size="10" fill="var(--svg-muted)" text-anchor="start">r</text>
  <text x="150" y="117" font-size="10" fill="var(--svg-accent)" text-anchor="middle">球冠 A</text>
  <circle cx="150" cy="180" r="3" fill="var(--svg-ink)"/>
  <text x="140" y="193" font-size="10" fill="var(--svg-muted)" text-anchor="end">O</text>

  <!-- 公式 -->
  <text x="205" y="286" font-size="11" fill="var(--svg-ink)" text-anchor="middle">A = 2πr²(1 − cosα)</text>
  <text x="205" y="306" font-size="11" fill="var(--svg-ink)" text-anchor="middle">Ω = A / r² = 2π(1 − cosα)</text>
  <text x="205" y="327" font-size="10" fill="var(--svg-muted)" text-anchor="middle">α = 30° → Ω ≈ 0.8418 sr（占球面 6.70%）</text>

  <!-- 右侧：微分球面片 -->
  <rect x="410" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="595" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">微分球面片：dA = r² sinθ dθ dφ</text>

  <!-- 球面片 -->
  <path d="M 470 112 Q 545 100 620 112 L 620 202 Q 545 214 470 202 Z"
        fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="545" y="164" font-size="12" font-weight="600" fill="var(--svg-teal)" text-anchor="middle">dA</text>

  <!-- 东西向尺寸 r sinθ dφ -->
  <line x1="470" y1="92" x2="620" y2="92" stroke="var(--svg-accent)" stroke-width="1.6" marker-start="url(#sa-acc)" marker-end="url(#sa-acc)"/>
  <text x="545" y="84" font-size="11" fill="var(--svg-accent)" text-anchor="middle">r sinθ dφ</text>

  <!-- 南北向尺寸 r dθ -->
  <line x1="452" y1="112" x2="452" y2="202" stroke="var(--svg-accent)" stroke-width="1.6" marker-start="url(#sa-acc)" marker-end="url(#sa-acc)"/>
  <text x="444" y="161" font-size="11" fill="var(--svg-accent)" text-anchor="end">r dθ</text>

  <!-- 说明与积分 -->
  <text x="595" y="234" font-size="10" fill="var(--svg-muted)" text-anchor="middle">纬圈半径 r sinθ：越靠近极点，dφ 方向越短</text>
  <text x="595" y="260" font-size="11" fill="var(--svg-ink)" text-anchor="middle">dA = (r dθ)(r sinθ dφ) = r² sinθ dθ dφ</text>
  <text x="595" y="284" font-size="11" fill="var(--svg-ink)" text-anchor="middle">dω = dA / r² = sinθ dθ dφ</text>
  <text x="595" y="308" font-size="11" fill="var(--svg-ink)" text-anchor="middle">∫₀²π ∫₀^π sinθ dθ dφ = 4π</text>
  <text x="595" y="330" font-size="10" fill="var(--svg-teal)" text-anchor="middle">∫ 半球 cosθ dω = π（投影立体角）</text>
</svg>
```

---

## 辐射度量学四兄弟：Φ、I、E、L

辐射度量学用四个量从不同粒度描述能量流，它们不是并列关系，而是逐级微分的“通量—方向—面积—投影面积”链条：

| 物理量 | 符号与定义 | 单位 | 直观理解 |
| :--- | :--- | :--- | :--- |
| 辐射通量（Radiant Flux） | $\Phi = dQ/dt$ | $\mathrm{W}$ | 单位时间穿过或发出的总辐射能，是“总功率” |
| 辐射强度（Radiant Intensity） | $I(\omega) = d\Phi/d\omega$ | $\mathrm{W/sr}$ | 点光源在某个方向上的功率密度 |
| 辐照度（Irradiance） | $E = d\Phi/dA$ | $\mathrm{W/m^2}$ | 单位表面积接收到的功率，是“落在表面上的能量” |
| 辐射率（Radiance） | $L = \dfrac{d^2\Phi}{dA\cos\theta\,d\omega}$ | $\mathrm{W/(m^2\cdot sr)}$ | 沿某方向、单位投影面积、单位立体角的功率，即“亮度” |

几个关键区别必须钉死：

1. **$\Phi$ 是总量，$I$ 只对方向求微分。** 一个各向同性点源发出总通量 $\Phi$，因为球面对称，每个方向相同，故 $I = \Phi/(4\pi)$。若 $\Phi=100\ \mathrm{W}$，则 $I=100/(4\pi)\approx7.9577\ \mathrm{W/sr}$。
2. **$E$ 对面积求微分，$L$ 同时对面积的方向求微分。** 辐照度是“把所有方向到达的能量在投影面积上积分”的结果，而辐射率是其中一个方向的微分量，二者的关系是本章最重要的积分公式之一：
   $$
   E(\mathbf{x}) = \int_{\mathcal{H}^2(\mathbf{x})} L_i(\mathbf{x},\omega_i)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i
   $$
3. **$L$ 使用投影面积 $dA\cos\theta$。** 因为一束光垂直穿过截面时截面最小，斜着穿过同一表面元时截面积被摊薄；用投影面积归一化后，辐射率不再随表面朝向“虚增”，成为描述光线本身强度的合适量。
4. **$L$ 是沿光线传播的不变量。** 在真空、无吸收与散射的介质中，辐射率沿一条光线保持不变。考虑距离为 $r$ 的两块小面积 $dA_1,dA_2$，其法线与连线夹角分别为 $\theta_1,\theta_2$。从 $dA_1$ 到 $dA_2$ 的通量为
   $$
   d\Phi = L_1\,dA_1\cos\theta_1\,d\omega_1
   = L_1\,dA_1\cos\theta_1\cdot\frac{dA_2\cos\theta_2}{r^2}
   $$
   反向看同一束光，通量相同，得 $L_2\,dA_2\cos\theta_2\,dA_1\cos\theta_1/r^2 = d\Phi$，因此 $L_1 = L_2$。这就是为什么相机传感器测的是辐射率、为什么远处一面亮墙与近处同样材质的墙看起来亮度相同（只是张角更小）、也是为什么路径追踪追踪的是 $L$ 而不是 $E$：沿路径传递的量正是辐射率。

> [!NOTE]
> 若你熟悉光度学，可以把这几个量与人眼加权版本对应：辐射通量对应光通量（lm），辐射强度对应发光强度（cd），辐照度对应照度（lux），辐射率对应辐亮度（$\mathrm{cd/m^2}$）。在 555 nm 处 $1\ \mathrm{W}\approx683\ \mathrm{lm}$，但本章始终使用辐射度量，因为渲染方程的物理推导不依赖人眼响应曲线。

回到上面的 $100\ \mathrm{W}$ 点源：在距离 $r=2\ \mathrm{m}$ 处、正对光源的表面上，$E = I/r^2 = 7.9577/4 \approx1.9894\ \mathrm{W/m^2}$；若该表面法线与光线成 $60^\circ$，则再乘 $\cos60^\circ$，得 $0.9947\ \mathrm{W/m^2}$。注意这里 $I$ 与 $E$ 的单位、物理含义完全不同：$I$ 描述光源朝某方向的发射能力，$E$ 描述表面接收到的功率密度，中间隔着距离平方与入射角余弦。

---

## 朗伯余弦定律与平方反比衰减

### 平方反比：从球面通量守恒而来

设点源各向同性、总辐射通量 $\Phi$，以它为中心作半径为 $r$ 的球面。通量全部穿过球面，而球面面积为 $4\pi r^2$，因此球面上任意一点的辐照度为

$$
E(r) = \frac{\Phi}{4\pi r^2} = \frac{I}{r^2}
$$

这就是**平方反比衰减**。若表面法线 $\hat{\mathbf{n}}$ 与光源方向 $\hat{\mathbf{l}}$ 夹角为 $\theta$，表面微元 $dA$ 相对光源张开立体角 $d\omega = dA\cos\theta/r^2$，于是

$$
E = \frac{d\Phi}{dA} = I\,\frac{d\omega}{dA} = \frac{I\cos\theta}{r^2}
$$

可见总衰减由两个独立因子组成：距离项 $1/r^2$ 与入射角余弦 $\cos\theta$。第 5 章把光源强度与距离衰减打包进一个经验量 $L_i$，写成 $k_d L_i\cos\theta$；物理写法则是先用 $E=I\cos\theta/r^2$ 求辐照度，再由 $L_o=\rho E/\pi$ 得出射辐射率——旧的漫反射系数 $k_d$ 在这里对应 $\rho$。

> [!WARNING]
> **常见混淆**：很多教程把点光源的 $I$ 直接写进 Lambert 公式而不除 $r^2$，或把 $L_i$ 称为“入射辐射率”却实际当作辐照度使用。第 5 章为了简洁采用了经验记号，本章开始必须严格区分：$L_i$ 是沿方向到达的**辐射率**（$\mathrm{W/(m^2\cdot sr)}$），$E$ 是把它按 $\cos\theta\,d\omega$ 积分后的**辐照度**（$\mathrm{W/m^2}$）。量纲不一致是光照“越调越怪”的根源之一。

### Lambert 余弦定律：入射与出射两个版本

Lambert 余弦定律有两个方向，别混为一谈：

- **入射版本**：斜射时单位表面接收的辐照度按 $\cos\theta_i$ 衰减，即 $E = E_\perp\cos\theta_i$。
- **出射版本**：理想漫反射表面向任意方向发出的辐射率相同，因此沿方向 $\theta_o$ 的辐射强度按 $\cos\theta_o$ 衰减。因为 $d\Phi = L\,dA\cos\theta_o\,d\omega$，对固定 $L$ 与 $dA$，有
  $$
  I(\theta_o) = \frac{d\Phi}{d\omega} = L\,dA\cos\theta_o \propto \cos\theta_o
  $$
  垂直方向强度最大 $I_n = L\,dA$，故 $I(\theta_o) = I_n\cos\theta_o$。

若表面反照率为 $\rho$，入射到 $dA$ 的功率为 $E\,dA$，被反射的功率为 $\rho E\,dA$。漫反射的辐射率与方向无关，记作 $L_o$，则出射功率又可写成

$$
d\Phi_o = L_o\,dA\int_{\mathcal{H}^2}\cos\theta_o\,d\omega_o = \pi L_o\,dA
$$

由能量守恒 $\rho E\,dA = \pi L_o\,dA$，立得

$$
L_o = \frac{\rho}{\pi}E = \frac{\rho}{\pi}\frac{I\cos\theta_i}{r^2}
$$

这同时给出了**理想漫反射表面的 BRDF** $f_r = \rho/\pi$，下一节会从 BRDF 的定义重新推出它。

**手算算例**：仍取 $\Phi=100\ \mathrm{W}$ 的各向同性点源、$r=2\ \mathrm{m}$、入射角 $60^\circ$、反照率 $\rho=0.8$。则 $I=7.9577\ \mathrm{W/sr}$，$E = 7.9577\times0.5/4 = 0.9947\ \mathrm{W/m^2}$，于是

$$
L_o = \frac{0.8}{\pi}\times0.9947 \approx 0.2533\ \mathrm{W/(m^2\cdot sr)}
$$

若这块微元面积为 $0.01\ \mathrm{m^2}$，它接收的功率为 $E\,dA\approx9.947\times10^{-3}\ \mathrm{W}$，反射功率约 $7.958\times10^{-3}\ \mathrm{W}$；把它当作小面光源时，法向辐射强度为 $L_o\,dA\approx2.533\times10^{-3}\ \mathrm{W/sr}$。

---

## BRDF：表面如何把入射光分配到各个出射方向

### 定义与量纲

**双向反射分布函数（Bidirectional Reflectance Distribution Function, BRDF）** 定义为出射辐射率增量与入射辐照度增量之比：

$$
f_r(\mathbf{x},\omega_i,\omega_o)
= \frac{dL_o(\mathbf{x},\omega_o)}{dE_i(\mathbf{x},\omega_i)}
= \frac{dL_o(\mathbf{x},\omega_o)}{L_i(\mathbf{x},\omega_i)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i}
$$

它的单位是 $\mathrm{sr^{-1}}$：分子 $\mathrm{W/(m^2\cdot sr)}$，分母 $\mathrm{W/m^2}$。BRDF 是四维方向对 $(\omega_i,\omega_o)$ 的函数，再加上位置与波长；它由材质与微几何决定，与光照分布无关。把定义写成积分形式：

$$
L_o(\mathbf{x},\omega_o) = \int_{\mathcal{H}^2(\mathbf{x})} f_r(\mathbf{x},\omega_i,\omega_o)\,L_i(\mathbf{x},\omega_i)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i
$$

对 Lambertian 表面，$L_o = \frac{\rho}{\pi}\int_{\mathcal{H}^2} L_i\cos\theta_i\,d\omega_i$，对比定义即得 $f_r = \rho/\pi$，与上一节一致。注意 $f_r$ 不是反射率：它必须以 $\cos\theta_i\,d\omega_i$ 加权积分后才成为能量比例。

### 三条物理属性

| 属性 | 数学表述 | 物理含义 | 违反的后果 |
| :--- | :--- | :--- | :--- |
| 非负性 | $f_r(\omega_i,\omega_o)\ge0$ | 被动表面不会产生负能量 | 负辐射率、采样权重为负、方差爆炸 |
| 互易性（Helmholtz） | $f_r(\omega_i,\omega_o)=f_r(\omega_o,\omega_i)$ | 光路可逆，交换光源与相机结果不变 | 双向算法不一致，能量传输矩阵不对称 |
| 能量守恒 | $\displaystyle\int_{\mathcal{H}^2} f_r(\omega_i,\omega_o)\cos\theta_o\,d\omega_o\le1$ | 反射功率不超过入射功率 | 多次反弹越算越亮、路径追踪估计发散 |

**非负性**排除了“数学上方便”的负值模型；但仅非负远不够——未归一化的 Phong 高光在掠射角就可能让总反射率超过 $1$。

**互易性**来自电磁相互作用的**时间反演对称性**（Helmholtz 互易原理）：交换入射与出射方向，BRDF 不变。它让双向路径追踪、光子映射能反向使用光路，也使能量传输矩阵对称。绝大多数被动材质满足；磁光介质与部分美术导向的 BRDF 是例外。

**能量守恒**需要完整推导。设表面上一点，入射辐射率仅来自 $\omega_i$ 附近一个小立体角 $d\omega_i$，则入射到 $dA$ 的功率为

$$
d\Phi_i = L_i\cos\theta_i\,d\omega_i\,dA
$$

出射到整个半球的功率为

$$
d\Phi_o = dA\int_{\mathcal{H}^2} L_o\cos\theta_o\,d\omega_o
= dA\int_{\mathcal{H}^2} f_r L_i\cos\theta_i\,d\omega_i\cos\theta_o\,d\omega_o
$$

对被动表面，对任意非负入射分布都有 $d\Phi_o\le d\Phi_i$。令 $L_i$ 集中在 $\omega_i$ 附近并取极限，立即得到逐入射方向的约束：

$$
\rho_{\mathrm{dh}}(\omega_i) \equiv \int_{\mathcal{H}^2} f_r(\omega_i,\omega_o)\cos\theta_o\,d\omega_o \le 1
$$

$\rho_{\mathrm{dh}}$ 称为**方向-半球反射率（Directional-Hemispherical Reflectance）**，即该入射方向下反射回半球的能量比例。对 Lambertian 表面：

$$
\rho_{\mathrm{dh}} = \frac{\rho}{\pi}\int_{\mathcal{H}^2}\cos\theta_o\,d\omega_o = \frac{\rho}{\pi}\cdot\pi = \rho
$$

取 $\rho=0.8$ 时 $f_r = 0.8/\pi\approx0.2546\ \mathrm{sr^{-1}}$，半球反射率为 $0.8$，即 $80\%$ 反射、$20\%$ 吸收。理想镜面的 BRDF 是一个 $\delta$ 分布，其半球反射率等于菲涅耳反射率 $F(\theta_i)\le1$。

> [!TIP]
> **白炉测试（White Furnace Test）**：把环境设为各方向辐射率均为 $1$ 的均匀白光。满足能量守恒的 BRDF 必须给出 $L_o\le1$，无损（$\rho_{\mathrm{dh}}=1$）时取等号。它是检验 BRDF 是否多出能量的标准方法；第 8 章会看到，单次散射 GGX 在高粗糙度、$F_0=1$ 时结果低于 $1$，缺口正是缺失的多次散射。

BRDF 只描述反射；描述透射的是双向透射分布函数（BTDF），二者合称 BSDF。理想镜面的 BRDF 含 $\delta$ 函数，属于分布而非普通函数；路径追踪通常为镜面反射单独写分支。

---

## Kajiya 渲染方程：把局部光照升级为全局积分

### 方程与逐项含义

1986 年 Kajiya 在 SIGGRAPH 上提出**渲染方程（The Rendering Equation）**，把“表面出射的光来自哪里”写成一个积分方程：

$$
L_o(\mathbf{x},\omega_o) = L_e(\mathbf{x},\omega_o) + \int_{\mathcal{H}^2(\mathbf{x})} f_r(\mathbf{x},\omega_i,\omega_o)\,L_i(\mathbf{x},\omega_i)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i
$$

逐项拆解如下：

- $\mathbf{x}$：着色点，$\mathbf{n}$ 为表面单位法线。
- $\omega_o$：出射方向（指向相机或上一级反射点）；$L_o(\mathbf{x},\omega_o)$ 是待求的沿该方向离开表面的辐射率。
- $L_e(\mathbf{x},\omega_o)$：表面自身沿 $\omega_o$ 发出的辐射率，只对光源或自发光材质非零。
- $\mathcal{H}^2(\mathbf{x})$：以 $\mathbf{n}$ 为轴的上半球，包含所有可能入射方向。
- $\omega_i$：入射方向（从 $\mathbf{x}$ 指向光源或上一级表面）；$\theta_i$ 为它与 $\mathbf{n}$ 的夹角。
- $f_r$：该点 BRDF（$\mathrm{sr^{-1}}$）；$L_i(\mathbf{x},\omega_i)$：从 $\omega_i$ 方向到达的入射辐射率。
- $(\mathbf{n}\cdot\omega_i)\,d\omega_i$：方向微元对应的投影立体角；乘 $L_i$ 即该方向的辐照度微元。积分把所有入射方向累加为总出射辐射率。

量纲核对：$f_r$ 的 $\mathrm{sr^{-1}}$ 乘以 $L_i$ 的 $\mathrm{W/(m^2\cdot sr)}$、再乘以 $\cos\theta_i$ 与 $d\omega_i$ 的 $\mathrm{sr}$，正好得到 $\mathrm{W/(m^2\cdot sr)}$，与左侧 $L_o$ 一致。

### 自洽性：$L_i$ 其实来自别处的 $L_o$

渲染方程并不是一个可以直接算完的定积分，因为 $L_i$ 本身未知。沿入射方向 $\omega_i$ 发射一条射线，与场景的最近交点记为 $\mathbf{x}'$，则

$$
L_i(\mathbf{x},\omega_i) = L_o(\mathbf{x}',-\omega_i)
$$

其中 $-\omega_i$ 是光线从 $\mathbf{x}'$ 射回 $\mathbf{x}$ 的方向；若射线未击中任何几何，则 $L_i$ 取环境辐射率 $L_{\text{env}}(\omega_i)$。代入后未知函数 $L_o$ 出现在等式两边——这是**第二类 Fredholm 积分方程**，其未知量来自场景所有表面之间相互反射的耦合。

### 直接光、间接光与 Neumann 展开

把入射辐射率按“第一次命中的物体”分成两部分：

$$
L_i = L_i^{\text{dir}} + L_i^{\text{indir}}
$$

$L_i^{\text{dir}}$ 对应射线第一次就击中发射体（或环境）的**直接光照**；$L_i^{\text{indir}}$ 对应先命中其他非发光表面、再反射过来的**间接光照**。于是

$$
L_o = L_e
+ \underbrace{\int_{\mathcal{H}^2} f_r L_i^{\text{dir}}\cos\theta_i\,d\omega_i}_{\text{直接光}}
+ \underbrace{\int_{\mathcal{H}^2} f_r L_i^{\text{indir}}\cos\theta_i\,d\omega_i}_{\text{间接光}}
$$

若把积分算子记作

$$
(Kf)(\omega_o) = \int_{\mathcal{H}^2} f_r(\omega_i,\omega_o)\,f(\omega_i)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i
$$

那么渲染方程就是 $L = L_e + KL$。由于能量守恒保证每次反弹不放大能量，在有吸收或漏光的场景中算子 $K$ 的谱半径小于 $1$，可展开为 Neumann 级数：

$$
L = L_e + KL_e + K^2L_e + K^3L_e + \cdots
$$

其中 $L_e$ 为自发光，$KL_e$ 为直接光，$K^2L_e$ 为 1 次反弹的间接光，$K^kL_e$ 为 $k-1$ 次反弹的间接光。这正是路径追踪的理论依据：从相机出发、经若干次随机反弹后命中光源或环境的每条路径贡献级数中的一项，对所有路径求期望即还原 $L_o$。

```svg
<!-- caption: 图 6-2：Kajiya 渲染方程的几何图像与 Neumann 展开——直接光来自发射体，间接光来自其他表面反射，二者共同构成出射辐射率 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="re-amb" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
    <marker id="re-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="re-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="re-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>

  <!-- 左侧：几何图像 -->
  <rect x="20" y="20" width="390" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="215" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">渲染方程的几何图像：上半球的所有入射方向</text>

  <!-- 表面 -->
  <line x1="45" y1="280" x2="370" y2="258" stroke="var(--svg-ink)" stroke-width="2.2"/>
  <text x="362" y="248" font-size="10" fill="var(--svg-muted)" text-anchor="end">表面</text>

  <!-- x 点与法线 -->
  <circle cx="195" cy="270" r="4.5" fill="var(--svg-ink)"/>
  <text x="183" y="286" font-size="11" fill="var(--svg-ink)" text-anchor="end">x</text>
  <line x1="195" y1="270" x2="195" y2="208" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#re-rose)"/>
  <text x="204" y="212" font-size="11" fill="var(--svg-rose)" text-anchor="start">n</text>

  <!-- 半球弧 -->
  <path d="M 100 270 A 95 95 0 0 1 290 270" fill="none" stroke="var(--svg-border)" stroke-width="1.4" stroke-dasharray="4 3"/>
  <text x="212" y="203" font-size="10" fill="var(--svg-muted)" text-anchor="start">H²</text>

  <!-- 光源与直接光 -->
  <circle cx="78" cy="94" r="11" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <line x1="78" y1="78" x2="78" y2="70" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <line x1="62" y1="94" x2="54" y2="94" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <line x1="66" y1="82" x2="60" y2="76" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="78" y="120" font-size="10" fill="var(--svg-amber)" text-anchor="middle">光源 / 发射体</text>
  <line x1="195" y1="270" x2="104" y2="143" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#re-amb)"/>
  <text x="120" y="152" font-size="10" fill="var(--svg-amber)" text-anchor="start">ω_i（直接）</text>

  <!-- 另一表面与间接光 -->
  <rect x="306" y="78" width="50" height="50" rx="3" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="331" y="68" font-size="10" fill="var(--svg-teal)" text-anchor="middle">另一表面 x′</text>
  <line x1="195" y1="270" x2="300" y2="132" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#re-teal)"/>
  <text x="282" y="168" font-size="10" fill="var(--svg-teal)" text-anchor="start">ω_i（间接）</text>

  <!-- 出射到相机 -->
  <line x1="195" y1="270" x2="332" y2="224" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#re-acc)"/>
  <text x="300" y="247" font-size="11" fill="var(--svg-accent)" text-anchor="start">ω_o</text>
  <rect x="334" y="196" width="34" height="24" rx="4" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <circle cx="351" cy="208" r="7" fill="none" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <text x="351" y="186" font-size="10" fill="var(--svg-muted)" text-anchor="middle">相机</text>

  <!-- 自洽与方程 -->
  <text x="215" y="302" font-size="10" fill="var(--svg-muted)" text-anchor="middle">自洽条件：L_i(x, ω_i) = L_o(x′, −ω_i)</text>
  <text x="215" y="326" font-size="11" fill="var(--svg-ink)" text-anchor="middle">L_o = L_e + ∫  f_r · L_i · (n·ω_i) dω_i</text>

  <!-- 右侧：Neumann 展开 -->
  <rect x="430" y="20" width="350" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="605" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">Neumann 展开：直接光与间接光</text>

  <rect x="452" y="62" width="306" height="36" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="605" y="85" font-size="11" fill="var(--svg-ink)" text-anchor="middle">L_e：自发光（0 次反弹）</text>
  <line x1="605" y1="100" x2="605" y2="110" stroke="var(--svg-muted)" stroke-width="1.4"/>

  <rect x="452" y="112" width="306" height="36" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="605" y="135" font-size="11" fill="var(--svg-ink)" text-anchor="middle">K L_e：直接光照（光源 → x）</text>
  <line x1="605" y1="150" x2="605" y2="160" stroke="var(--svg-muted)" stroke-width="1.4"/>

  <rect x="452" y="162" width="306" height="36" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="605" y="185" font-size="11" fill="var(--svg-ink)" text-anchor="middle">K² L_e：间接光（1 次反弹）</text>
  <line x1="605" y1="200" x2="605" y2="210" stroke="var(--svg-muted)" stroke-width="1.4"/>

  <rect x="452" y="212" width="306" height="36" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="605" y="235" font-size="11" fill="var(--svg-ink)" text-anchor="middle">K³ L_e：间接光（2 次反弹）</text>
  <text x="605" y="270" font-size="12" fill="var(--svg-muted)" text-anchor="middle">⋯</text>
  <text x="605" y="294" font-size="11" fill="var(--svg-ink)" text-anchor="middle">L = L_e + K L_e + K² L_e + K³ L_e + ⋯</text>
  <text x="605" y="318" font-size="10" fill="var(--svg-muted)" text-anchor="middle">K f = ∫  f_r · f · (n·ω_i) dω_i</text>
</svg>
```

> [!IMPORTANT]
> 渲染方程与第 5 章的局部模型并不矛盾，而是它的“完备版”：点光源是 $\delta$ 分布，积分退化为对光源求和；第 5 章的 $S_i$ 是可见性函数，缺失时就是漏掉了遮挡；`ambient` 项是对间接光最粗糙的近似；而 Phong 的 $f_r$ 并不满足能量守恒。理解这一点，才能明白第 8 章为何要费尽力气构造物理合理的 GGX BRDF，以及为什么第 7 章必须用蒙特卡洛而不是解析求积。

---

## 数值算例：给定场景计算某点的出射辐射率

设表面点 $\mathbf{x}$ 为 Lambertian 材质，反照率 $\rho=0.8$，无自发光时 $L_e=0$；我们来算该点的出射辐射率。其 BRDF 为

$$
f_r = \frac{\rho}{\pi} = \frac{0.8}{\pi} \approx 0.25465\ \mathrm{sr^{-1}}
$$

场景中的入射光由四部分组成。记 $G=\int_{\mathcal{H}^2}\cos\theta_i\,d\omega_i$ 为某光源在 $\mathbf{x}$ 处张开的**投影立体角**，则每一部分的贡献都是 $f_r L_i G$（对均匀辐射率），或 $f_r E$（对已给定辐照度的平行光）。

| 入射项 | 给定条件 | 计算 | 贡献 $L_o$ |
| :--- | :--- | :--- | :--- |
| 自发光 $L_e$ | 表面本身微微发光 | 直接给定 | $0.05000$ |
| 太阳（直接光） | 到达表面的辐照度 $E_\odot=2.0\ \mathrm{W/m^2}$（已含余弦） | $0.25465\times2.0$ | $0.50930$ |
| 发光面板（直接光） | $L=1.0\ \mathrm{W/(m^2\cdot sr)}$，$G=0.5\ \mathrm{sr}$ | $0.25465\times1.0\times0.5$ | $0.12732$ |
| 天空环境光 | $L=0.4$ 均匀覆盖上半球，$G=\pi$ | $0.25465\times0.4\times\pi$ | $0.32000$ |
| 邻墙反射（间接光） | $L=0.25$，$G=0.6\ \mathrm{sr}$ | $0.25465\times0.25\times0.6$ | $0.03820$ |

把五项相加：

$$
L_o = 0.05 + 0.50930 + 0.12732 + 0.32 + 0.03820 \approx 1.04482\ \mathrm{W/(m^2\cdot sr)}
$$

分类来看：自发光 $0.05$；直接光（太阳 + 面板）$0.63662$；环境光 $0.32$；间接光（邻墙）$0.03820$。值得注意的是，均匀天空项 $f_r L\pi = \rho L$ 与 $\pi$ 无关：均匀环境下，Lambertian 表面的出射辐射率就是“反照率 × 环境辐射率”，这可以当作一个快速自检。另一点是间接光占比很小（约 $3.7\%$），但恰恰是高保真渲染中最难算的部分——它需要知道邻墙接受到多少光、又反射了多少，也就是必须求解整个场景的耦合方程。

如果把天空 $0.4$ 与邻墙 $0.25$ 都写成“环境光”，然后又把邻墙单独算一遍，就会重复计入并导致亮度偏高。正确的做法是保证 $L_i$ 的分解互不重叠：要么把环境视为直接光源、把其他表面视为间接光；要么统一由路径追踪的“第一次命中”分类，二者只能选其一。这个分类标准也是第 7 章路径追踪器里 `hit_emitter` 与 `hit_environment` 分支的设计依据。

---

## 完整可运行代码：立体角、BRDF 与渲染方程数值验证

下面的 Python 3 程序用解析积分与蒙特卡洛两种方式验证本章的积分，并复现算例数值。`mc_projected_hemisphere` 使用均匀半球采样，读者可以修改采样数观察 $1/\sqrt{N}$ 收敛；第 7 章会把它换成余弦加权、方差更低的采样。

```python
import math
import random


def cone_solid_angle(alpha_deg):
    """半角为 alpha 的圆锥所张立体角：2*pi*(1 - cos(alpha))"""
    a = math.radians(alpha_deg)
    return 2.0 * math.pi * (1.0 - math.cos(a))


def projected_solid_angle(theta_max_deg):
    """极角小于 theta_max 区域的投影立体角 ∫ cosθ dω"""
    a = math.radians(theta_max_deg)
    return math.pi * math.sin(a) ** 2


def mc_projected_hemisphere(n, seed=7):
    """均匀半球采样估计 ∫_H cosθ dω；pdf = 1/(2π)，z ~ U(0,1)"""
    rng = random.Random(seed)
    total = 0.0
    for _ in range(n):
        z = rng.random()
        total += 2.0 * math.pi * z
    return total / n


def radiometry_demo():
    phi = 100.0                        # 辐射通量 W
    intensity = phi / (4.0 * math.pi)  # 各向同性点源辐射强度 W/sr
    r = 2.0
    e_normal = intensity / (r * r)
    e_tilt = e_normal * math.cos(math.radians(60.0))
    rho = 0.8
    l_o = rho / math.pi * e_tilt
    print(f"Phi=100 W -> I = {intensity:.4f} W/sr")
    print(f"r=2 m: E_normal = {e_normal:.4f} W/m^2")
    print(f"theta=60deg: E = {e_tilt:.4f} W/m^2, "
          f"Lambertian L_o = {l_o:.4f} W/(m^2 sr)")


def brdf_demo():
    rho = 0.8
    fr = rho / math.pi
    reflectance = fr * math.pi
    print(f"Lambertian rho=0.8: f_r = rho/pi = {fr:.4f} 1/sr, "
          f"int_H f_r cos domega = {reflectance:.4f}")


def rendering_equation_demo():
    rho = 0.8
    fr = rho / math.pi
    terms = [
        ("emission L_e", 0.05),
        ("sun (E=2.0)", fr * 2.0),
        ("panel (L=1.0, G=0.5)", fr * 1.0 * 0.5),
        ("sky (L=0.4, hemisphere)", fr * 0.4 * math.pi),
        ("indirect wall (L=0.25, G=0.6)", fr * 0.25 * 0.6),
    ]
    print("Rendering equation terms (rho=0.8, f_r=0.2546):")
    for name, value in terms:
        print(f"  {name:<34s} = {value:.4f}")
    print(f"  total L_o = {sum(v for _, v in terms):.4f} W/(m^2 sr)")


if __name__ == "__main__":
    print(f"cone(alpha=30deg): Omega = {cone_solid_angle(30.0):.4f} sr, "
          f"sphere fraction = {cone_solid_angle(30.0) / (4 * math.pi) * 100:.2f}%")
    print(f"projected solid angle (theta<60deg): "
          f"{projected_solid_angle(60.0):.4f} sr")
    est = mc_projected_hemisphere(200000, seed=7)
    print(f"MC int_H cos domega (N=200000): {est:.4f} "
          f"(exact {math.pi:.4f}, rel err {abs(est - math.pi) / math.pi * 100:.2f}%)")
    radiometry_demo()
    brdf_demo()
    rendering_equation_demo()
```

预期输出如下：

```text
cone(alpha=30deg): Omega = 0.8418 sr, sphere fraction = 6.70%
projected solid angle (theta<60deg): 2.3562 sr
MC int_H cos domega (N=200000): 3.1388 (exact 3.1416, rel err 0.09%)
Phi=100 W -> I = 7.9577 W/sr
r=2 m: E_normal = 1.9894 W/m^2
theta=60deg: E = 0.9947 W/m^2, Lambertian L_o = 0.2533 W/(m^2 sr)
Lambertian rho=0.8: f_r = rho/pi = 0.2546 1/sr, int_H f_r cos domega = 0.8000
Rendering equation terms (rho=0.8, f_r=0.2546):
  emission L_e                       = 0.0500
  sun (E=2.0)                        = 0.5093
  panel (L=1.0, G=0.5)               = 0.1273
  sky (L=0.4, hemisphere)            = 0.3200
  indirect wall (L=0.25, G=0.6)      = 0.0382
  total L_o = 1.0448 W/(m^2 sr)
```

注意蒙特卡洛估值为 $3.1388$，与精确值 $\pi\approx3.1416$ 相差 $0.09\%$；这是 $1/\sqrt{N}$ 统计误差的正常表现，而不是公式错误。把 $N$ 扩大四倍，误差大致应减半。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 点光源随距离变化异常，或整体过暗/过亮 | 把辐射强度 $I$ 直接当成辐照度 $E$，漏了 $1/r^2$ 或 $\cos\theta$；或把 $L_i$ 与 $E$ 混用 | 统一量纲：$E=I\cos\theta/r^2$，$L_o=f_r E$；检查每个量的单位 |
| 漫反射结果整体差一个 $\pi$ 倍 | 漏掉 Lambert 的 $1/\pi$，或把立体角当作投影立体角，或误用 $\int_{\mathcal{H}^2}d\omega=2\pi$ 代替 $\pi$ | 对 Lambertian 做白炉测试：环境 $L=1$ 时出射必须为 $\rho$；检查投影立体角积分 $\int\cos\theta\,d\omega=\pi$ |
| 多光源亮度随“采样方向数”变化 | 对若干离散方向直接累加 $L_o$，却未乘 $\cos\theta_i\,d\omega_i$；方向采样不均匀 | 用投影立体角/立体角权重归一化，或改用蒙特卡洛估计 $\frac{1}{N}\sum f_r L_i\cos\theta_i/p(\omega_i)$ |
| 多次反弹后画面越来越亮、路径追踪不收敛 | BRDF 违反能量守恒（$\rho_{\mathrm{dh}}>1$），或忘记乘 $\cos\theta$，或把反射率重复计入 | 检查每个 BRDF 的半球积分不超过 $1$；用白炉测试；限制最大反弹次数并检查吞吐量是否增长 |
| 画面中环境光与间接光重复叠加，整体发白 | 环境/天空与其他表面反射重复计入 $L_i$ | 明确 $L_i$ 的互斥分解：环境/光源算直接光，其他表面算间接光；或统一用“第一次命中”分类 |
| 相机画面偏灰、亮度与数值对不上 | 把线性辐射率直接当 sRGB 写入显示缓冲，或对 sRGB 值做积分 | 渲染在线性空间进行，显示前做曝光/色调映射与 OETF；不要用 sRGB 值做积分 |
| 入射光方向符号反了，背光面反而被照亮 | 混淆“从表面指向光源”的 $\omega_i$ 与“从光源指向表面”的方向，导致 $\cos\theta_i<0$ | 约定 $\omega_i$ 从 $\mathbf{x}$ 指向光源；积分前测试 $\mathbf{n}\cdot\omega_i>0$ 并裁剪 |

---

## 本章小结

- **立体角**是方向空间的面积度量，球坐标下 $d\omega=\sin\theta\,d\theta\,d\varphi$；球面 $4\pi$、半球 $2\pi$、圆锥 $2\pi(1-\cos\alpha)$；余弦加权的投影立体角 $\int_{\mathcal{H}^2}\cos\theta\,d\omega=\pi$ 是 Lambert $1/\pi$ 的根源。
- **四个辐射量**：$\Phi$（通量，W）、$I=d\Phi/d\omega$（强度，W/sr）、$E=d\Phi/dA$（辐照度，W/m²）、$L=d^2\Phi/(dA\cos\theta\,d\omega)$（辐射率，W/(m²·sr)）；$E=\int L\cos\theta\,d\omega$，且 $L$ 在真空沿光线不变。
- **衰减与漫反射**：各向同性点源 $I=\Phi/(4\pi)$，表面辐照度 $E=I\cos\theta/r^2$；Lambertian 表面出射强度 $I(\theta_o)=I_n\cos\theta_o$，出射辐射率 $L_o=\rho E/\pi$。
- **BRDF**：$f_r=dL_o/dE_i$，单位 $\mathrm{sr^{-1}}$；满足非负、互易（Helmholtz）与能量守恒 $\int_{\mathcal{H}^2}f_r\cos\theta_o\,d\omega_o\le1$；Lambertian 的 $f_r=\rho/\pi$，半球反射率为 $\rho$。
- **渲染方程**：$L_o=L_e+\int_{\mathcal{H}^2}f_r L_i\cos\theta_i\,d\omega_i$，其中 $L_i(\mathbf{x},\omega_i)=L_o(\mathbf{x}',-\omega_i)$ 使方程自洽；拆成直接光与间接光，展开为 Neumann 级数 $L=\sum_{k\ge0}K^kL_e$，这正是路径追踪的数学基础。
- **数值算例**：$\rho=0.8$ 的 Lambertian 表面在太阳、面板、均匀天空、邻墙间接光与自发光共同作用下，出射辐射率约为 $1.0448\ \mathrm{W/(m^2\cdot sr)}$。

至此，光与表面的物理描述已经闭合。下一章将把渲染方程真正变成算法：用射线与三角形、AABB、BVH 求交找到 $L_i$ 的来源，用蒙特卡洛积分与重要性采样估计积分，用俄罗斯轮盘赌终止递归，并亲手写出一个可运行的球体路径追踪器。

---

## 动手练习与思考题

**练习 1（立体角与投影立体角）**：求半角为 $45^\circ$ 的圆锥所张立体角，以及它占整个半球（$2\pi$）的百分比；再求该圆锥范围内（$\theta\le45^\circ$）的投影立体角 $\int\cos\theta\,d\omega$。比较两者并解释差异。

<details>
<summary>参考答案与解题思路</summary>

圆锥半角 $\alpha=45^\circ$ 时：

$$
\Omega = 2\pi(1-\cos45^\circ) = 2\pi\left(1-\frac{\sqrt{2}}{2}\right) \approx 1.8403\ \mathrm{sr}
$$

占半球比例：

$$
\frac{1.8403}{2\pi} \approx 0.2929 = 29.29\%
$$

（占整个球面则为 $14.64\%$。）

投影立体角：

$$
\int_0^{2\pi}\int_0^{45^\circ}\cos\theta\sin\theta\,d\theta\,d\varphi
= 2\pi\left[\frac{\sin^2\theta}{2}\right]_0^{45^\circ}
= \pi\sin^2 45^\circ = \frac{\pi}{2} \approx 1.5708\ \mathrm{sr}
$$

两者不相等：投影立体角对每个方向乘了 $\cos\theta$，把靠近地平线（$\theta$ 大）的方向权重压低，因此结果小于普通立体角。在渲染方程中，入射辐射率必须乘 $\cos\theta_i$ 后再积分，所以实际参与能量计算的是投影立体角而不是立体角。

</details>

**练习 2（辐射量换算与 Lambert 表面）**：一个各向同性点源的辐射通量 $\Phi=200\ \mathrm{W}$。求：(a) 辐射强度 $I$；(b) 距离 $r=3\ \mathrm{m}$、入射角 $45^\circ$ 处的辐照度 $E$；(c) 若该处表面为反照率 $\rho=0.7$ 的 Lambertian 材质，出射辐射率 $L_o$ 是多少？(d) 若该处微元面积为 $0.02\ \mathrm{m^2}$，接收到的总功率是多少？

<details>
<summary>参考答案与解题思路</summary>

(a) 各向同性点源：

$$
I = \frac{\Phi}{4\pi} = \frac{200}{4\pi} \approx 15.9155\ \mathrm{W/sr}
$$

(b) 平方反比与余弦：

$$
E = \frac{I\cos\theta}{r^2} = \frac{15.9155\times\cos45^\circ}{3^2} \approx \frac{15.9155\times0.70711}{9} \approx 1.2504\ \mathrm{W/m^2}
$$

(c) Lambertian 出射辐射率：

$$
L_o = \frac{\rho}{\pi}E = \frac{0.7}{\pi}\times1.2504 \approx 0.2786\ \mathrm{W/(m^2\cdot sr)}
$$

(d) 接收功率：

$$
\Phi_{\text{in}} = E\,dA = 1.2504\times0.02 \approx 0.02501\ \mathrm{W}
$$

其中被反射的功率为 $\rho\Phi_{\text{in}}\approx0.01751\ \mathrm{W}$。注意 $E$ 与 $L_o$ 的单位分别是 $\mathrm{W/m^2}$ 与 $\mathrm{W/(m^2\cdot sr)}$，不能直接相加。

</details>

**练习 3（BRDF 三条属性的验证）**：考虑如下 BRDF（$\theta_i,\theta_o$ 为入射、出射方向与法线的夹角）：

$$
f_r = \frac{1}{\pi}\left(a + b\cos\theta_i\cos\theta_o\right)
$$

其中 $a,b$ 为常数。(a) 证明它自动满足互易性；(b) 给出非负性条件；(c) 推导半球反射率 $\rho_{\mathrm{dh}}(\omega_i)$，并给出能量守恒对 $a,b$ 的约束；(d) 判断 $a=0.5,b=0.6$ 与 $a=0.9,b=0.6$ 是否合法。

<details>
<summary>参考答案与解题思路</summary>

(a) 表达式对 $\cos\theta_i$ 与 $\cos\theta_o$ 完全对称，交换 $\omega_i,\omega_o$ 后不变，故互易性自动成立。

(b) 非负性要求对一切 $x=\cos\theta_i\in[0,1]$、$y=\cos\theta_o\in[0,1]$ 有 $a+bxy\ge0$。若 $b\ge0$，最小值在 $x=y=0$ 处，条件为 $a\ge0$；若 $b<0$，最小值在 $x=y=1$ 处，条件为 $a+b\ge0$。

(c) 半球反射率：

$$
\rho_{\mathrm{dh}}(\omega_i)
= \int_{\mathcal{H}^2} f_r\cos\theta_o\,d\omega_o
= \frac{1}{\pi}\int_0^{2\pi}\int_0^{\pi/2}\left(a+b\cos\theta_i\cos\theta_o\right)\cos\theta_o\sin\theta_o\,d\theta_o\,d\varphi
$$

利用 $\int_{\mathcal{H}^2}\cos\theta_o\,d\omega_o=\pi$ 与 $\int_{\mathcal{H}^2}\cos^2\theta_o\,d\omega_o=2\pi\int_0^{\pi/2}\cos^2\theta_o\sin\theta_o\,d\theta_o=2\pi/3$，得

$$
\rho_{\mathrm{dh}}(\omega_i) = a + \frac{2}{3}b\cos\theta_i
$$

能量守恒要求对所有 $\cos\theta_i\in[0,1]$ 有 $\rho_{\mathrm{dh}}\le1$。若 $b\ge0$，最大值在 $\cos\theta_i=1$ 处，条件为 $a+\frac{2}{3}b\le1$；若 $b<0$，最大值在 $\cos\theta_i=0$ 处，条件为 $a\le1$。

(d) $a=0.5,b=0.6$：非负要求 $a\ge0$ 满足；能量要求 $0.5+0.4=0.9\le1$ 满足，合法（法向入射反射率 $0.9$，掠射 $0.5$）。$a=0.9,b=0.6$：能量要求 $0.9+0.4=1.3>1$，不合法——法向入射时反射的能量比入射还多，多次反弹会发散。

</details>

**练习 4（渲染方程数值计算）**：某点 BRDF 恒为 $f_r=0.6/\pi\ \mathrm{sr^{-1}}$，无自发光。入射光包括：(i) 一束平行光，到达表面的辐照度 $E=3.0\ \mathrm{W/m^2}$；(ii) 均匀环境，$L=0.2\ \mathrm{W/(m^2\cdot sr)}$ 覆盖整个上半球；(iii) 一块间接反射面，$L=0.8\ \mathrm{W/(m^2\cdot sr)}$，在表面处张开的投影立体角 $G=0.4\ \mathrm{sr}$。求三部分对 $L_o$ 的贡献与总出射辐射率，并指出哪些属于直接光、哪些属于间接光。

<details>
<summary>参考答案与解题思路</summary>

$f_r = 0.6/\pi \approx 0.190986\ \mathrm{sr^{-1}}$。

(i) 平行光：辐照度已含余弦，贡献

$$
L_o^{(1)} = f_r E = \frac{0.6}{\pi}\times3.0 \approx 0.57296
$$

(ii) 均匀环境：投影立体角 $G=\pi$，贡献

$$
L_o^{(2)} = f_r L G = \frac{0.6}{\pi}\times0.2\times\pi = 0.6\times0.2 = 0.12
$$

（注意 $\pi$ 恰好约掉，均匀环境下 Lambertian 表面对环境的响应就是 $\rho L$。）

(iii) 间接反射面：$G=0.4$，贡献

$$
L_o^{(3)} = f_r L G = \frac{0.6}{\pi}\times0.8\times0.4 \approx 0.06112
$$

总和：

$$
L_o = 0.57296 + 0.12 + 0.06112 \approx 0.75407\ \mathrm{W/(m^2\cdot sr)}
$$

分类：平行光与均匀环境属于直接光（射线第一次命中光源/环境）；间接反射面属于间接光（射线先命中另一表面）。若把环境与间接面重复计入，或把均匀环境当成 $L=0.2$ 与 $G=1$ 而非 $G=\pi$，都会得到错误结果——后者漏掉 $\pi$ 后环境项只剩约 $0.0382$，错得最隐蔽。

</details>
