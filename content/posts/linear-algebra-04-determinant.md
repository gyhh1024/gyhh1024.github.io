---
category: 数学基础
date: 2026-12-23
draft: false
series: linear-algebra
series_order: 4
series_title: 线性代数
tags: [线性代数, 数学基础, 机器学习]
title: 线性代数 04 · 行列式：有向体积与代数余子式
summary: 用程序员视角重学行列式：从有向面积、定向与体积缩放讲起，用 NumPy 验证性质、余子式、伴随矩阵与 Cramer 法则，讲清可逆性、特征值与病态判断，附面试题、排错与变换体检实战。
---

## 本章目标与前置知识

前几章里，秩回答“变换是否把某些方向压扁了”，LU 回答“怎么解方程”，但还有一个更精细的量：**变换把体积放大或缩小了多少倍，以及是否翻转了定向。** 这就是行列式。它在二维是有向面积，在三维是有向体积，在高维是 n 维有向体积；它同时编码“能否可逆”“特征值如何相乘”“图形变换有没有镜像”这几件事。

这一版先讲它用在哪、代码里长什么样，再给公理、Leibniz 公式、余子式展开和伴随矩阵。所有证明、多步手算都折进折叠块；原章的算例、两张图和两段验证代码保留。第一遍可以只看几何、性质和代码，面试前再回来看展开与 Cramer 的推导。

前置知识：第 2 章的矩阵乘法、三角矩阵、初等行变换；第 3 章的秩与可逆性；高中平面几何与排列组合。读完本章你应当能够：

1. **能解释**行列式的几何含义：绝对值是面积/体积缩放倍数，符号表示定向是否翻转，`det = 0` 表示降维/不可逆。
2. **能使用**行列式的关键性质：交换两行变号、某行乘 c 行列式乘 c、两行相同为零、`det(AB) = det(A)det(B)`、`det(A^T) = det(A)`、三角阵取对角元乘积。
3. **能计算** 2×2、3×3 和 4×4 行列式：用余子式与 Laplace 展开、选零多的行/列、利用分块三角结构；能写出伴随矩阵并验证 `A adj(A) = det(A) I`。
4. **能判断**可逆性与病态：`det = 0` 与秩亏的关系；为什么 `det` 很小不等于奇异；如何用秩、条件数、奇异值补充判断。
5. **能实现并排查**数值代码：用带主元消元算行列式、检查行交换符号、用 `slogdet` 防溢出、在图形变换里检查 `det` 符号与镜像。
6. **面试能答**“行列式的几何意义”“det(AB) 怎么证”“Cramer 为什么不能用于大系统”“det 和特征值、可逆性的关系”“det 小为什么不等于奇异”。

---

## 程序员视角：这章用在哪

图形和游戏里，行列式就是“变换有没有翻转空间”的报警器。2D 旋转的行列式是 1，反射是 −1，剪切是 1，缩放 `diag(sx, sy)` 是 `sx*sy`。模型矩阵的线性部分如果 `det < 0`，说明发生了镜像：三角形绕序会反转，法线方向会整体反向，背面剔除和光照会跟着出错。这就是为什么导入模型、做负缩放、切换左右手坐标系时，“画面发黑”“正面透明”“法线朝里”经常一起出现。做 2D 碰撞、贴图展开、UV 映射、有向面积和点在多边形内判断，也会直接算 2×2 或 3×3 行列式。计算几何里的叉积、重心坐标、凸包方向，本质上都在用行列式的符号。

不做算法工程师，这一章也照样用得上。数据、CV 和 AI 应用里，行列式以另外几种面貌出现：概率密度做变量替换时，雅可比行列式 `|det J|` 是体积缩放因子；归一化流（normalizing flow）用 `log |det J|` 累积概率密度变化，必须在对数空间算，避免连乘下溢。机器人、SLAM、手眼标定的位姿变换，用旋转矩阵行列式 +1 判断是否真的旋转（而不是含镜像的“伪旋转”）。PCA 里协方差矩阵的行列式表示“体积”，特征值乘积等于行列式；条件数和奇异值决定数值上能不能稳定求逆。线性回归里的最小二乘、协方差计算，也常有人用“行列式小”判断矩阵是否奇异——这在数值上是危险的，本章会专门讲清楚。

后端和数据工程里，行列式不是日常 API，但“判断可逆/病态/共线/镜像”的判断会藏在很多地方：特征矩阵是否满秩、2D 仿射变换是否退化、推荐/协方差矩阵是否正定、图布局变换是否翻转。面试问行列式，多半不是让你手算 5×5，而是考：几何意义是什么？为什么 `det(AB)=det(A)det(B)`？为什么 Cramer 只适合小系统？`det` 小和病态有什么区别？条件数为什么比行列式可靠？

哪些可以第一遍跳过？Leibniz 公式的完整证明、行列式公理推出全部性质的逐条证明、伴随矩阵恒等式的严格证明、Cramer 法则的推导、Schur 分解与 `det = ∏λ` 的一般证明，都可以折起来；但 2×2/3×3 手算、余子式符号、`det(AB)`/`det(A^T)`、`det` 与可逆性、条件数警告必须练熟。

- **真实场景**：图形变换的镜像/退化检测、2D 有向面积与碰撞、UV/贴图翻转、雅可比与概率密度变换、归一化流、PCA 协方差、最小二乘与标定、特征矩阵共线性判断。
- **常见技术栈**：NumPy（`det`、`slogdet`、`cond`、`svd`）、SciPy（`linalg.det`、`linalg.slogdet`、`linalg.lu`）、SymPy（精确行列式）、PyTorch（`torch.linalg.det`、`slogdet`）、GLM/three.js/Unity（`Matrix4x4.determinant`）、Mathematica（符号计算）。
- **面试关联**：有向面积与 `det = 0`、`det(AB)`、`det(A^T)`、`det(cA)`、行列式与可逆/特征值、余子式与伴随矩阵、Cramer 法则复杂度、`det` 与条件数的区别。
- **可以晚点看**：Leibniz 公式证明、公理推导全部性质、伴随矩阵恒等式证明、Cramer 推导、Schur 分解；先抓住“几何 + 性质 + 手算 + 数值警告”。
- **最快的自检**：2×2 变换后单位正方形面积应等于 `|det|`；`det(A @ B)` 应等于 `det(A) * det(B)`；`det(A)` 为负时检查绕序/法线；怀疑奇异时看秩与条件数，不要只看 `det`。

---

## 面积、体积与定向

先看二维。单位正方形被矩阵 A 映成由两列张成的平行四边形；它的**有向面积**恰好是 `ad - bc`，也就是

$$
\det\begin{bmatrix}a&b\\c&d\end{bmatrix}=ad-bc
$$

正值表示从第一列到第二列是逆时针，负值表示顺时针，零表示两列共线、平面被压成一条直线。**绝对值是面积，符号是定向**，这是本章所有性质的几何源头。3×3 时，三个列向量的行列式等于标量三重积：

$$
\det(A)=\mathbf{u}\cdot(\mathbf{v}\times\mathbf{w})
$$

绝对值是由三个列向量张成的平行六面体体积，符号表示右手系还是左手系；三向量共面时体积为零。例如 `u=(2,0,0)`、`v=(1,3,0)`、`w=(4,5,6)`，行列式为 `2·3·6=36`，体积 36、定向为正。

三个 2×2 例子最好背下来：`A1=[[2,1],[1,2]]` 把单位正方形拉成面积 3 的平行四边形且保持定向；`A2=[[1,2],[2,1]]` 面积仍是 3，但两列交换、定向翻转；`A3=[[1,2],[2,4]]` 两列成比例，整个平面压到直线 `y=2x` 上，面积为零、矩阵不可逆。代码里直接验证：

