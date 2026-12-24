---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 9
series_title: 微积分
tags: [微积分, 数学基础, 机器学习]
title: 微积分 09 · 微积分在计算机与机器学习中的实战
summary: 从求导三条路线到反向传播、Softmax+交叉熵、梯度下降收敛与 KL/ELBO；最后手写可运行的 mini-autograd 项目，训练 XOR 并做梯度检查，附验收、排错与面试速查。
---

## 本章目标与前置知识

前八章建立了导数、级数、多元微分与约束优化；但现代机器学习框架不会手算梯度：它把模型写成一张计算图，反向遍历一次就得到全部参数的梯度。本章把微积分真正落到计算机上：先比较符号求导、数值差分与自动微分，再完整推导反向传播、Softmax 加交叉熵的梯度 `p - y` 与梯度下降的步长上界，随后讨论动量、牛顿法、KL 散度与 ELBO，最后手写一个可运行的迷你自动微分引擎，并把它工程化为一个可验收的小项目。

这一章也是整个系列的收尾：你不需要成为算法工程师，但只要能写代码，就会在训练、调参、部署、排错里遇到这里的东西——为什么 loss 变 NaN，为什么学习率大一点就炸，为什么 batch 改了还要改学习率，为什么 Softmax 要先减最大值，为什么 KL 不能当距离，为什么 VAE 的采样需要重参数化。我们会把这些都落回可运行代码和可观测指标。

读完本章你应当能够：

- 区分符号求导、数值差分与自动微分，面试能说清前向模式与反向模式的复杂度差异和适用场景。
- 能推导并手写反向传播，能对两层 MLP 算出梯度，能解释“为什么局部反向必须用 `+=`”。
- 能推导 Softmax 加交叉熵的梯度为 `p - y`，能实现数值稳定的 batch 版本并做梯度检查。
- 能解释 `L`-光滑、强凸、下降引理与步长上界 `2/L`，会用学习率扫描和损失曲线定位问题。
- 能解释动量、牛顿法、拟牛顿与 Adam 的关系，理解 KL 散度、ELBO 与 VAE 目标。
- 能独立完成 mini-autograd 项目：训练 XOR、通过梯度检查、按验收标准交付。

前置知识为[微积分 03 · 导数、微分与求导法则完整证明](calculus-03-derivatives-rules.md)中的链式法则、[微积分 05 · 泰勒展开、余项推导与数值近似](calculus-05-taylor-error.md)中的二阶泰勒展开，以及[微积分 08 · 多元微积分、梯度 Hessian 与拉格朗日乘子](calculus-08-multivariable-lagrange.md)中的梯度、Hessian 与 KKT。代码使用 Python 与 `numpy`，最后的 Micrograd 项目只用标准库。

## 程序员视角：这章用在哪

自动微分是现代 AI 基础设施的“发动机”。你调用 `loss.backward()` 时，PyTorch/JAX/TensorFlow 在做的事情和本章手写的 `Value.backward()` 本质相同：前向计算建图、保存中间值、反向按拓扑序执行局部反向、用 `+=` 累加梯度。区别只在张量化、GPU 并行、内存复用、混合精度与检查点。理解这层机制，排错时就不慌：梯度为 NaN、loss 不降、显存爆炸、batch 改了结果不对、混合精度下梯度下溢，都能对应到“图、数值、缩放、内存”四件事上。即使不做算法工程师，做推理服务、训练平台、数据闭环、模型部署，也会读 loss 曲线、学习率、梯度范数和显存日志。

AI 应用之外，这套东西在优化与几何里也通用。推荐/广告里的预算分配、频控、多目标加权，本质是带约束优化；LLM 的 RLHF 用 KL 惩罚约束新策略不要偏离参考模型，DPO 的推导也来自 KL 正则的目标；VAE、扩散模型的变分下界、ELBO、重参数化，都是“期望 + KL”的组合。图形/几何里的可微渲染、可微物理，用的是同一套反向模式；可控参数优化、曲线拟合、校准、A/B 实验的不确定性，离不开梯度与 Hessian。常见技术栈：PyTorch/JAX/TensorFlow 的 autograd、DeepSpeed/FSDP 的激活检查点与混合精度、scikit-learn 的 SGD/逻辑回归。你不一定要手写框架，但知道“梯度从哪来、为什么会爆、为什么慢”能省下大量调参时间。

面试里，本章是机器学习岗的核心题库：反向传播、Softmax+交叉熵梯度、学习率与 batch size、Adam 与 SGD、动量与牛顿法、KL 与 ELBO、梯度检查与混合精度。工程岗会问“为什么梯度要累加”“为什么先减最大值”“为什么 DeepSeek 这类大模型训练要用梯度检查点”；研究岗会追问收敛性、强凸、条件数。哪些可以先跳过？下降引理的完整证明、强凸收敛的精细常数、KL 变分法的严格泛函推导、ELBO 的测度论细节；先掌握“梯度怎么来、代码怎么写、排错怎么看”，需要时再回看折叠块。面试时能讲清直觉与工程取舍，比背下证明更重要。

- **AI/ML 平台**：训练循环、反向传播、混合精度、梯度累积/裁剪、检查点、显存与吞吐。
- **推荐/广告/搜索**：CTR 预估、Softmax/交叉熵、校准、预算与频控约束、KL 正则/蒸馏。
- **LLM/生成模型**：RLHF 的 KL 惩罚、DPO 的 KL 正则目标、策略漂移监控；VAE/ELBO、重参数化、KL 项与后验坍塌；扩散模型的条件训练目标。
- **图形/科学计算**：可微渲染、可微物理、JAX 自动微分做参数优化；反向模式是默认。
- **面试与排错**：反向传播、Softmax 梯度、学习率/条件数、KL/ELBO、梯度检查；先看梯度，再看 loss 与学习率。

## 从符号求导到自动微分：前向模式与反向模式

求导有三条路线。**符号求导**按公式机械地变换表达式，例如把 `x²y` 变成 `2xy`，优点是得到精确公式，缺点是表达式会随复合层数迅速膨胀。**数值差分**用差商近似导数：

$$
f'(x)\approx\frac{f(x+h)-f(x)}{h}
$$

实现简单，但存在 `O(h)` 截断误差与浮点抵消，且每个自变量都要重新求值；它最适合作为“梯度检查”的对照，而不是训练时的主算法。**自动微分**（Automatic Differentiation，AD）则把函数拆成基本运算，对计算图逐步应用链式法则；它既不像符号求导那样化简表达式，也不像数值差分那样丢弃精确性，得到的是机器精度下的导数值。

把 `f(x,y) = x²y + e^y` 在 `(x, y) = (3, 2)` 处写成计算图：`u = x² = 9`，`v = u y = 18`，`w = e^y ≈ 7.389056`，`f = v + w ≈ 25.389056`。前向模式给每个变量附加一个“切向量”，沿箭头方向传播；取 `ẋ = 1`、`ẏ = 0`，得到 `u̇ = 6`、`v̇ = 12`、`ẇ = 0`、`ḟ = 12`，即 `∂f/∂x = 12`。要求 `∂f/∂y`，得再取 `ẋ = 0`、`ẏ = 1` 重跑一遍，得到 16.389056。反向模式先做一次前向，再为每个节点定义伴随 `v̄ = ∂L/∂v`，从输出向输入反向传播：`f̄ = 1`、`v̄ = w̄ = 1`、`ū = v̄ y = 2`、`ȳ = v̄ u + w̄ e^y = 9 + 7.389056 = 16.389056`、`x̄ = ū · 2x = 12`。一次反向扫描就同时得到两个输入的梯度。

