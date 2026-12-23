---
category: 数学基础
date: 2026-12-23
draft: false
series: calculus
series_order: 5
series_title: 微积分
tags: [微积分, 数学基础, 机器学习]
title: 微积分 05 · 泰勒展开、余项推导与数值近似
summary: 从多项式逼近几何直觉出发，严格推导泰勒定理与皮亚诺/拉格朗日余项，掌握常用麦克劳林展开与收敛区间，并定量估计 sin(0.1) 与 e 的近似误差及差分阶数。
---

## 本章目标与前置知识

上一章的中值定理断言：对光滑函数，存在某个 $\xi$ 使 $f(b)-f(a)=f'(\xi)(b-a)$。它把“增量”与“导数”联系起来，却没有告诉我们这个 $\xi$ 在哪里，更无法直接给出误差的数值上界。泰勒（Taylor）的洞见是：既然一阶导数能匹配函数值与斜率，为什么不用二阶导数匹配弯曲程度，再用三阶、四阶导数一路匹配下去？每多匹配一阶导数，多项式就在展开点附近多“贴合”一层，余项也随之缩小一个数量级。

读完本章你应当能够：

- 构造泰勒多项式 $T_n$，并解释“$T_n$ 与 $f$ 在 $a$ 处匹配到 $n$ 阶导数”的几何含义。
- 完整证明带皮亚诺余项与拉格朗日余项的泰勒定理，区分两类余项的适用场景。
- 默写 $e^x$、$\sin x$、$\cos x$、$\ln(1+x)$、$(1+x)^\alpha$ 的麦克劳林展开与收敛区间。
- 用余项定量估计 $\sin(0.1)$ 与 $e$ 的误差，求 $\dfrac{x-\sin x}{x^3}$ 等极限。
- 推导前向、中心差分的截断误差阶与最优步长，并用 Python 验证误差阶、绘制误差曲线。

前置知识为[微积分 03 · 导数、微分与求导法则完整证明](calculus-03-derivatives-rules.md)中的高阶导数与莱布尼茨公式、[微积分 04 · 微分中值定理、洛必达法则与最优化](calculus-04-mvt-lhopital.md)中的柯西中值定理与洛必达法则，以及第一章的等价无穷小。代码部分只需基础 Python；绘图示例需安装 `numpy` 与 `matplotlib`。

## 从切线到高阶贴合：泰勒多项式的构造

一阶线性逼近 $f(x)\approx f(a)+f'(a)(x-a)$ 只保证函数值与斜率在 $a$ 处相等，误差是 $o(x-a)$。可是在 $a$ 附近，曲线还会弯曲：若我们希望逼近多项式不仅经过 $(a,f(a))$、拥有相同切线，还拥有相同的弯曲程度，就必须引入二次项。设：

$$
P(x)=c_0+c_1(x-a)+c_2(x-a)^2
$$

要求 $P(a)=f(a)$、$P'(a)=f'(a)$、$P''(a)=f''(a)$，逐次求导即得 $c_0=f(a)$、$c_1=f'(a)$、$c_2=\dfrac{f''(a)}{2!}$。推而广之，若要求 $P$ 与 $f$ 在 $a$ 处的前 $n$ 阶导数全部相等，则多项式被唯一确定为：

$$
T_n(x)=\sum_{k=0}^{n}\frac{f^{(k)}(a)}{k!}(x-a)^k
=f(a)+f'(a)(x-a)+\frac{f''(a)}{2!}(x-a)^2+\cdots+\frac{f^{(n)}(a)}{n!}(x-a)^n
$$

**为什么分母是 $k!$？** 因为对 $(x-a)^k$ 连续求导 $k$ 次会得到常数 $k!$。若令 $T_n(x)=\sum c_k(x-a)^k$，则 $T_n^{(k)}(a)=k!c_k$，要让它等于 $f^{(k)}(a)$，自然有 $c_k=f^{(k)}(a)/k!$。$T_n$ 称为 $f$ 在 $a$ 处的 $n$ 阶**泰勒多项式**；当 $a=0$ 时也叫**麦克劳林多项式**。

一个直接的手算例子：$f(x)=\sqrt{1+x}$ 在 $0$ 处，$f(0)=1$、$f'(0)=\dfrac12$、$f''(0)=-\dfrac14$、$f'''(0)=\dfrac38$，故：

$$
T_3(x)=1+\frac{x}{2}-\frac{x^2}{8}+\frac{x^3}{16}
$$

取 $x=0.1$，得 $T_3(0.1)=1.0488125$，而真值 $\sqrt{1.1}\approx1.048808848$，误差约 $3.65\times10^{-6}$。可见三阶多项式已经把开方算到小数点后五位。若取 $x=0.5$，误差会明显放大；泰勒多项式是**局部**概念，离开展开点越远，高阶项越难压住。

