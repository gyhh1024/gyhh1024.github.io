---
category: 计算机核心课程
date: 2026-10-07
draft: false
series: computer-graphics
series_order: 2
series_title: 计算机图形学
tags: [计算机图形学, 渲染]
title: 计算机图形学 02 · 三维变换与相机
---

## 本篇你要学会

- 写出平移、旋转、缩放的齐次矩阵，理解它们组合时的次序规则
- 用相机位置、目标点、上向量三要素构造视图矩阵（lookAt）
- 说清透视投影与正交投影的推导思路、透视除法与 NDC
- 跟随一个顶点走完整条流水线：模型空间直到屏幕像素

## 变换矩阵：移动世界的基本功

上一章把地基打好了：齐次坐标、矩阵乘法与 $w$ 分量。现在把这套记法升级到三维，让物体真正在空间里动起来。

### 三个基本变换

缩放（Scaling）最直白：对角线上放系数即可，$S=\mathrm{diag}(s_x, s_y, s_z, 1)$。旋转（Rotation）绕轴进行，以绕 z 轴为例：

$$R_z(\theta)=\begin{bmatrix}\cos\theta & -\sin\theta & 0 & 0\\ \sin\theta & \cos\theta & 0 & 0\\ 0 & 0 & 1 & 0\\ 0 & 0 & 0 & 1\end{bmatrix}$$

绕 x、y 轴的矩阵只是把这块 $2 \times 2$ 三角函数挪个位置。平移（Translation）由 $w$ 分量解决：偏移量写进第四列。三者统一成 $4 \times 4$ 齐次矩阵后，共用同一套乘法引擎，这正是引入齐次坐标的红利。

### 组合顺序：新手第一坑

矩阵乘法不满足交换律。设 $T$ 为平移、$R$ 为旋转（列向量约定，从右往左执行），$TR$ 与 $RT$ 的结果一般不同。直观例子：贴着原点的一扇门，"先转 90° 再推远"与"先推远再转 90°"，最终位置天差地别。

常见组合 $M = T \cdot R \cdot S$ 的语义是"先缩放、再旋转、最后平移"。缩放几乎总应放在最内侧：物体若先离原点很远，再缩放就会被甩得更远；"绕自身转"变成"绕世界原点公转"，多半也是把缩放或旋转放错了位置的直接后果。

```python
import math

def mul(A, B):  # 4x4 矩阵乘法
    return [[sum(A[i][k] * B[k][j] for k in range(4)) for j in range(4)]
            for i in range(4)]

def apply(M, p):  # M * 齐次坐标点
    return tuple(sum(M[i][k] * p[k] for k in range(4)) for i in range(4))

def rot_z(deg):   # 绕 z 轴旋转
    r = math.radians(deg)
    M = [[0.0] * 4 for _ in range(4)]
    M[0][0], M[0][1] = math.cos(r), -math.sin(r)
    M[1][0], M[1][1] = math.sin(r), math.cos(r)
    M[2][2] = M[3][3] = 1.0
    return M

def trans(tx, ty, tz):  # 平移
    M = [[0.0] * 4 for _ in range(4)]
    M[0][0] = M[1][1] = M[2][2] = M[3][3] = 1.0
    M[0][3], M[1][3], M[2][3] = tx, ty, tz
    return M

p = (1, 0, 0, 1)
print(apply(mul(trans(2, 0, 0), rot_z(90)), p))  # 先转后移：约 (2, 1, 0, 1)
print(apply(mul(rot_z(90), trans(2, 0, 0)), p))  # 先移后转：约 (0, 3, 0, 1)
```

## 视图变换：把相机请到原点

渲染时最好让相机永远站在原点、永远看向 $-z$，这样投影公式最短。但世界里的相机千奇百怪，于是干脆反向操作：不动相机，把整个世界搬动，使相机相对世界处于"标准位"。这就是视图变换（View Transform）。

定义一个相机需要三要素：位置 eye、注视点 target、上向量（Up Vector）。由此构造相机的正交基（Orthonormal Basis）：

