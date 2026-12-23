---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 1
series_title: 微积分
tags: [微积分, 极限, epsilon-delta, 数学基础]
title: 微积分 01 · 极限的严格定义与计算
summary: 从贝克莱主教的无穷小悖论出发，彻底掌握 ε-δ 语言与量词博弈、四则运算与夹逼定理证明、两个重要极限推导、等价无穷小失效根因及数值抵消陷阱。
---

## 本章目标与前置知识

完成本章学习后，你应当能够：

- 解释为什么“越来越近”的模糊直觉会导致逻辑漏洞，并用 **$\varepsilon$-$\delta$ 语言**准确描述函数极限与 **$\varepsilon$-$N$ 语言**描述数列极限。
- 独立写出线性函数、二次函数、分式函数在某一点处极限的完整 $\varepsilon$-$\delta$ 证明。
- 严格证明极限的加法与乘法法则，以及两个重要极限 $\lim_{x\to 0}\frac{\sin x}{x}=1$ 与 $\lim_{n\to\infty}\left(1+\frac{1}{n}\right)^n=e$。
- 说清无穷小的阶与等价无穷小替换的边界条件，解释为何加减运算中直接替换会出错，并在代码层面识别浮点灾难性抵消。

前置知识只需高中代数（绝对值不等式、三角恒等式、二项式定理）与基础 Python 语法。如果你习惯了“代入法”算极限，本章将帮你把微积分的地基从流沙换成钢筋混凝土。

## 为什么直觉需要 $\varepsilon$-$\delta$ 语言

十七世纪末，牛顿与莱布尼茨各自发明了微积分，并用它精准算出了行星轨道与曲线切线。但当时的推理里藏着一个致命的幽灵——“无穷小量”。比如计算 $y=x^2$ 在 $x=1$ 处的切线斜率时，人们写下：

$$
\frac{(1+h)^2 - 1}{h} = \frac{2h + h^2}{h} = 2 + h \xrightarrow{h \to 0} 2
$$

英国哲学家贝克莱主教在 1734 年一针见血地发难：在消去 $h$ 的那一步，你把 $h$ 当成**非零的数**做了除数；而在最后得到 $2$ 的那一步，你又把 $h$ 当成**零**直接扔掉。这些“已逝量的幽灵”到底是什么？

直到十九世纪，柯西（Cauchy）与魏尔斯特拉斯（Weierstrass）才彻底驱逐了无穷小幽灵。他们意识到：**我们不需要任何静态的“无限接近”，而只需要一场可以无限重复的误差攻防博弈。**

### 严格定义：一场量词顺序不能颠倒的博弈

设函数 $f(x)$ 在点 $a$ 的某个去心邻域 $\{x \mid 0 < |x - a| < r\}$（$r>0$）内有定义。称当 $x$ 趋近于 $a$ 时 $f(x)$ 的极限为 $L$，记作 $\lim_{x\to a} f(x) = L$，当且仅当：

$$
\forall \varepsilon > 0,\ \exists \delta > 0,\ \forall x:\ 0 < |x - a| < \delta \implies |f(x) - L| < \varepsilon
$$

把它读成一场两人博弈，立刻变得极其透明：

1. **挑战者先出手**：给出任意小的正数 $\varepsilon$（哪怕是 $10^{-100}$），在纵轴上划出目标水平带 $(L-\varepsilon, L+\varepsilon)$。
2. **防守者后应战**：根据挑战者刚刚给出的 $\varepsilon$，在横轴上挑选一个正数 $\delta$（通常依赖 $\varepsilon$，记作 $\delta(\varepsilon)$），划出以 $a$ 为中心、挖掉中心点的垂直带 $0 < |x - a| < \delta$。
3. **胜负判定**：只要防守者挑出的垂直带内（不含 $x=a$ 本身）**每一个**点 $x$ 对应的函数值 $f(x)$ 全部落入水平带内，防守者就赢了这一回合。如果对**任何** $\varepsilon > 0$ 防守者都有必胜策略，极限 $L$ 就成立。

