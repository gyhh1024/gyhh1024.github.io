---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 8
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 08 · PCA、二次型与 Transformer 的矩阵视角
summary: 从协方差矩阵与最大方差推导 PCA，讲清白化与 SVD 的关系，延伸至二次型、正定矩阵，并用矩阵视角解读注意力机制与推荐系统。
---

## 本章目标与前置知识

前七章依次建立了向量空间、矩阵变换、四个子空间、行列式、特征值、正交投影与 SVD。本章把这些工具放回真实的数据与模型场景：**PCA** 用协方差矩阵寻找方差最大的方向；**二次型与 Cholesky 分解**描述椭球、正定性与多元高斯；**注意力机制**用 $QK^T$、softmax 与加权求和聚合上下文；**推荐系统**用低秩分解补齐缺失评分。它们底层都是同一组对象——矩阵、正交基、特征值/奇异值与低秩近似。

本章先由协方差矩阵推导 PCA 的两种等价形式，讨论中心化、标准化、白化与 SVD 的关系，并整理 `scikit-learn` 的实践要点；随后回到二次型、正定矩阵与 Cholesky 分解，最后用矩阵形状与秩的视角拆解注意力机制、KV Cache 与推荐系统。所有算例都配有可运行代码与预期输出。

前置知识：第 5 章的特征值、谱定理与正定矩阵；第 6 章的投影与最小二乘；第 7 章的 SVD、低秩近似与条件数。

读完本章你应当能够：

- 由中心化数据计算协方差矩阵，并用最大方差与最小重构误差推导 PCA，计算主成分、得分与解释方差比例。
- 说明中心化、标准化、PCA 白化与 ZCA 白化的区别，避开数据泄漏与量纲陷阱。
- 证明 PCA 与中心化数据 SVD 的等价性，正确使用 `sklearn` 的 `PCA`、`StandardScaler` 与 `TruncatedSVD`。
- 用二次型、顺序主子式与 Cholesky 分解判断正定性、求解线性方程组与采样多元高斯。
- 写出注意力机制的矩阵公式，解释低秩、因果掩码、KV Cache 与线性注意力的关系。
- 用低秩矩阵分解处理推荐系统的缺失评分，理解矩阵补全的基本假设与局限。

## 协方差矩阵与相关矩阵

设数据矩阵 $X\in\mathbb{R}^{n\times d}$，$n$ 是样本数、$d$ 是特征数，第 $i$ 行 $\mathbf{x}_i^T$ 是一个样本。先按列求均值

$$
\bar{\mathbf{x}}=\frac1n\sum_{i=1}^{n}\mathbf{x}_i
$$

并中心化 $X_c=X-\mathbf{1}\bar{\mathbf{x}}^T$。样本协方差矩阵定义为

$$
S=\frac{1}{n-1}X_c^TX_c=\frac{1}{n-1}\sum_{i=1}^{n}(\mathbf{x}_i-\bar{\mathbf{x}})(\mathbf{x}_i-\bar{\mathbf{x}})^T
$$

其对角元 $S_{jj}$ 是第 $j$ 个特征的样本方差，非对角元 $S_{jk}$ 是第 $j$ 与第 $k$ 个特征的样本协方差；分母用 $n-1$ 是为了无偏估计（总体协方差用 $n$）。$S$ 是对称半正定矩阵：对任意 $\mathbf{w}\in\mathbb{R}^d$，

$$
\mathbf{w}^TS\mathbf{w}=\frac{1}{n-1}\sum_{i=1}^{n}\big(\mathbf{w}^T(\mathbf{x}_i-\bar{\mathbf{x}})\big)^2\ge 0
$$

几何上，$\mathbf{w}^TS\mathbf{w}$ 正是数据在方向 $\mathbf{w}$ 上投影后的方差（若 $\|\mathbf{w}\|=1$）。这说明协方差矩阵不仅描述各特征的波动，还编码了**所有方向上的方差**；PCA 的全部秘密就在于找到让这个二次型最大的方向。

**相关矩阵**把协方差按标准差归一化：

$$
R_{jk}=\frac{S_{jk}}{\sqrt{S_{jj}S_{kk}}}
$$

对角元全为 $1$，非对角元落在 $[-1,1]$。协方差依赖量纲（把身高从米改成厘米，对应元素放大 $100$ 倍），相关系数则无量纲。因此当特征单位不同或数值范围差异大时，直接对协方差做 PCA 会被大方差特征主导；这时应先标准化，等价于对相关矩阵做 PCA。

**算例**：四个二维样本 $(1,1)$、$(2,3)$、$(3,2)$、$(4,4)$。均值为 $(2.5,2.5)$，中心化后为 $(-1.5,-1.5)$、$(-0.5,0.5)$、$(0.5,-0.5)$、$(1.5,1.5)$。于是

$$
S=\frac13\begin{bmatrix}5&4\\4&5\end{bmatrix}
=\begin{bmatrix}5/3&4/3\\4/3&5/3\end{bmatrix}
$$

两个特征的方差都是 $5/3$，协方差 $4/3$，相关系数为 $\dfrac{4/3}{5/3}=0.8$。$S$ 的特征值是 $3$ 与 $1/3$，特征向量是 $\frac{1}{\sqrt2}(1,1)^T$ 与 $\frac{1}{\sqrt2}(1,-1)^T$：数据沿“同涨同跌”的对角线方向方差大，沿反对角线方向方差小，这正是下一节要提取的结构。

## PCA 的两种推导

**视角一：最大方差。** 我们想找一个单位方向 $\mathbf{w}$（$\|\mathbf{w}\|=1$），使投影后的方差 $\mathbf{w}^TS\mathbf{w}$ 最大。用拉格朗日乘子：

$$
\mathcal{L}(\mathbf{w},\lambda)=\mathbf{w}^TS\mathbf{w}-\lambda(\mathbf{w}^T\mathbf{w}-1)
$$

对 $\mathbf{w}$ 求导并令其为零：

$$
2S\mathbf{w}-2\lambda\mathbf{w}=\mathbf{0}\implies S\mathbf{w}=\lambda\mathbf{w}
$$

所以极值方向必须是 $S$ 的特征向量，$\lambda$ 是对应特征值；由于 $S$ 实对称半正定，$S=V\Lambda V^T$，$\lambda_1\ge\cdots\ge\lambda_d\ge 0$。最大方差方向是 $\lambda_1$ 对应的单位特征向量 $\mathbf{v}_1$，最大方差为 $\lambda_1$；后续主成分依次在与前面所有特征向量正交的方向上最大化，前 $k$ 个累计解释方差为 $\sum_{i\le k}\lambda_i$。

**视角二：最小重构误差。** 用秩 $k$ 的线性子空间近似中心化数据：在每个样本上，用投影 $\mathbf{x}_i-\bar{\mathbf{x}}\approx V_kV_k^T(\mathbf{x}_i-\bar{\mathbf{x}})$ 重构，最小化平方误差

$$
\min_{V_k^TV_k=I_k}\sum_{i=1}^{n}\big\|(\mathbf{x}_i-\bar{\mathbf{x}})-V_kV_k^T(\mathbf{x}_i-\bar{\mathbf{x}})\big\|_2^2
$$

把 $X_c=U\Sigma V^T$，投影到 $V_k$ 的平方误差等于被丢弃的奇异值能量 $\sum_{j>k}\sigma_j^2$；由 $\sigma_j^2=(n-1)\lambda_j$，最小化重构误差等价于最大化 $\sum_{j\le k}\lambda_j$，最优子空间仍由前 $k$ 个特征向量张成。两种视角给出相同的主成分。

**PCA 步骤**：

1. 按列中心化 $X_c$（必要时先标准化）；
2. 计算协方差矩阵 $S=\frac{1}{n-1}X_c^TX_c$ 的特征分解，或直接对 $X_c$ 做 SVD；
3. 按特征值从大到小排列，取前 $k$ 个特征向量组成 $V_k$；
4. 得分（主成分坐标）为 $Z=X_cV_k$，重构为 $\hat X=\mathbf{1}\bar{\mathbf x}^T+ZV_k^T$；
5. 用解释方差比例 $\lambda_i/\sum_j\lambda_j$（等价于 $\sigma_i^2/\sum_j\sigma_j^2$）选择 $k$。

