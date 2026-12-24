---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 8
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 08 · PCA、二次型与 Transformer 的矩阵视角
summary: 学完能用 PCA 做降维与白化、用 Cholesky 做高斯采样，并从矩阵视角看懂注意力、KV Cache 与显存预算；附面试速查、排错命令和一个可交付的 PCA + 注意力小项目。
---

## 本章目标与前置知识

前七章依次建立了向量空间、矩阵变换、四个子空间、行列式、特征值、正交投影与 SVD。本章把这些工具放回真实的数据与模型场景：**PCA** 用协方差矩阵寻找方差最大的方向；**二次型与 Cholesky 分解**描述椭球、正定性与多元高斯；**注意力机制**用 `QKᵀ`、softmax 与加权求和聚合上下文；**推荐系统**用低秩分解补齐缺失评分。它们底层都是同一组对象——矩阵、正交基、特征值/奇异值与低秩近似。

本章先由协方差矩阵推导 PCA 的两种等价形式（最大方差与最小重构误差），讨论中心化、标准化、白化与 SVD 的关系，并整理 `scikit-learn` 的实践要点；随后回到二次型、正定矩阵与 Cholesky 分解；最后用矩阵形状与秩的视角拆解注意力机制、KV Cache 与推荐系统。数学推导收在折叠块里，主流程保留结论、代码、图和排错清单。最后一节是完整项目实战：PCA 图像压缩 + 注意力小实验，可照着建目录、跑通、验收。

前置知识：第 5 章的特征值、谱定理与正定矩阵；第 6 章的投影与最小二乘；第 7 章的 SVD、低秩近似与条件数。

读完本章你应当能够：

- 能由中心化数据算协方差矩阵，用最大方差或最小重构误差推导 PCA，并算出主成分、得分与解释方差比例。
- 能说清中心化、标准化、PCA 白化与 ZCA 白化的区别，避开数据泄漏与量纲陷阱。
- 能用 SVD 实现 PCA，正确使用 `PCA`、`StandardScaler`、`TruncatedSVD` 与 `Pipeline`。
- 能用二次型、顺序主子式与 Cholesky 判断正定性、解线性方程组、采样多元高斯，并排查 `LinAlgError`。
- 能写出注意力机制的矩阵公式，解释低秩、因果掩码、KV Cache、GQA 与线性注意力，并能估算显存。
- 能用低秩矩阵分解处理推荐系统的缺失评分，理解矩阵补全的假设、冷启动与评估陷阱，并独立搭起、验收一个“PCA 图像压缩 + 注意力小实验”项目。

## 程序员视角：这章用在哪

PCA 和 SVD 是数据工程里最常用的降维工具：BI 团队用它给指标去相关、做可视化；推荐与风控把它当特征压缩和异常检测；图像/音频团队用它做压缩、去噪与特征脸；做 embedding 检索的团队用它降维、省内存、加速相似度计算。Cholesky 看起来低调，但协方差采样、高斯过程、卡尔曼滤波、变分推断、数值优化里到处是它——核心就一句：**正定矩阵可以“开平方”成下三角矩阵**。注意力则是 LLM 的发动机：不理解 `QKᵀ`、softmax、因果掩码与 KV Cache，就很难判断长上下文为什么贵、GQA 为什么省显存、线性注意力到底近似了什么。

不做算法工程师，这些知识也会以很具体的方式出现。后端工程师做推荐/搜索/风控特征时，会看到“降维到 64 维”“先标准化再 PCA”“embedding 归一化”；数据/BI 同学做用户分群、指标归因，会用到协方差、相关性、主成分；客户端/图形同学做图像压缩、特征点、颜色空间变换，会遇到 SVD/PCA；LLM 应用开发者要算上下文长度与显存预算，`KV Cache = 2×L×H×n×d_k×字节数` 这种公式直接决定一张卡能跑多大 batch；做控制/嵌入式的人则每天和协方差正定、Cholesky 失败、数值漂移打交道。面试里，PCA 推导、白化、SVD 与 PCA、注意力复杂度、KV Cache、推荐冷启动是高频串烧。

哪些细节可以先跳过：PCA 的拉格朗日乘子完整证明、Cholesky 的误差分析、随机化 SVD 的误差界、注意力的 kernel 理论、ALS 的收敛证明。先掌握形状、公式、API、显存估算与常见坑；等你要读论文、调库或排查线上问题时再回来点开折叠块。但下面几件事应该能不查资料讲清楚：**PCA 为什么中心化、标准化与白化的区别、Cholesky 的用途、注意力的形状与复杂度、KV Cache 公式、低秩打分为什么不等于低秩注意力。**

- **数据分析/BI**：PCA 降维、去相关、可视化、异常检测；先标准化、防泄漏、看解释方差。
- **CV/图像**：特征脸、图像压缩/去噪、embedding 降维；PCA 等价于中心化数据的 SVD。
- **LLM 应用/推理**：注意力矩阵、因果掩码、KV Cache 显存公式、GQA/MQA、长上下文成本。
- **推荐/搜索**：矩阵分解、潜在因子、embedding；冷启动、缺失非随机、评估指标。
- **数值/控制**：Cholesky、协方差正定、高斯采样、卡尔曼；`LinAlgError` 与数值漂移排查。

## 协方差矩阵与相关矩阵

设数据矩阵 X 是 n×d，n 是样本数、d 是特征数，第 i 行 xᵢᵀ 是一个样本。先按列求均值 x̄，再中心化 `Xc = X − 1·x̄ᵀ`。样本协方差矩阵定义为

$$
S=\frac{1}{n-1}X_c^TX_c
=\frac{1}{n-1}\sum_{i=1}^{n}(\mathbf{x}_i-\bar{\mathbf{x}})(\mathbf{x}_i-\bar{\mathbf{x}})^T
$$

它的对角元 S_jj 是第 j 个特征的样本方差，非对角元 S_jk 是第 j 与第 k 个特征的样本协方差；分母用 n−1 是为了无偏估计（总体协方差用 n）。S 是对称半正定矩阵：对任意 w，

$$
\mathbf{w}^TS\mathbf{w}=\frac{1}{n-1}\sum_{i=1}^{n}\big(\mathbf{w}^T(\mathbf{x}_i-\bar{\mathbf{x}})\big)^2\ge 0
$$

当 ‖w‖ = 1 时，wᵀSw 正是数据在方向 w 上投影后的方差。这说明协方差矩阵不仅描述各特征的波动，还编码了**所有方向上的方差**；PCA 的全部秘密就在于找到让这个二次型最大的方向。

**相关矩阵**把协方差按标准差归一化：`R_jk = S_jk / sqrt(S_jj * S_kk)`，对角元全为 1，非对角元落在 [−1, 1]。协方差依赖量纲（身高从米改成厘米，对应元素放大 100 倍），相关系数则无量纲。因此当特征单位不同或数值范围差异大时，直接对协方差做 PCA 会被大方差特征主导；这时应先标准化，等价于对相关矩阵做 PCA。

**算例**：四个二维样本 (1, 1)、(2, 3)、(3, 2)、(4, 4)。均值为 (2.5, 2.5)，中心化后为 (−1.5, −1.5)、(−0.5, 0.5)、(0.5, −0.5)、(1.5, 1.5)。于是 `S = (1/3)[[5, 4], [4, 5]] = [[5/3, 4/3], [4/3, 5/3]]`。两个特征的方差都是 5/3，协方差 4/3，相关系数为 `(4/3)/(5/3) = 0.8`。S 的特征值是 3 与 1/3，特征向量是 (1, 1)/√2 与 (1, −1)/√2：数据沿“同涨同跌”的对角线方向方差大，沿反对角线方向方差小，这正是下一节要提取的结构。

<details>
<summary>数学推导（可选看）：协方差矩阵的半正定性、相关系数与量纲实验的推导</summary>

**定义与形状**：$X\in\mathbb{R}^{n\times d}$，每行一个样本。均值向量 $\bar{\mathbf{x}}=\frac1n\sum_{i=1}^n\mathbf{x}_i$，中心化 $X_c=X-\mathbf{1}\bar{\mathbf{x}}^T$，其每列均值为 0。协方差矩阵

$$
S=\frac{1}{n-1}X_c^TX_c=\frac{1}{n-1}\sum_{i=1}^{n}(\mathbf{x}_i-\bar{\mathbf{x}})(\mathbf{x}_i-\bar{\mathbf{x}})^T
$$

是 $d\times d$ 对称矩阵：$S^T=S$。对角元 $S_{jj}$ 是第 j 个特征的样本方差；非对角元 $S_{jk}$ 是样本协方差。分母 $n-1$ 是无偏估计；若只做描述性统计也可用 $n$，PCA 的方向不变、特征值按比例缩放。

**半正定**：对任意 $\mathbf{w}\in\mathbb{R}^d$，

$$
\mathbf{w}^TS\mathbf{w}=\frac{1}{n-1}\sum_{i=1}^{n}\big(\mathbf{w}^T(\mathbf{x}_i-\bar{\mathbf{x}})\big)^2\ge 0
$$

等号成立当且仅当所有样本在 w 方向上的投影相同；若数据张满 d 维且 n > d，则只有 w = 0 使等号成立，S 正定。因为 S 对称半正定，特征值非负、特征向量可正交，这是 PCA 能用谱定理的前提。

**相关系数**：$R_{jk}=S_{jk}/\sqrt{S_{jj}S_{kk}}$。由 Cauchy–Schwarz 不等式 $|S_{jk}|\le\sqrt{S_{jj}S_{kk}}$，所以 $|R_{jk}|\le1$，对角元为 1。标准化 $z_{ij}=(x_{ij}-\bar x_j)/s_j$（$s_j=\sqrt{S_{jj}}$）后，新协方差矩阵就是相关矩阵 R。也就是说，“先标准化再 PCA”与“对相关矩阵做 PCA”等价。

**量纲实验**：把第一个特征乘 100，协方差变为

$$
S'=\begin{bmatrix}16666.67&133.33\\133.33&1.67\end{bmatrix}
$$

第一主成分几乎沿 x₁ 轴，解释比例约 99.9964%，原本 90%/10% 的结构被量纲掩盖。对两列分别标准化后，相关矩阵仍为 $\begin{bmatrix}1&0.8\\0.8&1\end{bmatrix}$，特征值比例恢复 90%/10%。

</details>

## PCA 的两种推导

**视角一：最大方差。** 我们想找一个单位方向 w，使投影后的方差 wᵀSw 最大。用拉格朗日乘子可以得到

$$
S\mathbf{w}=\lambda\mathbf{w}
$$

所以极值方向必须是 S 的特征向量，λ 是对应特征值。由于 S 实对称半正定，`S = VΛVᵀ` 且 λ₁ ≥ ⋯ ≥ λ_d ≥ 0；最大方差方向是 λ₁ 对应的单位特征向量 v₁，最大方差为 λ₁；后续主成分依次在与前面所有特征向量正交的方向上最大化，前 k 个累计解释方差为 Σ_{i≤k}λᵢ。

**视角二：最小重构误差。** 用秩 k 的线性子空间近似中心化数据：每个样本用投影 `V_kV_kᵀ(x_i − x̄)` 重构，最小化平方误差。把 `Xc = UΣVᵀ` 代入，投影到 V_k 的平方误差等于被丢弃的奇异值能量 Σ_{j>k}σⱼ²；由 `σⱼ² = (n−1)λⱼ`，最小化重构误差等价于最大化前 k 个特征值之和，最优子空间仍由前 k 个特征向量张成。两种视角给出相同的主成分。

**PCA 步骤**：

1. 按列中心化 Xc（必要时先标准化）；
2. 计算协方差 `S = XcᵀXc/(n−1)` 的特征分解，或直接对 Xc 做 SVD；
3. 按特征值从大到小排列，取前 k 个特征向量组成 V_k；
4. 得分（主成分坐标）为 `Z = Xc @ V_k`，重构为 `X̂ = 1·x̄ᵀ + Z @ V_kᵀ`；
5. 用解释方差比例 `λᵢ / Σλⱼ`（等价于 `σᵢ² / Σσⱼ²`）选择 k。

