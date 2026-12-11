param(
    [ValidateRange(1024, 65535)][int]$FrontendPort = 5173,
    [ValidateRange(1024, 65535)][int]$ExpressPort = 5000,
    [ValidateRange(1024, 65535)][int]$FastApiPort = 8001
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$started = @()

function Test-Port([int]$Port) {
    foreach ($address in @('127.0.0.1', '::1')) {
        $client = New-Object System.Net.Sockets.TcpClient
        try {
            $pending = $client.ConnectAsync($address, $Port)
            if ($pending.Wait(350) -and $client.Connected) { return $true }
        } catch {
            # A refused TCP connection means no listener at this address.
        } finally { $client.Dispose() }
    }
    return $false
}

function Test-Ready([string]$Url) {
    try {
        $response = Invoke-RestMethod -Uri $Url -TimeoutSec 2
        return $response.status -eq 'ready' -and $response.mode -eq 'historical_replay'
    } catch { return $false }
}

function Assert-Running {
    foreach ($service in $started) {
        if ($service.Process.HasExited) {
            $code = $service.Process.ExitCode
            $status = if ($null -eq $code) { 'without a reported exit code' } else { "with code $code" }
            throw "$($service.Name) exited $status. See its output above."
        }
    }
}

function Start-ServiceProcess([string]$Name, [string]$Executable, [string]$Directory, [string[]]$Arguments) {
    $process = Start-Process -NoNewWindow -PassThru -FilePath $Executable -WorkingDirectory $Directory -ArgumentList $Arguments
    $script:started += @{ Name = $Name; Process = $process }
}

function Wait-Ready([string]$Name, [string]$Url) {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        Assert-Running
        if (Test-Ready $Url) { return }
        Start-Sleep -Milliseconds 400
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "$Name did not become ready. Check its output above and the setup guide."
}

try {
    $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (!$node -or !(Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        throw 'Install Node.js 22.12 or later with npm.'
    }
    if ([version]((& $node --version).TrimStart('v')) -lt [version]'22.12') {
        throw 'Use Node.js 22.12 or later with npm.'
    }

    $python = Join-Path $root '.venv/Scripts/python.exe'
    $paths = @('client/package.json', 'client/package-lock.json', 'client/vite.config.js',
        'server/package.json', 'server/package-lock.json', 'server/index.js',
        'server/model_b/app.py', 'server/model_b/requirements.txt',
        'client/src/generated/risk-replay.json', 'client/src/generated/ramic-study.json',
        'client/src/generated/ventilation-model.json', 'client/src/fonts/montserrat-latin.woff2',
        'client/public/vyra-logo.jpeg', 'respiratory-demo-replay.csv')
    $frozen = if ($env:MODEL_B_FROZEN_DIR) { $env:MODEL_B_FROZEN_DIR } else { 'data/data_pipeline/milestone3/model_b' }
    $prepared = if ($env:MODEL_B_PREPARED_DIR) { $env:MODEL_B_PREPARED_DIR } else { 'data/data_pipeline/milestone2/model_b' }
    $ramic = if ($env:MODEL_B_RAMIC_DIR) { $env:MODEL_B_RAMIC_DIR } else { 'data/ramic-i' }
    $paths += @('frozen_predictors.joblib', 'frozen.json', 'test_predictions_manifest.json', 'locked_test_metrics.json') |
        ForEach-Object { Join-Path $frozen $_ }
    $paths += @('decisions.parquet', 'features.parquet', 'patient_splits.json', 'test_lock.json', 'source_manifest.json') |
        ForEach-Object { Join-Path $prepared $_ }
    $paths += Join-Path $ramic 'ramic_respiratorydata.tab'
    $missing = @($paths | Where-Object { !(Test-Path -LiteralPath $_ -PathType Leaf) })
    if ($missing.Count) {
        $missing | ForEach-Object { Write-Host "Missing: $_" }
        throw 'Restore the exact source and artifacts described in docs/milestone4_demo.md.'
    }
    if (!(Test-Path -LiteralPath $python -PathType Leaf)) {
        throw 'Create .venv with Python 3.11 and install server/model_b/requirements.txt.'
    }
    & $python -c "import sys; assert sys.version_info[:2] == (3, 11), 'Use Python 3.11'"
    if ($LASTEXITCODE) { throw 'The virtual environment must use Python 3.11.' }
    & $python -m pip check
    if ($LASTEXITCODE) { throw 'Fix the dependency errors in .venv and try again.' }
    $checkPins = @'
from importlib.metadata import distributions
from pathlib import Path

installed = {item.metadata["Name"].lower(): item.version for item in distributions()}
for requirement in Path("server/model_b/requirements.txt").read_text().splitlines():
    package, version = requirement.split("==")
    if installed.get(package.lower()) != version:
        raise SystemExit("Missing pinned dependency: " + requirement)
'@
    $checkPins | & $python -
    if ($LASTEXITCODE) { throw 'Run .venv\Scripts\python.exe -m pip install -r server/model_b/requirements.txt.' }
    if (!(Test-Path -LiteralPath 'client/node_modules/vite/bin/vite.js') -or
            !(Test-Path -LiteralPath 'server/node_modules/express/package.json')) {
        throw 'Run npm.cmd --prefix client ci and npm.cmd --prefix server ci.'
    }

    $ports = @($FrontendPort, $ExpressPort, $FastApiPort)
    if (@($ports | Sort-Object -Unique).Count -ne 3) { throw 'Choose three distinct ports.' }
    $url = "http://127.0.0.1:$FrontendPort"
    $pythonReady = "http://127.0.0.1:$FastApiPort/ready"
    $expressReady = "http://127.0.0.1:$ExpressPort/model-b/ready"
    $browserReady = "$url/api/model-b/ready"
    $occupied = @($ports | Where-Object { Test-Port $_ })
    if ($occupied.Count) {
        if ($occupied.Count -eq 3 -and (Test-Ready $pythonReady) -and
                (Test-Ready $expressReady) -and (Test-Ready $browserReady)) {
            Write-Host "The complete demo is already running at $url/"
            exit 0
        }
        throw "Port(s) $($occupied -join ', ') are already in use. Stop their owners or choose three unused demo ports."
    }

    $env:ENABLE_MODEL_B_REPLAY = 'true'
    $env:ENABLE_BENCH_TELEMETRY = 'false'
    $env:MODEL_B_PORT = [string]$FastApiPort
    $env:PORT = [string]$ExpressPort
    $env:VYRA_EXPRESS_HOST = '127.0.0.1'
    $env:VYRA_EXPRESS_PORT = [string]$ExpressPort
    $env:VITE_API_URL = '/api'

    $pythonArgs = @('-B', '-m', 'uvicorn', 'server.model_b.app:app', '--host', '127.0.0.1', '--port', $FastApiPort, '--workers', '1')
    Start-ServiceProcess 'FastAPI' $python $root $pythonArgs
    Wait-Ready 'FastAPI' $pythonReady
    Start-ServiceProcess 'Express' $node (Join-Path $root 'server') @('index.js')
    Wait-Ready 'Express' $expressReady
    $viteArgs = @('node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', $FrontendPort, '--bypass-lock')
    Start-ServiceProcess 'Vite' $node (Join-Path $root 'client') $viteArgs
    Wait-Ready 'Vite via Express' $browserReady
    Write-Host "Demo ready at $url/. Keep this window open. Press Ctrl+C to stop."
    while ($true) {
        Assert-Running
        Start-Sleep -Seconds 1
    }
} catch {
    Write-Host "Demo startup failed. $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    foreach ($service in $started) {
        if (!$service.Process.HasExited) { Stop-Process -Id $service.Process.Id -ErrorAction SilentlyContinue }
    }
}
