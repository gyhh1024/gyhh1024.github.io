---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 2
series_title: 计算机图形学
tags: [齐次坐标, 四元数, 透视投影]
title: 计算机图形学 02 · 齐次坐标、旋转四元数与透视投影矩阵
summary: 把 MVP 变换写成能跑的代码：齐次坐标、TRS、四元数与 SLERP、LookAt、透视投影逐项落地；附深度精度脚本、Z-fighting 排错步骤、面试高频题与练习，长推导折叠。
---

## 本章目标与前置知识

第 1 章确立了点与向量在三维空间中的几何关系。本章解决图形流水线最核心的工程命题：**如何把成千上万个三维模型顶点，从各自的局部坐标系一路送进 GPU 的规范化设备坐标（NDC）？** 这就是 MVP（Model–View–Projection）变换链。你不需要先成为数学系学生；先把它当成三段可以单独测试、单独打印的代码，再回头理解矩阵为什么长这样。

学完本章，你应当能独立完成下面这些任务：

1. **能写出并解释** `T · R · S` 模型矩阵：知道为什么列向量约定下先缩放、再旋转、最后平移；遇到“模型绕世界原点公转”“被斜向拉扁”时，能定位到矩阵顺序或乘法方向写反。
2. **能用四元数做旋转**：完成组合、求逆、按轴角构造与 SLERP 插值；能处理点积为负、退化、归一化漂移；能解释欧拉角万向锁以及为什么动画/相机更偏好四元数。
3. **能实现或核对** LookAt 视图矩阵与透视投影矩阵：区分 OpenGL 的 `[-1, 1]` 深度和 Direct3D/Vulkan 的 `[0, 1]` 深度，保证可见点的 `w_clip > 0`。
4. **能估算深度精度**：根据近平面 `n`、远平面 `f` 和深度位数，判断 Z-fighting 风险；知道 Reversed-Z 要同时改投影、深度测试函数和清屏值。
5. **能读懂资产与引擎约定**：glTF 的四元数分量顺序、OpenGL/GLM 的列主序、DirectX/HLSL 的行向量写法、左手系/右手系差异，不再是“复制矩阵后祈祷”。
6. **面试能答**：齐次坐标的 `w`、TRS 顺序、万向锁、`q` 与 `-q`、SLERP 最短弧、LookAt 为什么转置、透视矩阵第 4 行、深度为什么非线性、Reversed-Z 怎么接。

前置知识：第 1 章的点积、叉积、正交基，以及基础矩阵乘法。忘了矩阵乘法也没关系，本章所有关键推导都在折叠块里；主流程优先保留直觉、代码、数值例子和排错方法。

---

## 程序员视角：这章用在哪

只要产品里出现“相机”和“三维物体”，这章就会出现在你的代码里。游戏客户端里，每个节点都在算 `localToWorld`，相机每帧更新 View，渲染器把 Projection 传给 GPU；骨骼动画在四元数之间插值；物理和射线检测把屏幕点击反投影回世界；AR/SLAM 把位姿写成刚体变换；数字孪生、CAD、三维可视化虽然不追求 60 帧，但一样要处理视角、选取和剖切。three.js 的 `Object3D.matrixWorld`、Unity 的 `Transform.localToWorldMatrix`、Unreal 的 `FTransform`、GLM 的 `lookAt` / `perspective`，名字不同，数学结构相同。MVP 错一个符号，现象是物体不见了、倒了、贴地飞了；能读矩阵的人五分钟定位，不能的人可能调一下午。

不做图形岗位，这些知识也会以别的名字出现。机器人/无人机里的位姿就是旋转加平移，姿态解算常用四元数；3D 重建、NeRF、3D Gaussian Splatting 的输入是相机内外参，本质就是 View 和 Projection；SLAM 里要比较两个位姿、插值轨迹；数据可视化和 WebGL 地图用到透视投影；做 ML 基础设施的人读论文时也会遇到相机矩阵和坐标约定。面试方面，引擎岗、图形客户端、AR/VR、GPU 驱动、仿真岗位会把齐次坐标、TRS、四元数、深度精度当基础题；哪怕不考推导，也会问“这个画面为什么抖”“这个模型为什么反了”。

这一章最容易劝退人的是 Rodrigues 推导、四元数三明治乘法和透视矩阵求解。建议第一遍这样读：**先看每节的直觉、代码和数值表；把推导全部跳过；能用后面的“MVP 与深度体检器”解释每个输出，再回头点开折叠块。** 可以晚点深入的包括：欧拉角矩阵的完整展开、SLERP 的几何推导、双倍覆盖的严格证明；但 `w` 的含义、TRS 顺序、四元数 SLERP 的边界处理、Reversed-Z 的配套修改必须掌握。

- **真实场景**：相机控制器、角色移动与动画、模型导入导出、射线拾取、骨骼蒙皮、AR 位姿、离线渲染相机参数。
- **技术栈**：GLM / Eigen / three.js / Unity / Unreal / Blender / PBRT；glTF 资产的 `node.matrix` 与 `rotation` 四元数；WebGL/WebGPU、OpenGL、Vulkan、Direct3D。
- **面试关联**：齐次坐标、TRS 与矩阵乘法顺序、万向锁、四元数双倍覆盖、LookAt、透视投影、深度非线性、Reversed-Z、行列主序。
- **可以晚点看**：Rodrigues 的完整展开、欧拉角矩阵证明、SLERP 推导、四元数双覆盖的证明；先记住结论和代码边界。
- **最快自检**：相机 `eye` 经 View 必须落在 `(0, 0, 0)`；视图空间 `z = -n` 和 `z = -f` 经投影后必须落在 NDC 的近平/远平面；可见点的 `w_clip` 必须为正。

---

## 齐次坐标：统一平移与仿射变换的钥匙

缩放、旋转、错切都是**线性变换**，它们保持原点不动，能用 3×3 矩阵乘以向量完成。平移不一样：它要把原点搬到 `(tx, ty, tz)`，只能写成“先乘再加”的仿射形式 `x' = A·x + t`。问题在于，如果场景里一个手臂挂着五层骨骼，每层都带一个加法项，就没法把五步变换预先合并成一个矩阵。齐次坐标的思路是：把三维空间嵌入四维，用多出来的一维把平移也变成乘法。

### 点补 1，向量补 0

在三维坐标末尾追加第四个分量 `w`：

- **三维点**：`(x, y, z, 1)`，位于 `w = 1` 的超平面上。
- **三维向量**：`(x, y, z, 0)`，表示方向或位移，平移不应该影响它。
- **一般齐次坐标**：`(x, y, z, w)`，当 `w ≠ 0` 时映射回三维点 `(x/w, y/w, z/w)`；这一步除法正是透视投影的来源。

一个 4×4 仿射变换矩阵长这样：左上角是 3×3 线性部分 `A`，最后一列是平移 `t`，最后一行是 `(0, 0, 0, 1)`。它作用在点和向量上的结果分别是：

$$
\begin{bmatrix} A & \mathbf{t} \\ \mathbf{0}^\top & 1 \end{bmatrix}
\begin{bmatrix} \mathbf{p} \\ 1 \end{bmatrix}
=
\begin{bmatrix} A\mathbf{p}+\mathbf{t} \\ 1 \end{bmatrix},
\qquad
\begin{bmatrix} A & \mathbf{t} \\ \mathbf{0}^\top & 1 \end{bmatrix}
\begin{bmatrix} \mathbf{v} \\ 0 \end{bmatrix}
=
\begin{bmatrix} A\mathbf{v} \\ 0 \end{bmatrix}
$$

这段乘法一次性解释了四件事：

1. **点减点得向量**：`(P2,1) - (P1,1) = (P2-P1, 0)`。
2. **点加向量得点**：`(P,1) + (v,0) = (P+v, 1)`。
3. **平移对方向失效**：向量末尾是 0，最后一列的 `t` 被乘成 0，所以平移不会扭曲法线或速度。
4. **矩阵可以预乘**：在 CPU 上先把 `P · V · M` 合成一个矩阵，GPU 对每个顶点只做一次矩阵向量乘法。

<details>
<summary>数学推导（可选看）：4×4 矩阵如何把平移变成乘法</summary>

**为什么 3×3 不够。** 线性变换总把零向量映到零向量，即 $A\mathbf{0}=\mathbf{0}$；而平移会把原点搬到 $\mathbf{t}\ne\mathbf{0}$，所以不存在 $3\times3$ 矩阵 $T$ 使 $T\mathbf{0}=\mathbf{t}$。这就是平移无法写进 3×3 矩阵的根本原因。

**齐次坐标的嵌入。** 将点写成 $(\mathbf{p},1)$、向量写成 $(\mathbf{v},0)$，构造

$$
M=\begin{bmatrix} A_{3\times3} & \mathbf{t} \\ \mathbf{0}^\top & 1 \end{bmatrix}
$$

则

$$
M\begin{bmatrix}\mathbf{p}\\1\end{bmatrix}
=\begin{bmatrix}A\mathbf{p}+\mathbf{t}\\1\end{bmatrix},
\qquad
M\begin{bmatrix}\mathbf{v}\\0\end{bmatrix}
=\begin{bmatrix}A\mathbf{v}\\0\end{bmatrix}
$$

**基础矩阵。** 缩放、平移与绕 $Z$ 轴旋转分别为

$$
S=\begin{bmatrix}s_x&0&0&0\\0&s_y&0&0\\0&0&s_z&0\\0&0&0&1\end{bmatrix},\quad
T=\begin{bmatrix}1&0&0&t_x\\0&1&0&t_y\\0&0&1&t_z\\0&0&0&1\end{bmatrix},\quad
R_z(\theta)=\begin{bmatrix}\cos\theta&-\sin\theta&0&0\\\sin\theta&\cos\theta&0&0\\0&0&1&0\\0&0&0&1\end{bmatrix}
$$

任意多个仿射变换相乘仍是“左上 3×3 + 最后一列平移 + 最后一行 `(0,0,0,1)`”的形式，因此可以不断合并，不需要在每次变换时额外加向量。这是 GPU 能高效处理场景层级的基础。

</details>

### 基础变换与 TRS 顺序

本系列采用现代数学与 OpenGL/GLM 通行的**列向量右乘约定**：`v' = M2 · M1 · v` 表示先做 `M1` 再做 `M2`。DirectX/HLSL 代码里常见行向量左乘的写法，此时矩阵要转置、相乘顺序也要反过来；两者只是写法差异，不要混着抄。内存里“行主序 / 列主序”又是另一回事：OpenGL 上传矩阵时默认按列主序解释，传给 shader 前要确认布局。

构建物体模型矩阵时，标准顺序是**先缩放 `S`、再旋转 `R`、最后平移 `T`**，即 `M = T · R · S`。为什么？设想你先平移再旋转：物体不会原地自转，而会绕着世界原点“公转”；先旋转再做非均匀缩放：沿 X 拉的 2 倍会作用在旋转后的倾斜方向上，模型被意外斜切。按 `T · R · S` 从右向左执行，模型先按自身局部轴缩放，再原地转朝向，最后搬到世界位置。若绕非原点 `C` 旋转，用“三明治”写法 `T(C) · R · T(-C)` 把中心搬到旋转轴再搬回去。

下面这段小实验直接打印两种顺序的差异，跑一遍比背十遍结论有用：

