---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 6
series_title: 微积分
tags: [微积分, 数学基础, 机器学习]
title: 微积分 06 · 定积分、微积分基本定理与积分技巧
summary: 用黎曼和上下和夹逼建立可积性，完整证明变上限积分求导与牛顿-莱布尼茨公式，系统训练换元、分部、裂项技巧，并区分反常积分与辛普森数值积分。
---

## 本章目标与前置知识

微分回答“某一瞬间变化多快”，积分回答“把无数微小贡献累加起来总量是多少”。这两件事看似相反，却被微积分基本定理（Fundamental Theorem of Calculus，FTC）紧紧绑在一起：求导与积分互为逆运算。本章先从黎曼和的上下和夹逼出发，严格定义定积分；再证明变上限积分求导与牛顿-莱布尼茨公式；随后系统训练换元、分部、裂项三大积分技巧；最后处理反常积分与辛普森数值积分。

读完本章你应当能够：

- 用分割、样本点与极限定义定积分，解释上和与下和夹逼、可积性判据，并计算 $\int_0^1 x^2\,dx$。
- 完整证明 $\Phi(x)=\int_a^x f(t)\,dt$ 的求导公式与牛顿-莱布尼茨公式，理解微分与积分互逆。
- 熟练使用第一换元、第二换元、分部积分（含表格法）与有理分式裂项。
- 用 $p$-积分判据与比较判别法判断反常积分的收敛性。
- 推导并实现复合梯形与辛普森公式，用 Python 验证 $O(h^2)$ 与 $O(h^4)$ 误差阶。

前置知识为[微积分 04 · 微分中值定理、洛必达法则与最优化](calculus-04-mvt-lhopital.md)中的拉格朗日中值定理，以及[微积分 05 · 泰勒展开、余项推导与数值近似](calculus-05-taylor-error.md)中的泰勒公式与误差阶分析。连续性与闭区间最值定理来自第二章。

## 从面积到黎曼积分：分割、求和与夹逼

求曲线 $y=f(x)$ 在 $[a,b]$ 下方的面积，最朴素的办法是“分割—近似—求和—取极限”。把 $[a,b]$ 分成 $n$ 个小区间：

$$
a=x_0<x_1<\cdots<x_n=b,\qquad \Delta x_i=x_i-x_{i-1}
$$

在每个小区间上任取一点 $\xi_i\in[x_{i-1},x_i]$，用高为 $f(\xi_i)$、宽为 $\Delta x_i$ 的矩形近似该段面积，得到**黎曼和**：

$$
S_n=\sum_{i=1}^{n}f(\xi_i)\Delta x_i
$$

记最大区间长度 $\lambda=\max_i\Delta x_i$。若当 $\lambda\to0$ 时，无论怎样选取样本点 $\xi_i$，黎曼和都趋于同一个有限数 $I$，就称 $f$ 在 $[a,b]$ 上**黎曼可积**，并记：

$$
I=\int_a^b f(x)\,dx=\lim_{\lambda\to0}\sum_{i=1}^n f(\xi_i)\Delta x_i
$$

注意两点：积分变量 $x$ 是哑变量，$\int_a^b f(x)\,dx=\int_a^b f(t)\,dt$；定积分是一个数，而不定积分是一族函数，两者由下一节的 FTC 联系起来。

### 上和、下和与可积性判据

由于样本点可以任意选，直接用定义验证可积性并不方便。对每个小区间，令 $M_i=\sup_{[x_{i-1},x_i]}f$、$m_i=\inf_{[x_{i-1},x_i]}f$，定义**上和**与**下和**：

$$
S(P)=\sum_{i=1}^n M_i\Delta x_i,\qquad s(P)=\sum_{i=1}^n m_i\Delta x_i
$$

对任何黎曼和都有 $s(P)\le S_n\le S(P)$。当 $f$ 连续时，$M_i,m_i$ 都能取到；一般地，可积的充要条件是：

$$
\inf_P S(P)=\sup_P s(P)
$$

等价地，对任意 $\epsilon>0$，存在分割 $P$ 使 $S(P)-s(P)<\epsilon$。这个判据把“所有样本点的极限”压缩成“上下两条地毯的夹逼”，是黎曼可积理论的核心。

有了第二章的一致连续性，立刻能证明**闭区间上的连续函数必可积**：在 $[a,b]$ 上 $f$ 一致连续，故对给定 $\epsilon>0$，存在 $\delta>0$，使任意两点距离小于 $\delta$ 时函数值之差小于 $\dfrac{\epsilon}{b-a}$。取分割使 $\lambda<\delta$，则每个区间上 $M_i-m_i<\dfrac{\epsilon}{b-a}$，于是：

$$
S(P)-s(P)=\sum_{i=1}^n(M_i-m_i)\Delta x_i<\frac{\epsilon}{b-a}\sum_{i=1}^n\Delta x_i=\epsilon
$$

由可积性判据，$f$ 可积。有限个间断点的有界函数、单调函数也可积；但**狄利克雷函数** $D(x)$（有理数取 $1$、无理数取 $0$）不可积：它的每个小区间上确界为 $1$、下确界为 $0$，故任何分割都有 $S(P)=b-a$、$s(P)=0$，差始终为 $b-a$。

