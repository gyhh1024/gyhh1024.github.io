---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 6
series_title: OpenGL
tags: [OpenGL, 图形编程, 着色器, PBR]
title: OpenGL 06 · 光照模型、法线矩阵与多光源架构
summary: 对比 Phong 与 Blinn-Phong 半程向量高光，严格推导法线逆转置矩阵，构建材质结构体、平行光/点光源二次衰减/聚光灯平滑圆锥与 GLSL 多光源架构。
---

## 本章目标与前置知识

第 5 章的立方体只有一层 $\max(\mathbf{N}\cdot\mathbf{L},0)$ 明暗，它足以让几何体不像剪影，却还没有高光、材质差异、距离衰减与多光源。真实场景中每个像素要累加太阳、路灯与手电筒的贡献，物体被非均匀拉伸时法线也不能歪。这些问题归结为四件事：向量如何定义、法线如何变换、光照在哪个空间计算、能量如何随距离衰减。学完本章，你应当能够：

- 说清 Lambert 漫反射、Phong 反射高光与 Blinn-Phong 半程向量的几何差异，并手算高光强度。
- 推导法线矩阵 $(\mathbf{M}^{-1})^\top$，解释非均匀缩放为何带歪法线，并在 CPU 与 GLSL 两端正确构造。
- 设计材质结构体，正确接入漫反射贴图（sRGB）与高光贴图（线性），避免重复采样与色彩空间错误。
- 推导平行光、点光源二次衰减与聚光灯内外切角，并代入数字计算衰减因子与 spot 因子。
- 编写结构体数组形式的 GLSL 多光源着色器，在 C++ 端完成材质、纹理单元与光源 uniform 上传。
- 形成系统的排错顺序，定位全黑、过曝、法线错误与空间不一致等常见病。

**前置知识**：第 4 章的纹理采样与 sRGB 线性工作流、第 5 章的 MVP 变换与法线矩阵预览；熟悉单位向量、点积、叉积与 GLSL 结构体。

## 从 Lambert 到 Phong：漫反射与高光的物理直觉

光照计算的第一步是定义三个以着色点为起点的单位向量：$\mathbf{N}$ 为表面法线，$\mathbf{L}$ 指向光源，$\mathbf{V}$ 指向相机。方向光的 `direction` 通常定义为“从光源射向场景”，故 $\mathbf{L}=\text{normalize}(-\text{direction})$；符号搞反是“物体越转越黑”的头号原因。

**Lambert 漫反射**描述粗糙表面对光的均匀散射。入射光与法线的夹角越小，单位面积接收到的能量越多，正比于 $\cos\theta = \mathbf{N}\cdot\mathbf{L}$；当 $\mathbf{N}\cdot\mathbf{L} \le 0$ 时，光从表面背面射来，贡献为零。逐通道表达式为：

$$
\mathbf{L}_d = \mathbf{k}_d \odot \mathbf{I}\, \max(\mathbf{N}\cdot\mathbf{L}, 0)
$$

其中 $\mathbf{k}_d$ 是反照率（Albedo）或漫反射颜色，$\mathbf{I}$ 是光源颜色与强度，$\odot$ 表示逐通道相乘。取 $\mathbf{N}=(0,0,1)$、$\mathbf{L}=\text{normalize}(1,1,1)=(0.5774,0.5774,0.5774)$，则 $\mathbf{N}\cdot\mathbf{L}=0.5774$；若 $\mathbf{k}_d=(0.8,0.2,0.2)$、$\mathbf{I}=(1,1,1)$，漫反射项为：

$$
\mathbf{L}_d = (0.8,0.2,0.2)\times 0.5774 = (0.4619,\,0.1155,\,0.1155)
$$

入射角从 $0^\circ$ 变到 $60^\circ$ 时 $\mathbf{N}\cdot\mathbf{L}$ 从 $1$ 降到 $0.5$，漫反射亮度正好减半。环境光用经验近似 $\mathbf{L}_a=\mathbf{k}_a\odot\mathbf{I}_a$ 补足背光面，系数常取 $0.03$ 到 $0.1$。

**Phong 高光**则模拟镜面反射。先把入射光关于法线做镜面反射，得到反射方向：

$$
\mathbf{R} = 2(\mathbf{N}\cdot\mathbf{L})\mathbf{N} - \mathbf{L}
$$

