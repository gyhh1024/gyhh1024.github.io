---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 4
series_title: 微积分
tags: [微积分, 数学基础, 机器学习]
title: 微积分 04 · 微分中值定理、洛必达法则与最优化
summary: 沿费马引理→罗尔→拉格朗日→柯西中值定理递进证明，讲透洛必达法则的适用条件与失效反例，并用一阶/二阶导数分析单调性、凹凸性、极值与最优化。
---

## 本章目标与前置知识

上一章把导数变成了一套可执行的计算流程，但导数只描述**一点附近**的局部信息；工程与机器学习关心的，往往是**整个区间**上的全局性态：函数在哪里上升、在哪里弯曲、何时取得最小损失。把局部与全局连接起来的桥梁，正是微分中值定理：在一条光滑曲线上，总能找到一段切线，恰好与连接两端点的割线平行。

读完本章你应当能够：

- 独立证明费马引理、罗尔定理、拉格朗日中值定理与柯西中值定理，说清每一步新增的条件与辅助函数。
- 用“减去弦、把斜线转平”的几何视角解释拉格朗日辅助函数，而不是死记公式。
- 陈述洛必达法则的四项条件，证明 $0/0$ 型，并用振荡反例区分“法则失效”与“极限不存在”。
- 用一阶、二阶导数完成单调性、凹凸性、拐点、极值与闭区间最值分析。
- 写出 Jensen 不等式的几何与期望形式，判断凸、凹函数的不等号方向。
- 建立“建模、求导、定号、比较边界、验证全局”的最优化流程。

前置知识为[微积分 03 · 导数、微分与求导法则完整证明](calculus-03-derivatives-rules.md)中的导数公式与链式法则，以及[微积分 02](calculus-02-continuity-completeness.md)中的闭区间最值定理。

## 从费马引理到柯西中值定理：一条递进的证明链

四个定理层层递进：费马（内点极值）→ 罗尔（端点等高）→ 拉格朗日（减去割线）→ 柯西（参数化）。每步只加一个条件或一个辅助函数。

```svg
<!-- caption: 图 4-1：中值定理证明链：费马引理 → 罗尔定理 → 拉格朗日中值定理 → 柯西中值定理，每一步只增加一个条件或一个辅助函数 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr41" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="28" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">中值定理证明链：每加一个条件，就多推进一步</text>
  <!-- Box 1 -->
  <rect x="24" y="50" width="468" height="62" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="42" y="69" font-size="12" font-weight="bold" fill="var(--svg-accent)">① 费马引理（内点极值）</text>
  <text x="42" y="86" font-size="10" fill="var(--svg-ink)">条件：f 在 c 处取局部极值，且 f'(c) 存在</text>
  <text x="42" y="102" font-size="11" font-weight="bold" fill="var(--svg-accent)">结论：f'(c) = 0</text>
  <!-- Box 2 -->
  <rect x="24" y="124" width="468" height="62" rx="8" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="42" y="143" font-size="12" font-weight="bold" fill="var(--svg-teal)">② 罗尔定理（端点等高）</text>
  <text x="42" y="160" font-size="10" fill="var(--svg-ink)">条件：f 在 [a,b] 连续，(a,b) 可导，且 f(a) = f(b)</text>
  <text x="42" y="176" font-size="11" font-weight="bold" fill="var(--svg-teal)">结论：存在 ξ ∈ (a,b)，使 f'(ξ) = 0</text>
  <!-- Box 3 -->
  <rect x="24" y="198" width="468" height="62" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="42" y="217" font-size="12" font-weight="bold" fill="var(--svg-green)">③ 拉格朗日中值定理（割线斜率）</text>
  <text x="42" y="234" font-size="10" fill="var(--svg-ink)">条件：f 在 [a,b] 连续，(a,b) 可导（端点不必相等）</text>
  <text x="42" y="250" font-size="11" font-weight="bold" fill="var(--svg-green)">结论：f(b) − f(a) = f'(ξ)(b − a)</text>
  <!-- Box 4 -->
  <rect x="24" y="272" width="468" height="62" rx="8" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="42" y="291" font-size="12" font-weight="bold" fill="var(--svg-amber)">④ 柯西中值定理（参数曲线）</text>
  <text x="42" y="308" font-size="10" fill="var(--svg-ink)">条件：f、g 在 [a,b] 连续，(a,b) 可导，且 g'(x) ≠ 0</text>
  <text x="42" y="324" font-size="11" font-weight="bold" fill="var(--svg-amber)">结论：[f(b) − f(a)] / [g(b) − g(a)] = f'(ξ) / g'(ξ)</text>
  <!-- Connectors -->
  <line x1="258" y1="112" x2="258" y2="124" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr41)"/>
  <text x="272" y="121" font-size="10" fill="var(--svg-muted)">令 f(a) = f(b)</text>
  <line x1="258" y1="186" x2="258" y2="198" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr41)"/>
  <text x="272" y="195" font-size="10" fill="var(--svg-muted)">减去割线弦</text>
  <line x1="258" y1="260" x2="258" y2="272" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr41)"/>
  <text x="272" y="269" font-size="10" fill="var(--svg-muted)">参数化 x = g(t)</text>
  <!-- Right panel -->
  <rect x="504" y="50" width="276" height="284" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="518" y="72" font-size="12" font-weight="bold" fill="var(--svg-ink)">三把辅助函数钥匙</text>
  <rect x="516" y="84" width="252" height="60" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="528" y="103" font-size="11" font-weight="bold" fill="var(--svg-accent)">罗尔 ← 费马</text>
  <text x="528" y="119" font-size="10" fill="var(--svg-ink)">f(a) = f(b) 保证内部出现极值</text>
  <text x="528" y="135" font-size="10" fill="var(--svg-ink)">再用费马引理消去 f'</text>
  <rect x="516" y="154" width="252" height="76" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="528" y="173" font-size="11" font-weight="bold" fill="var(--svg-teal)">拉格朗日 ← 罗尔</text>
  <text x="528" y="189" font-size="10" fill="var(--svg-ink)">h(x) = f(x) − 弦的高度</text>
  <text x="528" y="205" font-size="10" fill="var(--svg-ink)">h(a) = h(b) = 0，套用罗尔</text>
  <text x="528" y="221" font-size="10" fill="var(--svg-ink)">h'(ξ) = 0 即切线平行割线</text>
  <rect x="516" y="238" width="252" height="76" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="528" y="257" font-size="11" font-weight="bold" fill="var(--svg-green)">柯西 ← 拉格朗日</text>
  <text x="528" y="273" font-size="10" fill="var(--svg-ink)">对参数曲线 (g(t), f(t)) 使用</text>
  <text x="528" y="289" font-size="10" fill="var(--svg-ink)">斜率之比即割线斜率</text>
  <text x="528" y="305" font-size="10" fill="var(--svg-ink)">g(b) ≠ g(a) 由 g' ≠ 0 保证</text>
  <text x="518" y="328" font-size="11" font-weight="bold" fill="var(--svg-accent)">费马 ⇒ 罗尔 ⇒ 拉格朗日 ⇒ 柯西</text>
</svg>
```

