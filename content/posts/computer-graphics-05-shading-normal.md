---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 5
series_title: 计算机图形学
tags: [计算机图形学, PBR, 光线追踪, 渲染]
title: 计算机图形学 05 · 局部光照、法线变换与切线空间
summary: 从 Lambert 余弦定律与 Phong/Blinn-Phong 高光模型出发，严格推导法线矩阵 (M^{-1})^T、Gouraud 与 Phong 着色频率差异、TBN 切线空间与法线贴图，并剖析阴影贴图流程与 Bias 成因。
---

## 本章目标与前置知识

前四章解决了“像素是否可见、落在屏幕何处、被谁遮挡、纹理怎样采样”的问题，但片元颜色仍是一个待定的未知数。本章回答渲染的核心问题：**给定表面法线、光源方向与观察方向，这个点向相机方向反射多少光？** 我们以 Lambert 余弦定律和 Phong / Blinn-Phong 为起点，并处理三个反复出现的工程难题：非均匀缩放后的法线变换、Gouraud 与 Phong 的着色频率差异、以及切线空间法线贴图与阴影贴图的偏置成因。

学完本章后，你应当能够：

1. 由投影面积守恒推导 Lambert 余弦定律 $E = E_\perp \cos\theta$，写出并手算 Phong / Blinn-Phong 局部光照。
2. 解释半程向量近似的几何来源、高光指数 $4$ 倍关系及掠射角下的偏差。
3. 用隐式曲面梯度、叉积恒等式与切线不变性证明法线矩阵 $(M^{-1})^\top$，并构造反例。
4. 定量比较 Gouraud 与 Phong 着色，解释高光丢失、Mach 带与逐片元求值的代价。
5. 由三角形的三维位置与 UV 偏导求解 TBN，完成正交化、手性判定与法线贴图解码。
6. 描述阴影贴图两趟流程，定量分析 acne 与 peter-panning 的成因并选择 bias 策略。

前置知识：第 1 章的反射向量与点积投影、第 2 章的模型矩阵、第 3 章的 $\frac{1}{z}$ 透视矫正插值、第 4 章的纹理采样。

---

## 局部光照：Lambert 余弦定律与 Phong 反射模型

### Lambert 余弦定律的投影面积推导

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

### Phong 反射模型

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

### Blinn-Phong：半程向量近似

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

---

## Phong 与 Blinn-Phong：高光形状比较与数值算例

### 半程角与反射角的关系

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

---

## 法线矩阵：为什么必须是 $(M^{-1})^\top$

### 法线是切空间的对偶向量

设模型矩阵的线性部分为 $M$（$3\times3$），平移为 $\mathbf{t}$。切向量是方向量，只受线性部分影响：$\mathbf{t}' = M\mathbf{t}$。法线的定义却是“与所有切向量正交”：$\mathbf{n}\cdot\mathbf{t}=0$。变换后要求 $\mathbf{n}'\cdot\mathbf{t}'=0$。若偷懒令 $\mathbf{n}'=M\mathbf{n}$，则

$$
\mathbf{n}'\cdot\mathbf{t}' = (M\mathbf{n})^\top(M\mathbf{t}) = \mathbf{n}^\top M^\top M\,\mathbf{t}
$$

只有当 $M^\top M = I$（旋转或镜像）时才为零。非均匀缩放时 $M^\top M \ne I$，原本垂直的切线与法线会被挤歪。下面给出三条互相印证的推导。

### 推导一：隐式曲面梯度（链式法则）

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

### 推导二：叉积与代数余子式矩阵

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

### 推导三：切线不变性验证

若 $\mathbf{n}=(M^{-1})^\top\mathbf{n}_0$、$\mathbf{t}'=M\mathbf{t}_0$ 且 $\mathbf{n}_0\cdot\mathbf{t}_0=0$，则

$$
\mathbf{n}\cdot\mathbf{t}' = \big((M^{-1})^\top\mathbf{n}_0\big)^\top(M\mathbf{t}_0) = \mathbf{n}_0^\top M^{-1}M\mathbf{t}_0 = \mathbf{n}_0\cdot\mathbf{t}_0 = 0
$$

正交性严格保持，说明这项变换确实是切空间的对偶变换。

