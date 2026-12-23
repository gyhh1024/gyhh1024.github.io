---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 8
series_title: 操作系统
tags: [操作系统, 文件系统, 块IO]
title: 操作系统 08 · 文件系统、inode、日志崩溃一致性与块 I/O
summary: 从机械盘寻道延迟与 ATA PIO/DMA 出发，拆解 ext2/ext4 分区布局、inode 多级间接块容量推导、VFS 四大对象、Journaling 崩溃一致性与零拷贝 sendfile。
---

## 本章目标与前置知识

阅读并完成本章练习后，你应当能够：

- 计算机械硬盘（HDD）随机读一次的平均 I/O 延迟（寻道时间 + 旋转延迟 + 传输时间），并对比 LBA28 ATA PIO（`0x1F0–0x1F7`）与 DMA 中断传输的 CPU 占用差异。
- 画出 ext2/ext4 块组分区布局与极简教学文件系统布局，精确推导出“12 直接块 + 一/二/三级间接块”架构下的最大单文件字节上限。
- 区分硬链接、软链接、`dentry` 目录缓存与 VFS 四大核心对象（`superblock`, `inode`, `dentry`, `file`）的指针关系，解释“删除已打开的大文件为何磁盘空间不立即释放”。
- 剖析掉电崩溃导致的元数据不一致问题，对比 Journaling 日志文件系统三种模式（`writeback`, `ordered`, `journal`）的安全性与写放大代价。
- 统计传统 `read + write` 与零拷贝 `sendfile` 在内核/用户空间切换与数据拷贝次数上的本质差距。

**前置知识**：已理解 [第 3 章](operating-systems-03-interrupt-syscall.md) 的端口 I/O 与中断、[第 7 章](operating-systems-07-page-replacement-mmap.md) 的 Page Cache 与 `mmap`。

## 磁盘物理模型、LBA 与块 I/O 传输

块设备对操作系统呈现的抽象极其朴素：**一块按固定扇区（512 B 或 4 KB）连续编号的字节数组**。现代接口统一采用 **LBA（Logical Block Addressing）** 逻辑块号（如 ATA LBA28 支持 $2^{28}$ 扇区 = 128 GB，LBA48 可达 128 PB），淘汰了古老的 CHS（柱面/磁头/扇区）三维寻址。

### 机械盘 I/O 延迟手算

假设一块 7200 RPM（转/分）的传统机械硬盘，平均寻道时间 $T_{\text{seek}} = 8\text{ ms}$，持续顺序传输率 $R = 150\text{ MB/s}$。计算随机读取一个 `4 KB` 块的平均总耗时：

1. **平均旋转延迟**（半圈耗时）：

$$
T_{\text{rot}} = \frac{1}{2} \times \frac{60\text{ s}}{7200} = \frac{1}{2} \times 8.33\text{ ms} \approx 4.17\text{ ms}
$$

2. **数据传输时间**：

$$
T_{\text{xfer}} = \frac{4\text{ KB}}{150 \times 1024\text{ KB/s}} \approx 0.026\text{ ms}
$$

3. **总耗时**：$8 + 4.17 + 0.026 \approx \mathbf{12.20\text{ ms}}$（折合随机 4K IOPS 仅约 **82**！而现代 NVMe SSD 仅需几十微秒、数十万 IOPS）。可见对于机械盘，**99.8% 的时间都浪费在移动磁头和等盘片旋转上**——这正是文件系统拼命追求连续分配、块组局部性与 Page Cache 预读合并的根本原因。

### ATA PIO 轮询 vs DMA 中断传输与 NVMe 多队列

在教学内核（`os-tutorial` 第 11 章）中，最易上手的是 **ATA PIO（Programmed I/O）** 模式：CPU 依次操作主通道寄存器——向 `0x1F6` 写盘号+LBA 高 4 位（`0xE0` 中 bit7=主盘、bit6=LBA 模式）、向 `0x1F2` 写扇区数、向 `0x1F3–0x1F5` 写 LBA 低 24 位、向 `0x1F7` 写命令字 `0x20`（READ）或 `0x30`（WRITE），然后**忙等轮询**状态寄存器 `0x1F7`（`bit7 BSY=0 && bit3 DRQ=1`），最后循环 256 次执行 16 位 `inw(0x1F0)` 搬回 512 B 扇区：

```c
/* 教学内核极简 ATA LBA28 单扇区 PIO 读取核心（os-tutorial 第 11 章） */
void ata_read_sector(uint32_t lba, void *buf) {
    while (inb(0x1F7) & 0x80) {}                    /* 等 BSY 清零 */
    outb(0x1F6, 0xE0 | ((lba >> 24) & 0x0F));       /* 主盘 + LBA 模式 + 高 4 位 */
    outb(0x1F2, 1);                                 /* 读 1 个扇区 */
    outb(0x1F3, lba & 0xFF);
    outb(0x1F4, (lba >> 8) & 0xFF);
    outb(0x1F5, (lba >> 16) & 0xFF);
    outb(0x1F7, 0x20);                              /* READ SECTORS 命令 */
    while ((inb(0x1F7) & 0x88) != 0x08) {}          /* 等 BSY=0 且 DRQ=1 */
    uint16_t *w = (uint16_t *)buf;
    for (int i = 0; i < 256; i++) w[i] = inw(0x1F0);
}
```

