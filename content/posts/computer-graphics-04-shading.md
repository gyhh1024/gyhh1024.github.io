---
category: 计算机核心课程
date: 2026-10-09
draft: false
series: computer-graphics
series_order: 4
series_title: 计算机图形学
tags: [计算机图形学, 渲染]
title: 计算机图形学 04 · 着色与纹理
---

## 本篇你要学会

- 用环境光、漫反射、高光三要素组装 Blinn-Phong 模型，逐项理解公式
- 分清 Flat、Gouraud、Phong 三种着色频率的差异与适用场景
- 掌握 UV、纹理过滤与 Mipmap 的原理，理解法线贴图如何"伪造"细节

## 着色：决定像素的颜色

上一章的光栅器已经能把三角形填上插值色，但现实中的颜色来自光与材质的互动。着色（Shading）就是依据材质属性、光源位置与观察方向，计算表面每一点颜色的过程。它本质是"局部"的：只关心该点与光源、相机的几何关系，不追踪光在场景里的多次弹射——那是第 5 章的话题。这个激进的简化，正是实时渲染跑得动的原因。

## 光照三要素与 Blinn-Phong

### 环境光

阴影区域并不是全黑的：光经墙壁、地面多次反弹，总会渗进去一点。完整的间接光太贵，Blinn-Phong 模型用一项常数近似这种"到处乱弹的底光"：

$$L_a = k_a I_a$$

$k_a$ 是环境反射率，$I_a$ 是环境光强度。它让暗部不至于死黑，也为整个画面兜底。

### 漫反射

粗糙表面把入射光向四面八方均匀散射，看上去的亮度与观察角度无关，只取决于表面"迎光"的程度——朗伯余弦定律（Lambert's Cosine Law）：法线 $n$ 与指向光源的向量 $l$ 夹角越小，单位面积接收的能量越多。再叠加能量守恒的平方衰减（距离 $r$ 越远越暗）：

$$L_d = k_d \cdot \frac{I}{r^2} \cdot \max(0,\ n \cdot l)$$

$\max(0, \cdot)$ 保证背光面不被"负光照"点亮；$k_d$ 是漫反射率，实践中直接取物体基色。

### 高光

光滑表面在特定角度出现镜面高光（Specular Highlight）：观察方向越接近光的镜面反射方向，看到的亮斑越强。原始 Phong 模型比较反射向量与视线的夹角；Blinn 的改进引入半程向量（Half-Vector）$h = \mathrm{normalize}(l + v)$，直接比较 $n \cdot h$：

$$L_s = k_s \cdot \frac{I}{r^2} \cdot \max(0,\ n \cdot h)^{\alpha}$$

半程向量省去反射向量的计算，数值上也更稳定。注意相同指数下 Blinn-Phong 的高光比 Phong 更宽，想得到同等锐度通常要把指数放大约 4 倍。指数 $\alpha$ 即光泽度（Shininess）：越大高光越小越锐，从哑光塑料到抛光金属各有取值。

合起来，Blinn-Phong 完整公式：

$$L = k_a I_a + k_d \frac{I}{r^2} \max(0,\ n \cdot l) + k_s \frac{I}{r^2} \max(0,\ n \cdot h)^{\alpha}$$

```glsl
#version 330 core
in vec3 fragNormal;      // 插值得到的世界空间法线
in vec3 fragPos;         // 世界空间中的片元位置
uniform vec3 lightPos;   // 点光源位置
uniform vec3 viewPos;    // 相机位置
out vec4 fragColor;

void main() {
    vec3 n = normalize(fragNormal);            // 插值后必须重新归一化
    vec3 l = normalize(lightPos - fragPos);     // 指向光源
    vec3 v = normalize(viewPos - fragPos);      // 指向观察者
    vec3 h = normalize(l + v);                  // 半程向量

    vec3 base = vec3(0.55, 0.35, 0.25);         // 基色，即漫反射率
    float dist = length(lightPos - fragPos);
    float atten = 1.0 / (dist * dist);          // 平方衰减
    vec3 lightColor = vec3(1.0) * 8.0;

    vec3 ambient  = base * 0.15;
    vec3 diffuse  = base * max(dot(n, l), 0.0);
    vec3 specular = vec3(1.0) * pow(max(dot(n, h), 0.0), 64.0) * 0.5;

    vec3 color = ambient + (diffuse + specular) * lightColor * atten;
    fragColor = vec4(color, 1.0);
}
```

## 着色频率：在哪个粒度上算

公式定了，在什么粒度上执行？三种频率，三种观感：

| 着色频率 | 计算单位 | 开销 | 典型问题 |
| --- | --- | --- | --- |
| Flat | 每个三角形 | 最低 | 棱角分明、块状 |
| Gouraud | 每个顶点 | 低 | 高光落在顶点之间时丢失 |
| Phong | 每个片元 | 高 | 无明显缺陷 |

Flat 用整张面的面法线算一次，硬边分明，正是低多边形（Low-poly）风格；Gouraud 在顶点上算颜色、三角形内插值颜色，顶点便宜但高光可能整段消失，还容易在明暗过渡处出现马赫带（Mach Bands）；Phong 着色插值的是法线，每个片元（Fragment）独立计算光照，高光圆润、过渡平滑。现代 GPU 的片元着色器天然按 Phong 频率执行，Gouraud 只在极端省算力的场合才会考虑。

