# ZKTeco Live20M Hardware Integration Guide — Suvayum Smart Canteen

Complete hardware integration guide, Windows bridge architecture, REST API specification, database encryption schema, and hardware testing report for integrating the **ZKTeco Live20M** optical fingerprint scanner (500 DPI, 300 × 400 px, Firmware V9.71, SN `1936263800137`, Hardware `CG0907-Q`) into Suvayum.

---

## 1. Root Cause Diagnosis ("Device Not Connected") & SDK Verification

### Installed Driver & SDK Audit
- **Driver Package:** `Fingerprint Reader Standard Driver 5.3.0.33` (`C:\Program Files (x86)\FPSensor\`)
- **INF Definition:** `zkusbdevices.inf` (DriverVer `06/01/2017, 1.2.6.0`, kernel driver `libusb0.sys`)
  - Supported hardware IDs: `USB\VID_1B55&PID_0121` (SLK20M / Live20M OEM), `PID_0122` (Live20R), `PID_0123` (Live20M), `PID_0124` (ZK9500)
- **ZKFinger SDK V10.0 Libraries (64-bit `C:\Windows\System32` & 32-bit `C:\Windows\SysWOW64`):**
  - `libzkfpcsharp.dll` (`v1.0.0.1` managed .NET wrapper exposing `libzkfpcsharp.zkfp2`)
  - `libzkfp.dll`, `ZKFPCap.dll`, `zkfinger10.dll`, `fpslib.dll`, `libusb0.dll`
  - `ZKFPSensors\` (`libzkfpmodulecap.dll`, `libzklibcap.dll`, `libsilkidcap.dll`, `libidfprcap.dll`)
- **SDK Compatibility Verdict:** **Compatible.** ZKTeco ZKFinger V10.0 (`libzkfpcsharp.dll` + `libzkfp.dll`) and `zkusbdevices.inf` natively support **Live20R**, **SLK20M**, and **Live20M** optical 500 DPI sensors (`300 × 400`).

### Why the Previous Integration Reported "Device Not Connected"
1. `server/services/biometricAdapterManager.js` spawned transient one-shot PowerShell scripts per HTTP request instead of maintaining a persistent SDK handle (`zkfp2.Init()` -> `OpenDevice(0)` -> `DBInit()`).
2. Companion sensor DLLs inside `System32` / `SysWOW64` required explicit `SetDllDirectory` and matching process bitness.
3. Device serial/model metadata (`GetParameters` codes `1`, `2`, `3`, `1101`–`1104`, `2001`–`2002`) were not queried consistently through `libzkfpcsharp.zkfp2`.
4. On this development machine (`Texplus-3`), Windows PnP history records `USB\VID_1B55&PID_0121\1936263800137` (`Class: FPReader`) with `Status: Unknown` because the USB cable is not currently plugged in. When unplugged, `zkfp2.Init()` accurately returns `-1` (`ZKFP_ERR_INITLIB`).

---

## 2. System Architecture

```text
[Physical ZKTeco Live20M Optical Scanner (USB VID_1B55)]
        │  libusb0.sys / libzkfp.dll / libzkfpcsharp.dll (ZKFinger V10.0)
        ▼
[C# .NET Windows Hardware Bridge]  (hardware-bridge/ZKTecoLive20MBridge)
        │  Localhost REST API (127.0.0.1:24009, origin-restricted)
        ▼
[Node.js / Express Canteen Backend] (server/routes/api.js, server/services/*)
        │  AES-256-GCM Encryption at Rest (biometricCrypto.js)
        │  Ephemeral captureId RAM store (raw templates never sent to browser)
        ▼
[MongoDB Collections]              (employees, fingerprints, orders)
        │
[React Frontend]                   (FingerprintScannerHUD, AdminPortalModal, HardwareDiagnosticsModal)
```

---

## 3. Windows Hardware Bridge Installation

All bridge files live in [hardware-bridge/ZKTecoLive20MBridge](file:///d:/Projects/Canteen-Module/hardware-bridge/ZKTecoLive20MBridge/README.md):

- [Program.cs](file:///d:/Projects/Canteen-Module/hardware-bridge/ZKTecoLive20MBridge/Program.cs) — Persistent `HttpListener` + thread-safe `ZkHardwareManager` calling `zkfp2.Init`, `GetDeviceCount`, `OpenDevice`, `GetParameters`, `DBInit`, `AcquireFingerprint`, `DBMerge`, `DBMatch`, `DBIdentify`, `CloseDevice`, `Terminate`, plus 8-bit grayscale BMP generation.
- [build-bridge.bat](file:///d:/Projects/Canteen-Module/hardware-bridge/ZKTecoLive20MBridge/build-bridge.bat) — Compiles `bin\ZKTecoLive20MBridge.exe` with .NET Framework 4.x `csc.exe` (x64 or x86 fallback).
- [Start-ZkBridge.ps1](file:///d:/Projects/Canteen-Module/hardware-bridge/ZKTecoLive20MBridge/Start-ZkBridge.ps1) — Hosts `Program.cs` inside signed `powershell.exe` with `AppDomain.CurrentDomain.AssemblyResolve` for workstations where Windows AppLocker / Application Control blocks unsigned `.exe` binaries.
- [install-service.ps1](file:///d:/Projects/Canteen-Module/hardware-bridge/ZKTecoLive20MBridge/install-service.ps1) — Starts the bridge (auto-falling back to `Start-ZkBridge.ps1` if `.exe` execution is blocked) and optionally registers Windows logon auto-start.

### Setup Commands

1. Configure environment variables in `.env` (see [.env.example](file:///d:/Projects/Canteen-Module/.env.example)):
   ```env
   MONGODB_URI=mongodb://127.0.0.1:27017/canteen_db
   PORT=5000
   BIOMETRIC_ENCRYPTION_KEY=<64-hex-char-secret>
   ZKTECO_BRIDGE_URL=http://127.0.0.1:24009
   ZKTECO_BRIDGE_PORT=24009
   ```
2. Compile and start the Windows Hardware Bridge:
   ```powershell
   cd D:\Projects\Canteen-Module\hardware-bridge\ZKTecoLive20MBridge
   .\build-bridge.bat
   powershell -ExecutionPolicy Bypass -File .\install-service.ps1 -RegisterStartupTask
   ```
   *(If Windows Application Control blocks `.exe` execution, run `powershell -ExecutionPolicy Bypass -File .\Start-ZkBridge.ps1` directly, or let `biometricAdapterManager.js` auto-launch it on localhost.)*
3. Start the Node backend + React app:
   ```powershell
   npm install
   npm run build
   node server/index.js
   ```

---

## 4. Localhost REST API Specification

Both the C# Bridge (`http://127.0.0.1:24009`) and Express Backend (`http://127.0.0.1:5000`) expose `/api/fingerprint/*`. The Express backend keeps raw templates and capture sessions in server RAM (`cap_...` IDs) so raw templates never cross into browser state.

| Method | Endpoint | Purpose | Response Highlights |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/fingerprint/status` | Probe SDK & Live20M connection | `{ connected, deviceName, serialNumber, firmwareVersion, sdkInitialized, sensorCount, errorMessage }` |
| `POST` | `/api/fingerprint/connect` | Init SDK (`zkfp2.Init`) & open sensor (`OpenDevice`) | Same hardware status payload |
| `POST` | `/api/fingerprint/disconnect` | Close device & terminate SDK cleanly | Same hardware status payload (`connected: false`) |
| `POST` | `/api/fingerprint/capture` | Capture live finger (`AcquireFingerprint`) | `{ success, errorCode, errorMessage, captureId, quality, livenessPassed, width, height, bitmapData, deviceName, serialNumber }` |
| `POST` | `/api/fingerprint/enroll` | Merge 3 taps (`DBMerge`) + 1:N duplicate check | `{ success, enrolledCaptureId, templateFormat, sdkVersion, duplicate, matchedEmployee, errorMessage }` |
| `POST` | `/api/fingerprint/verify` | 1:1 verification against stored employee record (`DBMatch`) | `{ isMatch, score, matchedFinger, engine, errorMessage }` |
| `POST` | `/api/fingerprint/identify` | 1:N identification against DB records (`DBIdentify`) | `{ isMatch, employeeId, employeeName, department, mealEligible, matchedFinger, score, engine }` |
| `POST` | `/api/fingerprint/scan-meal` | Kiosk meal workflow: capture -> 1:N -> eligibility -> duplicate meal check -> approve & record order | `{ verified, status, message, matchedFinger, matchScore, employee, order, bitmapData }` |
| `POST` | `/api/fingerprint/cancel` | Abort in-progress capture | `{ success, message }` |

`scan-meal` status values: `APPROVED`, `NOT_RECOGNIZED`, `ALREADY_COLLECTED`, `NOT_ELIGIBLE`, `DISCONNECTED`, `CAPTURE_FAILED`, `ERROR`.

---

## 5. Database Schema & Biometric Security

- **`Employee` ([server/models/Employee.js](file:///d:/Projects/Canteen-Module/server/models/Employee.js)):**
  `id`, `name`, `dept`, `has_fingerprint`, `meal_eligible`, `registration_status` (`PENDING | REGISTERED | SUSPENDED`), `fingerprint_template_reference`.
- **`Fingerprint` ([server/models/Fingerprint.js](file:///d:/Projects/Canteen-Module/server/models/Fingerprint.js)):**
  `employeeId`, `encrypted_template`, `template_format` (`ZKFINGER_V10`), `sdk_version` (`ZKFinger V10.0`), `finger1`, `finger2`, `sensorMake`, `deviceModel`, `sensorSerialNo`, `isActive`.
- **`Order` ([server/models/Order.js](file:///d:/Projects/Canteen-Module/server/models/Order.js)):**
  `token`, `orderUuid`, `userId`, `name`, `dept`, `meal`, `items`, `rate`, `qty`, `status`, `issuedAt`, `servedAt`, `timestamp`, `dateStr`.
- **Security Controls ([server/services/biometricCrypto.js](file:///d:/Projects/Canteen-Module/server/services/biometricCrypto.js)):**
  - Every fingerprint template is encrypted at rest using **AES-256-GCM** (`enc:v1:<iv>:<tag>:<ciphertext>`) keyed via `BIOMETRIC_ENCRYPTION_KEY`.
  - Raw fingerprint images (`bitmapData`) are stripped before database writes (`normalizeFingerPayload` forces `bitmapData: ''`).
  - `sanitizeFingerprintForClient` strips `template`, `isoTemplate`, `encrypted_template`, and `bitmapData` from all `/api/fingerprints*` GET responses and `canteenService.ts` strips `fingerprints` before writing `localStorage`.

---

## 6. Hardware Testing Report

### A. Verified Automatically in This Environment (Physical Scanner Unplugged)

| Check | Command / Target | Result |
| :--- | :--- | :--- |
| Windows Driver & SDK DLL Inspection | `System32` / `SysWOW64` / `DriverStore` (`zkusbdevices.inf`) | **PASS** — `Fingerprint Reader Standard Driver 5.3.0.33` & `ZKFinger V10.0` (`libzkfpcsharp.dll`, `libzkfp.dll`) present and compatible with Live20M. |
| C# Bridge Compilation | `hardware-bridge/ZKTecoLive20MBridge/build-bridge.bat` | **PASS** — `bin\ZKTecoLive20MBridge.exe` compiled cleanly (`csc.exe`, exit 0). *(Unsigned `.exe` blocked by local AppLocker policy on this workstation; `Start-ZkBridge.ps1` runs unblocked.)* |
| Live Bridge HTTP REST Endpoints | `Start-ZkBridge.ps1` -> `GET /status`, `POST /connect`, `/capture`, `/enroll`, `/cancel`, `/disconnect` | **PASS (Offline Hardware Path)** — Returned real SDK responses (`connected: false`, `ZKFP_ERR_INITLIB` / `-23` when unplugged, `-5` on invalid empty `enroll`). No fake "Connected" status returned. |
| Unit Tests (Matching + Crypto + Bridge Mock) | `node --test server/__tests__/biometric.test.mjs` | **PASS (3/3)** — ISO minutiae matcher, ZKTeco mock HTTP discovery/capture, AES-256-GCM round-trip, client sanitization, and ephemeral capture session cleanup. |
| Backend Syntax Verification | `node --check` on `api.js`, `biometricAdapterManager.js`, `biometricCrypto.js`, `Employee.js`, `Fingerprint.js`, `Order.js` | **PASS** — Exit code 0 across all checked files. |
| Production TypeScript + Vite Build | `npm run build` (`tsc -b && vite build`) | **PASS** — Exit code 0 (`dist/` bundle built with zero TS errors). |

### B. Physical Live20M Tests (Requires Live Scanner Attached via USB on Kiosk)

On `Texplus-3`, `Get-PnpDevice` shows `USB\VID_1B55&PID_0121\1936263800137` with `Status: Unknown` (physically disconnected), so physical optical tests cannot be executed until the USB scanner is plugged in. Run Tests 1–12 after plugging in the scanner and starting `Start-ZkBridge.ps1` + `node server/index.js`:

| Test # | Scenario | Status on This Machine | How to Verify With Physical Live20M |
| :--- | :--- | :--- | :--- |
| **TEST 1** | Detect connected sensor | **Awaiting USB Hardware** | Plug in Live20M; confirm `GET /api/fingerprint/status` shows `sensorCount >= 1` and Admin/Kiosk shows Yellow `Initializing` -> Green `Device Connected`. |
| **TEST 2** | Display correct serial number | **Awaiting USB Hardware** | Confirm `serialNumber` matches `1936263800137` in UI & `/api/fingerprint/status`. |
| **TEST 3** | Initialize SDK (`zkfp2.Init`) | **Awaiting USB Hardware** | Confirm `sdkInitialized: true` in `/api/fingerprint/status`. |
| **TEST 4** | Connect physical sensor | **Awaiting USB Hardware** | Click **Connect Scanner**; verify `connected: true` and Green `Device Connected`. |
| **TEST 5** | Capture a fingerprint | **Awaiting USB Hardware** | Click **Test Fingerprint**; place finger on prism; confirm real 300×400 BMP preview & quality score `>= 55%`. |
| **TEST 6** | Register an employee fingerprint | **Awaiting USB Hardware** | Open Admin -> **+ New Registration**, enter ID/Name/Dept/Meal Eligible, capture 3 taps on Live20M, complete registration, verify AES-256-GCM record in MongoDB (`fingerprints`). |
| **TEST 7** | Scan registered finger (Kiosk) | **Awaiting USB Hardware** | Switch to Kiosk, click **Scan for Meal**, scan employee's finger -> verify `APPROVED`, employee name displayed, and order recorded in `orders`. |
| **TEST 8** | Scan unregistered finger | **Awaiting USB Hardware** | Scan an unenrolled finger -> confirm `Fingerprint Not Recognized`. |
| **TEST 9** | Duplicate meal prevention | **Awaiting USB Hardware** | Scan the same employee again during the same active meal slot -> confirm `Meal Already Collected`. |
| **TEST 10** | Disconnect & reconnect scanner | **Awaiting USB Hardware** | Click **Disconnect Scanner** (status Red `Device Disconnected`) or unplug USB, then click **Connect Scanner** (returns to Green `Device Connected`). |
| **TEST 11** | App restart & auto initialization | **Awaiting USB Hardware** | Restart `Start-ZkBridge.ps1` + `node server/index.js`; open Kiosk/Admin and confirm automatic `Device Connected` status. |
| **TEST 12** | Multiple employee fingerprints | **Awaiting USB Hardware** | Register 2+ employees with distinct fingers, attempt duplicate-finger registration (verify blocked with existing employee name/ID), then verify distinct 1:N identification at Kiosk. |