当视线 $\mathbf{V}$ 与 $\mathbf{R}$ 完全重合时高光最强；偏得越远衰减越快，用指数 $n$（shininess）控制高光的光斑大小：

$$
\mathbf{L}_s = \mathbf{k}_s \odot \mathbf{I}\, \max(\mathbf{R}\cdot\mathbf{V}, 0)^n
$$

$n$ 越大，高光越尖锐；$n=8$ 时是很宽的光斑，$n=256$ 时只剩一个针尖。注意 $n$ 是“指数”而非角度，与第 8 章的粗糙度方向恰好相反：粗糙度越大光斑越宽，$n$ 越大光斑越窄。Phong 完整模型为：

$$
\mathbf{I}_{\text{Phong}} = \mathbf{k}_a\odot\mathbf{I}_a + \mathbf{k}_d\odot\mathbf{I}\max(\mathbf{N}\cdot\mathbf{L},0) + \mathbf{k}_s\odot\mathbf{I}\max(\mathbf{R}\cdot\mathbf{V},0)^n
$$

还要区分 **Phong 光照模型**（上面这套经验公式）与 **Phong 着色**（逐片元插值法线做光照，相对逐顶点光照的 Gouraud 着色）。本章公式全部在片段着色器执行：法线由顶点着色器输出，经光栅化插值，再在片段着色器归一化。

这套模型不满足能量守恒：没有菲涅耳项与微表面分布，$n$ 与真实粗糙度也无对应关系；但它便宜、直观，至今仍是风格化渲染与教学示例的默认选择，物理化改造留到第 8 章。

## Phong 与 Blinn-Phong 的数学对比与数值算例

Phong 每个片段都要先算反射向量 $\mathbf{R}$ 再点乘 $\mathbf{V}$。Blinn-Phong 换了个代理：高光最强时视线与反射方向重合，此时“光与视线的角平分线”也应与法线对齐。定义半程向量：

$$
\mathbf{H} = \frac{\mathbf{L}+\mathbf{V}}{\lVert \mathbf{L}+\mathbf{V}\rVert}
$$

然后把高光改成 $\max(\mathbf{N}\cdot\mathbf{H},0)^n$。当 $\mathbf{L}$、$\mathbf{V}$、$\mathbf{N}$ 共面时，$\mathbf{H}$ 位于 $\mathbf{L}$ 与 $\mathbf{V}$ 的角平分线，而 $\mathbf{R}$ 与 $\mathbf{V}$ 的夹角 $\theta$ 恰是 $\mathbf{N}$ 与 $\mathbf{H}$ 夹角的两倍：

$$
\mathbf{N}\cdot\mathbf{H} = \cos\!\left(\frac{\theta}{2}\right), \qquad \mathbf{R}\cdot\mathbf{V} = \cos\theta
$$

这个二倍角关系直接决定了观感差异：同一 $n$ 下 Blinn-Phong 比较的是半角，光斑明显更宽。小角度近似 $\cos\theta\approx1-\theta^2/2$、$\cos(\theta/2)\approx1-\theta^2/8$，得 $(\cos(\theta/2))^n\approx e^{-n\theta^2/8}$ 与 $(\cos\theta)^m\approx e^{-m\theta^2/2}$；令衰减速率相等，即 $n/8=m/2$：

$$
n_{\text{Blinn}} \approx 4\,n_{\text{Phong}}
$$

表 1 给出固定 $n=32$ 时的数值对比（$\theta$ 为 $\mathbf{R}$ 与 $\mathbf{V}$ 的夹角），并额外列出 Blinn 取 $n=128$ 的匹配效果：

| $\theta$ | Phong $n=32$ | Blinn $n=32$ | Blinn $n=128$ |
| --- | --- | --- | --- |
| $0^\circ$ | $1$ | $1$ | $1$ |
| $15^\circ$ | $0.330$ | $0.760$ | $0.333$ |
| $30^\circ$ | $0.0100$ | $0.330$ | $0.0118$ |
| $45^\circ$ | $1.5\times10^{-5}$ | $0.0795$ | $4.0\times10^{-5}$ |
| $60^\circ$ | $2.3\times10^{-10}$ | $0.0100$ | $1.0\times10^{-8}$ |

