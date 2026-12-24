---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 7
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 07 · 奇异值分解 SVD 与低秩近似
summary: 学完能用 SVD 做图像压缩、低秩近似、伪逆与数值秩判断，并用 NumPy 跑通奇异值谱与降维；附面试速查、排错命令和一个可交付的压缩实战。
---

## 本章目标与前置知识

第 5 章的谱定理说明实对称矩阵可被标准正交特征向量对角化；第 6 章的 QR 把列满秩矩阵化为正交矩阵与上三角矩阵之积。但一般长方形矩阵既不一定可对角化，也可能没有实特征值。**奇异值分解（SVD）**是适用范围最广的“对角化”：任意 m×n 实矩阵都能写成

$$
A=U\Sigma V^T
$$

其中 U、V 是正交矩阵，Σ 是长方形意义下的对角矩阵。它把线性变换拆成“旋转 → 沿坐标轴拉伸 → 旋转”，并把四个基本子空间、最小二乘、伪逆、条件数、PCA 与推荐系统统一到同一个框架里。

本章先从几何直观与 AᵀA 的特征分解推导 SVD，说明四个子空间如何由 U、V 的列给出；再证明 Eckart–Young 定理，解释截断前 k 个奇异值为何给出最优秩 k 近似；然后用合成图像做压缩实验，最后讨论伪逆、最小范数解、条件数、数值秩与 PCA。数学推导都收在折叠块里，主流程保留结论、代码、图和排错清单。

前置知识：第 5 章的特征值、正交对角化、谱定理与正定矩阵；第 6 章的 QR、投影、最小二乘与条件数；第 3 章的四个子空间。若对“对称矩阵的特征向量正交”还有疑问，建议先回看第 5 章的谱定理。

读完本章你应当能够：

- 能写出 SVD 的完整、约化与截断形式，解释 U、Σ、V 的形状、列的含义与“旋转-拉伸-旋转”的几何图像。
- 能用 AᵀA 与 AAᵀ 的特征分解说明 SVD 的来源，并指出四个基本子空间分别由 U、V 的哪些列张成。
- 能用截断 SVD 构造最优秩 k 近似，计算谱误差、Frobenius 误差与能量比例，并解释 Eckart–Young 定理。
- 能估算低秩存储量，用 NumPy 完成图像压缩实验并根据能量/误差/存储选择 k。
- 能用伪逆求最小范数最小二乘解，解释伪逆与正规方程、Tikhonov 正则化的关系。
- 能用奇异值判断条件数与数值秩，避开 `eig(A.T @ A)`、缺失值填零、`full_matrices` 内存爆炸等坑。

## 程序员视角：这章用在哪

SVD 是数据工程的“瑞士军刀”。推荐系统把用户—物品评分矩阵分解成两个低秩因子矩阵，用潜在因子预测没看过的评分；图像与音频用截断 SVD 去噪、压缩、做背景建模；人脸识别里的“特征脸”、文本检索里的 LSA、embedding 降维，都是“保留前 k 个奇异方向”；模型部署里还有低秩适配与压缩（LoRA 一类思路），把大矩阵近似成两个小矩阵的乘积。不做算法工程师，你也可能在排序策略、数据分析、客户端图像处理或 LLM 应用里遇到它：看到一张图被压成几个向量、看到推荐结果来自“矩阵分解”、看到模型卡里写“rank / energy / truncated SVD”，至少要能判断它靠不靠谱。

技术栈上，`np.linalg.svd` 是入口；`full_matrices=False` 拿约化分解，`compute_uv=False` 只要奇异值；大矩阵或稀疏矩阵用 `scipy.sparse.linalg.svds`（ARPACK，只求前 k 个）或随机化 SVD（`sklearn.utils.extmath.randomized_svd`、`sklearn.decomposition.TruncatedSVD`）；深度学习里用 `torch.linalg.svd`（注意 GPU 上大矩阵的成本与数值稳定性）。推荐库如 `implicit`、`Surprise` 封装了矩阵分解，但数据缺失、冷启动、评估指标仍要你自己判断。面试常问：SVD 与特征分解的关系、Eckart–Young、为什么不用 `eig(AᵀA)`、伪逆与最小范数解、条件数与数值秩、PCA 与 SVD 的关系、图像压缩怎么选 k。

哪些可以先跳过：双对角化 + QR/Jacobi 的算法细节、Eckart–Young 的 von Neumann 迹不等式证明、随机化 SVD 的误差界、重奇异值下奇异向量“可以任意旋转”的完整分类。先掌握 API、形状、误差/存储权衡、怎么选 k、怎么排错。不做算法工程师，也至少要知道：**低秩 = 用更少的数字保留主要结构**；遇到 `eig(A.T @ A)`、缺失值填 0、符号对不上、`full_matrices=True` 内存爆掉，要能立刻定位。

- **推荐/广告**：评分矩阵低秩分解、潜在因子、embedding；缺失非随机与冷启动是业务坑。
- **图像/视频/音频**：低秩去噪、背景建模、压缩、特征脸；SVD 保留主要结构，但计算量大。
- **文本/搜索**：LSA、TruncatedSVD、embedding 检索；稀疏矩阵用 `svds` 或随机化 SVD。
- **模型/推理**：低秩适配/压缩、KV Cache 压缩（第 8 章）、模型权重分析；注意近似误差与重训练。
- **面试/排错**：SVD 与特征分解、Eckart–Young、伪逆、条件数、数值秩、符号与形状坑。

## SVD 的定义与几何意义

设 A 是 m×n 实矩阵，秩为 r。**奇异值分解**是

$$
A=U\Sigma V^T
$$

其中 U 是 m×m 正交矩阵、V 是 n×n 正交矩阵，Σ 是 m×n 的“对角矩阵”：对角线上 σ₁ ≥ σ₂ ≥ ⋯ ≥ σ_r > 0，其余为 0。这些非负对角元就是**奇异值**。它们按降序排列，个数为 min(m, n)，其中只有前 r 个非零。

按列分块，记 U = [u₁ ⋯ u_m]、V = [v₁ ⋯ v_n]，则对 i ≤ r 有 `A vᵢ = σᵢ uᵢ`、`Aᵀ uᵢ = σᵢ vᵢ`；对 i > r 有 `A vᵢ = 0`、`Aᵀ uᵢ = 0`。也就是说，**右奇异向量 vᵢ 被 A 映到左奇异向量 uᵢ 的方向，长度乘以 σᵢ**。四个基本子空间立刻由 U、V 的列给出：

- `C(A) = span{u₁, …, u_r}`，`N(Aᵀ) = span{u_{r+1}, …, u_m}`；
- `C(Aᵀ) = span{v₁, …, v_r}`，`N(A) = span{v_{r+1}, …, v_n}`。

U 的前 r 列与后 m−r 列分别给列空间与左零空间，V 的前 r 列与后 n−r 列分别给行空间与零空间，且每组都是标准正交基。矩阵 A 在这两组基下的表示就是 Σ：前 r 个坐标乘 σᵢ，其余坐标被映成零。这是“最彻底的坐标变换”。

**几何意义**：Vᵀ 是一次旋转（或反射），把单位球转到坐标轴方向；Σ 沿各坐标轴把半径拉伸 σᵢ 倍（并把 n−r 个方向压成零）；U 再旋转（或反射）到输出空间。于是**单位球被 A 映成半轴长为 σ₁, …, σ_r 的椭球**；如果 r < min(m, n)，椭球落在低维子空间里。对 `A = [[2, 1], [1, 2]]`，奇异值为 3、1，单位圆被映成半轴 3 与 1 的椭圆，长轴方向 (1, 1)、短轴方向 (1, −1)——这两个方向恰好也是 A 的特征方向，因为该矩阵对称。一般矩阵的左右奇异向量不同：椭圆长短轴由 U 的前两列给出，输入圆上对应的半径方向由 V 的前两列给出。

工程中更常用**约化 SVD（thin SVD）**：只保留非零（或前 k 个）奇异值，

$$
A=U_r\Sigma_rV_r^T
$$

其中 U_r 是 m×r、Σ_r 是 r×r、V_r 是 n×r。当 m ≫ n 或 n ≫ m 时，约化形式显著节省存储；截断到 k 时直接用 U_k Σ_k V_kᵀ，不必构造完整的 U、V。方阵还有两个好用的量：`|det(A)| = Πσᵢ`；谱范数等于最大奇异值 σ₁，Frobenius 范数等于奇异值平方和的平方根（`sqrt(sum(s**2))`）。

Frobenius 范数就是“所有元素平方相加再开方”，等于奇异值向量的 L2 范数。第 5 章的 Σλᵢ² 与这里的 Σσᵢ² 在对称矩阵上一致；一般矩阵必须用奇异值。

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

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# 2×2 方阵：full_matrices=True，U、V 都是方阵
A = np.array([[3.0, 0.0], [4.0, 5.0]])
U, s, Vt = np.linalg.svd(A)
print("shapes:", U.shape, s.shape, Vt.shape)
print("singular values:", s)
print("max |A - U diag(s) V^T| =", f"{np.abs(A - U @ np.diag(s) @ Vt).max():.2e}")
print("cond(A) =", f"{s[0] / s[-1]:.4f}")

