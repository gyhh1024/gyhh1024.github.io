---
category: 计算机核心课程
date: 2026-12-23
draft: false
series: operating-systems
series_order: 8
series_title: 操作系统
tags: [操作系统, 文件系统, 块IO]
title: 操作系统 08 · 文件系统、inode、日志崩溃一致性与块 I/O
summary: 从 inode、目录项与页缓存讲清文件怎样真正落盘、断电时日志怎样保证一致；附 df -i、lsof +L1、strace、iostat 排错命令、手写一个迷你 inode 文件系统和原子替换实战。
---

## 本章目标与前置知识

上一章里，`mmap` 映射的文件页和 Swap 换出的匿名页最终都要落到磁盘上。这一章往下问：磁盘上的 0/1 扇区是怎么变成"有名字、有权限、有目录树"的文件的？`write()` 返回成功就代表数据安全了吗？如果写到一半突然断电，文件系统靠什么不变成一个自相矛盾的烂摊子？这些问题在后端、数据库、嵌入式存储和容器镜像里天天出现。

阅读并完成本章练习后，你应当能够：

- 说清 inode、目录项、`file`、`dentry` 与 VFS 四大对象的关系，解释硬链接/软链接，以及"删了文件但 `df` 不降"的真实原因。
- 算清 12 直接块 + 一/二/三级间接索引下的最大单文件大小与读某个偏移所需的磁盘 I/O 次数，理解 ext4 extent 的改进。
- 写出"写临时文件 → `fsync` → `rename` → `fsync` 父目录"的原子替换代码，知道 `write()` 返回不等于持久化。
- 解释 Journaling 三种模式（`writeback`/`ordered`/`journal`）、CoW 文件系统、Page Cache 回写、`O_DIRECT` 与 `sendfile` 零拷贝各自的取舍。
- 用 `df -h`/`df -i`、`stat`、`lsof +L1`、`strace`、`iostat`、`dmesg` 排查磁盘满、inode 满、文件消失、I/O 延迟和掉电丢数据。
- 面试时能答 inode、硬软链接、删除已打开文件、日志模式、`fsync`/`rename`、`sendfile` 与 Page Cache。

**前置知识**：已理解 [第 3 章](operating-systems-03-interrupt-syscall.md) 的端口 I/O 与中断、[第 7 章](operating-systems-07-page-replacement-mmap.md) 的 Page Cache 与 `mmap`。

## 程序员视角：这章用在哪

**后端与数据库：持久化语义、原子替换和 I/O 调优全靠这一章。** 你是否见过：`df -h` 明明还有 100 GB，服务却报 `No space left on device`（多半是 inode 耗尽）；`rm` 删掉了几十 GB 的日志，`df` 却纹丝不动（进程还拿着已删除文件的 `fd`）；或者每次发版改配置，直接 `open(O_TRUNC)` 覆盖，断电后文件变成 0 字节。数据库的 WAL、消息队列的顺序写、配置中心的原子替换，本质上都在处理"写到一半崩了怎么办"：先写日志/临时文件、`fsync` 落盘、再用原子 `rename` 切换；MySQL InnoDB、PostgreSQL 这类自带缓冲池的数据库还会用 `O_DIRECT` 绕过 Page Cache，避免同一页在数据库缓冲池和内核缓存里各存一份。`sendfile`/`splice` 则是 Nginx、Kafka 这类高吞吐文件服务减少 CPU 拷贝的常用手段。

**数据、AI、音视频与嵌入式：大文件顺序读写、掉电一致性和闪存寿命是硬约束。** 数据平台读取几十 GB 的 Parquet/Arrow 文件、AI 训练加载海量样本、视频服务把文件直接推给网卡，关注的往往是"顺序吞吐、预读、零拷贝、Page Cache 命中"，而不是随机小 I/O；反过来，嵌入式设备上的 FAT/exFAT、LittleFS、UBIFS 要面对频繁掉电和 Flash 写放大，每次 `fsync` 都意味着等待闪存真正编程完成，日志/CoW/掉电检测的设计直接决定设备会不会变砖。做端侧存储或 IoT 固件时，你会频繁遇到"数据写了一半、设备断电、重启后文件系统损坏"的现场；理解 journaling 与 CoW 的差别，能帮你决定是"定期 `fsync` + 可恢复日志"还是"换成掉电安全的文件系统"。

**排错、安全与面试：`strace` 看系统调用顺序，是最直接的证据。** 排查"文件内容丢了"时，光看应用日志没用，要看 `write`、`fsync`、`rename` 的真实顺序；排查磁盘慢时，要把 `iostat` 的 `await`/`%util`、`dmesg` 的 I/O error、`mount` 的挂载选项一起看。面试里"inode 是什么""硬链接和软链接区别""`write` 之后数据在哪""`fsync` 和 `fdatasync` 区别""`sendfile` 为什么快"都是高频题，而且很容易被追问"那断电呢""`rename` 能跨分区吗""`fsync` 目录是干什么的"。

这几类问题，本章能直接帮你：

- 看到 `No space left` 时，先查 `df -h` 还是 `df -i`，还是 `lsof +L1`，不再盲删文件。
- 给"关键配置/证书/索引文件"写出真正的原子替换逻辑，并说明每一步为什么必要。
- 解释写入延迟、`fsync` 卡顿、Page Cache 占用高、`O_DIRECT` 对齐错误这些现象。
- 在嵌入式/容器场景里，判断当前文件系统是否满足掉电一致性要求，知道哪些环节可以省、哪些不能省。
- 面试时把 inode → 目录项 → VFS → Page Cache → journaling → 零拷贝串成一条线，并各举一个工程例子。

**哪些细节可以先跳过**：机械盘的 CHS 寻址、ATA PIO 的每一个寄存器位、ext4 块组/超级块备份的精确偏移、日志校验和与恢复代码、以及具体文件系统（XFS/Btrfs/ZFS/F2FS）的全部特性差异。知道"机械盘怕随机、NVMe 怕队列不深、日志怕写放大、CoW 怕碎片"这些结论和验证方法就够了；真要换文件系统，先看 workload 和兼容性，再看 benchmark。

