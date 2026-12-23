---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 2
series_title: 微积分
tags: [微积分, 连续性, 实数完备性, 二分法]
title: 微积分 02 · 连续性、间断点与实数完备性直觉
summary: 建立函数连续性的 ε-δ 定义与四类间断点图谱，揭开有理数空洞与实数确界原理的面纱，证明闭区间三大定理、一致连续性反例与二分法收敛误差上界。
---

## 本章目标与前置知识

完成本章学习后，你应当能够：

- 写出函数在一点连续的等价三条件及 $\varepsilon$-$\delta$ 定义，准确分类第一类（可去、跳跃）与第二类（无穷、振荡）间断点。
- 解释为什么仅靠有理数 $\mathbb{Q}$ 无法证明介值定理，并用确界原理（Supremum Axiom）理解实数完备性。
- 掌握闭区间上最值定理、零点定理（二分套区间证明）与介值定理的逻辑依赖关系。
- 区分**逐点连续**与**一致连续**的量词差异，严格证明 $f(x)=1/x$ 在 $(0,1]$ 上不一致连续。
- 推导二分法求根的误差上界 $\dfrac{b-a}{2^k}$ 与最少迭代次数公式，并用 Python 实现验证。

前置知识为[微积分 01 · 极限的严格定义与计算](calculus-01-limits-epsilon-delta.md)中的 $\varepsilon$-$\delta$ 语言、单侧极限与区间邻域概念。

## 连续性的严格定义与间断点分类

我们在第一章刻意把 $x=a$ 从邻域里挖掉，让极限不受 $f(a)$ 干扰。现在把洞补上，要求极限值正好等于该点的函数值，这就是**连续（Continuity）**。

设函数 $f$ 在点 $a$ 的某个邻域内有定义。称 $f$ 在 $x=a$ 处连续，当且仅当同时满足三条：

1. $f(a)$ 有定义；
2. 极限 $\lim_{x\to a} f(x)$ 存在；
3. $\lim_{x\to a} f(x) = f(a)$。

把它们压进 $\varepsilon$-$\delta$ 语言，反而比极限更短（因为不需要写 $0 <$，在 $x=a$ 时 $|f(a)-f(a)|=0<\varepsilon$ 自动成立）：

$$
\forall \varepsilon > 0,\ \exists \delta > 0,\ \forall x:\ |x - a| < \delta \implies |f(x) - f(a)| < \varepsilon
$$

注意这个式子还可以改写成：对任何趋于 $a$ 的数列 $x_n \to a$，都有 $f(x_n) \to f(a)$，即“连续函数可以和极限符号交换顺序”：$\lim_{x\to a} f(g(x)) = f\!\left(\lim_{x\to a} g(x)\right)$。

此外，如果只满足 $\lim_{x\to a^-} f(x) = f(a)$ 则称**左连续**；只满足 $\lim_{x\to a^+} f(x) = f(a)$ 则称**右连续**。在闭区间 $[a, b]$ 上连续，指的是在开区间 $(a,b)$ 内每一点连续，且在左端点 $a$ 右连续、右端点 $b$ 左连续。

### 四类间断点完整图谱

一旦连续三条中有一条失效，点 $a$ 就是**间断点**。按左右极限是否存在，严格分为两大类、四种情况：

- **第一类间断点**（左极限 $f(a^-)$ 与右极限 $f(a^+)$ **都有限存在**）：
  - **可去间断点**：$f(a^-) = f(a^+)$，但 $f(a)$ 无定义或不等于该值（如 $f(x) = \frac{\sin x}{x}$ 在 $x=0$）。只需重新定义一点即可修复连续性。
  - **跳跃间断点**：$f(a^-) \ne f(a^+)$，曲线发生有限高度的台阶跃迁（如符号函数 $\operatorname{sgn}(x)$ 在 $x=0$，左右极限分别为 $-1$ 与 $+1$）。
- **第二类间断点**（左、右极限**至少有一个不存在**）：
  - **无穷间断点**：至少一侧趋于 $\pm\infty$（如 $f(x) = \frac{1}{x}$ 在 $x=0$）。
  - **振荡间断点**：至少一侧无限次在多个值间来回震荡不收敛（如 $f(x) = \sin\frac{1}{x}$ 在 $x=0$）。

