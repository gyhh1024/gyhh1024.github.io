---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 3
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 03 · 四大基本子空间与秩-零化度定理
summary: 系统梳理列空间、零空间、行空间与左零空间，证明秩-零化度定理与正交补关系，给出 Ax=b 可解性判据与通解结构。
---

## 本章目标与前置知识

一个 $m\times n$ 矩阵 $A$ 看似只是一张数字表格，但它同时定义了两个空间之间的映射，并在这两个空间里各自留下四个“影子”：输入空间 $\mathbb{R}^n$ 里的**行空间**与**零空间**，输出空间 $\mathbb{R}^m$ 里的**列空间**与**左零空间**。这四种子空间不是并列的四个概念，而是由“正交”与“维数互补”紧紧咬合在一起的整体。理解了它们，$A\mathbf{x}=\mathbf{b}$ 为什么有解、解为什么不唯一、无解时最小二乘解为什么一定落在行空间、SVD 为什么能同时对角化四个子空间，都会变成同一张地图上的推论。

本章以“秩–零化度定理”为中心：先给出四个子空间的定义与基于 RREF 的求法，再证明 $\operatorname{rank}(A)+\dim N(A)=n$ 与行秩等于列秩，接着用正交直和把四个子空间配成两对，最后推出可解性判据、通解结构与最小二乘的几何图像。所有结论都在一个 $3\times 4$、秩为 $2$ 的具体矩阵上逐项验证。

前置知识：第 1 章的线性组合、张成、线性无关、基与维数；第 2 章的初等行变换、RREF、秩与线性方程组分类。若你还能回想起“两个向量正交当且仅当点积为零”，本章的几何部分就会非常顺畅。

读完本章你应当能够：

- 准确写出 $C(A)$、$N(A)$、$C(A^T)$、$N(A^T)$ 的定义，并借助 RREF 求出每组基与维数。
- 完整证明秩–零化度定理，并说明“行秩 = 列秩”的根源。
- 证明 $N(A)=C(A^T)^\perp$ 与 $N(A^T)=C(A)^\perp$，写出两个正交直和分解。
- 用 $\mathbf{b}\in C(A)$ 与左零空间证书判断 $A\mathbf{x}=\mathbf{b}$ 是否有解、是否唯一。
- 写出通解 $\mathbf{x}=\mathbf{x}_p+\mathbf{x}_n$，并解释解集为何是仿射子空间。
- 从投影视角推导正规方程 $A^TA\hat{\mathbf{x}}=A^T\mathbf{b}$，并用 NumPy 验证四个子空间的全部关系。

## 四个基本子空间：定义与求法

设 $A$ 是 $m\times n$ 实矩阵。四个基本子空间的定义如下：

1. **列空间** $C(A)=\{A\mathbf{x}\mid \mathbf{x}\in\mathbb{R}^n\}\subseteq\mathbb{R}^m$，由 $A$ 的列向量张成，也称值域。
2. **零空间** $N(A)=\{\mathbf{x}\in\mathbb{R}^n\mid A\mathbf{x}=\mathbf{0}\}\subseteq\mathbb{R}^n$，也称核。
3. **行空间** $C(A^T)=\{\mathbf{y}^T A\mid \mathbf{y}\in\mathbb{R}^m\}\subseteq\mathbb{R}^n$，由 $A$ 的行向量张成，也记作 $\operatorname{row}(A)$。
4. **左零空间** $N(A^T)=\{\mathbf{y}\in\mathbb{R}^m\mid A^T\mathbf{y}=\mathbf{0}\}=\{\mathbf{y}\mid \mathbf{y}^T A=\mathbf{0}\}\subseteq\mathbb{R}^m$。

它们的维数由 $m$、$n$ 与秩 $r=\operatorname{rank}(A)$ 完全确定：

$$
\dim C(A)=r,\qquad \dim N(A)=n-r,\qquad \dim C(A^T)=r,\qquad \dim N(A^T)=m-r
$$

这四个等式并不是孤立的。前两个由秩–零化度定理给出；后两个是它作用在 $A^T$ 上的结果（注意 $\operatorname{rank}(A^T)=\operatorname{rank}(A)$）。本章的任务之一，就是把它们逐个证明清楚。

**如何求基？** 把 $A$ 化为行最简形 $R$，设主元列为 $p_1,\dots,p_r$。则：

- $C(A)$ 的一组基是 $A$ 的主元列 $[A_{:,p_1},\dots,A_{:,p_r}]$。注意必须取**原始矩阵**的列，而不是 RREF 的列；行变换会改变列空间本身，但保持列之间的线性关系。
- $C(A^T)$ 的一组基是 $R$ 的 $r$ 个非零行；也可以取 $A$ 中对应的 $r$ 个线性无关的行。
- $N(A)$ 的一组基通过解 $R\mathbf{x}=\mathbf{0}$ 得到：每个自由变量取 $1$、其余自由变量取 $0$，回代求出主元变量。
- $N(A^T)$ 的一组基就是解 $A^T\mathbf{y}=\mathbf{0}$ 或 $R^T\mathbf{y}=\mathbf{0}$ 得到的向量；也可以从“$A$ 的行之间的线性关系”读出。

**贯穿本章的算例**：取

$$
A=\begin{bmatrix}1&2&1&0\\0&1&1&1\\1&3&2&1\end{bmatrix}
$$

它的第三行等于第一行加第二行，因此行向量线性相关。对 $A$ 做行变换：

$$
A\xrightarrow{R_3\leftarrow R_3-R_1}\begin{bmatrix}1&2&1&0\\0&1&1&1\\0&1&1&1\end{bmatrix}
\xrightarrow{R_3\leftarrow R_3-R_2}\begin{bmatrix}1&2&1&0\\0&1&1&1\\0&0&0&0\end{bmatrix}
\xrightarrow{R_1\leftarrow R_1-2R_2}\begin{bmatrix}1&0&-1&-2\\0&1&1&1\\0&0&0&0\end{bmatrix}
$$

所以 $R=\begin{bmatrix}1&0&-1&-2\\0&1&1&1\\0&0&0&0\end{bmatrix}$，主元列是第 $1$、$2$ 列，秩 $r=2$。自由变量为 $x_3,x_4$，于是四个子空间立刻可以写出来：

- **列空间**：$C(A)=\operatorname{span}\{(1,0,1)^T,(2,1,3)^T\}\subseteq\mathbb{R}^3$，维数 $2$。这是一个过原点的平面，方程为 $y_3=y_1+y_2$，因为它由 $\mathbf{y}=(-1,-1,1)^T$ 的法向量刻画。
- **行空间**：$C(A^T)=\operatorname{span}\{(1,2,1,0),(0,1,1,1)\}\subseteq\mathbb{R}^4$，维数 $2$。
- **零空间**：由 RREF 得 $x_1=x_3+2x_4$、$x_2=-x_3-x_4$，所以
  $$
  N(A)=\operatorname{span}\left\{\begin{bmatrix}1\\-1\\1\\0\end{bmatrix},\begin{bmatrix}2\\-1\\0\\1\end{bmatrix}\right\}\subseteq\mathbb{R}^4
  $$
  维数 $2$。
