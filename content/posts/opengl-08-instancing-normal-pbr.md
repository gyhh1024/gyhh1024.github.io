---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 8
series_title: OpenGL
tags: [OpenGL, 图形编程, 着色器, PBR]
title: OpenGL 08 · 实例化渲染、切线空间法线贴图与 PBR 实战
summary: 剖析 DrawCall 瓶颈与实例化渲染 API，推导 TBN 切线空间与法线贴图朝向，给出金属度-粗糙度 PBR Cook-Torrance 完整 GLSL 核心代码与 IBL 集成路线。
---

## 本章目标与前置知识

上一章让单帧画面拥有了 HDR、泛光与阴影，但场景一膨胀，瓶颈就从像素转向 CPU：10,000 个小行星若各发一次绘制调用，光提交就吃光整帧预算；模型表面再光滑也缺少砖缝、铆钉等亚三角形细节；Blinn-Phong 也难同时表现金属的锐利反射与塑料的柔和漫反射。本章一次补齐：用**实例化渲染**把 N 次绘制压成 1 次，用**切线空间法线贴图**注入表面起伏，用**金属度-粗糙度 PBR** 建立物理自洽的光照模型，并交代延迟着色与 IBL 的工程位置。学完本章，你应当能够：

- 解释 DrawCall 的 CPU 开销，使用 `glDrawArraysInstanced`、`glDrawElementsInstanced` 与 `glVertexAttribDivisor` 上传实例矩阵，并定量估算收益。
- 由位置与 UV 导数推导切线与副切线，构造 TBN 矩阵并处理手性、非均匀缩放与绿通道差异。
- 说明 G-Buffer 的 MRT 布局、显存与带宽成本，判断前向、延迟、前向+ 各自适用的场景。
- 写出 GGX 法线分布、Smith 几何项与 Schlick 菲涅尔组成的 Cook-Torrance BRDF，并代入数值验证金属与电介质的能量分配。
- 说清 Split-Sum 的分解，列出辐照度贴图、预滤波环境贴图与 BRDF LUT 的生成步骤。

**前置知识**：第 2 章的 VAO/VBO/EBO、第 3 章的 GLSL 与 uniform、第 4 章的 sRGB 线性工作流、第 7 章的 HDR 与色调映射，以及向量点积、叉积与矩阵乘法的基本运算。

## DrawCall 瓶颈与实例化渲染 API

一次 `glDrawElements` 看起来只是把命令交给 GPU，实际 CPU 要校验 VAO、着色器、纹理单元与深度/混合状态，把参数编码进驱动命令缓冲区，处理资源跟踪与必要的同步。单次提交成本约 $1 \sim 5\ \mu\text{s}$，乘以物体数量就十分可观。

设场景有 $N$ 个物体、每次绘制平均耗时 $c = 2\ \mu\text{s}$，仅提交就需：

$$
T_{\text{submit}} = N \times c = 10{,}000 \times 2\ \mu\text{s} = 20{,}000\ \mu\text{s} = 20\text{ ms}
$$

而 60 FPS 的整帧预算只有 $1000/60 \approx 16.67\text{ ms}$，还没算物理、动画、UI 与后处理，CPU 已经超支，GPU 却可能只发挥不到一半算力，程序处于典型的 **CPU-bound** 状态。若每次绘制还伴随切换着色器、重绑纹理或上传大量 uniform，开销会进一步上升。

**实例化渲染（Instanced Rendering）** 让同一份网格、着色器与渲染状态保持不动，一次提交 $N$ 个实例，每个实例只提供独有的变换与材质参数。核心 API 有三条：

```cpp
// 两种最常用的实例化绘制入口：参数实例数放在最后
glDrawArraysInstanced(GL_TRIANGLES, 0, 36, instanceCount);
glDrawElementsInstanced(GL_TRIANGLES, 36, GL_UNSIGNED_INT, nullptr, instanceCount);

// 让某个顶点属性改为“每实例前进一次”，而不是每顶点前进一次
glVertexAttribDivisor(/* location */ 3, /* divisor */ 1);
```

顶点着色器内置 `gl_InstanceID`（取值 $0, 1, \ldots, N-1$），可用于查表、颜色扰动或程序化摆放；OpenGL 4.2 的 `glDrawArraysInstancedBaseInstance` 还能指定起始实例号，配合 `gl_BaseInstance` 分批绘制。更省内存的路线是不建实例缓冲，直接用 `gl_InstanceID` 在着色器里算偏移——适合规则网格与粒子；自由变换、颜色与材质差异仍需每实例数据。

