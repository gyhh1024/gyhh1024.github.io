---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 2
series_title: 微积分
tags: [微积分, 连续性, 实数完备性, 二分法]
title: 微积分 02 · 连续性、间断点与实数完备性直觉
summary: 把连续当成接口契约：输入微扰，输出误差可控。讲清四类间断点、实数完备性与闭区间三大定理，配二分法求根代码、区间与容差排错、面试速查和 20 分钟稳健求根实战。
---

## 本章目标与前置知识

上一章我们刻意把 x = a 从邻域里挖掉，让极限不受 f(a) 干扰。现在把洞补上，要求极限值正好等于该点的函数值，这就是**连续（Continuity）**。对程序员来说，连续性就是一条接口契约：输入发生微小扰动时，输出不会突然跳变，误差可以被预算控制。

读完本章，你应当能够：

- 用“极限值等于函数值”判断一点是否连续，并用左右极限把间断点分成四类。
- 解释为什么只有有理数不够、实数完备性补上了什么洞，并说出闭区间三大定理各自的条件。
- 区分逐点连续与一致连续的量词差异，判断一个函数在给定区间上是否一致连续。
- 推导二分法求根的误差上界与最少迭代次数，写出带防护的 Python 实现并读懂运行结果。
- 排查“区间不含根、区间跨奇点、容差过小死循环、浮点乘积判异号”这几类求根故障。
- 面试被问到连续的三条件、零点定理的前提、一致连续反例、二分法复杂度时，能给出条件和反例。

前置知识为[微积分 01 · 极限的严格定义与计算](calculus-01-limits-epsilon-delta.md)中的 ε-δ 语言、单侧极限与区间邻域概念，以及基础 Python 语法。

> 阅读建议：主流程读定义、分类、定理条件、代码与排错；证明和长推导都在“数学推导（可选看）”折叠块里。第一遍可以跳过证明，只记住“什么条件下结论成立、什么反例会失效”。

## 程序员视角：这章用在哪

**连续性的工程对应物是“稳定性”。** 你写一个价格计算、渲染坐标变换、PID 控制器或量化策略，最怕的不是输入略有误差，而是输入差 1e-6、输出跳 0.5。连续函数保证“小扰动只带来小输出”；间断点则意味着某个阈值附近行为会突变。阶跃激活、阈值告警、离散档位切换都是人为或被迫引入的间断；理解它们的位置和左右值，才能决定在边界的哪一侧取值、要不要做迟滞或平滑。

**完备性解决的是“极限到底存不存在”。** 数值迭代（二分、梯度下降、不动点迭代、卡尔曼滤波）都说“收敛”，但收敛的前提是目标空间没有洞、迭代序列有界且单调，或者误差界能夹住。实数完备性保证单调有界序列一定有极限，闭区间套一定交出唯一公共点；这正是二分法、区间算术和很多“夹出来”的数值方法的合法性来源。浮点数则是另一回事：它有上溢、下溢和舍入，不满足实数那样的稠密性，所以同样的算法在代码里会出现“迭代到某一步中点不再变化”的现象。

**闭区间三大定理是大量工程假设的“法条”。** 你说“损失函数在区间上一定能找到最小值”“只要端点异号就一定有根”，背后是连续、闭区间、有界这三个条件。一旦把区间换成开区间、把函数换成带奇点的表达式，结论就会失效。面试和代码评审里，能指出条件缺失比背定理更有价值。

- **后端 / 数据 / 量化**：收益率、评分卡、复利与折现里的连续假设；求均衡利率、内部收益率（IRR）时的变号区间与二分兜底。
- **客户端 / 图形 / 音视频**：颜色映射、相机参数、动画缓动函数的连续性；阈值处的跳变处理；数值求交点、求根。
- **AI / 推荐 / 搜索**：ReLU 连续但不可导、阶跃激活不连续、Sigmoid 光滑；损失函数平坦区与梯度消失；迭代收敛判据。
- **嵌入式 / 控制**：传感器标定、执行器饱和、阈值切换的迟滞；一致连续对应“全程统一的误差预算”。
- **可以先跳过的细节**：闭区间套、确界原理的证明，Bolzano-Weierstrass 的构造，Cantor 定理的证明。先掌握条件、反例与代码表现。

## 连续性的严格定义与间断点分类

设函数 f 在点 a 的某个邻域内有定义。称 f 在 x = a 处连续，当且仅当同时满足三条：

1. f(a) 有定义；
2. 极限 `lim(x→a) f(x)` 存在；
3. 极限值等于函数值：`lim(x→a) f(x) = f(a)`。

把它们压进 ε-δ 语言，反而比极限定义更短（因为不需要写 `0 <`，在 x = a 时 `|f(a) - f(a)| = 0` 自动小于 ε）：

$$
\forall \varepsilon > 0,\ \exists \delta > 0,\ \forall x:\ |x - a| < \delta \implies |f(x) - f(a)| < \varepsilon
$$

这个式子还可以改写成数列版本：对任何趋于 a 的数列 x_n，都有 f(x_n) 趋于 f(a)。也就是连续函数可以和极限符号交换顺序：`lim f(g(x)) = f(lim g(x))`。这条性质是“先求极限再套函数”与“先套函数再求极限”可以互换的依据，在复合函数求极限、误差传播中反复使用。

如果只满足左极限等于 f(a)，称**左连续**；只满足右极限等于 f(a)，称**右连续**。在闭区间 `[a, b]` 上连续，指的是在开区间 `(a, b)` 内每一点连续，且在左端点 a 右连续、在右端点 b 左连续。写区间求根或边界处理时，端点用哪一侧的连续性是必须明确的。

### 四类间断点完整图谱

一旦连续三条中有一条失效，点 a 就是**间断点**。按左右极限是否存在，严格分为两大类、四种情况：

