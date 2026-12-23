---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 5
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 05 · 特征值、对角化与谱定理
summary: 建立特征值与特征向量的几何直觉，掌握特征多项式、对角化条件与矩阵幂，证明实对称矩阵谱定理并串联正定二次型与马尔可夫链。
---

## 本章目标与前置知识

前面几章里，矩阵总是在“搬运”向量：把 $\mathbf{x}$ 变成 $A\mathbf{x}$，把列空间映到列空间。但有些方向非常特殊——变换之后，向量仍然落在原来那条直线上，只是被拉长或压短。这样的方向就是**特征向量**，缩放倍数就是**特征值**。找到它们，等于找到了一个坐标系，在其中复杂的线性变换退化为逐坐标缩放：$A=PDP^{-1}$。由此，矩阵的幂、递推数列、微分方程、马尔可夫链、主成分分析乃至 PageRank，都可以用同一套语言处理。

本章先建立特征值与特征向量的几何直觉，再推导特征多项式、相似与对角化条件、矩阵幂与差分方程；随后证明实对称矩阵的谱定理、正交对角化与 Rayleigh 商，并串联正定二次型、Sylvester 判据、马尔可夫链稳态与幂迭代/QR 迭代。所有算例都在 $2\times 2$ 与 $3\times 3$ 矩阵上手工完成，并用 NumPy 验证。

前置知识：第 2 章的矩阵乘法、逆与参数行列式；第 3 章的秩、零空间与四个子空间；第 4 章的行列式、特征多项式定义与 $\det(A)=\prod\lambda_i$。如果对“解 $A\mathbf{x}=\mathbf{0}$”还不够熟练，建议先复习第 2 章的 RREF。

读完本章你应当能够：

- 用 $A\mathbf{v}=\lambda\mathbf{v}$ 求特征值与特征向量，并解释“方向不变”的几何意义。
- 展开特征多项式 $\det(A-\lambda I)$，计算代数重数与几何重数。
- 判断矩阵是否可对角化，并利用 $A=PDP^{-1}$ 快速计算 $A^k$ 与递推方程。
- 证明实对称矩阵的特征向量正交、可正交对角化：$A=Q\Lambda Q^T$。
- 用特征值、顺序主子式与 Sylvester 判据判定正定矩阵与二次型。
- 写出马尔可夫链的稳态方程，解释收敛条件与幂迭代/QR 迭代的基本思想。

## 特征值与特征向量：方向不变的向量

设 $A$ 是 $n\times n$ 实矩阵。若存在标量 $\lambda$ 与非零向量 $\mathbf{v}$ 满足

$$
A\mathbf{v}=\lambda\mathbf{v},\qquad \mathbf{v}\ne\mathbf{0}
$$

则称 $\lambda$ 是 $A$ 的**特征值**，$\mathbf{v}$ 是对应的**特征向量**。注意三个要点：第一，$\mathbf{v}$ 必须非零，否则任何 $\lambda$ 都满足；第二，$\lambda$ 可以是负数、零甚至复数；第三，等式要求 $A\mathbf{v}$ 与 $\mathbf{v}$ 共线，因此特征向量只关心“方向”，具体长度可以任意缩放（若 $\mathbf{v}$ 是特征向量，则 $c\mathbf{v}$ 也是，$c\ne 0$）。

对固定特征值 $\lambda$，所有满足 $(A-\lambda I)\mathbf{v}=\mathbf{0}$ 的向量构成 $A-\lambda I$ 的零空间，称为**特征空间** $E_\lambda=N(A-\lambda I)$。它是子空间，维数至少为 $1$（因为特征值存在意味着有非零解），这个维数称为 $\lambda$ 的**几何重数**。它等于 $A-\lambda I$ 的零化度，也等于 $n-\operatorname{rank}(A-\lambda I)$。

**算例**：取

$$
A=\begin{bmatrix}2&1\\1&2\end{bmatrix}
$$

特征方程 $\det(A-\lambda I)=(2-\lambda)^2-1=0$ 给出 $\lambda_1=3$、$\lambda_2=1$。对 $\lambda=3$：

$$
A-3I=\begin{bmatrix}-1&1\\1&-1\end{bmatrix}\implies \mathbf{v}_1=\begin{bmatrix}1\\1\end{bmatrix}
$$

对 $\lambda=1$：

$$
A-I=\begin{bmatrix}1&1\\1&1\end{bmatrix}\implies \mathbf{v}_2=\begin{bmatrix}1\\-1\end{bmatrix}
$$

几何上，$A$ 在 $(1,1)$ 方向上把向量拉长 $3$ 倍，在 $(1,-1)$ 方向上保持不变；其余向量既被缩放又被旋转。例如 $\mathbf{w}=(1,0)^T$ 被送到 $(2,1)^T$，已经偏离原来的 $x$ 轴。由两个特征向量拼成的矩阵 $P=\begin{bmatrix}1&1\\1&-1\end{bmatrix}$ 恰好把标准坐标换成“特征方向坐标”，在其中 $A$ 只是对角矩阵 $\operatorname{diag}(3,1)$。

特征值与矩阵的迹、行列式有直接关系。把特征多项式展开：

$$
\det(A-\lambda I)=\lambda^n-\operatorname{tr}(A)\lambda^{n-1}+\cdots+(-1)^n\det(A)
$$

比较系数得到

$$
\sum_{i=1}^{n}\lambda_i=\operatorname{tr}(A),\qquad \prod_{i=1}^{n}\lambda_i=\det(A)
$$

对上面的 $A$，$\operatorname{tr}(A)=4=3+1$，$\det(A)=3=3\cdot 1$，完全吻合。这两条恒等式在检查手算结果时非常有用。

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

**不可对角化的警示**：并非每个矩阵都有 $n$ 个线性无关的特征向量。例如剪切矩阵

$$
S=\begin{bmatrix}1&1\\0&1\end{bmatrix}
$$

特征多项式为 $(1-\lambda)^2$，特征值 $1$ 的代数重数为 $2$；但 $S-I=\begin{bmatrix}0&1\\0&0\end{bmatrix}$ 的秩为 $1$，特征空间只有一维，几何重数为 $1$。对应的特征向量只有 $(1,0)^T$ 一个方向，无法拼成基。这样的矩阵称为**亏损矩阵**，不可对角化。本章稍后会给出严格的判定条件。

