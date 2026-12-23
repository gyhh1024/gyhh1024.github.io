---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 1
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 01 · 向量空间、基与线性无关
summary: 从几何与数据双视角建立向量空间直觉，掌握子空间判定、线性组合与张成、基与维数、线性无关判定，以及点积投影、范数与坐标变换。
---

## 本章目标与前置知识

线性代数的第一课，最容易被“坐标系”掩盖：我们在纸上画箭头，在代码里存数组，在神经网络里传张量，却很少停下来问——这些对象究竟满足什么规则？为什么有的集合对加法封闭、有的不封闭？为什么“三个向量线性相关”可以用一个矩阵的秩来判定？为什么换一组基，向量的数字全变了，但它表示的几何对象没有变？

本章把这些问题一次讲透：先从公理与反例出发建立**向量空间**与**子空间**的严格直觉，再沿着“线性组合 → 张成 → 线性无关 → 基与维数 → 坐标变换”这条主线，把矩阵的**秩**与方程组的可解性串起来；最后引入点积、范数、夹角、余弦相似度与正交投影，让几何与数据两条线索汇合。所有结论都配手算算例与可运行的 NumPy 验证。

前置知识只需要高中平面向量、解二元一次方程组，以及基础的 Python 与 NumPy 语法。如果你对“矩阵的秩”还停留在“非零行有几行”的模糊印象，本章会把它升级为可证明、可计算、可解释的核心不变量。

读完本章你应当能够：

- 用向量空间公理与“对加法、数乘封闭”两条判据判断集合是否为子空间，并构造典型反例。
- 把 $A\mathbf{x}=\mathbf{b}$ 解释为“$\mathbf{b}$ 是否是 $A$ 的列向量的线性组合”，并用 RREF 判定线性无关与计算秩。
- 严格定义基、维数与坐标，独立完成基变换矩阵的推导与数值计算。
- 计算 $L_1$、$L_2$、$L_\infty$ 范数、向量夹角与余弦相似度，并推导正交投影公式。
- 使用 NumPy 验证秩、坐标变换、投影正交性与零空间维数。

## 向量空间与子空间：从箭头到公理

设 $V$ 是一个非空集合，$\mathbb{R}$ 是实数域。如果在 $V$ 上定义了加法 $+$ 与数乘 $\cdot$，且对任意 $\mathbf{u},\mathbf{v},\mathbf{w}\in V$ 与 $a,b\in\mathbb{R}$ 满足以下八条规则，就称 $V$ 是实数域上的**向量空间**：

1. 加法交换律：$\mathbf{u}+\mathbf{v}=\mathbf{v}+\mathbf{u}$；
2. 加法结合律：$(\mathbf{u}+\mathbf{v})+\mathbf{w}=\mathbf{u}+(\mathbf{v}+\mathbf{w})$；
3. 存在零向量 $\mathbf{0}$，使 $\mathbf{u}+\mathbf{0}=\mathbf{u}$；
4. 每个 $\mathbf{u}$ 存在负向量 $-\mathbf{u}$，使 $\mathbf{u}+(-\mathbf{u})=\mathbf{0}$；
5. 数乘单位律：$1\mathbf{u}=\mathbf{u}$；
6. 数乘结合律：$a(b\mathbf{u})=(ab)\mathbf{u}$；
7. 数乘对向量加法分配：$a(\mathbf{u}+\mathbf{v})=a\mathbf{u}+a\mathbf{v}$；
8. 数乘对标量加法分配：$(a+b)\mathbf{u}=a\mathbf{u}+b\mathbf{u}$。

最熟悉的例子是 $\mathbb{R}^n$：把 $n$ 个实数排成一列，加法逐分量相加，数乘逐分量缩放。$\mathbb{R}^2$ 是平面箭头，$\mathbb{R}^3$ 是空间箭头，$\mathbb{R}^{1000}$ 可以是一张图像的像素向量，也可以是一段文本的嵌入向量。注意，向量不一定是“箭头”：次数不超过 $2$ 的多项式全体、$2\times 2$ 矩阵全体，在通常的加法与数乘下同样构成向量空间。**只要满足公理，名称不重要。**

但向量空间有一个“毒素”：它允许除法吗？不允许。它要求乘法吗？不要求。这解释了为什么子空间判定如此简单：**子空间只需要继承加法和数乘两种运算。**

设 $W\subseteq V$ 非空。称 $W$ 是 $V$ 的**子空间**，如果 $W$ 对加法和数乘封闭：

$$
\mathbf{u},\mathbf{v}\in W\implies \mathbf{u}+\mathbf{v}\in W,\qquad \mathbf{u}\in W,\ c\in\mathbb{R}\implies c\mathbf{u}\in W
$$

这两个条件加上 $W$ 非空，就能自动继承其余全部公理；并且由 $0\cdot\mathbf{u}=\mathbf{0}$ 可知，任何非空子空间都包含零向量，且对任意 $\mathbf{u}\in W$ 有 $-\mathbf{u}\in W$。因此在实际判定时，通常按三步走：**先看 $\mathbf{0}$ 是否在集合里；再验证加法封闭；最后验证数乘封闭。** 只要有一条失败，就不是子空间。

