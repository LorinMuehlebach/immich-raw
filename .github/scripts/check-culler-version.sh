#!/usr/bin/env bash
# The culler has its own version (services/culler/pyproject.toml); released culler images are
# tagged with it. This fails when the culler changed since a release but kept that release's
# version, or when its version went down.
#
#   .github/scripts/check-culler-version.sh [<release tag>]
#
# Without a tag it compares with the newest release (the highest v* tag), working tree included.
# Tests and Markdown don't count as a change: they don't change what the image does.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

base=${1:-$(git tag --list 'v[0-9]*' --sort=-v:refname | head -n 1)}
if [[ -z "$base" ]]; then
  echo "No release tag to compare with (fetch the tags: git fetch --tags)." >&2
  exit 1
fi

version_of() { sed -n 's/^version = "\(.*\)"$/\1/p' | head -n 1; }
now=$(version_of < services/culler/pyproject.toml)
then=$(git show "$base:services/culler/pyproject.toml" | version_of)
# Up to 0.3.0 the culler had no version of its own (pyproject said 0.1.0) and its images were
# tagged with the release's.
if [[ "$then" == 0.1.0 ]]; then then=${base#v}; fi

changed=$(git diff --name-only "$base" -- services/culler \
  ':(exclude)services/culler/tests' ':(exclude)services/culler/**/*.md' ':(exclude)services/culler/*.md')

echo "Culler version: $now (at $base: $then)"
if [[ "$now" != "$then" ]]; then
  lowest=$(printf '%s\n%s\n' "$now" "$then" | sort -V | head -n 1)
  if [[ "$lowest" == "$now" ]]; then
    echo "The culler's version went down: $then at $base, $now now." >&2
    exit 1
  fi
  echo "ok: a new culler version."
  exit 0
fi
if [[ -n "$changed" ]]; then
  echo "The culler changed since $base but is still version $now. Raise \"version\" in" >&2
  echo "services/culler/pyproject.toml (and run \`uv lock\` there). Changed:" >&2
  sed 's/^/  /' <<< "$changed" >&2
  exit 1
fi
echo "ok: the culler is unchanged since $base."