### 反例与数值验证

取 $M=\operatorname{diag}(2,1,1)$（沿 $X$ 轴拉伸两倍），$\mathbf{n}=\frac{1}{\sqrt{2}}(1,1,0)$，$\mathbf{t}=(1,-1,0)$，则 $\mathbf{t}'=(2,-1,0)$。

- **错误做法**：$M\mathbf{n}=\frac{1}{\sqrt{2}}(2,1,0)$，归一化 $(0.8944,0.4472,0)$，与 $\mathbf{t}'$ 的点积为 $1.3416\ne0$，法线明显歪了。
- **正确做法**：$M^{-1}=\operatorname{diag}(0.5,1,1)$，$(M^{-1})^\top\mathbf{n}=\frac{1}{\sqrt{2}}(0.5,1,0)$，归一化 $(0.4472,0.8944,0)$，点积为 $0$。

几何直觉是：X 轴被拉长两倍后，原本 45° 倾斜的法线反而更靠近 Y 轴；法线分量按缩放因子的**倒数**变化。

### 工程实现与特殊情况

| 变换类型 | 法线变换 | 说明 |
| :--- | :--- | :--- |
| 刚体旋转 $M=R$ | $R$ | 正交矩阵满足 $R^{-\top}=R$ |
| 均匀缩放 $M=sR$ | $R$（方向不变） | $M^{-\top}=\frac{1}{s}R$，归一化后与 $R\mathbf{n}$ 同向 |
| 非均匀缩放 / 剪切 | $(M^{-1})^\top$ | 方向与 $M\mathbf{n}$ 不同，必须逆转置 |
| 镜像 $M=S_z$ | $M^{-\top}=M$ | 方向仍正确，但绕序反转，剔除需同步 |
| 含平移的 $4\times4$ | 左上 $3\times3$ 的逆转置 | 法线是 $w=0$ 的方向量 |

着色器里最稳妥的做法是**在 CPU 侧预计算** `transpose(inverse(mat3(model)))` 作为 uniform 传入，不要每个片元反复求逆；顶点阶段变换后的法线必须在片元阶段重新归一化，因为透视矫正插值得到的是线性组合。还要注意：切线是普通切向量，用 $M$ 变换；法线与副切线按对偶规则处理。非均匀缩放下二者不再垂直，因此 TBN 通常在世界空间由变换后的位置与 UV 重建，或使用前再次正交化。

---

## 着色频率：Gouraud 与 Phong 的差异

### 三种着色频率

同一个光照方程可以在流水线不同位置求值：

| 方案 | 求值位置 | 传递量 | 优点 | 典型缺陷 |
| :--- | :--- | :--- | :--- | :--- |
| Flat | 每三角形一次 | 面颜色 | 最快，可保留低模棱角 | 曲面明显多面体化 |
| Gouraud | 每顶点一次 | 顶点色，透视矫正插值 | 成本低，固定管线时代标准 | 三角形内部高光丢失、Mach 带 |
| Phong | 每片元一次 | 顶点法线，插值归一化后求值 | 逐像素高光，法线贴图必需 | 每像素一次完整光照 |

术语需澄清：**“Phong 光照模型”是反射公式，“Phong 着色”是逐片元插值法线再求值**。现代 GPU 所说的“Phong shading”通常是“逐片元 Blinn-Phong 光照”，讨论着色频率时务必区分。

### 高光在三角形内部丢失的定量例子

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

### Mach 带与逐片元求值

即便只是漫反射，Gouraud 的线性插值也会在三角形边界制造亮度斜率突变：真实 $\cos\theta$ 光滑，分段线性近似在顶点处折一次。人眼对一阶导数变化极其敏感，折线被强化成明暗条纹，即 **Mach 带**。Phong 把法线插值放在片元级，非线性光照函数逐像素重算，误差被压到像素尺度，Mach 带随之消失。

Gouraud 仍适用于低端移动设备、VR 一体机或远景物体，也可把静态光照烘焙进顶点色。但以下情况必须逐片元：使用法线贴图（扰动是逐纹素高频信息）；高光指数很高（高光宽度可能小于一个三角形）；大面积低模平面（顶点稀疏，插值误差明显）。现代管线默认在片元着色器计算光照，顶点着色器只传递世界位置、法线与切线。

