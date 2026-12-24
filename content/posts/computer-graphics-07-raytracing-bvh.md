---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 7
series_title: 计算机图形学
tags: [计算机图形学, 光线追踪, PBR, 渲染]
title: 计算机图形学 07 · 光线追踪、BVH 加速与蒙特卡洛路径追踪
summary: 从像素反向发射射线：求交、AABB/BVH、蒙特卡洛与轮盘赌，落到可运行的球体路径追踪器。附 BVH 实战、排错命令与面试题；学完能自己写并调通小型路径追踪器。
---

## 本章目标与前置知识

前六章从光栅化管线一路走到辐射度量学与渲染方程：前者把三角形变成像素，后者告诉我们出射光是一个递归积分。但直到现在，我们还没有真正求解过这个积分——局部光照只算直接光，阴影贴图只回答可见性。本章从相机向每个像素反向发射射线，用蒙特卡洛积分把渲染方程真正解出来：**不再把几何体往屏幕投影，而是从像素出发，追踪光在场景中来回弹射的路径**。这就是光线追踪与路径追踪的出发点。

这一章是整门课“从公式到程序”的转折点：你会亲手写一个 96×72 的路径追踪器，看到 `*` 和 `@` 组成的 ASCII 画面从终端里长出来。主流程会给足可运行代码、求交的工程细节和调参方法；Cramer 法则、方差推导、RR 二阶矩这些“为什么”放在折叠块里，第一遍可以先跑起来再回头补。面试和工作中最常被问的，是“求交怎么写稳”“BVH 怎么剪枝”“为什么噪声降得慢”“NEE 和 RR 分别解决什么”，这些都会在下面按代码对应展开。

学完本章后，你应当能够：

1. 从相机参数生成主射线，说清 Whitted 光线追踪与路径追踪的区别与适用场景。
2. 独立实现 Möller–Trumbore 求交，处理退化、自交、共享边，并用手算或单测验证。
3. 实现 AABB Slab 求交与 BVH 的构建/遍历，用 SAH 或中位数切分、`t_best` 剪枝，并能与暴力遍历对拍。
4. 把渲染方程写成蒙特卡洛估计，解释无偏性、1/√N 与余弦重要性采样为何让 Lambert 权重变成反照率。
5. 写出俄罗斯轮盘赌与 NEE 的代码，解释它们各自降低哪类噪声、代价是什么。
6. 运行并调通球体路径追踪器，用白炉测试、暴力对拍、SPP 对比与均值检查定位渲染 bug。

前置知识：第 1 章的点积、叉积与重心坐标，第 2 章的针孔相机与投影，第 3 章的 1/z 透视矫正，第 4 章的 Z-Buffer；概率论只需期望、方差与均匀随机数。

---

## 程序员视角：这章用在哪

**这是“渲染器工程师”的入门项目，也是理解现代 GPU 光追的钥匙。** 离线渲染器（Cycles、Arnold、RenderMan、PBRT）、建筑/产品可视化、影视特效、以及 NVIDIA RTX / Vulkan / Metal / DXR 的硬件光追管线，核心都是“发射线 → 求交 → 着色 → 反弹”。工业界不会让你手写整个渲染器，但会要求你读得懂 `trace()` 的递归、能改采样策略、能判断噪点来自哪里。数字孪生与自动驾驶仿真里，激光雷达/相机传感器模拟也会用射线求交与 BVH，原理相同。哪怕只是做个小工具，能写一个路径追踪器也足以让你对“光照、噪声、性能”建立肌肉记忆。

**相邻方向：加速结构与采样是通用技能。** AABB/BVH 不只服务图形：碰撞检测、射线拾取、空间查询、物理引擎、点云邻域搜索都会用层次包围盒或 KD-tree；蒙特卡洛估计、重要性采样、方差缩减在金融定价、贝叶斯推断、强化学习里同样是核心；俄罗斯轮盘赌的思想（用概率终止换无偏估计）在随机模拟里随处可见。非图形岗的面试也常考“为什么蒙特卡洛是 1/√N”“怎么降低方差”“BVH 怎么剪枝”。

**面试怎么考、哪些可以跳过。** 高频题：光栅化与光线追踪的取舍、Möller–Trumbore 的 u/v/t 与 det 含义、自交与共享边裂缝、Slab 求交对 D=0 的处理、BVH 中位数 vs SAH、遍历为何“近者先测”、蒙特卡洛无偏性与方差、余弦采样为什么让权重变成 ρ、RR 为什么乘 1/q、NEE 与 MIS 解决什么、如何验证渲染器正确。Cramer 法则的完整展开、方差公式的积分细节、SAH 的推导可以跳过；但**代码、失效场景、以及“怎么对拍”**必须能讲清。没有 NEE、没有 BVH 的教学版能跑，但生产渲染器必然有它们——知道差距在哪，比背下公式更重要。

- **离线渲染 / 影视 / 动画**：路径追踪、双向路径追踪、光子映射；BVH/Embree 与采样策略决定渲染时间。
- **实时渲染 / 游戏引擎**：硬件光追、混合渲染、反射/阴影/全局光；BLAS/TLAS、去噪与采样复用。
- **数字孪生 / 自动驾驶 / 机器人**：射线求交、传感器仿真、碰撞检测、空间加速结构。
- **数据 / 金融 / 科学计算**：蒙特卡洛积分、方差缩减、重要性采样，与本章同源。
- **学习策略**：先跑通完整路径追踪器，再做 BVH 小任务；面试前把“求交—加速—采样—终止”四条链路各准备一个能讲透的坑。

---

## 从光栅化到光线追踪：主射线与 Whitted 框架

光栅化是**正向（Forward）**的：把物体空间顶点投影到屏幕，再问“覆盖了哪些像素”。光线追踪则是**逆向（Backward）**的：从每个像素出发，追问“沿着这条视线，最先撞到什么，撞到之后光又去了哪里”。这种逆向思维带来三个好处：可见性由最近交点直接给出，不需要全局排序或深度缓冲；阴影、镜面反射、折射和间接光统一写成递归求交，不必为每种效果单独设计光栅化技巧；代价则由“像素数 × 每条路径的求交次数”决定，加速结构足够好时复杂场景也能高效渲染。

代价也很直接：每条射线都要与场景求交。场景只有几个球时线性遍历足够；几十万三角形时，**BVH 是光线追踪能落地的生命线**。主射线的生成只需要相机位置、朝向、视场角和宽高比：把像素中心映射到归一化坐标，在相机右/上方向上按视场角张开，再加到 forward 上归一化。代码比公式直观：

```python
import math


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def mul(a, s):
    return tuple(x * s for x in a)


def normalize(v):
    inv = 1.0 / math.sqrt(sum(x * x for x in v))
    return tuple(x * inv for x in v)


def primary_ray(i, j, W, H, fov_y_deg, eye, forward, right, up):
    """像素 (i,j) 中心的主射线；i 向右，j 向下，fov 为垂直视场角。"""
    aspect = W / H
    t = math.tan(math.radians(fov_y_deg) * 0.5)
    x_ndc = 2.0 * (i + 0.5) / W - 1.0
    y_ndc = 1.0 - 2.0 * (j + 0.5) / H
    d = add(add(forward, mul(right, x_ndc * aspect * t)), mul(up, y_ndc * t))
    return eye, normalize(d)


o, d = primary_ray(0, 0, 96, 72, 45.0, (0, 0, 0), (0, 0, -1), (1, 0, 0), (0, 1, 0))
print("origin =", o)
print("dir    =", tuple(round(x, 4) for x in d))
```

输出 `dir = (-0.4515, 0.3374, -0.826)`：左上角像素的射线指向左上方；宽高比只乘在水平方向，所以 4:3 画布的水平视场角大于垂直视场角。若你的画面上下颠倒，先查 `y_ndc` 的符号；若左右颠倒，查 `right` 的方向与 `x_ndc`。

1980 年 Whitted 的经典模型把光线追踪写成递归树：主射线命中表面后算局部光照，再向光源发**阴影射线**判断可见性，并沿镜面反射与折射方向各发一条二次射线。它的局限在于：直接光和单次镜面反射分开处理，忽略了漫反射面之间的无数次弹射，也没有能量守恒的 BRDF。路径追踪把渲染方程展开成所有光路，用蒙特卡洛同时估计直接光与间接光，是 Whitted 的物理升级版；理解“递归树 → 路径积分”的差别，是读后续代码的关键。

```svg
<!-- caption: 图 7-1：左：每个像素生成一条主射线，命中球面后向光源发出阴影射线，未命中则返回天空；右：Möller–Trumbore 求交的二维算例，射线沿 −z 方向在 t=1 处命中三角形内部的重心点 (u,v)=(0.2,0.3) -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a71" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="a71y" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>

  <!-- 左面板：主射线与阴影射线 -->
  <rect x="20" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">① 从像素反向发射主射线</text>
  <text x="205" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">像素中心 → 世界空间；命中后向光源发阴影射线</text>

  <!-- 眼睛与图像平面 -->
  <circle cx="50" cy="190" r="5" fill="var(--svg-accent)"/>
  <text x="50" y="210" font-size="10" fill="var(--svg-ink)" text-anchor="middle">眼睛 O</text>
  <rect x="146" y="85" width="8" height="220" rx="2" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="150" y="78" font-size="10" fill="var(--svg-muted)" text-anchor="middle">图像平面</text>
  <circle cx="150" cy="145" r="4" fill="var(--svg-amber)"/>
  <circle cx="150" cy="185" r="4" fill="var(--svg-rose)"/>
  <circle cx="150" cy="238" r="4" fill="var(--svg-teal)"/>

  <!-- 三条主射线 -->
  <line x1="55" y1="187" x2="310" y2="73" stroke="var(--svg-amber)" stroke-width="1.5"/>
  <line x1="55" y1="188" x2="265" y2="185" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#a71)"/>
  <line x1="55" y1="192" x2="279" y2="300" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="318" y="86" font-size="10" fill="var(--svg-amber)" text-anchor="start">未命中 → 天空</text>
  <text x="170" y="170" font-size="10" fill="var(--svg-accent)" text-anchor="start">主射线</text>

  <!-- 球与阴影射线 -->
  <circle cx="305" cy="185" r="40" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <text x="305" y="189" font-size="11" fill="var(--svg-accent)" text-anchor="middle">球面</text>
  <circle cx="265" cy="185" r="4.5" fill="var(--svg-rose)"/>
  <text x="242" y="172" font-size="10" fill="var(--svg-rose)" text-anchor="end">命中点 t</text>
  <line x1="267" y1="180" x2="338" y2="99" stroke="var(--svg-rose)" stroke-width="1.5" stroke-dasharray="5 3" marker-end="url(#a71)"/>
  <text x="292" y="124" font-size="10" fill="var(--svg-rose)" text-anchor="start">阴影射线</text>
  <circle cx="345" cy="92" r="8" fill="var(--svg-amber)"/>
  <text x="345" y="76" font-size="10" fill="var(--svg-amber)" text-anchor="middle">光源</text>

  <!-- 地面 -->
  <line x1="168" y1="300" x2="372" y2="300" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <rect x="168" y="300" width="204" height="7" fill="var(--svg-surface-alt)"/>
  <text x="365" y="323" font-size="10" fill="var(--svg-muted)" text-anchor="end">地面</text>
  <text x="205" y="334" font-size="10" fill="var(--svg-muted)" text-anchor="middle">射线方程 P(t) = O + tD，取最小正根 t</text>

  <!-- 右面板：Möller–Trumbore 算例 -->
  <rect x="410" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="595" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">② Möller–Trumbore：u=0.2、v=0.3、t=1 的算例</text>
  <text x="595" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">V0=(0,0,0)，V1=(1,0,0)，V2=(0,1,0)</text>
  <text x="595" y="77" font-size="10" fill="var(--svg-muted)" text-anchor="middle">O=(0.2,0.3,1)，D=(0,0,−1)</text>
  <text x="595" y="92" font-size="10" fill="var(--svg-accent)" text-anchor="middle">det = E1·(D×E2) = 1，t = 1</text>

  <!-- 三角形与坐标轴 -->
  <line x1="465" y1="300" x2="745" y2="300" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="465" y1="300" x2="465" y2="108" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <text x="748" y="306" font-size="10" fill="var(--svg-muted)">x</text>
  <text x="462" y="104" font-size="10" fill="var(--svg-muted)" text-anchor="end">y</text>
  <polygon points="470,300 720,300 470,120" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="2"/>
  <circle cx="470" cy="300" r="4" fill="var(--svg-accent)"/>
  <circle cx="720" cy="300" r="4" fill="var(--svg-accent)"/>
  <circle cx="470" cy="120" r="4" fill="var(--svg-accent)"/>
  <text x="462" y="318" font-size="11" fill="var(--svg-ink)" text-anchor="end">V0</text>
  <text x="730" y="318" font-size="11" fill="var(--svg-ink)" text-anchor="start">V1</text>
  <text x="462" y="122" font-size="11" fill="var(--svg-ink)" text-anchor="end">V2</text>

  <!-- 重心点 P 与投影虚线 -->
  <line x1="520" y1="246" x2="520" y2="300" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <line x1="520" y1="246" x2="470" y2="246" stroke="var(--svg-rose)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <circle cx="520" cy="246" r="5" fill="var(--svg-rose)"/>
  <text x="530" y="238" font-size="10" fill="var(--svg-rose)" text-anchor="start">P=(0.2, 0.3, 0)</text>
  <text x="520" y="318" font-size="10" fill="var(--svg-rose)" text-anchor="middle">u=0.2</text>
  <text x="458" y="250" font-size="10" fill="var(--svg-rose)" text-anchor="end">v=0.3</text>

  <!-- 入射射线示意 -->
  <line x1="628" y1="204" x2="532" y2="241" stroke="var(--svg-ink)" stroke-width="1.5" stroke-dasharray="5 3" marker-end="url(#a71)"/>
  <text x="632" y="200" font-size="10" fill="var(--svg-ink)" text-anchor="start">D=(0,0,−1)</text>
  <text x="592" y="226" font-size="10" fill="var(--svg-ink)" text-anchor="start">t=1</text>
  <text x="595" y="336" font-size="10" fill="var(--svg-muted)" text-anchor="middle">P = 0.5V0 + 0.2V1 + 0.3V2 = (0.2, 0.3, 0)</text>
</svg>
```