PIO 的致命缺陷是 **CPU 亲力亲为搬运每个字节并空转等待**。生产级内核普遍采用 **DMA（Direct Memory Access）**：CPU 仅通过寄存器告诉磁盘控制器“目标物理内存地址与字节数”，控制器绕过 CPU 直接走内存总线搬完数据后发一条 IRQ 中断通知 CPU 收尾。而从机械盘演进到 **NVMe SSD** 后，老旧单队列 SATA 接口成为瓶颈；NVMe 直接走 PCIe 通道，提供多达 **65,536 个成对的提交/完成队列（SQ/CQ）**，让每个 CPU 核心独享一条无锁 I/O 通道，配合 Linux `blk-mq` 多队列层与异步接口 **`io_uring`**（共享环形缓冲减少系统调用），把随机 4K 吞吐推升至百万级 IOPS！

## 文件系统布局、inode 多级索引与容量推导

操作系统要把扁平的扇区数组变成有名字、有权限、有目录树的文件集合，核心设计哲学是**数据与元数据分离**：每个文件拥有唯一一张身份证 **`inode`（Index Node）**（存储类型、权限、大小、链接数、时间戳以及**数据块号指针列表**），而**目录本身也是一种特殊文件**，其数据块里存着一张 `<文件名, inode号>` 映射表（`dirent`）。

- **教学内核极简布局（`os-tutorial` 第 12 章，8 MB 镜像 / 512 B 块）**：Block 0 保留 → Block 1 `superblock`（魔数 `0x6D6B6673`）→ Block 2–65 `inode 表`（1024 × 32 B）→ Block 66–69 `块位图` → Block 70+ `数据区`。
- **真实 ext2/ext4 布局**：把磁盘切分成多个独立的 **Block Group（块组）**（如每组 128 MB），每个块组自带一份冗余/本地的 `Superblock`、`Group Descriptor`、位图、inode 表与数据块，确保一个文件的 inode 与数据块尽量落在同一个物理柱面组内，极大缩短磁头寻道距离（如图 8-1）。

顺便算一下**教学内核镜像的磁盘参数**以验证布局严丝合缝：每块 512 B 时，1024 个 `struct inode`（每项 32 B）恰好占 $1024 \times 32 / 512 = 64$ 块（即 Block `2..65`）；4 块位图共 $4 \times 512 \times 8 = 16{,}384$ 位，恰好一对一覆盖整个 `8 MB` 镜像的 $8 \times 1024 \times 1024 / 512 = 16{,}384$ 个扇区块！在真实的 ext4 中，仅 `inode` 单项尺寸就从 32 B 扩张到 **256 B**（额外容纳纳秒级时间戳 `crtime`、扩展属性 `xattr`、安全上下文 SELinux 标签与 60 B 的内联 Extent 树根），块大小默认提升到 `4 KB`，同时把 `Superblock` 的备份稀疏分布在 `0, 1, 3, 5, 7, 9, 25...` 等少数块组里（`sparse_super` 特性）以防单点坏道又能节省空间。