每实例数据仍以**顶点属性**进入管线，区别只在 `divisor`：`0` 表示每顶点推进一次，`1` 表示每实例推进一次，同一实例内所有顶点读到相同值。`glVertexAttribDivisor` 改的是当前 VAO 的槽位状态，不是全局设置，也不属于着色器程序。4×4 实例矩阵占 64 字节，GLSL 没有矩阵属性类型，标准做法是拆成 4 个 `vec4`，占 4 个 location，每个 `divisor = 1`。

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

把数字算到底：10,000 个实例、每实例 64 字节，实例缓冲共 $640{,}000\text{ B} = 625\text{ KiB}$；按 PCIe 有效上传吞吐 $22\text{ GB/s}$ 估算仅需约 $0.029\text{ ms}$，加 1 次提交总计约 $0.05\text{ ms}$。同样画面内容，CPU 提交从约 $20\text{ ms}$ 降到约 $0.05\text{ ms}$，差了近 **400 倍**。但必须清醒：**实例化省的是 CPU 提交，不是 GPU 顶点计算**。10,000 个 36 顶点立方体仍要执行 $360{,}000$ 次顶点着色，像素着色与光栅化一分不少；收益上限就是原本被 CPU 卡住的时间。

> [!NOTE]
> 实例化并非万能：只有几十个物体、每物体材质/着色器都不同、或每个实例需独立剔除与 LOD 时，收益有限，逐物体绘制反而更灵活。现代引擎还会用**间接绘制**（`glDrawElementsIndirect` 配合 `GL_DRAW_INDIRECT_BUFFER`）把“画多少、从哪偏移”也交给 GPU，配合 Compute Shader 做视锥剔除与 GPU 驱动渲染；这些技术都建立在实例化的心智模型之上。

## 实例化绘制示例与性能实测

为了把注意力集中在“属性除数”与“一次提交”上，下面用一个 $64 \times 64$ 的四边形阵列做实验：每实例一个 4×4 模型矩阵，共 4096 个实例。把四边形换成立方体网格、把正交投影换成透视投影，就能扩展成前文所说的小行星场景。两个着色器路径共用同一份片段着色器与网格数据，唯一区别是模型矩阵来自“每实例属性”还是“逐次 uniform”。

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

$8.94\text{ ms}/4096 \approx 2.18\ \mu\text{s}$ 每次调用，恰好落在前面估算的区间；实例化路径的 0.06 ms 主要来自 `glFinish` 同步与一次 256 KiB 的矩阵上传。`glFinish` 在真实游戏里是性能杀手，这里只用于基准测试；正常帧循环应让 CPU 与 GPU 通过多帧流水并行，让驱动队列吸收提交延迟。256 KiB 实例矩阵每帧重传虽只占约 $0.012\text{ ms}$，但到 10 万级实例时，更推荐“静态实例缓冲 + UBO/SSBO 索引”或把变换放进着色器，避免实例数据成为新的带宽瓶颈。

## 切线空间：从 UV 导数解出 TBN

几何法线是平滑插值出来的，只能描述大尺度起伏；**法线贴图（Normal Map）**把每个像素的微表面法线编码进 RGB 纹理，让砖缝、皮革颗粒、划痕在几乎不增加几何的前提下参与光照。贴图存的不是世界空间法线，而是**切线空间（Tangent Space）**法线：以切线 $T$、副切线 $B$、几何法线 $N$ 为基，$(x,y,z)$ 分别对应沿 $T$、$B$、$N$ 的分量。因此贴图可随物体旋转、随 UV 平铺复用，不必为每个摆放方向重新烘焙。

如何求 $T$ 与 $B$？答案是**对 UV 求导**。设三角形顶点 $p_0, p_1, p_2$ 与纹理坐标 $(u_i, v_i)$，定义：

$$
E_1 = p_1 - p_0,\qquad E_2 = p_2 - p_0
$$

$$
\Delta u_1 = u_1 - u_0,\quad \Delta v_1 = v_1 - v_0,\qquad
\Delta u_2 = u_2 - u_0,\quad \Delta v_2 = v_2 - v_0
$$

