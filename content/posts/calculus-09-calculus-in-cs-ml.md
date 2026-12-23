---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 9
series_title: 微积分
tags: [微积分, 数学基础, 机器学习]
title: 微积分 09 · 微积分在计算机与机器学习中的实战
summary: 对比前向与反向自动微分，完整推导反向传播、Softmax+交叉熵梯度与梯度下降收敛步长上界，串起动量、牛顿法、KL/ELBO，并手写可运行的迷你自动微分引擎。
---

## 本章目标与前置知识

前八章建立了导数、级数、多元微分与约束优化；但现代机器学习框架不会手算梯度：它把模型写成一张计算图，反向遍历一次就得到全部参数的梯度。本章把微积分真正落到计算机上：先比较符号求导、数值差分与自动微分，再完整推导反向传播、Softmax 加交叉熵的梯度 $\hat y-y$ 与梯度下降的步长上界，随后讨论动量、牛顿法、KL 散度与 ELBO，最后手写一个可运行的迷你自动微分引擎 Micrograd。

读完本章你应当能够：

- 区分符号求导、数值差分与自动微分，解释前向模式与反向模式的复杂度差异。
- 完整推导反向传播的矩阵链式法则，并对两层网络手算梯度。
- 推导 Softmax 与交叉熵组合的梯度为 $\hat y-y$，并说明批量与数值稳定实现。
- 证明 $L$-光滑、$\mu$-强凸条件下梯度下降的下降引理、步长上界 $\eta<2/L$ 与线性收敛。
- 解释动量法、牛顿法与二阶曲率的关系，以及 KL 散度与 ELBO 的变分含义。
- 手写标量自动微分引擎，完成梯度校验并用它训练一个拟合 XOR 的小型神经网络。

前置知识为[微积分 03 · 导数、微分与求导法则完整证明](calculus-03-derivatives-rules.md)中的链式法则、[微积分 05 · 泰勒展开、余项推导与数值近似](calculus-05-taylor-error.md)中的二阶泰勒展开，以及[微积分 08 · 多元微积分、梯度 Hessian 与拉格朗日乘子](calculus-08-multivariable-lagrange.md)中的梯度、Hessian 与 KKT。代码使用 Python 与 `numpy`，Micrograd 部分只用标准库。

## 从符号求导到自动微分：前向模式与反向模式

求导有三条路线。**符号求导**按公式机械地变换表达式，例如把 $x^2y$ 变成 $2xy$，优点是得到精确公式，缺点是表达式会随复合层数迅速膨胀。**数值差分**用差商近似导数：

$$
f'(x)\approx\frac{f(x+h)-f(x)}{h}
$$

实现简单，但存在 $O(h)$ 截断误差与浮点抵消，且每个自变量都要重新求值；它最适合作为“梯度检查”的对照，而不是训练时的主算法。**自动微分**（Automatic Differentiation，AD）则把函数拆成基本运算，对计算图逐步应用链式法则；它既不像符号求导那样化简表达式，也不像数值差分那样丢弃精确性，得到的是机器精度下的导数值。

把 $f(x,y)=x^2y+e^y$ 在 $(x,y)=(3,2)$ 处写成计算图：

$$
u=x^2=9,\qquad v=uy=18,\qquad w=e^y\approx7.389056,\qquad f=v+w\approx25.389056
$$

前向模式给每个变量附加一个“切向量” $\dot x,\dot y$，沿箭头方向传播。例如取 $\dot x=1$、$\dot y=0$：

$$
\dot u=2x\dot x=6,\qquad
\dot v=\dot u\,y+u\dot y=12,\qquad
\dot w=e^y\dot y=0,\qquad
\dot f=\dot v+\dot w=12
$$

这给出 $\partial f/\partial x=12$。若要 $\partial f/\partial y$，需再取 $\dot x=0$、$\dot y=1$ 重跑一遍，得 $16.389056$。对 $n$ 个输入，前向模式求完整梯度通常要 $n$ 次传播，适合输入少、输出多的情形。

反向模式先做一次前向计算保存中间值，再为每个节点定义伴随 $\bar v=\partial L/\partial v$，从输出向输入反向传播：

$$
\bar f=1,\quad
\bar v=1,\quad
\bar w=1,\quad
\bar u=\bar v\,y=2,\quad
\bar y=\bar v\,u+\bar w\,e^y=9+7.389056=16.389056,\quad
\bar x=\bar u\,2x=12
$$

一次反向扫描就同时得到两个输入的梯度。一般地，对 $F:\mathbb{R}^n\to\mathbb{R}^m$，前向模式计算 Jacobian-向量积 $J_F(x)v$，反向模式计算向量-Jacobian 积 $J_F(x)^T u$；求完整 Jacobian 时，前向约需 $n$ 次传播，反向约需 $m$ 次。训练时损失是标量（$m=1$），参数却有 $n$ 维，因此反向模式的优势是压倒性的。

| 方法 | 精度 | 得到梯度的代价 | 典型用途 |
| :--- | :--- | :--- | :--- |
| 符号求导 | 精确表达式 | 表达式可能指数膨胀 | 公式推导、简化模型 |
| 数值差分 | $O(h)$ 截断 + 舍入 | 每个自变量一次求值 | 梯度检查、黑盒函数 |
| 自动微分（反向） | 浮点机器精度 | 与输入维数基本无关 | 神经网络训练 |

自动微分的精髓是把“求导”拆成一张图上局部规则的组合：加法把梯度原样分给两个输入，乘法把梯度乘以对方的值，初等函数则使用已知的局部导数。无论函数嵌套多深，只要这些局部规则正确、拓扑顺序正确，结果就与符号求导一致，只是不再化简表达式。这种“先分解、再组合”的思想，使 AD 既能处理复杂控制流，也能在 GPU 上并行执行。

```svg
<!-- caption: 图 9-1：同一计算图上的前向模式与反向模式：f=x²y+e^y 在 (x,y)=(3,2) 处；前向模式一次传播一个输入方向，求 ∂f/∂y 需第二次；反向模式一次反向扫描得到全部输入梯度 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr91" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="arr91r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-rose)"/>
    </marker>
    <marker id="arr91k" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="27" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">自动微分：前向模式与反向模式</text>
  <!-- left panel -->
  <rect x="16" y="44" width="376" height="286" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="64" font-size="12" font-weight="bold" fill="var(--svg-ink)">前向模式：求 ∂f/∂x（ẋ=1，ẏ=0）</text>
  <rect x="44" y="84" width="56" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="72.0" y="101" font-size="10" fill="var(--svg-ink)" text-anchor="middle">x = 3</text>
  <text x="72.0" y="118" font-size="10" font-weight="normal" fill="var(--svg-teal)" text-anchor="middle">ẋ = 1</text>
  <rect x="44" y="224" width="56" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="72.0" y="241" font-size="10" fill="var(--svg-ink)" text-anchor="middle">y = 2</text>
  <text x="72.0" y="258" font-size="10" font-weight="normal" fill="var(--svg-teal)" text-anchor="middle">ẏ = 0</text>
  <rect x="134" y="84" width="62" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="165.0" y="101" font-size="10" fill="var(--svg-ink)" text-anchor="middle">u = 9</text>
  <text x="165.0" y="118" font-size="10" font-weight="normal" fill="var(--svg-accent)" text-anchor="middle">u̇ = 6</text>
  <rect x="132" y="224" width="66" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="165.0" y="241" font-size="10" fill="var(--svg-ink)" text-anchor="middle">w = 7.389</text>
  <text x="165.0" y="258" font-size="10" font-weight="normal" fill="var(--svg-accent)" text-anchor="middle">ẇ = 0</text>
  <rect x="240" y="144" width="64" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.2"/>
  <text x="272.0" y="161" font-size="10" fill="var(--svg-ink)" text-anchor="middle">v = 18</text>
  <text x="272.0" y="178" font-size="10" font-weight="normal" fill="var(--svg-accent)" text-anchor="middle">v̇ = 12</text>
  <rect x="324" y="144" width="64" height="42" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="356.0" y="161" font-size="10" fill="var(--svg-ink)" text-anchor="middle">f = 25.389</text>
  <text x="356.0" y="178" font-size="10" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">ḟ = 12</text>
  <line x1="100" y1="105" x2="132" y2="105" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr91)"/>
  <line x1="100" y1="245" x2="130" y2="245" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr91)"/>
  <line x1="196" y1="112" x2="239" y2="155" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr91)"/>
  <line x1="100" y1="234" x2="239" y2="174" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr91)"/>
  <line x1="304" y1="165" x2="322" y2="165" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr91)"/>
  <line x1="198" y1="245" x2="324" y2="180" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#arr91)"/>
  <!-- op labels -->
  <text x="110" y="98" font-size="10" fill="var(--svg-muted)">x²</text>
  <text x="228" y="128" font-size="10" fill="var(--svg-muted)">×</text>
  <text x="157" y="196" font-size="10" fill="var(--svg-muted)">×</text>
  <text x="104" y="262" font-size="10" fill="var(--svg-muted)">e^y</text>
  <text x="313" y="156" font-size="10" fill="var(--svg-muted)">+</text>
  <text x="252" y="242" font-size="10" fill="var(--svg-muted)">+</text>
  <text x="32" y="316" font-size="11" fill="var(--svg-muted)">∂f/∂x = ḟ = 12；求 ∂f/∂y 需另设 ẋ=0、ẏ=1 再跑一遍</text>
  <!-- right panel -->
  <rect x="408" y="44" width="376" height="286" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="424" y="64" font-size="12" font-weight="bold" fill="var(--svg-ink)">反向模式：从 f̄=1 反向扫描，一次得到全部梯度</text>
  <rect x="436" y="84" width="56" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="464.0" y="101" font-size="10" fill="var(--svg-ink)" text-anchor="middle">x = 3</text>
  <text x="464.0" y="118" font-size="10" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">x̄ = 12</text>
  <rect x="436" y="224" width="56" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="464.0" y="241" font-size="10" fill="var(--svg-ink)" text-anchor="middle">y = 2</text>
  <text x="464.0" y="258" font-size="10" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">ȳ = 16.389</text>
  <rect x="526" y="84" width="62" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="557.0" y="101" font-size="10" fill="var(--svg-ink)" text-anchor="middle">u = 9</text>
  <text x="557.0" y="118" font-size="10" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">ū = 2</text>
  <rect x="524" y="224" width="66" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="557.0" y="241" font-size="10" fill="var(--svg-ink)" text-anchor="middle">w = 7.389</text>
  <text x="557.0" y="258" font-size="10" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">w̄ = 1</text>
  <rect x="632" y="144" width="64" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="664.0" y="161" font-size="10" fill="var(--svg-ink)" text-anchor="middle">v = 18</text>
  <text x="664.0" y="178" font-size="10" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">v̄ = 1</text>
  <rect x="716" y="144" width="64" height="42" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="748.0" y="161" font-size="10" fill="var(--svg-ink)" text-anchor="middle">f = 25.389</text>
  <text x="748.0" y="178" font-size="10" font-weight="bold" fill="var(--svg-rose)" text-anchor="middle">f̄ = 1</text>
  <line x1="716" y1="165" x2="698" y2="165" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr91r)"/>
  <line x1="716" y1="180" x2="590" y2="245" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr91r)"/>
  <line x1="632" y1="155" x2="590" y2="115" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr91r)"/>
  <line x1="632" y1="175" x2="492" y2="235" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr91r)"/>
  <line x1="524" y1="245" x2="494" y2="245" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr91r)"/>
  <line x1="526" y1="105" x2="494" y2="105" stroke="var(--svg-rose)" stroke-width="1.8" marker-end="url(#arr91r)"/>
  <!-- op labels -->
  <text x="694" y="156" font-size="10" fill="var(--svg-muted)">+</text>
  <text x="636" y="236" font-size="10" fill="var(--svg-muted)">+</text>
  <text x="607" y="123" font-size="10" fill="var(--svg-muted)">×</text>
  <text x="555" y="198" font-size="10" fill="var(--svg-muted)">×</text>
  <text x="501" y="262" font-size="10" fill="var(--svg-muted)">e^y</text>
  <text x="501" y="98" font-size="10" fill="var(--svg-muted)">x²</text>
  <text x="424" y="316" font-size="11" fill="var(--svg-muted)">一次反向遍历同时得到 x̄=12、ȳ=16.389</text>
  <text x="400" y="348" font-size="11" fill="var(--svg-ink)" text-anchor="middle">标量损失 + 高维参数：反向模式按输出个数计费，一次传播即可得到全部梯度</text>
</svg>
```