```svg
<!-- caption: 图 1-1：ε-δ 量词博弈几何图：挑战者先划定红带 (L-ε, L+ε)，防守者再收紧绿带 0<|x-a|<δ -->
<svg viewBox="0 0 760 320" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="320" rx="10" fill="var(--svg-bg)"/>
  <!-- Left panel: Coordinate diagram -->
  <rect x="20" y="20" width="465" height="280" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <!-- Epsilon horizontal band -->
  <rect x="75" y="102" width="380" height="76" fill="var(--svg-rose-soft)" opacity="0.85"/>
  <!-- Delta vertical band -->
  <rect x="218" y="42" width="84" height="218" fill="var(--svg-green-soft)" opacity="0.72"/>
  <!-- Overlap safe box -->
  <rect x="218" y="102" width="84" height="76" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="4,3"/>
  <!-- Band boundary lines -->
  <line x1="75" y1="102" x2="455" y2="102" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="5,4"/>
  <line x1="75" y1="178" x2="455" y2="178" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="5,4"/>
  <line x1="218" y1="42" x2="218" y2="260" stroke="var(--svg-green)" stroke-width="1.2" stroke-dasharray="5,4"/>
  <line x1="302" y1="42" x2="302" y2="260" stroke="var(--svg-green)" stroke-width="1.2" stroke-dasharray="5,4"/>
  <!-- Axes -->
  <line x1="60" y1="260" x2="462" y2="260" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr-ink)"/>
  <line x1="75" y1="274" x2="75" y2="34" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#arr-ink)"/>
  <text x="466" y="264" font-size="13" fill="var(--svg-ink)" text-anchor="start">x</text>
  <text x="68" y="34" font-size="13" fill="var(--svg-ink)" text-anchor="end">y</text>
  <!-- Center guides -->
  <line x1="75" y1="140" x2="260" y2="140" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3,3"/>
  <line x1="260" y1="140" x2="260" y2="260" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3,3"/>
  <!-- Smooth curve y = f(x) passing through (260,140) -->
  <path d="M 95,232 C 165,212 200,180 260,140 C 315,103 355,68 430,54" fill="none" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <!-- Hollow circle at (a, L) -->
  <circle cx="260" cy="140" r="5" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <!-- Redefined point f(a) somewhere else to emphasize punctured neighborhood -->
  <circle cx="260" cy="82" r="4.5" fill="var(--svg-amber)"/>
  <text x="272" y="86" font-size="12" fill="var(--svg-amber)" text-anchor="start">f(a) 可不同甚至无定义</text>
  <!-- Epsilon arrows on left -->
  <line x1="88" y1="104" x2="88" y2="138" stroke="var(--svg-rose)" stroke-width="1.3" marker-start="url(#arr-rose)" marker-end="url(#arr-rose)"/>
  <line x1="88" y1="142" x2="88" y2="176" stroke="var(--svg-rose)" stroke-width="1.3" marker-start="url(#arr-rose)" marker-end="url(#arr-rose)"/>
  <text x="95" y="124" font-size="12" fill="var(--svg-rose)" text-anchor="start">ε</text>
  <text x="95" y="164" font-size="12" fill="var(--svg-rose)" text-anchor="start">ε</text>
  <!-- Y labels -->
  <text x="69" y="106" font-size="11" fill="var(--svg-rose)" text-anchor="end">L+ε</text>
  <text x="69" y="144" font-size="12" fill="var(--svg-ink)" text-anchor="end">L</text>
  <text x="69" y="182" font-size="11" fill="var(--svg-rose)" text-anchor="end">L−ε</text>
  <!-- Delta arrows on bottom -->
  <line x1="220" y1="246" x2="258" y2="246" stroke="var(--svg-green)" stroke-width="1.3" marker-start="url(#arr-green)" marker-end="url(#arr-green)"/>
  <line x1="262" y1="246" x2="300" y2="246" stroke="var(--svg-green)" stroke-width="1.3" marker-start="url(#arr-green)" marker-end="url(#arr-green)"/>
  <text x="239" y="241" font-size="12" fill="var(--svg-green)" text-anchor="middle">δ</text>
  <text x="281" y="241" font-size="12" fill="var(--svg-green)" text-anchor="middle">δ</text>
  <!-- X labels -->
  <text x="218" y="276" font-size="11" fill="var(--svg-green)" text-anchor="middle">a−δ</text>
  <text x="260" y="276" font-size="12" fill="var(--svg-ink)" text-anchor="middle">a</text>
  <text x="302" y="276" font-size="11" fill="var(--svg-green)" text-anchor="middle">a+δ</text>
  <circle cx="260" cy="260" r="3" fill="var(--svg-surface)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="415" y="72" font-size="12" fill="var(--svg-accent)" text-anchor="middle">y = f(x)</text>
  <!-- Right panel: Quantifier game steps -->
  <rect x="502" y="20" width="238" height="280" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="621" y="48" font-size="14" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">量词博弈顺序（不可交换）</text>
  <rect x="518" y="64" width="206" height="60" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="621" y="86" font-size="12" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">第 1 步：∀ε &gt; 0</text>
  <text x="621" y="108" font-size="12" fill="var(--svg-ink)" text-anchor="middle">挑战者先给任意精度红带</text>
  <line x1="621" y1="124" x2="621" y2="142" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr-ink)"/>
  <rect x="518" y="144" width="206" height="60" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="621" y="166" font-size="12" font-weight="bold" fill="var(--svg-green)" text-anchor="middle">第 2 步：∃δ(ε) &gt; 0</text>
  <text x="621" y="188" font-size="12" fill="var(--svg-ink)" text-anchor="middle">防守者按 ε 收紧绿带半径</text>
  <line x1="621" y1="204" x2="621" y2="222" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#arr-ink)"/>
  <rect x="518" y="224" width="206" height="60" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="621" y="246" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">第 3 步：0 &lt; |x−a| &lt; δ</text>
  <text x="621" y="268" font-size="12" fill="var(--svg-ink)" text-anchor="middle">曲线全部锁在蓝色安全框内</text>
</svg>
```

> [!IMPORTANT]
> 定义中有两个极易忽视的细节：
> 1. **为什么写 $0 < |x - a| < \delta$ 而不是 $|x - a| < \delta$？** 左侧严格大于 $0$ 表示刻意挖掉 $x = a$ 这一点。因此极限完全不依赖 $f(a)$ 的取值，哪怕 $f(a)$ 无定义或跳到天上也不影响结果。
> 2. **为什么 $\forall\varepsilon$ 必须写在 $\exists\delta$ 之前？** 如果错误地交换成 $\exists\delta>0,\ \forall\varepsilon>0,\ 0<|x-a|<\delta \implies |f(x)-L|<\varepsilon$，这意味着在某个固定邻域内 $|f(x)-L|$ 比**所有**正数都小，于是 $f(x)$ 在该去心邻域内只能恒等于常数 $L$！就连最温顺的 $f(x)=x$ 在 $x\to 0$ 处都无法满足这个错误定义。

