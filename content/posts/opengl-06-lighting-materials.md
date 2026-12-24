---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 6
series_title: OpenGL
tags: [OpenGL, 图形编程, 着色器, PBR]
title: OpenGL 06 · 光照模型、法线矩阵与多光源架构
summary: 从 Lambert 到 Blinn-Phong，再到多光源前向架构：能手写材质与三类光源上传，按固定顺序排查全黑、高光错位与空间不一致，附完整 GLSL/C++、排错命令和面试速查。
---

## 本章目标与前置知识

第 5 章的立方体只有一层 `max(dot(N, L), 0)` 明暗，它足以让几何体不像剪影，却还没有高光、材质差异、距离衰减与多光源。真实场景中每个像素要累加太阳、路灯与手电筒的贡献，物体被非均匀拉伸时法线也不能歪。这一章公式看着多，但工程上真正高频的是四件事：方向向量别写反、法线坐标空间要统一、贴图色彩空间别搞错、排错要有固定顺序。学完本章，你应当能够：

- 写出 Lambert 漫反射与 Blinn-Phong 高光的 GLSL 核心，看到高光太宽/太窄时知道该调 `shininess` 还是换模型。
- 正确构造法线矩阵 `transpose(inverse(mat3(model)))`，能解释非均匀缩放为什么会让法线歪掉，并在 CPU 与 GLSL 两端接好。
- 设计材质结构体，分清哪些贴图走 sRGB、哪些必须保持线性，避免重复采样与“塑料感”错误。
- 在 C++ 端组织平行光、点光源、聚光灯，用结构体数组 uniform 上传，并能手算一组衰减与聚光系数。
- 按“环境光 → 单平行光 → 法线可视化 → 空间一致性 → 高光 → 衰减/聚光”的顺序，快速定位全黑、过曝、亮面变暗面等问题。
- 面试能讲清 Blinn-Phong 与 PBR 的关系、法线矩阵的推导结论、点光衰减为什么不是纯平方反比，以及多光源前向渲染的成本模型。

**前置知识**：第 4 章的纹理采样与 sRGB 线性工作流、第 5 章的 MVP 变换与法线矩阵预览；熟悉单位向量、点积、叉积与 GLSL 结构体。向量不够熟也没关系，本章所有 GLSL 都给了可直接对照的片段，先跑通再看折叠推导。

## 程序员视角：这章用在哪

光照模型是游戏客户端、实时渲染、三维可视化、影视预览、工业仿真和数字孪生的共同底座。C++ 技术栈通常是 GLM + GLFW/GLAD + 自写 `Shader` 封装；引擎里对应 Unity 的 Surface Shader/URP Lit、Unreal 的 Material Graph，Web 端对应 three.js 的 `MeshStandardMaterial` 与自定义 ShaderMaterial。你实际接手的任务往往不是“从零写 BRDF”，而是：美术贴图不亮、金属像塑料、换模型后法线乱掉、场景里灯一多就掉帧、移动端帧率不稳。本章教的正是这些问题的诊断路径。

“不做算法工程师，学点积叉积干嘛？”因为它们是光照调试的输入输出：高光位置不对，八成是 `L` 或 `V` 方向反了；亮面变暗面，多半是光源方向约定不一致；物体拉伸后明暗分界歪掉，几乎一定是法线矩阵错了；整体发灰，则常见于法线未归一化或 sRGB 重复解码。你不需要背 BRDF 的积分，但必须能在脑内把 `dot(N, L)`、半程向量、衰减系数和贴图颜色空间过一遍，判断“公式没错，是数据错了”还是“公式用错了”。纯代数推导、二倍角近似、矩阵逐项展开都收进折叠块，第一遍可以跳过；面试前再点开，把推导结论和适用场景串起来。

- 做游戏/引擎客户端：重点吃透多光源架构、法线矩阵、贴图色彩空间与排错顺序，这决定你能否独立接一个材质需求。
- 做数据可视化/数字孪生：一个方向光 + 环境光就能交付 80% 的场景，先保证空间与法线正确，再考虑点光和聚光。
- 做音视频/图形中间件：光照常是 shader 模板的一部分，理解 uniform 布局与性能成本比会推公式更值钱。
- 做移动端：关注光源数、循环开销与精度（`mediump` 下的高光），别把桌面端的 10 盏灯直接搬过去。
- 面试：Blinn-Phong 与 PBR 的区别、法线矩阵、点光衰减、sRGB 顺序是高频四连问，本章都有可直接复述的答案。

## 从 Lambert 到 Phong：漫反射与高光的物理直觉

光照计算的第一步是定义三个以着色点为起点的单位向量：**N** 为表面法线，**L** 指向光源，**V** 指向相机。方向光的 `direction` 通常定义为“从光源射向场景”，所以代码里要取负号得到指向光源的 L；符号搞反是“物体越转越黑”的头号原因。片元着色器里长期保持 `N`、`L`、`V` 都是归一化向量，所有点积才有几何意义。

**Lambert 漫反射**描述粗糙表面对光的均匀散射。入射光与法线的夹角越小，单位面积接收到的能量越多，正比于两者的余弦，即 N 与 L 的点积；当点积不大于 0 时，光从表面背面射来，贡献为零。逐通道表达式为：

$$
\mathbf{L}_d = \mathbf{k}_d \odot \mathbf{I}\, \max(\mathbf{N}\cdot\mathbf{L}, 0)
$$

其中 `k_d` 是反照率（Albedo）或漫反射颜色，`I` 是光源颜色与强度，逐通道相乘。取 `N=(0,0,1)`、`L=(0.5774, 0.5774, 0.5774)`，则 `N·L=0.5774`；若反照率为 `(0.8, 0.2, 0.2)`、光色 `(1,1,1)`，漫反射项为 `(0.4619, 0.1155, 0.1155)`。入射角从 0° 变到 60° 时 `N·L` 从 1 降到 0.5，亮度正好减半。环境光用经验近似 `k_a * I_a` 补足背光面，系数常取 0.03 到 0.1。

**Phong 高光**模拟镜面反射：先把入射光关于法线做镜面反射，再比较反射方向 R 与视线 V；两者重合时高光最强，偏得越远衰减越快，指数 `n`（shininess）控制光斑大小。`n` 越大，高光越尖锐：`n=8` 是很宽的光斑，`n=256` 只剩一个针尖。注意 `n` 是“指数”而非角度；它与第 8 章的粗糙度方向相反——粗糙度越大光斑越宽，`n` 越大光斑越窄。

**Blinn-Phong** 换了个更省事的代理：高光最强时视线与反射方向重合，此时“光与视线的角平分线”也应与法线对齐，因此直接比较法线 N 与半程向量 H：

$$
\mathbf{H} = \operatorname{normalize}(\mathbf{L}+\mathbf{V})
$$

高光写成 `pow(max(dot(N, H), 0.0), shininess)`。省掉的是一次反射向量计算，而且半程向量在大多数情况下更稳定。同一 `n` 下 Blinn 的光斑明显更宽：`n=32`、`R` 与 `V` 夹角 15° 时 Phong 约 0.330、Blinn 约 0.760。经验上把 Blinn 的指数取成 Phong 的约 4 倍，峰值附近才接近；但尾部仍不同，迁移旧资产时不能只乘 4，还要重调观感。

还要区分 **Phong 光照模型**（上面这套经验公式）与 **Phong 着色**（逐片元插值法线做光照，相对逐顶点光照的 Gouraud 着色）。本章全部在片段着色器执行：法线由顶点着色器输出，经光栅化插值，再在片段着色器归一化。这套模型不满足能量守恒：没有菲涅耳项与微表面分布，`n` 与真实粗糙度也无对应关系；但它便宜、直观，仍是风格化渲染与教学示例的默认选择，物理化改造留到第 8 章。**面试时不要把它和 PBR 混为一谈**：Blinn-Phong 是经验模型，PBR 至少要求能量守恒与物理可解释的参数。

