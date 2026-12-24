---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 7
series_title: OpenGL
tags: [OpenGL, 图形编程, 着色器, PBR]
title: OpenGL 07 · 帧缓冲 FBO、HDR Bloom 与阴影映射
summary: 用程序员视角拆解离屏 FBO、HDR 色调映射、乒乓 Bloom 与阴影映射：能搭后处理链、会调曝光与阴影偏置、能按症状排错，附完整 C++/GLSL、调试命令与面试速查。
---

## 本章目标与前置知识

前几章我们已经能让物体拥有纹理、高光与多光源着色，但所有结果都直接写进窗口的默认帧缓冲。这会带来三重天花板：默认帧缓冲只有 8 位且写入时钳制到 `[0, 1]`，太阳直射处高达几十的亮度被压成纯白；它不能被着色器采样，画面无法作为下一轮计算的输入，模糊、泛光、色调映射都无从谈起；片段着色器也不知道“从光源看过去有没有东西挡在前面”，因此画不出阴影。

真实渲染器于是把帧拆成多 Pass 流水线：先从光源视角写一张深度阴影贴图，再从摄像机视角把场景画进浮点 HDR 帧缓冲，接着提取亮部、乒乓高斯模糊得到 Bloom，最后把场景与泛光相加、色调映射并编码回默认帧缓冲。串起这条链的核心对象就是**帧缓冲对象（Framebuffer Object，FBO）**。学完本章，你应当能够：

- 区分默认帧缓冲与离屏 FBO，创建颜色纹理、深度 RBO 与深度纹理附件，并用 `glCheckFramebufferStatus` 定位不完整原因。
- 用屏幕空间全屏三角形实现后处理，写出 3×3 锐化核与可分离高斯核，并说清 9×9 卷积为什么能从 81 次采样降到 18 次。
- 实现 Reinhard 与 ACES 色调映射，知道 HDR、曝光、色调映射、Gamma 的正确顺序，能一眼看出“双重编码”导致的发灰。
- 搭建“亮部提取 → 半分辨率乒乓高斯 → 线性合成”的 Bloom 流水线，理解为什么不能读写同一张纹理。
- 用光源视角深度贴图实现方向光阴影，理解 Shadow Acne 与 Peter Panning 的成因，写出斜率缩放偏置与 3×3 PCF。
- 建立固定的排错顺序：FBO 不完整、全黑、边缘错色、Bloom 黑块、阴影条纹、阴影悬浮，各自该先看哪一项。

**前置知识**：第 2 章的 VAO/VBO 与矩形绘制、第 3 章的着色器与 UBO、第 4 章的 sRGB 线性工作流、前几章的观察/投影矩阵与 Blinn-Phong 光照模型。如果只想先把画面做出来，可以先把“数学推导”折叠块全部跳过，只读每节结论与代码。

## 程序员视角：这章用在哪

这一章对应的是“渲染管线后半段”的岗位能力：游戏客户端、引擎渲染组、影视后期、三维可视化、数字孪生、相机/手机影像管线、全景与直播播放器，都会遇到 FBO、HDR、Bloom、阴影这些词。技术栈上，C++ 侧是 OpenGL FBO + GLSL；Unity 里对应 `RenderTexture`、URP 的 `RenderPass` 与 Volume 后处理；Unreal 里是 Scene Capture、Post Process Volume 与 Shadow Map；three.js 里是 `WebGLRenderTarget`、`EffectComposer`、`UnrealBloomPass` 和 `PCFSoftShadowMap`。名字不同，骨架都是“先渲染到纹理，再采样合成”。

“不做算法工程师，学卷积和深度分布干嘛？”因为调参和排错全靠这些直觉：Bloom 半径太大就糊、太小没光晕，本质是高斯核与分辨率；HDR 高光一片白，要么没进浮点缓冲、要么色调映射顺序错了；阴影出现条纹或悬浮，本质是纹素覆盖范围与偏置的权衡；后处理边缘拉出对侧颜色，是纹理寻址没设成 clamp。你不需要手推高斯积分，但必须知道“核越大越慢、可分离、半分辨率更省、核权重归一化才不改变整体亮度”，也要能在抓帧里看懂一个 FBO 的附件格式与尺寸。真正该跳过的是公式推导与逐项代数；面试和实战更常问“为什么这么设计、坏了怎么查”。

- 做游戏客户端：重点掌握 FBO 生命周期、HDR + Bloom 的 Pass 顺序、阴影偏置与 PCF；这些直接决定画面观感和帧率。
- 做影视/相机管线：重点在浮点精度、曝光、色调映射曲线与色彩管理，阴影可以后补。
- 做数据可视化/数字孪生：Bloom 常是加分项，先把离屏渲染、抗锯齿和阴影稳定做对。
- 做移动端：优先关注半分辨率、带宽、RBO 与 MSAA 的取舍，谨慎使用高分辨率浮点附件。
- 面试：FBO 附件类型、乒乓为什么必要、HDR 与 Gamma 的顺序、PCF 与偏置、Acne/Peter Panning 是高频题。

## 离屏渲染：FBO 附件、RBO 与完整性检查

窗口系统创建上下文时会顺带分配**默认帧缓冲（Default Framebuffer，对象 ID 为 0）**，它包含颜色、深度和模板存储，可被 `glClear` 与绘制调用写入，却是一个“只能看、不能碰”的黑盒：颜色附件通常为 8 位归一化格式，大于 1.0 的分量被静默钳制；它不能被绑定为纹理采样；每帧 `glfwSwapBuffers` 后旧内容就被覆盖，没有中间画面可复用。

**FBO 不拥有任何像素存储**，它只是一张“附件插槽表”，把纹理或渲染缓冲挂到固定挂载点，把渲染结果导向可复用的 GPU 资源。主要挂载点如下：

| 挂载点 | 可挂载的对象 | 典型用途 |
| --- | --- | --- |
| `GL_COLOR_ATTACHMENT0` | 2D 纹理、RBO、CubeMap 面 | 场景颜色、Bloom 中间纹理、G-Buffer 反照率 |
| `GL_COLOR_ATTACHMENT1..15` | 同上（需 `glDrawBuffers` 声明） | 多渲染目标（MRT），延迟着色一次写多张图 |
| `GL_DEPTH_ATTACHMENT` | 深度纹理或深度 RBO | 深度测试；深度纹理还可供阴影/SSAO 采样 |
| `GL_STENCIL_ATTACHMENT` | 模板纹理或 RBO | 模板测试、轮廓描边 |
| `GL_DEPTH_STENCIL_ATTACHMENT` | `GL_DEPTH24_STENCIL8` 纹理或 RBO | 同时需要深度与模板时更省一个附件 |

### 纹理附件与渲染缓冲（RBO）怎么选

初学者常纠结“深度挂纹理还是 RBO”。一句话：**纹理附件留给着色器读，RBO 只给光栅化硬件写。**

- **纹理附件**：`glFramebufferTexture2D` 挂载，可被后续 Pass 采样，是后处理链路的必需品。
- **渲染缓冲（RBO）**：`glFramebufferRenderbuffer` 挂载，**不可采样**，驱动可自由优化布局。深度与模板只需“写进去、做比较”，用 RBO 最省事；只有需要把深度拿来算 SSAO 或做阴影时，才换成深度纹理。

以 1920×1080 为例粗略算一笔账：`GL_RGBA16F` 颜色纹理每像素 8 字节，约 15.82 MiB；`GL_DEPTH_COMPONENT24` 实际按 32 位存储，约 7.91 MiB。一个 HDR 场景 FBO 就吃掉了约 23.7 MiB，再叠加半分辨率 Bloom 与 2048×2048 阴影贴图，显存必须提前算账。移动端尤其要注意：4K 下这些数字直接乘 4。

### 完整性检查与分辨率变化

FBO 的挂载是“延迟生效”的：调用 `glFramebufferTexture2D` 时驱动只记录关系，绑定时才验证。**所有附件宽高必须完全一致**，且至少有一个颜色或深度/模板附件；浮点格式还必须是可渲染格式。检查方式如下：

```cpp
// HdrTarget 与两份辅助函数（依赖 <iostream>、<glad/glad.h> 与第 3 章的 Shader 封装）
struct HdrTarget {
    GLuint fbo = 0, colorTex = 0, depthRbo = 0;
    int width = 0, height = 0;

    void bind() const {
        glBindFramebuffer(GL_FRAMEBUFFER, fbo);
        glViewport(0, 0, width, height);
    }
};

static void destroyTarget(HdrTarget& t) {
    if (t.depthRbo) glDeleteRenderbuffers(1, &t.depthRbo);
    if (t.colorTex) glDeleteTextures(1, &t.colorTex);
    if (t.fbo) glDeleteFramebuffers(1, &t.fbo);
    t = {};
}

static HdrTarget createHdrTarget(int width, int height) {
    HdrTarget t; t.width = width; t.height = height;
    glGenFramebuffers(1, &t.fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, t.fbo);

    // 1) 颜色附件：RGBA16F 浮点纹理，供后处理采样
    glGenTextures(1, &t.colorTex);
    glBindTexture(GL_TEXTURE_2D, t.colorTex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA16F, width, height, 0,
                 GL_RGBA, GL_FLOAT, nullptr);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
                           GL_TEXTURE_2D, t.colorTex, 0);

    // 2) 深度附件：RBO，不需要被采样
    glGenRenderbuffers(1, &t.depthRbo);
    glBindRenderbuffer(GL_RENDERBUFFER, t.depthRbo);
    glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH_COMPONENT24, width, height);
    glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT,
                              GL_RENDERBUFFER, t.depthRbo);

    // 3) 完整性检查：不完整时立即打印十六进制状态码
    const GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    if (status != GL_FRAMEBUFFER_COMPLETE) {
        std::cerr << "[FBO] incomplete, status = 0x" << std::hex << status
                  << std::dec << " (" << width << "x" << height << ")\n";
    } else {
        std::cout << "[FBO] " << width << "x" << height
                  << " complete (RGBA16F + D24)\n";
    }
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    return t;
}
```

