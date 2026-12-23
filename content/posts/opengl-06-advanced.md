---
category: 编程开发实战
date: 2026-10-25
draft: false
series: opengl
series_order: 6
series_title: OpenGL 图形编程
tags: [OpenGL, 图形API]
title: OpenGL 06 · 进阶：模型、帧缓冲与实例化
---

## 本篇你要学会

- 用 Assimp 加载 OBJ 等模型文件，抽象出 Mesh/Model 两层结构
- 正确使用深度测试、混合（Blending）与面剔除（Face Culling），避开绘制顺序问题
- 用帧缓冲（Framebuffer Object）做离屏渲染，把整个场景画进一张纹理
- 用实例化渲染（Instanced Rendering）一次绘制调用画出十万个盒子
- 理解阴影映射（Shadow Mapping）的原理，拿到 PBR 与延迟渲染的进阶路线图

前五章我们把一个箱子从三角形一路做到有贴图、有光照、能环游。这一章是系列的收束与展望：加载真正的模型文件、渲染到纹理、批量绘制海量物体，最后看清阴影是怎么算出来的。

## 模型加载：Assimp 与 Mesh 抽象

手写立方体的顶点数组可以，但一个真正的角色模型有上千顶点、配套材质，必须从文件读。Assimp（Open Asset Import Library）是最常用的模型导入库，支持 obj、fbx、gltf 等几十种格式，vcpkg 一行安装。它把文件解析成一棵节点树（aiNode），每个节点引用若干网格（aiMesh），每个网格里是分开存放的位置、法线、纹理坐标数组与顶点索引。

工程上的标准抽象是两层：Mesh 是一块可绘制的几何体，持有自己的 VAO/VBO/EBO 与下标数，提供 `Draw()`；Model 负责调用 Assimp 读文件，递归遍历节点，把每个 aiMesh 转成 Mesh，并对已加载纹理做缓存去重。Mesh 的构造把上一章的缓冲流程固化下来：

```cpp
struct Vertex { glm::vec3 pos, normal; glm::vec2 uv; };  // 与着色器属性一一对应

class Mesh {
public:
    Mesh(const std::vector<Vertex>& verts, const std::vector<GLuint>& idx)
        : indexCount((GLsizei)idx.size()) {
        glGenVertexArrays(1, &vao);
        glGenBuffers(1, &vbo);
        glGenBuffers(1, &ebo);
        glBindVertexArray(vao);
        glBindBuffer(GL_ARRAY_BUFFER, vbo);
        glBufferData(GL_ARRAY_BUFFER, verts.size() * sizeof(Vertex), verts.data(), GL_STATIC_DRAW);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, idx.size() * sizeof(GLuint), idx.data(), GL_STATIC_DRAW);
        // 0 位置 / 1 法线 / 2 UV，步长都是 sizeof(Vertex)
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex), (void*)offsetof(Vertex, pos));
        glEnableVertexAttribArray(1);
        glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex), (void*)offsetof(Vertex, normal));
        glEnableVertexAttribArray(2);
        glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, sizeof(Vertex), (void*)offsetof(Vertex, uv));
        glBindVertexArray(0);
    }
    void Draw() const {
        glBindVertexArray(vao);
        glDrawElements(GL_TRIANGLES, indexCount, GL_UNSIGNED_INT, 0);
        glBindVertexArray(0);
    }
private:
    GLuint vao = 0, vbo = 0, ebo = 0;
    GLsizei indexCount = 0;
};
```

Model 的 `Draw()` 就是遍历所有 Mesh 依次调用（真实实现里还要先绑定各自的漫反射纹理）。两个实践提醒：从建模软件导出 OBJ 时务必勾选"导出法线与 UV"，否则 Assimp 读到空数组；加载时常用后处理标志 `aiProcess_Triangulate | aiProcess_FlipUVs`，把任意面片转成三角形并翻转 UV 以配合 stb_image 的 Y 翻转设置。

## 深度测试、混合与面剔除

场景一复杂，三件"开关类"的事必须理清：

- 深度测试（Depth Test）：`glEnable(GL_DEPTH_TEST)`，按深度丢弃被挡住的片元；每帧清屏要同时清颜色与深度：`glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT)`。
- 面剔除（Face Culling）：`glEnable(GL_CULL_FACE)`，默认剔除背面（`glCullFace(GL_BACK)`），顶点在屏幕上呈逆时针的算正面。封闭模型剔除背面能省一半片元着色开销；顶点绕序写反时模型会"里外颠倒"。
- 混合（Blending）：`glEnable(GL_BLEND)` 配 `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)`，实现半透明。

