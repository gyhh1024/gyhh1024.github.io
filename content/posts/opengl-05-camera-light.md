---
category: 编程开发实战
date: 2026-10-24
draft: false
series: opengl
series_order: 5
series_title: OpenGL 图形编程
tags: [OpenGL, 图形API]
title: OpenGL 05 · 相机与光照
---

## 本篇你要学会

- 理解视图（View）矩阵的本质，用 glm::lookAt 构造相机
- 写一个支持键盘移动、鼠标转向、滚轮缩放的自由相机（Camera 类）
- 在 GLSL 里实现环境光、漫反射、镜面高光三大光照分量
- 用材质（Material）与光源结构组织物体表面属性
- 掌握点光源衰减与聚光灯，把多种光源组织进同一场景

上一章的箱子会自转，但我们的"眼睛"钉在原地，箱子上也没有一点明暗，看起来像张剪纸。这一章解决这两件事：相机与光照。它们是几乎所有 3D 程序的骨架。

## 视图矩阵：移动相机等于反向移动世界

OpenGL 里并没有"相机"这个对象。所谓相机，就是一个视图矩阵（View Matrix）：它把整个世界往相机变换的逆方向搬运，让相机永远"停在"原点看向 -Z。GLM 提供了 `glm::lookAt(eye, center, up)`，三个参数分别是相机位置、看向的目标点、"上"方向向量（通常取 (0,1,0)）。

自由相机的经典做法是用两个欧拉角描述朝向：水平角 yaw（偏航角）与俯仰角 pitch（俯仰角）。看向的方向由它们直接算出：

$$front = (\cos(yaw)\cos(pitch),\ \sin(pitch),\ \sin(yaw)\cos(pitch))$$

角度先转成弧度。约定 yaw 初始为 -90 度（朝向 -Z），pitch 限制在 ±89 度以内，避免越过头顶时方向向量跳变。

### Camera 类：键盘 + 鼠标 + 滚轮

一个精简但功能完整的相机，后续章节直接复用：

```cpp
class Camera {
public:
    glm::vec3 position = glm::vec3(0.0f, 0.0f, 3.0f);
    float yaw = -90.0f, pitch = 0.0f;
    float speed = 2.5f, sensitivity = 0.1f, zoom = 45.0f;

    glm::mat4 getViewMatrix() const {
        return glm::lookAt(position, position + front(), glm::vec3(0, 1, 0));
    }
    // 键盘：dir 用 0/1/2/3 表示前/后/左/右，deltaTime 抹平帧率差异
    void processKeyboard(int dir, float deltaTime) {
        float v = speed * deltaTime;
        if (dir == 0) position += front() * v;
        if (dir == 1) position -= front() * v;
        if (dir == 2) position -= right() * v;
        if (dir == 3) position += right() * v;
    }
    void processMouseMovement(float xoff, float yoff) { // 已乘过灵敏度的偏移
        yaw   += xoff;
        pitch += yoff;
        pitch = glm::clamp(pitch, -89.0f, 89.0f);
    }
    void processMouseScroll(float yoff) {               // 滚轮改视野角
        zoom = glm::clamp(zoom - yoff, 1.0f, 45.0f);
    }
private:
    glm::vec3 front() const {
        float r = glm::radians(yaw), p = glm::radians(pitch);
        return glm::normalize(glm::vec3(cos(r) * cos(p), sin(p), sin(r) * cos(p)));
    }
    glm::vec3 right() const {
        return glm::normalize(glm::cross(front(), glm::vec3(0, 1, 0)));
    }
};
```

几个设计要点：看的方向总是 `position + front()`，即"相机看向前方一点"；键盘移动乘 `deltaTime`，帧率不同的机器移动速度才一致；鼠标回调里先算 `xoff = xpos - lastX`、`yoff = lastY - ypos`，再乘 sensitivity 传入（屏幕 y 轴向下，所以要取反）；滚轮改的是视野角，把投影矩阵的 fov 参数换成 `camera.zoom` 就成了"缩放"。第一帧前记得用当前鼠标坐标初始化 lastX、lastY，否则相机会猛跳。