# 5×3 长方形矩阵：用 thin SVD 看形状
B = np.random.default_rng(0).normal(size=(5, 3))
Ub, sb, Vtb = np.linalg.svd(B, full_matrices=False)
print("thin shapes:", Ub.shape, sb.shape, Vtb.shape)
print("max |B - Ub diag(sb) Vtb| =", f"{np.abs(B - Ub @ np.diag(sb) @ Vtb).max():.2e}")
```

输出：

```text
shapes: (2, 2) (2,) (2, 2)
singular values: [6.7082 2.2361]
max |A - U diag(s) V^T| = 1.34e-15
cond(A) = 3.0000
thin shapes: (5, 3) (3,) (3, 3)
max |B - Ub diag(sb) Vtb| = 2.22e-16
```

`np.linalg.svd` 默认 `full_matrices=True`，返回 U 为 m×m、Vt 为 n×n；数据场景几乎总是想要 `full_matrices=False`，此时 U 是 m×k、Vt 是 k×n（k = min(m, n)），仅奇异值非零的部分被保留——这正是约化 SVD 的存储形式。

<details>
<summary>数学推导（可选看）：SVD 的四个子空间、范数与行列式、唯一性与几何解释</summary>

**A vᵢ = σᵢ uᵢ**：由 $A=U\Sigma V^T$ 与 $V^TV=I$，有 $AV=U\Sigma$。比较第 i 列：$A\mathbf{v}_i=\sigma_i\mathbf{u}_i$；当 i > r 时 $\sigma_i=0$，故 $A\mathbf{v}_i=\mathbf{0}$。同理 $A^TU= V\Sigma^T$，即 $A^T\mathbf{u}_i=\sigma_i\mathbf{v}_i$（i ≤ r）、$A^T\mathbf{u}_i=\mathbf{0}$（i > r）。

**四个子空间**：$\{A\mathbf{v}_i\}_{i=1}^r=\{\sigma_i\mathbf{u}_i\}_{i=1}^r$ 张成 $C(A)$，所以 $C(A)=\operatorname{span}\{\mathbf{u}_1,\dots,\mathbf{u}_r\}$；其正交补由 $\mathbf{u}_{r+1},\dots,\mathbf{u}_m$ 张成，而 $A^T\mathbf{u}_i=\mathbf{0}$，所以 $N(A^T)=\operatorname{span}\{\mathbf{u}_{r+1},\dots,\mathbf{u}_m\}$。同理 $C(A^T)=\operatorname{span}\{\mathbf{v}_1,\dots,\mathbf{v}_r\}$、$N(A)=\operatorname{span}\{\mathbf{v}_{r+1},\dots,\mathbf{v}_n\}$。因为每组都是标准正交向量，这些确实是正交基。

**范数与行列式**：对任意 $\mathbf{x}$，$\|A\mathbf{x}\|_2^2=\mathbf{x}^TA^TA\mathbf{x}=\sum_i\sigma_i^2(\mathbf{v}_i\cdot\mathbf{x})^2\le\sigma_1^2\|\mathbf{x}\|_2^2$，取 $\mathbf{x}=\mathbf{v}_1$ 取等号，故 $\|A\|_2=\sigma_1$。Frobenius 范数在正交变换下不变：$\|A\|_F=\|\Sigma\|_F=\sqrt{\sum_i\sigma_i^2}$。方阵时 $|\det A|=|\det U|\,|\det\Sigma|\,|\det V|=|\det\Sigma|=\prod_i\sigma_i$，因为正交矩阵的行列式为 $\pm1$。

**唯一性**：奇异值按重数计唯一；左右奇异向量只在符号、以及重奇异值对应的子空间内正交旋转的意义下唯一。例如重奇异值 $\sigma$ 的特征空间可以任取一组标准正交基，$A_k$ 仍不变；这解释了为什么不同库、不同运行可能给出不同的 U、V，但 $U\Sigma V^T$ 与奇异值一致。

**几何**：设 $\mathbf{x}=\sum_i c_i\mathbf{v}_i$，则 $A\mathbf{x}=\sum_i c_i\sigma_i\mathbf{u}_i$。Vᵀ 把 x 转到 v 坐标（正交、保长度），Σ 把第 i 个坐标乘 σᵢ，U 再转到 u 坐标。单位球 $\sum c_i^2=1$ 的像满足 $\sum (y_i/\sigma_i)^2=1$（其中 $y_i=c_i\sigma_i$ 是 u 坐标），是半轴为 $\sigma_i$ 的椭球。当 r < min(m, n) 时，多余方向被压成零，像落在 r 维子空间内。

</details>

## 由 AᵀA 与 AAᵀ 推导 SVD

SVD 的存在性可以借第 5 章的谱定理证明。设 A 是 m×n 实矩阵，考察 AᵀA：它对称（(AᵀA)ᵀ = AᵀA），且半正定（`xᵀAᵀAx = ‖Ax‖² ≥ 0`）。由谱定理，存在正交矩阵 V 与实对角矩阵 Λ，使 `AᵀA = V Λ Vᵀ`，特征值 λ₁ ≥ ⋯ ≥ λₙ ≥ 0。令 σᵢ = √λᵢ，r = rank(A) = rank(AᵀA)；对 λᵢ > 0（i ≤ r）定义 `uᵢ = A vᵢ / σᵢ`。这些 uᵢ 两两正交且长度为 1，再加上 AᵀA 为零特征值对应的 vᵢ 被 A 映成零，补全后即得 U 与 A = UΣVᵀ。

因此有三条常用结论：AᵀA 的非零特征值是 σᵢ²，对应右奇异向量 vᵢ；AAᵀ 的非零特征值同样是 σᵢ²，对应左奇异向量 uᵢ；A 的奇异值就是 AᵀA（或 AAᵀ）特征值的平方根，按降序排列。

**算例**：取 `A = [[3, 0], [4, 5]]`。先算 `AᵀA = [[25, 20], [20, 25]]`，特征值为 45 与 5，故 σ₁ = √45 = 3√5 ≈ 6.7082、σ₂ = √5 ≈ 2.2361。特征向量：λ = 45 对应 v₁ = (1, 1)/√2；λ = 5 对应 v₂ = (1, −1)/√2。于是

```text
u1 = A v1 / σ1 = (3, 9)/√2 / (3√5) = (1, 3)/√10
u2 = A v2 / σ2 = (3, -1)/√2 / √5  = (3, -1)/√10
```

拼起来 U = 1/√10 · [[1, 3], [3, −1]]、Σ = diag(3√5, √5)、V = 1/√2 · [[1, 1], [1, −1]]，满足 `A = UΣVᵀ`；条件数 σ₁/σ₂ = 3。注意 A 不是对称矩阵，U ≠ V。

**秩亏算例**：`B = [[1, 2], [2, 4]]`。`BᵀB = [[5, 10], [10, 20]]`，特征值 25 与 0，奇异值 5 与 0，秩 1。取 v₁ = (1, 2)/√5，则 u₁ = B v₁ / 5 = (1, 2)/√5，且 `B = 5 u₁ v₁ᵀ`。第二个奇异值为零，对 B 没有贡献；u₂ 可在 N(Bᵀ) 中任取与 u₁ 正交的单位向量，例如 (2, −1)/√5。

```python
import numpy as np

