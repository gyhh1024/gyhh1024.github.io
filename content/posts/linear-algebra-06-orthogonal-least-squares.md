---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 6
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 06 · 正交投影、Gram-Schmidt 与最小二乘
summary: 学完能用最小二乘拟合数据、写正交投影矩阵，并用 QR 或 lstsq 稳定求解、排查病态与共线性；附面试速查、条件数诊断命令和传感器标定实战。
---

## 本章目标与前置知识

第 3 章已经指出：当方程 `A x = b` 无解时，最佳近似是把 b 投影到列空间 C(A)，残差落在左零空间。但当时只给了几何图像与正规方程，没有回答三个工程上至关重要的问题：**投影矩阵具体怎么算？如何稳定地求正交基？当 AᵀA 病态时该怎么办？**

本章把这三个问题一次解决。先建立正交基与正交矩阵的语言，说明为什么“标准正交”能让坐标、投影与最小二乘都变成简单的点积；然后推导 Gram-Schmidt 与 QR 分解，对比经典 GS、改进 GS 与 Householder 的数值表现；接着给出正交投影矩阵的完整性质，并用直线拟合算例走通“建模 → 正规方程 → 残差 → R² → 预测”的全流程；最后讨论条件数、正规方程的“平方效应”与 `np.linalg.lstsq` 的使用。推导和证明收在折叠块里，主流程只留结论、代码、图和排错清单。

前置知识：第 1 章的点积、范数、投影与正交；第 2 章的矩阵乘法与逆；第 3 章的四个子空间与最小二乘几何；第 5 章的特征值与正定矩阵。若对 AᵀA 的性质还不熟悉，本章会在推导里补上。

读完本章你应当能够：

- 能用 `np.linalg.lstsq` 或 QR 解线性最小二乘，知道什么情况下不该显式形成并求逆 AᵀA。
- 能写出并验证正交投影矩阵：幂等、对称、残差与列空间正交、值域是列空间。
- 能实现 Gram-Schmidt，理解 CGS、MGS 与 Householder QR 在浮点下的差别，并解释为什么库不直接用 GS。
- 能算出拟合的 SSE、R² 与条件数，判断共线性、外推风险和“R² 很高但模型不可用”的情况。
- 能排查 `LinAlgError`、秩亏、病态、多项式拟合系数爆炸，并给出修复方案。
- 面试能答清正规方程、QR 稳定性、投影矩阵、超定/欠定、正则化与 R² 陷阱。

## 程序员视角：这章用在哪

最小二乘大概是工程师最常用的线性代数。硬件同学用 ADC 读数和真实温度做标定，拟合一条或几条曲线；前端画趋势线、后端做转化率归因；图形与视觉里估计单应矩阵、相机参数、点云配准，全是“超定方程组找最接近的解”；音频做回声消除与系统辨识；机器学习里的线性回归、逻辑回归、Gauss-Newton、推荐系统评分拟合，底层都在解最小二乘。你未必需要手推正规方程，但一定要知道：为什么库不直接求 `inv(A.T @ A)`，为什么 R² 很高仍可能预测得很差，为什么特征量纲差 100 倍会让系数“爆炸”。

技术栈上，`np.linalg.lstsq` 是最省事的入口（底层用 SVD，秩亏时给最小范数解）；`np.linalg.qr` 与 `scipy.linalg.lstsq`、`scipy.linalg.qr` 适合需要显式正交基或做性能控制的场景；非线性拟合用 `scipy.optimize.least_squares`、`curve_fit`；业务回归常用 `sklearn.linear_model.LinearRegression`、`Ridge` 或 `statsmodels` 的 OLS。几何类库（如 OpenCV 的 `solvePnP`、`findHomography`）内部也会做最小二乘或 DLT，只是封装得更深。面试常问“线性回归闭式解”“为什么用 QR 不用正规方程”“投影矩阵有哪些性质”“共线性和过拟合怎么处理”“L1/L2 正则化的区别”。

哪些可以晚点再深入：Householder 反射的具体构造、CGS 的误差分析、列主元 QR 的实现、Givens 旋转的并行调度，这些先当黑盒。真正值钱的是工程判断：**看到 `A.T @ A` 条件数过大就换 `lstsq`；看到共线性就去列或加正则；看到 R² 很高但残差有模式，就检查模型设定与外推。** 不做算法工程师，也躲不开这些——因为几乎所有“用数据调个参数”的场景，最后都会落在一个最小二乘或它的变体上。

- **硬件/嵌入式**：ADC 线性/多项式标定、传感器温漂补偿、陀螺仪零偏拟合；标定区间外不要外推。
- **图形/视觉/机器人**：仿射变换、单应矩阵、相机标定、点云配准都是超定最小二乘。
- **数据分析/增长**：线性回归、CUPED 协变量调整、趋势线与归因；R² 高不等于因果，也不等于可外推。
- **音频/信号**：回声消除、自适应滤波、系统辨识；正则化与数值稳定决定能不能实时跑。
- **面试与排错**：条件数、QR 与正规方程、投影矩阵、欠定最小范数解、共线性与正则化是高频组合题。

## 内积空间、正交与标准正交基

在 Rⁿ 中，标准内积记作 uᵀv，长度是 ‖u‖ = √(uᵀu)，夹角由 `cos θ = (uᵀv) / (‖u‖‖v‖)` 给出；内积为 0 称两向量**正交**。若一组向量两两正交且长度均为 1，就称为**标准正交基**。把它们按列拼成矩阵 Q，条件等价于 `Q.T @ Q == I`；这样的 Q 是**正交矩阵**，满足 `Q.T == inv(Q)`，并且保持内积、长度与角度：`Qx` 只是把 x 旋转或反射，不会拉伸或剪切。

标准正交基最大的红利是“求坐标不用解方程”。把 x 在基下展开，系数就是 x 与每个基向量的点积；整组坐标就是 `Q.T @ x`。投影到前 r 列张成的子空间也只是一次矩阵乘法。一般基要求 `B^{-1} x`，标准正交基只要转置乘法，这在数值和性能上都是巨大的简化。

对由 q₁, …, q_r 张成的子空间 W，投影是

$$
\operatorname{proj}_W\mathbf{x}=QQ^T\mathbf{x}
$$

这里 Q 只取前 r 列。残差 `x − QQᵀx` 与每个 qᵢ 正交，也就与整个 W 正交。这个公式是本章后面所有投影矩阵的原型。

**例子**：取 `Q = 1/√2 * [[1, 1], [1, -1]]`，x = (3, 1)。坐标是 `Q.T @ x = (2√2, √2)`，坐标平方和为 8 + 2 = 10，正好等于原向量长度平方 9 + 1；这就是高维勾股定理（Parseval 恒等式）。把 x 投影到第一列张成的直线 y = x 上，得到 (2, 2)，残差 (1, −1) 与 (1, 1) 正交。

```python
import numpy as np

Q = np.array([[1.0, 1.0], [1.0, -1.0]]) / np.sqrt(2)
x = np.array([3.0, 1.0])
coords = Q.T @ x
print("Q^T Q =\n", np.round(Q.T @ Q, 6))
print("coords =", np.round(coords, 4), " |coords|^2 =", round(float(coords @ coords), 6))

P = Q[:, :1] @ Q[:, :1].T          # 投影到第一列张成的直线 y = x
print("P x =", np.round(P @ x, 4), " residual =", np.round(x - P @ x, 4))
print("residual dot (1,1) =", round(float((x - P @ x) @ np.array([1.0, 1.0])), 6))
```

输出：

```text
Q^T Q =
 [[ 1. -0.]
 [-0.  1.]]
coords = [2.8284 1.4142]  |coords|^2 = 10.0
P x = [2. 2.]  residual = [ 1. -1.]
residual dot (1,1) = 0.0
```

`Q^T Q = I` 说明 Q 是正交矩阵；投影残差与方向 (1, 1) 的点积为 0，说明它确实落在正交补上。后面更一般的投影矩阵 P 会满足同样的几何性质，只是换成任意列空间 C(A)。

<details>
<summary>数学推导（可选看）：正交基下坐标为什么是点积、Parseval 恒等式与正交投影公式</summary>

**坐标**：设 $\mathbf{q}_1,\dots,\mathbf{q}_n$ 是标准正交基，$\mathbf{x}=\sum_i c_i\mathbf{q}_i$。两边与 $\mathbf{q}_j$ 作内积：

$$
\mathbf{q}_j\cdot\mathbf{x}=\sum_i c_i(\mathbf{q}_j\cdot\mathbf{q}_i)=c_j
$$

因为 $\mathbf{q}_j\cdot\mathbf{q}_i=\delta_{ij}$。所以 $\mathbf{x}=\sum_i(\mathbf{q}_i\cdot\mathbf{x})\mathbf{q}_i$，坐标向量是 $Q^T\mathbf{x}$。

**Parseval**：对上式两边取范数平方，交叉项因正交全部消失：

$$
\|\mathbf{x}\|_2^2=\sum_{i=1}^{n}(\mathbf{q}_i\cdot\mathbf{x})^2
$$

**正交矩阵保内积**：$(Q\mathbf{x})\cdot(Q\mathbf{y})=\mathbf{x}^TQ^TQ\mathbf{y}=\mathbf{x}\cdot\mathbf{y}$；取 $\mathbf{y}=\mathbf{x}$ 得保长度，再由夹角公式得保角度。$Q^TQ=I$ 说明 $Q^{-1}=Q^T$。

**投影到子空间**：设 $W=\operatorname{span}\{\mathbf{q}_1,\dots,\mathbf{q}_r\}$，令 $\hat{\mathbf{x}}=\sum_{i=1}^r(\mathbf{q}_i\cdot\mathbf{x})\mathbf{q}_i=QQ^T\mathbf{x}$。对每个基向量，

