---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 8
series_title: 计算机图形学
tags: [计算机图形学, PBR, 渲染, 全局光照]
title: 计算机图形学 08 · PBR 微表面模型、IBL 与全局光照
summary: 把 Blinn-Phong 升级为物理材质：Cook–Torrance、金属度-粗糙度、IBL 与实时 GI。附可运行验证与 mini IBL 项目：预滤波、DFG LUT、球体渲染和验收测试。
---

## 本章目标与前置知识

第 7 章的路径追踪器只会 Lambert 漫反射：金属没有反射、高光没有锐度、掠射角不会增亮，环境也只是一张天空贴图。本章把渲染方程里的 BRDF 从 `ρ/π` 升级为 **Cook–Torrance 微表面 BRDF**，再讲清金属度-粗糙度工作流、Split-Sum IBL 与实时全局光照全景。它是整门课的“收口章”：前面学过的辐射度量、渲染方程、采样、贴图与阴影，会在这里拼成一套能交付的 PBR 材质与 IBL 管线。

这一章的概念密度很高，但程序员真正要带走的是三件事：**材质参数怎么映射到 F0 与漫反射、IBL 的离线预计算和运行时查表分别算什么、出现“金属像塑料/粗糙度不对/环境反射发糊”时按什么顺序排查**。推导（微面通量、D·F·G、Split-Sum 拆分、DFG 积分）都在折叠块里；主流程给数据流、对照表、可运行代码，最后用一个完整的 `mini_ibl` 项目把环境预滤波、DFG LUT 和球体渲染串起来。

学完本章后，你应当能够：

1. 用非负、互易、能量守恒、Fresnel 四条约束检查一个 BRDF，并用白炉测试验收能量。
2. 写出并实现 Cook–Torrance 的 GGX `D`、Schlick `F`、Smith `G`，手算金球例、解释粗糙度导致的能量缺口。
3. 正确使用金属度-粗糙度工作流与贴图通道，定位“金属发灰”“粗糙度错位”“sRGB 贴图用错”等资产问题。
4. 画出 Split-Sum IBL 的数据流，实现预滤波环境、DFG LUT 与运行时合成，并用恒定环境解析值对拍。
5. 说清 PCSS、延迟渲染、SSAO、探针/DDGI/路径追踪的适用边界与常见失效。
6. 独立运行并验收 `mini_ibl` 项目，面试能回答 PBR 与 IBL 的高频题。

前置知识：第 7 章的渲染方程、蒙特卡洛积分与重要性采样；第 4 章的 Cubemap 与 Mipmap；第 2 章的法线与投影；第 5 章的 TBN 与阴影贴图。

---

## 程序员视角：这章用在哪

**这是“材质与光照”岗位的看家本领。** 游戏客户端/引擎（Unity URP/HDRP、Unreal、Godot、Filament）、三维可视化、数字孪生、汽车配置器、电商 3D 展示、AR/VR，都在用 metallic-roughness PBR + IBL。美术在 Substance、Blender 里做的 `baseColor/metallic/roughness/normal`，最终要经过你手里的导入设置、shader 和 IBL 贴图才能正确显示。真正的工作不是背 GGX 公式，而是：为什么金球渲出来发灰、为什么粗糙金属的反射“糊成一片”却没有能量损失、为什么环境贴图接缝明显、为什么 G-Buffer 带宽爆了、为什么 PCSS 阴影颗粒大。面试官问“PBR 怎么做的”，期待的是你从材质参数讲到 BRDF，再讲到 IBL 和验收方式，而不是复述一个公式。

**相邻方向与行业。** 离线渲染（Cycles、Arnold、RenderMan）和影视/广告/产品可视化依赖同一套 BRDF 与 IBL，只是更强调多次散射、光谱、降噪；3D 重建/NeRF/神经材质把 BRDF 当作要拟合的对象；WebGL/three.js、移动端引擎要用近似 IBL 和预计算；游戏工具链/资产管线需要写贴图检查脚本；硬件光追与 DDGI/ReSTIR 把本章的 IBL 与 GI 方案推向动态场景。即便不做图形，理解“离线预计算 + 运行时查表”“数据贴图 vs 颜色贴图”“近似丢掉了什么”也能迁移到其他实时系统与数据管线工作。

**面试怎么考、哪些可以跳过。** 高频题：PBR 四条约束与白炉测试、F0 与金属度工作流、Cook–Torrance 的 D/F/G 与分母 4、GGX 的 α 与 roughness 关系、粗糙表面为什么会变暗（单次散射能量缺口）、金属度-粗糙度 vs Specular-Glossiness、ORM 通道与 sRGB、Split-Sum IBL 近似了什么、DFG LUT 的 A/B、延迟渲染的带宽与 MSAA 问题、PCSS 的半影与采样、SSAO 的局限。微面通量的完整推导、Split-Sum 的误差项、DFG 的逐项估计属于“能讲清更好”，可以先跳过；但**数据流、参数映射、验收方法与常见失效**必须烂熟。

- **实时引擎 / 游戏客户端**：PBR 材质、IBL、阴影（PCSS/CSM）、延迟/前向+、G-Buffer 带宽与移动端降级。
- **离线渲染 / 影视 / 产品可视化**：Cook–Torrance、多次散射补偿、环境光与直接光采样、降噪。
- **三维可视化 / 电商 / 汽车 / AR**：材质资产规范、环境贴图与曝光、跨引擎通道约定。
- **视觉 / NeRF / 重建**：BRDF、法线/材质估计、IBL 作为光照先验；图形 API 与 shader 基础同样是门槛。
- **学习策略**：先把原章 Python 与 `mini_ibl` 跑通；面试前手推白炉与金球例，并能画出 IBL 数据流；推导按需回看。

---

## 从经验光照到物理渲染：BRDF、能量守恒与 F0

Blinn-Phong 可以“看起来像塑料”，却回答不了两个问题：为什么粗糙金属会映出模糊环境，而粗糙塑料不会？为什么掠射角下所有物体都会变亮？PBR 不承诺物理精确，但要求 BRDF 满足一组可检验的约束：**非负**（不产生负能量）、**互易**（交换入射与出射方向结果不变，光路可逆）、**能量守恒**（反射回半球的功率不超过入射功率）、**Fresnel 行为**（掠射角反射率升高）。这四条既是物理正确性的底线，也是排查材质 bug 的检查表。

能量守恒最容易被破坏。对 Lambertian 表面，若假设 BRDF 是常数，半球出射的投影积分必须不超过 1，于是“均匀反射全部能量”的极限是 `1/π`；再乘反照率 ρ 就得到

$$
f_r = \frac{\rho}{\pi}
$$

这个 π 来自 `∫cosθ dω = π`，第 6 章已经算过。**白炉测试**把表面放进各方向辐射率均为 1 的均匀环境：Lambertian 表面的出射应恰好等于 ρ，任意 BRDF 的出射就是它的方向反照率，超过 1 说明能量算多了。这个测试后面会被写进验收脚本，是比“看起来挺亮”可靠得多的手段。

F0 是正入射时的反射率。电介质由 Fresnel 公式在 0° 处给出 `((n−1)/(n+1))²`：水约 0.02、玻璃约 0.04、钻石约 0.17，工程上电介质缺省取 0.04。金属完全不同：自由电子吸收并重新辐射，光无法深入内部，所以金属没有漫反射，镜面反射被染成金属自身的颜色。金、铜、银的 F0 通常直接以线性 RGB 给出（金约 (1.000, 0.766, 0.336)）；这正是金属度-粗糙度工作流能把 `baseColor` 变成金属颜色的物理基础。

<details>
<summary>数学推导（可选看）：BRDF 四条约束、能量守恒推出 ρ/π、白炉测试与 F0 的来源</summary>

#### BRDF 的四条物理约束

第 6 章已给出 BRDF 的非负、互易、能量守恒与白炉测试；本节补上 Fresnel 行为，为微表面模型做准备。Blinn-Phong 可以“看起来像塑料”，却回答不了两个问题：为什么粗糙金属会映出环境，而粗糙塑料不会？为什么掠射角下所有物体都会变亮？**基于物理的渲染（Physically Based Rendering, PBR）**不承诺物理精确，但要求 BRDF 满足一组可检验的约束：

$$
f_r(\omega_i,\omega_o)=\frac{dL_o(\omega_o)}{L_i(\omega_i)\cos\theta_i\,d\omega_i}
$$

它描述“从 $\omega_i$ 方向入射的单位辐照度，有多少被反射到 $\omega_o$ 方向”，单位是 $\mathrm{sr}^{-1}$。合格的 BRDF 应满足：

- **非负**：$f_r\ge0$，不会凭空产生负能量。
- **互易**：$f_r(\omega_i,\omega_o)=f_r(\omega_o,\omega_i)$，交换入射与出射方向结果不变。
- **能量守恒**：对任意 $\omega_o$，方向反照率
  $$
  \int_{\Omega^+} f_r(\omega_i,\omega_o)\cos\theta_i\,d\omega_i \le 1
  $$
- **Fresnel 行为**：反射率随入射角增大而升高，掠射角趋近全反射。

能量守恒是最容易在工程中被破坏的一条。以 Lambertian 表面为例，若假设 $f_r$ 为常数，则必须满足：

$$
\int_{\Omega^+} f_r\cos\theta_i\,d\omega_i = f_r\int_0^{2\pi}\int_0^{\pi/2}\cos\theta\sin\theta\,d\theta\,d\phi = f_r\pi \le 1
$$

取“均匀反射全部能量”的极限，$f_r=1/\pi$；再乘反照率 $\rho\in[0,1]$ 得 $f_r=\rho/\pi$。这个 $\pi$ 来自半球余弦积分。

**白炉测试（White Furnace Test）**把表面放进 $L_i=1$ 的均匀环境。对 Lambertian 表面，出射辐射率为 $L_o=\frac{\rho}{\pi}\int \cos\theta\,d\omega=\rho$：$\rho=0.6$ 时应输出 $0.6$，输出大于 1 就说明 BRDF 或权重写错了；对镜面 BRDF，白炉输出就是方向反照率。

#### 电介质与金属：F0 从哪来

反射率在正入射时的值记为 $F_0$。对光滑电介质界面，由 Fresnel 公式在 $\theta=0$ 处可得：

$$
F_0=\left(\frac{n-1}{n+1}\right)^2
$$

其中 $n$ 是相对折射率：玻璃 $n=1.5$ 得 $0.04$，水 $n=1.33$ 得 $0.020$，钻石 $n=2.42$ 得 $0.172$；电介质多在 $0.02\text{--}0.05$，工程缺省取 $0.04$。

金属则完全不同：自由电子吸收并重新辐射光，光无法深入内部，因此金属**没有漫反射**，其镜面反射被染成金属自身颜色。金、铜、银的 $F_0$ 通常直接以线性 RGB 给出：

| 材料 | 类型 | 折射率 $n$ | $F_0$（线性 RGB 或标量） |
| :--- | :--- | :---: | :--- |
| 水 | 电介质 | 1.33 | 0.020 |
| 玻璃 | 电介质 | 1.50 | 0.040 |
| 钻石 | 电介质 | 2.42 | 0.172 |
| 金 | 金属 | — | (1.000, 0.766, 0.336) |
| 铜 | 金属 | — | (0.955, 0.637, 0.538) |
| 银 | 金属 | — | (0.972, 0.960, 0.915) |

因此 PBR 材质可以拆成两个通道：**电介质**拥有 $F_0\approx0.04$ 的镜面与带颜色的漫反射；**金属**只有带颜色的镜面反射，漫反射为零。两者在掠射角都趋向高反射，这正是“越斜看越亮”的来源。

</details>

---

## Cook–Torrance 微表面 BRDF：D、F、G 各管什么

真实表面在微观上凹凸不平。**微表面理论**把宏观表面看成大量光滑、朝向各异的完美镜面小面：给定入射方向 ω_i 与出射方向 ω_o，只有法线恰好等于半程向量 `h = normalize(ω_i + ω_o)` 的微面，才能把光从 ω_i 镜面反射到 ω_o。于是“反射多少”被拆成三个可解释的因子：**D(h)** 是法线分布，回答“有多少微面朝向 h”，决定高光的宽窄；**F(ω_o·h)** 是 Fresnel，回答“每个微面反射多少”；**G(ω_i, ω_o)** 是几何遮蔽，回答“多少微面组合既没挡住入射光、也没挡住出射光”。三者合起来就是 Cook–Torrance：

$$
f_r(\omega_i,\omega_o)=\frac{D(h)\,F(\omega_o\cdot h)\,G(\omega_i,\omega_o)}{4\,(\mathbf{n}\cdot\omega_i)\,(\mathbf{n}\cdot\omega_o)}
$$

分母的 4 来自半程向量与出射方向之间的雅可比 `dω_o/dω_h = 4(ω_o·h)`，两个余弦分别来自辐照度与辐射率的定义；它们不是“调出来的常数”。三个因子的常用实现是：GGX 法线分布（α 是线性粗糙度，`α = roughness²`）、Schlick Fresnel（五次幂拟合，掠射角趋近全反射）、Smith 几何遮蔽（入射与出射各算一个 G1 再相乘）：

$$
D_{\text{GGX}}(h)=\frac{\alpha^2}{\pi\left((\mathbf{n}\cdot h)^2(\alpha^2-1)+1\right)^2},\qquad
F(\theta)=F_0+(1-F_0)(1-\cos\theta)^5
$$

图 8-1 对比了微表面图像与不同 α 下的 GGX 形状：α 越大，峰值越低、尾部越宽；α 很小时高光又窄又亮，α=1 时 D 退化为常数 `1/π`。这也解释了工程上最容易做错的一件事：**roughness 不是 α**，0.5 对应 α=0.25，已经比较锐利；相反，0.8 以上才明显粗糙。低粗糙度要 clamp（如 α≥0.002），否则 GGX 的峰值会大到产生针尖高光与数值问题。

拿正文的金球例对账：法线朝上、视线沿法线、光从 60° 入射，roughness=0.5（α=0.25），金 F0 取 (1.000, 0.766, 0.336)。算得 D≈0.2257、F≈F0（正入射附近 Schlick 几乎不改变颜色）、G≈0.9571，分母为 2，于是镜面 BRDF 约为 (0.1080, 0.0827, 0.0363)。把 F0 设为 1 做白炉测试，`A+B` 在 roughness 0.25 / 0.5 / 1.0 时分别为 0.9892 / 0.8542 / 0.4064——**单次散射 GGX 在粗糙度 1 时丢掉了约 59% 的能量**，因为被遮挡的微面组合没有通过微面间多次反弹把能量补回来。这不是公式错，而是模型假设的边界；Kulla–Conty 等多次散射补偿与白炉测试就是围绕这件事。

图 8-1 与完整推导在下方：前一块从微面通量推出 D·F·G 与分母 4，后一块给出 GGX、Schlick、Smith 的公式、手算过程与能量缺口分析。

