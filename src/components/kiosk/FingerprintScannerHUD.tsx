import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { Employee, FingerprintRecord } from '../../types';
import { biometricService } from '../../services/biometricService';
import { soundEngine } from '../../services/soundEngine';
import { canteenService } from '../../services/canteenService';
import {
  Fingerprint as FingerprintIcon,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Power,
} from 'lucide-react';

interface FingerprintScannerHUDProps {
  employees: Employee[];
  fingerprints: FingerprintRecord[];
  onUserIdentified: (employee: Employee, fingerName: string) => void;
  onError?: (message: string) => void;
}

type HUDScanState = 'OFF' | 'READY' | 'TRY_AGAIN' | 'SUCCESS';

export const FingerprintScannerHUD: React.FC<FingerprintScannerHUDProps> = ({
  employees,
  fingerprints,
  onUserIdentified,
  onError,
}) => {
  // Scanning is active for 20 seconds when opened, then turns OFF
  const [isScanningActive, setIsScanningActive] = useState<boolean>(true);
  const [scanState, setScanState] = useState<HUDScanState>('READY');
  const [statusMessage, setStatusMessage] = useState<string>('Place your finger');
  const [isDeviceOnline, setIsDeviceOnline] = useState<boolean>(false);
  const [qualityScore, setQualityScore] = useState<number | null>(null);

  const isBusyRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const activeTimerRef = useRef<any>(null);
  const isScanningActiveRef = useRef<boolean>(true);
  const timeLeftRef = useRef<number>(20);

  const employeesRef = useRef(employees);
  employeesRef.current = employees;
  const fingerprintsRef = useRef(fingerprints);
  fingerprintsRef.current = fingerprints;

  const onUserIdentifiedRef = useRef(onUserIdentified);
  onUserIdentifiedRef.current = onUserIdentified;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // 1. 20-second active window countdown
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isScanningActive) {
      if (activeTimerRef.current) clearInterval(activeTimerRef.current);
      return;
    }

    activeTimerRef.current = setInterval(() => {
      const next = timeLeftRef.current - 1;
      timeLeftRef.current = next;
      if (next <= 0) {
        // 20 seconds elapsed: turn off scanning smoothly
        timeLeftRef.current = 0;
        setIsScanningActive(false);
        isScanningActiveRef.current = false;
        setScanState('OFF');
        setStatusMessage('Turn on scanning');
        setQualityScore(null);
      }
    }, 1000);

    return () => {
      if (activeTimerRef.current) clearInterval(activeTimerRef.current);
    };
  }, [isScanningActive]);

  // 2. Universal Hardware Capture & Identification Routine (ZKTeco Live20M / RD / SDK)
  const runCaptureCycle = useCallback(async () => {
    if (isBusyRef.current || !isMountedRef.current || !isScanningActiveRef.current) return;
    isBusyRef.current = true;

    try {
      const activeDev = await biometricService.checkDevice(true);
      if (!isMountedRef.current) {
        isBusyRef.current = false;
        return;
      }
      setIsDeviceOnline(Boolean(activeDev.isConnected));

      // 10-second capture window on active biometric hardware
      const captureTimeout = Math.min(10, Math.max(5, timeLeftRef.current));
      const captureResult = await biometricService.captureFingerprint(30, captureTimeout);

      if (!isMountedRef.current) {
        isBusyRef.current = false;
        return;
      }

      if (captureResult.success) {
        setIsDeviceOnline(true);
      } else if (
        captureResult.errorCode === -10 ||
        /not detected|not found|disconnected/i.test(captureResult.errorDescription || '')
      ) {
        setIsDeviceOnline(false);
      }

      // Condition: No finger touched / timed out / cancelled
      // KEEP UI STEADY - Give 1 second hardware cooldown before next listen so sensor light resets
      if (!captureResult.success || !captureResult.template) {
        isBusyRef.current = false;

        // If the 20-second window elapsed, turn off
        if (timeLeftRef.current <= 1 || !isScanningActiveRef.current) {
          setIsScanningActive(false);
          isScanningActiveRef.current = false;
          setScanState('OFF');
          setStatusMessage('Turn on scanning');
          setQualityScore(null);
          return;
        }

        // Window still running: wait 1000ms cooldown so USB/UART driver releases before next capture
        setTimeout(() => {
          if (isMountedRef.current && isScanningActiveRef.current && timeLeftRef.current > 1) {
            runCaptureCycle();
          }
        }, 1000);
        return;
      }

      // Hardware physically received a touch!
      const q = captureResult.quality || 0;
      setQualityScore(q);

      // Live Finger Detection check for modules like ZKTeco Live20M
      if (captureResult.livenessPassed === false) {
        setScanState('TRY_AGAIN');
        setStatusMessage('Try again');
        soundEngine.playWarningBuzzer();
        if (onErrorRef.current) onErrorRef.current('Liveness verification failed. Place live finger.');
        isBusyRef.current = false;
        return;
      }

      // Condition 1: Low quality (< 30%) on physical touch -> Show "Try again"
      if (q > 0 && q < 30) {
        setScanState('TRY_AGAIN');
        setStatusMessage('Try again');
        setQualityScore(q);
        soundEngine.playWarningBuzzer();
        if (onErrorRef.current) onErrorRef.current(`Quality too low (${q}%). Try again.`);
        isBusyRef.current = false;
        return;
      }

      // Condition 2: True Biometric match against enrolled workers
      const currentFingerprints =
        fingerprintsRef.current && fingerprintsRef.current.length > 0
          ? fingerprintsRef.current
          : canteenService.getFingerprints();
      const currentEmployees =
        employeesRef.current && employeesRef.current.length > 0
          ? employeesRef.current
          : canteenService.getEmployees();

      const matchResult = await biometricService.identifyEmployee(
        captureResult.template,
        currentFingerprints,
        captureResult.adapterType
      );

      if (matchResult.matchedRecord) {
        const matchedEmp = currentEmployees.find(
          (e) =>
            String(e.id).trim().toUpperCase() ===
            String(matchResult.matchedRecord?.employeeId).trim().toUpperCase()
        );

        if (matchedEmp) {
          setScanState('SUCCESS');
          soundEngine.playVerificationChime();
          const fingerLabel = matchResult.matchedFinger || 'Touch ID';
          setStatusMessage(`Verified: ${matchedEmp.name}`);
          setQualityScore(q);

          setTimeout(() => {
            if (isMountedRef.current) {
              onUserIdentifiedRef.current(matchedEmp, fingerLabel);
              isBusyRef.current = false;
            }
          }, 650);
          return;
        }
      }

      // Condition 3: Success received from hardware, but touch is NOT matched to any enrolled person
      setScanState('TRY_AGAIN');
      setStatusMessage('Try again');
      setQualityScore(q);
      soundEngine.playWarningBuzzer();
      if (onErrorRef.current) onErrorRef.current('Try again');
      isBusyRef.current = false;
    } catch {
      if (!isMountedRef.current) return;
      isBusyRef.current = false;
      setIsDeviceOnline(false);

      if (timeLeftRef.current <= 1 || !isScanningActiveRef.current) {
        setIsScanningActive(false);
        isScanningActiveRef.current = false;
        setScanState('OFF');
        setStatusMessage('Turn on scanning');
        setQualityScore(null);
        return;
      }

      setTimeout(() => {
        if (isMountedRef.current && isScanningActiveRef.current && timeLeftRef.current > 1) {
          runCaptureCycle();
        }
      }, 1000);
    }
  }, []);

  // 3. Check device status and start scanning on initial mount after sensor settles
  useEffect(() => {
    biometricService
      .checkDevice(true)
      .then((dev) => {
        if (isMountedRef.current) setIsDeviceOnline(Boolean(dev.isConnected));
      })
      .catch(() => {
        if (isMountedRef.current) setIsDeviceOnline(false);
      });

    const initTimer = setTimeout(() => {
      runCaptureCycle();
    }, 500);

    // Keep Online/Offline status updated when idle
    const statusPoll = setInterval(() => {
      if (!isBusyRef.current && isMountedRef.current) {
        biometricService
          .checkDevice(true)
          .then((dev) => {
            if (isMountedRef.current) setIsDeviceOnline(Boolean(dev.isConnected));
          })
          .catch(() => {
            if (isMountedRef.current) setIsDeviceOnline(false);
          });
      }
    }, 5000);

    return () => {
      clearTimeout(initTimer);
      clearInterval(statusPoll);
    };
  }, [runCaptureCycle]);

  // 4. Tap the whole scanning area to activate scanning
  const handleTapScanning = () => {
    timeLeftRef.current = 20;
    setIsScanningActive(true);
    isScanningActiveRef.current = true;
    setQualityScore(null);
    setScanState('READY');
    setStatusMessage('Place your finger');
    soundEngine.playSelectSound();

    // If sensor was already in capture, give it 300ms to settle then start clean capture
    if (!isBusyRef.current) {
      setTimeout(() => {
        runCaptureCycle();
      }, 200);
    }
  };

  return (
    <div
      onClick={handleTapScanning}
      role="button"
      tabIndex={0}
      title="Tap to activate scanning"
      className="w-full flex flex-col items-center justify-center p-4 sm:p-6 select-none cursor-pointer group transition-all duration-200 focus:outline-none"
    >
      {/* Central Circular Biometric Dock */}
      <div className="relative flex flex-col items-center justify-center my-3">
        <div
          className={`relative w-48 h-48 sm:w-56 sm:h-56 rounded-full flex items-center justify-center transition-all duration-300 shadow-lg ${
            scanState === 'OFF'
              ? 'ring-4 ring-slate-300 bg-slate-100/90 text-slate-400 group-hover:ring-emerald-400/60 group-hover:scale-102'
              : scanState === 'TRY_AGAIN'
              ? 'ring-8 ring-rose-400/50 bg-rose-50 shadow-rose-500/20 shadow-xl animate-shake'
              : scanState === 'SUCCESS'
              ? 'ring-8 ring-emerald-500 bg-emerald-100 shadow-emerald-500/30 shadow-2xl scale-105'
              : 'ring-6 ring-emerald-400/40 bg-gradient-to-b from-white to-slate-50 group-hover:scale-102 shadow-emerald-500/10'
          }`}
        >
          {/* Animated Scan Line (when ready and waiting for touch) */}
          {scanState === 'READY' && (
            <div className="absolute inset-0 rounded-full overflow-hidden pointer-events-none">
              <div className="w-full h-1 bg-gradient-to-r from-transparent via-emerald-500 to-transparent animate-scanline" />
            </div>
          )}

          {/* Central Icon */}
          <div className="flex flex-col items-center justify-center">
            {scanState === 'OFF' ? (
              <div className="flex flex-col items-center gap-1.5 text-slate-400 group-hover:text-emerald-600 transition-colors">
                <Power className="w-16 h-16 sm:w-20 sm:h-20 animate-pulse" />
              </div>
            ) : scanState === 'SUCCESS' ? (
              <CheckCircle2 className="w-20 h-20 text-emerald-600 animate-in zoom-in-75 duration-200" />
            ) : scanState === 'TRY_AGAIN' ? (
              <AlertCircle className="w-20 h-20 text-rose-500 animate-in zoom-in-75 duration-200" />
            ) : (
              <FingerprintIcon
                className="w-24 h-24 sm:w-28 sm:h-28 text-emerald-600 transition-transform duration-300 group-hover:scale-105"
              />
            )}
          </div>
        </div>

        {/* Quality Percent Badge - Only show when a scan finishes */}
        {qualityScore !== null && (scanState === 'SUCCESS' || scanState === 'TRY_AGAIN') && (
          <div
            className={`absolute -bottom-3 px-3 py-1 rounded-full border shadow-sm flex items-center gap-1.5 text-xs font-mono font-bold transition-all ${
              scanState === 'SUCCESS'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                : qualityScore < 30
                ? 'bg-rose-50 text-rose-700 border-rose-300 animate-pulse'
                : 'bg-amber-50 text-amber-800 border-amber-300'
            }`}
          >
            <ShieldCheck
              className={`w-3.5 h-3.5 ${
                scanState === 'SUCCESS'
                  ? 'text-emerald-600'
                  : qualityScore < 30
                  ? 'text-rose-600'
                  : 'text-amber-600'
              }`}
            />
            <span>Quality: {qualityScore}%</span>
          </div>
        )}
      </div>

      {/* Dynamic Status Feedback */}
      <div className="mt-5 text-center flex flex-col items-center">
        <h3
          className={`text-lg sm:text-xl font-bold transition-colors ${
            scanState === 'OFF'
              ? 'text-slate-600 group-hover:text-emerald-700'
              : scanState === 'SUCCESS'
              ? 'text-emerald-700 font-extrabold'
              : scanState === 'TRY_AGAIN'
              ? 'text-rose-600'
              : 'text-slate-800'
          }`}
        >
          {statusMessage}
        </h3>

        {/* Online / Offline Device Status Only */}
        <div
          className={`inline-flex items-center gap-1.5 mt-2 px-3 py-1 rounded-full text-xs font-mono font-bold border shadow-2xs ${
            isDeviceOnline
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-rose-50 text-rose-700 border-rose-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              isDeviceOnline ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
            }`}
          />
          <span>{isDeviceOnline ? 'Online' : 'Offline'}</span>
        </div>
      </div>
    </div>
  );
};

export default FingerprintScannerHUD;
