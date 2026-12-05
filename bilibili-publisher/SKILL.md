---
name: bilibili-publisher
description: >-
  全自动 B 站（Bilibili 创作中心）横版长视频发布流水线（抗风控、纯原生键鼠驱动）。
  直接复用 leo-video-editor 输出目录（MP4 成片、封面_16x9.jpg / 封面_4x3.jpg、视频发布信息.md），
  自动适配 B 站硬性规范（标题 ≤ 80 字、标签 ≤ 10 个且单个 ≤ 20 字、简介 ≤ 2000 字），
  通过 Chrome CDP 底层真实鼠标与键盘事件（贝塞尔鼠标轨迹、随机落点、真实滚轮、原生键盘输入，
  零合成 DOM .click()/dispatchEvent()）完成上传、封面、标题、自制/转载、分区、标签、简介与存草稿/投稿。
  当用户说"自动上传 B 站"、"把视频发到 B 站"、"B 站存草稿"或双发 YouTube + B 站时触发。
---

# B 站创作中心自动化发布 Skill（抗风控原生键鼠版）

与 `youtube-studio-publisher` 配对使用，直接读取 **`leo-video-editor` 产出的同一套 `output/` 交付目录**，一键完成横版长视频的「YouTube + B 站」双平台分发。

## 为什么这套方案抗风控？

1. **直连日常已登录 Chrome**：无需模拟登录、零 WebDriver 指纹，保留真实 Cookie、B 站风控信任设备与网络环境。
2. **纯原生 `isTrusted: true` 键鼠事件**：通过 `scripts/cdp_human.mjs` 发送三次贝塞尔曲线鼠标移动、安全区随机落点点击、真实 `mouseWheel` 滚动、原生 `Cmd+A`/`Backspace`/`Enter` 与分段 IME `Input.insertText`；`Runtime.evaluate` 仅用于只读查询坐标与状态，**零合成 DOM `.click()` 或 `dispatchEvent()`**。
3. **默认安全闸门**：默认 `--mode draft`（只点「存草稿」），除非显式加 `--mode publish --confirm-publish`，绝不静默公开投稿。

---

## B 站硬规则自动适配（对比 YouTube）

脚本 `scripts/parse_bili_metadata.mjs` 会自动把 `leo-video-editor` 的 `视频发布信息.md` 转换成符合 B 站后台限制的字段：
- **标题上限**：自动优先选用 `≤ 80 字` 的候选标题（若首选超过 80 字，自动回落备选或安全截断至 80 字）；
- **标签上限**：从 15 个 YouTube Tags 中自动筛选前 **10 个** 且单个 `≤ 20 字` 的标签，逐个敲入并按真实 `Enter` 生成标签芯片；
- **简介上限**：保留 `00:00` 章节时间码，超 2000 字自动安全截断；
- **双封面铁律（严禁拿 16:9 顶替 B 站 4:3 主封面！）**：
  - B 站首页推荐流主卡片严格为 **4:3 比例**；若直接上传 16:9 封面，左右大字会被明显裁切。
  - 脚本默认**严格优先上传 `封面_4x3.jpg`** 作为主封面（仅当目录下无 4:3 封面或用户显式传 `--cover` 时才回落 `封面_16x9.jpg`）；
  - 点完封面弹窗「完成」后，若弹出「是否同步 16:9 封面」二次弹窗，点击「确认同步」后必须**再点一次「完成」**关闭弹窗，并在验收截图中目检确认 4:3 推荐封面零裁切。

---

## 标准执行流程

### 第 1 步：先跑 `--dry-run` 检查 B 站字段适配结果
```bash
node <SKILL_DIR>/scripts/bilibili_upload.mjs \
  --output-dir "<项目路径>/output" \
  --category "科技" \
  --sub-category "计算机技术" \
  --dry-run
```

### 第 2 步：自动上传并存草稿（推荐默认）
```bash
node <SKILL_DIR>/scripts/bilibili_upload.mjs \
  --output-dir "<项目路径>/output" \
  --category "科技" \
  --sub-category "计算机技术" \
  --mode draft
```

### 第 3 步：截图视觉验收
读取 `/tmp/bili-publisher/` 下的过程截图（`01_form_ready.png`、`02_cover_modal.png`、`03_form_filled.png`、`04_after_draft.png`），确认视频上传进度正常、封面裁切清晰、标题/分区/10 个标签/简介无报错后再汇报用户。

> 注意：若成片体积较大（如 850MB–2GB），上传完成后点击「存草稿」前请确认进度条已走完；也可先用 `--mode form-only` 填完所有字段，待上传条 100% 后再点存草稿或立即投稿。

---

## 常用参数速查

| 参数 | 说明 | 默认值 |
|---|---|---|
| `--output-dir, -o <dir>` | 自动扫描 `leo-video-editor` 的 `output/` 目录 | 无 |
| `--video <file>` / `--cover <file>` | 手动指定 MP4 或封面路径 | 自动识别 |
| `--title <text>` | 覆盖标题（自动限制 ≤ 80 字） | 解析自 `视频发布信息.md` |
| `--tags <csv>` | 手动覆盖标签（最多 10 个） | 自动取前 10 个 |
| `--type original\|repost` | 稿件类型（自制 / 转载） | `original`（自制） |
| `--category <name>` / `--sub-category <name>` | B 站主分区与子分区 | `科技` / `计算机技术` |
| `--mode draft\|form-only\|publish` | 保存模式（默认安全存草稿） | `draft` |
| `--confirm-publish` | `--mode publish` 必填二次安全确认 | `false` |
| `--resume-target <id>` | 接管已打开的 B 站投稿 Tab | 无 |
| `--screenshot-dir <dir>` | 验收截图输出目录 | `/tmp/bili-publisher` |
| `--dry-run` | 仅打印解析结果，不操作浏览器 | `false` |