```svg
<!-- caption: 图 6-1：黎曼上下和夹逼：左图下和取左端点高度（n=8，S₋≈0.2734），右图上和取右端点高度（S₊≈0.3984），二者夹住 ∫₀¹x²dx=1/3；n 增大时差 S₊−S₋=1/n 趋于 0 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr61" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="28" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">黎曼上下和：8 个矩形从两侧夹住 y = x² 下的面积</text>
  <!-- Left panel: lower sum -->
  <rect x="16" y="44" width="374" height="292" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="66" font-size="12" font-weight="bold" fill="var(--svg-ink)">下和：取左端点（n = 8）</text>
  <text x="74" y="84" font-size="11" fill="var(--svg-muted)">y = x²</text>
  <!-- lower rectangles i=1..7 -->
  <rect x="100" y="286.875" width="36" height="3.125" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="136" y="277.5" width="36" height="12.5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="172" y="261.875" width="36" height="28.125" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="208" y="240" width="36" height="50" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="244" y="211.875" width="36" height="78.125" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="280" y="177.5" width="36" height="112.5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="316" y="136.875" width="36" height="153.125" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <!-- curve + axes for left -->
  <path d="M 64.0,290.0 L 71.2,289.9 L 78.4,289.5 L 85.6,288.9 L 92.8,288.0 L 100.0,286.9 L 107.2,285.5 L 114.4,283.9 L 121.6,282.0 L 128.8,279.9 L 136.0,277.5 L 143.2,274.9 L 150.4,272.0 L 157.6,268.9 L 164.8,265.5 L 172.0,261.9 L 179.2,258.0 L 186.4,253.9 L 193.6,249.5 L 200.8,244.9 L 208.0,240.0 L 215.2,234.9 L 222.4,229.5 L 229.6,223.9 L 236.8,218.0 L 244.0,211.9 L 251.2,205.5 L 258.4,198.9 L 265.6,192.0 L 272.8,184.9 L 280.0,177.5 L 287.2,169.9 L 294.4,162.0 L 301.6,153.9 L 308.8,145.5 L 316.0,136.9 L 323.2,128.0 L 330.4,118.9 L 337.6,109.5 L 344.8,99.9 L 352.0,90.0" fill="none" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <line x1="52" y1="290" x2="362" y2="290" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr61)"/>
  <line x1="64" y1="292" x2="64" y2="82" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr61)"/>
  <text x="56" y="94" font-size="10" fill="var(--svg-muted)" text-anchor="end">1</text>
  <text x="56" y="294" font-size="10" fill="var(--svg-muted)" text-anchor="end">0</text>
  <text x="64" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">0</text>
  <text x="352" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1</text>
  <text x="32" y="326" font-size="11" font-weight="bold" fill="var(--svg-green)">S₋(8) ≈ 0.2734</text>
  <!-- Right panel: upper sum -->
  <rect x="410" y="44" width="374" height="292" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="426" y="66" font-size="12" font-weight="bold" fill="var(--svg-ink)">上和：取右端点（n = 8）</text>
  <text x="468" y="84" font-size="11" fill="var(--svg-muted)">y = x²</text>
  <!-- upper rectangles i=0..7 -->
  <rect x="458" y="286.875" width="36" height="3.125" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="494" y="277.5" width="36" height="12.5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="530" y="261.875" width="36" height="28.125" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="566" y="240" width="36" height="50" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="602" y="211.875" width="36" height="78.125" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="638" y="177.5" width="36" height="112.5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="674" y="136.875" width="36" height="153.125" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="710" y="90" width="36" height="200" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <!-- curve (same shape shifted) + axes for right -->
  <path d="M 64.0,290.0 L 71.2,289.9 L 78.4,289.5 L 85.6,288.9 L 92.8,288.0 L 100.0,286.9 L 107.2,285.5 L 114.4,283.9 L 121.6,282.0 L 128.8,279.9 L 136.0,277.5 L 143.2,274.9 L 150.4,272.0 L 157.6,268.9 L 164.8,265.5 L 172.0,261.9 L 179.2,258.0 L 186.4,253.9 L 193.6,249.5 L 200.8,244.9 L 208.0,240.0 L 215.2,234.9 L 222.4,229.5 L 229.6,223.9 L 236.8,218.0 L 244.0,211.9 L 251.2,205.5 L 258.4,198.9 L 265.6,192.0 L 272.8,184.9 L 280.0,177.5 L 287.2,169.9 L 294.4,162.0 L 301.6,153.9 L 308.8,145.5 L 316.0,136.9 L 323.2,128.0 L 330.4,118.9 L 337.6,109.5 L 344.8,99.9 L 352.0,90.0" transform="translate(394,0)" fill="none" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <line x1="446" y1="290" x2="756" y2="290" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr61)"/>
  <line x1="458" y1="292" x2="458" y2="82" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr61)"/>
  <text x="450" y="94" font-size="10" fill="var(--svg-muted)" text-anchor="end">1</text>
  <text x="450" y="294" font-size="10" fill="var(--svg-muted)" text-anchor="end">0</text>
  <text x="458" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">0</text>
  <text x="746" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1</text>
  <text x="426" y="326" font-size="11" font-weight="bold" fill="var(--svg-rose)">S₊(8) ≈ 0.3984</text>
  <text x="400" y="353" font-size="11" fill="var(--svg-ink)" text-anchor="middle">S₋(n) ≤ ∫₀¹ x² dx ≤ S₊(n)，且 S₊(n) − S₋(n) = 1/n → 0</text>
</svg>
```

### 用上下和算出 $\int_0^1 x^2\,dx$

取 $n$ 等分，$\Delta x=\dfrac1n$，$x_i=\dfrac in$。由于 $x^2$ 在 $[0,1]$ 上递增，下和取左端点、上和取右端点：

$$
s_n=\frac1{n^3}\sum_{k=0}^{n-1}k^2,\qquad S_n=\frac1{n^3}\sum_{k=1}^{n}k^2
$$

利用平方和公式 $\sum_{k=1}^{n}k^2=\dfrac{n(n+1)(2n+1)}6$，得：

$$
S_n=\frac{(n+1)(2n+1)}{6n^2}\xrightarrow{n\to\infty}\frac13,\qquad
s_n=\frac{(n-1)n(2n-1)}{6n^2}\xrightarrow{n\to\infty}\frac13
$$

于是上下和之差 $S_n-s_n=\dfrac1n\to0$，夹逼给出 $\int_0^1 x^2\,dx=\dfrac13$。代入数字：$n=10$ 时 $s_{10}=0.285$、$S_{10}=0.385$；$n=100$ 时 $s_{100}=0.32835$、$S_{100}=0.33835$；$n=1000$ 时 $s_{1000}=0.3328335$、$S_{1000}=0.3338335$。每增大 $10$ 倍，误差缩小 $10$ 倍，与 $S_n-s_n=1/n$ 完全一致。

### 定积分的基本性质

设 $f,g$ 在 $[a,b]$ 上可积，则：

- **线性**：$\int_a^b(\alpha f+\beta g)\,dx=\alpha\int_a^b f\,dx+\beta\int_a^b g\,dx$。
- **区间可加**：$\int_a^b f\,dx=\int_a^c f\,dx+\int_c^b f\,dx$，并约定 $\int_a^a f=0$、$\int_a^b f=-\int_b^a f$。
- **保序**：若 $f\le g$，则 $\int_a^b f\,dx\le\int_a^b g\,dx$。
- **绝对可积**：$\left|\int_a^b f\,dx\right|\le\int_a^b|f|\,dx$。

**积分中值定理**：若 $f$ 在 $[a,b]$ 上连续，则存在 $\xi\in[a,b]$，使：

$$
\int_a^b f(x)\,dx=f(\xi)(b-a)
$$

证明：由最值定理，$m\le f(x)\le M$；积分保序给出 $m(b-a)\le\int_a^b f\le M(b-a)$，除以 $b-a$ 得 $\frac1{b-a}\int_a^b f\in[m,M]$，再由介值定理，该值等于某个 $f(\xi)$。这个定理在下一节证明变上限积分求导时是关键工具。

## 变上限积分与微积分基本定理

前面把积分定义成面积的极限，现在要问：积分与导数究竟如何联系？先固定下限 $a$，让上限 $x$ 变化，定义**变上限积分函数**：

$$
\Phi(x)=\int_a^x f(t)\,dt,\qquad x\in[a,b]
$$

若 $f$ 连续，$\Phi$ 刻画了从 $a$ 到 $x$ 的累计面积。它随 $x$ 增大的速度，直觉上正比于当前高度 $f(x)$——这正是 FTC 的第一部分。