```svg
<!-- caption: 图 7-1：默认帧缓冲、离屏 HDR FBO 与阴影 FBO 的附件结构对比 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">FBO 是附件容器：默认帧缓冲、离屏 HDR 目标与阴影深度目标</text>

  <!-- Panel A: default framebuffer -->
  <rect x="24" y="44" width="196" height="256" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="122" y="66" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">默认帧缓冲 FBO 0</text>
  <rect x="38" y="80" width="168" height="54" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="122" y="100" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">颜色附件</text>
  <text x="122" y="118" text-anchor="middle" font-size="10" fill="var(--svg-muted)">8-bit UNORM · 写入钳制 [0,1]</text>
  <rect x="38" y="142" width="168" height="46" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="122" y="161" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">深度 / 模板附件</text>
  <text x="122" y="178" text-anchor="middle" font-size="10" fill="var(--svg-muted)">随窗口自动分配</text>
  <text x="38" y="210" font-size="10" fill="var(--svg-muted)">· 由窗口系统创建与销毁</text>
  <text x="38" y="230" font-size="10" fill="var(--svg-muted)">· 不能直接作为纹理采样</text>
  <text x="38" y="250" font-size="10" fill="var(--svg-muted)">· 每帧 SwapBuffers 呈现</text>
  <text x="38" y="270" font-size="10" fill="var(--svg-muted)">· 只有 8-bit，HDR 被钳掉</text>

  <!-- Panel B: offscreen HDR FBO -->
  <rect x="250" y="44" width="300" height="256" rx="8" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="400" y="66" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-accent)">离屏 FBO：附件容器（可采样）</text>
  <rect x="266" y="80" width="268" height="56" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="400" y="100" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--svg-ink)">GL_COLOR_ATTACHMENT0 → sceneTex</text>
  <text x="400" y="119" text-anchor="middle" font-size="10" fill="var(--svg-accent)">GL_RGBA16F · 线性 HDR · 可采样</text>
  <rect x="266" y="146" width="268" height="56" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="400" y="166" text-anchor="middle" font-size="10.2" font-weight="700" fill="var(--svg-ink)">GL_DEPTH_ATTACHMENT → depthRBO</text>
  <text x="400" y="185" text-anchor="middle" font-size="10" fill="var(--svg-teal)">GL_DEPTH_COMPONENT24 · 仅深度测试</text>
  <rect x="266" y="212" width="268" height="46" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="400" y="231" text-anchor="middle" font-size="10.2" fill="var(--svg-ink)">可选：GL_COLOR_ATTACHMENT1..3</text>
  <text x="400" y="248" text-anchor="middle" font-size="10" fill="var(--svg-muted)">MRT 多渲染目标 / G-Buffer</text>
  <text x="400" y="280" text-anchor="middle" font-size="10" fill="var(--svg-muted)">glCheckFramebufferStatus() == COMPLETE</text>

  <!-- Panel C: shadow FBO -->
  <rect x="580" y="44" width="196" height="256" rx="8" fill="var(--svg-surface)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="678" y="66" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-amber)">阴影 FBO：只写深度</text>
  <rect x="594" y="80" width="168" height="66" rx="5" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="678" y="100" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-ink)">GL_DEPTH_ATTACHMENT</text>
  <text x="678" y="117" text-anchor="middle" font-size="10" fill="var(--svg-ink)">shadowTex (DEPTH24)</text>
  <text x="678" y="135" text-anchor="middle" font-size="10" fill="var(--svg-amber)">NEAREST / CLAMP_TO_BORDER</text>
  <rect x="594" y="154" width="168" height="34" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="678" y="176" text-anchor="middle" font-size="10" fill="var(--svg-ink)">glDrawBuffer(GL_NONE)</text>
  <rect x="594" y="196" width="168" height="34" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="678" y="218" text-anchor="middle" font-size="10" fill="var(--svg-ink)">glReadBuffer(GL_NONE)</text>
  <text x="594" y="254" font-size="10" fill="var(--svg-muted)">· 只写深度，不写颜色</text>
  <text x="594" y="273" font-size="10" fill="var(--svg-muted)">· 主 Pass 采样比较深度</text>
  <text x="594" y="292" font-size="10" fill="var(--svg-muted)">· 视锥外 border = 1.0</text>

  <!-- Bottom order strip -->
  <rect x="24" y="314" width="752" height="30" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="334" text-anchor="middle" font-size="10" fill="var(--svg-ink)">渲染顺序：① 阴影 Pass 写 C → ② 主 Pass 写 B 并采样 C → ③ 最终合成 / 色调映射写回 A</text>
</svg>
```

> [!IMPORTANT]
> 切换到 FBO 后，**视口不会自动跟着变**。`glViewport` 只在窗口尺寸变化时由你设置过，绑定 FBO 之后必须显式把它设为附件尺寸，否则画面会被缩在左下角或裁掉。同理，`glClearColor` 写入的是**线性值**，清屏时应当用类似 `(0.02, 0.03, 0.05, 1.0)` 的 HDR 线性色，而不是经过 Gamma 编码的显示色。

<details>
<summary>数学推导（可选看）：附件显存与每帧带宽如何估算</summary>

#### 单附件占用

以 $1920 \times 1080$ 为例，`GL_RGBA16F` 颜色纹理每像素 4 个半精度浮点，共 8 字节：

$$
1920 \times 1080 \times 8\text{ B} = 16{,}588{,}800\text{ B} = 15.82\text{ MiB}
$$

`GL_DEPTH_COMPONENT24` 实际按 32 位存储：

$$
1920 \times 1080 \times 4 = 8{,}294{,}400\text{ B} = 7.91\text{ MiB}
$$

一个 HDR 场景 FBO 合计约 $23.73\text{ MiB}$。半分辨率 Bloom 两张 `RGBA16F`：每张 $960 \times 540 \times 8 = 4.15\text{ MB}$，两张约 $7.91\text{ MiB}$。2048×2048 深度贴图：$2048^2 \times 4 = 16\text{ MiB}$。

#### 每帧带宽

若场景颜色附件每帧写一次、读一次，带宽为：

$$
16{,}588{,}800 \times 2 \times 60 \approx 1.99\text{ GB/s}
$$

这还没算深度、Bloom 多次乒乓、阴影 Pass 与纹理采样。4K 下像素数乘 4，任何全屏 Pass 的带宽都随之乘 4；这也是移动端偏好半分辨率后处理与紧凑格式（如 `R11G11B10F`）的原因。显存预算应在设计 FBO 布局时一次算清，而不是等运行时 OOM 再回头砍。

</details>

## 后处理卷积核与屏幕空间四边形

中间画面一旦成为纹理，后处理就水到渠成：用全屏三角形对每个输出像素采样输入纹理的邻域并加权求和。关键约定是顶点着色器**不乘任何模型、观察、投影矩阵**，直接输出 NDC。

比起四个顶点拼两个三角形，更优雅的是只传一个**覆盖全屏的大三角形**：`(-1,-1)`、`(3,-1)`、`(-1,3)` 一定包住整个 `[-1,1]²` 裁剪面，且没有对角线接缝。配合 `gl_VertexID` 连顶点缓冲都可以省掉（Core Profile 仍要求绑定一个非空 VAO）：

```glsl
// fullscreen.vert —— 无需顶点缓冲，glDrawArrays(GL_TRIANGLES, 0, 3) 即可
#version 330 core
out vec2 vUV;
void main() {
    // 0 → (0,0), 1 → (2,0), 2 → (0,2)，映射到 NDC 为 (-1,-1),(3,-1),(-1,3)
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    vUV = p;
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
```

后处理的本质是**二维离散卷积**：输出像素等于输入像素邻域的加权和。核的元素之和决定亮度守恒：和为 1 是模糊或锐化，和为 0 是边缘检测器。常见的三个 3×3 核分别对应均值模糊、锐化与拉普拉斯边缘检测，公式与数值算例放在折叠块里；主流程先记住工程结论：**锐化=中心加权减去邻域，容易产生过冲白边；在 8 位 LDR 上做后处理时，超过 1.0 的部分会被钳制**。

代入具体数值感受一下：中心像素 0.50，上下左右邻居 0.40，四个对角邻居 0.20，用 `5×中心 - 四邻` 的锐化核计算，输出为 `2.50 - 1.60 = 0.90`，中心被抬亮，平坦区域几乎不变，边缘对比度被拉开。若输入是 8-bit LDR 且中心本就是 0.9，结果会超过 1.0 并在写入时被钳制——这正是锐化容易产生“过冲白边”的原因。后处理纹理通常用 `GL_CLAMP_TO_EDGE`，避免边缘采到对侧像素。

还要留意**纹素尺寸**：`textureSize(uImage, 0)` 返回 `ivec2`，偏移一个像素应写 `1.0 / vec2(textureSize(uImage, 0))`，不要假设 `1/1024`。若纹理过滤设为 `GL_LINEAR`，每次采样会读到四个纹素的混合；要做严格离散卷积，可在后处理纹理上设 `GL_NEAREST`，或明确接受双线性带来的平滑。

```glsl
// sharpen.frag —— 3×3 锐化核示例（uImage 使用 GL_CLAMP_TO_EDGE）
#version 330 core
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uImage;
uniform vec2 uTexel; // 1.0 / textureSize(uImage, 0)

void main() {
    vec3 sum = texture(uImage, vUV).rgb * 5.0;
    sum -= texture(uImage, vUV + vec2(uTexel.x, 0.0)).rgb;
    sum -= texture(uImage, vUV - vec2(uTexel.x, 0.0)).rgb;
    sum -= texture(uImage, vUV + vec2(0.0, uTexel.y)).rgb;
    sum -= texture(uImage, vUV - vec2(0.0, uTexel.y)).rgb;
    FragColor = vec4(max(sum, vec3(0.0)), 1.0);
}
```

<details>
<summary>数学推导（可选看）：二维离散卷积、3×3 核与锐化算例</summary>

#### 离散卷积

设输入图像为 $I(x,y)$，核为 $K(i,j)$，输出为：

$$
I'(x,y) = \sum_{i=-k}^{k}\sum_{j=-k}^{k} K(i,j)\, I(x+i, y+j)
$$

核的元素之和决定亮度守恒：和为 $1$ 是模糊或锐化，和为 $0$ 是边缘检测器。三个典型核：

