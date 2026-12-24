---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 9
series_title: 操作系统
tags: [操作系统, 容器原理, 内核实验]
title: 操作系统 09 · 现代 OS 隔离与全景串联：Namespace/Cgroup 与迷你内核实验
summary: 拆解 Namespace、cgroup v2 与 OverlayFS 如何用共享内核拼出容器，串起 ls 到像素上屏的全链路；附容器排错命令、全链路面试题，以及可运行的 miniOS 与容器实验项目。
---

## 本章目标与前置知识

这是整个操作系统系列的收官章。前面 8 章我们把进程、中断、调度、锁、页表、缺页、文件系统、磁盘 I/O 一块块拆开看；这一章要把它们重新组装起来：先看现代容器如何用 Namespace、cgroup v2、OverlayFS 三件套"不装虚拟机也能隔离"，再走一遍"敲下 `ls` 回车到像素上屏"的全链路，最后把页表、COW、inode 文件系统和调度器装进一个可运行、可测试的迷你 OS 项目里。

阅读并完成本章练习后，你应当能够：

- 解释容器并非"轻量级虚拟机"，而是**共享同一个宿主内核**、依靠 **Namespace（视图隔离）+ cgroup v2（资源配额）+ OverlayFS（分层镜像）** 三项 OS 机制组合而成的受限进程，并能说出它与 VM 的边界。
- 说清 PID/MNT/NET/USER/UTS/IPC 六大 Namespace 的隔离对象，读懂 cgroup v2 的 `cpu.max`、`memory.max`、`memory.events`、`pids.max`，解释限流、节流与 OOM 的作用范围。
- 画出 OverlayFS 的 `lowerdir`/`upperdir`/`merged` 三层结构，解释 `copy-up`、`whiteout`、`opaque` 的语义与性能代价。
- 串联并讲透全系列最高频的综合问题："在终端敲下 `ls` 回车后，操作系统各子系统依次协作了哪些步骤直到像素出现在屏幕上？"
- 能运行、修改并通过测试一个集成了**两级页表 + 按需分页 + COW + inode 硬链接 + RR 调度**的迷你 OS 项目，并用 `unshare`/cgroup/OverlayFS 亲手复刻容器边界。
- 面试时能答容器 vs VM、Namespace、cgroup、OverlayFS、PID 1、容器 OOM 与全链路问题。

**前置知识**：本章是 [操作系统系列](operating-systems-01-boot-protected-mode.md) 的收官全景章，融合了前面第 1–8 章的进程、中断、调度、锁、虚拟内存分页与文件系统全部核心概念。

## 程序员视角：这章用在哪

**云原生与后端：你每天敲的 `docker`、`kubectl`、`systemd-run` 背后就是这三件套。** 线上 Pod 突然 `OOMKilled`，但节点内存还剩很多——限制来自 cgroup，不是宿主机；服务 CPU 没跑满但 P99 飙升——可能是 `cpu.max` 触发了 CPU throttling，要看 `cpu.stat` 的 `nr_throttled`；容器里第一次改大文件卡了几秒——OverlayFS 在整文件 `copy-up`；容器 `PID 1` 是普通 Java/Python 进程，退出后留下一堆僵尸——因为 PID 1 没有 `wait()` 循环，需要 `tini` 或 `--init`。Docker/containerd/runc 负责调 `clone` 建 Namespace、写 cgroup、`pivot_root` 切根、`exec` 启动进程；Kubernetes 则把这些能力包装成 Pod、requests/limits 和 QoS。理解这一章，你才能读懂 `docker inspect`、`kubectl describe` 和 `/sys/fs/cgroup` 里的数字。

**AI、数据、音视频与边缘：容器是模型训练和媒体处理最常见的运行环境。** PyTorch `DataLoader` 的共享内存不够会报 `Bus error` 或 `DataLoader worker killed`，需要调 `--shm-size`；Jupyter/训练任务的容器内存限额没留余量，会在数据加载或 checkpoint 时被 cgroup OOM；大模型权重如果打在镜像层里，每次拉取都要传几十 GB，通常挂载 Volume 或对象存储；GPU 容器还额外挂载设备与驱动，但 Namespace 和 cgroup 仍是资源隔离的基础。边缘设备上用容器部署服务时，镜像体积、只读根文件系统、掉电后的可写层（OverlayFS）和资源限额同样重要。更强调隔离的多租户场景会用微虚机（Firecracker/Kata）或用户态内核（gVisor）补上"独立内核"的边界。

**全链路、排错与面试：`ls` 那道题是检验系统功底的试金石。** 面试官问"敲下 `ls` 回车后发生了什么"，不是要你背源码，而是看你能不能按"中断 → 进程创建 → exec 装载 → 缺页 → VFS → 调度/输出 → 渲染"分层讲清，并在每一层说清依赖了前 8 章的哪个机制。排查线上问题时同理：用 `strace -f` 看系统调用、用 `perf trace`/`bpftrace` 看内核事件、用 `lsns` 看 Namespace、用 `docker inspect` 和 cgroup 文件看限额与 OOM；能把"现象"落到"哪一层、哪个文件、哪条内核路径"，比会背概念值钱得多。

这几类问题，本章能直接帮你：

- 看到 `OOMKilled`、CPU 限流、容器卡顿、磁盘写满时，知道该看 cgroup 的哪个文件、`docker`/`kubectl` 的哪个字段。
- 能解释容器里 `free`/`top`/`nproc` 显示宿主机资源的原因，并知道运行时和工具链如何适配。
- 能设计"哪些目录必须挂 Volume、哪些写操作要避开 OverlayFS、PID 1 该用什么"。
- 能独立拆解并复现一个迷你 OS，把页表、COW、inode、RR 调度从"看过"变成"跑过、改过、测过"。
- 面试时把容器三件套、ls 全链路、共享内核安全边界串成有层次的回答，并能主动补充版本与适用条件。

**哪些细节可以先跳过**：cgroup v1 的历史与兼容层、内核 `nsproxy`/`cgroup` 源码、runc 的完整启动流程、Seccomp-BPF 策略编写、MicroVM 和 gVisor 的内部实现、以及 Kubernetes 调度器细节。知道"它们解决什么问题、什么时候会出问题、用什么命令观察"就够了；要做平台或安全，再按需深入。

## 容器的底层真相：Namespace、cgroup v2 与 OverlayFS

虚拟机（VM）依靠 Hypervisor 虚拟出一套完整硬件再跑一个独立的 Guest OS 内核，隔离极强但启动需数秒、内存开销动辄几百 MB。**Linux 容器（Docker / containerd）**则走了一条完全不同的路：**宿主机上依然只有一个 Linux 内核**，容器里的 1 号进程本质上就是宿主机上的一个普通进程（例如 PID 18423），只是内核给它戴上了三副"滤镜"：Namespace 决定它"看得见什么"，cgroup 决定它"能用多少"，OverlayFS 决定它"文件系统长什么样"。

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

排查时可以用 `lsns` 列出某个进程所属的 Namespace，或看 `/proc/<pid>/ns/` 下的符号链接；`NSpid` 字段（`/proc/<pid>/status`）能显示同一进程在各级 PID Namespace 里的编号，这也是"为什么容器里 PID 1、宿主机里是另一个号"的直接证据。注意 Namespace 是**视图**隔离，不是资源隔离：容器能用多少 CPU/内存，归 cgroup 管。

### 2. cgroup v2（资源配额：防止单个容器吃光整台机器）

Namespace 解决"**看不见**"，**cgroup（Control Groups）v2** 解决"**用不超**"。它在 `/sys/fs/cgroup/` 下表现为一棵统一层级目录树，向控制器文件写入数值即可直接约束该组下全部进程：