可见 $n=128$ 的 Blinn 在 $15^\circ$ 到 $45^\circ$ 与 $n=32$ 的 Phong 接近，但 $60^\circ$ 尾部仍差约 40 倍；“指数乘 4 完全等价”只是峰值附近的近似，迁移时仍要重调 shininess。

### 两个模型真正的分歧：$R\cdot V \le 0$ 的边界

考虑 $\mathbf{N}=(0,0,1)$，光与视线都从斜上方照来，取 $\mathbf{L}=\mathbf{V}=(0,0.8,0.6)$。此时 $\mathbf{N}\cdot\mathbf{L}=0.6$，反射方向为：

$$
\mathbf{R} = 2\times0.6\times(0,0,1) - (0,0.8,0.6) = (0,-0.8,0.6)
$$

而 $\mathbf{R}\cdot\mathbf{V}=0\times0+(-0.8)\times0.8+0.6\times0.6=-0.28<0$，Phong 的 $\max(\mathbf{R}\cdot\mathbf{V},0)$ 直接截断为 $0$；Blinn 的半程向量此时就是 $\mathbf{L}$ 本身，$\mathbf{N}\cdot\mathbf{H}=0.6$，$n=8$ 时仍有 $0.6^8\approx0.0168$ 的高光（$n=32$ 时约 $8\times10^{-8}$）。即 Phong 高光在边缘**硬截断**，而 Blinn 始终连续衰减。

不过 Blinn-Phong 也非物理正确：掠射角会把高光拉成细长亮带，视线与光向接近相反时 $\mathbf{L}+\mathbf{V}$ 接近零向量，归一化产生噪声；实现时加长度保护，或乘 $\text{step}(0,\mathbf{N}\cdot\mathbf{L})$ 避免背光高光。PBR 用 GGX 解决这些问题，但轻量渲染仍常用它。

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

## 法线矩阵：为什么是 $(\mathbf{M}^{-1})^\top$

第 5 章在旋转立方体上直接用了 `transpose(inverse(mat3(model)))`。当时只有旋转，它与 `mat3(model)` 等价；一旦加入非均匀缩放，两者就分道扬镳：**顶点位置是切向量，法线是余切向量（covector），变换规律不同**。

设模型矩阵为 $\mathbf{M}$，切向量随几何体变换为 $\mathbf{t}'=\mathbf{M}\mathbf{t}$。法线 $\mathbf{n}$ 与所有切向量垂直，变换后的 $\mathbf{n}'$ 必须满足 $\mathbf{n}'\cdot\mathbf{t}'=0$。设 $\mathbf{n}'=\mathbf{A}\mathbf{n}$，则：

$$
(\mathbf{A}\mathbf{n})^\top(\mathbf{M}\mathbf{t}) = \mathbf{n}^\top \mathbf{A}^\top \mathbf{M}\mathbf{t} = 0
$$

要对所有满足 $\mathbf{n}^\top\mathbf{t}=0$ 的 $\mathbf{t}$ 成立，充分条件是 $\mathbf{A}^\top\mathbf{M}$ 为数量矩阵：

$$
\mathbf{A}^\top\mathbf{M} = \lambda\mathbf{I} \quad\Longrightarrow\quad \mathbf{A} = \lambda\mathbf{M}^{-\top}
$$

法线最后要归一化，标量 $\lambda$ 无关紧要，于是得到著名结论：

$$
\mathbf{n}' = \text{normalize}\!\left((\mathbf{M}^{-1})^\top \mathbf{n}\right)
$$

矩阵 $(\mathbf{M}^{-1})^\top$ 就是**法线矩阵**。若 $\mathbf{M}=\mathbf{R}\mathbf{S}$（旋转乘对角缩放），由 $(\mathbf{R}\mathbf{S})^{-\top}=\mathbf{R}\mathbf{S}^{-1}$ 可知旋转原样保留、缩放取倒数。直观地说，沿某轴拉长 $2$ 倍，法线在该轴的分量要减半，才能继续与拉长后的切线垂直。

### 手算：一次非均匀缩放如何带歪法线

取 $\mathbf{M}=\text{diag}(1,2,1)$，只在 $Y$ 方向拉伸 $2$ 倍。表面法线 $\mathbf{n}=(1,1,0)/\sqrt2$，切向量 $\mathbf{t}=(1,-1,0)$。变换后切线 $\mathbf{T}=\mathbf{M}\mathbf{t}=(1,-2,0)$。