$$
K_{\text{blur}} = \frac{1}{9}\begin{bmatrix} 1 & 1 & 1 \\ 1 & 1 & 1 \\ 1 & 1 & 1 \end{bmatrix}, \qquad
K_{\text{sharp}} = \begin{bmatrix} 0 & -1 & 0 \\ -1 & 5 & -1 \\ 0 & -1 & 0 \end{bmatrix}, \qquad
K_{\text{edge}} = \begin{bmatrix} -1 & -1 & -1 \\ -1 & 8 & -1 \\ -1 & -1 & -1 \end{bmatrix}
$$

#### 锐化算例

取中心 $I(x,y)=0.50$，上下左右四个邻居 $0.40$，四个对角邻居 $0.20$。按 $K_{\text{sharp}}$：

$$
I'(x,y) = 5 \times 0.50 - 4 \times 0.40 = 2.50 - 1.60 = 0.90
$$

对角邻居的权重为 $0$，不参与。中心被抬亮，平坦区域几乎不变。8-bit 纹理在 0.9 附近再做锐化就容易超过 1.0 并被钳制，所以锐化通常最后做，或配合 HDR 缓冲与色调映射。

#### 边界与采样

卷积在边界处需要越界采样。`GL_CLAMP_TO_EDGE` 把边界像素复制到外侧，避免对侧颜色渗入；`GL_REPEAT` 则会让左边缘与右边缘互相“借色”，在模糊时尤其明显。若纹理过滤为 `GL_LINEAR`，一次 `texture()` 实际是 2×2 双线性混合，等价于额外做了一次小核平滑；做严格卷积时应设 `GL_NEAREST` 或用纹素中心对齐。

</details>

## HDR 浮点帧缓冲与色调映射

正午雪地反射亮度可达 $10^4 \sim 10^5\text{ cd/m}^2$，夜晚暗部只有约 $10^{-3}\text{ cd/m}^2$，动态范围横跨八个数量级；8 位归一化帧缓冲只能表达 `[0,1]` 内 256 个级别，既装不下高光，也撑不起暗部精度。**HDR 渲染**让着色全程在线性空间用浮点计算，把大于 1.0 的辐射度原样存入 `GL_RGBA16F`，最后在**唯一一次输出环节**压缩到 `[0,1]` 并做 Gamma 编码。

为什么用 16 位半精度而非 32 位？`GL_RGBA16F` 每通道 1 位符号、5 位指数、10 位尾数，最大可表示 65504，相对精度约 0.1%，显存却只有 `RGBA32F` 的一半。更老的 GL 2.x 或 ES 环境可能还需 `GL_ARB_color_buffer_float` 等扩展才能渲染到浮点纹理；桌面 4.3 Core 已保证 `RGBA16F` 可渲染，本章仍用 `glCheckFramebufferStatus` 兜底。

### 曝光与三条色调映射曲线

从 HDR 到 LDR 的映射称为**色调映射（Tone Mapping）**。先乘曝光系数 E 再送入曲线，相当于摄影里的曝光补偿。最简单的 Reinhard 曲线把 `[0,∞)` 平滑压到 `[0,1)`：

$$
L_d = \frac{L}{1+L}
$$

它连续、单调、无需参数，但高光压得太平、亮部灰闷。若存在白色参考 `L_white`，可用扩展 Reinhard；电影与游戏引擎最常用的则是 **ACES 电影级色调映射**。完整的 ACES RRT+ODT 需要一长串矩阵与分段函数；Narkowicz 的单通道拟合式在工业界流传极广：

$$
f(x) = \frac{x\,(2.51x + 0.03)}{x\,(2.43x + 0.59) + 0.14}
$$

它自带 S 形对比度：暗部被轻轻抬起，中间调向外扩张，高光平滑收束。下表用同一组线性亮度对比两条曲线：

| 场景亮度 L | Reinhard L/(1+L) | ACES 拟合 f(L) | 观感差异 |
| --- | --- | --- | --- |
| 0.18 | 0.1525 | 0.2670 | 中灰更亮、对比更强 |
| 0.50 | 0.3333 | 0.6163 | 中间调被抬升 |
| 1.00 | 0.5000 | 0.8038 | 高光保留更多层次 |
| 2.00 | 0.6667 | 0.9149 | 高光层次明显更多 |
| 4.00 | 0.8000 | 0.9734 | 逼近纯白但仍有渐变 |
| 10.00 | 0.9091 | 1.0091 | 拟合式略超 1，需 clamp |

注意这个拟合式在 `x=10` 时算出 1.0091，故着色器中必须 `clamp(aces, 0.0, 1.0)`；对极端 HDR 值它还会略微越界。Reinhard 扩展与 Uncharted 2 曲线也能保住更多中间调，不必死记某一条。**面试时能说出“Reinhard 简单但平、ACES 有 S 形对比但需要 clamp、实际项目常用拟合式”就够了**，公式本身可以演算，但不必背系数。

曝光系数手动调节时，先让中间调材质（物理反射率约 0.18）落在期望的屏幕亮度附近；自动曝光则对画面亮度降采样、取对数平均再反推 E，近似“眼睛适应明暗”。无论如何，**色调映射必须发生在 Gamma 编码之前**，否则曲线输入就不是线性亮度。

```glsl
// 最终合成 Pass 中完成：线性 HDR → 色调映射 → sRGB 编码
uniform float uExposure;

vec3 toneMapReinhard(vec3 hdr) {
    vec3 L = hdr * uExposure;
    return L / (1.0 + L);
}

vec3 toneMapACES(vec3 x) {
    const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 linearToSRGB(vec3 c) {
    // 与第 4 章的分段 sRGB 定义一致；此处用 2.2 近似
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
}

// 用法：vec3 mapped = linearToSRGB(toneMapACES(sceneColor + bloom * uBloomStrength));
```

> [!NOTE]
> 第 4 章我们开启 `GL_FRAMEBUFFER_SRGB` 让硬件自动编码；本章示例改在最终着色器手动 `linearToSRGB`，因此必须保持该状态**关闭**，否则双重编码发灰。偏好硬件编码的话，删掉 `linearToSRGB` 调用、请求 sRGB 窗口并启用 `GL_FRAMEBUFFER_SRGB` 即可，二选一。渲染进 `GL_RGBA16F` 的 HDR FBO 时该状态本就不生效，因为它只影响 sRGB 格式附件。

<details>
<summary>数学推导（可选看）：扩展 Reinhard、ACES 拟合与数值对照</summary>

#### 扩展 Reinhard

若存在白色参考 $L_{\text{white}}$，扩展 Reinhard 为：

$$
L_d = \frac{L\left(1+\dfrac{L}{L_{\text{white}}^2}\right)}{1+L}
$$

当 $L=L_{\text{white}}$ 时输出恰为 1，适合把场景中最亮的光源映射到纯白；$L_{\text{white}}$ 越小白得越快，但高光层次越少。

#### ACES 拟合的逐通道数值

以线性值 $(6.0,2.0,0.5)$ 曝光 0.5 为例，曝光后为 $(3.0,1.0,0.25)$。Reinhard 逐通道 $(3/4,\;1/2,\;0.25/1.25)=(0.7500,0.5000,0.2000)$；ACES 逐通道：

$$
f(3)=\frac{3\times 7.56}{3\times 7.88+0.14}\approx0.9537,\quad
f(1)=\frac{2.54}{3.16}\approx0.8038,\quad
f(0.25)=\frac{0.1644}{0.4394}\approx0.3741
$$

再做 $2.2$ Gamma 编码：Reinhard 红通道 $0.75^{0.4545}\approx0.8774$，ACES 红通道 $0.9537^{0.4545}\approx0.9787$；ACES 绿通道约 $0.9055$，蓝通道约 $0.6396$。ACES 把 3.0 的高光保留成接近 0.98 的亮红，而 Reinhard 只有 0.88。选择哪条曲线取决于影调风格：写实场景常用 ACES 或更完整的 ACES RRT+ODT 拟合，风格化场景可回到 Reinhard 或 Uncharted 2。

#### 白点与曝光

若物理正确渲染，中间调 0.18 的灰卡应让目标屏幕值落在约 0.18（线性）；考虑 sRGB 编码后显示约 0.5。手动曝光时把 E 调到“灰卡看起来是灰的”，再用 ACES 曲线处理高光；自动曝光对场景亮度取对数平均，再根据目标中灰反推 $E$。注意先曝光后色调映射的顺序不能颠倒。

</details>

## 高斯模糊与乒乓 Bloom

**Bloom（泛光）**模拟镜头与视网膜的散射：极亮像素把能量“溢出”到周围，让霓虹灯、太阳、金属高光出现柔和光晕。实现分四步：提取亮部、模糊、与原场景线性相加、统一色调映射。二维高斯核直接做需要 `(2r+1)²` 次采样，而高斯函数可分离，于是可以拆成水平、垂直两次一维卷积。取 9×9 核为例：直接采样 81 次，拆成两次一维后只有 18 次，约 4.5 倍加速，核越大收益越夸张。

具体到本章的五抽头核：`σ=1`、半径 2，归一化后权重为 `0.40262`、`0.24420`、`0.05449`，三者满足 `w0 + 2*w1 + 2*w2 = 1`。实际 Bloom 还常在**半分辨率**上模糊，以再省 4 倍填充率；半分辨率上的一像素等于全屏两像素，模糊视觉上更柔和、开销更低。

### 亮部提取与软膝阈值

亮部提取不只是 `max(color - threshold, 0)`；硬阈值会让恰好越过阈值的像素突然“跳”进泛光，产生闪烁和硬边。常用带**软膝（Soft Knee）**的阈值：

```glsl
// bright.frag：提取高于阈值的亮部
uniform sampler2D uScene;
uniform float uThreshold; // 例如 1.0
uniform float uKnee;      // 例如 0.5
in vec2 vUV;
out vec4 FragColor;

void main() {
    vec3 c = texture(uScene, vUV).rgb;
    float brightness = max(c.r, max(c.g, c.b));
    float soft = clamp(brightness - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 0.00001);
    float contribution = max(soft, brightness - uThreshold) / max(brightness, 0.00001);
    FragColor = vec4(c * contribution, 1.0);
}
```

设阈值 1.0、软膝 0.5：像素 `(2.5, 1.2, 0.3)` 的最大分量为 2.5，超出阈值 1.5，软膝项被钳到 1.0 再平方归一化得 0.5，权重 `max(0.5, 1.5)/2.5 = 0.6`，输出 `(1.5, 0.72, 0.18)`；像素 `(1.2, 0.8, 0.4)` 超出阈值 0.2，软膝项为 `0.7²/2 = 0.245`，权重约 0.204，输出约 `(0.245, 0.163, 0.082)`。硬阈值下第二个像素只剩 `(0.2, 0, 0)`，这正是泛光边缘“突然冒出来”的根源，软膝则让亮部在阈值附近平滑过渡。

