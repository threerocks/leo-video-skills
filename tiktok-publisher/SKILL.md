---
name: tiktok-publisher
description: >-
  全自动 TikTok Studio 竖版短视频发布流水线（抗风控、纯原生键鼠驱动）。
  直接承接 leo-short-video-editor 输出目录（3:4 MP4 短片、封面_3x4.jpg、短视频发布信息.md），
  内置 3 分钟建议 / 6 分钟硬上限时长校验，通过 Chrome CDP 底层真实鼠标与键盘事件（贝塞尔鼠标轨迹、
  随机落点、真实滚轮、原生键盘输入与 #Hashtag 联想确认，零合成 DOM .click()/dispatchEvent()）
  完成视频上传、文案与标签录入、3:4 自定义封面上传、可见度设置与安全存草稿（Save draft）。
  当用户说"自动上传 TikTok"、"把这条竖屏发到 TikTok"、"TikTok 存草稿"时触发。
---

# TikTok Studio 自动化发布 Skill（抗风控原生键鼠版）

与 `leo-short-video-editor` 配对使用，直接读取竖版短视频项目的 `output/` 目录（`*_3x4.mp4`、`封面_3x4.jpg`、`短视频发布信息.md`），在日常已登录的 Chrome 中以纯底层键鼠驱动自动完成 TikTok Studio 上传与配置。

## 核心特点与安全护栏

1. **抗风控原生键鼠驱动**：复用 `scripts/cdp_human.mjs`，直连日常真实 Chrome（零 WebDriver 指纹、保留登录态与网络环境），全部点击、滚轮、快捷键全选与输入均走浏览器底层 `Input.*`（`isTrusted: true`），**绝不调用合成 DOM `.click()` 或 `dispatchEvent()`**。
2. **中英双语界面自适应**：自动识别英文版（`Save draft` / `Edit cover` / `Upload cover` / `Post`）与中文版（`保存草稿` / `编辑封面` / `上传封面` / `发布`）TikTok Studio。
3. **内置短视频时长护栏**：自动用 `ffprobe` 检测视频时长——超过 3 分钟打印提醒，超过 **6 分钟（360s）** 默认拦截（除非显式加 `--allow-over-6m`），保证符合 `leo-short-video-editor` 节奏标准。
4. **默认安全闸门**：默认 `--mode draft`（只点击 `Save draft / 保存草稿`），除非显式传入 `--mode post --confirm-post`，**绝不静默公开发布**。

---

## 标准执行流程

### 第 1 步：`--dry-run` 预检素材与时长
```bash
node <SKILL_DIR>/scripts/tiktok_upload.mjs \
  --output-dir "<短视频项目>/output" \
  --dry-run
```

### 第 2 步：自动上传并保存为草稿（推荐默认）
```bash
node <SKILL_DIR>/scripts/tiktok_upload.mjs \
  --output-dir "<短视频项目>/output" \
  --mode draft
```

### 第 3 步：截图视觉验收
读取 `/tmp/tiktok-publisher/` 下的过程截图（`01_upload_form.png`、`02_cover_modal.png`、`03_form_filled.png`、`04_after_draft.png`），确认视频预览清晰、3:4 封面已生效、文案和 `#Hashtag` 无误后再汇报用户。

---

## 常用参数速查

| 参数 | 说明 | 默认值 |
|---|---|---|
| `--output-dir, -o <dir>` | 自动扫描 `leo-short-video-editor` 的 `output/` 目录 | 无 |
| `--video <file>` / `--cover <file>` | 手动指定 MP4 或 3:4 封面路径 | 自动识别 |
| `--caption <text>` / `--caption-file <file>` | 覆盖发布文案（上限 2200 字符） | 解析自 `短视频发布信息.md` |
| `--hashtags <csv>` | 追加原生 `#Hashtag`（输入后停顿回车确认） | 解析自 `短视频发布信息.md` |
| `--visibility everyone\|friends\|private` | 观看权限 | `everyone` |
| `--mode draft\|form-only\|post` | 保存模式（默认安全存草稿） | `draft` |
| `--confirm-post` | `--mode post` 必填二次安全确认 | `false` |
| `--allow-over-6m` | 放行超过 6 分钟的视频 | `false` |
| `--resume-target <id>` | 接管已打开的 TikTok Studio Tab | 无 |
| `--screenshot-dir <dir>` | 验收截图输出目录 | `/tmp/tiktok-publisher` |
| `--dry-run` | 仅打印解析与时长体检结果 | `false` |