A = np.array([[3.0, 0.0], [4.0, 5.0]])
print("singular values =", np.linalg.svd(A, compute_uv=False))
print("eig(A^T A) =", np.linalg.eigvalsh(A.T @ A))   # 升序
print("sqrt(eig) =", np.sqrt(np.linalg.eigvalsh(A.T @ A))[::-1])
```

输出：

```text
singular values = [6.7082 2.2361]
eig(A^T A) = [ 5. 45.]
sqrt(eig) = [6.7082 2.2361]
```

> [!WARNING]
> 虽然数学上 σᵢ = √λᵢ(AᵀA)，但**数值上不要通过先算 AᵀA 再求特征值来获得 SVD**。AᵀA 的条件数是 A 的条件数的平方，小奇异值（如 10⁻⁸）平方后变成 10⁻¹⁶，会被浮点误差淹没。实践应直接调用 `np.linalg.svd` 或 `scipy.linalg.svd`，它们使用双对角化 + QR/Jacobi 等稳定算法；只有手算小矩阵或理论推导时才用 AᵀA 路线。

<details>
<summary>数学推导（可选看）：SVD 存在性证明、uᵢ 的正交性、AAᵀ 的对应关系与算例</summary>

**存在性**：设 $A^TA=V\Lambda V^T$，$\Lambda=\operatorname{diag}(\lambda_1,\dots,\lambda_n)$，$\lambda_1\ge\cdots\ge\lambda_n\ge0$，V 正交。rank(A) = r = rank(AᵀA)，故 λ₁,…,λᵣ>0、λ_{r+1}=…=λₙ=0。令 $\sigma_i=\sqrt{\lambda_i}$，对 i ≤ r 定义

$$
\mathbf{u}_i=\frac{A\mathbf{v}_i}{\sigma_i}
$$

则对 i, j ≤ r，

$$
\mathbf{u}_i\cdot\mathbf{u}_j=\frac{\mathbf{v}_i^TA^TA\mathbf{v}_j}{\sigma_i\sigma_j}
=\frac{\lambda_j\,\mathbf{v}_i^T\mathbf{v}_j}{\sigma_i\sigma_j}
=\frac{\lambda_j}{\sigma_i\sigma_j}\delta_{ij}
=\delta_{ij}
$$

第一行用了 $A^TA\mathbf{v}_j=\lambda_j\mathbf{v}_j$，第二行用了 V 的正交性。于是 $\{\mathbf{u}_1,\dots,\mathbf{u}_r\}$ 是 $C(A)$ 的一组标准正交基（因为 $A\mathbf{v}_i=\sigma_i\mathbf{u}_i\ne\mathbf{0}$，且 $\dim C(A)=r$）。再在正交补 $N(A^T)$ 中任取标准正交基 $\{\mathbf{u}_{r+1},\dots,\mathbf{u}_m\}$，补全为 $\mathbb{R}^m$ 的正交矩阵 U。对 i > r，$\lambda_i=0$，故

$$
\|A\mathbf{v}_i\|_2^2=\mathbf{v}_i^TA^TA\mathbf{v}_i=\lambda_i=0\implies A\mathbf{v}_i=\mathbf{0}
$$

最后验证 $A=U\Sigma V^T$：两边在第 i 个右奇异向量上的作用相同——i ≤ r 时，$U\Sigma V^T\mathbf{v}_i=U\Sigma\mathbf{e}_i=\sigma_i\mathbf{u}_i=A\mathbf{v}_i$；i > r 时，右边为 $\mathbf{0}=A\mathbf{v}_i$。由于 $\{\mathbf{v}_i\}$ 是 $\mathbb{R}^n$ 的基，等式对所有向量成立。

**AAᵀ 的对应**：由 $A=U\Sigma V^T$ 得 $AA^T=U\Sigma\Sigma^TU^T=U\Lambda'U^T$，其中 $\Lambda'=\operatorname{diag}(\lambda_1,\dots,\lambda_r,0,\dots,0)$。所以 AᵀA 与 AAᵀ 有相同的非零特征值 σᵢ²，分别对应右、左奇异向量。

**算例细节**：对 $A=\begin{bmatrix}3&0\\4&5\end{bmatrix}$，$A^TA=\begin{bmatrix}25&20\\20&25\end{bmatrix}$，特征值 45、5；$\lambda=45$ 时 $\mathbf{v}_1=\frac{1}{\sqrt2}(1,1)^T$，$\lambda=5$ 时 $\mathbf{v}_2=\frac{1}{\sqrt2}(1,-1)^T$。于是

$$
\mathbf{u}_1=\frac{A\mathbf{v}_1}{\sigma_1}=\frac{(3,9)^T/\sqrt2}{3\sqrt5}=\frac{1}{\sqrt{10}}\begin{bmatrix}1\\3\end{bmatrix},\qquad
\mathbf{u}_2=\frac{A\mathbf{v}_2}{\sigma_2}=\frac{(3,-1)^T/\sqrt2}{\sqrt5}=\frac{1}{\sqrt{10}}\begin{bmatrix}3\\-1\end{bmatrix}
$$

**秩亏算例**：$B=\begin{bmatrix}1&2\\2&4\end{bmatrix}$，$B^TB=\begin{bmatrix}5&10\\10&20\end{bmatrix}$，特征值 25、0；$\mathbf{v}_1=\frac{1}{\sqrt5}(1,2)^T$，$\mathbf{u}_1=\frac{B\mathbf{v}_1}{5}=\frac{1}{\sqrt5}(1,2)^T$，$B=5\mathbf{u}_1\mathbf{v}_1^T$。第二个奇异值为零，$B$ 的秩为 1。

</details>

## Eckart–Young 定理与低秩近似

SVD 最有用的推论是：**截断前 k 个奇异值，得到原矩阵在秩 k 矩阵中 Frobenius 范数与谱范数意义下的最优近似。** 记

$$
A_k=\sum_{i=1}^{k}\sigma_i\mathbf{u}_i\mathbf{v}_i^T=U_k\Sigma_kV_k^T,\qquad 0\le k\le r
$$

称 A_k 为 A 的**截断 SVD**。**Eckart–Young 定理**指出：对所有秩不超过 k 的 m×n 矩阵 B，都有

$$
\|A-A_k\|_2=\sigma_{k+1},\qquad \|A-A_k\|_F=\sqrt{\sum_{i=k+1}^{r}\sigma_i^2}
$$

并且 A_k 同时达到这两个下界（k = r 时误差为零，求和为空）。换言之，A_k 是“用秩 k 矩阵逼近 A”的最优答案——不是启发式，而是有定理保证的全局最优。

**能量视角**：奇异值平方和等于 Frobenius 范数平方，可以看作矩阵的“总能量”。截断到秩 k 保留的能量比例，就是“前 k 个奇异值平方和 ÷ 全部奇异值平方和”。Eckart–Young 等价于说：在秩 k 约束下，A_k 最大化保留能量、最小化误差能量。实际选 k 时，常看能量比例（如 95%、99%）、奇异值“肘部”或交叉验证误差。

**手算算例**：取 `A = [[3, 1], [1, 3]]`。它是实对称矩阵，特征值与奇异值均为 4、2，单位特征向量 `u₁ = v₁ = (1, 1)/√2`、`u₂ = v₂ = (1, −1)/√2`。秩 1 近似为

```text
A1 = 4 * u1 u1^T = 4 * 0.5 * [[1, 1], [1, 1]] = [[2, 2], [2, 2]]
A - A1 = [[1, -1], [-1, 1]]，奇异值 2, 0
```

故谱误差为 2 = σ₂，Frobenius 误差为 2，能量比例 η₁ = 4²/(4² + 2²) = 16/20 = 80%。这个 2×2 例子把 Eckart–Young 的三个量（谱误差、Frobenius 误差、能量比例）全部落到具体数字上。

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
> 当 k 增大到超过“有效秩”后，新增的奇异值主要来自噪声，误差下降趋缓，但存储量继续线性增长——图 7-2 中 k = 4 已保留 99.92% 能量，而 k = 32 的存储量反而超过原矩阵（100.8%）。因此低秩近似的关键不是“越大越好”，而是找到能量或验证误差的拐点；在统计学习中，这等价于选择潜在因子数 k，是偏差–方差权衡的典型体现。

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
# 数值秩依赖阈值：奇异值 1 与 1e-8
S = np.array([[1.0, 0.0],
              [0.0, 1e-8]])
sS = np.linalg.svd(S, compute_uv=False)
print("singular values of diag(1, 1e-8) =", [f"{x:.2e}" for x in sS])
print("cond(S) =", f"{np.linalg.cond(S):.1e}")
print("rank default =", np.linalg.matrix_rank(S),
      " rank at tol 1e-6 =", int(np.sum(sS > 1e-6)))
```

输出：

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

每个 k 的谱误差都精确等于 σ_{k+1}，Frobenius 误差精确等于尾部奇异值平方和的开方，验证了 Eckart–Young 定理。`diag(1, 10⁻⁸)` 的条件数为 10⁸；默认秩为 2，而把阈值提高到 10⁻⁶ 后数值秩变成 1——说明“秩”在浮点语境下必须结合阈值理解，后文会展开。

<details>
<summary>数学推导（可选看）：Eckart–Young 的谱范数与 Frobenius 范数证明、能量比例与手算例子</summary>

**谱范数的证明**：设 B 的秩不超过 k。则 $\dim N(B)\ge n-k$，而 $\operatorname{span}\{\mathbf{v}_{k+1},\dots,\mathbf{v}_n\}$ 的维数是 $n-k$，两个子空间必有非零交。取单位向量 $\mathbf{x}$ 同时属于两者，则 $B\mathbf{x}=\mathbf{0}$，且 $\mathbf{x}=\sum_{i>k}c_i\mathbf{v}_i$。于是

$$
\|(A-B)\mathbf{x}\|_2=\|A\mathbf{x}\|_2=\left\|\sum_{i>k}c_i\sigma_i\mathbf{u}_i\right\|_2
=\sqrt{\sum_{i>k}c_i^2\sigma_i^2}\ge\sigma_{k+1}\sqrt{\sum_{i>k}c_i^2}=\sigma_{k+1}
$$

故 $\|A-B\|_2\ge\sigma_{k+1}$。取 $B=A_k$，则 $(A-A_k)\mathbf{v}_{k+1}=\sigma_{k+1}\mathbf{u}_{k+1}$，故 $\|A-A_k\|_2=\sigma_{k+1}$，下界可达。

**Frobenius 范数的证明**：用 SVD 的幺正不变性，可把问题化为对角情形。设 $A=\operatorname{diag}(\sigma_1,\dots,\sigma_r,0,\dots)$，B 任意秩 ≤ k。由 von Neumann 迹不等式，

$$
\operatorname{tr}(A^TB)\le\sum_{i=1}^{k}\sigma_i(A)\sigma_i(B)
\le\sqrt{\sum_{i=1}^{k}\sigma_i(A)^2}\cdot\|B\|_F
$$

于是

$$
\|A-B\|_F^2=\|A\|_F^2+\|B\|_F^2-2\operatorname{tr}(A^TB)
\ge\sum_{i=1}^{r}\sigma_i^2+\|B\|_F^2-2\sqrt{\sum_{i=1}^{k}\sigma_i^2}\,\|B\|_F
$$

把 $\|B\|_F$ 看作变量，右侧二次函数在 $\|B\|_F=\sqrt{\sum_{i=1}^{k}\sigma_i^2}$ 处取最小值 $\sum_{i>k}\sigma_i^2$。取 $B=A_k$ 时等号成立，故下界可达。

**能量**：$\|A-A_k\|_F^2=\sum_{i>k}\sigma_i^2$，$\|A\|_F^2=\sum_i\sigma_i^2$，所以 $\eta_k=1-\|A-A_k\|_F^2/\|A\|_F^2$。在秩 k 约束下，最小化 Frobenius 误差等价于最大化保留能量。

**手算例子**：$A=\begin{bmatrix}3&1\\1&3\end{bmatrix}$ 为对称矩阵，特征值 4、2，故奇异值 4、2，左右奇异向量相同。$A_1=4\mathbf{u}_1\mathbf{u}_1^T=\begin{bmatrix}2&2\\2&2\end{bmatrix}$。残差 $A-A_1=\begin{bmatrix}1&-1\\-1&1\end{bmatrix}$ 的奇异值为 2、0，所以 $\|A-A_1\|_2=2=\sigma_2$，$\|A-A_1\|_F=\sqrt{2^2+0^2}=2$，能量比例 $16/20=80\%$。

</details>

## 截断 SVD 与图像压缩

把一张 m×n 灰度图看作矩阵 A，每个元素是像素强度。图像通常有大量空间相关性，因此奇异值谱往往快速衰减：前若干个奇异值捕获主要结构（渐变、条纹、轮廓），后面的奇异值对应纹理细节与噪声。用 A_k 代替 A 就是**截断 SVD 压缩**。

**存储量核算**：原始矩阵需要 mn 个数；秩 k 近似只需存 U_k（m×k）、σ_k（k 个）与 V_kᵀ（k×n），合计 `k(m + n + 1)` 个数，压缩比为 `k(m+n+1)/(mn)`。对 64×64 图像：