$$
(\mathbf{x}-\hat{\mathbf{x}})\cdot\mathbf{q}_j=(\mathbf{x}\cdot\mathbf{q}_j)-(\mathbf{x}\cdot\mathbf{q}_j)=0
$$

所以残差与 W 正交。若 $\mathbf{w}\in W$，则 $\mathbf{x}-\mathbf{w}=(\mathbf{x}-\hat{\mathbf{x}})+(\hat{\mathbf{x}}-\mathbf{w})$，后两项正交，由勾股定理 $\|\mathbf{x}-\mathbf{w}\|_2^2=\|\mathbf{x}-\hat{\mathbf{x}}\|_2^2+\|\hat{\mathbf{x}}-\mathbf{w}\|_2^2\ge\|\mathbf{x}-\hat{\mathbf{x}}\|_2^2$，等号仅当 $\mathbf{w}=\hat{\mathbf{x}}$。因此 $\hat{\mathbf{x}}$ 是 W 中离 x 最近的点。

</details>

## Gram-Schmidt 正交化与 QR 分解

现实中的基通常不是标准正交的。Gram-Schmidt 的思想极其朴素：**按顺序处理每个向量，减去它在已有正交方向上的全部投影，剩下的部分必然与它们正交，再单位化即可。** 设 g₁,…,gₙ 线性无关，递推为

$$
\mathbf{q}_1=\frac{\mathbf{g}_1}{\|\mathbf{g}_1\|_2},\qquad
\mathbf{v}_k=\mathbf{g}_k-\sum_{i=1}^{k-1}(\mathbf{g}_k\cdot\mathbf{q}_i)\mathbf{q}_i,\qquad
\mathbf{q}_k=\frac{\mathbf{v}_k}{\|\mathbf{v}_k\|_2}
$$

因为 g 线性无关，每个 vₖ 都不会是零向量，过程可以一直进行。这就是**经典 Gram-Schmidt（CGS）**。

**算例**：对 `A = [[1, 1, 0], [1, 0, 1], [0, 1, 1]]`，三列分别是 g₁、g₂、g₃。计算得 q₁ = (1, 1, 0)/√2，q₂ = (1, −1, 2)/√6，q₃ = (−1, 1, 1)/√3。把它们按列拼成 Q，满足 `Q.T @ Q = I`。把过程倒过来看：每个 gⱼ 都是 q₁,…,qⱼ 的线性组合，且 qⱼ 的系数是 vⱼ 的长度，于是得到 **QR 分解**：

$$
A=QR
$$

其中 Q 的列标准正交，R 是上三角矩阵：R 的第 (i, j) 元是 gⱼ 在 qᵢ 上的投影（i ≤ j），对角元 rⱼⱼ = ‖vⱼ‖。对上例，R 的对角元是 √2、√6/2、2/√3。QR 分解不唯一：把某个 qᵢ 变号、R 对应行也变号，乘积不变；规定 R 对角元为正后，列满秩时分解唯一。QR 的用途很广：解最小二乘、QR 迭代求特征值、求 SVD、构造正交基。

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

<details>
<summary>数学推导（可选看）：Gram-Schmidt 的逐步验证、R 的元素与 QR 分解的性质</summary>

**正交性验证**：第二步中

$$
\mathbf{v}_2=\mathbf{g}_2-(\mathbf{g}_2\cdot\mathbf{q}_1)\mathbf{q}_1
$$

则 $\mathbf{v}_2\cdot\mathbf{q}_1=\mathbf{g}_2\cdot\mathbf{q}_1-(\mathbf{g}_2\cdot\mathbf{q}_1)(\mathbf{q}_1\cdot\mathbf{q}_1)=0$。一般地，第 k 步构造的 $\mathbf{v}_k$ 与每个 $\mathbf{q}_i$（i < k）正交，因为它减去了所有方向上的投影；而前面各 $\mathbf{q}_i$ 已两两正交，所以新加入的 $\mathbf{q}_k$ 与它们全部正交。由于 $\mathbf{g}_1,\dots,\mathbf{g}_n$ 线性无关，$\mathbf{v}_k$ 不可能为零，否则 $\mathbf{g}_k$ 就是前面向量的线性组合。

**3×3 算例的中间步骤**：$A=[\mathbf{g}_1\ \mathbf{g}_2\ \mathbf{g}_3]=\begin{bmatrix}1&1&0\\1&0&1\\0&1&1\end{bmatrix}$。

1. $\|\mathbf{g}_1\|=\sqrt2$，故 $\mathbf{q}_1=\frac{1}{\sqrt2}(1,1,0)^T$。
2. $\mathbf{g}_2\cdot\mathbf{q}_1=\frac{1}{\sqrt2}$，减去投影 $\frac12(1,1,0)^T$ 得 $\mathbf{v}_2=(0.5,-0.5,1)^T=\frac12(1,-1,2)^T$，$\|\mathbf{v}_2\|=\frac{\sqrt6}{2}$，故 $\mathbf{q}_2=\frac{1}{\sqrt6}(1,-1,2)^T$。
3. $\mathbf{g}_3\cdot\mathbf{q}_1=\frac{1}{\sqrt2}$，$\mathbf{g}_3\cdot\mathbf{q}_2=\frac{1}{\sqrt6}$。相减得

$$
\mathbf{v}_3=\begin{bmatrix}0\\1\\1\end{bmatrix}-\frac12\begin{bmatrix}1\\1\\0\end{bmatrix}-\frac16\begin{bmatrix}1\\-1\\2\end{bmatrix}
=\begin{bmatrix}-2/3\\2/3\\2/3\end{bmatrix}
=\frac23\begin{bmatrix}-1\\1\\1\end{bmatrix}
$$

故 $\|\mathbf{v}_3\|=\frac{2}{\sqrt3}$，$\mathbf{q}_3=\frac{1}{\sqrt3}(-1,1,1)^T$。

**R 的元素**：由 $A=QR$ 且 Q 的列标准正交，$R=Q^TA$，所以 $r_{ij}=\mathbf{q}_i\cdot\mathbf{g}_j$。当 $i>j$ 时，$\mathbf{g}_j$ 是 $\mathbf{q}_1,\dots,\mathbf{q}_j$ 的线性组合，与 $\mathbf{q}_i$ 正交，故 $r_{ij}=0$，R 为上三角。对角元 $r_{jj}=\mathbf{q}_j\cdot\mathbf{g}_j=\|\mathbf{v}_j\|$。

对上例，

$$
R=\begin{bmatrix}\sqrt2&1/\sqrt2&1/\sqrt2\\0&\sqrt6/2&1/\sqrt6\\0&0&2/\sqrt3\end{bmatrix}
$$

**存在性与唯一性**：列满秩保证 Gram-Schmidt 每一步都能除非零长度，因此 QR 存在。若要求 R 对角元为正，则 Q 每列的符号被确定，分解唯一；否则可以同时翻转 qᵢ 与 R 的第 i 行，得到另一组合法分解——这就是 NumPy 的 QR 结果可能与手算差符号的原因。

</details>

### 改进 Gram-Schmidt 与 Householder

经典 Gram-Schmidt（CGS）有一个隐蔽的数值缺陷：第 k 步的投影系数是用**原始** gₖ 与已算出的 qᵢ 计算的。一旦前面的正交化已有舍入误差，后面向量的正交性会逐步丢失。**改进 Gram-Schmidt（MGS）**改变计算顺序：每算出一个 qᵢ，立刻从所有尚未处理的向量中减去它们在 qᵢ 上的投影：

```text
for i = 1..n:
    r_ii = ||v_i||;  q_i = v_i / r_ii
    for j = i+1..n:
        r_ij = q_i · v_j
        v_j = v_j - r_ij * q_i
```

精确算术下 CGS 与 MGS 得到相同的 Q、R；浮点下 MGS 通常保持更好的正交性，必要时还会做一次“再正交化”。Hilbert 矩阵实验很直观：8×8 Hilbert 矩阵条件数约 1.5 × 10¹⁰，CGS 得到的 Q 的正交误差可达 1.0 量级（完全失效），MGS 约为 2.4 × 10⁻⁷。

工业级实现（LAPACK、NumPy）通常不直接用 Gram-Schmidt，而是用 **Householder 反射**。给定非零向量 x，选取单位向量 v，令

$$
H=I-2\mathbf{v}\mathbf{v}^T
$$

则 H 是对称正交矩阵（Hᵀ = H、H² = I），可以把 x 反射到与 e₁ 共线的方向，从而一次消去一列对角线以下的全部元素。对 A 依次左乘 n 个 Householder 矩阵得到 R，Q 是这些反射矩阵的乘积。Householder QR 的运算量约为 2mn² − (2/3)n³（m ≥ n），数值稳定，一次处理整列，适合分块与并行；Givens 旋转一次只消一个元素，适合稀疏矩阵与并行流水。

QR 还是求解最小二乘的稳定途径。若 A = QR，则正规方程化为 RᵀR x = RᵀQᵀb；当 R 可逆时两边消去 Rᵀ，得到

$$
R\mathbf{x}=Q^T\mathbf{b}
$$

只需一次回代，**不必形成 AᵀA**，从而避免条件数平方。注意 A 列不满秩时 R 奇异，需要改用列主元 QR、SVD 或 `lstsq`。

<details>
<summary>数学推导（可选看）：CGS 与 MGS 的误差来源、Householder 矩阵构造、QR 解最小二乘的推导</summary>