```svg
<!-- caption: 图 6-1：Phong 反射向量高光与 Blinn-Phong 半程向量高光的几何对比 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr6k" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr6am" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
    <marker id="arr6g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr6t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr6r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">Phong 与 Blinn-Phong：反射向量 R 与半程向量 H</text>

  <!-- Left: Phong -->
  <rect x="24" y="42" width="368" height="302" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="208" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">Phong：比较 R 与 V 的夹角 θ</text>
  <rect x="40" y="262" width="336" height="16" fill="var(--svg-surface-alt)"/>
  <line x1="40" y1="262" x2="376" y2="262" stroke="var(--svg-border)" stroke-width="1.4"/>
  <line x1="200" y1="262" x2="200" y2="142" stroke="var(--svg-ink)" stroke-width="1.8" marker-end="url(#arr6k)"/>
  <text x="207" y="140" font-size="11" font-weight="700" fill="var(--svg-ink)">N</text>
  <line x1="200" y1="262" x2="140" y2="182" stroke="var(--svg-amber)" stroke-width="1.9" marker-end="url(#arr6am)"/>
  <text x="122" y="176" font-size="11" font-weight="700" fill="var(--svg-amber)">L</text>
  <line x1="200" y1="262" x2="260" y2="182" stroke="var(--svg-green)" stroke-width="1.9" marker-end="url(#arr6g)"/>
  <text x="267" y="176" font-size="11" font-weight="700" fill="var(--svg-green)">R</text>
  <line x1="200" y1="262" x2="280" y2="214" stroke="var(--svg-teal)" stroke-width="1.9" marker-end="url(#arr6t)"/>
  <text x="288" y="226" font-size="11" font-weight="700" fill="var(--svg-teal)">V</text>
  <path d="M 227 226 A 45 45 0 0 1 236 235" fill="none" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <text x="240" y="226" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">θ</text>
  <circle cx="200" cy="262" r="3.5" fill="var(--svg-ink)"/>
  <g font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">
    <text x="40" y="294">R = 2(N·L)N − L，R·V = 0.96</text>
    <text x="40" y="312">Phong: (R·V)^32 = 0.96^32 ≈ 0.271</text>
    <text x="40" y="330" fill="var(--svg-rose)">R·V ≤ 0 时高光被硬截断为 0</text>
  </g>

  <!-- Right: Blinn-Phong -->
  <rect x="408" y="42" width="368" height="302" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="592" y="66" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">Blinn-Phong：比较 N 与 H 的夹角</text>
  <rect x="424" y="262" width="336" height="16" fill="var(--svg-surface-alt)"/>
  <line x1="424" y1="262" x2="760" y2="262" stroke="var(--svg-border)" stroke-width="1.4"/>
  <line x1="590" y1="262" x2="590" y2="142" stroke="var(--svg-ink)" stroke-width="1.8" marker-end="url(#arr6k)"/>
  <text x="597" y="140" font-size="11" font-weight="700" fill="var(--svg-ink)">N</text>
  <line x1="590" y1="262" x2="530" y2="182" stroke="var(--svg-amber)" stroke-width="1.9" marker-end="url(#arr6am)"/>
  <text x="512" y="176" font-size="11" font-weight="700" fill="var(--svg-amber)">L</text>
  <line x1="590" y1="262" x2="670" y2="214" stroke="var(--svg-teal)" stroke-width="1.9" marker-end="url(#arr6t)"/>
  <text x="678" y="226" font-size="11" font-weight="700" fill="var(--svg-teal)">V</text>
  <line x1="530" y1="182" x2="670" y2="214" stroke="var(--svg-border)" stroke-width="1.1" stroke-dasharray="3 3"/>
  <line x1="590" y1="262" x2="600" y2="193" stroke="var(--svg-rose)" stroke-width="1.9" marker-end="url(#arr6r)"/>
  <text x="606" y="190" font-size="11" font-weight="700" fill="var(--svg-rose)">H</text>
  <circle cx="590" cy="262" r="3.5" fill="var(--svg-ink)"/>
  <g font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">
    <text x="424" y="294">H = normalize(L + V)，位于 L 与 V 角平分线</text>
    <text x="424" y="312">N·H = 0.9899 = cos(θ/2)；n = 32 时 0.9899^32 ≈ 0.723</text>
    <text x="424" y="330" fill="var(--svg-rose)">同一 n 下 Blinn 高光更宽，需把指数放大约 4 倍</text>
  </g>
</svg>
```

<details>
<summary>数学推导（可选看）：Lambert/Phong/Blinn-Phong 公式、半角关系与数值对照</summary>

#### 完整公式

Phong 的反射向量为：

$$
\mathbf{R} = 2(\mathbf{N}\cdot\mathbf{L})\mathbf{N} - \mathbf{L}
$$

高光为：

$$
\mathbf{L}_s = \mathbf{k}_s \odot \mathbf{I}\, \max(\mathbf{R}\cdot\mathbf{V}, 0)^n
$$

完整模型为：

$$
\mathbf{I}_{\text{Phong}} = \mathbf{k}_a\odot\mathbf{I}_a + \mathbf{k}_d\odot\mathbf{I}\max(\mathbf{N}\cdot\mathbf{L},0) + \mathbf{k}_s\odot\mathbf{I}\max(\mathbf{R}\cdot\mathbf{V},0)^n
$$

Blinn-Phong 把高光项换成 $\max(\mathbf{N}\cdot\mathbf{H},0)^n$，其中 $\mathbf{H}$ 为 L 与 V 的归一化平均。

#### 半程向量与二倍角关系

当 L、V、N 共面时，H 位于 L 与 V 的角平分线，而 R 与 V 的夹角 θ 恰是 N 与 H 夹角的两倍：

$$
\mathbf{N}\cdot\mathbf{H} = \cos\!\left(\frac{\theta}{2}\right), \qquad \mathbf{R}\cdot\mathbf{V} = \cos\theta
$$

小角度近似 $\cos\theta\approx1-\theta^2/2$、$\cos(\theta/2)\approx1-\theta^2/8$，得 $(\cos(\theta/2))^n\approx e^{-n\theta^2/8}$ 与 $(\cos\theta)^m\approx e^{-m\theta^2/2}$；令衰减速率相等，即 $n/8=m/2$：

$$
n_{\text{Blinn}} \approx 4\,n_{\text{Phong}}
$$

下表给出固定 $n=32$ 时的数值对比（$\theta$ 为 R 与 V 的夹角），并额外列出 Blinn 取 $n=128$ 的匹配效果：

| $\theta$ | Phong $n=32$ | Blinn $n=32$ | Blinn $n=128$ |
| --- | --- | --- | --- |
| $0^\circ$ | $1$ | $1$ | $1$ |
| $15^\circ$ | $0.330$ | $0.760$ | $0.333$ |
| $30^\circ$ | $0.0100$ | $0.330$ | $0.0118$ |
| $45^\circ$ | $1.5\times10^{-5}$ | $0.0795$ | $4.0\times10^{-5}$ |
| $60^\circ$ | $2.3\times10^{-10}$ | $0.0100$ | $1.0\times10^{-8}$ |

可见 $n=128$ 的 Blinn 在 $15^\circ$ 到 $45^\circ$ 与 $n=32$ 的 Phong 接近，但 $60^\circ$ 尾部仍差约 40 倍；“指数乘 4 完全等价”只是峰值附近的近似，迁移时仍要重调 shininess。

#### 两个模型真正的分歧：$R\cdot V \le 0$ 的边界

考虑 $\mathbf{N}=(0,0,1)$，光与视线都从斜上方照来，取 $\mathbf{L}=\mathbf{V}=(0,0.8,0.6)$。此时 $\mathbf{N}\cdot\mathbf{L}=0.6$，反射方向为：

$$
\mathbf{R} = 2\times0.6\times(0,0,1) - (0,0.8,0.6) = (0,-0.8,0.6)
$$

而 $\mathbf{R}\cdot\mathbf{V}=0\times0+(-0.8)\times0.8+0.6\times0.6=-0.28<0$，Phong 的 $\max(\mathbf{R}\cdot\mathbf{V},0)$ 直接截断为 $0$；Blinn 的半程向量此时就是 L 本身，$\mathbf{N}\cdot\mathbf{H}=0.6$，$n=8$ 时仍有 $0.6^8\approx0.0168$ 的高光（$n=32$ 时约 $8\times10^{-8}$）。即 Phong 高光在边缘**硬截断**，而 Blinn 始终连续衰减。

不过 Blinn-Phong 也非物理正确：掠射角会把高光拉成细长亮带，视线与光向接近相反时 L+V 接近零向量，归一化产生噪声；实现时加长度保护，或乘 `step(0.0, dot(N, L))` 避免背光高光。PBR 用 GGX 解决这些问题，但轻量渲染仍常用它。

</details>

## 法线矩阵：为什么是 (M⁻¹)ᵀ

第 5 章在旋转立方体上直接用了 `transpose(inverse(mat3(model)))`。当时只有旋转，它与 `mat3(model)` 等价；一旦加入非均匀缩放，两者就分道扬镳：**顶点位置是切向量，法线是余切向量（covector），变换规律不同**。设模型矩阵为 M，法线为 n，变换后的法线必须仍然垂直于所有变换后的切线，满足：

$$
\mathbf{n}' = \operatorname{normalize}\!\left((\mathbf{M}^{-1})^\top \mathbf{n}\right)
$$

矩阵 `(M^-1)^T` 就是**法线矩阵**。若 M 是旋转乘对角缩放，可以验证旋转原样保留、缩放取倒数；直观地说，沿某轴拉长 2 倍，法线在该轴的分量要减半，才能继续与拉长后的切线垂直。

看一次非均匀缩放：取 M 为 Y 轴拉伸 2 倍，原法线为 `(0.7071, 0.7071, 0)`、切线为 `(1, -1, 0)`。变换后切线为 `(1, -2, 0)`。若直接用模型矩阵变换法线，得到 `(0.4472, 0.8944, 0)`，与切线点积约 `-1.34`，已经不垂直；改用逆转置，法线变为 `(0.8944, 0.4472, 0)`，与切线点积为 0，正确。这就是“非均匀缩放后受光面判断错误”的数学根源，完整推导与矩阵计算放在折叠块。

工程实现时 CPU 端只需要一行：

```cpp
const glm::mat3 normalMatrix = glm::transpose(glm::inverse(glm::mat3(model)));
shader.setMat3("uNormalMatrix", normalMatrix);
```

顶点着色器用 `vNormal = uNormalMatrix * aNormal;` 输出世界空间法线，片段着色器再 `normalize(vNormal)`。两个容易忽略的点：

- **必须在片段着色器里归一化**。插值后法线长度必然小于 1，不归一化会让 `dot(N, L)`、`dot(N, H)` 整体偏小，物体发暗且高光偏移；法线矩阵只保证方向，不保证插值后的长度。
- **光照空间必须统一**。本章在世界空间光照：法线用世界空间法线矩阵，光源与相机位置也用世界坐标。若改为观察空间，法线矩阵换成 `transpose(inverse(mat3(view * model)))`，光源位置先用 `view` 变换；千万不能混用两个空间，否则相机一转明暗就漂。

性能上，逐顶点求 `inverse` 很昂贵，应在 CPU 上每帧按物体算一次，或像第 8 章那样为每个实例预先算好。仅含旋转与均匀缩放的模型可直接把 `mat3(model)` 当法线矩阵（均匀缩放的倒数会被归一化消掉），非均匀缩放必须用逆转置；若模型可能含剪切，始终用逆转置最稳妥。

<details>
<summary>数学推导（可选看）：法线矩阵 (M⁻¹)ᵀ 的完整推导与手算</summary>

#### 推导