```svg
<!-- caption: 图 1-1：子空间的几何判据——过原点的直线对加法与数乘封闭；第一象限对加减法不封闭，因而只是“锥”而不是子空间 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="a1-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a1-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="a1-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- 左面板：过原点直线是子空间 -->
  <rect x="20" y="20" width="365" height="320" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="202" y="48" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">过原点直线：对加法、数乘封闭</text>
  <line x1="45" y1="215" x2="362" y2="215" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#a1-ink)"/>
  <line x1="195" y1="304" x2="195" y2="62" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#a1-ink)"/>
  <line x1="72" y1="338" x2="350" y2="60" stroke="var(--svg-accent)" stroke-width="8" opacity="0.16"/>
  <line x1="72" y1="338" x2="350" y2="60" stroke="var(--svg-accent)" stroke-width="1.6" stroke-dasharray="6,4"/>
  <line x1="195" y1="215" x2="140" y2="270" stroke="var(--svg-rose)" stroke-width="2.2" marker-end="url(#a1-rose)"/>
  <line x1="195" y1="215" x2="250" y2="160" stroke="var(--svg-accent)" stroke-width="2.4" marker-end="url(#a1-acc)"/>
  <line x1="195" y1="215" x2="305" y2="105" stroke="var(--svg-teal)" stroke-width="2.4" marker-end="url(#a1-teal)"/>
  <circle cx="195" cy="215" r="3.5" fill="var(--svg-ink)"/>
  <text x="176" y="232" font-size="12" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="258" y="156" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">u</text>
  <text x="313" y="101" font-size="12" font-weight="bold" fill="var(--svg-teal)" text-anchor="start">2u</text>
  <text x="130" y="288" font-size="12" font-weight="bold" fill="var(--svg-rose)" text-anchor="end">−u</text>
  <text x="202" y="300" font-size="11" fill="var(--svg-muted)" text-anchor="middle">W = span{(1,1)}</text>
  <rect x="42" y="312" width="322" height="20" rx="4" fill="var(--svg-accent-soft)"/>
  <text x="203" y="326" font-size="11" fill="var(--svg-accent)" text-anchor="middle">任意 u, v ∈ W 与 c ∈ R，都有 u+v ∈ W，cu ∈ W</text>

  <!-- 右面板：第一象限不是子空间 -->
  <rect x="415" y="20" width="365" height="320" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="597" y="48" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">第一象限：减法跑出集合</text>
  <rect x="575" y="78" width="176" height="142" fill="var(--svg-green-soft)" opacity="0.75"/>
  <line x1="575" y1="78" x2="575" y2="220" stroke="var(--svg-green)" stroke-width="1.4" stroke-dasharray="4,3"/>
  <line x1="575" y1="78" x2="751" y2="78" stroke="var(--svg-green)" stroke-width="1.4" stroke-dasharray="4,3"/>
  <line x1="445" y1="220" x2="765" y2="220" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#a1-ink)"/>
  <line x1="575" y1="322" x2="575" y2="62" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#a1-ink)"/>
  <line x1="575" y1="220" x2="630" y2="165" stroke="var(--svg-accent)" stroke-width="2.4" marker-end="url(#a1-acc)"/>
  <line x1="575" y1="220" x2="658" y2="198" stroke="var(--svg-teal)" stroke-width="2.4" marker-end="url(#a1-teal)"/>
  <line x1="575" y1="220" x2="548" y2="187" stroke="var(--svg-rose)" stroke-width="2.4" stroke-dasharray="5,3" marker-end="url(#a1-rose)"/>
  <circle cx="575" cy="220" r="3.5" fill="var(--svg-ink)"/>
  <text x="563" y="238" font-size="12" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="638" y="158" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">u</text>
  <text x="666" y="196" font-size="12" font-weight="bold" fill="var(--svg-teal)" text-anchor="start">v</text>
  <text x="540" y="178" font-size="11" font-weight="bold" fill="var(--svg-rose)" text-anchor="end">u − v</text>
  <text x="590" y="96" font-size="11" fill="var(--svg-green)" text-anchor="start">x ≥ 0, y ≥ 0</text>
  <text x="445" y="250" font-size="11" fill="var(--svg-muted)" text-anchor="start">u = (1, 1), v = (1.5, 0.4) 均在集合内</text>
  <text x="445" y="270" font-size="11" fill="var(--svg-rose)" text-anchor="start">但 u − v = (−0.5, 0.6) ∉ 第一象限</text>
  <rect x="440" y="292" width="320" height="34" rx="4" fill="var(--svg-rose-soft)"/>
  <text x="600" y="306" font-size="11" fill="var(--svg-ink)" text-anchor="middle">子空间必须对“取负”封闭，且必须包含原点</text>
  <text x="600" y="320" font-size="10" fill="var(--svg-muted)" text-anchor="middle">第一象限对加法、非负数乘封闭，却对减法不封闭</text>
</svg>
```

看几个典型例子：

- $W_1=\{(x,y)\in\mathbb{R}^2\mid y=2x\}$ 是子空间：零向量满足 $0=2\cdot 0$；若 $y_1=2x_1$、$y_2=2x_2$，则 $(y_1+y_2)=2(x_1+x_2)$，数乘同理。几何上它是一条过原点的直线。
- $W_2=\{(x,y)\in\mathbb{R}^2\mid x\ge 0,\ y\ge 0\}$ 不是子空间，因为它对减法不封闭：$(1,1)-(1.5,0.4)=(-0.5,0.6)$ 已经跑出第一象限。它甚至不包含“负数倍”，只对 $c\ge 0$ 封闭。
- $W_3=\{(x,y)\in\mathbb{R}^2\mid y=2x+1\}$ 不是子空间，因为零向量不在其中，无论怎么缩放都“绕过”原点。
- $W_4=\{(x,y,z)\in\mathbb{R}^3\mid x+y+z=0\}$ 是子空间：这是过原点的一张平面。验证时把条件写成线性方程，若 $x_1+y_1+z_1=0$ 且 $x_2+y_2+z_2=0$，相加立刻得 $(x_1+x_2)+(y_1+y_2)+(z_1+z_2)=0$。

> [!IMPORTANT]
> “过原点”不是一句几何口诀，而是代数事实：任何子空间必须包含 $\mathbf{0}$。不过“包含原点”只是必要条件，不是充分条件。例如两个过原点的直线的并集包含原点，却不对加法封闭，仍然不是子空间。真正要检查的是**对加法与数乘同时封闭**。

## 线性组合、张成与生成集

给定向量 $\mathbf{v}_1,\dots,\mathbf{v}_k\in V$ 与标量 $c_1,\dots,c_k\in\mathbb{R}$，称

$$
\mathbf{w}=c_1\mathbf{v}_1+c_2\mathbf{v}_2+\cdots+c_k\mathbf{v}_k
$$

为这组向量的一个**线性组合**。所有可能的线性组合构成的集合记作

$$
\operatorname{span}\{\mathbf{v}_1,\dots,\mathbf{v}_k\}=\left\{\sum_{i=1}^{k}c_i\mathbf{v}_i\ \middle|\ c_i\in\mathbb{R}\right\}
$$

