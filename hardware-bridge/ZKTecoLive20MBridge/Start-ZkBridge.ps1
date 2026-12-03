param(
  [int]$Port = 24009
)

$ErrorActionPreference = "Stop"
$BridgeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProgramCs = Join-Path $BridgeDir "Program.cs"

$ZkCSharpDll = "C:\Windows\System32\libzkfpcsharp.dll"
if (-not [Environment]::Is64BitProcess -and (Test-Path "C:\Windows\SysWOW64\libzkfpcsharp.dll")) {
  $ZkCSharpDll = "C:\Windows\SysWOW64\libzkfpcsharp.dll"
}

if (-not (Test-Path $ZkCSharpDll)) {
  Write-Error "Missing ZKTeco managed SDK wrapper: $ZkCSharpDll"
  exit 1
}

$env:ZKTECO_BRIDGE_PORT = "$Port"
$source = Get-Content -Path $ProgramCs -Raw -Encoding UTF8

# Ensure .NET Fusion resolves libzkfpcsharp.dll when hosted inside powershell.exe
$null = [System.Reflection.Assembly]::LoadFrom($ZkCSharpDll)
$resolver = [ResolveEventHandler]{
  param($sender, $args)
  if ($args.Name -like "libzkfpcsharp*") {
    return [System.Reflection.Assembly]::LoadFrom($ZkCSharpDll)
  }
  return $null
}
[AppDomain]::CurrentDomain.add_AssemblyResolve($resolver)

Add-Type -TypeDefinition $source -Language CSharp -ReferencedAssemblies @($ZkCSharpDll, "System.Web.Extensions.dll")
[ZKTecoLive20MBridge.Program]::Main(@())