若直接用模型矩阵变换法线：$\mathbf{M}\mathbf{n}=(0.7071,1.4142,0)$，归一化约 $(0.4472,0.8944,0)$；与 $\mathbf{T}$ 点乘得 $0.4472-1.7889=-1.3417\ne0$，已不垂直。改用逆转置 $\mathbf{M}^{-\top}=\text{diag}(1,0.5,1)$，得 $(0.7071,0.3536,0)\propto(2,1,0)$，归一化 $(0.8944,0.4472,0)$，与 $\mathbf{T}$ 点乘为 $0$，正确。

### 工程实现与空间一致性

CPU 端计算法线矩阵的推荐写法是：

```cpp
const glm::mat3 normalMatrix = glm::transpose(glm::inverse(glm::mat3(model)));
shader.setMat3("uNormalMatrix", normalMatrix);
```

顶点着色器用 `vNormal = uNormalMatrix * aNormal;` 输出世界空间法线，片段着色器再 `normalize(vNormal)`。两个容易忽略的点：

- **必须在片段着色器里归一化**。插值后法线长度必然小于 1，不归一化会让 $\mathbf{N}\cdot\mathbf{L}$ 整体偏小，物体发暗且高光偏移；法线矩阵只保证方向，不保证插值后的长度。
- **光照空间必须统一**。本章在世界空间光照：法线用世界空间法线矩阵，光源与相机位置也用世界坐标。若改为观察空间，法线矩阵换成 `transpose(inverse(mat3(view * model)))`，光源位置先用 `view` 变换；千万不能混用两个空间，否则相机一转明暗就漂。

性能上，逐顶点求 `inverse` 很昂贵，应在 CPU 上每帧按物体算一次，或像第 8 章那样为每个实例预先算好。仅含旋转与均匀缩放的模型可直接把 `mat3(model)` 当法线矩阵（均匀缩放的倒数会被归一化消掉），非均匀缩放必须用逆转置；若模型可能含剪切，始终用逆转置最稳妥。

## 材质结构体与漫反射、高光贴图

光照公式的 $\mathbf{k}_a$、$\mathbf{k}_d$、$\mathbf{k}_s$、$n$ 若只靠 uniform 传纯色，所有物体都像同一种塑料。把它们收进**材质（Material）**结构体，并用贴图提供逐像素变化：

```glsl
struct Material {
    vec3 ambient;
    vec3 diffuse;
    vec3 specular;
    float shininess;
};
```

C++ 端对应一个同名字段的结构体，并额外保存两张纹理对象：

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

`shininess` 的合理范围通常是 $[2, 256]$：取 $2$ 时高光糊满正面，取 $256$ 时只剩极小亮点。很多引擎允许到 $1024$，但在 8 位 LDR 帧缓冲中，$256$ 之后肉眼差别很小，反而容易因指数过陡产生锯齿。改用 PBR 后，`shininess` 会被“粗糙度 + 金属度”取代，`specular` 也会被 $F_0$ 的物理定义替换；本章保留经典材质只是为了讲清多光源架构。

## 多光源架构：平行光、点光源与聚光灯

现实场景很少只有一盏灯。前向渲染（Forward Rendering）在同一个片段着色器里遍历所有光源，把每盏灯对当前片段的贡献累加。三类常见光源的参数与衰减规律各不相同。

### 平行光（Directional Light）

太阳、月光可视为距离极远、光线平行且不衰减的光源，只需方向 `direction`（从光源射向场景）与颜色 `color`。着色时令 $\mathbf{L}=\text{normalize}(-\text{direction})$，代入 Blinn-Phong 即可。它与第 5 章相机的 `front` 语义相反；若发现只有背光面亮，先把 `direction` 取反试试。

### 点光源（Point Light）与二次衰减

点光源位于世界空间某点 `position`，向四周发光；$\mathbf{L}=\text{normalize}(\text{position}-\text{fragPos})$，距离 $d=\lVert\text{position}-\text{fragPos}\rVert$。物理辐照度按 $1/d^2$ 衰减，但纯平方反比在稍远处就压到接近零，美术难以控制范围，因此实时渲染广泛采用带三个可调系数的经验公式：

