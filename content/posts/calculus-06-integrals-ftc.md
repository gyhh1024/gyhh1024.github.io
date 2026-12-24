---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 6
series_title: 微积分
tags: [微积分, 数学基础, 机器学习]
title: 微积分 06 · 定积分、微积分基本定理与积分技巧
summary: 把积分当累加器：从黎曼和、变上限积分到牛顿-莱布尼茨公式，用 Python 实现梯形/辛普森并验证误差阶，覆盖换元、分部、裂项、反常积分与排错，附面试速查和可运行小任务。
---

## 本章目标与前置知识

微分回答“某一瞬间变化多快”，积分回答“把无数微小贡献累加起来总量是多少”。这两件事看似相反，却被微积分基本定理（Fundamental Theorem of Calculus，FTC）紧紧绑在一起：求导与积分互为逆运算。本章先从黎曼和的上下和夹逼出发，严格定义定积分；再证明变上限积分求导与牛顿-莱布尼茨公式；随后系统训练换元、分部、裂项三大积分技巧；最后处理反常积分与辛普森数值积分。

对程序员来说，这一章真正的产出不是“背更多公式”，而是三件事：看到累加场景能写出积分；看到实现结果能判断误差是不是合理；看到数值不对能定位是端点、步长还是公式用错。

读完本章你应当能够：

- 把“速率 × 时间”“密度 × 体积”“概率 × 取值”这类累加问题写成定积分，并用 Python 数值算出来。
- 用一句话说清 FTC 为什么成立，能解释变上限积分求导、牛顿-莱布尼茨公式以及“为什么有些原函数写不出来”。
- 实现复合梯形与复合辛普森公式，读懂误差表，判断当前实现处于收敛区还是已经撞上浮点舍入下限。
- 识别换元、分部、裂项三类“题眼”，手算常见积分；知道什么时候应该放弃手算改用数值方法。
- 能排查“端点奇性导致降阶”“换元漏乘导数”“反常积分两侧各自发散”等工程问题。
- 面试时能回答 FTC、数值积分误差阶、蒙特卡洛与确定性积分的取舍。

前置知识为[微积分 04 · 微分中值定理、洛必达法则与最优化](calculus-04-mvt-lhopital.md)中的拉格朗日中值定理，以及[微积分 05 · 泰勒展开、余项推导与数值近似](calculus-05-taylor-error.md)中的泰勒公式与误差阶分析。连续性与闭区间最值定理来自第二章。

## 程序员视角：这章用在哪

先给结论：积分不是考古题，它是“把连续变化累加起来”的通用工具。你写业务代码时，只要遇到速率、密度、概率、能量这类量，背后往往就是积分；你调模型时，损失函数是期望，梯度是导数的累加，数值积分的误差会直接影响训练稳定性。即使不做算法工程师，图形、音视频、后端数据、性能分析、嵌入式控制也都会撞上它。

最直接的落点是图形、游戏与嵌入式。物理引擎把速度积分成位移、把加速度积分成速度；固定时间步的欧拉/Verlet/RK4 积分器写错，表现就是穿模、抖动、弹簧越跑越炸。光照计算里的半球积分、粗糙表面的 BRDF 近似，决定了材质看起来“对不对”。嵌入式里的 PID 控制，I 项本质就是误差对时间的积分，积分饱和和采样周期变化都会让控制发散；电量计、ADC 采样、传感器融合同样依赖“采样 × 时间”的累加。这些岗位不需要你证明黎曼可积，但需要你知道积分误差会积累、步长会影响稳定性。常见技术栈包括 NumPy/SciPy 的数值积分、FFmpeg 的音频滤波/重采样、librosa 的 STFT、Unity/Unreal 的物理积分器；面试更常问误差阶、FTC 与浮点稳定性，而不是手推可积性证明。

后端、数据与音视频场景更“隐形”。指标系统按速率累计流量、按功率累计能耗、按 QPS 曲线估算配额；AUC 用梯形法对 ROC 曲线积分；推荐里的 CTR 校准、生存分析、收入分布、校准曲线都在和密度/期望打交道。音视频里，信号能量是平方后的积分，滤波器和编解码器要处理端点与采样率，STFT 的加窗与重叠会直接改变频谱。ML 应用里，训练损失是数据分布上的期望，ELBO 里的重构项也是期望，工程上通常用蒙特卡洛采样估计——采样方差大、样本少，训练就会抖。面试里，数值积分误差阶、FTC、p-积分判据、蒙特卡洛与梯形法的取舍都是常见区分点。哪些可以先跳过？上下和的 ε-δ 严格证明、狄利克雷函数的不可积性、条件收敛级数重排的细节，第一遍可以只记结论；等你要做数值分析、图形学或面试被追问时再回来看折叠块。工程上更重要的是：先会写、先会验、先会排错，再回头补“为什么”。

- **图形/物理/嵌入式**：位移、能量、PID 积分项、传感器累计；关注步长、稳定性与误差积累。
- **音视频/信号**：能量、功率、滤波系数、窗口函数；关注端点奇性和采样率。
- **后端/数据**：流量/能耗累计、AUC、校准、期望；采样点不等距时用梯形，不要直接求和。
- **ML/AI**：期望损失、ELBO、概率归一化；蒙特卡洛便宜但方差大，低维光滑积分优先确定性方法。
- **面试与排错**：FTC 的解释、误差阶、p 判据是高频；线上先查端点、步长、公式三项。

## 从面积到黎曼积分：分割、求和与夹逼

求曲线下方的面积，最朴素的办法是“分割—近似—求和—取极限”。把区间分成很多小段，每段用矩形近似，再把矩形面积加起来；当最大段长趋于零时，如果这些和趋于同一个有限数，就把它定义为定积分：

$$
I=\int_a^b f(x)\,dx=\lim_{\lambda\to0}\sum_{i=1}^n f(\xi_i)\Delta x_i
$$

这里的样本点可以任意选，最大段长记作 λ。这个定义的美妙之处在于：它不关心你用什么公式求原函数，只关心“细网格上的矩形和是否稳定”。下面这段代码就是最朴素的黎曼和，中点取样本点时误差按 `O(1/n^2)` 下降：

```python
import numpy as np


def riemann_sum(f, a, b, n, rule="mid"):
    """用 n 个等宽小区间近似积分；rule 控制样本点取左端、右端还是中点。"""
    h = (b - a) / n
    if rule == "left":
        xs = a + h * np.arange(n)
    elif rule == "right":
        xs = a + h * np.arange(1, n + 1)
    else:
        xs = a + h * (np.arange(n) + 0.5)
    return float(np.sum(f(xs)) * h)


f = lambda x: x * x
for n in [10, 100, 1000, 10000]:
    mid = riemann_sum(f, 0.0, 1.0, n, "mid")
    print(f"n={n:5d} midpoint={mid:.10f} err={abs(mid - 1/3):.3e}")
```

运行输出：

```text
n=   10 midpoint=0.3325000000 err=8.333e-04
n=  100 midpoint=0.3333250000 err=8.333e-06
n= 1000 midpoint=0.3333332500 err=8.333e-08
n=10000 midpoint=0.3333333325 err=8.333e-10
```

注意两点：积分变量是哑变量，把 x 换成 t 不改变定积分的值；定积分是一个数，不定积分是一族函数，两者由下一节的 FTC 联系起来。

### 上和、下和与可积性判据

由于样本点可以任意选，直接用定义验证可积性并不方便。对每个小区间，取上确界 `M_i` 与下确界 `m_i`，得到上和与下和；当上下两条“阶梯面积”的差可以任意小时，函数就可积。直观上，这就是用两床越来越贴合的地毯从上下夹住曲线。

连续函数在闭区间上一定可积；有限个间断点的有界函数、单调函数也可积，但狄利克雷函数不可积。更完整的定义、证明与反例放在折叠块里，第一遍读只需记住“上下和夹逼”这个核心画面。

<details>
<summary>数学推导（可选看）：上下和夹逼、连续函数可积性与狄利克雷反例</summary>

**定义**：对分割 $P$，令 $M_i=\sup_{[x_{i-1},x_i]}f$、$m_i=\inf_{[x_{i-1},x_i]}f$，定义

$$
S(P)=\sum_{i=1}^n M_i\Delta x_i,\qquad s(P)=\sum_{i=1}^n m_i\Delta x_i
$$

对任何黎曼和都有 $s(P)\le S_n\le S(P)$。当 $f$ 连续时，$M_i,m_i$ 都能取到；一般地，可积的充要条件是

$$
\inf_P S(P)=\sup_P s(P)
$$

等价地，对任意 $\epsilon>0$，存在分割 $P$ 使 $S(P)-s(P)<\epsilon$。这个判据把“所有样本点的极限”压缩成“上下两条地毯的夹逼”。

**闭区间上的连续函数必可积**：由第二章的一致连续性，对给定 $\epsilon>0$，存在 $\delta>0$，使任意两点距离小于 $\delta$ 时函数值之差小于 $\dfrac{\epsilon}{b-a}$。取分割使 $\lambda<\delta$，则每个区间上 $M_i-m_i<\dfrac{\epsilon}{b-a}$，于是

$$
S(P)-s(P)=\sum_{i=1}^n(M_i-m_i)\Delta x_i<\frac{\epsilon}{b-a}\sum_{i=1}^n\Delta x_i=\epsilon
$$

由可积性判据，$f$ 可积。

**狄利克雷函数不可积**：$D(x)$ 在有理数取 $1$、无理数取 $0$。它的每个小区间上确界为 $1$、下确界为 $0$，故任何分割都有 $S(P)=b-a$、$s(P)=0$，差始终为 $b-a$，无法任意小。

</details>