对于数列 $\{a_n\}$ 当 $n\to\infty$ 的极限，博弈结构完全一致，只是把“靠近 $a$”换成“足够靠后”，称作 **$\varepsilon$-$N$ 定义**：

$$
\lim_{n\to\infty} a_n = L \iff \forall \varepsilon > 0,\ \exists N \in \mathbb{N},\ \forall n > N:\ |a_n - L| < \varepsilon
$$

类似地，函数还有单侧极限：左极限 $\lim_{x\to a^-} f(x)=L$ 要求 $a-\delta < x < a$；右极限 $\lim_{x\to a^+} f(x)=L$ 要求 $a < x < a+\delta$。容易验证：**双侧极限存在且等于 $L$ 的充要条件是左极限与右极限均存在且都等于 $L$。**

## 三个完整的 $\varepsilon$-$\delta$ 证明算例

写 $\varepsilon$-$\delta$ 证明的标准心法是**先在草稿纸上从目标 $|f(x)-L|<\varepsilon$ 倒推出 $|x-a|$ 需要多小，再按严格的正向顺序落笔**。下面用难度递增的三类函数演示。

### 算例一：线性函数 $\lim_{x\to 2}(3x - 2) = 4$

**草稿分析**：目标 $|(3x-2) - 4| = |3x - 6| = 3|x - 2| < \varepsilon$，只要 $|x - 2| < \varepsilon / 3$。

**正式证明**：任取 $\varepsilon > 0$，取 $\delta = \dfrac{\varepsilon}{3} > 0$。当 $0 < |x - 2| < \delta$ 时，有：

$$
|(3x - 2) - 4| = 3|x - 2| < 3 \cdot \frac{\varepsilon}{3} = \varepsilon
$$

由定义， $\lim_{x\to 2}(3x - 2) = 4$ 证毕。

### 算例二：二次函数 $\lim_{x\to 2} x^2 = 4$

线性函数之所以轻松，是因为斜率恒定。到了 $x^2$，偏差是 $|x^2 - 4| = |x + 2|\,|x - 2|$，因子 $|x+2|$ 会随 $x$ 变化。怎么办？**先给 $\delta$ 上一道“安全锁” $\delta \le 1$，把 $x$ 关在局部有界的笼子里！**

**草稿分析**：若先强制 $|x - 2| < 1$，则 $1 < x < 3$，于是 $|x + 2| < 5$。此时 $|x^2 - 4| = |x + 2|\,|x - 2| < 5|x - 2|$。要使它小于 $\varepsilon$，只需再要求 $|x - 2| < \varepsilon / 5$。两个条件同时满足的办法就是取最小值。

**正式证明**：任取 $\varepsilon > 0$，令 $\delta = \min\!\left(1,\ \dfrac{\varepsilon}{5}\right) > 0$。当 $0 < |x - 2| < \delta$ 时，一方面 $|x - 2| < 1$ 蕴含 $1 < x < 3$，故 $|x + 2| < 5$；另一方面 $|x - 2| < \varepsilon / 5$。两式结合：

$$
|x^2 - 4| = |x + 2|\,|x - 2| < 5 \cdot \frac{\varepsilon}{5} = \varepsilon
$$

例如挑战者给出 $\varepsilon = 0.01$，我们取 $\delta = \min(1, 0.002) = 0.002$；检验端点 $x = 2.002$ 时 $|2.002^2 - 4| = 0.008004 < 0.01$，防守成功。

### 算例三：分式函数 $\lim_{x\to 2}\frac{1}{x} = \frac{1}{2}$

分式的新麻烦在于分母不能离 $0$ 太近。如果 $\delta$ 放得太大，区间 $(2-\delta, 2+\delta)$ 就会罩住奇点 $x=0$。安全锁同样有效。

**正式证明**：任取 $\varepsilon > 0$，先锁 $\delta \le 1$，则 $0 < |x - 2| < 1 \implies 1 < x < 3 \implies |x| > 1$。此时误差满足：

$$
\left|\frac{1}{x} - \frac{1}{2}\right| = \frac{|2 - x|}{2|x|} < \frac{|x - 2|}{2 \cdot 1} = \frac{|x - 2|}{2}
$$

因此取 $\delta = \min(1,\ 2\varepsilon) > 0$。当 $0 < |x - 2| < \delta$ 时，既有 $|x| > 1$ 又有 $|x - 2| < 2\varepsilon$，于是：

$$
\left|\frac{1}{x} - \frac{1}{2}\right| = \frac{|x - 2|}{2|x|} < \frac{2\varepsilon}{2} = \varepsilon
$$

> [!TIP]
> 遇到分式时，通用锁法是把 $\delta$ 先限制在 $\dfrac{|a|}{2}$ 以内（当 $a\ne 0$ 时），由反三角不等式立刻保证 $|x| > \dfrac{|a|}{2} > 0$，彻底隔绝零点风险。

## 极限的基本性质与四则运算法则

在运用极限计算之前，我们必须用 $\varepsilon$-$\delta$ 验证极限体系自身不会自相矛盾。设 $\lim_{x\to a} f(x) = L$ 且 $\lim_{x\to a} g(x) = M$，以下结论均成立。

### 唯一性与局部有界性

