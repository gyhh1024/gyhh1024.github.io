---
category: 编程开发实战
date: 2026-10-21
draft: false
series: opengl
series_order: 2
series_title: OpenGL 图形编程
tags: [OpenGL, 图形API]
title: OpenGL 02 · 管线与第一个三角形
---

## 本篇你要学会

- 建立渲染管线（Graphics Pipeline）的整体地图，知道一组顶点如何一步步变成屏幕上的像素
- 理解 VBO、VAO、EBO 三个缓冲对象各自存什么、为什么需要绑定流程
- 逐行读懂并写出绘制三角形的完整代码
- 用元素缓冲对象（Element Buffer Object）复用顶点画出矩形
- 分清 glDrawArrays 与 glDrawElements 各适合什么场景

上一章我们拿到了一个能清屏、能响应输入的空窗口，但里面什么都没有。这一章把第一个三角形画出来——这是图形编程界的 Hello World。

## 渲染管线六阶段导览

OpenGL 把"一组顶点"变成"屏幕上的像素"的过程拆成一条流水线，称为渲染管线（Graphics Pipeline）。先用一张示意图建立全局感（方括号内为可选阶段）：

```text
顶点数据（显存中的 VBO）
   |
   v
(1) 顶点着色器 Vertex Shader      必写：把每个顶点变换到裁剪空间
   |
   v
(2) 图元装配 Primitive Assembly   把顶点组装成点、线、三角形
   |
   v
[3] 几何着色器 Geometry Shader    可选：增删顶点、生成新图元
   |
   v
(4) 光栅化 Rasterization          把图元离散成片元，插值顶点属性
   |
   v
(5) 片元着色器 Fragment Shader    必写：决定每个片元的颜色
   |
   v
(6) 测试与混合 Tests & Blending   深度测试、模板测试、透明混合
   |
   v
  屏幕
```

先解释三个术语。着色器（Shader）是运行在 GPU 上的小程序，用 GLSL 编写；片元（Fragment）是"候选像素"——光栅化把三角形切成了多少个片元，它就可能变成多少个像素；裁剪空间（Clip Space）是顶点着色器输出的坐标系，坐标除以 w 后得到 NDC（标准化设备坐标），x、y、z 的有效范围是 $[-1, 1]$，超出范围的部分会被裁掉。

六个阶段里，只有顶点着色器和片元着色器必须自己写，其余阶段驱动已经实现好。直观感受一下流程：CPU 把顶点数组上传到显存；顶点着色器给每个顶点算位置；装配阶段把三个一组的顶点连成三角形；光栅化数出三角形盖住了哪些像素；片元着色器给每个像素算颜色；最后做深度过滤和透明混合写入屏幕。

## VBO、VAO 与 EBO

核心模式下，顶点数据必须放进 GPU 显存，这由三个对象协作完成：

- 顶点缓冲对象（Vertex Buffer Object，VBO）：一块显存，存原始顶点数据（位置、颜色、纹理坐标等可交错存放）。
- 顶点数组对象（Vertex Array Object，VAO）：一份"读取说明书"，记录从 VBO 里怎么解析每个顶点属性——0 号属性是 3 个 float 的位置、步长多大、偏移多少。
- 元素缓冲对象（Element Buffer Object，EBO，也叫索引缓冲）：存顶点的下标，让多个图元复用同一批顶点。

打个比方：VBO 是一车砖，VAO 是说明书（这堆砖按什么格式读），EBO 是图纸（取哪几块砖拼成墙）。之所以需要说明书式的 VAO，是因为一个顶点可能带七八种属性，GPU 必须被告知精确的解析格式，而 OpenGL 把这个"告知"设计成状态机：先把某个 VBO 绑定到 `GL_ARRAY_BUFFER`，再用 `glVertexAttribPointer` 把解析方式写进"当前绑定的 VAO"。

标准绑定流程：生成并绑定 VAO，生成并绑定 VBO，上传数据，描述属性并启用，最后（可选）绑定 EBO 并上传索引。顺序很重要：属性描述必须写在 VAO 的绑定期间，EBO 的绑定同样会被记录进当前 VAO。