```svg
<!-- caption: 图 6-1：黎曼上下和夹逼：左图下和取左端点高度（n=8，S₋≈0.2734），右图上和取右端点高度（S₊≈0.3984），二者夹住 ∫₀¹x²dx=1/3；n 增大时差 S₊−S₋=1/n 趋于 0 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr61" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="28" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">黎曼上下和：8 个矩形从两侧夹住 y = x² 下的面积</text>
  <!-- Left panel: lower sum -->
  <rect x="16" y="44" width="374" height="292" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="66" font-size="12" font-weight="bold" fill="var(--svg-ink)">下和：取左端点（n = 8）</text>
  <text x="74" y="84" font-size="11" fill="var(--svg-muted)">y = x²</text>
  <!-- lower rectangles i=1..7 -->
  <rect x="100" y="286.875" width="36" height="3.125" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="136" y="277.5" width="36" height="12.5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="172" y="261.875" width="36" height="28.125" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="208" y="240" width="36" height="50" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="244" y="211.875" width="36" height="78.125" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="280" y="177.5" width="36" height="112.5" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <rect x="316" y="136.875" width="36" height="153.125" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="0.8"/>
  <!-- curve + axes for left -->
  <path d="M 64.0,290.0 L 71.2,289.9 L 78.4,289.5 L 85.6,288.9 L 92.8,288.0 L 100.0,286.9 L 107.2,285.5 L 114.4,283.9 L 121.6,282.0 L 128.8,279.9 L 136.0,277.5 L 143.2,274.9 L 150.4,272.0 L 157.6,268.9 L 164.8,265.5 L 172.0,261.9 L 179.2,258.0 L 186.4,253.9 L 193.6,249.5 L 200.8,244.9 L 208.0,240.0 L 215.2,234.9 L 222.4,229.5 L 229.6,223.9 L 236.8,218.0 L 244.0,211.9 L 251.2,205.5 L 258.4,198.9 L 265.6,192.0 L 272.8,184.9 L 280.0,177.5 L 287.2,169.9 L 294.4,162.0 L 301.6,153.9 L 308.8,145.5 L 316.0,136.9 L 323.2,128.0 L 330.4,118.9 L 337.6,109.5 L 344.8,99.9 L 352.0,90.0" fill="none" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <line x1="52" y1="290" x2="362" y2="290" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr61)"/>
  <line x1="64" y1="292" x2="64" y2="82" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr61)"/>
  <text x="56" y="94" font-size="10" fill="var(--svg-muted)" text-anchor="end">1</text>
  <text x="56" y="294" font-size="10" fill="var(--svg-muted)" text-anchor="end">0</text>
  <text x="64" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">0</text>
  <text x="352" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1</text>
  <text x="32" y="326" font-size="11" font-weight="bold" fill="var(--svg-green)">S₋(8) ≈ 0.2734</text>
  <!-- Right panel: upper sum -->
  <rect x="410" y="44" width="374" height="292" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="426" y="66" font-size="12" font-weight="bold" fill="var(--svg-ink)">上和：取右端点（n = 8）</text>
  <text x="468" y="84" font-size="11" fill="var(--svg-muted)">y = x²</text>
  <!-- upper rectangles i=0..7 -->
  <rect x="458" y="286.875" width="36" height="3.125" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="494" y="277.5" width="36" height="12.5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="530" y="261.875" width="36" height="28.125" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="566" y="240" width="36" height="50" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="602" y="211.875" width="36" height="78.125" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="638" y="177.5" width="36" height="112.5" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="674" y="136.875" width="36" height="153.125" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <rect x="710" y="90" width="36" height="200" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="0.8"/>
  <!-- curve (same shape shifted) + axes for right -->
  <path d="M 64.0,290.0 L 71.2,289.9 L 78.4,289.5 L 85.6,288.9 L 92.8,288.0 L 100.0,286.9 L 107.2,285.5 L 114.4,283.9 L 121.6,282.0 L 128.8,279.9 L 136.0,277.5 L 143.2,274.9 L 150.4,272.0 L 157.6,268.9 L 164.8,265.5 L 172.0,261.9 L 179.2,258.0 L 186.4,253.9 L 193.6,249.5 L 200.8,244.9 L 208.0,240.0 L 215.2,234.9 L 222.4,229.5 L 229.6,223.9 L 236.8,218.0 L 244.0,211.9 L 251.2,205.5 L 258.4,198.9 L 265.6,192.0 L 272.8,184.9 L 280.0,177.5 L 287.2,169.9 L 294.4,162.0 L 301.6,153.9 L 308.8,145.5 L 316.0,136.9 L 323.2,128.0 L 330.4,118.9 L 337.6,109.5 L 344.8,99.9 L 352.0,90.0" transform="translate(394,0)" fill="none" stroke="var(--svg-accent)" stroke-width="2.5"/>
  <line x1="446" y1="290" x2="756" y2="290" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr61)"/>
  <line x1="458" y1="292" x2="458" y2="82" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr61)"/>
  <text x="450" y="94" font-size="10" fill="var(--svg-muted)" text-anchor="end">1</text>
  <text x="450" y="294" font-size="10" fill="var(--svg-muted)" text-anchor="end">0</text>
  <text x="458" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">0</text>
  <text x="746" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1</text>
  <text x="426" y="326" font-size="11" font-weight="bold" fill="var(--svg-rose)">S₊(8) ≈ 0.3984</text>
  <text x="400" y="353" font-size="11" fill="var(--svg-ink)" text-anchor="middle">S₋(n) ≤ ∫₀¹ x² dx ≤ S₊(n)，且 S₊(n) − S₋(n) = 1/n → 0</text>
</svg>
```

### 用上下和算出 `∫_0^1 x^2 dx`

取 n 等分，`Δx = 1/n`。由于 x^2 在 `[0,1]` 上递增，下和取左端点、上和取右端点。利用平方和公式，可以算出上下和的闭式：

$$
s_n=\frac{(n-1)(2n-1)}{6n^2},\qquad S_n=\frac{(n+1)(2n+1)}{6n^2}
$$

两者都趋于 `1/3`，且差 `S_n-s_n=1/n` 趋于零，于是由夹逼得到 `∫_0^1 x^2 dx=1/3`。下面用代码直接数矩形，同时检查上下和之差：

```python
import numpy as np

for n in [10, 100, 1000]:
    k = np.arange(n)
    lower = float(np.sum((k / n) ** 2) / n)          # 左端点：k=0,...,n-1
    upper = float(np.sum(((k + 1) / n) ** 2) / n)    # 右端点：k=1,...,n
    print(f"n={n:5d}: lower={lower:.7f}, upper={upper:.7f}, gap={upper-lower:.7f}")
```

运行输出：

```text
n=   10: lower=0.2850000, upper=0.3850000, gap=0.1000000
n=  100: lower=0.3283500, upper=0.3383500, gap=0.0100000
n= 1000: lower=0.3328335, upper=0.3338335, gap=0.0010000
```

每把 n 增大 10 倍，误差缩小 10 倍，与 `S_n-s_n=1/n` 完全一致。这个例子值得记住：它展示了“数值积分收敛”的最原始形态——不是公式算得漂亮，而是差距在缩小。

<details>
<summary>数学推导（可选看）：平方和公式与上下和极限</summary>

平方和公式为

$$
\sum_{k=1}^{n}k^2=\frac{n(n+1)(2n+1)}6
$$

于是

$$
S_n=\frac{1}{n^3}\sum_{k=1}^{n}k^2=\frac{(n+1)(2n+1)}{6n^2},\qquad
s_n=\frac{1}{n^3}\sum_{k=0}^{n-1}k^2=\frac{(n-1)n(2n-1)}{6n^3}
$$

整理得 $s_n=\dfrac{(n-1)(2n-1)}{6n^2}$，且

$$
S_n-s_n=\frac{(n+1)(2n+1)-(n-1)(2n-1)}{6n^2}=\frac{1}{n}
$$

两式取 $n\to\infty$ 的极限均为 $1/3$。

</details>

### 定积分的基本性质

设 `f,g` 在 `[a,b]` 上可积，定积分满足四条基本性质：**线性**（常数倍与和可以拆开）、**区间可加**（在中间点拆成两段相加）、**保序**（函数大，积分也大）、**绝对可积**（先取绝对值再积分，不会更小）。其中区间可加配合 a>b 时交换上下限变号，能让分段函数和奇偶对称的积分写得很短。

一个常用结论是**积分中值定理**：连续函数在区间上的平均值，一定等于某个点处的函数值：

$$
\int_a^b f(x)\,dx=f(\xi)(b-a)
$$

它的证明只用到最值定理、保序和介值定理；下一节证明变上限积分求导时，它就是关键工具。

<details>
<summary>数学推导（可选看）：四条基本性质与积分中值定理的证明</summary>

设 $f,g$ 在 $[a,b]$ 上可积，则：

- **线性**：$\int_a^b(\alpha f+\beta g)\,dx=\alpha\int_a^b f\,dx+\beta\int_a^b g\,dx$。
- **区间可加**：$\int_a^b f\,dx=\int_a^c f\,dx+\int_c^b f\,dx$，并约定 $\int_a^a f=0$、$\int_a^b f=-\int_b^a f$。
- **保序**：若 $f\le g$，则 $\int_a^b f\,dx\le\int_a^b g\,dx$。
- **绝对可积**：$\left|\int_a^b f\,dx\right|\le\int_a^b|f|\,dx$。

**积分中值定理**：若 $f$ 在 $[a,b]$ 上连续，则由最值定理，$m\le f(x)\le M$；积分保序给出

$$
m(b-a)\le\int_a^b f\le M(b-a)
$$

除以 $b-a$ 得 $\frac1{b-a}\int_a^b f\in[m,M]$。再由介值定理，该值等于某个 $f(\xi)$，即 $\int_a^b f=f(\xi)(b-a)$。

</details>

## 变上限积分与微积分基本定理

前面把积分定义成面积的极限，现在问：积分与导数究竟如何联系？固定下限 a，让上限 x 变化，定义变上限积分函数：

$$
\Phi(x)=\int_a^x f(t)\,dt
$$

