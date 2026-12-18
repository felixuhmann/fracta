#!/bin/sh
# Install the pinned Codex skills in this checkout only.
set -eu
cd "$(dirname "$0")/.."
revision=1f97edcf43e2d2543275c28e09700e85f2a3a941
dest=.agents/skills

if [ -L "$dest" ]; then
  echo "Refusing to install through a symlink at $dest." >&2
  exit 1
fi
if [ "$(cat "$dest/.pstack-revision" 2>/dev/null || true)" = "$revision" ] &&
   [ -f "$dest/poteto-mode/SKILL.md" ]; then
  echo "pstack $revision is already installed."
  exit 0
fi

stage=$(mktemp -d .agents/.pstack.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
git init -q "$stage"
git -C "$stage" fetch -q --depth=1 https://github.com/backnotprop/pstack.git "$revision"
git -C "$stage" checkout -q FETCH_HEAD -- skills LICENSE
cp "$stage/LICENSE" "$stage/skills/pstack.LICENSE"

# Upstream Codex skills default to a user-wide file. Use the repository root instead.
for skill in "$stage"/skills/*/SKILL.md; do
  sed 's|~/\.agents/pstack-models\.md|.agents/pstack-models.md|g' "$skill" > "$stage/local.md"
  mv "$stage/local.md" "$skill"
done

# Ignore only the generated files. Fracta's own skills can still be tracked.
(
  cd "$stage/skills"
  printf '%s\n' "$revision" > .pstack-revision
  printf '/%s\n' .gitignore .pstack-revision pstack.LICENSE */ > .gitignore
)
mkdir -p "$dest"
set -- "$stage"/skills/* "$stage/skills/.gitignore" "$stage/skills/.pstack-revision"
for src do
  target="$dest/${src##*/}"
  if [ -e "$target" ] || [ -L "$target" ]; then
    echo "Cannot install pstack without overwriting $target." >&2
    exit 1
  fi
done
mv "$@" "$dest/"
echo "Installed pstack $revision in $dest."
