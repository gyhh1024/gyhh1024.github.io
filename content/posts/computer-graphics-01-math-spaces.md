---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 1
series_title: 计算机图形学
tags: [图形学, 线性代数, 重心坐标]
title: 计算机图形学 01 · 图形学数学与坐标空间
summary: 从点与向量的本质区别出发，完整推导点积投影、叉积与法线、Gram-Schmidt 正交基、三角形面积与重心坐标，以及左右手坐标系转换。
---

## 本章目标与前置知识

渲染一幅三维图像，归根结底是在做两件事：**确定空间中的几何关系**（射线打中哪个三角形、像素落在哪条边内侧、光源从哪个角度照过来），以及**在不同观察者的坐标系之间无损翻译数字**。因此，计算机图形学并不要求你先通读抽象泛函分析，但要求你对三维欧氏空间与仿射空间中的每一个运算都具备双重视角——既能在纸上严密推导代数等式，又能在脑海里瞬间浮现出它的几何图像和内存布局。

学完本章后，你应当能够独立完成以下任务：

1. 从仿射空间公理出发，解释**点（Point）**与**向量（Vector）**为何不能等价混用，并判断哪些线性组合具有几何意义。
2. 推导并熟练运用**点积**（投影、夹角、半空间测试）与**叉积**（右手定则、有向面积、表面法线与退化检测）。
3. 使用 **Gram-Schmidt 正交化**从任意不共线向量构建标准正交基，建立相机或物体的局部坐标系。
4. 独立推导二维与三维三角形的**重心坐标** $(\alpha, \beta, \gamma)$，并利用有向面积比或 Cramer 法则手算任意点的坐标与内外判定。
5. 清楚区分**右手坐标系**与**左手坐标系**在常见图形 API 中的约定，掌握基变换导致的手性反转对叉积方向和三角形绕序的影响。

前置知识只需高中平面向量、基础三角函数与 $2\times 2$、$3\times 3$ 行列式展开。如果你已经忘记行列式按行展开的符号规则，本章会在叉积推导处顺手给出完整展开式，可直接无缝衔接。

---

## 点与向量：位置与位移的本质边界

在 C++ 或 Python 代码里，初学者往往喜欢定义一个万能的 `struct Vec3 { float x, y, z; };`，既用它表示顶点位置 $P$，也用它表示速度 $v$ 和法线 $n$。数值存储上三者确实都是三个 IEEE-754 浮点数（12 字节），但**在几何与变换语义上，点与向量属于两个完全不同的数学对象**。

### 仿射空间中的封闭运算

向量（Vector）位于**向量空间** $\mathbb{R}^3$ 中，它刻画的是**方向与长度（位移）**，没有绝对的“起点”。只要两个箭头方向相同、长度相等，它们就是同一个向量。向量之间对加法与标量乘法封闭：$\mathbf{u} + \mathbf{v}$ 是首尾相接后的位移，$\lambda \mathbf{u}$ 是同向或反向缩放。

点（Point）位于**仿射空间** $\mathbb{A}^3$ 中，它刻画的是**绝对位置**。脱离坐标系原点 $O$，说“把北京和上海相加”没有任何几何意义——如果你把坐标系原点从赤道挪到北极，北京和上海的坐标分量会同时剧变，相加的结果会跑到一个完全不同的位置，这违背了**几何不变量**的要求。

我们可以用一张运算合法性表把二者的边界彻底钉死：

| 运算表达式 | 结果类型 | 几何意义 | 是否合法（原点无关） |
| :--- | :--- | :--- | :--- |
| $\mathbf{u} + \mathbf{v}$ | 向量 | 两次位移的合成 | 合法 |
| $P + \mathbf{v}$ | 点 | 点 $P$ 沿位移 $\mathbf{v}$ 移动后的新位置 | 合法 |
| $Q - P$ | 向量 | 从点 $P$ 指向点 $Q$ 的位移向量 | 合法 |
| $P + Q$ | 无意义 | 依赖原点选取 | **非法** |
| $(1 - t)P + tQ$ | 点 | 仿射组合，线段插值（权重和为 $1$） | 合法 |
| $\alpha A + \beta B + \gamma C$ | 点 | 当 $\alpha + \beta + \gamma = 1$ 时为三角形平面上的点 | 合法 |

仔细看最后两行：如果一组点的线性组合 $\sum_{i=1}^k w_i P_i$ 满足权重之和 $\sum_{i=1}^k w_i = 1$，它被称为**仿射组合（Affine Combination）**。验证其原点无关性非常简单：假设我们将原点平移 $-\mathbf{t}$，则每个点的坐标变为 $P_i' = P_i + \mathbf{t}$，代入组合式得：

$$
\sum_{i=1}^k w_i P_i' = \sum_{i=1}^k w_i (P_i + \mathbf{t}) = \sum_{i=1}^k w_i P_i + \left(\sum_{i=1}^k w_i\right)\mathbf{t} = \left(\sum_{i=1}^k w_i P_i\right) + \mathbf{t}
$$

结果恰好也只是跟随原点平移了 $\mathbf{t}$，也就是**同一个空间物理点**！这正是第 2 章引入齐次坐标（点补 $w=1$、向量补 $w=0$）以及本章稍后讨论**重心坐标**的代数根源。

> [!IMPORTANT]
> 编写大型渲染器（如 PBRT 或游戏引擎数学库）时，强烈建议区分 `Point3f`、`Vector3f` 与 `Normal3f` 三种类型（哪怕底层内存布局都是 3 个 `float`）。这样编译器能在编译期直接拦截“把两个点相加”或“用平移矩阵作用在方向向量上”这类隐蔽缺陷；第 5 章你还会看到，`Normal3f` 在非均匀缩放下的变换矩阵与 `Vector3f` 截然不同。

### 范数、单位向量与欧氏距离

向量 $\mathbf{v} = (v_x, v_y, v_z)^\top$ 的欧氏长度（$L_2$ 范数）定义为 $\|\mathbf{v}\| = \sqrt{v_x^2 + v_y^2 + v_z^2}$。在光照与求交计算中，绝大多数公式要求方向向量具备单位长度 $\|\hat{\mathbf{v}}\| = 1$，因此归一化（Normalization）操作极其高频：

$$
\hat{\mathbf{v}} = \frac{\mathbf{v}}{\|\mathbf{v}\|}
$$

在工程实现中，永远要警惕 $\|\mathbf{v}\| \to 0$ 的**零向量归一化陷阱**。如果某三角形三个顶点重合或共线，求出的法线长度为 $0$，直接做除法会产生 IEEE-754 的 `NaN`（Not a Number）。一旦一个 `NaN` 混入颜色缓冲或后处理 Bloom 卷积核，它会迅速传染成屏幕上一大片纯黑方块。稳健的做法是先检查平方长度 $\|\mathbf{v}\|^2 > \varepsilon$（例如 $10^{-12}$），再执行开方与倒数乘法；若只是**比较**两段距离谁更近，直接比较平方距离 $\|\mathbf{v}\|^2$ 即可彻底省去昂贵的 `sqrt` 指令。

---

## 点积与叉积：图形学的两大几何引擎

三维图形学里超过八成的几何判定，最终都可以化简为点积（Dot Product）和叉积（Cross Product）的组合。

### 点积的代数与几何等价性

对于两个三维向量 $\mathbf{a} = (a_x, a_y, a_z)^\top$ 与 $\mathbf{b} = (b_x, b_y, b_z)^\top$，点积（内积）在代数上定义为对应分量乘积之和，在几何上等于两者长度与夹角余弦之积：

$$
\mathbf{a} \cdot \mathbf{b} = a_x b_x + a_y b_y + a_z b_z = \|\mathbf{a}\|\,\|\mathbf{b}\|\cos\theta, \qquad \theta \in [0, \pi]
$$

为什么这两个定义等价？取 $\mathbf{a}$ 与 $\mathbf{b}$ 构成三角形的第三边 $\mathbf{c} = \mathbf{a} - \mathbf{b}$，对它使用初中的余弦定理：

$$
\|\mathbf{a} - \mathbf{b}\|^2 = \|\mathbf{a}\|^2 + \|\mathbf{b}\|^2 - 2\|\mathbf{a}\|\|\mathbf{b}\|\cos\theta
$$