$$
A(d) = \frac{1}{K_c + K_l\,d + K_q\,d^2}
$$

取 $K_c=1.0$、$K_l=0.09$、$K_q=0.032$，手算几组距离：

| 距离 $d$ | 分母 $K_c+K_ld+K_qd^2$ | 衰减 $A(d)$ |
| --- | --- | --- |
| $0$ | $1.00$ | $1.000$ |
| $5$ | $1+0.45+0.80=2.25$ | $0.444$ |
| $10$ | $1+0.90+3.20=5.10$ | $0.196$ |
| $20$ | $1+1.80+12.80=15.60$ | $0.064$ |
| $30$ | $1+2.70+28.80=32.50$ | $0.031$ |
| $50$ | $1+4.50+80.00=85.50$ | $0.012$ |

与纯平方反比相比，$d=10$ 时 $1/d^2=0.01$，比表中 $0.196$ 暗了近 $20$ 倍；$d=50$ 时仅 $0.0004$，几乎消失。$K_c=1$ 保证 $d=0$ 时 $A=1$，灯芯附近不过曝；$K_l$、$K_q$ 控制照射距离。若误设 $K_c=0.1$，灯附近衰减变成 $10$，贴近灯时会被瞬间照爆。这些系数**没有物理单位**：厘米场景若仍用米制系数，$K_q$ 就要调小几个数量级，否则灯只能照亮脚下一小圈。工程上常先定“有效半径”再反推系数。

### 聚光灯（Spot Light）与平滑圆锥

聚光灯是带方向的点光源：既按距离衰减，又只在圆锥内照明。设 `direction` 为光源射向场景的方向、$\mathbf{L}$ 为着色点指向光源，则光线与聚光轴夹角的余弦为：

$$
\theta = (-\mathbf{L})\cdot\text{normalize}(\text{direction})
$$

当 $\theta$ 大于内切角余弦时全亮，小于外切角余弦时全灭，中间平滑过渡。设内切角为 $\theta_{\text{in}}$、外切角为 $\theta_{\text{out}}$，则：

$$
S(\theta) = \text{smoothstep}\!\left(\cos\theta_{\text{out}},\ \cos\theta_{\text{in}},\ \theta\right)
$$

因为角度越小余弦越大，所以 $\cos\theta_{\text{in}}>\cos\theta_{\text{out}}$，`smoothstep` 的两个边界顺序不能写反。用线性插值也可写为 $\text{clamp}\!\left(\frac{\theta-\cos\theta_{\text{out}}}{\cos\theta_{\text{in}}-\cos\theta_{\text{out}}},0,1\right)$，差别是 `smoothstep` 在两端导数为零，光斑边缘不会出现亮度折线。手算一组：内切角 $12.5^\circ$、外切角 $17.5^\circ$、偏离轴线 $15^\circ$。查得 $\cos12.5^\circ=0.9763$、$\cos17.5^\circ=0.9537$、$\cos15^\circ=0.9659$，线性因子为：

$$
t = \frac{0.9659-0.9537}{0.9763-0.9537} = \frac{0.0122}{0.0226} \approx 0.5407
$$

再用 $S=3t^2-2t^3$ 得 $S\approx3\times0.2924-2\times0.1581\approx0.561$。若距灯 $d=10$，$A(10)\approx0.196$，最终强度系数为 $0.196\times0.561\approx0.110$，只剩灯芯的约 $11\%$。若把内外切角余弦写反，`smoothstep` 的边界变成“下界大于上界”，结果不可预期，常见表现是恒为 $0$（灯不亮）或恒为 $1$（退化成点光），这是聚光灯调试最常见的错误。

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

把三类光放进同一着色器时有三个要点。第一，**光源用 `uniform` 结构体数组**加计数控制循环，零盏灯直接跳过。第二，**每盏灯的漫反射与高光分别乘该灯的颜色、衰减与聚光因子**，环境光只加一次。第三，**前向渲染代价是“片段数 × 光源数”**：1080p 每像素算 10 盏灯，消耗成倍增长；可按物体剔除光源、限制灯数、改用 UBO 或延迟渲染。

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

