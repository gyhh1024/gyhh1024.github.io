---
category: 编程开发实战
date: 2026-10-20
draft: false
series: opengl
series_order: 1
series_title: OpenGL 图形编程
tags: [OpenGL, 图形API]
title: OpenGL 01 · 窗口与渲染上下文
---

## 本篇你要学会

- 理解 OpenGL 的真实身份：它是一份规范（Specification），而不是一个可以直接下载的库
- 分清核心模式（Core Profile）与立即模式（Immediate Mode），明白现代教程为什么都从核心模式起步
- 完成 GLFW 与 GLAD 的环境搭建，跑通第一个窗口程序
- 掌握渲染循环（Render Loop）的结构：处理输入、清屏、交换缓冲区（Swap Buffers）
- 拿到一份黑屏与链接错误的排查清单，遇到启动问题不再抓瞎

## OpenGL 是一份规范，不是一个库

第一次接触 OpenGL 的人几乎都会问同一个问题："去哪里下载 OpenGL 这个库？"答案是：不去哪里，也下载不到。OpenGL（Open Graphics Library）是 Khronos Group 制定的一套跨平台图形 API 规范，它只规定了"有哪些函数、参数是什么、效果应该是什么"，完全不规定这些函数如何实现。真正干活的是显卡驱动：NVIDIA、AMD、Intel 各自在自己的驱动里实现了这套规范，而且实现细节互不相同。

这带来一个关键后果：`glClear`、`glClearColor` 这类函数并不存在于任何你能直接链接的静态库中。它们的函数指针（Function Pointer）地址在编译时未知，只有程序运行起来、向驱动查询之后才知道。于是就需要两个辅助工具：

- GLFW：轻量级窗口库，负责创建窗口、创建 OpenGL 上下文（Context）、读取键盘鼠标事件。它不负责绘制任何东西。
- GLAD：函数加载器（Loader）。它在运行时向驱动查询当前支持的 OpenGL 版本，把所有 `glXxx` 函数指针一个个填上。没有这一步，调用任何 `glXxx` 都是未定义行为，通常直接崩溃。

分工可以这样记：GLFW 给你一个"能画画的桌面窗口"，GLAD 把"画画的笔"一根根递到你手上，真正画画的是驱动背后的 GPU。

### 核心模式与立即模式

十几年前的 OpenGL 提供过一套开箱即画的接口：在 `glBegin` 与 `glEnd` 之间直接塞顶点坐标就能出图。这套接口叫立即模式（Immediate Mode），背后的实现叫固定管线（Fixed Pipeline）。它简单，但渲染细节被写死在驱动里，GPU 的可编程能力完全用不上。从 OpenGL 3.3 起，规范转向核心模式（Core Profile）：强制使用着色器（Shader）编程，所有顶点数据必须放进显存缓冲，废弃了全部固定管线函数。

现代教程（包括 learnopengl.com）一律从核心模式讲起，本系列也是如此。版本选择上，OpenGL 3.3 是学习资料最丰富、兼容性最好的起点：macOS 最高支持到 4.1，主流核显也能完整支持 3.3。本系列所有版本敏感的内容均以 OpenGL 3.3 核心模式为准。

## 环境搭建：GLFW + GLAD

以 Windows + Visual Studio 2022 为例，推荐用 vcpkg 管理 GLFW；GLAD 则从在线生成服务（gen.glad.sh）生成：语言选 C/C++，版本选 3.3，Profile 选 Core，下载后把 `glad.c` 与 `glad.h` 直接拷进工程目录。Linux 用户用包管理器安装 `libglfw3-dev` 即可。

```bash
# Windows 下用 vcpkg 安装 GLFW，并集成到 CMake 工具链
vcpkg install glfw3:x64-windows
vcpkg integrate install
```

工程里再配一份最小 CMake 文件（假设 glad.c 已放入源码目录）：

```text
cmake_minimum_required(VERSION 3.16)
project(hello_gl)

find_package(glfw3 CONFIG REQUIRED)   # vcpkg 工具链下可直接找到

add_executable(hello_gl main.cpp glad.c)
target_link_libraries(hello_gl PRIVATE glfw)
```

不用 CMake、直接配 Visual Studio 工程的同学注意三件事：头文件目录要包含 `glad.h` 所在文件夹；链接器要加上 `glfw3.lib`；GLFW 库的位数（x64/x86）必须与工程平台一致。

## 第一个窗口：完整代码

下面是一份可以直接编译运行的完整程序：创建一个 800×600 的窗口，背景为深青绿色，按 ESC 退出，拖动窗口大小时画面自动适配。