### 乒乓 FBO：为什么不能读一张纹理又写回它

Bloom 的每一轮模糊都需要“读源纹理、写目标纹理”。如果源和目标恰好是同一张纹理，GPU 会陷入**读写反馈环（Feedback Loop）**：片段着色器从纹理采样时，同一张纹理正在被光栅化写入，采样结果在规范里是未定义的，实际会得到黑色、旧帧或驱动报错。解决办法是准备两张纹理与两个 FBO，交替读写，这就是**乒乓（Ping-Pong）**：

```svg
<!-- caption: 图 7-2：Bloom 乒乓高斯模糊完整数据流：亮部提取、水平/垂直交替模糊、线性合成与色调映射 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr-ac7" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr-gr7" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr-am7" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="27" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">Bloom 乒乓高斯：亮部提取 → 水平/垂直交替模糊 → 线性合成 → 色调映射</text>

  <!-- Row 1: scene -> bright -> A -> B -->
  <rect x="24" y="58" width="150" height="76" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="99" y="80" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)">① 场景 HDR FBO</text>
  <text x="99" y="98" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">sceneTex RGBA16F</text>
  <text x="99" y="116" text-anchor="middle" font-size="10" fill="var(--svg-muted)">depth RBO 供深度测试</text>

  <line x1="174" y1="96" x2="206" y2="96" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#arr-ac7)"/>

  <rect x="210" y="58" width="150" height="76" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="285" y="80" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-amber)">② 亮部提取</text>
  <text x="285" y="98" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">threshold = 1.0</text>
  <text x="285" y="116" text-anchor="middle" font-size="10" fill="var(--svg-muted)">soft knee = 0.5</text>

  <line x1="360" y1="96" x2="392" y2="96" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#arr-ac7)"/>

  <rect x="396" y="58" width="140" height="76" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="466" y="80" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">BloomA（1/2 分辨率）</text>
  <text x="466" y="98" text-anchor="middle" font-size="10" fill="var(--svg-ink)">乒乓目标 A</text>
  <text x="466" y="116" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">RGBA16F</text>

  <line x1="536" y1="96" x2="616" y2="96" stroke="var(--svg-green)" stroke-width="1.7" marker-end="url(#arr-gr7)"/>
  <text x="576" y="50" text-anchor="middle" font-size="10" font-weight="700" fill="var(--svg-green)">③ 水平高斯：读 A 写 B</text>

  <rect x="620" y="58" width="156" height="76" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="698" y="80" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)">BloomB（1/2 分辨率）</text>
  <text x="698" y="98" text-anchor="middle" font-size="10" fill="var(--svg-ink)">乒乓目标 B</text>
  <text x="698" y="116" text-anchor="middle" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">RGBA16F</text>

  <!-- Loop-back B -> A -->
  <path d="M 698 134 L 698 176 L 466 176 L 466 142" fill="none" stroke="var(--svg-green)" stroke-width="1.6" stroke-dasharray="5 3" marker-end="url(#arr-gr7)"/>
  <text x="582" y="194" text-anchor="middle" font-size="10" fill="var(--svg-ink)">④ 垂直高斯：读 B 写 A，重复 2~3 轮（每轮 H + V）</text>

  <!-- BloomA -> composite -->
  <path d="M 436 134 L 436 214 L 270 214 L 270 244" fill="none" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#arr-gr7)"/>
  <text x="352" y="207" text-anchor="middle" font-size="10" fill="var(--svg-green)">BloomA × uBloomStrength</text>

  <!-- sceneTex -> composite (dashed) -->
  <path d="M 99 134 L 99 283 L 156 283" fill="none" stroke="var(--svg-amber)" stroke-width="1.5" stroke-dasharray="5 3" marker-end="url(#arr-am7)"/>
  <text x="106" y="240" font-size="10" fill="var(--svg-amber)">sceneTex（未模糊）</text>

  <!-- Row 3: composite -> tonemap -> default fb -->
  <rect x="160" y="248" width="220" height="70" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="270" y="271" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-accent)">⑤ 线性合成</text>
  <text x="270" y="290" text-anchor="middle" font-size="10" fill="var(--svg-ink)">scene + BloomA × strength</text>
  <text x="270" y="308" text-anchor="middle" font-size="10" fill="var(--svg-muted)">结果仍是线性 HDR 值</text>

  <line x1="380" y1="283" x2="416" y2="283" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#arr-ac7)"/>

  <rect x="420" y="248" width="170" height="70" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="505" y="271" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-green)">⑥ 色调映射 + Gamma</text>
  <text x="505" y="290" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Reinhard / ACES</text>
  <text x="505" y="308" text-anchor="middle" font-size="10" fill="var(--svg-muted)">sRGB 编码 → 8-bit</text>

  <line x1="590" y1="283" x2="616" y2="283" stroke="var(--svg-accent)" stroke-width="1.7" marker-end="url(#arr-ac7)"/>

  <rect x="620" y="248" width="156" height="70" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="698" y="271" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-teal)">默认帧缓冲 (窗口)</text>
  <text x="698" y="290" text-anchor="middle" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">GL_BACK [0,1]</text>
  <text x="698" y="308" text-anchor="middle" font-size="10" fill="var(--svg-muted)">每帧末尾 swap</text>
</svg>
```

具体到 OpenGL 状态机，乒乓流程是：亮部提取写入 `bloomFbo[0]`；水平模糊绑定 `bloomFbo[1]`、采样 `bloomTex[0]`；垂直模糊绑定 `bloomFbo[0]`、采样 `bloomTex[1]`。若做 N 轮，就循环 N 次这个“A→B→A”。合成时同时采样 `sceneTex` 与 `bloomTex[0]`，做 `scene + bloom * strength` 后走色调映射与 Gamma。整条链的 C++ 与 GLSL 如下：

```glsl
// blur.frag —— 可分离高斯，uDir 为 (1/w, 0) 或 (0, 1/h)
#version 330 core
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uImage;
uniform vec2 uDir;
uniform float uWeights[3]; // 0.40262, 0.24420, 0.05449

void main() {
    vec3 sum = texture(uImage, vUV).rgb * uWeights[0];
    sum += (texture(uImage, vUV + uDir * 1.0).rgb +
            texture(uImage, vUV - uDir * 1.0).rgb) * uWeights[1];
    sum += (texture(uImage, vUV + uDir * 2.0).rgb +
            texture(uImage, vUV - uDir * 2.0).rgb) * uWeights[2];
    FragColor = vec4(sum, 1.0);
}
```

```cpp
// 假设 sceneTarget 已按图 7-1 创建；bloom 使用半分辨率的纯颜色 FBO
// fullscreenVao 是一个空 VAO（配合 gl_VertexID 全屏三角形）；
// brightShader / blurShader / compositeShader 按第 3 章的 Shader 类构造
static void createColorTarget(int w, int h, GLuint& fbo, GLuint& tex) {
    glGenFramebuffers(1, &fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA16F, w, h, 0, GL_RGBA, GL_FLOAT, nullptr);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, tex, 0);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
}

// 每帧：
glDisable(GL_FRAMEBUFFER_SRGB);           // 改为手动 sRGB 编码，避免双重编码
glDisable(GL_BLEND);

// 1) 主场景 -> sceneTarget（RGBA16F + 深度）
sceneTarget.bind();
glEnable(GL_DEPTH_TEST);
glClearColor(0.02f, 0.03f, 0.05f, 1.0f);
glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
renderScene(sceneShader);                  // 前几章的模型/光照绘制

// 2) 亮部提取 -> bloomFbo[0]（半分辨率）
std::cout << "[Bloom] bright-pass + 3x ping-pong 5-tap Gaussian @ "
          << halfW << "x" << halfH << "\n";
glDisable(GL_DEPTH_TEST);
glBindFramebuffer(GL_FRAMEBUFFER, bloomFbo[0]);
glViewport(0, 0, halfW, halfH);
brightShader.use();
brightShader.setInt("uScene", 0);
brightShader.setFloat("uThreshold", 1.0f);
brightShader.setFloat("uKnee", 0.5f);
glActiveTexture(GL_TEXTURE0); glBindTexture(GL_TEXTURE_2D, sceneTarget.colorTex);
glBindVertexArray(fullscreenVao);
glDrawArrays(GL_TRIANGLES, 0, 3);

// 3) 乒乓高斯：H: A -> B，V: B -> A，重复 3 轮
const float w[3] = {0.40262f, 0.24420f, 0.05449f};
blurShader.use();
blurShader.setInt("uImage", 0);
glUniform1fv(glGetUniformLocation(blurShader.id(), "uWeights"), 3, w);
for (int i = 0; i < 3; ++i) {
    glBindFramebuffer(GL_FRAMEBUFFER, bloomFbo[1]);
    blurShader.setVec2("uDir", 1.0f / halfW, 0.0f);
    glActiveTexture(GL_TEXTURE0); glBindTexture(GL_TEXTURE_2D, bloomTex[0]);
    glDrawArrays(GL_TRIANGLES, 0, 3);

    glBindFramebuffer(GL_FRAMEBUFFER, bloomFbo[0]);
    blurShader.setVec2("uDir", 0.0f, 1.0f / halfH);
    glActiveTexture(GL_TEXTURE0); glBindTexture(GL_TEXTURE_2D, bloomTex[1]);
    glDrawArrays(GL_TRIANGLES, 0, 3);
}

// 4) 合成 + 色调映射 + Gamma -> 默认帧缓冲
std::cout << "[Pass] scene -> bloomA -> bloomB -> bloomA -> composite (exposure=0.8, strength=0.35)\n";
glBindFramebuffer(GL_FRAMEBUFFER, 0);
glViewport(0, 0, fbW, fbH);
compositeShader.use();
compositeShader.setInt("uScene", 0);
compositeShader.setInt("uBloom", 1);
compositeShader.setFloat("uExposure", 0.8f);
compositeShader.setFloat("uBloomStrength", 0.35f);
glActiveTexture(GL_TEXTURE0); glBindTexture(GL_TEXTURE_2D, sceneTarget.colorTex);
glActiveTexture(GL_TEXTURE1); glBindTexture(GL_TEXTURE_2D, bloomTex[0]);
glDrawArrays(GL_TRIANGLES, 0, 3);
```