这条链的发动机只有一个：**内点极值处导数为零**。下面逐步给它装上“端点等高”“减去弦”“参数化”三件外壳。

### 费马引理：内点极值的切线必须水平

**费马引理**：设 $f$ 在 $c$ 的某个邻域内有定义，$c$ 是该邻域的内点。若 $f$ 在 $c$ 处取得局部极大值或局部极小值，且 $f'(c)$ 存在，则 $f'(c)=0$。

**证明**：设 $f$ 在 $c$ 处取局部极大值。由 $f'(c)$ 存在，左、右导数都等于 $f'(c)$。右侧 $h>0$ 时 $f(c+h)\le f(c)$，故 $f'_+(c)=\lim_{h\to0^+}\dfrac{f(c+h)-f(c)}{h}\le0$；左侧 $h<0$ 时分子非正、分母为负，故 $f'_-(c)=\lim_{h\to0^-}\dfrac{f(c+h)-f(c)}{h}\ge0$。两者相等，只能都为零。局部极小值同理（或对 $-f$ 用已证结论）。

**内点**与**可导**缺一不可：区间端点处极值不必导数为零，$|x|$ 在 $0$ 处也不可导；反过来 $f'(x_0)=0$ 只是必要条件（$x^3$ 在 $0$ 处并非极值点）。

### 罗尔定理：端点等高时，内部必有水平切线

**罗尔定理**：设 $f$ 在 $[a,b]$ 上连续，在 $(a,b)$ 内可导，且 $f(a)=f(b)$，则存在 $\xi\in(a,b)$，使得 $f'(\xi)=0$。

**证明**：由闭区间上连续函数的最值定理，$f$ 在 $[a,b]$ 上取到最大值 $M$ 与最小值 $m$。若 $M=m$，则 $f$ 是常函数，任取 $\xi\in(a,b)$ 都有 $f'(\xi)=0$。否则 $M>m$；因为 $f(a)=f(b)$，最大值与最小值不可能**都**在端点处取到，所以至少有一个极值点 $\xi$ 落在开区间 $(a,b)$ 内。该点可导，由费马引理得 $f'(\xi)=0$。

“端点等高”保证至少有一个最值落在内部：若最大值在右端点、最小值在左端点，内部就没有极值可用。三项条件缺一不可：$f(x)=x$ 在 $[0,1]$ 上说明 $f(a)=f(b)$ 不能去掉；$|x|$ 在 $[-1,1]$ 上说明可导性不能去掉；在 $[-1,1]$ 上取 $f(x)=1/x^2$（$x\ne0$）并补定义 $f(0)=0$，则说明连续性不能去掉。

### 拉格朗日中值定理：任意割线都有平行切线

**拉格朗日中值定理**：设 $f$ 在 $[a,b]$ 上连续，在 $(a,b)$ 内可导，则存在 $\xi\in(a,b)$，使得：

$$
f(b)-f(a)=f'(\xi)(b-a)
$$

**证明**：记割线斜率为 $k=\dfrac{f(b)-f(a)}{b-a}$，割线方程为 $\ell(x)=f(a)+k(x-a)$。构造辅助函数：

$$
h(x)=f(x)-\ell(x)=f(x)-\bigl[f(a)+k(x-a)\bigr]
$$

显然 $h$ 在 $[a,b]$ 上连续、在 $(a,b)$ 内可导，且：

$$
h(a)=f(a)-f(a)=0,\qquad h(b)=f(b)-\bigl[f(a)+k(b-a)\bigr]=0
$$

对 $h$ 套用罗尔定理，存在 $\xi\in(a,b)$ 使 $h'(\xi)=0$。而 $h'(x)=f'(x)-k$，所以 $f'(\xi)=k$。再乘以 $b-a$ 即得结论。

#### 辅助函数的几何意义：减去弦，把斜线转平

为什么偏偏要减去割线？$h(x)$ 是曲线与割线之间的**有向竖直距离**。变换 $(x,y)\mapsto(x,y-\ell(x))$ 是一种**剪切**：它把割线压平到 $x$ 轴上，保持横坐标不变，同时把切线斜率从 $f'(x)$ 变成 $f'(x)-k$。若改用刚性旋转使弦水平，新的纵坐标正是 $h(x)/\sqrt{1+k^2}$，只差一个正常数因子。**辅助函数不是凭空猜的，它就是“把弦转平”之后的新纵坐标。**

