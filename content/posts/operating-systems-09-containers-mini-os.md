---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 9
series_title: 操作系统
tags: [操作系统, 容器原理, 内核实验]
title: 操作系统 09 · 现代 OS 隔离与全景串联：Namespace/Cgroup 与迷你内核实验
summary: 拆解 Linux Namespace、cgroup v2 与 OverlayFS 如何无虚拟机开销构建容器，串联从敲下 ls 到像素上屏全链路，并用 Python 集成迷你 OS 实验。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 解释容器并非“轻量级虚拟机”，而是**共享同一个宿主内核**、依靠 **Namespace（视图隔离）+ cgroup v2（资源配额）+ OverlayFS（分层镜像）** 三项 OS 机制组合而成的受限进程。
- 说清 PID/MNT/NET/USER/UTS/IPC 六大 Namespace 的隔离边界，计算 cgroup v2 `cpu.max` 限流与 `memory.max` 触发 OOM 的机制。
- 画出 OverlayFS 的 `lowerdir`/`upperdir`/`merged` 三层结构与 `copy-up` 写时复制代价。
- 串联并讲透全系列最高频的综合问题：“在终端敲下 `ls` 回车后，操作系统各子系统依次协作了哪些步骤直到像素出现在屏幕上？”
- 运行并扩展集成了**进程轮转调度 + 两级页表地址翻译 + 简单 inode 文件系统**的迷你内核实验模拟器。

**前置知识**：本章是 [操作系统系列](operating-systems-01-boot-protected-mode.md) 的收官全景章，融合了前面第 1–8 章的进程、中断、调度、锁、虚拟内存分页与文件系统全部核心概念。

## 容器的底层真相：Namespace、cgroup v2 与 OverlayFS

虚拟机（VM）依靠 Hypervisor 虚拟出一套完整硬件再跑一个独立的 Guest OS 内核，隔离极强但启动需数秒、内存开销动辄几百 MB。**Linux 容器（Docker / containerd）**则走了一条完全不同的路：**宿主机上依然只有一个 Linux 内核**，容器里的 1 号进程本质上就是宿主机上的一个普通进程（例如 PID 18423），只是内核给它戴上了三副“滤镜”：

### 1. Namespaces（视图隔离：让你以为独占整台机器）

通过 `clone(flags)` 或 `unshare(flags)` 系统调用，内核为进程挂上独立的命名空间指针（存于 `task_struct->nsproxy`）：

| Namespace | 标志位 | 隔离了什么内核全局资源 | 容器内观察现象 |
| --- | --- | --- | --- |
| **PID** | `CLONE_NEWPID` | 进程号空间（可嵌套） | 容器主进程自认 `PID = 1`；宿主机看它是 `18423` |
| **MNT** | `CLONE_NEWNS` | 文件系统挂载点树 | 配合 `pivot_root` 切换根 `/`，看不到宿主机 `/home` |
| **NET** | `CLONE_NEWNET` | 网卡、IP、路由表、端口 | 独立 `eth0`/`lo`（靠 `veth pair` + Bridge 联网） |
| **UTS** | `CLONE_NEWUTS` | 主机名与域名 | `hostname` 可独立修改而不影响宿主机 |
| **IPC** | `CLONE_NEWIPC` | SysV 消息队列与共享内存 | 跨容器不可随意 `shmget` 互通 |
| **USER** | `CLONE_NEWUSER` | UID / GID 映射表 | 容器内是 `root (0)`，宿主机实际是普通用户 `100000` |

### 2. cgroup v2（资源配额：防止单个容器吃光整台机器）

Namespace 解决“**看不见**”，**cgroup（Control Groups）v2** 解决“**用不超**”。它在 `/sys/fs/cgroup/` 下表现为一棵统一层级目录树，向控制器文件写入数值即可直接约束该组下全部进程：

- **CPU 硬限流 `cpu.max`**：写成 `50000 100000` 表示每 `100 ms` 周期最多允许消耗 `50 ms` CPU 时间（即 **0.5 核**），用完即被 CFS 挂起等待下个周期；若写 `cpu.weight`（默认 100），则在竞争时按比例分配权重：

$$
\text{Share}(G_i) = \frac{\text{weight}_i}{\sum_j \text{weight}_j}
$$