**唯一性**：极限若存在必唯一。用反证法：设同时有极限 $L_1 \ne L_2$，取 $\varepsilon = \dfrac{|L_1 - L_2|}{2} > 0$。分别存在 $\delta_1, \delta_2$ 使对应去心邻域内 $|f(x)-L_1|<\varepsilon$ 与 $|f(x)-L_2|<\varepsilon$。取 $\delta = \min(\delta_1, \delta_2)$，在 $0 < |x-a| < \delta$ 内任取一点 $x_0$，由三角不等式：

$$
|L_1 - L_2| \le |L_1 - f(x_0)| + |f(x_0) - L_2| < \varepsilon + \varepsilon = |L_1 - L_2|
$$

得出 $|L_1 - L_2| < |L_1 - L_2|$ 的荒谬结论，故 $L_1 = L_2$。

**局部有界性**：取 $\varepsilon = 1$，必存在 $\delta_0 > 0$，当 $0 < |x - a| < \delta_0$ 时 $|f(x) - L| < 1$，从而 $|f(x)| \le |f(x) - L| + |L| < 1 + |L|$。这个界 $K = 1 + |L|$ 在乘法证明中至关重要。

### 加法与乘法法则的完整证明

**加法法则**：$\lim_{x\to a}[f(x)+g(x)] = L + M$。任取 $\varepsilon > 0$，分别用 $\varepsilon / 2$ 作用于 $f$ 和 $g$，得到 $\delta_1, \delta_2 > 0$。取 $\delta = \min(\delta_1, \delta_2)$，当 $0 < |x - a| < \delta$ 时：

$$
|[f(x)+g(x)] - (L+M)| \le |f(x)-L| + |g(x)-M| < \frac{\varepsilon}{2} + \frac{\varepsilon}{2} = \varepsilon
$$

**乘法法则**：$\lim_{x\to a}[f(x)g(x)] = LM$。核心技巧是**插入交叉项 $-f(x)M + f(x)M$**：

$$
|f(x)g(x) - LM| = |f(x)(g(x)-M) + M(f(x)-L)| \le |f(x)|\,|g(x)-M| + |M|\,|f(x)-L|
$$

利用局部有界性，存在 $\delta_0 > 0$ 使 $0 < |x-a| < \delta_0$ 时 $|f(x)| < |L| + 1$。任取 $\varepsilon > 0$：

- 存在 $\delta_1 > 0$ 使 $|g(x) - M| < \dfrac{\varepsilon}{2(|L|+1)}$；
- 存在 $\delta_2 > 0$ 使 $|f(x) - L| < \dfrac{\varepsilon}{2(|M|+1)}$（分母加 $1$ 是为了避免 $M=0$ 时除零！）。

取 $\delta = \min(\delta_0, \delta_1, \delta_2)$，则 $0 < |x-a| < \delta$ 时：

$$
|f(x)g(x) - LM| < (|L|+1)\frac{\varepsilon}{2(|L|+1)} + |M|\frac{\varepsilon}{2(|M|+1)} < \frac{\varepsilon}{2} + \frac{\varepsilon}{2} = \varepsilon
$$

商法则 $\lim_{x\to a}\frac{f(x)}{g(x)} = \frac{L}{M}$（要求 $M\ne 0$）则可先用类似分式算例的技巧证明 $\lim_{x\to a}\frac{1}{g(x)} = \frac{1}{M}$，再与乘法法则合并。

## 夹逼定理与两个重要极限

当四则运算遭遇 $\frac{0}{0}$ 或 $1^\infty$ 型未定式时，我们需要两把强力武器：**夹逼定理（Squeeze Theorem）**与**单调有界原理**。

**夹逼定理**：若在 $a$ 的某去心邻域内恒有 $g(x) \le f(x) \le h(x)$，且 $\lim_{x\to a} g(x) = \lim_{x\to a} h(x) = L$，则 $\lim_{x\to a} f(x) = L$。证明只需一行：取 $\delta$ 使两侧同时满足 $L - \varepsilon < g(x)$ 且 $h(x) < L + \varepsilon$，便有 $L - \varepsilon < g(x) \le f(x) \le h(x) < L + \varepsilon$。

### 第一重要极限：$\lim_{x\to 0}\frac{\sin x}{x} = 1$

注意此处的 $x$ **必须用弧度制（radian）**。考虑单位圆（半径 $r = 1$）第一象限中圆心角为 $x \in \left(0, \frac{\pi}{2}\right)$ 的几何图形，如图所示，三个区域的包含关系给出严格的面积不等式。

