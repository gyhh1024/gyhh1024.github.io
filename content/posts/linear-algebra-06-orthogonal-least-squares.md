---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 6
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 06 · 正交投影、Gram-Schmidt 与最小二乘
summary: 从正交基与投影矩阵推导 Gram-Schmidt 正交化与 QR 分解，完整证明最小二乘法与正规方程，分析数值稳定性与条件数并做直线拟合实战。
---

## 本章目标与前置知识

第 3 章已经指出：当 $A\mathbf{x}=\mathbf{b}$ 无解时，最佳近似是把 $\mathbf{b}$ 投影到列空间 $C(A)$，残差落在左零空间。但当时我们只给出了几何图像与正规方程，还没有回答三个工程上至关重要的问题：**投影矩阵具体怎么算？如何稳定地求正交基？当 $A^TA$ 病态时该怎么办？**

本章把这三个问题一次解决。先建立正交基与正交矩阵的语言，说明为什么“标准正交”能让坐标、投影与最小二乘都变成简单的点积；然后推导 Gram-Schmidt 正交化与 QR 分解，并对比经典 Gram-Schmidt 与改进 Gram-Schmidt 的数值表现；接着给出正交投影矩阵 $P=A(A^TA)^{-1}A^T$ 的完整性质与推导；最后完整证明最小二乘的正规方程，用直线拟合算例走通“建模 → 正规方程 → 残差 → $R^2$ → 预测”的全流程，并讨论条件数、Householder 变换与 `np.linalg.lstsq` 的使用。

前置知识：第 1 章的点积、范数、投影与正交；第 2 章的矩阵乘法与逆；第 3 章的四个子空间与最小二乘几何；第 5 章的特征值与正定矩阵。若对 $A^TA$ 的性质还不熟悉，本章会在证明中补上。

读完本章你应当能够：

- 用标准正交基计算坐标、投影与长度，并说明正交矩阵为何满足 $Q^{-1}=Q^T$。
- 独立执行 Gram-Schmidt 正交化，推导并验证 QR 分解 $A=QR$。
- 写出正交投影矩阵 $P=A(A^TA)^{-1}A^T$，验证 $P^2=P$、$P^T=P$ 与 $\operatorname{range}(P)=C(A)$。
- 从几何与代数两条路径推导正规方程 $A^TA\mathbf{x}=A^T\mathbf{b}$，判断解的存在性与唯一性。
- 用最小二乘完成直线拟合，计算残差、SSE 与 $R^2$ 并解释其含义。
- 解释条件数、正规方程的“平方效应”、Householder QR 与 `lstsq` 的数值优势。

## 内积空间、正交与标准正交基

在 $\mathbb{R}^n$ 中，标准内积定义为 $\mathbf{u}\cdot\mathbf{v}=\mathbf{u}^T\mathbf{v}=\sum_i u_iv_i$，由此得到长度 $\|\mathbf{u}\|_2=\sqrt{\mathbf{u}\cdot\mathbf{u}}$ 与夹角 $\cos\theta=\frac{\mathbf{u}\cdot\mathbf{v}}{\|\mathbf{u}\|\|\mathbf{v}\|}$。若 $\mathbf{u}\cdot\mathbf{v}=0$，称两向量**正交**。一组向量 $\{\mathbf{q}_1,\dots,\mathbf{q}_n\}$ 若两两正交且长度均为 $1$，即

$$
\mathbf{q}_i\cdot\mathbf{q}_j=\delta_{ij}=\begin{cases}1,&i=j\\0,&i\ne j\end{cases}
$$

则称为**标准正交基**。把标准正交基按列拼成矩阵 $Q=[\mathbf{q}_1\ \cdots\ \mathbf{q}_n]$，上述条件等价于

$$
Q^TQ=I
$$

这样的 $Q$ 称为**正交矩阵**。它满足 $Q^{-1}=Q^T$，并且保持内积、长度与角度：$(Q\mathbf{x})\cdot(Q\mathbf{y})=\mathbf{x}^TQ^TQ\mathbf{y}=\mathbf{x}\cdot\mathbf{y}$。几何上，正交矩阵是旋转或反射（或二者复合），不会拉伸或剪切。

标准正交基的最大红利是“求坐标不需要解方程”。对任意 $\mathbf{x}\in\mathbb{R}^n$，把 $\mathbf{x}$ 在基下展开为 $\mathbf{x}=\sum_i c_i\mathbf{q}_i$，两边与 $\mathbf{q}_j$ 作点积：

$$
\mathbf{q}_j\cdot\mathbf{x}=\sum_i c_i(\mathbf{q}_j\cdot\mathbf{q}_i)=c_j
$$

于是

$$
\mathbf{x}=\sum_{i=1}^{n}(\mathbf{q}_i\cdot\mathbf{x})\mathbf{q}_i,\qquad [\mathbf{x}]_Q=Q^T\mathbf{x}
$$

这就是与第 1 章一般基变换的鲜明对比：一般基需要求 $B^{-1}\mathbf{x}$，标准正交基只需要 $Q^T\mathbf{x}$，一次矩阵转置乘法即可。同时得到 **Parseval 恒等式**：

$$
\|\mathbf{x}\|_2^2=\sum_{i=1}^{n}(\mathbf{q}_i\cdot\mathbf{x})^2
$$

这是勾股定理在高维的推广。例如取 $Q=\frac{1}{\sqrt2}\begin{bmatrix}1&1\\1&-1\end{bmatrix}$，对 $\mathbf{x}=(3,1)^T$，坐标是 $Q^T\mathbf{x}=\frac{1}{\sqrt2}(4,-2)^T=(2\sqrt2,-\sqrt2)^T$，并且 $(2\sqrt2)^2+(-\sqrt2)^2=8+2=10=3^2+1^2$。

投影到由标准正交基张成的子空间也变得非常直接。若子空间 $W=\operatorname{span}\{\mathbf{q}_1,\dots,\mathbf{q}_r\}$，则 $\mathbf{x}$ 在 $W$ 上的投影为

$$
\operatorname{proj}_W\mathbf{x}=\sum_{i=1}^{r}(\mathbf{q}_i\cdot\mathbf{x})\mathbf{q}_i=QQ^T\mathbf{x}
$$

其中 $Q$ 只取前 $r$ 列。残差 $\mathbf{x}-QQ^T\mathbf{x}$ 与每个 $\mathbf{q}_i$ 正交，故与 $W$ 正交。这个公式是本章后面所有投影矩阵的原型。

## Gram-Schmidt 正交化与 QR 分解

现实中的基通常不是标准正交的。Gram-Schmidt 的思想极其朴素：**按顺序处理每个向量，减去它在已有正交方向上的全部投影，剩下的部分必然与它们正交，再单位化即可。**

设 $\mathbf{g}_1,\dots,\mathbf{g}_n$ 线性无关。第一步直接归一化：

$$
\mathbf{q}_1=\frac{\mathbf{g}_1}{\|\mathbf{g}_1\|_2}
$$

第二步从 $\mathbf{g}_2$ 中减去它在 $\mathbf{q}_1$ 上的投影，再归一化：

$$
\mathbf{v}_2=\mathbf{g}_2-(\mathbf{g}_2\cdot\mathbf{q}_1)\mathbf{q}_1,\qquad \mathbf{q}_2=\frac{\mathbf{v}_2}{\|\mathbf{v}_2\|_2}
$$

验证正交性：$\mathbf{v}_2\cdot\mathbf{q}_1=\mathbf{g}_2\cdot\mathbf{q}_1-(\mathbf{g}_2\cdot\mathbf{q}_1)(\mathbf{q}_1\cdot\mathbf{q}_1)=0$。一般地，第 $k$ 步为

$$
\mathbf{v}_k=\mathbf{g}_k-\sum_{i=1}^{k-1}(\mathbf{g}_k\cdot\mathbf{q}_i)\mathbf{q}_i,\qquad \mathbf{q}_k=\frac{\mathbf{v}_k}{\|\mathbf{v}_k\|_2}
$$

因为 $\mathbf{g}_1,\dots,\mathbf{g}_n$ 线性无关，每个 $\mathbf{v}_k$ 都不会是零向量，过程可以一直进行。这就是**经典 Gram-Schmidt（CGS）**。

**算例**：对