举一个直观的配额手算例子：设宿主机有 1 个满载物理核，运行三个容器组 `web`（`cpu.weight = 300`）、`worker`（`cpu.weight = 100`）和 `batch`（`cpu.weight = 100`），总权重为 $500$。当三者同时满载争抢时，它们分别获得 $\frac{300}{500} = 60\%$、$20\%$ 与 $20\%$ 的 CPU 时间；一旦 `web` 空闲无请求，剩余的 `worker` 和 `batch` 则**自动弹性平分 100% 算力**（各 50%），不会像 `cpu.max` 硬限流那样白白浪费闲置算力！这种“闲时借用、忙时保底”正是生产环境混部在线与离线业务的标准配置策略。

- **内存上限 `memory.max` 与 `memory.high`**：例如 `memory.max = 536870912`（`512 MB`）。`memory.high` 是柔性节流线——越线后内核迫使组内进程积极回收自身冷页并适当降速，尽量避免突然死亡；一旦组内匿名页 + 不可回收页 Cache 最终撞穿硬上限 `memory.max`，内核才**仅在该 cgroup 内触发 OOM Killer**，绝不波及宿主机其他容器！
- **进程数炸弹防护 `pids.max`**：限制该容器最多只能 `fork`/`clone` 派生多少个进程与线程，彻底根治单容器内恶意或 Bug 导致的 Fork Bomb（`:(){ :|:& };:`）耗尽宿主机全局进程表槽位。
- **统一层级树约束**：与混乱的 cgroup v1（每个控制器挂一棵独立树，同一进程可能分属不同组导致记账冲突）不同，cgroup v2 强制所有资源控制器共用**唯一一棵树**，并规定“非叶子节点不能同时直接挂载进程和启用子组控制器（No Internal Processes 规则）”，彻底消除了内存回写等异步操作归属不明的记账死角。

### 3. OverlayFS（联合分层文件系统）

若启动 100 个基于 `ubuntu:24.04`（~80 MB）的容器，傻瓜式拷贝镜像要白白耗掉 8 GB 磁盘。**OverlayFS** 利用类似虚拟内存 COW 的思想将多层目录叠加成一个统一的 `merged` 视图：
- **`lowerdir`**：若干只读镜像层，100 个容器**共享同一份物理磁盘与 Page Cache 内存**！
- **`upperdir`**：每个容器独有的极薄可写层（初始为空）。
- **`workdir`**：供内核执行原子 `copy-up` 和 `rename` 的内部工作目录。

读文件时从上到下查找命中即返；一旦要修改 `lowerdir` 里的旧文件，内核触发 **`copy-up`** 把该文件完整拷进 `upperdir` 再修改（注意：首次修改一个 2 GB 的只读层大文件会引发瞬间复制延迟！数据库数据卷务必绕过 OverlayFS 挂载 Volume）；删除 `lowerdir` 文件则是在 `upperdir` 里创建一个字符设备 `0/0` 的 **`whiteout` 遮蔽标记**。

细化一下容器镜像多层合并的三个运行时场景，能帮你迅速排查线上磁盘与性能谜题：
1. **目录合并与 `opaque` 标记**：当容器删掉一个旧目录并在同名位置新建空目录时，OverlayFS 会在 `upperdir` 新目录上设置扩展属性 `trusted.overlay.opaque="y"`，告诉内核停止向 `lowerdir` 继续遍历旧目录项，避免已删文件“死而复生”。
2. **文件级 `copy-up` 的 inode 编号变化**：由于 `copy-up` 会把文件复制进可写层，同一个文件在首次被写入前后其底层 `st_ino` 会短暂变化（Linux 4.13+ 引入 `xino` 元数据选项尝试保持一致性）。
3. **只读打开无需复制，但写打开（`O_RDWR`/`O_WRONLY`）即刻触发**：哪怕程序只 `open("big.db", O_RDWR)` 还没写入一个字节，OverlayFS 也必须在 `open` 阶段就执行整文件 `copy-up`！这就是容器启动慢或可写层暴涨的常见隐形杀手。