### 变上限积分求导的证明

**定理**：若 $f$ 在 $[a,b]$ 上连续，则 $\Phi$ 在 $[a,b]$ 上可导，且：

$$
\Phi'(x)=f(x),\qquad x\in(a,b)
$$

端点处为单侧导数。**证明**：取 $x\in(a,b)$ 与 $h\ne0$，由区间可加性：

$$
\Phi(x+h)-\Phi(x)=\int_x^{x+h}f(t)\,dt
$$

当 $h>0$ 时，$f$ 在 $[x,x+h]$ 上连续，由积分中值定理存在 $\xi_h\in[x,x+h]$，使：

$$
\Phi(x+h)-\Phi(x)=f(\xi_h)h
$$

于是 $\dfrac{\Phi(x+h)-\Phi(x)}h=f(\xi_h)$。当 $h\to0^+$ 时，$\xi_h\to x$；由 $f$ 连续，$f(\xi_h)\to f(x)$。$h<0$ 时在 $[x+h,x]$ 上用同样的中值定理，$\xi_h\in[x+h,x]$，同样有 $\xi_h\to x$，得到左导数也等于 $f(x)$。因此 $\Phi'(x)=f(x)$。

这个定理有一条重要推论：**每个连续函数都有原函数**，且 $\Phi(x)=\int_a^x f(t)\,dt$ 就是一个。这回答了一个长期悬而未决的问题：为什么在初等函数里求原函数这么难？因为“存在”与“能用初等函数表示”是两回事：$e^{-x^2}$、$\dfrac{\sin x}{x}$ 的原函数都存在，却无法用有限个初等函数组合表示。

### 牛顿-莱布尼茨公式的完整证明

**定理（微积分基本定理，第二部分）**：设 $f$ 在 $[a,b]$ 上连续，$F$ 是 $f$ 的一个原函数（即 $F'(x)=f(x)$），则：

$$
\int_a^b f(x)\,dx=F(b)-F(a)
$$

**证明一（分割加中值定理）**：任取分割 $P$，在每个小区间 $[x_{i-1},x_i]$ 上对 $F$ 用拉格朗日中值定理，存在 $\xi_i\in(x_{i-1},x_i)$ 使：

$$
F(x_i)-F(x_{i-1})=F'(\xi_i)\Delta x_i=f(\xi_i)\Delta x_i
$$

对 $i$ 求和，左端望远镜消去：

$$
F(b)-F(a)=\sum_{i=1}^n f(\xi_i)\Delta x_i
$$

右端是 $f$ 的一个黎曼和。令 $\lambda\to0$，由于 $f$ 连续可积，黎曼和趋于 $\int_a^b f$，故 $F(b)-F(a)=\int_a^b f$。

**证明二（原函数差为常数）**：令 $G(x)=\Phi(x)-F(x)$，由变上限求导公式 $G'(x)=f(x)-f(x)=0$。由拉格朗日中值定理的推论，$G$ 在 $[a,b]$ 上为常数。又 $\Phi(a)=0$，故 $G(x)=\Phi(x)-F(x)=-F(a)$，即 $\Phi(x)=F(x)-F(a)$。取 $x=b$ 即得结论。

两种证明各有启发：第一种直接说明“积分是黎曼和的极限、原函数差是带中值点的黎曼和”；第二种说明“面积函数与原函数只差一个常数”。它们都围绕同一个核心：**求导与积分互逆**。