```python
import math

def mat_mul(a, b):
    return [[sum(a[r][k] * b[k][c] for k in range(4)) for c in range(4)] for r in range(4)]

def mat_vec(m, v):
    return [sum(m[r][c] * v[c] for c in range(4)) for r in range(4)]

def translate(x, y, z):
    return [[1, 0, 0, x], [0, 1, 0, y], [0, 0, 1, z], [0, 0, 0, 1]]

def scale(x, y, z):
    return [[x, 0, 0, 0], [0, y, 0, 0], [0, 0, z, 0], [0, 0, 0, 1]]

def rot_z(deg):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return [[c, -s, 0, 0], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]

p = (2.0, 0.0, 0.0, 1.0)  # 局部空间点 (2, 0, 0)
good = mat_mul(translate(3, 0, 0), mat_mul(rot_z(90), scale(1, 1, 1)))  # T * R * S
bad = mat_mul(rot_z(90), mat_mul(translate(3, 0, 0), scale(1, 1, 1)))   # R * T * S
print("T*R*S:", [round(v, 3) for v in mat_vec(good, p)[:3]])  # [3.0, 2.0, 0.0] 先转后移
print("R*T*S:", [round(v, 3) for v in mat_vec(bad, p)[:3]])   # [0.0, 5.0, 0.0] 先移后转
```

---

## 三维旋转：Rodrigues 公式与欧拉角万向锁

平移和缩放都很直接，三维旋转才是工程陷阱的集中地。表示旋转有三条常见路线：欧拉角（好读、好调，但顺序敏感、有万向锁）、轴角 / Rodrigues（适合“绕某轴转多少度”）、四元数（插值友好、组合便宜）。下面先看轴角公式的直觉，再看欧拉角到底坏在哪。

### Rodrigues 轴角旋转

给定单位轴 `k` 和右手旋转角 `θ`，把任意向量 `v` 绕 `k` 旋转。直觉是：把 `v` 拆成平行于 `k` 和垂直于 `k` 的分量；平行分量纹丝不动，垂直分量在垂直平面内转 `θ`。于是：

$$
\mathbf{v}_{\text{rot}}
=\mathbf{v}\cos\theta+(\hat{\mathbf{k}}\times\mathbf{v})\sin\theta
+\hat{\mathbf{k}}(\hat{\mathbf{k}}\cdot\mathbf{v})(1-\cos\theta)
$$

第一项负责整体缩放，第二项负责绕轴转，第三项把被压短的平行分量补回来。代码实现只要三行向量运算（本章末尾的 `rodrigues_rotate`）。手算验证与矩阵形式放在折叠块里。

### 欧拉角与万向锁

欧拉角把姿态写成三次绕轴旋转。不同引擎的轴命名和顺序不同，这里以 Z-up 航空惯例为例：`roll` 绕 X、`pitch` 绕 Y、`yaw` 绕 Z，内旋顺序为 `R = Rz(yaw) · Ry(pitch) · Rx(roll)`。它直观、容易在 Inspector 里调，但当中间那个俯仰角到达 `±90°` 时，会丢失一个旋转自由度，这就是**万向锁（Gimbal Lock）**。

不用背矩阵证明，直接跑下面的数值实验：`pitch = 90°` 时，`(yaw, roll) = (0, 0)` 和 `(30, 30)` 得到完全相同的矩阵；`(30, 0)` 和 `(60, 30)` 也相同。不同的 `yaw`、`roll` 组合产生了同一个姿态，说明有一个自由度“塌缩”了，这就是万向锁的代数表现。

```python
import math

def mul3(a, b):
    return [[sum(a[r][k] * b[k][c] for k in range(3)) for c in range(3)] for r in range(3)]

def rx(deg):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return [[1, 0, 0], [0, c, -s], [0, s, c]]

def ry(deg):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return [[c, 0, s], [0, 1, 0], [-s, 0, c]]

def rz(deg):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return [[c, -s, 0], [s, c, 0], [0, 0, 1]]

# 内旋 R = Rz(yaw) * Ry(pitch) * Rx(roll)，pitch 固定在 90 度（万向锁位置）
for yaw, roll in [(0, 0), (30, 30), (30, 0), (60, 30)]:
    m = mul3(rz(yaw), mul3(ry(90), rx(roll)))
    print(f"yaw={yaw:>2} roll={roll:>2} -> {[[round(v, 3) for v in row] for row in m]}")
# yaw= 0 roll= 0 -> [[0.0, 0.0, 1.0], [0.0, 1.0, 0.0], [-1.0, 0.0, 0.0]]
# yaw=30 roll=30 -> 同上：两个自由度塌缩成一个
# yaw=30 roll= 0 -> [[0.0, -0.5, 0.866], [0.0, 0.866, 0.5], [-1.0, 0.0, 0.0]]
# yaw=60 roll=30 -> 同上
```

除了万向锁，欧拉角直接线性插值还会产生“诡异摆动”：两个朝向之间的最短路径未必是三个角度各自线性插值的结果。因此骨骼动画、相机平滑、物理引擎普遍用四元数；欧拉角主要留给编辑器和 UI 输入。

<details>
<summary>数学推导（可选看）：Rodrigues 公式与万向锁矩阵证明</summary>

**Rodrigues 推导。** 利用点积把 $\mathbf{v}$ 分解为平行与垂直于转轴的两部分：

$$
\mathbf{v}_{\parallel}=(\hat{\mathbf{k}}\cdot\mathbf{v})\hat{\mathbf{k}},\qquad
\mathbf{v}_{\perp}=\mathbf{v}-\mathbf{v}_{\parallel}
$$

旋转时 $\mathbf{v}_{\parallel}$ 不变。令 $\mathbf{w}=\hat{\mathbf{k}}\times\mathbf{v}_{\perp}=\hat{\mathbf{k}}\times\mathbf{v}$，它与 $\mathbf{v}_{\perp}$ 等长且垂直，因此垂直平面内旋转 $\theta$ 可写成：

$$
\mathbf{v}_{\text{rot}}
=\mathbf{v}_{\parallel}+\cos\theta\,\mathbf{v}_{\perp}+\sin\theta\,\mathbf{w}
$$

展开并合并 $\mathbf{v}_{\parallel}$ 与 $\cos\theta(\mathbf{v}-\mathbf{v}_{\parallel})$：

$$
\mathbf{v}_{\text{rot}}
=\mathbf{v}\cos\theta+(\hat{\mathbf{k}}\times\mathbf{v})\sin\theta
+\hat{\mathbf{k}}(\hat{\mathbf{k}}\cdot\mathbf{v})(1-\cos\theta)
$$

写成矩阵形式，利用 $[\hat{\mathbf{k}}]_{\times}$ 与 $\hat{\mathbf{k}}(\hat{\mathbf{k}}\cdot\mathbf{v})=(\hat{\mathbf{k}}\hat{\mathbf{k}}^\top)\mathbf{v}$：

$$
R(\hat{\mathbf{k}},\theta)
=I\cos\theta+(1-\cos\theta)\hat{\mathbf{k}}\hat{\mathbf{k}}^\top
+\sin\theta\,[\hat{\mathbf{k}}]_{\times}
$$

**手算验证。** 取 $\hat{\mathbf{k}}=(0,1,1)/\sqrt{2}$、$\mathbf{v}=(1,0,0)$、$\theta=90^\circ$。此时 $\cos\theta=0,\sin\theta=1$，$\hat{\mathbf{k}}\cdot\mathbf{v}=0$，$\hat{\mathbf{k}}\times\mathbf{v}=(0,1,-1)/\sqrt{2}$，所以

$$
\mathbf{v}_{\text{rot}}=(0,0.7071,-0.7071)
$$

**万向锁。** 按内旋顺序 $R=R_z(\gamma)R_y(\beta)R_x(\alpha)$，当 $\beta=\pi/2$ 时：

$$
R_z(\gamma)R_y\!\left(\frac{\pi}{2}\right)R_x(\alpha)
=\begin{bmatrix}
0 & \sin(\alpha-\gamma) & \cos(\alpha-\gamma)\\
0 & \cos(\alpha-\gamma) & -\sin(\alpha-\gamma)\\
-1 & 0 & 0
\end{bmatrix}
$$

推导时用了和角公式：$c_\gamma s_\alpha-s_\gamma c_\alpha=\sin(\alpha-\gamma)$，$c_\gamma c_\alpha+s_\gamma s_\alpha=\cos(\alpha-\gamma)$。可以看到，矩阵只依赖组合角 $\alpha-\gamma$：单独改变 $\alpha$ 或 $\gamma$，只要差值不变，姿态就不变，两个参数塌缩成一个，雅可比秩从 3 降到 2。不同引擎的欧拉角轴命名与顺序不同，但“中间旋转接近 ±90° 时丢失一个自由度”的现象是一样的。

</details>

---

## 四元数代数、旋转推导与 SLERP 插值

四元数（Quaternion）把“轴 + 角”编码成四个数，是三维旋转群 `SO(3)` 的常用工程表示。对写代码的人来说，先记住四个使用结论：**单位四元数表示旋转；乘法组合旋转；共轭表示逆；SLERP 做平滑插值**。为什么是四个数、为什么是半角，可以看折叠块。

### 表示、乘法与单位化

四元数通常写成 `(w, x, y, z)` 或标量 + 向量 `(w, v)`，虚部满足 `i² = j² = k² = ijk = -1`。**不同库的分量顺序不同**：glTF 存 `[x, y, z, w]`，three.js / Unity 的 `Quaternion` 访问 `.x/.y/.z/.w`，GLM 的 `glm::quat` 构造函数常按 `(w, x, y, z)` 传入。复制粘贴前先确认顺序，这是非常真实的线上 bug 来源。

绕单位轴 `k` 旋转 `θ` 的单位四元数为：

$$
q=\left(\cos\frac{\theta}{2},\ \hat{\mathbf{k}}\sin\frac{\theta}{2}\right)
$$

单位四元数的逆等于共轭 `q* = (w, -v)`；组合旋转用四元数乘法（代码里就是 16 次乘加展开，本章末尾的 `Quat.__mul__`）。把向量 `v` 看作纯虚四元数 `(0, v)`，旋转结果为 `q · (0, v) · q*`。因为中间乘了两次，实际转角是构造时角度的两倍，所以构造时存**半角**。

**双倍覆盖**：`q` 与 `-q` 表示同一个三维旋转。这不是 bug：它让“从朝向 A 平滑转到朝向 B”有两条路径可选。做 SLERP 时如果 `q1·q2 < 0`，说明两个四元数落在超球面两侧，直接插值会绕远路转大半圈（超过 180°）；先把 `q2` 取反，就能强制走最短弧。

### SLERP 与 NLERP

如果对两个四元数直接线性插值再归一化（NLERP），插值点沿着弦走，结果“两头慢、中间快”，角速度不均匀；SLERP 沿单位超球面上的大圆弧走，角速度恒定：

$$
\operatorname{SLERP}(q_1,q_2;t)
=\frac{\sin((1-t)\Omega)}{\sin\Omega}q_1
+\frac{\sin(t\Omega)}{\sin\Omega}q_2,
\qquad \cos\Omega=q_1\cdot q_2
$$

实现时必须处理两个边界：

