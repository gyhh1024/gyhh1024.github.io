---
category: 图形视觉与音视频
date: 2026-12-23
draft: false
series: computer-graphics
series_order: 4
series_title: 计算机图形学
tags: [Z-Buffer, Mipmap, 纹理过滤]
title: 计算机图形学 04 · 深度缓冲、纹理映射与过滤
summary: 对比画家算法与 Z-Buffer 并解析 Early-Z/Hi-Z，深入推演双线性插值、Mipmap 三线性插值、dFdx/dFdy 足迹计算、各向异性过滤与 Cubemap 环境贴图。
---

## 本章目标与前置知识

上一章的光栅化器已经能把单个三角形无畸变地铺到屏幕网格上。但在真实三维世界里，我们面临两个紧迫问题：**其一，成千上万个三角形重叠在一起，该如何高速且正确地决定每个像素最终显示谁（可见性消除）？其二，如何将二维纹理图片平滑地包裹在几何表面上，做到近看清晰不马赛克、远看柔顺不闪烁、斜看锐利不发糊？**

学完本章后，你应当能够：

1. 用**循环遮挡反例**说明画家算法的本质缺陷，掌握 **Z-Buffer** 核心流程及其与半透明物体混合的顺序冲突。
2. 解释现代 GPU 的 **Early-Z** 与 **Hierarchical-Z（Hi-Z）** 优化原理，以及哪些着色器操作会强制废除 Early-Z。
3. 掌握 UV 坐标与常见环绕模式，能够手算**双线性插值（Bilinear）**结果。
4. 证明 **Mipmap 金字塔**仅额外占用 **$\frac{1}{3}$** 显存，推导屏幕空间偏导数 `dFdx/dFdy` 确定 Mip 层级 $L$ 的公式并手算**三线性插值（Trilinear）**。
5. 理解掠射角下 Mipmap 过糊的物理成因与**各向异性过滤（Anisotropic Filtering）**原理，掌握 **Cubemap** 六面主轴映射公式。

前置知识：第 2 章的透视非线性深度 $d_s$、第 3 章的光栅化与 $\frac{1}{z}$ 透视矫正插值。

---

## 可见性消除：画家算法、Z-Buffer 与 Early-Z / Hi-Z

### 画家算法的崩溃与 Z-Buffer 的胜利

早期图形学模仿油画家的做法：把所有三角形按深度从远到近排序，先画远山，再画近树，用后画的覆盖先画的——这就是**画家算法（Painter's Algorithm）**。它除了 $O(N\log N)$ 排序开销外，还有一个无法根治的死穴：**三维空间中三角形可以发生循环重叠（Cyclic Overlap）或相互穿插！** 例如三个长条形三角形两两首尾互压（$A$ 压 $B$，$B$ 压 $C$，$C$ 又压 $A$），在全局上**根本不存在合法的“从远到近”排序**！

1974 年 Catmull 提出的 **Z-Buffer（深度缓冲）**把排序从“物体级别”彻底下沉到“像素级别”：在显存里多开辟一张与屏幕等大（$W\times H$）的深度缓冲区 `depth_buffer`，初始化为最远深度值（常规 Z 初始化 `1.0`；Reversed-Z 初始化 `0.0`）。每当一个片元 $(x, y)$ 被光栅化出来且透视矫正插值出深度 $z$：

```text
if (z < depth_buffer[x, y]) {        // 常规 Z 使用 LESS，Reversed-Z 使用 GREATER
    depth_buffer[x, y] = z;          // 更新最近深度
    color_buffer[x, y] = shade();    // 写入片元着色颜色
}
```

Z-Buffer 复杂度为线性 $O(N)$，天然免疫任意循环遮挡与网格穿插，且不透明物体可以以**任意顺序**提交绘制！

> [!WARNING]
> **Z-Buffer 的天敌——半透明混合（Alpha Blending）**：半透明玻璃不完全遮挡后方物体，它需要把自身颜色与背景色按 `alpha` 混合。如果先画了近处红玻璃（并写入深度），再画远处蓝墙，蓝墙会因深度测试失败被直接丢弃，结果彻底看不见墙！因此标准做法永远是：**① 关闭混合、开启深度写入，先绘制所有不透明物体；② 保持深度测试开启但关闭深度写入（`DepthMask(false)`），再把所有半透明物体按相机距离从远到近排序后逐个混合绘制。**（更复杂的交错透明需借助 Order-Independent Transparency / Depth Peeling 等技术。）

### 现代 GPU 深度加速：Early-Z 与 Hi-Z

仔细看上面伪代码：如果先运行极其昂贵的 PBR 片元着色器，算出颜色后再发现这个像素被前面的墙挡住了，算力岂不是全白费（产生严重的 **Overdraw 过度绘制**）？现代 GPU 因此演化出了两层硬件剔除护盾：

1. **Early-Z（早期深度测试）**：硬件把深度测试**提前到片元着色器执行之前**！被挡住的片元连 Shader 的门都不用进就被直接枪毙。因此大型引擎常采用 **Z-Prepass（Depth Prepass）** 或**从前到后（Front-to-Back）粗排序**来最大化 Early-Z 剔除率。但必须记住：**一旦片元着色器内部调用了 `discard`/`clip`（Alpha Test 镂空），或者手动改写了 `gl_FragDepth`，硬件无法预先知道该片元的真实存活状态和深度，Early-Z 就会被强行禁用！**（GLSL 4.2 可用 `layout(early_fragment_tests) in;` 强制开启。）
2. **Hi-Z（Hierarchical-Z 深度金字塔）**：硬件（或 Compute Shader 遮挡剔除）还会把深度缓冲按 2×2 块降采样成多级金字塔，每一层只存储该瓦片内所有像素的**最远深度（Max-Z，Reversed-Z 下为 Min-Z）**。当一个物体或一整块瓦片（Tile）送来时，只要它的最近深度比瓦片 Max-Z 还远，说明整块区域百分之百被遮挡，直接整块秒杀！