```svg
<!-- caption: 图 8-1：左：微表面由大量朝向各异的完美镜面小面组成，只有法线等于半程向量 h 的小面把 ω_i 反射到 ω_o，D 管朝向分布、F 管反射率、G 管遮蔽；右：GGX 法线分布 D(θ_h) 随粗糙度变化，α=0.25 时峰高约 5.09、半高全宽仅约 19°，α=1 时退化为常数 1/π -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a81a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a81m" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-muted)"/>
    </marker>
  </defs>

  <!-- 左：微表面 -->
  <rect x="20" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">① 微表面：D、F、G 各司其职</text>
  <text x="205" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">宏观光滑，微观由无数完美镜面小面组成</text>

  <!-- 微表面折线 -->
  <line x1="62" y1="272" x2="348" y2="272" stroke="var(--svg-border)" stroke-width="1.2"/>
  <polyline points="62,272 88,240 112,262 138,230 162,252 188,212 212,242 238,220 262,254 288,228 312,258 348,272"
            fill="none" stroke="var(--svg-accent)" stroke-width="2.2" stroke-linejoin="round"/>

  <!-- 入射与出射 -->
  <line x1="88" y1="100" x2="178" y2="220" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#a81m)"/>
  <line x1="182" y1="218" x2="292" y2="96" stroke="var(--svg-ink)" stroke-width="1.6" marker-end="url(#a81m)"/>
  <text x="76" y="118" font-size="10" fill="var(--svg-ink)">入射 ω_i</text>
  <text x="292" y="112" font-size="10" fill="var(--svg-ink)" text-anchor="end">出射 ω_o</text>

  <!-- 法线与半程向量 -->
  <line x1="180" y1="218" x2="180" y2="108" stroke="var(--svg-muted)" stroke-width="1.3" stroke-dasharray="5 3"/>
  <text x="188" y="140" font-size="10" fill="var(--svg-muted)">n / h（对称时重合）</text>
  <circle cx="180" cy="218" r="4.5" fill="var(--svg-rose)"/>

  <!-- 底部三标签 -->
  <circle cx="86" cy="304" r="4" fill="var(--svg-teal)"/>
  <text x="96" y="308" font-size="10" fill="var(--svg-teal)">D：法线分布</text>
  <circle cx="205" cy="304" r="4" fill="var(--svg-amber)"/>
  <text x="215" y="308" font-size="10" fill="var(--svg-amber)">F：菲涅耳</text>
  <circle cx="312" cy="304" r="4" fill="var(--svg-rose)"/>
  <text x="322" y="308" font-size="10" fill="var(--svg-rose)">G：遮蔽</text>
  <text x="205" y="332" font-size="10" fill="var(--svg-muted)" text-anchor="middle">微面朝向按 D 分布；G 剔除被邻面遮挡的入射/出射组合</text>

  <!-- 右：GGX D 曲线 -->
  <rect x="410" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="595" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">② GGX 法线分布 D(θ_h) 随粗糙度变化</text>
  <text x="595" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">α=roughness²；θ_h 为半程向量 h 与法线 n 的夹角</text>

  <!-- 坐标轴 -->
  <line x1="480" y1="88" x2="480" y2="295" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="480" y1="295" x2="748" y2="295" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <text x="470" y="100" font-size="10" fill="var(--svg-muted)" text-anchor="end">D</text>
  <text x="748" y="312" font-size="10" fill="var(--svg-muted)" text-anchor="end">θ_h</text>
  <g font-size="10" fill="var(--svg-muted)" text-anchor="middle">
    <text x="485" y="310">0°</text><text x="548.8" y="310">20°</text>
    <text x="612.5" y="310">40°</text><text x="676.3" y="310">60°</text>
    <text x="740" y="310">80°</text>
  </g>
  <g font-size="10" fill="var(--svg-muted)" text-anchor="end">
    <text x="474" y="299">0</text><text x="474" y="262">1</text>
    <text x="474" y="225">2</text><text x="474" y="188">3</text>
    <text x="474" y="151">4</text><text x="474" y="114">5</text>
  </g>

  <!-- α=0.25 -->
  <polyline points="485,106.6 500.9,143.2 516.9,205.8 532.8,248.1 548.8,270.2 564.7,281.1 580.6,286.6 596.6,289.6 612.5,291.4 628.4,292.4 644.4,293.0 660.3,293.5 676.3,293.7 692.2,293.9 708.1,294.1 724.1,294.2 740,294.2"
            fill="none" stroke="var(--svg-rose)" stroke-width="2"/>
  <!-- α=0.5 -->
  <polyline points="485,247.9 500.9,249.9 516.9,255.4 532.8,262.3 548.8,269.2 564.7,275.0 580.6,279.6 596.6,283.1 612.5,285.6 628.4,287.5 644.4,288.8 660.3,289.8 676.3,290.5 692.2,291.1 708.1,291.5 724.1,291.7 740,291.9"
            fill="none" stroke="var(--svg-teal)" stroke-width="2"/>
  <!-- α=1 -->
  <line x1="485" y1="283.2" x2="740" y2="283.2" stroke="var(--svg-amber)" stroke-width="2" stroke-dasharray="6 3"/>

  <!-- 图例 -->
  <line x1="628" y1="82" x2="645" y2="82" stroke="var(--svg-rose)" stroke-width="2"/>
  <text x="652" y="86" font-size="10" fill="var(--svg-rose)">α=0.25（rough=0.5）</text>
  <line x1="628" y1="98" x2="645" y2="98" stroke="var(--svg-teal)" stroke-width="2"/>
  <text x="652" y="102" font-size="10" fill="var(--svg-teal)">α=0.5（rough≈0.71）</text>
  <line x1="628" y1="114" x2="645" y2="114" stroke="var(--svg-amber)" stroke-width="2" stroke-dasharray="6 3"/>
  <text x="652" y="118" font-size="10" fill="var(--svg-amber)">α=1（rough=1）</text>

  <text x="595" y="332" font-size="10" fill="var(--svg-muted)" text-anchor="middle">α 越大，峰越低、尾部越宽；α=1 时 D 退化为常数 1/π</text>
</svg>
```

<details>
<summary>数学推导（可选看）：微表面图像、半程向量、从微面通量推出 D·F·G 与分母 4</summary>

#### 微表面图像与半程向量

真实表面在微观上凹凸不平。**微表面理论（Microfacet Theory）**把宏观表面看作大量光滑、朝向各异的完美镜面小面的集合。给定 $\omega_i$ 与 $\omega_o$，只有法线恰好等于半程向量

$$
h=\operatorname{normalize}(\omega_i+\omega_o)
$$

的微面才能把 $\omega_i$ 镜面反射到 $\omega_o$。因此需要三个因子：

- **$D(h)$（法线分布函数，NDF）**：有多少微表面法线落在 $h$ 附近，决定高光的宽度与形状。
- **$F(\omega_o\cdot h)$（Fresnel 项）**：每个微面反射多少能量，随角度变化。
- **$G(\omega_i,\omega_o)$（几何遮蔽函数）**：多少微面组合既未挡住入射光（shadowing），也未挡住出射光（masking）。

#### 从微面通量到 D·F·G 公式

下面把 $4$ 的来历推清楚。设宏观面积元 $A$、法线 $\mathbf{n}$。记 $D(h)d\omega_h$ 为法线落在 $d\omega_h$ 内的微表面面积比例，其实际面积为：

$$
dA_h = A\,D(h)\,d\omega_h
$$

归一化条件 $\int_{\Omega} D(h)(\mathbf{n}\cdot h)\,d\omega_h=1$ 保证微面的**投影面积**总和为 $A$，而非实际面积总和（粗糙表面的实际微面面积可以更大）。

入射到这些微面上的通量为：

$$
d\Phi_i = L_i(\omega_i)\,(\omega_i\cdot h)\,dA_h\,d\omega_i
$$

微面是完美镜面，反射后的出射通量为 $d\Phi_o=F\,d\Phi_i$。对固定入射方向，半程向量变化 $d\omega_h$ 与出射方向变化 $d\omega_o$ 之间的映射雅可比为：

$$
d\omega_o = 4(\omega_o\cdot h)\,d\omega_h
$$

而镜面反射满足 $\omega_i\cdot h=\omega_o\cdot h$，代回即得：

$$
d\Phi_i = L_i(\omega_i)\,A\,D(h)\,\frac{d\omega_o}{4}\,d\omega_i
$$

出射辐射率按“单位投影面积、单位出射立体角”定义：

$$
dL_o = \frac{d\Phi_o}{A(\mathbf{n}\cdot\omega_o)\,d\omega_o}
= \frac{F\,D(h)}{4(\mathbf{n}\cdot\omega_o)}\,L_i(\omega_i)\,d\omega_i
$$

最后除以入射辐照度的定义 $dE_i=L_i(\omega_i)(\mathbf{n}\cdot\omega_i)d\omega_i$，并乘上几何遮蔽项 $G$，即得 **Cook–Torrance 微表面 BRDF**：

$$
f_r(\omega_i,\omega_o)=\frac{D(h)\,F(\omega_o\cdot h)\,G(\omega_i,\omega_o)}{4\,(\mathbf{n}\cdot\omega_i)\,(\mathbf{n}\cdot\omega_o)}
$$

分母的 $4$ 来自雅可比 $d\omega_o/d\omega_h=4(\omega_o\cdot h)$；两个余弦分别来自辐照度与辐射率定义；$G$ 剔除被邻面遮挡的组合，避免掠射角无界增亮。推导假设**单次散射**、微面为完美镜面、忽略衍射与多次反弹——这正是后面“能量缺口”的根源。

</details>

<details>
<summary>数学推导（可选看）：GGX 分布、Schlick 与 Smith 公式、金球手算与单次散射能量缺口</summary>

#### GGX 法线分布：峰高与长尾

工业界最常用的 NDF 是 **GGX（Trowbridge–Reitz）**：

$$
D_{\text{GGX}}(h)=\frac{\alpha^2}{\pi\left((\mathbf{n}\cdot h)^2(\alpha^2-1)+1\right)^2},\qquad \alpha=\text{roughness}^2
$$

其中 roughness 是美术友好的 $[0,1]$ 参数，平方后得到线性粗糙度 $\alpha$。它满足 $\int D(h)(\mathbf{n}\cdot h)\,d\omega_h=1$；$\alpha=1$ 时退化为常数 $1/\pi$，$\alpha\to0$ 时趋近法线方向上的 $\delta$ 分布。

取 $\alpha=0.25$（roughness $=0.5$）：法线方向 $D(0)=1/(\pi\alpha^2)=5.093$；在 $\theta_h=30^\circ$ 处，$(\mathbf{n}\cdot h)^2=0.75$，分母括号为 $0.75\times(0.0625-1)+1=0.2969$，平方后约 $0.0881$，故 $D\approx0.2257$——仅为峰值的 $4.4\%$。若把 $\alpha$ 提到 $0.5$，峰值降到 $1.273$，$30^\circ$ 处反而是 $D\approx0.4158$：峰变矮、尾部变宽。GGX 比 Beckmann 尾部更长，高光边缘更自然，因而成为行业标准。

#### Schlick 菲涅耳与 Smith 几何遮蔽

**Schlick 近似**用五次多项式拟合 Fresnel 曲线：

$$
F(\theta)=F_0+(1-F_0)(1-\cos\theta)^5
$$

其中 $\theta$ 是视线与半程向量的夹角，$\cos\theta=\omega_o\cdot h$。$F_0=0.04$ 的电介质在 $\cos\theta=0.5$ 处 $F=0.04+0.96\times0.5^5=0.07$；在 $\cos\theta=0.1$（掠射）处 $F=0.04+0.96\times0.9^5\approx0.607$，反射率提升十余倍。这正是掠射角下水面反光增强的原因；金属在掠射时三通道也趋近 1，高光逐渐变白。

**Smith 几何遮蔽**把“入射被挡（shadowing）”与“出射被挡（masking）”分开处理：

$$
G_1(\omega)=\frac{2(\mathbf{n}\cdot\omega)}{(\mathbf{n}\cdot\omega)+\sqrt{\alpha^2+(1-\alpha^2)(\mathbf{n}\cdot\omega)^2}},\qquad
G(\omega_i,\omega_o)=G_1(\omega_i)\,G_1(\omega_o)
$$

当 $\mathbf{n}\cdot\omega=1$ 时 $G_1=1$；视线贴近表面时 $G_1\to0$，压制掠射高光爆炸。取 $\alpha=0.25$、$\mathbf{n}\cdot\omega_i=0.5$、$\mathbf{n}\cdot\omega_o=1$：$G_1(\omega_i)=1/(0.5+\sqrt{0.0625+0.9375\times0.25})\approx0.9571$，$G_1(\omega_o)=1$，故 $G=0.9571$。更精确的实现用高度相关 $G_2$ 或多次散射 Smith；可分离的 $G_1G_1$ 便宜，是实时常见折中。

#### 手算算例：金球在 60° 入射光下的镜面 BRDF

取法线 $\mathbf{n}=(0,0,1)$，视线沿法线 $\omega_o=(0,0,1)$，光从与法线成 $60^\circ$ 的方向射入：$\omega_i=(\sin60^\circ,0,\cos60^\circ)=(0.8660,0,0.5)$。此时 $\mathbf{n}\cdot\omega_o=1$、$\mathbf{n}\cdot\omega_i=0.5$，半程向量 $\omega_i+\omega_o=(0.8660,0,1.5)$，归一化得 $h=(0.5,0,0.8660)$，$\mathbf{n}\cdot h=0.8660$。

取 roughness $=0.5$（$\alpha=0.25$）、金 $F_0=(1.000,0.766,0.336)$：

1. $D(h)=0.2257$（上节已算）。
2. $F$：$\omega_o\cdot h=0.8660$，$(1-0.8660)^5\approx4.3\times10^{-5}$，故三通道 $F\approx F_0$。
3. $G$：$G_1(\omega_i)\approx0.9571$、$G_1(\omega_o)=1$，故 $G\approx0.9571$。
4. 分母 $4(\mathbf{n}\cdot\omega_i)(\mathbf{n}\cdot\omega_o)=4\times0.5\times1=2$。

于是：

$$
f_r=\frac{0.2257\times(1.000,0.766,0.336)\times0.9571}{2}\approx(0.1080,\;0.0827,\;0.0363)
$$

若入射辐照度 $E_i=1$，出射辐射率即此值；BRDF 单位是 $\mathrm{sr}^{-1}$，需乘辐照度并积分才有物理意义。

#### 能量守恒：粗糙表面为什么会“变暗”

把 $F_0$ 设为 1，则白炉输出等于方向反照率：

$$
E(\mu_o)=\int_{\Omega^+}f_r(\omega_i,\omega_o)\cos\theta_i\,d\omega_i
$$

第 6 节的 DFG 积分会给出 $E(\mu_o)=A+B$。取 $\mu_o=\mathbf{n}\cdot\omega_o=0.5$：roughness 为 $0.25$、$0.5$、$1.0$ 时，$A+B$ 分别为 $0.9892$、$0.8542$、$0.4064$。也就是说，单次散射 GGX 在粗糙度 1.0 时丢掉了约 **59%** 的能量。原因很直观：$G$ 剔除了大量“入射或出射被邻面遮挡”的微面对组合，而单次散射没有把这些能量通过微面间多次反弹重新分配。

Kulla–Conty 的多次散射项与 Heitz 等人的随机多次散射模型可补回这部分能量；实时引擎常在 DFG 项或预滤波环境上做近似补偿。**“微表面 + 单次散射”并不守恒，白炉测试是检验它最直接的手段**。

</details>

---

## 金属度-粗糙度工作流与贴图通道

现代引擎默认用 **metallic-roughness** 工作流，只暴露 `baseColor`、`metallic`、`roughness`（外加法线、AO、自发光）就能描述绝大多数表面。材质到 BRDF 的映射是两行：

$$
F_0=\operatorname{mix}(0.04,\ \text{baseColor},\ \text{metallic}),\qquad
\rho_{\text{diff}}=\text{baseColor}\times(1-\text{metallic})
$$

`metallic=0` 是电介质：F0 固定约 0.04，漫反射反照率就是 baseColor；`metallic=1` 是金属：F0 变成 baseColor，漫反射为 0，金色来自 F0 被染色，而不是“给高光加黄色”。中间值只用于锈蚀、污渍、材质边缘这类过渡区；大面积 0.5 往往是“没想清楚”或者使用 Specular-Glossiness 旧资产强行转换的产物。这个映射也解释了排查口诀：**金属发灰，先查是不是还在算漫反射或 F0 没染色；金属不亮，先查 roughness 是不是把 α 当成了 roughness。**

