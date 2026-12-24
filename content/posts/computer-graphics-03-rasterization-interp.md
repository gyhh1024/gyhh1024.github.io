---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 3
series_title: 计算机图形学
tags: [光栅化, 透视矫正插值, 抗锯齿]
title: 计算机图形学 03 · 裁剪、透视除法与软件光栅化
summary: 从裁剪、透视除法到像素光栅化：把齐次裁剪、Bresenham、边函数、左上规则与透视矫正写成可运行代码，附抗锯齿取舍、纹理折痕排错与面试题，推导折叠。
---

## 本章目标与前置知识

第 2 章结束时，每个顶点已经被 `MVP` 矩阵送入**裁剪空间（Clip Space）**，变成四维齐次坐标 `(x_c, y_c, z_c, w_c)`。本章要把这些漂浮在空间里的三角形真正“拍扁”并离散化成屏幕上的彩色像素——这就是实时渲染管线里的**光栅化（Rasterization）**阶段。你不需要先成为 GPU 架构师；这一章的目标是：打开一个 PPM 光栅化器，知道每一行在算什么；看到错误图像时，能判断问题出在裁剪、视口、覆盖、插值还是抗锯齿。

学完本章，你应当能独立完成下面这些任务：

1. **能解释并排查**“为什么裁剪必须在透视除法之前”：说出 `w ≤ 0`、跨相机平面、近平面附近膨胀三种后果，并写出近平面裁剪条件。
2. **能完成**从裁剪空间到 NDC 再到屏幕视口的变换，解释像素中心 `(x + 0.5, y + 0.5)` 与 Y 轴方向，定位半像素偏移和图像上下颠倒。
3. **能实现** Bresenham 全八分象限整数画线，并用手算/打印验证 `(0, 0) → (8, 3)` 的像素序列。
4. **能实现** AABB 包围盒 + Edge Function + Top-Left Rule 的三角形光栅化；能用共享边测试验证“不漏不重”，解释共享边黑缝与双重混合。
5. **能实现** `1/z` 透视矫正插值，解释 UV 折痕；能用屏幕中点算例对比 `0.5` 与 `1/6`，并知道深度缓冲与 3D 属性在插值上的区别。
6. **能比较** SSAA、MSAA、FXAA 的覆盖率、着色次数和带宽，能运行输出 PPM 的迷你光栅化器，并说清 MSAA 为何治不了 Alpha Test 锯齿。

前置知识：第 1 章的二维叉积与重心坐标、第 2 章的齐次坐标与透视投影（特别注意 `w_c = -z_view`）。如果矩阵部分已经忘了一半，先记住一个事实：**裁剪空间里 `w` 就是观察距离，可见点的 `w` 为正。**

---

## 程序员视角：这章用在哪

只要你写的是“把几何变成像素”的代码，这章就直接相关。GPU 硬件替你做了光栅化，但**什么时候它会做错、为什么贴图会折、为什么边缘有缝、为什么开了 MSAA 还是闪**，都要靠这一章判断。自研渲染器、离线预览、游戏引擎工具链、矢量图形/地图渲染、复古游戏模拟器、像素风工具、AR 贴纸变形、图像透视校正，都会重新实现或部分实现这里的算法。WebGL/WebGPU、OpenGL、Vulkan、Direct3D 的 API 只是把状态和缓冲暴露出来；真正决定画面的是像素中心、绕序、Top-Left、透视矫正和采样策略这些约定。面试里问“MSAA 和 FXAA 区别”“为什么共享边会漏缝”“1/z 透视矫正是什么”，考的是你能不能从像素级解释现象，而不是背概念。

不做图形岗位，也会碰到同一批问题。做 2D 图形/图表/PDF/Canvas，抗锯齿、半像素对齐和覆盖率会直接影响清晰度；做音视频和图像处理，透视变换、重采样、alpha 边缘处理是常见需求；做视觉/AI，图像配准、ROI、贴纸跟踪、3D 重建的视图合成会遇到投影和插值；做前端/移动端，Canvas、WebGL、原生 UI 的混合渲染经常出现“边缘发虚、半像素偏移、MSAA 不生效”。更实际的是调试能力：知道每个像素是怎么来的，才能在 RenderDoc 或 WebGL Inspector 里看懂一次 draw call 的覆盖结果。

数学上，这一章真正需要的是二维有向面积、线性插值、齐次除法和一点概率直觉。完整证明（齐次裁剪、Bresenham 增量、1/z 矫正、覆盖率统计）都放在折叠块里；第一遍完全可以在 README 级别理解后直接跑代码，把 PPM 生成出来，再挑一个像素手工验证。最值得花时间的三件事：**自己写一遍光栅化循环、做一次共享边计数测试、做一次仿射 vs 透视矫正的对照实验。**

- **真实场景**：自研/离线渲染器、引擎调试工具、2D 矢量渲染与 UI、AR 贴纸/透视贴图、图像变形、视频合成、模拟器显示、GPU 调试。
- **技术栈**：WebGL/WebGPU、OpenGL、Vulkan、Direct3D；Unity/Unreal 的渲染管线与后处理；Canvas 2D、Skia、Cairo、SVG；RenderDoc、NSight、WebGL Inspector。
- **面试关联**：裁剪顺序、像素中心、Bresenham、Edge Function、Top-Left Rule、透视矫正、SSAA/MSAA/FXAA、覆盖率、半透明顺序。
- **可以晚点看**：1/z 的完整代数证明、Sutherland-Hodgman 的多边形细节、旋转网格的统计推导；先记住结论、代码和验证方法。
- **最快自检**：共享边每个像素只覆盖一次；屏幕中点 s=0.5 的透视 UV 是 1/6 而不是 0.5；MSAA 4× 的覆盖率只有 5 个档位。

---

## 齐次空间裁剪、透视除法与视口变换

初学者最容易问的问题是：“直接把 `(x_c, y_c, z_c)` 除以 `w_c`，然后丢掉超出 `[-1, 1]` 的三角形，不就行了吗？”**不行。** 透视除法在数学上只是一次坐标缩放，但它要求 `w_c > 0`；一旦顶点在相机后方，`w_c ≤ 0`，除法会带来灾难。

第一，**除零与符号翻转**。如果一个三角形横跨相机平面：一个顶点在相机前方，视图空间 `z_view = -2`，于是 `w_c = 2`；另一个顶点在相机身后，`z_view = +1`，于是 `w_c = -1`。直接除以负的 `w_c`，身后那个顶点会被“镜像”到屏幕前方，三角形变成横跨全屏的怪面；如果 `w_c = 0`，直接除零得到 `Inf`/`NaN`。第二，**靠近眼睛的三角形会爆炸**：`w_c` 接近 `0+` 时，除以极小数会让坐标膨胀成数百万像素大的包围盒，拖垮光栅化器，还可能造成整数溢出。第三，**属性插值会错**：跨越相机平面的边，`t` 与 `w` 的关系在两侧不同，线性插值会给出没有几何意义的结果。

因此，现代 GPU 必须在透视除法**之前**的齐次裁剪空间里，把图元裁剪到视锥内部。OpenGL 约定下，6 个裁剪平面直接写成无除法的线性不等式（Direct3D/Vulkan 的近/远平面条件改为 `0 ≤ z_c ≤ w_c`）：

$$
-w_c \le x_c \le w_c,\qquad -w_c \le y_c \le w_c,\qquad -w_c \le z_c \le w_c,\qquad w_c > 0
$$

**Sutherland-Hodgman 多边形裁剪**逐个半空间处理多边形。对某个平面边界函数 `f(P)`（例如近平面 `f = w_c + z_c ≥ 0`），遍历每条有向边 `A → B`：

- 两端都在内侧：保留 `B`。
- 两端都在外侧：丢弃这条边。
- 从内到外：算出交点 `I = A + t(B - A)`，保留 `I`。
- 从外到内：保留交点 `I` 和 `B`。

注意，裁剪发生在透视除法之前，顶点携带的颜色、法线、UV 等属性也按同一个 `t` 线性插值——在齐次空间里这是**精确**的，不需要透视矫正。一个三角形被 6 个平面切过，最多会变成 9 边形；切完之后按扇形重新三角化，再送进光栅化。裁剪交点参数和多边形细节见折叠块。

> [!TIP]
> **Guard-Band Clipping（保护带裁剪）**：真实 GPU 很少对左右上下四个屏幕边缘做昂贵的几何裁剪和三角形拆分。常见做法是只在**近平面**做真实裁剪，同时给 `(x, y)` 一个很大的保护带（例如 `[-32768, 32767]` 像素），超出屏幕的小三角形直接交给光栅化器用包围盒截断。这样能减少几何阶段的分支和拓扑拆分开销。你自己写软件渲染器时，也只需先处理近平面，屏幕外的部分靠 AABB 裁剪掉。

裁剪完成后，所有顶点都保证 `w_c > 0`。执行**透视除法**得到 NDC，再做**视口变换**，把 `[-1, 1]²` 映射到 `[0, W] × [0, H]`，并把深度映射到 `[0, 1]`：

```python
def viewport(x_ndc, y_ndc, z_ndc, w, h, y_down=False):
    """NDC -> 屏幕坐标 + 深度 [0,1]；y_down=True 用于左上原点/图像坐标"""
    xs = (x_ndc + 1.0) * 0.5 * w
    ys = (1.0 - y_ndc) * 0.5 * h if y_down else (y_ndc + 1.0) * 0.5 * h
    return xs, ys, (z_ndc + 1.0) * 0.5

print(viewport(0.0, 0.0, -1.0, 16, 10))             # (8.0, 5.0, 0.0)   屏幕中心，近平面
print(viewport(1.0, 1.0, 1.0, 16, 10))              # (16.0, 10.0, 1.0) 右上角，远平面
print(viewport(0.0, 0.0, 0.0, 16, 10, y_down=True)) # (8.0, 5.0, 0.5)   Y 翻转
```

