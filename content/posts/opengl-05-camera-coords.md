---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opengl
series_order: 5
series_title: OpenGL
tags: [OpenGL, 图形编程, 着色器, PBR]
title: OpenGL 05 · 3D 坐标系、MVP 变换与自由摄像机
summary: 打通局部→世界→观察→裁剪→NDC→屏幕六空间变换，由 Right/Up/Forward 推导 LookAt 矩阵，实现帧率无关的自由 Camera 类并解决 pitch/yaw 万向锁问题。
---

## 本章目标与前置知识

第 4 章结束时，我们已经能让一张纹理正确完成 sRGB 解码并铺满屏幕，但那个矩形始终躺在 $z=0$ 的平面上，相机也钉死在原点。真正的三维场景需要把成百上千个物体摆进同一个世界，还要让玩家像第一人称游戏那样走动、环顾、用滚轮拉近视野。很多人把这一步背成三行咒语：`glm::perspective`、`glm::lookAt`、`glm::rotate`，却说不清为什么观察矩阵要乘世界变换的逆、为什么深度值几乎全挤在近平面附近、为什么抬头到 90° 时画面会突然翻转甚至整片消失。本章回到线性代数的源头，把这条链路完整走一遍。学完本章，你应当能够：

- 画出局部→世界→观察→裁剪→NDC→屏幕六空间变换链，说清模型矩阵、观察矩阵、投影矩阵、透视除法与视口变换各自的职责与顺序。
- 由 Right / Up / Forward 的正交基条件推导 LookAt 矩阵，并独立手算一组相机矩阵及其对目标点的观察坐标。
- 掌握 GLM 右手坐标系与透视投影矩阵的构造，手算透视除法结果与非线性深度的精度分布，解释 Z-Fighting 的根源。
- 用 yaw / pitch 欧拉角描述相机朝向，定位万向锁的数学奇异点，并说清 FPS 相机为何把 pitch 钳制在 $\pm 89^\circ$。
- 用 `deltaTime` 实现帧率无关移动、对角线方向归一化、冲刺加速与滚轮 FOV 缩放。
- 写出完整可用的 `Camera` 类，并用鼠标键盘驱动一个持续旋转、带简单明暗的 3D 立方体。

**前置知识**：第 2 章的 VAO/VBO/EBO、第 3 章的 GLSL 与 `Shader` 封装、第 4 章的 sRGB 线性工作流；熟悉矩阵乘法、向量点积、叉积与齐次坐标。

## 六个空间：一个顶点从模型到像素的旅程

GPU 并不直接理解“一个立方体摆在房间中央”。顶点着色器只负责输出一个齐次坐标 `gl_Position`，之后的裁剪、透视除法、视口映射全部由硬件固定阶段完成。为了让每一步只关心一件事，图形学把顶点的一生拆成六个空间：

1. **局部空间（Local / Object Space）**：建模软件里顶点的原始坐标，通常以物体自己的原点为中心。模型矩阵 $M$ 把物体摆进场景：$v_{\text{world}} = M\,v_{\text{local}}$，它由平移、旋转、缩放复合而成。
2. **世界空间（World Space）**：整个场景共享的统一坐标系。光源位置、物体位置、相机位置都写在这里；光照若在世界空间计算，法线与光向也必须统一在世界空间。
3. **观察空间（View / Eye Space）**：把相机搬到原点、让相机朝 $-Z$ 看、$+Y$ 朝上之后得到的坐标。变换矩阵 $V$ 恰好是相机自身世界变换的逆，因此“移动相机”等价于“把整个世界朝相反方向移动”。
4. **裁剪空间（Clip Space）**：顶点着色器输出的齐次坐标 $v_{\text{clip}} = P\,v_{\text{view}}$。此时还不能直接除以 $w$，硬件会先在齐次空间中用 $-w \le x,y,z \le w$ 裁剪掉视锥外的部分，避免相机背后的顶点在除法后“翻转”到屏幕上。
5. **NDC（Normalized Device Coordinates）**：裁剪之后执行透视除法 $v_{\text{ndc}} = \left(\frac{x}{w}, \frac{y}{w}, \frac{z}{w}\right)$。OpenGL 约定 $x,y,z \in [-1,1]$，其中 $z=-1$ 对应近平面，$z=+1$ 对应远平面。
6. **屏幕空间（Screen Space）**：通过视口变换把 NDC 映射到窗口像素。设视口左下角为 $(x_0,y_0)$、宽高为 $W \times H$，则 $x_s = \frac{x_{\text{ndc}}+1}{2}W + x_0$，$y_s = \frac{y_{\text{ndc}}+1}{2}H + y_0$，默认深度范围下 $z_{\text{win}} = \frac{z_{\text{ndc}}+1}{2} \in [0,1]$。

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

