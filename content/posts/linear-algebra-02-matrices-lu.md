---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 2
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 02 · 高斯消元、LU 分解与矩阵求逆
summary: 把矩阵视为线性变换，推导高斯消元与带部分主元的 LU 分解，讲透置换矩阵、矩阵求逆、秩与运算复杂度，并手写可运行的 LU 求解器。
---

## 本章目标与前置知识

上一章我们主要把矩阵当作“一列一列向量拼起来的表格”，用它判断线性无关、描述列空间。本章换一个视角：**矩阵是一个线性变换**。它把输入向量 $\mathbf{x}$ 映射成输出向量 $A\mathbf{x}$，而它的每一列，正是标准基向量被映射后的“像”。一旦接受这个视角，矩阵乘法就变成变换的复合，解方程组就变成“寻找哪个输入被映成了给定输出”，而 LU 分解则是把一个复杂变换拆成“先纵向剪切、再横向剪切”的两步简单操作。

本章先建立线性变换与矩阵乘法的几何直觉，随后完整推导高斯消元、Doolittle LU 分解与部分主元策略，解释置换矩阵如何把“必须换行”的情况纳入统一框架；再用 Gauss-Jordan 消元法求逆，最后把秩、可解性与运算复杂度放在同一张表里比较。读到本章结尾，你将拥有一个自己手写、带主元选取、能实际求解线性方程组的 LU 求解器。

前置知识包括：上一章的线性组合、张成、线性无关与矩阵秩；初等行变换；基础 Python 与 NumPy。若你已能熟练解 $3\times 3$ 线性方程组，本章会告诉你这些步骤为什么有效、什么时候会失效，以及为什么工业软件不会直接求逆矩阵。

读完本章你应当能够：

- 用“列向量是基向量的像”解释线性变换、矩阵复合以及 $AB\ne BA$ 的原因。
- 从列、行、元素、分块四种视角计算矩阵乘法，并估算 $2n^3$ 级别的浮点运算量。
- 用增广矩阵与高斯消元求解 $3\times 3$ 方程组，准确区分唯一解、无穷多解与无解。
- 推导 Doolittle LU 分解，说明部分主元策略与置换矩阵的作用，并验证 $PA=LU$。
- 用 Gauss-Jordan 消元求逆矩阵，并使用手写 LU 求解器验证 $A\mathbf{x}=\mathbf{b}$。
- 比较矩阵乘法、LU 分解、Gauss-Jordan 求逆与 Cramer 法则的复杂度。

## 矩阵作为线性变换与复合

设 $T:\mathbb{R}^n\to\mathbb{R}^m$ 满足对任意 $\mathbf{x},\mathbf{y}$ 与标量 $c$：

$$
T(\mathbf{x}+\mathbf{y})=T(\mathbf{x})+T(\mathbf{y}),\qquad T(c\mathbf{x})=cT(\mathbf{x})
$$

则称 $T$ 是**线性变换**。取标准基 $\mathbf{e}_1,\dots,\mathbf{e}_n$，把它们的像 $T(\mathbf{e}_j)$ 依次排成矩阵的列：

$$
A=[T(\mathbf{e}_1)\ T(\mathbf{e}_2)\ \cdots\ T(\mathbf{e}_n)]
$$

那么任意 $\mathbf{x}=x_1\mathbf{e}_1+\cdots+x_n\mathbf{e}_n$ 的像就是

$$
T(\mathbf{x})=x_1T(\mathbf{e}_1)+\cdots+x_nT(\mathbf{e}_n)=A\mathbf{x}
$$

这说明：**矩阵的列就是基向量的像，矩阵乘法就是按坐标做线性组合。** 例如 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$ 把 $\mathbf{e}_1=(1,0)^T$ 送到 $(2,1)^T$，把 $\mathbf{e}_2=(0,1)^T$ 送到 $(1,2)^T$，单位正方形被拉成由 $(2,1)$ 和 $(1,2)$ 张成的平行四边形。其行列式 $\det(A)=2\cdot 2-1\cdot 1=3$，恰好是面积放大倍数，这个事实将在第 4 章严格证明。

再看三个典型变换：

- **剪切**：$S=\begin{bmatrix}1&1\\0&1\end{bmatrix}$ 保持 $x$ 轴上的点不动，把 $(x,y)$ 送到 $(x+y,y)$，正方形变成等面积的斜平行四边形。
- **旋转**：$R(\theta)=\begin{bmatrix}\cos\theta&-\sin\theta\\\sin\theta&\cos\theta\end{bmatrix}$ 把向量逆时针旋转 $\theta$，长度与面积都不变。
- **投影**：$P=\begin{bmatrix}1&0\\0&0\end{bmatrix}$ 把 $(x,y)$ 压到 $(x,0)$，整个平面被压成一条直线，显然不可逆；它的零空间是 $y$ 轴。

变换的复合就是矩阵乘法。先作用 $B$ 再作用 $A$，结果是

$$
(A\circ B)(\mathbf{x})=A(B\mathbf{x})=(AB)\mathbf{x}
$$

因此 **$AB$ 表示“先 $B$ 后 $A$”**。矩阵乘法一般不可交换。取上面的剪切 $S=\begin{bmatrix}1&1\\0&1\end{bmatrix}$ 与 $90^\circ$ 旋转 $R=\begin{bmatrix}0&-1\\1&0\end{bmatrix}$，直接计算：

$$
SR=\begin{bmatrix}1&1\\0&1\end{bmatrix}\begin{bmatrix}0&-1\\1&0\end{bmatrix}
=\begin{bmatrix}1&-1\\1&0\end{bmatrix},\qquad
RS=\begin{bmatrix}0&-1\\1&0\end{bmatrix}\begin{bmatrix}1&1\\0&1\end{bmatrix}
=\begin{bmatrix}0&-1\\1&1\end{bmatrix}
$$

两者不同。几何上，先旋转再剪切与先剪切再旋转，会把 $x$ 轴带到完全不同的方向。矩阵乘法还满足两条与秩有关的重要不等式：

$$
\operatorname{rank}(AB)\le\min(\operatorname{rank}(A),\operatorname{rank}(B))
$$

因为 $AB$ 的每一列都是 $A$ 的列向量的线性组合，所以列空间被 $A$ 的列空间包含；$AB$ 的每一行都是 $B$ 的行的线性组合，所以行空间被 $B$ 的行空间包含。这个简单观察会在第 3 章解释“为什么 $A$ 的零空间包含于 $AB$ 的零空间”时再次用到。

