---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 1
series_title: 计算机图形学
tags: [图形学, 线性代数, 重心坐标]
title: 计算机图形学 01 · 图形学数学与坐标空间
summary: 从程序员视角重学图形学数学：把点积叉积、重心坐标与手性转换写成可运行代码，学会排查退化法线、NaN 污染和模型翻面，附面试题、排错步骤与实战任务。
---

## 本章目标与前置知识

渲染一幅三维图像，归根结底是在做两件事：**确定空间中的几何关系**（射线打中哪个三角形、像素落在哪条边内侧、光源从哪个角度照过来），以及**在不同观察者的坐标系之间把数字搬过去**。数学课会从公理和证明讲起；这一版反过来——先告诉你每个运算在代码里长什么样、写错了会怎样，再把推导折起来，想看再展开。

学完本章，你应当能独立完成下面这些程序员任务：

1. **能写出**点与向量分离的 `Point3` / `Vec3` 类型，并在归一化前用平方长度拦住退化三角形和零向量，避免一个 `NaN` 传染整屏。
2. **能实现并自检**点积与叉积：背面剔除、半空间测试、三角形法线与面积；算完能用“法线与两条边点积是否为 0”判断自己有没有写错。
3. **能构造**相机或物体局部坐标系：用 Gram-Schmidt 从 `forward` 和 `up` 建立正交基，遇到两者共线时切换到备用上方向，而不是让画面消失。
4. **能实现** 2D / 3D 重心坐标并判断点在三角形内、外还是边上；能解释为什么屏幕空间重心坐标不能直接拿来插值 UV（第 3 章展开）。
5. **能说清** OpenGL、Vulkan、Direct3D、Unity、Unreal 的手性/上方向/深度范围差异，处理模型导入后“正面透明”、镜像后法线反向等问题。
6. **面试能答**“点积叉积有什么用”“法线为什么不能直接乘模型矩阵”“重心坐标怎么算”这类高频基础题，并能在纸上写出关键公式、在编辑器里写出可运行版本。

前置知识只需高中平面向量、基础三角函数，以及 $2\times 2$、$3\times 3$ 行列式展开；忘了也没关系，本章要用到的展开式都放在折叠块里。建议的读法是：每节先看正文的“用在哪”和代码，把结论跑通；遇到数值异常、符号疑点或面试追问时，再点开对应的数学推导。第一遍完全可以跳过折叠内容。

---

## 程序员视角：这章用在哪

如果你在写客户端、游戏、三维可视化、CAD 或几何处理工具，这章几乎每天都在用。模型导入后要先算顶点法线；相机控制器每帧要重建观察矩阵和视锥；GPU 的背面剔除、视锥裁剪、阴影贴图采样，底层都在做点积判符号、叉积定方向。three.js、Babylon.js、Unity、Unreal、Blender、PBRT、GLM 这些你迟早会碰的项目，API 名字不同，但 `dot`、`cross`、`normalize` 的语义一致，`lookAt` 等约定则要核对手性。会手推的人调试时能直接问：“这个法线反了，是三角形绕序问题还是手性转换问题？”不会的人只能把参数一个个试过去。

不做图形也未必用不上。做数据、推荐和检索，余弦相似度就是点积，向量归一化与内积排序天天出现；做音视频和 CV，二维有向面积、重心坐标、点在多边形内判定会用于 ROI、贴纸跟踪、透视变形；做机器人、嵌入式、AR，位姿与坐标系转换、表面法线估计是刚需；做后端与地图应用，GeoJSON 里判断点是否落在三角形/多边形内、算点到边的有向距离也用同一套语言。更现实的是面试：图形岗、引擎岗、游戏客户端、GPU 驱动、AR/VR 岗位会把点积叉积、手性、重心坐标当基础筛选题，答不上来会直接暴露“只会调 API”。

哪些内容第一遍可以跳过？Gram-Schmidt 的 MGS 浮点稳定性、伪向量与镜像矩阵的严格证明、三维重心坐标的完整叉积推导，日常业务里很少手写；但你得知道它们存在，知道出问题时去哪一节查。真正要练熟的是：**符号判断、退化保护、法线/面积/重心坐标的代码实现，以及用点积做自检**。建议边读边开一个 Python REPL，把每段代码跑一遍，再改几个输入，专门观察零向量、共线、镜像这几种坏情况。

- **真实场景**：模型导入导出、相机控制、碰撞检测、视锥剔除、贴图/法线/切线空间计算、2D 交互命中测试。
- **常见技术栈**：GLM / Eigen / three.js / Unity `Vector3` / Unreal `FVector` / Python NumPy；WebGL、WebGPU、OpenGL、Vulkan；Blender 插件和资产管线工具。
- **面试关联**：点积的四个用途、叉积右手定则、法线矩阵（第 5 章）、重心坐标与透视插值（第 3 章）、RH/LH 转换的连锁反应。
- **可以晚点看**：MGS 稳定性、伪向量证明、3D 重心坐标的完整推导；第一遍抓住“符号 + 退化保护 + 自检”。
- **最快的自检**：法线与两条边点积应为 0；三点绕序的有向面积符号要一致；镜像后行列式变号，绕序和法线问题会同时出现。

---

## 点与向量：位置与位移的本质边界

在 C++ 或 Python 里，初学者常定义一个万能的 `struct Vec3 { float x, y, z; }`，既当顶点位置，又当速度、法线和颜色。内存上确实都是三个数，但在几何语义上，**点（Point）** 和 **向量（Vector）** 是两个不同的对象。混用不会立刻报错，却会在某次平移、镜像或插值时，以“模型整体漂移”“法线反向”的形式找上门。

### 仿射空间中的封闭运算

向量刻画**方向与长度（位移）**，没有绝对的起点；两个箭头只要方向和长度相同，就是同一个向量。点刻画**绝对位置**，脱离坐标系原点谈位置没有意义——把原点从赤道挪到北极，“北京”和“上海”的坐标分量会剧变，但它们是同一个物理地点。

判断一个组合是否合法，只要看它换原点后会不会额外漂移。下面这张表建议贴在显示器旁边：

| 运算表达式 | 结果类型 | 几何意义 | 是否合法（与原点无关） |
| :--- | :--- | :--- | :--- |
| `u + v` | 向量 | 两次位移合成 | 合法 |
| `P + v` | 点 | 点沿位移移动到新位置 | 合法 |
| `Q - P` | 向量 | 从 P 指向 Q 的位移 | 合法 |
| `P + Q` | 无意义 | 依赖原点选取 | **非法** |
| `(1 - t)P + tQ` | 点 | 线段插值（权重和为 1） | 合法 |
| `aA + bB + cC`（`a+b+c=1`） | 点 | 三角形平面上的点 | 合法 |

最后两行的关键在**权重之和为 1**：这样的组合叫**仿射组合（Affine Combination）**。换一个原点，结果只会跟着原点一起平移，代表的还是同一个物理点；权重和不为 1 时，换原点会额外多漂移一截，因此没有几何意义。第 2 章把点补成 `w=1`、向量补成 `w=0`，就是把这条规则编码进 4×4 矩阵。

<details>
<summary>数学推导（可选看）：仿射组合为什么与原点无关</summary>

**原点平移后的坐标。** 假设坐标系原点平移了 $-\mathbf{t}$，则每个点的坐标变为 $P_i' = P_i + \mathbf{t}$。对权重为 $w_i$ 的组合：

$$
\sum_{i=1}^{k} w_i P_i' = \sum_{i=1}^{k} w_i (P_i + \mathbf{t}) = \sum_{i=1}^{k} w_i P_i + \left(\sum_{i=1}^{k} w_i\right)\mathbf{t}
$$

当 $\sum_{i=1}^{k} w_i = 1$ 时，结果等于原组合加上 $\mathbf{t}$，恰好与“同一个物理点在新原点下的坐标”一致，所以该组合合法。取 $k=3$、$w_i = 1/3$，得到三角形重心 $M = (A+B+C)/3$，它是仿射组合。

