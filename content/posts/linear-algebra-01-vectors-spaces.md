---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 1
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 01 · 向量空间、基与线性无关
summary: 用程序员视角重学向量空间：把子空间判定、秩与线性无关、基变换写成可运行 NumPy 代码，讲透余弦相似度、投影与最小二乘直觉，附面试速查、排错命令和检索实战任务。
---

## 本章目标与前置知识

写代码时，向量是 `np.array([1.0, 2.0, 3.0])`，矩阵是二维数组，嵌入向量是模型输出的一行浮点数。我们不缺“怎么存”，缺的是判断：这堆数到底张成几个方向？两个向量有多像？一个特征矩阵是不是有冗余列？一个检索分数为什么忽高忽低？这一章就是给这些问题一套共同语言。

和传统教材不同，这里先讲“用在哪、代码怎么写、坏了怎么查”，再把公理、证明和多步推导折起来。原章的手算例题、NumPy 验证和图都会保留；第一遍读可以把折叠块全部跳过，只跑代码、看结论、记住失效场景。等到面试被追问“为什么”或者线上结果反直觉时，再回来点开。

前置知识只需要高中平面向量、解二元一次方程组，以及基础 Python 和 NumPy。NumPy 的 `@`、`np.linalg.solve`、`np.linalg.matrix_rank` 会反复出现；不确定参数含义时，先用 `help()` 查，再对照本章的排错步骤。

读完本章你应当能够：

1. **能写出**子空间判定：检查零向量、加法封闭、数乘封闭，并用“第一象限”“两条直线并集”等反例解释为什么只验证加法不够。
2. **能判断**线性无关与秩：用 RREF 或 SVD 找出主元方向，解释“两两不成比例却线性相关”，并排查浮点误差下的数值秩。
3. **能完成**基与坐标变换：用 `np.linalg.solve(B, x)` 求坐标，用 `C^{-1}B` 做过渡，并反向回代验证方向没弄反。
4. **能实现并自检**点积、L1/L2/L∞ 范数、余弦相似度和正交投影；用残差与方向向量点积接近 0 判断投影写对了没有。
5. **能解释** `A x = b` 的列空间含义、零空间与秩的关系，并说清余弦相似度、欧氏距离、嵌入检索之间的工程取舍。
6. **面试能答**“秩是什么”“线性无关怎么判”“余弦相似度和欧氏距离怎么选”“最小二乘的几何意义”，现场写出关键公式和一段能跑的验证代码。

---

## 程序员视角：这章用在哪

不做算法工程师，这章依然每天都在你的代码旁边。后端做搜索与推荐，用户特征、物品标签、文本嵌入都是向量；召回阶段算相似度、去重阶段判重复、排序阶段组合多个分数，底层全是点积、范数、余弦相似度和归一化。客户端和图形方向更直接：相机有基向量，鼠标拾取要做投影，2D/3D 变换就是矩阵乘向量，法线、切线和光照都依赖“方向”而非“位置”。数据工程里，一张用户特征表就是矩阵，重复列、常量列、共线特征会让求解器报奇异或给出离谱系数，这正是秩与线性无关要处理的事。

线上最容易翻车的地方，往往不是“公式忘了”，而是语义用错。用点积当相似度却忘了归一化，长度大的文档永远排前面；嵌入里混进零向量，`normalize` 直接产生 `NaN`，整批检索结果变成 `nan`；做特征时把“日期”和“日期+1”同时放进设计矩阵，秩亏，最小二乘解不唯一，不同机器的系数看起来完全不同；图形里坐标变换方向搞反，物体飞到屏幕外。再往下走，PCA、降维、最小二乘拟合、SVD 这些词都会回来找这一章：它们分别对应“找主要方向”“投影后残差最小”“把矩阵拆成秩一组合”。

面试也不会考你背八条公理。高频问法是：候选集里为什么用余弦而不是欧氏距离？`A` 是 3×5 时它能不能“求逆”？奇异系统为什么可能无解也可能无穷多解？`rank` 在工程上到底衡量什么？怎么判断两个向量“几乎平行”？最小二乘解为什么落在行空间？这些问题答得出来，比会手算行列式更值钱。

哪些可以第一遍跳过？八条公理的逐条核对、柯西–施瓦茨不等式的完整证明、高维空间的几何直觉、数值秩的完整 SVD 理论（第 7 章展开）都可以晚点看；但“子空间三条判据”“秩 = 独立方向数”“投影残差正交”“余弦先归一化”必须练熟。

- **真实场景**：用户/物品特征矩阵、文本与图像嵌入检索、推荐召回、去重聚类、2D/3D 坐标变换、法线与投影、PCA 预处理。
- **常见技术栈**：NumPy / SciPy / PyTorch、scikit-learn、FAISS / pgvector / Milvus / Qdrant、three.js / GLM / Unity；焦点不是某个 API，而是向量语义。
- **面试关联**：秩与线性无关、`A x = b` 的可解性、点积的几何意义、余弦相似度 vs 欧氏距离、投影与最小二乘、PCA 的直觉。
- **可以晚点看**：公理逐条证明、柯西–施瓦茨证明、高维范数等价、SVD 数值秩；先抓住“判据 + 自检 + 失效场景”。
- **最快的自检**：投影后的残差与投影方向点积应接近 0；归一化后 `q @ d` 应等于余弦；`rank` 与 `shape` 一起打印；浮点判零用相对阈值而不是 `== 0`。

---

## 向量空间与子空间：从箭头到公理

在代码里，“向量”通常就是一个一维数组。你很少会追问 NumPy 满不满足加法交换律——它当然满足。真正需要你判断的是：**我自定义的这个集合，对加法和数乘封闭吗？** 比如“所有满足某个约束的误差向量”“所有可能的输出方向”“所有平方和为 1 的向量”。如果集合不封闭，后面的张成、基、投影都无从谈起。

**子空间判据（工程版）**：集合 W 先包含零向量，再验证两条——任取 W 中两个向量，它们的和仍在 W；任取 W 中一个向量和任意实数，它的数乘仍在 W。三条都过，才是子空间。排查时先查零向量，因为最快；再找一个具体反例，比背定义可靠。

| 集合 | 是否子空间 | 一句话理由 |
| :--- | :--- | :--- |
| 过原点直线 `y = 2x` | 是 | 相加、缩放后仍在这条直线上 |
| 第一象限 `x ≥ 0, y ≥ 0` | 否 | 对正数乘封闭，但减法和负数倍会跑出第一象限 |
| 不过原点的直线 `y = 2x + 1` | 否 | 不包含零向量，怎么缩放都绕不过原点 |
| 过原点平面 `x + y + z = 0` | 是 | 两个解相加、数乘后仍满足约束 |
| 两条过原点直线的并集 | 否 | 各自封闭，但来自不同直线的两个向量相加就出界了 |

