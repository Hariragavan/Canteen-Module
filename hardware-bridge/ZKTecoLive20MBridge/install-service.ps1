# Install / Start ZKTeco Live20M Windows Hardware Bridge
param(
  [switch]$RegisterStartupTask,
  [int]$Port = 24009
)

$ErrorActionPreference = "Stop"
$BridgeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ExePath = Join-Path $BridgeDir "bin\ZKTecoLive20MBridge.exe"

if (-not (Test-Path $ExePath)) {
  & (Join-Path $BridgeDir "build-bridge.bat")
}

if ($RegisterStartupTask) {
  $TaskName = "Suvayum-ZKTecoLive20MBridge"
  $Action = New-ScheduledTaskAction -Execute $ExePath -WorkingDirectory (Split-Path $ExePath)
  $Trigger = New-ScheduledTaskTrigger -AtLogOn
  $Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
  Write-Host "Registered Windows startup task: $TaskName"
}

Write-Host "Starting ZKTecoLive20MBridge on http://127.0.0.1:$Port ..."
$env:ZKTECO_BRIDGE_PORT = "$Port"
Start-Process -FilePath $ExePath -WorkingDirectory (Split-Path $ExePath)