| k | 存储个数 | 占原始比例 | 说明 |
| :--- | :--- | :--- | :--- |
| 1 | 129 | 3.1% | 只保留最强结构 |
| 4 | 516 | 12.6% | 常见甜点 |
| 8 | 1032 | 25.2% | 细节更多 |
| 32 | 4128 | 100.8% | 已比原矩阵大，接近满秩 |
| 64 | 8256 | 201.6% | 完全没有压缩意义 |

**误差核算**：相对 Frobenius 误差等于 `√(Σ_{i>k}σᵢ²) / √(Σσᵢ²)`，由 Eckart–Young 定理直接得到。经典图像压缩（JPEG 等）会把解码后的像素截断并量化到 0–255；这里为聚焦线性代数，保留浮点重建值，仅比较矩阵误差。

**合成图像实验**：构造一张 64×64 灰度图，由四个低秩结构叠加再加少量高斯噪声：`0.6·sin(3πu)cos(2πv)`（秩 1 结构）、`0.4·(u+v)`（秩 2）、`0.25·checker(u,v)`（棋盘格，秩 2）、`0.2·cos(2πu)`（秩 1），噪声标准差 0.02。无噪声部分秩不超过 6，因此前若干奇异值应主导，随后出现噪声底。实际得到前 8 个奇异值约为 `38.05, 16.32, 8.02, 2.09, 0.30, 0.28, 0.28, 0.27`，第 4 个之后陡降，之后稳定在 0.3 附近。

重建结果：k = 1 时相对误差 43.4%、存储 3.1%；k = 4 时误差 2.83%、存储 12.6%、能量 99.92%；k = 8 时误差 2.50%、存储 25.2%；k = 32 时误差 1.00%、存储 100.8%。从 k = 4 到 k = 32，误差只从 2.83% 降到 1.00%，存储却增加八倍——这就是“收益递减”。（k = 2 时能量 96.07%，k = 3 时 99.68%；如果目标是 99% 能量，k = 3 就够了。）

**工程应用与注意**：

- **图像/视频压缩**：SVD 本身计算量较大（稠密矩阵约 O(mn·min(m,n))），对全局图像不如 JPEG 的 8×8 DCT 高效；但 SVD 的最优低秩性使它适合作为基准、图像去噪、背景建模（视频中“静止背景”是低秩的，前景运动是稀疏的）与推荐系统的潜在因子模型。
- **去噪**：噪声通常分布在大量小奇异值上，截断相当于低通滤波；但截断也会模糊边缘，k 的选择需要用验证集或噪声估计。
- **大规模数据**：用随机化 SVD（randomized SVD）只计算前 k 个奇异值/向量，复杂度约 O(mnk)，适合高维稀疏或大图像；`sklearn.utils.extmath.randomized_svd` 是常用实现，稀疏矩阵还可考虑 `scipy.sparse.linalg.svds`。
- **数据泄漏**：若用 SVD 做特征提取后再划分训练/测试集，应只在训练集上拟合，否则测试集信息会通过奇异向量泄漏。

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
img += 0.02 * rng.normal(size=(m, n))          # 噪声底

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

输出：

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

前 4 个奇异值迅速衰减，之后稳定在 0.3 附近；k = 4 时以 12.6% 的存储换到 2.83% 的相对误差；k = 32 时存储已超过原矩阵，收益却很小。最后两行验证了：中心化数据协方差矩阵的特征值（PCA 方差）与 σᵢ²/(n−1) 完全一致，说明 PCA 就是“中心化数据的 SVD”。

<details>
<summary>数学推导（可选看）：存储与误差公式、合成图构造、随机化 SVD 与去噪的取舍</summary>

**存储与误差**：$A_k=U_k\Sigma_kV_k^T$，$U_k$ 有 $mk$ 个数、$\Sigma_k$ 有 $k$ 个数、$V_k^T$ 有 $kn$ 个数，共 $k(m+n+1)$。相对 Frobenius 误差：

$$
\frac{\|A-A_k\|_F}{\|A\|_F}
=\frac{\sqrt{\sum_{i>k}\sigma_i^2}}{\sqrt{\sum_{i}\sigma_i^2}}
$$

当 k 接近 r 时，分子只剩噪声奇异值，但存储仍线性增长；对 64×64 图像，当 $k>mn/(m+n+1)\approx32.5$ 时，存储的“数”已经超过原矩阵（虽然这里没有把索引、量化等元数据算进去）。

**合成图构造**：

$$
A=0.6\sin(3\pi u)\cos(2\pi v)+0.4(u+v)+0.25\cdot\text{checker}(u,v)+0.2\cos(2\pi u)+\text{noise}
$$

其中 $u,v\in[0,1]$ 是像素坐标，checker 是棋盘格（秩 2），噪声标准差 0.02。无噪声部分可写成若干秩 1 项之和，秩不超过 6；所以有效秩约 4–6，之后的奇异值主要来自噪声。实际奇异值（前 8 个）约 38.05、16.32、8.02、2.09、0.30、0.28、0.28、0.27。

**随机化 SVD**：对 A 左乘一个随机测试矩阵 $\Omega\in\mathbb{R}^{n\times(k+p)}$，得到 $Y=A\Omega$；对 Y 做 QR 得到正交基 Q；再对 $Q^TA$ 做 SVD（小矩阵），即可近似前 k 个奇异三元组。复杂度约 $O(mn(k+p))$，远低于完整 SVD 的 $O(mn\min(m,n))$。误差与奇异值衰减速度、过采样 p 有关；若谱衰减很慢，需要更大 k 或多次幂迭代。具体参数与数值结果依实现与数据而异，生产代码应验证重构误差与下游指标。

**去噪**：噪声在奇异值上的能量分布取决于噪声模型；若噪声近似白噪声，小奇异值主要被噪声占据，截断可去噪。但图像边缘/纹理也可能落在中等奇异值上，过度截断会模糊。$k$ 应通过验证集、噪声水平估计或下游任务选择，而不是只看训练误差。

**背景建模**：视频帧矩阵（时间 × 像素）中，静止背景近似低秩，运动前景稀疏；可用“低秩 + 稀疏”分解（RPCA）分离，但需要迭代优化，计算量高于一次 SVD。这里不展开。

</details>

## 伪逆与最小范数解

SVD 给出了求解最小二乘与欠定系统的最自然工具——**Moore–Penrose 伪逆**。设 `A = UΣVᵀ` 是约化 SVD，定义

$$
A^+=V\Sigma^+U^T
$$

其中 Σ⁺ 的形状为 n×m，把非零奇异值取倒数、零保留为零。A⁺ 满足四条 Moore–Penrose 条件：`A A⁺ A = A`、`A⁺ A A⁺ = A⁺`、`(A A⁺)ᵀ = A A⁺`、`(A⁺ A)ᵀ = A⁺ A`。也就是说，A A⁺ 是到 C(A) 的正交投影，A⁺ A 是到 C(Aᵀ) 的正交投影。

对任意 b，A⁺b 是如下问题的唯一解：在使 `‖A x − b‖₂` 最小的所有 x 中，取 `‖x‖₂` 最小者。写成奇异向量展开：

$$
A^+\mathbf{b}=\sum_{i=1}^{r}\frac{\mathbf{u}_i^T\mathbf{b}}{\sigma_i}\mathbf{v}_i
$$

这个公式清楚显示三点：第一，b 先被投影到 C(A)（只用 uᵢᵀb 分量）；第二，再除以 σᵢ 并沿 vᵢ 方向组合；第三，结果落在 C(Aᵀ) 中，因此自动是零空间分量为零的最小范数解。若 A 列满秩，A⁺ = (AᵀA)⁻¹Aᵀ；若 A 行满秩，A⁺ = Aᵀ(AAᵀ)⁻¹；若 A 可逆，A⁺ = A⁻¹。

**秩 1 算例**：`B = [[1, 2], [2, 4]]` 的奇异值为 5、0，u₁ = v₁ = (1, 2)/√5。于是 `B⁺ = (1/5) v₁u₁ᵀ = (1/25)[[1, 2], [2, 4]]`。对 b = (3, 6)，`x = B⁺b = (0.6, 1.2)`，验证 `Bx = (3, 6)`。方程的通解是 x = (0.6, 1.2) + t(2, −1)，因为零空间由 (2, −1) 张成；B⁺b 与零空间正交，故范数最小，‖x‖ = √1.8 ≈ 1.342。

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

输出：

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

**伪逆的用途**：欠定系统（m < n 时方程通常有无穷多解，A⁺b 给最小范数解）；秩亏最小二乘（AᵀA 奇异时，A⁺b 给最小范数的最小二乘解）；数值稳定的求逆（对接近奇异的方阵，伪逆按奇异值阈值截断，避免除零或爆炸）；正则化（截断 SVD 伪逆 `A_k⁺ = Σ_{i≤k} σᵢ⁻¹ vᵢuᵢᵀ` 丢弃小奇异值方向，是 Tikhonov 正则化的一种离散形式）。σᵢ 越小，b 在该方向上的噪声被放大越厉害，截断正是为了防止这种放大。

<details>
<summary>数学推导（可选看）：Moore–Penrose 条件、最小范数性的证明、伪逆的三种特例与截断正则化</summary>

**为什么 A⁺ 满足四条条件**：设 $A=U\Sigma V^T$，$A^+=V\Sigma^+U^T$。则

$$
AA^+A=U\Sigma V^TV\Sigma^+U^TU\Sigma V^T=U\Sigma\Sigma^+\Sigma V^T
$$

$\Sigma\Sigma^+\Sigma$ 的对角元在非零奇异值处为 $\sigma_i\cdot\sigma_i^{-1}\cdot\sigma_i=\sigma_i$，零处为 0，故等于 $\Sigma$，所以 $AA^+A=A$。其余三条同理：$A^+AA^+=A^+$；$AA^+=U\Sigma\Sigma^+U^T$ 对称；$A^+A=V\Sigma^+\Sigma V^T$ 对称。$AA^+$ 在 U 的前 r 列上是恒等、其余为零，是到 $C(A)$ 的投影；$A^+A$ 是到 $C(A^T)$ 的投影。