```svg
<!-- caption: 图 4-1：画家算法的循环遮挡死结（A>B>C>A 无合法排序）与 Z-Buffer 逐像素深度竞胜更新机制 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：循环遮挡三三角形 -->
  <rect x="20" y="20" width="335" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="187" y="46" font-size="14" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">画家算法反例：循环遮挡</text>

  <!-- 三根相互首尾交错的条状三角形 -->
  <rect x="85" y="130" width="165" height="26" rx="3" transform="rotate(-12 167 143)" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <rect x="135" y="95" width="150" height="26" rx="3" transform="rotate(52 200 120)" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <rect x="115" y="88" width="150" height="26" rx="3" transform="rotate(115 160 125)" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <!-- 补画覆盖角以表现 A 压 B, B 压 C, C 压 A -->
  <rect x="88" y="136" width="76" height="24" rx="2" transform="rotate(-12 167 143)" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>

  <text x="108" y="182" font-size="12" font-weight="600" fill="var(--svg-accent)" text-anchor="middle">A</text>
  <text x="242" y="182" font-size="12" font-weight="600" fill="var(--svg-green)" text-anchor="middle">B</text>
  <text x="172" y="75" font-size="12" font-weight="600" fill="var(--svg-amber)" text-anchor="middle">C</text>
  <text x="187" y="213" font-size="11" fill="var(--svg-muted)" text-anchor="middle">A 压 C · C 压 B · B 压 A &#x2192; 不存在全局前后顺序</text>

  <!-- 右侧：Z-Buffer 逐像素深度表 -->
  <rect x="375" y="20" width="365" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="557" y="46" font-size="14" font-weight="600" fill="var(--svg-green)" text-anchor="middle">Z-Buffer 逐像素深度竞胜 (z &lt; buf)</text>

  <!-- 1. 初始缓冲 -->
  <text x="438" y="72" font-size="11" fill="var(--svg-muted)" text-anchor="middle">初始</text>
  <g font-size="11" text-anchor="middle">
    <rect x="398" y="80" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="438" y="80" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="398" y="116" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <rect x="438" y="116" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="418" y="102" fill="var(--svg-muted)">1.0</text><text x="458" y="102" fill="var(--svg-muted)">1.0</text>
    <text x="418" y="138" fill="var(--svg-muted)">1.0</text><text x="458" y="138" fill="var(--svg-muted)">1.0</text>
  </g>

  <text x="492" y="120" font-size="14" fill="var(--svg-muted)" text-anchor="middle">&#x2192;</text>

  <!-- 2. 画远三角形 (z=0.7) -->
  <text x="546" y="72" font-size="11" fill="var(--svg-accent)" text-anchor="middle">蓝面 z=0.7</text>
  <g font-size="11" text-anchor="middle">
    <rect x="506" y="80" width="40" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="546" y="80" width="40" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="506" y="116" width="40" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
    <rect x="546" y="116" width="40" height="36" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
    <text x="526" y="102" fill="var(--svg-accent)">0.7</text><text x="566" y="102" fill="var(--svg-accent)">0.7</text>
    <text x="526" y="138" fill="var(--svg-accent)">0.7</text><text x="566" y="138" fill="var(--svg-muted)">1.0</text>
  </g>

  <text x="600" y="120" font-size="14" fill="var(--svg-muted)" text-anchor="middle">&#x2192;</text>

  <!-- 3. 画近三角形 (z=0.3 左下 & 0.8 右上失败) -->
  <text x="668" y="72" font-size="11" fill="var(--svg-green)" text-anchor="middle">绿面 z=0.3 / 0.8</text>
  <g font-size="11" text-anchor="middle">
    <rect x="614" y="80" width="40" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <rect x="654" y="80" width="40" height="36" fill="var(--svg-accent-soft)" stroke="var(--svg-rose)"/>
    <rect x="614" y="116" width="40" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <rect x="654" y="116" width="40" height="36" fill="var(--svg-green-soft)" stroke="var(--svg-green)"/>
    <text x="634" y="102" fill="var(--svg-green)">0.3</text><text x="674" y="102" fill="var(--svg-rose)">0.7&#x2715;</text>
    <text x="634" y="138" fill="var(--svg-green)">0.3</text><text x="674" y="138" fill="var(--svg-green)">0.3</text>
  </g>

  <text x="557" y="182" font-size="11" fill="var(--svg-muted)" text-anchor="middle">右上格 0.8 &gt; 0.7 深度测试失败，保留蓝面</text>
  <text x="557" y="206" font-size="11" fill="var(--svg-ink)" text-anchor="middle">支持任意提交顺序 · 配合 Early-Z 与 Hi-Z 跳过被遮挡着色</text>
</svg>
```

---

## UV 映射、环绕模式与双线性插值

### UV 坐标与环绕模式