光栅化时，像素 `(i, j)` 占据的是连续区域 `[i, i+1) × [j, j+1)`，因此**采样测试点取像素中心 `(i + 0.5, j + 0.5)`**。如果拿整数角点去测试，整幅图会平移半个像素，表现为边缘发虚、对齐线偏移。PPM 图像文件、DirectX 和 Vulkan 常规帧缓冲的原点在左上角、`+Y` 向下；OpenGL 窗口坐标原点在左下角、`+Y` 向上。代码里用一个 `y_down` 标志或最后翻转行序都可以，但**全链路只能有一套约定**。

<details>
<summary>数学推导（可选看）：裁剪为什么在齐次空间、交点参数与属性插值</summary>

**1. 视锥的齐次不等式。** OpenGL 的裁剪体是 $[-1,1]^3$，等价于

$$
-w\le x\le w,\quad -w\le y\le w,\quad -w\le z\le w,\quad w>0
$$

这 6 个半空间都能写成 $f(P)\ge0$ 的线性形式，例如：

- 近平面：$w+z\ge0$；
- 远平面：$w-z\ge0$；
- 左/右/下/上：$w+x\ge0$、$w-x\ge0$、$w+y\ge0$、$w-y\ge0$。

Direct3D/Vulkan 的深度范围是 $[0,1]$，对应 $0\le z\le w$，即 $z\ge0$ 与 $w-z\ge0$。

**2. 交点参数。** 对线段 $A\to B$，若 $f(A)$ 与 $f(B)$ 异号，令

$$
t=\frac{f(A)}{f(A)-f(B)}
$$

则 $I=A+t(B-A)$ 满足 $f(I)=0$：把 $f$ 的线性性展开即可验证。所有属性 $a$ 也按同一个 $t$ 插值：$a_I=(1-t)a_A+ta_B$。因为这一步发生在透视除法之前，属性在齐次空间是线性的，所以插值精确；到屏幕空间插值 3D 属性时才需要 $1/w$ 矫正。

**3. 为什么不能先除再裁。** 设可见点 $z=-2$、$w=2$，不可见点 $z=+1$、$w=-1$。若直接除：

$$
(x,y,z)_{\text{bad}}=\left(\frac{x}{-1},\frac{y}{-1},\frac{z}{-1}\right)
$$

不可见点的坐标整体反号，被翻到屏幕另一侧；而 $w=0$ 直接除零。更严重的是，若线段两端 $w$ 异号，点沿线段移动时 $w$ 会经过 0，投影点会“飞向无穷远”再回来；在屏幕空间做线性插值得到的是一条没有意义的路径。先裁剪掉 $w\le0$ 的部分，剩下的线段上 $w$ 同号且为正，透视除法才保持连续性。

**4. 视口变换。** 把 $[-1,1]$ 映射到 $[0,W]$：$x_s=(x_{\text{ndc}}+1)W/2$。若屏幕 $Y$ 向下，则 $y_s=(1-y_{\text{ndc}})H/2$；像素中心取 $(i+0.5,j+0.5)$ 是因为像素覆盖区间是 $[i,i+1)$，中心在区间中点。采样点选错会引入半像素偏移，这是“为什么文字/线条发虚”的常见原因之一。

</details>

---

## Bresenham 整数画线算法

现代 GPU 以三角形为基本图元，但在线框调试、UI 轮廓、像素风格绘图、体素 DDA 和嵌入式显示里，**Bresenham 画线**仍然值得掌握：它证明了如何只用整数加法和比较，逼近一条连续的直线。

先看第一八分象限：起点 `(x0, y0)`、终点 `(x1, y1)`，满足 `dx = x1 - x0 > 0`、`0 ≤ dy/dx ≤ 1`。因为每向右走一步 `x` 增 1，下一个像素要么保持高度 `(x+1, y)`，要么上升一格 `(x+1, y+1)`。判断依据是真实直线穿过中点 `(x+1, y+0.5)` 的上方还是下方。

用直线隐式方程 `F(x, y) = dy(x - x0) - dx(y - y0)`，并令 `D = 2F`（乘以 2 消掉 0.5）。初始值 `D0 = 2dy - dx`；之后每步只加一个常数：走水平方向加 `2dy`，走对角方向加 `2(dy - dx)`。符号决定选哪个像素：

$$
D_0=2\,dy-dx,\qquad
D\leftarrow D+2\,dy\ \text{(E)},\qquad
D\leftarrow D+2(dy-dx)\ \text{(NE)}
$$

整个循环没有浮点、没有乘法、没有除法。手算 `(0, 0) → (8, 3)` 会依次点亮 `(0,0) (1,0) (2,1) (3,1) (4,1) (5,2) (6,2) (7,3) (8,3)`，与真实斜率 `3/8` 的舍入结果一致；完整推导和逐步表在折叠块里。

下面是全八分象限的常用整数写法（`err = dx - dy`，误差量的缩放与上面的 `D` 不同，但都是中点误差累积；它通过交换 `x/y` 和步进方向统一处理所有斜率）：

```python
def bresenham(x0, y0, x1, y1):
    """全八分象限整数画线：返回包含两端点的像素坐标列表"""
    pts = []
    dx, dy = abs(x1 - x0), abs(y1 - y0)
    sx = 1 if x0 < x1 else -1
    sy = 1 if y0 < y1 else -1
    err = dx - dy  # 中点误差的整数形式
    while True:
        pts.append((x0, y0))
        if x0 == x1 and y0 == y1:
            break
        e2 = 2 * err
        if e2 > -dy:  # 误差允许时向 x 方向移动
            err -= dy
            x0 += sx
        if e2 < dx:   # 误差允许时向 y 方向移动
            err += dx
            y0 += sy
    return pts

print(bresenham(0, 0, 8, 3))
# [(0, 0), (1, 0), (2, 1), (3, 1), (4, 1), (5, 2), (6, 2), (7, 3), (8, 3)]
```

排查画线问题时，先打印像素列表和两端斜率，再检查：端点是否包含、`dx`/`dy` 是否取了绝对值、步进方向是否反了。线条断开通常不是 Bresenham 本身，而是线宽/端点/裁剪范围没处理好。

<details>
<summary>数学推导（可选看）：中点判别式的推导、递推与 `(0,0)→(8,3)` 手算表</summary>

**隐式方程。** 对第一八分象限，直线可写成

$$
F(x,y)=dy\,(x-x_0)-dx\,(y-y_0)
$$

由于 $dx>0$，点位于直线上方时 $F<0$，位于下方时 $F>0$。测试中点 $M=(x+1,y+0.5)$，令

$$
D=2F(x+1,y+0.5)
$$

**初始值。** 从 $(x_0,y_0)$ 出发，第一步测试 $(x_0+1,y_0+0.5)$：

$$
D_0=2\left(dy\cdot1-dx\cdot0.5\right)=2dy-dx
$$

**递推。** 若 $D\le0$，真实直线在中点下方，选水平点 $(x+1,y)$。下一步测试 $(x+2,y+0.5)$：

$$
\Delta D_{\text{E}}=2F(x+2,y+0.5)-2F(x+1,y+0.5)=2dy
$$

若 $D>0$，真实直线在中点上方，选对角点 $(x+1,y+1)$。下一步测试 $(x+2,y+1.5)$：

$$
\Delta D_{\text{NE}}=2\big(dy-dx\big)
$$

**手算 `(0,0)→(8,3)`。** 这里 $dx=8,dy=3$，$2dy=6$，$2(dy-dx)=-10$，$D_0=6-8=-2$：

| 当前像素 | D | 选择 | 下一步 D |
| :--- | :--- | :--- | :--- |
| `(0,0)` | `-2` | E | `+4` |
| `(1,0)` | `+4` | NE | `-6` |
| `(2,1)` | `-6` | E | `0` |
| `(3,1)` | `0` | E | `+6` |
| `(4,1)` | `+6` | NE | `-4` |
| `(5,2)` | `-4` | E | `+2` |
| `(6,2)` | `+2` | NE | `-8` |
| `(7,3)` | `-8` | E | `-2` |
| `(8,3)` | — | 结束 | — |

共 9 个像素，与真实斜率 $3/8=0.375$ 的四舍五入一致。

**全八分象限推广。** 预处理三步：若 $|dy|>|dx|$，交换 `x`、`y` 轴并标记 `steep`；若 `x0 > x1`，交换两端点；根据方向设置 `xstep`、`ystep` 为 $+1$ 或 $-1$。然后按第一八分象限的循环走，最后把交换过的坐标换回来。代码里的 `err` 写法把“交换轴、处理负斜率、横向/纵向步进”统一进了循环条件。

</details>

---

## 包围盒 + Edge Function 三角形光栅化

现代 GPU 通常不逐条扫描线求三角形交点（扫描线分支多、难以大规模并行），而是用 **Edge Function（边函数）** 对包围盒里的像素逐个或按 tile 并行测试：

1. **计算屏幕 AABB 包围盒**：取三个顶点屏幕坐标的最小/最大整数边界 `[minX, maxX] × [minY, maxY]`，与屏幕 `[0, W-1] × [0, H-1]` 求交。
2. **测试每个像素中心**：对 CCW 三角形（屏幕 `Y` 向上），三条边的有向面积都应非负。边函数定义为：

$$
E_{AB}(P)=(B_x-A_x)(P_y-A_y)-(B_y-A_y)(P_x-A_x)
$$

对像素中心 `P = (i + 0.5, j + 0.5)` 计算 `w0 = E_BC(P)`、`w1 = E_CA(P)`、`w2 = E_AB(P)`，令 `D = E_AB(C)`。若三者都非负（边界按 Top-Left Rule 处理），像素在三角形内；同时直接得到屏幕重心坐标：

$$
\alpha=\frac{w_0}{D},\qquad \beta=\frac{w_1}{D},\qquad \gamma=\frac{w_2}{D}
$$

3. **增量计算**：`E_AB(x, y)` 只是 `x`、`y` 的一次函数：水平右移一格固定增加 `-(B_y-A_y)`，垂直上移一格固定增加 `B_x-A_x`。GPU 可以在 tile 上并行算多行/多列，硬件实现里常用 SIMD 同时测试 2×2 或更多像素。