沿 $T$ 走一个单位会让 $u$ 增加 $1$、沿 $B$ 走一个单位会让 $v$ 增加 $1$，因此 $E_1 = \Delta u_1 T + \Delta v_1 B$、$E_2 = \Delta u_2 T + \Delta v_2 B$。写成矩阵并求逆：

$$
\begin{bmatrix} E_{1x} & E_{2x} \\ E_{1y} & E_{2y} \\ E_{1z} & E_{2z} \end{bmatrix}
=
\begin{bmatrix} T_x & B_x \\ T_y & B_y \\ T_z & B_z \end{bmatrix}
\begin{bmatrix} \Delta u_1 & \Delta u_2 \\ \Delta v_1 & \Delta v_2 \end{bmatrix}
$$

$$
\implies\quad
\begin{bmatrix} T_x & B_x \\ T_y & B_y \\ T_z & B_z \end{bmatrix}
=
\frac{1}{\det}
\begin{bmatrix} E_{1x} & E_{2x} \\ E_{1y} & E_{2y} \\ E_{1z} & E_{2z} \end{bmatrix}
\begin{bmatrix} \Delta v_2 & -\Delta u_2 \\ -\Delta v_1 & \Delta u_1 \end{bmatrix},
\quad \det = \Delta u_1\Delta v_2 - \Delta u_2\Delta v_1
$$

展开后就是工程里最常见的两行公式：

$$
T = \frac{\Delta v_2 E_1 - \Delta v_1 E_2}{\det},\qquad
B = \frac{-\Delta u_2 E_1 + \Delta u_1 E_2}{\det}
$$

### 代入一组倾斜三角形手算

取 $p_0=(0,0,0)$、$p_1=(1,1,0)$、$p_2=(-1,1,0)$（一个朝向 $+z$ 的三角形），UV 为 $(0,0)$、$(1,0)$、$(0,1)$。则 $E_1=(1,1,0)$、$E_2=(-1,1,0)$，$\Delta u_1=1$、$\Delta v_1=0$、$\Delta u_2=0$、$\Delta v_2=1$，行列式 $\det = 1$。于是：

$$
T = (1,1,0) \;\Rightarrow\; \hat T = (0.7071,\ 0.7071,\ 0),\qquad
B = (-1,1,0) \;\Rightarrow\; \hat B = (-0.7071,\ 0.7071,\ 0)
$$

几何法线为 $\hat N = \operatorname{normalize}(E_1 \times E_2) = (0,0,1)$。验算：$T\cdot B = 0$，且 $\hat T \times \hat B = (0,0,1) = \hat N$，构成右手正交基。若法线贴图在此处采样到 $n_t = (0.6, 0, 0.8)$（已是单位向量），则世界空间法线为：

$$
n_w = 0.6\,\hat T + 0.8\,\hat N = (0.4243,\ 0.4243,\ 0.8)
$$

长度核对：$0.4243^2 + 0.4243^2 + 0.8^2 = 1.0$。若光源在正上方 $L=(0,0,1)$，几何法线给出 $N\cdot L=1$，扰动后的 $n_w\cdot L=0.8$——表面被“压暗”且高光方向偏转，这就是法线贴图注入细节的机制。

**手性（Handedness）**必须显式记录：并非所有 UV 都保证 $\hat T \times \hat B = \hat N$，镜像 UV 时公式结果可能与 $\hat N$ 反号，插值后三角形局部翻转，光照出现“接缝”。通用做法是把切线存成 `vec4`：先算 $B$，取 $s = \operatorname{sign}\!\big((N \times T)\cdot B\big)$，着色器中用 $B' = (N \times T)\cdot s$ 重建副切线；这样顶点间插值的是 $T$ 与 $s$，不会把方向不一致的 $B$ 平均坏。

> [!IMPORTANT]
> 法线贴图属于**线性数据**：它编码的是方向向量，不是人眼感知的颜色。上传时必须使用 `GL_RGB8` / `GL_RGBA8`（或 `GL_RG16` 等线性格式），**绝不能设为 `GL_SRGB8`**；否则硬件会在采样时做 sRGB 解码，法线分量被系统性扭曲，高光与阴影方向随之整体偏斜。同理，切线、副切线若由 CPU 计算后作为属性上传，也不应经过任何 Gamma 处理。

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

## 法线贴图解码、朝向与 TBN 变换