**CGS 与 MGS 的差异**：CGS 在第 k 步用原始 $\mathbf{g}_k$ 计算所有投影系数 $\mathbf{g}_k\cdot\mathbf{q}_i$，再一次性相减；如果 $\mathbf{q}_i$ 已有误差 $\delta$，那么 $\mathbf{g}_k\cdot\mathbf{q}_i$ 的误差会在全部 $k-1$ 个方向上累积。MGS 用已经更新过的 $\mathbf{v}_j$ 计算投影，每一步只引入当前方向的误差，因此正交性损失更小。两者在精确算术下等价：MGS 只是把同一个投影依次减掉，顺序不同。MGS 的经典误差界为 $O(\varepsilon\kappa(A))$ 量级，CGS 可坏到 $O(\varepsilon\kappa(A)^2)$；若做一次再正交化（把已得到的 Q 再正交化一遍），可以恢复到机器精度量级。具体数值依赖矩阵、维度与 BLAS 实现，Hilbert 矩阵只是一个放大镜。

**Householder 构造**：希望把 $\mathbf{x}$ 反射到 $\alpha\mathbf{e}_1$。取 $\mathbf{v}=(\mathbf{x}-\alpha\mathbf{e}_1)/\|\mathbf{x}-\alpha\mathbf{e}_1\|$，其中 $\alpha=-\operatorname{sign}(x_1)\|\mathbf{x}\|_2$（选符号避免相减抵消），则 $H\mathbf{x}=\alpha\mathbf{e}_1$。对 A 的第一列构造 $H_1$，左乘后第一列除第一个元素外全为零；再对右下子矩阵递归构造 $H_2$，最终 $H_n\cdots H_1A=R$。因为每个 H 对称正交，$Q=H_1\cdots H_n$ 也是正交矩阵，且 $A=QR$。

**QR 解最小二乘**：$A^TA=R^TQ^TQR=R^TR$，$A^T\mathbf{b}=R^TQ^T\mathbf{b}$。正规方程 $R^TR\mathbf{x}=R^TQ^T\mathbf{b}$；R 可逆时左乘 $R^{-T}$ 得 $R\mathbf{x}=Q^T\mathbf{b}$。整个过程中没有形成 $A^TA$，误差只受 $\kappa(A)$ 而非 $\kappa(A)^2$ 影响。

**列主元 QR**：在分解的每一步按剩余列范数选主元并交换列，使 R 的对角元大致按降序排列；这样大的对角元在前，接近秩亏时能从小对角元或奇异值看出来。它不改善条件数，但便于数值秩判定与稳定求解秩亏问题。

</details>

## 正交投影矩阵

现在把投影写成矩阵。设 A 是 m×n 列满秩矩阵，C(A) 是 m 维空间中的 n 维子空间。对任意 b，它在 C(A) 上的正交投影 b̂ 具有形式 A x̂，且残差 b − A x̂ 与 C(A) 正交。把“残差与每一列正交”写成 Aᵀ(b − A x̂) = 0，就得到 AᵀA x̂ = Aᵀb；列满秩时 AᵀA 可逆，解出 x̂ 后得到

$$
P=A(A^TA)^{-1}A^T,\qquad \hat{\mathbf{b}}=P\mathbf{b}
$$

这就是**正交投影矩阵**。它满足一组非常漂亮的恒等式，平时写代码可以直接自检：

- **幂等**：`P @ P == P`（投影两次等于投影一次）；
- **对称**：`P.T == P`；
- **值域**：`range(P) = C(A)`；对列空间里的向量，P 不改变它；
- **零空间**：`N(P) = C(A)⊥ = N(Aᵀ)`；对左零空间里的向量，P 把它归零；
- **补投影**：`I − P` 是到 C(A)⊥ 的投影，`P + (I − P) = I`，`P @ (I − P) = 0`；任意 b 有唯一正交分解 b = Pb + (I − P)b。

若已有标准正交基 Q，则 `P = Q @ Q.T`，连逆矩阵都不用求。更一般地，秩为 r 的投影矩阵可以写成 r 个秩 1 投影之和；第 5 章的谱分解 `A = Σ λᵢ qᵢqᵢᵀ` 就是“特征空间上的投影按特征值加权”。

**二维算例**：若 C(A) 是直线 y = x，取 A = (1, 1)ᵀ，则 `P = 1/2 * [[1, 1], [1, 1]]`。对 b = (3, 1)，投影为 (2, 2)，残差 (1, −1) 与 (1, 1) 正交。**三维算例**：取 A 的两列为 (1, 0, 1)ᵀ 与 (0, 1, 1)ᵀ，它们张成平面 z = x + y，投影矩阵是 `1/3 * [[2, -1, 1], [-1, 2, 1], [1, 1, 2]]`；对 b = (1, 0, 0)，投影为 (2, −1, 1)/3，残差 (1, 1, −1)/3 与两列都正交。注意 P 不是缩放矩阵，它的特征值只有 0 与 1：在平面上是恒等，在法线方向是零。

> [!IMPORTANT]
> 投影矩阵的判别：对称矩阵 P 是正交投影矩阵，当且仅当 `P @ P == P`。若 `P @ P == P` 但不平方对称，那只是斜投影（oblique projection），残差不与投影方向正交；最小二乘必须使用对称的 `P = A(AᵀA)⁻¹Aᵀ` 或 `P = QQᵀ`。工程上直接 `np.allclose(P @ P, P)` 与 `np.allclose(P.T, P)` 自检。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[1.0, 0.0],
              [0.0, 1.0],
              [1.0, 1.0]])
# 不要显式 inv(A.T @ A)：用 solve 解 (A^T A) X = A^T
P = A @ np.linalg.solve(A.T @ A, A.T)
b = np.array([1.0, 0.0, 0.0])
res = b - P @ b
print("P =\n", P)
print("P b =", P @ b, " residual =", res)
print("max |P^2 - P| =", f"{np.abs(P @ P - P).max():.2e}",
      " max |P^T - P| =", f"{np.abs(P.T - P).max():.2e}")
print("A^T residual =", np.round(A.T @ res, 10))
```

输出：

```text
P =
 [[ 0.6667 -0.3333  0.3333]
 [-0.3333  0.6667  0.3333]
 [ 0.3333  0.3333  0.6667]]