---

## 切线空间 TBN 与法线贴图

### 为什么需要切线空间

法线贴图把表面法线的高频扰动编码进 RGB。若直接存世界空间法线，贴图只能用于固定朝向。更好的做法是存**切线空间（Tangent Space）**法线：以几何法线为 $Z$ 轴，纹理 $u$ 方向为 $X$ 轴、$v$ 方向为 $Y$ 轴。这样贴图与物体朝向解耦、可平铺复用；平坦法线 $(0,0,1)$ 映射为 $(0.5,0.5,1.0)$，因此蓝紫色调的法线贴图代表扰动很小。

### 由位置与 UV 偏导求解 $\mathbf{T}$ 与 $\mathbf{B}$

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

### Gram-Schmidt 正交化与手性

由上式算出的 $\mathbf{T},\mathbf{B}$ 来自 UV 映射，未必与 $\mathbf{N}=\operatorname{normalize}(\mathbf{e}_1\times\mathbf{e}_2)$ 严格正交（UV 拉伸、剪切、邻面平均都会引入偏差）。标准处理：

1. 把切线投影到切平面：$\mathbf{T}'=\operatorname{normalize}\big(\mathbf{T}-\mathbf{N}(\mathbf{N}\cdot\mathbf{T})\big)$；
2. 叉积补副切线：$\mathbf{B}_0=\mathbf{N}\times\mathbf{T}'$；
3. 用原始 $\mathbf{B}$ 判定手性：$w=\operatorname{sign}(\mathbf{B}\cdot\mathbf{B}_0)$，令 $\mathbf{B}'=w\mathbf{B}_0$。

$w=+1$ 表示 UV 未镜像，$w=-1$ 表示镜像（如对称建模翻转了 $u$）。工程上常把 $w$ 存入切线第四分量（glTF 的 `TANGENT.w`）。若忽略手性，镜像一侧法线贴图左右反转，光照会呈现“凹凸颠倒”。UV 退化（$D\approx0$）时切线无定义，应回退到与 $\mathbf{N}$ 垂直的任意单位向量。

### 法线贴图的编解码与空间变换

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
> **切线空间的约定差异**：OpenGL / glTF 默认 $+Y$ 向上，DirectX 默认 $+Y$ 向下，同一张贴图在两套约定下需翻转绿色通道。法线贴图存方向数据，必须声明为**线性（Linear / Non-Color）**格式；若被当作 sRGB 解码，法线整体偏斜，光照会显得“发灰、发飘”。第 8 章会把法线、金属度与粗糙度一起做通道打包。

---

## 阴影贴图：两趟流程与 Bias 分析

### 两趟渲染流程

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

### Bias 的成因：一个 texel 内的深度斜率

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

### 其他常见对策

1. **前向面剔除**：Pass 1 只渲染背面，让深度图记录后方表面，闭合物体的正面片元天然更近，可消除自阴影；单面几何（平板、植被卡片）需单独处理。
2. **提高分辨率与收紧光源视锥**：缩小 $w_s$ 最直接。平行光只覆盖当前可见场景，并可用级联阴影贴图（CSM）把视锥分成 3~4 级，近密远疏。
3. **深度精度**：强阴影场景建议 24 位或 32 位浮点深度；透视投影光源的深度非线性，bias 应换算到光源空间深度单位，不能照搬正交场景常数。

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
> 不要把教程里的 `bias = 0.005` 当成普适常数。归一化 bias 的量纲取决于深度范围、覆盖宽度、分辨率与光源倾角：同一个 `0.005` 在 20 m 深度范围下是 10 cm，在 2 m 下只有 1 cm。正确做法是先估算 $w_s\tan\theta/\Delta z_{\text{range}}$，再以 slope-scaled 形式实现并配合 normal offset 微调。

---

## 完整可运行代码：光照、法线矩阵、TBN 与阴影偏移

下面的零依赖 Python 3 程序复现本章全部手算数值：Phong / Blinn-Phong 对比、完整局部光照、$(M^{-1})^\top$ 验证、TBN 求解与法线解码，以及阴影 bias 估算。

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

