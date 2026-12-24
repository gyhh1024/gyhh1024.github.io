---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 5
series_title: 计算机图形学
tags: [计算机图形学, PBR, 光线追踪, 渲染]
title: 计算机图形学 05 · 局部光照、法线变换与切线空间
summary: 从光照公式到可落地的着色器：搞定 Blinn-Phong、法线矩阵、TBN 与阴影偏移。附可运行 Python 验证、排错清单与面试题；学完能定位高光错位、法线贴图反向和阴影条纹。
---

## 本章目标与前置知识

前四章解决了“像素是否可见、落在屏幕何处、被谁遮挡、纹理怎样采样”，但片元颜色仍是一个待定的未知数。本章回答渲染的核心问题：**给定表面法线、光源方向与观察方向，这个点向相机方向反射多少光？** 我们以 Lambert 余弦定律和 Phong / Blinn-Phong 为起点，并处理三个反复出现的工程难题：非均匀缩放后的法线变换、Gouraud 与 Phong 的着色频率差异、以及切线空间法线贴图与阴影贴图的偏置成因。

这一章不要求你成为图形算法工程师，但它是“把画面调对”的分水岭：同样一行 `pow(max(dot(N,H),0.0), 32.0)`，参数、空间、归一化、门控任何一处错了，画面就会以高光错位、凹凸反向、阴影条纹的形式报复你。下面的推导全部折叠在可展开块里，主流程先给结论、代码和排错方法；想深究时再点开。

学完本章后，你应当能够：

1. 写出可运行的 Blinn-Phong 片元着色器，并解释漫反射、高光、环境光各自来自哪个几何量。
2. 在模型包含非均匀缩放、剪切或镜像时选对法线变换，能验证“变换后法线与切线仍正交”。
3. 判断一个场景该用逐顶点还是逐片元着色，并能定位高光丢失、高光闪烁与 Mach 带。
4. 从位置与 UV 推出 TBN，正确处理手性、绿色通道约定与法线贴图的线性色彩空间。
5. 说清阴影贴图两趟流程，按 texel 世界尺寸与入射角估算 bias，区分 acne 与 peter-panning。
6. 面试被问“法线矩阵为什么是逆转置”“Blinn-Phong 和 Phong 差几倍”“阴影为什么会浮”时，能画出数量级或写出代码。

前置知识：第 1 章的反射向量与点积投影、第 2 章的模型矩阵、第 3 章的透视矫正插值、第 4 章的纹理采样。

---

## 程序员视角：这章用在哪

**只要你写实时 3D，这章就是每天的活。** 游戏客户端、引擎工具链、数字孪生、车载 HMI、AR/VR、三维可视化，渲染问题最后都会落到“这个像素的 N、L、V 怎么算、在哪个空间算、有没有归一化”。Unity 的 URP/HDRP、Unreal、Godot、three.js、Filament 这些技术栈把光照模型封装得很好，但美术交来的法线贴图反向、模型导进引擎后高光歪掉、阴影出现条纹，仍然要你回到本章的公式和矩阵约定上排查。常见的交付物不是论文，而是一个能复现、能截图对比、能在真机上跑 60 帧的 shader 和一组调试开关。

**不投图形岗，也会撞见同一批概念。** 点云与摄影测量（PCL、Open3D）要估计法线、做坐标变换和可见性判断；计算机视觉与 NeRF/Gaussian Splatting 的基线里，Phong/Blinn-Phong 是绕不开的“经验光照”；做 shader 滤镜、视频特效或 GPU 计算的同学，同样要处理纹理的 sRGB/线性、法线编码和阈值比较。背后的通用能力是：**分清方向量与位置量、分清数据与颜色、用数量级估算数值稳定性**——这些在任何工程岗位都不浪费。

**面试怎么考、哪些可以跳过。** 图形岗一面高频题包括：法线矩阵为什么用逆转置、Blinn-Phong 与 Phong 的指数关系、Gouraud 与 Phong 着色的区别、法线贴图为什么偏蓝、shadow acne 与 peter-panning 怎么调、TBN 手性怎么定。面试官通常不要求你背出叉积恒等式的三重积证明；把三种推导里的任意一种讲顺、能构造一个非均匀缩放反例，就足够。推导细节可以先跳过，但**结论、代码写法和失效场景**必须形成肌肉记忆。

- **实时 3D / 游戏客户端**：材质 shader、光照模型、阴影、法线贴图，是渲染岗 JD 里出现频率最高的技能组。
- **数字孪生 / AR / 车载与嵌入式 HMI**：GPU 预算紧，往往要在“逐顶点还是逐片元”“几级阴影级联”“是否开 normal offset”之间做取舍。
- **点云 / 视觉 / 摄影测量**：法线估计、刚体/仿射变换、遮挡比较，与本章的数学结构同源。
- **离线渲染 / 影视 / CAD**：法线与 TBN 的数据管线、OpenGL 与 DirectX 的约定差异、贴图色彩空间，直接影响资产正确性。
- **学习策略**：先把主流程的代码跑通，能改参数看现象；面试前把折叠块里的证明各看一遍；真正做项目时，按“常见坑”表和排错步骤走。

---

## 局部光照：Lambert、Phong 与 Blinn-Phong

光照模型可以先粗暴地记成一行：**出射 = 环境 + 漫反射 + 高光**。环境项模拟多次反弹的兜底亮度；漫反射是光打进表面再均匀散出的部分；高光是表面近乎镜面反射的那部分。工程上先用 Lambert 余弦定律决定“表面接收到多少光”：

$$
E = E_\perp \max(0, \mathbf{n}\cdot\mathbf{l})
$$

这个 `max` 不是可选项：法线与光方向夹角超过 90° 时背面不该被照亮；而把“表面指向光源”误写成“光源指向表面”，余弦会整体反号，背光面反而亮起来，是新手最常见的一类 bug。漫反射辐射率再乘一个 `rho / pi`，其中 `rho` 是反照率，`pi` 来自半球积分，不是拍脑袋的系数（推导在折叠块里）。

高光有两种写法。**Phong** 先算反射向量 `r`，再用 `dot(r, v)` 的幂；**Blinn-Phong** 不构造 `r`，直接取光方向与视线方向的角平分线（半程向量）`h`，用 `dot(n, h)` 的幂。半程向量的几何含义很值钱：能把这个方向的光反射到相机的那块微表面，其法线恰好是 `h`，所以高光强度本质上是在问“有多少微表面法线朝向 `h`”——这句话直接通向第 8 章的法线分布函数 `D(h)`。Blinn 省一次反射向量的构造，数值也更稳，但视点远离光源方向时高光形状比 Phong 略宽；更关键的是，**同样的高光宽度下 Blinn 的指数约为 Phong 的 4 倍**，从 Phong 参数迁移到 Blinn 参数必须重新标定，否则高光不是没了就是炸开。

下面这段 GLSL 是一个可用的单光源 Blinn-Phong 核心，注意三个工程细节：插值后的法线要重新归一化；`h` 长度接近 0 时防除零；镜面项要同时被 `n·l` 与 `n·v` 门控，否则背光面也会冒高光。

```glsl
// fragment：Blinn-Phong 单光源，世界空间（GLSL ES 3.0 风格）
vec3 N = normalize(vNormal);                  // 插值后必须重新归一化
vec3 L = normalize(uLightDir);                // 表面 -> 光源
vec3 V = normalize(uCamPos - vWorldPos);      // 表面 -> 相机
vec3 H = L + V;
float hLen = length(H);
H = hLen > 1e-5 ? H / hLen : N;               // 正对背光时防止 0/0
float ndl = max(dot(N, L), 0.0);
vec3 diffuse = uKd * uLightColor * ndl;
float ndh = max(dot(N, H), 0.0);
vec3 spec = (ndl > 0.0 && dot(N, V) > 0.0)
    ? uKs * uLightColor * pow(ndh, uShininess)
    : vec3(0.0);
vec3 color = uAmbient + diffuse + spec;       // 再乘阴影可见性
fragColor = vec4(color, 1.0);
```

> [!TIP]
> 调高光时先做一次“单通道体检”：把 `fragColor` 临时换成 `vec3(ndl)`，应看到平滑的余弦渐变；换成 `vec3(pow(ndh, uShininess))`，应只在高光点附近出现亮斑。两个通道都正常，再叠加成完整光照，定位效率比盯着最终画面猜高得多。

<details>
<summary>数学推导（可选看）：Lambert 投影面积、Phong 与 Blinn-Phong 公式，以及 4 倍指数的来历</summary>

#### Lambert 余弦定律的投影面积推导

设表面上一点 $P$ 处的微元面积为 $dA$，单位外法线为 $\hat{\mathbf{n}}$；光源方向取从表面指向光源的单位向量 $\hat{\mathbf{l}}$。两者夹角 $\theta \in [0,\pi]$ 就是入射角，满足 $\cos\theta = \hat{\mathbf{n}}\cdot\hat{\mathbf{l}}$。

一束携带辐射通量 $\Phi$ 的平行光，其垂直于传播方向的截面积为 $dA_\perp$；斜着落在表面上时，覆盖面积被摊开为 $dA = dA_\perp/\cos\theta$。同一份能量分摊到更大的面积，单位面积接收的功率——辐照度 $E$——便按余弦衰减：

$$
E = \frac{\Phi}{dA} = \frac{\Phi}{dA_\perp}\cos\theta = E_\perp \cos\theta = E_\perp \max(0, \hat{\mathbf{n}}\cdot\hat{\mathbf{l}})
$$

$\max(0,\cdot)$ 不可省略：当 $\hat{\mathbf{n}}\cdot\hat{\mathbf{l}} < 0$ 时光线来自背面，不产生照明。注意方向约定：若误把 $\hat{\mathbf{l}}$ 写成“从光源指向表面”，余弦会整体反号，背面反而被照亮。

**为什么漫反射还要除以 $\pi$？** 理想漫反射表面（Lambertian）把入射能量向半球均匀散射，出射辐射率与观察方向无关。设反照率为 $\rho$，半球出射功率为 $\rho E\,dA$，而辐射率在半球上的积分为 $\int_{H^2} L_d \cos\theta\,d\omega = \pi L_d$。令两者相等，得到

$$
L_d = \frac{\rho}{\pi}E = \frac{\rho}{\pi}E_\perp \max(0, \hat{\mathbf{n}}\cdot\hat{\mathbf{l}})
$$

这里的 $\pi$ 来自半球投影立体角积分 $\int_{H^2}\cos\theta\,d\omega = \pi$（第 6 章会从立体角严格推出），是能量守恒的必然结果，而非经验常数。

**手算片段**：设 $E_\perp = 2.0\ \mathrm{W/m^2}$，$\theta = 60^\circ$，$\rho = 0.6$。则 $E = 2.0\times0.5 = 1.0\ \mathrm{W/m^2}$，$L_d = \frac{0.6}{\pi}\times1.0 \approx 0.1910\ \mathrm{W/(m^2\cdot sr)}$。若改为 $\hat{\mathbf{n}}\cdot\hat{\mathbf{l}} = 0.8$，则 $E = 1.6\ \mathrm{W/m^2}$、$L_d \approx 0.3056\ \mathrm{W/(m^2\cdot sr)}$。

#### Phong 反射模型

Phong 模型把出射辐射率拆成环境光、漫反射与镜面高光：

$$
L_o = k_a L_a + \sum_{i=1}^{m} S_i \Big( k_d L_i \max(0, \hat{\mathbf{n}}\cdot\hat{\mathbf{l}}_i) + k_s L_i \max(0, \hat{\mathbf{r}}_i\cdot\hat{\mathbf{v}})^{\alpha} \Big)
$$

