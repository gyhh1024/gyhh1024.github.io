---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 2
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 02 · 高斯消元、LU 分解与矩阵求逆
summary: 把矩阵当线性变换：用 NumPy 跑通高斯消元、LU 与 PA=LU、求逆和复杂度，讲清三种解的情况、为什么别显式求逆，附面试题、排错命令与批量求解实战。
---

## 本章目标与前置知识

上一章把矩阵当成“一列一列向量拼出来的表格”，用它判断线性无关、描述列空间。本章换一个更贴近代码的视角：**矩阵是一个动作**。`A @ x` 把输入 `x` 映射成输出；`A` 的每一列，就是标准基向量被映射后的“像”。一旦接受这个视角，矩阵乘法就是“先做 B、再做 A”，解方程就是“哪个输入被映射成了给定输出”，LU 分解则是把一次复杂变换拆成“先纵向消去、再横向消去”的两步。

这一版仍然先给代码、场景和失效模式，再把推导折起来。你会看到一个 3×3 系统的完整手算、一个带部分主元的 LU 求解器、一个 `PA = LU` 的自检，以及一段解释“为什么 `inv` 不是解方程的正确姿势”的数值实验。原章的算例、两张图和两段验证代码都保留。

前置知识：上一章的线性组合、张成、线性无关、秩；初等行变换；基础 Python/NumPy。读完本章你应当能够：

1. **能写出**矩阵乘向量与矩阵乘法，并用“列是基向量的像”“AB 先 B 后 A”解释 `AB ≠ BA` 以及图形变换顺序。
2. **能实现**增广矩阵消元，用 `rank(A)` 与 `rank([A|b])` 区分唯一解、无穷多解和无解，并解释每种情况的几何含义。
3. **能推导并手写**带部分主元的 LU 分解：验证 `PA = LU`、正确交换 L 的前 k 列、用前代/回代求解，并说明为什么工业实现不直接求逆。
4. **能估算**矩阵乘法 `2n³`、LU `(2/3)n³`、求逆约 `2n³`、Cramer 法则 `O(n⁴)` 的量级，并解释“分解一次、多右端复用”的收益。
5. **能排查**奇异/病态矩阵、形状不匹配、行交换不同步、残差过大等常见问题，会用 `solve`、`cond`、`rank`、残差定位。
6. **面试能答**“矩阵乘法为什么不交换”“PA=LU 为什么需要部分主元”“为什么不先求逆”“三种解怎么判”“奇异和病态有什么区别”。

---

## 程序员视角：这章用在哪

图形和客户端里，这一章就是“变换管线”：模型矩阵、视图矩阵、投影矩阵都是 4×4，物体的每次平移、旋转、缩放都是一次矩阵乘法；乘法顺序写反，物体就会绕世界原点而不是自身原点旋转，或者出现“旋转后再平移”和“平移后再旋转”完全不同的结果。游戏引擎、three.js、Unity、Unreal、Blender、GLM、Eigen 里的 `mat4 * vec4` 都在执行本章的“列组合”语义。

后端、数据和 AI 应用里，矩阵乘法是默认的“计算本体”。一次批量推理就是 `X @ W + b`；Transformer 的注意力分数是 `Q @ K^T`，再乘 `V`；推荐系统的用户特征与物品特征相乘也是同一回事。线性方程求解出现在最小二乘拟合、标定、物理仿真、推荐中的隐因子模型、图像去噪里。底层库（NumPy 调 BLAS/LAPACK，PyTorch 调 cuBLAS/cuSOLVER，SciPy 提供 `lu_factor`/`lu_solve`）把矩阵乘法和三角求解做到极致；理解“列视角、行视角、分块、复杂度”才知道为什么按行循环很慢、为什么转置一次有时能让性能翻倍。

不做算法工程师，这一章也照样用得上。图形客户端每帧都在做 `mat4 * vec4`，后端批量打分、特征拼接、模型输出的排查都会回到矩阵乘法顺序、形状、秩、条件数与残差；数据清洗时判断“哪几列冗余”“求解器为什么报奇异”，也依赖这一章的直觉。这一章也是“数值意识”的起点。工业界最常见的错误不是不会消元，而是先 `inv(A)` 再乘 `b`：多花一次 `O(n³)`、多一轮舍入，条件数大时结果更差。还有把奇异当成“无解”、把“det 很小”当成“奇异”、把 `A * B` 当成矩阵乘法、用绝对阈值判断秩。面试官很爱问这些边界：`A` 可逆的等价条件、`PA = LU` 中 P 的作用、为什么乘法的复杂度是 `n³`、乘法的顺序对性能有什么影响。

哪些可以第一遍跳过？Doolittle 用初等矩阵的严格推导、矩阵乘法的分块证明、LU 复杂度的求和、行列式与可逆性的严格证明、Cramer 法则的推导都可以折起来；`PA = LU` 的实测、前代/回代、`np.linalg.solve` 与残差自检必须亲手跑一遍。

- **真实场景**：图形变换与相机、批量线性层、注意力分数、特征工程中的共线性、最小二乘拟合、标定与仿真、稀疏/稠密求解器选型。
- **常见技术栈**：NumPy/SciPy（`linalg.solve`、`lu_factor`、`lu_solve`）、PyTorch、JAX、LAPACK/BLAS（OpenBLAS、MKL）、cuBLAS/cuSOLVER、Eigen、GLM、three.js。
- **面试关联**：`AB ≠ BA` 与复合顺序、`PA = LU` 与部分主元、可逆的等价条件、三种解、`2n³` 复杂度、为什么不要显式求逆、奇异 vs 病态。
- **可以晚点看**：Doolittle 的初等矩阵推导、分块乘法细节、Cramer 法则推导、行列式与特征值的严格关系；先掌握“矩阵是变换 + 三角分解 + 残差自检”。
- **最快的自检**：`max |P A - L U|` 应在机器精度量级；解完方程打印 `||A x - b||`；再打印 `cond(A)` 与两个秩，三者一起看，比只看“有没有报错”可靠。

---

## 矩阵作为线性变换与复合

在代码里，变换就是函数：输入一个向量，输出一个向量。如果这个函数对输入满足“和的像等于像的和、缩放的像等于像的缩放”，它就是**线性变换**。取标准基 `e1, ..., en`，把它们的像依次排成矩阵的列，就得到这个变换的矩阵表示。比如 `A = [[2,1],[1,2]]` 把 `e1` 送到 `(2,1)`、把 `e2` 送到 `(1,2)`，单位正方形被拉成由这两列张成的平行四边形，面积为 3（第 4 章解释行列式）。

三个典型变换，代码里经常直接写死：

- **剪切** `S = [[1,1],[0,1]]`：`(x,y)` 变成 `(x+y,y)`，x 轴上的点不动，正方形变成等面积斜平行四边形。
- **旋转** `R = [[0,-1],[1,0]]`：逆时针旋转 90°，长度和面积不变。
- **投影** `P = [[1,0],[0,0]]`：把 `(x,y)` 压到 `(x,0)`，整个平面被压成一条直线，不可逆，零空间是 y 轴。

变换的复合就是矩阵乘法：先作用 B 再作用 A，对应 `(A @ B) @ x = A @ (B @ x)`。注意顺序：**`A @ B` 表示“先 B 后 A”**。图形代码里写 `T @ R @ v` 的意思是先旋转再平移；写反了，物体会绕世界原点旋转。矩阵乘法一般不可交换，下面的代码直接演示：