```svg
<!-- caption: 图 4-2：拉格朗日辅助函数的几何意义：左图为曲线与割线，竖直差 h(ξ) 对应右侧辅助函数；减去弦后斜割线变成水平轴，h'(ξ)=0 即切线平行割线 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr42" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <!-- Left panel: f, chord, tangent, gap -->
  <rect x="16" y="46" width="452" height="294" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">① 原函数：割线与平行切线</text>
  <text x="112" y="90" font-size="11" fill="var(--svg-accent)">f(x) = x³ − 3x² + 2x + 3</text>
  <!-- axes -->
  <line x1="58" y1="285" x2="446" y2="285" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr42)"/>
  <line x1="85" y1="300" x2="85" y2="74" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr42)"/>
  <text x="452" y="289" font-size="12" fill="var(--svg-ink)">x</text>
  <text x="72" y="82" font-size="12" fill="var(--svg-ink)" text-anchor="end">y</text>
  <!-- ticks -->
  <line x1="190" y1="285" x2="190" y2="290" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="295" y1="285" x2="295" y2="290" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="400" y1="285" x2="400" y2="290" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="85" y="303" font-size="10" fill="var(--svg-muted)" text-anchor="middle">0</text>
  <text x="190" y="303" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1</text>
  <text x="295" y="303" font-size="10" fill="var(--svg-green)" text-anchor="middle">ξ = 2</text>
  <text x="400" y="303" font-size="10" fill="var(--svg-muted)" text-anchor="middle">3</text>
  <line x1="80" y1="235.5" x2="85" y2="235.5" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="80" y1="186" x2="85" y2="186" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="80" y1="136.5" x2="85" y2="136.5" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="76" y="239" font-size="10" fill="var(--svg-muted)" text-anchor="end">3</text>
  <text x="76" y="190" font-size="10" fill="var(--svg-muted)" text-anchor="end">6</text>
  <text x="76" y="140" font-size="10" fill="var(--svg-muted)" text-anchor="end">9</text>
  <!-- curve f -->
  <path d="M 85.0,235.5 L 92.9,233.3 L 100.8,231.6 L 108.6,230.4 L 116.5,229.6 L 124.4,229.2 L 132.2,229.2 L 140.1,229.4 L 148.0,230.0 L 155.9,230.7 L 163.8,231.6 L 171.6,232.7 L 179.5,233.9 L 187.4,235.1 L 195.2,236.3 L 203.1,237.5 L 211.0,238.7 L 218.9,239.7 L 226.8,240.6 L 234.6,241.2 L 242.5,241.7 L 250.4,241.9 L 258.2,241.7 L 266.1,241.2 L 274.0,240.3 L 281.9,238.9 L 289.8,237.0 L 297.6,234.6 L 305.5,231.7 L 313.4,228.1 L 321.2,223.9 L 329.1,219.0 L 337.0,213.3 L 344.9,206.9 L 352.8,199.6 L 360.6,191.5 L 368.5,182.5 L 376.4,172.5 L 384.2,161.6 L 392.1,149.6 L 400.0,136.5" fill="none" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <!-- chord -->
  <line x1="85" y1="235.5" x2="400" y2="136.5" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="7,4"/>
  <text x="236" y="160" font-size="11" fill="var(--svg-amber)">割线 AB，斜率 k = 2</text>
  <!-- tangent at xi=2 -->
  <line x1="242.5" y1="252.0" x2="389.5" y2="205.8" stroke="var(--svg-green)" stroke-width="2.2"/>
  <text x="326" y="268" font-size="11" fill="var(--svg-green)">切线 ∥ 割线</text>
  <!-- points -->
  <circle cx="85" cy="235.5" r="4" fill="var(--svg-accent)"/>
  <circle cx="400" cy="136.5" r="4" fill="var(--svg-accent)"/>
  <circle cx="295" cy="235.5" r="4.5" fill="var(--svg-green)"/>
  <text x="92" y="252" font-size="10" fill="var(--svg-ink)">A(0, 3)</text>
  <text x="394" y="124" font-size="10" fill="var(--svg-ink)" text-anchor="end">B(3, 9)</text>
  <text x="304" y="256" font-size="10" fill="var(--svg-green)">P(ξ, f(ξ))</text>
  <!-- vertical gap h(xi) -->
  <line x1="295" y1="169.5" x2="295" y2="235.5" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3"/>
  <text x="287" y="203" font-size="10" fill="var(--svg-rose)" text-anchor="end">h(ξ)</text>
  <!-- Right panel: h(x) -->
  <rect x="480" y="46" width="304" height="294" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="496" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">② 辅助函数：把斜弦转成水平轴</text>
  <!-- h=0 axis -->
  <line x1="508" y1="105" x2="768" y2="105" stroke="var(--svg-ink)" stroke-width="1.3"/>
  <!-- ticks and labels above axis -->
  <line x1="520" y1="100" x2="520" y2="105" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="598" y1="100" x2="598" y2="105" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="676" y1="100" x2="676" y2="105" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="754" y1="100" x2="754" y2="105" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="520" y="96" font-size="10" fill="var(--svg-muted)" text-anchor="middle">a = 0</text>
  <text x="598" y="96" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1</text>
  <text x="676" y="96" font-size="10" fill="var(--svg-green)" text-anchor="middle">ξ = 2</text>
  <text x="754" y="96" font-size="10" fill="var(--svg-muted)" text-anchor="middle">b = 3</text>
  <!-- h curve -->
  <path d="M 520.0,105.0 L 525.9,105.5 L 531.7,106.9 L 537.5,109.2 L 543.4,112.3 L 549.2,116.1 L 555.1,120.5 L 561.0,125.5 L 566.8,130.9 L 572.6,136.8 L 578.5,143.0 L 584.4,149.4 L 590.2,156.0 L 596.0,162.8 L 601.9,169.5 L 607.8,176.2 L 613.6,182.8 L 619.5,189.1 L 625.3,195.2 L 631.1,200.9 L 637.0,206.2 L 642.9,211.0 L 648.7,215.3 L 654.5,218.8 L 660.4,221.6 L 666.2,223.7 L 672.1,224.8 L 678.0,224.9 L 683.8,224.1 L 689.6,222.1 L 695.5,218.9 L 701.4,214.5 L 707.2,208.7 L 713.0,201.5 L 718.9,192.8 L 724.8,182.5 L 730.6,170.6 L 736.5,157.0 L 742.3,141.6 L 748.1,124.3 L 754.0,105.0" fill="none" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <text x="552" y="150" font-size="11" fill="var(--svg-accent)">h(x) = x³ − 3x²</text>
  <!-- horizontal tangent at min -->
  <line x1="640" y1="225" x2="712" y2="225" stroke="var(--svg-green)" stroke-width="2"/>
  <circle cx="676" cy="225" r="4.5" fill="var(--svg-green)"/>
  <text x="676" y="245" font-size="10" fill="var(--svg-green)" text-anchor="middle">h'(ξ) = 0</text>
  <!-- formula card -->
  <rect x="496" y="262" width="272" height="64" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="508" y="281" font-size="11" fill="var(--svg-ink)">h(x) = f(x) − [f(a) + k(x − a)]</text>
  <text x="508" y="299" font-size="10" fill="var(--svg-ink)">h(a) = h(b) = 0，罗尔定理给出 h'(ξ) = 0</text>
  <text x="508" y="315" font-size="10" fill="var(--svg-ink)">而 h'(ξ) = 0 正是 f'(ξ) = k</text>
</svg>
```

#### 手算验证与三个直接推论

**算例**：对 $f(x)=x^3$ 在 $[0,2]$ 上验证拉格朗日中值定理。割线斜率为：

$$
k=\frac{f(2)-f(0)}{2-0}=\frac{8-0}{2}=4
$$

令 $f'(\xi)=3\xi^2=4$，得 $\xi=\dfrac{2}{\sqrt{3}}\approx 1.1547\in(0,2)$，确实存在。注意 $\xi$ 不是中点 $1$，中值定理只保证“存在某个点”，不保证它落在哪里。

它又称**有限增量公式**。

### 柯西中值定理：让两个函数同时动起来

**柯西中值定理**：设 $f,g$ 在 $[a,b]$ 上连续，在 $(a,b)$ 内可导，且 $g'(x)\ne 0$ 对一切 $x\in(a,b)$ 成立，则存在 $\xi\in(a,b)$，使得：

$$
\frac{f(b)-f(a)}{g(b)-g(a)}=\frac{f'(\xi)}{g'(\xi)}
$$

**证明**：先看分母。若 $g(b)=g(a)$，由罗尔定理存在 $c\in(a,b)$ 使 $g'(c)=0$，与条件矛盾；故 $g(b)\ne g(a)$。记