## 特征多项式与求法

特征值满足 $\det(A-\lambda I)=0$，左侧是关于 $\lambda$ 的 $n$ 次多项式，称为**特征多项式**：

$$
p_A(\lambda)=\det(A-\lambda I)
$$

它的根（计重数）就是全部特征值，可能为复数。$\lambda$ 作为根的重数称为**代数重数**；对应特征空间的维数称为**几何重数**。一个基本事实是

$$
1\le \text{几何重数}\le \text{代数重数}
$$

几何重数至少为 $1$ 是因为特征值定义保证了非零特征向量存在；不超过代数重数则可由 Jordan 标准形或特征多项式的分解证明。这个不等式是判断可对角化的关键。

**$2\times 2$ 情形**：$A=\begin{bmatrix}a&b\\c&d\end{bmatrix}$ 的特征多项式为

$$
p_A(\lambda)=\lambda^2-(a+d)\lambda+(ad-bc)=\lambda^2-\operatorname{tr}(A)\lambda+\det(A)
$$

例如 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$ 的特征多项式是 $\lambda^2-4\lambda+3=(\lambda-3)(\lambda-1)$。

**$3\times 3$ 算例**：取

$$
B=\begin{bmatrix}4&1&1\\1&4&1\\1&1&4\end{bmatrix}
$$

它可以写成 $B=3I+J$，其中 $J$ 是全 $1$ 矩阵。$J$ 的秩为 $1$，特征值为 $3,0,0$：对 $\mathbf{u}_1=(1,1,1)^T$ 有 $J\mathbf{u}_1=3\mathbf{u}_1$，而任何与 $\mathbf{u}_1$ 正交的向量都被 $J$ 送到零。因此 $B$ 的特征值为 $3+3=6$ 和 $3+0=3$（二重）。直接展开特征多项式也能得到

$$
\det(B-\lambda I)=(6-\lambda)(3-\lambda)^2
$$

检验：$\operatorname{tr}(B)=12=6+3+3$，$\det(B)=4(16-1)-1(4-1)+1(1-4)=60-3-3=54=6\cdot 3\cdot 3$，与“迹等于特征值之和、行列式等于特征值之积”一致。

**三角矩阵**的特征值就是对角线元素：若 $A$ 是上三角或下三角，$\det(A-\lambda I)=\prod_i(a_{ii}-\lambda)$。这条性质让许多结构化的矩阵（如协方差矩阵的 Cholesky 因子、马尔可夫链的转移矩阵、图拉普拉斯矩阵）的特征值分析变得简单。**对称矩阵**的特征值必为实数且可正交对角化，这是下一节谱定理的内容；一般实矩阵可能只有复特征值，例如旋转 $R=\begin{bmatrix}0&-1\\1&0\end{bmatrix}$ 的特征多项式为 $\lambda^2+1$，特征值为 $\pm i$，没有实特征向量（几何上旋转 $90^\circ$ 不保持任何非零方向）。

> [!NOTE]
> NumPy 的 `np.linalg.eig` 返回的特征值可能是复数类型，即使矩阵是实矩阵；对于实对称或复 Hermitian 矩阵，应优先使用 `np.linalg.eigh`，它保证返回实特征值、正交特征向量，且数值更稳定。判断特征值是否为实数时不要用 `==` 比较，而应检查虚部的绝对值是否在容差内。

## 相似、对角化与矩阵幂

设 $A,B$ 为 $n\times n$ 矩阵。若存在可逆矩阵 $P$ 使

$$
B=P^{-1}AP
$$

则称 $A$ 与 $B$ **相似**，记作 $A\sim B$。相似变换对应“换一组基来描述同一个线性变换”：$A$ 作用在标准坐标上，$B$ 作用在 $P$ 的列向量构成的基上。相似保持许多不变量：

- 特征多项式相同：$\det(B-\lambda I)=\det(P^{-1}(A-\lambda I)P)=\det(A-\lambda I)$；
- 特征值、迹、行列式、秩都相同；
- 若 $\mathbf{v}$ 是 $B$ 的特征向量，则 $P\mathbf{v}$ 是 $A$ 的特征向量，特征值相同。

如果 $A$ 相似于一个对角矩阵 $D=\operatorname{diag}(\lambda_1,\dots,\lambda_n)$，则称 $A$ **可对角化**。可对角化等价于存在 $n$ 个线性无关的特征向量 $\mathbf{v}_1,\dots,\mathbf{v}_n$：把它们按列拼成 $P$，便有

$$
AP=P D\iff A=PDP^{-1}
$$

因为 $P$ 的第 $j$ 列满足 $A\mathbf{v}_j=\lambda_j\mathbf{v}_j$。于是判别条件可以写成一个非常干净的等价链：

$$
A\text{ 可对角化}\iff \text{存在 }n\text{ 个线性无关的特征向量}\iff \text{每个特征值的几何重数等于代数重数}
$$

充分性显然（取每个特征空间的一组基，合起来就是 $n$ 个无关向量）；必要性来自 $AP=PD$：若 $A=PDP^{-1}$，$P$ 的列都是特征向量且可逆。重数条件则是对“各特征空间维数之和能否达到 $n$”的精确表述。

**对角化的威力**：$A^k=(PDP^{-1})^k=PD^kP^{-1}$，其中 $D^k=\operatorname{diag}(\lambda_1^k,\dots,\lambda_n^k)$。原本需要 $O(k)$ 次矩阵乘法的幂，变成 $O(n)$ 次标量幂加两次矩阵乘法。

**算例**：对 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$，取 $P=\begin{bmatrix}1&1\\1&-1\end{bmatrix}$、$D=\operatorname{diag}(3,1)$。则

$$
A^{10}=P\begin{bmatrix}3^{10}&0\\0&1\end{bmatrix}P^{-1}
=\frac12\begin{bmatrix}3^{10}+1&3^{10}-1\\3^{10}-1&3^{10}+1\end{bmatrix}
=\begin{bmatrix}29525&29524\\29524&29525\end{bmatrix}
$$

其中 $P^{-1}=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}$。这个结果也可由“特征值 3 的方向按 $3^{10}$ 放大、特征值 1 的方向不变”直接读出。

