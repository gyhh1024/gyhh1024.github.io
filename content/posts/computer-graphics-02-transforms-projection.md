---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 2
series_title: 计算机图形学
tags: [齐次坐标, 四元数, 透视投影]
title: 计算机图形学 02 · 齐次坐标、旋转四元数与透视投影矩阵
summary: 揭示齐次坐标统一平移与仿射变换的代数本质，完整推导 TRS、Rodrigues、四元数与 SLERP、LookAt 及透视投影矩阵，并剖析非线性深度 Z 精度分布。
---

## 本章目标与前置知识

第 1 章确立了点与向量在三维空间中的几何关系；本章我们要解决计算机图形学的核心流水线命题——**如何将成千上万个三维模型顶点，高效地从各自局部坐标系一路送入 GPU 的规范化设备坐标（NDC）立方体 $[-1, 1]^3$？** 这就是著名的 MVP（Model–View–Projection）变换链条。

学完本章后，你应当能够独立做到：

1. 解释为什么仅靠 $3\times 3$ 矩阵无法表达平移，以及**齐次坐标**（$w=1$ vs $w=0$）如何在 $4\times 4$ 空间中统一所有仿射变换与透视投影。
2. 正确把握 **TRS 变换矩阵顺序**，理解列向量右乘约定下的非交换性。
3. 推导 **Rodrigues 轴角旋转公式**，并用代数秩降证明欧拉角的**万向锁（Gimbal Lock）**现象。
4. 掌握**四元数**乘法、共轭与旋转推导 $q v q^{-1}$，理解双倍覆盖性质，并推导 **SLERP 球面线性插值**。
5. 从零推导出 **LookAt 视图矩阵**、正交投影矩阵与**透视投影矩阵** $M_{\text{persp}\to\text{ortho}}$（兼顾 OpenGL $[-1,1]$ 与 DirectX/Vulkan $[0,1]$ 两种约定）。
6. 定量分析透视深度 **$z_{\text{ndc}}$ 的非线性分布**，理解 Z-fighting 根源与 **Reversed-Z** 精度革命。

前置知识：第 1 章的点积、叉积、正交基性质以及基础矩阵乘法。

---

## 齐次坐标：统一平移与仿射变换的钥匙

在二维或三维欧氏空间里，缩放（Scale）、旋转（Rotate）、错切（Shear）都是**线性变换**，它们始终保持原点不动（$M\mathbf{0}=\mathbf{0}$），因此都能写成 $3\times 3$ 矩阵乘向量。但**平移（Translation）**破坏了这一性质——它要把原点搬到 $(t_x, t_y, t_z)^\top$，只能写成“先乘再加”的仿射形式：

$$
\mathbf{x}' = A\mathbf{x} + \mathbf{t}
$$

如果场景中一个角色手臂挂着五层骨骼节点，每次变换都拖着一个加法项，我们无法把五步变换预先合并成单一矩阵。**齐次坐标（Homogeneous Coordinates）**通过把三维空间嵌入四维射影空间 $\mathbb{RP}^3$ 的一个超平面 $w=1$ 上，把“平移”巧妙地变成四维空间里的“错切（Shear）”！

### 点补 1，向量补 0

我们在三维坐标末尾追加第四个分量 $w$：

- **三维点**：$(x, y, z, 1)^\top$（表示位于 $w=1$ 超平面上的位置）。
- **三维向量**：$(x, y, z, 0)^\top$（表示方向或位移，亦可视作射影空间里的无穷远点）。
- **一般齐次坐标**：$(x, y, z, w)^\top$（当 $w \ne 0$ 时，等价映射回三维欧氏点 $\left(\frac{x}{w}, \frac{y}{w}, \frac{z}{w}\right)^\top$）。

现在构造如下 $4\times 4$ 仿射变换矩阵，分别作用在点和向量上：

$$
\begin{bmatrix} A_{3\times 3} & \mathbf{t} \\ \mathbf{0}^\top & 1 \end{bmatrix}
\begin{bmatrix} \mathbf{p} \\ 1 \end{bmatrix}
=
\begin{bmatrix} A\mathbf{p} + \mathbf{t} \\ 1 \end{bmatrix},
\qquad
\begin{bmatrix} A_{3\times 3} & \mathbf{t} \\ \mathbf{0}^\top & 1 \end{bmatrix}
\begin{bmatrix} \mathbf{v} \\ 0 \end{bmatrix}
=
\begin{bmatrix} A\mathbf{v} \\ 0 \end{bmatrix}
$$

奇迹般的自洽性出现了！不仅平移被无缝纳入了矩阵乘法，而且：

1. **点减点** $(P_2, 1)^\top - (P_1, 1)^\top = (P_2 - P_1, 0)^\top$，自动退化为向量！
2. **点加向量** $(P, 1)^\top + (\mathbf{v}, 0)^\top = (P + \mathbf{v}, 1)^\top$，自动保持为点！
3. **向量加向量** 依然是 $w=0$ 的向量，且平移分量 $\mathbf{t}$ 乘上 $0$ 自动失效——平移不会扭曲任何方向向量！
4. **矩阵结合律** 让我们能在 CPU 上预先算出单一 $4\times 4$ 矩阵 $M_{\text{MVP}} = P \cdot V \cdot M$，再让 GPU 对百万个顶点只做一次矩阵向量乘法。

### 基础变换与 TRS 顺序

本文全系列采用现代数学与 OpenGL / GLM 通行的**列向量右乘约定**（$\mathbf{v}' = M_2 M_1 \mathbf{v}$ 表示先做 $M_1$ 再做 $M_2$；注意 DirectX HLSL 常使用行向量左乘，所有矩阵需转置并逆序相乘）。缩放、平移与绕 $Z$ 轴旋转的 $4\times 4$ 矩阵分别为：

$$
S = \begin{bmatrix} s_x & 0 & 0 & 0 \\ 0 & s_y & 0 & 0 \\ 0 & 0 & s_z & 0 \\ 0 & 0 & 0 & 1 \end{bmatrix}, \quad
T = \begin{bmatrix} 1 & 0 & 0 & t_x \\ 0 & 1 & 0 & t_y \\ 0 & 0 & 1 & t_z \\ 0 & 0 & 0 & 1 \end{bmatrix}, \quad
R_z(\theta) = \begin{bmatrix} \cos\theta & -\sin\theta & 0 & 0 \\ \sin\theta & \cos\theta & 0 & 0 \\ 0 & 0 & 1 & 0 \\ 0 & 0 & 0 & 1 \end{bmatrix}
$$

矩阵乘法**不满足交换律**。构建物体 Model 矩阵时，标准顺序是 **先缩放（S），再旋转（R），最后平移（T）**，即写成右乘形式：

$$
M_{\text{model}} = T \cdot R \cdot S
$$

为什么必须这样排？设想你先平移再旋转：物体会围绕世界原点做公转，而不是原地自转！设想你先旋转再做非均匀缩放（例如沿 X 轴拉长 2 倍）：拉长会作用在旋转后的倾斜方向上，导致模型被意外“压扁斜切（Shear）”。只有按 $T\cdot R\cdot S$ 从右到左执行，模型才能先按自身局部轴缩放形状，再原地转朝向，最后搬到世界指定位置。若确实需要绕某个非原点中心 $C$ 旋转，只需遵循经典的“三明治技巧”：$M = T(C) \cdot R(\theta) \cdot T(-C)$。

---

## 三维旋转：Rodrigues 公式与欧拉角万向锁

平移和缩放都极其平庸，三维变换真正充满数学美感与工程陷阱的，是**旋转群 $SO(3)$**。

### Rodrigues 轴角旋转公式严格推导

给定单位旋转轴 $\hat{\mathbf{k}}$（$\|\hat{\mathbf{k}}\|=1$）和右手定则旋转角 $\theta$，如何把任意向量 $\mathbf{v}$ 绕 $\hat{\mathbf{k}}$ 旋转 $\theta$ 得到 $\mathbf{v}_{\text{rot}}$？

