[CmdletBinding()]
param([ValidateRange(1024,65535)][int]$Port = 18443)

$ErrorActionPreference = 'Stop'
if ($Port -in 5002,5173,5174,8080,18080) { throw 'Choose a dedicated gateway test port.' }
$root = Split-Path -Parent $PSScriptRoot
$base = Join-Path $root 'backend/compose.private.yaml'
$overlay = Join-Path $root 'backend/private-gateway/compose.gateway.yaml'
$localOverlay = Join-Path $root 'backend/private-gateway/compose.smoke.yaml'
$project = 'invariantlab-gateway-smoke-' + [Guid]::NewGuid().ToString('N')
$composeArgs = @('-p',$project,'-f',$base,'-f',$overlay,'-f',$localOverlay,'--profile','gateway')
$dnsName = 'operator.invariantlab.test'
$caFile = Join-Path ([IO.Path]::GetTempPath()) ($project + '-public-root.crt')
$curl = (Get-Command curl.exe -ErrorAction SilentlyContinue).Source
if (-not $curl) { $curl = (Get-Command curl -CommandType Application).Source }
$useNodeTls = ((& $curl --version | Select-Object -First 1) -match 'Schannel')
$tlsHelper = Join-Path $root 'backend/private-gateway/test-request.mjs'
foreach ($artifact in 'backend/target/invariantlab-0.1.0.jar','frontend/dist/index.html','frontend/dist/participant.html') {
    if (-not (Test-Path -LiteralPath (Join-Path $root $artifact) -PathType Leaf)) { throw "Build the required artifact first: $artifact" }
}