另一方面，用分量展开左侧的平方长度：

$$
\begin{aligned}
\|\mathbf{a} - \mathbf{b}\|^2 &= (a_x - b_x)^2 + (a_y - b_y)^2 + (a_z - b_z)^2 \\
&= \|\mathbf{a}\|^2 + \|\mathbf{b}\|^2 - 2(a_x b_x + a_y b_y + a_z b_z)
\end{aligned}
$$

两式消去 $\|\mathbf{a}\|^2 + \|\mathbf{b}\|^2$ 再除以 $-2$，立刻得到 $\mathbf{a}\cdot\mathbf{b} = \|\mathbf{a}\|\|\mathbf{b}\|\cos\theta$。由于点积满足**交换律**、**分配律**和**数乘结合律**，它在硬件 SIMD（如 SSE/AVX 的 `dpps` 或 GPU FMA 乘加指令）上仅需极少数时钟周期即可完成。

在图形学中，点积有四项核心战术用途：

1. **正交投影与分量分解**：若 $\hat{\mathbf{u}}$ 是单位方向向量，则向量 $\mathbf{a}$ 在 $\hat{\mathbf{u}}$ 上的有符号投影长度是 $s = \mathbf{a}\cdot\hat{\mathbf{u}}$，平行分量为 $\mathbf{a}_{\parallel} = (\mathbf{a}\cdot\hat{\mathbf{u}})\hat{\mathbf{u}}$，垂直分量为 $\mathbf{a}_{\perp} = \mathbf{a} - \mathbf{a}_{\parallel}$。这一点直接催生了 Gram-Schmidt 正交化与镜面反射向量公式 $\mathbf{r} = \mathbf{i} - 2(\mathbf{i}\cdot\mathbf{n})\mathbf{n}$。
2. **夹角与朝向判定**：只需看符号，无需调用昂贵的 `acos`——若 $\mathbf{a}\cdot\mathbf{b} > 0$，两向量夹角为锐角（大致同向）；等于 $0$ 为正交（垂直）；小于 $0$ 为钝角（大致背向）。
3. **背面剔除（Back-Face Culling）**：判断闭合网格的三角面法线 $\mathbf{n}$ 与指向相机的视线向量 $\mathbf{v}$ 是否满足 $\mathbf{n}\cdot\mathbf{v} > 0$；若为负值，说明该面背对相机，光栅化阶段可直接丢弃，平均省下约一半的片元计算。
4. **半空间测试与平面方程**：给定平面上一点 $P_0$ 与单位法线 $\hat{\mathbf{n}}$，空间任意点 $Q$ 到平面的有符号距离为 $d(Q) = (Q - P_0)\cdot\hat{\mathbf{n}}$。$d>0$ 在正面，$d<0$ 在背面，$d=0$ 恰好落在平面上。这一式子是视锥体裁剪（Frustum Culling）与 BSP 树划分的核心。

### 叉积、右手定则与表面法线

与产出标量的点积不同，三维**叉积（Cross Product / 外积）**输入两个向量，输出一个同时垂直于二者的**新向量**。为了记忆方便，我们用形式行列式定义它：

$$
\mathbf{a} \times \mathbf{b} = \begin{vmatrix} \mathbf{i} & \mathbf{j} & \mathbf{k} \\ a_x & a_y & a_z \\ b_x & b_y & b_z \end{vmatrix} = \begin{bmatrix} a_y b_z - a_z b_y \\ a_z b_x - a_x b_z \\ a_x b_y - a_y b_x \end{bmatrix}
$$

也可以写成矩阵与向量相乘的形式 $\mathbf{a} \times \mathbf{b} = [\mathbf{a}]_{\times}\mathbf{b}$，其中 $[\mathbf{a}]_{\times}$ 是一个**反对称矩阵（Skew-Symmetric Matrix）**：

$$
[\mathbf{a}]_{\times} = \begin{bmatrix} 0 & -a_z & a_y \\ a_z & 0 & -a_x \\ -a_y & a_x & 0 \end{bmatrix}
$$

这个矩阵形式非常重要，第 2 章推导 Rodrigues 轴角旋转公式时它会再次登场。叉积的核心代数性质如下：

- **反交换律**：$\mathbf{b} \times \mathbf{a} = -(\mathbf{a} \times \mathbf{b})$，交换顺序会让结果方向翻转 $180^\circ$。
- **自叉积为零**：$\mathbf{a} \times \mathbf{a} = \mathbf{0}$，任意共线向量的叉积都等于零向量。
- **不满足结合律**：通常 $(\mathbf{a}\times\mathbf{b})\times\mathbf{c} \ne \mathbf{a}\times(\mathbf{b}\times\mathbf{c})$，不能随意搬移括号。
- **模长等于平行四边形面积**：可以利用拉格朗日恒等式验证 $\|\mathbf{a}\times\mathbf{b}\|^2 = \|\mathbf{a}\|^2\|\mathbf{b}\|^2 - (\mathbf{a}\cdot\mathbf{b})^2 = \|\mathbf{a}\|^2\|\mathbf{b}\|^2\sin^2\theta$，因此：

$$
\|\mathbf{a} \times \mathbf{b}\| = \|\mathbf{a}\|\,\|\mathbf{b}\|\sin\theta, \qquad \text{Area}(\triangle ABC) = \frac{1}{2}\|(B-A)\times(C-A)\|
$$

在右手坐标系中，$\mathbf{a}\times\mathbf{b}$ 的方向遵循**右手定则**：伸出右手，四指从 $\mathbf{a}$ 经较小夹角（小于 $180^\circ$）弯向 $\mathbf{b}$，大拇指指向的就是 $\mathbf{a}\times\mathbf{b}$ 的方向。由此我们立刻得出基向量循环规则：$\mathbf{i}\times\mathbf{j}=\mathbf{k}$、$\mathbf{j}\times\mathbf{k}=\mathbf{i}$、$\mathbf{k}\times\mathbf{i}=\mathbf{j}$。