$$
A=[\mathbf{g}_1\ \mathbf{g}_2\ \mathbf{g}_3]=\begin{bmatrix}1&1&0\\1&0&1\\0&1&1\end{bmatrix}
$$

计算如下：

1. $\|\mathbf{g}_1\|=\sqrt2$，故 $\mathbf{q}_1=\frac{1}{\sqrt2}(1,1,0)^T$。
2. $\mathbf{g}_2\cdot\mathbf{q}_1=\frac{1}{\sqrt2}$，减去投影 $\frac12(1,1,0)^T$ 得 $\mathbf{v}_2=(0.5,-0.5,1)^T=\frac12(1,-1,2)^T$，$\|\mathbf{v}_2\|=\frac{\sqrt6}{2}$，故 $\mathbf{q}_2=\frac{1}{\sqrt6}(1,-1,2)^T$。
3. $\mathbf{g}_3\cdot\mathbf{q}_1=\frac{1}{\sqrt2}$，$\mathbf{g}_3\cdot\mathbf{q}_2=\frac{1}{\sqrt6}$。两个投影分别为 $\frac12(1,1,0)^T$ 与 $\frac16(1,-1,2)^T$，相减得
   $$
   \mathbf{v}_3=\begin{bmatrix}0\\1\\1\end{bmatrix}-\frac12\begin{bmatrix}1\\1\\0\end{bmatrix}-\frac16\begin{bmatrix}1\\-1\\2\end{bmatrix}
   =\begin{bmatrix}-2/3\\2/3\\2/3\end{bmatrix}
   =\frac23\begin{bmatrix}-1\\1\\1\end{bmatrix}
   $$
   故 $\|\mathbf{v}_3\|=\frac{2}{\sqrt3}$，$\mathbf{q}_3=\frac{1}{\sqrt3}(-1,1,1)^T$。

把 $\mathbf{q}_1,\mathbf{q}_2,\mathbf{q}_3$ 按列拼成 $Q$，则 $Q^TQ=I$。把上述过程倒过来看：每个 $\mathbf{g}_j$ 都是 $\mathbf{q}_1,\dots,\mathbf{q}_j$ 的线性组合，且 $\mathbf{q}_j$ 的系数为 $\|\mathbf{v}_j\|$，于是

$$
A=QR,\qquad R=\begin{bmatrix}\|\mathbf{v}_1\|&\mathbf{g}_2\cdot\mathbf{q}_1&\mathbf{g}_3\cdot\mathbf{q}_1\\0&\|\mathbf{v}_2\|&\mathbf{g}_3\cdot\mathbf{q}_2\\0&0&\|\mathbf{v}_3\|\end{bmatrix}
$$

一般地，$R$ 的第 $(i,j)$ 元为 $r_{ij}=\mathbf{q}_i\cdot\mathbf{g}_j$（$i\le j$），对角元 $r_{jj}=\|\mathbf{v}_j\|$，上三角结构来自“$\mathbf{g}_j$ 只由前 $j$ 个正交向量表示”。对上例，

$$
R=\begin{bmatrix}\sqrt2&1/\sqrt2&1/\sqrt2\\0&\sqrt6/2&1/\sqrt6\\0&0&2/\sqrt3\end{bmatrix}
$$

**QR 分解**即把列满秩矩阵 $A\in\mathbb{R}^{m\times n}$ 写成 $A=QR$，其中 $Q\in\mathbb{R}^{m\times n}$ 列标准正交，$R\in\mathbb{R}^{n\times n}$ 上三角且对角元为正（可这样选取）。分解不唯一：对每个 $\mathbf{q}_i$ 同时变号、$R$ 对应行变号，乘积不变；指定 $R$ 对角元为正后，若 $A$ 列满秩，分解唯一。QR 的用途极广：解最小二乘、求特征值（QR 迭代）、求 SVD、构造正交基。

```svg
<!-- caption: 图 6-1：Gram-Schmidt 的几何——从 g2 中减去它在 u1 上的投影，得到与 u1 正交的残差 v2，再单位化得到 u2 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="g1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="g1-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="g1-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="g1-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="g1-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="g1-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">Gram-Schmidt：从 g2 中剥离 u1 方向上的投影</text>

  <!-- 左：几何 -->
  <rect x="25" y="48" width="470" height="296" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="50" y1="285" x2="478" y2="285" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#g1-ink)"/>
  <line x1="160" y1="330" x2="160" y2="70" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#g1-ink)"/>
  <!-- u1 方向线 -->
  <line x1="160" y1="285" x2="400" y2="165" stroke="var(--svg-green)" stroke-width="6" opacity="0.14"/>
  <line x1="160" y1="285" x2="400" y2="165" stroke="var(--svg-green)" stroke-width="1.4" stroke-dasharray="6,4"/>

  <!-- g1, g2 -->
  <line x1="160" y1="285" x2="280" y2="225" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#g1-acc)"/>
  <line x1="160" y1="285" x2="220" y2="165" stroke="var(--svg-teal)" stroke-width="2.6" marker-end="url(#g1-teal)"/>
  <!-- proj -->
  <line x1="160" y1="285" x2="256" y2="237" stroke="var(--svg-green)" stroke-width="3.2" marker-end="url(#g1-green)"/>
  <!-- residual v2 -->
  <line x1="256" y1="237" x2="220" y2="168" stroke="var(--svg-rose)" stroke-width="2.4" stroke-dasharray="5,3" marker-end="url(#g1-rose)"/>
  <!-- u2 from origin -->
  <line x1="160" y1="285" x2="128" y2="221" stroke="var(--svg-amber)" stroke-width="2.2" marker-end="url(#g1-amber)"/>
  <!-- right angle at foot -->
  <polyline points="264,233 260,224 251,228" fill="none" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <circle cx="160" cy="285" r="3.2" fill="var(--svg-ink)"/>
  <text x="150" y="302" font-size="11" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="288" y="222" font-size="11" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">g1=(2,1)</text>
  <text x="210" y="153" font-size="11" font-weight="bold" fill="var(--svg-teal)" text-anchor="end">g2=(1,2)</text>
  <text x="266" y="256" font-size="10" font-weight="bold" fill="var(--svg-green)" text-anchor="start">proj=(1.6,0.8)</text>
  <text x="268" y="205" font-size="10" font-weight="bold" fill="var(--svg-rose)" text-anchor="start">v2=g2−proj</text>
  <text x="404" y="160" font-size="10" fill="var(--svg-green)" text-anchor="start">u1 方向</text>
  <text x="118" y="218" font-size="10" font-weight="bold" fill="var(--svg-amber)" text-anchor="end">u2</text>

  <!-- 右：步骤卡片 -->
  <rect x="512" y="48" width="263" height="296" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="643" y="72" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">Gram-Schmidt 两步</text>
  <text x="527" y="100" font-size="10" fill="var(--svg-ink)" text-anchor="start">u1 = g1 / ‖g1‖</text>
  <text x="527" y="118" font-size="10" fill="var(--svg-muted)" text-anchor="start">u1 = (0.8944, 0.4472)</text>
  <text x="527" y="146" font-size="10" fill="var(--svg-ink)" text-anchor="start">proj = (g2 · u1) u1</text>
  <text x="527" y="164" font-size="10" fill="var(--svg-muted)" text-anchor="start">proj = (1.6, 0.8)</text>
  <text x="527" y="192" font-size="10" fill="var(--svg-ink)" text-anchor="start">v2 = g2 − proj</text>
  <text x="527" y="210" font-size="10" fill="var(--svg-muted)" text-anchor="start">v2 = (−0.6, 1.2)</text>
  <text x="527" y="238" font-size="10" fill="var(--svg-ink)" text-anchor="start">u2 = v2 / ‖v2‖</text>
  <text x="527" y="256" font-size="10" fill="var(--svg-muted)" text-anchor="start">u2 = (−0.4472, 0.8944)</text>
  <rect x="527" y="270" width="233" height="54" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="643" y="290" font-size="10" fill="var(--svg-ink)" text-anchor="middle">u1 · u2 = 0，A = Q R</text>
  <text x="643" y="308" font-size="10" fill="var(--svg-muted)" text-anchor="middle">Q 列标准正交，R 上三角</text>
</svg>
```

