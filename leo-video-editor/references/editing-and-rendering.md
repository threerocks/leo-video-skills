# 剪辑、动效、缩放与渲染技术手册

整合自 `x-1`（FFmpeg + Chrome CDP 极速流）、`rex讲解`（Remotion Studio 多设备流）与 `口播12-2`（竖屏口播流）的实测工程方案与避坑记录。

---

## 一、本机环境与常用工具路径

- **本地高速语音打轴（Apple Silicon Metal 加速）**：
  - Python 解释器：`/Users/liulei/tools/vsp-venv/bin/python`
  - 语音引擎：`mlx_whisper`，已缓存模型 `mlx-community/whisper-large-v3-turbo`
  - 约 22 分钟中文音频带 `word_timestamps=True` 仅需约 60–80 秒。
- **Cap 录屏包结构（`.cap`）与 CLI**：
  - 原始文件位于 `<项目>.cap/content/segments/segment-0/`：`display.mp4`（Retina 3456×2234 120fps）、`camera.mp4`（1280×720 30fps）、`audio-input.ogg`、`cursor.json`（含精确归一化 `(x, y)` 点击与红笔画圈坐标！）、`start-times.json`。
  - Cap CLI：`/Applications/Cap.app/Contents/MacOS/cap-cli`（支持 `project validate/inspect/config`、`export`）。
  - Cap 内置无版权 Lo-Fi 音乐库：`/Applications/Cap.app/Contents/Resources/assets/music/`（推荐 `lofi-smooth-pulsebox.mp3` 或 `lofi-study-calm-peaceful-chill-hop-fassounds.mp3`）。
- **音视频编码与矢量素材渲染**：
  - `ffmpeg` 8.1.2（`/opt/homebrew/bin/ffmpeg`）：硬件编码 `h264_videotoolbox` + `aac_at`（注意：本机 FFmpeg 未编译 `libass`，不要依赖 `ass`/`subtitles` 滤镜，改用 Chrome CDP 渲染透明双语字幕 PNG + `concat` 叠加，效果反而远超 ASS）。
  - `node` v22+（内置 `WebSocket` 与 `fetch`）+ `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`（`--headless=new --remote-debugging-port=...`）：20 秒批量产出 450+ 张真 `PingFang SC` + CSS 磨砂玻璃透明 PNG。

---

## 二、EDL 精剪与无缝拼接规范

1. **语音识别防幻觉**：
   - 跑 `mlx_whisper` 后务必检查是否有超长单句重复幻觉（如连续重复同一字或片尾静音幻觉）；
   - 发现单段幻觉时，单独切出该时间段并用 `condition_on_previous_text=False` 重跑补丁即可。
2. **静音收紧与断句拼接**：
   - 使用 `ffmpeg silencedetect=noise=-35dB:d=0.65` 检测停顿；
   - 仅收紧 `>= 0.85s` 且不与词时间戳重叠的纯静音，保留前后各 `0.14s`（总计 `0.28s` 自然气口），绝不硬切字尾；
   - 跨 `.cap` 断句续录（如上一段说到一半中断、下一段重起同一句）精确对齐词级边界裁剪，配合 `16ms` 音频等功率淡变做到听感 0 断层。
3. **120fps 原片单遍硬件拼接（提速 5 倍）**：
   - **严禁**对 `display.mp4` 用 `-ss` 循环切片 40 次（会反复软解 120fps 长 GOP 耗时 15 分钟）；
   - 改为每个源 `.cap` **单遍解码一次**：`-hwaccel videotoolbox -i display.mp4 -vf "fps=30,select='between(t,a1,b1)+...',setpts=N/(30*TB),scale=2560:1656:flags=bicubic"`，实测 4 段总计误差 `< 0.08s`。

---

## 三、克制零裁切缩放规范（Zoom & Pan）

- **基本画幅**：MacBook 16:10 录屏（`2560×1656`）在 `1.0x` 下居中裁成 `1920×1080`（天然裁去顶部刘海黑边与底部黑边，让 16:9 课件铺满全屏）。
- **什么时候不放大**：标题大字页、3 列/4 卡大字展示页保持 **`1.0x` 完整展示**，绝不为动而动。
- **什么时候放大及倍率上限**：
  - 顶部/底部细小工具栏：`1.40x–1.50x`
  - 推文卡片 / 极小名片彩蛋（如「关注了你」）：`1.26x–1.55x`
  - 6 卡网格：按**上下整排**居中放大 `1.22x`（完整展示整排 3 张卡，不切边）
  - 5 步横向列表：保持 `cx=0.50` 居中、仅放大 `1.18x`（确保左侧 1–5 序号与右侧正文全部在画面内）
  - 4 宫格 Q&A：逐格放大 `1.28x–1.30x`（完整保留卡片边框与留白）
- **过渡曲线**：使用余弦缓入缓出 `0.5 - 0.5*cos(PI*u)`（时长 `0.60–0.65s`），丝滑无抖动。

---

## 四、人物形象美化与动态避让规范

1. **开场与片尾双屏演播室**：
   - 左侧：深色网格 + 蓝粉光晕 + 双语标题 + 3 张核心亮点/下期预告磨砂卡；
   - 右侧：放入精修的**灰西装黑 T 职业 IP 肖像卡** + `刘老板 @leo_xiaolei` 与粉丝数徽章（取代大号杂乱居家实拍特写）。