**手算算例**：沿用四个样本。$S$ 的特征值为 $3$ 与 $1/3$，故

$$
\text{PC1 方向}=\frac{1}{\sqrt2}\begin{bmatrix}1\\1\end{bmatrix},\quad
\text{解释方差}=\frac{3}{3+1/3}=90\%
$$

$$
\text{PC2 方向}=\frac{1}{\sqrt2}\begin{bmatrix}1\\-1\end{bmatrix},\quad
\text{解释方差}=10\%
$$

得分 $Z=X_cV$ 为

$$
Z=\begin{bmatrix}-2.1213&0\\0&0.7071\\0&-0.7071\\2.1213&0\end{bmatrix}
$$

只保留 PC1 时，$(1,1)$ 与 $(4,4)$ 恰在对角线上，重构不变；$(2,3)$、$(3,2)$ 被投到均值 $(2.5,2.5)$，残差平方和 $0.5+0.5=1=(n-1)\lambda_2$，与最小重构误差的结论一致。

```svg
<!-- caption: 图 8-1：PCA 的几何——四个样本沿 y=x 方向方差最大；PC1 解释 90% 方差，PC2 解释 10%，投影残差与 PC1 正交 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="k1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="k1-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="k1-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="k1-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">PCA：旋转坐标轴到方差最大的方向（4 个样本，2 个特征）</text>

  <!-- 左：散点与主轴 -->
  <rect x="25" y="48" width="470" height="296" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <line x1="60" y1="305" x2="486" y2="305" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#k1-ink)"/>
  <line x1="90" y1="330" x2="90" y2="70" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#k1-ink)"/>
  <g font-size="10" fill="var(--svg-muted)">
    <text x="90" y="320" text-anchor="middle">0</text>
    <text x="175" y="320" text-anchor="middle">1</text>
    <text x="260" y="320" text-anchor="middle">2</text>
    <text x="345" y="320" text-anchor="middle">3</text>
    <text x="430" y="320" text-anchor="middle">4</text>
    <text x="80" y="309" text-anchor="end">0</text>
    <text x="80" y="254" text-anchor="end">1</text>
    <text x="80" y="199" text-anchor="end">2</text>
    <text x="80" y="144" text-anchor="end">3</text>
    <text x="80" y="89" text-anchor="end">4</text>
  </g>
  <text x="476" y="298" font-size="10" fill="var(--svg-ink)" text-anchor="end">x1</text>
  <text x="76" y="66" font-size="10" fill="var(--svg-ink)" text-anchor="end">x2</text>

  <!-- 主轴：PC1 (1,1)，PC2 (1,-1)，过均值 (2.5,2.5) -->
  <line x1="150" y1="266" x2="455" y2="69" stroke="var(--svg-green)" stroke-width="7" opacity="0.13"/>
  <line x1="150" y1="266" x2="455" y2="69" stroke="var(--svg-green)" stroke-width="1.6" stroke-dasharray="6,4"/>
  <line x1="150" y1="69" x2="455" y2="266" stroke="var(--svg-teal)" stroke-width="7" opacity="0.12"/>
  <line x1="150" y1="69" x2="455" y2="266" stroke="var(--svg-teal)" stroke-width="1.6" stroke-dasharray="6,4"/>

  <!-- 残差：p2、p3 投影到均值 -->
  <line x1="260" y1="140" x2="302.5" y2="167.5" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3"/>
  <line x1="345" y1="195" x2="302.5" y2="167.5" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4,3"/>

  <!-- 数据点 -->
  <circle cx="175" cy="250" r="5" fill="var(--svg-accent)"/>
  <circle cx="260" cy="140" r="5" fill="var(--svg-accent)"/>
  <circle cx="345" cy="195" r="5" fill="var(--svg-accent)"/>
  <circle cx="430" cy="85" r="5" fill="var(--svg-accent)"/>
  <!-- 均值 -->
  <path d="M 302.5 160 L 310 167.5 L 302.5 175 L 295 167.5 Z" fill="var(--svg-ink)"/>
  <text x="314" y="166" font-size="10" fill="var(--svg-ink)" text-anchor="start">均值 (2.5, 2.5)</text>
  <text x="440" y="74" font-size="10" font-weight="bold" fill="var(--svg-green)" text-anchor="end">PC1：90% 方差</text>
  <text x="440" y="282" font-size="10" font-weight="bold" fill="var(--svg-teal)" text-anchor="end">PC2：10% 方差</text>
  <text x="245" y="128" font-size="10" fill="var(--svg-rose)" text-anchor="end">残差</text>
  <text x="190" y="268" font-size="10" fill="var(--svg-muted)" text-anchor="start">(1,1)</text>
  <text x="270" y="132" font-size="10" fill="var(--svg-muted)" text-anchor="start">(2,3)</text>
  <text x="354" y="190" font-size="10" fill="var(--svg-muted)" text-anchor="start">(3,2)</text>
  <text x="438" y="100" font-size="10" fill="var(--svg-muted)" text-anchor="start">(4,4)</text>

  <!-- 右：卡片 -->
  <rect x="510" y="48" width="265" height="296" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="642" y="72" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">协方差矩阵与谱分解</text>
  <rect x="525" y="86" width="235" height="48" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="642" y="105" font-size="10" fill="var(--svg-ink)" text-anchor="middle">S = (1/3) [[5, 4], [4, 5]]</text>
  <text x="642" y="123" font-size="10" fill="var(--svg-ink)" text-anchor="middle">λ1 = 3，λ2 = 1/3</text>
  <rect x="525" y="146" width="235" height="48" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="642" y="165" font-size="10" fill="var(--svg-ink)" text-anchor="middle">PC1 = (1, 1)/√2：90%</text>
  <text x="642" y="183" font-size="10" fill="var(--svg-ink)" text-anchor="middle">PC2 = (1, −1)/√2：10%</text>
  <text x="525" y="220" font-size="10" fill="var(--svg-ink)" text-anchor="start">得分 PC1 = (−2.12, 0, 0, 2.12)</text>
  <text x="525" y="242" font-size="10" fill="var(--svg-ink)" text-anchor="start">只用 PC1 重构：SSE = 1 = 3 × λ2</text>
  <text x="525" y="264" font-size="10" fill="var(--svg-muted)" text-anchor="start">≈ 特征值 = 主成分方差</text>
  <text x="525" y="292" font-size="10" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">PCA = 中心化数据的 SVD</text>
  <text x="525" y="314" font-size="10" fill="var(--svg-muted)" text-anchor="start">最大方差 ⇔ 最小重构误差</text>
</svg>
```

> [!NOTE]
> PCA 是**无监督、线性**方法：它只关心方差，不利用标签；主成分方向是原始特征的线性组合；不同主成分正交，但未必可解释。符号也有歧义：把某个特征向量乘以 $-1$，方差与子空间不变，但得分与载荷同时变号，这是正常现象，不应据此认为两次运行结果不一致。

## 中心化、标准化与白化

**中心化是强制的。** 不做中心化时，第一主成分会指向均值方向，数据的位置被误当成方差。`PCA` 默认中心化，而 `TruncatedSVD` 不会；若直接对原始 $X$ 做 SVD，得到的也不是中心化后的 PCA。

**标准化按需进行。** 量纲不同或数值范围差异大时，方差大的特征会主导协方差矩阵。把每个特征减均值再除以标准差（z-score），等价于用相关矩阵代替协方差矩阵做 PCA。量纲相同、量级相近时可以只中心化，以保留原始方差信息。

**量纲实验**：把第二个特征放大 $100$ 倍，协方差变为

$$
S'=\begin{bmatrix}16666.67&133.33\\133.33&1.67\end{bmatrix}
$$

第一主成分几乎就是 $x_1$ 轴，解释比例高达 $99.9964\%$，真实的 $90\%/10\%$ 结构被掩盖；先标准化后比例恢复为 $90\%/10\%$。