- **左零空间**：解 $A^T\mathbf{y}=\mathbf{0}$。由 $A$ 的行关系 $R_3=R_1+R_2$，立刻得到 $\mathbf{y}=(-1,-1,1)^T$ 满足 $A^T\mathbf{y}=\mathbf{0}$，故
  $$
  N(A^T)=\operatorname{span}\left\{\begin{bmatrix}-1\\-1\\1\end{bmatrix}\right\}\subseteq\mathbb{R}^3
  $$
  维数 $3-2=1$，与 $m-r$ 一致。

注意一个容易混淆的细节：$A$ 的第三列是 $(1,1,2)^T$，它等于第二列减第一列，因此 $A$ 的列线性相关，零空间中出现向量 $(1,-1,1,0)^T$ 对应的关系 $-c_1+c_2+c_3=\mathbf{0}$，或者说 $c_3=c_2-c_1$。第四列 $(0,1,1)^T$ 等于 $c_2-2c_1$，对应零空间向量 $(2,-1,0,1)^T$。**零空间的一个向量，就是列向量之间的一组线性关系**；而左零空间的一个向量，是行向量之间的一组线性关系。这个对偶视角会一直用到第 7 章。

## 秩–零化度定理的证明

**定理（秩–零化度定理）**：对任意 $m\times n$ 矩阵 $A$，有

$$
\operatorname{rank}(A)+\dim N(A)=n
$$

并且行秩等于列秩，即 $\operatorname{rank}(A)=\operatorname{rank}(A^T)$。

**证明**：设 $R$ 是 $A$ 的行最简形，主元列共有 $r$ 个，$E$ 是若干初等矩阵的乘积，使得 $R=EA$。由于 $E$ 可逆，$A\mathbf{x}=\mathbf{0}$ 与 $R\mathbf{x}=\mathbf{0}$ 同解，故 $N(A)=N(R)$。

先求零空间。$R$ 的主元列为 $p_1,\dots,p_r$，其余 $n-r$ 列对应自由变量。对每个自由变量下标 $f$，构造向量 $\mathbf{n}_f$：令第 $f$ 个分量为 $1$，其余自由变量分量为 $0$，再由 $R\mathbf{n}_f=\mathbf{0}$ 解出各主元分量。由 RREF 的结构，主元分量为 $n_{p_i}=-R_{i,f}$，因此

$$
\mathbf{n}_f=\mathbf{e}_f-\sum_{i=1}^{r}R_{i,f}\,\mathbf{e}_{p_i}
$$

这 $n-r$ 个向量在自由坐标位置上的分量恰好构成单位矩阵的各列，所以它们线性无关。另一方面，任意 $\mathbf{x}\in N(R)$ 的全部主元分量都由自由分量唯一决定，因此 $\mathbf{x}=\sum_{f}x_f\mathbf{n}_f$，这组向量张成 $N(R)$。于是 $\dim N(A)=n-r$。

再求秩。$R=EA$ 说明 $A=E^{-1}R$。矩阵 $R$ 的列空间由主元列 $\mathbf{e}_1,\dots,\mathbf{e}_r$ 张成：主元列是 $r$ 个互不相同的标准基向量，线性无关；每个非主元列都可以写成主元列的线性组合（组合系数就是 $R$ 中该列的元素）。可逆矩阵 $E^{-1}$ 把 $R$ 的列空间同构地映成 $A$ 的列空间，所以 $\dim C(A)=\dim C(R)=r$，即列秩为 $r$。

再看行空间。初等行变换把每一行替换为原来各行的线性组合，且这些替换是可逆的，因此行空间在消元过程中保持不变：$C(A^T)=C(R^T)$。$R$ 的非零行有 $r$ 行，它们线性无关（主元列处呈阶梯形），故行空间维数为 $r$。所以行秩也是 $r$，与列秩相等。

综合两步，$\operatorname{rank}(A)+\dim N(A)=r+(n-r)=n$。把定理应用于 $A^T$ 并利用 $\operatorname{rank}(A^T)=\operatorname{rank}(A)$，立即得到 $\dim N(A^T)=m-r$。证毕。

这个证明揭示了一个常被忽略的事实：**秩的两种含义——行空间的维数与列空间的维数——之所以相等，是因为它们都等于 RREF 中主元的个数。** 行变换不改变行空间，却把列空间换成了另一个同构的空间；主元个数同时统计了这两件事。

由定理还能读出几个有用推论。若 $r=n$，则 $N(A)=\{\mathbf{0}\}$，称 $A$ **列满秩**；此时 $A\mathbf{x}=\mathbf{0}$ 只有零解，$A\mathbf{x}=\mathbf{b}$ 若有解则唯一。若 $r=m$，则 $N(A^T)=\{\mathbf{0}\}$，称 $A$ **行满秩**；此时 $C(A)=\mathbb{R}^m$，对任意 $\mathbf{b}$ 都有解。若 $r=\min(m,n)$ 且 $m\ne n$，只能有一侧满秩，不能称“可逆”；可逆只对方阵有定义。

## 四个子空间的正交关系

四个子空间最漂亮的结构，是两对正交补：

$$
N(A)=C(A^T)^\perp,\qquad N(A^T)=C(A)^\perp
$$

**证明第一式**：若 $\mathbf{x}\in N(A)$，则 $A\mathbf{x}=\mathbf{0}$。把 $A$ 按行写成 $\mathbf{a}_1^T,\dots,\mathbf{a}_m^T$，则每个 $\mathbf{a}_i^T\mathbf{x}=0$，即 $\mathbf{x}$ 与 $A$ 的每一行都正交。由于 $C(A^T)$ 就是这些行的全部线性组合，$\mathbf{x}$ 与其中每个向量都正交，故 $\mathbf{x}\in C(A^T)^\perp$。反过来，若 $\mathbf{x}\perp C(A^T)$，则 $\mathbf{x}$ 与每一行都正交，于是 $A\mathbf{x}=\mathbf{0}$，即 $\mathbf{x}\in N(A)$。

**证明第二式**：若 $\mathbf{y}\in N(A^T)$，则 $A^T\mathbf{y}=\mathbf{0}$，即 $\mathbf{y}^T A=\mathbf{0}$。这意味着对任意 $\mathbf{x}$ 都有 $\mathbf{y}^T(A\mathbf{x})=0$，所以 $\mathbf{y}\perp C(A)$；反向同理。这里用到了关键事实：“$\mathbf{y}$ 与每个 $A\mathbf{x}$ 正交”等价于“$\mathbf{y}$ 与 $A$ 的每一列正交”。

正交性加上维数互补，立刻给出两个**正交直和分解**：