### 改进 Gram-Schmidt 与 Householder

经典 Gram-Schmidt 有一个隐蔽的数值缺陷：第 $k$ 步的投影系数是用**原始** $\mathbf{g}_k$ 与已算出的 $\mathbf{q}_i$ 计算的，一旦前面的正交化已有舍入误差，后续向量的正交性会逐步丢失。**改进 Gram-Schmidt（MGS）**改变计算顺序：对每个新算出的 $\mathbf{q}_i$，立刻从所有尚未处理的向量中减去它们在 $\mathbf{q}_i$ 上的投影：

```text
for i = 1..n:
    r_ii = ||v_i||;  q_i = v_i / r_ii
    for j = i+1..n:
        r_ij = q_i · v_j
        v_j = v_j - r_ij * q_i
```

在精确算术下，CGS 与 MGS 得到相同的 $Q,R$；在浮点算术下，MGS 通常保持更好的正交性，必要时还会做一次“再正交化”（reorthogonalization）。Hilbert 矩阵的实验能直观展示差距：$8\times 8$ Hilbert 矩阵条件数约 $1.5\times 10^{10}$，CGS 得到的 $Q$ 的正交性误差可达 $1.0$ 量级（完全失效），MGS 约为 $2.4\times 10^{-7}$。

工业级实现（如 LAPACK、NumPy）通常不直接用 Gram-Schmidt，而是使用 **Householder 反射**。给定非零向量 $\mathbf{x}$，选取单位向量 $\mathbf{v}$ 使

$$
H=I-2\mathbf{v}\mathbf{v}^T
$$

则 $H$ 是对称正交矩阵（$H^T=H$、$H^2=I$），并且可以把 $\mathbf{x}$ 反射到与 $\mathbf{e}_1$ 共线的方向，从而一次消去一列对角线以下的全部元素。对 $A$ 依次左乘 $n$ 个 Householder 矩阵，得到 $R$，而 $Q$ 是这些反射矩阵的乘积。Householder QR 的运算量约为 $2mn^2-\frac23n^3$（$m\ge n$），数值稳定性优于 Gram-Schmidt，且一次处理整列、适合并行与分块。

QR 分解还是求解最小二乘的稳定途径。若 $A=QR$，则

$$
A^TA=R^TQ^TQR=R^TR,\qquad A^T\mathbf{b}=R^TQ^T\mathbf{b}
$$

正规方程 $A^TA\mathbf{x}=A^T\mathbf{b}$ 化为 $R^TR\mathbf{x}=R^TQ^T\mathbf{b}$。当 $R$ 可逆时，两边左乘 $R^{-T}$ 得

$$
R\mathbf{x}=Q^T\mathbf{b}
$$

只需一次回代。这个过程**不必形成 $A^TA$**，从而避免条件数平方。注意当 $A$ 列不满秩时 $R$ 奇异，需改用列主元 QR、SVD 或 `lstsq`。

## 正交投影矩阵

现在把投影写成矩阵。设 $A\in\mathbb{R}^{m\times n}$ 列满秩，$C(A)$ 是 $m$ 维空间中的 $n$ 维子空间。对任意 $\mathbf{b}\in\mathbb{R}^m$，它在 $C(A)$ 上的正交投影 $\hat{\mathbf{b}}$ 具有形式 $A\hat{\mathbf{x}}$，且残差 $\mathbf{b}-A\hat{\mathbf{x}}$ 与 $C(A)$ 正交：

$$
A^T(\mathbf{b}-A\hat{\mathbf{x}})=\mathbf{0}\iff A^TA\hat{\mathbf{x}}=A^T\mathbf{b}
$$

当 $A$ 列满秩时 $A^TA$ 可逆，故 $\hat{\mathbf{x}}=(A^TA)^{-1}A^T\mathbf{b}$，于是

$$
P=A(A^TA)^{-1}A^T,\qquad \hat{\mathbf{b}}=P\mathbf{b}
$$

这就是**正交投影矩阵**。它满足一组非常漂亮的恒等式：

- **幂等**：$P^2=A(A^TA)^{-1}(A^TA)(A^TA)^{-1}A^T=P$，投影两次与投影一次相同；
- **对称**：$P^T=A\left((A^TA)^{-1}\right)^TA^T=P$；
- **值域**：$\operatorname{range}(P)=C(A)$，因为 $P\mathbf{b}=A\hat{\mathbf{x}}\in C(A)$，且对 $\mathbf{b}=A\mathbf{x}\in C(A)$ 有 $P\mathbf{b}=A(A^TA)^{-1}A^TA\mathbf{x}=A\mathbf{x}=\mathbf{b}$；
- **零空间**：$N(P)=C(A)^\perp=N(A^T)$，因为 $P\mathbf{b}=\mathbf{0}\iff A^T\mathbf{b}=\mathbf{0}$；
- **补投影**：$I-P$ 是到 $C(A)^\perp$ 的投影，$P+(I-P)=I$，$P(I-P)=0$；对任意 $\mathbf{b}$ 有唯一正交分解 $\mathbf{b}=P\mathbf{b}+(I-P)\mathbf{b}$。

若已有标准正交基 $Q$（$Q^TQ=I$），则 $P=QQ^T$，连逆矩阵都不用求。更一般地，秩为 $r$ 的投影矩阵可以写成 $r$ 个秩 $1$ 投影之和 $P=\sum_{i=1}^r\mathbf{q}_i\mathbf{q}_i^T$。第 5 章的谱分解 $A=\sum\lambda_i\mathbf{q}_i\mathbf{q}_i^T$ 就是“特征空间上的投影按特征值加权”。

**二维算例**：设 $C(A)$ 是直线 $y=x$，取 $A=\mathbf{a}=(1,1)^T$。则

$$
P=\frac{1}{\mathbf{a}^T\mathbf{a}}\mathbf{a}\mathbf{a}^T=\frac12\begin{bmatrix}1&1\\1&1\end{bmatrix}
$$

对 $\mathbf{b}=(3,1)^T$，投影为 $P\mathbf{b}=(2,2)^T$，残差 $(1,-1)^T$ 与 $(1,1)$ 正交；验证 $P^2=P$、$P^T=P$。

**三维算例**：取 $A$ 的两列为 $\mathbf{a}_1=(1,0,1)^T$、$\mathbf{a}_2=(0,1,1)^T$，它们张成平面 $z=x+y$。有

$$
A^TA=\begin{bmatrix}2&1\\1&2\end{bmatrix},\qquad
P=A(A^TA)^{-1}A^T=\frac13\begin{bmatrix}2&-1&1\\-1&2&1\\1&1&2\end{bmatrix}
$$

对 $\mathbf{b}=(1,0,0)^T$，$P\mathbf{b}=\frac13(2,-1,1)^T$，残差 $\frac13(1,1,-1)^T$ 与 $\mathbf{a}_1$、$\mathbf{a}_2$ 都正交。注意 $P$ 不是“缩放矩阵”，它的特征值只有 $0$ 与 $1$：在平面上是恒等映射，在法线方向上是零映射。这也是投影矩阵与一般可逆矩阵的本质区别。

> [!IMPORTANT]
> 投影矩阵的判别：一个对称矩阵 $P$ 是正交投影矩阵，当且仅当 $P^2=P$。若 $P^2=P$ 但不对称，则它只是斜投影（oblique projection），残差不与投影方向正交；在最小二乘中必须使用对称的 $P=A(A^TA)^{-1}A^T$ 或 $P=QQ^T$。工程上可通过 `np.allclose(P @ P, P)` 与 `np.allclose(P.T, P)` 自检。

## 最小二乘：几何与代数

设 $A\in\mathbb{R}^{m\times n}$、$\mathbf{b}\in\mathbb{R}^m$，一般 $m\ge n$，方程 $A\mathbf{x}=\mathbf{b}$ 超定且通常无解。**最小二乘问题**是

$$
\min_{\mathbf{x}\in\mathbb{R}^n}\|\mathbf{b}-A\mathbf{x}\|_2^2
$$

### 几何推导