```svg
<!-- caption: 图 2-1：线性变换的几何意义——A 的两列就是 e1、e2 的像，单位正方形被映成面积放大 |det A| 倍的平行四边形 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="b1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="b1-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="b1-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="b1-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>

  <!-- 左：标准正方形 -->
  <rect x="20" y="20" width="330" height="320" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="185" y="48" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">定义域：单位正方形</text>
  <line x1="55" y1="275" x2="330" y2="275" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#b1-ink)"/>
  <line x1="90" y1="310" x2="90" y2="72" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#b1-ink)"/>
  <polygon points="90,275 180,275 180,185 90,185" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <line x1="90" y1="275" x2="180" y2="275" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#b1-acc)"/>
  <line x1="90" y1="275" x2="90" y2="185" stroke="var(--svg-teal)" stroke-width="2.6" marker-end="url(#b1-teal)"/>
  <circle cx="90" cy="275" r="3.5" fill="var(--svg-ink)"/>
  <text x="80" y="293" font-size="12" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="186" y="292" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">e1 = (1, 0)</text>
  <text x="74" y="182" font-size="12" font-weight="bold" fill="var(--svg-teal)" text-anchor="end">e2 = (0, 1)</text>
  <text x="185" y="240" font-size="12" fill="var(--svg-muted)" text-anchor="middle">面积 = 1</text>
  <text x="185" y="322" font-size="11" fill="var(--svg-muted)" text-anchor="middle">任意 x = x1 e1 + x2 e2</text>

  <!-- 中间箭头 -->
  <line x1="365" y1="170" x2="415" y2="170" stroke="var(--svg-amber)" stroke-width="2" marker-end="url(#b1-amber)"/>
  <text x="390" y="156" font-size="12" font-weight="bold" fill="var(--svg-amber)" text-anchor="middle">× A</text>

  <!-- 右：像 -->
  <rect x="425" y="20" width="355" height="320" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="602" y="48" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">像空间：A 的列张成的平行四边形</text>
  <line x1="455" y1="275" x2="765" y2="275" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#b1-ink)"/>
  <line x1="495" y1="310" x2="495" y2="72" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#b1-ink)"/>
  <polygon points="495,275 575,235 615,155 535,195" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <line x1="495" y1="275" x2="575" y2="235" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#b1-acc)"/>
  <line x1="495" y1="275" x2="535" y2="195" stroke="var(--svg-teal)" stroke-width="2.6" marker-end="url(#b1-teal)"/>
  <circle cx="495" cy="275" r="3.5" fill="var(--svg-ink)"/>
  <text x="485" y="293" font-size="12" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="580" y="230" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="start">A e1 = (2, 1)</text>
  <text x="527" y="188" font-size="12" font-weight="bold" fill="var(--svg-teal)" text-anchor="end">A e2 = (1, 2)</text>
  <rect x="590" y="72" width="168" height="56" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="674" y="94" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">A = [[2, 1], [1, 2]]</text>
  <text x="674" y="114" font-size="12" font-weight="bold" fill="var(--svg-amber)" text-anchor="middle">det A = 3，面积 × 3</text>
  <text x="602" y="322" font-size="11" fill="var(--svg-muted)" text-anchor="middle">单位正方形 → 面积 3 的平行四边形（方向保持）</text>
</svg>
```

## 矩阵乘法的四种视角

设 $A$ 是 $m\times n$ 矩阵，$B$ 是 $n\times p$ 矩阵，则 $C=AB$ 是 $m\times p$ 矩阵。把乘法拆开看，有四种等价的理解方式。

**视角一：列的线性组合。** 记 $B=[\mathbf{b}_1\ \cdots\ \mathbf{b}_p]$，则

$$
C=AB=[A\mathbf{b}_1\ A\mathbf{b}_2\ \cdots\ A\mathbf{b}_p]
$$

即 $C$ 的第 $j$ 列，是 $A$ 的列向量以 $B$ 的第 $j$ 列为系数的线性组合。这个视角直接给出“$C$ 的列空间包含于 $A$ 的列空间”，也是计算中最常用的写法。

**视角二：行的线性组合。** 记 $A$ 的第 $i$ 行为 $\mathbf{a}_i^T$，则

$$
C=\begin{bmatrix}\mathbf{a}_1^T B\\ \mathbf{a}_2^T B\\ \vdots\\ \mathbf{a}_m^T B\end{bmatrix}
$$

即 $C$ 的第 $i$ 行是 $B$ 的行的线性组合，系数为 $A$ 的第 $i$ 行。

**视角三：元素是行与列的点积。** 对每个位置，

$$
(AB)_{ij}=\sum_{k=1}^{n}a_{ik}b_{kj}=\text{row}_i(A)\cdot\text{col}_j(B)
$$

**视角四：分块乘法。** 只要分块尺寸匹配，就可以把大矩阵当“标量”相乘。例如把 $A$ 按列分成 $[A_1\ A_2]$、$B$ 按行分成 $\begin{bmatrix}B_1\\B_2\end{bmatrix}$，则 $AB=A_1B_1+A_2B_2$。这一视角在把大矩阵拆成缓存友好块、在推导 $A^TA$ 的分块结构、在理解 Transformer 的多头拼接时都非常有用。

**算例**：取

$$
A=\begin{bmatrix}1&2&0\\0&1&1\end{bmatrix},\qquad
B=\begin{bmatrix}1&0\\2&1\\0&1\end{bmatrix}
$$

按列视角，$B$ 的两列为 $\mathbf{b}_1=(1,2,0)^T$、$\mathbf{b}_2=(0,1,1)^T$，于是

$$
A\mathbf{b}_1=1\begin{bmatrix}1\\0\end{bmatrix}+2\begin{bmatrix}2\\1\end{bmatrix}+0\begin{bmatrix}0\\1\end{bmatrix}=\begin{bmatrix}5\\2\end{bmatrix}
$$

$$
A\mathbf{b}_2=0\begin{bmatrix}1\\0\end{bmatrix}+1\begin{bmatrix}2\\1\end{bmatrix}+1\begin{bmatrix}0\\1\end{bmatrix}=\begin{bmatrix}2\\2\end{bmatrix}
$$

故 $AB=\begin{bmatrix}5&2\\2&2\end{bmatrix}$。用行视角核对：$A$ 的第一行 $(1,2,0)$ 乘 $B$ 得 $(1\cdot 1+2\cdot 2,\ 1\cdot 0+2\cdot 1)=(5,2)$，完全一致。

**复杂度**：计算 $C=AB$ 需要 $m\times p$ 个元素，每个元素做 $n$ 次乘法与 $n-1$ 次加法，总量约为 $2mnp$ 次浮点运算（flop）。当 $m=n=p$ 时，约为 $2n^3$；例如 $n=1000$ 时约 $2\times 10^9$ 次浮点运算。这是现代 GPU 与 BLAS 库最核心的优化对象。注意“按行乘列”的朴素三重循环并不是最快实现，真正高性能的实现会按块重排循环顺序，让数据在缓存中复用。