$$
\mathbb{R}^n=C(A^T)\oplus N(A),\qquad \mathbb{R}^m=C(A)\oplus N(A^T)
$$

以输入空间为例：$C(A^T)\cap N(A)=\{\mathbf{0}\}$ 是因为若一个向量同时属于两者，它就与自己正交，长度为零；而 $\dim C(A^T)+\dim N(A)=r+(n-r)=n$，两个正交子空间的维数之和等于全空间维数，所以它们的直和就是整个 $\mathbb{R}^n$。同理，输出空间被列空间与左零空间正交地劈成两半。用本章矩阵验证：行空间中的任意向量与零空间中任意向量点积为零；列空间由 $(1,0,1)$、$(2,1,3)$ 张成，左零空间由 $(-1,-1,1)$ 张成，$(1,0,1)\cdot(-1,-1,1)=0$，$(2,1,3)\cdot(-1,-1,1)=0$，吻合。

```svg
<!-- caption: 图 3-1：四个基本子空间的正交直和分解——输入空间被行空间与零空间劈开，输出空间被列空间与左零空间劈开 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="c1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="c1-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="c1-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="c1-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="34" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">四个基本子空间：两对正交直和分解</text>

  <!-- 左：输入空间 -->
  <rect x="25" y="52" width="365" height="258" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="207" y="75" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">输入空间 R^n = C(A^T) ⊕ N(A)</text>
  <line x1="55" y1="230" x2="372" y2="230" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#c1-ink)"/>
  <line x1="205" y1="275" x2="205" y2="104" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#c1-ink)"/>
  <!-- x = x_row + x_null -->
  <line x1="205" y1="230" x2="300" y2="155" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#c1-acc)"/>
  <line x1="300" y1="155" x2="300" y2="230" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="4,3"/>
  <line x1="205" y1="230" x2="205" y2="155" stroke="var(--svg-green)" stroke-width="2.4" marker-end="url(#c1-green)"/>
  <line x1="205" y1="155" x2="300" y2="155" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="4,3"/>
  <polyline points="289,230 289,219 300,219" fill="none" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <circle cx="205" cy="230" r="3.2" fill="var(--svg-ink)"/>
  <text x="195" y="247" font-size="11" fill="var(--svg-ink)" text-anchor="end">0</text>
  <text x="310" y="150" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">x</text>
  <text x="310" y="246" font-size="11" font-weight="bold" fill="var(--svg-green)" text-anchor="start">x_row</text>
  <text x="194" y="150" font-size="11" font-weight="bold" fill="var(--svg-rose)" text-anchor="end">x_null</text>
  <text x="62" y="252" font-size="10" fill="var(--svg-muted)" text-anchor="start">行空间 C(A^T)，dim r = 2</text>
  <text x="216" y="132" font-size="10" fill="var(--svg-muted)" text-anchor="start">零空间 N(A)，dim n−r = 2</text>
  <text x="207" y="290" font-size="11" fill="var(--svg-accent)" text-anchor="middle">x = x_row + x_null，且 x_row ⟂ x_null</text>
  <text x="207" y="305" font-size="10" fill="var(--svg-muted)" text-anchor="middle">2 + 2 = 4 = n</text>

  <!-- 右：输出空间 -->
  <rect x="410" y="52" width="365" height="258" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="592" y="75" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">输出空间 R^m = C(A) ⊕ N(A^T)</text>
  <line x1="440" y1="230" x2="757" y2="230" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#c1-ink)"/>
  <line x1="590" y1="275" x2="590" y2="104" stroke="var(--svg-ink)" stroke-width="1.5" marker-end="url(#c1-ink)"/>
  <!-- b = b_col + b_left -->
  <line x1="590" y1="230" x2="700" y2="160" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#c1-acc)"/>
  <line x1="590" y1="230" x2="700" y2="230" stroke="var(--svg-green)" stroke-width="2.4" marker-end="url(#c1-green)"/>
  <line x1="590" y1="230" x2="590" y2="160" stroke="var(--svg-rose)" stroke-width="2.4" marker-end="url(#c1-rose)"/>
  <line x1="590" y1="160" x2="700" y2="160" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="4,3"/>
  <line x1="700" y1="160" x2="700" y2="230" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="4,3"/>
  <polyline points="688,230 688,218 700,218" fill="none" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <circle cx="590" cy="230" r="3.2" fill="var(--svg-ink)"/>
  <text x="580" y="247" font-size="11" fill="var(--svg-ink)" text-anchor="end">0</text>
  <text x="708" y="155" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">b</text>
  <text x="708" y="248" font-size="11" font-weight="bold" fill="var(--svg-green)" text-anchor="start">b_col</text>
  <text x="580" y="155" font-size="11" font-weight="bold" fill="var(--svg-rose)" text-anchor="end">b_left</text>
  <text x="445" y="252" font-size="10" fill="var(--svg-muted)" text-anchor="start">列空间 C(A)，dim r = 2</text>
  <text x="602" y="132" font-size="10" fill="var(--svg-muted)" text-anchor="start">左零空间 N(A^T)，dim m−r = 1</text>
  <text x="592" y="290" font-size="11" fill="var(--svg-accent)" text-anchor="middle">b = b_col + b_left，且 b_left ⟂ C(A)</text>
  <text x="592" y="305" font-size="10" fill="var(--svg-muted)" text-anchor="middle">2 + 1 = 3 = m</text>

  <!-- 底部说明 -->
  <rect x="25" y="314" width="750" height="32" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="400" y="334" font-size="11" fill="var(--svg-ink)" text-anchor="middle">A 把行空间同构地映到列空间、把零空间压成零向量；A^T 则把列空间同构地映到行空间。</text>
</svg>
```

## $A\mathbf{x}=\mathbf{b}$ 的可解性与唯一性

有了四个子空间，线性方程组的解集结构可以一句话说清：**$A\mathbf{x}=\mathbf{b}$ 有解，当且仅当 $\mathbf{b}\in C(A)$。** 这不是新结论，只是第 1 章“$\mathbf{b}$ 是列向量的线性组合”的另一种写法。但在四个子空间的框架下，我们可以得到更好用的判据。

由 $N(A^T)=C(A)^\perp$，有

$$
\mathbf{b}\in C(A)\iff \mathbf{b}\perp N(A^T)\iff \mathbf{y}^T\mathbf{b}=0\ \text{对所有}\ \mathbf{y}\in N(A^T)
$$

也就是说，只需找出一组左零空间的基，逐一点乘检验即可。这是“对偶证书”：左零空间向量 $\mathbf{y}$ 是行向量的线性关系，它天然与每一列正交；如果 $\mathbf{b}$ 与 $\mathbf{y}$ 的点积不为零，$\mathbf{b}$ 就不可能由列向量组合出来。消元法中的判据 $\operatorname{rank}(A)=\operatorname{rank}([A\mid\mathbf{b}])$ 与这个正交判据是同一件事的两种表述。