```svg
<!-- caption: 图 9-1：现代 Linux 容器三大底层支柱：Namespace 视图隔离、cgroup v2 资源树与 OverlayFS 分层联合挂载 -->
<svg viewBox="0 0 760 248" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="760" height="248" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">容器本质 = 共享宿主内核 + Namespace + cgroup v2 + OverlayFS</text>

  <!-- Panel 1: Namespaces -->
  <rect x="22" y="44" width="224" height="148" rx="8" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="134" y="66" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-ink)">① Namespaces (隔离视图)</text>
  <rect x="38" y="78" width="90" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="83" y="96" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">PID (1 vs 18423)</text>
  <rect x="138" y="78" width="90" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="183" y="96" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">MNT (pivot_root)</text>
  <rect x="38" y="114" width="90" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="83" y="132" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">NET (veth pair)</text>
  <rect x="138" y="114" width="90" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="183" y="132" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">USER (uid map)</text>
  <rect x="38" y="150" width="90" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="83" y="168" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">UTS (hostname)</text>
  <rect x="138" y="150" width="90" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="183" y="168" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">IPC (shm/sem)</text>

  <!-- Panel 2: cgroup v2 -->
  <rect x="268" y="44" width="224" height="148" rx="8" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="380" y="66" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-ink)">② cgroup v2 (资源配额)</text>
  <rect x="290" y="80" width="180" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="380" y="98" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">cpu.max = "50000 100000"</text>
  <rect x="290" y="116" width="180" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="380" y="134" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">memory.max = 512 MB</text>
  <rect x="290" y="152" width="180" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="380" y="170" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">io.max / pids.max = 256</text>

  <!-- Panel 3: OverlayFS -->
  <rect x="514" y="44" width="224" height="148" rx="8" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.4"/>
  <text x="626" y="66" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--svg-ink)">③ OverlayFS (联合挂载)</text>
  <rect x="534" y="78" width="184" height="28" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="626" y="96" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">merged（容器统一根目录视图）</text>
  <rect x="534" y="114" width="184" height="28" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.2"/>
  <text x="626" y="132" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">upperdir（RW 可写 + whiteout）</text>
  <rect x="534" y="150" width="184" height="28" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="626" y="168" text-anchor="middle" font-size="10.5" fill="var(--svg-muted)">lowerdir（RO 共享镜像层）</text>

  <!-- Shared Host Kernel Foundation -->
  <rect x="22" y="204" width="716" height="32" rx="6" fill="var(--svg-surface-alt)" stroke="var(--svg-ink)" stroke-width="1.5"/>
  <text x="380" y="225" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">唯一共享的宿主机 Linux 内核（CFS 调度器 · MMU/TLB/Buddy · VFS/ext4 · 网络协议栈 · 系统调用）</text>
</svg>
```

## 全景串联：从敲下 `ls` 回车到像素上屏

学完 9 章操作系统，我们终于拥有俯瞰全局的 X 光视角！当你在终端里输入 `ls` 并按下回车，底层八大子系统在几毫秒内上演了一场精密交响（如图 9-2）：

1. **硬件中断**：键盘控制器拉高 IRQ（如 PS/2 IRQ1 或 USB 中断），CPU 查 IDT 切换至内核态并调用上半部读出扫描码；经下半部与 `evdev` 译码为 ASCII 字符 `l`, `s`, `\n`，写入伪终端（PTY）主端并唤醒阻塞的 Shell。
2. **进程创建（`fork`）**：Shell 解析出命令 `ls`，调用 `clone()`/`fork()` 创建子进程——内核仅复制页表并标 `R/W=0`（**COW 写时复制**），子进程 `eax=0` 返回。
3. **程序装载（`execve`）**：子进程沿 `PATH` 找到 `/bin/ls`（查 `dentry` 缓存与 inode），调用 `execve` 替换自身虚拟地址空间：解析 ELF64 文件头，用 `mmap` 按需建立 `.text`/`.data`/共享库 `libc.so` 的 VMA，修改 `trapframe` 的 `RIP = e_entry` 后 `iret`/`sysret` 跳入新程序。
4. **缺页与按需加载**：CPU 执行 `/bin/ls` 第一条指令立刻触发 `#PF`！内核分配物理页帧、经块 I/O/DMA 从磁盘把代码页读入 Page Cache 并填入页表，刷新 TLB 后重试指令。
5. **系统调用读目录**：`ls` 通过 `syscall`（`IA32_LSTAR`）调用 `openat(".")` 和 `getdents64()`，穿过 VFS 读取目录项 `dirent`；此时若时间片耗尽，PIT/APIC 时钟中断将驱动 **CFS 红黑树**在多核间调度切换上下文。
6. **并发与终端输出**：`ls` 调 `write(1, ...)` 将结果写入 PTY 从端环形缓冲区（内部受自旋锁/WaitQueue 保护）；终端模拟器（如 GNOME Terminal）被唤醒读出字符串，经字体光栅化写入显存帧缓冲（Framebuffer/GPU），显示器按 60–144 Hz 刷新出你眼前的像素！