1. **最短弧修正**：`q1·q2 < 0` 时翻转 `q2`，并把点积取反；翻转后的四元数表示同一旋转。
2. **退化回退**：当 `q1·q2 > 0.9995` 时，`sin Ω` 接近 0，直接除会产生数值问题；此时改用 NLERP（线性插值后归一化）。极小角度下弦和弧几乎重合，肉眼没有区别。

另外，多次四元数乘法会累积浮点误差，导致 `|q| ≠ 1`；每帧或每隔几帧 `normalize` 一次，否则旋转会慢慢缩放模型或引入剪切感。

```svg
<!-- caption: 图 2-2：单位四元数超球面弧线插值——SLERP 保持恒定角速度，NLERP 沿弦投影导致中段角速度加快；若 q1·q2 < 0 需翻转 -q2 走最短弧 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="q-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="r-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="g-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>

  <!-- 左侧：SLERP vs NLERP -->
  <rect x="20" y="20" width="380" height="230" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="210" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">S&#x00B3; 单位超球面截面：SLERP vs NLERP</text>

  <!-- 圆弧与圆心 (165, 205), R=135 -->
  <path d="M 300 205 A 135 135 0 0 0 110 82" fill="none" stroke="var(--svg-border)" stroke-width="1.5" stroke-dasharray="4 3"/>
  <!-- 弦 -->
  <line x1="295" y1="168" x2="178" y2="71" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="5 3"/>

  <!-- q1 与 q2 向量 -->
  <line x1="165" y1="205" x2="291" y2="170" stroke="var(--svg-ink)" stroke-width="2" marker-end="url(#q-arr)"/>
  <text x="307" y="172" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="start">q&#x2081; (t=0)</text>

  <line x1="165" y1="205" x2="177" y2="76" stroke="var(--svg-ink)" stroke-width="2" marker-end="url(#q-arr)"/>
  <text x="177" y="64" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">q&#x2082; (t=1)</text>

  <!-- 大圆等角距采样点 t=0.25, 0.5, 0.75 -->
  <circle cx="282" cy="136" r="4" fill="var(--svg-green)"/>
  <circle cx="253" cy="102" r="4" fill="var(--svg-green)"/>
  <circle cx="218" cy="80" r="4" fill="var(--svg-green)"/>
  <text x="292" y="132" font-size="11" fill="var(--svg-green)" text-anchor="start">等角步长</text>

  <!-- 弦上的 0.25, 0.5, 0.75 (投影会偏中) -->
  <circle cx="266" cy="144" r="3" fill="var(--svg-amber)"/>
  <circle cx="236" cy="119" r="3" fill="var(--svg-amber)"/>
  <circle cx="207" cy="95" r="3" fill="var(--svg-amber)"/>
  <line x1="165" y1="205" x2="236" y2="119" stroke="var(--svg-amber)" stroke-width="1" opacity="0.6"/>
  <text x="210" y="148" font-size="11" fill="var(--svg-amber)" text-anchor="end">LERP 弦</text>

  <!-- 夹角 Ω -->
  <path d="M 205 194 A 42 42 0 0 0 169 163" fill="none" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <text x="200" y="176" font-size="12" fill="var(--svg-muted)" text-anchor="start">&#x03A9;</text>
  <circle cx="165" cy="205" r="3" fill="var(--svg-ink)"/>
  <text x="155" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="end">0</text>
  <text x="305" y="232" font-size="11" fill="var(--svg-muted)" text-anchor="middle">0&#x2192;120&#x00B0; (&#x03A9;=60&#x00B0;): NLERP 在 t=0.25 慢 2.2&#x00B0;</text>

  <!-- 右侧：双倍覆盖与最短弧修正 -->
  <rect x="420" y="20" width="320" height="230" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="580" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">双倍覆盖：q&#x2082; 与 &#x2212;q&#x2082; 同一姿态</text>

  <circle cx="580" cy="145" r="68" fill="none" stroke="var(--svg-border)" stroke-width="1.5"/>
  <!-- 坏路径（长弧，红） -->
  <path d="M 638 110 A 68 68 0 1 0 519 175" fill="none" stroke="var(--svg-rose)" stroke-width="2.2" stroke-dasharray="5 3"/>
  <!-- 好路径（短弧，绿） -->
  <path d="M 638 110 A 68 68 0 0 1 641 115" fill="none" stroke="var(--svg-green)" stroke-width="3"/>
  <path d="M 638 110 A 68 68 0 0 1 641 175" fill="none" stroke="var(--svg-green)" stroke-width="3"/>

  <!-- 向量 -->
  <line x1="580" y1="145" x2="634" y2="112" stroke="var(--svg-ink)" stroke-width="2" marker-end="url(#q-arr)"/>
  <text x="646" y="109" font-size="12" font-weight="600" fill="var(--svg-ink)" text-anchor="start">q&#x2081;</text>

  <line x1="580" y1="145" x2="524" y2="173" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#r-arr)"/>
  <text x="511" y="182" font-size="12" font-weight="600" fill="var(--svg-rose)" text-anchor="end">q&#x2082;</text>

  <line x1="580" y1="145" x2="636" y2="173" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#g-arr)"/>
  <text x="648" y="180" font-size="12" font-weight="600" fill="var(--svg-green)" text-anchor="start">&#x2212;q&#x2082;</text>

  <circle cx="580" cy="145" r="3" fill="var(--svg-ink)"/>
  <text x="580" y="232" font-size="11" fill="var(--svg-muted)" text-anchor="middle">若 q&#x2081;&#x00B7;q&#x2082; &lt; 0：翻转 q&#x2082; 走右侧绿弧</text>
  <text x="526" y="96" font-size="11" fill="var(--svg-rose)" text-anchor="end">绕远路(&gt;180&#x00B0;)</text>
</svg>
```

<details>
<summary>数学推导（可选看）：为什么旋转是 q v q*、为什么取半角、双倍覆盖与 SLERP</summary>

**1. 从 Rodrigues 到四元数。** 令 $q=(\cos\frac{\theta}{2},\hat{\mathbf{k}}\sin\frac{\theta}{2})$，$p=(0,\mathbf{v})$。把 $\mathbf{v}$ 拆成平行和垂直于 $\hat{\mathbf{k}}$ 的两部分。

平行部分：因 $\hat{\mathbf{k}}\times\mathbf{v}_{\parallel}=0$，$(0,\mathbf{v}_{\parallel})$ 与 $q$ 可交换，于是

$$
q(0,\mathbf{v}_{\parallel})q^*=qq^*(0,\mathbf{v}_{\parallel})=(0,\mathbf{v}_{\parallel})
$$

垂直部分：因 $\hat{\mathbf{k}}\cdot\mathbf{v}_{\perp}=0$，有 $q(0,\mathbf{v}_{\perp})q^*=q^2(0,\mathbf{v}_{\perp})$。由倍角公式：

$$
q^2=\left(\cos^2\frac{\theta}{2}-\sin^2\frac{\theta}{2},\ 2\sin\frac{\theta}{2}\cos\frac{\theta}{2}\hat{\mathbf{k}}\right)
=(\cos\theta,\hat{\mathbf{k}}\sin\theta)
$$

于是

$$
q^2(0,\mathbf{v}_{\perp})
=\big(0,\ \cos\theta\,\mathbf{v}_{\perp}+\sin\theta(\hat{\mathbf{k}}\times\mathbf{v}_{\perp})\big)
$$

两项相加正好是 Rodrigues 公式 $\mathbf{v}_{\parallel}+\cos\theta\,\mathbf{v}_{\perp}+\sin\theta(\hat{\mathbf{k}}\times\mathbf{v})$。因为乘了两次 $q$（真正作用的是 $q^2$），转角会被倍增，所以构造时存半角。

**2. 双倍覆盖。** 把 $\theta$ 换成 $\theta+2\pi$，$\cos\frac{\theta}{2}$ 与 $\sin\frac{\theta}{2}$ 同时变号，得到 $-q$；而 $q$ 与 $-q$ 在 $q(0,\mathbf{v})q^*$ 中同时出现在分子和共轭里，负号抵消，表示同一个旋转。几何上，单位四元数是四维单位超球面 $S^3$，$q$ 与 $-q$ 是球面上的一对对径点，它们都映射到同一个 $SO(3)$ 旋转，这就是“双倍覆盖”。

**3. SLERP 推导。** 在二维圆弧上，沿单位圆从角度 $0$ 到角度 $\Omega$ 匀速插值，可写成 $\frac{\sin((1-t)\Omega)}{\sin\Omega}q_1+\frac{\sin(t\Omega)}{\sin\Omega}q_2$；四维超球面上的大圆也是同一个公式，其中 $\cos\Omega=q_1\cdot q_2$。两端点 $t=0,1$ 分别还原 $q_1,q_2$，中间项线性组合后仍落在超球面上。若 $q_1\cdot q_2<0$，则 $\Omega>90^\circ$，对应远弧；翻转 $q_2$ 后点积变为正，走短弧。

**4. NLERP 退化。** 当 $\Omega$ 很小时，$\sin\Omega\approx\Omega$，SLERP 的权重近似为 $(1-t),t$，与 NLERP 一致；因此阈值 `0.9995` 以内用 NLERP 不会造成可见误差，还避免除以接近 0 的数。

</details>

---

## LookAt 视图矩阵推导

视图变换的物理直觉是**相对运动**：把整个世界连同相机一起搬，直到相机落在原点、头顶朝 `+Y`、视线沿 `-Z`（OpenGL 右手系约定）。给定相机位置 `eye`、观察目标 `center` 和参考上方向 `worldUp`：

1. 相机 `+Z` 轴指向相机后方：`z = normalize(eye - center)`。
2. 相机 `+X` 轴（右）：`x = normalize(worldUp × z)`。
3. 相机 `+Y` 轴（真实上）：`y = z × x`。

这正是一组 Gram-Schmidt：先固定 `z`，再把 `worldUp` 投影到垂直于 `z` 的平面上得到 `x`，最后叉积补 `y`。把相机坐标系里的点变回世界，用矩阵 `R = [x y z]`；反过来把世界变到相机，由于 `R` 是正交矩阵，逆等于转置。先平移相机到原点，再旋转对齐坐标轴，得到：

$$
V=R^\top T(-\mathbf{e})=
\begin{bmatrix}
x_x & x_y & x_z & -\mathbf{x}\cdot\mathbf{e}\\
y_x & y_y & y_z & -\mathbf{y}\cdot\mathbf{e}\\
z_x & z_y & z_z & -\mathbf{z}\cdot\mathbf{e}\\
0 & 0 & 0 & 1
\end{bmatrix}
$$

把 `eye` 自己代进去，平移项与旋转项抵消，结果必为 `(0, 0, 0, 1)`——这是排查相机矩阵的第一条断言。若 `worldUp` 与 `eye - center` 共线（例如垂直俯视），`worldUp × z` 退化为零向量，`x` 无法归一化；工程上检测 `|dot(forward, up)| > 0.999` 并改用备用上方向。若使用“前向向量”而不是“相机 +Z”，等价的右手写法是 `right = normalize(forward × up)`、`trueUp = right × forward`；两套写法不能混用。

<details>
<summary>数学推导（可选看）：LookAt 矩阵的完整推导与验证</summary>

**第一步：平移。** 把相机位置 $\mathbf{e}$ 移到原点：