```svg
<!-- caption: 图 5-1：多项式逼近光滑函数：左图 sin x 与 T1、T3、T5、T7，右图 e^x 与 T2、T4、T6；阶数越高，贴合范围越宽 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr51" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <!-- Left panel: sin x and T1,T3,T5,T7 -->
  <rect x="16" y="46" width="372" height="294" rx="8" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="32" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">sin x 与 T1、T3、T5、T7（x ∈ [−2, 2]）</text>
  <line x1="40" y1="88" x2="54" y2="88" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <text x="58" y="92" font-size="10" fill="var(--svg-accent)">sin x</text>
  <line x1="104" y1="88" x2="118" y2="88" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="6,3"/>
  <text x="122" y="92" font-size="10" fill="var(--svg-rose)">T1</text>
  <line x1="152" y1="88" x2="166" y2="88" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="4,3"/>
  <text x="170" y="92" font-size="10" fill="var(--svg-amber)">T3</text>
  <line x1="200" y1="88" x2="214" y2="88" stroke="var(--svg-teal)" stroke-width="1.8" stroke-dasharray="2,3"/>
  <text x="218" y="92" font-size="10" fill="var(--svg-teal)">T5</text>
  <line x1="248" y1="88" x2="262" y2="88" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="266" y="92" font-size="10" fill="var(--svg-green)">T7</text>
  <!-- Left axes -->
  <line x1="35" y1="226" x2="373" y2="226" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr51)"/>
  <line x1="205" y1="312" x2="205" y2="62" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr51)"/>
  <text x="376" y="230" font-size="11" fill="var(--svg-ink)">x</text>
  <text x="213" y="74" font-size="11" fill="var(--svg-ink)">y</text>
  <line x1="45" y1="226" x2="45" y2="231" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="125" y1="226" x2="125" y2="231" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="205" y1="226" x2="205" y2="231" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="285" y1="226" x2="285" y2="231" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="365" y1="226" x2="365" y2="231" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="45" y="244" font-size="10" fill="var(--svg-muted)" text-anchor="middle">−2</text>
  <text x="125" y="244" font-size="10" fill="var(--svg-muted)" text-anchor="middle">−1</text>
  <text x="285" y="244" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1</text>
  <text x="365" y="244" font-size="10" fill="var(--svg-muted)" text-anchor="middle">2</text>
  <text x="198" y="154" font-size="10" fill="var(--svg-muted)" text-anchor="end">2</text>
  <text x="198" y="192" font-size="10" fill="var(--svg-muted)" text-anchor="end">1</text>
  <text x="198" y="268" font-size="10" fill="var(--svg-muted)" text-anchor="end">−1</text>
  <text x="198" y="306" font-size="10" fill="var(--svg-muted)" text-anchor="end">−2</text>
  <!-- Left curves: sin, T1, T3, T5, T7 -->
  <path d="M 45.0,260.6 L 49.0,261.3 L 53.0,262.0 L 57.0,262.5 L 61.0,263.0 L 65.0,263.4 L 69.0,263.7 L 73.0,263.9 L 77.0,264.0 L 81.0,264.0 L 85.0,263.9 L 89.0,263.7 L 93.0,263.4 L 97.0,263.1 L 101.0,262.6 L 105.0,262.1 L 109.0,261.4 L 113.0,260.7 L 117.0,259.9 L 121.0,259.0 L 125.0,258.0 L 129.0,256.9 L 133.0,255.8 L 137.0,254.5 L 141.0,253.3 L 145.0,251.9 L 149.0,250.5 L 153.0,249.0 L 157.0,247.5 L 161.0,245.9 L 165.0,244.2 L 169.0,242.5 L 173.0,240.8 L 177.0,239.0 L 181.0,237.2 L 185.0,235.4 L 189.0,233.5 L 193.0,231.7 L 197.0,229.8 L 201.0,227.9 L 205.0,226.0 L 209.0,224.1 L 213.0,222.2 L 217.0,220.3 L 221.0,218.5 L 225.0,216.6 L 229.0,214.8 L 233.0,213.0 L 237.0,211.2 L 241.0,209.5 L 245.0,207.8 L 249.0,206.1 L 253.0,204.5 L 257.0,203.0 L 261.0,201.5 L 265.0,200.1 L 269.0,198.7 L 273.0,197.5 L 277.0,196.2 L 281.0,195.1 L 285.0,194.0 L 289.0,193.0 L 293.0,192.1 L 297.0,191.3 L 301.0,190.6 L 305.0,189.9 L 309.0,189.4 L 313.0,188.9 L 317.0,188.6 L 321.0,188.3 L 325.0,188.1 L 329.0,188.0 L 333.0,188.0 L 337.0,188.1 L 341.0,188.3 L 345.0,188.6 L 349.0,189.0 L 353.0,189.5 L 357.0,190.0 L 361.0,190.7 L 365.0,191.4" fill="none" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <path d="M 45.0,302.0 L 49.0,300.1 L 53.0,298.2 L 57.0,296.3 L 61.0,294.4 L 65.0,292.5 L 69.0,290.6 L 73.0,288.7 L 77.0,286.8 L 81.0,284.9 L 85.0,283.0 L 89.0,281.1 L 93.0,279.2 L 97.0,277.3 L 101.0,275.4 L 105.0,273.5 L 109.0,271.6 L 113.0,269.7 L 117.0,267.8 L 121.0,265.9 L 125.0,264.0 L 129.0,262.1 L 133.0,260.2 L 137.0,258.3 L 141.0,256.4 L 145.0,254.5 L 149.0,252.6 L 153.0,250.7 L 157.0,248.8 L 161.0,246.9 L 165.0,245.0 L 169.0,243.1 L 173.0,241.2 L 177.0,239.3 L 181.0,237.4 L 185.0,235.5 L 189.0,233.6 L 193.0,231.7 L 197.0,229.8 L 201.0,227.9 L 205.0,226.0 L 209.0,224.1 L 213.0,222.2 L 217.0,220.3 L 221.0,218.4 L 225.0,216.5 L 229.0,214.6 L 233.0,212.7 L 237.0,210.8 L 241.0,208.9 L 245.0,207.0 L 249.0,205.1 L 253.0,203.2 L 257.0,201.3 L 261.0,199.4 L 265.0,197.5 L 269.0,195.6 L 273.0,193.7 L 277.0,191.8 L 281.0,189.9 L 285.0,188.0 L 289.0,186.1 L 293.0,184.2 L 297.0,182.3 L 301.0,180.4 L 305.0,178.5 L 309.0,176.6 L 313.0,174.7 L 317.0,172.8 L 321.0,170.9 L 325.0,169.0 L 329.0,167.1 L 333.0,165.2 L 337.0,163.3 L 341.0,161.4 L 345.0,159.5 L 349.0,157.6 L 353.0,155.7 L 357.0,153.8 L 361.0,151.9 L 365.0,150.0" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="6,3"/>
  <path d="M 45.0,251.3 L 49.0,253.1 L 53.0,254.8 L 57.0,256.2 L 61.0,257.5 L 65.0,258.6 L 69.0,259.5 L 73.0,260.2 L 77.0,260.9 L 81.0,261.3 L 85.0,261.6 L 89.0,261.8 L 93.0,261.8 L 97.0,261.7 L 101.0,261.5 L 105.0,261.1 L 109.0,260.7 L 113.0,260.1 L 117.0,259.4 L 121.0,258.6 L 125.0,257.7 L 129.0,256.7 L 133.0,255.6 L 137.0,254.4 L 141.0,253.2 L 145.0,251.8 L 149.0,250.4 L 153.0,249.0 L 157.0,247.4 L 161.0,245.8 L 165.0,244.2 L 169.0,242.5 L 173.0,240.8 L 177.0,239.0 L 181.0,237.2 L 185.0,235.4 L 189.0,233.5 L 193.0,231.7 L 197.0,229.8 L 201.0,227.9 L 205.0,226.0 L 209.0,224.1 L 213.0,222.2 L 217.0,220.3 L 221.0,218.5 L 225.0,216.6 L 229.0,214.8 L 233.0,213.0 L 237.0,211.2 L 241.0,209.5 L 245.0,207.8 L 249.0,206.2 L 253.0,204.6 L 257.0,203.0 L 261.0,201.6 L 265.0,200.2 L 269.0,198.8 L 273.0,197.6 L 277.0,196.4 L 281.0,195.3 L 285.0,194.3 L 289.0,193.4 L 293.0,192.6 L 297.0,191.9 L 301.0,191.3 L 305.0,190.9 L 309.0,190.5 L 313.0,190.3 L 317.0,190.2 L 321.0,190.2 L 325.0,190.4 L 329.0,190.7 L 333.0,191.1 L 337.0,191.8 L 341.0,192.5 L 345.0,193.4 L 349.0,194.5 L 353.0,195.8 L 357.0,197.2 L 361.0,198.9 L 365.0,200.7" fill="none" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="4,3"/>
  <path d="M 45.0,261.5 L 49.0,262.1 L 53.0,262.6 L 57.0,263.1 L 61.0,263.4 L 65.0,263.8 L 69.0,264.0 L 73.0,264.1 L 77.0,264.2 L 81.0,264.1 L 85.0,264.0 L 89.0,263.8 L 93.0,263.5 L 97.0,263.1 L 101.0,262.7 L 105.0,262.1 L 109.0,261.4 L 113.0,260.7 L 117.0,259.9 L 121.0,259.0 L 125.0,258.0 L 129.0,256.9 L 133.0,255.8 L 137.0,254.6 L 141.0,253.3 L 145.0,251.9 L 149.0,250.5 L 153.0,249.0 L 157.0,247.5 L 161.0,245.9 L 165.0,244.2 L 169.0,242.5 L 173.0,240.8 L 177.0,239.0 L 181.0,237.2 L 185.0,235.4 L 189.0,233.5 L 193.0,231.7 L 197.0,229.8 L 201.0,227.9 L 205.0,226.0 L 209.0,224.1 L 213.0,222.2 L 217.0,220.3 L 221.0,218.5 L 225.0,216.6 L 229.0,214.8 L 233.0,213.0 L 237.0,211.2 L 241.0,209.5 L 245.0,207.8 L 249.0,206.1 L 253.0,204.5 L 257.0,203.0 L 261.0,201.5 L 265.0,200.1 L 269.0,198.7 L 273.0,197.4 L 277.0,196.2 L 281.0,195.1 L 285.0,194.0 L 289.0,193.0 L 293.0,192.1 L 297.0,191.3 L 301.0,190.6 L 305.0,189.9 L 309.0,189.3 L 313.0,188.9 L 317.0,188.5 L 321.0,188.2 L 325.0,188.0 L 329.0,187.9 L 333.0,187.8 L 337.0,187.9 L 341.0,188.0 L 345.0,188.2 L 349.0,188.6 L 353.0,188.9 L 357.0,189.4 L 361.0,189.9 L 365.0,190.5" fill="none" stroke="var(--svg-teal)" stroke-width="1.8" stroke-dasharray="2,3"/>
  <path d="M 45.0,260.5 L 49.0,261.3 L 53.0,261.9 L 57.0,262.5 L 61.0,263.0 L 65.0,263.4 L 69.0,263.7 L 73.0,263.9 L 77.0,264.0 L 81.0,264.0 L 85.0,263.9 L 89.0,263.7 L 93.0,263.4 L 97.0,263.1 L 101.0,262.6 L 105.0,262.1 L 109.0,261.4 L 113.0,260.7 L 117.0,259.9 L 121.0,259.0 L 125.0,258.0 L 129.0,256.9 L 133.0,255.8 L 137.0,254.5 L 141.0,253.3 L 145.0,251.9 L 149.0,250.5 L 153.0,249.0 L 157.0,247.5 L 161.0,245.9 L 165.0,244.2 L 169.0,242.5 L 173.0,240.8 L 177.0,239.0 L 181.0,237.2 L 185.0,235.4 L 189.0,233.5 L 193.0,231.7 L 197.0,229.8 L 201.0,227.9 L 205.0,226.0 L 209.0,224.1 L 213.0,222.2 L 217.0,220.3 L 221.0,218.5 L 225.0,216.6 L 229.0,214.8 L 233.0,213.0 L 237.0,211.2 L 241.0,209.5 L 245.0,207.8 L 249.0,206.1 L 253.0,204.5 L 257.0,203.0 L 261.0,201.5 L 265.0,200.1 L 269.0,198.7 L 273.0,197.5 L 277.0,196.2 L 281.0,195.1 L 285.0,194.0 L 289.0,193.0 L 293.0,192.1 L 297.0,191.3 L 301.0,190.6 L 305.0,189.9 L 309.0,189.4 L 313.0,188.9 L 317.0,188.6 L 321.0,188.3 L 325.0,188.1 L 329.0,188.0 L 333.0,188.0 L 337.0,188.1 L 341.0,188.3 L 345.0,188.6 L 349.0,189.0 L 353.0,189.5 L 357.0,190.1 L 361.0,190.7 L 365.0,191.5" fill="none" stroke="var(--svg-green)" stroke-width="1.8"/>
  <!-- Right panel: e^x and T2,T4,T6 -->
  <rect x="408" y="46" width="376" height="294" rx="8" fill="var(--svg-surface-alt)" stroke="var(--svg-border)" stroke-width="1"/>
  <text x="424" y="68" font-size="12" font-weight="bold" fill="var(--svg-ink)">e^x 与 T2、T4、T6（x ∈ [−2, 2]）</text>
  <line x1="424" y1="92" x2="438" y2="92" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <text x="442" y="96" font-size="10" fill="var(--svg-accent)">e^x</text>
  <line x1="478" y1="92" x2="492" y2="92" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="6,3"/>
  <text x="496" y="96" font-size="10" fill="var(--svg-rose)">T2</text>
  <line x1="530" y1="92" x2="544" y2="92" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="4,3"/>
  <text x="548" y="96" font-size="10" fill="var(--svg-amber)">T4</text>
  <line x1="582" y1="92" x2="596" y2="92" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="600" y="96" font-size="10" fill="var(--svg-green)">T6</text>
  <!-- Right axes -->
  <line x1="430" y1="300" x2="770" y2="300" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr51)"/>
  <line x1="600" y1="318" x2="600" y2="66" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr51)"/>
  <text x="766" y="304" font-size="11" fill="var(--svg-ink)">x</text>
  <text x="608" y="78" font-size="11" fill="var(--svg-ink)">y</text>
  <line x1="445" y1="300" x2="445" y2="305" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="522.5" y1="300" x2="522.5" y2="305" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="600" y1="300" x2="600" y2="305" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="677.5" y1="300" x2="677.5" y2="305" stroke="var(--svg-muted)" stroke-width="1"/>
  <line x1="755" y1="300" x2="755" y2="305" stroke="var(--svg-muted)" stroke-width="1"/>
  <text x="445" y="318" font-size="10" fill="var(--svg-muted)" text-anchor="middle">−2</text>
  <text x="522.5" y="318" font-size="10" fill="var(--svg-muted)" text-anchor="middle">−1</text>
  <text x="677.5" y="318" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1</text>
  <text x="755" y="318" font-size="10" fill="var(--svg-muted)" text-anchor="middle">2</text>
  <text x="592" y="249" font-size="10" fill="var(--svg-muted)" text-anchor="end">2</text>
  <text x="592" y="194" font-size="10" fill="var(--svg-muted)" text-anchor="end">4</text>
  <text x="592" y="139" font-size="10" fill="var(--svg-muted)" text-anchor="end">6</text>
  <text x="592" y="84" font-size="10" fill="var(--svg-muted)" text-anchor="end">8</text>
  <!-- Right curves: exp, T2, T4, T6 -->
  <path d="M 445.0,296.3 L 448.9,296.1 L 452.8,295.9 L 456.6,295.7 L 460.5,295.5 L 464.4,295.2 L 468.2,295.0 L 472.1,294.7 L 476.0,294.4 L 479.9,294.2 L 483.8,293.9 L 487.6,293.5 L 491.5,293.2 L 495.4,292.9 L 499.2,292.5 L 503.1,292.1 L 507.0,291.7 L 510.9,291.3 L 514.8,290.8 L 518.6,290.4 L 522.5,289.9 L 526.4,289.4 L 530.2,288.8 L 534.1,288.2 L 538.0,287.6 L 541.9,287.0 L 545.8,286.3 L 549.6,285.6 L 553.5,284.9 L 557.4,284.1 L 561.2,283.3 L 565.1,282.5 L 569.0,281.6 L 572.9,280.6 L 576.8,279.6 L 580.6,278.6 L 584.5,277.5 L 588.4,276.3 L 592.2,275.1 L 596.1,273.8 L 600.0,272.5 L 603.9,271.1 L 607.8,269.6 L 611.6,268.0 L 615.5,266.4 L 619.4,264.7 L 623.2,262.9 L 627.1,261.0 L 631.0,259.0 L 634.9,256.9 L 638.8,254.7 L 642.6,252.3 L 646.5,249.9 L 650.4,247.3 L 654.2,244.6 L 658.1,241.8 L 662.0,238.8 L 665.9,235.7 L 669.8,232.4 L 673.6,228.9 L 677.5,225.2 L 681.4,221.4 L 685.2,217.4 L 689.1,213.1 L 693.0,208.7 L 696.9,204.0 L 700.8,199.1 L 704.6,193.9 L 708.5,188.5 L 712.4,182.8 L 716.2,176.8 L 720.1,170.4 L 724.0,163.8 L 727.9,156.8 L 731.8,149.5 L 735.6,141.7 L 739.5,133.6 L 743.4,125.1 L 747.2,116.1 L 751.1,106.7 L 755.0,96.8" fill="none" stroke="var(--svg-accent)" stroke-width="2.6"/>
  <path d="M 445.0,272.5 L 448.9,273.8 L 452.8,275.1 L 456.6,276.3 L 460.5,277.4 L 464.4,278.5 L 468.2,279.5 L 472.1,280.4 L 476.0,281.3 L 479.9,282.1 L 483.8,282.8 L 487.6,283.5 L 491.5,284.1 L 495.4,284.6 L 499.2,285.0 L 503.1,285.4 L 507.0,285.7 L 510.9,285.9 L 514.8,286.1 L 518.6,286.2 L 522.5,286.2 L 526.4,286.2 L 530.2,286.1 L 534.1,285.9 L 538.0,285.7 L 541.9,285.4 L 545.8,285.0 L 549.6,284.6 L 553.5,284.1 L 557.4,283.5 L 561.2,282.8 L 565.1,282.1 L 569.0,281.3 L 572.9,280.4 L 576.8,279.5 L 580.6,278.5 L 584.5,277.4 L 588.4,276.3 L 592.2,275.1 L 596.1,273.8 L 600.0,272.5 L 603.9,271.1 L 607.8,269.6 L 611.6,268.1 L 615.5,266.4 L 619.4,264.8 L 623.2,263.0 L 627.1,261.2 L 631.0,259.3 L 634.9,257.3 L 638.8,255.3 L 642.6,253.2 L 646.5,251.0 L 650.4,248.8 L 654.2,246.5 L 658.1,244.1 L 662.0,241.7 L 665.9,239.2 L 669.8,236.6 L 673.6,234.0 L 677.5,231.2 L 681.4,228.5 L 685.2,225.6 L 689.1,222.7 L 693.0,219.7 L 696.9,216.6 L 700.8,213.5 L 704.6,210.3 L 708.5,207.1 L 712.4,203.7 L 716.2,200.3 L 720.1,196.8 L 724.0,193.3 L 727.9,189.7 L 731.8,186.0 L 735.6,182.3 L 739.5,178.4 L 743.4,174.6 L 747.2,170.6 L 751.1,166.6 L 755.0,162.5" fill="none" stroke="var(--svg-rose)" stroke-width="1.8" stroke-dasharray="6,3"/>
  <path d="M 445.0,290.8 L 448.9,291.3 L 452.8,291.6 L 456.6,291.9 L 460.5,292.2 L 464.4,292.3 L 468.2,292.5 L 472.1,292.5 L 476.0,292.6 L 479.9,292.5 L 483.8,292.5 L 487.6,292.4 L 491.5,292.2 L 495.4,292.0 L 499.2,291.8 L 503.1,291.5 L 507.0,291.2 L 510.9,290.9 L 514.8,290.5 L 518.6,290.1 L 522.5,289.7 L 526.4,289.2 L 530.2,288.7 L 534.1,288.2 L 538.0,287.6 L 541.9,287.0 L 545.8,286.3 L 549.6,285.6 L 553.5,284.9 L 557.4,284.1 L 561.2,283.3 L 565.1,282.5 L 569.0,281.6 L 572.9,280.6 L 576.8,279.6 L 580.6,278.6 L 584.5,277.5 L 588.4,276.3 L 592.2,275.1 L 596.1,273.8 L 600.0,272.5 L 603.9,271.1 L 607.8,269.6 L 611.6,268.0 L 615.5,266.4 L 619.4,264.7 L 623.2,262.9 L 627.1,261.0 L 631.0,259.0 L 634.9,256.9 L 638.8,254.7 L 642.6,252.3 L 646.5,249.9 L 650.4,247.4 L 654.2,244.7 L 658.1,241.8 L 662.0,238.9 L 665.9,235.8 L 669.8,232.5 L 673.6,229.1 L 677.5,225.5 L 681.4,221.8 L 685.2,217.8 L 689.1,213.7 L 693.0,209.4 L 696.9,204.9 L 700.8,200.2 L 704.6,195.2 L 708.5,190.1 L 712.4,184.7 L 716.2,179.0 L 720.1,173.2 L 724.0,167.0 L 727.9,160.6 L 731.8,153.9 L 735.6,147.0 L 739.5,139.7 L 743.4,132.1 L 747.2,124.2 L 751.1,116.0 L 755.0,107.5" fill="none" stroke="var(--svg-amber)" stroke-width="1.8" stroke-dasharray="4,3"/>
  <path d="M 445.0,295.7 L 448.9,295.6 L 452.8,295.5 L 456.6,295.3 L 460.5,295.2 L 464.4,295.0 L 468.2,294.8 L 472.1,294.6 L 476.0,294.3 L 479.9,294.1 L 483.8,293.8 L 487.6,293.5 L 491.5,293.2 L 495.4,292.8 L 499.2,292.5 L 503.1,292.1 L 507.0,291.7 L 510.9,291.3 L 514.8,290.8 L 518.6,290.4 L 522.5,289.9 L 526.4,289.4 L 530.2,288.8 L 534.1,288.2 L 538.0,287.6 L 541.9,287.0 L 545.8,286.3 L 549.6,285.6 L 553.5,284.9 L 557.4,284.1 L 561.2,283.3 L 565.1,282.5 L 569.0,281.6 L 572.9,280.6 L 576.8,279.6 L 580.6,278.6 L 584.5,277.5 L 588.4,276.3 L 592.2,275.1 L 596.1,273.8 L 600.0,272.5 L 603.9,271.1 L 607.8,269.6 L 611.6,268.0 L 615.5,266.4 L 619.4,264.7 L 623.2,262.9 L 627.1,261.0 L 631.0,259.0 L 634.9,256.9 L 638.8,254.7 L 642.6,252.3 L 646.5,249.9 L 650.4,247.3 L 654.2,244.6 L 658.1,241.8 L 662.0,238.8 L 665.9,235.7 L 669.8,232.4 L 673.6,228.9 L 677.5,225.3 L 681.4,221.4 L 685.2,217.4 L 689.1,213.2 L 693.0,208.7 L 696.9,204.0 L 700.8,199.1 L 704.6,194.0 L 708.5,188.6 L 712.4,182.9 L 716.2,176.9 L 720.1,170.6 L 724.0,164.0 L 727.9,157.0 L 731.8,149.7 L 735.6,142.1 L 739.5,134.1 L 743.4,125.6 L 747.2,116.8 L 751.1,107.5 L 755.0,97.7" fill="none" stroke="var(--svg-green)" stroke-width="1.8"/>
</svg>
```