**手算算例**：沿用四个样本。S 的特征值为 3 与 1/3，故 PC1 方向是 (1, 1)/√2、解释方差 90%，PC2 方向是 (1, −1)/√2、解释方差 10%。得分矩阵为 `[[-2.1213, 0], [0, 0.7071], [0, -0.7071], [2.1213, 0]]`。只保留 PC1 时，(1, 1) 与 (4, 4) 恰在对角线上，重构不变；(2, 3)、(3, 2) 被投到均值 (2.5, 2.5)，残差平方和 0.5 + 0.5 = 1，正好等于 `(n−1)λ₂`，与最小重构误差的结论一致。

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
> PCA 是**无监督、线性**方法：它只关心方差，不利用标签；主成分方向是原始特征的线性组合；不同主成分正交，但未必可解释。符号也有歧义：把某个特征向量乘以 −1，方差与子空间不变，但得分与载荷同时变号，这是正常现象，不应据此认为两次运行结果不一致。离群点会拉偏均值与方差，必要时先清洗或使用稳健 PCA。

<details>
<summary>数学推导（可选看）：最大方差的拉格朗日推导、最小重构误差、两种视角的等价与得分/重构公式</summary>

**最大方差**：目标是 $\max_{\mathbf{w}}\mathbf{w}^TS\mathbf{w}$，约束 $\mathbf{w}^T\mathbf{w}=1$。构造拉格朗日函数

$$
\mathcal{L}(\mathbf{w},\lambda)=\mathbf{w}^TS\mathbf{w}-\lambda(\mathbf{w}^T\mathbf{w}-1)
$$

对 w 求导并令其为零：$2S\mathbf{w}-2\lambda\mathbf{w}=\mathbf{0}$，即 $S\mathbf{w}=\lambda\mathbf{w}$。所以极值方向必须是 S 的特征向量，λ 是对应特征值。由于 $S=V\Lambda V^T$，在特征基下写 $\mathbf{w}=\sum_i c_i\mathbf{v}_i$，则 $\mathbf{w}^TS\mathbf{w}=\sum_i\lambda_i c_i^2$、$\|\mathbf{w}\|^2=\sum_i c_i^2=1$，所以目标值是以 $c_i^2$ 为权重的特征值加权平均，最大值为 $\lambda_1$，在 $\mathbf{w}=\mathbf{v}_1$ 处取到。第 j 个主成分在“与前面所有主成分正交”的约束下最大化；由于 S 的不同特征值对应特征向量正交，答案就是 $\mathbf{v}_j$，方差为 $\lambda_j$。

**最小重构误差**：目标是

$$
\min_{V_k^TV_k=I_k}\sum_{i=1}^{n}\big\|(\mathbf{x}_i-\bar{\mathbf{x}})-V_kV_k^T(\mathbf{x}_i-\bar{\mathbf{x}})\big\|_2^2
$$

记 $X_c=U\Sigma V^T$。对正交基 $V_k$（k 列），投影矩阵为 $P_k=V_kV_k^T$，误差矩阵为 $X_c(I-P_k)$，于是

$$
\|X_c(I-P_k)\|_F^2=\operatorname{tr}\big(\Sigma^2V^T(I-P_k)V\big)
=\sum_{j=1}^{r}\sigma_j^2\big(1-\|V_k^T\mathbf{v}_j\|_2^2\big)
\ge\sum_{j>k}\sigma_j^2
$$

第二个等号用了迹的循环不变性与 $V^TV=I$；最后一个不等式是 Ky Fan 的极值性质（k 个正交投影最多抓住前 k 个奇异值的能量），等号当 $V_k$ 取前 k 个右奇异向量时成立。由 $\sigma_j^2=(n-1)\lambda_j$，最小化 $\sum_{j>k}\sigma_j^2$ 等价于最大化 $\sum_{j\le k}\lambda_j$，最优子空间由前 k 个特征向量张成。由 Eckart–Young（第 7 章），这个最小误差也正是秩 k 近似的最小误差。

**得分与重构**：$Z=X_cV_k$，第 i 个样本的得分为 $z_i=V_k^T(\mathbf{x}_i-\bar{\mathbf{x}})$，重构 $\hat{\mathbf{x}}_i=\bar{\mathbf{x}}+V_kz_i$。若用全部主成分（k=d 且 S 满秩），重构误差为零；只用前 k 个时，残差平方和等于 $\sum_{j>k}\sigma_j^2$。

**手算例子**：四个样本的 S 特征值 3、1/3，特征向量 $(1,1)/\sqrt2$、$(1,-1)/\sqrt2$；得分 $Z$ 如正文。只用 PC1 时，$(2,3)$ 的投影为均值 $(2.5,2.5)$，残差 $(−0.5,0.5)$，平方 0.5；$(3,2)$ 同样 0.5；总残差 1 = $(n-1)\lambda_2=3\times(1/3)$。

**假设与局限**：PCA 假设数据的主要结构是线性的、方差大的方向重要；它不利用标签，可能丢掉对预测有用但方差小的方向；对离群点敏感；主成分是全局方向，不能直接解释局部结构。核 PCA、稀疏 PCA、稳健 PCA 是对这些局限的扩展。

</details>

## 中心化、标准化与白化

**中心化是强制的。** 不做中心化时，第一主成分会指向均值方向，数据的位置被误当成方差。`PCA` 默认中心化，而 `TruncatedSVD` 不会；若直接对原始 X 做 SVD，得到的也不是中心化后的 PCA。

**标准化按需进行。** 量纲不同或数值范围差异大时，方差大的特征会主导协方差矩阵。把每个特征减均值再除以标准差（z-score），等价于用相关矩阵代替协方差矩阵做 PCA。量纲相同、量级相近时可以只中心化，以保留原始方差信息。

**量纲实验**：把第一个特征放大 100 倍，协方差变为 `[[16666.67, 133.33], [133.33, 1.67]]`，第一主成分几乎就是 x₁ 轴，解释比例高达 99.9964%，真实的 90%/10% 结构被掩盖；先标准化后比例恢复为 90%/10%。

**白化（whitening）** 要求变换后各特征方差为 1 且彼此不相关。设 `S = VΛVᵀ`，定义 PCA 白化

$$
Z=X_cV\Lambda^{-1/2}
$$

则 `Cov(Z) = ZᵀZ/(n−1) = I`（取全部主成分且 n > d 时）。顺序是：先中心化，再旋转到主成分坐标，最后除以 √λᵢ。**ZCA 白化**再做一次旋转：

$$
Z_{\mathrm{ZCA}}=X_cV\Lambda^{-1/2}V^T
$$

它回到原坐标系，结果在欧氏距离上更接近原数据，常用于图像预处理；小 λᵢ 会放大噪声，实际中加 ε（把 λᵢ 换成 λᵢ + ε）或截断小主成分。

**关系速记**：标准化只做逐特征缩放，不消除特征间相关；PCA 只旋转；PCA 白化旋转 + 缩放；ZCA 白化再旋回原坐标；Cholesky 白化用 L⁻¹ 作用在中心化向量上，不旋转也不按方差排序。

<details>
<summary>数学推导（可选看）：标准化=相关矩阵、PCA/ZCA 白化的协方差、Cholesky 白化与数值细节</summary>

**标准化与相关矩阵**：令 $z_{ij}=(x_{ij}-\bar x_j)/s_j$，其中 $s_j=\sqrt{S_{jj}}$。则 Z 的协方差为 $R_{jk}=S_{jk}/(s_js_k)$，即相关矩阵。所以“对标准化数据做 PCA”与“对相关矩阵做特征分解”等价。注意：标准差为 0 的常数列要单独处理，否则除以零产生 NaN。

**PCA 白化**：取 $S=V\Lambda V^T$，$Z=X_cV\Lambda^{-1/2}$。则

$$
\operatorname{Cov}(Z)=\frac{1}{n-1}Z^TZ
=\Lambda^{-1/2}V^T\left(\frac{1}{n-1}X_c^TX_c\right)V\Lambda^{-1/2}
=\Lambda^{-1/2}V^TSV\Lambda^{-1/2}=I
$$

这里假设 k=d 且 S 满秩（n > d）。若只保留 k 个主成分，则 Z 是 n×k，协方差为 $I_k$，但重构不再完整。白化把椭球变成球，代价是放大小方差方向的噪声；当 λᵢ≈0 时 $1/\sqrt{\lambda_i}$ 爆炸，工程上做 $\lambda_i+\varepsilon$、截断或只对前 k 个主成分白化。

**ZCA 白化**：$Z_{\mathrm{ZCA}}=X_cV\Lambda^{-1/2}V^T=Z\Lambda^{-1/2}$ 的另一种写法是 $Z V^T$（若 Z 已白化），协方差仍为 I。它等于“先白化再旋回原坐标”：$Z_{\mathrm{ZCA}} = Z V^T$。与 PCA 白化的区别是坐标轴方向：ZCA 尽量靠近原数据，图像预处理中更常用。数值上同样需要 ε/截断。

**Cholesky 白化**：设 $S=LL^T$。若按列向量约定，$z=L^{-1}(x-\bar x)$，则 $\operatorname{Cov}(z)=L^{-1}SL^{-T}=I$；若按行样本矩阵，$Z=X_cL^{-T}$。它不旋转坐标轴、也不按方差排序，而是用三角变换“拉平”协方差。与 PCA 白化相比，Cholesky 白化保留原坐标轴方向，计算更便宜（$O(d^3/3)$），但方差不是按大小排序的。

**`scikit-learn` 细节**：`PCA` 默认中心化、不标准化；`whiten=True` 会把主成分缩放到单位方差（对应 PCA 白化），并影响 `inverse_transform`；`n_components` 设为 0–1 的小数时，自动选择解释方差比例达到该值的主成分数；`svd_solver` 可选 `full`、`randomized`、`arpack`、`auto`，数据大时 randomized 更快，但随机种子与近似误差需验证；`TruncatedSVD` 不中心化，适合稀疏矩阵（如 TF-IDF），对稠密数据中心化后可近似 PCA；`StandardScaler` 的均值/方差只在训练集拟合。

</details>

## SVD 与 PCA 的等价性

前面从协方差特征分解推导了 PCA。现在换用 SVD，得到完全等价且数值更稳定的计算路径。设 `Xc = UΣVᵀ` 是中心化数据矩阵的约化 SVD（U 是 n×r、Σ 是 r×r、V 是 d×r），则

$$
S=\frac{1}{n-1}X_c^TX_c
=\frac{1}{n-1}V\Sigma^2V^T
$$

因此：V 的列就是主成分方向（载荷），与 S 的特征向量一致；S 的特征值为 `λᵢ = σᵢ²/(n−1)`；得分矩阵为 `Z = XcV = UΣ`，其第 i 列方差为 λᵢ；解释方差比例为 `σᵢ² / Σσⱼ²`；用前 k 个主成分重构 `X̂c = U_kΣ_kV_kᵀ`，误差平方和为 `Σ_{i>k}σᵢ²`。

这条等价链带来三个好处：无需构造 d×d 的 S，也避免了条件数平方；d ≫ n 时可直接对 Xc 做 SVD；PCA 截断到 k 个主成分等价于中心化数据的秩 k 最优近似（第 7 章 Eckart–Young），最佳近似正是 U_kΣ_kV_kᵀ。

**`scikit-learn` 实践要点**（本章代码用 NumPy 实现，便于理解每一步；实际项目可直接调用）：

- 流程通常写成 `StandardScaler()` 后接 `PCA(n_components=k, random_state=0)`，用 `fit_transform(X_train)`，测试集只做 `transform`；切勿在全体数据上 `fit` 再切分，否则测试集信息会通过均值、方差与主成分泄漏。
- `PCA` 自动中心化但**不会**自动标准化；量纲不同时先 `StandardScaler`。`TruncatedSVD` 不中心化，适合稀疏矩阵与 TF-IDF；对稠密数据中心化后再用它可近似 PCA。
- `explained_variance_ratio_` 给出解释方差比例；`n_components` 可设为 0–1 的小数自动保留指定比例方差；`whiten=True` 执行白化，`inverse_transform` 可重构。
- 主成分符号不确定，`random_state` 影响 `randomized`/`arpack` 等迭代求解器的可复现性（`full` 是确定性的）；`svd_solver` 可选 `full`、`randomized`、`arpack`。离群点会拉偏均值与方差，需先检查或使用稳健 PCA。