## 反向传播：计算图上的矩阵链式法则

把反向模式写成算法。设计算图是 DAG，节点 $v_1,\dots,v_N$ 按拓扑序排列，$L$ 是标量损失。先初始化 $\bar L=1$，再按逆拓扑序处理每个节点：若 $v=f(u_1,\dots,u_k)$，则对每个输入累加：

$$
\bar u_i \mathrel{+}= \bar v\,\frac{\partial f}{\partial u_i}
$$

这里用“累加”而不是“赋值”，是因为一个节点可能被多条边使用；链式法则要求把所有路径的贡献相加。处理完所有节点后，$\bar x$ 就是 $\partial L/\partial x$。

对单样本前向传播：

$$
z=Wx+b,\qquad a=\sigma(z),\qquad L=\frac12\|a-t\|^2
$$

其中 $W\in\mathbb{R}^{d_{\mathrm{out}}\times d_{\mathrm{in}}}$，$x\in\mathbb{R}^{d_{\mathrm{in}}}$，$\sigma$ 逐元素作用。若已知上游梯度 $\bar a=\partial L/\partial a$，则：

$$
\bar z=\bar a\odot\sigma'(z),\qquad
\bar W=\bar z x^T,\qquad
\bar b=\bar z,\qquad
\bar x=W^T\bar z
$$

**推导**：$z_i=\sum_j W_{ij}x_j+b_i$。由链式法则：

$$
\frac{\partial L}{\partial W_{ij}}
=\sum_k\frac{\partial L}{\partial z_k}\frac{\partial z_k}{\partial W_{ij}}
=\bar z_i x_j
$$

这正是外积 $\bar z x^T$ 的第 $(i,j)$ 元。同理 $\dfrac{\partial L}{\partial b_i}=\bar z_i$，而：

$$
\frac{\partial L}{\partial x_j}
=\sum_i\frac{\partial L}{\partial z_i}\frac{\partial z_i}{\partial x_j}
=\sum_i\bar z_i W_{ij}
=(W^T\bar z)_j
$$

对批量数据 $X\in\mathbb{R}^{d_{\mathrm{in}}\times B}$，令 $Z=WX+b\mathbf 1^T$，则：

$$
\bar W=\bar Z X^T,\qquad
\bar b=\bar Z\mathbf 1,\qquad
\bar X=W^T\bar Z
$$

若损失对批量取平均，则上游梯度中已含因子 $1/B$，更新参数时不再重复除。

**多层递归**：设第 $l$ 层 $z^l=W^la^{l-1}+b^l$、$a^l=\sigma(z^l)$，令 $\delta^l=\partial L/\partial z^l$。输出层：

$$
\delta^L=\frac{\partial L}{\partial a^L}\odot\sigma'(z^L)
$$

隐藏层：

$$
\delta^l=(W^{l+1})^T\delta^{l+1}\odot\sigma'(z^l)
$$

于是每层梯度为 $\bar W^l=\delta^l(a^{l-1})^T$、$\bar b^l=\delta^l$。反向传播就是把这套递推在计算图上执行一遍。

**完整算例**：取 $x=(1,0.5)^T$，$W_1=\begin{pmatrix}1&-1\\0.5&2\end{pmatrix}$，$b_1=(0,-3)^T$，$W_2=(2,-1)$，$b_2=0$，隐层用 ReLU，输出用 sigmoid，目标 $t=1$。前向：

$$
z_1=W_1x+b_1=\begin{pmatrix}0.5\\-1.5\end{pmatrix},\quad
a_1=\begin{pmatrix}0.5\\0\end{pmatrix},\quad
z_2=2\cdot0.5-1\cdot0=1
$$

$$
a_2=\sigma(1)\approx0.731059,\qquad
L=\frac12(a_2-1)^2\approx0.036165
$$

反向（数值保留六位）：

$$
\bar a_2=a_2-t\approx-0.268941,\qquad
\bar z_2=\bar a_2\,a_2(1-a_2)\approx-0.052877
$$

$$
\bar W_2=\bar z_2a_1^T=(-0.026439,\ 0),\qquad
\bar b_2=-0.052877,\qquad
\bar a_1=W_2^T\bar z_2=(-0.105754,\ 0.052877)
$$

第二个隐单元在 $z_1<0$ 处被 ReLU 截断，故 $\bar z_1=(-0.105754,0)$。继续：

$$
\bar W_1=\bar z_1x^T=\begin{pmatrix}-0.105754&-0.052877\\0&0\end{pmatrix},\quad
\bar b_1=\bar z_1,\quad
\bar x=W_1^T\bar z_1=(-0.105754,\ 0.105754)
$$

这些梯度与数值差分吻合；注意 $\bar W_1$ 的第二行全为零，正对应“死掉的”第二个 ReLU 单元。反向传播的代价并不在计算量，而在内存：为了得到每一层的局部导数，前向传播的中间激活值通常必须保留到反向阶段。批量越大、层数越深，激活占用越高，这正是训练大模型需要梯度检查点、混合精度与激活重计算的原因。

## Softmax 与交叉熵：梯度为什么是 $\hat y-y$

设 $z=(z_1,\dots,z_K)$ 是 $K$ 类 logits，Softmax 输出：

$$
p_i=\frac{e^{z_i}}{S},\qquad S=\sum_{j=1}^K e^{z_j}
$$

真实标签用 one-hot 向量 $y$ 表示，交叉熵损失为：

$$
L=-\sum_{i=1}^K y_i\log p_i
$$

先求 Softmax 的雅可比。当 $i=k$ 时：

$$
\frac{\partial p_i}{\partial z_i}
=\frac{e^{z_i}S-e^{z_i}e^{z_i}}{S^2}
=p_i(1-p_i)
$$

当 $i\ne k$ 时：

$$
\frac{\partial p_i}{\partial z_k}
=\frac{-e^{z_i}e^{z_k}}{S^2}
=-p_ip_k
$$

合写为：

$$
\frac{\partial p_i}{\partial z_k}=p_i(\delta_{ik}-p_k)
$$

现在对 $L$ 求导：

$$
\frac{\partial L}{\partial z_k}
=-\sum_i y_i\frac1{p_i}\frac{\partial p_i}{\partial z_k}
=-\sum_i y_i(\delta_{ik}-p_k)
=-y_k+p_k\sum_i y_i
=p_k-y_k
$$

最后一步用了 $\sum_i y_i=1$。于是对单样本：

$$
\frac{\partial L}{\partial z}=\hat y-y
$$

其中 $\hat y=p$。这个形式极其简洁：梯度就是“预测分布减真实分布”。对第 $k$ 类，若真实标签为 $k$，则 $y_k=1$，梯度为 $p_k-1<0$，梯度下降会把 $z_k$ 往上推；若真实标签不是 $k$，则 $y_k=0$，梯度为 $p_k>0$，会把 $z_k$ 往下压。

对批量 $Z\in\mathbb{R}^{K\times B}$，逐列做 Softmax 得 $P$，取平均损失时：

