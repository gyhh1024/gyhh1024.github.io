---
category: 数学基础
date: 2026-11-21
draft: false
series: calculus
series_order: 5
series_title: 微积分基础
tags: [微积分, 数学基础]
title: 微积分 05 · 多元微积分
---

## 本篇你要学会

- 理解多元函数，会求偏导数（Partial Derivative）与全微分（Total Differential）
- 用等高线图理解梯度（Gradient）与方向导数（Directional Derivative）
- 掌握多元函数的链式法则，并会用隐函数求导
- 会计算二重积分（Double Integral），能在极坐标下换元
- 会用 Hessian（黑塞矩阵）判别二元函数的极值

### 从一元到多元

上一章讨论的级数仍然只有一个自变量；从极限到级数，前四章处理的都是单变量函数。现实中的量常常同时依赖多个因素，比如房间的温度取决于位置 $(x,y)$，模型的损失取决于成百上千个参数。这一章把微积分搬到多维空间。

二元函数 $z=f(x,y)$ 把平面上的点 $(x,y)$ 映射成一个数，定义域是平面的一部分，图像是三维空间中的一张曲面。例如 $f(x,y)=x^2+y^2$ 的图像是开口向上的旋转抛物面；把 $f$ 取常数的点连起来，就得到等高线（Level Curve），比如 $x^2+y^2=c$ 是一族同心圆。等高线是理解多元函数最重要的图形工具，后面的梯度、极值都靠它来建立直觉。

### 偏导数与全微分

固定 $y$，只让 $x$ 变化，函数就退化成一元函数。它在 $x$ 方向的变化率叫对 $x$ 的偏导数：

$$ f_x(x,y)=\lim_{h\to 0}\frac{f(x+h,y)-f(x,y)}{h} $$

记号还有 $\frac{\partial f}{\partial x}$、$\frac{\partial z}{\partial x}$。同理，固定 $x$ 得到对 $y$ 的偏导数 $f_y$。几何上，用平面 $y=y_0$ 去截曲面，截出的曲线在 $x_0$ 处的切线斜率就是 $f_x(x_0,y_0)$；$f_y$ 则来自另一个方向的截面。

求偏导的规则和一元完全一样，只要记住**把其他变量当常数**。例如 $f(x,y)=x^2y+y^3$，则

$$ f_x=2xy, \qquad f_y=x^2+3y^2 $$

在 $(2,1)$ 处，$f_x=4$，$f_y=7$。下面的程序用中心差分核对这两个值：

```python
# 数值偏导数：f(x, y) = x^2*y + y^3，在 (2, 1) 处
def f(x, y):
    return x * x * y + y ** 3

x, y, h = 2.0, 1.0, 1e-6
fx = (f(x + h, y) - f(x - h, y)) / (2 * h)
fy = (f(x, y + h) - f(x, y - h)) / (2 * h)
print(f"f_x≈{fx:.8f}  (2xy={2 * x * y})")
print(f"f_y≈{fy:.8f}  (x^2+3y^2={x * x + 3 * y * y})")
```

二阶偏导数是对偏导数再求偏导。$f_{xx}$ 表示对 $x$ 求两次，$f_{xy}$ 表示先对 $x$ 再对 $y$。如果 $f_{xy}$ 与 $f_{yx}$ 在附近连续，则二者相等，这叫克莱罗定理（Clairaut's Theorem），所以平时混着写也不会出问题。

偏导数只描述沿坐标轴方向的变化，两个方向都有导数，并不意味着函数在该点光滑。要看任意小位移下的整体变化，需要全微分（Total Differential）。若函数增量满足

$$ \Delta z=f(x+\Delta x,y+\Delta y)-f(x,y)=f_x\Delta x+f_y\Delta y+o(\rho) $$

其中 $\rho=\sqrt{(\Delta x)^2+(\Delta y)^2}$，则称 $f$ 在 $(x,y)$ 处可微，并记

$$ dz=f_x\,dx+f_y\,dy $$