```python
import numpy as np

for name, A in [
    ("A1 保定向", np.array([[2.0, 1.0], [1.0, 2.0]])),
    ("A2 翻定向", np.array([[1.0, 2.0], [2.0, 1.0]])),
    ("A3 降维", np.array([[1.0, 2.0], [2.0, 4.0]])),
]:
    print(f"{name}: det={np.linalg.det(A):+.1f}  rank={np.linalg.matrix_rank(A)}")
# 预期: A1 +3.0/2, A2 -3.0/2, A3 +0.0/1
```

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
> 行列式只对方阵有定义。非方阵的“体积缩放”要借助第 7 章的奇异值：对 m×n 矩阵，`A^T A` 或 `A A^T` 的行列式才有意义，它们度量列空间/行空间中的体积因子。代码里对非方阵调 `np.linalg.det` 会抛 `LinAlgError`，这其实是保护。

<details>
<summary>数学推导（可选看）：鞋带公式、三重积与形变算例</summary>

**鞋带公式。** 设 $\mathbf{u}=(a,c)^T$、$\mathbf{v}=(b,d)^T$，以原点、$\mathbf{u}$、$\mathbf{u}+\mathbf{v}$、$\mathbf{v}$ 为顶点的平行四边形有向面积，可用鞋带公式（相邻顶点叉积之和的一半）计算：

$$
\frac12\Big[0+\big(a(c+d)-(a+b)c\big)+\big((a+b)d-b(c+d)\big)+0\Big]
=a d-b c
$$

两个括号都化简为 $ad-bc$，故有向面积恰好是 $\det\begin{bmatrix}a&b\\c&d\end{bmatrix}=ad-bc$。当 $ad-bc>0$ 时从 $\mathbf{u}$ 到 $\mathbf{v}$ 逆时针；小于零顺时针；等于零时两列共线，面积为零。

**三重积。** 设 $A=[\mathbf{u}\ \mathbf{v}\ \mathbf{w}]$ 为 $3\times3$ 矩阵，则

$$
\det(A)=\mathbf{u}\cdot(\mathbf{v}\times\mathbf{w})
$$

这是标量三重积：$\mathbf{v}\times\mathbf{w}$ 垂直于 $\mathbf{v},\mathbf{w}$ 张成的平面，长度等于该平行四边形面积；再与 $\mathbf{u}$ 点积，绝对值就是底面积乘高，即平行六面体体积；符号由三向量的手性决定。取

$$
\mathbf{u}=\begin{bmatrix}2\\0\\0\end{bmatrix},\quad
\mathbf{v}=\begin{bmatrix}1\\3\\0\end{bmatrix},\quad
\mathbf{w}=\begin{bmatrix}4\\5\\6\end{bmatrix}
$$

则 $\det[\mathbf{u}\ \mathbf{v}\ \mathbf{w}]=2\cdot3\cdot6=36$（因为 $\mathbf{u}$ 只取第一分量，按第一行/列展开即得），体积为 $36$，三向量按右手顺序排列，定向为正。

**形变算例。** 对

$$
A_1=\begin{bmatrix}2&1\\1&2\end{bmatrix},\quad
A_2=\begin{bmatrix}1&2\\2&1\end{bmatrix},\quad
A_3=\begin{bmatrix}1&2\\2&4\end{bmatrix}
$$

分别有 $\det(A_1)=3$、$\det(A_2)=-3$、$\det(A_3)=0$。$A_1$ 的两列是 $(2,1)$ 与 $(1,2)$，从第一列到第二列逆时针，面积为 $3$；$A_2$ 是 $A_1$ 交换两列，面积不变、定向翻转；$A_3$ 第二列是第一列的两倍，两列共线，面积为零，平面被压到直线 $y=2x$ 上，秩为 $1$，不可逆。

**2×2 变换对面积的一般作用。** 对任意可测区域 $\Omega$，线性映射 $A$ 把面积变成 $|\det A|\cdot\operatorname{Area}(\Omega)$，定向由 $\operatorname{sgn}(\det A)$ 决定。这是第 6 节“体积缩放”的二维特例，证明可由把区域切成小矩形并用线性性逼近得到。

</details>

---

## 行列式的公理化定义与性质

与其从 Leibniz 公式硬背展开，不如先问：满足什么条件的函数才配称为“有向体积”？设 D 把 n 个列向量映成实数，满足三条公理：

1. **对每一列线性（多重线性）**：固定其余列，D 对某一列是线性的；
2. **交错性**：若有两列相等，D 为零；
3. **归一化**：单位矩阵的 D 值为 1（单位立方体体积为 1）。

满足这三条的函数存在且唯一，它就是行列式。由公理可以直接推出工程里常用的性质（证明折在下面）：

- 交换两列，行列式变号；因此交换两行也变号，`det(P) = ±1`。
- 某一列乘 c，行列式乘 c；所有列都乘 c 得 `det(cA) = c^n det(A)`（注意是 n 次，不是 c 倍）。
- 两列成比例或某列全零时行列式为 0；更一般地，列向量线性相关则行列式为 0。
- 把一列的 k 倍加到另一列，行列式不变；行同理。
- 上三角、下三角、对角矩阵的行列式等于对角元之积；`det(I) = 1`。
- `det(AB) = det(A) det(B)`；由此 `det(A^{-1}) = 1/det(A)`。
- `det(A^T) = det(A)`；因此关于列的性质全部可以照搬到行。
- `det(A) ≠ 0` 当且仅当 A 可逆；等价于满秩、零空间平凡。

**一个高频误区**：行列式对矩阵加法并不线性，一般 `det(A+B) ≠ det(A)+det(B)`。取 `A=B=I2`，左边 `det(2I)=4`，右边 `1+1=2`。只有“固定其余列、只让一列变化”才是线性的；不要把它误用成矩阵加法。例如对 3×3 做行变换时，`R2 += 3*R1` 不改变行列式，但“把两行同时乘 2”会把行列式乘 4（每一行各乘 2，共乘 `2²=4`）。

<details>
<summary>数学推导（可选看）：从三条公理推出交换、数乘、乘积与可逆性</summary>

**交换两列变号。** 由多重线性，$D(\dots,\mathbf{u}+\mathbf{v},\dots,\mathbf{u}+\mathbf{v},\dots)$ 按两列分别展开为四项；两列都取 $\mathbf{u}$ 与两列都取 $\mathbf{v}$ 的项由交错性为零，剩下

$$
D(\dots,\mathbf{u},\dots,\mathbf{v},\dots)+D(\dots,\mathbf{v},\dots,\mathbf{u},\dots)=0
$$

故交换两列变号。

**数乘与成比例。** 某一列乘 $c$，由线性性提出 $c$；两列相等时由交错性为零，于是两列成比例（或某列为零）时行列式为零。更一般地，若列向量线性相关，则一列是其余列的线性组合，由多重线性拆成若干个“两列相同”的行列式之和，全部为零。

**把一列的 k 倍加到另一列不变。** 拆分后，“重复列”那一项为零，剩下原行列式。

**上三角矩阵。** 利用“把一列的倍数加到另一列”不改变行列式，可以把上三角矩阵除对角元外的元素逐列消成零，得到对角矩阵；对角矩阵按列线性提出对角元，剩下 $D(\mathbf{e}_1,\dots,\mathbf{e}_n)=1$，所以行列式等于对角元之积。下三角同理，或转置后使用。

**乘积公式。** 若 $B$ 奇异，则 $AB$ 奇异（秩 $AB\le$ 秩 $B<n$），两边均为零。若 $B$ 可逆，固定 $B$ 后考察 $F(A)=\det(AB)$。$AB$ 的每一列是 $A$ 的列以 $B$ 的对应列为系数的线性组合，因此 $F$ 对 $A$ 的列多重线性、交错，且 $F(I)=\det(B)$。由行列式的唯一性（Leibniz 公式可证），$F(A)=\det(B)\det(A)$，即 $\det(AB)=\det(A)\det(B)$。取 $A=B^{-1}$ 即得 $\det(B^{-1})=1/\det(B)$。