**白化（whitening）** 要求变换后各特征方差为 $1$ 且彼此不相关。设 $S=V\Lambda V^T$，定义 PCA 白化

$$
Z=X_cV\Lambda^{-1/2}
$$

则

$$
\operatorname{Cov}(Z)=\frac{1}{n-1}Z^TZ=\Lambda^{-1/2}V^T\big[(n-1)S\big]V\Lambda^{-1/2}=I
$$

顺序是：先中心化，再旋转到主成分坐标，最后除以 $\sqrt{\lambda_i}$。**ZCA 白化** $Z_{\mathrm{ZCA}}=X_cV\Lambda^{-1/2}V^T$ 再旋转回原坐标系，结果在欧氏距离上更接近原数据，常用于图像预处理；小 $\lambda_i$ 会放大噪声，实际中加 $\lambda_i+\varepsilon$ 或截断小主成分。

**关系速记**：标准化只做逐特征缩放，不消除特征间相关；PCA 只旋转；PCA 白化旋转 + 缩放；ZCA 白化再旋回原坐标；Cholesky 白化用 $Z=L^{-1}X_c^T$，不旋转也不按方差排序。

## SVD 与 PCA 的等价性

前面已经从协方差特征分解推导了 PCA。现在换用 SVD，得到完全等价且数值更稳定的计算路径。设 $X_c=U\Sigma V^T$ 是中心化数据矩阵的约化 SVD（$U\in\mathbb{R}^{n\times r}$、$\Sigma\in\mathbb{R}^{r\times r}$、$V\in\mathbb{R}^{d\times r}$）。则

$$
S=\frac{1}{n-1}X_c^TX_c
=\frac{1}{n-1}V\Sigma U^TU\Sigma V^T
=V\frac{\Sigma^2}{n-1}V^T
$$

因此：

- $V$ 的列就是主成分方向（载荷），与 $S$ 的特征向量一致；
- $S$ 的特征值为 $\lambda_i=\sigma_i^2/(n-1)$；
- 得分矩阵为 $Z=X_cV=U\Sigma$，其第 $i$ 列方差为 $\lambda_i$；
- 解释方差比例为 $\sigma_i^2/\sum_j\sigma_j^2$；
- 用前 $k$ 个主成分重构：$\hat X_c=U_k\Sigma_kV_k^T$，误差平方和 $\sum_{i>k}\sigma_i^2$。

这条等价链带来三个好处：无需构造 $d\times d$ 的 $S$，也避免了条件数平方；$d\gg n$ 时可直接对 $X_c$ 做 SVD；PCA 截断到 $k$ 个主成分等价于中心化数据的秩 $k$ 最优近似（第 7 章 Eckart–Young），最佳近似正是 $U_k\Sigma_kV_k^T$。

**`scikit-learn` 实践要点**（本章代码用 NumPy 实现，便于理解每一步；实际项目可直接调用）：

- 流程通常写成 `StandardScaler()` 后接 `PCA(n_components=k, random_state=0)`，用 `fit_transform(X_train)`，测试集只做 `transform`；切勿在全体数据上 `fit` 再切分，否则测试集信息会通过均值、方差与主成分泄漏。
- `PCA` 自动中心化但**不会**自动标准化；量纲不同时先 `StandardScaler`。`TruncatedSVD` 不中心化，适合稀疏矩阵与 TF-IDF；对稠密数据中心化后再用它可近似 PCA。
- `explained_variance_ratio_` 给出解释方差比例；`n_components` 可设为 $0\sim1$ 的小数自动保留指定比例方差；`whiten=True` 执行白化，`inverse_transform` 可重构。
- 主成分符号不确定，`random_state` 只控制随机化求解器的可复现性；`svd_solver` 可选 `full`、`randomized`、`arpack`。离群点会拉偏均值与方差，需先检查或使用稳健 PCA。

## 二次型、正定矩阵与 Cholesky 分解

设 $A$ 是 $d\times d$ 实对称矩阵，二次型 $Q(\mathbf{x})=\mathbf{x}^TA\mathbf{x}$ 可以写成

$$
Q(\mathbf{x})=\sum_{i=1}^{d}a_{ii}x_i^2+2\sum_{i<j}a_{ij}x_ix_j
$$

第 5 章已经证明：$A$ 正定（对任意 $\mathbf{x}\ne\mathbf{0}$ 有 $\mathbf{x}^TA\mathbf{x}>0$）当且仅当所有特征值为正，也当且仅当所有顺序主子式为正（Sylvester 判据）。正定二次型的等值面 $\mathbf{x}^TA\mathbf{x}=1$ 是椭球；令 $A=Q\Lambda Q^T$、$\mathbf{y}=Q^T\mathbf{x}$，则 $\sum_i\lambda_i y_i^2=1$，半轴长度为 $1/\sqrt{\lambda_i}$。协方差矩阵 $S$ 总是半正定；若数据张满 $d$ 维且 $n>d$，则 $S$ 正定。多元高斯分布的密度中出现

$$
(\mathbf{x}-\boldsymbol{\mu})^T\Sigma^{-1}(\mathbf{x}-\boldsymbol{\mu})
$$

即 Mahalanobis 距离的平方，它的等值面也是由 $\Sigma$ 决定的椭球；$\Sigma$ 正定时，这个距离才良定义。

**Cholesky 分解**：若 $A$ 正定，则存在唯一的下三角矩阵 $L$（对角元为正），使

$$
A=LL^T
$$

这就是把正定矩阵“开平方”的三角版本。计算按列进行：

$$
L_{jj}=\sqrt{A_{jj}-\sum_{k=1}^{j-1}L_{jk}^2},\qquad
L_{ij}=\frac{A_{ij}-\sum_{k=1}^{j-1}L_{ik}L_{jk}}{L_{jj}}\quad(i>j)
$$

一旦得到 $L$，解 $A\mathbf{x}=\mathbf{b}$ 化为两次三角求解：$L\mathbf{y}=\mathbf{b}$，再 $L^T\mathbf{x}=\mathbf{y}$，运算量约为 $\frac13n^3$（只需算半个矩阵），比 LU 分解更省。Cholesky 还用于：

- **多元高斯采样**：若 $\mathbf{z}\sim\mathcal{N}(\mathbf{0},I)$，则 $\mathbf{x}=\boldsymbol{\mu}+L\mathbf{z}$ 的协方差为 $LL^T=\Sigma$；
- **白化**：$L^{-1}(\mathbf{x}-\boldsymbol{\mu})$ 的协方差为单位阵；
- **对数行列式**：$\log\det A=2\sum_i\log L_{ii}$，常用于高斯似然与变分推断；
- **最小二乘**：当 $A^TA$ 正定时，可用 Cholesky 解正规方程，速度快但同样受条件数平方影响，病态时仍应使用 QR。

**算例**：取

$$
A=\begin{bmatrix}4&2&2\\2&5&1\\2&1&6\end{bmatrix}
$$

顺序主子式为 $4$、$16$、$80$，全正，故正定。按公式计算：

$$
L=\begin{bmatrix}2&0&0\\1&2&0\\1&0&\sqrt5\end{bmatrix}
$$

验证 $LL^T=\begin{bmatrix}4&2&2\\2&5&1\\2&1&6\end{bmatrix}=A$。解 $A\mathbf{x}=(1,2,3)^T$：前代 $L\mathbf{y}=\mathbf{b}$ 得 $\mathbf{y}=(0.5,0.75,1.1180)^T$，回代 $L^T\mathbf{x}=\mathbf{y}$ 得 $\mathbf{x}=(-0.1875,0.375,0.5)^T$，代回残差为零。注意 $L$ 的结构与 PCA 的 $V\Lambda^{1/2}$ 完全不同：Cholesky 不旋转坐标轴，只做三角变换；它给出的白化保留坐标系，而 PCA 白化会旋转到主成分方向。

## 注意力机制的矩阵视角

Transformer 的核心是**缩放点积注意力**。设输入序列矩阵 $X\in\mathbb{R}^{n\times d}$（$n$ 个 token，每个是 $d$ 维向量），通过三个可学习矩阵投影：