```svg
<!-- caption: 图 9-2：在终端敲下 ls 回车到像素上屏的完整操作系统全链路串联图（贯穿本书第 1–9 章全部机制） -->
<svg viewBox="0 0 760 220" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar9" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
    <marker id="ar9g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="220" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">从敲下 `ls` 回车到像素上屏：全系列知识点端到端闭环</text>

  <!-- Row 1: left to right -->
  <rect x="24" y="48" width="150" height="58" rx="7" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.3"/>
  <text x="99" y="70" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">1. 键盘中断 (Ch03)</text>
  <text x="99" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">IRQ1→IDT→环形缓冲→PTY</text>

  <line x1="174" y1="77" x2="206" y2="77" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#ar9)"/>

  <rect x="210" y="48" width="150" height="58" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="285" y="70" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">2. fork + COW (Ch02)</text>
  <text x="285" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Shell 派生子进程，页标只读</text>

  <line x1="360" y1="77" x2="392" y2="77" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#ar9)"/>

  <rect x="396" y="48" width="158" height="58" rx="7" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
  <text x="475" y="70" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">3. execve ELF (Ch01/02)</text>
  <text x="475" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">mmap VMA，改 RIP 跳入口</text>

  <line x1="554" y1="77" x2="586" y2="77" stroke="var(--svg-accent)" stroke-width="1.8" marker-end="url(#ar9)"/>

  <rect x="590" y="48" width="146" height="58" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="663" y="70" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">4. #PF 懒加载 (Ch06/07)</text>
  <text x="663" y="88" text-anchor="middle" font-size="10" fill="var(--svg-muted)">Buddy 分配页，DMA 读代码</text>

  <!-- Connector down -->
  <path d="M 663 106 L 663 128 L 663 136" fill="none" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#ar9g)"/>

  <!-- Row 2: right to left -->
  <rect x="590" y="140" width="146" height="58" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
  <text x="663" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">5. VFS / ext4 (Ch08)</text>
  <text x="663" y="180" text-anchor="middle" font-size="10" fill="var(--svg-muted)">getdents64 查 dentry/inode</text>

  <line x1="590" y1="169" x2="558" y2="169" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#ar9g)"/>

  <rect x="396" y="140" width="158" height="58" rx="7" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
  <text x="475" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">6. CFS + 锁 (Ch04/05)</text>
  <text x="475" y="180" text-anchor="middle" font-size="10" fill="var(--svg-muted)">vruntime 调度，自旋锁护缓冲</text>

  <line x1="396" y1="169" x2="364" y2="169" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#ar9g)"/>

  <rect x="210" y="140" width="150" height="58" rx="7" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.3"/>
  <text x="285" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">7. write→PTY (Ch03)</text>
  <text x="285" y="180" text-anchor="middle" font-size="10" fill="var(--svg-muted)">syscall 写从端唤醒终端</text>

  <line x1="210" y1="169" x2="178" y2="169" stroke="var(--svg-green)" stroke-width="1.8" marker-end="url(#ar9g)"/>

  <rect x="24" y="140" width="150" height="58" rx="7" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.8"/>
  <text x="99" y="162" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--svg-ink)">8. 渲染像素上屏</text>
  <text x="99" y="180" text-anchor="middle" font-size="10" fill="var(--svg-muted)">字形光栅化→GPU Framebuffer</text>
</svg>
```

### 对照 32 位教学内核全景图（`os-tutorial` 第 14 章）

我们在本系列参考的 32 位自制内核中，所有抽象都已经落在了精确的物理/虚拟地址、中断向量与系统调用号上。下表把整个教学内核的 ABI 契约汇总在一处，方便你与真实 Linux x86-64 一一对照：

