---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 8
series_title: OpenGL
tags: [OpenGL, 图形编程, 着色器, PBR]
title: OpenGL 08 · 实例化渲染、切线空间法线贴图与 PBR 实战
summary: 以可运行项目收尾：用实例化渲染 512 个 PBR 球体，接入切线空间法线贴图、方向光阴影与 ACES 合成；附项目结构、关键代码、运行验收、排错命令与面试速查。
---

## 本章目标与前置知识

上一章让单帧画面拥有了 HDR、泛光与阴影，但场景一膨胀，瓶颈就从像素转向 CPU：10,000 个小行星若各发一次绘制调用，光提交就吃光整帧预算；模型表面再光滑也缺少砖缝、铆钉等亚三角形细节；Blinn-Phong 也难同时表现金属的锐利反射与塑料的柔和漫反射。本章一次补齐：用**实例化渲染**把 N 次绘制压成 1 次，用**切线空间法线贴图**注入表面起伏，用**金属度-粗糙度 PBR** 建立物理自洽的光照模型，并交代延迟着色与 IBL 的工程位置。最后一节不再是小练习，而是把前七章拼成一个可运行的小项目。学完本章，你应当能够：

- 解释 DrawCall 的 CPU 开销，使用 `glDrawArraysInstanced`、`glDrawElementsInstanced` 与 `glVertexAttribDivisor` 上传实例矩阵，并定量估算收益。
- 由位置与 UV 导数推导切线与副切线，构造 TBN 矩阵并处理手性、非均匀缩放与绿通道差异。
- 说明 G-Buffer 的 MRT 布局、显存与带宽成本，判断前向、延迟、Forward+ 各自适用的场景。
- 写出 GGX 法线分布、Smith 几何项与 Schlick 菲涅尔组成的 Cook-Torrance BRDF，并代入数值验证金属与电介质的能量分配。
- 说清 Split-Sum 的分解，列出辐照度贴图、预滤波环境贴图与 BRDF LUT 的生成步骤。
- 独立完成本章的 MinimalPBR 项目：实例化、法线贴图、PBR、方向光阴影与 HDR 合成串成一条链，能按验收标准和排错清单定位问题。

**前置知识**：第 2 章的 VAO/VBO/EBO、第 3 章的 GLSL 与 uniform、第 4 章的 sRGB 线性工作流、第 5 章的相机、第 6 章的多光源与法线矩阵、第 7 章的 HDR 与阴影映射。这一章是综合章，遇到记不清的 API 可以回前面对应章节查；数学部分全部折叠，第一遍只看结论和代码也能把项目跑起来。

## 程序员视角：这章用在哪

这一章对应的是“实时渲染工程师/技术美术/图形客户端”的核心工作面。实例化用于草地、粒子、建筑群、森林、GPU 驱动渲染；法线贴图用于几乎所有 PBR 资产；Cook-Torrance 与 IBL 是主流引擎（Unreal、Unity URP/HDRP、Filament、Godot、three.js 的 PBR 材质）的默认路径；G-Buffer 则是延迟渲染和大量光源场景的基础。技术栈上，无论你写 OpenGL、Vulkan、DirectX 还是 WebGL，思路一致：先把每实例数据搬到 GPU，把表面细节编码到切线空间，再在可见像素上算光照。开源项目里 Filter 的 Filament、Godot 的 Forward+/Mobile 渲染器、three.js 的 `WebGLRenderer` 都可以对照阅读。

“不做算法工程师，学这些干嘛？”因为 PBR 的每个旋钮背后都是工程判断：粗糙度从 0.1 调到 0.5，高光峰值下降 600 倍；金属度决定漫反射是否消失；`F0` 决定金属的颜色；G-Buffer 每像素多 8 字节，1080p 下就多出几十 MiB 与数 GB/s 带宽。你不需要推导 GGX 的积分，但要知道 `alpha = roughness²`、`F0 = mix(0.04, albedo, metallic)`、能量守恒是“半球积分”而不是“单方向不能超过 1”，这些结论足以让你调材质、读文档、和美术沟通、面试答到点上。真正值得跳过的是公式推导与数值手算；但如果你要做渲染引擎或技术美术，折叠块里的 GGX 与能量分配数值建议至少过一遍，否则很容易把“金属发黑”“粗糙度方向反了”误判成代码 bug。

- 做游戏客户端：重点吃透实例化、TBN、PBR 直接光、阴影接入；IBL 可以先用占位环境光，后续再补。
- 做技术美术：重点理解金属度/粗糙度/F0/法线贴图朝向，能判断“材质不对”还是“贴图色彩空间不对”。
- 做数据可视化/数字孪生：通常不需要延迟渲染，实例化 + 法线贴图 + 一个方向光就够；别过度工程化。
- 做引擎/中间件：G-Buffer、Forward+、IBL 与 GPU 驱动渲染是进阶方向，先把每实例数据布局与带宽算清楚。
- 面试：实例化省什么、TBN 怎么求、PBR 三件套、延迟渲染利弊、IBL Split-Sum 是高频问题，下面有速查。

## DrawCall 瓶颈与实例化渲染 API

一次 `glDrawElements` 看起来只是把命令交给 GPU，实际 CPU 要校验 VAO、着色器、纹理单元与深度/混合状态，把参数编码进驱动命令缓冲区，处理资源跟踪与必要的同步。单次提交成本约 1~5 µs，乘以物体数量就十分可观。

设场景有 10,000 个物体、每次绘制平均耗时 2 µs，仅提交就需 20,000 µs，也就是 20 ms。而 60 FPS 的整帧预算只有约 16.67 ms，还没算物理、动画、UI 与后处理，CPU 已经超支，GPU 却可能只发挥不到一半算力，程序处于典型的 **CPU-bound** 状态。若每次绘制还伴随切换着色器、重绑纹理或上传大量 uniform，开销会进一步上升。注意这个数值是量级估算，实际取决于驱动、CPU 与调用模式；但“提交次数随物体数线性增长”这一结论是稳定的。

**实例化渲染（Instanced Rendering）** 让同一份网格、着色器与渲染状态保持不动，一次提交 N 个实例，每个实例只提供独有的变换与材质参数。核心 API 有三条：

```cpp
// 两种最常用的实例化绘制入口：参数实例数放在最后
glDrawArraysInstanced(GL_TRIANGLES, 0, 36, instanceCount);
glDrawElementsInstanced(GL_TRIANGLES, 36, GL_UNSIGNED_INT, nullptr, instanceCount);

// 让某个顶点属性改为“每实例前进一次”，而不是每顶点前进一次
glVertexAttribDivisor(/* location */ 3, /* divisor */ 1);
```

顶点着色器内置 `gl_InstanceID`（取值 0 到 N-1），可用于查表、颜色扰动或程序化摆放；OpenGL 4.2 的 `glDrawArraysInstancedBaseInstance` 还能指定起始实例号，配合 `gl_BaseInstance` 分批绘制。更省内存的路线是不建实例缓冲，直接用 `gl_InstanceID` 在着色器里算偏移——适合规则网格与粒子；自由变换、颜色与材质差异仍需每实例数据。

每实例数据仍以**顶点属性**进入管线，区别只在 `divisor`：0 表示每顶点推进一次，1 表示每实例推进一次，同一实例内所有顶点读到相同值。`glVertexAttribDivisor` 改的是当前 VAO 的槽位状态，不是全局设置，也不属于着色器程序。4×4 实例矩阵占 64 字节，GLSL 没有矩阵属性类型，标准做法是拆成 4 个 `vec4`，占 4 个 location，每个 `divisor = 1`。

```svg
<!-- caption: 图 8-1：实例化渲染的数据布局、一次绘制驱动 N 个实例及 CPU 提交耗时对比 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr-a8" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-r8b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">实例化渲染：每顶点属性（divisor 0）+ 每实例属性（divisor 1）→ 一次绘制</text>

  <!-- Left: per-vertex -->
  <rect x="24" y="44" width="230" height="182" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="139" y="66" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">① 顶点缓冲（每顶点）</text>
  <rect x="38" y="80" width="202" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="139" y="99" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">aPos (vec3) · location 0</text>
  <rect x="38" y="112" width="202" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="139" y="131" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">aNormal (vec3) · location 1</text>
  <rect x="38" y="144" width="202" height="28" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="139" y="163" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">aUV (vec2) · location 2</text>
  <text x="38" y="196" font-size="10" fill="var(--svg-muted)">divisor = 0：每个实例都读</text>
  <text x="38" y="214" font-size="10" fill="var(--svg-muted)">所有实例共享同一份网格</text>

  <line x1="254" y1="135" x2="280" y2="135" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#arr-a8)"/>

  <!-- Middle: per-instance -->
  <rect x="284" y="44" width="250" height="182" rx="8" fill="var(--svg-surface)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="409" y="66" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-green)">② 实例缓冲（每实例）</text>
  <rect x="298" y="80" width="222" height="96" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="310" y="99" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">model[0]   mat4 (64 B)</text>
  <text x="310" y="118" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">model[1]   mat4 (64 B)</text>
  <text x="310" y="137" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">...</text>
  <text x="310" y="158" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">model[N-1] mat4 (64 B)</text>
  <text x="298" y="196" font-size="10" fill="var(--svg-muted)">location 3..6 各 vec4，divisor = 1</text>
  <text x="298" y="214" font-size="10" fill="var(--svg-muted)">stride = 64 B，随 VAO 记录</text>

  <line x1="534" y1="135" x2="560" y2="135" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#arr-a8)"/>

  <!-- Right: one draw -->
  <rect x="564" y="44" width="212" height="182" rx="8" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="670" y="66" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-teal)">③ 一次绘制 N 个实例</text>
  <rect x="578" y="80" width="184" height="48" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="670" y="99" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">glDrawElementsInstanced</text>
  <text x="670" y="117" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">GL_TRIANGLES, 36, N</text>
  <text x="578" y="152" font-size="10" fill="var(--svg-ink)">gl_InstanceID = 0 … N-1</text>
  <text x="578" y="172" font-size="10" fill="var(--svg-muted)">→ 读取 model[i] 做变换</text>
  <text x="578" y="192" font-size="10" fill="var(--svg-muted)">顶点着色器仍执行 N 次</text>
  <text x="578" y="212" font-size="10" fill="var(--svg-accent)">但只有 1 条绘制命令</text>

  <!-- Bottom: CPU cost comparison -->
  <rect x="24" y="240" width="752" height="104" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="262" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">CPU 提交耗时对比（N = 10,000 个实例，单次 DrawCall 开销按 2 µs 估算）</text>

  <text x="40" y="291" font-size="10" fill="var(--svg-ink)">逐物体提交 10,000 次</text>
  <rect x="170" y="278" width="410" height="18" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="592" y="291" font-size="10" fill="var(--svg-rose)">≈ 20.0 ms &gt; 16.67 ms 预算</text>

  <text x="40" y="323" font-size="10" fill="var(--svg-ink)">实例化提交 1 次</text>
  <rect x="170" y="310" width="8" height="18" rx="2" fill="var(--svg-green)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="190" y="323" font-size="10" fill="var(--svg-green)">≈ 0.05 ms（含 625 KiB 实例矩阵上传）</text>
</svg>
```

把数字算到底：10,000 个实例、每实例 64 字节，实例缓冲共 640,000 B，即 625 KiB；按 PCIe 有效上传吞吐 22 GB/s 估算仅需约 0.029 ms，加 1 次提交总计约 0.05 ms。同样画面内容，CPU 提交从约 20 ms 降到约 0.05 ms，差了近 **400 倍**。但必须清醒：**实例化省的是 CPU 提交，不是 GPU 顶点计算**。10,000 个 36 顶点立方体仍要执行 360,000 次顶点着色，像素着色与光栅化一分不少；收益上限就是原本被 CPU 卡住的时间。若你的场景本来就 GPU-bound，实例化不会让帧率翻倍。

> [!NOTE]
> 实例化并非万能：只有几十个物体、每物体材质/着色器都不同、或每个实例需独立剔除与 LOD 时，收益有限，逐物体绘制反而更灵活。现代引擎还会用**间接绘制**（`glDrawElementsIndirect` 配合 `GL_DRAW_INDIRECT_BUFFER`）把“画多少、从哪偏移”也交给 GPU，配合 Compute Shader 做视锥剔除与 GPU 驱动渲染；这些技术都建立在实例化的心智模型之上。

<details>
<summary>数学推导（可选看）：DrawCall 成本、实例化收益与实例上传带宽</summary>

#### 提交耗时

设物体数 $N$、单次提交成本 $c$：

$$
T_{\text{submit}} = N c
$$

取 $N=10{,}000$、$c=2\ \mu\text{s}$，得 $T_{\text{submit}}=20\text{ ms}$。60 FPS 的帧预算为：

$$
T_{\text{frame}} = \frac{1000}{60}\approx16.67\text{ ms}
$$

CPU 端提交已超过整帧预算，GPU 尚未计算任何像素，这就是 CPU-bound。实例化后提交次数为 $1$（若按批次分块则增加批次数），开销变为 $c + T_{\text{upload}}$。

#### 上传带宽

每实例 64 字节，$N=10{,}000$ 时共：

$$
N \times 64 = 640{,}000\text{ B} = 625\text{ KiB}
$$

按有效 PCIe 带宽 $22\text{ GB/s}$ 估算：

$$
T_{\text{upload}} = \frac{640{,}000}{22\times10^9}\approx2.91\times10^{-5}\text{ s}\approx0.029\text{ ms}
$$

加一次提交约 0.002 ms，总计约 0.031~0.05 ms（取决于同步与驱动）。若每帧都重传实例数据，10 万实例时上传约 6.4 MB，仍可能成为新瓶颈；应把静态实例缓冲常驻显存，或用 UBO/SSBO 索引、实例属性只存变换与材质 ID。

#### 顶点数与吞吐

实例化不改变顶点着色器执行次数：

$$
\text{VS invocations} = N \times V_{\text{mesh}}
$$

10,000 个 36 顶点网格就是 360,000 次顶点着色。若顶点着色器含骨骼、曲面细分或大量属性读取，GPU 会成为新瓶颈。实例化的正确收益估算方式是：$\min(T_{\text{CPU saved}}, T_{\text{GPU spare}})$，而不是简单地把总帧时间除以 N。

</details>

## 实例化绘制示例与性能实测

为了把注意力集中在“属性除数”与“一次提交”上，下面用一个 64×64 的四边形阵列做实验：每实例一个 4×4 模型矩阵，共 4096 个实例。把四边形换成立方体网格、把正交投影换成透视投影，就能扩展成前文所说的小行星场景。两个着色器路径共用同一份片段着色器与网格数据，唯一区别是模型矩阵来自“每实例属性”还是“逐次 uniform”。