称为这组向量的**张成空间**，$\{\mathbf{v}_1,\dots,\mathbf{v}_k\}$ 称为该空间的**生成集**。张成空间有两个基本性质：它一定是包含这 $k$ 个向量的最小子空间；并且任意子空间只要包含这组向量，就必然包含它们的全部线性组合。

在 $\mathbb{R}^2$ 中，$\operatorname{span}\{(1,0),(0,1)\}=\mathbb{R}^2$；$\operatorname{span}\{(1,2),(2,4)\}$ 只是一条直线，因为第二个向量是第一个的 $2$ 倍，张成时没有提供新方向。在 $\mathbb{R}^3$ 中，$\operatorname{span}\{(1,0,0),(0,1,0)\}$ 是 $xy$ 平面；再加一个 $(0,0,1)$ 就张成整个 $\mathbb{R}^3$；若加的是 $(1,1,0)$，仍然只在 $xy$ 平面里打转。

这里出现了一个贯穿全书的等式——**矩阵与向量的乘积，本质上是列向量的线性组合**。设 $A=[\mathbf{a}_1\ \mathbf{a}_2\ \cdots\ \mathbf{a}_n]$ 是 $m\times n$ 矩阵，$\mathbf{x}=(x_1,\dots,x_n)^T$，则

$$
A\mathbf{x}=x_1\mathbf{a}_1+x_2\mathbf{a}_2+\cdots+x_n\mathbf{a}_n
$$

因此，线性方程组 $A\mathbf{x}=\mathbf{b}$ 有解，当且仅当 $\mathbf{b}\in\operatorname{span}\{\mathbf{a}_1,\dots,\mathbf{a}_n\}$，也就是 $\mathbf{b}$ 落在 $A$ 的**列空间**里。以 $A=\begin{bmatrix}1&2\\3&4\end{bmatrix}$ 为例：取 $\mathbf{x}=(1,2)^T$，得 $1\cdot(1,3)^T+2\cdot(2,4)^T=(5,11)^T$；取 $\mathbf{x}=(-1,1)^T$，得 $-(1,3)^T+(2,4)^T=(1,1)^T$。由于 $\det(A)=-2\ne 0$，两列线性无关，它们张成整个 $\mathbb{R}^2$，所以任意 $\mathbf{b}$ 都能解出。

另一个重要直觉是：**向量的个数超过空间维数时，必然出现冗余。** 在 $\mathbb{R}^2$ 里任意取三个向量，例如 $(1,0)$、$(0,1)$、$(2,3)$，第三个可以写成前两个的组合 $2(1,0)+3(0,1)$，没有带来新的方向。严格表述是：$\mathbb{R}^n$ 中任意 $n+1$ 个向量都线性相关。这条结论会在下一节用秩来证明。

## 线性无关、线性相关与秩

称向量组 $\{\mathbf{v}_1,\dots,\mathbf{v}_k\}$ **线性无关**，如果方程

$$
c_1\mathbf{v}_1+c_2\mathbf{v}_2+\cdots+c_k\mathbf{v}_k=\mathbf{0}
$$

只有零解 $c_1=\cdots=c_k=0$。如果存在不全为零的系数使上式成立，则称该向量组**线性相关**。判定线性相关还有两种等价说法：

1. 至少有一个向量可以写成其余向量的线性组合；
2. 以这些向量为列的矩阵 $A$，其零空间 $\ker(A)$ 中含有非零向量，即 $A\mathbf{c}=\mathbf{0}$ 有非零解。

若矩阵 $A$ 的列向量为 $\mathbf{a}_1,\dots,\mathbf{a}_n$，把 $A$ 用初等行变换化为行最简形（RREF），则**主元列的个数就是矩阵的秩**，也等于列空间的维数；主元列对应的原始列向量构成列空间的一组基。于是有非常实用的判据：

$$
\mathbf{a}_1,\dots,\mathbf{a}_n\text{ 线性无关}\iff \operatorname{rank}(A)=n\iff A\mathbf{x}=\mathbf{0}\text{ 只有零解}
$$

当 $A$ 是 $n\times n$ 方阵时，还可以用行列式：$\det(A)\ne 0$ 等价于列向量线性无关（第 4 章会解释行列式正是“有向体积”）。

**算例**：判断 $\mathbf{v}_1=(1,0,1)^T$、$\mathbf{v}_2=(0,1,1)^T$、$\mathbf{v}_3=(1,2,3)^T$ 是否线性无关。以它们为列构造矩阵并做行变换：

$$
A=\begin{bmatrix}1&0&1\\0&1&2\\1&1&3\end{bmatrix}\xrightarrow{R_3\leftarrow R_3-R_1}\begin{bmatrix}1&0&1\\0&1&2\\0&1&2\end{bmatrix}\xrightarrow{R_3\leftarrow R_3-R_2}\begin{bmatrix}1&0&1\\0&1&2\\0&0&0\end{bmatrix}
$$

只有两个主元，故 $\operatorname{rank}(A)=2<3$，三个向量线性相关。从 RREF 直接读出关系：$v_3$ 对应的列为 $(1,2,0)^T$，即 $\mathbf{v}_3=\mathbf{v}_1+2\mathbf{v}_2$。代入验证：$(1,0,1)+2(0,1,1)=(1,2,3)$，完全吻合。

再试一组更容易“看走眼”的向量：$(1,2,3)$、$(4,5,6)$、$(7,8,9)$。任意两个都不成比例，直觉上似乎“三个方向都不同”，但

$$
\det\begin{bmatrix}1&4&7\\2&5&8\\3&6&9\end{bmatrix}=0,\qquad \operatorname{rank}=2
$$

事实上 $(7,8,9)=2(4,5,6)-(1,2,3)$。**两两不成比例只是线性无关的必要条件，绝不是充分条件**；三个向量可能共面，四个向量可能共三维空间。判定必须整体计算秩或行列式。

关于秩，还需要记住几个基本事实：$(m\times n)$ 矩阵的秩不超过 $\min(m,n)$；秩等于转置的秩 $\operatorname{rank}(A)=\operatorname{rank}(A^T)$；行秩等于列秩（第 3 章会给出证明）；若 $A$ 有 $n$ 列且 $\operatorname{rank}(A)=n$，称 $A$ **列满秩**，此时 $A\mathbf{x}=\mathbf{0}$ 只有零解。

## 基、维数与坐标

