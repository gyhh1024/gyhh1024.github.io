---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 8
series_title: 微积分
tags: [微积分, 数学基础, 机器学习]
title: 微积分 08 · 多元微积分、梯度 Hessian 与拉格朗日乘子
summary: 建立多元极限、偏导、方向导数与梯度最陡上升，推导雅可比矩阵与 Hessian 正定判别，由等高线与梯度正交推出拉格朗日乘子法与 KKT 直观，并做极坐标二重积分换元。
---

## 本章目标与前置知识

前七章的自变量只有一个；但机器学习中的参数动辄上百万维，损失函数是它们共同决定的曲面。要把“导数”搬进高维，需要重新回答几个问题：多元极限为什么依赖路径？偏导数为什么不足以刻画可微性？梯度凭什么指向最陡上升？约束优化为什么在极值点出现 $\nabla f=\lambda\nabla g$？本章用多元微分、Hessian 与拉格朗日乘子建立这套语言，再通过二重积分的极坐标换元把 Jacobian 的行列式与面积缩放联系起来。

读完本章你应当能够：

- 用 $\varepsilon$-$\delta$ 定义多元极限，并用路径反例判断极限不存在，用不等式证明极限存在。
- 计算偏导数、方向导数与梯度，证明梯度方向是最陡上升方向，并解释梯度与等高线正交。
- 写出全微分与切平面，使用多元链式法则，推导并计算雅可比矩阵。
- 推导二阶泰勒展开，用 Hessian 的正定、负定、不定判断局部极小、极大与鞍点。
- 从等高线相切推导拉格朗日乘子法，解释 KKT 条件与互补松弛，并完成带约束算例。
- 推导极坐标换元的面积元 $r\,dr\,d\theta$，完成二重积分计算并用 Python 验证。

前置知识为[微积分 03 · 导数、微分与求导法则完整证明](calculus-03-derivatives-rules.md)中的链式法则、[微积分 05 · 泰勒展开、余项推导与数值近似](calculus-05-taylor-error.md)中的二阶泰勒展开，以及[微积分 07 · 无穷级数、幂级数与傅里叶级数](calculus-07-series-fourier.md)中的无穷级数思想。代码部分只需 `numpy`。

## 多元函数、极限与路径依赖

设 $D\subset\mathbb{R}^2$，$f:D\to\mathbb{R}$。称当 $(x,y)\to(a,b)$ 时 $f(x,y)$ 的极限为 $L$，若对任意 $\epsilon>0$，存在 $\delta>0$，使得：

$$
0<\sqrt{(x-a)^2+(y-b)^2}<\delta
\implies |f(x,y)-L|<\epsilon
$$

此时记 $\lim_{(x,y)\to(a,b)}f(x,y)=L$。若 $L=f(a,b)$，则称 $f$ 在 $(a,b)$ 处连续。定义与一元情形完全平行，但“趋近”的方式从左右两个方向变成了平面上任意多条路径，这正是复杂性的来源。这里的 $\delta$ 必须刻画一个完整的圆盘：圆盘内所有点都要同时满足误差要求，而不能只对某几个方向成立。

**经典反例**：令

$$
f(x,y)=\frac{x^2y}{x^4+y^2}\qquad ((x,y)\ne(0,0))
$$

沿直线 $y=mx$ 趋近原点时：

$$
f(x,mx)=\frac{mx^3}{x^4+m^2x^2}=\frac{mx}{x^2+m^2}\to0
$$

所有直线都给出极限 $0$。但沿抛物线 $y=kx^2$ 趋近时：

$$
f(x,kx^2)=\frac{kx^4}{x^4+k^2x^4}=\frac{k}{1+k^2}
$$

它随 $k$ 变化；取 $k=1$ 得 $\frac12$，取 $k=-1$ 得 $-\frac12$。因此极限不存在。更值得注意的是，两个累次极限都为 $0$：

$$
\lim_{x\to0}\lim_{y\to0}f(x,y)=0,\qquad
\lim_{y\to0}\lim_{x\to0}f(x,y)=0
$$

累次极限存在且相等，也不能保证二重极限存在。路径检验只能用来否定极限；要证明极限存在，必须给出对所有路径统一成立的估计。

**证明极限存在**：例如 $g(x,y)=\dfrac{xy}{\sqrt{x^2+y^2}}$。由 $|xy|\le\dfrac{x^2+y^2}{2}$ 得：

$$
|g(x,y)|\le\frac{x^2+y^2}{2\sqrt{x^2+y^2}}
=\frac{\sqrt{x^2+y^2}}{2}\to0
$$

于是 $\lim_{(x,y)\to(0,0)}g(x,y)=0$。同样，对于有理函数，若分母在极限点附近不为零，可直接代入；若分子分母同时趋于零，应先尝试因式分解、极坐标或放缩，而不是只算几条直线。

## 偏导数、方向导数与梯度

固定其他变量，只让一个变量变化，就得到偏导数：

$$
f_x(a,b)=\lim_{h\to0}\frac{f(a+h,b)-f(a,b)}{h},\qquad
f_y(a,b)=\lim_{h\to0}\frac{f(a,b+h)-f(a,b)}{h}
$$

**算例**：$f(x,y)=x^2+3xy+y^2$。则 $f_x=2x+3y$、$f_y=3x+2y$，在 $(1,2)$ 处 $f_x=8$、$f_y=7$，且 $f(1,2)=11$。

偏导数只沿坐标轴方向；更一般地，沿单位向量 $v=(v_1,v_2)$ 的方向导数为：

$$
D_vf(a,b)=\lim_{t\to0}\frac{f(a+tv_1,b+tv_2)-f(a,b)}{t}
$$

若 $f$ 在 $(a,b)$ 处可微（下一节给出定义），则：

$$
D_vf(a,b)=\nabla f(a,b)\cdot v,\qquad
\nabla f=(f_x,f_y)
$$

**证明**：由可微性，$f(a+tv)-f(a)=t\nabla f(a)\cdot v+o(|t|)$。两边除以 $t$ 后令 $t\to0$，即得 $D_vf=\nabla f\cdot v$。注意这里 $v$ 必须是单位向量；若 $v$ 不是单位向量，$D_vf$ 会按 $\|v\|$ 缩放。

**最陡上升**：对任意单位向量 $v$，由柯西–施瓦茨不等式：

$$
D_vf=\nabla f\cdot v\le\|\nabla f\|\,\|v\|=\|\nabla f\|
$$

等号成立当且仅当 $v$ 与 $\nabla f$ 同向。因此梯度方向是上升最快的方向，梯度范数是最陡上升率。回到上面的例子，$\nabla f(1,2)=(8,7)$，$\|\nabla f\|=\sqrt{113}\approx10.630$；沿 $v=(3/5,4/5)$ 有 $D_vf=8\cdot\frac35+7\cdot\frac45=10.4$，确实小于 $10.630$。