$A\mathbf{x}$ 取遍列空间 $C(A)$，所以问题等价于在 $C(A)$ 中找离 $\mathbf{b}$ 最近的点。由第 3 章的正交分解，$\mathbf{b}$ 唯一分解为 $\mathbf{b}=\hat{\mathbf{b}}+\mathbf{r}$，其中 $\hat{\mathbf{b}}\in C(A)$、$\mathbf{r}\in C(A)^\perp=N(A^T)$。对任意 $\mathbf{x}$，由勾股定理

$$
\|\mathbf{b}-A\mathbf{x}\|_2^2=\|\hat{\mathbf{b}}-A\mathbf{x}\|_2^2+\|\mathbf{r}\|_2^2\ge\|\mathbf{r}\|_2^2
$$

等号成立当且仅当 $A\mathbf{x}=\hat{\mathbf{b}}$。而 $\mathbf{r}=\mathbf{b}-A\mathbf{x}\perp C(A)$ 等价于 $A^T(\mathbf{b}-A\mathbf{x})=\mathbf{0}$，即正规方程

$$
A^TA\mathbf{x}=A^T\mathbf{b}
$$

所以最小二乘的解恰好是使残差与列空间正交的解；$\hat{\mathbf{b}}=A\hat{\mathbf{x}}$ 是 $\mathbf{b}$ 在列空间上的投影。

### 代数推导

直接展开目标函数：

$$
f(\mathbf{x})=\|A\mathbf{x}-\mathbf{b}\|_2^2
=\mathbf{x}^TA^TA\mathbf{x}-2\mathbf{b}^TA\mathbf{x}+\mathbf{b}^T\mathbf{b}
$$

对 $\mathbf{x}$ 求梯度（利用 $\nabla_{\mathbf{x}}(\mathbf{x}^TM\mathbf{x})=(M+M^T)\mathbf{x}$）：

$$
\nabla f(\mathbf{x})=2A^TA\mathbf{x}-2A^T\mathbf{b}
$$

令梯度为零即得正规方程。目标函数的 Hessian 为 $2A^TA$，它半正定（因为 $\mathbf{z}^TA^TA\mathbf{z}=\|A\mathbf{z}\|_2^2\ge 0$），所以驻点必为全局极小点。进一步：

- 若 $A$ **列满秩**（$\operatorname{rank}(A)=n$），则 $A^TA$ 正定、可逆，正规方程有唯一解 $\hat{\mathbf{x}}=(A^TA)^{-1}A^T\mathbf{b}$；
- 若 $A$ **列不满秩**，则 $A^TA$ 奇异，正规方程有无穷多解，任意两个解之差属于 $N(A)$；此时最小二乘解不唯一，通常取范数最小者，即第 7 章的伪逆解 $\hat{\mathbf{x}}=A^+\mathbf{b}$，它落在行空间 $C(A^T)$ 中。

**关键引理**：$N(A^TA)=N(A)$。若 $A\mathbf{x}=\mathbf{0}$，显然 $A^TA\mathbf{x}=\mathbf{0}$；反之若 $A^TA\mathbf{x}=\mathbf{0}$，则

$$
0=\mathbf{x}^TA^TA\mathbf{x}=\|A\mathbf{x}\|_2^2\implies A\mathbf{x}=\mathbf{0}
$$

因此 $A$ 列满秩 $\iff N(A)=\{\mathbf{0}\}\iff N(A^TA)=\{\mathbf{0}\}\iff A^TA$ 可逆。$A^TA$ 总是对称半正定；列满秩时它正定。

**残差性质**：由正规方程 $A^T\mathbf{r}=0$，残差 $\mathbf{r}$ 与 $A$ 的每一列正交，即 $\mathbf{r}\in N(A^T)$。所以残差可以很大，但只要它与列空间正交，它就已经是“无法再被列空间解释”的部分。第 3 章的图 3-2 已经画出了这一几何图像；本章的直线拟合则会从数据视角再次验证。

**与插值的区别**：若 $m=n$ 且 $A$ 可逆，最小二乘解就是精确解，残差为零；若 $m>n$，通常无法让残差为零，最小二乘在“所有列向量的线性组合”中寻找最佳折中；若 $m<n$，方程有无穷多解，最小二乘退化为寻找范数最小的解，残差可以为零。三种情形分别对应超定、恰定与欠定系统。

## 直线拟合完整算例

给定四个数据点 $(0,1)$、$(1,3)$、$(2,4)$、$(3,5)$，拟合直线 $y=a+bx$。设计矩阵与响应向量为

$$
A=\begin{bmatrix}1&0\\1&1\\1&2\\1&3\end{bmatrix},\qquad
\mathbf{b}=\begin{bmatrix}1\\3\\4\\5\end{bmatrix}
$$

第一列是全 $1$ 列，对应截距；第二列是自变量 $x$。正规方程所需的两个矩阵为

$$
A^TA=\begin{bmatrix}1^2+1^2+1^2+1^2&0+1+2+3\\0+1+2+3&0^2+1^2+2^2+3^2\end{bmatrix}
=\begin{bmatrix}4&6\\6&14\end{bmatrix},\qquad
A^T\mathbf{b}=\begin{bmatrix}1+3+4+5\\0+3+8+15\end{bmatrix}=\begin{bmatrix}13\\26\end{bmatrix}
$$

于是正规方程为

$$
\begin{cases}4a+6b=13\\6a+14b=26\end{cases}
$$

第一式乘 $3$、第二式乘 $2$ 后相减：$(12a+18b)-(12a+28b)=39-52$，即 $-10b=-13$，得 $b=1.3$；代回 $4a+7.8=13$，得 $a=1.3$。拟合直线为

$$
\hat{y}=1.3+1.3x
$$

预测值与残差为

| $x$ | 实际 $y$ | 预测 $\hat{y}$ | 残差 $r=y-\hat{y}$ |
| :--- | :--- | :--- | :--- |
| $0$ | $1$ | $1.3$ | $-0.3$ |
| $1$ | $3$ | $2.6$ | $0.4$ |
| $2$ | $4$ | $3.9$ | $0.1$ |
| $3$ | $5$ | $5.2$ | $-0.2$ |

残差平方和

$$
\mathrm{SSE}=\sum_{i=1}^{4}r_i^2=(-0.3)^2+0.4^2+0.1^2+(-0.2)^2=0.09+0.16+0.01+0.04=0.30
$$

总平方和 $\mathrm{SST}=\sum(y_i-\bar y)^2$，其中 $\bar y=3.25$，故

$$
\mathrm{SST}=(1-3.25)^2+(3-3.25)^2+(4-3.25)^2+(5-3.25)^2=5.0625+0.0625+0.5625+3.0625=8.75
$$

决定系数为

$$
R^2=1-\frac{\mathrm{SSE}}{\mathrm{SST}}=1-\frac{0.30}{8.75}\approx 0.9657
$$

说明这条直线解释了约 $96.6\%$ 的 $y$ 的变异。残差与设计矩阵列正交：

$$
A^T\mathbf{r}=\begin{bmatrix}-0.3+0.4+0.1-0.2\\0(-0.3)+1(0.4)+2(0.1)+3(-0.2)\end{bmatrix}=\begin{bmatrix}0\\0\end{bmatrix}
$$

与正规方程一致。若要预测 $x=4$ 时的 $y$，代入得 $\hat{y}=1.3+1.3\times 4=6.5$。条件数 $\kappa(A)\approx 3.76$，说明这个设计矩阵性态良好。