**最小范数性**：对任意 $\mathbf{b}$，令 $\hat{\mathbf{x}}=A^+\mathbf{b}$。先证它是最小二乘解：$A\hat{\mathbf{x}}=AA^+\mathbf{b}$ 是 b 在 $C(A)$ 上的投影，故 $\mathbf{b}-A\hat{\mathbf{x}}\perp C(A)$。再证最小范数：若 $\mathbf{x}$ 是任一最小二乘解，则 $\mathbf{x}-\hat{\mathbf{x}}\in N(A)$；而 $\hat{\mathbf{x}}\in C(A^T)=N(A)^\perp$，所以

$$
\|\mathbf{x}\|_2^2=\|\hat{\mathbf{x}}\|_2^2+\|\mathbf{x}-\hat{\mathbf{x}}\|_2^2\ge\|\hat{\mathbf{x}}\|_2^2
$$

等号当且仅当 $\mathbf{x}=\hat{\mathbf{x}}$。展开式 $A^+\mathbf{b}=V\Sigma^+U^T\mathbf{b}=\sum_{i=1}^r\sigma_i^{-1}(\mathbf{u}_i^T\mathbf{b})\mathbf{v}_i$ 也直接看出结果落在 $C(A^T)$。

**三种特例**：列满秩时 $A^+=(A^TA)^{-1}A^T$（最小二乘解的通常公式）；行满秩时 $A^+=A^T(AA^T)^{-1}$（最小范数解）；可逆时 $A^+=A^{-1}$。注意列满秩时 $AA^+$ 是到 $C(A)$ 的投影，$A^+A=I$；行满秩时 $A^+A$ 是到 $C(A^T)$ 的投影，$AA^+=I$。

**截断 SVD 伪逆与 Tikhonov**：截断伪逆 $A_k^+=\sum_{i\le k}\sigma_i^{-1}\mathbf{v}_i\mathbf{u}_i^T$ 只保留前 k 个方向；$k<r$ 时它不等于 $(A^TA+\lambda I)^{-1}A^T$，但两者都是“压制小奇异值方向”的正则化。Ridge 的闭式解为

$$
(A^TA+\lambda I)^{-1}A^T=V\operatorname{diag}\left(\frac{\sigma_i}{\sigma_i^2+\lambda}\right)U^T
$$

当 $\lambda\to0$ 时它趋于 $A^+$；当 $\lambda>0$ 时，小 $\sigma_i$ 被 $\sigma_i/(\sigma_i^2+\lambda)$ 压低，避免 $1/\sigma_i$ 的爆炸。Tikhonov 是“连续收缩”，截断 SVD 是“硬阈值”，两者都需要用验证集/交叉验证选参数。

**数值注意**：不要用 `inv(A.T @ A) @ A.T` 算伪逆；`np.linalg.pinv(A)` 内部走 SVD，`rcond` 控制截断阈值。伪逆的秩亏处理依赖阈值；`pinv` 的结果与 `lstsq` 在“是否要求最小范数”上一致，但返回形状/参数不同，按需求选。

</details>

## 条件数、数值秩与 PCA

**条件数**：对满秩矩阵 A，定义 `κ(A) = σ₁/σ_r`；长方形矩阵同样适用，取最小非零奇异值作分母。它衡量“最大拉伸”与“最小拉伸”之比。第 6 章的 `A = [[3, 0], [4, 5]]` 满足 κ(A) = 3√5/√5 = 3；而对角矩阵 `diag(1, 10⁻⁸)` 的两个奇异值为 1 与 10⁻⁸，条件数为 10⁸，虽然行列式为 10⁻⁸ 不为零，但在双精度下已经非常病态。条件数越接近 1，矩阵越“接近正交”，求解越稳定。

**数值秩**：数学上的秩是“非零奇异值的个数”，但浮点计算中“零”需要阈值。常用规则是把小于 τσ₁ 的奇异值视为零，其中 τ 可取机器精度乘以矩阵尺寸，或由用户指定。`np.linalg.matrix_rank` 的默认阈值约为 `max(m, n) · ε · σ₁`（ε ≈ 2.2 × 10⁻¹⁶）。以 `diag(1, 10⁻⁸)` 为例：奇异值为 1 与 10⁻⁸；默认阈值约 2.2 × 10⁻¹⁶，故默认秩为 2；若业务上认为 10⁻⁸ 已无意义（例如取 τ = 10⁻⁶），则数值秩为 1。所以“矩阵的秩是多少”在浮点世界里依赖于阈值与问题尺度；判断时务必同时查看奇异值谱，而不是只信一个整数。

SVD 的一个基本扰动结论是：若 A 受到扰动 E，则每个奇异值满足 `|σᵢ(A+E) − σᵢ(A)| ≤ ‖E‖₂`；奇异向量的敏感度则与奇异值间隙 `σᵢ − σᵢ₊₁` 成反比。重奇异值或小间隙会让奇异向量不稳定，但奇异值本身仍然稳定。这解释了一个常见现象：重构矩阵、能量、误差都很稳，但某个奇异向量的符号/方向在不同数据上可能跳变。

**SVD 与 PCA 的关系**：PCA 是 SVD 在中心化数据上的直接应用。设数据矩阵 X 是 n×d，每行一个样本、每列一个特征；先按列中心化 `Xc = X − 1·x̄ᵀ`，再做 SVD：`Xc = UΣVᵀ`。则 V 的列是主成分方向（载荷），即协方差 `S = XcᵀXc/(n−1)` 的特征向量；`UΣ` 的列是样本在主成分上的得分；第 i 个主成分的方差为 `σᵢ²/(n−1)`，解释方差比例为 `σᵢ²/Σσⱼ²`；协方差矩阵 `S = V (Σ²/(n−1)) Vᵀ` 正是 S 的特征分解。第 8 章会详细推导 PCA 的两种视角、标准化与白化、`sklearn` 实践与常见坑。这里先记住：**PCA 不需要显式构造 d×d 协方差矩阵再求特征值；直接对中心化数据做 SVD，既避免条件数平方，也便于处理 n ≪ d 的高维数据。**

<details>
<summary>数学推导（可选看）：条件数、数值秩阈值、奇异值扰动与 PCA=SVD 的等价性证明</summary>

**条件数**：$\kappa(A)=\sigma_1/\sigma_r$。对可逆方阵，$\|A\|_2=\sigma_1$、$\|A^{-1}\|_2=1/\sigma_r$，所以 $\kappa(A)=\|A\|_2\|A^{-1}\|_2$。它给出相对误差放大倍数：$\mathbf{b}$ 的扰动 $\delta\mathbf{b}$ 导致 $\mathbf{x}$ 的相对误差至多约为 $\kappa(A)\|\delta\mathbf{b}\|/\|\mathbf{b}\|$。对长方形矩阵，最小非零奇异值代替 $\sigma_r$；秩亏时条件数为无穷。

**数值秩**：浮点下“非零”需要一个阈值。常用 $\tau=\max(m,n)\varepsilon$（$\varepsilon\approx2.2\times10^{-16}$）乘以 $\sigma_1$，或由 `rcond` 显式指定。`np.linalg.matrix_rank` 使用 SVD 与默认阈值；`np.linalg.lstsq` 的 `rcond` 是相对阈值：小于 `rcond * σ₁` 的奇异值被截断。`diag(1, 10^{-8})`：默认阈值约 $2.2\times10^{-16}$，故默认秩 2；取 $\tau=10^{-6}$ 时 $10^{-8}<\tau$，秩为 1。数值秩依赖问题尺度与业务容忍度，报告时应附上奇异值或阈值。

**扰动**：Weyl 不等式给出 $|\sigma_i(A+E)-\sigma_i(A)|\le\|E\|_2$（奇异值按降序，计重数）。奇异向量的扰动界含 $1/\operatorname{gap}$，其中 gap 是相邻奇异值之差；当两个奇异值相等或接近时，对应奇异向量只能确定到一个子空间，数值方向不稳定。因此不要用单个奇异向量做跨运行的严格对比；比较重构矩阵、子空间投影或奇异值更可靠。

**PCA = SVD**：设 $X_c=U\Sigma V^T$ 是中心化数据的约化 SVD，$U\in\mathbb{R}^{n\times r}$、$\Sigma\in\mathbb{R}^{r\times r}$、$V\in\mathbb{R}^{d\times r}$，且 $U^TU=I$、$V^TV=I$。则

$$
S=\frac{1}{n-1}X_c^TX_c
=\frac{1}{n-1}V\Sigma U^TU\Sigma V^T
=V\frac{\Sigma^2}{n-1}V^T
$$

因为 $V$ 正交、$\Sigma^2/(n-1)$ 对角，这正是 S 的特征分解：特征值为 $\sigma_i^2/(n-1)$，特征向量为 V 的列。得分 $Z=X_cV=U\Sigma$，其第 i 列方差为 $\sigma_i^2/(n-1)$。用前 k 个主成分重构：$\hat X_c=U_k\Sigma_kV_k^T$，误差平方和 $\sum_{i>k}\sigma_i^2$；由 Eckart–Young，这是秩 k 最优近似。

**为什么不用协方差矩阵**：$S$ 的条件数是 $\kappa(X_c)^2$；先构造 S 再求特征值会平方条件数，小方差方向被淹没。直接对 $X_c$ 做 SVD 只承受 $\kappa(X_c)$，且不必形成 $d\times d$ 矩阵。当 $d\gg n$ 时，可先对 $X_cX_c^T$（n×n）做特征分解得到 U 与 $\sigma$，再令 $V=X_c^TU\Sigma^{-1}$（对非零奇异值），避免 d×d 内存；但这仍会平方条件数，特征值/向量精度不如直接 SVD，符号也要规范化。