**梯度与等高线正交**：设曲线 $\gamma(t)$ 落在等值线 $f(x,y)=c$ 上，且 $\gamma(0)=(a,b)$。对 $f(\gamma(t))=c$ 求导：

$$
\nabla f(a,b)\cdot\gamma'(0)=0
$$

所以梯度垂直于等值线的切向量。在一元情形，这退化为“导数就是切线斜率”；在二元情形，梯度是等高线的法向量。$\nabla f\ne0$ 时，$(a,b)$ 处等高线的切线方程为：

$$
f_x(a,b)(x-a)+f_y(a,b)(y-b)=0
$$

这也解释了为什么梯度指向等值线的法向：沿等值线走，函数值不变，方向导数必为零；要最快改变函数值，必须垂直于等高线。例如 $f=x^2+y^2$ 的等高线是以原点为圆心的同心圆，梯度 $(2x,2y)$ 沿半径向外；$f=xy$ 的等高线是双曲线，梯度 $(y,x)$ 与双曲线处处正交。把等高线想象成地图上的等高线，梯度就是最陡的下坡/上坡方向，始终垂直于等高线。

**偏导存在不等于可微**：令 $f(0,0)=0$，在其余点 $f(x,y)=\dfrac{xy}{x^2+y^2}$。由定义 $f_x(0,0)=f_y(0,0)=0$，但沿 $y=x$ 有 $f(x,x)=\frac12$，函数在原点甚至不连续。可见“两个偏导数都存在”远不足以保证可微；梯度公式 $D_vf=\nabla f\cdot v$ 也就未必成立。下一节的全微分定义正是为了补上这个缺口。

## 全微分、链式法则与雅可比矩阵

称 $f$ 在 $(a,b)$ 处可微，若存在线性函数 $L(h_1,h_2)=A h_1+B h_2$，使：

$$
f(a+h_1,b+h_2)=f(a,b)+Ah_1+Bh_2+o\!\left(\sqrt{h_1^2+h_2^2}\right)
$$

此时必有 $A=f_x(a,b)$、$B=f_y(a,b)$，于是 $df=f_x\,dx+f_y\,dy$ 称为全微分。若 $f$ 在 $(a,b)$ 的某邻域内有连续偏导数，则 $f$ 在该点可微。证明：沿线段积分，

$$
f(a+h)-f(a)=\int_0^1\nabla f(a+th)\cdot h\,dt
$$

于是：

$$
\left|f(a+h)-f(a)-\nabla f(a)\cdot h\right|
\le\|h\|\int_0^1\|\nabla f(a+th)-\nabla f(a)\|\,dt
=o(\|h\|)
$$

**切平面**：可微时，曲面 $z=f(x,y)$ 在 $(a,b)$ 附近的线性近似给出切平面：

$$
z=f(a,b)+f_x(a,b)(x-a)+f_y(a,b)(y-b)
$$

其法向量可取 $(f_x(a,b),f_y(a,b),-1)$ 或 $(-f_x,-f_y,1)$。对 $f=x^2+3xy+y^2$ 在 $(1,2)$ 处，切平面为 $z=11+8(x-1)+7(y-2)=8x+7y-11$。可微的几何意义是：曲面在一点附近可以被切平面以 $o(\|h\|)$ 的误差逼近；如果只有偏导数存在，曲面甚至可能连连续都做不到，更谈不上有切平面。

**多元链式法则**：设 $z=f(x,y)$，而 $x=x(t)$、$y=y(t)$ 可微，则：

$$
\frac{dz}{dt}=f_x(x(t),y(t))x'(t)+f_y(x(t),y(t))y'(t)
$$

证明只需把可微性定义代入：$f(x(t+\Delta t),y(t+\Delta t))-f(x(t),y(t))$ 的主部是 $\nabla f\cdot(\Delta x,\Delta y)$，除以 $\Delta t$ 后取极限即得。例如 $z=e^{xy}$、$x=\cos t$、$y=\sin t$，则：

$$
\frac{dz}{dt}=e^{xy}\bigl(y(-\sin t)+x\cos t\bigr)
=e^{xy}(\cos^2t-\sin^2t)
=e^{xy}\cos2t
$$

在 $t=0$ 处导数为 $1$。

**向量值函数与雅可比矩阵**：设 $F:\mathbb{R}^n\to\mathbb{R}^m$，$F=(f_1,\dots,f_m)$。在点 $x$ 处，其导数是一个 $m\times n$ 矩阵：

$$
J_F(x)=
\begin{pmatrix}
\dfrac{\partial f_1}{\partial x_1} & \cdots & \dfrac{\partial f_1}{\partial x_n}\\
\vdots & \ddots & \vdots\\
\dfrac{\partial f_m}{\partial x_1} & \cdots & \dfrac{\partial f_m}{\partial x_n}
\end{pmatrix}
$$

因为它满足线性主部 $F(x+h)=F(x)+J_F(x)h+o(\|h\|)$。若 $G$ 在 $F(x)$ 处可微，则复合映射 $G\circ F$ 的雅可比矩阵满足：

$$
J_{G\circ F}(x)=J_G(F(x))\,J_F(x)
$$

这就是矩阵形式的链式法则。对 $F(x,y)=(x^2-y^2,2xy)$，有：

$$
J_F=\begin{pmatrix}2x&-2y\\2y&2x\end{pmatrix},\qquad
\det J_F=4(x^2+y^2)
$$

在 $(1,1)$ 处行列式为 $8$。行列式衡量映射在局部对面积的缩放倍率，下一节的极坐标换元正是一个典型例子。

## 二阶泰勒展开、Hessian 与极值判别

设 $f$ 二阶连续可微，$H$ 为 Hessian 矩阵：

$$
H(a,b)=
\begin{pmatrix}
f_{xx}(a,b) & f_{xy}(a,b)\\
f_{yx}(a,b) & f_{yy}(a,b)
\end{pmatrix}
$$

由 Schwarz 定理，$f_{xy}=f_{yx}$，故 $H$ 对称。沿方向 $h$ 令 $g(t)=f(a+th)$，对 $g$ 用二阶泰勒展开并注意 $g''(t)=h^T H(a+th)h$，可得：

$$
f(a+h)=f(a)+\nabla f(a)\cdot h+\frac12 h^T H(a)h+o(\|h\|^2)
$$

**驻点与判别**：若 $\nabla f(a)=0$，则称 $a$ 为驻点。此时由上式，$f(a+h)-f(a)$ 的主部是二次型 $\frac12 h^TH(a)h$：

- $H(a)$ 正定（所有特征值大于 $0$）：$a$ 是严格局部极小点；
- $H(a)$ 负定（所有特征值小于 $0$）：$a$ 是严格局部极大点；
- $H(a)$ 不定（既有正特征值又有负特征值）：$a$ 是鞍点；
- $H(a)$ 半正定或半负定：判别失效，需看更高阶项。