设模型矩阵为 $\mathbf{M}$，切向量随几何体变换为 $\mathbf{t}'=\mathbf{M}\mathbf{t}$。法线 $\mathbf{n}$ 与所有切向量垂直，变换后的 $\mathbf{n}'$ 必须满足 $\mathbf{n}'\cdot\mathbf{t}'=0$。设 $\mathbf{n}'=\mathbf{A}\mathbf{n}$，则：

$$
(\mathbf{A}\mathbf{n})^\top(\mathbf{M}\mathbf{t}) = \mathbf{n}^\top \mathbf{A}^\top \mathbf{M}\mathbf{t} = 0
$$

要对所有满足 $\mathbf{n}^\top\mathbf{t}=0$ 的 $\mathbf{t}$ 成立，充分条件是 $\mathbf{A}^\top\mathbf{M}$ 为数量矩阵：

$$
\mathbf{A}^\top\mathbf{M} = \lambda\mathbf{I} \quad\Longrightarrow\quad \mathbf{A} = \lambda\mathbf{M}^{-\top}
$$

法线最后要归一化，标量 $\lambda$ 无关紧要，于是得到：

$$
\mathbf{n}' = \text{normalize}\!\left((\mathbf{M}^{-1})^\top \mathbf{n}\right)
$$

若 $\mathbf{M}=\mathbf{R}\mathbf{S}$（旋转乘对角缩放），由 $(\mathbf{R}\mathbf{S})^{-\top}=\mathbf{R}\mathbf{S}^{-1}$ 可知旋转原样保留、缩放取倒数。

#### 手算：一次非均匀缩放如何带歪法线

取 $\mathbf{M}=\text{diag}(1,2,1)$，只在 $Y$ 方向拉伸 $2$ 倍。表面法线 $\mathbf{n}=(1,1,0)/\sqrt2$，切向量 $\mathbf{t}=(1,-1,0)$。变换后切线 $\mathbf{T}=\mathbf{M}\mathbf{t}=(1,-2,0)$。

若直接用模型矩阵变换法线：$\mathbf{M}\mathbf{n}=(0.7071,1.4142,0)$，归一化约 $(0.4472,0.8944,0)$；与 $\mathbf{T}$ 点乘得 $0.4472-1.7889=-1.3417\ne0$，已不垂直。改用逆转置 $\mathbf{M}^{-\top}=\text{diag}(1,0.5,1)$，得 $(0.7071,0.3536,0)\propto(2,1,0)$，归一化 $(0.8944,0.4472,0)$，与 $\mathbf{T}$ 点乘为 $0$，正确。

#### 逆矩阵的性能

`inverse` 通常按 $4\times4$ 或 $3\times3$ 高斯消元实现，单次成本远高于一次矩阵乘法。对只有平移、旋转、统一缩放的物体，可以直接用 `mat3(model)`；对带非均匀缩放的物体，在 CPU 上每个物体每帧算一次并作为 uniform 上传，或预计算实例矩阵时同时存一份法线矩阵。不要在顶点着色器里对每个顶点求逆。

</details>

## 材质结构体与漫反射、高光贴图

光照公式里的 `k_a`、`k_d`、`k_s`、`n` 若只靠 uniform 传纯色，所有物体都像同一种塑料。把它们收进**材质（Material）**结构体，并用贴图提供逐像素变化。先看 GLSL 侧与 C++ 侧的对应结构：

```glsl
struct Material {
    vec3 ambient;
    vec3 diffuse;
    vec3 specular;
    float shininess;
};
```

```cpp
struct Material {
    glm::vec3 ambient{0.10f, 0.10f, 0.10f};
    glm::vec3 diffuse{0.80f, 0.80f, 0.80f};
    glm::vec3 specular{0.50f, 0.50f, 0.50f};
    float shininess = 32.0f;

    GLuint diffuseMap = 0;   // 为 0 表示不使用贴图
    GLuint specularMap = 0;
};
```

在片段着色器里，贴图与材质颜色相乘而非替代，这样同一张砖墙贴图可以通过修改 `uMaterial.diffuse` 染成不同色调：

```glsl
vec3 albedo = uMaterial.diffuse
            * (uUseDiffuseMap ? texture(uDiffuseMap, vUV).rgb : vec3(1.0));
vec3 specColor = uMaterial.specular
               * (uUseSpecularMap ? texture(uSpecularMap, vUV).rgb : vec3(1.0));
```

这里有两条必须遵守的约定。第一，**所有贴图只在 `main` 中采样一次**，再把结果传给各光源函数；若每盏点光源内部都重新 `texture()`，四盏灯就重复采样四次，白白消耗 TMU 带宽。第二，**色彩空间要与数据用途匹配**：

| 数据 | 推荐内部格式 | 色彩空间 | 说明 |
| --- | --- | --- | --- |
| 漫反射 / 反照率贴图 | `GL_SRGB8_ALPHA8` | sRGB | 硬件解码为线性，供光照相乘 |
| 高光颜色 / 强度贴图 | `GL_RGBA8` | 线性 | 存储的是系数，绝不能 sRGB 解码 |
| 自发光贴图 | `GL_SRGB8` 或 `GL_RGBA16F` | sRGB / 线性 | 若为 HDR 自发光则保持线性浮点 |
| 法线、粗糙度、金属度、AO | `GL_RGBA8` | 线性 | 第 8 章使用，同样禁止解码 |

高光贴图常存灰度图，上传时仍按 `GL_RGBA8` 处理；若误标成 `GL_SRGB8_ALPHA8`，高光强度会被非线性抬高。纹理单元也要显式分配：漫反射绑 `GL_TEXTURE0`、高光绑 `GL_TEXTURE1`，并用 `shader.setInt("uDiffuseMap", 0)` 与 `shader.setInt("uSpecularMap", 1)` 配对 sampler 与槽位。`uUseDiffuseMap` 这类布尔 uniform 用 `setInt(name, 0/1)` 传入，避免驱动兼容差异。

`shininess` 的合理范围通常是 2 到 256：取 2 时高光糊满正面，取 256 时只剩极小亮点。很多引擎允许到 1024，但在 8 位 LDR 帧缓冲中，256 之后肉眼差别很小，反而容易因指数过陡产生锯齿。改用 PBR 后，`shininess` 会被“粗糙度 + 金属度”取代，`specular` 也会被 `F0` 的物理定义替换；本章保留经典材质只是为了讲清多光源架构。排查“高光贴图不生效”时，先确认 `uUseSpecularMap` 为 1、纹理单元 1 上确实绑了贴图，再看 `specular` 是否被乘成全黑。

## 多光源架构：平行光、点光源与聚光灯

现实场景很少只有一盏灯。前向渲染（Forward Rendering）在同一个片段着色器里遍历所有光源，把每盏灯对当前片段的贡献累加。三类常见光源的参数与衰减规律各不相同。

### 平行光（Directional Light）

太阳、月光可视为距离极远、光线平行且不衰减的光源，只需方向 `direction`（从光源射向场景）与颜色 `color`。着色时令 `L = normalize(-direction)`，代入 Blinn-Phong 即可。它与第 5 章相机的 `front` 语义相反；若发现只有背光面亮，先把 `direction` 取反试试。平行光没有距离衰减，也不应该乘 `1/(Kc+Kl*d+Kq*d^2)`。

### 点光源（Point Light）与二次衰减

点光源位于世界空间某点 `position`，向四周发光；`L = normalize(position - fragPos)`，距离 `d = length(position - fragPos)`。物理辐照度按距离平方反比衰减，但纯平方反比在稍远处就压到接近零，美术难以控制范围，因此实时渲染广泛采用带三个可调系数的经验公式：

$$
A(d) = \frac{1}{K_c + K_l\,d + K_q\,d^2}
$$

取 `Kc=1.0`、`Kl=0.09`、`Kq=0.032`，手算几组距离：

| 距离 d | 分母 Kc+Kl·d+Kq·d² | 衰减 A(d) |
| --- | --- | --- |
| 0 | 1.00 | 1.000 |
| 5 | 1+0.45+0.80=2.25 | 0.444 |
| 10 | 1+0.90+3.20=5.10 | 0.196 |
| 20 | 1+1.80+12.80=15.60 | 0.064 |
| 30 | 1+2.70+28.80=32.50 | 0.031 |
| 50 | 1+4.50+80.00=85.50 | 0.012 |

与纯平方反比相比，`d=10` 时纯平方反比是 0.01，比表中 0.196 暗了近 20 倍；`d=50` 时仅 0.0004，几乎消失。`Kc=1` 保证 `d=0` 时衰减为 1，灯芯附近不过曝；`Kl`、`Kq` 控制照射距离。若误设 `Kc=0.1`，灯附近衰减变成 10，贴近灯时会被瞬间照爆。这些系数**没有物理单位**：厘米场景若仍用米制系数，`Kq` 就要调小几个数量级，否则灯只能照亮脚下一小圈。工程上常先定“有效半径”再反推系数。

```python
# tools/attenuation.py —— 点光源经验衰减的可视化核对
for d in (0, 5, 10, 20, 30, 50):
    att = 1.0 / (1.0 + 0.09 * d + 0.032 * d * d)
    print(f"d={d:>2}: att={att:.3f}")
# 预期输出：
# d= 0: att=1.000
# d= 5: att=0.444
# d=10: att=0.196
# d=20: att=0.064
# d=30: att=0.031
# d=50: att=0.012
```

### 聚光灯（Spot Light）与平滑圆锥

聚光灯是带方向的点光源：既按距离衰减，又只在圆锥内照明。设 `direction` 为光源射向场景的方向、`L` 为着色点指向光源，则 `-L` 沿聚光轴反方向。光线与聚光轴夹角的余弦为 `theta = dot(-L, normalize(direction))`。当 `theta` 大于内切角余弦时全亮，小于外切角余弦时全灭，中间平滑过渡：