```python
import numpy as np

S = np.array([[1, 1], [0, 1]])    # 剪切
R = np.array([[0, -1], [1, 0]])   # 逆时针 90°
P = np.array([[1, 0], [0, 0]])    # 投影到 x 轴

print("S @ R =\n", S @ R)         # 先旋转再剪切
print("R @ S =\n", R @ S)         # 先剪切再旋转
print("P @ (3, 4) =", P @ np.array([3, 4]))  # 预期 [3 0]

v = np.array([1, 0])
print("S @ R @ v =", S @ R @ v, " R @ S @ v =", R @ S @ v)
```

两者结果不同：先旋转再剪切时，`e1` 最终落到 `(1,1)`；先剪切再旋转时，`e1` 落到 `(0,1)`。几何上，两条路径把 x 轴带向了完全不同的方向。

关于秩，有一条在工程里很有用的不等式：`rank(A @ B) <= min(rank(A), rank(B))`。直观地说，`A @ B` 的每一列都是 A 的列的线性组合，所以列空间被 A 的列空间包含；行同理。它的直接推论是：如果 B 已经降秩，那么 `A @ B` 不可能“变回”满秩；反向做特征筛选时，乘一个低秩矩阵只会丢信息、不会造信息。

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

<details>
<summary>数学推导（可选看）：线性变换的矩阵表示、复合顺序与秩不等式</summary>

**线性变换的定义。** 设 $T:\mathbb{R}^n\to\mathbb{R}^m$ 满足：对任意 $\mathbf{x},\mathbf{y}$ 与标量 $c$，

$$
T(\mathbf{x}+\mathbf{y})=T(\mathbf{x})+T(\mathbf{y}),\qquad T(c\mathbf{x})=cT(\mathbf{x})
$$

则称 $T$ 为线性变换。取标准基 $\mathbf{e}_1,\dots,\mathbf{e}_n$，把它们的像按列排成矩阵

$$
A=[T(\mathbf{e}_1)\ T(\mathbf{e}_2)\ \cdots\ T(\mathbf{e}_n)]
$$

则任意 $\mathbf{x}=x_1\mathbf{e}_1+\cdots+x_n\mathbf{e}_n$ 的像为

$$
T(\mathbf{x})=x_1T(\mathbf{e}_1)+\cdots+x_nT(\mathbf{e}_n)=A\mathbf{x}
$$

所以矩阵的列就是基向量的像，矩阵乘法就是按坐标做线性组合。

**复合与顺序。** 先作用 $B$ 再作用 $A$，有

$$
(A\circ B)(\mathbf{x})=A(B\mathbf{x})=(AB)\mathbf{x}
$$

故 $AB$ 表示“先 $B$ 后 $A$”。取 $S=\begin{bmatrix}1&1\\0&1\end{bmatrix}$、$R=\begin{bmatrix}0&-1\\1&0\end{bmatrix}$：

$$
SR=\begin{bmatrix}1&1\\0&1\end{bmatrix}\begin{bmatrix}0&-1\\1&0\end{bmatrix}
=\begin{bmatrix}1&-1\\1&0\end{bmatrix},\qquad
RS=\begin{bmatrix}0&-1\\1&0\end{bmatrix}\begin{bmatrix}1&1\\0&1\end{bmatrix}
=\begin{bmatrix}0&-1\\1&1\end{bmatrix}
$$

两者不同；矩阵乘法不满足交换律。

**秩不等式。** $AB$ 的第 $j$ 列为 $A\mathbf{b}_j$，是 $A$ 的列向量的线性组合，因此 $C(AB)\subseteq C(A)$，于是 $\operatorname{rank}(AB)\le\operatorname{rank}(A)$。同理，$AB$ 的第 $i$ 行是 $B$ 的行的线性组合，故行空间包含于 $B$ 的行空间，$\operatorname{rank}(AB)\le\operatorname{rank}(B)$。合起来即

$$
\operatorname{rank}(AB)\le\min(\operatorname{rank}(A),\operatorname{rank}(B))
$$

**投影的零空间。** 对 $P=\begin{bmatrix}1&0\\0&0\end{bmatrix}$，$P\mathbf{x}=(x_1,0)^T$，$P\mathbf{x}=\mathbf{0}$ 当且仅当 $x_1=0$，故 $N(P)$ 是 y 轴；$P$ 的列空间是 x 轴。二维被压成一维，$P$ 不可逆，这也预告了第 3 章“秩 + 零空间维数 = 列数”。

</details>

---

## 矩阵乘法的四种视角

设 `A` 是 m×n、`B` 是 n×p，`C = A @ B` 是 m×p。把乘法拆开看，有四种等价理解：

1. **列视角（最常用）**：C 的第 j 列，是 A 的列以 B 的第 j 列为系数的线性组合。这直接解释“C 的列空间包含于 A 的列空间”，也是写 NumPy/PyTorch 代码时的默认心智模型。
2. **行视角**：C 的第 i 行，是 B 的行以 A 的第 i 行为系数的线性组合。做特征变换时，行视角对应“每个样本的新特征”。
3. **元素视角**：`C[i,j] = A[i, :] @ B[:, j]`，即 A 的第 i 行与 B 的第 j 列做点积。手算小矩阵和面试现场最常用。
4. **分块视角**：只要块尺寸匹配，可以把大矩阵当“标量”相乘。例如 `A` 按列分成 `[A1, A2]`、`B` 按行分成 `[B1; B2]`，则 `AB = A1 B1 + A2 B2`。高性能实现按块重排循环，让数据留在缓存里；推导 `A^T A` 的分块结构、理解注意力里的多头拼接时也常这样看。

小例子：`A = [[1,2,0],[0,1,1]]`、`B = [[1,0],[2,1],[0,1]]`，结果应为 `[[5,2],[2,2]]`。用列视角看，B 的两列是 `(1,2,0)` 和 `(0,1,1)`，分别被 A 映射；行视角核对也一样：

```python
import numpy as np

A = np.array([[1, 2, 0], [0, 1, 1]])
B = np.array([[1, 0], [2, 1], [0, 1]])
C = A @ B

print("C =\n", C)                         # 预期 [[5 2] [2 2]]
print("C 的第 1 列:", A @ B[:, 0])         # 预期 [5 2]
print("C 的第 2 列:", A @ B[:, 1])         # 预期 [2 2]
print("元素点积核对 C[1,1]:", A[1, :] @ B[:, 1])  # 预期 2
m, n, p = A.shape[0], A.shape[1], B.shape[1]
print("flop 估算 2mnp =", 2 * m * n * p)    # 预期 24
```

**复杂度**：C 有 m×p 个元素，每个元素做 n 次乘法、n−1 次加法，总量约 `2mnp` 次浮点运算。方阵时约为 `2n³`；`n=1000` 约 `2×10⁹` 次，这正是 BLAS 和 GPU 最核心的优化对象。注意测试时不要只看大 O：内存带宽、缓存分块、是否转置、是否用 float32，都会让同一复杂度的代码差出几倍到几十倍。

<details>
<summary>数学推导（可选看）：四种视角的等价性、手算过程与分块乘法</summary>

**元素视角。** 设 $A$ 为 $m\times n$、$B$ 为 $n\times p$，则

$$
(AB)_{ij}=\sum_{k=1}^{n}a_{ik}b_{kj}=\text{row}_i(A)\cdot\text{col}_j(B)
$$

这正是按行与列做点积的定义。