**证明思路**：若 $H$ 正定，设最小特征值为 $\lambda_{\min}>0$，则 $h^THh\ge\lambda_{\min}\|h\|^2$。当 $\|h\|$ 足够小时，余项不超过 $\frac{\lambda_{\min}}4\|h\|^2$，故 $f(a+h)-f(a)\ge\frac{\lambda_{\min}}4\|h\|^2>0$。负定情形同理。若 $H$ 不定，取正、负特征值对应的特征向量 $h=tu$ 与 $h=tv$，二次型分别取正值和负值，故任意邻域内既有函数值更大也有更小的点，即鞍点。

二维时可用行列式迅速判断：记 $D=f_{xx}f_{yy}-f_{xy}^2$。若 $D>0$ 且 $f_{xx}>0$，则正定，局部极小；若 $D>0$ 且 $f_{xx}<0$，则负定，局部极大；若 $D<0$，则不定，鞍点；若 $D=0$，判别失效。

**完整算例**：$f(x,y)=x^3-3xy+y^2$。解驻点方程：

$$
f_x=3x^2-3y=0,\qquad f_y=-3x+2y=0
$$

由第一式 $y=x^2$，代入第二式得 $3x=2x^2$，故 $x=0$ 或 $x=\frac32$；对应驻点为 $(0,0)$ 与 $(\frac32,\frac94)$。Hessian 为：

$$
H(x,y)=\begin{pmatrix}6x&-3\\-3&2\end{pmatrix}
$$

在 $(0,0)$ 处，$D=0\cdot2-9=-9<0$，是鞍点，$f(0,0)=0$。在 $(\frac32,\frac94)$ 处，$D=9\cdot2-9=9>0$、$f_{xx}=9>0$，是严格局部极小点，极小值为：

$$
f\!\left(\frac32,\frac94\right)
=\frac{27}{8}-\frac{81}{8}+\frac{81}{16}
=-\frac{27}{16}=-1.6875
$$

该函数在无穷远处无下界（例如 $y=0$ 时 $f=x^3$），所以这里只是局部极小，不是全局极小。半定情形的典型例子是 $f=x^4+y^4$ 与 $g=-x^4-y^4$：两者在原点都有 $H=0$，但一个极小、一个极大，说明二阶判别在 $D=0$ 时确实无能为力。

从线性代数角度看，Hessian 的特征值刻画函数在各个主方向上的弯曲程度：大特征值方向曲率大、函数值变化快，小特征值方向曲率小、变化慢。特征值之比 $\kappa=\lambda_{\max}/\lambda_{\min}$ 称为条件数；当 $\kappa$ 很大时，等高线被拉成狭长的椭圆，梯度下降会沿“平缓峡谷”反复震荡、进展缓慢。这一现象将在下一章讨论优化算法时再次出现。

## 拉格朗日乘子法：等高线相切与 KKT 直观

现在考虑约束优化：

$$
\min f(x,y)\quad \text{s.t.}\quad g(x,y)=0
$$

若约束曲线光滑（$\nabla g\ne0$），且 $x^*$ 是 $f$ 在约束曲线上的局部极值点，则在 $x^*$ 处目标函数的等高线与约束曲线相切。用梯度语言说，就是：

$$
\nabla f(x^*)=\lambda\nabla g(x^*)
$$

**推导**：用 $\gamma(t)$ 参数化约束曲线，使 $\gamma(0)=x^*$、$g(\gamma(t))=0$。则 $\phi(t)=f(\gamma(t))$ 在 $t=0$ 处取局部极值，故 $\phi'(0)=\nabla f(x^*)\cdot\gamma'(0)=0$。另一方面，对 $g(\gamma(t))=0$ 求导得 $\nabla g(x^*)\cdot\gamma'(0)=0$。在二维中，$\nabla f(x^*)$ 与 $\nabla g(x^*)$ 都垂直于非零切向量 $\gamma'(0)$，因此它们平行，即存在 $\lambda$ 使 $\nabla f=\lambda\nabla g$。几何上，这就是两条曲线在极值点具有相同切线、法向量平行。