它表示从 a 到 x 的累计面积。直觉上，x 增大一点点，新增面积就是当前高度乘上宽度，因此累计面积的增长速度正是当前高度。这就是 FTC 的第一部分：

$$
\Phi'(x)=f(x)
$$

第二部分的牛顿-莱布尼茨公式则把定积分计算变成“找原函数、代上下限”：

$$
\int_a^b f(x)\,dx=F(b)-F(a),\qquad F'(x)=f(x)
$$

这两个结论是微积分的枢纽：第一部分说明“每个连续函数都有原函数”（至少有一个变上限积分），第二部分说明“求总量可以靠原函数”。它同时回答了一个长期困惑：为什么有些积分求不出初等原函数？因为“原函数存在”和“原函数能用初等函数表示”是两回事；像 `e^(-x^2)`、`sin x/x` 的原函数都存在，但无法用有限个初等函数组合表示。

```svg
<!-- caption: 图 6-2：变上限积分 Φ(x)=∫ₐˣf(t)dt 的求导：增量 Φ(x+h)−Φ(x) 是窄条面积，由积分中值定理约等于 f(x)h，除以 h 后取极限得 Φ'(x)=f(x) -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr62" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <!-- Left panel: area function -->
  <rect x="16" y="46" width="464" height="292" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">面积函数 Φ(x) 与增量条带</text>
  <!-- area a..x -->
  <path d="M 124.0,193.7 L 128.5,191.9 L 133.0,190.1 L 137.5,188.3 L 142.0,186.6 L 146.5,184.9 L 151.0,183.3 L 155.5,181.7 L 160.0,180.2 L 164.5,178.7 L 169.0,177.3 L 173.5,176.0 L 178.0,174.7 L 182.5,173.5 L 187.0,172.4 L 191.5,171.3 L 196.0,170.3 L 200.5,169.3 L 205.0,168.5 L 209.5,167.7 L 214.0,166.9 L 218.5,166.3 L 223.0,165.7 L 227.5,165.2 L 232.0,164.8 L 236.5,164.4 L 241.0,164.1 L 245.5,163.9 L 250.0,163.7 L 254.5,163.7 L 259.0,163.7 L 263.5,163.7 L 268.0,163.9 L 272.5,164.1 L 277.0,164.3 L 281.5,164.6 L 286.0,165.0 L 290.5,165.5 L 295.0,166.0 L 299.5,166.6 L 304.0,167.2 L 304.0,290.0 L 124.0,290.0 Z" fill="var(--svg-accent-soft)" opacity="0.8"/>
  <!-- strip x..x+h -->
  <path d="M 304.0,167.2 L 307.4,167.7 L 310.8,168.2 L 314.1,168.8 L 317.5,169.3 L 320.9,169.9 L 324.2,170.6 L 327.6,171.2 L 331.0,171.9 L 334.4,172.6 L 337.7,173.3 L 341.1,174.1 L 344.5,174.8 L 344.5,290.0 L 304.0,290.0 Z" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <!-- curve f -->
  <path d="M 70.0,218.0 L 74.5,215.9 L 79.0,213.8 L 83.5,211.7 L 88.0,209.6 L 92.5,207.6 L 97.0,205.5 L 101.5,203.5 L 106.0,201.5 L 110.5,199.5 L 115.0,197.5 L 119.5,195.6 L 124.0,193.7 L 128.5,191.9 L 133.0,190.1 L 137.5,188.3 L 142.0,186.6 L 146.5,184.9 L 151.0,183.3 L 155.5,181.7 L 160.0,180.2 L 164.5,178.7 L 169.0,177.3 L 173.5,176.0 L 178.0,174.7 L 182.5,173.5 L 187.0,172.4 L 191.5,171.3 L 196.0,170.3 L 200.5,169.3 L 205.0,168.5 L 209.5,167.7 L 214.0,166.9 L 218.5,166.3 L 223.0,165.7 L 227.5,165.2 L 232.0,164.8 L 236.5,164.4 L 241.0,164.1 L 245.5,163.9 L 250.0,163.7 L 254.5,163.7 L 259.0,163.7 L 263.5,163.7 L 268.0,163.9 L 272.5,164.1 L 277.0,164.3 L 281.5,164.6 L 286.0,165.0 L 290.5,165.5 L 295.0,166.0 L 299.5,166.6 L 304.0,167.2 L 308.5,167.8 L 313.0,168.6 L 317.5,169.3 L 322.0,170.2 L 326.5,171.0 L 331.0,171.9 L 335.5,172.8 L 340.0,173.8 L 344.5,174.8 L 349.0,175.8 L 353.5,176.9 L 358.0,178.0 L 362.5,179.1 L 367.0,180.2 L 371.5,181.3 L 376.0,182.4 L 380.5,183.6 L 385.0,184.7 L 389.5,185.8 L 394.0,187.0 L 398.5,188.1 L 403.0,189.2 L 407.5,190.3 L 412.0,191.4 L 416.5,192.5 L 421.0,193.5 L 425.5,194.5 L 430.0,195.5" fill="none" stroke="var(--svg-accent)" stroke-width="2.4"/>
  <!-- axes -->
  <line x1="55" y1="290" x2="445" y2="290" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr62)"/>
  <line x1="70" y1="290" x2="70" y2="86" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr62)"/>
  <text x="448" y="294" font-size="11" fill="var(--svg-ink)">t</text>
  <text x="62" y="84" font-size="11" fill="var(--svg-ink)" text-anchor="end">y</text>
  <!-- dashed verticals -->
  <line x1="124" y1="193.7" x2="124" y2="290" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="4,3"/>
  <line x1="304" y1="167.2" x2="304" y2="290" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="4,3"/>
  <line x1="344.5" y1="174.8" x2="344.5" y2="290" stroke="var(--svg-muted)" stroke-width="1" stroke-dasharray="4,3"/>
  <text x="124" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">a</text>
  <text x="304" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="middle">x</text>
  <text x="348" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="start">x+h</text>
  <text x="212" y="252" font-size="12" font-weight="bold" fill="var(--svg-accent)" text-anchor="middle">Φ(x)</text>
  <text x="352" y="206" font-size="10" fill="var(--svg-amber)">增量 ≈ f(x)h</text>
  <text x="356" y="136" font-size="11" fill="var(--svg-accent)">f(t)</text>
  <!-- Right panel: proof steps -->
  <rect x="496" y="46" width="288" height="292" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="512" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">为什么 Φ'(x) = f(x)？</text>
  <rect x="508" y="82" width="264" height="44" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1"/>
  <text x="520" y="100" font-size="11" font-weight="bold" fill="var(--svg-accent)">① 取增量</text>
  <text x="520" y="116" font-size="10" fill="var(--svg-ink)">Φ(x+h) − Φ(x) = 窄条面积</text>
  <rect x="508" y="134" width="264" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1"/>
  <text x="520" y="152" font-size="11" font-weight="bold" fill="var(--svg-teal)">② 积分中值定理</text>
  <text x="520" y="168" font-size="10" fill="var(--svg-ink)">窄条面积 = f(ξ)·h，ξ ∈ [x, x+h]</text>
  <rect x="508" y="186" width="264" height="44" rx="6" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1"/>
  <text x="520" y="204" font-size="11" font-weight="bold" fill="var(--svg-green)">③ 令 h → 0</text>
  <text x="520" y="220" font-size="10" fill="var(--svg-ink)">ξ → x，f 连续 ⇒ f(ξ) → f(x)</text>
  <rect x="508" y="238" width="264" height="44" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1"/>
  <text x="520" y="256" font-size="11" font-weight="bold" fill="var(--svg-amber)">④ 取极限</text>
  <text x="520" y="272" font-size="10" fill="var(--svg-ink)">[Φ(x+h) − Φ(x)] / h → f(x)</text>
  <text x="508" y="304" font-size="11" font-weight="bold" fill="var(--svg-accent)">所以 Φ'(x) = f(x)</text>
  <text x="508" y="324" font-size="10" fill="var(--svg-ink)">每个连续函数都有原函数</text>
</svg>
```

### 变上限积分求导的证明

**定理**：若 f 在 `[a,b]` 上连续，则 Φ 在 `[a,b]` 上可导，且 `Φ'(x)=f(x)`；端点处为单侧导数。

证明的关键是：把增量写成一段窄条面积，用积分中值定理把它近似成“某个高度乘 h”，再让 `h→0`。由于 f 连续，那个“某个高度”会被迫收敛到 `f(x)`。

<details>
<summary>数学推导（可选看）：变上限积分求导与“每个连续函数都有原函数”</summary>

取 $x\in(a,b)$ 与 $h\ne0$，由区间可加性：

$$
\Phi(x+h)-\Phi(x)=\int_x^{x+h}f(t)\,dt
$$

当 $h>0$ 时，$f$ 在 $[x,x+h]$ 上连续，由积分中值定理存在 $\xi_h\in[x,x+h]$，使

$$
\Phi(x+h)-\Phi(x)=f(\xi_h)h
$$

于是 $\dfrac{\Phi(x+h)-\Phi(x)}h=f(\xi_h)$。当 $h\to0^+$ 时，$\xi_h\to x$；由 $f$ 连续，$f(\xi_h)\to f(x)$。$h<0$ 时在 $[x+h,x]$ 上用同样的中值定理，$\xi_h\in[x+h,x]$，同样有 $\xi_h\to x$，得到左导数也等于 $f(x)$。因此 $\Phi'(x)=f(x)$。

**推论**：每个连续函数都有原函数，且 $\Phi(x)=\int_a^x f(t)\,dt$ 就是一个。注意“存在”不等于“能用初等函数表示”：$e^{-x^2}$、$\dfrac{\sin x}{x}$ 的原函数都存在，却无法用有限个初等函数组合表示。

</details>

### 牛顿-莱布尼茨公式的完整证明

**定理**：设 f 在 `[a,b]` 上连续，F 是 f 的一个原函数（即 `F'(x)=f(x)`），则：