$$
T(-\mathbf{e})=\begin{bmatrix}1&0&0&-e_x\\0&1&0&-e_y\\0&0&1&-e_z\\0&0&0&1\end{bmatrix}
$$

**第二步：旋转。** 相机基在世界坐标中为 $R_{\text{cam}}=[\mathbf{x}\ \mathbf{y}\ \mathbf{z}]$。它把相机局部坐标映到世界；我们需要其逆，把世界映到相机。因为 $\mathbf{x},\mathbf{y},\mathbf{z}$ 是单位正交基，$R_{\text{cam}}^\top R_{\text{cam}}=I$，所以

$$
R_{\text{cam}}^\top=
\begin{bmatrix}
x_x & x_y & x_z\\
y_x & y_y & y_z\\
z_x & z_y & z_z
\end{bmatrix}
$$

**第三步：合并。**

$$
V=R_{\text{cam}}^\top T(-\mathbf{e})
=\begin{bmatrix}
\mathbf{x}^\top & -\mathbf{x}\cdot\mathbf{e}\\
\mathbf{y}^\top & -\mathbf{y}\cdot\mathbf{e}\\
\mathbf{z}^\top & -\mathbf{z}\cdot\mathbf{e}\\
0 & 0 & 0 & 1
\end{bmatrix}
$$

**验证。** 把 $\mathbf{e}$ 作用上去：

$$
V\begin{bmatrix}\mathbf{e}\\1\end{bmatrix}
=\begin{bmatrix}\mathbf{x}\cdot\mathbf{e}-\mathbf{x}\cdot\mathbf{e}\\ \mathbf{y}\cdot\mathbf{e}-\mathbf{y}\cdot\mathbf{e}\\ \mathbf{z}\cdot\mathbf{e}-\mathbf{z}\cdot\mathbf{e}\\1\end{bmatrix}
=\begin{bmatrix}0\\0\\0\\1\end{bmatrix}
$$

这就是 `look_at` 输出的第一行测试必须为 `[0, 0, 0, 1]` 的原因。

**左手系与行向量变体。** Direct3D 风格视图通常看向 $+Z$，相机 $+Z$ 轴等于 $\text{normalize}(\text{center}-\text{eye})$，`x` 的叉积顺序也要相应调整；否则画面会左右镜像或前后颠倒。行向量约定下，矩阵要转置、相乘顺序也要反过来；不同引擎的 `lookAt` 参数顺序与左右手约定都不同，接入时先看文档，再用 `eye → (0,0,0)` 这个断言验证。

</details>

---

## 正交投影与透视投影矩阵完整推导

经过 View 矩阵后，场景位于**观察空间**：相机在原点，沿 `-Z` 看出去。可见范围是一个**视锥体（Frustum）**：近裁剪面 `z = -n`、远裁剪面 `z = -f`，其中 `n`、`f` 是正的距离，且 `0 < n < f`；在近平面上的矩形边界为 `x ∈ [l, r]`、`y ∈ [b, t]`。投影矩阵的目标是把这个视锥体变成 NDC 立方体：OpenGL 是 `[-1, 1]³`，Direct3D/Vulkan 是 `x, y ∈ [-1, 1]`、`z ∈ [0, 1]`。

### 正交投影

正交投影不考虑“近大远小”，视盒是一个轴对齐长方体 `[l, r] × [b, t] × [-f, -n]`。把长方体搬到 `[-1, 1]³` 只需要“移到中心，再缩放到半边长 2”。它常用于 UI、阴影贴图、CAD 正交视图，也是透视投影的最后一步。

### 透视投影：先挤压，再正交

透视投影的难点是远处物体要按距离缩小。工程上沿用 Games101 的教学路线，把问题拆成两步：

1. 用 `M_persp→ortho` 把视锥体“挤压”成长方体：近平面不动，远平面向中心收缩，中间点的 `x, y` 按比例收缩。
2. 再乘 `M_ortho`，把长方体映射进 NDC。

```svg
<!-- caption: 图 2-1：透视视锥体挤压为正交规范立方体——近平面不变、远平面向中心收缩，最后经正交映射进入 NDC [-1, 1]³ -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="p-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>

  <!-- Step 1: 视锥体 (侧视图) -->
  <rect x="20" y="20" width="225" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="132" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">1. 视图空间视锥体</text>
  <!-- 相机原点 -->
  <circle cx="50" cy="135" r="4" fill="var(--svg-rose)"/>
  <text x="50" y="154" font-size="10" fill="var(--svg-rose)" text-anchor="middle">Eye (0)</text>
  <!-- 视锥梯形 -->
  <polygon points="95,112 205,70 205,200 95,158" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <!-- 虚线连接相机 -->
  <line x1="50" y1="135" x2="95" y2="112" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="50" y1="135" x2="95" y2="158" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <!-- 标注 -->
  <text x="95" y="102" font-size="10" fill="var(--svg-ink)" text-anchor="middle">z = &#x2212;n</text>
  <text x="205" y="62" font-size="10" fill="var(--svg-ink)" text-anchor="middle">z = &#x2212;f</text>
  <text x="132" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">近大远小，光线发散</text>

  <!-- 箭头 1 -> 2 -->
  <line x1="251" y1="125" x2="281" y2="125" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#p-arr)"/>
  <text x="266" y="114" font-size="9" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">M_p&#x2192;o</text>

  <!-- Step 2: 挤压后长方体 -->
  <rect x="288" y="20" width="195" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="385" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">2. 挤压为长方体</text>
  <rect x="328" y="102" width="115" height="66" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <!-- 内部向后弯曲示意 -->
  <line x1="355" y1="102" x2="355" y2="168" stroke="var(--svg-teal)" stroke-width="1" stroke-dasharray="3 3" opacity="0.7"/>
  <line x1="400" y1="102" x2="400" y2="168" stroke="var(--svg-teal)" stroke-width="1" stroke-dasharray="3 3" opacity="0.7"/>
  <text x="328" y="92" font-size="10" fill="var(--svg-ink)" text-anchor="middle">&#x2212;n</text>
  <text x="443" y="92" font-size="10" fill="var(--svg-ink)" text-anchor="middle">&#x2212;f</text>
  <text x="385" y="200" font-size="11" fill="var(--svg-rose)" text-anchor="middle">中段 Z 被推向远端</text>
  <text x="385" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">(x,y) 按 n/|z| 收缩</text>

  <!-- 箭头 2 -> 3 -->
  <line x1="489" y1="125" x2="519" y2="125" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#p-arr)"/>
  <text x="504" y="114" font-size="9" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">M_ortho</text>

  <!-- Step 3: NDC -->
  <rect x="526" y="20" width="214" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="633" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">3. NDC 规范立方体</text>
  <rect x="583" y="82" width="100" height="100" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="577" y="136" font-size="10" fill="var(--svg-green)" text-anchor="end">&#x2212;1</text>
  <text x="689" y="136" font-size="10" fill="var(--svg-green)" text-anchor="start">+1</text>
  <text x="633" y="75" font-size="10" fill="var(--svg-green)" text-anchor="middle">y = +1</text>
  <text x="633" y="198" font-size="10" fill="var(--svg-green)" text-anchor="middle">y = &#x2212;1</text>
  <text x="633" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">OpenGL: [&#x2212;1, 1]&#x00B3; · VK/DX: z&#x2208;[0,1]</text>
</svg>
```

对视图空间的点 `(x, y, z)`，投到近平面 `z = -n` 上的坐标为 `x' = n·x / (-z)`、`y' = n·y / (-z)`。为了让这个除法变成齐次矩阵的一次乘法，我们让结果的 `w_clip = -z`，于是可见点（`z < 0`）的 `w_clip > 0`；最后一步“除以 `w`”就是透视除法。近平面和远平面上的 `z` 保持不动，这两个约束唯一确定矩阵第三行；联立后得到 OpenGL 透视矩阵：

$$
P_{\text{GL}}=
\begin{bmatrix}
\frac{1}{\text{aspect}\tan(\text{fovY}/2)} & 0 & 0 & 0\\
0 & \frac{1}{\tan(\text{fovY}/2)} & 0 & 0\\
0 & 0 & -\frac{f+n}{f-n} & -\frac{2fn}{f-n}\\
0 & 0 & -1 & 0
\end{bmatrix}
$$

其中 `aspect = width / height`，`fovY` 是垂直视场角。矩阵第 4 行是 `(0, 0, -1, 0)`：它把 `-z` 放进 `w_clip`。近平面 `z = -n` 最终映到 NDC 的 `-1`，远平面 `z = -f` 映到 `+1`。Direct3D/Vulkan 只需把第三行改成映射到 `[0, 1]`；Reversed-Z 再把近平面映到 `1`、远平面映到 `0`。

> [!IMPORTANT]
> 透视矩阵本身不知道“深度范围约定”。使用现成库时先确认：`perspective` 默认是 GL 还是 VK/DX？`near/far` 是正距离还是带符号的 `z`？`z` 轴是否已经翻转？这三件事任何一件错，现象都是“物体被裁掉/全黑/深度测试全错”，不是模型本身的问题。

<details>
<summary>数学推导（可选看）：正交矩阵、视锥挤压与 [0,1] / Reversed-Z 变体</summary>

**正交投影矩阵。** 先把盒子中心移到原点，再缩放：

$$
M_{\text{ortho}}
=\begin{bmatrix}
\frac{2}{r-l} & 0 & 0 & -\frac{r+l}{r-l}\\
0 & \frac{2}{t-b} & 0 & -\frac{t+b}{t-b}\\
0 & 0 & -\frac{2}{f-n} & -\frac{f+n}{f-n}\\
0 & 0 & 0 & 1
\end{bmatrix}
$$

把 $z=-n$ 代入第三行：$\frac{2n}{f-n}-\frac{f+n}{f-n}=-1$；把 $z=-f$ 代入得到 $+1$。注意 OpenGL 的 NDC 是左手系（$+Z$ 进屏），而视图空间是右手系。

**挤压矩阵。** 设

$$
M_{\text{persp}\to\text{ortho}}=
\begin{bmatrix}
n&0&0&0\\
0&n&0&0\\
0&0&A&B\\
0&0&-1&0
\end{bmatrix}
$$

它作用在 $(x,y,z,1)$ 上得到 $(nx,ny,Az+B,-z)$，透视除法后 $x'=nx/(-z)$、$y'=ny/(-z)$，正好是近平面投影的相似三角形关系。要保证近、远平面的 $z$ 在除法后不变：

$$
\begin{cases}
-nA+B=-n^2\\
-fA+B=-f^2
\end{cases}
\implies
A=n+f,\quad B=nf
$$

**与正交矩阵相乘。** 对称视锥下 $l=-r$、$b=-t$，并有 $t=n\tan(\text{fovY}/2)$、$r=t\cdot\text{aspect}$，于是

$$
P_{\text{GL}}=M_{\text{ortho}}M_{\text{persp}\to\text{ortho}}
=\begin{bmatrix}
\frac{1}{\text{aspect}\tan(\text{fovY}/2)} & 0 & 0 & 0\\
0 & \frac{1}{\tan(\text{fovY}/2)} & 0 & 0\\
0 & 0 & -\frac{f+n}{f-n} & -\frac{2fn}{f-n}\\
0 & 0 & -1 & 0
\end{bmatrix}
$$

