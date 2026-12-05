# TikTok Studio Verified Selectors & Notes

Verified against live `https://www.tiktok.com/tiktokstudio/upload` (Chrome 158, logged-in English UI, with Simplified Chinese fallbacks).

- **Upload Entry (Main Document — No Iframe)**:
  - Video file input: `input[type=file][accept*="video"]` (`accept="video/*"`)
- **Post-Upload Form**:
  - Caption editor: `.public-DraftEditor-content, div[contenteditable="true"][role="textbox"]` (max 2,200 chars; typing `#tag` opens hashtag dropdown → pause ~800ms → real `Enter` converts to native hashtag chip)
  - Cover modal: button matching `Edit cover` / `编辑封面` → tab `Upload cover` / `上传封面` → `input[type=file][accept*="image"]` → `Confirm` / `确认`
  - Visibility dropdown: `Everyone` / `Friends` / `Only you` (`所有人` / `好友` / `仅自己`)
  - Action buttons: `Save draft` / `保存草稿` (default safe gate) and `Post` / `发布` (requires `--confirm-post`)
- **Platform Specs**:
  - Max size: 30 GB, max duration: 60 min (recommended <= 3 min, hard skill guardrail <= 6 min)
  - Recommended aspect ratio: `3:4` (`1080×1440`) or `9:16` (`1080×1920`)