$$
S(\theta) = \operatorname{smoothstep}\!\left(\cos\theta_{\text{out}},\ \cos\theta_{\text{in}},\ \theta\right)
$$

因为角度越小余弦越大，所以内切角余弦大于外切角余弦，`smoothstep` 的两个边界顺序不能写反。用线性插值也可写成 `clamp((theta - cosOut) / (cosIn - cosOut), 0, 1)`，差别是 `smoothstep` 在两端导数为零，光斑边缘不会出现亮度折线。手算一组：内切角 12.5°、外切角 17.5°、偏离轴线 15°，查得余弦约 0.9763、0.9537、0.9659，线性因子约 0.541，`smoothstep` 后约 0.561；距灯 10 时衰减约 0.196，总系数约 0.110，只剩灯芯的约 11%。若把内外切角余弦写反，`smoothstep` 的边界变成“下界大于上界”，结果不可预期，常见表现是恒为 0（灯不亮）或恒为 1（退化成点光），这是聚光灯调试最常见的错误。

```svg
<!-- caption: 图 6-2：多光源前向累加架构、聚光灯平滑圆锥与点光源二次衰减曲线 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr6a2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr6r2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr6m2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">多光源前向渲染架构、聚光灯平滑圆锥与二次衰减</text>

  <!-- Left: architecture -->
  <rect x="18" y="42" width="386" height="302" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="34" y="62" font-size="11.5" font-weight="700" fill="var(--svg-ink)">三类光源 → 逐片元累加</text>

  <rect x="28" y="74" width="196" height="38" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="38" y="89" font-size="11" font-weight="700" fill="var(--svg-amber)">平行光 Directional</text>
  <text x="40" y="104" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">L = normalize(-direction)</text>

  <rect x="28" y="120" width="196" height="38" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="38" y="135" font-size="11" font-weight="700" fill="var(--svg-accent)">点光源 Point</text>
  <text x="40" y="150" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">att = 1/(Kc+Kl·d+Kq·d²)</text>

  <rect x="28" y="166" width="196" height="38" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="38" y="181" font-size="11" font-weight="700" fill="var(--svg-teal)">聚光灯 Spot</text>
  <text x="40" y="196" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">spot = smoothstep(cOut,cIn,θ)</text>

  <line x1="226" y1="93" x2="241" y2="93" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr6a2)"/>
  <line x1="226" y1="139" x2="241" y2="139" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr6a2)"/>
  <line x1="226" y1="185" x2="241" y2="185" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#arr6a2)"/>

  <rect x="244" y="78" width="148" height="146" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="252" y="96" font-size="11" font-weight="700" fill="var(--svg-green)">逐片元光照循环</text>
  <g font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">
    <text x="252" y="116">for each light:</text>
    <text x="252" y="132">diff = max(N·L, 0)</text>
    <text x="252" y="148">spec = pow(N·H, n)</text>
    <text x="252" y="164">rgb = color·att·spot</text>
    <text x="252" y="180">d = albedo·diff·rgb</text>
    <text x="252" y="196">s = specColor·spec·rgb</text>
    <text x="252" y="212">sum += d + s</text>
  </g>

  <rect x="28" y="232" width="364" height="44" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="40" y="250" font-size="10.5" fill="var(--svg-ink)">材质 Material：ambient / diffuse / specular / shininess</text>
  <text x="40" y="266" font-size="10.5" fill="var(--svg-muted)">贴图：漫反射 sRGB + 高光线性；在 main 中采样一次</text>
  <line x1="330" y1="232" x2="330" y2="227" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#arr6a2)"/>

  <g font-size="10" fill="var(--svg-muted)">
    <text x="28" y="298">环境光只加一次；每盏灯各自算 L、H、衰减与聚光。</text>
    <text x="28" y="316">典型预算 2 平行 + 4 点 + 4 聚光；更多光源改 UBO 或分簇。</text>
    <text x="28" y="334">阴影/AO 在累加后统一相乘，不要作用于环境光。</text>
  </g>

  <!-- Right: spotlight and attenuation -->
  <rect x="414" y="42" width="368" height="302" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="430" y="62" font-size="11.5" font-weight="700" fill="var(--svg-ink)">聚光灯平滑圆锥与二次衰减</text>

  <!-- cone -->
  <polygon points="452,148 672,79 672,217" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <polygon points="452,148 672,99 672,197" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <line x1="452" y1="148" x2="756" y2="148" stroke="var(--svg-muted)" stroke-width="1.3" stroke-dasharray="4 3" marker-end="url(#arr6m2)"/>
  <text x="752" y="140" text-anchor="end" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">spotDir</text>

  <line x1="620" y1="193" x2="452" y2="148" stroke="var(--svg-rose)" stroke-width="1.6" marker-end="url(#arr6r2)"/>
  <line x1="452" y1="148" x2="620" y2="193" stroke="var(--svg-rose)" stroke-width="1.1" stroke-dasharray="3 2"/>
  <path d="M 562 148 A 110 110 0 0 1 562 177.5" fill="none" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="570" y="168" font-size="10" fill="var(--svg-rose)" font-family="var(--font-mono)">θ</text>
  <text x="588" y="178" font-size="10" fill="var(--svg-rose)" font-family="var(--font-mono)">L</text>
  <circle cx="620" cy="193" r="3.5" fill="var(--svg-rose)"/>
  <text x="632" y="212" font-size="10" fill="var(--svg-rose)" font-family="var(--font-mono)">P (θ = 15°)</text>

  <g font-size="10" fill="var(--svg-muted)">
    <rect x="600" y="68" width="10" height="10" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
    <text x="616" y="77">内锥 12.5°：全亮</text>
    <rect x="600" y="84" width="10" height="10" rx="2" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
    <text x="616" y="93">外锥 17.5°：归零</text>
  </g>

  <g font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">
    <text x="430" y="232">spot = smoothstep(cos17.5°, cos12.5°, cosθ)</text>
    <text x="430" y="247">θ=15°：spot≈0.561；d=10：att≈0.196</text>
  </g>

  <!-- attenuation plot -->
  <text x="430" y="264" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">att = 1/(1 + 0.09d + 0.032d²)</text>
  <line x1="470" y1="320" x2="758" y2="320" stroke="var(--svg-ink)" stroke-width="1"/>
  <line x1="470" y1="272" x2="470" y2="320" stroke="var(--svg-ink)" stroke-width="1"/>
  <polyline fill="none" stroke="var(--svg-accent)" stroke-width="2"
    points="470,272 481,283.3 498,298.7 526,310.6 582,316.9 638,318.5 750,319.4"/>
  <circle cx="526" cy="310.6" r="3" fill="var(--svg-accent)"/>
  <circle cx="750" cy="319.4" r="3" fill="var(--svg-accent)"/>
  <g font-size="10" fill="var(--svg-muted)">
    <text x="462" y="276" text-anchor="end">1</text>
    <text x="462" y="324" text-anchor="end">0</text>
    <text x="526" y="306" text-anchor="middle" fill="var(--svg-accent)">0.196</text>
    <text x="700" y="312" text-anchor="middle" fill="var(--svg-accent)">d=50 → 0.012</text>
  </g>
  <g font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)" text-anchor="middle">
    <text x="470" y="336">0</text>
    <text x="526" y="336">10</text>
    <text x="582" y="336">20</text>
    <text x="638" y="336">30</text>
    <text x="750" y="336">50</text>
  </g>
</svg>
```

把三类光放进同一着色器时有三个要点。第一，**光源用 `uniform` 结构体数组**加计数控制循环，零盏灯直接跳过。第二，**每盏灯的漫反射与高光分别乘该灯的颜色、衰减与聚光因子**，环境光只加一次。第三，**前向渲染代价是“片段数 × 光源数”**：1080p 每像素算 10 盏灯，消耗成倍增长；可按物体剔除光源、限制灯数、改用 UBO 或延迟渲染。调试多光源时先只留一盏，确认单个函数正确，再逐类增加；否则很难判断“暗”是衰减、聚光还是方向造成的。

<details>
<summary>数学推导（可选看）：点光源衰减为何不用纯平方反比、聚光圆锥与手算</summary>

#### 点光衰减的推导与调参

物理辐照度按 $1/d^2$ 衰减，但实时渲染要在“近处不过曝”和“远处不骤降”之间折中。经验式：

$$
A(d)=\frac{1}{K_c+K_l d+K_q d^2}
$$

取 $K_c=1$ 可以让 $d=0$ 时 $A=1$；$K_l$ 给近处一个线性缓冲，$K_q$ 控制远处的平方项。若关心“有效半径” $R$（例如衰减到 0.05 以内近似熄灭），可令分母约为 20 来反推：

$$
K_c+K_l R+K_q R^2 \approx 20
$$

若把 $K_c$ 设成 0.1，则 $d=0$ 时 $A=10$，灯附近的表面必然过曝；若把米制系数直接用在厘米场景，$K_q R^2$ 会大得离谱，灯只能照亮脚下一小圈。调参顺序：先定场景单位（米/厘米），再定有效半径，最后固定 $K_c=1$ 调 $K_l$、$K_q$。不要在不改 $K_c$ 的情况下单独把 $K_q$ 调大又抱怨灯太暗。

#### 聚光因子与 smoothstep

设 $c_{\text{in}}=\cos\theta_{\text{in}}$、$c_{\text{out}}=\cos\theta_{\text{out}}$，由于 $\theta_{\text{in}}<\theta_{\text{out}}$，有 $c_{\text{in}}>c_{\text{out}}$。线性因子：

$$
t=\operatorname{clamp}\!\left(\frac{\theta-c_{\text{out}}}{c_{\text{in}}-c_{\text{out}}},0,1\right)
$$

$t=0$ 表示落在外锥外（全灭），$t=1$ 表示落在内锥内（全亮）。`smoothstep` 再施加 $S=3t^2-2t^3$，两端导数为零。