法线贴图用“编码法线”存储方向：把 $[-1,1]$ 的分量线性映射到 $[0,1]$，即 $\text{rgb} = 0.5\,n + 0.5$；解码时反向做 $n = 2\,\text{rgb} - 1$。平坦表面法线 $(0,0,1)$ 编码后是 $(0.5, 0.5, 1.0)$，即“法线蓝”；偏红、偏绿区域分别表示法线朝 $+T$、$+B$ 偏转。解码后必须归一化，因为 8 位量化与双线性过滤都会让长度偏离 $1$。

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

几个细节决定成败。第一，`TBN` 按**列**排布，`mat3(T,B,N)` 的三列就是三个基向量；误写成行向量等价于转置，法线会整体错乱。第二，点与切线用模型矩阵变换，法线用**法线矩阵**（左上 $3\times3$ 的逆转置）；非均匀缩放后 T、N 可能不再垂直，所以片段里还要重新正交化。第三，手性对镜像 UV 的模型尤其重要，漏掉 `vTangent.w` 会让背面与镜像区域出现光照接缝。第四，DirectX 资产绿通道相反：

```text
OpenGL 约定：+V 向上，G 分量增大 → 法线朝 +B（纹理坐标向上）
DirectX 约定：+V 向下，G 分量增大 → 法线朝 -B（纹理坐标向下）
修正方法：若贴图按 DirectX 烘焙，在解码后执行 n.y = -n.y（或 n.y *= -1.0）
```

> [!CAUTION]
> 绿通道搞反的典型症状是：光照方向“看着不对”却说不清哪里不对，凹凸感上下颠倒，移动光源时高光反向跳。排查时先用纯色法线贴图 $(0.5,0.5,1.0)$ 验证几何光照，再换带方向的测试贴图确认朝向。同样症状也可能来自把法线贴图误设成 sRGB 纹理——两项要一起检查。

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

合计每像素 $8+8+4+4+4 = 28\text{ B}$。$1920 \times 1080$ 下 G-Buffer 占用：

$$
1920 \times 1080 \times 28\text{ B} = 58{,}060{,}800\text{ B} \approx 55.37\text{ MiB}
$$

几何 Pass 写、光照 Pass 读，按 60 FPS 估算，仅 G-Buffer 的显存流量就约 $58{,}060{,}800 \times 2 \times 60 \approx 6.97\text{ GB/s}$；4K 下占用与带宽再乘 $4$，约 $221.5\text{ MiB}$ 与 $27.9\text{ GB/s}$。这就是移动端更偏向 Tile-Based Deferred（TBDR）或 Forward+ 的原因。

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

## 金属度-粗糙度 PBR 与 Cook-Torrance

前面几章的 Blinn-Phong 是经验模型：高光强度与指数全靠调试，金属与塑料的区别只能“看着调”。**基于物理的渲染（PBR）** 从辐射度量学出发，要求材质参数与 BRDF 满足能量守恒，使同一套材质在不同光照下都可信。

在一点处的**渲染方程**为：

$$
L_o(p,\omega_o) = \int_{\Omega} f_r(p,\omega_i,\omega_o)\, L_i(p,\omega_i)\, (n\cdot \omega_i)\, \mathrm{d}\omega_i
$$

其中 $L_i$ 是入射辐射度，$L_o$ 是出射辐射度，$f_r$ 是 BRDF（单位 $\text{sr}^{-1}$），$(n\cdot\omega_i)$ 是余弦项。直接光下积分退化为对光源求和：

$$
L_o = \sum_j f_r(l_j, v)\, L_i\, (n\cdot l_j)
$$

金属度-粗糙度工作流用两个参数描述材质：**金属度** $m\in[0,1]$ 表示导体占比，**粗糙度** $r\in[0,1]$ 表示微表面法线分布的宽度。电介质菲涅尔反射率固定在约 $0.04$；金属没有漫反射，反射率由反照率（基色）给出，基础反射率为：

$$
F_0 = \operatorname{mix}\!\big((0.04,0.04,0.04),\; \rho,\; m\big)
$$

其中 $\rho$ 是线性空间反照率。**Cook-Torrance** 把 BRDF 拆成漫反射与镜面反射两部分：

$$
f_r = k_d \frac{\rho}{\pi} + \frac{D(h)\,F(v,h)\,G(l,v,h)}{4\,(n\cdot l)\,(n\cdot v)}
$$

其中 $k_d = (1-F)(1-m)$ 是漫反射占比，$h = \operatorname{normalize}(v+l)$ 是半程向量。微观镜面项由三个函数组成：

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