利用第 1 章的点积正交分解，先把 $\mathbf{v}$ 拆成平行于转轴的分量 $\mathbf{v}_{\parallel}$ 和垂直于转轴的分量 $\mathbf{v}_{\perp}$：

$$
\mathbf{v}_{\parallel} = (\hat{\mathbf{k}} \cdot \mathbf{v})\hat{\mathbf{k}}, \qquad \mathbf{v}_{\perp} = \mathbf{v} - \mathbf{v}_{\parallel}
$$

旋转时，$\mathbf{v}_{\parallel}$ 沿转轴纹丝不动；而 $\mathbf{v}_{\perp}$ 所在的垂直平面上，我们可用 $\mathbf{w} = \hat{\mathbf{k}} \times \mathbf{v}_{\perp} = \hat{\mathbf{k}} \times \mathbf{v}$ 构造一个与 $\mathbf{v}_{\perp}$ 等长且逆时针垂直 $90^\circ$ 的正交基向量（因为 $\|\hat{\mathbf{k}}\|=1$ 且 $\hat{\mathbf{k}}\perp\mathbf{v}_{\perp}$）。于是在该二维平面里旋转 $\theta$ 就是直接写 $\cos\theta\,\mathbf{v}_{\perp} + \sin\theta\,\mathbf{w}$：

$$
\begin{aligned}
\mathbf{v}_{\text{rot}} &= \mathbf{v}_{\parallel} + \cos\theta\,\mathbf{v}_{\perp} + \sin\theta\,(\hat{\mathbf{k}} \times \mathbf{v}) \\
&= \mathbf{v}\cos\theta + (\hat{\mathbf{k}} \times \mathbf{v})\sin\theta + \hat{\mathbf{k}}(\hat{\mathbf{k}}\cdot\mathbf{v})(1 - \cos\theta)
\end{aligned}
$$

这就是著名的 **Rodrigues 旋转公式**。利用第 1 章引入的反对称矩阵 $[\hat{\mathbf{k}}]_{\times}$ 以及 $\hat{\mathbf{k}}(\hat{\mathbf{k}}\cdot\mathbf{v}) = (\hat{\mathbf{k}}\hat{\mathbf{k}}^\top)\mathbf{v}$，还能直接抽出其 $3\times 3$ 旋转矩阵形态：

$$
R(\hat{\mathbf{k}}, \theta) = I\cos\theta + (1 - \cos\theta)\hat{\mathbf{k}}\hat{\mathbf{k}}^\top + \sin\theta\,[\hat{\mathbf{k}}]_{\times}
$$

手算验证：取单位转轴 $\hat{\mathbf{k}} = \frac{1}{\sqrt{2}}(0, 1, 1)^\top$，旋转向量 $\mathbf{v} = (1, 0, 0)^\top$ 角度 $\theta = 90^\circ$。此时 $\cos\theta = 0, \sin\theta = 1, \hat{\mathbf{k}}\cdot\mathbf{v} = 0$，而 $\hat{\mathbf{k}}\times\mathbf{v} = \frac{1}{\sqrt{2}}(0, 1, -1)^\top \approx (0, 0.7071, -0.7071)^\top$，因此 $\mathbf{v}_{\text{rot}} = (0, 0.7071, -0.7071)^\top$。用右手大拇指沿 $(0,1,1)$ 指向，X 轴确实被掰到了 $+Y, -Z$ 的角平分线位置！

### 欧拉角与万向锁（Gimbal Lock）代数证明

欧拉角（Euler Angles）用三次绕坐标轴的旋转组合（如 Yaw 偏航 $Y$、Pitch 俯仰 $X$、Roll 滚转 $Z$）描述姿态，人类直觉非常友好。例如内旋 $R = R_z(\gamma) R_y(\beta) R_x(\alpha)$，展开三阶矩阵乘积后，当中间的俯仰角取特殊值 **$\beta = \frac{\pi}{2}$**（$\cos\beta = 0, \sin\beta = 1$）时：

$$
R_z(\gamma) R_y\!\left(\frac{\pi}{2}\right) R_x(\alpha) =
\begin{bmatrix} c_\gamma & -s_\gamma & 0 \\ s_\gamma & c_\gamma & 0 \\ 0 & 0 & 1 \end{bmatrix}
\begin{bmatrix} 0 & 0 & 1 \\ 0 & 1 & 0 \\ -1 & 0 & 0 \end{bmatrix}
\begin{bmatrix} 1 & 0 & 0 \\ 0 & c_\alpha & -s_\alpha \\ 0 & s_\alpha & c_\alpha \end{bmatrix}
=
\begin{bmatrix}
0 & s_{\alpha-\gamma} & c_{\alpha-\gamma} \\
0 & c_{\alpha-\gamma} & -s_{\alpha-\gamma} \\
-1 & 0 & 0
\end{bmatrix}
$$

（注：上式利用了和角公式 $c_\gamma s_\alpha - s_\gamma c_\alpha = \sin(\alpha - \gamma)$ 与 $c_\gamma c_\alpha + s_\gamma s_\alpha = \cos(\alpha - \gamma)$。）惊人的一幕发生了：独立参数 $\alpha$ 与 $\gamma$ 塌缩成了**同一个组合角** $\alpha - \gamma$！你不管单独怎么拧 $\alpha$ 还是 $\gamma$，物体都只能绕**同一个世界轴**旋转，**瞬间丢失了一个旋转自由度**，雅可比矩阵降秩（秩从 $3$ 降到 $2$）。这就是臭名昭著的**万向锁（Gimbal Lock）**！除此之外，对欧拉角做线性插值会产生诡异的摆动路径，因此现代骨骼动画、相机平滑与物理引擎几乎清一色采用**四元数**。

---

## 四元数代数、旋转推导与 SLERP 插值

1843 年 Hamilton 在都柏林布鲁厄姆桥上刻下了四元数（Quaternion）的基本法则，它将二维复数表示平面旋转的魔法完美推广到了三维空间。

### 定义、共轭与乘法规则

四元数是一个四维超复数 $q = w + x\mathbf{i} + y\mathbf{j} + z\mathbf{k}$，常简记为标量与三维向量对 $q = (w, \mathbf{v})$，其中虚部满足：

$$
\mathbf{i}^2 = \mathbf{j}^2 = \mathbf{k}^2 = \mathbf{i}\mathbf{j}\mathbf{k} = -1
$$

由此可推出反交换循环规则 $\mathbf{i}\mathbf{j} = \mathbf{k}, \mathbf{j}\mathbf{i} = -\mathbf{k}$ 等。把两个四元数 $q_1 = (w_1, \mathbf{v}_1)$ 与 $q_2 = (w_2, \mathbf{v}_2)$ 按分配律展开，就能得到极其凝练的 **Grassmann 积**：

$$
q_1 q_2 = \big(w_1 w_2 - \mathbf{v}_1\cdot\mathbf{v}_2,\; w_1\mathbf{v}_2 + w_2\mathbf{v}_1 + \mathbf{v}_1\times\mathbf{v}_2\big)
$$

同时定义共轭（Conjugate）、模长（Norm）与逆（Inverse）：

$$
q^* = (w, -\mathbf{v}), \qquad \|q\| = \sqrt{w^2 + x^2 + y^2 + z^2}, \qquad q^{-1} = \frac{q^*}{\|q\|^2}
$$

对于**单位四元数**（$\|q\|=1$），其逆直接等于共轭 $q^{-1} = q^*$，计算成本仅仅是给虚部取负号！

### 为什么旋转公式是 $q v q^{-1}$ 且取半角 $\frac{\theta}{2}$？

将任意单位转轴 $\hat{\mathbf{k}}$ 和旋转角 $\theta$ 编码为单位四元数：

$$
q = \left(\cos\frac{\theta}{2},\; \hat{\mathbf{k}}\sin\frac{\theta}{2}\right)
$$