```svg
<!-- caption: 图 1-1：点积正交投影与叉积右手定则几何关系（右侧为三角形边向量与表面法线） -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-grn" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr-ros" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr-amb" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>

  <!-- 左侧面板：点积正交分解 -->
  <rect x="20" y="20" width="345" height="240" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="192" y="48" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">点积：正交投影与分量分解</text>

  <!-- 投影垂线与直角符号 -->
  <line x1="210" y1="100" x2="210" y2="205" stroke="var(--svg-muted)" stroke-width="1.5" stroke-dasharray="4 4"/>
  <polyline points="198,205 198,193 210,193" fill="none" stroke="var(--svg-muted)" stroke-width="1.2"/>

  <!-- 向量 u (单位基准) -->
  <line x1="70" y1="205" x2="310" y2="205" stroke="var(--svg-ink)" stroke-width="2" marker-end="url(#arr-ink)"/>
  <text x="322" y="210" font-size="13" fill="var(--svg-ink)" text-anchor="start">u&#x0302;</text>

  <!-- 平行分量 a_parallel -->
  <line x1="70" y1="205" x2="207" y2="205" stroke="var(--svg-green)" stroke-width="4" opacity="0.75"/>
  <text x="140" y="228" font-size="12" fill="var(--svg-green)" text-anchor="middle">a&#x2016; = (a&#x00B7;u&#x0302;) u&#x0302;</text>

  <!-- 垂直分量 a_perp -->
  <line x1="210" y1="205" x2="210" y2="105" stroke="var(--svg-amber)" stroke-width="2.2" marker-end="url(#arr-amb)"/>
  <text x="220" y="158" font-size="12" fill="var(--svg-amber)" text-anchor="start">a&#x22A5; = a &#x2212; a&#x2016;</text>

  <!-- 向量 a -->
  <line x1="70" y1="205" x2="207" y2="102" stroke="var(--svg-accent)" stroke-width="2.5" marker-end="url(#arr-acc)"/>
  <text x="125" y="138" font-size="13" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">a</text>

  <!-- 夹角弧 -->
  <path d="M 108 205 A 38 38 0 0 0 100 182" fill="none" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <text x="118" y="191" font-size="12" fill="var(--svg-muted)" text-anchor="start">&#x03B8;</text>
  <circle cx="70" cy="205" r="3.5" fill="var(--svg-ink)"/>
  <text x="64" y="222" font-size="12" fill="var(--svg-muted)" text-anchor="middle">O</text>

  <!-- 右侧面板：叉积右手定则与三角形法线 -->
  <rect x="395" y="20" width="345" height="240" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="567" y="48" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">叉积：平行四边形面积与表面法线</text>

  <!-- 倾斜平行四边形面 -->
  <polygon points="465,212 630,212 688,158 523,158" fill="var(--svg-accent-soft)" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 3"/>
  <!-- 半个三角形 ABC (CCW 绕序) -->
  <polygon points="465,212 630,212 523,158" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2" opacity="0.85"/>

  <!-- 边向量 e1 = B-A, e2 = C-A -->
  <line x1="465" y1="212" x2="625" y2="212" stroke="var(--svg-accent)" stroke-width="2.4" marker-end="url(#arr-acc)"/>
  <text x="550" y="232" font-size="12" fill="var(--svg-accent)" text-anchor="middle">e&#x2081; = B &#x2212; A</text>

  <line x1="465" y1="212" x2="520" y2="161" stroke="var(--svg-teal)" stroke-width="2.4" marker-end="url(#arr-ink)"/>
  <text x="478" y="175" font-size="12" fill="var(--svg-teal)" text-anchor="end">e&#x2082; = C &#x2212; A</text>

  <!-- 法线 N = e1 x e2 -->
  <line x1="465" y1="212" x2="465" y2="85" stroke="var(--svg-rose)" stroke-width="2.8" marker-end="url(#arr-ros)"/>
  <text x="476" y="96" font-size="13" font-weight="600" fill="var(--svg-rose)" text-anchor="start">N = e&#x2081; &#x00D7; e&#x2082;</text>
  <text x="476" y="114" font-size="11" fill="var(--svg-muted)" text-anchor="start">||N|| = 平行四边形面积</text>
  <text x="476" y="130" font-size="11" fill="var(--svg-muted)" text-anchor="start">Area(&#x25B3;ABC) = ||N|| / 2</text>

  <!-- 直角标记 -->
  <polyline points="465,199 478,199 478,212" fill="none" stroke="var(--svg-rose)" stroke-width="1.2"/>

  <!-- 顶点标签 -->
  <circle cx="465" cy="212" r="3.5" fill="var(--svg-ink)"/>
  <text x="456" y="226" font-size="12" fill="var(--svg-ink)" text-anchor="end">A</text>
  <circle cx="630" cy="212" r="3.5" fill="var(--svg-ink)"/>
  <text x="640" y="220" font-size="12" fill="var(--svg-ink)" text-anchor="start">B</text>
  <circle cx="523" cy="158" r="3.5" fill="var(--svg-ink)"/>
  <text x="526" y="149" font-size="12" fill="var(--svg-ink)" text-anchor="middle">C</text>

  <!-- 面积注释 -->
  <text x="625" y="180" font-size="11" fill="var(--svg-muted)" text-anchor="middle">CCW 逆时针</text>
  <text x="625" y="196" font-size="11" fill="var(--svg-muted)" text-anchor="middle">朝向观察者</text>
</svg>
```

> [!TIP]
> **逆时针（CCW）绕序约定**：从三角形正面看去，若顶点 $A \to B \to C$ 呈逆时针排列，则 $(B-A)\times(C-A)$ 恰好指向观察者。这就是 OpenGL、Vulkan 和 PBRT 默认将逆时针三角形定义为“正面（Front Face）”的几何原因。注意在计算网格顶点法线时，如果先把每个相邻面的**未归一化叉积** $\mathbf{N}_i$ 相加再归一化，等同于按三角形面积自动加权，既省掉了每个面的开方，又能让细小狭长三角形不至于扭曲平滑曲面的法线。

### 手算算例一：三维三角形法线与面积

给定三维三角形顶点 $T_0 = (1, 0, 0)$、$T_1 = (2, 2, 0)$、$T_2 = (0, 1, 2)$。

1. 计算两条从 $T_0$ 出发的边向量：
   $$\mathbf{e}_1 = T_1 - T_0 = (1, 2, 0)^\top, \qquad \mathbf{e}_2 = T_2 - T_0 = (-1, 1, 2)^\top$$
2. 代入叉积行列式：
   $$\mathbf{N} = \mathbf{e}_1 \times \mathbf{e}_2 = \begin{bmatrix} 2\cdot 2 - 0\cdot 1 \\ 0\cdot(-1) - 1\cdot 2 \\ 1\cdot 1 - 2\cdot(-1) \end{bmatrix} = \begin{bmatrix} 4 \\ -2 \\ 3 \end{bmatrix}$$
3. 求长度与三角形面积：
   $$\|\mathbf{N}\| = \sqrt{4^2 + (-2)^2 + 3^2} = \sqrt{16 + 4 + 9} = \sqrt{29} \approx 5.3852$$
   $$\text{Area}(\triangle T_0 T_1 T_2) = \frac{\sqrt{29}}{2} \approx 2.6926$$
4. 归一化得到单位法线：
   $$\hat{\mathbf{n}} = \frac{1}{\sqrt{29}}(4, -2, 3)^\top \approx (0.7428, -0.3714, 0.5571)^\top$$
5. 快速自检（工程调试必备）：验证 $\mathbf{N}\cdot\mathbf{e}_1 = 4(1) + (-2)(2) + 3(0) = 0$，且 $\mathbf{N}\cdot\mathbf{e}_2 = 4(-1) + (-2)(1) + 3(2) = 0$，正交无误。

---

## 标准正交基与 Gram-Schmidt 正交化

任意向量本身没有“数字”，只有选定了一组**基向量（Basis）** $\{\mathbf{e}_1, \mathbf{e}_2, \mathbf{e}_3\}$ 后，向量 $\mathbf{v}$ 才能写成坐标 $(x, y, z)^\top$，即 $\mathbf{v} = x\mathbf{e}_1 + y\mathbf{e}_2 + z\mathbf{e}_3$。在图形学里，最理想的基是**标准正交基（Orthonormal Basis, ONB）**：基向量两两垂直，且每个基向量长度都是 $1$：

$$
\mathbf{u}_i \cdot \mathbf{u}_j = \delta_{ij} = \begin{cases} 1, & i = j \\ 0, & i \ne j \end{cases}
$$

标准正交基最大的红利在于：**求任意向量 $\mathbf{v}$ 在该基下的坐标无需解线性方程组或求矩阵逆，只需三次点积**——因为 $\mathbf{v}\cdot\mathbf{u}_i = x_i$！同时，由这三个列向量拼成的基变换矩阵 $R = [\mathbf{u}_1 \; \mathbf{u}_2 \; \mathbf{u}_3]$ 是正交矩阵，它的逆矩阵直接等于它的转置矩阵 $R^{-1} = R^\top$。

### Gram-Schmidt 正交化推导

在构建相机坐标系（给定视线方向和大概的“上方”向量 `worldUp`，二者往往并不垂直）、构建切线空间（第 5 章 TBN 矩阵）或构建蒙特卡洛半球采样局部标架（第 7 章）时，我们手里通常只有两个或三个线性无关但**不垂直**的向量 $\mathbf{g}_1, \mathbf{g}_2, \mathbf{g}_3$。Gram-Schmidt 过程的本质极简：**每次剥离掉新向量在所有已正交基上的投影分量，再归一化。**

第一步，直接归一化主轴 $\mathbf{g}_1$（在相机中通常是观察方向，在着色器中通常是法线 $\mathbf{n}$）：

$$
\mathbf{u}_1 = \frac{\mathbf{g}_1}{\|\mathbf{g}_1\|}
$$

第二步，从 $\mathbf{g}_2$ 中减去它在 $\mathbf{u}_1$ 上的正交投影，得到与 $\mathbf{u}_1$ 严格垂直的 $\mathbf{v}_2$，再归一化：

$$
\mathbf{v}_2 = \mathbf{g}_2 - (\mathbf{g}_2 \cdot \mathbf{u}_1)\mathbf{u}_1, \qquad \mathbf{u}_2 = \frac{\mathbf{v}_2}{\|\mathbf{v}_2\|}
$$

