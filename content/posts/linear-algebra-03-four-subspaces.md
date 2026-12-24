---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 3
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 03 · 四大基本子空间与秩-零化度定理
summary: 用四张子空间地图读懂 Ax=b：用 NumPy 求列空间、零空间、行空间与左零空间，验证秩–零化度与正交补，推导最小二乘，附面试题、排错命令和直线拟合实战。
---

## 本章目标与前置知识

一个 m×n 矩阵 A 不只是数字表格。它把输入空间 Rⁿ 映到输出空间 Rᵐ，同时在这两个空间里留下四个“影子”：输入侧的**行空间**与**零空间**，输出侧的**列空间**与**左零空间**。这四个子空间不是四个孤立概念，而是由“正交”和“维数互补”紧紧咬合的整体。理解它们，`A x = b` 为什么有解、为什么解不唯一、无解时最小二乘解为什么落在行空间、SVD 为什么能同时给出四个子空间的基，都会变成同一张地图上的推论。

本章先给定义和 RREF/SVD 求法，再证明秩–零化度定理与两对正交补，接着落到可解性判据、通解结构、最小二乘和 SVD 预告。原章的证明、手算和两段 NumPy 验证都保留；证明折叠起来，主流程只留“怎么算、怎么判断、代码怎么查”。

前置知识：第 1 章的线性组合、张成、线性无关、基与维数；第 2 章的初等行变换、RREF、秩与方程组分类。读完本章你应当能够：

1. **能写出并求出**四个基本子空间的基与维数：列空间取原矩阵主元列、行空间取 RREF 非零行、零空间解 `A x = 0`、左零空间解 `A^T y = 0`。
2. **能验证**秩–零化度定理与两对正交补，解释维数 `r`、`n-r`、`r`、`m-r` 各自从哪来，避免把 `n-r` 和 `m-r` 搞反。
3. **能判断** `A x = b` 是否有解：比较两个秩、看 `b` 是否在列空间，或用左零空间向量做点积证书；能判断解是否唯一。
4. **能写出**通解 `x_p + x_n`，用 NumPy 验证解集是仿射集、不是子空间，并解释 `n - r` 个自由参数的来源。
5. **能推导并验证**最小二乘的正规方程，解释“残差落在左零空间、最小范数解落在行空间”，并知道 `lstsq`/SVD 为什么比直接解 `A^T A` 稳。
6. **面试能答**四子空间与维数、`A x = b` 的三种情况、`A^T A` 何时可逆、最小二乘的几何意义、SVD 与四子空间的关系。

---

## 程序员视角：这章用在哪

不做算法工程师，这一章也躲不开。做数据拟合和工程标定时，这张地图天天出现：传感器标定、A/B 实验的响应建模、推荐里的隐因子、曲线拟合，都是“给定一堆观测 `(X, y)`，找参数 `w` 让 `X w` 尽量接近 `y`”。如果 `y` 不在 `X` 的列空间里，方程无解；最小二乘做的事，是把 `y` 投影到列空间，残差就是“模型解释不了的部分”。残差向量落在左零空间，意味着它和每个特征列都正交——这就是“误差与特征不相关”的数学版本。零空间则是“不影响预测的参数方向”：两个特征完全重复时，系数可以一个加、一个减，预测不变，系数本身不可辨识。很多“模型系数每次跑出来不一样”的 bug，根源不是随机种子，而是零空间非平凡。

搜索、推荐、降维里，四子空间是“信息在哪里”的语言。用户–物品评分矩阵、文本–词频矩阵、图像–像素矩阵都可以做 SVD：前 r 个左奇异向量张成列空间，前 r 个右奇异向量张成行空间，剩下的分别张成左零空间和零空间。PCA 找的是数据协方差的主要方向（第 8 章），低秩近似用前 r 个成分重建矩阵，推荐系统用低秩分解补全缺失评分，LoRA 一类参数高效微调也依赖“低秩更新”的思想。即使不做算法工程师，做数据清洗时也会用“矩阵秩”“共线性”“条件数”判断特征是否冗余；做后端检索时，`lstsq`、`pinv`、`A^T A` 的数值行为会直接影响线上结果。

面试里，这一章是区分“会调包”和“理解为什么”的分水岭。常见问题包括：四个子空间分别在哪、维数是多少？`A x = b` 有解怎么判？为什么最小二乘解在行空间、残差在左零空间？`A^T A` 什么时候可逆？秩亏时 `lstsq` 给的是哪个解？为什么用 QR/SVD 而不是直接解正规方程？这些问题答得清楚，调参和排错才有方向。

哪些可以第一遍跳过？秩–零化度定理的完整证明、正交补的严格证明、SVD 分解的存在性证明都可以折起来；但四子空间的维数、RREF 求基、左零证书、正规方程、`rank` 与 `lstsq` 的实测必须练熟。

- **真实场景**：最小二乘拟合、传感器标定、特征共线性排查、推荐/搜索中的低秩分解、PCA 预告、约束系统的可解性判断。
- **常见技术栈**：NumPy（`lstsq`、`svd`、`pinv`、`matrix_rank`）、SciPy（`linalg.lstsq`、`null_space`、`orth`）、scikit-learn、PyTorch（`linalg.lstsq`、`svd`）、FAISS/向量库；数学库背后的 LAPACK `gelsd`/`gesvd`。
- **面试关联**：四子空间维数、秩–零化度、`A x = b` 可解性、最小二乘的投影解释、`A^T A` 可逆条件、SVD 与四子空间、最小范数解。
- **可以晚点看**：秩–零化度与正交补的完整证明、SVD 的构造性证明、最小二乘误差的统计分布；先抓住“几何 + 秩 + 代码自检”。
- **最快的自检**：`A.T @ residual` 是否接近 0；`A @ x` 是否等于投影；四个维数是否满足 `r + (n-r) = n`、`r + (m-r) = m`；`lstsq` 解是否落在行空间（`x` 与零空间基点积为 0）。

---

## 四个基本子空间：定义与求法

设 A 是 m×n 实矩阵。四个基本子空间如下（用代码里常用的记号）：

| 名称 | 记号 | 一句话定义 | 所在空间 | 维数 |
| :--- | :--- | :--- | :--- | :--- |
| 列空间 | `C(A)` | A 的所有列向量的线性组合，也就是 `A x` 的取值集合 | Rᵐ | r |
| 零空间 | `N(A)` | 所有满足 `A x = 0` 的 x | Rⁿ | n−r |
| 行空间 | `C(A^T)` | A 的所有行向量的线性组合（等价于 `A^T y` 的取值集合） | Rⁿ | r |
| 左零空间 | `N(A^T)` | 所有满足 `A^T y = 0` 的 y（等价于 `y^T A = 0`） | Rᵐ | m−r |

其中 `r = rank(A)`。四个维数不是四个独立事实：列空间与行空间维数都等于 r，零空间与左零空间由“秩–零化度定理”补足。注意所在空间和维数别搞混：零空间在 Rⁿ 里、维数 `n-r`；左零空间在 Rᵐ 里、维数 `m-r`。这是本章最高频的混淆点。

**怎么求基？** 把 A 化为行最简形 R，设主元列为 `p1, ..., pr`：

- `C(A)` 的基：取**原矩阵 A** 的第 `p1, ..., pr` 列。不能取 RREF 的列——行变换会改变列空间本身，只保留列之间的线性关系。
- `C(A^T)` 的基：取 RREF 的 r 个非零行；也可以取原矩阵中对应的 r 个线性无关行。
- `N(A)` 的基：解 `R x = 0`。每个自由变量取 1、其余自由变量取 0，回代求出主元变量。
- `N(A^T)` 的基：解 `A^T y = 0`（或 `R^T y = 0`）；也可以从“A 的行之间的线性关系”直接读出。

**贯穿本章的算例**：

```
A = [[1, 2, 1, 0],
     [0, 1, 1, 1],
     [1, 3, 2, 1]]
```