```svg
<!-- caption: 图 8-1：ext2/ext4 磁盘块组布局（上）与 inode 经典 12 直接块 + 一/二/三级间接索引结构（下） -->
<svg viewBox="0 0 760 282" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar8" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-accent)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="282" rx="10" fill="var(--svg-bg)"/>
  <text x="380" y="25" text-anchor="middle" font-size="14" font-weight="700" fill="var(--svg-ink)">ext2/ext4 分区块组布局与 inode 多级间接索引树</text>

  <!-- Upper: Disk Block Group Layout -->
  <g transform="translate(26, 42)">
    <rect x="0" y="0" width="70" height="44" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
    <text x="35" y="20" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-muted)">Boot</text>
    <text x="35" y="34" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">引导块</text>

    <rect x="74" y="0" width="90" height="44" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.3"/>
    <text x="119" y="20" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">Superblock</text>
    <text x="119" y="34" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">魔数/块大小</text>

    <rect x="168" y="0" width="84" height="44" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
    <text x="210" y="20" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">GDT 描述</text>
    <text x="210" y="34" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">各组定位</text>

    <rect x="256" y="0" width="86" height="44" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
    <text x="299" y="20" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">Block Bmap</text>
    <text x="299" y="34" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">空闲块位图</text>

    <rect x="346" y="0" width="86" height="44" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
    <text x="389" y="20" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">Inode Bmap</text>
    <text x="389" y="34" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">空闲 inode</text>

    <rect x="436" y="0" width="104" height="44" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.3"/>
    <text x="488" y="20" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">Inode Table</text>
    <text x="488" y="34" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">定长元数据表</text>

    <rect x="544" y="0" width="164" height="44" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.3"/>
    <text x="626" y="20" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">Data Blocks (数据区)</text>
    <text x="626" y="34" text-anchor="middle" font-size="9.5" fill="var(--svg-muted)">文件内容与目录项数组</text>
  </g>
  <text x="415" y="102" text-anchor="middle" font-size="10" fill="var(--svg-muted)">← 单个 Block Group 0（磁盘后续重复 Group 1, Group 2, … 以保持局部性） →</text>

  <!-- Lower: Inode Pointer Tree -->
  <rect x="30" y="120" width="176" height="142" rx="8" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.5"/>
  <text x="118" y="140" text-anchor="middle" font-size="12" font-weight="700" fill="var(--svg-ink)">struct inode (ext2)</text>
  <text x="44" y="160" font-size="10.5" fill="var(--svg-muted)">mode / uid / size / nlink</text>
  <line x1="38" y1="168" x2="198" y2="168" stroke="var(--svg-border)"/>
  <text x="118" y="186" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-ink)">direct[0..11] (12 项)</text>
  <text x="118" y="206" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-accent)">indirect (1 级间接)</text>
  <text x="118" y="226" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-teal)">double_ind (2 级间接)</text>
  <text x="118" y="246" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--svg-amber)">triple_ind (3 级间接)</text>

  <!-- Direct blocks -->
  <line x1="206" y1="182" x2="262" y2="146" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar8)"/>
  <rect x="266" y="124" width="180" height="34" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="356" y="145" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">12 个数据块 → 48 KB (快路径)</text>

  <!-- Single indirect -->
  <line x1="206" y1="202" x2="262" y2="184" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar8)"/>
  <rect x="266" y="166" width="120" height="32" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.2"/>
  <text x="326" y="186" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">1024 个指针</text>
  <line x1="386" y1="182" x2="430" y2="182" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar8)"/>
  <rect x="434" y="166" width="144" height="32" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="506" y="186" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">1024 数据块 → 4 MB</text>

  <!-- Double indirect -->
  <line x1="206" y1="222" x2="262" y2="218" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar8)"/>
  <rect x="266" y="206" width="96" height="26" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="314" y="223" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L1 索引</text>
  <line x1="362" y1="219" x2="394" y2="219" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#ar8)"/>
  <rect x="398" y="206" width="96" height="26" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.2"/>
  <text x="446" y="223" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L2 索引</text>
  <line x1="494" y1="219" x2="526" y2="219" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#ar8)"/>
  <rect x="530" y="206" width="198" height="26" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="629" y="223" text-anchor="middle" font-size="10" fill="var(--svg-ink)">1024² 数据块 → 4 GB</text>

  <!-- Triple indirect -->
  <line x1="206" y1="244" x2="262" y2="250" stroke="var(--svg-accent)" stroke-width="1.5" marker-end="url(#ar8)"/>
  <rect x="266" y="238" width="228" height="26" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.2"/>
  <text x="380" y="255" text-anchor="middle" font-size="10" fill="var(--svg-ink)">L1 → L2 → L3 索引块（3 跳）</text>
  <line x1="494" y1="251" x2="526" y2="251" stroke="var(--svg-accent)" stroke-width="1.4" marker-end="url(#ar8)"/>
  <rect x="530" y="238" width="198" height="26" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.2"/>
  <text x="629" y="255" text-anchor="middle" font-size="10" fill="var(--svg-ink)">1024³ 数据块 → 4 TB</text>
</svg>
```

### 最大单文件大小精确推导

设块大小 $B = 4096\text{ B}$（4 KB），每个块号指针占 $4\text{ B}$，则一个间接索引块可容纳的指针数为 $P = B / 4 = 1024$。在经典的“12 直接 + 1 一级 + 1 二级 + 1 三级”结构下：

$$
\begin{aligned}
S_{\max} &= \left(12 + P + P^2 + P^3\right) \times B \\
&= \left(12 + 1024 + 1024^2 + 1024^3\right) \times 4096 \\
&= 49{,}152\text{ B} + 4\text{ MB} + 4\text{ GB} + 4\text{ TB} \\
&= 4{,}402{,}345{,}721{,}856\text{ B} \approx \mathbf{4.0039\text{ TB}}
\end{aligned}
$$

（注：ext4 改用 **Extent 树**直接描述连续区间 `(起始逻辑块, 长度, 起始物理块)`，既大幅减少大文件的索引元数据，又支持高达 `16 TB` 以上单文件。）

## VFS 四大对象、硬/软链接与零拷贝 `sendfile`

Linux 通过 **VFS（Virtual File System，虚拟文件系统）** 屏蔽 ext4、XFS、tmpfs、procfs 等几十种后端的差异，核心依靠四个对象协同工作（如图 8-2 左半部）：

- **`super_block`**：描述一个已挂载文件系统的全局信息。
- **`inode`**：文件的唯一真实实体（与名字无关）。
- **`dentry`（目录项缓存）**：把路径字符串分量（如 `"etc"`, `"passwd"`）高速映射到 `inode`，避免每次 `open("/a/b/c")` 都重复扫磁盘目录块。
- **`file`**：进程每次调用 `open()` 时创建的打开实例，记录**当前读写偏移量 `f_pos`** 与打开标志（`O_RDONLY` / `O_APPEND`）。注意：`fork()` 后父子进程共享同一个 `file` 结构体（故共享偏移量）；独立 `open()` 两次同一文件则生成两个不同 `file` 但指向同一个 `inode`。