设 $V$ 是向量空间，$\mathcal{B}=\{\mathbf{b}_1,\dots,\mathbf{b}_n\}\subseteq V$。若 $\mathcal{B}$ 线性无关，且 $\operatorname{span}(\mathcal{B})=V$，则称 $\mathcal{B}$ 是 $V$ 的一组**基**，$n$ 称为 $V$ 的**维数**，记作 $\dim V=n$。基的两条要求缺一不可：无关保证表示不冗余，张成保证表示不遗漏。

- $\mathbb{R}^n$ 的标准基是 $\mathbf{e}_1,\dots,\mathbf{e}_n$，故 $\dim\mathbb{R}^n=n$。
- 平面 $x+y+z=0$ 的基可取 $(1,-1,0)$、$(1,0,-1)$，维数为 $2$。
- 直线 $\operatorname{span}\{(1,2)\}$ 的基是 $\{(1,2)\}$，维数为 $1$。
- 只含零向量的空间 $\{\mathbf{0}\}$ 的维数为 $0$，其基是空集。

基的核心价值在于**坐标的唯一性**：若 $\mathcal{B}$ 是一组基，则每个 $\mathbf{x}\in V$ 都能唯一地写成

$$
\mathbf{x}=x_1\mathbf{b}_1+x_2\mathbf{b}_2+\cdots+x_n\mathbf{b}_n
$$

其中系数向量 $(x_1,\dots,x_n)^T$ 称为 $\mathbf{x}$ 在基 $\mathcal{B}$ 下的**坐标**。唯一性证明只需两行：若有两种表示 $\mathbf{x}=\sum x_i\mathbf{b}_i=\sum y_i\mathbf{b}_i$，相减得 $\sum (x_i-y_i)\mathbf{b}_i=\mathbf{0}$，由线性无关立刻推出 $x_i=y_i$。

**算例**：在 $\mathbb{R}^2$ 中取基 $\mathcal{B}=\{(1,1),(1,-1)\}$，求 $\mathbf{x}=(3,1)$ 的坐标。设 $a(1,1)+b(1,-1)=(3,1)$，则

$$
a+b=3,\qquad a-b=1\implies a=2,\ b=1
$$

所以 $[\mathbf{x}]_{\mathcal{B}}=(2,1)^T$。同一个几何向量在标准基下的坐标是 $(3,1)^T$，在 $\mathcal{B}$ 下是 $(2,1)^T$——**坐标依赖基，向量本身不依赖基**。

把基向量按列拼成矩阵 $B=[\mathbf{b}_1\ \cdots\ \mathbf{b}_n]$，当 $V=\mathbb{R}^n$ 时便有

$$
\mathbf{x}=B[\mathbf{x}]_{\mathcal{B}},\qquad [\mathbf{x}]_{\mathcal{B}}=B^{-1}\mathbf{x}
$$

这就是坐标变换最核心的一行公式。注意这里 $B$ 必须可逆，也就是基向量必须线性无关。若基不构成整个空间（例如只是子空间的一组基），则 $B$ 不是方阵，坐标要通过“解 $B\mathbf{c}=\mathbf{x}$”来求，最小二乘、QR 与 SVD 都建立在这一视角上。

## 基变换与坐标变换

同一空间可以有无数组基。假设 $\mathcal{B}=\{\mathbf{b}_1,\dots,\mathbf{b}_n\}$ 与 $\mathcal{C}=\{\mathbf{c}_1,\dots,\mathbf{c}_n\}$ 都是 $\mathbb{R}^n$ 的基，那么同一个向量 $\mathbf{x}$ 有两种坐标：

$$
\mathbf{x}=B[\mathbf{x}]_{\mathcal{B}}=C[\mathbf{x}]_{\mathcal{C}}
$$

两边左乘 $C^{-1}$，得到从 $\mathcal{B}$ 坐标到 $\mathcal{C}$ 坐标的**坐标变换公式**：

$$
[\mathbf{x}]_{\mathcal{C}}=C^{-1}B[\mathbf{x}]_{\mathcal{B}}
$$

记 $P_{\mathcal{C}\leftarrow\mathcal{B}}=C^{-1}B$，称为从基 $\mathcal{B}$ 到基 $\mathcal{C}$ 的**过渡矩阵**。它的第 $j$ 列恰好是 $\mathbf{b}_j$ 在基 $\mathcal{C}$ 下的坐标，因为

$$
P_{\mathcal{C}\leftarrow\mathcal{B}}=C^{-1}[\mathbf{b}_1\ \cdots\ \mathbf{b}_n]=[[\mathbf{b}_1]_{\mathcal{C}}\ \cdots\ [\mathbf{b}_n]_{\mathcal{C}}]
$$

**算例**：取标准基 $\mathcal{E}=\{\mathbf{e}_1,\mathbf{e}_2\}$ 与 $\mathcal{C}=\{(1,1),(1,-1)\}$。因为 $C=\begin{bmatrix}1&1\\1&-1\end{bmatrix}$，$C^{-1}=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}$，故

$$
P_{\mathcal{C}\leftarrow\mathcal{E}}=C^{-1}I=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}
$$

对 $\mathbf{x}=(3,1)^T$，有 $[\mathbf{x}]_{\mathcal{C}}=\frac12(4,2)^T=(2,1)^T$，与上一节结果一致。反向的过渡矩阵满足 $P_{\mathcal{E}\leftarrow\mathcal{C}}=C$，其两列正是 $C$ 的坐标。一般地，

$$
P_{\mathcal{C}\leftarrow\mathcal{B}}=C^{-1}B,\qquad P_{\mathcal{B}\leftarrow\mathcal{C}}=(C^{-1}B)^{-1}=B^{-1}C
$$

且若还有第三组基 $\mathcal{D}$，则 $P_{\mathcal{D}\leftarrow\mathcal{C}}P_{\mathcal{C}\leftarrow\mathcal{B}}=P_{\mathcal{D}\leftarrow\mathcal{B}}$。这个“方向容易记反”的矩阵，会在第 2 章的相似变换与第 5 章的对角化 $A=PDP^{-1}$ 中反复出现：$P$ 的列就是特征向量基，$D$ 就是该基下的对角表示。