第三行等于第一行加第二行，所以行向量线性相关。行化简得 `R = [[1,0,-1,-2],[0,1,1,1],[0,0,0,0]]`，主元列为第 1、2 列，秩 r = 2。自由变量是 `x3, x4`，于是：

- 列空间：`C(A) = span{(1,0,1), (2,1,3)}`，维数 2，是 R³ 中过原点的平面 `y3 = y1 + y2`；
- 行空间：`C(A^T) = span{(1,2,1,0), (0,1,1,1)}`，维数 2；
- 零空间：由 `R x = 0` 得 `x1 = x3 + 2x4`、`x2 = -x3 - x4`，基为

$$
N(A)=\operatorname{span}\left\{
\begin{bmatrix}1\\-1\\1\\0\end{bmatrix},
\begin{bmatrix}2\\-1\\0\\1\end{bmatrix}
\right\}
$$

- 左零空间：由行关系 `r3 = r1 + r2` 得 `y = (-1,-1,1)`，故

$$
N(A^T)=\operatorname{span}\left\{\begin{bmatrix}-1\\-1\\1\end{bmatrix}\right\}
$$

维数 `3-2=1`，与 `m-r` 一致。

这里有一个贯穿全书的对偶视角：**零空间的一个向量，就是列向量之间的一组线性关系；左零空间的一个向量，就是行向量之间的一组线性关系。** 例：`n1=(1,-1,1,0)` 对应 `c1 - c2 + c3 = 0`，即 `c3 = c2 - c1`；`n2=(2,-1,0,1)` 对应 `c4 = c2 - 2c1`；左零向量 `(-1,-1,1)` 对应 `r3 = r1 + r2`。第 7 章 SVD 会把这个对偶推到极致。

<details>
<summary>数学推导（可选看）：RREF 求四子空间基、零空间参数化与对偶关系</summary>

**RREF 过程。**

$$
A=\begin{bmatrix}1&2&1&0\\0&1&1&1\\1&3&2&1\end{bmatrix}
\xrightarrow{R_3\leftarrow R_3-R_1}
\begin{bmatrix}1&2&1&0\\0&1&1&1\\0&1&1&1\end{bmatrix}
\xrightarrow{R_3\leftarrow R_3-R_2}
\begin{bmatrix}1&2&1&0\\0&1&1&1\\0&0&0&0\end{bmatrix}
\xrightarrow{R_1\leftarrow R_1-2R_2}
\begin{bmatrix}1&0&-1&-2\\0&1&1&1\\0&0&0&0\end{bmatrix}
$$

主元列是第 1、2 列，秩 $r=2$。

**列空间。** 行变换对应左乘可逆矩阵 $E$，故 $R=EA$。$E$ 可逆，把 $\mathbb{R}^m$ 中的列空间同构地映过去：$C(R)=E\,C(A)$，因此 $\dim C(R)=\dim C(A)$。$R$ 的列空间由主元列 $\mathbf{e}_1,\mathbf{e}_2$ 张成，任一非主元列可由它们组合得到。要取 $A$ 的基，应取 $A$ 的第 1、2 列，因为 $A_{:,p_i}=E^{-1}\mathbf{e}_i$ 是 $A$ 的列空间中线性无关的 r 个向量。行变换改变了列空间本身（$C(R)\ne C(A)$），所以不能直接拿 RREF 的列当基。

**行空间。** 初等行变换把每一行替换为原行的线性组合，且可逆，因此行空间不变：$C(A^T)=C(R^T)$。$R$ 有 r 个非零行，它们在主元列处呈阶梯形、线性无关，所以行空间维数为 r，且这 r 个非零行就是一组基。由此行秩等于列秩，都等于 r；这就是 $\operatorname{rank}(A)=\operatorname{rank}(A^T)$ 的证明。

**零空间。** 由于 $E$ 可逆，$A\mathbf{x}=\mathbf{0}\iff R\mathbf{x}=\mathbf{0}$，故 $N(A)=N(R)$。设主元列为 $p_1,\dots,p_r$，自由变量为 $f_1,\dots,f_{n-r}$。对每个自由变量 $f_j$，令第 $f_j$ 个分量为 $1$、其余自由分量为 $0$，由 $R\mathbf{n}_j=\mathbf{0}$ 解出主元分量：

$$
n_{p_i}=-R_{i,f_j}
$$

一般地，对任意自由变量取值 $(x_{f_1},\dots,x_{f_{n-r}})$，主元分量由 $x_{p_i}=-\sum_j R_{i,f_j}x_{f_j}$ 唯一确定。因此每个零空间向量是这 $n-r$ 个基向量的线性组合，且它们线性无关（在自由坐标处构成单位阵），故 $\dim N(A)=n-r$。

**左零空间。** $A^T\mathbf{y}=\mathbf{0}\iff \mathbf{y}^T A=\mathbf{0}$，即 $\mathbf{y}$ 与 $A$ 的每一列正交。它由 $A$ 的行之间的线性关系决定：若 $\sum_i y_i\mathbf{r}_i=\mathbf{0}$，则 $\mathbf{y}\in N(A^T)$。对算例，$r_3=r_1+r_2$ 给出 $\mathbf{y}=(-1,-1,1)^T$；$\dim N(A^T)=m-r=3-2=1$，所以它张成整个左零空间。

**对偶关系。** 零空间向量 $\mathbf{n}$ 满足 $\sum_j n_j\mathbf{c}_j=\mathbf{0}$，即列向量的线性关系；左零空间向量 $\mathbf{y}$ 满足 $\sum_i y_i\mathbf{r}_i=\mathbf{0}$，即行向量的线性关系。第 7 章会看到，SVD 的右奇异向量与左奇异向量正好把这两类关系标准化为正交基。

</details>

---

## 秩–零化度定理的证明

**定理（秩–零化度定理）**：对任意 m×n 矩阵 A，有

$$
\operatorname{rank}(A)+\dim N(A)=n
$$

并且行秩等于列秩，即 `rank(A) = rank(A^T)`。

一句话理解：RREF 有 r 个主元、n−r 个自由变量；主元个数是秩，自由变量个数是零空间维数，两者加起来正好是列数 n。行空间的维数也是 r，因为 RREF 有 r 个非零行。这里“行变换不改变行空间、但把列空间换成同构空间”的细节，以及“主元个数同时统计行和列”的严格证明，都在折叠块里。

```python
import numpy as np

A = np.array([[1.0, 2.0, 1.0, 0.0],
              [0.0, 1.0, 1.0, 1.0],
              [1.0, 3.0, 2.0, 1.0]])
r = np.linalg.matrix_rank(A)
m, n = A.shape
print("r =", r)
print("dim C(A) =", r, " dim N(A) =", n - r,
      " dim C(A^T) =", r, " dim N(A^T) =", m - r)
# 预期: r = 2; 2 2 2 1
```

由定理可直接读出两种“满秩”：

- 若 `r = n`，零空间只有零向量，称**列满秩**；此时 `A x = b` 若有解则唯一，但 `m > n` 时不一定对每个 b 都有解。
- 若 `r = m`，左零空间只有零向量，称**行满秩**；此时列空间是整个 Rᵐ，对任意 b 都有解，但 `n > m` 时解不唯一。

若 `m ≠ n`，最多只有一侧满秩，不能叫“可逆”；可逆只对方阵有定义。秩亏（`r < min(m, n)`）在工程上意味着：列之间有冗余、行之间有冗余，或者系统的有效维度低于表面维度。特征工程里“加了 10 个特征但秩没涨”就是典型信号。

<details>
<summary>数学推导（可选看）：秩–零化度定理与行秩等于列秩的完整证明</summary>

**设定。** 设 $R$ 是 $A$ 的行最简形，主元列共有 $r$ 个，$E$ 是若干初等矩阵的乘积，使得 $R=EA$。由于 $E$ 可逆，$A\mathbf{x}=\mathbf{0}$ 与 $R\mathbf{x}=\mathbf{0}$ 同解，故 $N(A)=N(R)$。