- **CPU 硬限流 `cpu.max`**：写成 `50000 100000` 表示每 `100 ms` 周期最多允许消耗 `50 ms` CPU 时间（即 **0.5 核**），用完即被 CFS 挂起等待下个周期；若写 `cpu.weight`（默认 100），则在竞争时按比例分配权重：

<details>
<summary>数学推导（可选看）：cpu.weight 的份额公式与混部示例</summary>

设组 $i$ 的权重为 $w_i$，同一父组下所有竞争 CPU 的子组权重之和为 $\sum_j w_j$，则高负载竞争时组 $i$ 可分到的 CPU 份额近似为：

$$
\text{share}(G_i) = \frac{w_i}{\sum_j w_j}
$$

例：宿主机 1 个满载物理核，`web` 权重 300、`worker` 权重 100、`batch` 权重 100，总权重 500。三者同时满载时分别获得 $300/500 = 60\%$、$100/500 = 20\%$、$100/500 = 20\%$；一旦 `web` 空闲，`worker` 和 `batch` 会自动平分剩余算力（各 50%），而不是像 `cpu.max` 那样把空闲额度浪费掉。

`cpu.max` 是"上限"，`cpu.weight` 是"竞争时的相对份额"：前者适合硬性 SLA 和防超卖，后者适合混部时"闲时借用、忙时保底"。两者可以同时使用。注意 `cpu.weight` 只在**有竞争**时按比例分配，空闲时不会人为限制。

</details>

- **内存上限 `memory.max` 与 `memory.high`**：例如 `memory.max = 536870912`（`512 MB`）。`memory.high` 是柔性节流线——越线后内核迫使组内进程积极回收自身冷页并适当降速，尽量避免突然死亡；一旦组内匿名页 + 不可回收页 Cache 最终撞穿硬上限 `memory.max`，内核才**仅在该 cgroup 内触发 OOM Killer**，绝不波及宿主机其他容器！注意 `memory.current` 同时包含匿名页和 Page Cache，所以"容器内存看起来满了"不一定是泄漏，要看 `memory.stat` 里的 `anon`/`file`/`slab` 以及 `memory.events` 里的 `high`/`max`/`oom_kill` 计数。
- **进程数炸弹防护 `pids.max`**：限制该容器最多只能 `fork`/`clone` 派生多少个进程与线程，彻底根治单容器内恶意或 Bug 导致的 Fork Bomb（`:(){ :|:& };:`）耗尽宿主机全局进程表槽位。
- **统一层级树约束**：与混乱的 cgroup v1（每个控制器挂一棵独立树，同一进程可能分属不同组导致记账冲突）不同，cgroup v2 强制所有资源控制器共用**唯一一棵树**，并规定"非叶子节点不能同时直接挂载进程和启用子组控制器（No Internal Processes 规则）"，彻底消除了内存回写等异步操作归属不明的记账死角。

工程上还要分清 `memory.max` 与"宿主机 OOM"：cgroup 内 OOM 只杀该组进程，`memory.events` 的 `oom_kill` 会增加，宿主机可能看起来"内存还很多"；宿主机全局 OOM 则会按 `oom_badness`（第 7 章）在整机范围挑进程。Kubernetes 的 `OOMKilled` 通常就是前者。

### 3. OverlayFS（联合分层文件系统）

若启动 100 个基于 `ubuntu:24.04`（~80 MB）的容器，傻瓜式拷贝镜像要白白耗掉 8 GB 磁盘。**OverlayFS** 利用类似虚拟内存 COW 的思想将多层目录叠加成一个统一的 `merged` 视图：

- **`lowerdir`**：若干只读镜像层，100 个容器**共享同一份物理磁盘与 Page Cache 内存**！
- **`upperdir`**：每个容器独有的极薄可写层（初始为空）。
- **`workdir`**：供内核执行原子 `copy-up` 和 `rename` 的内部工作目录。

读文件时从上到下查找命中即返；一旦要修改 `lowerdir` 里的旧文件，内核触发 **`copy-up`** 把该文件完整拷进 `upperdir` 再修改（注意：首次修改一个 2 GB 的只读层大文件会引发瞬间复制延迟！数据库数据卷务必绕过 OverlayFS 挂载 Volume）；删除 `lowerdir` 文件则是在 `upperdir` 里创建一个字符设备 `0/0` 的 **`whiteout` 遮蔽标记**。

细化一下容器镜像多层合并的三个运行时场景，能帮你迅速排查线上磁盘与性能谜题：

1. **目录合并与 `opaque` 标记**：当容器删掉一个旧目录并在同名位置新建空目录时，OverlayFS 会在 `upperdir` 新目录上设置扩展属性 `trusted.overlay.opaque="y"`，告诉内核停止向 `lowerdir` 继续遍历旧目录项，避免已删文件"死而复生"。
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

> **面试怎么答**：按"中断 → 进程创建 → 装载 → 缺页 → VFS → 调度/输出 → 渲染"七段说，每段先给结论再补一个本章/前几章的关键机制（比如第 2 段提 COW，第 4 段提按需分页，第 5 段提 dentry/inode 缓存）。不要一上来背内核函数名；如果面试官继续追问，再展开到 `clone`、`execve`、`#PF`、`getdents64`、`write` 这些系统调用或内核路径。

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

同时记住它的四段关键地址地图：`0x00100000` 内核镜像 → `0x00130000 (_end)` 起的 `kalloc` 空闲页池 → `0x01000000` 用户 ELF 加载区 → `0x20000000` 用户栈 → `0xFF800000 + i*0x8000` 每进程内核栈虚拟槽；中断向量 `0–31` 异常、`32` PIT 时钟（100 Hz）、`33` 键盘、`128 (0x80)` 系统调用。这组地址和编号不必死记，但要知道"每个进程独立页目录、内核栈按虚拟槽隔离、系统调用走 `0x80` 软中断"这些设计在真实 Linux 上对应什么。

### 动手实操：不用 Docker，徒手用 Linux 原语搭一个容器！

为了亲眼证实"容器就是受限进程"，在任意 Linux 终端上无需安装 Docker，仅靠 `unshare` 与 cgroup v2 目录文件就能在几行命令里创建出拥有独立 PID、主机名与文件系统挂载树的微容器：

```bash
# 1) 创建隔离的 PID / MNT / UTS / IPC Namespace 并运行新 Shell（需要 root 或用户命名空间权限）
sudo unshare --pid --fork --mount --uts --ipc --mount-proc bash
# 2) 在“容器”内验证：自己就是 PID 1，改主机名不影响宿主机！
echo "My PID=$$"          # 输出 My PID=1
hostname mini-container
# 3) 回到宿主机终端，限制 cgroup v2 组的内存上限为 64 MB 与 0.5 核 CPU
#    需要 cgroup v2 且以 root 操作；先确认父层已启用 cpu/memory 控制器
cat /sys/fs/cgroup/cgroup.controllers              # 应包含 cpu memory pids
echo "+cpu +memory" | sudo tee /sys/fs/cgroup/cgroup.subtree_control
sudo mkdir -p /sys/fs/cgroup/demo
echo "50000 100000" | sudo tee /sys/fs/cgroup/demo/cpu.max
echo "67108864"     | sudo tee /sys/fs/cgroup/demo/memory.max
```

> **注意事项**：`unshare --pid` 必须配 `--fork`（否则当前 shell 不是新 PID 命名空间的成员）；`--mount-proc` 会自动挂载新的 `/proc`，需要 `--mount` 或 `--mount-proc` 隐含的挂载命名空间；如果提示 `Operation not permitted`，通常是因为当前用户没有 `CAP_SYS_ADMIN`（比如在无特权容器里）。cgroup 部分若写 `cgroup.subtree_control` 失败，可能是发行版布局或已由 systemd 接管；用 `systemd-run --user --scope -p MemoryMax=64M -p CPUQuota=50% bash` 可以更省事地达到类似效果（取决于 systemd 版本与用户委托配置）。更完整的可重复实验见本章后面的 `container_lab.sh`。