2. **课件期精修小画中画（230×230）**：
   - 裁切 `crop=610:610:55:44` 紧扣面部、裁去杂乱背景与墙贴；
   - 轻微降噪润肤提亮：`hqdn3d=2.0:2.0:4.0:4.0,eq=brightness=0.025:contrast=1.04:saturation=1.05`；
   - 叠加带 **顶部柔光暗角渐变（`rgba(16,20,30,0.52) -> transparent`）** 的 `270×270` 圆角白边边框与 `刘老板 · @leo_xiaolei` 金字小铭牌，大幅柔和头顶碎发与白墙反差；
   - 默认在右下角 `(1628, 786)`；遇到右下角画笔栏、右侧名片特写、底部行卡片或 Q4 时，通过平滑缓动表达式**自动上移至右上角 `(1628, 30)`**。
3. **隐私保护**：
   - 对露出 Chrome 书签栏的时段（通常占 `2560×1656` 顶部 `y=0..275`），在拼接流阶段直接叠加 `boxblur=22:3` 彻底模糊，确保零隐私泄露。

---

## 五、双语字幕与动效素材规范

- **横屏磨砂胶囊字幕（延续 `x-polyglot` / `rex讲解` / `x-1`）**：
  - 底部居中 `1920×170` 透明画布，自适应宽度圆角暗色磨砂胶囊 `rgba(14,17,26,0.86)` + `1.5px` 微白边 + 柔和阴影；
  - 上行中文 `PingFang SC 36px Bold #FFFFFF`，下行英文 `SF Pro Display 23px Medium rgba(226,232,245,0.92)`。
- **竖屏口播字幕（延续 `口播12-2`）**：
  - 画面中下部（人物胸口偏上安全区），大号白字黑描边中文（核心强调词明黄高亮）+ 下方紧凑白字黑描边英文。
- **自动植入动效素材**：
  - 动态片头（2.5s）+ 动态片尾（2.6s）；
  - 每个章节切入时左上角滑入双语章节横幅（持停 3.5s）；
  - 金句、最新战绩、避坑清单、彩蛋处滑入高亮浮窗卡片（配柔和 `chime` 音效）；
  - 顶部 5px 明黄进度条实时指示观看进度。

---

## 六、FFmpeg 8.1 实战避坑清单（必读！）

1. **`loop=loop=-1:size=1` 单帧 PNG 提前 EOF**：FFmpeg 8.1 中对单张 PNG 用 `loop` 滤镜会在第 1 帧后消失；**解法**：把所有常驻静态图层（双屏背景、圆角遮罩、画中画边框）预编为 1 秒 30fps 微视频（不透明用 `libx264 -crf 12`，透明用 `qtrle argb`），用 `-stream_loop -1` 挂载，100% 稳定且速度高达 140 fps。
2. **`crop` 缓存首帧 `iw/ih` 导致缩放平移卡在左上角 `(0,0)`**：`scale=eval=frame` 改变尺寸后，下游 `crop` 的 `iw/ih` 仍为首帧值；**解法**：在 `crop` 的 `x`/`y` 表达式中显式用 `CUR_W = 1920*Z(t)` 和 `CUR_H = 1242*Z(t)` 计算居中偏移。
3. **`concat` 透明叠加轨长空白段导致 `fps=30` 爆内存卡死**：若 `concat.txt` 单条 `duration` 超过几十秒，`fps=30` 会一次性展开上万帧 RGBA；**解法**：把所有超过 `2.0s` 的条目切分成 `<= 2.0s` 的重复小块，同时全部叠加轨转为 `format=yuva420p`（避免 `format=rgb` 转换），实测稳定跑满 **130–145 fps（4.5 倍实时速度）**。
4. **Remotion Studio 适用场景**：若视频包含大量**手机竖屏录屏 + Mac 桌面画中画联动 + 复杂 React 数据可视化动画**（参考 `/Users/liulei/video/rex讲解/remotion-studio/`），直接复用其组件架构渲染。

---

## 七、音频母带标准参数

- 人声链：`highpass=f=85,afftdn=nf=-24:tn=1,equalizer=f=260:t=q:w=1.2:g=-2.0,equalizer=f=3200:t=q:w=1.4:g=2.2,acompressor=threshold=-20dB:ratio=2.8:attack=10:release=120:makeup=2.2,loudnorm=I=-16:TP=-1.5:LRA=9`
- BGM 响度包络：片头渐入 `-13dB` → 口播平滑闪避至 `-27.5dB` → 片尾渐起 `-14.5dB` → 末 0.9s 淡出。
- 输出封装：`aac_at -b:a 256k`，成片 MP4 必须加 `-movflags +faststart`。

---

## 八、交付前 12 帧视觉 + 音画质检流程

成片渲染完毕后，必须执行：
1. 抽取全片 12 个覆盖全流程的时间点（片头、开场双屏、首章横幅、每类放大特写、隐私模糊时段、浮窗卡片、字幕、片尾双屏、片尾卡），用 `magick montage` 拼成 2 张 2×3 质检图并用 `read_file` 逐帧目检；
2. 抽取跨段拼接点前后 8 秒音频用 `read_file` 实听确认无爆音、无重字、无漂移；
3. 用 `ffprobe` 校验主视频流、音频流与 `attached_pic` 封面流完整存在。