**求零空间维数。** $R$ 的主元列为 $p_1,\dots,p_r$，其余 $n-r$ 列对应自由变量。对每个自由变量下标 $f$，构造向量 $\mathbf{n}_f$：令第 $f$ 个分量为 $1$，其余自由变量分量为 $0$，再由 $R\mathbf{n}_f=\mathbf{0}$ 解出各主元分量。由 RREF 的结构，主元分量为 $n_{p_i}=-R_{i,f}$，因此

$$
\mathbf{n}_f=\mathbf{e}_f-\sum_{i=1}^{r}R_{i,f}\,\mathbf{e}_{p_i}
$$

这 $n-r$ 个向量在自由坐标位置上的分量恰好构成单位矩阵的各列，所以它们线性无关。另一方面，任意 $\mathbf{x}\in N(R)$ 的全部主元分量都由自由分量唯一决定，因此 $\mathbf{x}=\sum_{f}x_f\mathbf{n}_f$，这组向量张成 $N(R)$。于是 $\dim N(A)=n-r$。

**求列秩。** $R=EA$ 说明 $A=E^{-1}R$。矩阵 $R$ 的列空间由主元列 $\mathbf{e}_1,\dots,\mathbf{e}_r$ 张成：这些主元列是 $r$ 个互不相同的标准基向量，线性无关；每个非主元列都可以写成主元列的线性组合（组合系数就是 $R$ 中该列的元素）。可逆矩阵 $E^{-1}$ 把 $R$ 的列空间同构地映成 $A$ 的列空间，所以 $\dim C(A)=\dim C(R)=r$，即列秩为 $r$。

**求行秩。** 初等行变换把每一行替换为原来各行的线性组合，且这些替换是可逆的（可由逆操作还原），因此行空间在消元过程中保持不变：$C(A^T)=C(R^T)$。$R$ 的非零行有 $r$ 行，它们线性无关（主元列处呈阶梯形；若存在线性关系，取主元位置即可逐项推出系数为零），故行空间维数为 $r$。所以行秩也是 $r$，与列秩相等。

**合并。** $\operatorname{rank}(A)+\dim N(A)=r+(n-r)=n$。把定理应用于 $A^T$ 并利用 $\operatorname{rank}(A^T)=\operatorname{rank}(A)$，立即得到 $\dim N(A^T)=m-r$。证毕。

这个证明揭示了一个常被忽略的事实：**秩的两种含义——行空间的维数与列空间的维数——之所以相等，是因为它们都等于 RREF 中主元的个数。** 行变换不改变行空间，却把列空间换成了另一个同构的空间；主元个数同时统计了这两件事。

**由定理得到的推论。** 若 $r=n$，则 $N(A)=\{\mathbf{0}\}$，$A\mathbf{x}=\mathbf{0}$ 只有零解，称 $A$ 列满秩；此时 $A\mathbf{x}=\mathbf{b}$ 若有解则唯一。若 $r=m$，则 $N(A^T)=\{\mathbf{0}\}$，$C(A)=\mathbb{R}^m$，对任意 $\mathbf{b}$ 都有解，称 $A$ 行满秩。若 $r=\min(m,n)$ 且 $m\ne n$，只能有一侧满秩，不能称“可逆”；可逆只对方阵有定义。

</details>

---

## 四个子空间的正交关系

四个子空间最漂亮的结构，是两对正交补：

$$
N(A)=C(A^T)^\perp,\qquad N(A^T)=C(A)^\perp
$$

换成直和写法：输入空间被行空间与零空间正交地劈开，输出空间被列空间与左零空间正交地劈开：

$$
\mathbb{R}^n=C(A^T)\oplus N(A),\qquad
\mathbb{R}^m=C(A)\oplus N(A^T)
$$

直觉上：`A x` 的每个分量是“A 的一行与 x 的点积”。如果 `x` 与 A 的每一行都正交，那么 `A x = 0`，即 x 在零空间；反之亦然。列空间与左零空间的关系同理，只是作用在 Aᵀ 上。两个子空间既正交、维数又互补，于是每个向量都能唯一分解成“行空间分量 + 零空间分量”。

用本章矩阵验证：行空间向量 `(1,2,1,0)` 与 `(0,1,1,1)` 和零空间基 `(1,-1,1,0)`、`(2,-1,0,1)` 逐一点积，都是 0；列空间基 `(1,0,1)`、`(2,1,3)` 与左零向量 `(-1,-1,1)` 的点积分别是 `-1+0+1=0` 和 `-2-1+3=0`。这些验证在后面的 NumPy 代码里会直接打印出 `max |row_basis @ null_basis| = 0`。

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

一个常被忽略的作用：A 把行空间**同构地**映到列空间，把零空间压成零向量。因为 Rⁿ = 行空间 ⊕ 零空间，A 在零空间上为零、在行空间上不丢维度（行空间与零空间正交，若行空间向量被映成零，它就在零空间里，只能为零）。这解释了为什么“最小范数解落在行空间”：任何解都可以去掉零空间分量而不改变 A x，去掉后范数最小。

<details>
<summary>数学推导（可选看）：两对正交补的证明与正交直和分解</summary>

**证明 $N(A)=C(A^T)^\perp$。** 若 $\mathbf{x}\in N(A)$，则 $A\mathbf{x}=\mathbf{0}$。把 $A$ 按行写成 $\mathbf{a}_1^T,\dots,\mathbf{a}_m^T$，则每个 $\mathbf{a}_i^T\mathbf{x}=0$，即 $\mathbf{x}$ 与 $A$ 的每一行都正交。由于 $C(A^T)$ 就是这些行的全部线性组合，$\mathbf{x}$ 与其中每个向量都正交，故 $\mathbf{x}\in C(A^T)^\perp$。反过来，若 $\mathbf{x}\perp C(A^T)$，则 $\mathbf{x}$ 与每一行都正交，于是 $A\mathbf{x}=\mathbf{0}$，即 $\mathbf{x}\in N(A)$。

**证明 $N(A^T)=C(A)^\perp$。** 若 $\mathbf{y}\in N(A^T)$，则 $A^T\mathbf{y}=\mathbf{0}$，即 $\mathbf{y}^T A=\mathbf{0}$。这意味着对任意 $\mathbf{x}$ 都有 $\mathbf{y}^T(A\mathbf{x})=0$，所以 $\mathbf{y}\perp C(A)$；反向同理。这里用到了关键事实：“$\mathbf{y}$ 与每个 $A\mathbf{x}$ 正交”等价于“$\mathbf{y}$ 与 $A$ 的每一列正交”。

**正交直和。** 以输入空间为例：$C(A^T)\cap N(A)=\{\mathbf{0}\}$，因为若一个向量同时属于两者，它就与自己正交，长度为零；而

$$
\dim C(A^T)+\dim N(A)=r+(n-r)=n
$$

两个正交子空间的维数之和等于全空间维数，所以它们的直和就是整个 $\mathbb{R}^n$：任意向量唯一写成 $\mathbf{x}=\mathbf{x}_{\text{row}}+\mathbf{x}_{\text{null}}$，两项分别落在行空间与零空间且互相正交。输出空间同理：

$$
\mathbb{R}^m=C(A)\oplus N(A^T)
$$

**验证。** 对本章矩阵：行空间基与零空间基的点积全为零；列空间基与左零空间基的点积为

$$
(1,0,1)\cdot(-1,-1,1)=0,\qquad (2,1,3)\cdot(-1,-1,1)=0
$$

且维数满足 $2+2=4$、$2+1=3$。在代码里，`row_basis @ null_basis` 和 `left_null.T @ A` 都应为零矩阵。