| 方法 | 精度 | 得到梯度的代价 | 典型用途 |
| :--- | :--- | :--- | :--- |
| 符号求导 | 精确表达式 | 表达式可能指数膨胀 | 公式推导、简化模型 |
| 数值差分 | `O(h)` 截断 + 舍入 | 每个自变量一次求值 | 梯度检查、黑盒函数 |
| 自动微分（反向） | 浮点机器精度 | 与输入维数基本无关 | 神经网络训练 |

自动微分的精髓是把“求导”拆成一张图上局部规则的组合：加法把梯度原样分给两个输入，乘法把梯度乘以对方的值，初等函数则使用已知的局部导数。无论函数嵌套多深，只要这些局部规则正确、拓扑顺序正确，结果就与符号求导一致，只是不再化简表达式。这种“先分解、再组合”的思想，使 AD 既能处理复杂控制流，也能在 GPU 上并行执行。

下面用 30 行代码实现“前向模式”的对偶数（dual number），验证一次传播得到的是一个方向导数，而不是完整梯度：

```python
import math


class Dual:
    """前向模式：val 是函数值，dot 是沿某个输入方向的导数。"""

    def __init__(self, val, dot=0.0):
        self.val = float(val)
        self.dot = float(dot)

    def __add__(self, other):
        other = other if isinstance(other, Dual) else Dual(other)
        return Dual(self.val + other.val, self.dot + other.dot)

    def __mul__(self, other):
        other = other if isinstance(other, Dual) else Dual(other)
        return Dual(self.val * other.val, self.dot * other.val + self.val * other.dot)

    def __pow__(self, n):
        return Dual(self.val ** n, n * self.val ** (n - 1) * self.dot)


def dexp(x):
    e = math.exp(x.val)
    return Dual(e, e * x.dot)


def f(x, y):
    # f(x, y) = x^2 * y + exp(y)
    return x * x * y + dexp(y)


for name, dx, dy in [("df/dx", 1.0, 0.0), ("df/dy", 0.0, 1.0)]:
    out = f(Dual(3.0, dx), Dual(2.0, dy))
    print(f"{name} = {out.dot:.6f}  (f = {out.val:.6f})")
```

运行输出：

```text
df/dx = 12.000000  (f = 25.389056)
df/dy = 16.389056  (f = 25.389056)
```

前向模式求 `n` 个输入的完整梯度要 `n` 次传播，适合输入少、输出多的情形；反向模式求 `m` 个输出的完整梯度要 `m` 次传播，适合输出少、输入多的情形。训练时损失是标量（`m = 1`），参数却有 `n` 维，因此反向模式的优势是压倒性的。这也是“为什么 PyTorch 是反向模式，而 JAX 同时支持 `jvp`/`vjp`”的直觉来源。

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

<details>
<summary>数学推导（可选看）：前向/反向模式的链式法则、Jv 与 Jᵀu 的复杂度、对偶数与计算图</summary>

**前向模式**：对每个变量 $x_i$ 附加切向量 $\dot x_i=\partial x_i/\partial t$，沿计算图传播。若 $u=f(v,w)$，则

$$
\dot u=\frac{\partial f}{\partial v}\dot v+\frac{\partial f}{\partial w}\dot w
$$

取 $\dot x=1$、其余输入为 $0$，一次前向计算得到 $J_F(x)v$，即 Jacobian-向量积。对 $n$ 个输入，要得到完整 Jacobian 通常需 $n$ 次前向传播。

**反向模式**：先做一次前向计算保存中间值，再定义伴随 $\bar v=\partial L/\partial v$，从输出向输入反向传播。若 $v=f(u_1,\dots,u_k)$，则对每个输入累加：

$$
\bar u_i \mathrel{+}= \bar v\,\frac{\partial f}{\partial u_i}
$$

取 $\bar L=1$，一次反向扫描得到 $J_F(x)^T u$，即向量-Jacobian 积。对 $m$ 个输出，完整梯度通常需 $m$ 次反向传播。训练时 $L$ 是标量（$m=1$），反向模式只需一次；输入维度 $n$ 只影响前向计算量，不影响传播次数。

**对偶数**：把数写成 $a+b\epsilon$，其中 $\epsilon^2=0$。则 $(a+b\epsilon)(c+d\epsilon)=ac+(ad+bc)\epsilon$，$f(a+b\epsilon)=f(a)+f'(a)b\epsilon$。对偶数就是前向模式的一元实现；给每个输入设不同的 $\epsilon_i$ 可做多方向，但存储与计算随方向数增长。

**计算图**：节点是变量或运算，边是数据依赖。前向按拓扑序计算；反向按逆拓扑序执行局部反向。因为一个节点可能被多条边使用，局部反向必须“累加”而不是“赋值”。

</details>

## 反向传播：计算图上的矩阵链式法则

把反向模式写成算法。设计算图是 DAG，节点按拓扑序排列，`L` 是标量损失。先初始化 `L̄ = 1`，再按逆拓扑序处理每个节点：若 `v = f(u_1, ..., u_k)`，则对每个输入累加：

$$
\bar u_i \mathrel{+}= \bar v\,\frac{\partial f}{\partial u_i}
$$

这里用“累加”而不是“赋值”，是因为一个节点可能被多条边使用；链式法则要求把所有路径的贡献相加。处理完所有节点后，`x̄` 就是 `∂L/∂x`。忘记 `+=` 是手写反向传播最经典的 bug，表现为“共享节点梯度偏小/偏大”。

对单样本前向传播：`z = Wx + b`，`a = σ(z)`，`L = ½‖a - t‖²`。若已知上游梯度 `ā = ∂L/∂a`，则：

$$
\bar z=\bar a\odot\sigma'(z),\qquad
\bar W=\bar z x^T,\qquad
\bar b=\bar z,\qquad
\bar x=W^T\bar z
$$

这里 `⊙` 是逐元素乘。矩阵形式把“每个元素对每个输入求偏导”打包成一个外积：`W̄` 的第 `(i, j)` 元是 `z̄_i x_j`。

**完整算例**：取 `x = (1, 0.5)ᵀ`，`W1 = [[1, -1], [0.5, 2]]`，`b1 = (0, -3)ᵀ`，`W2 = (2, -1)`，`b2 = 0`，隐层用 ReLU，输出用 sigmoid，目标 `t = 1`。前向：`z1 = (0.5, -1.5)ᵀ`，`a1 = (0.5, 0)ᵀ`，`z2 = 2×0.5 - 1×0 = 1`，`a2 = σ(1) ≈ 0.731059`，`L = ½(a2 - 1)² ≈ 0.036165`。

反向（数值保留六位）：

| 量 | 前向值 | 反向值 |
| :--- | :--- | :--- |
| `z1` | `(0.5, -1.5)` | `z̄1 = (-0.105754, 0)` |
| `a1` | `(0.5, 0)` | `ā1 = (-0.105754, 0.052877)` |
| `z2` | `1` | `z̄2 = -0.052877` |
| `a2` | `0.731059` | `ā2 = -0.268941` |
| `W2` | `(2, -1)` | `W̄2 = (-0.026439, 0)` |
| `b2` | `0` | `b̄2 = -0.052877` |
| `W1` | 见上 | `W̄1 = [[-0.105754, -0.052877], [0, 0]]` |
| `b1` | `(0, -3)` | `b̄1 = (-0.105754, 0)` |
| `x` | `(1, 0.5)` | `x̄ = (-0.105754, 0.105754)` |

注意 `ā2 = a2 - t ≈ -0.268941`；`z̄2 = ā2 · a2(1 - a2) ≈ -0.052877`；`ā1 = W2ᵀ z̄2 = (-0.105754, 0.052877)`。第二个隐单元在 `z1 < 0` 处被 ReLU 截断，故 `z̄1 = (-0.105754, 0)`；这使 `W̄1` 的第二行全为零，正对应“死掉的”第二个 ReLU 单元。这些梯度与数值差分吻合（可以在项目里用 `test_gradcheck.py` 验证）。