偏导数连续是可微的充分条件，但不是必要条件。偏导数存在则更弱：$f(x,y)=\frac{xy}{x^2+y^2}$（并规定 $f(0,0)=0$）在原点处两个偏导数都为 $0$，但沿 $y=x$ 靠近原点时函数值恒为 $\frac{1}{2}$，连极限都不存在，当然不可微。所以“偏导存在”推不出“连续”，更推不出“可微”。

### 梯度与方向导数

偏导数只告诉我们两个坐标轴方向的变化率，如果想沿任意方向 $u=(u_1,u_2)$（单位向量）走，变化率是多少？答案是方向导数：

$$ D_uf=\lim_{t\to 0}\frac{f(x+tu_1,y+tu_2)-f(x,y)}{t} $$

当 $f$ 可微时，它恰好等于梯度与方向的点积：

$$ D_uf=\nabla f\cdot u=f_xu_1+f_yu_2=|\nabla f|\cos\theta $$

其中 $\nabla f=(f_x,f_y)$ 叫梯度（Gradient），$\theta$ 是 $u$ 与 $\nabla f$ 的夹角。这个公式一下子给出了三条几何结论：

1. 当 $u$ 与 $\nabla f$ 同向时方向导数最大，最大值就是 $|\nabla f|$，所以梯度指向函数上升最快的方向；
2. 当 $u$ 与 $\nabla f$ 垂直时方向导数为零，而沿着等高线走时函数值不变，所以**梯度垂直于等高线**；
3. 等高线越密集的地方，沿法向走一小步函数值变化越大，梯度越陡。

把等高线图想象成一张地图：等高线密的地方是陡坡，“最陡的上坡”就是梯度的方向；反过来，$-\nabla f$ 就是下降最快的方向，这正是机器学习里梯度下降（Gradient Descent）的来由。

以 $f(x,y)=x^2+2y^2$ 在 $(1,1)$ 处为例，$\nabla f=(2,4)$。沿 $x$ 正方向的方向导数是 $2$，沿 $y$ 正方向是 $4$，沿梯度同向 $(1,2)/\sqrt{5}$ 走则是 $|\nabla f|=2\sqrt{5}$。下面的代码用数值差分验证公式：

```python
import math

# 验证方向导数：f(x, y) = x^2 + 2y^2，在 (1, 1) 处沿单位方向 u
def f(x, y):
    return x * x + 2 * y * y

x, y = 1.0, 1.0
gx, gy = 2 * x, 4 * y                        # 梯度
u = (1 / math.sqrt(5), 2 / math.sqrt(5))     # 与梯度同向的单位向量
dot = gx * u[0] + gy * u[1]
h = 1e-6
numeric = (f(x + h * u[0], y + h * u[1]) - f(x - h * u[0], y - h * u[1])) / (2 * h)
print(f"grad=({gx}, {gy})  norm={math.hypot(gx, gy):.6f}")
print(f"direction derivative: formula={dot:.6f}  numeric={numeric:.6f}")
```

### 多元链式法则与隐函数求导

如果 $z=f(x,y)$，而 $x=x(t)$、$y=y(t)$ 都依赖于 $t$，那么复合函数对 $t$ 的导数是

$$ \frac{dz}{dt}=\frac{\partial f}{\partial x}\frac{dx}{dt}+\frac{\partial f}{\partial y}\frac{dy}{dt} $$

每一项都是“偏导乘内层导”，和一元链式法则形状一致，只是要对每条路径求和。更一般地，若 $x=x(s,t)$、$y=y(s,t)$，则

$$ \frac{\partial z}{\partial s}=\frac{\partial f}{\partial x}\frac{\partial x}{\partial s}+\frac{\partial f}{\partial y}\frac{\partial y}{\partial s} $$

例如 $z=x^2+2y^2$，$x=\cos t$，$y=\sin t$，则

$$ \frac{dz}{dt}=2x(-\sin t)+4y(\cos t)=2\sin t\cos t=\sin 2t $$

也可以先把 $z=\cos^2t+2\sin^2t=1+\sin^2t$ 代入再求导，结果相同；链式法则的好处是不必显式消去中间变量。

隐函数（Implicit Function）求导是链式法则的典型应用。方程 $F(x,y)=0$ 确定 $y$ 是 $x$ 的函数时，两边对 $x$ 求导（把 $y$ 看成 $y(x)$）：