**转置不变。** 由 Leibniz 公式（下一节），$\det(A^T)$ 的求和项为 $\operatorname{sgn}(\sigma)\prod_i a_{\sigma(i),i}$；令 $j=\sigma(i)$、$i=\sigma^{-1}(j)$，乘积变成 $\prod_j a_{j,\sigma^{-1}(j)}$，而 $\operatorname{sgn}(\sigma^{-1})=\operatorname{sgn}(\sigma)$，对 $\sigma$ 求和与对 $\sigma^{-1}$ 求和相同，故 $\det(A^T)=\det(A)$。

**可逆性。** 用行变换把 $A$ 化为 RREF：交换行只改变符号，行乘非零数只改变非零因子，行加法不改变行列式，因此 $\det(A)$ 等于 $\det(\mathrm{RREF})$ 乘一个非零常数。若 $A$ 满秩，RREF 为 $I$，$\det(A)\ne0$；若秩小于 $n$，RREF 有全零行，$\det(A)=0$。

**注意：行列式只做乘法型运算，不做加法。** 多重线性指“固定其余列，对一列线性”，不是 $D(A+B)=D(A)+D(B)$。同时改变两列会交叉产生额外项，这就是练习里 $\det(A+B)\ne\det(A)+\det(B)$ 的来源。

</details>

---

## 排列与 Leibniz 公式

把行列式写成元素乘积之和，需要一点排列语言。n 个元素的一个**排列**是双射，共有 n! 个；排列的**逆序数**是满足 i<j 但第 i 项大于第 j 项的数对个数，其奇偶性决定符号 `sgn(σ) = (-1)^{inv(σ)}`。于是有 **Leibniz 公式**：

$$
\det(A)=\sum_{\sigma\in S_n}\operatorname{sgn}(\sigma)\prod_{i=1}^{n}a_{i,\sigma(i)}
$$

也就是“每行取一个元素、每列恰好取一次，按排列奇偶性定正负，再求和”。2×2 时只有两项，得到 `ad-bc`；3×3 时有 6 项，偶排列取正、奇排列取负（即常见的对角线法则）：

$$
\det A=a_{11}a_{22}a_{33}+a_{12}a_{23}a_{31}+a_{13}a_{21}a_{32}
-a_{11}a_{23}a_{32}-a_{12}a_{21}a_{33}-a_{13}a_{22}a_{31}
$$

**算例**：用 Leibniz 公式算 `A = [[2,-1,0],[1,3,2],[0,1,4]]`，六个排列对应的项如下：

| 排列 | 奇偶性 | 乘积 | 贡献 |
| :--- | :--- | :--- | :--- |
| (1,2,3) | 偶 | 2×3×4 | +24 |
| (2,3,1) | 偶 | (−1)×2×0 | 0 |
| (3,1,2) | 偶 | 0×1×1 | 0 |
| (1,3,2) | 奇 | 2×2×1 | −4 |
| (2,1,3) | 奇 | (−1)×1×4 | +4 |
| (3,2,1) | 奇 | 0×3×0 | 0 |

总和 `24-4+4=24`。注意奇排列 `(1,3,2)` 的乘积是 4，乘负号后贡献 −4；而 `(2,1,3)` 的乘积是 −4，再乘负号贡献 +4，符号不要丢。

Leibniz 公式的价值在理论，不在计算：n=10 时已有 `10! = 3,628,800` 项，n=20 时超过 `2.4×10^18` 项，直接展开不可行。大矩阵行列式必须用消元法（`O(n³)`）；Laplace 展开和 LU 分解是两条更实用的路线。

<details>
<summary>数学推导（可选看）：逆序数、符号、det(Aᵀ) 与 n! 复杂度</summary>

**排列与符号。** $n$ 个元素的一个排列是双射 $\sigma:\{1,\dots,n\}\to\{1,\dots,n\}$，共 $n!$ 个。逆序数是满足 $i<j$ 但 $\sigma(i)>\sigma(j)$ 的数对个数，记作 $\operatorname{inv}(\sigma)$；符号为

$$
\operatorname{sgn}(\sigma)=(-1)^{\operatorname{inv}(\sigma)}
$$

偶排列符号 $+1$，奇排列 $−1$。交换排列中任意两个元素会改变逆序数的奇偶性（只改变这两个位置贡献的奇偶性，其余两两相对顺序不变），因此符号翻转。

**Leibniz 公式。** 对每个排列 $\sigma$，从第 $i$ 行取第 $\sigma(i)$ 列的元素，乘积为 $\prod_i a_{i,\sigma(i)}$。$n$ 行各取一个、每列恰好一次的所有取法正好对应 $n!$ 个排列。加上符号后求和即得

$$
\det(A)=\sum_{\sigma\in S_n}\operatorname{sgn}(\sigma)\prod_{i=1}^{n}a_{i,\sigma(i)}
$$

**2×2 与 3×3。** $n=2$ 时 $S_2=\{12,21\}$，前者偶、后者奇，故 $\det\begin{bmatrix}a&b\\c&d\end{bmatrix}=ad-bc$。$n=3$ 时偶排列为 $(123),(231),(312)$，奇排列为 $(132),(213),(321)$，展开即得

$$
\det A=a_{11}a_{22}a_{33}+a_{12}a_{23}a_{31}+a_{13}a_{21}a_{32}
-a_{11}a_{23}a_{32}-a_{12}a_{21}a_{33}-a_{13}a_{22}a_{31}
$$

**$\det(A^T)=\det(A)$。** 在 $A^T$ 的 Leibniz 求和中，项为 $\operatorname{sgn}(\sigma)\prod_i a_{\sigma(i),i}$；令 $j=\sigma(i)$、$i=\sigma^{-1}(j)$，乘积变成 $\prod_j a_{j,\sigma^{-1}(j)}$，而 $\operatorname{sgn}(\sigma^{-1})=\operatorname{sgn}(\sigma)$，对 $\sigma$ 求和与对 $\sigma^{-1}$ 求和相同，故行列式不变。

**复杂度。** $n=10$ 时 $10!=3\,628\,800$，$n=20$ 时 $20!\approx2.43\times10^{18}$；即使每秒 $10^9$ 项也需数十年。因此精确计算大矩阵行列式不能直接套定义，必须用消元法（$O(n^3)$）或分块/稀疏结构。注意，Leibniz 公式仍是理论证明的起点，例如用它（或公理）证明 $\det(AB)=\det(A)\det(B)$、$\det(A^T)=\det(A)$。

</details>

---

## 余子式与 Laplace 展开

对 n×n 矩阵 A，删去第 i 行与第 j 列后剩下的 (n−1)×(n−1) 矩阵的行列式称为**余子式** `M_ij`；加上符号因子 `(-1)^{i+j}` 得到**代数余子式**：

$$
C_{ij}=(-1)^{i+j}M_{ij}
$$

**Laplace 展开定理**：固定任意一行 i，有

$$
\det(A)=\sum_{j=1}^{n}a_{ij}C_{ij}
=\sum_{j=1}^{n}(-1)^{i+j}a_{ij}M_{ij}
$$

按任意一列展开也成立。手算时先找零最多的行或列。对上面的 A 按第一行展开：

$$
\det(A)=2\det\begin{bmatrix}3&2\\1&4\end{bmatrix}
-(-1)\det\begin{bmatrix}1&2\\0&4\end{bmatrix}
+0=2(12-2)+(4-0)=24
$$

其中 `C11=10`、`C12=-4`、`C13=1`。若按第三行展开，因为 `a31=0`，只需算两项：`1·C32 + 4·C33`，其中 `C32 = -M32 = -4`、`C33 = M33 = 7`，结果 `1(-4)+4·7=24`，与第一行一致。

**选行技巧**：对

```
D = [[1,2,3,4],
     [0,2,1,0],
     [0,3,0,1],
     [0,1,2,0]]
```