注意最后一行：**包含零向量只是必要条件，不是充分条件。** “过原点”很好用，但两条过原点的直线并在一起，取各自一个非零向量相加，结果通常不在并集里。真正要检查的是对加法和数乘同时封闭。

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

<details>
<summary>数学推导（可选看）：八条公理、封闭性判据与四个典型例子</summary>

**向量空间的八条公理。** 设 $V$ 非空，实数域为 $\mathbb{R}$，加法与数乘满足：对任意 $\mathbf{u},\mathbf{v},\mathbf{w}\in V$ 与 $a,b\in\mathbb{R}$，

1. 加法交换律：$\mathbf{u}+\mathbf{v}=\mathbf{v}+\mathbf{u}$；
2. 加法结合律：$(\mathbf{u}+\mathbf{v})+\mathbf{w}=\mathbf{u}+(\mathbf{v}+\mathbf{w})$；
3. 存在零向量：$\mathbf{u}+\mathbf{0}=\mathbf{u}$；
4. 存在负向量：$\mathbf{u}+(-\mathbf{u})=\mathbf{0}$；
5. 数乘单位律：$1\mathbf{u}=\mathbf{u}$；
6. 数乘结合律：$a(b\mathbf{u})=(ab)\mathbf{u}$；
7. 数乘对向量加法分配：$a(\mathbf{u}+\mathbf{v})=a\mathbf{u}+a\mathbf{v}$；
8. 数乘对标量加法分配：$(a+b)\mathbf{u}=a\mathbf{u}+b\mathbf{u}$。

向量不一定是“箭头”：次数不超过 $2$ 的多项式全体、$2\times 2$ 矩阵全体，在通常的加法与数乘下都构成向量空间。只要满足公理，名字不重要。

**为什么只需封闭性。** 设 $W\subseteq V$ 非空，且满足

$$
\mathbf{u},\mathbf{v}\in W\implies \mathbf{u}+\mathbf{v}\in W,\qquad
\mathbf{u}\in W,\ c\in\mathbb{R}\implies c\mathbf{u}\in W
$$

则八条公理自动继承：交换律、结合律、分配律在 $V$ 中成立，自然对 $W$ 中的元素成立；由 $0\cdot\mathbf{u}=\mathbf{0}$ 知零向量在 $W$ 中；由 $(-1)\mathbf{u}=-\mathbf{u}$ 知负向量也在 $W$ 中。因此“非空 + 加法封闭 + 数乘封闭”与子空间定义等价。

**四个例子的严格检查。**

- $W_1=\{(x,y)\mid y=2x\}$：零向量满足 $0=2\cdot 0$。若 $y_1=2x_1$、$y_2=2x_2$，则 $y_1+y_2=2(x_1+x_2)$；数乘同理。因此是子空间，几何上是一条过原点的直线。
- $W_2=\{(x,y)\mid x\ge 0,\ y\ge 0\}$：取 $(1,1)$ 与 $(1.5,0.4)$ 均在集合内，但 $(1,1)-(1.5,0.4)=(-0.5,0.6)$ 不在集合内。它对减法不封闭，只对 $c\ge 0$ 的数乘封闭，所以不是子空间。
- $W_3=\{(x,y)\mid y=2x+1\}$：零向量不满足 $0=0+1$，不是子空间。即使不检查零向量，$(1,3)+(1,3)=(2,6)$ 也不在集合内。
- $W_4=\{(x,y,z)\mid x+y+z=0\}$：若两个向量分别满足约束，相加后左边等于 $0+0$，数乘后等于 $c\cdot 0$，故是子空间，几何上是法向量为 $(1,1,1)$ 的过原点平面。

</details>

---

## 线性组合、张成与生成集

把几个向量分别乘上系数再相加，就是**线性组合**；所有可能的系数取遍实数，得到的全部结果叫这些向量的**张成空间**，这组向量叫**生成集**。在 R² 里，`(1,0)` 和 `(0,1)` 张成整个平面；`(1,2)` 和 `(2,4)` 只能张成一条直线，因为第二个向量是第一个的两倍，没有带来新方向。在 R³ 里，`(1,0,0)` 与 `(0,1,0)` 张成 xy 平面，再加 `(0,0,1)` 才能张成整个空间；加 `(1,1,0)` 仍然在 xy 平面里打转。

程序员最该记住的一个恒等式是：**矩阵乘向量，本质是按列做线性组合。**

$$
A\mathbf{x}=x_1\mathbf{a}_1+x_2\mathbf{a}_2+\cdots+x_n\mathbf{a}_n
$$

其中 `A` 的列是 `a1, ..., an`，`x` 是系数。举个例子，`A = [[1,2],[3,4]]`、`x = (1,2)`，结果就是 `1·(1,3) + 2·(2,4) = (5,11)`。所以 `A x = b` 有解，等价于 `b` 能写成 `A` 的列向量的线性组合，也就是 `b` 落在 `A` 的**列空间**里。这个视角比“代入消元”更接近真实代码：矩阵乘向量在第 2 章还会作为变换和复合再次出现。

另一个直觉是：**向量个数超过空间维数时必然冗余。** R² 里任取三个向量，至少有一个能被另外两个组合出来；R³ 里四个向量同理。这条结论下一节会用秩严格说明，第 3 章的秩–零化度定理会给出它的一般形式。

<details>
<summary>数学推导（可选看）：张成的形式定义、列组合恒等式与冗余性</summary>

**形式定义。** 给定 $\mathbf{v}_1,\dots,\mathbf{v}_k\in V$ 与标量 $c_1,\dots,c_k\in\mathbb{R}$，称

$$
\mathbf{w}=c_1\mathbf{v}_1+c_2\mathbf{v}_2+\cdots+c_k\mathbf{v}_k
$$

为这组向量的一个线性组合；所有线性组合构成的集合

$$
\operatorname{span}\{\mathbf{v}_1,\dots,\mathbf{v}_k\}
=\left\{\sum_{i=1}^{k}c_i\mathbf{v}_i\ \middle|\ c_i\in\mathbb{R}\right\}
$$

称为张成空间。它是包含这组向量的最小子空间：任意包含这组向量的子空间，必须对加法与数乘封闭，因而必须包含它们的全部线性组合。