反向传播的代价并不在计算量，而在内存：为了得到每一层的局部导数，前向传播的中间激活值通常必须保留到反向阶段。批量越大、层数越深，激活占用越高，这正是训练大模型需要梯度检查点、混合精度与激活重计算的原因。

<details>
<summary>数学推导（可选看）：线性层梯度、批量形式、多层递推与显存/检查点</summary>

**线性层**：$z_i=\sum_j W_{ij}x_j+b_i$。由链式法则：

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

**批量**：对批量数据 $X\in\mathbb{R}^{d_{\mathrm{in}}\times B}$，令 $Z=WX+b\mathbf 1^T$，则：

$$
\bar W=\bar Z X^T,\qquad
\bar b=\bar Z\mathbf 1,\qquad
\bar X=W^T\bar Z
$$

若损失对批量取平均，则上游梯度中已含因子 $1/B$，更新参数时不再重复除。

**多层递推**：设第 $l$ 层 $z^l=W^la^{l-1}+b^l$、$a^l=\sigma(z^l)$，令 $\delta^l=\partial L/\partial z^l$。输出层：

$$
\delta^L=\frac{\partial L}{\partial a^L}\odot\sigma'(z^L)
$$

隐藏层：

$$
\delta^l=(W^{l+1})^T\delta^{l+1}\odot\sigma'(z^l)
$$

于是每层梯度为 $\bar W^l=\delta^l(a^{l-1})^T$、$\bar b^l=\delta^l$。反向传播就是把这套递推在计算图上执行一遍。

**完整算例**：前向见正文。反向数值：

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

**显存**：前向激活 $a^l$ 通常要保留到反向。激活占用约与“批量 × 层数 × 每层宽度”成正比；大模型用梯度检查点（只存部分层，反向时重算）在“多算一次前向”和“少存激活”之间换空间。

</details>

## Softmax 与交叉熵：梯度为什么是 $\hat y-y$

设 `z = (z_1, ..., z_K)` 是 `K` 类 logits，Softmax 输出：

$$
p_i=\frac{e^{z_i}}{S},\qquad S=\sum_{j=1}^K e^{z_j}
$$

真实标签用 one-hot 向量 `y` 表示，交叉熵损失为：

$$
L=-\sum_{i=1}^K y_i\log p_i
$$

对 logits 求导，结果简洁得惊人：`∂L/∂z = p - y`，其中 `p = ŷ`。这是“预测分布减真实分布”：若真实类别为 `k`，则 `y_k = 1`，梯度 `p_k - 1 < 0`，梯度下降会把 `z_k` 往上推；若真实标签不是 `k`，则 `y_k = 0`，梯度 `p_k > 0`，会把 `z_k` 往下压。预测越自信地错，修正力越大；预测已经正确时，梯度趋近 0。

对批量 `Z ∈ R^(K×B)`，逐列做 Softmax 得 `P`，取平均损失时：

$$
\frac{\partial L}{\partial Z}=\frac{P-Y}{B}
$$

若取求和损失则去掉 `1/B`。此外 `Σ(p_k - y_k) = 0`，说明所有 logits 同时加常数并不改变损失，这与 Softmax 的平移不变性一致。

**数值稳定**：直接计算 `e^{z_i}` 可能溢出。实现时先减去每列最大值 `m`：`log p_i = z_i - m - log Σ e^{z_j - m}`。交叉熵也可写成 `L = -z_y + log Σ e^{z_j}`（`y` 为真实类别），这就是 `logsumexp` 技巧。现代框架的 `cross_entropy` 通常直接接受 logits，并在内部走 `log_softmax`/`logsumexp` 路径；不要自己先做 `softmax` 再取 `log`，既慢又不稳。

