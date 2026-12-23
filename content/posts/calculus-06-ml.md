---
category: 数学基础
date: 2026-11-22
draft: false
series: calculus
series_order: 6
series_title: 微积分基础
tags: [微积分, 数学基础]
title: 微积分 06 · 在机器学习中的应用
---

## 本篇你要学会

- 从最小二乘推出线性回归（Linear Regression）的损失函数，并写出它的梯度
- 手算一次梯度下降（Gradient Descent）迭代，理解更新公式
- 把反向传播（Backpropagation）看成链式法则，推导两层网络的梯度
- 解释学习率（Learning Rate）对收敛的影响
- 从微积分角度理解归一化（Normalization）与动量（Momentum）的作用

### 从一条直线开始

上一章我们把梯度、Hessian 和链式法则摆上了桌面；这一章用它们把机器学习里最基础的两个算法算一遍。机器学习（Machine Learning）的训练过程，说到底就是不断调整参数，让某个损失函数（Loss Function）变小，而“往哪调”的依据正是导数。

最简单的模型是线性回归：给定 $n$ 组样本 $(x_i,y_i)$，假设预测值为

$$ \hat y_i=wx_i+b $$

其中 $w$ 是权重（Weight），$b$ 是偏置（Bias）。目标是在所有样本上让 $\hat y_i$ 尽量接近 $y_i$。接下来要回答两件事：用什么标准衡量“接近”，以及怎样找到最好的 $w,b$。

### 损失函数：为什么是平方误差

先看单条样本。假设 $y_i=wx_i+b+\varepsilon_i$，噪声 $\varepsilon_i$ 独立且服从正态分布 $\mathcal N(0,\sigma^2)$，那么观测到 $y_i$ 的似然是

$$ p(y_i)=\frac{1}{\sqrt{2\pi}\sigma}\exp\left(-\frac{(y_i-wx_i-b)^2}{2\sigma^2}\right) $$

整份数据的似然是各项的乘积。取对数后乘积变成求和：

$$ \ln L=\text{const}-\frac{1}{2\sigma^2}\sum_{i=1}^{n}(wx_i+b-y_i)^2 $$

最大化似然等价于最小化平方和。这就是最小二乘法（Least Squares）的统计来源。实际中常用平均平方误差（Mean Squared Error，MSE）：

$$ L(w,b)=\frac{1}{2n}\sum_{i=1}^{n}(wx_i+b-y_i)^2 $$

乘 $1/2$ 是为了求导时消掉平方带来的 $2$，乘 $1/n$ 是为了取平均；它们只改变损失的数值尺度，不改变最优解，也会被学习率吸收。

用链式法则对 $w$ 求偏导：记 $e_i=wx_i+b-y_i$，先对 $\hat y_i$ 求导得 $e_i$，再乘 $\hat y_i$ 对 $w$ 的导数 $x_i$；对 $b$ 求导则乘 $1$。于是

$$ \frac{\partial L}{\partial w}=\frac{1}{n}\sum_{i=1}^{n}e_i x_i,\qquad \frac{\partial L}{\partial b}=\frac{1}{n}\sum_{i=1}^{n}e_i $$

从上一章的角度看，这个损失还是凸函数。它的 Hessian 是

$$ H=\begin{pmatrix}\frac{1}{n}\sum x_i^2&\bar x\\ \bar x&1\end{pmatrix},\qquad \det H=\frac{1}{n}\sum(x_i-\bar x)^2\ge 0 $$

其中 $\bar x$ 是样本均值。只要 $x_i$ 不全相同，$\det H>0$ 且左上角元素为正，Hessian 正定，$L$ 严格凸，驻点就是全局最小值点。这正是 Hessian 判别在优化里的用途。

### 梯度下降与一次手算

梯度下降从某个初始值出发，反复沿负梯度方向走一小步：

$$ w\leftarrow w-\eta\frac{\partial L}{\partial w},\qquad b\leftarrow b-\eta\frac{\partial L}{\partial b} $$

其中 $\eta>0$ 是学习率。用数据集 $(1,3)$、$(2,5)$、$(3,7)$，从 $w=0$、$b=0$、$\eta=0.1$ 开始。第一步：

