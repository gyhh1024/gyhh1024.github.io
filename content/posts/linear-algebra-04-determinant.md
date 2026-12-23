---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 4
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 04 · 行列式：有向体积与代数余子式
summary: 从面积/体积缩放与定向的公理化定义出发，推导行列式性质、Leibniz 公式、余子式展开与伴随矩阵，讲清 Cramer 法则与可逆性判据。
---

## 本章目标与前置知识

前几章里，矩阵的秩回答“变换是否把某些方向压扁了”，LU 分解回答“如何解方程”，但这两个问题背后还藏着一个更精细的量：**变换把体积放大或缩小了多少倍，以及是否翻转了定向。** 这个量就是行列式。它在一维是带符号的长度缩放，在二维是有向面积，在三维是有向体积，在高维是 $n$ 维有向体积；它同时编码了“能否可逆”与“特征值如何相乘”这两条主线。

本章沿着“几何 → 公理 → 组合公式 → 展开计算 → 伴随矩阵 → Cramer 法则 → 特征值与体积”的路径展开。你会看到，看似机械的“对角线相减”和“按行展开”并非凭空规定，而是由三条公理唯一确定的；你也会看到，为什么 Cramer 法则只适合理论推导与小规模手算，而不适合工程求解。所有算例都会用 NumPy 交叉验证。

前置知识：第 2 章的矩阵乘法、三角矩阵与初等行变换；第 3 章的秩与可逆性；高中阶段的平面几何与排列组合基础。若你已经会算 $2\times 2$ 与 $3\times 3$ 行列式，本章会告诉你那些口诀背后的结构与边界。

读完本章你应当能够：

- 用有向面积、有向体积解释 $\det$ 的符号与绝对值，并说明 $\det=0$ 的几何含义。
- 从三条公理推导行列式的交换、数乘、重复列、行列式乘积等性质。
- 用排列与 Leibniz 公式写出 $2\times 2$、$3\times 3$ 的展开，并解释 $n!$ 复杂度的来源。
- 用余子式、代数余子式与 Laplace 展开计算 $3\times 3$、$4\times 4$ 行列式。
- 由伴随矩阵求逆，推导并正确使用 Cramer 法则，说明其复杂度与数值局限。
- 解释 $\det(A)=\prod\lambda_i$、$\det(A)\ne 0\iff A$ 可逆，以及 $\det$ 与体积缩放、定向的关系。

## 面积、体积与定向

先看二维。设 $\mathbf{u}=(a,c)^T$、$\mathbf{v}=(b,d)^T$，以原点、$\mathbf{u}$、$\mathbf{u}+\mathbf{v}$、$\mathbf{v}$ 为顶点的平行四边形有向面积，可以用鞋带公式计算：

$$
\frac12\Big[0+\\big(a(c+d)-(a+b)c\big)+\\big((a+b)d-b(c+d)\big)+0\Big]
=ad-bc
$$

两个括号都化简为 $ad-bc$，故有向面积恰好是

$$
\det\begin{bmatrix}a&b\\c&d\end{bmatrix}=ad-bc
$$

当 $ad-bc>0$ 时，从 $\mathbf{u}$ 转到 $\mathbf{v}$ 是逆时针方向；当 $ad-bc<0$ 时是顺时针方向；当 $ad-bc=0$ 时两列共线，平行四边形被压成一条线段，面积为 $0$。**行列式的绝对值是面积，符号是定向**，这是本章全部性质的几何源头。

三维情形完全类似。设 $A=[\mathbf{u}\ \mathbf{v}\ \mathbf{w}]$ 是 $3\times 3$ 矩阵，则

$$
\det(A)=\mathbf{u}\cdot(\mathbf{v}\times\mathbf{w})
$$

是三个列向量的**标量三重积**。它的绝对值等于由 $\mathbf{u},\mathbf{v},\mathbf{w}$ 张成的平行六面体体积；符号表示这三个向量构成右手系还是左手系。若三向量共面，体积为零，行列式也为零。例如取

$$
\mathbf{u}=\begin{bmatrix}2\\0\\0\end{bmatrix},\quad
\mathbf{v}=\begin{bmatrix}1\\3\\0\end{bmatrix},\quad
\mathbf{w}=\begin{bmatrix}4\\5\\6\end{bmatrix}
$$

则 $\det[\mathbf{u}\ \mathbf{v}\ \mathbf{w}]=2\cdot 3\cdot 6=36$：这个平行六面体体积为 $36$，行列式为正，因为三向量按右手顺序排列。

**形变算例**：考察三个 $2\times 2$ 矩阵——

$$
A_1=\begin{bmatrix}2&1\\1&2\end{bmatrix},\quad
A_2=\begin{bmatrix}1&2\\2&1\end{bmatrix},\quad
A_3=\begin{bmatrix}1&2\\2&4\end{bmatrix}
$$

分别计算 $\det(A_1)=2\cdot 2-1\cdot 1=3$，$\det(A_2)=1\cdot 1-2\cdot 2=-3$，$\det(A_3)=1\cdot 4-2\cdot 2=0$。几何上，$A_1$ 把单位正方形拉成面积 $3$ 的平行四边形且保持定向；$A_2$ 同样把面积变成 $3$，但两列顺序互换，定向翻转；$A_3$ 的两列成比例，整个平面被压到直线 $y=2x$ 上，面积为零，矩阵不可逆。