检验：$z=-n$ 时 $z_{\text{clip}}=-n$、$w=n$，所以 $z_{\text{ndc}}=-1$；$z=-f$ 时 $z_{\text{clip}}=f$、$w=f$，所以 $z_{\text{ndc}}=+1$。

**Direct3D/Vulkan 的 $[0,1]$ 深度。** 只需要第三行把 $z=-n$ 映到 $0$、$z=-f$ 映到 $1$：

$$
P_{\text{VK/DX}}^{(3,4)}=
\begin{bmatrix}
0&0&-\frac{f}{f-n}&-\frac{fn}{f-n}\\
0&0&-1&0
\end{bmatrix}
$$

**Reversed-Z。** 令近平面映到 $1$、远平面映到 $0$：

$$
P_{\text{RevZ}}^{(3,4)}=
\begin{bmatrix}
0&0&\frac{n}{f-n}&\frac{fn}{f-n}\\
0&0&-1&0
\end{bmatrix}
$$

注意这里第三行给出的 NDC 深度落在 $[0,1]$。如果后端是传统 OpenGL 的 $[-1,1]$ 深度，除了改第三行，还要保证深度映射区间一致（例如使用 `glClipControl(GL_ZERO_TO_ONE)`，或把深度再映射到 $[-1,1]$ 并对深度测试/清屏值做对应调整）；OpenGL ES/WebGL 要确认是否可用 `EXT_clip_control`。**只改投影矩阵、不改深度测试函数和清屏值，是最常见的 Reversed-Z 翻车方式。**

</details>

---

## 非线性深度 Z 精度分布与 Reversed-Z

投影矩阵有一个反直觉的后果：**NDC 深度不是观察距离的线性函数，而是呈 `1/d` 形状剧烈弯曲**。以映射到 `[0, 1]` 的深度缓冲值 `D(d)` 为例（OpenGL 的 `0.5·z_ndc + 0.5` 与 Vulkan/DX 的 `[0,1]` 公式一致）：

$$
D(d)=\frac{f}{f-n}-\frac{fn}{(f-n)d}=\frac{f(d-n)}{d(f-n)}
$$

取常见参数 `n = 0.1`、`f = 100.0`，结果非常触目惊心：

| 观察距离 `d` | OpenGL `z_ndc ∈ [-1,1]` | 常规深度 `D ∈ [0,1]` | Reversed-Z `D_rev ∈ [0,1]` | 解读 |
| :--- | :--- | :--- | :--- | :--- |
| `0.1`（近平面） | `-1.000000` | `0.000000` | `1.000000` | 起点 |
| `0.2` | `+0.001001` | `0.500501` | `0.499499` | 仅 `0.1m` 区间吃掉 `50%` 深度值域 |
| `1.0` | `+0.801802` | `0.900901` | `0.099099` | 前 `1m` 吃掉 `90.1%` |
| `10.0` | `+0.981982` | `0.990991` | `0.009009` | `10m` 到 `100m` 只剩约 `0.9%` 值域 |
| `50.0` | `+0.997998` | `0.998999` | `0.001001` | 远处极度拥挤，容易 Z-fighting |
| `100.0`（远平面） | `+1.000000` | `1.000000` | `0.000000` | 终点 |

```svg
<!-- caption: 图 2-3：透视投影非线性深度 D(d) 随距离 d 的分布（n=0.1, f=100）——常规深度将 99% 值域挤在前 10% 距离，Reversed-Z 则让 1/d 弯曲与浮点近零高密度相互抵消 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <!-- 坐标系容器 -->
  <rect x="20" y="18" width="720" height="234" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="380" y="44" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">深度缓冲值 D(d) 曲线 (n = 0.1, f = 100.0，横轴为线性距离 d)</text>

  <!-- 网格线 -->
  <line x1="90" y1="70" x2="690" y2="70" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3"/>
  <line x1="90" y1="108" x2="690" y2="108" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3"/>
  <line x1="90" y1="145" x2="690" y2="145" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3"/>
  <line x1="90" y1="183" x2="690" y2="183" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="3 3"/>

  <!-- 坐标轴 -->
  <line x1="90" y1="220" x2="700" y2="220" stroke="var(--svg-ink)" stroke-width="1.6"/>
  <line x1="90" y1="220" x2="90" y2="62" stroke="var(--svg-ink)" stroke-width="1.6"/>

  <!-- Y 轴刻度 -->
  <text x="80" y="74" font-size="11" fill="var(--svg-muted)" text-anchor="end">1.00</text>
  <text x="80" y="112" font-size="11" fill="var(--svg-muted)" text-anchor="end">0.75</text>
  <text x="80" y="149" font-size="11" fill="var(--svg-muted)" text-anchor="end">0.50</text>
  <text x="80" y="187" font-size="11" fill="var(--svg-muted)" text-anchor="end">0.25</text>
  <text x="80" y="224" font-size="11" fill="var(--svg-muted)" text-anchor="end">0.00</text>

  <!-- X 轴刻度: d ∈ [0, 100] -> x = 90 + d * 6 -->
  <text x="90" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">0.1</text>
  <text x="150" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">10</text>
  <text x="240" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">25</text>
  <text x="390" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">50</text>
  <text x="540" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">75</text>
  <text x="690" y="238" font-size="11" fill="var(--svg-muted)" text-anchor="middle">100</text>
  <text x="390" y="250" font-size="11" fill="var(--svg-muted)" text-anchor="middle">视图距离 d = &#x2212;z</text>

  <!-- 常规深度曲线 (rose): y = 220 - D * 150 -->
  <!-- (0.1,0) -> (90.6,220); (0.2,0.5) -> (91.2,145); (0.5,0.8) -> (93,100); (1,0.90) -> (96,85); (2,0.95) -> (102,77.4); (5,0.98) -> (120,72.9); (10,0.991) -> (150,71.4); (50,0.999) -> (390,70.2); (100,1) -> (690,70) -->
  <polyline fill="none" stroke="var(--svg-rose)" stroke-width="2.6"
    points="90.6,220 91.2,145 93,100 96,85 102,77.4 120,72.9 150,71.4 240,70.5 390,70.2 690,70"/>

  <!-- Reversed-Z 曲线 (green): y = 220 - (1-D)*150 -->
  <polyline fill="none" stroke="var(--svg-green)" stroke-width="2.6"
    points="90.6,70 91.2,145 93,190 96,205 102,212.6 120,217.1 150,218.6 240,219.5 390,219.8 690,220"/>

  <!-- 强调 10m 处 Z-fighting 区域 -->
  <rect x="150" y="66" width="540" height="16" fill="var(--svg-rose-soft)" opacity="0.55"/>
  <text x="420" y="96" font-size="11" fill="var(--svg-rose)" text-anchor="middle">常规深度在 d&#x2208;[10,100] 仅剩 0.9% 值域 (float32 尾数极度稀疏)</text>

  <text x="420" y="206" font-size="11" fill="var(--svg-green)" text-anchor="middle">Reversed-Z 将远距离映射近 0 &#x2192; 精准对接 IEEE-754 浮点指数高密度区!</text>

  <!-- 图例 -->
  <line x1="510" y1="54" x2="536" y2="54" stroke="var(--svg-rose)" stroke-width="2.6"/>
  <text x="542" y="58" font-size="11" fill="var(--svg-ink)" text-anchor="start">Standard Z</text>
  <line x1="620" y1="54" x2="646" y2="54" stroke="var(--svg-green)" stroke-width="2.6"/>
  <text x="652" y="58" font-size="11" fill="var(--svg-ink)" text-anchor="start">Reversed-Z</text>
</svg>
```

**为什么会这样？** 因为透视除法让 `z_ndc` 正比于 `1/d`，近处一小段距离对应巨大的深度变化，远处一大段距离只对应极小的深度变化。**近平面设得越小，远处精度越差**（`n = 0.001` 比 `n = 0.1` 糟得多）。这也是“Z-fighting 为什么总在远处”“为什么把近平面从 0.001 调到 0.1 就缓解了”的根源。

**Reversed-Z 的思路**是反着来：把远平面映到 `0`、近平面映到 `1`，并使用 32 位浮点深度缓冲（如 `D32_SFLOAT`）。IEEE-754 浮点数在靠近 0 处指数档位更密，`[0.5, 1.0]` 与 `[2^-10, 2^-9]` 的刻度数量相同；把远距离映射到接近 0 的区域，恰好与 `1/d` 曲线“远处被压缩”的趋势相互抵消。配合 **深度测试改为 `GREATER` / `GREATER_OR_EQUAL`、清屏值设为 `0.0`**，深度的有效精度在大部分距离上更均匀；甚至可以设置无限远平面（见练习 4）。

Reversed-Z 不是“改一个矩阵就完事”，落地时要一起检查：

- 投影矩阵把 near 映到 1、far 映到 0；
- 深度测试函数改为 `GREATER`（或 `GREATER_OR_EQUAL`，视是否等值通过而定）；
- 深度清屏值为 `0.0`；
- 深度缓冲格式为浮点（通常 32F）；
- 若使用阴影贴图/自定义深度比较，所有相关的比较方向都要同步；
- 后处理、粒子、透明排序里显式比较深度的 Shader 也要改。

下面这段脚本能直接打印上表，并计算 24 位整数深度缓冲的最小可分辨距离：

```python
def z_ndc_gl(d, n, f):
    """OpenGL 常规投影的 z_ndc（d = -z_view 为正距离）"""
    return ((f + n) * d - 2 * f * n) / ((f - n) * d)

def depth_01(d, n, f):
    """映射到 [0,1] 的常规深度；Reversed-Z 下为 1 - depth_01"""
    return f * (d - n) / (d * (f - n))

def min_resolvable_delta(d, n, f, bits=24):
    """24 位整数深度在距离 d 处能分辨的最小物理距离增量"""
    dd_dd = f * n / ((f - n) * d * d)  # D(d) 对 d 的导数
    return (1.0 / ((1 << bits) - 1)) / dd_dd

n, f = 0.1, 100.0
print("   d      z_ndc       D_std      D_rev")
for d in (0.1, 0.2, 1.0, 10.0, 50.0, 100.0):
    val = depth_01(d, n, f)
    print(f"{d:5.1f}  {z_ndc_gl(d, n, f):+9.6f}  {val:9.6f}  {1.0 - val:9.6f}")

print("24-bit, n=0.1, f=1000:")
for d in (1.0, 10.0, 500.0):
    print(f"  d={d:>5g}m -> delta_d ~ {min_resolvable_delta(d, 0.1, 1000.0):.3g} m")
```

预期输出（数值与上表一致）：

```text
   d      z_ndc       D_std      D_rev
  0.1  -1.000000   0.000000   1.000000
  0.2  +0.001001   0.500501   0.499499
  1.0  +0.801802   0.900901   0.099099
 10.0  +0.981982   0.990991   0.009009
 50.0  +0.997998   0.998999   0.001001
100.0  +1.000000   1.000000   0.000000
24-bit, n=0.1, f=1000:
  d=    1m -> delta_d ~ 5.96e-07 m
  d=   10m -> delta_d ~ 5.96e-05 m
  d=  500m -> delta_d ~ 0.149 m
```

这张表还解释了为什么“24 位深度看起来很多”却仍然会在远距离打架：`500m` 处一个深度刻度已经对应约 `15cm` 的物理距离。换用 32F 深度 + Reversed-Z，或调整 `n/f`，往往比换模型、换渲染顺序更有效。