第一列只有第一个元素非零，按第一列展开后得到 `1 × det([[2,1,0],[3,0,1],[1,2,0]])`；再按第三列展开，注意到第三列中间元素为 1、其余为 0，算得 `3×3` 行列式为 −3，所以 `det(D) = -3`。完整步骤在折叠块。若一上来按定义展开，会多出很多无用计算。

**分块三角矩阵**也常出现：若 `M = [[A, B],[0, D]]`，其中 A 为 p×p、D 为 q×q 方阵，则 `det(M) = det(A) det(D)`；分块对角矩阵同理。例如

$$
\det\begin{bmatrix}1&2&0&0\\3&4&0&0\\0&0&2&1\\0&0&5&3\end{bmatrix}
=\det\begin{bmatrix}1&2\\3&4\end{bmatrix}\det\begin{bmatrix}2&1\\5&3\end{bmatrix}
=(-2)(1)=-2
$$

这个技巧在协方差矩阵、分块相关矩阵和递归最小二乘里反复出现。注意：分块三角要求一侧块为零；一般分块矩阵没有 `det = det(A)det(D) - det(B)det(C)` 这种简单公式（除非块可交换，或使用更复杂的 Schur 补公式）。

<details>
<summary>数学推导（可选看）：Laplace 展开证明、4×4 算例与分块三角公式</summary>

**Laplace 展开的证明。** 把 Leibniz 公式中满足 $\sigma(i)=j$ 的项归为一组。固定 $i$ 与 $j=\sigma(i)$ 后，去掉第 $i$ 行与第 $j$ 列，剩余部分对应一个 $(n-1)$ 阶排列 $\sigma'$。从 $\sigma$ 中删去 $(i,\sigma(i))$ 后，$\operatorname{inv}(\sigma)$ 与 $\operatorname{inv}(\sigma')$ 的差为 $i+j-2$（第 $i$ 行之前/之后与第 $j$ 列相关的逆序在删除后净减少 $i-1$ 个、列方向净减少 $j-1$ 个），故