把整条链写成一次矩阵乘法就是 $v_{\text{clip}} = P\,V\,M\,v_{\text{local}}$，其中 $v$ 是补了 $1$ 的四维齐次列向量。矩阵乘法不满足交换律，所以顺序绝不能写反；GLM 采用列主序存储，因此代码里看起来是 `projection * view * model * vec4(pos, 1.0)`，实际作用顺序仍是先 $M$、再 $V$、最后 $P$。第 2~4 章的 2D 顶点直接写在 $[-1,1]$ 内，相当于跳过了前四个空间；从本章起，顶点着色器才真正承担完整 MVP 变换。

| 阶段 | 作用 | 典型调用 | 是否改变 $w$ |
| --- | --- | --- | --- |
| 模型矩阵 $M$ | 局部空间 → 世界空间 | `translate * rotate * scale` | 否，保持 $w=1$ |
| 观察矩阵 $V$ | 世界空间 → 观察空间 | `glm::lookAt(eye, center, up)` | 否，保持 $w=1$ |
| 投影矩阵 $P$ | 观察空间 → 裁剪空间 | `glm::perspective(...)` | 是，写入 $w=-z_{\text{view}}$ |
| 透视除法 | 裁剪空间 → NDC | GPU 固定阶段 | 归一化为 $1$ |
| 视口变换 | NDC → 屏幕像素 | `glViewport(x0, y0, W, H)` | 不适用 |

一个常见误解是“透视投影负责近大远小”。严格地说，投影矩阵只完成线性变换并写入 $w=-z_{\text{view}}$，真正让远处物体变小的是紧接着的除法 $x/w = x/(-z)$。这也解释了为什么在顶点着色器里手动执行 `pos.xyz /= pos.w` 是危险操作：除法一旦提前，裁剪就失去了齐次坐标的保护，而且 GPU 的透视校正插值与深度插值都会失效。

## 从 Right / Up / Forward 推导 LookAt

`glm::lookAt(eye, center, up)` 看起来像黑盒，其实只做了三件事：构造一组正交基、求逆、填矩阵。设相机位置为 $\mathbf{e}$、注视目标为 $\mathbf{c}$、世界上方向为 $\mathbf{u}_w$，首先得到视线方向：

$$
\mathbf{f} = \frac{\mathbf{c}-\mathbf{e}}{\lVert \mathbf{c}-\mathbf{e}\rVert}
$$

这里的 $\mathbf{f}$ 指向相机所看的方向，而 OpenGL 相机习惯沿 $-Z$ 观察，所以相机的局部 $Z$ 轴是 $-\mathbf{f}$。接下来用叉积把右向量与上向量补齐：

$$
\mathbf{r} = \frac{\mathbf{f} \times \mathbf{u}_w}{\lVert \mathbf{f} \times \mathbf{u}_w\rVert}, \qquad \mathbf{u} = \mathbf{r} \times \mathbf{f}
$$

正交基的条件是三条：三者长度都为 $1$、两两点积为 $0$、且 $( \mathbf{r}, \mathbf{u}, -\mathbf{f} )$ 构成右手系（$\mathbf{r} \times \mathbf{u} = -\mathbf{f}$）。第二步先归一化叉积，相当于对 $\mathbf{u}_w$ 做了一次 Gram-Schmidt 正交化，丢掉它与 $\mathbf{f}$ 平行的分量；如果 $\mathbf{u}_w$ 本身就与 $\mathbf{f}$ 平行，叉积为零向量，整个基就会退化。工程上还要求 $\mathbf{e} \ne \mathbf{c}$，否则 $\mathbf{f}$ 的长度为零。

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

### 手算一组 LookAt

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

于是