```svg
<!-- caption: 图 2-1：四类间断点典型几何形态对比（第一类：左右极限均有限存在；第二类：至少一侧极限不存在） -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)"/>
  <!-- Panel 1: Removable -->
  <rect x="16" y="20" width="174" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="103" y="44" font-size="13" font-weight="bold" fill="var(--svg-green)" text-anchor="middle">1. 可去间断点</text>
  <text x="103" y="61" font-size="11" fill="var(--svg-muted)" text-anchor="middle">第一类 · f(a⁻)=f(a⁺)≠f(a)</text>
  <line x1="34" y1="185" x2="172" y2="185" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="103" y1="78" x2="103" y2="215" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <path d="M 38,162 Q 103,108 168,162" fill="none" stroke="var(--svg-green)" stroke-width="2.4"/>
  <circle cx="103" cy="135" r="4.5" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="2.2"/>
  <circle cx="103" cy="96" r="4" fill="var(--svg-amber)"/>
  <text x="114" y="99" font-size="11" fill="var(--svg-amber)" text-anchor="start">f(0)</text>
  <text x="103" y="236" font-size="11" fill="var(--svg-ink)" text-anchor="middle">如 sin(x)/x（在 x=0）</text>
  <!-- Panel 2: Jump -->
  <rect x="201" y="20" width="174" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="288" y="44" font-size="13" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">2. 跳跃间断点</text>
  <text x="288" y="61" font-size="11" fill="var(--svg-muted)" text-anchor="middle">第一类 · f(a⁻) ≠ f(a⁺)</text>
  <line x1="219" y1="150" x2="357" y2="150" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="288" y1="78" x2="288" y2="215" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="224" y1="186" x2="288" y2="186" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <line x1="288" y1="112" x2="352" y2="112" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <circle cx="288" cy="186" r="4.5" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <circle cx="288" cy="112" r="4.5" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <circle cx="288" cy="150" r="3.8" fill="var(--svg-accent)"/>
  <text x="278" y="180" font-size="10" fill="var(--svg-muted)" text-anchor="end">−1</text>
  <text x="298" y="108" font-size="10" fill="var(--svg-muted)" text-anchor="start">+1</text>
  <text x="288" y="236" font-size="11" fill="var(--svg-ink)" text-anchor="middle">如 sgn(x)（在 x=0）</text>
  <!-- Panel 3: Infinite -->
  <rect x="386" y="20" width="174" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="473" y="44" font-size="13" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">3. 无穷间断点</text>
  <text x="473" y="61" font-size="11" fill="var(--svg-muted)" text-anchor="middle">第二类 · 至少一侧趋于 ∞</text>
  <line x1="404" y1="150" x2="542" y2="150" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="473" y1="78" x2="473" y2="215" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="4,3"/>
  <path d="M 408,158 Q 456,162 465,212" fill="none" stroke="var(--svg-rose)" stroke-width="2.4"/>
  <path d="M 481,82 Q 490,138 538,142" fill="none" stroke="var(--svg-rose)" stroke-width="2.4"/>
  <text x="480" y="92" font-size="10" fill="var(--svg-rose)" text-anchor="start">+∞</text>
  <text x="466" y="210" font-size="10" fill="var(--svg-rose)" text-anchor="end">−∞</text>
  <text x="473" y="236" font-size="11" fill="var(--svg-ink)" text-anchor="middle">如 1/x（在 x=0）</text>
  <!-- Panel 4: Oscillating -->
  <rect x="571" y="20" width="173" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="657" y="44" font-size="13" font-weight="bold" fill="var(--svg-amber)" text-anchor="middle">4. 振荡间断点</text>
  <text x="657" y="61" font-size="11" fill="var(--svg-muted)" text-anchor="middle">第二类 · 无限次来回振荡</text>
  <line x1="589" y1="150" x2="726" y2="150" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="657" y1="78" x2="657" y2="215" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <path d="M 594,132 C 606,105 616,192 624,116 C 631,192 637,108 641,192 C 645,108 648,192 650,112 C 652,188 653,112 654,186" fill="none" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <path d="M 660,114 C 661,188 662,112 664,186 C 666,108 669,192 673,108 C 677,192 683,108 690,184 C 698,108 708,195 720,168" fill="none" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <text x="657" y="236" font-size="11" fill="var(--svg-ink)" text-anchor="middle">如 sin(1/x)（在 x=0）</text>
</svg>
```

