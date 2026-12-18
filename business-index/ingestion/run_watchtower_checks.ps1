param(
    [string]$ParquetUrl = "",
    [switch]$SkipDuckDb,
    [switch]$SkipCloudflareTests
)

$ErrorActionPreference = "Stop"
Set-Location "D:\watchtower-bi-pilot"

if (-not $SkipDuckDb) {
    $wtPy = Join-Path $env:USERPROFILE ".watchtower-tools\duckdb\Scripts\python.exe"
    $pyExe = if (Test-Path $wtPy) { $wtPy } else { "python" }
    $verifyScript = "business-index/ingestion/verify_duckdb_env.py"

    if (Test-Path $verifyScript) {
        $pyArgs = @("-B", $verifyScript)
        if ($ParquetUrl) { $pyArgs += @("--parquet-url", $ParquetUrl) }

        Write-Host "--- DUCKDB CHECK ---"
        & $pyExe @pyArgs 2>&1 |
            Select-String -Pattern "DuckDB version|Spatial smoke check|Extension |Parquet|Error|Traceback|Exception" |
            ForEach-Object { $_.Line }
    } else {
        Write-Host "Missing: $verifyScript"
    }
}

if (-not $SkipCloudflareTests) {
    $tests = @(
        "business-index/milestone3/cloudflare/worker.safety.test.mjs",
        "business-index/milestone3/cloudflare/gateway.test.cjs",
        "business-index/milestone3/cloudflare/snapshot.test.cjs",
        "business-index/milestone3/cloudflare/search.test.cjs"
    )
    Write-Host "--- CLOUDFLARE TESTS ---"
    node --test @tests 2>&1 |
        Select-String -Pattern "^(✔|✖|ℹ tests |ℹ pass |ℹ fail |ℹ duration_ms)|Error:|AssertionError|ERR_" |
        ForEach-Object { $_.Line }
}