```svg
<!-- caption: 图 6-2：变上限积分 Φ(x)=∫ₐˣf(t)dt 的求导：增量 Φ(x+h)−Φ(x) 是窄条面积，由积分中值定理约等于 f(x)h，除以 h 后取极限得 Φ'(x)=f(x) -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr62" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <!-- Left panel: area function -->
  <rect x="16" y="46" width="464" height="292" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">面积函数 Φ(x) 与增量条带</text>
  <!-- area a..x -->
  <path d="M 124.0,193.7 L 128.5,191.9 L 133.0,190.1 L 137.5,188.3 L 142.0,186.6 L 146.5,184.9 L 151.0,183.3 L 155.5,181.7 L 160.0,180.2 L 164.5,178.7 L 169.0,177.3 L 173.5,176.0 L 178.0,174.7 L 182.5,173.5 L 187.0,172.4 L 191.5,171.3 L 196.0,170.3 L 200.5,169.3 L 205.0,168.5 L 209.5,167.7 L 214.0,166.9 L 218.5,166.3 L 223.0,165.7 L 227.5,165.2 L 232.0,164.8 L 236.5,164.4 L 241.0,164.1 L 245.5,163.9 L 250.0,163.7 L 254.5,163.7 L 259.0,163.7 L 263.5,163.7 L 268.0,163.9 L 272.5,164.1 L 277.0,164.3 L 281.5,164.6 L 286.0,165.0 L 290.5,165.5 L 295.0,166.0 L 299.5,166.6 L 304.0,167.2 L 304.0,290.0 L 124.0,290.0 Z" fill="var(--svg-accent-soft)" opacity="0.8"/>
  <!-- strip x..x+h -->
  <path d="M 304.0,167.2 L 307.4,167.7 L 310.8,168.2 L 314.1,168.8 L 317.5,169.3 L 320.9,169.9 L 324.2,170.6 L 327.6,171.2 L 331.0,171.9 L 334.4,172.6 L 337.7,173.3 L 341.1,174.1 L 344.5,174.8 L 344.5,290.0 L 304.0,290.0 Z" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <!-- curve f -->
  <path d="M 70.0,218.0 L 74.5,215.9 L 79.0,213.8 L 83.5,211.7 L 88.0,209.6 L 92.5,207.6 L 97.0,205.5 L 101.5,203.5 L 106.0,201.5 L 110.5,199.5 L 115.0,197.5 L 119.5,195.6 L 124.0,193.7 L 128.5,191.9 L 133.0,190.1 L 137.5,188.3 L 142.0,186.6 L 146.5,184.9 L 151.0,183.3 L 155.5,181.7 L 160.0,180.2 L 164.5,178.7 L 169.0,177.3 L 173.5,176.0 L 178.0,174.7 L 182.5,173.5 L 187.0,172.4 L 191.5,171.3 L 196.0,170.3 L 200.5,169.3 L 205.0,168.5 L 209.5,167.7 L 214.0,166.9 L 218.5,166.3 L 223.0,165.7 L 227.5,165.2 L 232.0,164.8 L 236.5,164.4 L 241.0,164.1 L 245.5,163.9 L 250.0,163.7 L 254.5,163.7 L 259.0,163.7 L 263.5,163.7 L 268.0,163.9 L 272.5,164.1 L 277.0,164.3 L 281.5,164.6 L 286.0,165.0 L 290.5,165.5 L 295.0,166.0 L 299.5,166.6 L 304.0,167.2 L 308.5,167.8 L 313.0,168.6 L 317.5,169.3 L 322.0,170.2 L 326.5,171.0 L 331.0,171.9 L 335.5,172.8 L 340.0,173.8 L 344.5,174.8 L 349.0,175.8 L 353.5,176.9 L 358.0,178.0 L 362.5,179.1 L 367.0,180.2 L 371.5,181.3 L 376.0,182.4 L 380.5,183.6 L 385.0,184.7 L 389.5,185.8 L 394.0,187.0 L 398.5,188.1 L 403.0,189.2 L 407.5,190.3 L 412.0,191.4 L 416.5,192.5 L 421.0,193.5 L 425.5,194.5 L 430.0,195.5" fill="none" stroke="var(--svg-accent)" stroke-width="2.4"/>
  <!-- axes -->
  <line x1="55" y1="290" x2="445" y2="290" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr62)"/>
  <line x1="70" y1="290" x2="70" y2="86" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr62)"/>
  <text x="448" y="294" font-size="11" fill="var(--svg-ink)">t</text>
  <text x="62" y="84" font-size="11" fill="var(--svg-ink)" text-anchor="end">y</text>
  <!-- dashed verticals -->
  <line x1="124" y1="193.7" x2="124" y2="290" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="4,3"/>
  <line x1="304" y1="167.2" x2="304" y2="290" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="4,3"/>
  <line x1="344.5" y1="174.8" x2="344.5" y2="290" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="4,3"/>
  <text x="124" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">a</text>
  <text x="304" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">x</text>
  <text x="348" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="start">x+h</text>
  <text x="212" y="252" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">Φ(x)</text>
  <text x="352" y="206" font-size="10" fill="var(--svg-amber)">增量 ≈ f(x)h</text>
  <text x="356" y="136" font-size="11" fill="var(--svg-accent)">f(t)</text>
  <!-- Right panel: proof steps -->
  <rect x="496" y="46" width="288" height="292" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="512" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">为什么 Φ'(x) = f(x)？</text>
  <rect x="508" y="82" width="264" height="44" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="520" y="100" font-size="11" font-weight="bold" fill="var(--svg-accent)">① 取增量</text>
  <text x="520" y="116" font-size="10" fill="var(--svg-ink)">Φ(x+h) − Φ(x) = 窄条面积</text>
  <rect x="508" y="134" width="264" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="520" y="152" font-size="11" font-weight="bold" fill="var(--svg-teal)">② 积分中值定理</text>
  <text x="520" y="168" font-size="10" fill="var(--svg-ink)">窄条面积 = f(ξ)·h，ξ ∈ [x, x+h]</text>
  <rect x="508" y="186" width="264" height="44" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="520" y="204" font-size="11" font-weight="bold" fill="var(--svg-green)">③ 令 h → 0</text>
  <text x="520" y="220" font-size="10" fill="var(--svg-ink)">ξ → x，f 连续 ⇒ f(ξ) → f(x)</text>
  <rect x="508" y="238" width="264" height="44" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="520" y="256" font-size="11" font-weight="bold" fill="var(--svg-amber)">④ 取极限</text>
  <text x="520" y="272" font-size="10" fill="var(--svg-ink)">[Φ(x+h) − Φ(x)] / h → f(x)</text>
  <text x="508" y="304" font-size="11" font-weight="bold" fill="var(--svg-accent)">所以 Φ'(x) = f(x)</text>
  <text x="508" y="324" font-size="10" fill="var(--svg-ink)">每个连续函数都有原函数</text>
</svg>
```

### 手算算例与变限积分求导

有了 FTC，定积分计算立刻变得机械：找到原函数，代入上下限相减。例如：

$$
\int_0^1 x^2\,dx=\left[\frac{x^3}{3}\right]_0^1=\frac13,\qquad
\int_1^e \frac{dx}{x}=[\ln x]_1^e=1
$$

$$
\int_0^{\pi/2}\sin x\,dx=[-\cos x]_0^{\pi/2}=1,\qquad
\int_0^1\frac{dx}{1+x^2}=[\arctan x]_0^1=\frac\pi4
$$

再如 $\int_{-1}^1 x^3\,dx=0$（奇函数在对称区间上积分为零），以及带绝对值的：

$$
\int_0^2|x-1|\,dx=\int_0^1(1-x)\,dx+\int_1^2(x-1)\,dx=\frac12+\frac12=1
$$

若上限也是函数，则需要链式法则。设 $u(x),v(x)$ 可导，$f$ 连续，则：

$$
\frac{d}{dx}\int_{u(x)}^{v(x)}f(t)\,dt=f\bigl(v(x)\bigr)v'(x)-f\bigl(u(x)\bigr)u'(x)
$$

例如：

$$
\frac{d}{dx}\int_0^{x^2}\sin t\,dt=2x\sin(x^2)
$$

$$
\frac{d}{dx}\int_x^{x^2}e^{-t^2}\,dt=2x\,e^{-x^4}-e^{-x^2}
$$

这里第一项来自上限 $x^2$ 的导数 $2x$，第二项来自下限 $x$ 的导数 $1$，注意下限项带负号。读者常犯的错误是只对上限求导而漏掉下限项，或者忘记链式因子。

## 换元、分部与裂项：积分技巧的系统训练

与求导有完整算法不同，求原函数更像一门“识别结构”的手艺。本节把最常用的三大技巧整理成可操作的流程。所有不定积分结果都默认加任意常数 $C$。

### 第一换元法（凑微分）

若 $u=g(x)$ 可导，则 $du=g'(x)\,dx$，于是：

$$
\int f\bigl(g(x)\bigr)g'(x)\,dx=\int f(u)\,du
$$

使用要点是“看到 $g'(x)$ 就凑出 $du$”。例如：

- $\int 2x\cos(x^2)\,dx=\int\cos u\,du=\sin(x^2)+C$。
- $\int\dfrac{x}{1+x^2}\,dx=\dfrac12\int\dfrac{d(1+x^2)}{1+x^2}=\dfrac12\ln(1+x^2)+C$。
- $\int\tan x\,dx=\int\dfrac{\sin x}{\cos x}\,dx=-\ln|\cos x|+C$。
- $\int\sin^3x\cos x\,dx=\dfrac14\sin^4x+C$。

定积分做第一换元时，若把 $u$ 换回 $x$ 再代上下限也可以；更省事的做法是**同时换限**：

$$
\int_0^1 x\sqrt{1+x^2}\,dx
=\frac12\int_1^2\sqrt u\,du
=\frac13\left[u^{3/2}\right]_1^2
=\frac{2\sqrt2-1}{3}
$$

### 第二换元法（令 $x=\varphi(t)$）

当被积函数含有根式时，主动令 $x=\varphi(t)$，把根式消掉。设 $\varphi$ 严格单调、可导且 $\varphi'(t)\ne0$，则：

$$
\int f(x)\,dx=\int f\bigl(\varphi(t)\bigr)\varphi'(t)\,dt
$$