```text
Flat:    color = shade(face_normal)                      每三角形 1 次
Gouraud: color = interp(shade(v0), shade(v1), shade(v2)) 每顶点 1 次
Phong:   color = shade(interp(n0, n1, n2))                每片元 1 次
```

## 纹理映射：给表面贴图

### UV 坐标

光靠顶点色画不出丰富表面。纹理映射（Texture Mapping）让表面每个点从一张图片上取色：每个顶点额外携带二维属性 $(u, v) \in [0, 1]^2$——纹理坐标（UV Coordinates），光栅化阶段像颜色一样用重心坐标插值，再据它到纹理（Texture）图上采样（Sampling）。建模软件里"展开 UV"的过程，就像把地球仪表面剪开摊平成世界地图。

### 过滤：放大与缩小

屏幕像素与纹素（Texel，纹理的像素）并非一一对应。放大时，最近邻（Nearest Neighbor）取整取样便宜但颗粒感重；双线性过滤（Bilinear Filtering）对相邻 4 个纹素加权混合，明显平滑。缩小时问题更隐蔽：一个像素覆盖成百上千纹素，只采样其中一点就会闪烁——高频信号被欠采样的老问题。解药是 Mipmap。

### Mipmap：金字塔式的预滤波

Mipmap 在加载纹理时预先把图片逐级减半：$512 \times 512$ 一路生成 $256 \times 256$、$128 \times 128$，直到 $1 \times 1$，每一级都是上一级的低通滤波结果。渲染时按"像素在纹理空间覆盖多大区域"选层级：覆盖 4 个纹素采样第 1 层，覆盖 8 个采样第 2 层——相当于按需取"预先模糊好"的版本。总存储只多出约三分之一，却换回远处纹理的稳定。层与层之间再线性混合，就是三线性过滤（Trilinear Filtering）。

```c
// 绑定纹理后：生成完整 Mipmap 链并启用三线性过滤（OpenGL）
glGenerateMipmap(GL_TEXTURE_2D);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER,
                GL_LINEAR_MIPMAP_LINEAR);   // 缩小时：层间、层内都线性
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER,
                GL_LINEAR);                 // 放大时不使用 Mipmap
```

### 法线贴图：伪造的细节

颜色之外，法线也能存成纹理。法线贴图（Normal Mapping）把"逐像素扰动的法线"编码进 RGB，用一张图就给低面数模型渲染出凹凸、划痕、鳞片：每个片元读取贴图法线替代插值法线参与光照，明暗立刻丰富起来——几何并没有变，"细节感"完全由光照计算制造。法线贴图通常定义在切线空间（Tangent Space），采样后需经 TBN 矩阵变换到世界空间再用。

```glsl
#version 330 core
in vec2 uv;
in mat3 TBN;                  // 切线空间 -> 世界空间的基变换
uniform sampler2D albedoMap;   // 基色贴图
uniform sampler2D normalMap;   // 法线贴图
out vec4 fragColor;

void main() {
    vec3 base = texture(albedoMap, uv).rgb;
    vec3 nTex = texture(normalMap, uv).rgb * 2.0 - 1.0;  // [0,1] -> [-1,1]
    vec3 n = normalize(TBN * nTex);                     // 换回世界空间
    vec3 lightDir = normalize(vec3(0.3, 1.0, 0.2));
    fragColor = vec4(base * max(dot(n, lightDir), 0.0), 1.0);
}
```

## 常见的坑

- 插值后的法线忘记归一化。症状：边缘偏暗、高光形状怪异。原因：重心坐标插值不保持向量长度，片元里必须 normalize。
- 在不同空间里混着算光照。症状：移动相机时高光乱跳。原因：法线在世界空间、光源位置在观察空间，点积失去物理意义，先统一空间。
- 跳过 Gamma 校正（Gamma Correction）。症状：光照生硬、中间调偏暗。原因：显示器按约 2.2 的幂曲线显示，线性光照结果直接上屏相当于被压暗。
- 纹理长宽不是 2 的幂。症状：老版本 OpenGL 上 Mipmap 生成失败或边缘异常。原因：传统硬件按逐级减半设计 Mipmap 链（现代实现已放开限制，保守仍取 2 的幂）。
- 高光指数设得离谱。症状：表面像灯泡或完全无高光。原因：$\alpha$ 的合理范围通常在 2 到 1024 之间，超出后需要配合强度系数调整。

## 小结

- Blinn-Phong = 环境光兜底 + 漫反射看朝向 + 半程向量算高光，平方衰减模拟能量守恒。
- 着色频率从 Flat、Gouraud 到 Phong 逐级细腻；高光对频率最敏感。
- UV 是随顶点插值的二维属性；双线性管放大，Mipmap 管缩小，三线性两者兼备。
- 法线贴图以"扰动法线"制造细节，是性价比最高的表面细节技术。

局部着色画不出反射与阴影的真相。下一章换一条思路：从眼睛出发反向追踪光线。

## 动手练习

- 把示例着色器的光泽度从 8 调到 128，观察高光从塑料感变成金属感。（提示：只动一个参数。）
- 把 Mipmap 过滤改为 GL_NEAREST，把细条纹纹理放到远处，对比闪烁差异。（提示：对照 GL_LINEAR_MIPMAP_LINEAR 的效果。）
- 为示例补上 TBN 的构造。（提示：用 UV 差分方向与几何法线做正交化。）