<details>
<summary>数学推导（可选看）：1/d 深度分布、导数与 Reversed-Z 的精度</summary>

**常规深度公式。** 令 $d=-z$。OpenGL 投影下：

$$
z_{\text{ndc}}=\frac{(f+n)d-2fn}{(f-n)d},\qquad
D=\frac{z_{\text{ndc}}+1}{2}=\frac{f(d-n)}{d(f-n)}
$$

**导数与可分辨距离。** 对 $d$ 求导：

$$
\frac{\mathrm{d}D}{\mathrm{d}d}=\frac{fn}{(f-n)d^2}
$$

24 位整数的深度步长为 $\Delta D=1/(2^{24}-1)\approx5.96\times10^{-8}$，对应物理距离：

$$
\Delta d\approx\frac{(f-n)d^2}{fn}\Delta D
$$

代入 $n=0.1$、$f=1000$，得 $(f-n)/(fn)\approx9.999$。于是 $d=1$ 时约 $6\times10^{-7}$ 米，$d=500$ 时约 $0.149$ 米。误差随距离平方增长，这是 $1/d$ 曲线的直接结果。

**Reversed-Z 的浮点密度。** 常规深度把远处的有效值挤在靠近 $1$ 的区间，而 32 位浮点数在 $[0.5,1]$ 的指数档位比 $[2^{-10},2^{-9}]$ 少得多；远处值需要很精细时，浮点尾数不够用。Reversed-Z 把远平面映到 $0$，远处深度落在浮点密度高的区间，因此“同样的物理距离差”在远处也能分到更多可表示值。

**无限远平面。** 令 $f\to\infty$。Reversed-Z 的第三行系数：

$$
\lim_{f\to\infty}\frac{n}{f-n}=0,\qquad
\lim_{f\to\infty}\frac{fn}{f-n}=n
$$

因此第三、四行化为

$$
P_{\text{RevZ},\infty}^{(3,4)}
=\begin{bmatrix}0&0&0&n\\0&0&-1&0\end{bmatrix}
$$

于是 $z_{\text{ndc}}=n/d$：近平面处为 1，距离趋于无穷时为 0。好处是再也不必权衡“远平面放 1km 还是 100km”，远处山脉和天空盒不会被误裁；但近平面仍然决定近处精度，不能无脑设成极小值。

</details>

---

## 完整可运行代码实现

下面的 Python 3 程序实现了四元数（含 SLERP 与退化处理）、Rodrigues 旋转、LookAt 视图矩阵、OpenGL 透视投影以及 4×4 矩阵向量乘，数值与本章手算结果对齐。把代码保存为 `cg_math.py`，后续排错和实战任务会直接导入它：

```python
import math
from dataclasses import dataclass


@dataclass(frozen=True)
class Vec3:
    x: float
    y: float
    z: float

    def __add__(self, o: "Vec3") -> "Vec3": return Vec3(self.x + o.x, self.y + o.y, self.z + o.z)
    def __sub__(self, o: "Vec3") -> "Vec3": return Vec3(self.x - o.x, self.y - o.y, self.z - o.z)
    def __mul__(self, s: float) -> "Vec3": return Vec3(self.x * s, self.y * s, self.z * s)
    def dot(self, o: "Vec3") -> float: return self.x * o.x + self.y * o.y + self.z * o.z
    def cross(self, o: "Vec3") -> "Vec3":
        return Vec3(self.y * o.z - self.z * o.y, self.z * o.x - self.x * o.z, self.x * o.y - self.y * o.x)
    def norm(self) -> float: return math.sqrt(self.dot(self))
    def normalized(self) -> "Vec3": return self * (1.0 / self.norm())


@dataclass(frozen=True)
class Quat:
    w: float
    x: float
    y: float
    z: float

    @staticmethod
    def from_axis_angle(axis: Vec3, rad: float) -> "Quat":
        k = axis.normalized()
        half = 0.5 * rad
        s = math.sin(half)
        return Quat(math.cos(half), k.x * s, k.y * s, k.z * s)

    def __mul__(self, o: "Quat") -> "Quat":
        return Quat(
            self.w * o.w - self.x * o.x - self.y * o.y - self.z * o.z,
            self.w * o.x + self.x * o.w + self.y * o.z - self.z * o.y,
            self.w * o.y - self.x * o.z + self.y * o.w + self.z * o.x,
            self.w * o.z + self.x * o.y - self.y * o.x + self.z * o.w,
        )

    def conj(self) -> "Quat": return Quat(self.w, -self.x, -self.y, -self.z)
    def dot(self, o: "Quat") -> float: return self.w * o.w + self.x * o.x + self.y * o.y + self.z * o.z
    def normalized(self) -> "Quat":
        inv = 1.0 / math.sqrt(self.dot(self))
        return Quat(self.w * inv, self.x * inv, self.y * inv, self.z * inv)

    def rotate(self, v: Vec3) -> Vec3:
        res = self * Quat(0.0, v.x, v.y, v.z) * self.conj()
        return Vec3(res.x, res.y, res.z)


def rodrigues_rotate(v: Vec3, axis: Vec3, rad: float) -> Vec3:
    k = axis.normalized()
    c, s = math.cos(rad), math.sin(rad)
    return v * c + k.cross(v) * s + k * (k.dot(v) * (1.0 - c))


def slerp(q1: Quat, q2: Quat, t: float) -> Quat:
    d = q1.dot(q2)
    if d < 0.0:
        q2 = Quat(-q2.w, -q2.x, -q2.y, -q2.z)
        d = -d
    if d > 0.9995:
        return Quat(
            q1.w + t * (q2.w - q1.w), q1.x + t * (q2.x - q1.x),
            q1.y + t * (q2.y - q1.y), q1.z + t * (q2.z - q1.z),
        ).normalized()
    omega = math.acos(max(-1.0, min(1.0, d)))
    sin_o = math.sin(omega)
    w1 = math.sin((1.0 - t) * omega) / sin_o
    w2 = math.sin(t * omega) / sin_o
    return Quat(
        w1 * q1.w + w2 * q2.w, w1 * q1.x + w2 * q2.x,
        w1 * q1.y + w2 * q2.y, w1 * q1.z + w2 * q2.z,
    )


def look_at(eye: Vec3, center: Vec3, up: Vec3) -> list[list[float]]:
    z = (eye - center).normalized()
    x = up.cross(z).normalized()
    y = z.cross(x)
    return [
        [x.x, x.y, x.z, -x.dot(eye)],
        [y.x, y.y, y.z, -y.dot(eye)],
        [z.x, z.y, z.z, -z.dot(eye)],
        [0.0, 0.0, 0.0, 1.0],
    ]


def perspective_gl(fov_deg: float, aspect: float, n: float, f: float) -> list[list[float]]:
    tan_h = math.tan(math.radians(fov_deg) * 0.5)
    return [
        [1.0 / (aspect * tan_h), 0.0, 0.0, 0.0],
        [0.0, 1.0 / tan_h, 0.0, 0.0],
        [0.0, 0.0, -(f + n) / (f - n), -(2.0 * f * n) / (f - n)],
        [0.0, 0.0, -1.0, 0.0],
    ]


def mul_mat4_vec4(m: list[list[float]], v: tuple[float, float, float, float]) -> tuple[float, ...]:
    return tuple(sum(m[r][c] * v[c] for c in range(4)) for r in range(4))


if __name__ == "__main__":
    # 1. Rodrigues 与四元数一致性校验
    axis, v = Vec3(0, 1, 1), Vec3(1, 0, 0)
    vr = rodrigues_rotate(v, axis, math.pi / 2)
    q = Quat.from_axis_angle(axis, math.pi / 2)
    vq = q.rotate(v)
    print(f"Rodrigues: ({vr.x:.4f}, {vr.y:.4f}, {vr.z:.4f})")
    print(f"Quat:      q=({q.w:.4f}, {q.x:.4f}, {q.y:.4f}, {q.z:.4f}) -> ({vq.x:.4f}, {vq.y:.4f}, {vq.z:.4f})")

    # 2. SLERP 0deg -> 120deg 绕 Y 轴
    qa = Quat(1, 0, 0, 0)
    qb = Quat.from_axis_angle(Vec3(0, 1, 0), math.radians(120))
    for t in (0.25, 0.5, 0.75):
        qt = slerp(qa, qb, t)
        deg = math.degrees(2.0 * math.acos(max(-1.0, min(1.0, qt.w))))
        print(f"SLERP t={t:.2f}: ({qt.w:.4f}, {qt.x:.4f}, {qt.y:.4f}, {qt.z:.4f}) angle={deg:.2f} deg")

    # 3. LookAt & OpenGL 透视投影样本点
    V = look_at(Vec3(3, 2, 5), Vec3(0, 0, 0), Vec3(0, 1, 0))
    print(f"LookAt eye mapped: {[round(c, 4) for c in mul_mat4_vec4(V, (3, 2, 5, 1))]}")
    P = perspective_gl(60.0, 16.0 / 9.0, 1.0, 101.0)
    clip = mul_mat4_vec4(P, (2.0, 1.0, -5.0, 1.0))
    ndc = tuple(c / clip[3] for c in clip[:3])
    print(f"Clip: {[round(c, 4) for c in clip]}  NDC: {[round(c, 4) for c in ndc]}")
```

预期输出：

```text
Rodrigues: (0.0000, 0.7071, -0.7071)
Quat:      q=(0.7071, 0.0000, 0.5000, 0.5000) -> (0.0000, 0.7071, -0.7071)
SLERP t=0.25: (0.9659, 0.0000, 0.2588, 0.0000) angle=30.00 deg
SLERP t=0.50: (0.8660, 0.0000, 0.5000, 0.0000) angle=60.00 deg
SLERP t=0.75: (0.7071, 0.0000, 0.7071, 0.0000) angle=90.00 deg
LookAt eye mapped: [0.0, 0.0, 0.0, 1.0]
Clip: [1.9486, 1.7321, 3.08, 5.0]  NDC: [0.3897, 0.3464, 0.616]
```

几个可核对的点：`Rodrigues` 与 `Quat` 的输出一致；SLERP 在 `t = 0.25/0.5/0.75` 时给出 `30°/60°/90°`，角度线性变化；`LookAt` 把 `eye` 精确映到 `(0, 0, 0, 1)`；测试点的 `w_clip = 5`，NDC 深度 `0.616` 在 `[-1, 1]` 内。若输出与这里不同，先查 `math.radians` 是否漏写、矩阵行列顺序是否弄反、四元数分量顺序是否写成了 `(x, y, z, w)`。

---

## 面试高频与速查

**Q：齐次坐标的 `w` 是什么？为什么点补 1、向量补 0？**
A：`w` 是齐次坐标的缩放分量，`(x, y, z, w)` 表示三维点 `(x/w, y/w, z/w)`。点需要被平移影响，所以补 1，让矩阵最后一列的平移项生效；向量表示方向，不应被平移影响，所以补 0。投影后再除以 `w`，就得到透视除法后的坐标。

**Q：为什么模型矩阵顺序是 `T · R · S`？行向量和列向量怎么换？**
A：先在局部空间缩放形状，再原地旋转朝向，最后搬到世界位置；如果先平移再旋转，物体会绕世界原点公转。列向量约定下是 `T · R · S`，行向量约定下矩阵转置、顺序反过来写。内存里的行主序/列主序又是存储问题，不要和乘法方向混为一谈。

