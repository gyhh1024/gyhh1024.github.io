---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 7
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 07 · 奇异值分解 SVD 与低秩近似
summary: 由 A^T A 的特征分解推导 SVD 的几何意义（旋转-拉伸-旋转），证明 Eckart-Young 最优低秩近似，实战图像压缩、伪逆与条件数。
---

## 本章目标与前置知识

第 5 章的谱定理说明实对称矩阵可被标准正交特征向量对角化；第 6 章的 QR 把列满秩矩阵化为正交矩阵与上三角矩阵之积。但一般长方形矩阵既不一定可对角化，也可能没有实特征值。**奇异值分解（SVD）**是适用范围最广的“对角化”：任意 $m\times n$ 实矩阵都能写成

$$
A=U\Sigma V^T
$$

其中 $U$、$V$ 是正交矩阵，$\Sigma$ 是长方形意义下的对角矩阵。它把线性变换拆成“旋转 → 沿坐标轴拉伸 → 旋转”，并把四个基本子空间、最小二乘、伪逆、条件数、PCA 与推荐系统统一到同一个框架里。

本章先从几何直观与 $A^TA$ 的特征分解推导 SVD，再证明 Eckart–Young 定理，说明截断前 $k$ 个奇异值为何给出最优秩 $k$ 近似；然后用合成图像做压缩实验，最后讨论伪逆、最小范数解、条件数、数值秩与 PCA。

前置知识：第 5 章的特征值、正交对角化、谱定理与正定矩阵；第 6 章的 QR、投影、最小二乘与条件数；第 3 章的四个子空间。若对“对称矩阵的特征向量正交”还有疑问，建议先回看第 5 章的谱定理证明。

读完本章你应当能够：

- 写出 SVD 的完整与约化形式，解释 $U$、$\Sigma$、$V$ 的形状、列的含义与“旋转-拉伸-旋转”的几何图像。
- 从 $A^TA$ 与 $AA^T$ 的特征分解推导 SVD，并说明四个基本子空间如何由 $U$、$V$ 的列给出。
- 用截断 SVD 构造最优秩 $k$ 近似，计算谱范数与 Frobenius 范数误差，并证明 Eckart–Young 定理的核心结论。
- 估算低秩存储量，解释图像压缩中存储与误差的权衡，并能用 NumPy 完成实验。
- 使用伪逆 $A^+$ 求最小范数最小二乘解，解释伪逆与正规方程的关系。
- 用条件数与奇异值判断数值秩，说明 SVD 与 PCA 的等价性及计算中的注意事项。

## SVD 的定义与几何意义

设 $A\in\mathbb{R}^{m\times n}$，秩为 $r$。**奇异值分解**是指

$$
A=U\Sigma V^T
$$

其中 $U\in\mathbb{R}^{m\times m}$ 与 $V\in\mathbb{R}^{n\times n}$ 都是正交矩阵（$U^TU=I$、$V^TV=I$），$\Sigma\in\mathbb{R}^{m\times n}$ 是对角矩阵：对角线上是

$$
\sigma_1\ge\sigma_2\ge\cdots\ge\sigma_r>0,\qquad \sigma_{r+1}=\cdots=\sigma_{\min(m,n)}=0
$$

这些非负对角元称为 $A$ 的**奇异值**。把 $U$、$V$ 按列分块：

$$
U=[\mathbf{u}_1\ \cdots\ \mathbf{u}_m],\qquad V=[\mathbf{v}_1\ \cdots\ \mathbf{v}_n]
$$

则 $A\mathbf{v}_i=\sigma_i\mathbf{u}_i$，$A^T\mathbf{u}_i=\sigma_i\mathbf{v}_i$（$i\le r$）；对 $i>r$，$A\mathbf{v}_i=\mathbf{0}$、$A^T\mathbf{u}_i=\mathbf{0}$。也就是说，**右奇异向量 $\mathbf{v}_i$ 被 $A$ 映到左奇异向量 $\mathbf{u}_i$ 的方向，长度乘以 $\sigma_i$**。因此

- $C(A)=\operatorname{span}\{\mathbf{u}_1,\dots,\mathbf{u}_r\}$；
- $N(A^T)=\operatorname{span}\{\mathbf{u}_{r+1},\dots,\mathbf{u}_m\}$；
- $C(A^T)=\operatorname{span}\{\mathbf{v}_1,\dots,\mathbf{v}_r\}$；
- $N(A)=\operatorname{span}\{\mathbf{v}_{r+1},\dots,\mathbf{v}_n\}$。

这四个等式是第 3 章“四个基本子空间”的 SVD 版本：$U$ 的前 $r$ 列与后 $m-r$ 列分别给列空间与左零空间，$V$ 的前 $r$ 列与后 $n-r$ 列分别给行空间与零空间，且每组都是标准正交基。矩阵 $A$ 在这两组基下的表示就是 $\Sigma$：前 $r$ 个坐标乘 $\sigma_i$，其余坐标被映成零。这就是“最彻底的坐标变换”。

工程中更常用**约化 SVD（thin SVD）**：只保留非零（或前 $k$ 个）奇异值，

$$
A=U_r\Sigma_rV_r^T,\qquad U_r\in\mathbb{R}^{m\times r},\quad \Sigma_r\in\mathbb{R}^{r\times r},\quad V_r\in\mathbb{R}^{n\times r}
$$

其中 $U_r^TU_r=I_r$、$V_r^TV_r=I_r$。当 $m\gg n$ 或 $n\gg m$ 时，约化形式能显著节省存储。需要截断到秩 $k$ 时，直接用 $U_k\Sigma_kV_k^T$，无需构造完整的 $U$、$V$。

**几何意义**：把 $V^T$ 看作一次旋转（或反射），它把单位球 $\{\|\mathbf{x}\|=1\}$ 转到坐标轴方向；接着 $\Sigma$ 沿各坐标轴把半径拉伸 $\sigma_i$ 倍（并把 $n-r$ 个方向压成零）；最后 $U$ 再旋转（或反射）到输出空间。于是**单位球被 $A$ 映成半轴长为 $\sigma_1,\dots,\sigma_r$ 的椭球**，若 $r<\min(m,n)$ 则椭球落在低维子空间中。对 $n=2$ 且 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$，奇异值为 $3,1$，单位圆被映成半轴为 $3$ 与 $1$ 的椭圆，长轴方向为 $(1,1)$、短轴方向为 $(1,-1)$——这两个方向恰好也是 $A$ 的特征方向，因为该矩阵对称。一般矩阵的左右奇异向量不同，椭圆的长短轴方向由 $U$ 的前两列给出，而输入圆上对应的半径方向由 $V$ 的前两列给出。