```glsl
// instanced.vert —— 每实例模型矩阵拆成 4 个 vec4 属性
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 3) in vec4 aModel0;
layout (location = 4) in vec4 aModel1;
layout (location = 5) in vec4 aModel2;
layout (location = 6) in vec4 aModel3;
uniform mat4 uViewProj;
out vec3 vColor;

void main() {
    mat4 model = mat4(aModel0, aModel1, aModel2, aModel3);
    gl_Position = uViewProj * model * vec4(aPos, 1.0);
    // 用实例 ID 做黄金比例散列，得到均匀而不重复的色相
    float hue = fract(float(gl_InstanceID) * 0.61803398875);
    vColor = 0.55 + 0.45 * cos(6.2831853 * (hue + vec3(0.0, 0.33, 0.67)));
}
```

```glsl
// single.vert —— 逐物体路径：矩阵来自 uniform
#version 330 core
layout (location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform vec3 uColor;
out vec3 vColor;
void main() {
    gl_Position = uViewProj * uModel * vec4(aPos, 1.0);
    vColor = uColor;
}
```

```glsl
// color.frag —— 两条路径共用
#version 330 core
in vec3 vColor;
out vec4 FragColor;
void main() { FragColor = vec4(vColor, 1.0); }
```

```cpp
// instancing_demo.cpp 的核心流程
// 依赖 <glad/glad.h>、<GLFW/glfw3.h>、<glm/gtc/matrix_transform.hpp>、<chrono>、<iostream>
// 以及两个 Shader：instShader("shaders/instanced.vert", "shaders/color.frag") 与
//               singleShader("shaders/single.vert",  "shaders/color.frag")
constexpr int kGrid = 64;
constexpr int kCount = kGrid * kGrid; // 4096

// 1) 生成每实例模型矩阵：在 [-0.9, 0.9]^2 上铺网格并各自旋转
std::vector<glm::mat4> models;
models.reserve(kCount);
for (int y = 0; y < kGrid; ++y) {
    for (int x = 0; x < kGrid; ++x) {
        const float px = -0.9f + 1.8f * (x + 0.5f) / kGrid;
        const float py = -0.9f + 1.8f * (y + 0.5f) / kGrid;
        const float angle = (x * 3 + y * 5) * 0.21f;
        models.push_back(glm::translate(glm::mat4(1.0f), glm::vec3(px, py, 0.0f))
                       * glm::rotate(glm::mat4(1.0f), angle, glm::vec3(0.0f, 0.0f, 1.0f))
                       * glm::scale(glm::mat4(1.0f), glm::vec3(0.055f)));
    }
}

// 2) 公共网格：一个以原点为中心的四边形
const float verts[] = {
    -0.5f, -0.5f, 0.0f,  0.5f, -0.5f, 0.0f,
     0.5f,  0.5f, 0.0f, -0.5f,  0.5f, 0.0f
};
const unsigned idx[] = {0, 1, 2, 2, 3, 0};

GLuint vbo, ebo, instanceVbo, vaoSingle, vaoInstanced;
glGenBuffers(1, &vbo);
glGenBuffers(1, &ebo);
glGenBuffers(1, &instanceVbo);
glGenVertexArrays(1, &vaoSingle);
glGenVertexArrays(1, &vaoInstanced);

// 2a) 普通 VAO：只描述顶点属性
glBindVertexArray(vaoSingle);
glBindBuffer(GL_ARRAY_BUFFER, vbo);
glBufferData(GL_ARRAY_BUFFER, sizeof(verts), verts, GL_STATIC_DRAW);
glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
glBufferData(GL_ELEMENT_ARRAY_BUFFER, sizeof(idx), idx, GL_STATIC_DRAW);
glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 3 * sizeof(float), nullptr);
glEnableVertexAttribArray(0);

// 2b) 实例化 VAO：顶点属性 + 实例属性，EBO 要重新绑定进这个 VAO
glBindVertexArray(0);
glBindVertexArray(vaoInstanced);
glBindBuffer(GL_ARRAY_BUFFER, vbo);
glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 3 * sizeof(float), nullptr);
glEnableVertexAttribArray(0);

glBindBuffer(GL_ARRAY_BUFFER, instanceVbo);
glBufferData(GL_ARRAY_BUFFER, models.size() * sizeof(glm::mat4),
             models.data(), GL_STATIC_DRAW);
for (int col = 0; col < 4; ++col) {
    glVertexAttribPointer(3 + col, 4, GL_FLOAT, GL_FALSE, sizeof(glm::mat4),
                          reinterpret_cast<const void*>(col * sizeof(glm::vec4)));
    glEnableVertexAttribArray(3 + col);
    glVertexAttribDivisor(3 + col, 1); // 关键：每实例推进一次
}
glBindVertexArray(0);

const glm::mat4 viewProj = glm::ortho(-1.0f, 1.0f, -1.0f, 1.0f, -1.0f, 1.0f);

auto drawInstanced = [&]() {
    instShader.use();
    instShader.setMat4("uViewProj", viewProj);
    glBindVertexArray(vaoInstanced);
    glDrawElementsInstanced(GL_TRIANGLES, 6, GL_UNSIGNED_INT, nullptr, kCount);
};

auto drawNaive = [&]() {
    singleShader.use();
    singleShader.setMat4("uViewProj", viewProj);
    glBindVertexArray(vaoSingle);
    for (int i = 0; i < kCount; ++i) {
        singleShader.setMat4("uModel", models[i]);
        singleShader.setVec3("uColor", glm::vec3(0.85f, 0.55f, 0.25f));
        glDrawElements(GL_TRIANGLES, 6, GL_UNSIGNED_INT, nullptr);
    }
};

auto benchmark = [&](bool instanced, int frames) {
    glFinish(); // 清空此前排队的命令，避免计时被上一轮吞掉
    const auto t0 = std::chrono::steady_clock::now();
    for (int f = 0; f < frames; ++f) {
        if (instanced) drawInstanced(); else drawNaive();
        glFinish(); // 强制同步，测到真实的提交 + 执行耗时
    }
    const auto t1 = std::chrono::steady_clock::now();
    return std::chrono::duration<double, std::milli>(t1 - t0).count() / frames;
};

const double msInstanced = benchmark(true, 60);
const double msNaive = benchmark(false, 60);
std::cout << "[Instancing] instances=" << kCount << "\n"
          << "[Naive]      drawCalls=" << kCount << "  cpu=" << msNaive << " ms/frame\n"
          << "[Instanced]  drawCalls=1     cpu=" << msInstanced << " ms/frame\n";

// 渲染循环只画实例化路径；把 drawInstanced() 换成 drawNaive() 即可肉眼对比
while (!glfwWindowShouldClose(window)) {
    glClearColor(0.04f, 0.05f, 0.07f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT);
    drawInstanced();
    glfwSwapBuffers(window);
    glfwPollEvents();
}
```

示例输出（绝对数值随 CPU、驱动与同步策略变化，但数量级关系稳定）：

```text
[Instancing] instances=4096
[Naive]      drawCalls=4096  cpu=8.94 ms/frame
[Instanced]  drawCalls=1     cpu=0.06 ms/frame
```

8.94 ms 除以 4096 约等于 2.18 µs 每次调用，恰好落在前面估算的区间；实例化路径的 0.06 ms 主要来自 `glFinish` 同步与一次 256 KiB 的矩阵上传。`glFinish` 在真实游戏里是性能杀手，这里只用于基准测试；正常帧循环应让 CPU 与 GPU 通过多帧流水并行，让驱动队列吸收提交延迟。256 KiB 实例矩阵每帧重传虽只占约 0.012 ms，但到 10 万级实例时，更推荐“静态实例缓冲 + UBO/SSBO 索引”或把变换放进着色器，避免实例数据成为新的带宽瓶颈。**如果换成 10 万实例，实例缓冲约 6.4 MB，每帧重传就会开始显眼；先问自己“实例矩阵真的每帧都变吗”。**

## 切线空间：从 UV 导数解出 TBN

几何法线是平滑插值出来的，只能描述大尺度起伏；**法线贴图（Normal Map）**把每个像素的微表面法线编码进 RGB 纹理，让砖缝、皮革颗粒、划痕在几乎不增加几何的前提下参与光照。贴图存的不是世界空间法线，而是**切线空间（Tangent Space）**法线：以切线 T、副切线 B、几何法线 N 为基，三个分量分别对应沿 T、B、N 的分量。因此贴图可随物体旋转、随 UV 平铺复用，不必为每个摆放方向重新烘焙。

如何求 T 与 B？答案是**对 UV 求导**。对三角形每条边，位置差与 UV 差满足同一组线性关系：沿 T 走一个单位会让 u 增加 1，沿 B 走一个单位会让 v 增加 1，所以位置差可以写成 UV 差的线性组合。把两条边的方程写成矩阵并求逆，就得到切线与副切线。推导与矩阵展开放在折叠块里；主流程记住结论：`T` 沿 +U 方向、`B` 沿 +V 方向，若 UV 退化（行列式接近 0）就跳过该三角形。

代入一组倾斜三角形手算：`p0=(0,0,0)`、`p1=(1,1,0)`、`p2=(-1,1,0)`，UV 为 `(0,0)`、`(1,0)`、`(0,1)`。两条边为 `E1=(1,1,0)`、`E2=(-1,1,0)`，UV 差为 `(1,0)` 与 `(0,1)`，行列式为 1。于是 `T=(1,1,0)`、`B=(-1,1,0)`，单位化后为 `(0.7071,0.7071,0)` 与 `(-0.7071,0.7071,0)`；几何法线为 `E1×E2` 归一化后的 `(0,0,1)`。验算：T 与 B 点积为 0，T 叉乘 B 正好等于 N，构成右手正交基。若法线贴图在此处采样到单位向量 `n_t=(0.6,0,0.8)`，世界空间法线为 `0.6T + 0.8N = (0.4243,0.4243,0.8)`，长度仍为 1；与正上方光源 `L=(0,0,1)` 的点积为 0.8，而几何法线是 1.0。表面被“压暗”且高光方向偏转，这就是法线贴图注入细节的机制。

**手性（Handedness）**必须显式记录：并非所有 UV 都保证 `T×B=N`，镜像 UV 时公式结果可能与 N 反号，插值后三角形局部翻转，光照出现“接缝”。通用做法是把切线存成 `vec4`：先算 B，取 `s = sign(dot(cross(N, T), B))`，着色器中用 `B' = cross(N, T) * s` 重建副切线；这样顶点间插值的是 T 与 s，不会把方向不一致的 B 平均坏。

```cpp
// 由三角形位置与 UV 计算切线（返回 vec4：xyz 为 T，w 为手性符号）
struct Vertex { glm::vec3 pos; glm::vec3 normal; glm::vec2 uv; glm::vec4 tangent; };

static void computeTangents(std::vector<Vertex>& v, const std::vector<unsigned>& idx) {
    std::vector<glm::vec3> tan(v.size(), glm::vec3(0.0f));
    std::vector<glm::vec3> bit(v.size(), glm::vec3(0.0f));
    for (size_t i = 0; i + 2 < idx.size(); i += 3) {
        Vertex& a = v[idx[i]]; Vertex& b = v[idx[i + 1]]; Vertex& c = v[idx[i + 2]];
        glm::vec3 E1 = b.pos - a.pos, E2 = c.pos - a.pos;
        glm::vec2 d1 = b.uv - a.uv, d2 = c.uv - a.uv;
        float det = d1.x * d2.y - d2.x * d1.y;
        if (std::abs(det) < 1e-8f) continue; // UV 退化，跳过
        float r = 1.0f / det;
        glm::vec3 T = (E1 * d2.y - E2 * d1.y) * r;
        glm::vec3 B = (E2 * d1.x - E1 * d2.x) * r;
        tan[idx[i]] += T; tan[idx[i + 1]] += T; tan[idx[i + 2]] += T;
        bit[idx[i]] += B; bit[idx[i + 1]] += B; bit[idx[i + 2]] += B;
    }
    for (size_t i = 0; i < v.size(); ++i) {
        glm::vec3 N = glm::normalize(v[i].normal);
        glm::vec3 T = glm::normalize(tan[i] - N * glm::dot(N, tan[i])); // Gram-Schmidt
        float sign = (glm::dot(glm::cross(N, T), bit[i]) < 0.0f) ? -1.0f : 1.0f;
        v[i].tangent = glm::vec4(T, sign);
    }
}
```

注意这段代码的几个工程细节：切线与副切线先按三角形累加再归一化，不能在每个三角形里各自归一化后直接取平均；Gram-Schmidt 让 T 与 N 正交；手性用 `cross(N,T)·B` 的符号记录。若网格是从外部工具导入的，优先使用 DCC 导出的切线/副切线，并在导入时统一坐标系；自己重算时，UV 接缝处的顶点需要拆开，否则 T 会被两侧平均成错误方向。

<details>
<summary>数学推导（可选看）：由 UV 导数解出 TBN 的完整推导与手算</summary>

#### 建立方程

设三角形顶点 $p_0, p_1, p_2$ 与纹理坐标 $(u_i, v_i)$，定义：

$$
E_1 = p_1 - p_0,\qquad E_2 = p_2 - p_0
$$

$$
\Delta u_1 = u_1 - u_0,\quad \Delta v_1 = v_1 - v_0,\qquad
\Delta u_2 = u_2 - u_0,\quad \Delta v_2 = v_2 - v_0
$$

沿 $T$ 走一个单位会让 $u$ 增加 $1$，沿 $B$ 走一个单位会让 $v$ 增加 $1$，因此：

$$
E_1 = \Delta u_1 T + \Delta v_1 B,\qquad
E_2 = \Delta u_2 T + \Delta v_2 B
$$

写成矩阵：

$$
\begin{bmatrix} E_{1x} & E_{2x} \\ E_{1y} & E_{2y} \\ E_{1z} & E_{2z} \end{bmatrix}
=
\begin{bmatrix} T_x & B_x \\ T_y & B_y \\ T_z & B_z \end{bmatrix}
\begin{bmatrix} \Delta u_1 & \Delta u_2 \\ \Delta v_1 & \Delta v_2 \end{bmatrix}
$$

右侧 $2\times2$ 矩阵的逆为：

$$
\frac{1}{\det}
\begin{bmatrix} \Delta v_2 & -\Delta u_2 \\ -\Delta v_1 & \Delta u_1 \end{bmatrix},
\qquad \det = \Delta u_1\Delta v_2 - \Delta u_2\Delta v_1
$$

