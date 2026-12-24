---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 5
series_title: OpenGL
tags: [OpenGL, 图形编程, 着色器, PBR]
title: OpenGL 05 · 3D 坐标系、MVP 变换与自由摄像机
summary: 以程序员视角打通 MVP 与自由相机：学完能写出可运行的 Camera 类，会按时间差调移动、能排查 Z-Fighting 与万向锁，附 C++/GLSL 代码、调试命令与面试速查。
---

## 本章目标与前置知识

第 4 章结束时，我们已经能让一张纹理正确完成 sRGB 解码并铺满屏幕，但那个矩形始终躺在 z=0 的平面上，相机也钉死在原点。真正的三维场景需要把成百上千个物体摆进同一个世界，还要让玩家像第一人称游戏那样走动、环顾、用滚轮拉近视野。这一章最容易写成“矩阵推导课”，但对大多数读者来说，真正要带走的是三件事：矩阵按什么顺序乘、相机状态怎么封装、画面歪了/黑了/闪了先查哪里。学完本章，你应当能够：

- 把模型、观察、投影矩阵正确接进顶点着色器，看到画面拉长、消失或翻转时，能在 5 分钟内定位到具体环节。
- 写出一个可复用的 `Camera` 类：键盘移动、鼠标环顾、滚轮缩放、俯仰钳制，并且不把 GL 调用混进相机逻辑。
- 用 `deltaTime` 写出帧率无关的移动与冲刺，知道为什么要钳制帧间隔、为什么斜向要归一化。
- 用一句话解释清楚透视深度为什么挤在近平面、Z-Fighting 从哪里来，并能说出三种以上修复手段。
- 面试能答出 MVP 顺序、观察矩阵为什么是相机变换的逆、万向锁到底是“矩阵的锅”还是“参数化的锅”。
- 能跑通本章的旋转立方体示例，并用调试输出定位 aspect、FOV、相机位置与朝向问题。

**前置知识**：第 2 章的 VAO/VBO/EBO、第 3 章的 GLSL 与 `Shader` 封装、第 4 章的 sRGB 线性工作流；熟悉矩阵乘法、向量点积、叉积与齐次坐标。不熟也没关系，先把代码跑起来，再回来看折叠的推导。

## 程序员视角：这章用在哪

这一章几乎就是图形/游戏客户端岗位的“日常空气”。相机控制出现在 FPS/TPS 游戏、模型查看器、CAD 与数字孪生、点云浏览、AR 标注、GIS 三维地图、全景视频播放器里；Shader 里的 `uModel/uView/uProjection` 是这些场景的共同语言。常见技术栈无非几种：C++ 侧是 GLM + GLFW/GLAD，或 SDL + 自写数学库；Web 侧是 three.js/Babylon.js（内部同样有 `Matrix4.lookAt` 与 `PerspectiveCamera`）；引擎侧 Unity 的 `Transform`/`Camera`、Unreal 的 `FMinimalViewInfo` 也都遵循同一套“模型→观察→裁剪”的拆分。你以后换到 Vulkan、DirectX 或 Metal，概念不变，只是深度范围、坐标轴朝向和采样 API 有差异。

“不做算法工程师，学线代干嘛？”——因为这里用到的不是证明，而是**排错的词汇表**。当画面拉伸，你要立刻想到 aspect 没更新；当物体在相机背后翻出来，你要想到透视除法被提前做了；当远处闪烁，你要想到深度非线性与近平面；当相机抬头到 90° 画面炸掉，你要想到参数化奇点。这些判断都不需要你手推特征值，但需要你认得逆、转置、叉积、归一化和“列主序从右往左乘”。面试里的图形岗也几乎必问 MVP 顺序、LookAt 实现、深度精度和万向锁，能讲清工程后果比背矩阵元素更加分。真正可以跳过的是纯符号推导与矩阵逐项展开——折叠块里都保留着，等你要写自定义投影或研究反向 Z 时再点开；第一遍先把代码跑通、把数值验证跑通。

- 想快速入行：先掌握 `lookAt`/`perspective`/`deltaTime`/相机状态管理，这一章的主流程就够用。
- 做引擎或中间件：补看 LookAt 的逆变换推导、深度分布与反向 Z，这些决定阴影和深度测试的上限。
- 做移动端或 Web：重点练 FOV、aspect、DPI 与触控/陀螺仪输入，别把鼠标回调硬编码成唯一输入。
- 做音视频/全景：相机本质是“观察矩阵 + 投影”，全景球/鱼眼只是换投影方式。
- 线代课里的“不务正业”：把矩阵当 API 和调试单位，先知道每个矩阵改变什么，再决定要不要推导。

## 六个空间：一个顶点从模型到像素的旅程

GPU 并不直接理解“一个立方体摆在房间中央”。顶点着色器只负责输出一个齐次坐标 `gl_Position`，之后的裁剪、透视除法、视口映射全部由硬件固定阶段完成。为了让每一步只关心一件事，图形学把顶点的一生拆成六个空间：

1. **局部空间（Local / Object Space）**：建模软件里顶点的原始坐标，通常以物体自己的原点为中心。模型矩阵 M 把物体摆进场景，它由平移、旋转、缩放复合而成。
2. **世界空间（World Space）**：整个场景共享的统一坐标系。光源位置、物体位置、相机位置都写在这里；光照若在世界空间计算，法线与光向也必须统一在世界空间。
3. **观察空间（View / Eye Space）**：把相机搬到原点、让相机朝 -Z 看、+Y 朝上之后得到的坐标。变换矩阵 V 恰好是相机自身世界变换的逆，因此“移动相机”等价于“把整个世界朝相反方向移动”。
4. **裁剪空间（Clip Space）**：顶点着色器输出的是齐次坐标，也就是 `P * V * M * vec4(pos, 1.0)` 的结果。此时还不能直接除以 w（齐次分量），硬件会先在齐次空间中裁剪掉视锥外的部分，避免相机背后的顶点在除法后“翻转”到屏幕上。
5. **NDC（Normalized Device Coordinates）**：裁剪之后执行透视除法，把 x、y、z 分别除以 w。OpenGL 约定三个分量都落在 `[-1, 1]`，其中 z=-1 对应近平面，z=+1 对应远平面。
6. **屏幕空间（Screen Space）**：通过视口变换把 NDC 映射到窗口像素。视口左下角为 `(x0, y0)`、宽高为 `W × H`，默认深度范围下窗口深度落在 `[0, 1]`。

```svg
<!-- caption: 图 5-1：局部→世界→观察→裁剪→NDC→屏幕六空间变换链与各矩阵职责 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr5a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr5t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="400" y="28" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">OpenGL 六空间变换链：一个顶点如何走到屏幕像素</text>

  <!-- Six space boxes -->
  <g text-anchor="middle">
    <rect x="28" y="56" width="110" height="58" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
    <text x="83" y="79" font-size="12" font-weight="700" fill="var(--svg-amber)">局部空间</text>
    <text x="83" y="96" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">Local</text>

    <rect x="154" y="56" width="110" height="58" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
    <text x="209" y="79" font-size="12" font-weight="700" fill="var(--svg-accent)">世界空间</text>
    <text x="209" y="96" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">World</text>

    <rect x="280" y="56" width="110" height="58" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
    <text x="335" y="79" font-size="12" font-weight="700" fill="var(--svg-green)">观察空间</text>
    <text x="335" y="96" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">View</text>

    <rect x="406" y="56" width="110" height="58" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
    <text x="461" y="79" font-size="12" font-weight="700" fill="var(--svg-teal)">裁剪空间</text>
    <text x="461" y="96" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">Clip (x,y,z,w)</text>

    <rect x="532" y="56" width="110" height="58" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
    <text x="587" y="79" font-size="12" font-weight="700" fill="var(--svg-rose)">NDC</text>
    <text x="587" y="96" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">÷ w 之后</text>

    <rect x="658" y="56" width="110" height="58" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
    <text x="713" y="79" font-size="12" font-weight="700" fill="var(--svg-ink)">屏幕空间</text>
    <text x="713" y="96" font-size="10" fill="var(--svg-ink)" font-family="var(--font-mono)">Screen</text>
  </g>

  <!-- Arrows between boxes -->
  <line x1="140" y1="85" x2="151" y2="85" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr5a)"/>
  <line x1="266" y1="85" x2="277" y2="85" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr5a)"/>
  <line x1="392" y1="85" x2="403" y2="85" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr5a)"/>
  <line x1="518" y1="85" x2="529" y2="85" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#arr5t)"/>
  <line x1="644" y1="85" x2="655" y2="85" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#arr5a)"/>

  <!-- Operator pills -->
  <g text-anchor="middle" font-size="10" font-family="var(--font-mono)">
    <rect x="103" y="128" width="86" height="22" rx="11" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.1"/>
    <text x="146" y="143" fill="var(--svg-accent)">× M_model</text>
    <rect x="229" y="128" width="86" height="22" rx="11" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.1"/>
    <text x="272" y="143" fill="var(--svg-accent)">× V_view</text>
    <rect x="355" y="128" width="86" height="22" rx="11" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.1"/>
    <text x="398" y="143" fill="var(--svg-accent)">× P_proj</text>
    <rect x="481" y="128" width="86" height="22" rx="11" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.1"/>
    <text x="524" y="143" fill="var(--svg-teal)">÷ w</text>
    <rect x="607" y="128" width="86" height="22" rx="11" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.1"/>
    <text x="650" y="143" fill="var(--svg-amber)">× viewport</text>
  </g>

  <!-- Lower left panel -->
  <rect x="24" y="166" width="368" height="136" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="40" y="188" font-size="11.5" font-weight="700" fill="var(--svg-ink)">裁剪空间：齐次裁剪与透视除法</text>
  <g font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">
    <text x="40" y="212">裁剪条件：-w ≤ x, y, z ≤ w</text>
    <text x="40" y="234">w = -z_view（相机前方 w &gt; 0）</text>
    <text x="40" y="256">NDC = clip.xyz / clip.w</text>
    <text x="40" y="278">x, y, z ∈ [-1, 1]（OpenGL）</text>
  </g>
  <!-- NDC cube icon -->
  <g>
    <rect x="300" y="220" width="50" height="50" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
    <rect x="318" y="208" width="50" height="50" fill="none" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="4 2"/>
    <line x1="300" y1="220" x2="318" y2="208" stroke="var(--svg-accent)" stroke-width="1.1"/>
    <line x1="350" y1="220" x2="368" y2="208" stroke="var(--svg-accent)" stroke-width="1.1"/>
    <line x1="350" y1="270" x2="368" y2="258" stroke="var(--svg-accent)" stroke-width="1.1"/>
    <line x1="300" y1="270" x2="318" y2="258" stroke="var(--svg-accent)" stroke-width="1.1"/>
    <text x="335" y="292" text-anchor="middle" font-size="10" fill="var(--svg-muted)">NDC 立方体</text>
  </g>

  <!-- Lower right panel -->
  <rect x="408" y="166" width="368" height="136" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="424" y="188" font-size="11.5" font-weight="700" fill="var(--svg-ink)">NDC → 屏幕：视口映射</text>
  <g font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">
    <text x="424" y="212">x_s = (x_ndc + 1)/2 · W + x0</text>
    <text x="424" y="234">y_s = (y_ndc + 1)/2 · H + y0</text>
    <text x="424" y="256">z_win = (z_ndc + 1)/2</text>
    <text x="424" y="278">glViewport(x0, y0, W, H)</text>
  </g>
  <!-- Viewport icon -->
  <g>
    <rect x="672" y="206" width="84" height="64" rx="3" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
    <rect x="696" y="224" width="36" height="28" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
    <text x="714" y="242" text-anchor="middle" font-size="10" fill="var(--svg-accent)">NDC</text>
    <text x="714" y="290" text-anchor="middle" font-size="10" fill="var(--svg-muted)">视口 W × H 像素</text>
  </g>

  <!-- Bottom notes -->
  <text x="28" y="326" font-size="10.5" fill="var(--svg-ink)">列主序矩阵从右向左作用：v_clip = P · V · M · v_local；透视除法由硬件在裁剪之后完成。</text>
  <text x="28" y="345" font-size="10.5" fill="var(--svg-muted)">顶点着色器只输出 gl_Position，不要在着色器里手动除以 w，否则会破坏裁剪与透视校正插值。</text>
</svg>
```

