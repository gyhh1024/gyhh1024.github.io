---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 5
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 05 · 特征值、对角化与谱定理
summary: 学完能算特征值/特征向量、用对角化快速求矩阵幂、判断正定，并用 NumPy 跑通马尔可夫链与幂迭代；附面试速查、排错命令与迷你 PageRank 实战。
---

## 本章目标与前置知识

前面几章里，矩阵总是在“搬运”向量：把 x 变成 Ax，把列空间映到列空间。但有些方向非常特殊——变换之后，向量仍留在原来那条直线上，只是被拉长、压短或反向。这样的方向就是**特征向量**，缩放倍数就是**特征值**。找到它们，相当于换一套坐标系，让复杂变换退化成逐坐标缩放，于是矩阵的幂、递推数列、马尔可夫链、PageRank 都能用同一套语言处理。

本章先建立几何直觉，再讲特征多项式、相似与对角化、实对称矩阵的谱定理、正定判定、马尔可夫链与幂迭代。推导和证明都收在“数学推导（可选看）”折叠块里，主流程只保留结论、代码、图和排错清单；所有算例都能用 NumPy 复现。

前置知识：第 2 章的矩阵乘法、逆与行列式；第 3 章的秩、零空间与四个子空间；第 4 章的行列式与特征多项式定义。若对“解线性方程组”还不够熟练，建议先复习第 2 章的 RREF。

读完本章你应当能够：

- 能写出求特征值与特征向量的脚本，并用“迹等于特征值之和、行列式等于特征值之积”给手算或同事的结果做自检。
- 能判断一个矩阵能否对角化，并用 `P @ diag(...) @ inv(P)` 快速算高次幂、递推数列，而不是硬乘 k 次。
- 能用 `np.linalg.eigh` 做谱分解，解释为什么实对称矩阵的特征值为实数、特征向量正交。
- 能判断正定与半正定，知道它在损失函数、协方差矩阵、Hessian 和优化里的实际含义。
- 能写幂迭代求主特征向量，讲清马尔可夫链稳态与 PageRank 的收敛条件。
- 面试能答清特征值与奇异值、可对角化条件、正定判据、幂迭代失效场景。

## 程序员视角：这章用在哪

先说结论：不做算法工程师，特征值也躲不开。搜索团队用 PageRank 给网页排序，它本质上是求随机游走矩阵的主特征向量；数据团队看用户状态迁移、留存路径，底层是马尔可夫链的稳态分布；图形和游戏里的旋转、缩放、斜切，特征方向告诉你变换的“主轴”；控制与嵌入式看离散系统会不会发散，看的是谱半径是否小于 1；做性能分析时把多个指标做协方差分解，特征值大小就是各方向的波动占比。你未必需要手算五阶行列式，但必须知道“谁在被放大、谁在衰减、系统会不会炸”。

按岗位拆开看：后端与数据工程常遇到图算法、社区发现、排序特征、A/B 实验的指标归因；客户端、图形与音视频会碰到变换矩阵、旋转轴、主曲率、物理仿真稳定性；嵌入式与控制关心状态空间、卡尔曼滤波的协方差是否正定、数值漂移；数据/BI 与机器学习应用则用 PCA 做降维、看 Hessian 判断极小点、用谱方法做聚类。技术栈上，`numpy.linalg.eig`、`eigh`、`eigvalsh` 是入门，`scipy.sparse.linalg.eigs`、`eigsh`（底层为 ARPACK 的 Arnoldi/Lanczos 迭代）处理大稀疏矩阵，`networkx.pagerank` 直接给 PageRank，`scikit-learn` 的 `SpectralClustering` 内部也要求特征分解。不要对 1000 阶以上的矩阵展开特征多项式，那是教科书做法；工程上要么用迭代法，要么先用结构（稀疏、对称、三角）降复杂度。

哪些细节可以先跳过：Jordan 标准形与亏损矩阵的完整分类、QR 迭代的收敛性证明、重特征值情形下正交补的归纳构造、Sylvester 判据的完整证明。先记住结论、API 和排错方法；等你要读论文或调数值库时再回来点开折叠块。但 `A = P D P^{-1}`、对称矩阵的 `Q Λ Q^T`、正定判据、马尔可夫稳态这几件事，应该能不看资料讲给别人听。

- **搜索与推荐**：PageRank 是随机游走矩阵的主特征向量；阻尼因子让矩阵变正，稳态唯一且迭代收敛更快。
- **图算法与聚类**：谱聚类、社区发现依赖图拉普拉斯矩阵的小特征值及对应特征向量。
- **图形与仿真**：变换矩阵的特征方向是缩放/旋转轴；离散系统稳定看谱半径是否小于 1，连续系统看特征值实部是否小于 0。
- **控制与嵌入式**：协方差矩阵必须正定；数值误差可能破坏正定性，用 `cholesky` 或特征值诊断。
- **面试**：特征值与奇异值、正定判据、可对角化条件、幂迭代与 PageRank 是高频连问。

## 特征值与特征向量：方向不变的向量

设 A 是 n 阶实矩阵。如果存在标量 λ 和非零向量 v，满足 $A\mathbf{v}=\lambda\mathbf{v}$，就称 λ 是 **特征值**、v 是对应的**特征向量**。三个要点：v 必须非零，否则任何 λ 都成立；λ 可以是负数、零，甚至复数；特征向量只关心方向，长度可以任意缩放。

固定 λ 后，所有满足 (A − λI)v = 0 的向量构成 A − λI 的零空间，称为**特征空间**，记作 $E_\lambda=N(A-\lambda I)$。它的维数叫**几何重数**，至少为 1，等于 n − rank(A − λI)。几何重数用于判断能不能凑出足够多的线性无关特征向量，下一节会看到它和代数重数的配合。

**手算例题**：取 `A = [[2, 1], [1, 2]]`。特征方程是 (2 − λ)² − 1 = 0，解出 λ₁ = 3、λ₂ = 1。对 λ = 3 解 (A − 3I)v = 0，得方向 (1, 1)；对 λ = 1 解 (A − I)v = 0，得方向 (1, −1)。几何上，A 沿 (1, 1) 把向量拉长 3 倍，沿 (1, −1) 保持不变，其他方向既缩放又旋转——例如 (1, 0) 被送到 (2, 1)。把两个特征向量按列拼成 `P = [[1, 1], [1, -1]]`，就把标准坐标换成了“特征方向坐标”。

```svg
<!-- caption: 图 5-1：特征向量在变换下保持方向——A 把 (1,1) 拉长 3 倍、把 (1,-1) 保持不变，其余方向发生旋转 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="e1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="e1-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="e1-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="e1-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="e1-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="e1-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">特征向量：变换下方向不变（A = [[2, 1], [1, 2]]）</text>

  <!-- 左：几何 -->
  <rect x="25" y="48" width="470" height="296" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="55" y1="200" x2="468" y2="200" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#e1-ink)"/>
  <line x1="250" y1="333" x2="250" y2="66" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#e1-ink)"/>
  <line x1="110" y1="340" x2="390" y2="60" stroke="var(--svg-green)" stroke-width="7" opacity="0.14"/>
  <line x1="110" y1="340" x2="390" y2="60" stroke="var(--svg-green)" stroke-width="1.5" stroke-dasharray="6,4"/>
  <line x1="110" y1="60" x2="390" y2="340" stroke="var(--svg-teal)" stroke-width="7" opacity="0.12"/>
  <line x1="110" y1="60" x2="390" y2="340" stroke="var(--svg-teal)" stroke-width="1.5" stroke-dasharray="6,4"/>

  <!-- u 与 Au -->
  <line x1="250" y1="200" x2="290" y2="160" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#e1-acc)"/>
  <line x1="250" y1="200" x2="370" y2="80" stroke="var(--svg-green)" stroke-width="2.6" marker-end="url(#e1-green)"/>
  <!-- v -->
  <line x1="250" y1="200" x2="290" y2="240" stroke="var(--svg-teal)" stroke-width="2.6" marker-end="url(#e1-teal)"/>
  <!-- w 与 Aw -->
  <line x1="250" y1="200" x2="290" y2="200" stroke="var(--svg-rose)" stroke-width="2.2" marker-end="url(#e1-rose)"/>
  <line x1="250" y1="200" x2="330" y2="160" stroke="var(--svg-amber)" stroke-width="2.2" stroke-dasharray="5,3" marker-end="url(#e1-amber)"/>
  <circle cx="250" cy="200" r="3.2" fill="var(--svg-ink)"/>
  <text x="240" y="216" font-size="11" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="299" y="158" font-size="11" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">u=(1,1)</text>
  <text x="380" y="78" font-size="11" font-weight="bold" fill="var(--svg-green)" text-anchor="start">Au=3u</text>
  <text x="300" y="254" font-size="11" font-weight="bold" fill="var(--svg-teal)" text-anchor="start">v=(1,−1), Av=v</text>
  <text x="296" y="216" font-size="11" fill="var(--svg-rose)" text-anchor="start">w</text>
  <text x="338" y="152" font-size="11" fill="var(--svg-amber)" text-anchor="start">Aw=(2,1)</text>
  <text x="68" y="330" font-size="10" fill="var(--svg-green)" text-anchor="start">特征线 y = x（λ=3）</text>
  <text x="332" y="330" font-size="10" fill="var(--svg-teal)" text-anchor="start">特征线 y = −x（λ=1）</text>

  <!-- 右：卡片 -->
  <rect x="512" y="48" width="263" height="296" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="643" y="72" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">特征方向与不变量</text>
  <rect x="527" y="86" width="233" height="46" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="643" y="105" font-size="11" fill="var(--svg-ink)" text-anchor="middle">A u = 3u（λ1 = 3）</text>
  <text x="643" y="122" font-size="11" fill="var(--svg-ink)" text-anchor="middle">A v = 1v（λ2 = 1）</text>
  <rect x="527" y="142" width="233" height="46" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="643" y="161" font-size="11" fill="var(--svg-ink)" text-anchor="middle">u = (1, 1)，v = (1, −1)</text>
  <text x="643" y="178" font-size="10" fill="var(--svg-muted)" text-anchor="middle">两特征方向正交，长度均为 √2</text>
  <rect x="527" y="198" width="233" height="46" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="643" y="217" font-size="11" fill="var(--svg-ink)" text-anchor="middle">trace = 3 + 1 = 4</text>
  <text x="643" y="234" font-size="11" fill="var(--svg-ink)" text-anchor="middle">det = 3 × 1 = 3</text>
  <text x="643" y="268" font-size="11" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">A = Q diag(3, 1) Q^T</text>
  <text x="643" y="290" font-size="10" fill="var(--svg-muted)" text-anchor="middle">Q 的列为正交单位特征向量</text>
  <text x="643" y="316" font-size="10" fill="var(--svg-rose)" text-anchor="middle">非特征方向的向量会被旋转</text>
</svg>
```