## 高斯消元与增广矩阵

解线性方程组 $A\mathbf{x}=\mathbf{b}$ 的标准方法是**高斯消元**。它只使用三种**初等行变换**：

1. 交换两行；
2. 某行乘以非零常数 $c$；
3. 把某一行的 $k$ 倍加到另一行。

这三种操作都不改变方程组的解集，因为它们分别对应交换方程、方程两边同乘非零数、以及把两个方程相加减。把系数矩阵 $A$ 与右端向量 $\mathbf{b}$ 并排写成增广矩阵 $[A\mid\mathbf{b}]$，消元过程就是把它的左侧化为上三角（甚至行最简形），再通过回代求解。

**算例**：解方程组

$$
\begin{cases}x+y+z=6\\2x+3y+z=14\\x+2y+3z=14\end{cases}
$$

增广矩阵经过两步消元：

$$
\left[\begin{array}{ccc|c}1&1&1&6\\2&3&1&14\\1&2&3&14\end{array}\right]
\xrightarrow[R_3\leftarrow R_3-R_1]{R_2\leftarrow R_2-2R_1}
\left[\begin{array}{ccc|c}1&1&1&6\\0&1&-1&2\\0&1&2&8\end{array}\right]
\xrightarrow{R_3\leftarrow R_3-R_2}
\left[\begin{array}{ccc|c}1&1&1&6\\0&1&-1&2\\0&0&3&6\end{array}\right]
$$

回代：由第三行 $3z=6$ 得 $z=2$；代入第二行 $y-z=2$ 得 $y=4$；代入第一行 $x+y+z=6$ 得 $x=0$。所以解为 $\mathbf{x}=(0,4,2)^T$，代回原方程全部成立。系数矩阵的秩为 $3$，未知数个数也为 $3$，解唯一。

利用秩可以准确分类 $A\mathbf{x}=\mathbf{b}$ 的解：设 $A$ 是 $m\times n$ 矩阵，记 $r=\operatorname{rank}(A)$，$r'=\operatorname{rank}([A\mid\mathbf{b}])$，则

- $r<r'$：最后出现了 $[0\ \cdots\ 0\mid c]$ 且 $c\ne 0$ 的行，**无解**；
- $r=r'=n$：每列都是主元列，**唯一解**；
- $r=r'<n$：有 $n-r$ 个自由变量，**无穷多解**。

**无解算例**：取 $S=\begin{bmatrix}1&2&3\\2&4&7\\3&6&10\end{bmatrix}$、$\mathbf{b}=(1,2,4)^T$。计算可知 $\operatorname{rank}(S)=2$，而 $\operatorname{rank}([S\mid\mathbf{b}])=3$。消元到最后一行会出现 $(0,0,0\mid 1)$，即 $0=1$ 的矛盾，因此系统无解。这里 $S$ 的三列中，第三列与第一、二列相关，而右端向量又不在列空间内，几何上就是“$\mathbf{b}$ 不在 $S$ 的列空间里”，与第 1 章的结论完全一致。

> [!NOTE]
> 选主元时不必拘泥于“左上角元素”。某列主元位置恰好为零（或绝对值很小）时，只要该列下方还有非零元素，就交换一行。如果整列下方全为零，说明该列对应的变量是自由变量，跳过这一列继续处理下一列。这个“跳过”动作，正是第 3 章零空间维数与秩–零化度定理的计算来源。

## LU 分解与部分主元 $PA=LU$

高斯消元的每一步都是“把第 $k$ 行的若干倍减到下面各行”。这些操作可以用下三角矩阵记录；全部消元结束后，得到的上三角矩阵记为 $U$，而记录下来的乘子组成单位下三角矩阵 $L$，于是 $A=LU$。这就是 **LU 分解**，它把一次求解变成“分解一次、以后每次只做两次三角回代”。

### 无交换的 Doolittle 推导

以 $3\times 3$ 矩阵为例：

$$
A=\begin{bmatrix}a_{11}&a_{12}&a_{13}\\a_{21}&a_{22}&a_{23}\\a_{31}&a_{32}&a_{33}\end{bmatrix}
$$

第一步用 $a_{11}$ 消去第一列下方的元素，乘子为

$$
m_{21}=\frac{a_{21}}{a_{11}},\qquad m_{31}=\frac{a_{31}}{a_{11}}
$$

消元后得到

$$
A^{(1)}=\begin{bmatrix}a_{11}&a_{12}&a_{13}\\0&a_{22}^{(1)}&a_{23}^{(1)}\\0&a_{32}^{(1)}&a_{33}^{(1)}\end{bmatrix}
$$

第二步用 $a_{22}^{(1)}$ 消去第二列下方元素，乘子 $m_{32}=a_{32}^{(1)}/a_{22}^{(1)}$。最终得到上三角矩阵 $U$，而

$$
L=\begin{bmatrix}1&0&0\\m_{21}&1&0\\m_{31}&m_{32}&1\end{bmatrix}
$$

满足 $A=LU$。这个结论可以通过初等矩阵严格说明：每一步消元对应左乘一个单位下三角矩阵 $E_k$，于是 $E_2E_1A=U$，从而 $A=E_1^{-1}E_2^{-1}U$；而 $E_k^{-1}$ 恰好是把乘子放回对应位置的下三角矩阵，它们的乘积正是 $L$。Doolittle 分解要求 $L$ 的对角元全为 $1$，$U$ 的对角元就是各步主元。

**算例**：对

$$
A=\begin{bmatrix}2&1&1\\4&-6&0\\-2&7&2\end{bmatrix}
$$

第一步：$m_{21}=4/2=2$，$m_{31}=-2/2=-1$。消元后

$$
A^{(1)}=\begin{bmatrix}2&1&1\\0&-8&-2\\0&8&3\end{bmatrix}
$$

第二步：$m_{32}=8/(-8)=-1$，第三行加第二行得 $U$。于是

$$
L=\begin{bmatrix}1&0&0\\2&1&0\\-1&-1&1\end{bmatrix},\qquad
U=\begin{bmatrix}2&1&1\\0&-8&-2\\0&0&1\end{bmatrix}
$$

可以验算 $LU$ 的第一行是 $(2,1,1)$，第二行是 $2(2,1,1)+(0,-8,-2)=(4,-6,0)$，第三行是 $-1(2,1,1)-1(0,-8,-2)+(0,0,1)=(-2,7,2)$，恰为 $A$。

一旦有了 $A=LU$，解 $A\mathbf{x}=\mathbf{b}$ 就分两步进行：

