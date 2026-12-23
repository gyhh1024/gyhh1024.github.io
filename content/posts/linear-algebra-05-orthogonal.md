---
category: 数学基础
date: 2026-11-28
draft: false
series: linear-algebra
series_order: 5
series_title: 线性代数直观讲义
tags: [线性代数, 数学基础]
title: 线性代数 05 · 正交性与最小二乘
---

## 本篇你要学会

- 解释正交基为何“好算”、正交矩阵为何“保长度”
- 会用格拉姆-施密特正交化把一组向量变成正交基
- 读懂 QR 分解，并知道它和最小二乘的关系
- 推导投影矩阵，手算一道直线拟合并用 NumPy 验证

### 正交向量与正交基

上一章提到，实对称矩阵可以被正交矩阵对角化。这一章把“正交”本身拿出来细看。两个向量正交（Orthogonal）就是点积为零：$\vec{u}\cdot\vec{v}=0$。一组两两正交且长度为 1 的向量叫标准正交组（Orthonormal Set）；若它还能张成整个空间，就是标准正交基（Orthonormal Basis）。最常见的例子是坐标轴 $\hat{i},\hat{j}$；旋转矩阵的列也是。

正交基的最大好处是**坐标可以靠点积直接读出来**。对标准正交基 $\vec{q}_1,\dots,\vec{q}_n$，若 $\vec{x}=\sum_i c_i\vec{q}_i$，两边与 $\vec{q}_j$ 做点积，正交性把所有 $i\ne j$ 的项都消掉，得到

$$c_j=\vec{q}_j\cdot\vec{x}$$

若正交基只是两两正交、尚未单位化，则用 $c_j=\frac{\vec{q}_j\cdot\vec{x}}{\vec{q}_j\cdot\vec{q}_j}$。对比一般基需要解一个线性方程组才能求坐标，这个差别在数值计算和推导里被反复利用。正交基还有勾股定理的版本：$\|\vec{x}\|^2=\sum_j(\vec{q}_j\cdot\vec{x})^2$，各分量互不干扰。

由标准正交列组成的方阵叫正交矩阵（Orthogonal Matrix），满足 $Q^TQ=I$，于是 $Q^{-1}=Q^T$，求逆只需转置。它保持向量长度和夹角：

$$\|Q\vec{x}\|=\|\vec{x}\|,\qquad (Q\vec{x})\cdot(Q\vec{y})=\vec{x}\cdot\vec{y}$$

几何上，正交矩阵就是“旋转，或者旋转后反射”。它的行列式是 $\pm1$：$+1$ 是纯旋转，$-1$ 包含一次镜像；两种都保长度。数值上，正交矩阵的条件数（Condition Number）是 1，不会把误差放大，这也是 QR、SVD 这类算法都喜欢用正交矩阵的原因。

```python
import numpy as np

th = np.deg2rad(30)
Q = np.array([[np.cos(th), -np.sin(th)],
              [np.sin(th),  np.cos(th)]])

print(np.allclose(Q.T @ Q, np.eye(2)))        # True
v = np.array([3.0, 4.0])
print(np.linalg.norm(Q @ v), np.linalg.norm(v))   # 5.0 5.0
print(round(np.linalg.det(Q), 6))             # 1.0
```

### 格拉姆-施密特正交化

手头有一组线性无关的向量，如何把它们变成正交基？格拉姆-施密特正交化（Gram-Schmidt Orthogonalization）的思路是“一次只追加一个方向”：先取第一个向量；第二个向量减去它在第一个方向上的投影，剩下的部分自然与第一个正交；第三个向量减去它在已得两个方向上的投影，就与前两个都正交。公式是

$$\vec{u}_1=\vec{a}_1,\qquad \vec{u}_2=\vec{a}_2-\frac{\vec{a}_2\cdot\vec{u}_1}{\vec{u}_1\cdot\vec{u}_1}\vec{u}_1$$

$$\vec{u}_3=\vec{a}_3-\frac{\vec{a}_3\cdot\vec{u}_1}{\vec{u}_1\cdot\vec{u}_1}\vec{u}_1-\frac{\vec{a}_3\cdot\vec{u}_2}{\vec{u}_2\cdot\vec{u}_2}\vec{u}_2$$

