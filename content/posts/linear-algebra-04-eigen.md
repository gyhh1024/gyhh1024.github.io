---
category: 数学基础
date: 2026-11-27
draft: false
series: linear-algebra
series_order: 4
series_title: 线性代数直观讲义
tags: [线性代数, 数学基础]
title: 线性代数 04 · 特征值与对角化
---

## 本篇你要学会

- 用“方向不变、只改长度”解释特征值与特征向量
- 按步骤求一个 2×2 矩阵的特征分解，并判断能否对角化
- 用对角化快速计算矩阵的高次幂
- 用特征值解释马尔可夫链的稳态与差分方程

### 方向不变的向量

上一章的消元与行列式都在回答“这个变换会不会把空间压扁”。这一章问一个更细的问题：**空间里有没有一些方向，变换之后仍然躺在原来的直线上？**

对矩阵 $A$，如果存在非零向量 $\vec{v}$ 和数 $\lambda$，使

$$A\vec{v}=\lambda\vec{v}$$

就称 $\lambda$ 是 $A$ 的特征值（Eigenvalue），$\vec{v}$ 是对应的特征向量（Eigenvector）。几何意义是：$\vec{v}$ 被 $A$ 作用后方向不变，只改变了长度；$\lambda$ 就是那个缩放倍数。$\lambda>1$ 拉长，$0<\lambda<1$ 缩短，$\lambda<0$ 反向并缩放，$\lambda=0$ 直接被压成零向量。注意 $\vec{v}$ 不能是零向量，因为 $A\vec{0}=\vec{0}$ 对所有矩阵都成立，没有任何信息。

几个例子能帮你建立图像。缩放矩阵 $\begin{pmatrix}2&0\\0&3\end{pmatrix}$ 的特征值是 2 和 3，特征向量就是两个坐标轴方向——它本来就沿轴拉伸。剪切矩阵 $\begin{pmatrix}1&1\\0&1\end{pmatrix}$ 只有 $x$ 轴方向的向量方向不变，特征值 1（重根），其他向量都会被“推歪”。旋转矩阵（不是 0° 或 180°）没有实特征向量：每个非零向量都被转离原来的直线，它的特征值是复数。投影到 $x$ 轴的矩阵 $\begin{pmatrix}1&0\\0&0\end{pmatrix}$ 有特征值 1（$x$ 轴）和 0（$y$ 轴），后者正对应被压成零的那个方向。

另一个有用的关系是：特征值之积等于行列式，特征值之和等于迹（Trace，主对角线之和）。可以用它快速检查前面的计算。行列式为零等价于至少有一个特征值为零，也等价于 $A$ 有非零的零空间——这和第 2 章的子空间图景对上了。实矩阵的特征值可能是复数，但复特征值总是成共轭对出现；如果关心的是实方向，这类矩阵就没有实特征向量。

```python
import numpy as np

A = np.array([[2.0, 1.0], [1.0, 2.0]])
w, V = np.linalg.eig(A)
print(w)                    # [3. 1.]
print(V)                    # 每一列是一个特征向量
print(A @ V[:, 0] - 3 * V[:, 0])   # [0. 0.]：验证 A v = 3 v
```

`np.linalg.eig` 返回的特征向量都是单位向量，而且方向可以差一个负号——特征向量不唯一，任意非零倍数都是同一个特征方向的代表。比较特征向量时，不要直接比较数组是否相等，而应验证 $A\vec{v}=\lambda\vec{v}$，或者比较方向。

### 求特征分解：一道 2×2 例题

求特征分解（Eigendecomposition）的标准步骤是三步。第一步，解特征方程（Characteristic Equation）

$$\det(A-\lambda I)=0$$

得到所有特征值。第二步，对每个 $\lambda$ 解 $(A-\lambda I)\vec{v}=\vec{0}$，得到特征空间的一组基。第三步，如果凑够 $n$ 个线性无关的特征向量，把它们按列排成 $P$，把特征值排成对角矩阵 $D$，就有 $A=PDP^{-1}$。

以 $A=\begin{pmatrix}2&1\\1&2\end{pmatrix}$ 为例。特征多项式是

$$\det\begin{pmatrix}2-\lambda&1\\1&2-\lambda\end{pmatrix}=(2-\lambda)^2-1=(\lambda-3)(\lambda-1)$$

所以 $\lambda_1=3$，$\lambda_2=1$。把 $\lambda=3$ 代回，$(A-3I)=\begin{pmatrix}-1&1\\1&-1\end{pmatrix}$，解得特征向量 $\vec{v}_1=(1,1)^T$；把 $\lambda=1$ 代回，$(A-I)=\begin{pmatrix}1&1\\1&1\end{pmatrix}$，解得 $\vec{v}_2=(1,-1)^T$。于是

$$P=\begin{pmatrix}1&1\\1&-1\end{pmatrix},\qquad D=\begin{pmatrix}3&0\\0&1\end{pmatrix},\qquad A=PDP^{-1}$$