1. **前代**：解 $L\mathbf{y}=\mathbf{b}$，从上到下依次求出 $y_1,\dots,y_n$；
2. **回代**：解 $U\mathbf{x}=\mathbf{y}$，从下到上依次求出 $x_n,\dots,x_1$。

以 $\mathbf{b}=(1,2,3)^T$ 为例：$Ly=\mathbf{b}$ 给出 $y_1=1$、$2y_1+y_2=2\Rightarrow y_2=0$、$-y_1-y_2+y_3=3\Rightarrow y_3=4$；再由 $Ux=y$ 得 $x_3=4$、$-8x_2-2x_3=0\Rightarrow x_2=-1$、$2x_1+x_2+x_3=1\Rightarrow x_1=-1$。所以 $\mathbf{x}=(-1,-1,4)^T$。

```svg
<!-- caption: 图 2-2：Doolittle 分解的数据布局——L 的下三角存放消元乘子，U 的上三角存放消元结果，对角线记录主元 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="36" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">A = L · U：一次消元，两种三角因子</text>

  <!-- A 网格 -->
  <g>
    <rect x="35" y="95" width="126" height="126" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <rect x="35" y="95" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="119" y="95" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="77" y="95" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="35" y="137" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="77" y="137" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="35" y="179" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="77" y="179" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="119" y="179" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <g stroke="var(--svg-border)" stroke-width="1">
      <line x1="77" y1="95" x2="77" y2="221"/><line x1="119" y1="95" x2="119" y2="221"/>
      <line x1="35" y1="137" x2="161" y2="137"/><line x1="35" y1="179" x2="161" y2="179"/>
    </g>
    <g font-size="13" fill="var(--svg-ink)" text-anchor="middle">
      <text x="56" y="121">2</text><text x="98" y="121">1</text><text x="140" y="121">1</text>
      <text x="56" y="163">4</text><text x="98" y="163">−6</text><text x="140" y="163">0</text>
      <text x="56" y="205">−2</text><text x="98" y="205">7</text><text x="140" y="205">2</text>
    </g>
    <text x="98" y="246" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">A</text>
  </g>

  <text x="186" y="166" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">=</text>

  <!-- L 网格 -->
  <g>
    <rect x="212" y="95" width="126" height="126" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <rect x="212" y="95" width="42" height="42" fill="var(--svg-green-soft)"/>
    <rect x="254" y="137" width="42" height="42" fill="var(--svg-green-soft)"/>
    <rect x="296" y="179" width="42" height="42" fill="var(--svg-green-soft)"/>
    <rect x="212" y="137" width="42" height="42" fill="var(--svg-teal-soft)"/>
    <rect x="212" y="179" width="42" height="42" fill="var(--svg-teal-soft)"/>
    <rect x="254" y="179" width="42" height="42" fill="var(--svg-teal-soft)"/>
    <g stroke="var(--svg-border)" stroke-width="1">
      <line x1="254" y1="95" x2="254" y2="221"/><line x1="296" y1="95" x2="296" y2="221"/>
      <line x1="212" y1="137" x2="338" y2="137"/><line x1="212" y1="179" x2="338" y2="179"/>
    </g>
    <g font-size="13" fill="var(--svg-ink)" text-anchor="middle">
      <text x="233" y="121">1</text><text x="275" y="121">0</text><text x="317" y="121">0</text>
      <text x="233" y="163">2</text><text x="275" y="163">1</text><text x="317" y="163">0</text>
      <text x="233" y="205">−1</text><text x="275" y="205">−1</text><text x="317" y="205">1</text>
    </g>
    <text x="275" y="246" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">L（单位下三角）</text>
  </g>

  <text x="362" y="164" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">·</text>

  <!-- U 网格 -->
  <g>
    <rect x="390" y="95" width="126" height="126" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <rect x="390" y="95" width="42" height="42" fill="var(--svg-green-soft)"/>
    <rect x="432" y="137" width="42" height="42" fill="var(--svg-green-soft)"/>
    <rect x="474" y="179" width="42" height="42" fill="var(--svg-green-soft)"/>
    <rect x="432" y="95" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="474" y="95" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <rect x="474" y="137" width="42" height="42" fill="var(--svg-accent-soft)"/>
    <g stroke="var(--svg-border)" stroke-width="1">
      <line x1="432" y1="95" x2="432" y2="221"/><line x1="474" y1="95" x2="474" y2="221"/>
      <line x1="390" y1="137" x2="516" y2="137"/><line x1="390" y1="179" x2="516" y2="179"/>
    </g>
    <g font-size="13" fill="var(--svg-ink)" text-anchor="middle">
      <text x="411" y="121">2</text><text x="453" y="121">1</text><text x="495" y="121">1</text>
      <text x="411" y="163">0</text><text x="453" y="163">−8</text><text x="495" y="163">−2</text>
      <text x="411" y="205">0</text><text x="453" y="205">0</text><text x="495" y="205">1</text>
    </g>
    <text x="453" y="246" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">U（上三角）</text>
  </g>

  <!-- 右侧说明卡 -->
  <rect x="550" y="78" width="232" height="162" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="666" y="100" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">乘子与主元</text>
  <text x="562" y="124" font-size="11" fill="var(--svg-teal)" text-anchor="start">m21 = 4 / 2 = 2</text>
  <text x="562" y="144" font-size="11" fill="var(--svg-teal)" text-anchor="start">m31 = −2 / 2 = −1</text>
  <text x="562" y="164" font-size="11" fill="var(--svg-teal)" text-anchor="start">m32 = 8 / (−8) = −1</text>
  <text x="562" y="188" font-size="11" fill="var(--svg-green)" text-anchor="start">U 的主元：2, −8, 1</text>
  <text x="562" y="208" font-size="11" fill="var(--svg-muted)" text-anchor="start">L 的对角线恒为 1</text>
  <text x="562" y="228" font-size="11" fill="var(--svg-muted)" text-anchor="start">消元后下方元素变为 0</text>

  <!-- 底部说明 -->
  <rect x="35" y="280" width="747" height="50" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="50" y="300" font-size="11" fill="var(--svg-ink)" text-anchor="start">部分主元：每步选当前列中绝对值最大的行交换，再消元，得到 PA = LU。</text>
  <text x="50" y="318" font-size="11" fill="var(--svg-muted)" text-anchor="start">P 记录行交换，L 与 U 仍为三角矩阵；交换后乘子满足 |m_ik| ≤ 1，显著降低舍入放大。</text>
</svg>
```

### 部分主元与置换矩阵