合成的 GLSL 只需把两个采样值线性相加，再送入上一节的 `toneMapACES` 与 `linearToSRGB`。运行后明亮高光周围会出现柔和光晕；把 `uThreshold` 调到 1.0 以下、`uBloomStrength` 调到 1.0 以上，泛光会迅速“糊”满全场，这正说明 Bloom 增益必须克制。终端会输出：

```text
[FBO] 1280x720 complete (RGBA16F + D24)
[Bloom] bright-pass + 3x ping-pong 5-tap Gaussian @ 640x360
[Pass] scene -> bloomA -> bloomB -> bloomA -> composite (exposure=0.8, strength=0.35)
```

> [!TIP]
> 真实引擎的 Bloom 往往使用五级 Mip 链：逐级降采样再模糊，最后按权重叠加多级泛光，既做大范围光晕，又避免单一高斯半径过大带来的采样爆炸。对教学与中小场景，两到三轮乒乓加半分辨率已足够。移动端还可以把 Bloom 放在 1/4 分辨率，或只在亮度阈值以上做降采样。

<details>
<summary>数学推导（可选看）：高斯核可分离、权重归一化与采样次数</summary>

#### 可分离性

二维高斯：

$$
G(x,y) = \frac{1}{2\pi\sigma^2}\exp\!\left(-\frac{x^2+y^2}{2\sigma^2}\right)
= \frac{1}{\sqrt{2\pi}\sigma}e^{-\frac{x^2}{2\sigma^2}} \cdot \frac{1}{\sqrt{2\pi}\sigma}e^{-\frac{y^2}{2\sigma^2}}
$$

因此先沿水平做一维卷积，再沿垂直做一维卷积，结果与二维卷积相同（边界条件一致时）。二维 $9\times9$ 每像素采样 $81$ 次；可分离后水平 $9$ 次加垂直 $9$ 次，共 $18$ 次，减少 $81/18=4.5$ 倍。若半径扩到 $r=8$，直接 $17^2=289$ 次，可分离只需 $34$ 次，差距超过 $8.5$ 倍。

#### 五抽头权重

取 $\sigma=1$、半径 $r=2$，$x=0,\pm1,\pm2$ 处未归一化权重为 $1$、$0.60653$、$0.13534$，总和为 $2.48373$，归一化后：

$$
w_0 = 0.40262,\qquad w_1 = 0.24420,\qquad w_2 = 0.05449
$$

校验：$0.40262 + 2 \times 0.24420 + 2 \times 0.05449 = 1.00000$。若改 $\sigma$ 或半径，权重必须重新归一化，否则 Bloom 的整体亮度会随核变化而漂移，调参时会误以为“阈值不对”。

#### 软膝的数值

阈值 $1.0$、软膝 $0.5$ 时，亮度 $b$ 的权重为：

$$
w(b)=\frac{\max\!\left(\operatorname{clamp}(b-1+0.5,0,1)^2/2,\; b-1\right)}{b}
$$

对 $b=2.5$：软膝项 $=0.5$，硬项 $=1.5$，取大者 $1.5$，$w=0.6$；对 $b=1.2$：软膝项 $=0.245$，硬项 $=0.2$，取大者 $0.245$，$w\approx0.204$。这解释了为什么软膝能在阈值附近“提前”引入一部分泛光，避免亮度刚过阈值时突然跳变。

</details>

## 阴影映射：两遍渲染与光源空间变换

阴影的本质是**可见性**：表面点 P 若从光源方向被别的几何体挡住，就不受该光源直射。光栅化器只告诉我们摄像机看到什么，不知道光源看到什么。**阴影映射（Shadow Mapping）**用“换视角”解决：先从光源位置渲染场景，把每个像素的深度写进阴影贴图；再从摄像机渲染时，把片段坐标变换回光源空间，与贴图记录的“最浅深度”比较，更深就说明被遮挡。

### 第一遍：光源视角的深度 Pass

方向光只有方向没有位置；为了构造光源视图矩阵，我们在场景外围放一个“虚拟光源相机”，视线方向与光线一致，并用**正交投影**覆盖整个场景（平行光没有近大远小）。阴影 FBO 只挂深度纹理，不挂颜色附件，并调用 `glDrawBuffer(GL_NONE)`、`glReadBuffer(GL_NONE)` 声明只写深度：

```cpp
constexpr int kShadowSize = 2048;
GLuint shadowFbo = 0, shadowTex = 0;
glGenFramebuffers(1, &shadowFbo);
glBindFramebuffer(GL_FRAMEBUFFER, shadowFbo); // 先绑定，后续附件与 drawBuffer 都作用于它
glGenTextures(1, &shadowTex);
glBindTexture(GL_TEXTURE_2D, shadowTex);
glTexImage2D(GL_TEXTURE_2D, 0, GL_DEPTH_COMPONENT24, kShadowSize, kShadowSize,
             0, GL_DEPTH_COMPONENT, GL_FLOAT, nullptr);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_BORDER);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_BORDER);
const GLfloat borderColor[4] = {1.0f, 1.0f, 1.0f, 1.0f}; // 视锥外视为最远，不遮挡
glTexParameterfv(GL_TEXTURE_2D, GL_TEXTURE_BORDER_COLOR, borderColor);
glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, shadowTex, 0);
glDrawBuffer(GL_NONE);
glReadBuffer(GL_NONE);
if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
    std::cerr << "[Shadow] FBO incomplete\n";
glBindFramebuffer(GL_FRAMEBUFFER, 0);

// 光源空间矩阵：方向光用正交投影，范围要包住整个场景
const glm::mat4 lightView = glm::lookAt(
    glm::vec3(10.0f, 10.0f, 10.0f), glm::vec3(0.0f), glm::vec3(0.0f, 1.0f, 0.0f));
const glm::mat4 lightProj = glm::ortho(-10.0f, 10.0f, -10.0f, 10.0f, 1.0f, 30.0f);
const glm::mat4 lightSpace = lightProj * lightView;
```

绘制前绑定 `shadowFbo`、设视口为 `2048×2048`、清空深度并开启深度测试，用一个**只输出 `gl_Position`** 的最小着色器按普通 `glDrawElements` 渲染所有投影物；片段阶段可以没有任何输出。注意阴影 Pass 也要设 `glViewport(0, 0, 2048, 2048)`，并在结束后恢复窗口视口；另外 `lightProj` 的 near/far 与正交范围必须包住整个场景，否则会丢投影或产生大面积错误阴影。

### 第二遍：把片段变换回光源空间做深度比较

进入主 Pass 后，顶点着色器除输出世界坐标外，再把同一位置乘以 `lightSpace` 并传给片段阶段：

```glsl
// 阴影 Pass 顶点着色器
#version 330 core
layout (location = 0) in vec3 aPos;
uniform mat4 uModel;
uniform mat4 uLightSpace;
void main() {
    gl_Position = uLightSpace * uModel * vec4(aPos, 1.0);
}
```

```glsl
// 主 Pass 顶点着色器中的关键输出（其余输入输出按前几章的写法补齐）
layout (location = 0) in vec3 aPos;
out vec3 vWorldPos;
out vec4 vFragPosLightSpace;
uniform mat4 uModel, uView, uProjection, uLightSpace;
void main() {
    vec4 world = uModel * vec4(aPos, 1.0);
    vWorldPos = world.xyz;
    vFragPosLightSpace = uLightSpace * world;
    gl_Position = uProjection * uView * world;
}
```

片段进入光源裁剪空间后，先透视除法再把 `[-1,1]` 映射到纹理坐标 `[0,1]`。正交投影同样要做，只是 w 为 1；写成统一公式最安全：

$$
\mathbf{p}_{\text{uvz}} = 0.5 \cdot \frac{\mathbf{p}_{\text{light}}.xyz}{\mathbf{p}_{\text{light}}.w} + 0.5
$$

随后比较：片段深度大于贴图在该 UV 处记录的深度，就处于阴影。代入数字：光源在 `(10,10,10)`，原点到光源约 17.32，正交 near=1、far=30。观察空间深度 -17.32 映射为 NDC 深度约 0.1255，再映射到纹理深度约 0.5628。若原点前方有更靠近光源的遮挡物（观察空间深度 -15），它写入贴图的深度约 0.4828。地面片段 0.5628 大于 0.4828，判定被遮挡——阴影就“出现”了。完整推导与数值见折叠块。

<details>
<summary>数学推导（可选看）：正交投影深度映射、光源空间数值例与阴影比较</summary>

#### 正交投影的深度映射

`glm::ortho(left, right, bottom, top, near, far)` 把观察空间映射到裁剪空间。以 $z$ 为例：

$$
z_{\text{ndc}} = \frac{-2}{f-n}z - \frac{f+n}{f-n}
$$

对观察空间 $z=-d$（$d$ 为到虚拟光源的距离）代入：

$$
z_{\text{ndc}} = \frac{2d}{f-n} - \frac{f+n}{f-n}
$$

取 $n=1$、$f=30$，则 $z_{\text{ndc}} = \frac{2d-31}{29}$。$d=1$ 得 $-1$，$d=30$ 得 $+1$，线性映射，这正是正交投影适合方向光阴影的原因：深度在整个范围内均匀分布。

#### 数值例

光源在 $(10,10,10)$，原点到光源的距离为 $\sqrt{300}\approx17.32$，即 $d=17.32$：

$$
z_{\text{ndc}} = \frac{2\times17.32 - 31}{29} = \frac{3.64}{29}\approx0.1255
$$

再映射到纹理深度：

$$
z_{\text{uv}} = 0.5\times0.1255 + 0.5 \approx 0.5628
$$

若遮挡物在 $d=15$：

$$
z_{\text{ndc}} = \frac{30-31}{29}\approx -0.0345,\qquad z_{\text{uv}} = 0.4828
$$

地面片段 $0.5628 > 0.4828$，因此被判定遮挡。注意这里直接比较的是“片段的 $z_{\text{uv}}$”与“贴图中的深度”；距离光源越近，深度越小。若开启 reverse-Z 或改变深度范围，比较方向与偏置公式都要同步调整。

#### 更一般的透视光源