## 磁盘物理模型、LBA 与块 I/O 传输

块设备对操作系统呈现的抽象极其朴素：**一块按固定扇区（512 B 或 4 KB）连续编号的字节数组**。现代接口统一采用 **LBA（Logical Block Addressing）** 逻辑块号（如 ATA LBA28 支持 2 的 28 次方个扇区 ≈ 128 GB，LBA48 可达 128 PB），淘汰了古老的 CHS（柱面/磁头/扇区）三维寻址。

### 机械盘 I/O 延迟手算

假设一块 7200 RPM（转/分）的传统机械硬盘，平均寻道时间 `8 ms`，持续顺序传输率 `150 MB/s`。随机读取一个 4 KB 块，耗时大约是"寻道 + 半圈旋转 + 传输"：

<details>
<summary>数学推导（可选看）：机械盘随机 4 KB 读取的延迟拆解</summary>

1. **平均旋转延迟**（半圈耗时）：

$$
T_{\text{rot}} = \frac{1}{2} \times \frac{60\text{ s}}{7200} = \frac{1}{2} \times 8.33\text{ ms} \approx 4.17\text{ ms}
$$

2. **数据传输时间**：

$$
T_{\text{xfer}} = \frac{4\text{ KB}}{150 \times 1024\text{ KB/s}} \approx 0.026\text{ ms}
$$

3. **总耗时**：$T_{\text{seek}} + T_{\text{rot}} + T_{\text{xfer}} \approx 8 + 4.17 + 0.026 = \mathbf{12.20\text{ ms}}$，折合随机 4K IOPS 仅约 **82**。

对比：现代 NVMe SSD 随机 4K 通常只需几十微秒、IOPS 可达数十万量级（具体看型号、队列深度与负载）。机械盘上约 **99.8%** 的时间花在移动磁头和等盘片旋转上，传输只占零头——这正是文件系统追求连续分配、块组局部性与 Page Cache 预读合并的根本原因。

</details>

结论：传统机械盘随机读一个 4 KB 块约 `12.2 ms`（约 82 IOPS），而 NVMe SSD 是几十微秒级、数十万 IOPS。对机械盘而言，**99.8% 的时间都浪费在移动磁头和等盘片旋转上**——这也是为什么数据库和文件系统宁可多做后台合并，也要把随机写尽量变成顺序写。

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

（这段代码是内核/驱动片段，依赖 `inb`/`outb`/`inw` 端口 I/O 封装与教学内核环境，不能作为用户态程序独立编译；这里重点看寄存器顺序与轮询条件。）

PIO 的致命缺陷是 **CPU 亲力亲为搬运每个字节并空转等待**。生产级内核普遍采用 **DMA（Direct Memory Access）**：CPU 仅通过寄存器告诉磁盘控制器"目标物理内存地址与字节数"，控制器绕过 CPU 直接走内存总线搬完数据后发一条 IRQ 中断通知 CPU 收尾。而从机械盘演进到 **NVMe SSD** 后，老旧单队列 SATA 接口成为瓶颈；NVMe 直接走 PCIe 通道，规范允许大量成对的提交/完成队列（SQ/CQ，具体上限看设备与内核配置，常见支持数千到数万级），让多个 CPU 核心各自提交 I/O 而减少全局锁竞争。Linux 侧配合 `blk-mq` 多队列层与异步接口 **`io_uring`**（Linux 5.1+，用共享环形缓冲减少系统调用），把随机 4K 吞吐推升至百万级 IOPS 量级。

对程序员来说，不必背寄存器，但要记住三条结论：**小块随机 I/O 怕寻道/协议开销，大块顺序 I/O 才吃得饱带宽；队列越深越能掩盖延迟；同步阻塞 I/O 的线程模型在慢设备上会迅速耗尽线程池**。这也解释了为什么高吞吐存储服务会选异步 I/O、`io_uring` 或批量提交，而不是"每读一个块开一个线程"。

## 文件系统布局、inode 多级索引与容量推导

操作系统要把扁平的扇区数组变成有名字、有权限、有目录树的文件集合，核心设计哲学是**数据与元数据分离**：每个文件拥有唯一一张身份证 **`inode`（Index Node）**（存储类型、权限、大小、链接数、时间戳以及**数据块号指针列表**），而**目录本身也是一种特殊文件**，其数据块里存着一张 `<文件名, inode号>` 映射表（`dirent`）。

- **教学内核极简布局（`os-tutorial` 第 12 章，8 MB 镜像 / 512 B 块）**：Block 0 保留 → Block 1 `superblock`（魔数 `0x6D6B6673`）→ Block 2–65 `inode 表`（1024 × 32 B）→ Block 66–69 `块位图` → Block 70+ `数据区`。
- **真实 ext2/ext4 布局**：把磁盘切分成多个独立的 **Block Group（块组）**（如每组 128 MB），每个块组自带一份冗余/本地的 `Superblock`、`Group Descriptor`、位图、inode 表与数据块，确保一个文件的 inode 与数据块尽量落在同一个物理柱面组内，极大缩短磁头寻道距离（如图 8-1）。

<details>
<summary>数学推导（可选看）：教学镜像布局的算术校验与 ext4 的扩张</summary>

每块 512 B 时，1024 个 `struct inode`（每项 32 B）恰好占 $1024 \times 32 / 512 = 64$ 块，即 Block `2..65`；4 块位图共 $4 \times 512 \times 8 = 16{,}384$ 位，恰好一对一覆盖整个 8 MB 镜像的 $8 \times 1024 \times 1024 / 512 = 16{,}384$ 个扇区块。布局严丝合缝，没有"算错了但对不上"的余量。