| 编号 | 系统调用 | 参数寄存器（`ebx, ecx, edx`） | 返回值（`eax`） | 背后协作的核心子系统 |
| --- | --- | --- | --- | --- |
| `1` | `write` | `fd, buf, len` | 写入字节数 | VFS/Console/COM1 + 用户指针检查 |
| `2` | `fork` | — | 父=`child_pid`，子=`0` | 独立页目录拷贝 + 栈帧预埋 `eax=0` |
| `3` | `exit` | `code` | 不返回 | 释放用户页 + 状态置 `ZOMBIE` 唤醒父 |
| `4` | `wait` | `&code` | 已回收子 PID | 阻塞等待子 `ZOMBIE` 并清槽位 |
| `5` | `exec` | `name` | 成功不返 / 失败 `-1` | 解析 ELF `PT_LOAD` 映射 + 改 `eip` |
| `6` | `read` | `fd, buf, len` | 读入字节数 | 键盘环形缓冲 / 文件块读取 |
| `7–9` | `open/close/ls` | `name` / `fd` / — | `fd` / `0` | 磁盘 `inode` + `dirent` 目录表 |
| `10–11` | `getpid/sleep` | — / `ticks` | `pid` / `0` | PCB 标识 + PIT 时钟节拍阻塞唤醒 |

同时记住它的四段关键地址地图：`0x00100000` 内核镜像 → `0x00130000 (_end)` 起的 `kalloc` 空闲页池 → `0x01000000` 用户 ELF 加载区 → `0x20000000` 用户栈 → `0xFF800000 + i*0x8000` 每进程内核栈虚拟槽；中断向量 `0–31` 异常、`32` PIT 时钟（100 Hz）、`33` 键盘、`128 (0x80)` 系统调用。

### 动手实操：不用 Docker，徒手用 Linux 原语搭一个容器！

为了亲眼证实“容器就是受限进程”，在任意 Linux 终端上无需安装 Docker，仅靠 `unshare` 与 cgroup v2 目录文件就能在 5 行命令里创建出拥有独立 PID、主机名与文件系统挂载树的微容器：

```bash
# 1. 创建隔离的 PID / MNT / UTS / IPC Namespace 并运行新 Shell
sudo unshare --pid --fork --mount --uts --ipc --mount-proc bash
# 2. 在“容器”内验证：自己就是 PID 1，改主机名不影响宿主机！
echo "My PID=$$"          # 输出 My PID=1
hostname mini-container
# 3. 限制整个 cgroup v2 组的内存上限为 64 MB 与 0.5 核 CPU（宿主机终端执行）
sudo mkdir -p /sys/fs/cgroup/demo
echo "50000 100000" | sudo tee /sys/fs/cgroup/demo/cpu.max
echo "67108864"     | sudo tee /sys/fs/cgroup/demo/memory.max
```

此外，**容器网络与纵深防御**也完全基于传统 OS 积木：`veth pair`（成对虚拟网线）一头塞进容器 `NET Namespace` 当作 `eth0`，另一头挂在宿主机网桥 `docker0` 上并配合内核 `iptables/nftables` 做 NAT 端口映射；生产环境为了弥补“共享内核攻击面较大”的短板，还会叠加 **Capabilities 降权**（剥离 `CAP_SYS_ADMIN` 等危险特权）、**Seccomp-BPF 系统调用白名单**（只放行几十个必要调用，拦住高危内核接口），乃至像 AWS Lambda 使用的 **MicroVM（Firecracker / Kata Containers）**——用极简 KVM 硬件虚拟化给每个不可信租户补上独立内核边界。

### 跨层学习路线：接下来还能往哪深挖？

完成这 9 章内核与系统全景串联后，你已经能无缝阅读三本殿堂级源码与教材：其一是 MIT **xv6**（约 6,000 行干净 ANSI C，几乎每一处锁、页表与日志都在本系列里建立了心智模型）；其二是 **OSTEP**（*Operating Systems: Three Easy Pieces*，将虚拟化、并发与持久化讲得透彻淋漓）；其三是实际动手改写本机 **`E:\Project\os-tutorial\`** 的 32 位内核实验，例如挑战把第 9 章逐页拷贝的 `fork` 升级为带引用计数的 COW、把单层 `ata_read_sector` 改造成中断驱动 DMA，或在 `mini_fs` 里加上一级间接指针块突破 `6 KB` 文件大小上限！

## 综合实验：Python 迷你操作系统全景模拟器

下面这段自包含的 Python 程序把全系列最核心的三块硬件与内核逻辑融为一体：**① 32 位两级页表 + `#PF` 懒分配、② 极简 `inode` + 目录项文件系统、③ 时钟时间片轮转（RR）多进程调度**。你可以亲手运行它，观察进程 A 和进程 B 各自用**相同虚拟地址 `0x01000000`** 读写独立物理页并访问共享磁盘文件的完整过程！