```svg
<!-- caption: 图 4-1：行列式的三种命运——det > 0 保定向且面积放大，det < 0 翻转定向，det = 0 把平面压成直线 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="d1-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="d1-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="d1-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="d1-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="28" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">二阶行列式：单位正方形被映成有向面积 |det| 的平行四边形</text>

  <!-- 面板 1：det = +3 -->
  <rect x="20" y="44" width="240" height="290" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="140" y="68" font-size="12" font-weight="bold" fill="var(--svg-green)" text-anchor="middle">A1：det = +3（保定向）</text>
  <line x1="80" y1="238" x2="246" y2="238" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#d1-ink)"/>
  <line x1="80" y1="238" x2="80" y2="96" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#d1-ink)"/>
  <polygon points="80,238 115,238 115,203 80,203" fill="none" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3,3"/>
  <polygon points="80,238 150,203 185,133 115,168" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <line x1="80" y1="238" x2="150" y2="203" stroke="var(--svg-accent)" stroke-width="2.4" marker-end="url(#d1-acc)"/>
  <line x1="80" y1="238" x2="115" y2="168" stroke="var(--svg-teal)" stroke-width="2.4" marker-end="url(#d1-teal)"/>
  <circle cx="80" cy="238" r="3" fill="var(--svg-ink)"/>
  <text x="72" y="254" font-size="11" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="155" y="206" font-size="11" fill="var(--svg-accent)" text-anchor="start">Ae1</text>
  <text x="103" y="161" font-size="11" fill="var(--svg-teal)" text-anchor="end">Ae2</text>
  <text x="140" y="308" font-size="11" fill="var(--svg-ink)" text-anchor="middle">面积 = 3，逆时针排列</text>

  <!-- 面板 2：det = -3 -->
  <rect x="275" y="44" width="240" height="290" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="395" y="68" font-size="12" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">A2：det = −3（翻定向）</text>
  <line x1="335" y1="238" x2="501" y2="238" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#d1-ink)"/>
  <line x1="335" y1="238" x2="335" y2="96" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#d1-ink)"/>
  <polygon points="335,238 370,238 370,203 335,203" fill="none" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3,3"/>
  <polygon points="335,238 370,168 435,133 400,203" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.6"/>
  <line x1="335" y1="238" x2="370" y2="168" stroke="var(--svg-accent)" stroke-width="2.4" marker-end="url(#d1-acc)"/>
  <line x1="335" y1="238" x2="400" y2="203" stroke="var(--svg-teal)" stroke-width="2.4" marker-end="url(#d1-teal)"/>
  <circle cx="335" cy="238" r="3" fill="var(--svg-ink)"/>
  <text x="327" y="254" font-size="11" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="360" y="161" font-size="11" fill="var(--svg-accent)" text-anchor="end">Ae1</text>
  <text x="405" y="206" font-size="11" fill="var(--svg-teal)" text-anchor="start">Ae2</text>
  <text x="395" y="308" font-size="11" fill="var(--svg-ink)" text-anchor="middle">面积 = 3，但定向翻转</text>

  <!-- 面板 3：det = 0 -->
  <rect x="530" y="44" width="240" height="290" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="650" y="68" font-size="12" font-weight="bold" fill="var(--svg-amber)" text-anchor="middle">A3：det = 0（降维）</text>
  <line x1="585" y1="238" x2="751" y2="238" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#d1-ink)"/>
  <line x1="585" y1="238" x2="585" y2="96" stroke="var(--svg-ink)" stroke-width="1.4" marker-end="url(#d1-ink)"/>
  <polygon points="585,238 620,238 620,203 585,203" fill="none" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3,3"/>
  <line x1="557" y1="294" x2="662" y2="84" stroke="var(--svg-amber)" stroke-width="9" opacity="0.18"/>
  <line x1="557" y1="294" x2="662" y2="84" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="6,4"/>
  <line x1="585" y1="238" x2="620" y2="168" stroke="var(--svg-accent)" stroke-width="2.4" marker-end="url(#d1-acc)"/>
  <line x1="585" y1="238" x2="655" y2="98" stroke="var(--svg-amber)" stroke-width="2.4" marker-end="url(#d1-amber)"/>
  <circle cx="585" cy="238" r="3" fill="var(--svg-ink)"/>
  <text x="577" y="254" font-size="11" fill="var(--svg-ink)" text-anchor="end">O</text>
  <text x="626" y="181" font-size="11" fill="var(--svg-accent)" text-anchor="start">Ae1</text>
  <text x="664" y="112" font-size="11" fill="var(--svg-amber)" text-anchor="start">Ae2 = 2Ae1</text>
  <text x="650" y="308" font-size="11" fill="var(--svg-ink)" text-anchor="middle">平面压成一条直线，面积 = 0</text>
</svg>
```

> [!IMPORTANT]
> 行列式只对方阵有定义。非方阵的“体积缩放”需要借助第 7 章的奇异值来讨论；对 $m\times n$ 矩阵，$\det(A^TA)$ 或 $\det(AA^T)$ 才有意义，它们度量的是列空间或行空间中的体积因子。

## 行列式的公理化定义与性质

与其从 Leibniz 公式硬背展开，不如先问：满足什么条件的函数才配称为“有向体积”？设函数 $D$ 把 $n$ 个列向量 $\mathbf{a}_1,\dots,\mathbf{a}_n\in\mathbb{R}^n$ 映为实数，满足三条公理：

1. **对每一列线性（多重线性）**：固定其余列，$D$ 对某一列是线性的，例如
   $$
   D(\dots,c\mathbf{u}+d\mathbf{v},\dots)=cD(\dots,\mathbf{u},\dots)+dD(\dots,\mathbf{v},\dots)
   $$
2. **交错性**：若有两列相等，则 $D(\dots,\mathbf{u},\dots,\mathbf{u},\dots)=0$。
3. **归一化**：$D(\mathbf{e}_1,\dots,\mathbf{e}_n)=1$，即单位立方体的体积为 $1$。

满足这三条的函数存在且唯一，它就是行列式 $\det$。从公理可以推出一系列熟悉性质：

- **交换两列，行列式变号**。由多重线性，$D(\dots,\mathbf{u}+\mathbf{v},\dots,\mathbf{u}+\mathbf{v},\dots)$ 按两列分别展开为四项；两列都取 $\mathbf{u}$ 与两列都取 $\mathbf{v}$ 的项由交错性为零，剩下 $D(\dots,\mathbf{u},\dots,\mathbf{v},\dots)+D(\dots,\mathbf{v},\dots,\mathbf{u},\dots)=0$，故交换变号。
- **某一列乘 $c$，行列式乘 $c$**；因此 $n$ 列都乘 $c$ 时，$\det(cA)=c^n\det(A)$。例如 $\det(2I_3)=8$。
- **两列成比例（含某列为零）时行列式为零**；更一般地，若列向量线性相关，则行列式为零。因为相关意味着一列是其余列的线性组合，由多重线性可拆成若干个“两列相同”的行列式之和，全部为零。
- **把一列的 $k$ 倍加到另一列，行列式不变**：拆开后“重复列”那一项为零，剩下原行列式。
- **上三角或下三角矩阵的行列式等于对角元之积**；对角矩阵同理。例如 $\det\operatorname{diag}(2,3,4)=24$。
- **$\det(I)=1$**，零矩阵的行列式为 $0$（$n\ge 1$）。
- **$\det(AB)=\det(A)\det(B)$**。证明思路：若 $B$ 奇异，则 $AB$ 奇异，两边均为零；若 $B$ 可逆，固定 $B$ 后考察 $F(A)=\det(AB)$。$AB$ 的每一列是 $A$ 的列以 $B$ 的对应列为系数的线性组合，因此 $F$ 对 $A$ 的列多重线性、交错，且 $F(I)=\det(B)$。由行列式的唯一性（下一节的 Leibniz 公式可证），$F(A)=\det(B)\det(A)$。于是 $\det(AB)=\det(A)\det(B)$，且 $\det(A^{-1})=1/\det(A)$。
- **$\det(A^T)=\det(A)$**，证明可用 Leibniz 公式中置换取逆保持符号这一事实。由此，关于列的性质全部可以照搬到行：交换两行变号、某行乘 $c$ 行列式乘 $c$、把一行倍数加到另一行不变、三角阵行列式为对角元乘积。
- **$\det(A)\ne 0$ 当且仅当 $A$ 可逆**。用行变换把 $A$ 化为 RREF：交换行只改变符号，行乘非零数只改变非零因子，行加法不改变行列式，因此 $\det(A)$ 等于 $\det(\mathrm{RREF})$ 乘以一个非零常数。若 $A$ 满秩，RREF 为 $I$，$\det(A)\ne 0$；若秩小于 $n$，RREF 有全零行，$\det(A)=0$。