```python
import numpy as np


def softmax(Z):
    Z = Z - Z.max(axis=0, keepdims=True)   # 每列减最大值，防溢出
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

<details>
<summary>数学推导（可选看）：Softmax 雅可比、交叉熵梯度、批量形式、平移不变性与信息论解释</summary>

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

其中 $\hat y=p$。对批量 $Z\in\mathbb{R}^{K\times B}$，逐列做 Softmax 得 $P$，取平均损失时：

$$
\frac{\partial L}{\partial Z}=\frac{P-Y}{B}
$$

若取求和损失则去掉 $1/B$。此外 $\sum_k(p_k-y_k)=0$，说明所有 logits 同时加常数并不改变损失，这与 Softmax 的平移不变性一致。从信息论看，交叉熵 $-\sum y_i\log p_i$ 在 $y$ 为 one-hot 时就是负对数似然；最小化交叉熵等价于最大化正确类别的对数概率。梯度 $\hat y-y$ 恰好是“预测误差”，因此模型越自信地把错误类别的概率抬高，受到的修正力就越大。

**数值稳定**：直接计算 $e^{z_i}$ 可能溢出。实现时先减去每列最大值 $m$：

$$
\log p_i=z_i-m-\log\sum_j e^{z_j-m}
$$

交叉熵也可写成 $L=-z_y+\log\sum_j e^{z_j}$（$y$ 为真实类别），这就是 `logsumexp` 技巧。

**交叉熵与 KL**：当真实分布为 $p$、模型为 $q$ 时，$\mathrm{KL}(p\Vert q)=-\mathbb E_p[\log q]+\mathbb E_p[\log p]$。第一项是交叉熵，第二项与模型无关，因此最小化交叉熵等价于最小化 KL。分类任务中用 Softmax 输出，正是把“学习分布”与“最小化 KL”统一起来。

</details>

## 梯度下降的收敛性：$L$-光滑、强凸与步长上界

考虑无约束最小化 `min f(x)`，梯度下降迭代：

$$
x_{k+1}=x_k-\eta\nabla f(x_k)
$$

记 `g_k = ∇f(x_k)`。称 `f` 是 `L`-光滑的，若其梯度 `L`-Lipschitz：

$$
\|\nabla f(x)-\nabla f(y)\|\le L\|x-y\|
$$

等价地，对任意 `x, y`，有二次上界：

$$
f(y)\le f(x)+\nabla f(x)\cdot(y-x)+\frac L2\|y-x\|^2
$$

**下降引理**：取 `y = x_{k+1} = x_k - η g_k`，则：

$$
f(x_{k+1})\le f(x_k)-\eta\left(1-\frac{L\eta}{2}\right)\|g_k\|^2
$$

因此只要 `0 < η < 2/L`，就有 `1 - Lη/2 > 0`：若 `g_k ≠ 0`，函数值严格下降。`η = 2/L` 时一步到边界，`η > 2/L` 时可能直接发散。这就是“步长上界 `2/L`”的来源。注意这只是一个充分条件：实际能用的步长取决于问题结构，深度学习里常通过 warmup、自适应优化器和线搜索来绕开显式估计 `L`。

若进一步假设 `f` 是 `μ`-强凸的（`μ > 0`），则 `f` 有唯一极小点 `x*`，且梯度范数控制函数值差距 `‖g‖² ≥ 2μ(f - f*)`。代入下降引理可得线性收敛：函数值以几何速率下降，速率由 `μ/L`（条件数）控制。

**算例**：取 `f(x) = ½(x_1² + 10x_2²)`，则 `L = 10`、`μ = 1`，`2/L = 0.2`，最优步长 `2/(L+μ) = 2/11 ≈ 0.181818`。从 `(1, 1)` 出发迭代 20 步：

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

`η = 0.2` 时 `x_2` 在 `±1` 之间来回振荡，函数值停在 5 附近；`η = 0.21` 时 `x_2` 按 `1.1^k` 增长，函数值迅速爆炸。`η = 0.19` 虽在稳定区间内，但最优步长 `0.181818` 的收敛明显更快；而配合动量的 `0.15` 步长在 20 步后已达到 `5e-6`。这就是“条件数大 + 峡谷”的典型画面：陡方向被 `L` 卡住，平缓方向被 `μ` 拖慢。

<details>
<summary>数学推导（可选看）：下降引理、强凸收敛、最优步长与 2/L 边界的例子</summary>

**下降引理**：令 $\phi(t)=f(x_k+t(y-x_k))$。由链式法则与光滑性：

$$
\phi'(t)-\phi'(0)
=\bigl(\nabla f(x_k+t(y-x_k))-\nabla f(x_k)\bigr)\cdot(y-x_k)
\le Lt\|y-x_k\|^2
$$

对 $t\in[0,1]$ 积分得 $\phi(1)\le\phi(0)+\phi'(0)+\frac L2\|y-x_k\|^2$，即下降引理。代入 $y=x_k-\eta g_k$ 即得。

因此只要 $0<\eta<2/L$，就有 $1-L\eta/2>0$：若 $g_k\ne0$，函数值严格下降。当 $\eta=2/L$ 时一步到边界的例子 $f(x)=\frac12x^2$ 会把 $x$ 变为 $-x$，只在 $x=0$ 时停住；当 $\eta>2/L$ 时可能直接发散。

**强凸**：若 $f$ 是 $\mu$-强凸的（$\mu>0$）：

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

**二次算例**：$f(x)=\frac12(x_1^2+10x_2^2)$，$L=10$、$\mu=1$，$2/L=0.2$，最优步长 $2/(L+\mu)=2/11\approx0.181818$。$\eta=0.2$ 时 $x_2$ 满足 $x_{2,k+1}=(1-2)x_{2,k}=-x_{2,k}$，在 $\pm1$ 振荡；$\eta=0.21$ 时 $x_{2,k}=(-1.1)^k$，按 $1.1^k$ 增长。

</details>

## 动量法与牛顿法：一阶与二阶曲率

梯度下降只看当前梯度，遇到狭长峡谷会在陡峭方向来回震荡、在平缓方向缓慢前进。**动量法**（heavy-ball）引入速度：

$$
v_{k+1}=\beta v_k+\eta g_k,\qquad
x_{k+1}=x_k-v_{k+1}
$$

等价地 `x_{k+1} = x_k - η g_k + β(x_k - x_{k-1})`。速度对历史梯度做指数平均：在梯度方向一致的平缓方向不断累积、加速；在正负交替的陡峭方向互相抵消、抑制震荡。`β ∈ [0, 1)` 是摩擦系数，经典分析表明在二次函数上可把对条件数 `κ = L/μ` 的依赖从 `κ` 改善到 `√κ` 量级。Nesterov 加速梯度则用“前瞻点”处的梯度，对光滑凸函数可达到 `O(1/k²)` 的收敛速度。

**牛顿法**利用二阶曲率。对 `f` 在 `x_k` 处做二阶泰勒展开，对步长 `d` 求导并令其为零，得牛顿方程 `H_k d = -g_k`：

$$
x_{k+1}=x_k-H_k^{-1}g_k
$$

若 `H_k` 正定，牛顿方向是下降方向；在严格局部极小点附近且 Hessian 连续可逆时，牛顿法具有局部二次收敛：误差平方级缩小。直观上，牛顿法用二次曲面拟合当前点附近的函数，因此能自动调整不同方向的步长：曲率大的方向走小步，曲率小的方向走大步。对二次函数，`H` 是常数，牛顿法一步到达极小点。

**代价**：`n` 维问题中 Hessian 有 `O(n²)` 个元素，求解 `Hd = -g` 通常需 `O(n³)` 运算；深度学习中 `n` 可达数亿，直接牛顿法不可行。常见替代是拟牛顿法（BFGS、L-BFGS，用历史梯度近似 `H` 的逆）、高斯-牛顿法，以及按坐标缩放的自适应方法（如 Adam）。无论哪种，核心思想都是利用二阶或近似二阶信息抵消病态曲率。实际使用牛顿法时还必须配合阻尼或线搜索：当 Hessian 不正定或当前点离极小点较远时，原始牛顿步可能使函数值上升；只有当步长受控、Hessian 在极小点附近正定时，二次收敛的结论才成立。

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

对 `f(x, y) = ½(x² + 10y²)`，从 `(1, 1)` 出发：梯度下降取 `η = 0.09` 时 `x_k = 0.91^k`、`y_k = 0.1^k`，`y` 很快归零而 `x` 缓慢爬行；牛顿法一步到 `(0, 0)`；动量法（`η = 0.15, β = 0.5`）则沿谷底加速。

| 方法 | 记忆 | 每步代价 | 适用/备注 |
| :--- | :--- | :--- | :--- |
| 梯度下降 | 当前梯度 | `O(n)` | 简单；条件数大时慢 |
| 动量 | 速度向量 | `O(n)` | 抑制震荡、加速平缓方向；`β` 常用 0.9 |
| Nesterov | 前瞻梯度 | `O(n)` | 凸光滑有 `O(1/k²)` 加速 |
| 牛顿法 | Hessian/逆 | `O(n²)` 存 / `O(n³)` 解 | 局部二次收敛；高维不可行 |
| L-BFGS | 近似的逆 Hessian | `O(mn)` | 内存受限的拟牛顿；全批/中小规模常用 |
| Adam | 一阶+二阶矩 | `O(n)` | 自适应步长；默认 `β1=0.9, β2=0.999, ε=1e-8` |

Adam 可以理解为“带动量 + 按坐标历史梯度平方缩放”的一阶方法：维护梯度的一阶矩 `m` 和二阶矩 `v`，做偏差修正后更新。它不需要显式 Hessian，但对学习率、`ε`、`β2` 仍敏感；在 Transformer 类模型里常用 Adam/AdamW，并配合 warmup 与梯度裁剪。别把 Adam 当成“不用调学习率”的借口。

<details>
<summary>数学推导（可选看）：动量与 Nesterov、牛顿法推导与二次收敛、拟牛顿与 Adam 的关系</summary>

**动量**：

$$
v_{k+1}=\beta v_k+\eta g_k,\qquad
x_{k+1}=x_k-v_{k+1}
$$

展开得 $x_{k+1}=x_k-\eta g_k+\beta(x_k-x_{k-1})$。对二次函数，若 $g_k=H(x_k-x^*)$，则误差满足线性递推；在特征方向上，$1-\eta\lambda$ 被复根/阻尼因子替代，可把对条件数的依赖从 $\kappa$ 改善到 $\sqrt\kappa$ 量级。

**Nesterov**：用前瞻点 $x_k+\beta(x_k-x_{k-1})$ 处的梯度，而非当前点；对 $L$-光滑凸函数可达到 $O(1/k^2)$ 的收敛速度。动量与 Nesterov 都属于“加速一阶方法”，但后者有更强的理论保证。

**牛顿法**：对 $f$ 在 $x_k$ 处做二阶泰勒展开：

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

证明思路：把 $H_k$ 在 $x^*$ 处展开，用 $H_k^{-1}(g_k-g^*)$ 与 $H_k^{-1}H_k(x_k-x^*)$ 比较，余项被 $\|x_k-x^*\|^2$ 控制。直观上，牛顿法用二次曲面拟合当前点附近的函数，因此能自动调整不同方向的步长；对二次函数，$H$ 是常数，牛顿法一步到达极小点。

**代价与阻尼**：$n$ 维问题中 Hessian 有 $O(n^2)$ 个元素，求解 $Hd=-g$ 通常需 $O(n^3)$ 运算；深度学习中 $n$ 可达数亿，直接牛顿法不可行。常见替代是拟牛顿法（BFGS、L-BFGS，用历史梯度近似 $H$ 的逆）、高斯-牛顿法，以及按坐标缩放的自适应方法（如 Adam）。实际使用牛顿法时还必须配合阻尼或线搜索：当 Hessian 不正定或当前点离极小点较远时，原始牛顿步可能使函数值上升；只有当步长受控、Hessian 在极小点附近正定时，二次收敛的结论才成立。

**Adam**（Kingma & Ba, 2015 提出；此处只写工程形式）：维护

$$
m_k=\beta_1m_{k-1}+(1-\beta_1)g_k,\qquad
v_k=\beta_2v_{k-1}+(1-\beta_2)g_k^2
$$

做偏差修正 $\hat m_k=m_k/(1-\beta_1^k)$、$\hat v_k=v_k/(1-\beta_2^k)$，更新

$$
x_k=x_{k-1}-\eta\,\hat m_k/(\sqrt{\hat v_k}+\epsilon)
$$

默认 $\beta_1=0.9$、$\beta_2=0.999$、$\epsilon=10^{-8}$。它可看作“动量 + 按坐标历史梯度平方缩放”的一阶方法，不显式构造 Hessian，但对学习率、$\epsilon$、$\beta_2$ 仍敏感。

</details>

## KL 散度与 ELBO：变分推断的微积分直觉

**KL 散度**衡量两个概率分布 `p`、`q` 的差异。离散情形：

$$
\mathrm{KL}(p\Vert q)=\sum_i p_i\log\frac{p_i}{q_i}
$$

连续情形把求和换成积分。约定 `0 log 0 = 0`。KL 非负，可由 Jensen 不等式直接证明：`-KL(p‖q) = E_p[log(q/p)] ≤ log E_p[q/p] = log 1 = 0`。等号成立当且仅当 `p = q`（几乎处处）。注意 KL 不对称：例如 `p = Bern(0.9)`、`q = Bern(0.5)` 时 `KL(p‖q) ≈ 0.368064`，交换 `p, q` 得 `0.510826`。因此 KL 不是距离，不能直接套用三角不等式；工程上要明确方向。

**ELBO** 来自含隐变量的模型。设联合分布 `p(x, z) = p(z)p(x|z)`，边缘 `p(x) = ∫ p(x,z) dz`，后验 `p(z|x)`。对任意分布 `q(z)`：

$$
\log p(x)=\log\int q(z)\frac{p(x,z)}{q(z)}\,dz
\ge\int q(z)\log\frac{p(x,z)}{q(z)}\,dz
=\mathrm{ELBO}(q)
$$

第一步是乘除 `q` 并利用 `∫q = 1`，第二步是 Jensen 不等式（`log` 为凹函数）。把 ELBO 拆开：

$$
\mathrm{ELBO}(q)
=\mathbb E_q[\log p(x|z)]-\mathrm{KL}\bigl(q(z)\Vert p(z)\bigr)
$$

即“重构项”减去“后验与先验的 KL 正则”。它与对数边际似然的差距正好是：

$$
\log p(x)-\mathrm{ELBO}(q)
=\mathrm{KL}\bigl(q(z)\Vert p(z|x)\bigr)\ge0
$$

所以最大化 ELBO 等价于让 `q(z)` 逼近真实后验，同时得到 `log p(x)` 的下界；当 `q(z) = p(z|x)` 时下界取等号。**变分法视角**：把 ELBO 看作泛函 `J[q] = ∫ q log(p(x,z)/q) dz`，约束 `∫q = 1`；引入拉格朗日乘子，令泛函导数为零，得 `log(p(x,z)/q) - 1 + λ = 0`，即 `q(z) ∝ p(x,z)`；归一化后 `q(z) = p(z|x)`。这就是“变分”二字的含义：在所有分布中寻找使下界最大的那个，最优解恰是后验。

在变分自编码器（VAE）中，编码器 `q_φ(z|x)` 与解码器 `p_θ(x|z)` 由神经网络参数化，目标就是最大化：

$$
\mathbb E_{q_\phi(z|x)}[\log p_\theta(x|z)]
-\mathrm{KL}\bigl(q_\phi(z|x)\Vert p(z)\bigr)
$$

第一项要求重构得好，第二项要求隐变量接近先验。为了对采样求梯度，使用重参数化 `z = μ_φ(x) + σ_φ(x) ⊙ ε`，`ε ~ N(0, I)`，把随机性移出可导路径——这又是链式法则与自动微分的直接应用。交叉熵与 KL 也有紧密联系：当真实分布为 `p`、模型为 `q` 时，`KL(p‖q) = -E_p[log q] + E_p[log p]`；第一项是交叉熵，第二项与模型无关，因此最小化交叉熵等价于最小化 KL。分类任务中用 Softmax 输出，正是把“学习分布”与“最小化 KL”统一起来。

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

`q` 取真实后验 `0.8` 时 KL 为零、ELBO 等于 `log p(x)`；`q = 0.5` 时下界变松，但 `ELBO + KL` 仍精确等于 `log p(x)`。

<details>
<summary>数学推导（可选看）：KL 非负、ELBO 下界与变分最优解、重参数化、VAE 与 RLHF 的 KL</summary>

**KL 非负**：由 Jensen 不等式：

$$
-\mathrm{KL}(p\Vert q)
=\mathbb E_p\!\left[\log\frac{q}{p}\right]
\le\log\mathbb E_p\!\left[\frac{q}{p}\right]
=\log1=0
$$

等号成立当且仅当 $p=q$（几乎处处）。

**KL 不对称**：定义中期望取在 $p$ 下而比值方向固定，所以交换 $p,q$ 通常不同。例如 $p=\mathrm{Bern}(0.9)$、$q=\mathrm{Bern}(0.5)$ 时：

$$
\mathrm{KL}(p\Vert q)=0.9\log\frac{0.9}{0.5}+0.1\log\frac{0.1}{0.5}\approx0.368064
$$

交换 $p,q$ 得 $0.510826$。因此 KL 不是距离，不能直接套用三角不等式。

**ELBO**：设联合分布 $p(x,z)=p(z)p(x|z)$，边缘 $p(x)=\int p(x,z)dz$，后验 $p(z|x)$。对任意分布 $q(z)$：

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

**重参数化**：VAE 中编码器输出 $\mu_\phi(x)$、$\sigma_\phi(x)$，采样 $z=\mu_\phi(x)+\sigma_\phi(x)\odot\epsilon$，$\epsilon\sim\mathcal N(0,I)$。随机性来自与参数无关的 $\epsilon$，因此 $\nabla_\phi \mathbb E_{q_\phi}[f(z)]=\mathbb E_{\epsilon}[\nabla_\phi f(\mu_\phi+\sigma_\phi\odot\epsilon)]$，可以直接反向传播。

**VAE 目标**：

$$
\mathbb E_{q_\phi(z|x)}[\log p_\theta(x|z)]
-\mathrm{KL}\bigl(q_\phi(z|x)\Vert p(z)\bigr)
$$

第一项要求重构得好，第二项要求隐变量接近先验。训练中若 KL 项过小，可能出现后验坍塌（隐变量被忽略）；过大则重构变差。通常用 KL 权重 $\beta$ 调节两者的取舍。

**KL 与交叉熵**：当真实分布为 $p$、模型为 $q$ 时，$\mathrm{KL}(p\Vert q)=-\mathbb E_p[\log q]+\mathbb E_p[\log p]$；第一项是交叉熵，第二项与模型无关，因此最小化交叉熵等价于最小化 KL。分类任务中用 Softmax 输出，正是把“学习分布”与“最小化 KL”统一起来。

**RLHF 中的 KL**：在基于人类反馈的强化学习中，常用 $\mathrm{KL}(\pi_\theta\Vert\pi_{\mathrm{ref}})$ 惩罚新策略偏离参考模型，避免 reward hacking；DPO 的推导也来自带 KL 正则的偏好优化目标。工程上要监控 KL 随训练的变化：过小可能学不动，过大可能偏离参考分布、生成质量下降。

</details>

## 手写迷你自动微分引擎 Micrograd

下面用纯 Python 实现一个标量版反向自动微分引擎，并用它训练一个 `2 → 4 → 1` 的 MLP 拟合 XOR。每个 `Value` 节点保存前向值 `data`、梯度 `grad`、子节点以及局部反向函数 `_backward`；`backward()` 先做拓扑排序，再从输出向输入依次执行局部反向。需要特别注意的是局部反向里用 `+=` 累加梯度，因为同一节点可能被多个父节点使用。先给出引擎本体，保存为 `engine.py`：

```python
import math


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
```

把这段保存为 `engine.py`。下面的脚本从它导入引擎，先做梯度校验，再用同一引擎训练 XOR：

```python
import math
import random