```svg
<!-- caption: 图 6-2：最小二乘直线拟合——四个数据点、拟合直线 y = 1.3 + 1.3x 与垂直残差，SSE = 0.30 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="h1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">最小二乘直线拟合：y = 1.3 + 1.3x，SSE = 0.30，R² = 0.9657</text>

  <!-- 左：散点与拟合线 -->
  <rect x="25" y="48" width="455" height="296" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <!-- 网格 -->
  <g stroke="var(--svg-border)" stroke-width="0.8" opacity="0.75">
    <line x1="78" y1="254" x2="438" y2="254"/>
    <line x1="78" y1="220" x2="438" y2="220"/>
    <line x1="78" y1="186" x2="438" y2="186"/>
    <line x1="78" y1="152" x2="438" y2="152"/>
    <line x1="78" y1="118" x2="438" y2="118"/>
    <line x1="168" y1="70" x2="168" y2="288"/>
    <line x1="258" y1="70" x2="258" y2="288"/>
    <line x1="348" y1="70" x2="348" y2="288"/>
  </g>
  <line x1="55" y1="288" x2="452" y2="288" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#h1-ink)"/>
  <line x1="78" y1="312" x2="78" y2="62" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#h1-ink)"/>
  <!-- 刻度 -->
  <g font-size="10" fill="var(--svg-muted)">
    <text x="68" y="292" text-anchor="end">0</text>
    <text x="68" y="258" text-anchor="end">1</text>
    <text x="68" y="224" text-anchor="end">2</text>
    <text x="68" y="190" text-anchor="end">3</text>
    <text x="68" y="156" text-anchor="end">4</text>
    <text x="68" y="122" text-anchor="end">5</text>
    <text x="68" y="88" text-anchor="end">6</text>
    <text x="78" y="304" text-anchor="middle">0</text>
    <text x="168" y="304" text-anchor="middle">1</text>
    <text x="258" y="304" text-anchor="middle">2</text>
    <text x="348" y="304" text-anchor="middle">3</text>
    <text x="438" y="304" text-anchor="middle">4</text>
  </g>
  <text x="462" y="306" font-size="11" fill="var(--svg-ink)" text-anchor="end">x</text>
  <text x="64" y="58" font-size="11" fill="var(--svg-ink)" text-anchor="end">y</text>
  <!-- 拟合线 -->
  <line x1="60" y1="253" x2="402" y2="85" stroke="var(--svg-green)" stroke-width="2.4"/>
  <text x="300" y="92" font-size="11" font-weight="bold" fill="var(--svg-green)" text-anchor="start">y = 1.3 + 1.3x</text>
  <!-- 残差 -->
  <g stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3">
    <line x1="78" y1="254" x2="78" y2="243.8"/>
    <line x1="168" y1="186" x2="168" y2="199.6"/>
    <line x1="258" y1="152" x2="258" y2="155.4"/>
    <line x1="348" y1="118" x2="348" y2="111.2"/>
  </g>
  <!-- 数据点 -->
  <circle cx="78" cy="254" r="4.5" fill="var(--svg-accent)"/>
  <circle cx="168" cy="186" r="4.5" fill="var(--svg-accent)"/>
  <circle cx="258" cy="152" r="4.5" fill="var(--svg-accent)"/>
  <circle cx="348" cy="118" r="4.5" fill="var(--svg-accent)"/>
  <!-- 预测点 -->
  <g fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.2">
    <circle cx="78" cy="243.8" r="3"/>
    <circle cx="168" cy="199.6" r="3"/>
    <circle cx="258" cy="155.4" r="3"/>
    <circle cx="348" cy="111.2" r="3"/>
  </g>
  <!-- 图例 -->
  <circle cx="98" cy="70" r="4" fill="var(--svg-accent)"/>
  <text x="108" y="74" font-size="10" fill="var(--svg-muted)" text-anchor="start">实际数据</text>
  <line x1="98" y1="88" x2="118" y2="88" stroke="var(--svg-green)" stroke-width="2.2"/>
  <text x="125" y="92" font-size="10" fill="var(--svg-muted)" text-anchor="start">拟合值</text>
  <line x1="98" y1="106" x2="118" y2="106" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3"/>
  <text x="125" y="110" font-size="10" fill="var(--svg-muted)" text-anchor="start">残差 r</text>

  <!-- 右：公式卡片 -->
  <rect x="495" y="48" width="280" height="296" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="635" y="72" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">正规方程与残差</text>
  <rect x="510" y="84" width="250" height="76" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="520" y="104" font-size="10" fill="var(--svg-ink)" text-anchor="start">A^T A = [[4, 6], [6, 14]]</text>
  <text x="520" y="122" font-size="10" fill="var(--svg-ink)" text-anchor="start">A^T b = (13, 26)^T</text>
  <text x="520" y="142" font-size="10" font-weight="bold" fill="var(--svg-green)" text-anchor="start">a = 1.3，b = 1.3</text>
  <rect x="510" y="170" width="250" height="86" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="520" y="190" font-size="10" fill="var(--svg-ink)" text-anchor="start">ŷ = (1.3, 2.6, 3.9, 5.2)</text>
  <text x="520" y="208" font-size="10" fill="var(--svg-ink)" text-anchor="start">r = (−0.3, 0.4, 0.1, −0.2)</text>
  <text x="520" y="228" font-size="10" font-weight="bold" fill="var(--svg-green)" text-anchor="start">SSE = 0.30，R² = 0.9657</text>
  <text x="520" y="246" font-size="10" fill="var(--svg-muted)" text-anchor="start">残差平方和越小，拟合越贴近</text>
  <text x="520" y="284" font-size="10" fill="var(--svg-accent)" text-anchor="start">A^T r = 0：残差 ⟂ 列空间</text>
  <text x="520" y="306" font-size="10" fill="var(--svg-ink)" text-anchor="start">预测 x = 4：y = 6.5</text>
  <text x="520" y="328" font-size="10" fill="var(--svg-muted)" text-anchor="start">cond(A) ≈ 3.76</text>
</svg>
```

**一般化**：若拟合 $d$ 次多项式 $y=a_0+a_1x+\cdots+a_dx^d$，设计矩阵的列为 $1,x,x^2,\dots,x^d$（Vandermonde 矩阵），仍解同一组正规方程。自变量的取值范围越宽、次数越高，Vandermonde 矩阵越病态；通常应先对 $x$ 中心化与缩放（例如 $x\mapsto(x-\bar x)/s$），或改用正交多项式（Legendre、Chebyshev）基，再求解。多元线性回归同理，只是设计矩阵的列变成多个特征及其交互项。

## 数值稳定性、条件数与 Householder

**条件数**衡量线性系统对扰动的敏感度。对方阵 $A$，定义

$$
\kappa(A)=\|A\|_2\|A^{-1}\|_2=\frac{\sigma_{\max}(A)}{\sigma_{\min}(A)}
$$

对最小二乘问题，条件数还包含残差项：$\kappa(A)$ 用于衡量列空间的“倾斜程度”。$\kappa(A)$ 越大，解对 $A$ 与 $\mathbf{b}$ 的微小扰动越敏感。双精度有约 $16$ 位十进制有效数字；粗略地说，条件数为 $10^k$ 时，求解可能损失约 $k$ 位有效数字。

**正规方程的平方效应**：若 $A$ 列满秩，则

$$
\kappa(A^TA)=\frac{\sigma_{\max}^2(A)}{\sigma_{\min}^2(A)}=\kappa(A)^2
$$

因为 $A^TA$ 的特征值是 $A$ 的奇异值的平方（第 7 章）。本章直线拟合中 $\kappa(A)\approx 3.76$，$A^TA$ 的条件数约为 $14.1$，问题还不严重；但若 $\kappa(A)=10^4$，则 $\kappa(A^TA)=10^8$，正规方程会损失约 $8$ 位精度，剩下的有效数字只有 $8$ 位左右。这正是数值线性代数反复强调“**用 QR 或 SVD 解最小二乘，不要显式形成 $A^TA$**”的原因。

代码中的 Hilbert 矩阵实验非常直观：$6\times 6$ Hilbert 矩阵 $\kappa(H)\approx 1.5\times 10^7$，用它构造相容系统 $H\mathbf{x}=\mathbf{b}$（真解为全 $1$ 向量），正规方程解的误差约为 $1.3\times 10^{-2}$，而 `lstsq`（底层为 QR/SVD）解的误差约为 $1.1\times 10^{-10}$。同一个问题，两种方法的精度相差八个数量级，原因正是条件数被平方。

**如何稳定求解**：

1. **优先使用 QR**：$A=QR$，解 $R\mathbf{x}=Q^T\mathbf{b}$。Householder QR 只做正交变换，不放大误差；LAPACK 的 `geqrf` 与 NumPy 的 `np.linalg.qr` 都采用它。
2. **使用 SVD/伪逆**：`np.linalg.lstsq` 在 $A$ 可能秩亏时用 SVD 截断，返回最小范数解；适合特征共线、设计矩阵不满秩的情况。
3. **列主元 QR**：当 $A$ 列近似相关时，按列范数选主元，把大的 $R$ 对角元排在前面，便于识别数值秩。
4. **先缩放再求解**：对特征做中心化、标准化（第 8 章 PCA 会详细讨论），可以显著降低设计矩阵的条件数；对多项式拟合可用正交多项式基。
5. **检查数值秩**：不要只看 $R$ 的对角元是否“精确为零”；应看 $|r_{ii}|$ 与最大对角元的比值，或直接检查 $A$ 的奇异值。`lstsq` 的 `rcond` 参数控制截断阈值。