> [!NOTE]
> 在机器学习里，阶跃激活函数在 $0$ 处是跳跃间断点，导数无法定义；ReLU 函数 $f(x)=\max(0,x)$ 处处连续（虽然在 $0$ 处有尖点不可导），这已经是重大进步；而 Sigmoid 与 GELU 则进一步做到无穷次连续可微。

## 为什么仅有有理数不够：实数完备性直觉

中学时我们常觉得连续函数“一笔画下来”，肯定不会漏掉中间的数值——例如 $f(x)=x^2-2$ 在 $x=1$ 处取 $-1<0$，在 $x=2$ 处取 $+2>0$，那肯定存在某个 $c\in(1,2)$ 使得 $f(c)=0$。

**但如果你的世界里只有有理数 $\mathbb{Q}$，这个直觉当场崩塌！** 因为 $f(x)=x^2-2$ 在有理数域上依然满足连续性的 $\varepsilon$-$\delta$ 定义，却根本找不到任何有理数 $c$ 使得 $c^2=2$。直线 $\mathbb{Q}$ 密密麻麻（任意两个有理数之间还有无穷多个有理数），却依然千疮百孔，连 $\sqrt{2}$、$\pi$、$e$ 的位置都是空的！

数学家填平所有空洞的方法，是引入**确界原理（Completeness Axiom / Least Upper Bound Property）**作为实数系 $\mathbb{R}$ 的公理：

> 非空且有上界的实数集合 $S \subset \mathbb{R}$ 必有**最小上界**（称作**上确界** $\sup S \in \mathbb{R}$）。

具体到 $S = \{q \in \mathbb{Q} \mid q > 0 \text{ 且 } q^2 < 2\}$，它是以 $2$ 为上界的非空集合。在 $\mathbb{Q}$ 中它没有最小上界；在 $\mathbb{R}$ 中，它的上确界 $\sup S$ 精确地填上了那个空洞，也就是 $\sqrt{2}$。戴德金（Dedekind）正是用这种“左右两半分割有理数”的方式严格构造了实数。

从确界原理出发，可以等价推导出微积分分析的四大基石（它们彼此等价，合称实数完备性定理群）：

1. **确界原理**：非空有上界集必有 $\sup S \in \mathbb{R}$。
2. **单调有界定理**：单调递增有上界（或递减有下界）的数列必收敛——这正是第一章证明 $e$ 存在时用到的引擎。
3. **闭区间套定理（Nested Interval Theorem）**：若闭区间列 $I_n = [a_n, b_n]$ 满足 $I_1 \supset I_2 \supset \cdots$ 且长度 $b_n - a_n \to 0$，则交集 $\bigcap_{n=1}^{\infty} I_n$ 恰含**唯一**实数点 $\xi$。（证明：$\{a_n\}$ 递增有上界 $b_1$，故收敛于 $\xi = \sup_n a_n$；同理 $b_n \to \xi'$；因 $b_n - a_n \to 0$ 得 $\xi = \xi'$。）
4. **波尔查诺-魏尔斯特拉斯（Bolzano-Weierstrass）定理**：任何有界实数列必存在收敛子列。

注意闭区间套定理中**“闭”字绝不能删**：开区间套 $I_n = (0, 1/n)$ 满足嵌套且长度趋于 $0$，但交集 $\bigcap_{n=1}^\infty (0, 1/n) = \varnothing$ 是空的！

## 闭区间连续函数的三大定理

有了实数完备性，就能严格证明闭区间 $[a, b]$ 上连续函数拥有的三大“神级性质”。注意条件中的**闭区间**与**有界**缺一不可。

### 1. 零点定理（Bolzano Theorem）与介值定理

**零点定理**：若 $f$ 在 $[a,b]$ 上连续且 $f(a)f(b) < 0$，则至少存在 $\xi \in (a, b)$ 使得 $f(\xi) = 0$。

**用二分套区间严格证明**：不妨设 $f(a) < 0 < f(b)$，记 $I_0 = [a_0, b_0] = [a, b]$。对第 $k$ 步的区间 $I_k = [a_k, b_k]$，取中点 $m_k = \dfrac{a_k + b_k}{2}$：

- 若 $f(m_k) = 0$，定理立刻证毕；
- 若 $f(m_k) < 0$，令 $I_{k+1} = [m_k, b_k]$；
- 若 $f(m_k) > 0$，令 $I_{k+1} = [a_k, m_k]$。