$$ F_x+F_y\frac{dy}{dx}=0\quad\Rightarrow\quad \frac{dy}{dx}=-\frac{F_x}{F_y} $$

例如圆 $x^2+y^2=25$ 在点 $(3,4)$ 处，$F_x=2x=6$，$F_y=2y=8$，所以 $\frac{dy}{dx}=-\frac{3}{4}$，即该点切线斜率为 $-\frac{3}{4}$，与圆的几何性质一致。三个变量的情形类似：$F(x,y,z)=0$ 确定 $z(x,y)$ 时，$\frac{\partial z}{\partial x}=-\frac{F_x}{F_z}$，$\frac{\partial z}{\partial y}=-\frac{F_y}{F_z}$。

### 二重积分

定积分是把区间切成小段求和；二重积分（Double Integral）则是把平面区域 $D$ 切成小块 $\Delta A_i$，在每块中取点 $(x_i,y_i)$，作和

$$ \sum_{i=1}^{n}f(x_i,y_i)\Delta A_i $$

当分割越来越细，若和趋于同一个数，就记作 $\iint_D f(x,y)\,dA$。当 $f\ge 0$ 时，它的几何意义是以 $D$ 为底、曲面 $z=f(x,y)$ 为顶的曲顶柱体体积；$f=1$ 时就是区域 $D$ 的面积。

计算二重积分要化成两次单积分。若 $D$ 是矩形 $[a,b]\times[c,d]$，直接有

$$ \iint_D f(x,y)\,dA=\int_a^b\left(\int_c^d f(x,y)\,dy\right)dx $$

若 $D$ 是“$X$ 型”区域：$a\le x\le b$，$\varphi_1(x)\le y\le\varphi_2(x)$，则先对 $y$ 积分再对 $x$ 积分：

$$ \iint_D f(x,y)\,dA=\int_a^b\left(\int_{\varphi_1(x)}^{\varphi_2(x)}f(x,y)\,dy\right)dx $$

例如 $\iint_{[0,1]^2}(x+y)\,dA=\int_0^1\left(x+\frac{1}{2}\right)dx=1$。

很多积分在直角坐标下很难算，换到极坐标会突然变简单。令 $x=r\cos\theta$，$y=r\sin\theta$，面积元要乘上雅可比行列式 $r$：

$$ dA=r\,dr\,d\theta $$

这个 $r$ 不能省：在极坐标里，同样的角度增量在离原点越远的地方对应的弧长越长，面积块也越大。用极坐标求半径为 $R$ 的圆面积：

$$ \int_0^{2\pi}\int_0^R r\,dr\,d\theta=2\pi\cdot\frac{R^2}{2}=\pi R^2 $$

下面的程序分别用直角坐标的黎曼和与极坐标的黎曼和验证上面的两个例子：

```python
import math

# 直角坐标：∫∫ (x+y) dA，D = [0,1]×[0,1]，精确值 1
n = 200
h = 1.0 / n
s = 0.0
for i in range(n):
    for j in range(n):
        x, y = (i + 0.5) * h, (j + 0.5) * h
        s += (x + y) * h * h
print(f"square: {s:.8f}")

# 极坐标：单位圆面积 ∫_0^{2π}∫_0^1 r dr dθ = π
dr, dtheta = 1.0 / n, 2 * math.pi / n
area = 0.0
for i in range(n):
    r = (i + 0.5) * dr
    for j in range(n):
        area += r * dr * dtheta          # 面积元多出的因子 r
print(f"disk area: {area:.8f}  pi={math.pi:.8f}")
```

### 无约束极值与 Hessian 判别

一元函数用 $f'=0$ 找驻点，二元函数对应的是梯度为零：

$$ \nabla f=(f_x,f_y)=(0,0) $$

这样的点可能是极大值、极小值，也可能是鞍点（Saddle Point）——沿一个方向上升、沿另一个方向下降。要区分它们，需要看二阶偏导组成的 Hessian 矩阵：

$$ H=\begin{pmatrix}f_{xx}&f_{xy}\\f_{xy}&f_{yy}\end{pmatrix} $$

记 $D=\det H=f_{xx}f_{yy}-f_{xy}^2$，判别规则如下：