$$
V = \begin{pmatrix}
1 & 0 & 0 & 0\\
0 & 0.9285 & -0.3714 & 0\\
0 & 0.3714 & 0.9285 & -5.3853\\
0 & 0 & 0 & 1
\end{pmatrix}
$$

把目标点 $(0,0,0)$ 乘进去，得到 $(0,0,-5.3853)$：目标正好落在相机正前方 $5.385$ 处的 $-Z$ 轴上；把相机自身 $(0,2,5)$ 乘进去则回到原点。这两个校验点可以快速验证任何手推或手写的 LookAt 是否正确。GLM 的 `glm::lookAt` 与上面的公式完全一致，但相机类里保存的是位置与朝向，所以更常见的调用是 `glm::lookAt(position, position + front, up)`；我们仍建议读者亲手推导一次基向量，因为阴影贴图、切线空间和自定义 view 矩阵都会反复用到 $\mathbf{r}$、$\mathbf{u}$、$\mathbf{f}$。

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

## 透视投影、右手坐标与非线性深度

OpenGL 默认采用**右手坐标系**：$+X$ 向右、$+Y$ 向上、$+Z$ 从屏幕指向观察者，因此相机自然朝 $-Z$ 看。透视投影矩阵把观察空间中的视锥映射到裁剪空间，GLM 的 `glm::perspective(fovY, aspect, near, far)` 生成：

$$
P = \begin{pmatrix}
\dfrac{1}{a\tan(\text{fov}/2)} & 0 & 0 & 0\\[4pt]
0 & \dfrac{1}{\tan(\text{fov}/2)} & 0 & 0\\[4pt]
0 & 0 & \dfrac{f+n}{n-f} & \dfrac{2fn}{n-f}\\[4pt]
0 & 0 & -1 & 0
\end{pmatrix}
$$

其中 $a = W/H$ 是宽高比，$n$ 与 $f$ 是近、远平面到相机的正距离，$\text{fov}$ 是**垂直**视场角（GLM 的第一个参数）。观察空间点 $(x,y,z,1)$ 乘上 $P$ 后，$w$ 分量变成 $-z$，透视除法给出：

$$
x_{\text{ndc}} = \frac{x}{a\tan(\text{fov}/2)\cdot(-z)}, \qquad y_{\text{ndc}} = \frac{y}{\tan(\text{fov}/2)\cdot(-z)}
$$

确实实现了“距离越远，同样的 $x,y$ 投影越小”。取 $\text{fov}=60^\circ$、$a=16/9$，则 $\tan 30^\circ \approx 0.5774$，$a\tan 30^\circ \approx 1.0264$。点 $(1,1,-2)$ 的投影为 $x_{\text{ndc}}=1/(2\times 1.0264)=0.487$、$y_{\text{ndc}}=1/(2\times 0.5774)=0.866$，落在 $[-1,1]$ 内可见；同样 $x=y=1$ 若放在 $z=-1$，则 $y_{\text{ndc}}=1.732$，在竖直方向被裁掉。这就是“靠近相机时视野变窄、物体容易被裁出屏幕”的定量体现。若改用水平视场角描述，换算关系为：

$$
\text{fov}_x = 2\arctan\!\left(\tan\!\left(\frac{\text{fov}_y}{2}\right)\cdot a\right)
$$

代入 $\text{fov}_y=60^\circ$、$a=16/9$，得到 $\text{fov}_x \approx 91.5^\circ$。窗口尺寸变化时只更新 $a$ 而不重新生成投影矩阵，画面就会被拉扁；这是“窗口拉宽后球变椭圆”的唯一原因。

### 深度为什么挤在近平面附近

令 $d=-z>0$ 为相机到点的正距离，把 $z$ 分量展开并除以 $w=-z$，可得：

$$
z_{\text{ndc}} = \frac{(f+n)d - 2fn}{d(f-n)}
$$

它把 $d=n$ 映射到 $-1$、把 $d=f$ 映射到 $+1$。取 $n=0.1$、$f=100$：

| 距离 $d$ | $z_{\text{ndc}}$ | 窗口深度 $z_{\text{win}}=(z_{\text{ndc}}+1)/2$ |
| --- | --- | --- |
| $0.1$ | $-1.0000$ | $0.0000$ |
| $0.5$ | $0.6016$ | $0.8008$ |
| $1$ | $0.8018$ | $0.9009$ |
| $10$ | $0.9820$ | $0.9910$ |
| $50$ | $0.9980$ | $0.9990$ |
| $100$ | $1.0000$ | $1.0000$ |

