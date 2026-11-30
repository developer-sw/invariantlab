[CmdletBinding()]
param([string]$Maven, [string]$MavenRepository)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$original = Join-Path $root 'experiments/stage06-transaction/postgres-spike'
$safeSource = 'src/test/java/lab/invariant/GuardedPostgresTest.java'
$source = [IO.File]::ReadAllText((Join-Path $original $safeSource)).Replace("`r`n", "`n")
$rollback = [regex]::Match($source, '(?ms)^    @Test void rollbackThenRetry\(\)\{.*?^    \}')
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $digest = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($rollback.Value))).Replace('-', '')
} finally {
    $sha.Dispose()
}
if ($digest -ne 'CAF50C7ED3E190D2C6CF10BEDD3490658D9C2735EA0E3B0F6A49D6B3B33BED80') {
    throw 'The Stage 6 rollback method differs from the archived method. Review before running.'
}

if (-not $Maven) {
    $command = Get-Command mvn -ErrorAction SilentlyContinue
    if ($command) { $Maven = $command.Source }
    elseif ($env:ProgramFiles) {
        $Maven = Get-ChildItem "$env:ProgramFiles/JetBrains/*/plugins/maven-plugin/lib/maven3/bin/mvn.cmd" -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
    }
}
if (-not $Maven) { throw 'Install Maven 3.9+ or pass -Maven with its executable path.' }
$mavenArgs = @('-B', '-ntp')
if ($MavenRepository) {
    $repositoryPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($MavenRepository)
    $mavenArgs += "-Dmaven.repo.local=$repositoryPath"
}

function Invoke-Stage6Suite([string]$Directory, [string]$Test, [int]$ExpectedTests) {
    & $Maven @mavenArgs -f (Join-Path $Directory 'pom.xml') "-Dtest=$Test" test
    if ($LASTEXITCODE -ne 0) { throw "Maven failed for $Test (exit $LASTEXITCODE)." }
    $report = Join-Path $Directory 'target/surefire-reports/TEST-lab.invariant.GuardedPostgresTest.xml'
    $suite = ([xml](Get-Content -LiteralPath $report -Raw -Encoding utf8)).testsuite
    if ([int]$suite.tests -ne $ExpectedTests -or [int]$suite.skipped -ne 0 -or
        [int]$suite.errors -ne 0 -or [int]$suite.failures -ne 0) {
        throw "Unexpected test counts for $Test. Inspect $report"
    }
    Write-Host "Verified $ExpectedTests test(s). Report at $report"
}

$copyDirectory = Join-Path $root ('.local/stage06-checks/' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $copyDirectory -Force | Out-Null
foreach ($relative in @('pom.xml', $safeSource, 'src/test/java/lab/invariant/InvariantDslSpike.java', 'src/test/resources/application.properties')) {
    $destination = Join-Path $copyDirectory $relative
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $original $relative) -Destination $destination
}
Invoke-Stage6Suite $copyDirectory 'GuardedPostgresTest#rollbackThenRetry' 1
Invoke-Stage6Suite $copyDirectory 'GuardedPostgresTest' 3