**为什么 `0.5A + 0.5B + 0.5C` 不合法。** 此时权重和为 $1.5$。平移后：

$$
Q' = Q + 1.5\mathbf{t} \ne Q + \mathbf{t}
$$

多出来的 $0.5\mathbf{t}$ 会随着观察原点的选取而漂移，因此 $Q$ 不对应任何固定的几何位置。这就是“权重和必须为 1”的代数原因，也是第 3 章用 $\alpha+\beta+\gamma=1$ 做重心坐标的起点。

</details>

> [!IMPORTANT]
> 编写大型渲染器（如 PBRT 或游戏引擎数学库）时，强烈建议区分 `Point3f`、`Vector3f` 与 `Normal3f` 三种类型（哪怕底层内存布局都是 3 个 `float`）。这样编译器能在编译期直接拦截“把两个点相加”或“用平移矩阵作用在方向向量上”这类隐蔽缺陷；第 5 章你还会看到，`Normal3f` 在非均匀缩放下的变换矩阵与 `Vector3f` 截然不同。

### 范数、单位向量与欧氏距离

求长度、归一化是图形代码里最高频的操作之一：光照方向、法线、视线、射线方向都要求单位长度。代码里通常拆成两个函数：`length_sq()` 返回平方长度，`normalized()` 才真正开方并做除法。

工程上有三条经验：

1. **比较远近只比平方长度**，省掉 `sqrt`；只有需要真实距离或归一化时才开方。
2. **归一化前先检查平方长度**（例如阈值 `1e-12`），太小就抛错、跳过该面或回退默认法线，绝不硬除。
3. **不要假设外部数据一定干净**：模型里可能有重复顶点、共线三点、零长度法线；一旦产生 `NaN`，它会污染颜色缓冲、Bloom 卷积核和后续所有帧，最后表现成整片黑块或亮斑，极难反查。

<details>
<summary>数学推导（可选看）：范数定义与零向量阈值为什么用平方长度</summary>

向量 $\mathbf{v}=(v_x,v_y,v_z)$ 的欧氏长度（$L_2$ 范数）为：

$$
\|\mathbf{v}\| = \sqrt{v_x^2+v_y^2+v_z^2}, \qquad \hat{\mathbf{v}} = \frac{\mathbf{v}}{\|\mathbf{v}\|}
$$

判断 $\|\mathbf{v}\|^2 > \varepsilon^2$ 与判断 $\|\mathbf{v}\| > \varepsilon$ 等价，但前者不用开方。工程上常直接写成“平方长度大于 `1e-12`”，此时实际长度阈值约为 `1e-6`；阈值应按数据尺度选取：场景单位是米时 `1e-12` 已经非常宽松，场景单位是毫米时应相应调整。判断两段距离谁更近时，比较平方距离即可，因为平方函数在非负区间单调递增。

</details>

一段可直接运行的安全归一化函数：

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

---

## 点积与叉积：图形学的两大几何引擎

三维图形学里超过八成的几何判定，最终都可以化简为点积和叉积的组合。把它们当成两个“几何查询函数”来记，比背坐标公式有用得多。

### 点积：投影、夹角与半空间

点积把两个向量压成一个标量，回答三个问题：**投影有多长、夹角是锐还是钝、点落在平面的哪一侧**。代码里就是三次乘加。它的代数定义与几何意义等价：

$$
\mathbf{a}\cdot\mathbf{b} = a_xb_x + a_yb_y + a_zb_z = \|\mathbf{a}\|\,\|\mathbf{b}\|\cos\theta
$$

**为什么这个式子有用？** 因为符号和大小各自携带信息：大小给出投影长度，符号给出方向关系。四个高频用途：

1. **投影与分量分解**：若 `u` 是单位方向，`a·u` 就是 `a` 在 `u` 上的有符号投影长度；平行分量为 `(a·u)u`，垂直分量为 `a` 减去平行分量。镜面反射向量 `r = i - 2(i·n)n` 也由这个分解推出，第 5 章会反复用。
2. **夹角与朝向**：不需要昂贵的 `acos`，看符号就够：`a·b > 0` 为锐角（大致同向），等于 0 垂直，小于 0 为钝角（大致背向）。真要角度时要先 `clamp` 再 `acos`。
3. **背面剔除**：闭合网格里，若面法线 `n` 与指向相机的视线 `v` 满足 `n·v <= 0`，该面背对相机，可丢弃。平均能省掉约一半片元计算；但双面材质、薄片、透明物体和法线贴图场景要谨慎使用。
4. **半空间与平面测试**：给定平面上一点 `P0` 和单位法线 `n`，点 `Q` 的有符号距离为 `(Q-P0)·n`；正负号直接告诉你它在平面哪侧。视锥裁剪、BSP 划分、碰撞检测都靠它。

<details>
<summary>数学推导（可选看）：点积的代数式与几何式为什么相等</summary>

取 $\mathbf{a}$ 与 $\mathbf{b}$ 构成三角形的第三边 $\mathbf{c}=\mathbf{a}-\mathbf{b}$，由余弦定理：

$$
\|\mathbf{a}-\mathbf{b}\|^2 = \|\mathbf{a}\|^2+\|\mathbf{b}\|^2-2\|\mathbf{a}\|\|\mathbf{b}\|\cos\theta
$$

用分量展开左边：

$$
\|\mathbf{a}-\mathbf{b}\|^2 = \|\mathbf{a}\|^2+\|\mathbf{b}\|^2-2(a_xb_x+a_yb_y+a_zb_z)
$$

两式消去 $\|\mathbf{a}\|^2+\|\mathbf{b}\|^2$，再除以 $-2$，即得

$$
\mathbf{a}\cdot\mathbf{b} = a_xb_x+a_yb_y+a_zb_z = \|\mathbf{a}\|\,\|\mathbf{b}\|\cos\theta
$$

点积满足交换律、分配律与数乘结合律，在 SIMD（如 AVX 的乘加指令）或 GPU 的 FMA 指令上只需很少的周期。工程上还有一个容易忽略的推论：单位向量的点积就是夹角余弦，因此很多“夹角比较”可以退化成点积比较，既避免 `acos` 的开销，也避免定义域误差。

</details>

### 叉积：法线、面积与绕序

点积输出标量，叉积输出一个同时垂直于两个输入向量的**新向量**。它回答“这个面朝哪边”和“这三个点围成的面积多大”。在右手坐标系下，它由行列式定义：

$$
\mathbf{a}\times\mathbf{b} = \begin{vmatrix} \mathbf{i} & \mathbf{j} & \mathbf{k} \\ a_x & a_y & a_z \\ b_x & b_y & b_z \end{vmatrix} = \begin{bmatrix} a_yb_z-a_zb_y \\ a_zb_x-a_xb_z \\ a_xb_y-a_yb_x \end{bmatrix}
$$

必须记住的性质不多，但每条都常考：

- **反交换律**：`b×a = -(a×b)`，交换顺序结果反号。
- **自叉积为零**：`a×a = 0`；任意共线向量的叉积都是零向量，退化三角形就卡在这里。
- **不满足结合律**：一般 `(a×b)×c ≠ a×(b×c)`，括号不能乱搬。
- **模长等于平行四边形面积**，三角形面积是它的一半：

$$
\|\mathbf{a}\times\mathbf{b}\| = \|\mathbf{a}\|\,\|\mathbf{b}\|\sin\theta, \qquad \operatorname{Area}(\triangle ABC)=\frac{1}{2}\|(B-A)\times(C-A)\|
$$

方向由**右手定则**决定：四指从 `a` 沿较小夹角弯向 `b`，大拇指指向 `a×b`。于是有基向量循环 `i×j=k`、`j×k=i`、`k×i=j`。否定这条规则或换到左手系，叉积的几何方向会反过来——第 1 章后半会专门讲。