图中阶数越高，曲线在 $[-2,2]$ 上越贴合原函数。不过“贴合”并不等于“处处可用”：下一节将用余项严格刻画误差，并说明泰勒多项式只在展开点附近、且在原函数足够光滑时可靠。

## 泰勒定理：皮亚诺余项与拉格朗日余项

泰勒多项式只是“看起来像”，要把它变成定理，必须回答：用 $T_n$ 代替 $f$ 时，误差 $R_n(x)=f(x)-T_n(x)$ 究竟有多大、满足什么规律？历史上发展出两种互补的余项：皮亚诺余项给出局部定性描述，拉格朗日余项给出可计算的定量上界。

### 皮亚诺余项：局部高阶无穷小

**定理（带皮亚诺余项的泰勒公式）**：设 $f$ 在 $a$ 处 $n$ 阶可导，则当 $x\to a$ 时：

$$
f(x)=T_n(x)+o\bigl((x-a)^n\bigr)
$$

**证明**：令 $R_n(x)=f(x)-T_n(x)$。由构造，$R_n(a)=R_n'(a)=\cdots=R_n^{(n)}(a)=0$。对 $R_n(x)/(x-a)^n$ 反复使用洛必达法则 $n-1$ 次（每次分子分母仍趋于 $0$），得：

