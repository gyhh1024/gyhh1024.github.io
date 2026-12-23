---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 3
series_title: 微积分
tags: [微积分, 导数, 链式法则, 计算图]
title: 微积分 03 · 导数、微分与求导法则完整证明
summary: 从割线到切线的极限与线性逼近出发，严格证明可导必连续、和差积商与链式法则（含零增量漏洞修补）、反函数/隐函数/对数求导、莱布尼茨高阶导数公式及双曲函数。
---

## 本章目标与前置知识

完成本章学习后，你应当能够：

- 用差商极限定义导数，理解**可导与微分（局部最佳线性逼近）**的等价关系，区分 $dy$ 与 $\Delta y$。
- 严格证明可导必连续，并能举出连续但不可导的典型反例（尖点、垂直切线、处处不可导函数直观）。
- 从定义独立推导积法则、商法则以及填补了 $u(x)=u(a)$ 漏洞的**严谨版链式法则**，并用计算图视角追踪局部导数传播。
- 熟练运用反函数求导、隐函数求导、对数求导法与莱布尼茨高阶求导公式，掌握基本初等函数与双曲函数导数表。
- 会对参数方程与极坐标方程求导，掌握反双曲函数导数、对数求导完整算例及莱布尼茨公式的进阶计算。

前置知识为前两章的极限四则运算、两个重要极限以及函数连续性概念。

## 割线到切线：导数与局部线性逼近

自然界里最核心的问题之一是“瞬时变化率”：位移函数 $s(t)$ 在一段区间 $[a, a+h]$ 上的平均速度是 $\frac{s(a+h)-s(a)}{h}$，几何上对应连接点 $(a, f(a))$ 与 $(a+h, f(a+h))$ 的**割线斜率**。让 $h \to 0$，若该极限有限存在，我们就定义函数 $f$ 在 $x=a$ 处的**导数（Derivative）**：

$$
f'(a) = \lim_{h\to 0}\frac{f(a+h) - f(a)}{h} = \lim_{x\to a}\frac{f(x) - f(a)}{x - a}
$$

对应的常见记号还有莱布尼茨的 $\left.\dfrac{df}{dx}\right|_{x=a}$、牛顿的 $\dot{x}(t)$。若将 $a$ 视作自变量，便得到导函数 $f'(x)$。类似极限，也有左导数 $f'_-(a)$（$h\to 0^-$）与右导数 $f'_+(a)$（$h\to 0^+$）；可导当且仅当左右导数均有限存在且相等。

### 微分：把“曲线”局部当“直线”的严格误差账单

换一个更具现代几何与工程穿透力的视角来看导数：**函数在 $a$ 点可导，本质上是说它能被一条穿过 $(a, f(a))$ 的直线以高于一阶的精度逼近！**