$$
Q=XW_Q,\qquad K=XW_K,\qquad V=XW_V
$$

其中 $Q\in\mathbb{R}^{n\times d_k}$ 是查询（query），$K\in\mathbb{R}^{n\times d_k}$ 是键（key），$V\in\mathbb{R}^{n\times d_v}$ 是值（value）。注意力分数与权重为

$$
S=\frac{QK^T}{\sqrt{d_k}}\in\mathbb{R}^{n\times n},\qquad
A=\operatorname{softmax}(S)\in\mathbb{R}^{n\times n},\qquad
O=AV\in\mathbb{R}^{n\times d_v}
$$

softmax 按**行**进行：$A_{ij}=\dfrac{\exp(S_{ij})}{\sum_{l=1}^{n}\exp(S_{il})}$，所以每一行都是概率分布，$A\mathbf{1}=\mathbf{1}$（行随机矩阵）。第 $i$ 个输出向量为

$$
\mathbf{o}_i=\sum_{j=1}^{n}A_{ij}\mathbf{v}_j
$$

即值向量的凸组合，权重由查询 $\mathbf{q}_i$ 与所有键 $\mathbf{k}_j$ 的相似度决定。除以 $\sqrt{d_k}$ 防止点积随维度增大、把 softmax 推入饱和区；因果掩码把 $j>i$ 的 $S_{ij}$ 置为 $-\infty$，使第 $i$ 个 token 只能看到自己与之前的 token。

**复杂度**：计算 $QK^T$ 需 $O(n^2d_k)$，softmax 与 $AV$ 同阶，故单层时间与显存随序列长度平方增长；长序列常用 FlashAttention、稀疏/滑动窗口注意力或线性注意力缓解。

**低秩视角**：$S=QK^T/\sqrt{d_k}$ 的秩满足

$$
\operatorname{rank}(S)\le\min(n,d_k)
$$

当 $d_k\ll n$ 时打分矩阵天然低秩。但要注意：**softmax 是逐元素非线性，不保持秩**。$A=D^{-1}\exp(S)$（$D$ 为行和的对角阵）的秩可能远大于 $S$，甚至达到 $n$；例如 $n=4$、$d_k=1$ 时 $S$ 的秩为 $1$，逐行 softmax 后 $A$ 可满秩为 $4$（代码将验证）。因此低秩注意力方法（如 Linformer）通常额外把 $K$、$V$ 投影到 $k\ll n$ 维；线性注意力则把 softmax 换成核特征映射 $\phi$，使

$$
\mathbf{o}_i=\phi(\mathbf{q}_i)^T\sum_{j=1}^{n}\phi(\mathbf{k}_j)\mathbf{v}_j^T
$$

上下文被压缩为 $\sum_j\phi(\mathbf{k}_j)\mathbf{v}_j^T\in\mathbb{R}^{d_k\times d_v}$ 的**低秩摘要**，从而以 $O(n)$ 内存增量计算。代价是表达能力与精确 softmax 不同，需要重新训练或近似。

**KV Cache 的矩阵与低秩解释**：自回归生成时，第 $t$ 步的查询只需要与历史所有键、值交互，而历史 $K$、$V$ 在之后每一步都不变。因此推理框架会缓存每一层、每个头的 $K_{1:t}$ 与 $V_{1:t}$，避免重复计算，这就是 **KV Cache**。其规模为

$$
\text{缓存元素数}=2\times L\times H\times n\times d_k
$$

（系数 $2$ 来自 $K$ 与 $V$；若 $d_v\ne d_k$ 则分别为 $d_k$ 与 $d_v$）。以 $L=32$ 层、$H=32$ 头、$d_k=128$、$n=4096$、fp16（每元素 $2$ 字节）为例：

$$
2\times32\times32\times4096\times128\times2\ \text{字节}=2\ \text{GiB}
$$

如果采用分组查询注意力（GQA），让多个查询头共享 $8$ 组 $K,V$，缓存可降到 $0.5$ GiB。这里的“低秩”有两层含义：其一，$K\in\mathbb{R}^{n\times d_k}$、$V\in\mathbb{R}^{n\times d_v}$ 作为矩阵秩至多为 $d_k$、$d_v$，特征维度可低秩压缩；其二，若线性化 softmax，上下文可由低秩摘要 $K^TV$（$d_k\times d_v$）表示，缓存与序列长度无关。但精确 softmax 的归一化分母 $\sum_j\exp(\mathbf{q}\cdot\mathbf{k}_j)$ 依赖全部 key，因此**不能**仅靠 $K^TV$ 无损替代；实际方案是低秩投影、跨头共享，或像 DeepSeek 的 MLA 那样把 KV 压成低维潜向量再重建——这是在缓存大小与近似误差之间的折中。