<details>
<summary>数学推导（可选看）：PCA=SVD 的证明、对偶技巧、符号与 sklearn 的 svd_solver 选择</summary>

**等价性证明**：设 $X_c=U\Sigma V^T$，$V^TV=I$、$U^TU=I$。则

$$
S=\frac{1}{n-1}X_c^TX_c
=\frac{1}{n-1}V\Sigma U^TU\Sigma V^T
=V\frac{\Sigma^2}{n-1}V^T
$$

$\Sigma^2/(n-1)$ 是对角矩阵，对角元为 $\sigma_i^2/(n-1)$；V 正交。这正是 S 的特征分解，所以特征值为 $\sigma_i^2/(n-1)$、特征向量为 V 的列。得分 $Z=X_cV=U\Sigma$，其第 i 列为 $\sigma_i\mathbf{u}_i$，样本方差为 $\sigma_i^2/(n-1)$（因为 $\mathbf{u}_i$ 单位长、均值为 0 时平方和为 $\sigma_i^2$，再除以 $n-1$）。相对 Frobenius 重构误差为 $\sum_{i>k}\sigma_i^2$；由 Eckart–Young，这是秩 k 近似的最小误差。

**对偶技巧**：当 d ≫ n 时，$X_cX_c^T$ 是 n×n 小矩阵，做特征分解得到 U 与特征值 $\sigma_i^2$，再令 $V=X_c^TU\Sigma^{-1}$（非零奇异值部分），可避免 d×d 矩阵。但这条路径会平方条件数，且 U、V 的符号/重特征值处理更麻烦；若精度要求高，直接对 Xc 做 SVD 或随机化 SVD 更稳。`TruncatedSVD` 对稀疏矩阵也常用对偶/随机化实现。

**符号与重奇异值**：V 的列（主成分）只确定到符号；重奇异值时还可在一组标准正交基内旋转。因此两次运行的“第一主成分”可能整体变号，但解释方差、得分绝对值、重构矩阵不变。需要跨实验对比载荷时，可固定 `random_state`、按最大绝对值分量定正，或比较子空间投影 $V_kV_k^T$。

**`svd_solver` 选择**：`full` 用完整 SVD（精确，适合中小矩阵）；`randomized` 用随机化 SVD（快，适合大矩阵、只求前 k 个，结果有随机性）；`arpack` 用 ARPACK 迭代求部分奇异值（适合 k 远小于 d 且矩阵稀疏/大）；`auto` 由库根据形状与 k 选择。不同 solver 的数值误差、随机性与耗时不同，生产要固定并验证。

**与 PCA 相关的常见误区**：PCA 不是“选原始特征”，而是构造原始特征的线性组合；主成分的方差大不等于对预测有用；PCA 前做特征缩放会改变“方差”的定义；在训练集上 fit 的均值/方差/载荷必须原样用于测试集；`explained_variance_ratio_` 的分母是当前数据的总方差，换数据后会变。

</details>

## 二次型、正定矩阵与 Cholesky 分解

设 A 是 d×d 实对称矩阵，二次型 `Q(x) = xᵀAx` 可以写成 `Σa_ii x_i² + 2Σ_{i<j}a_ij x_i x_j`。第 5 章已经证明：A 正定（对任意非零 x 有 `xᵀAx > 0`）当且仅当所有特征值为正，也当且仅当所有顺序主子式为正（Sylvester 判据）。正定二次型的等值面 `xᵀAx = 1` 是椭球；令 `A = QΛQᵀ`、`y = Qᵀx`，则 `Σλᵢyᵢ² = 1`，半轴长度为 `1/√λᵢ`。协方差矩阵 S 总是半正定；若数据张满 d 维且 n > d，则 S 正定。多元高斯分布的密度中出现 `(x−μ)ᵀΣ⁻¹(x−μ)`，即 Mahalanobis 距离的平方，它的等值面也是由 Σ 决定的椭球；Σ 正定时这个距离才良定义。

**Cholesky 分解**：若 A 正定，则存在唯一的下三角矩阵 L（对角元为正），使

$$
A=LL^T
$$

这就是把正定矩阵“开平方”的三角版本。计算按列进行：

$$
L_{jj}=\sqrt{A_{jj}-\sum_{k=1}^{j-1}L_{jk}^2},\qquad
L_{ij}=\frac{A_{ij}-\sum_{k=1}^{j-1}L_{ik}L_{jk}}{L_{jj}}\quad(i>j)
$$

一旦得到 L，解 `Ax = b` 化为两次三角求解：`L y = b`，再 `Lᵀx = y`，运算量约为 n³/3（只需算半个矩阵），比 LU 分解更省。Cholesky 还用于：**多元高斯采样**（若 z ~ N(0, I)，则 `x = μ + Lz` 的协方差为 LLᵀ = Σ）；**白化**（`L⁻¹(x−μ)` 的协方差为单位阵）；**对数行列式**（`log det A = 2Σ log L_ii`，常用于高斯似然与变分推断）；**最小二乘**（当 AᵀA 正定时，可用 Cholesky 解正规方程，速度快但同样受条件数平方影响，病态时仍应使用 QR）。

**算例**：取 `A = [[4, 2, 2], [2, 5, 1], [2, 1, 6]]`。顺序主子式为 4、16、80，全正，故正定。计算得 `L = [[2, 0, 0], [1, 2, 0], [1, 0, √5]]`，验证 `LLᵀ = A`。解 `Ax = (1, 2, 3)`：前代 `Ly = b` 得 y = (0.5, 0.75, 1.1180)，回代 `Lᵀx = y` 得 x = (−0.1875, 0.375, 0.5)，代回残差为零。注意 L 的结构与 PCA 的 `VΛ^{1/2}` 完全不同：Cholesky 不旋转坐标轴，只做三角变换；它给出的白化保留坐标系，而 PCA 白化会旋转到主成分方向。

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

输出：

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

顺序主子式 4、16、80、特征值全正，A 正定；L 与手算一致，`LLᵀ = A` 在机器精度内成立；Cholesky 求得 x = (−0.1875, 0.375, 0.5)，残差为零；采样协方差约为 A；三个二次型值 4、5、9 均为正。

<details>
<summary>数学推导（可选看）：二次型矩阵、正定判据、Cholesky 推导、高斯采样与 logdet 的来历</summary>

**二次型与对称化**：对实矩阵 M，$Q(\mathbf{x})=\mathbf{x}^TM\mathbf{x}=\sum_{i,j}M_{ij}x_ix_j$；由于 $x_ix_j=x_jx_i$，只有对称部分 $(M+M^T)/2$ 起作用。因此讨论正定性时总可以先把矩阵对称化；Cholesky 要求输入对称正定。

**正定判据**：由 $A=Q\Lambda Q^T$，令 $\mathbf{y}=Q^T\mathbf{x}$，则

$$
\mathbf{x}^TA\mathbf{x}=\sum_{i=1}^{d}\lambda_i y_i^2
$$

Q 可逆，所以 $\mathbf{x}\ne\mathbf{0}\iff\mathbf{y}\ne\mathbf{0}$。右边恒正 $\iff$ 全部 $\lambda_i>0$；恒非负 $\iff$ 全部 $\lambda_i\ge0$。Sylvester 判据：对称矩阵 A 正定 $\iff$ 所有顺序主子式 $\Delta_k>0$。证明思路是对 A 做无行交换的 LDLᵀ 分解，主元 $d_k=\Delta_k/\Delta_{k-1}$，$\Delta_0=1$；A 正定 $\iff$ 所有主元为正 $\iff$ 所有 $\Delta_k>0$。

**几何**：$A=Q\Lambda Q^T$、$\mathbf{y}=Q^T\mathbf{x}$ 后，$\mathbf{x}^TA\mathbf{x}=1$ 变为 $\sum_i\lambda_i y_i^2=1$；$\lambda_i>0$ 时半轴 $1/\sqrt{\lambda_i}$，方向沿 $\mathbf{q}_i$。特征值越大，椭球在该方向越“扁”。Mahalanobis 距离的等值面同理，由协方差 $\Sigma$ 的特征方向与 $1/\sqrt{\lambda_i}$ 决定。

**Cholesky 推导**：设 $A=LL^T$，L 下三角。比较两侧元素：

$$
A_{ij}=\sum_{k=1}^{\min(i,j)}L_{ik}L_{jk}
$$

对 $i=j$：$A_{jj}=\sum_{k=1}^{j}L_{jk}^2$，且 $L_{jj}>0$，故 $L_{jj}=\sqrt{A_{jj}-\sum_{k<j}L_{jk}^2}$；对 $i>j$：$A_{ij}=\sum_{k\le j}L_{ik}L_{jk}=L_{ij}L_{jj}+\sum_{k<j}L_{ik}L_{jk}$，解出 $L_{ij}$。正定性保证根号内为正、$L_{jj}>0$，所以分解存在且唯一。计算量约 $n^3/3$（只算下三角）。

**三角求解**：$Ly=b$ 前代：$y_i=(b_i-\sum_{j<i}L_{ij}y_j)/L_{ii}$；$L^Tx=y$ 回代：$x_i=(y_i-\sum_{j>i}L_{ji}x_j)/L_{ii}$。两步都是 $O(n^2)$。

**高斯采样**：若 $\mathbf{z}\sim\mathcal{N}(\mathbf{0},I)$，$\mathbf{x}=\boldsymbol{\mu}+L\mathbf{z}$，则 $\mathbb{E}[\mathbf{x}]=\boldsymbol{\mu}$、$\operatorname{Cov}(\mathbf{x})=LIL^T=LL^T=\Sigma$。生成 z 后一次矩阵乘法即可；对高维协方差，Cholesky 比显式求 $\Sigma^{1/2}$ 更便宜。

**logdet**：$\det A=\det(LL^T)=\det(L)^2=\prod_iL_{ii}^2$，所以 $\log\det A=2\sum_i\log L_{ii}$。高斯负对数似然中的 $\frac12\log\det\Sigma$ 常用它；也用于变分推断与行列式点过程。

**Cholesky 白化**：列向量约定下，$z=L^{-1}(x-\mu)$，则 $\operatorname{Cov}(z)=L^{-1}\Sigma L^{-T}=L^{-1}LL^TL^{-T}=I$。行样本约定下 $Z=X_cL^{-T}$。它与 PCA 白化都得到单位协方差，但 Cholesky 不旋转坐标，保留原坐标轴。

**与最小二乘**：若 $A^TA$ 正定（A 列满秩），可对 $A^TA$ 做 Cholesky，解 $LL^T\mathbf{x}=A^T\mathbf{b}$；计算量约为正规方程的一半，但条件数仍是 $\kappa(A)^2$。病态问题仍应使用 QR/SVD；Cholesky 失败（`LinAlgError`）通常说明矩阵不正定或数值上接近奇异。

</details>

## 注意力机制的矩阵视角

Transformer 的核心是**缩放点积注意力**。设输入序列矩阵 X 是 n×d（n 个 token，每个 d 维），通过三个可学习矩阵投影：`Q = X @ W_Q`、`K = X @ W_K`、`V = X @ W_V`。其中 Q、K 是 n×d_k，V 是 n×d_v。注意力分数与权重为

$$
S=\frac{QK^T}{\sqrt{d_k}}\in\mathbb{R}^{n\times n},\qquad
A=\operatorname{softmax}(S)\in\mathbb{R}^{n\times n},\qquad
O=AV\in\mathbb{R}^{n\times d_v}
$$