用本章的 $A$ 验证：

- 取 $\mathbf{b}=(3,1,4)^T$。它是第一列与第二列之和：$(3,1,4)^T=(1,0,1)^T+(2,1,3)^T$，所以 $\mathbf{b}\in C(A)$，且 $\mathbf{x}_p=(1,1,0,0)^T$ 是一个特解。也可以检验 $\mathbf{y}^T\mathbf{b}=(-1)(3)+(-1)(1)+1(4)=0$。
- 取 $\mathbf{b}=(1,0,0)^T$。左零空间向量 $\mathbf{y}=(-1,-1,1)^T$ 给出 $\mathbf{y}^T\mathbf{b}=-1\ne 0$，所以 $\mathbf{b}\notin C(A)$，方程组无解。又因为 $C(A)$ 是平面 $y_3=y_1+y_2$，而 $(1,0,0)$ 满足 $0\ne 1+0$，同样说明它不在列空间里。

再看唯一性。若 $\mathbf{x}_1,\mathbf{x}_2$ 都是 $A\mathbf{x}=\mathbf{b}$ 的解，则 $A(\mathbf{x}_1-\mathbf{x}_2)=\mathbf{0}$，所以 $\mathbf{x}_1-\mathbf{x}_2\in N(A)$。于是：

- 当 $N(A)=\{\mathbf{0}\}$（即 $r=n$，列满秩）时，解唯一；
- 当 $r<n$ 时，解不唯一；任意两个解之差都在零空间里，因此解集至少在 $n-r$ 个方向上“摊开”。

对本章的 $A$，$r=2<n=4$，零空间维数为 $2$，所以只要 $\mathbf{b}\in C(A)$，解就构成一个二维仿射平面。比如 $\mathbf{b}=(3,1,4)^T$ 的通解为

$$
\mathbf{x}=\begin{bmatrix}1\\1\\0\\0\end{bmatrix}
+c_1\begin{bmatrix}1\\-1\\1\\0\end{bmatrix}
+c_2\begin{bmatrix}2\\-1\\0\\1\end{bmatrix},\qquad c_1,c_2\in\mathbb{R}
$$

取 $c_1=1,c_2=2$，得 $\mathbf{x}=(6,-2,1,2)^T$，验证 $A\mathbf{x}=6\mathbf{c}_1-2\mathbf{c}_2+\mathbf{c}_3+2\mathbf{c}_4=(3,1,4)^T$，确实仍是解。这也说明：**求解不是找“一个答案”，而是找“一个特解加上整个零空间”。**

## 通解结构：特解加零空间

把上面的观察写成定理：

**定理**：设 $A\mathbf{x}=\mathbf{b}$ 相容，$\mathbf{x}_p$ 是任一特解，则全部解为

$$
\mathbf{x}=\mathbf{x}_p+\mathbf{x}_n,\qquad \mathbf{x}_n\in N(A)
$$

**证明**：若 $\mathbf{x}=\mathbf{x}_p+\mathbf{x}_n$ 且 $\mathbf{x}_n\in N(A)$，则 $A\mathbf{x}=A\mathbf{x}_p+A\mathbf{x}_n=\mathbf{b}+\mathbf{0}=\mathbf{b}$，故它是解。反过来，若 $\mathbf{x}$ 是任一解，令 $\mathbf{x}_n=\mathbf{x}-\mathbf{x}_p$，则 $A\mathbf{x}_n=A\mathbf{x}-A\mathbf{x}_p=\mathbf{b}-\mathbf{b}=\mathbf{0}$，故 $\mathbf{x}_n\in N(A)$，即 $\mathbf{x}$ 具有上述形式。证毕。

这个结构还可以从两个方面理解：

1. **参数化视角**：零空间维数 $n-r$ 就是自由变量的个数。给每个自由变量一个参数，主元变量被唯一确定，于是解集由 $n-r$ 个自由参数描述。上例中 $c_1,c_2$ 正是 $x_3,x_4$ 的取值。
2. **几何视角**：解集 $\mathbf{x}_p+N(A)$ 是把零空间整体平移 $\mathbf{x}_p$ 得到的仿射子空间（affine subspace）。它包含原点当且仅当 $\mathbf{b}=\mathbf{0}$；否则它不过原点，因此**不是**子空间。两条不同的解集“平行”，中间相差一个零空间向量。第 6 章的最小二乘会让这一点变得尤为重要：当 $\mathbf{b}\notin C(A)$ 时没有解，但所有使残差最小的 $\hat{\mathbf{x}}$ 仍然构成一个 $\hat{\mathbf{x}}_p+N(A)$ 的仿射集，而**其中范数最小的那个**恰好落在行空间 $C(A^T)$ 中。

另外，通解中“特解 + 零空间”的分解与四个子空间的正交直和分解 $\mathbb{R}^n=C(A^T)\oplus N(A)$ 有直接联系：任何解都可以唯一地写成“行空间分量 + 零空间分量”，零空间分量可以任意加，而真正影响 $A\mathbf{x}$ 的只有行空间分量。这也解释了为什么在欠定系统中，选择“最小范数解”等价于丢弃零空间分量——它全部来自行空间，长度最短。第 7 章的伪逆会把这句直觉变成精确公式。

## 最小二乘与 SVD 引子

当 $\mathbf{b}\notin C(A)$ 时，方程无解。工程上我们退而求其次：找 $\hat{\mathbf{x}}$ 使残差

$$
\|\mathbf{b}-A\mathbf{x}\|_2^2
$$

最小。几何上，$A\mathbf{x}$ 只能取遍列空间 $C(A)$；在列空间中离 $\mathbf{b}$ 最近的点，正是 $\mathbf{b}$ 在 $C(A)$ 上的**正交投影** $\hat{\mathbf{b}}$。借助四子空间分解 $\mathbb{R}^m=C(A)\oplus N(A^T)$，把 $\mathbf{b}$ 唯一地写成

$$
\mathbf{b}=\hat{\mathbf{b}}+\mathbf{r},\qquad \hat{\mathbf{b}}\in C(A),\quad \mathbf{r}\in N(A^T)
$$

则 $\mathbf{r}\perp C(A)$，并且对任意 $\mathbf{x}$，

$$
\|\mathbf{b}-A\mathbf{x}\|_2^2=\|\hat{\mathbf{b}}-A\mathbf{x}\|_2^2+\|\mathbf{r}\|_2^2\ge\|\mathbf{r}\|_2^2
$$

等号成立当且仅当 $A\mathbf{x}=\hat{\mathbf{b}}$。因为 $\hat{\mathbf{b}}\in C(A)$，这样的 $\mathbf{x}$ 一定存在；又因为 $\mathbf{r}\perp C(A)$，条件 $A\mathbf{x}=\hat{\mathbf{b}}$ 等价于

