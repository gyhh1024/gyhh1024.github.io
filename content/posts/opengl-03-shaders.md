---
category: 编程开发实战
date: 2026-10-22
draft: false
series: opengl
series_order: 3
series_title: OpenGL 图形编程
tags: [OpenGL, 图形API]
title: OpenGL 03 · GLSL 着色器
---

## 本篇你要学会

- 掌握 GLSL（OpenGL Shading Language）的类型与语法，能看懂任何一份着色器
- 用 in/out 在管线阶段之间传递数据，用 uniform 从 CPU 侧传入常量
- 建立编译链接的标准错误检查流程，告别"静默黑屏"
- 封装一个可复用的 Shader 类，本系列后续章节都基于它
- 完成两个练习项目：颜色随时间流动、顶点颜色插值

上一章我们照抄了两个着色器把三角形画了出来，编译错误检查也被刻意省略了。这一章把着色器彻底讲透：数据怎么流、错误怎么查、代码怎么复用。

## GLSL 语法速览

GLSL 是专为 GPU 设计的类 C 语言，最鲜明的特点是"为向量而生"：

- 基础类型：`float`、`int`、`bool`。类型要求严格，浮点字面量必须带小数点，`1.0` 不能写成 `1`。
- 向量：`vec2`、`vec3`、`vec4`（float 向量）、`ivec3`（int 向量）等。构造很灵活：`vec3(1.0)` 把 1.0 填满三个分量，`vec4(v3, 1.0)` 在 vec3 后面补一个分量。
- 矩阵：`mat3`、`mat4`，第四章空间变换的主角。
- 分量重组（Swizzling）：`v.xyz`、`v.rgb`、`pos.xz` 都合法，`color.bgr` 甚至能交换分量。
- 常用内建函数：`normalize`（归一化）、`dot`（点积）、`cross`（叉积）、`mix`（线性插值）、`clamp`（截断）、`sin`、`pow` 等，全部按分量逐元素执行。

### 数据怎么流：in、out 与 uniform

GLSL 用三个关键字管理数据流动：

- `in`：数据流入当前着色器。顶点着色器的 `in` 对应上一章 `glVertexAttribPointer` 注册的顶点属性；片元着色器的 `in` 接收上一阶段传来的插值结果。
- `out`：数据流出当前着色器。顶点着色器的 `out` 与片元着色器里同名同类型的 `in` 自动配对链接。
- `uniform`：全局常量，在一次绘制调用（Draw Call）期间对所有顶点和片元都相同，由 CPU 在绘制前设置。

```glsl
// ---------- 顶点着色器 ----------
#version 330 core
layout (location = 0) in vec3 aPos;    // 顶点属性，来自 VAO
layout (location = 1) in vec3 aColor;
out vec3 vColor;                       // 传给下一阶段
void main() {
    vColor = aColor;
    gl_Position = vec4(aPos, 1.0);
}

// ---------- 片元着色器 ----------
#version 330 core
in vec3 vColor;                        // 与上面的 out 同名同类型，自动衔接
out vec4 FragColor;
void main() {
    FragColor = vec4(vColor, 1.0);
}
```

这里有一个重要的直观概念：光栅化阶段会对顶点的 `out` 值做插值（Interpolation），三角形三个顶点颜色不同时，中间每个片元拿到的都是平滑过渡的混合色。第五章光照里传给片元的法线与世界坐标，也是靠同一机制插值出来的。

`uniform` 则完全不同：它不经过管线，CPU 先用 `glGetUniformLocation(program, "名字")` 拿到位置，再用 `glUniform1f`、`glUniform3f`、`glUniformMatrix4fv` 等函数写入。名字必须与着色器里的声明一致，查不到时返回 -1。

## 编译与链接：必须检查错误

