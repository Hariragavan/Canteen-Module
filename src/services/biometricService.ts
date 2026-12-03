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

  public generateFingerprintGraphic(quality = 75, label = 'BIOMETRIC SCAN'): string {
    const color = quality >= 60 ? '#10b981' : quality >= 40 ? '#f59e0b' : '#ef4444';
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="300" height="400" viewBox="0 0 300 400" fill="#0f172a">
        <rect width="100%" height="100%" fill="#090d16" rx="16"/>
        <g stroke="${color}" stroke-width="4.5" stroke-linecap="round" fill="none" opacity="0.9">
          <ellipse cx="150" cy="190" rx="35" ry="50" stroke-dasharray="8 6"/>
          <ellipse cx="150" cy="190" rx="60" ry="80"/>
          <ellipse cx="150" cy="190" rx="85" ry="110" stroke-dasharray="14 8"/>
          <ellipse cx="150" cy="190" rx="110" ry="140" stroke-dasharray="20 12"/>
          <path d="M 115,120 C 135,80 165,80 185,120"/>
          <path d="M 95,160 C 115,100 185,100 205,160"/>
          <path d="M 80,210 C 85,270 215,270 220,210"/>
          <path d="M 70,250 C 90,320 210,320 230,250"/>
        </g>
        <circle cx="150" cy="190" r="12" fill="${color}" opacity="0.2"/>
        <circle cx="150" cy="190" r="5" fill="${color}"/>
        <rect x="20" y="340" width="260" height="40" rx="8" fill="#1e293b" opacity="0.8"/>
        <text x="150" y="365" fill="${color}" font-size="13" font-family="monospace" text-anchor="middle" font-weight="bold">
          ${label} (${quality}%)
        </text>
      </svg>
    `.trim();
    return `data:image/svg+xml;base64,${btoa(svg)}`;
  }

  /**
   * Discover all connected physical scanners and resolve the active primary device
   */
  public async discoverDevices(force = false): Promise<{
    devices: BiometricDeviceInfo[];
    activeDevice: BiometricDeviceInfo;
  }> {
    if (this.config.mockMode || this.config.preferredAdapter === 'mock') {
      const sim: BiometricDeviceInfo = {
        id: 'mock:live20m',
        adapterType: 'mock',
        isConnected: true,
        make: 'ZKTeco (Simulator)',
        model: 'Live20M',
        serialNo: 'SIM-LIVE20M',
        protocol: 'Simulator Mode',
        templateFormat: 'ZKFINGER_V10',
        width: 300,
        height: 400,
        supportsLiveness: true,
        supportsOnboardStorage: true,
        capacity: 2000,
      };
      return { devices: [sim], activeDevice: sim };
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
    this.cachedDevices = res.devices || [];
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
      error: res.error || 'No fingerprint sensor detected. Plug in USB/UART scanner or check Diagnostics.',
    };
    return { devices: [], activeDevice: offlineDevice };
  }

  public async checkDevice(force = false): Promise<BiometricDeviceInfo> {
    const { activeDevice } = await this.discoverDevices(force);
    return activeDevice;
  }

  /**
   * Capture a live touch using active Universal Adapter (ZKTeco Live20M, RD, Mantra, SecuGen, or Mock)
   */
  public async captureFingerprint(quality = 60, timeout = 10): Promise<BiometricCaptureResult> {
    if (this.config.mockMode || this.config.preferredAdapter === 'mock') {
      return this.simulateCapture(quality);
    }

    const res = await apiClient.captureBiometricFingerprint({
      quality,
      timeout: timeout * 1000,
      preferredAdapter: this.config.preferredAdapter,
    });

    if (res && res.success) {
      const tpl = res.template || res.isoTemplate || '';
      const q = Number(res.quality || 75);
      let bmp = res.bitmapData || '';
      if (!bmp) {
        bmp = this.generateFingerprintGraphic(q, `${res.make || ''} ${res.model || 'SCAN'}`.trim().toUpperCase());
      } else if (!bmp.startsWith('data:image')) {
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

  private simulateCapture(targetQuality: number): BiometricCaptureResult {
    const q = Math.floor(Math.random() * 18) + Math.max(72, targetQuality);
    const mockHash = Math.random().toString(36).substring(2, 14);
    const mockTpl = btoa(`ZK_LIVE20M_V10_${mockHash}_${Date.now()}`);
    return {
      success: true,
      errorCode: 0,
      errorDescription: 'Simulated ZKTeco Live20M Capture Successful',
      bitmapData: this.generateFingerprintGraphic(q, 'LIVE20M SIM'),
      template: mockTpl,
      isoTemplate: mockTpl,
      templateFormat: 'ZKFINGER_V10',
      adapterType: 'mock',
      make: 'ZKTeco (Simulator)',
      model: 'Live20M',
      imageWidth: 300,
      imageHeight: 400,
      quality: q,
      livenessPassed: true,
    };
  }
}

export const biometricService = new BiometricService();
