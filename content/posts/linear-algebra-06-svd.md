---
category: 数学基础
date: 2026-11-29
draft: false
series: linear-algebra
series_order: 6
series_title: 线性代数直观讲义
tags: [线性代数, 数学基础]
title: 线性代数 06 · SVD 与数据降维
---

## 本篇你要学会

- 说出 SVD 的几何含义，理解为什么任意矩阵都能做奇异值分解
- 用截断 SVD 做低秩近似，并完成一次图像压缩
- 按“中心化、协方差、特征向量、投影”手写 PCA
- 用 scikit-learn 跑 PCA，并避开中心化、标准化和解释方差上的常见误区

### 任何矩阵都能分解

上一章我们用正交投影解决了最小二乘：$A$ 列满秩时 $A^TA$ 可逆，投影矩阵是 $A(A^TA)^{-1}A^T$。可如果矩阵不是列满秩，甚至不是方阵，又该怎么办？奇异值分解（Singular Value Decomposition）把这些限制全打破了：对任意 $m\times n$ 实矩阵 $A$，都有

$$A=U\Sigma V^T$$

其中 $U$ 是 $m\times m$ 正交矩阵，$V$ 是 $n\times n$ 正交矩阵，$\Sigma$ 是 $m\times n$ 的对角矩阵，对角元 $\sigma_1\ge\sigma_2\ge\cdots\ge\sigma_r>0$，其余为零；$r=\operatorname{rank}(A)$。这些 $\sigma_i$ 叫奇异值（Singular Values），$U$ 的列叫左奇异向量，$V$ 的列叫右奇异向量。写成列的形式，就是一个秩 1 矩阵的和：

$$A=\sum_{i=1}^{r}\sigma_i\vec{u}_i\vec{v}_i^T$$

几何解释是三步动作：$V^T$ 先把输入空间旋转到一组特殊方向，$\Sigma$ 沿这些方向按 $\sigma_i$ 拉伸（不够的方向压成零），$U$ 再把输出空间旋转到目标姿态。**任何矩阵都把单位圆或单位球映成椭圆或椭球**；奇异值就是椭圆各半轴的长度。旋转矩阵的奇异值全是 1（圆还是圆）；压扁的投影有一个奇异值为 0（圆变成线段）。不论 $A$ 是方是长是扁、是否满秩，这个“旋转、拉伸、再旋转”的描述都成立，这就是“任何矩阵都能分解”的几何内容。

它和特征分解的关系是：$A^TA$ 是实对称半正定矩阵，可以对角化，$V$ 的列正是 $A^TA$ 的标准正交特征向量，$\sigma_i^2$ 是对应的特征值；$U$ 的列是 $AA^T$ 的特征向量。这里有几个容易忽略的点：奇异值总是非负实数，而 $A$ 的特征值可以是负数或复数；$U$ 和 $V$ 一般不同；当 $m\ne n$ 时，$\Sigma$ 不是方阵，$U$ 和 $V$ 的尺寸也不同。实际代码里如果内存紧张或用不到完整的 $U$，可以设 `full_matrices=False` 取经济型分解，此时 $U$ 是 $m\times k$、$V^T$ 是 $k\times n$，$k=\min(m,n)$。

```python
import numpy as np

A = np.array([[1.0, 2.0], [2.0, 4.0], [3.0, 6.0]])   # 3x2，秩为 1
U, s, Vt = np.linalg.svd(A)                            # 默认 full_matrices=True
print(U.shape, s.shape, Vt.shape)                      # (3, 3) (2,) (2, 2)
print(np.round(s, 3))                                  # [8.367 0.   ]
Sigma = np.zeros((3, 2))
Sigma[:2, :2] = np.diag(s)
print(np.allclose(U @ Sigma @ Vt, A))                  # True
```