贴图的上传与打包同样容易出错。颜色贴图（baseColor、emissive）按 sRGB 解码，数据贴图（normal、roughness、metallic、AO）必须线性；法线贴图要归一化，并注意 OpenGL/glTF 与 DirectX 的绿色通道约定；ORM 打包把 AO、roughness、metallic 塞进一张 RGB 提升带宽，但不同管线通道顺序不同（glTF 的 metallicRoughness 是 G=roughness、B=metallic，occlusion 单独放 R）。GBuffer 与材质系统里还有一条常见原则：**AO 只应调制间接光/IBL，不要乘到直接光上**；直接光已经有阴影与 BRDF，AO 再乘一遍会让阴影“双重变暗”。

<details>
<summary>数学推导（可选看）：baseColor 到 F0/漫反射的推导、材质表、ORM 通道与色彩空间约定</summary>

#### 一张贴图描述材质：baseColor、metallic、roughness

现代引擎普遍采用**金属度-粗糙度（Metallic-Roughness）工作流**，用 `baseColor`、`metallic`（0/1）、`roughness` 三个参数描述表面，并映射到 BRDF：

$$
F_0=\operatorname{mix}(0.04,\ \text{baseColor},\ \text{metallic}),\qquad
\rho_{\text{diff}}=\text{baseColor}\times(1-\text{metallic})
$$

- 电介质（`metallic=0`）：$F_0=0.04$，漫反射反照率是 `baseColor`。
- 金属（`metallic=1`）：$F_0=$ `baseColor`，漫反射为 0；`baseColor` 变成金属的镜面颜色。金 (1.000, 0.766, 0.336) 偏黄，银 (0.972, 0.960, 0.915) 偏白。
- 过渡区（`metallic` 介于 0 与 1）：仅用于锈蚀、污渍、材质边缘等混合区域；大面积中间值往往不真实。

`baseColor` 必须先解码到线性空间；`roughness` 直接参与 $\alpha=\text{roughness}^2$，不要当 $\alpha$ 本身。0.5 已对应 $\alpha=0.25$（较锐利），0.8 以上才明显粗糙；低粗糙度要 clamp（如 $\alpha\ge0.002$），避免 GGX 除零与针尖高光。

#### 贴图通道打包与色彩空间

| 贴图 | 通道 | 色彩空间 | 用途与注意点 |
| :--- | :--- | :--- | :--- |
| BaseColor | RGB | **sRGB** | 金属为 $F_0$、电介质为漫反射反照率；不要存高光强度 |
| Normal | RGB | **线性** | 切线空间法线；需归一化；注意 OpenGL（+Y）与 DirectX（−Y）约定 |
| ORM | R=AO、G=Roughness、B=Metallic | **线性** | 常用三合一打包；glTF 的 metallicRoughness 则是 G=roughness、B=metallic，occlusion 单独放在 R |
| Emissive | RGB | **sRGB** | 自发光，强度可超过 1（HDR），通常单独一张 |
| Height | R | **线性** | 视差遮蔽 / 细节位移，不属于基础 PBR 参数 |

**ORM 打包**把环境光遮蔽（AO）、粗糙度、金属度塞进同一张 RGB 贴图，一次采样拿三个标量。但通道约定因管线而异：UE 常用 R=AO、G=Roughness、B=Metallic；glTF 2.0 的 `metallicRoughnessTexture` 为 G=roughness、B=metallic，occlusion 单独放 R。导入导出必须核对，否则会出现“金属度被当成 AO”的诡异结果。

第 5 章已推导 TBN 与法线贴图；在 PBR 管线里还要盯住三个高频坑：法线必须单位长度，否则 $D$、$G$ 的余弦失真；切线基要与 UV、MikkTSpace 一致，否则高光方向偏；OpenGL 与 DirectX 绿色通道相反，跨引擎要翻转 `G`。颜色与数据贴图也必须区分：roughness 存成 sRGB 会被非线性压缩；baseColor 当线性直接渲染会发暗、发灰。

AO 只应调制**环境光/间接光**，不应乘到直接光上；否则阴影会“双重变暗”，凹槽失去层次。

</details>

---

## Split-Sum IBL：预滤波环境与 DFG LUT

IBL 用环境贴图（通常是 Cubemap 或等距柱状 HDR）提供四面八方的入射光。渲染方程拆成漫反射与镜面两部分：漫反射项 `ρ_diff/π · ∫L_i cosθ dω` 只依赖法线方向，可以离线卷积成一张**辐照度图**（或压成球谐），运行时 `baseColor × E_irr(N)`；镜面项同时依赖观察方向、法线和粗糙度，逐像素实时积分不可接受。**Split-Sum** 把“环境辐射的平均”和“BRDF 积分”拆开预计算，运行时只做两次查表和一次乘加：

$$
L_o \approx \underbrace{\rho_{\text{diff}}\,E_{\text{irr}}(\mathbf{n})}_{L_{\text{diff}}}
+\underbrace{L_{\text{prefilter}}(\mathbf{r},\alpha)\,\big(F_0\,A(\mu_o,\alpha)+B(\mu_o,\alpha)\big)}_{L_{\text{spec}}}
$$

| 项 | 依赖 | 离线怎么来 | 运行时怎么用 |
| :--- | :--- | :--- | :--- |
| 辐照度图 `E_irr` | 法线 N | 对环境按余弦半球积分（或余弦采样求均值） | 乘 `baseColor × (1−metallic)` |
| 预滤波环境 `L_prefilter` | 反射方向 R、粗糙度 | 按 GGX 分布对高光波瓣加权平均，按粗糙度存多级 Mip | 按 roughness 在相邻层插值 |
| DFG LUT `A, B` | `N·V`、roughness | GGX 重要性采样积分，Schlick 拆成 F0 部分与常数部分 | 乘 `F0·A + B`，再与预滤波环境相乘 |

`A`、`B` 的积分与 DFG 的蒙特卡洛估计放在折叠块里；`A+B` 正好是 F0=1 时的方向反照率，因此同一组 `A/B` 既能算 IBL，也能做白炉验收。手算一组：μ_o=N·V=0.5、roughness=0.5 时查表得 A=0.8319、B=0.0223；预滤波环境 L_pre=(0.8, 0.7, 0.6)。电介质 F0=0.04 时 `F0·A+B≈0.0556`，镜面项只有 (0.0445, 0.0389, 0.0333)，画面主体是漫反射；换成金属 F0=(0.9, 0.7, 0.3) 时 `F0·A+B≈(0.7710, 0.6046, 0.2719)`，镜面项约 (0.6168, 0.4232, 0.1631)——强一个数量级，而且被金属色染色。这就是“粗糙金属映出模糊环境、电介质只反射很弱镜面”的数值解释。

Split-Sum 不是恒等式：它假设环境辐射在镜面波瓣内变化不大，**忽略了 L_i 与 BRDF 的相关性**。对太阳、聚光灯这类高频光源，预滤波会把它抹成一片，必须配合直接光采样或 MIS；极端粗糙的金属还需要多次散射补偿。预滤波图、DFG LUT 与运行时必须统一约定（粗糙度到 Mip 的映射、法线方向、Cubemap 面朝向、Y 轴向上/向下），否则会出现接缝、方向反转或亮度跳变。

```svg
<!-- caption: 图 8-2：Split-Sum IBL 的数据流——同一张环境贴图分别卷积为预滤波镜面环境与漫反射辐照度；镜面项乘以由 (N·V, roughness) 查表的 DFG 系数 F0·A+B，漫反射项乘以 baseColor，最后相加得到出射辐射率 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="a82a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="a82m" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-muted)"/>
    </marker>
    <marker id="a82t" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-teal)"/>
    </marker>
    <marker id="a82g" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" fill="var(--svg-green)"/>
    </marker>
  </defs>

  <rect x="15" y="15" width="770" height="330" rx="12" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="400" y="38" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">Split-Sum IBL：预滤波环境 × DFG LUT + 漫反射辐照度</text>

  <!-- 环境贴图 -->
  <rect x="35" y="145" width="130" height="72" rx="7" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="100" y="175" font-size="11" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">环境贴图</text>
  <text x="100" y="195" font-size="10" fill="var(--svg-muted)" text-anchor="middle">L_i(ω_i)（Cubemap）</text>

  <!-- 预滤波 -->
  <rect x="210" y="62" width="170" height="62" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="295" y="86" font-size="11" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">预滤波环境贴图</text>
  <text x="295" y="104" font-size="10" fill="var(--svg-ink)" text-anchor="middle">按 roughness 选 Mip 层</text>

  <!-- DFG LUT -->
  <rect x="210" y="145" width="170" height="58" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="295" y="169" font-size="11" font-weight="600" fill="var(--svg-teal)" text-anchor="middle">DFG LUT（A, B）</text>
  <text x="295" y="187" font-size="10" fill="var(--svg-ink)" text-anchor="middle">查表 (N·V, roughness)</text>

  <!-- 相乘 -->
  <circle cx="435" cy="93" r="13" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="435" y="98" font-size="13" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">×</text>

  <!-- 镜面项 -->
  <rect x="470" y="62" width="150" height="62" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="545" y="86" font-size="11" font-weight="600" fill="var(--svg-green)" text-anchor="middle">镜面项 L_spec</text>
  <text x="545" y="104" font-size="10" fill="var(--svg-ink)" text-anchor="middle">L_pre × (F0·A + B)</text>

  <!-- 辐照度 -->
  <rect x="210" y="255" width="170" height="62" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="295" y="279" font-size="11" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">漫反射辐照度贴图</text>
  <text x="295" y="297" font-size="10" fill="var(--svg-ink)" text-anchor="middle">E(n) = (1/π)∫L_i cosθ dω</text>

  <!-- 漫反射项 -->
  <rect x="470" y="255" width="150" height="62" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="545" y="279" font-size="11" font-weight="600" fill="var(--svg-green)" text-anchor="middle">漫反射项 L_diff</text>
  <text x="545" y="297" font-size="10" fill="var(--svg-ink)" text-anchor="middle">baseColor × E(n)</text>

  <!-- 求和 -->
  <circle cx="665" cy="174" r="16" fill="var(--svg-surface)" stroke="var(--svg-accent)" stroke-width="1.6"/>
  <text x="665" y="180" font-size="13" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">+</text>
  <text x="690" y="132" font-size="10" fill="var(--svg-muted)" text-anchor="middle">求和</text>

  <!-- 输出 -->
  <rect x="705" y="140" width="80" height="68" rx="7" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <text x="745" y="167" font-size="12" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">L_o</text>
  <text x="745" y="186" font-size="10" fill="var(--svg-muted)" text-anchor="middle">出射辐射率</text>

  <!-- 箭头 -->
  <line x1="165" y1="160" x2="206" y2="100" stroke="var(--svg-muted)" stroke-width="1.4" marker-end="url(#a82m)"/>
  <line x1="165" y1="200" x2="206" y2="280" stroke="var(--svg-muted)" stroke-width="1.4" marker-end="url(#a82m)"/>
  <line x1="380" y1="93" x2="418" y2="93" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#a82a)"/>
  <line x1="380" y1="174" x2="418" y2="106" stroke="var(--svg-teal)" stroke-width="1.5" marker-end="url(#a82t)"/>
  <line x1="448" y1="93" x2="466" y2="93" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#a82a)"/>
  <line x1="380" y1="286" x2="466" y2="286" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#a82a)"/>
  <polyline points="620,93 646,93 660,158" fill="none" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#a82g)"/>
  <polyline points="620,286 646,286 660,190" fill="none" stroke="var(--svg-green)" stroke-width="1.5" marker-end="url(#a82g)"/>
  <line x1="681" y1="174" x2="701" y2="174" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#a82a)"/>

  <text x="545" y="138" font-size="10" fill="var(--svg-muted)" text-anchor="middle">F0 = mix(0.04, baseColor, metallic)</text>
  <text x="400" y="342" font-size="10" fill="var(--svg-muted)" text-anchor="middle">Split-Sum 近似：忽略 L_i 在镜面波瓣内的变化，把环境辐射与 BRDF 积分分别预计算</text>
</svg>
```

Split-Sum 并非恒等式：它假设环境在镜面波瓣内平滑变化，**忽略了 $L_i$ 与 BRDF 的相关性**。对阳光、聚光灯这类高频环境，预滤波会把它抹成一片，必须配合直接光采样或 MIS；极端粗糙的金属还需补偿单次散射损失。预滤波、DFG LUT 与运行时必须约定一致（粗糙度到 Mip、法线方向、Cubemap 面朝向），否则接缝、方向反转或亮度跳变。

<details>
<summary>数学推导（可选看）：漫反射/镜面分解、Split-Sum 拆分、预滤波权重、DFG 蒙特卡洛估计与合成</summary>

#### 环境光照的分解

IBL 用环境贴图（通常为 Cubemap）提供四面八方的入射光，渲染方程拆成漫反射与镜面两部分。漫反射部分是：

$$
L_o^{diff}=\frac{\rho_{\text{diff}}}{\pi}\int_{\Omega^+}L_i(\omega_i)(\mathbf{n}\cdot\omega_i)\,d\omega_i
=\rho_{\text{diff}}\cdot E_{\text{irr}}(\mathbf{n})
$$

其中 $E_{\text{irr}}(\mathbf{n})$ 只依赖法线方向，与观察方向无关，可离线卷积成一张**辐照度贴图**（或压缩为 9 阶球谐系数）。运行时查表，再乘 `baseColor`（仅对电介质）即可。

镜面部分则同时依赖观察方向、法线和粗糙度：

$$
L_o^{spec}(\omega_o)=\int_{\Omega^+}f_r(\omega_i,\omega_o)\,L_i(\omega_i)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i
$$

逐像素实时积分代价不可接受；**Split-Sum** 把“环境辐射的平均”与“BRDF 积分”拆成两个可预计算的量。

#### 拆分推导与预滤波

定义以 NDF 加权的入射辐射率平均：

$$
\bar L_i(\omega_o,\alpha)=\frac{\int_{\Omega^+}L_i(\omega_i)\,D(h)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i}
{\int_{\Omega^+}D(h)\,(\mathbf{n}\cdot\omega_i)\,d\omega_i}
$$

把镜面积分写成：

$$
L_o^{spec}
=\bar L_i\underbrace{\int_{\Omega^+}f_r(\mathbf{n}\cdot\omega_i)\,d\omega_i}_{B_{\text{env}}}
+\int_{\Omega^+}\big(L_i-\bar L_i\big)f_r(\mathbf{n}\cdot\omega_i)\,d\omega_i
$$

如果 $L_i$ 在镜面波瓣内变化不大，第二项可忽略，于是：

$$
L_o^{spec}\approx \bar L_i(\omega_o,\alpha)\cdot B_{\text{env}}(\omega_o,\alpha)
$$

- **$\bar L_i$ 是预滤波环境贴图**：把反射方向 $r$ 当作法线、令 $\mathbf{n}=\omega_o=r$，按 GGX 分布采样半程向量 $h$，反射得到 $\omega_i=2(r\cdot h)h-r$，再以 $r\cdot\omega_i$ 为权重对 $L_i(\omega_i)$ 做加权平均。离线为若干 roughness 生成对应的 Mip 层，运行时按 roughness 在相邻层间做三线性插值。
- **$B_{\text{env}}$ 是环境 BRDF 积分**：