P b = [ 0.6667 -0.3333  0.3333]  residual = [0.3333 0.3333 -0.3333]
max |P^2 - P| = 1.11e-16  max |P^T - P| = 5.55e-17
A^T residual = [0. 0.]
```

残差 (1, 1, −1)/3 正是平面 z = x + y 的法向量乘以 1/3，因此与平面正交；`A.T @ res` 在机器精度内为零。

<details>
<summary>数学推导（可选看）：投影矩阵的推导、幂等与对称性证明、二维与三维算例</summary>

**推导**：设 $\hat{\mathbf{b}}=A\hat{\mathbf{x}}$ 是 $\mathbf{b}$ 在 $C(A)$ 上的正交投影，则 $\mathbf{b}-A\hat{\mathbf{x}}\in C(A)^\perp=N(A^T)$，故

$$
A^T(\mathbf{b}-A\hat{\mathbf{x}})=\mathbf{0}\iff A^TA\hat{\mathbf{x}}=A^T\mathbf{b}
$$

A 列满秩时 $A^TA$ 正定可逆（见下一节引理），所以 $\hat{\mathbf{x}}=(A^TA)^{-1}A^T\mathbf{b}$，$\hat{\mathbf{b}}=A(A^TA)^{-1}A^T\mathbf{b}=P\mathbf{b}$。

**幂等**：$P^2=A(A^TA)^{-1}(A^TA)(A^TA)^{-1}A^T=A(A^TA)^{-1}A^T=P$。

**对称**：$P^T=A\left((A^TA)^{-1}\right)^TA^T=A(A^TA)^{-1}A^T=P$，因为 $A^TA$ 对称，其逆也对称。

**值域与零空间**：$P\mathbf{b}=A\hat{\mathbf{x}}\in C(A)$；若 $\mathbf{b}=A\mathbf{x}\in C(A)$，则 $P\mathbf{b}=A(A^TA)^{-1}A^TA\mathbf{x}=A\mathbf{x}=\mathbf{b}$，所以 $C(A)\subseteq\operatorname{range}(P)$，合起来 $\operatorname{range}(P)=C(A)$。另一方面，若 $P\mathbf{b}=\mathbf{0}$，左乘 $A^T$ 得 $A^T\mathbf{b}=A^TP\mathbf{b}=\mathbf{0}$；反之若 $A^T\mathbf{b}=\mathbf{0}$，则 $P\mathbf{b}=A(A^TA)^{-1}A^T\mathbf{b}=\mathbf{0}$。故 $N(P)=N(A^T)=C(A)^\perp$。

**2×2 算例**：$A=\mathbf{a}=(1,1)^T$，则 $P=\frac{1}{\mathbf{a}^T\mathbf{a}}\mathbf{a}\mathbf{a}^T=\frac12\begin{bmatrix}1&1\\1&1\end{bmatrix}$。对 $\mathbf{b}=(3,1)^T$，$P\mathbf{b}=(2,2)^T$，残差 $(1,-1)^T$ 与 $(1,1)$ 正交；$P^2=P$、$P^T=P$。

**3×3 算例**：取 $\mathbf{a}_1=(1,0,1)^T$、$\mathbf{a}_2=(0,1,1)^T$。则 $A^TA=\begin{bmatrix}2&1\\1&2\end{bmatrix}$、$(A^TA)^{-1}=\frac13\begin{bmatrix}2&-1\\-1&2\end{bmatrix}$，于是

$$
P=A(A^TA)^{-1}A^T=\frac13\begin{bmatrix}2&-1&1\\-1&2&1\\1&1&2\end{bmatrix}
$$

对 $\mathbf{b}=(1,0,0)^T$，$P\mathbf{b}=\frac13(2,-1,1)^T$，残差 $\frac13(1,1,-1)^T$ 与 $\mathbf{a}_1$、$\mathbf{a}_2$ 都正交。P 的特征值为 1,1,0：两个在平面内、一个在法线方向。

**秩 1 投影与补投影**：$\mathbf{q}\mathbf{q}^T$ 是到单位向量 $\mathbf{q}$ 张成直线的投影；若 $Q=[\mathbf{q}_1\ \cdots\ \mathbf{q}_r]$ 列标准正交，则 $QQ^T=\sum_i\mathbf{q}_i\mathbf{q}_i^T$。$I-P$ 满足 $(I-P)^2=I-2P+P^2=I-P$ 且对称，其值域为 $C(A)^\perp$。$\mathbf{b}=P\mathbf{b}+(I-P)\mathbf{b}$ 且两项正交，就是正交分解。

**斜投影反例**：取 $P=\begin{bmatrix}1&1\\0&0\end{bmatrix}$，则 $P^2=P$ 但 $P^T\ne P$；它把向量沿水平方向投到 x 轴，残差未必与 x 轴正交。

</details>

## 最小二乘：几何与代数

设 A 是 m×n 矩阵、b 是 m 维向量，通常 m ≥ n，方程 A x = b 超定且无解。**最小二乘问题**是

$$
\min_{\mathbf{x}\in\mathbb{R}^n}\|\mathbf{b}-A\mathbf{x}\|_2^2
$$

**几何视角**：A x 取遍列空间 C(A)，所以问题等价于在 C(A) 中找离 b 最近的点。由第 3 章的正交分解，b 唯一分解为 b = b̂ + r，其中 b̂ ∈ C(A)、r ∈ C(A)⊥ = N(Aᵀ)。对任意 x，由勾股定理，‖b − Ax‖² ≥ ‖r‖²，等号当且仅当 A x = b̂。因此最小二乘解恰好使残差与列空间正交：Aᵀ(b − A x) = 0，即正规方程

$$
A^TA\mathbf{x}=A^T\mathbf{b}
$$

**代数视角**：把目标函数展开成二次函数、对 x 求梯度并令其为零，同样得到 AᵀA x = Aᵀb；目标函数的 Hessian 是 2AᵀA，半正定，所以驻点就是全局极小。列满秩时 AᵀA 正定可逆，唯一解是 `x = (AᵀA)⁻¹ Aᵀ b`；列不满秩时 AᵀA 奇异，正规方程有无穷多解，通常取范数最小者（第 7 章的伪逆解 `A⁺b`，落在行空间里）。m < n 的欠定系统解不唯一，同样取最小范数；若 A 行满秩，方程相容、残差为零；若行也不满秩，先看方程是否相容，再取最小范数最小二乘解。

**残差性质**：由正规方程 Aᵀr = 0，残差 r = b − A x̂ 与 A 的每一列正交。残差可以很大，但它已经是“列空间解释不了的部分”；不要因为残差大就断定求解失败，也不要因为残差与列空间正交就以为残差很小——这是两件事。若 m = n 且 A 可逆，最小二乘退化为精确解、残差为零；m > n 是超定，通常残差非零；m < n 是欠定，若 A 行满秩则残差为零、解不唯一；若行不满秩，残差可能非零。

<details>
<summary>数学推导（可选看）：几何证明、代数求导、Hessian 半正定、N(AᵀA)=N(A) 与三种方程形态</summary>

**几何证明**：设 $\hat{\mathbf{b}}$ 是 $\mathbf{b}$ 在 $C(A)$ 上的正交投影，$\mathbf{r}=\mathbf{b}-\hat{\mathbf{b}}\in C(A)^\perp$。对任意 $\mathbf{x}$，$\hat{\mathbf{b}}-A\mathbf{x}\in C(A)$ 与 $\mathbf{r}$ 正交，故

$$
\|\mathbf{b}-A\mathbf{x}\|_2^2=\|\mathbf{r}+(\hat{\mathbf{b}}-A\mathbf{x})\|_2^2
=\|\mathbf{r}\|_2^2+\|\hat{\mathbf{b}}-A\mathbf{x}\|_2^2\ge\|\mathbf{r}\|_2^2
$$

等号当且仅当 $A\mathbf{x}=\hat{\mathbf{b}}$。而 $\hat{\mathbf{b}}=A\hat{\mathbf{x}}$ 满足 $\mathbf{b}-A\hat{\mathbf{x}}\perp C(A)$，即 $A^T(\mathbf{b}-A\hat{\mathbf{x}})=0$，即正规方程。

**代数推导**：令 $f(\mathbf{x})=\|A\mathbf{x}-\mathbf{b}\|_2^2=\mathbf{x}^TA^TA\mathbf{x}-2\mathbf{b}^TA\mathbf{x}+\mathbf{b}^T\mathbf{b}$。利用 $\nabla_{\mathbf{x}}(\mathbf{x}^TM\mathbf{x})=(M+M^T)\mathbf{x}$，得

$$
\nabla f(\mathbf{x})=2A^TA\mathbf{x}-2A^T\mathbf{b}
$$

令梯度为零得 $A^TA\mathbf{x}=A^T\mathbf{b}$。Hessian 为 $2A^TA$，对任意 $\mathbf{z}$ 有 $\mathbf{z}^TA^TA\mathbf{z}=\|A\mathbf{z}\|_2^2\ge0$，所以半正定；驻点即全局极小（不一定唯一）。

**关键引理**：$N(A^TA)=N(A)$。若 $A\mathbf{x}=\mathbf{0}$，显然 $A^TA\mathbf{x}=\mathbf{0}$；反之若 $A^TA\mathbf{x}=\mathbf{0}$，则

$$
0=\mathbf{x}^TA^TA\mathbf{x}=\|A\mathbf{x}\|_2^2\implies A\mathbf{x}=\mathbf{0}
$$

因此 $A$ 列满秩 $\iff N(A)=\{\mathbf{0}\}\iff N(A^TA)=\{\mathbf{0}\}\iff A^TA$ 可逆。又 $A^TA$ 对称且半正定，列满秩时它正定。

**三种形态**：$m=n$ 且 A 可逆时为恰定，解唯一、残差为零；$m>n$ 且 A 列满秩时为超定，残差一般非零，解唯一；$m<n$ 或 A 列不满秩时为欠定/秩亏，解不唯一；若 A 行满秩（方程相容）则残差为零，否则残差可能非零；最小范数最小二乘解由 $A^+$ 给出。最小二乘只回答“在给定模型下的最佳拟合”，不回答“模型是否选对”。

</details>

## 直线拟合完整算例

给定四个数据点 (0, 1)、(1, 3)、(2, 4)、(3, 5)，拟合直线 y = a + b x。设计矩阵第一列是全 1（截距），第二列是 x：

```text
A = [[1, 0],      b = [1, 3, 4, 5]
     [1, 1],
     [1, 2],
     [1, 3]]
```

算出 `AᵀA = [[4, 6], [6, 14]]`、`Aᵀb = [13, 26]`，正规方程是 4a + 6b = 13、6a + 14b = 26。消元得 b = 1.3，代回得 a = 1.3，所以拟合直线是 **ŷ = 1.3 + 1.3x**。

| x | 实际 y | 预测 ŷ | 残差 y − ŷ |
| :--- | :--- | :--- | :--- |
| 0 | 1 | 1.3 | −0.3 |
| 1 | 3 | 2.6 | 0.4 |
| 2 | 4 | 3.9 | 0.1 |
| 3 | 5 | 5.2 | −0.2 |

残差平方和 SSE = 0.09 + 0.16 + 0.01 + 0.04 = 0.30；均值 ȳ = 3.25，总平方和 SST = 5.0625 + 0.0625 + 0.5625 + 3.0625 = 8.75。决定系数

$$
R^2=1-\frac{\mathrm{SSE}}{\mathrm{SST}}=1-\frac{0.30}{8.75}\approx0.9657
$$

说明这条直线解释了约 96.6% 的 y 变异。残差与设计矩阵列正交：`A.T @ r = [0, 0]`；预测 x = 4 时 ŷ = 6.5。设计矩阵的条件数约 3.76，性态良好。注意：R² 高只说明“在这四个点上线性拟合得不错”，不代表可以放心外推到 x = 100，也不代表 x 与 y 有因果关系。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

x = np.array([0.0, 1.0, 2.0, 3.0])
y = np.array([1.0, 3.0, 4.0, 5.0])
A = np.column_stack([np.ones_like(x), x])
print("A =\n", A)
print("A^T A =\n", A.T @ A)
print("A^T b =", A.T @ y)

coef = np.linalg.solve(A.T @ A, A.T @ y)     # 仅作对照：条件数小时才这么写
Q, R = np.linalg.qr(A)
coef_qr = np.linalg.solve(R, Q.T @ y)        # 推荐路径：QR，不形成 A^T A
print("normal equation coef =", coef, " QR coef =", coef_qr)
print("cond(A) =", f"{np.linalg.cond(A):.4f}")

y_hat = A @ coef
res = y - y_hat
print("y_hat =", y_hat, " residual =", res)
print("SSE =", f"{res @ res:.4f}", " ||A^T r|| =", f"{np.linalg.norm(A.T @ res):.2e}")
print("R^2 =", f"{1 - (res @ res) / np.sum((y - y.mean()) ** 2):.4f}")
print("predict x=4:", f"{coef[0] + coef[1] * 4:.2f}")
```