```svg
<!-- caption: 图 8-1：拉格朗日乘子法的几何：左图 f=x+2y 的等值线与约束圆 x^2+y^2=1 在极值点相切，法向量 ∇f 与 ∇g 平行；右图说明切向量 t 同时垂直于两个梯度 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr81" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr81g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="arr81t" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-teal)"/>
    </marker>
    <clipPath id="clip81"><rect x="98" y="96" width="224" height="208"/></clipPath>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="27" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">拉格朗日乘子法：等高线与约束曲线相切</text>
  <!-- left panel -->
  <rect x="16" y="44" width="376" height="286" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">例：f=x+2y 在圆 x²+y²=1 上的极值</text>
  <!-- axes -->
  <line x1="88" y1="200" x2="338" y2="200" stroke="var(--svg-ink)" stroke-width="1.1" marker-end="url(#arr81)"/>
  <line x1="210" y1="310" x2="210" y2="84" stroke="var(--svg-ink)" stroke-width="1.1" marker-end="url(#arr81)"/>
  <text x="342" y="204" font-size="11" fill="var(--svg-ink)">x</text>
  <text x="217" y="92" font-size="11" fill="var(--svg-ink)">y</text>
  <line x1="130" y1="200" x2="130" y2="205" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="290" y1="200" x2="290" y2="205" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="210" y1="120" x2="205" y2="120" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="210" y1="280" x2="205" y2="280" stroke="var(--svg-muted)" stroke-width="1"/>
  <!-- constraint disk -->
  <circle cx="210" cy="200" r="80" fill="var(--svg-accent-soft)" opacity="0.75"/>
  <!-- level lines: c=-2,-1,0,1,2, +-sqrt5, clipped -->
  <g clip-path="url(#clip81)">
    <line x1="98.0" y1="224.0" x2="322.0" y2="336.0" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>
    <line x1="98.0" y1="184.0" x2="322.0" y2="296.0" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>
    <line x1="98.0" y1="144.0" x2="322.0" y2="256.0" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>
    <line x1="98.0" y1="104.0" x2="322.0" y2="216.0" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>
    <line x1="98.0" y1="64.0" x2="322.0" y2="176.0" stroke="var(--svg-border)" stroke-width="1.2" stroke-dasharray="4,4"/>
    <line x1="98.0" y1="54.6" x2="322.0" y2="166.6" stroke="var(--svg-green)" stroke-width="2.2"/>
    <line x1="98.0" y1="233.4" x2="322.0" y2="345.4" stroke="var(--svg-rose)" stroke-width="2.2"/>
  </g>
  <circle cx="210" cy="200" r="80" fill="none" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <circle cx="245.8" cy="128.4" r="4.2" fill="var(--svg-green)"/>
  <circle cx="174.2" cy="271.6" r="4.2" fill="var(--svg-rose)"/>
  <!-- gradients at P: directions (1,2) and (2P) are parallel -->
  <line x1="245.8" y1="128.4" x2="261.0" y2="98.0" stroke="var(--svg-green)" stroke-width="2.2" marker-end="url(#arr81g)"/>
  <line x1="245.8" y1="128.4" x2="267.3" y2="85.5" stroke="var(--svg-teal)" stroke-width="2.2" marker-end="url(#arr81t)"/>
  <text x="275" y="98" font-size="10" fill="var(--svg-green)">∇f</text>
  <text x="270.8" y="81.4" font-size="10" fill="var(--svg-teal)">∇g</text>
  <text x="256" y="166" font-size="11" fill="var(--svg-ink)">P</text>
  <text x="166.2" y="289.6" font-size="11" fill="var(--svg-ink)" text-anchor="end">Q</text>
  <text x="276" y="130" font-size="10" fill="var(--svg-green)">f=√5</text>
  <text x="124" y="305" font-size="10" fill="var(--svg-rose)">f=−√5</text>
  <!-- right panel -->
  <rect x="408" y="44" width="376" height="286" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="424" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">局部几何：切向量与两个梯度都正交</text>
  <!-- tangent line y=190 -->
  <line x1="474" y1="190" x2="714" y2="190" stroke="var(--svg-muted)" stroke-width="1.1" stroke-dasharray="5,4"/>
  <!-- constraint curve g=0 and level curve f=f* -->
  <path d="M 450,270 Q 590,110 730,270" fill="none" stroke="var(--svg-accent)" stroke-width="2.2"/>
  <path d="M 460,210 Q 590,170 720,210" fill="none" stroke="var(--svg-amber)" stroke-width="2.2"/>
  <circle cx="590" cy="190" r="4.4" fill="var(--svg-ink)"/>
  <!-- tangent vector -->
  <line x1="590" y1="190" x2="676" y2="190" stroke="var(--svg-ink)" stroke-width="1.8" marker-end="url(#arr81)"/>
  <text x="664" y="182" font-size="11" fill="var(--svg-ink)">t</text>
  <!-- gradients normal to tangent -->
  <line x1="590" y1="190" x2="590" y2="140" stroke="var(--svg-green)" stroke-width="2.2" marker-end="url(#arr81g)"/>
  <line x1="590" y1="190" x2="590" y2="112" stroke="var(--svg-teal)" stroke-width="2.2" marker-end="url(#arr81t)"/>
  <text x="598" y="142" font-size="10" fill="var(--svg-green)">∇f</text>
  <text x="598" y="114" font-size="10" fill="var(--svg-teal)">∇g</text>
  <text x="578" y="184" font-size="11" fill="var(--svg-ink)" text-anchor="end">P</text>
  <!-- right angle mark -->
  <path d="M 590,178 L 602,178 L 602,190" fill="none" stroke="var(--svg-ink)" stroke-width="1.2"/>
  <text x="726" y="292" font-size="10" fill="var(--svg-accent)" text-anchor="end">g=0</text>
  <text x="728" y="236" font-size="10" fill="var(--svg-amber)" text-anchor="end">f=f*</text>
  <text x="648" y="318" font-size="11" fill="var(--svg-ink)" text-anchor="middle">t ⟂ ∇f，t ⟂ ∇g ⇒ ∇f = λ∇g</text>
  <text x="400" y="348" font-size="11" fill="var(--svg-ink)" text-anchor="middle">极值点处目标等值线与约束曲线相切：切向量同时垂直于 ∇f 与 ∇g</text>
</svg>
```

**完整算例**：求 $f(x,y)=x+2y$ 在圆 $x^2+y^2=1$ 上的最大值与最小值。令 $g=x^2+y^2-1$，则：

$$
\nabla f=(1,2)=\lambda\nabla g=\lambda(2x,2y)
$$

于是 $x=\frac1{2\lambda}$、$y=\frac1\lambda$。代入约束：

$$
\frac1{4\lambda^2}+\frac1{\lambda^2}=1
\Longrightarrow
\frac5{4\lambda^2}=1
\Longrightarrow
\lambda=\pm\frac{\sqrt5}{2}
$$

两个候选点为 $\pm\left(\frac1{\sqrt5},\frac2{\sqrt5}\right)$，函数值分别为 $\pm\sqrt5$。由于单位圆是紧集、$f$ 连续，最值必存在；比较候选点即知最大值为 $\sqrt5$，在 $\left(\frac1{\sqrt5},\frac2{\sqrt5}\right)$ 处取得，最小值为 $-\sqrt5$，在相反点取得。

当有多个等式约束 $g_1=0,\dots,g_k=0$ 时，切空间由所有与 $\nabla g_1,\dots,\nabla g_k$ 正交的方向组成；若这些梯度线性无关，则 $\nabla f$ 必须落在它们的张成空间中，即 $\nabla f=\sum_{i=1}^k\lambda_i\nabla g_i$。约束越特殊，切空间越小，可行方向越少，驻点条件也越严格。实际求解时，除了解方程，还要检查约束是否光滑、可行集是否有边界，并把所有候选点的函数值放在一起比较。

**为什么 $\lambda$ 的符号重要？** 在上例最大值点，$\lambda=\frac{\sqrt5}{2}>0$，$\nabla f$ 与 $\nabla g$ 同向；在最小值点 $\lambda=-\frac{\sqrt5}{2}<0$。若约束是 $g(x,y)=0$，$\lambda$ 的符号可正可负；只有对不等式约束，才会因可行方向的方向性得到固定的符号要求。

### KKT 条件：不等式约束的推广

考虑：

$$
\min f(x)\quad \text{s.t.}\quad g_i(x)\le0,\quad h_j(x)=0
$$

定义拉格朗日函数：

$$
\mathcal{L}(x,\lambda,\mu)
=f(x)+\sum_i\lambda_i g_i(x)+\sum_j\mu_j h_j(x)
$$

KKT 条件为：

$$
\nabla f(x)+\sum_i\lambda_i\nabla g_i(x)+\sum_j\mu_j\nabla h_j(x)=0
$$

$$
g_i(x)\le0,\qquad h_j(x)=0,\qquad
\lambda_i\ge0,\qquad \lambda_i g_i(x)=0
$$

最后一条称为互补松弛条件：若约束不活跃（$g_i<0$），则 $\lambda_i=0$；只有活跃约束（$g_i=0$）才可能有正的乘子。直观上，在活跃边界上，可行方向 $d$ 必须满足 $\nabla g_i\cdot d\le0$（否则会违反约束）；若 $x$ 是局部极小，则对一切可行方向有 $\nabla f\cdot d\ge0$。因此 $-\nabla f$ 必须落在活跃约束梯度张成的锥内，即 $\nabla f=-\sum\lambda_i\nabla g_i$，$\lambda_i\ge0$。对于等式约束，方向可正可负，故 $\mu_j$ 的符号不受限制。

**算例**：$\min x^2+y^2$，约束 $x+y\ge1$。写成标准形式 $g=1-x-y\le0$，令 $\mathcal L=x^2+y^2+\lambda(1-x-y)$。驻点条件：

$$
2x-\lambda=0,\qquad 2y-\lambda=0
\Longrightarrow x=y=\frac{\lambda}{2}
$$