若用聚光灯/点光源做透视阴影，需用 `glm::perspective` 生成投影矩阵，再做透视除法；点光源还需六面 CubeMap 或双抛物面映射。正交投影只是方向光（或极远光源）的简化，不要把 `glm::ortho` 用在近处点光源上。

</details>

## Shadow Acne、Peter Panning 与 PCF 软阴影

直接比较深度会立刻暴露两个经典瑕疵，它们的数学根源都值得亲手推一遍。

**Shadow Acne（阴影痤疮）**：表面被自己“遮住”，出现条纹状黑色噪点。原因是贴图分辨率有限：每个纹素只记录覆盖区域内某个采样点的深度，而主 Pass 片段的投影点未必落在该采样点上；表面斜交光线时，一个纹素宽度内深度变化很大，比较结果就会不稳定地交替大小。设纹素在光源视平面上的世界尺寸为 d、法线与光线夹角为 θ，跨过一个纹素沿光线方向的深度变化近似为 `d·tanθ`，其中 `d = W_light / N_map`。若偏置（Bias）小于这个差值，比较就会误判。

于是自然得到**斜率缩放偏置（Slope-Scaled Bias）**：偏置不应是常数，而应正比于 `tanθ`，法线正对光源时为零，掠射时变大：

$$
b_{\text{world}} = k \cdot \frac{W_{\text{light}}}{N_{\text{map}}} \cdot \tan\theta
$$

因为贴图存的是归一化深度，还要除以正交投影的深度范围 `z_far - z_near`。取 `W_light=20`、`N_map=2048`、`k=1.5`，并假设深度范围为 6.5（便于手算的示例；上面阴影 Pass 的 `lightProj` 是 1..30，实际深度范围为 29，shader 中已按 29 计算）：法线正对光源时偏置为 0；`N·L=0.5`（掠射角 60°）时一个纹素约 0.00977 世界单位，世界偏置约 0.0254，归一化约 0.0039；掠射到 `N·L=0.2` 时世界偏置约 0.0718，归一化约 0.0110。若偷懒用常数偏置 0.05，无论角度都相当于把深度平移 `0.05×6.5=0.325` 个世界单位——这就是 **Peter Panning（彼得潘现象）**：阴影与物体“脱脚”悬浮。偏置越大，痤疮越少但悬浮越重，斜率缩放偏置正是折中：最需要保护的角度给足余量，垂直入射时几乎不留误差。**换一套 lightSpace（正交范围、near/far）或换阴影贴图分辨率，偏置常量必须一起重算**，这也是第 8 章项目里把 `depthRange` 改成 29 的原因。

另一个技巧是**背面剔除阴影**：阴影 Pass 调用 `glCullFace(GL_FRONT)` 只渲染背面，让记录深度落到物体内部，主 Pass 的正面片段自然更近。代价是薄片物体（草叶、纸片）可能漏光，需配合法线偏移（Normal Offset）或双面渲染。

### 3×3 PCF 软阴影

单次比较只有“全亮”或“全暗”，边缘生硬。**PCF（Percentage-Closer Filtering）**在投影点周围取多个邻域纹素分别比较，再对结果求平均：

$$
s = \frac{1}{9}\sum_{i=-1}^{1}\sum_{j=-1}^{1}
\mathbf{1}\!\left[z_{\text{frag}} - b > z_{\text{map}}\!\left(x + i\,\Delta,\; y + j\,\Delta\right)\right]
$$

其中 s=1 表示完全阴影、0 表示完全受光；Δ 是一个纹素的 UV 尺寸。若 9 个采样中 5 个被遮挡，则 s=5/9≈0.556，受光比例 0.444，边缘因此平滑衰减。把偏置与 PCF 写进同一段 GLSL：

```glsl
// shadow_calc.glsl —— 斜率缩放偏置 + 3×3 PCF
in vec4 vFragPosLightSpace;
uniform sampler2D uShadowMap;

float computeShadow(vec3 N, vec3 L) {
    vec3 proj = vFragPosLightSpace.xyz / vFragPosLightSpace.w;
    proj = proj * 0.5 + 0.5;
    if (proj.z <= 0.0 || proj.z >= 1.0 ||
        proj.x < 0.0 || proj.x > 1.0 || proj.y < 0.0 || proj.y > 1.0)
        return 0.0; // 视锥外一律不投影

    // 斜率缩放偏置：法线越掠射，偏置越大；正对时接近 0
    float ndotl = max(dot(N, L), 0.05);
    float tanTheta = sqrt(1.0 - min(ndotl * ndotl, 1.0)) / ndotl;
    const float texelWorld = 20.0 / 2048.0; // W_light / N_map，与上面的 ortho 宽度一致
    const float depthRange = 29.0;          // lightProj 的 far - near（30 - 1）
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

// 在主光照中合成：
float shadow = computeShadow(N, L);
vec3 lighting = ambient + (1.0 - shadow) * (diffuse + specular);
```

```text
[Shadow] map=2048x2048 depth=D24 complete; lightSpace range=29
[Shadow] PCF=3x3, bias=slope-scaled (clamp 0.0005..0.03)
[Render] frame=1280x720 HDR pass + bloom + shadow composite
```

> [!TIP]
> 不想手写 PCF 时，可用**比较采样器**：把阴影贴图的 `GL_TEXTURE_COMPARE_MODE` 设为 `GL_COMPARE_REF_TO_TEXTURE`，声明 `sampler2DShadow uShadowMap`，用 `texture(uShadowMap, vec3(proj.xy, proj.z - bias))` 采样。配合 `GL_LINEAR` 过滤，硬件在 2×2 邻域自动做百分比比较，免费获得一层 PCF；手动 3×3 或 Poisson 盘采样的好处是半径、权重与偏置完全可控。点光源阴影则需渲染到六面 CubeMap 深度图，或改用双抛物面映射。

<details>
<summary>数学推导（可选看）：Shadow Acne 的纹素深度跨度、偏置归一化与 PCF 数值</summary>

#### 纹素深度跨度

阴影贴图分辨率为 $N_{\text{map}}$，正交投影覆盖宽度 $W_{\text{light}}$，则一个纹素在世界空间的光源视平面上的尺寸为：

$$
d = \frac{W_{\text{light}}}{N_{\text{map}}}
$$

设表面法线与光线夹角为 $\theta$，沿光线方向跨过一个纹素的深度变化约为：

$$
\Delta z_{\text{texel}} = d \tan\theta
$$

若偏置小于该值，同一表面相邻采样点会交替出现“比贴图略深/略浅”，形成条纹。因为 $b$ 还要与贴图深度（归一化到 $[0,1]$）比较，需再除以正交投影的深度范围 $f-n$：

$$
b_{\text{tex}} = \frac{k\,d\,\tan\theta}{f-n} = k\frac{W_{\text{light}}}{N_{\text{map}}}\frac{\sqrt{1-(N\cdot L)^2}}{N\cdot L}\frac{1}{f-n}
$$

#### 数值

$W_{\text{light}}=20$、$N_{\text{map}}=2048$、$k=1.5$、$f-n=6.5$，$N\cdot L=0.5$ 时 $\theta=60^\circ$、$\tan\theta=\sqrt3$：

$$
d=\frac{20}{2048}\approx0.009766
$$

$$
b_{\text{world}}=1.5\times0.009766\times1.732\approx0.02537,\qquad
b_{\text{tex}}=\frac{0.02537}{6.5}\approx0.00390
$$

掠射到 $N\cdot L=0.2$ 时 $\tan\theta\approx4.899$，$b_{\text{world}}\approx0.0718$，$b_{\text{tex}}\approx0.0110$。若用常数偏置 $0.05$，换算到世界空间相当于 $0.05\times6.5=0.325$，在贴图分辨率下非常可观，阴影会明显脱离物体。把贴图从 2048 降到 1024，$d$ 翻倍，偏置也翻倍到约 0.00780——换分辨率必须同步重算或重调偏置，否则会在“痤疮”与“悬浮”之间反复横跳。上面阴影 Pass 的 `lightProj` 是 1..30，实际 $f-n=29$，此时 $b_{\text{tex}}$ 约为 $0.000875$、$0.00248$；shader 中的 `depthRange` 已按 29 计算，切勿把示例里的 6.5 直接搬进工程。

#### PCF 的期望

$3\times3$ 邻域共 9 个采样。记其中被判为遮挡的个数为 $m$，则：

$$
s=\frac{m}{9},\qquad \text{lit fraction}=1-s
$$

$m=4$ 时 $s\approx0.444$、受光约 $0.556$；$m=5$ 时 $s\approx0.556$、受光约 $0.444$。PCF 得到的是“部分遮挡”的连续权重，而不是二值。采样数、邻域半径与偏置共同决定软硬与性能；PCF 不是物理遮挡，只是百分比近似，边缘宽度约为“采样半径 × 一个纹素对应的世界尺寸”。

</details>

## 面试高频与速查

**Q：FBO 和默认帧缓冲有什么区别？**
A：默认帧缓冲由窗口系统创建，只有 8 位颜色、不可采样、随 swap 覆盖；FBO 是附件容器，可挂颜色/深度/模板的纹理或 RBO，可离屏、可采样、可多 Pass 复用。FBO 本身不分配像素，像素在附件里。

**Q：深度附件挂纹理还是 RBO？**
A：要被着色器采样（阴影、SSAO、深度重建）就挂深度纹理；只做深度测试就挂 RBO，驱动可优化布局且不占采样资源。深度纹理更灵活，RBO 更省事，按用途选。

**Q：绑定 FBO 后画面全黑或缩在角落，先查什么？**
A：先查 `glViewport` 是否设为附件尺寸，再查 `glCheckFramebufferStatus`，再查所有附件宽高/格式是否一致、是否有颜色或深度附件。全屏后处理还要确认采样的是哪张纹理、是否绑定了纹理单元。

**Q：Bloom 为什么必须乒乓？**
A：因为同一张纹理不能同时作为当前 FBO 的颜色附件和着色器输入，否则形成读写反馈环，采样结果未定义。用两张纹理/两个 FBO 交替读写即可；注意绑定后确认采样的是“另一张”。

**Q：HDR、色调映射、Gamma 的顺序是什么？**
A：场景在线性 HDR 中渲染 → 曝光（可选）→ 色调映射压到 `[0,1]` → sRGB/Gamma 编码 → 写入 8 位显示缓冲。顺序错了就会发灰或高光死白；手动编码与 `GL_FRAMEBUFFER_SRGB` 只能二选一。