**差分方程**：设 $\mathbf{x}_{k+1}=A\mathbf{x}_k$，则 $\mathbf{x}_k=A^k\mathbf{x}_0$。把 $\mathbf{x}_0$ 写成特征向量的线性组合 $\mathbf{x}_0=\sum c_i\mathbf{v}_i$，便有

$$
\mathbf{x}_k=\sum_{i=1}^{n}c_i\lambda_i^k\mathbf{v}_i
$$

这正是“离散动力系统”的一般解。以 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$、$\mathbf{x}_0=(1,0)^T$ 为例：$\mathbf{x}_0=\frac12(1,1)^T+\frac12(1,-1)^T$，故

$$
\mathbf{x}_k=\frac12\cdot 3^k\begin{bmatrix}1\\1\end{bmatrix}+\frac12\begin{bmatrix}1\\-1\end{bmatrix}
=\frac12\begin{bmatrix}3^k+1\\3^k-1\end{bmatrix}
$$

当 $k\to\infty$ 时，$\mathbf{x}_k$ 的方向趋于主特征向量 $(1,1)^T$，增长速率由主特征值 $3$ 决定。

**Fibonacci 数列**是同一思想的经典应用。令 $F_n$ 满足 $F_{n+1}=F_n+F_{n-1}$，$F_0=0$、$F_1=1$。状态向量 $\begin{bmatrix}F_{n+1}\\F_n\end{bmatrix}$ 的转移矩阵为

$$
F=\begin{bmatrix}1&1\\1&0\end{bmatrix}
$$

其特征多项式为 $\lambda^2-\lambda-1$，特征值 $\varphi=\frac{1+\sqrt5}{2}\approx 1.618$、$\psi=\frac{1-\sqrt5}{2}\approx -0.618$。对角化后可得 Binet 公式

$$
F_n=\frac{\varphi^n-\psi^n}{\sqrt5}
$$

这就是“矩阵幂 → 递推通项”的标准范式，也是第 8 章 PCA 与动力系统分析的雏形。

## 实对称矩阵与谱定理

一般矩阵的特征值可能是复数、特征向量不一定正交，甚至可能不可对角化；但**实对称矩阵**（$A^T=A$）拥有一切最好的性质。**谱定理**：若 $A$ 是 $n\times n$ 实对称矩阵，则存在正交矩阵 $Q$（$Q^TQ=I$）与实对角矩阵 $\Lambda=\operatorname{diag}(\lambda_1,\dots,\lambda_n)$，使

$$
A=Q\Lambda Q^T,\qquad Q^T A Q=\Lambda
$$

即 $A$ 可被一组标准正交的特征向量正交对角化，且全部特征值为实数。证明分三步：

1. **特征值为实数**。设 $A\mathbf{z}=\lambda\mathbf{z}$，$\mathbf{z}\ne\mathbf{0}$ 为复向量。用共轭转置 $\mathbf{z}^*$ 左乘：$\mathbf{z}^*A\mathbf{z}=\lambda\mathbf{z}^*\mathbf{z}$。由于 $A$ 实对称，$A^*=A^T=A$，故 $\mathbf{z}^*A\mathbf{z}$ 的共轭等于 $\mathbf{z}^*A^T\mathbf{z}=\mathbf{z}^*A\mathbf{z}$，它是实数；分母 $\mathbf{z}^*\mathbf{z}>0$ 也是实数，所以 $\lambda$ 为实数。
2. **不同特征值的特征向量正交**。设 $A\mathbf{u}=\lambda\mathbf{u}$、$A\mathbf{v}=\mu\mathbf{v}$，$\lambda\ne\mu$。由对称性，
   $$
   \lambda(\mathbf{u}\cdot\mathbf{v})=(A\mathbf{u})\cdot\mathbf{v}=\mathbf{u}\cdot(A\mathbf{v})=\mu(\mathbf{u}\cdot\mathbf{v})
   $$
   故 $(\lambda-\mu)(\mathbf{u}\cdot\mathbf{v})=0$。因 $\lambda\ne\mu$，得 $\mathbf{u}\cdot\mathbf{v}=0$。
3. **重特征值也能取到正交基**。对特征值 $\lambda$，特征空间 $E_\lambda$ 内先用 Gram-Schmidt 构造标准正交基。若 $E_\lambda$ 不是全空间，考虑其正交补 $E_\lambda^\perp$；对任意 $\mathbf{x}\in E_\lambda^\perp$ 与 $\mathbf{y}\in E_\lambda$，有 $(A\mathbf{x})\cdot\mathbf{y}=\mathbf{x}\cdot(A\mathbf{y})=\lambda(\mathbf{x}\cdot\mathbf{y})=0$，所以 $A\mathbf{x}\in E_\lambda^\perp$，即 $E_\lambda^\perp$ 在 $A$ 下不变。把 $A$ 限制在 $E_\lambda^\perp$ 上仍是实对称变换，对维数归纳即可补齐所有特征方向，最终得到 $n$ 个标准正交特征向量。

把特征向量按列排成 $Q$，则 $Q^TAQ=\Lambda$，即 $A=Q\Lambda Q^T$。展开写就是**谱分解**：

$$
A=\sum_{i=1}^{n}\lambda_i\mathbf{q}_i\mathbf{q}_i^T
$$

每个 $\mathbf{q}_i\mathbf{q}_i^T$ 是秩 $1$ 的投影矩阵（投影到 $\mathbf{q}_i$ 方向），$A$ 是这些投影按特征值加权之和。第 7 章的 SVD、第 8 章的 PCA 都是这一分解的推广。

**$2\times 2$ 算例**：$A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$ 的特征向量 $(1,1)$、$(1,-1)$ 已正交，归一化得

$$
Q=\frac{1}{\sqrt2}\begin{bmatrix}1&1\\1&-1\end{bmatrix},\qquad
\Lambda=\begin{bmatrix}3&0\\0&1\end{bmatrix}
$$

验证 $Q\Lambda Q^T=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}\begin{bmatrix}3&0\\0&1\end{bmatrix}\begin{bmatrix}1&1\\1&-1\end{bmatrix}=\begin{bmatrix}2&1\\1&2\end{bmatrix}=A$。

**$3\times 3$ 算例**：$B=\begin{bmatrix}4&1&1\\1&4&1\\1&1&4\end{bmatrix}$ 的谱分解为