softmax 按**行**进行：每一行先减去最大值（数值稳定），再取指数并除以该行指数和，所以每一行都是概率分布，行和为 1（行随机矩阵），`A @ 1 = 1`。第 i 个输出向量是值向量的凸组合：`o_i = Σ_j A_ij v_j`，权重由查询 q_i 与所有键 k_j 的相似度决定；除以 √d_k 是为了防止点积随维度增大、把 softmax 推入饱和区。因果掩码把 j > i 的分数置为 −∞（在 softmax 之前），使第 i 个 token 只能看到自己与之前的 token；掩码后的 A 是下三角矩阵。

**复杂度**：计算 `QKᵀ` 需 O(n²d_k)，softmax 与 `AV` 同阶，故单层时间与显存随序列长度平方增长。长序列常用 FlashAttention（IO 感知的分块精确注意力，不显式物化 n×n 矩阵，显存降到 O(n)，计算量仍是 O(n²d)）、稀疏/滑动窗口注意力、或线性注意力缓解。

**低秩视角**：`S = QKᵀ/√d_k` 的秩满足 `rank(S) ≤ min(n, d_k)`；当 d_k ≪ n 时打分矩阵天然低秩。但要注意：**softmax 是逐元素非线性，不保持秩**。`A = D⁻¹exp(S)`（D 为行和的对角阵）的秩可能远大于 S，甚至达到 n；例如 n = 4、d_k = 1 时 S 的秩为 1，逐行 softmax 后 A 可满秩为 4（代码将验证）。因此低秩注意力方法（如 Linformer）通常额外把 K、V 投影到 k ≪ n 维；线性注意力则把 softmax 换成核特征映射 φ，使 `o_i = φ(q_i)ᵀ Σ_j φ(k_j)v_jᵀ`。上下文被压缩为 `Σ_j φ(k_j)v_jᵀ` 这个 d_φ×d_v 的**低秩摘要**（d_φ 为特征映射维度），从而以 O(n) 内存增量计算；代价是表达能力与精确 softmax 不同，需要重新训练或近似。

**KV Cache**：自回归生成时，第 t 步的查询只需要与历史所有键、值交互，而历史 K、V 在之后每一步都不变。因此推理框架会缓存每一层、每个头的 K_{1:t} 与 V_{1:t}，避免重复计算，这就是 **KV Cache**。其规模为

$$
\text{cache}=2\times L\times H\times n\times d_k
$$

（系数 2 来自 K 与 V；若 d_v ≠ d_k 则分别为 d_k 与 d_v）。以 L = 32 层、H = 32 头、d_k = 128、n = 4096、fp16（每元素 2 字节）为例：`2 × 32 × 32 × 4096 × 128 × 2 字节 = 2 GiB`。如果采用分组查询注意力（GQA），让多个查询头共享 8 组 K、V，缓存可降到 0.5 GiB；MQA 则所有头共享 1 组，缓存最小但可能损失表达。这里的“低秩”有两层含义：其一，K、V 作为矩阵秩至多为 d_k、d_v，特征维可低秩压缩；其二，若线性化 softmax，上下文可由 `KᵀV`（d_k×d_v）表示，缓存与序列长度无关。但精确 softmax 的归一化分母依赖全部 key，因此**不能**仅靠 KᵀV 无损替代；实际方案是低秩投影、跨头共享，或像 DeepSeek 的 MLA 那样把 KV 压成低维潜向量再重建——这是在缓存大小与近似误差之间的折中。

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

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def softmax_rows(S):
    S = S - S.max(axis=1, keepdims=True)     # 数值稳定：先减行最大值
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

输出：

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

两 token 例子中，A 的两行和为 1，O 的两行是 V 的凸组合；四 token、d_k = 1 时 `rank(S4) = 1` 而 `rank(A4) = 4`，说明**低秩打分不等于低秩注意力**；同时 KV Cache 存 12 个数，线性注意力的 KᵀV 摘要仅 2 个数，但不能精确复现 softmax。

<details>
<summary>数学推导（可选看）：softmax 与行随机、因果掩码、低秩打分与满秩注意力、线性注意力、KV Cache 与 MLA 的取舍</summary>

**softmax 与行随机**：对第 i 行，$A_{ij}=\frac{\exp(S_{ij})}{\sum_l\exp(S_{il})}$。分母是行归一化常数，故 $\sum_jA_{ij}=1$；所有元素为正，所以是概率分布。实现时减去行最大值 $m_i$：$\exp(S_{ij}-m_i)/\sum_l\exp(S_{il}-m_i)$，值不变但避免溢出；若某行全为 $-\infty$（例如掩码把整行遮掉），需特殊处理，否则得到 NaN。行随机矩阵 $A\mathbf{1}=\mathbf{1}$；注意它一般不对列归一化，除非额外的双随机约束。

**输出**：$\mathbf{o}_i=\sum_jA_{ij}\mathbf{v}_j$，是值向量的凸组合。矩阵写法 $O=AV$。若 $A$ 行随机、V 的行是值，则 O 的第 i 行落在 V 的行凸包内。因果掩码把 $j>i$ 的 $S_{ij}$ 置 $-\infty$（或足够大的负数），softmax 后对应权重为 0，A 成为下三角矩阵，第 i 行只依赖 $j\le i$。掩码必须在 softmax **之前**；如果在 softmax 之后乘 0，行和会被破坏。训练时用因果掩码防“看到未来”；推理时逐 token 生成本身也只需看历史。

**复杂度**：$S=QK^T$ 需要 $n^2d_k$ 次乘法；softmax 需要 $O(n^2)$；$AV$ 需要 $n^2d_v$。显存上，若显式存储 S 与 A，各是 $n\times n$；n=4096 时单个矩阵约 16M 元素，fp16 约 32 MB/头/层，多头多层迅速膨胀。FlashAttention 通过分块与重计算避免物化 $n\times n$ 中间矩阵，显存降到 $O(n)$ 量级，计算量不变；它是精确注意力，不是近似。

**低秩打分 ≠ 低秩注意力**：$S=(1/\sqrt{d_k})QK^T$。$\operatorname{rank}(QK^T)\le\min(\operatorname{rank}Q,\operatorname{rank}K)\le d_k$；除以非零常数不改变秩。但 $A=D^{-1}\exp(S)$ 中，$\exp$ 是逐元素运算，$D$ 是行和的对角阵（可逆）。对任意秩 1 的 logits $S_{ij}=u_iv_j$，有 $A_{ij}=e^{u_iv_j}/z_i$（$z_i=\sum_l e^{u_iv_l}$）。当 u_i 互不相同、v_j 互不相同，行向量 $(e^{u_iv_1},\dots,e^{u_iv_n})$ 构成以 $e^{u_i}$ 为节点的 Vandermonde 型矩阵，一般满秩 n；所以 rank(A) 可以远大于 rank(S)。这就是“低秩打分不推出低秩注意力”的原因。Linformer 的做法是把 K、V 投影到 k 维（$K'=K E$、$V'=V F$），使注意力矩阵变成 $n\times k$ 再乘 $k\times n$，计算与存储降为 $O(nk)$；它改变的是模型结构，需要训练，不是对已有 softmax 矩阵做低秩分解。

**线性注意力**：把 $\exp(\mathbf{q}\cdot\mathbf{k})$ 换成核特征 $\phi(\mathbf{q})\cdot\phi(\mathbf{k})$（φ 把向量映到高维或低维特征空间），则

$$
\mathbf{o}_i=\sum_j\frac{\phi(\mathbf{q}_i)^T\phi(\mathbf{k}_j)}{\sum_l\phi(\mathbf{q}_i)^T\phi(\mathbf{k}_l)}\mathbf{v}_j
=\frac{\phi(\mathbf{q}_i)^T\sum_j\phi(\mathbf{k}_j)\mathbf{v}_j^T}{\phi(\mathbf{q}_i)^T\sum_j\phi(\mathbf{k}_j)}
$$

分子分母中的 $\sum_j\phi(\mathbf{k}_j)\mathbf{v}_j^T$（$d_\phi\times d_v$）与 $\sum_j\phi(\mathbf{k}_j)$（$d_\phi$）可以增量维护，不必存 n×n 矩阵，单步内存与序列长度无关。代价是核近似改变了 attention 的函数形式，表达能力/精度可能与 softmax 不同，需要训练或接受近似。Performer、cosFormer 等是不同 φ 的实例。

**KV Cache**：MHA 下每层每头缓存 $K_{1:t}$ 与 $V_{1:t}$，元素数 $2\times n\times d_k$；全部 $L$ 层、$H$ 个头为 $2L H n d_k$；乘每元素字节数（fp16 为 2，fp32 为 4，int8 为 1）即字节数。GQA 让 $H_q$ 个查询头共享 $H_{kv}$ 组 KV，缓存乘以 $H_{kv}/H_q$；MQA 是 $H_{kv}=1$ 的特例。MLA（Multi-head Latent Attention）把 KV 压成低维潜向量（如 $d_c$ 远小于 $2Hd_k$）并缓存潜变量，再在计算时上投影重建，是“低秩压缩 KV”的代表；具体收益取决于压缩维度、重建误差与实现，不同模型/框架数值不同。KV Cache 还可以按层/头量化、分页、前缀共享来省显存；这些是工程优化，不改变注意力的数学定义。

**为什么不能只用 KᵀV 替代 softmax**：精确 softmax 的权重 $\exp(\mathbf{q}\cdot\mathbf{k}_j)/\sum_l\exp(\mathbf{q}\cdot\mathbf{k}_l)$ 中，分母依赖 query 与**全部** key，不能写成“先求和再乘”的固定摘要；因此线性注意力的 $K^TV$ 只是近似/另一种模型。若 query 与 key 的交互是线性的（无 softmax 的核），才存在与序列长度无关的充分统计量。

</details>

## 推荐系统与完整算例

**低秩评分模型**：推荐系统通常有一个用户—物品评分矩阵 R（m×n），其中大量元素缺失。若用户兴趣由少量潜在因子决定，则可假设

$$
R\approx UV^T,\qquad U\in\mathbb{R}^{m\times r},\quad V\in\mathbb{R}^{n\times r}
$$

其中 U 的每行是用户偏好，V 的每行是物品特征，r 是潜在因子数。秩 r 近似把存储从 mn 降到 r(m+n)，并用 u_iᵀv_j 预测缺失评分。与第 7 章的截断 SVD 不同，实际评分矩阵有缺失，需要**矩阵补全**：只对已观测位置拟合。常见方法有：均值填充 + 迭代截断 SVD（soft-impute）；交替最小二乘（ALS，固定 V 求 U、固定 U 求 V）；带正则的矩阵分解 `min Σ_{(i,j)∈Ω}(R_ij − u_iᵀv_j)² + λ(‖U‖_F² + ‖V‖_F²)`；以及加用户/物品偏置 `R_ij ≈ μ + b_i + c_j + u_iᵀv_j`。

**合成算例**：设 4 个用户、5 部电影，潜在因子 r = 2。用户因子 U = `[[5, 0], [4, 1], [0, 5], [1, 4]]`，电影因子 V = `[[1, 0], [0.8, 0.2], [0.2, 0.8], [0, 1], [0.5, 0.5]]`。则评分矩阵 `R = U Vᵀ` 为

```text
[[5,   4,   1,   0,   2.5],
 [4,   3.4, 1.6, 1,   2.5],
 [0,   1,   4,   5,   2.5],
 [1,   1.6, 3.4, 4,   2.5]]
```

它的秩恰为 2，奇异值为 11.1803 与 6.8，潜在因子结构被精确恢复；用户 1、2 偏好动作类，用户 3、4 偏好爱情类，电影 5 是中性电影（所有用户都给 2.5）。遮住三个评分（第 2 个用户对第 3 部电影 1.6、第 3 个用户对第 1 部电影 0、第 4 个用户对第 4 部电影 4）后，用迭代 SVD 补全（已知位置固定、缺失位置用秩 2 近似填充），100 次迭代后恢复到 (1.6, 0, 4)，最大误差约 2.7 × 10⁻⁶。