在真实的文件系统中，inode 要大得多：ext2 为 128 B，ext4 默认 **256 B**（教学内核简化为 32 B）；ext4 额外容纳纳秒级时间戳 `crtime`、扩展属性 `xattr`、SELinux 安全上下文标签与内联 Extent 树根。块大小默认提升到 4 KB，同时把 `Superblock` 的备份稀疏分布在 `0, 1, 3, 5, 7, 9, 25...` 等少数块组里（`sparse_super` 特性）以防单点坏道又能节省空间。inode 表是定长的：格式化时一次性划出，所以"数据区还有空间但 inode 用完"是完全可能的。

</details>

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

设块大小 `B = 4096 B`（4 KB），每个块号指针占 `4 B`，则一个间接索引块可容纳的指针数为 `P = B / 4 = 1024`。在经典的"12 直接 + 1 一级 + 1 二级 + 1 三级"结构下，最大单文件大小为：

$$
S_{\max} = \left(12 + P + P^2 + P^3\right) \times B
$$

<details>
<summary>数学推导（可选看）：4 KB 块下 12+1+2+3 级索引的最大文件大小与 ext4 extent 的改进</summary>

把 $B = 4096\text{ B}$、$P = 4096/4 = 1024$ 代入：

$$
\begin{aligned}
S_{\max} &= \left(12 + P + P^2 + P^3\right) \times B \\
&= \left(12 + 1024 + 1024^2 + 1024^3\right) \times 4096 \\
&= 49{,}152\text{ B} + 4\text{ MB} + 4\text{ GB} + 4\text{ TB} \\
&= 4{,}402{,}345{,}721{,}856\text{ B} \approx \mathbf{4.0039\text{ TB}}
\end{aligned}
$$

三项的直觉：直接块覆盖前 48 KB；一级间接覆盖 1024 个数据块 = 4 MB；二级间接覆盖 $1024^2$ 个数据块 = 4 GB；三级间接覆盖 $1024^3$ 个数据块 = 4 TB。注意指针块本身也要占磁盘空间，且读文件时要额外 I/O（见练习 3）。

ext4 改用 **Extent 树**：用 `(起始逻辑块, 连续长度, 起始物理块)` 描述一段连续区间，一个 Extent 最长可表示 128 MB 连续数据，大文件的索引元数据大幅减少，支持的单文件上限也提高到约 16 TB（4 KB 块时，具体受文件系统和块大小影响）。由于连续区间被合并，删除/截断一个大文件也不必逐个释放成千上万个间接块指针。

</details>

结果：4 KB 块、4 B 指针、经典间接索引结构下最大单文件约 **4.0039 TB**；ext4 用 Extent 树把连续区间合并描述，单文件上限提升到约 16 TB（4 KB 块），同时显著减少大文件的索引元数据。

## VFS 四大对象、硬/软链接与零拷贝 `sendfile`

Linux 通过 **VFS（Virtual File System，虚拟文件系统）** 屏蔽 ext4、XFS、tmpfs、procfs 等几十种后端的差异，核心依靠四个对象协同工作（如图 8-2 左半部）：

- **`super_block`**：描述一个已挂载文件系统的全局信息。
- **`inode`**：文件的唯一真实实体（与名字无关）。
- **`dentry`（目录项缓存）**：把路径字符串分量（如 `"etc"`, `"passwd"`）高速映射到 `inode`，避免每次 `open("/a/b/c")` 都重复扫磁盘目录块。
- **`file`**：进程每次调用 `open()` 时创建的打开实例，记录**当前读写偏移量 `f_pos`** 与打开标志（`O_RDONLY` / `O_APPEND`）。注意：`fork()` 后父子进程共享同一个 `file` 结构体（故共享偏移量）；独立 `open()` 两次同一文件则生成两个不同 `file` 但指向同一个 `inode`。

**硬链接 vs 软链接（符号链接）**：

- **硬链接**：在目录里新增一条指向**同一 `inode` 号**的 `dirent`，同时 `inode.nlink++`。不能跨文件系统，不能对目录建硬链接（防成环）。只有当 **`nlink == 0` 且打开引用计数 `i_count == 0`** 时，内核才真正释放数据块——这就是为什么删掉一个正在被 Nginx 写入的 `10 GB` 日志文件后，`df` 空间却毫无变化！
- **软链接**：独立占用一个新 `inode`，数据块里存着目标路径字符串。可以跨分区、指向目录，但目标被删后会变成悬空链接（Dangling Symlink）。

**从 `read`/`write` 到零拷贝 `sendfile`**：传统"读文件再发网络"要经过 `read(fd, buf, n)` 和 `write(sock, buf, n)` 两次系统调用，数据被搬四趟——DMA 从磁盘到 Page Cache、CPU 从 Page Cache 到用户缓冲、CPU 从用户缓冲到 socket 缓冲、DMA 从 socket 缓冲到网卡；同时有 4 次用户态/内核态切换。`sendfile(out_fd, in_fd, &offset, count)` 让内核直接把文件页描述符交给 socket，配合支持 scatter-gather 的网卡（SG-DMA），数据变成 2 次 DMA（磁盘→Page Cache、Page Cache→网卡）+ 2 次切换，**CPU 拷贝降到 0 次**。这就是 Nginx 静态文件、Kafka 日志段传输喜欢零拷贝的原因。注意它的适用条件：典型是"文件 → socket"；如果要 TLS 加密、压缩、协议封装或需要修改数据，用户态仍然要碰数据，零拷贝的收益会打折；文件到文件的批量复制可用 `copy_file_range`（Linux 4.5+），走 pipe 的转发可用 `splice`（Linux 2.6.17+），socket 发送侧还有 `MSG_ZEROCOPY`（Linux 4.14+，需要驱动支持，且要用完成通知确认发送完成）。这些接口不是"免费加速键"，要结合内核版本、文件系统、网卡能力和回退路径一起评估。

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