```python
import math

def safe_normalize(v, eps=1e-12):
    """输入 (x, y, z)；平方长度过小返回 None，而不是产生 NaN"""
    len_sq = v[0] * v[0] + v[1] * v[1] + v[2] * v[2]
    if len_sq <= eps:
        return None
    inv = 1.0 / math.sqrt(len_sq)
    return (v[0] * inv, v[1] * inv, v[2] * inv)

print(safe_normalize((3, 4, 0)))  # (0.6000000000000001, 0.8, 0.0)：浮点表示误差，比较时用容差
print(safe_normalize((0, 0, 0)))  # None：调用方决定跳过该面或使用默认法线
```

> [!TIP]
> **CCW 绕序约定**：从三角形正面看去，若顶点 `A → B → C` 呈逆时针排列，则 `(B-A)×(C-A)` 恰好指向观察者。这就是 OpenGL 等图形 API 把逆时针三角形定义为“正面”的几何原因；Vulkan、Direct3D 的正面绕序还受屏幕坐标方向与 `frontFace` 状态影响，接入时以具体 API 的坐标约定为准。计算平滑顶点法线时，先把每个相邻面的**未归一化叉积**相加再归一化，等同于按三角形面积自动加权：既省掉每个面的开方，又能让细长小三角形不至于扭曲曲面法线。若先归一化再相加，法线会被小面片拉偏。

<details>
<summary>数学推导（可选看）：行列式、反对称矩阵与面积恒等式</summary>

**叉积的分量形式。** 按第一行展开形式行列式，得到：

$$
\mathbf{a}\times\mathbf{b} = \begin{bmatrix} a_yb_z - a_zb_y \\ a_zb_x - a_xb_z \\ a_xb_y - a_yb_x \end{bmatrix}
$$

**矩阵形式。** 定义反对称矩阵

$$
[\mathbf{a}]_{\times} = \begin{bmatrix} 0 & -a_z & a_y \\ a_z & 0 & -a_x \\ -a_y & a_x & 0 \end{bmatrix}
$$

则 $\mathbf{a}\times\mathbf{b} = [\mathbf{a}]_{\times}\mathbf{b}$。这个形式在第 2 章推导 Rodrigues 旋转公式时会再次出现。

**模长与面积。** 由拉格朗日恒等式：

$$
\|\mathbf{a}\times\mathbf{b}\|^2 = \|\mathbf{a}\|^2\|\mathbf{b}\|^2 - (\mathbf{a}\cdot\mathbf{b})^2 = \|\mathbf{a}\|^2\|\mathbf{b}\|^2\sin^2\theta
$$

因此 $\|\mathbf{a}\times\mathbf{b}\| = \|\mathbf{a}\|\|\mathbf{b}\|\sin\theta$。三角形 $\triangle ABC$ 以 $B-A$、$C-A$ 为邻边，面积为平行四边形面积的一半，即

$$
\operatorname{Area}(\triangle ABC) = \frac{1}{2}\|(B-A)\times(C-A)\|
$$

**绕序自检。** 在右手系中，若从正面看 `A→B→C` 为逆时针，则 `(B-A)×(C-A)` 指向观察者；若算出反向，优先检查顶点索引顺序，其次检查坐标系手性。

</details>

### 手算算例一：三维三角形法线与面积

给定三维三角形顶点 `T0 = (1, 0, 0)`、`T1 = (2, 2, 0)`、`T2 = (0, 1, 2)`。先算两条边 `e1 = (1, 2, 0)`、`e2 = (-1, 1, 2)`，叉积得到 `N = (4, -2, 3)`。于是长度约 `5.3852`，三角形面积约 `2.6926`，单位法线约 `(0.7428, -0.3714, 0.5571)`。

比数字更重要的是自检：`N` 与 `e1`、`e2` 的点积都应该为 0。如果其中一个明显不为 0，先查叉积分量顺序，再查边向量是否取反。完整手算过程放在下面的折叠里，本章末尾的 Python 代码会逐项复现。

<details>
<summary>数学推导（可选看）：例一完整手算与正交自检</summary>

1. 边向量：

   $$
   \mathbf{e}_1 = T_1-T_0=(1,2,0), \qquad \mathbf{e}_2 = T_2-T_0=(-1,1,2)
   $$

2. 叉积：

   $$
   \mathbf{N}=\mathbf{e}_1\times\mathbf{e}_2
   =\begin{bmatrix}2\cdot2-0\cdot1\\0\cdot(-1)-1\cdot2\\1\cdot1-2\cdot(-1)\end{bmatrix}
   =\begin{bmatrix}4\\-2\\3\end{bmatrix}
   $$

3. 模长与面积：

   $$
   \|\mathbf{N}\|=\sqrt{4^2+(-2)^2+3^2}=\sqrt{29}\approx5.3852, \qquad
   \operatorname{Area}=\frac{\sqrt{29}}{2}\approx2.6926
   $$

4. 单位法线：

   $$
   \hat{\mathbf{n}}=\frac{1}{\sqrt{29}}(4,-2,3)\approx(0.7428,-0.3714,0.5571)
   $$

5. 自检：

   $$
   \mathbf{N}\cdot\mathbf{e}_1=4(1)+(-2)(2)+3(0)=0, \qquad
   \mathbf{N}\cdot\mathbf{e}_2=4(-1)+(-2)(1)+3(2)=0
   $$

两项都为 0，说明法线同时垂直于两条边，计算正确。若只有一项不为 0，通常是叉积分量符号写错；若两项都不为 0，先检查边向量是否用成了 `T2-T1` 之类的其他边。

</details>

---

## 标准正交基与 Gram-Schmidt 正交化

向量本身没有“数字”，只有选定一组基向量之后才有坐标。图形学里最理想的是**标准正交基（Orthonormal Basis, ONB）**：三个基向量两两垂直、长度都为 1。它的好处非常直接：求任意向量在该基下的坐标只需三次点积，不必解线性方程组；由基向量拼成的矩阵的逆等于转置；相机、切线空间（第 5 章 TBN）、半球采样（第 7 章）都依赖它。

从两个不垂直的向量构造 ONB 的过程就是 **Gram-Schmidt**：先归一化第一个方向；把第二个向量在第一个方向上的投影减掉，再归一化；第三个轴直接用叉积补齐（右手系）。相机 `LookAt` 就是它的典型应用：`z = normalize(eye - center)`，`x = normalize(worldUp × z)`，`y = z × x`（第 2 章会完整展开）。

工程上要防两类退化：

1. **输入长度为零或两向量共线**：归一化时除零，或投影后剩余长度为零。每一步归一化都要先检查平方长度。
2. **`up` 与视线共线**：俯视或仰视时，`worldUp × forward` 接近零，相机基无法确定，画面会消失或全黑。做法是检测 `|dot(forward, up)| > 0.999` 时切换到备用上方向（例如 `(0, 0, 1)` 或 `(1, 0, 0)`）。

<details>
<summary>数学推导（可选看）：投影剥离、正交性证明与倾斜向量手算</summary>

标准正交基满足：

$$
\mathbf{u}_i\cdot\mathbf{u}_j=\delta_{ij}=\begin{cases}1,&i=j\\0,&i\ne j\end{cases}
$$

因此任意向量 $\mathbf{v}$ 在基下的坐标满足 $x_i=\mathbf{v}\cdot\mathbf{u}_i$，且基矩阵 $R=[\mathbf{u}_1\ \mathbf{u}_2\ \mathbf{u}_3]$ 满足 $R^{-1}=R^\top$。

**第一步：归一化主轴。**

$$
\mathbf{u}_1=\frac{\mathbf{g}_1}{\|\mathbf{g}_1\|}
$$

**第二步：剥离投影并归一化。**

$$
\mathbf{v}_2=\mathbf{g}_2-(\mathbf{g}_2\cdot\mathbf{u}_1)\mathbf{u}_1, \qquad
\mathbf{u}_2=\frac{\mathbf{v}_2}{\|\mathbf{v}_2\|}
$$

垂直性验证：

$$
\mathbf{v}_2\cdot\mathbf{u}_1=\mathbf{g}_2\cdot\mathbf{u}_1-(\mathbf{g}_2\cdot\mathbf{u}_1)(\mathbf{u}_1\cdot\mathbf{u}_1)=0
$$