$$
\frac{\partial L}{\partial Z}=\frac{P-Y}{B}
$$

若取求和损失则去掉 $1/B$。此外 $\sum_k(p_k-y_k)=0$，说明所有 logits 同时加常数并不改变损失，这与 Softmax 的平移不变性一致。从信息论看，交叉熵 $-\sum y_i\log p_i$ 在 $y$ 为 one-hot 时就是负对数似然；最小化交叉熵等价于最大化正确类别的对数概率。梯度 $\hat y-y$ 恰好是“预测误差”，因此模型越自信地把错误类别的概率抬高，受到的修正力就越大。

**数值稳定**：直接计算 $e^{z_i}$ 可能溢出。实现时先减去每列最大值 $m$：

$$
\log p_i=z_i-m-\log\sum_j e^{z_j-m}
$$

交叉熵也可写成 $L=-z_y+\log\sum_j e^{z_j}$（$y$ 为真实类别），这就是 `logsumexp` 技巧。

```python
import numpy as np

def softmax(Z):
    Z = Z - Z.max(axis=0, keepdims=True)
    E = np.exp(Z)
    return E / E.sum(axis=0, keepdims=True)

def cross_entropy(Z, Y):
    P = softmax(Z)
    loss = -np.mean(np.sum(Y * np.log(P + 1e-12), axis=0))
    return loss, P

# 单样本：z=[2,1,0]，真实类别为第 2 类（索引 1）
z = np.array([[2.0], [1.0], [0.0]])
y = np.array([[0.0], [1.0], [0.0]])
loss, P = cross_entropy(z, y)
print("p =", np.round(P.ravel(), 6))
print("loss =", round(float(loss), 6))
print("p - y =", np.round((P - y).ravel(), 6))
print("sum of (p - y) =", round(float(np.abs((P - y).sum())), 12))

# 批量样本：解析梯度与中心差分对照
rng = np.random.default_rng(0)
Z = rng.normal(size=(3, 4))
Y = np.eye(3)[:, [0, 2, 1, 0]]
loss, P = cross_entropy(Z, Y)
G = (P - Y) / Z.shape[1]
eps = 1e-6
G_num = np.zeros_like(Z)
for k in range(3):
    for b in range(4):
        Zp, Zm = Z.copy(), Z.copy()
        Zp[k, b] += eps
        Zm[k, b] -= eps
        G_num[k, b] = (cross_entropy(Zp, Y)[0] - cross_entropy(Zm, Y)[0]) / (2 * eps)
print("batch loss =", round(float(loss), 6))
print("max |analytic - numeric| =", f"{np.max(np.abs(G - G_num)):.2e}")
```

运行输出：

```text
p = [0.665241 0.244728 0.090031]
loss = 1.407606
p - y = [ 0.665241 -0.755272  0.090031]
sum of (p - y) = 0.0
batch loss = 1.211015
max |analytic - numeric| = 7.76e-11
```

## 梯度下降的收敛性：$L$-光滑、强凸与步长上界

考虑无约束最小化 $\min_x f(x)$，迭代：

$$
x_{k+1}=x_k-\eta\nabla f(x_k)
$$

记 $g_k=\nabla f(x_k)$。称 $f$ 是 $L$-光滑的，若其梯度 $L$-Lipschitz：

$$
\|\nabla f(x)-\nabla f(y)\|\le L\|x-y\|
$$

等价地，对任意 $x,y$：

$$
f(y)\le f(x)+\nabla f(x)\cdot(y-x)+\frac L2\|y-x\|^2
$$

**下降引理**：取 $y=x_{k+1}=x_k-\eta g_k$，则：

$$
f(x_{k+1})
\le f(x_k)-\eta\left(1-\frac{L\eta}{2}\right)\|g_k\|^2
$$

**证明**：令 $\phi(t)=f(x_k+t(y-x_k))$。由链式法则与光滑性：

$$
\phi'(t)-\phi'(0)
=\bigl(\nabla f(x_k+t(y-x_k))-\nabla f(x_k)\bigr)\cdot(y-x_k)
\le Lt\|y-x_k\|^2
$$

对 $t\in[0,1]$ 积分得 $\phi(1)\le\phi(0)+\phi'(0)+\frac L2\|y-x_k\|^2$，即下降引理。代入 $y=x_k-\eta g_k$ 即得。

因此只要 $0<\eta<2/L$，就有 $1-L\eta/2>0$：若 $g_k\ne0$，函数值严格下降。当 $\eta=2/L$ 时一步到边界的例子 $f(x)=\frac12x^2$ 会把 $x$ 变为 $-x$，只在 $x=0$ 时停住；当 $\eta>2/L$ 时可能直接发散。这就是“步长上界 $2/L$”的来源。

若进一步假设 $f$ 是 $\mu$-强凸的（$\mu>0$）：

$$
f(y)\ge f(x)+\nabla f(x)\cdot(y-x)+\frac\mu2\|y-x\|^2
$$

则 $f$ 有唯一极小点 $x^*$，且：

$$
\|g\|^2\ge 2\mu\bigl(f(x)-f^*\bigr)
$$

**证明**：在强凸不等式里取 $y=x^*$，并令 $d=x-x^*$：

$$
f^*-f\ge g\cdot(-d)+\frac\mu2\|d\|^2
\Longrightarrow
f-f^*\le g\cdot d-\frac\mu2\|d\|^2
\le\|g\|\|d\|-\frac\mu2\|d\|^2
\le\frac{\|g\|^2}{2\mu}
$$

其中最后一步是对 $\|d\|$ 配平方。代入下降引理：

$$
f(x_{k+1})-f^*
\le\Bigl[1-2\mu\eta\Bigl(1-\frac{L\eta}{2}\Bigr)\Bigr]\bigl(f(x_k)-f^*\bigr)
$$

记 $\rho(\eta)=1-2\mu\eta(1-L\eta/2)$。当 $0<\eta<2/L$ 时，由 $u=L\eta\in(0,2)$ 得 $2\mu\eta(1-L\eta/2)=\frac{2\mu}{L}u(1-u/2)\le\frac{\mu}{L}<1$，故 $0<\rho<1$，函数值以几何速率收敛：

$$
f(x_k)-f^*\le\rho(\eta)^k\bigl(f(x_0)-f^*\bigr)
$$

这里的步长上界仍是 $\eta<2/L$；更精细的共强制分析可把步长选到 $\eta=2/(L+\mu)$，位于稳定区间内，并在二次函数上使各特征方向同时以 $(L-\mu)/(L+\mu)$ 的幅度衰减。注意 $L$ 控制的是“最陡方向”，$\mu$ 控制的是“最平方向”；条件数 $\kappa=L/\mu$ 越大，函数值沿平缓方向下降得越慢，这正是后面要引入动量和牛顿法的原因。

**算例**：取 $f(x)=\frac12(x_1^2+10x_2^2)$，则 $L=10$、$\mu=1$，$2/L=0.2$，最优步长 $2/(L+\mu)=2/11\approx0.181818$。从 $(1,1)$ 出发迭代 $20$ 步：

```python
import numpy as np

L, mu = 10.0, 1.0          # f(x) = 0.5 * (x1^2 + 10*x2^2)
def f(x):
    return 0.5 * (x[0]**2 + L * x[1]**2)

def grad(x):
    return np.array([x[0], L * x[1]])

eta_star = 2.0 / (L + mu)
print(f"L={L:g}, mu={mu:g}, 2/L={2/L:.4f}, optimal eta=2/(L+mu)={eta_star:.6f}")
for eta in [0.19, eta_star, 0.20, 0.21]:
    x = np.array([1.0, 1.0])
    for _ in range(20):
        x = x - eta * grad(x)
    print(f"eta={eta:.6f}: after 20 steps f={f(x):.6e}, x={np.round(x, 4)}")

# 动量法（heavy-ball）：v_{k+1} = beta*v_k + eta*grad(x_k)
eta, beta = 0.15, 0.5
x = np.array([1.0, 1.0])
v = np.zeros(2)
for _ in range(20):
    v = beta * v + eta * grad(x)
    x = x - v
print(f"momentum (eta={eta}, beta={beta}): after 20 steps f={f(x):.6e}, x={np.round(x, 4)}")
```

运行输出：

```text
L=10, mu=1, 2/L=0.2000, optimal eta=2/(L+mu)=0.181818
eta=0.190000: after 20 steps f=7.401365e-02, x=[0.0148 0.1216]
eta=0.181818: after 20 steps f=1.796204e-03, x=[0.0181 0.0181]
eta=0.200000: after 20 steps f=5.000066e+00, x=[0.0115 1.    ]
eta=0.210000: after 20 steps f=2.262963e+02, x=[0.009  6.7275]
momentum (eta=0.15, beta=0.5): after 20 steps f=5.059228e-06, x=[0.0008 0.001 ]
```

$\eta=0.2$ 时 $x_2$ 在 $\pm1$ 之间来回振荡，函数值停在 $5$ 附近；$\eta=0.21$ 时 $x_2$ 按 $1.1^k$ 增长，函数值迅速爆炸。$\eta=0.19$ 虽在稳定区间内，但最优步长 $0.181818$ 的收敛明显更快；而配合动量的 $0.15$ 步长在 $20$ 步后已达到 $5\times10^{-6}$。

## 动量法与牛顿法：一阶与二阶曲率

梯度下降只看当前梯度，遇到狭长峡谷会在陡峭方向来回震荡、在平缓方向缓慢前进。**动量法**（heavy-ball）引入速度：

$$
v_{k+1}=\beta v_k+\eta g_k,\qquad
x_{k+1}=x_k-v_{k+1}
$$