$$
\lim_{x\to a}\frac{R_n(x)}{(x-a)^n}
=\lim_{x\to a}\frac{R_n'(x)}{n(x-a)^{n-1}}
=\cdots
=\lim_{x\to a}\frac{R_n^{(n-1)}(x)}{n!(x-a)}
=\frac{R_n^{(n)}(a)}{n!}=0
$$

最后一步用的是导数定义，且 $R_n^{(n)}(a)=f^{(n)}(a)-T_n^{(n)}(a)=0$。因此 $R_n(x)=o((x-a)^n)$。

皮亚诺余项的价值在于“比较阶数”：它说明 $T_n$ 是唯一一个次数不超过 $n$、误差为 $o((x-a)^n)$ 的多项式（若存在两个，相减后次数不超过 $n$ 却为 $o((x-a)^n)$，只能恒为零）。但 $o((x-a)^n)$ 里藏着一个依赖 $x$ 的未知常数，**不能直接拿它做数值误差上界**。

### 拉格朗日余项：可计算的定量上界

**定理（带拉格朗日余项的泰勒公式）**：设 $f$ 在包含 $a$ 与 $x$ 的区间上 $n+1$ 阶可导，则存在介于 $a$ 与 $x$ 之间的 $\xi$，使得：

$$
R_n(x)=\frac{f^{(n+1)}(\xi)}{(n+1)!}(x-a)^{n+1}
$$

**证明**：固定 $x\ne a$，先设 $x>a$。对 $t\in[a,x]$ 定义：

$$
F(t)=f(x)-\sum_{k=0}^{n}\frac{f^{(k)}(t)}{k!}(x-t)^k,\qquad G(t)=(x-t)^{n+1}
$$

则 $F(x)=0$、$G(x)=0$，且 $F(a)=R_n(x)$、$G(a)=(x-a)^{n+1}$。对 $F$ 逐项求导，相邻项两两抵消，只剩最后一项：

$$
F'(t)=-\frac{f^{(n+1)}(t)}{n!}(x-t)^n,\qquad G'(t)=-(n+1)(x-t)^n
$$

在 $[a,x]$ 上对 $F,G$ 用柯西中值定理，存在 $\xi\in(a,x)$ 使：

$$
\frac{F(x)-F(a)}{G(x)-G(a)}=\frac{F'(\xi)}{G'(\xi)}
$$

左边等于 $\dfrac{-R_n(x)}{-(x-a)^{n+1}}=\dfrac{R_n(x)}{(x-a)^{n+1}}$，右边等于 $\dfrac{f^{(n+1)}(\xi)}{(n+1)!}$，整理即得结论。$x<a$ 时在 $[x,a]$ 上做同样推导，$\xi$ 落在 $(x,a)$ 内，公式不变。

取 $n=0$，拉格朗日余项给出 $f(x)=f(a)+f'(\xi)(x-a)$，恰好回到上一章的拉格朗日中值定理。可见泰勒定理是“把中值定理反复应用于更高阶导数”的产物。由 $|f^{(n+1)}|\le M$ 立刻得到可用的误差上界：

$$
|R_n(x)|\le \frac{M}{(n+1)!}|x-a|^{n+1}
$$

| 余项形式 | 所需条件 | 误差形态 | 典型用途 |
| :--- | :--- | :--- | :--- |
| 皮亚诺 | $f$ 在 $a$ 处 $n$ 阶可导 | $o\bigl((x-a)^n\bigr)$ | 求极限、比较无穷小阶数 |
| 拉格朗日 | 区间上 $n+1$ 阶可导 | $\dfrac{f^{(n+1)}(\xi)}{(n+1)!}(x-a)^{n+1}$ | 数值误差估计、证明不等式 |
| 积分余项 | $f^{(n+1)}$ 连续 | $\dfrac{1}{n!}\displaystyle\int_a^x f^{(n+1)}(t)(x-t)^n\,dt$ | 下一章逐项积分与幂级数 |

积分余项将在[微积分 06 · 定积分、微积分基本定理与积分技巧](calculus-06-integrals-ftc.md)中证明；它把三种余项统一起来：对积分用积分中值定理便得到拉格朗日余项，而“积分余项是 $o((x-a)^n)$”则给出皮亚诺余项。

## 五个必背麦克劳林展开与收敛区间

令 $a=0$，泰勒多项式变成麦克劳林多项式。把常用函数的各阶导数在 $0$ 处的值算出来，就得到下面五组必须熟记的展开。注意表中的“收敛区间”是等式成立的范围，它可能严格小于函数的定义域。

| 函数 | 麦克劳林展开 | 通项 | 收敛区间 |
| :--- | :--- | :--- | :--- |
| $e^x$ | $1+x+\dfrac{x^2}{2!}+\dfrac{x^3}{3!}+\cdots$ | $\dfrac{x^k}{k!}$ | $(-\infty,+\infty)$ |
| $\sin x$ | $x-\dfrac{x^3}{3!}+\dfrac{x^5}{5!}-\cdots$ | $\dfrac{(-1)^k x^{2k+1}}{(2k+1)!}$ | $(-\infty,+\infty)$ |
| $\cos x$ | $1-\dfrac{x^2}{2!}+\dfrac{x^4}{4!}-\cdots$ | $\dfrac{(-1)^k x^{2k}}{(2k)!}$ | $(-\infty,+\infty)$ |
| $\ln(1+x)$ | $x-\dfrac{x^2}{2}+\dfrac{x^3}{3}-\cdots$ | $\dfrac{(-1)^{k-1}x^k}{k}$ | $(-1,1]$ |
| $(1+x)^\alpha$ | $1+\alpha x+\dfrac{\alpha(\alpha-1)}{2!}x^2+\cdots$ | $\dbinom{\alpha}{k}x^k$ | 见下文 |

**系数推导**：$e^x$ 的各阶导数仍为 $e^x$，在 $0$ 处全为 $1$，故系数为 $\dfrac1{k!}$。$\sin x$ 的导数按 $\cos x,-\sin x,-\cos x,\sin x$ 循环，在 $0$ 处依次为 $1,0,-1,0$，因此只保留奇次项且符号交替。$\cos x$ 同理只保留偶次项。$\ln(1+x)$ 求导 $k$ 次得 $\dfrac{(-1)^{k-1}(k-1)!}{(1+x)^k}$，代入 $0$ 得 $(-1)^{k-1}(k-1)!$，除以 $k!$ 后系数为 $\dfrac{(-1)^{k-1}}{k}$。二项式系数则由 $f^{(k)}(0)=\alpha(\alpha-1)\cdots(\alpha-k+1)$ 除以 $k!$ 得到，即广义组合数 $\binom{\alpha}{k}$。

**为什么 $e^x$、$\sin x$、$\cos x$ 的收敛区间是整个实轴？** 因为它们的任意阶导数都有统一上界：$\sin,\cos$ 的导数绝对值不超过 $1$，$e^x$ 在任意有限区间上有界。拉格朗日余项满足 $|R_n(x)|\le \dfrac{M|x|^{n+1}}{(n+1)!}\to0$，阶乘增长压倒了任何指数增长，级数对每个实数 $x$ 都收敛到原函数。

**$\ln(1+x)$ 的端点最值得注意**：当 $|x|<1$ 时，通项绝对值 $|x|^k/k$ 小于几何级数的项 $|x|^k$，故绝对收敛；$x=1$ 时级数为 $1-\dfrac12+\dfrac13-\cdots$，由莱布尼茨判别法收敛到 $\ln2$；$x=-1$ 时变为调和级数 $-\sum 1/k$，发散。因此收敛区间是 $(-1,1]$，而不是定义域 $(-1,+\infty)$。

**$(1+x)^\alpha$ 的收敛区间**：当 $\alpha$ 为非负整数时，级数退化为有限多项式，处处成立；否则由比值判别法，$|x|<1$ 时绝对收敛。端点处需分类：$x=1$ 在 $\alpha>-1$ 时收敛，$x=-1$ 在 $\alpha>0$ 时收敛；其余情况发散。上面的展开式在收敛端点处仍等于原函数，严格证明可用下一章的逐项积分与阿贝尔定理。

收敛区间也解释了“展开点不能乱选”。$\ln x$ 在 $x=0$ 处根本没有定义，但可以在 $x=1$ 处展开：令 $u=x-1$，由 $\ln(1+u)$ 的级数得：

$$
\ln x=u-\frac{u^2}{2}+\frac{u^3}{3}-\cdots,\qquad |u|<1
$$

即 $0<x<2$ 时可用。若直接拿 $\ln(1+x)$ 的麦克劳林级数去算 $x=2$，通项 $2^k/k$ 不趋于零，只会得到荒谬结果。**遇到 $|x|$ 超出收敛区间，必须换展开点或先换元。**

### 用展开式反求高阶导数

麦克劳林展开还是求高阶导数的捷径。若 $f(x)=\sum_{k=0}^{\infty}a_kx^k$，则 $f^{(n)}(0)=n!\,a_n$：只要读出 $x^n$ 的系数，就得到 $n$ 阶导数。例如由 $e^u=\sum u^k/k!$ 得：

$$
e^{x^2}=\sum_{k=0}^{\infty}\frac{x^{2k}}{k!}
$$

其中 $x^{10}$ 项为 $\dfrac{x^{10}}{5!}$，所以 $f^{(10)}(0)=\dfrac{10!}{5!}=30240$；展开式中没有奇次项，故所有奇阶导数在 $0$ 处都为零。再如：

$$
x^2e^x=x^2+x^3+\frac{x^4}{2}+\frac{x^5}{6}+\cdots
$$

故 $\left.(x^2e^x)^{(5)}\right|_{x=0}=5!\cdot\dfrac16=20$。这比反复用莱布尼茨公式求五阶导数快得多，但前提是展开式已经在收敛区间内成立。

## 定量误差估计：$\sin(0.1)$、$e$ 与两个极限

现在把拉格朗日余项真正用起来。最常用的策略是：先写出 $|R_n(x)|\le \dfrac{M}{(n+1)!}|x-a|^{n+1}$，再令右端小于目标精度，解出所需阶数 $n$。

### $\sin(0.1)$ 到 $10^{-8}$ 需要几项

取 $x=0.1$，$\sin$ 的导函数绝对值不超过 $1$，故对任意 $n$：

$$
|R_n(0.1)|\le \frac{0.1^{n+1}}{(n+1)!}
$$

若只取到 $x^3$ 项，即 $T_3(x)=x-\dfrac{x^3}{6}$，实际误差为 $8.331\times10^{-8}$，已经超过 $10^{-8}$；事实上下一项 $\dfrac{0.1^5}{5!}=8.33\times10^{-8}$ 正是误差主项。取到 $x^5$ 项时，$n=5$，余项上界为：

$$
|R_5(0.1)|\le \frac{0.1^6}{6!}=\frac{10^{-6}}{720}\approx1.39\times10^{-9}<10^{-8}
$$

所以只需 **3 个非零项**（$5$ 阶多项式 $T_5$）就能保证 $10^{-8}$ 精度；实际误差仅 $1.984\times10^{-11}$。

| 多项式 | 表达式 | 实际误差 |
| :--- | :--- | :--- |
| $T_1$ | $x$ | $1.666\times10^{-4}$ |
| $T_3$ | $x-\frac{x^3}{6}$ | $8.331\times10^{-8}$ |
| $T_5$ | $x-\frac{x^3}{6}+\frac{x^5}{120}$ | $1.984\times10^{-11}$ |
| $T_7$ | 再加 $-\frac{x^7}{5040}$ | $2.748\times10^{-15}$ |

注意 $T_4$ 与 $T_3$ 相同，因为 $\sin$ 的展开没有偶次项；“$n$ 阶多项式”和“非零项个数”不是一回事。

### $e$ 到 $10^{-8}$ 需要几项

在 $x=1$ 的邻域 $[0,1]$ 上，$e^x$ 的各阶导数相等且 $e^x\le e<3$，于是：

$$
|R_n(1)|\le \frac{3}{(n+1)!}
$$

要求 $\dfrac{3}{(n+1)!}<10^{-8}$，即 $(n+1)!>3\times10^8$。检查阶乘：$11!=39\,916\,800$ 不够，$12!=479\,001\,600$ 足够，故 $n+1=12$，即 $n=11$。也就是说需要 **12 项**（$k=0$ 到 $11$，最高次为 $\dfrac{x^{11}}{11!}$）。

| 多项式 | 实际误差 | 余项上界 $\dfrac{3}{(n+1)!}$ |
| :--- | :--- | :--- |
| $T_{10}$ | $2.731\times10^{-8}$ | $7.516\times10^{-8}$ |
| $T_{11}$ | $2.261\times10^{-9}$ | $6.263\times10^{-9}$ |
| $T_{12}$ | $1.729\times10^{-10}$ | $4.818\times10^{-10}$ |

$T_{10}$ 的实际误差 $2.73\times10^{-8}$ 确实大于 $10^{-8}$，而 $T_{11}$ 已降到 $2.26\times10^{-9}$，与理论预测完全一致。

### 计算极限 $\dfrac{x-\sin x}{x^3}$

把 $\sin x$ 展开到 $x^5$ 项：

$$
x-\sin x=x-\left(x-\frac{x^3}{6}+\frac{x^5}{120}-\cdots\right)=\frac{x^3}{6}-\frac{x^5}{120}+\cdots
$$

于是：

$$
\lim_{x\to0}\frac{x-\sin x}{x^3}
=\lim_{x\to0}\left(\frac16-\frac{x^2}{120}+\cdots\right)=\frac16
$$

数值验证：$x=0.1$ 时值为 $0.166583353172$，$x=0.01$ 时 $0.166665833336$，$x=0.001$ 时 $0.166666658339$，稳步逼近 $1/6\approx0.1666666667$。若不用级数而直接相减，$x$ 很小时 $x$ 与 $\sin x$ 的前十几位有效数字完全相同，$x-\sin x$ 会损失大量精度；这正是第一章“灾难性抵消”的又一实例。

### 第二个经典极限：$x^4$ 项与数值陷阱

考虑 $\lim_{x\to0}\dfrac{\cos x-e^{-x^2/2}}{x^4}$。把两个函数都展开到 $x^4$：

$$
\cos x=1-\frac{x^2}{2}+\frac{x^4}{24}+O(x^6),\qquad e^{-x^2/2}=1-\frac{x^2}{2}+\frac{x^4}{8}+O(x^6)
$$

相减后常数项与 $x^2$ 项抵消，剩下 $\left(\dfrac1{24}-\dfrac18\right)x^4=-\dfrac1{12}x^4$，故极限为 $-\dfrac1{12}$。若只展开到 $x^2$，分子变成 $0$，便会错误地得出极限 $0$；决定结果的恰恰是被抵消后留下的 $x^4$ 项。

数值上也能看到这一过程，但必须小心浮点误差：$x=0.1$ 时比值约 $-0.0831391$，$x=0.01$ 时约 $-0.0833314$，正在逼近 $-0.0833333$；可到 $x=0.001$ 时数值突然跳到 $-0.0833777$，反而更差。原因不是极限变了，而是 $\cos(0.001)$ 与 $e^{-0.5\times10^{-6}}$ 都在 $1$ 附近，二者相减损失了十几位有效数字，相减结果的绝对误差又被 $x^4=10^{-12}$ 放大。**用级数展开代替直接相减，既给出极限，也绕开了机器精度的陷阱。**

## 差分公式的截断误差阶与最优步长

计算机无法做“$h\to0$”的极限，只能取一个有限步长 $h$，用差分近似导数。问题随之而来：$h$ 取多大？这取决于截断误差（用有限阶泰勒展开代替真实函数产生的误差）与舍入误差（双精度浮点相减丢失低位产生的误差）的平衡。

### 前向差分、中心差分与二阶差分

把 $f(x+h)$ 与 $f(x-h)$ 在 $x$ 处展开：

$$
f(x+h)=f(x)+f'(x)h+\frac{f''(x)}{2!}h^2+\frac{f'''(x)}{3!}h^3+\frac{f^{(4)}(x)}{4!}h^4+\cdots
$$