**列视角。** 记 $B=[\mathbf{b}_1\ \cdots\ \mathbf{b}_p]$，则

$$
C=AB=[A\mathbf{b}_1\ A\mathbf{b}_2\ \cdots\ A\mathbf{b}_p]
$$

因为 $A\mathbf{b}_j$ 的第 $i$ 个分量是 $\sum_k a_{ik}b_{kj}$，等于 $C$ 的第 $j$ 列第 $i$ 个元素。列视角与元素视角完全一致。

**行视角。** 记 $A$ 的第 $i$ 行为 $\mathbf{a}_i^T$，则

$$
C=\begin{bmatrix}\mathbf{a}_1^T B\\ \mathbf{a}_2^T B\\ \vdots\\ \mathbf{a}_m^T B\end{bmatrix}
$$

因为 $\mathbf{a}_i^T B$ 的第 $j$ 个分量是 $\sum_k a_{ik}b_{kj}$。

**手算。** 对

$$
A=\begin{bmatrix}1&2&0\\0&1&1\end{bmatrix},\qquad
B=\begin{bmatrix}1&0\\2&1\\0&1\end{bmatrix}
$$

按列：$\mathbf{b}_1=(1,2,0)^T$，$\mathbf{b}_2=(0,1,1)^T$，

$$
A\mathbf{b}_1=1\begin{bmatrix}1\\0\end{bmatrix}+2\begin{bmatrix}2\\1\end{bmatrix}+0\begin{bmatrix}0\\1\end{bmatrix}
=\begin{bmatrix}5\\2\end{bmatrix}
$$

$$
A\mathbf{b}_2=0\begin{bmatrix}1\\0\end{bmatrix}+1\begin{bmatrix}2\\1\end{bmatrix}+1\begin{bmatrix}0\\1\end{bmatrix}
=\begin{bmatrix}2\\2\end{bmatrix}
$$

故 $AB=\begin{bmatrix}5&2\\2&2\end{bmatrix}$。行视角核对：第一行 $(1,2,0)$ 乘 $B$ 得 $(1+4,\ 0+2)=(5,2)$。

**分块乘法。** 若 $A=[A_1\ A_2]$、$B=\begin{bmatrix}B_1\\B_2\end{bmatrix}$ 且块尺寸匹配，则

$$
AB=A_1B_1+A_2B_2
$$

原因是每一列的组合系数被拆成两段，分别乘到两个块上。把大矩阵拆成能放进 L2 缓存的块再乘，可以显著减少主存访问；这也是“按行三重循环在 Python 里慢、而 BLAS 的 `dgemm` 快”的根本原因之一。

**$2n^3$ 的来源。** 方阵乘法有 $n^2$ 个元素，每个元素 $n$ 次乘法、$n-1$ 次加法，约 $2n^3$ 次浮点运算。Strassen 等算法在理论上有更低指数，但常数、数值稳定性和实现复杂度让它只在大规模特定场景下占优；日常工程用 BLAS 即可。

</details>

---

## 高斯消元与增广矩阵

解线性方程组的标准方法是**高斯消元**。它只用三种初等行变换：交换两行；某行乘非零常数；把一行的 k 倍加到另一行。这三种操作都不改变解集，因为它们对应交换方程、方程两边同乘非零数、两个方程相加减。把系数矩阵 A 与右端 b 并排写成增广矩阵 `[A | b]`，消元把左侧化成上三角（或行最简形），再回代求解。

手算例子：方程组

$$
\begin{cases}
x+y+z=6\\
2x+3y+z=14\\
x+2y+3z=14
\end{cases}
$$

增广矩阵为

$$
\left[\begin{array}{ccc|c}1&1&1&6\\2&3&1&14\\1&2&3&14\end{array}\right]
$$

消元两步后：`R2 -= 2*R1`、`R3 -= R1` 得 `[1,1,1,6; 0,1,-1,2; 0,1,2,8]`；再 `R3 -= R2` 得 `[1,1,1,6; 0,1,-1,2; 0,0,3,6]`。回代得 `z=2`、`y=4`、`x=0`，解是 `(0,4,2)`，代回原方程全部成立。完整步骤和每一步的行变换放在折叠块里。

怎么判断解的情况？只看两个秩：`r = rank(A)`，`r' = rank([A|b])`。这是工程代码里最直接的分类：

| 条件 | 解的情况 | 代码/几何直觉 |
| :--- | :--- | :--- |
| `r < r'` | 无解 | 消元后出现 `(0,...,0 \| c)` 且 `c ≠ 0`，即 `b` 不在列空间 |
| `r = r' = n` | 唯一解 | 每列都是主元列，A 满秩可逆 |
| `r = r' < n` | 无穷多解 | 有 `n - r` 个自由变量，解集是仿射子空间 |

无解例子：`S = [[1,2,3],[2,4,7],[3,6,10]]`、`b = (1,2,4)`。`rank(S)=2`，而 `rank([S|b])=3`；消元到最后一行会出现 `(0,0,0 | 1)`，即 `0=1` 的矛盾。几何上是 `b` 不在 `S` 的列空间里，和第 1 章完全一致。

选主元时不必拘泥于左上角。某列主元位置为零或绝对值很小，就找该列下方非零元素交换上来；如果整列下方全为零，说明该列对应自由变量，跳过它继续处理下一列。这个“跳过”动作正是零空间维数与秩–零化度定理的计算来源（第 3 章展开）。

<details>
<summary>数学推导（可选看）：消元步骤、三种解与相容性判据</summary>

**初等行变换不改变解集。** 交换两行只是交换方程顺序；某行乘非零常数 $c$ 后，解仍满足原方程（两边再除 $c$）；把第 $i$ 行的 $k$ 倍加到第 $j$ 行，新方程是原第 $j$ 个方程与第 $i$ 个方程的线性组合，原解仍满足，反之可用减去 $k$ 倍还原。因此行变换前后的方程组同解。

**手算完整过程。**

$$
\left[\begin{array}{ccc|c}1&1&1&6\\2&3&1&14\\1&2&3&14\end{array}\right]
\xrightarrow[R_3\leftarrow R_3-R_1]{R_2\leftarrow R_2-2R_1}
\left[\begin{array}{ccc|c}1&1&1&6\\0&1&-1&2\\0&1&2&8\end{array}\right]
\xrightarrow{R_3\leftarrow R_3-R_2}
\left[\begin{array}{ccc|c}1&1&1&6\\0&1&-1&2\\0&0&3&6\end{array}\right]
$$

回代：$3z=6\Rightarrow z=2$；$y-z=2\Rightarrow y=4$；$x+y+z=6\Rightarrow x=0$。系数矩阵秩为 $3$，未知数个数为 $3$，解唯一。

**相容性判据。** 设 $A$ 是 $m\times n$，$r=\operatorname{rank}(A)$，$r'=\operatorname{rank}([A\mid\mathbf{b}])$。

- 若 $r<r'$：增广列在消元中引入了新主元，最后必出现 $[0\ \cdots\ 0\mid c]$ 且 $c\ne 0$ 的行，方程 $0=c$ 无解。
- 若 $r=r'=n$：$A$ 的 $n$ 列全是主元列，没有自由变量；消元后每列可解，回代给出唯一解。
- 若 $r=r'<n$：$n-r$ 个非主元列对应自由变量，给它们任意赋值都能回代出主元变量，因此有无穷多解；解集维数为 $n-r$。