</details>

## NumPy 实现与预期输出

前面三节已经给出三段完整代码：SVD 与伪逆、Eckart–Young 与数值秩、图像压缩与 PCA。这里再给一个 CI 风格的断言脚本，把核心恒等式串起来；跑通它，说明你本地环境与本章结论一致，也可以直接放进项目的测试目录。

```python
import numpy as np

rng = np.random.default_rng(0)
A = rng.normal(size=(5, 4))
U, s, Vt = np.linalg.svd(A, full_matrices=False)

# 1) 重构与左右奇异向量的正交性
assert np.allclose(U.T @ U, np.eye(4), atol=1e-12)
assert np.allclose(Vt @ Vt.T, np.eye(4), atol=1e-12)
assert np.allclose(U @ np.diag(s) @ Vt, A, atol=1e-12)

# 2) Eckart-Young：谱误差 = sigma_{k+1}，F 误差 = 尾部平方和开方
for k in range(1, 4):
    Ak = U[:, :k] @ np.diag(s[:k]) @ Vt[:k]
    assert np.isclose(np.linalg.norm(A - Ak, 2), s[k], atol=1e-10)
    assert np.isclose(np.linalg.norm(A - Ak, "fro"),
                      np.sqrt(np.sum(s[k:] ** 2)), atol=1e-10)

# 3) 秩 1 矩阵：伪逆给最小范数解
B = np.array([[1.0, 2.0], [2.0, 4.0]])
x = np.linalg.pinv(B) @ np.array([3.0, 6.0])
assert np.allclose(B @ x, [3.0, 6.0])
assert np.isclose(np.linalg.norm(x), np.sqrt(1.8))

# 4) PCA = 中心化数据的 SVD
X = rng.normal(size=(6, 3))
Xc = X - X.mean(axis=0)
_, sX, _ = np.linalg.svd(Xc, full_matrices=False)
evals = np.linalg.eigvalsh(Xc.T @ Xc / 5)[::-1]
assert np.allclose(evals, sX ** 2 / 5)

print("all SVD checks passed")
```

输出：

```text
all SVD checks passed
```

如果你修改了矩阵或形状，断言会在具体那一步失败；把 `A`、`B`、`X` 换成自己的数据，就能快速定位是重构、秩、伪逆还是 PCA 环节出了问题。注意：`U.T @ U = I` 只在 `U` 是方阵或满列秩时成立；对 thin SVD 的 $m\times k$ 矩阵，应检查 `U.T @ U = I_k`（这里 $k=4$，`np.eye(4)` 正好对应）。

## 面试高频与速查

**Q：SVD 和特征分解是什么关系？**
A：对任意 A，奇异值是 AᵀA（或 AAᵀ）特征值的非负平方根，右奇异向量是 AᵀA 的特征向量，左奇异向量是 AAᵀ 的特征向量。A 对称半正定时三者重合；A 对称但不定时，奇异值是特征值绝对值。特征分解只保证对可对角化矩阵存在，SVD 对任意矩阵都存在。

**Q：SVD 的几何意义怎么讲？**
A：任何线性变换 = 旋转（Vᵀ）→ 沿坐标轴拉伸（Σ，奇异值就是拉伸倍数，多余方向压零）→ 旋转（U）。单位球被映成半轴为奇异值的椭球；椭球方向由左奇异向量给出，输入圆上对应的方向由右奇异向量给出。

**Q：Eckart–Young 定理说了什么？**
A：把奇异值按降序截断前 k 个得到 A_k = Σ_{i≤k} σᵢuᵢvᵢᵀ，它是所有秩 ≤ k 矩阵中在谱范数和 Frobenius 范数下都最优的近似；谱误差为 σ_{k+1}，Frobenius 误差为尾部奇异值平方和的开方。它是 PCA、图像压缩、LSA 的理论基础。

**Q：为什么不用 `eig(A.T @ A)` 求奇异值？**
A：AᵀA 把条件数平方：σᵢ 从 10⁻⁸ 变成 10⁻¹⁶，在双精度下会被舍入误差淹没，小奇异值和对应向量不可信。直接用 `np.linalg.svd`，它用双对角化 + QR/Jacobi 等稳定算法，不显式形成 AᵀA。

**Q：伪逆的用途是什么？和正规方程什么关系？**
A：A⁺b 给出“最小二乘解中范数最小者”，同时覆盖超定、欠定、秩亏。列满秩时 A⁺ = (AᵀA)⁻¹Aᵀ，退化为正规方程解；行满秩时 A⁺ = Aᵀ(AAᵀ)⁻¹；可逆时就是 A⁻¹。`pinv`/`lstsq` 用 SVD 按阈值截断，秩亏时不会报错，但结果依赖 `rcond`。

**Q：条件数与数值秩怎么判断？**
A：κ(A) = σ₁/σ_r；σ 从 10⁻⁸ 变 10⁻¹⁶ 就到双精度边缘。数值秩把小于阈值 τσ₁ 的奇异值看作零；`matrix_rank` 默认阈值约 max(m,n)·ε·σ₁，`lstsq` 的 `rcond` 可显式指定。以 `diag(1, 10⁻⁸)` 为例：默认秩 2，阈值取 10⁻⁶ 时秩 1。报告秩时要附带奇异值或阈值。

**Q：SVD 与 PCA 是什么关系？**
A：PCA = 中心化数据的 SVD。Xc = UΣVᵀ 后，V 的列是主成分方向（协方差特征向量），得分是 UΣ，方差为 σᵢ²/(n−1)。直接对 Xc 做 SVD，避免显式构造 d×d 协方差、避免条件数平方，也省内存。

**Q：图像压缩里 k 怎么选？存储怎么算？**
A：存储原始 mn 个数，秩 k 为 k(m+n+1) 个数；误差由尾部奇异值决定。k 用能量比例（95%/99%/99.9%）、奇异值肘部或验证集误差选；k 超过有效秩后误差下降很慢，存储却线性增长（64×64 时 k=32 已经 100.8%）。SVD 适合做基准、去噪和背景建模；JPEG 用 8×8 DCT 更适合全局压缩。

**Q：大矩阵怎么算 SVD？**
A：不要对 10⁴×10⁴ 稠密矩阵直接完整 SVD；用随机化 SVD（只求前 k 个，复杂度约 O(mn(k+p))）、`scipy.sparse.linalg.svds`（稀疏/只求前 k）、或幂迭代/块幂迭代求主奇异对。`np.linalg.svd(..., full_matrices=False)` 至少省掉完整 U、V 的内存；只要奇异值用 `compute_uv=False`。GPU 上用 `torch.linalg.svd` 前先估显存，float32 与 float64 的精度差异要验证。

**Q：奇异向量符号对不上、结果不可复现怎么办？**
A：奇异向量只确定到符号；重奇异值时还可以在子空间内旋转。不要逐个比较向量，比较奇异值、A_k、投影矩阵或下游指标。需要稳定展示时按“最大分量取正”规范化 U 的列并同步翻转 Vᵀ 的行（本章 `fix_signs`）；或固定随机种子与算法。若不同数据上方向跳变，检查奇异值间隙是否太小。

**一句话记住**：

- SVD = 旋转-拉伸-旋转；奇异值非负降序，U 的前 r 列、V 的前 r 列分别给列空间与行空间。
- σᵢ² 是 AᵀA/AAᵀ 的非零特征值；手算用 AᵀA，生产直接 `svd`。
- 截断 SVD 是最优秩 k 近似：谱误差 σ_{k+1}，F 误差是尾部奇异值平方和开方，能量比例是前 k 个平方和占比。
- 存储从 mn 降到 k(m+n+1)；k 超过有效秩后收益递减；伪逆 = 最小范数最小二乘，小奇异值要截断/正则化。
- 条件数 σ₁/σ_r；数值秩依赖阈值；PCA 是中心化数据的 SVD，别先构造协方差。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 通过 `eig(A.T @ A)` 求奇异值，小奇异值误差巨大或变成 0 | AᵀA 把条件数平方，σᵢ² 在浮点下被淹没 | 直接使用 `np.linalg.svd`；若必须用 AᵀA，只适合条件数小的教学算例 |
| 把 SVD 与特征分解混为一谈，认为 U = V 或奇异值可为负 | 一般矩阵的左右奇异向量不同；奇异值按定义非负 | 记住 `A vᵢ = σᵢ uᵢ`；U 与 V 分别来自 AAᵀ 与 AᵀA 的特征向量 |
| 截断 SVD 结果与手算差一个符号 | 奇异向量只确定到符号，重奇异值时还可旋转 | 对比 A_k 或奇异值而非单个向量；需要稳定符号时按最大分量规范化 |
| 计算存储量时漏掉奇异值或写错维度 | 只算了 k(m+n) 或把 U_k、V_k 形状弄反 | 存储量为 k(m+n+1)；U_k 为 m×k，V_kᵀ 为 k×n |
| 选择 k 只看“误差最小” | 增大 k 总能降低训练误差，却会增加存储与过拟合噪声 | 看能量比例、奇异值肘部或验证集误差；噪声主导的尾部不必保留 |
| 对秩亏矩阵调用 `np.linalg.inv` 或用 `solve(A.T @ A, ...)` | 矩阵奇异或病态，正规方程无唯一解 | 用 `pinv`、`lstsq` 或截断 SVD；明确需要的是最小范数解还是最小二乘解 |
| 认为 `pinv` 的秩亏处理与数学上的秩完全一致 | 伪逆依赖 `rcond` 阈值，阈值不同结果不同 | 检查奇异值并显式设置阈值；对“近似奇异”问题优先使用截断 SVD 或正则化 |
| 对中心化数据做 SVD 却忘记减均值 | 第一主成分会被均值方向主导，解释的不是方差 | PCA 必须先按列中心化；量纲不同时再标准化（第 8 章） |
| 用未截断 SVD 的伪逆处理病态最小二乘 | 小奇异值把噪声放大到 1/σᵢ 倍 | 用截断 SVD、Tikhonov 正则化或交叉验证选择 k；检查条件数 |
| 在高维数据上显式构造 d×d 协方差矩阵 | d 很大时内存与计算不可行，且条件数平方 | 对 Xc 直接做 SVD（或对偶技巧）；n≪d 时计算 XcXcᵀ 的特征分解 |
| `svd` 在导入数据时直接 `LinAlgError` 或返回 NaN | 数据含 NaN/Inf、常数行/零列、或 dtype 为 object | 先 `np.isfinite(A).all()` 与 `A.dtype` 检查；清洗缺失值；确认是 `np.array` 而非 list |
| `full_matrices=True` 让大矩阵内存爆掉 | 默认返回 m×m 的 U 与 n×n 的 V，长方形矩阵浪费巨大 | 数据场景统一 `full_matrices=False`；只要奇异值用 `compute_uv=False`；更大规模用 `svds`/随机化 |
| 推荐/评分矩阵缺失值填 0 后直接 SVD | 缺失被当成“评分为 0”，低秩结构被系统性拉偏 | 掩码 + 均值/偏置初始化 + 迭代补全、ALS 或带正则的矩阵分解；只在观测位置算损失 |