**现实限制**：真实评分矩阵往往不低秩，缺失也非随机（用户更愿评价喜欢的物品）；热门物品评分多、长尾物品评分少，直接 SVD 会有流行度偏差；新用户/新物品存在冷启动；低秩模型还可能放大偏见。工业系统通常组合低秩模型、内容特征、时序行为与重排序，用验证集 RMSE、NDCG、召回率等评估，而非只看重构误差。

**其他应用**：图像压缩是“矩阵本身低秩”的例子；LSA/主题模型用截断 SVD 找词—文档共现矩阵的低秩结构；基因表达、传感器阵列、视频背景建模也利用低秩性去噪或检测异常。高维数据常由少数潜在因素驱动，而 SVD 给出 Frobenius 范数下最优的秩 k 近似，低秩方法因此无处不在。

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

输出：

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

评分矩阵秩为 2，奇异值 11.1803 与 6.8 捕获全部能量，秩 2 重构误差在机器精度内为零；遮住三个评分后迭代 SVD 恢复出 (1.6, 0, 4)，最大误差约 2.69 × 10⁻⁶。低秩补全在数据确由低秩因子生成时有效，真实场景还需正则化、偏置项与稳健评估。

<details>
<summary>数学推导（可选看）：低秩模型、矩阵补全的三种做法、迭代 SVD 的收敛直觉与推荐评估陷阱</summary>

**低秩模型**：$R\approx UV^T$，$U\in\mathbb{R}^{m\times r}$、$V\in\mathbb{R}^{n\times r}$。每行 $R_{i,:}\approx u_i^TV^T$ 是用户 i 在 r 个潜在因子上的偏好；每列 $R_{:,j}\approx Uv_j$ 是物品 j 的因子画像。预测 $\hat R_{ij}=u_i^Tv_j$。存储 $r(m+n)$ 个数（对比 mn），预测一次是 $O(r)$ 点积。若希望加入用户/物品偏置，用 $\hat R_{ij}=\mu+b_i+c_j+u_i^Tv_j$，其中 μ 是全局均值、b_i 用户偏置、c_j 物品偏置；这能解释“某用户普遍打分高/某物品普遍受欢迎”。

**为什么不能直接对含缺失的 R 做 SVD**：SVD 假设每个位置都有值；把缺失当 0 会让模型以为“用户非常不喜欢该物品”，把低秩结构拉向零。即便缺失随机（MCAR），零填充也会引入系统偏差；若缺失非随机（MNAR，用户更愿评价喜欢的物品），偏差更严重。因此要在观测集合 Ω 上优化，或把缺失当作潜在变量迭代估计。

**三种做法**：

1. **迭代截断 SVD（soft-impute）**：初始化缺失位置（均值/0），重复“对当前完整矩阵做秩 r SVD → 用低秩近似填充缺失位置 → 保留观测位置原值”。它对应优化 $\min_{X}\frac12\|P_\Omega(X-R)\|_F^2+\lambda\|X\|_*$ 的近似算法（核范数正则化）；`soft-impute` 用奇异值软阈值。收敛性依赖于步长/正则参数，实际设置固定迭代次数或看验证集。
2. **ALS**：固定 V，对每个用户 i 解一个 r 维岭回归，只使用该用户观测到的物品；固定 U，对每个物品 j 同理。每步是小的 $(X^TX+\lambda I)^{-1}X^Ty$，交替直到验证误差不再下降。适合大规模稀疏矩阵、容易并行；但对初始化与正则敏感。
3. **SGD/带正则矩阵分解**：直接对观测位置做梯度下降，$\min\sum_{(i,j)\in\Omega}(R_{ij}-u_i^Tv_j)^2+\lambda(\|U\|_F^2+\|V\|_F^2)$；常加偏置、学习率调度、负采样/隐式反馈变体。工业推荐多采用这一类及其扩展。

**合成算例为什么能精确恢复**：R 由秩 2 的 U、V 精确生成，SVD 的两个非零奇异值捕获全部信息；遮住 3 个位置后，观测矩阵仍保留足够的秩 2 结构，迭代 SVD 把缺失位置从 0 初始化逐步拉回低秩流形，最终收敛到真实值。若秩估计错误（取 r=1 或 r=3）、缺失比例过高、或数据含噪声，恢复误差会显著增大。

**冷启动与评估**：新用户/新物品没有历史评分，低秩模型无法给出个性化预测；需要内容特征、热门兜底、探索（bandit）。评估不能只看重构 RMSE：离线评分预测与线上排序目标不一致，排序指标（Recall@K、NDCG、MAP）更贴近业务；还要看覆盖率、多样性、新颖性、流行度偏差、实时性与 A/B 实验。离线划分要按时间（避免未来信息泄漏），负样本要按曝光/点击日志构造；缺失非随机时，离线评估也可能有偏。

</details>

## NumPy 实现与预期输出

这一节用最小的 NumPy 代码把 PCA 手算算例走通：协方差特征分解、得分、重构误差、白化，以及“特征放大量纲”陷阱；末尾以注释给出 `sklearn` 对照。Cholesky、注意力、推荐系统的完整代码分别在前三节。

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

# 量纲陷阱：第一个特征整体放大 100 倍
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

输出：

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

结果与手算一致：特征值 3、1/3，解释方差 90%/10%，PC1 重构 SSE 为 1；SVD 奇异值 3、1，σ²/(n−1) 正好等于特征值；白化后协方差为单位阵；把第一个特征放大 100 倍后，第一主成分解释比例变为 99.9964%，说明量纲会扭曲 PCA。

## 面试高频与速查

**Q：PCA 的两种推导是什么？**
A：一是最大化投影方差：在 ‖w‖=1 约束下最大化 wᵀSw，拉格朗日给出 Sw=λw，最大方向是最大特征值对应的特征向量；二是最小化秩 k 重构误差：把样本投影到 k 维子空间，最小误差等于被丢弃的奇异值平方和，最优子空间由前 k 个特征向量张成。两种视角给出相同的主成分。

**Q：PCA 为什么必须中心化？什么时候要标准化？**
A：不中心化时均值方向会被当成方差，第一主成分可能指向数据整体位置；`PCA` 默认中心化，`TruncatedSVD` 不中心化。标准化的目的是消除量纲：当特征单位不同或数值范围差异大时，方差大的特征会主导协方差，先 z-score 等价于对相关矩阵做 PCA；量纲相同且想保留原始方差信息时，只需中心化。

**Q：PCA 白化、ZCA 白化、标准化有什么区别？**
A：标准化只逐特征缩放，不消除特征间相关；PCA 白化 `Xc V Λ^{-1/2}` 旋转到主成分方向并把方差变为 1（协方差变单位阵）；ZCA 白化 `Xc V Λ^{-1/2} Vᵀ` 再旋回原坐标，欧氏距离更接近原数据；Cholesky 白化用 L⁻¹ 作用在中心化向量上，不旋转也不按方差排序。白化会放大小方差方向的噪声，要加 ε 或截断。

**Q：PCA 和 SVD 是什么关系？为什么实际用 SVD？**
A：`Xc = UΣVᵀ` 时，V 的列是主成分方向，S 的特征值是 σᵢ²/(n−1)，得分是 UΣ。直接对 Xc 做 SVD 不必构造 d×d 协方差矩阵、避免条件数平方，也便于处理 d≫n；PCA 截断到 k 等价于中心化数据的秩 k 最优近似（Eckart–Young）。

**Q：如何选择主成分个数 k？**
A：看解释方差比例（如 90%/95%/99%）、碎石图（碎石/肘部）、交叉验证或下游任务指标；也可以按存储/延迟预算反推 k。不要只追求重构误差最小；k 超过有效秩后收益递减，还会把噪声放进特征。无监督 PCA 的 k 与有监督任务的“最优 k”可能不同。

**Q：PCA 的数据泄漏怎么防？**
A：只在训练集上 `fit` 均值、标准差、PCA/白化参数，测试集只 `transform`；用 `Pipeline` 把预处理与模型绑在一起；交叉验证时每一折内重新 fit；时间序列按时间切分，别让未来信息进入训练。先对全体数据 fit 再切分，会让测试集信息通过均值、方差、主成分泄漏，离线指标虚高。

**Q：正定矩阵与 Cholesky 有什么用？为什么不用 `inv`？**
A：正定等价于特征值全正、对称矩阵顺序主子式全正、Cholesky 成功；用途包括二次型/椭球、优化中的局部极小（Hessian 正定）、协方差矩阵、高斯采样 `x=μ+Lz`、白化、logdet。Cholesky 计算量约为 n³/3，比显式求逆便宜且稳定；`inv` 既慢又放大误差，解方程应使用 `solve`/`cholesky`。`LinAlgError` 通常说明不正定、不对称或数值上接近奇异。

**Q：注意力的计算复杂度是多少？FlashAttention 改变了什么？**
A：`QKᵀ`、softmax、`AV` 都是 O(n²d) 量级，显式存 n×n 矩阵时显存 O(n²)。FlashAttention 是 IO 感知的分块精确注意力，通过重计算与片上存储避免物化完整 n×n 矩阵，显存降到 O(n)，计算量仍是 O(n²d)，不是近似；长序列还可考虑稀疏/滑动窗口、线性注意力、GQA/MQA。

**Q：KV Cache 怎么算？GQA/MQA 省在哪？**
A：MHA 每层每头缓存 K、V，元素数 `2×L×H×n×d_k`，字节数再乘 dtype 字节数；d_v≠d_k 时分别是 d_k、d_v。GQA 让多个查询头共享 H_kv 组 KV，缓存乘以 H_kv/H_q；MQA 是共享 1 组的特例。例：L=32、H=32、d_k=128、n=4096、fp16 → 2 GiB；GQA 8 组 → 0.5 GiB。缓存随 n 线性增长，长上下文是显存瓶颈；MLA 用低维潜向量压缩 KV，是另一条折中路线。

**Q：打分矩阵低秩，为什么注意力矩阵不一定低秩？**
A：`S=QKᵀ/√d_k` 的秩 ≤ min(n,d_k)，但 softmax 是逐元素非线性，`A=D⁻¹exp(S)` 的秩可能远大于 S，甚至满秩；n=4、d_k=1 时 rank(S)=1、rank(A)=4 就是例子。所以“低秩注意力”方法需要额外把 K、V 投影到低维（Linformer）或把 softmax 换成核特征（线性注意力），不能直接对 A 做低秩分解来省计算。

**一句话记住**：