把待旋转的三维向量 $\mathbf{v}$ 嵌入为纯虚四元数 $p = (0, \mathbf{v})$，执行“三明治”乘法 $p' = q p q^*$。让我们直接用 Grassmann 积证明它等价于 Rodrigues 公式！先把 $\mathbf{v}$ 拆成平行于 $\hat{\mathbf{k}}$ 的 $\mathbf{v}_{\parallel}$ 与垂直的 $\mathbf{v}_{\perp}$：

1. **平行分量**：因 $\hat{\mathbf{k}}\times\mathbf{v}_{\parallel}=\mathbf{0}$，纯虚四元数 $(0, \mathbf{v}_{\parallel})$ 与 $q$ 可交换，于是：
   $$q(0, \mathbf{v}_{\parallel})q^* = qq^*(0, \mathbf{v}_{\parallel}) = (0, \mathbf{v}_{\parallel})$$
2. **垂直分量**：因 $\hat{\mathbf{k}}\cdot\mathbf{v}_{\perp}=0$，先算左乘 $q(0, \mathbf{v}_{\perp}) = (0, \cos\frac{\theta}{2}\mathbf{v}_{\perp} + \sin\frac{\theta}{2}\hat{\mathbf{k}}\times\mathbf{v}_{\perp})$，易知它与 $q^*$ **反对易**（即 $p_{\perp}q^* = q p_{\perp}$）！证明只需检查虚部交叉项反转：
   $$q(0, \mathbf{v}_{\perp})q^* = q^2(0, \mathbf{v}_{\perp})$$
   而根据倍角公式，$q^2 = (\cos^2\frac{\theta}{2} - \sin^2\frac{\theta}{2},\; 2\sin\frac{\theta}{2}\cos\frac{\theta}{2}\hat{\mathbf{k}}) = (\cos\theta, \hat{\mathbf{k}}\sin\theta)$！再乘一次 $(0, \mathbf{v}_{\perp})$ 得：
   $$q^2(0, \mathbf{v}_{\perp}) = \big(0,\; \cos\theta\,\mathbf{v}_{\perp} + \sin\theta\,(\hat{\mathbf{k}}\times\mathbf{v}_{\perp})\big)$$

两项合起来，恰好一字不差地还原了 Rodrigues 公式 $\mathbf{v}_{\parallel} + \cos\theta\,\mathbf{v}_{\perp} + \sin\theta\,(\hat{\mathbf{k}}\times\mathbf{v})$！因为夹在 $q$ 和 $q^*$ 之间相乘会让旋转角**倍增一次**，所以构造 $q$ 时必须存入**半角** $\frac{\theta}{2}$。这同时揭示了单位四元数对三维旋转群 $SO(3)$ 的**双倍覆盖（Double Cover）**：$q$ 和 $-q$ 代表完全相同的三维旋转（转 $\theta$ 与反轴转 $2\pi-\theta$ 等价）。

沿用刚才的 Rodrigues 数值算例验证：$\hat{\mathbf{k}} = \frac{1}{\sqrt{2}}(0,1,1)^\top$，$\theta = 90^\circ$，半角 $45^\circ$，故 $q = (\frac{\sqrt{2}}{2}, 0, \frac{1}{2}, \frac{1}{2}) \approx (0.7071, 0, 0.5, 0.5)$。代入 $q(0,1,0,0)q^*$ 可得 $(0, 0, 0.7071, -0.7071)$，与 Rodrigues 结果完全吻合。

### SLERP 球面线性插值

所有单位四元数躺在四维单位超球面 $S^3$ 上。如果想把姿态 $q_1$ 平滑过渡到 $q_2$，直接线性插值再归一化（NLERP）会沿着弦走，导致**两头慢、中间快**（角速度不均匀）。**球面线性插值（SLERP）**则让插值点沿着超球面上的大圆弧以**恒定角速度**推进。

设两单位四元数夹角 $\Omega$ 满足 $\cos\Omega = q_1 \cdot q_2$（四维点积）。从二维圆周大圆弧几何推广可得：

$$
\operatorname{SLERP}(q_1, q_2; t) = \frac{\sin((1 - t)\Omega)}{\sin\Omega}\,q_1 + \frac{\sin(t\Omega)}{\sin\Omega}\,q_2, \qquad t \in [0, 1]
$$

工程实现中必须处理两个关键边界：

1. **最短弧修正（双倍覆盖陷阱）**：如果发现 $q_1 \cdot q_2 < 0$，说明两四元数分居半球两侧，直接插值会绕地球“远路”转大半圈（$>180^\circ$）。只需先将 $q_2 \leftarrow -q_2$（不改变三维旋转语义）并取反点积，即可强制走最短弧。
2. **退化零除回退**：当 $q_1\cdot q_2 > 0.9995$ 时，$\Omega \to 0$，分母 $\sin\Omega \to 0$ 会造成严重的浮点取消误差。此时应平滑退回 **NLERP**（`normalize((1 - t) * q1 + t * q2)`），因为极小弧长下弦与弧几乎重合。

```svg
<!-- caption: 图 2-2：单位四元数超球面弧线插值——SLERP 保持恒定角速度，NLERP 沿弦投影导致中段角速度加快；若 q1·q2 < 0 需翻转 -q2 走最短弧 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="q-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="r-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="g-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>

  <!-- 左侧：SLERP vs NLERP -->
  <rect x="20" y="20" width="380" height="230" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="210" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">S&#x00B3; 单位超球面截面：SLERP vs NLERP</text>

  <!-- 圆弧与圆心 (165, 205), R=135 -->
  <path d="M 300 205 A 135 135 0 0 0 110 82" fill="none" stroke="var(--svg-border)" stroke-width="1.5" stroke-dasharray="4 3"/>
  <!-- 弦 -->
  <line x1="295" y1="168" x2="178" y2="71" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="5 3"/>

  <!-- q1 与 q2 向量 -->
  <line x1="165" y1="205" x2="291" y2="170" stroke="var(--svg-ink)" stroke-width="2" marker-end="url(#q-arr)"/>
  <text x="307" y="172" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="start">q&#x2081; (t=0)</text>

  <line x1="165" y1="205" x2="177" y2="76" stroke="var(--svg-ink)" stroke-width="2" marker-end="url(#q-arr)"/>
  <text x="177" y="64" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">q&#x2082; (t=1)</text>

  <!-- 大圆等角距采样点 t=0.25, 0.5, 0.75 -->
  <circle cx="282" cy="136" r="4" fill="var(--svg-green)"/>
  <circle cx="253" cy="102" r="4" fill="var(--svg-green)"/>
  <circle cx="218" cy="80" r="4" fill="var(--svg-green)"/>
  <text x="292" y="132" font-size="11" fill="var(--svg-green)" text-anchor="start">等角步长</text>

  <!-- 弦上的 0.25, 0.5, 0.75 (投影会偏中) -->
  <circle cx="266" cy="144" r="3" fill="var(--svg-amber)"/>
  <circle cx="236" cy="119" r="3" fill="var(--svg-amber)"/>
  <circle cx="207" cy="95" r="3" fill="var(--svg-amber)"/>
  <line x1="165" y1="205" x2="236" y2="119" stroke="var(--svg-amber)" stroke-width="1" opacity="0.6"/>
  <text x="210" y="148" font-size="11" fill="var(--svg-amber)" text-anchor="end">LERP 弦</text>

  <!-- 夹角 Ω -->
  <path d="M 205 194 A 42 42 0 0 0 169 163" fill="none" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <text x="200" y="176" font-size="12" fill="var(--svg-muted)" text-anchor="start">&#x03A9;</text>
  <circle cx="165" cy="205" r="3" fill="var(--svg-ink)"/>
  <text x="155" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="end">0</text>
  <text x="305" y="232" font-size="11" fill="var(--svg-muted)" text-anchor="middle">0&#x2192;120&#x00B0; (&#x03A9;=60&#x00B0;): NLERP 在 t=0.25 慢 2.2&#x00B0;</text>

  <!-- 右侧：双倍覆盖与最短弧修正 -->
  <rect x="420" y="20" width="320" height="230" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="580" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">双倍覆盖：q&#x2082; 与 &#x2212;q&#x2082; 同一姿态</text>

  <circle cx="580" cy="145" r="68" fill="none" stroke="var(--svg-border)" stroke-width="1.5"/>
  <!-- 坏路径（长弧，红） -->
  <path d="M 638 110 A 68 68 0 1 0 519 175" fill="none" stroke="var(--svg-rose)" stroke-width="2.2" stroke-dasharray="5 3"/>
  <!-- 好路径（短弧，绿） -->
  <path d="M 638 110 A 68 68 0 0 1 641 115" fill="none" stroke="var(--svg-green)" stroke-width="3"/>
  <path d="M 638 110 A 68 68 0 0 1 641 175" fill="none" stroke="var(--svg-green)" stroke-width="3"/>

  <!-- 向量 -->
  <line x1="580" y1="145" x2="634" y2="112" stroke="var(--svg-ink)" stroke-width="2" marker-end="url(#q-arr)"/>
  <text x="646" y="109" font-size="12" font-weight="600" fill="var(--svg-ink)" text-anchor="start">q&#x2081;</text>

  <line x1="580" y1="145" x2="524" y2="173" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#r-arr)"/>
  <text x="511" y="182" font-size="12" font-weight="600" fill="var(--svg-rose)" text-anchor="end">q&#x2082;</text>

  <line x1="580" y1="145" x2="636" y2="173" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#g-arr)"/>
  <text x="648" y="180" font-size="12" font-weight="600" fill="var(--svg-green)" text-anchor="start">&#x2212;q&#x2082;</text>

  <circle cx="580" cy="145" r="3" fill="var(--svg-ink)"/>
  <text x="580" y="232" font-size="11" fill="var(--svg-muted)" text-anchor="middle">若 q&#x2081;&#x00B7;q&#x2082; &lt; 0：翻转 q&#x2082; 走右侧绿弧</text>
  <text x="526" y="96" font-size="11" fill="var(--svg-rose)" text-anchor="end">绕远路(&gt;180&#x00B0;)</text>
</svg>
```

