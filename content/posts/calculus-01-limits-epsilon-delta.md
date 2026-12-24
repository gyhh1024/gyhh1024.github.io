---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 1
series_title: 微积分
tags: [微积分, 极限, epsilon-delta, 数学基础]
title: 微积分 01 · 极限的严格定义与计算
summary: 用程序员听得懂的语言讲极限：把 ε-δ 当成误差验收标准，把夹逼当成上下界夹紧；配 Python 数值验证、浮点抵消排查、面试速查与 20 分钟实战，学完能判断极限怎么算、代码为什么算不准。
---

## 本章目标与前置知识

极限是导数、积分和数值迭代的共同地基。本章不要求你成为数学系学生：把 ε-δ 当成一份“误差验收标准”，把夹逼定理当成“上下界夹紧”，再配 Python 数值实验，你就能判断一个极限该怎么算、代码为什么会算不准。

读完本章，你应当能够：

- 用“给精度、给范围”的验收语言解释极限，并说清 ε-δ 定义里每个量词的作用。
- 独立读懂并复写三类 ε-δ 证明：线性、二次、分式函数在一点处的极限。
- 判断四则运算、夹逼定理、两个重要极限分别适合处理哪类未定式，知道 `sin x / x` 为什么不能用洛必达法则。
- 在 Python 里验证 `sin(h)/h`、`(1+h)**(1/h)`、`(1-cos h)/h²` 等极限，识别并修复浮点灾难性抵消。
- 遇到 0/0 型工程计算时，能选择因式分解、有理化、泰勒展开或稳定化改写，而不是硬代数字。
- 面试被问到 ε-δ 量词顺序、等价无穷小替换条件、浮点误差时，能给出准确且接地气的回答。

前置知识只需高中代数（绝对值不等式、三角恒等式、二项式定理）与基础 Python 语法。如果你习惯了“代入法”算极限，本章会把“差不多就是那个数”的直觉换成一笔可以验收的误差账。

> 阅读建议：主流程读结论、算例和代码即可；标有“数学推导（可选看）”的折叠块是给想深挖证明的读者准备的，第一遍可以跳过，面试前再回来补。

## 程序员视角：这章用在哪

**先说结论：不做算法工程师，极限仍然天天用。** 你写的每一行 `math.sin(x)`、`torch.sigmoid(x)`、`softmax`、交叉熵损失、图形里的旋转矩阵，底层都建立在小量近似和误差控制之上。业务代码里更常见的是“分母趋近于 0”的极限问题：计算相对误差、归一化、复利、点击率平滑，都会碰到 0/0 或 1 的无穷次方。懂极限的人会先把表达式化简或改写，再交给浮点数；不懂的人会在线上得到一个 `nan` 或一个“看起来对”的错误值。

**第二类场景是近似算法的来源。** 图形学用小角度近似 `sin θ ≈ θ` 做快速旋转与法线估计，游戏和音视频引擎用多项式或级数近似指数、三角函数；嵌入式与传感器融合用一阶近似把非线性系统线性化，再交给卡尔曼滤波；性能分析里，你把耗时随数据量增长的趋势看成 n 趋于无穷时的极限，才能判断是 O(n) 还是 O(n log n)。极限不是考试符号，它是“输入很大或很小时，程序会变成什么形状”的语言。

**第三类场景是排错与面试。** 当同事问“为什么这个 loss 在 x 很小时算出来是 0”“为什么残差迭代到后面不动了”，答案往往落在两个地方：主项相减抵消（本章的 `1 - cos h` 就是最小复现），或者精度已经到达机器精度（双精度约 2.22×10⁻¹⁶）。面试里“`sin x / x` 的极限”“ε-δ 的量词顺序”“等价无穷小什么时候能换”几乎是微积分岗位的保留题；答出适用条件和反例，比背结论更能体现工程判断。

- **后端 / 数据**：复利与增长模型、异常检测阈值、置信区间的近似；大量 0/0、∞/∞ 出现在比率指标里。
- **客户端 / 图形 / 音视频**：小角度近似、旋转矩阵、滤波器的稳定系数、插值边界处理。
- **AI / 推荐 / 搜索**：softmax、交叉熵、log-sum-exp、梯度裁剪里的数值稳定问题；本章的抵消陷阱在 ML 里以 `log(1+x)`、`expm1`、`log1p` 的形式反复出现。
- **嵌入式 / 性能**：定点化近似、误差预算、采样率与收敛速度的取舍；先用极限估计量级，再决定算法。
- **可以先跳过的细节**：完整 ε-δ 证明、单调有界证明、二项式展开的每一步。先记住结论、反例和代码表现，需要时再回折叠块补证明。

## 为什么直觉需要 ε-δ 语言

十七世纪末，牛顿与莱布尼茨各自发明了微积分，并用它精准算出了行星轨道与曲线切线。但当时的推理里藏着一个致命的幽灵——“无穷小量”。以 `y = x²` 在 `x = 1` 处的切线为例，人们会写下类似下面这样的差商，并在最后一步把 h 当成 0 扔掉。

贝克莱主教在 1734 年一针见血地发难：在消去 h 的那一步，你把 h 当成**非零的数**做了除数；而在最后得到 2 的那一步，你又把 h 当成**零**直接扔掉。这些“已逝量的幽灵”到底是什么？

直到十九世纪，柯西与魏尔斯特拉斯才彻底驱逐了无穷小幽灵。他们意识到：**我们不需要任何静态的“无限接近”，而只需要一场可以无限重复的误差攻防博弈。**

### 严格定义：一场量词顺序不能颠倒的博弈