> **怎么选**：绝大多数业务用默认 `ordered` 即可；对数据一致性要求极高、写入量不大的元数据型小库可以评估 `journal`（注意写放大）；`writeback` 只适合"元数据一致即可、丢失新数据可接受"的场景，比如某些可重建的缓存或临时文件。挂载参数可用 `mount -o data=ordered` 查看/调整，改之前先确认文件系统支持与业务容忍度。

### 超越日志：CoW 文件系统（Btrfs / ZFS / APFS）与 Extent 树

Journaling 的本质仍是"原地修改（In-place Update）+ 额外重放保护"。另一大流派 **Copy-on-Write（写时复制）文件系统**（如 ZFS、Btrfs、苹果 APFS）彻底抛弃了原地覆盖：每次修改数据块和各级索引树节点时，都在磁盘空闲处写出一条**新的块链**，最后原子地切换根超级块指针（Uberblock）。这种设计天生免疫于崩溃半写损坏（Write Hole），还顺手送上了**瞬时零拷贝快照（Snapshot）**与端到端数据校验和（Checksum）静默损坏修复。代价是写放大、碎片和垃圾回收（GC）开销，长期随机写后可能需要 balance/scrub；这也是为什么"CoW 文件系统不一定比 ext4 快"——要看负载。

同样地，传统 ext2/ext3 面对一个 `100 GB` 连续大文件时，光间接指针块就要消耗约 `100 MB` 元数据！**ext4 的 Extent 树**把连续物理区间压缩成一条仅 **12 字节**的描述符 `(ee_block 起始逻辑块, ee_len 连续长度, ee_start 起始物理块)`：一个单独的 Extent 最长就能直接代表 `128 MB` 连续数据，不仅将大文件元数据压缩千倍，更让删除超大文件（`rm`）耗时从数秒骤降到几毫秒！

### Page Cache 脏页回写、路径解析与磁盘 I/O 调度

除了日志与索引，内核在 VFS 与块设备驱动之间还部署了两道关键性能优化闸门：

1. **Page Cache 异步回写（Writeback）与双水位线**：当你调用 `write()` 返回时，数据**绝大多数情况下尚未真正落盘**，而是仅写入了内存里的 Page Cache 并把该页标记为 **Dirty（脏页）**。后台内核线程 `flusher` 遵循两条系统水位线控制回写节奏：
   - 脏页占可用内存达到 **`vm.dirty_background_ratio`（常见默认 10%）**：唤醒后台线程悄悄异步刷盘，业务进程完全无感；
   - 脏页飙升突破 **`vm.dirty_ratio`（常见默认 20%）**：强制**阻塞调用 `write()` 的业务线程本身**亲自限速同步刷盘（防止内存瞬间被未落盘数据撑爆或掉电丢失过量数据），这也是很多高并发写服务每隔几十秒出现一次短暂卡顿毛刺的幕后元凶！
   - 具体默认值不同发行版/内核可能不同，以 `/proc/sys/vm/dirty_*` 为准；`dirty_background_bytes`/`dirty_bytes` 可以覆盖比例配置。
2. **逐级路径解析与权限检查**：打开 `/var/log/syslog` 时，VFS 必须从根目录 `/`（固定为 `inode 2`）出发，先在哈希表组织的 `dentry` 缓存中查找 `"var"`（未命中则读根目录数据块并填缓存），检查当前进程对该目录是否具有执行位（`x` 代表穿越目录权限），再依次查 `"log"` 和 `"syslog"`。注意：**删除某个文件（`unlink`）检查的是其父目录的写权限（`w`），而非该文件自身的权限**——因为删除动作修改的其实是父目录里的 `dirent` 数组！
3. **块层 I/O 调度器演进**：对机械盘，内核通过合并相邻请求和电梯算法（如 **`mq-deadline`** 设置读写最长饥饿截止时间、**`BFQ`** 面向桌面交互提供公平带宽）大幅压缩磁头来回折返；而对无机械寻道延迟的超高速 NVMe SSD，调度器通常直接切换为近乎直通的 **`none`** 模式，把珍贵的 CPU 周期留给业务线程。
4. **缓冲 I/O vs 直接 I/O（`O_DIRECT`）与 `fsync` 语义**：普通 `write()` 经由 Page Cache 合并延迟写，极大吞吐小块顺序追加；但 MySQL InnoDB 等自带缓冲池的数据库若走缓冲 I/O，就会造成**双重缓存（Double Buffering）**——同一张热数据页同时霸占数据库内存池与内核 Page Cache，既浪费一半物理 RAM 又增加一次 CPU 拷贝！因此数据库往往传 `O_DIRECT` 绕过 Page Cache 直接 DMA 落盘（要求用户缓冲区地址、长度与文件偏移严格按扇区/4 KB 对齐）。同时记住：**`fsync(fd)` 只保证文件内容与元数据落盘，若新建了文件，还必须对父目录调用 `fsync(dir_fd)`** 才能确保断电后文件名不消失！另外，`tmpfs` 上的 `fsync` 不会把数据写到物理磁盘（它本来就在内存里），在 `tmpfs` 上做"持久化测试"是没有意义的。
5. **inode 与数据块比例调优（`mkfs.ext4 -i`）**：格式化分区时 ext4 默认大约每 `16 KB` 数据空间分配 1 个 inode。如果某块 `1 TB` 磁盘专门存放海量 `1 KB` 缩略图或邮件小文件，按默认参数会生成约 6,700 万个 inode——还没写满一半容量，inode 就提前告罄报 `No space left on device`；反之存放动辄 `10 GB` 视频大文件的归档盘，则应调大 `bytes-per-inode` 减少浪费在静态 inode 表上的空间。

## 完整可运行代码：极简 inode 文件系统内存镜像模拟器

下面的 C 程序精准复现了参考教学内核（`os-tutorial` 第 12 章）的磁盘布局（`superblock` + `inode` 表 + 块位图 + `dirent` 目录项 + 读写接口）并演示"硬链接删除不立刻丢数据"的内核语义。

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