- 三个预测值都是 $0$，误差 $e_i$ 依次为 $-3,-5,-7$；
- $\frac{\partial L}{\partial w}=\frac{1}{3}(-3\cdot1-5\cdot2-7\cdot3)=-\frac{34}{3}\approx-11.3333$；
- $\frac{\partial L}{\partial b}=\frac{1}{3}(-3-5-7)=-5$；
- 更新得 $w=0-0.1\times(-11.3333)=1.1333$，$b=0.5$。

损失从 $13.8333$ 降到 $2.7443$。继续迭代的数值如下：

| 步数 | $w$ | $b$ | $L$ |
| --- | --- | --- | --- |
| 0 | 0.0000 | 0.0000 | 13.8333 |
| 1 | 1.1333 | 0.5000 | 2.7443 |
| 2 | 1.6378 | 0.7233 | 0.5448 |
| 3 | 1.8621 | 0.8234 | 0.1086 |

数据其实来自 $y=2x+1$，最优解是 $w=2$、$b=1$，损失为零；迭代正在一步步靠近它。下面的程序复现了这张表：

```python
# 线性回归 + 梯度下降：数据来自 y = 2x + 1
xs, ys = [1.0, 2.0, 3.0], [3.0, 5.0, 7.0]

def loss(w, b):
    return sum((w * x + b - y) ** 2 for x, y in zip(xs, ys)) / (2 * len(xs))

w, b, lr = 0.0, 0.0, 0.1
for step in range(4):
    gw = sum((w * x + b - y) * x for x, y in zip(xs, ys)) / len(xs)
    gb = sum((w * x + b - y) for x, y in zip(xs, ys)) / len(xs)
    print(f"step {step}: w={w:.4f} b={b:.4f} loss={loss(w, b):.4f}")
    w -= lr * gw
    b -= lr * gb
```

### 反向传播：链式法则的流水线

线性回归只有一个线性层，梯度可以直接写出来。神经网络一层套一层，手动展开会很乱，但求导法则始终是同一条链式法则。看一个两层网络：输入 $x$ 经过隐藏层得到 $h$，再经过输出层得到 $\hat y$，

$$ z_1=w_1x+b_1,\qquad h=\sigma(z_1)=\frac{1}{1+e^{-z_1}},\qquad \hat y=w_2h+b_2 $$

损失取 $L=\frac{1}{2}(\hat y-y)^2$。从输出往输入算，每经过一个节点就乘上它的局部导数：

$$ \frac{\partial L}{\partial \hat y}=\hat y-y $$

$$ \frac{\partial L}{\partial w_2}=(\hat y-y)h,\qquad \frac{\partial L}{\partial b_2}=\hat y-y $$

$$ \frac{\partial L}{\partial h}=(\hat y-y)w_2 $$

$$ \frac{\partial L}{\partial z_1}=(\hat y-y)w_2\,\sigma'(z_1),\qquad \sigma'(z_1)=h(1-h) $$

$$ \frac{\partial L}{\partial w_1}=(\hat y-y)w_2h(1-h)x,\qquad \frac{\partial L}{\partial b_1}=(\hat y-y)w_2h(1-h) $$

反向传播（Backpropagation）不是新的数学，而是链式法则在计算图（Computation Graph）上的执行顺序：前向时保存每层的中间值，反向时从输出往输入逐个节点乘上局部导数，共享的子表达式只算一次。

代入具体数值：取 $x=1$、$y=1$、$w_1=0.5$、$b_1=0$、$w_2=0.8$、$b_2=0$，则 $z_1=0.5$，$h\approx0.622459$，$\hat y\approx0.497967$，损失约 $0.126018$。反向计算给出

$$ \frac{\partial L}{\partial w_2}\approx-0.312495,\quad \frac{\partial L}{\partial b_2}\approx-0.502033,\quad \frac{\partial L}{\partial w_1}=\frac{\partial L}{\partial b_1}\approx-0.094384 $$

这些梯度都是负的，所以梯度下降会增大这些参数，把 $\hat y$ 往 $y=1$ 推。下面的程序把反向结果和数值差分做个对照：