从 $0.1$ 到 $1$ 只有 $0.9$ 个单位的距离，却占掉了略高于 $90\%$ 的深度值；从 $1$ 到 $100$ 的 $99$ 个单位只分享剩下的 $10\%$。对 $d$ 求导：

$$
\frac{\mathrm{d}z_{\text{ndc}}}{\mathrm{d}d} = \frac{2fn}{d^2(f-n)}
$$

在 $n=0.1$、$f=100$ 时约为 $0.2002/d^2$。24 位深度缓冲共有 $2^{24}\approx 1.68\times 10^7$ 个级，NDC 跨度为 $2$，一级约 $1.19\times 10^{-7}$；于是世界空间中的深度分辨率约为 $\Delta d \approx 1.19\times 10^{-7} / (0.2002/d^2)$。代入可得：$d=1$ 时约 $5.95\times 10^{-7}$；$d=10$ 时约 $5.95\times 10^{-5}$；$d=100$ 时约 $5.95\times 10^{-3}$。若把近平面从 $0.1$ 压到 $0.001$，$d=10$ 处的分辨率会从约 $0.06\text{ mm}$ 恶化到约 $6\text{ mm}$，相差整整一百倍——这就是“近平面不是越小越好”的数学原因。

两个几乎共面的表面在屏幕上争夺同一像素的深度值，当它们的真实深度差小于当前距离的深度分辨率时，像素颜色会随视角闪烁，这就是 **Z-Fighting**。常见对策按性价比排序：把近平面推远（如从 $0.01$ 改到 $0.1$）、收紧远平面、为贴花启用 `glPolygonOffset`、避免大尺度地形的深度落点过远；现代引擎还会改用浮点深度缓冲配合**反向 Z（Reversed-Z）**，把精度重新分配回远处。

## yaw / pitch 欧拉角与万向锁

相机不需要完整的三轴旋转，第一人称视角通常只保留两个自由度：**yaw（偏航）**绕世界 $Y$ 轴左右转头，**pitch（俯仰）**绕相机局部 $X$ 轴上下抬头。给定弧度制的 $y$ 与 $p$，前向单位向量为：

$$
\mathbf{f} = \begin{pmatrix}\cos p\cos y\\ \sin p\\ \cos p\sin y\end{pmatrix}
$$

初始取 $y=-90^\circ$、$p=0^\circ$，则 $\mathbf{f}=(0,0,-1)$，正好朝 $-Z$ 看。每帧再用 $\mathbf{r}=\text{normalize}(\mathbf{f}\times\mathbf{u}_w)$ 与 $\mathbf{u}=\mathbf{r}\times\mathbf{f}$ 重建右向量和上向量，保证相机不会侧倾。鼠标回调里，水平位移累加到 yaw，垂直位移累加到 pitch（GLFW 的窗口坐标 $y$ 向下增长，所以代码里用 `lastY - y` 反号，鼠标上推时 pitch 增大）：

$$
y \leftarrow y + \Delta x \cdot s, \qquad p \leftarrow p - \Delta y \cdot s
$$

其中 $s$ 是鼠标灵敏度（如 $0.1$ 度/像素）。举两个数值：$y=45^\circ$、$p=30^\circ$ 时 $\mathbf{f}=(0.8660\times 0.7071,\,0.5,\,0.8660\times 0.7071)=(0.6124,0.5,0.6124)$，长度仍为 $1$；$y=-90^\circ$、$p=30^\circ$ 时 $\mathbf{f}=(0,0.5,-0.8660)$，即朝正前方抬头 $30^\circ$。

### 万向锁：pitch 到 $\pm 90^\circ$ 时发生了什么