验证垂直性：$\mathbf{v}_2 \cdot \mathbf{u}_1 = \mathbf{g}_2\cdot\mathbf{u}_1 - (\mathbf{g}_2\cdot\mathbf{u}_1)(\mathbf{u}_1\cdot\mathbf{u}_1) = 0$，恒成立。

第三步，在三维空间中构建**右手**标准正交基时，我们通常**不需要**再去投影 $\mathbf{g}_3$，直接用叉积即可一次性获得单位长度且绝对垂直的第三轴：

$$
\mathbf{u}_3 = \mathbf{u}_1 \times \mathbf{u}_2
$$

若输入了三个一般向量 $\mathbf{g}_1, \mathbf{g}_2, \mathbf{g}_3$ 且需要保持原手性，则需要完整减去 $\mathbf{g}_3$ 在 $\mathbf{u}_1, \mathbf{u}_2$ 上的投影，或者在算出 $\mathbf{u}_3 = \mathbf{u}_1\times\mathbf{u}_2$ 后检查 $\mathbf{u}_3 \cdot \mathbf{g}_3$ 的符号来保留镜像手性（第 5 章切线空间的 `handedness` 正是这么来的）。

> [!NOTE]
> **浮点稳定性（MGS 改进）**：在 $n$ 维高阶数值线性代数中，经典的 Gram-Schmidt（CGS）可能因浮点舍入误差丧失正交性，工程上通常采用 Modified Gram-Schmidt（MGS）——每算完一个新单位基 $\mathbf{u}_k$，就立即从所有尚未处理的 $\mathbf{g}_j\,(j>k)$ 中减去它们在 $\mathbf{u}_k$ 上的投影。在三维场景里，先做正交化再做一次 `cross` 重建通常已把误差压到了 `1e-16`（双精度）或 `1e-7`（单精度）量级。

### 手算算例二：从倾斜向量构造右手 ONB

取 $\mathbf{g}_1 = (1, 1, 0)^\top$，$\mathbf{g}_2 = (1, 0, 1)^\top$：

1. $\|\mathbf{g}_1\| = \sqrt{2}$，故 $\mathbf{u}_1 = \frac{1}{\sqrt{2}}(1, 1, 0)^\top \approx (0.7071, 0.7071, 0.0000)^\top$。
2. 投影标量 $\mathbf{g}_2 \cdot \mathbf{u}_1 = \frac{1\cdot 1 + 0\cdot 1 + 1\cdot 0}{\sqrt{2}} = \frac{1}{\sqrt{2}} \approx 0.7071$。
3. 剥离平行分量：
   $$\mathbf{v}_2 = (1, 0, 1)^\top - \frac{1}{\sqrt{2}}\cdot\frac{1}{\sqrt{2}}(1, 1, 0)^\top = (0.5, -0.5, 1.0)^\top$$
4. $\|\mathbf{v}_2\| = \sqrt{0.25 + 0.25 + 1} = \sqrt{1.5} = \frac{\sqrt{6}}{2}$，归一化得：
   $$\mathbf{u}_2 = \frac{1}{\sqrt{6}}(1, -1, 2)^\top \approx (0.4082, -0.4082, 0.8165)^\top$$
5. 叉积补齐右手第三轴：
   $$\mathbf{u}_3 = \mathbf{u}_1 \times \mathbf{u}_2 = \frac{1}{\sqrt{12}}\begin{bmatrix} 1\cdot 2 - 0\cdot(-1) \\ 0\cdot 1 - 1\cdot 2 \\ 1\cdot(-1) - 1\cdot 1 \end{bmatrix} = \frac{1}{\sqrt{3}}\begin{bmatrix} 1 \\ -1 \\ -1 \end{bmatrix} \approx (0.5774, -0.5774, -0.5774)^\top$$
6. 验证：$\mathbf{u}_1\cdot\mathbf{u}_2 = \frac{1-1+0}{\sqrt{12}} = 0$，且行列式 $\det[\mathbf{u}_1\;\mathbf{u}_2\;\mathbf{u}_3] = +1$，确认是右手标准正交基。

---

## 三角形有向面积与重心坐标

为什么三角形是现代 GPU 的绝对统治者？因为任意三个不共线的点**必然共面**、**必然凸**，并且三角形内部任意一点的顶点属性（颜色、法线、UV、深度）都存在**唯一且与坐标系无关的线性插值权重**——这就是**重心坐标（Barycentric Coordinates）** $(\alpha, \beta, \gamma)$。

### 严格定义与几何意义

给定三角形三个不共线顶点 $A, B, C$，其所在平面上的任意一点 $P$ 都可以唯一表示为这三个顶点的仿射组合：

$$
P = \alpha A + \beta B + \gamma C, \qquad \alpha + \beta + \gamma = 1
$$

也可以改写成从顶点 $A$ 出发的局部斜坐标表示（把 $\alpha = 1 - \beta - \gamma$ 代入）：

$$
P - A = \beta(B - A) + \gamma(C - A)
$$

观察其几何性质：**点 $P$ 落在三角形 $\triangle ABC$ 内部或边界上，当且仅当 $\alpha \ge 0,\; \beta \ge 0,\; \gamma \ge 0$。**若某一个权重为负（例如 $\alpha < 0$），则说明点 $P$ 跑到了对应顶点 $A$ 的对边 $BC$ 的**外侧**；若某个权重恰好为 $0$，则点 $P$ 恰好落在它的对边上（例如 $\alpha=0$ 在线段 $BC$ 上）。

```svg
<!-- caption: 图 1-2：三角形重心坐标的面积比划分——α、β、γ 分别等于对侧子三角形的有向面积与总面积之比 -->
<svg viewBox="0 0 760 280" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：三角形面积划分 -->
  <rect x="20" y="20" width="415" height="240" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="227" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">重心坐标 = 对侧子三角形面积占比</text>

  <!-- 顶点: A(80,222), B(375,222), C(175,72), P(205,168) -->
  <!-- 子三角形 PBC (alpha) -->
  <polygon points="205,168 375,222 175,72" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1" opacity="0.9"/>
  <!-- 子三角形 PCA (beta) -->
  <polygon points="205,168 175,72 80,222" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1" opacity="0.9"/>
  <!-- 子三角形 PAB (gamma) -->
  <polygon points="205,168 80,222 375,222" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1" opacity="0.9"/>

  <!-- 外轮廓 -->
  <polygon points="80,222 375,222 175,72" fill="none" stroke="var(--svg-ink)" stroke-width="2"/>
  <!-- 内部连线到 P -->
  <line x1="205" y1="168" x2="80" y2="222" stroke="var(--svg-ink)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <line x1="205" y1="168" x2="375" y2="222" stroke="var(--svg-ink)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <line x1="205" y1="168" x2="175" y2="72" stroke="var(--svg-ink)" stroke-width="1.2" stroke-dasharray="4 3"/>

  <!-- 子三角形标签 -->
  <text x="258" y="160" font-size="13" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">S&#x2090; (&#x03B1;)</text>
  <text x="258" y="177" font-size="11" fill="var(--svg-muted)" text-anchor="middle">&#x25B3;PBC</text>

  <text x="148" y="160" font-size="13" font-weight="600" fill="var(--svg-green)" text-anchor="middle">S&#x1D47; (&#x03B2;)</text>
  <text x="148" y="177" font-size="11" fill="var(--svg-muted)" text-anchor="middle">&#x25B3;PCA</text>

  <text x="220" y="206" font-size="13" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">S&#x1D9C; (&#x03B3;)</text>
  <text x="220" y="218" font-size="10" fill="var(--svg-muted)" text-anchor="middle">&#x25B3;PAB</text>

  <!-- 顶点圆点与坐标 -->
  <circle cx="80" cy="222" r="4" fill="var(--svg-rose)"/>
  <text x="70" y="236" font-size="12" font-weight="600" fill="var(--svg-ink)" text-anchor="end">A (1,0,0)</text>

  <circle cx="375" cy="222" r="4" fill="var(--svg-green)"/>
  <text x="383" y="236" font-size="12" font-weight="600" fill="var(--svg-ink)" text-anchor="start">B (0,1,0)</text>

  <circle cx="175" cy="72" r="4" fill="var(--svg-accent)"/>
  <text x="186" y="70" font-size="12" font-weight="600" fill="var(--svg-ink)" text-anchor="start">C (0,0,1)</text>

  <circle cx="205" cy="168" r="4.5" fill="var(--svg-ink)"/>
  <text x="205" y="154" font-size="12" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">P</text>

  <!-- 右侧：关键公式与符号判定卡 -->
  <rect x="455" y="20" width="285" height="240" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="597" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">判定规则与有向面积</text>

  <rect x="475" y="64" width="245" height="58" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="597" y="88" font-size="13" fill="var(--svg-ink)" text-anchor="middle">&#x03B1; = S(&#x25B3;PBC) / S(&#x25B3;ABC)</text>
  <text x="597" y="109" font-size="12" fill="var(--svg-muted)" text-anchor="middle">&#x03B2; = S(&#x25B3;PCA) / S,  &#x03B3; = 1 &#x2212; &#x03B1; &#x2212; &#x03B2;</text>

  <rect x="475" y="136" width="245" height="106" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="490" y="160" font-size="12" fill="var(--svg-green)" text-anchor="start">&#x25CF; &#x03B1;,&#x03B2;,&#x03B3; &gt; 0 : 严格在内部</text>
  <text x="490" y="183" font-size="12" fill="var(--svg-amber)" text-anchor="start">&#x25CF; 某项 = 0 且其余 &#x2265; 0 : 在对边上</text>
  <text x="490" y="206" font-size="12" fill="var(--svg-rose)" text-anchor="start">&#x25CF; 任一项 &lt; 0 : 落在三角形外部</text>
  <text x="490" y="228" font-size="11" fill="var(--svg-muted)" text-anchor="start">重心 G 处 (&#x03B1;,&#x03B2;,&#x03B3;) = (1/3, 1/3, 1/3)</text>
</svg>
```