先看粗糙度对镜面峰值的影响。当 $n\cdot h = 1$ 时，$D = 1/(\pi\alpha^2) = 1/(\pi r^4)$：

| 粗糙度 $r$ | $\alpha=r^2$ | $D(n\cdot h=1)$ | 视觉表现 |
| --- | --- | --- | --- |
| `0.1` | `0.01` | `3183.1` | 极锐利镜面 |
| `0.5` | `0.25` | `5.0929` | 柔和缎面 |
| `0.8` | `0.64` | `0.7772` | 粗糙塑料/石材 |
| `1.0` | `1.0` | `0.3183` | 完全漫散的高光 |

粗糙度从 $0.1$ 增到 $0.5$，峰值下降超过 $600$ 倍，能量被摊到更宽范围，这正是“越粗糙的高光越宽越暗”的数学解释。注意 $D$ 使用 $\alpha = r^2$，而 $k$ 使用 $r$ 本身；两处都平方或都不平方都会让高光形状与能量出错。

### 代入数值：电介质与金属的能量分配

取视线、光源、法线同向：$N=V=L=(0,0,1)$，故 $H=(0,0,1)$，四个点积均为 $1$。反照率 $\rho=(0.8,0.5,0.2)$，粗糙度 $r=0.5$，光源辐射度 $L_i=1$。

**先算电介质 $m=0$**：$F_0=(0.04,0.04,0.04)$，$F=(0.04,0.04,0.04)$，$D=5.0929$，$G=1$。镜面项：

$$
f_{\text{spec}} = \frac{D\,G\,F}{4} = \frac{5.0929 \times 0.04}{4} \approx 0.0509
$$

$k_d = (1-F)(1-m) = 0.96$，漫反射项：

$$
f_{\text{diff}} = 0.96 \times \frac{(0.8,0.5,0.2)}{\pi} \approx (0.2445,\ 0.1528,\ 0.0611)
$$

相加得 BRDF 与出射辐射度（$N\cdot L=1$）：

$$
L_o = f_{\text{diff}} + f_{\text{spec}} \approx (0.2954,\ 0.2037,\ 0.1121)
$$

**再算金属 $m=1$**：$F_0=\rho=(0.8,0.5,0.2)$，$k_d=0$，漫反射完全消失，镜面项变为 $F_0 \times 5.0929/4 = 1.2732\,F_0$：

$$
L_o = (1.0186,\ 0.6366,\ 0.2546)
$$

红、绿通道已超过 $1.0$，在 HDR 管线里这是合法值，最终交给第 7 章的 ACES/Reinhard 压回 $[0,1]$。电介质以漫反射为主、带少量白色高光；金属没有漫反射，高光被反照率染色且能量集中——这正是铜、金、铝“有颜色又反光”的原因。$N\cdot L=1$ 时 $L_o$ 大于 $0.2$ 并不违反能量守恒：守恒性是对半球积分而言，单方向的辐射度可以因 $D$ 的尖峰超过入射值。

```glsl
// pbr.frag —— 金属度-粗糙度 Cook-Torrance 直接光核心（方向光）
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

    // 5) 色调映射 + sRGB 编码（与第 7 章保持一致）
    color = color / (color + vec3(1.0));       // Reinhard，可换 ACES
    color = pow(color, vec3(1.0 / 2.2));
    FragColor = vec4(color, 1.0);
}
```

> [!TIP]
> 调试 PBR 时，先把法线贴图换成中性、`uMetallic` 设为 0、`uRoughness` 设为 0.5、只留一盏方向光，验证“白球”明暗；再依次打开法线、金属度、多光源与 IBL。优先检查：反照率是否解码成线性、粗糙度是否被误做 sRGB 解码、环境光是否漏乘 $k_d$、色调映射是否做了两次。PBR 的“塑料感”大多来自这些管线错误，而非 BRDF 公式本身。

## Split-Sum IBL 与后续学习地图

直接光只处理点光/方向光，真实环境是来自四面八方的复杂光照。**基于图像的照明（Image-Based Lighting，IBL）** 用 HDR 环境图提供全向入射光，Epic 的 **Split-Sum** 近似把积分拆成两项：