每个顶点除了三维坐标外，还绑定一对二维纹理坐标 $(u, v) \in [0, 1]^2$。光栅化器用第 3 章的 $\frac{1}{z}$ 透视矫正插值出每个像素的 $(u, v)$ 后，乘上纹理宽高 $(W_t, H_t)$ 找到对应的**纹素（Texel）**。当 UV 超出 $[0, 1]$ 时，由**环绕模式（Wrapping Mode）**决定行为：

- **Repeat（重复）**：取小数部分 `u - floor(u)`，适合砖墙、草地无缝平铺。
- **MirroredRepeat（镜像重复）**：每隔一个整数区间翻转一次，减轻平铺接缝感。
- **ClampToEdge（钳位边缘）**：将坐标钳制在 `[0.5/W, 1 - 0.5/W]`（严格说 OpenGL 会钳到 `[0, 1]` 再按边界纹素夹紧），防止天空盒或 UI 图标边缘渗出对侧颜色。
- **ClampToBorder（边界纯色）**：越界直接返回指定颜色（如阴影贴图超出范围返回 `1.0` 表示无阴影）。

### 纹理放大：最近邻 vs 双线性插值（Bilinear）

当相机凑得极近，一个纹素覆盖了屏幕上十几个像素（**Magnification 放大**）。若使用**最近邻采样（Nearest Neighbor）**，直接取最近的单个纹素，画面会充满生硬的方块马赛克。

**双线性插值（Bilinear Filtering）**通过混合周围最近的 $2\times 2$ 四个纹素实现丝滑过渡。注意**半纹素中心对齐**铁律：编号为 $i$ 的纹素其中心位于连续纹素坐标 $i + 0.5$，所以连续采样点 $(x, y) = (u W_t - 0.5,\; v H_t - 0.5)$：

$$
x_0 = \lfloor x \rfloor,\quad y_0 = \lfloor y \rfloor,\quad s = x - x_0 \in [0,1),\quad t = y - y_0 \in [0,1)
$$

设四个邻域纹素为 $C_{00} = T[y_0, x_0],\; C_{10} = T[y_0, x_0+1],\; C_{01} = T[y_0+1, x_0],\; C_{11} = T[y_0+1, x_0+1]$。先沿 $x$ 方向做两次线性插值，再沿 $y$ 方向做一次线性插值：

$$
C_{\text{top}} = (1 - s)C_{00} + s C_{10}, \qquad
C_{\text{bot}} = (1 - s)C_{01} + s C_{11}
$$

$$
C_{\text{bilinear}} = (1 - t)C_{\text{top}} + t C_{\text{bot}}
$$

**手算算例**：设 $4\times 4$ 纹理左上角 $2\times 2$ 纹素值为 $C_{00}=10,\; C_{10}=20,\; C_{01}=30,\; C_{11}=50$。采样 $uv = (0.3125, 0.25)$：

1. 乘宽高并减半纹素：$x = 0.3125\times 4 - 0.5 = 0.75$，$y = 0.25\times 4 - 0.5 = 0.50$。
2. 得左下/左上索引 $(x_0, y_0) = (0, 0)$，插值权重 $s = 0.75,\; t = 0.50$。
3. 水平插值：$C_{\text{top}} = 0.25(10) + 0.75(20) = 17.5$；$C_{\text{bot}} = 0.25(30) + 0.75(50) = 45.0$。
4. 垂直插值：$C_{\text{bilinear}} = 0.50(17.5) + 0.50(45.0) = \mathbf{31.25}$。

---

## Mipmap 金字塔、偏导数 `dFdx/dFdy` 与三线性插值

### 为什么放大用双线性，缩小反而会爆炸出摩尔纹？

当物体跑到远处，一个屏幕像素可能盖住了纹理里的 $16\times 16 = 256$ 个纹素（**Minification 缩小**）！此时如果只用双线性采样 4 个纹素，等于扔掉了另外 252 个纹素的信息——这正是严重的**欠采样走样**，画面上会剧烈闪烁出扭曲的**摩尔纹（Moiré Pattern）**。

**Mipmap（多级渐远纹理）**的思路是**提前把“区域均值”算好**：将原图（Level 0，$N\times N$）逐级用 $2\times 2$ 盒式滤波（Box Filter）缩小一半，形成 Level 1（$\frac{N}{2}\times \frac{N}{2}$）、Level 2（$\frac{N}{4}\times \frac{N}{4}$），直到 Level $\log_2 N$（$1\times 1$）。

**额外显存开销只有区区 $\frac{1}{3}$！** 用等比级数求和一行即可证毕：

$$
\sum_{k=1}^{\infty} \left(\frac{1}{4}\right)^k = \frac{1/4}{1 - 1/4} = \frac{1}{3} \approx 33.3\%
$$

### 硬件如何知道当前像素该选哪一层 Mipmap？

答案是屏幕空间偏导数（`dFdx` / `dFdy`）！现代 GPU 从不孤立地执行单个像素的片元着色器，它总是以 **$2\times 2$ 像素块（Quad）** 为最小调度单元并排执行四个片元——哪怕三角形边缘只覆盖了其中 1 个像素，另外 3 个也要作为 **Helper Lanes（辅助像素）** 偷偷跑完，**正是为了用相邻像素 UV 之差做有限差分求出偏导数**：

$$
\frac{\partial u}{\partial x} \approx u(x+1, y) - u(x, y), \qquad
\frac{\partial v}{\partial x} \approx v(x+1, y) - v(x, y)
$$

