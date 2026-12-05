#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
SKILLS=(
  "leo-video-editor"
  "leo-short-video-editor"
  "youtube-studio-publisher"
  "bilibili-publisher"
  "tiktok-publisher"
)

TARGETS=(
  "$HOME/.gemini/config/skills"
  "$HOME/.agents/skills"
)

# Optional: also link into Claude Code global skills if directory exists
if [ -d "$HOME/.claude/skills" ]; then
  TARGETS+=("$HOME/.claude/skills")
fi

for target_dir in "${TARGETS[@]}"; do
  mkdir -p "$target_dir"
  for skill in "${SKILLS[@]}"; do
    src="$REPO_DIR/$skill"
    dst="$target_dir/$skill"
    if [ -L "$dst" ] || [ -e "$dst" ]; then
      rm -rf "$dst"
    fi
    ln -s "$src" "$dst"
    echo "[linked] $dst -> $src"
  done
done

echo ""
echo "Done! Installed ${#SKILLS[@]} skills: ${SKILLS[*]}"