$$
\int_{\Omega} f_r(\omega_i,\omega_o)\,L_i(\omega_i)\,(n\cdot\omega_i)\,\mathrm{d}\omega_i
\approx
\underbrace{\left[\frac{1}{N}\sum_{k=1}^{N} L_i(\omega_k)\right]}_{\text{预滤波环境贴图}}
\cdot
\underbrace{\left[\int_{\Omega} f_r(\omega_i,\omega_o)\,(n\cdot\omega_i)\,\mathrm{d}\omega_i\right]}_{\text{BRDF 积分}}
$$

这样“材质 × 环境”的耦合积分被拆成两个可离线预计算的查表项，需要三件资产：

1. **辐照度贴图**：对环境图做余弦加权半球卷积，得到低频漫反射环境光，按法线方向采样；用 CubeMap 存储。
2. **预滤波环境贴图**：对镜面反射做重要性采样，按粗糙度分成若干 Mip 级别（如 5 级）；着色时用 `textureLod` 按粗糙度选层，再叠菲涅尔项。
3. **BRDF 积分 LUT**：预计算 $512 \times 512$ 二维纹理（常用 `GL_RG16F`），横轴 $n\cdot v$、纵轴粗糙度，两通道存菲涅尔缩放与偏移系数，使 $F_0$ 可在运行时任意代入。

反射方向 $R = \operatorname{reflect}(-V, N)$ 作为 CubeMap 方向；粗糙度越高、Mip 层级越高，环境越模糊。环境光合成：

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

把 `ambient` 加上直接光 `Lo`，再走色调映射与 Gamma，就得到带环境反射的完整 PBR 画面。生成侧：用 `stbi_loadf` 读入等距柱状投影 HDR，创建 `GL_RGB16F` 的 CubeMap 并渲染六面；写立方体着色器做辐照度卷积；按 Mip 层级预滤波，粗糙度取 `mip / (mipCount - 1)`；全屏 Quad 用 Hammersley 低差异序列采样 GGX 积分出 BRDF LUT。建议先让第 7 章 FBO 与本章直接光稳定，再升级 IBL。

**后续学习地图**可以按“先正确、再高效、后高级”的顺序推进：

- **夯实直接光**：多光源、点光衰减、能量守恒与材质校准；用 RenderDoc 抓帧检查每个 Pass 的输入输出。
- **补齐 IBL 与阴影**：辐照度、预滤波、BRDF LUT 三件套；再接入 PCF、级联阴影 CSM 与 SSAO。
- **管线升级**：HDR + Bloom（第 7 章）→ 延迟着色/Forward+ → TAA/后处理抗锯齿，理解多 Pass 顺序与带宽代价。
- **进阶方向**：Compute Shader 驱动的 GPU 剔除与间接绘制、GPU 粒子、体积光、屏幕空间反射，最终过渡到光线追踪与混合渲染。

> [!NOTE]
> 本章示例把材质参数与光照写成 uniform；生产工程通常把材质打包成纹理或 SSBO，用 `gl_InstanceID` 或实例属性索引，并按第 4 章的方式把法线、反照率、粗糙度/金属度贴图绑到不同纹理单元。无论结构怎么变，“线性空间计算、能量守恒、尽量延迟到可见像素再着色”这三条原则不变。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 所有实例叠在同一个位置 | 忘记 `glVertexAttribDivisor(loc, 1)`，实例矩阵被当成每顶点属性；或缓冲 stride 填错 | 在绑定实例 VAO 时设置 divisor；检查 `stride = sizeof(glm::mat4)` 与列偏移 `0/16/32/48`；确认 4 个 location 均已启用 |
| 复制 VAO 代码后普通绘制也错乱 | `glVertexAttribDivisor` 与 EBO 都保存在 VAO 中；把实例 VAO 当成普通 VAO 使用 | 普通路径与实例路径各建一个 VAO；切换前先 `glBindVertexArray`，再设置 divisor |
| 法线贴图光照方向整体错乱 | 法线贴图被上传为 `GL_SRGB8`；或 DirectX 绿通道未翻转；或 TBN 按行而不是按列排布 | 改用 `GL_RGB8`/`GL_RGBA8`；DirectX 贴图执行 `n.y = -n.y`；确认 `mat3(T,B,N)` 且单位化 |
| 法线贴图在镜像 UV 或非均匀缩放的模型上出现接缝 | 手性 `tangent.w` 丢失或未参与副切线重建；法线未用逆转置矩阵变换 | 用 `B = cross(N,T) * tangent.w`；法线用逆转置矩阵、切线用模型矩阵变换；插值后重新正交化 |
| 延迟着色后整个画面变黑或只有第一张附件有内容 | 几何 Pass 未调用 `glDrawBuffers` 声明多个颜色输出；或片段着色器缺少对应的 `layout(location=i) out` | 绑定 G-Buffer FBO 后调用 `glDrawBuffers(4, attachments)`；检查各附件尺寸与格式一致；确保深度测试开启 |
| 透明物体在延迟渲染中错误遮挡，或边缘出现黑边 | 透明物体也被写进 G-Buffer，而延迟路径没有排序与混合 | 透明物体留到光照 Pass 之后单独前向渲染；G-Buffer 只写不透明表面；必要时用模板或材质 ID 分流 |
| 金属看起来像塑料，或环境光发灰 | 金属度仍走漫反射；`kD` 未乘 `(1 - metallic)`；粗糙度被 sRGB 解码；或缺少 IBL | 检查 `F0 = mix(0.04, albedo, metallic)` 与 `kD = (1-F)(1-metallic)`；粗糙度/金属度用线性纹理；先用常数环境光验证，再接 IBL |