- **第一类间断点**（左极限与右极限**都有限存在**）：
  - **可去间断点**：左右极限相等，但 f(a) 无定义或不等于该值（如 `sin x / x` 在 x = 0）。只需重新定义一点即可修复连续性。
  - **跳跃间断点**：左右极限不相等，曲线发生有限高度的台阶跃迁（如符号函数 `sgn(x)` 在 x = 0，左右极限分别为 −1 与 +1）。
- **第二类间断点**（左、右极限**至少有一个不存在**）：
  - **无穷间断点**：至少一侧趋于 ±∞（如 `1/x` 在 x = 0）。
  - **振荡间断点**：至少一侧无限次在多个值间来回震荡不收敛（如 `sin(1/x)` 在 x = 0）。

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
> 在机器学习里，阶跃激活函数在 0 处是跳跃间断点，导数无法定义；ReLU 函数 `max(0, x)` 处处连续（虽然在 0 处有尖点不可导），这已经是重大进步；而 Sigmoid 与 GELU 则进一步做到无穷次连续可微。工程上选激活函数、设计阈值策略时，“连续但不可导”和“可导但梯度消失”是两类不同的问题，不要混为一谈。

<details>
<summary>数学推导（可选看）：连续性的数列判据与间断点判定流程</summary>

**连续三条件的等价写法**：f 在 a 连续，当且仅当 $\lim_{x\to a}f(x)=f(a)$；也等价于对任意满足 $x_n\to a$ 的数列，都有 $f(x_n)\to f(a)$。

**数列判据的证明**：

- 若 f 在 a 连续，任取 $\varepsilon>0$，存在 $\delta>0$ 使 $|x-a|<\delta$ 时 $|f(x)-f(a)|<\varepsilon$。因 $x_n\to a$，存在 N，当 $n>N$ 时 $|x_n-a|<\delta$，于是 $|f(x_n)-f(a)|<\varepsilon$，即 $f(x_n)\to f(a)$。
- 反之，若 f 在 a 不连续，则存在 $\varepsilon_0>0$，使对每个 $\delta>0$ 都可找到 $x$ 满足 $|x-a|<\delta$ 但 $|f(x)-f(a)|\ge\varepsilon_0$。依次取 $\delta=1/n$，得到 $x_n\to a$ 而 $f(x_n)$ 不趋于 $f(a)$，与数列条件矛盾。

**间断点判定流程**：先算左极限与右极限；若至少一侧为 $\pm\infty$ 或不存在（如振荡），归入第二类；若两侧都有限，则比较左右极限：不相等为跳跃，相等但 f(a) 无定义或不等于该值为可去。注意“可去”是对函数本身而言，不是对求极限过程而言：极限存在，只是没接上。

典型例子：$\frac{\sin x}{x}$ 在 0 处左右极限都为 1，可去；$\operatorname{sgn}(x)$ 左右极限为 $-1$ 与 1，跳跃；$1/x$ 两侧分别趋于 $\mp\infty$，无穷；$\sin(1/x)$ 在 0 附近无限振荡，振荡。

</details>

## 为什么仅有有理数不够：实数完备性直觉

中学时我们常觉得连续函数“一笔画下来”，肯定不会漏掉中间的数值。例如 `f(x) = x² - 2` 在 x = 1 处取 −1，在 x = 2 处取 +2，那肯定存在某个 c 在 1 和 2 之间使得 f(c) = 0。

**但如果你的世界里只有有理数，这个直觉当场崩塌！** 因为 `x² - 2` 在有理数域上依然满足连续性的 ε-δ 定义，却根本找不到任何有理数 c 使得 c² = 2。有理数在数轴上密密麻麻（任意两个有理数之间还有无穷多个有理数），却依然千疮百孔，连 √2、π、e 的位置都是空的。

数学家填平所有空洞的方法，是引入**确界原理（Completeness Axiom / Least Upper Bound Property）**作为实数系的公理：

> 非空且有上界的实数集合 S 必有**最小上界**，称作**上确界**，记作 `sup S`，且 `sup S` 是实数。

具体到 `S = {q 为有理数 | q > 0 且 q² < 2}`，它以 2 为上界。在有理数中它没有最小上界；在实数中，它的上确界精确地填上了那个空洞，也就是 √2。戴德金正是用这种“左右两半分割有理数”的方式严格构造了实数。

从确界原理出发，可以等价推导出分析学的四大基石（它们彼此等价，合称实数完备性定理群）：

1. **确界原理**：非空有上界的实数集必有上确界。
2. **单调有界定理**：单调递增有上界的数列必收敛（递减有下界同理）——这正是第一章证明 e 存在时用到的引擎。
3. **闭区间套定理**：若闭区间列 `I₁ ⊃ I₂ ⊃ …` 且长度趋于 0，则交集恰含唯一实数点。
4. **Bolzano-Weierstrass 定理**：任何有界实数列必存在收敛子列。

**工程直觉**：完备性 = 没有洞。你说一个迭代序列“单调且有界，所以收敛”，背后的合法性就是单调有界定理；你说“二分法每次把根关进一个越来越窄的闭区间套，所以一定交出某个点”，背后是闭区间套定理。浮点数世界则不完全一样：float64 只有有限个值，区间窄到相邻浮点数之间时，中点会等于端点，迭代就“卡住”了——这是数值实现必须额外加退出条件的原因。

<details>
<summary>数学推导（可选看）：闭区间套定理、确界原理与单调有界的关系</summary>

**闭区间套定理的证明**：设 $I_n=[a_n,b_n]$，$I_1\supset I_2\supset\cdots$，且 $b_n-a_n\to0$。则 $\{a_n\}$ 单调递增且有上界 $b_1$，由单调有界定理收敛于 $\xi=\sup_n a_n$；同理 $\{b_n\}$ 单调递减有下界 $a_1$，收敛于 $\xi'$。又 $b_n-a_n\to0$，故 $\xi=\xi'$。对每个 $n$，所有 $a_k\le\xi\le b_k$（$k\ge n$），令 $k\to\infty$ 得 $a_n\le\xi\le b_n$，故 $\xi\in I_n$ 对一切 $n$ 成立。唯一性由长度趋于 0 保证。