**硬链接 vs 软链接（符号链接）**：
- **硬链接**：在目录里新增一条指向**同一 `inode` 号**的 `dirent`，同时 `inode.nlink++`。不能跨文件系统，不能对目录建硬链接（防成环）。只有当 **`nlink == 0` 且打开引用计数 `i_count == 0`** 时，内核才真正释放数据块——这就是为什么删掉一个正在被 Nginx 写入的 `10 GB` 日志文件后，`df` 空间却毫无变化！
- **软链接**：独立占用一个新 `inode`，数据块里存着目标路径字符串。可以跨分区、指向目录，但目标被删后会变成悬空链接（Dangling Symlink）。

```svg
<!-- caption: 图 8-2：VFS 四大核心对象关联模型（左）与传统 read/write vs 零拷贝 sendfile 数据路径对比（右） -->
<svg viewBox="0 0 760 250" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <marker id="ar8g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-green)"/>
    </marker>
    <marker id="ar8r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--svg-rose)"/>
    </marker>
  </defs>
  <rect x="0" y="0" width="760" height="250" rx="10" fill="var(--svg-bg)"/>
  <line x1="364" y1="18" x2="364" y2="232" stroke="var(--svg-border)" stroke-width="1" stroke-dasharray="4 4"/>

  <!-- Left: VFS objects -->
  <text x="182" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">VFS 四大核心对象指针关系</text>

  <rect x="26" y="54" width="120" height="44" rx="6" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)" stroke-width="1.4"/>
  <text x="86" y="74" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">task→fd[3]</text>
  <text x="86" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">进程描述符表</text>

  <rect x="190" y="54" width="146" height="44" rx="6" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.4"/>
  <text x="263" y="74" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">struct file</text>
  <text x="263" y="90" text-anchor="middle" font-size="10" fill="var(--svg-muted)">f_pos 偏移 / 读写标志</text>

  <line x1="146" y1="76" x2="186" y2="76" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#ar8g)"/>

  <rect x="190" y="126" width="146" height="42" rx="6" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)" stroke-width="1.4"/>
  <text x="263" y="145" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">struct dentry</text>
  <text x="263" y="160" text-anchor="middle" font-size="10" fill="var(--svg-muted)">缓存路径名 "msg.txt"</text>

  <line x1="263" y1="98" x2="263" y2="122" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#ar8g)"/>

  <rect x="190" y="190" width="146" height="42" rx="6" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)" stroke-width="1.4"/>
  <text x="263" y="209" text-anchor="middle" font-size="11" font-weight="700" fill="var(--svg-ink)">struct inode</text>
  <text x="263" y="224" text-anchor="middle" font-size="10" fill="var(--svg-muted)">nlink / size / 数据块</text>

  <line x1="263" y1="168" x2="263" y2="186" stroke="var(--svg-green)" stroke-width="1.6" marker-end="url(#ar8g)"/>

  <rect x="26" y="190" width="120" height="42" rx="6" fill="var(--svg-surface)" stroke="var(--svg-border)" stroke-width="1.3"/>
  <text x="86" y="209" text-anchor="middle" font-size="11" font-weight="600" fill="var(--svg-ink)">super_block</text>
  <text x="86" y="224" text-anchor="middle" font-size="10" fill="var(--svg-muted)">ext4 / tmpfs</text>

  <line x1="190" y1="211" x2="150" y2="211" stroke="var(--svg-green)" stroke-width="1.4" marker-end="url(#ar8g)"/>

  <!-- Right: Zero-copy sendfile -->
  <text x="562" y="26" text-anchor="middle" font-size="13" font-weight="700" fill="var(--svg-ink)">传统 read+write vs 零拷贝 sendfile</text>

  <!-- Traditional -->
  <text x="386" y="54" font-size="11.5" font-weight="700" fill="var(--svg-rose)">① 传统（4 次切换 + 4 次拷贝，2 次 CPU 参与）</text>
  <rect x="386" y="64" width="70" height="36" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="421" y="86" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">磁盘</text>
  <rect x="478" y="64" width="78" height="36" rx="4" fill="var(--svg-accent-soft)" stroke="var(--svg-accent)"/>
  <text x="517" y="86" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Page Cache</text>
  <rect x="578" y="64" width="66" height="36" rx="4" fill="var(--svg-rose-soft)" stroke="var(--svg-rose)"/>
  <text x="611" y="86" text-anchor="middle" font-size="10" fill="var(--svg-ink)">用户缓冲</text>
  <rect x="666" y="64" width="72" height="36" rx="4" fill="var(--svg-amber-soft)" stroke="var(--svg-amber)"/>
  <text x="702" y="86" text-anchor="middle" font-size="10" fill="var(--svg-ink)">Socket/网卡</text>

  <line x1="456" y1="82" x2="475" y2="82" stroke="var(--svg-rose)" stroke-width="1.5" marker-end="url(#ar8r)"/>
  <text x="466" y="114" text-anchor="middle" font-size="9" fill="var(--svg-muted)">DMA</text>
  <line x1="556" y1="82" x2="575" y2="82" stroke="var(--svg-rose)" stroke-width="1.5" marker-end="url(#ar8r)"/>
  <text x="566" y="114" text-anchor="middle" font-size="9" fill="var(--svg-rose)">CPU</text>
  <line x1="644" y1="82" x2="663" y2="82" stroke="var(--svg-rose)" stroke-width="1.5" marker-end="url(#ar8r)"/>
  <text x="654" y="114" text-anchor="middle" font-size="9" fill="var(--svg-rose)">CPU+DMA</text>

  <!-- sendfile zero-copy -->
  <text x="386" y="148" font-size="11.5" font-weight="700" fill="var(--svg-green)">② sendfile + SG-DMA（2 次切换 + 2 次 DMA，0 次 CPU 拷贝）</text>
  <rect x="386" y="160" width="78" height="38" rx="4" fill="var(--svg-surface)" stroke="var(--svg-border)"/>
  <text x="425" y="183" text-anchor="middle" font-size="10.5" fill="var(--svg-ink)">磁盘</text>
  <rect x="502" y="160" width="110" height="38" rx="4" fill="var(--svg-green-soft)" stroke="var(--svg-green)" stroke-width="1.6"/>
  <text x="557" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">Page Cache</text>
  <rect x="650" y="160" width="88" height="38" rx="4" fill="var(--svg-teal-soft)" stroke="var(--svg-teal)" stroke-width="1.6"/>
  <text x="694" y="183" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--svg-ink)">网卡 (DMA)</text>

  <line x1="464" y1="179" x2="498" y2="179" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#ar8g)"/>
  <text x="481" y="214" text-anchor="middle" font-size="9.5" fill="var(--svg-green)">DMA</text>
  <line x1="612" y1="179" x2="646" y2="179" stroke="var(--svg-green)" stroke-width="2" marker-end="url(#ar8g)"/>
  <text x="629" y="214" text-anchor="middle" font-size="9.5" fill="var(--svg-green)">SG-DMA 描述符</text>
</svg>
```

