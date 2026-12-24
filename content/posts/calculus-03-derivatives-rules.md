---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 3
series_title: 微积分
tags: [微积分, 导数, 链式法则, 计算图]
title: 微积分 03 · 导数、微分与求导法则完整证明
summary: 从割线到切线讲清导数、微分与局部线性逼近；把积商法则、链式法则、反函数与隐函数求导、莱布尼茨公式的证明收进折叠块，主流程配自动微分小引擎、差分校验、面试速查和 20 分钟实战。
---

## 本章目标与前置知识

上一章用连续性保证了“输入小扰动、输出小变化”；这一章要回答更强的两个问题：**变化有多快？在一点附近能不能用直线代替曲线？** 导数和微分就是这两个问题的答案。对程序员而言，本章真正的主题是**局部导数如何沿计算图传播**——这正是反向传播、自动微分和数值梯度的共同基础。

读完本章，你应当能够：

- 用差商极限定义导数，用 `dy` 与 `Δy` 的差别解释“局部最佳线性逼近”，并估算 `√4.08` 这类小增量近似。
- 区分可导与连续、可导与可微，能举出 `|x|`、`x^(1/3)` 等连续但不可导的反例。
- 独立写出和差、积、商与链式法则的证明思路，说清链式法则为什么能支撑反向传播。
- 熟练使用反函数求导、隐函数求导、对数求导与莱布尼茨公式，知道各自适合什么题型/工程场景。
- 查表使用基本初等函数、双曲函数、反双曲函数的导数，并处理参数方程与极坐标曲线。
- 用 Python 中心差分校验解析导数与自动微分结果，定位“梯度写错”的常见原因。

前置知识为前两章的极限四则运算、两个重要极限以及函数连续性概念。代码部分只需基础 Python 与 `math`；若环境里有 PyTorch/JAX，实战任务可以与框架的 `autograd` 对照。

> 阅读建议：主流程读定义、法则、速查表、代码和排错；证明、长算例与高阶导数推导都在“数学推导（可选看）”折叠块里。面试前重点看链式法则、`x^x` 求导、参数方程二阶导和数值梯度校验。

## 程序员视角：这章用在哪

**第一场景：深度学习与所有“梯度优化”。** 神经网络的每一层都是一个复合函数，损失对参数的导数靠链式法则逐层相乘得到；PyTorch、JAX、TensorFlow 的自动微分引擎，本质上就是本章计算图的工程实现。你不需要手推每个梯度，但必须看得懂 `dy/dx = (dy/du)(du/dx)`，才能在梯度爆炸、梯度消失、自定义算子梯度写错时定位问题。调参时遇到的“学习率太大振荡、太小不收敛”，本质是在看损失曲面沿负梯度方向的局部性态；本章的线性逼近告诉你为什么小步长才可靠。

**第二场景：图形、物理与游戏。** 曲线和曲面的切线、法线、速度、加速度、曲率，全部是导数；参数方程描述摆线、贝塞尔曲线、相机轨迹，极坐标描述雷达扫描、角色朝向、粒子发射方向。图形引擎里的旋转矩阵求导、动画缓动曲线（ease-in/ease-out）的斜率、物理引擎的数值积分，都要求你会对复合函数和参数方程求导。很多“小角度近似”“一阶线性化”也直接来自本章的微分。

**第三场景：数值计算与排错。** 解析导数写错是最难查的 bug 之一：代码能跑、损失能降，但结果比预期差一点。工程上通用的排查手段是**数值梯度校验**：用中心差分 `(f(x+h) − f(x−h)) / (2h)` 对照解析导数或自动微分结果，相对误差超过 1e-5 就要怀疑实现。注意 h 不是越小越好：第五章会从泰勒余项给出最优步长，本章先建立“步长过大有截断误差、过小有浮点抵消”的直觉。

- **AI / 推荐 / 搜索**：反向传播、Embedding 梯度、LayerNorm 的导数、自定义损失函数的梯度校验。
- **图形 / 音视频 / 游戏**：参数曲线切线、法线、极坐标运动、插值函数斜率、物理引擎的力与加速度。
- **后端 / 量化 / 数据**：增长率与边际成本、复利与连续复利、IRR 求导、敏感性分析。
- **嵌入式 / 控制**：非线性系统的一阶线性化、卡尔曼滤波的雅可比矩阵、传感器标定曲线斜率。
- **可以先跳过的细节**：积商法则与链式法则的完整证明、莱布尼茨归纳证明、反双曲函数推导。先记住法则、计算图直觉和校验手段。

## 割线到切线：导数与局部线性逼近

最核心的问题之一是“瞬时变化率”：位移函数 s(t) 在区间 [a, a+h] 上的平均速度是 `(s(a+h) − s(a)) / h`，几何上对应连接两点的**割线斜率**。让 h 趋于 0，若极限有限存在，就定义函数 f 在 x = a 处的**导数（Derivative）**：

$$
f'(a) = \lim_{h\to 0}\frac{f(a+h) - f(a)}{h} = \lim_{x\to a}\frac{f(x) - f(a)}{x - a}
$$

常见记号还有莱布尼茨的 `dy/dx` 在 x=a 处的值、牛顿的 `ẋ(t)`；把 a 换成自变量 x 就得到导函数 f'(x)。与极限类似，还有左导数（h 从负方向趋于 0）与右导数（h 从正方向趋于 0）；函数在一点可导，当且仅当左右导数均存在且相等。

### 微分：把“曲线”局部当“直线”的严格误差账单

换一个更具工程味的角度：**函数在 a 点可导，本质上是说它能被一条穿过 (a, f(a)) 的直线以高于一阶的精度逼近。** 把差商与 f'(a) 的差记作无穷小 α(h)，移项就得到：

$$
\Delta y = f(a+h) - f(a) = f'(a)h + \alpha(h)h = dy + o(h)
$$

其中 `dy = f'(a)h = f'(a)dx` 是函数增量的**线性主部**，称为函数在 a 处的**微分（Differential）**；它与真实增量 Δy 的差 `o(h)` 不仅趋于 0，而且比 h 本身快得多。在一元微积分中，“可导”与“可微”完全等价；但到多元微积分（第八章）两者会分叉，这是后话。

```svg
<!-- caption: 图 3-1：割线逼近切线与微分线性逼近：真实增量 Δy = dy + o(h)，切线高度增量为微分 dy = f'(a)h -->
<svg viewBox="0 0 760 286" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-d" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr-t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="286" rx="10" fill="var(--svg-bg)"/>
  <rect x="20" y="18" width="465" height="250" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <!-- Axes -->
  <line x1="56" y1="234" x2="462" y2="234" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr-d)"/>
  <line x1="72" y1="248" x2="72" y2="34" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr-d)"/>
  <text x="466" y="238" font-size="13" fill="var(--svg-ink)" text-anchor="start">x</text>
  <text x="64" y="34" font-size="13" fill="var(--svg-ink)" text-anchor="end">y</text>
  <!-- Curve y = f(x) passing through P(160, 190) and Q(360, 82), curving upward -->
  <path d="M 96,214 C 142,202 248,162 360,82 C 392,59 415,44 432,36" fill="none" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <!-- Tangent at P(160,190): slope ≈ -0.35 -> at x=360, y=190-70=120; at x=100, y=211 -->
  <line x1="100" y1="211" x2="424" y2="97.6" stroke="var(--svg-green)" stroke-width="2.2"/>
  <!-- Secant PQ -->
  <line x1="160" y1="190" x2="360" y2="82" stroke="var(--svg-amber)" stroke-width="1.6" stroke-dasharray="6,4"/>
  <!-- Horizontal base dx = h -->
  <line x1="160" y1="190" x2="360" y2="190" stroke="var(--svg-muted)" stroke-width="1.3" stroke-dasharray="4,3"/>
  <line x1="160" y1="190" x2="160" y2="234" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3,3"/>
  <line x1="360" y1="82" x2="360" y2="234" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3,3"/>
  <!-- dy bracket from (360,190) to (360,120) -->
  <line x1="376" y1="122" x2="376" y2="188" stroke="var(--svg-teal)" stroke-width="1.8" marker-start="url(#arr-t)" marker-end="url(#arr-t)"/>
  <text x="384" y="159" font-size="12" font-weight="bold" fill="var(--svg-teal)" text-anchor="start">dy = f'(a)h</text>
  <!-- o(h) bracket from (360,120) to (360,82) -->
  <line x1="376" y1="84" x2="376" y2="118" stroke="var(--svg-rose)" stroke-width="1.8" marker-start="url(#arr-r)" marker-end="url(#arr-r)"/>
  <text x="384" y="105" font-size="12" font-weight="bold" fill="var(--svg-rose)" text-anchor="start">误差 o(h)</text>
  <!-- Δy label on inner left -->
  <line x1="346" y1="84" x2="346" y2="188" stroke="var(--svg-amber)" stroke-width="1.4" marker-start="url(#arr-t)" marker-end="url(#arr-t)"/>
  <text x="340" y="146" font-size="11" fill="var(--svg-amber)" text-anchor="end">Δy</text>
  <!-- Points -->
  <circle cx="160" cy="190" r="4.5" fill="var(--svg-accent)"/>
  <circle cx="360" cy="82" r="4.5" fill="var(--svg-accent)"/>
  <circle cx="360" cy="120" r="4" fill="var(--svg-green)"/>
  <!-- Labels -->
  <text x="160" y="252" font-size="12" fill="var(--svg-ink)" text-anchor="middle">a</text>
  <text x="360" y="252" font-size="12" fill="var(--svg-ink)" text-anchor="middle">a + h</text>
  <text x="260" y="206" font-size="12" fill="var(--svg-muted)" text-anchor="middle">h = dx</text>
  <text x="150" y="179" font-size="11" fill="var(--svg-ink)" text-anchor="end">P(a, f(a))</text>
  <text x="352" y="72" font-size="11" fill="var(--svg-ink)" text-anchor="end">Q(a+h, f(a+h))</text>
  <text x="275" y="114" font-size="11" fill="var(--svg-amber)" text-anchor="middle">割线</text>
  <text x="424" y="90" font-size="11" fill="var(--svg-green)" text-anchor="middle">切线</text>
  <!-- Right summary card -->
  <rect x="502" y="18" width="238" height="250" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="621" y="48" font-size="14" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">局部线性逼近账单</text>
  <rect x="518" y="66" width="206" height="52" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="621" y="88" font-size="12" font-weight="bold" fill="var(--svg-teal)" text-anchor="middle">一阶主部（微分）</text>
  <text x="621" y="108" font-size="12" fill="var(--svg-ink)" text-anchor="middle">f(a+h) ≈ f(a) + f'(a)·h</text>
  <rect x="518" y="132" width="206" height="52" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="621" y="154" font-size="12" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">高阶余项（贴合度）</text>
  <text x="621" y="174" font-size="12" fill="var(--svg-ink)" text-anchor="middle">lim (Δy − dy) / h = 0</text>
  <rect x="518" y="198" width="206" height="52" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="621" y="220" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">放大镜直觉</text>
  <text x="621" y="240" font-size="11" fill="var(--svg-ink)" text-anchor="middle">可导曲线无限放大后就是直线</text>
</svg>
```