注意 `np.linalg.svd` 返回的 $s$ 是一维数组，只有 $\min(m,n)$ 个值，而且已经按降序排好；要复原矩阵必须自己把它放进 $m\times n$ 的 $\Sigma$ 里。矩阵 $A$ 的奇异值 8.367 和 0 说明它尽管是 $3\times2$，实际只有一维信息：两列成比例。

### 低秩近似与图像压缩

把奇异值按从大到小排，最能描述矩阵能量的项排在前面。只保留前 $k$ 项，得到

$$A_k=\sum_{i=1}^{k}\sigma_i\vec{u}_i\vec{v}_i^T=U_k\Sigma_kV_k^T$$

这叫截断 SVD（Truncated SVD）。Eckart-Young 定理告诉我们，在所有秩不超过 $k$ 的矩阵中，$A_k$ 在 Frobenius 范数（所有元素平方和开根）和谱范数（最大奇异值）意义下都是对 $A$ 最好的近似，误差的平方正好是被丢掉的奇异值平方和：$\|A-A_k\|_F^2=\sum_{i>k}\sigma_i^2$。奇异值衰减得越快，低秩近似的误差就越小，说明数据实际上只占一个低的维数。

图像天然适合做这个实验。一张灰度图是 $m\times n$ 的像素矩阵；自然图像的奇异值通常前几十个很大，之后迅速变小，因此只存前 $k$ 个奇异值和对应的左右向量，就能以很小的误差重建画面。存储量的对比也很直观：原图要存 $mn$ 个数，截断后存 $k(m+n+1)$ 个数。下面用一个程序生成的 $256\times256$ 图像演示，换成真实照片只需改两行。

```python
import numpy as np

rng = np.random.default_rng(0)
y, x = np.mgrid[-1:1:256j, -1:1:256j]
img = 0.5 + 0.3 * x + 0.2 * np.sin(6 * y)          # 平滑背景
img[(x - 0.1) ** 2 + (y + 0.1) ** 2 < 0.25] = 0.95  # 一个亮圆
img = np.clip(img + 0.02 * rng.standard_normal(img.shape), 0, 1)

U, s, Vt = np.linalg.svd(img, full_matrices=False)
m, n = img.shape
for k in (4, 16, 64):
    approx = U[:, :k] @ np.diag(s[:k]) @ Vt[:k, :]
    print(k, "误差", round(np.linalg.norm(img - approx), 2),
          "存储", k * (m + n + 1))
```

输出大致是 $k=4$ 时误差 11.53、存 2052 个数，$k=16$ 时误差 6.09、存 8208 个数，$k=64$ 时误差 3.63、存 32832 个数。原图是 65536 个数，所以 $k=16$ 时存储降到约八分之一，Frobenius 相对误差约 3.7%；$k=64$ 存储减半，误差约 2.2%，收益已经不大。误差下降越来越慢，正是奇异值衰减后剩下的项贡献很小的体现。要看真实照片，只需改两行：在开头加 `from PIL import Image`（需要 Pillow），再把图像那行换成 `img = np.asarray(Image.open("photo.jpg").convert("L"), dtype=float) / 255`，其余不变。

这里有一个必须说清的边界：上面的“存储”只是裸浮点数的个数，真正存成文件还要经过量化、编码；经典 JPEG 用的是离散余弦变换，不是 SVD。这个实验的价值在于让你亲眼看到“低秩约等于省空间、丢细节”，以及“误差和奇异值平方和”这个可计算的量。生产系统里的推荐、文本主题建模、去噪，用的都是同一个截断思想。

### PCA：中心化、协方差与投影

主成分分析（Principal Component Analysis）回答的是另一个问题：一堆高维数据点，主要沿着哪些方向散布？它把数据投影到方差最大的几个方向上，用更少的坐标尽可能保留变化。流程可以手写得很清楚：