等价地 $x_{k+1}=x_k-\eta g_k+\beta(x_k-x_{k-1})$。速度对历史梯度做指数平均：在梯度方向一致的平缓方向不断累积、加速；在正负交替的陡峭方向互相抵消、抑制震荡。$\beta\in[0,1)$ 是摩擦系数，经典分析表明在二次函数上可把对条件数 $\kappa=L/\mu$ 的依赖从 $\kappa$ 改善到 $\sqrt\kappa$ 量级。Nesterov 加速梯度则用“前瞻点”处的梯度，对光滑凸函数可达到 $O(1/k^2)$ 的收敛速度。

**牛顿法**利用二阶曲率。对 $f$ 在 $x_k$ 处做二阶泰勒展开：

$$
f(x_k+d)\approx f(x_k)+g_k^Td+\frac12d^TH_kd
$$

对 $d$ 求导并令其为零，得牛顿方程 $H_kd=-g_k$，迭代为：

$$
x_{k+1}=x_k-H_k^{-1}g_k
$$

若 $H_k$ 正定，牛顿方向是下降方向；在严格局部极小点附近且 Hessian 连续可逆时，牛顿法具有局部二次收敛：

$$
\|x_{k+1}-x^*\|\le C\|x_k-x^*\|^2
$$

直观上，牛顿法用二次曲面拟合当前点附近的函数，因此能自动调整不同方向的步长：曲率大的方向走小步，曲率小的方向走大步。对二次函数，$H$ 是常数，牛顿法一步到达极小点。

**代价**：$n$ 维问题中 Hessian 有 $O(n^2)$ 个元素，求解 $Hd=-g$ 通常需 $O(n^3)$ 运算；深度学习中 $n$ 可达数亿，直接牛顿法不可行。常见替代是拟牛顿法（BFGS、L-BFGS，用历史梯度近似 $H$ 的逆）、高斯-牛顿法，以及按坐标缩放的自适应方法（如 Adam）。无论哪种，核心思想都是利用二阶或近似二阶信息抵消病态曲率。实际使用牛顿法时还必须配合阻尼或线搜索：当 Hessian 不正定或当前点离极小点较远时，原始牛顿步可能使函数值上升；只有当步长受控、Hessian 在极小点附近正定时，二次收敛的结论才成立。

对 $f(x,y)=\frac12(x^2+10y^2)$，从 $(1,1)$ 出发：梯度下降取 $\eta=0.09$ 时 $x_k=0.91^k$、$y_k=0.1^k$，$y$ 很快归零而 $x$ 缓慢爬行；牛顿法一步到 $(0,0)$；动量法（$\eta=0.15,\beta=0.5$）则沿谷底加速。