```svg
<!-- caption: 图 8-2：注意力矩阵流程——QK^T 打分、逐行 softmax 得到行随机矩阵 A，再对 V 加权求和；S 低秩不代表 A 低秩 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="l1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="l1-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">注意力机制：QK^T 打分 → 逐行 softmax → 对 V 加权求和</text>

  <!-- 顶部流程 -->
  <rect x="35" y="62" width="92" height="64" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="81" y="92" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">X</text>
  <text x="81" y="112" font-size="10" fill="var(--svg-muted)" text-anchor="middle">n × d</text>
  <line x1="127" y1="94" x2="156" y2="94" stroke="var(--svg-amber)" stroke-width="1.8" marker-end="url(#l1-amber)"/>

  <rect x="160" y="55" width="150" height="78" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="169" y="76" font-size="10" fill="var(--svg-ink)" text-anchor="start">Q = X W_Q</text>
  <text x="169" y="96" font-size="10" fill="var(--svg-ink)" text-anchor="start">K = X W_K</text>
  <text x="169" y="116" font-size="10" fill="var(--svg-ink)" text-anchor="start">V = X W_V</text>
  <line x1="310" y1="94" x2="339" y2="94" stroke="var(--svg-amber)" stroke-width="1.8" marker-end="url(#l1-amber)"/>

  <rect x="343" y="62" width="130" height="64" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="408" y="88" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">S = QK^T / √d_k</text>
  <text x="408" y="108" font-size="10" fill="var(--svg-muted)" text-anchor="middle">n × n 打分矩阵</text>
  <line x1="473" y1="94" x2="500" y2="94" stroke="var(--svg-amber)" stroke-width="1.8" marker-end="url(#l1-amber)"/>

  <rect x="504" y="62" width="110" height="64" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="559" y="86" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">A = softmax(S)</text>
  <text x="559" y="106" font-size="10" fill="var(--svg-muted)" text-anchor="middle">逐行归一化</text>
  <line x1="614" y1="94" x2="641" y2="94" stroke="var(--svg-amber)" stroke-width="1.8" marker-end="url(#l1-amber)"/>

  <rect x="645" y="62" width="120" height="64" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="705" y="86" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">O = A V</text>
  <text x="705" y="106" font-size="10" fill="var(--svg-muted)" text-anchor="middle">n × d_v</text>

  <!-- 左下：4×4 注意力矩阵示意 -->
  <text x="132" y="162" font-size="10" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">注意力权重矩阵 A（每行和为 1）</text>
  <g font-size="10" fill="var(--svg-muted)">
    <text x="57" y="196" text-anchor="end">q1</text>
    <text x="57" y="228" text-anchor="end">q2</text>
    <text x="57" y="260" text-anchor="end">q3</text>
    <text x="57" y="292" text-anchor="end">q4</text>
  </g>
  <!-- 行 1 -->
  <rect x="65" y="180" width="32" height="32" fill="var(--svg-accent-soft)"/>
  <rect x="97" y="180" width="32" height="32" fill="var(--svg-teal-soft)"/>
  <rect x="129" y="180" width="32" height="32" fill="var(--svg-teal-soft)"/>
  <rect x="161" y="180" width="32" height="32" fill="var(--svg-surface-alt)"/>
  <!-- 行 2 -->
  <rect x="65" y="212" width="32" height="32" fill="var(--svg-surface-alt)"/>
  <rect x="97" y="212" width="32" height="32" fill="var(--svg-accent-soft)"/>
  <rect x="129" y="212" width="32" height="32" fill="var(--svg-teal-soft)"/>
  <rect x="161" y="212" width="32" height="32" fill="var(--svg-surface-alt)"/>
  <!-- 行 3 -->
  <rect x="65" y="244" width="32" height="32" fill="var(--svg-teal-soft)"/>
  <rect x="97" y="244" width="32" height="32" fill="var(--svg-surface-alt)"/>
  <rect x="129" y="244" width="32" height="32" fill="var(--svg-accent-soft)"/>
  <rect x="161" y="244" width="32" height="32" fill="var(--svg-teal-soft)"/>
  <!-- 行 4 -->
  <rect x="65" y="276" width="32" height="32" fill="var(--svg-surface-alt)"/>
  <rect x="97" y="276" width="32" height="32" fill="var(--svg-surface-alt)"/>
  <rect x="129" y="276" width="32" height="32" fill="var(--svg-teal-soft)"/>
  <rect x="161" y="276" width="32" height="32" fill="var(--svg-accent-soft)"/>
  <g stroke="var(--svg-border)" stroke-width="0.9" fill="none">
    <rect x="65" y="180" width="128" height="128"/>
    <line x1="97" y1="180" x2="97" y2="308"/><line x1="129" y1="180" x2="129" y2="308"/><line x1="161" y1="180" x2="161" y2="308"/>
    <line x1="65" y1="212" x2="193" y2="212"/><line x1="65" y1="244" x2="193" y2="244"/><line x1="65" y1="276" x2="193" y2="276"/>
  </g>
  <g font-size="10" fill="var(--svg-ink)" text-anchor="middle">
    <text x="81" y="200">.50</text><text x="113" y="200">.20</text><text x="145" y="200">.20</text><text x="177" y="200">.10</text>
    <text x="81" y="232">.10</text><text x="113" y="232">.60</text><text x="145" y="232">.20</text><text x="177" y="232">.10</text>
    <text x="81" y="264">.20</text><text x="113" y="264">.10</text><text x="145" y="264">.50</text><text x="177" y="264">.20</text>
    <text x="81" y="296">.10</text><text x="113" y="296">.10</text><text x="145" y="296">.20</text><text x="177" y="296">.60</text>
  </g>
  <g font-size="10" fill="var(--svg-muted)">
    <text x="202" y="200" text-anchor="start">1.0</text>
    <text x="202" y="232" text-anchor="start">1.0</text>
    <text x="202" y="264" text-anchor="start">1.0</text>
    <text x="202" y="296" text-anchor="start">1.0</text>
    <text x="81" y="324" text-anchor="middle">k1</text>
    <text x="113" y="324" text-anchor="middle">k2</text>
    <text x="145" y="324" text-anchor="middle">k3</text>
    <text x="177" y="324" text-anchor="middle">k4</text>
  </g>

  <!-- 右下：说明卡 -->
  <rect x="250" y="165" width="520" height="172" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="264" y="188" font-size="10" fill="var(--svg-ink)" text-anchor="start">S_ij = (q_i · k_j) / √d_k，A_ij = exp(S_ij) / Σ_l exp(S_il)</text>
  <text x="264" y="214" font-size="10" fill="var(--svg-ink)" text-anchor="start">o_i = Σ_j A_ij v_j：输出行是 V 的行的凸组合</text>
  <text x="264" y="240" font-size="10" fill="var(--svg-teal)" text-anchor="start">rank(S) ≤ d_k；softmax 后 A 可满秩（非低秩）</text>
  <text x="264" y="264" font-size="10" fill="var(--svg-ink)" text-anchor="start">因果掩码：j &gt; i 的 S_ij 置为 −∞，再逐行 softmax</text>
  <text x="264" y="288" font-size="10" fill="var(--svg-ink)" text-anchor="start">KV Cache：每层缓存 K、V，规模 O(n d_k)；低秩投影可压缩</text>
  <text x="264" y="312" font-size="10" fill="var(--svg-ink)" text-anchor="start">线性注意力：φ(q) 替换 softmax，上下文压成 K^T V</text>
  <text x="264" y="332" font-size="10" fill="var(--svg-rose)" text-anchor="start">精确 softmax 的归一化依赖全部 key，不能只用 K^T V 替代</text>

  <text x="400" y="352" font-size="10" fill="var(--svg-muted)" text-anchor="middle">A 1 = 1（行随机）；O 的第 i 行只依赖 q_i 与全部 (k_j, v_j)</text>
</svg>
```

## 推荐系统与完整算例

**低秩评分模型**：推荐系统通常有一个用户—物品评分矩阵 $R\in\mathbb{R}^{m\times n}$，其中大量元素缺失。若用户兴趣由少量潜在因子决定，则可假设

$$
R\approx UV^T,\qquad U\in\mathbb{R}^{m\times r},\quad V\in\mathbb{R}^{n\times r}
$$

其中 $U$ 的每行是用户偏好，$V$ 的每行是物品特征，$r$ 是潜在因子数。秩 $r$ 近似把存储从 $mn$ 降到 $r(m+n)$，并用 $u_i^Tv_j$ 预测缺失评分。与第 7 章的截断 SVD 不同，实际评分矩阵有缺失，需要**矩阵补全**：只对已观测位置拟合。常见方法有：均值填充 + 迭代截断 SVD（soft-impute）；交替最小二乘（ALS，固定 $V$ 求 $U$、固定 $U$ 求 $V$）；带正则的矩阵分解 $\min\sum_{(i,j)\in\Omega}(R_{ij}-u_i^Tv_j)^2+\lambda(\|U\|_F^2+\|V\|_F^2)$；以及加用户/物品偏置 $R_{ij}\approx\mu+b_i+c_j+u_i^Tv_j$。

**合成算例**：设 $4$ 个用户、$5$ 部电影，潜在因子 $r=2$，用户因子与电影因子分别为

$$
U=\begin{bmatrix}5&0\\4&1\\0&5\\1&4\end{bmatrix},\qquad
V=\begin{bmatrix}1&0\\0.8&0.2\\0.2&0.8\\0&1\\0.5&0.5\end{bmatrix}
$$

则评分矩阵 $R=UV^T$ 为

$$
R=\begin{bmatrix}5&4&1&0&2.5\\4&3.4&1.6&1&2.5\\0&1&4&5&2.5\\1&1.6&3.4&4&2.5\end{bmatrix}
$$

它的秩恰为 $2$，奇异值为 $11.1803$ 与 $6.8$，潜在因子结构被精确恢复；用户 1、2 偏好动作类，用户 3、4 偏好爱情类，电影 5 是中性电影（所有用户都给 $2.5$）。遮住三个评分（$R_{12}=1.6$、$R_{31}=0$、$R_{44}=4$）后，用迭代 SVD 补全（已知位置固定、缺失位置用秩 $2$ 近似填充），$100$ 次迭代后恢复到 $(1.6,0,4)$，最大误差约 $2.7\times10^{-6}$。

**现实限制**：真实评分矩阵往往不低秩，缺失也非随机（用户更愿评价喜欢的物品）；热门物品评分多、长尾物品评分少，直接 SVD 会有流行度偏差；新用户/新物品存在冷启动；低秩模型还可能放大偏见。工业系统通常组合低秩模型、内容特征、时序行为与重排序，用验证集 RMSE、NDCG、召回率等评估，而非只看重构误差。

**其他应用**：图像压缩是“矩阵本身低秩”的例子；LSA/主题模型用截断 SVD 找词—文档共现矩阵的低秩结构；基因表达、传感器阵列、视频背景建模也利用低秩性去噪或检测异常。高维数据常由少数潜在因素驱动，而 SVD 给出 Frobenius 范数下最优的秩 $k$ 近似，低秩方法因此无处不在。

## NumPy 实现与预期输出

第一段代码实现手算 PCA 算例：协方差特征分解、得分、重构误差、白化，以及“特征放大量纲”陷阱；末尾以注释给出 `sklearn` 对照。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# 手工 PCA 数据：4 个样本，2 个特征
X = np.array([[1.0, 1.0],
              [2.0, 3.0],
              [3.0, 2.0],
              [4.0, 4.0]])