两边右乘逆矩阵，得到：

$$
\begin{bmatrix} T_x & B_x \\ T_y & B_y \\ T_z & B_z \end{bmatrix}
=
\frac{1}{\det}
\begin{bmatrix} E_{1x} & E_{2x} \\ E_{1y} & E_{2y} \\ E_{1z} & E_{2z} \end{bmatrix}
\begin{bmatrix} \Delta v_2 & -\Delta u_2 \\ -\Delta v_1 & \Delta u_1 \end{bmatrix}
$$

展开就是工程里最常见的两行公式：

$$
T = \frac{\Delta v_2 E_1 - \Delta v_1 E_2}{\det},\qquad
B = \frac{-\Delta u_2 E_1 + \Delta u_1 E_2}{\det}
$$

#### 手算

取 $p_0=(0,0,0)$、$p_1=(1,1,0)$、$p_2=(-1,1,0)$，UV 为 $(0,0)$、$(1,0)$、$(0,1)$。则 $E_1=(1,1,0)$、$E_2=(-1,1,0)$，$\Delta u_1=1$、$\Delta v_1=0$、$\Delta u_2=0$、$\Delta v_2=1$，行列式 $\det = 1$。于是：

$$
T = (1,1,0) \;\Rightarrow\; \hat T = (0.7071,\ 0.7071,\ 0),\qquad
B = (-1,1,0) \;\Rightarrow\; \hat B = (-0.7071,\ 0.7071,\ 0)
$$

几何法线 $\hat N = \operatorname{normalize}(E_1 \times E_2) = (0,0,1)$。验算：$T\cdot B=0$，$\hat T\times\hat B=(0,0,1)=\hat N$。若手工计算得到相反手性，说明 UV 的 v 方向或三角形绕序与预期相反，需要检查资产，而不是在 shader 里随手取反。

#### 为什么不能逐三角形归一化后取平均

多个三角形共享顶点时，每个三角形算出的 T 长度与方向都不同，但都在同一张 UV 图上。正确做法是先把未归一化的 T 累加，再在顶点上归一化并做 Gram-Schmidt；若先归一化再平均，短边/小 UV 三角形的权重会被放大，接缝处容易出现切线抖动。UV 接缝处通常要拆顶点，使同一位置在不同 UV 岛上有各自的切线。

</details>

## 法线贴图解码、朝向与 TBN 变换

法线贴图用“编码法线”存储方向：把 `[-1,1]` 的分量线性映射到 `[0,1]`，即编码为 `0.5*n + 0.5`；解码时反向做 `n = 2*rgb - 1`。平坦表面法线 `(0,0,1)` 编码后是 `(0.5,0.5,1.0)`，即“法线蓝”；偏红、偏绿区域分别表示法线朝 +T、+B 偏转。解码后必须归一化，因为 8 位量化与双线性过滤都会让长度偏离 1。切线空间法线 `n_t` 通过 TBN 矩阵变到世界空间：`n_w = normalize(TBN * n_t)`，其中 TBN 的三列依次是 T、B、N。

```glsl
// normal_map.frag —— 在片段阶段把切线空间法线变换到世界空间
in vec3 vNormal;   // 世界空间几何法线
in vec4 vTangent;  // xyz = 切线，w = 手性
in vec2 vUV;
uniform sampler2D uNormalMap;

vec3 worldNormalFromMap() {
    vec3 N = normalize(vNormal);
    // 插值后的 T 未必仍与 N 正交，先做 Gram-Schmidt 重新正交化
    vec3 T = normalize(vTangent.xyz - N * dot(N, vTangent.xyz));
    vec3 B = cross(N, T) * vTangent.w; // 手性符号决定副切线朝向
    mat3 TBN = mat3(T, B, N);          // 列向量依次为 T、B、N

    vec3 n = texture(uNormalMap, vUV).rgb * 2.0 - 1.0;
    n = normalize(n);
    return normalize(TBN * n);         // 切线空间 → 世界空间
}
```

几个细节决定成败。第一，TBN 按**列**排布，`mat3(T,B,N)` 的三列就是三个基向量；误写成行向量等价于转置，法线会整体错乱。第二，点与切线用模型矩阵变换，法线用**法线矩阵**（左上 3×3 的逆转置）；非均匀缩放后 T、N 可能不再垂直，所以片段里还要重新正交化。第三，手性对镜像 UV 的模型尤其重要，漏掉 `vTangent.w` 会让背面与镜像区域出现光照接缝。第四，DirectX 资产绿通道相反：

```text
OpenGL 约定：+V 向上，G 分量增大 → 法线朝 +B（纹理坐标向上）
DirectX 约定：+V 向下，G 分量增大 → 法线朝 -B（纹理坐标向下）
修正方法：若贴图按 DirectX 烘焙，在解码后执行 n.y = -n.y（或 n.y *= -1.0）
```

```svg
<!-- caption: 图 8-2：切线空间 TBN 基向量、法线贴图解码流程与 OpenGL / DirectX 绿通道朝向差异 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr-r8t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr-t8t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">切线空间 TBN：UV 导数求切线、法线贴图解码与绿通道朝向</text>

  <!-- Left panel: triangle with T/B/N -->
  <rect x="24" y="44" width="360" height="248" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="204" y="66" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">三角形 UV 导数 → T、B、N 三个基向量</text>

  <polygon points="80,222 314,240 196,104" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4" opacity="0.85"/>
  <!-- T along U -->
  <line x1="80" y1="222" x2="240" y2="232" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr-r8t)"/>
  <!-- B along V -->
  <line x1="80" y1="222" x2="148" y2="154" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#arr-t8t)"/>
  <!-- N out of screen -->
  <circle cx="197" cy="187" r="9" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <circle cx="197" cy="187" r="2.4" fill="var(--svg-amber)"/>

  <text x="176" y="208" font-size="10" font-weight="700" fill="var(--svg-rose)">T（+U 方向）</text>
  <text x="36" y="152" font-size="10" font-weight="700" fill="var(--svg-teal)">B（+V 方向）</text>
  <text x="214" y="184" font-size="10" fill="var(--svg-amber)">N（垂直屏幕向外）</text>
  <text x="62" y="242" font-size="10" fill="var(--svg-muted)">p0 (0,0)</text>
  <text x="320" y="256" font-size="10" fill="var(--svg-muted)">p1 (1,0)</text>
  <text x="176" y="96" font-size="10" fill="var(--svg-muted)">p2 (0,1)</text>

  <text x="40" y="272" font-size="10" fill="var(--svg-ink)">E1 = p1 − p0，E2 = p2 − p0；T 沿 +U，B 沿 +V</text>
  <text x="40" y="288" font-size="10" fill="var(--svg-muted)">T = (Δv2·E1 − Δv1·E2) / det，det = Δu1Δv2 − Δu2Δv1</text>

  <!-- Right panel: decode and green channel -->
  <rect x="408" y="44" width="368" height="248" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="592" y="66" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">法线贴图解码与绿通道朝向</text>

  <rect x="424" y="82" width="112" height="84" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="480" y="106" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-ink)">法线贴图纹素</text>
  <text x="480" y="126" text-anchor="middle" font-size="10" fill="var(--svg-accent)" font-family="var(--font-mono)">RGB=(0.5,0.5,1.0)</text>
  <text x="480" y="147" text-anchor="middle" font-size="10" fill="var(--svg-muted)">编码法线 (0,0,1)</text>

  <text x="550" y="102" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">n = tex.rgb × 2 − 1</text>
  <text x="550" y="122" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">= (0, 0, 1)</text>
  <text x="550" y="142" font-size="10" fill="var(--svg-muted)">再 normalize(n)</text>
  <text x="550" y="164" font-size="10" fill="var(--svg-green)" font-family="var(--font-mono)">n_world = normalize(TBN·n)</text>

  <rect x="424" y="180" width="164" height="62" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="506" y="199" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">OpenGL 约定</text>
  <text x="506" y="218" text-anchor="middle" font-size="10" fill="var(--svg-ink)">G → +V（纹理向上）</text>
  <text x="506" y="236" text-anchor="middle" font-size="10" fill="var(--svg-muted)">直接使用 n.y</text>

  <rect x="600" y="180" width="160" height="62" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="680" y="199" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-rose)">DirectX 约定</text>
  <text x="680" y="218" text-anchor="middle" font-size="10" fill="var(--svg-ink)">G → −V（纹理向下）</text>
  <text x="680" y="236" text-anchor="middle" font-size="10" fill="var(--svg-muted)">需取 n.y = −n.y</text>

  <text x="424" y="264" font-size="10" fill="var(--svg-muted)">法线贴图是线性数据：必须 GL_RGB8 / GL_RGBA8</text>
  <text x="424" y="282" font-size="10" fill="var(--svg-muted)">禁止 GL_SRGB8 解码，否则法线方向系统性偏斜</text>

  <!-- Bottom strip -->
  <rect x="24" y="306" width="752" height="38" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="330" text-anchor="middle" font-size="10" fill="var(--svg-ink)">TBN 按列排布；切线由 UV 导数求得，手性由 tangent.w 记录；n_world = normalize(TBN · n)</text>
</svg>
```

> [!IMPORTANT]
> 法线贴图属于**线性数据**：它编码的是方向向量，不是人眼感知的颜色。上传时必须使用 `GL_RGB8` / `GL_RGBA8`（或 `GL_RG16` 等线性格式），**绝不能设为 `GL_SRGB8`**；否则硬件会在采样时做 sRGB 解码，法线分量被系统性扭曲，高光与阴影方向随之整体偏斜。同理，切线、副切线若由 CPU 计算后作为属性上传，也不应经过任何 Gamma 处理。

> [!CAUTION]
> 绿通道搞反的典型症状是：光照方向“看着不对”却说不清哪里不对，凹凸感上下颠倒，移动光源时高光反向跳。排查时先用纯色法线贴图 `(0.5,0.5,1.0)` 验证几何光照，再换带方向的测试贴图确认朝向。同样症状也可能来自把法线贴图误设成 sRGB 纹理——两项要一起检查。

<details>
<summary>数学推导（可选看）：TBN 变换、非均匀缩放与绿通道的数学说明</summary>

#### 从切线空间到世界空间

设切线空间法线为 $\mathbf{n}_t=(x,y,z)$，则世界空间法线为：

$$
\mathbf{n}_w = \operatorname{normalize}\big(\mathbf{T}x + \mathbf{B}y + \mathbf{N}z\big)
= \operatorname{normalize}(\mathbf{M}_{TBN}\,\mathbf{n}_t)
$$

其中列向量矩阵 $\mathbf{M}_{TBN}=[\mathbf{T}\ \mathbf{B}\ \mathbf{N}]$ 的三列依次为切线、副切线与法线。若误写成行向量，相当于用 $\mathbf{M}_{TBN}^\top$，三个分量会被错误组合，表现为法线方向“整体乱掉”，尤其在非对称表面上明显。

#### 非均匀缩放下的切线与法线

点与切线是“方向向量”，随模型矩阵 $\mathbf{M}$ 变换；法线是余切向量，用 $\mathbf{M}^{-\top}$ 变换（第 6 章）。非均匀缩放后，变换后的 T 与 N 未必垂直，因此片段着色器里必须重新正交化：

$$
\mathbf{T}' = \operatorname{normalize}\big(\mathbf{T} - \mathbf{N}(\mathbf{N}\cdot\mathbf{T})\big),\qquad
\mathbf{B}' = \mathbf{N}\times\mathbf{T}'
$$

这里用 $\mathbf{N}\times\mathbf{T}'$ 并乘手性符号 $s$，而不是直接使用插值后的 B，可以避免“把方向相反的 B 平均坏”。若模型矩阵包含剪切，切线与法线都应使用各自的正确变换，再在片段中正交化。

#### 手性判断

手性符号 $s=\operatorname{sign}\big((\mathbf{N}\times\mathbf{T})\cdot\mathbf{B}\big)$。当 UV 镜像时，$s=-1$，表示实际的副切线应与 $\mathbf{N}\times\mathbf{T}$ 相反。把 $s$ 存进 `tangent.w` 并随顶点插值，比存 B 更稳定：B 的方向在接缝两侧可能完全相反，直接插值会经过零向量；而 $s$ 是标量，插值后重建更可靠。

#### 绿通道的坐标约定

OpenGL 的纹理原点在左下，+V 向上；DirectX 的纹理原点在左上，+V 向下。若一张法线贴图按 DirectX 约定烘焙（G 增大表示法线朝纹理的“下”），在 OpenGL 中直接使用会让 y 分量反向。修正方式是在解码后执行 `n.y = -n.y`；更彻底的做法是在资产导入阶段统一转换并记录元数据，避免在 shader 里散落各种 if。

</details>

## 延迟渲染 G-Buffer：多渲染目标与复杂度

前向渲染（Forward Rendering）的循环是“每个物体、每个光源、每个片段算一遍光照”，片元着色器里通常写死一个光源数组。问题有三：**过度绘制**让被遮挡像素的前后表面重复着色；**光源成本**让每个片段为全部光源跑一遍 BRDF；不同材质与光源数量还会导致**着色器变体爆炸**。

**延迟着色（Deferred Shading）**把几何与光照解耦成两个 Pass：

1. **几何 Pass**：所有物体照常光栅化，但片段着色器不算光照，只把位置、法线、反照率、粗糙度、金属度、AO 等属性写进多张纹理，统称 **G-Buffer**；只做深度测试，每个像素留下最前面的表面。
2. **光照 Pass**：画全屏四边形读 G-Buffer，逐像素对场景光源计算 BRDF。每个像素已唯一对应可见表面，光照只算可见片段，与物体数量、遮挡层数无关。

代价是显存与带宽。典型布局如下：

| 附件 | 格式 | 存储内容 | 每像素字节 |
| --- | --- | --- | --- |
| `gPosition` | `GL_RGBA16F` | 世界坐标 xyz，线性深度 w | 8 B |
| `gNormal` | `GL_RGBA16F` | 世界法线 xyz，粗糙度 w | 8 B |
| `gAlbedo` | `GL_RGBA8` | 反照率 rgb，金属度 a | 4 B |
| `gEmissive` | `GL_RGBA8` | 自发光 rgb，AO a | 4 B |
| 深度 | `GL_DEPTH_COMPONENT24` | 深度测试与后续重建 | 4 B |

合计每像素 28 B。1920×1080 下 G-Buffer 占用约 55.37 MiB；几何 Pass 写、光照 Pass 读，按 60 FPS 估算，仅 G-Buffer 的显存流量就约 6.97 GB/s；4K 下占用与带宽再乘 4，约 221.5 MiB 与 27.9 GB/s。这就是移动端更偏向 Tile-Based Deferred（TBDR）或 Forward+ 的原因。