其中 $L_a,k_a$ 用环境光粗略模拟多次反弹；$L_i$ 是经验光强，$k_d,k_s$ 分别为漫反射与镜面系数；$\hat{\mathbf{r}}_i$ 是入射光关于法线的理想反射方向，$\hat{\mathbf{v}}$ 是表面指向相机的单位向量；$\alpha$ 为高光指数（Shininess），越大高光越集中；$S_i \in [0,1]$ 是阴影可见性因子，本章末的阴影贴图正是用来计算它。

由第 1 章的投影分解，反射向量为

$$
\hat{\mathbf{r}}_i = 2(\hat{\mathbf{n}}\cdot\hat{\mathbf{l}}_i)\hat{\mathbf{n}} - \hat{\mathbf{l}}_i
$$

当 $\hat{\mathbf{v}} = \hat{\mathbf{r}}_i$ 时高光达到峰值 $k_s L_i$；视线偏离时 $\hat{\mathbf{r}}_i\cdot\hat{\mathbf{v}} = \cos\alpha$ 按幂函数迅速衰减。这个模型廉价、参数直观，但不满足能量守恒，高光形状也偏离真实微表面反射；第 8 章会用 Cook-Torrance 模型替换它。

#### Blinn-Phong：半程向量近似

Blinn 指出，无需显式构造反射向量：取入射方向与视线方向的角平分线，即**半程向量**

$$
\hat{\mathbf{h}} = \frac{\hat{\mathbf{l}} + \hat{\mathbf{v}}}{\lVert \hat{\mathbf{l}} + \hat{\mathbf{v}} \rVert}
$$

再用 $\hat{\mathbf{n}}\cdot\hat{\mathbf{h}}$ 代替 $\hat{\mathbf{r}}\cdot\hat{\mathbf{v}}$：