设函数 f(x) 在点 a 的某个去心邻域内有定义（即 `0 < |x - a| < r`，r 大于 0）。称当 x 趋近于 a 时 f(x) 的极限为 L，记作 `lim(x→a) f(x) = L`，当且仅当：

$$
\forall \varepsilon > 0,\ \exists \delta > 0,\ \forall x:\ 0 < |x - a| < \delta \implies |f(x) - L| < \varepsilon
$$

把它读成一场两人博弈，立刻变得极其透明：

1. **挑战者先出手**：给出任意小的正数 ε（哪怕是 10⁻¹⁰⁰），在纵轴上划出目标水平带 (L−ε, L+ε)，也就是图 1-1 里的红带。
2. **防守者后应战**：根据挑战者刚刚给出的 ε，在横轴上挑选一个正数 δ（通常依赖 ε，记作 δ(ε)），划出以 a 为中心、挖掉中心点的垂直带 `0 < |x - a| < δ`，即图里的绿带。
3. **胜负判定**：只要绿带内（不含 x = a 本身）**每一个**点 x 对应的函数值 f(x) 全部落入红带内，防守者就赢下这一回合。如果对**任何** ε > 0 防守者都有必胜策略，极限 L 就成立。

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
> 定义里有两个极易忽视的细节：
> 1. **为什么写 `0 < |x - a| < δ` 而不是 `|x - a| < δ`？** 左侧严格大于 0 表示刻意挖掉 x = a 这一点。因此极限完全不依赖 f(a) 的取值，哪怕 f(a) 无定义或跳到天上也不影响结果。这就是可去间断点存在的逻辑空间。
> 2. **为什么 ∀ε 必须写在 ∃δ 之前？** 如果错误地交换成“先存在一个 δ，再对所有 ε”，就意味着在某个固定邻域内误差比**所有**正数都小，于是 f 在该去心邻域内只能恒等于常数 L；连最温顺的 `f(x) = x` 在 x 趋于 0 处都无法满足这个错误定义。量词顺序不是排版问题，而是“谁先出手”的博弈规则。

对于数列 `{a_n}` 当 n 趋于无穷的极限，博弈结构完全一致，只是把“靠近 a”换成“足够靠后”，称作 **ε-N 定义**：

$$
\lim_{n\to\infty} a_n = L \iff \forall \varepsilon > 0,\ \exists N \in \mathbb{N},\ \forall n > N:\ |a_n - L| < \varepsilon
$$

类似地，函数还有单侧极限：左极限要求 x 从 a 的左侧靠近，右极限要求 x 从右侧靠近。容易验证：**双侧极限存在且等于 L 的充要条件是左极限与右极限均存在且都等于 L。** 写分段函数、激活函数或信号处理代码时，单侧极限就是“左值/右值”的连续版本。

## 三个 ε-δ 证明算例：先加安全锁，再报 δ

ε-δ 证明的标准心法只有两步：先在草稿上从目标 `|f(x) - L| < ε` 倒推，看 `|x - a|` 需要多小；再按“任取 ε > 0，取 δ = …”的正向顺序落笔。非线性函数之所以麻烦，是因为误差里会冒出一个随 x 变化的因子。解决办法是先用一道**安全锁**把 x 关进小笼子，把变化因子放缩成常数，再解 ε。

三类函数的处理方式可以记成一张表：

| 函数类型 | 目标 | 误差分解 | 安全锁 | δ 的取法 |
| :--- | :--- | :--- | :--- | :--- |
| 线性 `3x - 2` | 在 `x→2` 处趋于 4 | 3 乘 abs(x − 2) | 不需要 | ε/3 |
| 二次 `x²` | 在 `x→2` 处趋于 4 | abs(x + 2) 乘 abs(x − 2) | abs(x − 2) < 1，于是 abs(x + 2) < 5 | min(1, ε/5) |
| 分式 `1/x` | 在 `x→2` 处趋于 1/2 | abs(x − 2) 除以 2·abs(x) | abs(x − 2) < 1，于是 abs(x) > 1 | min(1, 2ε) |

以二次函数为例，挑战者给出 ε = 0.01，我们取 δ = min(1, 0.002) = 0.002；检验最远的端点 x = 2.002，函数值与 4 的差为 0.008004，确实小于 0.01，验收通过。注意 δ 只能依赖 ε 和 a，**绝不能包含变量 x**；如果写出“δ = ε/|x + 2|”，那等于让防守者偷看挑战者手里的牌，逻辑上不成立。

> [!TIP]
> 分式函数的通用锁法是：当 a ≠ 0 时先把 δ 限制在 `|a|/2` 以内，由反三角不等式立刻保证 `|x| > |a|/2 > 0`，彻底隔绝零点风险；二次函数的通用锁法是先限制 `δ ≤ 1`，把 `|x + a|` 这类因子放缩成常数。

完整的三段草稿与正式证明（线性、二次、分式）放在折叠块里，想学写证明步骤时展开即可；只想理解“安全锁”思路的话，记住上表和“先锁范围、再解 ε”就够了。

<details>
<summary>数学推导（可选看）：三个 ε-δ 证明的草稿、安全锁与正式写法</summary>

#### 算例一：线性函数

求证 `lim(x→2) (3x - 2) = 4`。

**草稿分析**：目标 `|(3x - 2) - 4| = |3x - 6| = 3|x - 2| < ε`，只要 `|x - 2| < ε/3`。

**正式证明**：任取 $\varepsilon > 0$，取 $\delta = \dfrac{\varepsilon}{3} > 0$。当 $0 < |x - 2| < \delta$ 时，有：