### 容器网络与纵深防御

此外，**容器网络与纵深防御**也完全基于传统 OS 积木：`veth pair`（成对虚拟网线）一头塞进容器 `NET Namespace` 当作 `eth0`，另一头挂在宿主机网桥 `docker0` 上并配合内核 `iptables/nftables` 做 NAT 端口映射；生产环境为了弥补"共享内核攻击面较大"的短板，还会叠加 **Capabilities 降权**（剥离 `CAP_SYS_ADMIN` 等危险特权）、**Seccomp-BPF 系统调用白名单**（只放行几十个必要调用，拦住高危内核接口），乃至像 AWS Lambda 使用的 **MicroVM（Firecracker / Kata Containers）**——用极简 KVM 硬件虚拟化给每个不可信租户补上独立内核边界。这些手段和 Namespace/cgroup 是叠加关系，不是替代关系：Namespace 管"看见什么"，cgroup 管"用多少"，Capabilities/Seccomp 管"能做什么"，MicroVM 管"内核边界"。

### 跨层学习路线：接下来还能往哪深挖？

完成这 9 章内核与系统全景串联后，你已经能无缝阅读三本殿堂级源码与教材：其一是 MIT **xv6**（约 6,000 行干净 ANSI C，几乎每一处锁、页表与日志都在本系列里建立了心智模型）；其二是 **OSTEP**（*Operating Systems: Three Easy Pieces*，将虚拟化、并发与持久化讲得透彻淋漓）；其三是实际动手改写本系列参考的 32 位教学内核 `os-tutorial`，例如挑战把第 9 章逐页拷贝的 `fork` 升级为带引用计数的 COW、把单层 `ata_read_sector` 改造成中断驱动 DMA，或在 `mini_fs` 里加上一级间接指针块突破 `6 KB` 文件大小上限！如果想看真实 Linux，可以从 `mm/`（页表、回收、OOM）、`fs/`（VFS、ext4、OverlayFS）、`kernel/sched/`（CFS/EEVDF）和 `kernel/cgroup/` 入手，配合 `bpftrace`/`perf` 观察运行时行为；不要一开始就通读源码，先带着本章的问题去定位函数。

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

这个基线实现为了易读，故意省略了两件事：`fork` 是"逐页拷贝"而不是 COW，文件系统也没有 `nlink`/硬链接；下一节的**项目实战**会把它升级成带引用计数 COW、硬链接和验收测试的 `minios.py`，并补上容器实验脚本。

## 面试高频与速查

- **Q：容器和虚拟机的本质区别？** A：VM 由 Hypervisor 虚拟硬件、每个 VM 跑独立 Guest 内核，隔离强但启动慢、开销大；容器共享宿主机内核，靠 Namespace 隔离视图、cgroup 限制资源、OverlayFS 提供分层文件系统，启动快、密度高，但内核漏洞会影响所有容器。需要更强隔离时叠加 User Namespace、Seccomp、gVisor 或 MicroVM。
- **Q：Namespace 有哪几类？分别隔离什么？** A：PID（进程号）、MNT（挂载点）、NET（网络栈）、UTS（主机名/域名）、IPC（SysV IPC/共享内存）、USER（UID/GID 映射），较新的内核还有 Cgroup、Time 等命名空间。记住"PID 看不见别的进程、NET 有独立网卡/端口、USER 做 uid 映射"这三个最常问的。
- **Q：cgroup v2 怎么限制 CPU 和内存？`cpu.max` 和 `cpu.weight` 区别？** A：`cpu.max` 写"配额 周期"（微秒），如 `50000 100000` 表示每 100 ms 最多跑 50 ms，是硬上限；`cpu.weight` 是竞争时的相对权重，空闲时可借用。内存用 `memory.max` 硬限、`memory.high` 软节流；`memory.current` 含 Page Cache，要看 `memory.stat` 区分 anon/file。
- **Q：容器 OOM 和宿主机 OOM 有什么区别？** A：cgroup 内 OOM 只杀该组进程，`memory.events` 的 `oom_kill` 增加，宿主机可能还有空闲内存；宿主机 OOM 则由全局 OOM Killer 按 `oom_badness` 在整机挑进程。K8s 的 `OOMKilled` 通常是前者，`kubectl describe` 能看到 `Last State: Terminated, Reason: OOMKilled`。
- **Q：OverlayFS 读、写、删一个文件分别发生什么？** A：读时从上层到下层查找，命中即返回；写一个 lower 文件触发整文件 `copy-up` 到 upper 再改（`O_RDWR` 打开就可能触发）；删除 lower 文件是在 upper 建 whiteout 遮蔽标记；删目录再新建同名目录用 `opaque` 标记防止旧目录项"复活"。
- **Q：容器里 PID 1 有哪些特殊之处？为什么会僵尸进程？** A：Linux 对每个 PID Namespace 的 PID 1 有信号保护：未注册处理器的终止信号不会杀死它（`SIGKILL` 除外——从同 Namespace 内部发 `SIGKILL` 也无效，但宿主外层可以杀）。普通应用作为 PID 1 不会自动 `wait()` 孤儿进程，于是僵尸堆积；用 `tini`/`docker run --init` 或应用内自己收尸。
- **Q：为什么容器里 `free`、`top`、`nproc` 看到的是宿主机资源？** A：这些工具读 `/proc/meminfo`、`/proc/cpuinfo` 等，默认不感知 cgroup 限额；`/proc` 是内核视图，不是虚拟化过的。用 `lxcfs` 或运行时/语言层面的 cgroup 感知（如 JVM 的容器支持、`--cpus`、`cpu.max`），或者直接读 `/sys/fs/cgroup`。
- **Q：容器为什么共享内核反而更危险？怎么缓解？** A：内核漏洞、特权容器、`CAP_SYS_ADMIN`、未限制的 Seccomp 都可能让容器逃逸或影响宿主机；缓解包括非 root 运行、User Namespace 映射、最小 Capabilities、Seccomp 白名单、只读根文件系统、不挂载 `docker.sock`，以及多租户场景用 MicroVM/gVisor。
- **Q：敲下 `ls` 回车到屏幕出现内容，经过哪些子系统？** A：键盘 IRQ/IDT → Shell `fork` + COW → `execve` 解析 ELF 并建 VMA → 首次执行触发 `#PF`，Buddy 分配页、DMA 读文件页 → `openat`/`getdents64` 走 VFS、dentry/inode 缓存 → 时钟中断驱动 CFS 调度 → `write` 到 PTY 唤醒终端 → 字体光栅化、GPU/Framebuffer 输出。按层答，别背函数名。
- **Q：`docker run` 启动一个容器大概做了什么？** A：运行时创建 Namespace（`clone`/`unshare`）、把进程放进 cgroup、准备 rootfs（挂载镜像层 + OverlayFS，`pivot_root`/`chroot`）、设置 Capabilities/Seccomp、配置网络（veth/bridge/NAT），最后 `exec` 容器入口进程。不同运行时（runc、crun）细节不同，但顺序和层次是稳定的。

### 一句话记住

