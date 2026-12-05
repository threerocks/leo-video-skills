# YouTube Studio Verified Selectors & Anti-Detection Notes

All selectors below are verified against live YouTube Studio (Polymer `ytcp-*` / `tp-yt-*` web components, tested on Chrome 158 / Simplified Chinese & English UI).

> **Important**: Always use `Runtime.evaluate` **read-only** to inspect rects/text, and perform every interaction through Chrome CDP `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` / `Input.insertText` (see `scripts/cdp_human.mjs`).

## 1. Upload Entry
- Dashboard quick upload icon: `#upload-icon` (`ytcp-icon-button`)
- Upload modal file input: `input[type=file][name="Filedata"]`

## 2. Step 1 — Details (`详细信息`)
- Scrollable modal body: `ytcp-uploads-dialog #scrollable-content`
- Title editable box: `#title-textarea #textbox` (inside `ytcp-social-suggestions-textbox#title-textarea`)
- Description editable box: `#description-textarea #textbox`
  - External link verification error check: `#description-textarea[invalid]` or text matching `/外部链接|一次性验证|external link|one-time verification/i`
- Thumbnail file input: `ytcp-video-thumbnail-editor input#file-loader` (`accept="image/jpeg,image/png"`)
- Playlist dropdown trigger: `ytcp-video-metadata-playlists ytcp-text-dropdown-trigger`
  - Playlist item labels inside dialog: `span.label.label-text.ytcp-checkbox-group`
  - Done button: `ytcp-playlist-dialog ytcp-button.done-button`
- Audience radio ("Not Made For Kids"): `tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]`
- Expand advanced section ("展开" / "Show more"): `#toggle-button`
- Tags chip input: `ytcp-free-text-chip-bar input#text-input` (existing chips: `ytcp-free-text-chip-bar ytcp-chip #chip-text`)
- Video language dropdown: `#language-input ytcp-text-dropdown-trigger`
- Category dropdown: `#category ytcp-text-dropdown-trigger`
- Open dropdown menu items: `tp-yt-paper-listbox tp-yt-paper-item`
- Video link & upload progress (read-only): `a.ytcp-video-info, a[href*="youtu.be/"]` and `.progress-label`

## 3. Wizard Navigation
- Step badges: `#step-badge-0` .. `#step-badge-3`
- Next step button: `#next-button`
- Final Save / Publish / Schedule button: `#done-button`

## 4. Step 2 — Video Elements (`视频元素`)
- End screen Add button: `#endscreens-button` (disabled until SD processing completes)
- Inside end screen modal (`ytve-endscreen-modal`):
  - Import button text: `从视频导入` / `Import from video`
  - Video picker dialog cards: `ytcp-video-pick-dialog ytcp-entity-card`
  - Save button: `ytve-endscreen-modal #save-button`

## 5. Step 4 — Visibility (`公开范围`)
- Private: `tp-yt-paper-radio-button[name="PRIVATE"]`
- Unlisted: `tp-yt-paper-radio-button[name="UNLISTED"]`
- Public: `tp-yt-paper-radio-button[name="PUBLIC"]`
- Schedule: `#schedule-radio-button` / `tp-yt-paper-radio-button[name="SCHEDULE"]`
  - Date picker trigger: `#datepicker-trigger` → `ytcp-date-picker input`
  - Time input: `#time-of-day-container input`

## 6. Post-Save Subtitles Page (`/video/<videoId>/translations`)
- Primary language manual SRT upload button: `#upload-default-language-button` (`手动上传字幕`)
- Primary language caption editor button: `#m2-editor-button` (`编辑字幕`)
- Native SRT file input (loads captions directly): `input#captions-file-loader`
- Caption editor Publish button: `#publish-button` (`发布` / `Publish`)
- Add translation language button: `#add-translations-button` (`添加语言` / `Add language`)
- Unified language dialog manual subtitles button: `#language-details-text-button-subtitles`
- Classic table fallback rows: `ytgn-video-translation-row` (captions cell: `[id*="captions"], [class*="captions"]`)

## 7. Known Gotchas
1. **macOS `Cmd+A` in CDP**: `Input.dispatchKeyEvent` with `modifiers: 4` (Meta) must include `commands: ['selectAll']` for Chromium on macOS to execute Select All inside `contenteditable` Polymer boxes (`#textbox`).
2. **24h Advanced Features Verification**: New/unverified channels cannot save `https://` links in video descriptions; stripping `https://` immediately resolves the red border.
3. **Chapter Timestamps**: Any leading space before `00:00` prevents YouTube from parsing chapters. Always left-trim timestamp lines.