延迟渲染的取舍可以归纳如下：

| 维度 | 前向渲染 | 延迟渲染 |
| --- | --- | --- |
| 光照量 | 物体 × 光源 × 片段，受过度绘制影响 | 可见像素 × 光源，与遮挡无关 |
| 多光源 | 光源多则开销线性上涨 | 成本温和，适合几十上百盏灯 |
| 显存带宽 | 无 G-Buffer 额外开销 | 多张高精度附件，压力显著 |
| 透明物体 | 排序后自然支持 | 需单独前向 Pass |
| MSAA | 硬件 MSAA 可用 | 需 TAA/FXAA 等后处理抗锯齿 |
| 材质多样性 | 每种材质可写独立着色器 | 受统一光照模型约束，特殊材质需额外 Pass |

工程落地时：几何 Pass 必须开启深度测试与深度写；用 `glDrawBuffers(4, attachments)` 声明 4 个颜色输出，着色器用 `layout (location = 0) out vec4 gPosition;` 等对应；各附件必须可渲染且尺寸一致；光照 Pass 关闭深度测试，用全屏三角形读 G-Buffer；透明物体留到最后前向渲染。**Forward+（Clustered Forward）** 则先按屏幕瓦片收集光源，片段只遍历本瓦片光源，兼顾透明度、MSAA 与多光源。

<details>
<summary>数学推导（可选看）：G-Buffer 显存、带宽与延迟着色的复杂度</summary>

#### 每像素字节数与显存

按上表布局：

$$
8+8+4+4+4 = 28\text{ B/pixel}
$$

1920×1080 共 $2{,}073{,}600$ 像素，占用：

$$
2{,}073{,}600 \times 28 = 58{,}060{,}800\text{ B} \approx 55.37\text{ MiB}
$$

4K（3840×2160）像素数为 1080p 的 4 倍，占用约 $221.5\text{ MiB}$。

#### 带宽

几何 Pass 写一遍、光照 Pass 读一遍，每帧流量约 $2 \times 58{,}060{,}800 = 116{,}121{,}600\text{ B}$；60 FPS 下：

$$
116{,}121{,}600 \times 60 \approx 6.97\times10^9\text{ B/s} \approx 6.97\text{ GB/s}
$$

4K 下约 $27.9\text{ GB/s}$，还没算阴影、法线贴图采样、纹理过滤与后处理。对移动/集成 GPU 这已相当可观；这也是高分辨率下延迟渲染必须精简 G-Buffer 格式（如用 `GL_R11F_G11F_B10F` 代替 `RGBA16F`、用 Octahedral 编码法线压到 2 通道）或改用 Forward+/Tile-Based 的根本原因。

#### 复杂度对比

设片段数 $P$、光源数 $L$、物体数 $N$、每物体平均覆盖片段 $p_o$。前向渲染在无深度预通道时近似：

$$
T_{\text{forward}} \propto \sum_{o=1}^{N} p_o L
$$

延迟渲染的几何 Pass 只写属性，光照 Pass 只对可见像素算一次：

$$
T_{\text{deferred}} \propto P L + \text{G-Buffer write/read cost}
$$

当 $L$ 较大、场景遮挡严重时，延迟的 $PL$ 远小于前向的 $\sum p_o L$；但当 $L$ 很小或分辨率很高、带宽受限时，G-Buffer 的固定成本可能反而更贵。工程上要按“光源数 × 分辨率 × 材质复杂度”做实测，而不是默认延迟更快。

</details>

## 金属度-粗糙度 PBR 与 Cook-Torrance

前面几章的 Blinn-Phong 是经验模型：高光强度与指数全靠调试，金属与塑料的区别只能“看着调”。**基于物理的渲染（PBR）** 从辐射度量学出发，要求材质参数与 BRDF 满足能量守恒，使同一套材质在不同光照下都可信。

在一点处的**渲染方程**表示“所有入射方向的光乘以 BRDF 与余弦项后积分”。直接光下积分退化为对光源求和；环境光则要考虑整个半球。金属度-粗糙度工作流用两个参数描述材质：**金属度**表示导体占比，**粗糙度**表示微表面法线分布的宽度。电介质菲涅尔反射率固定在约 0.04；金属没有漫反射，反射率由反照率（基色）给出。基础反射率为：

$$
F_0 = \operatorname{mix}\!\big((0.04,0.04,0.04),\; \rho,\; m\big)
$$

其中 `ρ` 是线性空间反照率，`m` 是金属度。**Cook-Torrance** 把 BRDF 拆成漫反射与镜面反射两部分：

$$
f_r = k_d \frac{\rho}{\pi} + \frac{D(h)\,F(v,h)\,G(l,v,h)}{4\,(n\cdot l)\,(n\cdot v)}
$$

其中 `k_d = (1-F)(1-m)` 是漫反射占比，`h` 是半程向量。微观镜面项由法线分布 D（GGX/Trowbridge-Reitz）、几何遮蔽 G（Schlick-GGX）与菲涅尔 F（Schlick 近似）组成；三个函数的具体形式与数值算例放在折叠块里。主流程先记住三个工程结论：**粗糙度平方后进入 GGX**；**F0 在 0.04 与反照率之间按金属度插值**；**金属的漫反射为 0，颜色来自带色调的高光**。

先看粗糙度对镜面峰值的影响：当 `N·H=1` 时，`D = 1/(π α²)`，其中 `α = roughness²`。粗糙度从 0.1 增到 0.5，峰值下降超过 600 倍，能量被摊到更宽范围，这正是“越粗糙的高光越宽越暗”的数学解释。注意 `D` 使用 `α = r²`，而 `k` 使用 `r` 本身；两处都平方或都不平方都会让高光形状与能量出错。

```glsl
// pbr.frag —— 金属度-粗糙度 Cook-Torrance 直接光核心（方向光，单物体演示版）
#version 330 core
in vec3 vWorldPos;
in vec3 vNormal;
in vec4 vTangent;
in vec2 vUV;
out vec4 FragColor;

uniform vec3  uViewPos;     // 相机世界坐标
uniform vec3  uLightDir;    // 光线传播方向（从光源指向场景）
uniform vec3  uLightColor;  // 线性光色 * 强度
uniform vec3  uAlbedo;      // 线性反照率（sRGB 贴图已在采样时解码）
uniform float uMetallic;
uniform float uRoughness;
uniform float uAO;
uniform sampler2D uNormalMap;

const float PI = 3.14159265359;

float DistributionGGX(vec3 N, vec3 H, float roughness) {
    float a  = roughness * roughness;
    float a2 = a * a;
    float NdotH = max(dot(N, H), 0.0);
    float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
    return a2 / (PI * denom * denom);
}

float GeometrySchlickGGX(float NdotX, float roughness) {
    float r = roughness + 1.0;
    float k = (r * r) / 8.0;
    return NdotX / (NdotX * (1.0 - k) + k);
}

float GeometrySmith(vec3 N, vec3 V, vec3 L, float roughness) {
    return GeometrySchlickGGX(max(dot(N, V), 0.0), roughness)
         * GeometrySchlickGGX(max(dot(N, L), 0.0), roughness);
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
    return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

void main() {
    // 1) 法线贴图：切线空间 -> 世界空间
    vec3 Ng = normalize(vNormal);
    vec3 T  = normalize(vTangent.xyz - Ng * dot(Ng, vTangent.xyz));
    vec3 B  = cross(Ng, T) * vTangent.w;
    vec3 n  = normalize(texture(uNormalMap, vUV).rgb * 2.0 - 1.0);
    vec3 N  = normalize(mat3(T, B, Ng) * n);

    vec3 V = normalize(uViewPos - vWorldPos);
    vec3 L = normalize(-uLightDir);
    vec3 H = normalize(V + L);

    float NdotL = max(dot(N, L), 0.0);
    float NdotV = max(dot(N, V), 0.0);
    if (NdotL <= 0.0) { FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

    // 2) 金属度工作流：F0 在 0.04 与反照率之间插值
    vec3 F0 = mix(vec3(0.04), uAlbedo, uMetallic);

    float D = DistributionGGX(N, H, uRoughness);
    float G = GeometrySmith(N, V, L, uRoughness);
    vec3  F = fresnelSchlick(max(dot(H, V), 0.0), F0);

    vec3 specular = (D * G * F) / (4.0 * NdotV * NdotL + 0.0001);
    vec3 kD = (vec3(1.0) - F) * (1.0 - uMetallic);
    vec3 diffuse = kD * uAlbedo / PI;

    // 3) 直接光贡献（点光源只需再乘 1/(d*d) 等衰减项）
    vec3 Lo = (diffuse + specular) * uLightColor * NdotL;

    // 4) 环境项暂用常数占位，后文由 Split-Sum IBL 替换
    vec3 ambient = vec3(0.03) * uAlbedo * uAO;
    vec3 color = ambient + Lo;

    // 5) 直接写屏时的色调映射 + sRGB 编码；若渲染到 HDR FBO，请删掉这两行直接输出 color
    color = color / (color + vec3(1.0));       // Reinhard，可换 ACES
    color = pow(color, vec3(1.0 / 2.2));
    FragColor = vec4(color, 1.0);
}
```

> [!TIP]
> 调试 PBR 时，先把法线贴图换成中性、`uMetallic` 设为 0、`uRoughness` 设为 0.5、只留一盏方向光，验证“白球”明暗；再依次打开法线、金属度、多光源与 IBL。优先检查：反照率是否解码成线性、粗糙度是否被误做 sRGB 解码、环境光是否漏乘 `k_d`、色调映射是否做了两次。PBR 的“塑料感”大多来自这些管线错误，而非 BRDF 公式本身。

<details>
<summary>数学推导（可选看）：渲染方程、Cook-Torrance 的 D/G/F 与能量分配数值</summary>

#### 渲染方程与直接光

在一点处的渲染方程为：

$$
L_o(p,\omega_o) = \int_{\Omega} f_r(p,\omega_i,\omega_o)\, L_i(p,\omega_i)\, (n\cdot \omega_i)\, \mathrm{d}\omega_i
$$

其中 $L_i$ 是入射辐射度，$L_o$ 是出射辐射度，$f_r$ 是 BRDF，$(n\cdot\omega_i)$ 是余弦项。直接光下积分退化为对光源求和：

$$
L_o = \sum_j f_r(l_j, v)\, L_i\, (n\cdot l_j)
$$

#### 金属度工作流与 F0

$$
F_0 = \operatorname{mix}\!\big((0.04,0.04,0.04),\; \rho,\; m\big)
$$

$m=0$ 时 $F_0=0.04$（电介质），$m=1$ 时 $F_0=\rho$（金属）。漫反射占比 $k_d=(1-F)(1-m)$，保证金属没有漫反射，且电介质的镜面反射会从漫反射中扣除能量。

#### 三个微表面函数

**法线分布函数（GGX / Trowbridge-Reitz）**描述微表面法线落在 $h$ 附近的概率：

$$
D(h) = \frac{\alpha^2}{\pi\left[(n\cdot h)^2(\alpha^2 - 1) + 1\right]^2},\qquad \alpha = r^2
$$

**几何遮蔽函数**用 Schlick-GGX 近似，描述微表面彼此遮挡造成的能量损失：

$$
G_1(x) = \frac{n\cdot x}{(n\cdot x)(1-k)+k},\qquad
k = \frac{(r+1)^2}{8},\qquad G = G_1(l)\,G_1(v)
$$

**菲涅尔项**用 Schlick 近似描述掠射角反射增强：

$$
F(v,h) = F_0 + (1-F_0)\,(1 - v\cdot h)^5
$$

Cook-Torrance 镜面项：

$$
f_{\text{spec}} = \frac{D(h)\,F(v,h)\,G(l,v,h)}{4\,(n\cdot l)\,(n\cdot v)}
$$

#### 粗糙度与峰值

当 $n\cdot h=1$ 时，$D = 1/(\pi\alpha^2) = 1/(\pi r^4)$：

| 粗糙度 $r$ | $\alpha=r^2$ | $D(n\cdot h=1)$ | 视觉表现 |
| --- | --- | --- | --- |
| 0.1 | 0.01 | 3183.1 | 极锐利镜面 |
| 0.5 | 0.25 | 5.0929 | 柔和缎面 |
| 0.8 | 0.64 | 0.7772 | 粗糙塑料/石材 |
| 1.0 | 1.0 | 0.3183 | 完全漫散的高光 |

粗糙度从 $0.1$ 增到 $0.5$，峰值下降超过 $600$ 倍，能量被摊到更宽范围（半球积分仍守恒）。注意 $D$ 使用 $\alpha=r^2$，而 $k$ 使用 $r$ 本身。

#### 代入数值：电介质与金属的能量分配

取视线、光源、法线同向：$N=V=L=(0,0,1)$，故 $H=(0,0,1)$，四个点积均为 $1$。反照率 $\rho=(0.8,0.5,0.2)$，粗糙度 $r=0.5$，光源辐射度 $L_i=1$。

**电介质 $m=0$**：$F_0=(0.04,0.04,0.04)$，$F=(0.04,0.04,0.04)$，$D=5.0929$，$G=1$。镜面项：

$$
f_{\text{spec}} = \frac{D\,G\,F}{4} = \frac{5.0929 \times 0.04}{4} \approx 0.0509
$$

$k_d = (1-F)(1-m) = 0.96$，漫反射项：

$$
f_{\text{diff}} = 0.96 \times \frac{(0.8,0.5,0.2)}{\pi} \approx (0.2445,\ 0.1528,\ 0.0611)
$$

相加得出射辐射度（$N\cdot L=1$）：

$$
L_o = f_{\text{diff}} + f_{\text{spec}} \approx (0.2954,\ 0.2037,\ 0.1121)
$$

**金属 $m=1$**：$F_0=\rho=(0.8,0.5,0.2)$，$k_d=0$，漫反射完全消失，镜面项变为 $F_0 \times 5.0929/4 = 1.2732\,F_0$：

$$
L_o = (1.0186,\ 0.6366,\ 0.2546)
$$

红、绿通道已超过 $1.0$，在 HDR 管线里这是合法值，最终交给第 7 章的 ACES/Reinhard 压回 $[0,1]$。电介质以漫反射为主、带少量白色高光；金属没有漫反射，高光被反照率染色且能量集中——这正是铜、金、铝“有颜色又反光”的原因。$N\cdot L=1$ 时 $L_o$ 大于 $0.2$ 并不违反能量守恒：守恒性是对半球积分而言，单方向的辐射度可以因 $D$ 的尖峰超过入射值。