令 $p=90^\circ$，此时 $\cos p=0$、$\sin p=1$，于是 $\mathbf{f}=(0,1,0)$——**无论 yaw 取什么值，相机都只能朝正上方看**。更糟的是，$\mathbf{r}=\text{normalize}(\mathbf{f}\times\mathbf{u}_w)$ 中 $\mathbf{f}$ 与 $\mathbf{u}_w$ 平行，叉积是零向量，归一化得到 NaN，上向量与视图矩阵随之崩坏；画面要么瞬间翻转，要么整片变黑。这就是**万向锁（Gimbal Lock）**：在 $y$ 与 $p$ 的欧拉角参数化中，两个旋转轴在极点处重合，$(y,p)$ 到三维朝向的映射失去了一个自由度，你无法再通过修改 yaw 让相机绕竖直轴转动——因为绕世界 $Y$ 轴的旋转此时恰好变成了绕视线方向的 roll。

工程上有三种处理方式：

- **钳制 pitch**：FPS 相机把俯仰限制在 $[-89^\circ, 89^\circ]$，既从数学上避开叉积退化，也符合人不能把脖子仰到 90° 后继续左右转头的直觉。本章的 `Camera` 类采用这一方案。
- **改用四元数**：用四元数表示朝向、用增量旋转累乘，可避免欧拉角的奇异点；但四元数仍需在交互层限制俯仰，否则相机朝向会翻滚。
- **增量基向量法**：不保存 yaw/pitch，而是每次用四元数或旋转矩阵直接旋转当前的 $\mathbf{f}$、$\mathbf{r}$、$\mathbf{u}$，把朝向视为三维旋转群上的点，从根本上绕开参数化奇异。

需要强调：万向锁是**参数化方式的缺陷**，不是“用矩阵就会出问题”。矩阵与四元数表示旋转本身没有奇异点，问题只出在“用两个角度去描述三个自由度”这一步。

## deltaTime、帧率无关移动与滚轮 FOV

最直观的移动写法是每帧执行 `position += front * speed`。它在 60 Hz 下看起来正常，换到 144 Hz 显示器后速度会凭空变成原来的 $2.4$ 倍。正确做法是记录相邻两帧的时间差：

$$
\Delta t = t_{\text{now}} - t_{\text{last}}, \qquad \mathbf{p}_{k+1} = \mathbf{p}_k + s\,\Delta t\,\hat{\mathbf{d}}
$$

以 $s=5$ 单位/秒为例：60 Hz 时 $\Delta t=16.667\text{ ms}$，每帧移动 $5\times 0.016667=0.0833$ 单位；144 Hz 时 $\Delta t=6.944\text{ ms}$，每帧移动 $0.0347$ 单位。两者每秒都恰好移动 $5$ 单位。若错误地按帧加 $0.1$ 单位，则 60 Hz 下是 $6$ 单位/秒，144 Hz 下变成 $14.4$ 单位/秒，同一份代码在不同屏幕上手感完全不同。

同时按住 W 与 D 时，方向向量是 $\mathbf{f}+\mathbf{r}$。两者都是单位向量且互相垂直，直接相加的长度是 $\sqrt{2}\approx 1.414$，若不归一化，斜向移动会比直行快 $41\%$。正确写法是 `glm::normalize(front + right)`，得到 $(0.7071,0,-0.7071)$ 这样的单位方向。按住 Shift 冲刺时把速度乘以 $2.5$ 即可，例如 $5$ 单位/秒提升到 $12.5$ 单位/秒。

还有两个容易被忽略的工程细节。其一，`deltaTime` 必须钳制，例如 `dt = std::min(dt, 0.1f)`：拖动窗口、切换桌面或断点调试会让 $\Delta t$ 突然变成几秒，若不限制，相机会一帧穿墙或飞出场景。即使如此，实时交互仍应使用可变步长、物理模拟使用固定步长，避免把两者混在一起。其二，如果希望相机有“惯性”，可让速度按指数曲线逼近目标速度：

$$
\mathbf{v}_{k+1} = \mathbf{v}_k + \left(\mathbf{v}_{\text{target}}-\mathbf{v}_k\right)\left(1-e^{-k\,\Delta t}\right)
$$

这个更新式与帧率无关：无论 $60$ 还是 $144$ 帧，经过相同时间后逼近程度一致；直接写 `v = lerp(v, target, 0.1)` 则会在高刷新率下变得迟钝。

滚轮缩放改变的是透视投影的 FOV，而不是相机位置。在垂直 FOV 为 $\theta$、距离为 $d$ 时，屏幕可见的竖直高度为：

