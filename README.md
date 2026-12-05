# leo-video-skills

从 **素材精剪 + 双语字幕 + 双规格封面 + SEO 文案包** 到 **抗风控原生键鼠自动发布 YouTube Studio** 的一站式个人视频生产 Agent Skills 仓库（`@leo_xiaolei`）。

将原本需要手动点 20 多次、复制粘贴 10 几个字段的视频剪辑与上架流程，收口为两个可串联、也可独立使用的 Agent Skills：

```text
原始素材（Cap 录屏 / 手机口播 / 课件）
        │
        ▼
┌──────────────────────────────────────────┐
│  1. leo-video-editor                     │
│  · mlx_whisper 词级打轴 + 术语前置确认     │
│  · 去咳嗽/去口误/收紧静音 + 音频母带       │
│  · 0 裁切克制缩放 + 隐私模糊 + 230px PiP  │
│  · 中英双语字幕 + 16:9 & 4:3 双规格封面    │
│  · 自动产出 output/视频发布信息.md         │
└──────────────────┬───────────────────────┘
                   │ 标准 output/ 交付目录
                   ▼
┌──────────────────────────────────────────┐
│  2. youtube-studio-publisher             │
│  · 复用真实日常 Chrome（零 WebDriver 指纹）│
│  · 纯底层鼠标/键盘事件（isTrusted: true）  │
│  · 贝塞尔曲线鼠标移动 + 随机落点 + 滚轮    │
│  · 自动上传成片/封面/标题/简介/15 Tags     │
│  · 自动识别红框外链并剥离 https://         │
│  · 自动勾选播放列表/导入片尾/传中英 SRT    │
│  · 默认保存 Unlisted/定时（安全闸门）      │
└──────────────────────────────────────────┘
```

---

## 目录结构

```text
leo-video-skills/
├── README.md
├── LICENSE                                  # MIT License
├── install.sh                               # 一键软链接安装脚本
├── leo-video-editor/                        # 视频剪辑、双语字幕与双规格封面 Skill
│   ├── SKILL.md
│   └── references/
│       ├── cover-design-spec.md             # 16:9 + 4:3 封面规范与提示词模板
│       ├── editing-and-rendering.md         # Whisper / FFmpeg / Chrome CDP / Remotion 手册
│       └── deliverables-and-glossary.md     # 交付清单、发布文案模板与术语表
└── youtube-studio-publisher/                # YouTube Studio 抗风控自动化发布 Skill
    ├── SKILL.md
    ├── references/
    │   └── youtube-studio-selectors.md      # 实测 Polymer DOM 选择器与避坑笔记
    └── scripts/
        ├── cdp_human.mjs                    # 零依赖 Chrome CDP 拟人键鼠引擎（Node 22+）
        ├── parse_metadata.mjs               # 自动扫描 output/ 目录与解析 视频发布信息.md
        └── youtube_upload.mjs               # 全流程 CLI 自动化发布脚本
```

---

## 快速安装

克隆本仓库后运行一键安装脚本（自动软链接到 `~/.gemini/config/skills/`、`~/.agents/skills/`，若存在 `~/.claude/skills/` 也会同步链接）：

```bash
git clone https://github.com/<your-username>/leo-video-skills.git
cd leo-video-skills
chmod +x install.sh
./install.sh
```

> 依赖要求：
> - `leo-video-editor`：macOS Apple Silicon + FFmpeg + `mlx_whisper` + Node.js 22+（可选 Remotion）
> - `youtube-studio-publisher`：仅需 **Node.js 22+**（零 npm 依赖）与已登录 YouTube Studio 的 **Google Chrome**

---

## 快速上手

### 1. 剪辑成片（触发 `leo-video-editor`）
在视频项目目录直接对 Agent 说：
> 「用 `leo-video-editor` 剪辑这个目录下的录屏素材，出中英双语字幕、16:9 和 4:3 双封面以及 `视频发布信息.md`。」

### 2. 自动上传到 YouTube Studio（触发 `youtube-studio-publisher`）

先在 Chrome 开启一次远程调试（地址栏打开 `chrome://inspect/#remote-debugging` 勾选允许，或启动参数带 `--remote-debugging-port=9222`），然后可直接让 Agent 执行，或在终端手动运行：

```bash
# 1) 仅预览解析结果（不操作浏览器）
node youtube-studio-publisher/scripts/youtube_upload.mjs \
  --output-dir ~/video/x-1/output \
  --playlist "X（原 Twitter）从 0 到 1 万粉保姆级教程" \
  --visibility unlisted \
  --dry-run

# 2) 保存为不公开（推荐，自动完成上传、填表、封面、15 Tags、片尾、中英双语字幕并截每步验收图）
node youtube-studio-publisher/scripts/youtube_upload.mjs \
  --output-dir ~/video/x-1/output \
  --playlist "X（原 Twitter）从 0 到 1 万粉保姆级教程" \
  --import-endscreen "Rex" \
  --visibility unlisted

# 3) 定时发布（例如次日 20:00）
node youtube-studio-publisher/scripts/youtube_upload.mjs \
  --output-dir ~/video/x-1/output \
  --playlist "X（原 Twitter）从 0 到 1 万粉保姆级教程" \
  --visibility schedule \
  --schedule "2026-12-06 20:00"
```

---

## 抗风控设计说明（`youtube-studio-publisher`）

| 维度 | 传统 DOM 脚本 / 无头浏览器 | 本仓库 `cdp_human.mjs` |
|---|---|---|
| 浏览器环境 | 无头 Chromium / WebDriver 标记明显 | 直连用户日常已登录 Chrome（`navigator.webdriver === false`） |
| 点击方式 | `el.click()`（`isTrusted: false`，无轨迹） | 三次贝塞尔曲线移动 + 随机落点 + 悬停 + 按压时长（`isTrusted: true`） |
| 滚动方式 | `window.scrollTo()` 瞬间跳变 | 真实 `mouseWheel` 分段滚轮 |
| 文本输入 | 改 `.value` + 合成 `dispatchEvent` | 原生 `Cmd+A` / `Backspace` + 逐字键盘 / 分段 IME `Input.insertText` |
| 安全闸门 | 误触直接公开发布 | 默认 `unlisted`，`public` 需显式加 `--confirm-public` |

---

## License

MIT © 2026 LeiLiu (`@leo_xiaolei`)
