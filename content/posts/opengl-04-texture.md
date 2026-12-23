---
category: 编程开发实战
date: 2026-10-23
draft: false
series: opengl
series_order: 4
series_title: OpenGL 图形编程
tags: [OpenGL, 图形API]
title: OpenGL 04 · 纹理与空间变换
---

## 本篇你要学会

- 用 stb_image 读入图片并创建纹理（Texture），让图形第一次"有内容"
- 理解纹理单元（Texture Unit）与采样器（Sampler）的对应规则
- 掌握过滤（Filtering）、包裹（Wrapping）与 Mipmap 参数，避开 Y 轴翻转的经典坑
- 用 GLM 完成矩阵的平移、旋转、缩放与透视投影（Perspective Projection）
- 组合以上全部内容，做出一个贴着图、绕着轴自转的 3D 箱子

上一章结束时，我们已经能往 GPU 里传任意数据了。这一章先解决"画面好看"（纹理），再解决"空间感"（矩阵变换），两者合体就是图形教程里的经典画面：一个自转的贴图箱子。

## 从图片文件到纹理

纹理（Texture）是存在显存里的一张图片，GPU 按坐标把它"贴"到三角形表面上。加载图片推荐业界标配 stb_image——单头文件库，无需编译，支持 jpg、png、tga 等格式。用法：在任意一个 .cpp 里定义宏后再包含头文件，宏让头文件展开实现，且整个工程只能定义一次：

```cpp
#define STB_IMAGE_IMPLEMENTATION
#include <stb_image.h>

GLuint loadTexture(const char* path) {
    GLuint tex;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);

    int w, h, channels;
    unsigned char* data = stbi_load(path, &w, &h, &channels, 0);
    if (data) {
        GLenum format = (channels == 4) ? GL_RGBA : GL_RGB;  // PNG 常是 4 通道
        glTexImage2D(GL_TEXTURE_2D, 0, format, w, h, 0, format, GL_UNSIGNED_BYTE, data);
        glGenerateMipmap(GL_TEXTURE_2D);   // 生成多级渐远纹理，供远处采样
        stbi_image_free(data);             // 上传显存后立刻释放 CPU 侧内存
    } else {
        std::cout << "加载纹理失败: " << path << "\n";
    }
    return tex;
}
```

流程与上一章上传顶点数据如出一辙：生成对象、绑定、上传数据。`glTexImage2D` 参数虽多，但只需盯住三个：宽高、内部格式与上传格式（两者一般相同）、数据指针。

### 纹理坐标与包裹方式

贴图用的坐标不在世界空间里，而在"图片自己的空间"里：每个顶点带一个 UV 坐标，U 是横向、V 是纵向，范围 $[0, 1]$，按图片数据的读入顺序左上角是 $(0, 0)$。当 UV 超出 0 到 1 时如何表现，由包裹方式（Wrapping）决定：`GL_REPEAT` 平铺重复，`GL_MIRRORED_REPEAT` 镜像重复，`GL_CLAMP_TO_EDGE` 钳制到边缘。没有特殊需求用默认的 `GL_REPEAT` 即可。

### 过滤方式与 Mipmap

屏幕上一个像素往往对应纹理上一小块区域，采样时怎么取值就是过滤（Filtering）。放大物体时，`GL_LINEAR` 双线性插值最平滑，`GL_NEAREST` 最近邻取整则出像素风效果。缩小物体时麻烦更大：一个像素可能对应纹理上一大块区域，直接点采样会闪烁、出现摩尔纹。Mipmap（多级渐远纹理）的解法是预先把图片逐级减半存好，渲染时按距离选合适的那一级。调用 `glGenerateMipmap` 一次，再把缩小过滤设为三线性过滤：

```cpp
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_REPEAT);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
```

注意放大过滤（MAG_FILTER）不能用带 MIPMAP 的枚举——放大的含义是"纹理分辨率低于屏幕区域"，不存在"更远"的级别。

### Y 轴翻转的坑

stb_image 按图片文件的惯例从左上角开始读，而 OpenGL 期望纹理数据从左下角开始，不处理的话贴出来的图是倒立的。解法只有一行，但必须放在每次 `stbi_load` 调用之前（它是全局开关）：`stbi_set_flip_vertically_on_load(true);`。

## 纹理单元与采样器

片元着色器里，一张纹理对应一个采样器。下面把箱子要用的两份着色器一次给出：

```glsl
// ---------- 顶点着色器 ----------
#version 330 core
layout (location = 0) in vec3 aPos;
layout (location = 1) in vec2 aUV;
out vec2 vUV;
uniform mat4 uModel;   // 模型矩阵：物体的世界变换
uniform mat4 uView;    // 视图矩阵：相机的逆变换
uniform mat4 uProj;    // 投影矩阵：透视压缩
void main() {
    vUV = aUV;
    gl_Position = uProj * uView * uModel * vec4(aPos, 1.0);
}

// ---------- 片元着色器 ----------
#version 330 core
in vec2 vUV;
out vec4 FragColor;
uniform sampler2D uTexture1;
uniform sampler2D uTexture2;
void main() {
    FragColor = mix(texture(uTexture1, vUV), texture(uTexture2, vUV), 0.3);
}
```

关键问题是：`texture(uTexture1, vUV)` 怎么知道采样的显存里哪张图？答案靠纹理单元（Texture Unit）中转。OpenGL 提供 `GL_TEXTURE0` 到 `GL_TEXTURE15` 一排"卡槽"，流程是：激活某个单元，把纹理绑到这个单元，再告诉采样器 uniform"你在几号槽"。CPU 侧：