<details>
<summary>数学推导（可选看）：两种成像方向、针孔相机主射线公式、Whitted 递归框架与局限</summary>

#### 两种相反的成像方向

光栅化是**正向（Forward）**的：把物体空间顶点投影到屏幕，再问“覆盖了哪些像素”。光线追踪则是**逆向（Backward）**的：从每个像素出发，追问“沿着这条视线，最先撞到什么，撞到之后光又去了哪里”。这种逆向思维带来三个好处：

- 可见性由**最近交点**直接给出，不需要全局排序或深度缓冲。
- 阴影、镜面反射、折射和间接光统一写成**递归求交**，不必为每种效果单独设计光栅化技巧。
- 代价由“像素数 × 每条路径的求交次数”决定，加速结构足够好时，复杂场景也能高效渲染。

代价是每条射线都要与场景求交：暴力测试为 $O(N)$，因此 **BVH** 是光线追踪能落地的生命线，第 3 节会专门处理它。

#### 针孔相机与主射线生成

设相机位于 $\mathbf{O}$，朝向（forward，指向场景）为 $\mathbf{f}$，向右为 $\mathbf{u}$，向上为 $\mathbf{v}$，垂直视场角为 $\phi$，图像宽高为 $W\times H$。对第 $j$ 行、第 $i$ 列的像素，其像素中心对应的规范化坐标为：

$$
x_{\text{ndc}} = \frac{2(i + 0.5)}{W} - 1,\qquad y_{\text{ndc}} = 1 - \frac{2(j + 0.5)}{H}
$$

从相机出发、穿过该像素中心的射线方向为：

$$
\mathbf{d}(i,j) = \operatorname{normalize}\!\left(\mathbf{f} + x_{\text{ndc}}\,\frac{W}{H}\tan\frac{\phi}{2}\,\mathbf{u} + y_{\text{ndc}}\tan\frac{\phi}{2}\,\mathbf{v}\right)
$$

宽高比只乘在水平方向：例如垂直视场 $45^\circ$、宽高比 $4:3$ 时，$\tan(\phi_h/2)=\frac{4}{3}\tan 22.5^\circ\approx 0.5523$，水平视场约 $57.8^\circ$。射线统一写成参数形式：

$$
\mathbf{P}(t) = \mathbf{O} + t\mathbf{d},\qquad t > 0
$$

求交问题于是变成：在所有满足 $t>0$ 的交点中找最小的 $t$。

#### Whitted 光线追踪的递归框架

1980 年 Whitted 的经典模型把光线追踪写成递归树：主射线命中表面后，计算局部光照（Lambert + Blinn-Phong），再向光源发**阴影射线**判断可见性，并沿镜面反射与折射方向各发一条**二次射线**：

$$
L(\mathbf{x},\omega_o) = L_{\text{local}}(\mathbf{x},\omega_o) + k_r L(\mathbf{x}_r,\omega_r) + k_t L(\mathbf{x}_t,\omega_t)
$$

其中 $k_r, k_t$ 为经验反射率与折射率，深度超限即终止。Whitted 模型能画出镜面球、玻璃与硬阴影，但**它把直接光和单次镜面反射分开处理，忽略了漫反射面之间的无数次弹射**，也没有能量守恒的 BRDF。路径追踪把渲染方程展开成所有光路，用蒙特卡洛同时估计直接光与间接光，是它的物理版升级。

</details>

---

## Möller–Trumbore 射线-三角形求交

求交问题写成方程是：射线 `O + tD` 与三角形 `V0 + u·E1 + v·E2` 相等，未知数是 `u`、`v`、`t`。Cramer 法则把它解成三个点积之比；实现时只需要算一次 `det`、一次倒数，然后全是叉积与点积。下面这个函数就是生产代码的骨架，`t_min` 用来排除射线起点附近的自交，`eps` 拦掉平行/退化情况，`u + v > 1` 把斜边外的交点判掉：

```python
def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def intersect_triangle(o, d, v0, v1, v2, t_min=1e-5, eps=1e-9):
    e1 = sub(v1, v0)
    e2 = sub(v2, v0)
    p = cross(d, e2)
    det = dot(e1, p)
    if abs(det) < eps:              # 射线与三角形平面平行，或三角形退化
        return None
    inv = 1.0 / det
    tv = sub(o, v0)
    u = dot(tv, p) * inv
    if u < 0.0 or u > 1.0:
        return None
    q = cross(tv, e1)
    v = dot(d, q) * inv
    if v < 0.0 or u + v > 1.0:       # 斜边外
        return None
    t = dot(e2, q) * inv
    if t < t_min:                    # 交点在射线背后或紧贴起点
        return None
    return t, u, v


tri = ((0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0))
for name, origin in (("A", (0.2, 0.3, 1.0)), ("B", (0.6, 0.6, 1.0))):
    hit = intersect_triangle(origin, (0.0, 0.0, -1.0), *tri)
    print(name, tuple(round(x, 4) for x in hit) if hit else "miss")
```

输出 `A (1.0, 0.2, 0.3)` 与 `B miss`：射线 A 命中内部点，`t=1`、重心坐标 `u=0.2, v=0.3`；射线 B 虽然穿过三角形所在平面，但 `u+v=1.2>1`，落在斜边外。三个必须防住的坑都在这段代码里：**平行/退化**（`det` 阈值）、**自交**（`t_min` 加射线起点沿法线偏移）、**共享边裂缝**（两三角形在公共边上都算出略微为负的 `u` 或 `v`）。开启背面剔除时，把 `abs(det)` 改成 `det` 符号判断，让朝向射线来向的三角形直接剔除；纸张、玻璃、植被卡片等双面材质则保留 `abs` 并在着色时翻转法线。

<details>
<summary>数学推导（可选看）：射线方程到重心坐标、Cramer 法则展开、手算算例与三个数值稳定性坑</summary>

#### 从射线方程到重心坐标

给定三角形 $V_0, V_1, V_2$ 与射线 $\mathbf{P}(t)=\mathbf{O}+t\mathbf{D}$。三角形内任一点可写成重心组合：

$$
\mathbf{P} = V_0 + u(V_1 - V_0) + v(V_2 - V_0) = V_0 + uE_1 + vE_2
$$

其中 $E_1=V_1-V_0$，$E_2=V_2-V_0$，$(u,v)$ 是相对 $V_1,V_2$ 的重心坐标，$w=1-u-v$ 对应 $V_0$。三角形内部的充要条件为：

$$
u \ge 0,\qquad v \ge 0,\qquad u + v \le 1
$$

令 $T=O-V_0$，把射线方程与三角形方程联立：

$$
O + tD = V_0 + uE_1 + vE_2 \quad\Longrightarrow\quad T = uE_1 + vE_2 - tD
$$

把它写成三个未知数 $(u,v,t)$ 的线性方程组：

$$
\begin{pmatrix} E_1 & E_2 & -D \end{pmatrix}
\begin{pmatrix} u \\ v \\ t \end{pmatrix} = T
$$

#### Cramer 法则与 Möller–Trumbore 公式

对上述 $3\times 3$ 线性系统使用 Cramer 法则，三个未知数都是行列式之比：

$$
u = \frac{\det[T,\,E_2,\,-D]}{\det[E_1,\,E_2,\,-D]},\qquad
v = \frac{\det[E_1,\,T,\,-D]}{\det[E_1,\,E_2,\,-D]},\qquad
t = \frac{\det[E_1,\,E_2,\,T]}{\det[E_1,\,E_2,\,-D]}
$$

记三角形法向量为 $N=E_1\times E_2$，并令：

$$
P = D\times E_2,\qquad Q = T\times E_1
$$

利用标量三重积 $a\cdot(b\times c)=c\cdot(a\times b)$ 逐项展开（注意行列式交换两列会变号）：

$$
\det[E_1,E_2,-D] = -E_1\cdot(E_2\times D) = E_1\cdot(D\times E_2) = E_1\cdot P
$$

$$
\det[T,E_2,-D] = T\cdot(D\times E_2) = T\cdot P,\qquad
\det[E_1,T,-D] = D\cdot(T\times E_1) = D\cdot Q
$$

$$
\det[E_1,E_2,T] = E_1\cdot(E_2\times T) = T\cdot(E_1\times E_2) = T\cdot N
$$

代回即得著名的 **Möller–Trumbore 公式**：

$$
\operatorname{det}=E_1\cdot P,\qquad
u=\frac{T\cdot P}{\operatorname{det}},\qquad
v=\frac{D\cdot Q}{\operatorname{det}},\qquad
t=\frac{T\cdot N}{\operatorname{det}}=\frac{T\cdot N}{-D\cdot N}
$$

其中 $\operatorname{det}=E_1\cdot(D\times E_2)=-D\cdot N$。直觉上，$t$ 是射线与三角形所在**平面**的交点参数，$u,v$ 决定交点是否落进三角形。实现时只算一次倒数，之后全是点积与叉积：

```text
e1 = v1 - v0;  e2 = v2 - v0
p  = cross(d, e2);  det = dot(e1, p)
if abs(det) < 1e-9: return miss          // 射线与三角形平面平行，或三角形退化
inv = 1 / det;  tv = o - v0
u = dot(tv, p) * inv
if u < 0 or u > 1: return miss
q = cross(tv, e1)
v = dot(d, q) * inv
if v < 0 or u + v > 1: return miss
t = dot(e2, q) * inv
if t < 1e-5: return miss                 // 交点在射线背后或紧贴起点
return (t, u, v)
```

若开启**背面剔除**，$N$ 朝向射线来向时 $D\cdot N<0$，等价于 $\operatorname{det}>0$，开头加 `if det < 1e-9: return miss` 即可；双面材质（纸张、玻璃、薄布）则保留 $|\operatorname{det}|$ 并让法线朝向射线。

#### 手算算例：一眼看穿六个量

取 $V_0=(0,0,0)$、$V_1=(1,0,0)$、$V_2=(0,1,0)$，射线 $O=(0.2,0.3,1)$、$D=(0,0,-1)$，方向已归一化。先算：

$$
E_1=(1,0,0),\qquad E_2=(0,1,0),\qquad N=E_1\times E_2=(0,0,1)
$$

$$
T=O-V_0=(0.2,0.3,1),\qquad P=D\times E_2=(0,0,-1)\times(0,1,0)=(1,0,0)
$$

于是 $\operatorname{det}=E_1\cdot P=1$，$u=T\cdot P=0.2$。再算：

$$
Q=T\times E_1=(0.2,0.3,1)\times(1,0,0)=(0,\,1,\,-0.3)
$$

$$
v=D\cdot Q=(0,0,-1)\cdot(0,1,-0.3)=0.3,\qquad t=E_2\cdot Q=(0,1,0)\cdot(0,1,-0.3)=1
$$

检算：$w=1-u-v=0.5$，重心点为 $0.5V_0+0.2V_1+0.3V_2=(0.2,0.3,0)$；射线在 $t=1$ 处也正好是 $(0.2,0.3,0)$，两者严丝合缝。

把起点换成 $O'=(0.6,0.6,1)$：$u=v=0.6$，$u+v=1.2>1$；射线仍穿过 $z=0$ 平面，但交点落在斜边外，必须判**未命中**。这正是重心判定不可省略的原因。

#### 数值稳定性：三个必须防住的坑

1. **平行/退化**：$|\operatorname{det}|$ 接近 $0$ 时射线几乎贴着三角形平面或三角形退化，除零会产生 `inf`/`nan`；用阈值拦截，面积差异大时按包围盒尺度缩放。
2. **自交（Shadow Acne）**：反射/阴影射线起点就在表面上，浮点误差会再次命中自身。沿法线偏移 $\varepsilon$（如 $10^{-3}$）并配合 $t_{\min}=10^{-5}$；偏移太小自交，太大漏光、丢失接触阴影。
3. **共享边裂缝**：共享边两侧可能都算出略微为负的 $u$，于是都判未命中，出现极细透光缝。Möller–Trumbore 不保证水密；Woop 的 watertight 求交用二维坐标与保守误差界解决，离线渲染器常用，实时引擎多靠建模避免 T 型接缝。