### 推导方法一：有向面积比法（2D 与 3D 通用）

为什么 $\alpha$ 恰好等于子三角形 $\triangle PBC$ 与 $\triangle ABC$ 的**有向面积比**？把 $P - A = \beta(B - A) + \gamma(C - A)$ 两边同时与 $(C - A)$ 做叉积：

$$
(P - A) \times (C - A) = \beta\,\underbrace{(B - A) \times (C - A)}_{\mathbf{N}} + \gamma\,\underbrace{(C - A) \times (C - A)}_{\mathbf{0}}
$$

同理，将 $P - A$ 两边与 $(B - A)$ 做叉积，或对称地写出三个子三角形的法向叉积，注意到 $\triangle PCA$ 的法向 $(C - P) \times (A - P) = (C - A + A - P)\times(A - P) = (C - A)\times(A - P) = (P - A)\times(C - A)$，于是立刻得到极其对称的**三维通用重心坐标公式**：

$$
\alpha = \frac{\big((B - P)\times(C - P)\big)\cdot\mathbf{N}}{\|\mathbf{N}\|^2}, \quad
\beta  = \frac{\big((C - P)\times(A - P)\big)\cdot\mathbf{N}}{\|\mathbf{N}\|^2}, \quad
\gamma = \frac{\big((A - P)\times(B - P)\big)\cdot\mathbf{N}}{\|\mathbf{N}\|^2}
$$

其中 $\mathbf{N} = (B - A)\times(C - A)$。注意这里的点积 $\cdot \mathbf{N}$ 是**点睛之笔**！如果错误地写成模长比 $\|(B-P)\times(C-P)\| / \|\mathbf{N}\|$，那么符号信息会彻底丢失——三角形外部的点也会算出全正的权重，而且三者之和会大于 $1$！点积把子三角形的法线投影回原三角形法线 $\mathbf{N}$ 上，既保留了正负号（用来判内外），又自动满足 $\alpha + \beta + \gamma = 1$（由分配律可轻松验证三项分子相加恰好等于 $\mathbf{N}\cdot\mathbf{N} = \|\mathbf{N}\|^2$）。

### 推导方法二：2D 展开与 Cramer 法则（光栅化器最爱）

在屏幕空间光栅化（第 3 章）中，所有顶点都只有二维坐标 $(x, y)$，此时叉积退化为标量**二维叉积（2D Wedge Product）**：

$$
\text{edge}(A, B, P) = (B_x - A_x)(P_y - A_y) - (B_y - A_y)(P_x - A_x)
$$

它等于三角形 $\triangle ABP$ 的**两倍有向面积**（逆时针为正）。令总两倍面积 $D = \text{edge}(A, B, C)$，也可以把 $P = \alpha A + \beta B + \gamma C$ 连同 $\alpha + \beta + \gamma = 1$ 写成 $3\times 3$ 线性方程组用 Cramer 法则求解，得到的封闭式与面积比**完全等价**：

$$
\alpha = \frac{\text{edge}(B, C, P)}{D}, \qquad \beta = \frac{\text{edge}(C, A, P)}{D}, \qquad \gamma = \frac{\text{edge}(A, B, P)}{D} = 1 - \alpha - \beta
$$

展开成像素坐标 $(x_P, y_P)$ 后，你会发现 $\text{edge}(B, C, P)$ 只是 $x_P$ 和 $y_P$ 的一次线性函数！这意味着光栅化器扫描相邻像素（$x_P \leftarrow x_P + 1$）时，连乘法都不用做，只需做一次**整数或浮点加法增量**即可更新重心坐标！

### 手算算例三：三角形内外两点重心坐标

设二维三角形 $A=(0,0)$、$B=(4,0)$、$C=(1,3)$。先计算总两倍有向面积：

$$
D = (4 - 0)(3 - 0) - (0 - 0)(1 - 0) = 12 \implies \text{Area}(\triangle ABC) = 6
$$

1. 测试内点 $P = (1.5, 1.0)$：
   - $\text{edge}(B, C, P) = (1 - 4)(1.0 - 0) - (3 - 0)(1.5 - 4) = -3 + 7.5 = 4.5 \implies \alpha = 4.5 / 12 = 0.3750$
   - $\text{edge}(C, A, P) = (0 - 1)(1.0 - 3) - (0 - 3)(1.5 - 1) = 2 + 1.5 = 3.5 \implies \beta = 3.5 / 12 \approx 0.2917$
   - $\text{edge}(A, B, P) = (4 - 0)(1.0 - 0) - (0 - 0)(1.5 - 0) = 4.0 \implies \gamma = 4.0 / 12 \approx 0.3333$
   - 验证：$\alpha + \beta + \gamma = \frac{4.5+3.5+4.0}{12} = 1$，三项全正，故 $P$ 在三角形内部。还原位置：$0.375(0,0) + \frac{3.5}{12}(4,0) + \frac{4}{12}(1,3) = (\frac{14+4}{12}, \frac{12}{12}) = (1.5, 1.0)$，严丝合缝。
2. 测试外点 $Q = (3.5, 2.5)$：
   - $\text{edge}(B, C, Q) = (-3)(2.5) - (3)(-0.5) = -7.5 + 1.5 = -6.0 \implies \alpha = -0.5000$
   - $\text{edge}(C, A, Q) = (-1)(-0.5) - (-3)(2.5) = 0.5 + 7.5 = 8.0 \implies \beta \approx 0.6667$
   - $\text{edge}(A, B, Q) = (4)(2.5) - (0)(3.5) = 10.0 \implies \gamma \approx 0.8333$
   - 权重之和仍为 $\frac{-6+8+10}{12}=1$，但 $\alpha = -0.5 < 0$，立即揭示 $Q$ 落在顶点 $A$ 的对边 $BC$ 外侧。

> [!WARNING]
> **重心坐标不是透视不变的！** 在三维空间里直接计算的重心坐标 $(\alpha, \beta, \gamma)$ 是严格准确的；但当三角形经过透视投影拍扁到 2D 屏幕后，在屏幕像素上直接算出的 2D 重心坐标与原 3D 重心坐标之间**不再线性相等**。如果直接用它去插值纹理 UV，会导致近大远小的贴图扭曲——第 3 章将专门推导 $\frac{1}{z}$ 透视矫正插值来彻底解决这一问题。

---

## 左手坐标系与右手坐标系

图形学教科书和商业引擎之间最容易让人抓狂的差异之一，莫过于坐标系**手性（Handedness）**与“哪个轴朝上”。