$$
\operatorname{sgn}(\sigma)=(-1)^{i+j}\operatorname{sgn}(\sigma')
$$

于是固定 $i$ 对所有 $j$ 求和，得到 $\sum_j a_{ij}C_{ij}$，即按第 $i$ 行展开。按列展开同理（或对 $A^T$ 用行展开，利用 $\det(A^T)=\det(A)$）。

**4×4 算例的完整步骤。** 对

$$
D=\begin{bmatrix}1&2&3&4\\0&2&1&0\\0&3&0&1\\0&1&2&0\end{bmatrix}
$$

按第一列展开：只有 $a_{11}=1$ 非零，符号 $(-1)^{1+1}=+1$，得

$$
\det(D)=\det\begin{bmatrix}2&1&0\\3&0&1\\1&2&0\end{bmatrix}
$$

再按第三列展开：该列只有第二行元素 $1$ 非零，符号 $(-1)^{2+3}=-1$，得

$$
\det(D)=1\cdot(-1)^{2+3}\cdot 1\cdot\det\begin{bmatrix}2&1\\1&2\end{bmatrix}
=-(4-1)=-3
$$

与“先找零多的行/列”得到的结论一致。

**分块三角。** 对 $M=\begin{bmatrix}A&B\\0&D\end{bmatrix}$，其中 $A$ 为 $p\times p$、$D$ 为 $q\times q$ 方阵，则 $\det(M)=\det(A)\det(D)$。证明之一：对 $A$ 的阶数归纳——按最后一列或最后一行展开，或把 $M$ 用初等行变换（左乘分块三角矩阵）化为分块对角阵，而这类行变换不改变行列式；分块对角阵按前 $p$ 列展开可拆成两个块行列式之积。对分块对角 $\operatorname{diag}(A,D)$ 结论相同。

**分块矩阵的陷阱。** 对一般 $2\times2$ 分块矩阵，$\det\begin{bmatrix}A&B\\C&D\end{bmatrix}$ 不等于 $\det(A)\det(D)-\det(B)\det(C)$（除非块彼此可交换）。若 $A$ 或 $D$ 可逆，可用 Schur 补：$\det(M)=\det(A)\det(D-CA^{-1}B)=\det(D)\det(A-BD^{-1}C)$。不要把它当普通 2×2 公式套。

**选行/列策略。** 展开前找零最多的行或列；若某行/列只有一个非零元，展开后降一阶；遇到分块三角先拆块；遇到稀疏结构先做行/列交换（记住每次交换使行列式变号），把零集中到一行/列。手算时这些技巧比硬算快一个数量级。

</details>

---

## 伴随矩阵、求逆与 Cramer 法则

把所有代数余子式排成矩阵再转置，就得到**伴随矩阵**：

$$
\operatorname{adj}(A)=C^T,\qquad C_{ij}=(-1)^{i+j}M_{ij}
$$

伴随矩阵的核心恒等式是

$$
A\,\operatorname{adj}(A)=\det(A)\,I
$$

因此当 `det(A) ≠ 0` 时，`A^{-1} = adj(A)/det(A)`。2×2 时 `A=[[a,b],[c,d]]` 的伴随矩阵是 `[[d,-b],[-c,a]]`，所以

$$
A^{-1}=\frac{1}{ad-bc}\begin{bmatrix}d&-b\\-c&a\end{bmatrix}
$$

对 `A = [[2,-1,0],[1,3,2],[0,1,4]]`，前面已算出代数余子式矩阵 `C = [[10,-4,1],[4,8,-2],[-2,-4,7]]`，转置得 `adj(A) = [[10,4,-2],[-4,8,-4],[1,-2,7]]`，而 `det(A)=24`，所以

$$
A^{-1}=\frac{1}{24}\begin{bmatrix}10&4&-2\\-4&8&-4\\1&-2&7\end{bmatrix}
$$

直接验算 `A adj(A) = 24I`。伴随矩阵法理论上很漂亮，但计算 n² 个 (n−1) 阶行列式代价极高（`O(n^4)` 甚至更高），只适合小规模手算和理论推导。

**Cramer 法则**是伴随矩阵公式的直接推论。设 A 为 n×n 可逆矩阵、b 为 n 维向量；把 A 的第 i 列替换为 b，得到矩阵 `A_i`，则

$$
x_i=\frac{\det(A_i)}{\det(A)},\qquad i=1,\dots,n
$$

对上面的 A 与 `b=(1,2,3)`，计算三个替换矩阵的行列式：

$$
\det(A_1)=12,\qquad \det(A_2)=0,\qquad \det(A_3)=18
$$

所以 `x = (12/24, 0/24, 18/24) = (1/2, 0, 3/4)`；代回验证：第一行 `2(0.5)+0+0=1`，第二行 `0.5+0+2(0.75)=2`，第三行 `0+0+4(0.75)=3`，全部成立。

Cramer 有三条局限：只适用于**可逆方阵**；需要 n+1 个 n 阶行列式，即使每个用消元法在 `O(n^3)` 内算完，总量仍为 `O(n^4)`，而 LU 求解只需 `O(n^3)`；分母 `det(A)` 可能很小，数值不稳定，而且它不给出秩、零空间或最小二乘信息。因此它适合教学、证明和 2×2/3×3 手算，不适合大系统。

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

<details>
<summary>数学推导（可选看）：伴随矩阵恒等式、3×3 余子式、Cramer 推导与复杂度</summary>

**$A\operatorname{adj}(A)=\det(A)I$。** 第 $(i,j)$ 个元素为

$$
(A\operatorname{adj}(A))_{ij}=\sum_{k=1}^{n}a_{ik}\operatorname{adj}_{kj}=\sum_{k=1}^{n}a_{ik}C_{jk}
$$

当 $i=j$ 时，这正是 $\det(A)$ 按第 $i$ 行展开；当 $i\ne j$ 时，它等于“把 $A$ 的第 $j$ 行替换成第 $i$ 行后再按第 $j$ 行展开”的结果，而新矩阵有两行相同，行列式为零。因此对角元全为 $\det(A)$，非对角元全为零。于是当 $\det(A)\ne 0$ 时，两边除以 $\det(A)$ 得 $A^{-1}=\operatorname{adj}(A)/\det(A)$。

**3×3 余子式的逐步计算。** 对 $A=\begin{bmatrix}2&-1&0\\1&3&2\\0&1&4\end{bmatrix}$：

$$
C_{11}=+\det\begin{bmatrix}3&2\\1&4\end{bmatrix}=10,\quad
C_{12}=-\det\begin{bmatrix}1&2\\0&4\end{bmatrix}=-4,\quad
C_{13}=+\det\begin{bmatrix}1&3\\0&1\end{bmatrix}=1
$$

$$
C_{21}=-\det\begin{bmatrix}-1&0\\1&4\end{bmatrix}=4,\quad
C_{22}=+\det\begin{bmatrix}2&0\\0&4\end{bmatrix}=8,\quad
C_{23}=-\det\begin{bmatrix}2&-1\\0&1\end{bmatrix}=-2
$$

$$
C_{31}=+\det\begin{bmatrix}-1&0\\3&2\end{bmatrix}=-2,\quad
C_{32}=-\det\begin{bmatrix}2&0\\1&2\end{bmatrix}=-4,\quad
C_{33}=+\det\begin{bmatrix}2&-1\\1&3\end{bmatrix}=7
$$

故

$$
C=\begin{bmatrix}10&-4&1\\4&8&-2\\-2&-4&7\end{bmatrix},\qquad
\operatorname{adj}(A)=C^T=\begin{bmatrix}10&4&-2\\-4&8&-4\\1&-2&7\end{bmatrix}
$$

直接验算 $A\operatorname{adj}(A)=24I$，除以 $24$ 即得逆矩阵。注意符号棋盘是 $\begin{smallmatrix}+&-&+\\-&+&-\\+&-&+\end{smallmatrix}$，以及伴随矩阵是**转置后**的代数余子式矩阵。

**Cramer 推导。** 由 $\mathbf{x}=A^{-1}\mathbf{b}$ 的第 $i$ 个分量：

$$
x_i=\frac{1}{\det(A)}\sum_{j=1}^{n}\operatorname{adj}_{ij}b_j
=\frac{1}{\det(A)}\sum_{j=1}^{n}C_{ji}b_j
=\frac{\det(A_i)}{\det(A)}
$$

最后一步正是把 $\det(A_i)$ 按第 $i$ 列展开：$A_i$ 的第 $i$ 列是 $\mathbf{b}$，其余列与 $A$ 相同，所以按第 $i$ 列展开得到 $\sum_j b_j C_{ji}$。因此 $x_i=\det(A_i)/\det(A)$。

**复杂度与数值局限。** 伴随矩阵需要 $n^2$ 个 $(n-1)$ 阶行列式，若每个用消元法在 $O(n^3)$ 内算，总量 $O(n^5)$；Cramer 只需 $n+1$ 个 $n$ 阶行列式，总量 $O(n^4)$（或更准确：$(n+1)\cdot\frac23n^3$）。无论哪种，都比 LU 的 $\frac23n^3$ 高一个数量级；且分母 $\det(A)$ 很小时，浮点误差会被放大，Cramer 不会给出条件数或秩信息。$n=2、3$ 时手算可行，$n\ge4$ 时只在理论推导/特殊结构中考虑。

</details>

---

## 行列式与可逆、特征值、体积缩放

把前面的性质集中起来，行列式有三重身份。

**第一，可逆性的判据。** 由行变换与 RREF 的讨论：

$$
A\text{ invertible}\iff \det(A)\ne 0\iff \operatorname{rank}(A)=n\iff N(A)=\{\mathbf{0}\}
$$

这也给出 `A adj(A) = det(A) I` 的另一种读法：当 `det(A) ≠ 0` 时 `adj(A)/det(A)` 是逆；当 `det(A) = 0` 时该恒等式退化为 `A adj(A) = 0`，伴随矩阵的列落在 A 的零空间里，无法给出逆（事实上伴随矩阵非零时，它的列张成零空间；秩为 n−1 时伴随矩阵秩为 1）。

**第二，特征值的乘积。** 对可对角化矩阵 `A = P D P^{-1}`，由 `det(AB)=det(A)det(B)` 与 `det(P^{-1})=1/det(P)` 得

$$
\det(A)=\det(P)\det(D)\det(P^{-1})=\det(D)=\prod_{i=1}^{n}\lambda_i
$$

一般矩阵也可在上三角化（Schur 分解）后得到同样结论：特征值都在对角线上，行列式等于对角元乘积。因此 `det(A) = ∏λ_i`，`det(A) ≠ 0` 等价于所有特征值非零。2×2 的两个常用关系是

$$
\operatorname{tr}(A)=\lambda_1+\lambda_2,\qquad \det(A)=\lambda_1\lambda_2
$$

例如 `A=[[2,1],[1,2]]` 的特征值是 3 与 1，所以 `det=3`、`trace=4`，与直接计算一致。还可以得到 `|det(A)| = ∏σ_i`（奇异值乘积），SVD 会把这一点讲透（第 7 章）。

**第三，体积缩放与定向。** 对任意可测区域 Ω，线性变换 A 把体积变成 `|det(A)|·Vol(Ω)`；`det > 0` 保持定向，`det < 0` 翻转定向。用于单位立方体，就是 `|det|` 等于列向量张成的平行多面体体积。两个直接推论：

- 对正交矩阵 Q，`Q^T Q = I`，取行列式得 `det(Q)² = 1`，所以 `det(Q)=±1`；旋转是 +1，反射是 −1。反过来不成立：剪切矩阵 `[[1,1],[0,1]]` 的行列式为 1，却并不正交——它保持面积，但改变了长度和角度。
- 对置换矩阵 P，`det(P) = (-1)^{交换次数}`，因为每次交换两行让行列式变号。

在多元微积分中，换元积分公式里的 `|det J|` 就是雅可比行列式；机器学习中的归一化流用 `log |det J|` 追踪概率密度变化（用 `slogdet`/LU 在对数域计算）。图形里 `det` 的符号直接告诉你“这是旋转还是镜像”：镜像后绕序、法线、剔除面都要跟着处理；`det=0` 表示投影/压扁，不可逆，不能用来做法线变换或求逆。

**数值警示**：不要把“`det(A)` 很小”直接当作“A 接近奇异”的可靠判据。行列式依赖尺度：`A = diag(1e-4, 1e4)` 的 `det = 1`，但条件数 `κ(A) = 1e8`，在浮点计算中已经严重病态；反过来，把所有元素统一缩小 100 倍，条件数不变，行列式却缩小 `100^n` 倍。衡量接近奇异应看条件数 `σ_max/σ_min`（第 7 章）或相对残差，而不是绝对行列式大小。另外，n 很大时 `det` 是 n 个奇异值的乘积，指数级增长或衰减，很容易上溢或下溢（例如 1000×1000 的高斯随机矩阵行列式会超出 float64 上界；整体缩小尺度后又可能下溢），这时用 `slogdet` 取对数和符号。

<details>
<summary>数学推导（可选看）：det 与特征值、正交/置换矩阵、雅可比与病态反例</summary>

**特征值乘积。** 若 $A=PDP^{-1}$，则

$$
\det(A)=\det(P)\det(D)\det(P^{-1})
=\det(P)\det(D)\frac{1}{\det(P)}=\det(D)=\prod_{i=1}^{n}\lambda_i
$$

对角矩阵 $D$ 的行列式是对角元乘积，即特征值乘积。一般矩阵可用 Schur 分解 $A=QTQ^T$（$Q$ 正交、$T$ 上三角）化为上三角，特征值在 $T$ 的对角线上；由 $\det(A)=\det(T)$（$\det(Q)^2=1$）仍得 $\det(A)=\prod_i\lambda_i$。对应地，$\operatorname{tr}(A)=\sum_i\lambda_i$（相似变换保持迹）；2×2 时 $\lambda_1+\lambda_2=\operatorname{tr}(A)$、$\lambda_1\lambda_2=\det(A)$。

**正交矩阵。** $Q^TQ=I$，两边取行列式：

$$
\det(Q^T)\det(Q)=\det(Q)^2=\det(I)=1
$$

故 $\det(Q)=\pm1$。旋转的行列式为 $+1$，反射为 $−1$；但反过来不成立，剪切矩阵 $S=\begin{bmatrix}1&1\\0&1\end{bmatrix}$ 满足 $\det(S)=1$ 却不正交（$S^TS\ne I$）。所以“det=1”只保证体积与定向不变，不保证长度、角度不变。

**置换矩阵。** 每次交换两行，行列式变号；置换矩阵可分解为若干次交换，故 $\det(P)=(-1)^{\text{number of swaps}}$。例如 $\begin{bmatrix}0&1\\1&0\end{bmatrix}$ 交换一次，行列式为 $−1$。置换矩阵满足 $P^TP=I$，也是正交矩阵。

**雅可比与体积。** 对可微映射 $F:\mathbb{R}^n\to\mathbb{R}^n$，局部体积缩放因子是 $|\det J_F|$，其中 $J_F$ 是雅可比矩阵（偏导构成）。换元积分公式为

$$
\int_{\Omega} f(F(\mathbf{x}))\,|\det J_F(\mathbf{x})|\,d\mathbf{x}
=\int_{F(\Omega)} f(\mathbf{u})\,d\mathbf{u}
$$

归一化流中，若 $z=f(x)$ 是可逆可微变换，概率密度按

$$
p_X(\mathbf{x})=p_Z(f(\mathbf{x}))\,|\det J_f(\mathbf{x})|
$$

变化；连乘多层的 $|\det J|$ 通常会下溢，所以实现里累加 $\log|\det J|$，用 `slogdet` 或 LU 分解求对数和符号。反向采样时还需计算 $f^{-1}$ 的雅可比行列式（等于原雅可比行列式的倒数）。

**病态反例。** 取

$$
A=\begin{bmatrix}10^{-4}&0\\0&10^4\end{bmatrix},\qquad \det(A)=1
$$

但两个奇异值是 $10^4$ 与 $10^{-4}$，条件数 $\kappa(A)=10^8$，在 float64 下求逆会损失约 8 位有效数字。反过来，$A'=cA$ 的条件数不变，而 $\det(A')=c^n\det(A)$：把 $c=0.01$、$n=2$ 代入，行列式缩小 $10^4$ 倍，但病态程度完全没变。因此：