</details>

## Split-Sum IBL 与后续学习地图

直接光只处理点光/方向光，真实环境是来自四面八方的复杂光照。**基于图像的照明（Image-Based Lighting，IBL）** 用 HDR 环境图提供全向入射光，Epic 的 **Split-Sum** 近似把积分拆成两项：一项只依赖环境与法线（预滤波环境贴图），一项只依赖材质与粗糙度（BRDF 积分查询表）。这样“材质 × 环境”的耦合积分被拆成两个可离线预计算的查表项，需要三件资产：

1. **辐照度贴图**：对环境图做余弦加权半球卷积，得到低频漫反射环境光，按法线方向采样；用 CubeMap 存储。
2. **预滤波环境贴图**：对镜面反射做重要性采样，按粗糙度分成若干 Mip 级别（如 5 级）；着色时用 `textureLod` 按粗糙度选层，再叠菲涅尔项。
3. **BRDF 积分 LUT**：预计算 512×512 二维纹理（常用 `GL_RG16F`），横轴 `n·v`、纵轴粗糙度，两通道存菲涅尔缩放与偏移系数，使 `F0` 可在运行时任意代入。

反射方向 `R = reflect(-V, N)` 作为 CubeMap 方向；粗糙度越高、Mip 层级越高，环境越模糊。环境光合成如下：

```glsl
vec3 fresnelSchlickRoughness(float cosTheta, vec3 F0, float roughness) {
    return F0 + (max(vec3(1.0 - roughness), F0) - F0)
               * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 F  = fresnelSchlickRoughness(max(dot(N, V), 0.0), F0, uRoughness);
vec3 kD = (vec3(1.0) - F) * (1.0 - uMetallic);

vec3 irradiance = texture(uIrradianceMap, N).rgb;
vec3 R = reflect(-V, N);
vec3 prefiltered = textureLod(uPrefilterMap, R, uRoughness * uMaxMip).rgb;
vec2 brdf = texture(uBRDFLut, vec2(max(dot(N, V), 0.0), uRoughness)).rg;

vec3 diffuseIBL  = irradiance * uAlbedo;
vec3 specularIBL = prefiltered * (F * brdf.x + brdf.y);
vec3 ambient = (kD * diffuseIBL + specularIBL) * uAO;
```

把 `ambient` 加上直接光 `Lo`，再走色调映射与 Gamma，就得到带环境反射的完整 PBR 画面。生成侧：用 `stbi_loadf` 读入等距柱状投影 HDR，创建 `GL_RGB16F` 的 CubeMap 并渲染六面；写立方体着色器做辐照度卷积；按 Mip 层级预滤波，粗糙度取 `mip / (mipCount - 1)`；全屏 Quad 用 Hammersley 低差异序列采样 GGX 积分出 BRDF LUT。建议先让第 7 章 FBO 与本章直接光稳定，再升级 IBL。注意 HDR 环境图是线性数据，不要按 sRGB 上传；CubeMap 的采样与生成代码较长，建议单独封装成 `Environment` 类，避免污染主渲染循环。

**后续学习地图**可以按“先正确、再高效、后高级”的顺序推进：

- **夯实直接光**：多光源、点光衰减、能量守恒与材质校准；用 RenderDoc 抓帧检查每个 Pass 的输入输出。
- **补齐 IBL 与阴影**：辐照度、预滤波、BRDF LUT 三件套；再接入 PCF、级联阴影 CSM 与 SSAO。
- **管线升级**：HDR + Bloom（第 7 章）→ 延迟着色/Forward+ → TAA/后处理抗锯齿，理解多 Pass 顺序与带宽代价。
- **进阶方向**：Compute Shader 驱动的 GPU 剔除与间接绘制、GPU 粒子、体积光、屏幕空间反射，最终过渡到光线追踪与混合渲染。

> [!NOTE]
> 本章示例把材质参数与光照写成 uniform；生产工程通常把材质打包成纹理或 SSBO，用 `gl_InstanceID` 或实例属性索引，并按第 4 章的方式把法线、反照率、粗糙度/金属度贴图绑到不同纹理单元。无论结构怎么变，“线性空间计算、能量守恒、尽量延迟到可见像素再着色”这三条原则不变。

<details>
<summary>数学推导（可选看）：Split-Sum 近似、环境 BRDF 与三件套的数值含义</summary>

#### Split-Sum 的分解

环境光积分：

$$
\int_{\Omega} f_r(\omega_i,\omega_o)\,L_i(\omega_i)\,(n\cdot\omega_i)\,\mathrm{d}\omega_i
\approx
\underbrace{\left[\frac{1}{N}\sum_{k=1}^{N} L_i(\omega_k)\right]}_{\text{prefiltered env map}}
\cdot
\underbrace{\left[\int_{\Omega} f_r(\omega_i,\omega_o)\,(n\cdot\omega_i)\,\mathrm{d}\omega_i\right]}_{\text{BRDF integral}}
$$

严格来说，Split-Sum 假设 $L_i$ 在镜面波瓣内变化缓慢、且 $n\cdot\omega_i$ 可提到积分外，从而把“环境”和“材质”分离。它不是精确等式，而是工业界广泛接受的近似：高光越粗糙，波瓣越宽，近似误差通常越可接受；极锐利镜面与高频环境（如点光源反射）可能有可见偏差。

#### 预滤波的粗糙度映射

CubeMap 的 Mip 层级 $l \in [0, L_{\max}]$ 与粗糙度对应：

$$
l = r \cdot L_{\max}
$$

即粗糙度 0 用最清晰的 Mip 0，粗糙度 1 用最模糊的顶层。预滤波时对每个 Mip 层级，以 GGX 重要性采样围绕反射方向生成大量样本，求环境辐射度的加权平均。样本数不足会让粗糙反射出现噪点；常见做法是每层 1024 样本并配合旋转采样（Karis 方法）降低方差。

#### BRDF LUT 的两个通道

BRDF LUT 对“菲涅尔项 = $F_0 + (1-F_0)(1-v\cdot h)^5$”做分拆，把积分写成：

$$
\int_{\Omega} f_r\,(n\cdot\omega_i)\,\mathrm{d}\omega_i \approx F_0 \cdot A + B
$$

其中 $A$、$B$ 分别是 LUT 的 R、G 通道，只依赖 $n\cdot v$ 与粗糙度。因此运行时用 `brdf.x` 缩放 $F$、加上 `brdf.y` 偏移，即可对任意 $F_0$ 复用同一张 LUT。LUT 常用 `GL_RG16F` 线性格式，不能 sRGB 解码；输入坐标 $n\cdot v$ 需 clamp 到 $[0,1]$。

#### 辐照度卷积

漫反射环境项为：

$$
E(n) = \int_{\Omega} L_i(\omega_i)\,(n\cdot\omega_i)\,\mathrm{d}\omega_i
$$

再乘反照率并除以 $\pi$（Lambert BRDF）即得漫反射贡献。辐照度贴图是低频函数，可用较小 CubeMap（如 32×32）存储；采样时按法线方向取值即可，不必访问原始高分辨率环境图。

</details>

## 面试高频与速查

**Q：实例化到底省了什么？**
A：省的是 CPU 端提交与状态切换，把 N 次 draw call 压成 1 次；顶点着色次数、光栅化与像素计算不变。所以只有 CPU-bound 时收益才明显。面试时补一句“还省了重复绑定 VAO/纹理/着色器的成本，但如果每实例材质不同，收益会被打破”。

**Q：`glVertexAttribDivisor` 与 `gl_InstanceID` 怎么选？**
A：每个实例有独立变换/颜色/材质索引时用 divisor=1 的属性；规则网格、粒子可用 `gl_InstanceID` 在着色器里算偏移，省掉实例缓冲。大型场景把静态实例缓冲常驻显存，避免每帧上传成为新瓶颈。

**Q：切线空间为什么必要？法线贴图为什么不能直接存世界空间？**
A：切线空间让贴图可随物体旋转、平铺、复用，不必为每个摆放/镜像方向重新烘焙；法线贴图的三分量对应 T、B、N。切线由 UV 导数求出，手性用 `tangent.w` 记录；非均匀缩放后要在片段中重新正交化。

**Q：法线贴图发灰/方向错，先查什么？**
A：先查纹理内部格式是否被当成 sRGB（必须是 `GL_RGB8/GL_RGBA8`），再查 DirectX 绿通道是否要翻转，再查 TBN 是否按列排布、手性是否参与 `B = cross(N,T)*w`，最后用纯色 `(0.5,0.5,1.0)` 法线贴图验证几何光照。四步能覆盖绝大多数“法线不对”。

**Q：延迟渲染比前向渲染快吗？**
A：不一定。光源多、遮挡重、屏幕空间光照可复用时延迟占优；光源少、分辨率高、带宽受限、透明/特殊材质多时前向或 Forward+ 更合适。延迟还有 G-Buffer 显存、MSAA 与透明物体的问题。面试时给出“成本模型 + 适用场景”，不要只答“延迟更快”。

**Q：Cook-Torrance 的 D、G、F 各管什么？**
A：D 是法线分布，决定高光宽度与峰值；G 是几何遮蔽，避免微表面相互遮挡造成能量不守恒；F 是菲涅尔，决定掠射角反射增强。金属度只改变 F0 与 kd 的分配，粗糙度进入 D（alpha=r²）与 G（k 用 r）。两者不要混用同一套平方。

**Q：为什么金属没有漫反射？**
A：金属的自由电子吸收进入的可见光并重新辐射为镜面反射，没有体内的漫散射；因此金属的反照率表现为 F0（带颜色的高光），kd 乘 `(1-metallic)` 后为 0。把金属画成“带高光的塑料”通常就是漏了 kd 的金属度因子或 F0 用错。

**Q：IBL 的 Split-Sum 三件套是什么？**
A：辐照度贴图（漫反射环境）、预滤波环境贴图（按粗糙度分 Mip 的镜面环境）、BRDF LUT（把 F0 相关积分拆成 A/B 两通道）。它把“环境 × 材质”的积分拆成可预计算的查表，运行时按法线/反射方向/粗糙度/ N·V 采样。

**Q：PBR 场景里金属球黑成一片，怎么排查？**
A：没有 IBL 时金属只剩直接高光，暗部本来就会很暗；先确认环境项是否对金属提供了镜面环境（只乘 albedo 的常量环境对金属不够）；再查 F0 是否被误设为 0.04（金属应取 albedo）、金属度是否传成 0、曝光/色调映射是否让暗部压死。不要先把金属度调低来“救画面”。

**Q：实例化 + 阴影 + 法线贴图一起上，黑屏/闪烁先查什么？**
A：先确认实例属性 location 与 shader 一致、divisor=1 已设置、阴影 Pass 与主 Pass 共用同一 `lightSpace`；再确认阴影贴图的采样器与纹理单元、法线贴图的色彩空间；最后才调偏置与 PCF。抓帧看 draw call 的实例数与绑定属性最快。

**一句话记住**：

- 实例化省 CPU 提交，不省顶点/像素；`divisor=1` 是每实例属性，模型矩阵拆 4 个 `vec4`。
- 法线贴图：切线由 UV 导数求、TBN 按列排、`tangent.w` 记手性、线性数据别 sRGB。
- G-Buffer：28 B/像素，1080p 约 55 MiB、60 FPS 约 7 GB/s；延迟适合多光源，Forward+ 折中。
- PBR：F0 在 0.04 与 albedo 间按金属度插值，粗糙度平方进 GGX，金属无漫反射。
- IBL：辐照度 + 预滤波 + BRDF LUT；先直接光正确，再上 IBL。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 所有实例叠在同一个位置 | 忘记 `glVertexAttribDivisor(loc, 1)`，实例矩阵被当成每顶点属性；或缓冲 stride 填错 | 在绑定实例 VAO 时设置 divisor；检查 `stride = sizeof(Instance)` 与列偏移；确认 4 个 location 均已启用 |
| 复制 VAO 代码后普通绘制也错乱 | `glVertexAttribDivisor` 与 EBO 都保存在 VAO 中；把实例 VAO 当成普通 VAO 使用 | 普通路径与实例路径各建一个 VAO；切换前先 `glBindVertexArray`，再设置 divisor |
| 法线贴图光照方向整体错乱 | 法线贴图被上传为 `GL_SRGB8`；或 DirectX 绿通道未翻转；或 TBN 按行而不是按列排布 | 改用 `GL_RGB8`/`GL_RGBA8`；DirectX 贴图执行 `n.y = -n.y`；确认 `mat3(T,B,N)` 且单位化 |
| 法线贴图在镜像 UV 或非均匀缩放的模型上出现接缝 | 手性 `tangent.w` 丢失或未参与副切线重建；法线未用逆转置矩阵变换 | 用 `B = cross(N,T) * tangent.w`；法线用逆转置矩阵、切线用模型矩阵变换；插值后重新正交化 |
| 延迟着色后整个画面变黑或只有第一张附件有内容 | 几何 Pass 未调用 `glDrawBuffers` 声明多个颜色输出；或片段着色器缺少对应的 `layout(location=i) out` | 绑定 G-Buffer FBO 后调用 `glDrawBuffers(4, attachments)`；检查各附件尺寸与格式一致；确保深度测试开启 |
| 透明物体在延迟渲染中错误遮挡，或边缘出现黑边 | 透明物体也被写进 G-Buffer，而延迟路径没有排序与混合 | 透明物体留到光照 Pass 之后单独前向渲染；G-Buffer 只写不透明表面；必要时用模板或材质 ID 分流 |
| 金属看起来像塑料，或环境光发灰 | 金属度仍走漫反射；`kD` 未乘 `(1 - metallic)`；粗糙度被 sRGB 解码；或缺少 IBL | 检查 `F0 = mix(0.04, albedo, metallic)` 与 `kD = (1-F)(1-metallic)`；粗糙度/金属度用线性纹理；先用常数环境光验证，再接 IBL |
| 实例化后阴影 Pass 没有实例，或只出现一个实例的阴影 | 阴影 VAO 没绑定实例缓冲；`shadow.vert` 缺少 `aModel*` 实例属性；或 `glDrawElementsInstanced` 实例数传成 1 | 阴影 Pass 复用带实例属性的 VAO；`shadow.vert` 声明 location 4..7 的模型属性；检查实例数；抓帧看 draw call 的 instanceCount |
| 阴影出现 Acne 或物体悬浮 | 正交深度范围与偏置常数不匹配（如本项目深度范围 29，却照搬 6.5 的常数） | 按实际 `far - near` 与 `W_light / N_map` 重算偏置；配合 `glPolygonOffset` 与法线偏移；先关阴影看几何 |
| 金属球暗部全黑，以为 PBR 写错 | 只有直接光、没有 IBL；金属无漫反射，暗部只能靠环境镜面项 | 这是已知局限；临时把金属度降到 0 验证漫反射与法线；接入 IBL 或环境 CubeMap 后再对比 |
| 非均匀缩放球体的高光位置/法线方向错误 | 实例只存 model，shader 里用 `mat3(model)` 直接变换法线；或法线矩阵未随实例上传 | 每实例存 `transpose(inverse(mat3(model)))` 的三列；顶点 shader 用 `aNormal0..2` 重建法线矩阵；法线贴图路径再正交化 |
| 实例化后 CPU 没变快，甚至更慢 | 每帧重建实例缓冲/重传大缓冲；或场景本身 GPU-bound；`glFinish` 计时误判 | 静态实例缓冲常驻；用帧时间与 GPU 计时区分瓶颈；基准测试中 `glFinish` 只用于隔离，生产代码不要每帧调用 |