**不可对角化的警示**：并非每个矩阵都有 n 个线性无关的特征向量。剪切矩阵 `S = [[1, 1], [0, 1]]` 的特征多项式是 (1 − λ)²，特征值 1 的代数重数为 2；但 S − I 的秩只有 1，特征空间只有一维，几何重数为 1。它只有一个特征方向 (1, 0)，凑不出基，所以**不可对角化**。这种矩阵叫亏损矩阵，后面的判据会精确描述它。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[2.0, 1.0], [1.0, 2.0]])
vals, vecs = np.linalg.eig(A)
print("A eigenvalues:", vals)
print("A eigenvectors (columns):\n", vecs)

# 剪切矩阵：特征值重根，但特征空间只有一维
S = np.array([[1.0, 1.0], [0.0, 1.0]])
print("S eigenvalues:", np.linalg.eigvals(S))
print("rank(S - I):", np.linalg.matrix_rank(S - np.eye(2)))
```

运行后应看到：

```text
A eigenvalues: [3. 1.]
A eigenvectors (columns):
 [[ 0.7071 -0.7071]
  [ 0.7071  0.7071]]
S eigenvalues: [1. 1.]
rank(S - I): 1
```

注意 `eig` 返回的特征向量列已归一化，但符号可能和手算相反；做验证时比较“方向”或残差，不要直接比较向量本身。剪切矩阵那两行输出就是“重根但不可对角化”的最小证据。

<details>
<summary>数学推导（可选看）：特征方程从哪来，以及迹与行列式的恒等式</summary>

把 $A\mathbf{v}=\lambda\mathbf{v}$ 移项得 $(A-\lambda I)\mathbf{v}=\mathbf{0}$。特征向量要求 $\mathbf{v}\ne\mathbf{0}$，所以 $A-\lambda I$ 必须有非零零空间，也就是奇异，于是

$$
\det(A-\lambda I)=0
$$

这就是特征方程。展开行列式，$\det(\lambda I-A)$ 是首项为 $\lambda^n$ 的 $n$ 次多项式：

$$
\det(\lambda I-A)=\lambda^n-\operatorname{tr}(A)\lambda^{n-1}+\cdots+(-1)^n\det(A)
$$

比较 $\lambda^{n-1}$ 与常数项系数，得到

$$
\sum_{i=1}^{n}\lambda_i=\operatorname{tr}(A),\qquad \prod_{i=1}^{n}\lambda_i=\det(A)
$$

这两条恒等式对复特征值同样成立（按重数计）。

**几何重数不超过代数重数**：几何重数是 $\dim N(A-\lambda I)$。把特征空间的一组基扩充为全空间的一组基，矩阵在这组基下呈分块上三角，对角块之一是 $\lambda I$；初等因子理论或 Jordan 标准形说明，属于 $\lambda$ 的 Jordan 块数（等于几何重数）不超过 $\lambda$ 的代数重数。几何重数至少为 1 则由特征值定义直接得到。

</details>

## 特征多项式与求法

特征值满足 `det(A − λI) = 0`，左边是关于 λ 的 n 次多项式，称为**特征多项式** $p_A(\lambda)=\det(A-\lambda I)$。它的根（计重数）就是全部特征值，可能有复数；根的重数叫代数重数，特征空间的维数叫几何重数。几何重数总是不超过代数重数，且至少为 1——这句话是判断可对角化的关键。

**2×2 直接背**：`λ² − tr(A)·λ + det(A)`。算完立刻用迹和行列式对一下，是最便宜的自检。**3×3 算例**：取 `B = [[4, 1, 1], [1, 4, 1], [1, 1, 4]]`，写成 $B=3I+J$（J 是全 1 矩阵）更直观：J 在 (1, 1, 1) 方向放大 3 倍，在正交平面上归零；所以 B 在 (1, 1, 1) 方向的特征值是 3 + 3 = 6，在正交平面上是 3 + 0 = 3（二重）。检查：迹 12 等于 6 + 3 + 3，行列式 54 等于 6 × 3 × 3。

几条能直接用的结构结论：

- **三角矩阵**的特征值就是对角线元素，因为 det(A − λI) 是三角行列式，乘起来即可。
- **实对称矩阵**的特征值必为实数，且可正交对角化，这是下一节谱定理的内容。
- **一般实矩阵**可能有复特征值：90° 旋转 `R = [[0, -1], [1, 0]]` 的特征多项式是 λ² + 1，特征值为 ±i，几何上没有实特征方向。`np.linalg.eig` 会把它们作为复共轭对返回；判断“实特征值”不要用 `==`，而应检查虚部绝对值是否在容差内。

> [!NOTE]
> `np.linalg.eig` 处理一般实矩阵，返回类型可能是复数；`np.linalg.eigh` 专门处理实对称（或复 Hermitian）矩阵，保证返回实特征值、正交特征向量，且特征值按升序排列，数值更稳定。判断对称性用 `np.allclose(A, A.T)`，而不是肉眼看。

<details>
<summary>数学推导（可选看）：2×2 特征多项式、3×3 矩阵的展开与旋转矩阵的复特征值</summary>

**2×2 情形**：设 $A=\begin{bmatrix}a&b\\c&d\end{bmatrix}$，则

$$
p_A(\lambda)=\lambda^2-(a+d)\lambda+(ad-bc)=\lambda^2-\operatorname{tr}(A)\lambda+\det(A)
$$

例如 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$ 的特征多项式是 $\lambda^2-4\lambda+3=(\lambda-3)(\lambda-1)$。

**3×3 算例**：$B=\begin{bmatrix}4&1&1\\1&4&1\\1&1&4\end{bmatrix}=3I+J$。$J$ 的秩为 $1$，特征值为 $3,0,0$：对 $\mathbf{u}_1=(1,1,1)^T$ 有 $J\mathbf{u}_1=3\mathbf{u}_1$，与 $\mathbf{u}_1$ 正交的向量被送到零。因此 $B$ 的特征值为 $3+3=6$ 与 $3+0=3$（二重）。直接展开也得到

$$
\det(B-\lambda I)=(6-\lambda)(3-\lambda)^2
$$

检验：$\operatorname{tr}(B)=12=6+3+3$，$\det(B)=54=6\cdot3\cdot3$。

**三角矩阵**：若 $A$ 上三角或下三角，$\det(A-\lambda I)=\prod_i(a_{ii}-\lambda)$，特征值即对角线元素。

**旋转矩阵**：$R=\begin{bmatrix}0&-1\\1&0\end{bmatrix}$ 的特征多项式为 $\lambda^2+1$，根为 $\pm i$，没有实特征向量——几何上 90° 旋转不保持任何非零方向。

</details>

## 相似、对角化与矩阵幂

若存在可逆矩阵 P 使 `B = inv(P) @ A @ P`，称 A 与 B **相似**。相似就是换一组基描述同一个线性变换：A 作用在标准坐标上，B 作用在 P 的列向量构成的基上。因此特征多项式、特征值、迹、行列式、秩都保持不变；P 还会把 B 的特征向量“搬”回 A 的特征向量。

如果 A 相似于对角矩阵，即 $A=PDP^{-1}$，其中 P 的列是 n 个线性无关的特征向量、D 的对角线是相应特征值，就称 A **可对角化**。等价判据是：A 有 n 个线性无关的特征向量，当且仅当每个特征值的几何重数等于代数重数。重特征值并不可怕——`2I` 可对角化，剪切矩阵不可以；区别就在特征空间维数够不够。

对角化最直接的收益是幂：$A^k=PD^kP^{-1}$，D 的幂只是对角元各自取幂。原本需要 k 次矩阵乘法，现在只要 n 次标量幂和两次矩阵乘法。对 `A = [[2, 1], [1, 2]]`，取 `P = [[1, 1], [1, -1]]`、`D = diag(3, 1)`，可以算出 `A^10 = [[29525, 29524], [29524, 29525]]`；也可以直接读出来：特征值 3 的方向被放大 3¹⁰ 倍，特征值 1 的方向不变。

**差分方程** `x_{k+1} = A x_k` 是同一件事：把初始向量拆成特征向量的线性组合，第 k 步就是每个分量乘上 λᵢ^k。增长由绝对值最大的特征值主导，长期方向趋于主特征向量——这就是幂迭代和推荐系统里“随机游走最终停在哪”的直觉来源。Fibonacci 数列是经典例子：状态 `[F_{n+1}, F_n]` 的转移矩阵 `F = [[1, 1], [1, 0]]` 的特征值是 1.618 与 −0.618，对角化后就是 Binet 公式。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[2.0, 1.0], [1.0, 2.0]])
P = np.array([[1.0, 1.0], [1.0, -1.0]])
D = np.diag([3.0, 1.0])

# 对角化求幂：A^k = P D^k P^{-1}
A10 = P @ np.linalg.matrix_power(D, 10) @ np.linalg.inv(P)
print("A^10 =\n", np.round(A10).astype(int))
print("A^10 @ (1,1) =", np.round(A10 @ np.array([1.0, 1.0])).astype(int))

# Fibonacci：F^n 的右上角就是 F_n
F = np.array([[1.0, 1.0], [1.0, 0.0]])
for n in [10, 50]:
    Fn = np.linalg.matrix_power(F, n)[0, 1]
    print(f"F_{n} = {int(round(Fn))}")
```

输出：

```text
A^10 =
 [[29525 29524]
 [29524 29525]]
A^10 @ (1,1) = [59049 59049]
F_10 = 55
F_50 = 12586269025
```