常见代换如下：

| 根式形态 | 代换 | 化简依据 |
| :--- | :--- | :--- |
| $\sqrt{a^2-x^2}$ | $x=a\sin t$ | $1-\sin^2t=\cos^2t$ |
| $\sqrt{a^2+x^2}$ | $x=a\tan t$ | $1+\tan^2t=\sec^2t$ |
| $\sqrt{x^2-a^2}$ | $x=a\sec t$ | $\sec^2t-1=\tan^2t$ |

例如求单位圆面积的四分之一：

$$
\int_0^1\sqrt{1-x^2}\,dx
=\int_0^{\pi/2}\cos^2t\,dt
=\frac{\pi}{4}
$$

其中令 $x=\sin t$，$t\in[0,\pi/2]$，$dx=\cos t\,dt$，$\sqrt{1-x^2}=\cos t$。再看一个“先去掉根号再拆分”的例子：

$$
\int\frac{dx}{1+\sqrt x}
\overset{t=\sqrt x}{=}\int\frac{2t}{1+t}\,dt
=2\int\left(1-\frac1{1+t}\right)dt
=2\sqrt x-2\ln(1+\sqrt x)+C
$$

这里 $x=t^2$、$dx=2t\,dt$，把无理函数化成了有理函数。

### 分部积分法与表格法

由乘积求导 $(uv)'=u'v+uv'$ 两边积分，得分部积分公式：

$$
\int u\,dv=uv-\int v\,du
$$

选择 $u$ 的常用口诀是“反、对、幂、指、三”，即反三角函数、对数函数、幂函数、指数函数、三角函数优先顺序：排在前面的取作 $u$，剩下的与 $dx$ 一起凑成 $dv$。例如：

$$
\int x e^x\,dx=xe^x-\int e^x\,dx=(x-1)e^x+C
$$

$$
\int\ln x\,dx=x\ln x-\int x\cdot\frac1x\,dx=x\ln x-x+C
$$

遇到“指数 × 三角”会出现循环，移项解方程即可：

$$
I=\int e^x\sin x\,dx=e^x\sin x-\int e^x\cos x\,dx
=e^x\sin x-e^x\cos x-I
$$

故 $I=\dfrac12e^x(\sin x-\cos x)+C$。

当被积函数是“多项式 × 指数/三角”时，可用**表格法**：一列反复求导，另一列反复积分，符号正负交替，沿对角线相乘再相加。以 $\int x^2e^x\,dx$ 为例：

| 符号 | 求导列（取 $u=x^2$） | 积分列（取 $dv=e^x\,dx$） |
| :---: | :--- | :--- |
| $+$ | $x^2$ | $e^x$ |
| $-$ | $2x$ | $e^x$ |
| $+$ | $2$ | $e^x$ |
| $-$ | $0$ | $e^x$ |

沿对角线相乘相加：

$$
\int x^2e^x\,dx=(x^2-2x+2)e^x+C
$$

验证求导：$(x^2-2x+2)'e^x+(x^2-2x+2)e^x=(2x-2+x^2-2x+2)e^x=x^2e^x$。因此定积分：

$$
\int_0^1 x^2e^x\,dx=\left[(x^2-2x+2)e^x\right]_0^1=e-2
$$

### 有理分式的裂项

有理函数积分的一般流程是：先做多项式除法（若分子次数不低于分母），再把分母因式分解，按因式类型拆成部分分式。四类基本项对应如下：

| 分母因式 | 拆法 | 积分结果 |
| :--- | :--- | :--- |
| 一次因式 $(x-a)$ | $\dfrac{A}{x-a}$ | $A\ln\lvert x-a\rvert$ |
| 重一次因式 $(x-a)^k$ | $\dfrac{A_1}{x-a}+\cdots+\dfrac{A_k}{(x-a)^k}$ | 幂函数与对数 |
| 不可约二次因式 $x^2+px+q$ | $\dfrac{Ax+B}{x^2+px+q}$ | 配方后对数或 $\arctan$ |
| 重不可约二次因式 | 逐次降幂与配方 | 同上，计算较繁 |

**算例 1（互异一次因式）**：

$$
\int\frac{x+3}{(x+1)(x+2)}\,dx
$$

设 $\dfrac{x+3}{(x+1)(x+2)}=\dfrac{A}{x+1}+\dfrac{B}{x+2}$。两边乘以 $(x+1)(x+2)$ 得 $x+3=A(x+2)+B(x+1)$。令 $x=-1$ 得 $A=2$；令 $x=-2$ 得 $B=-1$。故：

$$
\int\left(\frac{2}{x+1}-\frac{1}{x+2}\right)dx
=2\ln|x+1|-\ln|x+2|+C
$$

**算例 2（重根）**：

$$
\int\frac{x+1}{x^2(x-1)}\,dx
$$

设 $\dfrac{x+1}{x^2(x-1)}=\dfrac{A}{x}+\dfrac{B}{x^2}+\dfrac{C}{x-1}$。去分母得 $x+1=Ax(x-1)+B(x-1)+Cx^2$。令 $x=0$ 得 $B=-1$；令 $x=1$ 得 $C=2$；比较 $x^2$ 系数得 $A=-C=-2$。于是：

$$
\int\left(-\frac{2}{x}-\frac{1}{x^2}+\frac{2}{x-1}\right)dx
=-2\ln|x|+\frac1x+2\ln|x-1|+C
$$

**算例 3（不可约二次因式）**：

$$
\int\frac{2x+3}{x^2+2x+5}\,dx
=\int\frac{2(x+1)+1}{(x+1)^2+4}\,dx
=\ln(x^2+2x+5)+\frac12\arctan\frac{x+1}{2}+C
$$

这里把分子拆成“分母导数 $2(x+1)$ 加常数 $1$”，前者凑成对数，后者配方成 $\arctan$。

## 反常积分：无穷区间与无界被积函数

定积分要求积分区间有限、被积函数有界。若区间延伸到无穷，或被积函数在端点附近无界，就要用极限来定义**反常积分**（improper integral）。它的收敛性完全取决于相应极限是否存在。

### 两类反常积分的定义

**无穷区间**：若 $f$ 在 $[a,+\infty)$ 上可积，定义：

$$
\int_a^{+\infty}f(x)\,dx=\lim_{R\to+\infty}\int_a^R f(x)\,dx
$$

若极限存在且有限，称积分收敛；否则发散。对 $(-\infty,b]$ 类似；对 $(-\infty,+\infty)$，必须拆成 $\int_{-\infty}^c+\int_c^{+\infty}$，**两部分都收敛**才算收敛。

**无界被积函数**：若 $f$ 在 $(a,b]$ 上可积而在 $a$ 附近无界，定义：

$$
\int_a^b f(x)\,dx=\lim_{\epsilon\to0^+}\int_{a+\epsilon}^b f(x)\,dx
$$