</details>

---

## AABB Slab 求交与 BVH 层次包围盒

包围盒轴对齐时，求交可以逐轴解耦：对每个轴，算出射线落在 `[min, max]` 区间内的参数区间；三个轴的区间取交集，交集非空才算命中。这个算法叫 **Slab**，它的工程陷阱几乎全在 `D_i = 0`：直接算 `1/D_i` 会得到无穷，`0 * inf` 变 `NaN`；正确做法是显式判断“起点分量是否落在区间内”，在区间内则该轴不限制，不在则直接未命中。下面是一份可直接复用的 Slab：

```python
def ray_aabb(o, d, bmin, bmax, t_max=float("inf")):
    """斜线 Slab：返回进入参数 t_in；未命中返回 None。"""
    t_in, t_out = 0.0, t_max
    for i in range(3):
        if abs(d[i]) < 1e-12:                    # 射线平行于该轴
            if o[i] < bmin[i] or o[i] > bmax[i]:
                return None
        else:
            inv = 1.0 / d[i]
            t0 = (bmin[i] - o[i]) * inv
            t1 = (bmax[i] - o[i]) * inv
            if t0 > t1:
                t0, t1 = t1, t0
            t_in = max(t_in, t0)
            t_out = min(t_out, t1)
            if t_in > t_out:
                return None
    return t_in
```

测试一个例子：盒子 `[0,1]^3`，射线 `O=(-2,0.5,0.5)`、`D=(1,0,0)`，`x` 轴给出 `t∈[2,3]`，`y/z` 两轴方向分量为 0 但起点在区间内，于是命中、`t_in=2`。若把起点改成 `(-2,0.75,0.25)`、方向改成 `(0.5,0.5,0)`，`x` 轴要求 `t∈[6,8]`、`y` 轴要求 `t∈[-1.5,0.5]`，交集为空，未命中——射线还没走到盒子的 `x` 入口，就已经从 `y` 方向穿出去了。

**BVH** 把场景图元组织成二叉树：每个节点存一个包住其全部图元的 AABB，叶子存少量图元（通常 4–8 个）。查询时从根做 Slab 测试，不命中就整棵子树剪掉；命中则进入子节点，到叶子再用 Möller–Trumbore 逐个测试。构建的关键是**怎么切**：中位数切分按质心在最长轴上对半分，建树快，但密度不均时会出现大量空白；工业实现普遍用**表面积启发式（SAH）**，沿三个轴取若干桶，选“遍历代价 + 面积加权的图元测试代价”最小的分裂。遍历的关键是**近者先测**：近处子树一旦命中，`t_best` 立刻缩小，远处入口大于 `t_best` 的节点直接剪掉；阴影射线用 any-hit，找到任意遮挡就返回。

现代引擎几乎都用 BVH：CPU 离线渲染器（PBRT、Embree、Cycles）用 SAH 建树；GPU 光追用 **BLAS**（每个网格一份）与 **TLAS**（实例级）两层 BVH；光栅化与光追还能共享几何。图元只有几十个时线性遍历更快，不必硬上 BVH；到十万级三角形，BVH 的 `O(log N)` 期望复杂度是唯一现实选择。下方图示给出 SAH 的三种分裂方案对比；完整推导、手算与遍历伪代码在折叠块里，实战小任务会带你实现一棵能跑的 BVH。

```svg
<!-- caption: 图 7-2：左：BVH 根节点按质心切分为左右子树，分别用 AABB 包住；右：取 C_trav=1、C_isect=1，把不分裂的叶代价 100 与三种分裂方案比较，SAH 选中代价 37 的方案 A -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <!-- 左：层次包围盒 -->
  <rect x="20" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">① BVH：层次包围盒与质心切分</text>
  <text x="205" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">根节点 N=100；左右子树各自用一个更紧的 AABB 包住</text>

  <!-- 根盒子 -->
  <rect x="65" y="100" width="285" height="180" fill="none" stroke="var(--svg-amber)" stroke-width="2" stroke-dasharray="6 4"/>
  <text x="68" y="92" font-size="10" fill="var(--svg-amber)" text-anchor="start">root：A=100，N=100</text>
  <!-- 切分线 -->
  <line x1="210" y1="112" x2="210" y2="268" stroke="var(--svg-muted)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <text x="210" y="288" font-size="10" fill="var(--svg-muted)" text-anchor="middle">质心切分线</text>

  <!-- 左子盒 -->
  <rect x="80" y="120" width="110" height="140" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="135" y="113" font-size="10" fill="var(--svg-accent)" text-anchor="middle">左：A_L=20，N_L=20</text>
  <g fill="var(--svg-accent)">
    <circle cx="105" cy="165" r="4"/><circle cx="140" cy="158" r="4"/><circle cx="168" cy="172" r="4"/>
    <circle cx="118" cy="200" r="4"/><circle cx="155" cy="205" r="4"/><circle cx="140" cy="235" r="4"/>
    <circle cx="175" cy="230" r="4"/>
  </g>

  <!-- 右子盒 -->
  <rect x="235" y="130" width="100" height="120" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="285" y="123" font-size="10" fill="var(--svg-green)" text-anchor="middle">右：A_R=40，N_R=80</text>
  <g fill="var(--svg-green)">
    <polygon points="252,165 262,165 257,155"/>
    <polygon points="282,172 292,172 287,162"/>
    <polygon points="310,165 320,165 315,155"/>
    <polygon points="258,200 268,200 263,190"/>
    <polygon points="290,208 300,208 295,198"/>
    <polygon points="318,200 328,200 323,190"/>
    <polygon points="270,238 280,238 275,228"/>
    <polygon points="305,242 315,242 310,232"/>
  </g>

  <text x="205" y="315" font-size="10" fill="var(--svg-muted)" text-anchor="middle">不分裂：C_leaf = N·C_isect = 100</text>
  <text x="205" y="333" font-size="10" fill="var(--svg-muted)" text-anchor="middle">分裂后：C_trav + (A_L/A)N_L + (A_R/A)N_R</text>

  <!-- 右：SAH 柱状比较 -->
  <rect x="410" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="595" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">② SAH：分裂方案的期望代价</text>
  <text x="595" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">C_trav = 1，C_isect = 1；柱高越低越好</text>

  <!-- 坐标轴与网格 -->
  <line x1="472" y1="90" x2="472" y2="280" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="472" y1="280" x2="748" y2="280" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="472" y1="190" x2="748" y2="190" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>
  <line x1="472" y1="100" x2="748" y2="100" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>
  <text x="466" y="284" font-size="10" fill="var(--svg-muted)" text-anchor="end">0</text>
  <text x="466" y="194" font-size="10" fill="var(--svg-muted)" text-anchor="end">50</text>
  <text x="466" y="104" font-size="10" fill="var(--svg-muted)" text-anchor="end">100</text>

  <!-- 柱：叶 100 / A 37 / B 51 / C 87 -->
  <rect x="484" y="100" width="50" height="180" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="509" y="93" font-size="11" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">100</text>
  <text x="509" y="298" font-size="10" fill="var(--svg-ink)" text-anchor="middle">不分裂</text>

  <rect x="554" y="213" width="50" height="67" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="579" y="206" font-size="11" font-weight="600" fill="var(--svg-green)" text-anchor="middle">37</text>
  <text x="579" y="242" font-size="10" fill="var(--svg-green)" text-anchor="middle">最优</text>
  <text x="579" y="298" font-size="10" fill="var(--svg-ink)" text-anchor="middle">方案 A</text>

  <rect x="624" y="188" width="50" height="92" fill="var(--svg-surface-alt)" stroke="var(--svg-muted)" stroke-width="1.6"/>
  <text x="649" y="181" font-size="11" font-weight="600" fill="var(--svg-muted)" text-anchor="middle">51</text>
  <text x="649" y="298" font-size="10" fill="var(--svg-ink)" text-anchor="middle">方案 B</text>

  <rect x="694" y="123" width="50" height="157" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="719" y="116" font-size="11" font-weight="600" fill="var(--svg-amber)" text-anchor="middle">87</text>
  <text x="719" y="298" font-size="10" fill="var(--svg-ink)" text-anchor="middle">方案 C</text>

  <text x="595" y="322" font-size="11" fill="var(--svg-ink)" text-anchor="middle">C_A = 1 + 0.2×20 + 0.4×80 = 37 &lt; 100</text>
  <text x="595" y="337" font-size="10" fill="var(--svg-muted)" text-anchor="middle">面积小且图元少的子盒优先，而不是简单对半分</text>
</svg>
```

<details>
<summary>数学推导（可选看）：Slab 三轴区间、BVH 与 SAH 代价模型手算比较、遍历与剪枝伪代码</summary>

#### Slab 求交：把三个方向上的“进出时间”求交

包围盒轴对齐（AABB）时，求交可以完全解耦到 $x,y,z$ 三个轴。设盒子为 $[b_i^{\min}, b_i^{\max}]$（$i\in\{x,y,z\}$），射线 $\mathbf{O}+t\mathbf{D}$。对每个轴，射线进入和离开该轴区间对应的参数为：

$$
t_i^{0} = \frac{b_i^{\min} - O_i}{D_i},\qquad
t_i^{1} = \frac{b_i^{\max} - O_i}{D_i}
$$

若 $D_i<0$，两个端点顺序相反，交换它们即可。射线同时位于三个轴区间内的参数集合是三个区间的交集：

$$
t_{\text{in}} = \max_i \min\!\left(t_i^0, t_i^1\right),\qquad
t_{\text{out}} = \min_i \max\!\left(t_i^0, t_i^1\right)
$$

当且仅当 $t_{\text{in}} \le t_{\text{out}}$ 且 $t_{\text{out}} \ge t_{\min}$ 时命中；起点在盒内时 $t_{\text{in}}<0$，实际入口取 $0$。

**手算 1**：盒子 $[0,1]^3$，射线 $O=(-2,0.5,0.5)$、$D=(1,0,0)$。$x$ 轴：$t\in[2,3]$；$y,z$ 两轴 $D_i=0$，起点分量 $0.5$ 在 $[0,1]$ 内，区间为全体实数；故 $t_{\text{in}}=2$、$t_{\text{out}}=3$，命中，进入点为 $(0,0.5,0.5)$。

**手算 2**：同一盒子，射线 $O=(-2,0.75,0.25)$、$D=(0.5,0.5,0)$。$x$ 轴要求 $t\in[6,8]$，$y$ 轴要求 $t\in[-1.5,0.5]$，$z$ 轴全体实数；于是 $t_{\text{in}}=6$、$t_{\text{out}}=0.5$，$t_{\text{in}}>t_{\text{out}}$，未命中——射线还没走到 $x$ 入口，就已在 $y$ 方向穿出盒子。

工程实现要特别小心 $D_i=0$：直接算 $1/D_i$ 会得到无穷大，可能引发 `0 * inf = NaN`；应显式判断“起点分量是否在区间内”，或使用带符号的安全倒数，并验证 $O_i$ 恰在边界上的退化情况。

#### BVH：用层次包围盒把 $O(N)$ 摊成 $O(\log N)$

把场景图元组织成二叉树：每个节点存包住其全部图元的 AABB，叶子存少量图元（通常 4–8 个）。构建时递归地**选轴与切分位置**；查询时从根做 Slab 测试，不命中就跳过整棵子树，命中则进入子节点，直到叶子再用 Möller–Trumbore 逐个测试。

分裂策略决定 BVH 质量。**中位切分**按质心在最长轴上的中位数一分为二，建树快，但对密度不均的场景会造出大量空白区域；工业实现普遍采用**表面积启发式（SAH）**。

#### SAH 代价模型与手算比较

设想一条随机射线到达某节点：它要付出遍历代价 $C_{\text{trav}}$，并以一定概率命中左、右子节点。在“射线方向均匀、从节点外射入”的近似下，命中概率近似正比于子盒表面积 $A_L,A_R$ 与父盒表面积 $A$ 之比。若子节点是叶子，还需测试 $N_L$ 或 $N_R$ 个图元。于是该分裂的期望代价为：

$$
C_{\text{SAH}} = C_{\text{trav}} + \frac{A_L}{A}\,N_L\,C_{\text{isect}} + \frac{A_R}{A}\,N_R\,C_{\text{isect}}
$$

若不分裂、直接把当前节点当叶子，代价为：

$$
C_{\text{leaf}} = N\,C_{\text{isect}}
$$

构建时沿三个轴各取 12–16 个桶，排序质心后扫描前缀/后缀面积，选 $C_{\text{SAH}}$ 最小的分裂；若最优分裂代价不低于 $C_{\text{leaf}}$，就保留为叶子。$A=2(wh+wd+hd)$ 为表面积；子盒可以重叠或留空，故 $A_L+A_R$ 可大于也可小于 $A$。