## 崩溃一致性与 Journaling 日志三模式

向一个文件追加 1 个数据块至少需要修改 3 处磁盘结构：`块位图（置 1）`、`inode（size++ 并填新块号）`、`数据块（写入真实内容）`。如果在完成任意一半时突然拔掉电源，文件系统就会惨遭破坏——例如 inode 已指向该块但位图还是 0（以后会被分配给别的文件导致串写！），或者位图是 1 但 inode 没挂上（永久空间泄漏）。

现代文件系统（ext3/ext4, XFS, NTFS）引入 **Journaling（预写日志，WAL）**：在真正改动磁盘主数据结构（Checkpoint）之前，先把事务写入一段顺序连续的日志区并打上 `Commit` 提交标记。崩溃重启时只需重放（Replay）已提交的日志事务即可瞬间恢复一致，无需耗时几小时全盘 `fsck`！ext4 提供三种日志模式权衡：

| 日志模式 | 日志中记录什么 | 崩溃后一致性与内容风险 | 性能 / 写放大 |
| --- | --- | --- | --- |
| **`writeback`** | 仅元数据 | 元数据一致，但**数据块可能还是旧垃圾或零** | 最快（写 1 次数据） |
| **`ordered`（默认）** | 仅元数据，但**强制先落盘数据块再写 Commit** | 元数据与文件新内容一致 | 折中优秀 |
| **`journal`** | 元数据 + **全部数据块** | 最强（原子全量回滚），适合关键小库 | 最慢（所有数据双写 2 次） |

### 超越日志：CoW 文件系统（Btrfs / ZFS / APFS）与 Extent 树

Journaling 的本质仍是“原地修改（In-place Update）+ 额外重放保护”。另一大流派 **Copy-on-Write（写时复制）文件系统**（如 ZFS、Btrfs、苹果 APFS）彻底抛弃了原地覆盖：每次修改数据块和各级索引树节点时，都在磁盘空闲处写出一条**新的块链**，最后原子地切换根超级块指针（Uberblock）。这种设计天生免疫于崩溃半写损坏（Write Hole），还顺手送上了**瞬时零拷贝快照（Snapshot）**与端到端数据校验和（Checksum）静默损坏修复。

同样地，传统 ext2/ext3 面对一个 `100 GB` 连续大文件时，光间接指针块就要消耗约 `100 MB` 元数据！**ext4 的 Extent 树**把连续物理区间压缩成一条仅 **12 字节**的描述符 `(ee_block 起始逻辑块, ee_len 连续长度, ee_start 起始物理块)`：一个单独的 Extent 最长就能直接代表 `128 MB` 连续数据，不仅将大文件元数据压缩千倍，更让删除超大文件（`rm`）耗时从数秒骤降到几毫秒！

### Page Cache 脏页回写、路径解析与磁盘 I/O 调度

除了日志与索引，内核在 VFS 与块设备驱动之间还部署了两道关键性能优化闸门：