**A 在两组分解上的作用。** 对 $\mathbf{x}=\mathbf{x}_{\text{row}}+\mathbf{x}_{\text{null}}$，$A\mathbf{x}=A\mathbf{x}_{\text{row}}+A\mathbf{x}_{\text{null}}=A\mathbf{x}_{\text{row}}$。若 $A\mathbf{x}_{\text{row}}=\mathbf{0}$，则 $\mathbf{x}_{\text{row}}\in N(A)$，又 $\mathbf{x}_{\text{row}}\in C(A^T)$，两者交集为零，故 $\mathbf{x}_{\text{row}}=\mathbf{0}$。因此 $A$ 在行空间上单射；其像为 $C(A)$，维数同为 $r$，故为同构。

</details>

---

## $A\mathbf{x}=\mathbf{b}$ 的可解性与唯一性

有了四个子空间，方程组的解集结构可以一句话说清：**`A x = b` 有解，当且仅当 `b` 在列空间 `C(A)` 里。** 这不是新结论，只是第 1 章“b 是列向量的线性组合”的另一种写法。但在四个子空间的框架下，我们得到更好用的判据。

由 `N(A^T) = C(A)^⊥`，有

$$
\mathbf{b}\in C(A)
\iff \mathbf{b}\perp N(A^T)
\iff \mathbf{y}^T\mathbf{b}=0\ \text{for all}\ \mathbf{y}\in N(A^T)
$$

也就是说，找出一组左零空间的基，逐一点乘检验即可。这是**对偶证书**：左零向量 y 是行向量的线性关系，它天然与每一列正交；如果 `y^T b ≠ 0`，b 就不可能由列向量组合出来。消元法里的判据 `rank(A) = rank([A|b])` 和这个正交判据是同一件事的两种表述。

用本章矩阵验证：

- 取 `b = (3,1,4)`。它是第一列与第二列之和：`(3,1,4) = (1,0,1) + (2,1,3)`，所以 b 在列空间，`x_p = (1,1,0,0)` 是一个特解；证书 `y^T b = -3-1+4 = 0`。
- 取 `b = (1,0,0)`。`y = (-1,-1,1)` 给出 `y^T b = -1 ≠ 0`，所以 b 不在列空间，方程组无解。几何上，列空间是平面 `y3 = y1 + y2`，而 `(1,0,0)` 不满足 `0 = 1+0`。

再看唯一性。若 `x1`、`x2` 都是解，则 `A(x1-x2)=0`，所以 `x1-x2` 在零空间。于是：

- 零空间只有零向量（`r = n`，列满秩）时，解唯一；
- `r < n` 时解不唯一；任意两个解之差都在零空间，解集至少在 `n-r` 个方向上“摊开”。

对本章 A，`r=2 < n=4`，零空间维数为 2，所以只要 b 在列空间，解就构成一个二维仿射平面。比如 `b=(3,1,4)` 的通解是 `x_p + c1 n1 + c2 n2`，下一节展开。

<details>
<summary>数学推导（可选看）：左零证书的等价性、唯一性证明与秩判据</summary>

**证书等价性。** 由正交直和 $\mathbb{R}^m=C(A)\oplus N(A^T)$ 及 $N(A^T)=C(A)^\perp$，对任意 $\mathbf{b}$ 有正交分解

$$
\mathbf{b}=\mathbf{b}_{C}+\mathbf{b}_{N},\qquad
\mathbf{b}_{C}\in C(A),\ \mathbf{b}_{N}\in N(A^T)
$$

$\mathbf{b}\in C(A)\iff \mathbf{b}_{N}=\mathbf{0}\iff \mathbf{b}\perp N(A^T)$。而 $\mathbf{b}\perp N(A^T)$ 等价于对任意一组左零空间的基 $\mathbf{y}_1,\dots,\mathbf{y}_{m-r}$ 都有 $\mathbf{y}_i^T\mathbf{b}=0$。因此逐一点积检验即可判断可解性；也等价于 $\operatorname{rank}([A\mid\mathbf{b}])=\operatorname{rank}(A)$，因为把 $\mathbf{b}$ 并入增广矩阵后，新增的一列是已有列向量的线性组合，不会增加秩。

**唯一性。** 若 $\mathbf{x}_1,\mathbf{x}_2$ 都是 $A\mathbf{x}=\mathbf{b}$ 的解，则 $A(\mathbf{x}_1-\mathbf{x}_2)=\mathbf{b}-\mathbf{b}=\mathbf{0}$，故 $\mathbf{x}_1-\mathbf{x}_2\in N(A)$。反之，若 $\mathbf{x}_1$ 是解且 $\mathbf{x}_n\in N(A)$，则 $A(\mathbf{x}_1+\mathbf{x}_n)=\mathbf{b}$，也是解。因此解集恰为 $\mathbf{x}_1+N(A)$。它只有一个点当且仅当 $N(A)=\{\mathbf{0}\}$，即 $r=n$；否则它有 $n-r$ 个自由度。

**秩判据。** 增广矩阵 $[A\mid\mathbf{b}]$ 的列空间是 $C(A)$ 加一个可能的 $\mathbf{b}$ 方向。若 $\mathbf{b}\in C(A)$，增广后列空间不变，秩仍为 $r$；若 $\mathbf{b}\notin C(A)$，增广后列空间维数加一，秩变为 $r+1$。这就是 $\operatorname{rank}(A)<\operatorname{rank}([A\mid\mathbf{b}])$ 判无解的原因。

**无解几何。** 当 $\mathbf{b}\notin C(A)$ 时，$\mathbf{b}$ 的正交分解中 $\mathbf{b}_N\ne\mathbf{0}$，它落在左零空间，长度就是“b 到列空间的距离”。最小二乘做的就是丢掉 $\mathbf{b}_N$，只用 $\mathbf{b}_C$ 去解。下一节展开。

</details>

---

## 通解结构：特解加零空间

把上面的观察写成定理：

**定理**：设 `A x = b` 相容，`x_p` 是任一特解，则全部解为

$$
\mathbf{x}=\mathbf{x}_p+\mathbf{x}_n,\qquad \mathbf{x}_n\in N(A)
$$

即“一个特解 + 整个零空间”。本章算例中 `b=(3,1,4)`、`x_p=(1,1,0,0)`，通解为

$$
\mathbf{x}=
\begin{bmatrix}1\\1\\0\\0\end{bmatrix}
+c_1\begin{bmatrix}1\\-1\\1\\0\end{bmatrix}
+c_2\begin{bmatrix}2\\-1\\0\\1\end{bmatrix},
\qquad c_1,c_2\in\mathbb{R}
$$

取 `c1=1, c2=2`，得 `x=(6,-2,1,2)`；验证 `A x = 6c1 - 2c2 + c3 + 2c4 = (3,1,4)`，确实仍是解。**求解不是找“一个答案”，而是找“一个特解加上整个零空间”。**

下面代码把这件事跑一遍：固定一组 `(c1, c2)`，打印 x 与 `A x`，并确认每个都满足方程：

```python
import numpy as np

A = np.array([[1.0, 2.0, 1.0, 0.0],
              [0.0, 1.0, 1.0, 1.0],
              [1.0, 3.0, 2.0, 1.0]])
b = np.array([3.0, 1.0, 4.0])
x_p = np.array([1.0, 1.0, 0.0, 0.0])
N = np.array([[1.0, 2.0],
              [-1.0, -1.0],
              [1.0, 0.0],
              [0.0, 1.0]])

for c1, c2 in [(0.0, 0.0), (1.0, 2.0), (-1.0, 1.0)]:
    x = x_p + c1 * N[:, 0] + c2 * N[:, 1]
    print(f"c=({c1:+.0f},{c2:+.0f}) x={x}  A@x={A @ x}  ok={np.allclose(A @ x, b)}")
# 预期三行 ok=True，A@x 都是 [3. 1. 4.]
```

两个视角：

1. **参数化视角**：零空间维数 `n-r` 就是自由变量个数。给每个自由变量一个参数，主元变量被唯一确定，解集由 `n-r` 个自由参数描述。上例中 `c1, c2` 正是 `x3, x4` 的取值。
2. **几何视角**：解集 `x_p + N(A)` 是把零空间整体平移 `x_p` 得到的**仿射子空间**。它包含原点当且仅当 `b=0`；否则不过原点，因此不是子空间。两条不同的解集平行，中间相差一个零空间向量。第 6 章的最小二乘会再利用这一点：无解时，使残差最小的 `x_hat` 仍构成仿射集，而其中范数最小的那个恰好落在行空间。