**第三步：叉积补第三轴（右手系）。**

$$
\mathbf{u}_3=\mathbf{u}_1\times\mathbf{u}_2
$$

若输入了三个一般向量且需要保留原手性，则要完整减去 $\mathbf{g}_3$ 在 $\mathbf{u}_1,\mathbf{u}_2$ 上的投影，或者在得到 $\mathbf{u}_3$ 后检查 $\mathbf{u}_3\cdot\mathbf{g}_3$ 的符号来决定是否翻转。

**手算：构造右手 ONB。** 取 $\mathbf{g}_1=(1,1,0)$、$\mathbf{g}_2=(1,0,1)$。

1. $\|\mathbf{g}_1\|=\sqrt{2}$，所以 $\mathbf{u}_1=(1,1,0)/\sqrt{2}\approx(0.7071,0.7071,0.0000)$。
2. 投影标量 $\mathbf{g}_2\cdot\mathbf{u}_1=1/\sqrt{2}\approx0.7071$。
3. 剥离平行分量：

   $$
   \mathbf{v}_2=(1,0,1)-\frac{1}{\sqrt{2}}\cdot\frac{1}{\sqrt{2}}(1,1,0)=(0.5,-0.5,1.0)
   $$

4. 归一化：$\|\mathbf{v}_2\|=\sqrt{1.5}=\sqrt{6}/2$，于是 $\mathbf{u}_2=(1,-1,2)/\sqrt{6}\approx(0.4082,-0.4082,0.8165)$。
5. 叉积补第三轴：

   $$
   \mathbf{u}_3=\mathbf{u}_1\times\mathbf{u}_2
   =\frac{1}{\sqrt{3}}(1,-1,-1)\approx(0.5774,-0.5774,-0.5774)
   $$

6. 验证：$\mathbf{u}_1\cdot\mathbf{u}_2=0$，且 $\det[\mathbf{u}_1\ \mathbf{u}_2\ \mathbf{u}_3]=+1$，确认是右手标准正交基。

**浮点稳定性。** 经典 Gram-Schmidt（CGS）在高维数值计算中可能因舍入误差丢失正交性，工程上常用 Modified Gram-Schmidt（MGS）：每得到一个单位基，就立刻从尚未处理的向量中减去投影。三维场景里，先正交化再用叉积重建第三轴，通常已能把误差压到双精度约 `1e-16`、单精度约 `1e-7` 的量级；若对正交性要求极高，可在构造后做一次验算或再正交化。

</details>

---

## 三角形有向面积与重心坐标

为什么三角形是现代 GPU 的绝对统治者？因为任意三个不共线的点**必然共面、必然凸**，并且三角形内部任意一点的顶点属性（颜色、法线、UV、深度）都存在**唯一且与坐标系无关的线性插值权重**——这就是**重心坐标（Barycentric Coordinates）** `(α, β, γ)`。

### 定义与内外判定

给定不共线三角形顶点 `A`、`B`、`C`，其所在平面上的任意一点 `P` 都可以唯一表示成三顶点的仿射组合：

$$
P=\alpha A+\beta B+\gamma C, \qquad \alpha+\beta+\gamma=1
$$

等价地，从 `A` 出发写成 `P - A = β(B-A) + γ(C-A)`。几何性质非常干净：

- **`α`、`β`、`γ` 都大于 0**：严格在三角形内部。
- **某项等于 0，其余非负**：点落在对应的对边上（如 `α = 0` 在 `BC` 上）。
- **任一项小于 0**：点在对应顶点对边的外侧，也就是在三角形外。

`α` 的几何意义是“对侧子三角形 `PBC` 的面积占总面积的比例”，`β`、`γ` 同理；重心处三个权重都是 `1/3`。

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

> [!WARNING]
> **重心坐标不是透视不变的！** 在三维空间里直接计算的重心坐标是严格准确的；但当三角形经过透视投影拍扁到 2D 屏幕后，屏幕像素上算出的 2D 重心坐标与原 3D 重心坐标**不再线性相等**。如果直接拿它去插值纹理 UV，近大远小的贴图会扭曲、折成两截——第 3 章会专门推导 `1/z` 透视矫正插值。这里先记住：**屏幕重心坐标适合做覆盖判断，不适合直接插值三维属性。**

### 两种算法：3D 面积比与 2D 边函数

**3D 通用写法**是面积比：先算 `N = (B-A)×(C-A)`，再用三个子叉积与 `N` 点积，最后除以 `|N|²`：

$$
\alpha=\frac{((B-P)\times(C-P))\cdot N}{\|N\|^2},\quad
\beta=\frac{((C-P)\times(A-P))\cdot N}{\|N\|^2},\quad
\gamma=\frac{((A-P)\times(B-P))\cdot N}{\|N\|^2}
$$

这里**必须是点积，不能只取叉积模长**。模长丢失了正负号：明明在外部的点也可能算出三个正权重，而且三者之和会大于 1。点积把子三角形的法线投影回原法线方向，既保留符号用于判内外，也自动保证 `α+β+γ=1`。

**2D 屏幕空间写法**更简单，用二维有向面积（边函数）直接算比值。设 `D = edge(A,B,C)` 为三角形两倍有向面积，则：

$$
\alpha=\frac{\operatorname{edge}(B,C,P)}{D},\qquad
\beta=\frac{\operatorname{edge}(C,A,P)}{D},\qquad
\gamma=1-\alpha-\beta
$$

其中 `edge(A,B,P) = (Bx-Ax)(Py-Ay) - (By-Ay)(Px-Ax)`，等于三角形 `ABP` 的两倍有向面积。它只是 `P` 坐标的一次函数，所以扫描相邻像素时只需增量加法，不必反复做乘法——这是第 3 章光栅化器高效的核心原因之一。下面这段小代码可以直接验证两个点：

```python
def edge(ax, ay, bx, by, px, py):
    """2D 有向面积的两倍：P 在 AB 左侧（CCW）为正"""
    return (bx - ax) * (py - ay) - (by - ay) * (px - ax)

def barycentric_2d(px, py, a, b, c):
    d = edge(a[0], a[1], b[0], b[1], c[0], c[1])
    if abs(d) < 1e-12:
        raise ValueError("degenerate triangle")
    w0 = edge(b[0], b[1], c[0], c[1], px, py)
    w1 = edge(c[0], c[1], a[0], a[1], px, py)
    w2 = edge(a[0], a[1], b[0], b[1], px, py)
    return w0 / d, w1 / d, w2 / d

a, b, c = (0, 0), (4, 0), (1, 3)
for p in [(1.5, 1.0), (3.5, 2.5)]:
    alpha, beta, gamma = barycentric_2d(p[0], p[1], a, b, c)
    print(p, (round(alpha, 4), round(beta, 4), round(gamma, 4)),
          "inside=", min(alpha, beta, gamma) >= 0)
# (1.5, 1.0) (0.375, 0.2917, 0.3333) inside= True
# (3.5, 2.5) (-0.5, 0.6667, 0.8333) inside= False
```

> [!TIP]
> **一个常见面试追问：为什么不用“点与顶点在公共边同侧”直接判 2D 内外？** 2D 里确实等价，三次有向面积同号即可；但 3D 里 `barycentric_3d` 算的是点**投影到三角形平面后**的重心坐标，一个飘在平面上方 10 米的点也会得到全正权重。3D 判内必须额外检查共面条件（点到平面的距离足够小），或者像光线求交那样先求出射线与平面的交点，再判重心坐标。

<details>
<summary>数学推导（可选看）：面积比公式、Cramer 法则与内外点手算</summary>

**方法一：有向面积比（2D 与 3D 通用）。** 把局部表示 $P-A=\beta(B-A)+\gamma(C-A)$ 两边与 $(C-A)$ 做叉积：

$$
(P-A)\times(C-A)=\beta\,\underbrace{(B-A)\times(C-A)}_{N}+\gamma\,\underbrace{(C-A)\times(C-A)}_{0}
$$

同理，与 $(B-A)$ 做叉积可解出 $\gamma$。对称地写出三个子三角形的法向叉积，并利用