**Q：万向锁是什么？四元数为什么没有万向锁？**
A：欧拉角在某次旋转接近 `±90°` 时，另外两个轴的旋转效果塌缩成同一个组合，丢失一个自由度；表现为不同角度组合得到同一姿态。四元数用四个数在单位超球面上表示旋转，不存在这种参数化奇点；但用四元数转欧拉角、或对欧拉角做约束时仍可能遇到相关问题。

**Q：`q` 和 `-q` 表示同一个旋转，为什么 SLERP 还要处理点积符号？**
A：它们是四元数双倍覆盖的两端，旋转结果相同，但在四维超球面上是对径点。若 `q1·q2 < 0`，直接插值会走超过 180° 的长弧；翻转 `q2` 可以走短弧。注意翻转不改变姿态，只改变插值路径。

**Q：为什么四元数旋转是 `q v q*` 且构造时用半角？**
A：向量嵌入为纯虚四元数后，夹在 `q` 和 `q*` 之间相当于在垂直平面内乘了两次旋转，实际转角是构造角的两倍；所以构造时存 `θ/2`，最终得到 `θ`。推导结果与 Rodrigues 公式完全一致。

**Q：LookAt 矩阵为什么是转置？怎么快速验证？**
A：由相机右、上、后三个轴拼成的矩阵把相机局部坐标映到世界；世界到相机是它的逆。正交基矩阵的逆等于转置，所以旋转部分直接转置。验证：把 `eye` 乘进去必须得到 `(0, 0, 0, 1)`。

**Q：透视矩阵第 4 行为什么是 `(0, 0, -1, 0)`？**
A：它让 `w_clip = -z_view`，即观察距离。可见点在相机前方 `z < 0`，所以 `w_clip > 0`；除以 `w` 后，`x`、`y` 按 `1/距离` 缩小，实现近大远小。若把近远平面或符号搞错，会出现画面翻转、物体被裁掉或 `w` 为负。

**Q：为什么深度值非线性？怎么选 `n/f`？**
A：透视除法后 `z_ndc ∝ 1/d`，近处一大段距离对应大深度变化，远处一大段距离只对应极小变化。`n` 越小远处越挤，`f` 越大远处越挤。实践上尽量增大 `n`、收紧 `f`；开放世界优先考虑 32F + Reversed-Z；用 24 位整数深度时尤其要控制 `f/n` 比值。

**Q：Reversed-Z 要改哪些东西？最容易漏什么？**
A：投影矩阵（near→1、far→0）、深度测试函数（`GREATER`/`GREATER_OR_EQUAL`）、清屏值（0.0）、浮点深度缓冲；另外所有手写深度比较的 Shader、阴影/后处理 pass 都要同步。最容易漏的是测试函数和清屏值，表现为全黑或全穿。

**Q：拿到一个引擎/库，怎么确认它的矩阵约定？**
A：三件事：列向量还是行向量（`v' = M v` 还是 `v' = v M`）；矩阵在内存里是列主序还是行主序；相机看 `-Z` 还是 `+Z`、NDC 深度是 `[-1,1]` 还是 `[0,1]`。用单位测试点跑一遍：`eye → 原点`、近平面 → NDC 近端、`x` 轴正向 → 屏幕右侧。

**一句话记住：**

- `w` 让平移变成乘法：点补 1、向量补 0，投影后除以 `w`。
- 列向量右乘、先缩放后旋转再平移：`T · R · S`。
- 四元数：单位化、半角构造、`q` 与 `-q` 同旋转、SLERP 先判点积走短弧。
- LookAt 是“平移后转置”`RᵀT(-eye)`；用 `eye → (0,0,0)` 验算。
- 深度是 `1/d` 曲线：近处精度过剩、远处精度崩溃；Reversed-Z 要连测试函数和清屏值一起换。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 物体绕世界原点公转，或被斜向拉扁 | 矩阵乘法顺序写反（写成 `S·R·T`），或混淆行/列向量与左右乘 | 列向量右乘坚持 `T·R·S`；上传 GPU 前确认列主序/行主序；用单位点打印结果核对 |
| 角色切换动画时突然原地转 360° | 两单位四元数点积为负，SLERP 走了超球面远弧 | 插值前 `if (q1·q2 < 0) q2 = -q2`，并把点积取反；翻转不改变旋转语义 |
| 连续旋转后模型慢慢膨胀/缩小 | 多次四元数乘法/插值累积漂移，`|q| ≠ 1` | 每帧或定期 `normalize`；SLERP 输出也归一化；不要在未归一化的四元数上做 `q v q*` |
| 远景墙壁与贴花剧烈闪烁（Z-fighting） | 近平面太小、远平面太大，常规深度在远处坍缩 | 增大 `n`、收紧 `f`；贴花用 polygon offset/深度偏移；现代引擎用 32F + Reversed-Z |
| 透视投影后物体上下左右全反，或全被裁掉 | 正数 `n/f` 与视图空间负 `z` 混用，`w_clip` 为负；或深度范围约定不一致 | 确认视图沿 `-Z`、第 4 行为 `(0,0,-1,0)`；检查 `near/far` 传入形式；打印 `w_clip` 与 NDC |
| 接入 Reversed-Z 后画面全黑或全穿 | 只改了投影矩阵，深度测试仍是 `LESS`、清屏仍是 `1.0` | 同步改 `GREATER`、清屏 `0.0`、浮点深度缓冲；阴影/后处理中的手写比较一起改 |
| 相机垂直俯视/仰视时画面消失 | `up` 与视线共线，`up × z` 退化为零向量，基向量无法归一化 | 检测 `|dot(forward, up)| > 0.999` 时切换备用 up；对 `eye == center` 直接报错 |
| 模型导入后翻转/左右镜像，或“正面”判断反了 | 源资产与引擎手性不同，或 `lookAt` / 投影沿用了另一套约定 | 导入层统一做手性转换；核对 `eye`、`center`、`up` 顺序与轴方向；用测试模型验证 |
| 交互旋转手感发飘、有抖动 | 直接对欧拉角做插值/累积；或四元数未归一化、SLERP 阈值处理不当 | 姿态存储用四元数，展示层再转欧拉角；SLERP 处理点积符号与 `0.9995` 退化回退 |

### 排错命令与定位步骤

**第 1 步：先做“相机 / 近远平面”最小复现。** 把本章代码保存为 `cg_math.py` 后运行下面的检查。只要 `eye` 不到原点、或近/远平面不到 `-1/+1`，问题就在 View/Projection 约定，而不是模型或光照：

```python
from cg_math import Vec3, look_at, perspective_gl, mul_mat4_vec4

V = look_at(Vec3(3, 2, 5), Vec3(0, 0, 0), Vec3(0, 1, 0))
print("eye ->", [round(c, 4) for c in mul_mat4_vec4(V, (3, 2, 5, 1))])  # [0.0, 0.0, 0.0, 1.0]

P = perspective_gl(60.0, 16.0 / 9.0, 1.0, 101.0)
for z, name in [(-1.0, "near"), (-5.0, "mid"), (-101.0, "far")]:
    clip = mul_mat4_vec4(P, (0.0, 0.0, z, 1.0))
    print(f"{name:>4}: w={clip[3]:.2f}, z_ndc={clip[2] / clip[3]:+.4f}")
# near: w=1.00, z_ndc=-1.0000
# mid:  w=5.00, z_ndc=+0.6160
# far:  w=101.00, z_ndc=+1.0000
```

**第 2 步：怀疑 Reversed-Z 状态不一致时，搜深度状态与清屏值。** 这是“全黑/全穿”的高频原因：

```bash
# 查深度比较函数与清屏值；确认它们与投影矩阵使用同一套约定
rg -n "depthFunc|DepthFunc|DepthCompare|GL_LESS|GL_GREATER|GREATER_OR_EQUAL" src
rg -n "clearDepth|ClearDepth|depthClear|clearValue|DepthStencilAttachment" src
rg -n "reversed|Reversed|REVERSE_Z|D32_SFLOAT|Depth32Float" src
```

若投影是 Reversed-Z，而搜索结果还是 `LESS` / 清屏 `1.0`，先别调模型；把该 pass 的深度状态统一改掉。注意只改需要 Reversed-Z 的 pass，阴影贴图或自定义深度预通道可能有自己的约定。

**第 3 步：怀疑模型矩阵顺序时，用探针点打印。** 取模型局部空间里一个不对称的点（如 `(2, 0, 0)`），分别用“正确顺序”和“可疑顺序”乘一遍，和屏幕上的实际位置对照。上面的 TRS 小实验就是最小复现；实际项目里把打印放在节点更新之后、上传 GPU 之前。

**第 4 步：检查四元数状态。** 在动画/相机插值处打印 `dot(q, q)` 与单次 SLERP 前后的点积：

```python
import math
from cg_math import Quat, Vec3

# 在动画/相机插值处构造两个四元数，打印模长与点积
q1 = Quat(1, 0, 0, 0)  # 单位旋转
q2 = Quat.from_axis_angle(Vec3(0, 1, 0), math.radians(60))
d = q1.dot(q2)
print("dot(q1,q2)=", round(d, 4), "|q1|^2=", round(q1.dot(q1), 4), "|q2|^2=", round(q2.dot(q2), 4))
# 预期：dot(q1,q2)= 0.866 |q1|^2= 1 |q2|^2= 1.0
# 若实际 d < 0，确认 slerp 内已翻转 q2 走最短弧；若 d > 0.9995，确认走了 NLERP 分支
# 若 |q|^2 明显偏离 1，说明连续乘法累积漂移，需要重新归一化
```

**第 5 步：用渲染调试器抓一帧。** 在 RenderDoc（Windows/Linux，支持 D3D11/12、Vulkan、OpenGL）或浏览器 WebGL Inspector 里看顶点着色器输出的 `gl_Position`：`w` 是否为负、NDC 是否落在合理范围、相机位置是否在预期一侧。这比只盯着最终画面猜快得多；如果你用移动端 GPU，还可以用厂商工具查看 tile 的深度/覆盖统计。

### 工程实践建议

- **把约定写死并测试**：相机看 `-Z` 还是 `+Z`、深度范围是 `[-1,1]` 还是 `[0,1]`、矩阵列主序还是行主序、四元数分量顺序。做成 `CONVENTIONS.md` 和一组最小单测，比口口相传可靠。
- **相机参数集中管理**：`fovY`、`aspect`、`near`、`far` 不要散落在渲染代码里；`near` 尽量大、`far` 尽量小。每帧或每次 resize 后检查 `aspect` 与视口一致。
- **优先使用成熟库但有验证意识**：GLM、Eigen、three.js、引擎内置数学库比手写可靠；但跨引擎传递矩阵/四元数时，先做一次 `eye → 原点`、`near/far → NDC`、`点 → 屏幕` 的黄金测试。
- **对插值边界做单测**：`q1·q2 < 0`、`q1 ≈ q2`、`q1 ≈ -q2`、连续 1000 次相乘后的模长；这些边界比“正常旋转”更容易出线上问题。
- **深度策略按平台选**：优先 32F + Reversed-Z；不支持时用 24 位整数并收紧 `n/f`；阴影贴图单独评估深度偏移与分辨率，不要和主相机的深度策略混为一谈。
- **矩阵打印要带标签**：调试时输出 `M_model`、`V`、`P`、`MVP`、`clip`、`ndc` 六个阶段，比只打印最终 `gl_Position` 更容易定位是哪一段出了问题。