1. **Page Cache 异步回写（Writeback）与双水位线**：当你调用 `write()` 返回 `0` 时，数据**绝大多数情况下尚未真正落盘**，而是仅写入了内存里的 Page Cache 并把该页标记为 **Dirty（脏页）**。后台内核线程 `flusher` 遵循两条系统水位线控制回写节奏：
   - 脏页占可用内存达到 **`vm.dirty_background_ratio`（默认 10%）**：唤醒后台线程悄悄异步刷盘，业务进程完全无感；
   - 脏页飙升突破 **`vm.dirty_ratio`（默认 20%）**：强制**阻塞调用 `write()` 的业务线程本身**亲自限速同步刷盘（防止内存瞬间被未落盘数据撑爆或掉电丢失过量数据），这也是很多高并发写服务每隔几十秒出现一次短暂卡顿毛刺的幕后元凶！
2. **逐级路径解析与权限检查**：打开 `/var/log/syslog` 时，VFS 必须从根目录 `/`（固定为 `inode 2`）出发，先在哈希表组织的 `dentry` 缓存中查找 `"var"`（未命中则读根目录数据块并填缓存），检查当前进程对该目录是否具有执行位（`x` 代表穿越目录权限），再依次查 `"log"` 和 `"syslog"`。注意：**删除某个文件（`unlink`）检查的是其父目录的写权限（`w`），而非该文件自身的权限**——因为删除动作修改的其实是父目录里的 `dirent` 数组！
3. **块层 I/O 调度器演进**：对机械盘，内核通过合并相邻请求和电梯算法（如 **`mq-deadline`** 设置读写最长饥饿截止时间、**`BFQ`** 面向桌面交互提供公平带宽）大幅压缩磁头来回折返；而对无机械寻道延迟的超高速 NVMe SSD，调度器通常直接切换为近乎直通的 **`none`** 模式，把珍贵的 CPU 周期留给业务线程。
4. **缓冲 I/O vs 直接 I/O（`O_DIRECT`）与 `fsync` 语义**：普通 `write()` 经由 Page Cache 合并延迟写，极大吞吐小块顺序追加；但 MySQL InnoDB 等自带缓冲池的数据库若走缓冲 I/O，就会造成**双重缓存（Double Buffering）**——同一张热数据页同时霸占数据库内存池与内核 Page Cache，既浪费一半物理 RAM 又增加一次 CPU 拷贝！因此数据库往往传 `O_DIRECT` 绕过 Page Cache 直接 DMA 落盘（要求用户缓冲区地址、长度与文件偏移严格按扇区/4 KB 对齐）。同时记住：**`fsync(fd)` 只保证文件内容与元数据落盘，若新建了文件，还必须对父目录调用 `fsync(dir_fd)`** 才能确保断电后文件名不消失！
5. **inode 与数据块比例调优（`mkfs.ext4 -i`）**：格式化分区时 ext4 默认大约每 `16 KB` 数据空间分配 1 个 inode。如果某块 `1 TB` 磁盘专门存放海量 `1 KB` 缩略图或邮件小文件，按默认参数会生成约 6,700 万个 inode——还没写满一半容量，inode 就提前告罄报 `No space left on device`；反之存放动辄 `10 GB` 视频大文件的归档盘，则应调大 `bytes-per-inode` 减少浪费在静态 inode 表上的空间。

## 完整可运行代码：极简 inode 文件系统内存镜像模拟器

下面的 C 程序精准复现了参考教学内核（`os-tutorial` 第 12 章）的磁盘布局（`superblock` + `inode` 表 + 块位图 + `dirent` 目录项 + 读写接口）并演示“硬链接删除不立刻丢数据”的内核语义。

