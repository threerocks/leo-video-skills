---
name: youtube-studio-publisher
description: >
  全自动 YouTube Studio 视频发布流水线（抗风控、纯原生鼠标键盘驱动）。
  读取 leo-video-editor 输出目录（MP4 成片、16:9 封面、视频发布信息.md、.zh.srt/.en.srt 字幕），
  通过 Chrome CDP 底层硬件输入事件（贝塞尔曲线鼠标移动、随机落点点击、真实滚轮滚动、原生键盘输入与快捷键，
  零合成 DOM .click()/dispatchEvent()），自动完成上传、标题/简介/章节、封面、播放列表、15 个 Tags、
  语言/分类、片尾导入、中英字幕上传与定时/不公开保存。
  当用户说"自动上传 YouTube"、"用 Skill 发布这个视频到 YouTube"、"把 output 目录传到 YouTube Studio"或需要一键上架剪辑成片时触发。
---

# YouTube Studio 自动化发布 Skill（抗风控原生键鼠版）

本 Skill 用于承接 `leo-video-editor` 产出的标准 `output/` 交付目录（也可通过参数独立使用），直接在你**日常已登录的 Chrome 浏览器**中以**纯底层鼠标 + 键盘事件**自动完成 YouTube Studio 上传与配置，避免繁琐的手动复制粘贴与反复点选。

## 为什么这套方案抗风控？

1. **复用真实日常 Chrome**：直接通过 CDP 附着到你平时登录的 Chrome，无 `navigator.webdriver = true` 指纹，保留真实 Cookie、扩展、硬件 Canvas/WebGL 与住宅网络环境。
2. **零合成 DOM 事件**：`Runtime.evaluate` **严格只读**（仅读取坐标、文字和状态），绝不调用 `el.click()`、绝不直接改 `.value`/`.textContent`、绝不派发合成 `new Event('input')`。
3. **100% 浏览器原生 `isTrusted: true` 键鼠输入**：
   - 鼠标移动采用**三次贝塞尔曲线 + 微小手部抖动 + 缓入缓出速度**（`Input.dispatchMouseEvent` `mouseMoved`）；
   - 点击落在控件内部安全区域的**随机坐标**（绝不机械点死正中心），并模拟悬停停顿与按键按压时长；
   - 页面滚动采用真实 `mouseWheel` 分段滚轮；
   - 文本输入采用原生快捷键全选删除（macOS `Cmd+A` / Win `Ctrl+A` + `Backspace`）、逐字按键（短 ASCII/标签）与分段原生 IME 提交（`Input.insertText` + 真实 `Enter` 换行），全程带高斯随机人类节律停顿。
4. **默认安全闸门**：默认保存为 `unlisted`（不公开），支持 `draft`（草稿）与 `schedule`（定时发布）；除非显式传入 `--visibility public --confirm-public`，**绝不会静默公开发布**。

---

## 前置准备（一次性）

1. **Node.js 22+**（零 npm 依赖，使用内置原生 WebSocket）。
2. **开启 Chrome 远程调试**（任选其一）：
   - **推荐（日常浏览器免重启）**：在 Chrome 地址栏打开 `chrome://inspect/#remote-debugging`，勾选允许远程调试；首次运行脚本时若 Chrome 弹出授权提示，点一次 **允许（Allow）**。
   - **免弹窗模式**：使用 `--remote-debugging-port=9222` 启动 Chrome。
3. 在 Chrome 中保持 YouTube Studio（`https://studio.youtube.com/`）已登录状态。

---

## 标准执行流程（Agent 调用指南）

### 第 1 步：先跑 `--dry-run` 核对解析结果

```bash
node <SKILL_DIR>/scripts/youtube_upload.mjs \
  --output-dir "<项目路径>/output" \
  --playlist "<播放列表名称关键字>" \
  --visibility unlisted \
  --dry-run
```

核对自动识别的：
- 成片 MP4（自动选 `output/` 下体积最大的 `.mp4`）
- 16:9 封面（优先 `封面_16x9.jpg`，次选 `封面.jpg`）
- 标题、简介（自动去除 `00:00` 章节行首空格）、15 个 Tags（从 `视频发布信息.md` 解析）
- 中/英单语字幕（自动识别 `.zh.srt` 与 `.en.srt`，自动跳过 `.zh-en.srt`）

### 第 2 步：执行自动化上传（默认不公开 / 定时）

- **保存为不公开（推荐，方便最终检查）**：
  ```bash
  node <SKILL_DIR>/scripts/youtube_upload.mjs \
    --output-dir "<项目路径>/output" \
    --playlist "X（原 Twitter）从 0 到 1 万粉保姆级教程" \
    --import-endscreen "Rex" \
    --visibility unlisted
  ```