把整条链写成矩阵乘法就是上面那条式子：顶点着色器里写 `projection * view * model * vec4(pos, 1.0)`，虽然看起来从左往右，实际作用顺序是先模型、再观察、最后投影。GLM 是列主序，矩阵不满足交换律，顺序写反的典型症状是“物体绕世界原点转”或“相机一动画面飞走”。第 2~4 章的 2D 顶点直接写在 `[-1, 1]` 内，相当于跳过了前四个空间；从本章起，顶点着色器才真正承担完整 MVP。

| 阶段 | 作用 | 典型调用 | 是否改变 w |
| --- | --- | --- | --- |
| 模型矩阵 M | 局部空间 → 世界空间 | `translate * rotate * scale` | 否，保持 w=1 |
| 观察矩阵 V | 世界空间 → 观察空间 | `glm::lookAt(eye, center, up)` | 否，保持 w=1 |
| 投影矩阵 P | 观察空间 → 裁剪空间 | `glm::perspective(...)` | 是，写入 -z_view |
| 透视除法 | 裁剪空间 → NDC | GPU 固定阶段 | 归一化为 1 |
| 视口变换 | NDC → 屏幕像素 | `glViewport(x0, y0, W, H)` | 不适用 |

一个常见误解是“透视投影负责近大远小”。严格地说，投影矩阵只完成线性变换并写入 `w = -z_view`，真正让远处物体变小的是紧接着的除法。这也解释了为什么在顶点着色器里手动执行 `pos.xyz /= pos.w` 是危险操作：除法一旦提前，裁剪就失去了齐次坐标的保护，而且 GPU 的透视校正插值与深度插值都会失效。调试时看到“相机背后的物体突然翻到屏幕上”“三角形被拉成奇怪的长条”，优先检查这一点。

<details>
<summary>数学推导（可选看）：齐次坐标、裁剪条件与视口映射的完整公式</summary>

#### 齐次坐标与裁剪

透视投影矩阵把观察空间点 $(x,y,z,1)$ 变成四维齐次坐标，其中第四分量 $w$ 记录“这个点离相机多远”。裁剪在除法之前发生，条件为：

$$
-w \le x \le w,\qquad -w \le y \le w,\qquad -w \le z \le w
$$

相机前方的点 $w>0$；相机背后的点 $w<0$。如果先做透视除法再裁剪，背后点的 $x/w$ 会把符号翻转，正好“翻”到屏幕另一侧，且深度插值会错乱。硬件先做齐次裁剪，再把每个顶点除以自己的 $w$，因此透视校正插值才能正确工作。

#### 透视除法与视口映射

裁剪后执行 $v_{\text{ndc}} = (x/w,\; y/w,\; z/w)$，随后映射到窗口：

$$
x_s = \frac{x_{\text{ndc}}+1}{2}W + x_0,\qquad
y_s = \frac{y_{\text{ndc}}+1}{2}H + y_0,\qquad
z_{\text{win}} = \frac{z_{\text{ndc}}+1}{2}
$$

默认深度范围为 $[0,1]$，对应 $z_{\text{win}}$ 的映射。注意屏幕坐标的 $y$ 轴与窗口系统关系：OpenGL 视口原点是左下角，而 GLFW 的鼠标坐标原点是左上角，所以鼠标的 $y$ 需要反号再用于 pitch。

#### 行列主序与乘法顺序

GLM 以列主序存储矩阵，`M * v` 等价于把 $M$ 的列按 $v$ 的分量线性组合。`P * V * M * v` 从右向左结合，先施加 $M$。若写成 `M * V * P * v`，则相当于先投影再模型变换，结果在几何上没有意义。排查顺序问题时，可以直接在 CPU 上对一个已知点做一次矩阵乘法并与预期坐标比对。

</details>

## 从 Right / Up / Forward 推导 LookAt

`glm::lookAt(eye, center, up)` 看起来像黑盒，其实只做了三件事：构造一组正交基、求逆、填矩阵。设相机位置为 eye、注视目标为 center、世界上方向为 up，先得到三个相机基向量：

$$
\mathbf{f} = \operatorname{normalize}(\mathbf{c}-\mathbf{e}),\qquad
\mathbf{r} = \operatorname{normalize}(\mathbf{f}\times\mathbf{u}_w),\qquad
\mathbf{u} = \mathbf{r}\times\mathbf{f}
$$

这里的 forward（前向）指向相机所看的方向，而 OpenGL 相机习惯沿 -Z 观察，所以相机的局部 Z 轴是 `-forward`。代码里更常见的调用是 `glm::lookAt(position, position + front, up)`，因为相机类只保存位置与朝向；但阴影贴图、切线空间和自定义 view 矩阵都会反复用到 right、up、forward 这三个向量，所以建议至少手算一次。

拿相机在 `(0, 2, 5)`、看向原点、世界上方向 `(0, 1, 0)` 试一下：视线方向归一化后约为 `(0, -0.3714, -0.9285)`；右向量为 `(1, 0, 0)`；上向量约为 `(0, 0.9285, -0.3714)`。用 `glm::lookAt` 得到观察矩阵后，把目标点 `(0, 0, 0)` 乘进去应得到 `(0, 0, -5.3853)`——目标正好落在相机正前方；把相机自身 `(0, 2, 5)` 乘进去应回到原点。**这两个校验点可以快速验证任何手推或手写的 LookAt 是否正确**，下面的自检脚本也用了同样的断言。

```cpp
// tests/lookat_check.cpp —— 验证 LookAt 的两个不变量
#include <glm/glm.hpp>
#include <glm/gtc/matrix_transform.hpp>
#include <cmath>
#include <iostream>

int main() {
    const glm::vec3 eye(0.0f, 2.0f, 5.0f);
    const glm::mat4 V = glm::lookAt(eye, glm::vec3(0.0f), glm::vec3(0.0f, 1.0f, 0.0f));

    const glm::vec4 cam  = V * glm::vec4(eye, 1.0f);       // 相机自身 → 原点
    const glm::vec4 tgt  = V * glm::vec4(0.0f, 0.0f, 0.0f, 1.0f); // 目标 → -Z 轴
    std::cout << "camera  -> (" << cam.x << ", " << cam.y << ", " << cam.z << ")\n";
    std::cout << "target  -> (" << tgt.x << ", " << tgt.y << ", " << tgt.z << ")\n";
    const float dist = std::sqrt(29.0f);
    std::cout << "expect target.z = " << -dist << "\n";
    return (cam == glm::vec4(0, 0, 0, 1) &&
            std::abs(tgt.x) < 1e-5f && std::abs(tgt.y) < 1e-5f &&
            std::abs(tgt.z + dist) < 1e-4f) ? 0 : 1;
}
```

```bash
# 编译并运行（GLM 为纯头文件库；路径按你的项目调整）
g++ -std=c++17 -Iexternal/glm tests/lookat_check.cpp -o build/lookat_check
./build/lookat_check
# 预期输出：
# camera  -> (0, 0, 0)
# target  -> (0, 0, -5.38516)
# expect target.z = -5.38516
```

```svg
<!-- caption: 图 5-2：LookAt 正交基的构造与 yaw/pitch 参数化下的万向锁奇异点 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg" font-family="var(--font-sans)">
  <defs>
    <marker id="arr5f" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr5u" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr5r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="arr5m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="10" fill="var(--svg-bg)" stroke="var(--svg-border)" stroke-width="1"/>

  <!-- Left panel: basis -->
  <rect x="24" y="46" width="374" height="294" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="211" y="68" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">LookAt：由 Right / Up / Forward 建立正交基</text>

  <!-- world up dashed -->
  <line x1="170" y1="230" x2="170" y2="150" stroke="var(--svg-muted)" stroke-width="1.3" stroke-dasharray="4 3" marker-end="url(#arr5m)"/>
  <text x="178" y="146" font-size="10" fill="var(--svg-muted)" font-family="var(--font-mono)">worldUp</text>

  <!-- f, r, u arrows -->
  <line x1="170" y1="230" x2="310" y2="185" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr5f)"/>
  <text x="318" y="184" font-size="11" fill="var(--svg-accent)" font-family="var(--font-mono)">forward f</text>

  <line x1="170" y1="230" x2="240" y2="280" stroke="var(--svg-teal)" stroke-width="2" marker-end="url(#arr5r)"/>
  <text x="246" y="294" font-size="11" fill="var(--svg-teal)" font-family="var(--font-mono)">right r</text>

  <line x1="170" y1="230" x2="130" y2="150" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr5u)"/>
  <text x="122" y="146" text-anchor="end" font-size="11" fill="var(--svg-green)" font-family="var(--font-mono)">up u</text>

  <circle cx="170" cy="230" r="4" fill="var(--svg-ink)"/>
  <text x="154" y="224" text-anchor="end" font-size="10" fill="var(--svg-muted)">eye</text>

  <text x="40" y="316" font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">r = normalize(f × worldUp)    u = r × f</text>
  <text x="40" y="332" font-size="10.5" fill="var(--svg-muted)">f = normalize(target − eye)；r、u、−f 构成右手系</text>

  <!-- Right panel: yaw/pitch sphere -->
  <rect x="410" y="46" width="366" height="294" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="593" y="68" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">yaw / pitch 参数化与万向锁</text>

  <circle cx="593" cy="158" r="62" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <line x1="593" y1="86" x2="593" y2="232" stroke="var(--svg-muted)" stroke-width="1.2" stroke-dasharray="3 3"/>
  <ellipse cx="593" cy="158" rx="62" ry="18" fill="none" stroke="var(--svg-accent)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <line x1="593" y1="158" x2="638" y2="123" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#arr5u)"/>
  <text x="644" y="121" font-size="11" fill="var(--svg-green)" font-family="var(--font-mono)">f</text>

  <circle cx="593" cy="97" r="4" fill="var(--svg-rose)"/>
  <text x="622" y="101" font-size="10" fill="var(--svg-rose)">pitch = +90°：基退化</text>
  <text x="658" y="176" font-size="10" fill="var(--svg-accent)" font-family="var(--font-mono)">yaw 绕 Y 轴</text>
  <text x="426" y="88" font-size="10" fill="var(--svg-green)" font-family="var(--font-mono)">pitch 绕局部 X 轴</text>

  <g font-size="10.5" fill="var(--svg-ink)" font-family="var(--font-mono)">
    <text x="426" y="244">f = (cos p·cos y, sin p, cos p·sin y)</text>
    <text x="426" y="262" fill="var(--svg-rose)">pitch = 90° ⇒ f = (0, 1, 0)，与 yaw 无关</text>
    <text x="426" y="280">此时 yaw 轴与视线重合，失去一个自由度</text>
    <text x="426" y="298">FPS：pitch 钳制 ±89°；自由相机：用四元数</text>
    <text x="426" y="316" fill="var(--svg-muted)">鼠标：yaw += dx·s；pitch += (−dy)·s</text>
    <text x="426" y="334" fill="var(--svg-muted)">初始 yaw = −90° 时 f = (0, 0, −1)</text>
  </g>
</svg>
```