---

## LookAt 视图矩阵推导

相机变换（View Transform）的物理哲学是**相对运动**：把整座世界连同相机一起搬家，直到相机恰好坐落在原点 $(0,0,0)$、头顶朝 $+Y$、眼睛沿 $-Z$ 看向前方（OpenGL 右手系约定）。

给定相机位置 $\mathbf{e}$ (`eye`)、目标点 $\mathbf{c}$ (`center`) 与世界上方向参考 $\mathbf{u}_{\text{ref}}$ (`up`)，利用第 1 章的 Gram-Schmidt 思想构造相机局部标准正交基 $\{\mathbf{r}, \mathbf{u}, \mathbf{f}\}$：

1. **相机 $+Z$ 轴（指向相机后方）**：$\mathbf{z} = \frac{\mathbf{e} - \mathbf{c}}{\|\mathbf{e} - \mathbf{c}\|}$
2. **相机 $+X$ 轴（右向量）**：$\mathbf{x} = \frac{\mathbf{u}_{\text{ref}} \times \mathbf{z}}{\|\mathbf{u}_{\text{ref}} \times \mathbf{z}\|}$
3. **相机 $+Y$ 轴（真实上向量）**：$\mathbf{y} = \mathbf{z} \times \mathbf{x}$

把世界搬到相机坐标系，分两步走：**第一步**先用 $T_{\text{view}} = T(-\mathbf{e})$ 将相机位置平移至原点；**第二步**把旋转基 $R_{\text{cam}} = [\mathbf{x}\;\mathbf{y}\;\mathbf{z}]$ 扳回世界标准轴 $(I)$，这一步正是求 $R_{\text{cam}}$ 的逆。由于正交阵的逆等于转置，直接把 $\mathbf{x}^\top, \mathbf{y}^\top, \mathbf{z}^\top$ 排成三行！乘起来即得大名鼎鼎的 **LookAt 矩阵**：

$$
V = R_{\text{cam}}^\top T(-\mathbf{e}) =
\begin{bmatrix}
x_x & x_y & x_z & 0 \\
y_x & y_y & y_z & 0 \\
z_x & z_y & z_z & 0 \\
0 & 0 & 0 & 1
\end{bmatrix}
\begin{bmatrix}
1 & 0 & 0 & -e_x \\
0 & 1 & 0 & -e_y \\
0 & 0 & 1 & -e_z \\
0 & 0 & 0 & 1
\end{bmatrix}
=
\begin{bmatrix}
x_x & x_y & x_z & -\mathbf{x}\cdot\mathbf{e} \\
y_x & y_y & y_z & -\mathbf{y}\cdot\mathbf{e} \\
z_x & z_y & z_z & -\mathbf{z}\cdot\mathbf{e} \\
0 & 0 & 0 & 1
\end{bmatrix}
$$

快速验算：代入相机自身位置 $\mathbf{e}$，得到 $(-\mathbf{x}\cdot\mathbf{e} + \mathbf{x}\cdot\mathbf{e}, \dots, 1)^\top = (0, 0, 0, 1)^\top$，确实精准落回原点！

---

## 正交投影与透视投影矩阵完整推导

经过视图矩阵后，场景来到**观察空间（View Space）**。相机在原点沿 $-Z$ 方向望出去，所能看到的是一座**视锥体（Frustum）**——近裁剪面在 $z = -n$（注意 $n, f$ 通常记作正的距离标量，且 $0 < n < f$），远裁剪面在 $z = -f$，近截面矩形边界为 $x \in [l, r], y \in [b, t]$。

### 正交投影 $M_{\text{ortho}}$

如果忽略“近大远小”，视盒是一个轴对齐长方体 $[l, r] \times [b, t] \times [-f, -n]$。将其搬到 OpenGL 规范立方体 $[-1, 1]^3$ 只需先移中心到原点，再缩放到半宽 $1$（即边长 $2$）：

$$
M_{\text{ortho}} =
\begin{bmatrix}
\frac{2}{r - l} & 0 & 0 & 0 \\
0 & \frac{2}{t - b} & 0 & 0 \\
0 & 0 & \frac{2}{n - f} & 0 \\
0 & 0 & 0 & 1
\end{bmatrix}
\begin{bmatrix}
1 & 0 & 0 & -\frac{r + l}{2} \\
0 & 1 & 0 & -\frac{t + b}{2} \\
0 & 0 & 1 & \frac{n + f}{2} \\
0 & 0 & 0 & 1
\end{bmatrix}
=
\begin{bmatrix}
\frac{2}{r - l} & 0 & 0 & -\frac{r + l}{r - l} \\
0 & \frac{2}{t - b} & 0 & -\frac{t + b}{t - b} \\
0 & 0 & -\frac{2}{f - n} & -\frac{f + n}{f - n} \\
0 & 0 & 0 & 1
\end{bmatrix}
$$

注意 $z$ 项的符号：近平面 $z=-n$ 映射后为 $\frac{2n - (f+n)}{f-n} = \frac{n-f}{f-n} = -1$；远平面 $z=-f$ 映射后为 $+1$。这意味着 OpenGL 的规范设备坐标（NDC）其实是**左手系**（$+Z$ 指向屏幕深处），而视图空间是右手系。

### 透视挤压矩阵 $M_{\text{persp}\to\text{ortho}}$ 推导

透视投影之所以难，是因为远处物体要按比例缩小。解决之道极具天才想象力（Games101 经典路线）：**先用矩阵 $M_{\text{persp}\to\text{ortho}}$ 把视锥体“挤压”成一个近截面大小不变的长方体，再接上正交投影矩阵 $M_{\text{ortho}}$！**