**列组合恒等式。** 设 $A=[\mathbf{a}_1\ \cdots\ \mathbf{a}_n]$ 是 $m\times n$ 矩阵，$\mathbf{x}=(x_1,\dots,x_n)^T$，按矩阵乘法的定义，$A\mathbf{x}$ 的第 $i$ 个分量是 $\sum_j a_{ij}x_j$，正好等于 $\sum_j x_j\mathbf{a}_j$ 的第 $i$ 个分量。因此 $A\mathbf{x}$ 就是列向量以 $x_j$ 为系数的线性组合。

于是 $A\mathbf{x}=\mathbf{b}$ 有解 $\iff$ $\mathbf{b}\in\operatorname{span}\{\mathbf{a}_1,\dots,\mathbf{a}_n\}=C(A)$。以 $A=\begin{bmatrix}1&2\\3&4\end{bmatrix}$ 为例：取 $\mathbf{x}=(1,2)^T$，得 $1\cdot(1,3)^T+2\cdot(2,4)^T=(5,11)^T$；取 $\mathbf{x}=(-1,1)^T$，得 $-(1,3)^T+(2,4)^T=(1,1)^T$。由于 $\det(A)=-2\ne 0$，两列线性无关，张成整个 $\mathbb{R}^2$，所以任意 $\mathbf{b}$ 都能解出。

**为什么 $n+1$ 个 $n$ 维向量必相关。** 以这些向量为列构造 $n\times(n+1)$ 矩阵，秩至多为 $n$，而列数为 $n+1$，下一节的判据“列无关 $\iff$ 秩等于列数”立刻推出相关。也就是说，$n+1$ 个向量中至少有一个是其余向量的线性组合。

</details>

---

## 线性无关、线性相关与秩

如果一组向量只有“系数全取 0”才能组合出零向量，它们就是**线性无关**的；只要存在不全为零的系数能组合出零向量，就是**线性相关**。换句话说，相关意味着“有一个向量是多余的”，它可以由其余向量组合替代。

实际代码里，不要靠肉眼观察“两两成不成比例”。把向量按列拼成矩阵，做行变换化为行最简形，**主元列的个数就是秩**，也等于独立方向的个数。判据只有一行：

$$
\mathbf{a}_1,\dots,\mathbf{a}_n\text{ independent}\iff \operatorname{rank}(A)=n\iff A\mathbf{x}=\mathbf{0}\text{ has only the zero solution}
$$

**手算一遍**：`v1=(1,0,1)`、`v2=(0,1,1)`、`v3=(1,2,3)`。把它们按列拼成矩阵，行变换后得到

$$
\begin{bmatrix}1&0&1\\0&1&2\\0&0&0\end{bmatrix}
$$

只有两个主元，所以秩为 2，小于向量个数 3，三个向量线性相关。从行最简形直接读出第三列是 `(1,2,0)`，即 `v3 = v1 + 2v2`，代入验证：`(1,0,1)+2(0,1,1)=(1,2,3)`。

再看一组更“像无关”的：`(1,2,3)`、`(4,5,6)`、`(7,8,9)`。任意两个都不成比例，但以它们为列的行列式为 0、秩为 2，而且 `(7,8,9) = 2·(4,5,6) - (1,2,3)`。**两两不成比例只是必要条件，绝不是充分条件。** 三个向量可能共面，四个向量可能共三维空间，必须整体算秩或行列式。

工程上还有几个常用事实：秩不超过 `min(m, n)`；转置不改变秩；行列式和秩都能判断方阵是否满秩；`np.linalg.matrix_rank` 默认用 SVD 和相对阈值，比“非零行有几行”或手写绝对阈值稳得多。浮点矩阵永远先看奇异值，再谈秩。

<details>
<summary>数学推导（可选看）：RREF 判据、秩的基本性质与“共面”反例</summary>

**RREF 与线性无关。** 设 $A=[\mathbf{a}_1\ \cdots\ \mathbf{a}_n]$ 是 $m\times n$ 矩阵，其行最简形为 $R$，主元列数为 $r$。行变换对应左乘可逆矩阵，因此 $A\mathbf{x}=\mathbf{0}$ 与 $R\mathbf{x}=\mathbf{0}$ 同解。若 $r=n$，每列都有主元，$R$ 没有自由变量，只有零解，列向量线性无关；若 $r<n$，存在自由变量，给自由变量取 $1$、其余取 $0$ 就得到非零解，列向量线性相关。因此列无关 $\iff r=n$。

**手算的每一步。** 对 $\mathbf{v}_1=(1,0,1)^T$、$\mathbf{v}_2=(0,1,1)^T$、$\mathbf{v}_3=(1,2,3)^T$：

$$
A=\begin{bmatrix}1&0&1\\0&1&2\\1&1&3\end{bmatrix}
\xrightarrow{R_3\leftarrow R_3-R_1}
\begin{bmatrix}1&0&1\\0&1&2\\0&1&2\end{bmatrix}
\xrightarrow{R_3\leftarrow R_3-R_2}
\begin{bmatrix}1&0&1\\0&1&2\\0&0&0\end{bmatrix}
$$

主元列为第 1、2 列，秩 $r=2$。第三列 $(1,2,0)^T$ 给出关系 $\mathbf{v}_3=\mathbf{v}_1+2\mathbf{v}_2$。

**共面反例。** 对 $A=[(1,2,3)^T,(4,5,6)^T,(7,8,9)^T]$，行变换：

$$
\begin{bmatrix}1&4&7\\2&5&8\\3&6&9\end{bmatrix}
\to
\begin{bmatrix}1&4&7\\0&-3&-6\\0&-6&-12\end{bmatrix}
\to
\begin{bmatrix}1&4&7\\0&-3&-6\\0&0&0\end{bmatrix}
$$

秩为 $2$，相关；由行最简形可读出 $(7,8,9)^T=2(4,5,6)^T-(1,2,3)^T$。

**秩的基本性质。**

- $0\le\operatorname{rank}(A)\le\min(m,n)$：列空间维数不超过列数，也不超过行数。
- $\operatorname{rank}(A)=\operatorname{rank}(A^T)$：行秩等于列秩，第 3 章用 RREF 与秩–零化度定理证明。
- 若 $A$ 是 $n\times n$ 方阵，$\operatorname{rank}(A)=n\iff\det(A)\ne 0\iff$ 可逆，第 4 章从行列式角度给出解释。
- 若 $A$ 有 $n$ 列且 $\operatorname{rank}(A)=n$，称**列满秩**；此时 $A\mathbf{x}=\mathbf{0}$ 只有零解，但 $A\mathbf{x}=\mathbf{b}$ 未必对任意 $\mathbf{b}$ 有解（当 $m>n$ 时列空间只是 $\mathbb{R}^m$ 的真子空间）。