$$
A^T(\mathbf{b}-A\mathbf{x})=\mathbf{0}\iff A^TA\mathbf{x}=A^T\mathbf{b}
$$

这就是**正规方程**。当 $A$ 列满秩时，$A^TA$ 可逆，解唯一，且 $\hat{\mathbf{x}}=(A^TA)^{-1}A^T\mathbf{b}$；当 $A$ 列不满秩时，$A^TA$ 奇异，正规方程有无穷多解，它们相差零空间向量，其中最小范数解 $\hat{\mathbf{x}}=A^+\mathbf{b}$ 落在行空间 $C(A^T)$ 中。第 6 章会完整展开最小二乘与 QR 实现，这里只需记住：**最小二乘的残差一定落在左零空间，最小范数解一定落在行空间。**

用本章矩阵与 $\mathbf{b}=(1,0,0)^T$ 算一遍。因为 $C(A)$ 是平面 $y_3=y_1+y_2$，法向量为 $\mathbf{n}=(-1,-1,1)^T$，投影为

$$
\hat{\mathbf{b}}=\mathbf{b}-\frac{\mathbf{b}\cdot\mathbf{n}}{\mathbf{n}\cdot\mathbf{n}}\mathbf{n}
=(1,0,0)^T-\frac{-1}{3}(-1,-1,1)^T
=\left(\frac23,-\frac13,\frac13\right)^T
$$

残差 $\mathbf{r}=(1/3,1/3,-1/3)^T=-(1/3)(-1,-1,1)^T$，长度为 $\sqrt{3}/3=1/\sqrt3\approx 0.5774$。解正规方程并用最小范数条件可得

$$
\hat{\mathbf{x}}=\left(\frac13,\frac29,-\frac19,-\frac49\right)^T
$$

可以验证 $A\hat{\mathbf{x}}=\hat{\mathbf{b}}$，$A^T\mathbf{r}=\mathbf{0}$，且 $\hat{\mathbf{x}}$ 落在行空间中：$\hat{\mathbf{x}}=\frac13(1,2,1,0)-\frac49(0,1,1,1)$。

最后，SVD 给出了四个子空间的“终极坐标”。若 $A=U\Sigma V^T$，把 $U$、$V$ 的列按奇异值是否为零分成两块：$U=[U_r\ U_{m-r}]$、$V=[V_r\ V_{n-r}]$，则

$$
C(A)=\operatorname{span}(U_r),\quad N(A^T)=\operatorname{span}(U_{m-r}),\quad C(A^T)=\operatorname{span}(V_r),\quad N(A)=\operatorname{span}(V_{n-r})
$$

列空间与左零空间分别是 $U$ 的前 $r$ 列与后 $m-r$ 列，行空间与零空间分别是 $V$ 的前 $r$ 列与后 $n-r$ 列，且两组列都是标准正交基。这样，四个子空间的正交关系、维数关系与 $A$ 的作用，被一个分解同时“对角化”。第 7 章将证明这个结论并给出计算与应用。

```svg
<!-- caption: 图 3-2：最小二乘的几何——b 在列空间上的正交投影 b_hat 是最佳近似，残差 r 落在左零空间并与 C(A) 正交 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="c2-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="c2-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="c2-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="c2-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="34" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">最小二乘：把 b 正交投影到列空间 C(A)</text>

  <!-- 左：投影几何 -->
  <rect x="25" y="54" width="455" height="272" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <polygon points="110,255 390,255 450,170 170,170" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3" stroke-dasharray="5,4"/>
  <line x1="165" y1="232" x2="335" y2="95" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#c2-acc)"/>
  <line x1="165" y1="232" x2="335" y2="198" stroke="var(--svg-green)" stroke-width="2.6" marker-end="url(#c2-green)"/>
  <line x1="335" y1="198" x2="335" y2="98" stroke="var(--svg-rose)" stroke-width="2.2" stroke-dasharray="5,3" marker-end="url(#c2-rose)"/>
  <polyline points="323,198 323,186 335,186" fill="none" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <circle cx="165" cy="232" r="3.2" fill="var(--svg-ink)"/>
  <text x="155" y="249" font-size="11" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="343" y="92" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">b</text>
  <text x="345" y="216" font-size="11" font-weight="bold" fill="var(--svg-green)" text-anchor="start">b_hat = A x_hat</text>
  <text x="345" y="148" font-size="11" font-weight="bold" fill="var(--svg-rose)" text-anchor="start">r = b − b_hat</text>
  <text x="424" y="190" font-size="11" fill="var(--svg-accent)" text-anchor="end">C(A)</text>
  <text x="424" y="206" font-size="10" fill="var(--svg-muted)" text-anchor="end">dim r = 2</text>
  <text x="250" y="286" font-size="11" fill="var(--svg-muted)" text-anchor="middle">r ⟂ C(A)：残差落在左零空间 N(A^T)</text>
  <text x="250" y="306" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">‖b − A x‖ 最小 ⇔ A^T(b − A x) = 0</text>

  <!-- 右：公式卡片 -->
  <rect x="500" y="54" width="275" height="272" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="637" y="78" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">正规方程与子空间归属</text>
  <rect x="515" y="90" width="245" height="46" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="637" y="109" font-size="11" fill="var(--svg-ink)" text-anchor="middle">b = b_hat + r</text>
  <text x="637" y="127" font-size="10" fill="var(--svg-muted)" text-anchor="middle">b_hat ∈ C(A)，r ∈ N(A^T) = C(A)^⊥</text>
  <rect x="515" y="146" width="245" height="46" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="637" y="165" font-size="11" fill="var(--svg-ink)" text-anchor="middle">A^T A x_hat = A^T b</text>
  <text x="637" y="183" font-size="10" fill="var(--svg-muted)" text-anchor="middle">列满秩时 A^T A 可逆，解唯一</text>
  <rect x="515" y="202" width="245" height="46" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="637" y="221" font-size="11" fill="var(--svg-ink)" text-anchor="middle">最小范数解 x_hat ∈ C(A^T)</text>
  <text x="637" y="239" font-size="10" fill="var(--svg-muted)" text-anchor="middle">秩亏时解集为 x_hat + N(A)</text>
  <rect x="515" y="258" width="245" height="54" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <text x="637" y="277" font-size="10" fill="var(--svg-ink)" text-anchor="middle">本例 b = (1, 0, 0)：b_hat = (2/3, −1/3, 1/3)</text>
  <text x="637" y="294" font-size="10" fill="var(--svg-ink)" text-anchor="middle">r = (1/3, 1/3, −1/3)，‖r‖ = 1/√3 ≈ 0.5774</text>
</svg>
```

## 手算例题与 NumPy 验证