几个细节：`BlinnPhong` 不乘光源颜色与衰减，调用方按“平行光不衰减、点光乘 $A(d)$、聚光再乘 $S(\theta)$”组合；`smoothstep(outerCutOff, cutOff, theta)` 的参数顺序与“外小内大”的余弦关系对应；`max(d, 1e-4)` 防止片元恰好落在光源位置时除零。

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

## 光照排查：法线未归一化与空间不一致

光照 bug 往往“画面能出来，但怎么看都不对”。推荐按固定顺序二分隔离，每次只保留一个变量：

1. **只保留环境光**：光源计数全设为 0，只留 `uAmbientLight * albedo`。若仍全黑，问题不在光照公式，而在反照率为零、贴图未绑定/不完整，或矩阵/顶点属性没传对。
2. **只开一盏平行光，可视化 $\mathbf{N}\cdot\mathbf{L}$**：片段输出改为 `vec4(vec3(max(dot(N, L), 0.0)), 1.0)`。明暗交界线应随物体平滑移动；若纯黑，检查 `direction` 是否该取反、法线属性位置与 `uNormalMatrix`。
3. **检查法线本身**：输出 `normalize(vNormal) * 0.5 + 0.5`，颜色应随立方体连续变化。若各面同色或整片灰色，说明法线没传进来，或 `uNormalMatrix` 未上传。
4. **检查空间一致性**：固定相机转物体，光照应随物体动；再转相机，平行光下明暗分布不应变。若相机一转就漂，说明法线与某个方向不在同一空间，或 `uViewPos` 传错。
5. **加高光**：先把 `shininess` 降到 $8$ 确认高光出现，再升到 $32$、$128$。消失通常是 `uNormalMatrix` 错误、$\mathbf{H}$ 未归一化，或高光贴图太暗。
6. **加衰减与聚光**：先把 `cutOff` 设为 $1$、`outerCutOff` 设为 $-1$，让聚光退化为点光，确认距离衰减；再恢复切角检查余弦大小。衰减太强时先核对场景单位与灯距，再调 $K_l$、$K_q$。

法线错误最常见的是**未归一化**与**错误变换**：插值后法线长度小于 $1$ 会让 $\mathbf{N}\cdot\mathbf{L}$、$\mathbf{N}\cdot\mathbf{H}$ 同时偏小，表现为发灰、高光变宽偏移；用 `mat3(model)` 变换法线又加非均匀缩放时，一拉长明暗分界就歪。两处都应在片段着色器归一化并改用逆转置。色彩空间方面，漫反射贴图 `GL_RGB8` 却启用 `GL_FRAMEBUFFER_SRGB` 会抬高亮度、暗部发灰；高光贴图误标 sRGB 会让暗部高光变亮。牢记：**颜色贴图解码一次、输出编码一次，数据贴图全程线性**。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 环境光下也全黑 | 反照率为零；纹理未绑定/未生成 Mipmap；`uUseDiffuseMap` 为真但纹理 ID 为 0；`FragColor` 被后续逻辑覆盖 | 先把 `uUseDiffuseMap` 设为 0，改用纯色 `uMaterial.diffuse`；再检查纹理绑定与 `glGenerateMipmap` |
| 明暗分界线随相机转动而漂移 | 法线在世界空间，而 `uViewPos`/光源方向在观察空间；或 `uNormalMatrix` 用了 view 矩阵却按世界空间传光源 | 统一到世界空间：法线用 `transpose(inverse(mat3(model)))`，`uViewPos` 传相机世界坐标；或全部改到观察空间并同步变换光源 |
| 非均匀缩放后法线歪斜、受光面判断错误 | 用 `mat3(model)` 直接变换法线；或忘记在片段着色器归一化 | 法线矩阵改为 `transpose(inverse(mat3(model)))`；插值后在片段着色器 `normalize(vNormal)` |
| 高光光斑消失，或整个物体泛白 | `shininess` 设为 0（高光恒为 1）；`H` 未归一化；高光贴图被当作 sRGB 解码；双重 Gamma | `shininess` 取 $[2,256]$；`normalize(L+V)`；高光贴图用 `GL_RGBA8`；确认只做一次 sRGB 编码 |
| 点光源贴近时过曝，稍远就一片黑 | `Kc < 1` 导致近处 $A>1$；`Kq` 与场景单位不匹配（厘米场景仍用米制系数） | 保持 $K_c=1$，按场景尺度重调 $K_l$、$K_q$；用有效半径反推系数；必要时限制最大强度 |
| 聚光灯完全不亮，或变成了普通点光源 | 内外切角余弦写反（`cutOff < outerCutOff`）；`direction` 方向取反；两角相等导致 `smoothstep` 边界退化 | 保证 $\cos\theta_{\text{in}} > \cos\theta_{\text{out}}$，C++ 端用 `glm::cos(glm::radians(...))` 换算；用 `dot(normalize(fragPos-lightPos), normalize(direction))` 算 $\theta$ |
| 光照方向反了：亮面变暗面 | 平行光的 `direction` 语义用反，$\mathbf{L}$ 没有取负；或 `dot(N, L)` 忘了 `max` 导致背光面得到负贡献 | 统一约定 `direction` 为“从光源射向场景”，$L=-\text{direction}$；漫反射与高光均做 `max(..., 0)` |
| 上传光源后画面没有任何变化 | uniform 名字拼错（`uPointLights[0].position`）；忘记 `shader.use()`；光源数 `uNum*` 为 0 或超过上限 | 先 `shader.use()`；核对数组下标与成员名；打印实际数量并裁剪到 `MAX_*` 以内；用 `glGetUniformLocation` 检查是否为 $-1$ |