着色器编译失败时，OpenGL 不抛异常、不打印任何信息，只是默默失败，然后画面全黑。所以错误检查不是可选项，而是标准流程：编译后用 `glGetShaderiv` 查询 `GL_COMPILE_STATUS`，失败时用 `glGetShaderInfoLog` 读出驱动给出的日志；程序链接后用 `glGetProgramiv` 查询 `GL_LINK_STATUS`，用 `glGetProgramInfoLog` 读取链接日志。整套流程固定不变，最适合封装起来。

## Shader 类封装

把"读文件、编译、检查、链接、use、设置 uniform"封装成一个类，整个系列复用：

```cpp
// Shader.h：可复用的着色器封装（OpenGL 3.3）
#include <glad/glad.h>
#include <glm/glm.hpp>
#include <fstream>
#include <sstream>
#include <iostream>
#include <string>

class Shader {
public:
    GLuint id;   // 着色器程序句柄

    Shader(const std::string& vsPath, const std::string& fsPath) {
        std::string vsCode = readFile(vsPath), fsCode = readFile(fsPath);
        const char* v = vsCode.c_str();
        const char* f = fsCode.c_str();

        GLuint vs = glCreateShader(GL_VERTEX_SHADER);    // 编译顶点着色器
        glShaderSource(vs, 1, &v, NULL);
        glCompileShader(vs);
        checkCompile(vs, "VERTEX");

        GLuint fs = glCreateShader(GL_FRAGMENT_SHADER);  // 编译片元着色器
        glShaderSource(fs, 1, &f, NULL);
        glCompileShader(fs);
        checkCompile(fs, "FRAGMENT");

        id = glCreateProgram();                          // 链接成程序
        glAttachShader(id, vs);
        glAttachShader(id, fs);
        glLinkProgram(id);
        checkLink(id);
        glDeleteShader(vs);   // 链接后着色器对象即可删除
        glDeleteShader(fs);
    }

    void use() { glUseProgram(id); }

    void setFloat(const std::string& name, float value) const {
        glUniform1f(glGetUniformLocation(id, name.c_str()), value);
    }
    void setInt(const std::string& name, int value) const {
        glUniform1i(glGetUniformLocation(id, name.c_str()), value);
    }
    void setVec3(const std::string& name, const glm::vec3& value) const {
        glUniform3f(glGetUniformLocation(id, name.c_str()), value.x, value.y, value.z);
    }
    void setMat4(const std::string& name, const glm::mat4& value) const { // 第四章用到
        glUniformMatrix4fv(glGetUniformLocation(id, name.c_str()), 1, GL_FALSE, &value[0][0]);
    }

private:
    static std::string readFile(const std::string& path) {
        std::ifstream file(path);
        if (!file.is_open()) std::cout << "无法打开着色器文件: " << path << "\n";
        std::stringstream ss;
        ss << file.rdbuf();
        return ss.str();
    }
    static void checkCompile(GLuint shader, const std::string& type) {
        GLint ok; glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
        if (!ok) {
            char log[1024];
            glGetShaderInfoLog(shader, 1024, NULL, log);
            std::cout << "[" << type << "] 编译失败:\n" << log << "\n";
        }
    }
    static void checkLink(GLuint program) {
        GLint ok; glGetProgramiv(program, GL_LINK_STATUS, &ok);
        if (!ok) {
            char log[1024];
            glGetProgramInfoLog(program, 1024, NULL, log);
            std::cout << "程序链接失败:\n" << log << "\n";
        }
    }
};
```

使用时只需三步：构造时传两个文件路径、渲染循环里 `shader.use()`、之后随时 `shader.setFloat("uTime", t)`。`setMat4` 依赖 GLM 数学库，我们下一章正式引入，这里先备好接口。

## 练习项目一：颜色随时间流动

让颜色动起来的关键是把时间传给 GPU。片元着色器声明 `uniform float uTime`，用正弦函数把时间映射到 0 到 1 之间：