- 容器 = 共享内核 + Namespace（看见什么）+ cgroup（用多少）+ OverlayFS（文件长什么样）；不是"小虚拟机"。
- cgroup 的 OOM 只杀组内，宿主机 OOM 才杀全局；`memory.current` 包含可回收缓存，别只看一个数字。
- OverlayFS 写时整文件 `copy-up`，删时 `whiteout`，大文件写操作要挂 Volume。
- 容器 PID 1 不是 systemd，收尸和信号转发要靠 `tini`/`--init`。
- `ls` 全链路 = 中断 → 进程 → 装载 → 缺页 → VFS → 调度/输出 → 渲染；每一层都对应前面某一章。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| 容器内运行 `top` 或 JVM `-XX:MaxRAMPercentage`，却误按宿主机 `128 GB` 分配内存并被秒杀 | 旧版工具只读 `/proc/meminfo`（未虚拟化），忽视了 cgroup 限额 | 升级现代运行时以识别 `/sys/fs/cgroup/memory.max`，或安装 `lxcfs` 挂接虚拟 `/proc` |
| 容器里第一次修改某大日志/模型文件时突然卡顿数秒，磁盘飙高 | OverlayFS 触发 **`copy-up`**，把 `lowerdir` 整文件拷贝进 `upperdir` | 将高频写数据目录通过 Bind Mount / Volume 直接挂在宿主原生 ext4/XFS 上 |
| 以为 `PID 1` 在容器内也能像宿主机 `systemd` 一样自动回收孤儿进程，结果僵尸进程暴涨 | 容器主进程若是普通 Python/Node/Java 应用，**并不自带 `wait()` 循环** | 使用 `tini` 或 `docker run --init` 担任容器 `PID 1` 专门负责收尸与信号转发 |
| 宿主机内核出现提权漏洞时，多个容器同时沦陷 | 所有容器**共享同一份宿主机内核**，没有独立 Guest 内核边界 | 强多租户场景叠加 User Namespace 非特权映射、Seccomp 白名单或微虚机（Firecracker/Kata） |
| CPU 没跑满，但接口 P99 周期性地抖动，`docker stats` 也看不出异常 | `cpu.max` 周期配额用完触发 CPU throttling，线程被挂起到下个周期 | 看 `cpu.stat` 的 `nr_throttled`/`throttled_usec`；调大 `cpu.max` 或减少并发线程数；K8s 看 `container_cpu_cfs_throttled_seconds_total` |
| 容器里 `df -h` 显示磁盘快满，但宿主机还有空间；或反过来 | 容器看到的是 OverlayFS/挂载卷的视图；镜像层、容器日志、可写层都会占宿主机磁盘；`df` 口径不同 | 在容器内外分别 `df -hT`；宿主机看 `docker system df`、`/var/lib/docker`、`du -x`；把日志和数据卷放到独立挂载 |
| 容器里 `nproc`/`lscpu` 显示宿主机 64 核，线程池开了 64 个却打不满 | cgroup 的 CPU 配额不会改变 `/proc/cpuinfo`；应用按"看见的核数"建线程池 | 配置 `--cpus`/`cpu.max` 并让应用读取 cgroup；Java 用 `-XX:ActiveProcessorCount` 或新版本容器感知；线程池按配额与压测结果设 |
| K8s 报 `OOMKilled`，但节点 `kubectl top node` 看着还有余量 | 限制来自 Pod 的 `resources.limits.memory`（cgroup），与节点剩余内存无关 | `kubectl describe pod` 看 `Limits`/`Last State`；调大 limit 或降低工作集；看 `memory.events`/`memory.max` |
| `unshare`/`mount` 报 `Operation not permitted` | 当前进程缺少 `CAP_SYS_ADMIN`，或在无特权容器/用户命名空间受限环境 | 在测试 VM 用 root 跑；或改用用户命名空间 `unshare --user --map-root-user`、`systemd-run`/Docker 等已有运行时 |
| 用 `--shm-size` 解决 PyTorch DataLoader 崩溃后，容器内存又超限 | `/dev/shm` 本质是 tmpfs，占用计入 cgroup 内存；默认 64 MB 太小，调太大会挤占总限额 | 给容器留足 `memory.max` 余量，合理设置 `--shm-size`，或减少 `num_workers`/用文件系统共享 |

### 排错命令与定位步骤

容器问题先分四类：**资源限额（CPU/内存/进程数）、文件系统（copy-up/磁盘/inode）、进程模型（PID 1/信号/僵尸）、隔离与安全**。下面命令按自下而上的顺序组织，需要 Docker、Kubernetes 或 util-linux 工具，按环境取用：

```bash
# 1) 容器状态与 OOM：先看是不是被 cgroup 杀的（需要 docker）
docker inspect -f 'OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}} Memory={{.HostConfig.Memory}}' <container>
docker exec <container> sh -c 'cat /sys/fs/cgroup/memory.max; cat /sys/fs/cgroup/memory.current; cat /sys/fs/cgroup/memory.events'
docker stats --no-stream

# 2) CPU 限额与节流：nr_throttled / throttled_usec 持续增长说明被限流
docker exec <container> sh -c 'cat /sys/fs/cgroup/cpu.max; cat /sys/fs/cgroup/cpu.stat'

# 3) 文件系统：镜像/可写层/卷的占用，copy-up 的痕迹
docker system df
docker diff <container> | head -n 20
docker exec <container> df -hT

# 4) Namespace、PID 1、Capabilities 与 Seccomp
lsns -p <host_pid>
cat /proc/<host_pid>/status | grep -E 'NSpid|CapEff|Seccomp|Threads'
docker exec <container> sh -c 'ps -eo pid,ppid,stat,comm | head -n 20'   # 看是否有 Z 僵尸

# 5) Kubernetes：limits 与实际状态
kubectl describe pod <pod> | grep -A8 -E 'Limits|Last State|OOMKilled|Reason'
kubectl top pod <pod>

# 6) 宿主机内核日志与全局 OOM
dmesg -T | grep -Ei 'oom|killed process|cgroup' | tail -n 30
```

定位顺序建议：**先看 cgroup 文件确认限额和 OOM/节流 → 再看 `docker diff`/`df`/`docker system df` 定位文件系统 → 再看 PID 1 与进程树/僵尸 → 最后才怀疑内核或硬件**。如果是"容器里看到宿主机资源"这类问题，直接对照 `/proc/meminfo` 与 `memory.max`，并检查运行时和语言版本是否支持 cgroup 感知。

### 工程实践建议

- **给容器设合理的 requests/limits 并留余量**：内存限额要覆盖峰值工作集（含 Page Cache 与 `/dev/shm`），否则会在最忙的时候被 OOM；CPU 限额要结合线程池大小和节流指标调，不要只按"核数"拍脑袋。
- **大文件写入、数据库数据和日志放 Volume**：避免 OverlayFS 的整文件 `copy-up` 和可写层膨胀；只读根文件系统 + 明确的可写挂载点，也能减少意外写入。
- **容器 PID 1 用 `tini`/`--init` 或自带收尸逻辑**：正确处理 `SIGTERM`，避免 `docker stop` 等 10 秒后强杀；应用要能优雅退出、flush 日志和完成正在处理的请求。
- **镜像分层与安全**：多阶段构建减小体积；不要以 root 运行、不要挂 `docker.sock`、剥离不必要 Capabilities、启用 Seccomp/AppArmor；多租户或不可信代码用 MicroVM/gVisor。
- **监控 cgroup 指标而不只是宿主机指标**：CPU throttling、`memory.events` 的 `oom_kill`、`memory.current`/`memory.stat`、容器磁盘与 inode；这些才是 K8s/容器平台真正该告警的维度。
- **把容器实验放在隔离环境**：`unshare`、mount overlay、写 `/sys/fs/cgroup` 都需要特权，建议在测试 VM 或专用节点里做；不要在共享宿主机上随手跑 OOM 实验。

## 项目实战：miniOS Lab——迷你 OS 与容器实验台