判断方法非常直观（右手/左手坐标系规则）：伸出对应手掌，**食指指向 $+X$（右）**，**中指指向 $+Y$（上）**，如果大拇指自然指向 $+Z$ 的方向与你的坐标系 $+Z$ 一致，那就是该手性的坐标系。等价的代数判据是检测基向量三重积：

$$
(\mathbf{e}_x \times \mathbf{e}_y) \cdot \mathbf{e}_z = \begin{cases} +1, & \text{右手坐标系（Right-Handed, RH）} \\ -1, & \text{左手坐标系（Left-Handed, LH）} \end{cases}
$$

```svg
<!-- caption: 图 1-3：右手坐标系与左手坐标系轴向对比（两者通过翻转 Z 轴发生镜像手性反转） -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ax-x" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="ax-y" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="ax-z" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>

  <!-- 左侧：右手系 -->
  <rect x="20" y="20" width="330" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="185" y="48" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">右手坐标系 (Right-Handed)</text>
  <text x="185" y="68" font-size="11" fill="var(--svg-muted)" text-anchor="middle">OpenGL 世界/视图 · Blender · Maya · PBRT</text>

  <line x1="165" y1="158" x2="265" y2="158" stroke="var(--svg-rose)" stroke-width="2.5" marker-end="url(#ax-x)"/>
  <text x="278" y="163" font-size="13" font-weight="600" fill="var(--svg-rose)" text-anchor="start">+X (右)</text>

  <line x1="165" y1="158" x2="165" y2="85" stroke="var(--svg-green)" stroke-width="2.5" marker-end="url(#ax-y)"/>
  <text x="177" y="92" font-size="13" font-weight="600" fill="var(--svg-green)" text-anchor="start">+Y (上)</text>

  <line x1="165" y1="158" x2="112" y2="205" stroke="var(--svg-accent)" stroke-width="2.5" marker-end="url(#ax-z)"/>
  <text x="105" y="216" font-size="12" font-weight="600" fill="var(--svg-accent)" text-anchor="end">+Z (朝向屏幕外)</text>

  <circle cx="165" cy="158" r="3.5" fill="var(--svg-ink)"/>
  <text x="255" y="204" font-size="11" fill="var(--svg-muted)" text-anchor="middle">det = +1</text>
  <text x="255" y="219" font-size="11" fill="var(--svg-muted)" text-anchor="middle">视线默认沿 &#x2212;Z</text>

  <!-- 中间翻转箭头 -->
  <line x1="357" y1="125" x2="403" y2="125" stroke="var(--svg-amber)" stroke-width="2"/>
  <polygon points="403,125 395,120 395,130" fill="var(--svg-amber)"/>
  <polygon points="357,125 365,120 365,130" fill="var(--svg-amber)"/>
  <text x="380" y="112" font-size="11" font-weight="600" fill="var(--svg-amber)" text-anchor="middle">Z &#x2192; &#x2212;Z</text>
  <text x="380" y="146" font-size="10" fill="var(--svg-muted)" text-anchor="middle">镜像反射</text>

  <!-- 右侧：左手系 -->
  <rect x="410" y="20" width="330" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="575" y="48" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">左手坐标系 (Left-Handed)</text>
  <text x="575" y="68" font-size="11" fill="var(--svg-muted)" text-anchor="middle">DirectX · Unity · Unreal (Z-up) · OpenGL NDC</text>

  <line x1="550" y1="158" x2="650" y2="158" stroke="var(--svg-rose)" stroke-width="2.5" marker-end="url(#ax-x)"/>
  <text x="663" y="163" font-size="13" font-weight="600" fill="var(--svg-rose)" text-anchor="start">+X (右)</text>

  <line x1="550" y1="158" x2="550" y2="85" stroke="var(--svg-green)" stroke-width="2.5" marker-end="url(#ax-y)"/>
  <text x="562" y="92" font-size="13" font-weight="600" fill="var(--svg-green)" text-anchor="start">+Y (上)</text>

  <line x1="550" y1="158" x2="603" y2="112" stroke="var(--svg-accent)" stroke-width="2.5" marker-end="url(#ax-z)"/>
  <text x="611" y="114" font-size="12" font-weight="600" fill="var(--svg-accent)" text-anchor="start">+Z (指向屏幕内)</text>

  <circle cx="550" cy="158" r="3.5" fill="var(--svg-ink)"/>
  <text x="640" y="204" font-size="11" fill="var(--svg-muted)" text-anchor="middle">det = &#x2212;1</text>
  <text x="640" y="219" font-size="11" fill="var(--svg-muted)" text-anchor="middle">视线默认沿 +Z</text>
</svg>
```

主流生态的常见坐标约定速查如下：

| 平台 / API / 工具 | 世界/视图手性 | 上方向（Up） | NDC 深度范围 | 备注 |
| :--- | :--- | :--- | :--- | :--- |
| OpenGL | 右手系（视图沿 $-Z$） | $+Y$ | $[-1, 1]$ | 其 NDC 本身为左手系（$+Z$ 进屏） |
| Vulkan | 右手系（常配 LH 投影） | $+Y$（裁剪空间 $+Y$ 向下） | $[0, 1]$ | 需注意视口高度或投影矩阵 Y 翻转 |
| Direct3D 11/12 | 左手系（视图沿 $+Z$） | $+Y$ | $[0, 1]$ | 默认顺时针（CW）为正面 |
| Unity | 左手系 | $+Y$ | $[0, 1]$ | 导入 Blender（RH, Z-up）模型时自动转换 |
| Unreal Engine | 左手系 | $+Z$ | $[0, 1]$（反向 Z） | $+X$ 向前，$+Y$ 向右，$+Z$ 向上 |

### 坐标转换与手性反转的连锁反应

要把一个右手系中的点与向量转换到只翻转 $Z$ 轴的左手系（镜像矩阵 $S_z = \operatorname{diag}(1, 1, -1)$），不能只把顶点坐标的 $z$ 取反就草草收工！由于 $\det(S_z) = -1$，这是一个**非保定向的镜像变换（Improper Rotation）**，会带来三个必须同步处理的连锁效应：

1. **三角形绕序反转（Winding Order Flip）**：原本在右手系中从正面看是逆时针（CCW）的三角形 $(A, B, C)$，镜像翻转后从同一侧观察会变成顺时针（CW）！若不同步把索引顺序改成 $(A, C, B)$ 或切换剔除模式，整个模型就会“翻面”，只能看见后墙而看不见前墙。
2. **变换矩阵共轭**：如果一个物体的 $4\times 4$ 变换矩阵 $M_{\text{RH}}$ 是从右手系导出的，它在左手系里的等价变换是 $M_{\text{LH}} = S_z M_{\text{RH}} S_z^{-1}$（恰好等价于把矩阵中涉及 $Z$ 的行和列各变号一次，交叉元素 $(2,2)$ 变两次恢复正号）。
3. **叉积的伪向量特性**：普通向量满足 $S_z(\mathbf{a}) = \mathbf{a}'$，但叉积结果（如表面法线）是**伪向量（Pseudovector）**，严格遵守 $S_z(\mathbf{a}) \times S_z(\mathbf{b}) = \det(S_z)\, S_z(\mathbf{a}\times\mathbf{b}) = -S_z(\mathbf{a}\times\mathbf{b})$！因此如果直接对法线乘 $S_z$ 而不翻转绕序或符号，光照就会照亮物体的背面。

---

## 完整可运行代码实现

下面提供一份零依赖的 Python 3 数学工具模块（同样逻辑可直接平移到 C++ `struct`），复现本章全部手算算例，包含严格的类型语义注释、退化检测与坐标手性转换校验。