`A^10 @ (1,1)` 正好等于 3¹⁰ × (1, 1)，这就是“特征方向按特征值缩放”的数值验证。Fibonacci 用矩阵快速幂可以在对数时间内算到很大的 n；真实工程里若 n 超过几百位，用 Python 大整数配合快速幂即可，不要用浮点数硬算。

<details>
<summary>数学推导（可选看）：相似不变量、可对角化等价条件、矩阵幂与 Fibonacci 通项</summary>

**相似不变量**：若 $B=P^{-1}AP$，则

$$
\det(B-\lambda I)=\det(P^{-1}(A-\lambda I)P)=\det(A-\lambda I)
$$

故特征多项式相同，特征值、迹、行列式、秩也相同。若 $B\mathbf{v}=\lambda\mathbf{v}$，则 $A(P\mathbf{v})=P(B\mathbf{v})=\lambda(P\mathbf{v})$，所以特征向量按 P 搬运。

**可对角化等价链**：

$$
A\ \text{is diagonalizable}\iff \text{has }n\text{ linearly independent eigenvectors}\iff \text{each eigenvalue has geometric = algebraic multiplicity}
$$

充分性：对每个特征空间取一组基，合起来有 $n$ 个无关向量（维数之和等于 $n$），按列拼成 P，则 $AP=PD$。必要性：若 $A=PDP^{-1}$，P 的列都是特征向量且 P 可逆。重数条件是对“各特征空间维数之和能否达到 $n$”的精确表述。

**矩阵幂**：$A^k=(PDP^{-1})^k=PD^kP^{-1}$，其中 $D^k=\operatorname{diag}(\lambda_1^k,\dots,\lambda_n^k)$。

**手算 $A^{10}$**：对 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$，$P=\begin{bmatrix}1&1\\1&-1\end{bmatrix}$，$P^{-1}=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}$，于是

$$
A^{10}=P\begin{bmatrix}3^{10}&0\\0&1\end{bmatrix}P^{-1}
=\frac12\begin{bmatrix}3^{10}+1&3^{10}-1\\3^{10}-1&3^{10}+1\end{bmatrix}
=\begin{bmatrix}29525&29524\\29524&29525\end{bmatrix}
$$

**差分方程**：设 $\mathbf{x}_{k+1}=A\mathbf{x}_k$，展开 $\mathbf{x}_0=\sum_i c_i\mathbf{v}_i$，则

$$
\mathbf{x}_k=A^k\mathbf{x}_0=\sum_{i=1}^{n}c_i\lambda_i^k\mathbf{v}_i
$$

以 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$、$\mathbf{x}_0=(1,0)^T$ 为例，$\mathbf{x}_0=\frac12(1,1)^T+\frac12(1,-1)^T$，故

$$
\mathbf{x}_k=\frac12\cdot3^k\begin{bmatrix}1\\1\end{bmatrix}+\frac12\begin{bmatrix}1\\-1\end{bmatrix}
=\frac12\begin{bmatrix}3^k+1\\3^k-1\end{bmatrix}
$$

当 $k\to\infty$ 时方向趋于主特征向量 $(1,1)^T$，增长速率由主特征值 3 决定。

**Fibonacci 与 Binet 公式**：$F=\begin{bmatrix}1&1\\1&0\end{bmatrix}$ 的特征多项式为 $\lambda^2-\lambda-1$，特征值 $\varphi=\frac{1+\sqrt5}{2}$、$\psi=\frac{1-\sqrt5}{2}$。对角化后

$$
F_n=\frac{\varphi^n-\psi^n}{\sqrt5}
$$

因为 $|\psi|<1$，$F_n$ 约等于 $\varphi^n/\sqrt5$，增长由主特征值决定。

</details>

## 实对称矩阵与谱定理

实对称矩阵（A 转置等于自身）拥有一切“好性质”。**谱定理**：若 A 是 n 阶实对称矩阵，则存在正交矩阵 Q（列向量标准正交，`Q.T @ Q = I`）与实对角矩阵 Λ，使

$$
A=Q\Lambda Q^T
$$

也就是说，A 有一组标准正交的特征向量，全部特征值为实数。把 Q 的列记作 qᵢ，展开就是**谱分解**：

$$
A=\sum_{i=1}^{n}\lambda_i\mathbf{q}_i\mathbf{q}_i^T
$$

每个 qᵢqᵢᵀ 是投影到 qᵢ 方向的秩 1 矩阵，A 是这些投影按特征值加权求和。这句话是第 7 章 SVD、第 8 章 PCA 的伏笔：PCA 找的“方差最大的方向”，就是协方差矩阵最大特征值对应的特征向量。

代码里处理对称矩阵只用 `np.linalg.eigh`，不要用 `eig`：`eigh` 利用对称结构，保证实特征值、正交特征向量，数值更稳定，特征值按升序返回。若矩阵不对称却用了 `eigh`，NumPy 默认只读下三角（或上三角，取决于 `UPLO`），会悄悄算错；先 `np.allclose(A, A.T)` 断言一下。

**算例**：`A = [[2, 1], [1, 2]]` 的特征向量 (1, 1)、(1, −1) 已经正交，归一化后拼成 Q，`Q @ diag(3, 1) @ Q.T` 还原 A。`B = [[4, 1, 1], [1, 4, 1], [1, 1, 4]]` 的谱分解是 6 倍 (1, 1, 1)/√3 方向的投影，加上 3 倍正交平面上的两个投影；因为特征值 3 是重根，平面内任取一组标准正交基都行——重特征值的特征向量不唯一，但对应的特征子空间唯一。

**Rayleigh 商**（代码里就是 `x @ A @ x`，前提是 x 已单位化）衡量 x 方向上的“平均伸缩”，它夹在最小特征值和最大特征值之间，在最大特征向量处取到最大值。这是幂迭代收敛性分析、PCA 最大方差推导的共同起点。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[2.0, 1.0], [1.0, 2.0]])
w, Q = np.linalg.eigh(A)          # 升序特征值，正交特征向量
print("eigenvalues =", w)
print("max |Q^T Q - I| =", f"{np.abs(Q.T @ Q - np.eye(2)).max():.2e}")
print("max |A - Q diag(w) Q^T| =", f"{np.abs(A - Q @ np.diag(w) @ Q.T).max():.2e}")

# 用 Rayleigh 商从任意方向估计极值
x = np.array([1.0, 0.0])
print("x @ A @ x =", x @ A @ x, "in [1, 3]")
```

输出：

```text
eigenvalues = [1. 3.]
max |Q^T Q - I| = 2.22e-16
max |A - Q diag(w) Q^T| = 4.44e-16
x @ A @ x = 2.0 in [1, 3]
```

<details>
<summary>数学推导（可选看）：谱定理三步证明、2×2 与 3×3 谱分解、Rayleigh 商极值</summary>

**第一步：特征值为实数。** 设 $A\mathbf{z}=\lambda\mathbf{z}$，$\mathbf{z}\ne\mathbf{0}$ 为复向量。用共轭转置 $\mathbf{z}^*$ 左乘得 $\mathbf{z}^*A\mathbf{z}=\lambda\mathbf{z}^*\mathbf{z}$。由于 $A$ 实对称，$A^*=A^T=A$，故 $\mathbf{z}^*A\mathbf{z}$ 的共轭等于 $\mathbf{z}^*A^T\mathbf{z}=\mathbf{z}^*A\mathbf{z}$，它是实数；分母 $\mathbf{z}^*\mathbf{z}>0$ 也是实数，所以 $\lambda$ 为实数。

**第二步：不同特征值的特征向量正交。** 设 $A\mathbf{u}=\lambda\mathbf{u}$、$A\mathbf{v}=\mu\mathbf{v}$，$\lambda\ne\mu$。由对称性，

$$
\lambda(\mathbf{u}\cdot\mathbf{v})=(A\mathbf{u})\cdot\mathbf{v}=\mathbf{u}\cdot(A\mathbf{v})=\mu(\mathbf{u}\cdot\mathbf{v})
$$

故 $(\lambda-\mu)(\mathbf{u}\cdot\mathbf{v})=0$；因 $\lambda\ne\mu$，得 $\mathbf{u}\cdot\mathbf{v}=0$。

**第三步：重特征值也能取到正交基。** 对特征值 $\lambda$，在特征空间 $E_\lambda$ 内用 Gram-Schmidt 构造标准正交基。若 $E_\lambda$ 不是全空间，考虑正交补 $E_\lambda^\perp$；对任意 $\mathbf{x}\in E_\lambda^\perp$ 与 $\mathbf{y}\in E_\lambda$，有 $(A\mathbf{x})\cdot\mathbf{y}=\mathbf{x}\cdot(A\mathbf{y})=\lambda(\mathbf{x}\cdot\mathbf{y})=0$，所以 $A\mathbf{x}\in E_\lambda^\perp$，即 $E_\lambda^\perp$ 在 $A$ 下不变。把 $A$ 限制在 $E_\lambda^\perp$ 上仍是实对称变换，对维数归纳即可补齐所有特征方向，最终得到 $n$ 个标准正交特征向量。

把特征向量按列排成 Q，则 $Q^TAQ=\Lambda$，即 $A=Q\Lambda Q^T=\sum_i\lambda_i\mathbf{q}_i\mathbf{q}_i^T$。

**2×2 算例**：对 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$，归一化特征向量得

$$
Q=\frac{1}{\sqrt2}\begin{bmatrix}1&1\\1&-1\end{bmatrix},\qquad
\Lambda=\begin{bmatrix}3&0\\0&1\end{bmatrix}
$$

**3×3 算例**：$B=6\mathbf{u}_1\mathbf{u}_1^T+3\mathbf{u}_2\mathbf{u}_2^T+3\mathbf{u}_3\mathbf{u}_3^T$，其中 $\mathbf{u}_1=\frac{1}{\sqrt3}(1,1,1)^T$、$\mathbf{u}_2=\frac{1}{\sqrt2}(1,-1,0)^T$、$\mathbf{u}_3=\frac{1}{\sqrt6}(1,1,-2)^T$，三者两两正交且单位化。

**Rayleigh 商**：对实对称 $A$ 与非零向量 $\mathbf{x}$，

$$
R(\mathbf{x})=\frac{\mathbf{x}^TA\mathbf{x}}{\mathbf{x}^T\mathbf{x}}
$$

在正交特征基下写 $\mathbf{x}=\sum_i y_i\mathbf{q}_i$，则

$$
R(\mathbf{x})=\frac{\sum_i\lambda_i y_i^2}{\sum_i y_i^2}
$$

它是特征值的加权平均，因此 $\lambda_{\min}\le R(\mathbf{x})\le\lambda_{\max}$；当 $\mathbf{x}$ 是最大（最小）特征向量时分别取到上界（下界）。

</details>

## 正定矩阵、二次型与 Sylvester 判据

给定实对称矩阵 A，二次型是 $Q(\mathbf{x})=\mathbf{x}^TA\mathbf{x}$。如果对任意非零 x 都有 xᵀAx > 0，称 A **正定**（PD）；允许等于 0 则称**半正定**（PSD）；既有正特征值又有负特征值则称**不定**。非对称矩阵也讨论正定性，但二次型只依赖对称部分 (A + Aᵀ)/2，所以判断前先对称化。

由谱定理可直接得到判据：A 正定当且仅当所有特征值为正；半正定当且仅当所有特征值非负。等价条件还有：所有顺序主子式为正（**Sylvester 判据**，只对对称矩阵）；存在下三角矩阵 L 使 $A=LL^T$（**Cholesky 分解**，要求正定）；对任意非零 x 有二次型为正。工程代码里最省事的是 `np.linalg.eigvalsh(A).min()`，但大矩阵用 Cholesky 更快，失败时会抛 `LinAlgError`。

| 矩阵（NumPy 写法） | 顺序主子式 | 特征值 | 结论 |
| :--- | :--- | :--- | :--- |
| `[[2, 1], [1, 2]]` | 2，3 | 1，3 | 正定 |
| `[[1, 2], [2, 1]]` | 1，−3 | −1，3 | 不定 |
| `[[1, 1], [1, 1]]` | 1，0 | 0，2 | 半正定但非正定 |

**几何意义**：正定二次型的等值面 xᵀAx = 1 是椭球，半轴长为 1/√λᵢ，方向为对应特征向量；有交叉项时椭球相对坐标轴旋转。在优化中，若目标函数在一点的 Hessian 正定，该点是严格局部极小；Hessian 有正有负则是鞍点。第 8 章的协方差矩阵、Cholesky 采样与高斯似然都建立在这套判据上。

> [!WARNING]
> Sylvester 判据只对**对称矩阵**使用顺序主子式！对非对称矩阵，顺序主子式全正不能保证正定。例如 `M = [[1, 10], [0, 1]]` 的顺序主子式为 1 与 1，都大于零；但对称部分 `[[1, 5], [5, 1]]` 的特征值为 6 与 −4，取 x = (−1, 1) 得二次型 −8 < 0，并不正定。正确做法是先对称化，或直接检查特征值。

```python
import numpy as np