Householder 变换的公式前面已经给出。它的几何意义是把向量关于与 $\mathbf{v}$ 正交的超平面做反射；选择 $\mathbf{v}$ 使反射后的列向量落在坐标轴上，就一次消去对角线以下的所有元素。与 Givens 旋转相比，Householder 一次处理一整列，适合稠密矩阵；Givens 一次只消去一个元素，适合稀疏矩阵与并行。两者的共同点是：**只做正交变换，因此不会像高斯消元那样放大误差，也不需要选主元来保证稳定**（列主元只用于处理秩亏与数值秩）。

## NumPy 实现与残差验证

第一段代码实现 CGS 与 MGS，用本章 $3\times 3$ 算例验证 QR 分解；再构造投影矩阵，检查幂等性、对称性与残差正交性；最后用 Hilbert 矩阵对比 CGS 与 MGS 的正交性损失。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def cgs(A):
    """经典 Gram-Schmidt"""
    A = A.astype(float)
    m, n = A.shape
    Q = np.zeros((m, n))
    R = np.zeros((n, n))
    for j in range(n):
        v = A[:, j].copy()
        for i in range(j):
            R[i, j] = Q[:, i] @ A[:, j]
            v -= R[i, j] * Q[:, i]
        R[j, j] = np.linalg.norm(v)
        Q[:, j] = v / R[j, j]
    return Q, R


def mgs(A):
    """改进 Gram-Schmidt"""
    A = A.astype(float)
    m, n = A.shape
    Q = np.zeros((m, n))
    R = np.zeros((n, n))
    V = A.copy()
    for i in range(n):
        R[i, i] = np.linalg.norm(V[:, i])
        Q[:, i] = V[:, i] / R[i, i]
        for j in range(i + 1, n):
            R[i, j] = Q[:, i] @ V[:, j]
            V[:, j] -= R[i, j] * Q[:, i]
    return Q, R


A = np.array([[1.0, 1.0, 0.0],
              [1.0, 0.0, 1.0],
              [0.0, 1.0, 1.0]])
Q, R = mgs(A)
print("Q =\n", Q)
print("R =\n", R)
print("max |Q^T Q - I| =", f"{np.abs(Q.T @ Q - np.eye(3)).max():.2e}")
print("max |Q R - A| =", f"{np.abs(Q @ R - A).max():.2e}")

# 投影矩阵：投影到 span{g1, g2}
Q2 = Q[:, :2]
P = Q2 @ Q2.T
b = np.array([1.0, 0.0, 0.0])
Pb = P @ b
res = b - Pb
print("P =\n", P)
print("P b =", Pb)
print("residual =", res)
print("max |P^2 - P| =", f"{np.abs(P @ P - P).max():.2e}",
      " max |P^T - P| =", f"{np.abs(P.T - P).max():.2e}")
print("A^T residual =", A[:, :2].T @ res)

# 稳定性：Hilbert 矩阵上 CGS 与 MGS 的正交性损失
n = 8
H = 1.0 / (np.arange(n)[:, None] + np.arange(n)[None, :] + 1)
Qc, _ = cgs(H)
Qm, _ = mgs(H)
print("Hilbert n = 8: cond =", f"{np.linalg.cond(H):.2e}")
print("CGS orthogonality error =", f"{np.abs(Qc.T @ Qc - np.eye(n)).max():.2e}")
print("MGS orthogonality error =", f"{np.abs(Qm.T @ Qm - np.eye(n)).max():.2e}")
```

输出为：

```text
Q =
 [[ 0.7071  0.4082 -0.5774]
 [ 0.7071 -0.4082  0.5774]
 [ 0.      0.8165  0.5774]]
R =
 [[1.4142 0.7071 0.7071]
 [0.     1.2247 0.4082]
 [0.     0.     1.1547]]
max |Q^T Q - I| = 2.22e-16
max |Q R - A| = 1.11e-16
P =
 [[ 0.6667  0.3333  0.3333]
 [ 0.3333  0.6667 -0.3333]
 [ 0.3333 -0.3333  0.6667]]
P b = [0.6667 0.3333 0.3333]
residual = [ 0.3333 -0.3333 -0.3333]
max |P^2 - P| = 2.22e-16  max |P^T - P| = 0.00e+00
A^T residual = [ 0. -0.]
Hilbert n = 8: cond = 1.53e+10
CGS orthogonality error = 1.00e+00
MGS orthogonality error = 2.39e-07
```

输出与手算一致：$Q$ 的三列正是 $\frac{1}{\sqrt2}(1,1,0)^T$、$\frac{1}{\sqrt6}(1,-1,2)^T$、$\frac{1}{\sqrt3}(-1,1,1)^T$，$R$ 的对角元为 $\sqrt2,\sqrt6/2,2/\sqrt3$；$Q^TQ=I$ 与 $QR=A$ 在机器精度内成立。投影矩阵 $P$ 对 $\mathbf{b}=(1,0,0)^T$ 给出 $\frac13(2,1,1)^T$，残差 $\frac13(1,-1,-1)^T$ 与 $A$ 的前两列正交。Hilbert 实验则显示 CGS 的正交性误差高达 $1.00$，完全失效，而 MGS 为 $2.39\times 10^{-7}$。

第二段代码完成直线拟合、残差验证与条件数对比：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# 直线拟合：y = a + b x
x = np.array([0.0, 1.0, 2.0, 3.0])
y = np.array([1.0, 3.0, 4.0, 5.0])
A = np.column_stack([np.ones_like(x), x])
print("A =\n", A)
ATA = A.T @ A
ATb = A.T @ y
print("A^T A =\n", ATA)
print("A^T b =", ATb)
coef = np.linalg.solve(ATA, ATb)
print("normal equation coef =", coef)

Q, R = np.linalg.qr(A)
coef_qr = np.linalg.solve(R, Q.T @ y)
print("QR coef =", coef_qr)
print("condition number cond(A) =", f"{np.linalg.cond(A):.4f}")

y_hat = A @ coef
res = y - y_hat
print("y_hat =", y_hat)
print("residual =", res)
print("SSE =", f"{res @ res:.4f}")
print("||A^T r|| =", f"{np.linalg.norm(A.T @ res):.2e}")
print("R^2 =", f"{1 - (res @ res) / np.sum((y - y.mean()) ** 2):.4f}")
print("predict x=4: y =", f"{coef[0] + coef[1] * 4:.2f}")

# 条件数对比：Hilbert 矩阵上的正规方程 vs QR/最小二乘
H = 1.0 / (np.arange(6)[:, None] + np.arange(6)[None, :] + 1)
x_true = np.ones(6)
b_h = H @ x_true
x_normal = np.linalg.solve(H.T @ H, H.T @ b_h)
x_lstsq = np.linalg.lstsq(H, b_h, rcond=None)[0]
print("-" * 46)
print("cond(H) =", f"{np.linalg.cond(H):.2e}")
print("normal equations error =", f"{np.linalg.norm(x_normal - x_true):.2e}")
print("lstsq/QR error =", f"{np.linalg.norm(x_lstsq - x_true):.2e}")
```

输出为：

```text
A =
 [[1. 0.]
 [1. 1.]
 [1. 2.]
 [1. 3.]]
A^T A =
 [[ 4.  6.]
 [ 6. 14.]]
A^T b = [13. 26.]
normal equation coef = [1.3 1.3]
QR coef = [1.3 1.3]
condition number cond(A) = 3.7589
y_hat = [1.3 2.6 3.9 5.2]
residual = [-0.3  0.4  0.1 -0.2]
SSE = 0.3000
||A^T r|| = 1.49e-15
R^2 = 0.9657
predict x=4: y = 6.50
----------------------------------------------
cond(H) = 1.50e+07
normal equations error = 1.32e-02
lstsq/QR error = 1.11e-10
```