### 排错命令与定位步骤

1. **先编译检查所有 shader**：`glslangValidator -S vert shaders/pbr.vert`、`-S frag shaders/pbr.frag`，阴影与合成 shader 同样逐个检查；`for f in shaders/*.vert shaders/*.frag; do glslangValidator -S "${f##*.}" "$f" || break; done`。类型错误、未声明 uniform、attribute location 冲突会在这里直接暴露。

2. **核对实例属性与 divisor**：`grep -n "glVertexAttribDivisor\|offsetof(Instance\|glVertexAttribPointer" src/Scene.cpp`。实例属性（模型 4 个 vec4、法线 3 个 vec4）必须 `divisor=1`，顶点属性与切线必须 `divisor=0`；location 要与 `pbr.vert` 的 `layout(location=...)` 一一对应。抓帧时在 RenderDoc 的 Mesh Viewer 里查看每个实例读到的 `aModel0..3` 是否变化。

3. **抓帧看 Pass 与实例数**：`apitrace trace --api gl ./build/minimal_pbr`，再用 `qapitrace` 或 RenderDoc 打开。检查阴影 Pass 与场景 Pass 的 `glDrawElementsInstanced` 实例数是否 512、`uLightSpace` 是否一致、阴影 FBO 的深度附件是否 2048×2048、主 Pass 是否真的输出到 `RGBA16F`。若实例数正确但物体重叠，先查 divisor；若实例正确但没阴影，先查阴影 Pass 的 VAO 与矩阵。

4. **跑数值验收脚本**：`python3 tools/pbr_check.py`，把 `D/G/F`、电介质/金属的 `L_o` 与期望值对比（见项目实战）；若 shader 画面与数值不一致，优先查贴图色彩空间、F0 与粗糙度是否被二次处理。

5. **监控指标**：RenderDoc 统计 draw call 数（本项目每帧约 5 次：阴影 2 + 场景 2 + 合成 1）、实例数、顶点着色调用次数（约 512 × 球体顶点数）、阴影贴图分辨率与 GPU 帧时间；用 `nvidia-smi` 或系统监视器看 CPU 是否单核打满。若 draw call 很少但帧时间高，瓶颈在 GPU 填充/带宽；若 CPU 单核高而 GPU 空闲，查实例缓冲上传与状态切换。

### 工程实践建议

- 把实例数据布局写成结构体并加 `static_assert(sizeof(Instance) == 128)`（或实际大小），避免驱动/编译器对齐差异导致 stride 与 offset 不一致；VAO 设置集中在一个函数里。
- 静态实例缓冲只在场景变化时重建；每帧只更新动态实例（如粒子），并用 `glBufferSubData` 局部更新，避免整块重传。
- 为每个 Pass 明确输入输出：阴影 Pass 只写深度，场景 Pass 写 HDR，合成 Pass 写默认帧缓冲；用命名常量与日志记录 Pass 顺序，方便抓帧对照。
- 材质参数与纹理路径从资源描述读取，避免在绘制循环里散落数值；法线贴图、粗糙度、金属度明确标为线性数据，在导入阶段校验。
- 先实现“正确的直接光 + 阴影 + 实例化 + 法线贴图”，再上 IBL；每加一层都保留一个可关闭的开关，性能与画质问题才能二分定位。
- 对“看起来像塑料/太黑/高光过曝”的问题，优先查管线（色彩空间、F0、kD、曝光、色调映射），最后才怀疑 BRDF 公式。

## 项目实战：MinimalPBR —— 实例化 + 法线贴图 + 阴影 + PBR

这是本系列的综合项目：不依赖外部模型与贴图，全部由程序生成。它把第 5 章的相机、第 6 章的光照与法线矩阵、第 7 章的 FBO/HDR/阴影与本章的实例化、切线空间法线贴图、PBR 串成一条完整链路。**目标不是做成引擎，而是让你有一个能跑、能调、能验收、能继续扩展的 800 行级渲染器。**

### 项目目标与交付物

- 一个 CMake 工程，能在 Windows/Linux/macOS 构建运行；依赖 GLFW、GLAD、GLM，OpenGL 4.3 Core。
- 场景：512 个带非均匀缩放的 PBR 球体（32×16 网格）放在程序化地面上。每个球体有独立模型矩阵与法线矩阵；地面是 1 个实例的平面。
- 渲染链：阴影 Pass（2048×2048 深度）→ 场景 Pass（RGBA16F HDR，PBR 直接光 + 法线贴图 + 3×3 PCF + 斜率偏置）→ 合成 Pass（ACES + sRGB）。
- 交互：WASD/鼠标移动相机；`N` 切换法线贴图；`M` 切换金属度；`R` 循环粗糙度；`S` 切换阴影；`T` 切换 Reinhard/ACES；`H` 打印 HUD；`Esc` 退出。
- 验收：见本节“运行与验收”；日志、控制台与画面共同证明实例化与阴影真的生效。

### 项目结构

```text
minimal-pbr/
├─ CMakeLists.txt
├─ external/                     # glad、glfw、glm（按团队依赖管理方式引入）
├─ shaders/
│  ├─ pbr.vert                   # 实例化 + 切线空间 + 阴影坐标
│  ├─ pbr.frag                   # Cook-Torrance + 法线贴图 + PCF
│  ├─ shadow.vert                # 只输出光源空间位置（同样实例化）
│  ├─ shadow.frag                # 空片段阶段
│  ├─ composite.vert             # 全屏三角形（第 7 章）
│  └─ composite.frag             # HDR → ACES/Reinhard → sRGB
├─ src/
│  ├─ main.cpp                   # 窗口、相机、Pass 顺序、按键
│  ├─ Camera.hpp                 # 第 5 章
│  ├─ Shader.hpp / Shader.cpp    # 第 3 章 + 第 5 章 setMat3/setMat4
│  ├─ Mesh.hpp / Mesh.cpp        # UV 球、平面，位置/法线/UV/切线 + 索引
│  ├─ Texture.hpp / Texture.cpp  # 程序化法线贴图、平坦法线
│  └─ Scene.hpp / Scene.cpp      # 实例结构、实例缓冲、VAO 挂接
└─ tools/
   └─ pbr_check.py               # PBR 数值验收（可选）
```

### 构建与运行

`CMakeLists.txt` 的最小版本（按你的 `external/` 布局微调路径）：

```cmake
cmake_minimum_required(VERSION 3.16)
project(minimal_pbr LANGUAGES C CXX)   # glad.c 是 C 文件，必须启用 C
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_subdirectory(external/glfw)
add_library(glad STATIC external/glad/src/glad.c)
target_include_directories(glad PUBLIC external/glad/include)

add_executable(minimal_pbr
    src/main.cpp src/Shader.cpp src/Mesh.cpp src/Texture.cpp src/Scene.cpp)
target_include_directories(minimal_pbr PRIVATE
    src external/glm external/glad/include external/glfw/include)
target_link_libraries(minimal_pbr PRIVATE glfw glad ${CMAKE_DL_LIBS})
if(WIN32)
    target_link_libraries(minimal_pbr PRIVATE opengl32)
endif()
```

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
./build/minimal_pbr          # Windows: build\minimal_pbr.exe
```

运行后预期看到：暗色背景与带涟漪细节的地面，512 个黄铜色球体按网格摆放，方向光从左前上方打来，球体与地面有柔和阴影；球体高光随视角变化，金属球暗部偏深（直接光 + 常量环境光的正常现象）。控制台输出：

```text
[Init] OpenGL 4.3 core, 512 sphere instances, 1 ground instance
[Init] shadow map 2048x2048 D24, HDR target RGBA16F, ACES composite
[Pass] shadow  : 2 draws, 513 instances -> depth
[Pass] scene   : 2 draws, 513 instances -> RGBA16F
[Pass] composite: 1 fullscreen draw -> default framebuffer
[Init] ripple normal map 256x256 GL_RGB8 (linear), flat normal 1x1
[HUD] normal=1 metal=1 rough=0.35 shadow=1 tone=ACES exposure=0.85
```

性能数字因机器而异，**不要把示例毫秒数当作承诺**；用你机器上的实际帧时间与 GPU 计时为准，目标是 1080p 中端独显稳定 60 FPS 左右。

### 关键代码 1：程序化法线贴图

为了不依赖外部资产，法线贴图在 CPU 上生成：高度场为 `h(u,v) = 0.5 sin(6πu) sin(6πv)`，用偏导得到切线空间法线，再编码到 RGB 8 位。注意内部格式是 `GL_RGB8`，属于线性数据。

```cpp
// src/Texture.cpp —— 生成 256×256 程序化法线贴图（线性数据，GL_RGB8）
GLuint createRippleNormalMap(int n = 256) {
    std::vector<unsigned char> pixels(static_cast<size_t>(n) * n * 3);
    const float freq = 6.2831853f * 3.0f; // 3 个周期
    for (int y = 0; y < n; ++y) {
        for (int x = 0; x < n; ++x) {
            const float u = (x + 0.5f) / n;
            const float v = (y + 0.5f) / n;
            // 高度场 h = 0.5·sin(freq·u)·sin(freq·v)
            const float dhdu = 0.5f * freq * std::cos(freq * u) * std::sin(freq * v);
            const float dhdv = 0.5f * freq * std::sin(freq * u) * std::cos(freq * v);
            // z 取 8 而不是 1，避免斜率过大导致法线几乎贴平
            const glm::vec3 nrm = glm::normalize(glm::vec3(-dhdu, -dhdv, 8.0f));
            const glm::vec3 enc = nrm * 0.5f + 0.5f;
            const size_t o = (static_cast<size_t>(y) * n + x) * 3;
            pixels[o + 0] = static_cast<unsigned char>(enc.r * 255.0f + 0.5f);
            pixels[o + 1] = static_cast<unsigned char>(enc.g * 255.0f + 0.5f);
            pixels[o + 2] = static_cast<unsigned char>(enc.b * 255.0f + 0.5f);
        }
    }
    GLuint tex = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGB8, n, n, 0, GL_RGB, GL_UNSIGNED_BYTE, pixels.data());
    glGenerateMipmap(GL_TEXTURE_2D);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_REPEAT);
    return tex;
}

// 平坦法线：1×1 的 (0.5, 0.5, 1.0)，供地面/关闭法线贴图时使用
GLuint createFlatNormalMap() {
    const unsigned char px[3] = {128, 128, 255};
    GLuint tex = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGB8, 1, 1, 0, GL_RGB, GL_UNSIGNED_BYTE, px);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    return tex;
}
```

### 关键代码 2：实例数据布局与 VAO 挂接

实例结构里同时存模型矩阵与法线矩阵。因为球体用了非均匀缩放（X/Z 半径 0.38、Y 半径随高度变化），法线必须用逆转置；如果只在顶点 shader 里算 `mat3(model)`，高光会歪。把法线矩阵拆成 3 个 `vec4` 属性（w 不用），共 7 个实例属性 location，全部 `divisor = 1`。

```cpp
// src/Scene.cpp —— 实例结构、生成与 VAO 挂接（需 <cstddef>、<glm/gtc/matrix_transform.hpp>）
struct Instance {
    glm::mat4 model;   // 64 B
    glm::mat4 normal;  // 64 B；前三列是法线矩阵，第四列不用
};
static_assert(sizeof(Instance) == 128, "instance layout must stay 128 bytes");

constexpr int kGridX = 32, kGridZ = 16, kSphereCount = kGridX * kGridZ; // 512

std::vector<Instance> makeSpheres() {
    std::vector<Instance> out;
    out.reserve(kSphereCount);
    for (int z = 0; z < kGridZ; ++z) {
        for (int x = 0; x < kGridX; ++x) {
            const float px = -7.0f + 14.0f * (x + 0.5f) / kGridX;
            const float pz = -7.0f + 14.0f * (z + 0.5f) / kGridZ;
            const float sy = 0.42f + 0.10f * std::sin(px * 1.7f) * std::cos(pz * 1.3f);
            const float yaw = px * 0.6f + pz * 0.4f;
            const glm::mat4 model =
                glm::translate(glm::mat4(1.0f), glm::vec3(px, sy, pz))
                * glm::rotate(glm::mat4(1.0f), yaw, glm::vec3(0.0f, 1.0f, 0.0f))
                * glm::scale(glm::mat4(1.0f), glm::vec3(0.38f, sy, 0.38f));
            const glm::mat3 nrm = glm::transpose(glm::inverse(glm::mat3(model)));
            out.push_back(Instance{
                model,
                glm::mat4(glm::vec4(nrm[0], 0.0f), glm::vec4(nrm[1], 0.0f),
                          glm::vec4(nrm[2], 0.0f), glm::vec4(0.0f, 0.0f, 0.0f, 1.0f))
            });
        }
    }
    return out;
}