如果不提前命中零点，我们就得到一列闭区间套 $I_0 \supset I_1 \supset I_2 \supset \cdots$，恒有 $f(a_k) < 0 < f(b_k)$，且长度 $b_k - a_k = \dfrac{b - a}{2^k} \to 0$。由闭区间套定理，存在唯一公共点 $\xi \in \bigcap I_k$ 满足 $a_k \to \xi$ 且 $b_k \to \xi$。因为 $f$ 在 $\xi$ 处连续，极限保持不等号：

$$
f(\xi) = \lim_{k\to\infty} f(a_k) \le 0, \qquad f(\xi) = \lim_{k\to\infty} f(b_k) \ge 0
$$

夹逼之下必有 $f(\xi) = 0$！又因为 $f(a) < 0 < f(b)$，故 $\xi \notin \{a,b\}$，即 $\xi \in (a, b)$。

**介值定理（IVT）**：若 $f$ 在 $[a,b]$ 上连续，且 $y_0$ 介于 $f(a)$ 与 $f(b)$ 之间，则存在 $c \in [a,b]$ 使 $f(c) = y_0$。证明只需对辅助函数 $g(x) = f(x) - y_0$ 直接应用零点定理。它保证了一个重要结论：连续函数把闭区间映射为闭区间。

### 2. 最值定理（Extreme Value Theorem）

**最值定理**：若 $f$ 在**有界闭区间** $[a,b]$ 上连续，则 $f$ 必在 $[a,b]$ 上取得最大值与最小值（即存在 $x_1, x_2 \in [a,b]$ 使 $f(x_1) \le f(x) \le f(x_2)$ 对所有 $x\in [a,b]$ 成立）。

证明分两步，每一步都直接呼唤完备性：

1. **先证有界**：反证假设 $f$ 无上界，则对每个 $n \in \mathbb{N}$ 必能挑出 $x_n \in [a,b]$ 使 $f(x_n) > n$。数列 $\{x_n\}$ 有界，由 Bolzano-Weierstrass 定理必存在收敛子列 $x_{n_k} \to x_0 \in [a,b]$。由连续性 $f(x_{n_k}) \to f(x_0)$（有限数），这与 $f(x_{n_k}) > n_k \to +\infty$ 矛盾。
2. **再证取到上确界**：因值域非空有上界，由确界原理存在 $M = \sup_{x\in[a,b]} f(x)$。对每个 $n$，存在 $x_n \in [a,b]$ 满足 $M - \frac{1}{n} < f(x_n) \le M$。再取收敛子列 $x_{n_k} \to x_2 \in [a,b]$，由连续性及夹逼得 $f(x_2) = M$。最小值同理。

> [!WARNING]
> **失去“有界”或“闭”任一条件，最值定理立刻失效**：
> - $f(x) = x$ 在开区间 $(0, 1)$ 上连续且有界，但没有最大值也没有最小值；
> - $f(x) = x$ 在无界闭区间 $[0, +\infty)$ 上连续，但没有最大值；
> - $f(x) = \begin{cases} x, & x\in[0,1) \\ 0, & x=1 \end{cases}$ 在闭区间 $[0,1]$ 上不连续，也没有最大值。

## 逐点连续 vs 一致连续

回看连续性的量词公式：$\forall x_0 \in I,\ \forall \varepsilon > 0,\ \exists \delta(x_0, \varepsilon) > 0,\ \dots$。在这里，防守者挑的 $\delta$ 不仅依赖 $\varepsilon$，**还可以依赖当前的基准点 $x_0$**！

如果我们要求防守者只看 $\varepsilon$，**一口气选出一个对整个区间 $I$ 所有点都管用的统一 $\delta(\varepsilon)$**，这就是**一致连续（Uniform Continuity）**：

$$
\forall \varepsilon > 0,\ \exists \delta > 0,\ \forall x_1, x_2 \in I:\ |x_1 - x_2| < \delta \implies |f(x_1) - f(x_2)| < \varepsilon
$$

注意量词顺序又变了：把 $\exists \delta$ 提前到了 $\forall x_1, x_2$ 之前！几何上这意味着：**你可以拿一个宽 $\delta$、高 $\varepsilon$ 的小矩形框，沿着整条曲线从左滑到右，曲线绝不会从框的顶部或底部穿出去。**

### 经典反例：$f(x) = \frac{1}{x}$ 在 $(0, 1]$ 上不一致连续