> [!WARNING]
> 行列式对**加法**并不线性：一般 $\det(A+B)\ne\det(A)+\det(B)$。例如 $A=B=I_2$ 时左边 $\det(2I)=4$，右边 $1+1=2$。唯一保持线性的是“固定其余列、只让一列变化”，这正是“多重线性”的含义；不要把它误用成“矩阵加法”。

## 排列与 Leibniz 公式

把行列式写成元素乘积之和，需要一点排列语言。$n$ 个元素的一个**排列**是双射 $\sigma:\{1,\dots,n\}\to\{1,\dots,n\}$，共有 $n!$ 个。排列的**逆序数**是满足 $i<j$ 但 $\sigma(i)>\sigma(j)$ 的数对个数，记作 $\operatorname{inv}(\sigma)$；其奇偶性决定符号

$$
\operatorname{sgn}(\sigma)=(-1)^{\operatorname{inv}(\sigma)}
$$

偶排列符号为 $+1$，奇排列为 $-1$。交换排列中任意两个元素会改变逆序数的奇偶性，因此符号翻转。于是有 **Leibniz 公式**：

$$
\det(A)=\sum_{\sigma\in S_n}\operatorname{sgn}(\sigma)\prod_{i=1}^{n}a_{i,\sigma(i)}
$$

即从每一行取一个元素、每一列恰好取一次，按排列的奇偶性决定正负，再求和。$2\times 2$ 时 $S_2=\{12,21\}$，前者偶、后者奇：

$$
\det\begin{bmatrix}a&b\\c&d\end{bmatrix}=ad-bc
$$

$3\times 3$ 时共有 $6$ 项，偶排列 $(123),(231),(312)$ 取正，奇排列 $(132),(213),(321)$ 取负：

$$
\det A=a_{11}a_{22}a_{33}+a_{12}a_{23}a_{31}+a_{13}a_{21}a_{32}
-a_{11}a_{23}a_{32}-a_{12}a_{21}a_{33}-a_{13}a_{22}a_{31}
$$

这个公式也直接说明 $\det(A^T)=\det(A)$：在 $A^T$ 的 Leibniz 求和中，项为 $\operatorname{sgn}(\sigma)\prod_i a_{\sigma(i),i}$，令 $j=\sigma(i)$、$i=\sigma^{-1}(j)$，则乘积变成 $\prod_j a_{j,\sigma^{-1}(j)}$，而 $\operatorname{sgn}(\sigma^{-1})=\operatorname{sgn}(\sigma)$，对 $\sigma$ 求和与对 $\sigma^{-1}$ 求和相同，故行列式不变。

**算例**：用 Leibniz 公式计算

$$
A=\begin{bmatrix}2&-1&0\\1&3&2\\0&1&4\end{bmatrix}
$$

六个排列对应的项如下：

| 排列 $\sigma$ | 奇偶性 | 乘积 | 贡献 |
| :--- | :--- | :--- | :--- |
| $(1,2,3)$ | 偶 | $a_{11}a_{22}a_{33}=2\cdot 3\cdot 4$ | $+24$ |
| $(2,3,1)$ | 偶 | $a_{12}a_{23}a_{31}=(-1)\cdot 2\cdot 0$ | $0$ |
| $(3,1,2)$ | 偶 | $a_{13}a_{21}a_{32}=0\cdot 1\cdot 1$ | $0$ |
| $(1,3,2)$ | 奇 | $a_{11}a_{23}a_{32}=2\cdot 2\cdot 1$ | $-4$ |
| $(2,1,3)$ | 奇 | $a_{12}a_{21}a_{33}=(-1)\cdot 1\cdot 4$ | $+4$ |
| $(3,2,1)$ | 奇 | $a_{13}a_{22}a_{31}=0\cdot 3\cdot 0$ | $0$ |

总和为 $24-4+4=24$。注意奇排列 $(1,3,2)$ 的乘积是 $4$，因符号为负贡献 $-4$；而 $(2,1,3)$ 的乘积是 $-4$，再乘负号贡献 $+4$。

Leibniz 公式的理论价值远大于计算价值：$n=10$ 时已有 $10!=3\,628\,800$ 项，$n=20$ 时超过 $2.4\times 10^{18}$ 项。因此精确计算大矩阵行列式不能直接套用定义，必须借助消元法（$O(n^3)$）；下一章之前的 LU 分解与本章的 Laplace 展开，正是两条更实用的路线。

## 余子式与 Laplace 展开

对 $n\times n$ 矩阵 $A$，删去第 $i$ 行与第 $j$ 列后剩下的 $(n-1)\times(n-1)$ 矩阵的行列式称为**余子式** $M_{ij}$；再加上符号因子 $(-1)^{i+j}$，得到**代数余子式**

$$
C_{ij}=(-1)^{i+j}M_{ij}
$$

**Laplace 展开定理**：对任意固定的行 $i$，有

$$
\det(A)=\sum_{j=1}^{n}a_{ij}C_{ij}=\sum_{j=1}^{n}(-1)^{i+j}a_{ij}M_{ij}
$$