```svg
<!-- caption: 图 9-2：步长、曲率与加速：左图一维二次函数上 η=0.9、1.5 收敛而 η=2.1>2/L 发散；右图病态二次函数上 GD、动量法与牛顿法的轨迹，牛顿法利用二阶曲率一步到达极小点 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr92" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
    <clipPath id="clip92"><rect x="466" y="98" width="248" height="204"/></clipPath>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="27" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">步长、曲率与加速：从 η&lt;2/L 到动量与牛顿法</text>
  <!-- left panel -->
  <rect x="16" y="44" width="376" height="286" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="64" font-size="12" font-weight="bold" fill="var(--svg-ink)">一维二次函数：步长与收敛</text>
  <!-- axes -->
  <line x1="62" y1="195" x2="365" y2="195" stroke="var(--svg-ink)" stroke-width="1.1" marker-end="url(#arr92)"/>
  <line x1="68" y1="307" x2="68" y2="82" stroke="var(--svg-ink)" stroke-width="1.1" marker-end="url(#arr92)"/>
  <text x="370" y="199" font-size="11" fill="var(--svg-ink)">k</text>
  <text x="74" y="80" font-size="10" fill="var(--svg-muted)">x_k</text>
  <line x1="68" y1="125" x2="360" y2="125" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,4"/>
  <line x1="68" y1="265" x2="360" y2="265" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,4"/>
  <text x="60" y="129" font-size="10" fill="var(--svg-muted)" text-anchor="end">2</text>
  <text x="60" y="199" font-size="10" fill="var(--svg-muted)" text-anchor="end">0</text>
  <text x="60" y="269" font-size="10" fill="var(--svg-muted)" text-anchor="end">−2</text>
  <line x1="68" y1="195" x2="68" y2="200" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="74" y="214" font-size="10" fill="var(--svg-muted)" text-anchor="start">0</text>
  <line x1="124" y1="195" x2="124" y2="200" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="124" y="214" font-size="10" fill="var(--svg-muted)" text-anchor="middle">2</text>
  <line x1="180" y1="195" x2="180" y2="200" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="180" y="214" font-size="10" fill="var(--svg-muted)" text-anchor="middle">4</text>
  <line x1="236" y1="195" x2="236" y2="200" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="236" y="214" font-size="10" fill="var(--svg-muted)" text-anchor="middle">6</text>
  <line x1="292" y1="195" x2="292" y2="200" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="292" y="214" font-size="10" fill="var(--svg-muted)" text-anchor="middle">8</text>
  <line x1="348" y1="195" x2="348" y2="200" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="348" y="214" font-size="10" fill="var(--svg-muted)" text-anchor="middle">10</text>
  <path d="M 68.0,160.0 L 96.0,191.5 L 124.0,194.7 L 152.0,195.0 L 180.0,195.0 L 208.0,195.0 L 236.0,195.0 L 264.0,195.0 L 292.0,195.0 L 320.0,195.0 L 348.0,195.0" fill="none" stroke="var(--svg-green)" stroke-width="1.7" stroke-linejoin="round"/>
  <circle cx="68.0" cy="160.0" r="2.6" fill="var(--svg-green)"/>
  <circle cx="96.0" cy="191.5" r="2.6" fill="var(--svg-green)"/>
  <circle cx="124.0" cy="194.7" r="2.6" fill="var(--svg-green)"/>
  <circle cx="152.0" cy="195.0" r="2.6" fill="var(--svg-green)"/>
  <circle cx="180.0" cy="195.0" r="2.6" fill="var(--svg-green)"/>
  <circle cx="208.0" cy="195.0" r="2.6" fill="var(--svg-green)"/>
  <circle cx="236.0" cy="195.0" r="2.6" fill="var(--svg-green)"/>
  <circle cx="264.0" cy="195.0" r="2.6" fill="var(--svg-green)"/>
  <circle cx="292.0" cy="195.0" r="2.6" fill="var(--svg-green)"/>
  <circle cx="320.0" cy="195.0" r="2.6" fill="var(--svg-green)"/>
  <circle cx="348.0" cy="195.0" r="2.6" fill="var(--svg-green)"/>
  <path d="M 68.0,160.0 L 96.0,212.5 L 124.0,186.2 L 152.0,199.4 L 180.0,192.8 L 208.0,196.1 L 236.0,194.5 L 264.0,195.3 L 292.0,194.9 L 320.0,195.1 L 348.0,195.0" fill="none" stroke="var(--svg-amber)" stroke-width="1.7" stroke-linejoin="round"/>
  <circle cx="68.0" cy="160.0" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="96.0" cy="212.5" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="124.0" cy="186.2" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="152.0" cy="199.4" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="180.0" cy="192.8" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="208.0" cy="196.1" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="236.0" cy="194.5" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="264.0" cy="195.3" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="292.0" cy="194.9" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="320.0" cy="195.1" r="2.6" fill="var(--svg-amber)"/>
  <circle cx="348.0" cy="195.0" r="2.6" fill="var(--svg-amber)"/>
  <path d="M 68.0,160.0 L 96.0,233.5 L 124.0,152.6 L 152.0,241.6 L 180.0,143.8 L 208.0,251.4 L 236.0,133.0 L 264.0,263.2 L 292.0,120.0 L 320.0,277.5 L 348.0,104.2" fill="none" stroke="var(--svg-rose)" stroke-width="1.7" stroke-linejoin="round"/>
  <circle cx="68.0" cy="160.0" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="96.0" cy="233.5" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="124.0" cy="152.6" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="152.0" cy="241.6" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="180.0" cy="143.8" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="208.0" cy="251.4" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="236.0" cy="133.0" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="264.0" cy="263.2" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="292.0" cy="120.0" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="320.0" cy="277.5" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="348.0" cy="104.2" r="2.6" fill="var(--svg-rose)"/>
  <rect x="82" y="86" width="142" height="48" rx="5" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="0.8"/>
  <line x1="92" y1="99" x2="108" y2="99" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="114" y="103" font-size="10" fill="var(--svg-muted)">η=0.9：收敛</text>
  <line x1="92" y1="113" x2="108" y2="113" stroke="var(--svg-amber)" stroke-width="1.8"/>
  <text x="114" y="117" font-size="10" fill="var(--svg-muted)">η=1.5：振荡收敛</text>
  <line x1="92" y1="127" x2="108" y2="127" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <text x="114" y="131" font-size="10" fill="var(--svg-muted)">η=2.1：发散</text>
  <text x="32" y="322" font-size="10" fill="var(--svg-muted)">f(x)=x²/2，L=1；稳定条件 η&lt;2/L=2</text>
  <!-- right panel -->
  <rect x="408" y="44" width="376" height="286" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="424" y="64" font-size="12" font-weight="bold" fill="var(--svg-ink)">病态二次函数：GD、动量与牛顿</text>
  <line x1="632" y1="60" x2="648" y2="60" stroke="var(--svg-accent)" stroke-width="1.8"/>
  <text x="652" y="64" font-size="10" fill="var(--svg-muted)">GD</text>
  <line x1="684" y1="60" x2="700" y2="60" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="704" y="64" font-size="10" fill="var(--svg-muted)">动量</text>
  <line x1="738" y1="60" x2="754" y2="60" stroke="var(--svg-rose)" stroke-width="1.8"/>
  <text x="758" y="64" font-size="10" fill="var(--svg-muted)">牛顿</text>
  <!-- axes -->
  <line x1="460" y1="200" x2="722" y2="200" stroke="var(--svg-ink)" stroke-width="1.1" marker-end="url(#arr92)"/>
  <line x1="590" y1="306" x2="590" y2="90" stroke="var(--svg-ink)" stroke-width="1.1" marker-end="url(#arr92)"/>
  <text x="726" y="204" font-size="11" fill="var(--svg-ink)">x</text>
  <text x="598" y="96" font-size="11" fill="var(--svg-ink)">y</text>
  <line x1="515" y1="200" x2="515" y2="205" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="665" y1="200" x2="665" y2="205" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="590" y1="125" x2="585" y2="125" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="590" y1="275" x2="585" y2="275" stroke="var(--svg-muted)" stroke-width="1"/>
  <!-- contours of f=0.5*(x^2+10y^2), clipped -->
  <g clip-path="url(#clip92)">
    <path d="M 643.0,200.0 L 642.9,198.7 L 642.4,197.4 L 641.6,196.1 L 640.4,194.8 L 639.0,193.6 L 637.3,192.4 L 635.2,191.2 L 632.9,190.1 L 630.3,189.1 L 627.5,188.1 L 624.4,187.2 L 621.2,186.4 L 617.7,185.7 L 614.1,185.1 L 610.3,184.5 L 606.4,184.1 L 602.4,183.7 L 598.3,183.4 L 594.2,183.3 L 590.0,183.2 L 585.8,183.3 L 581.7,183.4 L 577.6,183.7 L 573.6,184.1 L 569.7,184.5 L 565.9,185.1 L 562.3,185.7 L 558.8,186.4 L 555.6,187.2 L 552.5,188.1 L 549.7,189.1 L 547.1,190.1 L 544.8,191.2 L 542.7,192.4 L 541.0,193.6 L 539.6,194.8 L 538.4,196.1 L 537.6,197.4 L 537.1,198.7 L 537.0,200.0 L 537.1,201.3 L 537.6,202.6 L 538.4,203.9 L 539.6,205.2 L 541.0,206.4 L 542.7,207.6 L 544.8,208.8 L 547.1,209.9 L 549.7,210.9 L 552.5,211.9 L 555.6,212.8 L 558.8,213.6 L 562.3,214.3 L 565.9,214.9 L 569.7,215.5 L 573.6,215.9 L 577.6,216.3 L 581.7,216.6 L 585.8,216.7 L 590.0,216.8 L 594.2,216.7 L 598.3,216.6 L 602.4,216.3 L 606.4,215.9 L 610.3,215.5 L 614.1,214.9 L 617.7,214.3 L 621.2,213.6 L 624.4,212.8 L 627.5,211.9 L 630.3,210.9 L 632.9,209.9 L 635.2,208.8 L 637.3,207.6 L 639.0,206.4 L 640.4,205.2 L 641.6,203.9 L 642.4,202.6 L 642.9,201.3 L 643.0,200.0" fill="none" stroke="var(--svg-border)" stroke-width="1"/>
    <path d="M 665.0,200.0 L 664.8,198.1 L 664.1,196.3 L 662.9,194.5 L 661.3,192.7 L 659.3,190.9 L 656.8,189.2 L 653.9,187.6 L 650.7,186.1 L 647.0,184.6 L 643.0,183.2 L 638.7,182.0 L 634.1,180.8 L 629.2,179.8 L 624.0,178.9 L 618.7,178.1 L 613.2,177.4 L 607.5,176.9 L 601.7,176.6 L 595.9,176.4 L 590.0,176.3 L 584.1,176.4 L 578.3,176.6 L 572.5,176.9 L 566.8,177.4 L 561.3,178.1 L 556.0,178.9 L 550.8,179.8 L 545.9,180.8 L 541.3,182.0 L 537.0,183.2 L 533.0,184.6 L 529.3,186.1 L 526.1,187.6 L 523.2,189.2 L 520.7,190.9 L 518.7,192.7 L 517.1,194.5 L 515.9,196.3 L 515.2,198.1 L 515.0,200.0 L 515.2,201.9 L 515.9,203.7 L 517.1,205.5 L 518.7,207.3 L 520.7,209.1 L 523.2,210.8 L 526.1,212.4 L 529.3,213.9 L 533.0,215.4 L 537.0,216.8 L 541.3,218.0 L 545.9,219.2 L 550.8,220.2 L 556.0,221.1 L 561.3,221.9 L 566.8,222.6 L 572.5,223.1 L 578.3,223.4 L 584.1,223.6 L 590.0,223.7 L 595.9,223.6 L 601.7,223.4 L 607.5,223.1 L 613.2,222.6 L 618.7,221.9 L 624.0,221.1 L 629.2,220.2 L 634.1,219.2 L 638.7,218.0 L 643.0,216.8 L 647.0,215.4 L 650.7,213.9 L 653.9,212.4 L 656.8,210.8 L 659.3,209.1 L 661.3,207.3 L 662.9,205.5 L 664.1,203.7 L 664.8,201.9 L 665.0,200.0" fill="none" stroke="var(--svg-border)" stroke-width="1"/>
    <path d="M 696.1,200.0 L 695.7,197.4 L 694.8,194.8 L 693.1,192.2 L 690.9,189.6 L 688.0,187.2 L 684.5,184.8 L 680.4,182.5 L 675.8,180.3 L 670.7,178.2 L 665.0,176.3 L 658.9,174.5 L 652.3,172.9 L 645.4,171.4 L 638.2,170.1 L 630.6,169.0 L 622.8,168.1 L 614.8,167.4 L 606.6,166.9 L 598.3,166.6 L 590.0,166.5 L 581.7,166.6 L 573.4,166.9 L 565.2,167.4 L 557.2,168.1 L 549.4,169.0 L 541.8,170.1 L 534.6,171.4 L 527.7,172.9 L 521.1,174.5 L 515.0,176.3 L 509.3,178.2 L 504.2,180.3 L 499.6,182.5 L 495.5,184.8 L 492.0,187.2 L 489.1,189.6 L 486.9,192.2 L 485.2,194.8 L 484.3,197.4 L 483.9,200.0 L 484.3,202.6 L 485.2,205.2 L 486.9,207.8 L 489.1,210.4 L 492.0,212.8 L 495.5,215.2 L 499.6,217.5 L 504.2,219.7 L 509.3,221.8 L 515.0,223.7 L 521.1,225.5 L 527.7,227.1 L 534.6,228.6 L 541.8,229.9 L 549.4,231.0 L 557.2,231.9 L 565.2,232.6 L 573.4,233.1 L 581.7,233.4 L 590.0,233.5 L 598.3,233.4 L 606.6,233.1 L 614.8,232.6 L 622.8,231.9 L 630.6,231.0 L 638.2,229.9 L 645.4,228.6 L 652.3,227.1 L 658.9,225.5 L 665.0,223.7 L 670.7,221.8 L 675.8,219.7 L 680.4,217.5 L 684.5,215.2 L 688.0,212.8 L 690.9,210.4 L 693.1,207.8 L 694.8,205.2 L 695.7,202.6 L 696.1,200.0" fill="none" stroke="var(--svg-border)" stroke-width="1"/>
    <path d="M 740.0,200.0 L 739.5,196.3 L 738.2,192.6 L 735.9,188.9 L 732.7,185.3 L 728.6,181.8 L 723.7,178.5 L 717.9,175.2 L 711.4,172.1 L 704.1,169.2 L 696.1,166.5 L 687.4,163.9 L 678.2,161.6 L 668.4,159.6 L 658.1,157.7 L 647.4,156.2 L 636.4,154.9 L 625.0,153.9 L 613.5,153.1 L 601.8,152.7 L 590.0,152.6 L 578.2,152.7 L 566.5,153.1 L 555.0,153.9 L 543.6,154.9 L 532.6,156.2 L 521.9,157.7 L 511.6,159.6 L 501.8,161.6 L 492.6,163.9 L 483.9,166.5 L 475.9,169.2 L 468.6,172.1 L 462.1,175.2 L 456.3,178.5 L 451.4,181.8 L 447.3,185.3 L 444.1,188.9 L 441.8,192.6 L 440.5,196.3 L 440.0,200.0 L 440.5,203.7 L 441.8,207.4 L 444.1,211.1 L 447.3,214.7 L 451.4,218.2 L 456.3,221.5 L 462.1,224.8 L 468.6,227.9 L 475.9,230.8 L 483.9,233.5 L 492.6,236.1 L 501.8,238.4 L 511.6,240.4 L 521.9,242.3 L 532.6,243.8 L 543.6,245.1 L 555.0,246.1 L 566.5,246.9 L 578.2,247.3 L 590.0,247.4 L 601.8,247.3 L 613.5,246.9 L 625.0,246.1 L 636.4,245.1 L 647.4,243.8 L 658.1,242.3 L 668.4,240.4 L 678.2,238.4 L 687.4,236.1 L 696.1,233.5 L 704.1,230.8 L 711.4,227.9 L 717.9,224.8 L 723.7,221.5 L 728.6,218.2 L 732.7,214.7 L 735.9,211.1 L 738.2,207.4 L 739.5,203.7 L 740.0,200.0" fill="none" stroke="var(--svg-border)" stroke-width="1"/>
    <path d="M 773.7,200.0 L 773.1,195.4 L 771.4,190.9 L 768.6,186.4 L 764.7,182.0 L 759.7,177.8 L 753.7,173.6 L 746.6,169.6 L 738.6,165.9 L 729.7,162.3 L 719.9,158.9 L 709.3,155.8 L 698.0,153.0 L 686.0,150.5 L 673.4,148.2 L 660.3,146.3 L 646.8,144.7 L 632.9,143.5 L 618.7,142.6 L 604.4,142.1 L 590.0,141.9 L 575.6,142.1 L 561.3,142.6 L 547.1,143.5 L 533.2,144.7 L 519.7,146.3 L 506.6,148.2 L 494.0,150.5 L 482.0,153.0 L 470.7,155.8 L 460.1,158.9 L 450.3,162.3 L 441.4,165.9 L 433.4,169.6 L 426.3,173.6 L 420.3,177.8 L 415.3,182.0 L 411.4,186.4 L 408.6,190.9 L 406.9,195.4 L 406.3,200.0 L 406.9,204.6 L 408.6,209.1 L 411.4,213.6 L 415.3,218.0 L 420.3,222.2 L 426.3,226.4 L 433.4,230.4 L 441.4,234.1 L 450.3,237.7 L 460.1,241.1 L 470.7,244.2 L 482.0,247.0 L 494.0,249.5 L 506.6,251.8 L 519.7,253.7 L 533.2,255.3 L 547.1,256.5 L 561.3,257.4 L 575.6,257.9 L 590.0,258.1 L 604.4,257.9 L 618.7,257.4 L 632.9,256.5 L 646.8,255.3 L 660.3,253.7 L 673.4,251.8 L 686.0,249.5 L 698.0,247.0 L 709.3,244.2 L 719.9,241.1 L 729.7,237.7 L 738.6,234.1 L 746.6,230.4 L 753.7,226.4 L 759.7,222.2 L 764.7,218.0 L 768.6,213.6 L 771.4,209.1 L 773.1,204.6 L 773.7,200.0" fill="none" stroke="var(--svg-border)" stroke-width="1"/>
    <path d="M 838.7,200.0 L 838.0,193.8 L 835.7,187.7 L 831.9,181.6 L 826.6,175.7 L 819.8,169.9 L 811.6,164.3 L 802.1,158.9 L 791.2,153.8 L 779.1,148.9 L 765.9,144.4 L 751.5,140.2 L 736.2,136.4 L 720.0,132.9 L 702.9,129.9 L 685.2,127.3 L 666.9,125.2 L 648.1,123.5 L 628.9,122.3 L 609.5,121.6 L 590.0,121.3 L 570.5,121.6 L 551.1,122.3 L 531.9,123.5 L 513.1,125.2 L 494.8,127.3 L 477.1,129.9 L 460.0,132.9 L 443.8,136.4 L 428.5,140.2 L 414.1,144.4 L 400.9,148.9 L 388.8,153.8 L 377.9,158.9 L 368.4,164.3 L 360.2,169.9 L 353.4,175.7 L 348.1,181.6 L 344.3,187.7 L 342.0,193.8 L 341.3,200.0 L 342.0,206.2 L 344.3,212.3 L 348.1,218.4 L 353.4,224.3 L 360.2,230.1 L 368.4,235.7 L 377.9,241.1 L 388.8,246.2 L 400.9,251.1 L 414.1,255.6 L 428.5,259.8 L 443.8,263.6 L 460.0,267.1 L 477.1,270.1 L 494.8,272.7 L 513.1,274.8 L 531.9,276.5 L 551.1,277.7 L 570.5,278.4 L 590.0,278.7 L 609.5,278.4 L 628.9,277.7 L 648.1,276.5 L 666.9,274.8 L 685.2,272.7 L 702.9,270.1 L 720.0,267.1 L 736.2,263.6 L 751.5,259.8 L 765.9,255.6 L 779.1,251.1 L 791.2,246.2 L 802.1,241.1 L 811.6,235.7 L 819.8,230.1 L 826.6,224.3 L 831.9,218.4 L 835.7,212.3 L 838.0,206.2 L 838.7,200.0" fill="none" stroke="var(--svg-border)" stroke-width="1"/>
  </g>
  <path d="M 665.0,125.0 L 658.2,192.5 L 652.1,199.2 L 646.5,199.9 L 641.4,200.0 L 636.8,200.0 L 632.6,200.0 L 628.8,200.0 L 625.3,200.0 L 622.1,200.0 L 619.2,200.0 L 616.6,200.0 L 614.2,200.0" fill="none" stroke="var(--svg-accent)" stroke-width="1.8" stroke-linejoin="round"/>
  <circle cx="665.0" cy="125.0" r="2.5" fill="var(--svg-accent)"/>
  <circle cx="652.1" cy="199.2" r="2.5" fill="var(--svg-accent)"/>
  <circle cx="641.4" cy="200.0" r="2.5" fill="var(--svg-accent)"/>
  <circle cx="632.6" cy="200.0" r="2.5" fill="var(--svg-accent)"/>
  <circle cx="625.3" cy="200.0" r="2.5" fill="var(--svg-accent)"/>
  <circle cx="619.2" cy="200.0" r="2.5" fill="var(--svg-accent)"/>
  <circle cx="614.2" cy="200.0" r="2.5" fill="var(--svg-accent)"/>
  <path d="M 665.0,125.0 L 653.8,237.5 L 638.6,237.5 L 623.7,181.2 L 611.2,181.2 L 601.8,209.4 L 595.3,209.4 L 591.3,195.3 L 589.1,195.3 L 588.1,202.3 L 587.9,202.3 L 588.1,198.8 L 588.5,198.8" fill="none" stroke="var(--svg-green)" stroke-width="1.8" stroke-linejoin="round"/>
  <circle cx="665.0" cy="125.0" r="2.5" fill="var(--svg-green)"/>
  <circle cx="638.6" cy="237.5" r="2.5" fill="var(--svg-green)"/>
  <circle cx="611.2" cy="181.2" r="2.5" fill="var(--svg-green)"/>
  <circle cx="595.3" cy="209.4" r="2.5" fill="var(--svg-green)"/>
  <circle cx="589.1" cy="195.3" r="2.5" fill="var(--svg-green)"/>
  <circle cx="587.9" cy="202.3" r="2.5" fill="var(--svg-green)"/>
  <circle cx="588.5" cy="198.8" r="2.5" fill="var(--svg-green)"/>
  <line x1="665" y1="125" x2="596" y2="194" stroke="var(--svg-rose)" stroke-width="2.4" marker-end="url(#arr92)"/>
  <circle cx="665" cy="125" r="4.2" fill="var(--svg-ink)"/>
  <circle cx="590" cy="200" r="3.8" fill="var(--svg-green)"/>
  <text x="674" y="119" font-size="10" fill="var(--svg-ink)">x_0</text>
  <text x="424" y="322" font-size="10" fill="var(--svg-muted)">f=½(x²+10y²)，L=10，μ=1；等高线在 y 方向更陡</text>
  <text x="400" y="348" font-size="11" fill="var(--svg-ink)" text-anchor="middle">GD 沿平缓方向缓慢爬行；动量利用历史梯度加速；牛顿用二阶曲率一步到达极小点</text>
  <rect x="596" y="206" width="24" height="16" rx="3" fill="var(--svg-surface-alt)" opacity="0.92"/>
  <text x="608" y="219" font-size="10" fill="var(--svg-green)" text-anchor="middle">x*</text>
</svg>
```