from engine import Value, exp, tanh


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

梯度校验的解析值与数值差分在九位小数上一致，说明 `backward()` 的局部反向与拓扑顺序都正确；XOR 训练中损失从 0.335 降到 `3.35e-24`，四个样本的预测从 `[0, 0.39, 0.113, 0.427]` 收敛到 `[0, 1, 1, 0]`。这个引擎只支持标量，递归拓扑排序在超大图上也可能触及递归深度限制；真实框架会使用张量化、迭代拓扑排序、内存复用与检查点。但反向传播的数学核心——链式法则、梯度累加、拓扑顺序——在这里已经完整出现。进一步扩展时，只需为更多初等函数补上局部反向规则，并把标量换成数组：加法、乘法、矩阵乘法分别对应广播与转置规则，反向模式的结构完全不变。

## 面试高频与速查

**Q：前向模式和反向模式有什么区别？训练为什么用反向？**
A：前向模式一次传播得到一个方向导数 `Jv`，求完整梯度要 `n` 次；反向模式一次反向得到 `Jᵀu`，求 `m` 个输出的梯度要 `m` 次。训练时损失是标量（`m = 1`）、参数 `n` 很大，所以反向模式一次传播就够；输入少、输出多（如某些物理仿真、雅可比计算）才适合前向。