def check_pd(M):
    Ms = 0.5 * (M + M.T)            # 先对称化
    w = np.linalg.eigvalsh(Ms)
    print("eig:", np.round(w, 4), "->", "PD" if w.min() > 1e-12 else "not PD")
    try:
        L = np.linalg.cholesky(Ms)
        print("  cholesky OK, diag =", np.round(np.diag(L), 4))
    except np.linalg.LinAlgError:
        print("  cholesky failed")

for M in (np.array([[2.0, 1.0], [1.0, 2.0]]),
          np.array([[1.0, 2.0], [2.0, 1.0]]),
          np.array([[1.0, 1.0], [1.0, 1.0]])):
    check_pd(M)
```

输出：

```text
eig: [1. 3.] -> PD
  cholesky OK, diag = [1.4142 1.2247]
eig: [-1.  3.] -> not PD
  cholesky failed
eig: [0. 2.] -> not PD
  cholesky failed
```

<details>
<summary>数学推导（可选看）：对称化、谱判据、Sylvester 判据与 Cholesky 分解</summary>

**对称化**：对任意实方阵 M，

$$
\mathbf{x}^TM\mathbf{x}=\mathbf{x}^T\frac{M+M^T}{2}\mathbf{x}
$$

因为 $\mathbf{x}^TM\mathbf{x}$ 是标量，等于它的转置 $\mathbf{x}^TM^T\mathbf{x}$。

**谱判据**：由 $A=Q\Lambda Q^T$，令 $\mathbf{y}=Q^T\mathbf{x}$，则

$$
\mathbf{x}^TA\mathbf{x}=\mathbf{y}^T\Lambda\mathbf{y}=\sum_{i=1}^{n}\lambda_i y_i^2
$$

由于 $Q$ 可逆，$\mathbf{x}\ne\mathbf{0}\iff\mathbf{y}\ne\mathbf{0}$。右边对所有非零 y 恒正，当且仅当全部 $\lambda_i>0$；恒非负当且仅当全部 $\lambda_i\ge0$。

**Sylvester 判据**：设 A 对称。高斯消元不做行交换可写成 $A=LDL^T$，其中 L 单位下三角、D 对角，$D$ 的第 k 个对角元 $d_k=\Delta_k/\Delta_{k-1}$（$\Delta_k$ 为 k 阶顺序主子式，$\Delta_0=1$）。A 正定 $\iff$ 所有特征值为正 $\iff$ $LDL^T$ 的每个主元为正 $\iff$ 所有 $\Delta_k>0$。

**Cholesky 分解**：若 A 正定，则存在唯一的下三角矩阵 L，对角元为正，使 $A=LL^T$。按列计算公式为

$$
L_{jj}=\sqrt{A_{jj}-\sum_{k=1}^{j-1}L_{jk}^2},\qquad
L_{ij}=\frac{A_{ij}-\sum_{k=1}^{j-1}L_{ik}L_{jk}}{L_{jj}}\quad(i>j)
$$

它相当于对正定矩阵做“无主元的 LU 分解再开平方”，计算量约为 $\frac13n^3$，只需存半个矩阵；正定保证根号内为正、除法安全。

**几何意义**：令 $A=Q\Lambda Q^T$、$\mathbf{y}=Q^T\mathbf{x}$，则 $\mathbf{x}^TA\mathbf{x}=1$ 化为 $\sum_i\lambda_i y_i^2=1$，半轴长度 $1/\sqrt{\lambda_i}$，方向沿 $\mathbf{q}_i$。

**与优化的联系**：对二次函数 $f(\mathbf{x})=\frac12\mathbf{x}^TA\mathbf{x}-\mathbf{b}^T\mathbf{x}$，梯度为 $A\mathbf{x}-\mathbf{b}$，Hessian 为 A。A 正定 $\iff$ 驻点唯一且为严格局部极小；Hessian 不定时驻点是鞍点。

</details>

## 马尔可夫链与稳态分布

马尔可夫链描述系统在一组离散状态间跳转。用列向量 pₖ 表示第 k 步处于各状态的概率，转移矩阵 P 的第 j 列表示“当前在状态 j，下一步去各状态的概率”。于是每一列之和为 1（**列随机矩阵**），状态更新为

$$
\mathbf{p}_{k+1}=P\mathbf{p}_k
$$

初始分布非负且和为 1，列和为 1 保证这个性质在迭代中保持。

**稳态分布** π 满足

$$
P\boldsymbol{\pi}=\boldsymbol{\pi}
$$

也就是特征值 1 对应的特征向量，再归一化成概率分布（各分量非负、和为 1）。一旦到达稳态，之后每一步都不变。若 P 的所有元素严格为正（这是不可约且非周期的充分条件；更一般地，不可约且非周期即可），Perron–Frobenius 定理保证稳态唯一、特征值 1 为单根、其余特征值模严格小于 1，并且任意初始分布都会收敛到 π。数学上特征值 1 一定存在，因为每列和为 1 意味着全 1 行向量是 Pᵀ 的特征向量。

**两状态算例**：`P = [[0.8, 0.3], [0.2, 0.7]]`。第一列：晴以 0.8 留晴、0.2 转雨；第二列：雨以 0.3 转晴、0.7 留雨。解 `Pπ = π` 并用 π₁ + π₂ = 1 归一化，得 π = (0.6, 0.4)。另一个特征值是 trace(P) − 1 = 0.5，所以 Pᵏ 以 0.5ᵏ 的速度收敛到极限矩阵 `[[0.6, 0.6], [0.4, 0.4]]`。0.5²⁰ ≈ 9.5 × 10⁻⁷，NumPy 打印 4 位小数时已经看不出差别。

```svg
<!-- caption: 图 5-2：两状态马尔可夫链——自环概率 0.8 与 0.7，转移概率 0.2 与 0.3；稳态分布 (0.6, 0.4) 是特征值 1 的特征向量 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="f1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="f1-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="f1-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="f1-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">马尔可夫链：稳态分布是特征值 1 对应的特征向量</text>

  <!-- 状态 1 -->
  <circle cx="250" cy="172" r="48" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="250" y="170" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">状态 1</text>
  <text x="250" y="188" font-size="11" fill="var(--svg-muted)" text-anchor="middle">晴</text>

  <!-- 状态 2 -->
  <circle cx="550" cy="172" r="48" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="2"/>
  <text x="550" y="170" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">状态 2</text>
  <text x="550" y="188" font-size="11" fill="var(--svg-muted)" text-anchor="middle">雨</text>

  <!-- 自环 -->
  <path d="M 214 130 C 196 78, 304 78, 286 130" fill="none" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#f1-acc)"/>
  <text x="250" y="78" font-size="11" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">0.8</text>
  <path d="M 514 130 C 496 78, 604 78, 586 130" fill="none" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#f1-teal)"/>
  <text x="550" y="78" font-size="11" font-weight="bold" fill="var(--svg-teal)" text-anchor="middle">0.7</text>

  <!-- 1 -> 2 -->
  <path d="M 298 184 Q 400 238 502 184" fill="none" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#f1-rose)"/>
  <text x="400" y="232" font-size="11" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">0.2</text>

  <!-- 2 -> 1 -->
  <path d="M 502 160 Q 400 106 298 160" fill="none" stroke="var(--svg-ink)" stroke-width="2" marker-end="url(#f1-ink)"/>
  <text x="400" y="116" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">0.3</text>

  <!-- 稳态标注 -->
  <text x="250" y="246" font-size="11" font-weight="bold" fill="var(--svg-green)" text-anchor="middle">π1 = 0.6</text>
  <text x="550" y="246" font-size="11" font-weight="bold" fill="var(--svg-green)" text-anchor="middle">π2 = 0.4</text>

  <!-- 底部公式 -->
  <rect x="45" y="262" width="710" height="84" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="60" y="285" font-size="11" fill="var(--svg-ink)" text-anchor="start">P = [[0.8, 0.3], [0.2, 0.7]]：每一列之和为 1（列随机矩阵）</text>
  <text x="60" y="306" font-size="11" fill="var(--svg-ink)" text-anchor="start">Pπ = π  ⇒  π = (0.6, 0.4)^T；另一特征值 λ2 = 0.5，故 P^k → π 1^T</text>
  <text x="60" y="328" font-size="11" fill="var(--svg-accent)" text-anchor="start">极限矩阵 [[0.6, 0.6], [0.4, 0.4]]；收敛速度由 |λ2|^k = 0.5^k 决定</text>