（以上坐标均已乘以原图宽高 $W_t, H_t$ 转换为纹素单位。）由此算出屏幕沿 X 和 Y 方向各跨过多少个纹素，取较大者作为正方形足迹边长 $\rho$，再取以 $2$ 为底的对数即得**连续 Mip 层级 $L$**：

$$
\rho = \max\!\left(\sqrt{\left(\frac{\partial u}{\partial x}\right)^2 + \left(\frac{\partial v}{\partial x}\right)^2},\;\; \sqrt{\left(\frac{\partial u}{\partial y}\right)^2 + \left(\frac{\partial v}{\partial y}\right)^2}\right), \qquad L = \log_2 \rho
$$

（验证直觉：若屏幕上走 1 个像素正好跨过纹理里 4 个纹素，$\rho = 4 \implies L = \log_2 4 = 2$，刚好选长宽缩小 $2^2=4$ 倍的 Level 2，令纹理采样与屏幕采样达到 1:1 匹配！若 $\rho < 1$ 则说明正在**放大**，clamp 到 Level 0。）

### 三线性插值（Trilinear Filtering）

如果直接对 $L$ 四舍五入取整选某一张 Mipmap 层，地面从近到远就会出现肉眼可见的一道道清晰与模糊突变“接缝线”。**三线性插值**取 $L_0 = \lfloor L \rfloor$ 与 $L_1 = L_0 + 1$ 两层各做一次双线性插值（共 8 个纹素采样），再用小数部分 $f = L - L_0$ 做层间线性混合：

$$
C_{\text{trilinear}} = (1 - f)\, C_{\text{bilinear}}(L_0) + f\, C_{\text{bilinear}}(L_1)
$$

**延续手算算例**：假设 $4\times 4$ 纹理第 0 层 `[[10,20,40,80],[30,50,60,100],[20,40,80,90],[0,20,60,40]]` 降采样后得到第 1 层 `[[27.5, 70.0], [20.0, 67.5]]`。在 $uv = (0.3125, 0.25)$ 处：

- Level 0 双线性结果刚才算出 $C_0 = 31.25$。
- Level 1 上：$x = 0.3125\times 2 - 0.5 = 0.125,\; y = 0.25\times 2 - 0.5 = 0$，因此 $C_1 = 0.875(27.5) + 0.125(70.0) = 32.8125$。
- 若像素 Quad 测得纹素偏导 $(\frac{\partial u}{\partial x}, \frac{\partial v}{\partial x}) = (1.2, 0.9)$ 与 $(\frac{\partial u}{\partial y}, \frac{\partial v}{\partial y}) = (0.2, 0.6)$，则 $\rho = \max(\sqrt{1.2^2+0.9^2}, \sqrt{0.2^2+0.6^2}) = \max(1.5, 0.6325) = 1.5$。
- 连续层级 $L = \log_2 1.5 \approx 0.5850 \implies L_0=0,\; L_1=1,\; f = 0.5850$。
- 最终三线性值：$C_{\text{trilinear}} = (1 - 0.5850)\times 31.25 + 0.5850\times 32.8125 \approx \mathbf{32.1640}$。