function New-SmokeSecret {
    $bytes = [byte[]]::new(30)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes); return [Convert]::ToBase64String($bytes) }
    finally { $rng.Dispose(); [Array]::Clear($bytes,0,$bytes.Length) }
}
function Invoke-Compose([string[]]$Options) {
    & docker compose @composeArgs @Options
    if ($LASTEXITCODE -ne 0) { throw 'Gateway Compose operation failed.' }
}
function Request-Gateway([string]$Path, [string]$Password, [string]$Origin, [string]$Body) {
    if ($useNodeTls) {
        $inputJson = @{port=$Port; caFile=$caFile; path=$Path; password=$Password; origin=$Origin; body=$Body} | ConvertTo-Json -Compress
        $json = $inputJson | & node $tlsHelper
        if ($LASTEXITCODE -ne 0) { throw 'The Node TLS client did not complete a CA-verified request.' }
        return $json | ConvertFrom-Json
    }
    $options = @('--disable','--silent','--show-error','--max-time','6','--noproxy','*','--proto','=https','--cacert',$caFile,
        '--connect-to',("${dnsName}:443:${dnsName}:$Port"),'--resolve',("${dnsName}:${Port}:127.0.0.1"),
        '--write-out','\n%{http_code}','--config','-')
    if ($Origin) { $options += @('--header', "Origin: $Origin") }
    # Supply credentials via stdin, without a password on curl's command line.
    $config = @('# Isolated TLS probe')
    if ($Password) { $config += 'user = "operator:' + $Password + '"' }
    if ($Body) {
        $options += @('--header','Content-Type: application/json')
        $config += 'data = "' + $Body.Replace('\','\\').Replace('"','\"') + '"'
    }
    $lines = @($config | & $curl @options "https://$dnsName$Path" 2>&1)
    if ($LASTEXITCODE -ne 0 -or $lines.Count -lt 1) {
        $detail = [regex]::Match(($lines -join ' '),'(?:CERT_TRUST_|CRYPT_E_|SEC_E_)[A-Z_]+').Value
        throw "Verified gateway TLS request failed (curl exit $LASTEXITCODE $detail)."
    }
    $content = if ($lines.Count -gt 1) { ($lines[0..($lines.Count-2)] -join "`n") } else { '' }
    return [pscustomobject]@{ Status=[int]$lines[-1]; Body=$content }
}
function Require-Status($Response,[int]$Expected) {
    if ($Response.Status -ne $Expected) { throw "Gateway returned HTTP $($Response.Status), expected $Expected." }
}

$variables = 'INVARIANTLAB_PRIVATE_ADMIN_PASSWORD','INVARIANTLAB_PRIVATE_DB_PASSWORD','INVARIANTLAB_PRIVATE_HTTPS_HOST',
    'INVARIANTLAB_GATEWAY_PASSWORD_HASH','INVARIANTLAB_GATEWAY_TEST_PORT'
$previous = @{}
foreach ($name in $variables) { $previous[$name] = [Environment]::GetEnvironmentVariable($name,'Process') }
$started = $false
try {
    $image = (Select-String -LiteralPath $overlay -Pattern '^\s+image:\s+(docker\.io/library/caddy:[^ ]+@sha256:[0-9a-f]{64})$').Matches.Groups[1].Value
    if (-not $image) { throw 'Expected the pinned official Caddy image.' }
    $password = New-SmokeSecret
    $hash = $password | & docker run --rm -i --network none $image caddy hash-password
    if ($LASTEXITCODE -ne 0 -or $hash -cnotmatch '^\$2[aby]\$[0-9]{2}\$[A-Za-z0-9./]{53}$') { throw 'Could not generate a temporary bcrypt credential.' }
    $env:INVARIANTLAB_GATEWAY_PASSWORD_HASH = $hash
    $env:INVARIANTLAB_PRIVATE_ADMIN_PASSWORD = New-SmokeSecret
    $env:INVARIANTLAB_PRIVATE_DB_PASSWORD = New-SmokeSecret
    $env:INVARIANTLAB_PRIVATE_HTTPS_HOST = $dnsName
    $env:INVARIANTLAB_GATEWAY_TEST_PORT = [string]$Port
    $gatewayConfig = Join-Path $root 'backend/private-gateway'
    # Validate the production Caddyfile without starting a listener or contacting a CA.
    & docker run --rm --network none --mount "type=bind,source=$gatewayConfig,target=/etc/caddy,readonly" --env INVARIANTLAB_PRIVATE_HTTPS_HOST --env INVARIANTLAB_GATEWAY_PASSWORD_HASH $image caddy validate --config /etc/caddy/Caddyfile *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Caddy rejected the production gateway configuration.' }
    $started = $true
    Invoke-Compose @('up','--build','-d')
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    do {
        $cert = @(& docker compose @composeArgs exec -T gateway cat /data/caddy/pki/authorities/local/root.crt 2>$null)
        if ($LASTEXITCODE -eq 0 -and $cert[0] -ceq '-----BEGIN CERTIFICATE-----') {
            [IO.File]::WriteAllText($caFile,($cert -join "`n") + "`n",[Text.UTF8Encoding]::new($false))
            break
        }
        Start-Sleep -Milliseconds 400
    } until ([DateTime]::UtcNow -ge $deadline)
    if (-not (Test-Path -LiteralPath $caFile -PathType Leaf)) { throw 'The test gateway did not create its local CA.' }
    # Pin the isolated CA and validate the TLS hostname before sending any credential.
    Require-Status (Request-Gateway '/') 401
    do {
        $scenarios = Request-Gateway '/api/scenarios' $password
        if ($scenarios.Status -eq 200) { break }
        if ($scenarios.Status -notin 502,503) { throw "Spring readiness returned HTTP $($scenarios.Status)." }
        Start-Sleep -Milliseconds 400
    } until ([DateTime]::UtcNow -ge $deadline)
    Require-Status $scenarios 200
    if ((($scenarios.Body | ConvertFrom-Json).id -join ',') -notmatch 'BOOKING' -or
        (($scenarios.Body | ConvertFrom-Json).id -join ',') -notmatch 'POINTS') { throw 'The expected local catalog was missing.' }
    $page = Request-Gateway '/' $password
    Require-Status $page 200
    $asset = [regex]::Match($page.Body,'src="(/assets/[^"]+\.js)"').Groups[1].Value
    if (-not $asset) { throw 'The authenticated root did not serve the built workbench.' }
    foreach ($path in '/','/participant.html','/api/scenarios',$asset) {
        Require-Status (Request-Gateway $path) 401
        Require-Status (Request-Gateway $path $password) 200
    }
    Require-Status (Request-Gateway '/api/scenarios' 'deliberately-incorrect') 401
    $payload = '{"scenario":"POINTS","approvedRequests":4,"approved":true}'
    Require-Status (Request-Gateway '/api/runs' $password 'https://other.invariantlab.test' $payload) 403
    $accepted = Request-Gateway '/api/runs' $password "https://$dnsName" $payload
    Require-Status $accepted 202
    $id = [Guid]::Parse(($accepted.Body | ConvertFrom-Json).id)
    $deadline = [DateTime]::UtcNow.AddSeconds(35)
    do {
        $result = Request-Gateway "/api/runs/$id/report" $password
        Require-Status $result 200
        $report = $result.Body | ConvertFrom-Json
        if ($report.state -eq 'SUCCEEDED') { break }
        if ($report.state -notin 'QUEUED','RUNNING') { throw 'The HTTPS points run ended without success.' }
        Start-Sleep -Milliseconds 250
    } until ([DateTime]::UtcNow -ge $deadline)
    if ($report.verdict -cne 'PASS' -or $report.approvedRequests -ne 4 -or $report.observation.committed -ne 1 -or
        $report.observation.balance -ne 990 -or $report.observation.receiptMatch -ne $true) { throw 'Unexpected PostgreSQL points observation.' }
    foreach ($service in 'app','postgres') {
        $id = (Invoke-Compose @('ps','-q',$service)).Trim()
        $ports = & docker inspect --format '{{len .HostConfig.PortBindings}}' $id
        if ($LASTEXITCODE -ne 0 -or $ports -ne '0') { throw "$service must have zero published host ports." }
    }
    $published = (Invoke-Compose @('port','gateway','443')).Trim()
    $gatewayId = (Invoke-Compose @('ps','-q','gateway')).Trim()
    $gatewayPorts = & docker inspect --format '{{len .HostConfig.PortBindings}}' $gatewayId
    if ($LASTEXITCODE -ne 0 -or $gatewayPorts -ne '1' -or $published -ne "127.0.0.1:$Port") { throw 'Expected one loopback TLS listener and no other public port.' }
    Write-Output "PASS local CA-verified TLS on 127.0.0.1:$Port. HTML, participant page, bundled JS and API require operator credentials. Off-origin POST blocked; same-origin points run PASS, balance 990. App and PostgreSQL publish zero ports."
} finally {
    try {
        if ($started -and $project -match '^invariantlab-gateway-smoke-[0-9a-f]{32}$') {
            Invoke-Compose @('down','--volumes','--rmi','local')
        }
    } finally {
        if (Test-Path -LiteralPath $caFile -PathType Leaf) { Remove-Item -LiteralPath $caFile }
        foreach ($name in $variables) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
    }
}