mean = X.mean(axis=0)
Xc = X - mean
print("mean =", mean)
print("X_c =\n", Xc)

cov = Xc.T @ Xc / (len(X) - 1)
print("covariance S =\n", cov)
evals, evecs = np.linalg.eigh(cov)
evals = evals[::-1]
evecs = evecs[:, ::-1]
print("eigenvalues =", evals)
print("principal directions (columns) =\n", evecs)
print("explained variance ratio =", evals / evals.sum())

scores = Xc @ evecs
print("scores =\n", scores)
recon1 = mean + scores[:, :1] @ evecs[:, :1].T
print("rank-1 reconstruction =\n", recon1)
print("reconstruction SSE =", f"{np.sum((X - recon1) ** 2):.4f}")

# SVD 路线
U, s, Vt = np.linalg.svd(Xc, full_matrices=False)
print("-" * 46)
print("singular values =", s)
print("sigma^2/(n-1) =", s ** 2 / (len(X) - 1))
print("V^T (SVD principal directions) =\n", Vt)

# 白化
Z = scores / np.sqrt(evals)
print("whitened covariance =\n", np.round(np.cov(Z, rowvar=False, ddof=1), 4))

# 量纲陷阱：第二个特征整体放大 100 倍
X2 = X * np.array([100.0, 1.0])
X2c = X2 - X2.mean(axis=0)
cov2 = X2c.T @ X2c / (len(X2) - 1)
ev2 = np.linalg.eigvalsh(cov2)[::-1]
print("scaled covariance =\n", cov2)
print("scaled explained ratio =", [f"{r:.6f}" for r in ev2 / ev2.sum()])

# 若使用 scikit-learn（需另行安装）：
# from sklearn.preprocessing import StandardScaler
# from sklearn.decomposition import PCA
# Xs = StandardScaler().fit_transform(X)
# pca = PCA(n_components=2, random_state=0)
# Z = pca.fit_transform(Xs)
# print(pca.explained_variance_ratio_)
```

运行后得到：

```text
mean = [2.5 2.5]
X_c =
 [[-1.5 -1.5]
 [-0.5  0.5]
 [ 0.5 -0.5]
 [ 1.5  1.5]]
covariance S =
 [[1.6667 1.3333]
 [1.3333 1.6667]]
eigenvalues = [3.     0.3333]
principal directions (columns) =
 [[ 0.7071 -0.7071]
 [ 0.7071  0.7071]]
explained variance ratio = [0.9 0.1]
scores =
 [[-2.1213  0.    ]
 [ 0.      0.7071]
 [ 0.     -0.7071]
 [ 2.1213  0.    ]]
rank-1 reconstruction =
 [[1.  1. ]
 [2.5 2.5]
 [2.5 2.5]
 [4.  4. ]]
reconstruction SSE = 1.0000
----------------------------------------------
singular values = [3. 1.]
sigma^2/(n-1) = [3.     0.3333]
V^T (SVD principal directions) =
 [[ 0.7071  0.7071]
 [ 0.7071 -0.7071]]
whitened covariance =
 [[1. 0.]
 [0. 1.]]
scaled covariance =
 [[16666.6667   133.3333]
 [  133.3333     1.6667]]
scaled explained ratio = ['0.999964', '0.000036']
```

结果与手算一致：特征值 $3,1/3$、解释方差 $90\%/10\%$、PC1 重构 SSE 为 $1$；SVD 奇异值 $3,1$，$\sigma^2/(n-1)$ 正好等于特征值；白化后协方差为单位阵；把第二个特征放大 $100$ 倍后，第一主成分解释比例变为 $99.9964\%$，说明量纲会扭曲 PCA。

第二段代码验证 Cholesky 分解、三角求解、采样与二次型：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[4.0, 2.0, 2.0],
              [2.0, 5.0, 1.0],
              [2.0, 1.0, 6.0]])
print("eigenvalues of A =", np.linalg.eigvalsh(A))
print("leading minors =", [float(A[0, 0]),
                            round(float(np.linalg.det(A[:2, :2])), 6),
                            round(float(np.linalg.det(A)), 6)])

L = np.linalg.cholesky(A)
print("L =\n", L)
print("max |L L^T - A| =", f"{np.abs(L @ L.T - A).max():.2e}")

b = np.array([1.0, 2.0, 3.0])
y = np.linalg.solve(L, b)
x = np.linalg.solve(L.T, y)
print("solve via Cholesky x =", x)
print("residual =", f"{np.linalg.norm(A @ x - b):.2e}")

# 用 Cholesky 采样：x = mu + L z, z ~ N(0, I) 的协方差为 L L^T = A
rng = np.random.default_rng(0)
z = rng.normal(size=(100000, 3))
samples = z @ L.T
print("sample covariance (100000 draws) =\n", np.round(np.cov(samples, rowvar=False), 3))

# 二次型示例
for v in [np.array([1.0, 0.0, 0.0]), np.array([1.0, -1.0, 0.0]), np.array([0.0, 1.0, -1.0])]:
    print("x^T A x for", v, "=", round(float(v @ A @ v), 4))
```

输出为：

```text
eigenvalues of A = [2.1259 4.4865 8.3876]
leading minors = [4.0, 16.0, 80.0]
L =
 [[2.     0.     0.    ]
 [1.     2.     0.    ]
 [1.     0.     2.2361]]
max |L L^T - A| = 8.88e-16
solve via Cholesky x = [-0.1875  0.375   0.5   ]
residual = 0.00e+00
sample covariance (100000 draws) =
 [[4.023 2.009 2.005]
 [2.009 4.979 0.986]
 [2.005 0.986 6.034]]
x^T A x for [1. 0. 0.] = 4.0
x^T A x for [ 1. -1.  0.] = 5.0
x^T A x for [ 0.  1. -1.] = 9.0
```

顺序主子式 $4,16,80$、特征值全正，$A$ 正定；$L$ 与手算一致，$LL^T=A$ 在机器精度内成立；Cholesky 求得 $\mathbf{x}=(-0.1875,0.375,0.5)^T$，残差为零；采样协方差约为 $A$；三个二次型值 $4,5,9$ 均为正。

第三段代码实现注意力机制，并展示“打分低秩、softmax 后不低秩”以及 KV Cache 与线性注意力摘要的规模差异：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def softmax_rows(S):
    S = S - S.max(axis=1, keepdims=True)
    E = np.exp(S)
    return E / E.sum(axis=1, keepdims=True)


# 2 个 token、d_k = d_v = 2
Q = np.array([[1.0, 0.0],
              [0.0, 1.0]])
K = np.array([[1.0, 1.0],
              [1.0, 0.0]])
V = np.array([[1.0, 2.0],
              [3.0, 4.0]])
d_k = Q.shape[1]
S = Q @ K.T / np.sqrt(d_k)
A = softmax_rows(S)
O = A @ V
print("S =\n", S)
print("A =\n", A)
print("row sums of A =", A.sum(axis=1))
print("O = A V =\n", O)

# 4 个 token、d_k = 1：logits 秩 1，但 softmax 后的 Attention 可以是满秩
Q4 = np.array([[1.0], [2.0], [3.0], [4.0]])
K4 = np.array([[0.5], [1.0], [1.5], [2.0]])
V4 = np.array([[1.0, 0.0],
               [0.0, 1.0],
               [1.0, 1.0],
               [2.0, 1.0]])
S4 = Q4 @ K4.T
A4 = softmax_rows(S4)
O4 = A4 @ V4
print("-" * 46)
print("rank(S4) =", np.linalg.matrix_rank(S4),
      " rank(A4) =", np.linalg.matrix_rank(A4))
print("row sums A4 =", np.round(A4.sum(axis=1), 6))
print("A4 =\n", np.round(A4, 4))
print("O4 =\n", np.round(O4, 4))
print("K^T V summary =\n", K4.T @ V4)
print("cache numbers: K + V =", K4.size + V4.size,
      " linear summary =", (K4.T @ V4).size)
```

输出为：

```text
S =
 [[0.7071 0.7071]
 [0.7071 0.    ]]
