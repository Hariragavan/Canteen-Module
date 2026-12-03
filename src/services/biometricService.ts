/**
 * Universal Biometric Fingerprint Service
 * Supports ZKTeco Live20M (ZKFinger V10.0 USB/UART), UIDAI RD Service (11100-11110),
 * Mantra Client Service (8032), SecuGen WebAPI, and Simulator/Mock mode.
 */
import type {
  BiometricAdapterType,
  BiometricDeviceInfo,
  BiometricSensorConfig,
  BiometricTemplateFormat,
  FingerprintRecord,
} from '../types';
import { apiClient } from './apiClient';

export interface BiometricCaptureResult {
  success: boolean;
  errorCode: number;
  errorDescription: string;
  bitmapData: string;
  template: string;
  isoTemplate: string; // canonical alias
  templateFormat: BiometricTemplateFormat;
  adapterType: BiometricAdapterType;
  make: string;
  model: string;
  serialNo?: string;
  imageWidth: number;
  imageHeight: number;
  quality: number;
  livenessPassed: boolean;
}

export interface BiometricMatchResult {
  isMatch: boolean;
  score: number;
  matchingPercentage: number;
  engine?: string;
  error?: string;
}

const DEFAULT_CONFIG: BiometricSensorConfig = {
  preferredAdapter: 'auto',
  zkAgentUrl: 'http://127.0.0.1:24008',
  zkConnectionMode: 'auto',
  zkUartPort: 'COM3',
  zkBaudRate: 115200,
  minQuality: 60,
  matchThreshold: 55,
  enableLivenessCheck: true,
  mockMode: false,
};

