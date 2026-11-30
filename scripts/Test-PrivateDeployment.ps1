[CmdletBinding()]
param([ValidateRange(1024,65535)][int]$Port = 18080)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$compose = Join-Path $root 'backend/compose.private.yaml'
if ($Port -in 5173,5174) { throw 'Choose a port distinct from the development applications.' }
foreach ($artifact in 'backend/target/invariantlab-0.1.0.jar','frontend/dist/index.html') {
    if (-not (Test-Path -LiteralPath (Join-Path $root $artifact) -PathType Leaf)) {
        throw "Build the documented artifact first: $artifact"
    }
}

# Each invocation exclusively owns its generated project, volume, password and test reports.
$project = 'invariantlab-private-smoke-' + [Guid]::NewGuid().ToString('N')
$base = "http://127.0.0.1:$Port"
$previousPassword = $env:INVARIANTLAB_PRIVATE_DB_PASSWORD
$previousAdmin = $env:INVARIANTLAB_PRIVATE_ADMIN_PASSWORD
$previousPort = $env:INVARIANTLAB_PRIVATE_PORT
$previousRetention = $env:INVARIANTLAB_PRIVATE_RETENTION_DAYS
function New-TestPassword {
    $secret = [byte[]]::new(32)
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $random.GetBytes($secret)
        return [Convert]::ToBase64String($secret)
    } finally {
        $random.Dispose()
        [Array]::Clear($secret, 0, $secret.Length)
    }
}

function Invoke-Compose([string[]]$Arguments) {
    & docker compose -p $project -f $compose @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'Private Compose command failed.' }
}
function Wait-App {
    $limit = [DateTime]::UtcNow.AddSeconds(75)
    do {
        try {
            $scenarios = Invoke-RestMethod -Uri "$base/api/scenarios" -TimeoutSec 3
            if ($scenarios.id -contains 'BOOKING' -and $scenarios.id -contains 'POINTS') { return }
        } catch { }
        Start-Sleep -Milliseconds 400
    } until ([DateTime]::UtcNow -ge $limit)
    throw 'The private application did not return the expected scenarios before the deadline.'
}
function Post-Json([string]$Path, $Body) {
    Invoke-RestMethod -Method Post -Uri ($base + $Path) -ContentType 'application/json' -Headers @{Origin=$base} -Body (ConvertTo-Json $Body -Depth 8 -Compress) -TimeoutSec 10
}
function Complete-Run($Body) {
    $accepted = Post-Json '/api/runs' $Body
    if ($accepted.state -ne 'QUEUED' -or -not [Guid]::Parse($accepted.id)) { throw 'Submission did not yield a queued run.' }
    $limit = [DateTime]::UtcNow.AddSeconds(40)
    do {
        $report = Invoke-RestMethod -Uri "$base/api/runs/$($accepted.id)/report" -TimeoutSec 5
        if ($report.state -eq 'SUCCEEDED' -and $report.verdict -eq 'PASS') { return $report }
        if ($report.state -notin 'RUNNING','QUEUED') { throw "Fixture returned $($report.state)/$($report.verdict)." }
        Start-Sleep -Milliseconds 200
    } until ([DateTime]::UtcNow -ge $limit)
    throw 'The fixture did not finish before the smoke-test deadline.'
}

$studyPath = Join-Path $root 'benchmarks/intent-firebase-study-20261130.json'
$labelsPath = Join-Path $root 'benchmarks/intent-corpus.json'
if ((Get-FileHash -LiteralPath $studyPath -Algorithm SHA256).Hash -ne 'e1842b10dbef51c1ea175f60de74d1e69083c2c171ced49a7a7d8550990366a2' -or
    (Get-FileHash -LiteralPath $labelsPath -Algorithm SHA256).Hash -ne '9cc2049bca259e626e4f96cd4efcefa3a2155aaced6c2a458f11279c8172bfe0') {
    throw 'The frozen study or independent labels changed.'
}
$study = Get-Content -LiteralPath $studyPath -Raw -Encoding UTF8 | ConvertFrom-Json
$labels = Get-Content -LiteralPath $labelsPath -Raw -Encoding UTF8 | ConvertFrom-Json
$trials = @($study.trials | Where-Object {$_.id -ceq 'h02' -and $_.method -ceq 'EXTRACTION' -and $_.mode -ceq 'ONLY_IN_CLOUD'})
$criteria = @($labels | Where-Object {$_.id -ceq 'h02'})
if ($trials.Count -ne 1 -or $criteria.Count -ne 1) { throw 'Expected one frozen SDK trial and an independent h02 reference.' }
$trial = $trials[0]
$reference = $criteria[0]
$observed = $trial.result.observed
if ($trial.source -cne 'IN_CLOUD' -or $trial.state -cne 'SCORED' -or $trial.result.schemaValid -ne $true -or
    $observed.scenario -cne $reference.scenario -or $observed.policy -cne $reference.expected -or $observed.requests -ne $reference.requests) {
    throw 'Archived SDK observations did not match the independently approved case.'
}