AABB 只是粗筛，真正决定“谁覆盖了像素”的是三条边函数的符号。若三角形退化成面积为零，`D = 0`，重心坐标会除零，必须提前拒绝。若顶点绕序反了（CW），三个 `w` 的符号会整体反过来，测试条件也要跟着改，否则整个三角形会被判成“外部”。

### Top-Left Rule：共享边到底归谁？

如果两个相邻三角形共享一条边，而某个像素中心恰好压在这条边上（`w = 0`），会发生什么？如果一律用 `w >= 0`，两个三角形都会画它：不透明重叠看不出来，但半透明混合时这条斜缝会变双倍亮；如果一律用 `w > 0`，两个都不画，屏幕上会漏出一条透风的黑缝。

DirectX 与 OpenGL 常用的**Top-Left Rule（左上规则）**是：正好落在边上的像素，**仅当该边是“顶边”或“左边”时才归属当前三角形**。以屏幕 `Y` 向上、顶点 CCW 为正面：

- **Top Edge**：完全水平（`dy == 0`）且向左走（`dx < 0`）。
- **Left Edge**：向下走（`dy < 0`）。

因为两个相邻三角形对同一条共享边的遍历方向相反，同一条边在一个三角形里是“顶/左”，在隔壁三角形里必然是“底/右”，每个边界像素就会被恰好一个三角形拥有。若屏幕 `Y` 向下（图像/DirectX 惯例），`dx`、`dy` 的符号要相应调整；**最可靠的办法是画图，顺着正面绕序走一圈，看哪条边位于上方或左侧，再用测试验证**。

```svg
<!-- caption: 图 3-1：AABB 包围盒内的 Edge Function 像素中心采样与 Top-Left Rule——共享边上的像素仅归属将其视为“左边/顶边”的三角形，避免黑缝与双重混合 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：包围盒与像素网格 -->
  <rect x="20" y="20" width="370" height="230" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">包围盒 + 像素中心 (x+0.5, y+0.5) 测试</text>

  <!-- 6x4 像素网格: x0=75, y0=72, cell=36 -->
  <g stroke="var(--svg-border)" stroke-width="0.9" fill="none">
    <rect x="75" y="72" width="216" height="144"/>
    <line x1="111" y1="72" x2="111" y2="216"/>
    <line x1="147" y1="72" x2="147" y2="216"/>
    <line x1="183" y1="72" x2="183" y2="216"/>
    <line x1="219" y1="72" x2="219" y2="216"/>
    <line x1="255" y1="72" x2="255" y2="216"/>
    <line x1="75" y1="108" x2="291" y2="108"/>
    <line x1="75" y1="144" x2="291" y2="144"/>
    <line x1="75" y1="180" x2="291" y2="180"/>
  </g>

  <!-- 被覆盖像素底色 -->
  <g fill="var(--svg-accent-soft)">
    <rect x="147" y="108" width="36" height="36"/>
    <rect x="183" y="108" width="36" height="36"/>
    <rect x="111" y="144" width="36" height="36"/>
    <rect x="147" y="144" width="36" height="36"/>
    <rect x="183" y="144" width="36" height="36"/>
    <rect x="219" y="144" width="36" height="36"/>
    <rect x="111" y="180" width="36" height="36"/>
    <rect x="147" y="180" width="36" height="36"/>
    <rect x="183" y="180" width="36" height="36"/>
    <rect x="219" y="180" width="36" height="36"/>
  </g>

  <!-- AABB 虚线框 -->
  <rect x="85" y="88" width="194" height="120" fill="none" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="5 3"/>

  <!-- 三角形 -->
  <polygon points="88,204 276,196 172,90" fill="none" stroke="var(--svg-accent)" stroke-width="2.2"/>

  <!-- 像素中心点 (命中绿，未命中灰) -->
  <g>
    <!-- row 1 (y=126) -->
    <circle cx="93" cy="126" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="129" cy="126" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="165" cy="126" r="3.5" fill="var(--svg-green)"/>
    <circle cx="201" cy="126" r="3.5" fill="var(--svg-green)"/>
    <circle cx="237" cy="126" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="273" cy="126" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <!-- row 2 (y=162) -->
    <circle cx="93" cy="162" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="129" cy="162" r="3.5" fill="var(--svg-green)"/>
    <circle cx="165" cy="162" r="3.5" fill="var(--svg-green)"/>
    <circle cx="201" cy="162" r="3.5" fill="var(--svg-green)"/>
    <circle cx="237" cy="162" r="3.5" fill="var(--svg-green)"/>
    <circle cx="273" cy="162" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <!-- row 3 (y=198) -->
    <circle cx="93" cy="198" r="3" fill="var(--svg-muted)" opacity="0.5"/>
    <circle cx="129" cy="198" r="3.5" fill="var(--svg-green)"/>
    <circle cx="165" cy="198" r="3.5" fill="var(--svg-green)"/>
    <circle cx="201" cy="198" r="3.5" fill="var(--svg-green)"/>
    <circle cx="237" cy="198" r="3.5" fill="var(--svg-green)"/>
    <circle cx="273" cy="198" r="3" fill="var(--svg-muted)" opacity="0.5"/>
  </g>
  <text x="303" y="102" font-size="11" fill="var(--svg-amber)" text-anchor="start">AABB</text>
  <text x="303" y="118" font-size="11" fill="var(--svg-amber)" text-anchor="start">包围盒</text>
  <text x="205" y="236" font-size="11" fill="var(--svg-muted)" text-anchor="middle">绿点：w&#x2080;, w&#x2081;, w&#x2082; &#x2265; 0（覆盖） · 灰点：至少一项 &lt; 0</text>

  <!-- 右侧：Top-Left Rule -->
  <rect x="410" y="20" width="330" height="230" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="575" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">Top-Left Rule 解决共享边归属</text>

  <!-- 左上三角形 T1 (绿顶+绿左) -->
  <polygon points="465,88 645,88 495,204" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2"/>
  <!-- 右下三角形 T2 (共享边是它的左边!) -->
  <polygon points="645,88 675,204 495,204" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <!-- 高亮共享斜边 -->
  <line x1="645" y1="88" x2="495" y2="204" stroke="var(--svg-rose)" stroke-width="3.2"/>
  <!-- 恰好落在共享边上的像素中心 -->
  <circle cx="570" cy="146" r="5" fill="var(--svg-rose)" stroke="var(--svg-surface)" stroke-width="1.5"/>

  <text x="520" y="122" font-size="12" font-weight="600" fill="var(--svg-green)" text-anchor="middle">T&#x2081;</text>
  <text x="520" y="138" font-size="10" fill="var(--svg-muted)" text-anchor="middle">共享边=右边</text>
  <text x="618" y="170" font-size="12" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">T&#x2082;</text>
  <text x="618" y="186" font-size="10" fill="var(--svg-muted)" text-anchor="middle">共享边=左边&#x2713;</text>

  <text x="555" y="79" font-size="11" fill="var(--svg-green)" text-anchor="middle">Top Edge &#x2713;</text>
  <text x="454" y="152" font-size="10" fill="var(--svg-green)" text-anchor="middle">Left&#x2713;</text>
  <text x="575" y="236" font-size="11" fill="var(--svg-muted)" text-anchor="middle">边上红点仅归属 T&#x2082;：无漏缝、无重画</text>
</svg>
```

> [!NOTE]
> 为什么不是“扫描线求交点”？一方面扫描线需要维护边表、按行求交，分支和排序不适合 GPU 的大规模并行；另一方面，edge function 对每个像素独立，天然适合 2×2 quad、tile 和 SIMD。代价是边界处的浮点一致性和 Top-Left 规则必须严格，否则就会出现漏缝/双重覆盖。三角形内部的像素也完全不需要知道“扫描线”，只需要三个符号判断。

<details>
<summary>数学推导（可选看）：边函数、有向面积、重心坐标与增量更新</summary>

**边函数就是两倍有向面积。** 在二维中，向量 $(B-A)$ 与 $(P-A)$ 的二维叉积为

$$
E_{AB}(P)=(B_x-A_x)(P_y-A_y)-(B_y-A_y)(P_x-A_x)
$$

它等于三角形 $ABP$ 的两倍有向面积；当 $A,B,P$ 逆时针排列时为正。对 CCW 三角形 $ABC$，$D=E_{AB}(C)>0$ 是三角形两倍面积。

**重心坐标。** 由第 1 章的 2D 面积比：

$$
\alpha=\frac{E_{BC}(P)}{D},\qquad
\beta=\frac{E_{CA}(P)}{D},\qquad
\gamma=\frac{E_{AB}(P)}{D}
$$

注意 $w_0=E_{BC}(P)$ 对应顶点 $A$ 的权重，$w_1=E_{CA}(P)$ 对应 $B$，$w_2=E_{AB}(P)$ 对应 $C$；三者分母都是同一个 $D=E_{AB}(C)$。因为 $E_{BC}(P)+E_{CA}(P)+E_{AB}(P)=D$（面积划分），所以 $\alpha+\beta+\gamma=1$。当 $P$ 在三角形内时三个边函数同号；在边上时有一个为 0；在外侧时至少一个为负。

**线性与增量。** 展开 $E_{AB}(x,y)$：

$$
E_{AB}(x,y)=(B_x-A_x)y-(B_y-A_y)x+\text{const}
$$

所以对固定的边，沿屏幕 $x$ 每走一格，$E$ 增加 $-(B_y-A_y)=A_y-B_y$；沿 $y$ 每走一格，$E$ 增加 $B_x-A_x$。光栅化器可以为每条边预计算两个增量，在 AABB 内用加法更新三个边函数；由于像素中心是 $(i+0.5,j+0.5)$，初始值只需在包围盒左上角算一次。

**退化与绕序。** 若 $D=0$，三点共线或重合，不能做除法，应直接丢弃。若 $D<0$，说明顶点是 CW 绕序；要么交换两个顶点修正，要么把测试条件和 Top-Left 规则同时翻转。**只改一边不改另一边，就会出现“整个三角形消失”或“边界归属错误”。**