$x$ 落在自由变量方向上加任意倍数都不改变 $A\mathbf{x}$，所以解集是 $N(A)$ 的一个平移。这也是“秩 + 零空间维数 = $n$”的直观来源。

**无解例子的验证。** 对 $S=\begin{bmatrix}1&2&3\\2&4&7\\3&6&10\end{bmatrix}$、$\mathbf{b}=(1,2,4)^T$：

$$
\left[\begin{array}{ccc|c}1&2&3&1\\2&4&7&2\\3&6&10&4\end{array}\right]
\xrightarrow[R_3\leftarrow R_3-3R_1]{R_2\leftarrow R_2-2R_1}
\left[\begin{array}{ccc|c}1&2&3&1\\0&0&1&0\\0&0&1&1\end{array}\right]
\xrightarrow{R_3\leftarrow R_3-R_2}
\left[\begin{array}{ccc|c}1&2&3&1\\0&0&1&0\\0&0&0&1\end{array}\right]
$$

最后一行对应 $0=1$，无解；系数矩阵秩为 $2$，增广矩阵秩为 $3$。

</details>

---

## LU 分解与部分主元 $PA=LU$

高斯消元的每一步都是“把第 k 行的若干倍减到下面各行”。这些操作可以记录成一个下三角矩阵：全部消元结束后，上三角结果记为 U，记录下来的乘子组成单位下三角矩阵 L，于是 `A = L U`。这就是 **LU 分解**。它把“解一次”变成“分解一次、以后每次只做两次三角回代”：前代解 `L y = b`（从上到下），回代解 `U x = y`（从下到上）。

### 无交换的 Doolittle 推导

以 3×3 矩阵为例，第一步用 `a11` 消去第一列下方元素，乘子 `m21 = a21/a11`、`m31 = a31/a11`；第二步用剩余主元消去第二列下方元素，乘子 `m32`。最终得到上三角 U，而 L 由这些乘子填在对应位置：

$$
L=\begin{bmatrix}1&0&0\\m_{21}&1&0\\m_{31}&m_{32}&1\end{bmatrix}
$$

满足 `A = L U`。Doolittle 分解要求 L 对角元全为 1，U 的对角元就是各步主元。其严格推导（用初等矩阵 `E_k` 左乘消元，再取逆）见折叠块。

手算例子：`A = [[2,1,1],[4,-6,0],[-2,7,2]]`。第一步 `m21=4/2=2`、`m31=-2/2=-1`，消元得 `[[2,1,1],[0,-8,-2],[0,8,3]]`；第二步 `m32=8/(-8)=-1`，第三行加第二行得 `U=[[2,1,1],[0,-8,-2],[0,0,1]]`，于是

$$
L=\begin{bmatrix}1&0&0\\2&1&0\\-1&-1&1\end{bmatrix},\qquad
U=\begin{bmatrix}2&1&1\\0&-8&-2\\0&0&1\end{bmatrix}
$$

验算：L 的第一行乘 U 得 `(2,1,1)`；第二行 `2(2,1,1)+(0,-8,-2)=(4,-6,0)`；第三行 `-1(2,1,1)-1(0,-8,-2)+(0,0,1)=(-2,7,2)`，正好是 A。对 `b=(1,2,3)`：前代 `L y = b` 得 `y=(1,0,4)`；回代 `U x = y` 得 `x=(-1,-1,4)`。这部分完整乘法展开在折叠块。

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

<details>
<summary>数学推导（可选看）：Doolittle 分解的初等矩阵推导与回代过程</summary>

**初等矩阵推导。** 第一步消元对应左乘

$$
E_1=\begin{bmatrix}1&0&0\\-m_{21}&1&0\\-m_{31}&0&1\end{bmatrix}
$$

消去第一列下方元素；第二步对应左乘

$$
E_2=\begin{bmatrix}1&0&0\\0&1&0\\0&-m_{32}&1\end{bmatrix}
$$

于是 $E_2E_1A=U$，即 $A=E_1^{-1}E_2^{-1}U$。两个初等矩阵的逆只需把乘子变号：

$$
E_1^{-1}=\begin{bmatrix}1&0&0\\m_{21}&1&0\\m_{31}&0&1\end{bmatrix},\qquad
E_2^{-1}=\begin{bmatrix}1&0&0\\0&1&0\\0&m_{32}&1\end{bmatrix}
$$

两者相乘时，乘子恰好落在下三角的对应位置且互不干扰：

$$
L=E_1^{-1}E_2^{-1}
=\begin{bmatrix}1&0&0\\m_{21}&1&0\\m_{31}&m_{32}&1\end{bmatrix}
$$

因此 $A=LU$。这一步的关键是：消元顺序保证 $E_i^{-1}$ 的乘子位置不重叠，否则乘积不会这么干净。

**手算回代。** 对 $A=\begin{bmatrix}2&1&1\\4&-6&0\\-2&7&2\end{bmatrix}$、$\mathbf{b}=(1,2,3)^T$：

前代：$Ly=\mathbf{b}$ 给出 $y_1=1$；$2y_1+y_2=2\Rightarrow y_2=0$；$-y_1-y_2+y_3=3\Rightarrow y_3=4$。
回代：$Ux=y$ 给出 $x_3=4$；$-8x_2-2x_3=0\Rightarrow x_2=-1$；$2x_1+x_2+x_3=1\Rightarrow x_1=-1$。

故 $\mathbf{x}=(-1,-1,4)^T$，代回 $A\mathbf{x}$ 得 $(1,2,3)^T$。

**唯一性与存在条件。** 在不换行且要求 $L$ 单位下三角时，$A=LU$ 存在且唯一，当且仅当 $A$ 的各阶顺序主子式非零。若某个顺序主子式为零但矩阵可逆，无交换的 LU 就会在某一步遇到零主元，必须换行；换行后得到的是 $PA=LU$，此时 $P$ 记录行交换。

**为什么部分主元的乘子满足 $|m_{ik}|\le 1$。** 第 $k$ 步选当前列下方绝对值最大的元素作为主元，任意下方元素 $|a_{ik}|\le |a_{kk}|$，相除即得 $|m_{ik}|\le 1$。乘子不会放大，避免了“小主元除出巨大乘子、舍入误差被指数放大”的情况。这就是部分主元数值稳定的主要来源。

</details>

### 部分主元与置换矩阵

上面的推导假设每步主元都非零。但如果 `a11=0`（例如 `A=[[0,1],[1,0]]`），第一步就除不下去；即使主元非零，如果它非常小，乘子会很大，舍入误差被放大。工程上的标准做法是**部分主元选取**：第 k 步从当前列的第 k 行到最后一行中挑绝对值最大的元素，把它所在行换到第 k 行，再继续消元。

行交换可以用**置换矩阵** P 表示：每行每列恰有一个 1、其余为 0。左乘 P 会按 P 的非零位置重排 A 的行；P 满足 `P^T = P^{-1}`，且 `det(P) = ±1`（交换一次符号翻转一次）。把消元中的所有行交换累积到 P 中，就得到统一的分解 `PA = LU`。对上节矩阵，第一列绝对值最大的是 4，交换第 1、2 行：

$$
P=\begin{bmatrix}0&1&0\\1&0&0\\0&0&1\end{bmatrix},\quad
L=\begin{bmatrix}1&0&0\\0.5&1&0\\-0.5&1&1\end{bmatrix},\quad
U=\begin{bmatrix}4&-6&0\\0&4&1\\0&0&1\end{bmatrix}
$$