- PCA = 中心化 + 找协方差最大方差方向；最大方差与最小重构误差等价；`PCA = SVD(Xc)`。
- 中心化必需，标准化看量纲，白化会放大噪声；所有预处理只在训练集 fit。
- 正定：特征值全正 / 顺序主子式全正 / Cholesky 成功；`A=LLᵀ` 用于解方程、采样、白化、logdet。
- 注意力：`S=QKᵀ/√d_k`、逐行 softmax、`O=AV`；复杂度 O(n²d)，softmax 不保持秩；KV Cache = `2×L×H×n×d_k×字节数`，GQA/MQA 共享 KV。
- 推荐低秩分解要处理缺失、冷启动与流行度偏差；只对观测位置拟合，用排序指标与 A/B 验证。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 第一主成分几乎等于均值方向，解释比例异常高 | 对原始数据直接做 PCA/SVD，未中心化 | 先按列减均值；`PCA` 默认中心化，`TruncatedSVD` 不中心化，需自行处理 |
| 某个量纲大的特征主导了所有主成分 | 未标准化，协方差被大方差特征支配 | 量纲不同或数值范围差异大时先 `StandardScaler`；此时等价于对相关矩阵做 PCA |
| 训练集/测试集划分后又在全体数据上拟合 PCA | 测试集的均值、方差与主成分泄漏进训练 | 只在训练集上 `fit`，测试集只 `transform`；预处理放进 Pipeline |
| 对接近奇异的协方差做白化，噪声被放大 | 除以 √λᵢ 时小特征值使方差倒数巨大 | 截断小主成分或使用正则化 λᵢ+ε；检查条件数与奇异值谱 |
| 用 `cholesky` 时出现 `LinAlgError` | 矩阵不正定（半正定、含负特征值或数值误差） | 先检查顺序主子式/特征值；半正定用 `eigh` 或加抖动 εI；确认对称性 |
| 注意力 softmax 按列而不是按行做 | 混淆“每个 query 对所有 key 的分布” | 检查 `axis=-1`；确认 A 行和为 1；掩码在 softmax **之前**加 |
| 认为打分低秩所以注意力矩阵低秩 | 逐元素 softmax 不保持秩；S 与 A 的秩无必然大小关系 | 区分 logits 与 attention weights；低秩注意力方法需额外投影或线性化 |
| 把 KV Cache 说成“可无损压缩成 KᵀV” | 精确 softmax 的分母依赖全部 key，输出并非线性函数 | 区分线性注意力与 softmax 注意力；KV Cache 压缩是近似方案（低秩投影、跨头共享、潜向量） |
| 把评分矩阵的缺失值当 0 直接做 SVD | 缺失不是真实评分，零值会严重偏置低秩结构 | 先掩码；用均值/偏置初始化 + 迭代 SVD、ALS 或带正则的矩阵分解；只在已观测位置计算损失 |
| 协方差/相关系数算错，主成分方向与业务直觉相反 | 行/列约定混淆：每行样本 vs 每列样本；忘记 ddof | 明确 `X` 是 n×d（行样本）；用 `np.cov(X, rowvar=False)` 对照；标准化后再看相关矩阵 |
| `whiten=True` 后模型效果变差或出现 NaN | 小方差方向被放大、或特征值接近 0 | 检查 `explained_variance_` 最小值；限制 k、加 ε、关闭 whiten 先验证；不要对秩亏数据全量白化 |
| 注意力行和为 0 或出现 NaN | 整行被掩码成 −∞、softmax 前未减最大值导致溢出 | 保证每行至少一个可见 token（如保留自身）；softmax 前减行最大值；检查 mask 与 dtype |
| KV Cache 显存估算与实际差 2 倍/4 倍 | 漏了 K+V、漏了层数/头数、dtype 字节数或 GQA 组数 | 用 `2×L×H×n×d_k×bytes` 重新核对；d_v≠d_k 时分列；GQA 用 H_kv 替换 H；把中间激活/临时缓冲也算上 |
| 推荐离线 RMSE 很好，线上效果差 | 缺失非随机、时间泄漏、冷启动、流行度偏差、目标不一致 | 按时间切分；掩码只对观测位置；加偏置/内容特征；评估 NDCG/Recall/A-B；监控长尾与冷启动 |
| 用 `eigh` 处理非对称协方差或注意力矩阵 | 输入不对称或数值误差导致轻微不对称 | 先检查 `max |A−Aᵀ|`；协方差用 `Xc.T @ Xc` 天然对称；注意力矩阵不需要特征分解 |

### 排错命令与定位步骤

```bash
# 1) PCA 自检：中心化是否为零、特征值与 SVD 是否一致、解释方差比例
python - <<'PY'
import numpy as np
rng = np.random.default_rng(0)
X = rng.normal(size=(50, 5)) @ rng.normal(size=(5, 5))
Xc = X - X.mean(axis=0)
S = Xc.T @ Xc / (len(X) - 1)
w, V = np.linalg.eigh(S)
w = w[::-1]
_, s, _ = np.linalg.svd(Xc, full_matrices=False)
print("mean(Xc) max:", f"{np.abs(Xc.mean(axis=0)).max():.2e}")
print("eig(S) desc:", np.round(w, 4))
print("sigma^2/(n-1):", np.round(s**2 / (len(X) - 1), 4))
print("explained ratio:", np.round(w / w.sum(), 4))
PY

# 2) 标准化/白化自检：协方差是否为单位阵，条件数是否改善
python - <<'PY'
import numpy as np
rng = np.random.default_rng(0)
X = rng.normal(size=(200, 4)) * np.array([1000., 1., 0.1, 10.])
Xs = (X - X.mean(axis=0)) / X.std(axis=0, ddof=1)
print("cond raw:", f"{np.linalg.cond(X - X.mean(axis=0)):.2e}", "cond std:", f"{np.linalg.cond(Xs):.2e}")
U, s, Vt = np.linalg.svd(Xs - Xs.mean(axis=0), full_matrices=False)
Z = (Xs - Xs.mean(axis=0)) @ Vt.T / (s / np.sqrt(len(X) - 1))
print("whitened cov max offdiag:", f"{np.abs(np.cov(Z, rowvar=False) - np.eye(4)).max():.2e}")
PY

# 3) Cholesky 失败诊断：对称性、特征值、加抖动
python - <<'PY'
import numpy as np
A = np.array([[1., 2.], [2., 1.]])            # 不定
print("symmetric:", np.allclose(A, A.T), "eig:", np.linalg.eigvalsh(A))
try:
    np.linalg.cholesky(A)
except np.linalg.LinAlgError as e:
    print("cholesky failed:", type(e).__name__)
A2 = A + 3.0 * np.eye(2)                      # 加抖动后正定
print("with jitter eig:", np.linalg.eigvalsh(A2), "L:\n", np.linalg.cholesky(A2))
PY

# 4) 注意力形状/行和/掩码自检：避免 axis 错、掩码顺序错
python - <<'PY'
import numpy as np
rng = np.random.default_rng(0)
Q = rng.normal(size=(6, 4)); K = rng.normal(size=(6, 4)); V = rng.normal(size=(6, 3))
S = Q @ K.T / np.sqrt(4)
A = np.exp(S - S.max(axis=1, keepdims=True)); A /= A.sum(axis=1, keepdims=True)
print("A shape:", A.shape, "row sums:", np.round(A.sum(axis=1), 6))
mask = np.tril(np.ones((6, 6), dtype=bool))
Ac = np.exp(np.where(mask, S, -np.inf) - np.where(mask, S, -np.inf).max(axis=1, keepdims=True))
Ac = np.where(mask, Ac / Ac.sum(axis=1, keepdims=True), 0.0)
print("upper max:", Ac[np.triu(np.ones((6, 6), dtype=bool), 1)].max())
PY

# 5) KV Cache 显存估算：MHA / GQA / 不同上下文长度
python - <<'PY'
def kv_gib(L, H, n, dk, bpe=2, groups=None):
    h = H if groups is None else groups
    return 2 * L * h * n * dk * bpe / 2**30
for n in (1024, 4096, 8192):
    print(f"n={n}: MHA={kv_gib(32, 32, n, 128):.2f} GiB, GQA8={kv_gib(32, 32, n, 128, groups=8):.2f} GiB")
PY
```

定位顺序建议：**先验数据**（中心化、量纲、NaN、对称性）→ **再看分解**（特征值/SVD/解释方差、cholesky 是否成功）→ **再看模型**（注意力形状、行和、掩码、KV 公式）→ **最后看评估**（训练/测试切分、离线指标、线上 A/B）。遇到“主成分方向奇怪”先查是否忘了中心化/标准化；遇到“注意力 NaN”先查整行掩码与 softmax 数值稳定；遇到“显存超了”先按公式逐项核对。

### 工程实践建议

- **预处理只 fit 训练集**：标准化、PCA、白化、缺失填充的参数都只在训练集拟合；用 `Pipeline` 固化，测试/线上只 `transform`。
- **先中心化再决定是否标准化**：量纲不同或范围差异大就标准化；标准化会改变“方差”定义，需在模型卡中写清楚。
- **白化要保守**：默认不白化；需要时限制 k、加 ε，检查小特征值；图像任务可对比 PCA 白化与 ZCA 白化的下游效果。
- **Cholesky 前先验对称正定**：`np.allclose(A, A.T)`、`eigvalsh(A).min() > 0`；半正定/数值近似时加抖动或改用 `eigh`；不要对非对称矩阵直接 `cholesky`。
- **注意力实现用成熟库**：训练用 PyTorch `scaled_dot_product_attention`、FlashAttention；自己写时注意行 softmax、mask 顺序、−∞ 处理、dtype（fp16 的 softmax 要减最大值）。
- **KV Cache 预算先行**：上线前按公式估算每请求显存与最大并发；考虑 GQA/MQA、量化、分页、前缀缓存；长上下文要单独压测，别只看平均长度。
- **推荐/矩阵分解别只看 RMSE**：按时间切分、掩码评估、看 Recall@K/NDCG；处理冷启动与长尾；监控流行度偏差与反馈回路。
- **记录诊断**：把解释方差比例、k、whitening、rank、条件数、注意力形状、KV 估算写入日志/模型卡，方便回溯与 A/B 分析。

## 实战小任务（项目实战）：PCA 图像压缩 + 注意力小实验

这是本课程的收尾项目：把第 7 章的 SVD 压缩与本章的 PCA、注意力、KV Cache 串成一个小而完整的工程。跑通后，你应当能对着一张图说清“为什么 k=3 就够、为什么 99.9% 能量反而跳进噪声”，也能对一个注意力实现说清“形状、行和、掩码、秩、显存公式”。

### 项目目标

- 实现一条可复现的 PCA 图像压缩流水线：生成数据 → 中心化 → SVD → 能量/存储/误差表 → 选 k → 重建并保存图像。
- 实现一个注意力小实验：缩放点积、逐行 softmax、因果掩码、`d_k=1` 时的秩对比、KV Cache 显存估算。
- 用断言把关键恒等式固定下来（中心化、正交、白化、重构误差、行和、掩码、KV 公式），做到“跑一条命令就知道对不对”。
- 形成可写进简历/面试的项目叙述：输入是什么、怎么选 k、误差/存储如何权衡、KV Cache 为什么随序列长度线性涨。

### 项目结构

```text
ml_linalg_lab/
├── README.md              # 运行方式、预期输出、验收标准
├── requirements.txt       # numpy>=1.24（本项目不依赖 sklearn / matplotlib）
├── make_data.py           # 生成 data/image.npy 与 data/samples.npy
├── pca_compress.py        # PCA 图像压缩：能量/存储/误差表 + PGM 可视化
├── attention_lab.py       # 注意力：形状、行和、因果掩码、秩、KV Cache 估算
├── checks.py              # 验收断言（CI 风格，失败即报错）
├── data/                  # 运行 make_data.py 后生成（不提交仓库）
│   ├── image.npy          # 64×64 合成灰度图
│   └── samples.npy        # 40×5 样本表（用于 PCA / 白化验收）
└── out/                   # 运行 pca_compress.py 后生成
    ├── orig.pgm
    └── k3.pgm
```

环境：Python 3.10+、NumPy 1.24+（本项目在 Python 3.12.14 + NumPy 2.3.5 上验证）。无需 GPU、无需联网、不依赖外部数据。

### 运行方式

```bash
# 在项目根目录执行；先装依赖，再按顺序生成数据、跑实验、做验收
cd ml_linalg_lab
python -m pip install -r requirements.txt
python make_data.py
python pca_compress.py
python attention_lab.py
python checks.py
```

`requirements.txt` 内容只有一行：`numpy>=1.24`。建议按上面顺序运行；`checks.py` 依赖前三个脚本生成的数据与输出。Windows 下 `python` 换成你的解释器路径即可；bash 脚本不是必需的。

### README.md（模板）

```markdown
ml_linalg_lab：PCA 图像压缩 + 注意力小实验

环境：Python 3.10+、NumPy 1.24+（本机在 Python 3.12.14 + NumPy 2.3.5 验证）

运行（在项目目录下）：
    python make_data.py
    python pca_compress.py
    python attention_lab.py
    python checks.py

预期：
    - checks.py 输出 all project checks passed
    - pca_compress.py 输出 k(95%, 99%, 99.9%) = 3 3 19
    - attention_lab.py 中 d_k=1 时 rank(S)=1、rank(A)=8；
      n=4096 时 MHA=2.00 GiB、GQA(8 组)=0.50 GiB

验收：运行 checks.py 输出 all project checks passed；输出物为 out/orig.pgm 与 out/k3.pgm（各 4109 字节）。
```

### 关键代码 1：make_data.py