输出：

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
normal equation coef = [1.3 1.3]  QR coef = [1.3 1.3]
cond(A) = 3.7589
y_hat = [1.3 2.6 3.9 5.2]  residual = [-0.3  0.4  0.1 -0.2]
SSE = 0.3000  ||A^T r|| = 1.49e-15
R^2 = 0.9657
predict x=4: 6.50
```

QR 与正规方程给出相同系数，`||Aᵀr||` 在 10⁻¹⁵ 量级，说明残差与列空间正交。这个例子条件数很小，两种方法看起来没差别；一旦换成高阶多项式或强相关特征，差距就会显现——下一节的条件数实验会给出数量级对比。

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

**一般化**：若拟合 d 次多项式 y = a₀ + a₁x + ⋯ + a_d x^d，设计矩阵的列是 1, x, x², …, x^d（Vandermonde 矩阵），仍解同一组正规方程。自变量范围越宽、次数越高，Vandermonde 矩阵越病态；通常应先对 x 中心化与缩放（例如 x ↦ (x − x̄)/s），或改用正交多项式（Legendre、Chebyshev）基。多元线性回归同理，只是设计矩阵的列变成多个特征及其交互项；记住“先标准化再拟合”，并检查条件数。

<details>
<summary>数学推导（可选看）：手算正规方程、SSE/SST/R² 的来历、残差正交验证与多项式拟合的 Vandermonde 病态</summary>

**手算正规方程**：设计矩阵与响应为

$$
A=\begin{bmatrix}1&0\\1&1\\1&2\\1&3\end{bmatrix},\qquad
\mathbf{b}=\begin{bmatrix}1\\3\\4\\5\end{bmatrix}
$$

于是

$$
A^TA=\begin{bmatrix}1^2+1^2+1^2+1^2&0+1+2+3\\0+1+2+3&0^2+1^2+2^2+3^2\end{bmatrix}
=\begin{bmatrix}4&6\\6&14\end{bmatrix},\qquad
A^T\mathbf{b}=\begin{bmatrix}1+3+4+5\\0+3+8+15\end{bmatrix}=\begin{bmatrix}13\\26\end{bmatrix}
$$

解 $\begin{cases}4a+6b=13\\6a+14b=26\end{cases}$：第一式乘 3、第二式乘 2 后相减，得 $-10b=-13$，即 $b=1.3$；代回得 $a=1.3$。

**残差与正交性**：预测值 $\hat{\mathbf{y}}=(1.3,2.6,3.9,5.2)^T$，残差 $\mathbf{r}=(-0.3,0.4,0.1,-0.2)^T$。直接验证

$$
A^T\mathbf{r}=\begin{bmatrix}-0.3+0.4+0.1-0.2\\0(-0.3)+1(0.4)+2(0.1)+3(-0.2)\end{bmatrix}=\begin{bmatrix}0\\0\end{bmatrix}
$$

与正规方程一致。

**SSE、SST 与 R²**：$\mathrm{SSE}=\sum_i r_i^2=0.30$。总平方和 $\mathrm{SST}=\sum_i(y_i-\bar y)^2$，$\bar y=3.25$，得 $8.75$。$R^2=1-\mathrm{SSE}/\mathrm{SST}$ 表示“模型解释的变异比例”；在含截距的普通最小二乘中，$R^2$ 也等于预测值与实际值的相关系数平方。无截距模型、非线性模型或非最小二乘拟合时，这个解释要谨慎。

**条件数**：$\kappa(A)=\sigma_{\max}/\sigma_{\min}\approx3.76$；$A^TA$ 的条件数是其平方，约 $14.1$。

**Vandermonde 病态**：$d$ 次多项式拟合的设计矩阵第 (i, j) 元为 $x_i^{j-1}$。当 x 的量级很大或次幂很高时，各列高度相关，条件数迅速增大；中心化（减去均值）与缩放（除以标准差或范围）能显著改善。正交多项式基让列近似正交，条件数更好；但无论如何，高阶多项式都容易过拟合与振荡，应配合验证集与正则化。

</details>

## 数值稳定性、条件数与 Householder

**条件数**衡量线性系统对扰动的敏感度。对方阵 A，定义

$$
\kappa(A)=\|A\|_2\|A^{-1}\|_2=\frac{\sigma_{\max}(A)}{\sigma_{\min}(A)}
$$

对最小二乘问题，κ(A) 还反映列空间的“倾斜程度”：条件数越大，解对 A 与 b 的微小扰动越敏感。双精度有约 16 位十进制有效数字；粗略地说，条件数为 10ᵏ 时，求解可能损失约 k 位有效数字。注意损失的是精度，不是“算不出来”；但如果 κ(A) 接近 10¹⁶，结果基本不可信。

**正规方程的平方效应**：若 A 列满秩，则

$$
\kappa(A^TA)=\frac{\sigma_{\max}^2(A)}{\sigma_{\min}^2(A)}=\kappa(A)^2
$$

因为 AᵀA 的特征值是 A 的奇异值的平方（第 7 章）。直线拟合中 κ(A) ≈ 3.76，AᵀA 的条件数约 14.1，问题还不严重；但若 κ(A) = 10⁴，则 κ(AᵀA) = 10⁸，正规方程会损失约 8 位精度，只剩 8 位左右。这就是“**用 QR 或 SVD 解最小二乘，不要显式形成 AᵀA**”的根本原因——不是因为公式错，而是因为数值上把问题平方了。

Hilbert 矩阵实验最直观：6×6 Hilbert 矩阵条件数约 1.5 × 10⁷，用它构造相容系统 H x = b（真解为全 1 向量），正规方程的解误差约 1.3 × 10⁻²，而 `lstsq`（底层为 QR/SVD）的误差约 1.1 × 10⁻¹⁰。同一个问题，两种方法相差八个数量级。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# Hilbert 矩阵：出了名的病态，适合暴露正规方程的平方效应
H = 1.0 / (np.arange(6)[:, None] + np.arange(6)[None, :] + 1)
x_true = np.ones(6)
b_h = H @ x_true

x_normal = np.linalg.solve(H.T @ H, H.T @ b_h)       # 显式形成 A^T A
x_lstsq = np.linalg.lstsq(H, b_h, rcond=None)[0]      # SVD 路径

print("cond(H) =", f"{np.linalg.cond(H):.2e}")
print("normal equations error =", f"{np.linalg.norm(x_normal - x_true):.2e}")
print("lstsq error =", f"{np.linalg.norm(x_lstsq - x_true):.2e}")
print("normal residual =", f"{np.linalg.norm(H @ x_normal - b_h):.2e}")
print("lstsq residual =", f"{np.linalg.norm(H @ x_lstsq - b_h):.2e}")
```

输出：

```text
cond(H) = 1.50e+07
normal equations error = 1.32e-02
lstsq error = 1.11e-10
normal residual = 1.43e-09
lstsq residual = 1.32e-15
```

注意正规方程的残差也不小（约 1.4 × 10⁻⁹），而且误差主要来自“解本身”而非残差。**如何稳定求解**：

1. **优先用 QR**：A = QR，解 R x = Qᵀb；Householder QR 只做正交变换，不放大误差。`np.linalg.qr` 默认就是 Householder，LAPACK 的 `geqrf` 同理。
2. **使用 SVD/伪逆**：`np.linalg.lstsq` 在 A 秩亏或近似秩亏时按阈值截断，返回最小范数解；适合特征共线、设计矩阵不满秩的情况。
3. **列主元 QR**：A 列近似相关时按列范数选主元，把大的 R 对角元排前面，便于识别数值秩。
4. **先缩放再求解**：对特征做中心化、标准化，可显著降低条件数；多项式拟合用正交多项式基。
5. **检查数值秩**：不要只看 R 的对角元是否“精确为零”；看 `|r_ii|` 与最大对角元的比值，或直接检查奇异值；`lstsq` 的 `rcond` 控制截断阈值。

Householder 的公式前面已经给出，几何上它把向量关于与 v 正交的超平面做反射；选择 v 使反射后的列落在坐标轴上，就一次消去对角线以下的所有元素。与 Givens 旋转相比，Householder 一次处理一整列，适合稠密矩阵；Givens 一次消一个元素，适合稀疏矩阵与并行。两者的共同点是：**只做正交变换，不会像高斯消元那样放大误差，也不需要选主元来保证稳定性**（列主元只用于处理秩亏与数值秩）。

<details>
<summary>数学推导（可选看）：条件数的定义、κ(AᵀA)=κ(A)² 的证明、Hilbert 实验与数值秩</summary>

**条件数**：对可逆方阵 A，$\kappa(A)=\|A\|_2\|A^{-1}\|_2$。因为 $\|A\|_2=\sigma_{\max}$、$\|A^{-1}\|_2=1/\sigma_{\min}$，所以 $\kappa(A)=\sigma_{\max}/\sigma_{\min}$。它等于“最坏情况下相对误差放大倍数”的上界：解方程 $A\mathbf{x}=\mathbf{b}$ 时，$\mathbf{b}$ 的相对扰动最多被放大 $\kappa(A)$ 倍；$\mathbf{x}$ 本身的相对误差界也含 $\kappa(A)$（乘以残差的相对大小）。对长方形矩阵，用最大与最小非零奇异值之比；最小奇异值为零（秩亏）时条件数为无穷。

**平方效应**：设 A 列满秩，奇异值为 $\sigma_1\ge\cdots\ge\sigma_n>0$。$A^TA$ 对称，特征值为 $\sigma_i^2$，故

$$
\kappa(A^TA)=\frac{\lambda_{\max}(A^TA)}{\lambda_{\min}(A^TA)}
=\frac{\sigma_1^2}{\sigma_n^2}=\left(\frac{\sigma_1}{\sigma_n}\right)^2=\kappa(A)^2
$$

**Hilbert 矩阵**：$H_{ij}=1/(i+j-1)$，i, j = 1, …, n。它是对称正定矩阵，特征值随 n 指数衰减，条件数随 n 指数增长；n = 6 时约 1.5 × 10⁷，n = 8 时约 1.5 × 10¹⁰。正规方程把条件数平方到约 10¹⁴–10²⁰，超出双精度可分辨范围；`lstsq` 的 SVD 路径只承受 κ(H) 本身，所以误差小得多。具体误差值与 NumPy/BLAS 版本、机器精度有关，但数量级关系稳定。

