import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { Employee, FingerprintHardwareStatus, FingerprintRecord, MealSlotName } from '../../types';
import { apiClient } from '../../services/apiClient';
import { soundEngine } from '../../services/soundEngine';
import { canteenService } from '../../services/canteenService';
import {
  Fingerprint as FingerprintIcon,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Power,
  PlugZap,
} from 'lucide-react';

interface FingerprintScannerHUDProps {
  employees: Employee[];
  fingerprints: FingerprintRecord[];
  activeMealSlot?: MealSlotName;
  onUserIdentified: (employee: Employee, fingerName: string) => void;
  onError?: (message: string) => void;
}

type HUDScanState = 'INITIALIZING' | 'DISCONNECTED' | 'CONNECTED' | 'SCANNING' | 'TRY_AGAIN' | 'SUCCESS';

export const FingerprintScannerHUD: React.FC<FingerprintScannerHUDProps> = ({
  employees,
  activeMealSlot = 'Lunch',
  onUserIdentified,
  onError,
}) => {
  const [hwStatus, setHwStatus] = useState<FingerprintHardwareStatus>({
    connected: false,
    deviceName: '',
    serialNumber: '',
    firmwareVersion: '',
    sdkInitialized: false,
    sensorCount: 0,
  });
  const [scanState, setScanState] = useState<HUDScanState>('INITIALIZING');
  const [statusMessage, setStatusMessage] = useState<string>('Initializing...');
  const [detailError, setDetailError] = useState<string>('');
  const [qualityScore, setQualityScore] = useState<number | null>(null);
  const [realCaptureBitmap, setRealCaptureBitmap] = useState<string>('');

  const isBusyRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const employeesRef = useRef(employees);
  employeesRef.current = employees;
  const activeMealSlotRef = useRef<MealSlotName>(activeMealSlot);
  activeMealSlotRef.current = activeMealSlot;

  const onUserIdentifiedRef = useRef(onUserIdentified);
  onUserIdentifiedRef.current = onUserIdentified;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const checkHardwareStatus = useCallback(async (showInit = false) => {
    if (showInit && isMountedRef.current) {
      setScanState('INITIALIZING');
      setStatusMessage('Initializing...');
      setDetailError('');
    }
    try {
      const st = await apiClient.getFingerprintStatus();
      if (!isMountedRef.current) return st;
      setHwStatus(st);
      if (st.connected && st.sdkInitialized) {
        if (!isBusyRef.current) {
          setScanState((prev) => (prev === 'SUCCESS' || prev === 'TRY_AGAIN' ? prev : 'CONNECTED'));
          setStatusMessage((prev) => (prev === 'Initializing...' || prev === 'Sensor Disconnected' ? 'Place your finger' : prev));
          setDetailError('');
        }
      } else {
        setScanState('DISCONNECTED');
        setStatusMessage('Sensor Disconnected');
        setDetailError('');
      }
      return st;
    } catch {
      if (!isMountedRef.current) return null;
      setScanState('DISCONNECTED');
      setStatusMessage('Sensor Disconnected');
      setDetailError('');
      return null;
    }
  }, []);

  const handleConnectScanner = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setScanState('INITIALIZING');
    setStatusMessage('Initializing...');
    setDetailError('');
    soundEngine.playSelectSound();

    const res = await apiClient.connectFingerprintScanner(0);
    if (!isMountedRef.current) return;
    setHwStatus(res);

    if (res.connected && res.sdkInitialized) {
      setScanState('CONNECTED');
      setStatusMessage('Place your finger');
      setDetailError('');
    } else {
      soundEngine.playWarningBuzzer();
      setScanState('DISCONNECTED');
      setStatusMessage('Sensor Disconnected');
      setDetailError(res.errorMessage || '');
      if (onErrorRef.current) onErrorRef.current(res.errorMessage || 'Sensor Disconnected');
    }
  };

  const runLiveScan = useCallback(async (isAutoLoop = false) => {
    if (isBusyRef.current || !isMountedRef.current) return;
    isBusyRef.current = true;

    if (!isAutoLoop) {
      setRealCaptureBitmap('');
      setQualityScore(null);
      setDetailError('');
      setScanState('SCANNING');
      setStatusMessage('Place your finger');
      soundEngine.playScannerBeep();
    }

    try {
      // Only check hardware status explicitly on manual tap (auto-loop already knows it's connected)
      if (!isAutoLoop) {
        const st = await apiClient.getFingerprintStatus();
        if (!isMountedRef.current) return;
        setHwStatus(st);

        if (!st.connected || !st.sdkInitialized) {
          setScanState('DISCONNECTED');
          setStatusMessage('Sensor Disconnected');
          setDetailError('');
          soundEngine.playWarningBuzzer();
          if (onErrorRef.current) onErrorRef.current('Sensor Disconnected');
          return;
        }
      }

      const cap = await apiClient.captureFingerprintSample(isAutoLoop ? 6000 : 10000, 45);
      if (!isMountedRef.current) return;

      if (!cap.success || !cap.captureId) {
        const isConnLoss = cap.errorCode === -10 || cap.errorCode === -23 || cap.errorCode === -3 || cap.connected === false;
        if (isConnLoss) {
          setHwStatus((prev) => ({ ...prev, connected: false, sdkInitialized: false }));
          setScanState('DISCONNECTED');
          setStatusMessage('Sensor Disconnected');
          setDetailError('');
          if (!isAutoLoop) soundEngine.playWarningBuzzer();
          return;
        }

        // Silent idle timeout during automatic standby wait (-28 / -18 cancelled)
        if ((cap.errorCode === -28 || cap.errorCode === -18) && isAutoLoop) {
          setScanState('CONNECTED');
          setStatusMessage('Place your finger');
          setDetailError('');
          return;
        }

        setScanState('TRY_AGAIN');
        setStatusMessage('Try again');
        setDetailError(cap.errorMessage || '');
        if (cap.quality) setQualityScore(cap.quality);
        soundEngine.playWarningBuzzer();
        if (onErrorRef.current) onErrorRef.current(cap.errorMessage || 'Capture failed');
        setTimeout(() => {
          if (isMountedRef.current) {
            setScanState('CONNECTED');
            setStatusMessage('Place your finger');
            setDetailError('');
            setQualityScore(null);
            setRealCaptureBitmap('');
          }
        }, 2200);
        return;
      }

      setScanState('SCANNING');
      if (cap.bitmapData) {
        setRealCaptureBitmap(cap.bitmapData);
      }
      if (cap.quality) {
        setQualityScore(cap.quality);
      }

      const scanRes = await apiClient.scanMealWithFingerprint({
        mealType: activeMealSlotRef.current,
        captureId: cap.captureId,
        autoCreateOrder: false,
      });
      if (!isMountedRef.current) return;

      if (scanRes.status === 'DISCONNECTED') {
        setScanState('DISCONNECTED');
        setStatusMessage('Sensor Disconnected');
        setDetailError('');
        soundEngine.playWarningBuzzer();
        if (onErrorRef.current) onErrorRef.current('Sensor Disconnected');
        return;
      }

      if (scanRes.status === 'NOT_RECOGNIZED') {
        setScanState('TRY_AGAIN');
        setStatusMessage('Fingerprint Not Recognized');
        setDetailError('');
        soundEngine.playWarningBuzzer();
        if (onErrorRef.current) onErrorRef.current('Fingerprint Not Recognized');
        setTimeout(() => {
          if (isMountedRef.current) {
            setScanState('CONNECTED');
            setStatusMessage('Place your finger');
            setRealCaptureBitmap('');
            setQualityScore(null);
          }
        }, 2200);
        return;
      }

      if (scanRes.status === 'ALREADY_COLLECTED') {
        if (activeMealSlot === 'Lunch' && scanRes.employee) {
          setScanState('CONNECTED');
          setStatusMessage('Verified');
          setDetailError(`${scanRes.employee.name} (${scanRes.employee.id})`);
          soundEngine.playVerificationChime();
          onUserIdentifiedRef.current(scanRes.employee, scanRes.matchedFinger || 'Right Index');
          return;
        }
        setScanState('TRY_AGAIN');
        setStatusMessage('Meal Already Collected');
        setDetailError(
          scanRes.employee
            ? `${scanRes.employee.name} (${scanRes.employee.id})`
            : ''
        );
        soundEngine.playWarningBuzzer();
        if (onErrorRef.current) onErrorRef.current('Meal Already Collected');
        setTimeout(() => {
          if (isMountedRef.current) {
            setScanState('CONNECTED');
            setStatusMessage('Place your finger');
            setDetailError('');
            setRealCaptureBitmap('');
            setQualityScore(null);
          }
        }, 2500);
        return;
      }

      if (scanRes.status === 'NOT_ELIGIBLE') {
        setScanState('TRY_AGAIN');
        setStatusMessage('Meal Not Eligible');
        setDetailError(scanRes.message || '');
        soundEngine.playWarningBuzzer();
        if (onErrorRef.current) onErrorRef.current(scanRes.message || 'Worker is not eligible for meals');
        setTimeout(() => {
          if (isMountedRef.current) {
            setScanState('CONNECTED');
            setStatusMessage('Place your finger');
            setDetailError('');
            setRealCaptureBitmap('');
            setQualityScore(null);
          }
        }, 2500);
        return;
      }

      if (scanRes.verified && scanRes.employee) {
        const currentEmployees =
          employeesRef.current && employeesRef.current.length > 0
            ? employeesRef.current
            : canteenService.getEmployees();
        const fullEmp =
          currentEmployees.find(
            (emp) => String(emp.id).trim().toUpperCase() === String(scanRes.employee?.id).trim().toUpperCase()
          ) || (scanRes.employee as Employee);

        setScanState('SUCCESS');
        setStatusMessage(`Verified: ${fullEmp.name}`);
        setDetailError('');
        soundEngine.playVerificationChime();

        setTimeout(() => {
          if (isMountedRef.current) {
            onUserIdentifiedRef.current(fullEmp, 'Fingerprint');
          }
        }, 200);
      }
    } finally {
      isBusyRef.current = false;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    // Check hardware status ONCE when page opens/refreshes (no repeated polling)
    checkHardwareStatus(true);

    return () => {
      isMountedRef.current = false;
      apiClient.cancelFingerprintCapture();
    };
  }, [checkHardwareStatus]);

  // Continuous kiosk finger-listen loop whenever connected and ready
  useEffect(() => {
    if (!hwStatus.connected || !hwStatus.sdkInitialized) return;
    let active = true;

    const loop = async () => {
      while (active && isMountedRef.current) {
        if (!isBusyRef.current && scanState === 'CONNECTED') {
          await runLiveScan(true);
        }
        await new Promise((r) => setTimeout(r, 900));
      }
    };

    loop();
    return () => {
      active = false;
    };
  }, [hwStatus.connected, hwStatus.sdkInitialized, scanState, runLiveScan]);

  return (
    <div className="w-full flex flex-col items-center justify-center p-3 sm:p-5 select-none space-y-3">
      {/* Central Fingerprint Dock */}
      <div
        onClick={() => runLiveScan(false)}
        role="button"
        tabIndex={0}
        className="relative flex flex-col items-center justify-center my-2 cursor-pointer group"
      >
        <div
          className={`relative w-52 h-52 sm:w-64 sm:h-64 rounded-full flex items-center justify-center transition-all duration-200 shadow-lg overflow-hidden ${
            scanState === 'DISCONNECTED'
              ? 'ring-4 ring-rose-300 bg-rose-50/70 text-rose-500'
              : scanState === 'INITIALIZING'
              ? 'ring-4 ring-amber-300 bg-amber-50/70 text-amber-600'
              : scanState === 'SCANNING'
              ? 'ring-8 ring-blue-500/40 bg-blue-50 text-blue-600 shadow-blue-500/20'
              : scanState === 'TRY_AGAIN'
              ? 'ring-8 ring-rose-400/50 bg-rose-50 text-rose-600 animate-shake'
              : scanState === 'SUCCESS'
              ? 'ring-8 ring-emerald-500 bg-emerald-100 text-emerald-700 shadow-emerald-500/30'
              : 'ring-6 ring-emerald-400/50 bg-gradient-to-b from-white to-slate-50 text-emerald-600 group-hover:scale-102'
          }`}
        >
          {realCaptureBitmap ? (
            <img
              src={realCaptureBitmap}
              alt="Captured Fingerprint"
              className="w-28 h-36 object-contain rounded-xl border border-slate-200 bg-white shadow-sm"
            />
          ) : scanState === 'DISCONNECTED' ? (
            <Power className="w-16 h-16 text-rose-500" />
          ) : scanState === 'SUCCESS' ? (
            <CheckCircle2 className="w-20 h-20 text-emerald-600" />
          ) : scanState === 'TRY_AGAIN' ? (
            <AlertCircle className="w-20 h-20 text-rose-500" />
          ) : (
            <FingerprintIcon
              className={`w-24 h-24 ${
                scanState === 'SCANNING'
                  ? 'text-blue-600'
                  : scanState === 'INITIALIZING'
                  ? 'text-amber-600'
                  : 'text-emerald-600'
              }`}
            />
          )}
        </div>

        {qualityScore !== null && (
          <div className="absolute -bottom-2 px-3 py-0.5 rounded-full border shadow-sm flex items-center gap-1 text-xs font-mono font-bold bg-white text-slate-800 border-slate-200">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Quality: {qualityScore}%</span>
          </div>
        )}
      </div>

      {/* Primary Instruction / Status Text & Connect Sensor Button */}
      <div className="text-center space-y-2.5 max-w-md flex flex-col items-center">
        <h3
          className={`text-base sm:text-lg font-extrabold ${
            scanState === 'DISCONNECTED' || scanState === 'TRY_AGAIN'
              ? 'text-rose-600'
              : scanState === 'SCANNING'
              ? 'text-blue-700'
              : scanState === 'INITIALIZING'
              ? 'text-amber-700'
              : scanState === 'SUCCESS'
              ? 'text-emerald-700'
              : 'text-slate-900'
          }`}
        >
          {statusMessage}
        </h3>
        {detailError && (
          <p className="text-xs font-mono text-rose-600">{detailError}</p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {hwStatus.connected && hwStatus.sdkInitialized ? (
            <>
              <span className="px-3.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-300 text-xs font-bold flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>Sensor Connected</span>
              </span>
              <button
                type="button"
                onClick={handleConnectScanner}
                className="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <PlugZap className="w-3.5 h-3.5 text-emerald-600" />
                <span>Reconnect</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleConnectScanner}
              className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span>Connect Sensor</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};