$$
B=6\mathbf{u}_1\mathbf{u}_1^T+3\mathbf{u}_2\mathbf{u}_2^T+3\mathbf{u}_3\mathbf{u}_3^T
$$

其中 $\mathbf{u}_1=\frac{1}{\sqrt3}(1,1,1)^T$，$\mathbf{u}_2=\frac{1}{\sqrt2}(1,-1,0)^T$，$\mathbf{u}_3=\frac{1}{\sqrt6}(1,1,-2)^T$，三者两两正交且长度为 $1$。因为 $B=3I+J$，而 $\mathbf{u}_2,\mathbf{u}_3$ 与 $\mathbf{u}_1$ 正交、被 $J$ 消去，所以它们在 $B$ 下只被缩放 $3$ 倍；$\mathbf{u}_1$ 则被缩放 $6$ 倍。把这些向量拼成 $Q$，即得 $B=Q\operatorname{diag}(6,3,3)Q^T$。

**Rayleigh 商**给出特征值的极值刻画。对实对称 $A$ 与非零向量 $\mathbf{x}$，定义

$$
R(\mathbf{x})=\frac{\mathbf{x}^TA\mathbf{x}}{\mathbf{x}^T\mathbf{x}}
$$

在正交特征基下写 $\mathbf{x}=\sum y_i\mathbf{q}_i$，则

$$
R(\mathbf{x})=\frac{\sum_i\lambda_i y_i^2}{\sum_i y_i^2}
$$

这是特征值的加权平均，因此

$$
\lambda_{\min}\le R(\mathbf{x})\le\lambda_{\max}
$$

当 $\mathbf{x}$ 是 $\lambda_{\max}$ 的特征向量时取到上界，是 $\lambda_{\min}$ 的特征向量时取下界。这一结论是第 8 章“最大方差方向 = 最大特征向量”的直接依据，也是幂迭代收敛性分析的起点。

## 正定矩阵、二次型与 Sylvester 判据

给定实对称矩阵 $A$，称

$$
Q(\mathbf{x})=\mathbf{x}^TA\mathbf{x}=\sum_{i,j}a_{ij}x_ix_j
$$

为**二次型**。若对任意 $\mathbf{x}\ne\mathbf{0}$ 都有 $\mathbf{x}^TA\mathbf{x}>0$，则称 $A$ **正定**（positive definite，PD）；若对任意 $\mathbf{x}$ 都有 $\mathbf{x}^TA\mathbf{x}\ge 0$，则称**半正定**（PSD）。对非对称矩阵 $M$，二次型只依赖其对称部分：

$$
\mathbf{x}^TM\mathbf{x}=\mathbf{x}^T\frac{M+M^T}{2}\mathbf{x}
$$

所以讨论正定性时总可以先把矩阵对称化。

由谱定理，$A=Q\Lambda Q^T$，令 $\mathbf{y}=Q^T\mathbf{x}$，则

$$
\mathbf{x}^TA\mathbf{x}=\mathbf{y}^T\Lambda\mathbf{y}=\sum_{i=1}^{n}\lambda_i y_i^2
$$

于是立即得到：$A$ 正定当且仅当全部特征值 $\lambda_i>0$；半正定当且仅当全部 $\lambda_i\ge 0$；若既有正特征值又有负特征值，则称**不定**。正定矩阵还可等价地刻画为：所有顺序主子式 $\Delta_k=\det(A_{1:k,1:k})$ 均大于零（**Sylvester 判据**）；存在可逆下三角矩阵 $L$ 使 $A=LL^T$（**Cholesky 分解**，第 8 章详述）；对任意 $\mathbf{x}\ne\mathbf{0}$ 有 $\mathbf{x}^TA\mathbf{x}>0$。

**三个 $2\times 2$ 例子**：

- $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$：顺序主子式 $\Delta_1=2>0$、$\Delta_2=3>0$，特征值 $1,3>0$，正定。
- $B=\begin{bmatrix}1&2\\2&1\end{bmatrix}$：$\Delta_1=1>0$、$\Delta_2=1-4=-3<0$，特征值 $-1,3$ 异号，不定。
- $C=\begin{bmatrix}1&1\\1&1\end{bmatrix}$：$\Delta_1=1>0$、$\Delta_2=0$，特征值 $0,2$，半正定但非正定。

**几何意义**：正定矩阵的等值面 $\mathbf{x}^TA\mathbf{x}=1$ 是一个椭球，半轴长度为 $1/\sqrt{\lambda_i}$，方向为对应的特征向量。对 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$，特征值为 $3,1$，椭球沿 $(1,1)$ 方向的半轴长为 $1/\sqrt3$，沿 $(1,-1)$ 方向为 $1$；因为 $A$ 有交叉项 $2x_1x_2$，椭球相对坐标轴旋转了 $45^\circ$。在优化中，若目标函数的 Hessian 在某点正定，则该点是严格局部极小点；若 Hessian 有正有负，则是鞍点。第 8 章的 Cholesky 与协方差矩阵也以正定性为核心。

> [!WARNING]
> Sylvester 判据只对**对称矩阵**使用顺序主子式！对非对称矩阵，顺序主子式全正不能保证正定。例如 $M=\begin{bmatrix}1&10\\0&1\end{bmatrix}$ 的顺序主子式为 $1$ 与 $1$，都大于零；但对称部分是 $\begin{bmatrix}1&5\\5&1\end{bmatrix}$，取 $\mathbf{x}=(-1,1)^T$ 得 $\mathbf{x}^TM\mathbf{x}=1-10+1=-8<0$，并不正定。正确做法是先对称化，或直接检查特征值。

## 马尔可夫链与稳态分布

**马尔可夫链**描述系统在一组离散状态间转移：设状态概率向量 $\mathbf{p}_k=(p_{k,1},\dots,p_{k,n})^T$ 表示第 $k$ 步处于各状态的概率，转移矩阵 $P$ 的第 $j$ 列给出“当前在状态 $j$ 时，下一步去各状态的概率”。由于从状态 $j$ 出发的概率之和为 $1$，每一列之和为 $1$，这样的矩阵称为**列随机矩阵**。状态更新为

$$
\mathbf{p}_{k+1}=P\mathbf{p}_k
$$