$$
h = 2d\tan\!\left(\frac{\theta}{2}\right)
$$

距离 $d=3$ 时，$45^\circ$ 对应 $h=2\times 3\times\tan 22.5^\circ\approx 2.485$；滚轮把 FOV 缩到 $30^\circ$ 后，$h\approx 1.608$，可见范围缩小到原来的 $64.7\%$，物体看起来放大了约 $1.55$ 倍。实现上每次滚轮事件执行 `fov -= yoffset * 2.0f` 并把结果钳制在 $[20^\circ, 90^\circ]$，避免缩放到 $0^\circ$ 导致除零，或放大到 $170^\circ$ 产生夸张畸变。FOV 缩放与“把相机推近”并不等价：推近会改变遮挡关系与透视视差，FOV 缩放更接近摄影中的变焦，适合望远镜、狙击镜一类的交互。无论改 FOV 还是窗口宽高比，都要在每帧重新计算投影矩阵；相机类只需暴露 `GetFov()`，由渲染循环传入 `glm::perspective`。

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

相机类完整实现如下。它把位置、朝向、FOV、速度与灵敏度全部封装起来，对外只暴露“按键移动”“鼠标转向”“滚轮缩放”三个语义清晰的方法：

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

注意 `ProcessMouseMovement` 的钳制放在 `UpdateCameraVectors()` 之前：只要 `m_pitch` 永远到不了 $\pm 90^\circ$，`cross(m_front, m_worldUp)` 的长度就始终大于零。如果希望改成“贴地行走”的相机，可把 `FORWARD/BACKWARD` 的位移方向换成 `glm::normalize(glm::vec3(m_front.x, 0.0f, m_front.z))`，这样抬头时按 W 不会升空；本章保留完整自由飞行，方便观察立方体的各个面。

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

下面的 `main.cpp` 把相机、回调、立方体与投影更新全部接好。立方体用 6 个面各 4 个顶点生成，保证从外侧看是逆时针绕序，这样才能安全开启背面剔除；同时沿用第 4 章的 sRGB 默认帧缓冲，片段着色器输出线性颜色，由硬件完成最终编码：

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

运行后应看到一个带方向光明暗的立方体在画面中央缓慢自转：按 W/S 前后飞行、A/D 左右平移、空格上升、左 Ctrl 下降，按住左 Shift 提速；移动鼠标可 360° 环顾，滚轮在 $20^\circ$ 到 $90^\circ$ 之间平滑改变 FOV。几个核心细节值得复盘：

- `uNormalMatrix` 用 `transpose(inverse(mat3(model)))` 计算，是含非均匀缩放时的通用写法；本章只有旋转，直接用 `mat3(model)` 也正确，但第 6 章给物体加非均匀缩放后，这种写法能保证法线方向不歪。
- 启动时用 `glfwGetFramebufferSize` 初始化宽高，之后由 `framebufferSizeCallback` 同步 `gFbWidth/gFbHeight`，并据此计算 `aspect`；镜头缩放与窗口变化都会立刻反映到投影矩阵。
- `gFirstMouse` 不可省略：隐藏光标后第一次 `cursorPosCallback` 的坐标往往与 `gLastX/gLastY` 相差很大，会瞬间把相机甩到天上。
- `glEnable(GL_DEPTH_TEST)` 让遮挡关系正确；`GL_CULL_FACE` 与 `glFrontFace(GL_CCW)` 配合 `buildCube()` 的绕序剔除背面，既省片元又能及时暴露绕序写错的面。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 窗口拉宽后立方体被横向拉长，缩放窗口时比例失真 | `glm::perspective` 的 `aspect` 用了旧的窗口尺寸，或误用逻辑尺寸/固定值 | 用 `glfwGetFramebufferSize` 取得物理像素宽高，每帧计算 `aspect = fbW / fbH`；在 resize 回调里同步更新 |
| 相机背后的物体突然出现在屏幕上、或三角形翻转 | 在顶点着色器里手动执行 `gl_Position.xyz /= gl_Position.w`，绕过了齐次裁剪 | 只输出裁剪坐标，让硬件先裁剪再做透视除法；不要在 shader 中提前除以 $w$ |
| 旋转时某些面消失，或看到立方体内部 | 三角形绕序与 `glFrontFace` 不一致，被背面剔除；或 `buildCube` 的角点顺序写反 | 从外侧看保证逆时针；调试时先 `glDisable(GL_CULL_FACE)`，确认几何无误后再开启剔除 |
| 鼠标一抬到最高处画面旋转、抖动或整片变黑 | pitch 接近 $\pm 90^\circ$，`cross(front, worldUp)` 退化为零向量，归一化产生 NaN | 把 pitch 钳制在 $[-89^\circ,89^\circ]$；自由相机改用四元数或增量基向量 |
| 144 Hz 显示器上移动明显变快，或卡顿后相机瞬移 | 按帧累加位移而非乘以 `deltaTime`；或未钳制异常大的 `dt` | 所有移动乘以 `deltaTime`，并 `dt = std::min(dt, 0.1f)`；固定步长物理与可变步长渲染分离 |
| 斜向按 W+D 比直行更快，FOV 滚轮缩到 0 或变成负数 | 方向向量未归一化；`fov` 没有上下限 | 对 `front + right` 归一化；将 FOV 钳制到 $[20^\circ,90^\circ]$ |
| 相机初始朝向正确，但第一次移动鼠标视角猛甩 | 隐藏光标后的首帧 `xoffset/yoffset` 未用 `firstMouse` 丢弃 | 设置 `gFirstMouse` 标志，首帧只记录坐标、不累加角度 |