A =
 [[0.5    0.5   ]
 [0.6698 0.3302]]
row sums of A = [1. 1.]
O = A V =
 [[2.     3.    ]
 [1.6605 2.6605]]
----------------------------------------------
rank(S4) = 1  rank(A4) = 4
row sums A4 = [1. 1. 1. 1.]
A4 =
 [[0.1015 0.1674 0.276  0.4551]
 [0.0321 0.0871 0.2369 0.6439]
 [0.0087 0.0388 0.1738 0.7788]
 [0.0021 0.0158 0.1171 0.865 ]]
O4 =
 [[1.2876 0.8985]
 [1.5568 0.9679]
 [1.74   0.9913]
 [1.8491 0.9979]]
K^T V summary =
 [[6.  4.5]]
cache numbers: K + V = 12  linear summary = 2
```

两 token 例子中，$A$ 的两行和为 $1$，$O$ 的两行是 $V$ 的凸组合；四 token、$d_k=1$ 时 $\operatorname{rank}(S_4)=1$ 而 $\operatorname{rank}(A_4)=4$，说明**低秩打分不等于低秩注意力**；同时 KV Cache 存 $12$ 个数，线性注意力的 $K^TV$ 摘要仅 $2$ 个数，但不能精确复现 softmax。

第四段代码用低秩矩阵分解做推荐系统：合成秩 $2$ 评分矩阵、SVD 重构、遮住三个评分后迭代补全。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

# 推荐系统：4 个用户 × 5 部电影，潜在因子维度为 2
U = np.array([[5.0, 0.0],
              [4.0, 1.0],
              [0.0, 5.0],
              [1.0, 4.0]])
V = np.array([[1.0, 0.0],
              [0.8, 0.2],
              [0.2, 0.8],
              [0.0, 1.0],
              [0.5, 0.5]])
R = U @ V.T
print("rating matrix R =\n", np.round(R, 2))
Ur, sr, Vtr = np.linalg.svd(R, full_matrices=False)
print("singular values =", np.round(sr, 4))
print("rank(R) =", np.linalg.matrix_rank(R))
R2 = Ur[:, :2] @ np.diag(sr[:2]) @ Vtr[:2, :]
print("max |R - R2| =", f"{np.abs(R - R2).max():.2e}")

# 遮住 3 个评分，用迭代 SVD 补全
mask = np.ones_like(R, dtype=bool)
mask[1, 2] = False
mask[2, 0] = False
mask[3, 3] = False
R_obs = R.copy()
R_obs[~mask] = 0.0
X = R_obs.copy()
for _ in range(100):
    Ux, sx, Vtx = np.linalg.svd(X, full_matrices=False)
    Xk = Ux[:, :2] @ np.diag(sx[:2]) @ Vtx[:2, :]
    X = np.where(mask, R_obs, Xk)
print("true held-out =", R[1, 2], R[2, 0], R[3, 3])
print("pred held-out =", np.round([X[1, 2], X[2, 0], X[3, 3]], 4))
print("max |X - R| =", f"{np.abs(X - R).max():.2e}")
```

输出为：

```text
rating matrix R =
 [[5.  4.  1.  0.  2.5]
 [4.  3.4 1.6 1.  2.5]
 [0.  1.  4.  5.  2.5]
 [1.  1.6 3.4 4.  2.5]]
singular values = [11.1803  6.8     0.      0.    ]
rank(R) = 2
max |R - R2| = 1.78e-15
true held-out = 1.6 0.0 4.0
pred held-out = [ 1.6 -0.   4. ]
max |X - R| = 2.69e-06
```

评分矩阵秩为 $2$，奇异值 $11.1803$ 与 $6.8$ 捕获全部能量，秩 $2$ 重构误差在机器精度内为零；遮住三个评分后迭代 SVD 恢复出 $(1.6,0,4)$，最大误差约 $2.69\times10^{-6}$。低秩补全在数据确由低秩因子生成时有效，真实场景还需正则化、偏置项与稳健评估。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 第一主成分几乎等于均值方向，解释比例异常高 | 对原始数据直接做 PCA/SVD，未中心化 | 先按列减均值；`PCA` 默认中心化，`TruncatedSVD` 不中心化，需自行处理 |
| 某个量纲大的特征主导了所有主成分 | 未标准化，协方差被大方差特征支配 | 量纲不同或数值范围差异大时先 `StandardScaler`；此时等价于对相关矩阵做 PCA |
| 训练集/测试集划分后又在全体数据上拟合 PCA | 测试集的均值、方差与主成分泄漏进训练 | 只在训练集上 `fit`，测试集只 `transform`；预处理放进 Pipeline |
| 对接近奇异的协方差做白化，噪声被放大 | 除以 $\sqrt{\lambda_i}$ 时小特征值使方差倒数巨大 | 截断小主成分或使用正则化 $\lambda_i+\varepsilon$；检查条件数与奇异值谱 |
| 用 `cholesky` 时出现 `LinAlgError` | 矩阵不正定（半正定、含负特征值或数值误差） | 先检查顺序主子式/特征值；半正定用 `eigh` 或加抖动 $\varepsilon I$；确认对称性 |
| 注意力 softmax 按列而不是按行做 | 混淆“每个 query 对所有 key 的分布” | 检查 `axis=-1`；确认 $A\mathbf{1}=\mathbf{1}$；掩码在 softmax **之前**加 |
| 认为打分低秩所以注意力矩阵低秩 | 逐元素 softmax 不保持秩；$S$ 与 $A$ 的秩无必然大小关系 | 区分 logits 与 attention weights；低秩注意力方法需额外投影或线性化 |
| 把 KV Cache 说成“可无损压缩成 $K^TV$” | 精确 softmax 的分母依赖全部 key，输出并非线性函数 | 区分线性注意力与 softmax 注意力；KV Cache 压缩是近似方案（低秩投影、跨头共享、潜向量） |
| 把评分矩阵的缺失值当 $0$ 直接做 SVD | 缺失不是真实评分，零值会严重偏置低秩结构 | 先掩码；用均值/偏置初始化 + 迭代 SVD、ALS 或带正则的矩阵分解；只在已观测位置计算损失 |

## 本章小结

- 协方差矩阵 $S=\frac{1}{n-1}X_c^TX_c$ 对称半正定，$\mathbf{w}^TS\mathbf{w}$ 是数据在方向 $\mathbf{w}$ 上的方差；相关矩阵按标准差归一化，单位无关。
- PCA 的两条等价推导——最大化投影方差（$S\mathbf{w}=\lambda\mathbf{w}$）与最小化秩 $k$ 重构误差——给出相同的主成分；解释方差比例为 $\lambda_i/\sum_j\lambda_j$。
- 中心化必需，量纲不同需标准化；PCA 白化 $Z=X_cV\Lambda^{-1/2}$ 使协方差为单位阵，ZCA 白化再旋回原坐标；PCA 等价于中心化数据 $X_c=U\Sigma V^T$ 的 SVD，方差为 $\sigma_i^2/(n-1)$。
- 正定矩阵的二次型等值面是椭球；Cholesky 分解 $A=LL^T$ 用于三角求解、高斯采样、白化与对数行列式，计算量约 $\frac13n^3$，但要求正定。
- 注意力用 $S=QK^T/\sqrt{d_k}$、逐行 softmax 得行随机矩阵 $A$、输出 $O=AV$；$\operatorname{rank}(S)\le d_k$，但 softmax 后 $A$ 可满秩；KV Cache 规模为 $O(n d_k)$，线性注意力可用 $K^TV$ 低秩摘要，精确 softmax 不能。
- 推荐系统用低秩分解 $R\approx UV^T$ 建模潜在因子；缺失评分需用矩阵补全处理，并警惕缺失非随机、冷启动与流行度偏差。

至此，八章线性代数的主线全部走完。把这些工具组合起来，就是一套可复用的“矩阵思维”：看到数据先问形状与秩，看到变换先找子空间与奇异值，看到优化先写二次型与梯度，看到模型先拆成矩阵乘法与低秩近似。

## 动手练习与思考题