```svg
<!-- caption: 图 4-2：双线性插值的 4 邻域权重分配与 Mipmap 金字塔（额外仅占 1/3 显存）的三线性层间插值 -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：双线性插值 -->
  <rect x="20" y="20" width="335" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="187" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">双线性插值 (Bilinear, 4 Texels)</text>

  <!-- 2x2 纹素中心网格 (115,82) to (255,182) -->
  <rect x="115" y="82" width="140" height="100" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1.4"/>
  <!-- 十字交叉线在 P (s=0.75 -> x=220, t=0.50 -> y=132) -->
  <line x1="220" y1="82" x2="220" y2="182" stroke="var(--svg-accent)" stroke-width="1.5" stroke-dasharray="4 3"/>
  <line x1="115" y1="132" x2="255" y2="132" stroke="var(--svg-teal)" stroke-width="1.5" stroke-dasharray="4 3"/>

  <!-- 中间插值点 top/bot -->
  <circle cx="220" cy="82" r="4" fill="var(--svg-accent)"/>
  <text x="220" y="72" font-size="10" fill="var(--svg-accent)" text-anchor="middle">C_top=17.5</text>
  <circle cx="220" cy="182" r="4" fill="var(--svg-accent)"/>
  <text x="220" y="198" font-size="10" fill="var(--svg-accent)" text-anchor="middle">C_bot=45.0</text>

  <!-- 四个角点 -->
  <circle cx="115" cy="82" r="5" fill="var(--svg-ink)"/>
  <text x="103" y="86" font-size="11" fill="var(--svg-ink)" text-anchor="end">C&#x2080;&#x2080;=10</text>
  <circle cx="255" cy="82" r="5" fill="var(--svg-ink)"/>
  <text x="267" y="86" font-size="11" fill="var(--svg-ink)" text-anchor="start">C&#x2081;&#x2080;=20</text>
  <circle cx="115" cy="182" r="5" fill="var(--svg-ink)"/>
  <text x="103" y="186" font-size="11" fill="var(--svg-ink)" text-anchor="end">C&#x2080;&#x2081;=30</text>
  <circle cx="255" cy="182" r="5" fill="var(--svg-ink)"/>
  <text x="267" y="186" font-size="11" fill="var(--svg-ink)" text-anchor="start">C&#x2081;&#x2081;=50</text>

  <!-- 采样点 P -->
  <circle cx="220" cy="132" r="5.5" fill="var(--svg-rose)"/>
  <text x="230" y="127" font-size="11" font-weight="600" fill="var(--svg-rose)" text-anchor="start">P=31.25</text>
  <text x="167" y="124" font-size="10" fill="var(--svg-muted)" text-anchor="middle">s=0.75</text>
  <text x="187" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">t=0.50 · 权重面积与对角成反比</text>

  <!-- 右侧：Mipmap + 三线性 -->
  <rect x="375" y="20" width="365" height="210" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="557" y="46" font-size="14" font-weight="600" fill="var(--svg-ink)" text-anchor="middle">Mipmap 金字塔与三线性层间插值</text>

  <!-- Level 0 (112x112) -->
  <rect x="408" y="72" width="112" height="112" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="464" y="200" font-size="11" fill="var(--svg-accent)" text-anchor="middle">Level 0 (N&#x00D7;N)</text>
  <!-- Level 1 (56x56) -->
  <rect x="552" y="100" width="56" height="56" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.8"/>
  <text x="580" y="176" font-size="11" fill="var(--svg-teal)" text-anchor="middle">Level 1</text>
  <text x="580" y="191" font-size="10" fill="var(--svg-muted)" text-anchor="middle">(N/2)&#x00B2;</text>
  <!-- Level 2 (28x28) & Level 3 (14x14) -->
  <rect x="640" y="114" width="28" height="28" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="654" y="160" font-size="10" fill="var(--svg-green)" text-anchor="middle">L2</text>
  <rect x="688" y="121" width="14" height="14" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="695" y="152" font-size="10" fill="var(--svg-amber)" text-anchor="middle">L3</text>

  <!-- 虚线连接插值点 L=0.585 -->
  <circle cx="445" cy="112" r="4" fill="var(--svg-rose)"/>
  <circle cx="570" cy="120" r="4" fill="var(--svg-rose)"/>
  <line x1="449" y1="112" x2="566" y2="120" stroke="var(--svg-rose)" stroke-width="1.6" stroke-dasharray="4 3"/>
  <circle cx="516" cy="117" r="5" fill="var(--svg-rose)"/>
  <text x="516" y="88" font-size="11" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">L=0.585</text>
  <text x="557" y="218" font-size="11" fill="var(--svg-muted)" text-anchor="middle">总显存 = 1 + 1/4 + 1/16 + &#x22EF; = 4/3 (仅多 33.3%)</text>
</svg>
```

---

## 各向异性过滤（Anisotropic Filtering）与 Cubemap

### 为什么道路往远方延伸时，开了三线性还是糊成一片？

因为前面计算 $\rho$ 时用了 `max(rhoX, rhoY)`，**Mipmap 强行假设像素在纹理空间上的投影足迹是个各向同性的正方形！** 但在掠射角（比如玩家站在赛道上低头往前看几十米外的斑马线），一个屏幕像素盖住的纹理区域其实是**极细极长的斜向椭圆/平行四边形**——沿左右（$u$）只跨了 1 个纹素，沿前后深度（$v$）却跨了 16 个纹素！

Mipmap 为了防止前后走样，被迫取 $\max(1, 16) = 16 \implies L = 4$，结果把**本来只跨了 1 个纹素的左右方向也狠狠糊掉了 16 倍**！这就是远处地面道路看起来一片浑浊的原因。

**各向异性过滤（Anisotropic Filtering, AF）**完美破解了这个难题：它按**较短轴** $\rho_{\min}$ 来挑选 Mipmap 层级（保留横轴清晰度！），然后沿着**较长轴**主方向按比率 $N = \min(\text{maxAniso},\; \lceil \rho_{\max} / \rho_{\min} \rceil)$ 均匀布设多个三线性采样点（如 4×/8×/16× AF）再求平均，既压制了远景闪烁，又把斜角纹理保持得如刀锋般锐利！

```svg
<!-- caption: 图 4-3：掠射角下 2×2 屏幕像素 Quad 投影至纹理空间的极长斜向足迹——正方形 Mipmap 覆盖过大区域导致横轴严重发糊，各向异性过滤沿主轴多点采样精确拟合 -->
<svg viewBox="0 0 760 230" xmlns="http://www.w3.org/2000/svg">
  <!-- 左侧：正方形 Mipmap Over-blur -->
  <rect x="20" y="20" width="350" height="190" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="195" y="45" font-size="13" font-weight="600" fill="var(--svg-rose)" text-anchor="middle">三线性 Mipmap：正方形足迹过糊</text>

  <!-- 纹理网格背景 -->
  <rect x="115" y="60" width="160" height="112" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <!-- 大正方形 (按 max 轴选取，覆盖了大量无关区域) -->
  <rect x="139" y="60" width="112" height="112" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="4 3"/>
  <!-- 真实狭长斜向足迹 -->
  <ellipse cx="195" cy="116" rx="12" ry="56" transform="rotate(28 195 116)" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="195" y="194" font-size="11" fill="var(--svg-muted)" text-anchor="middle">红色多余区域全是误采样的无关纹素 &#x2192; 严重模糊</text>

  <!-- 右侧：各向异性过滤 -->
  <rect x="390" y="20" width="350" height="190" rx="10" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="565" y="45" font-size="13" font-weight="600" fill="var(--svg-green)" text-anchor="middle">各向异性过滤 (4&#x00D7; AF)：沿长轴多点采样</text>

  <rect x="485" y="60" width="160" height="112" fill="var(--svg-surface-alt)" stroke="var(--svg-border)"/>
  <ellipse cx="565" cy="116" rx="12" ry="56" transform="rotate(28 565 116)" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <!-- 沿椭圆长轴均匀分布的 4 个小圆形采样 (按 min 轴定 Mip 层级!) -->
  <circle cx="585" cy="79" r="10" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <circle cx="572" cy="103" r="10" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <circle cx="558" cy="129" r="10" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <circle cx="545" cy="153" r="10" fill="none" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <circle cx="585" cy="79" r="2.2" fill="var(--svg-teal)"/>
  <circle cx="572" cy="103" r="2.2" fill="var(--svg-teal)"/>
  <circle cx="558" cy="129" r="2.2" fill="var(--svg-teal)"/>
  <circle cx="545" cy="153" r="2.2" fill="var(--svg-teal)"/>
  <text x="565" y="194" font-size="11" fill="var(--svg-muted)" text-anchor="middle">按短轴选高清晰 Mip + 沿长轴取均值 &#x2192; 锐利无闪烁</text>
</svg>
```