</details>

---

## 基、维数与坐标

一组向量如果**线性无关**（不冗余）并且**张成整个空间**（不遗漏），就构成这个空间的一组**基**；基中向量的个数叫**维数**。标准基 `e1, ..., en` 张成 Rⁿ，所以 Rⁿ 的维数是 n；平面 `x+y+z=0` 的基可取 `(1,-1,0)` 与 `(1,0,-1)`，维数为 2；直线 `span{(1,2)}` 的维数为 1；只含零向量的空间维数为 0，基是空集。

基的价值是**坐标唯一**：任何向量都能唯一地写成基向量的线性组合，系数就是它在这组基下的坐标。把基向量按列拼成方阵 `B`，就有

$$
\mathbf{x}=B[\mathbf{x}]_{\mathcal{B}},\qquad [\mathbf{x}]_{\mathcal{B}}=B^{-1}\mathbf{x}
$$

例子：在 R² 中取基 `B = {(1,1), (1,-1)}`，求 `x = (3,1)` 的坐标。解 `a(1,1)+b(1,-1)=(3,1)`，得到 `a=2, b=1`，所以坐标是 `(2,1)`。同一个几何向量，在标准基下是 `(3,1)`，在这组基下是 `(2,1)`——**坐标依赖基，向量本身不依赖基**。

注意最后一行公式只适用于“基是方阵且可逆”的情形。如果基只张成一个子空间（比如最小二乘里的列空间），`B` 不是方阵，不能求逆，要改成解 `B c = x`（超定或欠定时用最小二乘/伪逆）。第 6、7 章会把这条线接上。

<details>
<summary>数学推导（可选看）：坐标唯一性的证明、基与维数的例子</summary>

**唯一性证明。** 设 $\mathcal{B}=\{\mathbf{b}_1,\dots,\mathbf{b}_n\}$ 是一组基。每个 $\mathbf{x}$ 都能被表示，因为 $\mathcal{B}$ 张成 $V$；若有两种表示

$$
\mathbf{x}=\sum_{i=1}^{n}x_i\mathbf{b}_i=\sum_{i=1}^{n}y_i\mathbf{b}_i
$$

相减得 $\sum_i (x_i-y_i)\mathbf{b}_i=\mathbf{0}$。线性无关迫使 $x_i-y_i=0$，即 $x_i=y_i$。所以坐标唯一。

**基的判定与维数。** 若 $\mathcal{B}$ 无关且张成 $V$，则任意向量表示存在且唯一；反过来，若每个向量都能唯一表示，则“存在”给出张成，“唯一”排除非平凡线性关系，给出无关。因此“基”等价于“坐标存在且唯一”。

几个例子：

- $\mathbb{R}^n$ 的标准基 $\mathbf{e}_1,\dots,\mathbf{e}_n$：任意 $\mathbf{x}=(x_1,\dots,x_n)$ 唯一写成 $\sum x_i\mathbf{e}_i$，故 $\dim\mathbb{R}^n=n$。
- 平面 $x+y+z=0$：写成 $(x,y,-x-y)=x(1,0,-1)+y(0,1,-1)$，两个向量无关且张成，维数为 $2$。
- 直线 $\operatorname{span}\{(1,2)\}$：单个非零向量既无关又张成，维数为 $1$。
- 零空间 $\{\mathbf{0}\}$：空集张成 $\{\mathbf{0}\}$ 且线性无关（没有非零向量可组合），维数为 $0$。

**非方阵的基。** 若 $\mathcal{B}$ 只是一个 $k$ 维子空间的基，$B$ 为 $m\times k$（$k<m$），坐标要通过解 $B\mathbf{c}=\mathbf{x}$ 得到。若 $\mathbf{x}$ 不在子空间内，该方程无解；实际中退而求其次，找使 $\|B\mathbf{c}-\mathbf{x}\|_2$ 最小的 $\mathbf{c}$，这就是最小二乘。

</details>

---

## 基变换与坐标变换

同一空间可以有无数组基，程序员最常见的错误是**方向弄反**：求出过渡矩阵后不知道谁乘谁，坐标回代对不上。避免死记的办法是写下一行等式：同一个向量，用基 `B` 表示是 `B x_B`，用基 `C` 表示是 `C x_C`，所以

$$
B[\mathbf{x}]_{\mathcal{B}}=C[\mathbf{x}]_{\mathcal{C}}
\implies [\mathbf{x}]_{\mathcal{C}}=C^{-1}B[\mathbf{x}]_{\mathcal{B}}
$$

把 `P = C^{-1}B` 称为从基 `B` 到基 `C` 的过渡矩阵。它的第 j 列正好是 `b_j` 在基 `C` 下的坐标。这个定义在第 2 章的相似变换和第 5 章的对角化 `A = P D P^{-1}` 里会反复出现。

例子：标准基 `E` 与 `C = {(1,1), (1,-1)}`。`C = [[1,1],[1,-1]]`，逆矩阵是 `0.5*[[1,1],[1,-1]]`。对 `x=(3,1)`，`x_C = C^{-1}x = (2,1)`，和上一节一致。反向过渡是 `P_{E←C} = C`。若再有一组基 `D`，有链式关系 `P_{D←C} P_{C←B} = P_{D←B}`。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

B = np.array([[1.0, 1.0], [1.0, -1.0]])   # 基 B 的列向量
C = np.array([[2.0, 1.0], [1.0, 2.0]])    # 基 C 的列向量
x = np.array([3.0, 1.0])

xB = np.linalg.solve(B, x)                # 解 B x_B = x，坐标依赖当前基
xC = np.linalg.solve(C, x)                # 解 C x_C = x
P = np.linalg.inv(C) @ B                  # 过渡矩阵：从 B 坐标到 C 坐标