**Q：反向传播里为什么用 `+=` 而不是 `=`？**
A：一个节点可能被多条路径使用，链式法则要求把所有路径的贡献相加；赋值会覆盖掉先到的梯度，导致共享节点梯度错误。迭代前还要把 `.grad` 清零，否则会跨 step 累积。

**Q：Softmax + 交叉熵的梯度为什么是 `p - y`？**
A：Softmax 的雅可比是 `p_i(δ_ik - p_k)`；交叉熵对 `p` 的导数是 `-y/p`；相乘并用 `Σ y_i = 1`，得到 `p_k - y_k`。批量取平均时再除以 `B`；所有分量之和为 0，对应 logits 平移不变性。

**Q：交叉熵实现为什么要先减最大值？**
A：`exp(z)` 在 logits 较大时会溢出，`log(softmax)` 在 `p` 很小时会下溢/`log(0)`。减每列最大值不改变结果，再配合 `logsumexp`；直接 `softmax` 再 `log` 既慢又不稳，现代框架的 `cross_entropy` 直接吃 logits。

**Q：学习率为什么不能太大？`2/L` 是什么？**
A：`L` 是梯度 Lipschitz 常数，也是损失曲率上界。下降引理给出 `f(x_{k+1}) ≤ f(x_k) - η(1 - Lη/2)‖g‖²`，只有 `η < 2/L` 才能保证下降；`η = 2/L` 可能振荡，`η > 2/L` 可能发散。强凸时更优步长是 `2/(L+μ)`；深度学习中 `L` 难估，常用 warmup、学习率扫描、自适应优化器。

**Q：动量、Adam、牛顿法各自解决什么问题？**
A：动量用速度平滑震荡、加速平缓方向；Adam 在动量上再加按坐标的梯度平方缩放，适应不同尺度；牛顿法用 Hessian 逆直接修正曲率，局部二次收敛，但 `O(n²)` 存储/`O(n³)` 求解，高维不可行。L-BFGS 用历史梯度近似逆 Hessian，介于两者之间。

**Q：KL 为什么不是距离？ELBO 的 gap 是什么？**
A：KL 不对称、不满足三角不等式，例如 `KL(Ber(0.9)‖Ber(0.5)) ≈ 0.368` 而反向是 `0.511`。ELBO 是 `log p(x)` 的下界，差距是 `KL(q(z)‖p(z|x))`；`q` 越接近真实后验，下界越紧。最大化 ELBO = 同时提高重构、让变分后验靠近先验/后验。在 RLHF/DPO 里，KL 也用来约束新策略偏离参考模型。

**Q：VAE 为什么要重参数化？**
A：直接从 `q_φ(z|x)` 采样，随机性挡在计算图上，无法对 `φ` 求导。写成 `z = μ_φ + σ_φ ⊙ ε`（`ε` 与参数无关）后，采样变成可导的确定性变换，梯度可以对 `μ_φ、σ_φ` 反向传播；同时降低方差。

**Q：梯度检查怎么做？步长怎么选？**
A：用中心差分 `(f(x+h)-f(x-h))/(2h)` 对每个参数与解析梯度比较；双精度常用 `h = 1e-5` 到 `1e-6`，看最大绝对/相对误差。步长太小会被舍入误差淹没，太大被截断误差主导，误差随 `h` 呈 U 形。梯度检查只在 debug 用，不要放进训练循环。

**Q：混合精度训练为什么会梯度下溢/溢出？怎么处理？**
A：FP16 的动态范围小，小梯度会下溢为 0、大梯度会溢出为 `inf`。通常用 loss scaling（放大 loss 再反传，更新前缩放回来）和动态调整；同时监控 `grad_norm`、`loss` 与 `nan/inf`，用 FP32 做主权重副本/归一化。具体行为依赖框架版本与硬件，先查所用框架文档。

**一句话记住：**

- 训练用反向：标量 loss、高维参数，一次反向拿到全部梯度。
- 局部反向用 `+=`，迭代前清零；共享节点是手写反向传播的头号坑。
- Softmax+CE 的梯度是 `p - y`；先减最大值、用 logsumexp、别先 softmax 再 log。
- 优化：学习率受 `L` 约束（`η < 2/L` 是充分条件），动量抗震荡，牛顿用曲率但太贵，Adam 是自适应一阶；都不是“免调参”。
- KL 非负但不对称；ELBO 的 gap 是后验 KL；重参数化让采样可导。

## 常见坑与失效场景