若 $\lambda=0$，则 $x=y=0$，违反约束；故约束活跃，$x+y=1$，从而 $x=y=\frac12$、$\lambda=1$，最小值为 $\frac12$。若把约束放宽为 $x+y\ge1-\epsilon$，最小值变为 $\frac{(1-\epsilon)^2}{2}$，在 $\epsilon=0$ 处关于 $\epsilon$ 的导数为 $-1$，其绝对值正是 $\lambda$。这就是乘子作为“影子价格”的含义：约束放松一个单位，最优值大约下降 $\lambda$ 个单位。

KKT 条件是必要条件，需要约束规范（例如活跃约束梯度线性无关，即 LICQ）才能成立；若约束退化，KKT 可能失效。例如 $\min x$ s.t. $x^2\le0$，唯一可行点是 $x=0$，但 $\nabla g(0)=0$，驻点条件 $1+\lambda\cdot0=0$ 无解。对于凸目标与凸约束（且满足 Slater 条件），KKT 也是充分条件。

## 二重积分与极坐标换元

二重积分是“曲面下的体积”或“平面区域上总量的极限”：

$$
\iint_D f(x,y)\,dA
=\lim_{\lambda\to0}\sum_i f(x_i^*,y_i^*)\Delta A_i
$$

当 $f$ 在矩形 $D=[a,b]\times[c,d]$ 上连续时，富比尼定理保证可以化为累次积分：

$$
\iint_D f(x,y)\,dx\,dy
=\int_a^b\left(\int_c^d f(x,y)\,dy\right)dx
$$

若区域不是矩形，需按边界写对积分限，或对区域作分割。

**极坐标**：令 $x=r\cos\theta$、$y=r\sin\theta$。其雅可比矩阵为：

$$
J(r,\theta)=
\begin{pmatrix}
\dfrac{\partial x}{\partial r} & \dfrac{\partial x}{\partial\theta}\\[4pt]
\dfrac{\partial y}{\partial r} & \dfrac{\partial y}{\partial\theta}
\end{pmatrix}
=
\begin{pmatrix}
\cos\theta & -r\sin\theta\\
\sin\theta & r\cos\theta
\end{pmatrix}
$$

行列式为 $\det J=r(\cos^2\theta+\sin^2\theta)=r$。因此面积元从 $dx\,dy$ 变成 $r\,dr\,d\theta$。从几何上看，固定 $r$ 与 $\theta$ 附近的微小环形扇形，其面积为：

$$
\Delta A
=\frac12\bigl[(r+\Delta r)^2-r^2\bigr]\Delta\theta
=r\Delta r\Delta\theta+\frac12(\Delta r)^2\Delta\theta
$$

当 $\Delta r,\Delta\theta\to0$ 时，主导项正是 $r\Delta r\Delta\theta$。一般地，换元 $x=x(u,v)$、$y=y(u,v)$ 把面积元变为：

$$
dx\,dy=\left|\det\frac{\partial(x,y)}{\partial(u,v)}\right|du\,dv
$$

这里取绝对值，是因为行列式可能为负，而面积必须为正；负号只表示映射把定向翻转了。极坐标下 $\det J=r>0$，所以直接写成 $r\,dr\,d\theta$。面积元是“局部线性化”的产物：在足够小的尺度上，弯曲的坐标网格近似为一个平行四边形，其面积正是两边向量张成的行列式的绝对值。