```python
import numpy as np
from pathlib import Path

OUT = Path(__file__).resolve().parent / "data"
OUT.mkdir(exist_ok=True)

rng = np.random.default_rng(2026)

# 1) 合成图：低秩结构 + 噪声
m = n = 64
u = np.linspace(0.0, 1.0, m)[:, None]
v = np.linspace(0.0, 1.0, n)[None, :]
checker = ((np.arange(m)[:, None] + np.arange(n)[None, :]) % 2).astype(float)
img = (0.65 * np.sin(3 * np.pi * u) * np.cos(2 * np.pi * v)
       + 0.35 * (u + v)
       + 0.20 * checker
       + 0.15 * np.cos(2 * np.pi * u))
img += 0.02 * rng.normal(size=(m, n))
np.save(OUT / "image.npy", img)

# 2) 样本表：3 个相关特征 + 2 个噪声特征，40 个样本
z = rng.normal(size=(40, 2))
X = np.column_stack([
    2.0 * z[:, 0] + 0.1 * rng.normal(size=40),
    1.5 * z[:, 0] + 1.0 * z[:, 1] + 0.1 * rng.normal(size=40),
    0.8 * z[:, 1] + 0.1 * rng.normal(size=40),
    rng.normal(size=40),
    rng.normal(size=40),
])
np.save(OUT / "samples.npy", X)
print("wrote", OUT / "image.npy", img.shape, "range", round(float(img.min()), 3), round(float(img.max()), 3))
print("wrote", OUT / "samples.npy", X.shape)
```

### 关键代码 2：pca_compress.py

```python
import numpy as np
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "out"
OUT.mkdir(exist_ok=True)


def save_pgm(path, arr):
    """写 8 位 PGM（P5）；数值线性映射到 0..255，仅用于肉眼对比。"""
    lo, hi = float(arr.min()), float(arr.max())
    q = np.round((arr - lo) / (hi - lo) * 255).astype(np.uint8)
    with open(path, "wb") as f:
        f.write(f"P5\n{arr.shape[1]} {arr.shape[0]}\n255\n".encode("ascii"))
        f.write(q.tobytes())


def pca_fit(X, k):
    """X: m x n（每行一个样本）；返回均值、V_k、得分。"""
    mean = X.mean(axis=0)
    Xc = X - mean
    U, s, Vt = np.linalg.svd(Xc, full_matrices=False)
    V = Vt.T
    k = min(k, V.shape[1])
    scores = Xc @ V[:, :k]
    return mean, V[:, :k], scores, s


def pca_reconstruct(mean, Vk, scores):
    return mean + scores @ Vk.T


img = np.load(ROOT / "data" / "image.npy")
m, n = img.shape
mean, V, scores, s = pca_fit(img, n)
energy = np.cumsum(s**2) / np.sum(s**2)
print("image:", img.shape, "singular values[:4]:", np.round(s[:4], 2))
print("energy[:4]:", np.round(energy[:4], 4))

for k in (1, 2, 4, 8, 16):
    mean_k, Vk, scores_k, _ = pca_fit(img, k)
    rec = pca_reconstruct(mean_k, Vk, scores_k)
    rel = np.linalg.norm(img - rec, "fro") / np.linalg.norm(img, "fro")
    storage = k * (m + n + 1) + n          # 因子 + 均值
    print(f"k={k:2d}: rel_err={rel:.4f}, storage={storage}/{m * n} ({storage / (m * n) * 100:.1f}%), energy={energy[k - 1] * 100:.2f}%")

k95 = int(np.searchsorted(energy, 0.95) + 1)
k99 = int(np.searchsorted(energy, 0.99) + 1)
k999 = int(np.searchsorted(energy, 0.999) + 1)
print("k(95%, 99%, 99.9%) =", k95, k99, k999)

mean_k, Vk, scores_k, _ = pca_fit(img, k99)
rec99 = pca_reconstruct(mean_k, Vk, scores_k)
save_pgm(OUT / "orig.pgm", img)
save_pgm(OUT / f"k{k99}.pgm", rec99)
print("saved", OUT / "orig.pgm", "and", OUT / f"k{k99}.pgm")
```

### 关键代码 3：attention_lab.py

```python
import numpy as np

rng = np.random.default_rng(7)


def softmax_rows(S):
    S = S - S.max(axis=1, keepdims=True)
    E = np.exp(S)
    return E / E.sum(axis=1, keepdims=True)


def attention(Q, K, V, causal=False):
    d_k = Q.shape[1]
    S = Q @ K.T / np.sqrt(d_k)
    if causal:
        n = Q.shape[0]
        S = np.where(np.tril(np.ones((n, n), dtype=bool)), S, -np.inf)
    A = softmax_rows(S)
    return S, A, A @ V


n, d_k, d_v = 8, 4, 3
Q = rng.normal(size=(n, d_k))
K = rng.normal(size=(n, d_k))
V = rng.normal(size=(n, d_v))
S, A, O = attention(Q, K, V)
print("S:", S.shape, "A:", A.shape, "O:", O.shape)
print("max |A rowsum - 1|:", f"{np.abs(A.sum(axis=1) - 1).max():.2e}")
print("max |A V - O|:", f"{np.abs(A @ V - O).max():.2e}")

Sc, Ac, Oc = attention(Q, K, V, causal=True)
upper = np.triu(np.ones((n, n), dtype=bool), k=1)
print("causal upper max:", float(Ac[upper].max()), " rowsum:", f"{np.abs(Ac.sum(axis=1) - 1).max():.2e}")

# 低秩打分 vs 满秩注意力：d_k = 1
Q1 = rng.normal(size=(n, 1))
K1 = rng.normal(size=(n, 1))
V1 = rng.normal(size=(n, d_v))
S1, A1, _ = attention(Q1, K1, V1)
print("d_k=1: rank(S)=", np.linalg.matrix_rank(S1), " rank(A)=", np.linalg.matrix_rank(A1))


def kv_bytes(L, H, n, d_k, bytes_per=2, groups=None):
    h = H if groups is None else groups
    return 2 * L * h * n * d_k * bytes_per


for nseq in (1024, 2048, 4096, 8192):
    print(f"n={nseq:5d}: MHA={kv_bytes(32, 32, nseq, 128) / 2**30:.2f} GiB, "
          f"GQA(8组)={kv_bytes(32, 32, nseq, 128, groups=8) / 2**30:.2f} GiB")
```

### 关键代码 4：checks.py

```python
import numpy as np
from pathlib import Path

ROOT = Path(__file__).resolve().parent
img = np.load(ROOT / "data" / "image.npy")
X = np.load(ROOT / "data" / "samples.npy")

# --- PCA 验收 ---
mean = X.mean(axis=0)
Xc = X - mean
U, s, Vt = np.linalg.svd(Xc, full_matrices=False)
k = 3
Vk = Vt[:k].T
Z = Xc @ Vk
assert np.allclose(Xc.mean(axis=0), 0, atol=1e-10)
assert np.allclose(Vk.T @ Vk, np.eye(k), atol=1e-12)
evals = s[:k] ** 2 / (X.shape[0] - 1)
cov_z = np.cov(Z, rowvar=False, ddof=1)
assert np.allclose(np.diag(cov_z), evals, atol=1e-10)
assert np.allclose(cov_z - np.diag(np.diag(cov_z)), 0, atol=1e-10)
Zw = Z / np.sqrt(evals)
assert np.allclose(np.cov(Zw, rowvar=False, ddof=1), np.eye(k), atol=1e-10)
resid = Xc - (Xc @ Vk) @ Vk.T
assert np.isclose(np.sum(resid ** 2), np.sum(s[k:] ** 2), rtol=1e-10)

# --- 图像压缩验收 ---
_, s_img, _ = np.linalg.svd(img - img.mean(axis=0), full_matrices=False)
energy = np.cumsum(s_img ** 2) / np.sum(s_img ** 2)
assert energy[3] > 0.99
assert np.all(np.diff(s_img) <= 1e-10)

# --- 注意力验收 ---
def softmax(S):
    S = S - S.max(axis=1, keepdims=True)
    E = np.exp(S)
    return E / E.sum(axis=1, keepdims=True)

rng = np.random.default_rng(7)
n, dk = 8, 4
Q = rng.normal(size=(n, dk)); K = rng.normal(size=(n, dk)); V = rng.normal(size=(n, 3))
S = Q @ K.T / np.sqrt(dk)
A = softmax(S)
O = A @ V
assert np.allclose(A.sum(axis=1), 1, atol=1e-12)
assert O.shape == (n, 3)
mask = np.tril(np.ones((n, n), dtype=bool))
Ac = softmax(np.where(mask, S, -np.inf))
assert np.allclose(Ac[np.triu(np.ones((n, n), dtype=bool), 1)], 0)

# --- KV Cache 公式 ---
def kv_bytes(L, H, n, dk, bpe=2, groups=None):
    return 2 * L * (H if groups is None else groups) * n * dk * bpe

assert kv_bytes(32, 32, 4096, 128) == 2 * 2**30
assert kv_bytes(32, 32, 4096, 128, groups=8) == 2**29
print("all project checks passed")
```

### 预期输出

```text
# make_data.py
wrote .../data/image.npy (64, 64) range -0.656 1.593
wrote .../data/samples.npy (40, 5)

# pca_compress.py
image: (64, 64) singular values[:4]: [20.82  7.5   6.39  0.3 ]
energy[:4]: [0.8147 0.9205 0.9972 0.9973]
k= 1: rel_err=0.2600, storage=193/4096 (4.7%), energy=81.47%
k= 2: rel_err=0.1703, storage=322/4096 (7.9%), energy=92.05%
k= 4: rel_err=0.0311, storage=580/4096 (14.2%), energy=99.73%
k= 8: rel_err=0.0275, storage=1096/4096 (26.8%), energy=99.79%
k=16: rel_err=0.0212, storage=2128/4096 (52.0%), energy=99.88%
k(95%, 99%, 99.9%) = 3 3 19
saved .../out/orig.pgm and .../out/k3.pgm

# attention_lab.py
S: (8, 8) A: (8, 8) O: (8, 3)
max |A rowsum - 1|: 0.00e+00
max |A V - O|: 0.00e+00
causal upper max: 0.0  rowsum: 1.11e-16
d_k=1: rank(S)= 1  rank(A)= 8
n= 1024: MHA=0.50 GiB, GQA(8组)=0.12 GiB
n= 2048: MHA=1.00 GiB, GQA(8组)=0.25 GiB
n= 4096: MHA=2.00 GiB, GQA(8组)=0.50 GiB
n= 8192: MHA=4.00 GiB, GQA(8组)=1.00 GiB

# checks.py
all project checks passed
```

注意两个容易误读的点：

- `energy` 是按**中心化后的能量**算的，`rel_err` 的分母是**原图的 Frobenius 范数**，所以 `1 − rel_err²` 不等于 `energy`。例如 k=3 时 energy 为 99.72%，而相对误差约 3.2%（因为均值矩阵占了原图能量的一部分）。
- `k(99%)=3`，但 `k(99.9%)=19`：第 4 个奇异值只有 0.30，之后都是 0.3 左右的噪声；为了多 0.18% 的能量，存储从 11.0%（k=3）涨到 61.4%（k=19），相对误差只从 3.2% 降到 1.9%。这就是“有效秩”和“收益递减”。

### 验收标准