**Top-Left 的计数性质。** 两个相邻三角形共享边 $AB$，设一个三角形沿 $A\to B$ 遍历，另一个沿 $B\to A$ 遍历。若 $AB$ 对前者的有向边是“左/顶”，则对后者就是“右/底”；规则只为前者把 $w=0$ 判为内部，因此共享边上的每个像素恰好被覆盖一次。这也是为什么 Top-Left 必须与绕序、屏幕 Y 方向绑定，而不能孤立地写一个 `dx < 0`。

</details>

---

## 透视矫正插值：`1/z` 到底在矫正什么？

屏幕空间的重心坐标 `(α_s, β_s, γ_s)` 是线性的，用它来插值 `1/w` 和 `attr/w`，再把结果除以插值出的 `1/w`，就能还原三维属性。这也是整章最容易“背下来但不知道为什么”的定理。

### 为什么直接插值 UV 会折？

考虑视图空间里的一条三维线段（三角形的一个截面），连接端点 `A(x_A, Z_A)` 与 `B(x_B, Z_B)`，其中 `Z = -z_view > 0`。线段上按三维参数 `t` 插值得到的属性 `I`（UV、颜色、世界位置等）是线性的：`I_t = (1-t)I_A + tI_B`。但投影到屏幕后，屏幕上的位置参数 `s` 与三维参数 `t` **不是同一个比例**：近端点在屏幕上占的跨度更大，所以屏幕中点对应的是更靠近近端的三维点。

具体到 `A = (-2, Z=2, u=0)`、`B = (2, Z=10, u=1)`，投影后屏幕两端为 `x_s = -1.0` 与 `x_s = +0.2`。屏幕正中点 `s = 0.5` 对应 `x_s = -0.4`：

- **错误：仿射插值** `u = 0.5·0 + 0.5·1 = 0.5`。
- **正确：透视矫正** `1/Z = 0.5/2 + 0.5/10 = 0.3`，所以 `Z = 10/3 ≈ 3.3333`；`u = Z·(0.5·0/2 + 0.5·1/10) = (10/3)·0.05 = 1/6 ≈ 0.1667`。

误差高达 3 倍。反代验证：`u = 1/6` 时，三维 `x = -2 + 4·(1/6) = -4/3`、`Z = 2 + 8·(1/6) = 10/3`，投影后 `x/Z = -0.4`，正好落在屏幕中点。这也解释了为什么 PS1 时代的贴图会在三角形对角线处“折断”：当时为了省成本，很多游戏直接用屏幕线性插值。

**正确做法**：在三角形设置阶段，对每个顶点预先计算 `inv_w = 1 / w` 和 `attr_over_w = attr / w`；逐像素用屏幕重心坐标线性插值 `inv_w` 和 `attr_over_w`；最后用 `w_corr = 1 / interp(inv_w)` 还原，并计算 `attr = interp(attr_over_w) * w_corr`。对于屏幕重心坐标 `(α_s, β_s, γ_s)`，总公式是：

$$
\frac{1}{Z_t}=\alpha_s\frac{1}{Z_0}+\beta_s\frac{1}{Z_1}+\gamma_s\frac{1}{Z_2},\qquad
I_t=Z_t\left(\alpha_s\frac{I_0}{Z_0}+\beta_s\frac{I_1}{Z_1}+\gamma_s\frac{I_2}{Z_2}\right)
$$

其中 OpenGL/Vulkan 管线里的 `w_i = -z_view,i = Z_i`，完全等价。**记住直觉**：`I` 本身不是屏幕线性的，但 `1/Z` 和 `I/Z` 是屏幕线性的。

```svg
<!-- caption: 图 3-2：倾斜四边形上的纹理插值对比——屏幕空间直接线性插值在两个三角面交界处产生明显的折痕扭曲（PS1 时代经典破绽），1/z 透视矫正恢复真实平行棋盘格 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：错误仿射插值 -->
  <rect x="20" y="20" width="350" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="195" y="46" font-size="13" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">错误：屏幕空间线性插值 (Affine)</text>

  <!-- 透视梯形: 近底 (55,195)-(335,195), 远顶 (125,75)-(265,75) -->
  <polygon points="55,195 335,195 265,75 125,75" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <!-- 内部对角线拆分 -->
  <line x1="55" y1="195" x2="265" y2="75" stroke="var(--svg-rose)" stroke-width="1.5" stroke-dasharray="4 3"/>
  <!-- 仿射折断的等 UV 线 (上下半三角形斜率突变!) -->
  <polyline points="125,195 160,135 160,75" fill="none" stroke="var(--svg-rose)" stroke-width="2"/>
  <polyline points="195,195 195,115 195,75" fill="none" stroke="var(--svg-rose)" stroke-width="1.5" opacity="0.6"/>
  <polyline points="265,195 230,135 230,75" fill="none" stroke="var(--svg-rose)" stroke-width="2"/>
  <polyline points="90,135 160,135 300,135" fill="none" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <text x="195" y="216" font-size="11" fill="var(--svg-muted)" text-anchor="middle">s=0.5 错配 u=0.500：对角线处纹理明显“折断”</text>

  <!-- 右侧：正确 1/z 透视矫正 -->
  <rect x="390" y="20" width="350" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="565" y="46" font-size="13" font-weight="600" fill="var(--svg-green)" text-anchor="middle">正确：1/z 透视矫正插值 (Perspective-Correct)</text>

  <polygon points="425,195 705,195 635,75 495,75" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <line x1="425" y1="195" x2="635" y2="75" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="4 3"/>
  <!-- 放射向消失点的直线 (真实等 u 线!) -->
  <line x1="495" y1="195" x2="530" y2="75" stroke="var(--svg-green)" stroke-width="2"/>
  <line x1="565" y1="195" x2="565" y2="75" stroke="var(--svg-green)" stroke-width="1.8"/>
  <line x1="635" y1="195" x2="600" y2="75" stroke="var(--svg-green)" stroke-width="2"/>
  <!-- 真实横线 (靠近远端明显加密!) -->
  <line x1="448" y1="155" x2="682" y2="155" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <line x1="468" y1="120" x2="662" y2="120" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <line x1="483" y1="94" x2="647" y2="94" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="565" y="216" font-size="11" fill="var(--svg-muted)" text-anchor="middle">s=0.5 还原真实 u=0.167：近疏远密、无缝跨对角线</text>
</svg>
```

> [!WARNING]
> 透视矫正有三个高频错误：（1）只插值了 `attr/w`，忘了再乘回 `1/interp(1/w)`，画面会整体偏暗/偏色且远处漂移；（2）插值了 `1/z` 却用 `z` 去乘属性，符号或量纲错；（3）把 `w` 当成了视图空间 `z`。做实验时，先用 `s=0.5` 的数值算例验证（正确应为 `u≈0.1667`），再相信图像。

<details>
<summary>数学推导（可选看）：1/z 与 I/z 屏幕线性的完整证明、手算验证</summary>

**设定。** 在视图空间里取一条线段，端点为 $A(x_A,Z_A)$、$B(x_B,Z_B)$，$Z=-z_{\text{view}}>0$；投影平面取 $Z=1$，屏幕坐标为 $u=x/Z$。线段上按三维参数 $t$ 插值：

$$
Z_t=(1-t)Z_A+tZ_B,\qquad x_t=(1-t)x_A+tx_B
$$

依附在表面上的任意属性（UV、颜色、法线等）对 $t$ 线性：

$$
I_t=(1-t)I_A+tI_B
$$

**屏幕参数。** 设屏幕空间参数为 $s$，则屏幕坐标为

$$
u_s=(1-s)\frac{x_A}{Z_A}+s\frac{x_B}{Z_B}
$$

另一方面它必须等于三维点 $P$ 的投影 $x_t/Z_t$：

$$
(1-s)\frac{x_A}{Z_A}+s\frac{x_B}{Z_B}
=\frac{(1-t)x_A+tx_B}{(1-t)Z_A+tZ_B}
$$

该式对任意 $x_A,x_B$ 恒成立，比较系数得

$$
\frac{1-t}{Z_t}=\frac{1-s}{Z_A},\qquad
\frac{t}{Z_t}=\frac{s}{Z_B}
$$

两式相加，左边分子 $(1-t)+t=1$，得到：

$$
\frac{1}{Z_t}=\frac{1-s}{Z_A}+\frac{s}{Z_B}
$$

**属性。** 用上面的关系：

$$
\frac{I_t}{Z_t}
=\frac{1-t}{Z_t}I_A+\frac{t}{Z_t}I_B
=(1-s)\frac{I_A}{Z_A}+s\frac{I_B}{Z_B}
$$

这就是“$1/Z$ 与 $I/Z$ 在屏幕空间线性”的完整证明。推广到三角形，把 $1-s$ 和 $s$ 换成屏幕重心坐标 $(\alpha_s,\beta_s,\gamma_s)$ 即可。

**手算验证。** 取 $A(x=-2,Z=2,u=0)$、$B(x=2,Z=10,u=1)$，屏幕坐标 $x_s=x/Z$ 分别为 $-1$ 和 $0.2$。屏幕中点 $s=0.5$：

$$
\frac{1}{Z_t}=\frac{0.5}{2}+\frac{0.5}{10}=0.3
\implies Z_t=\frac{10}{3}\approx3.3333
$$

$$
u_{\text{persp}}=Z_t\left(0.5\cdot\frac{0}{2}+0.5\cdot\frac{1}{10}\right)
=\frac{10}{3}\cdot0.05=\frac{1}{6}\approx0.1667
$$

仿射结果 $0.5$ 与正确值 $1/6$ 的差距，就是透视缩小带来的非线性；越倾斜、`Z_A` 与 `Z_B` 相差越大，扭曲越明显。

**深度与 3D 属性的区别。** 对平面三角形，$1/Z$ 屏幕线性；而屏幕深度 $z_{\text{ndc}}$ 是 $1/W$ 的仿射函数，因此在屏幕空间也是仿射的。硬件可以按屏幕重心坐标线性插值深度；需要透视矫正的是 UV、世界位置、法线、顶点色等未除以 $w$ 的属性。若要从深度反推视图距离，则用 $d=1/\operatorname{interp}(1/d)$。不要把“屏幕深度线性”和“视图距离线性”混为一谈。

</details>

---

## 走样与抗锯齿：SSAA、MSAA 与 FXAA