```python
import math

def sigmoid(z):
    return 1 / (1 + math.exp(-z))

x, y = 1.0, 1.0
w1, b1, w2, b2 = 0.5, 0.0, 0.8, 0.0

# 前向：保留中间值供反向使用
z1 = w1 * x + b1
h = sigmoid(z1)
yhat = w2 * h + b2
loss = 0.5 * (yhat - y) ** 2

# 反向：从输出层往输入层走
d_yhat = yhat - y
d_w2 = d_yhat * h
d_b2 = d_yhat
d_h = d_yhat * w2
d_z1 = d_h * h * (1 - h)        # sigmoid 的导数
d_w1 = d_z1 * x
d_b1 = d_z1

print(f"loss={loss:.6f}")
print(f"dL/dw2={d_w2:.6f}  dL/db2={d_b2:.6f}")
print(f"dL/dw1={d_w1:.6f}  dL/db1={d_b1:.6f}")

# 中心差分核对 dL/dw1
eps = 1e-6
def L(w1_):
    return 0.5 * (w2 * sigmoid(w1_ * x + b1) + b2 - y) ** 2
print(f"numeric dL/dw1={(L(w1 + eps) - L(w1 - eps)) / (2 * eps):.6f}")
```

### 学习率与收敛

学习率决定每一步走多远，它和损失面的弯曲程度必须匹配。先看最简单的一维二次函数

$$ f(w)=\frac{1}{2}aw^2,\qquad w_{t+1}=w_t-\eta a w_t=(1-\eta a)w_t $$

迭代 $t$ 步后 $w_t=(1-\eta a)^tw_0$。要让误差趋于零，必须有 $|1-\eta a|<1$，即

$$ 0<\eta<\frac{2}{a} $$

当 $\eta=1/a$ 时一步到位；$\eta$ 很小时收敛很慢；$\eta>2/a$ 时 $|1-\eta a|>1$，数值震荡发散；$\eta=2/a$ 时永远在正负之间跳。对一般的平滑凸函数，把 $a$ 换成二阶导数（曲率）的上界 $L$，就得到过大的学习率会发散、过小的学习率会慢的直觉。

对线性回归，只有一个特征时二阶导数 $a=\frac{1}{n}\sum x_i^2$（$x$ 已中心化）。如果特征整体放大 $10$ 倍，$a$ 会放大 $100$ 倍，允许的学习率上限就缩小 $100$ 倍。这解释了为什么特征尺度会直接拖慢训练。下面的代码在 $f(w)=2w^2$ 上验证三种学习率：

```python
# 在 f(w) = 2w^2 上观察学习率的影响
# 梯度为 4w，收敛条件是 0 < lr < 0.5
for lr in [0.1, 0.45, 0.55]:
    w = 1.0
    for _ in range(20):
        w = w - lr * 4 * w
    print(f"lr={lr}: after 20 steps w={w:.6f}")
```

运行结果是 $0.000037$、$0.011529$、$38.337600$：小的学习率走得慢，接近上限的学习率来回震荡但仍在收敛，超过上限的直接发散。

### 归一化与动量的微积分视角

**归一化**处理的是不同方向曲率悬殊的问题。考虑

$$ f(x,y)=x^2+100y^2 $$

它的等高线是一族狭长的椭圆，Hessian 为 $\operatorname{diag}(2,200)$，条件数（Condition Number）是 $100$。在点 $(1,1)$ 处梯度是 $(2,200)$，几乎全指向 $y$ 方向；为了保证 $y$ 方向不发散，学习率必须小于 $2/200=0.01$，可这样一来 $x$ 方向每步只缩小约 $2\%$，非常慢。把 $y$ 缩放为 $y'=10y$ 后，函数变成 $x^2+y'^2$，两个方向曲率都是 $2$，学习率可以放大到接近 $1$，几十步就收敛。几何上，归一化把细长的椭圆等高线拉成接近圆形，使梯度更直接地指向最小值；数学上，它相当于一个对角预条件（Preconditioning），降低了 Hessian 的条件数。神经网络中常用特征标准化（Standardization）或 BatchNorm、LayerNorm 这类方法让各层激活值的尺度保持稳定；它们为何有效仍有讨论，但实践上通常能让训练对学习率不那么敏感。

**动量**处理的是梯度方向来回变化的问题。它把当前梯度与历史梯度做指数加权平均：

$$ v_t=\beta v_{t-1}+g_t,\qquad \theta_t=\theta_{t-1}-\eta v_t $$

其中 $g_t$ 是当前梯度，$\beta\in[0,1)$ 是动量系数，常见取值为 $0.9$。展开递推式可见 $v_t=\sum_{k=0}^{t}\beta^k g_{t-k}$，越久远的梯度权重越小。若梯度长期指向同一方向，$v$ 会累积到 $g/(1-\beta)$，有效步长变为 $\eta/(1-\beta)$；若梯度在某方向正负交替，历史项相互抵消，震荡被压低。因此在狭长山谷里，动量抑制横穿山谷的来回晃动，同时沿谷底方向加速，这就是“惯性”的直觉。下面的代码比较有无动量的表现：