</svg>
```

```python
import numpy as np

np.set_printoptions(precision=6, suppress=True)

P = np.array([[0.8, 0.3], [0.2, 0.7]])
p0 = np.array([1.0, 0.0])          # 初始全在“晴”
for k in (1, 2, 5, 20):
    pk = np.linalg.matrix_power(P, k) @ p0
    print(f"k={k:2d}: p = {pk}")

# 求特征值 1 的特征向量并归一化
w, V = np.linalg.eig(P)
i = np.argmin(np.abs(w - 1.0))
pi = np.real(V[:, i])
pi = pi / pi.sum()
print("eig(P) =", np.round(w, 4), " stationary =", pi)
```

输出：

```text
k= 1: p = [0.8 0.2]
k= 2: p = [0.7  0.3 ]
k= 5: p = [0.6125 0.3875]
k=20: p = [0.6 0.4]
eig(P) = [1. 0.5] stationary = [0.6 0.4]
```

**收敛条件与反例**：不是所有随机矩阵都收敛到唯一稳态。`P = I` 可约，任何 (p, 1 − p) 都是稳态；`P = [[0, 1], [1, 0]]` 周期，特征值为 1 与 −1，Pᵏ 在 I 与 P 之间振荡。**PageRank** 用一个“随机跳转”项把稀疏链接矩阵变成正矩阵，保证唯一稳态：`G = d·P + (1 − d)/n · 11ᵀ`，d 通常取 0.85；`MCMC` 则反过来，设计一个以目标分布为稳态的转移矩阵来采样。

> [!WARNING]
> 行随机与列随机是两套转置约定。若 P 的每行和为 1，更新通常写成行向量 `p_{k+1}ᵀ = p_kᵀ P`，稳态是左特征向量（`πᵀP = πᵀ`）；本文按列向量写 `p_{k+1} = P p_k`，所以 P 是列随机、稳态满足 `Pπ = π`。读别人的代码或论文时先确认约定，否则稳态、转移方向、PageRank 迭代公式会整体转置。

<details>
<summary>数学推导（可选看）：特征值 1 的存在性、P^k 的极限与收敛速度、PageRank 阻尼公式</summary>

**特征值 1 一定存在**：列随机意味着 $\mathbf{1}^TP=\mathbf{1}^T$，即 $\mathbf{1}^T$ 是 $P^T$ 的特征向量（特征值 1）。$P$ 与 $P^T$ 特征多项式相同，所以 $P$ 也有特征值 1；$\det(P-I)=0$。对应非零特征向量 $\boldsymbol{\pi}$ 满足 $P\boldsymbol{\pi}=\boldsymbol{\pi}$，归一化后就是稳态分布。

**P^k 的极限**：若 $P$ 可对角化（正矩阵或不可约非周期时成立），设 $P=S\Lambda S^{-1}$，$\lambda_1=1$、$|\lambda_i|<1$（$i\ge2$）且右特征向量 $\boldsymbol{\pi}$、左特征向量 $\mathbf{1}^T$，则

$$
P^k=\boldsymbol{\pi}\mathbf{1}^T+\sum_{i\ge2}\lambda_i^k\mathbf{s}_i\mathbf{t}_i^T\xrightarrow{k\to\infty}\boldsymbol{\pi}\mathbf{1}^T
$$

收敛速度由次大特征值模 $|\lambda_2|$ 决定，即谱隙 $1-|\lambda_2|$。两状态算例中 $\lambda_2=0.5$。

**Perron–Frobenius**：若 $P$ 所有元素严格为正，则存在唯一稳态分布 $\boldsymbol{\pi}$，特征值 1 为单根，其余特征值满足 $|\lambda_i|<1$，且对任意初始分布 $P^k\mathbf{p}_0\to\boldsymbol{\pi}$。更一般地，不可约且非周期（不可约指状态间可达，非周期指周期为 1）即可保证收敛；可约或周期会导致多稳态或振荡。

**PageRank 的阻尼**：把网页链接矩阵 $P$ 与均匀随机跳转混合，

$$
G=dP+\frac{1-d}{n}\mathbf{1}\mathbf{1}^T
$$

$G$ 的每列和为 $d+(1-d)=1$，且所有元素至少为 $(1-d)/n>0$，是正矩阵。于是 Perron–Frobenius 保证唯一稳态；通常取 $d=0.85$。阻尼还改善谱隙：$d$ 越小，收敛越快、但排名越接近均匀；$d$ 越大，越忠实于链接结构、但收敛越慢。

**MCMC 的反向使用**：给定目标分布 $\boldsymbol{\pi}$，构造转移矩阵 P 使 $P\boldsymbol{\pi}=\boldsymbol{\pi}$（细致平衡条件 $\pi_iP_{ij}=\pi_jP_{ji}$ 是一个常用充分条件），再迭代 P 采样。Metropolis–Hastings 是代表算法。

</details>

## 幂迭代与 QR 迭代简介

当矩阵很大、不想展开特征多项式时，数值线性代数用迭代法求特征值。**幂迭代**最简单：反复用 A 乘当前向量并归一化，

$$
\mathbf{x}_{k+1}=\frac{A\mathbf{x}_k}{\|A\mathbf{x}_k\|_2}
$$

若主特征值绝对值严格最大（|λ₁| > |λ₂| ≥ …），且初始向量在主特征向量方向上的分量非零，则 xₖ 收敛到主特征向量（差一个符号），收敛速度约为 |λ₂/λ₁|ᵏ。收敛后用 Rayleigh 商估计 λ₁。若主特征值不唯一、初始向量恰好与主特征方向正交，或矩阵有周期/可约结构，幂迭代会失效或收敛到别的方向；工程上加随机初始化、多次重启，并检查残差 ‖Ax − λx‖ 是否足够小。

求最小特征值可对 A⁻¹ 做幂迭代（**反幂法**）；求靠近 σ 的特征值，对 (A − σI)⁻¹ 做**带位移的反幂法**。`np.linalg.eig`/`eigh` 底层不是幂迭代，而是 QR 类算法：对 Aₖ 做 QR 分解，再令

$$
A_{k+1}=R_kQ_k
$$

每一步都是相似变换（QₖᵀAₖQₖ = RₖQₖ），所以特征值不变；适当条件下 Aₖ 收敛到上三角（实 Schur 形），对角元就是特征值，复共轭对则形成 2×2 块。实际实现会先化 Hessenberg/三对角，加 Wilkinson 位移加速，并做收缩（deflation）。

**小算例**：`M = [[6, 2], [2, 3]]` 的特征值为 7 与 2。从 x₀ = (1, 0) 迭代 10 步，得到约 (0.8944, 0.4472)，与 (2, 1)/√5 一致，Rayleigh 商为 7.0000。手写 QR 迭代迭代 5 步，非对角元已经降到 10⁻² 量级。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

M = np.array([[6.0, 2.0], [2.0, 3.0]])
x = np.array([1.0, 0.0])
for _ in range(10):
    x = M @ x
    x = x / np.linalg.norm(x)
print("power iteration x =", x)
print("Rayleigh quotient =", f"{x @ M @ x:.4f}")
print("eig(M) =", np.linalg.eigvals(M))

# 手写 QR 迭代，观察非对角元衰减
A = M.copy()
for _ in range(5):
    Q, R = np.linalg.qr(A)
    A = R @ Q
print("after 5 QR iterations:\n", A)
```

输出：

```text
power iteration x = [0.8944 0.4472]
Rayleigh quotient = 7.0000
eig(M) = [7. 2.]
after 5 QR iterations:
 [[ 7.     -0.0048]
 [-0.0048  2.    ]]
```

> [!NOTE]
> 大稀疏矩阵不要直接 `np.linalg.eig` 后取前 k 个：O(n³) 的时间和内存都吃不消。用 `scipy.sparse.linalg.eigs`（一般矩阵，隐式重启 Arnoldi）或 `eigsh`（对称矩阵，Lanczos），通过 `k`、`which`、`tol`、`maxiter` 控制；只求主特征对时，手写幂迭代/反幂法往往更简单。

<details>
<summary>数学推导（可选看）：幂迭代为什么收敛、反幂法与 QR 迭代的细节</summary>

**幂迭代收敛**：设 $A$ 可对角化，$A\mathbf{v}_i=\lambda_i\mathbf{v}_i$，$|\lambda_1|>|\lambda_2|\ge\cdots$。把初始向量展开为 $\mathbf{x}_0=\sum_i c_i\mathbf{v}_i$，则

$$
A^k\mathbf{x}_0=\sum_i c_i\lambda_i^k\mathbf{v}_i
=\lambda_1^k\left(c_1\mathbf{v}_1+\sum_{i\ge2}c_i\left(\frac{\lambda_i}{\lambda_1}\right)^k\mathbf{v}_i\right)
$$

归一化后，$|\lambda_i/\lambda_1|^k\to0$（$i\ge2$），方向趋于 $\pm\mathbf{v}_1$，收敛速度由 $|\lambda_2/\lambda_1|$ 决定。若 $c_1=0$，主方向分量为零，迭代会收敛到下一个特征方向；若 $|\lambda_1|=|\lambda_2|$（如周期矩阵），方向不收敛。