$$
k=\frac{f(b)-f(a)}{g(b)-g(a)}
$$

构造 $h(x)=f(x)-f(a)-k\bigl[g(x)-g(a)\bigr]$。则 $h(a)=h(b)=0$，由罗尔定理存在 $\xi\in(a,b)$ 使：

$$
h'(\xi)=f'(\xi)-k\,g'(\xi)=0
$$

因为 $g'(\xi)\ne 0$，两边除以 $g'(\xi)$ 即得 $k=f'(\xi)/g'(\xi)$。

**几何解释**：把 $(g(t),f(t))$ 看作参数曲线，端点连线斜率为 $\dfrac{f(b)-f(a)}{g(b)-g(a)}$，参数 $t$ 处切线斜率为 $\dfrac{f'(t)}{g'(t)}$。柯西定理即：参数曲线上存在一点，其切线与端点连线平行。

**算例**：取 $f(x)=x^2$、$g(x)=x^3$，区间 $[0,1]$。端点增量比为 $1$，而 $\dfrac{f'(\xi)}{g'(\xi)}=\dfrac{2}{3\xi}$；令其等于 $1$，得 $\xi=\dfrac23\in(0,1)$，验证成立。

柯西定理要求**同一个 $\xi$** 同时满足两个增量关系；取 $g(x)=x$ 即退化为拉格朗日定理，它也是下一节洛必达法则的来源。

## 洛必达法则：适用条件、证明与失效反例

七种未定式中，$0/0$ 与 $\infty/\infty$ 可由柯西中值定理统一处理：分子分母同时趋于零或无穷时，函数值之比可转化为导数之比，这就是**洛必达法则**。但它是**充分条件型**工具：条件不满足时，绝不能反过来断言原极限不存在。

### $0/0$ 型：证明与四项条件

**定理（$0/0$ 型洛必达法则）**：设 $f,g$ 在 $a$ 的某去心邻域内可导，$g'(x)\ne 0$，且：

$$
\lim_{x\to a}f(x)=\lim_{x\to a}g(x)=0
$$

若导数比的极限：

$$
\lim_{x\to a}\frac{f'(x)}{g'(x)}=L
$$

存在（$L$ 可以是有限数，也可以是 $+\infty$ 或 $-\infty$），则：

$$
\lim_{x\to a}\frac{f(x)}{g(x)}=L
$$

**证明**（有限 $L$ 的情形，以右极限为例）：先证 $g(x)\ne 0$ 对充分靠近 $a$ 的 $x\ne a$ 成立。若存在 $x_0\ne a$ 使 $g(x_0)=0$，对 $g$ 在 $a$ 与 $x_0$ 之间用罗尔定理，便得到某点 $c$ 使 $g'(c)=0$，与条件矛盾。于是可在 $a$ 处补定义 $f(a)=g(a)=0$，且 $g(x)\ne 0$。对 $f,g$ 在端点 $a$ 与 $x$ 之间用柯西中值定理，存在介于 $a$ 与 $x$ 之间的 $\xi_x$，使：

$$
\frac{f(x)}{g(x)}=\frac{f(x)-f(a)}{g(x)-g(a)}=\frac{f'(\xi_x)}{g'(\xi_x)}
$$

当 $x\to a^+$ 时，夹在 $a$ 与 $x$ 之间的 $\xi_x\to a$，故右端趋于 $L$，左端极限也是 $L$。左极限同理；两侧极限相等时，双侧极限成立。$L=\pm\infty$ 的情形由同一定理配合无穷大定义可得。

使用前请逐条核对四项条件：

1. **形式**：当前必须是 $0/0$（或后面要讲的 $\infty/\infty$）；不是未定式时绝不能使用。
2. **可导**：$f,g$ 在 $a$ 的某去心邻域内可导。
3. **分母导数非零**：$g'(x)\ne 0$ 在该去心邻域内成立。
4. **导数比极限存在**：$\lim f'/g'$ 必须存在（有限或 $\pm\infty$）。

求导时是**分子、分母分别求导**，不是对整个分式用商法则；每步之后都要重新检查是否仍为未定式，一旦不是就立即停止。

### $\infty/\infty$ 型：修正因子与证明思路

**定理（$\infty/\infty$ 型）**：设 $f,g$ 在 $a$ 的某去心邻域内可导，$g'(x)\ne 0$，且 $\lim_{x\to a}f(x)=\lim_{x\to a}g(x)=\infty$（$x\to\infty$ 的情形完全相同）。若 $\lim f'/g'=L$，则 $\lim f/g=L$。

**证明思路**：以 $x\to+\infty$ 为例。固定 $x_0$，当 $x$ 足够大时 $f(x),g(x)\ne 0$，且 $g$ 单射（否则 $g(x_1)=g(x_2)$ 会由罗尔定理逼出 $g'=0$），故 $g(x)\ne g(x_0)$。当 $x>x_0$ 时，作恒等变形：

$$
\frac{f(x)}{g(x)}
=\frac{f(x)-f(x_0)}{g(x)-g(x_0)}
\cdot\frac{1-g(x_0)/g(x)}{1-f(x_0)/f(x)}
$$

第一项由柯西中值定理等于 $f'(\xi)/g'(\xi)$，其中 $\xi$ 介于 $x_0$ 与 $x$ 之间，故当 $x\to+\infty$ 时趋于 $L$；后两个修正因子因 $f(x),g(x)\to\infty$ 而趋于 $1$。于是原比值趋于 $L$。$x\to a$ 或 $x\to-\infty$ 的情形同理。

### 标准化与手算算例

面对其他未定式，标准动作是**先化成 $0/0$ 或 $\infty/\infty$，再决定是否使用洛必达**：

| 未定式类型 | 转化方法 | 典型例子 |
| :--- | :--- | :--- |
| $0\cdot\infty$ | 把其中一个因子放到分母的倒数位置 | $x\ln x=\dfrac{\ln x}{1/x}$（$x\to0^+$） |
| $\infty-\infty$ | 通分、有理化或提取主项 | $\dfrac{1}{x}-\dfrac{1}{\sin x}=\dfrac{\sin x-x}{x\sin x}$ |
| $1^\infty$ | 取对数：$f^g=e^{g\ln f}$ | $(1+x)^{1/x}$（$x\to0$） |
| $0^0$ | 取对数：$f^g=e^{g\ln f}$ | $x^x$（$x\to0^+$） |
| $\infty^0$ | 取对数：$f^g=e^{g\ln f}$ | 若 $\ln f\to0$ 则指数部分为 $0\cdot\infty$ |