**“闭”字绝不能删**：开区间套 $I_n=(0,1/n)$ 满足嵌套且长度趋于 0，但交集 $\bigcap_{n=1}^\infty (0,1/n)=\varnothing$。端点必须留在集合里，才能保证极限点不跑掉。

**单调有界定理的证明**：设 $\{a_n\}$ 单调递增且有上界，令 $L=\sup_n a_n$。任取 $\varepsilon>0$，由上确界的定义，存在 N 使 $a_N>L-\varepsilon$；当 $n\ge N$ 时，$L-\varepsilon<a_N\le a_n\le L$，故 $|a_n-L|<\varepsilon$，即 $a_n\to L$。

**Bolzano-Weierstrass 的思路**：把有界区间对半剖分，至少一半含无穷多项；取这一半作为新的闭区间，反复进行，得到闭区间套，其唯一公共点就是无穷子列的聚点，再从每一层区间中依次挑出一个不同的项，便得到收敛子列。

**与戴德金分割的关系**：把有理数分成“左集 A”和“右集 B”，要求 A 中每个数都小于 B 中每个数；若分割不落在有理数上，就定义一个无理数作为分界点。$\sqrt2$ 对应的分割是 $A=\{q\in\mathbb{Q}: q<0\ \text{or}\ q^2<2\}$、$B$ 为其余有理数。这套构造说明了“实数 = 有理数 + 所有空洞”。

</details>

## 闭区间连续函数的三大定理

有了实数完备性，就能严格证明闭区间 `[a, b]` 上连续函数拥有的三大“神级性质”。注意条件中的**闭区间**与**连续**缺一不可。

**零点定理**：若 f 在 `[a, b]` 上连续且 f(a) 与 f(b) 异号，则至少存在 ξ 在 `(a, b)` 内，使得 f(ξ) = 0。

**介值定理（IVT）**：若 f 在 `[a, b]` 上连续，且 y₀ 介于 f(a) 与 f(b) 之间，则存在 c 在 `[a, b]` 内使 f(c) = y₀。它保证连续函数把闭区间映射成闭区间，也是“存在性证明”的主力工具。

**最值定理（EVT）**：若 f 在**有界闭区间** `[a, b]` 上连续，则 f 必在 `[a, b]` 上取得最大值与最小值。

**为什么这些定理的证明都绕不开完备性？** 零点定理的典型证明是“二分套区间”：每次取中点，保留函数值异号的那一半，得到闭区间套，再由闭区间套定理取出公共点 ξ，用连续性确认 f(ξ) = 0。最值定理要先证有界（用 Bolzano-Weierstrass），再证上确界能取到（用确界原理加收敛子列）。完整证明放在折叠块里，这里先记住三件事：

- **零点定理 → 二分法**：它不只是存在性，还直接给出了一个可执行、可算误差上界的算法。
- **介值定理 → 中点取值**：只要端点值跨过目标值，中间一定有解；很多“参数标定”“阈值搜索”“插值找根”都用它。
- **最值定理 → 优化问题的解存在**：闭区间连续函数的最小值一定取得到，这是数值优化敢说“全局最优”的前提之一。

> [!WARNING]
> **失去“有界”或“闭”任一条件，最值定理立刻失效**：
> - `f(x) = x` 在开区间 (0, 1) 上连续且有界，但没有最大值也没有最小值；
> - `f(x) = x` 在无界闭区间 [0, +∞) 上连续，但没有最大值；
> - 分段函数在 [0, 1] 上取 f(x) = x（x < 1）、f(1) = 0，不连续，也没有最大值。
>
> 对零点定理同样要小心：`f(x) = 1/x` 在 [−1, 1] 上满足 f(−1) < 0 < f(1)，但它不连续，中间也没有零点（x = 0 处无定义）。**端点异号只是必要条件，连续才是让它成为充分条件的那把钥匙。**

<details>
<summary>数学推导（可选看）：零点定理的二分套区间证明、介值定理与最值定理</summary>

#### 零点定理

不妨设 $f(a) < 0 < f(b)$，记 $I_0 = [a_0, b_0] = [a, b]$。对第 $k$ 步的区间 $I_k = [a_k, b_k]$，取中点 $m_k = \dfrac{a_k + b_k}{2}$：

- 若 $f(m_k) = 0$，定理立刻证毕；
- 若 $f(m_k) < 0$，令 $I_{k+1} = [m_k, b_k]$；
- 若 $f(m_k) > 0$，令 $I_{k+1} = [a_k, m_k]$。

如果不提前命中零点，就得到一列闭区间套 $I_0 \supset I_1 \supset I_2 \supset \cdots$，恒有 $f(a_k) < 0 < f(b_k)$，且长度 $b_k - a_k = \dfrac{b - a}{2^k} \to 0$。由闭区间套定理，存在唯一公共点 $\xi \in \bigcap I_k$ 满足 $a_k \to \xi$ 且 $b_k \to \xi$。因为 $f$ 在 $\xi$ 处连续，极限保持不等号：

$$
f(\xi) = \lim_{k\to\infty} f(a_k) \le 0, \qquad f(\xi) = \lim_{k\to\infty} f(b_k) \ge 0
$$

夹逼之下必有 $f(\xi) = 0$。又因为 $f(a) < 0 < f(b)$，故 $\xi \notin \{a,b\}$，即 $\xi \in (a, b)$。

#### 介值定理

设 $y_0$ 介于 $f(a)$ 与 $f(b)$ 之间。令 $g(x) = f(x) - y_0$，则 $g$ 在 $[a,b]$ 上连续且端点异号（或端点处已经取到 $y_0$），对 $g$ 应用零点定理即得所需 $c$。

#### 最值定理

证明分两步，每一步都直接呼唤完备性：