**手算比较**：设父节点 $A=100$、$N=100$，取相对单位 $C_{\text{trav}}=1$、$C_{\text{isect}}=1$。不分裂的叶代价为 $100$。对比如下三种分裂：

| 方案 | $A_L$ | $N_L$ | $A_R$ | $N_R$ | SAH 代价 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| 方案 A | 20 | 20 | 40 | 80 | $1 + 0.2\times 20 + 0.4\times 80 = \mathbf{37}$ |
| 方案 B | 50 | 50 | 50 | 50 | $1 + 0.5\times 50 + 0.5\times 50 = 51$ |
| 方案 C | 10 | 5 | 90 | 95 | $1 + 0.1\times 5 + 0.9\times 95 = 87$ |

方案 A 把 80 个图元装进表面积仅 40 的右子盒，期望只测约 36 次图元、外加 1 次遍历，总代价 37；方案 B 虽左右均衡，却让两边都付出较高的面积权重；方案 C 的右子盒过大且塞满图元，代价接近不分裂。这正是 SAH 的核心：**不追求左右图元数相等，而追求“面积 × 图元数”的加权和最小**。

#### 遍历与剪枝：先用“更近的子盒”收紧上界

BVH 建好之后，查询的性能取决于遍历顺序与剪枝质量。维护一个当前最近命中距离 $t_{\text{best}}$（初始为无穷大，或阴影射线的最大距离），使用显式栈做深度优先遍历：

```text
best_t = t_max;  stack = [(root, t_enter_of_root)]
while stack:
    node, t0 = stack.pop()
    if t0 > best_t: continue                  // 整棵子树都比已知命中更远，剪掉
    if node is leaf:
        for tri in node.prims:
            hit = intersect_triangle(o, d, tri)
            if hit and hit.t < best_t: best_t = hit.t; record(hit)
    else:
        tL = slab(node.left, best_t); tR = slab(node.right, best_t)
        if tL is None and tR is None: continue
        push the farther child first, the nearer child last   // 栈后进先出，近者先测
```

两个关键点：**近者先测**——近子树一旦命中，$t_{\text{best}}$ 立刻缩小；例如 $t_{\text{best}}=3.0$ 时，入口 $t_{\text{in}}=3.4$ 的子盒直接剪掉，而 $t_{\text{in}}=2.1$ 的必须进入。**阴影射线用 any-hit**——找到任意遮挡即返回，平均访问节点数大幅下降。起点在盒内时入口截为 $0$；方向归一化后 $t$ 才是真实距离，剪枝才成立。

现代引擎几乎都使用 BVH：CPU 离线渲染器（PBRT、Embree、Cycles）用 SAH 建树；GPU 光追用 **BLAS**（每网格一份）与 **TLAS**（实例级）两层 BVH，光栅化与光追还能共享几何。图元只有几十个时线性遍历更快；到百万三角形，BVH 的 $O(\log N)$ 期望复杂度就是唯一现实选择。

</details>

---

## 渲染方程与蒙特卡洛积分

求交只回答“这条射线撞到谁”；撞到之后，该点向观察方向发出多少光？答案还是第 6 章的渲染方程。路径追踪的突破在于：不再解析求积分，而是把积分写成随机样本的平均。任取一个在积分域上归一化的概率密度 `p`，独立采样 `N` 个样本，蒙特卡洛估计就是：

$$
\langle I\rangle_N = \frac{1}{N}\sum_{k=1}^{N}\frac{f(X_k)}{p(X_k)}
$$

只要 `p` 在 `f` 非零处都大于 0，这个估计就是**无偏**的；方差是单样本方差的 `1/N`，所以标准误差按 `1/√N` 下降——噪声减半要 4 倍样本，降一个数量级要 100 倍。实际项目靠重要性采样、NEE、MIS 和降噪，而不是无脑堆 SPP。

**重要性采样**的核心是让 `p` 贴近被积函数：如果 `p ∝ f`，那么 `f/p` 是常数，方差为零。渲染里 `f` 含未知的 `L_i`，但已知的余弦、BRDF、几何项可以塞进 `p`。最经典的组合是 Lambert + 余弦加权半球采样：`p = cosθ/π` 与 `f_r = ρ/π`、余弦项相乘后，`π` 和 `cosθ` 全部约掉，每次反弹的吞吐量恰好是反照率 `ρ`。这就是路径追踪代码里 `throughput *= albedo` 的来源，也是“余弦采样是 Lambert 的免费午餐”这句话的含义。下面用一个 0.3 秒的小实验直观感受“零方差”：对 `∫₀¹ x² dx`，均匀采样有噪声；改用 `p(x)=3x²` 的重要性采样后，每个样本的 `f/p` 恒为 `1/3`。

```python
import random

rng = random.Random(7)
N = 50000

# 均匀采样：f/p = x^2
est = sum(rng.random() ** 2 for _ in range(N)) / N
print(f"uniform MC     : {est:.5f}  (exact 0.33333)")

# 重要性采样：p(x) = 3x^2，逆变换 x = u^(1/3)，f/p 恒为 1/3
rng = random.Random(7)
total = 0.0
for _ in range(N):
    x = rng.random() ** (1.0 / 3.0)
    total += (x * x) / (3.0 * x * x)
print(f"importance MC  : {total / N:.5f}  (exact 0.33333, zero variance)")
```

输出 `uniform MC : 0.33224` 与 `importance MC : 0.33333`。注意重要性采样并不是“让估计更接近真值”的魔法，而是通过改变 `p` 减少方差；`p` 选得不好（方差更大、尾部采不到）反而更糟。

<details>
<summary>数学推导（可选看）：渲染方程到蒙特卡洛估计、无偏性与方差、重要性采样与余弦加权半球采样</summary>

#### 从“一条射线”到“一个积分”

第 6 章已建立辐射度量学与渲染方程；这里沿用其记号，把重点转向“如何求解”。求交只回答“这条射线撞到谁”；撞到之后，该点向观察方向发出多少光？答案是**渲染方程**（Kajiya, 1986）。设 $\mathbf{x}$ 为表面点，$\omega_o$ 为出射方向（指向相机），$\omega_i$ 为入射方向，$\mathbf{n}$ 为表面法线，$f_r$ 为双向反射分布函数（BRDF），则：

$$
L_o(\mathbf{x},\omega_o) = L_e(\mathbf{x},\omega_o) + \int_{\Omega^+} f_r(\mathbf{x},\omega_i,\omega_o)\,L_i(\mathbf{x},\omega_i)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i
$$

其中 $L_e$ 是自发光，$\Omega^+$ 是法线半球，$L_i$ 是入射辐射率（它又由其他表面的出射光决定，因此方程递归）。$(\mathbf{n}\cdot\omega_i)$ 来自辐照度定义：斜射光摊得更开。对 Lambertian 表面，BRDF 是常数：

$$
f_r = \frac{\rho}{\pi}
$$

$\pi$ 不是拍脑袋的归一化：要求方向反照率不超过 1 时，$\int_{\Omega^+} f_r\cos\theta_i\,d\omega_i = f_r\pi = \rho$，故 $f_r=\rho/\pi$。第 8 章会从能量守恒与微表面模型把它推进到 Cook–Torrance BRDF。

#### 蒙特卡洛估计：用随机样本换积分

渲染方程通常没有解析解。**蒙特卡洛积分**给出了一条极通用的路：要求 $I=\int_\Omega f(x)\,dx$，任选一个在积分域上归一化的概率密度 $p(x)$，独立采样 $X_1,\dots,X_N\sim p$，构造估计量：

$$
\langle I\rangle_N = \frac{1}{N}\sum_{k=1}^{N}\frac{f(X_k)}{p(X_k)}
$$

**无偏性**只需一行积分（要求 $p(x)>0$ 覆盖 $f$ 的非零区域）：

$$
\mathbb{E}\!\left[\frac{f(X)}{p(X)}\right] = \int_\Omega \frac{f(x)}{p(x)}\,p(x)\,dx = \int_\Omega f(x)\,dx = I
$$

因此 $\mathbb{E}[\langle I\rangle_N]=I$，平均意义上不会系统性偏高或偏低。**方差**则决定了画面噪点：

$$
\operatorname{Var}\!\left[\langle I\rangle_N\right] = \frac{1}{N}\operatorname{Var}\!\left[\frac{f(X)}{p(X)}\right]
$$

标准误差按 $1/\sqrt{N}$ 下降：噪声减半需 **4 倍**样本，降一个数量级需 100 倍。这就是“加 SPP”边际递减、而降噪与重要性采样更关键的原因。

**手算**：估计 $I=\int_0^1 x^2\,dx=1/3$。均匀采样 $p(x)=1$ 时，$f(X)/p(X)=X^2$。若抽到 $0.2,0.5,0.8$，估计值为 $(0.04+0.25+0.64)/3=0.31$。该估计量的方差为：

$$
\mathbb{E}[X^4] - \left(\frac{1}{3}\right)^2 = \frac{1}{5} - \frac{1}{9} = \frac{4}{45} \approx 0.0889
$$

单样本标准差约 $0.298$；$N=100$ 时标准误差约 $0.0298$，本次误差 $0.0233$ 落在 1 倍标准误差内。

#### 重要性采样：让 pdf 贴近被积函数

如果 $p$ 正好正比于 $f$，那么 $f(X)/p(X)$ 是常数，方差直接降到零。对 $f(x)=x^2$ 取 $p(x)=3x^2$（它确实是合法密度：$\int_0^1 3x^2dx=1$），则：

$$
\frac{f(x)}{p(x)} = \frac{x^2}{3x^2} = \frac{1}{3}
$$

每次采样都精确得到 $1/3$，**零方差**。渲染中 $f$ 还带着未知的 $L_i$，但可把已知的几何项、余弦与 BRDF 塞进 $p$，这就是**重要性采样**。常用 pdf 有均匀半球 $1/(2\pi)$、余弦加权 $\cos\theta/\pi$ 与 GGX 法线分布采样（第 8 章）。

#### 余弦加权半球采样：Lambert 的“免费午餐”

对 Lambertian 表面，积分核里含 $f_r\cos\theta_i = \frac{\rho}{\pi}\cos\theta_i$，最自然的重要性密度就是正比于 $\cos\theta_i$ 的：

$$
p(\omega_i) = \frac{\cos\theta_i}{\pi},\qquad \int_{\Omega^+} p(\omega_i)\,d\omega_i = \frac{1}{\pi}\int_0^{2\pi}\int_0^{\pi/2}\cos\theta\sin\theta\,d\theta\,d\phi = 1
$$

实现只需两个随机数：$\xi_1,\xi_2\in[0,1)$，$r=\sqrt{\xi_1}$、$\phi=2\pi\xi_2$，切平面圆盘点 $(r\cos\phi,r\sin\phi)$ 映射到半球 $(r\cos\phi,r\sin\phi,\sqrt{1-r^2})$，再用局部正交基转到世界空间。其立体角密度恰为 $\cos\theta/\pi$：圆盘均匀密度 $1/\pi$，面积元满足 $dA=\cos\theta\,d\omega$。

把 $f_r=\rho/\pi$ 与 $p(\omega)=\cos\theta/\pi$ 代入蒙特卡洛权重，奇迹发生了：

$$
\frac{f_r(\omega_i,\omega_o)\,L_i(\omega_i)\,\cos\theta_i}{p(\omega_i)}
= \frac{\frac{\rho}{\pi}\,L_i\,\cos\theta_i}{\frac{\cos\theta_i}{\pi}} = \rho\,L_i(\omega_i)
$$

余弦项与 $\pi$ 全部约掉，每次反弹的**吞吐量就是反照率 $\rho$**。这段推导是下一节路径追踪代码里 `albedo * Li` 的直接来源，也是为什么“余弦采样 + Lambert”是最经典的组合。

</details>

---

## 路径追踪、俄罗斯轮盘赌与 NEE

把渲染方程一层层代入，`L_o` 展开成自发光、一次反弹、二次反弹……的 Neumann 级数；路径追踪随机走一条路径，按路径概率累加贡献。路径长度不能无限：最朴素的做法是限制最大深度，但这会截断能量、引入偏差；**俄罗斯轮盘赌（RR）**用随机终止保持无偏：每次反弹以概率 `q` 继续，继续时把后续贡献乘以 `1/q`，终止时贡献 0。期望不变，但二阶矩放大 `1/q`，即“无偏但有方差代价”。下面的 20 万次模拟验证了这一点：

```python
import random

rng = random.Random(0)
q, X, N = 0.8, 1.2, 200000
ys = [X / q if rng.random() < q else 0.0 for _ in range(N)]
print(f"E[Y]  approx {sum(ys) / N:.4f}  (expect {X:.4f})")
print(f"E[Y^2] approx {sum(y * y for y in ys) / N:.4f}  (expect {X * X / q:.4f})")
```