$f(x)=\frac{1}{x}$ 在开区间 $(0,1]$ 内的**每一点**都连续。但越靠近 $0$，曲线变得越陡峭，同一个 $\varepsilon$ 高度被逼得需要越来越窄的 $\delta$ 宽度。

```svg
<!-- caption: 图 2-2：一致连续 vs 逐点连续：f(x)=1/x 在 (0,1] 上固定 ε 时，越靠近 0 所需的 δ 必须不断坍缩 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="280" rx="10" fill="var(--svg-bg)"/>
  <!-- Left: f(x) = 1/x NOT uniformly continuous -->
  <rect x="20" y="20" width="350" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="195" y="44" font-size="13" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">非一致连续：f(x) = 1/x 在 (0, 1]</text>
  <!-- Axes -->
  <line x1="58" y1="224" x2="346" y2="224" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr-m)"/>
  <line x1="68" y1="234" x2="68" y2="58" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr-m)"/>
  <!-- Hyperbola y = 1/x: map x in [0,1.1] -> px = 68 + x*240, y in [0,5.5] -> py = 224 - y*29 -->
  <!-- Points: x=0.2->y=5(116,79), 0.25->4(128,108), 0.33->3(147,137), 0.5->2(188,166), 0.7->1.43(236,183), 1.0->1(308,195) -->
  <path d="M 110,64 C 118,92 128,118 148,140 C 172,163 210,178 308,195" fill="none" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <!-- Box 1 at flat region x=0.68..0.90, wide delta -->
  <rect x="232" y="176" width="60" height="24" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5" opacity="0.88"/>
  <text x="262" y="213" font-size="11" fill="var(--svg-green)" text-anchor="middle">宽 δ₁</text>
  <text x="296" y="191" font-size="10" fill="var(--svg-green)" text-anchor="start">ε</text>
  <!-- Box 2 at steep region x=0.22..0.28, tiny delta -->
  <rect x="122" y="102" width="16" height="24" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5" opacity="0.9"/>
  <text x="130" y="96" font-size="11" fill="var(--svg-rose)" text-anchor="middle">窄 δ₂</text>
  <line x1="112" y1="102" x2="112" y2="126" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="107" y="118" font-size="10" fill="var(--svg-rose)" text-anchor="end">同样 ε</text>
  <text x="195" y="246" font-size="11" fill="var(--svg-muted)" text-anchor="middle">越靠近 x=0 斜率越陡，不存在统一的最小 δ</text>
  <!-- Right: f(x) = sqrt(x) uniformly continuous on [0, 1] -->
  <rect x="390" y="20" width="350" height="240" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="565" y="44" font-size="13" font-weight="bold" fill="var(--svg-green)" text-anchor="middle">一致连续：f(x) = √x 在 [0, ∞)</text>
  <line x1="428" y1="224" x2="716" y2="224" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr-m)"/>
  <line x1="438" y1="234" x2="438" y2="58" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr-m)"/>
  <!-- sqrt(x): x in [0,1] -> px=438+x*240, y=sqrt(x)*130 -> py=224-y -->
  <!-- x=0->(438,224), 0.04->(448,198), 0.16->(476,172), 0.36->(524,146), 0.64->(592,120), 1.0->(678,94) -->
  <path d="M 438,224 Q 446,184 476,172 T 592,120 T 678,94" fill="none" stroke="var(--svg-teal)" stroke-width="2.5"/>
  <!-- Same size box slid to two places -->
  <rect x="438" y="182" width="28" height="42" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5" opacity="0.85"/>
  <rect x="572" y="102" width="28" height="42" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5" opacity="0.85"/>
  <text x="452" y="176" font-size="11" fill="var(--svg-green)" text-anchor="middle">δ = ε²</text>
  <text x="586" y="96" font-size="11" fill="var(--svg-green)" text-anchor="middle">相同 δ</text>
  <text x="565" y="246" font-size="11" fill="var(--svg-muted)" text-anchor="middle">虽在 0 处导数无穷，但 √x 的增量 ≤ √|x₁−x₂|</text>
</svg>
```

**严格反证**：取 $\varepsilon_0 = 1$。对任意 $\delta > 0$，选足够大的正整数 $n$ 使得 $\dfrac{1}{n} < \delta$，构造两点 $x_1 = \dfrac{1}{n},\ x_2 = \dfrac{1}{n+1} \in (0,1]$。它们的间距：

$$
|x_1 - x_2| = \frac{1}{n} - \frac{1}{n+1} = \frac{1}{n(n+1)} < \frac{1}{n} < \delta
$$