$$
|(3x - 2) - 4| = 3|x - 2| < 3 \cdot \frac{\varepsilon}{3} = \varepsilon
$$

由定义，$\lim_{x\to 2}(3x - 2) = 4$ 证毕。

#### 算例二：二次函数

求证 `lim(x→2) x² = 4`。线性函数之所以轻松，是因为斜率恒定。到了 `x²`，偏差是 $|x^2 - 4| = |x + 2|\,|x - 2|$，因子 $|x + 2|$ 会随 $x$ 变化，所以要先给 δ 上一道“安全锁” $\delta \le 1$，把 $x$ 关在局部有界的笼子里。

**草稿分析**：若先强制 $|x - 2| < 1$，则 $1 < x < 3$，于是 $|x + 2| < 5$。此时 $|x^2 - 4| = |x + 2|\,|x - 2| < 5|x - 2|$。要使它小于 $\varepsilon$，只需再要求 $|x - 2| < \varepsilon/5$。两个条件同时满足的办法就是取最小值。

**正式证明**：任取 $\varepsilon > 0$，令 $\delta = \min\!\left(1,\ \dfrac{\varepsilon}{5}\right) > 0$。当 $0 < |x - 2| < \delta$ 时，一方面 $|x - 2| < 1$ 蕴含 $1 < x < 3$，故 $|x + 2| < 5$；另一方面 $|x - 2| < \varepsilon/5$。两式结合：

$$
|x^2 - 4| = |x + 2|\,|x - 2| < 5 \cdot \frac{\varepsilon}{5} = \varepsilon
$$

例如挑战者给出 $\varepsilon = 0.01$，我们取 $\delta = \min(1, 0.002) = 0.002$；检验端点 $x = 2.002$ 时 $|2.002^2 - 4| = 0.008004 < 0.01$，防守成功。

#### 算例三：分式函数

求证 `lim(x→2) 1/x = 1/2`。分式的新麻烦在于分母不能离 0 太近。如果 δ 放得太大，区间 (2−δ, 2+δ) 就会罩住奇点 x = 0。

**正式证明**：任取 $\varepsilon > 0$，先锁 $\delta \le 1$，则 $0 < |x - 2| < 1 \implies 1 < x < 3 \implies |x| > 1$。此时误差满足：

$$
\left|\frac{1}{x} - \frac{1}{2}\right| = \frac{|2 - x|}{2|x|} < \frac{|x - 2|}{2 \cdot 1} = \frac{|x - 2|}{2}
$$

因此取 $\delta = \min(1,\ 2\varepsilon) > 0$。当 $0 < |x - 2| < \delta$ 时，既有 $|x| > 1$ 又有 $|x - 2| < 2\varepsilon$，于是：

$$
\left|\frac{1}{x} - \frac{1}{2}\right| = \frac{|x - 2|}{2|x|} < \frac{2\varepsilon}{2} = \varepsilon
$$

证毕。分式求极限时，先确认分母在去心邻域内不靠近 0；这个习惯在写数值代码时同样重要。

</details>

## 极限的基本性质与四则运算法则

极限存在时，它不会和四则运算打架。设 `lim f = L`、`lim g = M`，则：

$$
\lim_{x\to a}[f(x)\pm g(x)]=L\pm M,\qquad \lim_{x\to a}f(x)g(x)=LM,\qquad \lim_{x\to a}\frac{f(x)}{g(x)}=\frac{L}{M}\ (M\neq 0)
$$

并且极限若存在则唯一；在 a 的去心邻域内有界的函数，其极限存在时也在局部有界。这些结论看似“废话”，但它们是后面把复杂函数拆成简单极限、以及证明链式法则和洛必达法则的合法性来源。

**工程上真正有用的三条推论：**

- **拆分前先验收**：四则运算法则要求每个子极限都**有限存在**。`∞ - ∞` 不能直接拆，要先通分、有理化或提取主项。
- **分母极限非零才能用商法则**：分母趋于 0 时，先化简或改写；直接除下去只会得到 `nan`/`inf`。
- **局部有界性是隐藏前提**：乘法法则证明里要用到“f 在 a 附近有界”。很多“先算一半、再合并”的技巧，只有在该前提成立时才对。

这些性质本身的证明并不神秘，但值得看一遍，因为它是“为什么极限可以拆”的完整交代。展开折叠块可以看到唯一性、局部有界性、加法与乘法法则的完整证明，以及那个避免除以零的小技巧。

<details>
<summary>数学推导（可选看）：唯一性、局部有界性与四则运算法则的完整证明</summary>

设 $\lim_{x\to a} f(x) = L$ 且 $\lim_{x\to a} g(x) = M$。

#### 唯一性

若同时有极限 $L_1 \ne L_2$，取 $\varepsilon = \dfrac{|L_1 - L_2|}{2} > 0$。分别存在 $\delta_1, \delta_2$ 使对应去心邻域内 $|f(x)-L_1|<\varepsilon$ 与 $|f(x)-L_2|<\varepsilon$。取 $\delta = \min(\delta_1, \delta_2)$，在 $0 < |x-a| < \delta$ 内任取一点 $x_0$，由三角不等式：

$$
|L_1 - L_2| \le |L_1 - f(x_0)| + |f(x_0) - L_2| < \varepsilon + \varepsilon = |L_1 - L_2|
$$

得出 $|L_1 - L_2| < |L_1 - L_2|$ 的荒谬结论，故 $L_1 = L_2$。

#### 局部有界性

取 $\varepsilon = 1$，必存在 $\delta_0 > 0$，当 $0 < |x - a| < \delta_0$ 时 $|f(x) - L| < 1$，从而 $|f(x)| \le |f(x) - L| + |L| < 1 + |L|$。这个界 $K = 1 + |L|$ 在乘法证明中至关重要。

