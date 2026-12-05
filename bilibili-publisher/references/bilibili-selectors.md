# Bilibili Creator Center Verified Selectors & Notes

Verified against live `https://member.bilibili.com/platform/upload/video/frame` (Chrome 158, logged-in Creator Center).

- **Upload Entry (Main Document — No Iframe)**:
  - Video file input: `input[type=file][name="buploader"][accept*=".mp4"]`
- **Metadata Form (Rendered after selecting video)**:
  - Cover trigger: `.cover-upload-mask, .bcc-upload-wrapper, .cover-content-upload`
  - Cover modal image input: `input[type=file][accept*="image"]`
  - Title input (max 80 chars): `.video-title input.input-val, input[maxlength="80"]`
  - Type radios: text match `自制` / `转载`
  - Category dropdown: `.select-controller` → parent category item → sub-category item
  - Tags input (max 10 tags, Enter to add): `.tag-input-wrp input.input-val`
  - Description editor (max 2000 chars): `.desc-text .ql-editor, .archive-info-editor .ql-editor`
  - Save Draft button: `.submit-draft` (`存草稿`)
  - Publish button: `.submit-add` (`立即投稿`)
- **Platform Limits**:
  - Video: up to 16 GB (64 GB for >= 1,000 followers), up to 10h
  - Title: max 80 chars
  - Tags: max 10 tags, each <= 20 chars
  - Description: max 2,000 chars