这一节把前面的基线 `mini_os_integrated.py` 升级成一个可测试、可扩展的小项目，并用 `unshare`、cgroup v2、OverlayFS 做一轮容器实验。完成后你会有一个能跑、能改、能验收的"操作系统实验台"。

### 项目目标

- 把"逐页拷贝的 fork"升级为**引用计数 + 写时复制（COW）**：`fork` 后父子共享物理页，写入时才复制，并正确回收物理帧。
- 把"只有数据块的 MiniFS"升级为带 **`nlink` 与硬链接** 的 inode 文件系统：删掉一个名字时 inode 仍在，删掉最后一个名字才释放。
- 用 `unittest` 把地址隔离、按需分页、COW、硬链接、引用计数回收写成**可重复验收**的测试。
- 用一段脚本在 Linux 上复刻容器的三件套：Namespace 视图、cgroup 限额与 OOM、OverlayFS 的 copy-up/whiteout。

### 项目结构

```text
minios-lab/
├── minios.py          # 迷你 OS 核心：PhysMem + TwoLevelMMU + MiniFS + PCB + RR 调度（基线升级版）
├── test_minios.py     # 验收测试：地址隔离 / 按需分页 / COW / 硬链接 / 引用计数
├── container_lab.sh   # 容器实验：unshare + cgroup v2 OOM + OverlayFS copy-up/whiteout
├── run_demo.sh        # 一键跑测试 + 基线演示
└── README.md          # 运行方式、验收清单与实验记录（自行补充）
```

### 运行方式

```bash
# 1) 创建项目目录，把本章前面的 mini_os_integrated.py 保存为 minios.py
#    （若基线文件已在上一级目录，可用 cp ../mini_os_integrated.py minios.py）
mkdir -p minios-lab && cd minios-lab
cp ../mini_os_integrated.py minios.py

# 2) 用下面「关键代码」中的三个类替换 minios.py 里同名类；PCB 与 main() 保持原样
#    （替换后 `python3 minios.py` 仍应输出前面那 7 行基线日志）
python3 minios.py

# 3) 写入 test_minios.py / container_lab.sh / run_demo.sh，开始验收
python3 -m unittest -v test_minios
sudo bash container_lab.sh        # 需要 Linux + root；无特权环境会部分 SKIP
```

> Windows 上把 `python3` 换成 `python`；`container_lab.sh` 只支持 Linux。`minios.py` 与测试在 Windows/macOS/Linux 都能跑。

### 关键代码

#### 1. `minios.py`：三个类的替换

把 `minios.py` 中 `PhysMem`、`TwoLevelMMU`、`MiniFS` 三个类替换为下面的版本（`PCB` 与 `main()` 不动；`TwoLevelMMU.fork` 会在运行时引用后文定义的 `PCB`，Python 的名字解析没问题）。

```python
class PhysMem:
    """物理页帧池：分配/回收 + 引用计数（COW 的基础）"""
    def __init__(self, nframes=16):
        self.free = deque(range(nframes))
        self.ram = {i: bytearray(PAGE_SIZE) for i in range(nframes)}
        self.refcnt = {i: 0 for i in range(nframes)}

    def kalloc(self, zero=True):
        if not self.free:
            raise MemoryError("OOM: no free physical frame!")
        pfn = self.free.popleft()
        self.refcnt[pfn] = 1
        if zero:
            self.ram[pfn][:] = b"\x00" * PAGE_SIZE
        return pfn

    def incref(self, pfn):
        self.refcnt[pfn] += 1

    def decref(self, pfn):
        self.refcnt[pfn] -= 1
        if self.refcnt[pfn] == 0:
            self.free.append(pfn)
            self.ram[pfn][:] = b"\x00" * PAGE_SIZE
```

```python
class TwoLevelMMU:
    """x86-32 两级页表：10 位 PDX | 10 位 PTX | 12 位 Offset；PTE = {pfn, w}"""
    def __init__(self, pmem, verbose=True):
        self.pmem = pmem
        self.verbose = verbose
        self.faults = 0

    @staticmethod
    def split(vaddr):
        return (vaddr >> 22) & 0x3FF, (vaddr >> 12) & 0x3FF, vaddr & 0xFFF

    def _fault_in(self, proc, vaddr, write):
        """缺页处理：未映射→分配零页；只读 COW 页→按引用计数决定复制或恢复写权限。"""
        pdx, ptx, _ = self.split(vaddr)
        pt = proc.pgdir.setdefault(pdx, {})
        pte = pt.get(ptx)
        if pte is None:
            pfn = self.pmem.kalloc()
            pt[ptx] = {"pfn": pfn, "w": True}
            self.faults += 1
            if self.verbose:
                print(f"  [#PF] pid={proc.pid} va=0x{vaddr:08x} -> alloc pfn={pfn} (pdx={pdx},ptx={ptx})")
            return pfn
        if write and not pte["w"]:
            self.faults += 1
            old = pte["pfn"]
            if self.pmem.refcnt[old] > 1:
                new = self.pmem.kalloc(zero=False)
                self.pmem.ram[new][:] = self.pmem.ram[old][:]
                self.pmem.decref(old)
                pte["pfn"], pte["w"] = new, True
                if self.verbose:
                    print(f"  [#PF] cow pid={proc.pid} va=0x{vaddr:08x}: pfn {old} -> {new}")
                return new
            pte["w"] = True
            if self.verbose:
                print(f"  [#PF] cow pid={proc.pid} va=0x{vaddr:08x}: pfn {old} reused")
            return old
        return pte["pfn"]

    def write_bytes(self, proc, vaddr, data):
        data = bytes(data)
        while data:
            pdx, ptx, off = self.split(vaddr)
            room = PAGE_SIZE - off
            chunk, data = data[:room], data[room:]
            pfn = self._fault_in(proc, vaddr, write=True)
            self.pmem.ram[pfn][off:off + len(chunk)] = chunk
            vaddr += len(chunk)

    def read_bytes(self, proc, vaddr, n):
        out = bytearray()
        while n > 0:
            pdx, ptx, off = self.split(vaddr)
            room = PAGE_SIZE - off
            take = min(n, room)
            pfn = self._fault_in(proc, vaddr, write=False)
            out += self.pmem.ram[pfn][off:off + take]
            vaddr += take
            n -= take
        return bytes(out)

    def fork(self, parent, child_pid, child_name, steps=()):
        """写时复制 fork：父子共享物理页，双方 PTE 均置只读，引用计数 +1。"""
        child = PCB(child_pid, child_name, steps)
        for pdx, pt in parent.pgdir.items():
            child.pgdir[pdx] = {}
            for ptx, pte in pt.items():
                self.pmem.incref(pte["pfn"])
                child.pgdir[pdx][ptx] = {"pfn": pte["pfn"], "w": False}
                pte["w"] = False
        return child
```

```python
class MiniFS:
    """极简 inode 文件系统：根目录 dentry 表 + 带 nlink 的 inode。"""
    def __init__(self):
        self.next_inum = 1
        self.inodes = {}      # inum -> {"data": bytearray, "nlink": int}
        self.root_dir = {}    # name -> inum

    def write_file(self, name, payload):
        inum = self.root_dir.get(name)
        if inum is None:
            inum = self.next_inum
            self.next_inum += 1
            self.root_dir[name] = inum
            self.inodes[inum] = {"data": bytearray(), "nlink": 1}
        self.inodes[inum]["data"] = bytearray(payload)
        return inum

    def read_file(self, name):
        inum = self.root_dir[name]
        return bytes(self.inodes[inum]["data"])

    def link(self, old, new):
        """硬链接：新增目录项指向同一 inode，nlink++。"""
        if new in self.root_dir:
            raise FileExistsError(new)
        inum = self.root_dir[old]
        self.root_dir[new] = inum
        self.inodes[inum]["nlink"] += 1
        return inum

    def unlink(self, name):
        """删除目录项；nlink 归零才真正释放 inode。返回 (inum, 是否仍存活)。"""
        inum = self.root_dir.pop(name)
        self.inodes[inum]["nlink"] -= 1
        if self.inodes[inum]["nlink"] == 0:
            del self.inodes[inum]
            return inum, False
        return inum, True
```

