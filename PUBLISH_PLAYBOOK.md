# 多平台视频生产与发布计划（双版本剪辑 · 多平台分发 SOP）

> **核心范式：一鱼两吃 —— 每次选题统一「剪辑出两版、自动发布多平台」**
> 后续所有新视频的剪辑、封⾯、文案包与跨平台发布，均以本仓库与本计划为统一入口执行。

---

## 一、双版本剪辑与多平台分发矩阵

| 内容版本 | 剪辑 Skill | 规格与时长铁律 | 必出封面 | 自动发布 Skill（默认安全草稿/不公开） | 手动灵活发布（直接用文案包） |
|---|---|---|---|---|---|
| **版本 A · 横版长视频** | [`leo-video-editor`](./leo-video-editor/SKILL.md) | `16:9`（1080p/2K 30fps），深度课程 / 工具实测，双语字幕 + 章节时间码 | **`封面_16x9.jpg`**（YouTube）<br>**`封面_4x3.jpg`**（B 站主封面铁律） | 1. [`youtube-studio-publisher`](./youtube-studio-publisher/SKILL.md)（`unlisted` / `schedule` + 双语 CC）<br>2. [`bilibili-publisher`](./bilibili-publisher/SKILL.md)（强制 `封面_4x3.jpg` + `draft` 存草稿） | — |
| **版本 B · 竖版短视频** | [`leo-short-video-editor`](./leo-short-video-editor/SKILL.md) | **`3:4`（`1080×1440`）**，黄金目标 **≤ 3 分钟**，硬上限 **≤ 6 分钟**，首帧零黑场，`-14 LUFS` | **`封面_3x4.jpg`**（`1200×1600`） | 3. [`tiktok-publisher`](./tiktok-publisher/SKILL.md)（`3:4` 封面 + 原生 `#Hashtag` + `Save draft`） | **X (Twitter)**（本人手发，主推文禁外链，评论区挂长视频链接）<br>**小红书 / 抖音 / 视频号 / 快手**（视选题择优手发，暂不自动化） |

---

## 二、标准端到端执行流水线（每次发新片按此 4 步跑）

### Step 0 · 启动持久化 Chrome 桥接（每天只需点一次「允许」）
```bash
node scripts/cdp_bridge.mjs &
```
> 在日常已登录 YouTube / B 站 / TikTok 的 Chrome 中点击一次「允许远程调试」，后续三平台连发全程 **0 弹窗、0 合成 DOM 事件（纯原生 `isTrusted: true` 键鼠驱动）**。

### Step 1 · 剪辑版本 A（横版 16:9 长视频）
触发 `leo-video-editor`，在项目 `output/` 产出：
- `<标题>_中英字幕.mp4`（内嵌 `封面_16x9.jpg`）
- `封面_16x9.jpg` + `封面_4x3.jpg`
- `.zh.srt` / `.en.srt` / `.zh-en.srt` + `章节时间码.txt`
- `视频发布信息.md`（3 个 SEO 标题 + 双语章节简介 + 15 个中英文 Tags + 置顶评论 + X 导流推文）

### Step 2 · 剪辑版本 B（竖版 3:4 短视频，≤ 3 分钟为王 / ≤ 6 分钟上限）
触发 `leo-short-video-editor`（独立竖拍直剪 或 用 `leo-short-video-editor/scripts/render_3x4_short.mjs` 从长片一键拆出 1–3 分钟高密度精华），在 `short_3x4/output/` 产出：
- `<标题>_3x4.mp4`（`1080×1440`，首帧零黑场，严格避让底部 21% + 右侧 14% 交互遮挡区，内嵌 `封面_3x4.jpg`）
- `封面_3x4.jpg`
- `.zh.srt` / `.en.srt`
- `短视频发布信息.md`（TikTok 英文/双语 Hook 文案与标签 + X 主推文/评论区第 1 条 + 小红书/抖音/视频号备用文案）

