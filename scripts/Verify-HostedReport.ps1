[CmdletBinding()]
param([Parameter(Mandatory)][string]$ReportPath, [switch]$RecordOracleCheck)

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
    $exportHash = (Get-FileHash -LiteralPath $report -Algorithm SHA256).Hash.ToLowerInvariant()
    node (Join-Path $root 'scripts/Verify-WorkbenchReport.mjs') $report --render
    if ($LASTEXITCODE) { throw 'The export could not be verified against Render.' }
    if ($RecordOracleCheck) {
        $run = (Get-Content -Raw -LiteralPath $report | ConvertFrom-Json).report
        if ($run.id -notmatch '^[0-9a-f-]{36}$' -or (Get-FileHash -LiteralPath $report).Hash -ine $exportHash) {
            throw 'The selected export changed during verification.'
        }
        $payload = @{candidate=$run.candidate; policy=$run.policy; approvedRequests=$run.approvedRequests} | ConvertTo-Json -Compress
        $headers = @{Origin=$targets.hosting; Authorization=('Bearer ' + $env:INVARIANTLAB_OPERATOR_TOKEN)}
        $oracle = Invoke-RestMethod -Method Post -Uri ($targets.api + '/api/specs/validate') -Headers $headers -Body $payload -ContentType 'application/json' -MaximumRedirection 0 -TimeoutSec 90
        if ($oracle.status -cne 'MATCH_IN_BOUNDED_DOMAIN' -or $oracle.comparedStates -ne 256 -or
            $oracle.falseAccept -ne 0 -or $oracle.falseReject -ne 0 -or -not $oracle.dsl) { throw 'Java oracle recheck did not match the approved candidate.' }
        $receipt = [ordered]@{runId=$run.id; exportSha256=$exportHash; checkedAt=[DateTimeOffset]::UtcNow.ToString('o')
            retainedReportDeepEqual=$true; oracleStatus=$oracle.status; comparedStates=$oracle.comparedStates
            falseAccept=$oracle.falseAccept; falseReject=$oracle.falseReject; dsl=$oracle.dsl}
        $receipt | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root ('.local/verified-' + $run.id + '.json')) -Encoding utf8
        Write-Host 'Retained report and Java oracle verified. The local receipt is ready.'
    }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
    if ($secret) { $secret.Dispose() }
}
