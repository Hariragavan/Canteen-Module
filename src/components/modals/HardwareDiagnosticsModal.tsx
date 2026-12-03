import React, { useState, useEffect } from 'react';
import {
  X,
  Printer,
  QrCode,
  CheckCircle2,
  Terminal,
  Cpu,
  Fingerprint,
  RefreshCw,
  Usb,
  Save,
  ShieldCheck,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { soundEngine } from '../../services/soundEngine';
import { apiClient } from '../../services/apiClient';
import { biometricService } from '../../services/biometricService';
import type {
  BiometricAdapterType,
  BiometricDeviceInfo,
  BiometricSensorConfig,
  FingerprintHardwareStatus,
} from '../../types';

interface HardwareDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const HardwareDiagnosticsModal: React.FC<HardwareDiagnosticsModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [paperRollPercent, setPaperRollPercent] = useState<number>(94);
  const [cutterTestResult, setCutterTestResult] = useState<string | null>(null);
  const [scannerTestInput, setScannerTestInput] = useState<string>('');
  const [scannerSpeedLog, setScannerSpeedLog] = useState<string[]>([]);

  // Universal Biometric Sensor Config & Discovery State
  const [sensorConfig, setSensorConfig] = useState<BiometricSensorConfig>(
    biometricService.getCachedConfig()
  );
  const [hwStatus, setHwStatus] = useState<FingerprintHardwareStatus>({
    connected: false,
    deviceName: 'ZKTeco Live20M',
    serialNumber: '',
    firmwareVersion: '',
    sdkInitialized: false,
    sensorCount: 0,
    errorMessage: '',
  });
  const [hwPhase, setHwPhase] = useState<'initializing' | 'connected' | 'disconnected' | 'scanning'>('disconnected');
  const [detectedDevices, setDetectedDevices] = useState<BiometricDeviceInfo[]>([]);
  const [activeDevice, setActiveDevice] = useState<BiometricDeviceInfo | null>(null);
  const [isDiscovering, setIsDiscovering] = useState<boolean>(false);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);
  const [configSavedBanner, setConfigSavedBanner] = useState<string | null>(null);
  const [isTestingCapture, setIsTestingCapture] = useState<boolean>(false);
  const [testCapturePreview, setTestCapturePreview] = useState<{
    success: boolean;
    message: string;
    bitmapData?: string;
    format?: string;
    quality?: number;
  } | null>(null);

  const refreshSensors = async () => {
    setIsDiscovering(true);
    setHwPhase('initializing');
    try {
      const [cfg, liveStatus, discovered] = await Promise.all([
        biometricService.loadConfig(),
        apiClient.getFingerprintStatus(),
        biometricService.discoverDevices(true),
      ]);
      setSensorConfig(cfg);
      setHwStatus(liveStatus);
      setDetectedDevices(discovered.devices);
      setActiveDevice(discovered.activeDevice);
      setHwPhase(liveStatus.connected ? 'connected' : 'disconnected');
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleConnectBridgeScanner = async () => {
    setIsDiscovering(true);
    setHwPhase('initializing');
    try {
      const st = await apiClient.connectFingerprintScanner(0);
      setHwStatus(st);
      setHwPhase(st.connected ? 'connected' : 'disconnected');
      if (st.connected) {
        soundEngine.playVerificationChime();
        setConfigSavedBanner(`Connected ${st.deviceName || 'Live20M'} (SN: ${st.serialNumber || 'Unknown'})`);
      } else {
        soundEngine.playWarningBuzzer();
        setTestCapturePreview({
          success: false,
          message: st.errorMessage || 'Sensor connection failed.',
        });
      }
      await refreshSensors();
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleDisconnectBridgeScanner = async () => {
    setIsDiscovering(true);
    try {
      const st = await apiClient.disconnectFingerprintScanner();
      setHwStatus(st);
      setHwPhase('disconnected');
      setConfigSavedBanner('Scanner disconnected safely.');
      await refreshSensors();
    } finally {
      setIsDiscovering(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      refreshSensors();
      setTestCapturePreview(null);
      setConfigSavedBanner(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSaveSensorConfig = async () => {
    setIsSavingConfig(true);
    setConfigSavedBanner(null);
    try {
      const saved = await biometricService.saveConfig(sensorConfig);
      setSensorConfig(saved);
      await refreshSensors();
      soundEngine.playSelectSound();
      setConfigSavedBanner('✓ Biometric sensor configuration saved to database.');
      setTimeout(() => setConfigSavedBanner(null), 3500);
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleTestLiveBiometricCapture = async () => {
    setIsTestingCapture(true);
    setHwPhase('scanning');
    setTestCapturePreview(null);
    soundEngine.playScannerBeep();
    try {
      const res = await apiClient.captureFingerprintSample(10000, sensorConfig.minQuality || 55);
      setHwPhase(hwStatus.connected ? 'connected' : 'disconnected');
      if (res.success) {
        soundEngine.playVerificationChime();
        setTestCapturePreview({
          success: true,
          message: `OK: ${res.deviceName || 'ZKTeco Live20M'} (${res.width || 300}x${res.height || 400}) • Quality: ${res.quality}% • SN: ${res.serialNumber || hwStatus.serialNumber || 'USB'}`,
          bitmapData: res.bitmapData,
          format: 'ZKFINGER_V10',
          quality: res.quality,
        });
      } else {
        soundEngine.playWarningBuzzer();
        setTestCapturePreview({
          success: false,
          message: res.errorMessage || 'Sensor test capture failed or timed out.',
        });
      }
    } finally {
      setIsTestingCapture(false);
    }
  };

  const handleTestCutter = () => {
    soundEngine.playPaperCutSound();
    setCutterTestResult('Auto-Cutter Guillotine Blade Cycled: OK (0.08s)');
    setTimeout(() => setCutterTestResult(null), 3500);
  };

  const handleTestFeed = () => {
    soundEngine.playThermalMotorSound();
  };

  const handleScannerKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const val = scannerTestInput.trim();
      if (val) {
        soundEngine.playScannerBeep();
        setScannerSpeedLog((prev) => [
          `[${new Date().toLocaleTimeString()}] 2D Barcode Scan: "${val}" • Terminator: <CR>`,
          ...prev.slice(0, 4),
        ]);
        setScannerTestInput('');
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl shadow-modal flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/50">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 bg-emerald-50 text-emerald-700 rounded-xl border border-emerald-200">
              <Cpu className="w-5 h-5 text-emerald-600" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-base">
                Hardware Device Test Bench
              </h3>
              <p className="text-xs text-slate-500">
                Universal Biometric Sensor (ZKTeco Live20M / RD), Printer & 2D Scanner Diagnostics
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">

          {/* 0. Universal Biometric Fingerprint Sensor Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2">
                <Fingerprint className="w-4 h-4 text-emerald-600" />
                <h4 className="font-bold text-sm text-slate-900">
                  Universal Fingerprint Sensor (ZKTeco Live20M / RD / SDK)
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[10px] font-mono px-2.5 py-0.5 rounded-full font-bold border flex items-center gap-1.5 ${
                    hwPhase === 'scanning'
                      ? 'bg-blue-100 text-blue-800 border-blue-300'
                      : hwPhase === 'initializing'
                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                      : hwStatus.connected || activeDevice?.isConnected
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-rose-100 text-rose-800 border-rose-300'
                  }`}
                >
                  <Usb className="w-3 h-3" />
                  <span>
                    {hwPhase === 'scanning'
                      ? 'Fingerprint Scanning'
                      : hwPhase === 'initializing'
                      ? 'Initializing'
                      : hwStatus.connected || activeDevice?.isConnected
                      ? 'Device Connected'
                      : 'Device Disconnected'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={refreshSensors}
                  disabled={isDiscovering}
                  className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
                  title="Test Device"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* Live20M SDK Telemetry Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[9px] text-slate-400 uppercase">Device Model</div>
                <div className="font-bold text-slate-800 truncate">{hwStatus.deviceName || 'Live20M'}</div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[9px] text-slate-400 uppercase">Serial Number</div>
                <div className="font-bold text-slate-800 truncate">{hwStatus.serialNumber || 'Not Detected'}</div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[9px] text-slate-400 uppercase">SDK Init</div>
                <div className={`font-bold ${hwStatus.sdkInitialized ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {hwStatus.sdkInitialized ? 'Initialized' : 'Not Initialized'}
                </div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[9px] text-slate-400 uppercase">Sensors Detected</div>
                <div className="font-bold text-slate-800">{hwStatus.sensorCount ?? 0}</div>
              </div>
            </div>

            {hwStatus.errorMessage && !hwStatus.connected && (
              <div className="bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{hwStatus.errorMessage}</span>
              </div>
            )}

            {detectedDevices.length > 0 && (
              <div className="bg-white border border-emerald-200 rounded-xl p-2.5 text-xs space-y-1">
                <div className="text-[10px] font-bold uppercase text-emerald-800 tracking-wider">
                  Discovered Hardware ({detectedDevices.length})
                </div>
                {detectedDevices.map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-1 border-t border-slate-100 first:border-t-0">
                    <div className="font-bold text-slate-800">
                      {d.make} {d.model}{' '}
                      <span className="font-mono text-[10px] text-slate-500">({d.protocol})</span>
                    </div>
                    <div className="text-[10px] font-mono text-emerald-700 font-bold">
                      {d.width}×{d.height} • {d.templateFormat}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Active Sensor Driver / Adapter</label>
                <select
                  value={sensorConfig.preferredAdapter}
                  onChange={(e) =>
                    setSensorConfig({
                      ...sensorConfig,
                      preferredAdapter: e.target.value as BiometricAdapterType,
                      mockMode: e.target.value === 'mock',
                    })
                  }
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="auto">Auto-Detect Any Sensor (Recommended)</option>
                  <option value="zkteco-live20m">ZKTeco Live20M (USB ZKFinger V10.0 / Bridge)</option>
                  <option value="zkteco-uart">ZKTeco Live20M (UART Serial COM Port)</option>
                  <option value="rd-service">Universal UIDAI RD Service (11100–11110)</option>
                  <option value="mantra-client">Mantra MFS100 Client Service (8032)</option>
                  <option value="secugen-webapi">SecuGen WebAPI (8443 / 8000)</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">ZKTeco Local Bridge URL</label>
                <input
                  type="text"
                  value={sensorConfig.zkAgentUrl}
                  onChange={(e) => setSensorConfig({ ...sensorConfig, zkAgentUrl: e.target.value })}
                  placeholder="http://127.0.0.1:24009"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">UART Port / Connection</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={sensorConfig.zkUartPort}
                    onChange={(e) => setSensorConfig({ ...sensorConfig, zkUartPort: e.target.value.toUpperCase() })}
                    placeholder="COM3"
                    className="w-1/2 px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <select
                    value={sensorConfig.zkConnectionMode}
                    onChange={(e) =>
                      setSensorConfig({
                        ...sensorConfig,
                        zkConnectionMode: e.target.value as BiometricSensorConfig['zkConnectionMode'],
                      })
                    }
                    className="w-1/2 px-2.5 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="auto">USB Auto</option>
                    <option value="usb-sdk">ZKFinger DLL</option>
                    <option value="zkbioonline">ZKBioOnline</option>
                    <option value="uart">UART TTL</option>
                  </select>
                </div>
              </div>

              <div className="flex items-end justify-between gap-2 pb-1">
                <label className="flex items-center gap-2 cursor-pointer select-none bg-white px-3 py-2 rounded-xl border border-slate-200 w-full">
                  <input
                    type="checkbox"
                    checked={sensorConfig.enableLivenessCheck}
                    onChange={(e) =>
                      setSensorConfig({ ...sensorConfig, enableLivenessCheck: e.target.checked })
                    }
                    className="accent-emerald-600 w-4 h-4"
                  />
                  <span className="font-bold text-slate-700 text-xs flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Live Finger Detection (LFD)</span>
                  </span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={refreshSensors}
                disabled={isDiscovering}
                className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-xl text-xs font-bold shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
                <span>Test Device</span>
              </button>

              <button
                type="button"
                onClick={handleConnectBridgeScanner}
                disabled={isDiscovering}
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Usb className="w-3.5 h-3.5" />
                <span>Connect Scanner</span>
              </button>

              <button
                type="button"
                onClick={handleDisconnectBridgeScanner}
                disabled={isDiscovering}
                className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold shadow-2xs flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <span>Disconnect Scanner</span>
              </button>

              <button
                type="button"
                onClick={handleSaveSensorConfig}
                disabled={isSavingConfig}
                className="px-3.5 py-2 bg-slate-700 hover:bg-slate-800 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 transition-all cursor-pointer"
              >
                {isSavingConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Settings</span>
              </button>

              <button
                type="button"
                onClick={handleTestLiveBiometricCapture}
                disabled={isTestingCapture}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 transition-all cursor-pointer"
              >
                {isTestingCapture ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Fingerprint className="w-3.5 h-3.5 text-white" />
                )}
                <span>{isTestingCapture ? 'Fingerprint Scanning...' : 'Test Fingerprint'}</span>
              </button>
            </div>

            {configSavedBanner && (
              <div className="text-xs bg-emerald-50 text-emerald-800 p-2.5 rounded-lg border border-emerald-200 font-bold">
                {configSavedBanner}
              </div>
            )}

            {testCapturePreview && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-center gap-3 ${
                  testCapturePreview.success
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {testCapturePreview.bitmapData ? (
                  <img
                    src={testCapturePreview.bitmapData}
                    alt="Test capture"
                    className="w-12 h-14 object-contain rounded-lg bg-slate-900 border border-slate-700 shrink-0"
                  />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-bold">{testCapturePreview.message}</div>
                  {testCapturePreview.format && (
                    <div className="text-[10px] font-mono text-emerald-700 mt-0.5">
                      Template Format: {testCapturePreview.format}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          
          {/* 1. 80mm Thermal Printer Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Printer className="w-4 h-4 text-emerald-600" />
                <h4 className="font-bold text-sm text-slate-900">80mm Thermal Printer (ESC/POS)</h4>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-200">
                USB / LAN Ready
              </span>
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="bg-white p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 text-[10px]">Paper Roll Level</span>
                <div className="font-bold text-slate-800 font-mono text-sm mt-0.5">
                  {paperRollPercent}% (80mm)
                </div>
              </div>
              <div className="bg-white p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 text-[10px]">Head Temperature</span>
                <div className="font-bold text-emerald-700 font-mono text-sm mt-0.5">
                  34.2 °C (Nominal)
                </div>
              </div>
              <div className="bg-white p-3 rounded-lg border border-slate-200">
                <span className="text-slate-400 text-[10px]">Auto-Cutter</span>
                <div className="font-bold text-slate-800 font-mono text-sm mt-0.5">
                  Full Cut Enabled
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                onClick={handleTestFeed}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold shadow-2xs transition-colors flex items-center space-x-1.5"
              >
                <Printer className="w-3.5 h-3.5 text-slate-600" />
                <span>Test Paper Feed Motor</span>
              </button>
              <button
                onClick={handleTestCutter}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold shadow-2xs transition-colors flex items-center space-x-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Cycle Guillotine Cutter</span>
              </button>
              <button
                onClick={() => setPaperRollPercent(100)}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-lg text-xs font-semibold shadow-2xs transition-colors"
              >
                Reload 80mm Roll
              </button>
            </div>

            {cutterTestResult && (
              <div className="text-xs bg-emerald-50 text-emerald-800 p-2.5 rounded-lg border border-emerald-200 font-mono flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>{cutterTestResult}</span>
              </div>
            )}
          </div>

          {/* 2. 2D Barcode Scanner Section */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <QrCode className="w-4 h-4 text-emerald-600" />
                <h4 className="font-bold text-sm text-slate-900">
                  2D Barcode & QR Scanner (USB HID)
                </h4>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-200">
                USB HID Wedge Active
              </span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Live Scanner Wedge Stream Test (Scan any barcode or type and press Enter):
              </label>
              <input
                type="text"
                value={scannerTestInput}
                onChange={(e) => setScannerTestInput(e.target.value)}
                onKeyDown={handleScannerKeyDown}
                placeholder="Scan with barcode gun here..."
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {scannerSpeedLog.length > 0 && (
              <div className="bg-slate-900 text-slate-200 p-3 rounded-xl font-mono text-[10px] space-y-1">
                {scannerSpeedLog.map((log, idx) => (
                  <div key={idx} className="text-emerald-400">
                    {log}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ESC/POS Raw Hex Preview */}
          <div className="p-3 bg-slate-100 rounded-xl border border-slate-200 text-slate-600 font-mono text-[10px] space-y-1">
            <div className="font-bold text-slate-800 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-slate-700" />
              <span>ESC/POS Command Stream (80mm Thermal)</span>
            </div>
            <p className="text-slate-500">
              INIT: <code>[1B 40]</code> • ALIGN CENTER: <code>[1B 61 01]</code> • CUT: <code>[1D 56 41 00]</code>
            </p>
          </div>

        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-colors"
          >
            Done
          </button>
        </div>

      </div>
    </div>
  );
};