连续三角形有无限高频的阶跃边缘，而屏幕像素是离散方格。直接以像素频率采样，必然产生**频谱混叠（Aliasing）**：边缘出现锯齿阶梯、细线闪烁、远处纹理变成摩尔纹。抗锯齿的本质是在“覆盖率精度”与“着色算力/带宽”之间做选择。

| 方案 | 覆盖率测试 / 像素 | 片元着色 / 像素 | 显存开销 | 特点与局限 |
| :--- | :--- | :--- | :--- | :--- |
| **SSAA 4×**（超采样） | 4 次 | 4 次 | 约 4× | 以 4 倍分辨率渲染再降采样平均。画质最好，连纹理和 Shader 内部高频锯齿都能改善，但算力和带宽消耗高 |
| **MSAA 4×**（多重采样） | 4 次（含深度/覆盖） | 通常 1 次（除非开启 sample shading） | 约 4× 缓冲（硬件可压缩） | 只对几何边缘多采样；像素中心通常只着色一次，再按命中子样本数写入并 Resolve。无法修复 Alpha Test/`discard` 镂空边缘和 Shader 内部的锯齿 |
| **FXAA**（快速近似抗锯齿） | 1 次（后处理） | 1 次 + 边缘模糊 pass | 约 1×（零额外采样） | 全屏基于亮度梯度检测边缘并沿边缘切向平滑滤波。比 4× SSAA 便宜得多，也能抹平部分 Alpha 边缘；但会轻微糊化纹理/UI 细节，不解决时间抖动 |

```svg
<!-- caption: 图 3-3：SSAA 4× 与 MSAA 4× 的子样本工作机制差异（图中三角形恰好覆盖左上、右上、左下 3 个子样本，中心未被完全包围） -->
<svg viewBox="0 0 760 220" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：SSAA 4x -->
  <rect x="20" y="20" width="350" height="180" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="195" y="45" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">SSAA 4&#x00D7;：覆盖 + 着色均执行 4 次</text>

  <!-- 单个放大像素 (135..235, 65..165) -->
  <rect x="135" y="62" width="100" height="100" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <polygon points="135,62 235,62 235,120 135,162" fill="var(--svg-accent-soft)" opacity="0.85"/>
  <line x1="135" y1="162" x2="235" y2="120" stroke="var(--svg-accent)" stroke-width="2"/>
  <!-- 4 个子样本均标 S 表示独立 Shader -->
  <circle cx="160" cy="87" r="9" fill="var(--svg-rose)"/>
  <text x="160" y="91" font-size="10" font-weight="600" fill="var(--svg-surface)" text-anchor="middle">S1</text>
  <circle cx="210" cy="87" r="9" fill="var(--svg-rose)"/>
  <text x="210" y="91" font-size="10" font-weight="600" fill="var(--svg-surface)" text-anchor="middle">S2</text>
  <circle cx="160" cy="132" r="9" fill="var(--svg-rose)"/>
  <text x="160" y="136" font-size="10" font-weight="600" fill="var(--svg-surface)" text-anchor="middle">S3</text>
  <circle cx="210" cy="137" r="9" fill="none" stroke="var(--svg-muted)" stroke-width="1.5" stroke-dasharray="2 2"/>
  <text x="195" y="185" font-size="11" fill="var(--svg-muted)" text-anchor="middle">最终像素 = (S1 + S2 + S3 + bg) / 4（算力 4&#x00D7;）</text>

  <!-- 右侧：MSAA 4x -->
  <rect x="390" y="20" width="350" height="180" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="565" y="45" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">MSAA 4&#x00D7;：覆盖 4 次，仅着色 1 次</text>

  <!-- Rotated Grid 采样示意 -->
  <rect x="505" y="62" width="100" height="100" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <polygon points="505,62 605,62 605,120 505,162" fill="var(--svg-accent-soft)" opacity="0.85"/>
  <line x1="505" y1="162" x2="605" y2="120" stroke="var(--svg-accent)" stroke-width="2"/>
  <!-- 中心 1 次着色 -->
  <rect x="546" y="103" width="18" height="18" rx="3" fill="var(--svg-green)"/>
  <text x="555" y="116" font-size="10" font-weight="600" fill="var(--svg-surface)" text-anchor="middle">C</text>
  <!-- 4 个 RGSS 覆盖测试点 -->
  <circle cx="538" cy="78" r="5" fill="var(--svg-accent)"/>
  <circle cx="589" cy="95" r="5" fill="var(--svg-accent)"/>
  <circle cx="523" cy="128" r="5" fill="var(--svg-accent)"/>
  <circle cx="574" cy="147" r="5" fill="none" stroke="var(--svg-muted)" stroke-width="1.6"/>
  <text x="565" y="185" font-size="11" fill="var(--svg-muted)" text-anchor="middle">命中 3/4 覆盖点 &#x2192; 输出 0.75&#x00B7;C + 0.25&#x00B7;bg</text>
</svg>
```

**MSAA 的核心是“覆盖与着色解耦”**：每个像素保存 4 个子样本的覆盖/深度信息，但默认只在像素中心（或质心）执行一次片元着色，最终按命中子样本比例混合背景。图 3-3 右侧的四个子样本不是规则 2×2，而是歪斜的 **Rotated Grid**；这样水平/垂直方向的相邻子样本不会同时命中或脱靶，缓斜边能得到更平滑的灰阶过渡。现代引擎还会复用多帧历史信息做 **TAA（Temporal AA）**，用时间换空间。

工程选择上：几何边缘优先 MSAA（或在支持时用 TAA）；纹理缩小导致的闪烁要靠 Mipmap（下一章），MSAA 救不了；Alpha Test 镂空可以配合 Alpha-to-Coverage，或对镂空物体单独用 SSAA；FXAA 适合作为低端设备或后处理兜底，注意在色调映射后、UI 叠加前做，避免把 UI 文字和细纹理一起糊掉。WebGL 的 `antialias: true` 只是请求，实现可能因平台/驱动不同而失效；不要假设它一定生效。Vulkan/D3D 里则要显式设置采样数并创建对应的 resolve 目标。

<details>
<summary>数学推导（可选看）：覆盖率、灰阶与旋转网格为什么能改善斜边</summary>

**覆盖率估计。** 对一个像素，设 4 个子样本中有 $k$ 个落在三角形内，则输出颜色近似为：

$$
C_{\text{pixel}}=\frac{k}{4}C_{\text{tri}}+\left(1-\frac{k}{4}\right)C_{\text{bg}}
$$

$k$ 只能取 $0,1,2,3,4$，所以单像素边缘只有 5 个覆盖率档位；这就是 4× MSAA 的近似精度上限。提高采样数 $N$ 能把档位增加到 $N+1$，但边际收益递减、显存和带宽线性上升。

**为什么旋转网格更好。** 规则 2×2 网格中，陡峭的斜边可能在某一整列“同时命中”或“同时脱靶”，导致沿边方向的覆盖率呈规律性跳变；旋转网格把子样本在像素内错开，让同一方向的边在不同位置产生不同命中数，视觉上更平滑。它不增加采样数，只改变样本位置，因此是便宜的改进。

**覆盖与着色的分离。** SSAA 对每个子样本都执行完整着色，颜色在降采样时平均；MSAA 只保存子样本的覆盖/深度，默认在像素级着色一次，再根据覆盖率混合。这样几何边缘被平滑，但 Shader 内部的频率（例如程序化纹理、高光、Alpha Test）没有增加采样，因此 MSAA 不解决它们。若开启 sample shading，MSAA 会退化为每个子样本着色，成本上升。

**FXAA 的后处理本质。** FXAA 在最终颜色图上检测亮度边缘并做定向模糊，因此它不关心几何覆盖，也不产生真实的多重采样；它能覆盖 Alpha 边缘和部分 Shader 锯齿，但代价是纹理细节被平滑。对运动中的细线，后处理单帧也无法彻底消除时间闪烁，需要 TAA 或更高采样。

</details>

---

## 完整可运行代码：迷你软件三角形光栅化器（输出 PPM）

下面这份零依赖 Python 3 程序（核心约 70 行，可直接改写为 C++）实现了 **AABB + Edge Function + Top-Left Rule + `1/z` 透视矫正插值**，同时打印覆盖统计、ASCII 字符预览，并写出可直接用图片查看器打开的 `output.ppm`。代码里的屏幕 `Y` 向上；PPM 文件约定第一行是图像顶部，所以写文件时从 `height - 1` 倒序输出，避免图像上下颠倒。