1. 前向 $f$：$\mathrm{normalize}(\mathbf{t} - \mathbf{e})$，从眼睛指向目标；
2. 右向 $r$：$\mathrm{normalize}(f \times \mathbf{up})$，用世界"大概向上"与前向叉出水平方向；
3. 修正上向 $u$：$r \times f$，把倾斜修正为严格正交。

视图矩阵 = 平移的逆 × 旋转的逆：先把世界平移 $-\mathbf{e}$ 让相机落到原点，再旋转使 $r$ 对齐 x 轴、$u$ 对齐 y 轴、$-f$ 对齐 z 轴。正交基的旋转矩阵，逆恰是转置，于是：

$$V=\begin{bmatrix}r_x & r_y & r_z & -r\cdot\mathbf{e}\\ u_x & u_y & u_z & -u\cdot\mathbf{e}\\ -f_x & -f_y & -f_z & f\cdot\mathbf{e}\\ 0 & 0 & 0 & 1\end{bmatrix}$$

这就是各引擎里 lookAt 函数的真身。

```python
def sub(a, b): return tuple(x - y for x, y in zip(a, b))
def dot(a, b): return sum(x * y for x, y in zip(a, b))
def cross(a, b):
    return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])
def norm(a):
    return tuple(x / dot(a, a) ** 0.5 for x in a)

def look_at(eye, target, up):
    # 三要素 -> 相机正交基 -> 视图矩阵（沿用上文的 apply）
    f = norm(sub(target, eye))   # 前向
    r = norm(cross(f, up))       # 右向
    u = cross(r, f)              # 修正上向
    return [
        [r[0], r[1], r[2], -dot(r, eye)],
        [u[0], u[1], u[2], -dot(u, eye)],
        [-f[0], -f[1], -f[2], dot(f, eye)],
        [0.0, 0.0, 0.0, 1.0],
    ]

V = look_at((0, 0, 5), (0, 0, 0), (0, 1, 0))
print(apply(V, (0, 0, 0, 1)))    # 世界原点 -> 相机空间 (0, 0, -5, 1)
```

## 投影：从视锥到 NDC

投影矩阵（Projection Matrix）把可见空间压缩成标准立方体——归一化设备坐标（NDC, Normalized Device Coordinates）。OpenGL 约定三个分量都落在 $[-1, 1]$；Direct3D 的 z 范围是 $[0, 1]$，两者不可混用。

### 正交投影

正交投影（Orthographic Projection）没有近大远小，适合界面、CAD 与 2D 游戏。推导只有两步：把长方体视景体平移到原点中心，再把各轴缩放到 $[-1, 1]$，纯粹是"搬箱子"。

### 透视投影

透视投影（Perspective Projection）模拟人眼，可见区域是一个四棱台（Frustum）。经典推导分两步想：

1. 挤压：找一个矩阵把棱台的远截面与侧面向中心收拢，变成一个长方体。收缩比例由相似三角形决定：同一条视线在深度 $z$ 处的偏移与 $z$ 成正比，所以要把 $x$、$y$ 都除以 $z$ 才能压齐——这一步被编码为矩阵第四行 $\begin{bmatrix}0 & 0 & -1 & 0\end{bmatrix}$，让 $w' = -z$（相机看向 $-z$，$-z$ 恰好是正的深度距离）；
2. 对压出来的长方体再做一次正交投影。

```python
def perspective(fov_y_deg, aspect, near, far):
    # OpenGL 约定：相机看向 -z，NDC 深度范围 [-1, 1]
    t = 1.0 / math.tan(math.radians(fov_y_deg) / 2)
    n, f = near, far
    return [
        [t / aspect, 0.0, 0.0, 0.0],
        [0.0, t, 0.0, 0.0],
        [0.0, 0.0, (f + n) / (n - f), 2 * f * n / (n - f)],
        [0.0, 0.0, -1.0, 0.0],   # w' = -z：透视除法的数据来源
    ]

P = perspective(90.0, 1.0, 0.1, 100.0)
for z in (-1.0, -2.0, -4.0):
    clip = apply(P, (0.5, 0.5, z, 1.0))      # 裁剪空间坐标
    ndc = tuple(c / clip[3] for c in clip)   # 透视除法：除以 w
    print(ndc[0])   # 0.5 -> 0.25 -> 0.125：越远越靠近屏幕中心
```

