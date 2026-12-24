import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { compareTemplatesPureJs } from './isoMinutiaeMatcher.js';

const execFileAsync = promisify(execFile);

const DOTNET_BRIDGE_URL = process.env.ZKTECO_BRIDGE_URL || 'http://127.0.0.1:24009';
const RD_PORT_START = 11100;
const RD_PORT_END = 11110;
const DEFAULT_ZK_URLS = [
  process.env.ZKTECO_AGENT_URL,
  'http://127.0.0.1:24008',
  'https://127.0.0.1:24008',
  'https://127.0.0.1:24308',
  'http://127.0.0.1:22001',
  'https://127.0.0.1:22001',
  'http://127.0.0.1:8090',
  'http://127.0.0.1:8088',
].filter(Boolean);

let bridgeProcess = null;
let lastBridgeLaunchAttemptMs = 0;
const BRIDGE_RELAUNCH_COOLDOWN_MS = 8000;

/**
 * Verify a base64 string decodes to a binary ZKTeco ZKFinger V10.0 template
 * (40..2048 bytes, signature "SS2x" at offset 2..4).
 * Prevents feeding ISO-19794-2/Mantra/legacy strings into native libzkfp.dll C++ calls.
 */
export function isValidZkV10Template(b64) {
  if (!b64 || typeof b64 !== 'string') return false;
  try {
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 40 || buf.length > 2048) return false;
    return buf[2] === 0x53 && buf[3] === 0x53 && buf[4] === 0x32;
  } catch {
    return false;
  }
}

const ZK_DLL_CANDIDATES = [
  process.env.ZKTECO_SDK_DLL,
  'C:\\Windows\\System32\\libzkfp.dll',
  'C:\\Windows\\SysWOW64\\libzkfp.dll',
  'C:\\Program Files\\ZKTeco\\ZKFinger SDK\\libzkfp.dll',
  'C:\\Program Files (x86)\\ZKTeco\\ZKFinger SDK\\libzkfp.dll',
  'C:\\Program Files\\ZKTeco\\ZKFinger SDK\\x64\\libzkfp.dll',
  'C:\\Program Files (x86)\\ZKTeco\\ZKFinger SDK\\x86\\libzkfp.dll',
  'C:\\Program Files (x86)\\ZKTeco\\ZKFinger SDK\\C#\\lib\\x86\\libzkfp.dll',
  'C:\\Program Files (x86)\\ZKTeco\\ZKFinger SDK\\C#\\lib\\x64\\libzkfp.dll',
  'C:\\ZKTeco\\libzkfp.dll',
  'C:\\Windows\\System32\\zkfp.dll',
  'C:\\Windows\\SysWOW64\\zkfp.dll',
  path.join(process.cwd(), 'bin', 'libzkfp.dll'),
  path.join(process.cwd(), 'server', 'bin', 'libzkfp.dll'),
].filter(Boolean);

// Serialize native libzkfp.dll calls so OpenDevice/CloseDevice never collide
let zkSdkLock = Promise.resolve();
function withZkSdkLock(fn) {
  const run = zkSdkLock.then(fn, fn);
  zkSdkLock = run.catch(() => {});
  return run;
}

/**
 * Low-level HTTP/HTTPS request helper for local loopback hardware agents
 */
function localRequest({ protocol = 'http', hostname = '127.0.0.1', port, path = '/', method = 'GET', body = null, headers = {}, timeout = 2500 }) {
  return new Promise((resolve, reject) => {
    const client = protocol === 'https' ? https : http;
    const reqHeaders = { Connection: 'close', ...headers };
    if (body !== null) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body, 'utf8');
    }

    const opts = {
      hostname,
      port,
      path,
      method,
      headers: reqHeaders,
      timeout,
      ...(protocol === 'https' ? { rejectUnauthorized: false } : {}),
    };

    const req = client.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => resolve({ statusCode: res.statusCode, data }));
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Timeout contacting ${hostname}:${port}${path}`));
    });

    if (body !== null) req.write(body);
    req.end();
  });
}

function findDllInDir(dir, depth = 0) {
  if (depth > 3 || !dir || !fs.existsSync(dir)) return null;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && /^(libzkfp|zkfp)\.dll$/i.test(entry.name)) {
        return path.join(dir, entry.name);
      }
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const found = findDllInDir(path.join(dir, entry.name), depth + 1);
        if (found) return found;
      }
    }
  } catch {
    // ignore permission errors
  }
  return null;
}

function findLocalZkDll() {
  if (process.platform !== 'win32') return null;
  for (const p of ZK_DLL_CANDIDATES) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  // Search ZKTeco installation directories if installed in custom subfolder
  for (const baseDir of [
    'C:\\Program Files\\ZKTeco',
    'C:\\Program Files (x86)\\ZKTeco',
    'C:\\Program Files (x86)\\ZKBioOnline',
    'C:\\Program Files\\ZKBioOnline',
    'C:\\ZKTeco',
  ]) {
    const found = findDllInDir(baseDir, 0);
    if (found) return found;
  }
  return null;
}

/**
 * Inspect Windows PE header of DLL to select matching 32-bit (SysWOW64) vs 64-bit PowerShell host.
 * Prevents System.BadImageFormatException when loading 32-bit libzkfp.dll on 64-bit Windows.
 */
function getPowerShellExeForDll(dllPath) {
  try {
    const fd = fs.openSync(dllPath, 'r');
    const buf = Buffer.alloc(512);
    fs.readSync(fd, buf, 0, 512, 0);
    fs.closeSync(fd);
    if (buf[0] === 0x4d && buf[1] === 0x5a) {
      const peOffset = buf.readUInt32LE(0x3c);
      if (peOffset + 6 < buf.length && buf.toString('ascii', peOffset, peOffset + 4) === 'PE\0\0') {
        const machine = buf.readUInt16LE(peOffset + 4);
        if (machine === 0x014c) {
          const ps32 = 'C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe';
          if (fs.existsSync(ps32)) return ps32;
        }
      }
    }
  } catch {
    if (/syswow64|\(x86\)|\\x86\\/i.test(dllPath)) {
      const ps32 = 'C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe';
      if (fs.existsSync(ps32)) return ps32;
    }
  }
  return 'powershell.exe';
}

/**
 * Check Windows Device Manager USB registry/PnP for physically connected ZKTeco hardware (VID_1B55)
 * when bridge/SDK is unavailable, so we can report accurate hardware diagnostics.
 */
let cachedUsbPnPCheck = { ts: 0, info: null };
async function detectWindowsZkUsbHardware() {
  if (process.platform !== 'win32') return null;
  const now = Date.now();
  if (now - cachedUsbPnPCheck.ts < 8000) return cachedUsbPnPCheck.info;

  try {
    const cmd = `Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object { $_.DeviceID -match 'VID_1B55' -or $_.Name -match 'ZKTeco|Live20|SLK20|ZK9500|ZK4500|ZKFinger' } | Select-Object -First 1 -Property Name,DeviceID,Status | ConvertTo-Json -Compress`;
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], {
      timeout: 3500,
    });
    const txt = String(stdout || '').trim();
    const info = txt ? JSON.parse(txt) : null;
    cachedUsbPnPCheck = { ts: now, info };
    return info;
  } catch {
    cachedUsbPnPCheck = { ts: now, info: null };
    return null;
  }
}

/**
 * Build PowerShell C# P/Invoke bridge script for Windows ZKTeco libzkfp.dll (ZKFinger V10.0 SDK)
 * when installed locally on a Windows kiosk or admin host.
 */
async function runZkWindowsSdkAction(action, payload = {}) {
  const dllPath = findLocalZkDll();
  if (!dllPath) return null;

  const ps32 = 'C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe';
  const dllDir = path.dirname(dllPath);
  const psExe = getPowerShellExeForDll(dllPath);
  const escapedDll = dllPath.replace(/\\/g, '\\\\');
  const escapedDllDir = dllDir.replace(/\\/g, '\\\\');
  const script = `