## 本章小结

- DrawCall 提交开销随物体数线性增长，实例化把 $N$ 次提交压成 1 次：顶点属性 `divisor = 0`、实例属性 `divisor = 1`，模型矩阵拆成 4 个 `vec4`；它省 CPU 时间，不减少顶点与像素计算。
- 切线空间由 UV 导数求得：$T = (\Delta v_2 E_1 - \Delta v_1 E_2)/\det$、$B = (-\Delta u_2 E_1 + \Delta u_1 E_2)/\det$；用 Gram-Schmidt 正交化并以 `tangent.w` 记录手性，法线贴图必须按线性数据上传。
- G-Buffer 以多渲染目标保存位置、法线、反照率、材质与自发光，把光照推迟到可见像素；代价是显存带宽、透明度与 MSAA 兼容性。
- Cook-Torrance BRDF 由 GGX 法线分布、Smith 几何项与 Schlick 菲涅尔构成；$F_0$ 在 $0.04$ 与反照率间按金属度插值，$k_d = (1-F)(1-m)$，粗糙度平方后进入 GGX。
- IBL 用 Split-Sum 把环境积分拆成预滤波环境贴图与 BRDF LUT，加上辐照度贴图组成三件套；实践中按“直接光 → IBL → 阴影/后处理 → 延迟/Forward+ → 进阶实时渲染”扩展。

至此，OpenGL 系列的核心渲染链路已经完整：从管线、缓冲、GLSL、纹理与 Gamma，到矩阵、光照、HDR/阴影，再到实例化、法线贴图与 PBR。真正的掌握来自亲手把片段拼成渲染器：先正确、再高效、后质感。

## 动手练习与思考题

1. **实例化预算**：某场景要绘制 $5000$ 个相同的小行星，每个实例上传一个 64 字节模型矩阵。若每次 `glDrawElements` 的 CPU 提交成本按 $2.5\ \mu\text{s}$ 估算，分别计算逐物体提交与实例化提交的 CPU 耗时；实例缓冲占多少内存？实例化后顶点着色器仍执行多少次（每个小行星 36 个顶点）？

<details>
<summary>参考答案与解题思路</summary>

逐物体提交：$5000 \times 2.5\ \mu\text{s} = 12.5\text{ ms}$，已逼近 60 FPS 的 $16.67\text{ ms}$ 整帧预算，留给物理、UI 与后处理的空间极少。

实例化提交：仅 1 次绘制，提交约 $2.5\ \mu\text{s}$；实例缓冲为

$$
5000 \times 64 = 320{,}000\text{ B} = 312.5\text{ KiB}
$$

按 $22\text{ GB/s}$ 估算上传约 $0.0145\text{ ms}$，总计约 $\mathbf{0.017\text{ ms}}$，相对逐物体路径约快 $700$ 倍。

但顶点着色器仍要逐实例逐顶点执行，总调用次数为

$$
5000 \times 36 = 180{,}000
$$

即 18 万次顶点着色。所以如果顶点着色本身很重（如骨骼动画或曲面细分），瓶颈会转移回 GPU，需要进一步用 LOD 或把变换预计算到缓冲。

</details>