这段输出把"硬链接是同一个 inode 的两个名字"讲得很直白：`lookup` 两个名字都返回 inode 2；删掉 `msg.txt` 后 `nlink` 从 2 降到 1，inode 和数据块都还在；只有删掉最后一个名字 `msg_hard.txt` 时，`nlink` 归零，数据块才真正释放。真实内核还会多检查一个 `i_count`（打开引用计数），这就是"进程还开着文件时删文件，空间不释放"的原因。

## 面试高频与速查

- **Q：inode 里有什么？为什么文件名不放在 inode 里？** A：inode 存类型、权限、大小、时间戳、链接数、数据块指针等元数据；文件名放在目录的数据块（`dirent`）里。这样同一个 inode 可以挂多个名字（硬链接），改名只动目录项，不复制数据。
- **Q：硬链接和软链接的区别？** A：硬链接是同一 inode 的多个目录项，`nlink` 计数，不能跨文件系统、不能链目录；软链接是独立 inode，内容为目标路径，可跨分区、可链目录，目标删了会悬空。
- **Q：为什么删了正在写入的日志文件，`df` 不降？** A：目录项删了，`nlink` 归零，但进程还持有打开的 `fd`（`i_count > 0`），inode 和数据块不会释放。用 `lsof +L1` 找 `(deleted)` 进程，重启或截断 `/proc/<pid>/fd/<n>`。
- **Q：`write()` 返回成功，数据就落盘了吗？** A：没有。默认写到 Page Cache 就返回；要持久化必须 `fsync`/`fdatasync`，新建文件后还要对父目录 `fsync`。`fsync` 也让元数据落盘，`fdatasync` 只保证数据与必要元数据（不同文件系统对 inode 时间等处理略有差异）。
- **Q：为什么原子替换要用"临时文件 + fsync + rename"？** A：`rename` 在同一文件系统内原子更新目录项；若写临时文件时崩溃，旧文件仍指向旧 inode，完好无损；只有新数据 fsync 完成才切换名字。直接 `O_TRUNC` 覆盖会先把旧内容清掉，崩溃后可能只剩 0 字节或半截。
- **Q：ext4 的三种日志模式？** A：`writeback` 只记元数据，最快但数据可能旧；`ordered` 默认，先写数据再提交元数据，兼顾性能与内容一致；`journal` 连数据也写日志，最安全但写放大最大。
- **Q：`sendfile` 为什么快？代价是什么？** A：它让文件页直接经内核走到 socket，配合 SG-DMA 省掉用户态拷贝；但只适合文件→socket 场景，TLS/压缩/改数据仍需用户态参与，且要确认内核、文件系统、网卡支持与回退路径。
- **Q：Page Cache 和 `O_DIRECT` 怎么选？** A：普通应用走 Page Cache 能合并小 I/O、利用缓存；自带缓冲池的数据库用 `O_DIRECT` 避免双重缓存，但要求对齐，且失去内核预读/合并，需要自己管缓存和异步 I/O。`O_DIRECT` 不是"绕过内核"，而是绕过 Page Cache。
- **Q：`df` 有空间但报 `No space left on device`？** A：先看 `df -i` 是否 inode 耗尽（海量小文件），再看是否已删除但被打开的文件、是否挂载点覆盖、是否预留块（ext4 默认给 root 留 5%）。`df` 看的是文件系统分配，`du` 看的是目录实际占用，两者不一致先查删除未关闭的文件和稀疏文件。
- **Q：`ext4` 为什么比"纯间接块"更适合大文件？** A：Extent 用 `(逻辑起点, 长度, 物理起点)` 描述连续区间，一个 128 MB 的连续段只需一条描述符；间接块要为每 1024 个块分配索引块，元数据多且删除/截断要逐个释放。

### 一句话记住

- inode 是文件的身份证，目录是 `<名字, inode>` 的表；硬链接改名不换号，删文件要看 `nlink` 和 `i_count`。
- `write` 到 Page Cache 不等于落盘；关键数据 = `write` + `fsync` + 原子 `rename` + `fsync` 目录。
- 断电一致性三条路：journaling（先写日志）、CoW（写新块再切根）、以及"应用层自己写临时文件 + rename"。
- `sendfile` 省的是 CPU 拷贝，不省 DMA；`O_DIRECT` 省的是 Page Cache，不省磁盘延迟。
- 磁盘满先分清楚：块满（`df`）、inode 满（`df -i`）、还是文件被删但没关（`lsof +L1`）。

## 常见坑与失效场景

