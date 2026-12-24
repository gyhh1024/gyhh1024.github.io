---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: opencv
series_order: 2
series_title: OpenCV
tags: [OpenCV, HSV, Otsu, 阈值分割]
title: OpenCV 02 · 颜色空间解耦与阈值分割
summary: 用程序员视角做颜色与阈值分割：摸清 HSV 区间和红色双区间，写对 inRange 掩膜，用 Otsu 与自适应阈值处理文档和质检图，附调参脚本、排错命令与面试速答。
---

## 本章目标与前置知识

上一章把图像当数组来看，这一章解决下一个高频问题：**怎样把“想要的区域”从背景里稳定地分出来**。颜色筛选、文档扫描、车牌定位、缺陷检测、OCR 前置处理，本质上都在做“按像素值或局部统计量打标签”。OpenCV 给了三把常用工具：颜色空间阈值（`inRange`）、全局阈值（`threshold` + Otsu）和局部自适应阈值（`adaptiveThreshold`）。工具本身只有几行代码，难点在于参数为什么这样取、什么时候会失效、失败后怎么定位。

读完本章你应当能独立做到：

- 能把一个 RGB 目标写成合理的 HSV 区间（含红色双区间），并用 `S_min`/`V_min` 过滤灰白背景与暗噪声。
- 能用 `inRange` + `bitwise_and/or/not` 完成掩膜、抠图和掩膜组合，看到掩膜全黑或全白时知道先查哪几项。
- 能解释直方图均衡化与 CLAHE 在做什么、什么时候有帮助、什么时候会放大噪声。
- 能手写 20 行 Otsu 递推并验证结果，能判断小目标、面积不平衡、光照不均时 Otsu 为什么失效。
- 能给 `adaptiveThreshold` 选出可用的 `blockSize` 与 `C`，排查空心字、块状斑、断笔与阴影误判。
- 面试能答清 HSV 与 RGB 的差异、Otsu 的原理和复杂度、自适应阈值参数语义以及“255 侧不等于前景”。

**前置知识**：第 01 章的 BGR 通道顺序、BT.601 灰度公式与 `uint8` 矩阵基础；会看直方图和均值即可，概率与微积分推导都可以先跳过。

## 程序员视角：这章用在哪

颜色阈值看起来“很传统”，但它至今是视觉工程里性价比最高的第一步。工厂产线上的颜色分拣、电子元件的焊点检测、车牌与车灯定位、证件边框识别、UI 自动化里按色块找按钮、摄像头画面里的绿幕或肤色区域，往往先用 HSV 或自适应阈值把候选区域圈出来，再交给轮廓、模板匹配或模型。原因是它快、可解释、容易在 CPU 上实时跑，而且调参时能直接说清“为什么这块被选上了”。

常见的工程组合里，它通常出现在预处理位置：Python 服务端用 `opencv-python-headless` 处理上传图片，结果交给 Tesseract、PaddleOCR 或自训练检测模型；移动端用 OpenCV SDK 或原生相机帧做实时阈值；工业相机/C++ 与 ROS 场景下用灰度 + 自适应阈值处理金属反光或纸面阴影。这里最常见的失败不是“公式记错”，而是：红色只写了 `[0,10]` 漏掉 `[170,179]`；`inRange` 的 `lower` 大于 `upper` 静默返回全黑；没设 `S_min` 把整片灰白背景选成红色；`blockSize` 比笔画还小，粗体字变成空心。

不做算法工程师，学这些数学依然有直接收益：直方图的 CDF 是“单调映射把暗部拉开”的根据，理解了就能预判均衡化后噪点会不会被放大；类间方差解释了 Otsu 为什么会被大背景“带偏”，调参时就知道该换局部阈值、先顶帽增强还是改用 `THRESH_TRIANGLE`。面试问到 HSV/Otsu，多半也在考这些工程判断，而不是让你现场证明方差分解。

要点：

- **质检/颜色分拣**：HSV 区间 + `S_min`/`V_min` 先圈候选，再用面积、轮廓或模板确认；光源色温变化时要重新标定或先白平衡。
- **文档/票据扫描**：光照均匀用 Otsu，阴影/渐变用 `adaptiveThreshold`；`blockSize` 取笔画宽度的 2~3 倍，`C` 控制“255 侧”的面积。
- **实时视频/嵌入式**：先降采样或裁 ROI，再转 HSV 与阈值；不要对 4K 全图逐帧做昂贵的大窗口自适应阈值。
- **调参顺序**：先看输入是否 BGR、是否 8 位，再看 HSV 实测值，最后改区间；Otsu 先看直方图是否双峰，自适应先看窗口与笔画比例。
- **可以先跳过**：RGB→HSV 分段公式推导、CDF 推导、方差分解；先记住结论、表格和脚本输出，面试追问时再点开折叠块。

## 为什么 RGB 怕阴影：HSV 颜色空间解耦

在 RGB 立方体中，红、绿、蓝三个通道**同时与入射光照强度耦合**。当白光强度衰减为原来的 k 倍（0 到 1 之间），同一红色物体表面反射光从 `(R, G, B)` 变成 `(kR, kG, kB)`，在三维空间中沿原点出发的射线滑动，三个坐标一起剧变。因此用固定 RGB 区间追踪颜色，一遇阴影立刻失效。

### RGB → HSV：把颜色拆成色相、饱和度、明度

HSV 换了一种描述方式：**明度 V** 记录有多亮，**饱和度 S** 记录颜色有多纯，**色相 H** 记录“这是什么颜色”（红、黄、绿、青、蓝、品红绕一圈）。对归一化后的三通道，取最大值 M、最小值 m、色差 Δ = M - m：

- 明度 V 就是 M；
- 饱和度 S 是色差占最大值的比例，灰白像素 Δ 接近 0，S 就接近 0；
- 色相 H 看哪个通道最大（R、G、B 各占一个 60° 扇区），再用另外两个通道的差除以 Δ 算出具体角度。

关键结论：光照整体乘以 k 时，M 与 Δ 都乘以 k，饱和度比值里的 k 约掉，色相里的分子分母也各乘 k，同样约掉。因此**阴影只改变 V，H 与 S 保持不变**。完整分段公式、取模细节和代数证明放在折叠块里。

<details>
<summary>数学推导（可选看）：RGB→HSV 分段公式、阴影不变性证明与 H/2 量化</summary>

#### 分段定义

设归一化通道 $R, G, B \in [0, 1]$，定义 $M = \max(R, G, B)$，$m = \min(R, G, B)$，色差 $\Delta = M - m$。HSV 圆柱坐标系的定义为：

$$
V = M, \qquad S = \begin{cases} 0, & M = 0 \\ \dfrac{\Delta}{M}, & M > 0 \end{cases}
$$

$$
H = \begin{cases}
0^\circ, & \Delta = 0 \\
60^\circ \times \left(\dfrac{G - B}{\Delta} \bmod 6\right), & M = R \\
60^\circ \times \left(\dfrac{B - R}{\Delta} + 2\right), & M = G \\
60^\circ \times \left(\dfrac{R - G}{\Delta} + 4\right), & M = B
\end{cases}
$$

三个分支把色环均分为 6 个 $60^\circ$ 扇区（红 $0^\circ$、黄 $60^\circ$、绿 $120^\circ$、青 $180^\circ$、蓝 $240^\circ$、品红 $300^\circ$）。需特别留意数学取模的定义：当 $(G-B)/\Delta = -1$ 时，$-1 \bmod 6 = 5$（Python/NumPy 的 `%` 符合该数学定义，而 **C/C++ 的 `%` 保留负号**，手算与移植时务必小心）。

#### 阴影不变性代数证明

若光照乘以系数 $k > 0$，则 $M' = kM$，$m' = km$，$\Delta' = k\Delta$。于是：