```svg
<!-- caption: 图 1-2：单位圆第一象限面积夹逼图：△OAB ⊂ 扇形 OAB ⊂ △OAT，推导 cos x < sin x / x < 1 -->
<svg viewBox="0 0 760 290" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-k" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="290" rx="10" fill="var(--svg-bg)"/>
  <!-- Left: Unit circle diagram -->
  <rect x="20" y="18" width="380" height="254" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <!-- Outer right triangle OAT: O(75,232), A(255,232), T(255,70) -->
  <polygon points="75,232 255,232 255,70" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3" stroke-dasharray="4,3"/>
  <!-- Sector OAB: radius=180, angle≈42 deg -> cos=0.743 (133.8), sin=0.669 (120.4) -> B(208.8, 111.6) -->
  <path d="M 75,232 L 255,232 A 180,180 0 0,0 208.8,111.6 Z" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <!-- Inner triangle OAB -->
  <polygon points="75,232 255,232 208.8,111.6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <!-- Extended circle arc faint -->
  <path d="M 208.8,111.6 A 180,180 0 0,0 75,52" fill="none" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>
  <!-- Axes -->
  <line x1="55" y1="232" x2="345" y2="232" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr-k)"/>
  <line x1="75" y1="252" x2="75" y2="34" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#arr-k)"/>
  <!-- Perpendicular BH: H(208.8, 232) -->
  <line x1="208.8" y1="111.6" x2="208.8" y2="232" stroke="var(--svg-teal)" stroke-width="1.8" stroke-dasharray="4,3"/>
  <!-- Ray OT -->
  <line x1="75" y1="232" x2="255" y2="70" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <!-- Vertical tangent AT -->
  <line x1="255" y1="232" x2="255" y2="70" stroke="var(--svg-rose)" stroke-width="2"/>
  <!-- Angle arc -->
  <path d="M 118,232 A 43,43 0 0,0 107,203" fill="none" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <text x="128" y="218" font-size="13" font-weight="bold" fill="var(--svg-amber)" text-anchor="start">x</text>
  <!-- Points -->
  <circle cx="75" cy="232" r="3.5" fill="var(--svg-ink)"/>
  <circle cx="255" cy="232" r="3.5" fill="var(--svg-ink)"/>
  <circle cx="208.8" cy="111.6" r="3.5" fill="var(--svg-accent)"/>
  <circle cx="255" cy="70" r="3.5" fill="var(--svg-rose)"/>
  <!-- Labels -->
  <text x="64" y="248" font-size="12" fill="var(--svg-ink)" text-anchor="end">O(0,0)</text>
  <text x="255" y="250" font-size="12" fill="var(--svg-ink)" text-anchor="middle">A(1,0)</text>
  <text x="208" y="250" font-size="11" fill="var(--svg-teal)" text-anchor="middle">H</text>
  <text x="196" y="104" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="end">B(cos x, sin x)</text>
  <text x="263" y="72" font-size="12" font-weight="bold" fill="var(--svg-rose)" text-anchor="start">T(1, tan x)</text>
  <text x="199" y="176" font-size="12" fill="var(--svg-teal)" text-anchor="end">sin x</text>
  <text x="262" y="156" font-size="12" fill="var(--svg-rose)" text-anchor="start">tan x</text>
  <text x="165" y="224" font-size="11" fill="var(--svg-muted)" text-anchor="middle">r = 1</text>
  <!-- Right: Area inequality chain -->
  <rect x="420" y="18" width="320" height="254" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="580" y="46" font-size="14" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">面积包含关系（0 &lt; x &lt; π/2）</text>
  <rect x="440" y="64" width="280" height="44" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="580" y="90" font-size="13" fill="var(--svg-ink)" text-anchor="middle">S(△OAB) = ½ · 1 · sin x</text>
  <text x="580" y="123" font-size="12" fill="var(--svg-muted)" text-anchor="middle">&lt;</text>
  <rect x="440" y="130" width="280" height="44" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="580" y="156" font-size="13" fill="var(--svg-ink)" text-anchor="middle">S(扇形 OAB) = ½ · 1² · x</text>
  <text x="580" y="189" font-size="12" fill="var(--svg-muted)" text-anchor="middle">&lt;</text>
  <rect x="440" y="196" width="280" height="44" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="580" y="222" font-size="13" fill="var(--svg-ink)" text-anchor="middle">S(△OAT) = ½ · 1 · tan x</text>
  <text x="580" y="259" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">⇒ cos x &lt; sin x / x &lt; 1</text>
</svg>
```

对 $x \in \left(0, \frac{\pi}{2}\right)$，面积大小满足：

$$
\frac{1}{2}\sin x < \frac{1}{2}x < \frac{1}{2}\tan x = \frac{\sin x}{2\cos x}
$$

由于 $\sin x > 0$，各项同乘 $\dfrac{2}{\sin x}$ 得 $1 < \dfrac{x}{\sin x} < \dfrac{1}{\cos x}$，全部取倒数并翻转不等号：

$$
\cos x < \frac{\sin x}{x} < 1
$$

因为 $\cos x$、$\dfrac{\sin x}{x}$ 均为偶函数，这个不等式对 $x \in \left(-\frac{\pi}{2}, 0\right)$ 同样成立！接下来还需证明 $\lim_{x\to 0}\cos x = 1$：利用弦长小于弧长（线段 $AB$ 长度小于圆弧 $AB$ 长度）知 $0 \le |\sin x| \le |x|$，从而：

$$
0 \le 1 - \cos x = 2\sin^2\frac{x}{2} \le 2\left(\frac{x}{2}\right)^2 = \frac{x^2}{2} \xrightarrow{x\to 0} 0
$$

由夹逼定理，左右两端极限均为 $1$，故 $\lim_{x\to 0}\dfrac{\sin x}{x} = 1$。这没有使用任何循环论证（对比常见错误：用洛必达法则求它，但 $\sin x$ 的导数公式本身就依赖这个极限！）。

顺带还能直接推出常用的余弦推论：

$$
\lim_{x\to 0}\frac{1 - \cos x}{x^2} = \lim_{x\to 0}\frac{2\sin^2(x/2)}{4(x/2)^2} = \frac{1}{2}\left(\lim_{x\to 0}\frac{\sin(x/2)}{x/2}\right)^2 = \frac{1}{2}
$$

### 第二重要极限：$\lim_{n\to\infty}\left(1 + \frac{1}{n}\right)^n = e$

假设银行年利率 $100\%$，每年复利 $n$ 次，年底本息和就是 $a_n = \left(1 + \frac{1}{n}\right)^n$。我们将证明数列 $\{a_n\}$ **严格单调递增且有上界**，根据实数完备性的单调有界定理（第二章详述），它必收敛于某个确定的无理数，记作 $e \approx 2.718281828459\dots$。