print("x in B =", xB)                     # 预期 [2. 1.]
print("x in C =", xC)                     # 预期 [ 1.6667 -0.3333]
print("P @ xB =", P @ xB)                 # 预期 [ 1.6667 -0.3333]
print("P @ xB == xC ?", np.allclose(P @ xB, xC))  # 预期 True
print("B @ xB =", B @ xB, " C @ xC =", C @ xC)    # 预期 [3. 1.] [3. 1.]
```

> [!TIP]
> 记不住方向时，永远回到 `B x_B = C x_C`，解出 `x_C`；或者更工程化一点：算完坐标后用 `B @ xB` 与 `C @ xC` 各重建一次，两者相等才说明没弄反。小矩阵直接 `solve`，不要先显式 `inv` 再乘。

<details>
<summary>数学推导（可选看）：过渡矩阵的列含义、逆变换与链式法则</summary>

**列的几何含义。** 由 $P=C^{-1}B$，把 $B$ 按列写成 $[\mathbf{b}_1\ \cdots\ \mathbf{b}_n]$，则

$$
P=C^{-1}[\mathbf{b}_1\ \cdots\ \mathbf{b}_n]=[[\mathbf{b}_1]_{\mathcal{C}}\ \cdots\ [\mathbf{b}_n]_{\mathcal{C}}]
$$

即 $P$ 的第 $j$ 列是 $\mathbf{b}_j$ 在基 $\mathcal{C}$ 下的坐标。代入 $[\mathbf{x}]_{\mathcal{C}}=P[\mathbf{x}]_{\mathcal{B}}$ 时，每个基向量 $\mathbf{b}_j$ 对 $\mathbf{x}$ 的贡献，正是按其坐标 $x_j$ 叠加 $[\mathbf{b}_j]_{\mathcal{C}}$，与“先换基再求坐标”一致。

**反向与链式。** 反向过渡为

$$
P_{\mathcal{B}\leftarrow\mathcal{C}}=(C^{-1}B)^{-1}=B^{-1}C
$$

若还有第三组基 $\mathcal{D}$，则

$$
P_{\mathcal{D}\leftarrow\mathcal{C}}P_{\mathcal{C}\leftarrow\mathcal{B}}
=D^{-1}C\,C^{-1}B=D^{-1}B=P_{\mathcal{D}\leftarrow\mathcal{B}}
$$

这解释了对角化 $A=PDP^{-1}$ 的含义：$P^{-1}AP=D$ 是同一个线性变换在特征向量基下的矩阵表示。第 5 章会完整推导。

**算例核对。** 取 $\mathcal{E}=\{\mathbf{e}_1,\mathbf{e}_2\}$ 与 $\mathcal{C}=\{(1,1),(1,-1)\}$。$C=\begin{bmatrix}1&1\\1&-1\end{bmatrix}$，$C^{-1}=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}$，于是

$$
P_{\mathcal{C}\leftarrow\mathcal{E}}=C^{-1}I=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}
$$

对 $\mathbf{x}=(3,1)^T$，$[\mathbf{x}]_{\mathcal{C}}=\frac12(4,2)^T=(2,1)^T$，与解方程一致。再取 $\mathcal{B}=\{(1,1),(1,-1)\}$、$\mathcal{C}=\{(2,1),(1,2)\}$，则

$$
P_{\mathcal{C}\leftarrow\mathcal{B}}
=C^{-1}B
=\frac13\begin{bmatrix}2&-1\\-1&2\end{bmatrix}
\begin{bmatrix}1&1\\1&-1\end{bmatrix}
=\begin{bmatrix}1/3&1\\1/3&-1\end{bmatrix}
$$

两列分别表示 $\mathbf{b}_1=(1,1)$ 与 $\mathbf{b}_2=(1,-1)$ 在 $\mathcal{C}$ 下的坐标，代回可验证。

</details>

---

## 点积、范数、夹角与正交投影

向量空间只规定了加法和数乘，没有长度和角度。给 Rⁿ 加上**点积** `u @ v`，才有了“多长、多像、投影到哪”这些工程概念。

- **点积**：把对应分量相乘再求和，`u @ v = u1*v1 + ... + un*vn`。
- **L2 范数**：`||u||_2 = sqrt(u @ u)`，也就是欧氏长度；L1 范数是各分量绝对值之和，L∞ 范数是最大绝对值。对 `(3,-4)`，三者分别是 7、5、4。
- **余弦相似度**：`cos = (u @ v) / (||u||_2 * ||v||_2)`，只看方向的接近程度，忽略长度。例：`a=(1,2,1)`、`b=(1,1,0)`，点积 3，两个长度是 √6 与 √2，所以余弦约为 0.8660；两位用户给第一个条目的打分不同，但偏好方向高度一致。
- **正交投影**：给定向量 `u` 和方向 `v`，在 `v` 张成的直线上找离 `u` 最近的点。

$$
\operatorname{proj}_{\mathbf{v}}\mathbf{u}
=\frac{\mathbf{u}\cdot\mathbf{v}}{\mathbf{v}\cdot\mathbf{v}}\mathbf{v},
\qquad
\mathbf{r}=\mathbf{u}-\operatorname{proj}_{\mathbf{v}}\mathbf{u}
$$

例：`u=(3,4)`、`v=(1,2)`，点积 11、`v @ v = 5`，投影是 `(2.2,4.4)`，残差是 `(0.8,-0.4)`，两者点积为 0。**残差与投影方向正交**，这是最小二乘和 PCA 的几何种子；写完投影代码，先检查 `r @ v` 是否接近 0。

两个容易混的概念：有符号投影长度是 `(u @ v) / ||v||_2`，可正可负；投影向量是它再乘单位方向 `v / ||v||_2`。单位基下公式可以少写分母，但别把标量当向量。

余弦相似度在嵌入检索里几乎无处不在，但有两个工程细节：`cos` 理论值在 `[-1, 1]`，浮点误差可能算出 `1.0000002`，喂给 `arccos` 会 `NaN`，要 `clip`；零向量没有方向，归一化前必须拦截。做余弦计算时通常先把向量归一化，之后“点积”就是余弦，向量数据库的内积索引也正依赖这一点。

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

<details>
<summary>数学推导（可选看）：柯西–施瓦茨不等式、范数等价与投影公式的推导</summary>

**点积与范数。** 标准内积为

$$
\mathbf{u}\cdot\mathbf{v}=\mathbf{u}^T\mathbf{v}=\sum_{i=1}^{n}u_iv_i
$$

它满足对称性、对第一变元的线性性，以及正定性 $\mathbf{u}\cdot\mathbf{u}\ge 0$（等号仅在 $\mathbf{u}=\mathbf{0}$ 时成立）。由此定义 $L_2$ 范数 $\|\mathbf{u}\|_2=\sqrt{\mathbf{u}\cdot\mathbf{u}}$。更一般地，$L_p$ 范数为

$$
\|\mathbf{u}\|_p=\left(\sum_{i=1}^{n}|u_i|^p\right)^{1/p},\qquad p\ge 1
$$

三个常用成员：$L_1$ 为绝对值之和，$L_2$ 为平方和开方，$L_\infty$ 为最大绝对值。它们都满足三角不等式与齐次性。在 $\mathbb{R}^2$ 中，$L_1$ 单位球是菱形，$L_2$ 是圆，$L_\infty$ 是正方形。维数越高，三者差别越大，但相互等价：

$$
\|\mathbf{x}\|_\infty\le\|\mathbf{x}\|_2\le\|\mathbf{x}\|_1\le\sqrt{n}\,\|\mathbf{x}\|_2
$$

**柯西–施瓦茨不等式。** 对任意 $\mathbf{u},\mathbf{v}$，

$$
|\mathbf{u}\cdot\mathbf{v}|\le\|\mathbf{u}\|_2\|\mathbf{v}\|_2
$$

证明：考虑关于 $t$ 的二次函数

$$
f(t)=\|t\mathbf{u}-\mathbf{v}\|_2^2
=\|\mathbf{u}\|_2^2t^2-2(\mathbf{u}\cdot\mathbf{v})t+\|\mathbf{v}\|_2^2\ge 0
$$

它对所有 $t\in\mathbb{R}$ 非负，故判别式 $\Delta=4(\mathbf{u}\cdot\mathbf{v})^2-4\|\mathbf{u}\|_2^2\|\mathbf{v}\|_2^2\le 0$，开方即得。等号成立当且仅当两向量共线。由此 $\cos\theta=(\mathbf{u}\cdot\mathbf{v})/(\|\mathbf{u}\|_2\|\mathbf{v}\|_2)$ 落在 $[-1,1]$，夹角定义合法。两个非零向量点积为 $0$ 时称正交。

**投影公式的推导。** 在 $\mathbf{v}$ 张成的直线上找 $t\mathbf{v}$，使 $\|\mathbf{u}-t\mathbf{v}\|_2^2$ 最小。展开：

$$
\|\mathbf{u}-t\mathbf{v}\|_2^2=\|\mathbf{u}\|_2^2-2t(\mathbf{u}\cdot\mathbf{v})+t^2\|\mathbf{v}\|_2^2
$$

对 $t$ 求导并令其为零：$-2(\mathbf{u}\cdot\mathbf{v})+2t\|\mathbf{v}\|_2^2=0$，解得

$$
t=\frac{\mathbf{u}\cdot\mathbf{v}}{\mathbf{v}\cdot\mathbf{v}}
$$

所以 $\operatorname{proj}_{\mathbf{v}}\mathbf{u}=t\mathbf{v}$。残差 $\mathbf{r}=\mathbf{u}-t\mathbf{v}$ 满足 $\mathbf{r}\cdot\mathbf{v}=\mathbf{u}\cdot\mathbf{v}-t(\mathbf{v}\cdot\mathbf{v})=0$。由勾股定理，

$$
\|\mathbf{u}\|_2^2=\|\operatorname{proj}_{\mathbf{v}}\mathbf{u}\|_2^2+\|\mathbf{r}\|_2^2
$$

几何上，$\mathbf{u}$ 被正交分解为平行分量与垂直分量；第 6 章的 Gram–Schmidt 正是反复执行“投影并减去”这一动作。

**余弦算例。** 取 $a=(1,2,1)^T$、$b=(1,1,0)^T$：$a\cdot b=3$，$\|a\|_2=\sqrt{6}$，$\|b\|_2=\sqrt{2}$，故

$$
\cos(a,b)=\frac{3}{\sqrt{12}}=\frac{\sqrt{3}}{2}\approx 0.8660
$$

这说明两位用户虽然给第一个条目的打分不同，但偏好方向高度一致。注意余弦对整体缩放不敏感：把两个向量都乘 $10$，点积和两个范数都放大 $100$ 倍，余弦不变；欧氏距离则会放大 $10$ 倍。

</details>

---

## NumPy 验证算例

下面两段代码把本章的关键计算落到实践：第一段验证秩、基变换、范数、投影与余弦相似度；第二段手写一个带部分主元选取的 RREF，把“秩 = 主元个数”“零空间维数 = 列数 − 秩”变成可复现的输出。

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

注意 `residual . v = -8.88e-16` 而不是精确的 0：这是浮点舍入，量级在机器精度附近，说明投影确实正交。第二段代码实现 RREF，并顺便验证零空间维数：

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

从 RREF 可以直接读出：第 1、2 列是主元列，故原矩阵第 1、2 列构成列空间的一组基；自由变量只有 `x3` 一个，令 `x3=1` 得 `x1=-1`、`x2=-1`，零空间由 `(-1,-1,1)` 张成，维数为 `3-2=1`。这与“秩–零化度定理”完全一致，第 3 章会给出完整证明。

> [!NOTE]
> 数值计算中判定“线性相关”要极其小心。`np.linalg.matrix_rank` 默认用 SVD 的奇异值阈值判断，而手写的 `tol` 是绝对阈值。若矩阵元素量级很大或很小，应使用相对阈值，或直接观察奇异值谱。数学上的“秩”是精确概念，浮点世界里的“数值秩”则是带容差的近似——第 7 章会系统讨论。

---

## 面试高频与速查

**Q：子空间怎么判断？为什么第一象限不是子空间？**
A：三条：包含零向量、对加法封闭、对实数数乘封闭。第一象限对正数乘封闭，但数乘负数或做减法会跑出集合，例如 `(1,1) - (1.5,0.4) = (-0.5,0.6)`。另外“过原点”只是必要条件，两条过原点直线的并集仍然不是子空间。

**Q：线性无关的定义是什么？“两两不成比例”够吗？**
A：线性无关指只有系数全为 0 才能组合出零向量；等价于以向量为列的矩阵 `A` 满足 `A x = 0` 只有零解，即 `rank(A) = n`。两两不成比例不够，`(1,2,3)`、`(4,5,6)`、`(7,8,9)` 任意两个都不成比例，但三者共面、秩为 2。

**Q：为什么 `A x = b` 有解等价于 `b` 在列空间？**
A：因为 `A x` 就是 `A` 的列向量以 `x` 为系数的线性组合，所有可能结果正好是列空间。`b` 在列空间，就能找到一组系数；不在，就无解。判断时比较 `rank(A)` 与 `rank([A | b])`，或找左零空间向量做点积证书（第 3 章）。

**Q：秩在工程上到底衡量什么？**
A：衡量“独立方向”或“有效信息维度”。特征矩阵中两列完全相关、常量列、重复样本都会降低秩；秩亏时方程可能无解或解不唯一，最小二乘系数不稳定。`rank <= min(m, n)`，方阵满秩才可逆；数值上要用 SVD 加容差判断，而不是 `det == 0`。

**Q：余弦相似度和欧氏距离怎么选？**
A：余弦只看方向，对整体缩放不敏感，适合文本嵌入、用户评分方向、推荐召回；欧氏距离看绝对差异，适合坐标、特征量纲一致的场景。若所有向量先归一化，余弦排序与内积排序一致，和欧氏距离排序也等价（因为平方距离 = 2 - 2cos）。长度本身有信息时不要用余弦。

**Q：为什么嵌入检索上线前要归一化？**
A：归一化后内积等于余弦，分数落在 `[-1,1]`，不同长度的文档不会被长度放大；向量库的内积索引也通常假设查询与文档已归一化。注意零向量必须拦截，否则除零产生 `NaN` 并污染整批结果。

**Q：投影和最小二乘是什么关系？**
A：最小二乘就是“在子空间里找离目标最近的投影”，残差与子空间正交。对一条直线，投影是 `(u·v / v·v) v`；对矩阵的列空间，条件变成 `A^T(b - A x) = 0`，也就是正规方程。第 3、6 章展开。

**Q：基变换的方向怎么记？**
A：回到等式 `B x_B = C x_C`，解出 `x_C = C^{-1}B x_B`。过渡矩阵的每一列是旧基向量在新基下的坐标。算完用 `B @ x_B` 与 `C @ x_C` 回代验证，别死记“谁乘谁的逆”。

**Q：浮点矩阵怎么判线性相关？**
A：看奇异值，不要看行列式是否精确为 0。用 `np.linalg.svd(A, compute_uv=False)` 或 `np.linalg.matrix_rank`，结合奇异值间隙和相对阈值；`||A||` 很大或很小时，绝对阈值会误判。

**一句话记住：**

- 子空间三查：零向量、加法封闭、数乘封闭；过原点不等于子空间。
- 秩 = 主元个数 = 独立方向数；两两不成比例推不出无关。
- `A x = b` 有解就是 `b` 在列空间；解不唯一就是零空间非零。
- 坐标变换回到 `B x_B = C x_C`，算完必须回代验证。
- 余弦先归一化，零向量先拦截；残差正交是最好的自检。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 把第一象限、不过原点的直线当作子空间 | 只验证了加法和正数乘，忽略零向量与负数倍 | 按三条判据逐条查；直接找反例，例如 `-u` 是否仍在集合内 |
| 认为“两两不成比例”就是线性无关 | 线性无关是整体性质，三个向量可能共面 | 以向量为列做 RREF 看主元个数，或用 SVD/秩判断；方阵可辅以行列式 |
| 把 3×5 矩阵说成“可逆” | 可逆只对方阵有定义；秩最多为 `min(m, n)` | 先检查 `shape`；非方阵只谈列满秩、行满秩、左/右逆 |
| 基变换方向弄反，坐标回代对不上 | 混淆 `C^{-1}B` 与 `B^{-1}C` | 从 `B x_B = C x_C` 重推，并用 `B @ x_B` 与 `C @ x_C` 对比 |
| 投影长度与投影向量混用 | 把标量 `(u·v)/norm(v)` 当成了向量 | 投影向量是 `(u·v)/(v·v) * v`；单位方向下才可少写分母 |
| 用 `abs(x) < 1e-12` 判浮点向量为零 | 未考虑数据量级与误差累积，绝对阈值不可靠 | 用相对阈值或 SVD 截断；判相关时看奇异值间隙 |
| 用点积当相似度但没归一化 | 长度大的向量天然占优，排序被模长带偏 | 先归一化或直接算余弦；对分数做 `clip(-1, 1)` 再进 `arccos` |
| 零向量参与归一化 | 除零产生 `NaN`，污染整批检索与排序 | 写入与查询两侧都检查范数，零向量跳过或返回固定分数；监控 `isfinite` |
| 用 `inv(B) @ x` 解小方程组 | 显式求逆多一步误差，病态矩阵更明显 | 用 `np.linalg.solve(B, x)`；检查 `np.linalg.cond(B)`，病态时报警或换方法 |

### 排错命令与定位步骤

**第 1 步：先看形状、类型、有限值，再谈算法。** 很多“奇异”“结果离谱”实际是形状或 `NaN` 问题。把下面脚本保存为 `vec_debug.py` 直接运行：

```python
import numpy as np