由极限定义 $\lim_{h\to 0}\left[\frac{f(a+h)-f(a)}{h} - f'(a)\right] = 0$，把括号内记作无穷小 $\alpha(h)$（满足 $\lim_{h\to 0}\alpha(h)=0$），移项即得：

$$
\Delta y = f(a+h) - f(a) = \underbrace{f'(a)\,h}_{\text{微分 } dy} + \underbrace{\alpha(h)\,h}_{o(h)}
$$

我们称线性主部 $dy = f'(a)\,h = f'(a)\,dx$ 为函数在 $a$ 处的**微分（Differential）**。它与真实增量 $\Delta y$ 之间的差是 $o(h)$——不仅趋近于 $0$，而且**比 $h$ 本身趋于 $0$ 快得多**！在一元微积分中，“可导”与“可微”完全等价；但在第八章的多元微积分里，两者会剧烈分叉。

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

例如估算 $\sqrt{4.08}$：令 $f(x)=\sqrt{x}$，在 $a=4$ 处 $f(4)=2$，$f'(4)=\frac{1}{2\sqrt{4}}=\frac{1}{4}$，$h=0.08$，则：

$$
\sqrt{4.08} \approx 2 + \frac{1}{4}\times 0.08 = 2.02
$$

而真值约为 $2.019901$，误差仅 $9.9\times 10^{-5}$——比步长 $h=0.08$ 小了三个数量级！

### 可导必连续与三大经典不可导反例

**定理**：若 $f$ 在 $x=a$ 处可导，则 $f$ 必在 $x=a$ 处连续。

**证明**：当 $x \ne a$ 时，写出恒等式 $f(x) - f(a) = \dfrac{f(x)-f(a)}{x-a}\cdot(x-a)$。令 $x \to a$，右侧第一因子趋于有限数 $f'(a)$，第二因子趋于 $0$，由极限乘法法则：

$$
\lim_{x\to a}[f(x) - f(a)] = f'(a) \cdot 0 = 0 \implies \lim_{x\to a} f(x) = f(a)
$$

**逆命题绝不成立**！连续函数可以在某些点甚至**所有点**不可导：

1. **尖点（Corner）**：$f(x)=|x|$ 在 $x=0$ 处连续，但右导数 $f'_+(0)=\lim_{h\to 0^+}\frac{h}{h}=+1$，左导数 $f'_-(0)=\lim_{h\to 0^-}\frac{-h}{h}=-1$，左右不相等，故不可导。
2. **垂直切线（Vertical Tangent）**：$f(x)=x^{1/3}$ 在 $x=0$ 处连续，但 $\lim_{h\to 0}\frac{h^{1/3}}{h}=\lim_{h\to 0}h^{-2/3}=+\infty$，不满足“有限存在”，故不可导。
3. **魏尔斯特拉斯（Weierstrass）病态函数**：$W(x)=\sum_{n=0}^{\infty} a^n \cos(b^n \pi x)$（如 $a=\frac{1}{2}$，$b$ 为大奇数满足 $ab > 1 + \frac{3\pi}{2}$）。它是一列一致收敛连续函数的和，因而**处处连续**，但无限嵌套的锯齿使它在实数轴上**没有任何一点存在切线**！

## 求导法则从定义完整推导

设 $u(x), v(x)$ 均在 $x$ 处可导。

### 和差、常数倍与积法则

和差法则直接由极限线性性得出：$(u\pm v)' = u' \pm v'$，$(cu)' = cu'$。

**积法则**（为什么 $(uv)' \ne u'v'$？）：直觉上长为 $u$、宽为 $v$ 的矩形各自增长 $\Delta u, \Delta v$，新增面积是两条细边 $u\,\Delta v + v\,\Delta u$ 再加一个小角块 $\Delta u\,\Delta v$。代数上同样**插入交叉项 $-u(x+h)v(x) + u(x+h)v(x)$**：

$$
\begin{aligned}
\frac{u(x+h)v(x+h) - u(x)v(x)}{h}
&= u(x+h)\frac{v(x+h) - v(x)}{h} + v(x)\frac{u(x+h) - u(x)}{h}
\end{aligned}
$$

注意 $u$ 在 $x$ 处可导**必连续**，所以 $\lim_{h\to 0} u(x+h) = u(x)$！于是令 $h\to 0$，由极限加法和乘法法则立即得到：

$$
(uv)' = u(x)v'(x) + v(x)u'(x)
$$

（那块 $\Delta u\,\Delta v$ 被包进了 $(u(x+h)-u(x))\cdot\frac{v(x+h)-v(x)}{h} \to 0\cdot v'(x) = 0$ 里。）

### 商法则

假设 $v(x) \ne 0$。因为 $v$ 连续，在 $x$ 的足够小邻域内 $v(x+h) \ne 0$。先求倒数法则 $\left(\frac{1}{v}\right)'$：

$$
\frac{\frac{1}{v(x+h)} - \frac{1}{v(x)}}{h} = -\frac{v(x+h) - v(x)}{h}\cdot\frac{1}{v(x+h)v(x)} \xrightarrow{h\to 0} -\frac{v'(x)}{[v(x)]^2}
$$

再对 $u \cdot \frac{1}{v}$ 套用积法则：

$$
\left(\frac{u}{v}\right)' = u'\cdot\frac{1}{v} + u\cdot\left(-\frac{v'}{v^2}\right) = \frac{u'v - uv'}{v^2}
$$

### 链式法则（Chain Rule）：修补经典证明漏洞与计算图视角

若 $g$ 在 $a$ 处可导，$f$ 在 $b = g(a)$ 处可导，则复合函数 $F(x) = f(g(x))$ 在 $a$ 处可导，且 $F'(a) = f'(g(a))\,g'(a)$。

很多入门书会直接写：

$$
\frac{f(g(x)) - f(g(a))}{x - a} = \frac{f(g(x)) - f(g(a))}{g(x) - g(a)} \cdot \frac{g(x) - g(a)}{x - a}
$$

**这里藏着一个经典漏洞！** 如果 $g(x)$ 在 $a$ 附近不断震荡穿过 $g(a)$（例如 $g(x) = x^2\sin\frac{1}{x}$ 在 $a=0$ 处可导但有无穷多点取 $0$），或者 $g$ 就是常函数，分母 $g(x) - g(a)$ 会等于 $0$，不能做除数！

**严格无漏洞的证明**借助“辅助连续函数 $\phi(u)$”来吸收零点：

$$
\phi(u) = \begin{cases}
\dfrac{f(u) - f(b)}{u - b}, & u \ne b \\[6pt]
f'(b), & u = b
\end{cases}
$$

因为 $f$ 在 $b$ 可导，所以 $\lim_{u\to b}\phi(u) = f'(b) = \phi(b)$，即 $\phi$ 在 $u=b$ 处连续！更重要的是，无论 $u$ 是否等于 $b$，以下等式**永远成立（没有任何除零）**：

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

这个法则在深度学习里就是大名鼎鼎的**反向传播（Backpropagation）**的灵魂。把复合函数 $y = \sin(x^2 + 1)$ 拆成计算图：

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

每条边只需要知道自己的局部导数，完全不必关心整张图有多庞大——这就是现代深度学习框架 PyTorch / JAX 能自动对十亿参数网络求导的全部秘密（第九章将手写一个完整引擎）。

## 反函数、隐函数、对数求导与高阶导数

### 反函数求导法则

设严格单调连续函数 $y = f(x)$ 在 $x_0$ 可导且 $f'(x_0) \ne 0$，则反函数 $x = f^{-1}(y)$ 在 $y_0 = f(x_0)$ 处也可导，且：

$$
(f^{-1})'(y_0) = \frac{1}{f'(x_0)} = \frac{1}{f'(f^{-1}(y_0))}
$$

证明只需对恒等式 $f(f^{-1}(y)) = y$ 两边求导（或由差商 $\frac{f^{-1}(y)-f^{-1}(y_0)}{y-y_0} = \frac{1}{(f(x)-f(x_0))/(x-x_0)}$ 配合反函数连续性 $y\to y_0 \implies x\to x_0$）。应用它立刻得到三个重量级导数：

- $y = \ln x$ 是 $x = e^y$ 的反函数：$(\ln x)' = \dfrac{1}{(e^y)'} = \dfrac{1}{e^y} = \dfrac{1}{x}$。
- $y = \arcsin x$（$y\in[-\frac{\pi}{2}, \frac{\pi}{2}]$）是 $x = \sin y$ 的反函数：$(\arcsin x)' = \dfrac{1}{\cos y} = \dfrac{1}{\sqrt{1 - \sin^2 y}} = \dfrac{1}{\sqrt{1 - x^2}}$（因该区间 $\cos y \ge 0$）。
- $y = \arctan x$ 是 $x = \tan y$ 的反函数：$(\arctan x)' = \dfrac{1}{\sec^2 y} = \dfrac{1}{1 + \tan^2 y} = \dfrac{1}{1 + x^2}$。

### 隐函数与对数求导法

当变量关系由方程 $F(x, y) = 0$ 隐式给出时，视 $y = y(x)$ 对两边关于 $x$ 求导即可。例如求椭圆 $\dfrac{x^2}{4} + y^2 = 1$ 的切线斜率：两边求导得 $\dfrac{x}{2} + 2y y' = 0 \implies y' = -\dfrac{x}{4y}$（$y\ne 0$）。

遇到**幂指函数**（底数和指数同时含 $x$）如 $y = x^x$（$x > 0$），既不能用幂法则 $(x^n)'=nx^{n-1}$，也不能用指数法则 $(a^x)'=a^x\ln a$！最稳的办法是**对数求导法**——先取自然对数再隐式求导：

$$
\ln y = x\ln x \implies \frac{y'}{y} = \ln x + x\cdot\frac{1}{x} = \ln x + 1 \implies (x^x)' = x^x(\ln x + 1)
$$

同理，对于连乘连除的复杂分式，取对数可以把乘除幂变成加减和倍数。下面给出两个完整算例。

**算例 1**：$y = \dfrac{(x+1)^3\sqrt{x-2}}{(x^2+5)^4}$（$x>2$）。先取对数：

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

**算例 2**：$y = \left(1+\dfrac1x\right)^x$（$x>0$）。取对数得 $\ln y = x\ln\left(1+\dfrac1x\right)$，两边求导：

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

对数求导法的适用信号是：底数与指数都含变量（如 $x^x$、$(\sin x)^x$），或多个因子乘除、开方。若底数为常数（如 $2^x$、$e^{x^2}$），直接套指数法则与链式法则更快，不必舍近求远。

### 高阶导数与莱布尼茨公式

对 $f'(x)$ 继续求导得到二阶导 $f''(x)$（加速度、曲率），乃至 $n$ 阶导 $f^{(n)}(x)$。若 $u, v$ 均 $n$ 阶可导，乘积的 $n$ 阶导数呈惊人的二项式对称结构，称作**莱布尼茨（Leibniz）公式**：

$$
(uv)^{(n)} = \sum_{k=0}^{n} \binom{n}{k} u^{(k)}\,v^{(n-k)}
$$

**数学归纳法证明**：$n=1$ 时即积法则 $(uv)' = u'v + uv'$。假设对 $n$ 成立，再求一次导并对第二项下标平移 $k\to k-1$：

$$
\begin{aligned}
(uv)^{(n+1)} &= \sum_{k=0}^{n}\binom{n}{k}\left[u^{(k+1)}v^{(n-k)} + u^{(k)}v^{(n+1-k)}\right] \\
&= u^{(n+1)}v + \sum_{k=1}^{n}\left[\binom{n}{k-1} + \binom{n}{k}\right]u^{(k)}v^{(n+1-k)} + uv^{(n+1)} \\
&= \sum_{k=0}^{n+1}\binom{n+1}{k}u^{(k)}v^{(n+1-k)}
\end{aligned}
$$

（中间一步用了帕斯卡恒等式 $\binom{n}{k-1}+\binom{n}{k}=\binom{n+1}{k}$。）例如求 $(x^2 e^x)^{(10)}$ 时，只需展开前 3 项（因为 $x^2$ 三阶以上导数全为零）：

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

括号内的三项经过整理恰好等于常数 $2$，结果异常简洁。取 $n=4$ 得 $(x^2\ln x)^{(4)}=-\dfrac{2}{x^2}$，与先求三阶导 $\dfrac2x$ 再求导的结果一致。可见当乘积中一个因子是低次多项式时，莱布尼茨公式只需保留少数几项，计算量远小于逐阶求导。

## 基本初等函数导数表与双曲函数

以下是微积分全书必须肌肉记忆的导数速查表，其中 $(\sin x)' = \cos x$ 直接由和差化积和第一章 $\frac{\sin h}{h}\to 1$ 推出：

$$
\frac{\sin(x+h)-\sin x}{h} = \cos\!\left(x+\frac{h}{2}\right)\frac{\sin(h/2)}{h/2} \xrightarrow{h\to 0} \cos x
$$

而 $(e^x)' = e^x$ 来自 $\lim_{h\to 0}\frac{e^h - 1}{h} = 1$（令 $t = e^h - 1$，则 $h = \ln(1+t)$，故 $\frac{t}{\ln(1+t)} = \frac{1}{\ln[(1+t)^{1/t}]} \to \frac{1}{\ln e} = 1$）。

| 函数 $f(x)$ | 导数 $f'(x)$ | 定义域说明 |
| :--- | :--- | :--- |
| $x^\alpha$（$\alpha\in\mathbb{R}$） | $\alpha x^{\alpha - 1}$ | 对一般实数 $\alpha$ 需 $x > 0$ |
| $a^x$（$a>0, a\ne 1$） | $a^x \ln a$ | $x\in\mathbb{R}$ |
| $\log_a x$ | $\dfrac{1}{x \ln a}$ | $x > 0$ |
| $\sin x,\ \cos x$ | $\cos x,\ -\sin x$ | $x\in\mathbb{R}$ |
| $\tan x,\ \cot x$ | $\sec^2 x,\ -\csc^2 x$ | 分母非零处 |
| $\sec x,\ \csc x$ | $\sec x\tan x,\ -\csc x\cot x$ | 分母非零处 |
| $\arcsin x,\ \arccos x$ | $\dfrac{1}{\sqrt{1-x^2}},\ -\dfrac{1}{\sqrt{1-x^2}}$ | $x\in(-1, 1)$ |
| $\arctan x,\ \operatorname{arccot} x$ | $\dfrac{1}{1+x^2},\ -\dfrac{1}{1+x^2}$ | $x\in\mathbb{R}$ |

另外在悬链线、相对论和神经网络激活函数中极为常见的**双曲函数（Hyperbolic Functions）**定义与求导如下：

$$
\sinh x = \frac{e^x - e^{-x}}{2}, \qquad \cosh x = \frac{e^x + e^{-x}}{2}, \qquad \tanh x = \frac{\sinh x}{\cosh x} = \frac{e^x - e^{-x}}{e^x + e^{-x}}
$$

它们满足双曲恒等式 $\cosh^2 x - \sinh^2 x = 1$（对比圆的 $\cos^2 x + \sin^2 x = 1$），且求导异常优雅（没有负号麻烦！）：

$$
(\sinh x)' = \cosh x, \qquad (\cosh x)' = \sinh x, \qquad (\tanh x)' = \frac{1}{\cosh^2 x} = 1 - \tanh^2 x
$$

最后一个等式 $(\tanh x)' = 1 - \tanh^2 x$ 正是经典 RNN/LSTM 反向传播时直接复用前向输出的捷径！

### 反双曲函数：对数表达式与导数

双曲函数的反函数称为**反双曲函数**，它们在积分表中比在求导表中更常见。由 $y=\sinh x$ 解出 $x$：$e^x=y+\sqrt{y^2+1}$，故：

$$
\operatorname{arsinh}x=\ln\left(x+\sqrt{x^2+1}\right),\qquad x\in\mathbb{R}
$$

类似地，$\cosh$ 在 $[0,+\infty)$ 上单调，$\tanh$ 在 $(-1,1)$ 上单调，分别得到：

$$
\operatorname{arcosh}x=\ln\left(x+\sqrt{x^2-1}\right)\ (x\ge1),\qquad
\operatorname{artanh}x=\frac12\ln\frac{1+x}{1-x}\ (|x|<1)
$$

用反函数求导法则可以很干净地求出导数。以 $y=\operatorname{arsinh}x$ 为例，$x=\sinh y$，于是 $\cosh y=\sqrt{1+\sinh^2y}=\sqrt{1+x^2}$，故：

$$
(\operatorname{arsinh}x)'=\frac{1}{(\sinh y)'}=\frac{1}{\cosh y}=\frac{1}{\sqrt{1+x^2}}
$$

同理：

$$
(\operatorname{arcosh}x)'=\frac{1}{\sqrt{x^2-1}}\ (x>1),\qquad
(\operatorname{artanh}x)'=\frac{1}{1-x^2}\ (|x|<1)
$$

例如 $(\operatorname{arsinh}(2x))'=\dfrac{2}{\sqrt{1+4x^2}}$；$(\operatorname{artanh}(\sin x))'=\dfrac{\cos x}{1-\sin^2x}=\sec x$（在 $\cos x\ne0$ 的区间）。使用这些公式前先核对定义域：$\operatorname{arcosh}x$ 只在 $x\ge1$ 有定义，$\operatorname{artanh}x$ 只在 $|x|<1$ 有定义，导数只在定义域内部有效。这些公式在第六章做根式积分时会再次出现：$\int\frac{dx}{\sqrt{1+x^2}}=\operatorname{arsinh}x+C$，$\int\frac{dx}{\sqrt{x^2-1}}=\operatorname{arcosh}x+C$（$x>1$），它们正是“反双曲函数为积分而生”的体现。

## 参数方程与极坐标求导

很多曲线不以 $y=f(x)$ 的显式形式出现，而是写成参数方程 $x=x(t)$、$y=y(t)$。此时把 $t$ 当作中间变量，由链式法则立刻得到：

$$
\frac{dy}{dx}=\frac{dy/dt}{dx/dt}=\frac{y'(t)}{x'(t)},\qquad x'(t)\ne0
$$

二阶导数则不能写成 $\frac{y''}{x''}$，而要对 $\frac{dy}{dx}$ 再关于 $x$ 求导，用链式法则补一个 $\frac{dt}{dx}=\frac1{x'}$：

$$
\frac{d^2y}{dx^2}
=\frac{d}{dt}\left(\frac{y'}{x'}\right)\cdot\frac{dt}{dx}
=\frac{y''x'-y'x''}{(x')^2}\cdot\frac1{x'}
=\frac{x'y''-y'x''}{(x')^3}
$$

**算例**：摆线 $x=t-\sin t$、$y=1-\cos t$。先求一阶导：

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

**极坐标**是参数方程的特例：$x=r(\theta)\cos\theta$、$y=r(\theta)\sin\theta$，以 $\theta$ 为参数。于是：

$$
\frac{dy}{dx}
=\frac{r'(\theta)\sin\theta+r(\theta)\cos\theta}{r'(\theta)\cos\theta-r(\theta)\sin\theta}
$$

例如对数螺线 $r=e^\theta$，$r'=e^\theta$，代入得：

$$
\frac{dy}{dx}
=\frac{\sin\theta+\cos\theta}{\cos\theta-\sin\theta}
=\tan\left(\theta+\frac\pi4\right)
$$

在 $\theta=0$ 处斜率为 $1$，在 $\theta=\frac\pi2$ 处斜率为 $-1$。再如心形线 $r=a(1+\cos\theta)$ 在 $\theta=\frac\pi2$ 处，$r=a$、$r'=-a$，代入得斜率为 $\dfrac{-a\cdot1+0}{0-a\cdot1}=1$。

**再算一例：椭圆的切线与二阶导**。取 $x=2\cos t$、$y=\sin t$，在 $t=\dfrac\pi4$ 处对应点 $\left(\sqrt2,\dfrac{\sqrt2}{2}\right)$。由公式 $\dfrac{dy}{dx}=-\dfrac12\cot t$，得斜率 $-\dfrac12$，切线为 $y-\dfrac{\sqrt2}{2}=-\dfrac12(x-\sqrt2)$，即 $y=-\dfrac12x+\sqrt2$。一般地，对 $x=a\cos t$、$y=b\sin t$，一阶导为 $-\dfrac ba\cot t$，二阶导为：

$$
\frac{d^2y}{dx^2}=-\frac{b}{a^2\sin^3t}
$$

当 $a=2$、$b=1$ 时等于 $-\dfrac{1}{4\sin^3t}$，在 $t=\dfrac\pi4$ 处为 $-\dfrac{1}{\sqrt2}$。这两步分别验证了参数方程的一阶与二阶导数公式。

极坐标的切线也可直接写出：例如 $r=e^\theta$ 在 $\theta=0$ 处对应点 $(1,0)$，斜率为 $1$，切线方程为 $y=x-1$。把极坐标化为参数方程再套用上述公式，是处理极坐标切线最稳妥的路径。

> [!TIP]
> 参数方程求二阶导的公式虽然可以背，但更稳的做法是记住推导链：先算 $\frac{dy}{dx}$（它是 $t$ 的函数），再对 $t$ 求导并除以 $\frac{dx}{dt}$。这样即使换成三阶导或极坐标，也不会把 $x'$、$y'$ 放错位置。

## Python 数值验证：解析导数对照差分

我们用对数求导得到的 $f(x) = x^x$ 在 $x=2$ 处的精确导数 $f'(2) = 4(\ln 2 + 1) \approx 6.772588722240$，对照前向差分 $\frac{f(x+h)-f(x)}{h}$ 与中心差分 $\frac{f(x+h)-f(x-h)}{2h}$ 的精度：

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

一眼就能看出：$h$ 每缩小 $10$ 倍，前向差分误差缩小 **$10$ 倍**（$O(h)$），而中心差分误差缩小 **$100$ 倍**（$O(h^2)$）！第五章我们将用泰勒余项严格揭开这一规律并算出最佳步长 $h^*$。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 将 $(x^x)'$ 错写成 $x\cdot x^{x-1}$ 或 $x^x\ln x$ | 误把变量底数当常数或把变量指数当常数 | 使用对数求导或重写为 $e^{x\ln x}$ 再套链式法则 |
| 写 $\left(\frac{u}{v}\right)' = \frac{u'v - uv'}{v^2}$ 时弄反分子符号 | 混淆减号顺序 | 记“上导下不导减上不导下导”，或始终写成 $uv^{-1}$ 套积法则 |
| 看到 $f(x)=\lvert x\rvert$ 连续就误认为在 $0$ 处可导 | 可导是比连续更强的光滑条件 | 分别验证左、右导数；尖点、折点与垂直切线处均不可导 |
| 用莱布尼茨记号 $\frac{dy}{dx}$ 把导数任意当普通分数拆约 | 一元链式法则貌似可行，但多元偏导 $\frac{\partial y}{\partial x}$ 绝不可随便约分 | 始终将导数视作差商极限，仅在确定满足链式法则时运用 |
| 隐函数求导后忘记保留 $y'$ 因子 | 把 $y$ 误当成与 $x$ 无关的常数 | 每遇到含 $y$ 的项求导后立刻乘上 $\frac{dy}{dx}$ |
| 把参数方程的二阶导写成 $y''(t)/x''(t)$ | 混淆了“对 $t$ 求导”与“对 $x$ 求导” | 用 $\frac{x'y''-y'x''}{(x')^3}$，或先求 $dy/dx$ 再除以 $x'(t)$ |
| 把 $(\operatorname{arsinh}x)'$ 写成 $\frac{1}{\sqrt{1-x^2}}$ | 与 $(\arcsin x)'$ 的公式混淆 | 反双曲函数的根号内是 $1+x^2$ 或 $x^2-1$；用反函数求导现推最稳 |

## 本章小结

本章完整构建了微分学的计算骨架：

- 导数不仅是割线斜率极限，更等价于最佳一阶线性逼近 $f(a+h) = f(a) + f'(a)h + o(h)$。
- 可导必连续（证明乘法/链式法则的隐藏前提），但连续未必可导。
- 积法则靠加减交叉项推出，链式法则靠辅助函数 $\phi$ 规避零增量除零漏洞，它直接对应深度学习计算图的反向传播。
- 反函数、隐函数、对数求导与莱布尼茨公式把几乎所有初等函数的高阶导数纳入统一框架。
- 反双曲函数、参数方程与极坐标把求导工具扩展到更一般的曲线与积分场景；当乘积中含有低次多项式时，莱布尼茨公式只需保留少数几项。

学会求导只是拿到一把利刃，真正释放威力是在下一章：借助**微分中值定理（费马 → 罗尔 → 拉格朗日 → 柯西）**，我们将打通导数与函数全局性态（单调性、凹凸性、洛必达法则与最优化）之间的桥梁。

## 动手练习与思考题

**练习 1**：用导数定义判断分段函数 $f(x) = \begin{cases} x^2 \sin(1/x), & x \ne 0 \\ 0, & x = 0 \end{cases}$ 在 $x=0$ 处是否可导；若可导，其导函数 $f'(x)$ 在 $x=0$ 处是否连续？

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

**练习 2**：求曲线 $x^3 + y^3 = 6xy$（笛卡尔叶形线）在点 $(3, 3)$ 处的切线方程。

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

**练习 3**：使用对数求导法计算 $y = (\sin x)^x$（$x \in (0, \pi)$）的一阶导数。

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

**练习 4（思考题）**：已知 $f(x)$ 在 $x=0$ 处满足 $\lim_{h\to 0}\dfrac{f(h)-f(-h)}{2h} = L$（对称导数存在），这是否一定意味着 $f$ 在 $x=0$ 处可导？

<details>
<summary>参考答案与解题思路</summary>

**不一定**！最简单的反例就是 $f(x) = |x|$：对任何 $h\ne 0$，有 $\dfrac{|h| - |-h|}{2h} = 0$，故对称导数极限存在且为 $0$，但 $f(x)=|x|$ 在 $x=0$ 处有尖点不可导！

甚至不连续的函数（如 $f(x)=\frac{1}{x}$ 在 $x\ne 0$ 且 $f(0)=0$ 的情形？此时分母 $h^2$ 仍发散；但若取 $f(x)=\mathbf{1}_{\{0\}}(x)$，即仅在 $0$ 处取 $1$ 其余全 $0$，对称差商恒为 $0$）也能有对称导数。因此对称导数存在只是可导的**必要条件**（对可导函数它必等于 $f'(0)$），绝非充分条件。

</details>