### 排错命令与定位步骤

```bash
# 1) 先看形状、有限性、奇异值谱与秩：判断是不是数据/数值问题
python - <<'PY'
import numpy as np
A = np.array([[3., 0.], [4., 5.]])
print("shape:", A.shape, "finite:", np.isfinite(A).all(), "dtype:", A.dtype)
s = np.linalg.svd(A, compute_uv=False)
print("singular values:", s, "cond:", s[0] / s[-1])
print("rank(default):", np.linalg.matrix_rank(A))
PY

# 2) 检查分解恒等式与正交性：重构误差大，先怀疑 U/V 形状或 dtype
python - <<'PY'
import numpy as np
A = np.array([[3., 0.], [4., 5.]])
U, s, Vt = np.linalg.svd(A, full_matrices=False)
print("U,Vt:", U.shape, Vt.shape, "U^T U:", f"{np.abs(U.T @ U - np.eye(U.shape[1])).max():.2e}")
print("recon:", f"{np.abs(A - U @ np.diag(s) @ Vt).max():.2e}")
PY

# 3) 符号/重奇异值：不要比较向量，比较 A_k 与投影矩阵
python - <<'PY'
import numpy as np
rng = np.random.default_rng(0)
A = rng.normal(size=(5, 4))
U, s, Vt = np.linalg.svd(A, full_matrices=False)
k = 2
Ak = U[:, :k] @ np.diag(s[:k]) @ Vt[:k]
print("energy kept:", f"{np.sum(s[:k] ** 2) / np.sum(s ** 2):.4f}")
print("relative error:", f"{np.linalg.norm(A - Ak, 'fro') / np.linalg.norm(A, 'fro'):.4f}")
PY

# 4) 秩亏/病态：比较 lstsq、pinv 与正常方程；检查 rcond 与奇异值
python - <<'PY'
import numpy as np
B = np.array([[1., 2.], [2., 4.]])
b = np.array([3., 6.])
print("svd(B):", np.linalg.svd(B, compute_uv=False), "rank:", np.linalg.matrix_rank(B))
print("lstsq:", np.linalg.lstsq(B, b, rcond=None)[0], "pinv:", np.linalg.pinv(B) @ b)
try:
    print("normal:", np.linalg.solve(B.T @ B, B.T @ b))
except np.linalg.LinAlgError as e:
    print("normal equations failed:", type(e).__name__)
PY
```

定位顺序建议：**先验数据**（shape、dtype、NaN/Inf、量纲）→ **再看分解**（重构误差、正交性、奇异值谱）→ **再看截断**（k、能量、误差、存储）→ **最后看下游**（PCA/推荐/压缩指标）。遇到“结果不稳定”时，先区分是奇异值太小、间隙太小，还是阈值/符号约定问题；不要把“数值秩”当成数学秩。

### 工程实践建议

- **统一 `full_matrices=False`**：数据场景几乎总用 thin SVD；只要奇异值用 `compute_uv=False`；千万级矩阵先上随机化/`svds`。
- **不要用 `eig(A.T @ A)`**：需要奇异值时直接 `svd`；需要 PCA 时对中心化数据做 SVD，避免构造协方差。
- **先清洗再分解**：NaN/Inf、常数列、量纲差异先处理；在数据入口做校验与告警。
- **记录奇异值谱/能量/阈值**：把 k、能量比例、相对误差、条件数、rank 写进日志或模型卡；下游排查有据可依。
- **选择 k 用验证集**：能量/肘部是起点，最终看重构误差、下游任务指标与存储预算；不要只追求训练误差最小。
- **固定符号与随机种子**：跨运行要比较结果时规范化奇异向量符号；随机化 SVD 要固定种子与记录参数。
- **缺失值不要填零**：推荐、传感器等场景用掩码/补全；评估时区分观测/缺失位置。
- **小矩阵也用库**：手写 SVD 只适合教学；生产用 LAPACK/NumPy/SciPy/PyTorch 的实现，并在关键路径加断言测试。

## 实战小任务

**任务：SVD 图像压缩——为 64×64 合成图选择 k，产出“能量 / 存储 / 误差”三张表**（约 20–30 分钟）

**目标**：对一张合成灰度图做 SVD，扫描 k；按“保留 99% 能量”和“存储不超过 15%”两种预算分别选 k；保存原图与重建图的 PGM 文件，肉眼对比；解释为什么 k 继续增大收益递减。

**步骤**：

1. 新建 `svd_compress.py`，写入下面代码（只用 NumPy；PGM 用 8 位灰度，纯标准库写入）。
2. 运行 `python svd_compress.py`，记录奇异值、能量比例、误差/存储表。
3. 按“99% 能量”选 k，按“存储 ≤ 15%”选 k，比较两个 k 的误差与主观效果。
4. 用看图软件打开 `orig.pgm` 与 `k4.pgm`（或转成 PNG），比较哪些结构被保留、哪些纹理被抹掉。
5. 回答：如果只能存 1000 个数，k 最大是多少？此时相对误差大约多少？（提示：`k*(64+64+1) ≤ 1000`。）

```python
import numpy as np

rng = np.random.default_rng(42)
m = n = 64
u = np.linspace(0.0, 1.0, m)[:, None]
v = np.linspace(0.0, 1.0, n)[None, :]
checker = ((np.arange(m)[:, None] + np.arange(n)[None, :]) % 2).astype(float)
img = (0.6 * np.sin(3 * np.pi * u) * np.cos(2 * np.pi * v)
       + 0.4 * (u + v) + 0.25 * checker + 0.2 * np.cos(2 * np.pi * u))
img = img + 0.02 * rng.normal(size=(m, n))

U, s, Vt = np.linalg.svd(img, full_matrices=False)
energy = np.cumsum(s**2) / np.sum(s**2)
print("s[:4] =", np.round(s[:4], 2), " energy[:4] =", np.round(energy[:4], 4))


def reconstruct(k):
    return U[:, :k] @ np.diag(s[:k]) @ Vt[:k]


for k in (1, 2, 4, 8, 16, 32):
    Ak = reconstruct(k)
    rel = np.linalg.norm(img - Ak, "fro") / np.linalg.norm(img, "fro")
    ratio = k * (m + n + 1) / (m * n)
    print(f"k={k:2d}: rel_err={rel:.4f}, storage={ratio * 100:.1f}%")

k_95 = int(np.searchsorted(energy, 0.95) + 1)
k_99 = int(np.searchsorted(energy, 0.99) + 1)
k_999 = int(np.searchsorted(energy, 0.999) + 1)
print(f"k(95% energy)={k_95}, k(99%)={k_99}, k(99.9%)={k_999}")


def save_pgm(path, arr):
    """写 8 位 PGM（P5）；先把数值线性映射到 0..255，仅用于肉眼对比。"""
    lo, hi = float(arr.min()), float(arr.max())
    q = np.round((arr - lo) / (hi - lo) * 255).astype(np.uint8)
    with open(path, "wb") as f:
        f.write(f"P5\n{arr.shape[1]} {arr.shape[0]}\n255\n".encode("ascii"))
        f.write(q.tobytes())


save_pgm("orig.pgm", img)
save_pgm("k4.pgm", reconstruct(k_999))
print("saved orig.pgm, k4.pgm")
```

**预期输出**：

```text
s[:4] = [38.05 16.32  8.02  2.09]  energy[:4] = [0.8116 0.9607 0.9968 0.9992]
k= 1: rel_err=0.4341, storage=3.1%
k= 2: rel_err=0.1981, storage=6.3%
k= 4: rel_err=0.0283, storage=12.6%
k= 8: rel_err=0.0250, storage=25.2%
k=16: rel_err=0.0192, storage=50.4%
k=32: rel_err=0.0100, storage=100.8%
k(95% energy)=2, k(99%)=3, k(99.9%)=4
saved orig.pgm, k4.pgm
```

**验收标准**：

- 奇异值前 4 个约为 38.05、16.32、8.02、2.09，k=4 能量 ≥ 99.9%；
- k=4 的存储占比为 12.6%，相对误差约 2.83%；k=32 存储 100.8%、误差约 1.00%，能解释“收益递减”；
- 按 99% 能量选 k=3、按 99.9% 能量选 k=4；若存储预算 15%，k=4 满足而 k=8 不满足；
- `orig.pgm` 与 `k4.pgm` 均生成（P5 头 + 4096 字节像素，共 4109 字节），能看出主要结构保留、噪声纹理被抹平；
- 能回答：1000 个数最多 k=7（7×129=903；8×129=1032>1000），k=7 的相对误差介于 k=4 的 2.83% 与 k=8 的 2.50% 之间（约 2.5%–2.6%）。

**可选扩展**：