$$
L_o = k_a L_a + \sum_{i=1}^{m} S_i \Big( k_d L_i \max(0, \hat{\mathbf{n}}\cdot\hat{\mathbf{l}}_i) + k_s L_i \max(0, \hat{\mathbf{n}}\cdot\hat{\mathbf{h}}_i)^{\alpha'} \Big)
$$

几何直觉是：若某块微表面的法线恰好等于 $\hat{\mathbf{h}}$，它就能把 $\hat{\mathbf{l}}$ 沿镜面反射到 $\hat{\mathbf{v}}$。于是“高光强度”本质是在问“有多少微表面法线朝向半程向量”，这个解读直接通向第 8 章的法线分布函数 $D(\hat{\mathbf{h}})$。

Blinn 省掉了一次反射向量与点积，且在视线与光源方向接近时方向稳定；但 $\hat{\mathbf{l}}+\hat{\mathbf{v}} \approx \mathbf{0}$ 时归一化会爆出 `NaN`，掠射角下高光瓣明显更宽，并且必须用 $\hat{\mathbf{n}}\cdot\hat{\mathbf{l}} > 0$ 与 $\hat{\mathbf{n}}\cdot\hat{\mathbf{v}} > 0$ 门控，否则背光面也会出现高光。

#### 半程角与反射角的关系

在入射面内设法线位于 $0$，入射光方向为 $-\theta$，视线方向为 $+\varphi$。反射方向位于 $+\theta$，它与视线的夹角为 $\alpha = |\theta-\varphi|$；半程向量位于 $(\varphi-\theta)/2$，与法线夹角 $\beta = |\theta-\varphi|/2$。因此

$$
\alpha = 2\beta
$$

当 $\hat{\mathbf{l}}$、$\hat{\mathbf{v}}$、$\hat{\mathbf{n}}$ 共面时该式严格成立；视线不在入射面内时，半程向量与法线、反射方向不再共面，$\alpha \approx 2\beta$ 只是近似。高光通常很窄，实用中足够好。

比较衰减形状。记 $\beta$ 为小角，作二阶泰勒展开：

$$
\cos^n(2\beta) \approx (1-2\beta^2)^n \approx e^{-2n\beta^2}, \qquad
\cos^{n'}\beta \approx \left(1-\frac{\beta^2}{2}\right)^{n'} \approx e^{-n'\beta^2/2}
$$

令两式峰值附近相等，得 $n' \approx 4n$：**同样高光宽度下，Blinn-Phong 的指数约为 Phong 的 $4$ 倍**。这正是早年示例一边写 `shininess = 32`、另一边写 `shininess = 128` 的由来。

**数值算例一**：取 $\beta = 15^\circ$（$\alpha = 30^\circ$）：

| 模型 | 指数 | 所用余弦 | 高光因子 |
| :--- | :--- | :--- | :--- |
| Phong | $n=32$ | $\cos30^\circ = 0.8660$ | $0.8660^{32}\approx0.01002$ |
| Blinn-Phong | $n=32$ | $\cos15^\circ = 0.9659$ | $0.9659^{32}\approx0.32976$ |
| Blinn-Phong | $n'=128$ | $\cos15^\circ = 0.9659$ | $0.9659^{128}\approx0.01183$ |

指数同为 $32$ 时 Blinn 高光因子约为 Phong 的 $32.9$ 倍；提高到 $128$ 才回到同一量级。结论很直接：**换高光模型后必须重新标定指数，不能沿用旧美术参数。**

**数值算例二（完整光照）**：设 $\hat{\mathbf{n}}=(0,0,1)$，$\hat{\mathbf{l}}=(0.6,0,0.8)$，$\hat{\mathbf{v}}=(0,0,1)$，$k_d=0.6$、$k_s=0.4$、$L_i=3.0$、Phong 指数 $32$。

1. 入射余弦：$\hat{\mathbf{n}}\cdot\hat{\mathbf{l}}=0.8$。
2. 反射方向：$\hat{\mathbf{r}} = 2(0.8)(0,0,1)-(0.6,0,0.8) = (-0.6,0,0.8)$，故 $\hat{\mathbf{r}}\cdot\hat{\mathbf{v}}=0.8$，高光角 $36.87^\circ$。
3. 半程向量：$\hat{\mathbf{l}}+\hat{\mathbf{v}} = (0.6,0,1.8)$，归一化得 $\hat{\mathbf{h}}=(0.3162,0,0.9487)$，$\hat{\mathbf{n}}\cdot\hat{\mathbf{h}}=0.9487$，对应 $\beta=18.43^\circ$。
4. 漫反射：$L_{\text{diff}} = 0.6\times3.0\times0.8 = 1.44000$。
5. Phong 高光：$0.4\times3.0\times0.8^{32} = 0.00095$，总计 $1.44095$；Blinn（$n'=128$）高光 $0.00141$，总计 $1.44141$；Blinn（$n'=32$）高光 $0.22236$，总计 $1.66236$。

这里反射方向已偏离视线 $36.87^\circ$，Phong 高光几乎归零；只有视点靠近 $\hat{\mathbf{r}}$ 时高光才升到峰值 $k_s L_i=1.2$。高光对相机运动极其敏感，因为它是指数函数的窄峰，而漫反射只是平缓的余弦。

</details>

---

## 法线矩阵：为什么非均匀缩放必须用逆转置

先记结论：**切线用模型矩阵变换，法线用模型矩阵的逆转置变换，再在片元里归一化**，即

$$
\mathbf{n}' = (M^{-1})^\top \mathbf{n}
$$

原因是法线不是普通“方向量”，它的定义是与所有切向量正交。切向量随模型矩阵 `M` 走：`t' = M t`；如果法线也直接乘 `M`，那么只有当 `M` 是旋转（正交矩阵）时 `n'` 才继续垂直于 `t'`。一旦模型被非均匀缩放（把球压扁成长椭球、把广告牌拉长），直接乘 `M` 会把法线拽向拉伸方向，表面上高光位置随之整体歪掉，而顶点位置、UV、纹理看起来都正常——这就是“模型导入后高光不对”的典型来源。

工程上不要在片元着色器里每个像素求逆，正确做法是 CPU 侧每帧算一次再作为 uniform 传入；不同技术栈的现成函数如下：

```glsl
// 顶点着色器：法线矩阵由 CPU 预计算为 uniform
// CPU（手写）：mat3 normalMatrix = transpose(inverse(mat3(model)));
// three.js：new THREE.Matrix3().getNormalMatrix(modelMatrix)
// gl-matrix：mat3.normalFromMat4(out, modelMat4)
uniform mat3 uNormalMatrix;
void main() {
    vWorldPos = (model * vec4(aPosition, 1.0)).xyz;
    vNormal = uNormalMatrix * aNormal;   // 只到世界空间，片元里再 normalize
    gl_Position = projection * view * vec4(vWorldPos, 1.0);
}
```

不同变换类型的处理可以整理成一张表，排查资产问题时直接对照：

| 模型矩阵类型 | 法线矩阵怎么取 | 备注 |
| :--- | :--- | :--- |
| 仅旋转 / 刚体 | 左上 3×3 的旋转部分 | 正交矩阵，逆转置等于自身 |
| 均匀缩放 | 左上 3×3 旋转部分 | 归一化后方向不变，不要用 `M` 的缩放倍数去乘 |
| 非均匀缩放 / 剪切 | `transpose(inverse(mat3(model)))` | 必须用逆转置；这是最高频的出错场景 |
| 镜像（负缩放） | 逆转置仍然方向正确 | 但三角形绕序翻转，需同步切换剔除与法线朝向 |
| 含平移的 4×4 | 取左上 3×3 的逆转置 | 法线是方向量，平移分量不参与 |

还有两个容易忽略的点。其一，法线经过非均匀缩放后，原本与法线垂直的切线变换过去通常不再与它垂直，TBN 必须在世界空间重新正交化（本章 TBN 一节给代码），或者使用法线贴图前先修正。其二，透视矫正插值得到的是线性组合，片元着色器里的法线长度通常不为 1，所有点积、幂运算之前都要 `normalize`；否则高光会随距离和三角形形状漂移。折叠块里给出三种互相印证的推导与一个可手算的反例，面试前建议至少能手推“隐式曲面梯度”这一种。

<details>
<summary>数学推导（可选看）：隐式曲面链式法则、叉积恒等式、切线不变性与非均匀缩放反例</summary>

#### 法线是切空间的对偶向量

设模型矩阵的线性部分为 $M$（$3\times3$），平移为 $\mathbf{t}$。切向量是方向量，只受线性部分影响：$\mathbf{t}' = M\mathbf{t}$。法线的定义却是“与所有切向量正交”：$\mathbf{n}\cdot\mathbf{t}=0$。变换后要求 $\mathbf{n}'\cdot\mathbf{t}'=0$。若偷懒令 $\mathbf{n}'=M\mathbf{n}$，则

$$
\mathbf{n}'\cdot\mathbf{t}' = (M\mathbf{n})^\top(M\mathbf{t}) = \mathbf{n}^\top M^\top M\,\mathbf{t}
$$

只有当 $M^\top M = I$（旋转或镜像）时才为零。非均匀缩放时 $M^\top M \ne I$，原本垂直的切线与法线会被挤歪。下面给出三条互相印证的推导。

#### 推导一：隐式曲面梯度（链式法则）

把光滑曲面写成 $F(\mathbf{p})=0$，法线方向即梯度 $\mathbf{n}=\nabla_{\mathbf{p}}F$。仿射变换 $\mathbf{p}' = M\mathbf{p}+\mathbf{t}$ 后，新曲面满足

$$
F'(\mathbf{p}') = F\big(M^{-1}(\mathbf{p}'-\mathbf{t})\big) = 0
$$

记 $\mathbf{p}=M^{-1}(\mathbf{p}'-\mathbf{t})$，则 $\partial p_k/\partial p'_j = (M^{-1})_{kj}$，由链式法则

$$
\frac{\partial F'}{\partial p'_j} = \sum_k \frac{\partial F}{\partial p_k}\frac{\partial p_k}{\partial p'_j} = \sum_k (M^{-1})_{kj}\frac{\partial F}{\partial p_k}
\implies
\nabla_{\mathbf{p}'}F' = (M^{-1})^\top\nabla_{\mathbf{p}}F
$$

平移在求导中消失，因此 $\mathbf{n}' = (M^{-1})^\top\mathbf{n}$，最后归一化即可。

#### 推导二：叉积与代数余子式矩阵

网格法线常由两条切向量叉积得到：$\mathbf{n}\parallel\mathbf{t}_1\times\mathbf{t}_2$。变换后 $\mathbf{n}'\parallel(M\mathbf{t}_1)\times(M\mathbf{t}_2)$。叉积在一般线性变换下满足

$$
(M\mathbf{a})\times(M\mathbf{b}) = \det(M)\,M^{-\top}(\mathbf{a}\times\mathbf{b})
$$

证明：对任意 $\mathbf{v}$ 用标量三重积展开，

$$
\begin{aligned}
\big((M\mathbf{a})\times(M\mathbf{b})\big)\cdot\mathbf{v}
&= \det\big[M\mathbf{a},\,M\mathbf{b},\,\mathbf{v}\big]
= \det(M)\det\big[\mathbf{a},\,\mathbf{b},\,M^{-1}\mathbf{v}\big] \\
&= \det(M)\,(\mathbf{a}\times\mathbf{b})\cdot(M^{-1}\mathbf{v})
= \big(\det(M)M^{-\top}(\mathbf{a}\times\mathbf{b})\big)\cdot\mathbf{v}
\end{aligned}
$$

对任意 $\mathbf{v}$ 成立，恒等式得证。于是 $\mathbf{n}'\parallel\det(M)M^{-\top}\mathbf{n}$。$\det(M)$ 只影响长度与符号，归一化后方向仍是 $M^{-\top}\mathbf{n}$。等价写法是**代数余子式矩阵** $C=\det(M)M^{-\top}$：它无需除法，在 $\det(M)$ 接近零时更稳健。

#### 推导三：切线不变性验证

若 $\mathbf{n}=(M^{-1})^\top\mathbf{n}_0$、$\mathbf{t}'=M\mathbf{t}_0$ 且 $\mathbf{n}_0\cdot\mathbf{t}_0=0$，则

$$
\mathbf{n}\cdot\mathbf{t}' = \big((M^{-1})^\top\mathbf{n}_0\big)^\top(M\mathbf{t}_0) = \mathbf{n}_0^\top M^{-1}M\mathbf{t}_0 = \mathbf{n}_0\cdot\mathbf{t}_0 = 0
$$

正交性严格保持，说明这项变换确实是切空间的对偶变换。

#### 反例与数值验证

取 $M=\operatorname{diag}(2,1,1)$（沿 $X$ 轴拉伸两倍），$\mathbf{n}=\frac{1}{\sqrt{2}}(1,1,0)$，$\mathbf{t}=(1,-1,0)$，则 $\mathbf{t}'=(2,-1,0)$。

- **错误做法**：$M\mathbf{n}=\frac{1}{\sqrt{2}}(2,1,0)$，归一化 $(0.8944,0.4472,0)$，与 $\mathbf{t}'$ 的点积为 $1.3416\ne0$，法线明显歪了。
- **正确做法**：$M^{-1}=\operatorname{diag}(0.5,1,1)$，$(M^{-1})^\top\mathbf{n}=\frac{1}{\sqrt{2}}(0.5,1,0)$，归一化 $(0.4472,0.8944,0)$，点积为 $0$。

几何直觉是：X 轴被拉长两倍后，原本 45° 倾斜的法线反而更靠近 Y 轴；法线分量按缩放因子的**倒数**变化。

#### 工程实现与特殊情况

| 变换类型 | 法线变换 | 说明 |
| :--- | :--- | :--- |
| 刚体旋转 $M=R$ | $R$ | 正交矩阵满足 $R^{-\top}=R$ |
| 均匀缩放 $M=sR$ | $R$（方向不变） | $M^{-\top}=\frac{1}{s}R$，归一化后与 $R\mathbf{n}$ 同向 |
| 非均匀缩放 / 剪切 | $(M^{-1})^\top$ | 方向与 $M\mathbf{n}$ 不同，必须逆转置 |
| 镜像 $M=S_z$ | $M^{-\top}=M$ | 方向仍正确，但绕序反转，剔除需同步 |
| 含平移的 $4\times4$ | 左上 $3\times3$ 的逆转置 | 法线是 $w=0$ 的方向量 |

着色器里最稳妥的做法是**在 CPU 侧预计算** `transpose(inverse(mat3(model)))` 作为 uniform 传入，不要每个片元反复求逆；顶点阶段变换后的法线必须在片元阶段重新归一化，因为透视矫正插值得到的是线性组合。还要注意：切线是普通切向量，用 $M$ 变换；法线与副切线按对偶规则处理。非均匀缩放下二者不再垂直，因此 TBN 通常在世界空间由变换后的位置与 UV 重建，或使用前再次正交化。

</details>

---

## 着色频率：逐顶点还是逐片元

同一个光照公式，放在流水线不同位置求值，画面和性能都不同：

| 方案 | 在哪里算光照 | 插值的是什么 | 典型问题 | 什么时候用 |
| :--- | :--- | :--- | :--- | :--- |
| Flat | 每个三角形算一次 | 面颜色 | 低模多面体感明显 | 硬边低模、风格化 |
| Gouraud | 每个顶点算一次 | 顶点颜色 | 高光可能整块丢失、Mach 带 | 低端设备、远景、烘焙光照 |
| Phong | 每个片元算一次 | 顶点法线（插值后归一化） | 每像素一次完整光照 | 现代管线默认，法线贴图必需 |

术语要区分：**“Phong 光照模型”是反射公式，“Phong 着色”是逐片元插值法线再求值**。现代 GPU 语境里的“Phong shading”几乎都是“逐片元 Blinn-Phong 光照”。Gouraud 把非线性的光照结果先算完再线性插值，指数大的高光可能落在三角形内部、三个顶点都几乎为零，于是整块高光凭空消失；漫反射的折线插值在顶点处导数突变，还会产生人眼敏感的 Mach 带。只要画面中出现以下任一情况，就应改为逐片元：使用法线贴图（高频扰动）、高光指数很大（高光宽度可能小于一个三角形）、大面积低模平面、相机贴近表面。Gouraud 并没有被淘汰，它在移动端远景、VR 一体机、烘焙顶点色场景里仍有用武之地；折叠块里有高光丢失的定量算例和完整的 Mach 带解释。

<details>
<summary>数学推导（可选看）：Gouraud 高光丢失的定量算例、Mach 带成因与逐片元求值</summary>

#### 三种着色频率

同一个光照方程可以在流水线不同位置求值：

| 方案 | 求值位置 | 传递量 | 优点 | 典型缺陷 |
| :--- | :--- | :--- | :--- | :--- |
| Flat | 每三角形一次 | 面颜色 | 最快，可保留低模棱角 | 曲面明显多面体化 |
| Gouraud | 每顶点一次 | 顶点色，透视矫正插值 | 成本低，固定管线时代标准 | 三角形内部高光丢失、Mach 带 |
| Phong | 每片元一次 | 顶点法线，插值归一化后求值 | 逐像素高光，法线贴图必需 | 每像素一次完整光照 |

术语需澄清：**“Phong 光照模型”是反射公式，“Phong 着色”是逐片元插值法线再求值**。现代 GPU 所说的“Phong shading”通常是“逐片元 Blinn-Phong 光照”，讨论着色频率时务必区分。

#### 高光在三角形内部丢失的定量例子

Gouraud 把非线性的光照结果先在顶点算完，再线性插值。设三个顶点法线为

$$
\hat{\mathbf{n}}_A = (-\sin20^\circ,0,\cos20^\circ), \quad
\hat{\mathbf{n}}_B = (\sin20^\circ,0,\cos20^\circ), \quad
\hat{\mathbf{n}}_C = (0,0,1)
$$

令半程向量恰为 $\hat{\mathbf{h}}=(0,0,1)$，$\alpha=32$。顶点高光因子分别为 $0.9397^{32}\approx0.13663$、$0.13663$、$1$。取重心（权重各 $\frac{1}{3}$）：

- **Gouraud** 直接插值高光：$\frac{1}{3}(0.13663+0.13663+1)=0.42442$。
- **Phong** 先插值法线：平均法线 $(0,0,\frac{2\times0.9397+1}{3})=(0,0,0.9598)$，归一化恰为 $(0,0,1)$，高光因子为 $1.00000$。

两者相差 $1/0.42442\approx2.36$ 倍。更糟的是，若高光峰值落在三角形内部，Gouraud 会在顶点之间得到一个被抹平的中间值，画面表现为“大三角形中央该亮不亮、顶点附近却冒亮斑”，而且随相机移动高光位置会跳动。

#### Mach 带与逐片元求值

即便只是漫反射，Gouraud 的线性插值也会在三角形边界制造亮度斜率突变：真实 $\cos\theta$ 光滑，分段线性近似在顶点处折一次。人眼对一阶导数变化极其敏感，折线被强化成明暗条纹，即 **Mach 带**。Phong 把法线插值放在片元级，非线性光照函数逐像素重算，误差被压到像素尺度，Mach 带随之消失。

Gouraud 仍适用于低端移动设备、VR 一体机或远景物体，也可把静态光照烘焙进顶点色。但以下情况必须逐片元：使用法线贴图（扰动是逐纹素高频信息）；高光指数很高（高光宽度可能小于一个三角形）；大面积低模平面（顶点稀疏，插值误差明显）。现代管线默认在片元着色器计算光照，顶点着色器只传递世界位置、法线与切线。

</details>

---

## 切线空间 TBN 与法线贴图

法线贴图把高频的凹凸信息编码进 RGB。直接存世界空间法线的话，贴图只能用于固定朝向；存**切线空间**法线则把“几何法线”当作 Z 轴、UV 的 U/V 方向当作 X/Y 轴，贴图与物体朝向解耦，可以平铺复用。平坦表面（没有扰动）的法线是 `(0,0,1)`，编码到 0–255 就是 `(128,128,255)`——这就是法线贴图永远偏蓝紫的原因。解码与使用一共三步：

1. 采样 RGB，映射到 `[-1,1]` 并归一化：`nT = normalize(tex.rgb * 2.0 - 1.0)`；
2. 用 TBN 矩阵把 `nT` 从切线空间转到世界（或视图）空间；
3. 与几何法线一样参与光照计算。

```glsl
// 片元：切线空间法线贴图 -> 世界空间法线
vec3 Ngeo = normalize(vNormal);                 // 几何法线，插值后归一化
vec3 T = normalize(vTangent.xyz - Ngeo * dot(Ngeo, vTangent.xyz)); // 去掉法线分量
vec3 B = cross(Ngeo, T) * vTangent.w;           // w = ±1，处理 UV 镜像手性
vec3 nT = texture(uNormalMap, vUV).rgb * 2.0 - 1.0;
nT = normalize(nT);
vec3 N = normalize(T * nT.x + B * nT.y + Ngeo * nT.z);
// 之后用 N 做 Blinn-Phong / PBR 光照；注意 uNormalMap 必须按线性格式采样
```

TBN 的两个输入来源要分清。切线 `T` 与副切线（bitangent）`B` 可以由三角形的位置与 UV 偏导解出（折叠块给出手算过程），也可以由资产管线烘焙/写入顶点属性；手性 `w` 用来告诉着色器“UV 是否镜像”，通常存在顶点切线的第四分量里（glTF 的 `TANGENT.w`）。如果忽略 `w`，镜像一侧的贴图会左右反转，凹凸看起来“里外颠倒”；如果切线与网格的 UV 布局不是同一套（例如离线工具按一套规则生成，引擎按 MikkTSpace 重建），高光方向会整体偏移。

三个上线前必查项：**绿色通道约定**（OpenGL/glTF 默认 +Y 向上，DirectX 默认 +Y 向下，跨引擎常要翻转 G）、**色彩空间**（法线贴图是方向数据，必须采样为 Linear/Non-Color，误当 sRGB 会整体歪斜、发灰发飘）、**法线长度**（解码后必须归一化，否则光照强度失真）。下面的图示与折叠块里的手算例子给出了从 UV 偏导解 TBN、Gram-Schmidt 正交化与解码的完整过程。

```svg
<!-- caption: 图 5-1：切线空间 TBN 的构造与法线贴图解码——由 UV 偏导解出 T、B 后与 N 正交化，再把采样到的 RGB 扰动法线经 TBN 变换回世界空间 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="tbn-acc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="tbn-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="tbn-rose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>

  <!-- 左侧面板：由 UV 偏导构造 TBN -->
  <rect x="20" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">由位置与 UV 偏导解出 T、B</text>
  <text x="205" y="68" font-size="11" fill="var(--svg-muted)" text-anchor="middle">D = Δu₁Δv₂ − Δu₂Δv₁ = 1</text>

  <!-- 三角形 P0(100,285) P1(310,285) P2(175,115) -->
  <polygon points="100,285 310,285 175,115" fill="var(--svg-accent-soft)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <line x1="100" y1="285" x2="310" y2="285" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <line x1="100" y1="285" x2="175" y2="115" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <line x1="310" y1="285" x2="175" y2="115" stroke="var(--svg-ink)" stroke-width="1.8"/>

  <!-- T 沿 e1 方向 (2,0,0) -->
  <line x1="100" y1="285" x2="292" y2="285" stroke="var(--svg-accent)" stroke-width="2.6" marker-end="url(#tbn-acc)"/>
  <text x="205" y="306" font-size="11" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">T = (2, 0, 0)</text>

  <!-- B 方向 (-1,2,2) 示意 -->
  <line x1="100" y1="285" x2="162" y2="152" stroke="var(--svg-teal)" stroke-width="2.4" marker-end="url(#tbn-teal)"/>
  <text x="198" y="138" font-size="11" font-weight="600" fill="var(--svg-teal)" text-anchor="start">B = (−1, 2, 2)</text>

  <!-- N 方向 (0,-0.7071,0.7071) 示意 -->
  <line x1="100" y1="285" x2="64" y2="205" stroke="var(--svg-rose)" stroke-width="2.4" marker-end="url(#tbn-rose)"/>
  <text x="56" y="196" font-size="11" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">N</text>

  <!-- 顶点 -->
  <circle cx="100" cy="285" r="4" fill="var(--svg-ink)"/>
  <text x="88" y="296" font-size="11" fill="var(--svg-ink)" text-anchor="end">P₀</text>
  <circle cx="310" cy="285" r="4" fill="var(--svg-ink)"/>
  <text x="318" y="296" font-size="11" fill="var(--svg-ink)" text-anchor="start">P₁</text>
  <circle cx="175" cy="115" r="4" fill="var(--svg-ink)"/>
  <text x="182" y="108" font-size="11" fill="var(--svg-ink)" text-anchor="start">P₂</text>

  <!-- 边与 UV 注释 -->
  <text x="145" y="207" font-size="10" fill="var(--svg-muted)" text-anchor="start">e₂ = (0, 2, 2)</text>
  <text x="205" y="330" font-size="10" fill="var(--svg-muted)" text-anchor="middle">UV：P₀(0,0) · P₁(1,0) · P₂(0.5,1)（非等比投影示意）</text>

  <!-- 右侧面板：法线贴图与解码 -->
  <rect x="410" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="595" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">法线贴图：RGB 编码 → TBN 解码</text>
  <text x="595" y="67" font-size="10" fill="var(--svg-muted)" text-anchor="middle">4×4 纹素块：平坦处 ≈ (0.5, 0.5, 1.0)，箭头示意切向扰动</text>

  <!-- 4x4 法线贴图块 x=438..582 y=78..222 cell=36 -->
  <g stroke="var(--svg-border)" stroke-width="0.8">
    <rect x="438" y="78" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="474" y="78" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="510" y="78" width="36" height="36" fill="var(--svg-teal-soft)"/>
    <rect x="546" y="78" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="438" y="114" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="474" y="114" width="36" height="36" fill="var(--svg-teal-soft)"/>
    <rect x="510" y="114" width="36" height="36" fill="var(--svg-teal-soft)"/>
    <rect x="546" y="114" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="438" y="150" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="474" y="150" width="36" height="36" fill="var(--svg-teal-soft)"/>
    <rect x="510" y="150" width="36" height="36" fill="var(--svg-teal-soft)"/>
    <rect x="546" y="150" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="438" y="186" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="474" y="186" width="36" height="36" fill="var(--svg-accent-soft)"/>
    <rect x="510" y="186" width="36" height="36" fill="var(--svg-rose-soft)"/>
    <rect x="546" y="186" width="36" height="36" fill="var(--svg-accent-soft)"/>
  </g>

  <!-- 扰动方向小箭头 -->
  <line x1="520" y1="112" x2="534" y2="92" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#tbn-teal)"/>
  <line x1="488" y1="146" x2="500" y2="128" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#tbn-teal)"/>
  <line x1="520" y1="146" x2="530" y2="130" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#tbn-teal)"/>
  <line x1="488" y1="184" x2="500" y2="168" stroke="var(--svg-teal)" stroke-width="1.6" marker-end="url(#tbn-teal)"/>
  <line x1="522" y1="206" x2="534" y2="192" stroke="var(--svg-rose)" stroke-width="1.6" marker-end="url(#tbn-rose)"/>

  <!-- 右侧公式与结果 -->
  <text x="596" y="98" font-size="11" fill="var(--svg-ink)" text-anchor="start">采样 C = (0.60, 0.70, 0.90)</text>
  <text x="596" y="120" font-size="11" fill="var(--svg-ink)" text-anchor="start">n_t = 2C − 1 = (0.2, 0.4, 0.8)</text>
  <text x="596" y="142" font-size="11" fill="var(--svg-teal)" text-anchor="start">→ (0.2182, 0.4364, 0.8729)</text>
  <text x="596" y="164" font-size="10" fill="var(--svg-muted)" text-anchor="start">（未归一化 x²+y²+z² = 0.84）</text>
  <text x="596" y="190" font-size="11" fill="var(--svg-ink)" text-anchor="start">n_w = T′n_x + B′n_y + N n_z</text>
  <text x="596" y="212" font-size="11" fill="var(--svg-rose)" text-anchor="start">= (0.2182, −0.3086, 0.9258)</text>
  <line x1="438" y1="234" x2="770" y2="234" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="4 3"/>

  <!-- 正交化后的 TBN -->
  <text x="440" y="256" font-size="11" font-weight="600" fill="var(--svg-ink)" text-anchor="start">正交化后的 TBN（列向量，手性 w = +1）</text>
  <text x="440" y="280" font-size="11" fill="var(--svg-accent)" text-anchor="start">T′ = (1.0000, 0.0000, 0.0000)</text>
  <text x="440" y="302" font-size="11" fill="var(--svg-teal)" text-anchor="start">B′ = (0.0000, 0.7071, 0.7071)</text>
  <text x="440" y="324" font-size="11" fill="var(--svg-rose)" text-anchor="start">N  = (0.0000, −0.7071, 0.7071)</text>
</svg>
```

> [!TIP]
> **切线空间的约定差异**：OpenGL / glTF 默认 +Y 向上，DirectX 默认 +Y 向下，同一张贴图在两套约定下需翻转绿色通道。法线贴图存方向数据，必须声明为**线性（Linear / Non-Color）**格式；若被当作 sRGB 解码，法线整体偏斜，光照会显得“发灰、发飘”。第 8 章会把法线、金属度与粗糙度一起做通道打包。

<details>
<summary>数学推导（可选看）：为什么需要切线空间、由位置与 UV 偏导解 T/B、Gram-Schmidt 正交化、手性判定与解码手算</summary>

#### 为什么需要切线空间

法线贴图把表面法线的高频扰动编码进 RGB。若直接存世界空间法线，贴图只能用于固定朝向。更好的做法是存**切线空间（Tangent Space）**法线：以几何法线为 $Z$ 轴，纹理 $u$ 方向为 $X$ 轴、$v$ 方向为 $Y$ 轴。这样贴图与物体朝向解耦、可平铺复用；平坦法线 $(0,0,1)$ 映射为 $(0.5,0.5,1.0)$，因此蓝紫色调的法线贴图代表扰动很小。

#### 由位置与 UV 偏导求解 $\mathbf{T}$ 与 $\mathbf{B}$

在光滑曲面上定义 $\mathbf{T}=\partial P/\partial u$、$\mathbf{B}=\partial P/\partial v$，对三角形可视为常量。设顶点 $\mathbf{p}_0,\mathbf{p}_1,\mathbf{p}_2$、UV $(u_i,v_i)$，记

$$
\mathbf{e}_1=\mathbf{p}_1-\mathbf{p}_0,\quad \mathbf{e}_2=\mathbf{p}_2-\mathbf{p}_0,\qquad
\Delta u_1=u_1-u_0,\quad \Delta v_1=v_1-v_0,\quad \Delta u_2=u_2-u_0,\quad \Delta v_2=v_2-v_0
$$

沿两条边应用链式法则：

$$
\begin{cases}
\mathbf{e}_1 = \Delta u_1\mathbf{T} + \Delta v_1\mathbf{B} \\
\mathbf{e}_2 = \Delta u_2\mathbf{T} + \Delta v_2\mathbf{B}
\end{cases}
\iff
\begin{bmatrix}\Delta u_1 & \Delta v_1 \\ \Delta u_2 & \Delta v_2\end{bmatrix}
\begin{bmatrix}\mathbf{T}^\top \\ \mathbf{B}^\top\end{bmatrix}
=
\begin{bmatrix}\mathbf{e}_1^\top \\ \mathbf{e}_2^\top\end{bmatrix}
$$

记 $D=\Delta u_1\Delta v_2-\Delta u_2\Delta v_1$。当 $D\ne0$ 时求逆并展开：

$$
\mathbf{T} = \frac{\Delta v_2\,\mathbf{e}_1-\Delta v_1\,\mathbf{e}_2}{D}, \qquad
\mathbf{B} = \frac{-\Delta u_2\,\mathbf{e}_1+\Delta u_1\,\mathbf{e}_2}{D}
$$

该式只用位置与 UV 差值，无需预存切线，也是 glTF、OBJ 等加载器计算切线的标准方法。曲面网格通常对共享顶点的相邻三角形做面积加权平均，再正交化。

#### Gram-Schmidt 正交化与手性

由上式算出的 $\mathbf{T},\mathbf{B}$ 来自 UV 映射，未必与 $\mathbf{N}=\operatorname{normalize}(\mathbf{e}_1\times\mathbf{e}_2)$ 严格正交（UV 拉伸、剪切、邻面平均都会引入偏差）。标准处理：

1. 把切线投影到切平面：$\mathbf{T}'=\operatorname{normalize}\big(\mathbf{T}-\mathbf{N}(\mathbf{N}\cdot\mathbf{T})\big)$；
2. 叉积补副切线：$\mathbf{B}_0=\mathbf{N}\times\mathbf{T}'$；
3. 用原始 $\mathbf{B}$ 判定手性：$w=\operatorname{sign}(\mathbf{B}\cdot\mathbf{B}_0)$，令 $\mathbf{B}'=w\mathbf{B}_0$。

$w=+1$ 表示 UV 未镜像，$w=-1$ 表示镜像（如对称建模翻转了 $u$）。工程上常把 $w$ 存入切线第四分量（glTF 的 `TANGENT.w`）。若忽略手性，镜像一侧法线贴图左右反转，光照会呈现“凹凸颠倒”。UV 退化（$D\approx0$）时切线无定义，应回退到与 $\mathbf{N}$ 垂直的任意单位向量。

#### 法线贴图的编解码与空间变换

8 位 RGB 纹素先解码到 $[-1,1]$ 并归一化：

$$
\mathbf{n}_t = \operatorname{normalize}(2\mathbf{C}-\mathbf{1}), \qquad \mathbf{C}=\frac{\mathbf{n}_t+\mathbf{1}}{2}
$$

再变换到世界空间：

$$
\mathbf{n}_w = \operatorname{normalize}\big(n_{t,x}\mathbf{T}'+n_{t,y}\mathbf{B}'+n_{t,z}\mathbf{N}\big)
$$

**手算算例**：取 $\mathbf{p}_0=(0,0,0)$、$\mathbf{p}_1=(2,0,0)$、$\mathbf{p}_2=(0,2,2)$，UV 为 $(0,0)$、$(1,0)$、$(0.5,1)$。

1. 边与 UV 差：$\mathbf{e}_1=(2,0,0)$、$\mathbf{e}_2=(0,2,2)$；$\Delta u_1=1,\Delta v_1=0,\Delta u_2=0.5,\Delta v_2=1$，$D=1$。
2. $\mathbf{T}=(2,0,0)$，$\mathbf{B}=(-1,2,2)$；$\mathbf{e}_1\times\mathbf{e}_2=(0,-4,4)$，归一化得 $\mathbf{N}=(0,-0.7071,0.7071)$。
3. 验证：$\mathbf{T}\cdot\mathbf{N}=\mathbf{B}\cdot\mathbf{N}=0$，但 $\mathbf{T}\cdot\mathbf{B}=-2\ne0$（UV 剪切），需正交化。
4. $\mathbf{T}'=(1,0,0)$，$\mathbf{B}_0=\mathbf{N}\times\mathbf{T}'=(0,0.7071,0.7071)$；$\mathbf{B}\cdot\mathbf{B}_0=2.8284>0$，故 $w=+1$，$\mathbf{B}'=(0,0.7071,0.7071)$。
5. 采样 $\mathbf{C}=(0.60,0.70,0.90)$：$\mathbf{n}_t=\operatorname{normalize}(0.2,0.4,0.8)=(0.2182,0.4364,0.8729)$。
6. $\mathbf{n}_w = 0.2182(1,0,0)+0.4364(0,0.7071,0.7071)+0.8729(0,-0.7071,0.7071) = (0.2182,-0.3086,0.9258)$。

</details>

---

## 阴影贴图：两趟流程与 bias

局部光照假设光源与表面之间没有遮挡，阴影贴图用两次渲染补上这个可见性。**Pass 1** 从光源视角渲染一张深度图：平行光用正交投影，聚光灯用透视投影，只记录每个 texel 沿光源方向看到的最近表面深度。**Pass 2** 从相机视角渲染，把每个片元的世界坐标变换到光源裁剪空间，得到在阴影图里的坐标与深度 `d_frag`；再采样阴影图，如果片元比记录深度更远，就判为被遮挡：

$$
d_{\text{frag}} > D(u, v) + b \;\Rightarrow\; \text{in shadow}
$$

这个 `b` 就是 bias。它存在的原因很朴素：阴影图按 texel 存储，比较却发生在 texel 内部的任意位置；当表面相对光源倾斜时，一个 texel 覆盖的深度范围会变化，片元与“texel 中心记录的深度”天然对不齐。表面越倾斜（光越掠射），误差越大；这就是**自阴影条纹（shadow acne）**。bias 给得太小压不住 acne，给得太大又会让接触阴影脱离物体、看起来像悬浮，即 **peter-panning**。量级上，一个 texel 的世界尺寸是“光源覆盖宽度 / 分辨率”，它乘以 `tan(入射角)` 再除以深度范围，就是该场景下 bias 的大致下限。下面三行代码可以直接放进你的场景参数表里估算：

```python
import math

def min_bias(w_light, res, z_range, elevation_deg, b0=0.0):
    """输入单位 m；返回归一化深度单位下 slope-scaled bias 的理论下限。"""
    ws = w_light / res
    theta = math.radians(90.0 - elevation_deg)   # 入射角 = 90° - 光源仰角
    return ws * math.tan(theta) / z_range + b0

for elev in (60, 30, 10):
    print(f"elev={elev:2d}deg  min_bias={min_bias(10.0, 1024, 20.0, elev):.6f}")
```

输出依次约为 `0.000282`、`0.000846`、`0.002769`：仰角从 30° 降到 10°（越来越掠射），bias 需求涨到 3 倍多。因此教程里的 `bias = 0.005` 绝不能当常数抄：在 20 m 深度范围下它相当于 10 cm 的深度偏移，近处接触阴影会直接飞起来。工程上首选**斜率自适应偏置**（bias 随 `1/(n·l)` 增长并设上限）配合 **normal offset**（把采样点沿法线推离表面半个到一个 texel 世界宽度）；PCF 用周围若干 texel 的比较结果取平均得到软边，前向面剔除、提高阴影图分辨率、收紧光源视锥则是更根本的手段。完整的定义、PCF 与手算例子放在折叠块里；图示标出了两趟流程与 `Δz` 的几何来源。

<details>
<summary>数学推导（可选看）：阴影贴图两趟流程、PCF、texel 深度斜率与 slope-scaled bias 估算</summary>

#### 两趟渲染流程

局部光照假设光源与表面之间没有遮挡。**阴影贴图（Shadow Mapping）**用两次渲染解决硬阴影：

**Pass 1：从光源视角渲染深度图。** 构造光源相机（平行光用正交投影，聚光灯用透视投影），把场景深度渲染进只含深度的纹理。每个纹素 $(u,v)$ 保存沿光源方向离光源最近的表面深度 $D(u,v)$。

**Pass 2：相机视角逐片元比较。** 把片元世界位置 $\mathbf{p}_w$ 用光源视图投影矩阵变换到光源裁剪空间，除以 $w$ 并映射到 $[0,1]$，得到 $(u_L,v_L,d_{\text{frag}})$。查询深度图：

$$
\text{shadow} =
\begin{cases}
1, & d_{\text{frag}} > D(u_L,v_L)+b \\
0, & \text{otherwise}
\end{cases}
$$

若片元沿光源方向比贴图记录的最近表面更远，就被遮挡。采样坐标超出光源视锥时通常视为可见（例如 `ClampToBorder` 配边界值 $1.0$，或在着色器中判断坐标范围）。

**PCF（Percentage-Closer Filtering）**对周围 $3\times3$ 或 $5\times5$ 个纹素分别比较后求平均：

$$
V = \frac{1}{K}\sum_{k=1}^{K}\big[\,d_{\text{frag}} \le D(u_k,v_k)+b\,\big]
$$

比较模式（如 `sampler2DShadow`）能在一次采样中完成“取深度 + 比较”。PCF 的过渡带宽度由贴图分辨率决定，不随遮挡物距离变化，这一问题将在第 8 章的 PCSS 中解决。

#### Bias 的成因：一个 texel 内的深度斜率

深度图在纹素中心采样并量化，而片元的 $(u_L,v_L)$ 落在纹素内部；若表面相对光源倾斜，一个纹素覆盖的深度会变化，这就是自阴影误差的来源。设贴图分辨率为 $N$、覆盖世界宽度 $W_{\text{light}}$，则纹素世界尺度

$$
w_s = \frac{W_{\text{light}}}{N}
$$

表面法线与光源方向夹角为 $\theta$ 时，一个纹素宽度内深度变化约 $\Delta z\approx w_s\tan\theta$。除以深度范围 $\Delta z_{\text{range}}$ 并加量化余量 $b_0$：

$$
b_{\min} = \frac{w_s\tan\theta}{\Delta z_{\text{range}}}+b_0
$$

**手算算例**：平行光正交视锥覆盖 $10\ \mathrm{m}$，贴图 $1024\times1024$，深度范围 $20\ \mathrm{m}$，16 位深度（步长约 $0.305\ \mathrm{mm}$），则 $w_s\approx9.77\ \mathrm{mm}$。

- 仰角 $30^\circ$（$\theta=60^\circ$）：$\Delta z\approx9.77\times1.732\approx16.91\ \mathrm{mm}$，$b_{\min}\approx16.91/20000\approx0.00085$。
- 仰角 $10^\circ$（$\theta=80^\circ$）：$\Delta z\approx9.77\times5.671\approx55.38\ \mathrm{mm}$，$b_{\min}\approx0.00277$。

偏置需求随 $1/(\hat{\mathbf{n}}\cdot\hat{\mathbf{l}})$ 急剧增长：掠射光下用固定小偏置必然出现条纹；若统一调到 $0.02$（$40\ \mathrm{cm}$），接触阴影会“浮起来”，即 **peter-panning**。工程上因此采用**斜率自适应偏置**：

$$
b = \max\left(b_0,\; b_1\tan\theta\right)
= \max\left(b_0,\; b_1\frac{\sqrt{1-(\hat{\mathbf{n}}\cdot\hat{\mathbf{l}})^2}}{\hat{\mathbf{n}}\cdot\hat{\mathbf{l}}}\right)
$$

并钳制上限，避免掠射时分母趋零。更进一步的**法线偏移（Normal Offset）**不动深度偏置，而是把采样位置沿法线平移约半个到一个 texel 的世界尺寸，即 $\mathbf{p}' = \mathbf{p}+\mathbf{n}\cdot c\,w_s$，从几何上把片元推离斜面；它保留接触阴影的效果通常更好，但薄物体与缝隙处可能漏光。

#### 其他常见对策

1. **前向面剔除**：Pass 1 只渲染背面，让深度图记录后方表面，闭合物体的正面片元天然更近，可消除自阴影；单面几何（平板、植被卡片）需单独处理。
2. **提高分辨率与收紧光源视锥**：缩小 $w_s$ 最直接。平行光只覆盖当前可见场景，并可用级联阴影贴图（CSM）把视锥分成 3~4 级，近密远疏。
3. **深度精度**：强阴影场景建议 24 位或 32 位浮点深度；透视投影光源的深度非线性，bias 应换算到光源空间深度单位，不能照搬正交场景常数。

</details>

```svg
<!-- caption: 图 5-2：阴影贴图两趟流程与 Bias 成因——一个阴影贴图 texel 覆盖的倾斜表面产生 Δz ≈ w_s tanθ 的深度误差，bias 过小出现自阴影条纹（acne），过大导致阴影悬浮（peter-panning） -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="sh-amb" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-amber)"/>
    </marker>
    <marker id="sh-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>

  <!-- 左侧：Pass 1 深度图与 Pass 2 流程 -->
  <rect x="20" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">Pass 1：从光源渲染深度图</text>

  <!-- 光源 -->
  <circle cx="74" cy="102" r="12" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.6"/>
  <text x="74" y="128" font-size="10" fill="var(--svg-amber)" text-anchor="middle">光源</text>

  <!-- 光照方向虚线 -->
  <line x1="87" y1="102" x2="178" y2="88" stroke="var(--svg-amber)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <line x1="87" y1="102" x2="178" y2="136" stroke="var(--svg-amber)" stroke-width="1.2" stroke-dasharray="4 3"/>
  <line x1="87" y1="102" x2="178" y2="182" stroke="var(--svg-amber)" stroke-width="1.2" stroke-dasharray="4 3"/>

  <!-- 深度图 4x3 网格 x=180..340 y=76..196 cell=40 -->
  <text x="260" y="68" font-size="11" fill="var(--svg-ink)" text-anchor="middle">阴影贴图 D(u, v)（最近深度）</text>
  <g font-size="10" text-anchor="middle" fill="var(--svg-ink)">
    <rect x="180" y="76" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="200" y="101">0.18</text>
    <rect x="220" y="76" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="240" y="101">0.24</text>
    <rect x="260" y="76" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="280" y="101">0.34</text>
    <rect x="300" y="76" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="320" y="101">0.52</text>
    <rect x="180" y="116" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="200" y="141">0.20</text>
    <rect x="220" y="116" width="40" height="40" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)"/><text x="240" y="141">0.26</text>
    <rect x="260" y="116" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="280" y="141">0.42</text>
    <rect x="300" y="116" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="320" y="141">0.66</text>
    <rect x="180" y="156" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="200" y="181">0.22</text>
    <rect x="220" y="156" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="240" y="181">0.30</text>
    <rect x="260" y="156" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="280" y="181">0.50</text>
    <rect x="300" y="156" width="40" height="40" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/><text x="320" y="181">0.74</text>
  </g>
  <text x="260" y="216" font-size="10" fill="var(--svg-muted)" text-anchor="middle">只记录深度，不写颜色</text>

  <!-- Pass 2 框 -->
  <rect x="60" y="234" width="290" height="78" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="205" y="256" font-size="11" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">Pass 2：相机片元 P 投影到光源空间</text>
  <text x="205" y="276" font-size="11" fill="var(--svg-ink)" text-anchor="middle">d_frag 与 D(u, v) + bias 比较</text>
  <text x="205" y="296" font-size="11" fill="var(--svg-ink)" text-anchor="middle">d_frag &gt; D + bias → 处于阴影</text>
  <text x="205" y="330" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1024² 贴图覆盖 10 m，深度范围 20 m</text>

  <!-- 右侧：Bias 成因 -->
  <rect x="410" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="595" y="46" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">Bias 成因：一个 texel 内的深度斜率</text>
  <text x="595" y="68" font-size="10" fill="var(--svg-muted)" text-anchor="middle">光源自上而下：表面倾斜 θ，一个 texel 宽度 w_s 内深度变化 Δz</text>

  <!-- 光线箭头 -->
  <line x1="480" y1="86" x2="480" y2="108" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#sh-amb)"/>
  <line x1="585" y1="86" x2="585" y2="108" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#sh-amb)"/>
  <line x1="690" y1="86" x2="690" y2="108" stroke="var(--svg-amber)" stroke-width="1.6" marker-end="url(#sh-amb)"/>
  <text x="752" y="100" font-size="10" fill="var(--svg-amber)" text-anchor="end">光线方向</text>

  <!-- 倾斜表面：从 (450,186) 到 (748,136) -->
  <line x1="450" y1="186" x2="748" y2="136" stroke="var(--svg-ink)" stroke-width="2.2"/>
  <text x="742" y="128" font-size="10" fill="var(--svg-ink)" text-anchor="end">表面</text>

  <!-- texel 边界（竖直虚线）与 Δz -->
  <line x1="540" y1="120" x2="540" y2="171" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="630" y1="120" x2="630" y2="156" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="540" y1="171" x2="664" y2="171" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="630" y1="156" x2="664" y2="156" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="3 3"/>
  <line x1="656" y1="156" x2="656" y2="171" stroke="var(--svg-rose)" stroke-width="1.8" marker-start="url(#sh-ink)" marker-end="url(#sh-ink)"/>
  <text x="666" y="168" font-size="10" fill="var(--svg-rose)" text-anchor="start">Δz</text>

  <!-- w_s 双箭头 -->
  <line x1="540" y1="196" x2="630" y2="196" stroke="var(--svg-accent)" stroke-width="1.6" marker-start="url(#sh-ink)" marker-end="url(#sh-ink)"/>
  <text x="585" y="212" font-size="10" fill="var(--svg-accent)" text-anchor="middle">w_s = 10 m / 1024 ≈ 9.77 mm</text>

  <!-- 公式与数值 -->
  <text x="595" y="240" font-size="11" fill="var(--svg-ink)" text-anchor="middle">Δz ≈ w_s · tanθ，b_min = Δz / 20 m</text>
  <text x="595" y="260" font-size="10" fill="var(--svg-teal)" text-anchor="middle">θ = 60° → Δz = 16.9 mm → b_min ≈ 0.00085</text>
  <text x="595" y="278" font-size="10" fill="var(--svg-rose)" text-anchor="middle">θ = 80° → Δz = 55.4 mm → b_min ≈ 0.00277</text>

  <!-- bias 区间条 -->
  <text x="595" y="298" font-size="10" fill="var(--svg-muted)" text-anchor="middle">bias 取值区间</text>
  <rect x="440" y="305" width="76" height="20" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1"/>
  <rect x="516" y="305" width="144" height="20" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <rect x="660" y="305" width="100" height="20" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="478" y="319" font-size="10" fill="var(--svg-rose)" text-anchor="middle">acne</text>
  <text x="588" y="319" font-size="10" fill="var(--svg-green)" text-anchor="middle">安全区</text>
  <text x="710" y="319" font-size="10" fill="var(--svg-amber)" text-anchor="middle">悬浮</text>
  <text x="478" y="337" font-size="10" fill="var(--svg-muted)" text-anchor="middle">偏小</text>
  <text x="588" y="337" font-size="10" fill="var(--svg-muted)" text-anchor="middle">按斜率自适应</text>
  <text x="710" y="337" font-size="10" fill="var(--svg-muted)" text-anchor="middle">peter-panning</text>
</svg>
```

> [!IMPORTANT]
> 不要把教程里的 `bias = 0.005` 当成普适常数。归一化 bias 的量纲取决于深度范围、覆盖宽度、分辨率与光源倾角：同一个 `0.005` 在 20 m 深度范围下是 10 cm，在 2 m 下只有 1 cm。正确做法是先估算 `w_s * tan(theta) / z_range`，再以 slope-scaled 形式实现并配合 normal offset 微调。

---

## 完整可运行代码：光照、法线矩阵、TBN 与阴影偏移

下面的零依赖 Python 3 程序复现本章全部手算数值：Phong / Blinn-Phong 对比、完整局部光照、`(M⁻¹)ᵀ` 验证、TBN 求解与法线解码，以及阴影 bias 估算。它不需要 GPU，也不依赖第三方库，适合在面试前或接入新引擎前当作“数值基线”跑一遍。

```python
import math


def sub(a, b):
    return tuple(x - y for x, y in zip(a, b))


def add(a, b):
    return tuple(x + y for x, y in zip(a, b))


def mul(a, s):
    return tuple(x * s for x in a)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def normalize(a):
    return mul(a, 1.0 / math.sqrt(dot(a, a)))


def mat3_inv(m):
    """3x3 求逆：伴随矩阵法，退化矩阵会得到 inf/nan 便于暴露问题"""
    a, b, c = m[0]
    d, e, f = m[1]
    g, h, i = m[2]
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    cof = [
        [e * i - f * h, -(d * i - f * g), d * h - e * g],
        [-(b * i - c * h), a * i - c * g, -(a * h - b * g)],
        [b * f - c * e, -(a * f - c * d), a * e - b * d],
    ]
    return [[cof[c][r] / det for c in range(3)] for r in range(3)]


def normal_matrix(m):
    """法线矩阵 (M^-1)^T：只取模型矩阵的 3x3 线性部分"""
    inv = mat3_inv(m)
    return [[inv[c][r] for c in range(3)] for r in range(3)]


def transform(m, v):
    return tuple(sum(m[r][c] * v[c] for c in range(3)) for r in range(3))


def fmt3(v):
    return "(" + ", ".join(f"{x + 0.0:.4f}" for x in v) + ")"


def phong_vs_blinn():
    beta = math.radians(15.0)
    alpha = 2.0 * beta
    print("Phong/Blinn at beta=15deg (alpha=30deg):")
    print(f"  Phong n=32 : cos(alpha)^n = {math.cos(alpha) ** 32:.5f}")
    print(f"  Blinn n=32 : cos(beta)^n  = {math.cos(beta) ** 32:.5f}")
    print(f"  Blinn n=128: cos(beta)^n  = {math.cos(beta) ** 128:.5f}")


def shade_example():
    n = (0.0, 0.0, 1.0)
    l = normalize((0.6, 0.0, 0.8))
    v = (0.0, 0.0, 1.0)
    kd, ks, intensity = 0.6, 0.4, 3.0
    ndotl = dot(n, l)
    r = sub(mul(n, 2.0 * ndotl), l)
    h = normalize(add(l, v))
    ndoth = dot(n, h)
    diffuse = kd * intensity * ndotl
    phong = ks * intensity * (dot(r, v) ** 32)
    blinn128 = ks * intensity * (ndoth ** 128)
    blinn32 = ks * intensity * (ndoth ** 32)
    print(f"n.l={ndotl:.4f}  n.h={ndoth:.4f}  r.v={dot(r, v):.4f}")
    print(f"diffuse={diffuse:.5f}  phong_spec={phong:.5f}  "
          f"blinn128_spec={blinn128:.5f}  blinn32_spec={blinn32:.5f}")
    print(f"total: Phong={diffuse + phong:.5f}  "
          f"Blinn128={diffuse + blinn128:.5f}  Blinn32={diffuse + blinn32:.5f}")


def normal_matrix_demo():
    m = [[2.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
    nmat = normal_matrix(m)
    n0 = normalize((1.0, 1.0, 0.0))
    t0 = (1.0, -1.0, 0.0)
    t2 = transform(m, t0)
    wrong = normalize(transform(m, n0))
    right = normalize(transform(nmat, n0))
    print("normal matrix =",
          [[round(x + 0.0, 1) for x in row] for row in nmat])
    print(f"wrong n={fmt3(wrong)}  n.t'={dot(wrong, t2):.4f}")
    print(f"right n={fmt3(right)}  n.t'={dot(right, t2):.4f}")


def tbn_demo():
    p0, p1, p2 = (0.0, 0.0, 0.0), (2.0, 0.0, 0.0), (0.0, 2.0, 2.0)
    uv0, uv1, uv2 = (0.0, 0.0), (1.0, 0.0), (0.5, 1.0)
    e1, e2 = sub(p1, p0), sub(p2, p0)
    du1, dv1 = uv1[0] - uv0[0], uv1[1] - uv0[1]
    du2, dv2 = uv2[0] - uv0[0], uv2[1] - uv0[1]
    det = du1 * dv2 - du2 * dv1
    t = mul(sub(mul(e1, dv2), mul(e2, dv1)), 1.0 / det)
    b = mul(add(mul(e1, -du2), mul(e2, du1)), 1.0 / det)
    n = normalize(cross(e1, e2))
    tp = normalize(sub(t, mul(n, dot(n, t))))
    bp = normalize(cross(n, tp))
    handed = 1 if dot(bp, b) > 0.0 else -1
    if handed < 0:
        bp = mul(bp, -1.0)
    print(f"det={det:.1f}  T={fmt3(t)}  B={fmt3(b)}  N={fmt3(n)}")
    print(f"T'={fmt3(tp)}  B'={fmt3(bp)}  handedness={handed:+d}")
    tex = (0.60, 0.70, 0.90)
    nt = normalize(tuple(2.0 * c - 1.0 for c in tex))
    world = normalize(add(add(mul(tp, nt[0]), mul(bp, nt[1])), mul(n, nt[2])))
    print(f"decode RGB{tex} -> n_t={fmt3(nt)}")
    print(f"world normal = {fmt3(world)}")


def shadow_bias_demo():
    texel = 10.0 / 1024.0
    depth_range = 20.0
    for elevation in (30.0, 10.0):
        theta = 90.0 - elevation
        dz = texel * math.tan(math.radians(theta))
        print(f"elev={elevation:>4.1f}deg  theta={theta:>4.1f}deg  "
              f"dDepth={dz * 1000.0:6.2f}mm  "
              f"min_bias={dz / depth_range:.6f}")


if __name__ == "__main__":
    phong_vs_blinn()
    shade_example()
    normal_matrix_demo()
    tbn_demo()
    shadow_bias_demo()
```

预期输出如下：

```text
Phong/Blinn at beta=15deg (alpha=30deg):
  Phong n=32 : cos(alpha)^n = 0.01002
  Blinn n=32 : cos(beta)^n  = 0.32976
  Blinn n=128: cos(beta)^n  = 0.01183
n.l=0.8000  n.h=0.9487  r.v=0.8000
diffuse=1.44000  phong_spec=0.00095  blinn128_spec=0.00141  blinn32_spec=0.22236
total: Phong=1.44095  Blinn128=1.44141  Blinn32=1.66236
normal matrix = [[0.5, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
wrong n=(0.8944, 0.4472, 0.0000)  n.t'=1.3416
right n=(0.4472, 0.8944, 0.0000)  n.t'=0.0000
det=1.0  T=(2.0000, 0.0000, 0.0000)  B=(-1.0000, 2.0000, 2.0000)  N=(0.0000, -0.7071, 0.7071)
T'=(1.0000, 0.0000, 0.0000)  B'=(0.0000, 0.7071, 0.7071)  handedness=+1
decode RGB(0.6, 0.7, 0.9) -> n_t=(0.2182, 0.4364, 0.8729)
world normal = (0.2182, -0.3086, 0.9258)
elev=30.0deg  theta=60.0deg  dDepth= 16.91mm  min_bias=0.000846
elev=10.0deg  theta=80.0deg  dDepth= 55.38mm  min_bias=0.002769
```

`wrong` 与 `right` 两行的 `n.t'` 对比（`1.3416` 对 `0.0000`）把“法线矩阵必须用逆转置”从口诀变成了可验证的事实；其余输出与本章折叠块中的手算一一对应，改动任意一个输入量都能立刻看到结果怎么变。

---

## 面试高频与速查

**Q：法线矩阵为什么是模型矩阵的逆转置？切线为什么不用？**
A：切线是方向量，随模型矩阵 `M` 变换；法线由“与所有切线正交”定义。若法线也用 `M`，`(Mn)·(Mt) = nᵀMᵀMt`，只有 `M` 正交时才为零。要让 `n'·t' = 0` 恒成立，必须令 `n' = (M⁻¹)ᵀn`。切线是切空间里的普通基向量，直接乘 `M` 即可；非均匀缩放下 T 与 N 不再正交，需要在片元里重新正交化 TBN。

**Q：法线矩阵为什么在 CPU 算，不在片元里算？**
A：每个像素求一次矩阵逆开销大且没必要；模型矩阵一帧只变一次，CPU 侧 `transpose(inverse(mat3(model)))` 一次，作为 uniform 传入即可。片元里只做一次 `normalize`。

**Q：Blinn-Phong 和 Phong 的指数是什么关系？换模型要注意什么？**
A：小角近似下，半程角约等于反射角的一半，`cosⁿ(2β) ≈ cosⁿ′(β)` 给出 `n′ ≈ 4n`；但这是近似，角度越大偏差越明显，掠射角下 Blinn 的高光瓣更宽。迁移参数时不要照抄指数，按“同样高光宽度”重新标定，最好直接对比渲染结果。

**Q：半程向量为什么能表示高光？**
A：若一块微表面的法线恰为 `h`，它能把光线从 `l` 镜面反射到 `v`；所以 `dot(n,h)` 的幂可以读成“有多少微表面法线朝向 `h`”。这就是微表面法线分布函数 D(h) 的雏形，第 8 章会把它严格化。

**Q：Gouraud 和 Phong 着色怎么选？**
A：Gouraud 逐顶点算光照，插值顶点色，便宜但高光可能丢失、出现 Mach 带；Phong 逐片元插值法线后求值，是法线贴图与高质量高光的前提。现代管线默认逐片元；低端设备远景、烘焙场景可以逐顶点。Flat 只适合硬边低模或风格化需求。

**Q：法线贴图为什么偏蓝？为什么不能当 sRGB 贴图？**
A：切线空间里无扰动的法线是 `(0,0,1)`，映射到 RGB 是 `(0.5,0.5,1)`，所以整体蓝紫。它是方向数据而不是颜色，必须按 Linear/Non-Color 采样；误做 sRGB 解码会改变方向分布，表现为发灰、发飘、凹凸变浅。

**Q：OpenGL 和 DirectX 的法线贴图绿色通道为什么相反？**
A：两套 API/资产的切线空间约定不同，OpenGL/glTF 通常 +Y 向上、DirectX 通常 +Y 向下（贴图对应 V 方向不同）。同一张贴图跨管线使用时要翻转绿色通道，否则受光方向上下颠倒。导入器里通常有 `Flip Green Channel` 开关。

**Q：shadow acne 和 peter-panning 怎么区分、怎么调？**
A：acne 是表面自遮挡产生的规则条纹，说明 bias 太小、掠射角太斜或深度精度不足；peter-panning 是接触处阴影与物体分离、像悬浮，说明 bias 过大或 normal offset 过量。先按 `w_s * tan(theta) / z_range` 估算，再用 slope-scaled bias + normal offset；还不行就提高阴影图分辨率、收紧视锥或分 CSM。

**Q：高光出现在背光面，或者高光闪成 NaN，可能是什么问题？**
A：只算了 `dot(N,H)` 而没有用 `dot(N,L) > 0`、`dot(N,V) > 0` 门控，背光面也会出高光；`H = L+V` 在视线与光线反向时长度接近 0，归一化会除零，需要长度阈值兜底。另外插值后的法线没有归一化，也会让高光随距离漂移、闪烁。

**Q：镜像（负缩放）时法线怎么处理？**
A：逆转置给出的方向仍正确，但三角形绕序翻转，背面剔除与双面材质的法线朝向要同步处理；否则会出现“模型进去后一半脸黑了”或法线朝内。切线的手性 `w` 也要配合翻转。

**一句话记住：**

- 法线用逆转置、切线用模型矩阵；片元里所有法线、光线、视线一律 `normalize`。
- Blinn-Phong 的指数约是 Phong 的 4 倍，换模型先重标定再谈“高光不对”。
- 法线贴图三件事：Linear 采样、绿色通道约定、切线手性 `w`。
- 阴影先估 `w_s * tan(theta) / depth_range`；宁可 slope-scaled + normal offset，也不要盲调一个全局常数。
- 高光异常先查门控（`n·l`、`n·v`）和归一化，再查光照参数。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 非均匀缩放后高光错位、法线不再垂直表面 | 用法线直接乘模型矩阵 `M` | 用 `transpose(inverse(mat3(model)))`；片元中重新归一化；切线用 `M`，法线按对偶规则处理 |
| 大平面中央无高光，只有顶点附近发亮 | Gouraud 逐顶点光照，峰值落在三角形内部被抹平 | 改为逐片元着色；高光指数大或使用法线贴图时必须逐片元 |
| 法线贴图“凹凸颠倒”或左右光照不对称 | 切线手性 `w` 未处理、绿色通道约定相反、或贴图被当作 sRGB | 统一 OpenGL / DirectX 绿色通道约定；用 `w` 修正副切线；法线贴图设为线性格式 |
| 高光出现在背光面或轮廓外 | Blinn-Phong 只算 `n·h`，未门控可见性 | 同时要求 `n·l > 0`、`n·v > 0`，并乘阴影可见性 |
| 阴影表面出现规则条纹（acne） | bias 小于 texel 深度斜率，或掠射光下用固定小 bias | 用 slope-scaled bias 或 normal offset；提高分辨率、收紧光源视锥；闭合物体前向面剔除 |
| 阴影与接触处脱节、物体像悬浮 | bias 过大或 normal offset 过量 | 按 `w_s * tan(theta)` 定量估算；优先 normal offset 与更高级联 |
| 高光闪烁或出现 `NaN` | 半程向量 `l + v` 接近零时除零，或法线未归一化 | 长度小于阈值时跳过镜面项；保证法线、视线、光线均为单位向量 |
| 低模高光形状随视角“跳变” | 逐顶点插值把非线性高光抹平，相机移动时峰值在三角形间跳 | 改逐片元；若必须逐顶点，降低高光指数或接受近似 |
| 模型导入后整体发灰、凹凸变浅 | baseColor 或法线贴图被按错误色彩空间解码 | 颜色贴图 sRGB、数据贴图 Linear；在引擎里检查贴图导入设置 |

### 排错命令与定位步骤

1. **先对齐数值基线。** 把本章“完整可运行代码”保存为 `cg05_verify.py` 后运行 `python cg05_verify.py`，确认 `wrong/right` 两行的 `n.t'` 是 `1.3416/0.0000`、bias 输出是 `0.000846/0.002769`。数值对不上时先别怀疑引擎，先查手算输入的缩放、角度和深度范围是否一致。
2. **给 shader 加调试通道。** 依次输出世界法线 `vec4(N * 0.5 + 0.5, 1.0)`、`vec3(ndl)`、`vec3(spec)`：法线通道应平滑连续（非均匀缩放后应垂直表面）；`ndl` 通道应只在受光面亮；`spec` 通道应只在高光点附近亮。哪一通道先坏，问题就在对应输入或矩阵。
3. **用断言体检法线矩阵。** 在 CPU 侧对非均匀缩放模型取一个切向量与法线，断言 `abs(dot(normalize((M⁻¹)ᵀn), normalize(Mt))) < 1e-4`；再断言“直接乘 M”的结果明显大于阈值（例如 0.1）。把这条断言接进资产导入测试，比上线后看画面可靠。
4. **隔离阴影问题。** 先只显示阴影可见性（`fragColor = vec4(vec3(vis), 1.0)`）：条纹说明 bias 偏小或深度精度不足；接触处整体脱开说明 bias 或 normal offset 偏大。固定相机和光源，把 bias 从 `0.0005` 扫到 `0.01`，观察 acne 消失与 peter-panning 出现的临界点，选两者之间的值。
5. **抓帧看 Pass 1。** 用 RenderDoc（Windows/Linux 桌面）或 Xcode GPU Capture（macOS/iOS）/ Android GPU Inspector 抓一帧，检查阴影 Pass 的深度目标格式、分辨率、视图矩阵与剔除状态。阴影图里没有正确物体，后面怎么调 bias 都是白费。

### 工程实践建议

- 法线矩阵由引擎或 CPU 预计算，不要逐片元求逆；把 `normalize` 当成片元法线的强制步骤。
- 把法线贴图、粗糙度、金属度等数据贴图统一标为 Linear/Non-Color，颜色贴图统一 sRGB，并在资产导入规范里写死。
- 明确项目的切线空间约定（MikkTSpace、绿色通道方向、手性存哪），并在导入器里做一次转换，而不是在 shader 里到处打补丁。
- 阴影偏置按场景参数估算，不跨项目复制常数；优先 slope-scaled bias + normal offset，配合级联阴影与合理的深度格式。
- 给 shader 留调试开关（法线、N·L、高光、阴影可见性），并准备一个带非均匀缩放与镜像 UV 的测试模型。
- 把本章的数值基线脚本接入 CI；改光照参数或矩阵约定时，先跑数值、再看截图。

---

## 实战小任务

**目标（约 20 分钟）：写一个“法线与阴影体检器”**，把你即将接入引擎的模型矩阵与阴影参数先算一遍，确认法线变换和 bias 估算没选错。

**步骤：**

1. 新建 `cg05_check.py`，粘贴下面的代码（零依赖，Python 3.8+ 可运行）。它做两件事：用非均匀缩放矩阵验证 `M` 与 `(M⁻¹)ᵀ` 两种法线变换；按光源仰角估算 slope-scaled bias。
2. 运行 `python cg05_check.py`，对照预期输出。
3. 把代码里的 `M` 改成你项目里真实模型的缩放/剪切矩阵，把阴影参数改成你的光源覆盖范围、分辨率、深度范围，再运行一次。
4. 把输出里“正确法线”与“切线”的点积、以及各仰角所需的最小 bias 记进资产/场景检查表。

```python
import math


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def normalize(v):
    length = math.sqrt(dot(v, v))
    return tuple(x / length for x in v)


def mat_vec(M, v):
    """M 按行存储，返回 M @ v。"""
    return tuple(dot(row, v) for row in M)


def normal_matrix(M):
    """本例 M = diag(2,1,1)，直接手写 (M^-1)^T，避免引入 numpy。"""
    return [[1.0 / M[0][0], 0.0, 0.0],
            [0.0, 1.0 / M[1][1], 0.0],
            [0.0, 0.0, 1.0 / M[2][2]]]


M = [[2.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
n = normalize((1.0, 1.0, 0.0))
t = (1.0, -1.0, 0.0)

t2 = mat_vec(M, t)                                   # 切线：用 M
n_wrong = normalize(mat_vec(M, n))                   # 错误：法线也用 M
n_right = normalize(mat_vec(normal_matrix(M), n))    # 正确：法线用 (M^-1)^T

print(f"t' = {t2}")
print(f"wrong n' = {tuple(round(x, 4) for x in n_wrong)}  "
      f"dot(t') = {dot(n_wrong, t2):.4f}")
print(f"right n' = {tuple(round(x, 4) for x in n_right)}  "
      f"dot(t') = {dot(n_right, t2):.6f}")


def min_bias(w_light, res, z_range, elevation_deg):
    """w_light/z_range 单位 m；返回值是归一化深度单位下的 bias 下限。"""
    ws = w_light / res
    theta = math.radians(90.0 - elevation_deg)   # 入射角 = 90° - 光源仰角
    return ws * math.tan(theta) / z_range


for elev in (60, 30, 10):
    print(f"elev={elev:2d}deg  min_bias={min_bias(10.0, 1024, 20.0, elev):.6f}")
```

**预期输出：**

```text
t' = (2.0, -1.0, 0.0)
wrong n' = (0.8944, 0.4472, 0.0)  dot(t') = 1.3416
right n' = (0.4472, 0.8944, 0.0)  dot(t') = 0.0000
elev=60deg  min_bias=0.000282
elev=30deg  min_bias=0.000846
elev=10deg  min_bias=0.002769
```

**验收标准：**

- “错误法线”与切线的点积约为 `1.3416`，“正确法线”与切线的点积在 `1e-6` 量级（浮点误差允许 `0.0000` 显示）。
- 三个仰角的 bias 与手算一致：仰角越低（越掠射），所需 bias 越大。
- 换成你项目的真实参数后，能说出“当前固定 bias 是否够用、接触阴影会不会浮”。

**可选扩展：**

- 把 `M` 换成带剪切的矩阵（如 `[[1,1,0],[0,2,0],[0,0,1]]`），用 `numpy.linalg.inv` 求逆转置，验证结论仍成立（本章练习 1 即此例）。
- 给脚本加上“由三角形位置与 UV 解 TBN”的函数，输出正交化前后的点积；对照本章折叠块手算。
- 把估算结果接进你的引擎场景配置，写一个“bias 随仰角自动取值”的小工具，并记录验收截图。

---

## 本章小结

- **局部光照**：出射 = 环境 + 漫反射 + 高光；Lambert 余弦决定接收能量，`max(0, n·l)` 与 `n·v` 门控不能省；Blinn-Phong 用半程向量省去反射向量，指数约为 Phong 的 4 倍，跨模型要重新标定。
- **法线矩阵**：切线乘 `M`、法线乘 `(M⁻¹)ᵀ`；仅旋转/均匀缩放时两者方向一致，非均匀缩放或剪切时必须逆转置；CPU 预计算，片元重新归一化。
- **着色频率**：逐顶点插值的是颜色（Gouraud），逐片元插值的是法线（Phong）；高光指数大、法线贴图、大平面低模必须逐片元。
- **TBN 与法线贴图**：由位置与 UV 偏导解 T、B，再对 N 正交化并处理手性；法线贴图偏蓝是因为切线空间默认法线是 `(0,0,1)`；务必 Linear 采样、统一绿色通道。
- **阴影贴图**：Pass 1 存最近深度，Pass 2 比较 `d_frag` 与 `D(u,v)+b`；acne 与 peter-panning 是 bias 过小/过大的两端；用 `w_s * tan(theta) / z_range` 估量级，优先 slope-scaled + normal offset。
- **排错顺序**：先数值基线，再调试通道（法线 → N·L → spec → 阴影可见性），最后查矩阵、贴图色彩空间与引擎导入约定。下一章会把这套经验公式换成严格的辐射度量学语言，为路径追踪与 PBR 打地基。

---

## 动手练习与思考题

**练习 1（剪切矩阵下的法线矩阵）**：设模型矩阵的线性部分为

$$
M = \begin{bmatrix} 1 & 1 & 0 \\ 0 & 2 & 0 \\ 0 & 0 & 1 \end{bmatrix}
$$

法线 $\mathbf{n}=(0,1,0)$，切向量 $\mathbf{t}=(1,0,0)$。分别用 $M$ 与 $(M^{-1})^\top$ 变换法线，验证哪一个与 $\mathbf{t}'=M\mathbf{t}$ 保持正交。

<details>
<summary>参考答案与解题思路</summary>

切线变换：$\mathbf{t}'=M(1,0,0)^\top=(1,0,0)^\top$。

**错误做法**：$M\mathbf{n}=(1,2,0)$，归一化得

$$
\mathbf{n}_{\text{wrong}}=\frac{1}{\sqrt{5}}(1,2,0)\approx(0.4472,0.8944,0)
$$

与 $\mathbf{t}'$ 点积为 $0.4472\ne0$，不再垂直。

**正确做法**：求逆得

$$
M^{-1}=\begin{bmatrix}1&-0.5&0\\0&0.5&0\\0&0&1\end{bmatrix},
\qquad
(M^{-1})^\top=\begin{bmatrix}1&0&0\\-0.5&0.5&0\\0&0&1\end{bmatrix}
$$

于是 $(M^{-1})^\top\mathbf{n}=(0,0.5,0)$，归一化得 $(0,1,0)$，与 $\mathbf{t}'$ 的点积为 $0$。这个矩阵沿 $Y$ 拉伸两倍并带 $X$ 向剪切，原始法线恰好是拉伸方向的垂直方向，所以正确法线保持 $(0,1,0)$，而直接用 $M$ 会把法线错误地拽向 $(1,2,0)$。

</details>

**练习 2（Phong 与 Blinn-Phong 的指数匹配）**：设半程角 $\beta=20^\circ$（对应 $\alpha=40^\circ$），Phong 指数 $n=64$。求：(a) $\cos^{64}40^\circ$；(b) $\cos^{64}20^\circ$；(c) 使 Blinn 与 Phong 在该角度相等的 $n'$。

<details>
<summary>参考答案与解题思路</summary>

(a) $\cos40^\circ\approx0.766044$，$\ln(\cos^{64}40^\circ)=64\times(-0.26651)\approx-17.0566$，故

$$
\cos^{64}40^\circ\approx3.91\times10^{-8}
$$

(b) $\cos20^\circ\approx0.939693$，$\ln(0.939693)\approx-0.06218$，故

$$
\cos^{64}20^\circ\approx e^{-3.9795}\approx0.01867
$$

同样的指数下 Blinn 高光比 Phong 强约 $4.8\times10^5$ 倍。

(c) 令 $\cos^{n'}20^\circ=\cos^{64}40^\circ$，取对数：

$$
n'=\frac{64\ln(\cos40^\circ)}{\ln(\cos20^\circ)}=\frac{64\times(-0.26651)}{-0.06218}\approx274.3
$$

取 $n'=274$ 时 $\cos^{274}20^\circ\approx3.96\times10^{-8}$，与 Phong 的 $3.91\times10^{-8}$ 接近。可见“$4$ 倍指数”只是小角近似，角度越大偏差越明显，跨模型迁移参数应做数值标定。

</details>

**练习 3（UV 镜像时的 TBN 与手性）**：取三角形 $\mathbf{p}_0=(0,0,0)$、$\mathbf{p}_1=(1,0,0)$、$\mathbf{p}_2=(0,1,0)$，UV 为 $(0,0)$、$(0,1)$、$(1,0)$（$u$、$v$ 与顶点顺序互换）。求 $\mathbf{T}$、$\mathbf{B}$、$\mathbf{N}$、正交化后的 $\mathbf{T}'$、$\mathbf{B}'$ 与手性 $w$，并说明忽略 $w$ 的后果。

<details>
<summary>参考答案与解题思路</summary>

边向量：$\mathbf{e}_1=(1,0,0)$、$\mathbf{e}_2=(0,1,0)$；UV 差：$\Delta u_1=0,\Delta v_1=1,\Delta u_2=1,\Delta v_2=0$。

$$
D = 0\times0-1\times1=-1
$$

代入公式：

$$
\mathbf{T}=\frac{0\cdot\mathbf{e}_1-1\cdot\mathbf{e}_2}{-1}=(0,1,0),\qquad
\mathbf{B}=\frac{-1\cdot\mathbf{e}_1+0\cdot\mathbf{e}_2}{-1}=(1,0,0)
$$

几何法线 $\mathbf{N}=\operatorname{normalize}(\mathbf{e}_1\times\mathbf{e}_2)=(0,0,1)$。三者已两两正交，故 $\mathbf{T}'=(0,1,0)$。

叉积补出的副切线为 $\mathbf{N}\times\mathbf{T}'=(0,0,1)\times(0,1,0)=(-1,0,0)$，而原始 $\mathbf{B}=(1,0,0)$，故

$$
w=\operatorname{sign}\big(\mathbf{B}\cdot(\mathbf{N}\times\mathbf{T}')\big)=-1,\qquad
\mathbf{B}'=w(\mathbf{N}\times\mathbf{T}')=(1,0,0)
$$

若忽略手性直接取 $\mathbf{N}\times\mathbf{T}'=(-1,0,0)$，切线空间 $Y$ 轴相对真实 $v$ 方向翻转 $180^\circ$，法线贴图绿色通道的扰动左右反向，凸起会被解释成凹陷。$D=-1$ 正是镜像 UV 的判据。

</details>

**练习 4（阴影贴图的 bias 估算）**：设平行光阴影贴图为 $2048\times2048$，正交视锥覆盖 $8\ \mathrm{m}$，深度范围 $50\ \mathrm{m}$，光源仰角 $15^\circ$（$\theta=75^\circ$）。忽略量化误差，求 $w_s$、$\Delta z$、$b_{\min}$，并与本章算例（$1024^2$ 覆盖 $10\ \mathrm{m}$、深度 $20\ \mathrm{m}$、仰角 $30^\circ$，$b_{\min}\approx0.000846$）比较。

<details>
<summary>参考答案与解题思路</summary>

(a) $w_s=8/2048=0.00390625\ \mathrm{m}\approx3.906\ \mathrm{mm}$。

(b) $\tan75^\circ\approx3.7321$，故

$$
\Delta z\approx w_s\tan\theta=3.906\ \mathrm{mm}\times3.7321\approx14.58\ \mathrm{mm}
$$

(c) 归一化到 $50\ \mathrm{m}$：

$$
b_{\min}=\frac{14.58\ \mathrm{mm}}{50000\ \mathrm{mm}}\approx2.92\times10^{-4}
$$

(d) 本题的 $b_{\min}$ 约为本章算例的 $1/2.9$，尽管光源更低（$\theta$ 更大）。原因是三个因素的乘积：texel 世界尺寸缩小到 $0.4$ 倍（$3.9\ \mathrm{mm}$ 对 $9.77\ \mathrm{mm}$），$\tan\theta$ 增大到约 $2.15$ 倍（$3.73$ 对 $1.73$），深度范围增大到 $2.5$ 倍（$50\ \mathrm{m}$ 对 $20\ \mathrm{m}$），综合为 $0.4\times2.15/2.5\approx0.344$，与 $2.92/8.46\approx0.345$ 吻合。提高分辨率改善的是空间精度，扩大深度范围只是稀释归一化数值；工程上应按世界空间的 $\Delta z$ 思考，避免被单位迷惑。

</details>