由二项式定理展开 $a_n$：

$$
\begin{aligned}
a_n &= \sum_{k=0}^{n}\binom{n}{k}\frac{1}{n^k} = 1 + 1 + \sum_{k=2}^{n}\frac{1}{k!}\cdot\frac{n(n-1)\cdots(n-k+1)}{n^k} \\
    &= 2 + \sum_{k=2}^{n}\frac{1}{k!}\left(1 - \frac{1}{n}\right)\left(1 - \frac{2}{n}\right)\cdots\left(1 - \frac{k-1}{n}\right)
\end{aligned}
$$

**第一步（单调递增）**：从 $n$ 变到 $n+1$ 时，求和多出了一个正项；同时原有的每一项中，每个因子 $1 - \frac{j}{n}$ 都严格变大为 $1 - \frac{j}{n+1}$。因此 $a_{n+1} > a_n$ 对所有 $n \ge 1$ 成立。

**第二步（有上界）**：每个括号因子都小于 $1$，且当 $k \ge 2$ 时 $k! = 1\cdot 2\cdot 3\cdots k \ge 2^{k-1}$，故：

$$
a_n < 2 + \sum_{k=2}^{n}\frac{1}{k!} \le 2 + \sum_{k=2}^{n}\frac{1}{2^{k-1}} = 2 + \left(1 - \frac{1}{2^{n-1}}\right) < 3
$$

由此知 $2 \le a_n < 3$ 且严格递增，极限 $e \in (2, 3]$ 必然存在。进一步利用夹逼定理（对任意实数 $x > 1$，取 $n = \lfloor x \rfloor$，满足 $\left(1 + \frac{1}{n+1}\right)^n \le \left(1 + \frac{1}{x}\right)^x \le \left(1 + \frac{1}{n}\right)^{n+1}$）以及负无穷变量代换 $x = -t$，可将其推广到连续实变量：

$$
\lim_{x\to\infty}\left(1 + \frac{1}{x}\right)^x = e, \qquad \lim_{h\to 0}(1 + h)^{1/h} = e
$$

## 无穷小的阶与等价替换陷阱

若 $\lim_{x\to a}\alpha(x) = 0$，称 $\alpha(x)$ 为 $x\to a$ 时的**无穷小**。设 $\alpha,\beta$ 都是无穷小且 $\beta$ 在去心邻域内非零，通过比值 $\lim \frac{\alpha}{\beta}$ 比较衰减快慢：

| 极限值 $\lim_{x\to a}\frac{\alpha(x)}{\beta(x)}$ | 记号与名称 | 含义示例（$x\to 0$） |
| :--- | :--- | :--- |
| $0$ | $\alpha = o(\beta)$，高阶无穷小 | $x^2 = o(x)$ |
| $c \ne 0$ | 同阶无穷小 | $3\sin x$ 与 $x$ |
| $1$ | $\alpha \sim \beta$，等价无穷小 | $\sin x \sim x$，$\tan x \sim x$，$1-\cos x \sim \frac{x^2}{2}$ |
| $\infty$ | 低阶无穷小 | $x$ 比 $x^2$ 低阶 |

等价无穷小在**纯乘除因子**中可以安全替换，因为 $\frac{\alpha}{\beta} = \frac{\alpha}{\alpha_1}\cdot\frac{\alpha_1}{\beta_1}\cdot\frac{\beta_1}{\beta}$，两侧比值极限都是 $1$。

### 为什么加减运算里等价替换会致命？

考虑经典例题 $\lim_{x\to 0}\dfrac{\tan x - \sin x}{x^3}$。如果贸然将 $\tan x \sim x$ 与 $\sin x \sim x$ 直接代换，分子变成 $x - x = 0$，得出错误答案 $0$！

**根因在于领头项相互抵消后，决定极限的恰恰是被你扔掉的次高阶项！** 把等价关系写成带余项的严格形式：

$$
\tan x = x + \frac{x^3}{3} + o(x^3), \qquad \sin x = x - \frac{x^3}{6} + o(x^3)
$$

（第五章泰勒展开会证明这两个式子。）现在再相减，一阶项 $x$ 抵消了，但三阶项稳稳浮现：

$$
\lim_{x\to 0}\frac{\tan x - \sin x}{x^3} = \lim_{x\to 0}\frac{\frac{1}{2}x^3 + o(x^3)}{x^3} = \frac{1}{2}
$$

也可以不用泰勒，直接做因式分解把减法变成乘法，再安全替换：

$$
\frac{\tan x - \sin x}{x^3} = \frac{\sin x}{\cos x}\cdot\frac{1 - \cos x}{x^3} = \frac{1}{\cos x}\cdot\frac{\sin x}{x}\cdot\frac{1 - \cos x}{x^2} \xrightarrow{x\to 0} 1 \cdot 1 \cdot \frac{1}{2} = \frac{1}{2}
$$

记住这条铁律：**当 $\alpha_1 \sim \alpha, \beta_1 \sim \beta$ 且 $\lim \frac{\alpha_1}{\beta_1} \ne 1$ 时，加减替换 $\alpha - \beta \sim \alpha_1 - \beta_1$ 才安全；一旦比值趋近于 $1$，主项抵消，必须保留更高阶项或因式分解！**

## Python 数值验证与浮点抵消预警