### Step 3 · 三平台全自动上传并落盘草稿 / 定时
```bash
# 1) YouTube Studio（16:9 封面 + 15 Tags + 播放列表 + 中英双轨 CC，默认不公开或定时）
node youtube-studio-publisher/scripts/youtube_upload.mjs \
  --output-dir "<项目目录>/output" \
  --playlist "<播放列表关键字>" \
  --import-endscreen "latest" \
  --visibility unlisted

# 2) B 站创作中心（默认优先 封面_4x3.jpg 防裁切 + 80字标题 + 创作声明 + 分区 + 10 Tags + 存草稿）
node bilibili-publisher/scripts/bilibili_upload.mjs \
  --output-dir "<项目目录>/output" \
  --category "人工智能" \
  --mode draft

# 3) TikTok Studio（内置 ≤6 分钟时长护栏 + 封面_3x4.jpg + 原生 #Hashtag + Save draft）
node tiktok-publisher/scripts/tiktok_upload.mjs \
  --output-dir "<项目目录>/short_3x4/output" \
  --mode draft
```

### Step 4 · 人工终审与错峰发布节奏
1. **视觉验收**：逐张核对脚本自动保存的过程截图（封面零裁切、无红框报错、字幕已发布）。
2. **错峰排期策略**：
   - **长视频（YouTube + B 站）**：间隔 **24–48 小时**发布一期，黄金时间 **20:00（UTC+8）**；避免同一天连发两条长视频互相分流冷启动推荐。
   - **短视频（X + TikTok）**：在长视频上线后 **0–12 小时内**同步或错峰发 3:4 精华短片导流；X 主推文**严禁放外链**，发完 10 秒内在评论区第 1 条补 YouTube 长视频与开源课件链接并置顶。
   - **国内竖版平台（小红书 / 抖音 / 视频号 / 快手）**：直接复用 `short_3x4/output/` 成片、3:4 封面与 `短视频发布信息.md`，按选题匹配度择优手动发布，后续积累数据后再决定是否扩展自动化。

---

## 三、首批 3 套标杆作品发布看板（2026-12-06）

| 作品 | 横版 16:9 长片状态 | 竖版 3:4 短片（≤3min）状态 | 下一步动作 |
|---|---|---|---|
| **1. 《运营 X 从 0 到 1 万粉 · 第 1 期》** | ✅ YouTube 已传（不公开 `youtu.be/quEpigQmqUg`，中英 CC 已发）<br>✅ B 站已存草稿（4:3 封面 + 标题 + 简介） | ✅ 已出片 `02:57`（`x-1/short_3x4/output/`）<br>✅ 已配 `封面_3x4.jpg` + 文案包 | YouTube & B 站定 **12-06 20:00** 同步发布；随后用 `tiktok-publisher` 传竖版草稿并手发 X |
| **2. 《Rex 终端深度实测》** | ✅ YouTube 已上线 | ✅ 已出片 `02:44`（`rex讲解/short_3x4/output/`）<br>✅ TikTok 已存草稿（`Drafts 1`） | TikTok 草稿箱复核点发布；X 手发 3:4 短片给 YouTube 导流；B 站可按需一键补发长片 |
| **3. 《X Polyglot 英文区神器》** | ✅ YouTube 已上线（已补齐双语 CC 与 SEO） | ✅ 已出片 `02:58`（`x-polyglot/short_3x4/output/`）<br>✅ 已配 `封面_3x4.jpg` + 文案包 | 用 `tiktok-publisher` 传竖版草稿；X 与国内平台按需手发 |

---

## 四、平台避坑铁律备忘（实机血泪沉淀）

1. **B 站主封面必须是 4:3**：首页推荐流主卡片是 `4:3`，严禁拿 `16:9` 顶替导致左右裁字；上传后需走完「完成 → 确认同步 → 等 `制作中...` 结束再点完成」三段式确认。
2. **YouTube 高级功能审核期外链红框**：审核通过前简介中 `https://` 会触发红框拦截，`youtube-studio-publisher` 已内置自动检测并剥离 `https://` 重填，审核通过后自动恢复直链。
3. **短视频首帧零黑场**：3:4 短片 `t = 0.0s` 严禁黑场淡入，保证 X / TikTok 信息流自动播放首帧抓眼；所有字幕和要点卡必须避开底部 21% 与右侧 14% 平台 UI 区。
4. **全平台严守安全闸门**：三大自动发布 Skill 均默认落盘为 `unlisted` / `draft`，公开推送必须人工显式确认。