```svg
<!-- caption: 图 8-2：极坐标面积元：左图环形扇形的面积约为 rΔrΔθ；右图用 r=常数与 θ=常数的网格剖分圆盘，面积缩放因子就是 Jacobian 行列式 det J=r -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr82" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <marker id="arr82a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr82r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
    <clipPath id="clip82"><rect x="430" y="78" width="320" height="240"/></clipPath>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="27" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">极坐标换元：面积元为什么多出一个 r</text>
  <!-- left panel -->
  <rect x="16" y="44" width="376" height="286" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">环形扇形：ΔA ≈ r Δr Δθ</text>
  <path d="M 186.2,245.9 L 185.7,244.3 L 185.1,242.8 L 184.5,241.2 L 183.9,239.7 L 183.2,238.1 L 182.5,236.6 L 181.8,235.1 L 181.0,233.6 L 180.2,232.2 L 179.4,230.7 L 178.5,229.3 L 177.7,227.9 L 176.7,226.5 L 175.8,225.1 L 174.8,223.8 L 173.8,222.5 L 172.8,221.1 L 171.8,219.9 L 170.7,218.6 L 169.6,217.4 L 168.4,216.1 L 167.3,215.0 L 166.1,213.8 L 164.9,212.6 L 163.6,211.5 L 162.4,210.4 L 161.1,209.4 L 159.8,208.3 L 158.5,207.3 L 157.1,206.4 L 155.7,205.4 L 154.4,204.5 L 152.9,203.6 L 151.5,202.8 L 150.1,201.9 L 148.6,201.1 L 184.3,134.0 L 187.2,135.6 L 190.0,137.2 L 192.8,138.9 L 195.6,140.7 L 198.4,142.5 L 201.1,144.4 L 203.7,146.3 L 206.3,148.3 L 208.9,150.3 L 211.4,152.4 L 213.9,154.6 L 216.4,156.8 L 218.8,159.0 L 221.1,161.3 L 223.4,163.7 L 225.6,166.1 L 227.8,168.5 L 230.0,171.0 L 232.1,173.5 L 234.1,176.1 L 236.1,178.8 L 238.0,181.4 L 239.8,184.1 L 241.6,186.9 L 243.4,189.7 L 245.1,192.5 L 246.7,195.3 L 248.3,198.2 L 249.8,201.2 L 251.2,204.1 L 252.6,207.1 L 253.9,210.1 L 255.1,213.1 L 256.3,216.2 L 257.4,219.3 L 258.5,222.4 Z" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <line x1="112.0" y1="270.0" x2="258.5" y2="222.4" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <line x1="112.0" y1="270.0" x2="184.3" y2="134.0" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <circle cx="112.0" cy="270.0" r="3.4" fill="var(--svg-ink)"/>
  <text x="102.0" y="286.0" font-size="11" fill="var(--svg-muted)">O</text>
  <path d="M 142.4,260.1 L 141.9,258.7 L 141.3,257.2 L 140.7,255.8 L 140.0,254.5 L 139.2,253.2 L 138.4,251.9 L 137.5,250.6 L 136.5,249.4 L 135.5,248.3 L 134.4,247.2 L 133.3,246.1 L 132.1,245.1 L 130.9,244.2 L 129.7,243.3 L 128.4,242.5 L 127.0,241.7" fill="none" stroke="var(--svg-amber)" stroke-width="1.4" marker-start="url(#arr82a)" marker-end="url(#arr82a)"/>
  <text x="145.7" y="241.7" font-size="10" fill="var(--svg-amber)">Δθ</text>
  <line x1="156.6" y1="196.9" x2="192.2" y2="129.8" stroke="var(--svg-rose)" stroke-width="1.2" marker-start="url(#arr82r)" marker-end="url(#arr82r)"/>
  <text x="200.2" y="121.8" font-size="10" fill="var(--svg-rose)">Δr</text>
  <text x="161.7" y="249.2" font-size="11" fill="var(--svg-accent)">r</text>
  <text x="266.5" y="236.4" font-size="10" fill="var(--svg-accent)">r+Δr</text>
  <text x="124" y="204" font-size="10" fill="var(--svg-teal)">rΔθ</text>
  <text x="40" y="318" font-size="10" fill="var(--svg-muted)">ΔA = ½[(r+Δr)²−r²]Δθ = rΔrΔθ + ½(Δr)²Δθ</text>
  <!-- right panel -->
  <rect x="408" y="44" width="376" height="286" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="424" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">极坐标网格：面积缩放因子为 r</text>
  <!-- disk and grid -->
  <circle cx="590" cy="188" r="96" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <path d="M 645.4,156.0 L 644.6,154.6 L 643.7,153.1 L 642.7,151.8 L 641.8,150.4 L 640.8,149.0 L 639.7,147.7 L 638.7,146.4 L 637.6,145.2 L 636.4,143.9 L 635.3,142.7 L 634.1,141.6 L 632.8,140.4 L 631.6,139.3 L 630.3,138.3 L 629.0,137.2 L 627.6,136.2 L 626.2,135.3 L 624.9,134.3 L 623.4,133.4 L 622.0,132.6 L 638.0,104.9 L 640.2,106.1 L 642.3,107.5 L 644.4,108.9 L 646.4,110.3 L 648.4,111.8 L 650.4,113.4 L 652.3,115.0 L 654.2,116.7 L 656.1,118.4 L 657.9,120.1 L 659.6,121.9 L 661.3,123.8 L 663.0,125.7 L 664.6,127.6 L 666.2,129.6 L 667.7,131.6 L 669.1,133.6 L 670.5,135.7 L 671.9,137.8 L 673.1,140.0 Z" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <circle cx="590.0" cy="188.0" r="32" fill="none" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <circle cx="590.0" cy="188.0" r="64" fill="none" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="590.0" y1="188.0" x2="686.0" y2="188.0" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="673.1" y2="140.0" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="638.0" y2="104.9" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="590.0" y2="92.0" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="542.0" y2="104.9" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="506.9" y2="140.0" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="494.0" y2="188.0" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="506.9" y2="236.0" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="542.0" y2="271.1" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="590.0" y2="284.0" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="638.0" y2="271.1" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="590.0" y1="188.0" x2="673.1" y2="236.0" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="478.0" y1="188.0" x2="702.0" y2="188.0" stroke="var(--svg-ink)" stroke-width="1.1" marker-end="url(#arr82)"/>
  <line x1="590.0" y1="298.0" x2="590.0" y2="80.0" stroke="var(--svg-ink)" stroke-width="1.1" marker-end="url(#arr82)"/>
  <text x="706.0" y="192.0" font-size="11" fill="var(--svg-ink)">x</text>
  <text x="597.0" y="78.0" font-size="11" fill="var(--svg-ink)">y</text>
  <text x="624.0" y="180.0" font-size="10" fill="var(--svg-muted)">r</text>
  <text x="624.0" y="202.0" font-size="10" fill="var(--svg-amber)">θ</text>
  <text x="676" y="120" font-size="10" fill="var(--svg-accent)">ΔA ≈ rΔrΔθ</text>
  <line x1="676" y1="124" x2="648" y2="142" stroke="var(--svg-accent)" stroke-width="1" stroke-dasharray="2,2"/>
  <text x="424" y="318" font-size="10" fill="var(--svg-muted)">J = [[cosθ, −r sinθ], [sinθ, r cosθ]]，det J = r</text>
  <text x="400" y="348" font-size="11" fill="var(--svg-ink)" text-anchor="middle">一般换元：dx dy = |det J| du dv；极坐标下 |det J| = r，故 dx dy = r dr dθ</text>
</svg>
```

**算例**：计算 $\displaystyle\iint_{x^2+y^2\le1}e^{-(x^2+y^2)}\,dx\,dy$。在极坐标下区域为 $0\le r\le1$、$0\le\theta\le2\pi$，且 $x^2+y^2=r^2$：

$$
\iint_{x^2+y^2\le1}e^{-(x^2+y^2)}\,dx\,dy
=\int_0^{2\pi}\int_0^1 e^{-r^2}\,r\,dr\,d\theta
=2\pi\cdot\frac12(1-e^{-1})
=\pi(1-e^{-1})
\approx1.985865
$$

若忘记 $r$，会得到 $\int_0^{2\pi}\int_0^1 e^{-r^2}\,dr\,d\theta$，那是一个完全不同的积分，量纲也不对。使用极坐标时，应先画区域再定限：若区域包含原点，$r$ 通常从 $0$ 开始；若是圆环，$r$ 从内半径开始；$\theta$ 的范围由射线扫过区域的角度决定。对于偏心圆或由曲线围成的区域，还要把 $r$ 写成 $\theta$ 的函数，不能机械地套用固定上下限。另一个经典应用是高斯积分：令 $I=\int_{-\infty}^{\infty}e^{-x^2}dx$，则：

$$
I^2=\iint_{\mathbb{R}^2}e^{-(x^2+y^2)}\,dx\,dy
=\int_0^{2\pi}\int_0^{\infty}e^{-r^2}r\,dr\,d\theta
=\pi
$$

故 $I=\sqrt\pi$。这个结果在概率论与机器学习的高斯分布中反复出现。

## Python 数值验证：梯度、Hessian 与极坐标积分

下面的脚本用中心差分检验梯度，求 Hessian 的特征值并判断驻点类型，同时验证拉格朗日乘子法的解。