初始分布 $\mathbf{p}_0$ 满足 $\mathbf{1}^T\mathbf{p}_0=1$、各分量非负；列和为 $1$ 保证这个性质在迭代中保持。

因为每一列之和为 $1$，有 $\mathbf{1}^TP=\mathbf{1}^T$，即 $\mathbf{1}^T$ 是 $P^T$ 的特征向量、特征值为 $1$。由 $\det(P-I)=0$，$P$ 必有特征值 $1$，对应非零特征向量 $\boldsymbol{\pi}$ 满足

$$
P\boldsymbol{\pi}=\boldsymbol{\pi}
$$

若把 $\boldsymbol{\pi}$ 归一化为概率分布（$\mathbf{1}^T\boldsymbol{\pi}=1$），它就是**稳态分布**。此时

$$
P^k\boldsymbol{\pi}=\boldsymbol{\pi},\qquad k=1,2,\dots
$$

即一旦进入稳态，分布不再变化。

**两状态算例**：设

$$
P=\begin{bmatrix}0.8&0.3\\0.2&0.7\end{bmatrix}
$$

第一列表示“晴”以 $0.8$ 概率留晴、$0.2$ 转雨；第二列表示“雨”以 $0.3$ 转晴、$0.7$ 留雨。求稳态：

$$
0.8\pi_1+0.3\pi_2=\pi_1\implies 0.2\pi_1=0.3\pi_2\implies \pi_1:\pi_2=3:2
$$

结合 $\pi_1+\pi_2=1$，得 $\boldsymbol{\pi}=(0.6,0.4)^T$。$P$ 的另一个特征值为 $\operatorname{tr}(P)-1=1.5-1=0.5$，故

$$
P^k=\boldsymbol{\pi}\mathbf{1}^T+0.5^k(\cdots)\xrightarrow{k\to\infty}
\begin{bmatrix}0.6&0.6\\0.4&0.4\end{bmatrix}
$$

收敛速度由次大特征值的模 $0.5$ 决定：$0.5^{20}\approx 9.5\times 10^{-7}$，所以 $P^{20}$ 已经非常接近极限矩阵，这正是 NumPy 输出四舍五入后精确显示 $0.6$ 与 $0.4$ 的原因。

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
  <text x="60" y="327" font-size="11" fill="var(--svg-accent)" text-anchor="start">极限矩阵 [[0.6, 0.6], [0.4, 0.4]]；收敛速度由 |λ2|^k = 0.5^k 决定</text>
</svg>
```

**收敛条件与反例**：并非所有随机矩阵都收敛到唯一稳态。若矩阵**可约**（状态可分成互不沟通的闭类），稳态可能不唯一；例如 $P=\begin{bmatrix}1&0\\0&1\end{bmatrix}$ 的稳态可以是任意 $(p,1-p)^T$，$P^k$ 恒为 $I$。若矩阵**周期**（如 $P=\begin{bmatrix}0&1\\1&0\end{bmatrix}$），特征值为 $1,-1$，$P^k$ 在 $I$ 与 $P$ 之间振荡，不收敛。**Perron–Frobenius 定理**指出：若 $P$ 的所有元素严格为正（不可约且非周期），则存在唯一稳态分布 $\boldsymbol{\pi}$，特征值 $1$ 为单根，其余特征值满足 $|\lambda_i|<1$，且对任意初始分布 $P^k\mathbf{p}_0\to\boldsymbol{\pi}$。PageRank 正是用一个“随机跳转”项把稀疏的网页链接矩阵变成正矩阵，从而保证唯一稳态；MCMC 方法则反过来设计转移矩阵，使目标分布成为其稳态。

## 幂迭代与 QR 迭代简介

当矩阵很大、无法展开特征多项式时，数值线性代数用迭代法求特征值。最基础的是**幂迭代**：

$$
\mathbf{x}_{k+1}=\frac{A\mathbf{x}_k}{\|A\mathbf{x}_k\|_2}
$$

若 $|\lambda_1|>|\lambda_2|\ge\cdots\ge|\lambda_n|$，且初始向量 $\mathbf{x}_0$ 在主特征向量方向上的分量非零，则 $\mathbf{x}_k$ 收敛到主特征向量（相差一个符号），收敛速率约为 $|\lambda_2/\lambda_1|^k$。收敛后可用 **Rayleigh 商**

$$
\lambda\approx\frac{\mathbf{x}_k^TA\mathbf{x}_k}{\mathbf{x}_k^T\mathbf{x}_k}
$$

估计主特征值。对 $M=\begin{bmatrix}6&2\\2&3\end{bmatrix}$，特征值为 $7,2$；从 $\mathbf{x}_0=(1,0)^T$ 迭代 $10$ 步，得到近似 $(0.8944,0.4472)^T$，与真特征向量 $(2,1)^T/\sqrt5\approx(0.8944,0.4472)^T$ 一致，Rayleigh 商为 $7.0000$。

若需要最小特征值，可对 $A^{-1}$ 做幂迭代（**反幂法**），或对 $(A-\sigma I)^{-1}$ 做带位移的反幂法，快速求靠近 $\sigma$ 的特征值。若主特征值不唯一（$|\lambda_1|=|\lambda_2|$）或初始向量恰好与主特征向量正交，幂迭代会失效或收敛到错误方向；实际中会加入随机初始化与多次重启。

**QR 迭代**把幂迭代推广到全部特征值。其基本步骤是：

1. 对 $A_k$ 做 QR 分解：$A_k=Q_kR_k$；
2. 令 $A_{k+1}=R_kQ_k=Q_k^TA_kQ_k$。

每一步都是相似变换，所以特征值不变；在适当条件下，$A_k$ 收敛到上三角矩阵（实 Schur 形），对角元即特征值；若出现复共轭特征值，则收敛到含 $2\times 2$ 块的准上三角形。实际算法会加入**位移**（如 Wilkinson 位移）来加速收敛，并先把矩阵化为 Hessenberg 形；实对称矩阵则化为三对角形后迭代，速度更快且数值更稳定。`np.linalg.eig` 与 `np.linalg.eigh` 的底层正是 QR 类算法；`eigh` 利用对称性，只处理三角/三对角结构，并保证正交特征向量，因此在 PCA、谱聚类等场景中应优先使用。

## 手算与 NumPy 验证

第一段代码验证特征值、对角化、矩阵幂、亏损矩阵与 Fibonacci 矩阵。注意 `np.linalg.eig` 返回的特征向量矩阵列已归一化，但符号可能与手算相反；这里用显式的 $P$ 与 $D$ 做幂运算，避免依赖特征向量的排列与符号。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[2.0, 1.0],
              [1.0, 2.0]])
vals, vecs = np.linalg.eig(A)
print("eigenvalues =", vals)
print("eigenvectors (columns) =\n", vecs)

P = np.array([[1.0, 1.0],
              [1.0, -1.0]]) / np.sqrt(2)
D = np.diag([3.0, 1.0])
print("max |A - P D P^-1| =", f"{np.abs(A - P @ D @ np.linalg.inv(P)).max():.2e}")
A10 = P @ np.diag([3.0 ** 10, 1.0]) @ P.T
print("A^10 =\n", np.round(A10))
print("A^10 @ (1,1) =", np.round(A10 @ np.array([1.0, 1.0])))
print("3^10 * (1,1) =", np.round(3.0 ** 10 * np.array([1.0, 1.0])))

B = np.array([[4.0, 1.0, 1.0],
              [1.0, 4.0, 1.0],
              [1.0, 1.0, 4.0]])
print("-" * 46)
print("eig(B) =", np.linalg.eigvals(B))
print("trace(B) =", np.trace(B), " det(B) =", round(np.linalg.det(B), 10))

S = np.array([[1.0, 1.0],
              [0.0, 1.0]])
print("eig(S) =", np.linalg.eigvals(S))
print("rank(S - I) =", np.linalg.matrix_rank(S - np.eye(2)))

F = np.array([[1.0, 1.0],
              [1.0, 0.0]])
print("eig(Fibonacci matrix) =", np.linalg.eigvals(F))
```