$$
B_{\text{env}}(\omega_o,\alpha)=\int_{\Omega^+}\frac{D(h)\,G(\omega_i,\omega_o)}{4(\mathbf{n}\cdot\omega_o)}\,F(\omega_o,h)\,d\omega_i
$$

注意这里 $(\mathbf{n}\cdot\omega_i)$ 已经与 $f_r$ 分母中的 $(\mathbf{n}\cdot\omega_i)$ 约掉，只剩 $(\mathbf{n}\cdot\omega_o)$ 在分母。把 Schlick 展开 $F=F_0(1-F_c)+F_c$（$F_c=(1-\omega_o\cdot h)^5$），得到：

$$
B_{\text{env}}=F_0\,A(\mu_o,\alpha)+B(\mu_o,\alpha)
$$

其中 $\mu_o=\mathbf{n}\cdot\omega_o$，$A,B$ 只依赖 $\mu_o$ 与 $\alpha$，可以离线积分成一张二维 **DFG LUT**（通常 R 通道存 $A$、G 通道存 $B$）。

#### DFG 积分的蒙特卡洛估计

按 $p_h(h)=D(h)(\mathbf{n}\cdot h)$ 采样半程向量，映射 $d\omega_i=4(\omega_o\cdot h)d\omega_h$ 给出的入射方向密度是：

$$
p_i(\omega_i)=\frac{D(h)(\mathbf{n}\cdot h)}{4(\omega_o\cdot h)}
$$

于是 $B_{\text{env}}$ 的估计量为：

$$
\frac{1}{N}\sum_{j=1}^{N}F_j\,G_j\,\frac{\omega_o\cdot h_j}{(\mathbf{n}\cdot\omega_o)(\mathbf{n}\cdot h_j)}
$$

再按 Schlick 拆开，就得到第 6 节代码中的两项：

$$
A\approx\frac1N\sum_j (1-F_{c,j})\frac{G_j(\omega_o\cdot h_j)}{(\mathbf{n}\cdot\omega_o)(\mathbf{n}\cdot h_j)},\qquad
B\approx\frac1N\sum_j F_{c,j}\frac{G_j(\omega_o\cdot h_j)}{(\mathbf{n}\cdot\omega_o)(\mathbf{n}\cdot h_j)}
$$

最终 IBL 合成公式为：

$$
L_o\approx \underbrace{\rho_{\text{diff}}\,E_{\text{irr}}(\mathbf{n})}_{L_{\text{diff}}}
+\underbrace{L_{\text{prefilter}}(r,\alpha)\,\big(F_0\,A(\mu_o,\alpha)+B(\mu_o,\alpha)\big)}_{L_{\text{spec}}}
$$

再按需乘 AO 与自发光。$L_{\text{prefilter}}$ 是辐射率，$A,B$ 是无量纲系数，均由离线工具（cmgen、IBL Baker 等）生成。

**手算 IBL**：取 $\mu_o=0.5$、roughness $=0.5$，查表得 $A=0.8319$、$B=0.0223$，预滤波环境在反射方向的辐射率为 $L_{\text{pre}}=(0.8,0.7,0.6)$。电介质 $F_0=0.04$ 时：

$$
F_0A+B=0.04\times0.8319+0.0223\approx0.0556
$$

$$
L_{\text{spec}}\approx0.0556\times(0.8,0.7,0.6)=(0.0445,\;0.0389,\;0.0333)
$$

同一个环境、同一视角下，若换成金属 $F_0=(0.9,0.7,0.3)$，则 $F_0A+B\approx(0.7710,0.6046,0.2719)$，$L_{\text{spec}}\approx(0.6168,0.4232,0.1631)$——镜面项强了一个数量级，而且被金属色染色。这就是“粗糙金属映出模糊环境、电介质只反射很弱的镜面”的数值解释。

</details>

---

## 实时全局光照：PCSS、延迟渲染、SSAO 与 GI 全景

第 5 章的 shadow map 给的是非黑即白的硬阴影；真实光源有面积，遮挡物离接收面越远，半影越宽。**PCSS** 分三步：先在阴影图上做 blocker search 找遮挡物的平均深度 d_b，再用相似三角形估计半影宽度 `w_p = w_light·(d_r−d_b)/d_b`，最后以对应半径做可变半径 PCF。手算：光源宽 1 m、遮挡物距光源 2 m、接收面距光源 5 m 时，半影宽 1.5 m；在 10 m 覆盖、1024² 的阴影图上约合 154 个纹素、半径约 77 纹素——朴素采样要 77² 个样本，所以工业实现必须用泊松盘/旋转采样、时域抖动或 VSM，噪声和漏光随之而来。PCSS 的代价与失效点都在这：blocker search 偏差、bias 过大导致 peter-panning、薄遮挡物被平均深度骗过。

**延迟渲染**把几何写入 G-Buffer、再全屏做光照，优势是光照复杂度与几何复杂度解耦，便于大量光源、统一材质与后处理；代价是带宽、MSAA 与半透明。一个 16 B/px 的布局（RT0 `RGBA8` 存 baseColor+metallic、RT1 `RGBA16F` 存法线+roughness+AO、RT2 `R32F` 存深度）在 1920×1080 下约 31.6 MiB，每帧写+读约 63 MiB，60 fps 约 3.8 GiB/s——还没算颜色缓冲与后处理。MSAA 要为每个附件保存多份样本，延迟管线很难直接吃 4× MSAA；半透明也无法塞进单层 G-Buffer。这也是前向+ / Clustered（用 tile 光源列表控制每像素光源数）重新流行的原因：保留 MSAA 与透明，代价是光源裁剪与材质分支。

**SSAO** 在屏幕空间半球采样、比较深度、模糊后只乘到环境光/IBL 上；它便宜、能补接触暗部，但看不到屏幕外几何、没有方向性与色溢，只是环境遮蔽的近似，不是全局光照。真正的 GI 要处理间接光，技术谱系可按“动态性—质量—代价”排：

| 技术 | 动态物体 | 近似/丢掉了什么 | 典型用途 |
| :--- | :--- | :--- | :--- |
| Lightmap | 仅静态 | 离线烘焙、质量高，不响应动态光 | 静态场景、移动端 |
| 辐照度探针 / 球谐 | 部分动态 | 低频间接光、便宜、易漏光 | 大世界环境光 |
| DDGI | 动态 | 光追探针 + 可见性，需时域稳定 | RT 混合管线 |
| SSAO / SSR | 动态 | 只看屏幕内信息，缺屏外与背面 | 接触阴影、屏幕内反射 |
| 体素 GI | 动态 | 场景体素化，低频频闪、内存大 | 动态昼夜 |
| ReSTIR / 路径追踪 | 动态 | 质量高、成本高，需降噪与采样复用 | 硬件光追 |
| 离线路径追踪 | 无限制 | 物理正确，分钟级/帧 | 影视、产品可视化 |

实际引擎通常是混合：直接光用解析光源 + PCSS，环境光用 Split-Sum IBL，局部间接光用探针/DDGI，屏幕空间做 SSAO/SSR，必要时硬件光追补反射与阴影。**理解每种技术“近似了什么、丢掉了什么”，比记住名字更重要**；这也是面试区分“用过引擎”与“懂渲染”的地方。

```svg
<!-- caption: 图 8-3：左：延迟渲染的 G-Buffer 布局（RT0 存 baseColor+metallic、RT1 存法线+粗糙度+AO、RT2 存深度），光照 Pass 全屏读取；右：PCSS 用相似三角形估计半影，光源宽度 1 m、遮挡物 2 m、接收面 5 m 时半影全宽 1.5 m，在 1024 阴影图上约 154 个纹素 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <!-- 左：G-Buffer -->
  <rect x="20" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="205" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">① 延迟渲染：几何 Pass 写入 G-Buffer</text>
  <text x="205" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1920×1080、每像素 16 B；光照 Pass 全屏读取</text>

  <rect x="55" y="92" width="285" height="46" rx="5" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.5"/>
  <text x="68" y="112" font-size="11" font-weight="600" fill="var(--svg-accent)">RT0 · RGBA8（4 B）</text>
  <text x="68" y="129" font-size="10" fill="var(--svg-ink)">BaseColor.RGB（sRGB）+ Metallic（A）</text>

  <rect x="55" y="142" width="285" height="46" rx="5" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.5"/>
  <text x="68" y="162" font-size="11" font-weight="600" fill="var(--svg-teal)">RT1 · RGBA16F（8 B）</text>
  <text x="68" y="179" font-size="10" fill="var(--svg-ink)">Normal.xy + Roughness + AO</text>

  <rect x="55" y="192" width="285" height="46" rx="5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.5"/>
  <text x="68" y="212" font-size="11" font-weight="600" fill="var(--svg-green)">RT2 · R32F（4 B）</text>
  <text x="68" y="229" font-size="10" fill="var(--svg-ink)">Depth（用于重建世界坐标）</text>

  <text x="205" y="258" font-size="10" fill="var(--svg-amber)" text-anchor="middle">合计 16 B/px ≈ 31.6 MiB（1920×1080）</text>
  <line x1="205" y1="264" x2="205" y2="278" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <rect x="55" y="280" width="285" height="36" rx="5" fill="var(--svg-surface-alt)" stroke="var(--svg-muted)" stroke-width="1.3"/>
  <text x="197" y="303" font-size="10" fill="var(--svg-ink)" text-anchor="middle">光照 Pass：读取 G-Buffer，累加所有光源</text>
  <text x="205" y="333" font-size="10" fill="var(--svg-muted)" text-anchor="middle">MSAA 与半透明仍是延迟渲染的痛点</text>

  <!-- 右：PCSS -->
  <rect x="410" y="20" width="370" height="320" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="595" y="44" font-size="13" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">② PCSS：用相似三角形估计半影</text>
  <text x="595" y="62" font-size="10" fill="var(--svg-muted)" text-anchor="middle">遮挡物越贴近接收面，半影越窄</text>

  <!-- 光源 -->
  <line x1="480" y1="100" x2="540" y2="100" stroke="var(--svg-amber)" stroke-width="5" stroke-linecap="round"/>
  <text x="510" y="88" font-size="10" fill="var(--svg-amber)" text-anchor="middle">光源 w_light</text>

  <!-- 遮挡物 -->
  <line x1="575" y1="175" x2="595" y2="175" stroke="var(--svg-rose)" stroke-width="6" stroke-linecap="round"/>
  <circle cx="595" cy="175" r="4" fill="var(--svg-rose)"/>
  <text x="604" y="198" font-size="10" fill="var(--svg-rose)">遮挡物 B</text>

  <!-- 接收面 -->
  <line x1="440" y1="280" x2="768" y2="280" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <text x="446" y="298" font-size="10" fill="var(--svg-muted)">接收面</text>

  <!-- 光线与半影 -->
  <line x1="480" y1="100" x2="756" y2="280" stroke="var(--svg-amber)" stroke-width="1.3" opacity="0.9"/>
  <line x1="540" y1="100" x2="672" y2="280" stroke="var(--svg-amber)" stroke-width="1.3" opacity="0.9"/>
  <line x1="672" y1="280" x2="756" y2="280" stroke="var(--svg-rose)" stroke-width="7" stroke-linecap="round" opacity="0.85"/>
  <text x="714" y="300" font-size="10" fill="var(--svg-rose)" text-anchor="middle">半影 w_p</text>

  <!-- 距离标注 -->
  <line x1="455" y1="100" x2="455" y2="280" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="4 3"/>
  <line x1="451" y1="100" x2="459" y2="100" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="451" y1="175" x2="459" y2="175" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="451" y1="280" x2="459" y2="280" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="464" y="142" font-size="10" fill="var(--svg-muted)">d_b = 2 m</text>
  <text x="464" y="236" font-size="10" fill="var(--svg-muted)">d_r = 5 m</text>

  <text x="595" y="320" font-size="11" fill="var(--svg-accent)" text-anchor="middle">w_p = w_light·(d_r − d_b)/d_b = 1.0×3/2 = 1.5 m</text>
  <text x="595" y="336" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1024 px / 10 m → 半影半径 ≈ 77 texel</text>
</svg>
```

<details>
<summary>数学推导（可选看）：PCSS 半影推导与手算、G-Buffer 带宽、SSAO 原理与 GI 技术谱系</summary>

#### PCSS：从硬阴影到可变半影

第 5 章的 Shadow Map 用光源深度图做可见性测试，得到非黑即白的硬阴影；真实光源有面积，遮挡物离接收面越远，半影越宽。**PCSS（Percentage-Closer Soft Shadows）**分三步：

1. **Blocker Search**：在阴影图上取固定搜索区域，找出深度小于接收点的遮挡样本，求平均遮挡深度 $d_b$。
2. **半影估计**：由相似三角形，半影宽度为
   $$
   w_p = w_{\text{light}}\,\frac{d_r-d_b}{d_b}
   $$
   其中 $w_{\text{light}}$ 是光源在阴影图平面上的宽度，$d_r$ 是接收点到光源的距离。遮挡物越靠近光源（$d_b$ 小），半影越宽；贴近接收面（$d_b\approx d_r$）时半影趋零，阴影变锐利。
3. **可变半径 PCF**：把 $w_p$ 换算成阴影图纹素数，作为 PCF 核的半径，在对应区域采样取平均。

**手算**：设 $w_{\text{light}}=1.0$ m、$d_b=2$ m、$d_r=5$ m，则 $w_p=1.0\times(5-2)/2=1.5$ m。阴影图 $10$ m、$1024^2$ 时每纹素约 $0.00977$ m，半影全宽约 $154$ 纹素、半径约 $77$ 纹素；朴素 PCF 需采 $77^2$ 个样本，必须用旋转泊松盘或分层采样。若 $d_b=4$ m，则 $w_p=0.25$ m，半影半径仅约 $13$ 纹素，阴影明显变锐——这正是接触阴影的特征。

PCSS 的 blocker search 与变半径 PCF 都是噪声源，需要抖动与时域滤波；bias 会造成 peter-panning 与漏光；薄遮挡物可能被平均深度欺骗。工程上配合法线偏移、接触阴影与 VSM。

#### 延迟渲染与 G-Buffer

**延迟渲染（Deferred Shading）**把“几何”和“光照”拆成两个 Pass。几何 Pass 把每个像素的材质写进一组 **G-Buffer**；光照 Pass 全屏读取，对每个光源统一计算 BRDF：

- **优点**：光照复杂度只与“像素 × 光源数”有关，与几何复杂度解耦；便于大量光源、后处理与统一光照模型。
- **代价**：G-Buffer 带宽高；MSAA 需为多附件保存样本；半透明无法写入单层 G-Buffer；材质多样时统一光照 Pass 会臃肿。
- **典型布局**（16 B/px）：RT0 `RGBA8` 存 BaseColor(RGB, sRGB) 与 Metallic(A)；RT1 `RGBA16F` 存 WorldNormal.xy、Roughness、AO；RT2 `R32F` 存 Depth。世界坐标可由深度与相机矩阵重建。1920×1080 下约 31.6 MiB；每帧写一遍、读一遍约 63.3 MiB，60 fps 约 3.8 GiB/s，尚未计颜色缓冲与后处理。高分辨率下带宽很快成为瓶颈，于是出现保留 MSAA 与透明、用 tile 光源列表控制每像素光源数的 **Forward+ / Clustered** 方案。

#### SSAO 与全局光照技术谱系

**SSAO（Screen-Space Ambient Occlusion）**在半球内撒采样点，投影回屏幕后与深度缓冲比较；采样点被前方几何遮挡就累加遮蔽，再用 $4\times4$ 噪声打散、双边模糊，最后把 $AO\in[0,1]$ 乘到环境光/IBL 上。SSAO 便宜、能补接触暗部，但只看屏幕内几何、无方向性、无色溢，且随视距与分辨率变化——它只是环境遮蔽的屏幕空间近似，不是全局光照。