### 环境贴图：Cubemap 主轴选面公式

要存储包裹整个场景四周 $360^\circ$ 的天空盒或反射环境，传统**等距柱状投影（Equirectangular Map）**在南北极点会产生剧烈的像素拉伸扭曲，且带宽利用率低。现代实时管线普遍采用 **Cubemap（立方体贴图）**——由 $+X, -X, +Y, -Y, +Z, -Z$ 六张正方形贴图组成，直接用三维方向向量 $\mathbf{d} = (d_x, d_y, d_z)$ 采样！

核心映射规则极其简洁：**找出绝对值最大的主轴分量为命中面，另外两个分量除以该主轴绝对值后从 $[-1, 1]$ 映入 $[0, 1]$**：

| 主轴条件 | 命中面 | $s_c$（水平分子） | $t_c$（垂直分子） | UV 计算公式 |
| :--- | :--- | :--- | :--- | :--- |
| $\|d_x\|$ 最大且 $d_x > 0$ | `+X` | $-d_z$ | $-d_y$ | $u = \frac{1}{2}(\frac{s_c}{\|d_x\|}+1)$ |
| $\|d_x\|$ 最大且 $d_x < 0$ | `-X` | $+d_z$ | $-d_y$ | $v = \frac{1}{2}(\frac{t_c}{\|d_x\|}+1)$ |
| $\|d_y\|$ 最大且 $d_y > 0$ | `+Y` | $+d_x$ | $+d_z$ | 分母改为 $\|d_y\|$ |
| $\|d_y\|$ 最大且 $d_y < 0$ | `-Y` | $+d_x$ | $-d_z$ | 分母改为 $\|d_y\|$ |
| $\|d_z\|$ 最大且 $d_z > 0$ | `+Z` | $+d_x$ | $-d_y$ | 分母改为 $\|d_z\|$ |
| $\|d_z\|$ 最大且 $d_z < 0$ | `-Z` | $-d_x$ | $-d_y$ | 分母改为 $\|d_z\|$ |

> [!TIP]
> **无缝立方体滤波（Seamless Cubemap）**：在渲染粗糙金属的模糊环境反射（第 8 章 Prefiltered IBL）时，如果双线性采样靠近某面边缘却按 `ClampToEdge` 只取本面像素，立方体 8 条棱处会出现刺眼的接缝！必须开启硬件级 `GL_TEXTURE_CUBE_MAP_SEAMLESS`，让跨界采样自动读取相邻面的正确纹素。

---

## 完整可运行代码：双线性、Mipmap、三线性与 Cubemap 采样器