## 光照模型：环境光、漫反射与镜面高光

真实光照无限复杂，实时渲染用简化模型近似。冯氏光照模型（Phong Lighting Model）把进入眼睛的光拆成三个分量：

- 环境光（Ambient）：光经环境多次弹射后的剩余亮度，用一个小常数模拟"哪里都有一点亮"。
- 漫反射（Diffuse）：粗糙表面的主分量，亮度取决于表面法线（Normal）与光线方向的夹角，正对光最亮，背光为零。
- 镜面高光（Specular）：光滑表面上的亮点，取决于反射光方向与观察方向的夹角，夹角越小越亮，并带一个控制亮点大小的指数。

写成分数形式（$n$ 为法线，$l$ 为指向光源的方向，$r$ 为反射方向，$v$ 为指向观察者的方向，$k$ 为各分量强度，$\alpha$ 为高光锐度）：

$$I = k_a\, i_a \; + \; k_d\, i_l \max(0,\ n \cdot l) \; + \; k_s\, i_l \max(0,\ r \cdot v)^{\alpha}$$

两个 $\max(0, \cdot)$ 的含义是：光从背面照来时不产生负的亮度。GLSL 实现（基于上一章的 Shader 类，法线与片元世界坐标从顶点着色器插值传来）：

```glsl
// 片元着色器：方向光 + 材质
struct Material {                 // 物体表面属性
    vec3 ambient;
    vec3 diffuse;
    vec3 specular;
    float shininess;              // 高光指数，越大亮点越小
};
struct Light {                    // 光源属性
    vec3 position;
    vec3 ambient;
    vec3 diffuse;
    vec3 specular;
};
uniform Material uMaterial;
uniform Light uLight;
uniform vec3 uViewPos;            // 相机位置，算高光必需

in vec3 vNormal;                  // 顶点着色器插值而来
in vec3 vFragPos;                 // 片元的世界坐标
out vec4 FragColor;

void main() {
    // 1. 环境光
    vec3 ambient = uLight.ambient * uMaterial.ambient;

    // 2. 漫反射
    vec3 norm     = normalize(vNormal);
    vec3 lightDir = normalize(uLight.position - vFragPos); // 从片元指向光源
    float diff    = max(dot(norm, lightDir), 0.0);
    vec3 diffuse  = uLight.diffuse * diff * uMaterial.diffuse;

    // 3. 镜面高光
    vec3 viewDir    = normalize(uViewPos - vFragPos);
    vec3 reflectDir = reflect(-lightDir, norm);
    float spec      = pow(max(dot(reflectDir, viewDir), 0.0), uMaterial.shininess);
    vec3 specular   = uLight.specular * spec * uMaterial.specular;

    FragColor = vec4(ambient + diffuse + specular, 1.0);
}
```

三个分量各乘一次光源颜色与材质颜色再相加，就是最终颜色——这就是"组织光照"的全部骨架。一个容易忽略的细节：法线是方向，物体被非均匀缩放后必须用法线矩阵（Normal Matrix）变换它，即 `glm::transpose(glm::inverse(model))` 的左上 3×3 部分；均匀缩放时直接用 model 矩阵也没问题。

## 点光源衰减与聚光灯

方向光（Directional Light）假设光平行射来、无衰减，适合模拟太阳。点光源（Point Light）则随距离变暗，物理上强度与距离平方成反比，工程上用三项衰减公式并配经验参数：

$$F = \frac{1}{K_c + K_l d + K_q d^2}$$

$d$ 是片元到光源的距离，$K_c$、$K_l$、$K_q$ 分别是常数项、线性项、二次项系数；照亮相距约 50 米的场景时可取 $K_c = 1.0$、$K_l = 0.09$、$K_q = 0.032$。在漫反射与镜面项算完后乘上 $F$ 即可。聚光灯（Spotlight）在点光源之上再加方向性，只照亮一个圆锥范围，用内外两个锥角做柔和过渡：

