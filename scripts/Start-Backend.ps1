[CmdletBinding()]
param([string]$Maven)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    if (-not $Maven) {
        $command = Get-Command mvn.cmd -ErrorAction SilentlyContinue
        if ($command) { $Maven = $command.Source }
        else {
            $Maven = Get-ChildItem "$env:ProgramFiles/JetBrains/*/plugins/maven-plugin/lib/maven3/bin/mvn.cmd" -ErrorAction SilentlyContinue |
                Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
        }
    }
    if (-not $Maven) { throw 'Install Maven or pass -Maven with the full path to mvn.cmd.' }
    # Both the database and this JVM receive the same project-local credential.
    if (-not $env:INVARIANTLAB_DB_PASSWORD) {
        $settings = Join-Path $root '.env'
        if (-not (Test-Path -LiteralPath $settings)) {
            $random = [byte[]]::new(32)
            $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($random) } finally { $rng.Dispose() }
            $password = [Convert]::ToBase64String($random)
            $stream = [IO.File]::Open($settings, [IO.FileMode]::CreateNew)
            $writer = [IO.StreamWriter]::new($stream)
            try { $writer.WriteLine("INVARIANTLAB_DB_PASSWORD=$password") } finally { $writer.Dispose() }
        }
        $line = Get-Content -LiteralPath $settings | Where-Object { $_ -match '^INVARIANTLAB_DB_PASSWORD=.' } |
            Select-Object -First 1
        if (-not $line) { throw 'Set INVARIANTLAB_DB_PASSWORD in the project .env.' }
        $env:INVARIANTLAB_DB_PASSWORD = $line.Substring('INVARIANTLAB_DB_PASSWORD='.Length)
    }
    & docker compose up -d --wait postgres
    if ($LASTEXITCODE -ne 0) { throw 'The local PostgreSQL service did not start.' }
    & $Maven -B -ntp "-Dmaven.repo.local=$root/.local/m2" -f backend/pom.xml spring-boot:run
    if ($LASTEXITCODE -ne 0) { throw 'The Spring application exited with an error.' }
} finally {
    Pop-Location
}