#### 加法法则

$\lim_{x\to a}[f(x)+g(x)] = L + M$。任取 $\varepsilon > 0$，分别用 $\varepsilon/2$ 作用于 $f$ 和 $g$，得到 $\delta_1, \delta_2 > 0$。取 $\delta = \min(\delta_1, \delta_2)$，当 $0 < |x - a| < \delta$ 时：

$$
|[f(x)+g(x)] - (L+M)| \le |f(x)-L| + |g(x)-M| < \frac{\varepsilon}{2} + \frac{\varepsilon}{2} = \varepsilon
$$

#### 乘法法则

$\lim_{x\to a}[f(x)g(x)] = LM$。核心技巧是**插入交叉项** $-f(x)M + f(x)M$：

$$
|f(x)g(x) - LM| = |f(x)(g(x)-M) + M(f(x)-L)| \le |f(x)|\,|g(x)-M| + |M|\,|f(x)-L|
$$

利用局部有界性，存在 $\delta_0 > 0$ 使 $0 < |x-a| < \delta_0$ 时 $|f(x)| < |L| + 1$。任取 $\varepsilon > 0$：

- 存在 $\delta_1 > 0$ 使 $|g(x) - M| < \dfrac{\varepsilon}{2(|L|+1)}$；
- 存在 $\delta_2 > 0$ 使 $|f(x) - L| < \dfrac{\varepsilon}{2(|M|+1)}$（分母加 1 是为了避免 $M=0$ 时除零）。

取 $\delta = \min(\delta_0, \delta_1, \delta_2)$，则 $0 < |x-a| < \delta$ 时：

$$
|f(x)g(x) - LM| < (|L|+1)\frac{\varepsilon}{2(|L|+1)} + |M|\frac{\varepsilon}{2(|M|+1)} < \frac{\varepsilon}{2} + \frac{\varepsilon}{2} = \varepsilon
$$

#### 商法则

$\lim_{x\to a}\frac{f(x)}{g(x)} = \frac{L}{M}$（要求 $M\ne 0$）可先用分式算例的技巧证明 $\lim_{x\to a}\frac{1}{g(x)} = \frac{1}{M}$，再与乘法法则合并：先锁邻域使 $|g(x)| > |M|/2$，于是

$$
\left|\frac{1}{g(x)} - \frac{1}{M}\right| = \frac{|g(x) - M|}{|M|\,|g(x)|} < \frac{2}{|M|^2}|g(x) - M|.
$$

</details>

## 夹逼定理与两个重要极限

靠四则运算只能处理“拆开后每块都收敛”的极限。遇到 0/0 或 1 的无穷次方，需要两件工具：**夹逼定理**（用上下界把未知极限夹死）与**单调有界原理**（证明某个数列的极限存在）。

**夹逼定理**：若在 a 的某去心邻域内恒有 `g(x) ≤ f(x) ≤ h(x)`，且 g 与 h 的极限都为 L，则 f 的极限也是 L。工程语言：只要你能找到两条都收敛到 L 的边界曲线，中间那条不管多抖都跑不掉。它也是“数值上下界估计”“误差包络”的数学原型。

### 第一重要极限

弧度制下，当 x 趋于 0 时：

$$
\lim_{x\to 0}\frac{\sin x}{x}=1
$$

这个极限的分子分母都是 0，不能拆；而且它是 `(sin x)' = cos x` 的前提，所以不能用洛必达去证它（循环论证）。几何证明的要点是单位圆里“三角形面积 < 扇形面积 < 外切三角形面积”，得到 `cos x < sin x / x < 1`，再夹逼到 1；完整推导与余弦推论放在折叠块里。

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

> [!WARNING]
> 这里的 x **必须是弧度制**。`math.sin(x)` 接收的也是弧度；如果业务输入是角度，先 `math.radians(deg)`（或乘以 π/180），否则 `sin x / x` 的极限会变成 π/180 而不是 1。

<details>
<summary>数学推导（可选看）：面积夹逼、cos x 趋于 1 与第一重要极限</summary>

**夹逼定理的证明**：任取 $\varepsilon>0$。由 $\lim_{x\to a}g(x)=L$，存在 $\delta_1>0$，当 $0<|x-a|<\delta_1$ 时 $L-\varepsilon<g(x)$；由 $\lim_{x\to a}h(x)=L$，存在 $\delta_2>0$，当 $0<|x-a|<\delta_2$ 时 $h(x)<L+\varepsilon$。取 $\delta=\min(\delta_1,\delta_2)$，则 $0<|x-a|<\delta$ 时：

$$
L-\varepsilon<g(x)\le f(x)\le h(x)<L+\varepsilon
$$

即 $|f(x)-L|<\varepsilon$。

注意此处的 $x$ 必须用弧度制。考虑单位圆（半径 $r = 1$）第一象限中圆心角为 $x \in \left(0, \frac{\pi}{2}\right)$ 的几何图形，三个区域的包含关系给出严格的面积不等式。

对 $x \in \left(0, \frac{\pi}{2}\right)$，面积大小满足：

$$
\frac{1}{2}\sin x < \frac{1}{2}x < \frac{1}{2}\tan x = \frac{\sin x}{2\cos x}
$$

由于 $\sin x > 0$，各项同乘 $\dfrac{2}{\sin x}$ 得 $1 < \dfrac{x}{\sin x} < \dfrac{1}{\cos x}$，全部取倒数并翻转不等号：

$$
\cos x < \frac{\sin x}{x} < 1
$$