```svg
<!-- caption: 图 7-1：SVD 的几何——V^T 旋转输入圆，Σ 沿主轴拉伸，U 旋转到输出椭圆；半轴长度就是奇异值 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="i1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="i1-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="i1-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="i1-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="i1-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">SVD 的几何：先旋转 V^T，再沿主轴拉伸 Σ，最后旋转 U</text>

  <!-- 左：单位圆 -->
  <rect x="25" y="48" width="310" height="296" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="180" y="72" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">输入：单位圆，V 的列定出旋转轴</text>
  <line x1="55" y1="190" x2="320" y2="190" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#i1-ink)"/>
  <line x1="160" y1="305" x2="160" y2="78" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#i1-ink)"/>
  <circle cx="160" cy="190" r="50" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2" stroke-dasharray="5,3" opacity="0.85"/>
  <line x1="160" y1="190" x2="195" y2="225" stroke="var(--svg-accent)" stroke-width="2.4" marker-end="url(#i1-acc)"/>
  <line x1="160" y1="190" x2="195" y2="155" stroke="var(--svg-teal)" stroke-width="2.4" marker-end="url(#i1-teal)"/>
  <circle cx="160" cy="190" r="3" fill="var(--svg-ink)"/>
  <text x="150" y="206" font-size="10" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="204" y="232" font-size="10" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">v1</text>
  <text x="204" y="152" font-size="10" font-weight="bold" fill="var(--svg-teal)" text-anchor="start">v2</text>
  <text x="180" y="262" font-size="10" fill="var(--svg-muted)" text-anchor="middle">‖v‖ = 1</text>
  <text x="180" y="326" font-size="10" fill="var(--svg-muted)" text-anchor="middle">V^T：正交变换，不改变长度</text>

  <!-- 中间箭头 -->
  <line x1="350" y1="190" x2="400" y2="190" stroke="var(--svg-amber)" stroke-width="2.2" marker-end="url(#i1-amber)"/>
  <text x="375" y="178" font-size="11" font-weight="bold" fill="var(--svg-amber)" text-anchor="middle">A</text>
  <text x="375" y="214" font-size="10" fill="var(--svg-muted)" text-anchor="middle">V^T → Σ → U</text>

  <!-- 右：椭圆 -->
  <rect x="415" y="48" width="360" height="296" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="595" y="72" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">像：椭圆，半轴为 σ1 = 3 与 σ2 = 1</text>
  <line x1="440" y1="190" x2="765" y2="190" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#i1-ink)"/>
  <line x1="575" y1="322" x2="575" y2="78" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#i1-ink)"/>
  <ellipse cx="575" cy="190" rx="150" ry="50" transform="rotate(45 575 190)" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2" opacity="0.85"/>
  <line x1="575" y1="190" x2="681" y2="296" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#i1-acc)"/>
  <line x1="575" y1="190" x2="610" y2="155" stroke="var(--svg-teal)" stroke-width="2.6" marker-end="url(#i1-teal)"/>
  <circle cx="575" cy="190" r="3" fill="var(--svg-ink)"/>
  <text x="565" y="206" font-size="10" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="688" y="292" font-size="10" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">u1</text>
  <text x="688" y="310" font-size="10" fill="var(--svg-accent)" text-anchor="start">σ1 = 3</text>
  <text x="618" y="150" font-size="10" font-weight="bold" fill="var(--svg-teal)" text-anchor="start">u2</text>
  <text x="618" y="134" font-size="10" fill="var(--svg-teal)" text-anchor="start">σ2 = 1</text>
  <text x="595" y="334" font-size="10" fill="var(--svg-muted)" text-anchor="middle">本图 U = V（A 对称）；一般 U ≠ V</text>
</svg>
```

对 $n\times n$ 方阵，取行列式绝对值：$\det(A)=\det(U)\det(\Sigma)\det(V^T)=\pm\prod_{i=1}^n\sigma_i$。因此**奇异值乘积等于行列式绝对值**，也解释了为什么“一个奇异值很小”就意味着矩阵接近奇异。矩阵的谱范数（2-范数）等于最大奇异值，Frobenius 范数等于奇异值平方和的平方根：

$$
\|A\|_2=\sigma_1,\qquad \|A\|_F=\sqrt{\sum_{i=1}^{r}\sigma_i^2}
$$

Frobenius 范数就是“把矩阵所有元素平方相加再开方”，它等于奇异值向量的 $L_2$ 范数。第 5 章的 $\sum\lambda_i^2$ 与这里的 $\sum\sigma_i^2$ 在对称矩阵上一致；一般矩阵则必须用奇异值。

## 由 $A^TA$ 与 $AA^T$ 推导 SVD

SVD 的存在性可以借助第 5 章的谱定理证明。设 $A$ 是 $m\times n$ 实矩阵，考察 $A^TA$：

- 它是对称的：$(A^TA)^T=A^TA$；
- 它是半正定的：$\mathbf{x}^TA^TA\mathbf{x}=\|A\mathbf{x}\|_2^2\ge 0$。

由谱定理，存在正交矩阵 $V=[\mathbf{v}_1\ \cdots\ \mathbf{v}_n]$ 与实对角矩阵 $\Lambda=\operatorname{diag}(\lambda_1,\dots,\lambda_n)$，使

$$
A^TA=V\Lambda V^T,\qquad \lambda_1\ge\cdots\ge\lambda_n\ge 0
$$

令 $\sigma_i=\sqrt{\lambda_i}$，并按降序排列。由于 $\lambda_i$ 非负，$\sigma_i$ 是良定义的。对 $\lambda_i>0$，定义

$$
\mathbf{u}_i=\frac{A\mathbf{v}_i}{\sigma_i},\qquad i=1,\dots,r
$$

其中 $r=\operatorname{rank}(A)=\operatorname{rank}(A^TA)$。这些 $\mathbf{u}_i$ 两两正交且长度为 $1$：

$$
\mathbf{u}_i\cdot\mathbf{u}_j=\frac{\mathbf{v}_i^TA^TA\mathbf{v}_j}{\sigma_i\sigma_j}
=\frac{\lambda_j\,\mathbf{v}_i^T\mathbf{v}_j}{\sigma_i\sigma_j}
=\frac{\lambda_j}{\sigma_i\sigma_j}\delta_{ij}
=\delta_{ij}
$$

第一行用了 $A^TA\mathbf{v}_j=\lambda_j\mathbf{v}_j$，第二行用了 $V$ 的正交性。于是 $\{\mathbf{u}_1,\dots,\mathbf{u}_r\}$ 是 $C(A)$ 的一组标准正交基（因为 $A\mathbf{v}_i=\sigma_i\mathbf{u}_i\ne\mathbf{0}$，且 $\dim C(A)=r$）。再在正交补 $N(A^T)$ 中任取标准正交基 $\{\mathbf{u}_{r+1},\dots,\mathbf{u}_m\}$，补全为 $\mathbb{R}^m$ 的正交矩阵 $U$。对 $i>r$，$\lambda_i=0$，故

$$
\|A\mathbf{v}_i\|_2^2=\mathbf{v}_i^TA^TA\mathbf{v}_i=\lambda_i=0\implies A\mathbf{v}_i=\mathbf{0}
$$

现在验证 $A=U\Sigma V^T$：两边在第 $i$ 个右奇异向量上的作用相同——当 $i\le r$ 时，右边 $U\Sigma V^T\mathbf{v}_i=U\Sigma\mathbf{e}_i=\sigma_i\mathbf{u}_i=A\mathbf{v}_i$；当 $i>r$ 时，右边为 $\mathbf{0}=A\mathbf{v}_i$。由于 $\{\mathbf{v}_i\}$ 是 $\mathbb{R}^n$ 的基，等式在所有向量上成立。类似地，$AA^T$ 的特征分解给出相同的非零特征值 $\lambda_i=\sigma_i^2$ 与左奇异向量 $\mathbf{u}_i$：

$$
AA^T=U\Lambda' U^T,\qquad \Lambda'=\operatorname{diag}(\lambda_1,\dots,\lambda_r,0,\dots,0)
$$

因此：

- $A^TA$ 的非零特征值是 $\sigma_i^2$，对应右奇异向量 $\mathbf{v}_i$；
- $AA^T$ 的非零特征值同样是 $\sigma_i^2$，对应左奇异向量 $\mathbf{u}_i$；
- $A$ 的奇异值就是 $A^TA$（或 $AA^T$）特征值的平方根，按降序排列。

**算例**：取

$$
A=\begin{bmatrix}3&0\\4&5\end{bmatrix}
$$

先算

$$
A^TA=\begin{bmatrix}25&20\\20&25\end{bmatrix}
$$

其特征值为 $45$ 与 $5$，故奇异值 $\sigma_1=\sqrt{45}=3\sqrt5\approx6.7082$、$\sigma_2=\sqrt5\approx2.2361$。特征向量：$\lambda=45$ 对应 $\mathbf{v}_1=\frac{1}{\sqrt2}(1,1)^T$；$\lambda=5$ 对应 $\mathbf{v}_2=\frac{1}{\sqrt2}(1,-1)^T$。于是

$$
\mathbf{u}_1=\frac{A\mathbf{v}_1}{\sigma_1}=\frac{(3,9)^T/\sqrt2}{3\sqrt5}=\frac{1}{\sqrt{10}}\begin{bmatrix}1\\3\end{bmatrix},\qquad
\mathbf{u}_2=\frac{A\mathbf{v}_2}{\sigma_2}=\frac{(3,-1)^T/\sqrt2}{\sqrt5}=\frac{1}{\sqrt{10}}\begin{bmatrix}3\\-1\end{bmatrix}
$$

拼起来得

$$
U=\frac{1}{\sqrt{10}}\begin{bmatrix}1&3\\3&-1\end{bmatrix},\quad
\Sigma=\begin{bmatrix}3\sqrt5&0\\0&\sqrt5\end{bmatrix},\quad
V=\frac{1}{\sqrt2}\begin{bmatrix}1&1\\1&-1\end{bmatrix}
$$