**算例 1**：求 $\lim_{x\to0}\dfrac{e^x-1-x}{x^2}$。这是 $0/0$ 型，第一次洛必达得 $\dfrac{e^x-1}{2x}$，仍是 $0/0$；第二次得 $\dfrac{e^x}{2}\to\dfrac12$。故原极限为 $\dfrac12$。

**算例 2**：求 $\lim_{x\to0}(1+x)^{1/x}$。这是 $1^\infty$ 型。先取对数：$\ln(1+x)^{1/x}=\dfrac{\ln(1+x)}{x}$，为 $0/0$ 型，洛必达得 $\dfrac{1/(1+x)}{1}\to1$。因此原极限为 $e$。

### 失效反例：条件不满足时，结论可能仍然成立

这是洛必达法则最容易被误用的地方。请牢记：**定理只说了“若导数比极限存在，则原极限存在且相等”；它没有说“若导数比极限不存在，则原极限不存在”。**

**反例 1（$x\to\infty$ 的振荡，属于 $\infty/\infty$ 型）**：

$$
\lim_{x\to\infty}\frac{x+\sin x}{x}=1
$$

因为 $\dfrac{x+\sin x}{x}=1+\dfrac{\sin x}{x}\to1$。但分子分母分别求导后，导数比为：

$$
\frac{1+\cos x}{1}
$$

当 $x\to\infty$ 时，$1+\cos x$ 在 $0$ 与 $2$ 之间无限振荡，极限不存在。于是洛必达法则的第四个条件不满足，**不能使用**；但这并不妨碍原极限存在。导数比在 $0$ 与 $2$ 之间来回跳动，原比值却稳稳趋向 $1$。

**反例 2（循环论证）**：不能用洛必达法则计算 $\lim_{x\to0}\dfrac{\sin x}{x}$，因为 $(\sin x)'=\cos x$ 的推导本身就依赖这个极限。这类基础极限应当回到第一章的几何夹逼。洛必达走不通时，可改用等价无穷小替换（仅限乘除因子）、泰勒展开或代数变形与夹逼。

## 单调性、极值与凹凸性

有了拉格朗日中值定理，导数符号终于可以“翻译”成函数在区间上的整体形状。本节建立一套标准流程：先用一阶导数确定升降与极值，再用二阶导数确定弯曲方向与拐点，最后结合区间端点或无穷远行为确定最值。

### 一阶导数与单调性、极值

**单调性判别法**：设 $f$ 在 $[a,b]$ 上连续，在 $(a,b)$ 内可导。若 $f'(x)\ge0$ 在 $(a,b)$ 内成立，则 $f$ 在 $[a,b]$ 上不减；若 $f'(x)>0$，则 $f$ 严格递增；$f'\le0$ 与 $f'<0$ 的情形对称。

**证明**：任取 $a\le x_1<x_2\le b$，由拉格朗日中值定理，$f(x_2)-f(x_1)=f'(\xi)(x_2-x_1)$，其中 $x_1<\xi<x_2$。当 $f'(\xi)\ge0$ 时右端非负；当 $f'(\xi)>0$ 时右端为正。证毕。

需要补一个细节：$f'(x)\ge0$ 只保证“不减”，不能保证严格递增；$f(x)=x^3$ 在 $0$ 处 $f'(0)=0$，却仍严格递增。更精确地说，若 $f'\ge0$ 且不在任何子区间上恒为零，则 $f$ 严格递增。

使 $f'(x)=0$ 的点称为**驻点**；使 $f'$ 不存在但 $f$ 连续的点也可能成为极值点，例如 $f(x)=x^{2/3}$ 在 $x=0$ 处导数为无穷，却取得最小值。驻点与这类奇异点统称**临界点**。

**第一导数判别法**：设 $f$ 在 $x_0$ 连续，在 $x_0$ 两侧可导。若 $f'$ 在 $x_0$ 左侧为正、右侧为负，则 $f(x_0)$ 为局部极大值；左负右正则为局部极小值；两侧同号则不是极值点。证明只需在左右两侧分别用单调性判别法。典型反例是 $f(x)=x^3$ 在 $0$ 处：$f'(0)=0$，但 $f'$ 在两侧都为正，故不是极值点。

**例**：分析 $f(x)=2x^3-3x^2-12x+1$。求导得 $f'(x)=6x^2-6x-12=6(x+1)(x-2)$，驻点为 $-1$ 与 $2$。列表如下：

| 区间或点 | $x<-1$ | $x=-1$ | $-1<x<2$ | $x=2$ | $x>2$ |
| :--- | :---: | :---: | :---: | :---: | :---: |
| $f'(x)$ 符号 | $+$ | $0$ | $-$ | $0$ | $+$ |
| $f(x)$ 形态 | 递增 | 极大值 $8$ | 递减 | 极小值 $-19$ | 递增 |

计算得 $f(-1)=8$，$f(2)=-19$。一阶导数完整刻画了函数的升降与局部极值，但它还回答不了“曲线在哪里向上弯、在哪里向下弯”。

### 二阶导数、凹凸性与拐点

先约定术语：本章把 $f''>0$、曲线位于切线上方（割线在曲线上方）称为**下凸**（convex），把 $f''<0$ 称为**上凸**（concave）。不同教材的“凹凸”叫法可能相反，Jensen 不等式统一按 convex 理解。

**二阶导数判别法**：若 $f$ 在区间 $I$ 上二阶可导，则：

- $f''(x)>0$ 在 $I$ 上成立 $\iff$ $f'$ 在 $I$ 上严格递增 $\iff$ $f$ 在 $I$ 上下凸；
- $f''(x)<0$ 在 $I$ 上成立 $\iff$ $f'$ 在 $I$ 上严格递减 $\iff$ $f$ 在 $I$ 上凸。

**下凸的切线判别**：$f$ 在 $I$ 上下凸，当且仅当对任意 $x_0,x\in I$ 有：

$$
f(x)\ge f(x_0)+f'(x_0)(x-x_0)
$$

即曲线始终位于任意切线的上方。**证明**：$f''>0$ 时 $f'$ 严格递增；对 $x>x_0$，中值定理给出 $f(x)-f(x_0)=f'(\xi)(x-x_0)$，其中 $\xi\in(x_0,x)$，故 $f'(\xi)>f'(x_0)$，从而 $f(x)>f(x_0)+f'(x_0)(x-x_0)$；$x<x_0$ 时同理。反之，由切线上方性取 $x=x_0\pm h$ 并令 $h\to0^+$，可得 $f''(x_0)\ge0$。

**拐点**：连续曲线上凹凸性发生改变的点。若 $f''$ 在 $x_0$ 两侧异号，则 $(x_0,f(x_0))$ 是拐点；若 $f''$ 存在，则拐点处必有 $f''(x_0)=0$。但反过来不成立：$f(x)=x^4$ 在 $0$ 处 $f''(0)=0$，两侧 $f''=12x^2\ge0$，凹凸性没有改变，故 $(0,0)$ 不是拐点。另外，$f''$ 不存在的点也可能是拐点，例如 $f(x)=x^{1/3}$ 在 $0$ 处 $f''$ 不存在，但两侧凹凸性相反。