这里 $P$ 的两列正交且等长，所以 $P^{-1}=\frac12P$，分解可以手算验证。特征分解把“沿两个斜方向分别拉 3 倍和 1 倍”这件事写清楚了；原矩阵看起来是每个分量互相牵扯，换到特征基下就变成了两个互不干扰的独立缩放。

### 对角化的条件与含义

不是所有矩阵都能这样拆。设特征值 $\lambda$ 的代数重数（Algebraic Multiplicity）是它作为特征方程根的重数，几何重数（Geometric Multiplicity）是特征空间 $\dim\mathcal{N}(A-\lambda I)$ 的维数。几何重数总是不超过代数重数；矩阵可对角化（Diagonalizable）当且仅当每个特征值的两者相等，等价于“有 $n$ 个线性无关的特征向量”。

最容易出问题的是重根。$J=\begin{pmatrix}1&1\\0&1\end{pmatrix}$ 的特征多项式是 $(1-\lambda)^2$，$\lambda=1$ 是二重根，但

$$J-I=\begin{pmatrix}0&1\\0&0\end{pmatrix}$$

的零空间只有一维，由 $(1,0)^T$ 张成，凑不出两个独立特征向量，所以 $J$ 不可对角化。这类矩阵只能化成 Jordan 标准形（Jordan Form），在幂运算里会出现 $n$ 这样的多项式因子。

一个非常好的例外是对称矩阵：实对称矩阵一定可以被正交矩阵对角化，即 $A=Q\Lambda Q^T$，其中 $Q$ 的列是两两正交的单位特征向量，$\Lambda$ 的对角元全是实数。这条结论称为谱定理（Spectral Theorem），它是主成分分析、振动分析、二次型的基石。下一章讲的正交矩阵，会把这里的“正交对角化”说得更完整。

对角化为什么重要？因为 $A=PDP^{-1}$ 把“反复作用 $A$”变成了“反复乘以对角元”：$A^k=PD^kP^{-1}$。坐标换到特征基之后，各个方向独立演化，复杂的耦合问题立刻变成 $n$ 个一维问题。这是特征分解几乎所有应用背后的同一个套路。

```python
import numpy as np

A = np.array([[2.0, 1.0], [1.0, 2.0]])
w, P = np.linalg.eig(A)
D = np.diag(w)
print(np.allclose(P @ D @ np.linalg.inv(P), A))   # True

J = np.array([[1.0, 1.0], [0.0, 1.0]])
print(np.linalg.matrix_rank(J - np.eye(2)))       # 1，特征空间只有 1 维
```

### 应用一：矩阵的高次幂

有了 $A=PDP^{-1}$，计算 $A^{10}$ 就不必连乘 10 次：

$$A^k=P\,\operatorname{diag}(\lambda_1^k,\dots,\lambda_n^k)\,P^{-1}$$

对上面那个 $A$，代入 $P^{-1}=\frac12P$ 可得

$$A^{10}=\frac12\begin{pmatrix}3^{10}+1&3^{10}-1\\3^{10}-1&3^{10}+1\end{pmatrix}=\begin{pmatrix}29525&29524\\29524&29525\end{pmatrix}$$

指数 $k$ 很大时，起作用的是 $|\lambda|$ 最大的那一项；如果所有 $|\lambda|<1$，矩阵幂会整体趋于零，称为稳定。斐波那契数列是另一个漂亮例子：$\begin{pmatrix}F_{n+1}\\F_n\end{pmatrix}=\begin{pmatrix}1&1\\1&0\end{pmatrix}^n\begin{pmatrix}1\\0\end{pmatrix}$，该矩阵的特征值是黄金比例 $\varphi=\frac{1+\sqrt5}{2}$ 与 $\psi=\frac{1-\sqrt5}{2}$，于是 $F_n=\frac{\varphi^n-\psi^n}{\sqrt5}$。$|\psi|<1$，所以 $n$ 大时 $F_n$ 几乎就是 $\varphi^n/\sqrt5$——增长率由最大的特征值决定。

```python
import numpy as np

A = np.array([[2.0, 1.0], [1.0, 2.0]])
w, P = np.linalg.eig(A)
A10 = P @ np.diag(w ** 10) @ np.linalg.inv(P)
print(np.round(A10).astype(int))                 # [[29525 29524] [29524 29525]]
print(np.linalg.matrix_power(A, 10).astype(int)) # 与上面一致
```

### 应用二：马尔可夫链的稳态

这一节看一个只有两个状态的马尔可夫链（Markov Chain）。用户明天还在 A 产品的概率是 0.9，转向 B 的概率是 0.1；在 B 的用户有 0.2 的概率回到 A，0.8 留在 B。把状态分布写成列向量 $\vec{\pi}$，一天之后它变成 $\vec{\pi}'=P\vec{\pi}$，其中

$$P=\begin{pmatrix}0.9&0.2\\0.1&0.8\end{pmatrix}$$