```python
import numpy as np

# 例 1：f(x,y) = x^2 + 3xy + y^2，在 (1,2) 处
def f(x, y):
    return x**2 + 3*x*y + y**2

def grad_f(x, y):
    return np.array([2*x + 3*y, 3*x + 2*y], dtype=float)

p = np.array([1.0, 2.0])
g = grad_f(*p)
h = 1e-6
fd = np.array([(f(p[0] + h, p[1]) - f(p[0] - h, p[1])) / (2*h),
               (f(p[0], p[1] + h) - f(p[0], p[1] - h)) / (2*h)])
print("grad at (1,2) =", g, " finite-diff =", np.round(fd, 6))
print("|grad| =", round(float(np.linalg.norm(g)), 6))
v = np.array([3.0, 4.0]) / 5.0
print("D_v f =", round(float(g @ v), 6), " unit steepest dir =", np.round(g / np.linalg.norm(g), 6))
print("f(1,2) =", f(*p), "; tangent plane: z = 11 + 8(x-1) + 7(y-2)")

# 例 2：g(x,y) = x^3 - 3xy + y^2，临界点与 Hessian 分类
def gfun(x, y):
    return x**3 - 3*x*y + y**2

def grad_g(x, y):
    return np.array([3*x**2 - 3*y, -3*x + 2*y], dtype=float)

def hess_g(x, y):
    return np.array([[6*x, -3.0], [-3.0, 2.0]])

print("\ncritical points of g(x,y) = x^3 - 3xy + y^2:")
for x, y in [(0.0, 0.0), (1.5, 2.25)]:
    H = hess_g(x, y)
    vals = np.linalg.eigvalsh(H)
    kind = ("positive definite -> local min" if np.all(vals > 0) else
            "negative definite -> local max" if np.all(vals < 0) else
            "indefinite -> saddle" if vals[0] < 0 < vals[1] else
            "semidefinite -> inconclusive")
    print(f"  ({x:g}, {y:g}): grad={np.round(grad_g(x, y), 8)}, f={gfun(x, y):.4f}, "
          f"det={np.linalg.det(H):.6f}, eig={np.round(vals, 6)} -> {kind}")

# 例 3：拉格朗日乘子法，max x + 2y s.t. x^2 + y^2 = 1
lam = np.sqrt(5) / 2
x, y = 1 / np.sqrt(5), 2 / np.sqrt(5)
print("\nLagrange: max x + 2y on x^2 + y^2 = 1")
print(f"  x={x:.6f}, y={y:.6f}, lambda={lam:.6f}, f={x + 2*y:.6f}")
```

运行输出：

```text
grad at (1,2) = [8. 7.]  finite-diff = [8. 7.]
|grad| = 10.630146
D_v f = 10.4  unit steepest dir = [0.752577 0.658505]
f(1,2) = 11.0 ; tangent plane: z = 11 + 8(x-1) + 7(y-2)

critical points of g(x,y) = x^3 - 3xy + y^2:
  (0, 0): grad=[0. 0.], f=0.0000, det=-9.000000, eig=[-2.162278  4.162278] -> indefinite -> saddle
  (1.5, 2.25): grad=[0. 0.], f=-1.6875, det=9.000000, eig=[ 0.890228 10.109772] -> positive definite -> local min

Lagrange: max x + 2y on x^2 + y^2 = 1
  x=0.447214, y=0.894427, lambda=1.118034, f=2.236068
```

中心差分与解析梯度在 $10^{-6}$ 精度上一致；Hessian 的特征值符号也与手算判别吻合。下面的脚本用极坐标中点法则计算圆盘积分，并验证极坐标映射的 Jacobian 行列式。

```python
import numpy as np

# 中点法则计算 ∬_{x^2+y^2<=1} exp(-(x^2+y^2)) dxdy
nr, nt = 400, 800
r = (np.arange(nr) + 0.5) / nr
theta = 2 * np.pi * (np.arange(nt) + 0.5) / nt
dr, dtheta = 1 / nr, 2 * np.pi / nt
R, _ = np.meshgrid(r, theta, indexing="ij")
val = np.sum(np.exp(-R**2) * R) * dr * dtheta
exact = np.pi * (1 - np.exp(-1))
print(f"midpoint = {val:.12f}")
print(f"exact    = {exact:.12f}")
print(f"abs err  = {abs(val - exact):.2e}")

# 极坐标映射的 Jacobian 行列式
def jacobian(r, theta):
    return np.array([[np.cos(theta), -r * np.sin(theta)],
                     [np.sin(theta),  r * np.cos(theta)]])

print("\ndet J(r, theta):")
for rr, tt in [(0.5, 0.0), (1.0, np.pi/4), (2.0, np.pi/2)]:
    print(f"  r={rr:g}, theta={tt:.4f}: det={np.linalg.det(jacobian(rr, tt)):.6f} (r={rr:g})")
```

运行输出：

```text
midpoint = 1.985867541989
exact    = 1.985865303799
abs err  = 2.24e-06

det J(r, theta):
  r=0.5, theta=0.0000: det=0.500000 (r=0.5)
  r=1, theta=0.7854: det=1.000000 (r=1)
  r=2, theta=1.5708: det=2.000000 (r=2)
```

中点法则的误差约为 $2.24\times10^{-6}$，与 $O(h^2)$ 的精度一致；三个采样点的 $\det J$ 都精确等于 $r$。把解析梯度、Hessian 特征值与数值差分放在一起对照，可以同时检查求导、线性代数和程序实现是否一致；这也是排查“梯度写错一个符号”这类 bug 的最快方式。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| :--- | :--- | :--- |
| 只检查 $y=mx$ 就断定二重极限存在 | 路径检验只能否定，不能证明；还有抛物线等曲路径 | 使用放缩、极坐标一致估计或 $\varepsilon$-$\delta$ 证明 |
| 看到两个偏导数存在就写 $f$ 可微 | 偏导只控制坐标轴方向，可能不连续 | 检查全微分定义，或验证偏导数连续 |
| 对不可微函数直接使用 $D_vf=\nabla f\cdot v$ | 该公式需要 $f$ 在点处可微 | 先证明可微性；必要时回到方向导数定义 |
| 方向向量 $v$ 不是单位向量却直接比较 $D_vf$ | 方向导数按 $\|v\|$ 缩放 | 比较最陡上升时先单位化 |
| Hessian 半定时仍下结论 | $D=0$ 时二阶项无法决定符号 | 改用高阶项或直接比较函数值，如 $x^4+y^4$ 与 $-x^4-y^4$ |
| 拉格朗日乘子法漏掉约束退化情形 | $\nabla g=0$ 时等高线可能不相切，KKT 失效 | 检查约束规范；必要时单独处理退化点 |
| KKT 中符号或互补松弛写错 | 混淆最大化/最小化与 $\le$、$\ge$ 约束 | 统一写成最小化与 $g_i\le0$，使用 $\lambda_i\ge0$、$\lambda_i g_i=0$ |
| 极坐标积分漏乘 $r$ 或写错角度范围 | 把 $dx\,dy$ 直接当成 $dr\,d\theta$ | 记住 $dx\,dy=r\,dr\,d\theta$，先画区域再定上下限 |

## 本章小结

- 多元极限要求沿所有路径都趋于同一值；路径反例可以否定极限，但证明存在需要统一的估计。
- 偏导存在不代表可微；可微性由全微分定义保证，$C^1$ 是可微的充分条件。方向导数为 $D_vf=\nabla f\cdot v$（$v$ 为单位向量），梯度方向是最陡上升方向。
- 梯度垂直于等高线；这一正交性是拉格朗日乘子法与 KKT 条件的几何基础。
- 雅可比矩阵是向量值函数的线性主部，复合映射的雅可比矩阵按链式法则相乘；其行列式衡量局部面积缩放。
- 二阶泰勒展开由 Hessian 控制；$H$ 正定、负定、不定分别对应局部极小、极大、鞍点，半定时需更高阶信息。
- 拉格朗日乘子法给出 $\nabla f=\lambda\nabla g$；KKT 将其推广到不等式约束，互补松弛刻画约束是否活跃。极坐标换元的面积元是 $r\,dr\,d\theta$，它来自 $\det J=r$。