$$
(C-P)\times(A-P)=(P-A)\times(C-A)
$$

便可得到

$$
\alpha=\frac{((B-P)\times(C-P))\cdot N}{\|N\|^2},\quad
\beta=\frac{((C-P)\times(A-P))\cdot N}{\|N\|^2},\quad
\gamma=\frac{((A-P)\times(B-P))\cdot N}{\|N\|^2}
$$

其中 $N=(B-A)\times(C-A)$。三项分子相加为 $N\cdot N=\|N\|^2$，所以权重和恒为 1。点积同时保留正负号，因此外部点会出现负权重。

**为什么不能写模长比。** 若写成 $\|(B-P)\times(C-P)\|/\|N\|$，面积比会丢掉符号；位于三角形外侧的点也会得到正的贡献，并且三个模长比之和不再等于 1（除非点恰好在内部）。这是手写重心坐标时最常见的错误之一。

**方法二：2D 展开与 Cramer 法则。** 在屏幕空间，二维叉积退化为标量：

$$
\operatorname{edge}(A,B,P)=(B_x-A_x)(P_y-A_y)-(B_y-A_y)(P_x-A_x)
$$

它等于 $\triangle ABP$ 的两倍有向面积（逆时针为正）。令总两倍面积 $D=\operatorname{edge}(A,B,C)$，把 $P=\alpha A+\beta B+\gamma C$ 连同 $\alpha+\beta+\gamma=1$ 写成 $3\times3$ 线性方程组，用 Cramer 法则解出：

$$
\alpha=\frac{\operatorname{edge}(B,C,P)}{D},\qquad
\beta=\frac{\operatorname{edge}(C,A,P)}{D},\qquad
\gamma=\frac{\operatorname{edge}(A,B,P)}{D}
$$

展开成像素坐标可见，每个边函数只是 $x_P,y_P$ 的一次函数；扫描相邻像素时只需固定增量做加法，这正是光栅化器的增量优化。

**手算：内点 $P=(1.5,1.0)$ 与外点 $Q=(3.5,2.5)$。** 取 $A=(0,0)$、$B=(4,0)$、$C=(1,3)$：

$$
D=(4-0)(3-0)-(0-0)(1-0)=12 \implies \operatorname{Area}(\triangle ABC)=6
$$

对 $P$：

- $\operatorname{edge}(B,C,P)=(1-4)(1.0-0)-(3-0)(1.5-4)=-3+7.5=4.5$，所以 $\alpha=4.5/12=0.375$；
- $\operatorname{edge}(C,A,P)=(0-1)(1.0-3)-(0-3)(1.5-1)=2+1.5=3.5$，所以 $\beta=3.5/12\approx0.2917$；
- $\operatorname{edge}(A,B,P)=(4-0)(1.0-0)-0=4.0$，所以 $\gamma=4.0/12\approx0.3333$。

三者全正、权重和为 1，故 $P$ 在内部。还原位置：

$$
0.375(0,0)+\frac{3.5}{12}(4,0)+\frac{4}{12}(1,3)=(1.5,1.0)
$$

对 $Q$：

- $\operatorname{edge}(B,C,Q)=(-3)(2.5)-(3)(-0.5)=-7.5+1.5=-6.0$，所以 $\alpha=-0.5$；
- $\operatorname{edge}(C,A,Q)=(-1)(-0.5)-(-3)(2.5)=0.5+7.5=8.0$，所以 $\beta\approx0.6667$；
- $\operatorname{edge}(A,B,Q)=(4)(2.5)-0=10.0$，所以 $\gamma\approx0.8333$。

权重和仍为 1，但 $\alpha<0$，说明 $Q$ 落在顶点 $A$ 对边 $BC$ 的外侧。这个例子说明：**权重和等于 1 不能保证点在内部，必须再检查符号。**

</details>

---

## 左手坐标系与右手坐标系

图形学教科书和商业引擎之间最容易让人抓狂的差异之一，是坐标系**手性（Handedness）**与“哪个轴朝上”。判断方法非常直观：伸出对应手掌，食指指向 `+X`（右），中指指向 `+Y`（上），如果大拇指自然指向 `+Z`，那就是该手性的坐标系。等价代数判据是基向量三重积：

$$
(\mathbf{e}_x\times\mathbf{e}_y)\cdot\mathbf{e}_z=\begin{cases}+1,& \text{right-handed}\\-1,& \text{left-handed}\end{cases}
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
  <text x="185" y="68" font-size="11" fill="var(--svg-muted)" text-anchor="middle">OpenGL 世界/视图 · Blender · Maya</text>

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

主流生态的坐标约定速查（具体项目仍以文档/导入设置为准）：

| 平台 / API / 工具 | 世界/视图手性 | 上方向 | NDC 深度范围 | 备注 |
| :--- | :--- | :--- | :--- | :--- |
| OpenGL | 右手系（视图沿 `-Z`） | `+Y` | `[-1, 1]` | 其 NDC 本身 `+Z` 进屏，是左手系 |
| Vulkan | 世界/视图通常按右手系 | `+Y`（裁剪空间 `+Y` 向下） | `[0, 1]` | 需注意视口高度或投影矩阵的 Y 翻转 |
| Direct3D 11/12 | 左手系（视图沿 `+Z`） | `+Y` | `[0, 1]` | 默认顺时针（CW）为正面 |
| Unity | 左手系 | `+Y` | `[0, 1]` | 从 Blender（RH, Z-up）导入时自动转换 |
| Unreal Engine | 左手系 | `+Z` | `[0, 1]`（反向 Z） | `+X` 向前、`+Y` 向右、`+Z` 向上 |

这些约定本身没有对错，只有“是否一致”。项目里最大的坑来自半套约定：模型按右手系导出、引擎按左手系渲染；或者只改了顶点 `z`，没改绕序和法线。结果是模型“看起来被翻了个面”，或者光照照亮了背面。

### 手性反转会连锁改三样东西

要把右手系内容转到只翻转 Z 轴的左手系（镜像矩阵 `diag(1, 1, -1)`），**不能只把顶点 z 取反就收工**。由于行列式为 `-1`，这是一个非保定向的镜像变换，会同时触发：

1. **三角形绕序反转**：原本从正面看是逆时针的三角形，镜像后从同一侧看变成顺时针。不同步改索引顺序或剔除模式，模型会“翻面”，只看见后墙看不见前墙。
2. **变换矩阵要共轭**：右手系导出的变换矩阵 `M_RH` 在左手系里的等价形式是 `S·M_RH·S⁻¹`，不是简单把矩阵某个元素取反。
3. **叉积与法线方向反转**：普通向量随手性镜像变换，但叉积结果属于“伪向量”，镜像后会多出一个负号。直接对法线乘镜像矩阵而不调整绕序/符号，光照会照亮物体背面。

<details>
<summary>数学推导（可选看）：Z 轴镜像为何同时翻转绕序、矩阵与法线</summary>

设镜像矩阵 $S_z=\operatorname{diag}(1,1,-1)$，则 $\det(S_z)=-1$。对任意向量：

$$
S_z(\mathbf{a})\times S_z(\mathbf{b})=\det(S_z)\,S_z(\mathbf{a}\times\mathbf{b})=-S_z(\mathbf{a}\times\mathbf{b})
$$

也就是说，先把两个向量镜像再叉积，等于“先叉积、再镜像、最后取负”。因此若顶点坐标被镜像而索引顺序不变，按新坐标算出的叉积与真实“正面”方向相反；把索引从 $(A,B,C)$ 改成 $(A,C,B)$ 恰好再引入一个负号，抵消这次翻转。

**变换矩阵的共轭。** 若世界中的点在右手系下由 $M_{\mathrm{RH}}$ 变换，换到左手系后应写成：

$$
M_{\mathrm{LH}}=S_z\,M_{\mathrm{RH}}\,S_z^{-1}=S_z\,M_{\mathrm{RH}}\,S_z
$$

因为 $S_z^2=I$。对 4×4 矩阵来说，这等价于把涉及 $Z$ 的行和列各变号一次，交叉项会被变两次而恢复正号。