void attachInstances(GLuint vao, GLuint instanceVbo, const std::vector<Instance>& instances) {
    glBindVertexArray(vao);
    glBindBuffer(GL_ARRAY_BUFFER, instanceVbo);
    glBufferData(GL_ARRAY_BUFFER, static_cast<GLsizeiptr>(instances.size() * sizeof(Instance)),
                 instances.data(), GL_STATIC_DRAW);

    // 模型矩阵：location 4..7，每实例前进一次
    for (int col = 0; col < 4; ++col) {
        glVertexAttribPointer(4 + col, 4, GL_FLOAT, GL_FALSE, sizeof(Instance),
            reinterpret_cast<const void*>(offsetof(Instance, model) + col * sizeof(glm::vec4)));
        glEnableVertexAttribArray(4 + col);
        glVertexAttribDivisor(4 + col, 1);
    }
    // 法线矩阵前三列：location 8..10
    for (int col = 0; col < 3; ++col) {
        glVertexAttribPointer(8 + col, 4, GL_FLOAT, GL_FALSE, sizeof(Instance),
            reinterpret_cast<const void*>(offsetof(Instance, normal) + col * sizeof(glm::vec4)));
        glEnableVertexAttribArray(8 + col);
        glVertexAttribDivisor(8 + col, 1);
    }
    glBindVertexArray(0);
}
```

地面使用同一套实例 shader 与 `attachInstances`，只是实例数组只有 1 个（模型为 `scale(8.0f)` 的平面、法线矩阵为单位阵），绘制时切换材质与平坦法线贴图。网格 `Mesh` 需要提供位置、法线、UV、切线四种属性与索引；球体可用标准 UV 球生成后调用本章前面的 `computeTangents`，平面同理。

### 关键代码 3：实例化 PBR 顶点着色器

```glsl
// shaders/pbr.vert —— 实例化 + 法线矩阵 + TBN + 阴影坐标
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 1) in vec3 aNormal;
layout (location = 2) in vec2 aUV;
layout (location = 3) in vec4 aTangent;   // xyz = T，w = 手性
layout (location = 4) in vec4 aModel0;
layout (location = 5) in vec4 aModel1;
layout (location = 6) in vec4 aModel2;
layout (location = 7) in vec4 aModel3;
layout (location = 8) in vec4 aNormal0;
layout (location = 9) in vec4 aNormal1;
layout (location = 10) in vec4 aNormal2;

uniform mat4 uView;
uniform mat4 uProjection;
uniform mat4 uLightSpace;

out vec3 vWorldPos;
out vec3 vNormal;
out vec4 vTangent;
out vec2 vUV;
out vec4 vFragPosLightSpace;

void main() {
    mat4 model = mat4(aModel0, aModel1, aModel2, aModel3);
    mat3 nmat  = mat3(aNormal0.xyz, aNormal1.xyz, aNormal2.xyz);
    vec4 world = model * vec4(aPos, 1.0);

    vWorldPos = world.xyz;
    vNormal = nmat * aNormal;                       // 法线：逆转置
    vTangent = vec4(mat3(model) * aTangent.xyz, aTangent.w); // 切线：模型矩阵
    vUV = aUV;
    vFragPosLightSpace = uLightSpace * world;       // 主 Pass 与阴影 Pass 共用同一矩阵
    gl_Position = uProjection * uView * world;
}
```

### 关键代码 4：PBR + 阴影 + 法线贴图片段着色器

这是项目的核心。它在本章 PBR 直接光示例的基础上做了三件事：法线贴图变到世界空间；接入斜率缩放偏置 + 3×3 PCF；把线性 HDR 直接输出给 FBO（不做色调映射，交给合成 Pass）。注意阴影偏置常量按本项目的 `lightSpace` 计算：正交宽度 24、贴图 2048、深度范围 29。阴影 FBO 与阴影贴图的创建、`CLAMP_TO_BORDER`、border=1.0 等设置直接沿用第 7 章，这里不再重复。

```glsl
// shaders/pbr.frag —— 实例化 PBR 直接光 + 法线贴图 + 阴影
#version 330 core
in vec3 vWorldPos;
in vec3 vNormal;
in vec4 vTangent;
in vec2 vUV;
in vec4 vFragPosLightSpace;
out vec4 FragColor;

uniform sampler2D uNormalMap;
uniform sampler2D uShadowMap;
uniform vec3  uViewPos;
uniform vec3  uLightDir;    // 从光源射向场景
uniform vec3  uLightColor;  // 线性 HDR 强度
uniform vec3  uAlbedo;
uniform float uMetallic;
uniform float uRoughness;
uniform float uAO;
uniform int   uUseNormalMap;
uniform int   uUseShadow;

const float PI = 3.14159265359;

float DistributionGGX(vec3 N, vec3 H, float r) {
    float a = r * r, a2 = a * a;
    float NdotH = max(dot(N, H), 0.0);
    float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}
float GeometrySchlickGGX(float NdotX, float r) {
    float k = (r + 1.0) * (r + 1.0) / 8.0;
    return NdotX / (NdotX * (1.0 - k) + k);
}
float GeometrySmith(vec3 N, vec3 V, vec3 L, float r) {
    return GeometrySchlickGGX(max(dot(N, V), 0.0), r)
         * GeometrySchlickGGX(max(dot(N, L), 0.0), r);
}
vec3 fresnelSchlick(float cosTheta, vec3 F0) {
    return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

// 斜率缩放偏置 + 3×3 PCF；常量必须与 lightSpace 的 ortho 范围/分辨率/深度范围一致
float computeShadow(vec3 Ng, vec3 L) {
    vec3 proj = vFragPosLightSpace.xyz / vFragPosLightSpace.w;
    proj = proj * 0.5 + 0.5;
    if (proj.z <= 0.0 || proj.z >= 1.0 ||
        proj.x < 0.0 || proj.x > 1.0 || proj.y < 0.0 || proj.y > 1.0)
        return 0.0;

    float ndotl = max(dot(Ng, L), 0.05);
    float tanTheta = sqrt(1.0 - min(ndotl * ndotl, 1.0)) / ndotl;
    const float texelWorld = 24.0 / 2048.0; // ortho 宽度 24，贴图 2048
    const float depthRange = 29.0;          // far - near = 30 - 1
    float bias = clamp(1.5 * texelWorld * tanTheta / depthRange, 0.0005, 0.03);

    vec2 texel = 1.0 / vec2(textureSize(uShadowMap, 0));
    float shadow = 0.0;
    for (int x = -1; x <= 1; ++x) {
        for (int y = -1; y <= 1; ++y) {
            float mapDepth = texture(uShadowMap, proj.xy + vec2(x, y) * texel).r;
            shadow += (proj.z - bias > mapDepth) ? 1.0 : 0.0;
        }
    }
    return shadow / 9.0;
}

void main() {
    vec3 Ng = normalize(vNormal);
    vec3 N = Ng;
    if (uUseNormalMap != 0) {
        vec3 T = normalize(vTangent.xyz - Ng * dot(Ng, vTangent.xyz));
        vec3 B = cross(Ng, T) * vTangent.w;
        vec3 n = normalize(texture(uNormalMap, vUV).rgb * 2.0 - 1.0);
        N = normalize(mat3(T, B, Ng) * n);
    }

    vec3 V = normalize(uViewPos - vWorldPos);
    vec3 L = normalize(-uLightDir);
    vec3 H = normalize(V + L);
    float NdotL = max(dot(N, L), 0.0);
    float NdotV = max(dot(N, V), 0.0);

    // 背光面仍保留一点环境占位，避免全黑
    vec3 ambient = vec3(0.03) * uAlbedo * uAO;
    if (NdotL <= 0.0) { FragColor = vec4(ambient, 1.0); return; }

    vec3 F0 = mix(vec3(0.04), uAlbedo, uMetallic);
    float D = DistributionGGX(N, H, uRoughness);
    float G = GeometrySmith(N, V, L, uRoughness);
    vec3  F = fresnelSchlick(max(dot(H, V), 0.0), F0);

    vec3 specular = (D * G * F) / (4.0 * NdotV * NdotL + 0.0001);
    vec3 kD = (vec3(1.0) - F) * (1.0 - uMetallic);
    vec3 diffuse = kD * uAlbedo / PI;

    float shadow = (uUseShadow != 0) ? computeShadow(Ng, L) : 0.0;
    vec3 Lo = (diffuse + specular) * uLightColor * NdotL * (1.0 - shadow);

    // 输出线性 HDR；色调映射与 sRGB 编码在 composite.frag 中统一完成
    FragColor = vec4(ambient + Lo, 1.0);
}
```

### 关键代码 5：阴影 Pass 与合成 Pass

阴影 Pass 复用实例化的 VAO，但顶点着色器只需模型与光源矩阵；`location 4..7` 的实例属性同样声明，`divisor=1` 已经由 VAO 提供。片段着色器为空（没有颜色输出）。绘制时关闭背面剔除，并加一点多边形偏移，和斜率偏置一起抑制 Acne。

```glsl
// shaders/shadow.vert —— 只写深度，但同样支持实例化
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 4) in vec4 aModel0;
layout (location = 5) in vec4 aModel1;
layout (location = 6) in vec4 aModel2;
layout (location = 7) in vec4 aModel3;
uniform mat4 uLightSpace;

void main() {
    mat4 model = mat4(aModel0, aModel1, aModel2, aModel3);
    gl_Position = uLightSpace * model * vec4(aPos, 1.0);
}
```

```glsl
// shaders/shadow.frag —— 只写深度
#version 330 core
void main() { /* depth-only pass */ }
```

```glsl
// shaders/composite.frag —— 线性 HDR → ACES/Reinhard → sRGB
#version 330 core
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uScene;
uniform float uExposure;
uniform int uToneMode; // 0 = Reinhard, 1 = ACES

void main() {
    vec3 c = texture(uScene, vUV).rgb * uExposure;
    if (uToneMode == 1) {
        c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
    } else {
        c = c / (1.0 + c);
    }
    c = pow(max(c, 0.0), vec3(1.0 / 2.2));
    FragColor = vec4(c, 1.0);
}
```

### 关键代码 6：Pass 顺序与主循环

下面的片段展示一帧的完整顺序；窗口尺寸变化时需重建 HDR 目标与视图，其余资源（实例、网格、阴影贴图、法线贴图）保持常驻。

```cpp
// src/main.cpp —— 每帧 Pass 顺序（省略相机/输入/清理代码）
const glm::mat4 lightView = glm::lookAt(
    glm::vec3(10.0f, 10.0f, 10.0f), glm::vec3(0.0f, 1.0f, 0.0f), glm::vec3(0.0f, 1.0f, 0.0f));
const glm::mat4 lightProj = glm::ortho(-12.0f, 12.0f, -12.0f, 12.0f, 1.0f, 30.0f);
const glm::mat4 lightSpace = lightProj * lightView;

// 1) 阴影 Pass：只写深度；实例化绘制球体 + 地面
glBindFramebuffer(GL_FRAMEBUFFER, shadowFbo);
glViewport(0, 0, kShadowSize, kShadowSize);
glDisable(GL_CULL_FACE);
glEnable(GL_DEPTH_TEST);
glEnable(GL_POLYGON_OFFSET_FILL);
glPolygonOffset(2.0f, 4.0f);
glClear(GL_DEPTH_BUFFER_BIT);
shadowShader.use();
shadowShader.setMat4("uLightSpace", lightSpace);
glBindVertexArray(sphereVao);
glDrawElementsInstanced(GL_TRIANGLES, sphereIndexCount, GL_UNSIGNED_INT, nullptr, kSphereCount);
glBindVertexArray(groundVao);
glDrawElementsInstanced(GL_TRIANGLES, groundIndexCount, GL_UNSIGNED_INT, nullptr, 1);
glDisable(GL_POLYGON_OFFSET_FILL);

// 2) 场景 Pass：HDR FBO；PBR + 法线贴图 + 阴影
hdrTarget.bind();
glEnable(GL_CULL_FACE);
glEnable(GL_DEPTH_TEST);
glClearColor(0.02f, 0.025f, 0.035f, 1.0f);
glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
pbrShader.use();
pbrShader.setMat4("uView", camera.GetViewMatrix());
pbrShader.setMat4("uProjection", projection);
pbrShader.setMat4("uLightSpace", lightSpace);
pbrShader.setVec3("uViewPos", camera.GetPosition());
pbrShader.setVec3("uLightDir", glm::normalize(glm::vec3(-0.55f, -0.8f, -0.35f)));
pbrShader.setVec3("uLightColor", glm::vec3(3.2f, 2.9f, 2.4f));
pbrShader.setInt("uNormalMap", 0);
pbrShader.setInt("uShadowMap", 1);
glActiveTexture(GL_TEXTURE1);
glBindTexture(GL_TEXTURE_2D, shadowTex);
glActiveTexture(GL_TEXTURE0);

// 2a) 球体：黄铜材质，法线贴图 + 阴影开启
pbrShader.setInt("uUseNormalMap", useNormalMap ? 1 : 0);
pbrShader.setInt("uUseShadow", useShadow ? 1 : 0);
pbrShader.setVec3("uAlbedo", glm::vec3(0.72f, 0.45f, 0.20f));
pbrShader.setFloat("uMetallic", metallic);
pbrShader.setFloat("uRoughness", roughness);
pbrShader.setFloat("uAO", 1.0f);
glActiveTexture(GL_TEXTURE0);
glBindTexture(GL_TEXTURE_2D, rippleNormalMap);
glBindVertexArray(sphereVao);
glDrawElementsInstanced(GL_TRIANGLES, sphereIndexCount, GL_UNSIGNED_INT, nullptr, kSphereCount);

// 2b) 地面：电介质，平坦法线贴图
pbrShader.setVec3("uAlbedo", glm::vec3(0.28f, 0.29f, 0.32f));
pbrShader.setFloat("uMetallic", 0.0f);
pbrShader.setFloat("uRoughness", 0.85f);
pbrShader.setInt("uUseNormalMap", 1);
glActiveTexture(GL_TEXTURE0);
glBindTexture(GL_TEXTURE_2D, flatNormalMap);
glBindVertexArray(groundVao);
glDrawElementsInstanced(GL_TRIANGLES, groundIndexCount, GL_UNSIGNED_INT, nullptr, 1);

// 3) 合成 Pass：HDR → 色调映射 → sRGB → 默认帧缓冲
glDisable(GL_FRAMEBUFFER_SRGB);   // 手动编码，避免双重编码
glBindFramebuffer(GL_FRAMEBUFFER, 0);
glViewport(0, 0, fbW, fbH);
glDisable(GL_DEPTH_TEST);
compositeShader.use();
compositeShader.setInt("uScene", 0);
compositeShader.setFloat("uExposure", exposure);
compositeShader.setInt("uToneMode", toneMode);
glActiveTexture(GL_TEXTURE0);
glBindTexture(GL_TEXTURE_2D, hdrTarget.colorTex);
glBindVertexArray(fullscreenVao);
glDrawArrays(GL_TRIANGLES, 0, 3);
```

按键处理与 HUD 可沿用第 5 章的轮询方式：`N` 切 `useNormalMap`，`M` 切 `metallic`（0/1），`R` 在 0.15/0.35/0.75 间循环 `roughness`，`S` 切 `useShadow`，`T` 切 `toneMode`，`H` 打印当前状态。每次切换后打印一行 `[HUD] ...`，避免“按键没生效”时误判。

### 数值验收：tools/pbr_check.py

把思考题 3 的公式固化成脚本，用来校验 shader 的数值路径。若画面与脚本不一致，优先查 F0、金属度、粗糙度是否传错，或是否把线性数据做了 sRGB 解码。

```python
# tools/pbr_check.py —— 校验 Cook-Torrance 在 N=V=L 时的能量分配
import math