上面的推导假设每步主元都非零。但若 $a_{11}=0$，例如 $A=\begin{bmatrix}0&1\\1&0\end{bmatrix}$，第一步就除不下去；即使主元非零，若它非常小，乘子会很大，舍入误差会被放大。工程上的标准做法是**部分主元选取（Partial Pivoting）**：在第 $k$ 步，从当前列的第 $k$ 行到最后一行中挑绝对值最大的元素，把它所在的行换到第 $k$ 行，再继续消元。

行交换可以用**置换矩阵** $P$ 表示。$P$ 是每行、每列恰有一个 $1$、其余为 $0$ 的方阵；左乘 $P$ 会按 $P$ 的非零位置重排 $A$ 的行。例如

$$
P=\begin{bmatrix}0&1&0\\1&0&0\\0&0&1\end{bmatrix},\qquad
PA=\begin{bmatrix}\text{第 2 行}\\ \text{第 1 行}\\ \text{第 3 行}\end{bmatrix}
$$

置换矩阵满足 $P^T=P^{-1}$，且 $\det(P)=\pm 1$（每交换一次两行，符号翻转一次）。把消元过程中的行交换全部累积到 $P$ 中，就得到统一的分解形式

$$
PA=LU
$$

其中 $P$ 是置换矩阵，$L$ 是单位下三角矩阵，$U$ 是上三角矩阵。实现时有一个容易出错但关键的小细节：**交换 $U$ 的第 $k$、$p$ 行时，$L$ 的前 $k-1$ 列中对应的两行也必须同步交换**，因为那些位置记录的是已经算好的乘子。忘记交换 $L$ 的行，会导致 $PA\ne LU$。

对上节矩阵 $A=\begin{bmatrix}2&1&1\\4&-6&0\\-2&7&2\end{bmatrix}$ 执行部分主元时，第一列最大绝对值是 $4$，于是交换第 1、2 行：

$$
P=\begin{bmatrix}0&1&0\\1&0&0\\0&0&1\end{bmatrix},\quad
L=\begin{bmatrix}1&0&0\\0.5&1&0\\-0.5&1&1\end{bmatrix},\quad
U=\begin{bmatrix}4&-6&0\\0&4&1\\0&0&1\end{bmatrix}
$$

验证 $PA=\begin{bmatrix}4&-6&0\\2&1&1\\-2&7&2\end{bmatrix}$，而 $LU$ 逐行相乘同样得到这个结果。此时解方程的顺序变为：先算 $\mathbf{b}'=P\mathbf{b}$，再前代 $L\mathbf{y}=\mathbf{b}'$，最后回代 $U\mathbf{x}=\mathbf{y}$。以 $\mathbf{b}=(1,2,3)^T$ 为例，$\mathbf{b}'=(2,1,3)^T$，前代得 $\mathbf{y}=(2,0,4)^T$，回代得 $\mathbf{x}=(-1,-1,4)^T$，与上节结果一致。

部分主元带来的直接好处是 $|m_{ik}|\le 1$：每一步的乘子都不会把误差放大。对零主元的例子 $A=\begin{bmatrix}0&1\\1&0\end{bmatrix}$，$P$ 交换两行后得到 $PA=I$，于是 $L=I$、$U=I$，分解依然成立。需要强调的是，在给定 $P$ 之后，$L$ 与 $U$ 是唯一的；但不同主元策略会给出不同的 $(P,L,U)$。理论上 LU 分解存在且唯一的条件是 $A$ 的各阶顺序主子式非零；若某些顺序主子式为零但矩阵可逆，就必须依靠行交换才能继续。

## Gauss-Jordan 求逆与可逆性

若方阵 $A$ 存在 $A^{-1}$ 使 $A^{-1}A=AA^{-1}=I$，称 $A$ **可逆**。求逆最直接的方法是 Gauss-Jordan 消元：构造增广矩阵 $[A\mid I]$，用行变换把左侧化成 $I$，此时右侧就是 $A^{-1}$：

$$
[A\mid I]\xrightarrow{\text{行变换}}[I\mid A^{-1}]
$$

如果消元过程中出现某列在剩余行中全为零，说明 $A$ 的列线性相关，$A$ 不可逆，左侧不可能化为 $I$。

对于 $2\times 2$ 矩阵，有闭式公式：

$$
\begin{bmatrix}a&b\\c&d\end{bmatrix}^{-1}
=\frac{1}{ad-bc}\begin{bmatrix}d&-b\\-c&a\end{bmatrix},\qquad ad-bc\ne 0
$$

这里的 $ad-bc$ 正是第 4 章的行列式；它等于零时公式失效，对应矩阵不可逆。以 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$ 为例，$ad-bc=4-1=3$，故 $A^{-1}=\frac13\begin{bmatrix}2&-1\\-1&2\end{bmatrix}$；验证 $AA^{-1}=I$。

**$3\times 3$ 算例**：取

$$
A=\begin{bmatrix}1&2&3\\0&1&4\\5&6&0\end{bmatrix}
$$

对 $[A\mid I]$ 做 Gauss-Jordan 消元（每一步都选主元并消去该列所有其他行），最终得到

$$
A^{-1}=\begin{bmatrix}-24&18&5\\20&-15&-4\\-5&4&1\end{bmatrix}
$$

直接相乘可验证 $AA^{-1}=I$：例如第一行乘第一列得 $1(-24)+2(20)+3(-5)=1$，第一行乘第二列得 $18-30+12=0$。由于 $\det(A)=1$，这个逆矩阵恰好也是整数矩阵，计算中没有分数。

可逆性有几组等价刻画，后面章节会逐一证明：

- $A$ 可逆 $\iff$ $A$ 的列向量线性无关 $\iff$ $\operatorname{rank}(A)=n$；
- $A$ 可逆 $\iff$ 对任意 $\mathbf{b}$，$A\mathbf{x}=\mathbf{b}$ 有唯一解；
- $A$ 可逆 $\iff$ $A\mathbf{x}=\mathbf{0}$ 只有零解；
- $A$ 可逆 $\iff$ $\det(A)\ne 0$（第 4 章）。

关于“单侧逆”：对方阵而言，若 $AB=I$，则 $A$ 与 $B$ 都可逆且 $B=A^{-1}$。一个简短的论证是：$AB=I$ 说明 $A$ 的列空间是整个 $\mathbb{R}^n$，故 $\operatorname{rank}(A)=n$，$A$ 可逆；两边左乘 $A^{-1}$ 得 $B=A^{-1}$。对非方阵，左逆与右逆不必同时存在；第 7 章的伪逆会把这一思想推广到任意形状的矩阵。