**最小算例。** 原三角形 $A=(0,0,0)$、$B=(4,0,0)$、$C=(1,3,0)$，法线 `(B-A)×(C-A)=(0,0,12)`。把三个顶点 Z 取反后坐标不变，法线仍算得 `(0,0,12)`；但此时观察者从 `+Z` 侧换到了 `-Z` 侧，原来的“正面”已经变成背面。把索引改成 `(A,C,B)` 后叉积变成 `(0,0,-12)`，才重新指向新正面。这就是“镜像导入后必须反转绕序”的代数原因。

</details>

---

## 完整可运行代码实现

下面是一份零依赖的 Python 3 数学工具模块，逻辑可以直接平移到 C++ `struct`。它复现了本章全部手算算例，包含严格的类型语义、退化检测和坐标手性校验。把代码保存为 `graphics_math.py` 后运行即可：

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
    winding = (ec - ea).cross(eb - ea)
    print(f"Winding flipped (A,C,B) raw = ({winding.x:.1f}, {winding.y:.1f}, {winding.z:.1f})")
```

运行后输出：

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

注意最后两行：当三角形原本平躺在 `z=0` 平面上时，`flip_z_handedness` 并没有改变顶点坐标的 `(x, y)`，但观察者从 `+Z` 侧换到了 `-Z` 侧，朝向已经反转。所以**必须**同时把索引顺序从 `(A, B, C)` 改成 `(A, C, B)`，新的叉积才会指向新的“正面”。这也解释了为什么很多模型导入选项里，“翻转 Z 轴”和“翻转绕序”是绑在一起的两个勾选框。

---

## 面试高频与速查

**Q：点积在渲染里能做哪些判断？至少说四个。**
A：投影与分量分解（`a·u` 给出投影长度）、夹角与朝向（只看符号）、背面剔除（面法线与视线的点积）、平面/半空间有符号距离（`(Q-P0)·n`）；此外还有 Lambert 漫反射、菲涅尔项、余弦加权采样等光照计算。

**Q：为什么两个点不能相加？齐次坐标怎么解决？**
A：点依赖原点，两个点相加的结果会随原点平移额外漂移，没有几何意义。齐次坐标用 `w=1` 表示点、`w=0` 表示向量，把平移放进矩阵最后一列；乘完后自动满足“点+向量=点、点-点=向量、向量+向量=向量”。只有权重和为 1 的仿射组合才合法。

**Q：为什么法线不能直接用模型矩阵乘？**
A：非均匀缩放会让法线不再垂直于变换后的表面，正确做法是用逆矩阵的转置（法线矩阵）变换法线；镜像缩放（行列式为负）还会让叉积方向整体反转，通常要配合反转绕序/剔除面一起处理。第 5 章会完整推导。

**Q：三角形法线怎么算？如何快速判断算错了？**
A：`N = (B-A) × (C-A)`，长度的一半是面积。自检：`N·(B-A)` 和 `N·(C-A)` 都应为 0；若某个明显不为 0，先查叉积分量顺序，再查边向量是否取反。别忘了检查长度是否大于 epsilon，防止退化三角形产生 `NaN`。

**Q：重心坐标的几何意义是什么？怎么判断点在三角形内？**
A：每个权重等于“对侧子三角形面积 / 总面积”。三个权重都非负表示在内或边界上；某个权重为负表示落在该顶点对边的外侧。2D 用有向边函数算比值；3D 用子叉积点乘原法线再除以法线平方长度。3D 还要额外做共面检查，否则算出的只是点在平面上的投影。

**Q：屏幕空间算出的重心坐标能直接插值 UV 吗？**
A：不能。透视投影后，屏幕空间重心坐标与三维重心坐标不再线性对应；直接插值 UV 会让贴图在三角形对角线处“折断”。要插值 `1/w` 与 `attr/w`，再相除还原，也就是第 3 章的透视矫正插值。屏幕空间重心坐标只用于覆盖测试和权重分配。

**Q：右手系换左手系，只把 Z 取反就行吗？**
A：不够。还要同步处理绕序（CCW 与 CW）、负缩放/镜像下叉积与法线的方向，以及变换矩阵的共轭。最省事的做法是让导入/导出层统一转换并重算法线，渲染层只保留一种约定。

**Q：`acos(dot(a, b))` 偶尔返回 `NaN`，怎么查？**
A：浮点误差可能让本应为 1 的点积变成 `1.0000002`，超出 `acos` 定义域。先 `clamp(d, -1, 1)`；只比较角度大小就直接比较点积；再检查两个向量是否真的单位化——非单位向量的点积可能大于 1。

**Q：Gram-Schmidt 建相机基时画面突然全黑，常见原因？**
A：`forward` 与 `worldUp` 共线或接近共线，叉积长度接近 0，归一化后得到 `NaN` 或零向量。检测 `|dot(forward, up)| > 0.999` 并切换备用上方向；同时检查近远平面和投影矩阵是否合理。

**Q：面试现场要求手算一遍，怎么准备？**
A：记住三步：边向量 → 叉积（同时得到法线和面积）→ 归一化；重心坐标记住“面积比”，2D 用边函数，3D 用点积。代入具体数字后留一步验算：法线与两边点积为 0、权重和为 1、负权重对应外部点。能把符号和几何意义讲清楚，比算得快更加分。

**一句话记住：**

- 点积看方向，叉积看法线；**符号比数值更重要**。
- 点加向量、点减点；权重和不为 1 的“点组合”不合法。
- 归一化前先问“它会不会是零”；`NaN` 从第一个坏输入开始查。
- 重心坐标就是面积比；3D 公式里是**点积**不是模长，2D 公式里是**有向**边函数。
- 手性转换动一处，绕序、法线、矩阵要一起动；`det` 变号就是警报。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 画面局部黑块或 Bloom 全屏炸白 | 对退化三角形或零向量直接归一化，产生 `NaN` 污染帧缓冲 | 归一化前先判定平方长度 `> 1e-12`；对退化面跳过法线累加或回退默认法线 `(0,0,1)`；先扫输入端 `NaN` |
| 外部点被误判在三角形内 | 求解重心坐标时用了叉积模长比，而不是有向投影比 | 3D 必须保留点积符号；2D 统一用有向边函数 `edge()`；3D 判内再加共面条件 |
| 导入模型后正面透明、能看见内部背面 | 源工具与目标引擎手性不一致，或镜像负缩放导致 CCW 翻成 CW | 检查 `det(M) < 0` 时反转索引绕序或切换剔除面（如 `glCullFace`），并重算法线；优先在导入层统一转换 |
| `acos(dot(a, b))` 偶尔返回 `NaN` | 单位向量点积因浮点误差略超出 `[-1, 1]` | 先 `clamp(d, -1, 1)`；仅比较角度时直接比较点积；排查上游是否真的单位化 |
| Gram-Schmidt 相机基导致画面消失 | 视线与 `worldUp` 共线/接近共线，叉积退化为零向量 | 检测 `|dot(forward, up)| > 0.999`，切换备用上方向 `(0,0,1)` 或 `(1,0,0)`，再验算基向量长度 |
| 非均匀缩放后高光位置不对、法线像“歪了” | 用模型矩阵直接变换法线，或先归一化各面再平均 | 法线用逆转置矩阵变换（第 5 章）；平滑法线先累加未归一化叉积再归一化，等价于面积加权 |
| 平滑曲面出现明显棱角，或细长三角形附近法线乱 | 每个面先归一化再平均，导致小面片权重被放大；或存在退化面 | 改用未归一化叉积累加；对退化面跳过；必要时按夹角加权或检查索引是否共享顶点 |

### 排错命令与定位步骤

排查几何问题建议按“**先抓非有限值 → 再查退化 → 再验符号/绕序 → 最后查手性**”的顺序，不要一上来就改矩阵。

**第 1 步：在数据入口抓住 `NaN` / `Inf`。** 加载完模型或算完法线后立刻扫描，不要让坏值进入渲染循环：

```python
import numpy as np