> [!TIP]
> 记忆方向时，永远回到等式 $B[\mathbf{x}]_{\mathcal{B}}=C[\mathbf{x}]_{\mathcal{C}}$，从“旧坐标在左、新坐标在右”出发解出 $[\mathbf{x}]_{\mathcal{C}}$，比死记“谁乘谁的逆”可靠得多。

## 点积、范数、夹角与正交投影

到目前为止，向量空间只有“加与数乘”，没有长度和角度。在 $\mathbb{R}^n$ 中引入**标准内积**（点积）：

$$
\mathbf{u}\cdot\mathbf{v}=\mathbf{u}^T\mathbf{v}=\sum_{i=1}^{n}u_iv_i
$$

它满足对称性、对第一变元的线性性，以及正定性 $\mathbf{u}\cdot\mathbf{u}\ge 0$，等号仅在 $\mathbf{u}=\mathbf{0}$ 时成立。由此定义 $L_2$ 范数 $\|\mathbf{u}\|_2=\sqrt{\mathbf{u}\cdot\mathbf{u}}$。更一般地，$L_p$ 范数定义为

$$
\|\mathbf{u}\|_p=\left(\sum_{i=1}^{n}|u_i|^p\right)^{1/p},\qquad p\ge 1
$$

最常用的三个成员是：$L_1$ 范数 $\|\mathbf{u}\|_1=\sum_i|u_i|$，$L_2$ 范数 $\|\mathbf{u}\|_2=\sqrt{\sum_i u_i^2}$，以及 $L_\infty$ 范数 $\|\mathbf{u}\|_\infty=\max_i|u_i|$。它们都满足三角不等式与齐次性。对 $\mathbf{u}=(3,-4)^T$，三者分别是 $7$、$5$、$4$；在 $\mathbb{R}^2$ 中，$L_1$ 单位球是菱形，$L_2$ 单位球是圆，$L_\infty$ 单位球是正方形。维数越高，三者差别越大，但相互等价：$\|\mathbf{x}\|_\infty\le\|\mathbf{x}\|_2\le\|\mathbf{x}\|_1\le\sqrt{n}\,\|\mathbf{x}\|_2$。

由点积可以定义夹角：对非零向量 $\mathbf{u},\mathbf{v}$，

$$
\cos\theta=\frac{\mathbf{u}\cdot\mathbf{v}}{\|\mathbf{u}\|_2\|\mathbf{v}\|_2},\qquad \theta\in[0,\pi]
$$

这个定义之所以合法，是因为**柯西–施瓦茨不等式** $|\mathbf{u}\cdot\mathbf{v}|\le\|\mathbf{u}\|_2\|\mathbf{v}\|_2$ 保证了右侧落在 $[-1,1]$ 内。该不等式的一个简洁证明是：考虑二次函数

$$
f(t)=\|t\mathbf{u}-\mathbf{v}\|_2^2=\|\mathbf{u}\|_2^2t^2-2(\mathbf{u}\cdot\mathbf{v})t+\|\mathbf{v}\|_2^2\ge 0
$$

它对所有 $t\in\mathbb{R}$ 非负，故判别式 $\Delta=4(\mathbf{u}\cdot\mathbf{v})^2-4\|\mathbf{u}\|_2^2\|\mathbf{v}\|_2^2\le 0$，开方即得。等号成立当且仅当两向量共线。当 $\mathbf{u}\cdot\mathbf{v}=0$ 时称两向量**正交**，此时 $\cos\theta=0$。

夹角公式在数据科学中直接演化为**余弦相似度**：

$$
\operatorname{cos}(a,b)=\frac{a\cdot b}{\|a\|_2\|b\|_2}
$$

它只关心方向、不关心长度，因此广泛用于文本与嵌入检索。取用户评分向量 $a=(1,2,1)^T$、$b=(1,1,0)^T$，有 $a\cdot b=3$、$\|a\|_2=\sqrt{6}$、$\|b\|_2=\sqrt{2}$，于是

$$
\cos(a,b)=\frac{3}{\sqrt{12}}=\frac{\sqrt{3}}{2}\approx 0.8660
$$

尽管两位用户给第一个条目的打分不同，他们的偏好方向仍高度一致。

**正交投影**回答的是另一个基础问题：给定 $\mathbf{u}$ 和一条由 $\mathbf{v}$ 张成的直线，在直线上找一点“离 $\mathbf{u}$ 最近”，应该落在哪里？设投影为 $t\mathbf{v}$，最小化 $\|\mathbf{u}-t\mathbf{v}\|_2^2$，对 $t$ 求导并令其为零：

$$
\frac{d}{dt}\|\mathbf{u}-t\mathbf{v}\|_2^2=-2\mathbf{v}\cdot(\mathbf{u}-t\mathbf{v})=0\implies t=\frac{\mathbf{u}\cdot\mathbf{v}}{\mathbf{v}\cdot\mathbf{v}}
$$

因此

$$
\operatorname{proj}_{\mathbf{v}}\mathbf{u}=\frac{\mathbf{u}\cdot\mathbf{v}}{\mathbf{v}\cdot\mathbf{v}}\mathbf{v},\qquad \mathbf{r}=\mathbf{u}-\operatorname{proj}_{\mathbf{v}}\mathbf{u}
$$

残差 $\mathbf{r}$ 与 $\mathbf{v}$ 正交：$\mathbf{r}\cdot\mathbf{v}=\mathbf{u}\cdot\mathbf{v}-(\mathbf{u}\cdot\mathbf{v})=0$。几何上，$\mathbf{u}$ 被正交分解为平行分量与垂直分量，且满足勾股定理 $\|\mathbf{u}\|_2^2=\|\operatorname{proj}\|_2^2+\|\mathbf{r}\|_2^2$。注意区分两个量：**有符号投影长度**是 $\mathbf{u}\cdot\mathbf{v}/\|\mathbf{v}\|_2$（可正可负），**投影向量**是它再乘单位方向 $\mathbf{v}/\|\mathbf{v}\|_2$ 的结果。