```python
# mini_os_integrated.py —— 综合实验：两级页表 + inode 文件系统 + RR 调度器
from collections import deque

PAGE_SIZE = 4096

class PhysMem:
    """物理页帧池（模拟 kalloc，按帧号分配 4 KB 清零页）"""
    def __init__(self, nframes=16):
        self.free = deque(range(nframes))
        self.ram = {i: bytearray(PAGE_SIZE) for i in range(nframes)}

    def kalloc(self):
        if not self.free:
            raise MemoryError("OOM: no free physical frame!")
        pfn = self.free.popleft()
        self.ram[pfn][:] = b"\x00" * PAGE_SIZE
        return pfn

class TwoLevelMMU:
    """x86-32 两级页表：10 位 PDX | 10 位 PTX | 12 位 Offset"""
    def __init__(self, pmem):
        self.pmem = pmem

    def split(self, vaddr):
        return (vaddr >> 22) & 0x3FF, (vaddr >> 12) & 0x3FF, vaddr & 0xFFF

    def map_page(self, pgdir, vaddr, pfn):
        pdx, ptx, _ = self.split(vaddr)
        pgdir.setdefault(pdx, {})[ptx] = pfn

    def translate_or_fault(self, proc, vaddr):
        pdx, ptx, off = self.split(vaddr)
        pt = proc.pgdir.get(pdx)
        if pt is None or ptx not in pt:
            # 模拟 #PF 按需分配物理页帧（Demand Paging）
            pfn = self.pmem.kalloc()
            self.map_page(proc.pgdir, vaddr, pfn)
            print(f"  [#PF] pid={proc.pid} va=0x{vaddr:08x} -> alloc pfn={pfn} (pdx={pdx},ptx={ptx})")
            return pfn, off
        return pt[ptx], off

    def write_bytes(self, proc, vaddr, data):
        pfn, off = self.translate_or_fault(proc, vaddr)
        self.pmem.ram[pfn][off:off + len(data)] = data

    def read_bytes(self, proc, vaddr, n):
        pfn, off = self.translate_or_fault(proc, vaddr)
        return bytes(self.pmem.ram[pfn][off:off + n])

class MiniFS:
    """极简 inode 文件系统：根目录 dentry + inode 数据块"""
    def __init__(self):
        self.next_inum = 1
        self.inodes = {}      # inum -> {"data": bytearray}
        self.root_dir = {}    # name -> inum

    def write_file(self, name, payload):
        inum = self.root_dir.get(name)
        if inum is None:
            inum = self.next_inum
            self.next_inum += 1
            self.root_dir[name] = inum
            self.inodes[inum] = {"data": bytearray()}
        self.inodes[inum]["data"] = bytearray(payload)
        return inum

    def read_file(self, name):
        inum = self.root_dir[name]
        return bytes(self.inodes[inum]["data"])

class PCB:
    def __init__(self, pid, name, steps):
        self.pid = pid
        self.name = name
        self.pgdir = {}          # 每进程独立页目录（CR3）
        self.steps = deque(steps) # 微指令队列（模拟用户态代码流）

def main():
    pmem = PhysMem(nframes=8)
    mmu = TwoLevelMMU(pmem)
    fs = MiniFS()
    fs.write_file("banner.txt", b"Hello MiniOS!")

    # 两个进程刻意读写**完全相同的虚拟地址 0x01000000**，验证地址空间隔离！
    p1 = PCB(1, "procA", [
        ("write_va", 0x01000000, b"ALPHA"),
        ("read_fs",  "banner.txt"),
        ("read_va",  0x01000000, 5),
    ])
    p2 = PCB(2, "procB", [
        ("write_va", 0x01000000, b"BETA!"),
        ("read_va",  0x01000000, 5),
        ("write_fs", "log.txt", b"done_by_B"),
    ])

    runq = deque([p1, p2])
    tick = 0
    print("=== MiniOS Booted (quantum=1 tick) ===")
    while runq:
        cur = runq.popleft()
        op = cur.steps.popleft()
        tick += 1
        print(f"[tick={tick}] sched -> {cur.name} (pid={cur.pid}) op={op[0]}")
        if op[0] == "write_va":
            mmu.write_bytes(cur, op[1], op[2])
        elif op[0] == "read_va":
            val = mmu.read_bytes(cur, op[1], op[2])
            print(f"  [MEM] {cur.name} read 0x{op[1]:08x} -> {val!r}")
        elif op[0] == "read_fs":
            print(f"  [FS ] {cur.name} read '{op[1]}' -> {fs.read_file(op[1])!r}")
        elif op[0] == "write_fs":
            inum = fs.write_file(op[1], op[2])
            print(f"  [FS ] {cur.name} wrote '{op[1]}' (inode={inum})")
        if cur.steps:
            runq.append(cur)

    print(f"=== All done | root_dir={fs.root_dir} | free_frames={len(pmem.free)} ===")

if __name__ == "__main__":
    main()
```