class BiometricService {
  private config: BiometricSensorConfig = { ...DEFAULT_CONFIG };
  private cachedDevices: BiometricDeviceInfo[] = [];
  private lastCheckTime = 0;
  private clientLoopbackServerUrl: string | null = null;
  private clientDirectZkBridgeUrl: string | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const storedMock = localStorage.getItem('biometric_mock_mode') ?? localStorage.getItem('mantra_mock_mode');
        const storedCfg = localStorage.getItem('biometric_sensor_config_v2');
        if (storedCfg) {
          this.config = { ...DEFAULT_CONFIG, ...JSON.parse(storedCfg) };
        }
        if (storedMock === 'true') {
          this.config.mockMode = true;
        }
      } catch {
        // ignore localStorage parse error
      }
    }
  }

  public setMockMode(enabled: boolean): void {
    this.config.mockMode = enabled;
    if (typeof window !== 'undefined') {
      localStorage.setItem('biometric_mock_mode', String(enabled));
      localStorage.setItem('mantra_mock_mode', String(enabled));
      localStorage.setItem('biometric_sensor_config_v2', JSON.stringify(this.config));
    }
  }

  public getMockMode(): boolean {
    return this.config.mockMode;
  }

  public getCachedConfig(): BiometricSensorConfig {
    return { ...this.config };
  }

  public async loadConfig(): Promise<BiometricSensorConfig> {
    const remote = await apiClient.getBiometricConfig();
    if (remote) {
      this.config = { ...DEFAULT_CONFIG, ...remote };
      if (typeof window !== 'undefined') {
        localStorage.setItem('biometric_sensor_config_v2', JSON.stringify(this.config));
      }
    }
    return { ...this.config };
  }

  public async saveConfig(partial: Partial<BiometricSensorConfig>): Promise<BiometricSensorConfig> {
    const merged: BiometricSensorConfig = { ...this.config, ...partial };
    this.config = merged;
    if (typeof window !== 'undefined') {
      localStorage.setItem('biometric_mock_mode', String(Boolean(merged.mockMode)));
      localStorage.setItem('biometric_sensor_config_v2', JSON.stringify(merged));
    }
    const saved = await apiClient.saveBiometricConfig(merged);
    if (saved) {
      this.config = { ...merged, ...saved };
    }
    this.lastCheckTime = 0; // force re-discovery on next check
    return { ...this.config };
  }

  public generateFingerprintGraphic(_quality = 75, _label = 'BIOMETRIC SCAN'): string {
    // Hardware-only capture mode: do not synthesize fake fingerprint images.
    return '';
  }

  /**
   * Discover all connected physical scanners and resolve the active primary device
   */
  public async discoverDevices(force = false): Promise<{
    devices: BiometricDeviceInfo[];
    activeDevice: BiometricDeviceInfo;
  }> {
    if (this.config.mockMode || this.config.preferredAdapter === 'mock') {
      const offlineSim: BiometricDeviceInfo = {
        id: 'offline-no-mock',
        adapterType: 'zkteco-live20m',
        isConnected: false,
        make: 'ZKTeco',
        model: 'Live20M',
        serialNo: '',
        width: 300,
        height: 400,
        error: 'Physical ZKTeco Live20M scanner required (simulation disabled).',
      };
      return { devices: [], activeDevice: offlineSim };
    }

    const now = Date.now();
    if (!force && this.cachedDevices.length > 0 && now - this.lastCheckTime < 4000) {
      const active =
        this.config.preferredAdapter !== 'auto'
          ? this.cachedDevices.find((d) => d.adapterType === this.config.preferredAdapter) || this.cachedDevices[0]
          : this.cachedDevices[0];
      return { devices: this.cachedDevices, activeDevice: active };
    }

    const res = await apiClient.getBiometricDevices();
    if (res.config) {
      this.config = { ...this.config, ...res.config };
    }
    let foundDevices = res.devices || [];
    let discoveredError = res.error;
    this.clientLoopbackServerUrl = null;
    this.clientDirectZkBridgeUrl = null;

    // Fallback: If remote/Vercel backend saw 0 local USB devices, probe kiosk PC loopback directly
    if (foundDevices.length === 0 && typeof window !== 'undefined') {
      const loopback = await this.probeClientLoopbackHardware();
      if (loopback.devices.length > 0) {
        foundDevices = loopback.devices;
        this.clientLoopbackServerUrl = loopback.localServerUrl || null;
        this.clientDirectZkBridgeUrl = loopback.directZkUrl || null;
        discoveredError = undefined;
      } else if (loopback.error && !discoveredError) {
        discoveredError = loopback.error;
      }
    }

    this.cachedDevices = foundDevices;
    this.lastCheckTime = now;

    if (this.cachedDevices.length > 0) {
      const active =
        this.config.preferredAdapter !== 'auto'
          ? this.cachedDevices.find((d) => d.adapterType === this.config.preferredAdapter) || this.cachedDevices[0]
          : this.cachedDevices[0];
      return { devices: this.cachedDevices, activeDevice: active };
    }

    const offlineDevice: BiometricDeviceInfo = {
      id: 'offline',
      adapterType: this.config.preferredAdapter || 'auto',
      isConnected: false,
      make: 'Universal Sensor',
      model: 'ZKTeco Live20M / RD',
      serialNo: 'Disconnected',
      width: 300,
      height: 400,
      error: discoveredError || 'No fingerprint sensor detected. Plug in USB/UART scanner or check Diagnostics.',
    };
    return { devices: [], activeDevice: offlineDevice };
  }

  private async probeClientLoopbackHardware(): Promise<{
    devices: BiometricDeviceInfo[];
    localServerUrl?: string;
    directZkUrl?: string;
    error?: string;
  }> {
    const fetchWithTimeout = async (url: string, init: RequestInit = {}, ms = 1200) => {
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), ms);
      try {
        return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
      } finally {
        clearTimeout(id);
      }
    };

    // 1. Check if a local kiosk hardware backend (server/index.js) is running on 127.0.0.1:5000
    // Skip when already browsing the same host's local backend/Vite proxy (ports 5000/5173/4173)
    const isSameLocalHost =
      typeof window !== 'undefined' &&
      (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') &&
      ['5000', '5173', '4173'].includes(window.location.port);

    if (!isSameLocalHost) {
      for (const base of ['http://127.0.0.1:5000', 'http://localhost:5000']) {
        try {
          const r = await fetchWithTimeout(`${base}/api/biometric/devices`, {}, 1500);
          if (r.ok) {
            const json = await r.json();
            if (Array.isArray(json.devices) && json.devices.length > 0) {
              return { devices: json.devices, localServerUrl: base };
            }
            if (json.error) {
              return { devices: [], error: json.error };
            }
          }
        } catch {
          // Local 5000 backend not running on client
        }
      }
    }

    // 2. Direct browser probe to local ZKTeco ZKBioOnline Bridge URLs (HTTP / HTTPS)
    const zkCandidates = Array.from(
      new Set(
        [
          this.config.zkAgentUrl,
          'http://127.0.0.1:24008',
          'https://127.0.0.1:24008',
          'https://127.0.0.1:24308',
          'http://127.0.0.1:22001',
          'https://127.0.0.1:22001',
          'http://127.0.0.1:8090',
        ].filter(Boolean)
      )
    );
    for (const rawUrl of zkCandidates) {
      const cleanBase = rawUrl.replace(/\/+$/, '');
      for (const path of [
        '/ZKBIOOnline/info',
        '/zkbioonline/info',
        '/ZKBIOOnline/Version',
        '/ZKBIOOnline/fingerprint/status',
        '/ZKBIOOnline/fingerprint/getDeviceCount',
        '/ZKBIOOnline/fingerprint/cancelCapture',
        '/api/v1/fingerprint/status',
        '/info',
      ]) {
        try {
          const r = await fetchWithTimeout(`${cleanBase}${path}`, {}, 900);
          if (r.ok) {
            const text = await r.text();
            if (text && !/^\s*<!doctype|^\s*<html/i.test(text)) {
              let parsed: any = {};
              try {
                parsed = JSON.parse(text);
              } catch {
                // ignore
              }
              return {
                devices: [
                  {
                    id: `zkteco-client:${cleanBase}`,
                    adapterType: 'zkteco-live20m',
                    isConnected: true,
                    make: 'ZKTeco',
                    model: parsed.model || 'Live20M',
                    serialNo: parsed.serialNo || parsed.sn || 'USB-Bridge',
                    protocol: 'ZKTeco Browser Loopback Bridge',
                    templateFormat: 'ZKFINGER_V10',
                    width: 300,
                    height: 400,
                    supportsLiveness: true,
                  },
                ],
                directZkUrl: cleanBase,
              };
            }
          }
        } catch {
          // ignore offline port
        }
      }
    }

    return { devices: [] };
  }

  public async checkDevice(force = false): Promise<BiometricDeviceInfo> {
    const { activeDevice } = await this.discoverDevices(force);
    return activeDevice;
  }

  /**
   * Capture a live touch using active Universal Adapter (ZKTeco Live20M, RD, Mantra, SecuGen, or Mock)
   */
  public async captureFingerprint(quality = 60, timeout = 10): Promise<BiometricCaptureResult> {
    let res: any;
    if (this.clientLoopbackServerUrl) {
      try {
        const r = await fetch(`${this.clientLoopbackServerUrl}/api/biometric/capture`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            quality,
            timeout: timeout * 1000,
            preferredAdapter: this.config.preferredAdapter,
          }),
          cache: 'no-store',
        });
        if (r.ok) res = await r.json();
      } catch {
        // fall through to standard endpoint
      }
    } else if (this.clientDirectZkBridgeUrl) {
      for (const capPath of ['/ZKBIOOnline/fingerprint/beginCapture', '/zkbioonline/fingerprint/beginCapture', '/api/v1/fingerprint/capture', '/fingerprint/capture']) {
        try {
          const r = await fetch(`${this.clientDirectZkBridgeUrl}${capPath}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ timeout: timeout * 1000, quality, format: 'ZKFINGER_V10', liveness: Boolean(this.config.enableLivenessCheck) }),
            cache: 'no-store',
          });
          if (r.ok) {
            const json = await r.json();
            const tpl = json.template || json.fpTemplate || json.isoTemplate || json.data?.template || '';
            const ok = Boolean(tpl) && (json.ret === 0 || json.success === true || json.code === 0);
            res = {
              success: ok,
              errorCode: ok ? 0 : json.ret ?? -1,
              errorDescription: json.message || (ok ? 'Live20M Capture Successful' : 'Capture failed'),
              make: 'ZKTeco',
              model: 'Live20M',
              adapterType: 'zkteco-live20m',
              templateFormat: 'ZKFINGER_V10',
              template: tpl,
              isoTemplate: tpl,
              bitmapData: json.bitmapData || json.image || '',
              quality: Number(json.quality || 85),
              livenessPassed: json.livenessPassed !== false,
            };
            break;
          }
        } catch {
          // try next path
        }
      }
    }

    if (!res) {
      res = await apiClient.captureBiometricFingerprint({
        quality,
        timeout: timeout * 1000,
        preferredAdapter: this.config.preferredAdapter,
      });
    }

    if (res && res.success) {
      const tpl = res.captureId || res.template || res.isoTemplate || '';
      const q = Number(res.quality || 0);
      let bmp = res.bitmapData || '';
      if (bmp && !bmp.startsWith('data:image')) {
        bmp = `data:image/bmp;base64,${bmp}`;
      }

      return {
        success: true,
        errorCode: 0,
        errorDescription: res.errorDescription || 'Capture successful',
        bitmapData: bmp,
        template: tpl,
        isoTemplate: tpl,
        templateFormat: res.templateFormat || 'ZKFINGER_V10',
        adapterType: res.adapterType || 'auto',
        make: res.make || 'ZKTeco',
        model: res.model || 'Live20M',
        imageWidth: res.imageWidth || 300,
        imageHeight: res.imageHeight || 400,
        quality: q,
        livenessPassed: res.livenessPassed !== false,
      };
    }

    return {
      success: false,
      errorCode: res?.errorCode ?? -1,
      errorDescription: res?.errorDescription || 'Scan timed out or failed.',
      bitmapData: '',
      template: '',
      isoTemplate: '',
      templateFormat: 'UNKNOWN',
      adapterType: this.config.preferredAdapter || 'auto',
      make: 'Scanner',
      model: 'Live20M',
      imageWidth: 300,
      imageHeight: 400,
      quality: 0,
      livenessPassed: false,
    };
  }

  /**
   * True 1:1 biometric comparison delegating to backend vendor matcher / ISO 19794-2 minutiae matcher
   */
  public async verifyPair(
    probe: string,
    candidate: string,
    adapterHint: BiometricAdapterType = 'auto'
  ): Promise<BiometricMatchResult> {
    if (!probe || !candidate) {
      return { isMatch: false, score: 0, matchingPercentage: 0, error: 'Templates required' };
    }
    if (probe.trim() === candidate.trim()) {
      return { isMatch: true, score: 100, matchingPercentage: 100, engine: 'exact' };
    }

    const res = await apiClient.matchBiometricTemplates({
      probe,
      candidate,
      adapterHint,
      threshold: this.config.matchThreshold || 55,
    });

    return {
      isMatch: Boolean(res.isMatch),
      score: Number(res.score || 0),
      matchingPercentage: Number(res.score || 0),
      engine: res.engine,
      error: res.error,
    };
  }

  /**
   * True 1:N identification against backend DB or supplied local list
   */
  public async identifyEmployee(
    probeTemplate: string,
    enrolledList: FingerprintRecord[],
    adapterHint: BiometricAdapterType = 'auto'
  ): Promise<{ matchedRecord: FingerprintRecord | null; matchedFinger: string | null; score: number; engine?: string }> {
    if (!probeTemplate) {
      return { matchedRecord: null, matchedFinger: null, score: 0 };
    }

    // 1. Call server-side true biometric 1:N matcher (handles ZKFinger V10.0 DBMatch, MFS100, & ISO 19794-2)
    const serverRes = await apiClient.matchBiometricTemplates({
      probe: probeTemplate,
      adapterHint,
      threshold: this.config.matchThreshold || 55,
    });

    if (serverRes && serverRes.isMatch && serverRes.matchedRecord) {
      return {
        matchedRecord: serverRes.matchedRecord,
        matchedFinger: serverRes.matchedFinger || 'Primary Touch',
        score: serverRes.score || 85,
        engine: serverRes.engine,
      };
    }

    // 2. Local offline fallback check against locally cached active records (exact match or local 1:1 API calls)
    const activeList = (enrolledList || []).filter((r) => r.isActive !== false);
    for (const record of activeList) {
      const candidates = [
        { finger: record.finger1?.fingerName || 'Primary Touch', tpl: record.finger1?.template || record.finger1?.isoTemplate },
        ...(record.finger1?.samples || []).map((s) => ({
          finger: record.finger1?.fingerName || 'Primary Touch',
          tpl: s.template || s.isoTemplate,
        })),
        { finger: record.finger2?.fingerName || 'Backup Touch', tpl: record.finger2?.template || record.finger2?.isoTemplate },
        ...(record.finger2?.samples || []).map((s) => ({
          finger: record.finger2?.fingerName || 'Backup Touch',
          tpl: s.template || s.isoTemplate,
        })),
      ].filter((c) => Boolean(c.tpl));

      for (const c of candidates) {
        if (c.tpl === probeTemplate) {
          return {
            matchedRecord: record,
            matchedFinger: c.finger,
            score: 100,
            engine: 'local-exact',
          };
        }
      }
    }

    return { matchedRecord: null, matchedFinger: null, score: 0 };
  }

  /**
   * Check whether a probe template duplicates any other worker (used during Admin Registration/Edit)
   */
  public async checkDuplicate(
    probeTemplate: string,
    excludeEmployeeId?: string,
    localRecords: FingerprintRecord[] = []
  ): Promise<{ isDuplicate: boolean; matchedName?: string; matchedId?: string }> {
    if (!probeTemplate) return { isDuplicate: false };

    const cleanExclude = (excludeEmployeeId || '').trim().toUpperCase();

    // Server true biometric duplicate scan
    const res = await apiClient.matchBiometricTemplates({
      probe: probeTemplate,
      excludeEmployeeId: cleanExclude || undefined,
      adapterHint: this.config.preferredAdapter || 'auto',
      threshold: this.config.matchThreshold || 55,
    });

    if (res && res.isMatch && res.matchedRecord) {
      return {
        isDuplicate: true,
        matchedName: res.matchedRecord.employeeName || res.matchedRecord.employeeId,
        matchedId: res.matchedRecord.employeeId,
      };
    }

    // Local cache exact-match safety guard if offline
    for (const rec of localRecords) {
      if (cleanExclude && String(rec.employeeId).trim().toUpperCase() === cleanExclude) continue;
      const allT = [
        rec.finger1?.template || rec.finger1?.isoTemplate,
        ...(rec.finger1?.samples || []).map((s) => s.template || s.isoTemplate),
        rec.finger2?.template || rec.finger2?.isoTemplate,
        ...(rec.finger2?.samples || []).map((s) => s.template || s.isoTemplate),
      ].filter(Boolean);
      if (allT.includes(probeTemplate)) {
        return {
          isDuplicate: true,
          matchedName: rec.employeeName || rec.employeeId,
          matchedId: rec.employeeId,
        };
      }
    }

    return { isDuplicate: false };
  }
}

export const biometricService = new BiometricService();