运行后得到：

```text
eigenvalues = [3. 1.]
eigenvectors (columns) =
 [[ 0.7071 -0.7071]
 [ 0.7071  0.7071]]
max |A - P D P^-1| = 0.00e+00
A^10 =
 [[29525. 29524.]
 [29524. 29525.]]
A^10 @ (1,1) = [59049. 59049.]
3^10 * (1,1) = [59049. 59049.]
----------------------------------------------
eig(B) = [6. 3. 3.]
trace(B) = 12.0  det(B) = 54.0
eig(S) = [1. 1.]
rank(S - I) = 1
eig(Fibonacci matrix) = [ 1.618 -0.618]
```

输出与手算一致：$A$ 的特征值为 $3,1$，$A^{10}=\begin{bmatrix}29525&29524\\29524&29525\end{bmatrix}$，对 $(1,1)^T$ 的作用等于 $3^{10}(1,1)^T$；$B$ 的特征值为 $6,3,3$，迹为 $12$、行列式为 $54$；剪切矩阵 $S$ 的特征值为 $1,1$，但 $\operatorname{rank}(S-I)=1$，几何重数为 $1<2$，不可对角化；Fibonacci 矩阵的特征值约为 $1.618$ 与 $-0.618$，即 $\varphi$ 与 $\psi$。

第二段代码验证谱定理、正定性判据、马尔可夫链收敛与幂迭代。注意 `np.linalg.eigvalsh` 只返回实对称矩阵的特征值并按升序排列，适合与顺序主子式对照。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# 1) 谱定理：A = Q Lambda Q^T
A = np.array([[2.0, 1.0],
              [1.0, 2.0]])
Q = np.array([[1.0, 1.0],
              [1.0, -1.0]]) / np.sqrt(2)
Lam = np.diag([3.0, 1.0])
print("max |A - Q Lam Q^T| =", f"{np.abs(A - Q @ Lam @ Q.T).max():.2e}")
Z = Q.T @ Q
Z[np.abs(Z) < 1e-12] = 0.0
print("Q^T Q =\n", Z)

# 2) 正定性：顺序主子式与特征值
for name, M in [("PD", np.array([[2.0, 1.0], [1.0, 2.0]])),
                ("indef", np.array([[1.0, 2.0], [2.0, 1.0]])),
                ("PSD", np.array([[1.0, 1.0], [1.0, 1.0]]))]:
    minors = [float(M[0, 0]), round(float(np.linalg.det(M)), 10)]
    print(name, "leading minors =", minors, " eigenvalues =", np.linalg.eigvalsh(M))

# 3) 马尔可夫链收敛到稳态
P = np.array([[0.8, 0.3],
              [0.2, 0.7]])
for k in [1, 2, 5, 20]:
    print(f"P^{k} =\n", np.round(np.linalg.matrix_power(P, k), 4))
print("eig(P) =", np.linalg.eigvals(P))

# 4) 幂迭代
M = np.array([[6.0, 2.0],
              [2.0, 3.0]])
x = np.array([1.0, 0.0])
for k in range(10):
    x = M @ x
    x = x / np.linalg.norm(x)