$ErrorActionPreference = "Stop"
$code = @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class ZkBridge {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool SetDllDirectory(string lpPathName);

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern int ZKFPM_Init();

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern int ZKFPM_Terminate();

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern int ZKFPM_GetDeviceCount();

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern IntPtr ZKFPM_OpenDevice(int index);

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern int ZKFPM_CloseDevice(IntPtr handle);

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern IntPtr ZKFPM_DBInit();

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern int ZKFPM_DBFree(IntPtr hDBCache);

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern int ZKFPM_GetCaptureParamsEx(IntPtr handle, ref int width, ref int height, ref int dpi);

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern int ZKFPM_AcquireFingerprint(IntPtr handle, byte[] fpImage, int cbFPImage, byte[] fpTemplate, ref int cbTemplate);

  [DllImport("${escapedDll}", CallingConvention = CallingConvention.StdCall)]
  public static extern int ZKFPM_DBMatch(IntPtr hDBCache, byte[] fpTemplate1, int cbTemplate1, byte[] fpTemplate2, int cbTemplate2);

  public static string Info() {
    SetDllDirectory("${escapedDllDir}");
    int initRet = ZKFPM_Init();
    if (initRet != 0 && initRet != 1) return "{\\"connected\\":false,\\"initCode\\":" + initRet + "}";
    int count = ZKFPM_GetDeviceCount();
    if (count <= 0) { ZKFPM_Terminate(); return "{\\"connected\\":false,\\"count\\":0}"; }
    IntPtr dev = ZKFPM_OpenDevice(0);
    if (dev == IntPtr.Zero) { ZKFPM_Terminate(); return "{\\"connected\\":false,\\"count\\":" + count + ",\\"openError\\":true}"; }
    int w = 300, h = 400, dpi = 500;
    ZKFPM_GetCaptureParamsEx(dev, ref w, ref h, ref dpi);
    ZKFPM_CloseDevice(dev);
    ZKFPM_Terminate();
    return "{\\"connected\\":true,\\"count\\":" + count + ",\\"width\\":" + w + ",\\"height\\":" + h + ",\\"dpi\\":" + dpi + "}";
  }

  public static string Capture(int timeoutMs) {
    SetDllDirectory("${escapedDllDir}");
    int initRet = ZKFPM_Init();
    if (initRet != 0 && initRet != 1) return "{\\"success\\":false,\\"errorDescription\\":\\"ZKFinger Init failed\\"}";
    IntPtr dev = ZKFPM_OpenDevice(0);
    if (dev == IntPtr.Zero) { ZKFPM_Terminate(); return "{\\"success\\":false,\\"errorDescription\\":\\"ZKTeco Live20M device not found or busy\\"}"; }
    int w = 300, h = 400, dpi = 500;
    ZKFPM_GetCaptureParamsEx(dev, ref w, ref h, ref dpi);
    byte[] img = new byte[w * h];
    byte[] tmpl = new byte[2048];
    int tmplLen = 2048;
    DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
    int ret = -8;
    while (DateTime.UtcNow < deadline) {
      tmplLen = 2048;
      ret = ZKFPM_AcquireFingerprint(dev, img, img.Length, tmpl, ref tmplLen);
      if (ret == 0 && tmplLen > 0) break;
      System.Threading.Thread.Sleep(120);
    }
    ZKFPM_CloseDevice(dev);
    ZKFPM_Terminate();
    if (ret != 0 || tmplLen <= 0) {
      return "{\\"success\\":false,\\"errorCode\\":" + ret + ",\\"errorDescription\\":\\"No finger placed on Live20M sensor\\"}";
    }
    byte[] exactTmpl = new byte[tmplLen];
    Array.Copy(tmpl, exactTmpl, tmplLen);
    return "{\\"success\\":true,\\"width\\":" + w + ",\\"height\\":" + h + ",\\"template\\":\\"" + Convert.ToBase64String(exactTmpl) + "\\",\\"quality\\":85}";
  }

  public static string Match(string b1, string b2) {
    byte[] t1 = Convert.FromBase64String(b1);
    byte[] t2 = Convert.FromBase64String(b2);
    if (t1.Length < 40 || t1.Length > 2048 || t2.Length < 40 || t2.Length > 2048 ||
        t1[2] != (byte)'S' || t1[3] != (byte)'S' || t1[4] != (byte)'2' ||
        t2[2] != (byte)'S' || t2[3] != (byte)'S' || t2[4] != (byte)'2') {
      return "{\\"score\\":0}";
    }
    SetDllDirectory("${escapedDllDir}");
    int initRet = ZKFPM_Init();
    if (initRet != 0 && initRet != 1) return "{\\"score\\":0}";
    IntPtr db = ZKFPM_DBInit();
    int score = ZKFPM_DBMatch(db, t1, t1.Length, t2, t2.Length);
    ZKFPM_DBFree(db);
    ZKFPM_Terminate();
    return "{\\"score\\":" + Math.Max(0, score) + "}";
  }
}
"@
Add-Type -TypeDefinition $code -Language CSharp
`;

  let invoke = '';
  if (action === 'info') {
    invoke = '[ZkBridge]::Info()';
  } else if (action === 'capture') {
    const t = parseInt(payload.timeout || 10000, 10);
    invoke = `[ZkBridge]::Capture(${t})`;
  } else if (action === 'match') {
    const s1 = String(payload.probe || '').replace(/"/g, '');
    const s2 = String(payload.candidate || '').replace(/"/g, '');
    invoke = `[ZkBridge]::Match("${s1}", "${s2}")`;
  }

  return withZkSdkLock(async () => {
    try {
      const execEnv = {
        ...process.env,
        PATH: `${dllDir};${process.env.PATH || ''}`,
      };
      const { stdout } = await execFileAsync(psExe, ['-NoProfile', '-NonInteractive', '-Command', `${script}\n${invoke}`], {
        cwd: dllDir,
        env: execEnv,
        timeout: (payload.timeout || 10000) + 5000,
      });
      const parsed = JSON.parse(String(stdout || '{}').trim());
      return { ...parsed, dllPath, psArch: psExe === ps32 ? 'x86' : 'x64' };
    } catch (err) {
      console.warn('[BiometricAdapterManager] Windows ZKFinger SDK call failed:', err.message);
      return { connected: false, dllPath, execError: err.message };
    }
  });
}

class BiometricAdapterManager {
  /**
   * Discover all physically connected or bridged fingerprint sensors across protocols:
   * 1) ZKTeco Live20M (ZKBioOnline HTTP bridge OR Windows libzkfp.dll SDK OR UART Serial)
   * 2) Universal UIDAI RD Service (Ports 11100..11110: Morpho, Mantra, Startek, SecuGen RD, Precision)
   * 3) Mantra MFS100 Client Service (Port 8032)
   * 4) SecuGen WebAPI (Ports 8443 / 8000)
   */
  publicSafeUrlParts(urlStr) {
    try {
      const u = new URL(urlStr);
      return {
        protocol: u.protocol.replace(':', ''),
        hostname: u.hostname,
        port: u.port ? parseInt(u.port, 10) : u.protocol === 'https:' ? 443 : 80,
        basePath: u.pathname.replace(/\/+$/, ''),
      };
    } catch {
      return null;
    }
  }

  async ensureWindowsBridgeRunning() {
    if (process.platform !== 'win32') return false;
    const parsed = this.publicSafeUrlParts(DOTNET_BRIDGE_URL);
    if (!parsed) return false;

    try {
      const check = await localRequest({ ...parsed, path: `${parsed.basePath}/api/fingerprint/status`, method: 'GET', timeout: 700 });
      if (check.statusCode === 200) return true;
    } catch {
      // bridge not listening yet
    }

    const now = Date.now();
    if (now - lastBridgeLaunchAttemptMs < BRIDGE_RELAUNCH_COOLDOWN_MS) return false;
    lastBridgeLaunchAttemptMs = now;

    const bridgeDir = path.join(process.cwd(), 'hardware-bridge', 'ZKTecoLive20MBridge');
    const exePath = path.join(bridgeDir, 'bin', 'ZKTecoLive20MBridge.exe');
    const psScriptPath = path.join(bridgeDir, 'Start-ZkBridge.ps1');

    const waitReady = async () => {
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 350));
        try {
          const ping = await localRequest({ ...parsed, path: `${parsed.basePath}/api/fingerprint/status`, method: 'GET', timeout: 700 });
          if (ping.statusCode === 200) return true;
        } catch {
          // retry
        }
      }
      return false;
    };

    try {
      if (fs.existsSync(exePath)) {
        bridgeProcess = spawn(exePath, [], { cwd: path.dirname(exePath), stdio: 'ignore', windowsHide: true });
        bridgeProcess.on('error', () => {
          bridgeProcess = null;
        });
        if (await waitReady()) return true;
      }
    } catch {
      bridgeProcess = null;
    }

    try {
      if (fs.existsSync(psScriptPath)) {
        bridgeProcess = spawn(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', psScriptPath, '-Port', String(parsed.port)],
          { cwd: bridgeDir, stdio: 'ignore', windowsHide: true, detached: true }
        );
        bridgeProcess.unref();
        bridgeProcess.on('error', () => {
          bridgeProcess = null;
        });
        bridgeProcess.on('exit', () => {
          bridgeProcess = null;
        });
        return await waitReady();
      }
    } catch {
      bridgeProcess = null;
    }

    return false;
  }

  async callDotNetBridge(endpoint, method = 'GET', payload = null, timeout = 3500) {
    const parsed = this.publicSafeUrlParts(DOTNET_BRIDGE_URL);
    if (!parsed) return null;

    const body = payload !== null ? JSON.stringify(payload) : null;
    const headers = body !== null ? { 'Content-Type': 'application/json' } : {};

    try {
      const res = await localRequest({ ...parsed, path: `${parsed.basePath}${endpoint}`, method, headers, body, timeout });
      if (res.statusCode && res.statusCode < 500 && res.data) {
        return JSON.parse(res.data);
      }
    } catch {
      if (process.platform === 'win32') {
        const started = await this.ensureWindowsBridgeRunning();
        if (started) {
          try {
            const retryRes = await localRequest({ ...parsed, path: `${parsed.basePath}${endpoint}`, method, headers, body, timeout });
            if (retryRes.statusCode && retryRes.statusCode < 500 && retryRes.data) {
              return JSON.parse(retryRes.data);
            }
          } catch {
            // ignore
          }
        }
      }
    }
    return null;
  }

  async getBridgeStatus() {
    const status = await this.callDotNetBridge('/api/fingerprint/status', 'GET', null, 2500);
    if (status) {
      if (!status.connected && status.sensorCount > 0) {
        const connected = await this.callDotNetBridge('/api/fingerprint/connect', 'POST', { deviceIndex: 0 }, 3000);
        if (connected) return connected;
      }
      return status;
    }
    return null;
  }

  async connectBridge(deviceIndex = 0) {
    return this.callDotNetBridge('/api/fingerprint/connect', 'POST', { deviceIndex }, 3500);
  }

  async disconnectBridge() {
    return this.callDotNetBridge('/api/fingerprint/disconnect', 'POST', {}, 2500);
  }

  async captureBridge(timeout = 10000, quality = 55) {
    return this.callDotNetBridge('/api/fingerprint/capture', 'POST', { timeout, quality }, timeout + 3500);
  }

  async enrollBridge(samples) {
    const valid = Array.isArray(samples) ? samples.filter((s) => isValidZkV10Template(s)) : [];
    if (valid.length < 3) {
      return { success: false, errorCode: -5, errorMessage: 'Three valid ZKFinger V10 captures are required for DBMerge.' };
    }
    return this.callDotNetBridge('/api/fingerprint/enroll', 'POST', { samples: valid }, 5000);
  }

  async verifyBridge(probe, candidate, threshold = 55) {
    if (!isValidZkV10Template(probe) || !isValidZkV10Template(candidate)) {
      return { isMatch: false, score: 0, engine: 'skipped-non-zk' };
    }
    return this.callDotNetBridge('/api/fingerprint/verify', 'POST', { probe, candidate, threshold }, 3000);
  }

  async syncGalleryToBridge(version, templates) {
    const validTemplates = Array.isArray(templates)
      ? templates.filter((t) => isValidZkV10Template(t?.template))
      : [];
    return this.callDotNetBridge(
      '/api/fingerprint/gallery/sync',
      'POST',
      { version: String(version || ''), templates: validTemplates },
      15000
    );
  }

  async identifyFastBridge(probe, threshold = 55, excludeEmployeeId = '') {
    if (!isValidZkV10Template(probe)) {
      return { isMatch: false, score: 0, errorMessage: 'Probe template is not ZKFinger V10 format' };
    }
    return this.callDotNetBridge(
      '/api/fingerprint/identify-fast',
      'POST',
      { probe, threshold, excludeEmployeeId: String(excludeEmployeeId || '') },
      8000
    );
  }

  async identifyBridge(probe, templates, threshold = 55) {
    if (!isValidZkV10Template(probe)) {
      return { isMatch: false, score: 0, errorMessage: 'Probe template is not ZKFinger V10 format' };
    }
    const validTemplates = Array.isArray(templates)
      ? templates.filter((t) => isValidZkV10Template(t?.template))
      : [];
    if (validTemplates.length === 0) {
      return { isMatch: false, score: 0, errorMessage: 'No valid ZKFinger V10 templates in gallery' };
    }
    return this.callDotNetBridge('/api/fingerprint/identify', 'POST', { probe, templates: validTemplates, threshold }, 15000);
  }

  async cancelBridge() {
    return this.callDotNetBridge('/api/fingerprint/cancel', 'POST', {}, 2000);
  }

  async probeZKTeco(config = {}) {
    // 1a. Probe dedicated C# .NET Windows Hardware Bridge (port 24009)
    // Skip default loopback bridge only if caller explicitly passes a different test mock URL on non-standard port
    const customMockTest = Boolean(config.zkAgentUrl && !/24008|24009/.test(config.zkAgentUrl));
    if (!customMockTest && process.platform === 'win32') {
      const bridgeStatus = await this.getBridgeStatus();
      if (bridgeStatus) {
        this.lastZkBridgeStatus = bridgeStatus;
        if (bridgeStatus.connected) {
          return {
            id: 'zkteco-dotnet-bridge:24009',
            adapterType: 'zkteco-live20m',
            isConnected: true,
            make: 'ZKTeco',
            model: bridgeStatus.deviceName || 'Live20M',
            serialNo: bridgeStatus.serialNumber || '',
            firmware: bridgeStatus.firmwareVersion || 'ZKFinger V10.0',
            port: 24009,
            protocol: 'ZKTeco C# .NET Windows Bridge (libzkfpcsharp)',
            templateFormat: 'ZKFINGER_V10',
            width: bridgeStatus.width || 300,
            height: bridgeStatus.height || 400,
            supportsLiveness: true,
            supportsOnboardStorage: true,
            capacity: 2000,
            meta: { dotnetBridge: true },
          };
        }
      }
    }

    // 1b. Probe ZKBioOnline / Custom ZK HTTP Bridge URLs
    const candidateUrls = [config.zkAgentUrl, ...DEFAULT_ZK_URLS].filter(Boolean);
    const seen = new Set();

    for (const rawUrl of candidateUrls) {
      if (seen.has(rawUrl)) continue;
      seen.add(rawUrl);
      const parsed = this.publicSafeUrlParts(rawUrl);
      if (!parsed) continue;

      const probePaths = [
        `${parsed.basePath}/ZKBIOOnline/info`,
        `${parsed.basePath}/zkbioonline/info`,
        `${parsed.basePath}/ZKBIOOnline/Version`,
        `${parsed.basePath}/zkbioonline/Version`,
        `${parsed.basePath}/ZKBIOOnline/fingerprint/status`,
        `${parsed.basePath}/zkbioonline/fingerprint/status`,
        `${parsed.basePath}/ZKBIOOnline/fingerprint/getDeviceCount`,
        `${parsed.basePath}/zkbioonline/fingerprint/getDeviceCount`,
        `${parsed.basePath}/ZKBIOOnline/fingerprint/getVersion`,
        `${parsed.basePath}/ZKBIOOnline/fingerprint/cancelCapture`,
        `${parsed.basePath}/zkbioonline/fingerprint/cancelCapture`,
        `${parsed.basePath}/api/v1/fingerprint/status`,
        `${parsed.basePath}/fingerprint/status`,
        `${parsed.basePath}/info`,
      ];

      for (const p of probePaths) {
        try {
          const res = await localRequest({ ...parsed, path: p, method: 'GET', timeout: 1000 });
          if (
            res.statusCode &&
            res.statusCode >= 200 &&
            res.statusCode < 400 &&
            res.data &&
            !/^\s*<!doctype|^\s*<html/i.test(res.data)
          ) {
            let parsedJson = {};
            try {
              parsedJson = JSON.parse(res.data);
            } catch {
              // ignore non-json banner
            }
            if (parsedJson.count === 0 || parsedJson.deviceCount === 0 || parsedJson.connected === false) {
              continue;
            }
            return {
              id: `zkteco-bridge:${parsed.port}`,
              adapterType: 'zkteco-live20m',
              isConnected: true,
              make: 'ZKTeco',
              model: parsedJson.model || 'Live20M',
              serialNo: parsedJson.serialNo || parsedJson.sn || 'USB-Bridge',
              firmware: parsedJson.firmware || 'ZKFinger V10.0',
              port: parsed.port,
              protocol: `ZKTeco ZKBioOnline (${parsed.protocol.toUpperCase()} Bridge)`,
              templateFormat: 'ZKFINGER_V10',
              width: 300,
              height: 400,
              supportsLiveness: true,
              supportsOnboardStorage: true,
              capacity: 2000,
              meta: { baseUrl: rawUrl },
            };
          }
        } catch {
          // continue probing next path
        }
      }
    }

    // 1c. Probe Windows libzkfp.dll SDK if C# bridge is not active
    let sdkInfo = null;
    if (!this.lastZkBridgeStatus || customMockTest) {
      sdkInfo = await runZkWindowsSdkAction('info');
    }
    this.lastZkSdkDiagnostic = sdkInfo || { dllPath: findLocalZkDll() };
    if (sdkInfo && sdkInfo.connected) {
      return {
        id: 'zkteco-sdk:usb0',
        adapterType: 'zkteco-live20m',
        isConnected: true,
        make: 'ZKTeco',
        model: 'Live20M',
        serialNo: 'USB-Direct',
        firmware: `ZKFinger V10.0 SDK (${sdkInfo.psArch || 'native'})`,
        port: 'USB',
        protocol: 'ZKFinger V10.0 Native USB SDK',
        templateFormat: 'ZKFINGER_V10',
        width: sdkInfo.width || 300,
        height: sdkInfo.height || 400,
        supportsLiveness: true,
        supportsOnboardStorage: true,
        capacity: 2000,
      };
    }

    // 1c. Check optional SerialPort if UART connection configured
    if (config.zkConnectionMode === 'uart' && config.zkUartPort) {
      try {
        const spModule = await import('serialport').catch(() => null);
        if (spModule?.SerialPort) {
          const ports = await spModule.SerialPort.list();
          const matched = ports.find((p) => p.path.toUpperCase() === String(config.zkUartPort).toUpperCase());
          if (matched) {
            return {
              id: `zkteco-uart:${matched.path}`,
              adapterType: 'zkteco-uart',
              isConnected: true,
              make: 'ZKTeco',
              model: 'Live20M (UART)',
              serialNo: matched.serialNumber || matched.path,
              firmware: 'ZKFinger V10.0 UART',
              port: matched.path,
              protocol: `UART TTL (${config.zkBaudRate || 115200} bps)`,
              templateFormat: 'ZKFINGER_V10',
              width: 300,
              height: 400,
              supportsLiveness: true,
              supportsOnboardStorage: true,
              capacity: 2000,
            };
          }
        }
      } catch {
        // serialport unavailable or closed
      }
    }

    return null;
  }

  async probeUniversalRDServices() {
    const discovered = [];

    const portChecks = [];
    for (let port = RD_PORT_START; port <= RD_PORT_END; port++) {
      portChecks.push(
        (async () => {
          try {
            const rdRes = await localRequest({
              port,
              path: '/',
              method: 'RDSERVICE',
              timeout: 700,
            });
            const xml = rdRes.data || '';
            if (!xml.includes('RDService')) return null;

            const statusMatch = xml.match(/status="([^"]+)"/i);
            const infoMatch = xml.match(/info="([^"]+)"/i);
            const devInfoPathMatch = xml.match(/id="DEVICEINFO"\s+path="([^"]+)"/i);
            const capturePathMatch = xml.match(/id="CAPTURE"\s+path="([^"]+)"/i);

            const status = statusMatch ? statusMatch[1].toUpperCase() : 'UNKNOWN';
            const rdInfo = infoMatch ? infoMatch[1] : `RD Service (${port})`;
            const devInfoPath = devInfoPathMatch ? devInfoPathMatch[1] : '/rd/info';
            const capturePath = capturePathMatch ? capturePathMatch[1] : '/rd/capture';

            let make = 'STQC RD Scanner';
            let model = rdInfo;
            let serialNo = '';

            if (/zkteco|live20|slk20|\bzk\b/i.test(rdInfo)) make = 'ZKTeco';
            else if (/mantra/i.test(rdInfo)) make = 'Mantra';
            else if (/morpho|safran|idemia/i.test(rdInfo)) make = 'Morpho';
            else if (/startek|acpl/i.test(rdInfo)) make = 'Startek';
            else if (/secugen/i.test(rdInfo)) make = 'SecuGen';
            else if (/precision/i.test(rdInfo)) make = 'Precision';

            if (status === 'READY') {
              try {
                const infoRes = await localRequest({ port, path: devInfoPath, method: 'DEVICEINFO', timeout: 1000 });
                const mi = infoRes.data.match(/mi="([^"]+)"/i);
                const srno = infoRes.data.match(/name="srno"\s+value="([^"]+)"/i);
                if (mi) model = mi[1];
                if (srno) serialNo = srno[1];
              } catch {
                // use RDSERVICE info
              }
            }

            return {
              id: `rd-service:${port}`,
              adapterType: 'rd-service',
              isConnected: status === 'READY',
              make,
              model,
              serialNo,
              port,
              protocol: `UIDAI RD Service (${port})`,
              templateFormat: 'PID_XML',
              width: 300,
              height: 400,
              supportsLiveness: false,
              meta: { devInfoPath, capturePath, isMantra: make === 'Mantra' },
            };
          } catch {
            return null;
          }
        })()
      );
    }

    const results = await Promise.all(portChecks);
    for (const item of results) {
      if (item && item.isConnected) discovered.push(item);
    }
    return discovered;
  }

  async probeMantraClient() {
    try {
      const res = await localRequest({ port: 8032, path: '/mfs100/info', method: 'GET', timeout: 1000 });
      if (!res.data) return null;
      const parsed = JSON.parse(res.data);
      const isOk = parsed.ErrorCode === 0 || parsed.ErrorCode === '0' || Boolean(parsed.DeviceInfo);
      if (!isOk) return null;

      return {
        id: 'mantra-client:8032',
        adapterType: 'mantra-client',
        isConnected: true,
        make: parsed.DeviceInfo?.Make || 'Mantra',
        model: parsed.DeviceInfo?.Model || 'MFS100',
        serialNo: parsed.DeviceInfo?.SerialNo || '',
        port: 8032,
        protocol: 'Mantra Client Service (8032)',
        templateFormat: 'ISO_19794_2',
        width: parsed.DeviceInfo?.Width || 316,
        height: parsed.DeviceInfo?.Height || 354,
        supportsLiveness: false,
      };
    } catch {
      return null;
    }
  }

  async probeSecuGenWebApi() {
    for (const cfg of [
      { protocol: 'https', port: 8443 },
      { protocol: 'http', port: 8000 },
    ]) {
      try {
        const res = await localRequest({
          protocol: cfg.protocol,
          port: cfg.port,
          path: '/SGIFPGetInfo',
          method: 'GET',
          timeout: 800,
        });
        if (res.data) {
          const parsed = JSON.parse(res.data);
          if (parsed.ErrorCode === 0 || parsed.SerialNumber) {
            return {
              id: `secugen-webapi:${cfg.port}`,
              adapterType: 'secugen-webapi',
              isConnected: true,
              make: 'SecuGen',
              model: parsed.DeviceName || 'Hamster Pro',
              serialNo: parsed.SerialNumber || '',
              port: cfg.port,
              protocol: `SecuGen WebAPI (${cfg.port})`,
              templateFormat: 'ISO_19794_2',
              width: parsed.ImageWidth || 300,
              height: parsed.ImageHeight || 400,
              supportsLiveness: false,
              meta: cfg,
            };
          }
        }
      } catch {
        // continue
      }
    }
    return null;
  }

  async discoverAll(config = {}) {
    const [zkDevice, rdDevices, mantraClient, secugen] = await Promise.all([
      this.probeZKTeco(config),
      this.probeUniversalRDServices(),
      this.probeMantraClient(),
      this.probeSecuGenWebApi(),
    ]);

    const devices = [];
    if (zkDevice) devices.push(zkDevice);
    if (mantraClient) devices.push(mantraClient);
    devices.push(...rdDevices);
    if (secugen) devices.push(secugen);

    return devices;
  }

  async getWindowsHardwareHint() {
    const sdk = this.lastZkSdkDiagnostic || {};
    const bridge = this.lastZkBridgeStatus || null;
    const usb = await detectWindowsZkUsbHardware();

    if (bridge && !bridge.connected && bridge.errorMessage) {
      if (usb) {
        return `ZKTeco USB detected (${usb.Name || usb.DeviceID}), C# Windows Bridge reported: ${bridge.errorMessage}`;
      }
      return bridge.errorMessage;
    }
    if (sdk.count > 0 && sdk.openError) {
      return `ZKTeco sensor found by SDK (${sdk.dllPath}), but ZKFPM_OpenDevice(0) returned handle busy/locked. Close ZKBioOnline/ZKTime or stop competing services, or connect via the active ZKBioOnline HTTP port.`;
    }
    if (sdk.execError) {
      return `ZKTeco DLL found (${sdk.dllPath} [${sdk.psArch || '?'}]), but SDK execution failed: ${sdk.execError}`;
    }
    if (typeof sdk.initCode === 'number' && sdk.initCode !== 0 && sdk.initCode !== 1) {
      return `ZKTeco DLL loaded (${sdk.dllPath}), but ZKFPM_Init() returned error code ${sdk.initCode}. Verify ZKTeco USB drivers are installed.`;
    }
    if (usb) {
      if (!sdk.dllPath) {
        return `ZKTeco USB device detected in Windows (${usb.Name || usb.DeviceID}), but libzkfp.dll was not found and no ZKBioOnline HTTP bridge responded (ports 24008/24308/22001/8090).`;
      }
      return `ZKTeco USB device detected (${usb.Name || usb.DeviceID}) and DLL found (${sdk.dllPath}), but ZKFPM_GetDeviceCount() returned 0. Re-plug USB or install the ZKTeco ZKFinger USB driver.`;
    }
    return null;
  }

  async resolveTargetDevice(config = {}) {
    const devices = await this.discoverAll(config);
    if (devices.length === 0) return null;

    if (config.preferredAdapter && config.preferredAdapter !== 'auto') {
      const preferred = devices.find((d) => d.adapterType === config.preferredAdapter);
      if (preferred) return preferred;
    }
    return devices[0];
  }

  async capture(config = {}, { timeout = 10000, quality = 60 } = {}) {
    // Fast path: when Windows C# bridge is active, skip scanning 14 dead RD/Mantra/SecuGen ports on every touch
    if (process.platform === 'win32' && (!config.preferredAdapter || config.preferredAdapter === 'auto' || config.preferredAdapter === 'zkteco-live20m')) {
      const bridgeStatus = await this.getBridgeStatus();
      if (bridgeStatus && bridgeStatus.connected) {
        let bCap = await this.captureBridge(timeout, quality);
        if (!bCap) {
          await new Promise((r) => setTimeout(r, 350));
          bCap = await this.captureBridge(timeout, quality);
        }
        if (bCap) {
          return {
            success: Boolean(bCap.success),
            errorCode: Number(bCap.errorCode ?? (bCap.success ? 0 : -8)),
            errorDescription: bCap.errorMessage || (bCap.success ? 'Capture successful' : 'Capture failed'),
            make: 'ZKTeco',
            model: bCap.deviceName || bridgeStatus.deviceName || 'Live20M',
            serialNo: bCap.serialNumber || bridgeStatus.serialNumber || '',
            adapterType: 'zkteco-live20m',
            templateFormat: 'ZKFINGER_V10',
            template: bCap.template || '',
            isoTemplate: bCap.template || '',
            bitmapData: bCap.bitmapData || '',
            imageWidth: bCap.width || bridgeStatus.width || 300,
            imageHeight: bCap.height || bridgeStatus.height || 400,
            quality: Number(bCap.quality || 0),
            livenessPassed: bCap.livenessPassed !== false,
          };
        }
        return {
          success: false,
          errorCode: -12,
          errorDescription: 'Sensor busy finishing previous scan. Please place finger and tap again.',
          make: 'ZKTeco',
          model: bridgeStatus.deviceName || 'Live20M',
          adapterType: 'zkteco-live20m',
          templateFormat: 'ZKFINGER_V10',
          template: '',
          isoTemplate: '',
          bitmapData: '',
          quality: 0,
          livenessPassed: true,
        };
      }
    }

    const device = await this.resolveTargetDevice(config);
    if (!device) {
      return {
        success: false,
        errorCode: -10,
        errorDescription:
          'No fingerprint sensor detected. Plug in ZKTeco Live20M (ZKFinger SDK / ZKBioOnline Bridge) or RD Service scanner.',
        quality: 0,
        template: '',
        isoTemplate: '',
        bitmapData: '',
      };
    }

    // 1. ZKTeco Live20M Adapter
    if (device.adapterType === 'zkteco-live20m') {
      // 1a. Dedicated C# .NET Windows Hardware Bridge (port 24009)
      if (device.meta?.dotnetBridge) {
        const bCap = await this.captureBridge(timeout, quality);
        if (bCap) {
          return {
            success: Boolean(bCap.success),
            errorCode: Number(bCap.errorCode ?? (bCap.success ? 0 : -8)),
            errorDescription: bCap.errorMessage || (bCap.success ? 'Capture successful' : 'Capture failed'),
            make: 'ZKTeco',
            model: bCap.deviceName || device.model || 'Live20M',
            serialNo: bCap.serialNumber || device.serialNo || '',
            adapterType: 'zkteco-live20m',
            templateFormat: 'ZKFINGER_V10',
            template: bCap.template || '',
            isoTemplate: bCap.template || '',
            bitmapData: bCap.bitmapData || '',
            imageWidth: bCap.width || 300,
            imageHeight: bCap.height || 400,
            quality: Number(bCap.quality || 0),
            livenessPassed: bCap.livenessPassed !== false,
          };
        }
        // Do NOT fall through to runZkWindowsSdkAction PowerShell subprocess while C# bridge owns the USB handle
        return {
          success: false,
          errorCode: -12,
          errorDescription: 'Sensor busy finishing previous scan. Please place finger and tap again.',
          make: 'ZKTeco',
          model: device.model || 'Live20M',
          adapterType: 'zkteco-live20m',
          templateFormat: 'ZKFINGER_V10',
          template: '',
          isoTemplate: '',
          bitmapData: '',
          quality: 0,
          livenessPassed: true,
        };
      }

      // 1b. HTTP ZKBioOnline bridge
      if (device.meta?.baseUrl) {
        const parsed = this.publicSafeUrlParts(device.meta.baseUrl);
        if (parsed) {
          for (const capPath of [
            `${parsed.basePath}/ZKBIOOnline/fingerprint/beginCapture`,
            `${parsed.basePath}/zkbioonline/fingerprint/beginCapture`,
            `${parsed.basePath}/api/v1/fingerprint/capture`,
            `${parsed.basePath}/fingerprint/capture`,
          ]) {
            try {
              const payload = JSON.stringify({ timeout, quality, format: 'ZKFINGER_V10', liveness: Boolean(config.enableLivenessCheck) });
              const res = await localRequest({
                ...parsed,
                path: capPath,
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload,
                timeout: timeout + 3000,
              });
              if (res.data) {
                const json = JSON.parse(res.data);
                const tpl = json.template || json.fpTemplate || json.isoTemplate || json.data?.template || '';
                const img = json.bitmapData || json.image || json.fpImage || json.data?.image || '';
                const ok = Boolean(tpl) && (json.ret === 0 || json.success === true || json.code === 0);
                return {
                  success: ok,
                  errorCode: ok ? 0 : json.ret ?? -1,
                  errorDescription: json.message || (ok ? 'Live20M Capture Successful' : 'Capture failed'),
                  make: 'ZKTeco',
                  model: device.model,
                  adapterType: 'zkteco-live20m',
                  templateFormat: 'ZKFINGER_V10',
                  template: tpl,
                  isoTemplate: tpl,
                  bitmapData: img && !img.startsWith('data:image') ? `data:image/bmp;base64,${img}` : img,
                  imageWidth: 300,
                  imageHeight: 400,
                  quality: Number(json.quality || 85),
                  livenessPassed: json.livenessPassed !== false,
                };
              }
            } catch {
              // try next endpoint
            }
          }
        }
      }

      // Fallback to native Windows libzkfp.dll SDK bridge
      const sdkCap = await runZkWindowsSdkAction('capture', { timeout });
      if (sdkCap) {
        return {
          success: Boolean(sdkCap.success),
          errorCode: sdkCap.errorCode ?? (sdkCap.success ? 0 : -8),
          errorDescription: sdkCap.errorDescription || (sdkCap.success ? 'Live20M SDK Capture Successful' : 'Capture timed out'),
          make: 'ZKTeco',
          model: 'Live20M',
          adapterType: 'zkteco-live20m',
          templateFormat: 'ZKFINGER_V10',
          template: sdkCap.template || '',
          isoTemplate: sdkCap.template || '',
          bitmapData: '',
          imageWidth: sdkCap.width || 300,
          imageHeight: sdkCap.height || 400,
          quality: Number(sdkCap.quality || (sdkCap.success ? 85 : 0)),
          livenessPassed: true,
        };
      }
    }

    // 2. Universal UIDAI RD Service Adapter (Morpho, Startek, Mantra MFS110, SecuGen, Precision)
    if (device.adapterType === 'rd-service') {
      const custOpt = device.meta?.isMantra ? '<CustOpts><Param name="mantrakey" value="" /></CustOpts>' : '<CustOpts></CustOpts>';
      const pidXml = `<PidOptions ver="1.0"><Opts fCount="1" fType="0" iCount="0" pCount="0" format="0" pidVer="2.0" timeout="${timeout}" env="P" posh="UNKNOWN" /><Demo></Demo>${custOpt}</PidOptions>`;
      try {
        const res = await localRequest({
          port: device.port,
          path: device.meta?.capturePath || '/rd/capture',
          method: 'CAPTURE',
          headers: { 'Content-Type': 'text/xml' },
          body: pidXml,
          timeout: timeout + 3000,
        });
        const xml = res.data || '';
        const errCode = Number((xml.match(/errCode="([^"]+)"/) || [])[1] ?? -1);
        const errInfo = (xml.match(/errInfo="([^"]+)"/) || [])[1] || '';
        const qScore = Number((xml.match(/qScore="([^"]+)"/) || [])[1] || 0);
        const data = ((xml.match(/<Data[^>]*>([\s\S]*?)<\/Data>/) || [])[1] || '').trim();
        const success = errCode === 0 && Boolean(data);
        return {
          success,
          errorCode: errCode,
          errorDescription: errInfo || (success ? 'RD Capture Successful' : 'Capture failed'),
          make: device.make,
          model: device.model,
          adapterType: 'rd-service',
          templateFormat: 'PID_XML',
          template: data,
          isoTemplate: data,
          bitmapData: '',
          imageWidth: 300,
          imageHeight: 400,
          quality: qScore,
          livenessPassed: true,
        };
      } catch (err) {
        return {
          success: false,
          errorCode: 700,
          errorDescription: err.message || 'RD capture timed out',
          quality: 0,
          template: '',
          isoTemplate: '',
          bitmapData: '',
        };
      }
    }

    // 3. Mantra MFS100 Client Service Adapter
    if (device.adapterType === 'mantra-client') {
      try {
        const payload = JSON.stringify({ Quality: quality, TimeOut: Math.max(5, Math.round(timeout / 1000)) });
        const res = await localRequest({
          port: 8032,
          path: '/mfs100/capture',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          timeout: timeout + 3000,
        });
        const parsed = JSON.parse(res.data || '{}');
        const success = parsed.ErrorCode === 0 || parsed.ErrorCode === '0';
        const tpl = parsed.IsoTemplate || '';
        return {
          success,
          errorCode: Number(parsed.ErrorCode ?? -1),
          errorDescription: parsed.ErrorDescription || (success ? 'Success' : 'Failed'),
          make: device.make,
          model: device.model,
          adapterType: 'mantra-client',
          templateFormat: 'ISO_19794_2',
          template: tpl,
          isoTemplate: tpl,
          bitmapData: parsed.BitmapData ? `data:image/bmp;base64,${parsed.BitmapData}` : '',
          imageWidth: device.width || 316,
          imageHeight: device.height || 354,
          quality: Number(parsed.Quality || 0),
          livenessPassed: true,
        };
      } catch (err) {
        return {
          success: false,
          errorCode: -1,
          errorDescription: err.message || 'MFS100 capture error',
          quality: 0,
          template: '',
          isoTemplate: '',
          bitmapData: '',
        };
      }
    }

    // 4. SecuGen WebAPI Adapter
    if (device.adapterType === 'secugen-webapi' && device.meta) {
      try {
        const payload = `Timeout=${timeout}&Quality=${quality}&templateFormat=ISO`;
        const res = await localRequest({
          ...device.meta,
          path: '/SGIFPCapture',
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: payload,
          timeout: timeout + 3000,
        });
        const parsed = JSON.parse(res.data || '{}');
        const success = parsed.ErrorCode === 0;
        const tpl = parsed.TemplateBase64 || '';
        return {
          success,
          errorCode: Number(parsed.ErrorCode ?? -1),
          errorDescription: success ? 'SecuGen Capture Successful' : `Error ${parsed.ErrorCode}`,
          make: 'SecuGen',
          model: device.model,
          adapterType: 'secugen-webapi',
          templateFormat: 'ISO_19794_2',
          template: tpl,
          isoTemplate: tpl,
          bitmapData: parsed.BMPBase64 ? `data:image/bmp;base64,${parsed.BMPBase64}` : '',
          imageWidth: device.width || 300,
          imageHeight: device.height || 400,
          quality: Number(parsed.ImageQuality || 0),
          livenessPassed: true,
        };
      } catch (err) {
        return {
          success: false,
          errorCode: -1,
          errorDescription: err.message || 'SecuGen capture error',
          quality: 0,
          template: '',
          isoTemplate: '',
          bitmapData: '',
        };
      }
    }

    return {
      success: false,
      errorCode: -1,
      errorDescription: `Unsupported active adapter: ${device.adapterType}`,
      quality: 0,
      template: '',
      isoTemplate: '',
      bitmapData: '',
    };
  }

  /**
   * True 1:1 biometric template comparison using vendor native matchers where available
   * (ZKFinger V10.0 DBMatch, Mantra /mfs100/match, SecuGen SGIFPMatch) + ISO 19794-2 minutiae fallback.
   */
  async matchTemplates(probe, candidate, { threshold = 55, adapterHint = 'auto' } = {}) {
    if (!probe || !candidate) {
      return { isMatch: false, score: 0, engine: 'empty' };
    }

    // Fast path: Pure JS exact or standard ISO 19794-2 FMR minutiae geometric match
    const localResult = compareTemplatesPureJs(probe, candidate, threshold);
    if (localResult.engine === 'exact' || localResult.engine === 'iso-19794-2-minutiae') {
      return localResult;
    }

    // ZKTeco Native C# Bridge / ZKFinger V10.0 SDK Matching (ONLY for valid ZKFinger V10 templates)
    if ((adapterHint === 'zkteco-live20m' || adapterHint === 'auto') &&
        isValidZkV10Template(probe) &&
        isValidZkV10Template(candidate)) {
      const bridgeMatch = await this.verifyBridge(probe, candidate, threshold);
      if (bridgeMatch && typeof bridgeMatch.score === 'number' && !bridgeMatch.errorMessage) {
        return {
          isMatch: Boolean(bridgeMatch.isMatch),
          score: bridgeMatch.score,
          engine: bridgeMatch.engine || 'zkfp2.DBMatch',
        };
      }

      const sdkMatch = await runZkWindowsSdkAction('match', { probe, candidate });
      if (sdkMatch && typeof sdkMatch.score === 'number') {
        return {
          isMatch: sdkMatch.score >= threshold,
          score: sdkMatch.score,
          engine: 'zkfinger-v10-sdk',
        };
      }
    }

    // Mantra Client Service Match API
    try {
      const res = await localRequest({
        port: 8032,
        path: '/mfs100/match',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ProbeTemplate: probe, GalleryTemplate: candidate }),
        timeout: 1200,
      });
      if (res.data) {
        const parsed = JSON.parse(res.data);
        if (parsed.Status === true || typeof parsed.MatchingScore === 'number') {
          const normScore = Math.min(100, Math.round((Number(parsed.MatchingScore || 0) / 18000) * 100));
          return {
            isMatch: Number(parsed.MatchingScore || 0) >= 1400 || normScore >= threshold,
            score: normScore,
            engine: 'mantra-mfs100-sdk',
          };
        }
      }
    } catch {
      // MFS100 service not running
    }

    return { isMatch: false, score: 0, engine: 'no-compatible-matcher' };
  }
}

export const biometricAdapterManager = new BiometricAdapterManager();