因为 $\cos x$、$\dfrac{\sin x}{x}$ 均为偶函数，这个不等式对 $x \in \left(-\frac{\pi}{2}, 0\right)$ 同样成立。接下来还需证明 $\lim_{x\to 0}\cos x = 1$：利用弦长小于弧长（线段 $AB$ 长度小于圆弧 $AB$ 长度）知 $0 \le |\sin x| \le |x|$，从而：

$$
0 \le 1 - \cos x = 2\sin^2\frac{x}{2} \le 2\left(\frac{x}{2}\right)^2 = \frac{x^2}{2} \xrightarrow{x\to 0} 0
$$

由夹逼定理，左右两端极限均为 $1$，故 $\lim_{x\to 0}\dfrac{\sin x}{x} = 1$。这没有使用任何循环论证。

顺带还能直接推出常用的余弦推论：

$$
\lim_{x\to 0}\frac{1 - \cos x}{x^2} = \lim_{x\to 0}\frac{2\sin^2(x/2)}{4(x/2)^2} = \frac{1}{2}\left(\lim_{x\to 0}\frac{\sin(x/2)}{x/2}\right)^2 = \frac{1}{2}
$$

这个式子里的半角改写，正是后面修复浮点抵消的代数依据：$1-\cos x = 2\sin^2(x/2)$。

</details>

### 第二重要极限

假设银行年利率 100%，每年复利 n 次，年底本息和就是 `(1 + 1/n)^n`。这个数列严格单调递增且有上界 3，由单调有界定理必收敛于某个确定的无理数，记作 e ≈ 2.718281828459045：

$$
\lim_{n\to\infty}\left(1+\frac{1}{n}\right)^n = e
$$

用连续变量写就是 `lim(h→0) (1+h)^(1/h) = e`。工程上这条极限最常见的形态是 1 的无穷次方：遇到 `(1 + r/n)^n`、`(1 + x)^(1/x)`、`(1 + 1/u)^u`，先把它改写成 `[(1 + 1/u)^u]` 的形式，再让指数部分单独收敛。二项式展开的单调性、上界与连续推广证明见折叠块。

<details>
<summary>数学推导（可选看）：(1+1/n)^n 的单调有界证明与 e 的连续推广</summary>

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

</details>

## 无穷小的阶与等价替换陷阱

若 `α(x)` 趋于 0，就称它为 x 趋于 a 时的**无穷小**。比较两个无穷小谁更快靠近 0，看它们的比值极限：

| 比值极限 | 说法 | x 趋于 0 时的例子 |
| :--- | :--- | :--- |
| 0 | α 是 β 的高阶无穷小，记作 α = o(β) | x² 比 x 高阶 |
| 非零常数 c | 同阶无穷小 | 3sin x 与 x |
| 1 | 等价无穷小，记作 α ~ β | sin x ~ x，tan x ~ x，1−cos x ~ x²/2 |
| 无穷大 | α 是 β 的低阶无穷小 | x 比 x² 低阶 |

等价无穷小在**纯乘除因子**中可以安全替换，因为比值极限为 1 的因子乘上去不会改变极限。问题出在加减运算：如果两个主项恰好抵消，决定极限的恰恰是被你扔掉的次高阶项。

### 为什么加减运算里等价替换会致命？

经典例题：

$$
\lim_{x\to 0}\frac{\tan x-\sin x}{x^3}
$$

如果贸然把 tan x 与 sin x 都换成 x，分子变成 0，得出错误答案 0。真正答案由首个不抵消的项决定，是 1/2。两种正确做法——因式分解成乘积，或展开到 x³ 项——放在折叠块里。

<details>
<summary>数学推导（可选看）：tan x − sin x 的两种正确算法与领头项抵消</summary>

把等价关系写成带余项的严格形式：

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

</details>

## Python 数值验证与浮点抵消预警

在计算机中用 IEEE-754 双精度浮点数（约 15 到 17 位十进制有效数字）验证极限，不仅能直观印证收敛速度，还能亲眼目睹一个惊人的工程现象：**灾难性抵消（Catastrophic Cancellation）**。下面这段代码同时计算三个常见极限，其中 `(1 - cos(h)) / h²` 故意用了朴素公式。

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

盯着最后两行：当 h = 10⁻⁸ 时，cos(h) 与 1 的差只有约 5×10⁻¹⁷，而 float64 在 1.0 附近的最小间隔（机器精度）是 2.22×10⁻¹⁶。于是 `math.cos(1e-8)` 被直接舍入为 `1.0`，分子 `1.0 - 1.0` 彻底坍缩成 `0.0`。**数值上修复的方法就是用半角恒等式改写**：`2 * math.sin(h/2) ** 2 / (h*h)`，完全避开两个相近数相减。

同样地，`(tan x - sin x) / x³` 在 x = 1e-5 时精度反而开始变差（从 `0.4999999980` 退化成 `0.5000001606`），因为 tan x 与 sin x 的前 10 位有效数字完全相同，相减损失了 10 位精度。下面这段代码把“机器精度、朴素版、稳定版”放在一张表里对比：

```python
import math

print(f"eps_mach = {math.ulp(1.0):.3e}")  # 1.0 附近的最小间隔：2.220e-16

for h in [1e-5, 1e-6, 1e-7, 1e-8, 1e-9]:
    naive = (1.0 - math.cos(h)) / (h * h)
    stable = 2.0 * math.sin(h / 2) ** 2 / (h * h)  # 半角恒等式
    print(f"h={h:.0e}  naive={naive:.10f}  stable={stable:.10f}")

# 预期输出：
# eps_mach = 2.220e-16
# h=1e-05  naive=0.5000000414  stable=0.5000000000
# h=1e-06  naive=0.5000444503  stable=0.5000000000
# h=1e-07  naive=0.4996003611  stable=0.5000000000
# h=1e-08  naive=0.0000000000  stable=0.5000000000
# h=1e-09  naive=0.0000000000  stable=0.5000000000
```