1. **中心化**：每个特征减去它的均值，$X_c=X-\bar X$，让数据的重心回到原点。这一步不能省——PCA 找的是过原点的方向；不中心化，均值方向会混进主成分，降维结果被整体的位置而不是散布主导。
2. **算协方差**：$C=\frac{1}{n-1}X_c^TX_c$，对角线是各特征的方差，非对角线是两两协方差。
3. **特征分解**：解 $C\vec{v}_i=\lambda_i\vec{v}_i$，把特征值降序排列；特征向量 $\vec{v}_i$ 就是主方向，$\lambda_i$ 是该方向上的方差。
4. **投影降维**：取前 $k$ 个特征向量组成 $V_k$，$Z=X_cV_k$ 就是降维后的坐标，也叫主成分得分（Scores）。每个主成分的解释方差（Explained Variance）占比是 $\lambda_i/\sum_j\lambda_j$。

为什么要解特征值？把“找单位方向 $\vec{w}$ 使投影方差 $\vec{w}^TC\vec{w}$ 最大”写成带约束的优化，用拉格朗日乘子求导，得到的方程恰好就是 $C\vec{w}=\lambda\vec{w}$。也可以用 SVD 来算：$X_c=U\Sigma V^T$，则 $V$ 的列与协方差特征向量相同，$\sigma_i^2/(n-1)=\lambda_i$，主成分得分就是 $U\Sigma$ 的前 $k$ 列。数值上通常更推荐 SVD 路线，因为它不显式构造 $X_c^TX_c$，在特征数很多时更快也更稳。

```python
import numpy as np

rng = np.random.default_rng(0)
# 150 个样本、4 个特征，实际由 2 个潜在因子生成
X = rng.standard_normal((150, 2)) @ rng.standard_normal((2, 4)) \
    + 0.1 * rng.standard_normal((150, 4))
Xc = (X - X.mean(axis=0)) / X.std(axis=0)       # 中心化 + 标准化
C = Xc.T @ Xc / (len(X) - 1)                     # 协方差矩阵
w, V = np.linalg.eigh(C)                         # 对称矩阵，用 eigh
order = np.argsort(w)[::-1]
w, V = w[order], V[:, order]
Z = Xc @ V[:, :2]
print(np.round(w[:2] / w.sum(), 3))              # 前两个主成分的方差占比
print(Z.shape)                                   # (150, 2)
```

`eigh` 返回的特征值是从小到大的，必须用 `argsort` 再反序；`svd` 返回的奇异值则已降序。这两个 API 的约定相反，是常见的出错点。代码里除以 `X.std` 是标准化，不是 PCA 本身的步骤，下一节会专门讨论什么时候该做。

### scikit-learn 实践与注意事项

实际项目里不必手写上面的流程。scikit-learn 的 `PCA` 会自动中心化、用 SVD 求解，并给出解释方差占比和主方向。以经典的鸢尾花数据为例（4 个特征，3 个类别）：

```python
from sklearn.datasets import load_iris
from sklearn.preprocessing import StandardScaler
from sklearn.decomposition import PCA

X, y = load_iris(return_X_y=True)
X_std = StandardScaler().fit_transform(X)      # 先标准化，再 PCA
pca = PCA(n_components=2)
Z = pca.fit_transform(X_std)
print(Z.shape)                                      # (150, 2)
print(pca.explained_variance_ratio_)                # 两个主成分各自的比例
print(pca.components_.shape)                         # (2, 4)：每行是一个主方向
```

在 scikit-learn 1.x 上，对标准化后的鸢尾花数据，前两个主成分大约解释了 95.8% 的方差；如果只用中心化、不标准化，前两个主成分会解释约 97.8%，但第一主方向主要由花瓣长度决定（载荷约 0.86）。两种结果哪个“对”没有绝对答案，取决于你关不关心特征的量纲：特征单位不同（厘米、千克、秒）时必须标准化，否则大单位、大数值的特征会霸占方差；特征本来就同尺度、且希望保留绝对变化的信息时，可以只中心化。`PCA` 不会替你标准化——它只中心化，这是最容易踩的坑之一。