若奇点位于内部 $c$，必须在 $c$ 处拆开，两侧分别取极限。以 $\int_{-1}^1\dfrac{dx}{x}$ 为例，左右两侧各自发散，因此该反常积分**发散**；虽然按对称方式取极限可得到主值 $0$，但主值不是反常积分的值，两者不能混为一谈。

**基本算例**：

$$
\int_1^{+\infty}\frac{dx}{x^2}=\lim_{R\to\infty}\left[-\frac1x\right]_1^R=1
$$

$$
\int_1^{+\infty}\frac{dx}{x}=\lim_{R\to\infty}\ln R=+\infty
$$

$$
\int_0^1\frac{dx}{\sqrt x}=\lim_{\epsilon\to0^+}\left[2\sqrt x\right]_\epsilon^1=2
$$

$$
\int_0^1\frac{dx}{x}=\lim_{\epsilon\to0^+}(-\ln\epsilon)=+\infty
$$

### $p$-积分判别与比较判别

把上面的计算推广，得到最重要的基准：

| 积分 | 收敛条件 | 发散条件 | 收敛值 |
| :--- | :--- | :--- | :--- |
| $\int_1^{+\infty}\dfrac{dx}{x^p}$ | $p>1$ | $p\le1$ | $\dfrac{1}{p-1}$ |
| $\int_0^1\dfrac{dx}{x^p}$ | $p<1$ | $p\ge1$ | $\dfrac{1}{1-p}$ |

记忆要点：**无穷远端要 $p>1$，零点附近要 $p<1$**；两处方向相反，因为 $x\to\infty$ 时 $x^p$ 越大衰减越快，而 $x\to0$ 时 $x^p$ 越大爆炸越猛。以 $\int_1^\infty x^{-p}\,dx$ 为例，$p\ne1$ 时原函数为 $\frac{x^{1-p}}{1-p}$，只有当 $1-p<0$ 即 $p>1$ 时极限有限；$p=1$ 时对数发散。$\int_0^1$ 的情形同理。

**比较判别法**：设 $0\le f(x)\le g(x)$。若 $\int g$ 收敛，则 $\int f$ 收敛；若 $\int f$ 发散，则 $\int g$ 发散。**极限比较判别法**：若 $\lim\dfrac{f(x)}{g(x)}=c\in(0,+\infty)$，则二者同敛散；若极限为 $0$ 且 $\int g$ 收敛，则 $\int f$ 收敛；若极限为 $+\infty$ 且 $\int g$ 发散，则 $\int f$ 发散。

**算例 1**：判断 $\int_1^{+\infty}\dfrac{1+\sin x}{x^2}\,dx$。因为 $0\le1+\sin x\le2$，故：

$$
0\le\frac{1+\sin x}{x^2}\le\frac{2}{x^2}
$$

而 $\int_1^\infty\dfrac{2}{x^2}\,dx=2$ 收敛，故原积分收敛。这里被积函数恒非负，可以直接用比较判别法。

**算例 2**：计算 $\int_1^{+\infty}\dfrac{\ln x}{x^2}\,dx$。分部积分，取 $u=\ln x$、$dv=x^{-2}dx$：

$$
\int_1^R\frac{\ln x}{x^2}\,dx
=\left[-\frac{\ln x}{x}\right]_1^R+\int_1^R\frac{dx}{x^2}
=-\frac{\ln R}{R}+1-\frac1R\xrightarrow{R\to\infty}1
$$

故积分收敛且值为 $1$。也可比较：当 $x$ 足够大时 $\ln x\le\sqrt x$，故 $\dfrac{\ln x}{x^2}\le x^{-3/2}$，而 $p=3/2>1$，收敛。

**算例 3**：判断 $\int_2^{+\infty}\dfrac{dx}{x\ln x}$。令 $u=\ln x$，$du=dx/x$：

$$
\int_2^R\frac{dx}{x\ln x}=\int_{\ln2}^{\ln R}\frac{du}{u}=\ln\ln R-\ln\ln2\xrightarrow{R\to\infty}+\infty
$$

故发散。注意 $\dfrac{1}{x\ln x}<\dfrac1x$，似乎衰减更快，但 $\int_2^\infty\dfrac{dx}{x}$ 本身已经发散；比较判别法只能由“大者发散”推出“小者发散”，无法靠它判断更小的函数，必须用换元直接算出对数对数增长，才看得清楚。

**算例 4**：计算 $\int_0^1\ln x\,dx$。这是无界被积函数（$x\to0^+$ 时 $\ln x\to-\infty$）：

$$
\int_\epsilon^1\ln x\,dx=[x\ln x-x]_\epsilon^1=-1-\epsilon\ln\epsilon+\epsilon\xrightarrow{\epsilon\to0^+}-1
$$

因为 $\epsilon\ln\epsilon\to0$，故反常积分收敛，值为 $-1$。

**关于条件收敛**：若 $\int|f|$ 收敛，则 $\int f$ 收敛（绝对收敛）；反过来不成立。经典例子是 $\int_1^{+\infty}\dfrac{\sin x}{x}\,dx$：分部积分可把振荡部分化为绝对收敛的余项，故它收敛；但 $\int_1^\infty\dfrac{|\sin x|}{x}\,dx$ 与调和级数同阶发散，所以它只是条件收敛。工程计算中若只追求数值，需注意条件收敛级数的截断误差可能很慢。

## 辛普森数值积分与误差阶验证

并非所有原函数都能写成初等函数，例如 $\int_0^1 e^{-x^2}\,dx$ 与 $\int_0^1\dfrac{\sin x}{x}\,dx$。这时只能数值积分。最基础的两个方法是复合梯形公式与复合辛普森公式，它们的误差阶相差两个数量级，恰好对应泰勒展开的阶数。

### 复合梯形公式与复合辛普森公式

把 $[a,b]$ 等分为 $n$ 段，步长 $h=\dfrac{b-a}{n}$，节点 $x_i=a+ih$，记 $f_i=f(x_i)$。用相邻节点连线近似曲线，得到**复合梯形公式**：

$$
T_n=\frac h2\left[f_0+2\sum_{i=1}^{n-1}f_i+f_n\right]
$$

把每两个相邻小区间合为一组，用二次插值多项式近似，便得到**复合辛普森公式**（要求 $n$ 为偶数）：

$$
S_n=\frac h3\left[f_0+4f_1+2f_2+4f_3+\cdots+2f_{n-2}+4f_{n-1}+f_n\right]
$$

也可写成更紧凑的求和形式：

$$
S_n=\frac h3\left[f_0+f_n+4\sum_{i=1}^{n/2}f_{2i-1}+2\sum_{i=1}^{n/2-1}f_{2i}\right]
$$

梯形公式的误差公式为 $I-T_n=-\dfrac{(b-a)h^2}{12}f''(\xi)$，故 $O(h^2)$；辛普森公式的误差公式为：