**Rayleigh 商误差**：对单位向量 $\mathbf{x}$，$R(\mathbf{x})=\mathbf{x}^TA\mathbf{x}$ 满足 $\lambda_{\min}\le R(\mathbf{x})\le\lambda_{\max}$；若 $\mathbf{x}$ 与主特征向量夹角为 $\theta$，则误差量级约为 $(\lambda_1-\lambda_2)\theta^2$，所以 Rayleigh 商通常比特征向量收敛得更快。

**反幂法**：对 $A-\sigma I$ 做幂迭代等价于反复解 $(A-\sigma I)\mathbf{y}=\mathbf{x}$ 并归一化。因为 $(A-\sigma I)^{-1}$ 的特征值是 $(\lambda_i-\sigma)^{-1}$，模最大者对应离 $\sigma$ 最近的 $\lambda_i$，所以收敛到最靠近 σ 的特征对；σ 取 Rayleigh 商时即“Rayleigh 商迭代”，收敛很快但需要解线性方程组。

**QR 迭代**：$A_k=Q_kR_k$，$A_{k+1}=R_kQ_k=Q_k^TA_kQ_k$，相似不变特征值。对实对称矩阵，可先化为三对角；收敛后非对角元趋于零，对角元即特征值。对一般实矩阵，收敛到实 Schur 形（准上三角），1×1 块给实特征值、2×2 块给复共轭对。无位移的 QR 迭代可能很慢；Wilkinson 位移取右下角 2×2 块的特征值中较接近右下角的一个，把位移从 Aₖ 中减去、迭代后再加回，可显著加速。

</details>

## 手算与 NumPy 验证

把前面的算例合并成两段可运行脚本：第一段验证特征值、对角化、矩阵幂、亏损矩阵与 Fibonacci 矩阵；第二段验证谱定理、正定判据、马尔可夫链收敛与幂迭代。`eig` 返回的特征向量符号可能和手算相反，所以代码用显式 P 与 D，避免依赖符号约定。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# 1) 特征值、对角化与矩阵幂
A = np.array([[2.0, 1.0], [1.0, 2.0]])
vals, vecs = np.linalg.eig(A)
print("eigenvalues =", vals)
print("eigenvectors (columns) =\n", vecs)

P = np.array([[1.0, 1.0], [1.0, -1.0]]) / np.sqrt(2)
D = np.diag([3.0, 1.0])
print("max |A - P D P^-1| =", f"{np.abs(A - P @ D @ np.linalg.inv(P)).max():.2e}")
A10 = P @ np.diag([3.0 ** 10, 1.0]) @ P.T
print("A^10 =\n", np.round(A10))

# 2) 3×3 对称矩阵与剪切矩阵
B = np.array([[4.0, 1.0, 1.0], [1.0, 4.0, 1.0], [1.0, 1.0, 4.0]])
print("eig(B) =", np.linalg.eigvals(B))
print("trace(B) =", np.trace(B), " det(B) =", round(np.linalg.det(B), 10))
S = np.array([[1.0, 1.0], [0.0, 1.0]])
print("eig(S) =", np.linalg.eigvals(S))
print("rank(S - I) =", np.linalg.matrix_rank(S - np.eye(2)))
F = np.array([[1.0, 1.0], [1.0, 0.0]])
print("eig(Fibonacci) =", np.linalg.eigvals(F))
```

输出：

```text
eigenvalues = [3. 1.]
eigenvectors (columns) =
 [[ 0.7071 -0.7071]
  [ 0.7071  0.7071]]
max |A - P D P^-1| = 0.00e+00
A^10 =
 [[29525. 29524.]
  [29524. 29525.]]
eig(B) = [6. 3. 3.]
trace(B) = 12.0  det(B) = 54.0
eig(S) = [1. 1.]
rank(S - I) = 1
eig(Fibonacci) = [ 1.618 -0.618]
```

`max |A − P D P⁻¹|` 在机器精度量级，说明对角化关系成立；B 的特征值 6、3、3 与迹 12、行列式 54 对得上；剪切矩阵特征值为 1、1 但 `rank(S − I) = 1`，几何重数 1 小于代数重数 2，因此不可对角化。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# 1) 谱定理：A = Q Lambda Q^T
A = np.array([[2.0, 1.0], [1.0, 2.0]])
w, Q = np.linalg.eigh(A)
print("eigh(A) =", w)
print("max |A - Q diag(w) Q^T| =", f"{np.abs(A - Q @ np.diag(w) @ Q.T).max():.2e}")

# 2) 正定性：顺序主子式与特征值
for name, M in (("PD", np.array([[2.0, 1.0], [1.0, 2.0]])),
                ("indef", np.array([[1.0, 2.0], [2.0, 1.0]])),
                ("PSD", np.array([[1.0, 1.0], [1.0, 1.0]]))):
    minors = [float(M[0, 0]), round(float(np.linalg.det(M)), 10)]
    print(name, "leading minors =", minors, " eigenvalues =", np.linalg.eigvalsh(M))

# 3) 马尔可夫链收敛
P = np.array([[0.8, 0.3], [0.2, 0.7]])
for k in (1, 2, 5, 20):
    print(f"P^{k} =\n", np.round(np.linalg.matrix_power(P, k), 4))
print("eig(P) =", np.linalg.eigvals(P))

# 4) 幂迭代
M = np.array([[6.0, 2.0], [2.0, 3.0]])
x = np.array([1.0, 0.0])
for _ in range(10):
    x = M @ x
    x = x / np.linalg.norm(x)
print("power iteration x =", np.round(x, 4))
print("Rayleigh quotient =", f"{x @ M @ x:.4f}")
print("eig(M) =", np.linalg.eigvals(M))
```

输出：

```text
eigh(A) = [1. 3.]
max |A - Q diag(w) Q^T| = 4.44e-16
PD leading minors = [2.0, 3.0]  eigenvalues = [1. 3.]
indef leading minors = [1.0, -3.0]  eigenvalues = [-1.  3.]
PSD leading minors = [1.0, 0.0]  eigenvalues = [0. 2.]
P^1 =
 [[0.8 0.3]
 [0.2 0.7]]
P^2 =
 [[0.7  0.45]
 [0.3  0.55]]
P^5 =
 [[0.6125 0.5812]
 [0.3875 0.4188]]
P^20 =
 [[0.6 0.6]
 [0.4 0.4]]
eig(P) = [1.  0.5]
power iteration x = [0.8944 0.4472]
Rayleigh quotient = 7.0000
eig(M) = [7. 2.]
```

三组正定样例的顺序主子式与特征值符号完全对应；马尔可夫链 P²⁰ 已收敛到极限矩阵；幂迭代的 Rayleigh 商为 7.0000。注意 `P^20` 的打印结果只是 4 位小数下的 0.6，实际误差约 10⁻⁶ 量级。

## 面试高频与速查

**Q：特征值和奇异值是什么关系？**
A：对任意矩阵 A，奇异值是 AᵀA（或 AAᵀ）特征值的非负平方根，记作 σᵢ。方阵的特征值可以是负数、零或复数；奇异值一定非负。A 对称半正定时两者相同；A 对称但不定时，奇异值是特征值的绝对值。面试里常追问“为什么 SVD 对任意矩阵都存在，而特征分解不一定”，答案就是 AᵀA 半正定、必有正交特征基。

**Q：为什么实对称矩阵一定能正交对角化？**
A：谱定理：实对称矩阵的特征值为实数；不同特征值的特征向量自动正交；重特征值的特征空间内可再用 Gram-Schmidt 取正交基。三步合起来给出 n 个标准正交特征向量，拼成 Q 后 `Q^T A Q = Λ`。工程上直接 `np.linalg.eigh`。

**Q：什么时候矩阵不可对角化？**
A：某个特征值的几何重数小于代数重数，即特征空间维数不够。典型例子是剪切矩阵 `[[1, 1], [0, 1]]`：特征值 1 重数为 2，但 `rank(S − I) = 1`，几何重数只有 1。重根不是问题，`2I` 仍然可对角化；关键是特征向量够不够。

**Q：为什么用 `eigh` 而不是 `eig`？**
A：`eigh` 只针对对称/Hermitian 矩阵，利用结构保证实特征值、正交特征向量、升序输出，数值更稳、更快；`eig` 处理一般矩阵，可能返回复数，特征向量也不保证正交。如果矩阵只是“近似对称”，先检查 `np.allclose(A, A.T)` 或显式对称化，别把不对称矩阵硬塞给 `eigh`。

**Q：幂迭代为什么会失败？**
A：主特征值不唯一（|λ₁| = |λ₂|，如周期矩阵）；初始向量恰好落在主特征向量的正交补里；矩阵可约导致多个闭类；或者收敛太慢（|λ₂/λ₁| 接近 1）。处理：随机初始化、多次重启、检查残差；求其他特征值用反幂法/位移，或换 `scipy.sparse.linalg.eigs`。

**Q：PageRank 为什么加阻尼因子？**
A：现实链接图有悬挂节点（出度为 0）、周期结构和多个连通分量，直接迭代可能不收敛或稳态不唯一。加随机跳转后 `G = dP + (1−d)/n · 11ᵀ` 变成正矩阵，由 Perron–Frobenius 保证唯一稳态；d 一般取 0.85，d 越小收敛越快但结果越接近均匀。

**Q：正定矩阵在工程里怎么用？**
A：协方差矩阵半正定（满秩时正定），Hessian 正定说明局部极小，Cholesky 分解要求正定，多元高斯采样用 `L @ z`。检查时先看特征值是否全正（`eigvalsh` 最小值 > 0），大矩阵用 `cholesky` 是否抛 `LinAlgError`；记得先对称化。

**Q：谱半径和系统稳定性什么关系？**
A：离散系统 x_{k+1} = Ax_k 稳定（有界并收敛到 0）当且仅当所有特征值模严格小于 1，即谱半径 ρ(A) < 1；连续系统 x' = Ax 稳定当且仅当所有特征值实部小于 0。工程上不一定要算全部特征值，幂迭代可估最大模，Gershgorin 圆盘可给粗略界。

**Q：`eig` 返回复数怎么办？**
A：实矩阵的复特征值一定成共轭对出现。先检查虚部：`np.abs(w.imag).max() < 1e-10` 判断是否“本质实数”；需要转实数时用 `np.real_if_close`。但若矩阵本应对称，先回查数据或对称化，不要急着取实部——取实部会把错误藏起来。