1. **先证有界**：反证假设 $f$ 无上界，则对每个 $n \in \mathbb{N}$ 必能挑出 $x_n \in [a,b]$ 使 $f(x_n) > n$。数列 $\{x_n\}$ 有界，由 Bolzano-Weierstrass 定理必存在收敛子列 $x_{n_k} \to x_0 \in [a,b]$。由连续性 $f(x_{n_k}) \to f(x_0)$（有限数），这与 $f(x_{n_k}) > n_k \to +\infty$ 矛盾。
2. **再证取到上确界**：因值域非空有上界，由确界原理存在 $M = \sup_{x\in[a,b]} f(x)$。对每个 $n$，存在 $x_n \in [a,b]$ 满足 $M - \frac{1}{n} < f(x_n) \le M$。再取收敛子列 $x_{n_k} \to x_2 \in [a,b]$，由连续性及夹逼得 $f(x_2) = M$。最小值同理（对 $-f$ 用已证结论）。

条件失效的反例汇总：

| 缺失的条件 | 反例 | 失效的结论 |
| :--- | :--- | :--- |
| 区间不闭 | $f(x)=x$ 在 $(0,1)$ | 无最大值、无最小值 |
| 区间无界 | $f(x)=x$ 在 $[0,+\infty)$ | 无最大值 |
| 函数不连续 | $f(x)=x\ (x<1)$、$f(1)=0$ 在 $[0,1]$ | 无最大值 |
| 零点定理缺连续性 | $f(x)=-1\ (x<0)$、$f(x)=1\ (x\ge0)$ 在 $[-1,1]$ | 端点异号但无零点 |

</details>

## 逐点连续 vs 一致连续

回看连续性的量词：对每个固定的 x₀，任给 ε > 0，都能找到一个 δ > 0，而这个 δ 可以依赖当前的基准点 x₀。也就是说，防守者每次都可以“换一个地方换一套策略”。

如果我们要求防守者只看 ε，**一口气选出一个对整个区间所有点都管用的统一 δ(ε)**，这就是**一致连续（Uniform Continuity）**：

$$
\forall \varepsilon > 0,\ \exists \delta > 0,\ \forall x_1, x_2 \in I:\ |x_1 - x_2| < \delta \implies |f(x_1) - f(x_2)| < \varepsilon
$$

注意量词顺序又变了：把“存在 δ”提前到了“对所有 x₁、x₂”之前。几何上这意味着：**你可以拿一个宽 δ、高 ε 的小矩形框，沿着整条曲线从左滑到右，曲线绝不会从框的顶部或底部穿出去。** 逐点连续是“每个位置都能找到合适的框”，一致连续是“同一把框全程通用”。

### 经典反例：`1/x` 在 (0, 1] 上不一致连续

`f(x) = 1/x` 在开区间 (0, 1] 内的**每一点**都连续。但越靠近 0，曲线变得越陡峭，同一个 ε 高度被逼得需要越来越窄的 δ 宽度；靠近 0 的地方，再窄的 δ 里都能找到两个点，函数值差出 1 以上。下面左图对比了同一 ε 下“宽 δ”和“窄 δ”的差别。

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

**直观理解**：取两点 `x₁ = 1/n` 与 `x₂ = 1/(n+1)`，它们的间距约为 1/n²，可以任意小；但函数值分别是 n 与 n+1，差恒为 1。无论你把 δ 取得多小，只要 n 足够大，就能让间距小于 δ 而函数值差仍为 1。所以不存在统一的 δ。完整 ε-δ 反证见折叠块。

对比鲜明的是 `f(x) = √x` 在 `[0, +∞)` 上：**尽管它在 x = 0 处切线垂直（导数趋于 +∞），它却处处一致连续！** 因为对任意非负 x₁、x₂，函数值之差不超过 `√|x₁ − x₂|`，取 δ = ε² 就能全域通吃。可见“导数有没有界”不是一致连续的判据；闭区间上的连续函数则一定一致连续，这就是**康托尔（Cantor）定理**，它也是第六章证明连续函数黎曼可积的关键钥匙。

<details>
<summary>数学推导（可选看）：1/x 不一致连续、√x 一致连续与康托尔定理</summary>

#### 1/x 在 (0,1] 上不一致连续

取 $\varepsilon_0 = 1$。对任意 $\delta > 0$，选足够大的正整数 $n$ 使得 $\dfrac{1}{n} < \delta$，构造两点 $x_1 = \dfrac{1}{n},\ x_2 = \dfrac{1}{n+1} \in (0,1]$。它们的间距：

$$
|x_1 - x_2| = \frac{1}{n} - \frac{1}{n+1} = \frac{1}{n(n+1)} < \frac{1}{n} < \delta
$$

但函数值之差却是：

$$
|f(x_1) - f(x_2)| = |n - (n+1)| = 1 = \varepsilon_0
$$

这直接否定了“对任意 $x_1,x_2$ 只要间距小于 δ 就有函数值差小于 ε”的条件，故 $1/x$ 在 $(0,1]$ 上不一致连续。

#### √x 在 [0,+∞) 上一致连续

对任意 $x_1, x_2 \ge 0$，有 $|\sqrt{x_1}-\sqrt{x_2}| \le \sqrt{|x_1 - x_2|}$。平方后等价于 $|x_1+x_2-2\sqrt{x_1x_2}| \le |x_1-x_2|$，设 $x_1\ge x_2$ 即 $2x_2 \le 2\sqrt{x_1x_2}$，显然成立。因此取 $\delta = \varepsilon^2$：

$$
|x_1-x_2|<\delta=\varepsilon^2 \implies |\sqrt{x_1}-\sqrt{x_2}|\le\sqrt{|x_1-x_2|}<\varepsilon
$$

全域通吃，故 $\sqrt{x}$ 在 $[0,+\infty)$ 上一致连续。

#### 康托尔定理

若 $f$ 在有界闭区间 $[a,b]$ 上连续，则 $f$ 在 $[a,b]$ 上一致连续。