2. **TBN 手算**：已知三角形 $p_0=(0,0,0)$、$p_1=(1,1,0)$、$p_2=(-1,1,0)$，UV 为 $(0,0)$、$(1,0)$、$(0,1)$。求单位切线 $\hat T$、副切线 $\hat B$ 与几何法线 $\hat N$；若法线贴图采样到 $n_t=(0.6,0,0.8)$，求世界空间法线，并计算它与正上方光源 $L=(0,0,1)$ 的点积。

<details>
<summary>参考答案与解题思路</summary>

先求边与 UV 差：

$$
E_1 = (1,1,0),\quad E_2 = (-1,1,0),\quad \Delta u_1=1,\ \Delta v_1=0,\ \Delta u_2=0,\ \Delta v_2=1
$$

行列式 $\det = 1 \times 1 - 0 \times 0 = 1$，于是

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

3. **Cook-Torrance 手算**：取 $N=V=L=(0,0,1)$、粗糙度 $r=0.5$、反照率 $\rho=(0.8,0.5,0.2)$、光源辐射度 $L_i=1$。分别计算金属度 $m=0$ 与 $m=1$ 时的 $D$、$G$、$F$、镜面项、漫反射项与出射辐射度 $L_o$。

<details>
<summary>参考答案与解题思路</summary>

$N=V=L=(0,0,1)$ 时 $H=(0,0,1)$，$N\cdot H=N\cdot L=N\cdot V=V\cdot H=1$。粗糙度 $r=0.5$ 给出 $\alpha=0.25$、$\alpha^2=0.0625$：

$$
D = \frac{\alpha^2}{\pi\left[(\alpha^2-1)+1\right]^2} = \frac{1}{\pi\alpha^2} = \frac{1}{\pi\times0.0625}\approx 5.0929
$$

$k=(0.5+1)^2/8=0.28125$，$G_1(1)=1/(1\times(1-0.28125)+0.28125)=1$，故 $G=1$。

**电介质 $m=0$**：$F_0=0.04$，$F=0.04$，镜面项

$$
f_{\text{spec}} = \frac{5.0929\times1\times0.04}{4}\approx 0.0509
$$

$k_d=0.96$，漫反射项 $0.96\times(0.8,0.5,0.2)/\pi\approx(0.2445,0.1528,0.0611)$。因此

$$
L_o \approx (0.2954,\ 0.2037,\ 0.1121)
$$

**金属 $m=1$**：$F_0=\rho$，$k_d=0$，镜面项为 $1.2732\,\rho$：

$$
L_o \approx (1.0186,\ 0.6366,\ 0.2546)
$$

金属把入射光全部转入镜面反射且高光被基色染色，红、绿通道超过 1，需交给 HDR 映射；电介质约 $96\%$ 能量进入漫反射，高光为白色（$F_0=0.04$）。

</details>

4. **G-Buffer 显存与带宽**：采用本章的 G-Buffer 布局（两张 `RGBA16F`、两张 `RGBA8`、一个 32 位深度附件）。求 $1920 \times 1080$ 下的显存占用；若几何 Pass 写一遍、光照 Pass 读一遍，60 FPS 时 G-Buffer 的显存带宽是多少？换到 $3840 \times 2160$ 呢？

<details>
<summary>参考答案与解题思路</summary>

每像素字节数：

$$
8 + 8 + 4 + 4 + 4 = 28\text{ B}
$$

$1920 \times 1080$ 共 $2{,}073{,}600$ 像素，显存占用为

$$
2{,}073{,}600 \times 28 = 58{,}060{,}800\text{ B} \approx \mathbf{55.37\text{ MiB}}
$$

几何 Pass 写、光照 Pass 读，每帧流量约 $58{,}060{,}800 \times 2 = 116{,}121{,}600\text{ B}$；60 FPS 下：

$$
116{,}121{,}600 \times 60 \approx 6.97 \times 10^{9}\text{ B/s} \approx \mathbf{6.97\text{ GB/s}}
$$

换成 4K 后像素数变为 $4$ 倍，显存占用约 $221.5\text{ MiB}$，带宽需求约 $27.9\text{ GB/s}$。这还没算阴影与法线贴图采样、纹理过滤与后处理流量。对移动/集成 GPU 这已相当可观；这也是高分辨率下延迟渲染必须精简 G-Buffer 格式（如用 `GL_R11F_G11F_B10F` 代替 `RGBA16F`）或改用 Forward+/Tile-Based 的根本原因。

</details>