另外，通解结构和正交直和 `Rⁿ = C(A^T) ⊕ N(A)` 直接相连：任何解都能唯一写成“行空间分量 + 零空间分量”，零空间分量可以任意加，真正影响 `A x` 的只有行空间分量。因此选择“最小范数解”等价于丢掉零空间分量；它全部来自行空间，长度最短。第 7 章的伪逆会把这句直觉变成精确公式。

<details>
<summary>数学推导（可选看）：通解定理的证明、仿射集、参数化与最小范数解</summary>

**通解定理。** 若 $\mathbf{x}=\mathbf{x}_p+\mathbf{x}_n$ 且 $\mathbf{x}_n\in N(A)$，则 $A\mathbf{x}=A\mathbf{x}_p+A\mathbf{x}_n=\mathbf{b}+\mathbf{0}=\mathbf{b}$，故它是解。反过来，若 $\mathbf{x}$ 是任一解，令 $\mathbf{x}_n=\mathbf{x}-\mathbf{x}_p$，则 $A\mathbf{x}_n=A\mathbf{x}-A\mathbf{x}_p=\mathbf{b}-\mathbf{b}=\mathbf{0}$，故 $\mathbf{x}_n\in N(A)$，即 $\mathbf{x}$ 具有上述形式。证毕。

**仿射集。** 解集 $\mathbf{x}_p+N(A)$ 一般不是子空间：它包含原点当且仅当 $\mathbf{x}_p\in N(A)$，此时 $A\mathbf{x}_p=\mathbf{0}$，于是 $\mathbf{b}=\mathbf{0}$。当 $\mathbf{b}\ne\mathbf{0}$ 时，解集是零空间的一个平移，称为仿射子空间。两个解之差属于 $N(A)$，因此任意两条解集平行（方向空间都是 $N(A)$）。

**参数化。** 由 RREF，主元变量由自由变量唯一确定。设自由变量个数为 $n-r$，给它们赋值 $(c_1,\dots,c_{n-r})$，主元变量随之确定，得到一个特解；所有参数取值给出的正是 $\mathbf{x}_p+N(A)$。参数个数就是解集的维数（仿射维数）$n-r$。

**最小范数解。** 由正交直和 $\mathbb{R}^n=C(A^T)\oplus N(A)$，任意解 $\mathbf{x}$ 唯一分解为 $\mathbf{x}=\mathbf{x}_{\text{row}}+\mathbf{x}_{\text{null}}$。因为 $A\mathbf{x}_{\text{null}}=\mathbf{0}$，$\mathbf{x}_{\text{row}}$ 本身也是解；且由勾股定理

$$
\|\mathbf{x}\|_2^2=\|\mathbf{x}_{\text{row}}\|_2^2+\|\mathbf{x}_{\text{null}}\|_2^2
$$

去掉非零零空间分量后范数严格减小。因此解集中范数最小的解恰为 $\mathbf{x}_{\text{row}}$，即落在行空间 $C(A^T)$ 中的那个解；当 $A$ 列满秩时 $N(A)=\{\mathbf{0}\}$，解唯一，这个条件自动满足。

**与 SVD 的关系。** 若 $A=U\Sigma V^T$，则 $N(A)$ 由 $V$ 中零奇异值对应的列张成，行空间由非零奇异值对应的 $V$ 列张成。最小范数解只保留非零奇异值分量：把 $\Sigma$ 的非零对角元取倒数、零元保留为零，得到伪逆 $A^+=V\Sigma^+U^T$，则 $\hat{\mathbf{x}}=A^+\mathbf{b}$ 自动落在行空间。第 7 章会完整推导。

</details>

---

## 最小二乘与 SVD 引子

当 `b` 不在列空间时，方程无解。工程上我们退而求其次：找 `x_hat` 使残差长度 `||b - A x||_2` 最小。几何上，`A x` 只能取遍列空间；在列空间里离 `b` 最近的点，正是 `b` 在列空间上的正交投影 `b_hat`。借助 `Rᵐ = C(A) ⊕ N(A^T)`，把 b 唯一写成

$$
\mathbf{b}=\hat{\mathbf{b}}+\mathbf{r},\qquad
\hat{\mathbf{b}}\in C(A),\quad \mathbf{r}\in N(A^T)
$$

则 r 与列空间正交，对任意 x 都有 `||b - A x||² = ||b_hat - A x||² + ||r||² ≥ ||r||²`，等号当且仅当 `A x = b_hat`。因为 `b_hat` 在列空间，这样的 x 一定存在。又因为 r 与列空间正交，条件 `A x = b_hat` 等价于

$$
A^T(\mathbf{b}-A\mathbf{x})=\mathbf{0}
\iff A^TA\mathbf{x}=A^T\mathbf{b}
$$

这就是**正规方程**。当 A 列满秩时，`A^T A` 可逆，解唯一：`x_hat = (A^T A)^{-1} A^T b`。当 A 列不满秩时，`A^T A` 奇异，正规方程有无穷多解，它们相差零空间向量；其中最小范数解 `x_hat = A^+ b` 落在行空间。第 6 章会完整展开最小二乘与 QR 实现，这里先记住一句话：**最小二乘的残差一定落在左零空间，最小范数解一定落在行空间。**

用本章矩阵和 `b=(1,0,0)` 算一遍：列空间是平面 `y3 = y1+y2`，法向量 `n=(-1,-1,1)`，把 b 投影过去得 `b_hat = (2/3, -1/3, 1/3)`；残差 `r = (1/3, 1/3, -1/3) = -(1/3)n`，长度 `1/√3 ≈ 0.5774`。解正规方程并用最小范数条件，得 `x_hat = (1/3, 2/9, -1/9, -4/9)`；可验证 `A x_hat = b_hat`、`A^T r = 0`，且 `x_hat` 落在行空间：`x_hat = (1/3)(1,2,1,0) - (4/9)(0,1,1,1)`。这些数值在后面的代码里会全部打印出来。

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

SVD 给出了四个子空间的“终极坐标”。若 `A = U Σ V^T`，把 U、V 的列按奇异值是否为零分成两块：`U = [U_r, U_{m-r}]`、`V = [V_r, V_{n-r}]`，则

$$
C(A)=\operatorname{span}(U_r),\quad
N(A^T)=\operatorname{span}(U_{m-r}),\quad
C(A^T)=\operatorname{span}(V_r),\quad
N(A)=\operatorname{span}(V_{n-r})
$$

列空间与左零空间分别是 U 的前 r 列与后 m−r 列，行空间与零空间分别是 V 的前 r 列与后 n−r 列，且两组列都是标准正交基。这样，四个子空间的正交关系、维数关系与 A 的作用，被一个分解同时“对角化”。第 7 章会证明这个结论并给出计算与应用。

<details>
<summary>数学推导（可选看）：投影推导正规方程、最小二乘算例与 SVD 四子空间</summary>

**投影与正规方程。** 由正交分解 $\mathbf{b}=\hat{\mathbf{b}}+\mathbf{r}$，对任意 $\mathbf{x}$ 有 $A\mathbf{x}\in C(A)$，故 $(\mathbf{b}-A\mathbf{x})=(\hat{\mathbf{b}}-A\mathbf{x})+\mathbf{r}$ 中两项正交（$\hat{\mathbf{b}}-A\mathbf{x}\in C(A)$，$\mathbf{r}\in N(A^T)=C(A)^\perp$）。由勾股定理：

$$
\|\mathbf{b}-A\mathbf{x}\|_2^2
=\|\hat{\mathbf{b}}-A\mathbf{x}\|_2^2+\|\mathbf{r}\|_2^2
\ge \|\mathbf{r}\|_2^2
$$