#### 2. `test_minios.py`：把验收写成测试

```python
# test_minios.py —— 验收测试：地址隔离、按需分页、COW、硬链接
import unittest
from minios import MiniFS, PCB, PhysMem, TwoLevelMMU


class TestVirtualMemory(unittest.TestCase):
    def setUp(self):
        self.pm = PhysMem(nframes=8)
        self.mmu = TwoLevelMMU(self.pm, verbose=False)

    def test_same_va_is_isolated(self):
        a, b = PCB(1, "procA", []), PCB(2, "procB", [])
        self.mmu.write_bytes(a, 0x01000000, b"ALPHA")
        self.mmu.write_bytes(b, 0x01000000, b"BETA!")
        self.assertEqual(self.mmu.read_bytes(a, 0x01000000, 5), b"ALPHA")
        self.assertEqual(self.mmu.read_bytes(b, 0x01000000, 5), b"BETA!")
        self.assertNotEqual(a.pgdir[4][0]["pfn"], b.pgdir[4][0]["pfn"])

    def test_demand_paging_allocates_once(self):
        p = PCB(1, "p", [])
        self.mmu.write_bytes(p, 0x01000000, b"x")
        self.mmu.read_bytes(p, 0x01000000, 1)
        self.assertEqual(self.mmu.faults, 1)          # 第二次访问不再缺页
        self.assertEqual(self.pm.refcnt[p.pgdir[4][0]["pfn"]], 1)

    def test_write_fault_copy_on_write(self):
        parent = PCB(1, "parent", [])
        self.mmu.write_bytes(parent, 0x02000000, b"ORIGINAL")
        child = self.mmu.fork(parent, 2, "child")
        shared = parent.pgdir[8][0]["pfn"]
        self.assertEqual(child.pgdir[8][0]["pfn"], shared)
        self.assertEqual(self.pm.refcnt[shared], 2)
        self.mmu.write_bytes(parent, 0x02000000, b"CHANGED!")   # 触发 COW
        self.assertEqual(self.mmu.faults, 2)
        self.assertNotEqual(parent.pgdir[8][0]["pfn"], shared)
        self.assertEqual(self.mmu.read_bytes(parent, 0x02000000, 8), b"CHANGED!")
        self.assertEqual(self.mmu.read_bytes(child, 0x02000000, 8), b"ORIGINAL")
        self.assertEqual(self.pm.refcnt[shared], 1)


class TestFileSystem(unittest.TestCase):
    def test_hardlink_keeps_inode_alive(self):
        fs = MiniFS()
        inum = fs.write_file("msg.txt", b"hello inode")
        fs.link("msg.txt", "msg_hard.txt")
        self.assertEqual(fs.root_dir["msg_hard.txt"], inum)
        self.assertEqual(fs.inodes[inum]["nlink"], 2)
        fs.unlink("msg.txt")
        self.assertIn(inum, fs.inodes)
        self.assertEqual(fs.read_file("msg_hard.txt"), b"hello inode")
        _, alive = fs.unlink("msg_hard.txt")
        self.assertFalse(alive)
        self.assertNotIn(inum, fs.inodes)

    def test_refcount_reclaims_frame(self):
        pm = PhysMem(nframes=2)
        p0 = pm.kalloc()
        pm.incref(p0)
        pm.decref(p0)
        self.assertEqual(pm.refcnt[p0], 1)
        pm.decref(p0)
        self.assertEqual(pm.refcnt[p0], 0)
        self.assertIn(p0, pm.free)


if __name__ == "__main__":
    unittest.main()
```

#### 3. `container_lab.sh`：用 Linux 原语复刻容器三件套

```bash
#!/usr/bin/env bash
# container_lab.sh —— 不用 Docker，用 Linux 原语验证容器的三副“滤镜”
# 需要：Linux + root（建议在测试虚拟机里跑）；部分步骤在无特权容器里会 SKIP。
# 用法：sudo bash container_lab.sh
set -u

ok()   { printf '  [ OK ] %s\n' "$*"; }
skip() { printf '  [SKIP] %s\n' "$*"; }

echo "=== 1) Namespace：独立 PID / UTS / MNT / IPC 视图 ==="
if command -v unshare >/dev/null 2>&1 && unshare --pid --fork --mount --uts --ipc --mount-proc bash -c '
    echo "  inside : PID=$$ hostname=$(hostname)"
    hostname mini-container 2>/dev/null && echo "  inside : hostname=$(hostname)"
    echo "  inside : /proc/1/comm=$(cat /proc/1/comm)"
  ' 2>/dev/null; then
  ok "unshare 子进程已成为新 PID Namespace 的 PID 1"
  echo "  outside: hostname=$(hostname)（应保持不变）"
else
  skip "unshare 失败：需要 root/CAP_SYS_ADMIN 或 util-linux 的 unshare"
fi

echo
echo "=== 2) cgroup v2：给进程组设内存/CPU 上限 ==="
CG_ROOT=/sys/fs/cgroup
if [ -f "$CG_ROOT/cgroup.controllers" ] && [ "$(id -u)" = 0 ]; then
  CG="$CG_ROOT/container-lab-$$"
  # 启用控制器；若 systemd 已启用或当前层不允许，忽略错误，后面用写入结果判断
  { echo "+memory +cpu" > "$CG_ROOT/cgroup.subtree_control"; } 2>/dev/null || true
  if mkdir -p "$CG" 2>/dev/null && \
     echo "67108864" > "$CG/memory.max" 2>/dev/null && \
     echo "50000 100000" > "$CG/cpu.max" 2>/dev/null; then
    ok "已创建 $CG：memory.max=64MB, cpu.max=0.5 核"
    echo "0" > "$CG/memory.swap.max" 2>/dev/null || true   # 禁止换出，确保撞上限时触发 OOM
    probe=$(mktemp /tmp/minios-probe.XXXXXX)
    cat > "$probe" <<'PY'
buf = bytearray(256 * 1024 * 1024)      # 申请 256 MB，超过 64 MB 上限
for off in range(0, len(buf), 4096):
    buf[off] = 1                        # 逐页写入，真正兑现物理页
print("unexpected: survived")
PY
    # 让子进程先把自己放进 cgroup，再 exec python；这样 PID 不变、限额生效
    sh -c 'echo $$ > "$1/cgroup.procs"; exec python3 "$2"' _ "$CG" "$probe" >/dev/null 2>&1
    rc=$?
    rm -f "$probe"
    if [ "$rc" -ne 0 ] && grep -qE 'oom_kill [1-9]' "$CG/memory.events" 2>/dev/null; then
      ok "受限子进程退出码=$rc，memory.events 记录到 oom_kill（组内 OOM）"
    elif [ "$rc" -ne 0 ]; then
      skip "子进程退出码=$rc，但 memory.events 未记录 oom_kill（可能是其他错误）"
    else
      skip "子进程未触发 OOM：memory 控制器可能未生效，或进程用 swap 逃过了限制（看 memory.events）"
    fi
    echo "  memory.current = $(cat "$CG/memory.current" 2>/dev/null) bytes"
    echo "  memory.events  = $(tr '\n' ' ' < "$CG/memory.events" 2>/dev/null)"
    [ -f "$CG/memory.peak" ] && echo "  memory.peak    = $(cat "$CG/memory.peak") bytes"
    rmdir "$CG" 2>/dev/null || true
  else
    skip "写 memory.max/cpu.max 失败：控制器未在父层启用，或当前环境不允许"
    rmdir "$CG" 2>/dev/null || true
  fi
else
  skip "未找到 cgroup v2 或不是 root"
fi

echo
echo "=== 3) OverlayFS：只读 lower + 可写 upper + copy-up / whiteout ==="
if [ "$(id -u)" = 0 ] && grep -qw overlay /proc/filesystems 2>/dev/null; then
  base=$(mktemp -d /tmp/container-lab-overlay.XXXXXX)
  mkdir -p "$base/lower" "$base/upper" "$base/work" "$base/merged"
  echo "from lower" > "$base/lower/base.txt"
  if mount -t overlay overlay \
      -o "lowerdir=$base/lower,upperdir=$base/upper,workdir=$base/work" \
      "$base/merged" 2>/dev/null; then
    ok "merged 中看到 lower 文件：$(cat "$base/merged/base.txt")"
    echo "modified" > "$base/merged/base.txt"     # 写时触发整文件 copy-up
    ok "copy-up：lower 仍为 '$(cat "$base/lower/base.txt")'；upper 出现 '$(cat "$base/upper/base.txt")'"
    rm -f "$base/merged/base.txt"                 # 删除在 upper 留下 whiteout
    ok "whiteout：merged 中已删除，lower 里仍保留 '$(cat "$base/lower/base.txt")'"
    umount "$base/merged" 2>/dev/null || true
  else
    skip "mount overlay 失败：需要 root、内核 overlay 支持，且容器内要有 CAP_SYS_ADMIN"
  fi
  rm -rf "$base"
else
  skip "需要 root 且 /proc/filesystems 包含 overlay"
fi

echo
echo "=== 完成：如果 1/2/3 都 OK，你已经用几十行脚本复刻了 Docker 的关键机制 ==="
```