A = np.array([[1.0, 2.0, 3.0], [2.0, 4.0, 6.0], [1.0, 0.0, 1.0]])
q = np.array([1.0, 2.0, 1.0])
docs = np.array([[1.0, 1.0, 0.0], [10.0, 0.0, 0.0], [0.0, 0.0, 0.0]])

for name, arr in [("A", A), ("q", q), ("docs", docs)]:
    print(f"{name}: shape={arr.shape} finite={np.isfinite(arr).all()}")

s = np.linalg.svd(A, compute_uv=False)
print("singular values of A:", np.round(s, 4))        # 预期：含一个接近 0 的值
print("rank(A) =", np.linalg.matrix_rank(A))          # 预期：2

norms = np.linalg.norm(docs, axis=1)
print("doc norms:", norms)                            # 预期：第三个为 0
safe = np.linalg.norm(docs, axis=1, keepdims=True)
safe = np.where(safe > 1e-12, safe, 1.0)              # 零向量用 1 兜底，避免除零
print("cosine(q, each doc) =", (docs / safe) @ (q / np.linalg.norm(q)))
```

**第 2 步：用奇异值而不是行列式判断数值秩。** 运行 `np.linalg.svd(A, compute_uv=False)`，观察最大值与最小值之间的“间隙”：间隙明显且远大于 `eps * s_max`，就按间隙截断；没有间隙说明矩阵接近奇异，但“该取哪个秩”取决于业务容差。不要写 `if det(A) == 0`。

**第 3 步：相似度异常时，把“方向”和“长度”拆开打印。** 同时输出 `norm`、原始 `dot`、归一化后的 `cos`。如果 `dot` 排序和 `cos` 排序差别很大，问题就是未归一化；如果 `cos` 出现 `1.0000002`，在计算 `arccos` 前 `clip`；如果出现 `NaN`，先查零向量与上游 `isfinite`。

**第 4 步：投影/坐标变换用回代自检。** 投影后打印 `r @ v` 与 `||r||`；残差与方向点积的绝对值应小于 `1e-9 * ||u|| * ||v||`（按数据量级缩放）。坐标变换后打印 `B @ xB` 与 `C @ xC`，两者都该重建出原向量 `x`；不相等就检查过渡矩阵方向或条件数。

**第 5 步：监控上线指标。** 向量检索服务至少监控：零向量比例、`NaN/Inf` 比例、查询维度不匹配次数、余弦分数越界次数（`clip` 触发率）、未归一化文档比例、分数分布漂移。这些指标比“报错日志”更早暴露数据质量问题。

### 工程实践建议

- **约定好向量方向与归一化责任**：入库时归一化、查询时归一化，线上只存一份约定并在 API 文档写明；避免“有的调用方归一化、有的没有”导致分数不可比。
- **小矩阵用 `solve`/`lstsq`，不要显式求逆**：求逆再乘既多一次舍入，也掩盖病态；需要重复求解时先分解（第 2 章），需要秩信息时用 SVD。
- **容差跟数据量级走**：比较零向量、残差、奇异值阈值时用相对误差或按范数缩放，不要硬编码 `1e-12` 吃遍所有数据。
- **先做数据校验再进模型**：常量列、重复列、全零行、量纲差异大是特征矩阵的常见问题；PCA 之前要中心化，必要时标准化，这些第 8 章会展开。
- **把自检写成断言**：投影后检查正交、归一化后检查范数在 `1±1e-6`、变换后检查重建误差。断言失败比“结果看起来差不多”更可靠。

---

## 实战小任务

**任务：给一个迷你向量检索器做体检（约 20 分钟）**

**目标**：用同一组查询与文档，对比“原始点积”“欧氏距离”“余弦相似度”三种排序的差异；正确处理零向量；再用投影验证残差正交。产出 `vec_health.py`，跑出可解释的排序与断言。

**步骤**：

1. 新建 `vec_health.py`，写入下面代码。它故意混入一个长度特别大的 `d2`、一个方向相反的 `d3` 和一个零向量：

```python
import numpy as np