下面两段代码分别完成两件事：第一段用 RREF 与零空间求解器一次性算出四个子空间的基、维数与正交关系；第二段验证相容系统的通解结构，并用最小二乘检查“残差在左零空间、最小范数解在行空间”。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def rref(M, tol=1e-10):
    A = np.array(M, dtype=float, copy=True)
    rows, cols = A.shape
    r = 0
    pivots = []
    for c in range(cols):
        pivot = r + int(np.argmax(np.abs(A[r:, c])))
        if abs(A[pivot, c]) < tol:
            continue
        A[[r, pivot]] = A[[pivot, r]]
        A[r] /= A[r, c]
        for i in range(rows):
            if i != r:
                A[i] -= A[i, c] * A[r]
        pivots.append(c)
        r += 1
        if r == rows:
            break
    A[np.abs(A) < tol] = 0.0
    return A, pivots


def nullspace(A, tol=1e-10):
    R, pivots = rref(A, tol)
    n = A.shape[1]
    free = [c for c in range(n) if c not in pivots]
    basis = []
    for f in free:
        v = np.zeros(n)
        v[f] = 1.0
        for row, p in enumerate(pivots):
            v[p] = -R[row, f]
        basis.append(v)
    return np.array(basis).T


A = np.array([[1.0, 2.0, 1.0, 0.0],
              [0.0, 1.0, 1.0, 1.0],
              [1.0, 3.0, 2.0, 1.0]])
R, pivots = rref(A)
rank = len(pivots)
print("A =\n", A)
print("RREF(A) =\n", R)
print("pivots =", pivots, " rank =", rank, " nullity =", A.shape[1] - rank)

col_basis = A[:, pivots]
row_basis = R[:rank]
null_basis = nullspace(A)
left_null = nullspace(A.T)

print("C(A) basis (columns) =\n", col_basis)
print("C(A^T) basis (rows) =\n", row_basis)
print("N(A) basis (columns) =\n", null_basis)
print("N(A^T) basis (columns) =\n", left_null)
print("max |row_basis @ null_basis| =", f"{np.abs(row_basis @ null_basis).max():.2e}")
print("max |left_null.T @ A| =", f"{np.abs(left_null.T @ A).max():.2e}")
print("dims: C(A) =", col_basis.shape[1], ", N(A^T) =", left_null.shape[1],
      ", C(A^T) =", row_basis.shape[0], ", N(A) =", null_basis.shape[1])
```

输出为：

```text
A =
 [[1. 2. 1. 0.]
 [0. 1. 1. 1.]
 [1. 3. 2. 1.]]
RREF(A) =
 [[ 1.  0. -1. -2.]
 [ 0.  1.  1.  1.]
 [ 0.  0.  0.  0.]]
pivots = [0, 1]  rank = 2  nullity = 2
C(A) basis (columns) =
 [[1. 2.]
 [0. 1.]
 [1. 3.]]
C(A^T) basis (rows) =
 [[ 1.  0. -1. -2.]
 [ 0.  1.  1.  1.]]
N(A) basis (columns) =
 [[ 1.  2.]
 [-1. -1.]
 [ 1.  0.]
 [ 0.  1.]]
N(A^T) basis (columns) =
 [[-1.]
 [-1.]
 [ 1.]]
max |row_basis @ null_basis| = 0.00e+00
max |left_null.T @ A| = 0.00e+00
dims: C(A) = 2 , N(A^T) = 1 , C(A^T) = 2 , N(A) = 2
```

输出与手算逐一对应：主元列为第 1、2 列，故列空间基取原矩阵的第 1、2 列；RREF 的两个非零行构成行空间基；零空间的两个基向量正好是 $(1,-1,1,0)^T$ 与 $(2,-1,0,1)^T$；左零空间由 $(-1,-1,1)^T$ 张成。`row_basis @ null_basis` 与 `left_null.T @ A` 均为零，验证了两对正交关系。维数 $2+1=3$、$2+2=4$ 也全部对得上。

第二段代码不依赖上面的辅助函数，直接用 NumPy 验证通解、左零空间证书与最小二乘：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[1.0, 2.0, 1.0, 0.0],
              [0.0, 1.0, 1.0, 1.0],
              [1.0, 3.0, 2.0, 1.0]])

# 1) 相容系统 Ax = b：特解 + 零空间
b = np.array([3.0, 1.0, 4.0])
x_p = np.array([1.0, 1.0, 0.0, 0.0])
N = np.array([[1.0, 2.0],
              [-1.0, -1.0],
              [1.0, 0.0],
              [0.0, 1.0]])
print("A x_p =", A @ x_p, " equals b:", np.allclose(A @ x_p, b))
print("max |A N| =", f"{np.abs(A @ N).max():.2e}")
print("x = x_p + c1 n1 + c2 n2, e.g. c = (1, 2):")
print("  x =", x_p + N @ np.array([1.0, 2.0]))

# 2) 左零空间证书与不相容系统
y = np.array([-1.0, -1.0, 1.0])
b_bad = np.array([1.0, 0.0, 0.0])
print("-" * 46)
print("A^T y =", A.T @ y, " (y in N(A^T))")
print("y^T b_bad =", y @ b_bad, " (nonzero => b_bad not in C(A))")

# 3) 最小二乘：投影到 C(A)，残差沿左零空间方向
x_ls = np.linalg.lstsq(A, b_bad, rcond=None)[0]
b_hat = A @ x_ls
residual = b_bad - b_hat
print("x_ls =", x_ls)
print("b_hat =", b_hat)
print("residual =", residual, " ||r|| =", f"{np.linalg.norm(residual):.4f}")
print("||A^T r|| =", f"{np.linalg.norm(A.T @ residual):.2e}")
alpha = y @ residual / (y @ y)
print("r = alpha * y, alpha =", f"{alpha:.4f}",
      " fit error =", f"{np.linalg.norm(residual - alpha * y):.2e}")

# 4) 最小范数解落在行空间：用 A 的前两行作行空间基
rows = A[:2]
coef, *_ = np.linalg.lstsq(rows.T, x_ls, rcond=None)
print("x_ls = c1*r1 + c2*r2, coeffs =", coef,
      " fit error =", f"{np.linalg.norm(rows.T @ coef - x_ls):.2e}")
```

输出为：

```text
A x_p = [3. 1. 4.]  equals b: True
max |A N| = 0.00e+00
x = x_p + c1 n1 + c2 n2, e.g. c = (1, 2):
  x = [ 6. -2.  1.  2.]
----------------------------------------------
A^T y = [0. 0. 0. 0.]  (y in N(A^T))
y^T b_bad = -1.0  (nonzero => b_bad not in C(A))
x_ls = [ 0.3333  0.2222 -0.1111 -0.4444]
b_hat = [ 0.6667 -0.3333  0.3333]
residual = [ 0.3333  0.3333 -0.3333]  ||r|| = 0.5774
||A^T r|| = 8.60e-16
r = alpha * y, alpha = -0.3333  fit error = 1.84e-16
x_ls = c1*r1 + c2*r2, coeffs = [ 0.3333 -0.4444]  fit error = 2.15e-16
```