try {
    $env:INVARIANTLAB_PRIVATE_DB_PASSWORD = New-TestPassword
    $env:INVARIANTLAB_PRIVATE_ADMIN_PASSWORD = New-TestPassword
    $env:INVARIANTLAB_PRIVATE_PORT = "$Port"
    $env:INVARIANTLAB_PRIVATE_RETENTION_DAYS = '7'
    Invoke-Compose @('up','--build','-d')
    Wait-App
    $html = Invoke-WebRequest -UseBasicParsing -Uri $base -TimeoutSec 5
    if ($html.Headers['Content-Type'] -notmatch 'text/html' -or $html.Content -notmatch 'InvariantLab') {
        throw 'Expected the packaged InvariantLab index page.'
    }
    $asset = [regex]::Match($html.Content, 'src="(/assets/[a-zA-Z0-9_.-]+\.js)"')
    if (-not $asset.Success) { throw 'Index did not reference a built JavaScript asset.' }
    $js = Invoke-WebRequest -UseBasicParsing -Uri ($base + $asset.Groups[1].Value) -TimeoutSec 5
    if ($js.Headers['Content-Type'] -notmatch '(javascript|ecmascript)' -or $js.RawContentLength -lt 1) {
        throw 'The referenced JavaScript asset did not load.'
    }
    $blocked = 0
    try {
        $null = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$base/api/runs" -ContentType 'application/json' -Headers @{Origin='http://localhost:5174'} -Body '{}' -TimeoutSec 5
    } catch {
        if ($_.Exception.Response) { $blocked = [int]$_.Exception.Response.StatusCode } else { throw }
    }
    if ($blocked -ne 403) { throw 'The private API did not reject an unapproved origin.' }

    $compiled = Post-Json '/api/intents/compile' @{
        extraction='{"scenario":"BOOKING","policy":"AT_MOST_ONE","requests":6}'
        reference='AT_MOST_ONE'; approvedRequests=6; approved=$true
    }
    if ($compiled.status -ne 'MATCH_IN_BOUNDED_DOMAIN' -or $compiled.validation.dsl -notmatch '^version=2') {
        throw 'Approved template did not pass the independent Java oracle.'
    }
    $booking = Complete-Run @{scenario='BOOKING'; policy='AT_MOST_ONE'; candidate=$compiled.candidate; approvedRequests=6; approved=$true}
    if ($booking.observation.committed -ne 1 -or $booking.observation.successes -ne 1 -or
            -not $booking.observation.winnerMatch -or $booking.observation.committedUsers[0] -ne $booking.observation.successfulUsers[0]) {
        throw 'Booking report did not contain one matching winning acknowledgement and committed row.'
    }
    $archived = Post-Json '/api/intents/compile' @{
        extraction=(ConvertTo-Json $observed -Compress)
        reference=$reference.expected; approvedRequests=$reference.requests; approved=$true
    }
    $expectedCandidate = ConvertTo-Json $trial.result.compiled.candidate -Depth 8 -Compress
    if ($archived.status -cne 'MATCH_IN_BOUNDED_DOMAIN' -or
            -not [string]::Equals($archived.candidate, $expectedCandidate, [StringComparison]::Ordinal) -or
            -not [string]::Equals($archived.validation.dsl, $trial.result.compiled.dsl, [StringComparison]::Ordinal) -or
            $archived.validation.comparedStates -ne $trial.result.oracle.states -or
            $archived.validation.falseAccept -ne 0 -or $archived.validation.falseReject -ne 0) {
        throw 'Recompiled Java candidate, DSL or oracle counters differ from frozen evidence.'
    }
    $h02 = Complete-Run @{scenario=$reference.scenario; policy=$reference.expected; candidate=$archived.candidate; approvedRequests=$reference.requests; approved=$true}
    $ack = @($h02.observation.successfulUsers)
    $committed = @($h02.observation.committedUsers)
    if ($h02.approvedRequests -ne $reference.requests -or $h02.policy -cne $reference.expected -or
            -not [string]::Equals($h02.candidate, $archived.candidate, [StringComparison]::Ordinal) -or
            $h02.observation.committed -ne 1 -or $h02.observation.successes -ne 1 -or $h02.observation.remaining -ne 0 -or
            $ack.Count -ne 1 -or $committed.Count -ne 1 -or $ack[0] -ne $committed[0] -or $ack[0] -lt 1 -or $ack[0] -gt $reference.requests) {
        throw 'The h02 run did not retain its approved candidate and matching ACK/committed user.'
    }
    $points = Complete-Run @{scenario='POINTS'; approvedRequests=8; approved=$true}
    if ($points.observation.balance -ne 990 -or $points.observation.rollbackBalance -ne 1000 -or
            $points.observation.committed -ne 1 -or $points.observation.returnedReceipts -ne 8 -or -not $points.observation.receiptMatch) {
        throw 'Points report did not match the rollback, debit and replay evidence.'
    }
    $postgres = (Invoke-Compose @('ps','-q','postgres')).Trim()
    $published = (Invoke-Compose @('port','app','8080')).Trim()
    if ($published -ne "127.0.0.1:$Port") { throw 'The service is not published exclusively on IPv4 loopback.' }
    $dbPorts = & docker inspect --format '{{len .HostConfig.PortBindings}}' $postgres
    if ($LASTEXITCODE -ne 0 -or "$dbPorts".Trim() -ne '0') { throw 'The database must not publish a host port.' }
    $privileged = Invoke-Compose @('exec','-T','postgres','psql','-At','-U','postgres','-d','invariantlab_private','-c',
        "SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication FROM pg_roles WHERE rolname='invariantlab'")
    if ("$privileged".Trim() -ne 'f') { throw 'The application database login must have restricted privileges.' }
    Invoke-Compose @('restart','app')
    Wait-App
    if ((Invoke-Compose @('ps','-q','postgres')).Trim() -ne $postgres) { throw 'Database identity changed on app restart.' }
    foreach ($before in $booking,$h02,$points) {
        $after = Invoke-RestMethod -Uri "$base/api/runs/$($before.id)/report" -TimeoutSec 5
        if ((ConvertTo-Json $before -Depth 8 -Compress) -ne (ConvertTo-Json $after -Depth 8 -Compress)) {
            throw 'A persisted report changed after the application restarted.'
        }
    }
    Write-Output "PASS h02 archived trial=$($trial.key) source=$($trial.source) new model calls=0; candidate+DSL identical; states=$($archived.validation.comparedStates); run=$($h02.id) ACK=$($ack[0]) DB=$($committed[0]) remaining=$($h02.observation.remaining)."
    Write-Output "PASS private port=$Port PostgreSQL host ports=0; HTML+JS, exact origin, v2 booking run=$($booking.id) ACK=$($booking.observation.successfulUsers[0]); points run=$($points.id) balance=$($points.observation.balance) receipts=$($points.observation.returnedReceipts); 3 reports persisted after app restart."
} finally {
    try {
        if ($project -notmatch '^invariantlab-private-smoke-[0-9a-f]{32}$') { throw 'Unexpected smoke project identifier.' }
        # Compose cleans only this per-invocation project. The regular deployment uses a separate project.
        Invoke-Compose @('down','--volumes','--rmi','local')
    } finally {
        $env:INVARIANTLAB_PRIVATE_DB_PASSWORD = $previousPassword
        $env:INVARIANTLAB_PRIVATE_ADMIN_PASSWORD = $previousAdmin
        $env:INVARIANTLAB_PRIVATE_PORT = $previousPort
        $env:INVARIANTLAB_PRIVATE_RETENTION_DAYS = $previousRetention
    }
}