手算一组：内切角 $12.5^\circ$、外切角 $17.5^\circ$、偏离轴线 $15^\circ$。查得 $\cos12.5^\circ=0.9763$、$\cos17.5^\circ=0.9537$、$\cos15^\circ=0.9659$，线性因子为：

$$
t = \frac{0.9659-0.9537}{0.9763-0.9537} = \frac{0.0122}{0.0226} \approx 0.5407
$$

再用 $S=3t^2-2t^3$ 得 $S\approx3\times0.2924-2\times0.1581\approx0.561$。若距灯 $d=10$，$A(10)\approx0.196$，最终强度系数为 $0.196\times0.561\approx0.110$，只剩灯芯的约 $11\%$。把两个边界写反（`smoothstep(cIn, cOut, theta)`）会让下界大于上界，结果不可预期：有的驱动返回 0，有的返回 1，所以务必在 C++ 端保证 `cutOff > outerCutOff`。

#### 前向渲染成本

若有 $N$ 盏灯、$P$ 个需要着色的片段，光照计算量近似为 $O(NP)$。1080p 约 207 万像素，10 盏灯即约 2070 万次 BRDF 计算；再叠加重叠物体造成的过度绘制，成本还会上升。限制光源数、按物体分配灯光、使用 UBO 或延迟渲染，都是围绕这条复杂度曲线做工程折中。

</details>

## 完整 GLSL 多光源着色器与 C++ 上传

### 顶点着色器

顶点着色器与第 5 章一致：输出世界坐标、经法线矩阵变换的法线与 UV，并计算裁剪空间位置；只需删掉第 5 章的两个简照明 uniform，加入完整光照所需的数据。

```glsl
// shaders/lit.vert
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 1) in vec3 aNormal;
layout (location = 2) in vec2 aUV;

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProjection;
uniform mat3 uNormalMatrix;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUV;

void main() {
    vec4 world = uModel * vec4(aPos, 1.0);
    vWorldPos = world.xyz;
    vNormal = uNormalMatrix * aNormal;
    vUV = aUV;
    gl_Position = uProjection * uView * world;
}
```

### 片段着色器

下面是完整的多光源 Blinn-Phong 着色器：三类光源、材质、贴图、环境光与视点齐全；所有函数统一在世界空间工作，法线在入口处归一化，贴图只在 `main` 中采样一次。片段输出保持线性，沿用第 5 章的 sRGB 默认帧缓冲与 `GL_FRAMEBUFFER_SRGB`。

```glsl
// shaders/lit.frag
#version 330 core
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUV;

out vec4 FragColor;

struct Material {
    vec3 ambient;
    vec3 diffuse;
    vec3 specular;
    float shininess;
};

struct DirLight {
    vec3 direction;   // 从光源射向场景
    vec3 color;
};

struct PointLight {
    vec3 position;
    vec3 color;
    float constant;
    float linear;
    float quadratic;
};

struct SpotLight {
    vec3 position;
    vec3 direction;   // 从光源射向场景
    vec3 color;
    float constant;
    float linear;
    float quadratic;
    float cutOff;       // 内切角余弦，较大
    float outerCutOff;  // 外切角余弦，较小
};

#define MAX_DIR_LIGHTS    2
#define MAX_POINT_LIGHTS  4
#define MAX_SPOT_LIGHTS   4

uniform Material uMaterial;
uniform sampler2D uDiffuseMap;
uniform sampler2D uSpecularMap;
uniform bool uUseDiffuseMap;
uniform bool uUseSpecularMap;

uniform DirLight   uDirLights[MAX_DIR_LIGHTS];
uniform PointLight uPointLights[MAX_POINT_LIGHTS];
uniform SpotLight  uSpotLights[MAX_SPOT_LIGHTS];
uniform int uNumDirLights;
uniform int uNumPointLights;
uniform int uNumSpotLights;
uniform vec3 uAmbientLight;
uniform vec3 uViewPos;

// 公共 Blinn-Phong 核心：只算 albedo * diff + specColor * spec，颜色与衰减由调用方乘
vec3 BlinnPhong(vec3 N, vec3 L, vec3 V, vec3 albedo, vec3 specColor) {
    vec3 H = normalize(L + V);
    float diff = max(dot(N, L), 0.0);
    float spec = pow(max(dot(N, H), 0.0), uMaterial.shininess);
    return albedo * diff + specColor * spec;
}

vec3 CalcDirLight(DirLight light, vec3 N, vec3 V, vec3 albedo, vec3 specColor) {
    vec3 L = normalize(-light.direction);
    return light.color * BlinnPhong(N, L, V, albedo, specColor);
}

vec3 CalcPointLight(PointLight light, vec3 N, vec3 V, vec3 fragPos,
                    vec3 albedo, vec3 specColor) {
    vec3 toLight = light.position - fragPos;
    float d = length(toLight);
    vec3 L = toLight / max(d, 1e-4);
    float att = 1.0 / (light.constant + light.linear * d + light.quadratic * d * d);
    return light.color * att * BlinnPhong(N, L, V, albedo, specColor);
}

vec3 CalcSpotLight(SpotLight light, vec3 N, vec3 V, vec3 fragPos,
                   vec3 albedo, vec3 specColor) {
    vec3 toLight = light.position - fragPos;
    float d = length(toLight);
    vec3 L = toLight / max(d, 1e-4);

    float att = 1.0 / (light.constant + light.linear * d + light.quadratic * d * d);
    float theta = dot(-L, normalize(light.direction));
    float spot = smoothstep(light.outerCutOff, light.cutOff, theta);

    return light.color * att * spot * BlinnPhong(N, L, V, albedo, specColor);
}

void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(uViewPos - vWorldPos);

    vec3 albedo = uMaterial.diffuse;
    if (uUseDiffuseMap) albedo *= texture(uDiffuseMap, vUV).rgb;

    vec3 specColor = uMaterial.specular;
    if (uUseSpecularMap) specColor *= texture(uSpecularMap, vUV).rgb;

    // 环境光只加一次
    vec3 result = uAmbientLight * uMaterial.ambient * albedo;

    for (int i = 0; i < uNumDirLights; ++i)
        result += CalcDirLight(uDirLights[i], N, V, albedo, specColor);
    for (int i = 0; i < uNumPointLights; ++i)
        result += CalcPointLight(uPointLights[i], N, V, vWorldPos, albedo, specColor);
    for (int i = 0; i < uNumSpotLights; ++i)
        result += CalcSpotLight(uSpotLights[i], N, V, vWorldPos, albedo, specColor);

    FragColor = vec4(result, 1.0);
}
```

几个细节：`BlinnPhong` 不乘光源颜色与衰减，调用方按“平行光不衰减、点光乘 A(d)、聚光再乘 S(θ)”组合；`smoothstep(outerCutOff, cutOff, theta)` 的参数顺序与“外小内大”的余弦关系对应；`max(d, 1e-4)` 防止片元恰好落在光源位置时除零。还有个容易忽略的坑：`uNumDirLights` 等计数必须由 C++ 端每帧上传，**不要依赖 uniform 的默认初值**，不同驱动对未初始化的 int uniform 行为并不一致。

### C++ 端的数据结构与上传

把三类光源写成 POD 结构体，材质与光源分别上传；以下沿用第 5 章扩展后的 `Shader` 接口。聚光灯的 `cutOff` 与 `outerCutOff` 存的是**余弦值**，由角度在 C++ 端换算；`glm::cos` 接受弧度，先用 `glm::radians` 转换：

```cpp
struct DirLightData {
    glm::vec3 direction{0.0f, -1.0f, 0.0f};
    glm::vec3 color{1.0f};
};
struct PointLightData {
    glm::vec3 position{0.0f};
    glm::vec3 color{1.0f};
    float constant = 1.0f;
    float linear = 0.09f;
    float quadratic = 0.032f;
};
struct SpotLightData {
    glm::vec3 position{0.0f};
    glm::vec3 direction{0.0f, -1.0f, 0.0f};
    glm::vec3 color{1.0f};
    float constant = 1.0f;
    float linear = 0.09f;
    float quadratic = 0.032f;
    float cutOff = glm::cos(glm::radians(12.5f));      // 内切角余弦
    float outerCutOff = glm::cos(glm::radians(17.5f)); // 外切角余弦
};

void UploadLights(const Shader& shader,
                  const std::vector<DirLightData>& dirs,
                  const std::vector<PointLightData>& points,
                  const std::vector<SpotLightData>& spots) {
    shader.use(); // 所有 glUniform* 只作用于当前程序

    const int numDir = static_cast<int>(std::min<size_t>(dirs.size(), 2));
    shader.setInt("uNumDirLights", numDir);
    for (int i = 0; i < numDir; ++i) {
        const std::string base = "uDirLights[" + std::to_string(i) + "].";
        shader.setVec3(base + "direction", dirs[i].direction);
        shader.setVec3(base + "color", dirs[i].color);
    }

    const int numPoint = static_cast<int>(std::min<size_t>(points.size(), 4));
    shader.setInt("uNumPointLights", numPoint);
    for (int i = 0; i < numPoint; ++i) {
        const std::string base = "uPointLights[" + std::to_string(i) + "].";
        shader.setVec3(base + "position", points[i].position);
        shader.setVec3(base + "color", points[i].color);
        shader.setFloat(base + "constant", points[i].constant);
        shader.setFloat(base + "linear", points[i].linear);
        shader.setFloat(base + "quadratic", points[i].quadratic);
    }

    const int numSpot = static_cast<int>(std::min<size_t>(spots.size(), 4));
    shader.setInt("uNumSpotLights", numSpot);
    for (int i = 0; i < numSpot; ++i) {
        const std::string base = "uSpotLights[" + std::to_string(i) + "].";
        shader.setVec3(base + "position", spots[i].position);
        shader.setVec3(base + "direction", spots[i].direction);
        shader.setVec3(base + "color", spots[i].color);
        shader.setFloat(base + "constant", spots[i].constant);
        shader.setFloat(base + "linear", spots[i].linear);
        shader.setFloat(base + "quadratic", spots[i].quadratic);
        shader.setFloat(base + "cutOff", spots[i].cutOff);
        shader.setFloat(base + "outerCutOff", spots[i].outerCutOff);
    }
}
```