## KL 散度与 ELBO：变分推断的微积分直觉

**KL 散度**衡量两个概率分布 $p$、$q$ 的差异。离散情形：

$$
\mathrm{KL}(p\Vert q)=\sum_i p_i\log\frac{p_i}{q_i}
$$

连续情形把求和换成积分。约定 $0\log0=0$。KL 非负，可由 Jensen 不等式直接证明：

$$
-\mathrm{KL}(p\Vert q)
=\mathbb E_p\!\left[\log\frac{q}{p}\right]
\le\log\mathbb E_p\!\left[\frac{q}{p}\right]
=\log1=0
$$

等号成立当且仅当 $p=q$（几乎处处）。注意 KL 不对称：例如 $p=\mathrm{Bern}(0.9)$、$q=\mathrm{Bern}(0.5)$ 时：

$$
\mathrm{KL}(p\Vert q)=0.9\log\frac{0.9}{0.5}+0.1\log\frac{0.1}{0.5}\approx0.368064
$$

交换 $p,q$ 得 $0.510826$。因此 KL 不是距离，不能直接套用三角不等式。

**ELBO** 来自含隐变量的模型。设联合分布 $p(x,z)=p(z)p(x|z)$，边缘 $p(x)=\int p(x,z)dz$，后验 $p(z|x)$。对任意分布 $q(z)$：

$$
\log p(x)
=\log\int q(z)\frac{p(x,z)}{q(z)}\,dz
\ge\int q(z)\log\frac{p(x,z)}{q(z)}\,dz
=\mathrm{ELBO}(q)
$$

第一步是乘除 $q$ 并利用 $\int q=1$，第二步是 Jensen 不等式（$\log$ 为凹函数）。把 ELBO 拆开：

$$
\mathrm{ELBO}(q)
=\mathbb E_q[\log p(x|z)]-\mathrm{KL}\bigl(q(z)\Vert p(z)\bigr)
$$

即“重构项”减去“后验与先验的 KL 正则”。它与对数边际似然的差距正好是：

$$
\log p(x)-\mathrm{ELBO}(q)
=\mathrm{KL}\bigl(q(z)\Vert p(z|x)\bigr)\ge0
$$

所以最大化 ELBO 等价于让 $q(z)$ 逼近真实后验，同时得到 $\log p(x)$ 的下界；当 $q(z)=p(z|x)$ 时下界取等号。

**变分法视角**：把 ELBO 看作泛函 $J[q]=\int q\log(p(x,z)/q)dz$，约束 $\int q=1$。引入拉格朗日乘子 $\lambda$，令泛函导数为零：