最后每个 $\vec{u}_i$ 除以自身长度便可单位化。这个过程每一步都只做“减投影”，没有解方程，所以计算上很直接。

拿 $\vec{a}_1=(1,1,0)$、$\vec{a}_2=(1,0,1)$、$\vec{a}_3=(0,1,1)$ 走一遍：

$$\vec{u}_1=(1,1,0),\qquad \vec{u}_2=(1,0,1)-\frac12(1,1,0)=\left(\frac12,-\frac12,1\right)$$

$$\vec{u}_3=(0,1,1)-\frac12(1,1,0)-\frac13\left(\frac12,-\frac12,1\right)=\left(-\frac23,\frac23,\frac23\right)$$

单位化后得到 $\vec{q}_1=\frac{1}{\sqrt2}(1,1,0)$、$\vec{q}_2=\frac{1}{\sqrt6}(1,-1,2)$、$\vec{q}_3=\frac{1}{\sqrt3}(-1,1,1)$。你可以逐个点积验证它们两两正交。

```python
import numpy as np

def gram_schmidt(A):
    Q = []
    for a in A.T:                       # 逐列处理
        u = a.copy()
        for q in Q:
            u -= (q @ a) * q            # q 已单位化，减掉投影
        Q.append(u / np.linalg.norm(u))
    return np.column_stack(Q)

A = np.array([[1.0, 1.0, 0.0], [1.0, 0.0, 1.0], [0.0, 1.0, 1.0]])
Q = gram_schmidt(A)
print(Q)
print(np.round(Q.T @ Q, 6))             # 单位矩阵
```

这个实现有一个隐藏前提：每一步减完投影后剩下的向量不能是零向量，否则无法单位化。换句话说，输入列必须线性无关；若某一步得到零，说明该列落在前几列的张成空间里。经典格拉姆-施密特在接近线性相关时还会损失正交性，实际代码会做再正交化（Reorthogonalization，把投影再减一遍）或改用 Householder 变换，`np.linalg.qr` 用的就是后者。

### QR 分解

把格拉姆-施密特的中间结果收集起来，就得到 QR 分解（QR Decomposition）：对列满秩的 $m\times n$ 矩阵 $A$，存在列标准正交的 $Q$（$m\times n$）和上三角的 $R$（$n\times n$），使

$$A=QR$$

它的含义是“$A$ 的列在标准正交基 $Q$ 下的坐标就是 $R$ 的列”。从上面的过程看，第 $j$ 列满足 $\vec{a}_j=\sum_{i\le j}r_{ij}\vec{q}_i$，其中系数 $r_{ij}=\vec{q}_i\cdot\vec{a}_j$；上三角结构来自“第 $j$ 列只由前 $j$ 个正交方向组成”。对方阵，$Q$ 就是正交矩阵，$R$ 是上三角矩阵，对角元通常取正。

QR 分解有两个常见用途。第一，解方程：$A\vec{x}=\vec{b}$ 变成 $R\vec{x}=Q^T\vec{b}$，右边先乘好，再回代一个上三角系统。第二，最小二乘：$A^TA=R^TQ^TQR=R^TR$，正规方程可以用 $R^TR\vec{x}=R^TQ^T\vec{b}$，等价于 $R\vec{x}=Q^T\vec{b}$，但避免直接构造 $A^TA$。直接构造 $A^TA$ 会把条件数平方，遇到病态（Ill-conditioned）矩阵时精度损失很大；QR 以及更一般的 SVD 是更稳妥的选择。NumPy 的 `np.linalg.qr` 默认返回经济型结果（$m\ge n$ 时 $Q$ 为 $m\times n$、$R$ 为 $n\times n$），但不同实现给 $Q$、$R$ 的符号可能不同，只要 $QR=A$ 就是同一个分解。

```python
import numpy as np

A = np.array([[1.0, 1.0, 0.0], [1.0, 0.0, 1.0], [0.0, 1.0, 1.0]])
Q, R = np.linalg.qr(A)
print(np.round(R, 3))                 # 上三角，对角符号可能为负
print(np.allclose(Q @ R, A))          # True
print(np.allclose(Q.T @ Q, np.eye(3)))  # True
```