**算例**：取 $\mathbf{u}=(3,4)^T$、$\mathbf{v}=(1,2)^T$。$\mathbf{u}\cdot\mathbf{v}=11$，$\mathbf{v}\cdot\mathbf{v}=5$，故投影向量为 $\frac{11}{5}(1,2)^T=(2.2,4.4)^T$，残差为 $(0.8,-0.4)^T$，验证 $(0.8,-0.4)\cdot(1,2)=0.8-0.8=0$。若取 $\mathbf{v}$ 为单位向量 $\hat{\mathbf{v}}$，公式简化为 $\operatorname{proj}_{\hat{\mathbf{v}}}\mathbf{u}=(\mathbf{u}\cdot\hat{\mathbf{v}})\hat{\mathbf{v}}$，第 6 章的 Gram-Schmidt 正是反复执行这一动作。

```svg
<!-- caption: 图 1-2：正交投影的几何分解——u 在 v 方向上的投影与垂直残差，以及范数、夹角与余弦相似度的计算卡片 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a2-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="a2-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a2-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="a2-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- 左面板：投影几何 -->
  <rect x="20" y="20" width="490" height="320" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="265" y="48" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">u = 平行分量 + 垂直残差（残差与 v 正交）</text>
  <line x1="90" y1="270" x2="470" y2="270" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3,3"/>
  <line x1="90" y1="270" x2="365" y2="270" stroke="var(--svg-ink)" stroke-width="2.2" marker-end="url(#a2-ink)"/>
  <line x1="90" y1="270" x2="227.5" y2="105" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#a2-acc)"/>
  <line x1="90" y1="270" x2="227.5" y2="270" stroke="var(--svg-green)" stroke-width="5" opacity="0.8"/>
  <line x1="227.5" y1="270" x2="227.5" y2="108" stroke="var(--svg-teal)" stroke-width="2.2" stroke-dasharray="5,4" marker-end="url(#a2-teal)"/>
  <polyline points="213,270 213,256 227.5,256" fill="none" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <path d="M 130 270 A 40 40 0 0 0 115.6 239.3" fill="none" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="132" y="247" font-size="12" fill="var(--svg-amber)" text-anchor="start">θ</text>
  <circle cx="90" cy="270" r="3.5" fill="var(--svg-ink)"/>
  <text x="80" y="288" font-size="12" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="374" y="276" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="start">v</text>
  <text x="214" y="100" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="end">u</text>
  <text x="242" y="290" font-size="11" font-weight="bold" fill="var(--svg-green)" text-anchor="start">proj_v u = (11/5) v</text>
  <text x="242" y="180" font-size="11" font-weight="bold" fill="var(--svg-teal)" text-anchor="start">r = u − proj_v u</text>
  <text x="242" y="198" font-size="11" fill="var(--svg-muted)" text-anchor="start">r · v = 0</text>
  <text x="45" y="326" font-size="11" fill="var(--svg-muted)" text-anchor="start">例：u = (3, 4), v = (1, 2) ⇒ proj = (2.2, 4.4), r = (0.8, −0.4)</text>

  <!-- 右面板：公式卡片 -->
  <rect x="530" y="20" width="250" height="320" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="655" y="48" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">公式与数值速查</text>
  <rect x="545" y="62" width="220" height="68" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="655" y="84" font-size="11" fill="var(--svg-ink)" text-anchor="middle">proj_v u = (u·v / v·v) · v</text>
  <text x="655" y="103" font-size="11" fill="var(--svg-ink)" text-anchor="middle">cos θ = (u·v) / (‖u‖₂ ‖v‖₂)</text>
  <text x="655" y="121" font-size="10" fill="var(--svg-muted)" text-anchor="middle">|u·v| ≤ ‖u‖₂‖v‖₂（柯西–施瓦茨）</text>
  <rect x="545" y="142" width="220" height="82" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="555" y="162" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="start">范数示例：u = (3, −4)</text>
  <text x="555" y="182" font-size="11" fill="var(--svg-teal)" text-anchor="start">L1 = |3| + |−4| = 7</text>
  <text x="555" y="200" font-size="11" fill="var(--svg-green)" text-anchor="start">L2 = √(9 + 16) = 5</text>
  <text x="555" y="218" font-size="11" fill="var(--svg-rose)" text-anchor="start">L∞ = max(3, 4) = 4</text>
  <rect x="545" y="236" width="220" height="88" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="555" y="256" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="start">余弦相似度</text>
  <text x="555" y="276" font-size="11" fill="var(--svg-ink)" text-anchor="start">a = (1, 2, 1), b = (1, 1, 0)</text>
  <text x="555" y="295" font-size="11" fill="var(--svg-ink)" text-anchor="start">a·b = 3, ‖a‖₂ = √6, ‖b‖₂ = √2</text>
  <text x="555" y="314" font-size="11" font-weight="bold" fill="var(--svg-teal)" text-anchor="start">cos = 3 / √12 ≈ 0.8660</text>
</svg>
```

## NumPy 验证算例

下面用两段可运行代码把本章的关键计算落到实践中：第一段验证秩、基变换、范数、投影与余弦相似度；第二段手写一个带主元选取的 RREF，把“秩 = 主元个数”“零空间维数 = 列数 − 秩”变成可复现的输出。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# 1) 线性无关与秩：三列向量中只有两列独立
A = np.array([[1.0, 2.0, 3.0],
              [2.0, 4.0, 6.0],
              [1.0, 0.0, 1.0]])
print("rank(A) =", np.linalg.matrix_rank(A))

# 2) 基变换：求 x 在基 B 下的坐标
B = np.array([[1.0, 1.0, 0.0],
              [1.0, 0.0, 1.0],
              [0.0, 1.0, 1.0]])
x = np.array([2.0, 1.0, 0.0])
coords = np.linalg.solve(B, x)
print("coords in B =", coords)
print("reconstruct B @ coords =", B @ coords)

# 3) 范数、投影与正交残差
u = np.array([3.0, 4.0])
v = np.array([1.0, 2.0])
print("L1, L2, Linf =", np.abs(u).sum(), np.linalg.norm(u), np.abs(u).max())
proj = (u @ v) / (v @ v) * v
residual = u - proj
print("proj_v(u) =", proj)
print("residual =", residual)
print(f"residual . v = {residual @ v:.2e}")