<details>
<summary>数学推导（可选看）：LookAt 是相机世界变换的逆，以及手算与退化条件</summary>

#### 正交基的三个条件

相机基向量必须满足：长度都为 $1$、两两点积为 $0$、且 $(\mathbf{r},\mathbf{u},-\mathbf{f})$ 构成右手系，即 $\mathbf{r}\times\mathbf{u}=-\mathbf{f}$。先取 $\mathbf{f}$ 方向，再让 $\mathbf{r}$ 垂直于 $\mathbf{f}$ 与世界上方向，最后用 $\mathbf{u}=\mathbf{r}\times\mathbf{f}$ 补齐。$-\mathbf{f}$ 作为相机局部 $Z$ 轴，是因为 OpenGL 观察空间朝 $-Z$ 看。

构造 $\mathbf{r}=\operatorname{normalize}(\mathbf{f}\times\mathbf{u}_w)$ 相当于对 $\mathbf{u}_w$ 做一次 Gram-Schmidt 正交化，丢掉它与 $\mathbf{f}$ 平行的分量；如果 $\mathbf{u}_w$ 本身与 $\mathbf{f}$ 平行，叉积为零向量，整个基退化。工程上还要求 $\mathbf{e}\ne\mathbf{c}$，否则 $\mathbf{f}$ 长度为零。LookAt 应在入口处理这两种退化，或由调用方保证。

#### 相机世界变换与观察矩阵

相机自身的世界变换可以写成“把相机局部坐标轴当作世界基向量”的矩阵：

$$
C = \begin{pmatrix}
r_x & u_x & -f_x & e_x\\
r_y & u_y & -f_y & e_y\\
r_z & u_z & -f_z & e_z\\
0 & 0 & 0 & 1
\end{pmatrix}
$$

观察矩阵是它的逆 $V = C^{-1}$。因为旋转块正交，逆等于转置，平移部分为 $-R^\top \mathbf{e}$，展开后得到 LookAt 的标准形式：

$$
V = \begin{pmatrix}
r_x & r_y & r_z & -\mathbf{r}\cdot\mathbf{e}\\
u_x & u_y & u_z & -\mathbf{u}\cdot\mathbf{e}\\
-f_x & -f_y & -f_z & \mathbf{f}\cdot\mathbf{e}\\
0 & 0 & 0 & 1
\end{pmatrix}
$$

#### 手算一组 LookAt

取 $\mathbf{e}=(0,2,5)$、$\mathbf{c}=(0,0,0)$、$\mathbf{u}_w=(0,1,0)$。目标方向 $\mathbf{c}-\mathbf{e}=(0,-2,-5)$，长度 $\sqrt{29}\approx 5.3852$，因此：

$$
\mathbf{f} = (0,\,-0.3714,\,-0.9285)
$$

叉积 $\mathbf{f}\times\mathbf{u}_w = (0.9285, 0, 0)$，归一化得 $\mathbf{r}=(1,0,0)$；再算 $\mathbf{u}=\mathbf{r}\times\mathbf{f}=(0,\,0.9285,\,-0.3714)$。三个平移分量分别是：

$$
-\mathbf{r}\cdot\mathbf{e} = 0,\qquad -\mathbf{u}\cdot\mathbf{e} = -(0.9285\times 2 - 0.3714\times 5) = 0,
$$

$$
\mathbf{f}\cdot\mathbf{e} = -0.3714\times 2 - 0.9285\times 5 = -5.3853
$$

于是：

$$
V = \begin{pmatrix}
1 & 0 & 0 & 0\\
0 & 0.9285 & -0.3714 & 0\\
0 & 0.3714 & 0.9285 & -5.3853\\
0 & 0 & 0 & 1
\end{pmatrix}
$$

把目标点 $(0,0,0)$ 乘进去，得到 $(0,0,-5.3853)$：目标正好落在相机正前方 $5.385$ 处的 $-Z$ 轴上；把相机自身 $(0,2,5)$ 乘进去则回到原点。GLM 的 `glm::lookAt` 与上面的公式一致。若你想把“相机绕目标旋转”做成轨道相机，更常见的是由球坐标算出 `eye`，再调用 `glm::lookAt(eye, center, up)`，而不是自己拼矩阵。

</details>

## 透视投影、右手坐标与非线性深度

OpenGL 默认采用**右手坐标系**：+X 向右、+Y 向上、+Z 从屏幕指向观察者，因此相机自然朝 -Z 看。透视投影矩阵把观察空间中的视锥映射到裁剪空间，GLM 的 `glm::perspective(fovY, aspect, near, far)` 生成：

$$
P = \begin{pmatrix}
\dfrac{1}{a\tan(\text{fov}/2)} & 0 & 0 & 0\\
0 & \dfrac{1}{\tan(\text{fov}/2)} & 0 & 0\\
0 & 0 & \dfrac{f+n}{n-f} & \dfrac{2fn}{n-f}\\
0 & 0 & -1 & 0
\end{pmatrix}
$$

其中 `a = W/H` 是宽高比，`n` 与 `f` 是近、远平面到相机的正距离，`fov` 是**垂直**视场角（GLM 的第一个参数）。观察空间点乘上 P 后，w 分量变成 `-z`，透视除法给出：

$$
x_{\text{ndc}} = \frac{x}{a\tan(\text{fov}/2)\cdot(-z)},\qquad
y_{\text{ndc}} = \frac{y}{\tan(\text{fov}/2)\cdot(-z)}
$$

确实实现了“距离越远，同样的 x、y 投影越小”。取 `fov=60°`、`a=16/9`，则 `tan 30° ≈ 0.5774`，`a·tan 30° ≈ 1.0264`。点 `(1, 1, -2)` 的投影约为 `(0.487, 0.866)`，落在 `[-1, 1]` 内可见；同样 `x=y=1` 若放在 `z=-1`，则 y 约 `1.732`，在竖直方向被裁掉。这就是“靠近相机时视野变窄、物体容易被裁出屏幕”的定量体现。若改用水平视场角描述，换算关系、推导与数值都放在折叠块里。

实践中最常见的错误是：窗口尺寸变化时只更新 `glViewport`，却没有重新计算 `aspect`，于是画面被横向拉扁。请在每一帧用**帧缓冲物理像素宽高**计算 aspect，而不是窗口逻辑尺寸，更不要写死。

<details>
<summary>数学推导（可选看）：透视矩阵条目、水平 FOV、深度非线性与 24 位精度估算</summary>

#### 透视矩阵条目

令 $t=\tan(\text{fov}/2)$。矩阵第三行把 $z$ 映射为 $(f+n)z + 2fn$，同时第四行写入 $-z$，所以：

$$
z_{\text{ndc}} = \frac{(f+n)z + 2fn}{-z}
$$

把观察空间的 $z=-d$（$d>0$ 为到相机的正距离）代入，就得到下面的深度公式。$w=-z$ 保证相机前方的点 $w>0$。

#### 水平视场角

若需要由垂直 FOV 求水平 FOV：

$$
\text{fov}_x = 2\arctan\!\left(\tan\!\left(\frac{\text{fov}_y}{2}\right)\cdot a\right)
$$

代入 $\text{fov}_y=60^\circ$、$a=16/9$，得到 $\text{fov}_x \approx 91.5^\circ$。这也是为什么 16:9 屏幕上 60° 垂直 FOV 的观感已经很“广”。

#### 深度为什么挤在近平面附近

令 $d=-z>0$ 为相机到点的正距离，把 $z$ 分量展开并除以 $w=-z$，可得：

$$
z_{\text{ndc}} = \frac{(f+n)d - 2fn}{d(f-n)}
$$

它把 $d=n$ 映射到 $-1$、把 $d=f$ 映射到 $+1$。取 $n=0.1$、$f=100$：

| 距离 d | z_ndc | 窗口深度 (z_ndc+1)/2 |
| --- | --- | --- |
| 0.1 | -1.0000 | 0.0000 |
| 0.5 | 0.6016 | 0.8008 |
| 1 | 0.8018 | 0.9009 |
| 10 | 0.9820 | 0.9910 |
| 50 | 0.9980 | 0.9990 |
| 100 | 1.0000 | 1.0000 |

从 $0.1$ 到 $1$ 只有 $0.9$ 个单位的距离，却占掉了略高于 $90\%$ 的深度值；从 $1$ 到 $100$ 的 $99$ 个单位只分享剩下的 $10\%$。对 $d$ 求导：

$$
\frac{\mathrm{d}z_{\text{ndc}}}{\mathrm{d}d} = \frac{2fn}{d^2(f-n)}
$$