验证 $U^TU=I$、$V^TV=I$、$U\Sigma V^T=A$。同时 $\operatorname{cond}(A)=\sigma_1/\sigma_2=3$，与第 6 章的结论一致；注意 $A$ 不是对称矩阵，$U\ne V$，左右奇异向量方向不同。

**秩亏算例**：取 $B=\begin{bmatrix}1&2\\2&4\end{bmatrix}$。$B^TB=\begin{bmatrix}5&10\\10&20\end{bmatrix}$，特征值为 $25$ 与 $0$，故奇异值为 $5$ 与 $0$，秩为 $1$。取 $\mathbf{v}_1=\frac{1}{\sqrt5}(1,2)^T$、$\mathbf{v}_2=\frac{1}{\sqrt5}(2,-1)^T$，则

$$
\mathbf{u}_1=\frac{B\mathbf{v}_1}{5}=\frac{1}{\sqrt5}\begin{bmatrix}1\\2\end{bmatrix},\qquad
B=5\mathbf{u}_1\mathbf{v}_1^T
$$

第二个奇异值为零，对 $B$ 没有贡献；$\mathbf{u}_2$ 可在 $N(B^T)$ 中任取与 $\mathbf{u}_1$ 正交的单位向量，例如 $\frac{1}{\sqrt5}(2,-1)^T$。这给出了秩 $1$ 矩阵的完整 SVD。

> [!WARNING]
> 虽然数学上 $\sigma_i=\sqrt{\lambda_i(A^TA)}$，但**数值上不要通过先算 $A^TA$ 再求特征值来获得 SVD**。$A^TA$ 的条件数是 $A$ 的条件数的平方，小奇异值（如 $10^{-8}$）在平方后变成 $10^{-16}$，会被浮点误差淹没。实践应直接调用 `np.linalg.svd` 或 `scipy.linalg.svd`，它们使用双对角化 + QR/Jacobi 等稳定算法；只有手算小矩阵或理论推导时才用 $A^TA$ 路线。

## Eckart–Young 定理与低秩近似

SVD 最有用的推论是：**截断前 $k$ 个奇异值，得到原矩阵在秩 $k$ 矩阵中 Frobenius 范数与谱范数意义下的最优近似。** 记

$$
A_k=\sum_{i=1}^{k}\sigma_i\mathbf{u}_i\mathbf{v}_i^T=U_k\Sigma_kV_k^T,\qquad 0\le k\le r
$$

称 $A_k$ 为 $A$ 的**截断 SVD**（truncated SVD）。**Eckart–Young 定理**指出：对所有秩不超过 $k$ 的 $m\times n$ 矩阵 $B$，都有

$$
\|A-A_k\|_2=\sigma_{k+1},\qquad \|A-A_k\|_F=\sqrt{\sum_{i=k+1}^{r}\sigma_i^2}
$$

并且 $A_k$ 同时达到这两个下界（当 $k=r$ 时误差为零，求和为空）。换言之，

$$
\min_{\operatorname{rank}(B)\le k}\|A-B\|_2=\sigma_{k+1},\qquad
\min_{\operatorname{rank}(B)\le k}\|A-B\|_F=\sqrt{\sum_{i>k}\sigma_i^2}
$$

**谱范数的证明**：设 $B$ 的秩不超过 $k$。则 $\dim N(B)\ge n-k$，而 $\operatorname{span}\{\mathbf{v}_{k+1},\dots,\mathbf{v}_n\}$ 的维数是 $n-k$，两个子空间必有非零交。取单位向量 $\mathbf{x}$ 同时属于两者，则 $B\mathbf{x}=\mathbf{0}$，且 $\mathbf{x}=\sum_{i>k}c_i\mathbf{v}_i$。于是

$$
\|(A-B)\mathbf{x}\|_2=\|A\mathbf{x}\|_2=\left\|\sum_{i>k}c_i\sigma_i\mathbf{u}_i\right\|_2
=\sqrt{\sum_{i>k}c_i^2\sigma_i^2}\ge\sigma_{k+1}\sqrt{\sum_{i>k}c_i^2}=\sigma_{k+1}
$$

故 $\|A-B\|_2\ge\sigma_{k+1}$。取 $B=A_k$，则 $(A-A_k)\mathbf{v}_{k+1}=\sigma_{k+1}\mathbf{u}_{k+1}$，故 $\|A-A_k\|_2=\sigma_{k+1}$，下界可达。

**Frobenius 范数的证明**：用 SVD 的幺正不变性，可把问题化为对角情形。设 $A=\operatorname{diag}(\sigma_1,\dots,\sigma_r,0,\dots)$，$B$ 任意秩 $\le k$。由 von Neumann 迹不等式，

$$
\operatorname{tr}(A^TB)\le\sum_{i=1}^{k}\sigma_i(A)\sigma_i(B)
\le\sqrt{\sum_{i=1}^{k}\sigma_i(A)^2}\cdot\|B\|_F
$$

于是

$$
\|A-B\|_F^2=\|A\|_F^2+\|B\|_F^2-2\operatorname{tr}(A^TB)
\ge\sum_{i=1}^{r}\sigma_i^2+\|B\|_F^2-2\sqrt{\sum_{i=1}^{k}\sigma_i^2}\,\|B\|_F
$$

把 $\|B\|_F$ 看作变量，右侧二次函数在 $\|B\|_F=\sqrt{\sum_{i=1}^{k}\sigma_i^2}$ 处取最小值 $\sum_{i>k}\sigma_i^2$。取 $B=A_k$ 时等号成立，故下界可达。证毕。

**能量视角**：奇异值平方和 $\sum_i\sigma_i^2=\|A\|_F^2$ 可以看作矩阵的“总能量”，截断到秩 $k$ 保留的能量比例为

$$
\eta_k=\frac{\sum_{i=1}^{k}\sigma_i^2}{\sum_{i=1}^{r}\sigma_i^2}
$$

Eckart–Young 定理等价于说：在秩 $k$ 约束下，$A_k$ 最大化保留能量，且最小化误差能量 $\sum_{i>k}\sigma_i^2$。实际选择 $k$ 时，常看能量比例（如 95%、99%）、奇异值“肘部”或交叉验证误差。

**手算算例**：取 $A=\begin{bmatrix}3&1\\1&3\end{bmatrix}$。它是实对称矩阵，特征值与奇异值均为 $4,2$，单位特征向量 $\mathbf{u}_1=\mathbf{v}_1=\frac{1}{\sqrt2}(1,1)^T$、$\mathbf{u}_2=\mathbf{v}_2=\frac{1}{\sqrt2}(1,-1)^T$。秩 $1$ 近似为

$$
A_1=4\mathbf{u}_1\mathbf{u}_1^T=4\cdot\frac12\begin{bmatrix}1&1\\1&1\end{bmatrix}=\begin{bmatrix}2&2\\2&2\end{bmatrix}
$$

残差

$$
A-A_1=\begin{bmatrix}1&-1\\-1&1\end{bmatrix}
$$

其奇异值为 $2,0$，故 $\|A-A_1\|_2=2=\sigma_2$，$\|A-A_1\|_F=\sqrt{2^2+0^2}=2$。能量比例 $\eta_1=4^2/(4^2+2^2)=16/20=80\%$。这个 $2\times 2$ 例子把 Eckart–Young 的三个量（谱误差、Frobenius 误差、能量比例）全部落到具体数字上。