**数值秩**：数学上的秩是非零奇异值个数；浮点下用阈值 τ 判断，常见 τ = max(m, n) · ε · σ₁（ε ≈ 2.2 × 10⁻¹⁶），也可由用户通过 `rcond` 指定。`np.linalg.matrix_rank` 默认使用类似阈值。`lstsq` 的 `rcond` 为相对阈值：小于 rcond × σ₁ 的奇异值被当作 0；`rcond=None` 使用机器精度相关的默认值。不同版本对默认值的处理可能有细微差异，生产代码应显式传 `rcond` 并把奇异值/秩记录到日志。

**几何解释**：条件数大意味着单位球被 A 映成“很扁的椭球”，某些方向几乎被压成零；求解是在反向放大这些方向，噪声也被放大。特征缩放减小各列量级差异，相当于把椭球变圆一些。

</details>

## NumPy 实现与残差验证

第一段代码实现 CGS 与 MGS，用本章 3×3 算例验证 QR 分解；再构造投影矩阵，检查幂等性、对称性与残差正交性；最后用 Hilbert 矩阵对比 CGS 与 MGS 的正交性损失。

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

输出：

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

输出与手算一致：Q 的三列正是 (1, 1, 0)/√2、(1, −1, 2)/√6、(−1, 1, 1)/√3，R 的对角元为 √2、√6/2、2/√3；`QᵀQ = I` 与 `QR = A` 在机器精度内成立。投影矩阵 P 对 b = (1, 0, 0) 给出 (2, 1, 1)/3，残差 (1, −1, −1)/3 与 A 的前两列正交。Hilbert 实验显示 CGS 的正交性误差高达 1.00（完全失效），MGS 为 2.39 × 10⁻⁷——所以手写 GS 只适合小规模教学，生产请用 Householder QR。

第二段代码在直线拟合之外，再对比正规方程与 `lstsq` 在 Hilbert 矩阵上的误差。直线拟合已在上一节完整运行，这里给出 Hilbert 对比的独立片段：

```python
import numpy as np

# 同一个病态问题：正规方程 vs lstsq
H = 1.0 / (np.arange(6)[:, None] + np.arange(6)[None, :] + 1)
x_true = np.ones(6)
b_h = H @ x_true
x_normal = np.linalg.solve(H.T @ H, H.T @ b_h)
x_lstsq = np.linalg.lstsq(H, b_h, rcond=None)[0]
print("cond(H) =", f"{np.linalg.cond(H):.2e}")
print("normal error =", f"{np.linalg.norm(x_normal - x_true):.2e}")
print("lstsq error =", f"{np.linalg.norm(x_lstsq - x_true):.2e}")

# 秩亏样例：重复列；lstsq 返回最小范数解，solve 报错
A_rank = np.array([[1.0, 1.0], [1.0, 1.0], [1.0, 1.0]])
b_rank = np.array([1.0, 2.0, 3.0])
sol, *_ = np.linalg.lstsq(A_rank, b_rank, rcond=None)
print("rank-deficient solution =", np.round(sol, 4), " residual =",
      f"{np.linalg.norm(A_rank @ sol - b_rank):.2e}")
```

输出：

```text
cond(H) = 1.50e+07
normal error = 1.32e-02
lstsq error = 1.11e-10
rank-deficient solution = [1. 1.]  residual = 1.41e+00
```

重复列样例中，A 的秩为 1，`lstsq` 给出最小范数解 (1, 1)，残差约 1.41；如果直接 `solve(A.T @ A, ...)` 会抛 `LinAlgError: Singular matrix`。这就是为什么业务代码默认 `lstsq`，并把 `rank` 与奇异值一并检查。

## 面试高频与速查

**Q：最小二乘的闭式解是什么？什么时候能用？**
A：列满秩时 x = (AᵀA)⁻¹Aᵀb；它是最小化 ‖b − Ax‖² 的唯一解。列不满秩时 AᵀA 奇异，闭式解不唯一，应取最小范数解（伪逆 `pinv`/`lstsq`）。闭式解适合小规模、条件数小的教学/推导；生产里更常用 QR 或 SVD。

**Q：为什么不要显式求 `inv(A.T @ A)`？**
A：三重原因：AᵀA 把条件数平方（κ(AᵀA) = κ(A)²），小奇异值被淹没；AᵀA 可能奇异或接近奇异；显式求逆比解线性方程更慢、误差更大。用 `np.linalg.lstsq`、`qr` 或 `solve`（必要时），不要 `inv`。

**Q：QR 怎么解最小二乘？**
A：A = QR，代入正规方程得 RᵀR x = RᵀQᵀb；R 可逆时消去 Rᵀ，解 R x = Qᵀb，只需回代。整个过程不形成 AᵀA，只做正交变换，所以误差只受 κ(A) 影响。列不满秩时 R 奇异，需要列主元 QR 或 SVD。

**Q：正交投影矩阵有哪些性质？**
A：P = A(AᵀA)⁻¹Aᵀ；满足 P² = P（幂等）、Pᵀ = P（对称）、值域 C(A)、零空间 N(Aᵀ) = C(A)⊥；I − P 是到正交补的投影；若 Q 是 C(A) 的标准正交基，则 P = QQᵀ。若只有 P² = P 而不对称，是斜投影，不能用于最小二乘。

**Q：超定、欠定、恰定分别怎么处理？**
A：超定（m > n）：通常无精确解，最小二乘找残差最小的解；列满秩时唯一。欠定（m < n）：解不唯一，通常取最小范数解（`lstsq`/`pinv`）；若 A 行满秩则残差为零，否则先看方程是否相容。恰定（m = n 且可逆）：精确解，最小二乘退化。先看形状与秩，再谈“解”。

**Q：R² 很高就说明模型好吗？**
A：不一定。R² 只衡量样本内拟合优度，可能被趋势/量纲掩盖，也可能因过拟合、遗漏变量、数据泄漏而虚高；外推、残差结构、交叉验证、业务指标更重要。时间序列还要防未来信息泄漏。报告 R² 时同时看残差图、条件数与样本外误差。

**Q：共线性怎么发现、怎么处理？**
A：看相关系数矩阵、条件数、奇异值谱、VIF；设计矩阵列近似相关时 AᵀA 病态，系数方差大且符号可能反常。处理：去掉重复/冗余列（如独热编码去掉一个基准类别）；合并特征；中心化/标准化；岭回归（L2）或 Lasso（L1）；PCA 降维。不要用“加一点噪声”掩盖问题。

**Q：条件数是什么？和精度什么关系？**
A：κ(A) = σmax/σmin，衡量相对扰动被放大的倍数。双精度约 16 位有效数字，粗略按“条件数 10ᵏ 损失约 k 位”估算；κ(A) = 10⁸ 时只剩约 8 位。条件数大不是“算错”，而是问题本身对扰动敏感；换求解器只能避免额外损失（如正规方程的平方），不能凭空提高精度。

**Q：为什么用 `lstsq` 还要看 `rcond` 和 `rank`？**
A：`lstsq` 用 SVD 按阈值截断小奇异值，阈值就是 `rcond`；阈值不同，数值秩和最小范数解都可能变。必须检查返回的奇异值、rank，明确业务上“多小算零”；对近似秩亏问题，最好显式指定 `rcond` 或做截断 SVD/正则化。

**Q：L2 正则化（Ridge）与最小二乘什么关系？**
A：Ridge 解 min ‖Ax − b‖² + λ‖x‖²，闭式解为 `(AᵀA + λI)⁻¹Aᵀb`（截距通常不惩罚）。λ > 0 让矩阵可逆、条件数改善、系数收缩，用偏差换方差；λ 通过交叉验证选。它不解决“模型设定错误”，也不自动做特征选择（Lasso 才会稀疏）。

**一句话记住**：