在 $n=0.1$、$f=100$ 时约为 $0.2002/d^2$。24 位深度缓冲共有 $2^{24}\approx 1.68\times 10^7$ 个级，NDC 跨度为 $2$，一级约 $1.19\times 10^{-7}$；于是世界空间中的深度分辨率约为 $\Delta d \approx 1.19\times 10^{-7} / (0.2002/d^2)$。代入可得：$d=1$ 时约 $5.95\times 10^{-7}$；$d=10$ 时约 $5.95\times 10^{-5}$；$d=100$ 时约 $5.95\times 10^{-3}$。若把近平面从 $0.1$ 压到 $0.001$，$d=10$ 处的分辨率会从约 $0.06\text{ mm}$ 恶化到约 $6\text{ mm}$，相差整整一百倍——这就是“近平面不是越小越好”的数学原因。

#### Z-Fighting 与对策

两个几乎共面的表面在屏幕上争夺同一像素的深度值，当它们的真实深度差小于当前距离的深度分辨率时，像素颜色会随视角闪烁，这就是 **Z-Fighting**。常见对策按性价比排序：把近平面推远（如从 $0.01$ 改到 $0.1$）、收紧远平面、为贴花启用 `glPolygonOffset`、避免大尺度地形的深度落点过远；现代引擎还会改用浮点深度缓冲配合**反向 Z（Reversed-Z）**，把精度重新分配回远处。本例的默认深度映射为 $z_{\text{win}}\in[0,1]$；开启反向 Z 时近平面映射到 $1$、远平面映射到 $0$，并配合 `GL_GREATER` 深度测试。

</details>

## yaw / pitch 欧拉角与万向锁

相机不需要完整的三轴旋转，第一人称视角通常只保留两个自由度：**yaw（偏航）**绕世界 Y 轴左右转头，**pitch（俯仰）**绕相机局部 X 轴上下抬头。给定弧度制的 yaw 与 pitch，前向单位向量为：

$$
\mathbf{f} = \begin{pmatrix}\cos p\cos y\\ \sin p\\ \cos p\sin y\end{pmatrix}
$$

初始取 yaw=-90°、pitch=0°，则前向为 `(0, 0, -1)`，正好朝 -Z 看。每帧再用叉积重建右向量和上向量，保证相机不会侧倾。鼠标回调里，水平位移累加到 yaw，垂直位移累加到 pitch；GLFW 的窗口坐标 y 向下增长，所以代码里用 `lastY - y` 反号，鼠标上推时 pitch 增大：

$$
y \leftarrow y + \Delta x \cdot s, \qquad p \leftarrow p - \Delta y \cdot s
$$

其中 `s` 是鼠标灵敏度（如 0.1 度/像素）。举两个数值：yaw=45°、pitch=30° 时前向约为 `(0.6124, 0.5, 0.6124)`，长度仍为 1；yaw=-90°、pitch=30° 时前向为 `(0, 0.5, -0.8660)`，即朝正前方抬头 30°。

### 万向锁：pitch 到 ±90° 时发生了什么

令 pitch=90°，此时 `cos p = 0`、`sin p = 1`，前向退化为 `(0, 1, 0)`——**无论 yaw 取什么值，相机都只能朝正上方看**。更糟的是，`cross(front, worldUp)` 中前向与世界上方向平行，叉积是零向量，归一化得到 NaN，上向量与视图矩阵随之崩坏；画面要么瞬间翻转，要么整片变黑。这就是**万向锁（Gimbal Lock）**：在 yaw/pitch 的欧拉角参数化中，两个旋转轴在极点处重合，两个角度到三维朝向的映射失去了一个自由度，你无法再通过修改 yaw 让相机绕竖直轴转动——因为绕世界 Y 轴的旋转此时恰好变成了绕视线方向的 roll。

工程上有三种处理方式：

- **钳制 pitch**：FPS 相机把俯仰限制在 `[-89°, 89°]`，既从数学上避开叉积退化，也符合人不能把脖子仰到 90° 后继续左右转头的直觉。本章的 `Camera` 类采用这一方案。
- **改用四元数**：用四元数表示朝向、用增量旋转累乘，可避免欧拉角的奇异点；但四元数仍需在交互层限制俯仰，否则相机朝向会翻滚。
- **增量基向量法**：不保存 yaw/pitch，而是每次用四元数或旋转矩阵直接旋转当前的前向、右向、上向，把朝向视为三维旋转群上的点，从根本上绕开参数化奇异。

需要强调：万向锁是**参数化方式的缺陷**，不是“用矩阵就会出问题”。矩阵与四元数表示旋转本身没有奇异点，问题只出在“用两个角度去描述三个自由度”这一步。面试时如果被追问，把这一句说清楚，比背公式更能体现理解。

<details>
<summary>数学推导（可选看）：yaw/pitch 到朝向的映射、万向锁与 89° 钳制的安全边界</summary>

令 yaw 为 $y$、pitch 为 $p$。从初始朝向 $-Z$ 出发，先绕世界 $Y$ 轴转 yaw，再绕相机局部 $X$ 轴转 pitch，得到前向向量：

$$
\mathbf{f} = \begin{pmatrix}\cos p\cos y\\ \sin p\\ \cos p\sin y\end{pmatrix}
$$

若 $p=90^\circ$，$\cos p=0$、$\sin p=1$，$\mathbf{f}=(0,1,0)$ 与 $y$ 无关。对 $y$ 求偏导在极点处为零，说明 yaw 方向上的一阶变化不改变朝向，参数化降秩。此时 $\mathbf{f}$ 与 $\mathbf{u}_w=(0,1,0)$ 平行，叉积为零向量：

$$
\mathbf{f}\times\mathbf{u}_w = \mathbf{0}
$$

归一化即产生 NaN，视图矩阵的旋转块失效。

钳制到 $p=\pm 89^\circ$ 时，$|\mathbf{f}\times\mathbf{u}_w| = \cos 89^\circ \approx 0.01745$，虽然很小但严格大于零，归一化仍安全。若需要更平滑的高仰角操作，可以把上限收到 $\pm 85^\circ$，或改用四元数并限制总俯仰。注意钳制的是**每帧累加后的 pitch**，不是单次鼠标增量；否则仍可能越过极点。

</details>

## deltaTime、帧率无关移动与滚轮 FOV

最直观的移动写法是每帧执行 `position += front * speed`。它在 60 Hz 下看起来正常，换到 144 Hz 显示器后速度会凭空变成原来的 2.4 倍。正确做法是记录相邻两帧的时间差：

$$
\Delta t = t_{\text{now}} - t_{\text{last}}, \qquad \mathbf{p}_{k+1} = \mathbf{p}_k + s\,\Delta t\,\hat{\mathbf{d}}
$$

以速度 5 单位/秒为例：60 Hz 时每帧约移动 0.0833 单位；144 Hz 时每帧约移动 0.0347 单位。两者每秒都恰好移动 5 单位。若错误地按帧加 0.1 单位，则 60 Hz 下是 6 单位/秒，144 Hz 下变成 14.4 单位/秒，同一份代码在不同屏幕上手感完全不同。

同时按住 W 与 D 时，方向向量是“前向 + 右向”。两者都是单位向量且互相垂直，直接相加的长度约为 1.414，若不归一化，斜向移动会比直行快 41%。正确写法是 `glm::normalize(front + right)`，得到 `(0.7071, 0, -0.7071)` 这样的单位方向。按住 Shift 冲刺时把速度乘以 2.5 即可，例如 5 单位/秒提升到 12.5 单位/秒。

还有两个容易被忽略的工程细节。其一，`deltaTime` 必须钳制，例如 `dt = std::min(dt, 0.1f)`：拖动窗口、切换桌面或断点调试会让 `deltaTime` 突然变成几秒，若不限制，相机会一帧穿墙或飞出场景。即使如此，实时交互仍应使用可变步长、物理模拟使用固定步长，避免把两者混在一起。其二，如果希望相机有“惯性”，可让速度按指数曲线逼近目标速度，而不是直接 `lerp(v, target, 0.1)`；后者在高刷新率下会变得迟钝。系数推导放在折叠块里。

滚轮缩放改变的是透视投影的 FOV，而不是相机位置。垂直 FOV 为 θ、距离为 d 时，屏幕可见的竖直高度约为 `2 * d * tan(θ/2)`。距离 d=3 时，45° 对应高度约 2.485；滚轮把 FOV 缩到 30° 后，高度约 1.608，可见范围缩小到原来的 64.7%，物体看起来放大了约 1.55 倍。实现上每次滚轮事件执行 `fov -= yoffset * 2.0f` 并把结果钳制在 `[20°, 90°]`，避免缩放到 0° 导致除零，或放大到 170° 产生夸张畸变。FOV 缩放与“把相机推近”并不等价：推近会改变遮挡关系与透视视差，FOV 缩放更接近摄影中的变焦，适合望远镜、狙击镜一类的交互。无论改 FOV 还是窗口宽高比，都要在每帧重新计算投影矩阵；相机类只需暴露 `GetFov()`，由渲染循环传入 `glm::perspective`。

```python
# tools/move_rate.py —— 验证帧率无关移动：不依赖任何图形库
def move(total_seconds: float, hz: float, speed: float = 5.0) -> float:
    """按固定帧间隔模拟移动，返回总位移（单位）。"""
    dt = 1.0 / hz
    pos, t = 0.0, 0.0
    while t < total_seconds - 1e-9:
        pos += speed * dt       # 正确：位移 = 速度 × 时间差
        t += dt
    return pos

for hz in (60, 144, 240):
    bad = 0.1 * hz * 1.0        # 错误：每帧固定加 0.1
    good = move(1.0, hz)
    print(f"{hz:>3} Hz | 正确位移={good:.4f} | 错误按帧位移={bad:.4f}")

# 预期输出：
#  60 Hz | 正确位移=5.0000 | 错误按帧位移=6.0000
# 144 Hz | 正确位移=5.0000 | 错误按帧位移=14.4000
# 240 Hz | 正确位移=5.0000 | 错误按帧位移=24.0000
```

<details>
<summary>数学推导（可选看）：可变步长积分、指数平滑与 FOV 可见高度</summary>

#### 为什么乘 deltaTime 就与帧率无关

把速度 $s$ 对时间积分：在时间间隔 $\Delta t$ 内位移为 $s\,\Delta t$。一秒钟由 $N$ 帧组成，每帧 $\Delta t_i$ 之和为 $1$，总位移为 $s\sum_i \Delta t_i = s$，与帧数无关。若按帧固定加 $c$，总位移为 $Nc$，帧率翻倍则总位移翻倍。

#### 指数平滑

若希望速度从 $\mathbf{v}_k$ 平滑逼近目标 $\mathbf{v}_{\text{target}}$，令每帧按时间常数 $\tau$ 收敛：

$$
\mathbf{v}_{k+1} = \mathbf{v}_k + (\mathbf{v}_{\text{target}}-\mathbf{v}_k)\left(1-e^{-\Delta t/\tau}\right)
$$