**Q：Reinhard 和 ACES 怎么选？**
A：Reinhard 简单、无需参数但高光压得平；ACES 拟合有 S 形对比、高光层次更多，但需要 clamp，且不是完整 ACES RRT+ODT。风格化可回到 Reinhard，写实场景优先 ACES 或更完整的管线。调参时先定中间调，再看高光。

**Q：阴影为什么会有 Acne 和 Peter Panning？**
A：贴图纹素有世界尺寸，斜射时一个纹素内深度变化大，偏置不足就自遮挡（Acne）；常数偏置过大则阴影脱离物体（Peter Panning）。斜率缩放偏置按 `tanθ` 与纹素尺寸给偏置，正对时接近 0，是经典折中。

**Q：PCF 与比较采样器怎么选？**
A：比较采样器 + `GL_LINEAR` 用硬件做 2×2 百分比比较，便宜、够用；手动 3×3 或 Poisson 盘可控半径/权重/偏置，适合更软或更高质量的阴影。点光源阴影需 CubeMap 或双抛物面，不是一张 2D 深度图能解决。

**Q：阴影贴图分辨率越高越好吗？**
A：分辨率越高，纹素世界尺寸越小、Acne 越轻，但显存与带宽上升，PCF 采样覆盖的世界范围也变小。要与场景范围、偏置、PCF 半径一起调；多光源还要考虑级联阴影（CSM）与光源视锥紧贴场景。

**Q：后处理常见“发灰/边缘错色/Bloom 黑块”怎么查？**
A：发灰查双重编码与 tonemap 顺序；边缘错色查 `GL_CLAMP_TO_EDGE` 与 `uTexel` 是否用 `textureSize`；Bloom 黑块查读写反馈环、乒乓顺序、纹理单元是否绑错。抓帧看每个 Pass 的输入输出最直接。

**一句话记住**：

- FBO 是附件容器：颜色/深度/模板，纹理可采样、RBO 只写不读；绑定后先设视口、查完整性。
- 后处理：全屏三角形 + 卷积核；核和≈1，9×9 可分离成 18 次采样。
- HDR 顺序：线性渲染 → 曝光 → 色调映射 → sRGB；手动与硬件编码二选一。
- Bloom：亮部提取 → 半分辨率乒乓高斯 → 线性相加 → 色调映射；读写不能同纹理。
- 阴影：光源深度 Pass → 回投到 `[0,1]` 比较；斜率偏置治 Acne，PCF 软化，偏置过大导致悬浮。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 绑定 FBO 后画面全黑或只显示一角 | 忘记在绑定后设视口；或 FBO 不完整（附件尺寸不一致、浮点格式不可渲染） | 绑定后立刻 `glViewport(0, 0, w, h)`；打印 `glCheckFramebufferStatus`；所有附件用同一组宽高；重建前先销毁 |
| HDR 高光仍是纯白一片 | 场景仍在渲染到默认 8-bit 帧缓冲，或漏了色调映射 | 确认场景 Pass 绑定 `sceneTarget` 且颜色附件为 `GL_RGBA16F`；最终 Pass 必须做 tone mapping |
| 后处理边缘出现对侧颜色或采样越界 | 纹理默认 `GL_REPEAT`；或 `uTexel` 写死为 `1/1024` | 改用 `GL_CLAMP_TO_EDGE`；用 `1.0 / vec2(textureSize(uImage, 0))` 求纹素尺寸 |
| Bloom 出现黑块、闪烁或整屏发黑 | 同一张纹理既作输入又是当前 FBO 的附件，形成读写反馈环；或乒乓顺序写反 | 严格 A→B、B→A 交替；每次绑定后确认采样的是另一张纹理；检查纹理单元 |
| 阴影出现条纹噪点（Acne）或整片变黑 | 偏置过小，斜射时单纹素深度跨度超过偏置；阴影图 border 颜色没设成 1.0 | 用斜率缩放偏置；`GL_CLAMP_TO_BORDER` 的 border 深度设为 1.0；阴影 Pass 可剔除正面 |
| 阴影与物体分离、悬浮（Peter Panning） | 常数偏置过大，0.05 在深度范围 6.5 下相当于 0.325 个世界单位 | 改用斜率缩放偏置，法线正对时趋近 0；也可用 Normal Offset 沿法线偏移采样点 |
| 画面整体发灰、对比度低 | 最终 Pass 既手动 `pow(1/2.2)` 又开启 `GL_FRAMEBUFFER_SRGB`，双重编码；或色调映射写在 Gamma 之后 | 手动编码时关闭 `GL_FRAMEBUFFER_SRGB`；色调映射始终在 Gamma 之前 |
| 阴影贴图采样总是 1.0（没有阴影） | 主 Pass 与阴影 Pass 的 `lightSpace` 不一致；或正交范围没覆盖场景 | 两遍共用同一矩阵；检查场景中心确实落在 `[-1,1]` 内；确认 `uLightSpace` 已更新到两个着色器 |
| 阴影只覆盖场景的一部分，远处没有阴影 | 正交投影范围太小，或 near/far 没包住场景；光源相机位置离场景太远导致深度精度差 | 用场景包围盒计算 ortho 范围；把虚拟光源放在场景外沿而非极远处；必要时做 CSM |
| 关闭 Bloom 后画面变亮、对比度变化 | Bloom 合成前/后色调映射顺序反了，或关闭时仍乘了曝光/双重编码 | 保证 `scene + bloom*strength` 后再做一次色调映射；关闭 Bloom 时 strength 设 0 而不是跳过编码 |
| 半分辨率 Bloom 出现明显锯齿/闪烁 | 亮部提取在半分辨率下直接硬阈，或降采样未做滤波 | 在降采样时用双线性/盒式滤波；软膝阈值；对高亮光源做 clamp 或预过滤 |

### 排错命令与定位步骤

1. **先看 FBO 是否完整**：程序启动时应打印 `[FBO] ... complete` 或十六进制错误码。若失败，优先核对附件尺寸与格式；也可在 RenderDoc 的 Texture Viewer 里直接看每个附件的格式、尺寸与内容。
2. **抓帧逐 Pass 检查**：`apitrace trace --api gl ./build/opengl07`，再用 `qapitrace` 或 RenderDoc 打开 trace。重点看：每个 Pass 绑定的 FBO、视口、颜色附件内容、采样纹理单元，以及阴影矩阵是否一致。
3. **用渲染文档检查中间纹理**：把 `sceneTex`、`bloomTex[0]`、`shadowTex` 分别临时画到屏幕（“debug view”），确认场景 HDR 是否真的保留了大于 1 的值、Bloom 是否半分辨率、阴影贴图是否非全 1。没有调试视图时，任何“看起来不对”都只能猜。
4. **用脚本核对数值**：运行 `python3 tools/tonemap_check.py`（见实战任务），对照 Reinhard/ACES 与 Gamma 的期望值；若 shader 输出与脚本不一致，先查色彩空间与顺序，再查曲线系数。
5. **监控指标**：记录每个 Pass 的 GPU 时间（RenderDoc GPU 计时或 `GL_TIME_ELAPSED` 查询）、全屏 Pass 数与带宽估计；阴影 Pass 的绘制次数与三角形数。若改小分辨率后帧率大幅上升，说明瓶颈在填充率/带宽；若不变，查提交或阴影几何。

### 工程实践建议

- 封装 `RenderTarget`/`Framebuffer` 小对象，统一处理尺寸变化、重建、销毁与 `glCheckFramebufferStatus`；不要在主循环里散落裸 `GLuint`。
- 明确每个 FBO 的颜色空间：HDR 附件的数值是线性；最终 8 位输出才编码 sRGB。把“手动编码还是硬件编码”写进项目约定，只保留一条路径。
- 后处理统一用全屏三角形 + 空 VAO，避免矩形接缝；所有后处理 Pass 开始时显式设置深度测试、混合、视口与 `glDisable(GL_FRAMEBUFFER_SRGB)`，不要依赖上一帧留下状态。
- Bloom 参数（阈值、软膝、强度、轮数、分辨率比例）做成可调项并给默认值；半分辨率、3 轮、5 抽头是适合起步的平衡点。
- 阴影先做单方向光的正交投影 + 斜率偏置 + 3×3 PCF，再考虑 CSM、级联、点光 CubeMap 或 VSM；不要一开始就上复杂方案却调不清偏置。
- 为每个 Pass 命名并加调试开关，遇到全黑时能逐 Pass 隔离；抓帧保存 trace，作为回归测试素材。

## 实战小任务

**目标（约 25 分钟）**：写一个 Python 数值脚本验证 HDR 曝光 → Reinhard/ACES → Gamma 的完整链路；再给第 7 章 demo 加一个键盘切换的色调映射模式（Reinhard / ACES / 仅 Gamma），并用日志确认模式切换生效。

**步骤 1：写并运行数值脚本**：

```python
# tools/tonemap_check.py —— 验证 HDR → 曝光 → 色调映射 → Gamma
def aces(x):
    return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14))

def clamp(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))

def reinhard(x):
    return x / (1.0 + x)

def gamma(x, g=2.2):
    return x ** (1.0 / g)

hdr = (6.0, 2.0, 0.5)
exposure = 0.5
lin = tuple(c * exposure for c in hdr)
print("linear   :", tuple(round(c, 4) for c in lin))

for name, fn in (("reinhard", reinhard), ("aces", aces)):
    mapped = tuple(fn(c) for c in lin)
    encoded = tuple(gamma(max(c, 0.0)) for c in mapped)
    print(f"{name:8s}: mapped={tuple(round(c,4) for c in mapped)} "
          f"encoded={tuple(round(c,4) for c in encoded)}")

# 预期：
# linear  : (3.0, 1.0, 0.25)
# reinhard: mapped=(0.75, 0.5, 0.2) encoded=(0.8774, 0.7297, 0.4812)
# aces    : mapped=(0.9537, 0.8038, 0.3741) encoded=(0.9787, 0.9055, 0.6396)
```

```bash
python3 tools/tonemap_check.py
```

**步骤 2：给合成着色器加模式开关**。在 `composite.frag` 里加 `uniform int uToneMode;`，并保留三种模式：