## 本章小结

- 顶点从局部空间到屏幕依次经过 $M$、$V$、$P$、透视除法与视口变换；裁剪发生在透视除法之前，必须保留齐次坐标。透视除法由硬件完成，手写会破坏裁剪与透视校正插值。
- LookAt 的核心是构造正交基：$\mathbf{f}$ 为视线方向，$\mathbf{r}=\text{normalize}(\mathbf{f}\times\mathbf{u}_w)$，$\mathbf{u}=\mathbf{r}\times\mathbf{f}$；观察矩阵是相机世界变换的逆，旋转部分转置、平移部分取 $-\mathbf{R}^\top\mathbf{e}$。
- 透视投影写入 $w=-z_{\text{view}}$，NDC 深度按 $z_{\text{ndc}} = \frac{(f+n)d-2fn}{d(f-n)}$ 非线性分布，近平面附近的精度远高于远处；近平面过小会显著加剧 Z-Fighting。
- yaw/pitch 是简洁的相机参数化，但在 pitch $=\pm 90^\circ$ 处两个旋转轴重合，基向量退化，即万向锁；FPS 相机通过钳制俯仰规避，自由相机应使用四元数。
- 所有移动乘以 `deltaTime`，对角线方向归一化，并钳制异常帧间隔；滚轮缩放改变 FOV 而非相机位置，可见高度满足 $h=2d\tan(\theta/2)$。
- 完整相机类只需保存位置与朝向、在鼠标事件中更新 yaw/pitch，每帧输出 `lookAt` 视图矩阵，并把 `GetFov()` 交给 `perspective`；配合深度测试、背面剔除与正确绕序即可稳定渲染三维几何体。

下一章将把立方体上那层简陋的“法线点乘”换成完整的**光照模型**：从 Lambert 漫反射与 Phong 高光讲到 Blinn-Phong 半程向量，严格推导法线矩阵 $(\mathbf{M}^{-1})^\top$，再搭建材质结构体与平行光、点光源、聚光灯三类光源的多光源着色器。

## 动手练习与思考题

1. **LookAt 手算验证**：相机位于 $\mathbf{e}=(3,1,0)$，注视 $\mathbf{c}=(0,1,0)$，世界上方向 $\mathbf{u}_w=(0,1,0)$。请计算 $\mathbf{f}$、$\mathbf{r}$、$\mathbf{u}$ 与观察矩阵 $V$，并验证相机本身映射到原点、目标点映射到 $(0,0,-3)$。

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

验证：把 $\mathbf{e}=(3,1,0)$ 代入得 $(0,0,0)$；把 $\mathbf{c}=(0,1,0)$ 代入，第一行为 $0$、第二行为 $1-1=0$、第三行为 $0-3=-3$，正好是 $(0,0,-3)$。若结果与之一致，说明对“观察矩阵是相机变换的逆”这一理解已经到位。