连续解为 $\mathbf{v}(t)=\mathbf{v}_{\text{target}}+(\mathbf{v}_0-\mathbf{v}_{\text{target}})e^{-t/\tau}$，所以无论帧率高低，经过相同时间后的逼近程度一致。若写成固定的 `lerp(v, target, 0.1)`，相当于把 $\tau$ 绑定到帧数，高刷新率下每秒收敛次数更多，手感会变得“过灵”或“发飘”。

#### FOV 与可见高度

透视投影在距离 $d$ 处的可见竖直高度为：

$$
h = 2d\tan\!\left(\frac{\theta}{2}\right)
$$

因此 FOV 从 $45^\circ$ 缩到 $30^\circ$ 时，可见高度之比为 $\tan 15^\circ / \tan 22.5^\circ \approx 0.647$，物体在屏幕上放大约 $1/0.647\approx 1.55$ 倍。注意这是小孔投影的几何关系，不涉及相机位置，因此不会改变遮挡层级与视差。

</details>

## 完整 Camera 类与旋转立方体

先补齐 `Shader` 类的矩阵/向量重载。第 3 章的 `Shader` 只有 `setInt`、`setFloat`、`setVec2` 与三元 `setVec3`；这一章开始需要上传 `mat4`、`mat3` 与 `glm::vec3`。把下面三个成员追加到 `Shader` 的 public 区（`getLocation` 沿用第 3 章的私有缓存函数），并包含 `<glm/gtc/type_ptr.hpp>`：

```cpp
// 追加到 Shader 类（沿用第 3 章的 getLocation 私有函数）
void setVec3(const std::string& name, const glm::vec3& v) const {
    glUniform3fv(getLocation(name), 1, glm::value_ptr(v));
}
void setMat3(const std::string& name, const glm::mat3& m) const {
    glUniformMatrix3fv(getLocation(name), 1, GL_FALSE, glm::value_ptr(m));
}
void setMat4(const std::string& name, const glm::mat4& m) const {
    glUniformMatrix4fv(getLocation(name), 1, GL_FALSE, glm::value_ptr(m));
}
```

相机类完整实现如下。它把位置、朝向、FOV、速度与灵敏度全部封装起来，对外只暴露“按键移动”“鼠标转向”“滚轮缩放”三个语义清晰的方法。注意它只依赖 GLM，不依赖任何 GL 函数，因此可以单独做单元测试：

```cpp
// Camera.hpp
#pragma once

#include <glm/glm.hpp>
#include <glm/gtc/matrix_transform.hpp>

#include <algorithm>
#include <cmath>

enum class CameraMovement { FORWARD, BACKWARD, LEFT, RIGHT, UP, DOWN };

class Camera {
public:
    explicit Camera(glm::vec3 position = glm::vec3(0.0f, 0.0f, 3.0f),
                    glm::vec3 up = glm::vec3(0.0f, 1.0f, 0.0f),
                    float yaw = -90.0f, float pitch = 0.0f)
        : m_position(position), m_worldUp(glm::normalize(up)),
          m_yaw(yaw), m_pitch(pitch) {
        UpdateCameraVectors();
    }

    [[nodiscard]] glm::mat4 GetViewMatrix() const {
        return glm::lookAt(m_position, m_position + m_front, m_up);
    }

    void ProcessKeyboard(CameraMovement direction, float deltaTime, bool sprint = false) {
        const float velocity = m_movementSpeed * deltaTime * (sprint ? 2.5f : 1.0f);
        if (direction == CameraMovement::FORWARD)  m_position += m_front * velocity;
        if (direction == CameraMovement::BACKWARD) m_position -= m_front * velocity;
        if (direction == CameraMovement::RIGHT)    m_position += m_right * velocity;
        if (direction == CameraMovement::LEFT)     m_position -= m_right * velocity;
        if (direction == CameraMovement::UP)       m_position += m_worldUp * velocity;
        if (direction == CameraMovement::DOWN)     m_position -= m_worldUp * velocity;
    }

    // xoffset、yoffset 已由回调转换为“向右为正、向上为正”
    void ProcessMouseMovement(float xoffset, float yoffset, bool constrainPitch = true) {
        m_yaw   += xoffset * m_mouseSensitivity;
        m_pitch += yoffset * m_mouseSensitivity;

        // 钳制俯仰，避开 pitch = ±90° 时叉积退化为零向量的奇异点
        if (constrainPitch) {
            m_pitch = std::clamp(m_pitch, -89.0f, 89.0f);
        }
        UpdateCameraVectors();
    }

    void ProcessMouseScroll(float yoffset) {
        m_fov = std::clamp(m_fov - yoffset * 2.0f, 20.0f, 90.0f);
    }

    [[nodiscard]] glm::vec3 GetPosition() const { return m_position; }
    [[nodiscard]] glm::vec3 GetFront() const { return m_front; }
    [[nodiscard]] glm::vec3 GetUp() const { return m_up; }
    [[nodiscard]] glm::vec3 GetRight() const { return m_right; }
    [[nodiscard]] float GetFov() const { return m_fov; }
    [[nodiscard]] float GetYaw() const { return m_yaw; }
    [[nodiscard]] float GetPitch() const { return m_pitch; }

private:
    void UpdateCameraVectors() {
        const float yawRad   = glm::radians(m_yaw);
        const float pitchRad = glm::radians(m_pitch);
        const float cp = std::cos(pitchRad);

        m_front = glm::normalize(glm::vec3(cp * std::cos(yawRad),
                                           std::sin(pitchRad),
                                           cp * std::sin(yawRad)));
        m_right = glm::normalize(glm::cross(m_front, m_worldUp));
        m_up    = glm::cross(m_right, m_front);
    }

    glm::vec3 m_position{0.0f, 0.0f, 3.0f};
    glm::vec3 m_front{0.0f, 0.0f, -1.0f};
    glm::vec3 m_up{0.0f, 1.0f, 0.0f};
    glm::vec3 m_right{1.0f, 0.0f, 0.0f};
    glm::vec3 m_worldUp{0.0f, 1.0f, 0.0f};

    float m_yaw{-90.0f};
    float m_pitch{0.0f};
    float m_movementSpeed{5.0f};
    float m_mouseSensitivity{0.1f};
    float m_fov{45.0f};
};
```

注意 `ProcessMouseMovement` 的钳制放在 `UpdateCameraVectors()` 之前：只要 `m_pitch` 永远到不了 ±90°，`cross(m_front, m_worldUp)` 的长度就始终大于零。如果希望改成“贴地行走”的相机，可把 FPS 的移动方向投影到水平面：`glm::normalize(glm::vec3(m_front.x, 0.0f, m_front.z))`，这样抬头时按 W 不会升空；本章保留完整自由飞行，方便观察立方体的各个面。

接下来是两个着色器。顶点着色器负责 MVP 与法线矩阵；片段着色器只做一次最简方向光，让旋转中的立方体三个可见面有明暗区分。完整光照模型留到第 6 章，这里提前使用法线矩阵，是为了下一章能无缝替换：

```glsl
// shaders/cube.vert
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 1) in vec3 aNormal;

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProjection;
uniform mat3 uNormalMatrix;

out vec3 vNormal;

void main() {
    vec4 worldPos = uModel * vec4(aPos, 1.0);
    vNormal = uNormalMatrix * aNormal;
    gl_Position = uProjection * uView * worldPos;
}
```

```glsl
// shaders/cube.frag
#version 330 core
in vec3 vNormal;

out vec4 FragColor;

uniform vec3 uLightDir;    // 从光源射向场景的方向（世界空间）
uniform vec3 uBaseColor;   // 线性空间基色

void main() {
    vec3 N = normalize(vNormal);
    vec3 L = normalize(-uLightDir);
    float diff = max(dot(N, L), 0.0);
    vec3 color = uBaseColor * (0.16 + 0.84 * diff);
    FragColor = vec4(color, 1.0);
}
```

下面的 `main.cpp` 把相机、回调、立方体与投影更新全部接好。立方体用 6 个面各 4 个顶点生成，保证从外侧看是逆时针绕序，这样才能安全开启背面剔除；同时沿用第 4 章的 sRGB 默认帧缓冲，片段着色器输出线性颜色，由硬件完成最终编码。示例把每帧的相机状态留给调试打印，便于对照排错。