**Q：大矩阵怎么求特征值？**
A：不要展开特征多项式，也不要对 10⁴ 阶稠密矩阵直接 `eig`。稀疏/大规模场景用 `scipy.sparse.linalg.eigs`/`eigsh`（ARPACK），只求 k 个；对称正定可用 Lanczos；只求主特征对用幂迭代；关注谱隙、收敛容差与重启次数。工业场景还要考虑矩阵是否对称、是否只存矩阵向量乘法。

**一句话记住**：

- 特征值管“缩放”，特征向量管“方向”；迹是特征值之和，行列式是特征值之积；实对称用 `eigh`，一般矩阵用 `eig`。
- 不可对角化不是“重根”的错，而是“特征向量不够”；看几何重数是否等于代数重数。
- 正定：特征值全正 / 顺序主子式全正（对称）/ Cholesky 成功；三者等价。
- 马尔可夫稳态是特征值 1 的特征向量；收敛快慢看次大特征值模，PageRank 的阻尼让稳态唯一。
- 幂迭代只求主特征对，收敛比约为 |λ₂/λ₁|；大稀疏矩阵用 ARPACK，不要硬算全部。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 把对角线元素直接当特征值 | 只有三角矩阵、对角矩阵才成立 | 对一般矩阵解特征方程；可用迹与行列式自检；用 `eigvals` 对照 |
| 认为“有重特征值就不可对角化” | 混淆代数重数与几何重数 | 检查每个特征值的 `n - rank(A - λI)` 是否等于代数重数；`2I` 可对角化，剪切矩阵不可 |
| 把相似当成相等，或把 `A = P D P^{-1}` 写成 `P^{-1} D P` | 坐标变换方向混淆 | 用“P 的列是特征向量”验证 `A @ P == P @ D`；再检查 P 是否可逆 |
| 实对称矩阵用普通 `eig` 后特征向量不正交 | 数值算法与退化特征值导致基不唯一 | 用 `eigh`；对重特征值在特征空间内做 Gram-Schmidt；验证 `Q.T @ Q` |
| 认为所有特征向量都两两正交 | 只有对称/Hermitian 矩阵的不同特征值才自动正交 | 一般矩阵特征向量可能不正交；先验证 `A == A.T` |
| 幂迭代收敛到错误方向 | 主特征值不唯一、初始向量与主特征方向正交，或矩阵可约/周期 | 随机初始化、多次重启；检查特征值模的间隙；必要时反幂法或 QR |
| 对非对称矩阵用 Sylvester 顺序主子式判正定 | Sylvester 判据要求矩阵对称 | 先取对称部分 `(A + A.T)/2`，或直接 `eigvalsh`；见 `[[1,10],[0,1]]` 反例 |
| 马尔可夫链按行随机建模，却按列向量更新 | 行随机与列随机是两套转置约定 | 明确 `p_{k+1} = P p_k` 时 P 应为列随机；稳态满足 `P @ pi == pi`；检查 `P.sum(axis=0)` |
| 认为 `P^k` 一定会收敛 | 矩阵可约（多闭类）或周期（模为 1 但不等于 1） | 检查不可约性与非周期性；PageRank 类场景加阻尼；检查次大特征值模 |
| 用 `eig` 求对称矩阵却抱怨特征值是复数 | 输入数据有噪声导致轻微不对称，或把非对称矩阵误当对称 | 检查 `max |A - A.T|`；真的对称就用 `eigh`；不要直接 `np.real` 掩盖问题 |
| 拿 `np.linalg.eig` 对 5000×5000 稀疏矩阵求主特征向量 | 稠密算法 O(n³) 内存爆掉 | 用 `scipy.sparse.linalg.eigs`/`eigsh` 或手写幂迭代；只存稀疏矩阵 |

### 排错命令与定位步骤

下面几条可以直接在 Python 环境里跑（把 `A`、`P` 换成你的矩阵），用来定位“特征值不对/不稳定/不收敛”：

```bash
# 1) 先看是不是对称矩阵：不是对称就别用 eigh
python -c "import numpy as np; A=np.array([[2.,1.],[1.,2.]]); print('symmetric:', np.allclose(A, A.T), 'max asym:', np.abs(A-A.T).max())"

# 2) eig 与 eigh 对照；检查特征向量残差与正交性
python -c "import numpy as np; A=np.array([[2.,1.],[1.,2.]]); w,V=np.linalg.eigh(A); print('eig:', w); print('residual:', np.abs(A@V - V*w).max()); print('orth:', np.abs(V.T@V-np.eye(len(w))).max())"

# 3) 迹/行列式自检：复数特征值要用 sum 和 prod
python -c "import numpy as np; A=np.array([[4.,1.,1.],[1.,4.,1.],[1.,1.,4.]]); w=np.linalg.eigvals(A); print('sum:', w.sum(), 'trace:', np.trace(A)); print('prod:', np.prod(w), 'det:', np.linalg.det(A))"

# 4) 幂迭代是否真的收敛：看残差，不只看迭代次数
python - <<'PY'
import numpy as np
M = np.array([[6., 2.], [2., 3.]])
x = np.array([1., 0.])
for _ in range(10):
    x = M @ x
    x = x / np.linalg.norm(x)
lam = x @ M @ x
print("residual:", np.linalg.norm(M @ x - lam * x))
PY

# 5) 马尔可夫：检查列随机与稳态残差；damping 后看次大特征值模
python -c "import numpy as np; P=np.array([[0.8,0.3],[0.2,0.7]]); print('col sums:', P.sum(axis=0)); r=np.linalg.matrix_power(P, 100)[:,0]; print('stationary:', r, 'residual:', np.linalg.norm(P@r-r))"
```

定位顺序建议：先验证输入（对称性、列和、NaN/Inf），再验证分解恒等式（`A @ V ≈ V @ diag(w)`），再验证精度（残差、条件数、迭代历史），最后才怀疑算法本身。绝大多数“特征值算错”是输入不对称、行/列约定反了、或者把重根当成不可对角化。

### 工程实践建议

- **优先用结构**：对称用 `eigh`，三角直接取对角，稀疏用 `scipy.sparse`，只求主特征对用幂迭代；不要一上来就 `eig` 全谱。
- **检查输入**：分解前断言 `np.isfinite(A).all()`、对称性（若适用）、马尔可夫列和；这些断言比调试特征值便宜得多。
- **检查条件数**：`np.linalg.cond(A)` 过大时，特征向量对扰动很敏感，特征值仍可能稳定；不要把特征向量方向当作“唯一真相”。
- **不要手写 QP 求解器**：需要 PageRank、谱聚类、特征值优化时，先看 `networkx`、`scipy`、`scikit-learn` 是否已有成熟实现；手写幂迭代适合理解与超大规模定制。
- **记录数值约定**：行/列随机、特征值升序/降序、归一化方式、复特征值处理，都写进 README 或接口注释，避免上下游对接时整体转置或符号翻转。
- **随机初始化的幂迭代至少跑两次**：比较结果与残差；若方向差异大，说明主特征值不唯一或谱隙太小，应改用块幂迭代/ARPACK。

## 实战小任务

**任务：迷你 PageRank——12 个页面的排行榜**（约 20 分钟）

**目标**：从链接关系构造列随机转移矩阵，用带阻尼的幂迭代求稳态，输出 Top-5 页面；验证稳态方程与概率归一化，并观察阻尼因子 d 对收敛速度的影响。

**步骤**：

1. 新建 `pagerank_mini.py`，写入下面的代码。
2. 运行 `python pagerank_mini.py`，记录 Top-5、迭代次数和残差。
3. 把 `d` 分别改成 0.5、0.85、0.99 再跑，记录迭代次数与 Top-5 的变化。
4. 可选：删掉“悬挂节点 11 → 均匀跳转”的处理，观察列和不再为 1 时结果如何坏掉。

```python
import numpy as np

# 12 个页面：节点 0..11，值为它指向的页面；节点 11 没有出链（悬挂节点）
EDGES = {0: [1, 2], 1: [2, 3], 2: [0], 3: [0, 4], 4: [5], 5: [3, 6],
         6: [7], 7: [8], 8: [6, 9], 9: [10], 10: [11], 11: []}
N = len(EDGES)


def build_transition(edges):
    """构造列随机矩阵：P[j, i] 表示从 i 跳到 j 的概率。"""
    n = len(edges)
    P = np.zeros((n, n))
    for i, outs in edges.items():
        if outs:
            for j in outs:
                P[j, i] = 1.0 / len(outs)
        else:
            P[:, i] = 1.0 / n          # 悬挂节点：均匀跳到任意页面
    return P


def pagerank(P, d=0.85, tol=1e-12, max_iter=500):
    n = P.shape[0]
    r = np.full(n, 1.0 / n)           # 初始均匀分布
    for it in range(1, max_iter + 1):
        r_new = d * (P @ r) + (1.0 - d) / n
        if np.linalg.norm(r_new - r, 1) < tol:
            return r_new, it
        r = r_new
    return r, max_iter


P = build_transition(EDGES)
assert np.allclose(P.sum(axis=0), 1.0), "列和必须为 1"
r, iters = pagerank(P)
residual = np.linalg.norm(0.85 * (P @ r) + 0.15 / N - r, 1)

print("iterations =", iters)
print("residual =", f"{residual:.2e}")
print("sum(r) =", f"{r.sum():.6f}")
top = np.argsort(r)[::-1][:5]
print("top-5 =", [(int(i + 1), round(float(r[i]), 4)) for i in top])

for d in (0.5, 0.85, 0.99):
    _, it = pagerank(P, d=d)
    print(f"d={d}: iterations={it}")
```

**预期输出**（不同 NumPy/BLAS 版本可能在小数末位有差异，迭代次数允许 ±3）：

```text
iterations = 87
residual = 7.30e-13
sum(r) = 1.000000
top-5 = [(1, 0.1495), (3, 0.1159), (9, 0.093), (8, 0.0885), (7, 0.0833)]
d=0.5: iterations=31
d=0.85: iterations=87
d=0.99: iterations=186
```

**验收标准**：

