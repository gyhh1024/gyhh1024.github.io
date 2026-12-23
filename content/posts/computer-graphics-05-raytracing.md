---
category: 计算机核心课程
date: 2026-10-10
draft: false
series: computer-graphics
series_order: 5
series_title: 计算机图形学
tags: [计算机图形学, 渲染]
title: 计算机图形学 05 · 光线追踪入门
---

## 本篇你要学会

- 完成思维转换：光从眼睛"倒着"走，以及这为什么可行
- 推导并实现光线与球、光线与三角形的求交
- 写出 Whitted 递归光线追踪的骨架，处理反射与折射
- 建立软阴影、全局光照、路径追踪、降噪与实时光追的认知地图

## 反过来追光

前四章的管线把光照简化成"直接照亮"：光从光源直射表面，一步到位。可现实里光会反射、折射，在缝隙间弹来弹去。光线追踪（Ray Tracing）换了思路：不把物体表面投影成像，而是从相机出发，对每个像素发射一条光线（Ray），问"它最先撞到什么，那里是什么材质"。

物理上光子从光源出发、弹射若干次后进入人眼；但绝大多数光子根本不会进眼睛，正向模拟浪费得惊人。好在光路可逆：沿反方向追踪找到的光路与正向完全等价，于是只计算"看得见"的光。这一思维转换是整个分支的基石。

数学上，光线是一个参数方程：从原点 $\mathbf{o}$ 出发、方向 $\mathbf{d}$（约定为单位向量），线上任意一点：

$$\mathbf{r}(t) = \mathbf{o} + t\mathbf{d},\quad t > 0$$

求交（Intersection）就是解方程：把 $\mathbf{r}(t)$ 代入几何体的表面方程，取最小的正根 $t$——那是光线最先撞到的点。

## 与球求交：一元二次方程

球面方程最经典：点 $\mathbf{p}$ 在以 $\mathbf{c}$ 为球心、$r$ 为半径的球面上，当且仅当 $|\mathbf{p} - \mathbf{c}|^2 = r^2$。把光线方程代入、展开整理，得到一元二次方程：

$$t^2(\mathbf{d}\cdot\mathbf{d}) + 2t\,\mathbf{d}\cdot(\mathbf{o}-\mathbf{c}) + (\mathbf{o}-\mathbf{c})\cdot(\mathbf{o}-\mathbf{c}) - r^2 = 0$$

判别式小于零则脱靶；否则两个根里取较小者——那是较近的入射点，球背面的另一交点被挡住，无须关心。

```python
import math

def hit_sphere(o, d, c, r):
    # 求 o + t*d 与球 |p - c|^2 = r^2 的最近正交点
    oc = (o[0]-c[0], o[1]-c[1], o[2]-c[2])
    a = d[0]*d[0] + d[1]*d[1] + d[2]*d[2]      # d·d（单位向量时为 1）
    b = 2 * (d[0]*oc[0] + d[1]*oc[1] + d[2]*oc[2])
    cc = oc[0]*oc[0] + oc[1]*oc[1] + oc[2]*oc[2] - r*r
    disc = b*b - 4*a*cc
    if disc < 0:
        return None                             # 判别式 < 0：无交点
    t = (-b - math.sqrt(disc)) / (2*a)          # 较小根 = 较近交点
    return t if t > 1e-6 else None

o, d = (0, 0, 0), (0, 0, -1)                    # 沿 -z 方向发射
print(hit_sphere(o, d, (0, 0, -5), 1))          # 4.0：光线在 t=4 处触球
```

## 与三角形求交：Möller–Trumbore

三角形是另一种必须掌握的图元：所有网格模型都是它。光线与三角形求交要同时回答两个问题：交点参数 $t$，以及交点在三角形内的重心坐标 $(u, v)$——后者能顺便完成属性插值。把方程写成：

$$\mathbf{o} + t\mathbf{d} = (1-u-v)\mathbf{a} + u\mathbf{b} + v\mathbf{c}$$

三个未知量、三个方程。Möller–Trumbore 算法把它整理成"先算行列式、再逐步回代"的紧凑形式，中途任何一个参数越界即可提前返回，快速淘汰绝大多数光线，是工业界的标准实现。

```python
def sub(a, b): return (a[0]-b[0], a[1]-b[1], a[2]-b[2])
def dot(a, b): return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
def cross(a, b):
    return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])

def ray_tri(o, d, a, b, c, eps=1e-6):
    # Möller–Trumbore：解 o + t*d = (1-u-v)a + u*b + v*c
    e1, e2 = sub(b, a), sub(c, a)
    p = cross(d, e2)
    det = dot(e1, p)
    if abs(det) < eps:            # 光线与三角形所在平面平行
        return None
    inv = 1.0 / det
    s = sub(o, a)
    u = dot(s, p) * inv
    if u < 0 or u > 1:
        return None
    q = cross(s, e1)
    v = dot(d, q) * inv
    if v < 0 or u + v > 1:
        return None
    t = dot(e2, q) * inv
    return t if t > eps else None # t 太小视为未命中，避免自相交

tri = ((0, 0, -1), (1, 0, -1), (0, 1, -1))
print(ray_tri((0, 0, 0), (0.1, 0.1, -1), *tri))   # 1.0：在 z=-1 平面上命中
```

## Whitted 递归光线追踪

Whitted 提出的框架（Whitted-style Ray Tracing）指出：交点处的光不只来自光源直射——镜面方向、透明体的折射方向也在"输送"光过来。于是每条主光线（Primary Ray）命中后，按材质需要分裂出次级光线：