```svg
<!-- caption: 图 7-2：奇异值谱与低秩近似——前 4 个奇异值承载 99.9% 能量，之后是噪声底；截断秩 k 控制存储与误差的权衡 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="j1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">奇异值谱与低秩近似：少数奇异值承载绝大部分能量</text>

  <!-- 左：奇异值条形图 -->
  <rect x="25" y="48" width="455" height="296" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <g stroke="var(--svg-border)" stroke-width="0.8" opacity="0.8">
    <line x1="78" y1="237" x2="455" y2="237"/>
    <line x1="78" y1="182" x2="455" y2="182"/>
    <line x1="78" y1="127" x2="455" y2="127"/>
    <line x1="78" y1="72" x2="455" y2="72"/>
  </g>
  <line x1="75" y1="292" x2="460" y2="292" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#j1-ink)"/>
  <line x1="75" y1="292" x2="75" y2="68" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#j1-ink)"/>
  <g font-size="10" fill="var(--svg-muted)">
    <text x="66" y="296" text-anchor="end">0</text>
    <text x="66" y="241" text-anchor="end">10</text>
    <text x="66" y="186" text-anchor="end">20</text>
    <text x="66" y="131" text-anchor="end">30</text>
    <text x="66" y="76" text-anchor="end">40</text>
  </g>
  <!-- bars: 38.05, 16.32, 8.02, 2.09, 0.30, 0.28, 0.28, 0.27 -->
  <rect x="90" y="83" width="26" height="209" rx="2" fill="var(--svg-accent)" opacity="0.85"/>
  <rect x="128" y="202" width="26" height="90" rx="2" fill="var(--svg-accent)" opacity="0.8"/>
  <rect x="166" y="248" width="26" height="44" rx="2" fill="var(--svg-accent)" opacity="0.75"/>
  <rect x="204" y="281" width="26" height="11" rx="2" fill="var(--svg-accent)" opacity="0.7"/>
  <rect x="242" y="290" width="26" height="2" fill="var(--svg-muted)"/>
  <rect x="280" y="290" width="26" height="2" fill="var(--svg-muted)"/>
  <rect x="318" y="290" width="26" height="2" fill="var(--svg-muted)"/>
  <rect x="356" y="290" width="26" height="2" fill="var(--svg-muted)"/>
  <g font-size="10" font-weight="bold" fill="var(--svg-accent)">
    <text x="103" y="78" text-anchor="middle">38.1</text>
    <text x="141" y="197" text-anchor="middle">16.3</text>
    <text x="179" y="243" text-anchor="middle">8.0</text>
    <text x="217" y="276" text-anchor="middle">2.1</text>
  </g>
  <text x="292" y="280" font-size="10" fill="var(--svg-muted)" text-anchor="start">后 4 个 ≈ 0.3（噪声底）</text>
  <line x1="236" y1="70" x2="236" y2="292" stroke="var(--svg-amber)" stroke-width="1.6" stroke-dasharray="5,4"/>
  <text x="240" y="84" font-size="10" font-weight="bold" fill="var(--svg-amber)" text-anchor="start">k = 4 截断</text>
  <g font-size="10" fill="var(--svg-muted)">
    <text x="103" y="308" text-anchor="middle">1</text>
    <text x="141" y="308" text-anchor="middle">2</text>
    <text x="179" y="308" text-anchor="middle">3</text>
    <text x="217" y="308" text-anchor="middle">4</text>
    <text x="255" y="308" text-anchor="middle">5</text>
    <text x="293" y="308" text-anchor="middle">6</text>
    <text x="331" y="308" text-anchor="middle">7</text>
    <text x="369" y="308" text-anchor="middle">8</text>
  </g>
  <text x="448" y="326" font-size="10" fill="var(--svg-muted)" text-anchor="end">奇异值序号 i</text>
  <text x="58" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">σ_i</text>
  <text x="90" y="342" font-size="10" fill="var(--svg-ink)" text-anchor="start">能量：k=1 81.2% → k=3 99.68% → k=4 99.92%</text>

  <!-- 右：定理与存储 -->
  <rect x="495" y="48" width="280" height="296" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="635" y="72" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">Eckart–Young 与存储代价</text>
  <rect x="510" y="84" width="250" height="82" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="520" y="104" font-size="10" fill="var(--svg-ink)" text-anchor="start">A_k = Σ σ_i u_i v_i^T（i = 1..k）</text>
  <text x="520" y="122" font-size="10" fill="var(--svg-ink)" text-anchor="start">‖A − A_k‖₂ = σ_{k+1}</text>
  <text x="520" y="140" font-size="10" fill="var(--svg-ink)" text-anchor="start">‖A − A_k‖_F = √(Σ_{i&gt;k} σ_i²)</text>
  <rect x="510" y="176" width="250" height="100" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="520" y="196" font-size="10" fill="var(--svg-ink)" text-anchor="start">存储：m n → k(m + n + 1)</text>
  <text x="520" y="214" font-size="10" fill="var(--svg-green)" text-anchor="start">k=4：516 / 4096 = 12.6%</text>
  <text x="520" y="232" font-size="10" fill="var(--svg-green)" text-anchor="start">误差 2.83%，能量 99.92%</text>
  <text x="520" y="250" font-size="10" fill="var(--svg-rose)" text-anchor="start">k=32：100.8%，收益递减</text>
  <text x="520" y="296" font-size="10" fill="var(--svg-rose)" text-anchor="start">奇异值长尾 ≈ 噪声底 0.3</text>
  <text x="520" y="318" font-size="10" fill="var(--svg-muted)" text-anchor="start">截断秩 k 是偏差–方差权衡</text>
</svg>
```

> [!NOTE]
> 当 $k$ 增大到超过“有效秩”后，新增的奇异值主要来自噪声，误差下降趋缓，但存储量继续线性增长——图 7-2 中 $k=4$ 已保留 $99.92\%$ 能量，而 $k=32$ 的存储量反而超过原矩阵（100.8%）。因此低秩近似的关键不是“越大越好”，而是找到能量或验证误差的拐点；在统计学习中，这等价于选择潜在因子数 $k$，是偏差–方差权衡的典型体现。

## 截断 SVD 与图像压缩

把一张 $m\times n$ 灰度图看作矩阵 $A$，每个元素是像素强度。图像通常有大量空间相关性，因此奇异值谱往往快速衰减：前若干个奇异值捕获主要结构（渐变、条纹、轮廓），后面的奇异值对应纹理细节与噪声。用 $A_k$ 代替 $A$ 就是**截断 SVD 压缩**。

**存储量核算**：原始矩阵需要 $mn$ 个数；秩 $k$ 近似只需存 $U_k$（$m\times k$）、$\sigma_k$（$k$ 个）与 $V_k^T$（$k\times n$），合计

$$
k(m+n+1)
$$

个数。压缩比为 $\dfrac{k(m+n+1)}{mn}$。对 $64\times 64$ 图像：

- $k=1$：$129/4096\approx3.1\%$；
- $k=4$：$516/4096\approx12.6\%$；
- $k=8$：$1032/4096\approx25.2\%$；
- $k=32$：$4128/4096\approx100.8\%$，已经“越压越大”，因为 $k$ 接近满秩。

**误差核算**：Frobenius 相对误差为 $\|A-A_k\|_F/\|A\|_F$，由 Eckart–Young 定理等于 $\sqrt{\sum_{i>k}\sigma_i^2}/\sqrt{\sum_i\sigma_i^2}$。经典图像压缩会把解码后的像素截断并量化到 $0\sim255$，这里为聚焦线性代数，保留浮点重建值，仅比较矩阵误差。

**合成图像实验**：构造一张 $64\times64$ 的灰度图，由四个低秩结构叠加再加少量高斯噪声：

$$
A=\underbrace{0.6\sin(3\pi u)\cos(2\pi v)}_{\text{秩 }1}
+\underbrace{0.4(u+v)}_{\text{秩 }2}
+\underbrace{0.25\cdot\text{checker}(u,v)}_{\text{秩 }2}
+\underbrace{0.2\cos(2\pi u)}_{\text{秩 }1}
+\text{noise}
$$

其中 $u,v\in[0,1]$ 是像素坐标，checker 是棋盘格（秩 $2$），噪声标准差 $0.02$。理论上无噪声部分秩不超过 $6$，因此前若干奇异值应主导，随后出现噪声底。实际计算得到前 8 个奇异值约为

$$
38.05,\ 16.32,\ 8.02,\ 2.09,\ 0.30,\ 0.28,\ 0.28,\ 0.27
$$

第 4 个之后陡降，之后稳定在 $0.3$ 附近。重建结果：$k=1$ 时相对误差 $43.4\%$、存储 $3.1\%$；$k=4$ 时误差 $2.83\%$、存储 $12.6\%$、能量 $99.92\%$；$k=8$ 时误差 $2.50\%$、存储 $25.2\%$；$k=32$ 时误差 $1.00\%$、存储 $100.8\%$。从 $k=4$ 到 $k=32$，误差只从 $2.83\%$ 降到 $1.00\%$，存储却增加八倍——这就是“收益递减”。