# 4) 余弦相似度
a = np.array([1.0, 2.0, 1.0])
b = np.array([1.0, 1.0, 0.0])
cos = (a @ b) / (np.linalg.norm(a) * np.linalg.norm(b))
print(f"cosine(a, b) = {cos:.4f}")
```

运行后得到：

```text
rank(A) = 2
coords in B = [ 1.5  0.5 -0.5]
reconstruct B @ coords = [2. 1. 0.]
L1, L2, Linf = 7.0 5.0 4.0
proj_v(u) = [2.2 4.4]
residual = [ 0.8 -0.4]
residual . v = -8.88e-16
cosine(a, b) = 0.8660
```

注意 `residual . v = -8.88e-16` 而不是精确的 $0$：这是浮点舍入误差，量级在机器精度附近，说明投影确实正交。第二段代码实现 RREF，并顺便验证零空间维数：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def rref(M, tol=1e-10):
    """带部分主元选取的 RREF，返回 (行最简形, 秩)"""
    A = np.array(M, dtype=float, copy=True)
    rows, cols = A.shape
    r = 0
    for c in range(cols):
        pivot = r + int(np.argmax(np.abs(A[r:, c])))
        if abs(A[pivot, c]) < tol:
            continue
        A[[r, pivot]] = A[[pivot, r]]
        A[r] /= A[r, c]
        for i in range(rows):
            if i != r:
                A[i] -= A[i, c] * A[r]
        r += 1
        if r == rows:
            break
    A[np.abs(A) < tol] = 0.0
    return A, r


A = np.array([[1.0, 2.0, 3.0],
              [2.0, 4.0, 6.0],
              [1.0, 0.0, 1.0]])
R, rank = rref(A)
print("RREF(A) =\n", R)
print("rank =", rank, " nullity =", A.shape[1] - rank)
print("nullspace basis =", np.array([-1.0, -1.0, 1.0]))
```

输出为：

```text
RREF(A) =
 [[1. 0. 1.]
 [0. 1. 1.]
 [0. 0. 0.]]
rank = 2  nullity = 1
nullspace basis = [-1. -1.  1.]
```

从 RREF 可以直接读出：第 1、3 列是主元列，故原矩阵第 1、3 列构成列空间的一组基；自由变量只有 $x_3$ 一个，令 $x_3=1$ 得 $x_1=-1$、$x_2=-1$，零空间由 $(-1,-1,1)^T$ 张成，维数为 $3-2=1$。这与“秩–零化度定理”完全一致，第 3 章将给出它的完整证明。

> [!NOTE]
> 数值计算中判定“线性相关”要极其小心。`np.linalg.matrix_rank` 默认用 SVD 的奇异值阈值判断，而手写的 `tol` 是绝对阈值。若矩阵元素量级很大或很小，应使用相对阈值，或直接观察奇异值谱。数学上的“秩”是精确概念，浮点世界里的“数值秩”则是带容差的近似——第 7 章会系统讨论。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 把第一象限、不过原点的直线当作子空间 | 只验证了加法与正数乘，忽略了零向量与“取负”封闭性 | 先用三条判据逐条检查；或直接找反例：$-\mathbf{u}$ 是否仍在集合内 |
| 认为“两两不成比例”就是线性无关 | 线性无关是整体性质，三个向量可能共面 | 以向量为列做 RREF 看主元个数，或对 $n$ 个 $n$ 维向量算行列式 |
| 把 $3\times 5$ 矩阵说成“可逆” | 可逆只对方阵有定义；秩最多为 $\min(m,n)$ | 先检查形状；非方阵只能谈列满秩、行满秩或左/右逆 |
| 基变换矩阵方向弄反，坐标回代对不上 | 混淆 $P_{\mathcal{C}\leftarrow\mathcal{B}}=C^{-1}B$ 与 $B^{-1}C$ | 从 $B[\mathbf{x}]_{\mathcal{B}}=C[\mathbf{x}]_{\mathcal{C}}$ 重新推导，并代入 $B@\text{coords}$ 验证 |
| 投影长度与投影向量混用 | 把标量 $\mathbf{u}\cdot\mathbf{v}/\|\mathbf{v}\|_2$ 当成了向量 | 记住带方向的结果是 $(\mathbf{u}\cdot\mathbf{v}/\mathbf{v}\cdot\mathbf{v})\mathbf{v}$；单位基下才可少写分母 |
| 用 `abs(x) < 1e-12` 判定浮点向量为零 | 未考虑数据量级与误差累积，绝对阈值不可靠 | 使用相对误差或 SVD 截断；判定线性相关时设相对容差并检查奇异值间隙 |

## 本章小结

- 向量空间由八条公理刻画；子空间的判定只看三条：非空、对加法封闭、对数乘封闭，任何子空间必含零向量。
- 线性组合与张成把“解方程”翻译成“向量是否落在列空间”；$A\mathbf{x}=\mathbf{b}$ 有解当且仅当 $\mathbf{b}$ 是 $A$ 的列向量的线性组合。
- 线性无关等价于零空间只有零向量，也等价于以这些向量为列的矩阵列满秩；用 RREF 的主元个数判定，比逐对看比例可靠。
- 基是“无关 + 张成”的平衡点；坐标依赖基，向量本身不依赖基；坐标变换由 $[\mathbf{x}]_{\mathcal{C}}=C^{-1}B[\mathbf{x}]_{\mathcal{B}}$ 给出。
- 点积同时给出长度、夹角与投影；柯西–施瓦茨不等式保证余弦相似度落在 $[-1,1]$；投影残差与投影方向正交，是第 6 章最小二乘的几何种子。

下一章，我们将把矩阵从“静态的数列”升级为“动态的线性变换”，从高斯消元出发推导 LU 分解与带部分主元的 $PA=LU$，并手写一个可运行的 LU 求解器。

## 动手练习与思考题

**练习 1**：证明 $W=\{(x,y,z)\in\mathbb{R}^3\mid x+2y-z=0\}$ 是 $\mathbb{R}^3$ 的子空间，并求 $W$ 的一组基与维数。

<details>
<summary>参考答案与解题思路</summary>

先验零向量：$0+2\cdot 0-0=0$，故 $\mathbf{0}\in W$。

加法封闭：设 $(x_1,y_1,z_1),(x_2,y_2,z_2)\in W$，则 $x_1+2y_1-z_1=0$，$x_2+2y_2-z_2=0$。两式相加得