解方程的顺序变为：先算 `b' = P b`，再前代 `L y = b'`，最后回代 `U x = y`。对 `b=(1,2,3)`，`b'=(2,1,3)`，前代得 `y=(2,0,4)`，回代得 `x=(-1,-1,4)`，与不换行时一致。

这里有一个**必须同步**的细节：交换 U 的第 k、p 行时，L 的前 k−1 列中对应的两行也要交换，因为那些位置已经记录了之前算好的乘子。忘记交换 L 的行，`PA = LU` 立刻不成立。下面的“手写 LU 求解器”代码和自检就专门抓这个 bug。

对零主元例子 `A=[[0,1],[1,0]]`，P 交换两行后 `PA=I`，于是 `L=I`、`U=I`，分解依然成立。注意：给定 P 后 L、U 唯一，但不同主元策略会给出不同的 `(P, L, U)`；`PA=LU` 不是“只有一个答案”，而是“对所选 P 成立”。

<details>
<summary>数学推导（可选看）：置换矩阵、部分主元算例与 $|m_{ik}|\le 1$ 的验证</summary>

**置换矩阵的性质。** 设 $P$ 每行每列恰有一个 $1$。则 $P^T P=I$，故 $P^{-1}=P^T$；$P$ 可看作若干次“交换两行”的初等矩阵之积，每次交换使行列式变号，所以 $\det(P)=\pm 1$。左乘 $P$ 重排行，右乘 $P$ 重排列；在 $PA=LU$ 中只涉及左乘，改变的是方程顺序，不改变未知数顺序。

**部分主元算例。** 对 $A=\begin{bmatrix}2&1&1\\4&-6&0\\-2&7&2\end{bmatrix}$，第一列绝对值最大为 $4$（第 2 行），交换第 1、2 行：

$$
PA=\begin{bmatrix}4&-6&0\\2&1&1\\-2&7&2\end{bmatrix}
$$

以 $4$ 为主元：$m_{21}=2/4=0.5$、$m_{31}=-2/4=-0.5$。消元后：

$$
\begin{bmatrix}4&-6&0\\0&4&1\\0&4&2\end{bmatrix}
$$

第二列下方 $4$ 与 $2$ 中最大是 $4$，不需要再换。以 $4$ 为主元：$m_{32}=4/4=1$，消去第三行第二列得 $U=\begin{bmatrix}4&-6&0\\0&4&1\\0&0&1\end{bmatrix}$。于是

$$
L=\begin{bmatrix}1&0&0\\0.5&1&0\\-0.5&1&1\end{bmatrix}
$$

验证：$L$ 的第一行乘 $U$ 得 $(4,-6,0)$；第二行 $0.5(4,-6,0)+(0,4,1)=(2,1,1)$；第三行 $-0.5(4,-6,0)+1(0,4,1)+(0,0,1)=(-2,7,2)$，恰为 $PA$。

**回代验证。** $\mathbf{b}=(1,2,3)^T$，$\mathbf{b}'=P\mathbf{b}=(2,1,3)^T$。前代：$y_1=2$；$0.5\cdot 2+y_2=1\Rightarrow y_2=0$；$-0.5\cdot 2+0+y_3=3\Rightarrow y_3=4$。回代：$x_3=4$；$4x_2+4=0\Rightarrow x_2=-1$；$4x_1-6(-1)=2\Rightarrow x_1=-1$。结果一致。

**乘子界。** 第 $k$ 步选 $p=\arg\max_{i\ge k}|a_{ik}|$，交换后 $|a_{kk}|\ge |a_{ik}|$ 对所有 $i>k$ 成立，故 $|m_{ik}|=|a_{ik}|/|a_{kk}|\le 1$。若主元本身为零，说明该列下方全零，要么矩阵奇异，要么该列对应自由变量；需要换列或按奇异处理。

</details>

---

## Gauss-Jordan 求逆与可逆性

若方阵 A 存在 `A^{-1}` 使 `A^{-1} A = A A^{-1} = I`，称 A **可逆**。求逆最直接的方法是 Gauss-Jordan 消元：构造增广矩阵 `[A | I]`，用行变换把左侧化成 I，此时右侧就是逆矩阵：

$$
[A\mid I]\xrightarrow{\text{row ops}}[I\mid A^{-1}]
$$

如果消元过程中某列在剩余行中全为零，说明 A 的列线性相关，A 不可逆，左侧不可能化成 I。2×2 有闭式公式，手算和面试都常用：

$$
\begin{bmatrix}a&b\\c&d\end{bmatrix}^{-1}
=\frac{1}{ad-bc}\begin{bmatrix}d&-b\\-c&a\end{bmatrix},\qquad ad-bc\ne 0
$$

3×3 例子：`A = [[1,2,3],[0,1,4],[5,6,0]]`，Gauss-Jordan 消元后得到

$$
A^{-1}=\begin{bmatrix}-24&18&5\\20&-15&-4\\-5&4&1\end{bmatrix}
$$

代回 `A @ A^{-1}` 可验证等于 I；这个例子 `det(A)=1`，逆矩阵恰好是整数矩阵。可逆性有几组等价刻画：

- A 可逆 ⇔ 列向量线性无关 ⇔ `rank(A) = n`；
- A 可逆 ⇔ 对任意 b，`A x = b` 有唯一解；
- A 可逆 ⇔ `A x = 0` 只有零解；
- A 可逆 ⇔ `det(A) ≠ 0`（第 4 章解释）。

关于“单侧逆”：对方阵，若 `A @ B = I`，则 A、B 都可逆且 `B = A^{-1}`；对非方阵，左逆与右逆不必同时存在，第 7 章的伪逆会把这一思想推广到任意形状。工程上的警告更重要：**除非确实需要矩阵本身（例如算协方差、做变量替换），否则不要显式求逆再乘 b。** 先求逆再相乘多花 `O(n³)`、多一轮舍入；`np.linalg.solve(A, b)` 内部就是带主元的三角分解，更快也更稳。

<details>
<summary>数学推导（可选看）：Gauss-Jordan 逆矩阵验证、单侧逆与可逆等价条件</summary>

**Gauss-Jordan 为什么得到逆。** 对 $[A\mid I]$ 做初等行变换，等价于左乘一个可逆矩阵 $E$：$E[A\mid I]=[EA\mid E]$。若消元后左侧成为 $I$，则 $EA=I$，即 $E=A^{-1}$，右侧就是 $A^{-1}$。若左侧出现零行，则 $EA$ 不可逆，与 $E$ 可逆矛盾，故 $A$ 不可逆。

**3×3 算例的验算。** 取 $A=\begin{bmatrix}1&2&3\\0&1&4\\5&6&0\end{bmatrix}$，消元结果为

$$
A^{-1}=\begin{bmatrix}-24&18&5\\20&-15&-4\\-5&4&1\end{bmatrix}
$$

逐项验证 $A A^{-1}=I$：

$$
\begin{bmatrix}1&2&3\\0&1&4\\5&6&0\end{bmatrix}
\begin{bmatrix}-24&18&5\\20&-15&-4\\-5&4&1\end{bmatrix}
=
\begin{bmatrix}1&0&0\\0&1&0\\0&0&1\end{bmatrix}
$$

第一行乘三列分别得 $1,0,0$；第二行 $(0,1,4)$ 乘三列得 $0,1,0$（例如第二列：$0+(-15)+16=1$）；第三行 $(5,6,0)$ 乘三列得 $0,0,1$（例如第一列：$5(-24)+6(20)+0=0$）。全部成立。