$$
\log\frac{p(x,z)}{q(z)}-1+\lambda=0
\Longrightarrow
q(z)\propto p(x,z)
$$

归一化后 $q(z)=p(z|x)$。这就是“变分”二字的含义：在所有分布中寻找使下界最大的那个，最优解恰是后验。

在变分自编码器（VAE）中，编码器 $q_\phi(z|x)$ 与解码器 $p_\theta(x|z)$ 由神经网络参数化，目标就是最大化：

$$
\mathbb E_{q_\phi(z|x)}[\log p_\theta(x|z)]
-\mathrm{KL}\bigl(q_\phi(z|x)\Vert p(z)\bigr)
$$

第一项要求重构得好，第二项要求隐变量接近先验。为了对采样求梯度，使用重参数化 $z=\mu_\phi(x)+\sigma_\phi(x)\odot\epsilon$，$\epsilon\sim\mathcal N(0,I)$，把随机性移出可导路径——这又是链式法则与自动微分的直接应用。交叉熵与 KL 也有紧密联系：当真实分布为 $p$、模型为 $q$ 时，$\mathrm{KL}(p\Vert q)=-\mathbb E_p[\log q]+\mathbb E_p[\log p]$；第一项是交叉熵，第二项与模型无关，因此最小化交叉熵等价于最小化 KL。分类任务中用 Softmax 输出，正是把“学习分布”与“最小化 KL”统一起来。

```python
import math

def bern_kl(p, q):
    return p * math.log(p / q) + (1 - p) * math.log((1 - p) / (1 - q))

print(f"KL(Ber(0.9) || Ber(0.5)) = {bern_kl(0.9, 0.5):.6f}")
print(f"KL(Ber(0.5) || Ber(0.9)) = {bern_kl(0.5, 0.9):.6f}")

# 隐变量模型：p(z=1)=p(z=0)=0.5，p(x=1|z=1)=0.8，p(x=1|z=0)=0.2
# 观测 x=1：p(x=1)=0.5，后验 p(z=1|x=1)=0.8，联合 p(x=1,z)=[0.4, 0.1]
log_px = math.log(0.5)
print("\nq(z=1)   log p(x)    ELBO        KL(q||post)  ELBO+KL")
for q in [0.5, 0.8]:
    elbo = q * math.log(0.4 / q) + (1 - q) * math.log(0.1 / (1 - q))
    gap = bern_kl(q, 0.8)
    print(f"{q:5.2f}    {log_px:8.6f}   {elbo:8.6f}    {gap:8.6f}     {elbo + gap:8.6f}")
```

运行输出：

```text
KL(Ber(0.9) || Ber(0.5)) = 0.368064
KL(Ber(0.5) || Ber(0.9)) = 0.510826

q(z=1)   log p(x)    ELBO        KL(q||post)  ELBO+KL
 0.50    -0.693147   -0.916291    0.223144     -0.693147
 0.80    -0.693147   -0.693147    0.000000     -0.693147
```

$q$ 取真实后验 $0.8$ 时 KL 为零、ELBO 等于 $\log p(x)$；$q=0.5$ 时下界变松，但 $\mathrm{ELBO}+\mathrm{KL}$ 仍精确等于 $\log p(x)$。

## 手写迷你自动微分引擎 Micrograd

下面用纯 Python 实现一个标量版反向自动微分引擎，并用它训练一个 $2\to4\to1$ 的 MLP 拟合 XOR。每个 `Value` 节点保存前向值 `data`、梯度 `grad`、子节点以及局部反向函数 `_backward`；`backward()` 先做拓扑排序，再从输出向输入依次执行局部反向。需要特别注意的是局部反向里用 `+=` 累加梯度，因为同一节点可能被多个父节点使用。

```python
import math
import random


class Value:
    """标量自动微分节点：data 是前向值，grad 是 ∂L/∂node。"""

    def __init__(self, data, children=(), op=""):
        self.data = float(data)
        self.grad = 0.0
        self._prev = tuple(children)
        self._op = op
        self._backward = lambda: None

    def __add__(self, other):
        other = other if isinstance(other, Value) else Value(other)
        out = Value(self.data + other.data, (self, other), "+")

        def _backward():
            self.grad += out.grad
            other.grad += out.grad

        out._backward = _backward
        return out

    def __mul__(self, other):
        other = other if isinstance(other, Value) else Value(other)
        out = Value(self.data * other.data, (self, other), "*")

        def _backward():
            self.grad += other.data * out.grad
            other.grad += self.data * out.grad

        out._backward = _backward
        return out

    def __pow__(self, exponent):
        assert isinstance(exponent, (int, float))
        out = Value(self.data ** exponent, (self,), f"**{exponent}")

        def _backward():
            self.grad += exponent * (self.data ** (exponent - 1)) * out.grad

        out._backward = _backward
        return out

    def __neg__(self):
        return self * -1

    def __sub__(self, other):
        return self + (-other)

    def __radd__(self, other):
        return self + other

    def __rmul__(self, other):
        return self * other

    def __rsub__(self, other):
        return (-self) + other

    def __truediv__(self, other):
        return self * (other ** -1)

    def __rtruediv__(self, other):
        return other * (self ** -1)

    def backward(self):
        topo, visited = [], set()

        def build(v):
            if v not in visited:
                visited.add(v)
                for child in v._prev:
                    build(child)
                topo.append(v)

        build(self)
        self.grad = 1.0
        for node in reversed(topo):
            node._backward()


def exp(x):
    out = Value(math.exp(x.data), (x,), "exp")

    def _backward():
        x.grad += out.data * out.grad

    out._backward = _backward
    return out


def tanh(x):
    t = math.tanh(x.data)
    out = Value(t, (x,), "tanh")

    def _backward():
        x.grad += (1 - t * t) * out.grad

    out._backward = _backward
    return out


def relu(x):
    out = Value(max(0.0, x.data), (x,), "relu")

    def _backward():
        x.grad += (1.0 if out.data > 0 else 0.0) * out.grad

    out._backward = _backward
    return out


# 1) 梯度校验：f(x,y) = x*y + x^2*tanh(y) + exp(x*y)
x, y = Value(1.5), Value(-0.5)
z = x * y + x**2 * tanh(y) + exp(x * y)
z.backward()

def raw_f(a, b):
    return a * b + a * a * math.tanh(b) + math.exp(a * b)

h = 1e-6
num_x = (raw_f(1.5 + h, -0.5) - raw_f(1.5 - h, -0.5)) / (2 * h)
num_y = (raw_f(1.5, -0.5 + h) - raw_f(1.5, -0.5 - h)) / (2 * h)
print(f"grad check x: analytic={x.grad:.9f}, numeric={num_x:.9f}")
print(f"grad check y: analytic={y.grad:.9f}, numeric={num_y:.9f}")

# 2) 用同一引擎训练一个 2-4-1 的 MLP 拟合 XOR
random.seed(42)
X = [[0.0, 0.0], [0.0, 1.0], [1.0, 0.0], [1.0, 1.0]]
Y = [0.0, 1.0, 1.0, 0.0]
hidden = 4

W1 = [[Value(random.uniform(-1, 1)) for _ in range(2)] for _ in range(hidden)]
b1 = [Value(0.0) for _ in range(hidden)]
W2 = [Value(random.uniform(-1, 1)) for _ in range(hidden)]
b2 = Value(0.0)
params = [w for row in W1 for w in row] + b1 + W2 + [b2]

def forward(inp):
    h = [tanh(W1[i][0] * inp[0] + W1[i][1] * inp[1] + b1[i]) for i in range(hidden)]
    out = b2
    for i in range(hidden):
        out = out + W2[i] * h[i]
    return out

def loss_fn():
    loss = Value(0.0)
    for inp, target in zip(X, Y):
        diff = forward(inp) - target
        loss = loss + diff**2
    return loss * (1.0 / len(X))

for step in range(801):
    loss = loss_fn()
    if step in (0, 100, 200, 400, 800):
        preds = [round(forward(inp).data, 3) for inp in X]
        print(f"step {step:4d}: loss={loss.data:.3e} preds={preds}")
    for p in params:
        p.grad = 0.0
    loss.backward()
    for p in params:
        p.data -= 0.2 * p.grad
```

运行输出：

```text
grad check x: analytic=-2.122534748, numeric=-2.122534748
grad check y: analytic=3.978057228, numeric=3.978057228
step    0: loss=3.350e-01 preds=[0.0, 0.39, 0.113, 0.427]
step  100: loss=1.101e-02 preds=[0.067, 0.883, 0.915, 0.137]
step  200: loss=1.313e-05 preds=[0.002, 0.996, 0.997, 0.005]
step  400: loss=8.401e-12 preds=[0.0, 1.0, 1.0, 0.0]
step  800: loss=3.354e-24 preds=[0.0, 1.0, 1.0, 0.0]
```

