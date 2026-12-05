# leo-video-skills

一站式个人视频生产与多平台抗风控自动化发布 Agent Skills 仓库（`@leo_xiaolei`），覆盖 **「横版 16:9 长视频」** 与 **「竖版 3:4 短视频」** 两条完整内容产线。

> 📋 **完整双版本剪辑与多平台发布计划 / SOP / 作品看板**：详见根目录 [PUBLISH_PLAYBOOK.md](./PUBLISH_PLAYBOOK.md)

---

## 双线视频矩阵架构（5 个 Skills）

```text
━━━━━━━━━━━━━━━━━━━━  横版长视频线（16:9）  ━━━━━━━━━━━━━━━━━━━━

Cap 录屏 / 课件 / 工具深度讲解
        │
        ▼
  1. leo-video-editor
     · 词级打轴 + 术语前置确认 + 0 裁切克制缩放 + 隐私模糊
     · 双语字幕 (.zh/.en/.zh-en.srt) + 16:9 & 4:3 双封面 + 视频发布信息.md
        │
        ├──▶ 2. youtube-studio-publisher  (YouTube Studio 抗风控自动上传 + 双语 CC + 定时/不公开)
        └──▶ 3. bilibili-publisher        (B 站创作中心抗风控自动上传 + 80字/10标签自动适配 + 存草稿)


━━━━━━━━━━━━━━━━━━━━  竖版短视频线（3:4，≤ 3min 推荐 / ≤ 6min 上限）  ━━━━━━━━━━━━━━━━━━━━

手机口播直拍 / 16:9 长片精华拆条
        │
        ▼
  4. leo-short-video-editor
     · 1080×1440 (3:4) 黄金比例 + 跨平台 UI 安全区零遮挡
     · 前 3 秒强 Hook + 快节奏静音压缩 + 3:4 封面 + 多平台 短视频发布信息.md
        │
        ├──▶ 5. tiktok-publisher          (TikTok Studio 抗风控自动上传 + 3:4 封面 + 原生 #Hashtag + 存草稿)
        └──▶ 手动按需分发（直接复制 短视频发布信息.md）──▶ X (Twitter) / 小红书 / 抖音 / 视频号 / 快手
```

---

## 目录结构

```text
leo-video-skills/
├── README.md
├── LICENSE                                  # MIT License
├── install.sh                               # 一键软链接安装全部 5 个 Skills
├── scripts/
│   └── cdp_bridge.mjs                       # 持久化 Chrome CDP 桥接（一天仅需点一次「允许」，三平台免弹窗连发）
├── leo-video-editor/                        # [剪辑] 16:9 横版长视频剪辑 + 双语字幕 + 16:9/4:3 双封面
│   ├── SKILL.md
│   └── references/
├── leo-short-video-editor/                  # [剪辑] 3:4 竖版短视频剪辑（≤3min推荐/≤6min上限）+ 3:4 封面
│   ├── SKILL.md
│   ├── references/
│   └── scripts/ (render_3x4_short.mjs)      # 零 libass 依赖，Chrome CDP 透明磨砂字幕 + VideoToolbox 极速出片
├── youtube-studio-publisher/                # [发布] YouTube Studio 抗风控原生键鼠自动发布
│   ├── SKILL.md
│   ├── references/
│   └── scripts/ (cdp_human.mjs, parse_metadata.mjs, youtube_upload.mjs)
├── bilibili-publisher/                      # [发布] B 站创作中心抗风控原生键鼠自动发布
│   ├── SKILL.md
│   ├── references/
│   └── scripts/ (cdp_human.mjs, parse_bili_metadata.mjs, bilibili_upload.mjs)
└── tiktok-publisher/                        # [发布] TikTok Studio 抗风控原生键鼠自动发布
    ├── SKILL.md
    ├── references/
    └── scripts/ (cdp_human.mjs, parse_tiktok_metadata.mjs, tiktok_upload.mjs)
```

---

## 快速安装

克隆仓库并运行一键软链接脚本（自动安装到 `~/.gemini/config/skills/`、`~/.agents/skills/`，如存在 `~/.claude/skills/` 同步链接）：

```bash
git clone https://github.com/threerocks/leo-video-skills.git
cd leo-video-skills
chmod +x install.sh
./install.sh
```

> 依赖要求：
> - 剪辑 Skills（`leo-video-editor`、`leo-short-video-editor`）：macOS Apple Silicon + FFmpeg + `mlx_whisper` + Node.js 22+
> - 发布 Skills（`youtube-studio-publisher`、`bilibili-publisher`、`tiktok-publisher`）：仅需 **Node.js 22+**（零 npm 依赖）与已登录对应平台的日常 **Google Chrome**（开启 `chrome://inspect/#remote-debugging`）

---

## 快速上手命令

### 横版长视频 → YouTube & B 站
```bash
# YouTube Studio（默认安全保存为不公开，支持定时、片尾导入与中英双轨 CC）
node youtube-studio-publisher/scripts/youtube_upload.mjs \
  --output-dir ~/video/x-1/output \
  --playlist "X（原 Twitter）从 0 到 1 万粉保姆级教程" \
  --import-endscreen "latest" \
  --visibility unlisted

# 可选（强烈推荐）：先启动持久化 CDP 桥接，只需在 Chrome 点一次「允许」，后续连发三平台零弹窗
node scripts/cdp_bridge.mjs &

# B 站创作中心（默认严守 4:3 主封面铁律、自动适配 80 字标题与 10 个标签，默认安全存草稿）
node bilibili-publisher/scripts/bilibili_upload.mjs \
  --output-dir ~/video/x-1/output \
  --category "人工智能" \
  --mode draft
```

### 竖版 3:4 短视频 → TikTok（X / 国内平台用 `短视频发布信息.md` 手发）
```bash
# TikTok Studio（内置 ≤6 分钟时长护栏，自动上传 3:4 封面与原生 #Hashtag，默认安全存草稿）
node tiktok-publisher/scripts/tiktok_upload.mjs \
  --output-dir ~/video/short-demo/output \
  --mode draft
```

---

## 抗风控设计原则（全部 3 个发布 Skill 共用）

| 维度 | 传统 DOM 脚本 / 无头浏览器 | 本仓库 `cdp_human.mjs` |
|---|---|---|
| 浏览器环境 | 无头 Chromium / WebDriver 指纹明显 | 直连用户日常已登录 Chrome（`navigator.webdriver === false`） |
| 页面焦点 | 后台隐藏标签页强行操作 | 自动前台激活聚焦（`visibilityState === 'visible'`） |
| 鼠标交互 | `el.click()`（`isTrusted: false`，瞬移点中心） | 三次贝塞尔曲线轨迹 + 微抖动 + 随机安全区落点 + 真实按压时长（`isTrusted: true`） |
| 滚动与输入 | `window.scrollTo` + 改 `.value` + 合成事件 | 真实 `mouseWheel` 分段滚轮 + 原生 `Cmd+A`/`Backspace`/`Enter` + 分段 IME `Input.insertText` |
| 安全闸门 | 容易误触公开发布 | 默认仅保存为 `unlisted` 或 `draft`；公开发布必须显式传 `--confirm-public` / `--confirm-publish` / `--confirm-post` |

---

## License

MIT © 2026 LeiLiu (`@leo_xiaolei`)