对任意固定的列 $j$ 也有类似公式 $\det(A)=\sum_{i=1}^{n}a_{ij}C_{ij}$。证明思路是把 Leibniz 公式中满足 $\sigma(i)=j$ 的项归为一组：去掉第 $i$ 行与第 $j$ 列后，剩余部分是一个 $(n-1)$ 阶排列，其符号恰好等于 $(-1)^{i+j}\operatorname{sgn}(\sigma')$；对所有 $j$ 求和即得展开式。

**算例**：对上面的 $A$ 按第一行展开：

$$
\det(A)=2\cdot M_{11}-(-1)\cdot M_{12}+0\cdot M_{13}
=2\det\begin{bmatrix}3&2\\1&4\end{bmatrix}+\det\begin{bmatrix}1&2\\0&4\end{bmatrix}
$$

$$
=2(12-2)+(4-0)=20+4=24
$$

其中 $C_{11}=+10$、$C_{12}=-4$、$C_{13}=+1$。若按第三行展开，只需算两项（因为 $a_{31}=0$）：$0\cdot C_{31}+1\cdot C_{32}+4\cdot C_{33}$。计算 $C_{32}=-M_{32}=-\det\begin{bmatrix}2&0\\1&2\end{bmatrix}=-4$，$C_{33}=M_{33}=\det\begin{bmatrix}2&-1\\1&3\end{bmatrix}=7$，故行列式为 $1(-4)+4\cdot 7=24$，与第一行展开一致。

**选行技巧**：展开前先找零最多的行或列。例如

$$
D=\begin{bmatrix}1&2&3&4\\0&2&1&0\\0&3&0&1\\0&1&2&0\end{bmatrix}
$$

第一列只有第一个元素非零，按第一列展开：

$$
\det(D)=1\cdot(-1)^{1+1}\det\begin{bmatrix}2&1&0\\3&0&1\\1&2&0\end{bmatrix}
$$

再按第三列展开，$2\cdot 0$ 与最后一行相关项化简可得该 $3\times 3$ 行列式为 $-3$，所以 $\det(D)=-3$。如果不先找零，直接按定义展开会多出许多无用计算。

**分块三角矩阵**也经常出现。若

$$
M=\begin{bmatrix}A&B\\0&D\end{bmatrix}
$$

其中 $A$ 为 $p\times p$、$D$ 为 $q\times q$ 方阵，则 $\det(M)=\det(A)\det(D)$。证明可对 $A$ 的阶数归纳，或利用把 $M$ 化为分块对角形的一系列行变换。对分块对角矩阵 $\operatorname{diag}(A,D)$，结论同样成立。例如

$$
\det\begin{bmatrix}1&2&0&0\\3&4&0&0\\0&0&2&1\\0&0&5&3\end{bmatrix}
=\det\begin{bmatrix}1&2\\3&4\end{bmatrix}\det\begin{bmatrix}2&1\\5&3\end{bmatrix}
=(-2)(1)=-2
$$

这个技巧在计算协方差矩阵、分块相关矩阵与递归最小二乘时会反复用到。

## 伴随矩阵、求逆与 Cramer 法则

把所有代数余子式排成矩阵再转置，就得到**伴随矩阵**：

$$
\operatorname{adj}(A)=C^T,\qquad C_{ij}=(-1)^{i+j}M_{ij}
$$

伴随矩阵的核心恒等式是

$$
A\,\operatorname{adj}(A)=\det(A)\,I
$$

证明：第 $(i,j)$ 个元素为

$$
(A\operatorname{adj}(A))_{ij}=\sum_{k=1}^{n}a_{ik}\operatorname{adj}_{kj}=\sum_{k=1}^{n}a_{ik}C_{jk}
$$

当 $i=j$ 时，这正是 $\det(A)$ 按第 $i$ 行展开；当 $i\ne j$ 时，它等于“把 $A$ 的第 $j$ 行替换成第 $i$ 行后再按第 $j$ 行展开”的结果，而新矩阵有两行相同，行列式为零。因此对角元全为 $\det(A)$，非对角元全为零。于是当 $\det(A)\ne 0$ 时，

$$
A^{-1}=\frac{1}{\det(A)}\operatorname{adj}(A)
$$

**$2\times 2$ 情形**：$A=\begin{bmatrix}a&b\\c&d\end{bmatrix}$ 的伴随矩阵为 $\begin{bmatrix}d&-b\\-c&a\end{bmatrix}$，故

$$
A^{-1}=\frac{1}{ad-bc}\begin{bmatrix}d&-b\\-c&a\end{bmatrix}
$$

与第 2 章的公式一致。

**$3\times 3$ 算例**：仍取 $A=\begin{bmatrix}2&-1&0\\1&3&2\\0&1&4\end{bmatrix}$。前面已算得各代数余子式，余子式矩阵为

$$
C=\begin{bmatrix}10&-4&1\\4&8&-2\\-2&-4&7\end{bmatrix}
$$

转置得

$$
\operatorname{adj}(A)=\begin{bmatrix}10&4&-2\\-4&8&-4\\1&-2&7\end{bmatrix},\qquad
A^{-1}=\frac{1}{24}\begin{bmatrix}10&4&-2\\-4&8&-4\\1&-2&7\end{bmatrix}
$$

直接验算 $A\operatorname{adj}(A)=24I$，故 $A^{-1}$ 正确。伴随矩阵法在理论上非常漂亮，但计算 $n^2$ 个 $(n-1)$ 阶行列式需要 $O(n^4)$ 甚至更高代价，只适合小规模手算。

**Cramer 法则**是伴随矩阵公式的直接推论。设 $A$ 为 $n\times n$ 可逆矩阵，$\mathbf{b}\in\mathbb{R}^n$，把 $A$ 的第 $i$ 列替换为 $\mathbf{b}$ 得到矩阵 $A_i$。由 $\mathbf{x}=A^{-1}\mathbf{b}$ 的第 $i$ 个分量：

$$
x_i=\frac{1}{\det(A)}\sum_{j=1}^{n}\operatorname{adj}_{ij}b_j
=\frac{1}{\det(A)}\sum_{j=1}^{n}C_{ji}b_j
=\frac{\det(A_i)}{\det(A)}
$$

最后一步正是把 $\det(A_i)$ 按第 $i$ 列展开。于是

$$
x_i=\frac{\det(A_i)}{\det(A)},\qquad i=1,\dots,n
$$

**算例**：对 $A$ 取 $\mathbf{b}=(1,2,3)^T$。分别计算三个替换矩阵的行列式：

$$
\det(A_1)=\det\begin{bmatrix}1&-1&0\\2&3&2\\3&1&4\end{bmatrix}=12,\quad
\det(A_2)=\det\begin{bmatrix}2&1&0\\1&2&2\\0&3&4\end{bmatrix}=0,\quad
\det(A_3)=\det\begin{bmatrix}2&-1&1\\1&3&2\\0&1&3\end{bmatrix}=18
$$

故 $\mathbf{x}=(12/24,\,0/24,\,18/24)^T=(1/2,\,0,\,3/4)^T$。代回验证：第一行 $2(1/2)-0+0=1$；第二行 $1(1/2)+3\cdot 0+2(3/4)=0.5+1.5=2$；第三行 $0+0+4(3/4)=3$，全部成立。

Cramer 法则的局限有三条：第一，它只适用于**可逆方阵**，奇异系统无法给出解；第二，它需要 $n+1$ 个 $n$ 阶行列式，即使每个用消元法在 $O(n^3)$ 内算完，总量也达 $O(n^4)$，而 LU 求解只需 $O(n^3)$；第三，分母 $\det(A)$ 可能很小，导致数值不稳定，且它不会顺带给出秩、零空间或最小二乘信息。因此它适合教学、证明与 $2\times 2$、$3\times 3$ 的手算，不适合大系统求解。

```svg
<!-- caption: 图 4-2：伴随矩阵的结构——代数余子式矩阵转置后与 A 相乘得到 det(A) 倍单位阵，除以 det(A) 即得逆矩阵 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)"/>
  <text x="400" y="30" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">伴随矩阵：A · adj(A) = det(A) · I，且 A⁻¹ = adj(A) / det(A)</text>

  <rect x="25" y="48" width="425" height="286" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>

  <!-- A -->
  <g>
    <rect x="38" y="64" width="108" height="108" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <g stroke="var(--svg-border)" stroke-width="1">
      <line x1="74" y1="64" x2="74" y2="172"/><line x1="110" y1="64" x2="110" y2="172"/>
      <line x1="38" y1="100" x2="146" y2="100"/><line x1="38" y1="136" x2="146" y2="136"/>
    </g>
    <g font-size="12" fill="var(--svg-ink)" text-anchor="middle">
      <text x="56" y="88">2</text><text x="92" y="88">−1</text><text x="128" y="88">0</text>
      <text x="56" y="124">1</text><text x="92" y="124">3</text><text x="128" y="124">2</text>
      <text x="56" y="160">0</text><text x="92" y="160">1</text><text x="128" y="160">4</text>
    </g>
    <text x="92" y="192" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">A</text>
  </g>

  <text x="162" y="124" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">·</text>

  <!-- adj -->
  <g>
    <rect x="178" y="64" width="108" height="108" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <g stroke="var(--svg-border)" stroke-width="1">
      <line x1="214" y1="64" x2="214" y2="172"/><line x1="250" y1="64" x2="250" y2="172"/>
      <line x1="178" y1="100" x2="286" y2="100"/><line x1="178" y1="136" x2="286" y2="136"/>
    </g>
    <g font-size="12" fill="var(--svg-ink)" text-anchor="middle">
      <text x="196" y="88">10</text><text x="232" y="88">4</text><text x="268" y="88">−2</text>
      <text x="196" y="124">−4</text><text x="232" y="124">8</text><text x="268" y="124">−4</text>
      <text x="196" y="160">1</text><text x="232" y="160">−2</text><text x="268" y="160">7</text>
    </g>
    <text x="232" y="192" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">adj(A)</text>
  </g>

  <text x="301" y="124" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">=</text>

  <!-- 24 I -->
  <g>
    <rect x="314" y="64" width="108" height="108" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
    <g stroke="var(--svg-border)" stroke-width="1">
      <line x1="350" y1="64" x2="350" y2="172"/><line x1="386" y1="64" x2="386" y2="172"/>
      <line x1="314" y1="100" x2="422" y2="100"/><line x1="314" y1="136" x2="422" y2="136"/>
    </g>
    <g font-size="12" font-weight="bold" fill="var(--svg-green)" text-anchor="middle">
      <text x="332" y="88">24</text><text x="368" y="88">0</text><text x="404" y="88">0</text>
      <text x="332" y="124">0</text><text x="368" y="124">24</text><text x="404" y="124">0</text>
      <text x="332" y="160">0</text><text x="368" y="160">0</text><text x="404" y="160">24</text>
    </g>
    <text x="368" y="192" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">24 I</text>
  </g>

  <!-- 余子式矩阵 C 转置 -->
  <g>
    <rect x="38" y="214" width="108" height="108" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <g stroke="var(--svg-border)" stroke-width="1">
      <line x1="74" y1="214" x2="74" y2="322"/><line x1="110" y1="214" x2="110" y2="322"/>
      <line x1="38" y1="250" x2="146" y2="250"/><line x1="38" y1="286" x2="146" y2="286"/>
    </g>
    <g font-size="12" fill="var(--svg-ink)" text-anchor="middle">
      <text x="56" y="238">10</text><text x="92" y="238">−4</text><text x="128" y="238">1</text>
      <text x="56" y="274">4</text><text x="92" y="274">8</text><text x="128" y="274">−2</text>
      <text x="56" y="310">−2</text><text x="92" y="310">−4</text><text x="128" y="310">7</text>
    </g>
    <text x="38" y="208" font-size="10" fill="var(--svg-muted)" text-anchor="start">代数余子式矩阵 C</text>
  </g>
  <line x1="154" y1="268" x2="188" y2="268" stroke="var(--svg-amber)" stroke-width="2"/>
  <polygon points="188,268 179,262 179,274" fill="var(--svg-amber)"/>
  <text x="171" y="258" font-size="10" fill="var(--svg-amber)" text-anchor="middle">转置</text>
  <text x="200" y="264" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="start">adj(A) = C^T</text>
  <text x="200" y="286" font-size="10" fill="var(--svg-muted)" text-anchor="start">C_ij = (−1)^(i+j) M_ij</text>
  <text x="200" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="start">转置后第 (i,j) 元变为 C_ji</text>

  <!-- 右侧说明 -->
  <rect x="468" y="48" width="307" height="286" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="621" y="72" font-size="12" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">定义、恒等式与代价</text>
  <text x="482" y="100" font-size="11" fill="var(--svg-ink)" text-anchor="start">M_ij：删去第 i 行、第 j 列后的余子式</text>
  <text x="482" y="126" font-size="11" fill="var(--svg-ink)" text-anchor="start">C_ij = (−1)^(i+j) M_ij（代数余子式）</text>
  <text x="482" y="152" font-size="11" fill="var(--svg-ink)" text-anchor="start">adj(A) = C^T（伴随矩阵）</text>
  <rect x="482" y="166" width="280" height="40" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="622" y="184" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">A · adj(A) = det(A) I</text>
  <text x="622" y="199" font-size="10" fill="var(--svg-muted)" text-anchor="middle">i = j 时按行展开；i ≠ j 时两行相同、行列式为零</text>
  <rect x="482" y="218" width="280" height="40" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="622" y="236" font-size="11" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">A⁻¹ = adj(A) / det(A)（det ≠ 0）</text>
  <text x="622" y="251" font-size="10" fill="var(--svg-muted)" text-anchor="middle">本例 det(A) = 24，A⁻¹ = adj(A) / 24</text>
  <text x="482" y="282" font-size="11" fill="var(--svg-ink)" text-anchor="start">Cramer：x_i = det(A_i) / det(A)</text>
  <text x="482" y="304" font-size="11" fill="var(--svg-rose)" text-anchor="start">代价：n + 1 个行列式，约 O(n^4)</text>
  <text x="482" y="324" font-size="10" fill="var(--svg-muted)" text-anchor="start">工程上仍应使用 LU 分解求解</text>
</svg>
```

## 行列式与可逆、特征值、体积缩放

把前面的性质集中起来，行列式有三重身份。

**第一，可逆性的判据。** 由行变换与 RREF 的讨论：

$$
A\text{ 可逆}\iff \det(A)\ne 0\iff \operatorname{rank}(A)=n\iff N(A)=\{\mathbf{0}\}
$$

这也给出了 $A\operatorname{adj}(A)=\det(A)I$ 的另一种读法：当 $\det(A)\ne 0$ 时，$\operatorname{adj}(A)/\det(A)$ 就是逆矩阵；当 $\det(A)=0$ 时，该恒等式退化为 $A\operatorname{adj}(A)=0$，伴随矩阵的列都落在 $A$ 的零空间里，无法给出逆。

**第二，特征值的乘积。** 对可对角化矩阵 $A=PDP^{-1}$，由 $\det(AB)=\det(A)\det(B)$ 与 $\det(P^{-1})=1/\det(P)$ 得

$$
\det(A)=\det(P)\det(D)\det(P^{-1})=\det(D)=\prod_{i=1}^{n}\lambda_i
$$

一般矩阵也可以在上三角化（Schur 分解）后得到同样结论：特征值都在对角线上，行列式等于对角元乘积。因此 $\det(A)=\prod\lambda_i$，且 $\det(A)\ne 0$ 等价于所有特征值非零。第 5 章会系统讨论特征值与对角化；这里先记住 $2\times 2$ 的两个常用关系：

$$
\operatorname{tr}(A)=\lambda_1+\lambda_2,\qquad \det(A)=\lambda_1\lambda_2
$$

例如 $A=\begin{bmatrix}2&1\\1&2\end{bmatrix}$ 的特征值为 $3$ 与 $1$，故 $\det(A)=3$、$\operatorname{tr}(A)=4$，与直接计算一致。

**第三，体积缩放与定向。** 对任意可测区域 $\Omega\subseteq\mathbb{R}^n$，线性变换 $A$ 把它的体积变成 $|\det(A)|\cdot\operatorname{Vol}(\Omega)$；若 $\det(A)>0$ 保持定向，$\det(A)<0$ 翻转定向。把这一事实用于单位立方体，就是 $|\det(A)|$ 等于由 $A$ 的列向量张成的平行多面体体积。它还有两个直接推论：

- 对正交矩阵 $Q$，$Q^TQ=I$，取行列式得 $\det(Q)^2=1$，故 $\det(Q)=\pm 1$；旋转的行列式为 $+1$，反射为 $-1$。但反过来不成立：剪切矩阵 $\begin{bmatrix}1&1\\0&1\end{bmatrix}$ 的行列式为 $1$，却并不正交，因为它在保持面积的同时改变了长度与角度。
- 对置换矩阵 $P$，$\det(P)=(-1)^{\text{交换次数}}$，因为每次交换两行让行列式变号。

在多元微积分中，换元积分公式

$$
\int_{\Omega} f(A\mathbf{x})\,|\det(A)|\,d\mathbf{x}=\int_{A\Omega} f(\mathbf{u})\,d\mathbf{u}
$$

以及更一般的雅可比行列式 $|\det J|$，正是“体积缩放因子”的直接应用。机器学习中的归一化流（normalizing flow）也用 $|\det J|$ 追踪概率密度的变化。

**数值警示**：不要把“$\det(A)$ 很小”直接当作“$A$ 接近奇异”的可靠判据。行列式依赖尺度：考虑

$$
A=\begin{bmatrix}10^{-4}&0\\0&10^4\end{bmatrix},\qquad \det(A)=1
$$

但它的条件数 $\kappa(A)=10^8$，在浮点计算中已经严重病态。反过来，把所有元素统一缩小 $100$ 倍，条件数不变，行列式却缩小 $100^n$ 倍。衡量接近奇异程度应看条件数 $\sigma_{\max}/\sigma_{\min}$（第 7 章）或相对残差，而不是绝对行列式大小。

## 手算例题与代码验证

第一段代码用 Leibniz 公式、余子式、伴随矩阵三种方式交叉验证 $3\times 3$ 算例，并检验 $A\operatorname{adj}(A)=\det(A)I$ 与 $\det(A^{-1})=1/\det(A)$。

```python
import numpy as np
from itertools import permutations

np.set_printoptions(precision=4, suppress=True)


def leibniz_det(M):
    """按排列定义计算行列式：sum_{sigma} sgn(sigma) prod_i a_{i, sigma(i)}"""
    n = M.shape[0]
    total = 0.0
    for perm in permutations(range(n)):
        inv = sum(1 for i in range(n) for j in range(i + 1, n) if perm[i] > perm[j])
        sign = -1.0 if inv % 2 else 1.0
        prod = 1.0
        for i in range(n):
            prod *= M[i, perm[i]]
        total += sign * prod
    return total


def cofactor_matrix(M):
    n = M.shape[0]
    C = np.zeros((n, n))
    for i in range(n):
        for j in range(n):
            minor = np.delete(np.delete(M, i, axis=0), j, axis=1)
            C[i, j] = (-1) ** (i + j) * np.linalg.det(minor)
    return C


A = np.array([[2.0, -1.0, 0.0],
              [1.0, 3.0, 2.0],
              [0.0, 1.0, 4.0]])

print("Leibniz det =", f"{leibniz_det(A):.6f}")
print("numpy det   =", f"{np.linalg.det(A):.6f}")
print("det(A^T)    =", f"{np.linalg.det(A.T):.6f}")
print("det(A^-1)   =", f"{np.linalg.det(np.linalg.inv(A)):.6f}",
      " 1/det(A) =", f"{1.0 / np.linalg.det(A):.6f}")

C = cofactor_matrix(A)
adj = C.T
print("cofactor matrix =\n", C)
print("adjugate =\n", adj)
Z = A @ adj
Z[np.abs(Z) < 1e-9] = 0.0
print("A @ adj =\n", Z)
print("A @ adj / det(A) =\n", Z / np.linalg.det(A))
print("max |A adj - det(A) I| =",
      f"{np.abs(A @ adj - np.linalg.det(A) * np.eye(3)).max():.2e}")
print("max |A @ inv(A) - I| =",
      f"{np.abs(A @ np.linalg.inv(A) - np.eye(3)).max():.2e}")
```

运行后得到：

```text
Leibniz det = 24.000000
numpy det   = 24.000000
det(A^T)    = 24.000000
det(A^-1)   = 0.041667  1/det(A) = 0.041667
cofactor matrix =
 [[10. -4.  1.]
 [ 4.  8. -2.]
 [-2. -4.  7.]]
adjugate =
 [[10.  4. -2.]
 [-4.  8. -4.]
 [ 1. -2.  7.]]
A @ adj =
 [[24.  0.  0.]
 [ 0. 24.  0.]
 [ 0.  0. 24.]]
A @ adj / det(A) =
 [[1. 0. 0.]
 [0. 1. 0.]
 [0. 0. 1.]]
max |A adj - det(A) I| = 1.07e-14
max |A @ inv(A) - I| = 1.11e-16
```

余子式矩阵与手算完全一致，转置后得到伴随矩阵，$A\operatorname{adj}(A)=24I$，除以 $24$ 得到逆矩阵。`1.07e-14` 与 `1.11e-16` 是浮点舍入的残差，量级在机器精度附近。

第二段代码用带部分主元的高斯消元计算行列式，并验证 Cramer 法则、分块行列式、乘积与数乘性质以及奇异矩阵。这里消元法把行列式降到 $O(n^3)$，每次行交换记录一个负号，最后取对角元乘积。

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)