绘制前还要上传材质、视点与纹理单元，代码放在渲染循环中、`glBindVertexArray` 之前：

```cpp
shader.use();
shader.setVec3("uMaterial.ambient", material.ambient);
shader.setVec3("uMaterial.diffuse", material.diffuse);
shader.setVec3("uMaterial.specular", material.specular);
shader.setFloat("uMaterial.shininess", material.shininess);
shader.setVec3("uAmbientLight", glm::vec3(0.06f, 0.07f, 0.09f));
shader.setVec3("uViewPos", camera.GetPosition());
shader.setMat4("uModel", model);
shader.setMat4("uView", view);
shader.setMat4("uProjection", projection);
shader.setMat3("uNormalMatrix", glm::transpose(glm::inverse(glm::mat3(model))));

// 纹理单元：0 = 漫反射，1 = 高光
shader.setInt("uDiffuseMap", 0);
shader.setInt("uSpecularMap", 1);
shader.setInt("uUseDiffuseMap", material.diffuseMap != 0 ? 1 : 0);
shader.setInt("uUseSpecularMap", material.specularMap != 0 ? 1 : 0);

if (material.diffuseMap != 0) {
    glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, material.diffuseMap);
}
if (material.specularMap != 0) {
    glActiveTexture(GL_TEXTURE1);
    glBindTexture(GL_TEXTURE_2D, material.specularMap);
}

UploadLights(shader, dirLights, pointLights, spotLights);
```

结构体数组的 uniform 名遵循 `uPointLights[0].position` 的格式；只循环 `uNumPointLights` 个时，未赋值元素不参与循环。光源变化时在 CPU 端裁剪到上限内。要支持上百盏灯，应改用 UBO 或第 8 章的延迟渲染。

```bash
# 构建并运行（沿用第 5 章的工程）
cmake --build build -j
./build/opengl06
# 预期：画面中出现带高光与衰减的球体/立方体；终端打印光源数量与材质参数
```

## 光照排查：法线未归一化与空间不一致

光照 bug 往往“画面能出来，但怎么看都不对”。推荐按固定顺序二分隔离，每次只保留一个变量：

1. **只保留环境光**：光源计数全设为 0，只留 `uAmbientLight * uMaterial.ambient * albedo`。若仍全黑，问题不在光照公式，而在反照率为零、贴图未绑定/不完整，或矩阵/顶点属性没传对。
2. **只开一盏平行光，可视化 `dot(N, L)`**：片段输出改为 `vec4(vec3(max(dot(N, L), 0.0)), 1.0)`。明暗交界线应随物体平滑移动；若纯黑，检查 `direction` 是否该取反、法线属性位置与 `uNormalMatrix`。
3. **检查法线本身**：输出 `normalize(vNormal) * 0.5 + 0.5`，颜色应随立方体连续变化。若各面同色或整片灰色，说明法线没传进来，或 `uNormalMatrix` 未上传。
4. **检查空间一致性**：固定相机转物体，光照应随物体动；再转相机，平行光下明暗分布不应变。若相机一转就漂，说明法线与某个方向不在同一空间，或 `uViewPos` 传错。
5. **加高光**：先把 `shininess` 降到 8 确认高光出现，再升到 32、128。消失通常是 `uNormalMatrix` 错误、H 未归一化，或高光贴图太暗。
6. **加衰减与聚光**：先把 `cutOff` 设为 1、`outerCutOff` 设为 -1，让聚光退化为点光，确认距离衰减；再恢复切角检查余弦大小。衰减太强时先核对场景单位与灯距，再调 `K_l`、`K_q`。

法线错误最常见的是**未归一化**与**错误变换**：插值后法线长度小于 1 会让 `dot(N, L)`、`dot(N, H)` 同时偏小，表现为发灰、高光变宽偏移；用 `mat3(model)` 变换法线又加非均匀缩放时，一拉长明暗分界就歪。两处都应在片段着色器归一化并改用逆转置。色彩空间方面，漫反射贴图用了 `GL_RGB8` 却按 sRGB 数据理解（或反向地重复解码/编码），会抬高亮度、暗部发灰；高光贴图误标 sRGB 会让暗部高光变亮。牢记：**颜色贴图解码一次、输出编码一次，数据贴图全程线性**。

### 排错命令与定位步骤

1. **先检查 shader 是否能编译**：`glslangValidator -S frag shaders/lit.frag`（GLSL 文件需按扩展名或 `-S` 指定阶段；如使用 `#version 330 core`，该工具会按桌面 GLSL 校验）。编译错误会直接指出行号与类型不匹配，比在程序里看黑屏快得多。
2. **核对 uniform 名字与数量**：`grep -n "uDirLights\|uPointLights\|uSpotLights\|uMaterial\|uViewPos" shaders/lit.frag`。结构体数组的成员名拼错、下标写错，都会让 `glGetUniformLocation` 返回 -1，`glUniform*` 静默失败。可在 C++ 中打印 location：

```cpp
// 启动时检查关键 uniform 是否真的存在；-1 通常意味着拼写错误或被优化掉
const char* names[] = {
    "uMaterial.diffuse", "uMaterial.specular", "uMaterial.shininess",
    "uViewPos", "uAmbientLight", "uNumPointLights",
    "uPointLights[0].position", "uPointLights[0].color",
    "uSpotLights[0].cutOff", "uSpotLights[0].outerCutOff"
};
for (const char* n : names) {
    const GLint loc = glGetUniformLocation(shader.id(), n);
    std::cout << "[uniform] " << n << " -> " << loc << "\n";
}
// 预期：已使用的 uniform 返回非负 location；若为 -1，先查拼写与是否被编译器裁掉
```

3. **抓帧查看真实 uniform 值**：`apitrace trace --api gl ./build/opengl06`（或 RenderDoc 抓一帧），在 draw call 前检查 `uDirLights[0].direction`、`uNumPointLights`、`uModel`、`uViewPos`。若 CPU 端传了 `(0,-1,0)`，shader 里却用成 `L=direction`，画面上就是“亮面变暗面”。
4. **做数值对照**：用本章的 `tools/attenuation.py` 或下面的参考实现预测一个片段的颜色，再与截图或 RenderDoc 的像素值比对；差异大时优先怀疑贴图色彩空间与法线归一化，而不是 BRDF 公式。
5. **监控指标**：记录 0/1/10/32 盏灯时的帧时间与 GPU 片元阶段耗时（RenderDoc 的 GPU 计时或 `GL_TIME_ELAPSED` 查询）。帧时间随灯数线性上涨说明是前向光照成本；若开关灯几乎不变，瓶颈更可能在提交、阴影或后处理。

### 工程实践建议

- 在 CPU 端统一“方向”约定（`direction` 表示从光源射向场景，`L` 指向光源），写进注释；跨模块传参时不要临时取反。
- 材质参数与贴图路径集中在资源描述里，避免在绘制代码里散落 `glActiveTexture`/`glBindTexture`；封装 `MaterialBinder`，显式设置“有无贴图”开关。
- 限制每类光源数量并做预算：典型是 2 平行 + 4 点 + 4 聚光；超过预算时按亮度/距离挑选，或改用 UBO、延迟/分簇。
- 为色彩空间建立检查清单：albedo sRGB、高光/粗糙度/金属度/AO/法线线性；在资源导入阶段生成缩略图并抽样验证几处像素值。
- 给光照加“调试视图”快捷键：法线、N·L、N·H、衰减、聚光各一张，比反复改 shader 快；上线前再关闭。

## 面试高频与速查

**Q：Lambert、Phong、Blinn-Phong 的区别是什么？**
A：Lambert 只有漫反射，用 `max(dot(N,L),0)`；Phong 用反射方向 `reflect(-L, N)` 与视线夹角算高光；Blinn-Phong 用半程向量 H 与 N 的夹角代替反射向量。Blinn 更便宜、同一指数下高光更宽，且不会在 `R·V<=0` 处硬截断；两者都是经验模型，不满足能量守恒。

**Q：为什么 Blinn 的 shininess 通常比 Phong 大？**
A：因为比较的是半角，`cos(θ/2)` 比 `cos(θ)` 衰减慢；峰值附近有 `n_Blinn ≈ 4 n_Phong`，但尾部不同，资产迁移要重调。面试时补一句“这只是近似，不是严格等价”。

**Q：法线矩阵为什么是逆转置？**
A：法线是余切向量，只要求变换后仍与切线垂直；设 `n' = A n`，由 `n'·(M t)=0` 对所有切向 t 成立，推得 `A = M^{-T}`。旋转和统一缩放可以近似用 `mat3(model)`，非均匀缩放必须逆转置；插值后还要在片段着色器归一化。

**Q：法线在哪个空间计算？**
A：任选一致的空间，但所有输入必须同空间。世界空间用 `transpose(inverse(mat3(model)))`，相机位置用世界坐标；观察空间则法线矩阵换成 `transpose(inverse(mat3(view*model)))`，光源位置也要先用 view 变换。混用会出现“相机一转明暗就漂”。

**Q：点光源为什么不用 1/d²？**
A：纯平方反比在稍远处衰减过快，难以控制照明范围；实时用 `1/(Kc+Kl*d+Kq*d²)` 的经验形式，`Kc=1` 防止灯附近过曝，`Kl/Kq` 调有效半径。系数没有物理单位，换场景尺度要重新调。