```c
/* mini_fs.c —— 在内存中模拟 ext2/教学内核极简 inode 文件系统 */
#include <stdio.h>
#include <stdint.h>
#include <string.h>

#define FS_MAGIC   0x6D6B6673U   /* "mkfs" */
#define BLOCK_SIZE 512
#define NBLOCKS    128
#define NINODES    16
#define NDIRECT    12

#define SB_BLOCK    1
#define INODE_BLOCK 2
#define BMAP_BLOCK  3
#define DATA_START  4

struct superblock {
    uint32_t magic;
    uint32_t nblocks;
    uint32_t ninodes;
};

struct inode {
    uint16_t type;               /* 0=空闲 1=文件 2=目录 */
    uint16_t nlink;              /* 硬链接计数 */
    uint32_t size;
    uint32_t blocks[NDIRECT];
};

struct dirent {
    uint16_t inum;
    char     name[28];
    uint16_t pad;
};

static uint8_t disk[NBLOCKS][BLOCK_SIZE];

static struct inode *get_inode(int inum) {
    return ((struct inode *)disk[INODE_BLOCK]) + inum;
}

static int balloc(void) {
    for (int b = DATA_START; b < NBLOCKS; b++) {
        int byte = b / 8, bit = b % 8;
        if ((disk[BMAP_BLOCK][byte] & (1 << bit)) == 0) {
            disk[BMAP_BLOCK][byte] |= (uint8_t)(1 << bit);
            memset(disk[b], 0, BLOCK_SIZE);
            return b;
        }
    }
    return -1;
}

static void bfree(int b) {
    disk[BMAP_BLOCK][b / 8] &= (uint8_t)~(1 << (b % 8));
}

static void fs_format(void) {
    memset(disk, 0, sizeof(disk));
    struct superblock *sb = (struct superblock *)disk[SB_BLOCK];
    sb->magic = FS_MAGIC;
    sb->nblocks = NBLOCKS;
    sb->ninodes = NINODES;
    /* 初始化根目录 inode 1 */
    struct inode *root = get_inode(1);
    root->type = 2;
    root->nlink = 1;
    root->blocks[0] = (uint32_t)balloc();
}

static int fs_link_root(const char *name, int inum) {
    struct inode *root = get_inode(1);
    struct dirent *de = (struct dirent *)disk[root->blocks[0]];
    for (int i = 0; i < BLOCK_SIZE / (int)sizeof(struct dirent); i++) {
        if (de[i].inum == 0) {
            de[i].inum = (uint16_t)inum;
            strncpy(de[i].name, name, 27);
            get_inode(inum)->nlink++;
            root->size += (uint32_t)sizeof(struct dirent);
            return 0;
        }
    }
    return -1;
}

static int fs_create(const char *name, const char *content) {
    int inum = -1;
    for (int i = 2; i < NINODES; i++) {
        if (get_inode(i)->type == 0) { inum = i; break; }
    }
    if (inum < 0) return -1;
    struct inode *in = get_inode(inum);
    in->type = 1;
    in->nlink = 0;
    in->size = (uint32_t)strlen(content);
    int b = balloc();
    in->blocks[0] = (uint32_t)b;
    memcpy(disk[b], content, in->size);
    fs_link_root(name, inum);
    return inum;
}

static int fs_lookup(const char *name) {
    struct inode *root = get_inode(1);
    struct dirent *de = (struct dirent *)disk[root->blocks[0]];
    for (int i = 0; i < BLOCK_SIZE / (int)sizeof(struct dirent); i++) {
        if (de[i].inum != 0 && strcmp(de[i].name, name) == 0)
            return de[i].inum;
    }
    return -1;
}

static int fs_unlink(const char *name) {
    struct inode *root = get_inode(1);
    struct dirent *de = (struct dirent *)disk[root->blocks[0]];
    for (int i = 0; i < BLOCK_SIZE / (int)sizeof(struct dirent); i++) {
        if (de[i].inum != 0 && strcmp(de[i].name, name) == 0) {
            int inum = de[i].inum;
            de[i].inum = 0;
            struct inode *in = get_inode(inum);
            if (--in->nlink == 0) {
                bfree((int)in->blocks[0]);
                memset(in, 0, sizeof(*in));
                printf("[unlink] '%s': nlink=0 -> freed inode %d & data block\n", name, inum);
            } else {
                printf("[unlink] '%s': nlink=%u -> inode %d kept alive!\n", name, in->nlink, inum);
            }
            return 0;
        }
    }
    return -1;
}

int main(void) {
    fs_format();
    int inum = fs_create("msg.txt", "hello from inode disk!");
    fs_link_root("msg_hard.txt", inum);  /* 创建硬链接指向同一个 inode */

    printf("lookup msg.txt=%d  msg_hard.txt=%d\n", fs_lookup("msg.txt"), fs_lookup("msg_hard.txt"));
    fs_unlink("msg.txt");
    struct inode *in = get_inode(fs_lookup("msg_hard.txt"));
    printf("read via msg_hard.txt: \"%.*s\"\n", (int)in->size, (char *)disk[in->blocks[0]]);
    fs_unlink("msg_hard.txt");
    return 0;
}
```

```bash
gcc -Wall -Wextra -O2 mini_fs.c -o mini_fs
./mini_fs
```

```text
lookup msg.txt=2  msg_hard.txt=2
[unlink] 'msg.txt': nlink=1 -> inode 2 kept alive!
read via msg_hard.txt: "hello from inode disk!"
[unlink] 'msg_hard.txt': nlink=0 -> freed inode 2 & data block
```

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| `rm` 删掉了几十 GB 的日志文件，但 `df -h` 显示磁盘依然 100% 满 | 进程仍持有打开的 `fd`（`i_count > 0`），inode 和数据块暂不回收 | 用 `lsof +L1` 找出现存 `(deleted)` 进程并重启或 `> /proc/<pid>/fd/<n>` 截断 |
| 磁盘明明还有 100 GB 空闲空间，却报错 `No space left on device` | **inode 耗尽**（存在数百万个 0~100 B 小文件，而 `df -h` 只看数据块比例） | 用 `df -i` 排查 inode 使用率；合并小文件归档或重格式化调高 inode 密度 |
| 断电重启后新写入的配置文件变成了 0 字节 | 写文件时未先写临时文件并 `fsync()` + `rename()`，仅停留在易失的 Page Cache 里 | 关键持久化遵循“写 tmp → `fsync(fd)` → `rename` 原子替换 → `fsync(dir_fd)`” |
| 裸机 ATA PIO 探测硬盘时无限死循环卡在 `ata_wait_not_busy()` | 该通道无盘，浮空总线读回全 1 字节 `0xFF`（`BSY` 位永为 1） | 轮询前先判断 `if (status == 0xFF) return NO_DEVICE;` |