---

## 实战小任务

**任务：写一个 MVP 与深度精度体检器（约 25 分钟）**

**目标**：复用 `cg_math.py`，验证 LookAt、透视投影、近远平面映射和深度分辨率，最终输出一份可直接用于项目自检的 PASS/FAIL 报告。

**步骤**：

1. 把本章“完整可运行代码实现”整段保存为 `cg_math.py`，确认它可以直接运行并得到与预期一致的输出。
2. 新建 `mvp_check.py`，写入以下代码并执行：

```python
from cg_math import Vec3, look_at, perspective_gl, mul_mat4_vec4

eye, center, up = Vec3(3, 2, 5), Vec3(0, 0, 0), Vec3(0, 1, 0)
V = look_at(eye, center, up)
P = perspective_gl(60.0, 16.0 / 9.0, 1.0, 101.0)

# 1) eye 必须在视图空间落到原点
eye_v = mul_mat4_vec4(V, (eye.x, eye.y, eye.z, 1.0))
print("eye ->", [round(c, 4) for c in eye_v])

# 2) 视图空间测试点 (x=2, y=1, z=-5)：只做 Projection，打印 clip 与 NDC
clip = mul_mat4_vec4(P, (2.0, 1.0, -5.0, 1.0))
ndc = [clip[i] / clip[3] for i in range(3)]
print("clip =", [round(c, 4) for c in clip], "ndc =", [round(c, 4) for c in ndc])

# 3) 近/远平面：视图空间 (0,0,-n) 与 (0,0,-f)
for z, label in [(-1.0, "near"), (-101.0, "far")]:
    c = mul_mat4_vec4(P, (0.0, 0.0, z, 1.0))
    print(f"{label}: w={c[3]:.1f}, z_ndc={c[2] / c[3]:+.4f}")

# 4) 24 位整数深度、n=0.1、f=1000 的最小可分辨物理距离
def min_resolvable_delta(d, n=0.1, f=1000.0, bits=24):
    dd_dd = f * n / ((f - n) * d * d)
    return (1.0 / ((1 << bits) - 1)) / dd_dd

for d in (1.0, 10.0, 500.0):
    print(f"d={d:>5g}m -> ~{min_resolvable_delta(d):.3g} m")

# 5) 验收断言
ok = (abs(eye_v[0]) < 1e-9 and abs(eye_v[1]) < 1e-9 and abs(eye_v[2]) < 1e-9
      and abs(ndc[0] - 0.3897) < 1e-3 and abs(ndc[1] - 0.3464) < 1e-3
      and abs(ndc[2] - 0.6160) < 1e-3)
print("MVP CHECK:", "PASS" if ok else "FAIL")
```

3. 运行：

```bash
python mvp_check.py
```

**预期输出**：

```text
eye -> [0.0, 0.0, 0.0, 1.0]
clip = [1.9486, 1.7321, 3.08, 5.0] ndc = [0.3897, 0.3464, 0.616]
near: w=1.0, z_ndc=-1.0000
far: w=101.0, z_ndc=+1.0000
d=    1m -> ~5.96e-07 m
d=   10m -> ~5.96e-05 m
d=  500m -> ~0.149 m
MVP CHECK: PASS
```

**验收标准**：

- `eye -> [0,0,0,1]`；测试点 clip 的 `w = 5.0` 为正，NDC 与预期在 `1e-3` 内一致。
- `near` 的 `w = 1.0`、`z_ndc = -1`，`far` 的 `w = 101.0`、`z_ndc = +1`；这说明 `n/f` 映射与 `w_clip` 约定正确。
- 深度分辨率输出随距离平方增长，`500m` 处约 `0.149m`，与“24 位也不够用”的结论一致。
- 最后打印 `MVP CHECK: PASS`；若把 `look_at` 的 `up × z` 改成 `z × up` 或把 `n/f` 传反，至少有一项断言失败并输出可解释的差异。

**可选扩展**：

- 增加 `perspective_vk(fov, aspect, n, f)`，验证 near→0、far→1；再实现 Reversed-Z 行，验证 near→1、far→0。
- 把 `look_at` 的 `eye` 换成 `center`，解释输出为何是 `(-eye)` 经旋转后的结果。
- 用 `n = 0.001` 与 `n = 0.1` 各跑一遍深度分辨率，保存两组数值并观察差距。
- 把 `mul_mat4_vec4` 换成行向量写法，验证转置 + 反序后结果一致。

---

## 本章小结

- **齐次坐标**：`w = 1` 是点、`w = 0` 是向量；4×4 矩阵把平移变成乘法，使层级变换可预乘。投影后除以 `w` 得到 NDC，这是“近大远小”的来源。
- **TRS 顺序**：列向量约定下 `T · R · S`，先缩放、再旋转、最后平移；绕非原点旋转用三明治 `T(C) R T(-C)`。行向量/列主序是另外两件事，别混。
- **旋转**：Rodrigues 给出轴角公式；欧拉角在中间角 `±90°` 处万向锁；四元数用半角、`q v q*`、`q/-q` 双倍覆盖，SLERP 处理最短弧和 `0.9995` 退化。
- **相机与投影**：LookAt 是正交基转置加反向平移，`eye` 必须映到原点；透视矩阵第 4 行给出 `w_clip = -z`，近远平面约束确定第三行，深度范围 `[-1,1]` 与 `[0,1]` 要显式统一。
- **深度与 Reversed-Z**：`D(d)` 是 `1/d` 曲线，远处精度按距离平方恶化；Reversed-Z 用 32F 把远处映射到浮点密集区，但要同步改测试函数、清屏值、手写深度比较。
- **遇到问题先查哪里**：相机不显示 → “排错第 1 步”的 eye/near/far 断言；全黑/全穿 → 深度状态；模型公转/拉扁 → TRS 顺序；翻转/镜像 → 手性与 LookAt 约定；旋转抖动 → 四元数归一化与 SLERP 边界。

下一章，顶点将进入裁剪空间。我们会接手这根接力棒，处理**齐次裁剪、透视除法、Bresenham、Edge Function 光栅化、`1/z` 透视矫正插值与 MSAA/FXAA**，并亲手写一个输出 PPM 图像的迷你软件光栅化器。

---

## 动手练习与思考题

**练习 1（矩阵顺序与手算）**：点 `P = (2, 0, 0, 1)`，先绕 Z 轴逆时针旋转 90°，再沿 X 轴平移 3 个单位。分别算出“先旋转再平移”和“先平移再旋转”的结果，并说明哪一个对应 `T(3,0,0) · Rz(90°)`。

<details>
<summary>参考答案与解题思路</summary>

1. 先旋转再平移，对应 `T(3,0,0) · Rz(90°)`：
   - `Rz(90°)(2,0,0,1) = (0,2,0,1)`；
   - `T(3,0,0)(0,2,0,1) = (3,2,0,1)`。
2. 先平移再旋转，对应 `Rz(90°) · T(3,0,0)`：
   - `T(3,0,0)(2,0,0,1) = (5,0,0,1)`；
   - `Rz(90°)(5,0,0,1) = (0,5,0,1)`。

两种结果不同，说明矩阵乘法不可交换。`T · R` 读作“先做右边的 `R`，再做左边的 `T`”。

</details>

**练习 2（四元数组合）**：分别绕 X 轴、Y 轴旋转 90° 的四元数 `qx`、`qy` 是什么？计算先绕 X 再绕 Y 的组合四元数 `q = qy · qx`，并用它作用到向量 `(0, 1, 0)` 验证结果。

<details>
<summary>参考答案与解题思路</summary>

半角为 45°，记 `s = √2/2`：

$$
q_x=(s,s,0,0),\qquad q_y=(s,0,s,0)
$$

按四元数乘法（注意 `j·i = -k`）展开：

$$
q=q_yq_x=\left(\frac{1}{2},\frac{1}{2},\frac{1}{2},-\frac{1}{2}\right)
$$

直觉校验：`(0,1,0)` 先绕 `+X` 转 90° 到 `(0,0,1)`，再绕 `+Y` 转 90° 到 `(1,0,0)`。

用四元数验算：先算 `q(0,0,1,0)`（把 `(0,1,0)` 旋转后得到 `(0,0,1)` 的纯虚四元数），再右乘 `q* = (1/2, -1/2, -1/2, 1/2)`。实部为 `-1/4+1/4+1/4-1/4=0`，虚部为 `(1,0,0)`，与直觉一致。

</details>

**练习 3（深度分辨率定量估算）**：使用 24 位无符号整数深度缓冲（`UNORM24`，约 `1.677×10^7` 个刻度），OpenGL 常规投影 `n=0.1`、`f=1000`。用导数估算在 `d=1m` 与 `d=500m` 处，相邻深度刻度能分辨的最小物理距离各是多少？

<details>
<summary>参考答案与解题思路</summary>

常规深度：

$$
D(d)=\frac{f}{f-n}-\frac{fn}{(f-n)d}
$$

对 `d` 求导：

$$
\frac{\mathrm{d}D}{\mathrm{d}d}=\frac{fn}{(f-n)d^2}
$$

深度步长 `ΔD = 1/(2^24 - 1) ≈ 5.96×10^-8`，故

$$
\Delta d\approx\frac{(f-n)d^2}{fn}\Delta D
$$

代入 `n=0.1`、`f=1000`，得 `(f-n)/(fn) ≈ 9.999`：

- `d=1m`：`Δd ≈ 9.999 × 1 × 5.96×10^-8 ≈ 5.96×10^-7 m`（约 0.6 微米，精度过剩）。
- `d=500m`：`Δd ≈ 9.999 × 250000 × 5.96×10^-8 ≈ 0.149 m`（约 15 厘米；远处两层间距小于这个值就会闪烁）。

这也说明“把近平面从 0.001 提高到 0.1”能显著改善远处精度。

</details>

**练习 4（无限远平面的 Reversed-Z）**：当 `f → +∞` 时，化简 Reversed-Z 投影矩阵的第三、四行，说明开放世界渲染中它有什么优势，并检验近平面 `z=-n` 与无穷远处的映射值。

<details>
<summary>参考答案与解题思路</summary>

Reversed-Z 的第三、四行（`[0,1]` 深度）为

$$
P_{\text{RevZ}}^{(3,4)}
=\begin{bmatrix}0&0&\frac{n}{f-n}&\frac{fn}{f-n}\\0&0&-1&0\end{bmatrix}
$$

令 `f → ∞`：

$$
\lim_{f\to\infty}\frac{n}{f-n}=0,\qquad
\lim_{f\to\infty}\frac{fn}{f-n}=n
$$

所以

$$
P_{\text{RevZ},\infty}^{(3,4)}
=\begin{bmatrix}0&0&0&n\\0&0&-1&0\end{bmatrix}
$$

此时 `z_ndc = n / (-z) = n/d`。检验：`z=-n` 时 `z_ndc=1`；`z→-∞` 时 `z_ndc→0`。优势是无需在“远平面放 1km 还是 100km”之间反复权衡，远处山脉、天空盒不会被误裁；但近平面仍然决定近处精度，不能无脑设成极小值。

</details>