回到前面的三次函数：$f''(x)=12x-6$，在 $x=\dfrac12$ 处为零，左侧为负、右侧为正，所以曲线在 $\left(-\infty,\dfrac12\right)$ 上凸、在 $\left(\dfrac12,+\infty\right)$ 下凸，拐点为 $\left(\dfrac12,-\dfrac{11}{2}\right)$。

### 第二导数判别法与闭区间最值

**第二导数判别法**：设 $f'(x_0)=0$ 且 $f''(x_0)$ 存在。若 $f''(x_0)>0$，则 $x_0$ 是局部极小点；若 $f''(x_0)<0$，则 $x_0$ 是局部极大点；若 $f''(x_0)=0$，则判别失效。

**证明**（$f''(x_0)>0$ 情形）：由 $f''(x_0)>0$ 及极限保号性，$f'$ 在 $x_0$ 左侧为负、右侧为正，由第一导数判别法即得局部极小点；$f''(x_0)<0$ 同理。判别失效的经典代表：$x^3$ 不是极值点，$x^4$ 是极小点，$-x^4$ 是极大点，三者均满足 $f'(0)=f''(0)=0$。

**闭区间上的最值**：若 $f$ 在 $[a,b]$ 上连续，则最大值与最小值必在“驻点、导数不存在的点、端点”这三类候选点中产生。这是最值定理与费马引理的直接推论；候选点逐一算值比较即可，无需判断每个驻点是不是极值。端点处费马引理不适用，因此端点必须单独检查。

## Jensen 不等式与凸性直觉

凸性最有威力的推论之一，是把“先取平均再算函数”与“先算函数再取平均”进行比较。这个比较就是 **Jensen 不等式**，它几乎出现在所有涉及期望、对数似然与信息论的推导中。

### 从弦到切线：两种等价定义

设 $f$ 在区间 $I$ 上下凸，$x,y\in I$，$\lambda\in[0,1]$。由下凸的几何图像，连接 $(x,f(x))$ 与 $(y,f(y))$ 的弦始终位于曲线上方，即：

$$
f\bigl((1-\lambda)x+\lambda y\bigr)\le (1-\lambda)f(x)+\lambda f(y)
$$

这正是“割线在上方”的代数表达。它与上一节的切线不等式：

$$
f(y)\ge f(x)+f'(x)(y-x)
$$

在二阶可导时彼此等价。切线不等式更容易用来证明一般形式的 Jensen 不等式。

### 一般的 Jensen 不等式

**定理**：设 $f$ 在区间 $I$ 上可导且下凸，$x_1,\dots,x_n\in I$，权重 $\lambda_i\ge0$ 满足 $\sum_{i=1}^n\lambda_i=1$，则：

$$
f\left(\sum_{i=1}^n\lambda_i x_i\right)\le \sum_{i=1}^n\lambda_i f(x_i)
$$

**证明**：记 $\bar x=\sum_i\lambda_i x_i$，则 $\bar x\in I$。对每个 $x_i$ 用切线不等式：

$$
f(x_i)\ge f(\bar x)+f'(\bar x)(x_i-\bar x)
$$

两边同乘 $\lambda_i$ 并对 $i$ 求和：

$$
\sum_i\lambda_i f(x_i)\ge f(\bar x)\sum_i\lambda_i+f'(\bar x)\left(\sum_i\lambda_i x_i-\bar x\right)=f(\bar x)
$$

证毕。若把 $x_i$ 看成随机变量 $X$ 的取值、$\lambda_i$ 看成对应概率，便得到期望形式：

$$
f\bigl(\mathbb{E}[X]\bigr)\le \mathbb{E}\bigl[f(X)\bigr]
$$

一句话记忆：**对下凸函数，平均的函数值不超过函数的平均值。** 对凹函数，只需把 $f$ 换成 $-f$，不等号方向整体反转。使用时务必先确认函数在取值范围内是下凸还是上凸，方向搞反是最常见的错误。

### 数字算例与机器学习连接

- **平方函数**：$f(x)=x^2$ 下凸，故 $(\mathbb{E}[X])^2\le\mathbb{E}[X^2]$，等价于 $\operatorname{Var}(X)=\mathbb{E}[X^2]-(\mathbb{E}[X])^2\ge0$。取 $X$ 等概率取 $0$ 与 $2$：左侧 $(1)^2=1$，右侧 $\dfrac{0+4}{2}=2$。
- **指数函数**：$f(x)=e^x$ 下凸，故 $e^{\mathbb{E}[X]}\le\mathbb{E}[e^X]$。同样取 $X\in\{0,2\}$ 等概率：左侧 $e^1\approx2.7183$，右侧 $\dfrac{1+e^2}{2}\approx4.1945$。
- **对数与 AM-GM**：$f(x)=\ln x$ 上凸（$f''=-1/x^2<0$），故 $\ln\left(\dfrac{x+y}{2}\right)\ge\dfrac{\ln x+\ln y}{2}$，两边取指数即得算术—几何平均不等式 $\dfrac{x+y}{2}\ge\sqrt{xy}$。取 $x=1,y=9$：左侧 $5$，右侧 $3$。
- **KL 散度**：取 $f(x)=-\ln x$ 与随机变量 $q_i/p_i$（概率为 $p_i$），Jensen 直接给出 $D_{\mathrm{KL}}(p\|q)\ge0$，这是变分推断与交叉熵损失的理论起点。

## 最优化实战：无约束、约束与数值求解

前面所有工具在此汇合：单调性判断升降，二阶导数区分谷与峰，最值定理与边界行为保证不漏掉全局最优。下面先给出无约束问题的标准流程，再进入带约束问题，最后用不依赖导数的黄金分割法做数值验证。

### 无约束极值：一阶与二阶条件

设 $f$ 在开区间 $I$ 内二阶可导，$x^*\in I$。

- **必要条件**：若 $x^*$ 是局部极小或极大点，则 $f'(x^*)=0$（费马引理）。
- **充分条件**：若 $f'(x^*)=0$ 且 $f''(x^*)>0$，则 $x^*$ 是局部极小点；若 $f''(x^*)<0$，则是局部极大点；若 $f''(x^*)=0$，需回到一阶导数变号或高阶导数判断。
- **全局性**：若 $f$ 在整个定义域上下凸（$f''\ge0$），则任何驻点都是全局极小点；若定义域是闭区间，还要比较端点；若定义域无界，要检查 $x\to\pm\infty$ 时的行为。