```svg
<!-- caption: 图 2-1：透视视锥体挤压为正交规范立方体——近平面不变、远平面向中心收缩，最后经正交映射进入 NDC [-1, 1]³ -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="p-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>

  <!-- Step 1: 视锥体 (侧视图) -->
  <rect x="20" y="20" width="225" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="132" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">1. 视图空间视锥体</text>
  <!-- 相机原点 -->
  <circle cx="50" cy="135" r="4" fill="var(--svg-rose)"/>
  <text x="50" y="154" font-size="10" fill="var(--svg-rose)" text-anchor="middle">Eye (0)</text>
  <!-- 视锥梯形 -->
  <polygon points="95,112 205,70 205,200 95,158" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <!-- 虚线连接相机 -->
  <line x1="50" y1="135" x2="95" y2="112" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="50" y1="135" x2="95" y2="158" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <!-- 标注 -->
  <text x="95" y="102" font-size="10" fill="var(--svg-ink)" text-anchor="middle">z = &#x2212;n</text>
  <text x="205" y="62" font-size="10" fill="var(--svg-ink)" text-anchor="middle">z = &#x2212;f</text>
  <text x="132" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">近大远小，光线发散</text>

  <!-- 箭头 1 -> 2 -->
  <line x1="251" y1="125" x2="281" y2="125" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#p-arr)"/>
  <text x="266" y="114" font-size="9" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">M_p&#x2192;o</text>

  <!-- Step 2: 挤压后长方体 -->
  <rect x="288" y="20" width="195" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="385" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">2. 挤压为长方体</text>
  <rect x="328" y="102" width="115" height="66" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <!-- 内部向后弯曲示意 -->
  <line x1="355" y1="102" x2="355" y2="168" stroke="var(--svg-teal)" stroke-width="1" stroke-dasharray="3 3" opacity="0.7"/>
  <line x1="400" y1="102" x2="400" y2="168" stroke="var(--svg-teal)" stroke-width="1" stroke-dasharray="3 3" opacity="0.7"/>
  <text x="328" y="92" font-size="10" fill="var(--svg-ink)" text-anchor="middle">&#x2212;n</text>
  <text x="443" y="92" font-size="10" fill="var(--svg-ink)" text-anchor="middle">&#x2212;f</text>
  <text x="385" y="200" font-size="11" fill="var(--svg-rose)" text-anchor="middle">中段 Z 被推向远端</text>
  <text x="385" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">(x,y) 按 n/|z| 收缩</text>

  <!-- 箭头 2 -> 3 -->
  <line x1="489" y1="125" x2="519" y2="125" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#p-arr)"/>
  <text x="504" y="114" font-size="9" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">M_ortho</text>

  <!-- Step 3: NDC -->
  <rect x="526" y="20" width="214" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="633" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">3. NDC 规范立方体</text>
  <rect x="583" y="82" width="100" height="100" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="577" y="136" font-size="10" fill="var(--svg-green)" text-anchor="end">&#x2212;1</text>
  <text x="689" y="136" font-size="10" fill="var(--svg-green)" text-anchor="start">+1</text>
  <text x="633" y="75" font-size="10" fill="var(--svg-green)" text-anchor="middle">y = +1</text>
  <text x="633" y="198" font-size="10" fill="var(--svg-green)" text-anchor="middle">y = &#x2212;1</text>
  <text x="633" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">OpenGL: [&#x2212;1, 1]&#x00B3; · VK/DX: z&#x2208;[0,1]</text>
</svg>
```

按照相似三角形几何关系（注意此时坐标 $z < 0$），观察空间点 $(x, y, z, 1)^\top$ 投到近平面 $z=-n$ 上的坐标满足：

$$
x' = \frac{-n}{z}\,x = \frac{n}{-z}\,x, \qquad y' = \frac{n}{-z}\,y
$$

为了让 $x', y'$ 变成线性的齐次矩阵乘法，我们利用齐次坐标的缩放等价性，把目标向量**全体乘以 $-z$**（确保近平面和视锥内 $w_{\text{clip}} = -z > 0$，方便后续第 3 章统一符号的裁剪测试！）：

$$
M_{\text{persp}\to\text{ortho}} \begin{bmatrix} x \\ y \\ z \\ 1 \end{bmatrix} = \begin{bmatrix} n x \\ n y \\ ? \\ -z \end{bmatrix}
$$

立刻确定出第 1、2、4 行：

$$
M_{\text{persp}\to\text{ortho}} = \begin{bmatrix} n & 0 & 0 & 0 \\ 0 & n & 0 & 0 \\ 0 & 0 & A & B \\ 0 & 0 & -1 & 0 \end{bmatrix}
$$

第 3 行的未知数 $A, B$ 由两个铁律约束唯一决定——**近平面和远平面上的任意点在挤压后 $z$ 坐标保持不变**（即除回 $w=-z$ 后仍等于 $-n$ 和 $-f$）：

1. 代入近平面点 $(x, y, -n, 1)^\top$，第 3 行要求 $A(-n) + B = (-n)\cdot(-(-n)) = -n^2$；
2. 代入远平面点 $(x, y, -f, 1)^\top$，第 3 行要求 $A(-f) + B = -f^2$。

（验证一下符号：若目标齐次坐标第 3 行除以 $w=-z$ 后要等于 $z$ 本身，则分子必须是 $z \cdot (-z) = -z^2$！代入 $z=-n$ 与 $z=-f$ 分别得 $-n^2$ 与 $-f^2$。）两式联立求解：

$$
\begin{cases} -nA + B = -n^2 \\ -fA + B = -f^2 \end{cases}
\implies (f - n)A = f^2 - n^2 = (f-n)(f+n)
\implies A = n + f, \quad B = nf
$$

把 $M_{\text{ortho}}$ 与 $M_{\text{persp}\to\text{ortho}}$ 相乘（以对称视锥 $l = -r,\; b = -t$ 为例，其中 $t = n\tan\frac{\text{fovY}}{2},\; r = t\cdot\text{aspect}$）：

$$
P_{\text{OpenGL}} = M_{\text{ortho}} M_{\text{persp}\to\text{ortho}} =
\begin{bmatrix}
\frac{1}{\text{aspect}\cdot\tan(\text{fovY}/2)} & 0 & 0 & 0 \\
0 & \frac{1}{\tan(\text{fovY}/2)} & 0 & 0 \\
0 & 0 & -\frac{f + n}{f - n} & -\frac{2fn}{f - n} \\
0 & 0 & -1 & 0
\end{bmatrix}
$$

我们来验证第 3 行乘上 $z=-n$ 与 $z=-f$ 后的结果：

- $z=-n$ 时：$z_{\text{clip}} = \frac{f+n}{f-n}n - \frac{2fn}{f-n} = \frac{n^2 - fn}{f-n} = -n$，除以 $w = n$ 得 **$z_{\text{ndc}} = -1$**。
- $z=-f$ 时：$z_{\text{clip}} = \frac{f+n}{f-n}f - \frac{2fn}{f-n} = \frac{f^2 - fn}{f-n} = +f$，除以 $w = f$ 得 **$z_{\text{ndc}} = +1$**。

而对于 **DirectX / Vulkan** 的 $[0, 1]$ 深度范围（视口无需做 $0.5z+0.5$ 映射），只需将 $z$ 映射到 $[0, 1]$，标准矩阵与 **Reversed-Z**（近映射到 $1$、远映射到 $0$）矩阵分别为：

$$
P_{\text{VK/DX}}^{(3,4\text{行})} =
\begin{bmatrix} 0 & 0 & -\frac{f}{f-n} & -\frac{fn}{f-n} \\ 0 & 0 & -1 & 0 \end{bmatrix},
\qquad
P_{\text{Reversed-Z}}^{(3,4\text{行})} =
\begin{bmatrix} 0 & 0 & \frac{n}{f-n} & \frac{fn}{f-n} \\ 0 & 0 & -1 & 0 \end{bmatrix}
$$

---

## 非线性深度 Z 精度分布与 Reversed-Z

经过透视除法 $z_{\text{ndc}} = z_{\text{clip}} / w_{\text{clip}}$（记观察距离 $d = -z \in [n, f]$）后，深度值 $z_{\text{ndc}}$ 并不是 $d$ 的线性函数，而是呈 $\frac{1}{d}$ 形状剧烈弯曲！以映射进 $[0, 1]$ 深度缓冲的值 $D(d)$ 为例（神奇的是，OpenGL 的 $0.5 z_{\text{ndc}}+0.5$ 与 Vulkan/DX 的 $[0,1]$ 公式完全一致！）：

