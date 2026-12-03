# ZKTeco Live20M Windows Fingerprint Hardware Bridge

Dedicated local C# (.NET Framework 4.x) Windows REST bridge communicating directly with the physical **ZKTeco Live20M / Live20R / SLK20M** optical fingerprint scanner (`VID_1B55`) through `libzkfpcsharp.dll` (`zkfp2`) and `libzkfp.dll` (`ZKFinger V10.0 SDK`).

## Installed SDK & Driver Verification
- **Driver:** `Fingerprint Reader Standard Driver 5.3.0.33` (`zkusbdevices.inf` v1.2.6.0, `libusb0.sys`)
- **Supported Hardware IDs:** `USB\VID_1B55&PID_0121` (SLK20M / Live20M OEM), `PID_0122` (Live20R), `PID_0123` (Live20M)
- **SDK Libraries:** `C:\Windows\System32\libzkfpcsharp.dll` (`1.0.0.1`), `libzkfp.dll`, `ZKFPCap.dll`, `zkfinger10.dll`, `fpslib.dll`, `ZKFPSensors\`

## Build & Run
```bat
cd hardware-bridge\ZKTecoLive20MBridge
build-bridge.bat
bin\ZKTecoLive20MBridge.exe
```

Or register auto-start on kiosk login via PowerShell:
```powershell
powershell -ExecutionPolicy Bypass -File install-service.ps1 -RegisterStartupTask
```

## Localhost REST API (`http://127.0.0.1:24009`)
- `GET  /api/fingerprint/status`
- `POST /api/fingerprint/connect`
- `POST /api/fingerprint/disconnect`
- `POST /api/fingerprint/capture`
- `POST /api/fingerprint/enroll` (3-sample `zkfp2.DBMerge`)
- `POST /api/fingerprint/verify` (1:1 `zkfp2.DBMatch`)
- `POST /api/fingerprint/identify` (1:N `zkfp2.DBIdentify` + fallback `DBMatch` scan)
- `POST /api/fingerprint/cancel`
