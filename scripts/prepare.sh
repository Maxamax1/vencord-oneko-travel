#!/usr/bin/env bash
# Decides whether a build is needed and pins the newest Vencord commit in vencord.version.
#
# Every build is named after a commit of THIS repo, because Vencord's updater lists changes by
# comparing the installed hash with the head of the repo it was built from.
#
# RELEASED: short hash of the currently released build, empty if there is none
set -euo pipefail

UPSTREAM=${UPSTREAM:-https://github.com/Vendicated/Vencord}
OUT=${GITHUB_OUTPUT:-/dev/stdout}

new=$(git ls-remote "$UPSTREAM" refs/heads/main | cut -f1)
[[ $new =~ ^[0-9a-f]{40}$ ]] || { echo "Could not read the Vencord version" >&2; exit 1; }
old=$(cat vencord.version)

if [[ $new != "$old" ]]; then
    echo "$new" > vencord.version
    git -c user.name="github-actions[bot]" \
        -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
        commit -q -m "Vencord ${new:0:7} übernommen" \
        -m "https://github.com/Vendicated/Vencord/compare/${old:0:12}...${new:0:12}" \
        -- vencord.version
    git push -q origin HEAD:main
fi

build=true
# Also true after a failed build: the released hash is then still an older commit
if [[ -n ${RELEASED:-} ]] && git cat-file -e "$RELEASED^{commit}" 2>/dev/null &&
    git diff --quiet "$RELEASED" HEAD -- plugins scripts test .github/workflows/build.yml vencord.version; then
    build=false
fi

{
    echo "build=$build"
    echo "commit=$(git rev-parse HEAD)"
    echo "vencord=$new"
} | tee -a "$OUT"