工程上的通用规律是：

- 当 h 足够小，`1 - cos h` 中有效数字会被“约掉”，误差量级约为 `eps_mach / h²`；h 每缩小 10 倍，误差放大约 100 倍。
- 同理，`exp(h) - 1`、`log(1 + x)`、`1 - exp(-x)` 在小量时都应该用稳定函数：Python 标准库提供 `math.expm1`、`math.log1p`，NumPy 有 `np.expm1`、`np.log1p`。
- 数值验证只能“看趋势”，不能替代证明；当你看到数值反常时，先怀疑公式改写和浮点误差，再怀疑数学结论。

## 面试高频与速查

**Q：ε-δ 定义里为什么要求 `0 < |x - a|`？极限和 f(a) 的取值有关系吗？**
A：没有关系。极限只关心 a 的去心邻域，f(a) 可以无定义，也可以取别的值；`lim(x→0) sin x / x = 1` 就是 f(0) 无定义但极限存在的典型。连续性才额外要求极限值等于 f(a)。

**Q：为什么 ∀ε 必须写在 ∃δ 前面？交换了会怎样？**
A：δ 必须根据 ε 来选。交换后变成“存在一个固定邻域，误差小于所有正数”，这迫使 f 在该去心邻域内恒等于 L；连 `f(x) = x` 都不满足。量词顺序决定了谁先出招。

**Q：证明 `lim(x→2) x² = 4` 时，δ = min(1, ε/5) 里的 1 和 5 怎么来的？**
A：1 是安全锁，用来把 `|x + 2|` 放成常数上界 5；ε/5 来自 `5|x - 2| < ε`。δ 取两者的最小值，保证两个条件同时成立。δ 不能含 x，所以不能直接写 ε/|x + 2|。

**Q：sin x / x 的极限为什么不能用洛必达法则？**
A：因为 `(sin x)' = cos x` 的推导本身依赖 `lim sin h / h = 1`（和差化积后出现 `sin(h/2)/(h/2)`）。用洛必达求它会循环论证；应当用单位圆面积夹逼或级数展开。

**Q：`(1 + 1/n)^n` 为什么收敛？e 是怎么定义的？**
A：二项式展开后可以证明数列严格递增且有上界 3，由单调有界定理极限存在，把这个极限定义为 e。工程里遇到 `(1 + r/n)^n`，常用 `exp(r)` 近似，或先化成 `(1 + 1/u)^u` 再用 e。

**Q：等价无穷小什么时候可以替换？tan x − sin x 为什么不能直接换？**
A：纯乘除因子可以换；加减运算中若主项不抵消也能换，但一旦主项相消，被丢掉的次高阶项决定极限。`tan x − sin x` 的一阶项抵消，必须展开到 x³（得 1/2）或因式分解。

**Q：为什么 `1 - cos(1e-8)` 在 Python 里算出来是 0？怎么修？**
A：cos(1e-8) 与 1 的差约为 5×10⁻¹⁷，小于 1.0 附近半个 ulp（约 1.1×10⁻¹⁶），先被舍入成 1.0，相减就得 0。用 `2*sin(h/2)**2` 改写；涉及 exp/log 时用 `expm1`/`log1p`；需要更高精度时用高精度库做参考。

**Q：业务代码里遇到分母趋于 0 的比率，怎么处理？**
A：先判断极限类型（是否 0/0 或 ∞/∞），再因式分解、有理化、取对数、做泰勒展开或稳定化改写；对边界值做显式分支并保证分支两侧连续；用单元测试覆盖极小输入，并用高精度/解析解做对照。

**Q：弧度制和角度制混用会怎样？**
A：`sin x / x → 1` 只在弧度制下成立。若把角度 1° 当成 1 弧度代入，实际算的是 `sin(π/180 · x)/x`，极限是 π/180。Python、NumPy、PyTorch 的三角函数都用弧度，输入角度时先转换。

**一句话记住**

- 极限是验收标准：给任意误差，都能找到对应的范围；δ 只能依赖 ε 与 a。
- 先加安全锁，再解 ε；`min(1, …)` 是证明里的常用套路，`min(1, ε/5)` 背后是 `|x + 2| < 5`。
- 加减看抵消，乘除看等价；`tan x − sin x` 的答案是 1/2 而不是 0。
- 弧度制是 `sin x / x → 1` 的前提，也是所有小角度近似的默认单位。
- 小量相减先改写：`1 - cos h` 用半角，`exp/log` 用 `expm1/log1p`。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 算 `lim sin(x°) / x` 得到 1 | 误将角度制当作弧度制代入第一重要极限 | 换算为弧度 `sin(πx/180)`，真实极限是 π/180；代码入口统一转弧度 |
| 对 `(e^x - 1 - x)/x²` 或 `(tan x - sin x)/x³` 替换得到 0 | 在主项相消的加减运算中滥用等价无穷小 | 展开到首个不抵消的高阶项，或因式分解化为乘积形式 |
| 拆分 `lim(√(x²+x) - x)` 为 ∞ − ∞ | 四则运算法则要求每个子极限均有限存在 | 先分子有理化：`x / (√(x²+x) + x)`，极限为 1/2 |
| ε-δ 证明中直接写 δ = ε/abs(x + 2) | δ 只能依赖 ε 和 a，绝不能包含变量 x | 先加安全锁 δ ≤ 1，把 abs(x + 2) 放缩为常数上界，再取 min |
| 代码中算 `(1 - cos h)/h²` 在极小 h 处归零 | IEEE-754 双精度舍入导致相近数相减有效位清零 | 代数重写为 `2sin²(h/2)/h²`；误差量级约 eps_mach/h² |
| 用固定 `eps = 1e-9` 判断分母是否为零 | 绝对阈值不随数据量级变化，大数时过小、小数时过大 | 改用相对容差 `abs(den) <= tol * max(1, scale)`，或按业务量级选阈值 |
| 复利/连续增长直接用 `(1 + r/n) ** n` 且 n 极大 | `r/n` 很小，`1 + r/n` 在浮点下被截断，且 n 过大可能上溢 | 用 `math.exp(n * math.log1p(r / n))`，或当 n 很大时直接用 `math.exp(r)` 近似 |
| 数值上看到 `sin(x)/x` 在 h=1e-8 时等于 1 就断言“精确等于” | float64 只有约 16 位有效数字，误差小于 1e-16 时显示为 1.0 | 把“显示相等”和“数学相等”分开；用误差上界、高精度计算或符号推导确认 |