**Q：聚光灯不亮或变成点光，先查什么？**
A：先查 `cutOff` 与 `outerCutOff` 是否写反。两者存的是余弦，内角余弦应大于外角余弦；`smoothstep` 参数必须是 `(outer, inner, theta)`。其次查 `direction` 方向定义、`-L` 的符号，以及是否忘了乘衰减。

**Q：漫反射贴图和高光贴图分别用什么内部格式？**
A：albedo 用 `GL_SRGB8_ALPHA8`，采样时硬件解码为线性；高光、金属度、粗糙度、AO、法线都是数据贴图，用 `GL_RGBA8`/`GL_RGB8` 等线性格式，绝不能 sRGB 解码。高光贴图误当 sRGB 会让暗部高光异常变亮。

**Q：多光源前向渲染的成本与优化？**
A：成本约为“着色片段数 × 光源数”，过度绘制会放大；优化包括限制灯数、按物体/区域分配灯、剔除不可见光源、用 UBO 批量上传、延迟渲染或分簇前向（Forward+）。实例化解决的是提交开销，不是这里的光照成本。

**Q：画面全黑，怎么按顺序排查？**
A：先只看环境光（判配置/贴图/矩阵）→ 单平行光并输出 N·L（判方向/法线）→ 法线可视化（判属性/矩阵）→ 旋转相机（判空间一致性）→ 高光（判 H/贴图/shininess）→ 衰减与聚光（判系数/切角）。每次只保留一个变量，比盯着公式猜快。

**一句话记住**：

- 方向光：`L = -direction`，不衰减；点光乘 A(d)，聚光再乘 S(θ)。
- 法线：`transpose(inverse(mat3(model)))` + 片段里 `normalize`；空间必须统一。
- 颜色贴图 sRGB，数据贴图线性；贴图只在 `main` 采样一次。
- Blinn 的 H 是半程向量；`n_Blinn ≈ 4 n_Phong` 只是峰值近似。
- 排错顺序：环境光 → 单平行光 → 法线 → 空间 → 高光 → 衰减/聚光。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 环境光下也全黑 | 反照率为零；纹理未绑定/未生成 Mipmap；`uUseDiffuseMap` 为真但纹理 ID 为 0；`FragColor` 被后续逻辑覆盖 | 先把 `uUseDiffuseMap` 设为 0，改用纯色 `uMaterial.diffuse`；再检查纹理绑定与 `glGenerateMipmap` |
| 明暗分界线随相机转动而漂移 | 法线在世界空间，而 `uViewPos`/光源方向在观察空间；或 `uNormalMatrix` 用了 view 矩阵却按世界空间传光源 | 统一到世界空间：法线用 `transpose(inverse(mat3(model)))`，`uViewPos` 传相机世界坐标；或全部改到观察空间并同步变换光源 |
| 非均匀缩放后法线歪斜、受光面判断错误 | 用 `mat3(model)` 直接变换法线；或忘记在片段着色器归一化 | 法线矩阵改为 `transpose(inverse(mat3(model)))`；插值后在片段着色器 `normalize(vNormal)` |
| 高光光斑消失，或整个物体泛白 | `shininess` 设为 0（高光恒为 1）；H 未归一化；高光贴图被当作 sRGB 解码；双重 Gamma | `shininess` 取 2 到 256；`normalize(L + V)`；高光贴图用 `GL_RGBA8`；确认只做一次 sRGB 编码 |
| 点光源贴近时过曝，稍远就一片黑 | `Kc < 1` 导致近处 A>1；`Kq` 与场景单位不匹配（厘米场景仍用米制系数） | 保持 `Kc=1`，按场景尺度重调 `Kl`、`Kq`；用有效半径反推系数；必要时限制最大强度 |
| 聚光灯完全不亮，或变成了普通点光源 | 内外切角余弦写反（`cutOff < outerCutOff`）；`direction` 方向取反；两角相等导致 `smoothstep` 边界退化 | 保证内角余弦大于外角余弦，C++ 端用 `glm::cos(glm::radians(...))` 换算；用 `dot(normalize(fragPos-lightPos), normalize(direction))` 核对 theta |
| 光照方向反了：亮面变暗面 | 平行光的 `direction` 语义用反，L 没有取负；或 `dot(N, L)` 忘了 `max` 导致背光面得到负贡献 | 统一约定 `direction` 为“从光源射向场景”，`L = -direction`；漫反射与高光均做 `max(..., 0)` |
| 上传光源后画面没有任何变化 | uniform 名字拼错（`uPointLights[0].position`）；忘记 `shader.use()`；光源数 `uNum*` 为 0 或超过上限 | 先 `shader.use()`；核对数组下标与成员名；打印实际数量并裁剪到 `MAX_*` 以内；用 `glGetUniformLocation` 检查是否为 -1 |
| 球体高光像“塑料片”或法线贴图/材质不生效 | 贴图未绑定到正确纹理单元；sampler 与纹理单元编号不匹配；材质因子被贴图乘成 0 | 用 `shader.setInt` 显式绑定 `uDiffuseMap`/`uSpecularMap`；先关掉贴图确认纯色材质正确，再开贴图 |
| 切换光源数量后程序崩溃或闪烁 | C++ 端数组越界，传到 shader 的光源数超过 `MAX_*`；或未初始化计数 | 上传前裁剪数量；按 `MAX_*` 定义 C++ 侧上限；每帧显式上传计数 |

## 实战小任务

**目标（约 25 分钟）**：用 Python 写一个与 GLSL 完全同构的三光源 Blinn-Phong 参考实现，预测一个片段的颜色；再在 demo 中加一盏点光源，用该参考值核对渲染结果，确认你理解“光线颜色 × 衰减 × BRDF 累加”的工程含义。

**步骤 1：建立场景**。取一个朝向 +Z 的片段 `P=(0,0,0)`、法线 `N=(0,0,1)`；相机在 `(0,0,5)`，所以 `V=(0,0,1)`；材质 `albedo=(0.8,0.6,0.4)`、`specular=(0.5,0.5,0.5)`、`shininess=32`；环境光 `(0.06,0.07,0.09)`、材质环境 `(0.1,0.1,0.1)`。三盏灯：平行光方向 `(0,0,-1)`、颜色 `(1,0.9,0.8)`；点光在 `(0,0,5)`、颜色 `(0.5,0.5,1.0)`、`Kc=1,Kl=0.09,Kq=0.032`；聚光在 `(0,0,5)`、方向 `(0,0,-1)`、颜色 `(0.2,1.0,0.4)`、同样的衰减系数、内切 12.5°、外切 17.5°。

**步骤 2：写参考实现**（纯 Python，无依赖）：

```python
# tools/blinn_phong_ref.py —— 与 shaders/lit.frag 同构的参考实现
import math

def norm(v):
    l = math.sqrt(sum(x * x for x in v))
    return tuple(x / l for x in v)

def dot(a, b):
    return sum(x * y for x, y in zip(a, b))

def hadamard(a, b):
    return tuple(x * y for x, y in zip(a, b))

def blinn_phong(N, L, V, albedo, spec_color, shininess):
    H = norm(tuple(l + v for l, v in zip(L, V)))
    diff = max(dot(N, L), 0.0)
    spec = max(dot(N, H), 0.0) ** shininess
    return tuple(a * diff + s * spec for a, s in zip(albedo, spec_color))

def add(a, b): return tuple(x + y for x, y in zip(a, b))
def scale(c, s): return tuple(x * s for x in c)
def mul(a, b): return hadamard(a, b)

P = (0.0, 0.0, 0.0)
N = (0.0, 0.0, 1.0)
V = norm((0.0 - 0.0, 0.0 - 0.0, 5.0 - 0.0))
albedo = (0.8, 0.6, 0.4)
spec_color = (0.5, 0.5, 0.5)
shininess = 32.0

ambient = mul(mul((0.06, 0.07, 0.09), (0.1, 0.1, 0.1)), albedo)
total = ambient

# 1) 平行光：direction 从光源射向场景，所以 L 取反
L_dir = norm(tuple(-x for x in (0.0, 0.0, -1.0)))
c_dir = scale(mul((1.0, 0.9, 0.8), blinn_phong(N, L_dir, V, albedo, spec_color, shininess)), 1.0)
total = add(total, c_dir)
print("directional:", tuple(round(x, 4) for x in c_dir))

# 2) 点光源：方向为 position - fragPos，距离衰减
to_light = tuple(p - q for p, q in zip((0.0, 0.0, 5.0), P))
d = math.sqrt(sum(x * x for x in to_light))
L_point = norm(to_light)
att = 1.0 / (1.0 + 0.09 * d + 0.032 * d * d)
c_point = scale(mul((0.5, 0.5, 1.0), blinn_phong(N, L_point, V, albedo, spec_color, shininess)), att)
total = add(total, c_point)
print("point:      ", tuple(round(x, 4) for x in c_point), "att=", round(att, 4))

# 3) 聚光灯：额外乘 smoothstep(cosOut, cosIn, theta)
def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)

cos_in, cos_out = math.cos(math.radians(12.5)), math.cos(math.radians(17.5))
theta = dot(tuple(-x for x in L_point), norm((0.0, 0.0, -1.0)))
spot = smoothstep(cos_out, cos_in, theta)
c_spot = scale(mul((0.2, 1.0, 0.4), blinn_phong(N, L_point, V, albedo, spec_color, shininess)), att * spot)
total = add(total, c_spot)
print("spot:       ", tuple(round(x, 4) for x in c_spot), "spot=", round(spot, 4))
print("total:      ", tuple(round(x, 4) for x in total))
```

**步骤 3：运行并核对**：

```bash
python3 tools/blinn_phong_ref.py
```

预期输出（取整到 4 位小数）：

```text
directional: (1.3, 0.99, 0.72)
point:       (0.2889, 0.2444, 0.4) att= 0.4444
spot:        (0.1156, 0.4889, 0.16) spot= 1.0
total:       (1.7092, 1.7275, 1.2836)
```

