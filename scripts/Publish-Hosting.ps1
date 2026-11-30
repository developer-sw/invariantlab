[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com$')][string]$RenderOrigin)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$keys = @('VITE_FIREBASE_PROJECT_ID','VITE_FIREBASE_API_KEY','VITE_FIREBASE_APP_ID','VITE_RECAPTCHA_SITE_KEY')
$restore = @{}
foreach ($name in $keys + @('VITE_INVARIANTLAB_RENDER_API_ORIGIN','INVARIANTLAB_RENDER_API_ORIGIN','INVARIANTLAB_HOSTING_ORIGIN','NODE_ENV')) {
    $restore[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
Push-Location $root
try {
    $cli = Join-Path $root '.local/hosting-tools/node_modules/.bin/firebase.cmd'
    if (-not (Test-Path -LiteralPath $cli)) { $cli = (Get-Command firebase -ErrorAction Stop).Source }
    $settings = 'frontend/.env.local'
    if (-not (Test-Path -LiteralPath $settings)) { $settings = 'experiments/stage05-firebase/.env.local' }
    foreach ($line in Get-Content -LiteralPath $settings) {
        if ($line -match '^\s*([A-Z_]+)\s*=\s*(.*?)\s*$' -and $Matches[1] -cin $keys) {
            [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim('"').Trim("'"), 'Process')
        }
    }
    foreach ($key in $keys) {
        if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($key))) { throw "Missing required setting $key" }
    }
    $project = $env:VITE_FIREBASE_PROJECT_ID
    if ($project -cnotmatch '^[a-z][a-z0-9-]{4,28}[a-z0-9]$') { throw 'Invalid Firebase project selection.' }
    $env:INVARIANTLAB_HOSTING_ORIGIN = 'https://' + $project + '.web.app'
    $env:INVARIANTLAB_RENDER_API_ORIGIN = $RenderOrigin
    $env:VITE_INVARIANTLAB_RENDER_API_ORIGIN = $RenderOrigin
    $env:NODE_ENV = 'production'
    node scripts/render-release.mjs
    if ($LASTEXITCODE) { throw 'The Render API must be ready before publishing this build.' }
    $list = & $cli hosting:sites:list --project $project --non-interactive --json 2>$null | Out-String
    if ($LASTEXITCODE) { throw 'Hosting management access failed. Run firebase login with the account that owns this project.' }
    $sites = ($list | ConvertFrom-Json).result.sites
    if (-not ($sites | Where-Object { ($_.name -split '/')[-1] -ceq $project })) { throw 'The default Hosting site was not found in the selected project.' }
    npm --prefix frontend run build
    if ($LASTEXITCODE) { throw 'Frontend build failed.' }
    node scripts/Verify-Hosting.mjs
    if ($LASTEXITCODE) { throw 'Static asset verification failed.' }
    $null = & $cli deploy --only hosting --project $project --non-interactive --json 2>$null
    if ($LASTEXITCODE) { throw 'The Hosting release command failed. Check CLI access and Spark quota in the Firebase console.' }
    node scripts/Verify-Hosting.mjs --live
    if ($LASTEXITCODE) { throw 'The release was submitted, but public response verification failed.' }
    $localDirectory = New-Item -ItemType Directory -Path (Join-Path $root '.local') -Force
    @{ hosting = $env:INVARIANTLAB_HOSTING_ORIGIN; api = $RenderOrigin } | ConvertTo-Json |
        Set-Content -LiteralPath (Join-Path $localDirectory.FullName 'hosted-report-origins.json') -Encoding utf8
} finally {
    foreach ($name in $restore.Keys) { [Environment]::SetEnvironmentVariable($name, $restore[$name], 'Process') }
    Pop-Location
}