def aces(x):
    return max(0.0, min(1.0, x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14)))

def ggx(n_dot_h, r):
    a = r * r
    a2 = a * a
    d = n_dot_h * n_dot_h * (a2 - 1.0) + 1.0
    return a2 / (math.pi * d * d)

def g_schlick(n_dot_x, r):
    k = (r + 1.0) ** 2 / 8.0
    return n_dot_x / (n_dot_x * (1.0 - k) + k)

def cook_torrance(albedo, metallic, roughness, n_dot_l=1.0, n_dot_v=1.0):
    f0 = tuple(0.04 * (1 - metallic) + a * metallic for a in albedo)
    D = ggx(1.0, roughness)
    G = g_schlick(n_dot_v, roughness) * g_schlick(n_dot_l, roughness)
    F = f0  # N=V=L=H 时 (1 - v·h)^5 = 0
    spec = tuple(D * G * f / (4.0 * n_dot_v * n_dot_l) for f in F)
    kd = tuple((1.0 - f) * (1.0 - metallic) for f in F)
    diff = tuple(kd[i] * albedo[i] / math.pi for i in range(3))
    return tuple(diff[i] + spec[i] for i in range(3)), D, G

albedo = (0.8, 0.5, 0.2)
for name, metallic in (("dielectric", 0.0), ("metal", 1.0)):
    lo, D, G = cook_torrance(albedo, metallic, 0.5)
    print(f"{name:10s} D={D:.4f} G={G:.4f} Lo={tuple(round(x, 4) for x in lo)}")

# 预期：
# dielectric D=5.0930 G=1.0000 Lo=(0.2954, 0.2037, 0.112)
# metal      D=5.0930 G=1.0000 Lo=(1.0186, 0.6366, 0.2546)
```

```bash
python3 tools/pbr_check.py
```

### 运行与验收

请按下面的清单逐项验收，并把结果记在自己的笔记里；任何一项失败，都按“常见坑”与“排错命令”定位。

1. **构建与启动**：CMake 配置、编译无错误；窗口正常显示，无 GL 错误日志；OpenGL 版本为 4.3 Core（日志可见）。
2. **实例化生效**：日志显示 512 个球体实例；RenderDoc 中场景 Pass 的 `glDrawElementsInstanced` 实例数为 512、绘制调用为 2（球体 + 地面）；关闭实例化对照路径时 draw call 应变为 512+1（若实现对照开关）。
3. **没有“所有球叠在一起”**：画面中 512 个球按 32×16 网格排列，间距正确；若重叠，检查 divisor 与实例缓冲 stride。
4. **法线贴图生效**：按 `N` 切换，球体与地面的涟漪细节应在/不在；非均匀缩放球体上无接缝、无高光跳变；纯色测试下光照正常。
5. **阴影正确**：按 `S` 切换，阴影出现/消失；阴影边缘有 3×3 PCF 的柔和过渡；球体与地面上无条纹 Acne、无明显悬浮 Peter Panning；阴影方向与光源一致。
6. **PBR 正确**：按 `M` 切换金属度，金属球高光带黄铜色、漫反射近乎消失，电介质球以漫反射为主；按 `R` 改粗糙度，高光变宽变暗；无“塑料感”或整体发灰。
7. **HDR 与合成正确**：高光在球体上保留层次（不是直接切成纯白）；按 `T` 切换 Reinhard/ACES 观感有差异；默认帧缓冲输出无双重 Gamma 发灰。
8. **性能与读数**：1080p 下记录平均帧时间与 1% low；确认帧时间不随实例数线性恶化；阴影贴图 2048 的分辨率、HDR 附件的显存占用与第 7 章估算一致。
9. **排错可复现**：故意把 `uUseShadow` 设为 0、把 `uMetallic` 设为 0、把法线贴图换成平坦贴图，画面应分别符合预期；改回后可恢复。若不能复现，说明有隐藏状态依赖。

### 性能观察与扩展

- **先测后调**：在 RenderDoc 的 GPU 计时或自建 `GL_TIME_ELAPSED` 查询下记录阴影、场景、合成三个 Pass 的耗时；示例中的 2048 阴影与全屏合成往往比 512 个球更贵，别只盯着 draw call。
- **实例数上探**：把球体从 512 加到 4096，观察 draw call 不变、CPU 提交几乎不变、GPU 顶点与片元时间上升；这能直观验证“实例化省 CPU 不省 GPU”。如果实例缓冲要每帧重传，记录上传耗时，必要时改成静态缓冲 + 每实例参数用小 UBO。
- **扩展 1：接入 IBL**：用 `stbi_loadf` 载入室内 HDR 环境图，按第 8 章生成辐照度 CubeMap、预滤波 CubeMap 与 BRDF LUT，替换 `ambient` 占位；金属球暗部会立刻有环境反射，这是判断 IBL 是否正确的直观标准。
- **扩展 2：级联阴影 / 点光阴影**：把单个正交光源扩展为 CSM（按视锥分段），或对点光源用 CubeMap 深度；注意每多一个阴影 Pass，就多一份几何提交与深度带宽。
- **扩展 3：HDR Bloom**：复用第 7 章的亮部提取与乒乓高斯，在合成前对 HDR 场景做 Bloom；验收时对比“仅 ACES”与“ACES + Bloom”的灯芯光晕，并确认半分辨率与 3 轮乒乓的帧时间代价。
- **扩展 4：GPU 驱动渲染**：用 `glDrawElementsIndirect` + Compute Shader 做视锥剔除，把每实例可见性写入间接绘制缓冲；这是从“会用实例化”走向“引擎级渲染”的关键一步。

## 本章小结

- DrawCall 提交开销随物体数线性增长，实例化把 N 次提交压成 1 次：顶点属性 `divisor = 0`、实例属性 `divisor = 1`，模型矩阵拆成 4 个 `vec4`；它省 CPU 时间，不减少顶点与像素计算。
- 切线空间由 UV 导数求得：`T` 沿 +U、`B` 沿 +V；用 Gram-Schmidt 正交化并以 `tangent.w` 记录手性，法线贴图必须按线性数据上传；非均匀缩放后要在片段中重新正交化。
- G-Buffer 以多渲染目标保存位置、法线、反照率、材质与自发光，把光照推迟到可见像素；代价是显存带宽、透明度与 MSAA 兼容性；前向、延迟、Forward+ 要按光源数、分辨率与材质复杂度取舍。
- Cook-Torrance BRDF 由 GGX 法线分布、Smith 几何项与 Schlick 菲涅尔构成；`F0` 在 0.04 与反照率间按金属度插值，`kd = (1-F)(1-m)`，粗糙度平方后进入 GGX。
- IBL 用 Split-Sum 把环境积分拆成预滤波环境贴图与 BRDF LUT，加上辐照度贴图组成三件套；实践中按“直接光 → IBL → 阴影/后处理 → 延迟/Forward+ → 进阶实时渲染”扩展。
- 项目验收的核心不是“画面能看”，而是：实例数、draw call、阴影 Pass、法线贴图、金属/电介质、HDR 合成都能被日志或抓帧独立验证；遇到问题按“实例/属性 → 矩阵 → 法线贴图 → 阴影 → 材质/色彩空间 → 合成”的顺序二分。

至此，OpenGL 系列的核心渲染链路已经完整：从管线、缓冲、GLSL、纹理与 Gamma，到矩阵、光照、HDR/阴影，再到实例化、法线贴图与 PBR。真正的掌握来自亲手把片段拼成渲染器：先正确、再高效、后质感。

## 动手练习与思考题

1. **实例化预算**：某场景要绘制 5000 个相同的小行星，每个实例上传一个 64 字节模型矩阵。若每次 `glDrawElements` 的 CPU 提交成本按 2.5 µs 估算，分别计算逐物体提交与实例化提交的 CPU 耗时；实例缓冲占多少内存？实例化后顶点着色器仍执行多少次（每个小行星 36 个顶点）？

<details>
<summary>参考答案与解题思路</summary>

逐物体提交：$5000 \times 2.5\ \mu\text{s} = 12.5\text{ ms}$，已逼近 60 FPS 的 $16.67\text{ ms}$ 整帧预算，留给物理、UI 与后处理的空间极少。

实例化提交：仅 1 次绘制，提交约 $2.5\ \mu\text{s}$；实例缓冲为：

$$
5000 \times 64 = 320{,}000\text{ B} = 312.5\text{ KiB}
$$

按 $22\text{ GB/s}$ 估算上传约 $0.0145\text{ ms}$，总计约 $\mathbf{0.017\text{ ms}}$，相对逐物体路径约快 $700$ 倍。

但顶点着色器仍要逐实例逐顶点执行，总调用次数为：

$$
5000 \times 36 = 180{,}000
$$

即 18 万次顶点着色。所以如果顶点着色本身很重（如骨骼动画或曲面细分），瓶颈会转移回 GPU，需要进一步用 LOD 或把变换预计算到缓冲。

</details>

2. **TBN 手算**：已知三角形 `p0=(0,0,0)`、`p1=(1,1,0)`、`p2=(-1,1,0)`，UV 为 `(0,0)`、`(1,0)`、`(0,1)`。求单位切线、副切线与几何法线；若法线贴图采样到 `n_t=(0.6,0,0.8)`，求世界空间法线，并计算它与正上方光源 `L=(0,0,1)` 的点积。

<details>
<summary>参考答案与解题思路</summary>

先求边与 UV 差：

$$
E_1 = (1,1,0),\quad E_2 = (-1,1,0),\quad \Delta u_1=1,\ \Delta v_1=0,\ \Delta u_2=0,\ \Delta v_2=1
$$

行列式 $\det = 1 \times 1 - 0 \times 0 = 1$，于是：

$$
T = (1,1,0),\quad B = (-1,1,0)
$$

单位化：$\hat T = (0.7071,0.7071,0)$，$\hat B = (-0.7071,0.7071,0)$。几何法线：

$$
\hat N = \operatorname{normalize}(E_1 \times E_2) = \operatorname{normalize}(0,0,2) = (0,0,1)
$$

验算：$\hat T\cdot \hat B = 0$，$\hat T\times \hat B = (0,0,1)=\hat N$，手性为正，$s=+1$。世界法线：

$$
n_w = 0.6\,\hat T + 0\,\hat B + 0.8\,\hat N = (0.4243,\ 0.4243,\ 0.8)
$$

长度平方 $0.18+0.18+0.64=1$。与 $L$ 的点积：

$$
n_w \cdot L = 0.8
$$

而几何法线给出 $N\cdot L=1.0$。差异 $0.2$ 会直接体现在漫反射与高光上；若法线偏转更大，局部表面甚至可能背对光源。

</details>

3. **Cook-Torrance 手算**：取 `N=V=L=(0,0,1)`、粗糙度 `r=0.5`、反照率 `ρ=(0.8,0.5,0.2)`、光源辐射度 `L_i=1`。分别计算金属度 `m=0` 与 `m=1` 时的 D、G、F、镜面项、漫反射项与出射辐射度 `L_o`。

<details>
<summary>参考答案与解题思路</summary>

$N=V=L=(0,0,1)$ 时 $H=(0,0,1)$，$N\cdot H=N\cdot L=N\cdot V=V\cdot H=1$。粗糙度 $r=0.5$ 给出 $\alpha=0.25$、$\alpha^2=0.0625$：

$$
D = \frac{\alpha^2}{\pi\left[(\alpha^2-1)+1\right]^2} = \frac{1}{\pi\alpha^2} = \frac{1}{\pi\times0.0625}\approx 5.0929
$$

$k=(0.5+1)^2/8=0.28125$，$G_1(1)=1/(1\times(1-0.28125)+0.28125)=1$，故 $G=1$。

**电介质 $m=0$**：$F_0=0.04$，$F=0.04$，镜面项：

$$
f_{\text{spec}} = \frac{5.0929\times1\times0.04}{4}\approx 0.0509
$$

$k_d=0.96$，漫反射项 $0.96\times(0.8,0.5,0.2)/\pi\approx(0.2445,0.1528,0.0611)$。因此：

$$
L_o \approx (0.2954,\ 0.2037,\ 0.1121)
$$

**金属 $m=1$**：$F_0=\rho$，$k_d=0$，镜面项为 $1.2732\,\rho$：

$$
L_o \approx (1.0186,\ 0.6366,\ 0.2546)
$$

金属把入射光全部转入镜面反射且高光被基色染色，红、绿通道超过 1，需交给 HDR 映射；电介质约 $96\%$ 能量进入漫反射，高光为白色（$F_0=0.04$）。可用项目中的 `tools/pbr_check.py` 复核。

</details>

4. **G-Buffer 显存与带宽**：采用本章的 G-Buffer 布局（两张 `RGBA16F`、两张 `RGBA8`、一个 32 位深度附件）。求 1920×1080 下的显存占用；若几何 Pass 写一遍、光照 Pass 读一遍，60 FPS 时 G-Buffer 的显存带宽是多少？换到 3840×2160 呢？

<details>
<summary>参考答案与解题思路</summary>

每像素字节数：

$$
8 + 8 + 4 + 4 + 4 = 28\text{ B}
$$

$1920 \times 1080$ 共 $2{,}073{,}600$ 像素，显存占用为：

$$
2{,}073{,}600 \times 28 = 58{,}060{,}800\text{ B} \approx \mathbf{55.37\text{ MiB}}
$$

几何 Pass 写、光照 Pass 读，每帧流量约 $58{,}060{,}800 \times 2 = 116{,}121{,}600\text{ B}$；60 FPS 下：

$$
116{,}121{,}600 \times 60 \approx 6.97 \times 10^{9}\text{ B/s} \approx \mathbf{6.97\text{ GB/s}}
$$

换成 4K 后像素数变为 $4$ 倍，显存占用约 $221.5\text{ MiB}$，带宽需求约 $27.9\text{ GB/s}$。这还没算阴影与法线贴图采样、纹理过滤与后处理流量。对移动/集成 GPU 这已相当可观；这也是高分辨率下延迟渲染必须精简 G-Buffer 格式（如用 `GL_R11F_G11F_B10F` 代替 `RGBA16F`）或改用 Forward+/Tile-Based 的根本原因。

</details>