预期输出：

```text
=== MiniOS Booted (quantum=1 tick) ===
[tick=1] sched -> procA (pid=1) op=write_va
  [#PF] pid=1 va=0x01000000 -> alloc pfn=0 (pdx=4,ptx=0)
[tick=2] sched -> procB (pid=2) op=write_va
  [#PF] pid=2 va=0x01000000 -> alloc pfn=1 (pdx=4,ptx=0)
[tick=3] sched -> procA (pid=1) op=read_fs
  [FS ] procA read 'banner.txt' -> b'Hello MiniOS!'
[tick=4] sched -> procB (pid=2) op=read_va
  [MEM] procB read 0x01000000 -> b'BETA!'
[tick=5] sched -> procA (pid=1) op=read_va
  [MEM] procA read 0x01000000 -> b'ALPHA'
[tick=6] sched -> procB (pid=2) op=write_fs
  [FS ] procB wrote 'log.txt' (inode=2)
=== All done | root_dir={'banner.txt': 1, 'log.txt': 2} | free_frames=6 ===
```

注意 `[tick=4]` 和 `[tick=5]`：`procA` 与 `procB` 访问的是完全相同的虚拟地址 `0x01000000`（`pdx=4, ptx=0`），却经各自独立页目录分别落入 `pfn=0` 和 `pfn=1`，互不干扰地读回了 `b'ALPHA'` 和 `b'BETA!'`——整个现代操作系统的灵魂浓缩在这短短几行输出之中。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 容器内运行 `top` 或 JVM `-XX:MaxRAMPercentage`，却误按宿主机 `128 GB` 分配内存并被秒杀 | 旧版工具只读 `/proc/meminfo`（未虚拟化），忽视了 cgroup 限额 | 升级现代运行时以识别 `/sys/fs/cgroup/memory.max`，或安装 `lxcfs` 挂接虚拟 `/proc` |
| 容器里第一次修改某大日志/模型文件时突然卡顿数秒，磁盘飙高 | OverlayFS 触发 **`copy-up`**，把 `lowerdir` 整文件拷贝进 `upperdir` | 将高频写数据目录通过 Bind Mount / Volume 直接挂在宿主原生 ext4/XFS 上 |
| 以为 `PID 1` 在容器内也能像宿主机 `systemd` 一样自动回收孤儿进程，结果僵尸进程暴涨 | 容器主进程若是普通 Python/Node/Java 应用，**并不自带 `wait()` 循环** | 使用 `tini` 或 `docker run --init` 担任容器 `PID 1` 专门负责收尸与信号转发 |
| 宿主机内核出现提权漏洞时，多个容器同时沦陷 | 所有容器**共享同一份宿主机内核**，没有独立 Guest 内核边界 | 强多租户场景叠加 User Namespace 非特权映射、Seccomp 白名单或微虚机（Firecracker/Kata） |

## 本章小结

回望整个 9 章操作系统教程，我们沿着真实硬件与代码的脉络走完了一条完整的闭环：从上电复位、Multiboot 契约与 GDT 接管（第 1 章），到进程双栈、`ctx_switch` 与 `fork`/`exec`（第 2 章），到 IDT 门、PIC/PIT 与 `syscall`/`sysret`（第 3 章），再到 MLFQ 与 Linux CFS 红黑树调度（第 4 章）、原子指令/锁/死锁（第 5 章）、Buddy/Slab/多级页表/TLB（第 6 章）、页面置换/双链表 LRU/`mmap`/OOM（第 7 章）、磁盘 ext4/inode/Journaling/零拷贝 `sendfile`（第 8 章），最后在容器三支柱（Namespace / cgroup v2 / OverlayFS）与 `ls` 全链路串联中收官。

读完原理的最好检验方式是**动手修改并跑起来**：你可以从 `mini_os_integrated.py` 出发，给它加上 `fork` COW 引用计数与 `Clock` 页面置换，或者在 QEMU 里对照参考代码逐章点亮自己的 32 位内核。

## 动手练习与思考题