$$
\int_a^b f(x)\,dx=F(b)-F(a)
$$

两种证明分别从“分割 + 中值定理”和“面积函数差为常数”出发，核心都是求导与积分互逆。

<details>
<summary>数学推导（可选看）：牛顿-莱布尼茨公式的两种证明</summary>

**证明一（分割加中值定理）**：任取分割 $P$，在每个小区间 $[x_{i-1},x_i]$ 上对 $F$ 用拉格朗日中值定理，存在 $\xi_i\in(x_{i-1},x_i)$ 使

$$
F(x_i)-F(x_{i-1})=F'(\xi_i)\Delta x_i=f(\xi_i)\Delta x_i
$$

对 $i$ 求和，左端望远镜消去：

$$
F(b)-F(a)=\sum_{i=1}^n f(\xi_i)\Delta x_i
$$

右端是 $f$ 的一个黎曼和。令 $\lambda\to0$，由于 $f$ 连续可积，黎曼和趋于 $\int_a^b f$，故 $F(b)-F(a)=\int_a^b f$。

**证明二（原函数差为常数）**：令 $G(x)=\Phi(x)-F(x)$，由变上限求导公式 $G'(x)=f(x)-f(x)=0$。由拉格朗日中值定理的推论，$G$ 在 $[a,b]$ 上为常数。又 $\Phi(a)=0$，故 $G(x)=\Phi(x)-F(x)=-F(a)$，即 $\Phi(x)=F(x)-F(a)$。取 $x=b$ 即得结论。

</details>

### 手算算例与变限积分求导

有了 FTC，定积分计算就变成机械流程：找到原函数，代入上下限相减。几个必须熟的例子：x^2 在 `[0,1]` 上积出 `1/3`；`1/x` 从 1 到 e 积出 1；`sin x` 从 0 到 `π/2` 积出 1；`1/(1+x^2)` 从 0 到 1 积出 `π/4`；奇函数在对称区间上积出 0；带绝对值的 `|x-1|` 在 `[0,2]` 上拆成两段，结果是 1。

当积分的上限或下限也是函数时，要用链式法则。最重要的例子是：

$$
\frac{d}{dx}\int_x^{x^2}e^{-t^2}\,dt=2x\,e^{-x^4}-e^{-x^2}
$$

注意两点：上限 x^2 的导数是 2x，要乘进去；下限 x 的导数是 1，对应项要带负号。最常见的 bug 就是只对上限求导、漏掉下限项，或者忘记链式因子。下面用 `math.erf` 给出一个可验证的数值对照：

```python
import math

# F(x) = ∫_x^{x^2} e^{-t^2} dt = (√π/2) * (erf(x^2) - erf(x))
def F(x):
    return 0.5 * math.sqrt(math.pi) * (math.erf(x * x) - math.erf(x))


x0, h = 0.7, 1e-6
fd = (F(x0 + h) - F(x0 - h)) / (2 * h)
exact = 2 * x0 * math.exp(-x0**4) - math.exp(-x0**2)
print(f"F'(0.7) numeric={fd:.10f}, analytic={exact:.10f}, diff={abs(fd - exact):.2e}")
```

运行输出：

```text
F'(0.7) numeric=0.4885424889, analytic=0.4885424889, diff=3.51e-11
```

<details>
<summary>数学推导（可选看）：变限积分求导的一般公式与全部算例</summary>

设 $u(x),v(x)$ 可导，$f$ 连续，则

$$
\frac{d}{dx}\int_{u(x)}^{v(x)}f(t)\,dt=f\bigl(v(x)\bigr)v'(x)-f\bigl(u(x)\bigr)u'(x)
$$

例如：

$$
\frac{d}{dx}\int_0^{x^2}\sin t\,dt=2x\sin(x^2)
$$

$$
\frac{d}{dx}\int_x^{x^2}e^{-t^2}\,dt=2x\,e^{-x^4}-e^{-x^2}
$$

**基本算例**：

$$
\int_0^1 x^2\,dx=\left[\frac{x^3}{3}\right]_0^1=\frac13,\qquad
\int_1^e \frac{dx}{x}=[\ln x]_1^e=1
$$

$$
\int_0^{\pi/2}\sin x\,dx=[-\cos x]_0^{\pi/2}=1,\qquad
\int_0^1\frac{dx}{1+x^2}=[\arctan x]_0^1=\frac\pi4
$$

奇函数在对称区间上积分为零，例如 $\int_{-1}^1 x^3\,dx=0$。带绝对值的：

$$
\int_0^2|x-1|\,dx=\int_0^1(1-x)\,dx+\int_1^2(x-1)\,dx=\frac12+\frac12=1
$$

</details>

## 换元、分部与裂项：积分技巧的系统训练

与求导有完整算法不同，求原函数更像一门“识别结构”的手艺。最常用的三大技巧可以整理成一张题眼表：看到复合函数乘以内层导数，试第一换元；看到根式，试第二换元；看到“多项式 × 指数/三角/对数”，试分部；看到有理分式，先除后拆。所有不定积分结果都默认加任意常数 C。

| 看到的形态 | 首选技巧 | 一句话 |
| :--- | :--- | :--- |
| 复合函数 × 内层导数 | 第一换元（凑微分） | 把内层整体换成 u |
| 根式 `sqrt(a^2-x^2)` 等 | 第二换元 | 用三角代换消根号 |
| 多项式 × 指数/三角/对数 | 分部积分/表格法 | 反对幂指三选 u |
| 有理分式 | 裂项 | 先除后拆，按因式类型拆 |

### 第一换元法（凑微分）

若 `u=g(x)` 可导，则 `du=g'(x) dx`，于是：

$$
\int f\bigl(g(x)\bigr)g'(x)\,dx=\int f(u)\,du
$$

使用要点是“看到 `g'(x)` 就凑出 du”。例如 `2x cos(x^2)` 中的 2x 正好是 x^2 的导数，积出来就是 `sin(x^2)`；`x/(1+x^2)` 中的 x 配上常数 `1/2` 后正好凑成对数。定积分做第一换元时，若同时换上下限，就不必再换回 x；这是工程上最省事、也最不容易错的做法。

<details>
<summary>数学推导（可选看）：第一换元的推导与四个算例</summary>

由链式法则，若 $F'(u)=f(u)$，则 $\dfrac{d}{dx}F(g(x))=f(g(x))g'(x)$，两边积分即得换元公式。

常用算例：

- $\int 2x\cos(x^2)\,dx=\int\cos u\,du=\sin(x^2)+C$，其中 $u=x^2$。
- $\int\dfrac{x}{1+x^2}\,dx=\dfrac12\int\dfrac{d(1+x^2)}{1+x^2}=\dfrac12\ln(1+x^2)+C$。
- $\int\tan x\,dx=\int\dfrac{\sin x}{\cos x}\,dx=-\ln|\cos x|+C$。
- $\int\sin^3x\cos x\,dx=\dfrac14\sin^4x+C$。

定积分同时换限的例子：

$$
\int_0^1 x\sqrt{1+x^2}\,dx
=\frac12\int_1^2\sqrt u\,du
=\frac13\left[u^{3/2}\right]_1^2
=\frac{2\sqrt2-1}{3}
$$

</details>

### 第二换元法（令 `x=φ(t)`）

当被积函数含有根式时，主动令 `x=φ(t)`，把根式消掉。设 φ 严格单调、可导且 `φ'(t)≠0`，则：

$$
\int f(x)\,dx=\int f\bigl(\varphi(t)\bigr)\varphi'(t)\,dt
$$

常见的根式形态与代换如下：

| 根式形态 | 代换 | 化简依据 |
| :--- | :--- | :--- |
| `sqrt(a^2-x^2)` | `x = a sin t` | `1-sin^2t=cos^2t` |
| `sqrt(a^2+x^2)` | `x = a tan t` | `1+tan^2t=sec^2t` |
| `sqrt(x^2-a^2)` | `x = a sec t` | `sec^2t-1=tan^2t` |

例如单位圆四分之一的面积：令 `x=sin t`，`t ∈ [0, π/2]`，则 `dx=cos t dt`、`sqrt(1-x^2)=cos t`，于是 `∫_0^1sqrt(1-x^2) dx=∫_0^(π/2)cos^2t dt=π/4`。再如 `∫ dx/(1+sqrt(x))` 令 `x=t^2`，可化成 `2sqrt(x) - 2ln(1+sqrt(x)) + C`，把无理函数变成了有理函数。

<details>
<summary>数学推导（可选看）：第二换元的推导、圆面积与去根号算例</summary>