**单侧逆。** 若方阵 $A,B$ 满足 $AB=I$，则 $A$ 的列空间包含 $AB$ 的列空间，而 $I$ 的列空间是 $\mathbb{R}^n$，故 $\operatorname{rank}(A)=n$，$A$ 可逆；两边左乘 $A^{-1}$ 得 $B=A^{-1}$。对 $m\times n$ 非方阵，左逆（$n<m$）与右逆（$n>m$）只在满秩时存在，且不唯一，这正是第 7 章伪逆的出发点。

**可逆的等价刻画。** 以下条件等价：(1) $A$ 可逆；(2) $A$ 的列线性无关；(3) $\operatorname{rank}(A)=n$；(4) $A\mathbf{x}=\mathbf{0}$ 只有零解；(5) 对任意 $\mathbf{b}$，$A\mathbf{x}=\mathbf{b}$ 有唯一解；(6) $\det(A)\ne 0$。前三者由第 1、3 章的秩理论给出，第 (6) 条由第 4 章给出；它们共享同一件事：没有非零向量被压成零。

**2×2 公式的来源。** 对 $A=\begin{bmatrix}a&b\\c&d\end{bmatrix}$，伴随矩阵为 $\begin{bmatrix}d&-b\\-c&a\end{bmatrix}$，直接相乘得

$$
\begin{bmatrix}a&b\\c&d\end{bmatrix}
\begin{bmatrix}d&-b\\-c&a\end{bmatrix}
=(ad-bc)\begin{bmatrix}1&0\\0&1\end{bmatrix}
$$

当 $ad-bc\ne 0$ 时两边除以该数，即得逆矩阵；当它为零时，两列线性相关，矩阵不可逆。

</details>

---

## 秩、可解性与复杂度

把本章算法串起来，可以用“主元”统一描述：消元结束后，主元个数就是 `rank(A)`；主元列对应基本变量，非主元列对应自由变量，自由变量个数为 `n - rank(A)`；若增广列引入新主元，则无解；若每个未知数都对应主元，则解唯一。这些结论合起来就是下一章的秩–零化度定理：`rank(A) + dim N(A) = n`。

在计算层面，几种常见任务的浮点运算量如下（A 为 n×n 方阵，按一次乘法或一次加法计一次 flop）：

| 任务 | 典型做法 | flop 量级 | n=1000 时约 |
| :--- | :--- | :--- | :--- |
| 矩阵乘法 `A @ B` | 三重循环 / 分块 | $2n^3$ | $2\times 10^9$ |
| LU 分解 | 高斯消元 + 记录乘子 | $\frac{2}{3}n^3$ | $6.7\times 10^8$ |
| 前代 + 回代 | 三角求解 | $n^2$ | $10^6$ |
| Gauss-Jordan 求逆 | `[A \| I]` 全消元 | $\sim 2n^3$ | $2\times 10^9$ |
| Cramer 法则 | n+1 个行列式 | $O(n^4)$ | $10^{12}$ 量级 |
| 行列式（消元法） | 三角化 + 对角线乘积 | $\frac{2}{3}n^3$ | $6.7\times 10^8$ |

Cramer 法则的劣势一目了然：它要算 n+1 个 n 阶行列式，即使每个用消元法在 `O(n^3)` 内算完，总量也达 `O(n^4)`；用它做工程求解属于“用理论工具干体力活”。LU 的 `(2/3)n³` 比矩阵乘法少一个常数因子，但更关键的是：分解一次之后，每个新右端只需 `O(n²)` 的前代 + 回代；如果右端有几百个，这个差距会被放大。Cramer 法则适合教学、证明与 2×2/3×3 手算，不适合大系统。下一章用四个子空间解释“无解时最小二乘为什么仍有最佳近似”，第 4 章说明行列式与可逆性的几何关系。

<details>
<summary>数学推导（可选看）：LU 的 $(2/3)n^3$ 估算与 Cramer 的量级</summary>

**LU 的 flop 估算。** 第 $k$ 步消去下方 $(n-k)$ 行，需要更新右下角 $(n-k)\times(n-k)$ 的子块：每行做一次乘法和一次加法的组合，约 $2(n-k)^2$ 次浮点运算，再加上 $(n-k)$ 次除法（除以主元）。对 $k=1,\dots,n-1$ 求和：

$$
\sum_{m=1}^{n-1}2m^2\approx \frac{2}{3}n^3
$$

乘法次数约 $\frac{1}{3}n^3$，加上乘减更新约 $\frac{1}{3}n^3$，合计约 $\frac{2}{3}n^3$。矩阵乘法没有“三角化”带来的节省，约 $2n^3$。前代与回代各约 $n^2$ 次运算，合计 $O(n^2)$。

**Cramer 定律的量级。** 需要 $n+1$ 个 $n$ 阶行列式。若每个用消元法在 $\frac{2}{3}n^3$ 内算出，总量约 $\frac{2}{3}n^4$；$n=1000$ 时是 $6.7\times10^{11}$，比 LU 的 $6.7\times10^8$ 高三个数量级。若用按行展开的递归定义，复杂度是阶乘级，更不可用。

**误差视角。** 前代/回代的每一步只有 $O(n)$ 项加减，误差传播通常温和；显式求逆则相当于解 $n$ 个右端，共 $O(n^3)$，且每个元素的舍入误差还会在后续相乘中累加。对条件数 $\kappa(A)$ 较大的矩阵，解 $A\mathbf{x}=\mathbf{b}$ 的前向误差可能被放大 $\kappa(A)$ 倍；此时应关注残差与条件数，而不是“逆矩阵看起来准不准”。

</details>

---

## 手写 LU 求解器与 NumPy 验证

第一段代码实现带部分主元的 LU 分解、前代与回代，并用本章的 3×3 算例验证。注意分解函数在交换 U 行的同时，交换了 P 行与 L 的前 k 列，这是保证 `PA=LU` 的关键。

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

输出与手算完全一致：部分主元先交换第 1、2 行，乘子为 0.5、−0.5、1，前代得 `y=(2,0,4)`，回代得 `x=(-1,-1,4)`，残差为 0。零主元例子中 P 交换两行后 `PA=I`，故 `L=I`、`U=I`。第二段代码实现 Gauss-Jordan 求逆，并检验奇异矩阵与不一致系统；`np.linalg.matrix_rank` 基于 SVD，比手写绝对阈值稳健（第 7 章解释奇异值判据）。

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

`max |A A^{-1} - I| = 7.11e-15` 说明逆矩阵在浮点精度内正确。奇异矩阵 S 的秩为 2，增广矩阵秩为 3，于是无解；`det(S) = 0.0` 也预告了第 4 章“行列式为零 ⇔ 不可逆”。实际工程里这段求逆代码只用于教学或确实需要矩阵逆的场合；求解方程组优先用 `solve` 或 LU。

> [!NOTE]
> 上面的手写 LU 用 `1e-12` 作为绝对阈值判断奇异，只适合教学和量级正常的矩阵。真实数据应先看奇异值或条件数；若矩阵元素普遍很小，绝对阈值会把非奇异矩阵误判为奇异。第 7 章会讨论数值秩与相对容差。

---

## 面试高频与速查