输出 `E[Y] approx 1.1990 (expect 1.2)` 与 `E[Y^2] approx 1.7985 (expect 1.8)`：期望没变，二阶矩从 `1.44` 放大到 `1.8`。工程经验是前两次反弹不做轮盘赌（吞吐量最大、方差最敏感），终止概率 `q` 取 0.7–0.9，或按吞吐量自适应；**终止概率绝不能与像素位置相关**，否则噪声会变成空间斑块，降噪都救不回来。

**NEE（下一事件估计）**解决另一个问题：纯 BSDF 采样在光源很小时命中率极低，几百条路径才有一条打到灯。NEE 在每次反弹时直接对光源面积采样，从着色点向采样点发一条阴影射线，可见就按面积形式累加贡献；这样小光源也能稳定出图。代价是要处理光源采样与 BSDF 采样的重复计数，生产渲染器用 **MIS（多重重要性采样）**在两者之间加权。本章的球体路径追踪器为了把公式链展示清楚，只用纯 BSDF 采样；读懂后可以按 NEE 一节把直接光分支加进去，作为最有价值的扩展练习。

```svg
<!-- caption: 图 7-3：左：余弦加权半球采样让方向更集中在法线附近，Lambert 权重化简为 ρ；右：一条路径的反弹链、俄罗斯轮盘赌分支与无偏权重，终止概率 1−q 不改变期望，仅以 1/q 放大二阶矩 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a73" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a73t" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="a73r" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="a73y" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-amber)"/>
    </marker>
  </defs>

  <!-- 左：余弦半球采样 -->
  <rect x="20" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">① 余弦加权半球采样：p(ω)=cosθ/π</text>
  <text x="205" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">越靠近法线，采样密度越高</text>

  <!-- 表面与半球 -->
  <line x1="62" y1="280" x2="348" y2="280" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <path d="M 80 280 A 125 125 0 0 1 330 280" fill="none" stroke="var(--svg-border)" stroke-width="1.2"/>
  <line x1="205" y1="280" x2="205" y2="122" stroke="var(--svg-ink)" stroke-width="1.3" stroke-dasharray="5 3"/>
  <text x="215" y="132" font-size="11" fill="var(--svg-ink)">n</text>

  <!-- 采样方向 -->
  <line x1="205" y1="280" x2="237" y2="159" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <line x1="205" y1="280" x2="277" y2="178" stroke="var(--svg-accent)" stroke-width="1.8" opacity="0.85"/>
  <line x1="205" y1="280" x2="307" y2="208" stroke="var(--svg-accent)" stroke-width="1.5" opacity="0.65"/>
  <line x1="205" y1="280" x2="326" y2="248" stroke="var(--svg-accent)" stroke-width="1.2" opacity="0.45"/>
  <circle cx="237" cy="159" r="3" fill="var(--svg-accent)"/>
  <circle cx="277" cy="178" r="3" fill="var(--svg-accent)"/>
  <circle cx="307" cy="208" r="3" fill="var(--svg-accent)"/>
  <circle cx="326" cy="248" r="3" fill="var(--svg-accent)"/>
  <circle cx="205" cy="280" r="4.5" fill="var(--svg-ink)"/>
  <text x="245" y="152" font-size="10" fill="var(--svg-accent)">ω_i</text>
  <text x="212" y="178" font-size="10" fill="var(--svg-accent)">高</text>
  <text x="318" y="262" font-size="10" fill="var(--svg-muted)">低</text>
  <text x="330" y="298" font-size="10" fill="var(--svg-muted)" text-anchor="end">表面</text>

  <text x="205" y="316" font-size="12" fill="var(--svg-accent)" text-anchor="middle">f_r·cosθ / p(ω) = ρ</text>
  <text x="205" y="334" font-size="10" fill="var(--svg-muted)" text-anchor="middle">f_r = ρ/π，p(ω) = cosθ/π → Lambert 权重恰为 ρ</text>

  <!-- 右：路径链与俄罗斯轮盘赌 -->
  <rect x="410" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="595" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">② 路径反弹、轮盘赌与无偏权重</text>
  <text x="595" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">每次反弹：权重 ×ρ；第 2 次起以概率 q 存活并 ×1/q</text>

  <!-- 路径节点 -->
  <circle cx="448" cy="112" r="9" fill="var(--svg-accent)"/>
  <text x="448" y="137" font-size="10" fill="var(--svg-accent)" text-anchor="middle">eye</text>
  <circle cx="535" cy="112" r="7" fill="var(--svg-teal)"/>
  <text x="535" y="137" font-size="10" fill="var(--svg-teal)" text-anchor="middle">x1（漫反射）</text>
  <circle cx="625" cy="112" r="7" fill="var(--svg-teal)"/>
  <text x="625" y="137" font-size="10" fill="var(--svg-teal)" text-anchor="middle">x2（漫反射）</text>
  <circle cx="712" cy="112" r="9" fill="var(--svg-amber)"/>
  <text x="712" y="137" font-size="10" fill="var(--svg-amber)" text-anchor="middle">发光体 L_e</text>

  <!-- 主链箭头 -->
  <line x1="459" y1="112" x2="524" y2="112" stroke="var(--svg-accent)" stroke-width="1.6" marker-end="url(#a73)"/>
  <line x1="544" y1="112" x2="614" y2="112" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#a73t)"/>
  <line x1="634" y1="112" x2="699" y2="112" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#a73y)"/>
  <text x="492" y="102" font-size="10" fill="var(--svg-muted)" text-anchor="middle">主射线</text>
  <text x="580" y="102" font-size="10" fill="var(--svg-muted)" text-anchor="middle">ω1 ~ p，×1/q</text>
  <text x="667" y="102" font-size="10" fill="var(--svg-muted)" text-anchor="middle">ω2 ~ p(ω)</text>
  <text x="667" y="160" font-size="10" fill="var(--svg-amber)" text-anchor="middle">命中：L_e</text>

  <!-- 轮盘赌分支 -->
  <line x1="535" y1="120" x2="535" y2="205" stroke="var(--svg-rose)" stroke-width="1.5" stroke-dasharray="5 3" marker-end="url(#a73r)"/>
  <text x="545" y="176" font-size="10" fill="var(--svg-rose)" text-anchor="start">概率 1−q：终止</text>
  <text x="545" y="192" font-size="10" fill="var(--svg-rose)" text-anchor="start">贡献 0（不缩放）</text>
  <text x="545" y="226" font-size="10" fill="var(--svg-rose)" text-anchor="start">存活分支再乘 1/q，使期望不变</text>

  <!-- 底部公式 -->
  <text x="595" y="270" font-size="12" fill="var(--svg-accent)" text-anchor="middle">E[Y] = q·(X/q) + (1−q)·0 = E[X]</text>
  <text x="595" y="292" font-size="10" fill="var(--svg-muted)" text-anchor="middle">E[Y²] = E[X²]/q；q=0.8 时二阶矩放大 1.25×</text>
  <text x="595" y="314" font-size="10" fill="var(--svg-muted)" text-anchor="middle">ρ 来自余弦采样权重；q 只改变代价，不改变期望</text>
</svg>
```

<details>
<summary>数学推导（可选看）：Neumann 展开、俄罗斯轮盘赌无偏性与方差、NEE 面积形式与 MIS 动机</summary>

#### 把渲染方程展开成一条条光路

渲染方程递归地依赖 $L_i$，把它一层层代入，可写成 Neumann 级数：

$$
L_o = L_e + \mathcal{T}L_e + \mathcal{T}^2 L_e + \cdots
$$

$\mathcal{T}$ 是一次“半球积分 + BRDF 乘余弦”的传输算子：$\mathcal{T}L_e$ 是反射一次看到光源（直接光），$\mathcal{T}^2L_e$ 是反射两次，依此类推。每次随机反弹，就是随机选一条路径、按路径概率累加贡献：

$$
L_o \approx \sum_{\text{paths}} \left(\prod_{\text{bounces}} \frac{f_r\cos\theta_i}{p(\omega_i)}\right) L_e(\text{endpoint})
$$

路径终止于光源或天空时，把终点辐射乘上沿途吞吐量累加；关键是**终止规则与采样分布必须保证期望不变**。

#### 俄罗斯轮盘赌：用概率终止换取无偏性

路径可能无限反弹下去。最朴素的做法是限制最大深度，但这会截断能量、引入偏差。**俄罗斯轮盘赌（Russian Roulette）**用随机终止来保持无偏：设在某次反弹处，以概率 $q$ 继续、以概率 $1-q$ 立即终止；若终止贡献为 0，若继续则把后续路径的贡献乘以 $1/q$。设继续时的随机贡献为 $X$，则实际输出为：

$$
Y = \begin{cases} X/q, & \text{with prob. } q \\ 0, & \text{with prob. } 1-q \end{cases}
$$

于是：

$$
\mathbb{E}[Y] = q\cdot\frac{\mathbb{E}[X]}{q} + (1-q)\cdot 0 = \mathbb{E}[X]
$$

期望丝毫无损，这就是“无偏终止”。代价体现在方差上：

$$
\mathbb{E}[Y^2] = q\cdot\frac{\mathbb{E}[X^2]}{q^2} = \frac{\mathbb{E}[X^2]}{q},\qquad
\operatorname{Var}[Y] = \frac{\mathbb{E}[X^2]}{q} - \mathbb{E}[X]^2
$$

例如延续路径固定携带 $X=1.2$ 的辐射，取 $q=0.8$：80% 的样本输出 $1.5$，20% 输出 0，期望仍是 $1.2$；但二阶矩从 $1.44$ 变成 $1.8$，放大 $1/0.8=1.25$ 倍。取 $q=0.5$ 二阶矩翻倍，取 $q=0.95$ 仅放大 1.05 倍但路径更长；折中 $q\approx0.7\text{--}0.9$，或按吞吐量取 $q=\min(0.95,\max(\text{throughput}))$。

工程经验：**前两次反弹通常不做轮盘赌**（吞吐量最大、方差最敏感）；**终止概率不要与像素位置相关**，否则噪声会变成空间斑块。

#### 直接光照采样（NEE）：别再等“瞎猫撞上死耗子”

纯 BSDF 采样有个弱点：光源很小时几乎采不到。若光源张成 $0.01\ \mathrm{sr}$，余弦半球为 $\pi\ \mathrm{sr}$，命中率约 $0.3\%$——几百条路径才有一条贡献。

**下一事件估计（Next Event Estimation, NEE）**反过来直接在光源上采样：对面积光源表面均匀取一点 $\mathbf{y}$（面积密度 $p_A=1/A_{\text{light}}$），从表面点 $\mathbf{x}$ 向 $\mathbf{y}$ 发一条阴影射线判断可见性，并用面积形式写出直接光照贡献：

$$
L_{\text{direct}} = f_r(\omega_i,\omega_o)\,L_e(\mathbf{y})\,
\frac{(\mathbf{n}\cdot\omega_i)\,(\mathbf{n}_y\cdot\omega_{xy})}{\|\mathbf{y}-\mathbf{x}\|^2}\,A_{\text{light}}\cdot \mathbb{1}[\text{visible}]
$$

其中 $\omega_i=\frac{\mathbf{y}-\mathbf{x}}{\|\mathbf{y}-\mathbf{x}\|}$，$\omega_{xy}=-\omega_i$，$\mathbf{n}_y$ 是光源表面法线；来源是把 $d\omega_i$ 换成面积元 $dA_y$：$d\omega_i=\frac{(\mathbf{n}_y\cdot\omega_{xy})}{\|\mathbf{y}-\mathbf{x}\|^2}dA_y$。每次反弹都强制采一次光源，方差便只与光源面积、遮挡和余弦因子有关；再配合 BSDF 采样与 **MIS（多重重要性采样）**，可同时兼顾小光源与高光反射。本章代码为把公式链条展示清楚，只用纯 BSDF 采样；读完后可把 NEE 作为扩展嵌进 `trace`。

</details>

---

## 完整可运行代码：球体路径追踪器

下面这份零依赖 Python 3 程序实现本章全部核心机制：3 个漫反射球、棋盘地面（两块三角形，用 Möller–Trumbore 求交）、自发光三角形灯与梯度天空；96×72、每像素 24 条路径、最大深度 6，从第 2 次反弹起以 `q=0.8` 做轮盘赌。`cosine_hemisphere` 对应余弦采样，`trace` 里的 `albedo / q` 对应“吞吐量 = 反照率”与“存活权重 1/q”；场景仅 6 个图元，线性遍历足够，规模上去后把 `intersect` 的循环换成 BVH。