| 症状 | 根本原因 | 排查与修复 |
| --- | --- | --- |
| `rm` 删掉了几十 GB 的日志文件，但 `df -h` 显示磁盘依然 100% 满 | 进程仍持有打开的 `fd`（`i_count > 0`），inode 和数据块暂不回收 | 用 `lsof +L1` 找出现存 `(deleted)` 进程并重启或 `> /proc/<pid>/fd/<n>` 截断 |
| 磁盘明明还有 100 GB 空闲空间，却报错 `No space left on device` | **inode 耗尽**（存在数百万个 0~100 B 小文件，而 `df -h` 只看数据块比例） | 用 `df -i` 排查 inode 使用率；合并小文件归档或重格式化调高 inode 密度 |
| 断电重启后新写入的配置文件变成了 0 字节 | 写文件时未先写临时文件并 `fsync()` + `rename()`，仅停留在易失的 Page Cache 里 | 关键持久化遵循"写 tmp → `fsync(fd)` → `rename` 原子替换 → `fsync(dir_fd)`" |
| 裸机 ATA PIO 探测硬盘时无限死循环卡在 `ata_wait_not_busy()` | 该通道无盘，浮空总线读回全 1 字节 `0xFF`（`BSY` 位永为 1） | 轮询前先判断 `if (status == 0xFF) return NO_DEVICE;` |
| `write()` 返回成功、日志也打了"已保存"，但机器断电后数据丢失 | 数据只到 Page Cache，尚未回写；或只 `fsync` 了文件，没 `fsync` 父目录 | 关键路径显式 `fsync`；新文件补目录 `fsync`；确认文件系统不是 `tmpfs` |
| 配置原子替换写完了，但偶尔重启后看到旧配置 | 只 `rename` 没 `fsync` 目录，目录项可能在断电时丢失；或临时文件和目标不在同一文件系统，`rename` 回退成拷贝 | 临时文件放在目标同目录；写完后 `fsync` 文件再 `rename`，最后 `fsync` 目录；检查 `rename` 返回值 |
| `df` 和 `du` 结果差很多 | 已删除未关闭的文件、稀疏文件、挂载点覆盖了原目录、保留块（ext4 默认 root 预留） | `lsof +L1`、`du -x` 排除挂载点、`stat` 看 blocks、`tune2fs -l` 看 Reserved block count |
| 删除文件报 `Permission denied`，但文件本身是 `777` | `unlink` 检查的是**父目录的写权限**，以及目录的 `x`（穿越）权限；粘滞位 `/tmp` 还会限制只能删自己的文件 | 检查父目录权限与粘滞位；要删文件先确认目录可写可进入 |
| `O_DIRECT` 写入报 `EINVAL` | 缓冲区地址、长度或文件偏移没有按设备逻辑块/文件系统块对齐；或文件系统不支持 | 用 `posix_memalign` 按 4 KB 对齐缓冲，长度和偏移按 4 KB 对齐；先在小文件上验证 |
| 磁盘 I/O 延迟高但 `%util` 看起来不满 | 设备并行度、队列深度、`await` 分位、写放大、fsync 次数都可能造成延迟；`%util` 对 NVMe 不代表饱和度 | 结合 `iostat -xz` 的 `r_await`/`w_await`/`aqu-sz`、`fio` 压测、`dmesg` 和文件系统日志分析 |

### 排错命令与定位步骤

不同发行版工具名/字段可能略有差异（`iostat` 来自 `sysstat`，`filefrag` 来自 `e2fsprogs`，部分命令需要 root）。先定位"是空间、inode、权限还是 I/O 延迟"：

```bash
# 1) 空间与 inode：块满还是 inode 满？
df -hT
df -i

# 2) 已删除但仍被打开的文件（df 不降的经典原因）
lsof +L1 | head -n 20
# 或：lsof -nP | grep '(deleted)'

# 3) 目录占用 Top（排除其他挂载点）
du -xhd1 /var 2>/dev/null | sort -h | tail -n 10

# 4) 文件元数据与物理布局：大小、块数、是否稀疏、extent 分布
stat /var/log/syslog
filefrag -v /path/to/large.bin | head -n 20

# 5) 持久化顺序与系统调用：看 write/fsync/rename 的真实顺序
strace -f -e trace=openat,write,fsync,fdatasync,rename,renameat,renameat2,unlink -p <pid> 2>&1 | head -n 40

# 6) 设备延迟与内核错误
iostat -xz 1 5
dmesg -T | grep -Ei 'i/o error|ext4|xfs|ata|nvme|read-only' | tail -n 30
mount | grep ' / '          # 看挂载选项：data=ordered? noatime? ro?
```

定位顺序建议：**先看 `df -h` 与 `df -i` 区分块满/inode 满 → 再看 `lsof +L1` 与 `du` 找"账面不一致" → 涉及数据丢失就 `strace` 看 `write`/`fsync`/`rename` 顺序 → 涉及性能就看 `iostat` 的 `await`/队列深度和 `dmesg` 的 I/O error**。如果 `dmesg` 里出现 `I/O error` 或文件系统被 remount 成 `read-only`，优先怀疑硬件/线缆/文件系统损坏，别继续压测。

### 工程实践建议

- **给"不能丢"的数据设计明确的持久化协议**：临时文件 + `fsync` + 同目录 `rename` + `fsync` 目录；把"写成功"和"已持久化"区分开，别用 `write()` 返回值骗自己。
- **不要把所有文件都 `fsync`**：按业务分级，日志/缓存可批量异步刷，交易/配置/索引必须同步；`fsync` 会显著降低吞吐并放大写放大，压测后再定策略。
- **控制小文件数量与 inode 规划**：海量小文件会让 inode 先耗尽，也会让元数据操作变慢；能合并就合并，格式化时按业务选择 `bytes-per-inode`，必要时用对象存储/打包格式。
- **数据库/高吞吐服务慎用 `O_DIRECT` 与零拷贝**：先确认对齐、文件系统、网卡与回退路径；用 `fio` 做基准，用 `strace`/`bpftrace` 看实际 I/O 与 `fsync` 次数。
- **容器与嵌入式场景额外检查**：容器里 `df` 看到的数据可能来自 OverlayFS（第 9 章），写时复制会放大大文件首次写；嵌入式要考虑掉电安全文件系统、Flash 寿命与 `fsync` 延迟，别把数据库放在不适合的介质上。
- **测试掉电一致性**：在测试环境用 `fio`/`dm-flakey` 注入 I/O 错误或模拟掉电，验证关键路径的恢复逻辑；不要等生产验证。

## 实战小任务

**目标**：用 20–30 分钟做一次"`write` 不等于持久化"的实验：先看 `strace` 里 `fsync`/`rename` 的顺序，再通过反复 `kill -9` 验证原子替换为什么不会留下半截文件，最后对比"直接截断覆盖"的后果。

### 步骤

1. 新建目录 `fs-lab`，保存 `atomic_write.py`。
2. 用 `strace` 跟踪一次原子替换，确认真实系统调用顺序。
3. 用 `kill -9` 循环打断写入，验证目标文件始终是"完整旧值"或"完整新值"。
4. 对比直接 shell 重定向覆盖的后果，理解为什么生产代码不能用 `open(..., "w")` 改关键配置。
5. 可选：分别对真实磁盘和 `/dev/shm`（tmpfs）运行，观察 `fsync` 语义与耗时差异。