> [!WARNING]
> 在实际工程中，除非确实需要矩阵本身（例如计算协方差、做变量替换），否则**不要显式求逆再乘 $\mathbf{b}$**。计算 $A^{-1}\mathbf{b}$ 的朴素做法要花 $O(n^3)$ 甚至更多，且先求逆再相乘会引入额外舍入误差。更稳健的做法是直接对 $A$ 做 LU 分解或调用 `numpy.linalg.solve`，它内部正是通过带主元的三角分解求解。第 6 章的最小二乘与第 7 章的伪逆也会继续强调“解方程，而非求逆”。

## 秩、可解性与复杂度

把本章的算法串起来，可以用“主元”统一描述：

- 高斯消元结束后，主元的个数就是 $\operatorname{rank}(A)$；
- 主元列对应基本变量，非主元列对应自由变量，自由变量个数为 $n-\operatorname{rank}(A)$；
- 若增广列在消元后引入新的主元，则方程组无解；
- 若每个未知数都对应主元，则解唯一；否则解集是一个仿射子空间，维数等于自由变量个数。

这些结论合起来就是下一章的秩–零化度定理：$\operatorname{rank}(A)+\dim\ker(A)=n$。在计算层面，几种常见任务的浮点运算量如下（$A$ 为 $n\times n$ 方阵，按“一次乘法或一次加法计一次 flop”）：

| 任务 | 典型做法 | flop 量级 | $n=1000$ 时约 |
| :--- | :--- | :--- | :--- |
| 矩阵乘法 $AB$ | 三重循环 / 分块 | $2n^3$ | $2\times 10^9$ |
| LU 分解 | 高斯消元 + 记录乘子 | $\dfrac{2}{3}n^3$ | $6.7\times 10^8$ |
| 前代 + 回代 | 三角求解 | $n^2$ | $10^6$ |
| Gauss-Jordan 求逆 | $[A\mid I]$ 全消元 | $\sim 2n^3$ | $2\times 10^9$ |
| Cramer 法则 | $n+1$ 个行列式 | $O(n^4)$ | $10^{12}$ 量级 |
| 行列式（消元法） | 三角化 + 对角线乘积 | $\dfrac{2}{3}n^3$ | $6.7\times 10^8$ |

LU 的 $\frac{2}{3}n^3$ 可以这样估算：第 $k$ 步消去下方 $(n-k)$ 行，需要更新右下角 $(n-k)\times(n-k)$ 的子块，约 $2(n-k)^2$ 次浮点运算，加上 $(n-k)$ 次除法；对 $k=1,\dots,n-1$ 求和得 $\sum_{m=1}^{n-1}2m^2\approx \frac{2}{3}n^3$。相比之下，矩阵乘法没有“三角化”带来的因子 $\frac13$ 左右的节省，因此常数更大。

Cramer 法则的复杂度劣势非常明显：它需要计算 $n+1$ 个 $n\times n$ 行列式，即使每个行列式用消元法在 $O(n^3)$ 内算完，总量也达到 $O(n^4)$；若用按行展开的递归定义，复杂度更是阶乘级。因此 Cramer 法则适合理论推导与小规模手算，不适合工程实现。下一章会用四个子空间解释“为什么 $A\mathbf{x}=\mathbf{b}$ 无解时最小二乘仍能给出最佳近似”，第 4 章则解释行列式与可逆性的几何关系。

## 手写 LU 求解器与 NumPy 验证

第一段代码实现带部分主元的 LU 分解、前代与回代，并用本章的 $3\times 3$ 算例验证。注意分解函数在交换 $U$ 行的同时，交换了 $P$ 行与 $L$ 的前 $k$ 列，这是保证 $PA=LU$ 的关键。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def lu_partial_pivot(A):
    """Doolittle LU with partial pivoting: P A = L U."""
    A = np.array(A, dtype=float)
    n = A.shape[0]
    U = A.copy()
    L = np.eye(n)
    P = np.eye(n)
    swaps = 0
    for k in range(n - 1):
        p = k + int(np.argmax(np.abs(U[k:, k])))
        if abs(U[p, k]) < 1e-12:
            raise ValueError("matrix is singular")
        if p != k:
            U[[k, p]] = U[[p, k]]
            P[[k, p]] = P[[p, k]]
            L[[k, p], :k] = L[[p, k], :k]
            swaps += 1
        for i in range(k + 1, n):
            L[i, k] = U[i, k] / U[k, k]
            U[i, k:] -= L[i, k] * U[k, k:]
    return P, L, U, swaps


def forward_sub(L, b):
    n = len(b)
    y = np.zeros(n)
    for i in range(n):
        y[i] = b[i] - L[i, :i] @ y[:i]
    return y


def back_sub(U, b):
    n = len(b)
    x = np.zeros(n)
    for i in range(n - 1, -1, -1):
        x[i] = (b[i] - U[i, i + 1:] @ x[i + 1:]) / U[i, i]
    return x


A = np.array([[2.0, 1.0, 1.0],
              [4.0, -6.0, 0.0],
              [-2.0, 7.0, 2.0]])
b = np.array([1.0, 2.0, 3.0])

P, L, U, swaps = lu_partial_pivot(A)
print("P =\n", P)
print("L =\n", L)
print("U =\n", U)
print("row swaps =", swaps)
print("max |P A - L U| =", f"{np.abs(P @ A - L @ U).max():.2e}")

y = forward_sub(L, P @ b)
x = back_sub(U, y)
print("y =", y)
print("x =", x)
print("residual ||A x - b|| =", f"{np.linalg.norm(A @ x - b):.2e}")
print("np.linalg.solve =", np.linalg.solve(A, b))

# 零主元示例：必须交换两行才能继续
A2 = np.array([[0.0, 1.0],
               [1.0, 0.0]])
P2, L2, U2, s2 = lu_partial_pivot(A2)
print("-" * 44)
print("zero-pivot case: swaps =", s2)
print("P2 =\n", P2)
print("L2 =\n", L2)
print("U2 =\n", U2)
```

运行后得到：

```text
P =
 [[0. 1. 0.]
 [1. 0. 0.]
 [0. 0. 1.]]
L =
 [[ 1.   0.   0. ]
 [ 0.5  1.   0. ]
 [-0.5  1.   1. ]]
U =
 [[ 4. -6.  0.]
 [ 0.  4.  1.]
 [ 0.  0.  1.]]
row swaps = 1
max |P A - L U| = 0.00e+00
y = [2. 0. 4.]
x = [-1. -1.  4.]
residual ||A x - b|| = 0.00e+00
np.linalg.solve = [-1. -1.  4.]
--------------------------------------------
zero-pivot case: swaps = 1
P2 =
 [[0. 1.]
 [1. 0.]]
L2 =
 [[1. 0.]
 [0. 1.]]
U2 =
 [[1. 0.]
 [0. 1.]]