- 判断是否接近奇异，用条件数 $\kappa(A)=\sigma_{\max}/\sigma_{\min}$、奇异值间隙或残差；
- 判断体积缩放，用 $|\det(A)|=\prod_i\sigma_i$，但它对尺度敏感；
- 若只需“是否可逆”，用秩或奇异值最小值与容差，不要用 `det` 是否小于某个绝对值。

</details>

---

## 手算例题与代码验证

第一段代码用 Leibniz 公式、余子式、伴随矩阵三种方式交叉验证 3×3 算例，并检验 `A adj(A) = det(A)I` 与 `det(A^{-1}) = 1/det(A)`。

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

余子式矩阵与手算一致，转置得到伴随矩阵，`A adj(A)=24I`，除以 24 得到逆矩阵。`1.07e-14` 与 `1.11e-16` 是浮点舍入残差，量级在机器精度附近。

第二段代码用带部分主元的高斯消元计算行列式，并验证 Cramer 法则、分块行列式、乘积与数乘性质以及奇异矩阵。消元法把行列式降到 `O(n³)`：每次行交换记录一个负号，最后取对角元乘积。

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

几点观察：Cramer 给出的解与 `np.linalg.solve` 一致；分块矩阵的行列式等于两块行列式之积 −2；随机矩阵满足 `det(MN)=det(M)det(N)` 与 `det(2M)=2³det(M)`（浮点误差内）；4×4 的 S 第二行是第一行的两倍，故秩为 3、行列式为零，与“奇异 ⇔ 行列式为零”一致。

> [!NOTE]
> 对整数或分数矩阵，若需要精确行列式，应使用符号计算或分数运算（如 SymPy `Matrix.det()`、`fractions.Fraction`）；`np.linalg.det` 先做 LU 分解再乘对角元，结果带浮点误差。判断“是否为零”时，应结合秩、条件数或奇异值，而不是比较 `det == 0`。此外，若行列式数值超出浮点范围，可能出现上溢或下溢，此时可先对行或列做归一化，或直接用 `np.linalg.slogdet` 获取对数行列式。

---

## 面试高频与速查

**Q：行列式的几何意义是什么？`det = 0` 说明什么？**
A：绝对值是线性变换对面积/体积的缩放倍数，符号表示定向是否翻转。`det = 0` 表示变换把空间压到更低维（降维）、列向量线性相关、矩阵不可逆；二维是面积为零，三维是体积为零。注意“det 小”只说明体积缩放小，不等于奇异。

**Q：`det(AB) = det(A)det(B)` 怎么理解？`det(A+B)` 呢？**
A：几何上，先做 B 再做 A，体积依次乘 `det(B)` 和 `det(A)`，总缩放是乘积；代数上可用行列式的多重线性/唯一性证明。`det(A+B)` 一般不等于 `det(A)+det(B)`，例如 `A=B=I2` 时 `det(2I)=4` 而 `1+1=2`；只有固定其余列、单列相加才能拆。

**Q：`det(cA)` 等于 `c det(A)` 吗？**
A：不，等于 `c^n det(A)`，n 是阶数。每一列都乘 c，n 列各提一个 c。考试高频陷阱；`det(2I_3)=8`。

**Q：为什么 `det(A^T)=det(A)`？有什么工程含义？**
A：Leibniz 求和中转置对应排列取逆，逆序奇偶性不变，因此求和相同。工程含义：关于列的性质全部适用于行——交换两行变号、某行乘 c 行列式乘 c、行加法不变、三角阵取对角元乘积。

**Q：怎么快速手算 3×3/4×4 行列式？**
A：先找零最多的行/列做 Laplace 展开；出现分块三角就拆块；稀疏矩阵先做行/列交换把零集中（每次交换记一个负号）；3×3 可直接用对角线法则或按行展开。符号用 `(-1)^{i+j}`，伴随矩阵是代数余子式矩阵的转置。

**Q：伴随矩阵和求逆是什么关系？为什么不用它求大矩阵的逆？**
A：`A adj(A) = det(A) I`，所以 `A^{-1} = adj(A)/det(A)`。伴随矩阵要算 n² 个 (n−1) 阶行列式，代价约 `O(n^5)`（用行列式展开）或 `O(n^4)`（每个用消元），远高于 LU 的 `O(n^3)`；数值上还受 `det` 尺度影响。手算 2×2/3×3 可用，工程用 LU/`solve`。

**Q：Cramer 法则什么时候能用？复杂度多少？**
A：只适用于可逆方阵，且需要 n+1 个 n 阶行列式，复杂度 `O(n^4)`；`det(A)` 小时数值不稳定，也不给秩/零空间/最小二乘信息。适合理论推导、2×2/3×3 手算和特殊稀疏结构，不适合大系统。

**Q：`det(A)` 和特征值、奇异值有什么关系？**
A：`det(A) = ∏λ_i`（代数重数计），`trace(A) = ∑λ_i`；`|det(A)| = ∏σ_i`，`cond(A) = σ_max/σ_min`。`det ≠ 0` 等价于所有特征值非零、所有奇异值非零；但 `det` 对尺度敏感，`cond` 才反映数值病态。2×2 时 `det = λ1λ2`、`trace = λ1+λ2`。