```python
import math


def build_mipmap_pyramid(base_img: list[list[float]]) -> list[list[list[float]]]:
    """用 2x2 Box Filter 构建完整 Mipmap 金字塔"""
    pyramid = [base_img]
    cur = base_img
    while len(cur) > 1 or len(cur[0]) > 1:
        h, w = len(cur), len(cur[0])
        nh, nw = max(1, h // 2), max(1, w // 2)
        nxt = []
        for y in range(nh):
            row = []
            for x in range(nw):
                y0, y1 = min(h - 1, 2 * y), min(h - 1, 2 * y + 1)
                x0, x1 = min(w - 1, 2 * x), min(w - 1, 2 * x + 1)
                row.append(0.25 * (cur[y0][x0] + cur[y0][x1] + cur[y1][x0] + cur[y1][x1]))
            nxt.append(row)
        pyramid.append(nxt)
        cur = nxt
    return pyramid


def sample_bilinear(img: list[list[float]], u: float, v: float) -> float:
    """半纹素对齐 + ClampToEdge 双线性插值"""
    h, w = len(img), len(img[0])
    x = u * w - 0.5
    y = v * h - 0.5
    x0 = max(0, min(w - 1, int(math.floor(x))))
    y0 = max(0, min(h - 1, int(math.floor(y))))
    x1 = min(w - 1, x0 + 1)
    y1 = min(h - 1, y0 + 1)
    s = max(0.0, min(1.0, x - x0))
    t = max(0.0, min(1.0, y - y0))
    top = img[y0][x0] * (1.0 - s) + img[y0][x1] * s
    bot = img[y1][x0] * (1.0 - s) + img[y1][x1] * s
    return top * (1.0 - t) + bot * t


def sample_trilinear(
    pyramid: list[list[list[float]]],
    u: float, v: float,
    dudx: float, dvdx: float, dudy: float, dvdy: float,
) -> tuple[float, float]:
    """根据纹素单位偏导数计算 Mip 层级 L 并执行三线性插值"""
    rho = max(math.hypot(dudx, dvdx), math.hypot(dudy, dvdy))
    max_lod = len(pyramid) - 1
    lod = max(0.0, min(float(max_lod), math.log2(max(rho, 1e-8))))
    l0 = int(math.floor(lod))
    l1 = min(max_lod, l0 + 1)
    frac = lod - l0
    c0 = sample_bilinear(pyramid[l0], u, v)
    c1 = sample_bilinear(pyramid[l1], u, v)
    return lod, c0 * (1.0 - frac) + c1 * frac


def cubemap_uv(dx: float, dy: float, dz: float) -> tuple[str, float, float]:
    """OpenGL 规范 Cubemap 方向 -> (面名, u, v)"""
    ax, ay, az = abs(dx), abs(dy), abs(dz)
    if ax >= ay and ax >= az:
        ma = ax
        face, sc, tc = ("+X", -dz, -dy) if dx > 0 else ("-X", dz, -dy)
    elif ay >= ax and ay >= az:
        ma = ay
        face, sc, tc = ("+Y", dx, dz) if dy > 0 else ("-Y", dx, -dz)
    else:
        ma = az
        face, sc, tc = ("+Z", dx, -dy) if dz > 0 else ("-Z", -dx, -dy)
    return face, 0.5 * (sc / ma + 1.0), 0.5 * (tc / ma + 1.0)


if __name__ == "__main__":
    tex = [
        [10.0, 20.0, 40.0, 80.0],
        [30.0, 50.0, 60.0, 100.0],
        [20.0, 40.0, 80.0, 90.0],
        [0.0,  20.0, 60.0, 40.0],
    ]
    pyr = build_mipmap_pyramid(tex)
    print(f"Mip1 = {pyr[1]}, Mip2 = {pyr[2]}")
    print(f"Bilinear L0 @ (0.3125,0.25) = {sample_bilinear(pyr[0], 0.3125, 0.25):.4f}")
    print(f"Bilinear L1 @ (0.3125,0.25) = {sample_bilinear(pyr[1], 0.3125, 0.25):.4f}")
    lod, val = sample_trilinear(pyr, 0.3125, 0.25, 1.2, 0.9, 0.2, 0.6)
    print(f"Trilinear LOD = {lod:.4f}, value = {val:.4f}")
    for d in [(-0.6, 0.2, 0.8), (0.9, -0.3, 0.1)]:
        face, u, v = cubemap_uv(*d)
        print(f"Cubemap {d} -> face={face}, u={u:.4f}, v={v:.4f}")
```

预期输出如下：

```text
Mip1 = [[27.5, 70.0], [20.0, 67.5]], Mip2 = [[46.25]]
Bilinear L0 @ (0.3125,0.25) = 31.2500
Bilinear L1 @ (0.3125,0.25) = 32.8125
Trilinear LOD = 0.5850, value = 32.1640
Cubemap (-0.6, 0.2, 0.8) -> face=+Z, u=0.1250, v=0.3750
Cubemap (0.9, -0.3, 0.1) -> face=+X, u=0.4444, v=0.6667
```

---

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复方案 |
| :--- | :--- | :--- |
| 玻璃后面的墙体凭空消失 | 半透明物体开启了 `DepthWrite`，或先画近玻璃后画远墙 | 不透明先画且写深度；半透明关闭深度写入并按远→近排序 |
| 加了一句 `if (a < 0.5) discard;` 后场景帧率暴跌 | `discard` 或修改 `gl_FragDepth` 禁用 Early-Z，被遮挡区域全部空跑着色器 | 尽量将镂空物体与纯不透明物体分离渲染批次，或先画不透明再画 Alpha-Tested |
| 远景草地与棋盘格地面出现闪烁噪点与波纹 | 仅启用了双线性过滤但未生成/未启用 Mipmap | 生成完整 Mipmap 链并切换至 `LINEAR_MIPMAP_LINEAR`（三线性） |
| 贴图边缘出现对侧像素渗色（色边/缝隙） | 图集或天空盒用了默认的 `Repeat` 环绕，双线性采样跨越了边界 | 改用 `ClampToEdge`，天空盒启用 `SEAMLESS` 滤波；纹理图集间留 2~4px Padding |
| `if (branch) texture(tex, uv)` 处出现黑块或跳变 LOD | 非一致分支（Divergent Branch）导致 2×2 Quad 内辅助像素偏导数失效 | 改用 `textureGrad` 显式传偏导，或把纹理采样移出分支语句 |
| 颜色贴图经过 Mipmap 后越往远处越变暗 | 对 sRGB 编码纹理直接做线性均值降采样（伽马空间均值偏暗！） | 使用 `SRGB8_ALPHA8` 格式让硬件先解码到线性空间再降采样和滤波 |

---

## 本章小结

- **可见性**：Z-Buffer 彻底击败存在循环遮挡死结的画家算法；配合 Early-Z 和 Hi-Z 深度金字塔在着色前抹杀被遮挡片元，而半透明物体须关深度写并从远到近混合。
- **双线性与三线性**：注意半纹素中心偏移 $u W_t - 0.5$；Mipmap 通过 $\sum 4^{-k} = \frac{1}{3}$ 的低廉代价根治缩小摩尔纹，由 GPU $2\times 2$ Quad 的 `dFdx/dFdy` 确定 $L = \log_2 \rho$。
- **各向异性与 Cubemap**：AF 沿斜向椭圆长轴多点采样拯救掠射角锐度；Cubemap 以主轴分量选中六面之一，规避极点畸变。