**证明思路**：反证。若不一致连续，存在 $\varepsilon_0>0$，对每个 $n$ 都能找到 $x_n,y_n\in[a,b]$，满足 $|x_n-y_n|<1/n$ 但 $|f(x_n)-f(y_n)|\ge\varepsilon_0$。由 Bolzano-Weierstrass 定理，$\{x_n\}$ 有收敛子列 $x_{n_k}\to c\in[a,b]$；又 $|x_{n_k}-y_{n_k}|<1/n_k\to0$，故 $y_{n_k}\to c$。由 $f$ 在 $c$ 处连续，$f(x_{n_k})\to f(c)$ 且 $f(y_{n_k})\to f(c)$，于是两者之差趋于 0，与“始终不小于 $\varepsilon_0$”矛盾。

注意定理中的两个条件：**有界**（否则 $x^2$ 在 $[0,+\infty)$ 上不是一致连续）和**闭**（否则 $1/x$ 在 $(0,1]$ 上给出反例）都不能省。

</details>

## 二分法求根：收敛阶与误差上界实战

刚刚在零点定理证明中构造的“二分套区间”，拿下来直接就是工程界最皮实、绝对不会发散的求根算法——**二分法（Bisection Method）**。

设 f 在 `[a, b]` 连续且 f(a) 与 f(b) 异号。第 k 次迭代时区间长度为 `(b − a) / 2^(k−1)`，中点估计根为 m_k，真实根 ξ 一定落在该区间内且 m_k 正好在中央，所以第 k 步的绝对误差严格满足上界：

$$
|m_k - \xi| \le \frac{b - a}{2^k}
$$

这意味着每迭代 1 次误差上界就**精确减半**（线性收敛，收敛因子 1/2；大约每 3.32 步增加 1 位十进制精度，因为 log₂10 ≈ 3.32）。要在开跑前保证误差不超过 τ，只需解不等式 `(b − a) / 2^k ≤ τ`：

$$
k \ge \left\lceil \log_2 \frac{b - a}{\tau} \right\rceil
$$

以方程 `f(x) = x³ − x − 2 = 0` 为例：在 [1, 2] 上 f(1) = −2 < 0，f(2) = 4 > 0。要求精度 τ = 10⁻⁸，预先算出至少需要 27 次迭代：

$$
k \ge \left\lceil \log_2 \frac{2 - 1}{10^{-8}} \right\rceil = \lceil 8 \log_2 10 \rceil = \lceil 26.575 \rceil = 27
$$

（若停机条件写成“半宽不超过 10⁻⁸”并再取一次中点，第 26 次结束时区间宽度已为 2⁻²⁶ ≈ 1.49×10⁻⁸，再取中点后误差 ≤ 7.45×10⁻⁹ < 10⁻⁸；两种计数只差一次中点，面试时把“返回的是中点还是端点”说清楚即可。）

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

二分法的误差上界为什么是 `(b−a)/2^k`、迭代次数为什么是那个对数，推导只有三行，放在折叠块里；主流程记住“每步误差减半，k 步后误差不超过区间初宽除以 2 的 k 次方”即可。

<details>
<summary>数学推导（可选看）：误差上界 (b−a)/2^k 与迭代次数的推导</summary>

第 k 次迭代时，取的是区间 $[a_{k-1}, b_{k-1}]$ 的中点 $m_k$。由零点定理的构造，根 $\xi$ 始终留在这个区间内，而 $m_k$ 是区间的中点，所以：

$$
|m_k - \xi| \le \frac{b_{k-1}-a_{k-1}}{2} = \frac{1}{2}\cdot\frac{b-a}{2^{k-1}} = \frac{b-a}{2^k}
$$

每次迭代区间长度减半，故 $b_{k-1}-a_{k-1} = (b-a)/2^{k-1}$；代入即得上界。要求 $|m_k-\xi|\le\tau$，只需让上界不超过 $\tau$：

$$
\frac{b-a}{2^k}\le\tau \iff 2^k\ge\frac{b-a}{\tau} \iff k\ge\log_2\frac{b-a}{\tau}
$$

由于 k 是整数，取上取整即得 $k\ge\left\lceil\log_2\frac{b-a}{\tau}\right\rceil$。对 $b-a=1$、$\tau=10^{-8}$，$k\ge\log_2 10^8=8\log_2 10\approx26.575$，故至少 27 次。

**计数细节**：若终止条件是“更新后区间半宽不超过 τ”，那么第 k 次更新后区间宽度为 $(b-a)/2^k$，此时再取中点得到的误差不超过 $(b-a)/2^{k+1}$；这与“第 k 个中点误差不超过 $(b-a)/2^k$”相差一次迭代。工程上不必纠结差一，但文档和测试里要写清返回的是中点还是端点、误差界按哪个口径算。

**浮点限制**：每次迭代中点必须严格落在 a 与 b 之间。当区间宽度降到相邻浮点数的间距时，中点会舍入成 a 或 b，循环可能不再前进；因此实现里应加 `if m == a or m == b: break`，或把 `tol` 设在机器精度允许的范围内（float64 下不要指望 1e-18 的绝对精度）。

</details>

## 面试高频与速查

**Q：连续的三条件是什么？为什么连续的 ε-δ 定义里不写 `0 < |x − a|`？**
A：三条件是 f(a) 有定义、极限存在、极限值等于 f(a)。因为连续本来就要求 x = a 时也满足 `|f(x) − f(a)| < ε`，而 x = a 时差为 0，自动小于任何正 ε；极限才需要挖掉 a 来排除 f(a) 的干扰。

**Q：四类间断点怎么快速判断？**
A：先算左右极限。两侧都有限：相等但 f(a) 没接上就是可去，不相等就是跳跃；至少一侧为 ±∞ 或振荡不存在，就是第二类（无穷/振荡）。代码里对应“可补定义、必须分左右分支、发散、无极限”。