$$
(x_1+x_2)+2(y_1+y_2)-(z_1+z_2)=0
$$

故两向量之和仍在 $W$ 中。数乘封闭：对 $c\in\mathbb{R}$，有 $cx_1+2cy_1-cz_1=c(x_1+2y_1-z_1)=0$，故 $c(x_1,y_1,z_1)\in W$。因此 $W$ 是子空间。

由约束 $z=x+2y$，任意元素可写成

$$
(x,y,z)=(x,y,x+2y)=x(1,0,1)+y(0,1,2)
$$

令 $x=1,y=0$ 与 $x=0,y=1$ 得 $\mathbf{b}_1=(1,0,1)$、$\mathbf{b}_2=(0,1,2)$。若 $c_1\mathbf{b}_1+c_2\mathbf{b}_2=\mathbf{0}$，由第一、第二分量立刻得 $c_1=c_2=0$，故两向量线性无关；又它们张成 $W$，所以构成基，$\dim W=2$。几何上 $W$ 是法向量 $(1,2,-1)$ 且过原点的平面。

</details>

**练习 2**：判断向量组 $(1,2,3)^T,(4,5,6)^T,(7,8,9)^T$ 的线性相关性，求其秩与一组基，并写出一个线性关系。

<details>
<summary>参考答案与解题思路</summary>

以三向量为列构造矩阵并做行变换：

$$
\begin{bmatrix}1&4&7\\2&5&8\\3&6&9\end{bmatrix}
\xrightarrow[R_3\leftarrow R_3-3R_1]{R_2\leftarrow R_2-2R_1}
\begin{bmatrix}1&4&7\\0&-3&-6\\0&-6&-12\end{bmatrix}
\xrightarrow{R_3\leftarrow R_3-2R_2}
\begin{bmatrix}1&4&7\\0&-3&-6\\0&0&0\end{bmatrix}
$$

秩为 $2$，小于向量个数 $3$，故线性相关。主元列为第 1、2 列，因此 $(1,2,3)^T$ 与 $(4,5,6)^T$ 构成列空间的一组基。由 RREF 继续化简可得 $x_3$ 为自由变量，令 $x_3=1$，解得 $x_2=-2$、$x_1=1$，即

$$
(1,2,3)^T-2(4,5,6)^T+(7,8,9)^T=\mathbf{0}
$$

也就是 $(7,8,9)^T=2(4,5,6)^T-(1,2,3)^T$。也可直接验算行列式：$\det=0$。

</details>

**练习 3**：设基 $\mathcal{B}=\{(1,1),(1,-1)\}$，基 $\mathcal{C}=\{(2,1),(1,2)\}$。求过渡矩阵 $P_{\mathcal{C}\leftarrow\mathcal{B}}$，并验证 $[3,1]^T$ 在两组基下的坐标满足变换公式。

<details>
<summary>参考答案与解题思路</summary>

先算 $C^{-1}$。$\det(C)=2\cdot 2-1\cdot 1=3$，故

$$
C^{-1}=\frac13\begin{bmatrix}2&-1\\-1&2\end{bmatrix}
$$

于是

$$
P_{\mathcal{C}\leftarrow\mathcal{B}}=C^{-1}B
=\frac13\begin{bmatrix}2&-1\\-1&2\end{bmatrix}\begin{bmatrix}1&1\\1&-1\end{bmatrix}
=\frac13\begin{bmatrix}1&3\\1&-3\end{bmatrix}
=\begin{bmatrix}1/3&1\\1/3&-1\end{bmatrix}
$$

检查两列：第一列 $(1/3,1/3)^T$ 表示 $\mathbf{b}_1=(1,1)$ 在 $\mathcal{C}$ 下的坐标，因为 $\frac13(2,1)+\frac13(1,2)=(1,1)$；第二列 $(1,-1)^T$ 表示 $\mathbf{b}_2=(1,-1)$ 在 $\mathcal{C}$ 下的坐标，因为 $(2,1)-(1,2)=(1,-1)$。

对 $\mathbf{x}=(3,1)^T$：在 $\mathcal{B}$ 下，解 $a(1,1)+b(1,-1)=(3,1)$ 得 $(2,1)^T$；在 $\mathcal{C}$ 下，解 $2a+b=3$、$a+2b=1$ 得 $(5/3,-1/3)^T$。验证：

$$
P\begin{bmatrix}2\\1\end{bmatrix}
=\begin{bmatrix}2/3+1\\2/3-1\end{bmatrix}
=\begin{bmatrix}5/3\\-1/3\end{bmatrix}
$$

与直接求解一致，变换方向无误。

</details>

**练习 4（思考题）**：设两位用户对三部电影的评分向量为 $a=(5,3,0)^T$ 与 $b=(4,4,1)^T$。计算余弦相似度并解释其含义；如果把评分都乘以 $10$，余弦相似度会如何变化？若改用欧氏距离，结果又会如何？

<details>
<summary>参考答案与解题思路</summary>

点积 $a\cdot b=5\cdot 4+3\cdot 4+0\cdot 1=32$。范数：

$$
\|a\|_2=\sqrt{25+9+0}=\sqrt{34},\qquad \|b\|_2=\sqrt{16+16+1}=\sqrt{33}
$$

因此

$$
\cos(a,b)=\frac{32}{\sqrt{34\cdot 33}}=\frac{32}{\sqrt{1122}}\approx\frac{32}{33.4963}\approx 0.9553
$$

说明两位用户的评分方向高度一致，可以认为偏好相似。但也要注意，两人对第三部电影的态度（$0$ 分与 $1$ 分）被其余较大的评分掩盖，余弦相似度并不能区分“都讨厌”与“都无感”。

若把所有评分乘以 $10$，向量变为 $10a$ 与 $10b$，点积与两个范数都放大 $100$ 倍，余弦相似度不变：$\cos(10a,10b)=\cos(a,b)$。但欧氏距离

$$
\|a-b\|_2=\|(1,-1,-1)^T\|_2=\sqrt3\approx 1.732
$$

会放大为 $10\sqrt3\approx 17.32$。这说明余弦相似度对整体缩放不敏感、只比较方向；欧氏距离同时受方向和长度影响。实际系统中常对向量先做归一化，再比较方向。

</details>