```glsl
// composite.frag 关键部分
uniform int uToneMode; // 0 = Reinhard, 1 = ACES, 2 = 仅 Gamma（调试用）
uniform float uExposure;
uniform float uBloomStrength;
uniform sampler2D uScene;
uniform sampler2D uBloom;
in vec2 vUV;
out vec4 FragColor;

void main() {
    vec3 hdr = texture(uScene, vUV).rgb + texture(uBloom, vUV).rgb * uBloomStrength;
    vec3 c = hdr * uExposure;
    if (uToneMode == 0)      c = c / (1.0 + c);
    else if (uToneMode == 1) c = clamp((c * (2.51 * c + 0.03)) /
                                       (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
    // mode 2：不做色调映射，仅做 Gamma，用来对比“高光被切掉”的效果
    c = pow(max(c, 0.0), vec3(1.0 / 2.2));
    FragColor = vec4(c, 1.0);
}
```

**步骤 3：加键盘切换**（GLFW 回调或主循环轮询均可）：

```cpp
// 在主循环里轮询按键；按 1/2/3 切换，日志确认
static int toneMode = 1; // 默认 ACES
if (glfwGetKey(window, GLFW_KEY_1) == GLFW_PRESS) toneMode = 0;
if (glfwGetKey(window, GLFW_KEY_2) == GLFW_PRESS) toneMode = 1;
if (glfwGetKey(window, GLFW_KEY_3) == GLFW_PRESS) toneMode = 2;
compositeShader.setInt("uToneMode", toneMode);
std::cout << "[Composite] toneMode=" << toneMode << " exposure=" << exposure << "\n";
```

**预期现象**：按 1 时高光偏平、整体对比略低；按 2 时高光更有层次、中间调更亮；按 3 时最亮区域直接切白，暗部与中间调也会更“硬”。把 `uExposure` 调到 0.3 与 1.0 对比，观察暗部与高光如何移动。注意每次切换后日志应打印当前模式，避免“按键无效却以为是 shader 问题”。

**验收标准**：`tonemap_check.py` 输出与预期完全一致（四舍五入到 4 位小数）；demo 中按 1/2/3 画面观感有可辨差异，日志同步变化；关掉 Bloom（`uBloomStrength=0`）后切换模式仍正常，说明没有把 Bloom 与色调映射耦合错。扩展：把升/降曝光绑定到 `[` 和 `]`，并记录 1% low 帧时间，观察全屏 Pass 与分辨率对性能的影响。

## 本章小结

- FBO 是附件容器而非存储本身：颜色/深度/模板可挂纹理或 RBO，纹理留给采样、RBO 留给测试；附件尺寸必须一致，绑定后同步视口并做完整性检查。
- 后处理以全屏三角形为画布，核心是离散卷积；高斯核可分离，9×9 的 81 次采样可降为 18 次；后处理纹理用 clamp，纹素尺寸用 `textureSize` 算。
- HDR 用 `GL_RGBA16F` 保留大于 1.0 的线性辐射度；Reinhard 简单但平，ACES 拟合有 S 形对比但需 clamp；色调映射在 Gamma 之前，编码只能做一次。
- Bloom 的数据流是“亮部提取 → 半分辨率乒乓高斯 → 线性相加 → 色调映射”，必须双 FBO 交替读写以避免反馈环；软膝阈值避免泛光边缘跳变。
- 阴影映射先以光源视角写深度贴图，再回投到 `[0,1]` 比较；斜率缩放偏置由纹素跨度与 `tanθ` 推导，兼治 Acne 与 Peter Panning，3×3 PCF 软化边缘。
- 排查顺序：先看 FBO 完整性与视口 → 再逐 Pass 调试视图 → 再查色彩空间/顺序 → 最后调偏置、阈值与分辨率。抓帧与数值脚本比“盯画面猜”可靠。

## 动手练习与思考题

1. **附件显存预算**：某场景以 2560×1440 渲染。它需要：一张 `GL_RGBA16F` 场景颜色纹理、一个 `GL_DEPTH_COMPONENT24` 深度 RBO、两张半分辨率 `GL_RGBA16F` 乒乓 Bloom 纹理，以及一张 2048×2048 的 `GL_DEPTH_COMPONENT24` 阴影贴图。请分别计算各项占用与总显存（以 MiB 表示）。

<details>
<summary>参考答案与解题思路</summary>

先算单帧场景附件：

- 场景颜色：$2560 \times 1440 \times 8 = 29{,}491{,}200\text{ B} = 28.125\text{ MiB}$；
- 场景深度：$2560 \times 1440 \times 4 = 14{,}745{,}600\text{ B} = 14.0625\text{ MiB}$；
- Bloom 两张半分辨率（$1280 \times 720$）：每张 $1280 \times 720 \times 8 = 7{,}372{,}800\text{ B} = 7.03125\text{ MiB}$，共 $14.0625\text{ MiB}$；
- 阴影贴图：$2048 \times 2048 \times 4 = 16{,}777{,}216\text{ B} = 16\text{ MiB}$。

合计：

$$
28.125 + 14.0625 + 14.0625 + 16 = \mathbf{72.25\text{ MiB}}
$$

若把场景深度换成深度纹理供 SSAO 使用，显存不变（同样按 32 位存储），但换来可采样性；若把阴影图从 2048 降到 1024，可省 $12\text{ MiB}$，但每个纹素覆盖的世界范围翻倍，阴影边缘会更粗糙，需要更大 PCF 半径补偿。

</details>

2. **色调映射手算**：某 HDR 像素在线性空间为 `(6.0, 2.0, 0.5)`，曝光系数取 0.5。分别用 Reinhard 与 ACES 拟合式做逐通道映射，并对结果做 2.2 的 Gamma 编码。比较两种曲线下红通道的最终屏幕编码值。

<details>
<summary>参考答案与解题思路</summary>

曝光后线性值为 $(3.0, 1.0, 0.25)$。

**Reinhard**：逐通道 $L/(1+L)$：

$$
\left(\frac{3}{4},\; \frac{1}{2},\; \frac{0.25}{1.25}\right) = (0.7500,\; 0.5000,\; 0.2000)
$$

**ACES**：逐通道代入 $f(x)=x(2.51x+0.03)/(x(2.43x+0.59)+0.14)$：

- $x=3$：$3 \times 7.56 / (3 \times 7.88 + 0.14) = 22.68 / 23.78 \approx 0.9537$；
- $x=1$：$2.54 / 3.16 \approx 0.8038$；
- $x=0.25$：$0.25 \times 0.6575 / (0.25 \times 1.1975 + 0.14) \approx 0.1644 / 0.4394 \approx 0.3741$。

结果 $(0.9537, 0.8038, 0.3741)$。

再做 Gamma $2.2$ 编码（$c^{1/2.2}$）：

- Reinhard 红通道：$0.75^{0.4545} \approx \mathbf{0.8774}$；
- ACES 红通道：$0.9537^{0.4545} \approx \mathbf{0.9787}$。

ACES 把 $3.0$ 的高光保留成接近 $0.98$ 的亮红，而 Reinhard 只有 $0.88$；绿通道 ACES 编码后约 $0.9055$，蓝通道约 $0.6396$。可见 ACES 的 S 形曲线在高光与中间调上都更“提气”，代价是暗部被抬亮、整体对比更强；选择哪条曲线取决于想要的影调风格。可以用本章 `tools/tonemap_check.py` 交叉验证。

</details>

3. **高斯核与可分离卷积**：验证本章五抽头权重之和为 1，并对一维采样序列 `[10, 40, 100, 40, 10]` 计算中心位置的加权结果。若改做 9×9 的二维高斯，直接卷积与可分离卷积各需要多少次纹理采样？

<details>
<summary>参考答案与解题思路</summary>

权重来自 $\sigma=1$ 的离散高斯归一化：

$$
w_0 + 2w_1 + 2w_2 = 0.40262 + 2 \times 0.24420 + 2 \times 0.05449 = 1.00000
$$

中心输出（对称点成对相加）：

$$
\begin{aligned}
I' &= 0.40262 \times 100 + 0.24420 \times (40+40) + 0.05449 \times (10+10) \\
   &= 40.262 + 19.536 + 1.0898 \approx \mathbf{60.888}
\end{aligned}
$$

注意序列总和为 $200$，中心值从 $100$ 被平滑到 $60.9$，能量被摊到两侧。

采样次数方面：直接二维 $9\times9$ 每像素采样 $81$ 次；可分离卷积只需水平 $9$ 次加垂直 $9$ 次，共 **18 次**，减少 $81/18 = 4.5$ 倍。若半径扩到 $r=8$，直接采样 $17^2=289$ 次，而可分离只要 $34$ 次，差距超过 $8.5$ 倍。

</details>

4. **偏置与 PCF**：在光源正交范围 `W_light=20`、阴影贴图 2048、深度范围 `z_far - z_near=6.5`、`k=1.5` 的设定下，计算 `N·L=0.5` 时的归一化偏置。若某边缘像素的 3×3 PCF 邻域中有 4 个采样被判定遮挡，求阴影因子与受光比例。再把贴图降到 1024，偏置会如何变化？

<details>
<summary>参考答案与解题思路</summary>

法线夹角满足 $\cos\theta=N\cdot L=0.5$，故 $\theta=60^\circ$、$\tan\theta=\sqrt{3}\approx1.732$。

一个纹素的世界尺寸：

$$
d = \frac{20}{2048} \approx 0.009766
$$

世界空间偏置与归一化偏置：

$$
b_{\text{world}} = 1.5 \times 0.009766 \times 1.732 \approx 0.02537
$$

$$
b_{\text{ndc}} = \frac{0.02537}{6.5} \approx \mathbf{0.00390}
$$

PCF 中 4 个被遮挡、5 个受光：

$$
s = \frac{4}{9} \approx 0.444,\qquad 1-s \approx \mathbf{0.556}
$$

即该片段约 $44.4\%$ 处于阴影、$55.6\%$ 接收直射光，边缘因此呈半透明过渡，而不是硬切换。若贴图降到 $1024$，$d$ 翻倍为 $0.01953$，斜率缩放偏置也翻倍到约 $0.00780$——这提醒我们：阴影贴图分辨率与偏置是强耦合的，换分辨率时必须同步重算或重新调参，否则会在“痤疮”与“悬浮”之间反复横跳。

</details>