混合的顺序是新手重灾区：不透明物体要先画（它们靠深度测试互相遮挡），半透明物体后画、且按离相机从远到近排序——混合不可交换，顺序即结果。如果半透明物只是草、栅栏这类"带透明孔洞的平面贴图"，更省事的做法是在片元着色器里直接丢弃：`if (texColor.a < 0.1) discard;`，完全不参与混合，绕开排序问题。

## 帧缓冲：把画面画进一张纹理

到目前为止我们画的都是默认帧缓冲（屏幕）。OpenGL 允许自建帧缓冲对象（Framebuffer Object，FBO），把渲染结果存进一张纹理——这就是离屏渲染（Off-screen Rendering），也是后处理（Post-processing）特效（反色、模糊、泛光）的基础设施：

```cpp
// 1. 建 FBO 与颜色附件（一张空纹理，尺寸与窗口一致）
GLuint fbo, texColor, rboDepth;
glGenFramebuffers(1, &fbo);
glBindFramebuffer(GL_FRAMEBUFFER, fbo);
glGenTextures(1, &texColor);
glBindTexture(GL_TEXTURE_2D, texColor);
glTexImage2D(GL_TEXTURE_2D, 0, GL_RGB, 800, 600, 0, GL_RGB, GL_UNSIGNED_BYTE, NULL);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texColor, 0);
// 2. 深度附件用渲染缓冲对象（Renderbuffer）：只写不读，为深度测试优化
glGenRenderbuffers(1, &rboDepth);
glBindRenderbuffer(GL_RENDERBUFFER, rboDepth);
glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH24_STENCIL8, 800, 600);
glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_STENCIL_ATTACHMENT, GL_RENDERBUFFER, rboDepth);
if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
    std::cout << "FBO 创建失败\n";
glBindFramebuffer(GL_FRAMEBUFFER, 0);      // 配置完解绑

// 每帧渲染两遍：
glBindFramebuffer(GL_FRAMEBUFFER, fbo);    // 第一遍：画进纹理
glEnable(GL_DEPTH_TEST);
glClearColor(0.1f, 0.1f, 0.1f, 1.0f);
glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
// ... 正常绘制场景 ...
glBindFramebuffer(GL_FRAMEBUFFER, 0);      // 第二遍：回到屏幕
glDisable(GL_DEPTH_TEST);
glClearColor(1.0f, 1.0f, 1.0f, 1.0f);
glClear(GL_COLOR_BUFFER_BIT);
// 绑定 texColor，用一个铺满屏幕的四边形采样它，即可做反色、模糊等后处理
```

颜色附件用纹理（因为后续要采样），深度附件用渲染缓冲对象（只写不读）。窗口尺寸变化时记得重建 FBO 的附件。拿到场景纹理后，全屏四边形的片元着色器写 `FragColor = 1.0 - texture(uScreen, vUV);` 就是反色滤镜，再用一组权重数组做卷积就能实现模糊与边缘检测。

## 实例化渲染：十万个盒子

要画十万个小盒子，朴素做法是循环十万次改 uniform 再 draw——十万次绘制调用会压垮 CPU 与驱动。实例化渲染（Instanced Rendering）的思路：盒子几何只存一份，每个实例的差异（比如位置偏移）放进第二个顶点缓冲，一次调用全部画完：

```cpp
// 每实例一个偏移向量，共十万个，随机散布在 50x50 的平面上
std::vector<glm::vec3> offsets(100000);
for (int i = 0; i < 100000; ++i) {
    float x = (rand() % 100) / 2.0f - 25.0f;
    float y = (rand() % 100) / 2.0f - 25.0f;
    offsets[i] = glm::vec3(x, 0.0f, y);
}
GLuint instanceVBO;
glGenBuffers(1, &instanceVBO);
glBindBuffer(GL_ARRAY_BUFFER, instanceVBO);
glBufferData(GL_ARRAY_BUFFER, offsets.size() * sizeof(glm::vec3),
             offsets.data(), GL_STATIC_DRAW);        // 一次上传，之后不再动
glBindVertexArray(boxVAO);                           // 挂到盒子的 VAO 上
glEnableVertexAttribArray(3);
glVertexAttribPointer(3, 3, GL_FLOAT, GL_FALSE, sizeof(glm::vec3), (void*)0);
glVertexAttribDivisor(3, 1);  // 关键：3 号属性每"实例"更新一次，而非每顶点

// 渲染循环里，一次调用画完十万实例（boxVAO 用展开成 36 顶点的无索引版本）：
glBindVertexArray(boxVAO);
glDrawArraysInstanced(GL_TRIANGLES, 0, 36, (GLsizei)offsets.size());
```