**练习 1**：对三个二维样本 $(0,0)$、$(2,1)$、$(1,2)$，求均值、协方差矩阵、特征值与主成分方向，计算解释方差比例、得分；用第一主成分重构并求残差平方和。

<details>
<summary>参考答案与解题思路</summary>

均值为 $(1,1)$，中心化数据为 $(-1,-1)$、$(1,0)$、$(0,1)$。于是

$$
X_c^TX_c=\begin{bmatrix}2&1\\1&2\end{bmatrix},\qquad
S=\frac12X_c^TX_c=\begin{bmatrix}1&0.5\\0.5&1\end{bmatrix}
$$

特征多项式 $(1-\lambda)^2-0.25=0$，故 $\lambda_1=1.5$、$\lambda_2=0.5$，特征向量为 $\mathbf{v}_1=\frac{1}{\sqrt2}(1,1)^T$、$\mathbf{v}_2=\frac{1}{\sqrt2}(1,-1)^T$。解释方差比例为 $75\%$ 与 $25\%$，主成分为 $y_1=(x_1+x_2)/\sqrt2$、$y_2=(x_1-x_2)/\sqrt2$。得分：

$$
z_1=\left(-\sqrt2,\ \frac{1}{\sqrt2},\ \frac{1}{\sqrt2}\right),\qquad
z_2=\left(0,\ \frac{1}{\sqrt2},\ -\frac{1}{\sqrt2}\right)
$$

只用 PC1 重构：$\hat{\mathbf{x}}_i=\bar{\mathbf{x}}+z_{i1}\mathbf{v}_1$，三个样本分别重构为 $(0,0)$、$(1.5,1.5)$、$(1.5,1.5)$。残差为 $(0,0)$、$(0.5,-0.5)$、$(-0.5,0.5)$，平方误差合计 $0.5+0.5=1$，与 $(n-1)\lambda_2=2\times 0.5=1$ 一致。

</details>

**练习 2**：设

$$
A=\begin{bmatrix}9&3&3\\3&5&3\\3&3&6\end{bmatrix}
$$

验证 $A$ 正定，求 Cholesky 分解 $A=LL^T$，并解 $A\mathbf{x}=(3,5,6)^T$。

<details>
<summary>参考答案与解题思路</summary>

顺序主子式：

$$
\Delta_1=9>0,\qquad \Delta_2=9\cdot 5-3\cdot 3=36>0,\qquad \Delta_3=\det(A)=144>0
$$

故 $A$ 正定。按 Cholesky 公式：$L_{11}=\sqrt9=3$；$L_{21}=3/3=1$；$L_{31}=3/3=1$；$L_{22}=\sqrt{5-1^2}=2$；$L_{32}=(3-1\cdot 1)/2=1$；$L_{33}=\sqrt{6-1^2-1^2}=2$。于是

$$
L=\begin{bmatrix}3&0&0\\1&2&0\\1&1&2\end{bmatrix}
$$

验证 $LL^T=\begin{bmatrix}9&3&3\\3&5&3\\3&3&6\end{bmatrix}=A$。

解 $A\mathbf{x}=\mathbf{b}$：前代 $L\mathbf{y}=(3,5,6)^T$ 得 $\mathbf{y}=(1,2,1.5)^T$；回代 $L^T\mathbf{x}=\mathbf{y}$ 得 $\mathbf{x}=(-0.125,0.625,0.75)^T$，代回 $A\mathbf{x}=\mathbf{b}$ 成立。

</details>

**练习 3**：设序列长度 $n=3$、$d_k=3$，取 $Q=K=I_3$，$V=\begin{bmatrix}1&0\\0&1\\1&1\end{bmatrix}$，并施加因果掩码（$j>i$ 的分数置为 $-\infty$）。求缩放分数 $S$、注意力矩阵 $A$ 与输出 $O$，验证每行和为 $1$，并解释因果掩码的作用。

<details>
<summary>参考答案与解题思路</summary>

$QK^T=I_3$，缩放因子 $1/\sqrt3$，未掩码的分数为 $S_{ii}=1/\sqrt3$、$S_{ij}=0$（$i\ne j$）。因果掩码把 $j>i$ 的位置置为 $-\infty$，保留 $j\le i$：

$$
S=\begin{bmatrix}1/\sqrt3&-\infty&-\infty\\0&1/\sqrt3&-\infty\\0&0&1/\sqrt3\end{bmatrix}
$$

逐行 softmax（记 $e=e^{1/\sqrt3}\approx1.7813$）：

- 第 1 行：只有第一个位置有限，$A_{1\cdot}=(1,0,0)$；
- 第 2 行：分数 $(0,1/\sqrt3)$，$A_{2\cdot}=\left(\frac{1}{1+e},\frac{e}{1+e},0\right)\approx(0.3595,0.6405,0)$；
- 第 3 行：分数 $(0,0,1/\sqrt3)$，$A_{3\cdot}=\left(\frac{1}{2+e},\frac{1}{2+e},\frac{e}{2+e}\right)\approx(0.2645,0.2645,0.4711)$。

每行和均为 $1$。输出 $O=AV$：

$$
O=\begin{bmatrix}1&0\\0.3595&0.6405\\0.7355&0.7355\end{bmatrix}
$$

因果掩码保证第 $i$ 个位置只聚合 $j\le i$ 的信息，防止训练时“看到未来”；掩码后的 $A$ 是下三角矩阵，对角线不一定为 $1$，但行和仍为 $1$。

</details>

**练习 4（思考题）**：

1. 设 $Q\in\mathbb{R}^{n\times d_k}$、$K\in\mathbb{R}^{n\times d_k}$，证明 $\operatorname{rank}(QK^T)\le d_k$，并解释为什么 $A=\operatorname{softmax}(QK^T/\sqrt{d_k})$ 的秩可能大于 $d_k$。
2. 取 $L=32$、$H=32$、$d_k=128$、$n=4096$、fp16。计算 KV Cache 的字节数；若改为 GQA，让 32 个查询头共享 8 组 KV，缓存变为多少？
3. 解释为什么对含缺失评分的矩阵直接做 SVD（把缺失值当 $0$）会产生偏差，并给出两种更合理的处理方式。

<details>
<summary>参考答案与解题思路</summary>

**第 1 问**：$QK^T$ 的每列都是 $Q$ 的列的线性组合，故 $\operatorname{rank}(QK^T)\le\operatorname{rank}(Q)\le d_k$；除以 $\sqrt{d_k}$ 不改变秩。softmax 是逐元素非线性：$A=D^{-1}\exp(S)$，逐元素指数不保持秩，$\exp(S)$ 的列一般不再是彼此的线性组合。本章代码中 $n=4$、$d_k=1$ 时 $\operatorname{rank}(S)=1$ 而 $\operatorname{rank}(A)=4$，故“logits 低秩”不能推出“attention 权重低秩”。

**第 2 问**：KV Cache 元素数为 $2\times L\times H\times n\times d_k$，字节数再乘每个元素的字节数（fp16 为 $2$）：

$$
2\times32\times32\times4096\times128\times2
=2\,147\,483\,648\ \text{字节}=2\ \text{GiB}
$$

若 32 个查询头共享 8 组 KV，则 $H$ 在缓存公式中由 $32$ 变为 $8$：

$$
2\times32\times8\times4096\times128\times2
=536\,870\,912\ \text{字节}=0.5\ \text{GiB}
$$

缓存降到原来的 $1/4$，代价是不同查询头共享部分键值表示，表达能力可能下降。

**第 3 问**：把缺失当 $0$ 会让模型以为“用户非常不喜欢该物品”，把真实低秩结构拉向零；缺失又常非随机（用户更愿评价喜欢的物品），零填充会带来系统偏差。两种处理方式：只对已观测位置计算损失，用带正则的矩阵分解 $R_{ij}\approx\mu+b_i+c_j+u_i^Tv_j$，以 SGD 或 ALS 优化；或先用均值初始化，再迭代“截断 SVD → 用低秩近似补缺失 → 保持已观测值不变”。更完整的方案还会加入时间动态、内容特征与冷启动处理。

</details>
