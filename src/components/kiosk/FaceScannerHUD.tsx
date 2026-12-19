import { useEffect, useRef, useState, useImperativeHandle, forwardRef, useCallback } from 'react';
import * as faceapi from '@vladmandic/face-api';
import { CameraOff, Check } from 'lucide-react';
import { ESSLEE_LOGO_BASE64 } from '../../assets/logoBase64';
import type { Employee } from '../../types';
import { canteenService } from '../../services/canteenService';
import {
  loadFaceApiModels,
  startTabletCamera,
  findBestMatch,
  extractFaceDetection,
} from '../../services/faceMatcherService';

export interface FaceScannerHUDHandle {
  captureSnapshot: () => string;
  startCamera: () => void;
  stopCamera: (message?: string) => void;
  isCameraRunning: () => boolean;
}

interface FaceScannerHUDProps {
  currentEmployee?: Employee | null;
  knownEmployees?: Employee[];
  isScanning?: boolean;
  isCapturing?: boolean;
  isVerified?: boolean;
  autoStartCamera?: boolean;
  onUserIdentified?: (employee: Employee) => void;
  onFaceNotRegistered?: (reason: string) => void;
  onAutoScan?: () => void;
}

export const FaceScannerHUD = forwardRef<FaceScannerHUDHandle, FaceScannerHUDProps>(
  (
    {
      knownEmployees = [],
      isScanning = false,
      isCapturing = false,
      isVerified = false,
      autoStartCamera = false,
      onUserIdentified,
      onFaceNotRegistered,
    },
    ref
  ) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [modelLoaded, setModelLoaded] = useState<boolean>(false);
    const [statusMessage, setStatusMessage] = useState<string>('Camera is closed. Tap to turn on.');
    // App opens with camera CLOSED by default as requested
    const [isCameraActive, setIsCameraActive] = useState<boolean>(false);
    const [hasFaceInFrame, setHasFaceInFrame] = useState<boolean>(false);
    const [locallyVerified, setLocallyVerified] = useState<boolean>(false);
    const isMatching = useRef<boolean>(false);
    const cameraOpenedAtRef = useRef<number>(Date.now());
    const hasDetectedFaceOnceRef = useRef<boolean>(false);

    // 1. Initialize FaceAPI Neural Models from /models (with CDN fallback)
    useEffect(() => {
      let isMounted = true;
      async function initModels() {
        try {
          const success = await loadFaceApiModels();
          if (isMounted) {
            if (success) {
              setModelLoaded(true);
            } else {
              setStatusMessage('Model loading failed. Check network or /models.');
            }
          }
        } catch (err) {
          if (isMounted) {
            console.error('Error loading face-api models:', err);
            setStatusMessage('Failed to initialize biometric models');
          }
        }
      }
      initModels();
      return () => {
        isMounted = false;
      };
    }, []);

    // 2. Camera Controls: Start and Stop
    const stopCamera = useCallback((message?: string) => {
      if (videoRef.current && videoRef.current.srcObject) {
        const stream = videoRef.current.srcObject as MediaStream;
        stream.getTracks().forEach((track) => track.stop());
        videoRef.current.srcObject = null;
      }
      setIsCameraActive(false);
      setHasFaceInFrame(false);
      setLocallyVerified(false);
      hasDetectedFaceOnceRef.current = false;
      isMatching.current = false;
      setStatusMessage(message || 'Camera is closed. Tap to turn on.');
    }, []);

    const initCamera = useCallback(async () => {
      if (!videoRef.current) return;
      try {
        await startTabletCamera(videoRef.current);
        setIsCameraActive(true);
        setHasFaceInFrame(false);
        setLocallyVerified(false);
        hasDetectedFaceOnceRef.current = false;
        isMatching.current = false;
        cameraOpenedAtRef.current = Date.now();
        setStatusMessage('Align your face within the circle');
      } catch (err: any) {
        setIsCameraActive(false);
        const errName = err?.name || '';
        if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setStatusMessage('No camera found on this device');
        } else if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setStatusMessage('Camera permission denied');
        } else {
          console.warn('Physical camera access error:', err);
          setStatusMessage('Camera access denied or unavailable');
        }
      }
    }, []);

    // Auto-start camera once when triggered by parent (after print or after 30s session timeout)
    const prevAutoStartRef = useRef<boolean>(false);
    useEffect(() => {
      if (autoStartCamera && !prevAutoStartRef.current && !isCameraActive) {
        initCamera();
      }
      prevAutoStartRef.current = autoStartCamera;
    }, [autoStartCamera, isCameraActive, initCamera]);

    // 5-second auto-turn-off timer: turns off camera after 5sec when no one is verified
    useEffect(() => {
      if (!isCameraActive || isVerified || locallyVerified) return;

      const timer = setInterval(() => {
        if (!isCameraActive || isVerified || locallyVerified) return;
        const elapsed = Date.now() - cameraOpenedAtRef.current;
        if (elapsed >= 15000) {
          stopCamera('Camera turned off (15s inactivity). Tap to turn on.');
        }
      }, 500);

      return () => clearInterval(timer);
    }, [isCameraActive, isVerified, locallyVerified, stopCamera]);

    // Clean up media tracks on unmount
    useEffect(() => {
      return () => {
        if (videoRef.current && videoRef.current.srcObject) {
          const stream = videoRef.current.srcObject as MediaStream;
          stream.getTracks().forEach((track) => track.stop());
          videoRef.current.srcObject = null;
        }
        setIsCameraActive(false);
      };
    }, []);

    // 3. Periodic Face Tracking Loop:
    // - Shows strictly "Align your face within the circle" during scanning
    // - Uses tablet-optimized dual detector with offscreen canvas conversion
    // 3. Low-Power Two-Stage Face Tracking Loop:
    // - Stage 1 (Passive): Ultra-fast (~12ms) TinyFaceDetector presence check without heavy landmarks or 128D descriptors
    // - Stage 2 (Active): Only when face is confirmed centered in the circle, extract descriptor and match
    // - Sequential non-overlapping loop with isProcessing lock prevents GPU queue pile-up & browser tab crashes (OOM)
    useEffect(() => {
      if (!modelLoaded || isVerified || locallyVerified || !isCameraActive) return;

      let isMounted = true;
      let timerId: number | null = null;
      let isBusy = false;

      const runScanLoop = async () => {
        if (!isMounted || !isCameraActive || isVerified || locallyVerified) return;
        if (isBusy) return;

        isBusy = true;
        try {
          const videoEl = videoRef.current;
          if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) {
            return;
          }

          // STAGE 1: Ultra-fast presence check with TinyFaceDetector (uses ~12ms, CPU < 5%)
          const tinyOptions = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.45 });
          const quickDetection = await faceapi.detectSingleFace(videoEl, tinyOptions);

          if (!quickDetection) {
            setHasFaceInFrame(false);
            if (!isMatching.current) {
              setStatusMessage('Align your face within the circle');
            }
            return;
          }

          // Validate face position inside the circle reticle
          const vW = videoEl.videoWidth;
          const vH = videoEl.videoHeight;
          const minDim = Math.min(vW, vH);
          const box = quickDetection.box;
          const faceCenterX = box.x + box.width / 2;
          const faceCenterY = box.y + box.height / 2;
          const distFromCenter = Math.hypot(faceCenterX - vW / 2, faceCenterY - vH / 2);

          const isScoreGood = (quickDetection.score || 0) >= 0.45;
          const isProperSize = box.width >= minDim * 0.20 && box.width <= minDim * 0.85;
          const isCenteredInCircle = distFromCenter <= minDim * 0.28;

          if (isScoreGood) {
            hasDetectedFaceOnceRef.current = true;
          }

          if (!isScoreGood || !isProperSize || !isCenteredInCircle) {
            setHasFaceInFrame(false);
            if (!isMatching.current) {
              setStatusMessage('Align your face within the circle');
            }
            return;
          }

          // Face is CONFIRMED centered inside the reticle circle!
          setHasFaceInFrame(true);

          // STAGE 2: Biometric Identification (only executed when face is aligned)
          if (!isMatching.current && !isScanning) {
            isMatching.current = true;

            const fullDetection = await extractFaceDetection(videoEl, true);
            if (fullDetection && fullDetection.descriptor) {
              let candidates = knownEmployees;
              const hasDescriptors = candidates.some(
                (e) =>
                  (Array.isArray(e.face_descriptor) && e.face_descriptor.length === 128) ||
                  (Array.isArray(e.embedding) && e.embedding.length === 128)
              );
              if (!hasDescriptors) {
                setStatusMessage('Loading face profiles...');
                await canteenService.syncEmployeeDescriptors();
                candidates = canteenService.getEmployees();
              }
              const best = findBestMatch(fullDetection.descriptor, candidates, 0.48);

              if (best) {
                setStatusMessage(`✓ Verified: ${best.employee.name} (${best.accuracy}% match)`);
                setLocallyVerified(true);
                if (onUserIdentified) {
                  onUserIdentified(best.employee);
                }
              } else {
                setStatusMessage('⚠️ Face not registered in system');
                if (onFaceNotRegistered) {
                  onFaceNotRegistered('Face not found in biometric database');
                }
                setTimeout(() => {
                  isMatching.current = false;
                  setStatusMessage('Align your face within the circle');
                }, 2500);
              }
            } else {
              isMatching.current = false;
            }
          }
        } catch (err) {
          console.warn('Face detection error:', err);
          isMatching.current = false;
        } finally {
          isBusy = false;
          // Schedule next tick AFTER current finishes, leaving time for GC and GPU flush
          if (isMounted && isCameraActive && !isVerified && !locallyVerified) {
            timerId = window.setTimeout(runScanLoop, 260);
          }
        }
      };

      // Start sequential loop
      timerId = window.setTimeout(runScanLoop, 200);

      return () => {
        isMounted = false;
        if (timerId) {
          clearTimeout(timerId);
        }
      };
    }, [
      modelLoaded,
      isVerified,
      locallyVerified,
      isCameraActive,
      knownEmployees,
      isScanning,
      onUserIdentified,
      onFaceNotRegistered,
      stopCamera,
    ]);

    // Expose imperative methods for camera controls & thermal ticket capture
    useImperativeHandle(ref, () => ({
      captureSnapshot: () => {
        if (videoRef.current && isCameraActive) {
          try {
            const offscreenCanvas = document.createElement('canvas');
            offscreenCanvas.width = videoRef.current.videoWidth || 640;
            offscreenCanvas.height = videoRef.current.videoHeight || 480;
            const ctx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              // Draw video with mirror transform
              ctx.save();
              ctx.translate(offscreenCanvas.width, 0);
              ctx.scale(-1, 1);
              ctx.drawImage(videoRef.current, 0, 0, offscreenCanvas.width, offscreenCanvas.height);
              ctx.restore();
              return offscreenCanvas.toDataURL('image/jpeg', 0.88);
            }
          } catch (e) {
            console.warn('Could not grab video frame:', e);
          }
        }
        return '';
      },
      startCamera: () => {
        initCamera();
      },
      stopCamera: (msg?: string) => {
        stopCamera(msg);
      },
      isCameraRunning: () => isCameraActive,
    }));

    const verifiedActive = isVerified || locallyVerified;

    return (
      <div className="flex flex-col items-center gap-2 w-full">
        {/* Main Viewfinder Frame - Touch anywhere to turn on camera when closed */}
        <div
          onClick={() => {
            if (!isCameraActive) {
              initCamera();
            }
          }}
          className={`relative w-full max-w-lg aspect-4/3 sm:aspect-16/10 h-[240px] sm:h-[270px] md:h-[290px] rounded-3xl overflow-hidden shadow-inner flex items-center justify-center mx-auto transition-all duration-300 ${
            !isCameraActive
              ? 'bg-slate-100 hover:bg-slate-200/80 border-2 border-dashed border-slate-300 hover:border-emerald-500 cursor-pointer group'
              : 'bg-slate-950 ' +
                (verifiedActive
                  ? 'border-4 border-emerald-500 ring-4 ring-emerald-400/50 shadow-[0_0_35px_rgba(16,185,129,0.6)]'
                  : 'border-2 border-slate-300')
          }`}
        >
          {/* Live Tablet Camera Feed with mirror styling */}
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={() => videoRef.current?.play().catch(() => {})}
            onCanPlay={() => videoRef.current?.play().catch(() => {})}
            className={`w-full h-full object-cover mirror transition-opacity duration-300 ${
              isCameraActive ? 'opacity-95' : 'opacity-0 pointer-events-none'
            }`}
          />

          {/* Top-Right Corner: Button to Turn OFF camera ONLY when camera is open */}
          {isCameraActive && (
            <div className="absolute top-3 right-3 z-30 flex items-center space-x-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stopCamera('Camera turned off by user. Touch anywhere to turn on.');
                }}
                title="Click to turn off camera"
                className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xl backdrop-blur flex items-center space-x-1.5 transition-all active:scale-95 cursor-pointer border border-rose-400"
              >
                <CameraOff className="w-4 h-4" />
                <span>Turn Off Camera</span>
              </button>
            </div>
          )}

          {/* Camera Closed Viewfinder: Seamless Transparent Screen, Clean Esslee Logo, Tap to turn on at bottom */}
          {!isCameraActive && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-between py-5 px-4 bg-transparent text-center select-none">
              <div className="flex-1 flex items-center justify-center w-full px-2">
                <img
                  src={ESSLEE_LOGO_BASE64}
                  alt="Esslee Logo"
                  className="max-h-[135px] sm:max-h-[155px] w-auto max-w-[80%] object-contain group-hover:scale-105 transition-transform duration-300"
                />
              </div>
              <div className="shrink-0 flex flex-col items-center pb-1">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-slate-300 shadow-2xs group-hover:border-emerald-500 group-hover:bg-emerald-50 transition-colors">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                  <h4 className="text-sm sm:text-base font-black text-slate-800 group-hover:text-emerald-800 tracking-tight">
                    Tap to turn on
                  </h4>
                </div>
                <p className="text-[11px] text-slate-500 font-medium mt-1 font-sans">
                  கேமராவை இயக்க தொடவும்
                </p>
              </div>
            </div>
          )}

          {/* Target Reticle Circle for Face Alignment (Pulsing Emerald) - only when camera is active */}
          {isCameraActive && (
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-20">
              <div
                className={`w-44 h-44 sm:w-52 sm:h-52 aspect-square border-2 rounded-full border-dashed transition-all duration-300 flex items-center justify-center ${
                  verifiedActive
                    ? 'border-emerald-400 bg-emerald-500/20 shadow-[0_0_25px_rgba(16,185,129,0.6)]'
                    : hasFaceInFrame
                    ? 'border-emerald-400/90 bg-emerald-500/10 shadow-[0_0_15px_rgba(16,185,129,0.3)] animate-pulse'
                    : 'border-emerald-400/70 opacity-80 animate-pulse'
                }`}
              >
                {verifiedActive && (
                  <div className="p-3 bg-emerald-500 text-white rounded-full shadow-lg animate-in zoom-in-75 duration-200">
                    <Check className="w-8 h-8 stroke-[3]" />
                  </div>
                )}
              </div>

              {/* Status Message Pill: Strictly shows "Align your face within the circle" during scanning */}
              <p
                className={`mt-4 px-4 py-1.5 backdrop-blur-md text-xs font-semibold rounded-full transition-all duration-200 shadow-md ${
                  verifiedActive
                    ? 'bg-emerald-600/90 text-white border border-emerald-400'
                    : statusMessage.includes('not registered')
                    ? 'bg-rose-600/90 text-white border border-rose-400 animate-shake'
                    : 'bg-black/75 text-white border border-slate-600'
                }`}
              >
                {statusMessage}
              </p>
            </div>
          )}

          {/* Flash Effect on capture */}
          {isCapturing && (
            <div className="absolute inset-0 bg-white animate-out fade-out duration-300 pointer-events-none z-30"></div>
          )}

          <style>{`.mirror { transform: scaleX(-1); }`}</style>
        </div>
      </div>
    );
  }
);

FaceScannerHUD.displayName = 'FaceScannerHUD';