def det_elim(M, tol=1e-12):
    """用带部分主元的高斯消元计算行列式。"""
    A = np.array(M, dtype=float, copy=True)
    n = A.shape[0]
    sign = 1.0
    for k in range(n):
        p = k + int(np.argmax(np.abs(A[k:, k])))
        if abs(A[p, k]) < tol:
            return 0.0
        if p != k:
            A[[k, p]] = A[[p, k]]
            sign = -sign
        for i in range(k + 1, n):
            factor = A[i, k] / A[k, k]
            A[i, k:] -= factor * A[k, k:]
    return sign * float(np.prod(np.diag(A)))


A = np.array([[2.0, -1.0, 0.0],
              [1.0, 3.0, 2.0],
              [0.0, 1.0, 4.0]])
b = np.array([1.0, 2.0, 3.0])

# Cramer 法则
d = det_elim(A)
x_cramer = np.zeros(3)
for i in range(3):
    Ai = A.copy()
    Ai[:, i] = b
    x_cramer[i] = det_elim(Ai) / d
print("det_elim(A) =", d)
print("Cramer x =", x_cramer)
print("solve  x =", np.linalg.solve(A, b))

# 分块对角矩阵：det 等于两块 det 的乘积
B = np.array([[1.0, 2.0, 0.0, 0.0],
              [3.0, 4.0, 0.0, 0.0],
              [0.0, 0.0, 2.0, 1.0],
              [0.0, 0.0, 5.0, 3.0]])