真正的全局光照要处理间接光。常见技术可按“动态性—质量—代价”排列：

| 技术 | 动态物体 | 质量/特点 | 典型用途 |
| :--- | :--- | :--- | :--- |
| Lightmap（光照贴图） | 仅静态 | 离线烘焙，质量高 | 静态场景、移动端 |
| 辐照度探针 / 球谐 | 部分动态 | 低频间接光，便宜，易漏光 | 大世界环境光 |
| DDGI | 动态 | 光追探针 + 可见性 | RT 混合管线 |
| SSAO / SSR | 动态 | 屏幕空间近似；SSR 缺屏外信息 | 接触阴影、屏幕内反射 |
| 体素 GI | 动态 | 场景体素化，低频频闪 | 动态昼夜 |
| ReSTIR / 路径追踪 | 动态 | 采样复用 + 降噪，质量高、成本高 | 硬件光追 |
| 离线路径追踪 | 无限制 | 物理正确，分钟级/帧 | 影视、产品可视化 |

实际引擎通常是混合方案：直接光用解析光源 + PCSS，环境光用 Split-Sum IBL，局部间接光用探针或 DDGI，屏幕空间做 SSAO/SSR，必要时硬件光追补反射与阴影。理解每种技术“近似了什么、丢掉了什么”，比记住名字更重要。

</details>

---

## 完整可运行代码：Cook–Torrance 与 DFG 验证

下面的零依赖 Python 程序复现第 2 节的金球手算算例，并用 GGX 重要性采样积分 A、B，生成 DFG LUT 数值；`integrate_dfg` 中的 `g_vis` 与 `fc` 正是上一节两个估计式的逐项实现。

```python
import math
import random


def dot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def add(a, b): return (a[0] + b[0], a[1] + b[1], a[2] + b[2])
def sub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def mul(a, s): return (a[0] * s, a[1] * s, a[2] * s)


def norm(a):
    length = math.sqrt(dot(a, a))
    return (a[0] / length, a[1] / length, a[2] / length)


def ggx_d(nh, alpha):
    """GGX 法线分布；nh = n·h"""
    a2 = alpha * alpha
    d = nh * nh * (a2 - 1.0) + 1.0
    return a2 / (math.pi * d * d)


def schlick_f(cos_theta, f0):
    return f0 + (1.0 - f0) * (1.0 - cos_theta) ** 5


def smith_g1(c, alpha):
    """Smith GGX 的单向遮蔽因子；c = n·ω"""
    a2 = alpha * alpha
    return 2.0 * c / (c + math.sqrt(a2 + (1.0 - a2) * c * c))


def smith_g(ci, co, alpha):
    return smith_g1(ci, alpha) * smith_g1(co, alpha)


def eval_cook_torrance(wi, wo, n, alpha, f0):
    """返回 (D, F, G, f_spec)；F 与 f_spec 为 RGB 三元组"""
    h = norm(add(wi, wo))
    ci, co, nh = dot(n, wi), dot(n, wo), dot(n, h)
    if ci <= 0.0 or co <= 0.0 or nh <= 0.0:
        return 0.0, (0.0, 0.0, 0.0), 0.0, (0.0, 0.0, 0.0)
    D = ggx_d(nh, alpha)
    F = tuple(schlick_f(max(0.0, dot(wo, h)), f0c) for f0c in f0)
    G = smith_g(ci, co, alpha)
    scale = D * G / (4.0 * ci * co)
    return D, F, G, tuple(scale * fc for fc in F)


def ggx_importance_sample(n, wo, alpha, rng):
    """按 pdf_h = D(h)(n·h) 采样半程向量，返回 (h, wi)"""
    helper = (0.0, 0.0, 1.0) if abs(n[2]) < 0.999 else (1.0, 0.0, 0.0)
    t = norm(cross(helper, n))
    b = cross(n, t)
    u1, u2 = rng.random(), rng.random()
    cos_h = math.sqrt((1.0 - u1) / (1.0 + (alpha * alpha - 1.0) * u1))
    sin_h = math.sqrt(max(0.0, 1.0 - cos_h * cos_h))
    phi = 2.0 * math.pi * u2
    h = add(add(mul(t, sin_h * math.cos(phi)), mul(b, sin_h * math.sin(phi))), mul(n, cos_h))
    wi = sub(mul(h, 2.0 * dot(wo, h)), wo)
    return h, wi


def integrate_dfg(mu_o, alpha, samples, seed=11):
    """GGX 重要性采样积分 A、B（Schlick 拆分），返回 A、B"""
    rng = random.Random(seed)
    n = (0.0, 0.0, 1.0)
    wo = (math.sqrt(max(0.0, 1.0 - mu_o * mu_o)), 0.0, mu_o)
    a_sum = b_sum = 0.0
    for _ in range(samples):
        h, wi = ggx_importance_sample(n, wo, alpha, rng)
        nh = max(0.0, h[2])
        vh = max(0.0, dot(wo, h))
        nwi = dot(n, wi)
        if nh <= 0.0 or vh <= 0.0 or nwi <= 0.0:
            continue
        G = smith_g(nwi, mu_o, alpha)
        g_vis = G * vh / (mu_o * nh)       # G_vis = G·(ω_o·h) / ((n·ω_o)(n·h))
        fc = (1.0 - vh) ** 5               # Schlick 的 (1 − cos)^5
        a_sum += (1.0 - fc) * g_vis
        b_sum += fc * g_vis
    return a_sum / samples, b_sum / samples


if __name__ == "__main__":
    # 1) 手算算例：视线沿法线，光从 60° 入射，金 F0，roughness=0.5 → α=0.25
    n, wo = (0.0, 0.0, 1.0), (0.0, 0.0, 1.0)
    wi = (math.sin(math.radians(60.0)), 0.0, math.cos(math.radians(60.0)))
    f0_gold = (1.0, 0.766, 0.336)
    D, F, G, fs = eval_cook_torrance(wi, wo, n, 0.25, f0_gold)
    print(f"Example: D={D:.4f}, F=({F[0]:.4f},{F[1]:.4f},{F[2]:.4f}), G={G:.4f}")
    print(f"f_spec=({fs[0]:.4f},{fs[1]:.4f},{fs[2]:.4f})")

    # 2) DFG LUT：A+B 即 F0=1 时的方向反照率
    for mu_o in (0.5, 0.2):
        for rough in (0.25, 0.5, 1.0):
            alpha = rough * rough
            A, B = integrate_dfg(mu_o, alpha, 100000, seed=11)
            print(f"mu_o={mu_o:.1f} rough={rough:.2f} (alpha={alpha:.4f}): A={A:.4f} B={B:.4f} A+B={A+B:.4f}")
```

预期输出如下（固定随机种子；不同 Python 版本的末位可能略有舍入差异，运行约 6 秒）：

```text
Example: D=0.2257, F=(1.0000,0.7660,0.3360), G=0.9571
f_spec=(0.1080,0.0827,0.0363)
mu_o=0.5 rough=0.25 (alpha=0.0625): A=0.9565 B=0.0327 A+B=0.9892
mu_o=0.5 rough=0.50 (alpha=0.2500): A=0.8319 B=0.0223 A+B=0.8542
mu_o=0.5 rough=1.00 (alpha=1.0000): A=0.4040 B=0.0025 A+B=0.4064
mu_o=0.2 rough=0.25 (alpha=0.0625): A=0.6817 B=0.2647 A+B=0.9463
mu_o=0.2 rough=0.50 (alpha=0.2500): A=0.7361 B=0.0938 A+B=0.8299
mu_o=0.2 rough=1.00 (alpha=1.0000): A=0.4980 B=0.0092 A+B=0.5071
```

读输出注意三点：手算行的 D、F、G 与正文一致，`f_spec` 正是 F0 乘标量 `DG/2`；roughness 从 0.25 升到 1.0 时 A+B 从 0.9892 降到 0.4064，能量损失与白炉分析吻合；`mu_o=0.2`（掠射）时 B 项增大，因为 Schlick 把电介质反射率从 0.04 拉向 1。把 A、B 代入 `L_o^spec = L_prefilter(F0·A + B)`，就是上一节手算 IBL 的全部秘密。

---

## 面试高频与速查

**Q：PBR 的 BRDF 要满足哪些约束？你怎么验收？**
A：非负、互易、能量守恒、Fresnel 行为（掠射增强）。验收用白炉测试：均匀环境 L=1 时，Lambert 出射应等于 ρ，任意 BRDF 出射等于方向反照率且不超过 1；F0=1 时 GGX 的 `A+B` 就是方向反照率，可直接查表核对。再配合解析场景对拍与 SPP 收敛检查。

**Q：F0 是什么？为什么电介质取 0.04、金属要染色？**
A：F0 是正入射反射率。电介质在 0° 处 `F0=((n−1)/(n+1))²`，水约 0.02、玻璃约 0.04、钻石约 0.17，所以常用 0.04；金属内部自由电子让光无法深入，反射被金属自身颜色染色，且没有漫反射。工程映射：`F0=mix(0.04, baseColor, metallic)`、`rho_diff=baseColor·(1−metallic)`。

**Q：Cook–Torrance 的 D、F、G 分别是什么？分母的 4 从哪来？**
A：D 是微面法线分布，决定高光宽窄；F 是每个微面的 Fresnel 反射率；G 是几何遮蔽（shadowing+masking），压制掠射角。分母 4 来自半程向量到出射方向的雅可比 `dω_o/dω_h=4(ω_o·h)`，两个余弦来自辐照度与辐射率定义；推导时先写微面通量，再除以投影面积与立体角，4 自然出现，不是拍脑袋。

**Q：GGX 里 roughness 和 α 是什么关系？为什么 roughness=0.5 看起来还挺亮？**
A：`α=roughness²`，roughness=0.5 对应 α=0.25（较锐利），0.8 以上才明显粗糙；α=1 时 D 退化为 1/π。低粗糙度要 clamp（如 α≥0.002）防除零/针尖高光。排查时先确认 D、预滤波和采样用的是同一套 α；把 roughness 直接当 α 用，会让高光整体偏窄/偏锐。

**Q：为什么粗糙金属会“变暗”？白炉测试说明了什么？**
A：单次散射 GGX 只保留未被遮挡的微面组合，被邻面挡住的能量没有通过微面间多次反弹补回；F0=1、mu_o=0.5 时，roughness 1.0 的 `A+B` 仅约 0.41，即丢掉约 59%。可用 Kulla–Conty 等多次散射项补偿，或在 DFG/预滤波上做能量补偿；白炉测试是验收它的直接手段，但注意“单次散射模型本身就不守恒”。

**Q：metallic-roughness 和 specular-glossiness 怎么选？ORM 有哪些坑？**
A：metallic-roughness 参数少、贴图省、符合常见资产；spec-gloss 对非金属反射颜色/强度更灵活，但容易产生不合法组合（高光 >1、能量不守恒）。ORM 把 AO/roughness/metallic 打包省带宽，但通道顺序因管线而异（glTF 的 G=roughness、B=metallic，AO 单独 R），导入导出要核对；AO 只乘间接光，别乘直接光。

**Q：Split-Sum IBL 怎么拆？DFG LUT 的两个通道存什么？它近似了什么？**
A：按 Schlick 把 Fresnel 拆成 F0 与常数项，镜面积分变成 `F0·A+B`；A、B 只依赖 `N·V` 与粗糙度，可离线用 GGX 重要性采样积分成二维表（通常 R 通道 A、G 通道 B），采样 pdf 用 `D(h)(n·h)`，最后 `B=Σfc·g_vis/N`、`A=Σ(1−fc)·g_vis/N`；`A+B` 即 F0=1 时的方向反照率。运行时 `L_o ≈ ρ_diff·E_irr + L_pre·(F0·A+B)`：预滤波环境存“镜面波瓣内的环境平均”，DFG 存 BRDF 积分。它忽略了 L_i 在镜面波瓣内与 BRDF 的相关性：环境平滑时很好；遇到太阳/聚光灯/高对比 HDR 环境，预滤波会把高频光抹掉，反射发糊或没亮点，需要配合直接光采样/MIS，极端粗糙还要多次散射补偿；预滤波层级与运行时 roughness 映射也必须一致。

**Q：延迟渲染的代价是什么？为什么 MSAA 和半透明难做？**
A：G-Buffer 带宽大（16 B/px 在 1080p 已约 31.6 MiB/帧，读写 ×2）；MSAA 要为每个附件保存多份样本，显存与带宽按样本数放大；半透明无法写入单层 G-Buffer，需要单独前向通道或 OIT。材质多样时统一光照 Pass 臃肿，故有 Forward+/Clustered 用 tile 光源列表折中。

**Q：PCSS 半影怎么算？SSAO 是全局光照吗？GI 方案怎么选？**
A：PCSS 用相似三角形从 blocker search 的平均遮挡深度 d_b 估计半影宽度 `w_p = w_light·(d_r−d_b)/d_b`：遮挡物越靠近光源（d_b 小）或离接收面越远（d_r−d_b 大），半影越宽；再转成纹素数做可变半径 PCF。blocker search 本身有偏/噪声、平均深度会被薄遮挡物欺骗、bias 会浮影，要泊松盘/时域抖动、法线偏移、接触阴影配合。SSAO 只是屏幕空间环境遮蔽近似：只看屏幕内深度、无方向性/色溢、随分辨率与视角变化，只能乘到环境光/IBL 上，不是全局光照。GI 选型看动态性、质量、预算：静态场景用 lightmap/探针；动态局部用 DDGI/SSAO/SSR；高质量动态用硬件光追 + ReSTIR + 降噪；离线直接用路径追踪；混合是常态。

**Q：怎么验收一个 IBL 实现？**
A：四步：①恒定环境测试：环境 L=1、F0=1 的金属，出射应等于 A+B（可手算）；②白炉/DFG 表对照；③方向测试：把预滤波图设成常数，验证 `L_o=L_pre(F0·A+B)` 与手算一致（本项目的 `test_acceptance.py` 就这么做）；④渲染检查：均值/峰值/背景像素、反射方向左右上下是否正确、粗糙度层次是否单调。

**一句话记住：**