**Q：矩阵乘法为什么一般不可交换？`A @ B` 和 `B @ A` 谁先谁后？**
A：矩阵乘法是线性变换的复合，`A @ B` 表示先作用 B 再作用 A（`A(Bx)`）。旋转和剪切、平移和缩放都不可交换，顺序变了结果就变。记忆方法：从右往左读，或记住“列向量右乘矩阵”这一约定（`A x` 中 B 先动）。

**Q：为什么工程上不先求 `A^{-1}` 再乘 `b`？**
A：求逆是 `O(n³)`，比 LU 求解多花约三倍且多一轮舍入；多个右端时，LU 只分解一次、每次回代 `O(n²)`，优势更大。条件数大时显式求逆会把误差进一步放大；`solve` 内部用带主元的分解，更稳。只有确实需要矩阵形式的逆（协方差、变量替换）才求逆。

**Q：`PA = LU` 中的 P 是什么？为什么需要部分主元？**
A：P 是置换矩阵，记录行交换。换行有两个目的：避免零主元导致消元中断；让主元取当前列绝对值最大者，使乘子 `|m| ≤ 1`，抑制误差放大。P 满足 `P^{-1} = P^T`。

**Q：为什么交换 U 行的同时必须交换 L 的前 k 列行？**
A：L 中已经存下的乘子对应之前的消元步骤；交换行后，这些乘子必须跟着新行位置走，否则 `L U` 还原不出 `P A`。自检就是 `max |P A - L U|` 是否在机器精度附近。

**Q：`A x = b` 的三种情况怎么判？**
A：看 `rank(A)` 与 `rank([A|b])`：前者小于后者则无解；相等且等于未知数个数则唯一解；相等但小于未知数个数则无穷多解（自由变量 `n - r` 个）。只看 `rank(A)` 会把无解误判成无穷多解。

**Q：矩阵乘法为什么是 `2n³`？LU 为什么是 `(2/3)n³`？**
A：方阵乘法有 `n²` 个元素、每个做 `n` 次乘加，约 `2n³`；LU 每步只更新右下三角子块，累计约 `(2/3)n³`。实际速度还受内存带宽、缓存分块、数据类型、BLAS 实现影响，不能只看大 O。

**Q：可逆有哪些等价说法？**
A：`A` 可逆 ⇔ 列向量线性无关 ⇔ `rank(A) = n` ⇔ `A x = 0` 只有零解 ⇔ 任意 `b` 都有唯一解 ⇔ `det(A) ≠ 0`。对非方阵不谈可逆，只能谈列满秩/行满秩与左/右逆。

**Q：矩阵“奇异”和“病态”是一回事吗？**
A：不是。奇异是精确的秩亏，`det = 0`，不可逆；病态是可逆但条件数很大，输入的小扰动会导致解的大变化，浮点下可能看起来“快奇异”。用 `cond(A)` 或奇异值比值判断病态，用秩/SVD 判断数值奇异。

**Q：LU、QR、Cholesky 怎么选？**
A：一般方阵求解用 LU（带部分主元）；最小二乘、列满秩超定方程用 QR 更稳；对称正定矩阵用 Cholesky，只需一半计算量且无需换行；奇异或秩亏系统用 SVD/QR 截断或伪逆。选型要看矩阵结构、是否对称正定、是否只解一次、右端有多少。

**一句话记住：**

- `A @ B` 是先 B 后 A；乘法不交换，图形变换顺序写反必出事。
- 矩阵乘法约 `2n³`，LU 约 `(2/3)n³`；分解一次、回代多次，别求逆。
- `PA = LU` 的自检是 `max |P A - L U|`；换 U 行必须同步换 L 的前 k 列。
- 三种解看两个秩；`rank` 和 `cond` 一起看；`det` 小不等于奇异。
- 形状不对、`*` 不是 `@`、绝对值阈值判零，是数值 bug 的三大常客。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 部分主元后 `P A ≠ L U` | 交换 U 两行时忘记同步交换 L 的前 k−1 列 | 分解后立即检查 `np.abs(P @ A - L @ U).max()`，应在机器精度量级 |
| 消元时突然除零或得到 `inf`/`nan` | 主元为零或过小，且没有换行 | 使用部分主元；若整列下方全为零，则矩阵奇异或该列对应自由变量；用 SVD/秩复核 |
| 把无解系统当成“有无穷多解” | 只比较了 `rank(A)`，忽略增广列的秩 | 同时算 `rank(A)` 与 `rank([A \| b])`；检查是否出现 `(0,...,0 \| c)` |
| 行交换与列交换混淆 | 左乘置换换行，右乘置换换列；对变量的影响不同 | 记住 `P @ A` 换行、`A @ P` 换列；未知数顺序只在列变换时改变 |
| 先显式求逆再算 `A^{-1} b`，大矩阵又慢又不准 | 求逆与相乘各自引入误差，总复杂度更高 | 用 LU 或 `np.linalg.solve`；只有确实需要矩阵本身才求逆 |
| 用 `det(A) == 0` 判断精确奇异 | 浮点误差下行列式可能为 `1e-16` 而不是精确零 | 使用相对阈值、条件数或 SVD 判断数值秩；不要比较精确相等 |
| 认为矩阵乘法满足交换律 | 把函数复合误当成数值乘法 | 检查 `AB` 与 `BA` 的列空间/几何效果；多数矩阵不可交换 |
| 用 `A * B` 当矩阵乘法 | NumPy 的 `*` 是逐元素乘，广播后形状可能悄悄变了 | 矩阵乘法用 `@` 或 `np.matmul`；先打印 `A.shape`、`B.shape` 与结果形状 |
| 用 `np.linalg.solve` 解非方阵 | `solve` 只处理方阵、满秩系统 | 超定/欠定用 `lstsq`；先检查 `shape` 与 `rank`，再决定求解器 |
| 用整数数组做大规模矩阵运算 | 整数溢出、dtype 提升行为与预期不符 | 计算前显式 `astype(np.float64)`；float32 用于推理时注意精度与溢出 |

### 排错命令与定位步骤

**第 1 步：先查形状、类型和是否含 `NaN`。** 矩阵求解的“诡异结果”里，形状不匹配和输入坏值占很大比例。在求解前加一行诊断：

```python
import numpy as np

A = np.array([[2.0, 1.0, 1.0], [4.0, -6.0, 0.0], [-2.0, 7.0, 2.0]])
b = np.array([1.0, 2.0, 3.0])

print("A:", A.shape, A.dtype, "finite:", np.isfinite(A).all())
print("b:", b.shape, "finite:", np.isfinite(b).all())
print("rank(A) =", np.linalg.matrix_rank(A),
      " rank([A|b]) =", np.linalg.matrix_rank(np.column_stack([A, b])))
print("cond(A) =", f"{np.linalg.cond(A):.2f}")

x = np.linalg.solve(A, b)
print("x =", x)
print("residual =", f"{np.linalg.norm(A @ x - b):.2e}")
```

**第 2 步：解完必须看残差。** 计算 `r = A @ x - b`，打印 `np.linalg.norm(r)` 和相对残差 `||r|| / (||A|| ||x|| + ||b||)`。如果残差远大于 `eps * cond(A)` 的量级，结果不可信。注意：小残差只说明“方程被满足”，不保证“x 接近真解”，后者还受条件数影响。

**第 3 步：用条件数区分奇异与病态。** `np.linalg.cond(A)` 接近 `1/eps`（float64 约 `1e16`）时，矩阵在数值上接近奇异；`cond` 中等但很大（如 `1e8`）说明病态，解对输入误差敏感。若 `rank(A) < n` 则是精确/数值奇异；若 `rank(A) = n` 但 `cond` 很大，不要用 `det` 下结论。