**应用算例：开口方盒的最小用料**。要做一个无盖长方体盒子，底面为正方形，容积为 $32\ \text{m}^3$，求使表面积最小的底面边长与高度。设底面边长为 $x>0$，高为 $h$，则 $x^2h=32$，即 $h=\dfrac{32}{x^2}$。表面积（底面加四个侧面）为：

$$
S(x)=x^2+4xh=x^2+\frac{128}{x}
$$

求导得：

$$
S'(x)=2x-\frac{128}{x^2}=\frac{2(x^3-64)}{x^2}
$$

令 $S'(x)=0$ 得唯一驻点 $x=4$，此时 $h=\dfrac{32}{16}=2$。二阶导数为：

$$
S''(x)=2+\frac{256}{x^3}>0
$$

故 $S$ 在 $x>0$ 上严格下凸，$x=4$ 是全局极小点。最小表面积为 $S(4)=16+32=48\ \text{m}^2$。还需检查定义域边界：$x\to0^+$ 与 $x\to+\infty$ 时都有 $S\to+\infty$，所以最小值确实在内部取得。

### 约束极值：消元法与拉格朗日乘子

实际问题常带约束，例如“预算固定时最大化产出”。两条路：**消元法**把约束解出一个变量，化为单变量问题；**拉格朗日乘子法**则保留对称性，直接写出所有变量的一阶条件。

**算例：预算约束下的产出最大化**。某工厂生产两种产品，产量分别为 $x,y>0$，收益函数为 $f(x,y)=xy$，资源约束为 $x+2y=12$。用消元法：$y=6-\dfrac{x}{2}$，代入得：

$$
g(x)=x\left(6-\frac{x}{2}\right)=6x-\frac{x^2}{2},\qquad 0<x<12
$$

$g'(x)=6-x$，驻点 $x=6$，此时 $y=3$，最大收益为 $18$。$g''(x)=-1<0$，且区间端点 $g(0)=g(12)=0$，故这是全局最大值。

若用拉格朗日乘子法，设约束为 $G(x,y)=x+2y-12=0$，构造：

$$
\mathcal{L}(x,y,\lambda)=xy-\lambda(x+2y-12)
$$

一阶条件为：

$$
\frac{\partial\mathcal{L}}{\partial x}=y-\lambda=0,\quad
\frac{\partial\mathcal{L}}{\partial y}=x-2\lambda=0,\quad
x+2y=12
$$

由前两式得 $y=\lambda$、$x=2\lambda$，代入约束得 $2\lambda+2\lambda=12$，故 $\lambda=3$，$x=6$，$y=3$。乘子 $\lambda=3$ 有清晰的经济含义：约束右端**每增加一个单位**，最优目标值大约增加 $3$（例如把约束改成 $x+2y=13$，最优收益升到 $21.125$）。

> [!IMPORTANT]
> 拉格朗日条件 $\nabla f=\lambda\nabla G$ 的几何意义是目标函数的等值线与约束曲线相切；乘子法只找约束曲线**内部**的候选点，端点、变量边界与 $\nabla G=0$ 的退化点仍须单独检查。乘子法给出的是必要条件，最终仍要比较候选值或借助二阶条件确认全局最优。

### 数值验证：黄金分割搜索

当导数难以求出时，可用只依赖函数值的搜索。若 $S(x)$ 在 $[a,b]$ 上单峰（先减后增），**黄金分割搜索**每次把区间缩为原来的 $\varphi\approx0.618$ 倍：取两个试探点，保留函数值较小的一侧，反复迭代。

```python
import math

# 目标函数：开口方盒表面积 S(x) = x^2 + 128/x
def S(x):
    return x * x + 128.0 / x

a, b = 1.0, 10.0
phi = (math.sqrt(5.0) - 1.0) / 2.0
c = b - phi * (b - a)
d = a + phi * (b - a)
fc, fd = S(c), S(d)
iters = 0
while b - a > 1e-7:
    iters += 1
    if fc < fd:
        b, d, fd = d, c, fc
        c = b - phi * (b - a)
        fc = S(c)
    else:
        a, c, fc = c, d, fd
        d = a + phi * (b - a)
        fd = S(d)

x_star = 0.5 * (a + b)
print(f"iterations = {iters}")
print(f"x* = {x_star:.9f}")
print(f"S(x*) = {S(x_star):.9f}")
print(f"S'(x*) = {2 * x_star - 128.0 / x_star**2:.3e}")
```

运行输出：

```text
iterations = 39
x* = 4.000000019
S(x*) = 48.000000000
S'(x*) = 1.123e-07
```

39 次迭代后 $x^*\approx4.000000019$，与解析解 $4$ 吻合，$S'(x^*)\approx1.1\times10^{-7}$。**先用解析导数定位，再用数值方法校验**，二者可互相印证。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 对 $\lim_{x\to0}\frac{x+1}{x+2}$ 使用洛必达得到 $1$ | 当前不是 $0/0$ 或 $\infty/\infty$，前提不成立 | 先代入判断形式；非未定式直接用极限四则运算，正确答案为 $\frac12$ |
| 由 $\lim f'/g'$ 不存在断言 $\lim f/g$ 不存在 | 把洛必达法则误当成了充要条件 | 它只是充分条件；用原式化简、夹逼或泰勒重新判断，如 $\lim_{x\to\infty}\frac{x+\sin x}{x}=1$ |
| 由 $f'(x_0)=0$ 断定 $x_0$ 是极值点，或由 $f''(x_0)=0$ 断定拐点 | 混淆必要条件与充分条件 | 检查导数是否变号；反例 $x^3$、$x^4$ 分别说明 $f'=0$、$f''=0$ 均不够 |
| 求闭区间最值时只比较驻点 | 漏掉端点与导数不存在的点 | 列出“驻点、奇异点、端点”全部候选值逐一比较；端点处费马引理不适用 |
| 约束最优化只解拉格朗日方程就收工 | 拉格朗日条件只是内部必要条件，未检查边界与退化 | 解出所有候选点，比较目标值；检查约束端点、变量边界、$\nabla G=0$ 的特殊点 |
| Jensen 不等式方向写反 | 把上凸函数当成下凸函数 | 先算 $f''$ 判断凹凸；下凸用 $\le$，上凸用 $\ge$；不确定时代入两点数值检验 |

## 本章小结

本章把“一点处的导数”升级为“整个区间上的形状控制”，核心逻辑链如下：