```python
# 狭长山谷 f(x, y) = x^2 + 100y^2 上比较有无动量
def run(use_momentum, lr=0.009, beta=0.9, steps=200):
    x, y = 1.0, 1.0
    vx = vy = 0.0
    for _ in range(steps):
        gx, gy = 2 * x, 200 * y
        if use_momentum:
            vx = beta * vx + gx        # 速度累积历史梯度
            vy = beta * vy + gy
            x -= lr * vx
            y -= lr * vy
        else:
            x -= lr * gx
            y -= lr * gy
    return x, y, x * x + 100 * y * y

for flag in (False, True):
    x, y, f = run(flag)
    print(f"momentum={flag}: x={x:.6f} y={y:.6f} f={f:.3e}")
```

用 $\eta=0.009$ 跑 $200$ 步，没有动量时 $x$ 只降到 $0.0264$，函数值约 $7.0\times10^{-4}$；加入动量后 $x$ 降到约 $2.8\times10^{-5}$，函数值约 $1.1\times10^{-7}$。这说明动量在平坦方向上的加速效果，与前面的“有效步长放大”分析一致。

### 常见的坑

1. **损失公式与梯度公式对不上。** 损失里带 $1/(2n)$，更新时却用平方和求梯度，相当于学习率被放大了 $2n$ 倍。推导时把系数一路带着写，回过头检查一遍。
2. **反向传播漏乘局部导数。** 例如写 $\frac{\partial L}{\partial w_1}$ 时漏掉 $w_2$ 或 $\sigma'(z_1)$。手推后一定用数值梯度检验：对某个参数做中心差分，看是否与解析值一致。
3. **学习率设置不当。** 过大表现为损失震荡、骤增甚至出现 `nan`；过小表现为损失几乎不动。先固定一个小学习率确认能稳定下降，再在数量级上调整，并观察损失曲线。
4. **打开动量却不调学习率。** 动量的有效步长约为 $\eta/(1-\beta)$，$\beta=0.9$ 时相当于放大约 $10$ 倍；直接把学习率沿用过来，容易一下子冲过最优点。
5. **特征归一化的统计量用错。** 均值、标准差应当只在训练集上计算，再用于验证集和测试集；如果各批数据各自归一化，训练和推理的输入分布会不一致。
6. **损失不降就断定模型不行。** 先做梯度检查、再查学习率和数据预处理；很多“模型不收敛”其实是实现或步长问题。

### 小结

- 线性回归的平方误差损失来自最小二乘与高斯噪声下的极大似然，$1/(2n)$ 只是为了求导方便和取平均。
- 梯度下降沿负梯度更新；对 $f(w)=\frac{1}{2}aw^2$，学习率必须满足 $0<\eta<2/a$。
- 反向传播就是链式法则在计算图上的系统执行，核心是复用中间导数，并可用数值梯度核验。
- Hessian 的条件数决定优化难度：等高线越扁，梯度下降越慢；归一化降低条件数，动量平滑震荡并加速一致方向。
- 微积分给出方向与步长的判断依据，但具体参数仍要结合实验调整。

### 动手练习

1. 对数据集 $(1,2)$、$(2,3)$、$(3,5)$，从 $w=0$、$b=0$、$\eta=0.1$ 出发手算一步梯度下降，写出更新后的 $w$、$b$ 和损失。提示：先算三个误差，再按 $\frac{1}{n}\sum e_ix_i$ 与 $\frac{1}{n}\sum e_i$ 求梯度。
2. 对文中的两层网络，用中心差分验证 $\frac{\partial L}{\partial w_1}$；再把隐藏层激活换成 $\tanh$，重新推导 $\frac{\partial L}{\partial w_1}$。提示：$\tanh'(z)=1-\tanh^2(z)$，其余步骤与 sigmoid 相同。
3. 在 $f(x,y)=x^2+100y^2$ 上分别取 $\eta=0.009$ 与 $\eta=0.012$ 运行梯度下降，再把 $y$ 缩放 $10$ 倍后重跑，用条件数解释观察到的差别。提示：$\eta=0.012$ 已超过 $y$ 方向的上限 $2/200=0.01$。