仔细读最后四行：最小二乘解 $\hat{\mathbf{x}}=(1/3,2/9,-1/9,-4/9)^T$ 与手算一致；投影 $\hat{\mathbf{b}}=(2/3,-1/3,1/3)^T$ 正是列空间中的点；残差 $\mathbf{r}=(1/3,1/3,-1/3)^T$ 是左零空间向量 $\mathbf{y}=(-1,-1,1)^T$ 的 $-1/3$ 倍，因此与列空间正交；而 $\hat{\mathbf{x}}$ 落在由 $(1,2,1,0)$、$(0,1,1,1)$ 张成的行空间中，组合系数为 $(1/3,-4/9)$。这些数值把“四个子空间 + 正交 + 最小二乘”串成了一条完整的证据链。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 用 RREF 的列当列空间的基 | 行变换改变了列空间本身，只保留列之间的线性关系 | 列空间基必须取**原矩阵**的主元列；行空间基才取 RREF 的非零行 |
| 把零空间写成 $\mathbb{R}^n$ 中的“行空间补集”却把维数算成 $m-r$ | 混淆输入空间 $\mathbb{R}^n$ 与输出空间 $\mathbb{R}^m$ | 记住 $\dim N(A)=n-r$，$\dim N(A^T)=m-r$；用 $r+(n-r)=n$ 自查 |
| 判定 $A\mathbf{x}=\mathbf{b}$ 有解时只看 $\operatorname{rank}(A)$ | 忽略了增广列是否引入新主元 | 比较 $\operatorname{rank}(A)$ 与 $\operatorname{rank}([A\mid\mathbf{b}])$，或用左零空间证书 $\mathbf{y}^T\mathbf{b}=0$ |
| 将“解集”说成子空间 | 当 $\mathbf{b}\ne\mathbf{0}$ 时解集不过原点，是仿射子空间 | 写成 $\mathbf{x}_p+N(A)$；只有 $\mathbf{b}=\mathbf{0}$ 时它才是零空间本身 |
| 最小二乘直接解 $A^TA\mathbf{x}=A^T\mathbf{b}$ 却发现不唯一，以为程序出错 | $A$ 列不满秩时 $A^TA$ 奇异，正规方程本身有无穷多解 | 用最小范数解（`lstsq` 或伪逆），或先做列主元/QR 截断；必要时加正则项 |
| 认为行空间与零空间“互补”就等于“并集是全空间” | 两个子空间维数相加为 $n$ 且交集为零，但并集一般不是子空间 | 正确表述是直和 $\mathbb{R}^n=C(A^T)\oplus N(A)$；每个向量唯一分解为两项之和 |
| 用 `rank` 判断浮点矩阵的“精确”关系 | 数值秩受奇异值间隙与阈值影响 | 检查奇异值谱，使用相对容差；第 7 章会讨论数值秩与条件数 |

## 本章小结

- 四个基本子空间：列空间 $C(A)$、零空间 $N(A)$、行空间 $C(A^T)$、左零空间 $N(A^T)$，维数分别为 $r$、$n-r$、$r$、$m-r$。
- 秩–零化度定理：$\operatorname{rank}(A)+\dim N(A)=n$；行秩等于列秩，二者都等于 RREF 的主元个数。
- 两对正交补：$N(A)=C(A^T)^\perp$、$N(A^T)=C(A)^\perp$，从而 $\mathbb{R}^n=C(A^T)\oplus N(A)$、$\mathbb{R}^m=C(A)\oplus N(A^T)$。
- $A\mathbf{x}=\mathbf{b}$ 有解 $\iff\mathbf{b}\in C(A)\iff\mathbf{b}\perp N(A^T)$；解唯一 $\iff N(A)=\{\mathbf{0}\}$；通解为 $\mathbf{x}_p+N(A)$。
- 无解时，最小二乘解把 $\mathbf{b}$ 投影到 $C(A)$，残差落在左零空间，正规方程为 $A^TA\hat{\mathbf{x}}=A^T\mathbf{b}$；最小范数解落在行空间。
- SVD 用 $U$、$V$ 的正交列同时给出四个子空间的基，是本章结构的“标准坐标”。

下一章我们将转向一个看似与子空间无关、实则深刻刻画“体积与定向”的量——行列式。我们会看到它既是面积/体积的缩放因子，也是可逆性的判据，并与本章的秩、特征值乘积紧密相连。

## 动手练习与思考题

**练习 1**：设

$$
B=\begin{bmatrix}1&2&3&4\\2&4&6&8\\0&1&1&0\end{bmatrix}
$$

求 $C(B)$、$N(B)$、$C(B^T)$、$N(B^T)$ 的基与维数，并验证两对正交关系。提示：先做 RREF。

<details>
<summary>参考答案与解题思路</summary>

第一行与第二行成比例，$R_2\leftarrow R_2-2R_1$ 后第二行为零；交换第 2、3 行，再用新的第 2 行消去第一行的第二列：

$$
B\to\begin{bmatrix}1&2&3&4\\0&0&0&0\\0&1&1&0\end{bmatrix}
\to\begin{bmatrix}1&0&1&4\\0&1&1&0\\0&0&0&0\end{bmatrix}
$$

RREF 的主元列是第 1、2 列，秩 $r=2$。于是：

- $C(B)$ 的基取原矩阵第 1、2 列 $(1,2,0)^T$、$(2,4,1)^T$，维数 $2$。
- $C(B^T)$ 的基取 RREF 的非零行 $(1,0,1,4)$、$(0,1,1,0)$，维数 $2$；也可取原矩阵第 1、3 行 $(1,2,3,4)$、$(0,1,1,0)$。
- $N(B)$：自由变量 $x_3,x_4$，方程为 $x_1+x_3+4x_4=0$、$x_2+x_3=0$。取 $(x_3,x_4)=(1,0)$ 得 $(-1,-1,1,0)^T$；取 $(0,1)$ 得 $(-4,0,0,1)^T$。故
  $$
  N(B)=\operatorname{span}\{(-1,-1,1,0)^T,\ (-4,0,0,1)^T\}
  $$
  维数 $4-2=2$。
- $N(B^T)$：解 $B^T\mathbf{y}=\mathbf{0}$，即 $\mathbf{y}_1\mathbf{r}_1+\mathbf{y}_2\mathbf{r}_2+\mathbf{y}_3\mathbf{r}_3=\mathbf{0}$。由 $\mathbf{r}_2=2\mathbf{r}_1$ 得 $2y_1+y_2=0$；$\mathbf{r}_3$ 与 $\mathbf{r}_1$ 线性无关，故 $y_3=0$。取 $y_1=-2$ 得 $y_2=1$，于是
  $$
  N(B^T)=\operatorname{span}\{(-2,1,0)^T\}
  $$
  维数 $3-2=1$。