**Q：`det(A)=1` 能推出 A 是正交矩阵吗？**
A：不能。`det=1` 只保证体积和定向不变；剪切 `[[1,1],[0,1]]` 的 `det=1` 但不正交（长度/角度变了）。正交矩阵需要 `Q^T Q = I`（或 `Q^{-1}=Q^T`），它的行列式只能是 ±1；反过来不成立。

**Q：图形/ML 里什么时候要关心 `det` 的符号和大小？**
A：图形里模型变换的线性部分 `det < 0` 表示镜像，绕序、法线、背面剔除要同步翻转；`det = 0` 表示投影/压扁，不能求逆。归一化流里用 `log|det J|` 做概率密度变换；PCA 协方差矩阵的 `det` 表示体积，但判断病态看条件数/奇异值；CV/机器人里旋转矩阵要求 `det = +1`。

**一句话记住：**

- 行列式 = 有向体积缩放：绝对值是倍数，符号是定向，零是降维。
- `det(AB)=det(A)det(B)`、`det(A^T)=det(A)`、`det(cA)=c^n det(A)`；`det(A+B)` 不可拆。
- 交换两行变号；三角阵取对角元乘积；`det ≠ 0` ⇔ 可逆。
- 伴随矩阵是余子式的转置，`A adj(A)=det(A)I`；Cramer 是 `x_i=det(A_i)/det(A)`，只适合小系统。
- `det` 小 ≠ 奇异；判断病态看条件数、奇异值、秩；溢出用 `slogdet`。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 消元后行列式结果差一个符号 | 交换两行时忘记给行列式乘 −1 | 每次行交换记录 `sign = -sign`，最后乘回；用 `np.linalg.det` 交叉验证 |
| 某行乘了 k 后行列式没有相应变化 | 混淆“行乘 k”与“行加倍数”：前者使行列式乘 k，后者不变 | 明确记录每一步行变换对行列式的影响；三角化后直接取对角元乘积 |
| 算 3×3 代数余子式符号错乱 | 忘记 `(-1)^{i+j}`，或把 C 直接当成伴随矩阵 | 写出符号棋盘 `+ - + / - + - / + - +`；伴随矩阵是代数余子式矩阵的**转置** |
| 用 Cramer 法则解 n=100 的系统极慢且不准 | 需要 n+1 个 O(n³) 行列式，总量 O(n⁴)，且分母可能很小 | 改用 LU 或 `np.linalg.solve`；Cramer 只用于理论推导与 2×2、3×3 手算 |
| 把 `det(A)` 很小直接判为奇异 | 行列式受矩阵尺度影响，不能反映条件数 | 使用 `cond(A)`、奇异值谱或相对残差；必要时先缩放 |
| 认为 `det(A)=1` 的矩阵一定是正交矩阵 | 只保证体积与定向不变，不保证长度和角度不变 | 正交要求 `Q^T Q = I`；剪切矩阵是反例 |
| 对非方阵计算行列式 | 行列式只对方阵定义 | 非方阵应讨论秩、奇异值、`A^T A` 的行列式或伪行列式；`np.linalg.det` 会报错 |
| 用 `det(A+B)=det(A)+det(B)` 做化简 | 行列式对矩阵加法不线性 | 只能对单列（或单行）拆分；一般用 A+B 重新计算或使用矩阵行列式引理 |
| 把 `det(2A)` 算成 `2det(A)` | 数乘矩阵会作用在每一列 | 记住 `det(cA)=c^n det(A)`；3×3 是 8 倍，不是 2 倍 |
| `det` 返回 `0.0` 或 `inf`，但矩阵其实不奇异/不溢出 | n 大时连乘上溢/下溢，或接近奇异时浮点抵消 | 用 `np.linalg.slogdet` 取符号与对数和；结合秩、条件数判断；必要时缩放或分块 |
| 图形里镜像后画面发黑/法线朝里 | 只改了顶点，没处理 `det < 0` 导致的绕序与法线翻转 | 检测线性部分 `det`，同步翻转绕序/法线/剔除面；或统一在导入层消除镜像 |
| 用 `det` 判断协方差矩阵是否正定 | 正定要求所有特征值 > 0，`det > 0` 只是必要条件之一（偶数个负特征值也会让 det > 0） | 用 Cholesky 分解（成功即正定）、特征值或 `scipy.linalg.eigh` 检查 |

### 排错命令与定位步骤

**第 1 步：先看符号、对数和量级，而不是只打印 `det`。** `det` 可能溢出/下溢；`slogdet` 给出符号与 `log|det|`，更适合大矩阵和诊断：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

A = np.array([[2.0, -1.0, 0.0],
              [1.0, 3.0, 2.0],
              [0.0, 1.0, 4.0]])

sign, logabs = np.linalg.slogdet(A)
print("det =", sign * np.exp(logabs), " sign =", sign, " log|det| =", f"{logabs:.4f}")
print("rank =", np.linalg.matrix_rank(A), " cond =", f"{np.linalg.cond(A):.2f}")
sv = np.linalg.svd(A, compute_uv=False)
print("singular values =", sv, " product =", f"{np.prod(sv):.4f}")

# 行交换/符号：交换两行应让 det 变号
A_swap = A[[1, 0, 2], :]
print("det(A) =", f"{np.linalg.det(A):+.6f}",
      " det(swap) =", f"{np.linalg.det(A_swap):+.6f}")

# 镜像 2D 变换：det < 0 意味着定向翻转
R = np.array([[0.0, -1.0], [1.0, 0.0]])
F = np.array([[1.0, 0.0], [0.0, -1.0]])
S = np.array([[1.0, 1.0], [0.0, 1.0]])
for name, M in [("rotation", R), ("reflection", F), ("shear", S)]:
    print(f"{name:10s} det={np.linalg.det(M):+.1f}")
```

**第 2 步：`det` 为 0 或很小时，用秩、奇异值、条件数复核。** 打印 `np.linalg.matrix_rank(A)` 与 `np.linalg.svd(A, compute_uv=False)`：

- 奇异值出现明显间隙（如 `[1, 0.1, 1e-14]`）→ 数值上接近奇异，按间隙截断；
- `rank < n` → 精确/数值秩亏；
- `rank = n` 但 `cond` 极大（`>1e10`）→ 病态而非奇异，求解/求逆需谨慎；
- `det` 很小但 `cond` 正常（例如所有奇异值都整体很小）→ 只是尺度小，不是病态，可先归一化再看。

**第 3 步：行列式符号/数值不对时，回查行交换与行变换记录。** 手写消元时记录 `swaps` 与行乘因子；三角化后 `det = (-1)^swaps * ∏diag(U)`。与 `np.linalg.det` 对比；若差符号，查交换次数；若差常数倍，查是否把“行乘 k”或“行加倍数”记错。

**第 4 步：核对伴随矩阵/余子式。** 计算 `max |A @ adj - det(A) * I|`，应接近机器精度；若不对，检查 `C` 是否转置、符号 `(-1)^{i+j}` 是否漏掉、是否把 `C` 当成了 `adj`。用 2×2 手算对照：`adj([[a,b],[c,d]]) = [[d,-b],[-c,a]]`。

**第 5 步：图形/ML 场景的定向检查。** 取变换矩阵的线性部分（4×4 的左上 3×3 或 2×2），打印 `det`；若为负，检查三角形索引绕序、法线方向、剔除面设置是否同步处理；若接近 0（如非均匀缩放压扁），检查是否误用了该矩阵求逆/法线变换。归一化流里监控 `slogdet` 的符号与 `logabs` 范围，避免连乘下溢。

### 工程实践建议

- **`det` 只回答“体积/定向/是否精确奇异”，不回答“数值上是否可逆”**：判断病态用 `cond`、奇异值、秩；判断精确奇异用符号计算或秩；求逆/求解用 `solve`/LU。
- **大矩阵用 `slogdet` 或 LU 的对角和**：不要直接乘对角元；需要符号与量级时 `sign, logabs = np.linalg.slogdet(A)`，`det = sign * exp(logabs)` 可能仍需缩放。
- **整数/分数矩阵要精确结果时用 SymPy**：`sympy.Matrix(A).det()` 或 fraction-free 消元；不要用 `np.linalg.det` 判断整数矩阵是否奇异（浮点误差可能把 0 算成 `1e-16`）。
- **图形管线统一约定**：在导入/导出层检测并处理镜像（`det < 0`），不要让它散落到剔除、法线、光照各处；变换矩阵保持 `float32` 时注意 `det` 的多项式误差。
- **概率密度变换用对数域**：`log p = log p_z + log|det J|`，`log|det J|` 用 `slogdet`/LU 求和，避免 `|det J|` 连乘下溢；反向传播时保持可微（PyTorch 的 `slogdet` 可用）。
- **验证习惯**：随机矩阵测试 `det(AB)=det(A)det(B)`、`det(A^T)=det(A)`、`det(cA)=c^n det(A)`、`det(A^{-1})=1/det(A)`；2×2 变换用“单位正方形面积 = |det|”做几何验收。

---

## 实战小任务

**任务：给 2D 变换做一次“定向与面积体检”（约 20 分钟）**

**目标**：把单位正方形分别经过旋转、剪切、反射、非均匀缩放、奇异矩阵、近奇异矩阵，测量变换后有向面积与 `det`，验证 `面积 = |det|`、`符号 = 定向`；再用 `rank/cond/slogdet` 区分“奇异”与“病态”。产出 `transform_health.py`。

**步骤**：

1. 新建 `transform_health.py`，写入下面代码：

```python
import numpy as np

