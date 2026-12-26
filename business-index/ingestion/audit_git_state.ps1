$ErrorActionPreference = "Stop"
Set-Location "D:\watchtower-bi-pilot"

Write-Host "--- REMOTES ---"
git remote -v

Write-Host "--- BRANCHES & HEAD ---"
git branch -vv
git rev-parse --short HEAD

Write-Host "--- WORKING TREE ---"
git status --short
git diff --stat

$mainRef = if (git show-ref --verify --quiet "refs/remotes/origin/main") {
    "origin/main"
} elseif (git show-ref --verify --quiet "refs/heads/main") {
    "main"
} else {
    $null
}

if ($mainRef) {
    Write-Host "--- DELTAS VS $mainRef ---"
    $refs = git for-each-ref --format="%(refname:short)" refs/remotes refs/heads | Sort-Object -Unique
    foreach ($r in $refs) {
        if ($r -ne $mainRef) {
            $ahead = git rev-list --count "$mainRef..$r" 2>$null
            $behind = git rev-list --count "$r..$mainRef" 2>$null
            if ($LASTEXITCODE -eq 0) {
                Write-Host ("{0,-44} ahead={1} behind={2}" -f $r, $ahead, $behind)
            }
        }
    }
} else {
    Write-Host "--- DELTAS VS MAIN ---"
    Write-Host "No local or origin/main ref found yet."
    git show-ref
}