</details>

2. **深度精度与 Z-Fighting**：取 $n=0.5$、$f=50$。分别计算 $d=1,5,10,25,50$ 处的 $z_{\text{ndc}}$ 与窗口深度 $z_{\text{win}}$；再计算 $d=25$ 处 24 位深度缓冲对应的世界空间分辨率。若把近平面改为 $n=0.05$，$d=25$ 处的分辨率会恶化多少倍？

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

3. **万向锁检查**：取 yaw $=30^\circ$、pitch $=60^\circ$，求前向向量 $\mathbf{f}$；再把 pitch 改成 $90^\circ$，解释为什么此时改变 yaw 无法改变朝向，并说明 `cross(front, worldUp)` 会发生什么。FPS 相机把 pitch 钳制在 $\pm 89^\circ$ 后，最小可能的 $|\mathbf{f}\times\mathbf{u}_w|$ 是多少？

<details>
<summary>参考答案与解题思路</summary>

$y=30^\circ$、$p=60^\circ$ 时，$\cos p=0.5$、$\sin p\approx 0.8660$、$\cos y\approx 0.8660$、$\sin y=0.5$，因此：

$$
\mathbf{f}=(0.5\times 0.8660,\;0.8660,\;0.5\times 0.5)=(0.4330,\;0.8660,\;0.2500)
$$

当 $p=90^\circ$ 时 $\cos p=0$、$\sin p=1$，于是 $\mathbf{f}=(0,1,0)$，与 yaw 完全无关；此时绕世界 $Y$ 轴的旋转只是让相机绕自身视线打转（roll），不再改变朝向。同时 $\mathbf{f}$ 与 $\mathbf{u}_w=(0,1,0)$ 平行，$\mathbf{f}\times\mathbf{u}_w=\mathbf{0}$，归一化即产生 NaN，整个视图基失效。

钳制到 $\pm 89^\circ$ 时，$|\mathbf{f}\times\mathbf{u}_w|=\cos 89^\circ\approx 0.01745$，虽然很小但严格大于零，归一化仍安全。若需要更平滑的高仰角操作，可以把上限收到 $\pm 85^\circ$，或改用四元数。

</details>

4. **帧率无关与缩放计算**：某自由相机的移动速度为 $6$ 单位/秒，按住 Shift 冲刺为 $2.5$ 倍。若错误地每帧固定移动 $0.1$ 单位而不乘 `deltaTime`，60 Hz 与 144 Hz 下每秒分别移动多少？若正确乘以 `deltaTime`，两种刷新率下每秒各移动多少、每帧各移动多少？再计算距离 $d=5$ 时，FOV 从 $45^\circ$ 缩到 $30^\circ$ 后可见竖直高度的变化比例。

<details>
<summary>参考答案与解题思路</summary>

若不乘 `deltaTime` 且每帧固定加 $0.1$ 单位，则 60 Hz 下每秒 $60\times 0.1=6$ 单位；144 Hz 下每秒 $144\times 0.1=14.4$ 单位，约为前者的 $2.4$ 倍。

若正确使用 `deltaTime` 且不冲刺：60 Hz 时每帧 $\Delta t=1/60\text{ s}$，位移 $6/60=0.1$ 单位，每秒共 $6$ 单位；144 Hz 时每帧位移 $6/144\approx 0.0417$ 单位，每秒仍是 $6$ 单位。冲刺时速度 $15$ 单位/秒，60 Hz 每帧 $0.25$ 单位、144 Hz 每帧约 $0.1042$ 单位，两者每秒都移动 $15$ 单位。

距离 $d=5$ 时：
- $45^\circ$：$h_1=2\times 5\times\tan 22.5^\circ\approx 4.142$；
- $30^\circ$：$h_2=2\times 5\times\tan 15^\circ\approx 2.679$。

变化比例为 $h_2/h_1\approx 0.647$，即可见竖直高度缩小到原来的约 $64.7\%$，画面中的物体看起来放大约 $1.55$ 倍。若在代码里直接 `position += front * 6.0` 而不乘 `deltaTime`，上述所有“每秒相同”的结论都会失效，高刷新率屏幕上相机将明显更快——记得同时钳制 `dt` 的上界，避免卡顿后瞬移。

</details>