```cpp
// main.cpp — 自由摄像机 + 旋转立方体
#include <glad/glad.h>
#include <GLFW/glfw3.h>

#include <glm/glm.hpp>
#include <glm/gtc/matrix_transform.hpp>

#include "Camera.hpp"
#include "Shader.hpp"

#include <algorithm>
#include <cstddef>
#include <iostream>
#include <vector>

namespace {

int gFbWidth = 1280;
int gFbHeight = 720;

bool gFirstMouse = true;
float gLastX = 640.0f;
float gLastY = 360.0f;

struct Vertex {
    glm::vec3 pos;
    glm::vec3 normal;
};

void framebufferSizeCallback(GLFWwindow* /*window*/, int width, int height) {
    gFbWidth = width;
    gFbHeight = height;
    glViewport(0, 0, width, height);
}

void mouseCallback(GLFWwindow* window, double xposIn, double yposIn) {
    auto* camera = static_cast<Camera*>(glfwGetWindowUserPointer(window));
    if (!camera) return;

    const float xpos = static_cast<float>(xposIn);
    const float ypos = static_cast<float>(yposIn);

    if (gFirstMouse) {
        gLastX = xpos;
        gLastY = ypos;
        gFirstMouse = false;
    }

    const float xoffset = xpos - gLastX;
    const float yoffset = gLastY - ypos; // 窗口坐标 y 向下，这里反号使“上推”为正
    gLastX = xpos;
    gLastY = ypos;

    camera->ProcessMouseMovement(xoffset, yoffset);
}

void scrollCallback(GLFWwindow* window, double /*xoffset*/, double yoffset) {
    auto* camera = static_cast<Camera*>(glfwGetWindowUserPointer(window));
    if (camera) camera->ProcessMouseScroll(static_cast<float>(yoffset));
}

void processInput(GLFWwindow* window, Camera& camera, float deltaTime) {
    if (glfwGetKey(window, GLFW_KEY_ESCAPE) == GLFW_PRESS)
        glfwSetWindowShouldClose(window, GLFW_TRUE);

    const bool sprint = glfwGetKey(window, GLFW_KEY_LEFT_SHIFT) == GLFW_PRESS;
    if (glfwGetKey(window, GLFW_KEY_W) == GLFW_PRESS)
        camera.ProcessKeyboard(CameraMovement::FORWARD, deltaTime, sprint);
    if (glfwGetKey(window, GLFW_KEY_S) == GLFW_PRESS)
        camera.ProcessKeyboard(CameraMovement::BACKWARD, deltaTime, sprint);
    if (glfwGetKey(window, GLFW_KEY_A) == GLFW_PRESS)
        camera.ProcessKeyboard(CameraMovement::LEFT, deltaTime, sprint);
    if (glfwGetKey(window, GLFW_KEY_D) == GLFW_PRESS)
        camera.ProcessKeyboard(CameraMovement::RIGHT, deltaTime, sprint);
    if (glfwGetKey(window, GLFW_KEY_SPACE) == GLFW_PRESS)
        camera.ProcessKeyboard(CameraMovement::UP, deltaTime, sprint);
    if (glfwGetKey(window, GLFW_KEY_LEFT_CONTROL) == GLFW_PRESS)
        camera.ProcessKeyboard(CameraMovement::DOWN, deltaTime, sprint);
}

// 每个面 4 个顶点、6 个索引；从面外侧看均为逆时针（CCW）绕序
std::vector<Vertex> buildCube(float half = 0.5f) {
    const glm::vec3 normals[6] = {
        { 0,  0,  1}, { 0,  0, -1}, { 1,  0,  0},
        {-1,  0,  0}, { 0,  1,  0}, { 0, -1,  0}
    };
    const glm::vec3 corners[6][4] = {
        { {-half, -half,  half}, { half, -half,  half}, { half,  half,  half}, {-half,  half,  half} }, // +Z
        { { half, -half, -half}, {-half, -half, -half}, {-half,  half, -half}, { half,  half, -half} }, // -Z
        { { half, -half,  half}, { half, -half, -half}, { half,  half, -half}, { half,  half,  half} }, // +X
        { {-half, -half, -half}, {-half, -half,  half}, {-half,  half,  half}, {-half,  half, -half} }, // -X
        { {-half,  half,  half}, { half,  half,  half}, { half,  half, -half}, {-half,  half, -half} }, // +Y
        { {-half, -half, -half}, { half, -half, -half}, { half, -half,  half}, {-half, -half,  half} }  // -Y
    };

    std::vector<Vertex> vertices;
    vertices.reserve(24);
    for (int face = 0; face < 6; ++face) {
        for (int i = 0; i < 4; ++i) {
            vertices.push_back({ corners[face][i], normals[face] });
        }
    }
    return vertices;
}

std::vector<unsigned int> buildCubeIndices() {
    std::vector<unsigned int> indices;
    indices.reserve(36);
    for (unsigned int face = 0; face < 6; ++face) {
        const unsigned int base = face * 4;
        indices.insert(indices.end(), { base, base + 1, base + 2, base + 2, base + 3, base });
    }
    return indices;
}

} // namespace

int main() {
    if (!glfwInit()) return -1;
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 4);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
    glfwWindowHint(GLFW_SRGB_CAPABLE, GLFW_TRUE);

    GLFWwindow* window = glfwCreateWindow(
        gFbWidth, gFbHeight, "OpenGL 05 - Camera and MVP", nullptr, nullptr);
    if (!window) { glfwTerminate(); return -1; }

    glfwMakeContextCurrent(window);
    if (!gladLoadGLLoader(reinterpret_cast<GLADloadproc>(glfwGetProcAddress))) {
        glfwDestroyWindow(window);
        glfwTerminate();
        return -1;
    }
    glfwSwapInterval(1);

    // 沿用第 4 章：输出线性颜色，由 sRGB 默认帧缓冲完成编码
    glEnable(GL_FRAMEBUFFER_SRGB);

    glEnable(GL_DEPTH_TEST);
    glEnable(GL_CULL_FACE);
    glCullFace(GL_BACK);
    glFrontFace(GL_CCW);

    glfwGetFramebufferSize(window, &gFbWidth, &gFbHeight);
    glViewport(0, 0, gFbWidth, gFbHeight);
    glfwSetFramebufferSizeCallback(window, framebufferSizeCallback);

    // 创建立方体网格
    const auto vertices = buildCube();
    const auto indices = buildCubeIndices();

    GLuint vao = 0, vbo = 0, ebo = 0;
    glGenVertexArrays(1, &vao);
    glGenBuffers(1, &vbo);
    glGenBuffers(1, &ebo);

    glBindVertexArray(vao);
    glBindBuffer(GL_ARRAY_BUFFER, vbo);
    glBufferData(GL_ARRAY_BUFFER,
                 static_cast<GLsizeiptr>(vertices.size() * sizeof(Vertex)),
                 vertices.data(), GL_STATIC_DRAW);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER,
                 static_cast<GLsizeiptr>(indices.size() * sizeof(unsigned int)),
                 indices.data(), GL_STATIC_DRAW);

    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex),
                          reinterpret_cast<const void*>(offsetof(Vertex, pos)));
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex),
                          reinterpret_cast<const void*>(offsetof(Vertex, normal)));
    glEnableVertexAttribArray(1);
    glBindVertexArray(0);

    Shader shader("shaders/cube.vert", "shaders/cube.frag");

    Camera camera(glm::vec3(0.0f, 0.0f, 3.0f));
    glfwSetWindowUserPointer(window, &camera);
    glfwSetCursorPosCallback(window, mouseCallback);
    glfwSetScrollCallback(window, scrollCallback);
    glfwSetInputMode(window, GLFW_CURSOR, GLFW_CURSOR_DISABLED);

    double lastFrame = glfwGetTime();
    int frame = 0;

    while (!glfwWindowShouldClose(window)) {
        const double now = glfwGetTime();
        float deltaTime = static_cast<float>(now - lastFrame);
        lastFrame = now;
        deltaTime = std::min(deltaTime, 0.1f); // 防止卡顿/切屏造成巨幅跳变

        processInput(window, camera, deltaTime);

        glClearColor(0.035f, 0.045f, 0.065f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

        const float aspect = static_cast<float>(gFbWidth) / static_cast<float>(gFbHeight);
        const glm::mat4 projection =
            glm::perspective(glm::radians(camera.GetFov()), aspect, 0.1f, 100.0f);
        const glm::mat4 view = camera.GetViewMatrix();

        // 用绝对时间驱动自转，避免逐帧累加误差；需要暂停时另存动画时间即可
        const glm::mat4 model = glm::rotate(
            glm::mat4(1.0f),
            static_cast<float>(now) * 0.6f,
            glm::normalize(glm::vec3(0.4f, 1.0f, 0.25f)));

        shader.use();
        shader.setMat4("uModel", model);
        shader.setMat4("uView", view);
        shader.setMat4("uProjection", projection);
        shader.setMat3("uNormalMatrix", glm::transpose(glm::inverse(glm::mat3(model))));
        shader.setVec3("uLightDir", glm::vec3(-0.35f, -0.8f, -0.45f));
        shader.setVec3("uBaseColor", glm::vec3(0.22f, 0.52f, 0.86f));

        glBindVertexArray(vao);
        glDrawElements(GL_TRIANGLES, static_cast<GLsizei>(indices.size()),
                       GL_UNSIGNED_INT, nullptr);

        if (frame++ % 60 == 0) {
            const glm::vec3 p = camera.GetPosition();
            std::cout << "[camera] pos=(" << p.x << "," << p.y << "," << p.z << ")"
                      << " yaw=" << camera.GetYaw() << " pitch=" << camera.GetPitch()
                      << " fov=" << camera.GetFov() << " aspect=" << aspect
                      << " dt=" << deltaTime << "\n";
        }

        glfwSwapBuffers(window);
        glfwPollEvents();
    }

    glDeleteVertexArrays(1, &vao);
    glDeleteBuffers(1, &vbo);
    glDeleteBuffers(1, &ebo);
    glfwDestroyWindow(window);
    glfwTerminate();
    return 0;
}
```

```bash
# 典型构建与运行（按你自己的构建系统调整；Windows 下为 build\opengl05.exe）
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
./build/opengl05
# 预期：窗口中央出现缓慢自转的蓝色立方体，三个可见面明暗不同；
# 终端每 60 帧打印一行 [camera] pos=... yaw=... pitch=... fov=... aspect=... dt=...
```

运行后应看到一个带方向光明暗的立方体在画面中央缓慢自转：按 W/S 前后飞行、A/D 左右平移、空格上升、左 Ctrl 下降，按住左 Shift 提速；移动鼠标可 360° 环顾，滚轮在 20° 到 90° 之间平滑改变 FOV。几个核心细节值得复盘：

- `uNormalMatrix` 用 `transpose(inverse(mat3(model)))` 计算，是含非均匀缩放时的通用写法；本章只有旋转，直接用 `mat3(model)` 也正确，但第 6 章给物体加非均匀缩放后，这种写法能保证法线方向不歪。
- 启动时用 `glfwGetFramebufferSize` 初始化宽高，之后由 `framebufferSizeCallback` 同步 `gFbWidth/gFbHeight`，并据此计算 `aspect`；镜头缩放与窗口变化都会立刻反映到投影矩阵。
- `gFirstMouse` 不可省略：隐藏光标后第一次 cursor 回调的坐标往往与 `gLastX/gLastY` 相差很大，会瞬间把相机甩到天上。
- `glEnable(GL_DEPTH_TEST)` 让遮挡关系正确；`GL_CULL_FACE` 与 `glFrontFace(GL_CCW)` 配合 `buildCube()` 的绕序剔除背面，既省片元又能及时暴露绕序写错的面。

## 面试高频与速查

**Q：MVP 为什么要按 `projection * view * model` 的顺序？**
A：列主序下矩阵从右往左作用，先模型到世界、再观察、再投影。写反了等价于先投影再做模型变换，几何上无意义。面试时补一句“GLM/OpenGL 是列主序，若用行主序库则是 `model * view * projection`”，能避免被追问。

**Q：观察矩阵为什么是相机世界变换的逆？**
A：相机世界变换把相机局部坐标搬到世界；观察空间要求相机在原点、朝 -Z，因此要把世界坐标换到相机局部，这正是逆变换。旋转部分正交，逆等于转置；平移部分变成点积形式。

**Q：为什么透视深度是非线性的？为什么近平面不能太小？**
A：投影把 `-z` 写进 `w`，随后除以它；近平面附近 `z_ndc` 变化快、远处变化慢。近平面越小，越多的深度精度被近处占用，远处容易出现 Z-Fighting。工程上常用把近平面推远、收紧远平面、反向 Z 和浮点深度缓冲。

**Q：Z-Fighting 怎么修？**
A：优先推远近平面、收紧远平面；贴花用 `glPolygonOffset`；浮点深度缓冲配反向 Z；特殊场景可用对数深度。不要靠“加大深度缓冲位数”一招解决，先看当前精度分布。

**Q：万向锁是矩阵的问题吗？**
A：不是，是 yaw/pitch 这种两参数表示法在极点处降秩。矩阵和四元数表示本身没有奇异点；FPS 用钳制 pitch 规避，自由视角可用四元数或增量基向量。还要注意钳制的是累加后的角度。