```cpp
shader.use();
glActiveTexture(GL_TEXTURE0);              // 激活 0 号单元
glBindTexture(GL_TEXTURE_2D, texWood);
glActiveTexture(GL_TEXTURE1);              // 激活 1 号单元
glBindTexture(GL_TEXTURE_2D, texFace);
glUniform1i(glGetUniformLocation(shader.id, "uTexture1"), 0);  // 采样器指向 0 号槽
glUniform1i(glGetUniformLocation(shader.id, "uTexture2"), 1);
// 之后每帧只需重复"激活 + 绑定"；glUniform1i 一次即可，不必每帧设置
```

## 用 GLM 做空间变换

GLM（OpenGL Mathematics）是仿 GLSL 风格的头文件数学库，本系列用它完成所有矩阵运算。三维世界里常用变换都能写进一个 4×4 矩阵，顶点着色器里左乘即可：

- 平移：`glm::translate(glm::mat4(1.0f), glm::vec3(tx, ty, tz))`
- 旋转：`glm::rotate(基准矩阵, 弧度角, 旋转轴)`，参数是弧度，用 `glm::radians()` 转换
- 缩放：`glm::scale(基准矩阵, glm::vec3(sx, sy, sz))`

投影矩阵负责把"相机看到的锥形范围"压成立方体，最常用的是透视投影：`glm::perspective(glm::radians(fov), aspect, near, far)`。纵横比 $aspect = width / height$ 必须与窗口一致，否则画面被拉伸；`near` 与 `far` 是可视的最近与最远距离。

矩阵乘法不满足交换律，变换按矩阵从右往左的顺序作用于顶点：`proj * view * model` 表示先把顶点从模型空间变到世界空间（model），再变到相机空间（view），最后投影（proj）。这个顺序是三维渲染的固定套路。每帧组合出自转箱子：

```cpp
glm::mat4 model = glm::mat4(1.0f);
model = glm::rotate(model, (float)glfwGetTime(), glm::vec3(0.5f, 1.0f, 0.0f));
glm::mat4 view = glm::translate(glm::mat4(1.0f), glm::vec3(0.0f, 0.0f, -3.0f));
glm::mat4 proj = glm::perspective(glm::radians(45.0f),
                                  800.0f / 600.0f, 0.1f, 100.0f);
shader.setMat4("uModel", model);
shader.setMat4("uView",  view);
shader.setMat4("uProj",  proj);
glDrawElements(GL_TRIANGLES, 36, GL_UNSIGNED_INT, 0);  // 上一章的立方体：36 个下标
```

旋转角度直接用了 `glfwGetTime()`：秒数即弧度增量，箱子匀速自转，不需要自己累加角度。GLM 默认列主序存储，与 OpenGL 约定一致，所以 Shader 类里 `glUniformMatrix4fv` 的第三参数传 `GL_FALSE`。立方体的完整顶点数组（每顶点 3 个位置 float 加 2 个 UV float）与 36 个下标，learnopengl.com 的纹理章节有现成版本可以直接抄，不再占篇幅。

## 常见的坑

- 纹理全黑：九成是 `stbi_load` 返回了 NULL 还继续上传——路径相对的是程序运行目录而不是源码目录。先判断 `if (!data)` 再上传。
- 图片上下颠倒：忘了 `stbi_set_flip_vertically_on_load(true)`，或把它写在了第一次 `stbi_load` 之后。
- 第二张纹理永远显示第一张的内容：采样器 uniform 没设置单元编号，全部默认指向 0 号槽。
- 颜色通道错乱或崩溃：PNG 是 4 通道（RGBA）却用 `GL_RGB` 上传，应按 `stbi_load` 返回的 channels 选择格式。
- 纹理整体是黑色但代码"看着没错"：没调 `glGenerateMipmap` 又把 MIN_FILTER 留在默认值 `GL_NEAREST_MIPMAP_LINEAR`，纹理不完整导致采样失败——要么生成 mipmap，要么把过滤显式设为 `GL_LINEAR`。
- 画面比例变形或物体看不见：`glm::perspective` 的 aspect 没与窗口同步，或 `far` 设得太小把物体裁掉了。

## 小结

- 纹理上传流程与顶点数据一致：生成、绑定、上传；stb_image 负责解码，记得翻转 Y 并释放内存
- 过滤解决"一个像素对应多大纹理区域"，Mipmap 解决远处闪烁，包裹解决 UV 出界
- 纹理单元是采样器与纹理对象之间的卡槽，`glUniform1i` 设置一次长期有效
- 变换按 `proj * view * model` 从右往左作用于顶点；透视投影的 aspect、near、far 要与窗口和场景匹配
- 箱子会自转了，但视角是焊死的——下一章我们给它装上能自由移动的相机和真实的光照

## 动手练习

1. 让箱子同时绕 X 轴与 Y 轴以不同速度旋转。提示：调用两次 `glm::rotate`，轴分别取 (1,0,0) 与 (0,1,0)，角度分别用 `glfwGetTime()` 与它的两倍。
2. 把两张纹理的混合比例改成随时间正弦变化。提示：加一个 `uniform float uMix`，CPU 侧传 `(sin(glfwGetTime()) + 1.0f) / 2.0f`。
3. 沿一条圆形轨道摆放并绘制 10 个小箱子。提示：for 循环里为每个箱子算一个平移矩阵，改 `uModel` 后再次 `glDrawElements`。