等号当且仅当 $A\mathbf{x}=\hat{\mathbf{b}}$。因为 $\hat{\mathbf{b}}\in C(A)$，这样的 $\mathbf{x}$ 存在。残差 $\mathbf{r}=\mathbf{b}-A\mathbf{x}$ 落在左零空间，等价于 $A^T\mathbf{r}=\mathbf{0}$，即

$$
A^T(\mathbf{b}-A\mathbf{x})=\mathbf{0}
\iff A^TA\mathbf{x}=A^T\mathbf{b}
$$

**$A^TA$ 何时可逆。** 对任意 $\mathbf{x}$，

$$
\mathbf{x}^TA^TA\mathbf{x}=\|A\mathbf{x}\|_2^2\ge 0
$$

等号成立当且仅当 $A\mathbf{x}=\mathbf{0}$，即 $\mathbf{x}\in N(A)$。因此 $A^TA$ 的零空间等于 $N(A)$，$A^TA$ 可逆当且仅当 $N(A)=\{\mathbf{0}\}$，即 $A$ 列满秩。若 $A$ 列满秩，$A^TA$ 对称正定，最小二乘解唯一。若列不满秩，$A^TA$ 奇异，正规方程有无穷多解。

**算例。** 对 $A=\begin{bmatrix}1&2&1&0\\0&1&1&1\\1&3&2&1\end{bmatrix}$、$\mathbf{b}=(1,0,0)^T$：

列空间是平面 $y_3=y_1+y_2$，法向量 $\mathbf{n}=(-1,-1,1)^T$。投影：

$$
\hat{\mathbf{b}}
=\mathbf{b}-\frac{\mathbf{b}\cdot\mathbf{n}}{\mathbf{n}\cdot\mathbf{n}}\mathbf{n}
=(1,0,0)^T-\frac{-1}{3}(-1,-1,1)^T
=\left(\frac23,-\frac13,\frac13\right)^T
$$

残差 $\mathbf{r}=\mathbf{b}-\hat{\mathbf{b}}=(1/3,1/3,-1/3)^T=-(1/3)\mathbf{n}$，长度 $\sqrt{3}/3=1/\sqrt3\approx0.5774$。最小范数解为

$$
\hat{\mathbf{x}}=\left(\frac13,\frac29,-\frac19,-\frac49\right)^T
$$

它落在行空间：$\hat{\mathbf{x}}=\frac13(1,2,1,0)-\frac49(0,1,1,1)$；可验证 $A\hat{\mathbf{x}}=\hat{\mathbf{b}}$ 且 $A^T\mathbf{r}=\mathbf{0}$。

**SVD 四子空间。** 设 $A=U\Sigma V^T$ 是完整 SVD（$U$ 为 $m\times m$ 正交、$\Sigma$ 为 $m\times n$ 对角、$V$ 为 $n\times n$ 正交），奇异值按降序排列。则

$$
A\mathbf{x}=U\Sigma V^T\mathbf{x}
$$

对 $V$ 的前 $r$ 列 $\mathbf{v}_i$（对应非零奇异值 $\sigma_i$），$A\mathbf{v}_i=\sigma_i\mathbf{u}_i$，所以 $C(A)$ 由 $\mathbf{u}_1,\dots,\mathbf{u}_r$ 张成，且 $A$ 在行空间 $\operatorname{span}(\mathbf{v}_1,\dots,\mathbf{v}_r)$ 上把 $\mathbf{v}_i$ 映到 $\sigma_i\mathbf{u}_i$，是同构。对 $V$ 的后 $n-r$ 列，$A\mathbf{v}_i=\mathbf{0}$，故它们是零空间基。对 $U$ 的后 $m-r$ 列，$A^T\mathbf{u}_i=\mathbf{0}$，故它们是左零空间基。四组向量分别是标准正交基，因此四个子空间的正交关系、维数关系一次性全部得到。

**为什么不要直接解正规方程。** 计算 $A^TA$ 会把条件数平方：$\kappa(A^TA)=\kappa(A)^2$。若 $\kappa(A)=10^8$，则 $A^TA$ 的条件数达 $10^{16}$，在 double 精度下已经接近不可解。工程上做最小二乘优先用 QR 或 SVD（`np.linalg.lstsq` 默认走 SVD/分治路径，`scipy.linalg.lstsq` 可选 `gelsd`/`gelsy`），避免显式形成 $A^TA$；只有在矩阵很小、条件数很好时，正规方程才是可以接受的简化。

</details>

---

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

逐项对应：主元列为第 1、2 列，列空间基取原矩阵第 1、2 列；RREF 两个非零行构成行空间基；零空间基是 `(1,-1,1,0)` 与 `(2,-1,0,1)`；左零空间由 `(-1,-1,1)` 张成。`row_basis @ null_basis` 与 `left_null.T @ A` 都为零，验证了两对正交关系；维数 `2+1=3`、`2+2=4` 也全部对得上。

第二段代码不依赖上面的辅助函数，直接用 NumPy 验证通解、左零证书与最小二乘：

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

最后几行把“四个子空间 + 正交 + 最小二乘”串成证据链：最小二乘解 `x_hat=(1/3,2/9,-1/9,-4/9)` 与手算一致；投影 `b_hat=(2/3,-1/3,1/3)` 是列空间中的点；残差 `r=(1/3,1/3,-1/3)` 是左零向量 `y=(-1,-1,1)` 的 `-1/3` 倍，因此与列空间正交；而 `x_hat` 落在行空间中，组合系数为 `(1/3,-4/9)`。

> [!NOTE]
> 这里的 `nullspace` 是教学用的 RREF 实现，`tol` 是绝对阈值，适合量级正常的矩阵。生产代码优先用 SVD 求零空间（见“排错命令与定位步骤”），按相对容差截断奇异值；RREF 在浮点下遇到病态矩阵会放大误差，第 7 章会讨论。`np.linalg.lstsq` 的返回值顺序是 `(solution, residuals, rank, singular_values)`；对欠定系统 `residuals` 可能为空数组，不能直接取 `[0]`。

---

## 面试高频与速查

**Q：四个基本子空间分别是什么？维数是多少？**
A：列空间 `C(A)`（Rᵐ，维数 r）、零空间 `N(A)`（Rⁿ，维数 n−r）、行空间 `C(A^T)`（Rⁿ，维数 r）、左零空间 `N(A^T)`（Rᵐ，维数 m−r）。两个 r、一个 n−r、一个 m−r；记住“输入侧 n、输出侧 m”，别把零空间维数写成 m−r。

**Q：秩–零化度定理怎么理解？**
A：RREF 的主元个数 r 就是秩；每列要么是主元列（r 个基本变量），要么是自由列（n−r 个自由变量）。自由变量个数就是零空间维数，所以 `rank(A) + dim N(A) = n`。行空间的基是 RREF 的非零行，也有 r 个，所以行秩 = 列秩。

**Q：怎么判断 `A x = b` 有解？有解时解唯一吗？**
A：有解 ⇔ `b` 在 `C(A)` ⇔ `rank(A) = rank([A|b])` ⇔ 对任意左零空间向量 y 有 `y^T b = 0`。唯一 ⇔ `N(A) = {0}` ⇔ `r = n`（列满秩）；否则有无穷多解，解集是 `x_p + N(A)`，有 n−r 个自由参数。

**Q：为什么最小二乘的解落在行空间？**
A：残差 `r = b - A x` 必须与列空间正交，所以 `r ∈ N(A^T)`。把任意解分解为行空间分量 + 零空间分量，零空间分量对 `A x` 没贡献，去掉它后残差不变、解的范数更小。因此“残差在左零空间、最小范数解在行空间”成对出现。

**Q：`A^T A` 什么时候可逆？为什么最小二乘需要这个条件？**
A：`A^T A` 可逆 ⇔ `A` 列满秩（`N(A)={0}`）。因为 `x^T A^T A x = ||A x||² = 0` 只能推出 `A x = 0`；列满秩时只有零解，所以 `A^T A` 正定可逆。列不满秩时 `A^T A` 奇异，正规方程有无穷多解，`lstsq`/伪逆给最小范数解。