- 材质映射两行：`F0=mix(0.04, baseColor, metallic)`、`rho_diff=baseColor·(1−metallic)`；金属没有漫反射。
- Cook–Torrance = D（分布）× F（反射率）× G（遮蔽）/ 4·(n·l)(n·v)；4 与两个余弦都有几何来源。
- 单次散射 GGX 不守恒：rough 1.0 时只剩约 41% 能量；白炉测试是标尺，多次散射补偿是补丁。
- IBL = 离线预滤波 + DFG LUT；运行时 `rho_diff·E_irr + L_pre·(F0·A+B)`；Split-Sum 假设环境平滑，高频光交给直接光采样/MIS。
- 实时 GI 是混合：直接光 + IBL + 探针/DDGI/SSAO/光追；先问“这个技术近似了什么、丢了什么”，再选型。

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 金属发灰、像塑料，高光没有金属色 | 金属仍加漫反射；或 F0 一律填 0.04，未按 baseColor 染色 | 用 `F0=mix(0.04,baseColor,metallic)`，漫反射乘 `1−metallic`；检查 metallic 贴图是否被当作 sRGB |
| 高光过宽、针尖般碎裂或粗糙度“不对” | 把 roughness 直接当 α，或 D 中用了 α 而非 α²；低粗糙度未 clamp | 统一 `α=roughness²`、`α≥0.002`；预滤波、DFG、运行时用同一套 α 与 roughness 映射 |
| 颜色发暗/发灰、粗糙度层次被压扁 | baseColor/emissive 未按 sRGB 解码；roughness/metallic/AO 存成 sRGB | 颜色贴图 sRGB、数据贴图线性；导入时检查色彩空间与通道映射 |
| 法线贴图凹凸感反向或高光方向偏 | 法线未归一化；切线基与网格不一致；OpenGL 与 DirectX 绿色通道相反 | 归一化法线；使用 MikkTSpace 切线；跨引擎翻转 G；法线贴图设为 Linear |
| IBL 反射与粗糙度不匹配、接缝或方向反转 | 预滤波/Mip 映射错；DFG LUT 与预滤波约定不一致；Cubemap 未无缝/面朝向错 | 统一粗糙度到层级映射；离线与运行时同一坐标系；开 seamless；用已知方向测试反射 R |
| 白炉测试输出大于 1，或粗糙金属明显偏暗 | 漫反射与镜面未按能量预算分配；单次散射 GGX 丢多次反弹能量 | 检查 F0 与漫反射比例；用 Kulla–Conty/多次散射补偿；白炉输出作验收指标 |
| 恒定环境测试对不上 | 把 E_irr 当原始辐照度（少/多除 π）；或 A+B 与 F0 混用；预滤波图未按方向查表 | 记住 E_irr 已含 `1/π`；`F0·A+B` 直接乘 L_pre；用 `test_acceptance.py` 的恒定环境用例对拍 |
| IBL 场景一片黑或反射方向上下颠倒 | 法线/视线/反射方向符号错；等距柱状 u/v 映射反了；mu_o<0 被 clamp 成下限 | 打印 N、V、R 与 mu_o；用“法线朝上、视线沿法线”的已知点核对；加 N/R 调试输出 |
| GBuffer 带宽暴涨、分辨率一高就掉帧 | 16 B/px 以上布局 + 高分辨率 + 多 Pass 读写；未压缩法线/未用半精度 | 压缩通道、法线编码、半精度；计算带宽（像素×B/px×读写×fps）；必要时改 Forward+/Clustered 或 tile 光源 |
| PCSS 阴影漏光、重影或颗粒明显 | blocker search 偏差大；bias 设置不当；滤波器采样不足 | 法线/接收平面偏移；增大搜索核或时域抖动；必要时退回 PCSS+接触阴影混合 |
| SSAO 看起来脏、边缘光晕或远处过暗 | 只乘环境光却被叠到直接光；半径不随视距缩放；深度比较 bias 不当 | AO 只乘间接光/IBL；半径按世界尺度或随视距调整；双边模糊；不要把它当真实遮挡 |
| `mini_ibl` 的 DFG 与正文表格差 0.005 | 采样数 16384 与正文 100k 的蒙特卡洛误差，不是公式错 | 增加 DFG 样本到 32768/100k 观察收敛；验收容差设为 0.01；固定种子对比 |

### 排错命令与定位步骤

1. **先跑两个基线。** 在 `mini_ibl/` 下运行 `python render.py`，核对 `DFG(mu_o=0.5, rough=0.5)`、三行 white furnace、`background pixels=3116/4608`、线性均值约 `(0.4511, 0.3786, 0.3506)`、`max=2.6871`；再运行 `python test_acceptance.py`，确认 6/6 PASS。数值不对时先别调参数，先对照期望值定位是哪一项错了。
2. **确认 DFG 是“噪声”还是“错误”。** 把 `DFG_SAMPLES` 从 16384 提到 32768（或单独运行 `integrate_dfg(0.5, 0.25, 100000, seed=11)`），看 A、B 是否收敛到 0.8319/0.0223。若随样本增加不收敛或偏离，查权重 `G·(v·h)/((n·v)(n·h))` 与 pdf；收敛慢则属正常统计误差。
3. **恒定环境解析对拍。** 本项目的 `test_acceptance.py` 把辐照度图与预滤波图都设成常数 `L0`，验证 `L_o = L_pre·(F0·A+B)` 与正文手算 (0.6168, 0.4232, 0.1631) 一致。你的引擎里也可以这样做：临时把环境换成单色 HDR、关闭直接光，金属球出射应等于 `L0·(F0·A+B)`。
4. **查方向约定。** 在 `render.py` 里临时把 `color` 换成 `n`、`r` 或 `(mu_o, mu_o, mu_o)` 输出 PPM；法线朝上处应偏绿、反射方向应随视角连续；若整图上下/左右颠倒，查等距柱状 `dir_from_uv/uv_from_dir` 与相机基向量。用 `max` 与 `mean` 判断是否只是曝光问题。
5. **看图和看线性值分开。** 用 `magick sphere_ibl.ppm sphere_ibl.png`（ImageMagick）或任意支持 PPM 的查看器看图；但亮度验收用 `render.py` 打印的**线性均值**，不要用色调映射后的像素值判断“对不对”。图像发灰/过暗先查 `tonemap` 与曝光，不要改环境强度。
6. **定位性能。** 构建耗时主要在 DFG（样本×网格点数）、辐照度图与预滤波图。用 `python -m cProfile -s cumtime render.py` 看热点，按需降低网格分辨率/样本数；渲染本身只有几百毫秒，若超过几秒，检查是否在像素内重复构建环境或查表。

### 工程实践建议

- 先定义资产规范：颜色/数据贴图色彩空间、metallic 只取 0/1（过渡区例外）、roughness 范围与 clamp、法线绿通道约定、ORM 通道顺序；用脚本做导入校验。
- 预滤波图、DFG LUT、运行时使用同一套粗糙度映射与坐标系；把“层级→roughness”的映射表写成代码常量，避免离线/运行时各写一套。
- 给 IBL 留白炉与恒定环境两个验收用例；修改 BRDF 或预滤波参数后必须重跑，不靠截图。
- 能量补偿（多次散射）单独开关、单独验收；先保证单次散射下白炉输出与 `A+B` 对得上，再加补偿观察提升。
- 高频光源不要只靠 IBL：太阳/聚光灯走直接光采样 + MIS；SSAO 只乘环境光；PCSS 与接触阴影搭配使用。
- 延迟管线先算带宽：`像素数 × B/px × 读写次数 × fps`；MSAA/半透明需求明确后再决定用 Deferred、Forward+ 还是混合。
- 把 `test_acceptance.py` 这类“解析值 + 输出文件”的检查接进 CI；改材质映射、DFG、曝光后自动跑。

---

## 项目实战：mini_ibl——从环境贴图到金属球

前面几节的知识点在这里合成一个可运行的小项目：用程序化 HDR 天空生成辐照度图与多级预滤波环境，离线积分 DFG LUT，再渲染三个球（金、青绿电介质、粗糙银）并输出 PPM 与验收报告。它不依赖任何第三方库，方便你改成自己的环境贴图、材质或渲染循环。

### 项目目标

- 实现 Split-Sum IBL 的完整数据流：环境 → 辐照度图 / 预滤波图 / DFG LUT → 运行时 `L_o = ρ_diff·E_irr + L_pre·(F0·A+B)`。
- 把第 2 节的手算与白炉结论落到可执行验收：`test_acceptance.py` 必须 6/6 通过。
- 产出 `sphere_ibl.ppm`，理解每项输出数值的来源，并能用恒定环境与方向调试定位问题。

### 项目结构

```text
mini_ibl/
├── vecmath.py          # 向量运算、切基、等距柱状 u/v 与方向互转
├── brdf.py             # GGX D、Schlick F、Smith G、GGX 采样、DFG 积分与查表
├── env.py              # 程序化天空、余弦采样、辐照度图、预滤波图、双线性查图
├── render.py           # 场景/相机/球体求交、Split-Sum 合成、色调映射、PPM 输出
└── test_acceptance.py  # DFG 参考值、白炉、恒定环境手算、PPM 输出验收
```

### 运行方式

```bash
cd mini_ibl
python render.py
python test_acceptance.py
```

`render.py` 首次运行约 7–15 秒（主要是遍历环境采样与 DFG 网格，随机器波动），随后在当前目录写出 `sphere_ibl.ppm`。可用 `magick sphere_ibl.ppm sphere_ibl.png`（ImageMagick）或任意支持 PPM 的查看器查看。验收脚本约 4 秒，退出码为 0 表示全部通过。

**预期输出（耗时行随机器变化，数值行应一致）：**

```text
mini_ibl: 96x48, 3 spheres, environment maps built in 7146.5 ms
maps: irradiance 64x32, prefilter 32x16 x5, DFG 6x5 @ 16384 samples
DFG(mu_o=0.5, rough=0.5): A=0.8334 B=0.0221 A+B=0.8555
white furnace (F0=1, mu_o=0.5, rough=0.25): A+B=0.9875
white furnace (F0=1, mu_o=0.5, rough=0.50): A+B=0.8555
white furnace (F0=1, mu_o=0.5, rough=1.00): A+B=0.4124
render: 165.7 ms, background pixels=3116/4608
linear mean radiance = (0.4511, 0.3786, 0.3506), max = 2.6871
wrote sphere_ibl.ppm
```

```text
[PASS] DFG(mu=0.5, alpha=0.25)  A=0.8319 B=0.0223
[PASS] 白炉能量随粗糙度单调下降  0.9892 / 0.8542 / 0.4064
[PASS] 白炉值与正文一致（容差 0.01）  0.9892 / 0.8542 / 0.4064
[PASS] 恒定环境金属 IBL 手算  (0.6134, 0.4209, 0.1623)
[PASS] PPM 头与像素数  13837 bytes
[PASS] 画面不是单色  unique colors=1378

6/6 checks passed
```

两处“对不上”是设计使然，不是 bug：项目的 DFG 表用 16384 样本，A/B 与正文 100k 表格相差约 0.001–0.006；验收脚本用 100k 对拍参考值、用 4096 的轻量 LUT 做恒定环境测试（容差 0.02），因此在验收输出里 A=0.8319/B=0.0223 与 0.6134 会同时出现。若把 `DFG_SAMPLES` 提到 32768，A/B 会进一步靠近 0.8319/0.0223，构建时间也会变长——这就是“离线预计算精度 vs 构建耗时”的取舍。

### 模块 1：vecmath.py

向量、切基与等距柱状映射是其余模块的地基。`reflect(v, n)` 既用于“入射方向求反射”，也在渲染里把视线 V 转成反射方向 R；`dir_from_uv` 与 `uv_from_dir` 必须互为逆运算，否则查表会错位。

```python
"""三维向量小工具：不依赖 numpy，坐标均为 3 元组。"""
import math


def add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def mul(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def norm(a):
    inv = 1.0 / math.sqrt(dot(a, a))
    return (a[0] * inv, a[1] * inv, a[2] * inv)


def reflect(v, n):
    """v 关于单位法线 n 的镜面反射：2(v·n)n - v。传视线 V 时得到反射方向 R。"""
    return sub(mul(n, 2.0 * dot(v, n)), v)


def tangent_basis(n):
    """给单位法线 n 配一组正交切基 (t, b)。"""
    helper = (0.0, 0.0, 1.0) if abs(n[2]) < 0.999 else (1.0, 0.0, 0.0)
    t = norm(cross(helper, n))
    b = cross(n, t)
    return t, b


def dir_from_uv(u, v):
    """等距柱状投影（equirectangular）：u∈[0,1] 为经度，v∈[0,1] 自上而下为纬度。"""
    lon = (u - 0.5) * 2.0 * math.pi
    lat = (0.5 - v) * math.pi
    cl = math.cos(lat)
    return (cl * math.sin(lon), math.sin(lat), cl * math.cos(lon))


def uv_from_dir(d):
    """dir_from_uv 的逆映射；u 做环绕，v 在极点附近夹紧。"""
    y = max(-1.0, min(1.0, d[1]))
    v = 0.5 - math.asin(y) / math.pi
    u = 0.5 + math.atan2(d[0], d[2]) / (2.0 * math.pi)
    return (u % 1.0, v)
```

### 模块 2：brdf.py

`ggx_d`、`schlick_f`、`smith_g1`、`eval_cook_torrance`、`ggx_importance_sample` 与 `integrate_dfg` 沿用本章完整代码的函数；新增 `f0_from_base` / `diffuse_albedo` 做金属度映射，`build_dfg_lut` / `lookup_dfg` 做网格积分与双线性插值。网格只取 6×5 个节点，靠插值覆盖整个 `(N·V, roughness)` 平面，这是实时管线的标准做法。

```python
"""Cook-Torrance 微表面 BRDF、GGX 采样与 DFG 积分。"""
import math
import random

from vecmath import add, dot, mul, norm, sub, tangent_basis


def mix(a, b, t):
    return a * (1.0 - t) + b * t


def clamp(x, lo, hi):
    return lo if x < lo else hi if x > hi else x


def f0_from_base(base, metallic):
    """金属度工作流：F0 = mix(0.04, baseColor, metallic)。"""
    return tuple(mix(0.04, c, metallic) for c in base)


def diffuse_albedo(base, metallic):
    """金属没有漫反射；电介质为 baseColor。"""
    return tuple(c * (1.0 - metallic) for c in base)


def ggx_d(nh, alpha):
    """GGX 法线分布；nh = n·h，alpha = roughness^2。"""
    a2 = alpha * alpha
    d = nh * nh * (a2 - 1.0) + 1.0
    return a2 / (3.141592653589793 * d * d)


def schlick_f(cos_theta, f0):
    return f0 + (1.0 - f0) * (1.0 - cos_theta) ** 5


def smith_g1(c, alpha):
    """Smith GGX 单向遮蔽；c = n·ω。"""
    a2 = alpha * alpha
    return 2.0 * c / (c + (a2 + (1.0 - a2) * c * c) ** 0.5)


def smith_g(ci, co, alpha):
    return smith_g1(ci, alpha) * smith_g1(co, alpha)


def eval_cook_torrance(wi, wo, n, alpha, f0):
    """返回 (D, F, G, f_spec)；F 与 f_spec 为 RGB 三元组。"""
    h = norm(add(wi, wo))
    ci, co, nh = dot(n, wi), dot(n, wo), dot(n, h)
    if ci <= 0.0 or co <= 0.0 or nh <= 0.0:
        return 0.0, (0.0, 0.0, 0.0), 0.0, (0.0, 0.0, 0.0)
    d = ggx_d(nh, alpha)
    f = tuple(schlick_f(max(0.0, dot(wo, h)), f0c) for f0c in f0)
    g = smith_g(ci, co, alpha)
    scale = d * g / (4.0 * ci * co)
    return d, f, g, tuple(scale * fc for fc in f)


def ggx_importance_sample(n, wo, alpha, rng):
    """按 pdf_h = D(h)(n·h) 采样半程向量，返回 (h, wi)；wi 为 wo 关于 h 的反射。"""
    t, b = tangent_basis(n)
    u1, u2 = rng.random(), rng.random()
    cos_h = (max(0.0, (1.0 - u1) / (1.0 + (alpha * alpha - 1.0) * u1))) ** 0.5
    sin_h = max(0.0, 1.0 - cos_h * cos_h) ** 0.5
    phi = 2.0 * math.pi * u2
    h = add(add(mul(t, sin_h * math.cos(phi)), mul(b, sin_h * math.sin(phi))),
            mul(n, cos_h))
    wi = sub(mul(h, 2.0 * dot(wo, h)), wo)
    return h, wi


def integrate_dfg(mu_o, alpha, samples=100000, seed=11):
    """GGX 重要性采样积分 A、B（Schlick 拆分），返回 (A, B)。"""
    rng = random.Random(seed)
    n = (0.0, 0.0, 1.0)
    wo = (max(0.0, 1.0 - mu_o * mu_o) ** 0.5, 0.0, mu_o)
    a_sum = b_sum = 0.0
    for _ in range(samples):
        h, wi = ggx_importance_sample(n, wo, alpha, rng)
        nh = max(0.0, h[2])
        vh = max(0.0, dot(wo, h))
        nwi = dot(n, wi)
        if nh <= 0.0 or vh <= 0.0 or nwi <= 0.0:
            continue
        g = smith_g(nwi, mu_o, alpha)
        g_vis = g * vh / (mu_o * nh)       # G·(ω_o·h) / ((n·ω_o)(n·h))
        fc = (1.0 - vh) ** 5
        a_sum += (1.0 - fc) * g_vis
        b_sum += fc * g_vis
    return a_sum / samples, b_sum / samples


MU_GRID = (0.1, 0.3, 0.5, 0.7, 0.9, 1.0)          # n·ω_o
ROUGH_GRID = (0.1, 0.25, 0.5, 0.75, 1.0)         # roughness


def build_dfg_lut(samples=4096, seed=11, mu_grid=MU_GRID, rough_grid=ROUGH_GRID):
    """离线积分 A、B 成网格：table[i][j] = (A, B)，i 对应 mu_o，j 对应 roughness。"""
    return [[integrate_dfg(mu, max(rough * rough, 0.002), samples, seed=seed)
             for rough in rough_grid]
            for mu in mu_grid]


def lookup_dfg(table, mu_o, roughness, mu_grid=MU_GRID, rough_grid=ROUGH_GRID):
    """在 (n·ω_o, roughness) 网格上双线性插值，返回 (A, B)。"""
    mu = clamp(mu_o, mu_grid[0], mu_grid[-1])
    ro = clamp(roughness, rough_grid[0], rough_grid[-1])
    i = 0
    while i < len(mu_grid) - 2 and mu > mu_grid[i + 1]:
        i += 1
    j = 0
    while j < len(rough_grid) - 2 and ro > rough_grid[j + 1]:
        j += 1
    tu = (mu - mu_grid[i]) / (mu_grid[i + 1] - mu_grid[i])
    tr = (ro - rough_grid[j]) / (rough_grid[j + 1] - rough_grid[j])
    a00, b00 = table[i][j]
    a10, b10 = table[i + 1][j]
    a01, b01 = table[i][j + 1]
    a11, b11 = table[i + 1][j + 1]
    a = mix(mix(a00, a10, tu), mix(a01, a11, tu), tr)
    b = mix(mix(b00, b10, tu), mix(b01, b11, tu), tr)
    return a, b
```