```glsl
// Light 结构体需补充 direction、constant、linear、quadratic、cutoff、outerCutoff 字段
// 点光源衰减（ambient 可选择不衰减，diffuse 与 specular 已按前文算好）
float dist         = length(uLight.position - vFragPos);
float attenuation  = 1.0 / (uLight.constant + uLight.linear * dist
                            + uLight.quadratic * dist * dist);
diffuse  *= attenuation;
specular *= attenuation;

// 聚光灯：theta 落在内锥角与外锥角之间时线性过渡到 0
vec3  spotDir    = normalize(-uLight.direction);   // 聚光朝向的反方向
float theta      = dot(lightDir, spotDir);         // lightDir 指向光源
float epsilon    = uLight.cutoff - uLight.outerCutoff;
float intensity  = clamp((theta - uLight.outerCutoff) / epsilon, 0.0, 1.0);
diffuse  *= intensity;
specular *= intensity;
```

## 多光源场景的组织

真实场景往往同时有一盏方向光、几个点光源、一盏手电筒式的聚光灯。组织方式很固定：着色器里每种光源写一个计算函数，结果逐个累加；点光源用 uniform 数组传，CPU 侧用字符串拼接设置：

```cpp
// GLSL 侧：#define NUM_POINT 4，for 循环累加每个 CalcPointLight 的结果
for (int i = 0; i < 4; ++i) {
    std::string p = "uPointLights[" + std::to_string(i) + "]";
    shader.setVec3(p + ".position",  pointPositions[i]);
    shader.setVec3(p + ".diffuse",   glm::vec3(0.8f));
    shader.setFloat(p + ".constant", 1.0f);
    shader.setFloat(p + ".linear",   0.09f);
    shader.setFloat(p + ".quadratic", 0.032f);
}
```

注意性能：片元着色器对每个像素、每盏灯都要算一遍，灯数直接乘在像素开销上。减少点光源数量、合并环境光项，是场景卡顿时的第一优化。

## 常见的坑

- 物体全黑或明暗方向反了：`lightDir` 必须从片元指向光源（`lightPos - fragPos`），写反后点积全为负，被 `max` 截成 0，只剩环境光。
- 转动相机时高光"粘"在物体上不动：`uViewPos` 忘传或没每帧更新，镜面分量用的还是旧眼睛位置。
- 鼠标一进窗口画面猛甩：第一帧的 lastX、lastY 没有用当前鼠标位置初始化，产生了巨大偏移。
- 非均匀缩放后明暗错乱：法线被模型矩阵直接变换，不再垂直于表面；改用法线矩阵。
- 聚光灯边缘一圈硬锯齿：只用了单一 cutoff 做开关判断；加上外锥角与线性过渡区间即可柔化。
- 多光源下画面发白：各光源输出相加超过 1.0 后被默认截断，属正常现象，进阶可用 HDR 与色调映射处理。

## 小结

- 视图矩阵是相机世界变换的逆：`glm::lookAt(位置, 位置+朝向, 上方向)`；yaw/pitch 计算朝向，pitch 限幅防翻转
- 冯氏模型三分量：环境光常数打底、漫反射管明暗、镜面高光管光泽，本质全是向量点积
- 点光源乘距离衰减因子，聚光灯再乘内外锥角形成的强度系数
- 多光源就是多个计算函数的结果累加，光源参数用 uniform 数组从 CPU 传入
- 灯光齐了，但场景里仍只有一个箱子——下一章加载真正的模型文件，并用实例化渲染把箱子数量推到十万级

## 动手练习

1. 让一个点光源绕场景中心匀速转圈。提示：`position.x = sin(glfwGetTime()) * radius`，z 用 cos，每帧 setVec3 更新。
2. 把材质的漫反射项换成上一章的木箱纹理采样结果。提示：把 `uMaterial.diffuse` 从 vec3 换成 sampler2D，再开一个纹理单元。
3. 用键盘调节高光指数 shininess，观察高光由大变小的过程。提示：检测 `GLFW_KEY_UP/DOWN`，修改一个 float uniform 并 clamp 到合理区间。