```python
import math
import random

Vec = tuple[float, float, float]


def add(a, b): return (a[0] + b[0], a[1] + b[1], a[2] + b[2])
def sub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def mul(a, s): return (a[0] * s, a[1] * s, a[2] * s)
def mulv(a, b): return (a[0] * b[0], a[1] * b[1], a[2] * b[2])
def dot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def norm(a):
    length = math.sqrt(dot(a, a))
    return (a[0] / length, a[1] / length, a[2] / length)


# 场景：3 个漫反射球 + 两块棋盘地面三角形 + 一块自发光三角形
SPHERES = [
    {"c": (-0.95, 0.62, 0.15), "r": 0.62, "alb": (0.78, 0.14, 0.11)},
    {"c": (0.35, 0.50, 0.90), "r": 0.50, "alb": (0.16, 0.68, 0.26)},
    {"c": (1.50, 0.55, 0.00), "r": 0.55, "alb": (0.20, 0.31, 0.78)},
]
GROUND = [
    ((-6.0, 0.0, -5.0), (6.0, 0.0, 3.0), (6.0, 0.0, -5.0)),
    ((-6.0, 0.0, -5.0), (-6.0, 0.0, 3.0), (6.0, 0.0, 3.0)),
]
LIGHT_TRI = ((0.9, 1.15, -2.3), (2.4, 1.15, -2.3), (1.65, 2.55, -2.3))
LIGHT_EMISSION = (12.0, 9.0, 5.5)
MAX_DEPTH = 6
RR_SURVIVE = 0.8


def sky(d):
    t = max(0.0, min(1.0, 0.5 * (d[1] + 1.0)))
    return (0.22 + 0.38 * t, 0.30 + 0.42 * t, 0.48 + 0.44 * t)


def intersect_triangle(o, d, v0, v1, v2):
    """Möller–Trumbore；返回 (t, u, v) 或 None（双面）"""
    e1 = sub(v1, v0)
    e2 = sub(v2, v0)
    p = cross(d, e2)
    det = dot(e1, p)
    if abs(det) < 1e-9:
        return None
    inv = 1.0 / det
    tv = sub(o, v0)
    u = dot(tv, p) * inv
    if u < 0.0 or u > 1.0:
        return None
    q = cross(tv, e1)
    v = dot(d, q) * inv
    if v < 0.0 or u + v > 1.0:
        return None
    t = dot(e2, q) * inv
    if t <= 1e-5:
        return None
    return t, u, v


def intersect(o, d):
    """返回最近命中 (t, p, n, albedo, emission, is_light)"""
    best = None
    for s in SPHERES:
        oc = sub(o, s["c"])
        b = dot(oc, d)
        c = dot(oc, oc) - s["r"] * s["r"]
        disc = b * b - c
        if disc < 0.0:
            continue
        t = -b - math.sqrt(disc)
        if t > 1e-4 and (best is None or t < best[0]):
            p = add(o, mul(d, t))
            n = mul(sub(p, s["c"]), 1.0 / s["r"])
            best = (t, p, n, s["alb"], (0.0, 0.0, 0.0), False)
    for tri in GROUND:
        hit = intersect_triangle(o, d, *tri)
        if hit is not None:
            t = hit[0]
            if t > 1e-4 and (best is None or t < best[0]):
                p = add(o, mul(d, t))
                alb = (0.72, 0.72, 0.68) if (math.floor(p[0]) + math.floor(p[2])) % 2 == 0 else (0.22, 0.25, 0.31)
                best = (t, p, (0.0, 1.0, 0.0), alb, (0.0, 0.0, 0.0), False)
    hit = intersect_triangle(o, d, *LIGHT_TRI)
    if hit is not None:
        t = hit[0]
        if t > 1e-4 and (best is None or t < best[0]):
            p = add(o, mul(d, t))
            best = (t, p, (0.0, 0.0, 1.0), (0.0, 0.0, 0.0), LIGHT_EMISSION, True)
    return best


def cosine_hemisphere(n, rng):
    """余弦加权半球采样：pdf(ω) = cosθ / π"""
    helper = (0.0, 0.0, 1.0) if abs(n[2]) < 0.999 else (1.0, 0.0, 0.0)
    t = norm(cross(helper, n))
    b = cross(n, t)
    r = math.sqrt(rng.random())
    phi = 2.0 * math.pi * rng.random()
    local = (r * math.cos(phi), r * math.sin(phi), math.sqrt(max(0.0, 1.0 - r * r)))
    return norm(add(add(mul(t, local[0]), mul(b, local[1])), mul(n, local[2])))


def trace(o, d, depth, rng):
    hit = intersect(o, d)
    if hit is None:
        return sky(d)
    _, p, n, alb, emi, is_light = hit
    if is_light or depth >= MAX_DEPTH:
        return emi
    q = 1.0
    if depth >= 2:                       # 前两次反弹不做轮盘赌
        q = RR_SURVIVE
        if rng.random() >= q:
            return emi                   # 终止分支：贡献 0
    wi = cosine_hemisphere(n, rng)
    li = trace(add(p, mul(n, 1e-3)), wi, depth + 1, rng)
    # Lambert + 余弦采样：f_r·cosθ / p(ω) = albedo；存活路径再除以 q
    return add(emi, mul(mulv(alb, li), 1.0 / q))


def tonemap(c):
    out = []
    for x in c:
        x = max(0.0, x)
        x = x / (1.0 + x)                # Reinhard 压缩，避免高光直接截断
        out.append(min(1.0, x) ** (1.0 / 2.2))
    return out[0], out[1], out[2]


def render(width, height, spp, seed=7):
    eye, target = (0.0, 1.30, 4.20), (0.0, 0.80, 0.00)
    fw = norm(sub(target, eye))
    right = norm(cross(fw, (0.0, 1.0, 0.0)))
    up = cross(right, fw)
    tan_half = math.tan(math.radians(45.0) * 0.5)
    aspect = width / height
    rng = random.Random(seed)
    img, paths = [], 0
    for j in range(height):
        row = []
        for i in range(width):
            acc = [0.0, 0.0, 0.0]
            for _ in range(spp):
                sx = 2.0 * (i + 0.5) / width - 1.0
                sy = 1.0 - 2.0 * (j + 0.5) / height
                d = norm(add(fw, add(mul(right, sx * aspect * tan_half), mul(up, sy * tan_half))))
                c = trace(eye, d, 0, rng)
                for k in range(3):
                    acc[k] += c[k]
                paths += 1
            row.append((acc[0] / spp, acc[1] / spp, acc[2] / spp))
        img.append(row)
    return img, paths


if __name__ == "__main__":
    W, H, SPP = 96, 72, 24
    img, paths = render(W, H, SPP)
    lum = [[0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] for c in row] for row in img]
    mean = sum(sum(r) for r in lum) / (W * H)
    mx = max(max(r) for r in lum)

    with open("path_traced.ppm", "w", encoding="ascii") as f:
        f.write(f"P3\n{W} {H}\n255\n")
        for row in img:
            parts = []
            for c in row:
                r, g, b = tonemap(c)
                parts.append(f"{int(round(255 * r))} {int(round(255 * g))} {int(round(255 * b))}")
            f.write(" ".join(parts) + "\n")

    print(f"Resolution {W}x{H}, SPP {SPP}, max depth {MAX_DEPTH}, paths {paths}")
    print(f"Linear mean radiance = {mean:.4f}, max = {mx:.4f}")
    print(f"Center pixel RGB(linear) = ({img[H//2][W//2][0]:.4f}, {img[H//2][W//2][1]:.4f}, {img[H//2][W//2][2]:.4f})")

    # ASCII 预览（2×3 降采样，使用同一套色调映射后的亮度）
    chars = " .:-=+*#%@"
    for j in range(0, H, 3):
        line = []
        for i in range(0, W, 2):
            vals = [0.2126 * tonemap(img[y][x])[0] + 0.7152 * tonemap(img[y][x])[1]
                    + 0.0722 * tonemap(img[y][x])[2]
                    for y in range(j, min(j + 3, H)) for x in range(i, min(i + 2, W))]
            v = sum(vals) / len(vals)
            line.append(chars[min(len(chars) - 1, int(v * len(chars)))])
        print("".join(line))
```

预期输出如下（同时写出 `path_traced.ppm`，可用任意图片查看器打开）：

```text
Resolution 96x72, SPP 24, max depth 6, paths 165888
Linear mean radiance = 0.6230, max = 9.3851
Center pixel RGB(linear) = (0.3865, 0.4840, 0.6727)
************************************************
************************************************
************************************************
***********************************%************
**********************************@@%***********
*********************************%@@@#**********
********************************%@@@@@**********
*******************************%@@@@@@%*********
******************************#@@@@@@@@%********
*********+==---==+************##########********
********=---------=+***************++=====++****
++++++++------------+++++++++++++++=========++++
+++++++-------------=+*+++++++++++---========+++
===++++-------------=+=====+===+===-------=--=+*
=====++-----------:-=+=============----------=++
+======--------::::-=+=============---------=+++
++++++=---::::::::-++*==============-::--:--====
===+++====-:::...:--==-============-:::.::---+++
=++++++++===-:::--------======-=-=+=----------=+
+++++++++++=--------------------==++=-----------
----------=+++++++++++++-:::::::-----=++++++++++
---------+++++++++++++++--------------=+++++++++
----=--=++++++++++++++++------------=--=++++++++
=-=-=-=+++++++++++++++++----------------=+++++++
```

读图提示：上方 `*` 是天空，中上部 `@` 是自发光三角形；中间偏左的暗块是红绿球，右侧较亮区域是蓝球与地面；底部 `-`、`=` 交替是棋盘格在间接光下的表现。平均辐射率 $0.6230$、最大 $9.3851$（直视发光三角形）与场景设定一致；中心像素看到天空，故偏蓝。24 SPP 噪声仍明显，提高 SPP、加入 NEE/MIS 或分层采样可改善。

> [!NOTE]
> 这份“教学版”路径追踪器没有 NEE、MIS、降噪和 BVH，但**每行权重都能对应回前面的公式**。把 `RR_SURVIVE` 调成 0.5，噪声变大而均值基本不变；把 `MAX_DEPTH` 调成 1，会得到只有直接光与天空的硬阴影图——这两个实验能检验你是否真正理解无偏性与间接光。

对照输出，你可以读出的信息：平均辐射率 `0.6230`、最大值 `9.3851`（直视发光三角形）与场景设置一致；中心像素偏蓝，因为看到天空；ASCII 图中 `*` 是天空、`@` 是自发光三角形、中间偏左的暗块是红绿球、右侧较亮区域是蓝球与地面、底部 `-`/`=` 是棋盘格在间接光下的表现。24 SPP 噪声仍明显——不是 bug，正是 1/√N 与间接光方差的直接体现。

---

## 面试高频与速查

**Q：光栅化和光线追踪怎么选？Whitted 和路径追踪差在哪？**
A：实时、海量几何、需要稳定帧率与 MSAA 的场景优先光栅化；光追在反射、阴影、全局光、透明/折射这类“递归可见性”问题上更自然，且随三角形数增长更平滑（BVH 支撑）。现代引擎多为混合渲染：光栅化做主体，硬件光追做反射/阴影/GI，再用降噪与时域复用。Whitted 是“局部光照 + 单次镜面/折射递归 + 阴影射线”的递归树，忽略漫反射面之间的多次弹射；路径追踪把渲染方程展开成随机路径，用蒙特卡洛同时估计直接光与间接光，能处理全局光照、粗糙反射与色溢。代价是每条射线求交、噪声与采样、BVH 构建与内存——不要背“光追一定更好”。

**Q：主射线怎么生成？宽高比为什么只乘在水平方向？**
A：把像素中心映射到 `[-1,1]` 的 NDC，再乘以 `tan(fov/2)` 与宽高比、沿相机的右/上/前基向量展开，最后归一化。垂直视场角固定时，水平方向要多乘 `W/H` 才保持像素方形；否则画面会被拉伸。上下/左右颠倒先查 `y_ndc` 与 `right` 的方向约定。

**Q：Möller–Trumbore 里 `u`、`v`、`t`、`det` 各是什么？**
A：`t` 是射线与三角形平面交点的参数；`u`、`v` 是相对 `V1`、`V2` 的重心坐标，`w = 1-u-v`；`det = E1·(D×E2)` 与三角形面积和射线-平面夹角有关，`det` 接近 0 表示平行或退化。`u+v>1` 判斜边外。背面剔除等价于 `det` 的符号判断，双面材质则用 `abs(det)`。

**Q：射线求交为什么要 `t_min` 和法线偏移？共享边裂缝怎么办？**
A：反射/阴影射线的起点在表面上，浮点误差会让它再次命中自己，出现黑色噪点或阴影痤疮；用 `t_min` 加起点沿法线偏移（随场景尺度）解决。共享边裂缝是两三角形在公共边上都因舍入判未命中；Möller–Trumbore 不保证水密，工业做法有 watertight 求交、统一索引网格或接受并修补。阴影射线用 any-hit、把起点沿法线抬一点也是同理。

**Q：Slab 求交怎么处理方向分量为 0？BVH 为什么比暴力快？**
A：`D_i=0` 时不能算 `1/0`；应判断起点是否在区间内：在则本轴不限制，不在则直接未命中。BVH 把“与 N 个图元逐个求交”变成“先测包围盒、再进可能相交的子树”，平均只访问 `O(log N)` 个节点；SAH 还能让概率×代价更优。遍历时近者先测、用 `t_best` 剪枝，阴影射线用 any-hit，是性能关键。