**Q：零点定理的条件是什么？端点异号能保证有根吗？**
A：需要 f 在闭区间 [a, b] 上连续且端点异号（或端点为零）。端点异号但不连续时会失效，例如 `f(x) = −1 (x < 0), +1 (x ≥ 0)` 在 [−1, 1] 上端点异号却没有零点；`1/x` 在 [−1, 1] 上也经常被误用。闭区间和连续缺一不可。

**Q：为什么需要实数完备性？有理数不够用在哪里？**
A：`x² − 2` 在有理数上连续且端点异号，却没有有理根，因为 √2 是“洞”。确界原理补上所有空洞，才能由闭区间套、单调有界、Bolzano-Weierstrass 推出零点定理、介值定理和最值定理。很多算法的“收敛性证明”本质上是在用完备性。

**Q：逐点连续和一致连续有什么区别？能否举例？**
A：逐点连续的 δ 可以依赖当前点 x₀；一致连续要求同一个 δ 对区间内所有点都管用。`1/x` 在 (0, 1] 上逐点连续但不一致连续（1/n 与 1/(n+1) 函数值差恒为 1）；`√x` 在 [0, +∞) 上一致连续（差不超过 √|Δx|）；有界闭区间上的连续函数一定一致连续（康托尔定理）。

**Q：二分法的误差上界与迭代次数怎么算？**
A：第 k 个中点的误差 ≤ (b − a)/2^k，因此 k ≥ log₂((b − a)/τ)。[1, 2] 上做到 10⁻⁸ 需要 27 次。每迭代一次误差减半，约 3.32 步增加一位十进制精度；时间复杂度 O(log((b−a)/τ))。

**Q：二分法什么时候会失效？工程上怎么防？**
A：区间不连续（如 `1/x` 跨过 0）、端点同号但实际上有偶数个根、浮点精度到极限后中点不再变化、残差 `|f(m)|` 很小但根并不准（病态缩放）。防护：先扫描区间确认变号与连续性、用 `(fa < 0) != (fb < 0)` 判异号、加 `m == a or m == b` 守卫、同时看区间宽度和残差、用 brentq/牛顿做交叉校验。

**Q：`scipy.optimize.brentq` 和二分法怎么选？**
A：`brentq` 要求端点异号、函数在区间上连续（文档也提醒区间内不能有奇点），通常收敛更快，是通用首选；二分法线性收敛但每一步都可预测、不会发散，适合做兜底、需要确定性迭代次数或对误差上界有硬要求的场景。牛顿法需要导数和好的初值，可能飞出区间。

**Q：为什么 `(a + b) / 2` 可能出错？**
A：a、b 都接近 float64 最大值时，`a + b` 会上溢成 `inf`；写成 `a + 0.5 * (b - a)` 可避免。负区间和极宽区间也要用这种形式。同理，判断异号不要用乘积，避免上溢/下溢。

**一句话记住**

- 连续 = 极限值等于函数值；ε-δ 里不挖洞，因为 x = a 时的误差自动为 0。
- 间断点先看左右极限是否有限：有限是可去/跳跃，不有限是无穷/振荡。
- 完备性就是没有洞；有理数不够，闭区间三大定理全靠它兜底。
- 闭区间 + 连续 = 有界、有最值、能取到中间值；条件少一个就可能失效。
- 二分法每步误差减半，先验证变号，再防浮点死循环；异号判断用符号比较，不用乘积。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 认为 f(a)f(b) > 0 则区间内无零点 | 零点定理只是充分条件，区间内可能有偶数个零点或切点（如 `x²` 在 [−1,1]） | 缩小搜索步长分段扫描变号，或借助导数判断单调区间 |
| 用二分法求 `f(x)=1/x` 在 [−1, 1] 上的根 | f(−1) = −1、f(1) = 1 异号但 x = 0 是无穷间断点，破坏连续性前提 | 会假性收敛到奇点 x = 0；开工前检查连续性与定义域，收尾时检验 abs(f(m)) 是否足够小 |
| 误将开区间上的连续函数套用最值定理 | 缺乏紧致性（有界且闭合），函数可能逼近极值却永不取到 | 单独检查区间端点处单侧极限及 ±∞ 趋势 |
| 把“逐点连续且有界”误等同于“一致连续” | 反例 `sin(1/x)` 在 (0, 1] 上有界且处处连续，却不一致连续 | 检查端点附近振荡/陡峭度；有界闭区间上的连续才保证一致连续 |
| 浮点二分法在 `tol=1e-18` 下死循环 | IEEE-754 float64 有效位仅约 16 位，中点可能等于 a 或 b | 增加守卫条件 `if m == a or m == b: break`，或改为相对容差 |
| 用 `fa * fb < 0` 判异号，结果行为异常 | 两个极大数相乘上溢为 `inf`，极小数相乘下溢为 `0.0`，符号信息丢失 | 改用 `(fa < 0) != (fb < 0)`，并在循环中显式处理 `fa == 0`、`fb == 0`、`fm == 0` |
| 把 `abs(b - a) < tol` 当成根误差上界 | 区间宽度是“根到任一点”的 2 倍上界；返回端点时误差可达整个区间宽 | 明确返回中点还是端点：中点误差 ≤ 半宽，端点误差 ≤ 全宽；测试按口径断言 |
| 只凭 abs(f(m)) 很小就判定找到根 | 方程缩放或病态时，函数值小不代表 x 接近根（如 `f(x)=1e-12(x−1)` 在 x=0 处 f 也极小） | 同时看区间宽度、残差相对尺度与条件数；必要时用解析解或高精度参考校验 |

### 排错命令与定位步骤

```bash
# 1) 找出“相乘判异号”的高危写法（大数上溢、极小数下溢）
rg -n "fa\s*\*\s*fb|f\s*\(\s*a\s*\)\s*\*\s*f\s*\(\s*b\s*\)|fa\s*\*\s*fm" --type py .

# 2) 找出过小容差与缺守卫的循环（float64 下 tol 小于 1e-15 基本没有意义）
rg -n "tol\s*=\s*1e-(1[5-9]|[2-9][0-9])|while\s+.*b\s*-\s*a\s*>" --type py .

# 3) 最小自检：看端点符号、中点与函数值，再决定是否二分
python -c "f=lambda x:x**3-x-2; a,b=1.0,2.0; print('fa=',f(a),'fb=',f(b)); m=a+0.5*(b-a); print('mid=',m,'f(mid)=',f(m))"
# 预期：fa= -2 fb= 4 / mid= 1.5 f(mid)= -0.125
```