```python
import math


def edge(ax: float, ay: float, bx: float, by: float, px: float, py: float) -> float:
    return (bx - ax) * (py - ay) - (by - ay) * (px - ax)


def is_top_left(ax: float, ay: float, bx: float, by: float) -> bool:
    """屏幕 Y 向上、CCW 绕序的 Top-Left Rule 判定"""
    dx, dy = bx - ax, by - ay
    is_top = (dy == 0.0 and dx < 0.0)
    is_left = (dy < 0.0)
    return is_top or is_left


def rasterize_triangle_ppm(width: int, height: int, verts: list[dict], out_path: str = "output.ppm") -> None:
    """verts: 3 个顶点 dict，含屏幕 x, y，观察正深度 z，以及属性 color=(r,g,b)"""
    fb = [[(0.0, 0.0, 0.0) for _ in range(width)] for _ in range(height)]
    v0, v1, v2 = verts
    area2 = edge(v0["x"], v0["y"], v1["x"], v1["y"], v2["x"], v2["y"])
    if area2 <= 0.0:
        raise ValueError("Triangle must be CCW with positive screen area")

    min_x = max(0, int(math.floor(min(v0["x"], v1["x"], v2["x"]))))
    max_x = min(width - 1, int(math.floor(max(v0["x"], v1["x"], v2["x"]))))
    min_y = max(0, int(math.floor(min(v0["y"], v1["y"], v2["y"]))))
    max_y = min(height - 1, int(math.floor(max(v0["y"], v1["y"], v2["y"]))))

    tl0 = is_top_left(v1["x"], v1["y"], v2["x"], v2["y"])
    tl1 = is_top_left(v2["x"], v2["y"], v0["x"], v0["y"])
    tl2 = is_top_left(v0["x"], v0["y"], v1["x"], v1["y"])

    inv_z = [1.0 / v["z"] for v in verts]
    covered = 0
    sum_rgb = [0.0, 0.0, 0.0]

    for py in range(min_y, max_y + 1):
        for px in range(min_x, max_x + 1):
            cx, cy = px + 0.5, py + 0.5
            w0 = edge(v1["x"], v1["y"], v2["x"], v2["y"], cx, cy)
            w1 = edge(v2["x"], v2["y"], v0["x"], v0["y"], cx, cy)
            w2 = edge(v0["x"], v0["y"], v1["x"], v1["y"], cx, cy)

            inside = (
                (w0 > 0.0 or (w0 == 0.0 and tl0))
                and (w1 > 0.0 or (w1 == 0.0 and tl1))
                and (w2 > 0.0 or (w2 == 0.0 and tl2))
            )
            if inside:
                a, b, g = w0 / area2, w1 / area2, w2 / area2
                # 1/z 透视矫正插值
                z_corr = 1.0 / (a * inv_z[0] + b * inv_z[1] + g * inv_z[2])
                rgb = tuple(
                    z_corr * (a * v0["c"][i] * inv_z[0] + b * v1["c"][i] * inv_z[1] + g * v2["c"][i] * inv_z[2])
                    for i in range(3)
                )
                fb[py][px] = rgb
                covered += 1
                for i in range(3):
                    sum_rgb[i] += rgb[i]

    # 输出 ASCII P3 格式 PPM（行从上到下翻转 Y）
    with open(out_path, "w", encoding="ascii") as f:
        f.write(f"P3\n{width} {height}\n255\n")
        for py in range(height - 1, -1, -1):
            line = []
            for px in range(width):
                r, g, b = fb[py][px]
                line.append(f"{int(round(r * 255))} {int(round(g * 255))} {int(round(b * 255))}")
            f.write(" ".join(line) + "\n")

    print(f"Covered pixels: {covered}")
    print(f"Average RGB: ({sum_rgb[0]/covered:.4f}, {sum_rgb[1]/covered:.4f}, {sum_rgb[2]/covered:.4f})")
    for py in range(height - 1, -1, -1):
        print("".join("#" if any(c > 0 for c in fb[py][px]) else "." for px in range(width)))


if __name__ == "__main__":
    # 1. 验证屏幕中点 1/z 矫正数值
    zA, zB = 2.0, 10.0
    for s in (0.25, 0.50, 0.75):
        zt = 1.0 / ((1.0 - s) / zA + s / zB)
        u_persp = zt * (s * 1.0 / zB)
        print(f"s={s:.2f}: affine_u={s:.4f}, Z={zt:.4f}, persp_u={u_persp:.4f}")

    # 2. 光栅化 16x10 演示三角形
    tri = [
        {"x": 2.0,  "y": 1.5, "z": 2.0,  "c": (1.0, 0.2, 0.2)},
        {"x": 14.0, "y": 2.5, "z": 10.0, "c": (0.2, 1.0, 0.3)},
        {"x": 6.5,  "y": 8.8, "z": 4.0,  "c": (0.2, 0.4, 1.0)},
    ]
    rasterize_triangle_ppm(16, 10, tri, "output.ppm")
```

预期输出（同时生成 `output.ppm`）：

```text
s=0.25: affine_u=0.2500, Z=2.5000, persp_u=0.0625
s=0.50: affine_u=0.5000, Z=3.3333, persp_u=0.1667
s=0.75: affine_u=0.7500, Z=5.0000, persp_u=0.3750
Covered pixels: 42
Average RGB: (0.6020, 0.4052, 0.4747)
................
......#.........
......##........
.....####.......
....######......
....########....
...##########...
...###########..
................
................
```

代码里有几处值得对照本章前面内容确认：

- `area2 <= 0` 直接抛错：这版要求 CCW 输入，避免绕序反了以后“覆盖测试全反”。
- 三个 `w` 的顺序是 `edge(v1,v2,P)`、`edge(v2,v0,P)`、`edge(v0,v1,P)`，分别对应顶点 0、1、2 的重心权重；如果顺序弄错，颜色/UV 会“顶点属性错位”。
- `w0 > 0.0 or (w0 == 0.0 and tl0)`：只有 `w == 0` 且该边是 Top-Left 时才通过，这是“不漏不重”的关键。
- 插值先算 `a, b, g`（屏幕重心坐标），再用 `inv_z` 与 `attr * inv_z` 求出 `z_corr` 和颜色；把这段改成直接 `a*c0 + b*c1 + g*c2` 就能得到仿射版本的对照图。
- `is_top_left` 假定屏幕 `Y` 向上、CCW 为正面；若你改用左上原点，需要同时调整符号和行输出顺序。

你可以修改三角形顶点或每个顶点的 `z`，观察覆盖范围和颜色变化；把 `z` 设置为差异很大的值，可以放大透视矫正与仿射插值的差别。

---

## 面试高频与速查

**Q：为什么裁剪必须在透视除法之前？直接除 `w` 会怎样？**
A：透视除法要求 `w > 0`。顶点在相机后方时 `w < 0`，除以负值会把坐标镜像到屏幕前方；`w = 0` 会除零；`w → 0+` 会让三角形膨胀到巨大包围盒。跨相机平面的边投影会经过无穷远，屏幕空间插值也没有意义。因此先在齐次空间按 `-w ≤ x,y,z ≤ w` 裁剪，再对剩余顶点除以 `w`。

**Q：视口变换怎么做？为什么采样像素中心 `(x + 0.5, y + 0.5)`？**
A：`x_s = (x_ndc + 1)/2 · W`，`y_s = (y_ndc + 1)/2 · H`（屏幕 Y 向下时用 `1 - y_ndc`），深度映射到 `[0,1]`。像素 `(i, j)` 覆盖 `[i, i+1) × [j, j+1)`，中心在 `i+0.5`。采样整数角点会导致整图半个像素的偏移，表现为边缘发虚、对齐偏移。

**Q：Bresenham 为什么快？和 DDA 有什么区别？**
A：Bresenham 用整数误差累积判断下一个像素走水平还是对角，内层只有加法、比较和符号判断，没有浮点与除法；DDA 每步需要浮点加法并取整。Bresenham 的误差量可以看成“中点到直线的有符号距离”的 2 倍，乘以 2 消去了 0.5。

**Q：Edge Function 是什么？为什么适合 GPU？**
A：`E_AB(P) = (B-A) × (P-A)` 的二维形式，等于三角形 `ABP` 的两倍有向面积。对 AABB 内每个像素中心计算三个边的 `E`，同号即在内部，且 `w/D` 直接给出重心坐标。它只涉及乘加、像素间可并行、每个像素独立，还支持增量更新和 2×2/tile 批处理，比扫描线更适合 GPU。

**Q：Top-Left Rule 解决什么问题？共享边为什么会漏缝或重画？**
A：解决像素中心恰好落在共享边上时的归属问题。统一 `>= 0` 会把边判给两个三角形（半透明时变亮、双重混合）；统一 `> 0` 会两个都不判（漏出黑缝）。Top-Left 规定 `w = 0` 时只有顶边/左边归当前三角形；相邻三角形对共享边方向相反，因此恰好一个拥有它。屏幕 Y 方向变了，`dx/dy` 的符号判断也要跟着变。

**Q：1/z 透视矫正到底在矫正什么？为什么 UV 会折？**
A：屏幕重心坐标对 `1/w` 和 `attr/w` 是线性的，对 3D 属性 `attr` 不是。直接线性插值 UV，相当于假设屏幕等距对应三维等距；透视缩短使近端在屏幕上占更大跨度，屏幕中点对应更靠近近端的三维点。做法是预存 `inv_w` 和 `attr_over_w`，逐像素插值后先求 `w_corr = 1/interp(inv_w)`，再乘 `interp(attr_over_w)`。手算 `s=0.5` 时正确值是 `1/6`，仿射会给出 `0.5`。

**Q：深度缓冲里的深度需要 `1/z` 透视矫正吗？**
A：对平面三角形，屏幕空间深度 `z_ndc`（或 `0.5z_ndc+0.5`）是屏幕仿射的，可以按屏幕重心坐标线性插值；`1/w` 也线性。需要透视矫正的是 UV、世界位置、法线、顶点色等未除以 `w` 的三维属性。若要从深度还原视图空间距离，用 `d = 1/interp(1/d)`。不要把“屏幕深度线性”和“三维距离线性”混为一谈。

**Q：SSAA、MSAA、FXAA 怎么选？MSAA 为什么治不了 Alpha Test 锯齿？**
A：SSAA 对每个子样本完整着色，质量最好但成本高；MSAA 只对几何覆盖/深度多重采样，默认每像素着色一次，便宜且对几何边缘有效；FXAA 是后处理，最便宜但会模糊纹理和 UI，也不解决时间闪烁。MSAA 的子样本只影响覆盖，Alpha Test 的 `discard` 发生在片元着色阶段，覆盖率无法预先反映镂空，所以需要 Alpha-to-Coverage、SSAA 或 TAA。

**Q：MSAA 4× 为什么只有 5 级覆盖率？旋转网格有什么好处？**
A：`k/4` 中 `k = 0..4`，所以只有 0、0.25、0.5、0.75、1 五档。旋转网格把 4 个子样本在像素内错开，避免规则 2×2 网格在斜边上出现“整列同时命中/脱靶”的规律性跳变，让覆盖率过渡更平滑；它不增加采样数，只改变样本位置。

**Q：如果让你手写一个软件光栅化器，流程和坑是什么？**
A：流程：顶点变换 → 齐次裁剪（至少近平面）→ 透视除法 → 视口变换 → 三角形按绕序排序 → AABB + Edge Function 覆盖测试 → Top-Left 边界 → `1/w` 与 `attr/w` 插值 → 深度测试/写颜色 → 输出（注意 Y 翻转）。高频坑：先除后裁、像素中心、绕序/Top-Left 不一致、漏除 `1/w`、AABB 边界 off-by-one、Y 轴翻转、把 MSAA 当纹理抗锯齿。