1. **cgroup v2 CPU 限流计算**：某容器的 `cpu.max` 配置为 `25000 100000`（单位微秒），宿主机为 8 核机器。请问该容器最多能持续跑满多少核的算力？如果在某 100 ms 窗口内它启动了 4 个满载线程，大约多少毫秒后会被内核节流（Throttle）？

<details>
<summary>参考答案与解题思路</summary>

限流额度为每周期 `100,000 μs`（100 ms）内所有线程合计最多消耗 `25,000 μs`（25 ms）CPU 时间，即等价于 **`0.25` 核**（无论宿主机有 8 核还是 64 核）。

若 4 个线程同时在 4 个物理核上并行满载跑，只需：

$$
\frac{25\text{ ms}}{4} = \mathbf{6.25\text{ ms}}
$$

就会把整个 100 ms 周期的配额彻底烧光！随后这 4 个线程都会被强制冻结休眠约 `93.75 ms`，造成典型的高尾延迟（Tail Latency）毛刺——这就是线上微服务给低配容器开太多工作线程后 P99 突然飙升的常见根源。

</details>

2. **OverlayFS 磁盘开销与 `copy-up` 分析**：假设基础镜像 `lowerdir` 里有一个 `100 MB` 的配置文件包 `data.bin`。启动 5 个容器：其中 4 个只读它，第 5 个仅向该文件末尾追加了 `1` 个字节。忽略元数据，这 5 个容器在宿主磁盘上为 `data.bin` 总共占用了多少 MB？

<details>
<summary>参考答案与解题思路</summary>

- 前 4 个只读容器**零额外复制**，共享 `lowerdir` 里的唯一一份 `100 MB`。
- 第 5 个容器触发 **文件级 `copy-up`**（注意：OverlayFS 是文件级而非块级 COW！），即使只改了 1 字节，内核也会把整个 `100 MB` 拷贝到第 5 个容器的 `upperdir` 再追加 1 字节。

因此总磁盘占用约为 **`200 MB`**（基础镜像 `100 MB` + 第 5 容器 `upperdir` 副本 `100 MB`）。

</details>

3. **为什么容器内的 `PID 1` 不能轻易被 `kill -9 1` 杀死？** 假设你在 Linux 宿主机和容器内分别执行 `kill -9 1`，会发生什么？为什么按 `Ctrl+C` 有时候停不掉 `Dockerfile` 用 shell/exec 模式误配的进程？

<details>
<summary>参考答案与解题思路</summary>

Linux 内核对每个 PID Namespace 里的 **`PID 1` 赋予了特殊信号保护规则**：内核会屏蔽掉所有**未显式注册处理函数**的默认终止信号（包括 `SIGTERM` 15、`SIGINT` 2），且从**同一 PID Namespace 内**发出的 `SIGKILL` (9) 也无法杀死 `PID 1`！（但从**宿主机外层 Namespace** 向容器主进程的宿主 PID 如 `18423` 发 `SIGKILL` 可以瞬间强制终止它。）

因此若容器内的 `PID 1` 是普通应用且没有捕获 `SIGTERM`，执行 `docker stop` 时它直接无视 `SIGTERM`，直到苦等 10 秒超时才被宿主机强杀。

</details>

4. **全链路扩展编程思考**：在本章 `mini_os_integrated.py` 中，如果 `procA` 想执行 `fork()` 派生 `procC` 并实现写时复制（COW），你需要给 `PhysMem`、`TwoLevelMMU` 与 `PCB` 增加哪三个最小数据结构或字段？

<details>
<summary>参考答案与解题思路</summary>

只需增加三处极小改动即可升级出完整 COW：
1. **`PhysMem.refcnt` 字典**：记录每个物理页帧 `pfn` 的引用计数（`kalloc` 时设为 `1`，`fork` 共享时 `refcnt[pfn] += 1`）。
2. **页表项改为 `(pfn, writable)` 元组**：在 `fork` 时浅拷贝父进程 `pgdir` 并把双方原本可写页全改成 `writable=False`（对应硬件 `R/W = 0`）。
3. **`write_bytes()` 检测到 `writable == False` 时触发 COW 分支**：若 `refcnt[pfn] > 1`，新分配 `new_pfn`、拷贝 4 KB 字节、将当前进程 PTE 更新为 `(new_pfn, True)` 并令 `refcnt[pfn] -= 1`；若 `refcnt[pfn] == 1`，直接原页恢复 `writable=True`（零拷贝）。

</details>