## 动手练习与思考题

**练习 1**：判断下列极限是否存在，并说明理由：

（1）$\displaystyle\lim_{(x,y)\to(0,0)}\frac{x^2y}{x^4+y^2}$；（2）$\displaystyle\lim_{(x,y)\to(0,0)}\frac{xy}{\sqrt{x^2+y^2}}$；（3）$\displaystyle\lim_{(x,y)\to(0,0)}\frac{x^2-y^2}{x^2+y^2}$。

<details>
<summary>参考答案与解题思路</summary>

（1）不存在。沿 $y=kx^2$ 有 $f(x,kx^2)=\dfrac{k}{1+k^2}$，随 $k$ 变化；例如 $k=1$ 时为 $\frac12$，而沿 $y=0$ 时为 $0$。

（2）存在且等于 $0$。由 $|xy|\le\dfrac{x^2+y^2}{2}$ 得 $\left|\dfrac{xy}{\sqrt{x^2+y^2}}\right|\le\dfrac{\sqrt{x^2+y^2}}{2}\to0$，由夹逼定理即得。

（3）不存在。沿 $y=0$ 得 $1$，沿 $x=0$ 得 $-1$，不同路径给出不同极限。沿 $y=mx$ 得 $\dfrac{1-m^2}{1+m^2}$，也随 $m$ 变化。

</details>

**练习 2**：设 $z=f(x,y)=x^2+xy$，$x=r\cos\theta$、$y=r\sin\theta$。用链式法则求 $\dfrac{\partial z}{\partial r}$、$\dfrac{\partial z}{\partial\theta}$，并验证：

$$
\left(\frac{\partial z}{\partial r}\right)^2
+\left(\frac1r\frac{\partial z}{\partial\theta}\right)^2
=\|\nabla f\|^2
$$

在 $(r,\theta)=\left(2,\frac{\pi}{3}\right)$ 处验证等式。

<details>
<summary>参考答案与解题思路</summary>

先算 $f_x=2x+y$、$f_y=x$。链式法则给出：

$$
z_r=f_x\cos\theta+f_y\sin\theta,\qquad
z_\theta=-r f_x\sin\theta+r f_y\cos\theta
$$

在 $r=2$、$\theta=\frac{\pi}{3}$ 时，$x=1$、$y=\sqrt3$，故 $f_x=2+\sqrt3$、$f_y=1$。于是：

$$
z_r=(2+\sqrt3)\cdot\frac12+1\cdot\frac{\sqrt3}{2}=1+\sqrt3
$$

$$
z_\theta=-2(2+\sqrt3)\cdot\frac{\sqrt3}{2}+2\cdot1\cdot\frac12
=-2-2\sqrt3
$$

所以 $\dfrac1r z_\theta=-(1+\sqrt3)$，左边为 $2(1+\sqrt3)^2=8+4\sqrt3$。另一方面：

$$
\|\nabla f\|^2=(2+\sqrt3)^2+1=8+4\sqrt3
$$

等式成立。这正是“极坐标下梯度范数不变”的具体体现：径向导数与角向导数除以 $r$ 构成正交分解。

</details>

**练习 3**：求 $f(x,y)=x^3+y^3-3xy$ 的全部驻点，并用 Hessian 判断类型；计算各驻点处的函数值。

<details>
<summary>参考答案与解题思路</summary>

解方程组：

$$
f_x=3x^2-3y=0,\qquad f_y=3y^2-3x=0
$$

由第一式 $y=x^2$，代入第二式得 $3x^4-3x=0$，即 $x(x^3-1)=0$，故 $x=0$ 或 $x=1$。驻点为 $(0,0)$ 与 $(1,1)$。

Hessian 为：

$$
H=\begin{pmatrix}6x&-3\\-3&6y\end{pmatrix}
$$

在 $(0,0)$ 处，$H=\begin{pmatrix}0&-3\\-3&0\end{pmatrix}$，$D=-9<0$，是鞍点，$f(0,0)=0$。

在 $(1,1)$ 处，$H=\begin{pmatrix}6&-3\\-3&6\end{pmatrix}$，$D=36-9=27>0$ 且 $f_{xx}=6>0$，是严格局部极小点，$f(1,1)=1+1-3=-1$。

由于 $y=0$ 时 $f=x^3$ 在 $x\to\pm\infty$ 时分别趋于 $\pm\infty$，该函数无全局最小值，故 $(1,1)$ 只是局部极小点。

</details>

**练习 4**：完成下列三小题：

（1）用拉格朗日乘子法求 $f(x,y)=xy$ 在 $x^2+y^2=1$ 上的最大值与最小值；

（2）用 KKT 条件求 $\min x^2+y^2$，约束为 $x+y\ge2$；

（3）计算 $\displaystyle\iint_{x^2+y^2\le4}e^{-(x^2+y^2)}\,dx\,dy$。

<details>
<summary>参考答案与解题思路</summary>

若 $\lambda=0$，则 $y=2\lambda x=0$ 且 $x=2\lambda y=0$，与 $x^2+y^2=1$ 矛盾，故 $\lambda\ne0$。两式相乘得 $xy=4\lambda^2xy$，因此 $xy\ne0$（否则 $x=y=0$，同样矛盾），从而 $\lambda=\pm\frac12$。

当 $\lambda=\frac12$ 时 $y=x$，由约束得 $x=y=\pm\frac1{\sqrt2}$，$f=\frac12$；当 $\lambda=-\frac12$ 时 $y=-x$，得 $x=-y=\pm\frac1{\sqrt2}$，$f=-\frac12$。故最大值为 $\frac12$，在 $(\frac1{\sqrt2},\frac1{\sqrt2})$ 与 $(-\frac1{\sqrt2},-\frac1{\sqrt2})$ 处取得；最小值为 $-\frac12$，在 $(\frac1{\sqrt2},-\frac1{\sqrt2})$ 与 $(-\frac1{\sqrt2},\frac1{\sqrt2})$ 处取得。

（2）写成 $g=2-x-y\le0$，$\mathcal L=x^2+y^2+\lambda(2-x-y)$。驻点条件为 $2x-\lambda=0$、$2y-\lambda=0$，故 $x=y=\lambda/2$。若 $\lambda=0$，则 $x=y=0$，不满足 $x+y\ge2$；故约束活跃，$x+y=2$，从而 $x=y=1$、$\lambda=2\ge0$，补松弛条件 $\lambda(2-x-y)=0$ 成立。最小值为 $2$。

（3）极坐标下区域为 $0\le r\le2$、$0\le\theta\le2\pi$：

$$
\iint_{x^2+y^2\le4}e^{-(x^2+y^2)}\,dx\,dy
=\int_0^{2\pi}\int_0^2 e^{-r^2}r\,dr\,d\theta
=2\pi\cdot\frac12(1-e^{-4})
=\pi(1-e^{-4})
$$

</details>