```cpp
#include <glad/glad.h>   // 注意：glad.h 必须在 glfw3.h 之前包含
#include <GLFW/glfw3.h>
#include <iostream>

// 窗口大小变化时，同步更新视口（Viewport）
void framebuffer_size_callback(GLFWwindow* window, int width, int height) {
    glViewport(0, 0, width, height);
}

void processInput(GLFWwindow* window) {
    if (glfwGetKey(window, GLFW_KEY_ESCAPE) == GLFW_PRESS)
        glfwSetWindowShouldClose(window, true);
}

int main() {
    glfwInit();
    // 明确告诉 GLFW 我们要 OpenGL 3.3 核心模式
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 3);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
#ifdef __APPLE__
    glfwWindowHint(GLFW_OPENGL_FORWARD_COMPAT, GL_TRUE); // macOS 必需
#endif

    GLFWwindow* window = glfwCreateWindow(800, 600, "Hello OpenGL", NULL, NULL);
    if (window == NULL) {
        std::cout << "创建窗口失败\n";
        glfwTerminate();
        return -1;
    }
    glfwMakeContextCurrent(window);
    glfwSetFramebufferSizeCallback(window, framebuffer_size_callback);

    if (!gladLoadGLLoader((GLADloadproc)glfwGetProcAddress)) {
        std::cout << "初始化 GLAD 失败\n";
        return -1;
    }

    // 渲染循环（Render Loop）
    while (!glfwWindowShouldClose(window)) {
        processInput(window);

        glClearColor(0.2f, 0.3f, 0.3f, 1.0f); // 设置清屏颜色
        glClear(GL_COLOR_BUFFER_BIT);         // 执行清屏

        glfwSwapBuffers(window);  // 交换前后缓冲区
        glfwPollEvents();         // 处理键盘鼠标等事件
    }

    glfwTerminate();
    return 0;
}
```

几个关键点值得停留一下：

- include 顺序不能反。`glad.h` 必须出现在 `glfw3.h` 之前，否则后者会包含系统自带的旧版 OpenGL 头，直接编译报错。
- `glfwWindowHint` 必须在 `glfwCreateWindow` 之前调用，它只影响之后创建的窗口。
- `gladLoadGLLoader` 借用 GLFW 的 `glfwGetProcAddress` 填装函数指针，这一行是"所有 gl 函数可以安全调用"的分界线，必须放在任何 `glXxx` 调用之前。

## 渲染循环与缓冲区交换

渲染循环的四步——输入、清屏、绘制（本篇还没画东西）、交换缓冲——会贯穿整个系列。最值得理解的是双缓冲（Double Buffering）：如果程序直接往屏幕正在显示的那块内存上画，用户会看到画了一半的画面，表现为撕裂（Tearing）。GLFW 为每个窗口准备了两块缓冲：程序不停地往后缓冲（Back Buffer）上画，画完一帧再调用 `glfwSwapBuffers` 交换前后缓冲，屏幕永远只显示完整的一帧。

`glfwPollEvents` 负责把操作系统的消息（按键、鼠标移动、窗口拖动）分发出去。没有它，窗口会立刻被系统判定为"无响应"。输入的处理方式有两种：轮询式（如示例里的 `processInput`，每帧主动查询按键状态）和回调式（如 `framebuffer_size_callback`，事件发生时被调用）。连续移动类输入（走跑、飞行）适合轮询，一次性事件（按下、释放、窗口改变）适合回调，两者在后面的相机章节都会用到。

## 常见的坑

- 黑屏一闪而过或窗口创建失败：`glfwWindowHint` 要求 3.3，但驱动最高只支持更低版本，`glfwCreateWindow` 返回 NULL。先去掉版本 hint 试一次，或到显卡官网更新驱动。
- 链接错误 `undefined reference to glClearColor` 或"无法解析的外部符号"：多半是忘了把 `glad.c` 加入编译，或 GLFW 库位数与工程平台不一致（64 位库配了 32 位工程）。
- 一调用任何 `glXxx` 就崩溃：`gladLoadGLLoader` 没有成功执行，或者在它之前就调用了 gl 函数。检查初始化顺序。
- 编译报错找不到类型或宏：`glad.h` 没有放在 `glfw3.h` 之前。
- 窗口能显示但拖动后画面被拉伸或残缺：忘了注册 `framebuffer_size_callback`，视口尺寸没有跟随窗口更新。
- macOS 上提示不支持请求的版本：macOS 必须额外设置 `GLFW_OPENGL_FORWARD_COMPAT`，且核心模式最高 4.1。

## 小结

- OpenGL 是规范，实现在显卡驱动里；GLFW 负责窗口与上下文，GLAD 负责运行时加载函数指针
- 现代开发一律使用核心模式，本系列以 OpenGL 3.3 Core 为基准
- 渲染循环固定为：处理输入、清屏、绘制、交换缓冲、轮询事件
- include 顺序、初始化顺序、库位数是新手三大翻车点
- 下一章我们正式进入渲染管线，画出屏幕上的第一个三角形

## 动手练习

1. 把窗口改成 1280×720，标题换成自己的 ID。提示：改 `glfwCreateWindow` 的前三个参数即可。
2. 让按空格键时背景色在深青绿与暗紫红之间切换。提示：在 `processInput` 里检测 `GLFW_KEY_SPACE`，用一个 bool 记录当前是哪种颜色。
3. 注册 `glfwSetKeyCallback`，把每次按键的键码和动作打印到控制台。提示：回调签名的最后两个参数分别是 `int key` 与 `int action`。