# 真实项目里换成加载后的顶点数组（N×3）；这里故意放一个 NaN 演示
verts = np.array([[0, 0, 0], [1, 0, 0], [np.nan, 1, 0]], dtype=np.float32)
bad = np.where(~np.isfinite(verts).all(axis=1))[0]
print("bad vertices:", bad.tolist())  # [2] -> 回溯这个顶点的法线/归一化来源
if len(bad):
    raise SystemExit("NaN/Inf in vertex stream; check normalisation and degenerate triangles upstream")
# 预期输出：先打印 bad vertices: [2]，随后以非零退出码终止，阻止坏数据继续进入渲染循环
```

**第 2 步：对每个三角形做“法线正交”自检。** 这比肉眼看渲染结果快得多：

```python
import math

def sub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def dot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

tris = [
    [(1, 0, 0), (2, 2, 0), (0, 1, 2)],   # 正常
    [(0, 0, 0), (4, 0, 0), (1, 3, 0)],   # 平躺在 z=0
]
for i, (a, b, c) in enumerate(tris):
    e1, e2 = sub(b, a), sub(c, a)
    n = cross(e1, e2)
    length = math.sqrt(dot(n, n))
    print(f"tri {i}: N={tuple(round(v, 3) for v in n)} area={length/2:.4f} "
          f"ortho=({dot(n, e1):.1e}, {dot(n, e2):.1e})")
# tri 0: N=(4.0, -2.0, 3.0) area=2.6926 ortho=(0.0e+00, 0.0e+00)
# tri 1: N=(0.0, 0.0, 12.0) area=6.0000 ortho=(0.0e+00, 0.0e+00)
```

若 `ortho` 不为 0，说明叉积分量或边向量有问题；若 `length` 接近 0，说明三角形退化或顶点重复。

**第 3 步：在项目里搜“危险调用点”。** 归一化、`acos`、叉积、手性转换通常集中在数学工具和导入模块：

```bash
# rg 未安装时改用：grep -RInE "normalize|acos\(|cross\(" src include
rg -n "normalize|normalized|acos\(|cross\(" src include
# 只搜手性/镜像相关开关，检查是否只改了 z 没改绕序
rg -n "flipZ|flip_z|mirror|handed|frontFace|cullFace" src
```

**第 4 步：用“镜像前后对照”验证手性与绕序。** 同一组顶点做 Z 镜像后，观察原始叉积、绕序反转后的叉积、以及面积是否一致；再检查渲染端的正面定义（`glFrontFace`/`frontFace`）是否与索引顺序一致。若使用引擎，可在导入设置里临时关闭手性转换，观察问题是否消失。

**第 5 步：把相机俯视/仰视作为回归用例。** 对 `up` 与 `forward` 共线的输入，单元测试应断言基向量长度有限且正交，而不是只测正视图。

### 工程实践建议

- **类型先行**：C++ 用 `Point3f`/`Vector3f`/`Normal3f` 或强类型包装；Python 至少用 `dataclass` 区分。一次类型错误比十次调试便宜。
- **统一安全归一化**：把 `safe_normalize` 放到公共数学库，返回 `Optional` 或抛出带上下文的错误；epsilon 按场景尺度选择，不要到处散落魔法数字。
- **给几何函数写性质测试**：法线与两边正交、重心权重和等于 1、镜像后面积不变而绕序反号、退化输入不崩溃。这些都是几行断言就能覆盖的黄金用例。
- **符号可视化**：法线方向的 bug 很难靠数值发现，写一个 debug 模式把法线画成短线，或者把 `n·v`、`det` 打在屏幕上；比盯着光照瞎猜快。
- **约定写进文档**：项目用 RH 还是 LH、正面是 CCW 还是 CW、纹理 `v` 向上还是向下、NDC 深度范围是什么，集中写在一页 README 里；换引擎或接第三方资产时，先跑一组已知答案的样例。
- **别重复造轮子，但别盲信库**：GLM、Eigen、three.js 的数学函数会正确处理大多数情况，但手性、绕序和导入选项仍由你的管线决定。迁移版本后先跑回归。

---

## 实战小任务

**任务：给迷你网格做一次“几何体检”（约 20 分钟）**

**目标**：写一个 `mesh_health.py`，复用本章的 `graphics_math.py`，对一组三角形输出法线、面积、退化状态；用重心坐标测试一个点是否在三角形内；观察 Z 镜像后绕序/叉积如何变化；最后给出 PASS/FAIL 结论。

**步骤**：

1. 把本章“完整可运行代码实现”整段保存为 `graphics_math.py`，确认能直接运行出同样的输出。
2. 新建 `mesh_health.py`，写入下面的代码并执行。它故意混入了一个退化三角形和一个镜像后的三角形：

```python
from graphics_math import Point3, Vec3, triangle_normal_and_area, barycentric_3d

def check_triangle(name, a, b, c):
    """返回 (原始叉积, 面积)；退化时打印 FAIL 并返回 None"""
    try:
        n, area = triangle_normal_and_area(a, b, c)
    except ValueError:
        print(f"[FAIL] {name}: degenerate triangle (area ~ 0), skip normal")
        return None
    raw = (b - a).cross(c - a)
    print(f"[OK] {name}: n=({n.x:.3f}, {n.y:.3f}, {n.z:.3f}) "
          f"area={area:.4f} raw=({raw.x:.0f},{raw.y:.0f},{raw.z:.0f})")
    return raw, area

# 1) 正常三角形
base = check_triangle("normal", Point3(1, 0, 0), Point3(2, 2, 0), Point3(0, 1, 2))
# 2) 退化三角形：三点共线
check_triangle("degenerate", Point3(0, 0, 0), Point3(1, 0, 0), Point3(2, 0, 0))
# 3) 把顶点 Z 镜像，但索引绕序不变：观察原始叉积的符号变化
mirrored = check_triangle("mirrored(same winding)", Point3(1, 0, 0), Point3(2, 2, 0), Point3(0, 1, -2))

# 4) 3D 重心坐标探针：P 应是三角形重心
a, b, g = barycentric_3d(Point3(1, 1, 2 / 3), Point3(1, 0, 0), Point3(2, 2, 0), Point3(0, 1, 2))
inside = min(a, b, g) >= -1e-9
print(f"[{'OK' if inside else 'FAIL'}] probe: alpha={a:.3f} beta={b:.3f} gamma={g:.3f} inside={inside}")

ok = (base is not None and mirrored is not None
      and abs(base[1] - mirrored[1]) < 1e-9
      and base[0].z == 3.0 and mirrored[0].x == -4.0)
