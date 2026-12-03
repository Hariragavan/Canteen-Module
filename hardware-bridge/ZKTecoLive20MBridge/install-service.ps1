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

$useExe = $false
if (Test-Path $ExePath) {
  try {
    $testProc = Start-Process -FilePath $ExePath -PassThru -WindowStyle Hidden -ErrorAction Stop
    Start-Sleep -Milliseconds 300
    Stop-Process -Id $testProc.Id -Force -ErrorAction SilentlyContinue
    $useExe = $true
  } catch {
    Write-Warning "Standalone .exe blocked by Windows policy or failed to launch; using trusted PowerShell bridge host ($PsBridgePath)."
  }
}

if ($RegisterStartupTask) {
  $TaskName = "Suvayum-ZKTecoLive20MBridge"
  try {
    if ($useExe) {
      $Action = New-ScheduledTaskAction -Execute $ExePath -WorkingDirectory (Split-Path $ExePath)
    } else {
      $Action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PsBridgePath`" -Port $Port" -WorkingDirectory $BridgeDir
    }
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