## 本章小结

- Lambert 漫反射为 $\mathbf{k}_d\odot\mathbf{I}\max(\mathbf{N}\cdot\mathbf{L},0)$；Phong 高光比较 $\mathbf{R}$ 与 $\mathbf{V}$，Blinn-Phong 用 $\mathbf{H}=\text{normalize}(\mathbf{L}+\mathbf{V})$ 比较 $\mathbf{N}$ 与 $\mathbf{H}$。
- 同一 shininess 下 Blinn 高光更宽，峰值附近 $n_{\text{Blinn}}\approx4n_{\text{Phong}}$；两者在 $\mathbf{R}\cdot\mathbf{V}\le0$ 处行为不同，Blinn 不硬截断，但都不是能量守恒模型。
- 法线用逆转置矩阵 $(\mathbf{M}^{-1})^\top$ 变换；仅旋转与均匀缩放可退化为 `mat3(model)`，非均匀缩放必须逆转置，插值后要在片段着色器归一化。
- 材质由 ambient / diffuse / specular / shininess 与漫反射、高光贴图组成；漫反射贴图 sRGB 解码、高光贴图线性，贴图只在 `main` 采样一次。
- 平行光无衰减；点光 $A(d)=1/(K_c+K_ld+K_qd^2)$，$K_c=1$ 防灯芯过曝；聚光在内、外切角间用 `smoothstep` 过渡，余弦顺序不能写反。
- 多光源前向架构用结构体数组加计数循环累加，环境光只加一次；排错按“环境光 → 单平行光 → 法线可视化 → 空间一致性 → 高光 → 衰减/聚光”二分隔离。

下一章将离开逐物体光照，进入“渲染到纹理”的世界：离屏帧缓冲 FBO、HDR 浮点颜色缓冲、Reinhard/ACES 色调映射、高斯模糊乒乓 Bloom，以及让物体真正投下阴影的阴影映射与 PCF 软阴影。

## 动手练习与思考题

1. **Phong 与 Blinn-Phong 的截断对比**：取 $\mathbf{N}=(0,0,1)$、$\mathbf{L}=\mathbf{V}=(0,0.8,0.6)$、$n=8$。分别计算 $\mathbf{R}$、$\mathbf{R}\cdot\mathbf{V}$、$\mathbf{H}$、$\mathbf{N}\cdot\mathbf{H}$，并求两种模型的高光值；由此说明为什么 Blinn-Phong 在掠射位置不会出现硬截断。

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

2. **法线矩阵手算**：取 $\mathbf{M}=\text{diag}(2,1,1)$，表面法线 $\mathbf{n}=(1,1,0)/\sqrt2$，切向量 $\mathbf{t}=(1,-1,0)$。请计算 $\mathbf{M}\mathbf{t}$、用 $\mathbf{M}$ 变换法线再归一化的结果、用 $(\mathbf{M}^{-1})^\top$ 变换法线的结果，并验证哪一个是正确的法线。再说明若把 $X$ 方向拉伸 $2$ 倍，法线在 $X$ 方向的分量应当变大还是变小。

