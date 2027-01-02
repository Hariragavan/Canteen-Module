import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Order, VerificationResult } from '../../types';
import type { ScannerDiagnosticInfo } from '../../hooks/useBarcodeScanner';
import { canteenService, formatTokenNumber } from '../../services/canteenService';
import { apiClient, getApiBaseUrl } from '../../services/apiClient';
import { soundEngine } from '../../services/soundEngine';
import { startCameraWithFacingMode } from '../../services/faceMatcherService';
import jsQR from 'jsqr';
import confetti from 'canvas-confetti';
import {
  CheckCircle2,
  AlertOctagon,
  HelpCircle,
  Scan,
  ArrowRight,
  ArrowLeft,
  Clock,
  Utensils,
  Camera,
  CameraOff,
  SwitchCamera,
  RotateCcw,
  Printer,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  X,
} from 'lucide-react';

interface StaffScannerViewProps {
  initialTokenToScan?: string | null;
  scannedBarcode?: { code: string; timestamp: number } | null;
  onClearInitialToken?: () => void;
  onBackToAdmin: () => void;
  scannerDiagnostic?: ScannerDiagnosticInfo;
}

export const StaffScannerView: React.FC<StaffScannerViewProps> = ({
  initialTokenToScan,
  scannedBarcode,
  onClearInitialToken,
  onBackToAdmin,
  scannerDiagnostic,
}) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [verificationResult, setVerificationResult] = useState<VerificationResult>({
    type: 'IDLE',
  });
  const [manualInput, setManualInput] = useState<string>('');

  // Camera QR Scanner states
  const [isCameraActive, setIsCameraActive] = useState<boolean>(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [lastScannedQr, setLastScannedQr] = useState<string | null>(null);
  const [isCapturingFrame, setIsCapturingFrame] = useState<boolean>(false);

  // Header quick controls
  const [isPrinterDetailsOpen, setIsPrinterDetailsOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(document.fullscreenElement));
  const [isAudioOn, setIsAudioOn] = useState<boolean>(soundEngine.isAudioEnabled());

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const lastScanTimestampRef = useRef<number>(0);
  const lastVerifiedTimeRef = useRef<number>(0);
  const lastHandledScanTimestampRef = useRef<number>(0);

  // Load orders and subscribe to real-time events
  const [isLoadingOrders, setIsLoadingOrders] = useState<boolean>(true);
  const loadOrders = useCallback(() => {
    setOrders(canteenService.getOrders());
  }, []);

  useEffect(() => {
    let mounted = true;
    const quickRefresh = async () => {
      try {
        await canteenService.syncOrdersToday();
      } catch (e) {
        console.warn('Counter initial sync warning:', e);
      } finally {
        if (mounted) {
          loadOrders();
          setIsLoadingOrders(false);
        }
      }
    };
    // Immediate quick refresh when Counter View is opened
    quickRefresh();

    // Auto-refresh every 5 minutes ONLY during active hours (8:00 AM - 8:00 PM) and visible tab
    const activeHoursTimer = window.setInterval(() => {
      const hour = new Date().getHours();
      if (document.visibilityState === 'visible' && hour >= 8 && hour < 20) {
        quickRefresh();
      }
    }, 5 * 60 * 1000);

    const unsubscribe = apiClient.subscribe(() => {
      loadOrders();
    });
    return () => {
      mounted = false;
      window.clearInterval(activeHoursTimer);
      unsubscribe();
    };
  }, [loadOrders]);

  // Track fullscreen changes
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const handleToggleAudio = () => {
    const active = soundEngine.toggleMute();
    setIsAudioOn(active);
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch((err) => {
        console.warn('Fullscreen request failed:', err);
      });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  };

  // Execute verification core logic
  const handleVerify = useCallback(async (query: string) => {
    const result = await canteenService.verifyAndServe(query);
    setVerificationResult(result);

    if (result.type === 'SUCCESS') {
      soundEngine.playVerificationChime();
      // Confetti celebration burst
      try {
        confetti({
          particleCount: 65,
          spread: 70,
          origin: { y: 0.6 },
          colors: ['#059669', '#10b981', '#34d399', '#f59e0b'],
        });
      } catch (e) {
        console.warn('Confetti unavailable:', e);
      }
    } else if (result.type === 'DUPLICATE_CLAIM' || result.type === 'INVALID_TOKEN') {
      soundEngine.playWarningBuzzer();
    }

    loadOrders();
  }, [loadOrders]);

  // Poll ESP32 QR reader ingest endpoint for automatic counter verification
  const lastEsp32ScanAtRef = useRef<number>(Date.now());
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${getApiBaseUrl()}/qr/latest?since=${lastEsp32ScanAtRef.current}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data?.hasNew && data?.scan?.qrCode) {
          const qrCode = String(data.scan.qrCode).trim();
          lastEsp32ScanAtRef.current = data.scan.receivedAt || Date.now();
          if (qrCode && qrCode !== '0') {
            handleVerify(qrCode);
          }
        }
      } catch {
        // Ignore transient network errors while polling
      }
    }, 60000);
    return () => clearInterval(timer);
  }, [handleVerify]);

  // Global Hardware 2D Barcode Gun scan response
  useEffect(() => {
    if (scannedBarcode && scannedBarcode.timestamp !== lastHandledScanTimestampRef.current) {
      lastHandledScanTimestampRef.current = scannedBarcode.timestamp;
      handleVerify(scannedBarcode.code);
    }
  }, [scannedBarcode, handleVerify]);

  // If navigated from Kiosk with a token to scan immediately
  useEffect(() => {
    if (initialTokenToScan) {
      handleVerify(initialTokenToScan);
      if (onClearInitialToken) {
        onClearInitialToken();
      }
    }
  }, [initialTokenToScan, handleVerify, onClearInitialToken]);

  // Reset & cancel order (when printer encounters an issue / jams)
  const handleResetToken = useCallback(async (e: React.MouseEvent, ord: Order) => {
    e.stopPropagation();
    const confirmed = window.confirm(
      `Cancel & Reset Token #${formatTokenNumber(ord.token)} (${ord.name} - ${ord.meal})?\n\nThis will permanently delete this saved token log (e.g. if the printer had a problem or jammed).`
    );
    if (!confirmed) return;

    await canteenService.resetOrder(ord.orderUuid);
    soundEngine.playSelectSound();
    setVerificationResult((prev) =>
      prev.order?.orderUuid === ord.orderUuid ? { type: 'IDLE' } : prev
    );
    loadOrders();
  }, [loadOrders]);

  // Start webcam with selected facing mode (front or rear camera)
  const startCamera = async (mode: 'user' | 'environment' = facingMode) => {
    try {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
      if (videoRef.current && videoRef.current.srcObject) {
        const stream = videoRef.current.srcObject as MediaStream;
        stream.getTracks().forEach((track) => track.stop());
        videoRef.current.srcObject = null;
      }

      await new Promise((resolve) => setTimeout(resolve, 200));
      if (!videoRef.current) return;

      const result = await startCameraWithFacingMode(videoRef.current, mode);
      mediaStreamRef.current = result.stream;
      setIsCameraActive(true);
      setFacingMode(result.actualFacingMode);
    } catch (err) {
      console.warn('QR camera start error:', err);
      setIsCameraActive(false);
    }
  };

  const stopCamera = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  };

  const toggleFacingMode = async () => {
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextMode);
    if (isCameraActive) {
      await startCamera(nextMode);
    }
  };

  // Sync stream to video element
  useEffect(() => {
    if (isCameraActive && videoRef.current && mediaStreamRef.current) {
      if (videoRef.current.srcObject !== mediaStreamRef.current) {
        videoRef.current.srcObject = mediaStreamRef.current;
        videoRef.current.setAttribute('playsinline', 'true');
        videoRef.current.muted = true;
        videoRef.current.play().catch(() => { });
      }
    }
  }, [isCameraActive]);

  // Start camera on mount for immediate scanning
  useEffect(() => {
    startCamera(facingMode);
    return () => stopCamera();
  }, []);

  // Continuous real-time frame scan with jsQR
  useEffect(() => {
    let animId: number;
    let isActive = true;

    const scanFrame = () => {
      if (!isActive) return;

      const video = videoRef.current;
      if (
        isCameraActive &&
        video &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        const now = Date.now();
        // Scan every 110ms for fast QR recognition
        if (now - lastScanTimestampRef.current > 110) {
          lastScanTimestampRef.current = now;

          const canvas = canvasRef.current || document.createElement('canvas');
          const width = 360;
          const height = Math.round((video.videoHeight / video.videoWidth) * 360);
          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, width, height);
            const imageData = ctx.getImageData(0, 0, width, height);
            const qrCode = jsQR(imageData.data, imageData.width, imageData.height, {
              inversionAttempts: 'dontInvert',
            });

            if (qrCode && qrCode.data) {
              const scannedText = qrCode.data.trim();
              if (scannedText) {
                const timeSinceLastVerify = now - lastVerifiedTimeRef.current;
                if (scannedText !== lastScannedQr || timeSinceLastVerify > 2500) {
                  lastVerifiedTimeRef.current = now;
                  setLastScannedQr(scannedText);
                  soundEngine.playScannerBeep();
                  handleVerify(scannedText);
                }
              }
            }
          }
        }
      }

      animId = requestAnimationFrame(scanFrame);
    };

    if (isCameraActive) {
      animId = requestAnimationFrame(scanFrame);
    }

    return () => {
      isActive = false;
      cancelAnimationFrame(animId);
    };
  }, [isCameraActive, handleVerify, lastScannedQr]);

  // Manual snap & scan button
  const handleManualCaptureScan = () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;
    setIsCapturingFrame(true);

    const canvas = canvasRef.current || document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const qrCode = jsQR(imageData.data, imageData.width, imageData.height);
      if (qrCode && qrCode.data) {
        soundEngine.playScannerBeep();
        setLastScannedQr(qrCode.data);
        handleVerify(qrCode.data);
      } else {
        soundEngine.playWarningBuzzer();
      }
    }
    setTimeout(() => setIsCapturingFrame(false), 250);
  };

  // Manual Form Submission fallback
  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    handleVerify(manualInput.trim());
    setManualInput('');
  };

  const unclaimedOrders = orders.filter((o) => o.status === 'PRINTED');

  if (isLoadingOrders) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 p-6">
        <div className="w-10 h-10 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin" />
        <p className="text-sm font-bold text-slate-700">Loading Counter Data...</p>
      </div>
    );
  }
  const recentDispensed = orders.filter((o) => o.status === 'SERVED').slice(0, 20);

  return (
    <div className="w-full flex flex-col min-h-screen bg-slate-50 select-none">

      {/* 1. DEDICATED TOP HEADER BAR: Back Button, Printer Details, Sound on Left; Fullscreen on Right */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-3">

          {/* Top Left: Back Button, Suvayum Logo, Printer Details, Sound */}
          <div className="flex items-center space-x-2 sm:space-x-3 flex-wrap">
            <img
              src={`${import.meta.env.BASE_URL}suvayum-logo.png?v=2`}
              alt="Suvayum"
              className="h-12 sm:h-14 w-auto object-contain mr-2"
            />
            {/* Back Button to Admin Portal Page */}
            <button
              type="button"
              id="btnBackToAdmin"
              onClick={onBackToAdmin}
              className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs border border-slate-300 transition-all active:scale-95 cursor-pointer shadow-2xs group"
              title="Return back to Admin Portal"
            >
              <ArrowLeft className="w-4 h-4 text-slate-600 group-hover:-translate-x-0.5 transition-transform" />
              <span>Admin Portal</span>
            </button>

            {/* Printer Details Badge & Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsPrinterDetailsOpen((prev) => !prev)}
                className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200 text-xs text-emerald-900 shadow-2xs transition-colors cursor-pointer group"
                title="Click to view 80mm Printer Hardware Details"
              >
                <div className="p-1 rounded-md bg-emerald-100 text-emerald-700 group-hover:bg-emerald-200 transition-colors">
                  <Printer className="w-3.5 h-3.5" />
                </div>
                <div className="flex items-center space-x-1.5">
                  <span className="font-bold text-slate-900 hidden xs:inline">80mm Thermal:</span>
                  <span className="text-emerald-700 font-bold">Online</span>
                  <span className="text-slate-300">•</span>
                  <span className="text-slate-600 font-mono text-[11px]">94% Roll</span>
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse ml-0.5"></span>
                </div>
              </button>

              {/* Printer Details Dropdown Modal/Popover */}
              {isPrinterDetailsOpen && (
                <div className="absolute left-0 mt-2 w-72 bg-white rounded-2xl shadow-xl border border-slate-200 p-3.5 z-50 text-xs animate-in fade-in zoom-in-95">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                    <div className="flex items-center space-x-2">
                      <Printer className="w-4 h-4 text-emerald-600" />
                      <span className="font-bold text-slate-900">80mm Thermal Printer</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsPrinterDetailsOpen(false)}
                      className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="mt-2.5 space-y-2 font-sans">
                    <div className="flex justify-between text-slate-600">
                      <span>Protocol / Mode:</span>
                      <span className="font-mono font-bold text-slate-800">ESC/POS Direct</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Paper Width:</span>
                      <span className="font-mono font-bold text-slate-800">80 mm Continuous</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Paper Roll Level:</span>
                      <span className="font-mono font-bold text-emerald-700">94% (Nominal)</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Auto Guillotine Cutter:</span>
                      <span className="font-mono font-bold text-slate-800">Full-Cut Ready</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Thermal Head Temp:</span>
                      <span className="font-mono font-bold text-emerald-700">34.2 °C</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Hardware Connection:</span>
                      <span className="font-mono font-bold text-slate-800">USB / RAW HID</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Sound Toggle Button */}
            <button
              type="button"
              onClick={handleToggleAudio}
              className={`p-2 rounded-xl border transition-all active:scale-95 cursor-pointer shadow-2xs ${isAudioOn
                ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                : 'bg-slate-100 text-slate-400 border-slate-200 hover:bg-slate-200'
                }`}
              title={isAudioOn ? 'Audio Chime Enabled (Click to Mute)' : 'Audio Chime Muted (Click to Enable)'}
            >
              {isAudioOn ? <Volume2 className="w-4 h-4 text-emerald-600" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            </button>
          </div>

          {/* Top Right: Counter Station Status & Fullscreen Button */}
          <div className="flex items-center space-x-2.5">
            <div className="hidden sm:flex items-center space-x-1.5 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-600 font-mono text-[11px] font-bold">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span>COUNTER #03 ACTIVE</span>
            </div>

            {/* Fullscreen Button */}
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 transition-all active:scale-95 cursor-pointer shadow-2xs"
              title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>

        </div>
      </header>

      {/* 2. MAIN COUNTER CONTENT AREA */}
      <main className="max-w-7xl w-full mx-auto p-3 sm:p-5 flex flex-col gap-5">

        {/* PRIMARY ROW: LEFT SCANNER (Small) & RIGHT TOKEN VERIFIED SECTION */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">

          {/* LEFT: Small Camera Scanner Box (4 cols) */}
          <div className="lg:col-span-4 xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col justify-between gap-3">

            {/* Header */}
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center space-x-2 text-slate-800">
                <Camera className="w-4 h-4 text-emerald-600" />
                <h3 className="font-bold text-xs sm:text-sm text-slate-900">QR Scanner Camera</h3>
              </div>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-bold border ${isCameraActive ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}>
                {isCameraActive ? '● Live' : 'Camera Off'}
              </span>
            </div>

            {/* Compact Camera Viewfinder Box with White Background & Centered Content */}
            <div className="relative w-full h-48 sm:h-52 rounded-2xl overflow-hidden bg-white border-2 border-slate-200 shadow-sm flex items-center justify-center transition-colors">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                onLoadedMetadata={() => videoRef.current?.play().catch(() => { })}
                className={`w-full h-full object-cover transition-opacity duration-300 ${isCameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  } ${facingMode === 'user' ? 'mirror' : ''}`}
              />

              {!isCameraActive ? (
                <div
                  onClick={() => startCamera(facingMode)}
                  className="absolute inset-0 bg-white flex flex-col items-center justify-center p-4 text-center z-10 cursor-pointer group select-none transition-colors hover:bg-slate-50/80"
                >
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 mb-2 shadow-2xs group-hover:scale-105 transition-transform">
                    <Camera className="w-6 h-6" />
                  </div>

                  {/* Centered Text with White Background Badge */}
                  <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-white border border-slate-200 shadow-2xs group-hover:border-emerald-400 group-hover:bg-emerald-50 transition-colors">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    <span className="text-xs sm:text-sm font-bold text-slate-800 group-hover:text-emerald-800 tracking-tight">
                      Tap to turn on camera
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-500 font-medium mt-1 font-sans">
                    கேமராவை இயக்க தொடவும்
                  </p>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      startCamera(facingMode);
                    }}
                    className="mt-2.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-sm shadow-emerald-600/30 flex items-center space-x-1.5 transition-all active:scale-95 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Start Scanner</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Viewfinder Target Framing Box */}
                  <div className="absolute inset-4 border border-dashed border-emerald-400/60 rounded-xl pointer-events-none z-20 flex flex-col justify-between items-center p-1.5">
                    <div className="w-full flex justify-between">
                      <div className="w-3 h-3 border-t-2 border-l-2 border-emerald-400" />
                      <div className="w-3 h-3 border-t-2 border-r-2 border-emerald-400" />
                    </div>
                    {/* Laser Scan Line */}
                    <div className="w-full h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_8px_rgba(16,185,129,0.8)] animate-pulse" />
                    <div className="w-full flex justify-between">
                      <div className="w-3 h-3 border-b-2 border-l-2 border-emerald-400" />
                      <div className="w-3 h-3 border-b-2 border-r-2 border-emerald-400" />
                    </div>
                  </div>

                  {/* Corner Mini Controls: Flip & Off (Light styled) */}
                  <div className="absolute top-2 right-2 z-30 flex items-center space-x-1">
                    <button
                      type="button"
                      onClick={toggleFacingMode}
                      className="p-1.5 rounded-lg bg-white/95 hover:bg-slate-100 text-slate-700 border border-slate-200 text-[10px] shadow-sm backdrop-blur-xs cursor-pointer transition-all active:scale-95"
                      title="Flip Camera (Front/Back)"
                    >
                      <SwitchCamera className="w-3.5 h-3.5 text-emerald-600" />
                    </button>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="p-1.5 rounded-lg bg-white/95 hover:bg-rose-50 text-rose-600 border border-rose-200 text-[10px] shadow-sm backdrop-blur-xs cursor-pointer transition-all active:scale-95"
                      title="Turn Off Camera"
                    >
                      <CameraOff className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Centered Text in Camera Area with White Background */}
                  <div className="absolute bottom-2.5 inset-x-0 z-20 flex flex-col items-center justify-center pointer-events-none px-3">
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/95 backdrop-blur-xs text-slate-800 border border-slate-200 shadow-sm">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="text-[10px] sm:text-[11px] font-mono font-bold tracking-tight">
                        Target QR inside box
                      </span>
                    </div>
                    {lastScannedQr && (
                      <span className="mt-1 px-2.5 py-0.5 rounded-full bg-white text-emerald-700 border border-emerald-300 text-[10px] font-mono font-bold shadow-xs truncate max-w-[200px]">
                        Scanned: {lastScannedQr}
                      </span>
                    )}
                  </div>
                </>
              )}

              {isCapturingFrame && (
                <div className="absolute inset-0 bg-white animate-out fade-out duration-200 z-30" />
              )}
            </div>

            {/* Quick Action Toolbar */}
            <div className="flex items-center gap-1.5">
              {isCameraActive ? (
                <button
                  type="button"
                  onClick={handleManualCaptureScan}
                  className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-xs flex items-center justify-center space-x-1.5 transition-all active:scale-95 cursor-pointer"
                >
                  <Scan className="w-3.5 h-3.5" />
                  <span>Snap & Scan</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => startCamera(facingMode)}
                  className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-xs flex items-center justify-center space-x-1.5 transition-all active:scale-95 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Turn On Camera</span>
                </button>
              )}

              <button
                type="button"
                onClick={toggleFacingMode}
                className="px-2.5 py-1.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 rounded-xl text-xs font-bold flex items-center space-x-1 transition-all active:scale-95 cursor-pointer shadow-2xs"
                title="Flip between Front and Rear Camera"
              >
                <SwitchCamera className="w-3.5 h-3.5 text-slate-700" />
                <span>{facingMode === 'user' ? 'Back' : 'Front'}</span>
              </button>
            </div>

            {/* Telemetry & Hardware Wedge Monitor */}
            <div className="bg-slate-50 border border-slate-200 text-slate-700 p-2.5 rounded-xl font-mono text-[10px] space-y-1 shadow-2xs">
              <div className="flex justify-between items-center text-slate-500">
                <span className="flex items-center gap-1.5 font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>2D BARCODE GUN:</span>
                </span>
                <span className="text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                  {scannerDiagnostic?.lastScanLatencyMs ? `${scannerDiagnostic.lastScanLatencyMs}ms (HID)` : 'Ready'}
                </span>
              </div>
              <div className="flex justify-between items-center text-slate-500">
                <span className="font-medium">LAST PAYLOAD:</span>
                <span className="text-slate-900 font-bold truncate max-w-[140px] bg-white px-1.5 py-0.5 rounded border border-slate-200">
                  {lastScannedQr || scannerDiagnostic?.lastScannedPayload || 'None'}
                </span>
              </div>
            </div>

          </div>

          {/* RIGHT: Token Verified Section (8 cols) */}
          <div className="lg:col-span-8 xl:col-span-8 flex flex-col justify-stretch">

            {/* IDLE: Awaiting QR Slip Scan */}
            {verificationResult.type === 'IDLE' && (
              <div className="bg-white border-2 border-dashed border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col items-center justify-center text-center h-full min-h-[260px] transition-all">
                <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 mb-3 shadow-inner">
                  <Scan className="w-7 h-7" />
                </div>
                <h3 className="text-base sm:text-lg font-bold text-slate-800">Awaiting Slip QR Scan</h3>
                <p className="text-xs text-slate-500 max-w-md mt-1 leading-relaxed">
                  Aim the <strong>2D Barcode Gun</strong> or camera at the student/staff paper token QR code.
                  The verified order details will display here instantly.
                </p>
                <div className="mt-3.5 inline-flex items-center space-x-2 text-[11px] font-mono px-3 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span>Physical QR Gun triggers automatically from anywhere across the app</span>
                </div>
              </div>
            )}

            {/* GREEN: Valid Order Verified & Dispensed */}
            {verificationResult.type === 'SUCCESS' && verificationResult.order && (
              <div className="bg-emerald-50/90 border-2 border-emerald-500 rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col items-center justify-center text-center h-full min-h-[260px] transition-all animate-in zoom-in-95">
                <div className="w-14 h-14 rounded-2xl bg-emerald-600 text-white flex items-center justify-center mb-3 shadow-md shadow-emerald-600/30">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <span className="text-xs font-mono font-black px-3.5 py-1 rounded-full bg-emerald-200 text-emerald-900 uppercase tracking-wide border border-emerald-300">
                  ORDER VERIFIED & DISPENSED
                </span>
                <h3 className="text-3xl sm:text-4xl font-black text-slate-900 mt-2 font-mono tracking-tight">
                  TOKEN #{formatTokenNumber(verificationResult.order.token)}
                </h3>
                <p className="text-base sm:text-lg font-bold text-slate-800 mt-0.5">
                  {verificationResult.order.name}{' '}
                  <span className="text-xs text-slate-500 font-mono">
                    ({verificationResult.order.userId})
                  </span>
                </p>
                <p className="text-xs font-semibold text-slate-600">{verificationResult.order.dept}</p>

                <div className="mt-3.5 inline-flex flex-wrap items-center justify-center gap-2.5 text-xs font-mono bg-white text-slate-800 px-4 py-2 rounded-xl border border-emerald-200 shadow-2xs">
                  <span>
                    Particular / Meal: <strong className="text-emerald-800">{verificationResult.order.meal}</strong>
                  </span>
                  <span className="text-slate-300">•</span>
                  <span>
                    Served At: <strong className="text-emerald-800">{verificationResult.order.servedAt}</strong>
                  </span>
                </div>
              </div>
            )}

            {/* RED: Security Alert - Duplicate Claim Blocked */}
            {verificationResult.type === 'DUPLICATE_CLAIM' && verificationResult.order && (
              <div className="bg-rose-50 border-2 border-rose-400 rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col items-center justify-center text-center h-full min-h-[260px] animate-shake">
                <div className="w-14 h-14 rounded-2xl bg-rose-600 text-white flex items-center justify-center mb-3 shadow-md shadow-rose-600/30">
                  <AlertOctagon className="w-8 h-8" />
                </div>
                <span className="text-xs font-mono font-black px-3.5 py-1 rounded-full bg-rose-200 text-rose-900 uppercase tracking-wide border border-rose-300">
                  SECURITY ALERT: MEAL ALREADY CLAIMED
                </span>
                <h3 className="text-3xl sm:text-4xl font-black text-rose-950 mt-2 font-mono tracking-tight">
                  TOKEN #{formatTokenNumber(verificationResult.order.token)}
                </h3>
                <p className="text-sm sm:text-base font-bold text-rose-800 mt-0.5">
                  {verificationResult.order.name} • {verificationResult.order.dept}
                </p>

                <div className="mt-3.5 text-xs bg-rose-100/90 text-rose-900 px-4 py-2.5 rounded-xl border border-rose-200 max-w-md">
                  Meal ({verificationResult.order.meal}) was <strong>ALREADY SERVED</strong> at{' '}
                  <span className="font-mono font-bold">{verificationResult.previousServedTime}</span>.
                  <br />
                  <span className="font-bold text-rose-800 mt-0.5 inline-block">
                    Reject duplicate attempt to stop double-dipping!
                  </span>
                </div>
              </div>
            )}

            {/* AMBER: Invalid Token */}
            {verificationResult.type === 'INVALID_TOKEN' && (
              <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col items-center justify-center text-center h-full min-h-[260px] animate-shake">
                <div className="w-14 h-14 rounded-2xl bg-amber-500 text-white flex items-center justify-center mb-3 shadow-md shadow-amber-500/30">
                  <HelpCircle className="w-8 h-8" />
                </div>
                <span className="text-xs font-mono font-bold px-3.5 py-1 rounded-full bg-amber-200 text-amber-900 uppercase tracking-wide border border-amber-300">
                  INVALID / UNRECOGNIZED TOKEN
                </span>
                <h3 className="text-xl sm:text-2xl font-bold text-amber-950 mt-2">Unrecognized Paper Slip</h3>
                <p className="text-xs text-amber-800 mt-1 max-w-md">
                  {verificationResult.message || 'No matching order found in the canteen ledger.'}
                </p>
              </div>
            )}

          </div>

        </div>

        {/* SECONDARY ROW: UNCLAIMED SLIPS & MANUAL INPUT (Left 5 cols) + TODAY'S DISPENSE FEED (Right 7 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">

          {/* Left: Unclaimed Slips & Manual Input */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col gap-4">

            {/* Unclaimed Printed Slips */}
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-500" />
                  <span>Unclaimed Printed Slips</span>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold border border-amber-200">
                    {unclaimedOrders.length}
                  </span>
                </label>
                <span className="text-[11px] text-slate-400">Click to emulate scan</span>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {unclaimedOrders.length === 0 ? (
                  <div className="text-xs text-slate-400 italic p-4 bg-slate-50 rounded-xl border border-slate-200 text-center">
                    All issued slips have been verified & served!
                  </div>
                ) : (
                  unclaimedOrders.map((o) => (
                    <div
                      key={o.id}
                      onClick={() => handleVerify(o.orderUuid)}
                      className="p-3 bg-white hover:bg-emerald-50/50 rounded-xl border border-slate-200 hover:border-emerald-300 transition-all cursor-pointer flex items-center justify-between shadow-2xs group"
                    >
                      <div className="flex items-center space-x-2.5">
                        <span className="font-mono text-xs font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-200">
                          #{formatTokenNumber(o.token)}
                        </span>
                        <div>
                          <div className="text-xs font-bold text-slate-900 group-hover:text-emerald-800">
                            {o.name}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {o.meal} • Issued {o.issuedAt}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center space-x-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                        {/* Reset Button (Before Scan button) */}
                        <button
                          type="button"
                          onClick={(e) => handleResetToken(e, o)}
                          title={`Reset & cancel Token #${formatTokenNumber(o.token)} (printer error)`}
                          className="text-[10px] font-bold text-rose-700 hover:text-white bg-rose-50 hover:bg-rose-600 px-2 py-1 rounded-lg border border-rose-200 transition-colors flex items-center gap-1 cursor-pointer shadow-2xs active:scale-95"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reset</span>
                        </button>

                        {/* Scan Button */}
                        <button
                          type="button"
                          onClick={() => handleVerify(o.orderUuid)}
                          className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200 flex items-center gap-1 group-hover:bg-emerald-600 group-hover:text-white transition-colors cursor-pointer"
                        >
                          <span>Scan</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Manual Input Fallback */}
            <div className="pt-3 border-t border-slate-100">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Manual Token / Barcode Input Fallback
              </label>
              <form onSubmit={handleManualSubmit} className="flex gap-2">
                <input
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="Scan or type token (e.g. 001 or ORD-...)"
                  className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white text-slate-900"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-colors shadow-2xs cursor-pointer active:scale-95"
                >
                  Verify
                </button>
              </form>
            </div>

          </div>

          {/* Right: Served Tokens Feed Table (Frozen container with internal scroll) */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center space-x-2">
                <Utensils className="w-4 h-4 text-emerald-600" />
                <h4 className="font-bold text-slate-900 text-sm">Served Tokens</h4>
              </div>
              <span className="text-[11px] text-slate-500 font-mono flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                Live Ledger Sync
              </span>
            </div>

            <div className="overflow-x-auto overflow-y-auto max-h-[380px] mt-2 pr-1">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="text-slate-500 uppercase bg-slate-50 font-mono text-[10px] sticky top-0 z-10 shadow-2xs">
                  <tr>
                    <th className="p-2.5 rounded-l bg-slate-50">Token</th>
                    <th className="p-2.5 bg-slate-50">User</th>
                    <th className="p-2.5 bg-slate-50">Particular</th>
                    <th className="p-2.5 bg-slate-50">Status</th>
                    <th className="p-2.5 bg-slate-50">Served Time</th>
                    <th className="p-2.5 rounded-r text-right bg-slate-50">Reset</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {recentDispensed.filter((o) => o.status === 'SERVED').length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-slate-400 italic">
                        No served tokens yet today
                      </td>
                    </tr>
                  ) : (
                    recentDispensed
                      .filter((o) => o.status === 'SERVED')
                      .map((o) => {
                        const dayMonth = (() => {
                          if (o.dateStr && /^\d{4}-\d{2}-\d{2}$/.test(o.dateStr)) {
                            const [, m, d] = o.dateStr.split('-');
                            return `(${d}/${m})`;
                          }
                          if (o.timestamp) {
                            const dt = new Date(o.timestamp);
                            return `(${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')})`;
                          }
                          return '';
                        })();
                        return (
                          <tr key={o.id} className="hover:bg-slate-50 transition-colors">
                            <td className="p-2.5 font-mono font-bold text-slate-900">
                              #{formatTokenNumber(o.token)}
                            </td>
                            <td className="p-2.5">
                              <div className="font-bold text-slate-900">{o.name}</div>
                              <div className="text-[10px] text-slate-400 font-mono">{o.userId}</div>
                            </td>
                            <td className="p-2.5 font-semibold text-slate-800">{o.meal}</td>
                            <td className="p-2.5">
                              {o.status === 'SERVED' ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  SERVED
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                  PRINTED
                                </span>
                              )}
                            </td>
                            <td className="p-2.5 font-mono text-slate-600 whitespace-nowrap">
                              {o.servedAt ? (
                                <>
                                  {o.servedAt}
                                  {dayMonth && (
                                    <span className="text-slate-500 font-semibold ml-1">{dayMonth}</span>
                                  )}
                                </>
                              ) : (
                                <span className="text-amber-600 italic">In Queue</span>
                              )}
                            </td>
                            <td className="p-2.5 text-right">
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const res = await fetch(`/api/orders/${encodeURIComponent(o.orderUuid)}/reset`, {
                                      method: 'PATCH',
                                    });
                                    if (res.ok) {
                                      await canteenService.syncOrdersToday();
                                      loadOrders();
                                      soundEngine.playSelectSound();
                                    }
                                  } catch {
                                    // ignore
                                  }
                                }}
                                className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[10px] font-bold cursor-pointer transition-all"
                              >
                                Reset
                              </button>
                            </td>
                          </tr>
                        );
                      })
                  )}
                </tbody>
              </table>
            </div>
          </div>

        </div>

      </main>

    </div>
  );
};