### 透视除法：真正让远处变小的那一步

顶点经过投影矩阵后，坐标其实还没"变小"：$x'$、$y'$ 都还带着 $w'$ 的因子。要得到 NDC，必须整体除以 $w'$，这一步叫透视除法（Perspective Divide），硬件在裁剪之后自动完成：

$$\begin{bmatrix}x'\\ y'\\ z'\\ w'\end{bmatrix}\longrightarrow\begin{bmatrix}x'/w'\\ y'/w'\\ z'/w'\\ 1\end{bmatrix}$$

$z$ 越大，$w'$ 越大，除完越靠中心——"越远越小"在这里才真正发生。第 3 章讲属性插值时要"除以 z 校正"，根源也在这一步。

### 视口变换：最后一步到像素

NDC 到屏幕只剩一次线性映射，叫视口变换（Viewport Transform）：

$$x_{\text{screen}} = \frac{W}{2}(x_{\text{ndc}} + 1)$$

y 同理（屏幕 y 向下时还要翻转），z 则映射进深度缓冲范围。至此顶点走完全程：模型空间 → 世界空间 → 相机空间 → 裁剪空间（Clip Space）→ NDC → 屏幕空间。落在 GPU 里，三矩阵连乘只占顶点着色器的一行：

```glsl
#version 330 core
in vec3 aPos;
uniform mat4 model;      // 模型 -> 世界
uniform mat4 view;       // 世界 -> 相机
uniform mat4 projection; // 相机 -> 裁剪空间（透视除法由硬件完成）

void main() {
    gl_Position = projection * view * model * vec4(aPos, 1.0);
}
```

## 常见的坑

- 变换顺序写反。症状：模型绕世界原点"公转"而不是绕自身旋转。原因：把 $TR$ 写成了 $RT$，列向量约定下先作用的矩阵应放在乘法链最右侧。
- 视场角单位混用。症状：画面突然变得极广角或极狭窄。原因：函数期望弧度却传了角度，或反之。
- 投影结果直接当屏幕坐标。症状：所有物体挤在屏幕中心一小块。原因：跳过了透视除法，裁剪空间坐标必须先除以 $w$。
- 近裁剪面设得太近。症状：远处共面物体闪烁、深度冲突频繁。原因：透视深度呈非线性分布，近平面吞掉大部分精度。
- 不同图形 API 的投影矩阵互抄。症状：深度测试方向反了或画面裁剪异常。原因：NDC 的 z 范围约定不同（OpenGL 是 $[-1,1]$，Direct3D 是 $[0,1]$），矩阵必须配套约定。

## 小结

- 模型矩阵管"物体到世界"，视图矩阵管"世界到相机"，投影矩阵管"相机到 NDC"，各司其职。
- 矩阵乘法不可交换；列向量约定下从右向左执行，越靠右越先作用。
- lookAt 用三要素构造正交基；视图矩阵 = 平移的逆 × 旋转的逆。
- "近大远小"由透视除法执行：投影矩阵制造合适的 $w$，硬件统一除掉。
- NDC 之后只剩视口变换：一次线性缩放到像素，顶点流水线在数学上到此闭合。

下一章进入像素的世界：光栅化——判断哪些像素属于一个三角形，并决定它们的颜色与深度。

## 动手练习

- 修改示例中的平移量与旋转角，对比 $TR$ 与 $RT$ 作用在同一个点上的差异，并手算验证。（提示：先算乘法链最右侧矩阵的效果。）
- 实现 rotate_y(deg)，验证绕 y 轴旋转 90° 把 $(0, 0, -1)$ 变成 $(-1, 0, 0)$。（提示：先写出 $4 \times 4$ 矩阵再乘点。）
- 用透视矩阵投影三个深度不同的点，除以 $w$ 后观察远点如何向屏幕中心收敛。（提示：打印 $x/w$ 的值序列。）