$$
D(d) = \frac{f}{f - n} - \frac{fn}{(f - n)\,d} = \frac{f(d - n)}{d(f - n)}
$$

代入一组真实游戏场景的参数 $n = 0.1,\; f = 100.0$ 来看看有多触目惊心：

| 观察距离 $d$ | OpenGL $z_{\text{ndc}}\in[-1,1]$ | 常规深度 $D \in [0, 1]$ | Reversed-Z $D_{\text{rev}} \in [0, 1]$ | 深度空间占用解读 |
| :--- | :--- | :--- | :--- | :--- |
| $0.1$（近平面） | $-1.000000$ | $0.000000$ | $1.000000$ | 起点 |
| $0.2$ | $+0.001001$ | $0.500501$ | $0.499499$ | **仅 $0.1\text{m}$ 区间吃掉了 $50\%$ 深度值域！** |
| $1.0$ | $+0.801802$ | $0.900901$ | $0.099099$ | 前 $1\text{m}$ 吃掉了 $90.1\%$ |
| $10.0$ | $+0.981982$ | $0.990991$ | $0.009009$ | $10\text{m}\sim 100\text{m}$ 只剩 **$0.9\%$** 值域 |
| $50.0$ | $+0.997998$ | $0.998999$ | $0.001001$ | 极其拥挤，极易 Z-fighting |
| $100.0$（远平面） | $+1.000000$ | $1.000000$ | $0.000000$ | 终点 |

```svg
<!-- caption: 图 2-3：透视投影非线性深度 D(d) 随距离 d 的分布（n=0.1, f=100）——常规深度将 99% 值域挤在前 10% 距离，Reversed-Z 则让 1/d 弯曲与浮点近零高密度相互抵消 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <!-- 坐标系容器 -->
  <rect x="20" y="18" width="720" height="234" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="380" y="44" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">深度缓冲值 D(d) 曲线 (n = 0.1, f = 100.0，横轴为线性距离 d)</text>

  <!-- 网格线 -->
  <line x1="90" y1="70" x2="690" y2="70" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3"/>
  <line x1="90" y1="108" x2="690" y2="108" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3"/>
  <line x1="90" y1="145" x2="690" y2="145" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3"/>
  <line x1="90" y1="183" x2="690" y2="183" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3"/>

  <!-- 坐标轴 -->
  <line x1="90" y1="220" x2="700" y2="220" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="90" y1="220" x2="90" y2="62" stroke="var(--svg-ink)" stroke-width="1.6"/>

  <!-- Y 轴刻度 -->
  <text x="80" y="74" font-size="11" fill="var(--svg-muted)" text-anchor="end">1.00</text>
  <text x="80" y="112" font-size="11" fill="var(--svg-muted)" text-anchor="end">0.75</text>
  <text x="80" y="149" font-size="11" fill="var(--svg-muted)" text-anchor="end">0.50</text>
  <text x="80" y="187" font-size="11" fill="var(--svg-muted)" text-anchor="end">0.25</text>
  <text x="80" y="224" font-size="11" fill="var(--svg-muted)" text-anchor="end">0.00</text>

  <!-- X 轴刻度: d ∈ [0, 100] -> x = 90 + d * 6 -->
  <text x="90" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">0.1</text>
  <text x="150" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">10</text>
  <text x="240" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">25</text>
  <text x="390" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">50</text>
  <text x="540" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">75</text>
  <text x="690" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">100</text>
  <text x="390" y="250" font-size="11" fill="var(--svg-muted)" text-anchor="middle">视图距离 d = &#x2212;z</text>

  <!-- 常规深度曲线 (rose): y = 220 - D * 150 -->
  <!-- (0.1,0) -> (90.6,220); (0.2,0.5) -> (91.2,145); (0.5,0.8) -> (93,100); (1,0.90) -> (96,85); (2,0.95) -> (102,77.4); (5,0.98) -> (120,72.9); (10,0.991) -> (150,71.4); (50,0.999) -> (390,70.2); (100,1) -> (690,70) -->
  <polyline fill="none" stroke="var(--svg-rose)" stroke-width="2.6"
    points="90.6,220 91.2,145 93,100 96,85 102,77.4 120,72.9 150,71.4 240,70.5 390,70.2 690,70"/>

  <!-- Reversed-Z 曲线 (green): y = 220 - (1-D)*150 -->
  <polyline fill="none" stroke="var(--svg-green)" stroke-width="2.6"
    points="90.6,70 91.2,145 93,190 96,205 102,212.6 120,217.1 150,218.6 240,219.5 390,219.8 690,220"/>

  <!-- 强调 10m 处 Z-fighting 区域 -->
  <rect x="150" y="66" width="540" height="16" fill="var(--svg-rose-soft)" opacity="0.55"/>
  <text x="420" y="96" font-size="11" fill="var(--svg-rose)" text-anchor="middle">常规深度在 d&#x2208;[10,100] 仅剩 0.9% 值域 (float32 尾数极度稀疏)</text>

  <text x="420" y="206" font-size="11" fill="var(--svg-green)" text-anchor="middle">Reversed-Z 将远距离映射近 0 &#x2192; 精准对接 IEEE-754 浮点指数高密度区!</text>

  <!-- 图例 -->
  <line x1="510" y1="54" x2="536" y2="54" stroke="var(--svg-rose)" stroke-width="2.6"/>
  <text x="542" y="58" font-size="11" fill="var(--svg-ink)" text-anchor="start">Standard Z</text>
  <line x1="620" y1="54" x2="646" y2="54" stroke="var(--svg-green)" stroke-width="2.6"/>
  <text x="652" y="58" font-size="11" fill="var(--svg-ink)" text-anchor="start">Reversed-Z</text>
</svg>
```

**为什么 Reversed-Z（配合 32 位浮点深度缓冲 `D32_SFLOAT`）如此强悍？** 因为 IEEE-754 浮点数在靠近 $0$ 处拥有极密指数档位（$[2^{-10}, 2^{-9}]$ 与 $[0.5, 1.0]$ 拥有的可表示刻度数量完全相同！），而在靠近 $1.0$ 处是均匀分布的。常规深度把最需要精度的远处物体全挤在 $0.99\sim 1.0$，等于白白浪费了浮点数靠近 $0$ 的巨大红利；**Reversed-Z 把远平面映到 $0$、近平面映到 $1$（并把深度测试改为 `GREATER_OR_EQUAL`、清屏值为 `0.0`）**，恰好让透视 $\frac{1}{d}$ 曲线的压缩与浮点数靠近 $0$ 的指数加密完美抵消，在几公里大世界中几乎实现了全距离近乎均匀的深度精度！甚至可以将远平面设为无穷大（Infinite Far Plane）！

---

## 完整可运行代码实现

下面的 Python 3 程序完整实现了四元数（含 SLERP 与退化处理）、Rodrigues 旋转、LookAt 视图矩阵、OpenGL 透视投影以及深度精度分析，并与本章所有手算数值逐位对齐。