q = np.array([1.0, 2.0, 1.0])
docs = {
    "d1": np.array([1.0, 1.0, 0.0]),
    "d2": np.array([10.0, 0.0, 0.0]),
    "d3": np.array([-1.0, -2.0, -1.0]),
    "zero": np.array([0.0, 0.0, 0.0]),
}


def cosine(q, d):
    nq, nd = np.linalg.norm(q), np.linalg.norm(d)
    if nq < 1e-12 or nd < 1e-12:
        raise ValueError("零向量没有方向，跳过")
    return float(np.clip(q @ d / (nq * nd), -1.0, 1.0))


scores = {}
for name, d in docs.items():
    try:
        scores[name] = {
            "dot": float(q @ d),
            "l2": float(np.linalg.norm(q - d)),
            "cos": cosine(q, d),
        }
    except ValueError as exc:
        print(f"[WARN] {name}: {exc}")

for metric, reverse in (("dot", True), ("l2", False), ("cos", True)):
    ranking = [name for name, _ in sorted(
        scores.items(), key=lambda kv: kv[1][metric], reverse=reverse)]
    print(f"ranking by {metric}: {ranking}")

d1 = docs["d1"]
proj = (q @ d1) / (d1 @ d1) * d1
residual = q - proj
print("proj(q onto d1) =", proj)
print("residual =", residual)
print(f"residual . d1 = {residual @ d1:.2e}")
print(f"residual norm = {np.linalg.norm(residual):.4f}")