再写一个扫描脚本，把“变号区间”找出来，避免只盯着一对端点：

```python
def sign_changes(f, a, b, n=5):
    # 等距采样，只报告相邻样本异号的子区间；重根或偶次根可能漏检
    xs = [a + (b - a) * i / n for i in range(n + 1)]
    fs = [f(x) for x in xs]
    out = []
    for i in range(n):
        if fs[i] == 0.0:
            out.append((round(xs[i], 4), round(xs[i], 4), "exact"))
        elif (fs[i] < 0) != (fs[i + 1] < 0):
            out.append((round(xs[i], 4), round(xs[i + 1], 4), "bracket"))
    return out

print("x^3-x-2 on [1,2]:", sign_changes(lambda x: x**3 - x - 2, 1.0, 2.0))
print("1/x on [-1,1]:", sign_changes(lambda x: 1.0 / x, -1.0, 1.0, n=5))
# 预期：
# x^3-x-2 on [1,2]: [(1.4, 1.6, 'bracket')]
# 1/x on [-1,1]: [(-0.2, 0.2, 'bracket')]
```

第二条输出正好暴露问题：扫描器只看到“变号”，却不知道区间里藏着 x = 0 这个无穷间断点；直接二分会收敛到 0 而不是根。**扫描器负责找候选，连续性和定义域检查负责排除假候选。**

定位步骤：

1. **确认根的数量级与大致位置**：画图或用 `sign_changes` 粗扫，得到候选区间；不要只依赖一对端点。
2. **检查区间内是否有奇点/定义域断裂**：如分式分母为零、`log` 参数非正、`sqrt` 参数为负；对候选区间做分母最小绝对值检查。
3. **复现迭代**：打印每步的 a、b、中点、`f(m)`、`bound`；看中点是否在缩小前就卡住、`f(m)` 是否突然变成 `nan`/`inf`。
4. **判断精度上限**：若 `b - a` 已接近 `eps_mach * max(1, |a|, |b|)`，说明到浮点极限了，停止加迭代，改写问题或换高精度。
5. **加回归测试**：固定小案例（`x³ − x − 2`、`cos x − x`、跨奇点反例），断言迭代次数、误差界与异常路径。

### 工程实践建议

- **求根前先验题**：确认函数连续、区间内有变号、区间不跨奇点；对“偶重根”改用导数或极小值搜索。
- **避免乘积判号**：统一写 `(fa < 0) != (fb < 0)`，并显式处理零值端点；这是免费的健壮性。
- **把误差口径写进接口文档**：返回中点还是端点、容差是绝对还是相对、迭代上限多少，三者缺一不可。
- **容差跟数据量级走**：float64 下相对精度约 1e-15；绝对容差 1e-12 对量级为 1e6 的问题可能刚好，对量级为 1 的问题可能不够。
- **用混合策略**：二分法兜底 + 牛顿/割线加速 + 残差与区间双判据；重要参数不要只信单一求解器。
- **对阈值和激活函数做迟滞/平滑**：工程上的间断点往往不是数学错误，而是抖动的来源；在边界附近加回差带，避免系统在阈值两侧来回跳。

## 实战小任务

### 20 分钟做一个稳健二分求根器

**目标**：写一个 `bisect_lab.py`，实现带异号检查、防死循环、误差上界输出的二分求根函数，并同时测试两个方程与一个错误区间。

**步骤**

1. 新建 `bisect_lab.py`，写入下面代码。注意三个防护点：端点为零直接返回、同号抛出可读错误、`m == a or m == b` 时提前退出。
2. 运行 `python bisect_lab.py`，对照预期输出，确认两个方程都收敛到 12 位小数。
3. 把 `tol` 改成 `1e-18`，观察 `iters` 是否被 `max_iter` 截断、输出是否异常；再改回 `1e-12`。
4. 把 `cos x − x` 的区间换成 `[0.0, 0.5]`，确认程序抛出同号异常，并思考如何先用扫描找到正确区间。

```python
import math

def bisect_robust(f, a, b, tol=1e-12, max_iter=200):
    fa, fb = f(a), f(b)
    if fa == 0.0:
        return a, 0, 0.0
    if fb == 0.0:
        return b, 0, 0.0
    if (fa < 0) == (fb < 0):
        raise ValueError("端点同号：先扫描区间，确认存在变号")
    width = b - a
    for k in range(1, max_iter + 1):
        m = a + 0.5 * (b - a)
        fm = f(m)
        bound = width / (2 ** k)  # 取中点后，根到 m 的距离不超过当前半宽
        if fm == 0.0 or bound <= tol or m == a or m == b:
            return m, k, bound
        if (fa < 0) != (fm < 0):
            b, fb = m, fm
        else:
            a, fa = m, fm
    return a + 0.5 * (b - a), max_iter, (b - a) * 0.5

cases = [
    ("x^3 - x - 2", lambda x: x**3 - x - 2, 1.0, 2.0),
    ("cos x - x", lambda x: math.cos(x) - x, 0.0, 1.0),
]
for name, f, a, b in cases:
    root, k, bound = bisect_robust(f, a, b, tol=1e-12)
    print(f"{name}: root={root:.12f} iters={k} bound={bound:.2e} f(root)={f(root):.2e}")

# 端点同号时的拦截
try:
    bisect_robust(lambda x: x * x + 1.0, -1.0, 1.0)
except ValueError as e:
    print("expected error:", e)
```

**预期输出**