**工程应用与注意**：

- **图像/视频压缩**：SVD 本身计算量较大（稠密矩阵约 $O(mn\min(m,n))$），对全局图像不如 JPEG 的 $8\times8$ DCT 高效；但 SVD 的最优低秩性使它适合作为基准、图像去噪、背景建模（视频中“静止背景”是低秩的，前景运动是稀疏的）与推荐系统的潜在因子模型。
- **去噪**：噪声通常分布在大量小奇异值上，截断相当于低通滤波；但截断也会模糊边缘，$k$ 的选择需要用验证集或噪声估计。
- **大规模数据**：用随机化 SVD（randomized SVD）只计算前 $k$ 个奇异值/向量，复杂度约 $O(mnk)$，适合高维稀疏或大图像；`sklearn.utils.extmath.randomized_svd` 是常用实现。
- **数据泄漏**：若用 SVD 做特征提取后再划分训练/测试集，应只在训练集上拟合，否则测试集信息会通过奇异向量泄漏。

## 伪逆与最小范数解

SVD 给出了求解最小二乘与欠定系统的最自然工具——**Moore–Penrose 伪逆**。设 $A=U\Sigma V^T$ 是约化 SVD，定义

$$
A^+=V\Sigma^+U^T,\qquad \Sigma^+_{ii}=\begin{cases}1/\sigma_i,&\sigma_i>0\\0,&\sigma_i=0\end{cases}
$$

其中 $\Sigma^+$ 的形状为 $n\times m$，把非零奇异值取倒数、零保留为零。$A^+$ 满足四条 Moore–Penrose 条件：

$$
AA^+A=A,\qquad A^+AA^+=A^+,\qquad (AA^+)^T=AA^+,\qquad (A^+A)^T=A^+A
$$

也就是说，$AA^+$ 是到 $C(A)$ 的正交投影，$A^+A$ 是到 $C(A^T)$ 的正交投影。对任意 $\mathbf{b}$，$A^+\mathbf{b}$ 是如下问题的唯一解：在使 $\|A\mathbf{x}-\mathbf{b}\|_2$ 最小的所有 $\mathbf{x}$ 中，取 $\|\mathbf{x}\|_2$ 最小者。写成奇异向量展开：

$$
A^+\mathbf{b}=\sum_{i=1}^{r}\frac{\mathbf{u}_i^T\mathbf{b}}{\sigma_i}\mathbf{v}_i
$$

这个公式清楚地显示了三点：第一，$\mathbf{b}$ 先被投影到 $C(A)$（只用 $\mathbf{u}_i^T\mathbf{b}$ 分量）；第二，再除以 $\sigma_i$ 并沿 $\mathbf{v}_i$ 方向组合；第三，结果落在 $C(A^T)$ 中，因此自动是零空间分量为零的最小范数解。若 $A$ 列满秩，则 $A^+=(A^TA)^{-1}A^T$；若 $A$ 行满秩，则 $A^+=A^T(AA^T)^{-1}$；若 $A$ 可逆，则 $A^+=A^{-1}$。

**秩 $1$ 算例**：$B=\begin{bmatrix}1&2\\2&4\end{bmatrix}$ 的奇异值为 $5,0$，$\mathbf{u}_1=\mathbf{v}_1=\frac{1}{\sqrt5}(1,2)^T$。于是

$$
B^+=\frac{1}{5}\mathbf{v}_1\mathbf{u}_1^T=\frac{1}{5}\cdot\frac15\begin{bmatrix}1&2\\2&4\end{bmatrix}=\frac{1}{25}\begin{bmatrix}1&2\\2&4\end{bmatrix}
$$

对 $\mathbf{b}=(3,6)^T$（注意 $\mathbf{b}=3\mathbf{u}_1/\sqrt5$ 在 $C(B)$ 中），

$$
\mathbf{x}=B^+\mathbf{b}=\frac{1}{25}\begin{bmatrix}1&2\\2&4\end{bmatrix}\begin{bmatrix}3\\6\end{bmatrix}
=\frac{1}{25}\begin{bmatrix}15\\30\end{bmatrix}=\begin{bmatrix}0.6\\1.2\end{bmatrix}
$$

验证 $B\mathbf{x}=(3,6)^T$。方程的通解为 $\mathbf{x}=(0.6,1.2)^T+t(2,-1)^T$，因为零空间由 $(2,-1)^T$ 张成；而 $B^+\mathbf{b}$ 与零空间正交，故范数最小，$\|\mathbf{x}\|=\sqrt{0.6^2+1.2^2}=\sqrt{1.8}\approx1.342$。

**伪逆的用途**：

- **欠定系统**：$m<n$ 时方程通常有无穷多解，$A^+\mathbf{b}$ 给出最小范数解；
- **秩亏最小二乘**：$A^TA$ 奇异时，$A^+\mathbf{b}$ 给出最小范数的最小二乘解；
- **数值稳定的求逆**：对接近奇异的方阵，伪逆按奇异值阈值截断，避免除零或爆炸；
- **正则化**：截断 SVD 伪逆 $A_k^+=\sum_{i\le k}\sigma_i^{-1}\mathbf{v}_i\mathbf{u}_i^T$ 相当于丢弃小奇异值方向，是 Tikhonov 正则化的一种离散形式；$\sigma_i$ 越小，$\mathbf{b}$ 在对应方向上的噪声被放大得越厉害，截断正是为了防止这种放大。

## 条件数、数值秩与 PCA

**条件数**：对满秩矩阵 $A$，定义 $\kappa(A)=\sigma_1/\sigma_r$；对长方形矩阵同样适用，奇异值最小的非零者作分母。它衡量“最大拉伸”与“最小拉伸”之比。对第 6 章的 $A=\begin{bmatrix}3&0\\4&5\end{bmatrix}$，$\kappa(A)=3\sqrt5/\sqrt5=3$；而对角矩阵 $\operatorname{diag}(1,10^{-8})$ 的两个奇异值为 $1$ 与 $10^{-8}$，条件数为 $10^8$，虽然行列式为 $10^{-8}$ 不为零，但在双精度下已经非常病态。条件数越接近 $1$，矩阵越“接近正交”，求解越稳定。

**数值秩**：数学上的秩是“非零奇异值的个数”，但浮点计算中“零”需要阈值。常用规则是把小于 $\tau\sigma_1$ 的奇异值视为零，其中 $\tau$ 可取机器精度乘以矩阵尺寸，或由用户指定。`np.linalg.matrix_rank` 的默认阈值约为 $\max(m,n)\cdot\varepsilon\cdot\sigma_1$（$\varepsilon\approx2.2\times10^{-16}$）。以 $\operatorname{diag}(1,10^{-8})$ 为例：

- 奇异值为 $1$ 与 $10^{-8}$；
- 默认阈值约 $2.2\times10^{-16}$，故默认秩为 $2$；
- 若业务上认为 $10^{-8}$ 已无意义（例如取 $\tau=10^{-6}$），则数值秩为 $1$。

所以“矩阵的秩是多少”在浮点世界里依赖于阈值与问题尺度。判断时务必同时查看奇异值谱，而不是只信一个整数。SVD 的一个基本扰动结论是：若 $A$ 受到扰动 $E$，则每个奇异值满足 $|\sigma_i(A+E)-\sigma_i(A)|\le\|E\|_2$；奇异向量的敏感度则与奇异值间隙 $\sigma_i-\sigma_{i+1}$ 成反比。重奇异值或小间隙会让奇异向量不稳定，但奇异值本身仍然稳定。

**SVD 与 PCA 的关系**：PCA 是 SVD 在中心化数据上的直接应用。设数据矩阵 $X\in\mathbb{R}^{n\times d}$，每行是一个样本、每列是一个特征；先按列中心化：

$$
X_c=X-\mathbf{1}\bar{\mathbf{x}}^T
$$

对 $X_c$ 做 SVD：$X_c=U\Sigma V^T$。则：