正规方程与 QR 给出相同的系数 $(1.3,1.3)$，残差与手算一致，$\|A^T\mathbf{r}\|\approx 1.49\times 10^{-15}$ 说明正交性在浮点精度内成立，$R^2=0.9657$，预测 $x=4$ 得 $6.50$。Hilbert 实验则再次说明：当 $\kappa(H)\approx 1.5\times 10^7$ 时，正规方程误差为 $1.32\times 10^{-2}$，而 `lstsq` 仅 $1.11\times 10^{-10}$。因此实际工程中，除非矩阵条件数很小且需要 $A^TA$ 的显式形式，否则应优先使用 QR/SVD。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 最小二乘解与 `lstsq` 相差很大，残差却不小 | 直接形成 $A^TA$ 导致条件数平方、精度损失 | 改用 QR 或 SVD：`Q, R = np.linalg.qr(A)` 后解 $R\mathbf{x}=Q^T\mathbf{b}$，或直接 `lstsq` |
| 拟合结果明显偏差，$R^2$ 却很高 | 模型设定错误、遗漏关键变量、外推超出数据范围，或 $R^2$ 被趋势掩盖 | 看残差图、做交叉验证；不要只看 $R^2$；比较调整 $R^2$ 与模型复杂度 |
| 设计矩阵出现重复列或“虚拟变量陷阱” | 特征线性相关（如独热编码包含全部类别、截距与常数特征重复） | 删除一列或加正则；检查奇异值/秩；用 `lstsq` 查看 `rank` 返回值 |
| 用 `np.linalg.inv(A.T @ A)` 求最小二乘解 | $A^TA$ 可能奇异或病态，且显式求逆误差更大 | 用 `np.linalg.solve`、QR 或 `lstsq`；`pinv` 仅用于需要伪逆本身时 |
| 投影矩阵不满足 $P^2=P$ 或不对称 | 公式写错（如漏掉 $(A^TA)^{-1}$ 或用了斜投影） | 检查 $P=A(A^TA)^{-1}A^T$；数值上验证 `P @ P ≈ P` 与 `P.T ≈ P` |
| Gram-Schmidt 得到的基不正交 | 使用了经典 Gram-Schmidt 且矩阵病态 | 改用 MGS 或 Householder QR；必要时做一次再正交化；检查 `Q.T @ Q` |
| 把残差正交误认为残差很小 | 正交只说明残差落在左零空间，不说明其长度小 | 同时报告 SSE、残差范数与 $R^2$；检查残差是否有系统模式 |
| 多项式拟合高阶项导致系数爆炸 | Vandermonde 矩阵病态，特征尺度差异大 | 中心化/标准化 $x$；使用正交多项式基；降低阶数或加正则化 |
| 用 `lstsq` 时没有设置 `rcond` 或忽略返回的 rank | 数值秩截断阈值随版本/数据变化，秩亏时结果依赖截断 | 显式传入 `rcond`，检查返回的奇异值与 rank；对秩亏问题说明最小范数解的选择 |

## 本章小结

- 标准正交基下坐标就是点积：$[\mathbf{x}]_Q=Q^T\mathbf{x}$；正交矩阵满足 $Q^{-1}=Q^T$，保持内积与长度；投影到正交基张成的子空间为 $QQ^T\mathbf{x}$。
- Gram-Schmidt 逐列减去已有正交方向上的投影；MGS 改变计算顺序以保持正交性；Householder 反射是工业级 QR 的标准实现，只做正交变换、数值稳定。
- 列满秩矩阵有 QR 分解 $A=QR$，最小二乘可化为 $R\mathbf{x}=Q^T\mathbf{b}$，避免形成 $A^TA$。
- 正交投影矩阵 $P=A(A^TA)^{-1}A^T$ 满足 $P^2=P$、$P^T=P$，值域为 $C(A)$、零空间为 $C(A)^\perp$；$I-P$ 是残差投影。
- 最小二乘的几何是“投影到列空间”，代数是“梯度为零”，两者都给出正规方程 $A^TA\mathbf{x}=A^T\mathbf{b}$；列满秩时解唯一，否则取最小范数解。
- 直线拟合算例给出 $\hat{y}=1.3+1.3x$、SSE $=0.30$、$R^2=0.9657$、$A^T\mathbf{r}=0$；条件数 $\kappa(A)\approx3.76$。
- $\kappa(A^TA)=\kappa(A)^2$，直接形成正规方程会平方条件数；QR、SVD、列主元与特征缩放是稳定求解的关键工具。

下一章我们将把 QR 与特征分解推广到任意形状的矩阵：奇异值分解 $A=U\Sigma V^T$，证明 Eckart–Young 最优低秩近似，并用它完成图像压缩、伪逆与条件数分析。

## 动手练习与思考题

**练习 1**：对

$$
A=\begin{bmatrix}1&1&0\\1&2&1\\1&3&1\end{bmatrix}
$$

用 Gram-Schmidt 正交化求 $Q$ 与上三角 $R$，使 $A=QR$（取 $R$ 对角元为正），并验证 $Q^TQ=I$、$QR=A$。再说明为什么 NumPy 的 `qr` 结果可能与你的 $Q,R$ 差一个符号。

<details>
<summary>参考答案与解题思路</summary>

把三列记为 $\mathbf{a}_1=(1,1,1)^T$、$\mathbf{a}_2=(1,2,3)^T$、$\mathbf{a}_3=(0,1,1)^T$。

第一步：$\|\mathbf{a}_1\|=\sqrt3$，$\mathbf{q}_1=\frac{1}{\sqrt3}(1,1,1)^T$。

第二步：$\mathbf{a}_2\cdot\mathbf{q}_1=\frac{1+2+3}{\sqrt3}=2\sqrt3$，故 $\mathbf{v}_2=\mathbf{a}_2-2\sqrt3\mathbf{q}_1=(1,2,3)-(2,2,2)=(-1,0,1)$，$\|\mathbf{v}_2\|=\sqrt2$，$\mathbf{q}_2=\frac{1}{\sqrt2}(-1,0,1)^T$。

第三步：$\mathbf{a}_3\cdot\mathbf{q}_1=\frac{2}{\sqrt3}$，$\mathbf{a}_3\cdot\mathbf{q}_2=\frac{1}{\sqrt2}$。

$$
\mathbf{v}_3=\mathbf{a}_3-\frac{2}{\sqrt3}\mathbf{q}_1-\frac{1}{\sqrt2}\mathbf{q}_2
=(0,1,1)-\left(\frac23,\frac23,\frac23\right)-\left(-\frac12,0,\frac12\right)
=\left(-\frac16,\frac13,-\frac16\right)
=\frac16(-1,2,-1)
$$

$\|\mathbf{v}_3\|=\frac{\sqrt6}{6}=\frac{1}{\sqrt6}$，$\mathbf{q}_3=\frac{1}{\sqrt6}(-1,2,-1)^T$。

于是

$$
Q=\begin{bmatrix}\frac{1}{\sqrt3}&-\frac{1}{\sqrt2}&-\frac{1}{\sqrt6}\\[2pt]\frac{1}{\sqrt3}&0&\frac{2}{\sqrt6}\\[2pt]\frac{1}{\sqrt3}&\frac{1}{\sqrt2}&-\frac{1}{\sqrt6}\end{bmatrix},\quad
R=\begin{bmatrix}\sqrt3&2\sqrt3&\frac{2}{\sqrt3}\\0&\sqrt2&\frac{1}{\sqrt2}\\0&0&\frac{1}{\sqrt6}\end{bmatrix}
$$

验证 $Q^TQ=I$：三列长度均为 $1$，两两点积为 $0$。验证 $QR=A$：第一列 $\sqrt3\mathbf{q}_1=(1,1,1)$；第二列 $2\sqrt3\mathbf{q}_1+\sqrt2\mathbf{q}_2=(2,2,2)+(-1,0,1)=(1,2,3)$；第三列 $\frac{2}{\sqrt3}\mathbf{q}_1+\frac{1}{\sqrt2}\mathbf{q}_2+\frac{1}{\sqrt6}\mathbf{q}_3=(\frac23,\frac23,\frac23)+(-\frac12,0,\frac12)+(-\frac16,\frac13,-\frac16)=(0,1,1)$。