`wrong` 与 `right` 两行的 `n.t'` 对比（$1.3416$ 对 $0.0000$）把“法线矩阵必须用逆转置”从口诀变成了可验证的事实。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 非均匀缩放后高光错位、法线不再垂直表面 | 用法线直接乘模型矩阵 $M$ | 用 `transpose(inverse(mat3(model)))`，片元中重新归一化；切线用 $M$，法线按对偶规则 |
| 大平面中央无高光，只有顶点附近发亮 | Gouraud 逐顶点光照，峰值落在三角形内部被抹平 | 改为逐片元着色；高光指数大或使用法线贴图时必须逐片元 |
| 法线贴图“凹凸颠倒”或左右光照不对称 | 切线手性 $w$ 未处理、绿色通道约定相反、或贴图被当作 sRGB | 统一 OpenGL / DirectX 绿色通道约定；用 $w$ 修正副切线；法线贴图设为线性格式 |
| 高光出现在背光面或轮廓外 | Blinn-Phong 只算 $\hat{\mathbf{n}}\cdot\hat{\mathbf{h}}$，未门控可见性 | 同时要求 $\hat{\mathbf{n}}\cdot\hat{\mathbf{l}}>0$、$\hat{\mathbf{n}}\cdot\hat{\mathbf{v}}>0$，并乘阴影可见性 |
| 阴影表面出现规则条纹（acne） | bias 小于 $w_s\tan\theta/\Delta z_{\text{range}}$，或掠射光下用固定小 bias | 用 slope-scaled bias 或 normal offset；提高分辨率、收紧光源视锥；闭合物体前向面剔除 |
| 阴影与接触处脱节、物体像悬浮 | bias 过大或 normal offset 过量 | 按 $w_s\tan\theta$ 定量估算；优先 normal offset 与更高级联 |
| 高光闪烁或出现 `NaN` | 半程向量 $\hat{\mathbf{l}}+\hat{\mathbf{v}}\approx\mathbf{0}$ 时除零，或法线未归一化 | 长度小于 $\varepsilon$ 时跳过镜面项；保证法线、视线、光线均为单位向量 |

---

## 本章小结

- **漫反射与高光**：Lambert 定律 $E=E_\perp\max(0,\hat{\mathbf{n}}\cdot\hat{\mathbf{l}})$ 来自投影面积守恒，$L_d=\frac{\rho}{\pi}E$ 中的 $\pi$ 来自半球积分；Phong 用 $(\hat{\mathbf{r}}\cdot\hat{\mathbf{v}})^\alpha$，Blinn-Phong 用 $(\hat{\mathbf{n}}\cdot\hat{\mathbf{h}})^\alpha$，相同高光宽度下指数约为 $4:1$。
- **法线矩阵**：隐式曲面链式法则给出 $\nabla F'=(M^{-1})^\top\nabla F$，叉积恒等式给出 $(M\mathbf{a})\times(M\mathbf{b})=\det(M)M^{-\top}(\mathbf{a}\times\mathbf{b})$，切线不变性验证 $(M^{-\top}\mathbf{n})\cdot(M\mathbf{t})=\mathbf{n}\cdot\mathbf{t}=0$。
- **着色频率**：Gouraud 插值顶点色，高光可能丢失并产生 Mach 带；Phong 逐片元插值法线后求值，是法线贴图与高光渲染的基础。
- **TBN**：由位置与 UV 差值解 $2\times2$ 方程组得到 $\mathbf{T},\mathbf{B}$，相对 $\mathbf{N}$ 正交化并修正手性；法线按 $\mathbf{n}_t=\operatorname{normalize}(2\mathbf{C}-\mathbf{1})$ 解码后经 TBN 变换到世界空间。
- **阴影贴图**：Pass 1 存最近深度，Pass 2 比较 $d_{\text{frag}}$ 与 $D(u,v)+b$；acne 源于 texel 内的深度斜率 $\Delta z\approx w_s\tan\theta$，过大 bias 造成 peter-panning。

下一章将把“光强”“能量”“方向分布”换成严格的辐射度量学语言，从立体角出发推导 BRDF 与 Kajiya 渲染方程，为光线追踪与 PBR 打下物理地基。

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