梯度校验的解析值与数值差分在九位小数上一致，说明 `backward()` 的局部反向与拓扑顺序都正确；XOR 训练中损失从 $0.335$ 降到 $3.35\times10^{-24}$，四个样本的预测从 $[0,0.39,0.113,0.427]$ 收敛到 $[0,1,1,0]$。这个引擎只支持标量，递归拓扑排序在超大图上也可能触及递归深度限制；真实框架会使用张量化、迭代拓扑排序、内存复用与检查点。但反向传播的数学核心——链式法则、梯度累加、拓扑顺序——在这里已经完整出现。进一步扩展时，只需为更多初等函数补上局部反向规则，并把标量换成数组：加法、乘法、矩阵乘法分别对应广播与转置规则，反向模式的结构完全不变。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| :--- | :--- | :--- |
| 用数值差分训练大模型 | 每个参数都要多次求值，且受截断与舍入误差影响 | 用反向自动微分；差分只用于梯度检查 |
| 前向模式求高维参数梯度 | 每个输入方向都要一次传播，成本随参数个数线性增长 | 对标量损失改用反向模式 |
| 反向传播时直接写 `grad =` 而非 `grad +=` | 共享节点有多条路径，链式法则要求累加 | 局部反向统一使用 `+=`，迭代前清零 |
| 忘记除以批量大小或重复除 | 损失平均与梯度缩放不一致 | 统一约定损失取均值还是求和，检查梯度量级 |
| Softmax 直接取指数溢出 | logits 过大导致 `exp` 上溢 | 每列减最大值，使用 log-sum-exp |
| 把梯度 $\hat y-y$ 的符号写反 | 忘了交叉熵前的负号或 $L$ 对 logits 的导数 | 用单样本 $[2,1,0]$ 做有限差分校验 |
| 步长 $\eta\ge2/L$ 仍期望收敛 | 下降引理的系数非正，可能震荡或发散 | 估计 $L$ 并取 $\eta<2/L$；强凸时可用 $2/(L+\mu)$ |
| 对非正定 Hessian 直接用牛顿步 | 牛顿方向可能不是下降方向 | 用阻尼、正则化或线搜索；检查 Hessian 正定性 |
| 把 KL 当成对称距离 | KL 不满足对称性与三角不等式 | 明确方向 $\mathrm{KL}(p\Vert q)$，必要时用对称化版本 |
| 把 ELBO 当成精确对数似然 | ELBO 只是下界，差距是 KL 后验 | 同时监控 KL 项，或增加 $q$ 的灵活性 |

## 本章小结

- 自动微分对计算图应用链式法则；前向模式适合输入少，反向模式适合标量损失与高维参数，是深度学习的默认选择。
- 反向传播的局部规则是“上游梯度乘以局部雅可比并累加”；矩阵形式为 $\bar z=\bar a\odot\sigma'(z)$、$\bar W=\bar z x^T$、$\bar x=W^T\bar z$。
- Softmax 加交叉熵的梯度是 $\hat y-y$；批量取平均时再除以 $B$，实现时必须处理指数溢出。
- $L$-光滑给出下降引理，$\eta<2/L$ 保证函数值严格下降；$\mu$-强凸进一步给出线性收敛，$\|g\|^2\ge2\mu(f-f^*)$ 是关键桥梁。
- 动量法用速度平滑震荡、加速平缓方向；牛顿法用 Hessian 逆修正曲率，具有局部二次收敛但计算代价高。
- KL 非负且不对称；ELBO 是 $\log p(x)$ 的下界，差距为 $\mathrm{KL}(q\Vert p(z|x))$，最大化 ELBO 等价于做变分后验推断。
- 迷你自动微分引擎揭示了框架的底层机制：计算图、局部反向、梯度累加与拓扑排序。

## 动手练习与思考题

**练习 1**：对 $f(x,y)=x^2y+e^y$ 在 $(3,2)$ 处，分别用前向模式与反向模式求 $\partial f/\partial x$ 与 $\partial f/\partial y$。若输入变成 $n$ 维、输出为标量，前向与反向各需多少次传播？

<details>
<summary>参考答案与解题思路</summary>

前向模式取 $\dot x=1,\dot y=0$：$\dot u=2x\dot x=6$，$\dot v=\dot u y+u\dot y=12$，$\dot w=e^y\dot y=0$，$\dot f=12$。取 $\dot x=0,\dot y=1$：$\dot u=0$，$\dot v=u=9$，$\dot w=e^y\approx7.389056$，$\dot f=16.389056$。故 $\partial f/\partial x=12$、$\partial f/\partial y=16.389056$。

反向模式：$\bar f=1$，$\bar v=\bar w=1$，$\bar u=\bar v y=2$，$\bar y=\bar v u+\bar w e^y=9+e^2\approx16.389056$，$\bar x=\bar u\cdot2x=12$。

对 $n$ 维输入、标量输出，前向模式需 $n$ 次传播才能得到完整梯度，反向模式只需一次反向传播（外加一次前向）。因此高维参数、标量损失的训练几乎总用反向模式；若输出是 $m$ 维，反向模式通常需 $m$ 次。

</details>

**练习 2**：承接正文的两层网络，但把目标改为 $t=0$，其他参数不变。重新计算前向损失与反向梯度，并说明输出层梯度 $\bar z_2$ 的符号变化。

<details>
<summary>参考答案与解题思路</summary>

前向不变：$z_1=(0.5,-1.5)^T$，$a_1=(0.5,0)^T$，$z_2=1$，$a_2\approx0.731059$。目标 $t=0$ 时：

$$
L=\frac12a_2^2\approx0.267223
$$

输出层上游梯度变为 $\bar a_2=a_2-0=0.731059>0$，而 $\sigma'(1)=a_2(1-a_2)\approx0.196612$，故：

$$
\bar z_2=0.731059\times0.196612\approx0.143735
$$

对比 $t=1$ 时的 $-0.052877$，$\bar z_2$ 由负变正：因为现在要把输出概率往下压，梯度下降应减小 $z_2$。继续反向：

$$
\bar W_2=(0.143735)(0.5,0)=(0.071867,\ 0),\qquad
\bar a_1=(2,-1)^T(0.143735)=(0.287470,\ -0.143735)
$$

ReLU 掩码使 $\bar z_1=(0.287470,0)$，于是：

$$
\bar W_1=\bar z_1x^T=\begin{pmatrix}0.287470&0.143735\\0&0\end{pmatrix},\quad
\bar b_1=(0.287470,0),\quad
\bar x=(0.287470,-0.287470)
$$

所有非零梯度的符号都相对 $t=1$ 的情形翻转，大小也随输出层误差与 sigmoid 导数变化，这正是“目标从 1 变成 0”的直观体现。

</details>

**练习 3**：（1）对 $z=(1,2,3)$、$y=(0,0,1)$ 计算 Softmax 概率、交叉熵损失与梯度 $\hat y-y$，并验证梯度之和为零；（2）证明 $\mathrm{KL}(p\Vert q)\ge0$，并说明为什么 $\mathrm{KL}(p\Vert q)=\mathrm{KL}(q\Vert p)$ 一般不成立；（3）在正文的 Bernoulli 隐变量模型中，若取 $q(z=1)=0.2$，求 ELBO 与 KL 后验差距，并验证二者之和等于 $\log p(x)$。

<details>
<summary>参考答案与解题思路</summary>

（1）$e^1,e^2,e^3$ 分别约为 $2.718282$、$7.389056$、$20.085537$，和为 $30.192875$，故：

$$
\hat y\approx(0.090031,\ 0.244728,\ 0.665241)
$$

真实类别为第 3 类，$L=-\log0.665241\approx0.407606$，梯度：

$$
\hat y-y\approx(0.090031,\ 0.244728,\ -0.334759)
$$

三者之和为 $0$，与 Softmax 平移不变性一致。

（2）由 Jensen 不等式：$-\mathrm{KL}(p\Vert q)=\mathbb E_p[\log(q/p)]\le\log\mathbb E_p[q/p]=\log1=0$，故 $\mathrm{KL}\ge0$。KL 不对称，因为定义中期望取在 $p$ 下而比值方向固定；例如正文中 $\mathrm{KL}(\mathrm{Ber}(0.9)\Vert\mathrm{Ber}(0.5))\approx0.368$，反向约为 $0.511$。

（3）$q=0.2$ 时：

$$
\mathrm{ELBO}=0.2\log\frac{0.4}{0.2}+0.8\log\frac{0.1}{0.8}
=0.2\log2+0.8\log0.125
\approx-1.524924
$$

$$
\mathrm{KL}(q\Vert\mathrm{post})=0.2\log\frac{0.2}{0.8}+0.8\log\frac{0.8}{0.2}
\approx0.831777
$$

两者之和为 $-1.524924+0.831777=-0.693147$，在舍入误差内等于 $\log0.5\approx-0.693147$。可见 $q$ 偏离真实后验 $0.8$ 越远，下界越松。

</details>

**练习 4**：考虑 $f(x)=\frac12(x_1^2+10x_2^2)$，从 $x_0=(1,1)$ 出发。

（1）求 $L$、$\mu$、允许的步长范围以及最优步长 $2/(L+\mu)$；

（2）取 $\eta=0.09$，写出 $x_k$ 的闭式并计算 $k=10$ 时的函数值；

（3）取 $\eta=0.2$，说明为什么函数值不趋于零；取 $\eta=0.21$ 又会怎样？

<details>
<summary>参考答案与解题思路</summary>

（1）Hessian 为 $\mathrm{diag}(1,10)$，故 $L=10$、$\mu=1$，下降稳定条件为 $0<\eta<2/L=0.2$；最优步长 $2/(L+\mu)=2/11\approx0.181818$。

（2）$\eta=0.09$ 时两个坐标分别乘 $1-\eta$ 与 $1-10\eta$：

$$
x_{1,k}=0.91^k,\qquad x_{2,k}=0.1^k
$$

$k=10$ 时 $x_{1,10}=0.91^{10}\approx0.389416$、$x_{2,10}=10^{-10}$，故：

$$
f(x_{10})=\frac12(0.389416^2+10\cdot10^{-20})\approx0.075822
$$

（3）$\eta=0.2$ 时 $x_{2,k+1}=(1-2)x_{2,k}=-x_{2,k}$，$x_2$ 在 $1$ 与 $-1$ 之间振荡，函数值始终包含 $\frac12\cdot10\cdot1^2=5$ 的贡献，不会趋于零（$x_1$ 仍在衰减）。$\eta=0.21$ 时 $x_{2,k}=(-1.1)^k$，绝对值按 $1.1^k$ 增长，函数值以约 $1.21^k$ 发散，这正是 $\eta>2/L$ 的失稳区间。

</details>