| 症状 | 根因 | 修复 |
| :--- | :--- | :--- |
| 用数值差分训练大模型 | 每个参数都要多次求值，且受截断与舍入误差影响 | 用反向自动微分；差分只用于梯度检查 |
| 前向模式求高维参数梯度 | 每个输入方向都要一次传播，成本随参数个数线性增长 | 对标量损失改用反向模式 |
| 反向传播时直接写 `grad =` 而非 `grad +=` | 共享节点有多条路径，链式法则要求累加 | 局部反向统一使用 `+=`，迭代前清零 |
| 忘记除以批量大小或重复除 | 损失平均与梯度缩放不一致 | 统一约定损失取均值还是求和，检查梯度量级 |
| Softmax 直接取指数溢出 | logits 过大导致 `exp` 上溢 | 每列减最大值，使用 log-sum-exp |
| 把梯度 `p - y` 的符号写反 | 忘了交叉熵前的负号或 `L` 对 logits 的导数 | 用单样本 `[2,1,0]` 做有限差分校验 |
| 步长 `η ≥ 2/L` 仍期望收敛 | 下降引理的系数非正，可能震荡或发散 | 估计 `L` 并取 `η < 2/L`；强凸时可用 `2/(L+μ)` |
| 对非正定 Hessian 直接用牛顿步 | 牛顿方向可能不是下降方向 | 用阻尼、正则化或线搜索；检查 Hessian 正定性 |
| 把 KL 当成对称距离 | KL 不满足对称性与三角不等式 | 明确方向 `KL(p‖q)`，必要时用对称化版本 |
| 把 ELBO 当成精确对数似然 | ELBO 只是下界，差距是 KL 后验 | 同时监控 KL 项，或增加 `q` 的灵活性 |
| loss 变 NaN 但学习率看着不大 | 学习率相对曲率仍大、梯度爆炸、FP16 溢出或 `log(0)` | 先降 LR/加 warmup/裁剪梯度；检查 logsumexp 与 loss scaling |
| 改了 batch 大小效果变差 | 损失取平均/求和、学习率与 batch 的缩放规则没同步 | 明确 loss 是 mean 还是 sum；SGD 常用线性缩放 + warmup，Adam 更敏感，需重扫 LR |
| 显存随层数/批量爆炸 | 前向激活保留到反向 | 减小 batch/序列长度、梯度检查点、混合精度、激活重计算 |
| 梯度检查不通过但训练能跑 | 差分步长、共享节点清零、随机层（dropout）或 in-place 操作 | 固定随机种子、eval 模式、用 `h=1e-6`；关掉 dropout 再检查 |
| ELBO 的 KL 项趋于 0、重构很差 | 后验坍塌（decoder 太强/β 过小或过大） | 调 KL 权重、free bits、增强 decoder 或减弱先验；监控每维 KL |
| 训练损失降、验证损失升 | 过拟合或数据泄漏 | 早停、正则、数据增强、检查划分；不要只看训练 loss |

### 排错命令与定位步骤

1. **先跑梯度检查**：用一个小表达式或单 batch 网络，对若干参数做中心差分，打印最大误差；误差 `>1e-5` 先修反向，不要调学习率。

```bash
# 在项目目录运行；期望 max_abs_err < 1e-6 且输出 gradcheck PASS
python test_gradcheck.py
```

2. **单 batch 过拟合测试**：取一个 batch，关掉正则/数据增强，训练到 loss 接近 0。若单 batch 都过拟合不了，先怀疑模型/梯度/标签，而不是泛化。

3. **学习率扫描**：对同一初始化，用 `[1e-4, 3e-4, 1e-3, 3e-3, 1e-2]` 各跑几十步，记录 loss 与梯度范数；loss 爆炸/NaN 的 LR 直接排除，选下降最快且稳定的区间再细化。给 warmup 留空间。如果暂时没有现成训练循环，可以先用一维二次函数验证扫描逻辑；真实模型要换成自己的 `reset_model/train_step`。

```python
# 用一维二次函数 f(x)=0.5*x^2（L=1）演示扫描逻辑：lr<2 收敛，lr=2 振荡，lr>2 发散
for lr in [0.1, 0.5, 1.0, 1.5, 2.1]:
    x, hist = 1.0, []
    for _ in range(30):
        hist.append(0.5 * x * x)
        x -= lr * x          # grad = x
    print(f"lr={lr:<4}: loss[0]={hist[0]:.2e}, loss[29]={hist[-1]:.2e}")
```

4. **数值稳定检查**：打印 logits 的 `min/max`、Softmax 是否出现 `nan`、交叉熵是否用 `logsumexp`；若 logits 幅度很大，先做归一化/温度缩放/初始化检查。

```python
import numpy as np

# 故意构造大 logits：直接 exp 会溢出；减最大值后稳定
Z = np.array([[1000.0, 0.0], [1001.0, 0.0], [1002.0, 0.0]])
print("logits max/min", Z.max(), Z.min())
shifted = Z - Z.max(axis=0, keepdims=True)
E = np.exp(shifted)
P = E / E.sum(axis=0, keepdims=True)
print("finite after shift", np.isfinite(P).all(), "P[:,0]=", np.round(P[:, 0], 6))

# 训练循环里同时打印梯度范数与 loss 是否有限
G = np.array([0.1, -0.2, 0.3])
loss = 1.0
print("grad norm", np.linalg.norm(G), "loss finite", np.isfinite(loss))
```

5. **batch/精度/显存三件事对照**：改 batch 时同步检查“loss 是 mean 还是 sum、LR 是否缩放、梯度累积步数”；混合精度下检查 `loss_scale`、`grad_norm`、`nan_count` 和显存占用。监控项：`loss`、`lr`、`grad_norm`、`kl`（如适用）、`nan_count`、`max_mem`。

### 工程实践建议

- **先小后大**：先在小模型/单 batch 上过拟合，确认梯度与损失链路正确，再放大数据与模型。
- **梯度检查是单元测试**：固定种子、eval 模式、双精度；只在 CI 或 debug 跑，不放进训练循环。
- **学习率策略**：warmup + cosine/step decay 常见；SGD 的 batch 线性缩放是经验规则，需要 warmup 且不是万能；Adam 对 LR 仍敏感，必须扫。
- **梯度裁剪**：按全局梯度范数裁剪（常见 `1.0`），防梯度爆炸；与 loss scaling 配合时注意顺序。
- **混合精度**：用动态 loss scaling；权重主副本/归一化用 FP32；关注溢出计数；不同框架/硬件行为不同，以文档和监控为准。
- **batch 与损失约定**：团队统一“loss 是均值还是求和”，batch 变化时同步复算梯度量级；梯度累积要除以累积步数。
- **显存**：激活检查点、梯度累积、序列并行/切分；先定位是参数、优化器状态还是激活占用。
- **KL/ELBO 监控**：记录 KL 项、重构项、每维 KL；KL 突增/归零都可能是问题；β 调参要配重构指标一起看。
- **可复现**：固定种子、记录配置与版本；autograd 对 in-place 操作敏感，避免修改反向还要用的张量。

## 实战小任务

**项目实战：mini-autograd**（约 45–60 分钟，可拆成三关）

**目标**：把上一节的单文件原型工程化为一个可运行、可测试、可验收的小项目：`engine.py` 提供标量自动微分，`nn.py` 搭 MLP，`train_xor.py` 训练 XOR，`test_gradcheck.py` 做梯度检查。只用 Python 标准库，不依赖第三方包。

**项目结构**：

```text
mini-autograd/
├── engine.py          # Value、exp、tanh、relu（上一节完整代码）
├── nn.py              # Neuron、Layer、MLP
├── train_xor.py       # 训练 2 → 4 → 1 MLP 拟合 XOR
├── test_gradcheck.py  # 数值 vs 解析梯度，断言通过
└── README.md          # 运行方式与验收标准（可自写）
```

**关卡 1：把引擎放进去并跑通梯度检查**

1. 新建目录 `mini-autograd`，把上一节第一个代码块（`Value`、`exp`、`tanh`、`relu` 的引擎本体）保存为 `engine.py`（不要包含梯度校验和训练演示）。
2. 新建 `test_gradcheck.py`，内容如下：