```text
x^3 - x - 2: root=1.521379706805 iters=40 bound=9.09e-13 f(root)=5.06e-12
cos x - x: root=0.739085133216 iters=40 bound=9.09e-13 f(root)=-8.48e-13
expected error: 端点同号：先扫描区间，确认存在变号
```

**验收标准**

- 两个方程都输出 40 次迭代、误差上界约 9.09×10⁻¹³、根分别约为 1.521379706805 与 0.739085133216。
- `f(root)` 绝对值小于 1e-9；`tol=1e-12` 下迭代次数等于 `ceil(log2((b−a)/1e-12))`。
- `x² + 1` 的区间被拦截，抛出中文可读的 `ValueError`。
- 把 `tol` 改为 `1e-18` 时，迭代次数升到约 52，`bound` 停在 2.22×10⁻¹⁶ 附近，达不到 1e-18；循环靠 `m == a or m == b` 提前退出（观察实际行为并记录）。

**可选扩展**

- 加一个 `find_brackets(f, a, b, n)` 网格扫描，自动把 `x³ − 3x + 1` 在 [−2, 2] 上的三个根区间找出来并逐个二分。
- 若环境装有 SciPy，用 `scipy.optimize.brentq` 复算同一批根，比较迭代次数、调用次数与精度；再查一下 `brentq` 对“区间跨奇点”的行为。
- 给函数加一个 `rel_tol` 参数，用 `bound <= tol + rel_tol * abs(m)` 支持大数根。

## 本章小结

- 连续 = f(a) 有定义、极限存在、极限值等于 f(a)；ε-δ 形式不挖洞，x = a 的误差自动为 0。
- 间断点按左右极限分类：两侧有限 → 可去/跳跃；至少一侧不存在或无穷 → 无穷/振荡。ML 里的阶跃、ReLU、Sigmoid 是三类典型。
- 有理数有洞，实数完备性（确界原理及等价的闭区间套、单调有界、Bolzano-Weierstrass）保证零点定理、介值定理、最值定理成立。
- 闭区间 + 连续是三大定理的关键前提；开区间、无界区间、不连续都会给出反例（`1/x`、`x` 在 (0,1)、阶跃函数）。
- 一致连续 = 全场统一 δ；`1/x` 在 (0,1] 上不一致连续，`√x` 在 [0,∞) 上一致连续，有界闭区间连续函数必一致连续。
- 二分法每步误差上界减半，k 步后误差 ≤ (b−a)/2^k，迭代次数 ≥ log₂((b−a)/τ)；工程实现要验证变号、防奇点、防浮点死循环，并用符号比较代替乘积判号。

连续保证了曲线“不断开”，却还允许出现折角尖点（如 `|x|`）。下一章我们将赋予曲线“光滑”的资格——严格建立**导数、微分与全部求导法则的证明**。

## 动手练习与思考题

**练习 1**：讨论函数 `f(x) = (x² − 1) / (x(x − 1))` 的全部间断点并指出其类型。

<details>
<summary>参考答案与解题思路</summary>

分母为零的点有两处：$x = 0$ 与 $x = 1$。在定义域内（$x \ne 0, 1$）可化简为 $f(x) = \dfrac{x + 1}{x}$。

- **$x = 1$**：$\lim_{x\to 1} f(x) = \lim_{x\to 1}\dfrac{x+1}{x} = 2$，左右极限有限且相等，但 $f(1)$ 无定义，故为**第一类可去间断点**。
- **$x = 0$**：$\lim_{x\to 0^+} f(x) = +\infty$，$\lim_{x\to 0^-} f(x) = -\infty$，故为**第二类无穷间断点**。

</details>

**练习 2**：证明 `f(x) = x²` 在**无界**区间 `[0, +∞)` 上**不一致连续**。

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

**练习 3**：假设一个连续函数 `f: [0, 1] → [0, 1]` 将单位闭区间映入自身。用零点定理证明它必有至少一个**不动点**（即存在 c 在 [0, 1] 中使得 f(c) = c）。

<details>
<summary>参考答案与解题思路</summary>

构造辅助连续函数 $g(x) = f(x) - x$，它在 $[0, 1]$ 上连续。考察端点取值：

- 在 $x = 0$ 处，因 $f(0) \in [0, 1]$，故 $g(0) = f(0) - 0 \ge 0$。
- 在 $x = 1$ 处，因 $f(1) \in [0, 1]$，故 $g(1) = f(1) - 1 \le 0$。

若 $g(0) = 0$ 或 $g(1) = 0$，则 $c=0$ 或 $c=1$ 已经是不动点；否则 $g(0) > 0 > g(1)$，由零点定理必存在 $c \in (0, 1)$ 使得 $g(c) = 0$，即 $f(c) = c$。这就是一维版的布劳威尔（Brouwer）不动点定理。

</details>

**练习 4（思考题）**：方程 `cos x = x` 在 [0, 1] 上有唯一根（不动点）。如果要求用二分法将其求至小数点后 12 位精度（误差 ≤ 5×10⁻¹³），最少需要迭代多少次？能否先利用数值观察把初始区间缩窄以减少步数？

<details>
<summary>参考答案与解题思路</summary>

在 $[0, 1]$ 上区间初宽 $b - a = 1$，目标 $\tau = 5\times10^{-13}$：

$$
k \ge \left\lceil \log_2 \frac{1}{5\times10^{-13}} \right\rceil = \left\lceil \log_2(2\times10^{12}) \right\rceil = \left\lceil 1 + 12\log_2 10 \right\rceil = \lceil 40.863 \rceil = 41
$$

即至少需要 41 次迭代。如果先通过粗算知道 $f(0.7)=\cos(0.7)-0.7\approx 0.0648>0$ 而 $f(0.8)=\cos(0.8)-0.8\approx -0.1033<0$，将初宽缩小至 $0.1$，则只需 $\lceil\log_2(2\times 10^{11})\rceil = 38$ 次，节省约 $3$ 步（区间缩小 $10$ 倍恰好节省 $\log_2 10\approx 3.32$ 步）。

</details>