| 条件 | 结论 |
| --- | --- |
| $D>0$ 且 $f_{xx}>0$ | 极小值 |
| $D>0$ 且 $f_{xx}<0$ | 极大值 |
| $D<0$ | 鞍点，不是极值 |
| $D=0$ | 无法判定，需另行分析 |

这套判别的本质是：Hessian 正定（两个特征值都为正）时，曲面在该点附近向上弯，取极小值；不定时，两个方向弯曲方向相反，是鞍点。$D=0$ 时特征值可能为零，比如 $x^4+y^4$ 与 $-x^4-y^4$ 在原点都使 $D=0$，但一个极小、一个极大，必须另作判断。

**例**：$f(x,y)=x^3-3x+y^2$。先求驻点：

$$ f_x=3x^2-3=0,\qquad f_y=2y=0 $$

得 $(1,0)$ 与 $(-1,0)$。再算二阶偏导：$f_{xx}=6x$，$f_{yy}=2$，$f_{xy}=0$。

- 在 $(1,0)$：$D=6\cdot 2-0=12>0$，$f_{xx}=6>0$，是极小值，$f(1,0)=-2$；
- 在 $(-1,0)$：$D=-6\cdot 2=-12<0$，是鞍点。

高维情形同理：梯度为零、Hessian 正定为局部极小，负定为局部极大，不定为鞍点。不过要强调，这些只是局部结论；损失函数不凸时，梯度下降收敛到的通常是某个驻点，而不一定是全局最优。

## 常见的坑

1. **把偏导存在当成连续或可微。** $\frac{xy}{x^2+y^2}$ 在原点两个偏导都是 $0$，函数却不连续。偏导只控制两个坐标轴方向，控制不了斜着靠近。
2. **方向导数忘记单位化方向向量。** 公式 $D_uf=\nabla f\cdot u$ 只在 $u$ 为单位向量时成立；用 $(2,4)$ 直接点乘会把结果放大 $\sqrt{20}$ 倍。
3. **把梯度方向弄反。** 梯度指向上升最快的方向，下降最快的方向是 $-\nabla f$；梯度还与等高线垂直，而不是沿等高线。
4. **极坐标换元漏掉 $r$。** 面积元是 $r\,dr\,d\theta$，不是 $dr\,d\theta$；少了 $r$，结果会差一个数量级。
5. **Hessian 判别用错情形。** $D=0$ 时不能下“不是极值”的结论；$D<0$ 是鞍点；另外 $D>0$ 时还要用 $f_{xx}$ 的符号区分极大与极小。

## 小结

- 偏导数是固定其他变量后的一元导数；全微分用一阶偏导近似函数增量，偏导连续可微，但偏导存在推不出可微。
- 梯度指向函数上升最快的方向，模长是最大变化率，方向导数等于梯度与单位方向的点积，梯度垂直于等高线。
- 多元链式法则对每条依赖路径求和；隐函数求导是它在 $F(x,y)=0$ 上的直接应用。
- 二重积分是二维黎曼和的极限，通过累次积分计算；极坐标下面积元为 $r\,dr\,d\theta$。
- 无约束极值先解梯度为零，再用 Hessian 判别；$D>0$ 定极值，$D<0$ 是鞍点，$D=0$ 需另判。

## 动手练习

1. 求 $f(x,y)=x^2y+e^{xy}$ 的 $f_x$、$f_y$、$f_{xy}$，并验证 $f_{xy}=f_{yx}$。提示：对 $x$ 求偏导时把 $y$ 当常数，含 $e^{xy}$ 的项要用链式法则。
2. 用极坐标计算 $\iint_D(x^2+y^2)\,dA$，其中 $D$ 是 $x^2+y^2\le 1$。提示：被积函数与面积元各带一个 $r$ 的幂，先对 $r$ 积分再对 $\theta$ 积分。
3. 求 $f(x,y)=x^2+xy+y^2-3x$ 的驻点，并用 Hessian 判别它是极大值还是极小值。提示：解方程组 $2x+y-3=0$、$x+2y=0$，再算 $D=f_{xx}f_{yy}-f_{xy}^2$。