**Q：蒙特卡洛为什么无偏？为什么噪声按 1/√N 而不是 1/N 降？**
A：无偏性来自 `E[f(X)/p(X)] = ∫ f(x) dx`，只要 `p` 覆盖 `f` 的非零区域；样本独立时方差是单样本方差的 `1/N`，标准差即 `1/√N`。所以噪声减半要 4 倍样本，降一个数量级要 100 倍。想真正提速要靠重要性采样、NEE/MIS、分层/准蒙特卡洛、时域累积与降噪，而不是无限加 SPP。

**Q：余弦加权采样为什么让 Lambert 的权重变成反照率？**
A：`p = cosθ/π`，Lambert BRDF 为 `ρ/π`，蒙特卡洛权重是 `f_r cosθ / p`，代入后 `π` 与 `cosθ` 全约掉，只剩 `ρ`。物理直觉是：余弦采样在法线附近采得更多，恰好抵消了 Lambert 的余弦衰减。这也是为什么“余弦采样 + Lambert”是路径追踪里最省心的组合，以及为什么更换 BRDF/采样分布后必须重新推导权重。

**Q：俄罗斯轮盘赌为什么是无偏的？`q` 怎么选？**
A：以概率 `q` 继续并乘 `1/q`、以概率 `1-q` 终止贡献 0，期望是 `q·(X/q)+(1-q)·0 = E[X]`；但二阶矩变为 `E[X²]/q`，方差变大。`q` 小则路径短、方差大，`q` 大则方差小、路径长；常取 0.7–0.9，前两次反弹不赌，`q` 不要依赖像素位置，存活路径必须严格乘 `1/q`。

**Q：NEE 和 BSDF 采样各自擅长什么？为什么需要 MIS？**
A：BSDF 采样擅长“光源大、材质光滑/粗糙度低”的场景，小球或高光方向容易采到；NEE 直接在光源上采样，擅长“光源小或遮挡复杂”的场景，但不是所有反射方向都能被光源覆盖。只做一种会出现火萤或高光噪声，MIS 按两种 pdf 加权，兼顾两者；再配合 clamp 与降噪控制 firefly。

**Q：怎么验证你写的路径追踪器是对的？**
A：先做白炉测试：均匀环境 `L=1`、无自发光，Lambert 材质 `ρ=0.6` 时平均辐射率应为 0.6；再做单光源解析对拍（点光源 + Lambert，对比 `E=I cosθ/r²`、`L_o=ρE/π`）；再固定随机种子对比 `MAX_DEPTH=1`（只有直接光）与已知场景；最后看 SPP 翻倍时均值稳定、误差按 1/√N 下降。BVH 与暴力遍历对拍最近 `t` 与命中数。不要只靠“看起来像”。

**一句话记住：**

- 求交三件套：`det` 防退化、`t_min` 加偏移防自交、`u+v≤1` 判斜边；共享边裂缝是已知工程债。
- AABB 的 `D_i=0` 必须显式判断；BVH 近者先测、`t_best` 剪枝、阴影 any-hit。
- 蒙特卡洛无偏但 1/√N；余弦采样让 Lambert 的权重变成 `ρ`；重要性采样要贴近被积函数。
- RR：概率 `q` 继续、乘 `1/q`；无偏，方差按 `1/q` 放大；别让 `q` 依赖像素位置。
- NEE 专治小光源，MIS 解决重复计数；验证渲染器靠白炉、解析对拍、SPP 收敛和对拍，不靠肉眼。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 表面出现黑色噪点、阴影带“痤疮” | 二次射线/阴影射线起点自交，命中了自己所在三角形 | 沿法线偏移起点（如 `1e-3`，随场景尺度）、设 `t_min=1e-5`；不要用过大的全局 epsilon |
| 小光源场景噪声巨大，加 SPP 也不见好 | 纯 BSDF 采样命中光源的概率与光源立体角成正比 | 加入 NEE（在光源面积上采样）+ MIS；对 firefly 做温和 clamp；确认光源法线与面积换算 |
| 画面整体偏暗或偏亮，但形状正确 | 漏乘余弦或 pdf 分母；Lambert BRDF 少乘 `1/π`；RR 未除以 `q`；重复计入自发光 | 白炉测试：均匀环境 `L=1`、`ρ=0.6` 时输出应为 0.6；逐项核对权重 |
| 开启轮盘赌后出现暗区/亮斑 | 终止概率与像素位置相关，或存活路径未乘 `1/q`；`q` 设得过低 | 只按路径自身吞吐量决定 `q`，存活路径严格乘 `1/q`；前两次反弹不做 RR；固定种子对比 |
| 加入 BVH 后整块缺失或漏交 | AABB 未包住全部图元；分裂时图元重复/遗漏；Slab 对 `D_i=0` 处理错误；剪枝距离用错 | 先用暴力遍历对拍；断言每个节点 AABB 包含全部图元；检查 `t_in<=t_out` 与起点在盒内；验证 `t_best` 更新 |
| 三角形边缘出现透光细缝 | `det` 阈值过大；背面剔除方向弄反；共享边浮点误差 | 双面材质关闭剔除；使用相对阈值；共享边要求高时用 watertight 求交或统一索引网格 |
| 画面边缘全黑或反向 | 主射线 NDC 映射/视场角/宽高比符号写错；`t_min` 把近处几何裁掉 | 用已知像素（中心、四角）打印射线方向；检查相机基向量正交；先渲染一个正对相机的大平面 |
| 多次反弹后整体变亮或发白 | 吞吐量里重复乘了 `/π` 或余弦；BRDF 不守恒；把自发光重复叠加 | 用 `MAX_DEPTH=1` 与解析直接光对拍；白炉测试；记录每跳吞吐量上限 |
| 结果每次运行不同、无法回归 | 未固定随机种子；多线程/并行采样顺序不定 | 固定种子并记录；单元测试用固定种子；对比均值与误差而非单像素 |

### 排错命令与定位步骤

1. **跑出基线并逐行核对。** 把本章完整代码保存为 `cg07_pathtracer.py`，运行 `python cg07_pathtracer.py | tee cg07_out.txt`；核对 `Resolution 96x72, SPP 24, max depth 6, paths 165888`、`Linear mean radiance = 0.6230, max = 9.3851`、`Center pixel RGB(linear) = (0.3865, 0.4840, 0.6727)`，并打开 `path_traced.ppm`。基线不一致时，先查场景几何与材质参数，不要先怀疑采样。
2. **做参数对照实验。** 把 `RR_SURVIVE` 从 0.8 改成 0.5：均值应基本不变、噪声明显变大；改成 1.0（或关闭 RR）：噪声变小、耗时变长。把 `MAX_DEPTH` 改成 1：画面应退化为“直接光 + 天空 + 硬阴影”，均值下降、不再有间接光。若均值大幅漂移，说明 RR 或深度截断的权重处理错了。
3. **白炉测试。** 把天空改成均匀 `L=1`、去掉发光三角形、把球与地面的反照率设为 0.6，SPP 调高到 256：平均辐射率应接近 0.6（允许多次反弹下略低，因为最大深度截断）。若接近 1.88 或 0.19，查 Lambert 的 `/π` 与余弦权重；若随 SPP 不收敛，查采样 pdf。
4. **BVH 对拍暴力遍历。** 用同一个场景与固定随机射线，分别跑暴力求交与 BVH，比较“命中最近 `t`、命中三角形 id、命中数”；差异应为 0（`t` 误差在 `1e-9` 内）。再统计节点访问数与剪枝率；若 BVH 命中数偏少，先查 AABB 是否覆盖全部图元与 Slab 的 `D_i=0` 分支。
5. **定位噪声来源。** 用 `python -m cProfile -s cumtime cg07_pathtracer.py` 看热点在求交还是采样；把直接光与间接光分通道输出（`MAX_DEPTH=1` 或显式累加器），看火萤来自光源采样还是 BSDF 采样；固定种子后只改 `q`/深度/SPP，观察标准差与均值。
6. **检查自交。** 在求交处临时统计 `0 < t < 1e-3` 的命中数；数量大说明起点偏移不足或 `t_min` 太小；配合把命中点沿法线偏移、把阴影射线起点抬高一个与场景尺度相关的 epsilon。

### 工程实践建议

- 先用暴力遍历把图像跑对，再上 BVH；BVH 与暴力必须长期保留对拍单测。
- 固定随机种子与采样顺序，记录 SPP、最大深度、RR 参数；把均值/方差与基线图纳入 CI。
- 光线起点统一做偏移，阴影射线与反射射线共用一套 epsilon 规范；不要到处硬编码 `1e-3`。
- 先加 NEE，再考虑 MIS；光源面积、法线朝向、可见性是一组必须同时对的量。
- 性能上先用 SAH/中位数建树与 any-hit 阴影射线，再考虑 SIMD、Embree 或 GPU 光追；不要过早手写复杂结构。
- 渲染器要有调试通道：法线、深度、直接光、间接光、命中 id、路径长度；噪点问题几乎都能靠通道分离定位。

---

## 实战小任务

**目标（约 30 分钟）：实现一棵中位数切分 BVH，并与暴力遍历对拍。** 这是本章“加速结构”最直接的落地：随机生成 3000 个小三角形，用 300 条射线分别做暴力求交与 BVH 求交，要求命中结果完全一致，并观察剪枝带来的加速。

**步骤：**

1. 新建 `cg07_bvh.py`，粘贴下面的代码（零依赖，Python 3.9+；`tuple[...]` 需 3.9）。代码包含 Möller–Trumbore、Slab、中位数建树与递归遍历。
2. 运行 `python cg07_bvh.py`。预期先看到构建耗时，再看到命中数与不匹配数，最后是暴力/BVH 耗时与第一条命中。
3. 把 `leaf_size` 从 4 改成 1、8、16，观察构建时间、遍历时间与内存的变化；思考为什么叶子不是越小越好。
4. 把三角形数改成 300、30000，观察 BVH 相对暴力的加速比如何随规模增长。

```python
import random
import time


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def mul(a, s):
    return tuple(x * s for x in a)


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def intersect_triangle(o, d, v0, v1, v2, t_min=1e-5, eps=1e-9):
    e1, e2 = sub(v1, v0), sub(v2, v0)
    p = cross(d, e2)
    det = dot(e1, p)
    if abs(det) < eps:
        return None
    inv = 1.0 / det
    tv = sub(o, v0)
    u = dot(tv, p) * inv
    if u < 0.0 or u > 1.0:
        return None
    q = cross(tv, e1)
    v = dot(d, q) * inv
    if v < 0.0 or u + v > 1.0:
        return None
    t = dot(e2, q) * inv
    return (t, u, v) if t >= t_min else None


def ray_aabb(o, d, bmin, bmax, t_max):
    t_in, t_out = 0.0, t_max
    for i in range(3):
        if abs(d[i]) < 1e-12:
            if o[i] < bmin[i] or o[i] > bmax[i]:
                return None
        else:
            inv = 1.0 / d[i]
            t0, t1 = (bmin[i] - o[i]) * inv, (bmax[i] - o[i]) * inv
            if t0 > t1:
                t0, t1 = t1, t0
            t_in, t_out = max(t_in, t0), min(t_out, t1)
            if t_in > t_out:
                return None
    return t_in


def tri_box(tri):
    xs = (tri[0][0], tri[1][0], tri[2][0])
    ys = (tri[0][1], tri[1][1], tri[2][1])
    zs = (tri[0][2], tri[1][2], tri[2][2])
    return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


def merge_box(a, b):
    return ((min(a[0][0], b[0][0]), min(a[0][1], b[0][1]), min(a[0][2], b[0][2])),
            (max(a[1][0], b[1][0]), max(a[1][1], b[1][1]), max(a[1][2], b[1][2])))


def build_bvh(items, leaf_size=4):
    """items: [(tri, tri_id)]；节点为 (box, left, right, tris)。"""
    box = None
    for tri, _ in items:
        b = tri_box(tri)
        box = b if box is None else merge_box(box, b)
    if len(items) <= leaf_size:
        return (box, None, None, items)
    axis = max(range(3), key=lambda i: box[1][i] - box[0][i])
    items = sorted(items, key=lambda it: (it[0][0][axis] + it[0][1][axis] + it[0][2][axis]) / 3.0)
    mid = len(items) // 2
    return (box, build_bvh(items[:mid], leaf_size), build_bvh(items[mid:], leaf_size), None)


def nearest_hit(node, o, d):
    best_t, best_id = float("inf"), -1

    def visit(n):
        nonlocal best_t, best_id
        box, left, right, tris = n
        if ray_aabb(o, d, box[0], box[1], best_t) is None:
            return
        if tris is not None:
            for tri, idx in tris:
                hit = intersect_triangle(o, d, *tri)
                if hit and hit[0] < best_t:
                    best_t, best_id = hit[0], idx
        else:
            visit(left)
            visit(right)

    visit(node)
    return best_t, best_id


rng = random.Random(7)
tris = []
for _ in range(3000):
    c = (rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))
    v0 = add(c, (rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08)))
    v1 = add(c, (rng.uniform(0.02, 0.12), rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08)))
    v2 = add(c, (rng.uniform(-0.08, 0.08), rng.uniform(0.02, 0.12), rng.uniform(-0.08, 0.08)))
    tris.append((v0, v1, v2))

t0 = time.perf_counter()
root = build_bvh([(tri, i) for i, tri in enumerate(tris)])
build_ms = (time.perf_counter() - t0) * 1000

rng = random.Random(11)
rays = []
for _ in range(300):
    target = (rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))
    o = (0.0, 0.0, 3.0)
    dv = sub(target, o)
    rays.append((o, mul(dv, 1.0 / (dot(dv, dv) ** 0.5))))

t0 = time.perf_counter()
brute = []
for o, d in rays:
    bt, bi = float("inf"), -1
    for i, tri in enumerate(tris):
        hit = intersect_triangle(o, d, *tri)
        if hit and hit[0] < bt:
            bt, bi = hit[0], i
    brute.append((bt, bi))
brute_ms = (time.perf_counter() - t0) * 1000

t0 = time.perf_counter()
fast = [nearest_hit(root, o, d) for o, d in rays]
bvh_ms = (time.perf_counter() - t0) * 1000

mismatch = sum(1 for (tb, ib), (tf, i_f) in zip(brute, fast)
               if ib != i_f or abs(tb - tf) > 1e-9)
hits = sum(1 for t, _ in fast if t < float("inf"))
print(f"triangles={len(tris)} rays={len(rays)} build={build_ms:.1f} ms")
print(f"hits brute={sum(1 for t, _ in brute if t < float('inf'))} bvh={hits} mismatches={mismatch}")
print(f"brute={brute_ms:.1f} ms  bvh={bvh_ms:.1f} ms  speedup={brute_ms / bvh_ms:.1f}x")
print(f"first hit: t={fast[0][0]:.4f} tri={fast[0][1]}")
```

