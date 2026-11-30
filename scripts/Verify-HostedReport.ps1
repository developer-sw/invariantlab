[CmdletBinding()]
param([Parameter(Mandatory)][string]$ReportPath)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$report = (Resolve-Path -LiteralPath $ReportPath).Path
$targets = Get-Content -Raw -LiteralPath (Join-Path $root '.local/hosted-report-origins.json') | ConvertFrom-Json
if ($targets.hosting -cnotmatch '^https://[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.web\.app$' -or
    $targets.api -cnotmatch '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com$') {
    throw 'The verified local release destinations are missing or invalid.'
}
Write-Host ('Checking the retained report at ' + $targets.api)
$names = 'INVARIANTLAB_HOSTING_ORIGIN','INVARIANTLAB_RENDER_API_ORIGIN','INVARIANTLAB_OPERATOR_TOKEN'
$saved = @{}
foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$secret = $null
try {
    $env:INVARIANTLAB_HOSTING_ORIGIN = $targets.hosting
    $env:INVARIANTLAB_RENDER_API_ORIGIN = $targets.api
    if (-not $env:INVARIANTLAB_OPERATOR_TOKEN) {
        $secret = Read-Host 'Render operator credential (hidden)' -AsSecureString
        $env:INVARIANTLAB_OPERATOR_TOKEN = [System.Net.NetworkCredential]::new('', $secret).Password
    }
    node (Join-Path $root 'scripts/Verify-WorkbenchReport.mjs') $report --render
    if ($LASTEXITCODE) { throw 'The export could not be verified against Render.' }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
    if ($secret) { $secret.Dispose() }
}
