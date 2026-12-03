@echo off
setlocal
set OUT_DIR=%~dp0bin
if not exist "%OUT_DIR%" mkdir "%OUT_DIR%"

set CSC64=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe
set CSC32=C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe

if exist "%CSC64%" if exist "C:\Windows\System32\libzkfpcsharp.dll" (
  echo Building 64-bit ZKTecoLive20MBridge.exe...
  "%CSC64%" /nologo /platform:x64 /optimize+ /out:"%OUT_DIR%\ZKTecoLive20MBridge.exe" /r:"C:\Windows\System32\libzkfpcsharp.dll" /r:System.Web.Extensions.dll "%~dp0Program.cs"
  copy /Y "C:\Windows\System32\libzkfpcsharp.dll" "%OUT_DIR%\libzkfpcsharp.dll" >nul
  goto :done
)

if exist "%CSC32%" if exist "C:\Windows\SysWOW64\libzkfpcsharp.dll" (
  echo Building 32-bit ZKTecoLive20MBridge.exe...
  "%CSC32%" /nologo /platform:x86 /optimize+ /out:"%OUT_DIR%\ZKTecoLive20MBridge.exe" /r:"C:\Windows\SysWOW64\libzkfpcsharp.dll" /r:System.Web.Extensions.dll "%~dp0Program.cs"
  copy /Y "C:\Windows\SysWOW64\libzkfpcsharp.dll" "%OUT_DIR%\libzkfpcsharp.dll" >nul
  goto :done
)

echo ERROR: Could not locate .NET Framework csc.exe or libzkfpcsharp.dll!
exit /b 1

:done
if %ERRORLEVEL% NEQ 0 (
  echo Build failed!
  exit /b %ERRORLEVEL%
)
echo Build complete: %OUT_DIR%\ZKTecoLive20MBridge.exe
