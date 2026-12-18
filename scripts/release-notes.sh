#!/usr/bin/env bash
# Prints the CHANGELOG.md section of one version, plus install lines.
# Usage: scripts/release-notes.sh 0.2.0
set -euo pipefail
cd "$(dirname "$0")/.."

want="${1:?usage: $0 <version>}"

awk -v v="$want" '
  index($0, "## [" v "]") == 1 { on = 1; next }
  on && (/^## \[/ || /^\[[^]]+\]: /) { exit }
  on { print }
' CHANGELOG.md

cat <<'EOF'

### Install

```bash
/plugin marketplace add ntt0601zcoder/claude-usage-optimizer
/plugin install read-router@claude-usage-optimizer
```
EOF