在计算机中用 IEEE-754 双精度浮点数（约 $15\sim 17$ 位十进制有效数字）验证极限时，不仅能直观印证收敛速度，还能亲眼目睹一个惊人的工程现象：**灾难性抵消（Catastrophic Cancellation）**。

```python
import math

print("=== 重要极限与等价替换数值验证 ===")
for h in [5e-1, 1e-1, 1e-2, 1e-3, 1e-4, 1e-6, 1e-8]:
    s_over_h = math.sin(h) / h
    e_approx = (1.0 + h) ** (1.0 / h)
    # 朴素公式直接相减 1 - cos(h)，小 h 下会遭遇浮点抵消
    cos_naive = (1.0 - math.cos(h)) / (h * h)
    print(
        f"h={h:.0e}  sin(h)/h={s_over_h:.12f}  "
        f"(1+h)^(1/h)={e_approx:.10f}  (1-cos h)/h^2={cos_naive:.10f}"
    )

print("\n=== 加减抵消极限 (tan x - sin x) / x^3 ===")
for x in [0.1, 0.01, 0.001, 1e-4, 1e-5]:
    val = (math.tan(x) - math.sin(x)) / (x ** 3)
    print(f"x={x:<7g}  value={val:.10f}")
```

运行后得到如下输出：

```text
=== 重要极限与等价替换数值验证 ===
h=5e-01  sin(h)/h=0.958851077208  (1+h)^(1/h)=2.2500000000  (1-cos h)/h^2=0.4896697524
h=1e-01  sin(h)/h=0.998334166468  (1+h)^(1/h)=2.5937424601  (1-cos h)/h^2=0.4995834722
h=1e-02  sin(h)/h=0.999983333417  (1+h)^(1/h)=2.7048138294  (1-cos h)/h^2=0.4999958333
h=1e-03  sin(h)/h=0.999999833333  (1+h)^(1/h)=2.7169239322  (1-cos h)/h^2=0.4999999583
h=1e-04  sin(h)/h=0.999999998333  (1+h)^(1/h)=2.7181459268  (1-cos h)/h^2=0.4999999970
h=1e-06  sin(h)/h=1.000000000000  (1+h)^(1/h)=2.7182804691  (1-cos h)/h^2=0.5000444503
h=1e-08  sin(h)/h=1.000000000000  (1+h)^(1/h)=2.7182817983  (1-cos h)/h^2=0.0000000000

=== 加减抵消极限 (tan x - sin x) / x^3 ===
x=0.1      value=0.5012554386
x=0.01     value=0.5000125005
x=0.001    value=0.5000001251
x=0.0001   value=0.4999999980
x=1e-05    value=0.5000001606
```

盯着最后两行：当 $h = 10^{-8}$ 时，$\cos(h) = 1 - \frac{10^{-16}}{2} \approx 1 - 5\times 10^{-17}$，而 float64 在 $1.0$ 附近的最小间隔（机器精度 $\epsilon_{\mathrm{mach}}$）是 $2^{-52} \approx 2.22\times 10^{-16}$！于是 `math.cos(1e-8)` 被直接舍入为 `1.0`，分子 `1.0 - 1.0` 彻底坍缩成 `0.0`。**数值上修复的方法就是用半角恒等式改写**：`2 * math.sin(h / 2) ** 2 / (h * h)`，完全避开两个相近数相减。

同样地，`(tan x - sin x) / x^3` 在 `x=1e-5` 时精度反而开始变差（从 `0.4999999980` 退化成 `0.5000001606`），也是因为 $\tan x$ 与 $\sin x$ 前 10 位有效数字完全相同，相减损失了 10 位精度。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 算 $\lim_{x\to 0}\frac{\sin x^\circ}{x}$ 得到 $1$ | 误将角度制当作弧度制代入第一重要极限 | 换算为弧度 $\sin(\frac{\pi}{180}x)$，真实极限是 $\frac{\pi}{180}$ |
| 对 $\frac{e^x - 1 - x}{x^2}$ 或 $\frac{\tan x - \sin x}{x^3}$ 替换得到 $0$ | 在主项相消的加减运算中滥用等价无穷小 | 展开到首个不抵消的高阶项，或因式分解化为乘积形式 |
| 拆分 $\lim_{x\to\infty}(\sqrt{x^2+x}-x)$ 为 $\infty-\infty$ | 四则运算法则要求每个子极限均有限存在 | 先分子有理化：$\frac{x}{\sqrt{x^2+x}+x} \to \frac{1}{2}$ |
| $\varepsilon$-$\delta$ 证明中直接写 $\delta = \frac{\varepsilon}{|x+2|}$ | $\delta$ 只能依赖 $\varepsilon$ 和 $a$，绝不能包含变量 $x$ | 先加安全锁 $\delta \le 1$ 将 $|x+2|$ 放缩为常数上界，再取 $\min$ |
| 代码中算 $\frac{1-\cos h}{h^2}$ 在极小 $h$ 处归零 | IEEE-754 双精度舍入导致相近数相减有效位清零 | 代数重写为 $\frac{2\sin^2(h/2)}{h^2}$ |

## 本章小结

本章用 $\varepsilon$-$\delta$ 量词博弈终结了“无穷小幽灵”的逻辑隐患，确立了微积分最底层的严格语言。核心要点如下：