```

输出与手算完全一致：部分主元先交换第 1、2 行，随后乘子为 $0.5$、$-0.5$、$1$，前代得到 $\mathbf{y}=(2,0,4)^T$，回代得到 $\mathbf{x}=(-1,-1,4)^T$，残差为 $0$。零主元例子中，$P$ 交换两行后 $PA=I$，故 $L=I$、$U=I$，说明“先交换、再分解”可以把看似无法进行的消元变成最平凡的情形。

第二段代码实现 Gauss-Jordan 求逆，并检验奇异矩阵与不一致系统。这里 `np.linalg.matrix_rank` 的判定基于 SVD，比手写绝对阈值更稳健；第 7 章会解释其中的奇异值判据。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def gauss_jordan_inverse(A, tol=1e-10):
    """用 [A | I] -> [I | A^{-1}] 求逆，带部分主元选取。"""
    n = A.shape[0]
    M = np.hstack([A.astype(float), np.eye(n)])
    for k in range(n):
        pivot = k + int(np.argmax(np.abs(M[k:, k])))
        if abs(M[pivot, k]) < tol:
            raise ValueError("matrix is singular")
        M[[k, pivot]] = M[[pivot, k]]
        M[k] /= M[k, k]
        for i in range(n):
            if i != k:
                M[i] -= M[i, k] * M[k]
    return M[:, n:]


A = np.array([[1.0, 2.0, 3.0],
              [0.0, 1.0, 4.0],
              [5.0, 6.0, 0.0]])

A_inv = gauss_jordan_inverse(A)
print("A^{-1} =\n", A_inv)
print("A @ A^{-1} =\n", A @ A_inv)
print("max |A A^{-1} - I| =", f"{np.abs(A @ A_inv - np.eye(3)).max():.2e}")

# 奇异矩阵与不一致系统
S = np.array([[1.0, 2.0, 3.0],
              [2.0, 4.0, 7.0],
              [3.0, 6.0, 10.0]])
b = np.array([1.0, 2.0, 4.0])
print("rank(S) =", np.linalg.matrix_rank(S))
print("rank([S|b]) =", np.linalg.matrix_rank(np.column_stack([S, b])))
print("det(S) =", round(np.linalg.det(S), 10))
```

输出为：

```text
A^{-1} =
 [[-24.  18.   5.]
 [ 20. -15.  -4.]
 [ -5.   4.   1.]]
A @ A^{-1} =
 [[1. 0. 0.]
 [0. 1. 0.]
 [0. 0. 1.]]
max |A A^{-1} - I| = 7.11e-15
rank(S) = 2
rank([S|b]) = 3
det(S) = 0.0
```

`max |A A^{-1} - I| = 7.11e-15` 说明逆矩阵与单位阵在浮点精度内一致。奇异矩阵 $S$ 的秩为 $2$，而增广矩阵秩为 $3$，于是系统无解；`det(S) = 0.0` 也预告了第 4 章“行列式为零 $\iff$ 不可逆”的判据。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 部分主元后 $PA\ne LU$ | 交换 $U$ 两行时忘记同步交换 $L$ 的前 $k-1$ 列 | 分解后立即检查 `np.abs(P @ A - L @ U).max()`，应为机器精度量级 |
| 消元时突然除零或得到 `inf`/`nan` | 主元为零或过小，且没有换行 | 使用部分主元；若整列下方全为零，则矩阵奇异或该列对应自由变量 |
| 把无解系统当成“有无穷多解” | 只比较了 $A$ 的秩，忽略增广列的秩 | 同时计算 $\operatorname{rank}(A)$ 与 $\operatorname{rank}([A\mid\mathbf{b}])$；检查是否出现 $(0,\dots,0\mid c)$ |
| 行交换与列交换混淆 | 左乘置换矩阵换行，右乘置换矩阵换列；两者对变量的影响完全不同 | 记住 $PA$ 换行、$AP$ 换列；未知数顺序只在列变换时改变 |
| 先显式求逆再算 $A^{-1}\mathbf{b}$，大矩阵又慢又不准 | 求逆与相乘各自引入误差，总复杂度高于直接求解 | 使用 LU 分解或 `np.linalg.solve`；仅在确实需要矩阵本身时求逆 |
| 用 `det(A) == 0` 判断精确奇异 | 浮点误差下行列式可能为 $10^{-16}$ 而不是精确零 | 使用相对阈值、条件数或 SVD 判断数值秩；不要比较精确相等 |
| 认为矩阵乘法满足交换律 | 把函数复合误当成数值乘法 | 检查 $AB$ 与 $BA$ 的列空间/几何效果；多数矩阵不可交换 |

## 本章小结

- 矩阵是线性变换：列向量是基向量的像，$AB$ 表示“先 $B$ 后 $A$”的复合，乘法一般不可交换。
- 矩阵乘法有列、行、元素、分块四种视角；$n\times n$ 乘法约需 $2n^3$ flops，列空间与行空间的包含关系给出 $\operatorname{rank}(AB)\le\min(\operatorname{rank}A,\operatorname{rank}B)$。
- 高斯消元通过三种初等行变换把增广矩阵化为上三角，再用秩关系区分无解、唯一解与无穷多解。
- Doolittle 分解把 $A$ 写成单位下三角 $L$ 与上三角 $U$ 的乘积：$L$ 记录乘子，$U$ 记录主元；部分主元配合置换矩阵得到 $PA=LU$，乘子满足 $|m_{ik}|\le 1$。
- Gauss-Jordan 通过 $[A\mid I]\to[I\mid A^{-1}]$ 求逆；可逆等价于满秩、列无关、零空间平凡、$\det\ne 0$。
- LU 的 $\frac{2}{3}n^3$ 与求逆、Cramer 的复杂度比较说明：实际求解应“分解一次、回代多次”，而不是显式求逆或套用 Cramer 法则。

下一章，我们将把消元结果提升为一张完整的“空间地图”：列空间、零空间、行空间与左零空间，证明秩–零化度定理，并解释为什么最小二乘的解一定落在行空间里。

## 动手练习与思考题

**练习 1**：设 $A=\begin{bmatrix}1&2\\3&4\end{bmatrix}$，$B=\begin{bmatrix}2&0\\1&2\end{bmatrix}$。用“列的线性组合”和“行与列点积”两种视角计算 $AB$，再计算 $BA$，说明两者为何不同。

<details>
<summary>参考答案与解题思路</summary>

按列视角，$B$ 的两列为 $\mathbf{b}_1=(2,1)^T$、$\mathbf{b}_2=(0,2)^T$。$A$ 的两列为 $\mathbf{a}_1=(1,3)^T$、$\mathbf{a}_2=(2,4)^T$。于是