例如估算 `√4.08`：令 f(x) = √x，在 a = 4 处 f(4) = 2、f'(4) = 1/4、h = 0.08，则

$$
\sqrt{4.08} \approx 2 + \frac{1}{4}\times 0.08 = 2.02
$$

而真值约为 2.019901，误差仅约 9.9×10⁻⁵，比步长 0.08 小了三个数量级。这就是“一阶近似够用”的典型场景：**只要增量足够小、导数有界，线性化误差是增量平方量级。** 反过来，当步长不小或接近不可导点时，线性逼近就会明显偏离——调参、滤波、图形插值时都要记住这个前提。

<details>
<summary>数学推导（可选看）：微分 dy 与增量 Δy 的误差账单</summary>

由极限定义：

$$
\lim_{h\to 0}\left[\frac{f(a+h)-f(a)}{h} - f'(a)\right] = 0
$$

把括号内记作 $\alpha(h)$，它满足 $\lim_{h\to 0}\alpha(h)=0$。移项得：

$$
\Delta y = f(a+h) - f(a) = f'(a)h + \alpha(h)h
$$

其中 $f'(a)h = dy$，而 $\alpha(h)h = o(h)$。这说明：

1. 误差 $\Delta y - dy = o(h)$，即误差与 $h$ 之比趋于 0，所以 $dy$ 比任何比 $h$ 低阶的近似都更“贴合”真实增量。
2. 反过来说，若存在常数 A 使 $f(a+h)-f(a)=Ah+o(h)$，则两边除以 $h$ 取极限即得 $A=f'(a)$；所以线性主部若存在必唯一，且系数就是导数。
3. 数学上“$f$ 在 $a$ 可导”与“$f$ 在 $a$ 可微（存在线性主部）”在一元情形等价；多元情形需要“所有方向的偏导存在且线性逼近余项为 $o(\|h\|)$”，仅有偏导存在并不够。

对 $\sqrt{4.08}$ 的例子，$f(a+h)=2+\frac14 h-\frac{1}{64}h^2+\cdots$，取 $h=0.08$ 时被舍去的二阶项约为 $\frac{1}{64}\times 0.0064 = 10^{-4}$ 量级，正好对应观测到的误差。

</details>

### 可导必连续与三大经典不可导反例

**定理**：若 f 在 x = a 处可导，则 f 必在 x = a 处连续。

**逆命题绝不成立**：连续函数可以在某些点甚至**所有点**不可导。三类典型反例是：

1. **尖点（Corner）**：`f(x) = |x|` 在 x = 0 处连续，但右导数为 +1、左导数为 −1，左右不相等，故不可导。ReLU 在 0 处是同一类问题（只不过程序里通常按约定取次梯度 0）。
2. **垂直切线（Vertical Tangent）**：`f(x) = x^(1/3)` 在 x = 0 处连续，但差商 `h^(1/3)/h = h^(−2/3)` 趋于 +∞，不满足“有限存在”，故不可导。
3. **魏尔斯特拉斯（Weierstrass）病态函数**：它是一列一致收敛连续函数之和，因而处处连续，但无限嵌套的锯齿使它在实数轴上没有任何一点存在切线。工程上不必构造它，但要知道“连续 + 有界”并不自动带来可导。

<details>
<summary>数学推导（可选看）：可导必连续的证明与三类不可导反例</summary>

**可导必连续**：当 $x \ne a$ 时，写出恒等式：

$$
f(x) - f(a) = \frac{f(x)-f(a)}{x-a}\cdot(x-a)
$$

令 $x \to a$，右侧第一因子趋于有限数 $f'(a)$，第二因子趋于 $0$，由极限乘法法则：

$$
\lim_{x\to a}[f(x) - f(a)] = f'(a) \cdot 0 = 0 \implies \lim_{x\to a} f(x) = f(a)
$$

所以 $f$ 在 $a$ 连续。

**反例 1（尖点）**：$f(x)=|x|$ 在 $x=0$ 处连续，但右导数 $f'_+(0)=\lim_{h\to 0^+}\frac{h}{h}=+1$，左导数 $f'_-(0)=\lim_{h\to 0^-}\frac{-h}{h}=-1$，左右不相等，故不可导。

**反例 2（垂直切线）**：$f(x)=x^{1/3}$ 在 $x=0$ 处连续，但 $\lim_{h\to 0}\frac{h^{1/3}}{h}=\lim_{h\to 0}h^{-2/3}=+\infty$，不满足“有限存在”，故不可导。

**反例 3（魏尔斯特拉斯病态函数）**：$W(x)=\sum_{n=0}^{\infty} a^n \cos(b^n \pi x)$（如 $a=\frac{1}{2}$，$b$ 为大奇数满足 $ab > 1 + \frac{3\pi}{2}$）。它是一列一致收敛连续函数的和，因而处处连续，但无限嵌套的锯齿使它在实数轴上没有任何一点存在切线。

</details>

## 求导法则从定义完整推导

设 u(x)、v(x) 均在 x 处可导。最常用的三条法则是：

$$
(u\pm v)'=u'\pm v',\qquad (uv)'=u'v+uv',\qquad \left(\frac{u}{v}\right)'=\frac{u'v-uv'}{v^2}
$$

**积法则的直觉**：边长为 u、v 的矩形各自增长 Δu、Δv，新增面积是两条细边 `u·Δv + v·Δu` 再加一个小角块 `Δu·Δv`；小角块是高阶小量，除以 h 后趋于 0，于是得到 `(uv)' = u'v + uv'`。很多人第一次会猜成 `u'v'`，用矩形面积想一遍就不会再错。

**链式法则**：若 g 在 a 处可导、f 在 b = g(a) 处可导，则复合函数 F(x) = f(g(x)) 在 a 处可导，且：

$$
F'(a) = f'(g(a))\,g'(a)
$$

读作“外层在 g(a) 处的导数 × 内层在 a 处的导数”。它看起来像分数约分，但**不能**把 `dy/dx` 当普通分数随便拆；严格的证明要处理 g(x) = g(a) 导致的除零漏洞，见折叠块。

```svg
<!-- caption: 图 3-2：y = sin(x² + 1) 的计算图视角：前向计算中间值，反向沿路径把局部导数逐段相乘 -->
<svg viewBox="0 0 760 220" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-fw" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-bw" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="220" rx="10" fill="var(--svg-bg)"/>
  <!-- Forward arrow legend -->
  <text x="380" y="30" font-size="13" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">前向求值（Forward Pass）→</text>
  <!-- Nodes -->
  <rect x="34" y="64" width="96" height="62" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.6"/>
  <text x="82" y="92" font-size="14" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">x</text>
  <text x="82" y="113" font-size="11" fill="var(--svg-muted)" text-anchor="middle">输入变量</text>

  <line x1="130" y1="88" x2="210" y2="88" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr-fw)"/>
  <text x="170" y="79" font-size="11" fill="var(--svg-accent)" text-anchor="middle">t = x²</text>

  <rect x="214" y="64" width="112" height="62" rx="10" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="270" y="92" font-size="14" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">t = x²</text>
  <text x="270" y="113" font-size="11" fill="var(--svg-accent)" text-anchor="middle">局部导数 2x</text>

  <line x1="326" y1="88" x2="406" y2="88" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr-fw)"/>
  <text x="366" y="79" font-size="11" fill="var(--svg-accent)" text-anchor="middle">u = t + 1</text>

  <rect x="410" y="64" width="118" height="62" rx="10" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="469" y="92" font-size="14" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">u = t + 1</text>
  <text x="469" y="113" font-size="11" fill="var(--svg-teal)" text-anchor="middle">局部导数 1</text>

  <line x1="528" y1="88" x2="608" y2="88" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr-fw)"/>
  <text x="568" y="79" font-size="11" fill="var(--svg-accent)" text-anchor="middle">y = sin(u)</text>

  <rect x="612" y="64" width="114" height="62" rx="10" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="669" y="92" font-size="14" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">y = sin(u)</text>
  <text x="669" y="113" font-size="11" fill="var(--svg-green)" text-anchor="middle">局部导数 cos(u)</text>

  <!-- Backward chain arrows -->
  <line x1="612" y1="154" x2="532" y2="154" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr-bw)"/>
  <text x="572" y="174" font-size="11" fill="var(--svg-rose)" text-anchor="middle">∂y/∂u = cos(u)</text>

  <line x1="410" y1="154" x2="330" y2="154" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr-bw)"/>
  <text x="370" y="174" font-size="11" fill="var(--svg-rose)" text-anchor="middle">∂y/∂t = cos(u)·1</text>

  <line x1="214" y1="154" x2="134" y2="154" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr-bw)"/>
  <text x="174" y="174" font-size="11" fill="var(--svg-rose)" text-anchor="middle">dy/dx = 2x·cos(x²+1)</text>

  <text x="380" y="202" font-size="12" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">← 反向传播（Backward Pass）：下游梯度 × 当前局部导数</text>
</svg>
```

### 计算图视角：每条边只管自己的局部导数

把 `y = sin(x² + 1)` 拆成计算图：先算 `t = x²`（局部导数 2x），再算 `u = t + 1`（局部导数 1），最后算 `y = sin u`（局部导数 cos u）。前向只做数值计算，反向从输出往回走，每经过一条边就把“下游梯度 × 当前局部导数”传给上游。于是：

$$
\frac{dy}{dx} = \cos u \cdot 1 \cdot 2x = 2x\cos(x^2+1)
$$

每条边只需要知道自己的局部导数，完全不必关心整张图有多庞大——这就是现代深度学习框架 PyTorch / JAX 能自动对十亿参数网络求导的全部秘密。反向传播不是新数学，它就是链式法则在计算图上的动态规划。

<details>
<summary>数学推导（可选看）：和差、常数倍、积法则与商法则的完整推导</summary>

#### 和差与常数倍

和差法则直接由极限线性性得出：$(u\pm v)' = u' \pm v'$，$(cu)' = cu'$。

#### 积法则

核心是**插入交叉项 $-u(x+h)v(x) + u(x+h)v(x)$**：

$$
\begin{aligned}
\frac{u(x+h)v(x+h) - u(x)v(x)}{h}
&= u(x+h)\frac{v(x+h) - v(x)}{h} + v(x)\frac{u(x+h) - u(x)}{h}
\end{aligned}
$$

注意 $u$ 在 $x$ 处可导**必连续**，所以 $\lim_{h\to 0} u(x+h) = u(x)$。于是令 $h\to 0$，由极限加法和乘法法则立即得到：

$$
(uv)' = u(x)v'(x) + v(x)u'(x)
$$

那块 $\Delta u\,\Delta v$ 被包进了 $(u(x+h)-u(x))\cdot\frac{v(x+h)-v(x)}{h} \to 0\cdot v'(x) = 0$ 里。

#### 商法则

假设 $v(x) \ne 0$。因为 $v$ 连续，在 $x$ 的足够小邻域内 $v(x+h) \ne 0$。先求倒数法则 $\left(\frac{1}{v}\right)'$：

$$
\frac{\frac{1}{v(x+h)} - \frac{1}{v(x)}}{h} = -\frac{v(x+h) - v(x)}{h}\cdot\frac{1}{v(x+h)v(x)} \xrightarrow{h\to 0} -\frac{v'(x)}{[v(x)]^2}
$$

再对 $u \cdot \frac{1}{v}$ 套用积法则：

$$
\left(\frac{u}{v}\right)' = u'\cdot\frac{1}{v} + u\cdot\left(-\frac{v'}{v^2}\right) = \frac{u'v - uv'}{v^2}
$$

</details>

<details>
<summary>数学推导（可选看）：链式法则的辅助函数证明与零增量漏洞修补</summary>

很多入门书会直接写：

$$
\frac{f(g(x)) - f(g(a))}{x - a} = \frac{f(g(x)) - f(g(a))}{g(x) - g(a)} \cdot \frac{g(x) - g(a)}{x - a}
$$

**这里藏着一个经典漏洞！** 如果 $g(x)$ 在 $a$ 附近不断震荡穿过 $g(a)$（例如 $g(x) = x^2\sin\frac{1}{x}$ 在 $a=0$ 处可导但有无穷多点取 $0$），或者 $g$ 就是常函数，分母 $g(x) - g(a)$ 会等于 $0$，不能做除数。

**严格无漏洞的证明**借助“辅助连续函数 $\phi(u)$”来吸收零点：

$$
\phi(u) = \begin{cases}
\dfrac{f(u) - f(b)}{u - b}, & u \ne b \\[6pt]
f'(b), & u = b
\end{cases}
$$

因为 $f$ 在 $b$ 可导，所以 $\lim_{u\to b}\phi(u) = f'(b) = \phi(b)$，即 $\phi$ 在 $u=b$ 处连续。更重要的是，无论 $u$ 是否等于 $b$，以下等式**永远成立（没有任何除零）**：

$$
f(u) - f(b) = \phi(u)\,(u - b)
$$

代入 $u = g(x)$、$b = g(a)$，当 $x \ne a$ 时两边同除以 $x - a$：

$$
\frac{f(g(x)) - f(g(a))}{x - a} = \phi(g(x)) \cdot \frac{g(x) - g(a)}{x - a}
$$

当 $x\to a$ 时，因为 $g$ 连续故 $g(x)\to g(a)=b$，再因 $\phi$ 在 $b$ 连续故 $\phi(g(x))\to \phi(b)=f'(g(a))$。因此：

$$
F'(a) = f'(g(a))\,g'(a)
$$

这个证明的价值在于：它不要求 $g(x) \ne g(a)$，也不要求 $g$ 单调，只用到可导、连续与极限运算——正好对应自动微分中“每层局部导数相乘”的合法性。

</details>

## 反函数、隐函数、对数求导与高阶导数

### 反函数求导法则

设严格单调连续函数 y = f(x) 在 x₀ 可导且 f'(x₀) ≠ 0，则反函数 x = f⁻¹(y) 在 y₀ = f(x₀) 处也可导，且：

$$
(f^{-1})'(y_0) = \frac{1}{f'(x_0)}
$$

几何上，反函数就是把曲线关于直线 y = x 翻折，切线斜率变成原来的倒数。应用它立刻得到三个重量级导数：

- `(ln x)' = 1/x`；
- `(arcsin x)' = 1/√(1 − x²)`（x 在 (−1, 1) 内）；
- `(arctan x)' = 1/(1 + x²)`。

### 隐函数与对数求导法

当变量关系由方程 F(x, y) = 0 隐式给出时，把 y 看成 x 的函数，对两边关于 x 求导即可。例如椭圆 `x²/4 + y² = 1` 两边求导得 `x/2 + 2y·y' = 0`，所以 `y' = −x/(4y)`（y ≠ 0）。

遇到**幂指函数**（底数和指数同时含 x），如 `y = x^x`（x > 0），既不能用幂法则 `(x^n)' = nx^(n−1)`，也不能用指数法则 `(a^x)' = a^x ln a`。最稳的办法是**对数求导法**：先取自然对数再隐式求导：

$$
\ln y = x\ln x \implies \frac{y'}{y} = \ln x + 1 \implies (x^x)' = x^x(\ln x + 1)
$$

对数求导法的适用信号是：底数与指数都含变量（如 `x^x`、`(sin x)^x`），或多个因子乘除、开方。若底数为常数（如 `2^x`、`e^(x²)`），直接套指数法则与链式法则更快，不必舍近求远。下面两个长算例（连乘除分式、`(1+1/x)^x`）放在折叠块里。

### 高阶导数与莱布尼茨公式

对 f'(x) 继续求导得到二阶导 f''(x)（加速度、曲率、二阶优化），乃至 n 阶导 f⁽ⁿ⁾(x)。若 u、v 均 n 阶可导，乘积的 n 阶导数呈二项式对称结构，称作**莱布尼茨（Leibniz）公式**：

$$
(uv)^{(n)} = \sum_{k=0}^{n} \binom{n}{k} u^{(k)}\,v^{(n-k)}
$$

例如求 `(x²e^x)^(10)` 时，因为 x² 三阶以上导数全为零，只需展开前三项，得到 `(x² + 20x + 90)e^x`。**当乘积中有一个低次多项式时，莱布尼茨公式只需保留少数几项，远比逐阶求导省事。** 归纳证明与三个完整算例在折叠块里。

<details>
<summary>数学推导（可选看）：反函数、隐函数与对数求导的完整推导和算例</summary>

#### 反函数求导

对恒等式 $f(f^{-1}(y)) = y$ 两边关于 $y$ 求导，由链式法则 $f'(f^{-1}(y))\cdot(f^{-1})'(y)=1$，故 $(f^{-1})'(y_0)=\dfrac{1}{f'(x_0)}$；也可由差商 $\frac{f^{-1}(y)-f^{-1}(y_0)}{y-y_0} = \frac{1}{(f(x)-f(x_0))/(x-x_0)}$ 配合反函数连续性 $y\to y_0 \implies x\to x_0$ 得到。

应用：

- $y = \ln x$ 是 $x = e^y$ 的反函数：$(\ln x)' = \dfrac{1}{(e^y)'} = \dfrac{1}{e^y} = \dfrac{1}{x}$。
- $y = \arcsin x$（$y\in[-\frac{\pi}{2}, \frac{\pi}{2}]$）是 $x = \sin y$ 的反函数：$(\arcsin x)' = \dfrac{1}{\cos y} = \dfrac{1}{\sqrt{1 - \sin^2 y}} = \dfrac{1}{\sqrt{1 - x^2}}$（因该区间 $\cos y \ge 0$）。
- $y = \arctan x$ 是 $x = \tan y$ 的反函数：$(\arctan x)' = \dfrac{1}{\sec^2 y} = \dfrac{1}{1 + \tan^2 y} = \dfrac{1}{1 + x^2}$。

#### 隐函数

椭圆 $\dfrac{x^2}{4} + y^2 = 1$ 两边对 $x$ 求导得 $\dfrac{x}{2} + 2y y' = 0 \implies y' = -\dfrac{x}{4y}$（$y\ne 0$）。

#### 幂指函数 $y=x^x$

$\ln y = x\ln x \implies \dfrac{y'}{y} = \ln x + x\cdot\dfrac{1}{x} = \ln x + 1 \implies y' = x^x(\ln x + 1)$。

#### 算例 1

$y = \dfrac{(x+1)^3\sqrt{x-2}}{(x^2+5)^4}$（$x>2$）。先取对数：

$$
\ln y = 3\ln(x+1) + \frac12\ln(x-2) - 4\ln(x^2+5)
$$

两边对 $x$ 求导：

$$
\frac{y'}{y} = \frac{3}{x+1} + \frac{1}{2(x-2)} - \frac{8x}{x^2+5}
$$

所以：

$$
y' = \frac{(x+1)^3\sqrt{x-2}}{(x^2+5)^4}\left[\frac{3}{x+1} + \frac{1}{2(x-2)} - \frac{8x}{x^2+5}\right]
$$

最后一步必须乘回原来的 $y$，否则得到的只是 $\dfrac{y'}{y}$。

#### 算例 2

$y = \left(1+\dfrac1x\right)^x$（$x>0$）。取对数得 $\ln y = x\ln\left(1+\dfrac1x\right)$，两边求导：

$$
\frac{y'}{y}
= \ln\left(1+\frac1x\right) + x\cdot\frac{1}{1+1/x}\cdot\left(-\frac{1}{x^2}\right)
= \ln\left(1+\frac1x\right) - \frac{1}{x+1}
$$

故：

$$
y' = \left(1+\frac1x\right)^x\left[\ln\left(1+\frac1x\right) - \frac{1}{x+1}\right]
$$

当 $x\to\infty$ 时 $y\to e$，括号内按 $1/x^2$ 趋于 $0$，所以 $y'\to0$，与 $(1+1/x)^x$ 增长越来越慢的直观一致。

</details>

<details>
<summary>数学推导（可选看）：莱布尼茨公式的归纳证明与三个高阶导数算例</summary>

**归纳证明**：$n=1$ 时即积法则 $(uv)' = u'v + uv'$。假设对 $n$ 成立，再求一次导并对第二项下标平移 $k\to k-1$：

$$
\begin{aligned}
(uv)^{(n+1)} &= \sum_{k=0}^{n}\binom{n}{k}\left[u^{(k+1)}v^{(n-k)} + u^{(k)}v^{(n+1-k)}\right] \\
&= u^{(n+1)}v + \sum_{k=1}^{n}\left[\binom{n}{k-1} + \binom{n}{k}\right]u^{(k)}v^{(n+1-k)} + uv^{(n+1)} \\
&= \sum_{k=0}^{n+1}\binom{n+1}{k}u^{(k)}v^{(n+1-k)}
\end{aligned}
$$

中间一步用了帕斯卡恒等式 $\binom{n}{k-1}+\binom{n}{k}=\binom{n+1}{k}$。

**算例 1**：求 $(x^2 e^x)^{(10)}$。因为 $x^2$ 三阶以上导数全为零，只需展开前 3 项：

$$
(x^2 e^x)^{(10)} = \binom{10}{0}x^2 e^x + \binom{10}{1}(2x)e^x + \binom{10}{2}(2)e^x = (x^2 + 20x + 90)e^x
$$

**算例 2**：求 $(x^3e^x)^{(n)}$。$x^3$ 的四阶及以上导数为零，故求和只需 $k=0,1,2,3$ 四项：

$$
(x^3e^x)^{(n)}
= e^x\left[x^3+3nx^2+3n(n-1)x+n(n-1)(n-2)\right]
$$

取 $n=3$ 可验证：$(x^3e^x)'''=e^x(x^3+9x^2+18x+6)$，系数逐项吻合。

**算例 3**：求 $(x^2\ln x)^{(n)}$（$n\ge3$）。取 $u=x^2$、$v=\ln x$；由 $(\ln x)^{(m)}=\dfrac{(-1)^{m-1}(m-1)!}{x^m}$，求和只需 $k=0,1,2$ 三项：

$$
\begin{aligned}
(x^2\ln x)^{(n)}
&=x^2\cdot\frac{(-1)^{n-1}(n-1)!}{x^n}
+2nx\cdot\frac{(-1)^{n-2}(n-2)!}{x^{n-1}}
+2\binom n2\frac{(-1)^{n-3}(n-3)!}{x^{n-2}} \\
&=\frac{(-1)^{n-3}(n-3)!}{x^{n-2}}
\left[(n-1)(n-2)-2n(n-2)+n(n-1)\right] \\
&=\frac{2(-1)^{n-3}(n-3)!}{x^{n-2}}
\end{aligned}
$$

括号内的三项经过整理恰好等于常数 $2$。取 $n=4$ 得 $(x^2\ln x)^{(4)}=-\dfrac{2}{x^2}$，与先求三阶导 $\dfrac2x$ 再求导的结果一致。

</details>

## 基本初等函数导数表与双曲函数

以下是微积分全书必须肌肉记忆的导数速查表：

| 函数 f(x) | 导数 f'(x) | 定义域说明 |
| :--- | :--- | :--- |
| $x^\alpha$（$\alpha\in\mathbb{R}$） | $\alpha x^{\alpha - 1}$ | 对一般实数 $\alpha$ 需 $x > 0$ |
| $a^x$（$a>0, a\ne 1$） | $a^x \ln a$ | $x\in\mathbb{R}$ |
| $\log_a x$ | $\dfrac{1}{x \ln a}$ | $x > 0$ |
| $\sin x,\ \cos x$ | $\cos x,\ -\sin x$ | $x\in\mathbb{R}$ |
| $\tan x,\ \cot x$ | $\sec^2 x,\ -\csc^2 x$ | 分母非零处 |
| $\sec x,\ \csc x$ | $\sec x\tan x,\ -\csc x\cot x$ | 分母非零处 |
| $\arcsin x,\ \arccos x$ | $\dfrac{1}{\sqrt{1-x^2}},\ -\dfrac{1}{\sqrt{1-x^2}}$ | $x\in(-1, 1)$ |
| $\arctan x,\ \operatorname{arccot} x$ | $\dfrac{1}{1+x^2},\ -\dfrac{1}{1+x^2}$ | $x\in\mathbb{R}$ |

其中 `(sin x)' = cos x` 直接由和差化积与第一章的 `sin h / h → 1` 推出；`(e^x)' = e^x` 来自 `lim (e^h − 1)/h = 1`。两段推导放在折叠块里，主流程不必背过程，但要记住两个前提：**弧度制**，以及两个重要极限。

另外在悬链线、相对论和神经网络激活函数中极为常见的**双曲函数（Hyperbolic Functions）**定义如下：

$$
\sinh x = \frac{e^x - e^{-x}}{2}, \qquad \cosh x = \frac{e^x + e^{-x}}{2}, \qquad \tanh x = \frac{\sinh x}{\cosh x}
$$

它们满足双曲恒等式 `cosh²x − sinh²x = 1`（对比圆的 `cos²x + sin²x = 1`），且求导异常优雅（没有负号麻烦）：

$$
(\sinh x)' = \cosh x, \qquad (\cosh x)' = \sinh x, \qquad (\tanh x)' = 1 - \tanh^2 x
$$

最后一个等式 `(tanh x)' = 1 − tanh²x` 正是经典 RNN/LSTM 反向传播时直接复用前向输出的捷径：前向已经算出了 tanh 值，反向就不必重新算 cosh。Sigmoid 也有同款性质 `σ'(x) = σ(x)(1 − σ(x))`。

### 反双曲函数：对数表达式与导数

双曲函数的反函数称为**反双曲函数**，它们在积分表中比在求导表中更常见：

| 函数 | 对数表达式 | 定义域 | 导数 |
| :--- | :--- | :--- | :--- |
| $\operatorname{arsinh}x$ | $\ln\left(x+\sqrt{x^2+1}\right)$ | $x\in\mathbb{R}$ | $\dfrac{1}{\sqrt{1+x^2}}$ |
| $\operatorname{arcosh}x$ | $\ln\left(x+\sqrt{x^2-1}\right)$ | $x\ge1$ | $\dfrac{1}{\sqrt{x^2-1}}$（$x>1$） |
| $\operatorname{artanh}x$ | $\dfrac12\ln\dfrac{1+x}{1-x}$ | $-1<x<1$ | $\dfrac{1}{1-x^2}$ |

例如 `(arsinh(2x))' = 2/√(1+4x²)`；`(artanh(sin x))' = cos x/(1 − sin²x) = sec x`（在 cos x ≠ 0 的区间）。使用这些公式前先核对定义域：`arcosh x` 只在 x ≥ 1 有定义，`artanh x` 只在 |x| < 1 有定义，导数只在定义域内部有效。它们在第六章做根式积分时会再次出现：`∫dx/√(1+x²) = arsinh x + C`，`∫dx/√(x²−1) = arcosh x + C`（x > 1），正是“反双曲函数为积分而生”的体现。

<details>
<summary>数学推导（可选看）：三角/指数导数来源、双曲函数与反双曲函数公式</summary>

#### 为什么 (sin x)' = cos x

由和差化积：

$$
\frac{\sin(x+h)-\sin x}{h} = \cos\!\left(x+\frac{h}{2}\right)\frac{\sin(h/2)}{h/2} \xrightarrow{h\to 0} \cos x
$$

这一步用到 $\lim_{u\to0}\frac{\sin u}{u}=1$，所以第一章强调它是导数公式的前提，而不是洛必达的练习题。

#### 为什么 (e^x)' = e^x

来自 $\lim_{h\to 0}\frac{e^h - 1}{h} = 1$：令 $t = e^h - 1$，则 $h = \ln(1+t)$，故

$$
\frac{e^h-1}{h} = \frac{t}{\ln(1+t)} = \frac{1}{\ln\left[(1+t)^{1/t}\right]} \to \frac{1}{\ln e} = 1
$$

其中 $(1+t)^{1/t}\to e$ 就是第一章的第二重要极限。

#### 双曲恒等式与求导

$$
\cosh^2 x - \sinh^2 x
= \frac{(e^x+e^{-x})^2-(e^x-e^{-x})^2}{4}
= \frac{4}{4}=1
$$

直接对定义求导：$(\sinh x)' = \frac{e^x+e^{-x}}{2}=\cosh x$；$(\cosh x)'=\frac{e^x-e^{-x}}{2}=\sinh x$。对 $\tanh x=\sinh x/\cosh x$ 用商法则：

$$
(\tanh x)'=\frac{\cosh x\cdot\cosh x-\sinh x\cdot\sinh x}{\cosh^2 x}=\frac{1}{\cosh^2 x}=1-\tanh^2 x
$$

#### 反双曲函数的对数表达式

由 $y=\sinh x$ 即 $e^x - e^{-x} = 2y$，令 $u=e^x>0$，得 $u^2-2yu-1=0$，解出 $u=y+\sqrt{y^2+1}$，故 $x=\ln\left(y+\sqrt{y^2+1}\right)$，即 $\operatorname{arsinh}x=\ln\left(x+\sqrt{x^2+1}\right)$。

类似地，$\cosh$ 在 $[0,+\infty)$ 上单调，$\tanh$ 在 $(-1,1)$ 上单调，分别得到：

$$
\operatorname{arcosh}x=\ln\left(x+\sqrt{x^2-1}\right)\ (x\ge1),\qquad
\operatorname{artanh}x=\frac12\ln\frac{1+x}{1-x}\ (|x|<1)
$$

#### 反双曲函数求导

以 $y=\operatorname{arsinh}x$ 为例，$x=\sinh y$，于是 $\cosh y=\sqrt{1+\sinh^2y}=\sqrt{1+x^2}$，由反函数求导法则：

$$
(\operatorname{arsinh}x)'=\frac{1}{(\sinh y)'}=\frac{1}{\cosh y}=\frac{1}{\sqrt{1+x^2}}
$$

同理：

$$
(\operatorname{arcosh}x)'=\frac{1}{\sqrt{x^2-1}}\ (x>1),\qquad
(\operatorname{artanh}x)'=\frac{1}{1-x^2}\ (|x|<1)
$$

</details>

## 参数方程与极坐标求导

很多曲线不以 y = f(x) 的显式形式出现，而是写成参数方程 x = x(t)、y = y(t)。此时把 t 当作中间变量，由链式法则立刻得到：

$$
\frac{dy}{dx}=\frac{dy/dt}{dx/dt}=\frac{y'(t)}{x'(t)},\qquad x'(t)\ne0
$$

二阶导数则不能写成 `y''/x''`，而要对 dy/dx 再关于 x 求导，用链式法则补一个 `dt/dx = 1/x'`：

$$
\frac{d^2y}{dx^2}
=\frac{d}{dt}\left(\frac{y'}{x'}\right)\cdot\frac{dt}{dx}
=\frac{x'y''-y'x''}{(x')^3}
$$

**极坐标**是参数方程的特例：`x = r(θ)cos θ`、`y = r(θ)sin θ`，以 θ 为参数。于是：

$$
\frac{dy}{dx}
=\frac{r'(\theta)\sin\theta+r(\theta)\cos\theta}{r'(\theta)\cos\theta-r(\theta)\sin\theta}
$$

**快速算例**：椭圆 `x = 2cos t`、`y = sin t` 在 t = π/4 处，一阶导为 `−cot(t)/2`，得斜率 −1/2，切线为 `y = −x/2 + √2`；一般地，参数方程的二阶导为 `−b/(a² sin³t)`，当 a=2、b=1 时等于 `−1/(4sin³t)`。摆线、对数螺线、心形线、极坐标切线与更完整的手算过程放在折叠块里。

> [!TIP]
> 参数方程求二阶导的公式虽然可以背，但更稳的做法是记住推导链：先算 `dy/dx`（它是 t 的函数），再对 t 求导并除以 `dx/dt`。这样即使换成三阶导或极坐标，也不会把 `x'`、`y'` 放错位置。

<details>
<summary>数学推导（可选看）：参数方程与极坐标的二阶导推导及完整算例</summary>

#### 摆线

参数方程 $x=t-\sin t$、$y=1-\cos t$。先求一阶导：

$$
\frac{dy}{dx}=\frac{\sin t}{1-\cos t}=\cot\frac t2
$$

在 $t=\pi$ 处（摆线的最低点），斜率为 $0$，切线水平。再求二阶导：$x'=1-\cos t$、$x''=\sin t$、$y'=\sin t$、$y''=\cos t$，故：

$$
\frac{d^2y}{dx^2}
=\frac{(1-\cos t)\cos t-\sin^2t}{(1-\cos t)^3}
=\frac{\cos t-1}{(1-\cos t)^3}
=\frac{-1}{(1-\cos t)^2}
$$

在 $t=\pi$ 处为 $-\dfrac14$。注意这里用了 $\cos t-\cos^2t-\sin^2t=\cos t-1$，而不是把 $y''/x''$ 直接相除。

#### 极坐标

$x=r(\theta)\cos\theta$、$y=r(\theta)\sin\theta$，则

$$
x'(\theta)=r'(\theta)\cos\theta-r(\theta)\sin\theta,\qquad
y'(\theta)=r'(\theta)\sin\theta+r(\theta)\cos\theta
$$

代入 $\dfrac{dy}{dx}=\dfrac{y'(\theta)}{x'(\theta)}$ 即得：

$$
\frac{dy}{dx}
=\frac{r'(\theta)\sin\theta+r(\theta)\cos\theta}{r'(\theta)\cos\theta-r(\theta)\sin\theta}
$$

**对数螺线** $r=e^\theta$，$r'=e^\theta$，代入得：

$$
\frac{dy}{dx}
=\frac{\sin\theta+\cos\theta}{\cos\theta-\sin\theta}
=\tan\left(\theta+\frac\pi4\right)
$$

在 $\theta=0$ 处斜率为 $1$，在 $\theta=\frac\pi2$ 处斜率为 $-1$。**心形线** $r=a(1+\cos\theta)$ 在 $\theta=\frac\pi2$ 处，$r=a$、$r'=-a$，代入得斜率为 $\dfrac{-a\cdot1+0}{0-a\cdot1}=1$。

#### 椭圆的切线与二阶导

取 $x=2\cos t$、$y=\sin t$，在 $t=\dfrac\pi4$ 处对应点 $\left(\sqrt2,\dfrac{\sqrt2}{2}\right)$。由公式 $\dfrac{dy}{dx}=-\dfrac12\cot t$，得斜率 $-\dfrac12$，切线为 $y-\dfrac{\sqrt2}{2}=-\dfrac12(x-\sqrt2)$，即 $y=-\dfrac12x+\sqrt2$。

一般地，对 $x=a\cos t$、$y=b\sin t$，一阶导为 $-\dfrac ba\cot t$，二阶导为：

$$
\frac{d^2y}{dx^2}=-\frac{b}{a^2\sin^3t}
$$

当 $a=2$、$b=1$ 时等于 $-\dfrac{1}{4\sin^3t}$，在 $t=\dfrac\pi4$ 处为 $-\dfrac{1}{\sqrt2}$。

极坐标的切线也可直接写出：例如 $r=e^\theta$ 在 $\theta=0$ 处对应点 $(1,0)$，斜率为 $1$，切线方程为 $y=x-1$。把极坐标化为参数方程再套用上述公式，是处理极坐标切线最稳妥的路径。

</details>

## Python 数值验证：解析导数对照差分

我们用对数求导得到的 `f(x) = x^x` 在 x = 2 处的精确导数 `f'(2) = 4(ln 2 + 1) ≈ 6.772588722240`，对照前向差分 `(f(x+h) − f(x))/h` 与中心差分 `(f(x+h) − f(x−h))/(2h)` 的精度：

```python
import math

f = lambda x: x ** x
x0 = 2.0
exact = (x0 ** x0) * (math.log(x0) + 1.0)
print(f"精确导数 f'(2) = {exact:.12f}")

for h in [1e-1, 1e-2, 1e-3, 1e-4, 1e-5, 1e-6]:
    fwd = (f(x0 + h) - f(x0)) / h
    ctr = (f(x0 + h) - f(x0 - h)) / (2.0 * h)
    print(
        f"h={h:.0e}  fwd={fwd:.10f} (err={abs(fwd - exact):.2e})  "
        f"ctr={ctr:.10f} (err={abs(ctr - exact):.2e})"
    )
```

预期输出如下：

```text
精确导数 f'(2) = 6.772588722240
h=1e-01  fwd=7.4963809174 (err=7.24e-01)  ctr=6.8203387391 (err=4.78e-02)
h=1e-02  fwd=6.8404026064 (err=6.78e-02)  ctr=6.7730649713 (err=4.76e-04)
h=1e-03  fwd=6.7793269820 (err=6.74e-03)  ctr=6.7725934846 (err=4.76e-06)
h=1e-04  fwd=6.7732621194 (err=6.73e-04)  ctr=6.7725887699 (err=4.76e-08)
h=1e-05  fwd=6.7726560578 (err=6.73e-05)  ctr=6.7725887228 (err=5.52e-10)
h=1e-06  fwd=6.7725954569 (err=6.73e-06)  ctr=6.7725887225 (err=2.64e-10)
```

一眼就能看出：h 每缩小 10 倍，前向差分误差缩小 **10 倍**（O(h)），而中心差分误差缩小 **100 倍**（O(h²)）。第五章会用泰勒余项严格揭开这一规律并算出最佳步长 h*；本章先记住：**前向差分约 10⁻⁸ 量级就开始被舍入误差拖累，中心差分约 10⁻⁵ 量级达到最优，之后继续缩小 h 反而更差。** 这就是数值梯度校验时不要无脑取 h = 1e-12 的原因。

## 面试高频与速查

**Q：可导与连续是什么关系？连续能推出可导吗？**
A：可导必连续，连续不一定可导。证明用 `f(x) − f(a) = 差商 × (x − a)`，差商趋于有限导数、第二因子趋于 0。反例：`|x|` 在 0 处尖点、`x^(1/3)` 在 0 处垂直切线、Weierstrass 函数处处连续处处不可导。ReLU 在 0 处也是连续但不可导。

**Q：可导与可微是一回事吗？dy 和 Δy 差在哪？**
A：一元情形等价；多元情形可微更强（要求所有方向一致地被同一个线性映射逼近）。`dy = f'(a)h` 是线性主部，`Δy = dy + o(h)`，真实增量比微分多一个比 h 高阶的小量；所以小步长下 `f(a+h) ≈ f(a) + f'(a)h` 才可靠。

**Q：为什么 `(uv)' ≠ u'v'`？积法则怎么记？**
A：矩形两边各增长一点，新增面积是两条细边 `uΔv + vΔu` 加一个小角块 `ΔuΔv`，小角块除以 h 后消失，所以是 `u'v + uv'`。记法：“前导后不导 + 前不导后导”，别漏任何一项。

**Q：链式法则为什么成立？证明里的“漏洞”是什么？**
A：核心是 `Δy ≈ f'(u)Δu` 与 `Δu ≈ g'(a)Δx` 的接力。直接写差商相除时，若 `g(x) = g(a)`（常函数或振荡穿过）分母为零；严格证明用一个在 `u = b` 处补定义为 `f'(b)` 的连续辅助函数 φ 吸收零点，使得 `f(u) − f(b) = φ(u)(u − b)` 恒成立。反向传播就是把这条法则按计算图拆成局部导数相乘。

**Q：`x^x` 为什么不能用幂函数或指数函数法则？怎么求导？**
A：底数 x 和指数 x 都在变：幂法则要求指数为常数 `(x^n)' = nx^(n−1)`，指数法则要求底数为常数 `(a^x)' = a^x ln a`，这里两个前提都不满足。取对数 `ln y = x ln x`，求导得 `y'/y = ln x + 1`，所以 `y' = x^x(ln x + 1)`。也可改写为 `e^(x ln x)` 再用链式法则。

**Q：反函数求导公式的几何意义？**
A：曲线关于 y = x 翻折后切线斜率互为倒数：`(f⁻¹)'(y₀) = 1/f'(x₀)`，前提是 `f'(x₀) ≠ 0`。由此得到 `(ln x)' = 1/x`、`(arcsin x)' = 1/√(1−x²)`、`(arctan x)' = 1/(1+x²)`。若 `f'(x₀)=0`，反函数在该点可能垂直切线、不可导（如 x = y³ 的反函数 y = x^(1/3) 在 0 处）。

**Q：隐函数求导为什么每遇到 y 就要乘 y'？**
A：因为 y 是 x 的函数，不是常数。对 `y²` 求导得到 `2y·y'`（链式法则），对 `x²/4 + y² = 1` 求导得 `x/2 + 2y y' = 0`，再解出 `y' = −x/(4y)`。忘了 y' 是最常见的错误；对 `y` 求导后立刻写 `y'` 能有效避免。

**Q：参数方程的二阶导为什么不是 `y''/x''`？**
A：一阶导 `dy/dx = y'(t)/x'(t)` 仍是 t 的函数；对 x 再求导要对 t 求导后再除以 `dx/dt`，得到 `(x'y'' − y'x'')/(x')³`。`y''/x''` 对应的是 `d(y')/d(x')`，量纲和含义都不对。先求 `dy/dx` 再链式补 `1/x'` 才稳。

**Q：莱布尼茨公式什么时候好用？**
A：乘积中有一个因子是低次多项式时，其高阶导数很快归零，只需保留少数几项。例如 `(x²e^x)^(10)` 只展开 3 项；`(x²ln x)^(n)` 只展开 3 项。若两个因子都是 e^x 或三角函数，二项式和式仍较长，不如直接找规律或用复指数。

**Q：怎么校验解析导数/自动微分写错了？**
A：用中心差分做数值梯度：`(f(x+h) − f(x−h))/(2h)`，float64 下 h 常取 1e-5 到 1e-6，比较相对误差（阈值约 1e-5 到 1e-7）。前向差分只有 O(h)，适合快速 sanity check；中心差分 O(h²)，更适合定位。注意不要用固定点附近不可导的位置（如 `|x|` 的 0 点、ReLU 的 0 点）做 gradcheck，也不要用过小的 h（1e-10 以下舍入误差会反噬）。

**一句话记住**

- 可导必连续，连续不一定可导；尖点、垂直切线、振荡是三类典型反例。
- 导数就是最佳一阶线性逼近：`Δy = f'(a)h + o(h)`，小步长才可靠。
- 积法则 `u'v + uv'` 来自矩形新增面积；链式法则 = 外层导数 × 内层导数，计算图每条边只存局部导数、反向逐边相乘。
- 幂指函数取对数，隐函数每遇 y 乘 y'，参数方程二阶导用 `(x'y'' − y'x'')/(x')³`。
- 数值梯度用中心差分和合适步长校验；解析推导再漂亮，也要过数值这一关。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 将 `(x^x)'` 错写成 `x·x^(x−1)` 或 `x^x ln x` | 误把变量底数当常数或把变量指数当常数 | 使用对数求导或重写为 `e^(x ln x)` 再套链式法则 |
| 写 `(u/v)' = (u'v − uv')/v²` 时弄反分子符号 | 混淆减号顺序 | 记“上导下不导减上不导下导”，或始终写成 `u·v⁻¹` 套积法则 |
| 看到绝对值函数连续就误认为在 0 处可导 | 可导是比连续更强的光滑条件 | 分别验证左、右导数；尖点、折点与垂直切线处均不可导 |
| 用莱布尼茨记号 `dy/dx` 把导数任意当普通分数拆约 | 一元链式法则貌似可行，但多元偏导 `∂y/∂x` 绝不可随便约分 | 始终将导数视作差商极限，仅在确定满足链式法则时运用 |
| 隐函数求导后忘记保留 `y'` 因子 | 把 y 误当成与 x 无关的常数 | 每遇到含 y 的项求导后立刻乘上 `dy/dx` |
| 把参数方程的二阶导写成 `y''(t)/x''(t)` | 混淆了“对 t 求导”与“对 x 求导” | 用 `(x'y'' − y'x'')/(x')³`，或先求 `dy/dx` 再除以 `x'(t)` |
| 把 `(arsinh x)'` 写成 `1/√(1−x²)` | 与 `(arcsin x)'` 的公式混淆 | 反双曲函数的根号内是 `1+x²` 或 `x²−1`；用反函数求导现推最稳 |
| 链式法则漏乘内层导数，如把 `(sin 2x)'` 写成 `cos 2x` | 只对外层求导，忘了内层 `2x` | 写计算图或先设 `u=2x`；用 autograd/数值梯度校验发现 |
| 数值梯度校验用 `h=1e-10` 或前向差分且不缩步长 | 浮点抵消与截断误差的平衡被忽略 | float64 用中心差分、h≈1e-5~1e-6，并取多个 h 观察误差趋势；对比相对误差 |
| 在 ReLU / `abs` 的 0 点做梯度校验，误判实现有 bug | 函数在该点不可导，数值差分左右两侧不一致 | 避开不可导点，或明确采用次梯度约定（常见框架约定 ReLU 在 0 处梯度为 0）并在测试中注明 |
| 自定义算子只验证了单点、单个形状 | 广播、维度交换、原地操作可能改写计算图 | 用 `torch.autograd.gradcheck` 覆盖多组随机输入与边界形状；对 in-place 操作格外小心 |

### 排错命令与定位步骤

```bash
# 1) 找出手写导数/梯度、自定义反向传播的入口
rg -n "def .*grad|def .*backward|derivative|\.backward\(\)|autograd" --type py .

# 2) 看项目是否已有数值梯度校验（中心差分 / gradcheck）
rg -n "finite.?diff|numerical.?grad|gradcheck|1e-6|1e-5" --type py .

# 3) 最小复现：x^x 在 2 处的解析导数 vs 中心差分
python -c "import math; f=lambda x:x**x; x=2.0; ex=x**x*(math.log(x)+1); h=1e-6; fd=(f(x+h)-f(x-h))/(2*h); print(ex, fd, abs(ex-fd))"
# 预期：两者都在 6.77258872 附近，差约 2.6e-10
```

```python
import math

def check_grad(f, df, xs, h=1e-6, tol=1e-5):
    # 中心差分对照解析导数；relative error 超过 tol 就标 MISMATCH
    for x in xs:
        num = (f(x + h) - f(x - h)) / (2 * h)
        ana = df(x)
        rel = abs(num - ana) / max(1.0, abs(ana))
        flag = "OK" if rel < tol else "MISMATCH"
        print(f"x={x:>5}  analytic={ana:.10f}  numeric={num:.10f}  rel={rel:.2e}  {flag}")

check_grad(lambda x: x ** x, lambda x: x ** x * (math.log(x) + 1.0), [0.5, 1.0, 2.0, 5.0])
# 预期输出：
# x=  0.5  analytic=0.2169777095  numeric=0.2169777094  rel=4.15e-11  OK
# x=  1.0  analytic=1.0000000000  numeric=1.0000000000  rel=2.88e-11  OK
# x=  2.0  analytic=6.7725887222  numeric=6.7725887225  rel=3.89e-11  OK
# x=  5.0  analytic=8154.4934763566  numeric=8154.4934776048  rel=1.53e-10  OK
```

定位步骤：

1. **确认梯度错在哪一层**：把复合函数拆成 `x → t₁ → t₂ → loss`，对每个中间节点单独做中心差分，找出第一个对不上的节点。
2. **检查是否漏乘内层导数**：典型症状是 `loss(x+c)` 对 x 的导数漏了常数、`sin(2x)` 得 `cos(2x)`、`x²` 得 `x`。对照计算图逐边核对。
3. **检查定义域与不可导点**：`log` 参数非正、`sqrt` 参数为负、`abs`/ReLU 的 0 点、除以零；数值差分在这些点附近会失真。
4. **检查 dtype 与数值尺度**：float16/bfloat16 下中心差分 h=1e-6 完全无效（步长小于分辨率）；应提升到 float32/float64 再校验。大梯度时改看相对误差。
5. **检查原地操作与图复用**：in-place 修改会影响其他分支或反向所需中间值；先用简单输入、关闭编译/融合复现，再逐步开启。
6. **加回归测试**：对每个手写导数保留一组固定输入与容差；用 `torch.autograd.gradcheck` 或自写 `check_grad` 纳入 CI。

### 工程实践建议

- **凡是手写导数，必过数值梯度**：中心差分 + 相对误差，覆盖多组随机点；不要只测一个漂亮输入。
- **优先用自动微分，手推只用于理解和小型闭式公式**：PyTorch 用 `torch.autograd.gradcheck` 验证自定义 `autograd.Function`；JAX 用 `jax.grad` 对照。
- **对不可导点写清约定**：ReLU 在 0 取 0、`abs` 在 0 取 0 或子梯度、`max` 并列时取哪一路；测试和文档都要注明。
- **注意数值步长与数据类型匹配**：float64 中心差分 h≈1e-5~1e-6；float32 约 1e-3~1e-4；混合精度训练里的梯度校验要先升精度。
- **符号推导优先化简再求导**：比如 `(1+1/x)^x` 取对数、连乘除取对数，既减少出错也便于查表。
- **参数方程与极坐标的退化点要分支**：`x'(t) = 0`（垂直切线、尖点）时应单独处理，不要直接除。

## 实战小任务

### 20 分钟手写标量自动微分：让链式法则跑起来

**目标**：用 40 行 Python 实现一个迷你反向模式自动微分（对标 micrograd 的核心思想），对 `y = sin(x² + 1)` 自动求出 `dy/dx`，并与解析导数、中心差分三方对照。

**步骤**

1. 新建 `autodiff_lab.py`，写入下面代码。`Var` 只保存三样东西：数值 `val`、上游节点 `parents`、对每个上游的局部导数 `local_grads`；`backward` 做一次拓扑排序后按逆序累加梯度。
2. 运行 `python autodiff_lab.py`，确认前向值与 `math.sin` 一致、反向梯度与解析导数一致。
3. 把 `x = Var(1.3)` 改成 `x = Var(0.5)` 和 `x = Var(2.0)` 重跑，观察误差仍在 1e-12 量级；再把 `sin` 换成 `cos`（自己加 `cos` 节点）验证。
4. 故意把 `mul` 的局部导数改错（例如写成 `(a.val, b.val)`），观察反向结果与解析值、数值差分的偏差，体会 gradcheck 的作用。

```python
import math

class Var:
    def __init__(self, val, parents=(), local_grads=()):
        self.val = val
        self.parents = parents          # 上游节点
        self.local_grads = local_grads  # 当前节点对每个上游的局部导数
        self.grad = 0.0

def _topo(root):
    seen, order = set(), []
    def dfs(n):
        if id(n) in seen:
            return
        seen.add(id(n))
        for p in n.parents:
            dfs(p)
        order.append(n)
    dfs(root)
    return order

def backward(root):
    nodes = _topo(root)
    for n in nodes:
        n.grad = 0.0
    root.grad = 1.0
    for n in reversed(nodes):
        for p, lg in zip(n.parents, n.local_grads):
            p.grad += n.grad * lg     # 链式法则：下游梯度 × 局部导数

def add(a, b):
    return Var(a.val + b.val, (a, b), (1.0, 1.0))

def mul(a, b):
    return Var(a.val * b.val, (a, b), (b.val, a.val))

def sin(a):
    return Var(math.sin(a.val), (a,), (math.cos(a.val),))

x = Var(1.3)
x2 = mul(x, x)          # t = x^2
u = add(x2, Var(1.0))   # u = t + 1
y = sin(u)              # y = sin(u)
backward(y)

exact = 2 * 1.3 * math.cos(1.3**2 + 1)
print(f"forward y = {y.val:.12f}  sin(x^2+1) = {math.sin(1.3**2 + 1):.12f}")
print(f"backward dy/dx = {x.grad:.12f}")
print(f"analytic dy/dx = {exact:.12f}")
print(f"abs error = {abs(x.grad - exact):.2e}")

h = 1e-6
fd = (math.sin((1.3 + h) ** 2 + 1) - math.sin((1.3 - h) ** 2 + 1)) / (2 * h)
print(f"central diff = {fd:.12f}  |fd - backward| = {abs(fd - x.grad):.2e}")
```

**预期输出**

```text
forward y = 0.436399082160  sin(x^2+1) = 0.436399082160
backward dy/dx = -2.339358349156
analytic dy/dx = -2.339358349156
abs error = 0.00e+00
central diff = -2.339358348924  |fd - backward| = 2.32e-10
```

**验收标准**

- 前向输出与 `math.sin(1.3**2+1)` 在 12 位小数内一致。
- 反向 `x.grad` 与解析导数 `2x·cos(x²+1)` 误差小于 1e-12（实际为 0）。
- 与中心差分结果的差在 1e-9 量级（通常约 2e-10），符合 O(h²) 截断误差预期。
- 把 `mul` 的局部导数故意写错后，`abs error` 明显变大（通常 > 0.1），说明校验有效。

**可选扩展**

- 增加 `cos`、`pow`（用 `a^b = exp(b ln a)` 或整数幂）、`div` 节点，对 `y = (x² + 1)/sin(x)` 求导并与解析式对照。
- 做一次梯度累积测试：同一个 `x` 被两条路径使用（如 `y = x·sin(x)`），确认 `x.grad` 是两路贡献之和。
- 对照 PyTorch：`x = torch.tensor(1.3, requires_grad=True)`，同样表达式 `.backward()`，比较 `x.grad`；再用 `torch.autograd.gradcheck` 验证自己加的算子。

## 本章小结

- 导数既是割线斜率极限，也是最佳一阶线性逼近：`Δy = f'(a)h + o(h)`；可导必连续，连续未必可导，尖点、垂直切线、处处不可导是三类反例。
- 积法则来自矩形新增面积（`u'v + uv'`），商法则来自 `u·(1/v)`；链式法则要用辅助连续函数 φ 吸收零增量，避免除零漏洞。
- 计算图视角下，每条边只保存局部导数，反向传播 = 链式法则 + 逆拓扑序动态规划；PyTorch/JAX 的 autograd 就是它的工程实现。
- 反函数求导是斜率取倒数；隐函数每遇 y 乘 y'；幂指函数取对数；低次多项式乘 e^x 用莱布尼茨公式只保留少数项。
- 基本初等函数表 + 双曲/反双曲函数表 + 参数方程/极坐标公式构成求导工具箱；用完记得核对定义域与退化点。
- 解析导数必须过数值梯度校验：float64 用中心差分、h≈1e-5~1e-6；holdout 不可导点，关注相对误差与数据类型。

学会求导只是拿到一把利刃，真正释放威力是在下一章：借助**微分中值定理（费马 → 罗尔 → 拉格朗日 → 柯西）**，我们将打通导数与函数全局性态（单调性、凹凸性、洛必达法则与最优化）之间的桥梁。

## 动手练习与思考题

**练习 1**：用导数定义判断分段函数 `f(x) = x² sin(1/x)`（x ≠ 0）、`f(0) = 0` 在 x = 0 处是否可导；若可导，其导函数 f'(x) 在 x = 0 处是否连续？

<details>
<summary>参考答案与解题思路</summary>

1. **在 $x=0$ 可导性**：直接代差商定义（不能套求导公式）：

$$
\lim_{h\to 0}\frac{f(h) - f(0)}{h} = \lim_{h\to 0} h\sin\!\left(\frac{1}{h}\right)
$$

因 $|h\sin(1/h)| \le |h| \to 0$，由夹逼定理极限为 $0$，故 $f'(0) = 0$。

2. **导函数在 $0$ 处的连续性**：对 $x\ne 0$ 用积与链式法则求导得：

$$
f'(x) = 2x\sin\!\left(\frac{1}{x}\right) - \cos\!\left(\frac{1}{x}\right)
$$

当 $x\to 0$ 时，第一项趋于 $0$，但第二项 $-\cos(1/x)$ 无限振荡无极限！因此 $f'(x)$ 在 $x=0$ 处属于**第二类振荡间断点**。这是一个著名的经典反例：**处处可导，但导函数不一定连续**。

</details>

**练习 2**：求曲线 `x³ + y³ = 6xy`（笛卡尔叶形线）在点 (3, 3) 处的切线方程。

<details>
<summary>参考答案与解题思路</summary>

将 $y$ 视为 $x$ 的隐函数，对 $x^3 + y^3 = 6xy$ 两边关于 $x$ 求导：

$$
3x^2 + 3y^2 y' = 6y + 6x y'
$$

化简并解出 $y'$：

$$
(y^2 - 2x)y' = 2y - x^2 \implies y' = \frac{2y - x^2}{y^2 - 2x}
$$

代入 $(x, y) = (3, 3)$，得 $y' = \dfrac{6 - 9}{9 - 6} = -1$。切线方程为 $y - 3 = -1(x - 3)$，即 $x + y = 6$。

</details>

**练习 3**：使用对数求导法计算 `y = (sin x)^x`（x 在 (0, π) 内）的一阶导数。

<details>
<summary>参考答案与解题思路</summary>

因 $x\in(0,\pi)$ 时 $\sin x > 0$，两边取自然对数得 $\ln y = x \ln(\sin x)$。两边对 $x$ 求导：

$$
\frac{y'}{y} = 1\cdot\ln(\sin x) + x\cdot\frac{\cos x}{\sin x} = \ln(\sin x) + x\cot x
$$

两边同乘 $y = (\sin x)^x$ 得：

$$
y' = (\sin x)^x\left[\ln(\sin x) + x\cot x\right]
$$

</details>

**练习 4（思考题）**：已知 f(x) 在 x = 0 处满足 `lim(h→0) (f(h) − f(−h))/(2h) = L`（对称导数存在），这是否一定意味着 f 在 x = 0 处可导？

<details>
<summary>参考答案与解题思路</summary>

**不一定**！最简单的反例就是 $f(x) = |x|$：对任何 $h\ne 0$，有 $\dfrac{|h| - |-h|}{2h} = 0$，故对称导数极限存在且为 $0$，但 $f(x)=|x|$ 在 $x=0$ 处有尖点不可导。

更一般地，对称导数存在只是可导的**必要条件**（对可导函数它必等于 $f'(0)$），绝非充分条件：它只约束左右两侧的“平均斜率”，允许左右导数不相等；甚至不连续的函数（如仅在 0 处取 1、其余取 0 的指示函数，对称差商恒为 0）也能有对称导数存在。因此不能拿中心差分/对称差商去证明可导，它只能做数值校验的近似手段。

</details>