print("det(B) =", det_elim(B),
      " det(block1)*det(block2) =",
      det_elim(B[:2, :2]) * det_elim(B[2:, 2:]))

# 乘积的行列式与数乘
rng = np.random.default_rng(7)
M = rng.normal(size=(3, 3))
N = rng.normal(size=(3, 3))
print("det(MN) =", f"{det_elim(M @ N):.6f}",
      " det(M)*det(N) =", f"{det_elim(M) * det_elim(N):.6f}")
print("det(2M) =", f"{det_elim(2 * M):.6f}",
      " 2^3*det(M) =", f"{8 * det_elim(M):.6f}")

# 4x4 示例：det = 0 的奇异矩阵
S = np.array([[1.0, 2.0, 3.0, 4.0],
              [2.0, 4.0, 6.0, 8.0],
              [0.0, 1.0, 1.0, 0.0],
              [1.0, 0.0, 1.0, 2.0]])
print("det(S) =", f"{det_elim(S):.6f}", " rank =", np.linalg.matrix_rank(S))
```

输出为：

```text
det_elim(A) = 24.0
Cramer x = [0.5  0.   0.75]
solve  x = [0.5  0.   0.75]
det(B) = -2.0000000000000018  det(block1)*det(block2) = -2.0000000000000018
det(MN) = -0.007918  det(M)*det(N) = -0.007918
det(2M) = 1.382771  2^3*det(M) = 1.382771
det(S) = 0.000000  rank = 3
```

几点观察：Cramer 给出的解与 `np.linalg.solve` 一致；分块矩阵的行列式等于两块行列式之积 $-2$；随机矩阵满足 $\det(MN)=\det(M)\det(N)$ 与 $\det(2M)=2^3\det(M)$（在浮点误差内）；$4\times 4$ 的 $S$ 第二行是第一行的两倍，故秩为 $3$、行列式为零，与“奇异 $\iff$ 行列式为零”一致。

> [!NOTE]
> 对整数或分数矩阵，若需要精确行列式，应使用符号计算或分数运算；`np.linalg.det` 先做 LU 分解再乘对角元，结果带有浮点误差。判断“是否为零”时，应结合秩、条件数或奇异值，而不是比较 `det == 0`。此外，若行列式数值超出浮点范围，可能出现上溢或下溢，此时可先对行或列做归一化，或直接使用 `slogdet` 获取对数行列式。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 消元后行列式结果差一个符号 | 交换两行时忘记给行列式乘 $-1$ | 每次行交换记录 `sign = -sign`，最后乘回；用 `np.linalg.det` 交叉验证 |
| 某行乘了 $k$ 后行列式没有相应变化 | 混淆“行乘 $k$”与“行加倍数”：前者使行列式乘 $k$，后者不变 | 明确记录每一步行变换对行列式的影响；三角化后直接取对角元乘积 |
| 算 $3\times 3$ 代数余子式符号错乱 | 忘记 $(-1)^{i+j}$，或把 $C$ 直接当成伴随矩阵 | 写出符号棋盘 $\begin{smallmatrix}+&-&+\\-&+&-\\+&-&+\end{smallmatrix}$；伴随矩阵是代数余子式矩阵的**转置** |
| 用 Cramer 法则解 $n=100$ 的系统极慢且不准 | 需要 $n+1$ 个 $O(n^3)$ 行列式，总量 $O(n^4)$，且分母可能很小 | 改用 LU 分解或 `np.linalg.solve`；Cramer 只用于理论推导与 $2\times 2$、$3\times 3$ 手算 |
| 把 $\det(A)$ 很小直接判为奇异 | 行列式受矩阵尺度影响，不能反映条件数 | 使用条件数 $\kappa(A)$、奇异值谱或相对残差；必要时先缩放 |
| 认为 $\det(A)=1$ 的矩阵一定是正交矩阵 | 只保证体积与定向不变，不保证长度和角度不变 | 正交要求 $Q^TQ=I$；剪切矩阵是反例 |
| 对非方阵计算行列式 | 行列式只对方阵定义 | 非方阵应讨论秩、奇异值、$A^TA$ 的行列式或伪行列式 |
| 用 $\det(A+B)=\det(A)+\det(B)$ 做化简 | 行列式对矩阵加法不线性 | 只能对单列（或单行）拆分；一般用 $A+B$ 重新计算或使用矩阵行列式引理 |

## 本章小结

- 行列式的几何本质是**有向体积缩放因子**：$|\det(A)|$ 是面积/体积倍数，符号表示定向是否翻转，$\det(A)=0$ 表示降维。
- 三条公理（多重线性、交错性、归一化）唯一确定行列式；交换两列变号、列乘 $c$ 行列式乘 $c$、重复列为零、$\det(AB)=\det(A)\det(B)$、$\det(A^T)=\det(A)$、三角阵取对角元乘积。
- Leibniz 公式用排列符号给出 $n!$ 项展开，是理论推导与 $3\times 3$ 公式的来源，但计算复杂度不适合大矩阵。
- Laplace 展开把 $n$ 阶行列式降为 $n$ 个 $(n-1)$ 阶余子式；选零多的行/列、利用分块三角结构可以大幅减少计算。
- 伴随矩阵满足 $A\operatorname{adj}(A)=\det(A)I$，从而 $A^{-1}=\operatorname{adj}(A)/\det(A)$；Cramer 法则 $x_i=\det(A_i)/\det(A)$ 是它的直接推论，但复杂度为 $O(n^4)$，工程上应使用 LU 分解。
- $\det(A)\ne 0\iff A$ 可逆；$\det(A)=\prod_i\lambda_i$；行列式衡量体积与定向，但不适合单独衡量数值病态程度。

下一章我们将进入特征值与特征向量的世界：寻找变换下方向不变的向量，把矩阵对角化，证明实对称矩阵的谱定理，并用它串联二次型、正定矩阵与马尔可夫链。

## 动手练习与思考题

**练习 1**：用 Laplace 展开计算

$$
M=\begin{bmatrix}1&2&0&1\\0&1&3&0\\2&0&1&0\\0&1&0&2\end{bmatrix}
$$

的行列式，写出所选的展开行/列与各项。

<details>
<summary>参考答案与解题思路</summary>

观察第二行 $(0,1,3,0)$ 只有两个非零元，按第二行展开最省事：

$$
\det(M)=a_{21}C_{21}+a_{22}C_{22}+a_{23}C_{23}+a_{24}C_{24}=0+1\cdot C_{22}+3\cdot C_{23}+0
$$

其中

$$
C_{22}=(-1)^{2+2}\det\begin{bmatrix}1&0&1\\2&1&0\\0&0&2\end{bmatrix}=1\cdot(1\cdot 2-0)=2
$$

$$
C_{23}=(-1)^{2+3}\det\begin{bmatrix}1&2&1\\2&0&0\\0&1&2\end{bmatrix}
=-\left(-2\det\begin{bmatrix}2&1\\1&2\end{bmatrix}\right)
=2(4-1)=6
$$

第二个等号处对 $3\times 3$ 矩阵按第二行展开：只有第二行第二列的 $2$ 非零，其代数余子式为 $(-1)^{2+2}\cdot 2\cdot\det\begin{bmatrix}2&1\\1&2\end{bmatrix}=-2\cdot 3=-6$，前面还有整体负号，故 $C_{23}=6$。于是

$$
\det(M)=1\cdot 2+3\cdot 6=20
$$

用 NumPy 验证 `np.linalg.det(M)` 约为 $20$。这个例子说明：展开前先找零多的行或列，能显著减少余子式计算量。

</details>

**练习 2**：设 $A=\begin{bmatrix}1&2\\3&4\end{bmatrix}$，$B=\begin{bmatrix}0&1\\1&1\end{bmatrix}$。计算 $AB$、$\det(A)$、$\det(B)$、$\det(AB)$，验证 $\det(AB)=\det(A)\det(B)$；再计算 $\det(A+B)$，说明为什么 $\det(A+B)\ne\det(A)+\det(B)$。

<details>
<summary>参考答案与解题思路</summary>

先算乘积：

$$
AB=\begin{bmatrix}1&2\\3&4\end{bmatrix}\begin{bmatrix}0&1\\1&1\end{bmatrix}
=\begin{bmatrix}2&3\\4&7\end{bmatrix}
$$

于是

$$
\det(A)=1\cdot 4-2\cdot 3=-2,\qquad \det(B)=0\cdot 1-1\cdot 1=-1
$$

$$
\det(AB)=2\cdot 7-3\cdot 4=14-12=2
$$

而 $\det(A)\det(B)=(-2)(-1)=2$，验证成立。

再看 $A+B=\begin{bmatrix}1&3\\4&5\end{bmatrix}$，$\det(A+B)=1\cdot 5-3\cdot 4=5-12=-7$，但 $\det(A)+\det(B)=-2-1=-3$，两者不同。原因是行列式对“固定其余列、只让一列变化”才是线性的；同时改变两列会交叉产生额外项，不能拆成两个行列式之和。

</details>

**练习 3**：设

$$
A=\begin{bmatrix}1&2&3\\0&1&4\\5&6&0\end{bmatrix}
$$

求 $A$ 的代数余子式矩阵 $C$、伴随矩阵 $\operatorname{adj}(A)$ 与逆矩阵 $A^{-1}$，并验证 $A\operatorname{adj}(A)=\det(A)I$。

<details>
<summary>参考答案与解题思路</summary>

先算行列式：按第一行展开，

$$
\det(A)=1\det\begin{bmatrix}1&4\\6&0\end{bmatrix}-2\det\begin{bmatrix}0&4\\5&0\end{bmatrix}+3\det\begin{bmatrix}0&1\\5&6\end{bmatrix}
=(-24)-2(-20)+3(-5)=-24+40-15=1
$$

逐个计算代数余子式：

$$
C_{11}=-24,\ C_{12}=20,\ C_{13}=-5
$$

$$
C_{21}=18,\ C_{22}=-15,\ C_{23}=4
$$

$$
C_{31}=5,\ C_{32}=-4,\ C_{33}=1
$$

例如 $C_{21}=(-1)^{2+1}\det\begin{bmatrix}2&3\\6&0\end{bmatrix}=-(0-18)=18$，$C_{32}=(-1)^{3+2}\det\begin{bmatrix}1&3\\0&4\end{bmatrix}=-(4-0)=-4$。因此

$$
C=\begin{bmatrix}-24&20&-5\\18&-15&4\\5&-4&1\end{bmatrix},\qquad
\operatorname{adj}(A)=C^T=\begin{bmatrix}-24&18&5\\20&-15&-4\\-5&4&1\end{bmatrix}
$$

由于 $\det(A)=1$，有 $A^{-1}=\operatorname{adj}(A)$。验证第一行乘第一列：$1(-24)+2(20)+3(-5)=1$，第一行乘第二列：$18-30+12=0$，第一行乘第三列：$5-8+3=0$；其他元素同理，最终得到 $A\operatorname{adj}(A)=I$，与 $\det(A)I=I$ 一致。

</details>

**练习 4（思考题）**：设

$$
A=\begin{bmatrix}2&1&1\\1&2&1\\1&1&2\end{bmatrix}
$$

计算 $\det(A-\lambda I)$，求使 $\det(A-\lambda I)=0$ 的 $\lambda$，并验证 $\det(A)$ 等于这些 $\lambda$ 的乘积。再说明 $\det(A)$ 与“$A$ 是否可逆”的关系。

<details>
<summary>参考答案与解题思路</summary>

写出

$$
A-\lambda I=\begin{bmatrix}2-\lambda&1&1\\1&2-\lambda&1\\1&1&2-\lambda\end{bmatrix}
$$

按第一行展开，注意三个代数余子式的符号依次为 $+,-,+$：

$$
\det(A-\lambda I)=(2-\lambda)\big[(2-\lambda)^2-1\big]-(1-\lambda)+(\lambda-1)
$$

后两项合并为 $2(\lambda-1)$，故

$$
\det(A-\lambda I)=(2-\lambda)\big[(2-\lambda)^2-1\big]+2(\lambda-1)
$$

令 $t=2-\lambda$，则 $\lambda-1=1-t$，上式化为

$$
t(t^2-1)+2(1-t)=t(t-1)(t+1)-2(t-1)=(t-1)\big[t(t+1)-2\big]
$$

而 $t(t+1)-2=t^2+t-2=(t-1)(t+2)$，所以

$$
\det(A-\lambda I)=(t-1)^2(t+2)=(1-\lambda)^2(4-\lambda)
$$

展开为 $-\lambda^3+6\lambda^2-9\lambda+4$。于是 $\det(A-\lambda I)=0$ 给出 $\lambda=4$ 或 $\lambda=1$（二重）。

也可以用特征值速算：$A=I+J$，其中 $J$ 是全 $1$ 矩阵。$J$ 的秩为 $1$，特征值为 $3,0,0$（对全 $1$ 向量 $(1,1,1)^T$ 有 $J\mathbf{v}=3\mathbf{v}$；与它正交的平面被映为零），所以 $A$ 的特征值为 $4,1,1$，特征多项式正是 $(4-\lambda)(1-\lambda)^2$。

验证：$\det(A)=(4)(1)(1)=4$，直接计算也有 $\det(A)=2(4-1)-1(2-1)+1(1-2)=6-1-1=4$，一致。因为 $\det(A)=4\ne 0$，$A$ 可逆；一般地，$\det(A)=\prod_i\lambda_i$，只要有一个特征值为零，行列式为零，矩阵就不可逆。本题也展示了“行列式等于特征值乘积”如何帮助反推行列式与可逆性。

</details>
