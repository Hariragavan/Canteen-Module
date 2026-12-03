/**
 * Backward-compatible facade forwarding legacy mantraService consumers
 * to the Universal Biometric Service (supporting ZKTeco Live20M, RD Service, Mantra, SecuGen).
 */
import type { FingerprintRecord } from '../types';
import { biometricService } from './biometricService';

export type MantraDeviceInfo = {
  isConnected: boolean;
  make: string;
  model: string;
  serialNo: string;
  width: number;
  height: number;
  error?: string;
};

export type MantraCaptureResult = {
  success: boolean;
  errorCode: number;
  errorDescription: string;
  bitmapData: string;
  isoTemplate: string;
  template?: string;
  templateFormat?: string;
  adapterType?: string;
  make?: string;
  model?: string;
  quality: number;
  nfiq?: number;
  livenessPassed?: boolean;
};

export type MantraMatchResult = {
  isMatch: boolean;
  score: number;
  matchingPercentage: number;
  error?: string;
};

class MantraServiceCompat {
  public setMockMode(enabled: boolean): void {
    biometricService.setMockMode(enabled);
  }

  public getMockMode(): boolean {
    return biometricService.getMockMode();
  }

  public generateFingerprintGraphic(quality = 65, label = 'TOUCH ID'): string {
    return biometricService.generateFingerprintGraphic(quality, label);
  }

  public async checkDevice(force = false): Promise<MantraDeviceInfo> {
    const dev = await biometricService.checkDevice(force);
    return {
      isConnected: dev.isConnected,
      make: dev.make,
      model: dev.model,
      serialNo: dev.serialNo,
      width: dev.width,
      height: dev.height,
      error: dev.error,
    };
  }

  public async captureFingerprint(quality = 60, timeout = 10): Promise<MantraCaptureResult> {
    const res = await biometricService.captureFingerprint(quality, timeout);
    return {
      success: res.success,
      errorCode: res.errorCode,
      errorDescription: res.errorDescription,
      bitmapData: res.bitmapData,
      isoTemplate: res.template || res.isoTemplate,
      template: res.template,
      templateFormat: res.templateFormat,
      adapterType: res.adapterType,
      make: res.make,
      model: res.model,
      quality: res.quality,
      nfiq: res.quality >= 60 ? 1 : 3,
      livenessPassed: res.livenessPassed,
    };
  }

  public async matchISO(isoProbe: string, isoCandidate: string): Promise<MantraMatchResult> {
    return biometricService.verifyPair(isoProbe, isoCandidate);
  }

  public async identifyEmployee(
    probeIso: string,
    enrolledList: FingerprintRecord[]
  ): Promise<{ matchedRecord: FingerprintRecord | null; matchedFinger: string | null; score: number }> {
    const res = await biometricService.identifyEmployee(probeIso, enrolledList);
    return {
      matchedRecord: res.matchedRecord,
      matchedFinger: res.matchedFinger,
      score: res.score,
    };
  }
}

export const mantraService = new MantraServiceCompat();