注意 `total` 超过 1.0 是正常的：这里还在线性 HDR 空间，最终应交给第 7 章的色调映射与 sRGB 编码；若直接写进 8 位默认帧缓冲，会被钳制到 1.0，看起来就“过曝”。

**步骤 4：接进 demo**。把 `UploadLights` 的 `pointLights` 设为上面那盏灯，并在片元着色器里核对 `uViewPos=(0,0,5)`、材质参数与脚本一致；渲染一个正对相机的平面，把相机固定到 `(0,0,5)`，在 RenderDoc 中读取该平面中心像素。注意最终窗口输出还会经过 sRGB 编码或色调映射，比较时应先把参考值转成同样的输出空间，或先在 shader 末尾临时关掉映射。

**验收标准**：脚本输出与上面 4 行一致（允许 0.0001 误差）；demo 的平面中心像素与 `total` 一致（若渲染到 HDR 缓冲，可用 RenderDoc 读取浮点附件；若写 8 位默认帧缓冲，先关掉色调映射/编码并把参考值按同样方式量化后再比较）；把点光开关关掉后，画面明显变暗且只剩平行光+聚光；把 `Kq` 从 0.032 改成 0.32 后，点光贡献按脚本预期下降。

**可选扩展**：把点光换成两盏不同距离的灯，验证累加与衰减；给聚光灯实现“手电筒跟随相机”并比较 linear 与 smoothstep 的边缘；用 `uNum*` 做光源开关，在 UI 上显示每盏灯的贡献（调试用）。

## 本章小结

- Lambert 漫反射看 `dot(N, L)`；Phong 高光比较反射方向 R 与视线 V；Blinn-Phong 用半程向量 H 比较 N 与 H。同一指数下 Blinn 更宽，`n_Blinn ≈ 4 n_Phong` 只是峰值近似，两者都不能量守恒。
- 法线用逆转置矩阵变换；仅旋转与均匀缩放可退化为 `mat3(model)`，非均匀缩放必须逆转置，插值后必须在片段着色器归一化。光照空间要统一。
- 材质由 ambient / diffuse / specular / shininess 与漫反射、高光贴图组成；漫反射贴图 sRGB 解码、高光贴图线性，贴图只在 `main` 采样一次。
- 平行光无衰减；点光 `A = 1/(Kc+Kl*d+Kq*d²)`，`Kc=1` 防灯芯过曝；聚光在内、外切角间用 `smoothstep` 过渡，余弦顺序不能写反。
- 多光源前向架构用结构体数组加计数循环累加，环境光只加一次；排错按“环境光 → 单平行光 → 法线可视化 → 空间一致性 → 高光 → 衰减/聚光”二分隔离。
- 遇到“高光不对/物体发灰/相机一转就变”，先查法线归一化与空间，再查贴图色彩空间；遇到“灯不亮”，先查计数、uniform 名字与切角顺序。

## 动手练习与思考题

1. **Phong 与 Blinn-Phong 的截断对比**：取 `N=(0,0,1)`、`L=V=(0,0.8,0.6)`、`n=8`。分别计算 R、`R·V`、H、`N·H`，并求两种模型的高光值；由此说明为什么 Blinn-Phong 在掠射位置不会出现硬截断。

<details>
<summary>参考答案与解题思路</summary>

$\mathbf{N}\cdot\mathbf{L}=0.6$，反射向量为：

$$
\mathbf{R}=2\times0.6\times(0,0,1)-(0,0.8,0.6)=(0,-0.8,0.6)
$$

于是 $\mathbf{R}\cdot\mathbf{V}=0\times0+(-0.8)\times0.8+0.6\times0.6=-0.28<0$，Phong 高光为 $\max(-0.28,0)^8=0$。

Blinn 的半程向量为：

$$
\mathbf{H}=\text{normalize}\big((0,0.8,0.6)+(0,0.8,0.6)\big)=(0,0.8,0.6)
$$

即 $\mathbf{H}=\mathbf{L}$，故 $\mathbf{N}\cdot\mathbf{H}=0.6$，高光为 $0.6^8$。计算 $0.6^2=0.36$、$0.6^4=0.1296$、$0.6^8=0.016796$，约为 $0.0168$。Phong 在边界掉到 $0$，Blinn 仍保留连续尾部（$n=32$ 时约 $8\times10^{-8}$）。

</details>

2. **法线矩阵手算**：取 M 为 X 轴拉伸 2 倍，表面法线 `n=(1,1,0)/√2`，切向量 `t=(1,-1,0)`。请计算 `M*t`、用 M 变换法线再归一化的结果、用逆转置变换法线的结果，并验证哪一个是正确的法线。再说明若把 X 方向拉伸 2 倍，法线在 X 方向的分量应当变大还是变小。

<details>
<summary>参考答案与解题思路</summary>

变换后的切线为 $\mathbf{T}=\mathbf{M}\mathbf{t}=(2,-1,0)$。用模型矩阵直接变换法线：

$$
\mathbf{M}\mathbf{n}=(1.4142,0.7071,0)\ \Longrightarrow\ \text{normalized}\ (0.8944,0.4472,0)
$$

与 $\mathbf{T}$ 点乘得 $0.8944\times2+0.4472\times(-1)=1.3416\ne0$，不垂直，错误。

逆转置矩阵为 $(\mathbf{M}^{-1})^\top=\text{diag}(0.5,1,1)$，作用于法线：

$$
(\mathbf{M}^{-1})^\top\mathbf{n}=(0.3536,0.7071,0)\ \propto\ (1,2,0)\ \Longrightarrow\ \text{normalized}\ (0.4472,0.8944,0)
$$

与 $\mathbf{T}=(2,-1,0)$ 点乘得 $0.8944-0.8944=0$，正确。可见拉伸轴上的法线分量应缩小（$0.7071\to0.4472$），这正是逆转置“缩放取倒数”的效果。

</details>

3. **聚光灯与衰减联合计算**：某点光源同时是聚光灯，设 `Kc=1`、`Kl=0.14`、`Kq=0.07`，着色点距光源 `d=6`，偏离轴线角度 `θ=15°`；聚光灯内切角 `10°`、外切角 `20°`。请计算距离衰减 `A(6)`、线性聚光因子 `t`、`smoothstep` 后的 `S`，以及两者相乘的最终系数。若把内外切角接反，结果会怎样？

<details>
<summary>参考答案与解题思路</summary>

距离衰减：

$$
A(6)=\frac{1}{1+0.14\times6+0.07\times36}=\frac{1}{1+0.84+2.52}=\frac{1}{4.36}\approx0.2294
$$

余弦值：$\cos10^\circ=0.9848$、$\cos20^\circ=0.9397$、$\cos15^\circ=0.9659$。线性因子：

$$
t=\frac{0.9659-0.9397}{0.9848-0.9397}=\frac{0.0262}{0.0451}\approx0.5809
$$

`smoothstep` 得 $S=3t^2-2t^3\approx3\times0.3374-2\times0.1960\approx0.6202$。最终系数：

$$
A\times S\approx0.2294\times0.6202\approx0.1423
$$

内外切角接反（$\text{outerCutOff}>\text{cutOff}$）会让 `smoothstep` 的边界次序颠倒，结果要么恒为 $0$（灯不亮），要么恒为 $1$（退化成点光）。因此必须保证内侧余弦大于外侧余弦，并在 C++ 端用 `glm::cos(glm::radians(角度))` 生成。

</details>

4. **综合排错**：一个物体先沿 Y 轴拉伸 2 倍，再绕 Z 轴旋转，使用平行光照明。运行后发现三个现象：某些角度整片发黑；光照方向看起来反了；旋转相机时明暗分布发生变化。请列出至少四条可能原因及验证方法。另取 `N=(0,0,1)`、`L=(0.6,0,0.8)`、反照率 `(0.5,0.3,0.2)`、光色 `(1,0.9,0.8)`，计算正确的 Lambert 漫反射分量。

<details>
<summary>参考答案与解题思路</summary>

可能原因与验证方法：

1. **法线矩阵错误**：非均匀拉伸后仍用 `mat3(model)` 变换法线，法线不再垂直，某些面 `N·L<=0` 导致整片发黑。验证：输出 `normalize(vNormal)*0.5+0.5` 应随物体旋转平滑变化；改用 `transpose(inverse(mat3(model)))` 再观察。
2. **光照方向符号反了**：`direction` 定义成“从场景指向光源”，代码却用 `L = normalize(direction)`，亮面变暗面。验证：单开平行光并输出 `max(dot(N,L),0)`；把 `direction` 取反，亮面应对调。
3. **光照空间不一致**：法线在世界空间，`uViewPos` 或光源方向却用了观察空间坐标，相机一转明暗就漂。验证：保持物体不动、旋转相机，平行光下明暗分布应不变；若变化则统一到世界空间（或统一到观察空间并变换光源）。
4. **法线未归一化 / 属性缺失 / 背光高光**：插值后的法线长度小于 1，或 `layout(location=1)` 的属性未启用导致法线全为零；若 `dot(N,L)` 未 clamp 或高光未屏蔽背光，也会出现异常黑面。验证：检查顶点属性指针、步长与偏移，并在片段着色器 `normalize(vNormal)`，对漫反射与高光统一加 `max(...,0)`。

另外，若 `uNumDirLights` 为 0，画面只剩环境光，也会看起来“整片发黑”，检查 uniform 值即可排除。

Lambert 漫反射计算：$\mathbf{N}\cdot\mathbf{L}=0.8$，逐通道相乘得：

$$
\mathbf{L}_d=(0.5,0.3,0.2)\odot(1,0.9,0.8)\times0.8=(0.4,\,0.216,\,0.128)
$$

如果代码输出与 $(0.4,0.216,0.128)$ 不符，优先检查反照率贴图是否被 sRGB 二次解码、光源颜色是否被重复相乘，以及法线是否归一化。

</details>