```python
import math

from engine import Value, exp, tanh


def f(x, y):
    return x * y + x**2 * tanh(y) + exp(x * y)


def raw_f(a, b):
    return a * b + a * a * math.tanh(b) + math.exp(a * b)


def main():
    x, y = Value(1.5), Value(-0.5)
    out = f(x, y)
    out.backward()
    h = 1e-6
    nx = (raw_f(1.5 + h, -0.5) - raw_f(1.5 - h, -0.5)) / (2 * h)
    ny = (raw_f(1.5, -0.5 + h) - raw_f(1.5, -0.5 - h)) / (2 * h)
    err = max(abs(x.grad - nx), abs(y.grad - ny))
    print(f"x.grad={x.grad:.9f} numeric={nx:.9f}")
    print(f"y.grad={y.grad:.9f} numeric={ny:.9f}")
    print(f"max_abs_err={err:.3e}")
    assert err < 1e-6, "gradient check failed"
    print("gradcheck PASS")


if __name__ == "__main__":
    main()
```

运行：

```bash
python test_gradcheck.py
```

预期输出：

```text
x.grad=-2.122534748 numeric=-2.122534748
y.grad=3.978057228 numeric=3.978057228
max_abs_err=1.026e-10
gradcheck PASS
```

**关卡 2：把 MLP 拆成模块并训练 XOR**

新建 `nn.py`：

```python
import random

from engine import Value, tanh


class Neuron:
    """一个神经元：sum(w_i * x_i) + b，再过激活函数。"""

    def __init__(self, nin, activation=tanh):
        self.w = [Value(random.uniform(-1, 1)) for _ in range(nin)]
        self.b = Value(0.0)
        self.activation = activation

    def __call__(self, x):
        s = sum((wi * xi for wi, xi in zip(self.w, x)), self.b)
        return self.activation(s)

    def parameters(self):
        return self.w + [self.b]


class Layer:
    """一层神经元；nout=1 时直接返回标量，方便接损失。"""

    def __init__(self, nin, nout, activation=tanh):
        self.neurons = [Neuron(nin, activation) for _ in range(nout)]

    def __call__(self, x):
        out = [n(x) for n in self.neurons]
        return out[0] if len(out) == 1 else out

    def parameters(self):
        return [p for n in self.neurons for p in n.parameters()]


class MLP:
    """多层感知机：sizes 例如 [2, 4, 1]；隐藏层 tanh，输出层线性。"""

    def __init__(self, nin, nouts, hidden_activation=tanh):
        sizes = [nin] + list(nouts)
        layers = []
        for i in range(len(sizes) - 1):
            act = hidden_activation if i < len(sizes) - 2 else (lambda z: z)
            layers.append(Layer(sizes[i], sizes[i + 1], act))
        self.layers = layers

    def __call__(self, x):
        for layer in self.layers:
            x = layer(x)
        return x

    def parameters(self):
        return [p for layer in self.layers for p in layer.parameters()]
```

新建 `train_xor.py`：

```python
import random

from nn import MLP


def main():
    random.seed(42)
    model = MLP(2, [4, 1])
    X = [[0.0, 0.0], [0.0, 1.0], [1.0, 0.0], [1.0, 1.0]]
    Y = [0.0, 1.0, 1.0, 0.0]
    params = model.parameters()
    print(f"参数个数: {len(params)}")

    for step in range(801):
        preds = [model(x) for x in X]
        loss = sum((p - y) ** 2 for p, y in zip(preds, Y)) * (1.0 / len(X))
        if step in (0, 100, 200, 400, 800):
            vals = [round(p.data, 3) for p in preds]
            print(f"step {step:4d}: loss={loss.data:.3e} preds={vals}")
        for p in params:
            p.grad = 0.0
        loss.backward()
        for p in params:
            p.data -= 0.2 * p.grad


if __name__ == "__main__":
    main()
```

运行：

```bash
python train_xor.py
```

预期输出：

```text
参数个数: 17
step    0: loss=3.350e-01 preds=[0.0, 0.39, 0.113, 0.427]
step  100: loss=1.101e-02 preds=[0.067, 0.883, 0.915, 0.137]
step  200: loss=1.313e-05 preds=[0.002, 0.996, 0.997, 0.005]
step  400: loss=8.401e-12 preds=[0.0, 1.0, 1.0, 0.0]
step  800: loss=3.354e-24 preds=[0.0, 1.0, 1.0, 0.0]
```

**关卡 3：验收与排错**

**验收标准**（全部满足才算完成）：

- `python test_gradcheck.py` 退出码为 0，输出 `gradcheck PASS`，`max_abs_err < 1e-6`。
- `python train_xor.py` 输出 `参数个数: 17`；`step 400` 与 `step 800` 的 `loss < 1e-10`；四个预测在最后收敛到 `[0, 1, 1, 0]`（误差 `1e-2` 内）。
- 训练过程中不出现 `nan`/`inf`；固定 `random.seed(42)` 时输出可复现。
- 在 `nn.py` 中临时把 `Layer.__call__` 改成 `out[0]`（只返回第一个神经元）应导致训练失败，用来确认你确实在训练整个网络。
- 至少改一次超参数（如学习率 `0.2 → 0.05` 或隐藏层 `4 → 8`），记录 loss 曲线差异，能解释“太快/太慢”的原因。

**排错清单**：

| 症状 | 先查什么 |
| :--- | :--- |
| `gradcheck` 不通过 | 局部反向是否用 `+=`；拓扑排序是否逆序；`Value` 的 `_prev` 是否传对；`exp/tanh` 的局部导数 |
| `train_xor.py` 报 `AttributeError` | `engine.py` 是否漏了 `__radd__`/`__rmul__`/`__neg__`；`sum` 是否有初始值 |
| loss 不降或变 NaN | 学习率是否过大；是否在 `backward` 前清零；`Value` 初始化是否全 0 导致对称 |
| 输出一直 0.5 | 隐藏层是否全死（ReLU 场景）；`MLP` 最后一层是否错误地用了 tanh；数据/标签是否写反 |
| 预测收敛但 loss 不降 | 梯度是否累加到了旧图；每个 step 是否重新 `forward` |

**可选扩展**（任选其一，写进 README）：

- 把 `Value` 换成 NumPy 数组版，支持批量；对比训练时间与梯度一致性。
- 实现 Adam（`m/v` 一阶二阶矩）并替换 SGD，比较 XOR 收敛步数。
- 增加 `sigmoid`/`relu` 激活，比较不同激活对 XOR 的影响。
- 给 `Value` 加 `__repr__`，打印计算图拓扑；或把 `backward()` 改成迭代拓扑排序，避免深图递归。
- 保存/加载参数（JSON 或 pickle），验证推理可复现。

## 本章小结

- 自动微分对计算图应用链式法则；前向模式适合输入少，反向模式适合标量损失与高维参数，是深度学习的默认选择。反向传播的局部规则是“上游梯度乘以局部雅可比并累加”，矩阵形式为 `z̄ = ā ⊙ σ'(z)`、`W̄ = z̄ xᵀ`、`x̄ = Wᵀ z̄`。
- Softmax 加交叉熵的梯度是 `p - y`；批量取平均时再除以 `B`，实现时必须处理指数溢出。
- `L`-光滑给出下降引理，`η < 2/L` 保证函数值严格下降；`μ`-强凸进一步给出线性收敛，`‖g‖² ≥ 2μ(f - f*)` 是关键桥梁。动量法用速度平滑震荡、加速平缓方向；牛顿法用 Hessian 逆修正曲率，具有局部二次收敛但计算代价高；Adam 用一阶/二阶矩做自适应步长。
- KL 非负且不对称；ELBO 是 `log p(x)` 的下界，差距为 `KL(q‖p(z|x))`，最大化 ELBO 等价于做变分后验推断。
- 迷你自动微分引擎揭示了框架的底层机制：计算图、局部反向、梯度累加与拓扑排序；工程化时还要考虑模块拆分、梯度检查、显存与数值稳定。
- 排错顺序：先梯度检查，再单 batch 过拟合，再扫学习率，最后查数值稳定/显存/batch 约定；不要一上来就调超参。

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