验证两对正交关系：行空间基与零空间基的点积为 $(1,0,1,4)\cdot(-1,-1,1,0)=0$、$(1,0,1,4)\cdot(-4,0,0,1)=0$、$(0,1,1,0)\cdot(-1,-1,1,0)=0$、$(0,1,1,0)\cdot(-4,0,0,1)=0$；列空间基与左零空间基的点积为 $(1,2,0)\cdot(-2,1,0)=0$、$(2,4,1)\cdot(-2,1,0)=0$。维数满足 $2+2=4=n$ 与 $2+1=3=m$，全部吻合。

</details>

**练习 2**：对本章矩阵 $A=\begin{bmatrix}1&2&1&0\\0&1&1&1\\1&3&2&1\end{bmatrix}$，取 $\mathbf{b}=(2,3,5)^T$。判断 $A\mathbf{x}=\mathbf{b}$ 是否有解；若有解，求一个特解与通解；若没有，给出左零空间证书。

<details>
<summary>参考答案与解题思路</summary>

先检验 $\mathbf{b}$ 是否在 $C(A)$ 中。$C(A)$ 是平面 $y_3=y_1+y_2$；这里 $y_3=5$，而 $y_1+y_2=2+3=5$，满足，所以有解。也可以用左零空间向量 $\mathbf{y}=(-1,-1,1)^T$ 检验：$\mathbf{y}^T\mathbf{b}=-2-3+5=0$。

求特解：令自由变量 $x_3=x_4=0$，解 $A\mathbf{x}=\mathbf{b}$。由于 $A$ 的前两列构成列空间基，解

$$
x_1\begin{bmatrix}1\\0\\1\end{bmatrix}+x_2\begin{bmatrix}2\\1\\3\end{bmatrix}=\begin{bmatrix}2\\3\\5\end{bmatrix}
$$

由第二分量 $x_2=3$，第一分量 $x_1+6=2\Rightarrow x_1=-4$；第三分量 $-4+9=5$ 满足。所以特解 $\mathbf{x}_p=(-4,3,0,0)^T$。

通解为

$$
\mathbf{x}=\begin{bmatrix}-4\\3\\0\\0\end{bmatrix}
+c_1\begin{bmatrix}1\\-1\\1\\0\end{bmatrix}
+c_2\begin{bmatrix}2\\-1\\0\\1\end{bmatrix},\qquad c_1,c_2\in\mathbb{R}
$$

验证：$A\mathbf{x}_p=(-4)(1,0,1)^T+3(2,1,3)^T=(2,3,5)^T$，且零空间向量被 $A$ 消去，故所有 $c_1,c_2$ 都给出解。

</details>

**练习 3**：设 $A$ 是 $m\times n$ 矩阵。判断下列命题真假，并给出证明或反例：

1. 若 $m<n$，则 $N(A)\ne\{\mathbf{0}\}$；
2. 若 $A$ 列满秩，则 $A\mathbf{x}=\mathbf{b}$ 对任意 $\mathbf{b}$ 都有解；
3. 若 $A$ 行满秩，则 $A\mathbf{x}=\mathbf{b}$ 对任意 $\mathbf{b}$ 都有解；
4. $C(A)$ 与 $N(A^T)$ 的并集等于 $\mathbb{R}^m$。

<details>
<summary>参考答案与解题思路</summary>

1. **真**。由秩–零化度定理，$\dim N(A)=n-\operatorname{rank}(A)$，而 $\operatorname{rank}(A)\le m<n$，故 $\dim N(A)\ge n-m>0$，零空间非平凡。
2. **假**。列满秩只说明 $r=n$，若 $m>n$，则 $C(A)$ 是 $\mathbb{R}^m$ 的真子空间，不在其中的 $\mathbf{b}$ 无解。反例：$A=\begin{bmatrix}1\\0\end{bmatrix}$ 列满秩，但 $A\mathbf{x}=\begin{bmatrix}0\\1\end{bmatrix}$ 无解。
3. **真**。行满秩即 $r=m$，于是 $\dim C(A)=m$，而 $C(A)\subseteq\mathbb{R}^m$，故 $C(A)=\mathbb{R}^m$，任意 $\mathbf{b}$ 都属于列空间，有解。
4. **假**。$C(A)\oplus N(A^T)=\mathbb{R}^m$ 指每个向量可唯一分解为两个子空间中向量之和，并不意味着每个向量本身属于其中之一。例如 $m=2$、$C(A)$ 为 $x$ 轴、$N(A^T)$ 为 $y$ 轴时，向量 $(1,1)$ 不属于任何一个子空间。且当两个子空间都非零时，它们的并集对加法都不封闭，更不可能是全空间。

</details>

**练习 4（思考题）**：设 $A$ 是 $3\times 3$ 矩阵，$\operatorname{rank}(A)=2$，$\mathbf{b}\in\mathbb{R}^3$ 且 $\mathbf{b}\notin C(A)$。说明最小二乘解集的结构：为什么 $\hat{\mathbf{x}}$ 不唯一？最小范数解落在哪个子空间？残差落在哪个子空间？若把 $\mathbf{b}$ 换成它在 $C(A)$ 上的投影，解集会怎样变化？

<details>
<summary>参考答案与解题思路</summary>

$A$ 是 $3\times 3$、秩为 $2$，故 $\dim N(A)=3-2=1$，零空间是一维直线。最小二乘问题只要求 $A\hat{\mathbf{x}}=\hat{\mathbf{b}}$，其中 $\hat{\mathbf{b}}$ 是 $\mathbf{b}$ 在 $C(A)$ 上的投影；而 $A\mathbf{x}=\hat{\mathbf{b}}$ 相容，其解集为 $\hat{\mathbf{x}}_p+N(A)$，是一维仿射直线。因此不同的 $\hat{\mathbf{x}}$ 都给出同一个投影 $\hat{\mathbf{b}}$，残差也相同，所以最小二乘解不唯一；多出来的自由度正是零空间方向，它不影响 $A\hat{\mathbf{x}}$。

在所有解中，范数最小者满足与零空间正交，即落在 $N(A)^\perp=C(A^T)$（行空间）中。因为解集 $=\hat{\mathbf{x}}_p+N(A)$，把 $\hat{\mathbf{x}}_p$ 正交分解为行空间分量与零空间分量，去掉零空间分量后长度严格减小（若零空间分量非零），所以最小范数解就是那个行空间分量，也就是伪逆解 $A^+\mathbf{b}$。

残差 $\mathbf{r}=\mathbf{b}-\hat{\mathbf{b}}$ 落在 $C(A)^\perp=N(A^T)$，即左零空间，维数 $3-2=1$，是一维直线。若把 $\mathbf{b}$ 换成 $\hat{\mathbf{b}}\in C(A)$，则方程本身相容，残差为零，最小二乘退化为普通求解；解集仍是 $\hat{\mathbf{x}}_p+N(A)$ 这条一维仿射直线，最小范数解仍在行空间中。

</details>