$$
f(x-h)=f(x)-f'(x)h+\frac{f''(x)}{2!}h^2-\frac{f'''(x)}{3!}h^3+\frac{f^{(4)}(x)}{4!}h^4-\cdots
$$

**前向差分**：把第一式移项并除以 $h$：

$$
D_+f(x)=\frac{f(x+h)-f(x)}{h}=f'(x)+\frac{h}{2}f''(x)+\frac{h^2}{6}f'''(x)+\cdots
$$

截断误差主项为 $\dfrac{h}{2}f''(x)$，故 **$O(h)$**。**中心差分**：两式相减，偶次项全部抵消：

$$
D_0f(x)=\frac{f(x+h)-f(x-h)}{2h}=f'(x)+\frac{h^2}{6}f'''(x)+\frac{h^4}{120}f^{(5)}(x)+\cdots
$$

截断误差主项为 $\dfrac{h^2}{6}f'''(x)$，故 **$O(h^2)$**。**二阶中心差分**：两式相加并整理：

$$
D_2f(x)=\frac{f(x+h)-2f(x)+f(x-h)}{h^2}=f''(x)+\frac{h^2}{12}f^{(4)}(x)+\cdots
$$

同样是 **$O(h^2)$**。若想进一步提阶，可用五点公式消去 $h^2$ 项：

$$
D_5f(x)=\frac{-f(x+2h)+8f(x+h)-8f(x-h)+f(x-2h)}{12h}=f'(x)-\frac{h^4}{30}f^{(5)}(x)+\cdots
$$

它是 **$O(h^4)$**，代价是每次需要四个函数值。误差阶汇总如下：

| 公式 | 表达式 | 截断误差主项 | 阶 |
| :--- | :--- | :--- | :--- |
| 前向差分 | $\frac{f(x+h)-f(x)}{h}$ | $\frac{h}{2}f''(x)$ | $O(h)$ |
| 中心差分 | $\frac{f(x+h)-f(x-h)}{2h}$ | $\frac{h^2}{6}f'''(x)$ | $O(h^2)$ |
| 五点差分 | 上式四阶组合 | $-\frac{h^4}{30}f^{(5)}(x)$ | $O(h^4)$ |
| 二阶差分 | $\frac{f(x+h)-2f(x)+f(x-h)}{h^2}$ | $\frac{h^2}{12}f^{(4)}(x)$ | $O(h^2)$ |