$$
AB=[2\mathbf{a}_1+\mathbf{a}_2\ \mid\ 0\cdot\mathbf{a}_1+2\mathbf{a}_2]
=\begin{bmatrix}2(1)+2&4\\2(3)+4&8\end{bmatrix}
=\begin{bmatrix}4&4\\10&8\end{bmatrix}
$$

用元素视角核对：$(AB)_{11}=1\cdot 2+2\cdot 1=4$，$(AB)_{12}=1\cdot 0+2\cdot 2=4$，$(AB)_{21}=3\cdot 2+4\cdot 1=10$，$(AB)_{22}=3\cdot 0+4\cdot 2=8$，一致。

另一方面，

$$
BA=\begin{bmatrix}2&0\\1&2\end{bmatrix}\begin{bmatrix}1&2\\3&4\end{bmatrix}
=\begin{bmatrix}2&4\\1+6&2+8\end{bmatrix}
=\begin{bmatrix}2&4\\7&10\end{bmatrix}
$$

$AB\ne BA$。原因在于矩阵乘法表示线性变换的复合：$AB$ 表示先做 $B$ 再做 $A$，而 $BA$ 顺序相反；变换顺序不同，结果一般不同。

</details>

**练习 2**：用高斯消元解方程组

$$
\begin{cases}2x+y-z=8\\-3x-y+2z=-11\\-2x+y+2z=-3\end{cases}
$$

并写出系数矩阵与增广矩阵的秩，判断解是否唯一。

<details>
<summary>参考答案与解题思路</summary>

增广矩阵为

$$
\left[\begin{array}{ccc|c}2&1&-1&8\\-3&-1&2&-11\\-2&1&2&-3\end{array}\right]
$$

为了避免分数，也可以直接按顺序消元。第一步：$R_2\leftarrow R_2+\frac32R_1$，$R_3\leftarrow R_3+R_1$：

$$
\left[\begin{array}{ccc|c}2&1&-1&8\\0&\frac12&\frac12&1\\0&2&1&5\end{array}\right]
$$

第二步：$R_3\leftarrow R_3-4R_2$：

$$
\left[\begin{array}{ccc|c}2&1&-1&8\\0&\frac12&\frac12&1\\0&0&-1&1\end{array}\right]
$$

回代：$-z=1\Rightarrow z=-1$；$\frac12y+\frac12(-1)=1\Rightarrow y=3$；$2x+3-(-1)=8\Rightarrow 2x=4\Rightarrow x=2$。所以 $\mathbf{x}=(2,3,-1)^T$。系数矩阵有三个主元，$\operatorname{rank}(A)=\operatorname{rank}([A\mid\mathbf{b}])=3$，等于未知数个数，解唯一。

（若直接用分数消元，结果相同；关键是每一步保持行变换的等价性。）

</details>

**练习 3**：对矩阵

$$
A=\begin{bmatrix}0&2&1\\1&1&0\\2&0&1\end{bmatrix}
$$

执行带部分主元的 LU 分解，求出 $P$、$L$、$U$，并验证 $PA=LU$。

<details>
<summary>参考答案与解题思路</summary>

第一列元素为 $0,1,2$，绝对值最大者在第 3 行，交换第 1、3 行：

$$
P_1A=\begin{bmatrix}2&0&1\\1&1&0\\0&2&1\end{bmatrix},\qquad
P_1=\begin{bmatrix}0&0&1\\0&1&0\\1&0&0\end{bmatrix}
$$

消元乘子 $m_{21}=\frac12$、$m_{31}=0$；消元后

$$
\begin{bmatrix}2&0&1\\0&1&-\frac12\\0&2&1\end{bmatrix}
$$

第二列剩余元素为 $1$ 与 $2$，交换第 2、3 行，同时交换 $L$ 已算出的第一列对应两行：

$$
P_2P_1A=\begin{bmatrix}2&0&1\\0&2&1\\0&1&-\frac12\end{bmatrix},\qquad
P_2=\begin{bmatrix}1&0&0\\0&0&1\\0&1&0\end{bmatrix}
$$

此时 $L$ 的第一列 $(\frac12,0)^T$ 随行交换变为 $(0,\frac12)^T$；新乘子 $m_{32}=\frac{1}{2}$。消元后

$$
U=\begin{bmatrix}2&0&1\\0&2&1\\0&0&-1\end{bmatrix},\qquad
L=\begin{bmatrix}1&0&0\\0&1&0\\\frac12&\frac12&1\end{bmatrix}
$$

总置换矩阵 $P=P_2P_1=\begin{bmatrix}0&0&1\\1&0&0\\0&1&0\end{bmatrix}$。验证：

$$
PA=\begin{bmatrix}2&0&1\\0&2&1\\1&1&0\end{bmatrix},\qquad
LU=\begin{bmatrix}2&0&1\\0&2&1\\1&1&0\end{bmatrix}
$$

两者一致，分解正确。注意 $P$ 的两行交换顺序与 $L$ 的乘子交换必须同步，否则会得到错误的 $L$。

</details>

**练习 4（思考题）**：设 $n=1000$。估算 LU 分解、矩阵乘法 $AB$ 与 Cramer 法则各自的浮点运算量级；解释为什么工业界求解 $A\mathbf{x}=\mathbf{b}$ 时更倾向于“LU 分解 + 两次回代”，而不是“先求 $A^{-1}$ 再乘 $\mathbf{b}$”，更不是 Cramer 法则。

<details>
<summary>参考答案与解题思路</summary>

按本章的 flop 估算：LU 分解约 $\frac{2}{3}n^3\approx 6.7\times 10^8$，矩阵乘法约 $2n^3=2\times 10^9$，Cramer 法则需要 $n+1$ 个行列式，即使每个用消元法在 $\frac{2}{3}n^3$ 内完成，总量也约为 $\frac{2}{3}n^4\approx 6.7\times 10^{11}$，比 LU 高出三个数量级。若行列式用递归展开，复杂度更高。

“先求逆再乘”的代价包括：求逆本身约 $2n^3$（或借助 LU 约 $2n^3$ 量级），再乘向量 $2n^2$，总运算量大于 LU 求解；而且每个 $A^{-1}$ 的元素都要经过一次完整求解才得到，舍入误差会在求逆与相乘两步中累积。若右端有多个 $\mathbf{b}$，更合适的做法是在 LU 分解后复用同一组 $L,U$ 做多次前代与回代，每次仅需 $O(n^2)$。

另外，当 $A$ 接近奇异（条件数很大）时，显式求逆的数值误差会被进一步放大。求解器可以对同一组因子同时估计残差与条件数，必要时报警。因此实践顺序是：能直接解就不求逆；能分解一次就不重复分解；只有确实需要矩阵形式的逆（如推导协方差、变量替换）时才求逆。

</details>