## 画出第一个三角形：完整代码逐行讲解

先看两份最简单的着色器（GLSL 语法下一章细讲，这里先照抄，两段源码各自存成一个字符串变量）：

```glsl
// ---------- 顶点着色器 vertex.glsl ----------
#version 330 core
layout (location = 0) in vec3 aPos;   // 0 号属性：顶点位置
void main() {
    gl_Position = vec4(aPos, 1.0);    // 输出裁剪空间坐标
}

// ---------- 片元着色器 fragment.glsl ----------
#version 330 core
out vec4 FragColor;                   // 片元着色器的输出就是颜色
void main() {
    FragColor = vec4(1.0, 0.5, 0.2, 1.0); // 橙色
}
```

下面是主程序的完整骨架，渲染循环沿用上一章的窗口代码：

```cpp
// ---- 初始化：编译并链接着色器（错误检查下一章补全）----
GLuint vertexShader = glCreateShader(GL_VERTEX_SHADER);
glShaderSource(vertexShader, 1, &vertexShaderSource, NULL);
glCompileShader(vertexShader);
GLuint fragmentShader = glCreateShader(GL_FRAGMENT_SHADER);
glShaderSource(fragmentShader, 1, &fragmentShaderSource, NULL);
glCompileShader(fragmentShader);
GLuint shaderProgram = glCreateProgram();
glAttachShader(shaderProgram, vertexShader);
glAttachShader(shaderProgram, fragmentShader);
glLinkProgram(shaderProgram);
glDeleteShader(vertexShader);   // 链接进程序后即可删除
glDeleteShader(fragmentShader);

// ---- 顶点数据与缓冲设置 ----
float vertices[] = {
    -0.5f, -0.5f, 0.0f,   // 左下
     0.5f, -0.5f, 0.0f,   // 右下
     0.0f,  0.5f, 0.0f    // 顶上
};
GLuint vao, vbo;
glGenVertexArrays(1, &vao);
glGenBuffers(1, &vbo);
glBindVertexArray(vao);                 // 先绑 VAO，之后的配置都会记录进它
glBindBuffer(GL_ARRAY_BUFFER, vbo);     // 再绑 VBO
glBufferData(GL_ARRAY_BUFFER, sizeof(vertices), vertices, GL_STATIC_DRAW);
// 描述 0 号属性：3 个 float、不归一化、步长 12 字节、偏移 0 字节
glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 3 * sizeof(float), (void*)0);
glEnableVertexAttribArray(0);
glBindVertexArray(0);                   // 配置完毕，解绑

// ---- 渲染循环里 ----
while (!glfwWindowShouldClose(window)) {
    processInput(window);
    glClearColor(0.2f, 0.3f, 0.3f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT);

    glUseProgram(shaderProgram);
    glBindVertexArray(vao);
    glDrawArrays(GL_TRIANGLES, 0, 3);   // 从 0 号顶点开始画 3 个

    glfwSwapBuffers(window);
    glfwPollEvents();
}
```

逐行拆解几个关键调用：

- `glBufferData(目标, 字节数, 数据指针, 用法)`：第三个参数是字节数而不是顶点个数，忘乘 `sizeof(float)` 是高频错误。`GL_STATIC_DRAW` 提示驱动"这份数据几乎不变、常被读取"，驱动会据此决定放在哪块显存。
- `glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, stride, offset)`：依次是属性位置、分量个数、数据类型、是否归一化、步长（相邻两个顶点的字节距离）、属性在顶点内的字节偏移。本例只有位置一种属性，步长正好等于 `3 * sizeof(float)`。
- `glDrawArrays(GL_TRIANGLES, 0, 3)`：从缓冲区第 0 个顶点起，按顺序取 3 个顶点组成一个三角形。`GL_TRIANGLES` 表示每 3 个顶点独立成一个三角形。

## 用索引缓冲画矩形

矩形由两个三角形拼成，四个角其实只有 4 个不同的顶点。用 EBO 可以只存 4 个顶点、再用 6 个下标描述两个三角形：