- **定时发布（如次日晚 8 点）**：
  ```bash
  node <SKILL_DIR>/scripts/youtube_upload.mjs \
    --output-dir "<项目路径>/output" \
    --playlist "X（原 Twitter）从 0 到 1 万粉保姆级教程" \
    --visibility schedule \
    --schedule "2026-12-06 20:00"
  ```

- **接管已经打开并正在上传的草稿标签页**：
  ```bash
  node <SKILL_DIR>/scripts/youtube_upload.mjs \
    --output-dir "<项目路径>/output" \
    --resume-target "<targetId>" \
    --playlist "<播放列表关键字>" \
    --visibility unlisted
  ```

### 第 3 步：截图视觉验收

脚本会自动把每一步的截图存到 `/tmp/yt-studio-publisher/`（可通过 `--screenshot-dir` 指定）：
- `01_details.png`（标题、简介、封面、标签、语言、分类）
- `02_elements.png`（片尾画面、卡片）
- `03_checks.png`（版权与检查结果）
- `04_visibility_before_save.png` / `05_saved_confirmation.png`
- `06_subtitles.png`（中/英双轨字幕上传结果）

Agent **必须用图片读取工具检查关键截图**，确认无红框报错、封面正常、字幕已发布，再把 `videoUrl` 与 `studioEditUrl` 汇报给用户。

---

## 自动容错机制

- **高级功能未生效导致的简介红框（外链校验失败）**：脚本在输入简介后会自动只读检测 `#description-textarea` 是否出现红框或「如需提供可点击的外部链接 / external link」提示；一旦检测到，自动用 `Cmd+A` + `Backspace` 清空并去掉 `https://` 重填（也可用 `--strip-https` 强制启用或 `--no-strip-https` 关闭）。
- **章节时间码容错**：自动清除所有 `00:00` 开头行前的多余缩进空格，保证 YouTube 自动切分章节。
- **SD 尚未处理完时跳过片尾**：若上传刚结束时片尾按钮仍为禁用态，脚本会记录提示并继续完成主流程，不会中断发布。
- **双语兼容**：所有控件优先匹配 YouTube Polymer 稳定 ID/属性，文本匹配同时兼容简体中文与英文版 YouTube Studio（详见 `references/youtube-studio-selectors.md`）。

---

## 常用参数速查

| 参数 | 说明 | 默认值 |
|---|---|---|
| `--output-dir, -o <dir>` | 自动扫描 `leo-video-editor` 的 `output/` 目录 | 无 |
| `--video <file>` | 手动指定 MP4 路径 | 自动识别 |
| `--thumbnail <file>` | 手动指定 16:9 封面路径 | 自动识别 |
| `--title <text>` | 覆盖标题（超过 100 字自动截断警告） | 解析自 `视频发布信息.md` |
| `--description-file <file>` | 从指定文本文件读取简介 | 解析自 `视频发布信息.md` |
| `--tags <csv>` | 逗号分隔的标签 | 解析自 `视频发布信息.md` |
| `--playlist <name>` | 按关键字匹配并勾选播放列表 | 无 |
| `--language <name>` | 视频语言 | `中文（简体）` |
| `--category <name>` | 视频分类 | `科学和技术` |
| `--zh-srt <file>` / `--en-srt <file>` | 指定中/英 SRT 字幕 | 自动识别 `.zh.srt`/`.en.srt` |
| `--skip-subtitles` | 跳过保存后的字幕页上传 | `false` |
| `--subtitles-only <videoId>` | 仅为已有视频独立上传并发布中/英 SRT 字幕 | 无 |
| `--import-endscreen <query>` | 从已有视频导入片尾（支持 `latest` 或标题关键字） | 无 |
| `--visibility <mode>` | `draft` / `private` / `unlisted` / `schedule` / `public` | `unlisted` |
| `--schedule "YYYY-MM-DD HH:MM"` | 定时发布时间（自动切为 `schedule`） | 无 |
| `--confirm-public` | 使用 `public` 时的强制二次确认闸门 | `false` |
| `--strip-https` / `--no-strip-https` | 简介外链协议剥离策略 | `auto`（遇红框自动触发） |
| `--resume-target <id>` | 附着到已打开的上传弹窗 Tab | 无 |
| `--screenshot-dir <dir>` | 过程截图输出目录 | `/tmp/yt-studio-publisher` |
| `--close-tab` / `--keep-tab` | 结束后是否关闭后台 Tab | `--keep-tab` |
| `--dry-run` | 仅打印解析结果，不操作浏览器 | `false` |