`atomic_write.py`（Linux；在 Windows 上也能跑，但不会对目录做 `fsync`）：

```python
# atomic_write.py —— 临时文件 → fsync → 原子 rename → fsync 父目录
import os, sys, tempfile

target = sys.argv[1] if len(sys.argv) > 1 else "config.json"
data = (sys.argv[2] if len(sys.argv) > 2 else '{"version": 2}').encode()
directory = os.path.dirname(os.path.abspath(target)) or "."

fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=directory)
try:
    view = memoryview(data)
    while view:                   # 处理“部分写”：循环 os.write 直到全部写完
        n = os.write(fd, view)
        view = view[n:]
    os.fsync(fd)                  # 1) 数据与 inode 落盘
    os.close(fd)
    os.replace(tmp, target)       # 2) 同文件系统内原子替换目录项
    if os.name == "posix":        # 3) 目录项也要落盘（Windows 不支持目录 fsync）
        dfd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
except Exception:
    try:
        os.close(fd)
    except OSError:
        pass
    try:
        os.unlink(tmp)            # 失败时清理临时文件
    except OSError:
        pass
    raise
print(f"atomic replace done: {target} ({len(data)} bytes)")
```

跟踪系统调用顺序：

```bash
cd fs-lab
echo '{"version": 1}' > config.json
strace -f -e trace=openat,write,fsync,fdatasync,rename,renameat,renameat2 \
  -o trace.log python3 atomic_write.py config.json '{"version": 2}'
grep -nE 'write\(|fsync|rename' trace.log | tail -n 12
```

`kill -9` 循环（观察：要么完整旧值，要么完整新值，不应损坏）：

```bash
echo '{"version": 1}' > config.json
for i in $(seq 1 20); do
  python3 atomic_write.py config.json "{\"version\": $i, \"pad\": \"$(head -c 50000 /dev/zero | tr '\0' x)\"}" &
  pid=$!
  sleep 0.02
  kill -9 "$pid" 2>/dev/null
  wait "$pid" 2>/dev/null
  python3 - <<'PY'
import json
try:
    v = json.load(open("config.json"))
    print("valid, version =", v.get("version"))
except Exception as e:
    print("CORRUPT:", e)
PY
done
rm -f .tmp-*
```

对比：直接截断覆盖（`>` 会先清空文件，写一半被杀就留下半截）：

```bash
echo '{"version": 1}' > config.json
( while :; do echo '{"version": 2, "pad": "xxxxxxxxxxxxxxxx"}'; sleep 0.001; done > config.json ) &
pid=$!; sleep 0.03; kill -9 "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
wc -c config.json; tail -n 1 config.json
```

### 预期输出

`strace` 的关键顺序应类似（临时文件名随机；不同 Python/libc 可能显示 `rename` 或 `renameat2`；这里省略了 Python 启动阶段的 `openat`）：

```text
openat(AT_FDCWD, ".tmp-xxxxxx", O_RDWR|O_CREAT|O_EXCL|O_CLOEXEC, 0600) = 4
write(4, "{\"version\": 2}", 14) = 14
fsync(4) = 0
close(4) = 0
rename(".tmp-xxxxxx", "config.json") = 0
openat(AT_FDCWD, "/path/to/dir", O_RDONLY|O_CLOEXEC) = 4
fsync(4) = 0
close(4) = 0
```

`kill -9` 循环的预期：不管 `kill` 落在启动、写临时文件、`fsync` 还是 `rename` 哪个阶段，目标文件都只可能是**完整的旧值或完整的新值**；具体是新是旧取决于时机，**不应出现 `CORRUPT`**：

```text
valid, version = 1
valid, version = 2
valid, version = 2
valid, version = 1
...
```

直接截断覆盖的预期（典型的半截/空文件）：

```text
0 config.json
```

或：

```text
43 config.json
{"version": 2, "pad": "xxxxxxxxxxxxxxxx
```

### 验收标准

- `strace` 中 `fsync` 出现在 `rename` **之前**，且 `rename` 之后对目录的 `fsync` 也在（Linux 上）。能解释每一步分别在保护什么。
- `kill -9` 循环 20 次，`json.load` 始终成功，目标文件内容要么是旧值要么是新值；若出现损坏，说明替换流程或测试脚本有问题。
- 能解释为什么 `>` 重定向覆盖会损坏：`O_TRUNC` 先清空旧文件，写到一半被杀就只剩部分内容。
- 能指出中断后可能遗留 `.tmp-*` 文件，生产上需要定期清理；说明临时文件必须与目标在同一文件系统（`rename` 不能跨挂载点原子替换）。
- 能解释 `tmpfs` 上 `fsync` 的行为差异，知道持久化测试必须在真实块设备/loop 设备上做。

### 可选扩展

- 用 `strace -T` 统计一次 `fsync` 的耗时；在机械盘/SSD/tmpfs 上各跑 100 次，比较 P50/P99。
- 用 `O_DIRECT` + 4 KB 对齐缓冲写一个 64 MB 文件，对比 Page Cache 写入的吞吐与延迟（注意用 `posix_memalign` 对齐）。
- 用 `fio` 做随机读/顺序读写/`fsync` 混合负载，观察 `iostat` 的 `await`/`aqu-sz`，与本章的延迟模型对照。
- 把 `mini_fs.c` 扩展成支持 1 个间接块（12 直接 + 1 间接），验证单文件可以超过 6 KB，并对照本章的最大文件大小公式。

## 本章小结