### 排错命令与定位步骤

先定位“相近数相减”的写法，再做最小复现，最后决定用稳定化改写还是高精度参考。

```bash
# 1) 搜索危险的“1 - cos / 1 - exp / tan - sin”写法（ripgrep 没有时改用 git grep -n）
rg -n "(1\s*-\s*(math\.|np\.|torch\.)?cos|math\.tan\(.*\)\s*-\s*math\.sin)" --type py .

# 2) 检查项目是否已经在用稳定函数（log1p/expm1 是常见修复）
rg -n "log1p|expm1|sin\(h / 2\)|sin\(h/2\)" --type py .

# 3) 最小复现：同一个公式的朴素版与稳定版各算一次
python -c "import math; h=1e-8; print('naive=', (1-math.cos(h))/h**2, 'stable=', 2*math.sin(h/2)**2/h**2)"
# 预期：naive= 0.0 stable= 0.5
```

定位步骤：

1. **抓现象**：记下输入 h（或 x）的量级、公式原样、输出值，以及期望值；确认是“数值不对”还是“数学上就不该存在”。
2. **复现**：把公式单独抽成最小函数，分别计算朴素版与改写版；改变 h 从 1e-1 到 1e-9，看两条曲线在哪里分叉。
3. **量化**：估算误差量级。`1 - cos h` 的舍入误差约 `eps_mach / h²`；若观测误差与之相符，就是抵消，不是公式错。
4. **修复**：用半角恒等式、`expm1`/`log1p`、分子有理化或因式分解；修复后重新跑第 2 步，确认在目标范围内误差小于容差。
5. **防回归**：加单元测试固定边界输入（如 h=1e-8、x=1e-9），断言稳定版输出与期望值之差小于容差；同时保留高精度参考值做对照。

### 工程实践建议

- **默认写稳定形式**：小量附近一律用 `expm1`/`log1p`、半角公式、`hypot`、有理化；不要等线上出问题再改。
- **容差跟量级走**：绝对误差只适合小量级数据；一般用相对误差，或 `abs(a - b) <= atol + rtol * max(abs(a), abs(b))`。
- **对未定式先做符号化简**：能因式分解、约分、取对数、展开的，不要直接代数字。
- **给边界写测试**：每个涉及除法、指数、对数的函数，至少测试 0、极小值、极大值、负数四类输入。
- **把假设写进注释**：例如“h 必须为正”“本函数假设 x 在弧度制下”；后续维护者才知道哪里不能改。

## 实战小任务

### 20 分钟做一个小实验：极限数值验证器

**目标**：写一个 `limit_lab.py`，同时验证 `sin(h)/h`、`(1+h)^(1/h)`、`(1−cos h)/h²` 与 `(tan x−sin x)/x³`，并自动标出“朴素公式从哪个量级开始与稳定公式分叉”。

**步骤**

1. 新建 `limit_lab.py`，把下面的代码粘进去。核心是每个表达式都准备“朴素版”和“稳定版”两条路径。
2. 运行 `python limit_lab.py`，对照“预期输出”。
3. 把循环里的最小值改成 `1e-12`，观察稳定版与朴素版的分叉；思考为什么稳定版在更小的 h 下也可能变差（提示：`sin` 的参数过小、结果下溢）。
4. 在文件顶部写三行注释：朴素版最早在哪个 h 失效、修复公式是什么、回归测试应断言什么。

```python
import math

def one_minus_cos_over_h2(h, naive=True):
    if naive:
        return (1.0 - math.cos(h)) / (h * h)
    # 半角恒等式：1 - cos h = 2 sin²(h/2)，避开 1 附近的相减
    return 2.0 * math.sin(h / 2) ** 2 / (h * h)

def tan_minus_sin_over_x3(x, naive=True):
    if naive:
        return (math.tan(x) - math.sin(x)) / (x ** 3)
    # 因式分解：tan x(1 - cos x)/x³ = (1/cos x)(sin x/x)((1-cos x)/x²)
    return (1.0 / math.cos(x)) * (math.sin(x) / x) * one_minus_cos_over_h2(x, naive=False)

print("== (1-cos h)/h^2 ==")
for k in range(1, 10):
    h = 10.0 ** (-k)
    naive = one_minus_cos_over_h2(h, True)
    stable = one_minus_cos_over_h2(h, False)
    flag = "DIVERGED" if abs(naive - stable) > 1e-8 else "SAME"
    print(f"h=1e-{k} naive={naive:.8f} stable={stable:.8f} {flag}")

print("== (tan x - sin x)/x^3 ==")
for k in range(1, 10):
    x = 10.0 ** (-k)
    naive = tan_minus_sin_over_x3(x, True)
    stable = tan_minus_sin_over_x3(x, False)
    flag = "DIVERGED" if abs(naive - stable) > 1e-8 else "SAME"
    print(f"x=1e-{k} naive={naive:.8f} stable={stable:.8f} {flag}")
```