### 模块 3：env.py

程序化天空由“地平线暖色 → 天顶蓝色 → 下半球压暗”的渐变加一个约 20° 宽的太阳瓣组成，既能看出环境方向，又不至于让预滤波图出现极端 firefly。辐照度图用余弦采样求 `E[L]`（等价于 `(1/π)∫L cosθ dω`）；预滤波图以反射方向为法线、按 GGX 采样半程向量，再按 `n·ω_i` 加权；`lookup_map` 做等距柱状双线性采样。太阳瓣故意做宽：真实 HDR 里更窄的太阳需要 MIS/直接光采样，这正是 Split-Sum 的边界。

```python
"""程序化 HDR 环境、漫反射辐照度图、GGX 预滤波镜面图与等距柱状采样。"""
import math
import random

from brdf import ggx_importance_sample
from vecmath import add, dir_from_uv, dot, mul, norm, tangent_basis, uv_from_dir

SUN_DIR = norm((0.55, 0.75, 0.35))


def procedural_sky(d):
    """程序化天空：地平线暖色、天顶蓝色、下半球压暗，外加一个宽太阳瓣。"""
    up = max(0.0, d[1])
    horizon = (0.85, 0.60, 0.38)
    zenith = (0.16, 0.36, 0.86)
    ground = (0.06, 0.06, 0.055)
    t = up ** 0.5
    sky = tuple(horizon[i] * (1.0 - t) + zenith[i] * t for i in range(3))
    w = min(1.0, max(0.0, -d[1]) * 2.0)
    base = tuple(sky[i] * (1.0 - w) + ground[i] * w for i in range(3))
    lobe = math.exp(-(1.0 - max(0.0, dot(d, SUN_DIR))) / 0.02)   # 约 20° 宽的亮斑
    return (base[0] + 4.5 * lobe,
            base[1] + 4.5 * 0.86 * lobe,
            base[2] + 4.5 * 0.62 * lobe)


def cosine_hemisphere(n, rng):
    """余弦加权半球采样：pdf = cosθ/π，返回世界空间方向。"""
    u1, u2 = rng.random(), rng.random()
    r = math.sqrt(u1)
    phi = 2.0 * math.pi * u2
    t, b = tangent_basis(n)
    local = (r * math.cos(phi), r * math.sin(phi), math.sqrt(max(0.0, 1.0 - u1)))
    return add(add(mul(t, local[0]), mul(b, local[1])), mul(n, local[2]))


def build_irradiance_map(w=64, h=32, samples=128, seed=11):
    """每像素存 E_irr(n) = (1/π)∫ L_i cosθ dω；余弦采样下就是 sky 样本的均值。"""
    rng = random.Random(seed)
    rows = []
    for j in range(h):
        row = []
        for i in range(w):
            n = dir_from_uv((i + 0.5) / w, (j + 0.5) / h)
            acc = [0.0, 0.0, 0.0]
            for _ in range(samples):
                wi = cosine_hemisphere(n, rng)
                c = procedural_sky(wi)
                acc[0] += c[0]
                acc[1] += c[1]
                acc[2] += c[2]
            row.append(tuple(a / samples for a in acc))
        rows.append(row)
    return rows


def build_prefilter_map(roughness, w=32, h=16, samples=64, seed=13):
    """GGX 预滤波镜面环境：以 n 为反射方向，按 D(h)(n·h) 采样 h，按 n·wi 加权。"""
    rng = random.Random(seed + int(roughness * 1000))
    alpha = max(roughness * roughness, 0.002)
    rows = []
    for j in range(h):
        row = []
        for i in range(w):
            n = dir_from_uv((i + 0.5) / w, (j + 0.5) / h)
            acc = [0.0, 0.0, 0.0]
            wsum = 0.0
            for _ in range(samples):
                _, wi = ggx_importance_sample(n, n, alpha, rng)   # 视线 = 反射方向 n
                nwi = dot(n, wi)
                if nwi <= 0.0:
                    continue
                c = procedural_sky(wi)
                acc[0] += c[0] * nwi
                acc[1] += c[1] * nwi
                acc[2] += c[2] * nwi
                wsum += nwi
            row.append(tuple(a / wsum for a in acc) if wsum > 0.0 else (0.0, 0.0, 0.0))
        rows.append(row)
    return rows


def lookup_map(rows, d):
    """等距柱状图的双线性采样：u 环绕、v 夹紧。"""
    h, w = len(rows), len(rows[0])
    u, v = uv_from_dir(d)
    fx, fy = u * w - 0.5, v * h - 0.5
    x0, y0 = int(math.floor(fx)), int(math.floor(fy))
    tx, ty = fx - x0, fy - y0
    x1 = (x0 + 1) % w
    x0 %= w
    y0 = max(0, min(h - 1, y0))
    y1 = max(0, min(h - 1, y0 + 1))
    c00, c10 = rows[y0][x0], rows[y0][x1]
    c01, c11 = rows[y1][x0], rows[y1][x1]

    def lerp(a, b, t):
        return a * (1.0 - t) + b * t

    return tuple(lerp(lerp(c00[k], c10[k], tx), lerp(c01[k], c11[k], tx), ty) for k in range(3))
```

### 模块 4：render.py

渲染部分只做三件事：对每个像素生成主射线并求交三个球；命中后计算 N、V、R，按 `rho_diff·E_irr + L_pre·(F0·A+B)` 合成；最后用 Reinhard + gamma 2.2 写 8 位 PPM，但验收使用线性值。`lookup_prefilter` 在相邻两级预滤波图之间按 roughness 插值；`ibl_radiance` 是独立的纯函数，便于验收脚本用“恒定环境”直接调用。

```python
"""Split-Sum IBL 小渲染器：3 个球（金 / 电介质 / 银）+ 程序化天空，输出 PPM 与验收报告。"""
import math
import time
from collections import namedtuple

from brdf import (MU_GRID, ROUGH_GRID, build_dfg_lut, diffuse_albedo, f0_from_base,
                  lookup_dfg, mix)
from env import (build_irradiance_map, build_prefilter_map, lookup_map, procedural_sky)
from vecmath import add, dot, mul, norm, reflect, sub

Env = namedtuple("Env", "irr pre dfg")

W, H = 96, 48
FOV_Y = 35.0
CAM = (0.0, 0.0, 5.0)
ROUGH_LEVELS = (0.1, 0.3, 0.5, 0.75, 1.0)
DFG_SAMPLES = 16384

# (球心, 半径, baseColor, metallic, roughness)
SPHERES = [
    ((-1.25, 0.0, 0.0), 0.85, (1.000, 0.766, 0.336), 1.0, 0.20),   # 金
    ((0.00, 0.0, 0.0), 0.85, (0.120, 0.450, 0.400), 0.0, 0.35),   # 青绿电介质
    ((1.25, 0.0, 0.0), 0.85, (0.972, 0.960, 0.915), 1.0, 0.80),   # 粗糙银
]


def build_environment():
    """离线预计算：辐照度图 + 多级预滤波镜面图 + DFG LUT。"""
    irr = build_irradiance_map()
    pre = [build_prefilter_map(r) for r in ROUGH_LEVELS]
    dfg = build_dfg_lut(samples=DFG_SAMPLES)
    return Env(irr=irr, pre=pre, dfg=dfg)


def lookup_prefilter(env, r, roughness):
    """在相邻两级预滤波图之间按 roughness 线性插值。"""
    levels = ROUGH_LEVELS
    if roughness <= levels[0]:
        return lookup_map(env.pre[0], r)
    if roughness >= levels[-1]:
        return lookup_map(env.pre[-1], r)
    for k in range(len(levels) - 1):
        if levels[k] <= roughness <= levels[k + 1]:
            t = (roughness - levels[k]) / (levels[k + 1] - levels[k])
            a = lookup_map(env.pre[k], r)
            b = lookup_map(env.pre[k + 1], r)
            return tuple(mix(a[i], b[i], t) for i in range(3))
    raise AssertionError("unreachable")


def ibl_radiance(base, metallic, roughness, n, v, env):
    """Split-Sum IBL：L_o = rho_diff·E_irr + L_pre·(F0·A + B)。"""
    mu_o = max(0.0, dot(n, v))
    f0 = f0_from_base(base, metallic)
    rho = diffuse_albedo(base, metallic)
    irr = lookup_map(env.irr, n)
    r = reflect(v, n)
    pre = lookup_prefilter(env, r, roughness)
    a, b = lookup_dfg(env.dfg, mu_o, roughness)
    diff = tuple(rho[i] * irr[i] for i in range(3))
    spec = tuple(pre[i] * (f0[i] * a + b) for i in range(3))
    return tuple(diff[i] + spec[i] for i in range(3))


def intersect_sphere(o, d, center, radius):
    oc = sub(o, center)
    b = dot(oc, d)
    c = dot(oc, oc) - radius * radius
    disc = b * b - c
    if disc < 0.0:
        return None
    s = math.sqrt(disc)
    t = -b - s
    if t < 1e-5:
        t = -b + s
    return t if t >= 1e-5 else None


def camera_ray(i, j):
    aspect = W / H
    t = math.tan(math.radians(FOV_Y) * 0.5)
    x = 2.0 * (i + 0.5) / W - 1.0
    y = 1.0 - 2.0 * (j + 0.5) / H
    return norm((x * aspect * t, y * t, -1.0))


def tonemap(c):
    """Reinhard 压缩 + gamma 2.2，仅用于写 8 位 PPM；数值验收用线性值。"""
    out = []
    for x in c:
        x = max(0.0, x)
        v = x / (1.0 + x)
        out.append(int(round(255.0 * (max(0.0, v) ** (1.0 / 2.2)))))
    return tuple(max(0, min(255, v)) for v in out)


def render(env):
    pixels = bytearray()
    linear = []
    background = 0
    t0 = time.perf_counter()
    for j in range(H):
        for i in range(W):
            d = camera_ray(i, j)
            best_t, best_k = float("inf"), -1
            for k, (center, radius, _, _, _) in enumerate(SPHERES):
                t = intersect_sphere(CAM, d, center, radius)
                if t is not None and t < best_t:
                    best_t, best_k = t, k
            if best_k < 0:
                color = procedural_sky(d)
                background += 1
            else:
                center, radius, base, metallic, roughness = SPHERES[best_k]
                p = add(CAM, mul(d, best_t))
                n = norm(sub(p, center))
                v = norm(sub(CAM, p))
                color = ibl_radiance(base, metallic, roughness, n, v, env)
            linear.append(color)
            pixels.extend(tonemap(color))
    render_ms = (time.perf_counter() - t0) * 1000.0
    with open("sphere_ibl.ppm", "wb") as f:
        f.write(f"P6\n{W} {H}\n255\n".encode("ascii"))
        f.write(bytes(pixels))
    return linear, background, render_ms


def main():
    t0 = time.perf_counter()
    env = build_environment()
    build_ms = (time.perf_counter() - t0) * 1000.0
    a, b = lookup_dfg(env.dfg, 0.5, 0.5)
    print(f"mini_ibl: {W}x{H}, 3 spheres, environment maps built in {build_ms:.1f} ms")
    print(f"maps: irradiance 64x32, prefilter 32x16 x{len(ROUGH_LEVELS)}, "
          f"DFG {len(MU_GRID)}x{len(ROUGH_GRID)} @ {DFG_SAMPLES} samples")
    print(f"DFG(mu_o=0.5, rough=0.5): A={a:.4f} B={b:.4f} A+B={a + b:.4f}")
    for rough in (0.25, 0.5, 1.0):
        aa, bb = lookup_dfg(env.dfg, 0.5, rough)
        print(f"white furnace (F0=1, mu_o=0.5, rough={rough:.2f}): A+B={aa + bb:.4f}")
    linear, background, render_ms = render(env)
    mean = tuple(sum(c[i] for c in linear) / len(linear) for i in range(3))
    peak = max(max(c) for c in linear)
    print(f"render: {render_ms:.1f} ms, background pixels={background}/{W * H}")
    print(f"linear mean radiance = ({mean[0]:.4f}, {mean[1]:.4f}, {mean[2]:.4f}), max = {peak:.4f}")
    print("wrote sphere_ibl.ppm")


if __name__ == "__main__":
    main()
```

### 模块 5：test_acceptance.py

验收脚本覆盖四类检查：DFG 参考值、白炉随粗糙度单调下降且与正文一致、恒定环境金属 IBL 手算、PPM 输出存在且非单色。它刻意不复用 `render.py` 的完整环境构建，而是用 1×1 的恒定贴图构造 `Env`，这样能单独验证运行时合成公式，不和预滤波噪声混在一起。

