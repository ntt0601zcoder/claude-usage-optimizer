#!/usr/bin/env bash
# Checks that every version in the repo equals the one given, and that
# CHANGELOG.md has a section for it. Usage: scripts/check-release.sh 0.2.0
set -euo pipefail
cd "$(dirname "$0")/.."

want="${1:?usage: $0 <version>}"
bad=0

check() { # <file> <what> <found>
  if [ "$3" != "$want" ]; then
    echo "✘ $1: $2 is '$3', expected '$want'"
    bad=1
  else
    echo "✔ $1: $2"
  fi
}

for f in plugins/*/.claude-plugin/plugin.json; do
  check "$f" version "$(jq -r .version "$f")"
done

market=.claude-plugin/marketplace.json
while IFS=$'\t' read -r name version; do
  check "$market" "plugins[$name].version" "$version"
done < <(jq -r '.plugins[] | [.name, .version] | @tsv' "$market")

if grep -q "^## \[$want\] - " CHANGELOG.md; then
  echo "✔ CHANGELOG.md: section [$want]"
else
  echo "✘ CHANGELOG.md: no '## [$want] - <date>' section"
  bad=1
fi

exit "$bad"