- 阴影光线（Shadow Ray）：从交点射向每个光源，中途被任何物体挡住则该光源贡献为零——硬阴影由此"免费"获得；
- 反射光线：命中镜面或光滑表面时，沿反射方向 $\mathbf{d}' = \mathbf{d} - 2(\mathbf{d}\cdot\mathbf{n})\mathbf{n}$ 递归追踪；
- 折射光线：命中透明表面时按斯涅尔定律（Snell's Law）改变方向递归追踪，入射角超过临界角时还要处理全反射。

递归必须有刹车：深度计数到达上限就返回环境色，否则两面镜子相对会无限弹射。

```python
def trace(scene, o, d, depth):
    """Whitted 追踪骨架：省略数据结构与着色细节"""
    hit = scene.closest_hit(o, d)          # 找最近交点
    if hit is None:
        return scene.background            # 逃逸出场景：环境色
    p = (o[0]+hit.t*d[0], o[1]+hit.t*d[1], o[2]+hit.t*d[2])
    n = hit.obj.normal_at(p)               # 交点与法线
    color = hit.obj.ambient
    for light in scene.lights:             # 阴影光线：逐光源测遮挡
        if not scene.blocked(p, light.pos):
            color += direct_light(hit.obj, p, n, d, light)
    if depth > 0:
        if hit.obj.kr > 0:                 # 镜面：沿反射方向递归
            rd = reflect(d, n)
            color += hit.obj.kr * trace(scene, p, rd, depth - 1)
        if hit.obj.kt > 0:                 # 透明体：沿折射方向递归
            rr = refract(d, n, hit.obj.ior)
            if rr is not None:             # None 表示发生全反射
                color += hit.obj.kt * trace(scene, p, rr, depth - 1)
    return color
```

## 从硬阴影到全局光照

Whitted 的阴影光线把光源当作一个点，遮挡非黑即白——阴影边缘生硬。真实光源有面积：物体投影边缘存在半影（Penumbra），越靠边缘能"看见"的光源比例越小，阴影由深到浅渐变。软阴影（Soft Shadow）的朴素做法是对光源区域撒多条阴影光线取平均；更高效的做法是面光源重要性采样。

再往前一步：漫反射表面之间也在互相弹光——红墙边的地面会泛红（颜色渗透，Color Bleeding）。这类多次弹射的间接光统称全局光照（Global Illumination, GI）。Whitted 只追踪镜面路径，漫反射之间的间接光完全抓不住。

### 路径追踪与降噪

路径追踪（Path Tracing）源自 Kajiya 的经典工作，把渲染方程直接交给蒙特卡洛方法：每条光路每次弹射按材质概率随机选方向，估计值无偏但方差大——单样本路径噪声严重，需要每像素成百上千条路径平均，离线渲染动辄数小时。

近年的趋势是降噪器（Denoiser）：利用图像的空间与时域结构，把几百样本的噪声图"洗"成接近数千样本的干净画面，让路径追踪快速逼近实时。Blender 的 Cycles、各游戏引擎的 GI 方案都依赖"少量样本 + 降噪"的组合。

### 实时光线追踪一瞥

NVIDIA 把光线求交加速单元（RT Core）带进消费级 GPU，微软的 DXR 与 Vulkan 的光线追踪扩展提供了统一编程接口，实时光线追踪从技术演示走进了游戏。实际产品几乎都是混合管线：光栅化渲染主画面，光追只负责阴影、反射、GI 等局部任务，再配降噪与时间累积维持帧率。"如何少发光线、发得聪明"仍是当前的研究热点。

## 常见的坑

- 自阴影痤疮（Shadow Acne）。症状：阴影区布满噪点条纹。原因：阴影光线起点恰在表面上，浮点误差让它在极小 $t$ 处撞回自身；起点应沿法线偏移，并要求 $t > \varepsilon$。
- 光线方向忘记归一化。症状：交点位置全部按错误比例缩放。原因：$t$ 的量纲依赖 $\mathbf{d}$ 的长度，非单位方向需要先换算。
- 递归没有深度上限。症状：特定视角死循环、栈溢出。原因：镜面相对时光线永远来回，深度上限与能量衰减缺一不可。
- 折射忽略全反射。症状：玻璃边缘出现异常透明或黑洞。原因：入射角超过临界角时斯涅尔定律无实数解，必须分支处理。
- 用一条阴影光线判软阴影。症状：阴影边缘生硬如刀切。原因：点光源只有硬阴影，软阴影需要对面光源多点采样。

## 小结

- 光路可逆让"从眼睛倒追"合法，只算有用的光线。
- 求交即解方程：球是一元二次，三角形用 Möller–Trumbore；永远取最小正 $t$。
- Whitted = 直接光 + 阴影光线 + 按需递归的反射与折射，深度上限保平安。
- 软阴影源于面光源，全局光照源于漫反射间的多次弹射；路径追踪用蒙特卡洛解渲染方程，降噪负责收敛。
- 实时光追以混合管线落地，智能采样是最值钱的方向。

Whitted 与路径追踪画出了"正确"，但离实时还很远。下一章回到实时渲染的世界，看现代管线如何用物理与工程技巧逼近同样的目标。

## 动手练习

- 实现一个每像素发射一条主光线的最小追迹器：命中球则按法线着色，未命中则输出背景色，写成 PPM。（提示：复用第 3 章的 PPM 写法。）
- 给骨架补上阴影光线，验证遮挡处局部变暗。（提示：命中任何物体则该光源直接光为零。）
- 把球设为镜面材质并递归调用自身，观察"球中倒影"。（提示：reflect 公式里 $\mathbf{d}$、$\mathbf{n}$ 都是单位向量。）