`PCA` 还提供一些方便的选项：`n_components` 取 $0$ 到 $1$ 之间的小数时，会自动选择累计解释方差达到该比例所需的最少主成分（例如 0.95 表示保留 95%）；`components_` 是主方向矩阵，每行是一个主方向；`explained_variance_` 是各主成分的方差。使用时注意以下几点：PCA 是无监督的，它最大化的只是输入 $X$ 的方差，而不是“对预测 $y$ 最有用的方向”——一个方差很小的方向完全可能把类别分得很开；主成分是原始特征的线性组合，解释性通常不如原始特征，若要看每个特征的贡献，可以检查 `components_` 的载荷（Loadings）；PCA 对量纲、离群点和非线性结构都敏感，数据里有异常值时应先检查或使用稳健的预处理；主成分的符号是任意的，正负翻转不影响投影结果。

## 常见的坑

1. **PCA 前不中心化，或该标准化时不标准化**。`sklearn` 的 `PCA` 会自动中心化，但不会自动标准化；量纲不同的特征不做标准化，结果会被大方差特征完全主导。手写 PCA 时必须自己减均值。
2. **把特征值和奇异值混用、把排序约定搞反**。`eigh` 升序、`svd` 降序；协方差特征值与奇异值的关系是 $\lambda_i=\sigma_i^2/(n-1)$，差一个因子就会算错解释方差。
3. **把 PCA 当特征选择**。主成分是所有特征的线性组合，不是挑出来的某几列；它可能把几个原始特征混在一起，丧失可解释性。若想选列，请用特征选择方法。
4. **认为方差最大的方向一定对预测最重要**。PCA 是无监督降维；分类任务中真正区分类别的方向可能方差很小。做监督任务时不要盲目用 PCA 代替特征工程。
5. **把截断 SVD 的“存储个数”当成真实压缩率**。低秩近似只是减少数值个数，真正压缩还要量化和编码；图像压缩实验也不能说明 JPEG 用了 SVD。
6. **忘记降维后可以近似还原**。只做中心化时，`Z = Xc V_k` 之后可用 `Z @ V_k.T + mean` 近似还原原数据；如果还做过标准化，要先乘回标准差再加均值。还原是近似的，信息损失不可逆，评估时要把还原误差算出来。

## 小结

- 任意矩阵都有 SVD：$A=U\Sigma V^T$，几何上是旋转、沿奇异值拉伸、再旋转；非零奇异值的个数就是秩。
- 截断 SVD 给出最优低秩近似，误差平方等于被丢弃奇异值的平方和；图像压缩是理解它的直接方式，但不是主流编码方案。
- PCA 用“中心化、协方差、特征分解、投影”找到最大方差方向；用 SVD 计算更稳，主成分方差是奇异值平方除以 $n-1$。
- 标准化只在量纲或尺度需要统一时做；PCA 是无监督线性方法，解释方差高不等于预测效果好。
- 把向量、矩阵、行列式、特征值、正交投影与 SVD 串起来，你会看到它们都在回答同一个问题：线性变换究竟对空间做了什么。

## 动手练习

1. 用 SVD 验证一个 $4\times3$ 随机整数矩阵的秩等于非零奇异值的个数，并检查重构误差。提示：`np.linalg.svd`，再用 `full_matrices=False` 拼回原矩阵；秩可用 `matrix_rank` 对照。
2. 在图像压缩例子里试 $k=1,2,4,8,16,32,64$，记录误差随 $k$ 的变化并解释为什么下降越来越慢。提示：把循环里的 `k` 换成列表；误差用 `np.linalg.norm(img - approx)`，它是 Frobenius 范数。
3. 对鸢尾花数据先不标准化做 PCA，比较前两个主成分的解释方差占比（约 97.8%）与标准化后的结果（约 95.8%），并说明差异来源。提示：不标准化时 `PCA(n_components=2).fit_transform(X)`；看各特征的方差大小。