但函数值之差却是：

$$
|f(x_1) - f(x_2)| = |n - (n+1)| = 1 = \varepsilon_0
$$

这直接否定了 $\forall x_1,x_2$ 条件，故 $1/x$ 在 $(0,1]$ 上不一致连续。

对比鲜明的是 $f(x)=\sqrt{x}$ 在 $[0, +\infty)$ 上：**尽管它在 $x=0$ 处切线垂直（导数趋于 $+\infty$），它却处处一致连续！** 因为对任意 $x_1, x_2 \ge 0$，有 $|\sqrt{x_1}-\sqrt{x_2}| \le \sqrt{|x_1 - x_2|}$（平方后等价于 $|x_1+x_2-2\sqrt{x_1x_2}| \le |x_1-x_2|$，设 $x_1\ge x_2$ 即 $2x_2 \le 2\sqrt{x_1x_2}$，显然成立）。因此只需取 $\delta = \varepsilon^2$，全域通吃！

而对于有界闭区间，**康托尔（Cantor）定理**给我们一颗定心丸：只要函数在**有界闭区间** $[a, b]$ 上连续，它就自动一致连续。这正是第六章证明连续函数一定黎曼可积的关键钥匙。

## 二分法求根：收敛阶与误差上界实战

刚刚在零点定理证明中构造的“二分套区间”，拿下来直接就是工程界最皮实、绝对不会发散的求根算法——**二分法（Bisection Method）**。

设 $f$ 在 $[a, b]$ 连续且 $f(a)f(b) < 0$。第 $k$ 次迭代时区间为 $[a_{k-1}, b_{k-1}]$，中点估计根为 $m_k = \dfrac{a_{k-1}+b_{k-1}}{2}$。真实根 $\xi$ 一定落在该区间内，且 $m_k$ 正好在区间正中央，所以第 $k$ 步的绝对误差严格满足上界：

$$
|m_k - \xi| \le \frac{b_{k-1} - a_{k-1}}{2} = \frac{b - a}{2^k}
$$

这意味着每迭代 $1$ 次误差上界就**精确减半**（即线性收敛，收敛因子 $1/2$；大约每 $3.32$ 步增加 $1$ 位十进制精度，因为 $\log_2 10 \approx 3.3219$）。要在开跑前保证误差 $|m_k - \xi| \le \tau$，只需解不等式 $\dfrac{b-a}{2^k} \le \tau$：

$$
k \ge \left\lceil \log_2 \frac{b - a}{\tau} \right\rceil
$$

以方程 $f(x) = x^3 - x - 2 = 0$ 为例：在 $[1, 2]$ 上 $f(1)=-2<0$，$f(2)=4>0$。要求精度 $\tau = 10^{-8}$，预先算出需要迭代：

$$
k \ge \left\lceil \log_2 \frac{2 - 1}{10^{-8}} \right\rceil = \lceil 8 \log_2 10 \rceil = \lceil 26.575 \rceil = 27 \text{ 次}
$$

（若停机条件写成半宽 $\frac{b-a}{2} \le 10^{-8}$ 并再取中点，第 26 次结束时区间宽度已为 $2^{-26}\approx 1.49\times 10^{-8}$，再取中点后误差 $\le 7.45\times 10^{-9} < 10^{-8}$！）

### Python 实现与验证

```python
import math


def bisection(f, a, b, tol=1e-8, max_iter=100, show_rows=10):
    fa, fb = f(a), f(b)
    if fa * fb >= 0:
        raise ValueError("区间端点必须异号：f(a) * f(b) < 0")

    init_width = b - a
    for k in range(1, max_iter + 1):
        # 避免 (a + b) 在极大数时上溢，写成 a + 0.5 * (b - a)
        m = a + 0.5 * (b - a)
        fm = f(m)
        bound = init_width / (2 ** k)
        if k <= show_rows:
            print(
                f"k={k:2d}  a={a:.6f}  b={b:.6f}  "
                f"m={m:.6f}  f(m)={fm:+.6f}  bound={bound:.6f}"
            )
        if fm == 0.0 or bound <= tol:
            return m, k, bound
        if fa * fm < 0:
            b, fb = m, fm
        else:
            a, fa = m, fm
    return a + 0.5 * (b - a), max_iter, (b - a) * 0.5


f = lambda x: x ** 3 - x - 2
root, steps, final_bound = bisection(f, 1.0, 2.0, tol=1e-8, show_rows=10)
print(f"\n理论最小步数: {math.ceil(math.log2(1.0 / 1e-8))}")
print(f"实际收敛步数: {steps}, 根 ≈ {root:.10f}, 误差上界 = {final_bound:.4e}, f(root) = {f(root):.3e}")
```