**预期输出（耗时随机器变化，其余应一致）：**

```text
triangles=3000 rays=300 build=152.1 ms
hits brute=245 bvh=245 mismatches=0
brute=9071.3 ms  bvh=245.3 ms  speedup=37.0x
first hit: t=2.3394 tri=127
```

**验收标准：**

- `hits brute` 与 `hits bvh` 相同、`mismatches=0`；第一条命中的 `t` 与三角形 id 与暴力一致。
- 3000 三角形、300 射线时 BVH 明显快于暴力（本机约 37 倍；机器不同数值会变，但应至少数倍）。
- 能把 `leaf_size` 调大后的现象解释清楚：叶子越大，遍历时图元测试越多；越小，节点与包围盒越多、构建与内存越贵。

**可选扩展：**

- 把中位数切分换成 SAH：沿三个轴取 8 个桶、按质心排序，枚举切分点，用 `C_trav + (A_L/A)*N_L*C_isect + (A_R/A)*N_R*C_isect` 选最小；对比遍历耗时与构建耗时。
- 实现 any-hit 阴影射线：沿光线方向找到第一个遮挡就返回，统计访问节点数相对“最近命中”的下降。
- 把 BVH 接进本章路径追踪器：让 `trace` 用 `nearest_hit` 替代线性遍历，并在 3000 三角形场景里测加速；保留暴力模式做对拍。

---

## 本章小结

- **成像方向**：光栅化正向投影，光线追踪从像素反向求交，统一了可见性、阴影与间接光；主射线由像素中心、视场角、宽高比与相机基向量决定。
- **Möller–Trumbore**：把求交写成 `u,v,t` 的线性系统，`det=E1·(D×E2)`；代码重点是 `det` 阈值、`t_min` 加起点偏移、`u+v≤1`；自交与共享边是两大工程坑。
- **加速结构**：Slab 用三轴参数区间求交，必须显式处理 `D_i=0`；BVH 用 SAH/中位数切分，遍历时近者先测、`t_best` 剪枝、阴影 any-hit；现代引擎用 BLAS/TLAS。
- **蒙特卡洛**：`⟨I⟩=(1/N)Σ f(X)/p(X)` 无偏、方差按 `1/N` 降、误差 `1/√N`；重要性采样让 `p` 贴近 `f`；余弦采样让 Lambert 每跳权重恰为 `ρ`。
- **路径追踪**：渲染方程展开为路径；RR 以概率 `q` 继续并乘 `1/q`，期望不变、二阶矩放大 `1/q`；NEE 专治小光源，MIS 解决重复计数。
- **验证方法**：白炉测试、单光源解析对拍、`MAX_DEPTH=1` 看直接光、SPP 收敛、BVH 与暴力对拍；调试图与调参实验比肉眼可靠。

---

## 动手练习与思考题

**练习 1（Möller–Trumbore 手算与未命中判定）**：取 $V_0=(0,0,0)$、$V_1=(2,0,0)$、$V_2=(0,2,0)$。射线 A：$O=(0.5,0.5,2)$、$D=(0,0,-1)$；射线 B：$O=(1.5,1.5,2)$、$D=(0,0,-1)$。分别计算 $E_1,E_2,P,Q,\operatorname{det},u,v,t$，判断是否命中并求命中点；若未命中，说明原因。

<details>
<summary>参考答案与解题思路</summary>

两个三角形的 $E_1=(2,0,0)$、$E_2=(0,2,0)$，法向量 $N=E_1\times E_2=(0,0,4)$。

**射线 A**：$T=O-V_0=(0.5,0.5,2)$，$P=D\times E_2=(0,0,-1)\times(0,2,0)=(2,0,0)$。

$$
\operatorname{det}=E_1\cdot P=(2,0,0)\cdot(2,0,0)=4,\qquad u=\frac{T\cdot P}{\operatorname{det}}=\frac{1}{4}=0.25
$$

$$
Q=T\times E_1=(0.5,0.5,2)\times(2,0,0)=(0,\,4,\,-1)
$$

$$
v=\frac{D\cdot Q}{\operatorname{det}}=\frac{(-1)\times(-1)}{4}=0.25,\qquad t=\frac{E_2\cdot Q}{\operatorname{det}}=\frac{2\times 4}{4}=2
$$

$u\ge0$、$v\ge0$、$u+v=0.5\le1$，命中；$w=0.5$，命中点为 $0.5V_0+0.25V_1+0.25V_2=(0.5,0.5,0)$，与 $O+2D$ 一致。

**射线 B**：$T=(1.5,1.5,2)$，$P$ 与 $\operatorname{det}=4$ 不变，$u=1.5\times2/4=0.75$；$Q=(1.5,1.5,2)\times(2,0,0)=(0,4,-3)$，$v=(-1)\times(-3)/4=0.75$。于是 $u+v=1.5>1$，射线在 $z=0$ 平面的交点为 $(1.5,1.5,0)$，落在斜边 $x+y=2$ 之外，**未命中**。

</details>

**练习 2（Slab 求交与 SAH 手算）**：(a) 对 AABB $[0,1]^3$，射线 $O=(-3,0.75,0.25)$、$D=(1,0,0)$ 与 $D=(0.5,0.5,0)$ 分别求 $t_{\text{in}},t_{\text{out}}$ 并判断是否命中。(b) 某 BVH 节点 $A=120$、$N=120$；方案一：$A_L=30,N_L=30$，$A_R=60,N_R=90$；方案二：$A_L=60,N_L=60$，$A_R=60,N_R=60$。取 $C_{\text{trav}}=1$、$C_{\text{isect}}=1$，分别计算 SAH 代价并与不分裂的叶代价比较。

<details>
<summary>参考答案与解题思路</summary>

**(a)** 射线一 $D=(1,0,0)$：$x$ 轴区间为 $[3,4]$；$y,z$ 两轴 $D_i=0$，而起点分量 $0.75,0.25$ 均在 $[0,1]$ 内，区间为全体实数；故 $t_{\text{in}}=3$、$t_{\text{out}}=4$，命中，进入点 $(0,0.75,0.25)$。

射线二 $D=(0.5,0.5,0)$：$x$ 轴 $O_x+t/2\in[0,1]\implies t\in[6,8]$；$y$ 轴 $0.75+t/2\in[0,1]\implies t\in[-1.5,0.5]$；$z$ 轴始终在盒内；故 $t_{\text{in}}=6$、$t_{\text{out}}=0.5$，$t_{\text{in}}>t_{\text{out}}$，**未命中**。

**(b)** 不分裂：$C_{\text{leaf}}=120$。

方案一：

$$
C=1+\frac{30}{120}\times30+\frac{60}{120}\times90=1+7.5+45=53.5
$$

方案二：

$$
C=1+\frac{60}{120}\times60+\frac{60}{120}\times60=1+30+30=61
$$

两者都远小于 120；方案一更优：它把 90 个图元塞进面积仅 60 的右子盒，把“90 次图元测试”压到 45。子盒可以留空，故 $A_L+A_R=90<A=120$，SAH 不要求子盒填满父盒。

</details>

**练习 3（蒙特卡洛、方差与重要性采样）**：用蒙特卡洛估计 $I=\int_0^1 3x^2\,dx=1$。(a) 若用均匀采样并抽到 $\{0.1,0.3,0.6,0.9\}$，写出估计值；求均匀估计量的方差与 $N=100$ 时的标准误差。(b) 改用 $p(x)=2x$，说明估计量是什么，方差变成多少。(c) 用 $p(x)=3x^2$，说明为什么方差为零，并写出从 $\xi\sim U(0,1)$ 生成样本的逆变换公式。

<details>
<summary>参考答案与解题思路</summary>

**(a)** 均匀采样下 $f(X)/p(X)=3X^2$，四个样本值为 $0.03,0.27,1.08,2.43$，估计值：

$$
\langle I\rangle=\frac{0.03+0.27+1.08+2.43}{4}=\frac{3.81}{4}=0.9525
$$

均匀估计量的方差：

$$
\operatorname{Var}[3X^2]=\mathbb{E}[9X^4]-\mathbb{E}[3X^2]^2=9\cdot\frac{1}{5}-1^2=\frac{9}{5}-1=\frac{4}{5}=0.8
$$

$N=100$ 时标准误差为 $\sqrt{0.8/100}\approx0.0894$。

**(b)** 取 $p(x)=2x$，它满足 $\int_0^1 2x\,dx=1$，估计量为：

$$
\frac{f(x)}{p(x)}=\frac{3x^2}{2x}=1.5x
$$

其期望为 $\int_0^1 1.5x\cdot 2x\,dx=3\int_0^1 x^2dx=1$，仍无偏；二阶矩为：

$$
\mathbb{E}[(1.5X)^2]=\int_0^1 2.25x^2\cdot 2x\,dx=4.5\int_0^1 x^3dx=4.5\times\frac{1}{4}=1.125
$$

故方差为 $1.125-1=0.125$，比均匀采样小 $6.4$ 倍；pdf 只需大致贴近 $f$ 就能显著降方差。

**(c)** 取 $p(x)=3x^2$，则 $f(x)/p(x)=1$ 对一切 $x\in(0,1)$ 恒成立，所以估计量恒为 $1$，方差为 $0$。逆变换：令 $F(x)=\int_0^x 3t^2dt=x^3=\xi$，得 $x=\xi^{1/3}$，即 $X=\xi^{1/3}$ 服从密度 $3x^2$。

</details>

**练习 4（俄罗斯轮盘赌的无偏性与方差）**：设某次反弹之后、若继续则路径贡献恒为 $X=2.0$。现在以概率 $q=0.75$ 继续并乘以 $1/q$，以概率 $0.25$ 终止。(a) 求 $Y$ 的期望，验证无偏；(b) 求 $\mathbb{E}[Y^2]$ 与方差，并与不终止时的方差比较；(c) 若实现时忘记乘 $1/q$，期望变成多少？(d) 定性说明 $q$ 选 0.5 与 0.9 的取舍。

<details>
<summary>参考答案与解题思路</summary>

**(a)** 继续时 $Y=2.0/0.75=2.6667$，终止时 $Y=0$：

$$
\mathbb{E}[Y]=0.75\times2.6667+0.25\times0=2.0=\mathbb{E}[X]
$$

期望不变，轮盘赌是无偏的。

**(b)** 不终止时 $X=2.0$ 是常数，方差为 0；轮盘赌后：

$$
\mathbb{E}[Y^2]=0.75\times(2.6667)^2+0.25\times0=0.75\times7.1111=5.3333
$$

$$
\operatorname{Var}[Y]=5.3333-2.0^2=1.3333
$$

二阶矩为不终止时的 $1/q=1.3333$ 倍；方差从 0 增到 $1.3333$，无偏的代价就是方差。

**(c)** 若忘记乘 $1/q$，则 $\mathbb{E}[Y]=0.75\times2.0=1.5$，系统性偏暗 **25%**，这是轮盘赌最常见的致命错误。

**(d)** $q$ 越小，路径越短、求交越省，但二阶矩按 $1/q$ 放大；$q=0.5$ 时翻倍，$q=0.9$ 时只放大 $1.11$ 倍但路径更长。实务常取 $q\approx0.75\text{--}0.9$，或按吞吐量自适应：路径已很暗时提前终止；前两次反弹保持 $q=1$。

</details>
