# Install / Start ZKTeco Live20M Windows Hardware Bridge
param(
  [switch]$RegisterStartupTask,
  [int]$Port = 24009
)

$ErrorActionPreference = "Continue"
$BridgeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ExePath = Join-Path $BridgeDir "bin\ZKTecoLive20MBridge.exe"
$PsBridgePath = Join-Path $BridgeDir "Start-ZkBridge.ps1"

# Stop any previous bridge instances so port $Port & USB handle open cleanly
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $_.CommandLine -match 'Start-ZkBridge\.ps1' -or $_.Name -eq 'ZKTecoLive20MBridge.exe'
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Milliseconds 300

$ProgramCsPath = Join-Path $BridgeDir "Program.cs"
$useExe = $false
if (Test-Path $ExePath) {
  $exeFresh = $true
  if (Test-Path $ProgramCsPath) {
    $exeFresh = (Get-Item $ExePath).LastWriteTimeUtc -ge (Get-Item $ProgramCsPath).LastWriteTimeUtc
  }
  if ($exeFresh) {
    try {
      $testProc = Start-Process -FilePath $ExePath -PassThru -WindowStyle Hidden -ErrorAction Stop
      Start-Sleep -Milliseconds 300
      Stop-Process -Id $testProc.Id -Force -ErrorAction SilentlyContinue
      $useExe = $true
    } catch {
      Write-Warning "Standalone .exe blocked by Windows policy or failed to launch; using trusted PowerShell bridge host ($PsBridgePath)."
    }
  } else {
    Write-Warning "bin\ZKTecoLive20MBridge.exe is older than Program.cs; compiling & running latest Program.cs via $PsBridgePath."
  }
}

if ($RegisterStartupTask) {
  $TaskName = "Suvayum-ZKTecoLive20MBridge"
  $SelfScript = $MyInvocation.MyCommand.Path
  try {
    $Action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$SelfScript`" -Port $Port" -WorkingDirectory $BridgeDir
    $Trigger = New-ScheduledTaskTrigger -AtLogOn
    $Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force -ErrorAction Stop | Out-Null
    Write-Host "Registered Windows startup task: $TaskName"
  } catch {
    Write-Warning "Skipping startup scheduled task registration ($($_.Exception.Message)). Re-run PowerShell as Administrator if startup auto-launch is needed."
  }
}

Write-Host "Starting ZKTecoLive20MBridge on http://127.0.0.1:$Port ..."
$env:ZKTECO_BRIDGE_PORT = "$Port"
if ($useExe) {
  Start-Process -FilePath $ExePath -WorkingDirectory (Split-Path $ExePath) -WindowStyle Hidden
} else {
  Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PsBridgePath`" -Port $Port" -WorkingDirectory $BridgeDir -WindowStyle Hidden
}

# Wait and verify live bridge health
$healthy = $false
for ($i = 0; $i -lt 15; $i++) {
  Start-Sleep -Milliseconds 400
  try {
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/fingerprint/status" -UseBasicParsing -TimeoutSec 2
    if ($resp.StatusCode -eq 200) {
      Write-Host "Bridge READY: $($resp.Content)"
      $healthy = $true
      break
    }
  } catch {
    # waiting for HttpListener startup
  }
}

if (-not $healthy) {
  Write-Warning "Bridge process did not answer on http://127.0.0.1:$Port yet."
}

# Also ensure local Node hardware API (127.0.0.1:5000) is running so Vercel HTTPS apps can reach this laptop's USB scanner
$RepoRoot = Split-Path -Parent (Split-Path -Parent $BridgeDir)
$ServerEntry = Join-Path $RepoRoot "server\index.js"
if (Test-Path $ServerEntry) {
  $nodeListening = $false
  try {
    $pingNode = Invoke-WebRequest -Uri "http://127.0.0.1:5000/health" -UseBasicParsing -TimeoutSec 2
    if ($pingNode.StatusCode -eq 200) { $nodeListening = $true }
  } catch { }

  if (-not $nodeListening) {
    Write-Host "Starting local kiosk biometric server (http://127.0.0.1:5000) for Vercel/Local browser access..."
    Start-Process -FilePath "node" -ArgumentList "server/index.js" -WorkingDirectory $RepoRoot -WindowStyle Hidden
    for ($j = 0; $j -lt 15; $j++) {
      Start-Sleep -Milliseconds 400
      try {
        $nResp = Invoke-WebRequest -Uri "http://127.0.0.1:5000/api/fingerprint/status" -UseBasicParsing -TimeoutSec 2
        if ($nResp.StatusCode -eq 200) {
          Write-Host "Local Biometric API READY (http://127.0.0.1:5000): $($nResp.Content)"
          $nodeListening = $true
          break
        }
      } catch { }
    }
    if (-not $nodeListening) {
      Write-Warning "Local Node biometric server did not respond on http://127.0.0.1:5000 yet. Run 'node server/index.js' from $RepoRoot if needed."
    }
  } else {
    Write-Host "Local Biometric API already active on http://127.0.0.1:5000."
  }
}