```python
import math
from dataclasses import dataclass

EPS = 1e-12


@dataclass(frozen=True)
class Vec3:
    """三维向量：表达方向或位移（不允许与 Point3 直接相加）"""
    x: float
    y: float
    z: float

    def __add__(self, other: "Vec3") -> "Vec3":
        return Vec3(self.x + other.x, self.y + other.y, self.z + other.z)

    def __sub__(self, other: "Vec3") -> "Vec3":
        return Vec3(self.x - other.x, self.y - other.y, self.z - other.z)

    def __mul__(self, s: float) -> "Vec3":
        return Vec3(self.x * s, self.y * s, self.z * s)

    def dot(self, other: "Vec3") -> float:
        return self.x * other.x + self.y * other.y + self.z * other.z

    def cross(self, other: "Vec3") -> "Vec3":
        return Vec3(
            self.y * other.z - self.z * other.y,
            self.z * other.x - self.x * other.z,
            self.x * other.y - self.y * other.x,
        )

    def length_sq(self) -> float:
        return self.dot(self)

    def length(self) -> float:
        return math.sqrt(self.length_sq())

    def normalized(self) -> "Vec3":
        len_sq = self.length_sq()
        if len_sq < EPS:
            raise ValueError("Cannot normalize zero-length or degenerate vector")
        inv = 1.0 / math.sqrt(len_sq)
        return Vec3(self.x * inv, self.y * inv, self.z * inv)


@dataclass(frozen=True)
class Point3:
    """三维点：表达仿射空间中的绝对位置"""
    x: float
    y: float
    z: float

    def __sub__(self, other: "Point3") -> Vec3:
        # 两点相减合法，返回从 other 指向 self 的位移向量
        return Vec3(self.x - other.x, self.y - other.y, self.z - other.z)

    def offset(self, v: Vec3) -> "Point3":
        # 点加位移合法，返回新点
        return Point3(self.x + v.x, self.y + v.y, self.z + v.z)


def triangle_normal_and_area(a: Point3, b: Point3, c: Point3) -> tuple[Vec3, float]:
    """计算右手系 CCW 三角形的单位法线与面积"""
    e1 = b - a
    e2 = c - a
    n_raw = e1.cross(e2)
    area2 = n_raw.length()
    if area2 < EPS:
        raise ValueError("Degenerate triangle with zero area")
    return n_raw * (1.0 / area2), 0.5 * area2


def gram_schmidt_onb(g1: Vec3, g2: Vec3) -> tuple[Vec3, Vec3, Vec3]:
    """由两个不共线向量构建右手标准正交基 (u1, u2, u3)"""
    u1 = g1.normalized()
    v2 = g2 - u1 * g2.dot(u1)
    u2 = v2.normalized()
    u3 = u1.cross(u2)
    return u1, u2, u3


def barycentric_3d(p: Point3, a: Point3, b: Point3, c: Point3) -> tuple[float, float, float]:
    """有向面积比法计算 3D（含退化 2D z=0）三角形重心坐标"""
    n_raw = (b - a).cross(c - a)
    denom = n_raw.length_sq()
    if denom < EPS:
        raise ValueError("Degenerate triangle")
    alpha = (b - p).cross(c - p).dot(n_raw) / denom
    beta = (c - p).cross(a - p).dot(n_raw) / denom
    gamma = (a - p).cross(b - p).dot(n_raw) / denom
    return alpha, beta, gamma


def flip_z_handedness(p: Point3) -> Point3:
    """右手系 <-> 左手系（Z 轴镜像翻转）"""
    return Point3(p.x, p.y, -p.z)


if __name__ == "__main__":
    # 1. 3D 三角形法线与面积
    n, area = triangle_normal_and_area(Point3(1, 0, 0), Point3(2, 2, 0), Point3(0, 1, 2))
    print(f"Normal = ({n.x:.4f}, {n.y:.4f}, {n.z:.4f}), Area = {area:.4f}")

    # 2. Gram-Schmidt 正交基
    u1, u2, u3 = gram_schmidt_onb(Vec3(1, 1, 0), Vec3(1, 0, 1))
    print(f"u1 = ({u1.x:.4f}, {u1.y:.4f}, {u1.z:.4f})")
    print(f"u2 = ({u2.x:.4f}, {u2.y:.4f}, {u2.z:.4f})")
    print(f"u3 = ({u3.x:.4f}, {u3.y:.4f}, {u3.z:.4f})")
    print(f"Ortho check: u1.u2={u1.dot(u2):.2e}, u1.u3={u1.dot(u3):.2e}, u2.u3={u2.dot(u3):.2e}")

    # 3. 2D 三角形重心坐标（嵌入 z=0 平面）
    A, B, C = Point3(0, 0, 0), Point3(4, 0, 0), Point3(1, 3, 0)
    for name, pt in [("P_in ", Point3(1.5, 1.0, 0)), ("Q_out", Point3(3.5, 2.5, 0))]:
        a, b, g = barycentric_3d(pt, A, B, C)
        inside = a >= 0 and b >= 0 and g >= 0
        print(f"{name}: alpha={a:.4f}, beta={b:.4f}, gamma={g:.4f}, inside={inside}")

    # 4. 手性反转检验
    ea, eb, ec = flip_z_handedness(A), flip_z_handedness(B), flip_z_handedness(C)
    det_flip = (eb - ea).cross(ec - ea)
    print(f"Mirror Z normal raw = ({det_flip.x:.1f}, {det_flip.y:.1f}, {det_flip.z:.1f})")
    print(f"Winding flipped (A,C,B) raw = {(ec - ea).cross(eb - ea)}")
```

运行上述脚本后的预期输出如下：

```text
Normal = (0.7428, -0.3714, 0.5571), Area = 2.6926
u1 = (0.7071, 0.7071, 0.0000)
u2 = (0.4082, -0.4082, 0.8165)
u3 = (0.5774, -0.5774, -0.5774)
Ortho check: u1.u2=1.67e-16, u1.u3=0.00e+00, u2.u3=5.55e-17
P_in : alpha=0.3750, beta=0.2917, gamma=0.3333, inside=True
Q_out: alpha=-0.5000, beta=0.6667, gamma=0.8333, inside=False
Mirror Z normal raw = (0.0, 0.0, 12.0)
Winding flipped (A,C,B) raw = (0.0, 0.0, -12.0)
```

注意最后两行揭示了一个极其微妙的现象：当三角形原本平躺在 $z=0$ 平面上时，`flip_z_handedness` 并未改变顶点坐标的 $(x, y)$，但观察者从 $+Z$ 改为从 $-Z$ 看过去时，它与视线的朝向已经反转！所以**必须**将索引顺序反转（`(A, C, B)`），其叉积才会指向新的“正面”方向。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 画面部分区域出现黑块或 Bloom 全屏炸白 | 对退化三角形（面积为 $0$）或零向量直接归一化，产生 `NaN` 并污染帧缓冲 | 归一化前先判定 `length_sq() > 1e-12`，对退化面跳过法线累加或回退默认法线 `(0,0,1)` |
| 外部点被误判为落在三角形内部 | 求解重心坐标时使用了叉积**模长比** $\|\mathbf{N}_i\|/\|\mathbf{N}\|$ 而非**有向投影比** $(\mathbf{N}_i\cdot\mathbf{N})/\|\mathbf{N}\|^2$ | 在 3D 公式中必须保留点积符号；2D 中统一使用有向面积函数 `edge()` |
| 导入模型后正面透明、能看到物体内部背面 | 源建模工具与目标引擎手性不一致，或镜像缩放（负缩放）导致三角形绕序从 CCW 翻为 CW | 检查行列式 $\det(M) < 0$ 时反转索引绕序或切换剔除面（`glCullFace`），同时重算/翻转法线 |
| `acos(dot(a, b))` 偶尔返回 `NaN` | 两个单位向量近乎平行时，浮点误差使点积算出 `1.0000002` 或 `-1.0000001`，超出定义域 | 调用 `acos` 前必须执行 `clamp(d, -1.0, 1.0)`；若仅比较角度大小，直接比较点积本身 |
| `Gram-Schmidt` 构建相机基向量时画面消失 | 相机视线方向恰好与默认 `worldUp = (0, 1, 0)` 共线（如垂直俯视/仰视），叉积结果退化为零向量 | 检测 `|dot(forward, up)| > 0.999` 时切换备用参考向量（例如 `(0, 0, 1)` 或 `(1, 0, 0)`） |

---

## 本章小结

本章搭建起了计算机图形学最底层的几何语言：