```python
"""验收测试：DFG 参考值、白炉能量、恒定环境手算与 PPM 输出。"""
import math
import os

from brdf import build_dfg_lut, integrate_dfg
from render import Env, ROUGH_LEVELS, ibl_radiance

results = []


def check(name, ok, detail=""):
    results.append(ok)
    print(f"[{'PASS' if ok else 'FAIL'}] {name}  {detail}")


# 1) DFG 参考值：与正文/原代码 100k 样本、seed=11 的表格对照
A, B = integrate_dfg(0.5, 0.25, 100000, seed=11)
check("DFG(mu=0.5, alpha=0.25)", abs(A - 0.8319) < 5e-3 and abs(B - 0.0223) < 5e-3,
      f"A={A:.4f} B={B:.4f}")

# 2) 白炉：F0=1、mu_o=0.5，A+B 随粗糙度下降；与正文 0.9892/0.8542/0.4064 对拍
vals = []
for rough in (0.25, 0.5, 1.0):
    a, b = integrate_dfg(0.5, max(rough * rough, 0.002), 100000, seed=11)
    vals.append(a + b)
check("白炉能量随粗糙度单调下降", vals[0] > vals[1] > vals[2],
      " / ".join(f"{v:.4f}" for v in vals))
check("白炉值与正文一致（容差 0.01）",
      all(abs(v - r) < 0.01 for v, r in zip(vals, (0.9892, 0.8542, 0.4064))),
      " / ".join(f"{v:.4f}" for v in vals))

# 3) 恒定环境：手算 L_spec = L_pre * (F0*A + B)
#    这里用 4096 样本的轻量 LUT，允许约 0.005 的蒙特卡洛误差
lut = build_dfg_lut(samples=4096)
L0 = (0.8, 0.7, 0.6)
irr0 = (0.7, 0.7, 0.7)
env = Env(irr=[[irr0]], pre=[[[L0]] for _ in ROUGH_LEVELS], dfg=lut)
n = (0.0, 0.0, 1.0)
v = (math.sin(math.radians(60.0)), 0.0, math.cos(math.radians(60.0)))
out = ibl_radiance((0.9, 0.7, 0.3), 1.0, 0.5, n, v, env)
ref = (0.6168, 0.4232, 0.1631)
check("恒定环境金属 IBL 手算", all(abs(o - r) < 0.02 for o, r in zip(out, ref)),
      "(" + ", ".join(f"{x:.4f}" for x in out) + ")")

# 4) PPM 输出：存在、尺寸正确、不是单色图
if not os.path.exists("sphere_ibl.ppm"):
    check("PPM 输出", False, "请先在当前目录运行 python render.py")
else:
    data = open("sphere_ibl.ppm", "rb").read()
    header = b"P6\n96 48\n255\n"
    pixels = data[len(header):]
    unique = len(set(tuple(pixels[i:i + 3]) for i in range(0, len(pixels), 3)))
    check("PPM 头与像素数", data.startswith(header) and len(pixels) == 96 * 48 * 3,
          f"{len(data)} bytes")
    check("画面不是单色", unique > 200, f"unique colors={unique}")

print(f"\n{sum(results)}/{len(results)} checks passed")
raise SystemExit(0 if all(results) else 1)
```

### 验收标准

1. `python test_acceptance.py` 输出 `6/6 checks passed`，退出码 0。
2. `python render.py` 输出与上面一致：背景像素 3116/4608、线性均值约 `(0.4511, 0.3786, 0.3506)`、最大值约 2.6871；生成的 PPM 头为 `P6\n96 48\n255`，大小 13837 字节。
3. 打开 `sphere_ibl.ppm`：左侧金球有清晰但略模糊的环境反射（roughness 0.2），中间青绿球以漫反射为主、带弱镜面（电介质 F0=0.04），右侧银球反射明显更糊（roughness 0.8）；背景有上蓝下暖的渐变与偏右上方的亮斑。
4. 能解释每个检查项对应哪条公式、哪个假设；能说出把 `DFG_SAMPLES`、`ROUGH_LEVELS`、环境亮度改大/改小时输出怎么变。

### 可选扩展

- **接真实 HDR 环境**：把 `procedural_sky` 换成读取等距柱状 `float` 数组（或 8 位 HDR 近似），保持 `dir_from_uv` 一致；对比程序化天空与真实环境的 DFG/均值差异。
- **多次散射补偿**：在 `lookup_dfg` 或合成时加 Kulla–Conty 近似项，让 F0=1、roughness=1 的白炉输出从约 0.41 向 1 靠近；用验收脚本量化提升。
- **方向与调试通道**：在 `render.py` 增加 `MODE=N/R/mu_o/prefilter` 的输出，验证反射方向与等距柱状映射；再换成 `metallic=0/1` 对照“金属发灰”问题。
- **直接光 + IBL**：加一个解析太阳光（方向光 + Lambert/Cook–Torrance 直接项），与 IBL 相加，观察高频高光是否比纯预滤波更锐利；这就是 MIS 的动机。
- **性能实验**：把预滤波图从 32×16 提到 64×32、DFG 网格从 6×5 提到 12×10，记录构建时间与画面/数值变化，写出你的采样预算结论。

---

## 本章小结

- **PBR 约束**：BRDF 非负、互易、能量守恒、Fresnel 行为；Lambert 的 `ρ/π` 来自半球余弦积分；白炉测试用均匀环境 L=1 验收：Lambert 出射等于 ρ，F0=1 时 GGX 输出等于 A+B。
- **Cook–Torrance**：半程向量筛出微面；D 管朝向分布、F 管反射率、G 管遮蔽；分母 4 与两个余弦有几何来源；GGX 用 `α=roughness²`，Schlick 五次幂描述掠射增亮，Smith 压制掠射爆炸。
- **能量缺口**：单次散射 GGX 在 roughness 1.0 时只剩约 41% 能量；Kulla–Conty/多次散射补偿是工程补丁，白炉测试是标尺。
- **材质工作流**：`F0=mix(0.04,baseColor,metallic)`、`rho_diff=baseColor·(1−metallic)`；金属无漫反射、F0 染色；颜色 sRGB、数据线性；ORM 通道约定因管线而异；AO 只乘间接光。
- **Split-Sum IBL**：`L_o ≈ ρ_diff·E_irr(N) + L_pre(R,α)·(F0·A+B)`；A、B 是 `(N·V, roughness)` 的 DFG LUT；预滤波与 DFG 可离线生成，但忽略 L_i 与 BRDF 的相关性，高频光要配合直接采样/MIS；能量补偿与层级映射必须一致。
- **实时 GI**：PCSS 用相似三角形估半影，噪声与漏光是主要代价；延迟渲染解耦光照但受带宽/MSAA/透明限制；SSAO/SSR 是屏幕空间近似；真正的间接光靠 lightmap、探针/DDGI、体素、ReSTIR 或路径追踪，实际引擎为混合。
- **项目验收**：`mini_ibl` 用恒定环境手算、DFG 参考值、白炉单调性与 PPM 输出四项检查把公式、离线预计算和运行时合成串起来；数值对不上时按“DFG 噪声 → 恒定环境 → 方向约定 → 曝光/线性空间”的顺序定位。

至此，从点与向量到路径追踪与 PBR/IBL，知识链已经闭合；继续深入的方向包括多次散射补偿、硬件光追与降噪、ReSTIR、体积渲染、光谱与色彩科学。

---

## 动手练习与思考题

**练习 1（Lambert 能量守恒与白炉测试）**：(a) 从能量守恒与“均匀反射”假设推导 Lambertian 的 $f_r=\rho/\pi$。(b) 把 $\rho=0.6$ 的 Lambertian 平面放进 $L_i=1$ 的均匀环境，求任意朝向的出射辐射率。(c) 由第 6 节输出，取 $\mu_o=0.5$、roughness $=1.0$，$F_0=1$ 时白炉输出是多少？损失了多少能量？应如何补偿？

<details>
<summary>参考答案与解题思路</summary>

**(a)** 设 $f_r$ 为常数。方向反照率为：

$$
\int_{\Omega^+}f_r\cos\theta_i\,d\omega_i
=f_r\int_0^{2\pi}\int_0^{\pi/2}\cos\theta\sin\theta\,d\theta\,d\phi
=f_r\cdot 2\pi\cdot\frac{1}{2}=f_r\pi
$$

令其等于反照率 $\rho$，得 $f_r=\rho/\pi$。

**(b)** 出射辐射率：

$$
L_o=\frac{\rho}{\pi}\int_{\Omega^+}1\cdot\cos\theta\,d\omega=\frac{\rho}{\pi}\cdot\pi=\rho=0.6
$$

与朝向无关，符合“均匀环境 + 均匀反射”的直觉。

**(c)** 由输出行 `mu_o=0.5 rough=1.00`，$A=0.4040$、$B=0.0025$，故 $A+B=0.4064$。取 $F_0=1$（$F\equiv1$），白炉输出即方向反照率 $0.4064$，损失 $1-0.4064=0.5936$，约 **59.4%** 的能量。原因是单次散射 Smith $G$ 只保留未被遮挡的微面对组合，被遮挡能量未通过微面间反弹重新分配。可用 Kulla–Conty 或随机多次散射模型补偿，并用白炉测试验证输出趋近 1。

</details>

**练习 2（D、F、G 与粗糙度的影响）**：仍取 $\mathbf{n}=(0,0,1)$、$\omega_o=(0,0,1)$、$\omega_i=(\sin60^\circ,0,\cos60^\circ)$，但把 roughness 改为 $0.707$（$\alpha=0.5$），材质为玻璃（$F_0=0.04$）。(a) 求 $h$ 与 $\mathbf{n}\cdot h$；(b) 求 $D$、$F$、$G$ 与 $f_{\text{spec}}$；(c) 与正文 $\alpha=0.25$ 时的 $0.0043$ 比较，解释粗糙度对镜面 BRDF 的影响。

<details>
<summary>参考答案与解题思路</summary>

**(a)** $h=\operatorname{normalize}(\omega_i+\omega_o)=\operatorname{normalize}(0.8660,0,1.5)=(0.5,0,0.8660)$，$\mathbf{n}\cdot h=0.8660$；$\omega_o\cdot h=0.8660$。

**(b)** $\alpha=0.5$ 时 $\alpha^2=0.25$，$(\mathbf{n}\cdot h)^2=0.75$：

$$
D=\frac{0.25}{\pi\,(0.75\times(0.25-1)+1)^2}
=\frac{0.25}{\pi\times0.4375^2}\approx0.4158
$$

$$
F=0.04+0.96\times(1-0.8660)^5\approx0.0400
$$

$G_1(\omega_i)$：$c=0.5$，$\sqrt{\alpha^2+(1-\alpha^2)c^2}=\sqrt{0.25+0.75\times0.25}=\sqrt{0.4375}\approx0.6614$，故 $G_1=1/(0.5+0.6614)\approx0.8607$；$G_1(\omega_o)=1$，$G\approx0.8607$。于是：

$$
f_{\text{spec}}=\frac{D F G}{4\times0.5\times1}\approx\frac{0.4158\times0.0400\times0.8607}{2}\approx0.00717
$$

**(c)** $\alpha=0.25$ 时 $D=0.2257$、$G=0.9571$，$f_{\text{spec}}\approx0.0043$；$\alpha=0.5$ 时 $f_{\text{spec}}\approx0.0072$，约为前者的 $1.66$ 倍。此处半程向量偏离法线 $30^\circ$，位于 $\alpha=0.25$ 的尾部；粗糙度增大后 $D$ 峰变矮、尾部变宽，故偏轴方向反而更大。在 $\theta_h=0$ 处则 $\alpha=0.25$ 的 $D=5.093$ 远大于 $\alpha=0.5$ 的 $1.273$。**粗糙度不是“整体变暗”，而是把高光能量重新分布到更宽的立体角**。

</details>

**练习 3（Split-Sum IBL 手算）**：某片元 $\mu_o=\mathbf{n}\cdot\omega_o=0.5$、roughness $=0.5$，查表得 $A=0.8319$、$B=0.0223$；预滤波环境辐射率 $L_{\text{pre}}=(0.8,0.7,0.6)$，辐照度贴图 $E=(0.30,0.32,0.35)$。求：(a) `baseColor=(0.6,0.2,0.1)`、`metallic=0` 时的 $L_{\text{diff}}$、$L_{\text{spec}}$ 与总出射；(b) `baseColor=(0.9,0.7,0.3)`、`metallic=1` 时的结果。

<details>
<summary>参考答案与解题思路</summary>

**(a)** `metallic=0`：$F_0=0.04$，$\rho_{\text{diff}}=(0.6,0.2,0.1)$。

$$
L_{\text{diff}}=(0.6,0.2,0.1)\times(0.30,0.32,0.35)=(0.1800,\;0.0640,\;0.0350)
$$

$$
F_0A+B=0.04\times0.8319+0.0223=0.0556
$$

$$
L_{\text{spec}}=0.0556\times(0.8,0.7,0.6)=(0.0445,\;0.0389,\;0.0333)
$$

$$
L_o=L_{\text{diff}}+L_{\text{spec}}\approx(0.2245,\;0.1029,\;0.0683)
$$

**(b)** `metallic=1`：漫反射为 0，$F_0=(0.9,0.7,0.3)$。

$$
F_0A+B=(0.9,0.7,0.3)\times0.8319+0.0223=(0.7710,\;0.6046,\;0.2719)
$$

$$
L_{\text{spec}}=(0.7710,\;0.6046,\;0.2719)\times(0.8,0.7,0.6)\approx(0.6168,\;0.4232,\;0.1631)
$$

总出射即 $L_{\text{spec}}$。可见金属把环境强烈染色并保留大部分能量；电介质只反射约 5.6% 的镜面能量，主体是漫反射。$E$ 已按 $\frac1\pi\int L_i\cos\theta\,d\omega$ 归一化，直接乘 `baseColor`；若存的是未除 $\pi$ 的辐照度，需再乘 $1/\pi$。

</details>

**练习 4（G-Buffer 带宽与 PCSS 半影）**：(a) 若 G-Buffer 采用 RT0 `RGBA8`、RT1 `RGBA16F`、RT2 `R32F` 共 16 B/px，分辨率 1920×1080，求 G-Buffer 显存与“几何 Pass 写 + 光照 Pass 读”在 60 fps 下的带宽；若改成 24 B/px、2560×1440 呢？(b) PCSS 中，光源宽度 $w_{\text{light}}=0.8$ m、遮挡物距光源 $d_b=1.5$ m、接收面距光源 $d_r=4.5$ m，半影全宽是多少？若阴影图覆盖 8 m、分辨率 $2048^2$，半影半径约多少个纹素？(c) 为什么延迟渲染难以直接使用 MSAA？

<details>
<summary>参考答案与解题思路</summary>

**(a)** 1920×1080 共 $2{,}073{,}600$ 像素：$16$ B/px 时显存 $33{,}177{,}600$ B $\approx31.64$ MiB；每帧写+读 $66{,}355{,}200$ B $\approx63.28$ MiB；60 fps 约 $3.98\times10^9$ B/s $\approx3.71$ GiB/s。24 B/px、2560×1440 共 $3{,}686{,}400$ 像素：显存 $88{,}473{,}600$ B $\approx84.38$ MiB；每帧读写 $176{,}947{,}200$ B $\approx168.75$ MiB；60 fps 约 $10.62\times10^9$ B/s $\approx9.89$ GiB/s。这还没算颜色缓冲与后处理；实际管线用通道压缩、法线编码、半精度来减负。

**(b)** 半影全宽：

$$
w_p=w_{\text{light}}\frac{d_r-d_b}{d_b}=0.8\times\frac{4.5-1.5}{1.5}=0.8\times2=1.6\ \mathrm{m}
$$

阴影图每米纹素数 $=2048/8=256$；半影全宽 $1.6\times256=409.6$ 个纹素，半径约 **205 个纹素**。

**(c)** MSAA 为每像素保存多个子样本。延迟渲染的几何 Pass 把材质写进 G-Buffer，若用 4× MSAA，每个附件都要存 4 份，显存与带宽直接 ×4；光照 Pass 是全屏屏幕空间计算，难以按子样本正确着色。半透明物体又无法写入单层 G-Buffer，需单独走前向通道，或改用 TAA/FXAA 与 Forward+/Clustered 方案。

</details>