```glsl
#version 330 core
out vec4 FragColor;
uniform float uTime;   // CPU 每帧传入的秒数

void main() {
    float green = (sin(uTime) + 1.0) / 2.0;    // [-1,1] 映射到 [0,1]
    FragColor = vec4(0.2, green, 0.4, 1.0);
}
```

渲染循环里，在绘制前加两行：

```cpp
shader.use();
shader.setFloat("uTime", (float)glfwGetTime());  // 程序启动至今的秒数
glBindVertexArray(vao);
glDrawArrays(GL_TRIANGLES, 0, 3);
```

运行后三角形会以约 6.28 秒为周期呼吸式变色。所有"随时间变化的动画"本质都是这一个套路：CPU 传时间或状态，GPU 用数学函数算出颜色或位置。

## 练习项目二：顶点颜色插值

把上一章练习里"位置加颜色交错"的数据真正接通。顶点着色器把颜色 `out` 出去（见本篇开头的示例），片元着色器收到的已经是插值后的颜色，直接输出即可。核心工作在 CPU 侧的顶点布局：

```cpp
float vertices[] = {          // 位置 3 个 float + 颜色 3 个 float 交错
    -0.5f, -0.5f, 0.0f,  1.0f, 0.0f, 0.0f,   // 左下，红
     0.5f, -0.5f, 0.0f,  0.0f, 1.0f, 0.0f,   // 右下，绿
     0.0f,  0.5f, 0.0f,  0.0f, 0.0f, 1.0f    // 顶上，蓝
};
// 步长 6 个 float；0 号属性（位置）偏移 0，1 号属性（颜色）偏移 3 个 float
glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 6 * sizeof(float), (void*)0);
glEnableVertexAttribArray(0);
glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, 6 * sizeof(float), (void*)(3 * sizeof(float)));
glEnableVertexAttribArray(1);
```

三个顶点三种颜色，中间是天然渐变——这正是光栅化插值最直观的展示，也是所有渐变效果的底层原理。

## 常见的坑

- uniform 位置查出来是 -1：名字拼写不一致，或者这个 uniform 在着色器里没有被实际使用而被编译器优化掉了——被优化掉的 uniform 设置无效但不报错。
- 顶点的 out 与片元的 in 名称或类型对不上：轻则链接报错，重则（部分驱动上）读到未定义值。两边同名同类型是硬要求。
- 忘调 `glUseProgram` 就设置 uniform：`glUniform` 系列作用在"当前使用的程序"上，不 use 就等于对着空气写。
- `#version` 声明缺失或不在第一行：驱动会按极老的版本编译，`layout` 语法直接报错。它必须是源码的第一行，前面连空行都不能有。
- 着色器文件读不开：程序的工作目录常常不是源码目录（IDE 里尤其如此），`readFile` 返回空字符串，编译报错让人一头雾水——所以 Shader 类里必须检查 `ifstream` 的状态。

## 小结

- GLSL 为向量而生：vec 类型、swizzling 和逐元素内建函数是它的日常
- in/out 构成管线内部的数据流，光栅化会自动插值；uniform 是 CPU 到 GPU 的常量通道
- 编译链接必须查询 `GL_COMPILE_STATUS` 与 `GL_LINK_STATUS`，否则失败是静默的
- Shader 类把脏活封装掉，后续所有章节的着色器都由它管理
- uniform 动画与顶点插值两个项目，是后面贴图和光照效果的直接地基；下一章我们引入纹理与矩阵变换，让三角形"站"进三维空间

## 动手练习

1. 让三个颜色通道以不同速度呼吸，做出彩虹循环。提示：给 `sin(uTime)` 分别加上不同的相位偏移。
2. 用键盘上下键调节红色与蓝色的混合比例。提示：`mix(colorA, colorB, t)` 的第三个参数就是 uniform，用 `glfwGetKey` 改一个 float。
3. 给 Shader 类补一个 `setVec3(const std::string&, float, float, float)` 重载。提示：照着现有 `setVec3` 写，内部调用 `glUniform3f`。