- 最小二乘 = 把 b 投影到列空间；残差与列空间正交，正规方程 AᵀA x = Aᵀb；不要形成 AᵀA 再求逆，用 `lstsq` 或 QR 解 `R x = Qᵀb`。
- 投影矩阵：幂等、对称，值域 C(A)、零空间 C(A)⊥；`P² = P` 但不对称的是斜投影。
- κ(A) 每多 10 倍，双精度大致损失 1 位；κ 接近 10¹⁶ 就别信解了。
- R² 高不等于模型好：看残差、交叉验证、外推范围与业务指标。
- 共线性：先看条件数/奇异值/VIF；去冗余列、标准化、Ridge；别用 `inv(AᵀA)` 硬扛。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 最小二乘解与 `lstsq` 相差很大，残差却不小 | 直接形成 AᵀA 导致条件数平方、精度损失 | 改用 QR 或 SVD：`Q, R = np.linalg.qr(A)` 后解 `R x = Q.T @ b`，或直接 `lstsq` |
| 拟合结果明显偏差，R² 却很高 | 模型设定错误、遗漏关键变量、外推超出数据范围，或 R² 被趋势掩盖 | 看残差图、做交叉验证；不要只看 R²；比较调整 R² 与模型复杂度 |
| 设计矩阵出现重复列或“虚拟变量陷阱” | 特征线性相关（如独热编码包含全部类别、截距与常数特征重复） | 删除一列或加正则；检查奇异值/秩；用 `lstsq` 查看 `rank` 返回值 |
| 用 `np.linalg.inv(A.T @ A)` 求最小二乘解 | AᵀA 可能奇异或病态，且显式求逆误差更大 | 用 `np.linalg.solve`、QR 或 `lstsq`；`pinv` 仅用于需要伪逆本身时 |
| 投影矩阵不满足 `P² = P` 或不对称 | 公式写错（漏掉 `(AᵀA)⁻¹` 或用了斜投影） | 检查 `P = A(AᵀA)⁻¹Aᵀ`；数值上验证 `P @ P ≈ P` 与 `P.T ≈ P` |
| Gram-Schmidt 得到的基不正交 | 用了经典 Gram-Schmidt 且矩阵病态 | 改用 MGS 或 Householder QR；必要时再正交化一次；检查 `Q.T @ Q` |
| 把“残差正交”误认为“残差很小” | 正交只说明残差在左零空间，不说明长度小 | 同时报告 SSE、残差范数与 R²；检查残差是否有系统模式 |
| 多项式拟合高阶项导致系数爆炸 | Vandermonde 矩阵病态，特征尺度差异大 | 中心化/标准化 x；使用正交多项式基；降低阶数或加正则化 |
| 用 `lstsq` 时没有设置 `rcond` 或忽略返回的 rank | 数值秩截断阈值随版本/数据变化，秩亏时结果依赖截断 | 显式传入 `rcond`，检查返回的奇异值与 rank；对秩亏问题说明最小范数解的选择 |
| 输入含 NaN/Inf，结果全是 NaN 或 `LinAlgError` | 数据管道缺值、除零、解析失败，问题被拖到最后才暴露 | 在拟合前断言 `np.isfinite(A).all()` 与 `np.isfinite(b).all()`；在数据入口做清洗与告警 |
| 训练集/测试集划分后又用全体数据做标准化或拟合 | 测试集均值/方差/系数泄漏进训练，离线指标虚高 | 只在训练集 `fit` 预处理器与模型，测试集只 `transform`；用 Pipeline 固化 |
| 用线性模型拟合明显非线性/含离群点的数据 | 模型误设；最小二乘对离群点敏感（平方损失放大） | 画残差图；变换特征/加多项式项；用 Huber、RANSAC 或稳健回归；检查数据采集 |
| 用拟合出的线性模型外推到训练范围之外 | 线性假设在区间外不成立，且高杠杆点会放大误差 | 对超出训练范围的输入做 clamp/告警；报告预测区间；用交叉验证评估外推 |

### 排错命令与定位步骤

```bash
# 1) 形状、有限性、奇异值、条件数：先判断问题是否病态
python - <<'PY'
import numpy as np
A = np.array([[1., 0.], [1., 1.], [1., 2.], [1., 3.]])
b = np.array([1., 3., 4., 5.])
print("shape:", A.shape, "finite:", np.isfinite(A).all(), np.isfinite(b).all())
s = np.linalg.svd(A, compute_uv=False)
print("singular values:", s, "cond:", s[0] / s[-1], "rank:", np.linalg.matrix_rank(A))
PY

# 2) 正规方程 vs lstsq：解差很多，就是条件数/共线性在报警
python - <<'PY'
import numpy as np
A = np.array([[1., 0.], [1., 1.], [1., 2.], [1., 3.]])
b = np.array([1., 3., 4., 5.])
x_normal = np.linalg.solve(A.T @ A, A.T @ b)
x_lstsq, *_ = np.linalg.lstsq(A, b, rcond=None)
print("normal:", x_normal, " lstsq:", x_lstsq)
print("coef diff:", np.linalg.norm(x_normal - x_lstsq))
PY

# 3) 残差是否真的与列空间正交；R² 与 SSE 是否一致
python - <<'PY'
import numpy as np
A = np.array([[1., 0.], [1., 1.], [1., 2.], [1., 3.]])
b = np.array([1., 3., 4., 5.])
x, *_ = np.linalg.lstsq(A, b, rcond=None)
r = b - A @ x
print("|A^T r|:", np.linalg.norm(A.T @ r), "SSE:", r @ r)
print("R2:", 1 - (r @ r) / np.sum((b - b.mean()) ** 2))
PY

# 4) 共线性：看相关系数与条件数；条件数远超 1e3 就要警惕
python - <<'PY'
import numpy as np
rng = np.random.default_rng(0)
x1 = rng.normal(size=100)
x2 = x1 + 1e-3 * rng.normal(size=100)     # 几乎等于 x1
X = np.column_stack([np.ones(100), x1, x2])
print("corr(x1, x2):", np.corrcoef(x1, x2)[0, 1])
print("cond(X):", np.linalg.cond(X))
print("singular values:", np.linalg.svd(X, compute_uv=False))
PY
```

定位顺序建议：**先验数据**（shape、NaN、量纲、离群点）→ **再看病态**（奇异值、条件数、共线性）→ **再看求解器**（QR/SVD/正规方程、`rcond`）→ **最后看模型**（残差图、交叉验证、外推）。不要把“模型错了”误判成“求解器不准”，也不要用更高精度去救一个病态设计矩阵。

### 工程实践建议

- **默认用 `lstsq` 或 QR**：除非条件数很小且你确实需要 AᵀA（例如协方差、信息矩阵），否则不要显式形成并求逆 AᵀA。
- **先标准化再拟合**：对特征做中心化与缩放，记录均值/标准差并随模型一起保存；预测时用同一套变换，避免训练/服务不一致。
- **检查共线性与离群点**：上线前看条件数、奇异值、相关系数/VIF、残差分布；必要时去列、合并特征、用 Ridge/RANSAC/Huber。
- **用交叉验证与样本外指标**：R² 只是起点；看 RMSE/MAE、分组/时序交叉验证、业务指标（转化、延迟、误差分位）。
- **防泄漏**：所有预处理只在训练集 fit；时序数据按时间切分；特征工程不要使用未来信息。
- **记录诊断**：把 shape、rank、奇异值范围、条件数、`rcond`、残差范数写进日志/模型卡；出现 NaN 或 rank 骤降时告警。
- **外推护栏**：对输入范围做校验；超出训练范围时给出告警或降级，不要无声外推。
- **小矩阵也不要手写 QR**：用 `np.linalg.qr`、`lstsq`；只有教学或特殊硬件约束才自己实现，并做正交性与残差测试。

## 实战小任务

**任务：传感器标定——一阶 vs 二阶模型，以及量纲归一化**（约 20–30 分钟）

**目标**：给一组 ADC 读数与真实温度，用最小二乘拟合标定曲线；比较线性与二次模型，验证“归一化能显著降低条件数”，并检查残差正交性与 R²。

**步骤**：

1. 新建 `calibrate.py`，写入下面的代码（只用 NumPy）。
2. 运行 `python calibrate.py`，记录三种配置的系数、条件数、SSE 与 R²。
3. 回答：为什么 `raw linear` 与 `norm linear` 的 SSE、R² 完全一样，但条件数差了一千多倍？二次模型的 SSE 降了多少？是否值得上二次？
4. 用二次模型预测 ADC = 3000 对应的温度，并与真实公式 20 + 0.02·3000 + 1.5e-6·3000² = 93.5 °C 比较。
5. 可选：把 `adc` 范围改成 0–200（只标定低温段），再用二次模型外推到 3000，观察误差并解释为什么标定范围外不能随便用。

```python
import numpy as np

rng = np.random.default_rng(7)
adc = np.linspace(0.0, 4095.0, 12)              # 12 个标定点
true_c = 20.0 + 0.02 * adc + 1.5e-6 * adc**2    # 真实温度：带轻微二次项
temp = true_c + rng.normal(0.0, 0.5, size=adc.size)   # 0.5 °C 测量噪声


def fit(x, y, deg):
    """最小二乘拟合：A 的列为 1, x, x^2, ..."""
    A = np.vander(x, deg + 1, increasing=True)
    coef, *_ = np.linalg.lstsq(A, y, rcond=None)
    y_hat = A @ coef
    resid = y - y_hat
    sse = float(resid @ resid)
    sst = float(np.sum((y - y.mean()) ** 2))
    return coef, y_hat, resid, sse, 1.0 - sse / sst, float(np.linalg.cond(A))


xn = adc / 4095.0                               # 归一化到 [0, 1]

for label, x, deg in (("raw linear", adc, 1),
                      ("norm linear", xn, 1),
                      ("norm quadratic", xn, 2)):
    coef, y_hat, resid, sse, r2, cond = fit(x, temp, deg)
    print(f"{label:14s} coef={np.round(coef, 4)}  cond={cond:.2f}  SSE={sse:.4f}  R2={r2:.6f}")

coef, y_hat, resid, sse, r2, cond = fit(xn, temp, 2)
A = np.vander(xn, 3, increasing=True)
print("orthogonality |A^T r| =", f"{np.linalg.norm(A.T @ resid):.2e}")
print("predict adc=3000 ->", f"{np.polyval(coef[::-1], 3000 / 4095):.3f} C")
print("residual max =", f"{np.abs(resid).max():.3f} C")
```

**预期输出**：

```text
raw linear     coef=[16.0279  0.0262]  cond=4547.30  SSE=63.6017  R2=0.995345
norm linear    coef=[ 16.0279 107.2773]  cond=4.05  SSE=63.6017  R2=0.995345
norm quadratic coef=[19.9969 81.082  26.1953]  cond=19.73  SSE=1.0485  R2=0.999923
orthogonality |A^T r| = 4.10e-13
predict adc=3000 -> 93.457 C
residual max = 0.772 C
```

**结果解读**：

- 线性模型在归一化前后 SSE 都是 63.60、R² 都是 0.9953，说明拟合结果等价；但原始 x 的条件数是 4547，归一化后只有 4.05。**条件数不是“准不准”的唯一指标**，但它决定了数值算法对扰动有多敏感；换成更高阶或更极端量纲，原始坐标会先崩。
- 二次模型把 SSE 从 63.60 降到 1.05，R² 从 0.9953 提到 0.9999；结合“真实曲线确实带二次项”这一背景，值得上二次。若只是噪声或外推场景，要谨慎：更高阶总是让训练 SSE 更低，但不一定泛化更好。
- 残差正交性 `||Aᵀr|| ≈ 4e-13` 说明最小二乘解正确；最大残差约 0.77 °C，与 0.5 °C 噪声同量级。
- 预测 ADC = 3000 得 93.457 °C，真实公式为 93.5 °C，误差约 0.04 °C——二次项确实补上了系统偏差。