1. 用 Pillow 读一张真实灰度图（`Image.open(path).convert("L")`，转 NumPy 数组），比较自然图像与合成图的奇异值衰减速度，记录前三阶能量。
2. 给图像加不同强度的高斯噪声，扫描 k，画“k—重构误差”曲线，观察噪声水平与最优 k 的关系；用 `scipy.ndimage` 或简单高斯模糊做对照。
3. 不用完整 SVD，改用随机化 SVD 或 `scipy.sparse.linalg.svds` 求前 k 个，比较耗时与误差（大图才明显）。
4. 把 U、s、Vt 存成 float32 / float16，比较文件大小与重构误差，理解“存储压缩”还受数值精度影响。

## 本章小结

- 任意 m×n 矩阵有 SVD：A = UΣVᵀ；U 前 r 列、V 前 r 列分别给列空间与行空间，其余给左右零空间；几何上是旋转-拉伸-旋转。
- σᵢ² 是 AᵀA 与 AAᵀ 的非零特征值；`A vᵢ = σᵢ uᵢ`；手算可由 AᵀA 推导，数值计算直接 `svd`。
- Eckart–Young：A_k = Σ_{i≤k} σᵢuᵢvᵢᵀ 是最优秩 k 近似；谱误差 σ_{k+1}，Frobenius 误差是尾部奇异值平方和开方，能量比例为前 k 个平方和占比。
- 截断 SVD 压缩把存储从 mn 降到 k(m+n+1)；64×64 合成图在 k=4 时以 12.6% 存储换 2.83% 相对误差，继续增大 k 收益递减。
- 伪逆 A⁺ = VΣ⁺Uᵀ 给最小范数最小二乘解；小奇异值放大噪声，截断 SVD/Tikhonov 是正则化；条件数 σ₁/σ_r，数值秩依赖阈值；PCA 是中心化数据的 SVD。
- 遇到问题先查：shape/dtype/NaN → 奇异值谱与条件数 → 重构/正交性 → `full_matrices` 与内存 → k/能量/存储 → 下游指标；符号与重奇异值不要逐个比较向量。

## 动手练习与思考题

**练习 1**：对 `A = [[2, 2], [-1, 1]]`，求 AᵀA 的特征值与特征向量，进而求奇异值、U、V 与 Σ，并验证 `A = UΣVᵀ`。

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
=\begin{bmatrix}1\\0\end{bmatrix},\qquad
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

注意 A 不是对称矩阵，U ≠ V；U 含一个反射，V 也是反射，二者复合后 A 的行列式为 4 > 0，定向保持不变。这个例子说明：SVD 的 U、V 可以同时包含旋转与反射，不能简单理解成“只有旋转”。

```python
import numpy as np
# 对称矩阵：特征值即奇异值；U、V 只差符号
A = np.array([[2., 2.], [-1., 1.]])
U, s, Vt = np.linalg.svd(A)
print("singular values:", s)
print("U:\n", np.round(U, 4), "\nVt:\n", np.round(Vt, 4))
print("recon:", f"{np.abs(U @ np.diag(s) @ Vt - A).max():.2e}")
```

</details>

**练习 2**：设 `A = [[2, 1], [1, 2]]`。求其奇异值，构造最优秩 1 近似 A₁，计算 `‖A − A₁‖₂`、`‖A − A₁‖_F` 与能量比例 η₁，并解释 A₁ 的几何意义。

<details>
<summary>参考答案与解题思路</summary>

A 是实对称矩阵，特征值为 3 与 1，对应单位特征向量 $\mathbf{u}_1=\mathbf{v}_1=\frac{1}{\sqrt2}(1,1)^T$、$\mathbf{u}_2=\mathbf{v}_2=\frac{1}{\sqrt2}(1,-1)^T$，奇异值就是 3、1。于是

$$
A_1=3\mathbf{u}_1\mathbf{u}_1^T
=3\cdot\frac12\begin{bmatrix}1&1\\1&1\end{bmatrix}
=\begin{bmatrix}1.5&1.5\\1.5&1.5\end{bmatrix}
$$

残差

$$
A-A_1=\begin{bmatrix}0.5&-0.5\\-0.5&0.5\end{bmatrix}
$$

其两个奇异值为 1 与 0（秩 1，对称，特征值 1、0），故 $\|A-A_1\|_2=1=\sigma_2$，$\|A-A_1\|_F=\sqrt{1^2+0^2}=1$，能量比例 $\eta_1=3^2/(3^2+1^2)=9/10=90\%$。

几何上，A₁ 把整个平面沿 (1, 1) 方向拉伸 3 倍，而把所有垂直于 (1, 1) 的方向压成零——它是秩 1 变换，像空间是直线 y = x。A 本来沿 (1, −1) 方向还保留 1 倍伸缩，A₁ 丢掉了这个方向，所以残差恰好反映“被丢弃的 1 倍伸缩”。这也说明最优秩 1 近似不是“随便选一个方向投影”，而是保留最大奇异值对应的方向。

```python
import numpy as np
# 秩 1 近似：只保留最大奇异值对应的方向
A = np.array([[2., 1.], [1., 2.]])
w, Q = np.linalg.eigh(A)
u1 = Q[:, -1]
A1 = w[-1] * np.outer(u1, u1)
print("A1:\n", np.round(A1, 4))
print("errors:", np.linalg.norm(A - A1, 2), np.linalg.norm(A - A1, "fro"))
```

</details>

**练习 3**：设 `B = [[1, 2], [2, 4]]`，b = (3, 6)。求 B 的 SVD、伪逆 B⁺、最小范数解 x = B⁺b，以及方程 Bx = b 的通解；验证 x 与零空间正交，并说明其范数最小。

<details>
<summary>参考答案与解题思路</summary>

BᵀB = [[5, 10], [10, 20]]，特征值为 25、0，故奇异值 5、0。v₁ = (1, 2)/√5，u₁ = Bv₁/5 = (1, 2)/√5。取 v₂ = (2, −1)/√5、u₂ = (2, −1)/√5，则

$$
B=5\mathbf{u}_1\mathbf{v}_1^T,\qquad
B^+=\frac15\mathbf{v}_1\mathbf{u}_1^T=\frac1{25}\begin{bmatrix}1&2\\2&4\end{bmatrix}
$$

于是

$$
\mathbf{x}=B^+\mathbf{b}=\frac1{25}\begin{bmatrix}1&2\\2&4\end{bmatrix}\begin{bmatrix}3\\6\end{bmatrix}=\begin{bmatrix}0.6\\1.2\end{bmatrix}
$$

验证 $B\mathbf{x}=(3,6)^T$。零空间由 (2, −1) 张成（因为 B(2, −1)ᵀ = (0, 0)ᵀ），通解为

$$
\mathbf{x}(t)=\begin{bmatrix}0.6\\1.2\end{bmatrix}+t\begin{bmatrix}2\\-1\end{bmatrix}
$$

最小范数解 x 满足 x ⟂ (2, −1)：0.6·2 + 1.2·(−1) = 0。对任意 t，由勾股定理

$$
\|\mathbf{x}(t)\|_2^2=\|\mathbf{x}\|_2^2+t^2\|(2,-1)\|_2^2\ge\|\mathbf{x}\|_2^2
$$

等号仅在 t = 0 处成立，所以 x = (0.6, 1.2) 是唯一最小范数解，范数为 √1.8 ≈ 1.342。这也印证了 A⁺b 落在行空间 C(Aᵀ) = span{(1, 2)} 中。

</details>

**练习 4（思考题）**：

1. 设 `S = diag(1, 10⁻⁶)`。写出奇异值与条件数；分别按默认阈值与阈值 10⁻⁵ 判断数值秩，并解释差异。
2. 设 X 是 n×d 矩阵且已按列中心化，SVD 为 X = UΣVᵀ。证明协方差矩阵 `S = XᵀX/(n−1)` 的特征值为 σᵢ²/(n−1)，特征向量为 V 的列；并说明为什么直接对 X 做 SVD 比对 S 求特征值更稳定。

<details>
<summary>参考答案与解题思路</summary>

**第 1 问**：S 的奇异值为 1 与 10⁻⁶，条件数 κ(S) = 1/10⁻⁶ = 10⁶。默认阈值约为 max(m, n)·ε·σ₁ ≈ 2 × 2.2 × 10⁻¹⁶ = 4.4 × 10⁻¹⁶，10⁻⁶ 远大于它，所以默认数值秩为 2。若取阈值 10⁻⁵，则 10⁻⁶ < 10⁻⁵，该奇异值被视为数值零，数值秩为 1。差异来自“多大算小”的业务判断：默认阈值只排除浮点舍入级别，而 10⁻⁵ 的阈值把“虽然非零但在当前精度/问题中无意义”的方向也截断掉。因此报告秩时必须说明阈值或直接展示奇异值谱。

**第 2 问**：由 X = UΣVᵀ 且 VᵀV = I，

$$
X^TX=V\Sigma^TU^TU\Sigma V^T=V\Sigma^2V^T
$$

两边乘 1/(n−1) 得

$$
S=\frac{1}{n-1}X^TX=V\frac{\Sigma^2}{n-1}V^T
$$

其中 Σ²/(n−1) 是对角矩阵，对角元为 σᵢ²/(n−1)；V 是正交矩阵。这正是 S 的特征分解，因此特征值为 σᵢ²/(n−1)、特征向量为 V 的列。

稳定性方面：S 的条件数是 κ(S) = σ₁²/σ_d² = κ(X)²。当 X 病态时，构造 S 再求特征值会平方条件数，小方差方向容易淹没在舍入误差中；而直接对中心化矩阵 X 做 SVD，只需要处理 κ(X)，且 SVD 算法（双对角化 + QR/Jacobi）不显式形成 XᵀX，因此更稳定。另外，当 d ≫ n 时，S 是 d×d 大矩阵，而 X 只有 n×d；对偶技巧或直接 SVD 都能避免构造巨大的 S。

</details>