np.set_printoptions(precision=4, suppress=True)

UNIT_SQUARE = np.array([[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]])

TRANSFORMS = {
    "rotation90": np.array([[0.0, -1.0], [1.0, 0.0]]),
    "shear":      np.array([[1.0, 1.0], [0.0, 1.0]]),
    "reflection": np.array([[1.0, 0.0], [0.0, -1.0]]),
    "scale(2,3)": np.array([[2.0, 0.0], [0.0, 3.0]]),
    "singular":   np.array([[1.0, 2.0], [2.0, 4.0]]),
    "near-sing":  np.array([[1.0, 0.0], [0.0, 1e-12]]),
}


def signed_area(poly):
    """鞋带公式：多边形有向面积，逆时针为正。"""
    x, y = poly[:, 0], poly[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


for name, M in TRANSFORMS.items():
    poly = UNIT_SQUARE @ M.T                 # 每个点做 M @ p
    area = signed_area(poly)
    d = float(np.linalg.det(M))
    sign, logabs = np.linalg.slogdet(M)
    sv = np.linalg.svd(M, compute_uv=False)
    rank = int(np.linalg.matrix_rank(M))
    cond = float(np.linalg.cond(M))
    orient = "CCW" if area > 1e-15 else ("CW" if area < -1e-15 else "degenerate")
    print(f"{name:11s} det={d:+.3e} |det|={abs(d):.3e} area={area:+.3e} "
          f"orient={orient:10s} rank={rank} cond={cond:.2e}")
    assert abs(abs(d) - abs(area)) < 1e-9, f"{name}: 面积应等于 |det|"
    assert (d > 0) == (area > 1e-15) or abs(area) <= 1e-15, f"{name}: 符号应等于定向"

print("HEALTH: PASS")
```

2. 运行：

```bash
python transform_health.py
```

**预期输出**（科学计数法；`singular` 的 `cond` 依赖 BLAS，可能是 `inf` 或 `1e16` 量级，其他数值应一致）：

```text
rotation90  det=+1.000e+00 |det|=1.000e+00 area=+1.000e+00 orient=CCW        rank=2 cond=1.00e+00
shear       det=+1.000e+00 |det|=1.000e+00 area=+1.000e+00 orient=CCW        rank=2 cond=2.62e+00
reflection  det=-1.000e+00 |det|=1.000e+00 area=-1.000e+00 orient=CW         rank=2 cond=1.00e+00
scale(2,3)  det=+6.000e+00 |det|=6.000e+00 area=+6.000e+00 orient=CCW        rank=2 cond=1.50e+00
singular    det=+0.000e+00 |det|=0.000e+00 area=+0.000e+00 orient=degenerate rank=1 cond=2.52e+16
near-sing   det=+1.000e-12 |det|=1.000e-12 area=+1.000e-12 orient=CCW        rank=2 cond=1.00e+12
HEALTH: PASS
```

**验收标准**：

- 每个变换都满足 `|area| = |det|`，且 `det` 符号与有向面积符号一致（逆时针为正、反射为负、奇异退化面积为 0）。
- 能解释 `reflection`：面积大小仍是 1，但定向翻转，`det=-1`；这对应图形里的镜像。
- 能解释 `singular` 与 `near-sing` 的区别：前者秩为 1、精确奇异，`det=0`；后者秩仍为 2、`det=1e-12`，但条件数 `1e12` 属于严重病态。判断“能不能安全求逆”应看 `cond`/秩，而不是只看 `det` 小。
- 程序输出 `HEALTH: PASS`；把 `near-sing` 的 `1e-12` 改成 `0`，应看到 `rank=1`、`cond` 升到 `1e16` 量级（或 `inf`），面积与 `|det|` 都是 0。

**可选扩展**：

- 对 3D 变换（旋转、镜像 `diag(1,1,-1)`、非均匀缩放）做同样检查：体积 = `|det|`，`det < 0` 表示手性翻转；用单位立方体的 8 个顶点，按 `det` 判断是否需要翻转法线。
- 构造一个“`det` 很小但条件数正常”的矩阵 `0.01 * R`（旋转再整体缩小），观察 `det` 与 `cond`；再构造 `diag(1, 1e-8)`，观察 `det` 与 `cond` 的差别。
- 用 `np.linalg.slogdet` 处理 `1e200 * I` 或 `1e-200 * I`，对比直接 `np.linalg.det` 的上溢/下溢，体会为什么大矩阵要用对数和。
- 把“变换体检”接到一个简单渲染练习：对镜像三角形输出 `det` 并翻转绕序，验证背面剔除与法线方向恢复一致。

---

## 本章小结

- **几何本质**：行列式是有向体积缩放因子；`|det|` 是面积/体积倍数，符号是定向，`det=0` 是降维/不可逆。图形里 `det<0` 要处理镜像与绕序，概率/雅可比里 `|det J|` 是密度变换因子。
- **公理与性质**：多重线性、交错性、归一化唯一确定行列式；交换两行变号、某行乘 c 行列式乘 c、两行相同为零、行加法不变、三角阵取对角元乘积、`det(AB)=det(A)det(B)`、`det(A^T)=det(A)`、`det(cA)=c^n det(A)`。
- **计算路线**：2×2/3×3 手算用对角线或 Laplace 展开；大矩阵用带主元消元 `O(n³)`；选零多的行/列、分块三角能显著省算；Leibniz 公式适合理论，`n!` 不适合计算。
- **伴随与 Cramer**：伴随矩阵是代数余子式的转置，`A adj(A)=det(A)I`，`A^{-1}=adj(A)/det(A)`；Cramer `x_i=det(A_i)/det(A)` 只适合小系统，复杂度 `O(n⁴)`；工程求解用 LU/solve。
- **可逆与病态**：`det≠0` ⇔ 可逆 ⇔ 满秩；`det(A)=∏λ_i`、`|det(A)|=∏σ_i`；`det` 小不等于奇异，条件数与奇异值才反映数值病态；大矩阵用 `slogdet` 防溢出。
- **排错顺序**：符号/`slogdet` → 秩与奇异值 → 条件数 → 行交换/余子式核对 → 图形定向检查；遇到问题回查“常见坑”和对应折叠推导。

下一章进入特征值与特征向量：寻找变换下方向不变的向量，把矩阵对角化，证明实对称矩阵的谱定理，并用它串联二次型、正定矩阵与马尔可夫链。

---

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