$$
I-S_n=-\frac{(b-a)h^4}{180}f^{(4)}(\xi),\qquad \xi\in(a,b)
$$

故 $O(h^4)$，前提是 $f$ 在 $[a,b]$ 上四阶连续可导。辛普森公式的一个漂亮性质是：它对所有三次以下多项式都精确（因为误差项含 $f^{(4)}$）。此外，把节点加密一倍可得：

$$
S_n=\frac{4T_n-T_{n/2}}{3}
$$

因为梯形误差展开中 $h^2$ 项恰被这个组合消去，所以阶数从 $O(h^2)$ 提升到 $O(h^4)$。这就是**理查森外推**（Richardson extrapolation）的雏形：用两个不同步长的近似组合，消掉误差展开中的低阶项。

**手算算例**：$\int_0^1\dfrac{4}{1+x^2}\,dx=\pi$。取 $n=2$、$h=0.5$，节点函数值为 $f_0=4$、$f_1=3.2$、$f_2=2$。辛普森公式给出：

$$
S_2=\frac{0.5}{3}\bigl[4+4\times3.2+2\bigr]=\frac{18.8}{6}=3.133333
$$

与 $\pi=3.141593$ 相差 $8.259\times10^{-3}$；同样节点的梯形值为 $T_2=\frac{0.5}{2}[4+2\times3.2+2]=3.1$，误差 $4.159\times10^{-2}$，明显更大。

### Python 误差阶验证与非光滑退化

下面的脚本实现复合梯形与复合辛普森公式，并在一串不断加密的网格上比较误差。

```python
import math

def composite_trapezoid(f, a, b, n):
    h = (b - a) / n
    s = 0.5 * (f(a) + f(b))
    s += sum(f(a + k * h) for k in range(1, n))
    return h * s

def composite_simpson(f, a, b, n):
    h = (b - a) / n
    s = f(a) + f(b)
    s += 4.0 * sum(f(a + (2 * k - 1) * h) for k in range(1, n // 2 + 1))
    s += 2.0 * sum(f(a + 2 * k * h) for k in range(1, n // 2))
    return h * s / 3.0

f = lambda x: 4.0 / (1.0 + x * x)
exact = math.pi
print(f"exact = {exact:.12f}")
for n in [2, 4, 8, 16, 32, 64]:
    t = composite_trapezoid(f, 0.0, 1.0, n)
    s = composite_simpson(f, 0.0, 1.0, n)
    print(f"n={n:<3d} T_err={abs(t - exact):.3e}  S_err={abs(s - exact):.3e}")

print("\nsqrt(x) with Simpson, exact = 2/3")
g = math.sqrt
for n in [8, 16, 32, 64]:
    s = composite_simpson(g, 0.0, 1.0, n)
    print(f"n={n:<3d} S_err={abs(s - 2.0 / 3.0):.3e}")
```

运行输出：

```text
exact = 3.141592653590
n=2   T_err=4.159e-02  S_err=8.259e-03
n=4   T_err=1.042e-02  S_err=2.403e-05
n=8   T_err=2.604e-03  S_err=1.511e-07
n=16  T_err=6.510e-04  S_err=2.365e-09
n=32  T_err=1.628e-04  S_err=3.696e-11
n=64  T_err=4.069e-05  S_err=5.773e-13

sqrt(x) with Simpson, exact = 2/3
n=8   S_err=3.587e-03
n=16  S_err=1.268e-03
n=32  S_err=4.485e-04
n=64  S_err=1.586e-04
```

看梯形误差：$n$ 每翻倍，误差约缩小 $4$ 倍（$O(h^2)$）；辛普森误差在 $n\ge8$ 后每翻倍缩小约 $64$ 倍（$O(h^4)$）。$n=2$ 到 $n=4$ 的比值偏大（约 $344$），是因为此时尚未进入渐近区，$f^{(4)}(\xi)$ 随区间剧烈变化；$n\ge8$ 后比值稳定在 $64$ 附近。到 $n=64$ 时辛普森误差已降到 $5.77\times10^{-13}$，接近双精度舍入误差下限，再加密也不会继续按 $h^4$ 缩小。

更值得注意的是 $\sqrt x$ 的实验：误差比值约为 $2.828=2^{3/2}$，即误差按 $O(h^{3/2})$ 衰减，而不是 $O(h^4)$！原因在于 $\sqrt x$ 在 $x=0$ 处二阶导数已经无界，更谈不上四阶导数连续，辛普森误差公式的前提被破坏。**误差阶是“光滑函数 + 小步长”的渐近结论，不是对任意连续函数都成立。** 这也提醒我们：用高阶方法前，先检查被积函数在区间上是否足够光滑；若端点有奇性，可以先做变量代换去奇点，或改用自适应细分。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 把 $\int_{-1}^1\frac{dx}{x}$ 按奇函数直接算成 $0$ | 奇函数对称性只对**收敛**的反常积分成立，两侧各自发散 | 在 $0$ 处拆开分别取极限；对称主值 $0$ 不是反常积分值 |
| 换元后结果差一个符号或少一个因子 | 忘记换上下限，或漏乘 $\varphi'(t)$ | 定积分换元同时换限；第二换元要求 $\varphi$ 严格单调可导，必要时分区间 |
| 分部积分越积越复杂，或循环后忘记回代 | $u$、$dv$ 选反；循环情形没有移项解方程 | 按“反对幂指三”选 $u$；循环时把积分移项；多项式乘指数/三角优先用表格法 |
| 有理分式裂项系数算错 | 未先做多项式除法；重根少设项；不可约二次因式未配方 | 先除后拆；按重数设全部分式；二次因式配方成 $(x+p)^2+q^2$ |
| 对 $\int_0^\infty\frac{dx}{x^p}$ 直接套 $p>1$ | 无穷远端与零点是两种相反条件，且区间需拆开 | 拆成 $\int_0^1+\int_1^\infty$；$\infty$ 端要 $p>1$，$0$ 端要 $p<1$；比较判别要求被积函数非负 |
| 辛普森公式取奇数 $n$，或在 $\sqrt x$ 上仍期待 $O(h^4)$ | 公式要求偶数等分；误差公式要求四阶导数连续 | 保证 $n$ 偶数；先检查光滑性；必要时换元去奇点或自适应细分 |
| 变上限积分求导漏掉下限项或链式因子 | 只对上限套公式，或把被积函数中的 $x$ 当常数 | 用 $\frac{d}{dx}\int_{u}^{v}f=f(v)v'-f(u)u'$；被积函数含参变量时需更高阶的 Leibniz 规则 |

## 本章小结