顶点着色器里接收并叠加偏移：声明 `layout (location = 3) in vec3 aOffset;`，位置改为 `uProj * uView * uModel * vec4(aPos + aOffset, 1.0)`。`glVertexAttribDivisor(3, 1)` 是灵魂：默认值 0 表示每画一个顶点该属性就前进一次，设为 1 后每画完一个实例才前进一次，十万实例共享同一份盒子几何。CPU 从十万次 draw 降为 1 次，GPU 端则是十万次并行的顶点着色——这正是 GPU 最擅长的事。

## 阴影映射与进阶路线

阴影映射（Shadow Mapping）的思想朴素而漂亮：一个点在阴影里，等价于"站在光源处看，它被更近的东西挡住了"。于是渲染两遍：第一遍把相机放到光源位置，只渲染深度值到一张深度纹理（Depth Map），用上一节的 FBO 知识、只挂深度附件；第二遍正常渲染，把每个片元用"光源的 proj 乘 view"变换到光源空间，若该片元的深度比深度纹理里记录的最近深度更远，说明它前面有东西挡光，处于阴影中。片元着色器里的核心比较：

```glsl
// vFragPosLightSpace 由顶点着色器算出：uLightSpaceMatrix * vec4(vFragPos, 1.0)
vec3 projCoords = vFragPosLightSpace.xyz / vFragPosLightSpace.w;  // 透视除法
projCoords = projCoords * 0.5 + 0.5;             // NDC [-1,1] 映射到 [0,1]
float closest = texture(uShadowMap, projCoords.xy).r;  // 光源视角的最近深度
float shadow  = (projCoords.z - 0.005 > closest) ? 1.0 : 0.0;  // 0.005 是 bias
FragColor = vec4(lighting * (1.0 - shadow), 1.0);      // 阴影处光照乘 0
```

其中 `lighting` 是第五章冯氏模型算出的光照结果。两个实现细节：比较深度时要加一个偏置（Bias），否则表面"自己挡自己"，出现条纹状的阴影痤疮（Shadow Acne）；硬边阴影难看，可用 PCF（Percentage-Closer Filtering）在目标点周围多次采样求平均，得到柔和边缘。

走完这一章，learnopengl.com 的入门与进阶主线你已能独立读完。后续推荐路线：法线贴图与视差贴图提升表面细节，PBR（Physically Based Rendering，基于物理的渲染，金属度/粗糙度工作流）统一材质模型，IBL（Image Based Lighting，基于图像的光照）引入环境反射，最后是延迟渲染（Deferred Shading，先把几何信息写入 G-Buffer、再统一算光照）支撑大量动态光源。每一站都能复用本系列搭好的 Shader 类、Camera 与 Mesh 抽象。

## 常见的坑

- 模型加载后是空的：OBJ 导出时没勾"写法线/UV"，或纹理路径按工作目录解析而非按模型文件目录解析（Assimp 返回的 aiString 是相对路径，要自己拼接目录）。
- 半透明物体互相穿插颜色错误：没做"先不透明、后半透明且由远到近"的排序；混合不可交换，顺序即结果。
- FBO 渲染出来全黑：忘了 `glCheckFramebufferStatus` 检查——常见原因是只挂了颜色附件而深度测试开着，FBO 不完整时所有绘制静默失败。
- 实例化只画出一个盒子：漏了 `glVertexAttribDivisor(3, 1)`，或 divisor 加在了错误的属性索引上。
- 阴影布满条纹：Bias 太小，或光源投影的 far 平面过大导致深度精度不足；先加大 bias，再把光源视锥收紧到刚好包住场景。
- 十万盒子掉帧但 GPU 不忙：每帧在 CPU 侧重算偏移并重新上传了缓冲；实例数据应一次 `GL_STATIC_DRAW` 上传，之后只读。

## 小结

- 模型加载等于 Assimp 解析加 Mesh/Model 两层抽象，底层仍是 VAO/VBO/EBO 老三样
- 深度测试、面剔除、混合各有顺序讲究：不透明先画，半透明后画且必须排序
- FBO 离屏渲染把场景变成纹理，是后处理与阴影映射的共同基础设施
- 实例化渲染用"每实例属性 + 顶点属性除数"把十万次绘制调用压成一次
- 阴影映射两遍渲染：先存光源视角深度，再逐片元比较；进阶沿法线贴图、PBR、IBL、延迟渲染继续深入

## 动手练习

1. 给全屏后处理加一个"反色 + 灰度"滤镜，并用按键切换开关。提示：灰度可取 RGB 三分量的平均值。
2. 把十万随机盒子改成一个整齐的立方阵列。提示：三层 for 循环生成 offset，间距取 0.5。
3. 在点光源位置画一个无光照的纯色小立方体作为"灯泡"标记。提示：单独准备一个只输出 uniform 颜色的简单着色器，模型矩阵只做平移，复用盒子的 VAO。