```python
import math
from dataclasses import dataclass


@dataclass(frozen=True)
class Vec3:
    x: float
    y: float
    z: float

    def __add__(self, o: "Vec3") -> "Vec3": return Vec3(self.x + o.x, self.y + o.y, self.z + o.z)
    def __sub__(self, o: "Vec3") -> "Vec3": return Vec3(self.x - o.x, self.y - o.y, self.z - o.z)
    def __mul__(self, s: float) -> "Vec3": return Vec3(self.x * s, self.y * s, self.z * s)
    def dot(self, o: "Vec3") -> float: return self.x * o.x + self.y * o.y + self.z * o.z
    def cross(self, o: "Vec3") -> "Vec3":
        return Vec3(self.y * o.z - self.z * o.y, self.z * o.x - self.x * o.z, self.x * o.y - self.y * o.x)
    def norm(self) -> float: return math.sqrt(self.dot(self))
    def normalized(self) -> "Vec3": return self * (1.0 / self.norm())


@dataclass(frozen=True)
class Quat:
    w: float
    x: float
    y: float
    z: float

    @staticmethod
    def from_axis_angle(axis: Vec3, rad: float) -> "Quat":
        k = axis.normalized()
        half = 0.5 * rad
        s = math.sin(half)
        return Quat(math.cos(half), k.x * s, k.y * s, k.z * s)

    def __mul__(self, o: "Quat") -> "Quat":
        return Quat(
            self.w * o.w - self.x * o.x - self.y * o.y - self.z * o.z,
            self.w * o.x + self.x * o.w + self.y * o.z - self.z * o.y,
            self.w * o.y - self.x * o.z + self.y * o.w + self.z * o.x,
            self.w * o.z + self.x * o.y - self.y * o.x + self.z * o.w,
        )

    def conj(self) -> "Quat": return Quat(self.w, -self.x, -self.y, -self.z)
    def dot(self, o: "Quat") -> float: return self.w * o.w + self.x * o.x + self.y * o.y + self.z * o.z
    def normalized(self) -> "Quat":
        inv = 1.0 / math.sqrt(self.dot(self))
        return Quat(self.w * inv, self.x * inv, self.y * inv, self.z * inv)

    def rotate(self, v: Vec3) -> Vec3:
        res = self * Quat(0.0, v.x, v.y, v.z) * self.conj()
        return Vec3(res.x, res.y, res.z)


def rodrigues_rotate(v: Vec3, axis: Vec3, rad: float) -> Vec3:
    k = axis.normalized()
    c, s = math.cos(rad), math.sin(rad)
    return v * c + k.cross(v) * s + k * (k.dot(v) * (1.0 - c))


def slerp(q1: Quat, q2: Quat, t: float) -> Quat:
    d = q1.dot(q2)
    if d < 0.0:
        q2 = Quat(-q2.w, -q2.x, -q2.y, -q2.z)
        d = -d
    if d > 0.9995:
        return Quat(
            q1.w + t * (q2.w - q1.w), q1.x + t * (q2.x - q1.x),
            q1.y + t * (q2.y - q1.y), q1.z + t * (q2.z - q1.z),
        ).normalized()
    omega = math.acos(max(-1.0, min(1.0, d)))
    sin_o = math.sin(omega)
    w1 = math.sin((1.0 - t) * omega) / sin_o
    w2 = math.sin(t * omega) / sin_o
    return Quat(
        w1 * q1.w + w2 * q2.w, w1 * q1.x + w2 * q2.x,
        w1 * q1.y + w2 * q2.y, w1 * q1.z + w2 * q2.z,
    )


def look_at(eye: Vec3, center: Vec3, up: Vec3) -> list[list[float]]:
    z = (eye - center).normalized()
    x = up.cross(z).normalized()
    y = z.cross(x)
    return [
        [x.x, x.y, x.z, -x.dot(eye)],
        [y.x, y.y, y.z, -y.dot(eye)],
        [z.x, z.y, z.z, -z.dot(eye)],
        [0.0, 0.0, 0.0, 1.0],
    ]


def perspective_gl(fov_deg: float, aspect: float, n: float, f: float) -> list[list[float]]:
    tan_h = math.tan(math.radians(fov_deg) * 0.5)
    return [
        [1.0 / (aspect * tan_h), 0.0, 0.0, 0.0],
        [0.0, 1.0 / tan_h, 0.0, 0.0],
        [0.0, 0.0, -(f + n) / (f - n), -(2.0 * f * n) / (f - n)],
        [0.0, 0.0, -1.0, 0.0],
    ]


def mul_mat4_vec4(m: list[list[float]], v: tuple[float, float, float, float]) -> tuple[float, ...]:
    return tuple(sum(m[r][c] * v[c] for c in range(4)) for r in range(4))


if __name__ == "__main__":
    # 1. Rodrigues 与四元数一致性校验
    axis, v = Vec3(0, 1, 1), Vec3(1, 0, 0)
    vr = rodrigues_rotate(v, axis, math.pi / 2)
    q = Quat.from_axis_angle(axis, math.pi / 2)
    vq = q.rotate(v)
    print(f"Rodrigues: ({vr.x:.4f}, {vr.y:.4f}, {vr.z:.4f})")
    print(f"Quat:      q=({q.w:.4f}, {q.x:.4f}, {q.y:.4f}, {q.z:.4f}) -> ({vq.x:.4f}, {vq.y:.4f}, {vq.z:.4f})")

    # 2. SLERP 0deg -> 120deg 绕 Y 轴
    qa = Quat(1, 0, 0, 0)
    qb = Quat.from_axis_angle(Vec3(0, 1, 0), math.radians(120))
    for t in (0.25, 0.5, 0.75):
        qt = slerp(qa, qb, t)
        deg = math.degrees(2.0 * math.acos(max(-1.0, min(1.0, qt.w))))
        print(f"SLERP t={t:.2f}: ({qt.w:.4f}, {qt.x:.4f}, {qt.y:.4f}, {qt.z:.4f}) angle={deg:.2f} deg")

    # 3. LookAt & OpenGL 透视投影样本点
    V = look_at(Vec3(3, 2, 5), Vec3(0, 0, 0), Vec3(0, 1, 0))
    print(f"LookAt eye mapped: {[round(c, 4) for c in mul_mat4_vec4(V, (3, 2, 5, 1))]}")
    P = perspective_gl(60.0, 16.0 / 9.0, 1.0, 101.0)
    clip = mul_mat4_vec4(P, (2.0, 1.0, -5.0, 1.0))
    ndc = tuple(c / clip[3] for c in clip[:3])
    print(f"Clip: {[round(c, 4) for c in clip]}  NDC: {[round(c, 4) for c in ndc]}")
```

预期输出如下：

```text
Rodrigues: (0.0000, 0.7071, -0.7071)
Quat:      q=(0.7071, 0.0000, 0.5000, 0.5000) -> (0.0000, 0.7071, -0.7071)
SLERP t=0.25: (0.9659, 0.0000, 0.2588, 0.0000) angle=30.00 deg
SLERP t=0.50: (0.8660, 0.0000, 0.5000, 0.0000) angle=60.00 deg
SLERP t=0.75: (0.7071, 0.0000, 0.7071, 0.0000) angle=90.00 deg
LookAt eye mapped: [0.0, 0.0, 0.0, 1.0]
Clip: [1.9486, 1.7321, 3.08, 5.0]  NDC: [0.3897, 0.3464, 0.616]
```

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 物体绕世界原点公转或被斜向拉扁 | 矩阵乘法顺序写反（写成 $S\cdot R\cdot T$），或混淆了行主序/列主序与左乘/右乘 | 列向量右乘务必按 `T * R * S`；上传 GPU 时确认 GLSL/HLSL 存储布局（OpenGL 默认列主序） |
| 角色骨骼动画切换时突然原地转 $360^\circ$ | 两个单位四元数 $q_1\cdot q_2 < 0$，SLERP 沿着超球面走了远弧 | 插值前检测点积符号，为负时翻转 $q_2 \leftarrow -q_2$ 强制走最短弧 |
| 连续累计四元数旋转后模型缓慢膨胀或缩小 | 多次浮点四元数乘法累积漂移，导致 $\|q\| \ne 1$ | 每帧或定期执行 `q = q.normalized()` 保持单位超球面约束 |
| 远景墙壁与贴花剧烈闪烁（Z-fighting） | 近平面 $n$ 设得过小（如 `0.001`）且 $f$ 很大，常规深度值域在远处坍缩 | 尽量增大 $n$（如 `0.1`~`0.5`）并控制 $f/n$；现代引擎强烈建议改用浮点 **Reversed-Z** |
| 透视矩阵投影后物体上下左右全反转 | 把正数近远距 $n,f$ 与视图空间负 $z$ 混用，导致 `w_clip = z < 0` | 严格检查推导约定：视图空间沿 $-Z$ 观看时，第 4 行必须为 `(0, 0, -1, 0)`，确保可见点 $w_{\text{clip}} > 0$ |