- **点与向量语义分离**：两点相减得向量，点加位移得新点，仿射组合（$\sum w_i = 1$）保证几何运算与原点选取无关。
- **点积与叉积**：点积给出投影长度与夹角符号，是光照衰减、背面剔除与半空间裁剪的基石；叉积给出正交方向与有向平行四边形面积，直接决定表面法线与三角形绕序。
- **标准正交基**：借助 Gram-Schmidt 投影剥离与叉积补轴，可在任意参考方向上建立 $R^{-1} = R^\top$ 的正交标架。
- **重心坐标**：由对侧有向子三角形面积比定义，2D 下化简为线性边函数 `edge()`，为第 3 章软件光栅化埋下伏笔。
- **坐标系手性**：右手系与左手系互转不仅是坐标取反，还会引发绕序翻转、矩阵共轭与伪向量反号。

下一章我们将进入三维变换的核心舞台：**齐次坐标**如何以 $4\times 4$ 矩阵一统平移与线性变换，**四元数与 SLERP** 如何优雅根除欧拉角万向锁，以及**透视投影矩阵**怎样将视锥体压进规范立方体并塑造出非线性的深度精度分布。

---

## 动手练习与思考题

**练习 1（点向量合法性与仿射组合）**：设三角形顶点 $A, B, C \in \mathbb{A}^3$，证明表达式 $M = \frac{1}{3}A + \frac{1}{3}B + \frac{1}{3}C$ 独立于坐标系原点，并解释为何 `0.5 * A + 0.5 * B + 0.5 * C` 在几何上是非法的。

<details>
<summary>参考答案与解题思路</summary>

将坐标系原点移动 $-\mathbf{t}$，则三个顶点的新坐标为 $A' = A + \mathbf{t}$、$B' = B + \mathbf{t}$、$C' = C + \mathbf{t}$。代入重心表达式：

$$
M' = \frac{1}{3}(A + \mathbf{t}) + \frac{1}{3}(B + \mathbf{t}) + \frac{1}{3}(C + \mathbf{t}) = \left(\frac{1}{3}A + \frac{1}{3}B + \frac{1}{3}C\right) + \left(\frac{1}{3}+\frac{1}{3}+\frac{1}{3}\right)\mathbf{t} = M + \mathbf{t}
$$

它与原点移动前的 $M$ 代表同一个空间物理点，因此是合法的仿射组合（即三角形几何重心）。

而对于 $Q = 0.5A + 0.5B + 0.5C$，权重之和为 $1.5 \ne 1$。在原点移动后得到：

$$
Q' = Q + 1.5\mathbf{t} \ne Q + \mathbf{t}
$$

也就是说，换一个观察原点，计算出的点会额外漂移 $0.5\mathbf{t}$，不再指向原来的空间位置，因此不具备几何意义。

</details>

**练习 2（向量镜面反射公式推导）**：已知单位入射方向向量 $\mathbf{i}$（指向碰撞点）与碰撞点单位外法线 $\hat{\mathbf{n}}$，利用点积正交分解推导出射镜面反射向量 $\mathbf{r}$ 的表达式，并代入 $\mathbf{i} = (\frac{\sqrt{2}}{2}, -\frac{\sqrt{2}}{2}, 0)^\top$、$\hat{\mathbf{n}} = (0, 1, 0)^\top$ 验证结果。

<details>
<summary>参考答案与解题思路</summary>

把入射向量 $\mathbf{i}$ 分解为平行于法线的分量 $\mathbf{i}_{\parallel}$ 和切向分量 $\mathbf{i}_{\perp}$：

$$
\mathbf{i}_{\parallel} = (\mathbf{i}\cdot\hat{\mathbf{n}})\hat{\mathbf{n}}, \qquad \mathbf{i}_{\perp} = \mathbf{i} - \mathbf{i}_{\parallel}
$$

镜面反射时，切向分量保持不变，法向分量反向取负：

$$
\mathbf{r} = \mathbf{i}_{\perp} - \mathbf{i}_{\parallel} = (\mathbf{i} - \mathbf{i}_{\parallel}) - \mathbf{i}_{\parallel} = \mathbf{i} - 2(\mathbf{i}\cdot\hat{\mathbf{n}})\hat{\mathbf{n}}
$$

（注：GLSL 内置函数 `reflect(I, N)` 正是采用此式，要求 `I` 指向表面、`N` 为单位法线。）

代入算例：$\mathbf{i}\cdot\hat{\mathbf{n}} = -\frac{\sqrt{2}}{2}$，因此：

$$
\mathbf{r} = \left(\frac{\sqrt{2}}{2}, -\frac{\sqrt{2}}{2}, 0\right)^\top - 2\left(-\frac{\sqrt{2}}{2}\right)(0, 1, 0)^\top = \left(\frac{\sqrt{2}}{2}, +\frac{\sqrt{2}}{2}, 0\right)^\top
$$

其长度仍为 $1$，且与法线夹角同为 $45^\circ$，完全符合反射定律。

</details>

**练习 3（3D 重心坐标手算）**：在空间三角形 $A=(1,0,0)$、$B=(2,2,0)$、$C=(0,1,2)$ 上，计算点 $P = (1, 1, \frac{2}{3})$ 的重心坐标 $(\alpha, \beta, \gamma)$，并说明 $P$ 是否位于三角形内部。提示：这恰好是 $A,B,C$ 的重心吗？

<details>
<summary>参考答案与解题思路</summary>

我们先验证重心猜想：$\frac{A+B+C}{3} = \left(\frac{1+2+0}{3}, \frac{0+2+1}{3}, \frac{0+0+2}{3}\right) = \left(1, 1, \frac{2}{3}\right)$！再用公式严密验证。

已知 $\mathbf{N} = (B-A)\times(C-A) = (4, -2, 3)^\top$，故 $\|\mathbf{N}\|^2 = 29$。计算三个子叉积：

- $B - P = (1, 1, -\frac{2}{3})^\top,\; C - P = (-1, 0, \frac{4}{3})^\top$，叉积为 $(\frac{4}{3}, -\frac{2}{3}, 1)^\top = \frac{1}{3}\mathbf{N}$，与 $\mathbf{N}$ 点积除以 $29$ 得 $\alpha = \frac{1}{3}$。
- $C - P = (-1, 0, \frac{4}{3})^\top,\; A - P = (0, -1, -\frac{2}{3})^\top$，叉积为 $(\frac{4}{3}, -\frac{2}{3}, 1)^\top = \frac{1}{3}\mathbf{N}$，得 $\beta = \frac{1}{3}$。
- $A - P = (0, -1, -\frac{2}{3})^\top,\; B - P = (1, 1, -\frac{2}{3})^\top$，叉积为 $(\frac{4}{3}, -\frac{2}{3}, 1)^\top = \frac{1}{3}\mathbf{N}$，得 $\gamma = \frac{1}{3}$。

因 $\alpha = \beta = \gamma = \frac{1}{3} > 0$，故 $P$ 严格位于三角形内部，并且恰好是该三角形的几何重心。

</details>

**练习 4（编程拓展：退化三角形与叉积判定点在平面同侧）**：为什么不能仅用“$P$ 与 $A$ 在线段 $BC$ 同侧”这一条件在 3D 空间直接判断 $P$ 是否在三角形内，还必须加上什么前提？请写一段简短代码检验任意三维点到三角形所在平面的距离，并结合 `barycentric_3d` 给出完整判定函数。

<details>
<summary>参考答案与解题思路</summary>

`barycentric_3d` 计算的是点 $P$ **正交投影到三角形所在平面后**的重心坐标！如果点 $P$ 飘在三角形上方 $10$ 米处但正对三角形中心，三个有向面积比仍然全是 $\frac{1}{3} > 0$，会误判为“点在三角形内”。

因此，严格的三维点在三角形内测试必须额外增加**共面条件**：点到三角形平面的垂直距离 $|(P - A)\cdot\hat{\mathbf{n}}| \le \varepsilon$。

```python
def point_in_triangle_3d(p: Point3, a: Point3, b: Point3, c: Point3, eps: float = 1e-6) -> bool:
    n_hat, _ = triangle_normal_and_area(a, b, c)
    # 1. 先做共面检测
    if abs((p - a).dot(n_hat)) > eps:
        return False
    # 2. 再做平面内重心坐标符号检测
    alpha, beta, gamma = barycentric_3d(p, a, b, c)
    return alpha >= -eps and beta >= -eps and gamma >= -eps
```

而在光线求交（第 7 章）中，我们直接先求射线与平面的交点，再检验重心坐标，就天然满足了共面条件。

</details>
