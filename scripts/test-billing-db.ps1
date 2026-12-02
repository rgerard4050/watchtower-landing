param(
  [ValidateSet('Auto','Native','PGlite')][string]$Engine='Auto',
  [string]$PostgresBin='C:\Program Files\PostgreSQL\17\bin'
)
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$share=Join-Path (Split-Path -Parent $PostgresBin) 'share\postgres.bki'
if($Engine -eq 'Auto'){if(Test-Path -LiteralPath $share){$Engine='Native'}else{$Engine='PGlite'}}
if($Engine -eq 'PGlite'){
  $tmp=Join-Path ([IO.Path]::GetTempPath()) ('watchtower-billing-pglite-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $old=$env:WATCHTOWER_PGLITE
  Push-Location $repo
  try {
    # Use the pinned locally cached package only. No network, scripts, project dependencies or lockfile changes.
    npm.cmd install --offline --ignore-scripts --no-audit --no-fund --no-package-lock --prefix $tmp @electric-sql/pglite@0.6.0
    if($LASTEXITCODE -ne 0){throw 'Offline PostgreSQL engine unavailable. Use a complete local PostgreSQL installation.'}
    $env:WATCHTOWER_PGLITE=Join-Path $tmp 'node_modules\@electric-sql\pglite'
    node scripts/test-billing-db-offline.cjs
    if($LASTEXITCODE -ne 0){throw 'PostgreSQL billing regression failed'}
  } finally {
    Pop-Location
    $env:WATCHTOWER_PGLITE=$old
    if((Test-Path -LiteralPath $tmp) -and (Split-Path -Leaf $tmp) -match '^watchtower-billing-pglite-[a-f0-9]{32}$'){
      Remove-Item -LiteralPath $tmp -Recurse -Force
    }
  }
  exit 0
}
if(-not(Test-Path -LiteralPath $share)){throw 'PostgreSQL share/postgres.bki is missing. Use -Engine PGlite if the package is cached.'}
$base=Join-Path ([IO.Path]::GetTempPath()) ('watchtower-billing-pg-'+[guid]::NewGuid().ToString('N'))
$data=Join-Path $base 'data'; $log=Join-Path $base 'postgres.log'; $pwfile=Join-Path $base 'password.tmp'
$started=$false; $oldPassword=$env:PGPASSWORD
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0); $listener.Start(); $port=$listener.LocalEndpoint.Port; $listener.Stop()
New-Item -ItemType Directory -Path $base | Out-Null
$password=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
[IO.File]::WriteAllText($pwfile,$password,[Text.UTF8Encoding]::new($false))
try {
  & (Join-Path $PostgresBin 'initdb.exe') -D $data -U postgres --auth=scram-sha-256 --pwfile=$pwfile -E UTF8 --no-locale
  if($LASTEXITCODE -ne 0){throw 'Disposable initdb failed'}
  Remove-Item -LiteralPath $pwfile -Force
  & (Join-Path $PostgresBin 'pg_ctl.exe') -D $data -l $log -o "-h 127.0.0.1 -p $port" -w start
  if($LASTEXITCODE -ne 0){throw 'Disposable postgres start failed'}
  $started=$true; $env:PGPASSWORD=$password
  foreach($file in @('tests/business-billing-db.fixture.sql','docs/recovery/BILLING_ATOMIC_EVENT_CANDIDATE.sql','tests/business-billing-db.test.sql')){
    & (Join-Path $PostgresBin 'psql.exe') -X -h 127.0.0.1 -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -f (Join-Path $repo $file)
    if($LASTEXITCODE -ne 0){throw "PostgreSQL test failed: $file"}
  }
  Write-Output 'PASS: all local PostgreSQL billing checks'
} finally {
  $env:PGPASSWORD=$oldPassword
  $safeToDelete=$true
  if($started){
    & (Join-Path $PostgresBin 'pg_ctl.exe') -D $data -m fast -w stop
    if($LASTEXITCODE -ne 0){$safeToDelete=$false; Write-Warning "Disposable PostgreSQL stop failed; retained $base"}
  }
  if($safeToDelete -and (Test-Path -LiteralPath $base) -and (Split-Path -Leaf $base) -match '^watchtower-billing-pg-[a-f0-9]{32}$'){
    Remove-Item -LiteralPath $base -Recurse -Force
  }
}