- $V$ 的列是主成分方向（载荷），即协方差矩阵 $\frac{1}{n-1}X_c^TX_c$ 的特征向量；
- $U\Sigma$ 的列是样本在主成分上的得分；
- 第 $i$ 个主成分的方差为 $\sigma_i^2/(n-1)$，解释方差比例为 $\sigma_i^2/\sum_j\sigma_j^2$；
- 协方差矩阵 $S=\frac{1}{n-1}X_c^TX_c=V\frac{\Sigma^2}{n-1}V^T$，正是 $S$ 的特征分解。

第 8 章会详细推导 PCA 的两种视角（最大方差与最小重构误差）、标准化与白化、`sklearn` 实践与常见坑。这里先记住：**PCA 不需要显式构造 $d\times d$ 协方差矩阵再求特征值；直接对中心化数据做 SVD，既避免条件数平方，也便于处理 $n\ll d$ 的高维数据。** 代码中会用一个小例子验证“协方差特征值 = $\sigma_i^2/(n-1)$”。

## NumPy 实现与预期输出

第一段代码验证 $2\times2$ 矩阵的 SVD、秩 $1$ 矩阵的奇异值、伪逆与最小范数解。为了输出符号稳定，代码把每个左奇异向量的最大分量规范为正，同时调整对应的 $V^T$ 行；奇异向量本身只确定到符号，这种规范化只是为了便于阅读。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def fix_signs(U, s, Vt):
    """把每个左奇异向量的最大分量规范为正，并同步翻转 Vt 的对应行"""
    U = U.copy()
    Vt = Vt.copy()
    for i in range(len(s)):
        j = int(np.argmax(np.abs(U[:, i])))
        if U[j, i] < 0:
            U[:, i] *= -1
            Vt[i, :] *= -1
    return U, Vt


A = np.array([[3.0, 0.0],
              [4.0, 5.0]])
U, s, Vt = np.linalg.svd(A)
U, Vt = fix_signs(U, s, Vt)
print("singular values =", s)
print("U =\n", U)
print("V^T =\n", Vt)
Sigma = np.diag(s)
print("max |A - U Sigma V^T| =", f"{np.abs(A - U @ Sigma @ Vt).max():.2e}")
print("s**2 =", s ** 2)
print("eig(A^T A) =", np.linalg.eigvalsh(A.T @ A))
print("cond(A) =", f"{s[0] / s[-1]:.4f}")

B = np.array([[1.0, 2.0],
              [2.0, 4.0]])
Ub, sb, Vtb = np.linalg.svd(B)
Ub, Vtb = fix_signs(Ub, sb, Vtb)
print("-" * 46)
print("B singular values =", sb)
print("B rank =", np.linalg.matrix_rank(B))
print("B^+ =\n", np.linalg.pinv(B))
x = np.linalg.pinv(B) @ np.array([3.0, 6.0])
print("min-norm x =", x, " Bx =", B @ x)
print("||x|| =", f"{np.linalg.norm(x):.4f}")
```

运行后得到：

```text
singular values = [6.7082 2.2361]
U =
 [[ 0.3162  0.9487]
 [ 0.9487 -0.3162]]
V^T =
 [[ 0.7071  0.7071]
 [ 0.7071 -0.7071]]
max |A - U Sigma V^T| = 1.34e-15
s**2 = [45.  5.]
eig(A^T A) = [ 5. 45.]
cond(A) = 3.0000
----------------------------------------------
B singular values = [5. 0.]
B rank = 1
B^+ =
 [[0.04 0.08]
 [0.08 0.16]]
min-norm x = [0.6 1.2]  Bx = [3. 6.]
||x|| = 1.3416
```

输出与手算一致：$A$ 的奇异值为 $3\sqrt5\approx6.7082$ 与 $\sqrt5\approx2.2361$，$U$、$V^T$ 的列/行与推导吻合（$V^T$ 第二行取 $(1,-1)/\sqrt2$，与手算一致）；$A^TA$ 的特征值为 $5,45$，正是奇异值平方；条件数为 $3$。$B$ 的奇异值为 $5,0$，秩为 $1$，伪逆为 $\frac1{25}\begin{bmatrix}1&2\\2&4\end{bmatrix}$；对 $(3,6)^T$ 的最小范数解为 $(0.6,1.2)^T$，长度 $1.3416$。

第二段代码验证 Eckart–Young 定理：对随机 $5\times4$ 矩阵，计算不同 $k$ 的截断误差，与 $\sigma_{k+1}$ 及 $\sqrt{\sum_{i>k}\sigma_i^2}$ 对照；同时演示条件数与数值秩的阈值依赖。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

rng = np.random.default_rng(0)
A = rng.normal(size=(5, 4))
U, s, Vt = np.linalg.svd(A, full_matrices=False)
print("singular values =", s)
for k in [1, 2, 3]:
    Ak = U[:, :k] @ np.diag(s[:k]) @ Vt[:k, :]
    err2 = np.linalg.norm(A - Ak, 2)
    errF = np.linalg.norm(A - Ak, "fro")
    print(f"k={k}: spectral err={err2:.4f} (sigma_{k + 1}={s[k]:.4f}),",
          f"Fro err={errF:.4f} (formula={np.sqrt(np.sum(s[k:] ** 2)):.4f})")

print("-" * 46)
S = np.array([[1.0, 0.0],
              [0.0, 1e-8]])
sS = np.linalg.svd(S, compute_uv=False)
print("singular values of diag(1, 1e-8) =", [f"{x:.2e}" for x in sS])
print("cond(S) =", f"{np.linalg.cond(S):.1e}")
print("rank default =", np.linalg.matrix_rank(S),
      " rank at tol 1e-6 =", int(np.sum(sS > 1e-6)))
```

输出为：

```text
singular values = [3.0357 2.016  1.279  0.4853]
k=1: spectral err=2.0160 (sigma_2=2.0160), Fro err=2.4363 (formula=2.4363)
k=2: spectral err=1.2790 (sigma_3=1.2790), Fro err=1.3679 (formula=1.3679)
k=3: spectral err=0.4853 (sigma_4=0.4853), Fro err=0.4853 (formula=0.4853)
----------------------------------------------
singular values of diag(1, 1e-8) = ['1.00e+00', '1.00e-08']
cond(S) = 1.0e+08
rank default = 2  rank at tol 1e-6 = 1
```

每个 $k$ 的谱误差都精确等于 $\sigma_{k+1}$，Frobenius 误差精确等于尾部奇异值平方和的开方，验证了 Eckart–Young 定理。$\operatorname{diag}(1,10^{-8})$ 的条件数为 $10^8$；默认秩为 $2$，而把阈值提高到 $10^{-6}$ 后数值秩变成 $1$，说明“秩”在浮点语境下必须结合阈值理解。

第三段代码进行合成图像压缩实验，并验证 PCA 与 SVD 的等价关系。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

rng = np.random.default_rng(42)
m = n = 64
u = np.linspace(0, 1, m)[:, None]
v = np.linspace(0, 1, n)[None, :]
checker = (np.arange(m)[:, None] + np.arange(n)[None, :]) % 2
img = (0.6 * np.sin(3 * np.pi * u) * np.cos(2 * np.pi * v)
       + 0.4 * (u + v)
       + 0.25 * checker
       + 0.2 * np.cos(2 * np.pi * u))
img += 0.02 * rng.normal(size=(m, n))

U, s, Vt = np.linalg.svd(img, full_matrices=False)
print("first 8 singular values =", np.round(s[:8], 2))
for k in [1, 2, 4, 8, 16, 32]:
    Ak = U[:, :k] @ np.diag(s[:k]) @ Vt[:k, :]
    rel = np.linalg.norm(img - Ak, "fro") / np.linalg.norm(img, "fro")
    storage = k * (m + n + 1)
    print(f"k={k:2d}: rel.err={rel:.4f}, storage={storage:4d}/{m * n} ({storage / (m * n) * 100:.1f}%)")