- 定积分是黎曼和的极限；连续函数必可积，可积性的核心是上下和之差可以任意小，$\int_0^1x^2dx=1/3$ 由平方和公式与夹逼直接得到。
- 变上限积分 $\Phi(x)=\int_a^x f(t)dt$ 的导数就是 $f(x)$，因此每个连续函数都有原函数；牛顿-莱布尼茨公式 $\int_a^b f=F(b)-F(a)$ 把积分计算化为原函数求值。
- 第一换元靠凑微分，第二换元靠消根式，分部积分来自乘积求导，表格法加速“多项式 × 指数/三角”，有理分式则先除后拆、按因式类型裂项。
- 反常积分用极限定义；$p$-积分判别给出 $\int_1^\infty$ 需 $p>1$、$\int_0^1$ 需 $p<1$；比较判别法要求非负，条件收敛需另作处理。
- 复合梯形误差 $O(h^2)$，复合辛普森误差 $O(h^4)$（需 $n$ 偶、$f$ 四阶光滑）；$h$ 过小会触及浮点舍入下限，非光滑被积函数会使误差阶退化。

## 动手练习与思考题

**练习 1**：计算下列各题：

（1）$\int_0^1(3x^2-2x+1)\,dx$；

（2）$\int_1^4\left(2x+x^{-1/2}\right)dx$；

（3）设 $F(x)=\int_x^{x^2}e^{-t^2}\,dt$，求 $F'(x)$。

<details>
<summary>参考答案与解题思路</summary>

（1）由牛顿-莱布尼茨公式，原函数为 $x^3-x^2+x$：

$$
\int_0^1(3x^2-2x+1)\,dx=[x^3-x^2+x]_0^1=1-1+1=1
$$

（2）原函数为 $x^2+2\sqrt x$：

$$
\int_1^4(2x+x^{-1/2})\,dx=[x^2+2\sqrt x]_1^4=(16+4)-(1+2)=17
$$

（3）由变限积分求导公式：

$$
F'(x)=e^{-(x^2)^2}\cdot(2x)-e^{-x^2}\cdot1=2xe^{-x^4}-e^{-x^2}
$$

注意下限项带负号，上限 $x^2$ 的导数为 $2x$。

</details>

**练习 2**：计算下列积分：

（1）$\int_0^{\pi/2}\sin^3x\cos^2x\,dx$；

（2）$\int_1^2\dfrac{x+3}{x^2+3x+2}\,dx$；

（3）$\int_0^1 x^2e^x\,dx$。

<details>
<summary>参考答案与解题思路</summary>

（1）令 $u=\cos x$，则 $du=-\sin x\,dx$，$\sin^2x=1-u^2$；$x=0$ 时 $u=1$，$x=\pi/2$ 时 $u=0$：

$$
\int_0^{\pi/2}\sin^3x\cos^2x\,dx
=-\int_1^0(1-u^2)u^2\,du
=\int_0^1(u^2-u^4)\,du
=\frac13-\frac15=\frac{2}{15}
$$

（2）因 $x^2+3x+2=(x+1)(x+2)$，设 $\dfrac{x+3}{(x+1)(x+2)}=\dfrac{A}{x+1}+\dfrac{B}{x+2}$，解得 $A=2$、$B=-1$。故：

$$
\int_1^2\left(\frac{2}{x+1}-\frac{1}{x+2}\right)dx
=\left[2\ln(x+1)-\ln(x+2)\right]_1^2
=\ln\frac{27}{16}
$$

（3）用表格法或分部积分两次：

$$
\int x^2e^x\,dx=(x^2-2x+2)e^x+C
$$

代入上下限：

$$
\int_0^1 x^2e^x\,dx=(1-2+2)e-(0-0+2)=e-2
$$

</details>

**练习 3**：判断或计算下列反常积分：

（1）$\int_1^{+\infty}\dfrac{\ln x}{x^2}\,dx$；

（2）$\int_0^1\ln x\,dx$；

（3）判断 $\int_2^{+\infty}\dfrac{dx}{x\ln x}$ 的敛散性。

<details>
<summary>参考答案与解题思路</summary>

（1）分部积分，取 $u=\ln x$、$dv=x^{-2}dx$、$v=-1/x$：

$$
\int_1^R\frac{\ln x}{x^2}\,dx
=\left[-\frac{\ln x}{x}\right]_1^R+\int_1^R\frac{dx}{x^2}
=-\frac{\ln R}{R}+1-\frac1R
$$

令 $R\to\infty$，$\dfrac{\ln R}{R}\to0$，故原积分收敛且等于 $1$。

（2）这是无界被积函数的反常积分：

$$
\int_\epsilon^1\ln x\,dx=[x\ln x-x]_\epsilon^1=-1-\epsilon\ln\epsilon+\epsilon
$$

由 $\epsilon\ln\epsilon\to0$（$\epsilon\to0^+$），极限为 $-1$，故收敛。

（3）令 $u=\ln x$，$du=dx/x$：

$$
\int_2^R\frac{dx}{x\ln x}=\int_{\ln2}^{\ln R}\frac{du}{u}
=\ln\ln R-\ln\ln2\xrightarrow{R\to\infty}+\infty
$$

故该反常积分发散。

</details>

**练习 4（思考题）**：考虑 $\int_0^1e^x\,dx=e-1$，用复合辛普森公式分别取 $n=2,4,8,16$ 计算，并回答：

（1）计算各次误差，验证误差大致按 $h^4$ 缩小；

（2）为什么 $n=2$ 到 $n=4$ 的误差比不等于精确的 $16$？

（3）若把被积函数换成 $\sqrt x$，误差阶会怎样变化？为什么？

<details>
<summary>参考答案与解题思路</summary>

（1）由程序计算可得：

| $n$ | 误差 |
| :---: | :--- |
| $2$ | $5.7932\times10^{-4}$ |
| $4$ | $3.7013\times10^{-5}$ |
| $8$ | $2.3262\times10^{-6}$ |
| $16$ | $1.4559\times10^{-7}$ |

相邻误差比约为 $15.65$、$15.91$、$15.98$，逐步逼近 $16=2^4$，符合 $O(h^4)$ 的预测（$n$ 翻倍，$h$ 减半，$h^4$ 缩小 $16$ 倍）。

（2）误差公式 $I-S_n=-\dfrac{h^4}{180}f^{(4)}(\xi_n)$ 中的 $\xi_n$ 依赖于 $n$，$f^{(4)}(\xi)=e^{\xi}$ 也随之变化。$n$ 较小时 $\xi_n$ 会在区间内移动，且 $h^4$ 以外的更高阶项不可忽略，因此比值不会恰好等于 $16$，只会在 $n$ 增大后渐近趋于 $16$。

（3）换成 $\sqrt x$ 后，$x=0$ 处二阶导数已经无界，四阶导数更不存在，辛普森误差公式的“$f\in C^4$”前提失效。数值实验给出误差比约 $2.828=2^{3/2}$，即误差按 $O(h^{3/2})$ 衰减，而非 $O(h^4)$。这说明高阶数值方法的阶数是针对光滑函数的渐近结论；遇到端点奇性，应先换元（如令 $x=t^2$）去掉奇性，或改用自适应方法并检查误差估计。

</details>