- 块设备是"按 LBA 编号的字节数组"；机械盘随机 4 KB 受寻道+旋转支配（约 12 ms），NVMe 靠多队列和异步 I/O 把延迟和并发拉开数量级；PIO 让 CPU 搬数据，DMA 让设备搬数据。
- inode 保存文件元数据与数据块指针，目录是 `<名字, inode号>` 的表；VFS 用 `super_block`/`inode`/`dentry`/`file` 四个对象解耦路径、打开实例与物理文件。
- 硬链接共享 inode，软链接是存路径的新 inode；删除文件要 `nlink == 0` 且打开计数归零才真正释放数据块，所以"删了日志 `df` 不降"要找仍持有 `fd` 的进程。
- 12 直接 + 一/二/三级间接块在 4 KB 块下最大约 4 TB；ext4 用 Extent 树描述连续区间，把大文件元数据压到很小并支持约 16 TB 单文件。
- 崩溃一致性靠 journaling（`writeback`/`ordered`/`journal`）、CoW 文件系统或应用层"临时文件 + fsync + 原子 rename"；`write()` 返回不等于落盘，关键路径还要 `fsync` 目录。
- 零拷贝（`sendfile` 等）省 CPU 拷贝而不是 DMA；`O_DIRECT` 绕过 Page Cache 避免双重缓存但要处理对齐；排查磁盘问题先分块满、inode 满、删除未关、I/O 错误四类。

下一章是收官：当这些文件、页表、进程和调度都被容器和 Namespace 打包起来，我们会在 `ls` 回车到像素上屏的全链路里再见到它们一次，并动手做一个把页表、文件系统和调度器放在一起的迷你 OS 项目。

## 动手练习与思考题

1. **1 KB 块经典 inode 最大文件大小**：若某早期 ext2 分区采用块大小 `B = 1 KB`（1024 B）、块号指针 `4 B`，inode 同样包含 `12` 个直接块以及 1/2/3 级间接块各一个，求最大单文件大小（精确到 GB）。

<details>
<summary>参考答案与解题思路</summary>

每个索引块容纳指针数 `P = 1024 / 4 = 256`。因此：

$$
\begin{aligned}
S_{\max} &= (12 + 256 + 256^2 + 256^3) \times 1024 \\
&= (12 + 256 + 65{,}536 + 16{,}777{,}216) \times 1024 \\
&= 17{,}247{,}252{,}480\text{ B} \approx \mathbf{16.06\text{ GB}}
\end{aligned}
$$

对比正文 4 KB 块下的 `4.0039 TB`：块大小仅翻 4 倍，最大单文件容量却暴涨了约 **`256` 倍**（因为主导项是 $P^3 B \propto B^4$）！

思路：主导项是三级间接块，指针数 `P` 随块大小线性增长，容量随 `P` 的三次方增长；所以块大小对最大文件的影响是四次方级别。

</details>

2. **机械盘 vs SSD 批处理效率**：假设一台服务器要顺序读取 `10 MB` 文件，在 7200 RPM 机械盘（寻道 8 ms、旋转 4.17 ms、顺序带宽 150 MB/s）上，对比"一次性连续读取"与"随机拆成 2560 个不相邻 4 KB 块读取"的总耗时差距是多少倍？

<details>
<summary>参考答案与解题思路</summary>

- **连续读取 10 MB**：只需 1 次寻道+旋转 + 传输耗时 = `12.17 + (10 / 150) × 1000 ≈ 78.8 ms`。
- **随机拆成 2560 块（4 KB）**：每块约 `12.20 ms`，总耗时 `2560 × 12.20 ≈ 31,232 ms ≈ 31.2 s`。

性能相差接近 **`400` 倍**！这就是为什么文件系统与数据库（如 LSM-Tree）宁可多做后台 Compaction 也要把随机写转为顺序写。

思路：连续读只付一次寻道/旋转；随机读每块都要付一次，差距主要来自寻道+旋转而不是传输。

</details>

3. **读取大文件偏移量需要几次磁盘 I/O？** 在 `B = 4 KB`、`4 B` 指针的 ext2 系统中（假设 inode 已经在内存，但没有任何数据块或索引块在缓存里），读取文件偏移 `100 MB` 处的 1 个字节，需要额外发起多少次磁盘块读取？

<details>
<summary>参考答案与解题思路</summary>

1. 计算逻辑块号：`offset = 100 MB = 25,600` 块（4 KB/块）。
2. 直接块覆盖块号 `0..11`（前 `48 KB`）。
3. 一级间接覆盖 `12..1035`（共 1024 块，约 `4.047 MB`）。
4. 二级间接覆盖 `1036 .. (1035 + 1024²) = 1036 .. 1,049,611`。逻辑块号 `25,600` 恰好落在**二级间接**范围内！

因此读取该字节共需 **`3` 次**磁盘读 I/O：读 L1 二级索引块 → 读 L2 一级索引块 → 读目标数据块。

思路：先按区间定位用哪一级间接，再数这一级有几次指针跳转；若 inode 本身也不在缓存，还要再加 1 次读 inode 的 I/O。

</details>

4. **原子替换文件的 `rename` 设计**：如果直接用 `open("config.json", O_WRONLY|O_TRUNC)` 覆盖写入配置文件时断电，原文件可能全丢变为 0 字节。为什么工程标准方案是"写 `config.json.tmp` → `fsync()` → `rename()`"？

<details>
<summary>参考答案与解题思路</summary>

`rename()` 在同一文件系统内是**原子更新目录项指向**的操作：若在写 `tmp` 或 `fsync` 途中崩溃，旧的 `config.json` 目录项依然稳稳指向完好无损的旧 inode；只有新数据全部安全落盘后，`rename` 才在日志事务里一步切换名字指针。因此崩溃重启后要么看到完整旧文件，要么看到完整新文件，绝不会出现损坏半成品。

补全工程细节：新文件还要对父目录 `fsync`，否则目录项更新可能未持久化；临时文件要和目标放在同一文件系统/目录，否则 `rename` 可能退化为拷贝或直接 `EXDEV` 失败；对性能敏感的场景可以在"密钥/配置"这类小文件上做，不要对所有文件无差别 `fsync`。

</details>