### 投影矩阵与最小二乘

现在来处理“一个向量离一个子空间有多远”的问题。先看投影到一条直线：设直线方向为 $\vec{a}$，$\vec{b}$ 在该直线上的投影点 $\hat{\vec{b}}$ 必须满足 $\hat{\vec{b}}=\lambda\vec{a}$，且残差 $\vec{b}-\hat{\vec{b}}$ 与 $\vec{a}$ 垂直。由 $\vec{a}\cdot(\vec{b}-\lambda\vec{a})=0$ 解出 $\lambda=\frac{\vec{a}\cdot\vec{b}}{\vec{a}\cdot\vec{a}}$，于是

$$\hat{\vec{b}}=\frac{\vec{a}\vec{a}^T}{\vec{a}^T\vec{a}}\vec{b},\qquad P=\frac{\vec{a}\vec{a}^T}{\vec{a}^T\vec{a}}$$

$P$ 就叫投影矩阵（Projection Matrix），它满足 $P^2=P$（投影两次等于一次）和 $P^T=P$（正交投影）。例如 $\vec{a}=(1,2)$、$\vec{b}=(3,1)$，$P\vec{b}=(1,2)$，残差 $(2,-1)$ 与 $\vec{a}$ 点积为零——这正是第 1 章那道投影题的一般形式。

再看投影到更一般的子空间——$A$ 的列空间。设 $\hat{\vec{b}}=A\hat{\vec{x}}$ 是 $\vec{b}$ 在列空间上的投影，条件是残差 $\vec{b}-A\hat{\vec{x}}$ 与列空间的每一列都正交，即

$$A^T(\vec{b}-A\hat{\vec{x}})=0\quad\Longrightarrow\quad A^TA\hat{\vec{x}}=A^T\vec{b}$$

这组方程叫正规方程（Normal Equations）。当 $A$ 列满秩时 $A^TA$ 可逆，于是 $\hat{\vec{x}}=(A^TA)^{-1}A^T\vec{b}$，投影矩阵为

$$P=A(A^TA)^{-1}A^T,\qquad P\hat{\vec{b}}=A\hat{\vec{x}}$$

几何图像是：$\vec{b}$ 在 $m$ 维样本空间里，被正交投影到 $A$ 的列空间上，残差落在左零空间。注意这里的投影发生在 $\mathbb{R}^m$（$m$ 是数据点个数），而不是在画图的平面上；这两件事经常被混在一起。

最小二乘（Least Squares）拟合就是这套东西的直接应用。给定数据点 $(x_i,y_i)$，想找一条直线 $y=a+bx$，让残差平方和 $\sum_i(y_i-a-bx_i)^2$ 最小。把未知数写成向量 $\vec{\beta}=(a,b)^T$，设计矩阵（Design Matrix）$X$ 的第 $i$ 行是 $(1,x_i)$，观测向量 $\vec{y}$，则残差是 $\vec{y}-X\vec{\beta}$。最小化 $\|\vec{y}-X\vec{\beta}\|^2$ 的解由正规方程给出：

$$X^TX\hat{\vec{\beta}}=X^T\vec{y}$$

用四个点 $(1,2),(2,3),(3,5),(4,6)$ 手算一次。$n=4$，$\sum x=10$，$\sum y=16$，$\sum x^2=30$，$\sum xy=47$。正规方程是

$$\begin{pmatrix}4&10\\10&30\end{pmatrix}\begin{pmatrix}a\\b\end{pmatrix}=\begin{pmatrix}16\\47\end{pmatrix}$$

解得 $b=\frac{47-2.5\cdot16}{30-2.5\cdot10}=\frac75=1.4$，$a=\frac{16-10\cdot1.4}{4}=0.5$。所以拟合直线是 $y=0.5+1.4x$，残差为 $(0.1,-0.3,0.3,-0.1)$。注意它们之和为零、与 $x$ 的加权和也为零——这两条正是正规方程的两个方程。