**Q：为什么工程上不直接解正规方程 `A^T A x = A^T b`？**
A：形成 `A^T A` 会把条件数平方（`cond(A^T A) = cond(A)²`），病态时精度骤降；而且 `A^T A` 丢失了原始矩阵的稀疏/结构信息。优先用 QR 或 SVD（`lstsq`），只有小矩阵、条件数好或明确需要正规方程时才直接解。

**Q：零空间和左零空间“互补”是说并集是全空间吗？**
A：不是。`Rⁿ = C(A^T) ⊕ N(A)` 指每个向量唯一分解成两个子空间向量之和，并集一般连子空间都不是；`C(A)` 与 `N(A^T)` 也一样。另注意 `C(A)` 与 `N(A^T)` 是正交补，但 `C(A^T)` 与 `N(A)` 的“补”关系在输入空间，维度也分别对应 n。

**Q：为什么列空间的基取原矩阵的主元列，而行空间取 RREF 的非零行？**
A：行变换不改变行空间，所以 RREF 的非零行就是行空间基；行变换会改变列空间（只保留列之间的线性关系），所以列空间基必须取原矩阵 A 的主元列。拿 RREF 的列当列空间基是高频错误。

**Q：SVD 怎么给出四个子空间？**
A：`A = U Σ V^T`，按非零奇异值 r 把 U、V 分块：`C(A)` 由 U 前 r 列张成，`N(A^T)` 由 U 后 m−r 列张成，`C(A^T)` 由 V 前 r 列张成，`N(A)` 由 V 后 n−r 列张成。四组都是正交基，维数和正交关系一次性满足；也是 `lstsq`、PCA、低秩近似的基础。

**Q：秩亏时 `np.linalg.lstsq` 返回哪个解？能指定吗？**
A：默认返回最小范数最小二乘解（基于 SVD 的截断），落在行空间。若业务上需要别的解，得自己加约束/正则项（例如 ridge：`(A^T A + λI)^{-1} A^T b`），或用 `scipy.linalg.lstsq` 的不同 driver / `lsq_linear` 加边界与正则。`lstsq` 的 `rcond` 决定奇异值截断阈值，生产里要显式设置。

**一句话记住：**

- 四子空间：列 r、零 n−r、行 r、左零 m−r；输入看 n、输出看 m。
- `A x = b` 有解是 b 在列空间；唯一是零空间只有零；通解是“特解 + 零空间”。
- 最小二乘：残差在左零空间，最小范数解在行空间；`A^T r = 0` 是最好的自检。
- `A^T A` 可逆 ⇔ A 列满秩；直接解正规方程会把条件数平方，优先 QR/SVD。
- 列空间基取原矩阵主元列；行空间基取 RREF 非零行；生产环境用 SVD 求零空间。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 用 RREF 的列当列空间的基 | 行变换改变了列空间本身，只保留列之间的线性关系 | 列空间基必须取**原矩阵**的主元列；行空间基才取 RREF 的非零行 |
| 把零空间维数算成 `m-r` | 混淆输入空间 Rⁿ 与输出空间 Rᵐ | 记住 `dim N(A) = n-r`、`dim N(A^T) = m-r`；用 `r+(n-r)=n` 自查 |
| 判定 `A x = b` 有解时只看 `rank(A)` | 忽略了增广列是否引入新主元 | 比较 `rank(A)` 与 `rank([A \| b])`，或用左零证书 `y^T b = 0` |
| 将“解集”说成子空间 | 当 b ≠ 0 时解集不过原点，是仿射子空间 | 写成 `x_p + N(A)`；只有 b=0 时它才是零空间本身 |
| 解 `A^T A x = A^T b` 发现不唯一，以为代码出错 | A 列不满秩时 `A^T A` 奇异，正规方程本身有无穷多解 | 用最小范数解（`lstsq`/伪逆），或 QR/SVD 截断；必要时加正则项 |
| 认为行空间与零空间“互补”就是“并集是全空间” | 直和不是并集；两个子空间的并集一般不是子空间 | 正确表述是 `Rⁿ = C(A^T) ⊕ N(A)`：每个向量唯一分解为两项之和 |
| 用 `matrix_rank` 判浮点矩阵的“精确”关系 | 数值秩受奇异值间隙与阈值影响 | 打印奇异值，按相对容差截断；用 SVD 零空间并检查间隙；第 7 章展开 |
| 以为 `A^T A` 总是可逆，直接求逆解正规方程 | 仅当 A 列满秩才可逆；且条件数会平方 | 先查 `rank(A)` 与 `cond(A)`；用 `lstsq` 或 QR；条件数差时加正则 |
| 把 `lstsq` 的 `residuals` 直接取 `[0]` | 欠定系统（m < n）时残差数组可能为空 | 自己算 `r = b - A @ x` 再取范数；或先判断 `len(residuals) > 0` |
| 把 `C(A)` 与 `N(A^T)` 当成同一个子空间 | 它们分别是 Rᵐ 中的列空间和正交补，不是相等，是“正交且互补” | 记住 `N(A^T) = C(A)^⊥`；两者交集只有零 |

### 排错命令与定位步骤

**第 1 步：把“形状、秩、增广秩、四个维数”一次打印出来。** 遇到“有解吗”“为什么解不唯一”“为什么最小二乘怪怪的”，先看这张体检表：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[1.0, 2.0, 1.0, 0.0],
              [0.0, 1.0, 1.0, 1.0],
              [1.0, 3.0, 2.0, 1.0]])
b = np.array([3.0, 1.0, 4.0])

r = np.linalg.matrix_rank(A)
r_aug = np.linalg.matrix_rank(np.column_stack([A, b]))
m, n = A.shape
print(f"shape=({m},{n}) rank={r} rank([A|b])={r_aug}")
print(f"dims: C(A)={r}, N(A)={n-r}, C(A^T)={r}, N(A^T)={m-r}")
print("solvable:", r == r_aug, " unique:", r == n and r == r_aug)