```cpp
float vertices[] = {
     0.5f,  0.5f, 0.0f,   // 右上
     0.5f, -0.5f, 0.0f,   // 右下
    -0.5f, -0.5f, 0.0f,   // 左下
    -0.5f,  0.5f, 0.0f    // 左上
};
GLuint indices[] = {          // 下标从 0 开始
    0, 1, 3,                  // 第一个三角形：右上、右下、左上
    1, 2, 3                   // 第二个三角形：右下、左下、左上
};
GLuint ebo;
glGenBuffers(1, &ebo);
glBindVertexArray(vao);       // EBO 必须在 VAO 绑定期间关联进来
glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
glBufferData(GL_ELEMENT_ARRAY_BUFFER, sizeof(indices), indices, GL_STATIC_DRAW);
glBindVertexArray(0);

// 渲染循环里把绘制语句换成：
glDrawElements(GL_TRIANGLES, 6, GL_UNSIGNED_INT, 0);
```

模型越复杂，索引的节省越可观：一个立方体只需 8 个顶点配 36 个下标；精细模型动辄几十万顶点，复用率极高。

### glDrawArrays vs glDrawElements

| 对比项 | glDrawArrays | glDrawElements |
| --- | --- | --- |
| 取顶点方式 | 按顺序取连续 N 个 | 按 EBO 里的下标取 |
| 是否需要 EBO | 不需要 | 需要 |
| 适合场景 | 顶点无重复的简单数据 | 顶点被多个三角形共享 |
| 下标含义 | 起始顶点下标与顶点个数 | 下标个数与下标类型 |

经验法则：自己手写的小几何体（三角形、矩形、立方体）用 EBO 更省心；从模型文件加载的网格两种都常见，取决于导出工具生成的是展开数据还是索引数据。

## 常见的坑

- 画面全黑：渲染循环里忘了 `glBindVertexArray(vao)`，或属性配置写在了 VAO 解绑之后（配置没被记录进任何 VAO）。另外确认着色器编译成功——编译失败时 OpenGL 不会报错中断，只会静默输出黑色。
- 画出破碎扭曲的图形：步长或偏移算错，比如顶点实际是 6 个 float（位置加颜色）交错，步长却写成 `3 * sizeof(float)`。
- 只有部分顶点生效：`glBufferData` 的 size 参数忘乘 `sizeof(float)`，显存里只存下了前几个字节。
- 调用 `glVertexAttribPointer` 后绘制无效：没有先绑定 VBO，解析描述指向了空缓冲。
- 窗口拉伸后三角形比例变形：结合上一章的视口回调解决，更彻底的方案是第四章的投影矩阵。

## 小结

- 管线六阶段：顶点着色器、图元装配、（几何着色器）、光栅化、片元着色器、测试与混合；头尾两个着色器必须手写
- VBO 存数据、VAO 存解析方式、EBO 存下标；配置属性前先绑 VAO，配置时 VBO 必须在绑
- `glBufferData` 传字节数；`glDrawArrays` 顺序取顶点，`glDrawElements` 按索引取顶点
- NDC 的有效范围是 $[-1, 1]$，屏幕中心是原点，左下角对应 $(-1, -1)$
- 下一章我们把这对接线员一样的着色器换成真正的主角——可编程的 GLSL，并补上一直欠着的错误检查

## 动手练习

1. 把矩形改成两个独立三角形（6 个顶点）用 `glDrawArrays` 画出来，再对比 EBO 版本的数据量。提示：顶点数组扩到 18 个 float，注意有两对顶点是重复的。
2. 用 `GL_TRIANGLE_STRIP` 模式配合 4 个顶点画出同一个矩形。提示：只改绘制函数第一个参数和下标数组，体会条带模式如何复用公共边。
3. 给每个顶点额外加一个颜色属性，让三角形呈现三色渐变。提示：位置与颜色交错存放，用 0 号和 1 号两个属性分别解析；片元着色器怎么接住它，正是下一章开篇的内容。