#### 4. `run_demo.sh`：一键验收

```bash
#!/usr/bin/env bash
# run_demo.sh —— 一键跑验收测试 + 基线演示
set -euo pipefail
cd "$(dirname "$0")"
python3 -m unittest -v test_minios
python3 minios.py
```

### 预期输出

`python3 -m unittest -v test_minios`（5 个测试全部通过）：

```text
test_hardlink_keeps_inode_alive (test_minios.TestFileSystem.test_hardlink_keeps_inode_alive) ... ok
test_refcount_reclaims_frame (test_minios.TestFileSystem.test_refcount_reclaims_frame) ... ok
test_demand_paging_allocates_once (test_minios.TestVirtualMemory.test_demand_paging_allocates_once) ... ok
test_same_va_is_isolated (test_minios.TestVirtualMemory.test_same_va_is_isolated) ... ok
test_write_fault_copy_on_write (test_minios.TestVirtualMemory.test_write_fault_copy_on_write) ... ok

----------------------------------------------------------------------
Ran 5 tests in 0.001s

OK
```

`python3 minios.py` 应输出与前面基线完全一致的 7 行日志（说明替换三个类没有破坏原有 RR 调度与地址隔离演示），末尾仍是 `free_frames=6`。

`sudo bash container_lab.sh` 的预期（不同环境输出略有差异；无特权的环境会看到 `[SKIP]`，这是正常回退）：

```text
=== 1) Namespace：独立 PID / UTS / MNT / IPC 视图 ===
  inside : PID=1 hostname=ubuntu
  inside : hostname=mini-container
  inside : /proc/1/comm=bash
  [ OK ] unshare 子进程已成为新 PID Namespace 的 PID 1
  outside: hostname=ubuntu（应保持不变）

=== 2) cgroup v2：给进程组设内存/CPU 上限 ===
  [ OK ] 已创建 /sys/fs/cgroup/container-lab-12345：memory.max=64MB, cpu.max=0.5 核
  [ OK ] 受限子进程退出码=137，memory.events 记录到 oom_kill（组内 OOM）
  memory.current = 0 bytes
  memory.events  = low 0 high 0 max 0 oom 0 oom_kill 1 oom_group 0
  memory.peak    = 67567616 bytes

=== 3) OverlayFS：只读 lower + 可写 upper + copy-up / whiteout ===
  [ OK ] merged 中看到 lower 文件：from lower
  [ OK ] copy-up：lower 仍为 'from lower'；upper 出现 'modified'
  [ OK ] whiteout：merged 中已删除，lower 里仍保留 'from lower'

=== 完成：如果 1/2/3 都 OK，你已经用 20 行脚本复刻了 Docker 的三件套 ===
```

> `memory.peak` 需要较新内核（Linux 5.19+ 才有该文件），旧内核会跳过这一行；`memory.current = 0` 是因为探测进程已被杀、cgroup 已空。数字和主机名因环境而异。

### 验收标准

- **测试全绿**：`python3 -m unittest -v test_minios` 的 5 个用例全部 `ok`；单独看 `test_write_fault_copy_on_write`，必须验证到"共享 pfn → 写后父子 pfn 不同 → 父读新值、子读旧值 → 旧页引用计数降为 1"。
- **基线不回归**：`python3 minios.py` 输出与本章前面的基线日志一致（`free_frames=6`、两个进程同一 VA 落入 `pfn=0`/`pfn=1`）。
- **COW 语义正确**：你能解释 `PhysMem.refcnt` 在 `fork`、COW 写、读时分别怎么变化；以及"如果子进程先写、父进程后读"时结果反过来。
- **硬链接语义正确**：`link` 后 `nlink` 为 2；删第一个名字后 inode 还在且另一个名字可读；删最后一个名字后 inode 被释放；能说出这与真实 Linux"删文件但进程还打开"还差一个 `i_count`。
- **容器实验可复现**：在测试 Linux VM 上跑通 `container_lab.sh` 的三个阶段；能解释 `[SKIP]` 的原因（权限或 cgroup 控制器未启用），并在有权限的环境里至少亲眼看到"Namespace 内 PID 1"或"OverlayFS copy-up"中的一项。
- **能讲清边界**：这个项目是教学模拟，不是真实内核——页表是 Python 字典、COW 是用户态模拟、文件系统在内存里、没有真实中断和 MMIO；但每个机制都能在真实 Linux 中找到对应物（页表、`copy_page_range`/COW、inode/nlink、`kswapd`、`unshare`、`cgroup`、`overlay`）。

### 可选扩展

- **把 `fork` 接进调度器**：给 `MiniOS` 的指令流加一个 `("fork", ...)` 操作，让子进程进入 runq；观察 "父进程先写、子进程后读" 时 COW 的触发点。
- **加一个 Clock 页面置换**：在 `PhysMem` 里限制 8 帧，当 `kalloc` 无空闲帧时按 `A` 位扫描淘汰，并用第 7 章的引用串验证缺页次数。
- **支持间接块**：把 `MiniFS` 扩展成 12 直接 + 1 间接块，验证单文件可超过 6 KB，并与第 8 章的最大文件公式对照。
- **增强 `container_lab.sh`**：用 `--user --map-root-user` 做无特权用户命名空间实验；挂一个只读 bind mount 模拟 `pivot_root`；把 cgroup 的 `cpu.max` 设成 `5000 100000` 并用 `stress-ng` 观察 `cpu.stat` 的节流计数。
- **接真实内核**：把第 6–8 章的 32 位教学内核 `os-tutorial` 跑进 QEMU，对照 `minios.py` 的实现，把其中一处（如 `fork` 的逐页拷贝）改成引用计数 COW。

## 本章小结