```python
import numpy as np

x = np.array([1.0, 2.0, 3.0, 4.0])
y = np.array([2.0, 3.0, 5.0, 6.0])
X = np.column_stack([np.ones(4), x])        # 设计矩阵：常数列 + x

beta = np.linalg.solve(X.T @ X, X.T @ y)    # 解正规方程
print(np.round(beta, 4))                    # [0.5 1.4]
resid = y - X @ beta
print(np.round(resid, 2))                   # [ 0.1 -0.3  0.3 -0.1]
print(X.T @ resid)                          # 约为 0：残差与两列都正交

beta2 = np.linalg.lstsq(X, y, rcond=None)[0]
print(np.allclose(beta, beta2))             # True
```

`np.linalg.lstsq` 内部用的是 SVD 或 QR 一类的分解，不会显式构造 $A^TA$，因此在病态问题上比手写正规方程更可靠。还要强调：最小二乘最小化的是**竖直方向**的残差，而不是点到直线的垂直距离；想要后者，需要总体最小二乘（Total Least Squares）或下一章的主成分思想。如果拟合时不加常数列（这里的第一列全是 1），直线会被迫过原点，这是另一个常见的坑。

## 常见的坑

1. **把最小二乘投影和“把点垂直投影到直线上”混为一谈**。前者最小化竖直残差平方和，投影发生在 $\mathbb{R}^m$ 的列空间；后者最小化垂直距离，对应总体最小二乘。
2. **拟合时忘了常数列**。设计矩阵少了全 1 列，模型就只能是 $y=bx$，被迫过原点；除非你确定没有截距，否则要加上。
3. **直接算 $(A^TA)^{-1}$ 解正规方程**。$A^TA$ 的条件数是 $A$ 的平方，会放大误差；优先用 `lstsq`、QR 或 SVD。
4. **在格拉姆-施密特里忽略线性相关**。减完投影得到接近零的向量时，单位化会除零或放大噪声；应检查范数，并考虑再正交化或 Householder 变换。
5. **以为正交矩阵行列式一定是 1**。反射矩阵的行列式是 $-1$；正交矩阵保长度，但不一定保定向。
6. **以为正交化结果唯一**。输入顺序、是否单位化、符号约定都会改变 $Q$；`np.linalg.qr` 与手算的 $R$ 对角符号可能不同，只要 $QR=A$ 即可。

## 小结

- 正交基下坐标就是点积，各分量互不干扰；正交矩阵保长度、保夹角，$Q^{-1}=Q^T$，行列式为 $\pm1$。
- 格拉姆-施密特把线性无关的向量变成正交基；QR 分解把这一过程整理成 $A=QR$，适合解方程和最小二乘。
- 投影矩阵 $P=A(A^TA)^{-1}A^T$ 把向量投影到列空间；正规方程 $A^TA\hat{\vec{x}}=A^T\vec{b}$ 等价于残差与列空间正交。
- 直线拟合就是最小二乘：解 $X^TX\hat{\vec{\beta}}=X^T\vec{y}$，残差与常数列、$x$ 列都正交；优先用 QR 或 SVD 求解。
- 下一章把“任何矩阵都能分解”这件事推到极致：奇异值分解与数据降维。

## 动手练习

1. 对 $\vec{a}_1=(1,1,1)$、$\vec{a}_2=(1,1,0)$ 做格拉姆-施密特正交化并单位化，再与 `np.linalg.qr` 的结果比较（注意符号可能不同）。提示：$\vec{a}_2$ 在 $\vec{a}_1$ 上的投影系数是 $2/3$；比较时看 $QR$ 是否还原出原矩阵。
2. 用最小二乘拟合 $y=a+bx$ 到点 $(0,1),(1,2),(2,2),(3,4)$，写出正规方程并求解。提示：$n=4$、$\sum x=6$、$\sum y=9$、$\sum x^2=14$、$\sum xy=18$；答案的 $a$ 与 $b$ 相等。
3. 用投影矩阵 $P=X(X^TX)^{-1}X^T$ 验证上一题的拟合：算 $P\vec{y}$，检查 $P^2=P$、$P^T=P$，并说明 $P$ 的秩为什么是 2。提示：用 `np.linalg.matrix_rank`；$P$ 的列空间就是设计矩阵的列空间。