第 $j$ 列是“从状态 $j$ 出发去向各状态的概率”，列和为 1，这叫列随机矩阵（Column-Stochastic Matrix）。如果存在 $\vec{\pi}$ 满足 $P\vec{\pi}=\vec{\pi}$ 且分量非负、和为 1，它就是稳态分布（Stationary Distribution），对应特征值 1 的特征向量。解方程得 $\pi_1=2/3$、$\pi_2=1/3$。从任意初始分布出发反复乘 $P$，分布都会收敛到这个比例；收敛速度由另一个特征值 0.7 决定，误差大约每步乘 0.7。

这个结论有前提：马尔可夫链要不可约（任意状态互通）且非周期（不会每隔几步才回到某状态）。周期链可能不收敛，例如 $P=\begin{pmatrix}0&1\\1&0\end{pmatrix}$ 的特征值是 1 和 $-1$，分布永远在两点间来回摆；可约链则可能有多个稳态分布。如果矩阵是行随机而不是列随机，稳态就是满足 $\vec{\pi}^T P=\vec{\pi}^T$ 的左特征向量，代码要相应地调换乘法方向。

```python
import numpy as np

P = np.array([[0.9, 0.2], [0.1, 0.8]])
pi = np.array([1.0, 0.0])
for _ in range(40):
    pi = P @ pi
print(np.round(pi, 4))         # [0.6667 0.3333]
print(np.linalg.eigvals(P))    # [1.  0.7]
```

### 应用三：差分方程

形如 $\vec{x}_{n+1}=A\vec{x}_n$ 的递推叫一阶线性差分方程（Difference Equation），解是 $\vec{x}_n=A^n\vec{x}_0$。由上面的公式，换成特征基之后每个分量 $u_i$ 满足 $u_i(n)=\lambda_i^n u_i(0)$，因此解是若干指数项的线性组合。长期行为由 $|\lambda|$ 最大的特征值支配：模大于 1 会增长（可能带振荡，若它是负数或复数），小于 1 衰减，等于 1 则保持。

例如 $x_{n+1}=2x_n+y_n$、$y_{n+1}=x_n+2y_n$，从 $(1,0)$ 出发，解正是前面那个 $A^n(1,0)^T=\frac12(3^n+1,\ 3^n-1)^T$，两项都按 $3^n$ 增长。更一般地，二阶递推可以升维成一次递推：斐波那契就是上面矩阵的例子。这种“升维、对角化、读幂”的流程，是线性递推的标准解法。

## 常见的坑

1. **以为特征值按大小排序**。`np.linalg.eig` 不保证按模排序；要找主特征方向，自己按 `abs(w)` 排序后再取对应列。
2. **直接用 `==` 比较特征向量**。特征向量只能确定到非零倍数，`eig` 返回的又是归一化且符号任意；应该验证 $A\vec{v}\approx\lambda\vec{v}$。
3. **认为有重根就一定不能对角化**。可对角化的条件是独立特征向量够 $n$ 个，不是特征值互异；对称矩阵即使重根也一定能正交对角化。
4. **把矩阵幂当逐元素幂**。`A ** k` 或 `A * A` 是逐元素运算，矩阵幂要用 `np.linalg.matrix_power`；两者在非对角矩阵上结果完全不同。
5. **忽略复特征值**。旋转类变换的特征值是复数，`eig` 会返回复数类型；差分方程出现振荡正是这个原因，不要以为算错了。
6. **马尔可夫矩阵方向搞反**。先确认你用的 $P$ 是列随机还是行随机，再决定稳态用 $P\vec{\pi}=\vec{\pi}$ 还是 $\vec{\pi}^T P=\vec{\pi}^T$。

## 小结

- 特征向量是变换下方向不变的向量，特征值是缩放倍数；特征值可为负、零或复数。
- 特征分解 $A=PDP^{-1}$ 把变换变成特征基上的独立缩放；有 $n$ 个独立特征向量时可对角化，实对称矩阵一定可正交对角化。
- $A^k=PD^kP^{-1}$ 让高次幂变成对特征值取幂，长期行为由模最大的特征值主导。
- 马尔可夫链的稳态是特征值 1 的特征向量，收敛性依赖不可约与非周期；差分方程的解由各 $\lambda_i^n$ 叠加而成。
- 下一章从正交出发，研究正交矩阵、QR 分解与最小二乘投影。

## 动手练习

1. 求 $A=\begin{pmatrix}4&1\\2&3\end{pmatrix}$ 的特征值与特征向量，写出 $A=PDP^{-1}$，并计算 $A^5$。提示：迹为 7、行列式为 10，特征值是 5 和 2；用 `np.linalg.matrix_power` 验算。
2. 对 $P=\begin{pmatrix}0.8&0.4\\0.2&0.6\end{pmatrix}$ 求稳态分布，并和正文的 $P$ 比较收敛速度。提示：稳态满足 $\pi_1=2\pi_2$；比较两个矩阵除 1 以外的特征值。
3. 用斐波那契矩阵计算 $F_{30}$，并说明为什么 $F_n\approx\varphi^n/\sqrt5$。提示：`matrix_power` 结果的 $(1,2)$ 元素就是 $F_n$；$|\psi|<1$。