**一句话记住：**

- 先裁剪、再除 `w`；`w ≤ 0` 的顶点不能进光栅化。
- 像素中心加 `0.5`；Y 轴方向只允许一套约定，输出时再翻转。
- 三角形覆盖看三条边函数；共享边靠 Top-Left：`w > 0` 通过，`w == 0` 看顶/左。
- 屏幕线性的是 `1/w` 与 `attr/w`；UV/颜色要“先除再乘回”，深度例外。
- MSAA 管几何边缘，Mipmap 管纹理缩小，FXAA/TAA 是后处理/时间域；别拿一把锤子敲所有钉子。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 相机贴近墙体时三角形炸满全屏或翻转 | 透视除法前未裁剪近平面，`w_c ≤ 0` 被直接除 | 在除法前至少做 `w_c >= eps` 或 `z_c >= -w_c` 的齐次裁剪；检查跨相机平面的边 |
| 两个拼接三角形的交界斜缝出现黑点或双倍发亮 | 边测试统一用 `>= 0`（重画）或 `> 0`（漏缝），或绕序不一致 | 严格按屏幕 Y 方向与绕序实现 Top-Left；两个相邻三角形必须同绕序、同规则；用共享边计数测试验证 |
| 倾斜地面/道路贴图在中间对角线处明显折断 | 用屏幕 2D 重心坐标直接线性插值 UV（仿射插值） | 预存 `1/w` 与 `attr/w`，屏幕插值后乘回 `w_corr = 1/interp(1/w)`；对照 `s=0.5` 数值验证 |
| 启用 MSAA 4× 后树叶栅栏、镂空贴图依然锯齿密布 | MSAA 只对几何覆盖/深度多采样，对 `discard`/Alpha Test 的边缘无效 | 使用 Alpha-to-Coverage、对镂空物体单独 SSAA，或配合 TAA/FXAA；不要指望 MSAA 解决 Shader 内部频率 |
| 渲染结果整体往左上/右下偏了半个像素 | 测试点取了整数角点 `(px, py)` 而非像素中心 `(px+0.5, py+0.5)`；或 NDC→屏幕映射写错 | 统一使用 `(px+0.5, py+0.5)`；检查 Y 方向；用对称图形或已知边界对拍 |
| 输出 PPM 图像上下颠倒 | PPM 第一行是图像顶部，而代码里屏幕 Y 向上 | 输出时从 `height-1` 倒序写行；或在视口变换统一用 `y_down=True`，全链路保持一致 |
| 三角形边缘少一圈像素或覆盖到屏幕外 | AABB 的 `floor/ceil` 取整、max 端漏掉一列、未 clamp 到屏幕；或绕序反了导致边界判定整体反向 | 用 `min = floor(min)`、`max = floor(max)` 并 clamp；边界用像素中心测试；打印 AABB 与第一个/最后一个覆盖像素 |
| 近处闪烁、远处纹理变成摩尔纹，开 MSAA 也没用 | 纹理缩小产生欠采样，属于纹理采样频率问题，不是几何边缘问题 | 生成 Mipmap 并用三线性/各向异性过滤（第 4 章）；MSAA 只解决几何边缘 |
| 同一网格在某些三角形上出现“内侧被挖空”或整面消失 | 部分面绕序与其他面不一致，或 `area2 <= 0` 直接丢弃 | 检查所有三角形的有向面积符号；模型导入时统一绕序；不要对 CW 面用 CCW 的测试条件 |

### 排错命令与定位步骤

**第 1 步：跑基线，确认“几何形状”先对了。** 先运行光栅化器，对照 `Covered pixels`、平均颜色和 ASCII 图；如果形状不对，先不要怀疑插值：

```bash
python rasterizer.py
# 期望：Covered pixels: 42；Average RGB: (0.6020, 0.4052, 0.4747)
# 若数量不对，检查绕序、AABB、像素中心与 clamp
```

接着明确当前屏幕坐标约定：`Y` 向上还是向下、`PPM` 是否翻转。把测试三角形换成覆盖全屏的简单三角形，最容易暴露半像素偏移和 Y 翻转。

**第 2 步：把某个像素的中间量打印出来。** 在 `inside` 为真时，挑一个小区域打印边函数、重心坐标与插值输入；许多“颜色错位”其实是 `w0/w1/w2` 与顶点顺序不匹配：

```python
# 临时加在 rasterize_triangle_ppm 的 if inside: 内，只打印前几个像素
if 2 <= px <= 4 and 2 <= py <= 4:
    print(f"pixel=({px},{py}) w=({w0:.3f},{w1:.3f},{w2:.3f}) "
          f"bary=({a:.3f},{b:.3f},{g:.3f}) area2={area2:.1f}")
# 检查：w0+w1+w2 应等于 area2；a+b+g 应为 1；像素中心是否用 px+0.5/py+0.5
```

**第 3 步：用数值对照验证透视矫正。** 在不看图的情况下，先在 Python 里算 `s=0.25/0.5/0.75` 的仿射值与正确值（`rasterizer.py` 的 `__main__` 也会打印）：

```python
for s in (0.25, 0.50, 0.75):
    z = 1.0 / ((1 - s) / 2.0 + s / 10.0)   # A: Z=2, B: Z=10
    u = z * (s * 1.0 / 10.0)               # 正确：s=0.5 -> 0.1667
    print(f"s={s}: affine_u={s:.4f}, Z={z:.4f}, persp_u={u:.4f}")
# s=0.50: affine_u=0.5000, Z=3.3333, persp_u=0.1667
```

如果你的贴图/颜色在屏幕中点给出的是 `0.5` 而不是 `0.1667`，就不要继续调纹理坐标，直接查插值公式与 `inv_z` 是否参与。

**第 4 步：专门测共享边，而不是靠肉眼。** 运行本章“实战小任务”的共享边测试：Top-Left 正确时 `covered=64, multi=0, diag_owners={('T1',)}`；改用朴素 `>= 0` 时 `multi=8`。若你的实际渲染器在半透明对角线上出现亮线，先在相同几何上跑这个计数，确认是覆盖规则问题还是排序/混合问题。

**第 5 步：用 GPU 调试器确认 MSAA 与状态。** 在 RenderDoc/NSight/WebGL Inspector 里抓一帧，检查该 pass 的 sample count、resolve 目标、深度/颜色格式和混合状态；浏览器里检查 `canvas.getContext("webgl2", {antialias: true})` 是否真的得到多重采样上下文（不同平台可能不同）。如果 MSAA 开了但边缘没有改善，先确认采样数、resolve 和材质是否真的走了该目标，而不是继续加后处理。

### 工程实践建议

- **先裁剪再除法，至少处理近平面**：`w ≤ 0` 的顶点绝不能进入透视除法；跨相机平面的三角形必须裁剪或整块丢弃。保护带只用于屏幕四边，不替代近平面。
- **像素约定写成规范**：像素中心 `(i+0.5, j+0.5)`、Y 轴方向、原点位置、绕序和正面定义集中写在一处，并用单元测试覆盖；不要在多个函数里各自翻转 Y。
- **Top-Left 与绕序一起设计**：正面定义（CCW/CW）、剔除模式（`frontFace`/`cullFace`）、Top-Left 判断是联动的。换 API 或改屏幕 Y 方向时，三处一起检查。
- **透视属性统一走“预除 + 插值 + 乘回”**：把 `inv_w` 和 `attr_over_w` 的预计算封装成三角形设置函数，避免每个属性各写一套；注意 `w > 0` 和退化为零的三角形。
- **抗锯齿分层治理**：几何边缘用 MSAA/TAA，纹理缩小用 Mipmap，材质镂空用 Alpha-to-Coverage 或 SSAA，后处理兜底用 FXAA；按目标设备实测，而不是把所有开关都打开。
- **性能看填充率而不是只看三角形数**：AABB 裁剪、背面剔除、从前到后排序、Early-Z 都能降低 overdraw；CPU 光栅化器要避免逐像素除法，尽量增量更新与提前拒绝。
- **小型黄金测试**：保留几个小尺寸输入（全屏三角形、共享对角线、跨近平面、亚像素三角形、退化三角形），用像素计数和少量采样点断言。它们比大截图更容易发现符号和边界错误。

---

## 实战小任务

**任务：验证 Top-Left Rule 的共享边归属（约 20 分钟）**

**目标**：构造两个共享对角线的三角形，用本章的 `edge` 与 `is_top_left` 扫描 `8×8` 像素中心，证明 Top-Left 规则下每个像素恰好被覆盖一次；再对比朴素 `>= 0`，观察 8 个共享边像素被重复覆盖。

**步骤**：

1. 把本章“完整可运行代码”保存为 `rasterizer.py`。它的 `edge`、`is_top_left` 可以在导入时复用，`__main__` 不会执行。
2. 新建 `shared_edge_check.py`，写入以下代码并运行：

```python
from rasterizer import edge, is_top_left

# 两个三角形共享对角线 (0,0)-(8,8)，在 y-up 下都是 CCW
T1 = [(0, 0), (8, 0), (8, 8)]   # 右下区域（含对角线）
T2 = [(0, 0), (8, 8), (0, 8)]   # 左上区域

def inside(tri, px, py, use_top_left=True):
    a, b, c = tri
    ws = [edge(*a, *b, px, py), edge(*b, *c, px, py), edge(*c, *a, px, py)]
    tl = [is_top_left(*a, *b), is_top_left(*b, *c), is_top_left(*c, *a)]
    if use_top_left:
        return all(w > 0 or (w == 0 and t) for w, t in zip(ws, tl))
    return all(w >= 0 for w in ws)

def coverage(use_top_left):
    cover = {}
    for name, tri in (("T1", T1), ("T2", T2)):
        for py in range(8):
            for px in range(8):
                if inside(tri, px + 0.5, py + 0.5, use_top_left):
                    cover.setdefault((px, py), []).append(name)
    return cover

cover = coverage(True)
multi = {p: v for p, v in cover.items() if len(v) > 1}
diag_owners = {tuple(cover.get((k, k), [])) for k in range(8)}
print("top-left:", f"covered={len(cover)}", f"multi={len(multi)}", f"diag_owners={diag_owners}")

naive = coverage(False)
print("naive>=0:", f"covered={len(naive)}",
      f"multi={sum(1 for v in naive.values() if len(v) > 1)}")

assert len(cover) == 64 and not multi and diag_owners == {("T1",)}
print("SHARED EDGE CHECK: PASS")
```

