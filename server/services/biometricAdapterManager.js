import http from 'http';
import https from 'https';
import fs from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { compareTemplatesPureJs } from './isoMinutiaeMatcher.js';

const execFileAsync = promisify(execFile);

const RD_PORT_START = 11100;
const RD_PORT_END = 11110;
const DEFAULT_ZK_URLS = [
  process.env.ZKTECO_AGENT_URL,
  'http://127.0.0.1:24008',
  'http://127.0.0.1:22001',
  'http://127.0.0.1:8090',
].filter(Boolean);

const ZK_DLL_CANDIDATES = [
  process.env.ZKTECO_SDK_DLL,
  'C:\\Windows\\System32\\libzkfp.dll',
  'C:\\Windows\\SysWOW64\\libzkfp.dll',
  'C:\\Program Files\\ZKTeco\\ZKFinger SDK\\libzkfp.dll',
  'C:\\Program Files (x86)\\ZKTeco\\ZKFinger SDK\\libzkfp.dll',
  'C:\\Windows\\System32\\zkfp.dll',
].filter(Boolean);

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

function findLocalZkDll() {
  if (process.platform !== 'win32') return null;
  for (const p of ZK_DLL_CANDIDATES) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

/**
 * Build PowerShell C# P/Invoke bridge script for Windows ZKTeco libzkfp.dll (ZKFinger V10.0 SDK)
 * when installed locally on a Windows kiosk or admin host.
 */
async function runZkWindowsSdkAction(action, payload = {}) {
  const dllPath = findLocalZkDll();
  if (!dllPath) return null;

  const escapedDll = dllPath.replace(/\\/g, '\\\\');
  const script = `
$ErrorActionPreference = "Stop"
$code = @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class ZkBridge {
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
    if (ZKFPM_Init() != 0) return "{\\"connected\\":false}";
    int count = ZKFPM_GetDeviceCount();
    if (count <= 0) { ZKFPM_Terminate(); return "{\\"connected\\":false}"; }
    IntPtr dev = ZKFPM_OpenDevice(0);
    if (dev == IntPtr.Zero) { ZKFPM_Terminate(); return "{\\"connected\\":false}"; }
    int w = 300, h = 400, dpi = 500;
    ZKFPM_GetCaptureParamsEx(dev, ref w, ref h, ref dpi);
    ZKFPM_CloseDevice(dev);
    ZKFPM_Terminate();
    return "{\\"connected\\":true,\\"count\\":" + count + ",\\"width\\":" + w + ",\\"height\\":" + h + ",\\"dpi\\":" + dpi + "}";
  }

  public static string Capture(int timeoutMs) {
    if (ZKFPM_Init() != 0) return "{\\"success\\":false,\\"errorDescription\\":\\"ZKFinger Init failed\\"}";
    IntPtr dev = ZKFPM_OpenDevice(0);
    if (dev == IntPtr.Zero) { ZKFPM_Terminate(); return "{\\"success\\":false,\\"errorDescription\\":\\"ZKTeco Live20M device not found\\"}"; }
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
    if (ZKFPM_Init() != 0) return "{\\"score\\":0}";
    IntPtr db = ZKFPM_DBInit();
    byte[] t1 = Convert.FromBase64String(b1);
    byte[] t2 = Convert.FromBase64String(b2);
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

  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `${script}\n${invoke}`], {
      timeout: (payload.timeout || 10000) + 5000,
    });
    return JSON.parse(String(stdout || '{}').trim());
  } catch (err) {
    console.warn('[BiometricAdapterManager] Windows ZKFinger SDK call failed:', err.message);
    return null;
  }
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

  async probeZKTeco(config = {}) {
    // 1a. Probe ZKBioOnline / Custom ZK HTTP Bridge URLs
    const candidateUrls = [config.zkAgentUrl, ...DEFAULT_ZK_URLS].filter(Boolean);
    const seen = new Set();

    for (const rawUrl of candidateUrls) {
      if (seen.has(rawUrl)) continue;
      seen.add(rawUrl);
      const parsed = this.publicSafeUrlParts(rawUrl);
      if (!parsed) continue;

      const probePaths = [
        `${parsed.basePath}/ZKBIOOnline/info`,
        `${parsed.basePath}/api/v1/fingerprint/status`,
        `${parsed.basePath}/fingerprint/status`,
        `${parsed.basePath}/info`,
      ];

      for (const p of probePaths) {
        try {
          const res = await localRequest({ ...parsed, path: p, method: 'GET', timeout: 1000 });
          if (res.statusCode && res.statusCode < 500 && res.data) {
            let parsedJson = {};
            try {
              parsedJson = JSON.parse(res.data);
            } catch {
              // ignore non-json banner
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
              protocol: 'ZKTeco ZKBioOnline HTTP Bridge',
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

    // 1b. Probe Windows libzkfp.dll SDK if installed locally
    const sdkInfo = await runZkWindowsSdkAction('info');
    if (sdkInfo && sdkInfo.connected) {
      return {
        id: 'zkteco-sdk:usb0',
        adapterType: 'zkteco-live20m',
        isConnected: true,
        make: 'ZKTeco',
        model: 'Live20M',
        serialNo: 'USB-Direct',
        firmware: 'ZKFinger V10.0 SDK',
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

            if (/mantra/i.test(rdInfo)) make = 'Mantra';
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
      // If using HTTP ZKBioOnline bridge
      if (device.meta?.baseUrl) {
        const parsed = this.publicSafeUrlParts(device.meta.baseUrl);
        if (parsed) {
          for (const capPath of [
            `${parsed.basePath}/ZKBIOOnline/fingerprint/beginCapture`,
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

    // ZKTeco Native ZKFinger V10.0 SDK Matching
    if (adapterHint === 'zkteco-live20m' || adapterHint === 'auto') {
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