# PCA 与 SVD 的等式：中心化数据 X 的协方差特征值 = sigma^2/(n-1)
X = rng.normal(size=(6, 3))
Xc = X - X.mean(axis=0)
_, sX, _ = np.linalg.svd(Xc, full_matrices=False)
evals = np.linalg.eigvalsh(Xc.T @ Xc / (6 - 1))[::-1]
print("-" * 46)
print("PCA variances =", evals)
print("sigma^2/(n-1) =", sX ** 2 / (6 - 1))
```

输出为：

```text
first 8 singular values = [38.05 16.32  8.02  2.09  0.3   0.28  0.28  0.27]
k= 1: rel.err=0.4341, storage= 129/4096 (3.1%)
k= 2: rel.err=0.1981, storage= 258/4096 (6.3%)
k= 4: rel.err=0.0283, storage= 516/4096 (12.6%)
k= 8: rel.err=0.0250, storage=1032/4096 (25.2%)
k=16: rel.err=0.0192, storage=2064/4096 (50.4%)
k=32: rel.err=0.0100, storage=4128/4096 (100.8%)
----------------------------------------------
PCA variances = [2.6641 0.3637 0.0114]
sigma^2/(n-1) = [2.6641 0.3637 0.0114]
```

前 4 个奇异值迅速衰减，之后稳定在 $0.3$ 附近；$k=4$ 时以 $12.6\%$ 的存储换到 $2.83\%$ 的相对误差；$k=32$ 时存储已超过原矩阵，收益却很小。最后两行则验证了：中心化数据协方差矩阵的特征值（PCA 方差）与 $\sigma_i^2/(n-1)$ 完全一致，说明 PCA 就是“中心化数据的 SVD”。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 通过 `eig(A.T @ A)` 求奇异值，小奇异值误差巨大或变成 $0$ | $A^TA$ 把条件数平方，$\sigma_i^2$ 在浮点下被淹没 | 直接使用 `np.linalg.svd`；若必须用 $A^TA$，只适合条件数小的教学算例 |
| 把 SVD 与特征分解混为一谈，认为 $U=V$ 或奇异值可为负 | 一般矩阵的左右奇异向量不同；奇异值按定义非负 | 记住 $A\mathbf{v}_i=\sigma_i\mathbf{u}_i$；$U$ 与 $V$ 分别来自 $AA^T$ 与 $A^TA$ 的特征向量 |
| 截断 SVD 结果与手算差一个符号 | 奇异向量只确定到符号，重奇异值时还可旋转 | 对比 $A_k$ 或奇异值而非单个向量；需要稳定符号时按最大分量规范化 |
| 计算存储量时漏掉奇异值或写错维度 | 只算了 $k(m+n)$，或把 $U_k$、$V_k$ 形状弄反 | 存储量为 $k(m+n+1)$；$U_k$ 为 $m\times k$，$V_k^T$ 为 $k\times n$ |
| 选择 $k$ 只看“误差最小” | 增大 $k$ 总能降低训练误差，却会增加存储与过拟合噪声 | 看能量比例、奇异值肘部或验证集误差；噪声主导的尾部不必保留 |
| 对秩亏矩阵调用 `np.linalg.inv` 或用 `solve(A.T @ A, ...)` | 矩阵奇异或病态，正规方程无唯一解 | 用 `pinv`、`lstsq` 或截断 SVD；明确需要的是最小范数解还是最小二乘解 |
| 认为 `pinv` 的秩亏处理与数学上的秩完全一致 | 伪逆依赖 `rcond` 阈值，阈值不同结果不同 | 检查奇异值并显式设置阈值；对“近似奇异”问题优先使用截断 SVD 或正则化 |
| 对中心化数据做 SVD 却忘记减均值 | 第一主成分会被均值方向主导，解释的不是方差 | PCA 必须先按列中心化；量纲不同时再标准化（第 8 章） |
| 用未截断 SVD 的伪逆处理病态最小二乘 | 小奇异值把噪声放大到 $1/\sigma_i$ 倍 | 用截断 SVD、Tikhonov 正则化或交叉验证选择 $k$；检查条件数 |
| 在高维数据上显式构造 $d\times d$ 协方差矩阵 | $d$ 很大时内存与计算不可行，且条件数平方 | 对 $X_c$ 直接做 SVD（或对偶技巧）；$n\ll d$ 时计算 $X_cX_c^T$ 的特征分解 |

## 本章小结

- 任意 $m\times n$ 矩阵有 SVD：$A=U\Sigma V^T$，奇异值非负且按降序排列；$U$ 的前 $r$ 列、$V$ 的前 $r$ 列分别给出列空间与行空间的标准正交基，其余列给出左零空间与零空间。
- 几何上，SVD 是“旋转-拉伸-旋转”：$V^T$ 旋转输入，$\Sigma$ 沿主轴拉伸 $\sigma_i$ 并把多余方向压零，$U$ 旋转到输出；单位球映成半轴为 $\sigma_i$ 的椭球。
- $\sigma_i^2$ 是 $A^TA$ 与 $AA^T$ 的非零特征值；$A\mathbf{v}_i=\sigma_i\mathbf{u}_i$；手算可由 $A^TA$ 推导，但数值计算应直接调用 `svd`。
- Eckart–Young 定理：$A_k=\sum_{i\le k}\sigma_i\mathbf{u}_i\mathbf{v}_i^T$ 是最优秩 $k$ 近似，谱误差为 $\sigma_{k+1}$，Frobenius 误差为 $\sqrt{\sum_{i>k}\sigma_i^2}$；能量比例为 $\sum_{i\le k}\sigma_i^2/\sum_i\sigma_i^2$。
- 截断 SVD 压缩把存储从 $mn$ 降到 $k(m+n+1)$；$64\times64$ 合成图像在 $k=4$ 时以 $12.6\%$ 存储换到 $2.83\%$ 相对误差，继续增大 $k$ 收益递减。
- 伪逆 $A^+=V\Sigma^+U^T$ 给出最小范数最小二乘解；$A^+\mathbf{b}=\sum_{i\le r}(\mathbf{u}_i^T\mathbf{b}/\sigma_i)\mathbf{v}_i$，落在行空间；截断伪逆是正则化手段。
- 条件数 $\kappa(A)=\sigma_1/\sigma_r$ 衡量病态程度；数值秩依赖阈值；PCA 是中心化数据的 SVD：主方向为 $V$ 的列，方差为 $\sigma_i^2/(n-1)$。

下一章我们将把 PCA 作为主角，从协方差矩阵与最大方差两种推导出发，讲清白化与 SVD 的关系，并把二次型、正定矩阵、Cholesky 分解与 Transformer 的注意力矩阵放在同一个线性代数视角下。

## 动手练习与思考题

**练习 1**：对

$$
A=\begin{bmatrix}2&2\\-1&1\end{bmatrix}
$$

求 $A^TA$ 的特征值与特征向量，进而求奇异值、$U$、$V$ 与 $\Sigma$，并验证 $A=U\Sigma V^T$。

<details>
<summary>参考答案与解题思路</summary>

先算

$$
A^TA=\begin{bmatrix}2&-1\\2&1\end{bmatrix}\begin{bmatrix}2&2\\-1&1\end{bmatrix}
=\begin{bmatrix}5&3\\3&5\end{bmatrix}
$$

其特征多项式为 $(5-\lambda)^2-9=0$，故特征值 $\lambda=8,2$，对应 $\sigma_1=\sqrt8=2\sqrt2$、$\sigma_2=\sqrt2$。对 $\lambda=8$：$A^TA-8I=\begin{bmatrix}-3&3\\3&-3\end{bmatrix}$，得 $\mathbf{v}_1=\frac{1}{\sqrt2}(1,1)^T$。对 $\lambda=2$：$A^TA-2I=\begin{bmatrix}3&3\\3&3\end{bmatrix}$，得 $\mathbf{v}_2=\frac{1}{\sqrt2}(1,-1)^T$。

求左奇异向量：

$$
\mathbf{u}_1=\frac{A\mathbf{v}_1}{\sigma_1}
=\frac{(4,0)^T/\sqrt2}{2\sqrt2}
=\begin{bmatrix}1\\0\end{bmatrix}
$$

$$
\mathbf{u}_2=\frac{A\mathbf{v}_2}{\sigma_2}
=\frac{(0,-2)^T/\sqrt2}{\sqrt2}
=\begin{bmatrix}0\\-1\end{bmatrix}
$$

于是

$$
U=\begin{bmatrix}1&0\\0&-1\end{bmatrix},\quad
\Sigma=\begin{bmatrix}2\sqrt2&0\\0&\sqrt2\end{bmatrix},\quad
V=\frac{1}{\sqrt2}\begin{bmatrix}1&1\\1&-1\end{bmatrix}
$$

验证：

$$
U\Sigma V^T
=\begin{bmatrix}2\sqrt2&0\\0&-\sqrt2\end{bmatrix}\frac{1}{\sqrt2}\begin{bmatrix}1&1\\1&-1\end{bmatrix}
=\begin{bmatrix}2&2\\-1&1\end{bmatrix}=A
$$

注意 $A$ 不是对称矩阵，$U\ne V$；$U$ 含一个反射，$V$ 也是反射，二者复合后 $A$ 的行列式为 $4>0$，定向保持不变。这个例子说明：SVD 的 $U$、$V$ 可以同时包含旋转与反射，不能简单理解成“只有旋转”。

</details>

**练习 2**：设 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$。求其奇异值，构造最优秩 $1$ 近似 $A_1$，计算 $\|A-A_1\|_2$、$\|A-A_1\|_F$ 与能量比例 $\eta_1$，并解释 $A_1$ 的几何意义。

<details>
<summary>参考答案与解题思路</summary>

$A$ 是实对称矩阵，特征值为 $3$ 与 $1$，对应单位特征向量 $\mathbf{u}_1=\mathbf{v}_1=\frac{1}{\sqrt2}(1,1)^T$、$\mathbf{u}_2=\mathbf{v}_2=\frac{1}{\sqrt2}(1,-1)^T$。奇异值就是 $3,1$。于是

$$
A_1=3\mathbf{u}_1\mathbf{u}_1^T+\mathbf{u}_2\mathbf{u}_2^T\cdot 0
=3\cdot\frac12\begin{bmatrix}1&1\\1&1\end{bmatrix}
=\begin{bmatrix}1.5&1.5\\1.5&1.5\end{bmatrix}
$$

残差

$$
A-A_1=\begin{bmatrix}0.5&-0.5\\-0.5&0.5\end{bmatrix}
$$

其两个奇异值为 $1$ 与 $0$（因为该残差矩阵的秩为 $1$，特征值为 $1,0$），故 $\|A-A_1\|_2=1=\sigma_2$，$\|A-A_1\|_F=\sqrt{1^2+0^2}=1$。能量比例 $\eta_1=3^2/(3^2+1^2)=9/10=90\%$。

几何上，$A_1$ 把整个平面沿 $(1,1)$ 方向拉伸 $3$ 倍，而把所有垂直于 $(1,1)$ 的方向压成零——它是一个秩 $1$ 变换，像空间是直线 $y=x$。$A$ 本来沿 $(1,-1)$ 方向还保留 $1$ 倍伸缩，$A_1$ 丢掉了这个方向，所以残差恰好反映“被丢弃的 $1$ 倍伸缩”。这也说明最优秩 $1$ 近似并不是“随便选一个方向投影”，而是保留最大奇异值对应的方向。

</details>

**练习 3**：设 $B=\begin{bmatrix}1&2\\2&4\end{bmatrix}$，$\mathbf{b}=(3,6)^T$。求 $B$ 的 SVD、伪逆 $B^+$、最小范数解 $\mathbf{x}=B^+\mathbf{b}$，以及方程 $B\mathbf{x}=\mathbf{b}$ 的通解；验证 $\mathbf{x}$ 与零空间正交，并说明其范数最小。

<details>
<summary>参考答案与解题思路</summary>

$B^TB=\begin{bmatrix}5&10\\10&20\end{bmatrix}$，特征值为 $25,0$，故奇异值 $5,0$。$\mathbf{v}_1=\frac{1}{\sqrt5}(1,2)^T$，$\mathbf{u}_1=\frac{B\mathbf{v}_1}{5}=\frac{1}{\sqrt5}(1,2)^T$。取 $\mathbf{v}_2=\frac{1}{\sqrt5}(2,-1)^T$、$\mathbf{u}_2=\frac{1}{\sqrt5}(2,-1)^T$，则

$$
B=5\mathbf{u}_1\mathbf{v}_1^T,\qquad
B^+=\frac15\mathbf{v}_1\mathbf{u}_1^T=\frac1{25}\begin{bmatrix}1&2\\2&4\end{bmatrix}
$$

于是

$$
\mathbf{x}=B^+\mathbf{b}=\frac1{25}\begin{bmatrix}1&2\\2&4\end{bmatrix}\begin{bmatrix}3\\6\end{bmatrix}=\begin{bmatrix}0.6\\1.2\end{bmatrix}
$$

验证 $B\mathbf{x}=(3,6)^T$。零空间由 $(2,-1)^T$ 张成（因为 $B(2,-1)^T=(0,0)^T$），通解为

$$
\mathbf{x}(t)=\begin{bmatrix}0.6\\1.2\end{bmatrix}+t\begin{bmatrix}2\\-1\end{bmatrix}
$$

最小范数解 $\mathbf{x}$ 满足 $\mathbf{x}\perp(2,-1)$：$0.6\cdot 2+1.2\cdot(-1)=1.2-1.2=0$。对任意 $t$，由勾股定理

$$
\|\mathbf{x}(t)\|_2^2=\|\mathbf{x}\|_2^2+t^2\|(2,-1)\|_2^2\ge\|\mathbf{x}\|_2^2
$$

等号仅在 $t=0$ 处成立，所以 $\mathbf{x}=(0.6,1.2)^T$ 是唯一最小范数解，范数为 $\sqrt{1.8}\approx1.342$。这也印证了 $A^+\mathbf{b}$ 落在行空间 $C(A^T)=\operatorname{span}\{(1,2)^T\}$ 中。

</details>

**练习 4（思考题）**：

1. 设 $S=\operatorname{diag}(1,10^{-6})$。写出奇异值与条件数；分别按默认阈值与阈值 $10^{-5}$ 判断数值秩，并解释差异。
2. 设 $X\in\mathbb{R}^{n\times d}$ 已按列中心化，SVD 为 $X=U\Sigma V^T$。证明协方差矩阵 $S=\frac{1}{n-1}X^TX$ 的特征值为 $\sigma_i^2/(n-1)$，特征向量为 $V$ 的列；并说明为什么直接对 $X$ 做 SVD 比对 $S$ 求特征值更稳定。

<details>
<summary>参考答案与解题思路</summary>

**第 1 问**：$S$ 的奇异值为 $1$ 与 $10^{-6}$，条件数 $\kappa(S)=1/10^{-6}=10^6$。默认阈值约为 $\max(m,n)\cdot\varepsilon\cdot\sigma_1\approx2\cdot2.2\times10^{-16}=4.4\times10^{-16}$，$10^{-6}$ 远大于它，所以默认数值秩为 $2$。若取阈值 $10^{-5}$，则 $10^{-6}<10^{-5}$，该奇异值被视为数值零，数值秩为 $1$。差异来自“多大算小”的业务判断：默认阈值只排除浮点舍入级别，而 $10^{-5}$ 的阈值把“虽然非零但在当前精度/问题中无意义”的方向也截断掉。因此报告秩时必须说明阈值或直接展示奇异值谱。

**第 2 问**：由 $X=U\Sigma V^T$ 且 $V^TV=I$，

$$
X^TX=V\Sigma^TU^TU\Sigma V^T=V\Sigma^2V^T
$$

两边乘 $\frac{1}{n-1}$ 得

$$
S=\frac{1}{n-1}X^TX=V\frac{\Sigma^2}{n-1}V^T
$$

其中 $\Sigma^2/(n-1)$ 是对角矩阵，对角元为 $\sigma_i^2/(n-1)$；$V$ 是正交矩阵。这正是 $S$ 的特征分解，因此特征值为 $\sigma_i^2/(n-1)$、特征向量为 $V$ 的列。

稳定性方面：$S$ 的条件数是 $\kappa(S)=\sigma_1^2/\sigma_d^2=\kappa(X)^2$。当 $X$ 病态时，构造 $S$ 再求特征值会平方条件数，小方差方向容易淹没在舍入误差中；而直接对中心化矩阵 $X$ 做 SVD，只需要处理 $\kappa(X)$，且 SVD 算法（双对角化 + QR/Jacobi）不显式形成 $X^TX$，因此更稳定。另外，当 $d\gg n$ 时，$S$ 是 $d\times d$ 大矩阵，而 $X$ 只有 $n\times d$，对偶技巧或直接 SVD 也能避免构造巨大的 $S$。

</details>