运行结果如下：

```text
k= 1  a=1.000000  b=2.000000  m=1.500000  f(m)=-0.125000  bound=0.500000
k= 2  a=1.500000  b=2.000000  m=1.750000  f(m)=+1.609375  bound=0.250000
k= 3  a=1.500000  b=1.750000  m=1.625000  f(m)=+0.666016  bound=0.125000
k= 4  a=1.500000  b=1.625000  m=1.562500  f(m)=+0.252197  bound=0.062500
k= 5  a=1.500000  b=1.562500  m=1.531250  f(m)=+0.059113  bound=0.031250
k= 6  a=1.500000  b=1.531250  m=1.515625  f(m)=-0.034054  bound=0.015625
k= 7  a=1.515625  b=1.531250  m=1.523438  f(m)=+0.012250  bound=0.007813
k= 8  a=1.515625  b=1.523438  m=1.519531  f(m)=-0.010971  bound=0.003906
k= 9  a=1.519531  b=1.523438  m=1.521484  f(m)=+0.000622  bound=0.001953
k=10  a=1.519531  b=1.521484  m=1.520508  f(m)=-0.005179  bound=0.000977

理论最小步数: 27
实际收敛步数: 27, 根 ≈ 1.5213797068, 误差上界 = 7.4506e-09, f(root) = -3.770e-10
```

> [!TIP]
> 生产级数值库（如 `scipy.optimize.brentq`）往往先用二分法或超线性割线法混合推进：牛顿法虽能二次收敛，但初始点不好可能飞出界；二分法永远是稳如磐石的兜底方案。另外在代码里判断异号时，推荐写成 `(fa < 0) != (fm < 0)` 而不是 `fa * fm < 0`，以防两个极大浮点数相乘上溢或极小数相乘下溢成 `0.0`！

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 认为 $f(a)f(b) > 0$ 则区间内无零点 | 零点定理只是充分条件，区间内可能有偶数个零点或切点（如 $x^2$ 在 $[-1,1]$） | 缩小搜索步长分段扫描变号，或借助导数判断单调区间 |
| 用二分法求 $f(x)=\frac{1}{x}$ 在 $[-1, 1]$ 上的根 | $f(-1)=-1, f(1)=1$ 异号但 $x=0$ 是无穷间断点，破坏连续性前提 | 会假性收敛到奇点 $x=0$；收尾时务必检验 $|f(m)|$ 是否足够小 |
| 误将开区间上的连续函数套用最值定理 | 缺乏紧致性（有界且闭合），函数可能逼近极值却永不取到 | 单独检查区间端点处单侧极限及 $\pm\infty$ 趋势 |
| 把“逐点连续且有界”误等同于“一致连续” | 反例 $\sin(1/x)$ 在 $(0,1]$ 上有界且处处连续，却不一致连续 | 检查端点附近振荡/陡峭度；有界闭区间上的连续才保证一致连续 |
| 浮点二分法在 `tol=1e-18` 下死循环 | IEEE-754 float64 有效位仅约 16 位，中点可能等于 `a` 或 `b` | 增加守卫条件 `if m == a or m == b: break` 或相对容差 |

## 本章小结

本章把极限收束到“一点无缝衔接”，并揭示了分析学真正的基石：

- 连续性在 $\varepsilon$-$\delta$ 下要求 $\lim_{x\to a} f(x)=f(a)$；间断点按左右极限是否有限存在划分为可去/跳跃与无穷/振荡四类。
- 有理数布满空洞，正是实数**确界原理**（以及等价的闭区间套、单调有界与 Bolzano-Weierstrass 定理）保证了零点定理、介值定理和最值定理成立。
- 一致连续将 $\delta$ 提升为全域统一常数；闭区间连续函数必一致连续，但在开区间上 $1/x$ 便是反例。
- 零点定理的二分证明直接给出收敛阶严格为 $1/2$ 的二分法求根算法。

连续保证了曲线“不断开”，却还允许出现折角尖点（如 $|x|$）。下一章我们将赋予曲线“光滑”的资格——严格建立**导数、微分与全部求导法则的证明**。