## 本章小结

本章走通了数据落盘与持久化的完整栈：机械硬盘受制于寻道与旋转延迟，逼迫操作系统演化出局部性极强的 ext2/ext4 块组、DMA 中断传输与 Page Cache；inode 通过“12 直接 + 多级间接块”（及 ext4 Extent）兼顾小文件快路径与 TB 级大文件上限；VFS 四大对象解耦了路径名、打开偏移量与物理文件实体；Journaling（尤其是 `ordered` 模式）守住了断电崩溃一致性，而 `sendfile` + SG-DMA 彻底省去了高吞吐文件服务中无意义的 CPU 拷贝。

至此，我们已经把 **Boot、进程线程、中断系统调用、CPU 调度、并发锁、虚拟内存分页、页面置换、文件系统与 I/O** 全部底层积木造齐！最后的 **第 9 章**，我们将向上跃升到现代云原生的核心抽象——**Linux Namespace / cgroup v2 / OverlayFS**，并亲手把敲下 `ls` 到像素上屏的全链路串成一体，完成一个综合迷你 OS 模拟器！

## 动手练习与思考题

1. **1 KB 块经典 inode 最大文件大小**：若某早期 ext2 分区采用块大小 $B = 1\text{ KB}$（1024 B）、块号指针 `4 B`，inode 同样包含 `12` 个直接块以及 1/2/3 级间接块各一个，求最大单文件大小（精确到 GB）。

<details>
<summary>参考答案与解题思路</summary>

每个索引块容纳指针数 $P = 1024 / 4 = 256$。因此：

$$
\begin{aligned}
S_{\max} &= (12 + 256 + 256^2 + 256^3) \times 1024 \\
&= (12 + 256 + 65{,}536 + 16{,}777{,}216) \times 1024 \\
&= 17{,}247{,}252{,}480\text{ B} \approx \mathbf{16.06\text{ GB}}
\end{aligned}
$$

对比正文 4 KB 块下的 `4.0039 TB`：块大小仅翻 4 倍，最大单文件容量却暴涨了约 **`256` 倍**（因为主导项是 $P^3 B \propto B^4$）！

</details>

2. **机械盘 vs SSD 批处理效率**：假设一台服务器要顺序读取 `10 MB` 文件，在 7200 RPM 机械盘（寻道 8 ms、旋转 4.17 ms、顺序带宽 150 MB/s）上，对比“一次性连续读取”与“随机拆成 2560 个不相邻 4 KB 块读取”的总耗时差距是多少倍？

<details>
<summary>参考答案与解题思路</summary>

- **连续读取 10 MB**：只需 1 次寻道+旋转 + 传输耗时 = $12.17 + \frac{10}{150}\times 1000 \approx \mathbf{78.8\text{ ms}}$。
- **随机拆成 2560 块（4 KB）**：每块约 $12.20\text{ ms}$，总耗时 $2560 \times 12.20 \approx \mathbf{31{,}232\text{ ms}} \approx 31.2\text{ s}$。

性能相差接近 **`400` 倍**！这就是为什么文件系统与数据库（如 LSM-Tree）宁可多做后台 Compaction 也要把随机写转为顺序写。

</details>

3. **读取大文件偏移量需要几次磁盘 I/O？** 在 `B = 4 KB`、`4 B` 指针的 ext2 系统中（假设 inode 已经在内存，但没有任何数据块或索引块在缓存里），读取文件偏移 `100 MB` 处的 1 个字节，需要额外发起多少次磁盘块读取？

<details>
<summary>参考答案与解题思路</summary>

1. 计算逻辑块号：`offset = 100 MB = 25,600` 块（4 KB/块）。
2. 直接块覆盖块号 `0..11`（前 `48 KB`）。
3. 一级间接覆盖 `12..1035`（共 1024 块，约 `4.047 MB`）。
4. 二级间接覆盖 `1036 .. (1035 + 1024²) = 1036 .. 1,049,611`。逻辑块号 `25,600` 恰好落在**二级间接**范围内！

因此读取该字节共需 **`3` 次**磁盘读 I/O：读 L1 二级索引块 → 读 L2 一级索引块 → 读目标数据块。

</details>

4. **原子替换文件的 `rename` 设计**：如果直接用 `open("config.json", O_WRONLY|O_TRUNC)` 覆盖写入配置文件时断电，原文件可能全丢变为 0 字节。为什么工程标准方案是“写 `config.json.tmp` → `fsync()` → `rename()`”？

<details>
<summary>参考答案与解题思路</summary>

`rename()` 在同一文件系统内是**原子更新目录项指向**的操作：若在写 `tmp` 或 `fsync` 途中崩溃，旧的 `config.json` 目录项依然稳稳指向完好无损的旧 inode；只有新数据全部安全落盘后，`rename` 才在日志事务里一步切换名字指针。因此崩溃重启后要么看到完整旧文件，要么看到完整新文件，绝不会出现损坏半成品。

</details>