- `python make_data.py` 生成 `data/image.npy`（64×64，范围约 −0.66 到 1.59）与 `data/samples.npy`（40×5）；重复运行结果一致（固定种子 2026）。
- `python pca_compress.py` 输出上表；`k(95%, 99%, 99.9%) = 3 3 19`；`out/orig.pgm` 与 `out/k3.pgm` 存在，各 4109 字节（P5 头 + 4096 像素），肉眼看主要结构保留、噪声纹理被抹平。
- 能解释：k=3 时能量 99.72%、存储 11.0%、相对误差约 3.2%；k=4 存储 14.2%、误差 3.11%（第 4 个奇异值仅 0.30，收益很小）；k=19 存储 61.4%、误差 1.91%（追 99.9% 能量不划算）。
- `python attention_lab.py` 中 A 的行和误差约 1e-16、因果掩码上三角全 0、`d_k=1` 时 `rank(S)=1` 而 `rank(A)=8`；KV Cache 表中 n=4096 时 MHA 2.00 GiB、GQA(8 组) 0.50 GiB。
- `python checks.py` 输出 `all project checks passed`，退出码 0；断言覆盖：中心化、V_k 正交、得分协方差对角、白化后协方差为单位阵、重构误差等于尾部奇异值平方和、图像前 4 个成分能量 > 99%、注意力行和与掩码、KV 公式。
- 面试式口述：能在 2 分钟内讲清“这个项目里 PCA 做了什么、为什么 k=3、为什么 softmax 后秩会变大、KV Cache 怎么估”。

### 可选扩展

1. **真实图像**：用 Pillow 读一张灰度照片（`Image.open(p).convert("L")`，转 NumPy 数组），替换 `image.npy`，比较自然图与合成图的奇异值衰减、k=3/8/16 的视觉差异；注意真实图往往需要更多 k。
2. **白化对比**：在 `samples.npy` 上实现 PCA 白化、ZCA 白化与 Cholesky 白化，比较白化后数据的协方差、欧氏距离与下游线性回归误差；加 ε 观察小特征值的影响。
3. **注意力近似**：实现线性注意力（用 `elu(x)+1` 或 `cos` 特征映射），比较精确 softmax 与线性注意力的输出误差、显存与速度；或实现 Linformer 的 K/V 投影（随机投影矩阵，固定种子）并观察 k 对误差的影响。
4. **KV 预算器**：写一个命令行小工具，输入层数、头数、d_k、序列长度、dtype、GQA 组数，输出每请求与最大并发的显存估算；加入“前缀共享/分页”的简单模拟。
5. **推荐补全**：把 `samples.npy` 改造成带缺失的评分矩阵，比较“填 0 + SVD”“均值填充 + 迭代 SVD”“ALS”三种补全在留出位置上的 RMSE；注意按时间/用户切分，别泄漏。

## 本章小结

- 协方差 `S = XcᵀXc/(n−1)` 对称半正定；wᵀSw 是数据在 w 方向投影后的方差；相关矩阵按标准差归一化。PCA 的两条等价推导——最大化投影方差（Sw=λw）与最小化秩 k 重构误差——给出相同的主成分，解释方差比例为 λᵢ/Σλⱼ。
- 中心化必需，量纲不同需标准化；PCA 白化 `XcVΛ^{-1/2}` 使协方差为单位阵，ZCA 再旋回原坐标；PCA 等价于中心化数据 SVD：V 是主方向、方差 σᵢ²/(n−1)、得分 UΣ。
- 正定矩阵的二次型等值面是椭球；Cholesky `A=LLᵀ` 用于三角求解、高斯采样、白化与 logdet，计算量约 n³/3，但要求正定；`inv` 不划算，`LinAlgError` 先查对称与特征值。
- 注意力用 `S=QKᵀ/√d_k`、逐行 softmax 得行随机矩阵 A、输出 `O=AV`；rank(S) ≤ d_k，但 softmax 后 A 可满秩；KV Cache 规模 `2×L×H×n×d_k×字节数`，GQA/MQA 共享 KV，MLA 压缩潜向量，精确 softmax 不能只用 KᵀV 无损替代。
- 推荐系统用低秩分解 `R≈UVᵀ` 建模潜在因子；缺失要用掩码/矩阵补全处理，警惕缺失非随机、冷启动、流行度偏差与离线指标失真。
- 遇到问题先查：中心化/标准化、泄漏、特征值/奇异值谱、cholesky 失败原因、注意力 axis/掩码、KV 公式、推荐评估切分；工程上先算预算、再看指标、最后调模型。

至此，八章线性代数的主线全部走完。把这些工具组合起来，就是一套可复用的“矩阵思维”：看到数据先问形状与秩，看到变换先找子空间与奇异值，看到优化先写二次型与梯度，看到模型先拆成矩阵乘法与低秩近似。

## 动手练习与思考题

**练习 1**：对三个二维样本 (0, 0)、(2, 1)、(1, 2)，求均值、协方差矩阵、特征值与主成分方向，计算解释方差比例、得分；用第一主成分重构并求残差平方和。

<details>
<summary>参考答案与解题思路</summary>

均值为 (1, 1)，中心化数据为 (−1, −1)、(1, 0)、(0, 1)。于是

$$
X_c^TX_c=\begin{bmatrix}2&1\\1&2\end{bmatrix},\qquad
S=\frac12X_c^TX_c=\begin{bmatrix}1&0.5\\0.5&1\end{bmatrix}
$$

特征多项式 $(1-\lambda)^2-0.25=0$，故 $\lambda_1=1.5$、$\lambda_2=0.5$，特征向量为 $\mathbf{v}_1=\frac{1}{\sqrt2}(1,1)^T$、$\mathbf{v}_2=\frac{1}{\sqrt2}(1,-1)^T$。解释方差比例为 75% 与 25%，主成分为 $y_1=(x_1+x_2)/\sqrt2$、$y_2=(x_1-x_2)/\sqrt2$。得分：

$$
z_1=\left(-\sqrt2,\ \frac{1}{\sqrt2},\ \frac{1}{\sqrt2}\right),\qquad
z_2=\left(0,\ \frac{1}{\sqrt2},\ -\frac{1}{\sqrt2}\right)
$$

只用 PC1 重构：$\hat{\mathbf{x}}_i=\bar{\mathbf{x}}+z_{i1}\mathbf{v}_1$，三个样本分别重构为 (0, 0)、(1.5, 1.5)、(1.5, 1.5)。残差为 (0, 0)、(0.5, −0.5)、(−0.5, 0.5)，平方误差合计 0.5 + 0.5 = 1，与 $(n-1)\lambda_2=2\times0.5=1$ 一致。

```python
import numpy as np
# 三个样本：先中心化，再对协方差做特征分解
X = np.array([[0., 0.], [2., 1.], [1., 2.]])
Xc = X - X.mean(axis=0)
S = Xc.T @ Xc / (len(X) - 1)
w, V = np.linalg.eigh(S)
print("eig:", w[::-1], "explained:", (w / w.sum())[::-1])
print("scores:\n", np.round(Xc @ V[:, ::-1], 4))
```

</details>

**练习 2**：设 `A = [[9, 3, 3], [3, 5, 3], [3, 3, 6]]`。验证 A 正定，求 Cholesky 分解 `A = LLᵀ`，并解 `Ax = (3, 5, 6)`。

<details>
<summary>参考答案与解题思路</summary>

顺序主子式：

$$
\Delta_1=9>0,\qquad \Delta_2=9\cdot5-3\cdot3=36>0,\qquad \Delta_3=\det(A)=144>0
$$

故 A 正定。按 Cholesky 公式：$L_{11}=\sqrt9=3$；$L_{21}=3/3=1$；$L_{31}=3/3=1$；$L_{22}=\sqrt{5-1^2}=2$；$L_{32}=(3-1\cdot1)/2=1$；$L_{33}=\sqrt{6-1^2-1^2}=2$。于是

$$
L=\begin{bmatrix}3&0&0\\1&2&0\\1&1&2\end{bmatrix}
$$

验证 $LL^T=\begin{bmatrix}9&3&3\\3&5&3\\3&3&6\end{bmatrix}=A$。

解 $A\mathbf{x}=\mathbf{b}$：前代 $L\mathbf{y}=(3,5,6)^T$ 得 $\mathbf{y}=(1,2,1.5)^T$；回代 $L^T\mathbf{x}=\mathbf{y}$ 得 $\mathbf{x}=(-0.125,0.625,0.75)^T$，代回 $A\mathbf{x}=\mathbf{b}$ 成立。

```python
import numpy as np
# Cholesky 前先确认正定；这里直接分解并用三角求解回代
A = np.array([[9., 3., 3.], [3., 5., 3.], [3., 3., 6.]])
b = np.array([3., 5., 6.])
L = np.linalg.cholesky(A)
x = np.linalg.solve(L.T, np.linalg.solve(L, b))
print("L:\n", L)
print("x:", x, " residual:", f"{np.linalg.norm(A @ x - b):.2e}")
```

</details>

**练习 3**：设序列长度 n = 3、d_k = 3，取 Q = K = I₃，`V = [[1, 0], [0, 1], [1, 1]]`，并施加因果掩码（j > i 的分数置为 −∞）。求缩放分数 S、注意力矩阵 A 与输出 O，验证每行和为 1，并解释因果掩码的作用。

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

每行和均为 1。输出 $O=AV$：

$$
O=\begin{bmatrix}1&0\\0.3595&0.6405\\0.7355&0.7355\end{bmatrix}
$$

因果掩码保证第 i 个位置只聚合 $j\le i$ 的信息，防止训练时“看到未来”；掩码后的 A 是下三角矩阵，对角线不一定为 1，但行和仍为 1。

```python
import numpy as np
# Q = K = I，先缩放再按因果掩码置 -inf，最后逐行 softmax
n = 3
Q = K = np.eye(n)
V = np.array([[1., 0.], [0., 1.], [1., 1.]])
S = Q @ K.T / np.sqrt(n)
S = np.where(np.tril(np.ones((n, n), dtype=bool)), S, -np.inf)
A = np.exp(S - S.max(axis=1, keepdims=True)); A /= A.sum(axis=1, keepdims=True)
print("A:\n", np.round(A, 4))
print("row sums:", A.sum(axis=1), "\nO:\n", np.round(A @ V, 4))
```

</details>

**练习 4（思考题）**：

1. 设 Q 是 n×d_k、K 是 n×d_k，证明 `rank(QKᵀ) ≤ d_k`，并解释为什么 `A = softmax(QKᵀ/√d_k)` 的秩可能大于 d_k。
2. 取 L = 32、H = 32、d_k = 128、n = 4096、fp16。计算 KV Cache 的字节数；若改为 GQA，让 32 个查询头共享 8 组 KV，缓存变为多少？
3. 解释为什么对含缺失评分的矩阵直接做 SVD（把缺失值当 0）会产生偏差，并给出两种更合理的处理方式。

<details>
<summary>参考答案与解题思路</summary>

**第 1 问**：$QK^T$ 的每一列是 Q 的列的线性组合（系数来自 K 的对应列），所以 $\operatorname{rank}(QK^T)\le\operatorname{rank}(Q)\le d_k$；除以 $\sqrt{d_k}$ 不改变秩。softmax 是逐元素非线性：$A=D^{-1}\exp(S)$，逐元素指数不保持秩，$\exp(S)$ 的列一般不再是彼此的线性组合。本章代码中 n=4、d_k=1 时 rank(S)=1 而 rank(A)=4，故“logits 低秩”不能推出“attention 权重低秩”。

**第 2 问**：KV Cache 元素数为 $2\times L\times H\times n\times d_k$，字节数再乘每个元素的字节数（fp16 为 2）：

$$
2\times32\times32\times4096\times128\times2
=2\,147\,483\,648\ \text{bytes}=2\ \text{GiB}
$$

若 32 个查询头共享 8 组 KV，则 H 在缓存公式中由 32 变为 8：

$$
2\times32\times8\times4096\times128\times2
=536\,870\,912\ \text{bytes}=0.5\ \text{GiB}
$$

缓存降到原来的 1/4，代价是不同查询头共享部分键值表示，表达能力可能下降。

**第 3 问**：把缺失当 0 会让模型以为“用户非常不喜欢该物品”，把真实低秩结构拉向零；缺失又常非随机（用户更愿评价喜欢的物品），零填充会带来系统偏差。两种处理方式：只对已观测位置计算损失，用带正则的矩阵分解 $R_{ij}\approx\mu+b_i+c_j+u_i^Tv_j$，以 SGD 或 ALS 优化；或先用均值初始化，再迭代“截断 SVD → 用低秩近似补缺失 → 保持已观测值不变”。更完整的方案还会加入时间动态、内容特征与冷启动处理。

</details>