## 动手练习与思考题

**练习 1**：讨论函数 $f(x) = \dfrac{x^2 - 1}{x(x - 1)}$ 的全部间断点并指出其类型。

<details>
<summary>参考答案与解题思路</summary>

分母为零的点有两处：$x = 0$ 与 $x = 1$。在定义域内（$x \ne 0, 1$）可化简为 $f(x) = \dfrac{x + 1}{x}$。

- **$x = 1$**：$\lim_{x\to 1} f(x) = \lim_{x\to 1}\dfrac{x+1}{x} = 2$，左右极限有限且相等，但 $f(1)$ 无定义，故为**第一类可去间断点**。
- **$x = 0$**：$\lim_{x\to 0^+} f(x) = +\infty$，$\lim_{x\to 0^-} f(x) = -\infty$，故为**第二类无穷间断点**。

</details>

**练习 2**：证明 $f(x) = x^2$ 在**无界**区间 $[0, +\infty)$ 上**不一致连续**。

<details>
<summary>参考答案与解题思路</summary>

反证。取 $\varepsilon_0 = 1$。对任意给定的 $\delta > 0$，选择足够大的正实数 $x_1$（如 $x_1 = \dfrac{2}{\delta}$），并令 $x_2 = x_1 + \dfrac{\delta}{2}$。显然 $x_1, x_2 \in [0, +\infty)$，且间距：

$$
|x_2 - x_1| = \frac{\delta}{2} < \delta
$$

然而函数值之差为：

$$
|f(x_2) - f(x_1)| = (x_2 - x_1)(x_2 + x_1) > \frac{\delta}{2} \cdot 2x_1 = \delta \cdot \frac{2}{\delta} = 2 > 1 = \varepsilon_0
$$

因此不存在全域统一的 $\delta$，故 $x^2$ 在 $[0, +\infty)$ 上不一致连续（但在任何有限闭区间 $[0, M]$ 上一致连续，因为有 $|x_2^2-x_1^2|\le 2M|x_2-x_1|$）。

</details>

**练习 3**：假设一个连续函数 $f: [0, 1] \to [0, 1]$ 将单位闭区间映入自身。用零点定理证明它必有至少一个**不动点**（即存在 $c \in [0, 1]$ 使得 $f(c) = c$）。

<details>
<summary>参考答案与解题思路</summary>

构造辅助连续函数 $g(x) = f(x) - x$，它在 $[0, 1]$ 上连续。考察端点取值：

- 在 $x = 0$ 处，因 $f(0) \in [0, 1]$，故 $g(0) = f(0) - 0 \ge 0$。
- 在 $x = 1$ 处，因 $f(1) \in [0, 1]$，故 $g(1) = f(1) - 1 \le 0$。

若 $g(0) = 0$ 或 $g(1) = 0$，则 $c=0$ 或 $c=1$ 已经是不动点；否则 $g(0) > 0 > g(1)$，由零点定理必存在 $c \in (0, 1)$ 使得 $g(c) = 0$，即 $f(c) = c$。这就是一维版的布劳威尔（Brouwer）不动点定理。

</details>

**练习 4（思考题）**：方程 $\cos x = x$ 在 $[0, 1]$ 上有唯一根（不动点）。如果要求用二分法将其求至小数点后 $12$ 位精度（误差 $\le 5\times 10^{-13}$），最少需要迭代多少次？能否先利用数值观察把初始区间缩窄以减少步数？

<details>
<summary>参考答案与解题思路</summary>

在 $[0, 1]$ 上区间初宽 $b - a = 1$，目标 $\tau = 5\times 10^{-13}$：

$$
k \ge \left\lceil \log_2 \frac{1}{5\times 10^{-13}} \right\rceil = \left\lceil \log_2(2\times 10^{12}) \right\rceil = \left\lceil 1 + 12\log_2 10 \right\rceil = \lceil 40.863 \rceil = 41 \text{ 次}
$$

如果先通过粗算知道 $f(0.7)=\cos(0.7)-0.7\approx 0.0648>0$ 而 $f(0.8)=\cos(0.8)-0.8\approx -0.1033<0$，将初宽缩小至 $0.1$，则只需 $\lceil\log_2(2\times 10^{11})\rceil = 38$ 次，节省约 $3$ 步（区间缩小 $10$ 倍恰好节省 $\log_2 10\approx 3.32$ 步）。

</details>