assert abs(residual @ d1) < 1e-9, "投影残差应与 d1 正交"
assert -1.0 <= scores["d1"]["cos"] <= 1.0, "余弦应在 [-1, 1] 内"
print("HEALTH: PASS")
```

2. 运行：

```bash
python vec_health.py
```

**预期输出**（数值保留 4 位小数）：

```text
[WARN] zero: 零向量没有方向，跳过
ranking by dot: ['d2', 'd1', 'd3']
ranking by l2: ['d1', 'd3', 'd2']
ranking by cos: ['d1', 'd2', 'd3']
proj(q onto d1) = [1.5 1.5 0. ]
residual = [-0.5  0.5  1. ]
residual . d1 = 0.00e+00
residual norm = 1.2247
HEALTH: PASS
```

**验收标准**：

- 三种排序都能解释：`d2` 很长所以原始点积排第一，但余弦只排第二；`d3` 方向相反，余弦为 -1，但比长度很长的 `d2` 更接近查询（欧氏距离更小）。
- 零向量被 `WARN` 跳过，没有产生 `NaN`，没有中断其他文档打分。
- 投影残差与 `d1` 点积在浮点误差内为 0，最后输出 `HEALTH: PASS`。
- 把 `d1` 改成零向量：打分阶段会被 `WARN` 跳过，但后面投影仍会计算 `(q @ d1) / (d1 @ d1)`，除零得到 `nan`，断言会失败——这正说明投影前也要先检查方向向量长度。试着在投影前加长度判断，再跑通。
- 把 `cosine` 的 `clip` 去掉，人为把 `q` 与 `d1` 调成同向，检查浮点误差是否会让分数略超 1；再比较加 `clip` 前后的输出。

**可选扩展**：

- 给每个文档存 `(name, vector, norm)` 的预计算结构，只归一化一次，对比每次现算的速度。
- 加一个查询函数：先过滤零向量，再按余弦取 Top-K，并记录分数分布；用 1000 个随机向量生成 `NaN` 比例与耗时。
- 把投影扩展成“投影到二维子空间”：对基矩阵 `B`（列为标准正交基，已归一化），比较 `B @ (B.T @ q)` 与直接解正规方程的结果差多少。

---

## 本章小结

- **子空间**看三条：含零向量、加法封闭、数乘封闭；“过原点”只是必要条件，两条直线并集、第一象限都是好反例。
- **秩与线性无关**：`rank(A)` = 主元个数 = 独立方向数；判断列向量无关等价于 `A x = 0` 只有零解。数值上用 SVD 和容差，不靠行列式是否精确为零。
- **解方程就是问列空间**：`A x = b` 有解等价于 `b` 在 `A` 的列空间；解集是“特解 + 零空间”，零空间维数是 `n - r`（第 3 章证明）。
- **基与坐标**：坐标依赖基、向量不依赖基；换基用 `C^{-1}B`，方向拿不准就回到 `B x_B = C x_C` 回代验证。
- **内积与投影**：点积给长度、夹角、投影；余弦相似度只看方向，使用前归一化并防零向量；投影残差与方向正交，是最小二乘和 PCA 的几何起点。
- **排错顺序**：先看 `shape / dtype / isfinite`，再看奇异值与秩，最后拆开“长度 vs 方向”核对排序；遇到问题回查“常见坑”与对应的推导折叠块。

下一章把矩阵从“数列”升级为“线性变换”：从高斯消元推导 LU 分解与带部分主元的 `PA = LU`，手写一个可运行的 LU 求解器，并解释为什么工程上“解方程”而不是“求逆”。

---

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