# 用 SVD 求零空间与左零空间（比手写 RREF 稳）
U, s, Vt = np.linalg.svd(A)
tol = max(A.shape) * np.finfo(float).eps * s.max()
r_svd = int((s > tol).sum())
print("singular values:", s)
print("N(A) basis (last n-r rows of Vt, transposed) =\n", Vt[r_svd:].T)
print("N(A^T) basis (last m-r cols of U) =\n", U[:, r_svd:])
```

**第 2 步：检查左零证书。** 取 `Y = U[:, r_svd:]`（左零空间基），打印 `Y.T @ b`。只要有一个分量明显非零（相对 `||b||`），就说明 `b` 不在列空间，无论求解器返回什么都不是真解。注意不要用绝对阈值 `> 1e-12` 判所有数据，按 `||Y||·||b||` 缩放。

**第 3 步：核对残差正交性。** 用 `x, *_ = np.linalg.lstsq(A, b, rcond=None)` 后，算 `r = b - A @ x`，打印 `||A.T @ r||`、`||r||`。如果 `||A.T @ r||` 不接近 0，先检查 `A` 是否在调用前被污染、`x` 是否被截断成低精度、或者 `rcond` 设得太激进。

**第 4 步：检查最小范数解是否在行空间。** 用上一步的 `Vt` 取 `V_r = Vt[:r_svd].T`，解 `V_r @ c ≈ x`（`np.linalg.lstsq`），打印拟合误差；若误差大，说明 `x` 含有零空间分量（可能用了 `pinv` 之外的方法，或 `rcond` 截断不对）。对 `lstsq` 默认应接近 0。

**第 5 步：对比正规方程与 SVD 路径。** 打印 `np.linalg.cond(A)` 与 `np.linalg.cond(A.T @ A)`，后者约等于前者的平方；对病态矩阵做两条路径的求解，比较残差和解的差异。线上监控可记录：秩亏请求比例、残差分布、`cond` 分位数、`lstsq` 截断率、左零证书非零比例。

### 工程实践建议

- **最小二乘优先 `lstsq`/QR/SVD**，避免显式形成 `A^T A`；必须用正规方程时，先中心化/标准化，检查条件数并考虑 ridge 正则。
- **把“不可辨识”和“拟合不好”分开**：零空间非平凡 → 系数不唯一（可加正则或删冗余特征）；残差大 → 模型/特征解释不了数据。两者的修复完全不同。
- **零空间用 SVD 按相对容差求**：`tol = max(m,n) * eps * s_max` 或业务指定阈值；不要用 RREF + 绝对 `tol` 上生产。
- **特征列先去重/去共线**：完全重复或线性相关的列先合并，否则系数漂移、解释困难；保留 `rank` 与条件数指标。
- **没有唯一解时明确返回“最小范数解”**：`lstsq`/`pinv` 的默认行为要写进接口文档；需要特定解时加约束，不要让调用方猜。
- **验证三件套**：`b_hat = A @ x`、`r = b - b_hat`、`A.T @ r ≈ 0`；再加上 `x` 与零空间基的点积接近 0（最小范数解）。离线验收用 float64。

---

## 实战小任务

**任务：拟合一条直线，顺手做四子空间体检（约 25 分钟）**

**目标**：对 4 个点拟合 `y ≈ a + b x`，用正规方程和 `lstsq` 各算一次，验证残差与列空间正交；再故意加一列重复特征，观察秩亏、系数不唯一与最小范数解。产出 `fit_health.py`，所有断言通过并解释输出。

**步骤**：

1. 新建 `fit_health.py`，写入下面代码（先跑通，再改数据看现象）：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

x = np.array([0.0, 1.0, 2.0, 3.0])
y = np.array([1.0, 3.0, 2.0, 5.0])
A = np.column_stack([np.ones_like(x), x])      # 第 1 列截距，第 2 列斜率

# 1) 正规方程：A^T A coef = A^T y
coef_normal = np.linalg.solve(A.T @ A, A.T @ y)
coef_lstsq, *_ = np.linalg.lstsq(A, y, rcond=None)
print("columns           : [1, x]")
print("normal equation   :", coef_normal)
print("lstsq            :", coef_lstsq)

pred = A @ coef_lstsq
res = y - pred
print("predictions       :", pred)
print("residuals         :", res)
print("||residual||      :", f"{np.linalg.norm(res):.4f}")
print("max |A^T residual|:", f"{np.abs(A.T @ res).max():.2e}")

# 2) 加一列重复特征：同一份 x 再放一次
A2 = np.column_stack([A, x])
r2 = np.linalg.matrix_rank(A2)
coef2, *_ = np.linalg.lstsq(A2, y, rcond=None)
print("A2 shape/rank     :", A2.shape, r2)
print("lstsq(A2)         :", coef2)
print("A2 @ coef2        :", A2 @ coef2)
print("same predictions  :", np.allclose(A2 @ coef2, pred))

# 3) A2 的零空间：重复列意味着一个方向不影响预测
U, s, Vt = np.linalg.svd(A2)
tol = max(A2.shape) * np.finfo(float).eps * s.max()
r_svd = int((s > tol).sum())
print("singular values   :", s)
print("N(A2) basis       :\n", Vt[r_svd:].T)

assert np.allclose(A.T @ res, 0, atol=1e-9), "残差应与两列都正交"
assert np.allclose(coef_normal, coef_lstsq), "满列秩时两条路径应一致"
assert r2 == 2 and coef2.shape == (3,), "重复列应使秩仍为 2"
assert np.allclose(coef2[1], coef2[2]), "重复特征应平分最小范数系数"
print("HEALTH: PASS")
```

2. 运行：

```bash
python fit_health.py
```

**预期输出**（浮点误差末位可能不同；`max |A^T residual|` 应在 `1e-15` 量级，`singular values` 末位取决于机器）：

```text
columns           : [1, x]
normal equation   : [1.1 1.1]
lstsq            : [1.1 1.1]
predictions       : [1.1 2.2 3.3 4.4]
residuals         : [-0.1  0.8 -1.3  0.6]
||residual||      : 1.6432
max |A^T residual|: 5.33e-15
A2 shape/rank     : (4, 3) 2
lstsq(A2)         : [1.1  0.55 0.55]
A2 @ coef2        : [1.1 2.2 3.3 4.4]
same predictions  : True
singular values   : [5.5405 1.1415 0.    ]
N(A2) basis       :
 [[ 0.    ]
 [-0.7071]
 [ 0.7071]]
HEALTH: PASS
```

**验收标准**：

- 能解释正常拟合：`a=b=1.1`，预测 `[1.1,2.2,3.3,4.4]`，残差 `[-0.1,0.8,-1.3,0.6]` 之和为 0、与 x 的点积也为 0（即 `A^T r = 0`）。`max |A^T r|` 为机器精度量级（`1e-15` 左右），不是严格的 0。
- 能解释重复列：秩仍为 2、零空间由 `(0,1,-1)` 张成（SVD 输出会差一个符号和归一化长度，张成空间相同）；系数不唯一，但 `lstsq` 给最小范数解，两个重复特征系数各为 `0.55`，预测不变。
- 所有断言通过，输出 `HEALTH: PASS`；把 `A2` 的重复列换成 `2*x`，秩、最小范数系数和预测应如何变化？能预测并验证。
- 若把正规方程改成 `np.linalg.inv(A.T @ A) @ A.T @ y`，结果在当前数据上应一致；再对病态数据（如 `x` 范围极大、特征共线）比较两者差异，能说出为什么优先 `lstsq`。

**可选扩展**：

- 把直线扩展为二次拟合 `[1, x, x²]`，观察条件数随 x 范围增大而上升，比较 `lstsq(A, y)` 与正规方程的结果。
- 构造 `A` 为 50×3 的随机矩阵并加入一列近似重复列（`A[:,2] = A[:,1] + 1e-9 * noise`），打印奇异值、秩、条件数、零空间，观察“数值秩”在阈值附近的行为。
- 用 `scipy.linalg.lstsq` 的不同 `lapack_driver`（`gelsd`、`gelsy`、`gelss`）跑同一问题，比较结果与耗时（需安装 SciPy）。

---

## 本章小结

- **四张地图**：列空间 `C(A)`（Rᵐ，r）、零空间 `N(A)`（Rⁿ，n−r）、行空间 `C(A^T)`（Rⁿ，r）、左零空间 `N(A^T)`（Rᵐ，m−r）；输入侧看 n、输出侧看 m。
- **求基规则**：列空间取原矩阵主元列；行空间取 RREF 非零行；零空间解 `A x = 0`；左零空间解 `A^T y = 0`。生产求零空间用 SVD，RREF 只适合教学和小矩阵。
- **秩–零化度与正交**：`rank + dim N(A) = n`；`N(A) = C(A^T)^⊥`、`N(A^T) = C(A)^⊥`；`Rⁿ = C(A^T) ⊕ N(A)`、`Rᵐ = C(A) ⊕ N(A^T)`。
- **可解性与通解**：有解 ⇔ b 在列空间 ⇔ `rank(A)=rank([A|b])` ⇔ 左零证书全部为零；唯一 ⇔ 零空间平凡；通解 = `x_p + N(A)`，是仿射集。
- **最小二乘**：投影到列空间，残差在左零空间，正规方程 `A^T A x = A^T b`；`A^T A` 可逆 ⇔ A 列满秩，最小范数解 `A^+ b` 落在行空间；优先 QR/SVD 而不是直接形成 `A^T A`。
- **排错顺序**：形状/秩/增广秩 → 四个维数 → 左零证书 `Y^T b` → 残差 `A^T r` → 条件数；遇到问题回查“常见坑”与对应折叠推导。

下一章我们转向一个看似与子空间无关、实则深刻刻画“体积与定向”的量——行列式。它既是面积/体积的缩放因子，也是可逆性的判据，并与本章的秩、特征值乘积紧密相连。

---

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