**预期输出**（关键行）：

```text
== (1-cos h)/h^2 ==
h=1e-4 naive=0.50000000 stable=0.50000000 SAME
h=1e-5 naive=0.50000004 stable=0.50000000 DIVERGED
h=1e-6 naive=0.50004445 stable=0.50000000 DIVERGED
h=1e-7 naive=0.49960036 stable=0.50000000 DIVERGED
h=1e-8 naive=0.00000000 stable=0.50000000 DIVERGED
== (tan x - sin x)/x^3 ==
x=1e-4 naive=0.50000000 stable=0.50000000 SAME
x=1e-5 naive=0.50000016 stable=0.50000000 DIVERGED
x=1e-6 naive=0.49996120 stable=0.50000000 DIVERGED
x=1e-7 naive=0.50292581 stable=0.50000000 DIVERGED
x=1e-8 naive=0.00000000 stable=0.50000000 DIVERGED
```

**验收标准**

- `limit_lab.py` 能直接运行，无异常，输出两组各 9 行。
- 两个表达式在 h（或 x）= 10⁻⁴ 时朴素版与稳定版都显示 `SAME`，从 10⁻⁵ 起出现 `DIVERGED`。
- 稳定版在 10⁻⁸、10⁻⁹ 时仍给出 0.50000000；朴素版在这两处给出 0.00000000。
- 文件顶部三行注释说清：失效量级、修复公式、回归断言内容。

**可选扩展**

- 把 `sin(h)/h` 和 `(1+h)**(1/h)` 也加进表格，并给它俩换上 `(1+h)**(1/h) = exp(log1p(h)/h)` 的稳定写法。
- 用 `float32`（NumPy）重跑，记录失效量级是否提前；这也是混合精度训练里要关注的同类问题。
- 用 `decimal` 或 `mpmath` 计算一组高精度参考值，量化稳定版的真实误差。

## 本章小结

- 极限只取决于去心邻域 `0 < |x - a| < δ` 内的行为，量词顺序 ∀ε 先于 ∃δ 不可颠倒；极限与 f(a) 无关，连续才要求极限等于 f(a)。
- ε-δ 证明的工程套路是“先在草稿倒推，再用安全锁放缩变化因子，最后取 min 报出 δ”；δ 只能依赖 ε 和 a。
- 四则运算法则要求每个子极限有限存在；加减乘除、夹逼、单调有界这三套工具，分别对应“能拆”“能夹”“能证存在”。
- 两个重要极限建立在弧度制上：`sin x / x → 1` 由面积夹逼得到，`(1 + 1/n)^n → e` 由单调有界得到；都不要用洛必达循环论证。
- 等价无穷小只在乘除因子中无条件安全；加减中一旦主项抵消，就要展开到首个不抵消的阶或因式分解。
- 浮点抵消和数学抵消是同一个敌人：`1 - cos h`、`tan x - sin x` 在小量下都会丢掉主项，修复靠稳定代数形式（半角、`expm1`、`log1p`）和按量级设置的容差。

下一章把极限再推进一步：当极限值恰好等于函数值 f(a) 时，函数便获得了**连续性**；为了证明连续函数“不会凭空跳过中间值”，我们会正式触碰实数系最深层的基石——**完备性**。

## 动手练习与思考题

**练习 1**：用严格的 ε-δ 定义证明 `lim(x→3) (x² - 2x) = 3`。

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

**练习 2**：利用夹逼定理或重要极限，计算 `lim(x→0) (cos x - cos 3x)/x²`，并说明为何不能把 cos x 和 cos 3x 直接都换成 1。

<details>
<summary>参考答案与解题思路</summary>

若直接替换会变成 $\frac{1-1}{x^2}=0$，属于主项相消误用。正确做法是补减 1 拆成两个极限：

$$
\frac{\cos x - \cos(3x)}{x^2} = \frac{1 - \cos(3x)}{x^2} - \frac{1 - \cos x}{x^2} = 9 \cdot \frac{1 - \cos(3x)}{(3x)^2} - \frac{1 - \cos x}{x^2}
$$

由于 $\lim_{u\to 0}\dfrac{1-\cos u}{u^2} = \dfrac{1}{2}$，由加法法则得：

$$
\lim_{x\to 0}\frac{\cos x - \cos(3x)}{x^2} = 9 \cdot \frac{1}{2} - \frac{1}{2} = 4
$$

也可验证和差化积：$\cos x - \cos 3x = 2\sin(2x)\sin x \sim 2(2x)(x) = 4x^2$，结果一致。

</details>

**练习 3**：判断 `lim(n→∞) ((n+3)/(n-1))^(2n)` 的值，并给出完整推导步骤。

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

**练习 4（思考题）**：用 ε-δ 语言写出命题“`lim(x→a) f(x) = L` **不成立**”的逻辑否定，并据此严格证明 `lim(x→0) sin(1/x)` 不存在。

<details>
<summary>参考答案与解题思路</summary>

否定全称与存在量词并翻转，得：

$$
\exists \varepsilon_0 > 0,\ \forall \delta > 0,\ \exists x:\ 0 < |x - a| < \delta,\ |f(x) - L| \ge \varepsilon_0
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