print("HEALTH:", "PASS" if ok else "FAIL")
```

3. 运行：

```bash
python mesh_health.py
```

**预期输出**（数值保留 3 位小数，顺序一致）：

```text
[OK] normal: n=(0.743, -0.371, 0.557) area=2.6926 raw=(4,-2,3)
[FAIL] degenerate: degenerate triangle (area ~ 0), skip normal
[OK] mirrored(same winding): n=(-0.743, 0.371, 0.557) area=2.6926 raw=(-4,2,3)
[OK] probe: alpha=0.333 beta=0.333 gamma=0.333 inside=True
HEALTH: PASS
```

**验收标准**：

- 退化三角形被捕获，进程没有异常退出，且没有生成 `NaN` 法线。
- 镜像前后面积一致；原始叉积从 `(4, -2, 3)` 变为 `(-4, 2, 3)`，体现“镜像让法线方向翻转”。
- 探针权重为 `(1/3, 1/3, 1/3)`，判定 `inside=True`。
- 最后输出 `HEALTH: PASS`；把任意一处断言改坏（例如把镜像顶点索引顺序也改掉），能给出可解释的 FAIL。

**可选扩展**：

- 新增 `point_in_triangle_3d`（先共面检测，再重心坐标），对“在三角形上方 10 米”的点验证返回 `False`。
- 读取一个简单 OBJ 文件，只解析 `v` 和 `f` 顶点行，统计退化面数量与面积分布；对每个面做“法线与两边正交”断言。
- 增加相机基构造函数 `build_camera_basis(forward, up)`，对 `forward=(0,-1,0)`、`up=(0,1,0)` 的俯视用例验证会切换备用轴且不报 `NaN`。

---

## 本章小结

- **语义分离**：点依赖原点、向量不依赖；`Q-P` 是向量，`P+v` 是新点，权重和为 1 的组合才是合法的点。齐次坐标的 `w=1/0` 是这条规则的矩阵化表达。
- **点积与叉积**：点积负责投影、夹角、半空间和背面剔除；叉积负责法线、面积和绕序。法线写完立刻用“与两条边点积为 0”自检。
- **正交基与退化保护**：Gram-Schmidt 就是“投影剥离 + 归一化”；相机基最大的坑是 `up` 与视线共线，必须要有备用轴和长度检查。
- **重心坐标**：权重就是面积比；3D 用子叉积点积原法线，2D 用有向边函数。屏幕空间重心坐标只用于覆盖判断，三维属性插值要等第 3 章的 `1/z` 矫正。
- **手性与约定**：RH/LH 转换要一起处理绕序、法线和矩阵共轭；`det < 0`、模型翻面、光照照到背面，先查这里。各引擎的表格和常见坑可随时回查。
- **排查顺序**：先扫 `NaN`/`Inf` → 再查退化面 → 验法线正交与重心权重和 → 查绕序/手性。遇到问题优先回到“常见坑与失效场景”和对应公式折叠块。

下一章进入三维变换的主舞台：**齐次坐标**如何用 4×4 矩阵统一平移与线性变换，**四元数与 SLERP** 如何规避欧拉角万向锁，**LookAt 与透视投影**如何把视锥压进 NDC，以及**深度精度**为什么会引发 Z-fighting。

---

## 动手练习与思考题

**练习 1（仿射组合与非法权重）**：设三角形顶点 `A`、`B`、`C`，证明 `M = (A + B + C) / 3` 独立于坐标系原点；再解释为什么 `0.5A + 0.5B + 0.5C` 在几何上不合法。

<details>
<summary>参考答案与解题思路</summary>

将坐标系原点平移 `-t`，三个顶点的新坐标为 `A' = A + t`、`B' = B + t`、`C' = C + t`。代入：

$$
M'=\frac{1}{3}(A+\mathbf{t})+\frac{1}{3}(B+\mathbf{t})+\frac{1}{3}(C+\mathbf{t})
=M+\left(\frac{1}{3}+\frac{1}{3}+\frac{1}{3}\right)\mathbf{t}=M+\mathbf{t}
$$

结果只跟着原点平移了 `t`，说明 `M` 代表同一个物理点，因此是合法的仿射组合（三角形重心）。

对 `Q = 0.5A + 0.5B + 0.5C`，权重和为 `1.5`。平移后：

$$
Q'=Q+1.5\mathbf{t}\ne Q+\mathbf{t}
$$

多漂移了 `0.5t`，换一个观察原点，结果不再指向原来的空间位置，因此不具备几何意义。

</details>

**练习 2（镜面反射向量推导）**：已知入射方向 `i`（指向碰撞点）与碰撞点单位外法线 `n`，利用点积正交分解推导反射向量 `r` 的表达式，并代入 `i = (√2/2, -√2/2, 0)`、`n = (0, 1, 0)` 验证。

<details>
<summary>参考答案与解题思路</summary>

把 `i` 分解为平行于法线的分量和切向分量：

$$
\mathbf{i}_{\parallel}=(\mathbf{i}\cdot\hat{\mathbf{n}})\hat{\mathbf{n}},\qquad
\mathbf{i}_{\perp}=\mathbf{i}-\mathbf{i}_{\parallel}
$$

镜面反射时切向分量不变、法向分量反向：

$$
\mathbf{r}=\mathbf{i}_{\perp}-\mathbf{i}_{\parallel}
=(\mathbf{i}-\mathbf{i}_{\parallel})-\mathbf{i}_{\parallel}
=\mathbf{i}-2(\mathbf{i}\cdot\hat{\mathbf{n}})\hat{\mathbf{n}}
$$

GLSL 的 `reflect(I, N)` 正是这个公式，要求 `I` 指向表面、`N` 为单位法线。

代入算例：`i·n = -√2/2`，所以

$$
\mathbf{r}=\left(\frac{\sqrt{2}}{2},-\frac{\sqrt{2}}{2},0\right)
-2\left(-\frac{\sqrt{2}}{2}\right)(0,1,0)
=\left(\frac{\sqrt{2}}{2},\frac{\sqrt{2}}{2},0\right)
$$

长度仍为 1，与法线夹角仍为 45 度，符合反射定律。

</details>

**练习 3（3D 重心坐标手算）**：在三角形 `A=(1,0,0)`、`B=(2,2,0)`、`C=(0,1,2)` 上，计算 `P=(1, 1, 2/3)` 的重心坐标，并说明 `P` 是否在三角形内部。提示：它恰好是 `A`、`B`、`C` 的重心吗？

<details>
<summary>参考答案与解题思路</summary>

先验证猜想：

$$
\frac{A+B+C}{3}=\left(\frac{1+2+0}{3},\frac{0+2+1}{3},\frac{0+0+2}{3}\right)=\left(1,1,\frac{2}{3}\right)
$$

确实是重心。再用公式严密验证。已知 `N = (B-A)×(C-A) = (4, -2, 3)`，所以 `|N|² = 29`。计算三个子叉积：

- `B-P = (1, 1, -2/3)`、`C-P = (-1, 0, 4/3)`，叉积为 `(4/3, -2/3, 1) = N/3`，与 `N` 点积除以 29 得 `α = 1/3`。
- `C-P = (-1, 0, 4/3)`、`A-P = (0, -1, -2/3)`，叉积同样为 `N/3`，得 `β = 1/3`。
- `A-P = (0, -1, -2/3)`、`B-P = (1, 1, -2/3)`，叉积同样为 `N/3`，得 `γ = 1/3`。

三者全正，`P` 严格在三角形内部，且恰好是几何重心。面试时也可直接由“重心坐标全为 1/3”反推出 `P` 是重心，再用面积比/叉积验证，省时间。

</details>

**练习 4（编程：3D 点在三角形内为什么要共面检查）**：为什么不能仅用“`P` 与 `A` 在 `BC` 同侧”在 3D 里判断 `P` 在三角形内？写出带共面检查的 `point_in_triangle_3d`，并用“三角形上方 10 米的点”验证。

<details>
<summary>参考答案与解题思路</summary>

`barycentric_3d` 计算的是点 `P` **正交投影到三角形所在平面后**的重心坐标。如果 `P` 飘在三角形上方 10 米、但投影正好落在中心，三个面积比仍然全是 `1/3`，会被误判为“在三角形内”。因此必须额外检查共面条件：点到三角形平面的垂直距离足够小。

```python
from graphics_math import Point3, barycentric_3d, triangle_normal_and_area

def point_in_triangle_3d(p: Point3, a: Point3, b: Point3, c: Point3, eps: float = 1e-6) -> bool:
    n_hat, _ = triangle_normal_and_area(a, b, c)
    # 1. 共面检测：P 到平面距离必须足够小
    if abs((p - a).dot(n_hat)) > eps:
        return False
    # 2. 再做平面内重心坐标符号检测
    alpha, beta, gamma = barycentric_3d(p, a, b, c)
    return alpha >= -eps and beta >= -eps and gamma >= -eps

# 验证：A=(0,0,0), B=(4,0,0), C=(1,3,0)
tri = (Point3(0, 0, 0), Point3(4, 0, 0), Point3(1, 3, 0))
print(point_in_triangle_3d(Point3(1, 1, 0), *tri))   # True：平面内
print(point_in_triangle_3d(Point3(1, 1, 10), *tri))  # False：在平面上方 10 米
```

在光线求交（第 7 章）中，通常先求射线与平面的交点，再检验重心坐标，此时交点天然共面；而做点云/网格查询时，必须显式加这一步。

</details>