**Q：144Hz 屏幕上相机变快，怎么改？**
A：所有位移乘 `deltaTime`；斜向归一化；对 `deltaTime` 设上限（如 0.1s）；物理与渲染步长分离。面试时主动说出“拖动窗口/断点会产生巨大 dt”这个真实坑，会显得做过项目。

**Q：滚轮缩放为什么改 FOV 而不是改位置？**
A：改 FOV 属于投影变化，不改变遮挡关系与视差，更像摄影变焦；改位置是 dolly，会改变前景/背景的比例。两者在交互上的取舍不同，狙击镜/望远镜适合 FOV，绕物观察适合轨道移动。

**Q：相机全黑或物体不见，怎么排查？**
A：按“相机是否在物体附近、near/far 是否包住、投影矩阵是否每帧更新、MVP 顺序、是否被背面剔除、深度测试是否开启”的顺序查。打开 `[camera]` 日志，对比画面上报的 aspect 与实际窗口。

**Q：从 glTF/Blender 导入模型后朝向反了，可能是什么？**
A：常见是坐标轴/手性/单位不一致（Blender 的 -Y forward、Z up，glTF 是 +Y up、+Z forward），或 UV 翻转。先把模型放在原点、用单位矩阵渲染，再逐项加入变换定位。

**一句话记住**：

- 列主序：`projection * view * model`，从右往左看。
- 观察矩阵是相机世界变换的逆；LookAt = 正交基 + 求逆。
- 深度非线性：近处精度多，近平面别贪小；Z-Fighting 先查 near/far。
- 万向锁是参数化问题，不是矩阵问题；FPS 钳 ±89°。
- 所有位移乘 `deltaTime`；斜向归一化；`dt` 要封顶。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 窗口拉宽后立方体被横向拉长，缩放窗口时比例失真 | `glm::perspective` 的 `aspect` 用了旧的窗口尺寸，或误用逻辑尺寸/固定值 | 用 `glfwGetFramebufferSize` 取得物理像素宽高，每帧计算 `aspect = fbW / fbH`；在 resize 回调里同步更新 |
| 相机背后的物体突然出现在屏幕上、或三角形翻转 | 在顶点着色器里手动执行 `gl_Position.xyz /= gl_Position.w`，绕过了齐次裁剪 | 只输出裁剪坐标，让硬件先裁剪再做透视除法；不要在 shader 中提前除以 w |
| 旋转时某些面消失，或看到立方体内部 | 三角形绕序与 `glFrontFace` 不一致，被背面剔除；或 `buildCube` 的角点顺序写反 | 从外侧看保证逆时针；调试时先 `glDisable(GL_CULL_FACE)`，确认几何无误后再开启剔除 |
| 鼠标一抬到最高处画面旋转、抖动或整片变黑 | pitch 接近 ±90°，`cross(front, worldUp)` 退化为零向量，归一化产生 NaN | 把 pitch 钳制在 [-89°, 89°]；自由相机改用四元数或增量基向量 |
| 144 Hz 显示器上移动明显变快，或卡顿后相机瞬移 | 按帧累加位移而非乘以 `deltaTime`；或未钳制异常大的 `dt` | 所有移动乘以 `deltaTime`，并 `dt = std::min(dt, 0.1f)`；固定步长物理与可变步长渲染分离 |
| 斜向按 W+D 比直行更快，FOV 滚轮缩到 0 或变成负数 | 方向向量未归一化；`fov` 没有上下限 | 对 `front + right` 归一化；将 FOV 钳制到 [20°, 90°] |
| 相机初始朝向正确，但第一次移动鼠标视角猛甩 | 隐藏光标后的首帧 `xoffset/yoffset` 未用 `firstMouse` 丢弃 | 设置 `gFirstMouse` 标志，首帧只记录坐标、不累加角度 |
| 启动后一片黑，连立方体都没有 | 相机在物体内部/朝反方向；near 过大把物体裁掉；深度测试或清屏遗漏；VAO 没绑定 | 打印相机位置与朝向；把相机拉远到 (0,0,5)，near 设 0.1；确认 `glClear` 包含深度位、`glEnable(GL_DEPTH_TEST)`；用 `glGetError` 检查状态 |
| 画面上下颠倒或左右镜像 | 投影/视口符号或鼠标 y 方向处理错误；或导入模型时坐标系转换重复做了一次 | 先只画单位立方体、关闭所有额外变换；检查 `yoffset = lastY - y`、视口高度与 NDC 映射 |
| 旋转物体时亮度整体变化、法线不对 | 法线矩阵未取逆转置；或未在片段着色器归一化；或法线与光照不在同一空间 | 用 `transpose(inverse(mat3(model)))`；片段中 `normalize(vNormal)`；统一世界空间或观察空间 |

### 排错命令与定位步骤

1. **先确认渲染环境**：在 Linux/Mesa 下运行 `glxinfo -B | grep -E "OpenGL (renderer|version)"`，确认没有误跑到软件渲染或旧版本上下文；Windows 可用厂商控制面板或 `nvidia-smi` 查看驱动与占用。
2. **打开驱动调试输出**：`LIBGL_DEBUG=verbose ./build/opengl05 2>&1 | grep -iE "error|warn"`；若使用 GLFW，可在创建上下文前请求 `GLFW_OPENGL_DEBUG_CONTEXT`，并注册 `glDebugMessageCallback`（需要 4.3+）。
3. **抓帧检查 uniform**：`apitrace trace --api gl ./build/opengl05`，随后用 `qapitrace` 或 RenderDoc 打开生成的 trace，检查每个 draw 的 `uModel/uView/uProjection`、当前绑定的 VAO 与纹理单元。相机问题十有八九能在第一帧的 uniform 里看出来。
4. **打印相机与投影状态**：在渲染循环里每秒输出 `[camera]` 日志（本章 `main.cpp` 已有），核对 `aspect`、`fov`、`pitch` 与 `dt`；用 `awk`/`grep` 观察是否出现 `nan` 或异常 `dt`：

```bash
./build/opengl05 | tee /tmp/opengl05.log | grep -E "camera|nan"
# 预期：pos 连续变化；pitch 始终在 [-89, 89]；aspect 在窗口缩放后同步变化
```

5. **二分隔离输入**：先把鼠标回调注释掉，只保留固定 yaw/pitch；再恢复鼠标但禁用俯仰钳制，观察是否在抬头时崩坏；最后恢复平移与 FOV。每次只改一个变量，比盯着矩阵猜快得多。

### 工程实践建议

- 把坐标系、手性、FOV 是垂直还是水平、深度范围这几条约定写进项目 README 或 `math_conventions.hpp`，团队里比“我觉得”可靠。
- 相机类保持“纯逻辑”：不调 GL、不依赖窗口；输入回调只负责换算增量，便于单元测试与回放。
- 游戏逻辑中把相机更新与渲染解耦，固定步长模拟与可变步长渲染分开；需要录制/回放时记录 `(pos, yaw, pitch, fov)` 而不是逐帧矩阵。
- 做 UI/设置时暴露灵敏度、FOV、反转 Y 轴、冲刺倍率；不要把它们写成魔法数字。
- 每加一种新投影（轨道、第一人称、过场动画），先写 2~3 个数值断言（目标映射到 -Z、相机映射到原点、窗口变化后 aspect 变化），再接入渲染。

## 实战小任务

**目标（约 20 分钟）**：不打开窗口，用本章的 `Camera` 类写一个可执行自检程序，验证 60Hz/144Hz 移动一致、冲刺倍率、LookAt 不变量与 pitch 钳制；再在你的 demo 中加一个“按 H 打印相机状态”的热键。

**步骤 1：准备自检文件**。在项目根目录新建 `tests/camera_selftest.cpp`，它只依赖 `Camera.hpp` 与 GLM，不需要 GL 上下文：

```cpp
// tests/camera_selftest.cpp —— 相机数学自检（不需要 GL 上下文）
#include "Camera.hpp"
#include <glm/gtc/matrix_transform.hpp>
#include <cmath>
#include <iostream>

static int gFail = 0;
static void check(bool ok, const char* name) {
    std::cout << (ok ? "[PASS] " : "[FAIL] ") << name << "\n";
    if (!ok) ++gFail;
}

int main() {
    // 1) 帧率无关：1 秒内前进 5 单位，60Hz 与 144Hz 结果应一致
    auto moveForOneSecond = [](float dt, int steps) {
        Camera cam(glm::vec3(0.0f, 0.0f, 3.0f));
        for (int i = 0; i < steps; ++i) cam.ProcessKeyboard(CameraMovement::FORWARD, dt);
        return cam.GetPosition();
    };
    const glm::vec3 p60  = moveForOneSecond(1.0f / 60.0f, 60);
    const glm::vec3 p144 = moveForOneSecond(1.0f / 144.0f, 144);
    check(glm::length(p60 - p144) < 1e-3f, "60Hz 与 144Hz 一秒位移一致");

    // 2) 冲刺：相同时间，速度应为 2.5 倍
    Camera walk, sprint;
    for (int i = 0; i < 60; ++i) {
        walk.ProcessKeyboard(CameraMovement::FORWARD, 1.0f / 60.0f, false);
        sprint.ProcessKeyboard(CameraMovement::FORWARD, 1.0f / 60.0f, true);
    }
    check(std::abs(glm::length(sprint.GetPosition() - glm::vec3(0,0,3)) /
                   glm::length(walk.GetPosition() - glm::vec3(0,0,3)) - 2.5f) < 1e-3f,
          "冲刺倍率为 2.5");

    // 3) LookAt 不变量：目标映射到 -Z，相机映射到原点
    const glm::vec3 eye(0.0f, 2.0f, 5.0f);
    const glm::mat4 V = glm::lookAt(eye, glm::vec3(0.0f), glm::vec3(0.0f, 1.0f, 0.0f));
    const glm::vec4 t = V * glm::vec4(0.0f, 0.0f, 0.0f, 1.0f);
    check(std::abs(t.x) < 1e-4f && std::abs(t.y) < 1e-4f &&
          std::abs(t.z + std::sqrt(29.0f)) < 1e-3f, "LookAt 把目标映射到 -Z");
    check(glm::length(glm::vec3(V * glm::vec4(eye, 1.0f))) < 1e-4f, "LookAt 把相机映射到原点");

    // 4) pitch 钳制：无论如何上推鼠标，都不应到 ±90°
    Camera cam;
    cam.ProcessMouseMovement(0.0f, 100000.0f);
    check(std::abs(cam.GetPitch() - 89.0f) < 1e-3f, "pitch 被钳制在 89°");
    cam.ProcessMouseMovement(0.0f, -100000.0f);
    check(std::abs(cam.GetPitch() + 89.0f) < 1e-3f, "pitch 被钳制在 -89°");

    std::cout << (gFail == 0 ? "ALL PASS\n" : "SOME FAILED\n");
    return gFail == 0 ? 0 : 1;
}
```

