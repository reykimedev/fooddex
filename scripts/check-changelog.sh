#!/usr/bin/env bash
# Fails when a pull request changes what users see but adds no changelog.d fragment.
# Usage: scripts/check-changelog.sh <base-ref> "<pr title>"
set -euo pipefail
base="$1"
title="$2"

# Conventional Commits types that never change what users see.
if [[ "$title" =~ ^(chore|ci|docs|test|refactor|build|style|revert)(\(.*\))?!?: ]]; then
  echo "No fragment needed for a '${BASH_REMATCH[1]}' pull request."
  exit 0
fi

changed=$(git diff --name-only --diff-filter=ACMRD "$base"...HEAD)
added=$(git diff --name-only --diff-filter=A "$base"...HEAD)

# Code users run: the app, the shared core and the server (not tests or the build scripts).
visible=$(grep -E '^(mobile/(src/|App\.tsx)|packages/core/src/|backend/fooddex/)' <<<"$changed" \
  | grep -vE '(\.test\.tsx?|/tests?/)' || true)
if [ -z "$visible" ]; then
  echo "No app, core or server code changed."
  exit 0
fi

if grep -qE '^changelog\.d/[^/]+\.(added|changed|fixed|removed|deprecated|security)\.md$' <<<"$added"; then
  echo "Changelog fragment found."
  exit 0
fi

echo "::error::This pull request changes the app, core or server but adds no changelog.d fragment."
echo "Add changelog.d/<short-name>.<added|changed|fixed|removed|deprecated|security>.md (see changelog.d/README.md),"
echo "or use a chore/ci/docs/test/refactor/build title if users see no change."
exit 1