---

## 本章小结

本章完整贯通了现代三维图形流水线从局部空间到规范化设备坐标（NDC）的代数链条：

- **齐次坐标**通过 $w=1$（点）和 $w=0$（向量）将平移转化为四维错切，使得 $M_{\text{MVP}} = P\cdot V\cdot M$ 得以用矩阵结合律一次合成。
- **旋转表示演进**：Rodrigues 公式给出了轴角旋转的闭式解；欧拉角存在 $\beta=\pm 90^\circ$ 的万向锁秩降；单位四元数借助半角三明治积 $q v q^*$ 与 SLERP 插值实现无死锁、恒角速度的平滑旋转。
- **LookAt 与透视投影**：视图矩阵是相机正交基的转置加反向平移；透视矩阵先用 $M_{\text{persp}\to\text{ortho}}$ 挤压视锥再接正交矩阵，并引入关键的 $w_{\text{clip}} = -z$。
- **非线性深度**：透视除法后的深度呈 $\frac{1}{d}$ 剧烈前密后疏，工程上使用 Reversed-Z 配合 `D32_SFLOAT` 可完美抵消精度坍缩。

至此，顶点已经抵达裁剪空间（Clip Space）。下一章我们将接过接力棒，深入 **齐次裁剪、透视除法、Bresenham 画线、Edge Function 三角形光栅化、$\frac{1}{z}$ 透视矫正插值以及 MSAA/FXAA 抗锯齿**，亲手写出一个能输出 PPM 图像的迷你软件光栅化器！

---

## 动手练习与思考题

**练习 1（齐次坐标仿射验证与矩阵顺序）**：设点 $P = (2, 0, 0, 1)^\top$，先绕 $Z$ 轴逆时针旋转 $90^\circ$ 再沿 $X$ 轴平移 $3$ 个单位，与先平移再旋转相比，分别算出两种情况下的结果，并说明哪一个对应 $T(3,0,0)R_z(90^\circ)$。

<details>
<summary>参考答案与解题思路</summary>

1. 先旋转再平移，对应右乘表达式 $P_1 = T(3,0,0) R_z(90^\circ) P$：
   - $R_z(90^\circ)(2,0,0,1)^\top = (0, 2, 0, 1)^\top$
   - $T(3,0,0)(0,2,0,1)^\top = (3, 2, 0, 1)^\top$
2. 先平移再旋转，对应 $P_2 = R_z(90^\circ) T(3,0,0) P$：
   - $T(3,0,0)(2,0,0,1)^\top = (5, 0, 0, 1)^\top$
   - $R_z(90^\circ)(5,0,0,1)^\top = (0, 5, 0, 1)^\top$

可见 $P_1 \ne P_2$，矩阵乘法不可交换。

</details>

**练习 2（四元数旋转组合验证）**：分别绕 $X$ 轴旋转 $90^\circ$ 的四元数 $q_x$ 与绕 $Y$ 轴旋转 $90^\circ$ 的四元数 $q_y$，写出它们的值并计算先绕 $X$ 再绕 $Y$ 旋转的组合四元数 $q = q_y q_x$，再用 $q$ 作用到向量 $(0, 1, 0)^\top$ 验证结果。

<details>
<summary>参考答案与解题思路</summary>

半角为 $45^\circ$（记 $s = \frac{\sqrt{2}}{2}$）：

$$
q_x = (s, s, 0, 0), \qquad q_y = (s, 0, s, 0)
$$

按 Grassmann 积展开 $q = q_y q_x$（注意 $\mathbf{j}\mathbf{i} = -\mathbf{k}$）：

$$
q = (s^2,\; s^2,\; s^2,\; -s^2) = \left(\frac{1}{2},\; \frac{1}{2},\; \frac{1}{2},\; -\frac{1}{2}\right)
$$

直觉校验：$(0, 1, 0)$ 先绕 $+X$ 旋 $90^\circ$ 到 $(0, 0, 1)$；再绕 $+Y$ 旋 $90^\circ$ 到 $(1, 0, 0)$。

用四元数验算：先算 $q(0,0,1,0) = (\frac{1}{2}, \frac{1}{2}, \frac{1}{2}, -\frac{1}{2})(0,0,1,0) = (-\frac{1}{2}, \frac{1}{2}, \frac{1}{2}, \frac{1}{2})$；再右乘 $q^* = (\frac{1}{2}, -\frac{1}{2}, -\frac{1}{2}, \frac{1}{2})$，实部为 $-\frac{1}{4}+\frac{1}{4}+\frac{1}{4}-\frac{1}{4}=0$，虚部为 $(1, 0, 0)$！严格吻合。

</details>

**练习 3（深度分辨率定量估算）**：使用 24 位无符号整数深度缓冲（`UNORM24`，共 $2^{24}-1 \approx 1.677\times 10^7$ 个离散刻度），配合 OpenGL 常规投影 $n=0.1, f=1000$。请用导数 $\left|\frac{dD}{dd}\right|$ 估算在距离 $d = 1\text{m}$ 与 $d = 500\text{m}$ 处，相邻两个深度刻度所能分辨的最小物理距离 $\Delta d$ 各是多少？

<details>
<summary>参考答案与解题思路</summary>

已知 $D(d) = \frac{f}{f-n} - \frac{fn}{(f-n)d}$，对 $d$ 求导得：

$$
\frac{dD}{dd} = \frac{fn}{(f - n)\,d^2}
$$

反过来，一个深度最小步长 $\Delta D = \frac{1}{2^{24}-1} \approx 5.96\times 10^{-8}$ 对应的最小可分辨物理距离约为：

$$
\Delta d \approx \frac{(f - n)\,d^2}{fn}\,\Delta D
$$

代入 $n=0.1, f=1000 \implies \frac{f-n}{fn} = \frac{999.9}{100} \approx 9.999$：

- 在 $d = 1\text{m}$ 处：$\Delta d \approx 9.999 \times 1^2 \times 5.96\times 10^{-8} \approx 5.96\times 10^{-7}\text{m}$（约 $0.6$ 微米，精度过剩）。
- 在 $d = 500\text{m}$ 处：$\Delta d \approx 9.999 \times 250000 \times 5.96\times 10^{-8} \approx 0.149\text{m}$（约 **$15$ 厘米**！如果两层墙纸间距小于 $15\text{cm}$，远处必然剧烈 Z-fighting！）。

</details>

**练习 4（无穷远平面的 Reversed-Z 矩阵）**：当我们将远平面推向极限 $f \to +\infty$ 时，请化简 Reversed-Z 的投影矩阵第 3、4 行，说明这在开放世界渲染中有何优势，并检验近平面 $z=-n$ 和无穷远处 $z\to -\infty$ 的映射值。

<details>
<summary>参考答案与解题思路</summary>

对常规 Reversed-Z 第 3 行元素取 $f \to +\infty$ 的极限：

$$
\lim_{f\to\infty} \frac{n}{f - n} = 0, \qquad \lim_{f\to\infty} \frac{fn}{f - n} = n
$$

因此第 3、4 行坍缩成极其简洁优雅的形式：

$$
P_{\text{RevZ},\infty}^{(3,4\text{行})} = \begin{bmatrix} 0 & 0 & 0 & n \\ 0 & 0 & -1 & 0 \end{bmatrix}
$$

这意味着 $z_{\text{ndc}} = \frac{n}{-z} = \frac{n}{d}$！检验边界：$z=-n$ 时 $z_{\text{ndc}} = 1.0$；$z\to -\infty$ 时 $z_{\text{ndc}} \to 0.0$。优势极其明显：再也无需纠结远裁剪面放 1km 还是 100km、无需担心远处山脉和天空盒被远平面裁掉，而且浮点深度精度只取决于 $n$！

</details>