**步骤 2：编译并运行**：

```bash
g++ -std=c++17 -I. -Iexternal/glm tests/camera_selftest.cpp -o build/camera_selftest
./build/camera_selftest
```

**预期输出**：

```text
[PASS] 60Hz 与 144Hz 一秒位移一致
[PASS] 冲刺倍率为 2.5
[PASS] LookAt 把目标映射到 -Z
[PASS] LookAt 把相机映射到原点
[PASS] pitch 被钳制在 89°
[PASS] pitch 被钳制在 -89°
ALL PASS
```

**步骤 3：接入真实 demo**。在 `main.cpp` 的 `processInput` 或主循环里加入 H 键切换日志：

```cpp
// 加到 processInput 末尾：按 H 打印一次相机状态，便于对照画面
if (glfwGetKey(window, GLFW_KEY_H) == GLFW_PRESS) {
    const glm::vec3 p = camera.GetPosition();
    std::cout << "[HUD] pos=(" << p.x << "," << p.y << "," << p.z << ")"
              << " yaw=" << camera.GetYaw() << " pitch=" << camera.GetPitch()
              << " fov=" << camera.GetFov() << "\n";
    while (glfwGetKey(window, GLFW_KEY_H) == GLFW_PRESS) glfwPollEvents(); // 简单的去抖
}
```

**验收标准**：自检程序 6 条全部 PASS、退出码为 0；实际 demo 中按 H 能打印当前相机状态，转动鼠标、滚轮缩放后数值随之变化；把窗口拉宽后重新打印，`aspect` 必须变化。

**可选扩展**：把俯仰钳制改成可切换的“自由四元数相机”；为 `LookAt` 增加 `up` 与视线平行的退化用例并让程序给出可读错误；用 `std::chrono` 在 demo 里统计 1% low 帧时间，观察 `dt` 封顶是否触发。

## 本章小结

- 顶点从局部空间到屏幕依次经过模型、观察、投影、透视除法与视口变换；列主序下写 `projection * view * model`，从右往左理解作用顺序。
- LookAt 的核心是构造正交基：先求前向，再求右向与上向；观察矩阵是相机世界变换的逆。用“相机→原点、目标→-Z”两个断言即可验证任何实现。
- 透视投影把 `-z` 写进 `w`，NDC 深度非线性分布，近平面附近精度最高也最容易被浪费；Z-Fighting 先调 near/far，再考虑 reverse-Z、偏移与对数深度。
- yaw/pitch 是简单的参数化，但 pitch 到 ±90° 时基向量退化，这是参数化的缺陷而非矩阵的；FPS 相机钳制俯仰，自由视角用四元数或增量旋转。
- 移动与转向必须乘 `deltaTime`、钳制异常帧间隔、对角线归一化；FOV 缩放改变的是投影，不是相机位置。
- 遇到“全黑/拉伸/闪烁/翻转”，先打印相机与矩阵、抓帧看 uniform，再按“输入 → 矩阵 → 投影 → 剔除/深度”逐层二分，不要直接改公式。

## 动手练习与思考题

1. **LookAt 手算验证**：相机位于 `(3, 1, 0)`，注视 `(0, 1, 0)`，世界上方向 `(0, 1, 0)`。请计算前向、右向、上向与观察矩阵 V，并验证相机本身映射到原点、目标点映射到 `(0, 0, -3)`。

<details>
<summary>参考答案与解题思路</summary>

$\mathbf{c}-\mathbf{e}=(-3,0,0)$，归一化得 $\mathbf{f}=(-1,0,0)$。由于 $\mathbf{f}$ 与 $\mathbf{u}_w$ 垂直：

$$
\mathbf{r} = \mathbf{f}\times\mathbf{u}_w = (-1,0,0)\times(0,1,0) = (0,0,-1)
$$

再算 $\mathbf{u}=\mathbf{r}\times\mathbf{f}$：

$$
\mathbf{u} = (0,0,-1)\times(-1,0,0) = (0,1,0)
$$

三个平移分量分别为 $-\mathbf{r}\cdot\mathbf{e}=0$、$-\mathbf{u}\cdot\mathbf{e}=-1$、$\mathbf{f}\cdot\mathbf{e}=-3$，因此：

$$
V = \begin{pmatrix}
0 & 0 & -1 & 0\\
0 & 1 & 0 & -1\\
1 & 0 & 0 & -3\\
0 & 0 & 0 & 1
\end{pmatrix}
$$

验证：把 $\mathbf{e}=(3,1,0)$ 代入得 $(0,0,0)$；把 $\mathbf{c}=(0,1,0)$ 代入，第一行为 $0$、第二行为 $1-1=0$、第三行为 $0-3=-3$，正好是 $(0,0,-3)$。若结果与之一致，说明对“观察矩阵是相机变换的逆”这一理解已经到位。可以顺手把它加进本章自检脚本，作为第三个断言。

</details>

2. **深度精度与 Z-Fighting**：取 `n=0.5`、`f=50`。分别计算 `d=1, 5, 10, 25, 50` 处的 NDC 深度与窗口深度；再计算 `d=25` 处 24 位深度缓冲对应的世界空间分辨率。若把近平面改为 `n=0.05`，`d=25` 处的分辨率会恶化多少倍？

<details>
<summary>参考答案与解题思路</summary>

由 $z_{\text{ndc}} = \frac{(f+n)d-2fn}{d(f-n)}$，代入 $f+n=50.5$、$f-n=49.5$、$2fn=50$：

| $d$ | $z_{\text{ndc}}$ | $z_{\text{win}}$ |
| --- | --- | --- |
| $1$ | $(50.5-50)/49.5=0.0101$ | $0.5051$ |
| $5$ | $(252.5-50)/247.5=0.8182$ | $0.9091$ |
| $10$ | $(505-50)/495=0.9192$ | $0.9596$ |
| $25$ | $(1262.5-50)/1237.5=0.9798$ | $0.9899$ |
| $50$ | $1.0000$ | $1.0000$ |

导数 $\mathrm{d}z_{\text{ndc}}/\mathrm{d}d = 2fn/[d^2(f-n)] = 50/(49.5\,d^2)$。在 $d=25$ 时约为 $50/(49.5\times 625)=1.616\times 10^{-3}$；24 位深度每级约 $2/2^{24}=1.19\times 10^{-7}$，故世界空间分辨率约为 $1.19\times 10^{-7}/1.616\times 10^{-3}\approx 7.4\times 10^{-5}$。

若 $n=0.05$，则 $2fn=5$、$f-n=49.95$，导数变为 $5/(49.95\times 625)\approx 1.60\times 10^{-4}$，分辨率约为 $1.19\times 10^{-7}/1.60\times 10^{-4}\approx 7.4\times 10^{-4}$，恰好恶化约 $10$ 倍。这就是“近平面每缩小一个数量级，远处深度精度同步损失一个数量级”的直观答案。

</details>

3. **万向锁检查**：取 yaw=30°、pitch=60°，求前向向量；再把 pitch 改成 90°，解释为什么此时改变 yaw 无法改变朝向，并说明 `cross(front, worldUp)` 会发生什么。FPS 相机把 pitch 钳制在 ±89° 后，最小可能的叉积长度是多少？

<details>
<summary>参考答案与解题思路</summary>

$y=30^\circ$、$p=60^\circ$ 时，$\cos p=0.5$、$\sin p\approx 0.8660$、$\cos y\approx 0.8660$、$\sin y=0.5$，因此：

$$
\mathbf{f}=(0.5\times 0.8660,\;0.8660,\;0.5\times 0.5)=(0.4330,\;0.8660,\;0.2500)
$$

当 $p=90^\circ$ 时 $\cos p=0$、$\sin p=1$，于是 $\mathbf{f}=(0,1,0)$，与 yaw 完全无关；此时绕世界 $Y$ 轴的旋转只是让相机绕自身视线打转（roll），不再改变朝向。同时 $\mathbf{f}$ 与 $\mathbf{u}_w=(0,1,0)$ 平行，$\mathbf{f}\times\mathbf{u}_w=\mathbf{0}$，归一化即产生 NaN，整个视图基失效。

钳制到 $\pm 89^\circ$ 时，$|\mathbf{f}\times\mathbf{u}_w|=\cos 89^\circ\approx 0.01745$，虽然很小但严格大于零，归一化仍安全。若需要更平滑的高仰角操作，可以把上限收到 $\pm 85^\circ$，或改用四元数。另一个工程细节是：用 `glm::normalize` 对零向量求值在不同实现上可能返回 NaN，最好在 `cross` 长度小于阈值时直接跳过此次旋转更新。

</details>

4. **帧率无关与缩放计算**：某自由相机的移动速度为 6 单位/秒，按住 Shift 冲刺为 2.5 倍。若错误地每帧固定移动 0.1 单位而不乘 `deltaTime`，60 Hz 与 144 Hz 下每秒分别移动多少？若正确乘以 `deltaTime`，两种刷新率下每秒各移动多少、每帧各移动多少？再计算距离 `d=5` 时，FOV 从 45° 缩到 30° 后可见竖直高度的变化比例。

<details>
<summary>参考答案与解题思路</summary>

若不乘 `deltaTime` 且每帧固定加 $0.1$ 单位，则 60 Hz 下每秒 $60\times 0.1=6$ 单位；144 Hz 下每秒 $144\times 0.1=14.4$ 单位，约为前者的 $2.4$ 倍。

若正确使用 `deltaTime` 且不冲刺：60 Hz 时每帧 $\Delta t=1/60\text{ s}$，位移 $6/60=0.1$ 单位，每秒共 $6$ 单位；144 Hz 时每帧位移 $6/144\approx 0.0417$ 单位，每秒仍是 $6$ 单位。冲刺时速度 $15$ 单位/秒，60 Hz 每帧 $0.25$ 单位、144 Hz 每帧约 $0.1042$ 单位，两者每秒都移动 $15$ 单位。

距离 $d=5$ 时：

- $45^\circ$：$h_1=2\times 5\times\tan 22.5^\circ\approx 4.142$；
- $30^\circ$：$h_2=2\times 5\times\tan 15^\circ\approx 2.679$。

变化比例为 $h_2/h_1\approx 0.647$，即可见竖直高度缩小到原来的约 $64.7\%$，画面中的物体看起来放大约 $1.55$ 倍。若在代码里直接 `position += front * 6.0` 而不乘 `deltaTime`，上述所有“每秒相同”的结论都会失效，高刷新率屏幕上相机将明显更快——记得同时钳制 `dt` 的上界，避免卡顿后瞬移。可以照着本章 `tools/move_rate.py` 改一版 6 单位/秒的脚本，把第 4 题的数字跑出来做交叉验证。

</details>