3. 运行：

```bash
python shared_edge_check.py
```

**预期输出**：

```text
top-left: covered=64 multi=0 diag_owners={('T1',)}
naive>=0: covered=64 multi=8
SHARED EDGE CHECK: PASS
```

**验收标准**：

- Top-Left 模式下 64 个像素全部被覆盖、`multi=0`，且 8 个对角像素全部只归属于 `T1`。
- 朴素 `>= 0` 模式下 `multi=8`，正好对应 8 个落在对角线上的像素中心；这解释了半透明斜缝“变亮”的来源。
- 把 `T1` 的顶点顺序改成 CW（如 `[(0,0),(8,8),(8,0)]`）后，断言应失败，且能观察到覆盖归属/面积符号发生变化；这帮助你理解“绕序、正面、Top-Left 必须一致”。
- 脚本以退出码 0 结束。

**可选扩展**：

- 把 `use_top_left=False` 改成“统一 `w > 0`”，统计 `covered` 会掉到多少（对角像素既不属于 T1 也不属于 T2），验证“漏缝”现象。
- 把屏幕改为左上原点、`Y` 向下，同时保持视觉 CW 为正面，推导并验证新的 `is_top_left` 条件（见练习 2）。
- 将两个三角形改为共享一条水平边，验证 Top Edge 的归属；再把一个三角形绕序弄反，观察结果如何破坏唯一覆盖。

---

## 本章小结

- **裁剪与视口**：先齐次裁剪再除 `w`；至少处理近平面，`w ≤ 0` 不能进除法。视口把 NDC 映到像素，采样必须用像素中心 `(i+0.5, j+0.5)`；Y 轴方向全链路统一。
- **Bresenham**：用中点误差的整数累积决定每一步走水平还是对角；乘以 2 消去浮点，内层只有加法与比较；全八分象限靠交换轴/方向预处理或统一误差写法。
- **覆盖测试**：AABB 粗筛 + 三条边函数同号判内；`w/D` 直接给出重心坐标，且边函数可增量更新、适合 GPU 并行。共享边归属靠 Top-Left，必须与绕序、Y 轴一致。
- **透视矫正**：屏幕线性的是 `1/w` 与 `attr/w`；UV/颜色/世界位置要“预除、插值、乘回”。`s=0.5` 时 `u=1/6` 而不是 `0.5`，是最快的数值验算。屏幕深度是仿射的，视图距离不是。
- **抗锯齿**：SSAA 全样本着色、MSAA 只多采样覆盖/深度、FXAA 后处理；MSAA 对 Alpha Test 与 Shader 内部频率无效，纹理缩小靠 Mipmap。
- **遇到问题查哪里**：形状错 → 裁剪/绕序/AABB/像素中心；边缘缝 → Top-Left 与绕序；贴图折 → 插值；闪烁 → Mipmap/MSAA/TAA；图像颠倒 → Y 轴/输出行序；性能 → overdraw、填充率、tile。

下一章，光栅化器要面对真实场景：成百上千个三角形互相遮挡、表面贴着高分辨率纹理。我们会深入 **Z-Buffer、Early-Z/Hi-Z、双线性过滤、Mipmap、三线性、各向异性过滤与 Cubemap**。

---

## 动手练习与思考题

**练习 1（齐次裁剪交点手算）**：三角形一条边在齐次裁剪空间连接 `A = (1, 0, -2, 1)` 与 `B = (1, 0, 2, 5)`（OpenGL 近平面约定 `z_c ≥ -w_c`）。判断 `A`、`B` 谁在视锥外，并求该边与近平面的精确交点 `I`。

<details>
<summary>参考答案与解题思路</summary>

定义近平面边界函数 `f(P) = w_c + z_c`，内侧满足 `f ≥ 0`：

- `f(A) = 1 + (-2) = -1 < 0`，所以 `A` 在近平面外侧；
- `f(B) = 5 + 2 = +7 > 0`，所以 `B` 在内侧。

线段参数：

$$
t=\frac{f(A)}{f(A)-f(B)}=\frac{-1}{-1-7}=\frac18=0.125
$$

线性插值齐次坐标：

$$
I=A+0.125(B-A)=(1,0,-2,1)+0.125(0,0,4,4)=(1,0,-1.5,1.5)
$$

自检：`z_c = -1.5 = -w_c`，恰好落在近平面上；透视除法后 `z_ndc = -1.0`。这也验证了“先裁剪、后除以 `w`”得到的交点在 NDC 边界上。

</details>

**练习 2（Top-Left Rule 与屏幕 Y 轴翻转）**：把输出改为左上角原点、`+Y` 向下（DirectX 风格）。若仍规定屏幕视觉上顺时针（CW）为正面（此时代数叉积 `(B-A)×(C-A)` 为正），`is_top_left` 中的 `dx`、`dy` 条件应如何调整？若坚持视觉逆时针（CCW）为正面，又该如何改？

<details>
<summary>参考答案与解题思路</summary>

在左上原点、`+Y` 向下的坐标系中，若正面三角形沿**屏幕视觉顺时针（CW）**绕行（代数叉积为正）：

- 顶边：位于上方，水平向右走，所以 `dy == 0 && dx > 0`。
- 左边：位于左侧，自下向上走；因为上方 `Y` 更小，所以 `dy < 0`。

若保持屏幕视觉**逆时针（CCW）**绕行，则边测试要改为 `w <= 0`，Top-Left 条件变成：

- 顶边：向左走，`dy == 0 && dx < 0`；
- 左边：向下走，`dy > 0`。

核心原则不是背符号，而是**画出三角形、顺着正面绕序走一圈**：哪条边在顶部或左侧，它就应该在 `w == 0` 时归属当前三角形。改完坐标系后，用共享边计数测试验证 `multi=0` 且不漏像素。

</details>

**练习 3（用透视矫正公式反推三维坐标）**：正文算例端点 `A(-2, Z=2, u=0)` 与 `B(2, Z=10, u=1)`，求屏幕参数 `s = 0.75` 处的 `Z_t`、`u_persp` 与三维坐标 `(x_t, Z_t)`，并验证 `x_t / Z_t` 等于屏幕线性插值出的 `x_s`。

<details>
<summary>参考答案与解题思路</summary>

1. 屏幕两端点 `x_s = x/Z` 分别为 `-1.0` 与 `+0.2`，所以 `s=0.75` 处：

$$
x_s=0.25(-1.0)+0.75(0.2)=-0.10
$$

2. 透视矫正的深度倒数：

$$
\frac{1}{Z_t}=\frac{0.25}{2}+\frac{0.75}{10}=0.125+0.075=0.20
\implies Z_t=5.0
$$

3. 属性：

$$
u_{\text{persp}}=5.0\left(0.25\cdot\frac{0}{2}+0.75\cdot\frac{1}{10}\right)=0.375
$$

4. 还原三维坐标：

$$
x_t=-2+4(0.375)=-0.5,\qquad Z_t=2+8(0.375)=5.0
$$

5. 验证投影：

$$
\frac{x_t}{Z_t}=\frac{-0.5}{5.0}=-0.10=x_s
$$

完全吻合。注意仿射插值会给出 `0.75`，与正确值 `0.375` 相差一倍，说明透视扭曲随 `s` 增大而明显。

</details>

**练习 4（编程拓展：为光栅化器增加 2×2 MSAA）**：修改 `rasterize_triangle_ppm`，对每个像素使用 Rotated Grid 的 4 个子样本（例如 `(0.375, 0.125)`、`(0.875, 0.375)`、`(0.125, 0.625)`、`(0.625, 0.875)`）做覆盖测试；只在像素中心 `(px+0.5, py+0.5)` 计算一次颜色（若中心落在三角形外，将重心坐标 clamp 到有效范围），最后按命中比例 `count/4` 与背景色混合，并统计半透明边缘像素数。

<details>
<summary>参考答案与解题思路</summary>

保留原 `edge` 和 `is_top_left`，在每个 `(px, py)` 的循环里先统计覆盖：

```python
SAMPLES = [(0.375, 0.125), (0.875, 0.375), (0.125, 0.625), (0.625, 0.875)]

# 在每个 (px, py) 循环内部：
hits = 0
for ox, oy in SAMPLES:
    sx, sy = px + ox, py + oy
    if (edge(v1["x"], v1["y"], v2["x"], v2["y"], sx, sy) >= 0 and
        edge(v2["x"], v2["y"], v0["x"], v0["y"], sx, sy) >= 0 and
        edge(v0["x"], v0["y"], v1["x"], v1["y"], sx, sy) >= 0):
        hits += 1
if hits > 0:
    coverage = hits / 4.0
    # 仅在像素中心计算 1 次着色（实操需对质心外推 clamp 到三角形内防止属性越界）
    w0 = max(0.0, edge(v1["x"], v1["y"], v2["x"], v2["y"], px + 0.5, py + 0.5))
    w1 = max(0.0, edge(v2["x"], v2["y"], v0["x"], v0["y"], px + 0.5, py + 0.5))
    w2 = max(0.0, edge(v0["x"], v0["y"], v1["x"], v1["y"], px + 0.5, py + 0.5))
    s = w0 + w1 + w2
    a, b, g = w0 / s, w1 / s, w2 / s
    # ... 执行 1/z 插值得到 rgb，然后与背景色按 coverage 混合 ...
```

这段代码同时解释了 GLSL 的 `centroid` 修饰符：当边缘像素只有部分子样本命中、而像素中心落在三角形外时，直接按中心插值可能让 UV 越界（出现黑点或亮边）；GPU 会把着色插值点推到命中子样本的质心（centroid）上。工程量大的话，也可以在片元着色器里用 `centroid` 或 `sample` 插值修饰符，或对重心坐标做 clamp。

</details>