**验收标准**：

- 三种配置的输出与上表在合理范围内一致（BLAS 差异可能导致末位不同）；
- 能解释 `raw linear` 与 `norm linear` 条件数差异，并说出“归一化不改变拟合直线，只改变数值条件”；
- 二次模型 SSE 明显低于线性（约 1.05 vs 63.60），R² 更高；
- `||Aᵀr|| < 1e-10`，说明残差与列空间正交；
- 预测 3000 的结果约 93.46 °C，与 93.5 °C 吻合。

**可选扩展**：

1. 用 `scipy.optimize.curve_fit` 拟合 `a + b*adc + c*adc**2`，对比 `lstsq` 结果与运行时间。
2. 给数据加一个离群点（如温度 +20 °C 的坏点），比较最小二乘与 Huber/RANSAC 的系数差异。
3. 用 `sklearn.linear_model.Ridge` 对归一化二次特征做正则化，画 λ 与系数的路径，解释偏差–方差权衡。
4. 把标定点数从 12 降到 4，观察条件数与 SSE 的变化，理解“数据点少 + 高次模型”为什么会过拟合。

## 本章小结

- 标准正交基下坐标是 `Q.T @ x`、投影是 `QQ.T @ x`；Gram-Schmidt 逐列减投影，CGS 与 MGS 精确等价、MGS 浮点更稳，工业级 QR 用 Householder。
- 列满秩矩阵有 QR 分解 A = QR；最小二乘化为 R x = Qᵀb，避免形成 AᵀA。
- 正交投影矩阵 P = A(AᵀA)⁻¹Aᵀ 满足 P² = P、Pᵀ = P，值域 C(A)、零空间 C(A)⊥；I − P 是残差投影。
- 最小二乘的几何是投影到列空间、代数是梯度为零，都给出 AᵀA x = Aᵀb；列满秩时唯一，否则取最小范数解。
- 直线拟合 ŷ = 1.3 + 1.3x，SSE = 0.30、R² = 0.9657；κ(AᵀA) = κ(A)²，直接形成正规方程会平方条件数。
- 遇到问题先查：形状/NaN/量纲 → 奇异值/条件数/共线性 → 求解器与 `rcond` → 残差图/交叉验证/外推；R² 高不等于模型可用。

## 动手练习与思考题

**练习 1**：对 `A = [[1, 1, 0], [1, 2, 1], [1, 3, 1]]`，用 Gram-Schmidt 正交化求 Q 与上三角 R，使 A = QR（取 R 对角元为正），并验证 `Q.T @ Q = I`、`Q @ R = A`。再说明为什么 NumPy 的 `qr` 结果可能与你的 Q、R 差一个符号。

<details>
<summary>参考答案与解题思路</summary>

三列记为 $\mathbf{a}_1=(1,1,1)^T$、$\mathbf{a}_2=(1,2,3)^T$、$\mathbf{a}_3=(0,1,1)^T$。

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

验证 $Q^TQ=I$：三列长度均为 1，两两点积为 0。验证 $QR=A$：第一列 $\sqrt3\mathbf{q}_1=(1,1,1)$；第二列 $2\sqrt3\mathbf{q}_1+\sqrt2\mathbf{q}_2=(2,2,2)+(-1,0,1)=(1,2,3)$；第三列 $\frac{2}{\sqrt3}\mathbf{q}_1+\frac{1}{\sqrt2}\mathbf{q}_2+\frac{1}{\sqrt6}\mathbf{q}_3=(0,1,1)$。

NumPy 的 `np.linalg.qr` 用 Householder 反射实现，每个反射会引入一个符号选择；它通常不保证 R 的对角元全为正，因此可能返回 `Q' = -Q`、`R' = -R` 或部分列变号。只要 `Q'ᵀQ' = I`、`Q'R' = A`，就是合法 QR 分解。

```python
import numpy as np
# 对照：QR 分解后再验证正交性与重构
A = np.array([[1., 1., 0.], [1., 2., 1.], [1., 3., 1.]])
Q, R = np.linalg.qr(A)
print("Q^T Q:\n", np.round(Q.T @ Q))
print("Q R - A:", f"{np.abs(Q @ R - A).max():.2e}")
print("diag(R):", np.round(np.diag(R), 4))   # 可能含负号
```

</details>

**练习 2**：设 A 的两列为 (1, 0, 1)ᵀ 与 (0, 1, 1)ᵀ。求 A 的正交投影矩阵 P，验证 P² = P、Pᵀ = P，并计算 b = (1, 0, 0)ᵀ 在 C(A) 上的投影与残差，验证残差与两列正交。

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

```python
import numpy as np
# 投影矩阵：P = A (A^T A)^{-1} A^T，用 solve 代替显式求逆
A = np.array([[1., 0.], [0., 1.], [1., 1.]])
P = A @ np.linalg.solve(A.T @ A, A.T)
b = np.array([1., 0., 0.])
print(np.round(P, 4))
print("P^2-P:", f"{np.abs(P @ P - P).max():.2e}", "P^T-P:", f"{np.abs(P.T - P).max():.2e}")
print("A^T r:", np.round(A.T @ (b - P @ b), 10))
```

</details>

**练习 3**：对数据 (0, 2)、(1, 3)、(2, 5)、(3, 6) 拟合直线 y = a + b x：写出设计矩阵与正规方程，求 a、b、预测值、残差、SSE 与 R²，并预测 x = 4 时的 y。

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

正规方程为 $4a+6b=16$、$6a+14b=31$。第一式乘 3 得 $12a+18b=48$，第二式乘 2 得 $12a+28b=62$，相减得 $10b=14$，即 $b=1.4$；代回 $4a+6\times1.4=4a+8.4=16$，得 $a=1.9$。所以 $\hat{y}=1.9+1.4x$。

预测值与残差：

| x | y | ŷ | r |
| :--- | :--- | :--- | :--- |
| 0 | 2 | 1.9 | 0.1 |
| 1 | 3 | 3.3 | −0.3 |
| 2 | 5 | 4.7 | 0.3 |
| 3 | 6 | 6.1 | −0.1 |

SSE = 0.01 + 0.09 + 0.09 + 0.01 = 0.20。ȳ = (2 + 3 + 5 + 6)/4 = 4，SST = 4 + 1 + 1 + 4 = 10，故

$$
R^2=1-\frac{0.20}{10}=0.98
$$

验证残差正交：$\sum r_i=0.1-0.3+0.3-0.1=0$，$\sum x_ir_i=0+(-0.3)+0.6+(-0.3)=0$，与 $A^T\mathbf{r}=\mathbf{0}$ 一致。预测 x = 4：$\hat y=1.9+1.4\times4=7.5$。

</details>

**练习 4（思考题）**：

1. 证明 N(AᵀA) = N(A)，并由此说明：A 列满秩时 AᵀA 正定。
2. 证明 κ(AᵀA) = κ(A)²（A 列满秩）。
3. 若双精度约有 16 位有效数字，且 κ(A) = 10⁴，用正规方程与用 QR 求解最小二乘，分别大致还能保留多少位有效数字？这对实际建模有什么启示？

<details>
<summary>参考答案与解题思路</summary>

**第 1 问**：若 $A\mathbf{x}=\mathbf{0}$，则 $A^TA\mathbf{x}=A^T\mathbf{0}=\mathbf{0}$，故 $N(A)\subseteq N(A^TA)$。反之若 $A^TA\mathbf{x}=\mathbf{0}$，两边左乘 $\mathbf{x}^T$ 得

$$
0=\mathbf{x}^TA^TA\mathbf{x}=(A\mathbf{x})^T(A\mathbf{x})=\|A\mathbf{x}\|_2^2
$$

故 $A\mathbf{x}=\mathbf{0}$，即 $N(A^TA)\subseteq N(A)$。于是 $N(A^TA)=N(A)$。若 A 列满秩，则 $N(A)=\{\mathbf{0}\}$，故 $N(A^TA)=\{\mathbf{0}\}$。又 AᵀA 对称且对任意 x 有 $\mathbf{x}^TA^TA\mathbf{x}=\|A\mathbf{x}\|^2\ge0$，所以 AᵀA 半正定；零空间平凡使它正定、可逆。

**第 2 问**：设 A 的奇异值为 $\sigma_1\ge\cdots\ge\sigma_n>0$，则 AᵀA 的特征值为 $\sigma_i^2$（第 7 章）。于是

$$
\kappa(A^TA)=\frac{\lambda_{\max}(A^TA)}{\lambda_{\min}(A^TA)}
=\frac{\sigma_1^2}{\sigma_n^2}
=\left(\frac{\sigma_1}{\sigma_n}\right)^2=\kappa(A)^2
$$

这里用到 $\|A\|_2=\sigma_1$、$\|A^{-1}\|_2=1/\sigma_n$。

**第 3 问**：$\kappa(A)=10^4$ 时，$\kappa(A^TA)=10^8$。粗略按“条件数每增大 10 倍损失约 1 位十进制精度”估算，正规方程损失约 8 位，双精度只剩约 8 位有效数字；QR 只涉及 $\kappa(A)=10^4$，损失约 4 位，可保留约 12 位。启示是：**不要显式形成 AᵀA 再求解**；应使用 QR、SVD 或 `lstsq`，并在建模前对特征做中心化、标准化与共线性检查，尽量把条件数控制在可接受范围内。若 κ(A) 本身接近 10⁸ 以上，应怀疑特征共线或量纲差异过大，而不是单纯换求解器。

</details>