### 舍入误差与最优步长

浮点运算中，$f(x+h)$ 的求值误差至多为 $\varepsilon|f|$，其中 $\varepsilon\approx2.22\times10^{-16}$ 是双精度机器精度。前向差分中两个相近数相减，误差约为 $2\varepsilon|f|$，再除以 $h$，舍入误差约为 $\dfrac{2\varepsilon|f|}{h}$。因此前向差分的总误差模型为：

$$
E_+(h)\approx\frac{h}{2}|f''|+\frac{2\varepsilon|f|}{h}
$$

令两项相等求最优步长，得 $h_+^*\approx2\sqrt{\dfrac{\varepsilon|f|}{|f''|}}$。对 $f(x)=e^x$ 在 $x=1$ 处，$|f|=|f''|=e$，故 $h_+^*\approx2\sqrt{\varepsilon}\approx3.0\times10^{-8}$。

中心差分的舍入误差约为 $\dfrac{\varepsilon|f|}{h}$，总误差模型为：

$$
E_0(h)\approx\frac{h^2}{6}|f'''|+\frac{\varepsilon|f|}{h}
$$

令导数为零：$\dfrac{h}{3}|f'''|=\dfrac{\varepsilon|f|}{h^2}$，得 $h_0^*=\left(\dfrac{3\varepsilon|f|}{|f'''|}\right)^{1/3}$。对 $e^x$ 有 $h_0^*\approx(3\varepsilon)^{1/3}\approx8.7\times10^{-6}$。这就是“$h$ 不是越小越好”的定量原因：$h$ 过小时，舍入误差像 $1/h$ 一样飙升，最终吞掉截断误差的收益。

```svg
<!-- caption: 图 5-2：双精度下 f(x)=e^x 在 x=1 处前向与中心差分误差的双对数图；h 过小时舍入误差抬头，中心差分的最优步长比前向差分大约两个数量级 -->
<svg viewBox="0 0 800 360" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="arr52" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0,1 L9,5 L0,9 z" fill="var(--svg-ink)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="800" height="360" rx="12" fill="var(--svg-bg)"/>
  <text x="400" y="28" font-size="13" font-weight="bold" fill="var(--svg-ink)" text-anchor="middle">差分误差随步长 h 的变化：截断误差与舍入误差的拉锯</text>
  <!-- shaded roundoff-dominated region -->
  <rect x="75" y="70" width="223.3" height="225" fill="var(--svg-amber-soft)" opacity="0.4"/>
  <line x1="298.3" y1="70" x2="298.3" y2="295" stroke="var(--svg-amber)" stroke-width="1" stroke-dasharray="4,3"/>
  <!-- grid -->
  <line x1="149.4" y1="70" x2="149.4" y2="295" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="223.9" y1="70" x2="223.9" y2="295" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="372.8" y1="70" x2="372.8" y2="295" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="447.2" y1="70" x2="447.2" y2="295" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="521.7" y1="70" x2="521.7" y2="295" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="596.1" y1="70" x2="596.1" y2="295" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="670.6" y1="70" x2="670.6" y2="295" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="75" y1="107.5" x2="745" y2="107.5" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="75" y1="145" x2="745" y2="145" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="75" y1="182.5" x2="745" y2="182.5" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="75" y1="220" x2="745" y2="220" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <line x1="75" y1="257.5" x2="745" y2="257.5" stroke="var(--svg-border)" stroke-width="0.8" stroke-dasharray="2,3"/>
  <!-- axes -->
  <line x1="68" y1="295" x2="752" y2="295" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr52)"/>
  <line x1="75" y1="303" x2="75" y2="64" stroke="var(--svg-ink)" stroke-width="1.3" marker-end="url(#arr52)"/>
  <text x="40" y="60" font-size="10" fill="var(--svg-muted)">绝对误差（对数刻度）</text>
  <text x="640" y="334" font-size="10" fill="var(--svg-muted)">步长 h（对数刻度）</text>
  <!-- x tick labels -->
  <text x="75" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-10</text>
  <text x="149.4" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-9</text>
  <text x="223.9" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-8</text>
  <text x="298.3" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-7</text>
  <text x="372.8" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-6</text>
  <text x="447.2" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-5</text>
  <text x="521.7" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-4</text>
  <text x="596.1" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-3</text>
  <text x="670.6" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-2</text>
  <text x="745" y="316" font-size="10" fill="var(--svg-muted)" text-anchor="middle">1e-1</text>
  <!-- y tick labels -->
  <text x="67" y="74" font-size="10" fill="var(--svg-muted)" text-anchor="end">1e0</text>
  <text x="67" y="111.5" font-size="10" fill="var(--svg-muted)" text-anchor="end">1e-2</text>
  <text x="67" y="149" font-size="10" fill="var(--svg-muted)" text-anchor="end">1e-4</text>
  <text x="67" y="186.5" font-size="10" fill="var(--svg-muted)" text-anchor="end">1e-6</text>
  <text x="67" y="224" font-size="10" fill="var(--svg-muted)" text-anchor="end">1e-8</text>
  <text x="67" y="261.5" font-size="10" fill="var(--svg-muted)" text-anchor="end">1e-10</text>
  <text x="67" y="299" font-size="10" fill="var(--svg-muted)" text-anchor="end">1e-12</text>
  <!-- legend -->
  <line x1="92" y1="86" x2="108" y2="86" stroke="var(--svg-rose)" stroke-width="2"/>
  <text x="114" y="90" font-size="10" fill="var(--svg-rose)">前向 O(h)</text>
  <line x1="200" y1="86" x2="216" y2="86" stroke="var(--svg-green)" stroke-width="2"/>
  <text x="222" y="90" font-size="10" fill="var(--svg-green)">中心 O(h²)</text>
  <text x="90" y="108" font-size="10" fill="var(--svg-amber)">h 太小：舍入误差抬头</text>
  <!-- forward error curve -->
  <path d="M 745.0,86.0 L 670.6,105.0 L 596.1,123.7 L 521.7,142.5 L 447.2,161.3 L 372.8,180.0 L 298.3,198.5 L 223.9,223.4 L 149.4,195.0 L 75.0,178.9" fill="none" stroke="var(--svg-rose)" stroke-width="2"/>
  <circle cx="745" cy="86" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="670.6" cy="105" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="596.1" cy="123.7" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="521.7" cy="142.5" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="447.2" cy="161.3" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="372.8" cy="180" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="298.3" cy="198.5" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="223.9" cy="223.4" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="149.4" cy="195" r="2.6" fill="var(--svg-rose)"/>
  <circle cx="75" cy="178.9" r="2.6" fill="var(--svg-rose)"/>
  <!-- central error curve -->
  <path d="M 745.0,113.9 L 670.6,151.4 L 596.1,188.9 L 521.7,226.4 L 447.2,261.9 L 372.8,253.5 L 298.3,261.9 L 223.9,223.4 L 149.4,223.4 L 75.0,185.7" fill="none" stroke="var(--svg-green)" stroke-width="2"/>
  <circle cx="745" cy="113.9" r="2.6" fill="var(--svg-green)"/>
  <circle cx="670.6" cy="151.4" r="2.6" fill="var(--svg-green)"/>
  <circle cx="596.1" cy="188.9" r="2.6" fill="var(--svg-green)"/>
  <circle cx="521.7" cy="226.4" r="2.6" fill="var(--svg-green)"/>
  <circle cx="447.2" cy="261.9" r="2.6" fill="var(--svg-green)"/>
  <circle cx="372.8" cy="253.5" r="2.6" fill="var(--svg-green)"/>
  <circle cx="298.3" cy="261.9" r="2.6" fill="var(--svg-green)"/>
  <circle cx="223.9" cy="223.4" r="2.6" fill="var(--svg-green)"/>
  <circle cx="149.4" cy="223.4" r="2.6" fill="var(--svg-green)"/>
  <circle cx="75" cy="185.7" r="2.6" fill="var(--svg-green)"/>
  <!-- annotations -->
  <text x="236" y="246" font-size="10" fill="var(--svg-rose)">前向最优 h ≈ 10⁻⁸</text>
  <text x="400" y="282" font-size="10" fill="var(--svg-green)">中心最优 h ≈ 10⁻⁵</text>
</svg>
```

### Python 验证与绘图

下面的脚本分别计算 $\sin(0.1)$、$e$ 的泰勒近似误差，以及 $f(x)=e^x$ 在 $x=1$ 处前向与中心差分的误差。注意当 $h$ 小到 $10^{-8}$ 以下时，前向差分误差开始反弹，这正是舍入误差抬头的信号。

```python
import math

# 1) sin(0.1) 的泰勒近似误差
x = 0.1
true_sin = math.sin(x)
for n in [1, 3, 5, 7]:
    t = sum((-1) ** j * x ** (2 * j + 1) / math.factorial(2 * j + 1)
            for j in range((n + 1) // 2))
    print(f"T_{n}: {t:.16f}  |error| = {abs(true_sin - t):.3e}")

# 2) e 的泰勒近似误差
for n in [10, 11, 12]:
    t = sum(1 / math.factorial(k) for k in range(n + 1))
    print(f"T_{n}: {t:.15f}  |error| = {abs(math.e - t):.3e}")

# 3) f(x)=e^x 在 x=1 处的差分误差
f = math.exp
x0, exact = 1.0, math.exp(1.0)
print(f"exact f'(1) = {exact:.15f}")
for k in range(1, 11):
    h = 10.0 ** (-k)
    fwd = (f(x0 + h) - f(x0)) / h
    ctr = (f(x0 + h) - f(x0 - h)) / (2.0 * h)
    print(f"h=1e-{k:<2d}  fwd_err={abs(fwd - exact):.3e}  ctr_err={abs(ctr - exact):.3e}")
```

运行输出：

```text
T_1: 0.1000000000000000  |error| = 1.666e-04
T_3: 0.0998333333333333  |error| = 8.331e-08
T_5: 0.0998334166666667  |error| = 1.984e-11
T_7: 0.0998334166468254  |error| = 2.748e-15
T_10: 2.718281801146385  |error| = 2.731e-08
T_11: 2.718281826198493  |error| = 2.261e-09
T_12: 2.718281828286169  |error| = 1.729e-10
exact f'(1) = 2.718281828459045
h=1e-1   fwd_err=1.406e-01  ctr_err=4.533e-03
h=1e-2   fwd_err=1.364e-02  ctr_err=4.530e-05
h=1e-3   fwd_err=1.360e-03  ctr_err=4.530e-07
h=1e-4   fwd_err=1.359e-04  ctr_err=4.531e-09
h=1e-5   fwd_err=1.359e-05  ctr_err=5.859e-11
h=1e-6   fwd_err=1.359e-06  ctr_err=1.635e-10
h=1e-7   fwd_err=1.399e-07  ctr_err=5.859e-11
h=1e-8   fwd_err=6.603e-09  ctr_err=6.603e-09
h=1e-9   fwd_err=2.154e-07  ctr_err=6.603e-09
h=1e-10  fwd_err=1.548e-06  ctr_err=6.727e-07
```

前向差分在 $h=10^{-1}$ 到 $10^{-6}$ 之间误差每步缩小约 $10$ 倍（$O(h)$），到 $h=10^{-8}$ 达到最优后开始反弹；中心差分在 $h=10^{-1}$ 到 $10^{-4}$ 之间误差每步缩小约 $100$ 倍（$O(h^2)$），在 $h\approx10^{-5}$ 附近达到 $5.9\times10^{-11}$ 的最优精度，随后被舍入误差拖住。理论与实验在数量级上完全吻合。

若想把两张图直接画出来，可用下面的 `matplotlib` 脚本；它复现了图 5-1 与图 5-2 的数据形态：

```python
import math
import numpy as np
import matplotlib.pyplot as plt

xs = np.linspace(-2.0, 2.0, 400)
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(11, 4.2))

ax1.plot(xs, np.sin(xs), "k", lw=2.4, label="sin x")
for n, style in [(1, "--"), (3, "-."), (5, ":"), (7, "-")]:
    tn = sum((-1) ** j * xs ** (2 * j + 1) / math.factorial(2 * j + 1)
             for j in range((n + 1) // 2))
    ax1.plot(xs, tn, style, lw=1.6, label=f"T{n}")
ax1.set_xlabel("x"); ax1.set_ylabel("y"); ax1.legend(); ax1.grid(alpha=0.3)
ax1.set_title("sin x and its Taylor polynomials")

hs = np.logspace(-10, -1, 50)
fwd = (np.exp(1 + hs) - np.exp(1)) / hs
ctr = (np.exp(1 + hs) - np.exp(1 - hs)) / (2 * hs)
ax2.loglog(hs, np.abs(fwd - np.exp(1)), "o-", ms=3, label="forward O(h)")
ax2.loglog(hs, np.abs(ctr - np.exp(1)), "s-", ms=3, label="central O(h^2)")
ax2.invert_xaxis()
ax2.set_xlabel("h"); ax2.set_ylabel("absolute error"); ax2.legend()
ax2.grid(True, which="both", alpha=0.3)
ax2.set_title("finite-difference error vs step size")

fig.tight_layout()
fig.savefig("taylor_fd_check.png", dpi=150)
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| :--- | :--- | :--- |
| 说“$\sin x$ 的 $T_5$ 有 5 项” | 把阶数与非零项数混为一谈 | $\sin$ 只有奇次项，$T_5$ 只有 $x$、$x^3$、$x^5$ 三项；写“5 阶、3 个非零项” |
| 用 $\ln(1+x)$ 的麦克劳林级数计算 $\ln3$ | 收敛区间为 $(-1,1]$，$x=2$ 已越界 | 换展开点：在 $x=1$ 处令 $u=x-1$，得 $\ln x$ 的级数（$0<x<2$） |
| 对 $\frac{x-\sin x}{x^3}$ 只写 $\sin x\sim x$ 得到 $0$ | 主项相消，必须保留高阶项 | 展开到第一个不抵消的阶：$x-\sin x=x^3/6+O(x^5)$，极限 $1/6$ |
| 用皮亚诺余项 $o((x-a)^n)$ 估计数值误差 | 皮亚诺余项无显式常数，不能给出上界 | 改用拉格朗日余项或交错级数估计；先算 $M$，再解 $(n+1)!$ 不等式 |
| 认为差分步长 $h$ 越小越精确 | 忽略浮点舍入误差，$h$ 过小时误差按 $1/h$ 增大 | 按总误差模型选 $h$：前向约 $10^{-8}$ 量级，中心约 $10^{-5}$ 量级；也可用更高精度或自动微分 |
| 在含奇点或导数无界的区间上套用拉格朗日余项 | 忘记 $f^{(n+1)}$ 必须在包含 $a$ 与 $x$ 的区间上存在且有界 | 先确认可导条件；带奇点或端点奇异时改用其他展开点或积分余项 |

## 本章小结

- 泰勒多项式通过与 $f$ 在展开点处匹配到 $n$ 阶导数来逐层贴合；$T_n$ 是误差为 $o((x-a)^n)$ 的唯一 $n$ 次多项式。
- 皮亚诺余项刻画局部阶数，适合极限与无穷小比较；拉格朗日余项把误差写成 $f^{(n+1)}(\xi)/(n+1)!\cdot(x-a)^{n+1}$，适合定量估计。
- 五个麦克劳林展开各有收敛区间：$e^x$、$\sin x$、$\cos x$ 全实轴收敛，$\ln(1+x)$ 为 $(-1,1]$，二项式级数需按 $\alpha$ 讨论端点；区间外必须换展开点。
- $\sin(0.1)$ 到 $10^{-8}$ 需 $T_5$（3 个非零项）；$e$ 到 $10^{-8}$ 需 $T_{11}$（12 项）；$\lim_{x\to0}(x-\sin x)/x^3=1/6$。
- 前向差分截断误差 $O(h)$，中心差分 $O(h^2)$，五点差分 $O(h^4)$；浮点舍入与截断的平衡给出最优步长，$h$ 并非越小越好。

## 动手练习与思考题

**练习 1**：写出 $f(x)=e^{-x^2}$ 的麦克劳林展开（到 $x^6$ 项），并求 $f^{(4)}(0)$ 与 $f^{(5)}(0)$。

<details>
<summary>参考答案与解题思路</summary>

把 $e^u=1+u+\dfrac{u^2}{2!}+\dfrac{u^3}{3!}+\cdots$ 中的 $u$ 换成 $-x^2$：

$$
e^{-x^2}=1-x^2+\frac{x^4}{2}-\frac{x^6}{6}+\cdots
=\sum_{k=0}^{\infty}\frac{(-1)^k x^{2k}}{k!}
$$

麦克劳林展开中 $x^n$ 的系数等于 $\dfrac{f^{(n)}(0)}{n!}$。$x^4$ 的系数为 $\dfrac12$，故 $f^{(4)}(0)=4!\cdot\dfrac12=12$；展开中没有 $x^5$ 项，故 $f^{(5)}(0)=0$。也可直接求导验证：$f^{(4)}(x)=(16x^4-48x^2+12)e^{-x^2}$，在 $0$ 处为 $12$；$f^{(5)}(x)$ 是奇函数，在 $0$ 处为 $0$。

</details>

**练习 2**：用 $\ln(1+x)$ 的麦克劳林展开计算 $\ln(1.1)$，要求误差小于 $10^{-8}$，至少需要展开到哪一项？说明理由并给出实际误差。

<details>
<summary>参考答案与解题思路</summary>

取 $x=0.1$。对 $x\in(0,1)$，$\ln(1+x)$ 的麦克劳林级数是交错级数，其截断误差不超过第一个被舍弃项的绝对值。展开到 $x^n$ 项时：

$$
|R_n|\le\frac{0.1^{n+1}}{n+1}
$$

要求 $\dfrac{0.1^{n+1}}{n+1}<10^{-8}$。检验：$n=6$ 时 $\dfrac{10^{-7}}{7}\approx1.43\times10^{-8}>10^{-8}$；$n=7$ 时 $\dfrac{10^{-8}}{8}=1.25\times10^{-9}<10^{-8}$。所以至少需要展开到 $x^7$ 项，共 7 项。

数值上，$T_6=0.0953101666667$，误差 $1.314\times10^{-8}$，确实不够；$T_7=0.0953101809524$，误差 $1.148\times10^{-9}<10^{-8}$，达到要求。真值为 $\ln1.1=0.0953101798043$。

</details>

**练习 3**：用泰勒展开计算 $\lim_{x\to0}\dfrac{e^x\sin x-x-x^2}{x^3}$，并说明为什么不能只展开到一阶。

<details>
<summary>参考答案与解题思路</summary>

分别展开到 $x^3$ 项：

$$
e^x=1+x+\frac{x^2}{2}+\frac{x^3}{6}+O(x^4),\qquad
\sin x=x-\frac{x^3}{6}+O(x^5)
$$

相乘时保留到 $x^3$：

$$
e^x\sin x=\left(1+x+\frac{x^2}{2}+\frac{x^3}{6}\right)\left(x-\frac{x^3}{6}\right)+O(x^4)
=x+x^2+\left(\frac12-\frac16\right)x^3+O(x^4)
=x+x^2+\frac{x^3}{3}+O(x^4)
$$

因此：

$$
\lim_{x\to0}\frac{e^x\sin x-x-x^2}{x^3}
=\lim_{x\to0}\frac{\frac{x^3}{3}+O(x^4)}{x^3}=\frac13
$$

不能只展开到一阶：若写 $e^x\sin x\sim x$，分子变成 $x-x-x^2=-x^2$，既漏掉了 $x^2$ 项，也完全看不到决定极限的 $x^3$ 项。这里 $x$ 与 $x^2$ 两阶都发生抵消，必须展开到第一个不抵消的阶。

</details>

**练习 4（思考题）**：对 $f(x)=e^x$ 在 $x=1$ 处用中心差分，取机器精度 $\varepsilon\approx2.22\times10^{-16}$。

（1）由泰勒展开证明中心差分的截断误差主项为 $\dfrac{h^2}{6}f'''(x)$；

（2）用误差模型 $E(h)\approx\dfrac{h^2}{6}e+\dfrac{\varepsilon e}{h}$ 求最优步长 $h^*$ 与最小误差估计，并与正文数值实验对照；

（3）解释为什么取 $h=10^{-12}$ 时结果反而不可靠。

<details>
<summary>参考答案与解题思路</summary>

（1）由泰勒展开：

$$
f(x+h)=f(x)+f'(x)h+\frac{f''(x)}{2}h^2+\frac{f'''(x)}{6}h^3+\frac{f^{(4)}(x)}{24}h^4+\cdots
$$

$$
f(x-h)=f(x)-f'(x)h+\frac{f''(x)}{2}h^2-\frac{f'''(x)}{6}h^3+\frac{f^{(4)}(x)}{24}h^4-\cdots
$$

