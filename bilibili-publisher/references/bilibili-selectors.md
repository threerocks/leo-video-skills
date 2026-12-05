# Bilibili Creator Center Verified Selectors & Notes

Verified against live `https://member.bilibili.com/platform/upload/video/frame` (Chrome 158, logged-in Creator Center).

- **Upload Entry (Main Document — No Iframe)**:
  - Video file input: `input[type=file][name="buploader"][accept*=".mp4"]`
- **Metadata Form (Rendered after selecting video)**:
  - Cover trigger: `.cover-empty-pill, .cover-slot` (`+ 添加封面`)
  - Cover modal image input: `input[type=file][accept*="image"]` → click `完成` (1st) → click secondary sync dialog `确认同步` (`videoup-confirm-modal`) → click `完成` (2nd) to save & close modal
  - Title input (max 80 chars): `input[placeholder="请输入稿件标题"]` (`maxlength="80"`)
  - 2026 Required Declaration (`* 创作声明`): `input[placeholder*="创作声明"]` (e.g. `内容无需标注`)
  - Category dropdown: `.select-controller` → parent category item → sub-category item
  - Tags input (max 10 tags, Enter to add): `input[placeholder*="按回车键Enter创建标签"]`
  - Description editor (max 2000 chars): `.ql-editor`
  - Save Draft button: `span.submit-draft` (`存草稿`)
  - Publish button: `span.submit-add` (`立即投稿`)
- **Platform Limits**:
  - Video: up to 16 GB (64 GB for >= 1,000 followers), up to 10h
  - Title: max 80 chars
  - Tags: max 10 tags, each <= 20 chars
  - Description: max 2,000 chars