<details>
<summary>参考答案与解题思路</summary>

变换后的切线为 $\mathbf{T}=\mathbf{M}\mathbf{t}=(2,-1,0)$。用模型矩阵直接变换法线：

$$
\mathbf{M}\mathbf{n}=(1.4142,0.7071,0)\ \Longrightarrow\ \text{归一化}\ (0.8944,0.4472,0)
$$

与 $\mathbf{T}$ 点乘得 $0.8944\times2+0.4472\times(-1)=1.3416\ne0$，不垂直，错误。

逆转置矩阵为 $(\mathbf{M}^{-1})^\top=\text{diag}(0.5,1,1)$，作用于法线：

$$
(\mathbf{M}^{-1})^\top\mathbf{n}=(0.3536,0.7071,0)\ \propto\ (1,2,0)\ \Longrightarrow\ \text{归一化}\ (0.4472,0.8944,0)
$$

与 $\mathbf{T}=(2,-1,0)$ 点乘得 $0.8944-0.8944=0$，正确。可见拉伸轴上的法线分量应缩小（$0.7071\to0.4472$），这正是逆转置“缩放取倒数”的效果。

</details>

3. **聚光灯与衰减联合计算**：某点光源同时是聚光灯，设 $K_c=1$、$K_l=0.14$、$K_q=0.07$，着色点距光源 $d=6$，偏离轴线角度 $\theta=15^\circ$；聚光灯内切角 $10^\circ$、外切角 $20^\circ$。请计算距离衰减 $A(6)$、线性聚光因子 $t$、`smoothstep` 后的 $S$，以及两者相乘的最终系数。若把内外切角接反，结果会怎样？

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

4. **综合排错**：一个物体先沿 $Y$ 轴拉伸 $2$ 倍，再绕 $Z$ 轴旋转，使用平行光照明。运行后发现三个现象：某些角度整片发黑；光照方向看起来反了；旋转相机时明暗分布发生变化。请列出至少四条可能原因及验证方法。另取 $\mathbf{N}=(0,0,1)$、$\mathbf{L}=(0.6,0,0.8)$、反照率 $(0.5,0.3,0.2)$、光色 $(1,0.9,0.8)$，计算正确的 Lambert 漫反射分量。

<details>
<summary>参考答案与解题思路</summary>

可能原因与验证方法：

1. **法线矩阵错误**：非均匀拉伸后仍用 `mat3(model)` 变换法线，法线不再垂直，某些面 $\mathbf{N}\cdot\mathbf{L}\le0$ 导致整片发黑。验证：输出 `normalize(vNormal)*0.5+0.5` 应随物体旋转平滑变化；改用 `transpose(inverse(mat3(model)))` 再观察。
2. **光照方向符号反了**：`direction` 定义成“从场景指向光源”，代码却用 `L = normalize(direction)`，亮面变暗面。验证：单开平行光并输出 `max(dot(N,L),0)`；把 `direction` 取反，亮面应对调。
3. **光照空间不一致**：法线在世界空间，`uViewPos` 或光源方向却用了观察空间坐标，相机一转明暗就漂。验证：保持物体不动、旋转相机，平行光下明暗分布应不变；若变化则统一到世界空间（或统一到观察空间并变换光源）。
4. **法线未归一化 / 属性缺失 / 背光高光**：插值后的法线长度小于 $1$，或 `layout(location=1)` 的属性未启用导致法线全为零；若 `dot(N,L)` 未 clamp 或高光未屏蔽背光，也会出现异常黑面。验证：检查顶点属性指针、步长与偏移，并在片段着色器 `normalize(vNormal)`，对漫反射与高光统一加 `max(...,0)`。

另外，若 `uNumDirLights` 为 0，画面只剩环境光，也会看起来“整片发黑”，检查 uniform 值即可排除。

Lambert 漫反射计算：$\mathbf{N}\cdot\mathbf{L}=0.8$，逐通道相乘得：

$$
\mathbf{L}_d=(0.5,0.3,0.2)\odot(1,0.9,0.8)\times0.8=(0.4,\,0.216,\,0.128)
$$

如果代码输出与 $(0.4,0.216,0.128)$ 不符，优先检查反照率贴图是否被 sRGB 二次解码、光源颜色是否被重复相乘，以及法线是否归一化。

</details>