两式相减，$f(x)$ 与 $f''$ 项抵消：

$$
f(x+h)-f(x-h)=2f'(x)h+\frac{f'''(x)}{3}h^3+O(h^5)
$$

除以 $2h$ 得：

$$
\frac{f(x+h)-f(x-h)}{2h}=f'(x)+\frac{h^2}{6}f'''(x)+O(h^4)
$$

（2）对 $f=e^x$，在 $x=1$ 处 $|f|=|f'''|=e$。令 $E(h)=\dfrac{e}{6}h^2+\dfrac{\varepsilon e}{h}$，求导：

$$
E'(h)=\frac{e}{3}h-\frac{\varepsilon e}{h^2}=0
\implies h^3=3\varepsilon
\implies h^*=(3\varepsilon)^{1/3}\approx8.7\times10^{-6}
$$

最小误差约为：

$$
E(h^*)=\frac{e}{6}(3\varepsilon)^{2/3}+\frac{\varepsilon e}{(3\varepsilon)^{1/3}}
=\frac{3^{2/3}}{2}e\,\varepsilon^{2/3}\approx1.0\times10^{-10}
$$

正文实验中 $h=10^{-5}$ 时中心差分误差为 $5.86\times10^{-11}$，与模型估计同量级且更小；模型中的舍入项用的是最坏情况估计，故偏保守。最优步长 $h^*$ 也与实验中 $10^{-5}$ 附近误差最小的现象一致。

（3）$h=10^{-12}$ 时截断误差 $\dfrac{h^2}{6}e\approx4.5\times10^{-25}$ 已可忽略，但舍入误差约为 $\dfrac{\varepsilon e}{h}\approx\dfrac{2.22\times10^{-16}\times2.718}{10^{-12}}\approx6.0\times10^{-4}$。也就是说，$e^{1+h}$ 与 $e^{1-h}$ 的求值误差被 $2h$ 除以后放大了 $5\times10^{11}$ 倍，结果只能保留三四位有效数字。因此步长必须与机器精度匹配，不能一味缩小。

</details>