NumPy 的 `np.linalg.qr` 用 Householder 反射实现，每个反射会引入一个符号选择；它通常不保证 $R$ 的对角元全为正，因此可能返回 $Q'=-Q$、$R'=-R$ 或部分列变号。只要 $Q'^TQ'=I$、$Q'R'=A$，就是合法的 QR 分解。

</details>

**练习 2**：设 $A$ 的两列为 $\mathbf{a}_1=(1,0,1)^T$、$\mathbf{a}_2=(0,1,1)^T$。求 $A$ 的正交投影矩阵 $P$，验证 $P^2=P$、$P^T=P$，并计算 $\mathbf{b}=(1,0,0)^T$ 在 $C(A)$ 上的投影与残差，验证残差与两列正交。

<details>
<summary>参考答案与解题思路</summary>

先算

$$
A^TA=\begin{bmatrix}\mathbf{a}_1\cdot\mathbf{a}_1&\mathbf{a}_1\cdot\mathbf{a}_2\\\mathbf{a}_2\cdot\mathbf{a}_1&\mathbf{a}_2\cdot\mathbf{a}_2\end{bmatrix}
=\begin{bmatrix}2&1\\1&2\end{bmatrix},\qquad
(A^TA)^{-1}=\frac13\begin{bmatrix}2&-1\\-1&2\end{bmatrix}
$$

于是

$$
P=A(A^TA)^{-1}A^T
=\frac13\begin{bmatrix}1&0\\0&1\\1&1\end{bmatrix}\begin{bmatrix}2&-1\\-1&2\end{bmatrix}\begin{bmatrix}1&0&1\\0&1&1\end{bmatrix}
=\frac13\begin{bmatrix}2&-1&1\\-1&2&1\\1&1&2\end{bmatrix}
$$

直接计算 $P^2$：

$$
P^2=\frac19\begin{bmatrix}2&-1&1\\-1&2&1\\1&1&2\end{bmatrix}^2
=\frac19\begin{bmatrix}6&-3&3\\-3&6&3\\3&3&6\end{bmatrix}
=\frac13\begin{bmatrix}2&-1&1\\-1&2&1\\1&1&2\end{bmatrix}=P
$$

且 $P^T=P$。对 $\mathbf{b}=(1,0,0)^T$：

$$
P\mathbf{b}=\frac13\begin{bmatrix}2\\-1\\1\end{bmatrix},\qquad
\mathbf{r}=\mathbf{b}-P\mathbf{b}=\frac13\begin{bmatrix}1\\1\\-1\end{bmatrix}
$$

验证正交：$\mathbf{a}_1\cdot\mathbf{r}=\frac13(1+0-1)=0$，$\mathbf{a}_2\cdot\mathbf{r}=\frac13(0+1-1)=0$。因此残差落在 $C(A)^\perp=N(A^T)$，而 $P\mathbf{b}$ 在列空间上。也可从平面方程 $z=x+y$ 看出：$C(A)$ 的法向量为 $(-1,-1,1)$，残差 $\frac13(1,1,-1)$ 正是法向量的 $-\frac13$ 倍。

</details>

**练习 3**：对数据 $(0,2)$、$(1,3)$、$(2,5)$、$(3,6)$ 拟合直线 $y=a+bx$：写出设计矩阵与正规方程，求 $a,b$、预测值、残差、SSE 与 $R^2$，并预测 $x=4$ 时的 $y$。

<details>
<summary>参考答案与解题思路</summary>

设计矩阵与响应为

$$
A=\begin{bmatrix}1&0\\1&1\\1&2\\1&3\end{bmatrix},\qquad
\mathbf{y}=\begin{bmatrix}2\\3\\5\\6\end{bmatrix}
$$

计算

$$
A^TA=\begin{bmatrix}4&6\\6&14\end{bmatrix},\qquad
A^T\mathbf{y}=\begin{bmatrix}2+3+5+6\\0+3+10+18\end{bmatrix}=\begin{bmatrix}16\\31\end{bmatrix}
$$

正规方程为 $4a+6b=16$、$6a+14b=31$。第一式乘 $3$ 得 $12a+18b=48$，第二式乘 $2$ 得 $12a+28b=62$，相减得 $10b=14$，即 $b=1.4$；代回 $4a+8.4=16$，得 $a=1.9$。所以 $\hat{y}=1.9+1.4x$。

预测值与残差：

| $x$ | $y$ | $\hat y$ | $r$ |
| :--- | :--- | :--- | :--- |
| $0$ | $2$ | $1.9$ | $0.1$ |
| $1$ | $3$ | $3.3$ | $-0.3$ |
| $2$ | $5$ | $4.7$ | $0.3$ |
| $3$ | $6$ | $6.1$ | $-0.1$ |

SSE $=0.01+0.09+0.09+0.01=0.20$。$\bar y=(2+3+5+6)/4=4$，SST $=(2-4)^2+(3-4)^2+(5-4)^2+(6-4)^2=4+1+1+4=10$，故

$$
R^2=1-\frac{0.20}{10}=0.98
$$

验证残差正交：$\sum r_i=0.1-0.3+0.3-0.1=0$，$\sum x_ir_i=0+(-0.3)+0.6+(-0.3)=0$，与 $A^T\mathbf{r}=\mathbf{0}$ 一致。预测 $x=4$：$\hat y=1.9+1.4\times4=7.5$。

</details>

**练习 4（思考题）**：

1. 证明 $N(A^TA)=N(A)$，并由此说明：$A$ 列满秩时 $A^TA$ 正定。
2. 证明 $\kappa(A^TA)=\kappa(A)^2$（$A$ 列满秩）。
3. 若双精度约有 $16$ 位有效数字，且 $\kappa(A)=10^4$，用正规方程与用 QR 求解最小二乘，分别大致还能保留多少位有效数字？这对实际建模有什么启示？

<details>
<summary>参考答案与解题思路</summary>

**第 1 问**：若 $A\mathbf{x}=\mathbf{0}$，则 $A^TA\mathbf{x}=A^T\mathbf{0}=\mathbf{0}$，故 $N(A)\subseteq N(A^TA)$。反之若 $A^TA\mathbf{x}=\mathbf{0}$，两边左乘 $\mathbf{x}^T$ 得

$$
0=\mathbf{x}^TA^TA\mathbf{x}=(A\mathbf{x})^T(A\mathbf{x})=\|A\mathbf{x}\|_2^2
$$

故 $A\mathbf{x}=\mathbf{0}$，即 $N(A^TA)\subseteq N(A)$。于是 $N(A^TA)=N(A)$。若 $A$ 列满秩，则 $N(A)=\{\mathbf{0}\}$，故 $N(A^TA)=\{\mathbf{0}\}$。又 $A^TA$ 对称且对任意 $\mathbf{x}$ 有 $\mathbf{x}^TA^TA\mathbf{x}=\|A\mathbf{x}\|^2\ge0$，所以 $A^TA$ 半正定；零空间平凡使它正定、可逆。

**第 2 问**：设 $A$ 的奇异值为 $\sigma_1\ge\cdots\ge\sigma_n>0$，则 $A^TA$ 的特征值为 $\sigma_i^2$（第 7 章）。于是

$$
\kappa(A^TA)=\frac{\lambda_{\max}(A^TA)}{\lambda_{\min}(A^TA)}
=\frac{\sigma_1^2}{\sigma_n^2}
=\left(\frac{\sigma_1}{\sigma_n}\right)^2=\kappa(A)^2
$$

这里用到 $\|A\|_2=\sigma_1$、$\|A^{-1}\|_2=1/\sigma_n$。

**第 3 问**：$\kappa(A)=10^4$ 时，$\kappa(A^TA)=10^8$。粗略按“条件数每 $10$ 倍损失约 $1$ 位十进制精度”估算，正规方程损失约 $8$ 位，双精度只剩约 $8$ 位有效数字；QR 只涉及 $\kappa(A)=10^4$，损失约 $4$ 位，可保留约 $12$ 位。启示是：**不要显式形成 $A^TA$ 再求解**；应使用 QR、SVD 或 `lstsq`，并在建模前对特征做中心化、标准化与共线性检查，尽量把条件数控制在可接受范围内。若 $\kappa(A)$ 本身接近 $10^8$ 以上，应怀疑特征共线或量纲差异过大，而不是单纯换求解器。

</details>