- 极限只取决于去心邻域 $0 < |x-a| < \delta$ 内的行为，量词顺序 $\forall\varepsilon\exists\delta$ 不可颠倒。
- 证明非恒定斜率函数的极限时，通过局部锁 $\delta \le c$ 把变化因子与奇点全部隔离。
- 几何面积夹逼给出了 $\lim_{x\to 0}\frac{\sin x}{x}=1$，二项式单调有界给出了自然常数 $e$ 的严格定义。
- 等价无穷小替换和浮点相减运算有着同一个“敌人”——领头项抵消导致有效信息丢失。

下一章我们将把极限推进一步：当极限值恰等于函数值 $f(a)$ 时，函数便获得了**连续性**；而为了证明连续函数“不会凭空跳过中间值”，我们将正式触碰实数系最深层的基石——**完备性**。

## 动手练习与思考题

**练习 1**：用严格的 $\varepsilon$-$\delta$ 定义证明 $\lim_{x\to 3}(x^2 - 2x) = 3$。

<details>
<summary>参考答案与解题思路</summary>

先在草稿上分解误差：

$$
|(x^2 - 2x) - 3| = |x^2 - 2x - 3| = |x + 1|\,|x - 3|
$$

加安全锁 $|x - 3| < 1$，则 $2 < x < 4$，于是 $3 < x + 1 < 5$，故 $|x + 1| < 5$。

正式证明：任取 $\varepsilon > 0$，令 $\delta = \min\!\left(1,\ \dfrac{\varepsilon}{5}\right) > 0$。当 $0 < |x - 3| < \delta$ 时，既有 $|x - 3| < 1$ 推得 $|x + 1| < 5$，又有 $|x - 3| < \dfrac{\varepsilon}{5}$。因此：

$$
|(x^2 - 2x) - 3| = |x + 1|\,|x - 3| < 5 \cdot \frac{\varepsilon}{5} = \varepsilon
$$

证毕。

</details>

**练习 2**：利用夹逼定理或重要极限，计算 $\lim_{x\to 0} \dfrac{\cos x - \cos(3x)}{x^2}$，并说明为何不能把 $\cos x$ 和 $\cos(3x)$ 直接都换成 $1$。

<details>
<summary>参考答案与解题思路</summary>

若直接替换会变成 $\frac{1-1}{x^2}=0$，属于主项相消误用。正确做法是用和差化积公式或补减 $1$ 拆成两个极限：

$$
\frac{\cos x - \cos(3x)}{x^2} = \frac{1 - \cos(3x)}{x^2} - \frac{1 - \cos x}{x^2} = 9 \cdot \frac{1 - \cos(3x)}{(3x)^2} - \frac{1 - \cos x}{x^2}
$$

由于 $\lim_{u\to 0}\dfrac{1-\cos u}{u^2} = \dfrac{1}{2}$，由加法法则得：

$$
\lim_{x\to 0}\frac{\cos x - \cos(3x)}{x^2} = 9 \cdot \frac{1}{2} - \frac{1}{2} = 4
$$

也可验证和差化积：$\cos x - \cos 3x = 2\sin(2x)\sin x \sim 2(2x)(x) = 4x^2$，结果一致。

</details>

**练习 3**：判断 $\lim_{n\to\infty}\left(\dfrac{n+3}{n-1}\right)^{2n}$ 的值，并给出完整推导步骤。

<details>
<summary>参考答案与解题思路</summary>

这是典型的 $1^\infty$ 型极限，把它化为第二重要极限的标准结构 $\left(1 + \frac{1}{u}\right)^u$：

$$
\frac{n+3}{n-1} = 1 + \frac{4}{n-1}
$$

将指数改写为 $\dfrac{n-1}{4}\cdot\dfrac{8n}{n-1}$：

$$
\left(1 + \frac{4}{n-1}\right)^{2n} = \left[\left(1 + \frac{4}{n-1}\right)^{\frac{n-1}{4}}\right]^{\frac{8n}{n-1}}
$$

令 $u = \dfrac{n-1}{4}$，当 $n\to\infty$ 时 $u\to +\infty$，底数括号内收敛于 $e$；同时指数 $\dfrac{8n}{n-1} = \dfrac{8}{1-1/n} \to 8$。故原极限等于 $e^8$。

</details>

**练习 4（思考题）**：用 $\varepsilon$-$\delta$ 语言写出命题“$\lim_{x\to a} f(x) = L$ **不成立**”的逻辑否定，并据此严格证明 $\lim_{x\to 0}\sin\!\left(\frac{1}{x}\right)$ 不存在。

<details>
<summary>参考答案与解题思路</summary>

否定全称与存在量词并翻转，得：

$$
\exists \varepsilon_0 > 0,\ \forall \delta > 0,\ \exists x:\ 0 < |x - a| < \delta \ \text{且}\ |f(x) - L| \ge \varepsilon_0
$$

反证：假设存在极限 $L \in \mathbb{R}$。取 $\varepsilon_0 = \dfrac{1}{2}$。对任意 $\delta > 0$，总可选足够大的正整数 $k$，使得：

$$
x_1 = \frac{1}{2k\pi + \pi/2} \in (0, \delta), \qquad x_2 = \frac{1}{2k\pi + 3\pi/2} \in (0, \delta)
$$

此时 $f(x_1) = 1$ 而 $f(x_2) = -1$。由三角不等式：

$$
2 = |f(x_1) - f(x_2)| \le |f(x_1) - L| + |f(x_2) - L|
$$

所以 $|f(x_1) - L|$ 与 $|f(x_2) - L|$ 中至少有一个 $\ge 1 > \frac{1}{2} = \varepsilon_0$，与极限定义矛盾。因此极限不存在。

</details>