- 稳态向量各分量非负、总和为 1（误差 < 10⁻⁹）；
- 稳态残差 `‖dPr + (1−d)/n − r‖₁ < 10⁻¹⁰`；
- Top-5 顺序为页面 1、3、9、8、7；页面 1 的分数约 0.1495；
- 能解释为什么 d 越小迭代次数越少，以及 d=0.99 时 Top-5 为什么发生变化（更接近均匀分布，链接结构的差异被削弱）；
- 悬挂节点必须被正确处理，否则 `P.sum(axis=0)` 不为全 1，`assert` 会失败。

**可选扩展**：

1. 把“悬挂节点均匀跳转”换成“跳转到随机页面”之外的策略，或给每个页面加个性化跳转向量，实现 Personalized PageRank。
2. 把图换成 1000 个节点的随机有向图，对比 `np.linalg.matrix_power`、幂迭代和 `networkx.pagerank` 的耗时。
3. 让 d 在 0.5 到 0.99 之间扫描，画“迭代次数—d”曲线，解释它与次大特征值模的关系。

## 本章小结

- 特征值/特征向量满足 `A v = λ v`；迹等于特征值之和、行列式等于特征值之积；特征空间维数是几何重数，特征多项式的根重数是代数重数。
- 可对角化等价于有 n 个线性无关特征向量，也等价于每个特征值的几何重数等于代数重数；对角化后用 `A^k = P D^k P^{-1}` 算幂和递推。
- 谱定理：`A = Q Λ Q^T = Σ λᵢ qᵢqᵢᵀ`；Rayleigh 商夹在最小与最大特征值之间，是幂迭代和 PCA 的理论起点。
- 正定等价于特征值全正、对称矩阵顺序主子式全正、Cholesky 成功；它关系到优化中的局部极小、协方差矩阵与高斯采样。
- 马尔可夫稳态是特征值 1 的特征向量；收敛速度看次大特征值模；PageRank 用阻尼保证唯一稳态；幂迭代求主特征对，QR 类算法求全谱。
- 遇到问题先查：对称性/列和/NaN、残差与正交性、条件数与谱隙、行/列约定；大稀疏矩阵换 ARPACK，不要硬算全谱。

## 动手练习与思考题

**练习 1**：设 `A = [[3, 1], [1, 3]]`。求特征值、特征向量，写出 `A = P D P^{-1}`，并计算 `A^5` 与一般公式 `A^n`。

<details>
<summary>参考答案与解题思路</summary>

特征多项式：

$$
\det(A-\lambda I)=(3-\lambda)^2-1=0\implies \lambda=4\ \text{or}\ \lambda=2
$$

对 $\lambda=4$：$A-4I=\begin{bmatrix}-1&1\\1&-1\end{bmatrix}$，特征向量 $\mathbf{v}_1=(1,1)^T$。对 $\lambda=2$：$A-2I=\begin{bmatrix}1&1\\1&1\end{bmatrix}$，特征向量 $\mathbf{v}_2=(1,-1)^T$。取

$$
P=\begin{bmatrix}1&1\\1&-1\end{bmatrix},\quad D=\begin{bmatrix}4&0\\0&2\end{bmatrix},\quad P^{-1}=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}
$$

于是

$$
A^n=P\begin{bmatrix}4^n&0\\0&2^n\end{bmatrix}P^{-1}
=\frac12\begin{bmatrix}4^n+2^n&4^n-2^n\\4^n-2^n&4^n+2^n\end{bmatrix}
$$

取 $n=5$：$4^5=1024$、$2^5=32$，故

$$
A^5=\frac12\begin{bmatrix}1056&992\\992&1056\end{bmatrix}
=\begin{bmatrix}528&496\\496&528\end{bmatrix}
$$

验证：$A^5\mathbf{v}_1=4^5\mathbf{v}_1$、$A^5\mathbf{v}_2=2^5\mathbf{v}_2$，与公式一致。

```python
import numpy as np
A = np.array([[3., 1.], [1., 3.]])
P = np.array([[1., 1.], [1., -1.]])
D = np.diag([4., 2.])
# 对角化求幂：A^5 = P D^5 P^{-1}
print(np.round(P @ np.linalg.matrix_power(D, 5) @ np.linalg.inv(P)).astype(int))
```

</details>

**练习 2**：判断下列矩阵是否可对角化，并说明理由：

1. `A = [[2, 1], [0, 2]]`；
2. `B = [[2, 0], [0, 2]]`；
3. `C = [[2, 1], [1, 2]]`；
4. `D = [[1, 1, 0], [0, 1, 1], [0, 0, 1]]`。

<details>
<summary>参考答案与解题思路</summary>

1. A 是上三角矩阵，特征值为 2、2，代数重数为 2。`A − 2I = [[0, 1], [0, 0]]` 的秩为 1，几何重数为 2 − 1 = 1，小于代数重数，不可对角化。
2. `B = 2I`，任意非零向量都是特征向量，几何重数为 2，等于代数重数 2，可对角化（对任意可逆 P 都有 `P (2I) P⁻¹ = 2I`）。
3. C 的特征值为 3、1，互不相同，故可对角化；实际上它是对称矩阵，必有正交特征基。
4. D 是上三角矩阵，特征值全为 1（代数重数 3）。`D − I = [[0, 1, 0], [0, 0, 1], [0, 0, 0]]` 的秩为 2，几何重数为 3 − 2 = 1，小于 3，不可对角化（一个 3 阶 Jordan 块）。

一般判别法：对每个特征值 λ，计算 `n - rank(A - λI)`；若对所有 λ 都等于其代数重数，则可对角化，否则不可。

```python
import numpy as np
# 逐个看特征值；重根是否可对角化还要看几何重数
for name, M in [("A", [[2,1],[0,2]]), ("B", [[2,0],[0,2]]),
                ("C", [[2,1],[1,2]]), ("D", [[1,1,0],[0,1,1],[0,0,1]])]:
    M = np.array(M, dtype=float)
    print(name, "eig:", np.round(np.linalg.eigvals(M), 3))
```

</details>

**练习 3**：设 `A = [[1, 2], [2, 1]]`。验证 A 是对称矩阵，求特征值与标准正交特征向量，写出谱分解 `A = Q Λ Qᵀ`，并计算 Rayleigh 商 `xᵀAx` 在 x = (1, 0) 处为何介于最小与最大特征值之间。

<details>
<summary>参考答案与解题思路</summary>

特征多项式：

$$
\det(A-\lambda I)=(1-\lambda)^2-4=0\implies \lambda=3\ \text{or}\ \lambda=-1
$$

对 $\lambda=3$：$A-3I=\begin{bmatrix}-2&2\\2&-2\end{bmatrix}$，取 $\mathbf{q}_1=\frac{1}{\sqrt2}(1,1)^T$。对 $\lambda=-1$：$A+I=\begin{bmatrix}2&2\\2&2\end{bmatrix}$，取 $\mathbf{q}_2=\frac{1}{\sqrt2}(1,-1)^T$。两向量正交，验证 $A\mathbf{q}_1=3\mathbf{q}_1$、$A\mathbf{q}_2=-\mathbf{q}_2$。

$$
Q=\frac{1}{\sqrt2}\begin{bmatrix}1&1\\1&-1\end{bmatrix},\qquad \Lambda=\begin{bmatrix}3&0\\0&-1\end{bmatrix}
$$

谱分解为 $A=3\mathbf{q}_1\mathbf{q}_1^T-\mathbf{q}_2\mathbf{q}_2^T$。在 $\mathbf{x}=(1,0)^T$ 处，

$$
R(\mathbf{x})=\frac{\mathbf{x}^TA\mathbf{x}}{\mathbf{x}^T\mathbf{x}}=\frac{1}{1}=1
$$

而 $\lambda_{\min}=-1\le1\le3=\lambda_{\max}$。写成特征基展开 $\mathbf{x}=\frac{1}{\sqrt2}\mathbf{q}_1+\frac{1}{\sqrt2}\mathbf{q}_2$，则 $R(\mathbf{x})$ 是特征值按系数平方加权的平均。

```python
import numpy as np
# 对称矩阵用 eigh：特征值升序、Q 正交
A = np.array([[1., 2.], [2., 1.]])
w, Q = np.linalg.eigh(A)
print("eig:", w, " Q^T Q:\n", np.round(Q.T @ Q))
print("reconstruction error:", f"{np.abs(A - Q @ np.diag(w) @ Q.T).max():.2e}")
```

</details>

**练习 4（思考题）**：

1. 设列随机矩阵 `P = [[0.9, 0.2], [0.1, 0.8]]`。求稳态分布 π、P 的特征值，并写出 `lim_{k→∞} P^k`。
2. 设 `A = [[2, a], [a, 2]]`。求使 A 正定的 a 的取值范围，并解释几何意义。

<details>
<summary>参考答案与解题思路</summary>

**第 1 问**：设 $\boldsymbol{\pi}=(\pi_1,\pi_2)^T$ 满足 $P\boldsymbol{\pi}=\boldsymbol{\pi}$：

$$
0.9\pi_1+0.2\pi_2=\pi_1\implies 0.1\pi_1=0.2\pi_2\implies \pi_1=2\pi_2
$$

结合 $\pi_1+\pi_2=1$，得 $\pi_1=2/3$、$\pi_2=1/3$，即 $\boldsymbol{\pi}=(2/3,1/3)^T$。特征值为 1 与 $\operatorname{tr}(P)-1=1.7-1=0.7$。由于 P 是正矩阵，由 Perron–Frobenius 定理，

$$
\lim_{k\to\infty}P^k=\boldsymbol{\pi}\mathbf{1}^T=\begin{bmatrix}2/3&2/3\\1/3&1/3\end{bmatrix}
$$

收敛速度由 $0.7^k$ 决定。

**第 2 问**：A 对称，顺序主子式为 $\Delta_1=2>0$、$\Delta_2=4-a^2$。由 Sylvester 判据，A 正定当且仅当 $4-a^2>0$，即 $|a|<2$。等价地，特征值为 $2+a$ 与 $2-a$，两者都为正也给出 $-2<a<2$。几何上，$A$ 正定意味着二次型 $2x_1^2+2ax_1x_2+2x_2^2$ 的等值线是椭圆；$|a|=2$ 时退化为两条平行直线（半正定）；$|a|>2$ 时出现双曲线（不定）。

</details>