**第 4 步：核对 `PA = LU` 与行交换。** 手写分解后立刻打印 `max |P @ A - L @ U|`。若差得远，优先查“交换 U 行时有没有同步交换 L 的前 k 列”；其次查 P 的方向（`P @ A` 还是 `A @ P`）。`P` 正交，`P^{-1} = P.T`，可以用 `P.T @ P` 是否为 I 佐证。

**第 5 步：监控线上求解指标。** 至少记录：`cond(A)` 的分布、残差范数、秩亏次数、求解耗时、`NaN` 次数、回退路径（改用 `lstsq` 或正则化）的触发率。若残差或条件数突然升高，先查输入特征是否出现共线列或量纲爆炸。

### 工程实践建议

- **求解用 `solve`，多右端用一次 LU**：`np.linalg.solve` 一次只解一个右端；多个右端可以 `solve(A, B)`，或先 `scipy.linalg.lu_factor` 再 `lu_solve`，避免重复分解。
- **不要用 `*` 做矩阵乘法**：`@` 才是矩阵乘法；逐元素乘在 NumPy 里是 `*`，在 MATLAB 里是 `.*`。读别人的代码先看运算符。
- **数值验证用 float64**：训练/推理可用 float32 甚至 bfloat16，但离线校验、残差、条件数、小矩阵求解用 float64，避免把舍入当成“模型问题”。
- **特征矩阵先查共线性**：常量列、完全相关的列、量级悬殊的列会让求解不稳定；标准化、去重、正则化或改 QR/SVD。
- **用 `det` 只做几何/理论判断**：`det` 的绝对值表示体积缩放，符号表示定向；不要用它判断大矩阵是否奇异，改用秩、奇异值、条件数。
- **性能优化先看数据布局**：矩阵乘法性能受内存布局和分块影响；批量矩阵乘（`@` 的 3D 形式）比 Python 循环快得多，但要注意广播与显存。

---

## 实战小任务

**任务：给一个线性系统做“求解体检”（约 25 分钟）**

**目标**：复用本章的 `lu_partial_pivot`、前代、回代，求解两个右端；验证 `PA=LU` 与残差；比较 `solve` 与 `inv` 的数值表现；最后用一个“行列式很小但秩满”的矩阵，体会“det 小 ≠ 奇异”。

**步骤**：

1. 新建 `solve_health.py`，把本章“手写 LU 求解器”里的 `lu_partial_pivot`、`forward_sub`、`back_sub` 三个函数复制进去，再追加下面代码：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[2.0, 1.0, 1.0],
              [4.0, -6.0, 0.0],
              [-2.0, 7.0, 2.0]])
b1 = np.array([1.0, 2.0, 3.0])
b2 = np.array([0.0, 1.0, 0.0])

P, L, U, swaps = lu_partial_pivot(A)
print("swaps =", swaps)
print("max |P A - L U| =", f"{np.abs(P @ A - L @ U).max():.2e}")
print("cond(A) =", f"{np.linalg.cond(A):.2f}")

for name, b in (("b1", b1), ("b2", b2)):
    x = back_sub(U, forward_sub(L, P @ b))        # 同一个 L、U 复用
    ref = np.linalg.solve(A, b)
    print(f"{name}: x = {x}")
    print(f"     residual = {np.linalg.norm(A @ x - b):.2e}"
          f"  match solve = {np.allclose(x, ref)}")

# inv 路线对比：多一次求逆，数值上不一定更差，但没必要
x_inv = np.linalg.inv(A) @ b1
print("inv route x =", x_inv,
      " diff vs solve =", f"{np.linalg.norm(x_inv - np.linalg.solve(A, b1)):.2e}")

# det 很小，但秩满：不要用 det 判奇异
S = np.array([[1.0, 1.0],
              [1.0, 1.0 + 1e-12]])
print("S: det =", f"{np.linalg.det(S):.2e}",
      " rank =", np.linalg.matrix_rank(S),
      " cond =", f"{np.linalg.cond(S):.2e}")
```

2. 运行并对照输出：

```bash
python solve_health.py
```

**预期输出**（数值保留 2 位或 4 位小数；`cond` 与机器有关，量级一致即可）：

```text
swaps = 1
max |P A - L U| = 0.00e+00
cond(A) = 20.83
b1: x = [-1. -1.  4.]
     residual = 0.00e+00  match solve = True
b2: x = [-0.3125 -0.375   1.    ]
     residual = 0.00e+00  match solve = True
inv route x = [-1. -1.  4.]  diff vs solve = 0.00e+00
S: det = 1.00e-12  rank = 2  cond = 4.00e+12
```

**验收标准**：

- `max |P A - L U|` 在机器精度量级（应显示 `0.00e+00` 或 `≤1e-14`），说明换行时 L 的同步没有写错。
- 两个右端都复用同一组 `L`、`U`，残差接近 0，且与 `np.linalg.solve` 一致。
- 能解释 `S` 的例子：`det` 只有 `1e-12`，但秩仍为 2、条件数 `4e12`，属于病态而非奇异；所以不能用 `det` 是否小来判断奇异性。
- 把 `L[[k, p], :k] = ...` 那行删掉或改错，程序应出现 `max |P A - L U|` 变大、`match solve = False`；你得能定位到“换行不同步”。

**可选扩展**：

- 增加 `n=100` 的随机矩阵，连续求解 200 个右端：比较“每次 `np.linalg.solve`”“LU 一次 + 200 次回代”“先 `inv` 再乘”的耗时与最大残差。
- 构造 Hilbert 矩阵 `H[i,j] = 1/(i+j+1)`（n=5、8、12），打印条件数与 `solve` 的残差，观察“矩阵看起来不大，条件数却爆炸”。
- 实现无换行的 Doolittle，对 `A=[[1,1],[1,1+1e-12]]` 和 `[[0,1],[1,0]]` 观察它如何失败，再解释部分主元救的是哪一步。

---

## 本章小结

- **矩阵是线性变换**：列是基向量的像，`A @ B` 表示先 B 后 A；旋转、剪切、平移不可交换，图形变换顺序错了现象很直观。
- **矩阵乘法有四种视角**：列组合、行组合、元素点积、分块；方阵乘法约 `2n³`，是 BLAS/GPU 的主战场。
- **高斯消元 + 两个秩**：`rank(A) < rank([A|b])` 无解，`r = r' = n` 唯一解，`r = r' < n` 无穷多解；自由变量维数是 `n - r`。
- **LU 与 `PA = LU`**：L 存乘子、U 存消元结果，前代 + 回代分两步；部分主元通过换行避免零/小主元，乘子满足 `|m| ≤ 1`；换 U 行必须同步换 L 的前 k 列。
- **求逆与复杂度**：Gauss-Jordan 用 `[A|I] → [I|A⁻¹]`；但工程求解优先 `solve`/LU，多右端复用分解，Cramer 只适合理论和小规模手算；`det` 小不等于奇异，看秩与条件数。
- **排错顺序**：形状/类型/有限值 → 残差 → 条件数与两个秩 → `PA=LU` 自检；遇到问题回查“常见坑”和对应的折叠推导。

下一章把消元结果提升为一张完整的“空间地图”：列空间、零空间、行空间、左零空间，证明秩–零化度定理，并解释为什么最小二乘的解一定落在行空间。

---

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