- 费马引理 → 罗尔定理 → 拉格朗日中值定理 → 柯西中值定理构成一条递进链；拉格朗日的辅助函数 $h(x)=f(x)-\ell(x)$ 就是“把割线转平”后的新纵坐标。
- 洛必达法则是柯西中值定理的极限版本，使用前必须核对四项条件；导数比极限不存在只能说明这条工具失效，不能断言原极限不存在。
- 一阶导数控制单调性与极值，二阶导数控制凹凸性与拐点；闭区间最值要比较驻点、导数不存在的点与端点。
- Jensen 不等式把凸性转化为期望不等式，方向由凸性决定；它出现在方差非负、AM-GM 与 KL 散度非负等结论中。
- 最优化遵循“建模、求导、定号、比较边界、验证全局”的流程；无约束问题看一阶与二阶条件，约束问题可用消元或拉格朗日乘子，数值搜索可作为独立校验。

## 动手练习与思考题

**练习 1**：设 $f$ 在 $[a,b]$ 上连续，在 $(a,b)$ 内可导，且 $f(a)=f(b)=0$。证明：对任意实数 $\lambda$，方程 $f'(x)+\lambda f(x)=0$ 在 $(a,b)$ 内至少有一个实根。

<details>
<summary>参考答案与解题思路</summary>

直接对 $f$ 用罗尔定理只能得到 $f'(\xi)=0$，无法处理多出来的 $\lambda f(x)$。受乘积求导法则启发，构造：

$$
g(x)=e^{\lambda x}f(x)
$$

则 $g$ 在 $[a,b]$ 上连续、在 $(a,b)$ 内可导，且 $g(a)=e^{\lambda a}f(a)=0$、$g(b)=e^{\lambda b}f(b)=0$。由罗尔定理，存在 $\xi\in(a,b)$ 使 $g'(\xi)=0$。而：

$$
g'(x)=e^{\lambda x}\bigl[f'(x)+\lambda f(x)\bigr]
$$

因为 $e^{\lambda x}>0$，所以 $f'(\xi)+\lambda f(\xi)=0$。证毕。

</details>

**练习 2**：计算下列极限，并说明每一步使用了什么方法：

（1）$\lim_{x\to0}\dfrac{e^x-e^{-x}-2x}{x^3}$；

（2）$\lim_{x\to0}\left(\dfrac{1}{\sin^2x}-\dfrac{1}{x^2}\right)$。

<details>
<summary>参考答案与解题思路</summary>

（1）这是 $0/0$ 型。连续使用三次洛必达：

$$
\lim_{x\to0}\frac{e^x-e^{-x}-2x}{x^3}
=\lim_{x\to0}\frac{e^x+e^{-x}-2}{3x^2}
=\lim_{x\to0}\frac{e^x-e^{-x}}{6x}
=\lim_{x\to0}\frac{e^x+e^{-x}}{6}
=\frac13
$$

也可用泰勒展开验证：$e^x-e^{-x}-2x=2\left(\dfrac{x^3}{6}+O(x^5)\right)$，除以 $x^3$ 后极限为 $\dfrac13$。

（2）这是 $\infty-\infty$ 型，先通分：

$$
\frac{1}{\sin^2x}-\frac{1}{x^2}=\frac{x^2-\sin^2x}{x^2\sin^2x}
=\frac{(x-\sin x)(x+\sin x)}{x^2\sin^2x}
$$

当 $x\to0$ 时，$x-\sin x\sim\dfrac{x^3}{6}$，$x+\sin x\sim2x$，故分子 $\sim\dfrac{x^4}{3}$；分母 $x^2\sin^2x\sim x^4$。因此极限为 $\dfrac13$。

</details>

**练习 3**：求曲线 $y=x^2-2$ 上到原点距离最近的点，并说明点 $(0,-2)$ 为什么是“局部最远”而不是最近。

<details>
<summary>参考答案与解题思路</summary>

最小化距离平方 $f(x,y)=x^2+y^2$，约束为 $G(x,y)=y-x^2+2=0$。构造 $\mathcal{L}=x^2+y^2-\lambda(y-x^2+2)$，一阶条件为：

$$
2x+2\lambda x=0,\qquad 2y-\lambda=0,\qquad y-x^2+2=0
$$

由第一式得 $x=0$ 或 $\lambda=-1$。若 $x=0$，则 $y=-2$，距离平方为 $4$；若 $\lambda=-1$，则 $y=-\dfrac12$，代入约束得 $x^2=\dfrac32$，距离平方为 $\dfrac32+\dfrac14=\dfrac74$。比较得全局最小距离为 $\dfrac{\sqrt7}{2}$，在 $\left(\pm\sqrt{\dfrac32},-\dfrac12\right)$ 处取到；当 $x\to\pm\infty$ 时距离趋于无穷。

对点 $(0,-2)$，沿曲线令 $D(x)=x^2+(x^2-2)^2=x^4-3x^2+4$，则 $D'(x)=2x(2x^2-3)$。在 $x=0$ 左侧附近 $D'>0$、右侧附近 $D'<0$，故 $x=0$ 是局部极大点，距离平方 $4>\dfrac74$，是“局部最远”而非最近。

</details>

**练习 4（思考题）**：设 $f$ 在区间 $I$ 上二阶可导且 $f''(x)>0$ 对所有 $x\in I$ 成立。

（1）证明对任意 $x_1,x_2\in I$ 有 $f\left(\dfrac{x_1+x_2}{2}\right)\le\dfrac{f(x_1)+f(x_2)}{2}$；

（2）说明“存在一点 $x_0$ 使 $f''(x_0)>0$”为什么不能推出 $f$ 在 $I$ 上整体下凸，并给出一个反例。

<details>
<summary>参考答案与解题思路</summary>

（1）记 $m=\dfrac{x_1+x_2}{2}$，不妨设 $x_1<x_2$。由拉格朗日中值定理：

$$
f(m)-f(x_1)=f'(\xi_1)(m-x_1),\qquad f(x_2)-f(m)=f'(\xi_2)(x_2-m)
$$

其中 $x_1<\xi_1<m<\xi_2<x_2$。因为 $f''>0$，$f'$ 严格递增，故 $f'(\xi_1)<f'(\xi_2)$；又 $m-x_1=x_2-m>0$，所以：

$$
f(m)-f(x_1)<f(x_2)-f(m)
$$

整理得 $2f(m)<f(x_1)+f(x_2)$，即所证不等式。

（2）单点 $f''(x_0)>0$ 只说明 $f'$ 在该点附近递增，属于局部性质；整体下凸要求 $f''\ge0$ 在整个区间上成立。反例：$f(x)=x^4-2x^2$，则 $f''(x)=12x^2-4$。在 $x_0=1$ 处 $f''(1)=8>0$，但在 $x=0$ 处 $f''(0)=-4<0$，故 $f$ 并非整体下凸。取 $x_1=-1$、$x_2=1$：$f(0)=0$，而 $\dfrac{f(-1)+f(1)}{2}=-1$，$0\le-1$ 不成立，说明 Jensen 不等式需要整体凸性，不能只验证某一点。

</details>