**推导**：设 $x=\varphi(t)$，反函数 $t=\varphi^{-1}(x)$ 存在。由链式法则与反函数求导，$\dfrac{dt}{dx}=\dfrac1{\varphi'(t)}$，于是

$$
\int f(x)\,dx=\int f(\varphi(t))\varphi'(t)\,dt
$$

**圆面积算例**：

$$
\int_0^1\sqrt{1-x^2}\,dx
=\int_0^{\pi/2}\cos^2t\,dt
=\frac{\pi}{4}
$$

**去根号算例**：

$$
\int\frac{dx}{1+\sqrt x}
\overset{t=\sqrt x}{=}\int\frac{2t}{1+t}\,dt
=2\int\left(1-\frac1{1+t}\right)dt
=2\sqrt x-2\ln(1+\sqrt x)+C
$$

这里 $x=t^2$、$dx=2t\,dt$，把无理函数化成了有理函数。

</details>

### 分部积分法与表格法

由乘积求导 `(uv)'=u'v+uv'` 两边积分，得分部积分公式：

$$
\int u\,dv=uv-\int v\,du
$$

选择 u 的常用口诀是“反、对、幂、指、三”：反三角函数、对数函数、幂函数、指数函数、三角函数优先顺序。排在前面的取作 u，剩下的与 dx 一起凑成 dv。例如 `x e^x` 积出 `(x-1)e^x+C`；`ln x` 积出 `x ln x - x + C`。

当被积函数是“多项式 × 指数/三角”时，可用表格法：一列反复求导，另一列反复积分，符号正负交替，沿对角线相乘再相加。以 `∫ x^2e^x dx` 为例：

| 符号 | 求导列（取 `u=x^2`） | 积分列（取 `dv=e^x dx`） |
| :---: | :--- | :--- |
| `+` | x^2 | e^x |
| `-` | 2x | e^x |
| `+` | 2 | e^x |
| `-` | 0 | e^x |

沿对角线相乘相加，得到：

$$
\int x^2e^x\,dx=(x^2-2x+2)e^x+C
$$

求导验证：`(x^2-2x+2)'e^x+(x^2-2x+2)e^x=(2x-2+x^2-2x+2)e^x=x^2e^x`。因此 `∫_0^1 x^2 e^x dx = e - 2`。

<details>
<summary>数学推导（可选看）：分部积分推导、循环积分与表格法验证</summary>

**推导**：由乘积求导 $(uv)'=u'v+uv'$，两边积分得

$$
\int u\,dv=uv-\int v\,du
$$

**基本算例**：

$$
\int x e^x\,dx=xe^x-\int e^x\,dx=(x-1)e^x+C
$$

$$
\int\ln x\,dx=x\ln x-\int x\cdot\frac1x\,dx=x\ln x-x+C
$$

**循环积分**：取 $u=e^x$、$dv=\sin x\,dx$，得

$$
I=\int e^x\sin x\,dx=e^x\sin x-\int e^x\cos x\,dx
=e^x\sin x-e^x\cos x-I
$$

移项得 $I=\dfrac12e^x(\sin x-\cos x)+C$。

**表格法**：对 $\int x^2e^x\,dx$，符号按 $+,-,+,-$ 交替，沿对角线相乘：

$$
\int x^2e^x\,dx=(x^2-2x+2)e^x+C
$$

**定积分**：

$$
\int_0^1 x^2e^x\,dx=\left[(x^2-2x+2)e^x\right]_0^1=e-2
$$

</details>

### 有理分式的裂项

有理函数积分的一般流程是：先做多项式除法（若分子次数不低于分母），再把分母因式分解，按因式类型拆成部分分式。四类基本项对应如下：一次因式拆成 `A/(x-a)`，积出对数；重一次因式拆成多个幂次；不可约二次因式拆成 `(Ax+B)/(x^2+px+q)`，配方后得到对数或反正切；重不可约二次因式逐次降幂。

例如 `∫(x+3)/((x+1)(x+2)) dx`，设 `(x+3)/((x+1)(x+2))=(A)/(x+1)+(B)/(x+2)`，解得 A=2、`B=-1`，于是结果是 `2ln|x+1|-ln|x+2|+C`。

<details>
<summary>数学推导（可选看）：四类部分分式与三个完整算例</summary>

**分母因式与拆法**：

| 分母因式 | 拆法 | 积分结果 |
| :--- | :--- | :--- |
| 一次因式 $(x-a)$ | $\dfrac{A}{x-a}$ | $A\ln\lvert x-a\rvert$ |
| 重一次因式 $(x-a)^k$ | $\dfrac{A_1}{x-a}+\cdots+\dfrac{A_k}{(x-a)^k}$ | 幂函数与对数 |
| 不可约二次因式 $x^2+px+q$ | $\dfrac{Ax+B}{x^2+px+q}$ | 配方后对数或 $\arctan$ |
| 重不可约二次因式 | 逐次降幂与配方 | 同上，计算较繁 |

**算例 1（互异一次因式）**：

$$
\int\frac{x+3}{(x+1)(x+2)}\,dx
$$

设 $\dfrac{x+3}{(x+1)(x+2)}=\dfrac{A}{x+1}+\dfrac{B}{x+2}$。两边乘以 $(x+1)(x+2)$ 得 $x+3=A(x+2)+B(x+1)$。令 $x=-1$ 得 $A=2$；令 $x=-2$ 得 $B=-1$。故

$$
\int\left(\frac{2}{x+1}-\frac{1}{x+2}\right)dx
=2\ln|x+1|-\ln|x+2|+C
$$

**算例 2（重根）**：

$$
\int\frac{x+1}{x^2(x-1)}\,dx
$$

设 $\dfrac{x+1}{x^2(x-1)}=\dfrac{A}{x}+\dfrac{B}{x^2}+\dfrac{C}{x-1}$。去分母得 $x+1=Ax(x-1)+B(x-1)+Cx^2$。令 $x=0$ 得 $B=-1$；令 $x=1$ 得 $C=2$；比较 $x^2$ 系数得 $A=-C=-2$。于是

$$
\int\left(-\frac{2}{x}-\frac{1}{x^2}+\frac{2}{x-1}\right)dx
=-2\ln|x|+\frac1x+2\ln|x-1|+C
$$

**算例 3（不可约二次因式）**：

$$
\int\frac{2x+3}{x^2+2x+5}\,dx
=\int\frac{2(x+1)+1}{(x+1)^2+4}\,dx
=\ln(x^2+2x+5)+\frac12\arctan\frac{x+1}{2}+C
$$

这里把分子拆成“分母导数 $2(x+1)$ 加常数 $1$”，前者凑成对数，后者配方成 $\arctan$。

</details>

## 反常积分：无穷区间与无界被积函数

定积分要求积分区间有限、被积函数有界。若区间延伸到无穷，或被积函数在端点附近无界，就要用极限来定义**反常积分**（improper integral）。它的收敛性完全取决于相应极限是否存在：

$$
\int_a^{+\infty}f(x)\,dx=\lim_{R\to+\infty}\int_a^R f(x)\,dx
$$

无界被积函数同理：在奇点附近留出一个小 ε，算完再让 `ε→0^+`。如果奇点在区间内部，必须在奇点处拆成左右两段，**两边分别收敛才算收敛**。

工程上最常查的是 p-积分判据。记住方向相反的两句话：无穷远端要 p>1 才收敛，零点附近要 p<1 才收敛。写成公式：

$$
\int_1^{+\infty}\frac{dx}{x^p}\ \text{converges}\iff p>1,\qquad
\int_0^1\frac{dx}{x^p}\ \text{converges}\iff p<1
$$

例如 `∫_1^(+∞) (1+sin x)/x^2 dx`：因为 `0≤1+sin x≤2`，被积函数不小于 0 且不超过 `2/x^2`，而后者收敛，所以原积分收敛。注意条件收敛的典型 `∫_1^(+∞) sin(x)/x dx` 虽然收敛，但取绝对值后发散；工程上若只追求数值，条件收敛级数的截断误差可能很慢，求和顺序也不能随便换。

<details>
<summary>数学推导（可选看）：两类反常积分、p 判据、比较判别与四个算例</summary>

**无穷区间**：若 $f$ 在 $[a,+\infty)$ 上可积，定义

$$
\int_a^{+\infty}f(x)\,dx=\lim_{R\to+\infty}\int_a^R f(x)\,dx
$$

若极限存在且有限，称积分收敛；否则发散。对 $(-\infty,b]$ 类似；对 $(-\infty,+\infty)$，必须拆成 $\int_{-\infty}^c+\int_c^{+\infty}$，**两部分都收敛**才算收敛。

**无界被积函数**：若 $f$ 在 $(a,b]$ 上可积而在 $a$ 附近无界，定义

$$
\int_a^b f(x)\,dx=\lim_{\epsilon\to0^+}\int_{a+\epsilon}^b f(x)\,dx
$$

若奇点位于内部 $c$，必须在 $c$ 处拆开，两侧分别取极限。以 $\int_{-1}^1\dfrac{dx}{x}$ 为例，左右两侧各自发散，因此该反常积分**发散**；虽然按对称方式取极限可得到主值 $0$，但主值不是反常积分的值，两者不能混为一谈。

**基本算例**：

$$
\int_1^{+\infty}\frac{dx}{x^2}=\lim_{R\to\infty}\left[-\frac1x\right]_1^R=1
$$

$$
\int_1^{+\infty}\frac{dx}{x}=\lim_{R\to\infty}\ln R=+\infty
$$

$$
\int_0^1\frac{dx}{\sqrt x}=\lim_{\epsilon\to0^+}\left[2\sqrt x\right]_\epsilon^1=2
$$

$$
\int_0^1\frac{dx}{x}=\lim_{\epsilon\to0^+}(-\ln\epsilon)=+\infty
$$

**$p$-积分判据**：

| 积分 | 收敛条件 | 发散条件 | 收敛值 |
| :--- | :--- | :--- | :--- |
| $\int_1^{+\infty}\dfrac{dx}{x^p}$ | $p>1$ | $p\le1$ | $\dfrac{1}{p-1}$ |
| $\int_0^1\dfrac{dx}{x^p}$ | $p<1$ | $p\ge1$ | $\dfrac{1}{1-p}$ |

以 $\int_1^\infty x^{-p}\,dx$ 为例，$p\ne1$ 时原函数为 $\frac{x^{1-p}}{1-p}$，只有当 $1-p<0$ 即 $p>1$ 时极限有限；$p=1$ 时对数发散。$\int_0^1$ 的情形同理。

**比较判别法**：设 $0\le f(x)\le g(x)$。若 $\int g$ 收敛，则 $\int f$ 收敛；若 $\int f$ 发散，则 $\int g$ 发散。**极限比较判别法**：若 $\lim\dfrac{f(x)}{g(x)}=c\in(0,+\infty)$，则二者同敛散；若极限为 $0$ 且 $\int g$ 收敛，则 $\int f$ 收敛；若极限为 $+\infty$ 且 $\int g$ 发散，则 $\int f$ 发散。

**算例 1**：判断 $\int_1^{+\infty}\dfrac{1+\sin x}{x^2}\,dx$。因为 $0\le1+\sin x\le2$，故

$$
0\le\frac{1+\sin x}{x^2}\le\frac{2}{x^2}
$$

而 $\int_1^\infty\dfrac{2}{x^2}\,dx=2$ 收敛，故原积分收敛。

**算例 2**：计算 $\int_1^{+\infty}\dfrac{\ln x}{x^2}\,dx$。取 $u=\ln x$、$dv=x^{-2}dx$：

$$
\int_1^R\frac{\ln x}{x^2}\,dx
=\left[-\frac{\ln x}{x}\right]_1^R+\int_1^R\frac{dx}{x^2}
=-\frac{\ln R}{R}+1-\frac1R\xrightarrow{R\to\infty}1
$$

**算例 3**：判断 $\int_2^{+\infty}\dfrac{dx}{x\ln x}$。令 $u=\ln x$，$du=dx/x$：

$$
\int_2^R\frac{dx}{x\ln x}=\int_{\ln2}^{\ln R}\frac{du}{u}
=\ln\ln R-\ln\ln2\xrightarrow{R\to\infty}+\infty
$$

故发散。注意 $\dfrac{1}{x\ln x}<\dfrac1x$，但 $\int_2^\infty\dfrac{dx}{x}$ 本身已经发散；比较判别法只能由“大者发散”推出“小者发散”，不能靠它判断更小的函数。这里必须换元直接算出对数对数增长。

**算例 4**：计算 $\int_0^1\ln x\,dx$。这是无界被积函数（$x\to0^+$ 时 $\ln x\to-\infty$）：

$$
\int_\epsilon^1\ln x\,dx=[x\ln x-x]_\epsilon^1=-1-\epsilon\ln\epsilon+\epsilon\xrightarrow{\epsilon\to0^+}-1
$$

因为 $\epsilon\ln\epsilon\to0$，故收敛，值为 $-1$。

**关于条件收敛**：若 $\int|f|$ 收敛，则 $\int f$ 收敛（绝对收敛）；反过来不成立。经典例子是 $\int_1^{+\infty}\dfrac{\sin x}{x}\,dx$：分部积分可把振荡部分化为绝对收敛的余项，故它收敛；但 $\int_1^\infty\dfrac{|\sin x|}{x}\,dx$ 与调和级数同阶发散，所以它只是条件收敛。

</details>

## 辛普森数值积分与误差阶验证

并非所有原函数都能写成初等函数，例如 `∫_0^1 e^(-x^2) dx` 与 `∫_0^1 sin(x)/x dx`。这时只能数值积分。最基础的两个方法是复合梯形公式与复合辛普森公式，它们的误差阶相差两个数量级，恰好对应插值多项式的阶数。

把 `[a,b]` 等分为 n 段，步长 `h=(b-a)/n`，节点 `x_i=a+ih`，记 `f_i=f(x_i)`。复合梯形公式是：

$$
T_n=\frac h2\left[f_0+2\sum_{i=1}^{n-1}f_i+f_n\right]
$$

复合辛普森公式要求 n 为偶数，把每两个相邻小区间合为一组，用二次插值近似：

$$
S_n=\frac h3\left[f_0+f_n+4\sum_{i=1}^{n/2}f_{2i-1}+2\sum_{i=1}^{n/2-1}f_{2i}\right]
$$

梯形误差是 `O(h^2)`，辛普森误差是 `O(h^4)`（前提是 f 在区间上四阶连续可导）；辛普森对所有三次以下多项式都精确。一个漂亮的性质是 `S_n = (4T_n - T_{n/2})/3`：把两个步长的梯形估计组合起来，恰好消掉 h^2 误差项，这就是**理查森外推**（Richardson extrapolation）的雏形。

手算算例：`∫_0^1 4/(1+x^2) dx = π`。取 n=2、h=0.5，节点函数值为 `4,3.2,2`。辛普森给出 3.133333，梯形给出 3.1，精确值是 3.141593；明显辛普森更接近。

### Python 误差阶验证与非光滑退化

下面的脚本实现复合梯形与复合辛普森，并在一串不断加密的网格上比较误差：

```python
import math


def composite_trapezoid(f, a, b, n):
    h = (b - a) / n
    s = 0.5 * (f(a) + f(b))
    s += sum(f(a + k * h) for k in range(1, n))
    return h * s


def composite_simpson(f, a, b, n):
    h = (b - a) / n
    s = f(a) + f(b)
    s += 4.0 * sum(f(a + (2 * k - 1) * h) for k in range(1, n // 2 + 1))
    s += 2.0 * sum(f(a + 2 * k * h) for k in range(1, n // 2))
    return h * s / 3.0


f = lambda x: 4.0 / (1.0 + x * x)
exact = math.pi
print(f"exact = {exact:.12f}")
for n in [2, 4, 8, 16, 32, 64]:
    t = composite_trapezoid(f, 0.0, 1.0, n)
    s = composite_simpson(f, 0.0, 1.0, n)
    print(f"n={n:<3d} T_err={abs(t - exact):.3e}  S_err={abs(s - exact):.3e}")

print("\nsqrt(x) with Simpson, exact = 2/3")
g = math.sqrt
for n in [8, 16, 32, 64]:
    s = composite_simpson(g, 0.0, 1.0, n)
    print(f"n={n:<3d} S_err={abs(s - 2.0 / 3.0):.3e}")
```

运行输出：

```text
exact = 3.141592653590
n=2   T_err=4.159e-02  S_err=8.259e-03
n=4   T_err=1.042e-02  S_err=2.403e-05
n=8   T_err=2.604e-03  S_err=1.511e-07
n=16  T_err=6.510e-04  S_err=2.365e-09
n=32  T_err=1.628e-04  S_err=3.696e-11
n=64  T_err=4.069e-05  S_err=5.773e-13

sqrt(x) with Simpson, exact = 2/3
n=8   S_err=3.587e-03
n=16  S_err=1.268e-03
n=32  S_err=4.485e-04
n=64  S_err=1.586e-04
```

看梯形误差：n 每翻倍，误差约缩小 4 倍（`O(h^2)`）；辛普森误差在 n≥8 后每翻倍缩小约 64 倍（`O(h^4)`）。n=2 到 n=4 的比值偏大（约 344），是因为此时尚未进入渐近区，`f^(4)(ξ)` 随区间剧烈变化；n≥8 后比值稳定在 64 附近。到 n=64 时辛普森误差已降到 `5.77e-13`，接近双精度舍入误差下限，再加密也不会继续按 h^4 缩小。

更值得注意的是 `sqrt(x)` 的实验：误差比值约为 2.828，也就是误差按 `h^(1.5)` 衰减，而不是 h^4！原因在于 `sqrt(x)` 在 x=0 处二阶导数已经无界，更谈不上四阶导数连续，辛普森误差公式的前提被破坏。**误差阶是“光滑函数 + 小步长”的渐近结论，不是对任意连续函数都成立。** 用高阶方法前，先检查被积函数在区间上是否足够光滑；若端点有奇性，可以先做变量代换去奇点，或改用自适应细分。

<details>
<summary>数学推导（可选看）：梯形/辛普森误差公式、理查森外推与奇性退化</summary>

**误差公式**：复合梯形公式满足

$$
I-T_n=-\frac{(b-a)h^2}{12}f''(\xi)
$$

故 $O(h^2)$。复合辛普森公式（$n$ 偶）满足

$$
I-S_n=-\frac{(b-a)h^4}{180}f^{(4)}(\xi),\qquad \xi\in(a,b)
$$

故 $O(h^4)$，前提是 $f$ 在 $[a,b]$ 上四阶连续可导。因为误差项含 $f^{(4)}$，辛普森公式对所有三次以下多项式都精确。

**理查森外推**：把节点加密一倍，梯形误差展开中 $h^2$ 项恰被下面的组合消去：

$$
S_n=\frac{4T_n-T_{n/2}}{3}
$$

于是阶数从 $O(h^2)$ 提升到 $O(h^4)$。这就是理查森外推的雏形：用两个不同步长的近似组合，消掉误差展开中的低阶项。

**手算算例**：$\int_0^1\dfrac{4}{1+x^2}\,dx=\pi$。取 $n=2$、$h=0.5$，节点函数值为 $f_0=4$、$f_1=3.2$、$f_2=2$。辛普森公式给出

$$
S_2=\frac{0.5}{3}\bigl[4+4\times3.2+2\bigr]=\frac{18.8}{6}=3.133333
$$

与 $\pi=3.141593$ 相差 $8.259\times10^{-3}$；同样节点的梯形值为 $T_2=\frac{0.5}{2}[4+2\times3.2+2]=3.1$，误差 $4.159\times10^{-2}$，明显更大。

**$\sqrt x$ 为什么降阶**：辛普森误差公式需要 $f\in C^4$。$\sqrt x$ 在 $0$ 处二阶导数已经无界，四阶导数不存在，误差公式失效；数值上误差按 $O(h^{3/2})$ 衰减，相邻误差比约为 $2^{3/2}=2.828$。这不是“程序写错”，而是方法的前提被破坏。

</details>

## 面试高频与速查

**Q：定积分和不定积分有什么区别？FTC 一句话怎么说？**
A：不定积分是一族原函数，定积分是一个数（面积/累计量）。FTC 第一部分说变上限积分的导数是原函数，第二部分说定积分等于原函数在端点的差；所以“求导”和“积分”互为逆运算。

**Q：为什么 `Φ'(x)=f(x)`？面试要手推怎么办？**
A：取增量 `Φ(x+h)-Φ(x)`，它是一段窄条面积；积分中值定理把它写成 `f(ξ_h)h`，除以 h 后令 `h→0`，由 f 连续得 `ξ_h→ x`，极限就是 `f(x)`。

**Q：梯形和辛普森的误差阶是多少？各自前提？**
A：梯形 `O(h^2)`，辛普森 `O(h^4)`，且辛普森要求 n 为偶、被积函数四阶连续可导。n 翻倍时，理论误差分别缩小 4 和 16 倍；实际要等进入渐近区，且别撞上浮点舍入下限。

**Q：误差阶怎么验证？**
A：用已知精确值的基准（如 `∫_0^1 4/(1+x^2) dx = π`），打印 n 与误差，计算相邻误差比；对辛普森，平滑函数上应趋近 16。如果比值是 2.8 左右，先怀疑奇点/不光滑，而不是继续加 n。

**Q：什么时候用蒙特卡洛而不是梯形/辛普森？**
A：维数高、积分区域不规则、或只关心期望时，蒙特卡洛更自然，误差约按 `1/sqrt(N)` 下降，与维数无关；低维光滑积分用确定性方法更快更准。工程上常见的是“确定性基准 + 蒙特卡洛估方差”组合。

**Q：p-积分判据怎么记？**
A：无穷远端要 p>1，零点附近要 p<1；两端都出现时在中间拆开，两边都收敛才算收敛。不要只记“p>1 收敛”这一半。

**Q：条件收敛有什么工程风险？**
A：条件收敛不能任意重排，且截断误差可能下降很慢；数值上最好按原顺序求和，或用更高精度/解析变换。绝对收敛则可以更自由地换序、分组。

**Q：变限积分求导最容易错在哪？**
A：漏掉下限项的负号、漏乘上限/下限的链式导数；若被积函数里还含参数，需要更一般的 Leibniz 规则。写完用有限差分或已知特例验一次。

**Q：数值积分上线前怎么排错？**
A：先查端点是否采样到奇点、被积函数是否有限；再让 n 翻倍看误差比；最后和解析值或 `scipy.integrate.quad` 对照。三者都不吻合时，先怀疑公式或分段，而不是盲目加 n。

**一句话记住：**

- 积分是“细网格上的累加”，FTC 是“累加与变化的互逆”。
- 梯形 `O(h^2)`、辛普森 `O(h^4)`，但前提是光滑、n 偶、没撞浮点。
- 无穷远端要 p>1，零点附近要 p<1；中间有奇点必须拆。
- 看到端点奇性，先换元或分段，不要硬加 n。
- 先跑已知精确值的基准，再谈线上结果。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 把 `∫_-1^1 dx/x` 按奇函数直接算成 0 | 奇函数对称性只对**收敛**的反常积分成立，两侧各自发散 | 在 0 处拆开分别取极限；对称主值 0 不是反常积分值 |
| 换元后结果差一个符号或少一个因子 | 忘记换上下限，或漏乘 `φ'(t)` | 定积分换元同时换限；第二换元要求 φ 严格单调可导，必要时分区间 |
| 分部积分越积越复杂，或循环后忘记回代 | u、dv 选反；循环情形没有移项解方程 | 按“反对幂指三”选 u；循环时把积分移项；多项式乘指数/三角优先用表格法 |
| 有理分式裂项系数算错 | 未先做多项式除法；重根少设项；不可约二次因式未配方 | 先除后拆；按重数设全部分式；二次因式配方成 `(x+p)^2+q^2` |
| 对 `∫_0^∞ dx/x^p` 直接套 p>1 | 无穷远端与零点条件是相反的，且区间需拆开 | 拆成 `∫_0^1+∫_1^∞`；`∞` 端要 p>1，0 端要 p<1；比较判别要求被积函数非负 |
| 辛普森公式取奇数 n，或在 `sqrt(x)` 上仍期待 `O(h^4)` | 公式要求偶数等分；误差公式要求四阶导数连续 | 保证 n 为偶数；先检查光滑性；必要时换元去奇点或自适应细分 |
| 变上限积分求导漏掉下限项或链式因子 | 只对上限套公式，或把被积函数中的 x 当常数 | 用统一公式 `f(v)v'-f(u)u'`；被积函数含参时用 Leibniz 规则 |
| 辛普森结果在 n 很大时反而变差 | 浮点舍入误差占主导，h^4 项已经小于机器精度 | 看误差是否停在 `1e-13` 量级；改用更高精度、分段或解析方法，不要继续加 n |
| 不等距采样直接乘以平均步长 | 采样间隔不均匀时，等宽矩形/梯形公式不适用 | 用非均匀梯形：相邻点梯形面积逐个累加；或先插值到等距网格 |
| 数值积分与被积函数符号/量纲不一致 | 忘记绝对值、概率密度归一化或单位换算 | 先用已知特例/量纲检查；概率密度积分应约为 1，能量/功率检查单位 |

### 排错命令与定位步骤

1. **先查端点与采样点**：把端点、离端点最近的点打印出来，确认没有 `nan`、`inf` 或除零。以 `sqrt(x)` 为例，`f(0)=0` 是合法值，但导数是奇异的；先确认函数值有限，再看误差阶。

```python
import math

f = math.sqrt
for x in [0.0, 1e-12, 1e-6, 0.5, 1.0]:
    print(x, f(x))
```

2. **让 n 翻倍，看误差比**：不要只打印一次误差。对同一基准连续算 `n=8,16,32,64`，若辛普森误差比趋近 16，实现和光滑性都正常；若稳定在 4 或 2.83，分别怀疑公式/光滑性。下面这条命令可直接观察比值：

```python
import math

f = lambda x: 4.0 / (1.0 + x * x)
T = lambda n: (1.0 / n) * (0.5 * (f(0) + f(1)) + sum(f(k / n) for k in range(1, n)))
for n in [8, 16, 32, 64]:
    print(n, abs(T(n) - math.pi))
```

3. **对照高精度参考**：安装 `scipy` 时，优先用 `quad` 做独立对照；没有 `scipy` 时，用解析值或更高阶方法（如 n 翻倍的辛普森）作为参考。**不要拿同一份实现的两个变体互相“验证”。**

```python
# 独立参考：有 scipy 就用 quad；没有就打印提示，改用解析值验收
import math

try:
    from scipy.integrate import quad
except ImportError:
    quad = None

if quad is None:
    print("scipy 未安装：跳过 quad 对照，改用解析值 2/3 验收")
else:
    value, err = quad(lambda x: math.sqrt(x), 0.0, 1.0)
    print(value, 2.0 / 3.0, abs(value - 2.0 / 3.0))
```

4. **检查分段与换限**：带绝对值的积分、内部奇点、分段函数，逐段打印积分区间与结果；确认换元后上下限方向、雅可比因子都正确。监控指标：`error_ratio`（应趋近理论值）、`nan_count`（应为 0）、`max_abs_f`（确认有界）。

5. **看收敛平台，而不是单点**：把每一步的近似值都记下来并观察是否稳定。如果结果在最后几位来回跳，多半已经到浮点噪声；如果一直单调逼近但很慢，可能是条件收敛或奇性未处理。

### 工程实践建议

- **先解析、再数值**：能查表/符号求出的积分优先解析；解析结果还能作为数值实现的验收基准。
- **把验收写成测试**：固定几个已知精确值的基准（π、`e-1`、`1/3`），断言误差阶与容差，别靠肉眼。
- **精度目标决定方法**：粗略估算用梯形就够；高精度优先辛普森/高斯求积/`quad`；高维或带期望用蒙特卡洛并报告方差。
- **奇点先处理**：端点奇性用换元（如 `x=t^2`）或分段；内部奇点在奇点处拆开，不要指望加密网格。
- **采样不等距用非均匀梯形**：流量、QPS、传感器数据常不等距，直接 `mean * width` 会系统性偏差。
- **记录步长与误差比**：监控里保留 `n`、`h`、`err`、`err_ratio`；线上回归时，误差比突变比误差本身更早暴露问题。

## 实战小任务

**任务：给积分器做一次“误差阶验收”**（约 20–30 分钟）

**目标**：写一个 `quadcheck.py`，对光滑基准、端点奇性、换元去奇性三类积分输出误差表，证明你的实现符合理论误差阶，并能解释 `sqrt(x)` 的降阶。

**步骤**：

1. 新建 `quadcheck.py`，实现复合梯形、复合辛普森和带误差比的报告函数。
2. 用 `∫_0^1 4/(1+x^2) dx = π` 验证辛普森误差比趋近 16。
3. 用 `∫_0^1 sqrt(x) dx = 2/3` 观察原函数降阶（比值约 2.83），再令 `x=t^2` 观察奇性消失（`2t^2` 被辛普森精确积分，误差为 0）。
4. 用 `∫_0^1 sqrt(x)/(1+x) dx = 2 - π/2` 做“换元后仍非多项式”的对照，验证换元后误差比恢复 16。

```python
"""quadcheck.py — 数值积分误差阶验收"""
import math


def composite_trapezoid(f, a, b, n):
    h = (b - a) / n
    s = 0.5 * (f(a) + f(b))
    s += sum(f(a + k * h) for k in range(1, n))
    return h * s


def composite_simpson(f, a, b, n):
    if n % 2:
        raise ValueError("Simpson requires even n")
    h = (b - a) / n
    s = f(a) + f(b)
    for k in range(1, n, 2):
        s += 4.0 * f(a + k * h)
    for k in range(2, n, 2):
        s += 2.0 * f(a + k * h)
    return h * s / 3.0


def report(name, f, a, b, exact, ns):
    print(f"\n[{name}] exact = {exact:.15f}")
    print(f"{'n':>4} {'T_err':>12} {'S_err':>12} {'S_ratio':>8}")
    prev = None
    for n in ns:
        et = abs(composite_trapezoid(f, a, b, n) - exact)
        es = abs(composite_simpson(f, a, b, n) - exact)
        ratio = float("nan") if prev is None else (float("inf") if es == 0 else prev / es)
        prev = es
        print(f"{n:>4} {et:>12.3e} {es:>12.3e} {ratio:>8.2f}")


# 1) 光滑基准：∫0^1 4/(1+x^2) dx = pi
report("pi", lambda x: 4.0 / (1.0 + x * x), 0.0, 1.0, math.pi, (4, 8, 16, 32))

# 2) 端点奇性：∫0^1 sqrt(x) dx = 2/3；辛普森降阶
report("sqrt(x) raw", math.sqrt, 0.0, 1.0, 2.0 / 3.0, (8, 16, 32, 64))

# 3) 换元 x=t^2 后变成 2t^2，被辛普森精确积分
report("sqrt(x), x=t^2", lambda t: 2.0 * t * t, 0.0, 1.0, 2.0 / 3.0, (4, 8, 16, 32))

# 4) 换元后仍非多项式：∫0^1 sqrt(x)/(1+x) dx = 2 - pi/2
exact4 = 2.0 - math.pi / 2.0
report("sqrt(x)/(1+x) raw", lambda x: math.sqrt(x) / (1.0 + x), 0.0, 1.0, exact4, (8, 16, 32, 64))
report("sqrt(x)/(1+x), x=t^2", lambda t: 2.0 * t * t / (1.0 + t * t), 0.0, 1.0, exact4, (4, 8, 16, 32))
```

运行方式：

```bash
python quadcheck.py
```

预期输出（节选，`inf` 表示辛普森已把多项式精确到浮点零）：

```text
[pi] exact = 3.141592653589793
   n        T_err        S_err  S_ratio
   4    1.042e-02    2.403e-05      nan
   8    2.604e-03    1.511e-07   158.98
  16    6.510e-04    2.365e-09    63.90
  32    1.628e-04    3.696e-11    63.99

[sqrt(x) raw] exact = 0.666666666666667
   n        T_err        S_err  S_ratio
   8    8.536e-03    3.587e-03      nan
  16    3.085e-03    1.268e-03     2.83
  32    1.108e-03    4.485e-04     2.83
  64    3.959e-04    1.586e-04     2.83
```

**验收标准**：

- `[pi]` 基准上，n≥16 后辛普森误差比在 64 附近（16 的理论因子，考虑渐近与舍入会略有偏差）；n=32 时误差小于 `1e-9`。
- `sqrt(x) raw` 的误差比稳定在 2.8 左右，能解释这是 `O(h^(3/2))` 而非实现错误。
- `sqrt(x), x=t^2` 的辛普森误差为 0（或 `<10^(-15)`），说明奇性已被换元消除。
- `sqrt(x)/(1+x)` 换元后误差比恢复到 60 以上，并随 n 增大趋近 16。
- 代码对奇数 n 调用辛普森时抛出明确异常。

**可选扩展**：实现理查森外推 `(16*S_n - S_{n/2})/15`，观察误差阶提升到 `O(h^6)`；或实现自适应辛普森，在误差大的子区间继续细分，并统计函数调用次数。

## 本章小结

- 定积分是黎曼和的极限；连续函数必可积，可积性的核心是上下和之差可以任意小，`∫_0^1x^2dx=1/3` 由平方和公式与夹逼直接得到。
- 变上限积分 `Φ(x)=∫_a^x f(t) dt` 的导数就是 `f(x)`，因此每个连续函数都有原函数；牛顿-莱布尼茨公式 `∫_a^b f=F(b)-F(a)` 把积分计算化为原函数求值。
- 第一换元靠凑微分，第二换元靠消根式，分部积分来自乘积求导，表格法加速“多项式 × 指数/三角”，有理分式则先除后拆、按因式类型裂项。
- 反常积分用极限定义；p-积分判据给出 `∫_1^∞` 需 p>1、`∫_0^1` 需 p<1；比较判别法要求非负，条件收敛需另作处理。
- 复合梯形误差 `O(h^2)`，复合辛普森误差 `O(h^4)`（需 n 偶、f 四阶光滑）；h 过小会触及浮点舍入下限，非光滑被积函数会使误差阶退化。
- 工程排错顺序：先查端点和奇点，再看 n 翻倍的误差比，最后对照解析值或 `scipy.integrate.quad`；看到“误差不降”先怀疑光滑性，而不是盲目加 n。

## 动手练习与思考题

**练习 1**：计算下列各题：

（1）$\int_0^1(3x^2-2x+1)\,dx$；

（2）$\int_1^4\left(2x+x^{-1/2}\right)dx$；

（3）设 $F(x)=\int_x^{x^2}e^{-t^2}\,dt$，求 $F'(x)$。

<details>
<summary>参考答案与解题思路</summary>

（1）由牛顿-莱布尼茨公式，原函数为 $x^3-x^2+x$：

$$
\int_0^1(3x^2-2x+1)\,dx=[x^3-x^2+x]_0^1=1-1+1=1
$$

（2）原函数为 $x^2+2\sqrt x$：

$$
\int_1^4(2x+x^{-1/2})\,dx=[x^2+2\sqrt x]_1^4=(16+4)-(1+2)=17
$$

（3）由变限积分求导公式：

$$
F'(x)=e^{-(x^2)^2}\cdot(2x)-e^{-x^2}\cdot1=2xe^{-x^4}-e^{-x^2}
$$

注意下限项带负号，上限 $x^2$ 的导数为 $2x$。

</details>

**练习 2**：计算下列积分：

（1）$\int_0^{\pi/2}\sin^3x\cos^2x\,dx$；

（2）$\int_1^2\dfrac{x+3}{x^2+3x+2}\,dx$；

（3）$\int_0^1 x^2e^x\,dx$。

<details>
<summary>参考答案与解题思路</summary>

（1）令 $u=\cos x$，则 $du=-\sin x\,dx$，$\sin^2x=1-u^2$；$x=0$ 时 $u=1$，$x=\pi/2$ 时 $u=0$：

$$
\int_0^{\pi/2}\sin^3x\cos^2x\,dx
=-\int_1^0(1-u^2)u^2\,du
=\int_0^1(u^2-u^4)\,du
=\frac13-\frac15=\frac{2}{15}
$$

（2）因 $x^2+3x+2=(x+1)(x+2)$，设 $\dfrac{x+3}{(x+1)(x+2)}=\dfrac{A}{x+1}+\dfrac{B}{x+2}$，解得 $A=2$、$B=-1$。故：

$$
\int_1^2\left(\frac{2}{x+1}-\frac{1}{x+2}\right)dx
=\left[2\ln(x+1)-\ln(x+2)\right]_1^2
=\ln\frac{27}{16}
$$

（3）用表格法或分部积分两次：

$$
\int x^2e^x\,dx=(x^2-2x+2)e^x+C
$$

代入上下限：

$$
\int_0^1 x^2e^x\,dx=(1-2+2)e-(0-0+2)=e-2
$$

</details>

**练习 3**：判断或计算下列反常积分：

（1）$\int_1^{+\infty}\dfrac{\ln x}{x^2}\,dx$；

（2）$\int_0^1\ln x\,dx$；

（3）判断 $\int_2^{+\infty}\dfrac{dx}{x\ln x}$ 的敛散性。

<details>
<summary>参考答案与解题思路</summary>

（1）分部积分，取 $u=\ln x$、$dv=x^{-2}dx$、$v=-1/x$：

$$
\int_1^R\frac{\ln x}{x^2}\,dx
=\left[-\frac{\ln x}{x}\right]_1^R+\int_1^R\frac{dx}{x^2}
=-\frac{\ln R}{R}+1-\frac1R
$$

令 $R\to\infty$，$\dfrac{\ln R}{R}\to0$，故原积分收敛且等于 $1$。

（2）这是无界被积函数的反常积分：

$$
\int_\epsilon^1\ln x\,dx=[x\ln x-x]_\epsilon^1=-1-\epsilon\ln\epsilon+\epsilon
$$

由 $\epsilon\ln\epsilon\to0$（$\epsilon\to0^+$），极限为 $-1$，故收敛。

（3）令 $u=\ln x$，$du=dx/x$：

$$
\int_2^R\frac{dx}{x\ln x}=\int_{\ln2}^{\ln R}\frac{du}{u}
=\ln\ln R-\ln\ln2\xrightarrow{R\to\infty}+\infty
$$

故该反常积分发散。

</details>

**练习 4（思考题）**：考虑 $\int_0^1e^x\,dx=e-1$，用复合辛普森公式分别取 $n=2,4,8,16$ 计算，并回答：

（1）计算各次误差，验证误差大致按 $h^4$ 缩小；

（2）为什么 $n=2$ 到 $n=4$ 的误差比不等于精确的 $16$？

（3）若把被积函数换成 $\sqrt x$，误差阶会怎样变化？为什么？

<details>
<summary>参考答案与解题思路</summary>

（1）由程序计算可得：

| $n$ | 误差 |
| :---: | :--- |
| $2$ | $5.7932\times10^{-4}$ |
| $4$ | $3.7013\times10^{-5}$ |
| $8$ | $2.3262\times10^{-6}$ |
| $16$ | $1.4559\times10^{-7}$ |

相邻误差比约为 $15.65$、$15.91$、$15.98$，逐步逼近 $16=2^4$，符合 $O(h^4)$ 的预测（$n$ 翻倍，$h$ 减半，$h^4$ 缩小 $16$ 倍）。

（2）误差公式 $I-S_n=-\dfrac{h^4}{180}f^{(4)}(\xi_n)$ 中的 $\xi_n$ 依赖于 $n$，$f^{(4)}(\xi)=e^{\xi}$ 也随之变化。$n$ 较小时 $\xi_n$ 会在区间内移动，且 $h^4$ 以外的更高阶项不可忽略，因此比值不会恰好等于 $16$，只会在 $n$ 增大后渐近趋于 $16$。

（3）换成 $\sqrt x$ 后，$x=0$ 处二阶导数已经无界，四阶导数更不存在，辛普森误差公式的“$f\in C^4$”前提失效。数值实验给出误差比约 $2.828=2^{3/2}$，即误差按 $O(h^{3/2})$ 衰减，而非 $O(h^4)$。这说明高阶数值方法的阶数是针对光滑函数的渐近结论；遇到端点奇性，应先换元（如令 $x=t^2$）去掉奇性，或改用自适应方法并检查误差估计。

</details>