lam = x @ M @ x
print("-" * 46)
print("power iteration x =", np.round(x, 4))
print("Rayleigh quotient =", f"{lam:.4f}")
print("eig(M) =", np.linalg.eigvals(M))
```

输出为：

```text
max |A - Q Lam Q^T| = 2.22e-16
Q^T Q =
 [[1. 0.]
 [0. 1.]]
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
----------------------------------------------
power iteration x = [0.8944 0.4472]
Rayleigh quotient = 7.0000
eig(M) = [7. 2.]
```

`max |A - Q Lam Q^T| = 2.22e-16` 与 `Q^T Q = I` 验证了谱定理；正定矩阵的顺序主子式 $(2,3)$ 全正、特征值 $(1,3)$ 全正；不定矩阵的行列式为 $-3$、特征值异号；半正定矩阵的行列式为 $0$、特征值含 $0$。马尔可夫链 $P^{20}$ 已收敛到极限矩阵 $\begin{bmatrix}0.6&0.6\\0.4&0.4\end{bmatrix}$，幂迭代得到主特征向量 $(0.8944,0.4472)^T$ 与特征值 $7$。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 把对角线元素直接当特征值 | 只有三角矩阵、对角矩阵才成立 | 对一般矩阵必须解 $\det(A-\lambda I)=0$；可用 $\operatorname{tr}$ 与 $\det$ 自检 |
| 认为“有重特征值就不可对角化” | 混淆代数重数与几何重数 | 检查每个特征值的 $\dim N(A-\lambda I)$ 是否等于代数重数；$2I$ 可对角化，剪切矩阵不可 |
| 把相似当成相等，或把 $A=PDP^{-1}$ 写成 $A=P^{-1}DP$ | 坐标变换方向混淆 | 用“$P$ 的列是特征向量”验证 $AP=PD$；再检查 $P$ 是否可逆 |
| 实对称矩阵用普通 `eig` 后特征向量不正交 | 数值算法与退化特征值导致基不唯一 | 用 `np.linalg.eigh`；对重特征值可在特征空间内做 Gram-Schmidt |
| 认为所有特征向量都两两正交 | 只有对称/Hermitian 矩阵的不同特征值才自动正交 | 一般矩阵的特征向量可能不正交；验证 $A^T=A$（或 $A^*=A$） |
| 用幂迭代求特征值却收敛到错误答案 | 主特征值不唯一、初始向量与主特征向量正交，或矩阵可约/周期 | 随机初始化、多次重启；先检查特征值模的间隙；必要时用反幂法或 QR 算法 |
| 对非对称矩阵使用 Sylvester 顺序主子式判正定 | Sylvester 判据要求矩阵对称 | 先取对称部分 $(A+A^T)/2$，或直接检查特征值 |
| 马尔可夫链按行随机约定建模，却按列向量更新 | 行随机与列随机是两套转置约定 | 明确 $\mathbf{p}_{k+1}=P\mathbf{p}_k$ 时 $P$ 应为列随机；稳态满足 $P\boldsymbol{\pi}=\boldsymbol{\pi}$ |
| 认为 $P^k$ 一定会收敛 | 矩阵可约（多闭类）或周期（特征值模为 1 但不等于 1） | 检查不可约性与非周期性；Perron–Frobenius 需要正矩阵或不可约非周期条件 |

## 本章小结

- 特征值 $\lambda$ 与特征向量 $\mathbf{v}\ne\mathbf{0}$ 满足 $A\mathbf{v}=\lambda\mathbf{v}$；特征空间 $E_\lambda=N(A-\lambda I)$ 的维数是几何重数，代数重数是特征多项式的根重数。
- $\det(A-\lambda I)=0$ 求特征值；$\operatorname{tr}(A)=\sum\lambda_i$、$\det(A)=\prod\lambda_i$；三角矩阵特征值在对角线上，实对称矩阵特征值为实数。
- 相似变换 $B=P^{-1}AP$ 保持特征多项式；$A$ 可对角化 $\iff$ 存在 $n$ 个线性无关特征向量 $\iff$ 每个特征值的几何重数等于代数重数；$A^k=PD^kP^{-1}$。
- 谱定理：实对称矩阵可正交对角化为 $A=Q\Lambda Q^T=\sum_i\lambda_i\mathbf{q}_i\mathbf{q}_i^T$；不同特征值的特征向量正交；Rayleigh 商给出特征值的极值刻画。
- 正定 $\iff$ 全部特征值为正 $\iff$ 顺序主子式全正（Sylvester）$\iff$ 存在 Cholesky 分解 $A=LL^T$；二次型的几何是椭球。
- 列随机矩阵的稳态分布是特征值 $1$ 的特征向量 $P\boldsymbol{\pi}=\boldsymbol{\pi}$；正矩阵保证唯一稳态与 $P^k\to\boldsymbol{\pi}\mathbf{1}^T$；幂迭代求主特征对，QR 迭代求全部特征值。

下一章，我们将从“投影到子空间”的视角重建最小二乘：Gram-Schmidt 如何把任意基变成正交基，QR 分解如何稳定地求解正规方程，以及条件数如何决定数值精度。

## 动手练习与思考题

**练习 1**：设 $A=\begin{bmatrix}3&1\\1&3\end{bmatrix}$。求特征值、特征向量，写出 $A=PDP^{-1}$，并计算 $A^5$ 与一般公式 $A^n$。

<details>
<summary>参考答案与解题思路</summary>

特征多项式：

$$
\det(A-\lambda I)=(3-\lambda)^2-1=0\implies \lambda=4\ \text{或}\ \lambda=2
$$

对 $\lambda=4$：$A-4I=\begin{bmatrix}-1&1\\1&-1\end{bmatrix}$，特征向量 $\mathbf{v}_1=(1,1)^T$。对 $\lambda=2$：$A-2I=\begin{bmatrix}1&1\\1&1\end{bmatrix}$，特征向量 $\mathbf{v}_2=(1,-1)^T$。取

$$
P=\begin{bmatrix}1&1\\1&-1\end{bmatrix},\quad D=\begin{bmatrix}4&0\\0&2\end{bmatrix},\quad P^{-1}=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}
$$

于是 $A=PDP^{-1}$，且

$$
A^n=P\begin{bmatrix}4^n&0\\0&2^n\end{bmatrix}P^{-1}
=\frac12\begin{bmatrix}4^n+2^n&4^n-2^n\\4^n-2^n&4^n+2^n\end{bmatrix}
$$

取 $n=5$：$4^5=1024$、$2^5=32$，故

$$
A^5=\frac12\begin{bmatrix}1024+32&1024-32\\1024-32&1024+32\end{bmatrix}
=\begin{bmatrix}528&496\\496&528\end{bmatrix}
$$

检验：$A^2=\begin{bmatrix}10&6\\6&10\end{bmatrix}$，逐步相乘可核对 $A^5$ 的对角元为 $528$、非对角元为 $496$；也可直接算 $A^5\mathbf{v}_1=4^5\mathbf{v}_1$、$A^5\mathbf{v}_2=2^5\mathbf{v}_2$，与公式一致。

</details>

**练习 2**：判断下列矩阵是否可对角化，并说明理由：

1. $A=\begin{bmatrix}2&1\\0&2\end{bmatrix}$；
2. $B=\begin{bmatrix}2&0\\0&2\end{bmatrix}$；
3. $C=\begin{bmatrix}2&1\\1&2\end{bmatrix}$；
4. $D=\begin{bmatrix}1&1&0\\0&1&1\\0&0&1\end{bmatrix}$。

<details>
<summary>参考答案与解题思路</summary>

1. $A$ 是上三角矩阵，特征值为 $2,2$，代数重数为 $2$。$A-2I=\begin{bmatrix}0&1\\0&0\end{bmatrix}$ 的秩为 $1$，故几何重数 $=2-1=1<2$，不可对角化。
2. $B=2I$，任意非零向量都是特征向量，几何重数 $2=$ 代数重数 $2$，可对角化（$B=P(2I)P^{-1}$ 对任意可逆 $P$ 成立）。
3. $C$ 的特征值为 $3,1$，互不相同，故有两个线性无关特征向量，可对角化。实际上 $C=\begin{bmatrix}2&1\\1&2\end{bmatrix}$ 是实对称矩阵，必有正交特征基。
4. $D$ 是上三角矩阵，特征值全为 $1$（代数重数 $3$）。$D-I=\begin{bmatrix}0&1&0\\0&0&1\\0&0&0\end{bmatrix}$ 的秩为 $2$，故几何重数 $=3-2=1<3$，不可对角化（这是一个 $3$ 阶 Jordan 块）。

一般判别法：对每个特征值 $\lambda$，计算 $\dim N(A-\lambda I)=n-\operatorname{rank}(A-\lambda I)$；若对所有 $\lambda$ 都等于其代数重数，则可对角化，否则不可。

</details>

**练习 3**：设 $A=\begin{bmatrix}1&2\\2&1\end{bmatrix}$。验证 $A$ 是实对称矩阵，求特征值与标准正交特征向量，写出谱分解 $A=Q\Lambda Q^T$，并计算 Rayleigh 商在 $\mathbf{x}=(1,0)^T$ 处为何介于 $\lambda_{\min}$ 与 $\lambda_{\max}$ 之间。

<details>
<summary>参考答案与解题思路</summary>

特征多项式：

$$
\det(A-\lambda I)=(1-\lambda)^2-4=0\implies \lambda=3\ \text{或}\ \lambda=-1
$$

对 $\lambda=3$：$A-3I=\begin{bmatrix}-2&2\\2&-2\end{bmatrix}$，取 $\mathbf{q}_1=\frac{1}{\sqrt2}(1,1)^T$。对 $\lambda=-1$：$A+I=\begin{bmatrix}2&2\\2&2\end{bmatrix}$，取 $\mathbf{q}_2=\frac{1}{\sqrt2}(1,-1)^T$。两向量正交，验证 $A\mathbf{q}_1=3\mathbf{q}_1$、$A\mathbf{q}_2=-\mathbf{q}_2$。取

$$
Q=\frac{1}{\sqrt2}\begin{bmatrix}1&1\\1&-1\end{bmatrix},\qquad \Lambda=\begin{bmatrix}3&0\\0&-1\end{bmatrix}
$$

则

$$
Q\Lambda Q^T
=\frac12\begin{bmatrix}1&1\\1&-1\end{bmatrix}\begin{bmatrix}3&0\\0&-1\end{bmatrix}\begin{bmatrix}1&1\\1&-1\end{bmatrix}
=\frac12\begin{bmatrix}3-1&3+1\\3+1&3-1\end{bmatrix}
=\begin{bmatrix}1&2\\2&1\end{bmatrix}=A
$$

谱分解为 $A=3\mathbf{q}_1\mathbf{q}_1^T-\mathbf{q}_2\mathbf{q}_2^T$。在 $\mathbf{x}=(1,0)^T$ 处，

$$
R(\mathbf{x})=\frac{\mathbf{x}^TA\mathbf{x}}{\mathbf{x}^T\mathbf{x}}=\frac{1}{1}=1
$$

而 $\lambda_{\min}=-1\le 1\le 3=\lambda_{\max}$。写成特征基展开：$\mathbf{x}=\frac{1}{\sqrt2}\mathbf{q}_1+\frac{1}{\sqrt2}\mathbf{q}_2$，于是

$$
R(\mathbf{x})=\frac{3\cdot\frac12+(-1)\cdot\frac12}{\frac12+\frac12}=1
$$

正是特征值的加权平均。

</details>

**练习 4（思考题）**：

1. 设 $P=\begin{bmatrix}0.9&0.2\\0.1&0.8\end{bmatrix}$（列随机）。求稳态分布 $\boldsymbol{\pi}$、$P$ 的特征值，并写出 $\lim_{k\to\infty}P^k$。
2. 设 $A=\begin{bmatrix}2&a\\a&2\end{bmatrix}$。求使 $A$ 正定的 $a$ 的取值范围，并解释几何意义。

<details>
<summary>参考答案与解题思路</summary>

**第 1 问**：设 $\boldsymbol{\pi}=(\pi_1,\pi_2)^T$ 满足 $P\boldsymbol{\pi}=\boldsymbol{\pi}$：

$$
0.9\pi_1+0.2\pi_2=\pi_1\implies 0.1\pi_1=0.2\pi_2\implies \pi_1=2\pi_2
$$

结合 $\pi_1+\pi_2=1$，得 $\pi_1=2/3$、$\pi_2=1/3$，即 $\boldsymbol{\pi}=(2/3,1/3)^T$。特征值为 $1$ 与 $\operatorname{tr}(P)-1=1.7-1=0.7$。由于 $P$ 是正矩阵（所有元素大于零），由 Perron–Frobenius 定理，$P^k\to\boldsymbol{\pi}\mathbf{1}^T$：

$$
\lim_{k\to\infty}P^k=\begin{bmatrix}2/3&2/3\\1/3&1/3\end{bmatrix}
$$

收敛速度由 $0.7^k$ 决定。

**第 2 问**：$A$ 对称，顺序主子式为 $\Delta_1=2>0$、$\Delta_2=4-a^2$。由 Sylvester 判据，$A$ 正定当且仅当 $4-a^2>0$，即 $|a|<2$。等价地，特征值为 $2+a$ 与 $2-a$，两者都为正 $\iff -2<a<2$。几何上，$A$ 正定意味着二次型 $2x_1^2+2ax_1x_2+2x_2^2$ 的等值线是椭圆（$|a|<2$）；当 $|a|=2$ 时退化为两条平行直线（半正定）；当 $|a|>2$ 时出现双曲线（不定）。

</details>