至此，我们已经能够画出无遮挡错误、贴图丝滑锐利的三维几何体了。但它们目前还没有光影！下一章我们将正式点燃灯光：**Lambert 与 Blinn-Phong 局部光照、法线矩阵 $(M^{-1})^\top$ 严格推导、切线空间 TBN 与法线贴图，以及 Shadow Mapping 阴影技术**！

---

## 动手练习与思考题

**练习 1（sRGB 纹理 Mipmap 变暗证明）**：考虑一张 1D 黑白相间的棋盘格贴图，相邻纹素在 sRGB 空间的值为 `0.0` 和 `1.0`（对应线性亮度仍为 `0.0` 和 `1.0`）。若使用 $\gamma = 2.2$ 近似，比较“在线性空间求平均再编码回 sRGB”与“直接在 sRGB 空间求平均再解码到屏幕发光”两者最终显示出来的物理亮度差多少？

<details>
<summary>参考答案与解题思路</summary>

1. **正确（线性空间平均）**：物理平均亮度为 $\frac{0.0 + 1.0}{2} = \mathbf{0.500}$（对应存储的 sRGB 编码值约为 $0.5^{1/2.2} \approx 0.730$）。
2. **错误（sRGB 直接平均）**：先算出平均值 $0.5$ 并误当作 sRGB 存入 Mipmap；显示器播放时将其解码为物理亮度 $0.5^{2.2} \approx \mathbf{0.218}$！

直接变暗了超过一倍（$0.218$ vs $0.500$）！这就是为什么反照率（Albedo）贴图必须声明为 sRGB 格式，而法线/粗糙度等非颜色数据纹理必须声明为线性格式。

</details>

**练习 2（显存预算计算）**：一张 $2048\times 2048$ 的 RGBA8（每像素 4 字节）纹理，分别计算：(a) 仅 Level 0 占用的显存；(b) 完整 Mipmap 金字塔（直达 $1\times 1$）精确占用的总字节数与比例。

<details>
<summary>参考答案与解题思路</summary>

- (a) Level 0：$2048 \times 2048 \times 4 = 16{,}777{,}216$ 字节（恰好 **16 MiB**）。
- (b) 完整 Mipmap 共有 $12$ 层（$2^{11}$ 到 $2^0$），像素总数为等比数列求和：
  $$\sum_{k=0}^{11} 4^k = \frac{4^{12} - 1}{4 - 1} = \frac{16{,}777{,}216 - 1}{3} = 5{,}592{,}405\text{ 像素}$$
  乘以每像素 4 字节得 **$22{,}369{,}620$ 字节（约 21.333 MiB）**，是 Level 0 的 $\frac{4}{3} = 1.3333\times$（精确吻合无穷级数极限）。

</details>

**练习 3（各向异性比率与 Mip 层级）**：某地面片元经 GPU Quad 偏导数测得纹素空间偏导为 $(\frac{\partial u}{\partial x}, \frac{\partial v}{\partial x}) = (2, 0)$ 和 $(\frac{\partial u}{\partial y}, \frac{\partial v}{\partial y}) = (0, 12)$。求：(a) 普通三线性 Mipmap 选用的连续层级 $L_{\text{iso}}$；(b) 各向异性过滤应选择的基底层级 $L_{\text{aniso}}$ 及理论所需采样数 $N$。

<details>
<summary>参考答案与解题思路</summary>

两个方向足迹长度分别为 $\rho_x = 2$、$\rho_y = 12$：

- (a) 普通三线性取最大值：$\rho_{\max} = 12 \implies L_{\text{iso}} = \log_2 12 \approx \mathbf{3.585}$（在横轴 X 上被多糊掉了 6 倍！）。
- (b) 各向异性过滤按短轴定层级：$\rho_{\min} = 2 \implies L_{\text{aniso}} = \log_2 2 = \mathbf{1.0}$；沿长轴需要 $\lceil 12 / 2 \rceil = \mathbf{6}$ 次采样（硬件通常受限于 `maxAniso` 例如 4×、8× 或 16×）。

</details>

**练习 4（Early-Z 为什么在“先画远处大背景”时失效）**：设屏幕同一像素先后收到 3 个不透明三角形：深度依次为 `0.9`（远墙）、`0.5`（中柱）、`0.2`（近门），均不调用 `discard`。对比“远→近”与“近→远”两种提交顺序下，启用 Early-Z 时分别执行了几次片元着色器？

<details>
<summary>参考答案与解题思路</summary>

- **远 → 近提交**：`0.9 < 1.0` 通过（着色第 1 次）；`0.5 < 0.9` 通过（着色第 2 次）；`0.2 < 0.5` 通过（着色第 3 次）。Early-Z **形同虚设**，共执行 **3 次**着色器！
- **近 → 远提交**：`0.2 < 1.0` 通过（着色第 1 次，深度写入 `0.2`）；`0.5 < 0.2` 失败（跳过着色）；`0.9 < 0.2` 失败（跳过着色）。共仅执行 **1 次**着色器，省下 67% 算力！这就是引擎做 Depth Prepass 或前到后排序的根本动机。

</details>