- 容器不是"轻量级虚拟机"：宿主机只有一个内核，容器是共享内核的受限进程；**Namespace 隔离视图、cgroup 限制资源、OverlayFS 提供分层文件系统**，三者叠加 Capabilities/Seccomp 才能组成完整的隔离边界。
- Namespace 解决"看得见什么"：PID/MNT/NET/UTS/IPC/USER 各自隔离一类全局资源；cgroup v2 解决"能用多少"：`cpu.max` 硬限、`cpu.weight` 按权重、`memory.max`/`memory.high` 管内存、`pids.max` 防 fork 炸弹，OOM 只作用于组内。
- OverlayFS 通过 lower/upper/merged 共享镜像层；写 lower 文件会整文件 `copy-up`，删 lower 文件用 `whiteout`，目录重建用 `opaque`；大文件写和数据库目录应挂 Volume。
- `ls` 回车到上屏是一条完整闭环：键盘中断 → `fork`/COW → `execve`/ELF → `#PF` 按需加载 → VFS/inode 读目录 → CFS 调度与写 PTY → 终端渲染；每一段都对应前面某一章。
- 项目 `minios-lab` 把页表、按需分页、COW、inode 硬链接、RR 调度放进可运行、可测试的代码；`container_lab.sh` 用系统调用和内核接口复刻容器三件套，让"原理"和"能跑"合到一起。
- 排错顺序：先 cgroup 限额/OOM/节流，再文件系统（OverlayFS/磁盘/inode），再进程模型（PID 1/僵尸/信号），最后才是内核与硬件；能用 `docker inspect`、`memory.events`、`docker diff`、`lsns`、`kubectl describe` 给出证据。

至此，9 章的操作系统之旅结束。你手里已经有一套从"上电第一条指令"到"容器里敲下 `ls`"的心智模型；接下来最好的学习方式，是挑一个你真正关心的场景（数据库调优、容器平台、嵌入式存储、内核模块），带着具体问题回到对应章节和源码里继续深挖。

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

思路：`cpu.max` 的第一个数是"每周期可用 CPU 时间"，不是"核数"；先换算成"核数 = 配额/周期"，再除以并发线程数得到"多久烧完"。实际还会受 CFS 带宽控制粒度、线程唤醒时间影响，但数量级就是这样。

</details>

2. **OverlayFS 磁盘开销与 `copy-up` 分析**：假设基础镜像 `lowerdir` 里有一个 `100 MB` 的配置文件包 `data.bin`。启动 5 个容器：其中 4 个只读它，第 5 个仅向该文件末尾追加了 `1` 个字节。忽略元数据，这 5 个容器在宿主磁盘上为 `data.bin` 总共占用了多少 MB？

<details>
<summary>参考答案与解题思路</summary>

- 前 4 个只读容器**零额外复制**，共享 `lowerdir` 里的唯一一份 `100 MB`。
- 第 5 个容器触发 **文件级 `copy-up`**（注意：OverlayFS 是文件级而非块级 COW！），即使只改了 1 字节，内核也会把整个 `100 MB` 拷贝到第 5 个容器的 `upperdir` 再追加 1 字节。

因此总磁盘占用约为 **`200 MB`**（基础镜像 `100 MB` + 第 5 容器 `upperdir` 副本 `100 MB`）。

思路：OverlayFS 的 COW 粒度是"整文件"，不是"整块/整页"；所以对大文件的首次写代价很高。如果 5 个容器都写同一个大文件，理论上会变成 `100 + 5×100 = 600 MB`。真实系统还要算上稀疏文件、压缩和文件系统块对齐，但"写一份拷一份"的结论不变。工程上把大文件放 Volume 或把只读大文件用 `O_RDONLY` 打开即可避免。

</details>

3. **为什么容器内的 `PID 1` 不能轻易被 `kill -9 1` 杀死？** 假设你在 Linux 宿主机和容器内分别执行 `kill -9 1`，会发生什么？为什么按 `Ctrl+C` 有时候停不掉 `Dockerfile` 用 shell/exec 模式误配的进程？

<details>
<summary>参考答案与解题思路</summary>

Linux 内核对每个 PID Namespace 里的 **`PID 1` 赋予了特殊信号保护规则**：内核会屏蔽掉所有**未显式注册处理函数**的默认终止信号（包括 `SIGTERM` 15、`SIGINT` 2），且从**同一 PID Namespace 内**发出的 `SIGKILL` (9) 也无法杀死 `PID 1`！（但从**宿主机外层 Namespace** 向容器主进程的宿主 PID 如 `18423` 发 `SIGKILL` 可以瞬间强制终止它。）

因此若容器内的 `PID 1` 是普通应用且没有捕获 `SIGTERM`，执行 `docker stop` 时它直接无视 `SIGTERM`，直到苦等 10 秒超时才被宿主机强杀。

关于 `Ctrl+C` 和 shell/exec 模式：`Dockerfile` 里 `CMD ["sh", "-c", "python app.py"]`（shell 模式）会让 `sh` 成为 PID 1、应用变成子进程；`Ctrl+C` 或 `docker stop` 发的 `SIGTERM` 先到 `sh`，若 `sh` 不转发给子进程，子进程收不到信号（常见于 `sh -c` 的 exec 优化未生效或命令被后台化）；`CMD ["python", "app.py"]`（exec 模式）让应用直接成为 PID 1，但应用仍需自己处理 `SIGTERM`。更稳妥的是 `CMD ["tini", "--", "python", "app.py"]` 或 `docker run --init`。

补充：PID 1 的特殊规则只保护"未被显式处理"的信号；如果进程注册了 `SIGTERM` 处理器，它仍然会收到并可以自行决定退出。这也是为什么"PID 1 忽略 SIGTERM"和"应用没注册处理器"经常被混为一谈。

</details>

4. **全链路扩展编程思考**：在本章 `mini_os_integrated.py`（或项目版 `minios.py`）中，如果 `procA` 想执行 `fork()` 派生 `procC` 并实现写时复制（COW），你需要给 `PhysMem`、`TwoLevelMMU` 与 `PCB` 增加哪三个最小数据结构或字段？项目版为什么还额外需要 `refcnt` 的增减规则？

<details>
<summary>参考答案与解题思路</summary>

基线版只需增加三处极小改动即可升级出完整 COW（项目版已经实现了其中的核心）：

1. **`PhysMem.refcnt` 字典**：记录每个物理页帧 `pfn` 的引用计数（`kalloc` 时设为 `1`，`fork` 共享时 `refcnt[pfn] += 1`）。
2. **页表项改为 `(pfn, writable)` 或 `{pfn, w}`**：在 `fork` 时浅拷贝父进程页表并共享同一物理页，同时把父子双方的 `writable` 都设为 `False`（对应硬件 `R/W = 0`）。
3. **`write_bytes()` 检测到 `writable == False` 时触发 COW 分支**：若 `refcnt[pfn] > 1`，新分配 `new_pfn`、拷贝 4 KB 字节、将当前进程 PTE 更新为 `(new_pfn, True)` 并令 `refcnt[pfn] -= 1`；若 `refcnt[pfn] == 1`，直接原页恢复 `writable=True`（零拷贝）。

额外的引用计数规则：`fork` 时每个被共享的页 `incref`；COW 复制时新页 `kalloc` 后计数为 1、旧页 `decref`；进程退出或页被换出时对所有映射页 `decref`；只有计数归零才把帧放回 `free` 并清零。缺了这套规则，要么过早回收导致两个进程读到同一页被覆盖，要么永远不回收导致"OOM"。

`PCB` 不需要新增字段（只需要 `pgdir` 指向自己独立的页目录；若要做完整 `fork`，可加 `parent_pid` 用于 `wait`）。在项目版中，`fork` 方法遍历父页表、`incref` 并复制 PTE，正是这三点加上回收规则的落地。

</details>