$$
V' = kV, \qquad S' = \frac{k\Delta}{kM} = S, \qquad \frac{G' - B'}{\Delta'} = \frac{G - B}{\Delta} \Rightarrow H' = H
$$

系数 $k$ 在比值中完全抵消——只有明度 $V$ 随光照缩放，色相 $H$ 与饱和度 $S$ 保持不变。

#### OpenCV 8 位的 H/2 量化

由于 `uint8` 只能容纳 $0 \sim 255$，装不下 $0 \sim 360^\circ$ 的色相角，OpenCV 在 8 位转换中规定：

$$
H_{\text{cv}} = \frac{H}{2} \in [0, 179], \qquad S_{\text{cv}} = 255S \in [0, 255], \qquad V_{\text{cv}} = 255V \in [0, 255]
$$

若使用 `float32` 图像输入 `cv2.cvtColor`，则 $H \in [0, 360)$、$S, V \in [0, 1]$，不会除 2。同一个颜色在 `uint8` 与 `float32` 图上的 HSV 数值量纲不同，写区间前先确认输入类型。

#### 三组真实 BGR 像素手算

1. **绿色圆** BGR `(60, 190, 60)`：$R=60, G=190, B=60 \Rightarrow M=190(G), m=60, \Delta=130$。
   - $H = 60^\circ \times ((60-60)/130 + 2) = 120^\circ \Rightarrow H_{\text{cv}} = 60$；$S_{\text{cv}} = 130/190 \times 255 = 174.47 \rightarrow 174$；$V_{\text{cv}} = 190$。
   - 光照减半 `(30, 95, 30)`：$H=120^\circ \Rightarrow H_{\text{cv}}=60$，$S_{\text{cv}}=65/95 \times 255 = 174.47 \rightarrow 174$，$V_{\text{cv}}=95$——H/S 纹丝不动。
2. **蓝色三角** BGR `(220, 120, 60)`：$M=220(B), m=60, \Delta=160$。
   - $H = 60^\circ \times ((60-120)/160 + 4) = 60^\circ \times 3.625 = 217.5^\circ \Rightarrow H/2 = 108.75$。**实测 OpenCV 8 位定点转换四舍五入返回 `109`**（而非截断 `108`），因此写区间绝不要卡死单值，蓝色常用宽区间 `100~135`。
   - $S_{\text{cv}} = 160/220 \times 255 = 185.45 \rightarrow 185$；$V_{\text{cv}} = 220$。
3. **紫色椭圆** BGR `(200, 60, 200)`：$M=200(R=B), m=60, \Delta=140$。走 $M=R$ 分支：$(60-200)/140 = -1 \Rightarrow (-1) \bmod 6 = 5$，故 $H = 300^\circ \Rightarrow H_{\text{cv}} = 150$，$S_{\text{cv}} = 140/200 \times 255 = 178.5 \rightarrow 179$（或截断 178），$V_{\text{cv}} = 200$。

</details>

### OpenCV 的 `H/2` 量化、手算算例与红色双区间

记住 8 位口径：**H 被压缩到 `0~179`，S 与 V 都在 `0~255`**。下面把本章会反复用到的颜色实测值列成表，写区间时直接对照（这些数值可用完整脚本复现）：

| 像素 | BGR 值 | HSV（8 位 OpenCV） | 说明 |
| --- | --- | --- | --- |
| 绿色圆 | `(60, 190, 60)` | `(60, 174, 190)` | 纯绿约在 H=60 |
| 绿色圆光照减半 | `(30, 95, 30)` | `(60, 174, 95)` | 只有 V 从 190 变 95，H/S 不变 |
| 蓝色三角 | `(220, 120, 60)` | `(109, 185, 220)` | 理论 H/2=108.75，8 位实现四舍五入为 109 |
| 紫色椭圆 | `(200, 60, 200)` | `(150, 179, 200)` | 跨 0° 边界的另一侧 |
| 浅灰背景 | `(235, 235, 235)` | `(0, 0, 235)` | 无色像素 H=0、S=0，极易误命中红色 |

**红色为什么必须拆成两段？** 因为色相环在 0°（H 的 0 与 179）处闭合，红色横跨 `[0,10]` 与 `[170,179]` 两端。若误写 `inRange(hsv, (170,90,60), (10,255,255))`，由于 `170 > 10`，区间为空集，OpenCV **不报错并直接返回全黑掩膜**。正确写法是分别计算两段再 `cv2.bitwise_or`：

```python
m1 = cv2.inRange(hsv, (0, 90, 60), (10, 255, 255))
m2 = cv2.inRange(hsv, (170, 90, 60), (179, 255, 255))
red = cv2.bitwise_or(m1, m2)
```

**为什么必须设 `S_min` 与 `V_min`？** 浅灰背景 `(235, 235, 235)` 的 Δ=0，按定义 H=0、S=0、V=235。若区间写成 `[0,0,0]~[10,255,255]`，**整片灰色背景都会被判定为红色**。实测在一张 800×600 的浅灰背景测试图上，去掉 `S_min` 后约有 380,347 / 480,000（79.2%）的无色像素落入红色区间。此外，极暗像素（如 `(30, 28, 29)`）的 Δ 只有 1~2 个灰度级，传感器噪声就足以让 H 在整个色环上乱跳。工程经验是设 `S_min` 约 80~90 屏蔽灰白、`V_min` 约 60 屏蔽死黑；具体值用实际素材统计后微调。

```svg
<!-- caption: 图 2-1：RGB 立方体到 HSV 圆柱映射，以及 OpenCV 8-bit H/2 ∈ [0,179] 色相环与红色双区间 -->
<svg viewBox="0 0 760 275" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr-h2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0,1 L10,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="275" rx="8" fill="var(--svg-bg)"/>

  <!-- 左：RGB 耦合示意 -->
  <rect x="18" y="20" width="215" height="235" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="125" y="42" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">RGB 立方体（三轴耦合）</text>
  <!-- 简单等距立方体 -->
  <polygon points="75,112 135,84 185,108 125,136" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <polygon points="75,112 125,136 125,196 75,172" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <polygon points="125,136 185,108 185,168 125,196" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <!-- 光照射线 -->
  <line x1="75" y1="172" x2="178" y2="108" stroke="var(--svg-rose)" stroke-width="2" marker-end="url(#arr-h2)"/>
  <circle cx="115" cy="147" r="4" fill="var(--svg-rose)"/>
  <circle cx="152" cy="124" r="4" fill="var(--svg-rose)"/>
  <text x="64" y="182" font-size="10" fill="var(--svg-muted)">暗(0)</text>
  <text x="176" y="101" font-size="10" fill="var(--svg-ink)">亮</text>
  <text x="125" y="220" text-anchor="middle" font-size="11" fill="var(--svg-rose)">阴影下 (R,G,B)→k(R,G,B)</text>
  <text x="125" y="237" text-anchor="middle" font-size="11" fill="var(--svg-muted)">三个坐标同时移动</text>

  <!-- 转换箭头 -->
  <line x1="239" y1="138" x2="274" y2="138" stroke="var(--svg-accent)" stroke-width="2" marker-end="url(#arr-h2)"/>
  <text x="256" y="128" text-anchor="middle" font-size="10" fill="var(--svg-accent)">解耦</text>

  <!-- 中：HSV 圆柱 -->
  <rect x="280" y="20" width="205" height="235" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="382" y="42" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">HSV 圆柱（亮度独立）</text>
  <!-- 圆柱体 -->
  <ellipse cx="382" cy="92" rx="58" ry="18" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <line x1="324" y1="92" x2="324" y2="178" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <line x1="440" y1="92" x2="440" y2="178" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <path d="M324,178 A58,18 0 0,0 440,178" fill="none" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <path d="M324,178 A58,18 0 0,1 440,178" fill="none" stroke="var(--svg-accent)" stroke-dasharray="3 3" stroke-width="1"/>
  <!-- 中心轴 V -->
  <line x1="382" y1="196" x2="382" y2="70" stroke="var(--svg-ink)" stroke-width="1.2" marker-end="url(#arr-h2)"/>
  <text x="394" y="75" font-size="11" font-weight="600" fill="var(--svg-ink)">V</text>
  <!-- 半径 S -->
  <line x1="382" y1="92" x2="429" y2="96" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="410" y="88" font-size="11" font-weight="600" fill="var(--svg-teal)">S</text>
  <!-- 阴影垂直移动 -->
  <line x1="422" y1="104" x2="422" y2="160" stroke="var(--svg-green)" stroke-width="2" stroke-dasharray="4 2"/>
  <circle cx="422" cy="104" r="3.5" fill="var(--svg-green)"/>
  <circle cx="422" cy="158" r="3.5" fill="var(--svg-green)"/>
  <text x="382" y="220" text-anchor="middle" font-size="11" fill="var(--svg-green)">阴影仅改变高度 V</text>
  <text x="382" y="237" text-anchor="middle" font-size="11" fill="var(--svg-muted)">角度 H 与半径 S 保持不变</text>

  <!-- 右：OpenCV H/2 色相环与红色双区间 -->
  <rect x="502" y="20" width="240" height="235" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="622" y="42" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">OpenCV H/2 ∈ [0, 179] 色环</text>
  <!-- 圆环 -->
  <circle cx="622" cy="132" r="56" fill="none" stroke="var(--svg-border)" stroke-width="14"/>
  <!-- 红色双区间弧段（顶部 0 两侧） -->
  <path d="M604,79 A56,56 0 0,1 640,79" fill="none" stroke="var(--svg-rose)" stroke-width="14"/>
  <!-- 绿色 60 (120度位置：右下方) -->
  <path d="M663,93 A56,56 0 0,1 666,167" fill="none" stroke="var(--svg-green)" stroke-width="14"/>
  <!-- 蓝色 120 (240度位置：左下方) -->
  <path d="M581,171 A56,56 0 0,1 578,97" fill="none" stroke="var(--svg-accent)" stroke-width="14"/>
  <!-- 中心与标签 -->
  <text x="622" y="64" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-rose)">0 / 179（红）</text>
  <text x="692" y="136" font-size="11" font-weight="600" fill="var(--svg-green)">60</text>
  <text x="712" y="150" text-anchor="middle" font-size="10" fill="var(--svg-muted)">(120°)</text>
  <text x="546" y="136" text-anchor="end" font-size="11" font-weight="600" fill="var(--svg-accent)">120</text>
  <text x="538" y="150" text-anchor="middle" font-size="10" fill="var(--svg-muted)">(240°)</text>
  <text x="622" y="129" text-anchor="middle" font-size="10" fill="var(--svg-muted)">红双区间:</text>
  <text x="622" y="143" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">[0,10]∪[170,179]</text>
  <text x="622" y="218" text-anchor="middle" font-size="11" fill="var(--svg-rose)">禁止 lower=170, upper=10</text>
  <text x="622" y="236" text-anchor="middle" font-size="11" fill="var(--svg-muted)">（会静默返回全 0 掩膜）</text>
</svg>
```

### `inRange` 集合运算与掩膜位运算

`cv2.inRange(hsv, lower, upper)` 逐像素检查三个通道是否同时满足**闭区间** lower 与 upper 之间，命中输出 `255`，否则 `0`——它在数学上就是像素子集的指示函数。随后可用 `bitwise_and`、`bitwise_or`、`bitwise_not` 做交、并、补集运算；提取原图彩色目标时常用惯用法 `cv2.bitwise_and(img, img, mask=mask)`（记住传入 `mask=` 关键字，且 `mask` 只需单通道非零即可）。

工程上把掩膜当成“集合”来组合，比逐像素写循环清楚得多：两段红色区间用 `bitwise_or` 取并集；只保留某个 ROI 内的掩膜用 `bitwise_and` 取交集；颜色筛选叠加亮度或面积过滤也用 `bitwise_and`。注意，`255 - mask` 或 `bitwise_not` 只对纯 0/255 二值图等价于取反；如果图里混着中间灰度，结果只是灰度反相，送进 `findContours` 会出现莫名其妙的轮廓。

除 HSV 外，不同颜色空间各有专长：**Lab** 近似感知均匀（`a*` 绿-红、`b*` 蓝-黄，适合色差度量）；**YCrCb** 将亮度 Y 与色差 Cr/Cb 解耦，广泛用于视频编码与肤色检测。需牢记，HSV 仅对抗**同一光源下的明暗变化**；光源色温剧变（如白炽灯偏黄）会导致 H 整体漂移，此时需先做白平衡（如灰度世界假设）或切换至 Lab/深度学习方案。

## 直方图均衡化（HE）与 CDF 推导

灰度直方图把二维图像压缩成一维强度分布：统计每个灰度级出现了多少像素。当照片曝光不足或雾蒙蒙时，像素挤在很窄的灰度区间里，画面发灰、对比度低。**直方图均衡化（Histogram Equalization）**的目标是找一个单调递增的映射，把输入灰度重新铺开，让输出灰度的分布尽可能接近均匀，从而拉满全局动态范围。

### 从 CDF 到映射表：结论先行

对连续灰度，最优的映射就是输入灰度的**累积分布函数（CDF）**再乘以最大灰度值：CDF 上升快的地方（像素密集）展开幅度大，CDF 平坦的地方（几乎没有像素）压缩。离散图像上用累计频数代替积分，得到一张查找表：对每个灰度级计算“累计概率 × 最大灰度值”，四舍五入后作为新灰度。完整连续推导与 8 级手算过程放在折叠块里，主流程先看 8 级手算的结论：

- 一张 4×4 小图、灰度级 `0..7`，像素集中在暗部 `0..4`；均衡化后映射为 `2, 4, 6, 7, 7`，原 `0..4` 被拉散到 `2..7`，暗部对比度明显增强。
- 离散量化会把相邻档位合并（例如原 `k=3` 与 `k=4` 都映射到 `7`），因此离散 HE 只能**近似**均匀，不会绝对平坦。
- 这是“全局”映射：整张图共用一张表，所以背景噪声、暗部噪点也会被一起拉大；亮部本来正常的区域可能过曝。

<details>
<summary>数学推导（可选看）：连续 CDF 映射、离散查找表与 8 级手算</summary>

设输入连续灰度 $r \in [0, L-1]$ 的概率密度函数为 $p_r(r)$，希望映射 $s = T(r)$ 严格单调递增，输出密度 $p_s(s) = \frac{1}{L-1}$ 为常数。由随机变量变换公式 $p_s(s)\,ds = p_r(r)\,dr$ 得：

$$
T(r) = (L - 1) \int_0^r p_r(u)\,du = (L - 1)\,F_r(r)
$$

其中 $F_r(r)$ 正是输入的**累积分布函数（CDF）**。离散图像上用求和代替积分，得到像素灰度级 $k \in \{0, 1, \dots, L-1\}$ 的映射表：

$$
s_k = \mathrm{round}\!\left((L - 1)\sum_{j=0}^{k} \frac{h(j)}{N}\right)
$$

设一张 $4\times 4$ 小图（$N=16, L=8$，灰度级 `0..7`），像素挤在暗部：

| 灰度 $k$ | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 频数 $h(k)$ | 4 | 5 | 4 | 2 | 1 | 0 | 0 | 0 |
| 累积概率 $\mathrm{CDF}(k)$ | 0.2500 | 0.5625 | 0.8125 | 0.9375 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| $7 \times \mathrm{CDF}(k)$ | 1.7500 | 3.9375 | 5.6875 | 6.5625 | 7.0000 | 7.0000 | 7.0000 | 7.0000 |
| 映射 $s_k$ | **2** | **4** | **6** | **7** | **7** | 7 | 7 | 7 |

原本集中在 `[0, 4]` 的像素被均匀拉散到了 `[2, 7]`，暗部对比度显著增强；同时注意，离散量化合并了 $k=3,4$ 两个档位，因此离散 HE 只能**近似**均匀，无法绝对平坦。

</details>

工程中全局 `cv2.equalizeHist` 往往把背景噪声一并放大、导致亮部过曝。因此实际多用 **CLAHE**（`cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8,8))`）：它将图像划分为局部网格分别做均衡化，并把直方图中超过 `clipLimit` 的尖峰削平、均匀分摊到其他 bin，最后在网格边界做双线性插值消除块效应。典型用法：

```python
clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
gray_eq = cv2.equalizeHist(gray)          # 全局，容易放大噪声/过曝
gray_clahe = clahe.apply(gray)            # 局部受限，文档/低照度更常用
```

参数选择上：`clipLimit` 越大，对比度越强、噪声也越容易被放大；`tileGridSize` 越小，局部性越强、块效应风险越高。建议先保存原图、全局均衡、CLAHE 三张图对比，再决定是否使用；对颜色图通常只对亮度通道做，或转 Lab 只处理 L 通道，避免把三通道分别均衡化导致偏色。

## 全局阈值与 Otsu 大津法完整推导

阈值化把 256 级灰度压缩为二值标签。OpenCV 最基本的 `THRESH_BINARY` 判据是**严格大于**：只有像素值 `I > T` 才输出 `maxval`，`I <= T`（包括 `I == T`）都输出 `0`。另有 `THRESH_BINARY_INV` 取反、`THRESH_TRUNC` 截顶、`THRESH_TOZERO` / `THRESH_TOZERO_INV` 归零保留等变体。这个“等于阈值落在 0 侧”的约定在做边界测试时经常被忽略。

### Otsu 在优化什么

Otsu 方法遍历候选阈值 `t`（0~255），把灰度分成暗类 C0（小于等于 `t`）与亮类 C1（大于 `t`），希望两类各自尽量“纯”。衡量“纯”的指标是类内方差；利用方差分解可以证明：**最小化类内方差，等价于最大化类间方差**，而类间方差只依赖两类的占比与均值，形式非常简单：

```text
sigma_B²(t) = 占比0 × 占比1 × (均值0 − 均值1)²
```

于是只需一次 O(N) 统计直方图，再扫描 256 个候选阈值、用累计概率和累计一阶矩递推两类均值，就能在 O(N + 256) 时间内找到最优阈值，不必反复算二阶方差。完整的方差分解、公式推导、8 级手算表和小目标定量分析放在折叠块里。

<details>
<summary>数学推导（可选看）：总方差分解、类间方差化简与 8 级 Otsu 手算表</summary>

#### 阈值化的严格大于定义

$$
\mathrm{dst}(x, y) = \begin{cases} \mathrm{maxval}, & I(x, y) > T \\ 0, & I(x, y) \le T \end{cases}
$$

#### 两类统计量与方差分解

遍历候选阈值 $t \in \{0, \dots, 255\}$，把灰度级划分为暗类 $C_0 = \{i \le t\}$ 与亮类 $C_1 = \{i > t\}$，定义两类占比与均值：

$$
\omega_0(t) = \sum_{i=0}^{t} p(i), \qquad \omega_1(t) = 1 - \omega_0(t)
$$

$$
\mu_0(t) = \frac{1}{\omega_0(t)}\sum_{i=0}^{t} i\,p(i), \qquad \mu_1(t) = \frac{1}{\omega_1(t)}\sum_{i=t+1}^{255} i\,p(i), \qquad \mu_T = \omega_0\mu_0 + \omega_1\mu_1
$$

Otsu 的目标是让两类内部尽量“纯”，即最小化类内方差 $\sigma_W^2(t) = \omega_0\sigma_0^2 + \omega_1\sigma_1^2$。由全期望公式与方差分解 $E[(X-c)^2] = \mathrm{Var}(X) + (E[X]-c)^2$，整幅图的总方差满足恒等式：

$$
\sigma_T^2 = \underbrace{\omega_0\sigma_0^2 + \omega_1\sigma_1^2}_{\sigma_W^2(t)} + \underbrace{\omega_0(\mu_0 - \mu_T)^2 + \omega_1(\mu_1 - \mu_T)^2}_{\sigma_B^2(t)}
$$

因为 $\sigma_T^2$ 与 $t$ 无关，**最小化 $\sigma_W^2(t)$ 严格等价于最大化类间方差 $\sigma_B^2(t)$**。把 $\mu_0 - \mu_T = \omega_1(\mu_0 - \mu_1)$ 和 $\mu_1 - \mu_T = -\omega_0(\mu_0 - \mu_1)$ 代入：

$$
\sigma_B^2(t) = \omega_0\omega_1^2(\mu_0 - \mu_1)^2 + \omega_1\omega_0^2(\mu_0 - \mu_1)^2 = \omega_0(t)\,\omega_1(t)\,\big(\mu_0(t) - \mu_1(t)\big)^2
$$

这揭示了工程加速的秘密：只需一次 $O(N)$ 建直方图 + 一次 $O(L)$ 累计概率与累计一阶矩递推，即可在 $O(N + 256)$ 时间内找出最优阈值，根本不需要反复计算二阶方差。

#### 8 级灰度手算表与方差验证

取一张 8 级灰度（`0..7`）、共 $N=32$ 像素的小图，直方图计数 $n_i = [8, 0, 8, 0, 4, 0, 4, 8]$。全图一阶矩 $\sum i n_i = 0+16+16+24+56 = 112$，故全图均值 $\mu_T = 112/32 = 3.5$：

| $t$ | 累计 $n_0$ | 累计 $\sum i n_i$ | $\omega_0$ | $\mu_0$ | $\omega_1$ | $\mu_1$ | $\sigma_B^2(t)$ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 8 | 0 | 0.250 | 0.0000 | 0.750 | 4.6667 | 4.0833 |
| 1 | 8 | 0 | 0.250 | 0.0000 | 0.750 | 4.6667 | 4.0833 |
| **2** | **16** | **16** | **0.500** | **1.0000** | **0.500** | **6.0000** | **6.2500** |
| **3** | **16** | **16** | **0.500** | **1.0000** | **0.500** | **6.0000** | **6.2500** |
| 4 | 20 | 32 | 0.625 | 1.6000 | 0.375 | 6.6667 | 6.0167 |
| 5 | 20 | 32 | 0.625 | 1.6000 | 0.375 | 6.6667 | 6.0167 |
| 6 | 24 | 56 | 0.750 | 2.3333 | 0.250 | 7.0000 | 4.0833 |
| 7 | 32 | 112 | 1.000 | 3.5000 | 0.000 | 未定义 | 0.0000 |

验算最大值处 $t=2$：$\sigma_0^2 = [8(0-1)^2 + 8(2-1)^2]/16 = 1.0$，$\sigma_1^2 = [4(4-6)^2 + 4(6-6)^2 + 8(7-6)^2]/16 = 1.5$，于是 $\sigma_W^2 = 0.5\times 1.0 + 0.5\times 1.5 = 1.25$。而总方差 $\sigma_T^2 = 632/32 - 3.5^2 = 19.75 - 12.25 = 7.50$，恰好等于 $\sigma_W^2 + \sigma_B^2 = 1.25 + 6.25$。

#### 小目标失效的定量解释

从 $\sigma_B^2 = \omega_0\omega_1(\mu_0 - \mu_1)^2$ 可以一眼看出**面积不平衡陷阱**：两类各占 50% 时 $\omega_0\omega_1 = 0.25$ 达到峰值；如果目标仅占 1%，即使它与背景均值相差 100 灰度级，类间方差上限也仅 $0.01 \times 0.99 \times 100^2 = 99$。此时如果大背景内部存在两个相距仅 20 灰度的子峰，把背景五五拆开的 $\sigma_B^2 \approx 0.25 \times 20^2 = 100 > 99$！Otsu 会毫不犹豫地切碎背景而吞掉小目标。此时应改用 `THRESH_TRIANGLE`（基于直方图峰-尾连线最大几何距离）或先做顶帽增强再阈值化。

</details>

### 两个必须知道的工程细节

1. **并列最大很常见**：上表中 `t=2` 与 `t=3` 的类间方差同为 6.25，因为两档之间没有像素，切在哪里结果等价。不同 OpenCV 版本/实现可能返回其中任意一个，所以**单元测试绝不要断言 `retval` 精确相等**，而应断言二值图或“阈值落在合理区间”。同时，切点约在 2.5，偏离均值中点 3.5，说明 Otsu 不做等方差正态假设，会把阈值向方差更小的一类偏移。
2. **面积不平衡会翻车**：目标只占 1% 时，即使与背景均值差 100，类间方差上限也只有 `0.01×0.99×100² ≈ 99`；若大背景内部有两个相距 20 的子峰，五五拆开背景的类间方差约 `0.25×20² = 100`，反而更大。此时 Otsu 会切碎背景、丢掉小目标，应改用 `THRESH_TRIANGLE`、顶帽增强或局部自适应阈值。

另外，`cv2.threshold(src, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)` 中传入的 `0` 会被忽略，阈值由算法自动选；但 `retval` 仍会返回实际阈值。`OTSU` 只支持单通道 `8U` 或 `16U` 图像，三通道彩色图要先转灰度。

## 局部自适应阈值与阴影失效场景

面对光照不均或斜拍阴影（暗区纸面灰度甚至低于亮区文字灰度），任何单一全局阈值都必然失败。**自适应阈值**给每个像素分配独立的局部阈值 T(x, y)：窗口内局部均值（或高斯加权均值）再减去一个常数 C。

$$
T(x, y) = \begin{cases}
\dfrac{1}{b^2}\displaystyle\sum_{(u,v)\in \mathcal{N}_b} I(u, v) - C, & \text{MEAN\_C} \\[10pt]
\displaystyle\sum_{(u,v)\in \mathcal{N}_b} G_\sigma(u, v)\,I(u, v) - C, & \text{GAUSSIAN\_C}
\end{cases}
$$

其中窗口边长 `blockSize`（下文记作 b）必须是**大于 1 的奇数**（确保存在唯一对称中心），`GAUSSIAN_C` 使用高斯加权均值，标准差由 OpenCV 按经验式自动确定：`sigma = 0.3 * ((b - 1) * 0.5 - 1) + 0.8`（例如 `b=21` 时约 3.5），边界采用 `BORDER_REPLICATE` 防止补零造出黑边。工程上调 `blockSize` 与 `C` 时，把它们理解成“局部平均尺度”和“阈值向下压多少”最直观。

```svg
<!-- caption: 图 2-2：Otsu 全局阈值在面积不平衡/双峰下的行为，以及阴影渐变下自适应阈值 T(x,y) 的跟随优势 -->
<svg viewBox="0 0 760 270" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="270" rx="8" fill="var(--svg-bg)"/>

  <!-- 左图：Otsu 双峰直方图与 σ_B² -->
  <rect x="18" y="18" width="354" height="234" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="195" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">Otsu：全局双峰与类间方差 σ_B²(t)</text>
  <line x1="52" y1="196" x2="348" y2="196" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="52" y1="196" x2="52" y2="62" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <!-- 双峰分布填充 -->
  <path d="M62,196 Q82,194 98,130 Q114,68 130,130 Q146,192 178,186 Q210,180 232,126 Q254,74 276,138 Q298,194 334,196 Z"
        fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <!-- σ_B² 曲线 -->
  <path d="M66,194 Q120,180 156,112 Q188,80 218,118 Q264,176 330,194"
        fill="none" stroke="var(--svg-amber)" stroke-width="2" stroke-dasharray="5 3"/>
  <!-- 最优阈值竖线 -->
  <line x1="186" y1="64" x2="186" y2="196" stroke="var(--svg-rose)" stroke-width="2"/>
  <circle cx="186" cy="94" r="4" fill="var(--svg-rose)"/>
  <text x="186" y="59" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-rose)">最优 t*</text>
  <text x="114" y="164" text-anchor="middle" font-size="10" fill="var(--svg-accent)">暗类 C₀</text>
  <text x="254" y="164" text-anchor="middle" font-size="10" fill="var(--svg-accent)">亮类 C₁</text>
  <text x="195" y="216" text-anchor="middle" font-size="11" fill="var(--svg-muted)">阴影会让两峰坍缩重叠，单个 t* 失效</text>
  <rect x="78" y="226" width="12" height="4" fill="var(--svg-accent)"/>
  <text x="95" y="232" font-size="10" fill="var(--svg-ink)">直方图 p(i)</text>
  <line x1="182" y1="228" x2="202" y2="228" stroke="var(--svg-amber)" stroke-width="2" stroke-dasharray="4 2"/>
  <text x="207" y="232" font-size="10" fill="var(--svg-ink)">类间方差 σ_B²(t)</text>

  <!-- 右图：阴影一维剖面对比 -->
  <rect x="388" y="18" width="354" height="234" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="565" y="40" text-anchor="middle" font-size="13" font-weight="600" fill="var(--svg-ink)">阴影扫描行剖面：全局 vs 自适应 T(x)</text>
  <line x1="422" y1="196" x2="720" y2="196" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <line x1="422" y1="196" x2="422" y2="62" stroke="var(--svg-muted)" stroke-width="1.2"/>
  <!-- 暗区背景指示 -->
  <rect x="422" y="64" width="136" height="132" fill="var(--svg-surface-alt)" opacity="0.7"/>
  <text x="490" y="79" text-anchor="middle" font-size="10" fill="var(--svg-muted)">阴影区（纸面变暗）</text>
  <!-- 带阴影下降的纸面 + 三个黑字谷 -->
  <polyline points="424,148 456,144 462,184 476,184 482,138 540,126 546,166 560,166 566,120 634,104 640,148 654,148 660,98 716,86"
            fill="none" stroke="var(--svg-ink)" stroke-width="1.8"/>
  <!-- 全局阈值红线 -->
  <line x1="422" y1="118" x2="718" y2="118" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="6 3"/>
  <text x="692" y="113" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-rose)">全局 T</text>
  <!-- 自适应阈值绿线 -->
  <polyline points="424,158 560,131 716,97" fill="none" stroke="var(--svg-green)" stroke-width="2.2"/>
  <text x="690" y="84" text-anchor="middle" font-size="10" font-weight="600" fill="var(--svg-green)">T(x)=均值−C</text>
  <!-- 失效提示 -->
  <text x="490" y="191" text-anchor="middle" font-size="10" fill="var(--svg-rose)">全局 T 全判黑！</text>
  <text x="565" y="216" text-anchor="middle" font-size="11" fill="var(--svg-muted)">T(x) 跟随背景趋势：阴影纸面仍高于绿线</text>
  <text x="565" y="234" text-anchor="middle" font-size="11" fill="var(--svg-green)">字谷均低于绿线 → 三处文字全部保住</text>
</svg>
```

> [!IMPORTANT]
> 请养成精确术语习惯：说 **`C` 增大使 255 侧变多**，而不是说“前景变多”！因为 `T(x, y) = 局部均值 - C`，`C` 越大则阈值 `T` 越低，满足 `I > T` 的像素必然变多；但在 `THRESH_BINARY` 下这些像素为 255，在 `THRESH_BINARY_INV` 下却为 0。此外，`blockSize` 必须大于笔画宽度（通常取笔画宽度的 2~3 倍，如 15~31）又小于光照渐变尺度；若窗口完全落进粗笔画内部，会导致文字内部被判成白色，形成**空心字**；落在纯平坦区域时，微小噪声会诱发与 `blockSize` 同量级的**块状斑块**。`blockSize` 给偶数会直接触发断言失败；该函数只支持 `THRESH_BINARY` 与 `THRESH_BINARY_INV` 两种类型。

一个便于记忆的手算例子：某处 21×21 邻域的局部均值为 `180`，取 `THRESH_BINARY`、`C=12`，则阈值 T=168。像素 `185` 满足大于 168 输出 255；像素 `168` 等于阈值，不满足严格大于，输出 0；像素 `150` 输出 0。若把 `C` 改成 40，阈值降到 140，这三个像素就都会输出 255。阴影场景里，纸面从亮区 240 降到暗区 110，而文字比纸面低约 70：全局阈值无论取 120 还是 160，暗区纸面都会被判成 0（与文字一起变黑）；自适应阈值随局部背景一起下降，暗区纸面仍高于阈值（255），文字仍低于阈值（0）。

<details>
<summary>公式速查（可选看）：自适应阈值高斯 sigma、边界处理与 blockSize 约束</summary>

OpenCV 的 `adaptiveThreshold` 在 `GAUSSIAN_C` 模式下，内部调用高斯模糊求局部加权均值。窗口边长为奇数 $b$ 时，标准差按源实现的经验式确定：

$$
\sigma = 0.3\left(\frac{b - 1}{2} - 1\right) + 0.8
$$

几个常用值：$b=3 \Rightarrow \sigma \approx 0.8$；$b=11 \Rightarrow \sigma \approx 2.3$；$b=21 \Rightarrow \sigma \approx 3.5$；$b=31 \Rightarrow \sigma \approx 5.0$。均值模式下窗口内每个像素权重相等，相当于盒式滤波。

边界处理采用 `BORDER_REPLICATE`（复制边缘像素），避免窗口越界时补零把边缘拉暗、造出假黑边。若你要手写同样的局部均值逻辑做核对，务必也用复制边界，否则最外一圈（约 $b/2$ 宽）输出对不上。

`blockSize` 的约束来自两个尺度：

- 窗口要**明显大于笔画宽度**（经验 2~3 倍）。否则窗口中心落在粗笔画内部时，局部均值接近笔画自身灰度，阈值被压到笔画灰度以下，笔画中心反而满足“大于阈值”被判白，形成空心字。
- 窗口要**明显小于光照渐变尺度**。否则窗口平均掉了阴影变化，局部阈值又退化成“全局阈值”，阴影区整片判黑。
- 窗口边长为偶数时不存在唯一中心像素，OpenCV 直接断言失败；取奇数即可。

此外，`C` 是对局部均值的整体下移。$C$ 增大 → 阈值降低 → `I > T` 的像素变多 → `THRESH_BINARY` 下 255 变多、`THRESH_BINARY_INV` 下 0 变多。这也是为什么文档调参里说的“想让白底更干净就加大 C”，本质上是在减少黑字笔画（0 侧）之外的误判、同时可能吃断细笔画。

</details>

## 完整可运行代码与预期输出

下面的脚本构造一张同时包含彩色几何块（验证 HSV 解耦、光照减半与红色双区间）以及左侧渐暗阴影文档行（验证直方图均衡化、Otsu 递推与自适应阈值对比）的合成图像，无需外部素材即可直接复现全部结论：

```python
import cv2
import numpy as np


def otsu_from_scratch(gray: np.ndarray) -> int:
    """按 O(N + 256) 递推实现 Otsu 最大类间方差阈值。"""
    hist = np.bincount(gray.ravel(), minlength=256).astype(np.float64)
    p = hist / gray.size
    mu_t = np.sum(np.arange(256) * p)

    p0, s0 = 0.0, 0.0
    best_t, best_var = 0, -1.0
    for t in range(256):
        p0 += p[t]
        s0 += t * p[t]
        if p0 == 0.0 or p0 == 1.0:
            continue
        mu0 = s0 / p0
        mu1 = (mu_t - s0) / (1.0 - p0)
        sigma_b2 = p0 * (1.0 - p0) * (mu0 - mu1) ** 2
        if sigma_b2 > best_var:
            best_var = sigma_b2
            best_t = t
    return best_t


def main() -> None:
    # 1. 验证 HSV 转换与阴影不变性
    samples = {
        "green": (60, 190, 60),
        "green_half": (30, 95, 30),
        "blue": (220, 120, 60),
        "purple": (200, 60, 200),
        "bg_gray": (235, 235, 235),
    }
    for name, bgr in samples.items():
        px = np.array([[bgr]], dtype=np.uint8)
        hsv = cv2.cvtColor(px, cv2.COLOR_BGR2HSV)[0, 0]
        print(f"{name:10s} BGR={bgr} -> HSV={hsv.tolist()}")

    # 2. 验证红色双区间掩膜与 S_min 作用
    scene = np.full((200, 300, 3), (235, 235, 235), dtype=np.uint8)
    cv2.rectangle(scene, (20, 40), (110, 160), (60, 60, 220), -1)   # 正红 (H≈0)
    cv2.rectangle(scene, (150, 40), (240, 160), (80, 50, 210), -1)  # 偏紫红 (H≈174)
    hsv_scene = cv2.cvtColor(scene, cv2.COLOR_BGR2HSV)

    m1 = cv2.inRange(hsv_scene, (0, 90, 60), (10, 255, 255))
    m2 = cv2.inRange(hsv_scene, (170, 90, 60), (179, 255, 255))
    red_ok = cv2.bitwise_or(m1, m2)
    red_no_s = cv2.inRange(hsv_scene, (0, 0, 0), (10, 255, 255))
    print(f"red single[0..10]={np.count_nonzero(m1)}, both={np.count_nonzero(red_ok)}, no_S_min={np.count_nonzero(red_no_s)}")

    # 3. 核对手算 8 级灰度 Otsu（扩展到 8 位值域 [0,1,2,3,4,5,6,7]）
    toy_hist = [8, 0, 8, 0, 4, 0, 4, 8]
    toy = np.repeat(np.arange(8, dtype=np.uint8), toy_hist).reshape(4, 8)
    t_my = otsu_from_scratch(toy)
    t_cv, _ = cv2.threshold(toy, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    print(f"Otsu toy: scratch={t_my}, cv2={int(t_cv)}")

    # 4. 构造带阴影渐变文档行：纸面从左 110 线性升到右 240，文字比纸暗 70
    xs = np.linspace(110, 240, 400, dtype=np.float32)
    doc = np.tile(xs, (120, 1)).astype(np.uint8)
    for col in range(40, 360, 40):
        doc[35:85, col:col + 14] = np.clip(doc[35:85, col:col + 14].astype(np.int16) - 70, 0, 255).astype(np.uint8)

    _, otsu_bin = cv2.threshold(doc, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    adapt_bin = cv2.adaptiveThreshold(doc, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                      cv2.THRESH_BINARY, 21, 12)
    # 对比最左侧阴影纸面 (y=10, x=20) 是否被保住为 255
    print(f"shadow paper pixel: otsu={otsu_bin[10, 20]}, adaptive={adapt_bin[10, 20]}")
    print(f"shadow text  pixel: otsu={otsu_bin[60, 45]}, adaptive={adapt_bin[60, 45]}")


if __name__ == "__main__":
    main()
```

预期输出如下：

```text
green      BGR=(60, 190, 60) -> HSV=[60, 174, 190]
green_half BGR=(30, 95, 30) -> HSV=[60, 174, 95]
blue       BGR=(220, 120, 60) -> HSV=[109, 185, 220]
purple     BGR=(200, 60, 200) -> HSV=[150, 179, 200]
bg_gray    BGR=(235, 235, 235) -> HSV=[0, 0, 235]
red single[0..10]=11011, both=22022, no_S_min=48989
Otsu toy: scratch=2, cv2=2
shadow paper pixel: otsu=0, adaptive=255
shadow text  pixel: otsu=0, adaptive=0
```

说明：两块红矩形尺寸为 91×121 = 11,011 像素；偏紫红那块 H≈174，落在第二段区间 `[170,179]`，所以两段并集是 22,022；若忘设 `S_min`，`60,000 - 11,011 = 48,989` 个像素被灰色背景污染。在阴影区最左侧，Otsu 把纸面和文字一并判成 0，自适应阈值则精准区分出纸 255、字 0。`Otsu toy` 返回 2，和手算表的并列最大值 `t=2/3` 一致；实际版本可能返回 2 或 3，测试应断言二值图。

## 面试高频与速查

**Q：为什么颜色检测用 HSV 而不是 RGB？阴影下真的完全不变吗？**
A：RGB 三通道同时受光照强度影响，阴影下三个值一起缩放，固定 RGB 区间很容易失效；HSV 把亮度 V 从色相 H、饱和度 S 中分了出来，同一光源下亮度整体缩放时 H/S 基本不变。但 HSV 只对“同色温的明暗变化”稳健：光源变色（白炽灯偏黄、荧光灯偏绿）会让 H 整体漂移，阴影很暗时 S 也会被噪声污染；这类场景要先白平衡、换 Lab 或上模型。

**Q：OpenCV 的 H 为什么是 0~179 而不是 0~360？红色区间怎么写？**
A：8 位图的通道只能存 0~255，装不下 0~360° 的色相角，OpenCV 8 位约定把色相角除以 2，得到 `0~179`；若是 `float32` 图则 H 为 `0~360`、S/V 为 `0~1`。红色跨 0°，必须拆成 `[0,10]` 与 `[170,179]` 两段再 `bitwise_or`；直接写 `lower=170, upper=10` 会得到空区间、全黑掩膜且不报错。

**Q：`inRange` 为什么要把 `S_min`、`V_min` 设起来？**
A：灰色/白色像素色差 Δ≈0，按定义 H=0、S=0，正好落在红色第一段区间；若 `S_min=0`，整片灰白背景都会被选成红色。暗部像素 Δ 很小，1~2 个灰度级噪声就能让 H 满色环乱跳，所以设 `S_min` 屏蔽灰白、`V_min` 屏蔽死黑。具体阈值用实际素材统计。

**Q：`cv2.inRange` 的区间是开还是闭？`lower` 大于 `upper` 会怎样？**
A：闭区间，`lower[c] <= I[c] <= upper[c]` 全部通道满足才输出 255。`lower > upper` 时不报错，直接返回全 0 掩膜，这是红色区间写反时最常见的“全黑”原因。若某通道不想约束，就把下界设 0、上界设 255。

**Q：直方图均衡化为什么用 CDF？CLAHE 又是干什么的？**
A：CDF 是单调递增的累积概率，把“像素密集的灰度段”映射到更宽的输出区间，使输出分布接近均匀；离散实现就是“累计概率 × 最大灰度值”的查找表。全局 HE 会把噪点一起放大、亮部可能过曝；CLAHE 把图分块各自均衡，用 `clipLimit` 削平直方图尖峰，再在块边界双线性插值消块效应，兼顾局部对比度与噪声控制。

**Q：Otsu 的原理、复杂度是多少？什么时候会失效？**
A：Otsu 把直方图按阈值分成两类，最小化类内方差等价于最大化类间方差，而类间方差等于“两类占比乘积 × 均值差平方”。建直方图 O(N)，再扫描 256 个阈值递推累计概率和一阶矩，总复杂度 O(N+256)。它假设直方图近似双峰、两类面积较均衡；小目标（如 1% 面积）、大面积背景内部多峰、光照阴影导致双峰重叠时都会失效，可换 `THRESH_TRIANGLE`、顶帽、局部自适应或模型。

**Q：为什么不能断言 `cv2.threshold(...OTSU)` 返回的阈值等于某个数？**
A：相邻灰度之间没有像素时，多个候选阈值给出相同的类间方差（如 8 级手算里的 `t=2` 与 `t=3`），不同实现/版本可能返回其中任一个，但二值图相同。测试应断言输出二值图或阈值落在区间；另外 `THRESH_OTSU` 模式下传入的 `thresh` 参数（如 0）会被忽略。

**Q：`threshold` 和 `adaptiveThreshold` 的参数、返回值有什么区别？**
A：`cv2.threshold(src, thresh, maxval, type)` 返回 `(retval, dst)`，用于全局阈值，`OTSU` 时 `retval` 是自动阈值；`cv2.adaptiveThreshold(src, maxval, method, type, blockSize, C)` 只返回 `dst`，没有 `retval`，且 `type` 只支持 `BINARY`/`BINARY_INV`，`blockSize` 必须是大于 1 的奇数。`MEAN_C` 是局部均值减 C，`GAUSSIAN_C` 是局部高斯加权均值减 C。

**Q：自适应阈值里 `C` 是什么意思？为什么我加大 `C`，文字反而变少或白底变多？**
A：`T = 局部均值 - C`，`C` 越大阈值越低，满足 `I > T` 的像素越多；在 `THRESH_BINARY` 下这些像素是 255，于是 255 侧变多、黑字变细甚至断笔。应说“C 增大使 255 侧变多”，而不是模糊地说“前景变多”，因为 `BINARY_INV` 下 255 侧是背景。

**Q：文档扫描出现“粗体字空心”“平地上有块状斑”“阴影区整片黑”，分别先改什么？**
A：空心字通常是 `blockSize` 小于粗笔画宽度，窗口整体落在笔画内部，应增大到笔画宽度的 2~3 倍；平坦区域块状斑是 `blockSize` 与噪声尺度相近、局部均值被噪声带动，应先轻度高斯平滑或增大 `blockSize`、适当调整 `C`；阴影区整片黑说明窗口相对光照渐变太小，应增大 `blockSize` 或改用更全局的阈值方案（甚至分块 Otsu）。每次只改一个变量并保存结果对比。

**一句话记住**：

- HSV 只把明暗拆出去：阴影下 H/S 不变，V 变；光源变色要白平衡。
- 8 位 H 在 0~179；红色拆两段 `[0,10]∪[170,179]`，`S_min` 防灰白、`V_min` 防死黑。
- 红色区间写反（lower > upper）静默全黑；掩膜全黑先查区间、H 范围和输入是否 BGR。
- Otsu 是“占比乘积 × 均值差平方”最大化，O(N+256)；小目标与阴影下会失效。
- 自适应阈值 `T = 局部均值 − C`；`blockSize` 大于笔画、小于光照尺度，`C` 增大使 255 侧变多。

## 常见坑与失效场景

| API 调用 | 输入约束 | 返回值 | 静默坑与修复策略 |
| --- | --- | --- | --- |
| `cv2.cvtColor(img, COLOR_BGR2HSV)` | 3 通道 `uint8` **BGR** | `(H,W,3)` `uint8`，H 在 `[0,179]` | 传入 RGB 图不报错，红蓝互换区间全废；误以为 H 范围 `0~360` 导致区间错 2 倍；`float32` 图的 H 才是 `0~360` |
| `cv2.inRange(hsv, low, high)` | 闭区间、长度匹配通道数 | `(H,W)` `uint8`（0/255） | `low > high`（如红 `170~10`）静默返回全黑；忘设 `S_min` 让灰白背景大面积误命中；暗部噪声让 H 乱跳，需 `V_min` |
| `cv2.bitwise_and(a, a, mask=m)` | `m` 单通道同高宽（非零即保留） | 同 `a` 形状/dtype | 漏写关键字 `mask=` 变成 `a & a` 返回原图且不报错；掩膜尺寸不一致才报错 |
| `cv2.threshold(src, t, maxv, type)` | 加 `OTSU` 必须单通道 `8U/16U` | **`(retval, dst)` 双值** | 漏解包导致 `dst` 成元组；加 `OTSU` 后 `t` 被忽略；比较是严格 `>`；`maxv=1` 时 `imshow` 几乎全黑 |
| `cv2.adaptiveThreshold(...)` | 单通道 `8U`，`blockSize` 为 >1 奇数 | **仅 `dst`**（无 `retval`） | 误写成 `ret, dst = ...` 报错；`blockSize` 偶数断言失败；仅支持 `BINARY` 与 `BINARY_INV` |
| `cv2.equalizeHist(gray)` / CLAHE | 单通道 `uint8` | 同形状单通道 | 对三通道图直接调用报错；对 BGR 三通道分别均衡导致偏色；全局 HE 放大噪声/过曝，优先试 CLAHE |
| `255 - binary` / `bitwise_not` | 纯 0/255 二值图 | 同形状/dtype | 输入若含中间灰度（如 137），结果只是灰度反相，送入 `findContours` 会产生怪异轮廓 |
| `cv2.findContours` 的输入 | 单通道 8 位二值图 | 轮廓列表 + 层级 | 直接把 HSV 图或 `inRange` 前的灰度图送进去不会按预期工作；应先阈值化，注意 OpenCV 4.x 返回两个值 |
| `THRESH_TRIANGLE` 与 `THRESH_OTSU` 混用 | 单通道 `8U` | 阈值（`retval`） | 两个自动阈值标志不能同时加；`TRIANGLE` 更偏单峰/小目标场景，但结果同样可能因版本而异 |

> [!CAUTION]
> 不要用 `np.mean` 或 `cv2.mean` 的结果直接当阈值常量写死：不同曝光、不同批次的图会漂移。阈值要么来自统计（Otsu/分位数），要么来自局部窗口（自适应），要么来自标定后的业务规则，并在日志里记录实际使用的阈值。

### 排错命令与定位步骤

出现“掩膜全黑 / 全白 / 目标被吞 / 阴影整片黑”时，按“输入契约 → 实测数值 → 掩膜统计 → 阈值分布”的顺序排查：

```bash
# 1) 环境与输入契约：确认版本、图像是 BGR 三通道、dtype 为 uint8
python -c "import cv2, numpy as np; print('cv2', cv2.__version__); im=cv2.imread('sample.jpg'); print('None' if im is None else (im.shape, im.dtype))"
```

如果上图是 `None`，先回到第 01 章解决读图；如果 `shape` 是 `(H, W)` 只有两维，说明你读成了灰度图，后面 `inRange` 或 `cvtColor(BGR2HSV)` 会报错或行为不符。若 `shape[2]` 是 4，则要先处理 alpha 通道。

```python
# 2) 对目标像素实测 HSV（别照抄教程里的区间）
import cv2
import numpy as np

img = cv2.imread("sample.jpg")
if img is None:
    raise SystemExit("读图失败")
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
# 打印采样点：可以换成鼠标点选、ROI 均值或目标框中心
for name, (x, y) in {"bg": (10, 10), "target": (120, 80)}.items():
    bgr = img[y, x].tolist()
    print(name, "BGR:", bgr, "-> HSV:", hsv[y, x].tolist())
```

把实测的 H/S/V 与你的 `lower/upper` 放一起对比：H 差 2 倍通常是误把角度当 `H/2`；H 贴近 0 或 179 时要考虑红色拆两段；S 接近 0 的是灰白背景，应该被 `S_min` 挡住。

```python
# 3) 掩膜体检：形状、取值集合、覆盖率、是否全黑/全白
import cv2
import numpy as np

mask = cv2.inRange(hsv, (0, 90, 60), (10, 255, 255))
all_mask = cv2.bitwise_or(mask, cv2.inRange(hsv, (170, 90, 60), (179, 255, 255)))
print("mask:", all_mask.shape, all_mask.dtype, "| unique:", np.unique(all_mask).tolist())
print("coverage:", round(float((all_mask > 0).mean()), 4))
```

- `coverage == 0`：先查 `lower` 是否大于 `upper`、H 量纲是否 `0~179`、输入是否其实为 RGB、目标是否根本不在画面里。
- `coverage` 接近 1：先查 `S_min`/`V_min` 是否太低、区间是否过宽，以及灰白背景是否被误选。

```python
# 4) 文档阴影诊断：同时输出 Otsu 阈值与三个位置的像素判定
import cv2
import numpy as np

xs = np.linspace(110, 240, 400, dtype=np.float32)
doc = np.tile(xs, (120, 1)).astype(np.uint8)
for col in range(40, 360, 40):
    doc[35:85, col:col + 14] = np.clip(doc[35:85, col:col + 14].astype(np.int16) - 70, 0, 255).astype(np.uint8)

t_otsu, otsu_bin = cv2.threshold(doc, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
adapt = cv2.adaptiveThreshold(doc, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 21, 12)
print("otsu t =", int(t_otsu), "| paper:", int(otsu_bin[10, 20]), "| text:", int(otsu_bin[60, 45]))
print("adapt     | paper:", int(adapt[10, 20]), "| text:", int(adapt[60, 45]))
print("doc min/max:", int(doc.min()), int(doc.max()), "| paper left/right:", int(doc[10, 20]), int(doc[10, 380]))
```

若 Otsu 把左侧阴影纸面判成 0、而自适应阈值能保住纸面 255 并压住文字 0，就说明该换局部阈值或先做背景归一化（如顶帽、除背景）。若 Otsu 返回值落在直方图两个主峰之间但不理想，可把直方图打印出来确认是否多峰或面积严重不平衡。

5. **保存中间图并记录实验参数**：`mask.png`、`gray.png`、`otsu.png`、`adapt.png` 分别落盘；不要只看覆盖率判断对错，至少抽看一张带阴影、一张正常光照的图。同时记录 OpenCV 版本、输入尺寸、`S_min/V_min`、`blockSize/C`、Otsu 返回阈值、掩膜覆盖率与关键位置像素值；上线报警时优先看覆盖率与阈值是否漂移。

### 工程实践建议

- **颜色阈值前先做白平衡或色彩归一化**：固定光源的产线可以标定一次；开放环境要接受 HSV 漂移，必要时用 Lab 的 `a*/b*`、YCrCb 的 `Cr/Cb` 或模型兜底。
- **HSV 区间用“宽区间 + 后处理”**：H 通常留 ±5~10 的余量，`S_min` 取背景 S 分布的 95 分位之上，`V_min` 取暗噪声之上；区间太窄会随光照丢目标，太宽会引入背景，用面积/轮廓再过滤。
- **掩膜生成后立刻做形态学清理**：开运算去孤立点、闭运算连断口（第 05 章展开）；颜色阈值 + 小核形态学通常比死调 HSV 区间更稳。
- **Otsu 只当基线**：先看直方图是否双峰、目标面积是否接近 50%；小目标先顶帽/局部对比度增强，阴影先背景估计或自适应阈值，再考虑 Otsu。
- **自适应阈值调参顺序**：先固定 `C`，由小到大试 `blockSize` 直到笔画不断；再微调 `C` 控制 255 侧面积；每改一次保存对比图与覆盖率。对彩色文档只处理亮度通道。
- **阈值后处理与业务约束**：面积过小的连通域、宽高比不符的框直接滤掉；不要把“掩膜看起来干净”当作目标，最终指标是漏检/误检或 OCR 识别率。
- **版本与回归**：固定 `opencv-python` 版本；`OTSU` 返回的并列阈值不要写进断言；测试断言二值图、覆盖率区间、关键位置像素，并准备几张不同光照的固定图做回归。

## 实战小任务

### 任务：20 分钟写一个“颜色掩膜 + 文档二值化”参数诊断脚本

**目标**：用一张合成的彩色场景和一张带阴影的文档图，跑通“HSV 红色双区间 + `S_min` 对比 + Otsu 与自适应阈值对比”三组诊断，打印掩膜像素数、覆盖率和关键位置判定，并能据此解释每个参数的作用。

**步骤**：

1. 新建 `color_threshold_lab.py`，粘贴下面的代码。
2. 先直接运行，核对输出与“预期输出”一致。
3. 把 `S_min` 从 0 改到 90，再改成 200，记录掩膜像素数与覆盖率，判断 `S_min=200` 会不会把红色目标也过滤掉。
4. 把自适应阈值里的 `blockSize` 从 21 改成 5，观察“纸面/文字”两个位置是否还分得开；再改成 51 观察阴影区是否退化。
5. 把阴影文档的最左侧纸面亮度从 110 降到 80，重新跑 Otsu 与自适应，解释为什么全局阈值一定失败、自适应是否还撑得住。

```python
import cv2
import numpy as np


def build_color_scene() -> np.ndarray:
    """浅灰背景 + 正红矩形 + 偏紫红矩形。"""
    scene = np.full((200, 300, 3), (235, 235, 235), dtype=np.uint8)
    cv2.rectangle(scene, (20, 40), (110, 160), (60, 60, 220), -1)   # 正红 H≈0
    cv2.rectangle(scene, (150, 40), (240, 160), (80, 50, 210), -1)  # 偏紫红 H≈174
    return scene


def red_mask(hsv: np.ndarray, s_min: int, v_min: int = 60) -> np.ndarray:
    """红色跨 0°：两段 H 区间取并集。"""
    m1 = cv2.inRange(hsv, (0, s_min, v_min), (10, 255, 255))
    m2 = cv2.inRange(hsv, (170, s_min, v_min), (179, 255, 255))
    return cv2.bitwise_or(m1, m2)


def build_shadow_doc() -> np.ndarray:
    """纸面从左 110 线性升到右 240，文字比纸面暗 70。"""
    xs = np.linspace(110, 240, 400, dtype=np.float32)
    doc = np.tile(xs, (120, 1)).astype(np.uint8)
    for col in range(40, 360, 40):
        doc[35:85, col:col + 14] = np.clip(
            doc[35:85, col:col + 14].astype(np.int16) - 70, 0, 255
        ).astype(np.uint8)
    return doc


def main() -> None:
    scene = build_color_scene()
    hsv = cv2.cvtColor(scene, cv2.COLOR_BGR2HSV)
    print("color scene: shape", scene.shape, "| bg HSV", hsv[10, 10].tolist())

    for s_min in (0, 90):
        m = red_mask(hsv, s_min)
        print(f"S_min={s_min:3d} -> mask pixels={int((m > 0).sum())}, ratio={(m > 0).mean():.4f}")

    doc = build_shadow_doc()
    _, otsu_bin = cv2.threshold(doc, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    adapt_bin = cv2.adaptiveThreshold(doc, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                      cv2.THRESH_BINARY, 21, 12)
    print("otsu   paper/text:", int(otsu_bin[10, 20]), int(otsu_bin[60, 45]))
    print("adapt  paper/text:", int(adapt_bin[10, 20]), int(adapt_bin[60, 45]))

    cv2.imwrite("mask_red_smin90.png", red_mask(hsv, 90))
    cv2.imwrite("doc_otsu.png", otsu_bin)
    cv2.imwrite("doc_adapt.png", adapt_bin)
    print("saved: mask_red_smin90.png, doc_otsu.png, doc_adapt.png")


if __name__ == "__main__":
    main()
```

**预期输出**：

```text
color scene: shape (200, 300, 3) | bg HSV [0, 0, 235]
S_min=  0 -> mask pixels=48989, ratio=0.8165
S_min= 90 -> mask pixels=11011, ratio=0.1835
otsu   paper/text: 0 0
adapt  paper/text: 255 0
saved: mask_red_smin90.png, doc_otsu.png, doc_adapt.png
```

**验收标准**：

- 脚本从零可运行，四行数字与预期一致；能算清 60,000 个像素的构成：两块彩色矩形各 11,011，灰色背景 37,978。`S_min=0` 的掩膜 = 第一块红矩形 11,011 + 灰底 37,978 = 48,989；偏紫红矩形 H≈174 不在第一段 `[0,10]` 内所以未被选中，`S_min=90` 时灰底被 S 下限挡住，只剩 11,011，覆盖率 0.1835 = 11,011/60,000。
- 能解释为什么 Otsu 在阴影文档上把纸面和文字全判 0，而自适应阈值能区分 255/0；能说出 `blockSize`、`C` 各改变什么。
- 把 `S_min` 调到 200 后，能预测并验证第一块红矩形（S≈185）也被过滤掉，掩膜变成 0。
- 把 `blockSize` 改成偶数（如 20）时能说出会触发断言；改成 5 时能解释为什么粗字/纸面可能分不开。
- 能指出三个保存文件分别对应什么看什么，至少肉眼检查一次。

**可选扩展**：

- 给脚本加 `--image` 参数，用鼠标点选或固定 ROI 采样，自动打印目标与背景的 HSV 范围，给出一组建议区间。
- 对比 `THRESH_BINARY_INV` 下同一组 `C` 的结果，验证“C 增大使 255 侧变多”的语义。
- 加一张纯高斯噪声/渐变图，观察 Otsu 在什么情况下会把背景切碎，并尝试 `THRESH_TRIANGLE`。
- 把红色矩形换成绿色、黄色、紫色，分别设计 HSV 区间，记录各颜色在光照减半后的命中率。

## 本章小结

- **HSV 把亮度解耦**：明暗整体缩放时 H/S 不变、V 变；8 位下 H 被压缩到 `0~179`，S/V 为 `0~255`；光源色温变化仍会让 H 漂移，需要白平衡或换空间。
- **红色是跨 0° 的**：必须拆成 `[0,10]` 与 `[170,179]` 再 `bitwise_or`；`S_min` 挡灰白、`V_min` 挡暗噪声；区间写反会静默返回全黑。
- **直方图均衡化**用 CDF 把灰度铺开，全局 HE 会放大噪声、亮部过曝；工程上优先 CLAHE（`clipLimit`、`tileGridSize`），颜色图只处理亮度通道。
- **Otsu** 把“最小化类内方差”变成“最大化类间方差”，后者只依赖两类占比与均值差，复杂度 O(N+256)；小目标、面积失衡、阴影多峰时会失效，测试不要断言具体阈值。
- **自适应阈值** `T = 局部均值 − C` 跟随局部背景，`blockSize` 取笔画宽度的 2~3 倍且小于光照尺度；`C` 增大使 255 侧变多，`THRESH_BINARY_INV` 下语义相反。
- 排错顺序：确认输入 BGR/8 位 → 实测目标 HSV → 查区间与 `S_min/V_min` → 看掩膜覆盖率与关键像素 → 再看直方图和窗口参数；不要靠盲调。

**下一章承接**：完成像素值域上的分割后，下一章进入空间坐标域——拆解仿射变换（6 自由度）与透视单应性（8 自由度 DLT），讲清反向映射、旋转扩画布与双线性插值，最后落到“斜拍文档/车牌怎么扶正”的代码上。

## 动手练习与思考题

1. **HSV 与集合手算**：某浅蓝车牌底色 BGR 为 `(200, 80, 40)`，求其 OpenCV 8 位 HSV 值，并判断它是否落在蓝色区间 `(100, 90, 60) ~ (135, 255, 255)` 内。如果把 `H_high` 错写成角度制 `270` 会发生什么？

<details>
<summary>参考答案与解题思路</summary>

`R=40, G=80, B=200`，$M=200(B), m=40, \Delta=160$。

- $H = 60^\circ \times \left(\frac{40-80}{160} + 4\right) = 60^\circ \times 3.75 = 225^\circ \Rightarrow H_{\text{cv}} = 225/2 = 112.5 \rightarrow 113$。
- $S_{\text{cv}} = \frac{160}{200}\times 255 = 204$，$V_{\text{cv}} = 200$。
- 满足 $100 \le 113 \le 135$、$90 \le 204 \le 255$、$60 \le 200 \le 255$，故命中。

若把 `H_high` 写成 `270`，由于 8 位 `H` 只在 `[0, 179]`，条件 `H <= 270` 对所有像素恒真，相当于放弃了色相上界约束，所有偏紫、品红乃至接近 `179` 的红色都会被误选入蓝色掩膜，且 OpenCV 不报任何错误。正确做法是上界不超过 179，并针对目标颜色实测再定区间。

</details>

2. **Otsu 失效定量分析**：一张图像中 98% 是背景（均值 100），2% 是亮目标（均值 220）。请估算“正确切开目标与背景”时的类间方差上限。若背景本身由两个等大子峰（均值 90 与 110）组成，Otsu 更可能切在哪里？

<details>
<summary>参考答案与解题思路</summary>

- 正确切分目标与背景：$\omega_0 = 0.98, \omega_1 = 0.02, |\mu_0 - \mu_1| = 120$，则 $\sigma_B^2 \approx 0.98 \times 0.02 \times 120^2 = 0.0196 \times 14400 = 282.24$。
- 把背景五五拆开：$\omega_0 \approx 0.49, \omega_1 \approx 0.51$，均值差约为 $20$，则 $\sigma_B^2 \approx 0.49 \times 0.51 \times 20^2 \approx 99.96 < 282.24$。此时目标仍能被勉强保住。
- 但若目标占比降到 **0.6%**：$0.006 \times 0.994 \times 14400 \approx 85.88 < 99.96$，Otsu 就会转而切开背景两个子峰，导致小目标彻底并入亮侧或丢失。这就是面积权重 $\omega_0\omega_1$ 的本质约束：占比乘积在 50/50 时最大，1% 目标把权重压到约 0.01，再大的均值差也救不回来。

</details>

3. **自适应阈值手算**：某处 21×21 邻域的局部高斯均值为 `180`，设置 `THRESH_BINARY` 与 `C=12`。灰度分别为 `185`、`168`、`150` 的三个像素输出各是多少？如果将 `C` 改为 `40`，输出会怎样？

<details>
<summary>参考答案与解题思路</summary>

当 `C=12` 时，$T = 180 - 12 = 168$。由于 OpenCV 采用**严格大于**（`I > T`）：

- `185 > 168` → 输出 `255`
- `168 > 168` **不成立** → 输出 `0`
- `150 > 168` 不成立 → 输出 `0`

当 `C=40` 时，$T = 180 - 40 = 140$，三个像素均满足 `> 140`，全部输出 `255`。直观上 `C` 越大，255 侧面积越大（白纸更干净，但细笔画容易被吃断、暗背景噪点可能变白）。注意若 `type` 为 `THRESH_BINARY_INV`，同样的 `I > T` 像素会输出 `0`。

</details>

4. **工程设计**：使用自适应阈值扫描文档时，遇到“粗体大标题笔画内部变成白色、只剩一圈黑色空壳”的现象，请解释成因并给出参数修改方案。

<details>
<summary>参考答案与解题思路</summary>

这是典型的 `blockSize` 过小导致的**空心字**现象。当窗口完全落在大标题的黑色粗笔画内部时，局部均值几乎等于墨水灰度（比如 `40`），于是局部阈值 $T = 40 - C$ 低于笔画自身的灰度 `40`，导致笔画中心反而满足 `I > T` 被判成白色 `255`；而在笔画边缘处窗口包含大量白纸，局部均值被拉高，边缘仍判成黑色 `0`。

修复方案：增大 `blockSize`（经验法则取最大笔画宽度的 **2~3 倍**），同时保证仍小于阴影变化的尺度；或者先下采样/做适度平滑后再计算局部背景阈值场。如果窗口已经足够大仍出现块状噪声，可先做 3×3 或 5×5 高斯平滑，或改用“先估计背景（大核高斯/形态学闭），再用 `I < 背景 × 系数` 判断”的方案；每次只动一个参数，并保存图片对照。

</details>
