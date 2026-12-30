import React, { useState, useEffect, useRef } from 'react';
import type { Employee } from '../../types';
import { canteenService } from '../../services/canteenService';
import { soundEngine } from '../../services/soundEngine';
import { KitchenAnalyticsView } from '../analytics/KitchenAnalyticsView';
import { FoodTransportView } from '../transport/FoodTransportView';
import { FeedbackReviewView } from '../feedback/FeedbackReviewView';
import { SectionSkeleton } from '../common/SectionSkeleton';
import {
  X,
  Settings,
  UserPlus,
  Users,
  Trash2,
  Edit2,
  Check,
  Search,
  CheckCircle2,
  BarChart3,
  Scan,
  Lock,
  UtensilsCrossed,
  Clock,
  Languages,
  Sparkles,
  Save,
  Tablet,
  Truck,
  MessageSquareHeart,
  Fingerprint as FingerprintIcon,
  PlugZap,
  ShieldCheck,
  AlertTriangle,
  AlertCircle,
  Info,
  Loader2,
  User,
  Hash,
  RotateCcw,
  Camera,
  Upload,
  RefreshCw,
} from 'lucide-react';
import type {
  BiometricAdapterType,
  BiometricTemplateFormat,
  FingerprintHardwareStatus,
  MealSlotConfig,
  MealSlotName,
} from '../../types';
import { apiClient } from '../../services/apiClient';
import {
  faceMatcherService,
  findBestMatch,
  startTabletCamera,
} from '../../services/faceMatcherService';

interface AdminPortalModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRosterUpdated?: () => void;
  onNavigateToStaffScanner?: () => void;
  onNavigateToKiosk?: () => void;
  onLogout?: () => void;
}

const DEPARTMENTS = ['Staff', 'Worker'];

export interface FingerSampleState {
  sampleIndex: number;
  isoTemplate: string;
  captureId?: string;
  quality: number;
  bitmapData?: string;
  label?: string;
}

export interface EnrolledFingerState {
  fingerName: string;
  isoTemplate: string;
  enrolledCaptureId?: string;
  isPersistedOnServer?: boolean;
  bitmapData: string;
  quality: number;
  samples: FingerSampleState[];
}

const SAMPLE_LABELS = ['Flat Touch (Center)', 'Angle Touch (Tilt)', 'Firm Press (Tip)'];

interface MultiSampleFingerCardProps {
  cardTitle: string;
  finger: EnrolledFingerState;
  onNameChange: (name: string) => void;
  onScan: () => void;
  onReset: () => void;
  isScanning: boolean;
  themeColor?: 'emerald' | 'blue';
  fingerOptions: string[];
  isDeviceConnected?: boolean;
}

const MultiSampleFingerCard: React.FC<MultiSampleFingerCardProps> = ({
  cardTitle,
  finger,
  onScan,
  onReset,
  isScanning,
  themeColor = 'emerald',
  isDeviceConnected = true,
}) => {
  const isEmerald = themeColor === 'emerald';
  const samplesCount = finger.samples?.length || 0;
  const isComplete = samplesCount >= 3 || Boolean(finger.isPersistedOnServer && (finger.quality > 0 || samplesCount > 0));

  const nextStepLabel =
    samplesCount === 0
      ? '1. Flat Touch (Center)'
      : samplesCount === 1
        ? '2. Angle Tilt (Edges)'
        : samplesCount === 2
          ? '3. Firm Press (Tip)'
          : '3/3 Enrolled';

  return (
    <div
      className={`rounded-2xl border transition-all duration-200 bg-white flex flex-col justify-between overflow-hidden shadow-xs hover:shadow-md ${isComplete
          ? 'border-emerald-300 ring-1 ring-emerald-500/20'
          : samplesCount > 0
            ? isEmerald
              ? 'border-emerald-200'
              : 'border-blue-200'
            : 'border-slate-200'
        }`}
    >
      {/* Top Header */}
      <div className="p-3.5 pb-2.5 flex items-center justify-between border-b border-slate-100 bg-slate-50/70">
        <div className="flex items-center space-x-2.5">
          <div
            className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-white shadow-2xs ${isEmerald ? 'bg-emerald-600' : 'bg-blue-600'
              }`}
          >
            <FingerprintIcon className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-black text-slate-800 tracking-tight flex items-center gap-1">
              <span>{cardTitle}</span>
              <span className="text-rose-500">*</span>
            </h4>
            <span className="text-[10px] text-slate-400 font-medium font-mono">
              {finger.isPersistedOnServer ? 'Encrypted on Server' : `${samplesCount}/3 Scans`}
            </span>
          </div>
        </div>

        {/* Status Chip */}
        <div className="flex items-center space-x-1.5">
          {isComplete ? (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 font-mono">
              <CheckCircle2 className="w-3 h-3 text-emerald-600 mr-1 shrink-0" />
              <span>{finger.quality > 0 ? `Q:${finger.quality}%` : 'Enrolled'}</span>
            </span>
          ) : samplesCount > 0 ? (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 font-mono">
              <span>{samplesCount}/3 Saved</span>
            </span>
          ) : (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
              Not Enrolled
            </span>
          )}

          {(samplesCount > 0 || finger.isPersistedOnServer) && (
            <button
              type="button"
              onClick={onReset}
              title="Reset and re-scan this finger"
              className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Card Body */}
      <div className="p-3.5 space-y-3">
        {/* Optical Hardware Capture Preview Pod (No Fake Animations — Only Real SDK BMP Preview) */}
        <div
          className={`relative h-44 rounded-2xl border flex items-center justify-center overflow-hidden shadow-inner ${isScanning
              ? 'bg-blue-950/95 border-blue-500'
              : isComplete
                ? 'bg-slate-950 border-emerald-600/50'
                : 'bg-slate-950 border-slate-800'
            }`}
        >
          <div className="relative flex flex-col items-center justify-center px-3 text-center">
            {isScanning ? (
              <div className="flex flex-col items-center gap-2 text-blue-300">
                <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider">
                  Fingerprint Scanning
                </span>
                <span className="text-[10px] text-blue-200/80">
                  Place finger flat on scanner glass
                </span>
              </div>
            ) : finger.bitmapData && !finger.bitmapData.startsWith('data:image/svg') ? (
              <div className="relative w-24 h-28 rounded-xl overflow-hidden bg-slate-900 border border-slate-700 flex items-center justify-center shadow-lg">
                <img
                  src={finger.bitmapData}
                  alt={`${cardTitle} hardware capture`}
                  className="w-full h-full object-contain filter invert contrast-125"
                />
              </div>
            ) : isComplete ? (
              <div className="flex flex-col items-center gap-1.5 text-emerald-300">
                <ShieldCheck className="w-9 h-9 text-emerald-400" />
                <span className="text-[11px] font-mono font-bold">
                  {finger.isPersistedOnServer ? 'Encrypted Template Stored' : 'Template Merged & Ready'}
                </span>
                <span className="text-[10px] text-slate-400 font-mono">
                  Raw image not stored at rest
                </span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1.5 text-slate-400">
                <FingerprintIcon className={`w-9 h-9 ${isDeviceConnected ? 'text-slate-500' : 'text-rose-500/70'}`} />
                <span className="text-[11px] font-mono font-semibold text-slate-300">
                  {isDeviceConnected ? 'Ready to Scan' : 'Sensor Disconnected'}
                </span>
              </div>
            )}
          </div>

          {/* Top-Right Badge: Live Quality Score */}
          <div className="absolute top-2 right-2.5 z-10">
            {finger.quality > 0 ? (
              <span
                className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border shadow-xs ${isEmerald
                    ? 'bg-emerald-950/90 text-emerald-300 border-emerald-500/40'
                    : 'bg-blue-950/90 text-blue-300 border-blue-500/40'
                  }`}
              >
                Quality: {finger.quality}%
              </span>
            ) : isScanning ? (
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-blue-900/90 text-blue-200 border border-blue-400/50">
                Waiting for Finger
              </span>
            ) : null}
          </div>

          {/* Top-Left Badge */}
          <div className="absolute top-2 left-2.5 z-10">
            <span className="text-[10px] font-mono text-slate-400 bg-slate-900/80 px-2 py-0.5 rounded-full border border-slate-800">
              {isComplete ? 'Enrolled' : `Tap ${samplesCount + 1} of 3`}
            </span>
          </div>
        </div>

        {/* 3-Tap Progressive Steps */}
        <div className="grid grid-cols-3 gap-1.5">
          {[
            { idx: 1, name: '1. Flat', desc: 'Center' },
            { idx: 2, name: '2. Tilt', desc: 'Edges' },
            { idx: 3, name: '3. Firm', desc: 'Tip' },
          ].map(({ idx, name, desc }) => {
            const sample = (finger.samples || []).find((s) => s.sampleIndex === idx);
            const isDone = Boolean(sample) || Boolean(finger.isPersistedOnServer && isComplete);
            const isCurrent = !isComplete && samplesCount + 1 === idx;

            return (
              <div
                key={idx}
                className={`p-1.5 rounded-xl border text-center transition-all ${isDone
                    ? 'bg-emerald-50/90 border-emerald-300 text-emerald-900 shadow-2xs'
                    : isCurrent
                      ? 'bg-amber-50 border-amber-300 text-amber-900 ring-2 ring-amber-400/30'
                      : 'bg-slate-50 border-slate-200 text-slate-400'
                  }`}
              >
                <div className="text-[10px] font-bold">{name}</div>
                <div className="text-[9px] font-mono mt-0.5 font-semibold">
                  {isDone ? (
                    <span className="text-emerald-700">{sample?.quality ? `${sample.quality}%` : 'Saved'}</span>
                  ) : isCurrent ? (
                    <span className="text-amber-700 font-bold">Next Tap</span>
                  ) : (
                    <span className="text-slate-400">{desc}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Card Action Button Footer */}
      <div className="p-3.5 pt-0">
        <button
          type="button"
          onClick={onScan}
          disabled={isScanning || isComplete}
          className={`w-full py-2.5 rounded-xl text-xs font-bold shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer ${isScanning
              ? 'bg-blue-600 text-white'
              : isComplete
                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 cursor-default font-extrabold'
                : isEmerald
                  ? 'bg-emerald-600 hover:bg-emerald-700 active:scale-98 text-white shadow-emerald-600/25'
                  : 'bg-blue-600 hover:bg-blue-700 active:scale-98 text-white shadow-blue-600/25'
            }`}
        >
          {isScanning ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Scanning Finger...</span>
            </>
          ) : isComplete ? (
            <>
              <CheckCircle2 className="w-4 h-4 text-emerald-700" />
              <span>Fingerprint Enrolled</span>
            </>
          ) : (
            <>
              <FingerprintIcon className="w-4 h-4" />
              <span>Register Fingerprint ({nextStepLabel})</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};

interface FaceEnrollmentCardProps {
  photo: string;
  descriptor: number[] | null | undefined;
  onCaptured: (photoUrl: string, descriptor: number[] | null) => void;
  onReset: () => void;
  existingEmployees: Employee[];
  currentEmpId?: string;
  onNotify?: (type: 'success' | 'error' | 'warning' | 'info', title: string, message: string) => void;
  onError?: (msg: string | null) => void;
}

const FaceEnrollmentCard: React.FC<FaceEnrollmentCardProps> = ({
  photo,
  descriptor,
  onCaptured,
  onReset,
  existingEmployees,
  currentEmpId,
  onNotify,
  onError,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isCameraOn, setIsCameraOn] = useState<boolean>(false);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);

  const isFaceEnrolled = Boolean(descriptor && Array.isArray(descriptor) && descriptor.length === 128);

  const stopCameraStream = () => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
    setIsCameraOn(false);
  };

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, []);

  const handleStartCamera = async () => {
    if (onError) onError(null);
    try {
      setIsCameraOn(true);
      await new Promise((r) => setTimeout(r, 60));
      if (videoRef.current) {
        await startTabletCamera(videoRef.current);
      }
    } catch (err) {
      stopCameraStream();
      const msg = 'Unable to access camera. Check permissions or upload a clear face photo.';
      if (onError) onError(msg);
      if (onNotify) onNotify('error', 'Camera Unavailable', msg);
    }
  };

  const processCapturedImage = async (dataUrl: string, sourceElement?: HTMLCanvasElement | string) => {
    setIsExtracting(true);
    if (onError) onError(null);
    try {
      const desc = await faceMatcherService.extractDescriptorArray(sourceElement || dataUrl);
      if (!desc || desc.length !== 128) {
        soundEngine.playWarningBuzzer();
        const msg = 'No clear face detected. Please align face directly inside the oval and retake.';
        if (onError) onError(msg);
        if (onNotify) onNotify('warning', 'Face Not Detected', msg);
        return;
      }

      // Check duplicate face across other registered workers
      const cleanCurrent = (currentEmpId || '').trim().toUpperCase();
      const others = existingEmployees.filter(
        (e) => !cleanCurrent || String(e.id).trim().toUpperCase() !== cleanCurrent
      );
      const dupMatch = findBestMatch(desc, others, 0.44);
      if (dupMatch) {
        soundEngine.playWarningBuzzer();
        const dMsg = `This face matches registered worker: ${dupMatch.employee.name} (${dupMatch.employee.id})!`;
        if (onError) onError(dMsg);
        if (onNotify) onNotify('error', 'Duplicate Face Detected', dMsg);
        return;
      }

      soundEngine.playVerificationChime();
      onCaptured(dataUrl, desc);
      if (onNotify) onNotify('success', 'Face ID Enrolled', '✓ Face photo and 128D biometric embedding captured!');
    } catch (err) {
      console.warn('Face extraction error:', err);
      soundEngine.playWarningBuzzer();
      const msg = 'Failed to process facial biometrics. Please try again.';
      if (onError) onError(msg);
      if (onNotify) onNotify('error', 'Face Scan Error', msg);
    } finally {
      setIsExtracting(false);
    }
  };

  const handleCaptureSnapshot = async () => {
    if (!videoRef.current || !isCameraOn) return;
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    // Mirror horizontally to match preview
    ctx.save();
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    ctx.restore();

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    stopCameraStream();
    await processCapturedImage(dataUrl, canvas);
  };

  const handleUploadPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (dataUrl) {
        stopCameraStream();
        await processCapturedImage(dataUrl, dataUrl);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div
      className={`rounded-2xl border transition-all duration-200 bg-white flex flex-col justify-between overflow-hidden shadow-xs hover:shadow-md ${isFaceEnrolled ? 'border-purple-300 ring-1 ring-purple-500/20' : 'border-slate-200'
        }`}
    >
      {/* Top Header */}
      <div className="p-3.5 pb-2.5 flex items-center justify-between border-b border-slate-100 bg-slate-50/70">
        <div className="flex items-center space-x-2.5">
          <div className="w-7 h-7 rounded-xl bg-purple-600 flex items-center justify-center font-bold text-white shadow-2xs">
            <Camera className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-black text-slate-800 tracking-tight">Face Recognition</h4>
            <span className="text-[10px] text-slate-400 font-medium font-mono">
              Camera / 128D Biometric
            </span>
          </div>
        </div>

        <div className="flex items-center space-x-1.5">
          {isFaceEnrolled ? (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-300 font-mono">
              <CheckCircle2 className="w-3 h-3 text-purple-600 mr-1 shrink-0" />
              <span>128D Ready</span>
            </span>
          ) : (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
              Optional
            </span>
          )}

          {(photo || isFaceEnrolled || isCameraOn) && (
            <button
              type="button"
              onClick={() => {
                stopCameraStream();
                onReset();
              }}
              title="Clear face photo & reset"
              className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Card Body */}
      <div className="p-3.5 space-y-3">
        {/* Upload / Mode Hint */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-600">
            Capture via camera or upload photo
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleUploadPhoto}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isExtracting}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold border border-slate-200 transition-colors cursor-pointer shrink-0"
          >
            <Upload className="w-3 h-3" />
            <span>Upload</span>
          </button>
        </div>

        {/* Camera / Photo Viewfinder Pod (Matches h-44 height of fingerprint pod) */}
        <div className="relative h-44 bg-gradient-to-b from-slate-950 via-slate-900 to-black rounded-2xl border border-slate-800 flex items-center justify-center overflow-hidden shadow-inner">
          {/* Live Camera Stream */}
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover scale-x-[-1] ${isCameraOn ? 'block' : 'hidden'}`}
          />

          {/* Face Alignment Overlay during Live Camera */}
          {isCameraOn && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-28 h-32 rounded-full border-2 border-dashed border-purple-400/90 shadow-[0_0_15px_rgba(168,85,247,0.4)] animate-pulse" />
            </div>
          )}

          {/* Captured Photo Preview */}
          {!isCameraOn && photo && (
            <img
              src={photo}
              alt="Worker face enrollment"
              className="w-full h-full object-cover"
            />
          )}

          {/* Idle State */}
          {!isCameraOn && !photo && (
            <div className="flex flex-col items-center justify-center text-slate-500 p-3 text-center">
              <div className="w-16 h-16 rounded-full bg-slate-900/90 border border-slate-800 flex items-center justify-center mb-2">
                <Camera className="w-8 h-8 text-purple-400/80 stroke-[1.5]" />
              </div>
              <span className="text-[10px] font-mono text-slate-400">
                Center face inside oval
              </span>
            </div>
          )}

          {/* Extracting Loader Overlay */}
          {isExtracting && (
            <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-xs flex flex-col items-center justify-center gap-2 z-20">
              <Loader2 className="w-6 h-6 text-purple-400 animate-spin" />
              <span className="text-[10px] font-mono text-purple-200 font-bold">
                Extracting 128D Biometrics...
              </span>
            </div>
          )}

          {/* Top-Left Status Tag */}
          <div className="absolute top-2 left-2.5 z-10">
            <span className="text-[10px] font-mono text-slate-300 bg-slate-950/80 px-2 py-0.5 rounded-full border border-slate-800">
              {isCameraOn ? 'Live Camera' : isFaceEnrolled ? 'Verified Face' : 'Camera Idle'}
            </span>
          </div>

          {/* Bottom Guidance Banner */}
          <div className="absolute bottom-1.5 inset-x-2 text-center pointer-events-none z-10">
            <span
              className={`text-[9.5px] font-medium font-mono px-2.5 py-0.5 rounded-md border ${isCameraOn
                  ? 'bg-purple-950/90 text-purple-200 border-purple-500/40'
                  : isFaceEnrolled
                    ? 'bg-emerald-950/85 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-950/85 text-slate-400 border-slate-800'
                }`}
            >
              {isCameraOn
                ? 'Look straight at camera and click Capture'
                : isFaceEnrolled
                  ? '✓ 128D Facial descriptor enrolled'
                  : 'Open camera to scan worker face'}
            </span>
          </div>
        </div>

        {/* Status Info Pill matching 3-Tap Boxes height/visual balance */}
        <div className="p-2 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between text-[11px]">
          <span className="font-bold text-slate-600">Face Vector Status:</span>
          {isFaceEnrolled ? (
            <span className="font-mono font-bold text-emerald-700">✓ Enrolled (128D)</span>
          ) : (
            <span className="font-mono text-slate-400">Not captured yet</span>
          )}
        </div>
      </div>

      {/* Card Action Footer */}
      <div className="p-3.5 pt-0">
        {isCameraOn ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCaptureSnapshot}
              disabled={isExtracting}
              className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-sm shadow-purple-600/25 flex items-center justify-center gap-1.5 transition-all active:scale-98 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Capture Face</span>
            </button>
            <button
              type="button"
              onClick={stopCameraStream}
              className="px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all cursor-pointer"
            >
              Stop
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleStartCamera}
            disabled={isExtracting}
            className={`w-full py-2.5 rounded-xl text-xs font-bold shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer ${isFaceEnrolled
                ? 'bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-300'
                : 'bg-purple-600 hover:bg-purple-700 text-white shadow-purple-600/25'
              }`}
          >
            {isFaceEnrolled ? (
              <>
                <RefreshCw className="w-4 h-4" />
                <span>Retake Face Photo</span>
              </>
            ) : (
              <>
                <Camera className="w-4 h-4" />
                <span>Open Camera to Capture Face</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
};

export const AdminPortalModal: React.FC<AdminPortalModalProps> = ({
  isOpen,
  onClose,
  onRosterUpdated,
  onNavigateToStaffScanner,
  onNavigateToKiosk,
  onLogout,
}) => {
  const [activeTab, setActiveTab] = useState<'registered' | 'analytics' | 'transport' | 'feedback' | 'menu'>('registered');
  const [isRegisteringNew, setIsRegisteringNew] = useState<boolean>(false);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'Worker' | 'Staff'>('ALL');
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);

  // Menu and Serving Timings state
  const [adminMealSlots, setAdminMealSlots] = useState<MealSlotConfig[]>([]);
  const [activeAdminSlot, setActiveAdminSlot] = useState<MealSlotName>('Tiffin');
  const [isMenuSavedToast, setIsMenuSavedToast] = useState<boolean>(false);
  const [menuDate, setMenuDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [showParticularsSettings, setShowParticularsSettings] = useState<boolean>(false);
  const [enabledParticulars, setEnabledParticulars] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('suvayum_enabled_particulars');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return {
      Tiffin: true,
      'Morning Tea/Snacks': false,
      Lunch: true,
      'Tea/Snacks': true,
      Dinner: false,
    };
  });

  useEffect(() => {
    fetch('/api/settings/particulars')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.particulars) {
          setEnabledParticulars(data.particulars);
          localStorage.setItem('suvayum_enabled_particulars', JSON.stringify(data.particulars));
        }
      })
      .catch(() => {});
  }, []);

  const handleMenuDateChange = async (newDate: string) => {
    setMenuDate(newDate);
    try {
      const res = await fetch(`/api/menu-by-date?date=${encodeURIComponent(newDate)}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.slots) && data.slots.length > 0) {
          setAdminMealSlots(data.slots);
          return;
        }
      }
    } catch {
      // fallback
    }
    setAdminMealSlots(canteenService.getMealSlots());
  };

  // Edit Mode state
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editingOriginalId, setEditingOriginalId] = useState<string | null>(null);
  const [editFinger1, setEditFinger1] = useState<EnrolledFingerState>({
    fingerName: 'Primary Touch',
    isoTemplate: '',
    bitmapData: '',
    quality: 0,
    samples: [],
  });
  const [editFinger2, setEditFinger2] = useState<EnrolledFingerState>({
    fingerName: 'Backup Touch',
    isoTemplate: '',
    bitmapData: '',
    quality: 0,
    samples: [],
  });
  const [editIsScanningFp1, setEditIsScanningFp1] = useState<boolean>(false);
  const [editIsScanningFp2, setEditIsScanningFp2] = useState<boolean>(false);
  const [editErrorMessage, setEditErrorMessage] = useState<string | null>(null);

  // New Registration form state
  const [formData, setFormData] = useState<{
    id: string;
    name: string;
    dept: string;
    unit: string;
    mealEligible: boolean;
    photo: string;
    face_descriptor: number[] | null;
  }>({
    id: '',
    name: '',
    dept: 'Worker',
    unit: 'Unit-1',
    mealEligible: true,
    photo: '',
    face_descriptor: null,
  });

  const FINGER_OPTIONS = [
    'Primary Touch',
    'Backup Touch',
    'Right Hand Touch',
    'Left Hand Touch',
  ];

  const [finger1, setFinger1] = useState<EnrolledFingerState>({
    fingerName: 'Primary Touch',
    isoTemplate: '',
    bitmapData: '',
    quality: 0,
    samples: [],
  });

  const [finger2, setFinger2] = useState<EnrolledFingerState>({
    fingerName: 'Backup Touch',
    isoTemplate: '',
    bitmapData: '',
    quality: 0,
    samples: [],
  });

  const [isScanningFp1, setIsScanningFp1] = useState<boolean>(false);
  const [isScanningFp2, setIsScanningFp2] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isLoadingRoster, setIsLoadingRoster] = useState<boolean>(false);
  const [regBiometricMode, setRegBiometricMode] = useState<'face' | 'fingerprint'>('face');

  // Top-Right Notification Toast State
  const [notification, setNotification] = useState<{
    id: string;
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    message: string;
  } | null>(null);

  const showNotification = (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    message: string
  ) => {
    setNotification({ id: Date.now().toString(), type, title, message });
  };

  useEffect(() => {
    if (notification) {
      const timer = setTimeout(() => {
        setNotification(null);
      }, 4500);
      return () => clearTimeout(timer);
    }
  }, [notification]);

  const [capturedSensorMeta, setCapturedSensorMeta] = useState<{
    make: string;
    model: string;
    serialNo?: string;
    adapterType: BiometricAdapterType;
    templateFormat: BiometricTemplateFormat;
    width: number;
    height: number;
  }>({
    make: 'ZKTeco',
    model: 'Live20M',
    adapterType: 'zkteco-live20m',
    templateFormat: 'ZKFINGER_V10',
    width: 300,
    height: 400,
  });

  const [hwStatus, setHwStatus] = useState<FingerprintHardwareStatus>({
    connected: false,
    deviceName: '',
    serialNumber: '',
    firmwareVersion: '',
    sdkInitialized: false,
    sensorCount: 0,
    errorMessage: '',
  });
  const [hwPhase, setHwPhase] = useState<'initializing' | 'connected' | 'disconnected' | 'scanning'>('disconnected');
  const [hwBusy, setHwBusy] = useState<boolean>(false);

  const checkSensorInAdmin = async () => {
    setHwPhase('initializing');
    setHwBusy(true);
    try {
      const status = await apiClient.getFingerprintStatus();
      setHwStatus(status);
      setHwPhase(status.connected ? 'connected' : 'disconnected');
    } finally {
      setHwBusy(false);
    }
  };

  const handleConnectScanner = async () => {
    setHwPhase('initializing');
    setHwBusy(true);
    try {
      const status = await apiClient.connectFingerprintScanner(0);
      setHwStatus(status);
      setHwPhase(status.connected ? 'connected' : 'disconnected');
      if (status.connected) {
        soundEngine.playVerificationChime();
        showNotification('success', 'Sensor Connected', 'Fingerprint sensor is connected and ready.');
      } else {
        soundEngine.playWarningBuzzer();
        showNotification('error', 'Sensor Disconnected', status.errorMessage || 'Unable to connect sensor.');
      }
    } finally {
      setHwBusy(false);
    }
  };

  useEffect(() => {
    if (isOpen && (isRegisteringNew || editingEmployee)) {
      checkSensorInAdmin();
    }
  }, [isOpen, isRegisteringNew, editingEmployee?.id]);

  // Track Touch-1 background 1:N duplicate check promise per card so Touch 3 awaits it instead of running a duplicate scan
  const bgDupPromiseRef = useRef<Record<string, Promise<'ok' | 'duplicate' | 'error'> | null>>({});

  // Shared single finger capture & validation pipeline for both Registration & Edit
  const executeFingerScan = async ({
    currentFinger,
    otherFinger,
    excludeEmpId,
    setFinger,
    setScanning,
    setErr,
    cardLabel,
  }: {
    currentFinger: EnrolledFingerState;
    otherFinger: EnrolledFingerState;
    excludeEmpId?: string;
    setFinger: (val: EnrolledFingerState) => void;
    setScanning: (val: boolean) => void;
    setErr: (msg: string | null) => void;
    cardLabel: string;
  }) => {
    setScanning(true);
    setHwPhase('scanning');
    setErr(null);
    soundEngine.playScannerBeep();
    try {
      const currentSamples = currentFinger.samples || [];
      if (currentSamples.length >= 3) {
        showNotification('info', cardLabel, 'All 3 scans are already captured. Click "Reset" to re-enroll.');
        return;
      }

      // Check real Live20M bridge connection on the 1st touch (skip redundant status checks on touches 2 & 3)
      let status = hwStatus;
      if (currentSamples.length === 0 || !status.connected) {
        status = await apiClient.getFingerprintStatus();
        if (!status.connected && status.sensorCount > 0) {
          status = await apiClient.connectFingerprintScanner(0);
        }
        setHwStatus(status);
        if (!status.connected) {
          setHwPhase('disconnected');
          soundEngine.playWarningBuzzer();
          const dMsg = status.errorMessage || 'Sensor Disconnected. Connect the fingerprint sensor first.';
          setErr(dMsg);
          showNotification('error', 'Sensor Disconnected', dMsg);
          return;
        }
      }

      const res = await apiClient.captureFingerprintSample(8000, 55);
      setHwPhase(res.connected === false ? 'disconnected' : 'connected');
      if (res.connected === false) {
        setHwStatus((prev) => ({ ...prev, connected: false, sdkInitialized: false }));
      }

      if (res.success && res.captureId) {
        if (res.livenessPassed === false) {
          soundEngine.playWarningBuzzer();
          const lMsg = 'Liveness check failed. Place a real finger cleanly on the optical prism.';
          setErr(lMsg);
          showNotification('warning', 'Liveness Failed', lMsg);
          return;
        }

        const q = res.quality || 0;
        if (q < 55) {
          soundEngine.playWarningBuzzer();
          const qMsg = `Poor fingerprint quality (${q}%). Minimum 55% quality is required. Press firmly and scan again.`;
          setErr(qMsg);
          showNotification('warning', 'Poor Fingerprint Quality', qMsg);
          return;
        }

        setCapturedSensorMeta({
          make: 'ZKTeco',
          model: res.deviceName?.replace(/^ZKTeco\s*/i, '') || 'Live20M',
          serialNo: res.serialNumber || status.serialNumber,
          adapterType: 'zkteco-live20m',
          templateFormat: 'ZKFINGER_V10',
          width: res.width || 300,
          height: res.height || 400,
        });

        const nextIndex = currentSamples.length + 1;
        const newSample: FingerSampleState = {
          sampleIndex: nextIndex,
          isoTemplate: res.captureId,
          captureId: res.captureId,
          quality: q,
          bitmapData: res.bitmapData || '',
          label: SAMPLE_LABELS[currentSamples.length] || `Scan ${nextIndex}`,
        };

        const updatedSamples = [...currentSamples, newSample];
        const sortedBest = [...updatedSamples].sort((a, b) => b.quality - a.quality);
        const bestSample = sortedBest[0];

        // On 3/3 samples: await Touch-1 bg duplicate check if still running, then send all 3 taps for true ZKFinger DBMerge
        if (updatedSamples.length >= 3) {
          let bgStatus: 'ok' | 'duplicate' | 'error' = 'error';
          const pendingPromise = bgDupPromiseRef.current[cardLabel];
          if (pendingPromise) {
            bgStatus = await pendingPromise;
          }
          bgDupPromiseRef.current[cardLabel] = null;

          if (bgStatus === 'duplicate') {
            return;
          }

          const enrollRes = await apiClient.enrollFingerprintSamples({
            captureIds: updatedSamples.map((s) => s.captureId || s.isoTemplate).filter(Boolean),
            employeeId: excludeEmpId,
            otherCaptureId: otherFinger.enrolledCaptureId || (otherFinger.isoTemplate.startsWith('cap_') ? otherFinger.isoTemplate : undefined),
            skipDuplicateCheck: bgStatus === 'ok',
          });

          if (!enrollRes.success || !enrollRes.enrolledCaptureId) {
            soundEngine.playWarningBuzzer();
            const eMsg = enrollRes.matchedEmployee
              ? `Duplicate fingerprint! Matches ${enrollRes.matchedEmployee.employeeName} (${enrollRes.matchedEmployee.employeeId}).`
              : enrollRes.errorMessage || 'Template merge / duplicate check failed.';
            setErr(eMsg);
            showNotification(
              enrollRes.duplicate ? 'error' : 'warning',
              enrollRes.duplicate ? 'Duplicate Fingerprint' : 'Merge Failed',
              eMsg
            );
            return;
          }

          soundEngine.playVerificationChime();
          setFinger({
            fingerName: currentFinger.fingerName,
            isoTemplate: enrollRes.enrolledCaptureId,
            enrolledCaptureId: enrollRes.enrolledCaptureId,
            isPersistedOnServer: false,
            bitmapData: bestSample.bitmapData || '',
            quality: bestSample.quality,
            samples: updatedSamples,
          });
          const sMsg = `${cardLabel} merged (3/3) and verified!`;
          setSuccessMessage(sMsg);
          showNotification('success', `${cardLabel} Enrolled`, sMsg);
        } else {
          soundEngine.playVerificationChime();
          setFinger({
            fingerName: currentFinger.fingerName,
            isoTemplate: bestSample.captureId || '',
            bitmapData: bestSample.bitmapData || '',
            quality: bestSample.quality,
            samples: updatedSamples,
          });
          // On 1st touch: kick off 1:N duplicate check in background so user can continue Touch 2 & 3 without waiting
          if (updatedSamples.length === 1 && newSample.captureId) {
            const firstCapId = newSample.captureId;
            bgDupPromiseRef.current[cardLabel] = apiClient
              .identifyFingerprint1ToN(firstCapId)
              .then((idRes): 'ok' | 'duplicate' | 'error' => {
                if (
                  idRes.isMatch &&
                  idRes.employeeId &&
                  (!excludeEmpId || String(idRes.employeeId).toUpperCase() !== String(excludeEmpId).toUpperCase())
                ) {
                  soundEngine.playWarningBuzzer();
                  const dMsg = `Already registered to ${idRes.employeeName || idRes.employeeId} (${idRes.employeeId}). Please retouch with a different finger.`;
                  setErr(dMsg);
                  showNotification('error', 'Duplicate Fingerprint', dMsg);
                  setFinger({
                    fingerName: currentFinger.fingerName,
                    isoTemplate: '',
                    bitmapData: '',
                    quality: 0,
                    samples: [],
                  });
                  return 'duplicate';
                }
                const isNoMatch = !idRes.errorMessage || /not recognized/i.test(idRes.errorMessage);
                return isNoMatch ? 'ok' : 'error';
              })
              .catch((): 'error' => 'error');
          }
          showNotification(
            'info',
            `${cardLabel} (Tap ${nextIndex}/3)`,
            `Tap ${nextIndex} captured (Quality: ${q}%). Scan ${3 - nextIndex} more tap(s) to merge template.`
          );
        }
      } else {
        soundEngine.playWarningBuzzer();
        const eMsg = res.errorMessage || 'Finger not detected or capture timed out.';
        setErr(eMsg);
        showNotification('error', 'Capture Failed', eMsg);
      }
    } catch (e: any) {
      setHwPhase('disconnected');
      soundEngine.playWarningBuzzer();
      const errM = e.message || 'Hardware bridge communication error.';
      setErr(errM);
      showNotification('error', 'Sensor Error', errM);
    } finally {
      setScanning(false);
    }
  };

  const handleScanFinger1 = () =>
    executeFingerScan({
      currentFinger: finger1,
      otherFinger: finger2,
      excludeEmpId: formData.id,
      setFinger: setFinger1,
      setScanning: setIsScanningFp1,
      setErr: setErrorMessage,
      cardLabel: 'Primary Touch',
    });

  const handleResetFinger1 = () => {
    bgDupPromiseRef.current['Primary Touch'] = null;
    setFinger1({
      fingerName: finger1.fingerName,
      isoTemplate: '',
      bitmapData: '',
      quality: 0,
      samples: [],
    });
  };

  const handleScanFinger2 = () =>
    executeFingerScan({
      currentFinger: finger2,
      otherFinger: finger1,
      excludeEmpId: formData.id,
      setFinger: setFinger2,
      setScanning: setIsScanningFp2,
      setErr: setErrorMessage,
      cardLabel: 'Backup Touch',
    });

  const handleResetFinger2 = () => {
    bgDupPromiseRef.current['Backup Touch'] = null;
    setFinger2({
      fingerName: finger2.fingerName,
      isoTemplate: '',
      bitmapData: '',
      quality: 0,
      samples: [],
    });
  };

  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadEmployees = async () => {
    setIsLoadingRoster(true);
    try {
      // Stage 1: Load lightweight worker roster (names, IDs, units, badges) immediately
      await canteenService.syncEmployeesLight();
      setEmployees([...canteenService.getEmployees()]);
    } catch (e) {
      console.warn('Sync error in loadEmployees:', e);
    } finally {
      setIsLoadingRoster(false);
    }
    // Stage 2: Load face thumbnails ONLY (no 128D face descriptors) for much faster loading.
    canteenService
      .syncEmployeePhotos()
      .then(() => {
        setEmployees([...canteenService.getEmployees()]);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (isOpen) {
      loadEmployees();
      setAdminMealSlots(canteenService.getMealSlots());
      setSuccessMessage(null);
      setErrorMessage(null);
    }
  }, [isOpen]);

  // Global Escape key listener to cleanly close active modals
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isRegisteringNew) {
          setIsRegisteringNew(false);
          setErrorMessage(null);
          setSuccessMessage(null);
        } else if (editingEmployee) {
          handleCancelEdit();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isRegisteringNew, editingEmployee]);

  const stopCamera = () => {
    // Pure fingerprint registration: no camera needed
  };

  // Switch department and auto-generate clean prefix if ID is blank
  const handleDeptChange = (dept: string) => {
    setFormData((prev) => {
      let newId = prev.id;
      if (!newId || newId.startsWith('EMP-') || newId.startsWith('STF-')) {
        const nextNum = 1000 + employees.length + 1;
        newId = dept.toLowerCase().includes('staff') ? `STF-${nextNum}` : `EMP-${nextNum}`;
      }
      return { ...prev, dept, id: newId };
    });
  };

  // Submit New Registration (Fingerprint or Backup Face)
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanName = formData.name.trim();
    const cleanId = formData.id.trim().toUpperCase();

    if (!cleanName) {
      const msg = 'Please enter Full Name.';
      setErrorMessage(msg);
      showNotification('warning', 'Missing Information', msg);
      return;
    }
    if (!cleanId) {
      const msg = 'Please enter an Worker/Staff ID.';
      setErrorMessage(msg);
      showNotification('warning', 'Missing Information', msg);
      return;
    }

    // Safety Check 1: Prevent duplicate ID within the same Unit
    const targetUnit = ((formData as any).unit || 'Unit-1').trim();
    const existingIdMatch = employees.find(
      (emp) => emp.id.toUpperCase() === cleanId && (emp.unit || 'Unit-1').trim() === targetUnit
    );
    if (existingIdMatch) {
      soundEngine.playWarningBuzzer();
      const msg = `ID Conflict: Personnel ID "${cleanId}" is already registered to ${existingIdMatch.name}.`;
      setErrorMessage(msg);
      showNotification('error', 'ID Conflict', msg);
      return;
    }

    const role: 'Staff' | 'Worker' = formData.dept.toLowerCase().includes('staff') ? 'Staff' : 'Worker';

    // Dual-Biometric Validation: Either Face ID or Fingerprint Touch ID (or Both) must be registered
    const hasFace = Boolean(formData.face_descriptor && formData.face_descriptor.length === 128);
    const f1Samples = finger1.samples || [];
    const f2Samples = finger2.samples || [];

    if (f1Samples.length > 0 && f1Samples.length < 3) {
      soundEngine.playWarningBuzzer();
      const msg = `Please complete all 3 scans for Primary Touch (${f1Samples.length}/3 completed), or click Reset to skip.`;
      setErrorMessage(msg);
      showNotification('warning', 'Incomplete Primary Touch', msg);
      return;
    }
    if (f2Samples.length > 0 && f2Samples.length < 3) {
      soundEngine.playWarningBuzzer();
      const msg = `Please complete all 3 scans for Backup Touch (${f2Samples.length}/3 completed), or click Reset to skip.`;
      setErrorMessage(msg);
      showNotification('warning', 'Incomplete Backup Touch', msg);
      return;
    }

    const f1Complete = Boolean((finger1.enrolledCaptureId || finger1.isoTemplate) && f1Samples.length >= 3);
    const f2Complete = Boolean((finger2.enrolledCaptureId || finger2.isoTemplate) && f2Samples.length >= 3);
    const hasFingerprint = f1Complete || f2Complete;

    if (!hasFace && !hasFingerprint) {
      soundEngine.playWarningBuzzer();
      const msg = 'Biometric Required: Please register either Face ID OR Fingerprint (3/3 taps) with non-empty template.';
      setErrorMessage(msg);
      showNotification('warning', 'Biometric Enrollment Required', msg);
      return;
    }

    setIsSubmitting(true);
    showNotification('info', 'Registering Worker', `Enrolling biometrics for ${cleanName} (${cleanId})...`);

    const biometricModes: ('FACE' | 'FINGERPRINT')[] = [];
    if (hasFace) biometricModes.push('FACE');
    if (hasFingerprint) biometricModes.push('FINGERPRINT');

    const sensorLabel = hasFingerprint ? `${capturedSensorMeta.make} ${capturedSensorMeta.model}`.trim() : '';

    try {
      const newEmployee: Employee = {
        id: cleanId,
        name: cleanName,
        dept: formData.dept,
        unit: (formData as any).unit || 'Unit-1',
        mealEligible: formData.mealEligible,
        registrationStatus: hasFingerprint ? 'REGISTERED' : 'PENDING',
        photo: formData.photo || '',
        face_descriptor: formData.face_descriptor || null,
        embedding: formData.face_descriptor || null,
        confidence: 0.99,
        subsidyRate: 1.0,
        role,
        hasFingerprint,
        fingerprintSensor: sensorLabel,
        biometricModes,
      };

      // 1. Save to Employee store
      await canteenService.addEmployee(newEmployee);

      // 2. Save Encrypted Fingerprint record if fingerprint was enrolled (never persist raw images)
      if (hasFingerprint) {
        await canteenService.saveFingerprint({
          employeeId: cleanId,
          employeeName: cleanName,
          dept: formData.dept,
        unit: (formData as any).unit || 'Unit-1',
          sensorMake: capturedSensorMeta.make,
          deviceModel: capturedSensorMeta.model,
          sensorSerialNo: capturedSensorMeta.serialNo,
          adapterType: capturedSensorMeta.adapterType,
          templateFormat: capturedSensorMeta.templateFormat,
          imageWidth: capturedSensorMeta.width,
          imageHeight: capturedSensorMeta.height,
          biometricVersion: 'v3-encrypted',
          finger1: {
            fingerName: finger1.fingerName,
            enrolledCaptureId: finger1.enrolledCaptureId || '',
            captureId: finger1.enrolledCaptureId || '',
            template: '',
            isoTemplate: finger1.enrolledCaptureId || finger1.isoTemplate || '',
            templateFormat: capturedSensorMeta.templateFormat,
            bitmapData: '',
            quality: finger1.quality || 0,
            samples: (finger1.samples || []).map((s) => ({ ...s, bitmapData: '' })),
          },
          finger2: {
            fingerName: finger2.fingerName,
            enrolledCaptureId: finger2.enrolledCaptureId || '',
            captureId: finger2.enrolledCaptureId || '',
            template: '',
            isoTemplate: finger2.enrolledCaptureId || finger2.isoTemplate || '',
            templateFormat: capturedSensorMeta.templateFormat,
            bitmapData: '',
            quality: finger2.quality || 0,
            samples: (finger2.samples || []).map((s) => ({ ...s, bitmapData: '' })),
          },
        } as any);
      }

      soundEngine.playVerificationChime();
      const modesSummary = hasFace && hasFingerprint
        ? 'Face ID + Fingerprint'
        : hasFace
          ? 'Face ID'
          : 'Fingerprint Touch ID';
      const savedUnit = (formData as any).unit || 'Unit-1';
      const sMsg = `Successfully registered ${cleanName} (${cleanId}) in ${savedUnit} with ${modesSummary}! Ready for next worker.`;
      setSuccessMessage(sMsg);
      showNotification('success', 'Registration Completed', sMsg);
      loadEmployees();
      if (onRosterUpdated) onRosterUpdated();

      // Reset form & fingerprints for next continuous registration
      const nextId = formData.dept.toLowerCase().includes('staff')
        ? `STF-${1000 + employees.length + 2}`
        : `EMP-${1000 + employees.length + 2}`;

      setFormData({
        id: nextId,
        name: '',
        dept: formData.dept,
        unit: (formData as any).unit || 'Unit-1',
        mealEligible: true,
        photo: '',
        face_descriptor: null,
      });

      setFinger1({
        fingerName: 'Primary Touch',
        isoTemplate: '',
        bitmapData: '',
        quality: 0,
        samples: [],
      });

      setFinger2({
        fingerName: 'Backup Touch',
        isoTemplate: '',
        bitmapData: '',
        quality: 0,
        samples: [],
      });
    } catch (err: unknown) {
      soundEngine.playWarningBuzzer();
      const msg = err instanceof Error ? err.message : 'Registration failed';
      setErrorMessage(`Registration Error: ${msg}`);
      showNotification('error', 'Registration Error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete Employee
  const handleDeleteEmployee = async (id: string, name: string) => {
    let confirmed = true;
    try {
      confirmed = window.confirm(`Are you sure you want to permanently delete user ${name} (${id})?`);
    } catch {
      confirmed = true;
    }

    if (confirmed) {
      try {
        // Immediate UI removal for instant feedback
        setEmployees((prev) =>
          prev.filter(
            (e) =>
              e.id !== id &&
              String(e.id).trim().toLowerCase() !== String(id).trim().toLowerCase()
          )
        );
        await canteenService.deleteEmployee(id);
        soundEngine.playWarningBuzzer();
        setSuccessMessage(`User ${name} (${id}) and all registered details permanently deleted.`);
        setTimeout(() => setSuccessMessage(null), 3000);
        await loadEmployees();
        if (onRosterUpdated) onRosterUpdated();
      } catch (err) {
        console.error('Delete Worker error:', err);
        setErrorMessage(
          'Failed to delete Worker: ' +
          (err instanceof Error ? err.message : String(err))
        );
      }
    }
  };

  const handleStartEdit = (emp: Employee) => {
    setIsRegisteringNew(false);
    setEditingOriginalId(emp.id);
    setEditingEmployee({
      ...emp,
      dept: emp.dept === 'Worker' ? 'Worker' : (emp.dept || 'Worker'),
    });
    setEditErrorMessage(null);

    const existingFp = canteenService.getFingerprints().find(
      (f) => String(f.employeeId).trim().toUpperCase() === String(emp.id).trim().toUpperCase()
    ) || emp.fingerprints;

    // Lazily load heavy photo & face descriptor only when editing this worker
    apiClient
      .getEmployeeBiometrics(emp.id)
      .then((bio) => {
        if (!bio) return;
        setEditingEmployee((prev) =>
          prev && String(prev.id).trim().toUpperCase() === String(emp.id).trim().toUpperCase()
            ? {
                ...prev,
                photo: bio.photo || prev.photo,
                face_descriptor: bio.face_descriptor || prev.face_descriptor,
                embedding: bio.face_descriptor || prev.embedding,
              }
            : prev
        );
      })
      .catch(() => {});

    const applyFpRecord = (fp: typeof existingFp) => {
      if (!fp) return;
      const f1Samples: FingerSampleState[] = Array.isArray(fp.finger1?.samples) && fp.finger1.samples.length > 0
        ? fp.finger1.samples.map((s) => ({
          sampleIndex: s.sampleIndex,
          isoTemplate: s.isoTemplate || '',
          quality: s.quality,
          bitmapData: '',
          label: s.label || '',
        }))
        : (fp.finger1 as any)?.enrolled || fp.finger1?.isoTemplate
          ? [{
            sampleIndex: 1,
            isoTemplate: fp.finger1?.isoTemplate || '',
            quality: fp.finger1?.quality || 80,
            bitmapData: '',
            label: 'Flat Touch',
          }]
          : [];

      const f2Samples: FingerSampleState[] = Array.isArray(fp.finger2?.samples) && fp.finger2.samples.length > 0
        ? fp.finger2.samples.map((s) => ({
          sampleIndex: s.sampleIndex,
          isoTemplate: s.isoTemplate || '',
          quality: s.quality,
          bitmapData: '',
          label: s.label || '',
        }))
        : (fp.finger2 as any)?.enrolled || fp.finger2?.isoTemplate
          ? [{
            sampleIndex: 1,
            isoTemplate: fp.finger2?.isoTemplate || '',
            quality: fp.finger2?.quality || 80,
            bitmapData: '',
            label: 'Flat Touch',
          }]
          : [];

      const f1Persisted = Boolean((fp.finger1 as any)?.enrolled || fp.finger1?.isoTemplate || f1Samples.length > 0);
      const f2Persisted = Boolean((fp.finger2 as any)?.enrolled || fp.finger2?.isoTemplate || f2Samples.length > 0);

      setEditFinger1({
        fingerName: fp.finger1?.fingerName || 'Primary Touch',
        isoTemplate: fp.finger1?.isoTemplate || '',
        isPersistedOnServer: f1Persisted,
        bitmapData: '',
        quality: fp.finger1?.quality || 0,
        samples: f1Samples,
      });
      setEditFinger2({
        fingerName: fp.finger2?.fingerName || 'Backup Touch',
        isoTemplate: fp.finger2?.isoTemplate || '',
        isPersistedOnServer: f2Persisted,
        bitmapData: '',
        quality: fp.finger2?.quality || 0,
        samples: f2Samples,
      });
    };

    if (existingFp) {
      applyFpRecord(existingFp);
    } else {
      setEditFinger1({
        fingerName: 'Primary Touch',
        isoTemplate: '',
        bitmapData: '',
        quality: 0,
        samples: [],
      });
      setEditFinger2({
        fingerName: 'Backup Touch',
        isoTemplate: '',
        bitmapData: '',
        quality: 0,
        samples: [],
      });
      // Lazily fetch fingerprints ONLY when opening Edit (cached after first fetch)
      canteenService
        .syncFingerprints()
        .then(() => {
          const loadedFp = canteenService.getFingerprints().find(
            (f) => String(f.employeeId).trim().toUpperCase() === String(emp.id).trim().toUpperCase()
          );
          if (loadedFp) applyFpRecord(loadedFp);
        })
        .catch(() => {});
    }
  };

  const handleCancelEdit = () => {
    setEditingEmployee(null);
    setEditingOriginalId(null);
    setEditErrorMessage(null);
    setEditFinger1({
      fingerName: 'Primary Touch',
      isoTemplate: '',
      bitmapData: '',
      quality: 0,
      samples: [],
    });
    setEditFinger2({
      fingerName: 'Backup Touch',
      isoTemplate: '',
      bitmapData: '',
      quality: 0,
      samples: [],
    });
  };

  const handleEditScanFinger1 = () =>
    executeFingerScan({
      currentFinger: editFinger1,
      otherFinger: editFinger2,
      excludeEmpId: editingOriginalId || undefined,
      setFinger: setEditFinger1,
      setScanning: setEditIsScanningFp1,
      setErr: setEditErrorMessage,
      cardLabel: 'Primary Touch',
    });

  const handleEditResetFinger1 = () => {
    bgDupPromiseRef.current['Primary Touch'] = null;
    setEditFinger1({
      fingerName: editFinger1.fingerName,
      isoTemplate: '',
      bitmapData: '',
      quality: 0,
      samples: [],
    });
  };

  const handleEditScanFinger2 = () =>
    executeFingerScan({
      currentFinger: editFinger2,
      otherFinger: editFinger1,
      excludeEmpId: editingOriginalId || undefined,
      setFinger: setEditFinger2,
      setScanning: setEditIsScanningFp2,
      setErr: setEditErrorMessage,
      cardLabel: 'Backup Touch',
    });

  const handleEditResetFinger2 = () => {
    bgDupPromiseRef.current['Backup Touch'] = null;
    setEditFinger2({
      fingerName: editFinger2.fingerName,
      isoTemplate: '',
      bitmapData: '',
      quality: 0,
      samples: [],
    });
  };

  // Save Edit Employee
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee || !editingOriginalId) return;

    try {
      const cleanId = editingEmployee.id.trim().toUpperCase();
      const cleanName = editingEmployee.name.trim();
      const role: 'Staff' | 'Worker' = editingEmployee.dept.toLowerCase().includes('staff') ? 'Staff' : 'Worker';

      if (!cleanId) {
        setEditErrorMessage('Personnel ID cannot be empty.');
        return;
      }
      if (!cleanName) {
        setEditErrorMessage('Personnel Name cannot be empty.');
        return;
      }

      // Check ID conflict if changed
      if (cleanId !== editingOriginalId.toUpperCase()) {
        const idExists = employees.some(
          (emp) => emp.id.toUpperCase() === cleanId && emp.id.toUpperCase() !== editingOriginalId.toUpperCase()
        );
        if (idExists) {
          soundEngine.playWarningBuzzer();
          setEditErrorMessage(`Personnel ID "${cleanId}" is already taken by another worker.`);
          return;
        }
      }

      const hasFace = Boolean(
        (editingEmployee.face_descriptor && editingEmployee.face_descriptor.length === 128) ||
        (editingEmployee.embedding && editingEmployee.embedding.length === 128)
      );
      const f1HasNew = Boolean(editFinger1.enrolledCaptureId || editFinger1.isoTemplate);
      const f2HasNew = Boolean(editFinger2.enrolledCaptureId || editFinger2.isoTemplate);
      const hasFp = Boolean(
        editFinger1.isPersistedOnServer || editFinger2.isPersistedOnServer || f1HasNew || f2HasNew
      );

      if (!hasFace && !hasFp) {
        soundEngine.playWarningBuzzer();
        setEditErrorMessage('At least one biometric mode (Face ID or Fingerprint Touch ID) must remain registered.');
        return;
      }

      const biometricModes: ('FACE' | 'FINGERPRINT')[] = [];
      if (hasFace) biometricModes.push('FACE');
      if (hasFp) biometricModes.push('FINGERPRINT');

      const sensorLabel = hasFp
        ? editingEmployee.fingerprintSensor || `${capturedSensorMeta.make} ${capturedSensorMeta.model}`.trim()
        : '';

      const activeFaceDesc = editingEmployee.face_descriptor || editingEmployee.embedding || null;
      const updatedPhoto = hasFace ? editingEmployee.photo || '' : '';

      await canteenService.updateEmployee(editingOriginalId, {
        id: cleanId,
        name: cleanName,
        dept: editingEmployee.dept,
        unit: editingEmployee.unit || 'Unit-1',
        role,
        mealEligible: editingEmployee.mealEligible !== false,
        registrationStatus: hasFp ? 'REGISTERED' : 'PENDING',
        photo: updatedPhoto,
        face_descriptor: activeFaceDesc,
        embedding: activeFaceDesc,
        hasFingerprint: hasFp,
        fingerprintSensor: sensorLabel,
        biometricModes,
      });

      if (hasFp) {
        const idRenamed = cleanId !== editingOriginalId.toUpperCase();
        if (f1HasNew || f2HasNew || idRenamed) {
          await canteenService.saveFingerprint({
            employeeId: cleanId,
            previousEmployeeId: editingOriginalId,
            employeeName: cleanName,
            dept: editingEmployee.dept,
        unit: editingEmployee.unit || 'Unit-1',
            mealEligible: editingEmployee.mealEligible !== false,
            sensorMake: capturedSensorMeta.make,
            deviceModel: capturedSensorMeta.model,
            sensorSerialNo: capturedSensorMeta.serialNo,
            adapterType: capturedSensorMeta.adapterType,
            templateFormat: capturedSensorMeta.templateFormat,
            imageWidth: capturedSensorMeta.width,
            imageHeight: capturedSensorMeta.height,
            biometricVersion: 'v3-encrypted',
            finger1: {
              fingerName: editFinger1.fingerName,
              keepExisting: Boolean(editFinger1.isPersistedOnServer && !f1HasNew),
              enrolledCaptureId: editFinger1.enrolledCaptureId || '',
              captureId: editFinger1.enrolledCaptureId || '',
              template: '',
              isoTemplate: editFinger1.enrolledCaptureId || editFinger1.isoTemplate || '',
              templateFormat: capturedSensorMeta.templateFormat,
              bitmapData: '',
              quality: editFinger1.quality || 0,
              samples: (editFinger1.samples || []).map((s) => ({ ...s, bitmapData: '' })),
            },
            finger2: {
              fingerName: editFinger2.fingerName,
              keepExisting: Boolean(editFinger2.isPersistedOnServer && !f2HasNew),
              enrolledCaptureId: editFinger2.enrolledCaptureId || '',
              captureId: editFinger2.enrolledCaptureId || '',
              template: '',
              isoTemplate: editFinger2.enrolledCaptureId || editFinger2.isoTemplate || '',
              templateFormat: capturedSensorMeta.templateFormat,
              bitmapData: '',
              quality: editFinger2.quality || 0,
              samples: (editFinger2.samples || []).map((s) => ({ ...s, bitmapData: '' })),
            },
          } as any);

          if (idRenamed) {
            try {
              await canteenService.deleteFingerprint(editingOriginalId);
            } catch (e) {
              console.warn('Old fingerprint cleanup warning:', e);
            }
          }
        }
      } else {
        try {
          await canteenService.deleteFingerprint(editingOriginalId);
        } catch {
          // ignore if none existed
        }
      }

      soundEngine.playVerificationChime();
      const editedUnit = editingEmployee.unit || 'Unit-1';
      showNotification('success', 'User Updated', `✓ Successfully updated ${cleanName} (${cleanId}) — saved in ${editedUnit}`);
      handleCancelEdit();
      loadEmployees();
      if (onRosterUpdated) onRosterUpdated();
    } catch (err: unknown) {
      console.error('Update Worker error:', err);
      soundEngine.playWarningBuzzer();
      const errM = err instanceof Error ? err.message : 'Update failed';
      setEditErrorMessage(errM);
      showNotification('error', 'Update Failed', errM);
    }
  };

  // Filtered list
  const filteredEmployees = employees.filter((emp) => {
    const q = searchQuery.toLowerCase().trim();
    const matchQuery =
      !q ||
      emp.name.toLowerCase().includes(q) ||
      emp.id.toLowerCase().includes(q) ||
      emp.dept.toLowerCase().includes(q);
    const normalizedRole = emp.role === 'Staff' ? 'Staff' : 'Worker';
    const matchRole = roleFilter === 'ALL' || normalizedRole === roleFilter;
    const matchUnit = unitFilter === 'ALL' || (emp.unit || 'Unit-1') === unitFilter;
    return matchQuery && matchRole && matchUnit;
  });

  if (!isOpen) return null;

  const handleReturnToKiosk = () => {
    stopCamera();
    if (onNavigateToKiosk) {
      onNavigateToKiosk();
    } else {
      onClose();
    }
  };

  const handleLockLogout = () => {
    stopCamera();
    if (onLogout) {
      onLogout();
    } else {
      onClose();
    }
  };

  const handleGoToCounter = () => {
    stopCamera();
    if (onNavigateToStaffScanner) {
      onNavigateToStaffScanner();
    }
  };

  return (
    <div className="w-full h-screen min-h-screen flex flex-row overflow-hidden bg-slate-50 select-none">

      {/* ============================================================= */}
      {/* LEFT SIDEBAR NAVIGATION                                       */}
      {/* ============================================================= */}
      <aside className={`${isSidebarCollapsed ? 'w-16 [&_span]:hidden [&_button]:justify-center [&_button]:px-2' : 'w-64 sm:w-72'} shrink-0 bg-white border-r border-slate-200 flex flex-col justify-between h-full overflow-y-auto z-20 shadow-xs transition-all duration-200`}>
        <div className="flex flex-col">

          {/* 1. Brand & Portal Header */}
          <div className="p-3 sm:p-4 border-b border-slate-100 bg-white flex items-center justify-between gap-2">
            {!isSidebarCollapsed && (
              <div className="flex items-center space-x-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-emerald-600 flex items-center justify-center text-white font-black text-base shadow-sm shadow-emerald-600/30 shrink-0">
                  EE
                </div>
                <div className="min-w-0">
                  <h2 className="font-black text-slate-900 text-sm tracking-tight truncate leading-tight">
                    Esstee Exports
                  </h2>
                  <div className="flex items-center space-x-1.5 mt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    <span className="text-[11px] font-bold text-emerald-800">
                      Admin Portal
                    </span>
                  </div>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed((prev) => !prev)}
              title={isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs shrink-0 cursor-pointer mx-auto"
            >
              {isSidebarCollapsed ? '»' : '«'}
            </button>
          </div>

          {/* 2. Top Quick Actions: Tablet Kiosk, Lock & Logout, Counter View */}
          <div className="p-3 border-b border-slate-100 space-y-1.5 bg-white">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider px-2 py-0.5">
              Quick Actions
            </div>

            {/* Tablet Kiosk Button (Return to first page) */}
            <button
              type="button"
              onClick={handleReturnToKiosk}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-200 text-xs font-bold transition-all shadow-2xs active:scale-95 group cursor-pointer"
              title="Return to Tablet Kiosk (First Page)"
            >
              <div className="flex items-center space-x-2.5">
                <div className="p-1.5 rounded-lg bg-emerald-100/80 text-emerald-700 group-hover:bg-emerald-200 transition-colors">
                  <Tablet className="w-4 h-4" />
                </div>
                <span>Tablet Kiosk</span>
              </div>
              <span className="text-[10px] font-medium text-slate-400 group-hover:text-emerald-700">
                First Page
              </span>
            </button>

            {/* Lock & Logout Button */}
            {onLogout && (
              <button
                type="button"
                onClick={handleLockLogout}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-200 text-xs font-bold transition-all shadow-2xs active:scale-95 group cursor-pointer"
                title="Lock Admin Portal & Logout"
              >
                <div className="flex items-center space-x-2.5">
                  <div className="p-1.5 rounded-lg bg-rose-100/80 text-rose-700 group-hover:bg-rose-200 transition-colors">
                    <Lock className="w-4 h-4" />
                  </div>
                  <span>Lock & Logout</span>
                </div>
                <span className="text-[10px] font-medium text-slate-400 group-hover:text-rose-600">
                  Exit
                </span>
              </button>
            )}

            {/* Counter View Button (When clicked, open that page) */}
            {onNavigateToStaffScanner && (
              <button
                type="button"
                onClick={handleGoToCounter}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 text-xs font-bold transition-all shadow-2xs active:scale-95 group cursor-pointer"
                title="Open Staff Counter Scanner Station"
              >
                <div className="flex items-center space-x-2.5">
                  <div className="p-1.5 rounded-lg bg-indigo-100/80 text-indigo-700 group-hover:bg-indigo-200 transition-colors">
                    <Scan className="w-4 h-4" />
                  </div>
                  <span>Counter View</span>
                </div>
                <span className="text-[10px] font-medium text-slate-400 group-hover:text-indigo-600">
                  Open →
                </span>
              </button>
            )}
          </div>

          {/* 3. Left Sidebar Navigation Tabs */}
          <div className="p-3 space-y-1 bg-white">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider px-2 py-1 mb-0.5">
              Admin Sections
            </div>

            {/* Registered Users Tab */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('registered');
                setIsRegisteringNew(false);
                stopCamera();
              }}
              className={`w-full flex items-center justify-between px-3.5 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer ${activeTab === 'registered'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
            >
              <div className="flex items-center space-x-3">
                <Users className={`w-4 h-4 ${activeTab === 'registered' ? 'text-white' : 'text-slate-500'}`} />
                <span>Registered Users</span>
              </div>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold ${activeTab === 'registered'
                  ? 'bg-emerald-700 text-emerald-100'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                }`}>
                {employees.length}
              </span>
            </button>

            {/* Kitchen Analysis Tab */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('analytics');
                setIsRegisteringNew(false);
                stopCamera();
              }}
              className={`w-full flex items-center space-x-3 px-3.5 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer ${activeTab === 'analytics'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
            >
              <BarChart3 className={`w-4 h-4 ${activeTab === 'analytics' ? 'text-white' : 'text-slate-500'}`} />
              <span>Kitchen Analysis</span>
            </button>

            {/* Food Transport Tab (Positioned right after Kitchen Analysis) */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('transport');
                setIsRegisteringNew(false);
                stopCamera();
              }}
              className={`w-full flex items-center space-x-3 px-3.5 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer ${activeTab === 'transport'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
            >
              <Truck className={`w-4 h-4 ${activeTab === 'transport' ? 'text-white' : 'text-slate-500'}`} />
              <span>Food Transport</span>
            </button>

            {/* Feedback Review Tab */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('feedback');
                setIsRegisteringNew(false);
                stopCamera();
              }}
              className={`w-full flex items-center space-x-3 px-3.5 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer ${activeTab === 'feedback'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
            >
              <MessageSquareHeart className={`w-4 h-4 ${activeTab === 'feedback' ? 'text-white' : 'text-slate-500'}`} />
              <span>Feedback Review</span>
            </button>

            {/* Menu & Timings Tab */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('menu');
                setIsRegisteringNew(false);
                stopCamera();
                setAdminMealSlots(canteenService.getMealSlots());
              }}
              className={`w-full flex items-center space-x-3 px-3.5 py-3 rounded-2xl text-xs font-bold transition-all cursor-pointer ${activeTab === 'menu'
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/30'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
            >
              <UtensilsCrossed className={`w-4 h-4 ${activeTab === 'menu' ? 'text-white' : 'text-slate-500'}`} />
              <span>Menu & Timings</span>
            </button>
          </div>

        </div>
      </aside>

      {/* ============================================================= */}
      {/* MAIN CONTENT AREA                                             */}
      {/* ============================================================= */}
      <div className="flex-1 h-full overflow-y-auto flex flex-col min-w-0 bg-slate-50">

        {/* Top Header of Main Content Area */}
        <div className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between shrink-0 sticky top-0 z-10 shadow-2xs">
          <div>
            <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
              {activeTab === 'registered'
                ? 'Registered Cafeteria Personnel'
                : activeTab === 'analytics'
                  ? 'Kitchen Analysis & Operations Telemetry'
                  : activeTab === 'transport'
                    ? 'Food Transport & Sector Dispatches'
                    : activeTab === 'feedback'
                      ? 'Feedback Review & Analysis'
                      : 'Daily Menu & Serving Timings Management'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeTab === 'registered'
                ? 'Search, review, edit, or enroll registered cafeteria Workers and staff.'
                : activeTab === 'analytics'
                  ? 'Real-time telemetry, consumption curve, and audit clearance ledger.'
                  : activeTab === 'transport'
                    ? 'Manage food transport dispatches to other units and track date-wise analytics.'
                    : activeTab === 'feedback'
                      ? 'Overview of Worker satisfaction ratings, food quality feedback, and suggestions.'
                      : 'Update daily food items in Tamil/English and configure operational timings.'}
            </p>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            <img
              src={`${import.meta.env.BASE_URL}suvayum-logo.png?v=2`}
              alt="Suvayum"
              className="h-14 sm:h-16 w-auto object-contain"
            />
          </div>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 lg:p-8 flex-1">

          {/* ============================================================= */}
          {/* TAB 1: REGISTERED USERS LIST                                  */}
          {/* ============================================================= */}
          {activeTab === 'registered' && (
            <div className="space-y-4">

              {/* Top Bar in Registered Users: Title & NEW REGISTRATION BUTTON */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-slate-900 text-base">
                    Personnel Directory
                  </h3>
                  <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                    {roleFilter !== 'ALL' || unitFilter !== 'ALL' || searchQuery.trim()
                      ? `${filteredEmployees.length} of ${employees.length} Users`
                      : `Total Users: ${employees.length}`}
                  </span>
                  {(roleFilter !== 'ALL' || unitFilter !== 'ALL') && (
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {[roleFilter !== 'ALL' ? roleFilter : null, unitFilter !== 'ALL' ? unitFilter : null]
                        .filter(Boolean)
                        .join(' • ')}
                    </span>
                  )}
                </div>

                {/* Prominent New Registration Button at the Top */}
                <button
                  type="button"
                  onClick={() => {
                    setEditingEmployee(null);
                    setIsRegisteringNew(true);
                    loadEmployees();
                    if (!formData.id) {
                      setFormData((prev) => ({
                        ...prev,
                        id: `EMP-${1000 + employees.length + 1}`,
                      }));
                    }
                  }}
                  className="flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/25 transition-all active:scale-95 cursor-pointer ml-auto"
                  title="Enroll a new worker or staff with biometric touch recognition"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>+ New Registration</span>
                </button>
              </div>

              {/* Search & Filter Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[240px]">
                  <Search className="w-4 h-4 absolute left-3.5 top-1/2 transform -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by Name, Worker ID, or Department..."
                    className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="flex items-center space-x-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
                  <button
                    onClick={() => setRoleFilter('ALL')}
                    className={`px-3 py-1 rounded-lg font-bold transition-all ${roleFilter === 'ALL' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                      }`}
                  >
                    All Roles
                  </button>
                  <button
                    onClick={() => setRoleFilter('Worker')}
                    className={`px-3 py-1 rounded-lg font-bold transition-all ${roleFilter === 'Worker' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-500'
                      }`}
                  >
                    Worker
                  </button>
                  <button
                    onClick={() => setRoleFilter('Staff')}
                    className={`px-3 py-1 rounded-lg font-bold transition-all ${roleFilter === 'Staff' ? 'bg-white text-purple-700 shadow-2xs' : 'text-slate-500'
                      }`}
                  >
                    Staff
                  </button>
                  <select
                    value={unitFilter}
                    onChange={(e) => setUnitFilter(e.target.value)}
                    className="ml-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700 focus:outline-none cursor-pointer"
                  >
                    <option value="ALL">All Units</option>
                    {['Unit-1', 'Unit-2', 'Texplus', 'Embroidery'].map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* User Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {isLoadingRoster && filteredEmployees.length === 0 ? (
                  <div className="col-span-2 text-center py-12 px-4 bg-slate-50 rounded-2xl border border-slate-200 flex flex-col items-center justify-center gap-3">
                    <Loader2 className="w-8 h-8 animate-spin text-emerald-600" />
                    <div className="text-xs font-bold text-slate-700">Loading registered workers from database...</div>
                  </div>
                ) : filteredEmployees.length === 0 ? (
                  <div className="col-span-2 text-center py-12 px-4 bg-slate-50 rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center gap-2.5">
                    <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                      <UserPlus className="w-6 h-6" />
                    </div>
                    <h4 className="font-bold text-slate-800 text-sm">No Users Registered Yet</h4>
                    <p className="text-xs text-slate-500 max-w-sm">
                      Your database and canteen roster are ready. Click below to register personnel.
                    </p>
                    <button
                      type="button"
                      onClick={() => setIsRegisteringNew(true)}
                      className="mt-1 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all active:scale-95"
                    >
                      + Register First Employee
                    </button>
                  </div>
                ) : (
                  filteredEmployees.map((emp) => {
                    const hasFaceBiometric = Boolean(
                      emp.biometricModes?.includes('FACE') ||
                      (emp.face_descriptor && emp.face_descriptor.length === 128) ||
                      (emp.embedding && emp.embedding.length === 128)
                    );
                    const hasFpBiometric = Boolean(emp.hasFingerprint || emp.fingerprints);

                    return (
                      <div
                        key={emp.id}
                        className="p-4 bg-white hover:bg-slate-50/60 rounded-2xl border border-slate-200 transition-all flex items-center justify-between gap-3 shadow-2xs group"
                      >
                        <div className="flex items-center space-x-3 min-w-0">
                          {emp.photo ? (
                            <img
                              src={emp.photo}
                              alt={emp.name}
                              className="w-12 h-12 rounded-full object-cover border-2 border-emerald-600 shadow-xs shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-slate-100 border-2 border-slate-300 flex items-center justify-center text-slate-400 shrink-0">
                              <User className="w-6 h-6" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center space-x-2">
                              <h4 className="font-bold text-slate-900 text-sm truncate">
                                {emp.name}
                              </h4>
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase border font-mono ${emp.role === 'Staff'
                                    ? 'bg-purple-50 text-purple-700 border-purple-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  }`}
                              >
                                {emp.role === 'Staff' ? 'Staff' : 'Worker'}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 truncate mt-0.5 font-mono">
                              <span className="font-semibold text-slate-700">{emp.id}</span> •{' '}
                              <span className="font-sans">{emp.unit || 'Unit-1'}</span>
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              {hasFaceBiometric && (
                                <span className="inline-flex items-center gap-1 text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                                  <Camera className="w-2.5 h-2.5" />
                                  <span>Face</span>
                                </span>
                              )}
                              {hasFpBiometric && (
                                <span className="inline-flex items-center gap-1 text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <FingerprintIcon className="w-2.5 h-2.5" />
                                  <span>Touch ID</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Action Buttons: Edit & Delete */}
                        <div className="flex items-center space-x-1 shrink-0">
                          <button
                            onClick={() => handleStartEdit(emp)}
                            title="Edit User Details"
                            className="p-2 rounded-xl text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 border border-slate-200 transition-colors cursor-pointer"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteEmployee(emp.id, emp.name)}
                            title="Delete User"
                            className="p-2 rounded-xl text-slate-400 hover:text-rose-700 hover:bg-rose-50 border border-slate-200 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

            </div>
          )}

          {/* ============================================================= */}
          {/* TAB 2: KITCHEN ANALYTICS & OPERATIONS                         */}
          {/* ============================================================= */}
          {activeTab === 'analytics' && (
            <div className="py-1">
              <KitchenAnalyticsView />
            </div>
          )}

          {/* ============================================================= */}
          {/* TAB 3: FOOD TRANSPORT & SECTOR DISPATCHES                     */}
          {/* ============================================================= */}
          {activeTab === 'transport' && (
            <div className="py-1">
              <FoodTransportView />
            </div>
          )}

          {/* ============================================================= */}
          {/* TAB 4: FEEDBACK REVIEW & SENTIMENT ANALYSIS                   */}
          {/* ============================================================= */}
          {activeTab === 'feedback' && (
            <div className="py-1">
              <FeedbackReviewView />
            </div>
          )}

          {/* ============================================================= */}
          {/* TAB 4: DAILY MENU & SERVING TIMINGS MANAGEMENT               */}
          {/* ============================================================= */}
          {activeTab === 'menu' && (
            <div className="flex flex-col gap-5 py-1">
              {adminMealSlots.length === 0 && <SectionSkeleton label="Loading Menu & Timings..." />}
              {/* Header Info */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <div>
                  <h4 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                    <UtensilsCrossed className="w-4 h-4 text-emerald-600" />
                    <span>Daily Menu & Serving Timings Configuration</span>
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    உணவு பட்டியல் & பரிமாறும் நேரம் மாற்றுதல். Enter food items in Tamil or English.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
                    <span className="text-[11px] font-bold text-slate-600">Menu Date:</span>
                    <input
                      type="date"
                      value={menuDate}
                      onChange={(e) => handleMenuDateChange(e.target.value)}
                      className="text-xs font-bold text-slate-900 focus:outline-none bg-transparent"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowParticularsSettings(true)}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Particulars Settings</span>
                  </button>
                  {isMenuSavedToast && (
                    <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl flex items-center gap-1.5 animate-in fade-in">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>Menu saved for {menuDate}!</span>
                    </span>
                  )}
                </div>
              </div>

              {showParticularsSettings && (
                <div className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-5 flex flex-col gap-4">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                        <Settings className="w-4 h-4 text-emerald-600" />
                        <span>Available Food Particulars (Kiosk)</span>
                      </h4>
                      <button
                        type="button"
                        onClick={() => setShowParticularsSettings(false)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-500">
                      Select which food particulars appear on the Kiosk token selection screen.
                    </p>
                    <div className="flex flex-col gap-2">
                      {[
                        { key: 'Tiffin', label: 'Tiffin (காலை உணவு)' },
                        { key: 'Morning Tea/Snacks', label: 'Morning Tea & Snacks (காலை தேநீர் & ஸ்நாக்ஸ்)' },
                        { key: 'Lunch', label: 'Lunch (மதிய உணவு)' },
                        { key: 'Tea/Snacks', label: 'Evening Tea & Snacks (தேநீர் & ஸ்நாக்ஸ்)' },
                        { key: 'Dinner', label: 'Dinner (இரவு உணவு)' },
                      ].map((item) => (
                        <label
                          key={item.key}
                          className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer hover:bg-slate-100"
                        >
                          <span className="text-xs font-bold text-slate-800">{item.label}</span>
                          <input
                            type="checkbox"
                            checked={Boolean(enabledParticulars[item.key])}
                            onChange={(e) =>
                              setEnabledParticulars((prev) => ({
                                ...prev,
                                [item.key]: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 accent-emerald-600 cursor-pointer"
                          />
                        </label>
                      ))}
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowParticularsSettings(false)}
                        className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          localStorage.setItem('suvayum_enabled_particulars', JSON.stringify(enabledParticulars));
                          // Ensure enabled particulars exist in adminMealSlots (e.g. Dinner, Morning Tea/Snacks)
                          const extras: Record<string, MealSlotConfig> = {
                            'Morning Tea/Snacks': {
                              name: 'Morning Tea/Snacks' as any,
                              tamilDisplayName: 'காலை தேநீர் & ஸ்நாக்ஸ்',
                              displayName: 'Morning Tea & Snacks',
                              emoji: '☕',
                              category: 'Snacks',
                              description: 'Morning Tea & Snacks',
                              isEligible: true,
                              startTime: '10:00',
                              endTime: '11:00',
                              rate: 7,
                              menu: 'வடை, சமோசா, ஸ்பெஷல் டீ',
                              items: ['வடை', 'சமோசா', 'ஸ்பெஷல் டீ'],
                              isActive: true,
                            } as unknown as MealSlotConfig,
                            Dinner: {
                              name: 'Dinner' as any,
                              tamilDisplayName: 'இரவு உணவு',
                              displayName: 'Dinner',
                              emoji: '🌙',
                              category: 'Dinner',
                              description: 'Dinner',
                              isEligible: true,
                              startTime: '19:30',
                              endTime: '21:30',
                              rate: 40,
                              menu: 'சப்பாத்தி, குருமா, சாதம், ரசம்',
                              items: ['சப்பாத்தி', 'குருமா', 'சாதம்', 'ரசம்'],
                              isActive: true,
                            } as unknown as MealSlotConfig,
                          };
                          let updatedSlots = [...adminMealSlots];
                          Object.entries(extras).forEach(([key, defSlot]) => {
                            if (enabledParticulars[key] && !updatedSlots.some((s) => s.name === key)) {
                              updatedSlots.push(defSlot);
                            }
                          });
                          setAdminMealSlots(updatedSlots);
                          await canteenService.updateMealSlots(updatedSlots);
                          window.dispatchEvent(new Event('suvayum_particulars_updated'));
                          try {
                            await fetch('/api/settings/particulars', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ particulars: enabledParticulars }),
                            });
                          } catch {
                            // ignore
                          }
                          setShowParticularsSettings(false);
                        }}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Save Particulars
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Slot Switcher Pills */}
              <div className="flex items-center space-x-2 bg-slate-100 p-1.5 rounded-2xl border border-slate-200 overflow-x-auto">
                {adminMealSlots
                  .filter((s) => enabledParticulars[s.name] !== false)
                  .map((s) => {
                  const isCurrent = s.name === activeAdminSlot;
                  return (
                    <button
                      key={s.name}
                      type="button"
                      onClick={() => setActiveAdminSlot(s.name)}
                      className={`flex items-center space-x-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${isCurrent
                          ? 'bg-white text-emerald-700 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      <span>{s.emoji}</span>
                      <span>{s.name}</span>
                      {s.tamilDisplayName && (
                        <span className="text-[10px] text-slate-400 font-normal">
                          ({s.tamilDisplayName})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Active Slot Editor Box */}
              {(() => {
                const currentSlot = adminMealSlots.find((s) => s.name === activeAdminSlot) || adminMealSlots[0];
                if (!currentSlot) return null;

                const updateCurrent = (field: keyof MealSlotConfig, val: unknown) => {
                  setAdminMealSlots((prev) =>
                    prev.map((s) => (s.name === currentSlot.name ? { ...s, [field]: val } : s))
                  );
                  setIsMenuSavedToast(false);
                };

                const appendDish = (dish: string) => {
                  const curr = currentSlot.description.trim();
                  updateCurrent('description', curr ? `${curr}, ${dish}` : dish);
                };

                const handleSaveMenu = async () => {
                  const todayStr = new Date().toISOString().slice(0, 10);
                  if (menuDate === todayStr) {
                    await canteenService.updateMealSlots(adminMealSlots);
                  }
                  try {
                    await fetch('/api/menu-by-date', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ date: menuDate, slots: adminMealSlots }),
                    });
                  } catch {
                    // ignore
                  }
                  soundEngine.playVerificationChime();
                  setIsMenuSavedToast(true);
                  setTimeout(() => setIsMenuSavedToast(false), 3000);
                };

                const quickTamilDishes: Record<string, string[]> = {
                  Tiffin: ['இட்லி, சாம்பார், சட்னி', 'மெதுவடை', 'வெண் பொங்கல்', 'பூரி மசாலா', 'மசால் தோசை', 'ஃபில்டர் காபி'],
                  Lunch: ['சாம்பார் சாதம்', 'காய்கறி கூட்டு, பொரியல்', 'ரசம், மோர்', 'அப்பளம்', 'சப்பாத்தி குருமா', 'பாயாசம்'],
                  'Tea/Snacks': ['ஸ்பெஷல் மசாலா டீ', 'ஃபில்டர் காபி', 'வெங்காய பக்கோடா', 'சூடான சமோசா', 'மெது பஜ்ஜி', 'புதினா சட்னி'],
                };

                return (
                  <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col gap-4 shadow-sm">
                    {/* Header with Active Toggle */}
                    <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                      <div className="flex items-center space-x-2.5">
                        <span className="text-2xl">{currentSlot.emoji}</span>
                        <div>
                          <h5 className="font-bold text-slate-900 text-sm">
                            {currentSlot.name}
                            {currentSlot.tamilDisplayName && ` (${currentSlot.tamilDisplayName})`}
                          </h5>
                          <span className="text-[10px] text-slate-400 font-mono">
                            Category: {currentSlot.category}
                          </span>
                        </div>
                      </div>

                      <label className="flex items-center space-x-2 cursor-pointer bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700">
                        <input
                          type="checkbox"
                          checked={currentSlot.isActive !== false}
                          onChange={(e) => updateCurrent('isActive', e.target.checked)}
                          className="rounded text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>Active Session</span>
                      </label>
                    </div>

                    {/* Serving Timing (From - To) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label className="text-xs font-bold text-slate-700 flex items-center space-x-1">
                          <Clock className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Serving Start Time (From)</span>
                        </label>
                        <input
                          type="time"
                          value={currentSlot.startTime}
                          onChange={(e) => updateCurrent('startTime', e.target.value)}
                          className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white"
                        />
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label className="text-xs font-bold text-slate-700 flex items-center space-x-1">
                          <Clock className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Serving End Time (To)</span>
                        </label>
                        <input
                          type="time"
                          value={currentSlot.endTime}
                          onChange={(e) => updateCurrent('endTime', e.target.value)}
                          className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white"
                        />
                      </div>
                    </div>

                    {/* Food Menu Items Textarea */}
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-900 flex items-center space-x-1.5">
                          <Languages className="w-4 h-4 text-emerald-600" />
                          <span>Menu Items (Type in Tamil or English / தமிழ் அல்லது English)</span>
                        </label>
                        <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          UTF-8 Unicode
                        </span>
                      </div>
                      <textarea
                        rows={3}
                        value={currentSlot.description}
                        onChange={(e) => updateCurrent('description', e.target.value)}
                        placeholder="எ.கா: இட்லி, வடை, சாம்பார், காபி / Idli, Vada, Sambar, Coffee"
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white leading-relaxed"
                      />

                      {/* Quick Tamil Dish Chips */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-amber-500" />
                          <span>Add dish:</span>
                        </span>
                        {(quickTamilDishes[currentSlot.name] || quickTamilDishes.Tiffin || []).map((dish) => (
                          <button
                            key={dish}
                            type="button"
                            onClick={() => appendDish(dish)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 text-slate-700 text-xs font-medium border border-slate-200 transition-colors cursor-pointer"
                          >
                            + {dish}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Meal Cost & Save Button */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                      <div>
                        {/* Meal Cost / Rate */}
                        <div className="flex items-center space-x-2 text-xs font-bold text-slate-800 bg-emerald-50/70 border border-emerald-200 px-3 py-1.5 rounded-xl">
                          <span className="w-5 h-5 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-black text-xs font-mono">₹</span>
                          <span>Meal Cost (விலை):</span>
                          <span className="font-bold text-slate-700 font-mono">₹</span>
                          <input
                            type="number"
                            min="0"
                            value={currentSlot.rate ?? currentSlot.cost ?? 40}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10) || 0;
                              updateCurrent('rate', val);
                              updateCurrent('cost', val);
                            }}
                            className="w-20 bg-white border border-emerald-300 rounded-lg px-2 py-1 text-xs font-mono font-black text-slate-900 text-right focus:outline-none focus:ring-1 focus:ring-emerald-500 shadow-2xs"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveMenu}
                        className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center space-x-2 active:scale-95 cursor-pointer"
                      >
                        <Save className="w-4 h-4" />
                        <span>Save & Broadcast Menu</span>
                      </button>
                    </div>

                  </div>
                );
              })()}

            </div>
          )}

        </div>
      </div>

      {/* ============================================================= */}
      {/* NEW WORKER REGISTRATION MODAL (DUAL BIOMETRICS)               */}
      {/* ============================================================= */}
      {isRegisteringNew && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-6xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden relative animate-in zoom-in-95 duration-200">

            {/* Registering Overlay Spinner Popup */}
            {isSubmitting && (
              <div className="absolute inset-0 z-30 bg-white/90 backdrop-blur-xs rounded-3xl flex flex-col items-center justify-center gap-3 animate-in fade-in">
                <div className="relative flex items-center justify-center">
                  <div className="w-16 h-16 rounded-full border-4 border-emerald-200 border-t-emerald-600 animate-spin" />
                  <FingerprintIcon className="w-7 h-7 text-emerald-600 absolute animate-pulse" />
                </div>
                <div className="text-center">
                  <h4 className="text-base font-black text-slate-900 tracking-tight">
                    Registering Worker...
                  </h4>
                  <p className="text-xs text-slate-500 mt-1 font-medium">
                    Encrypting multi-angle touch templates & syncing central database...
                  </p>
                </div>
              </div>
            )}

            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm shadow-emerald-600/30">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-base sm:text-lg tracking-tight">
                    Worker Registration & Biometric Enrollment
                  </h3>
                  <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Enroll Face ID, Fingerprint Touch ID, or both for instant cafeteria verification.</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <span
                  className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-mono text-xs font-bold border ${hwPhase === 'initializing'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : hwStatus.connected
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${hwPhase === 'initializing'
                        ? 'bg-amber-500 animate-pulse'
                        : hwStatus.connected
                          ? 'bg-emerald-500 animate-pulse'
                          : 'bg-rose-500'
                      }`}
                  />
                  <span>
                    {hwPhase === 'initializing'
                      ? 'Initializing'
                      : hwStatus.connected
                        ? 'Sensor Connected'
                        : 'Sensor Disconnected'}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={hwBusy}
                  onClick={handleConnectScanner}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  <PlugZap className="w-3.5 h-3.5" />
                  <span>Connect Sensor</span>
                </button>
                <span className="text-xs font-mono font-black px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200">
                  {formData.id}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsRegisteringNew(false);
                    stopCamera();
                    setErrorMessage(null);
                    setSuccessMessage(null);
                  }}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                  title="Close (Esc)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* In-Modal Alerts */}
            {successMessage && (
              <div className="mx-6 mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center space-x-2 text-xs font-bold text-emerald-800 animate-in fade-in shrink-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{successMessage}</span>
              </div>
            )}
            {errorMessage && (
              <div className="mx-6 mt-3 p-3 bg-rose-50 border border-rose-200 rounded-2xl flex items-center space-x-2 text-xs font-bold text-rose-800 animate-in fade-in shrink-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Modal Body */}
            <form onSubmit={handleRegisterSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1 bg-slate-50/50">

                {/* 1. Worker Profile Information (Horizontal 3-Col Card) */}
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-3">
                  <div className="flex items-center space-x-2 text-xs font-bold text-slate-700">
                    <User className="w-4 h-4 text-emerald-600" />
                    <span>Worker Information</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
                    {/* Full Name */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Full Name *
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={formData.name}
                          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                          placeholder="e.g. Ananya Roy"
                          className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white font-medium"
                          required
                        />
                      </div>
                    </div>

                    {/* Worker ID */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Worker ID *
                      </label>
                      <div className="relative">
                        <Hash className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={formData.id}
                          onFocus={() => {
                            if (/^(EMP|STF)-/i.test(formData.id)) {
                              setFormData({ ...formData, id: '' });
                            }
                          }}
                          onChange={(e) => setFormData({ ...formData, id: e.target.value.toUpperCase() })}
                          placeholder="e.g. EMP-1011"
                          className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white font-bold"
                          required
                        />
                      </div>
                    </div>

                    {/* Department / Role */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Department / Role *
                      </label>
                      <select
                        value={formData.dept}
                        onChange={(e) => handleDeptChange(e.target.value)}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white font-bold"
                      >
                        {DEPARTMENTS.map((dept) => (
                          <option key={dept} value={dept}>
                            {dept}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Unit */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Unit *
                      </label>
                      <select
                        value={(formData as any).unit || 'Unit-1'}
                        onChange={(e) => setFormData({ ...formData, unit: e.target.value } as any)}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white font-bold"
                      >
                        {['Unit-1', 'Unit-2', 'Texplus', 'Embroidery'].map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Loading indicator while fetching worker roster */}
                {isLoadingRoster && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 flex items-center justify-center gap-2.5 text-xs font-bold text-emerald-800 animate-in fade-in">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                    <span>Fetching worker data from database...</span>
                  </div>
                )}

                {/* 2. Step-by-Step Biometric Enrollment: First choose Face or Fingerprint */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center space-x-2 text-xs font-bold text-slate-700">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span>Select Biometric Mode</span>
                    </div>
                    <span className="text-[11px] font-medium text-slate-500 font-mono">
                      {regBiometricMode === 'face'
                        ? formData.face_descriptor?.length === 128
                          ? 'Face Enrolled'
                          : 'Face Selected'
                        : 'Primary & Secondary Touch'}
                    </span>
                  </div>

                  {/* Two Option Selector: 1. Face | 2. Fingerprint */}
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setRegBiometricMode('face')}
                      className={`p-3 rounded-2xl border-2 flex items-center gap-3 text-left transition-all cursor-pointer ${regBiometricMode === 'face'
                          ? 'border-purple-500 bg-purple-50/70 shadow-xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                    >
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${regBiometricMode === 'face' ? 'bg-purple-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                        <Camera className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-black text-slate-900">1. Face Recognition</div>
                        <div className="text-[10px] text-slate-500">Camera / Photo 128D</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRegBiometricMode('fingerprint')}
                      className={`p-3 rounded-2xl border-2 flex items-center gap-3 text-left transition-all cursor-pointer ${regBiometricMode === 'fingerprint'
                          ? 'border-emerald-500 bg-emerald-50/70 shadow-xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                    >
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${regBiometricMode === 'fingerprint' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                        <FingerprintIcon className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-black text-slate-900">2. Fingerprint Touch ID</div>
                        <div className="text-[10px] text-slate-500">Primary + Secondary (Top 2/3)</div>
                      </div>
                    </button>
                  </div>

                  {regBiometricMode === 'face' ? (
                    <div className="max-w-md mx-auto">
                      <FaceEnrollmentCard
                        photo={formData.photo}
                        descriptor={formData.face_descriptor}
                        onCaptured={(photoUrl, descriptor) =>
                          setFormData((prev) => ({
                            ...prev,
                            photo: photoUrl,
                            face_descriptor: descriptor,
                          }))
                        }
                        onReset={() =>
                          setFormData((prev) => ({
                            ...prev,
                            photo: '',
                            face_descriptor: null,
                          }))
                        }
                        existingEmployees={employees}
                        currentEmpId={formData.id}
                        onNotify={showNotification}
                        onError={setErrorMessage}
                      />
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <MultiSampleFingerCard
                        cardTitle="Primary Touch"
                        finger={finger1}
                        onNameChange={(name) => setFinger1({ ...finger1, fingerName: name })}
                        onScan={handleScanFinger1}
                        onReset={handleResetFinger1}
                        isScanning={isScanningFp1}
                        isDeviceConnected={hwStatus.connected}
                        themeColor="emerald"
                        fingerOptions={FINGER_OPTIONS}
                      />
                      <MultiSampleFingerCard
                        cardTitle="Secondary Touch"
                        finger={finger2}
                        onNameChange={(name) => setFinger2({ ...finger2, fingerName: name })}
                        onScan={handleScanFinger2}
                        onReset={handleResetFinger2}
                        isScanning={isScanningFp2}
                        isDeviceConnected={hwStatus.connected}
                        themeColor="blue"
                        fingerOptions={FINGER_OPTIONS}
                      />
                    </div>
                  )}
                </div>

              </div>

              {/* Modal Footer Bar */}
              <div className="px-6 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
                {/* Left: Enrollment Checklist */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border ${formData.face_descriptor?.length === 128
                        ? 'bg-purple-50 text-purple-800 border-purple-300'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                  >
                    <span>Face: {formData.face_descriptor?.length === 128 ? 'Ready' : 'Optional'}</span>
                    {formData.face_descriptor?.length === 128 && <CheckCircle2 className="w-3.5 h-3.5 text-purple-600" />}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border ${(finger1.samples?.length || 0) >= 3
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                  >
                    <span>Primary: {finger1.samples?.length || 0}/3</span>
                    {(finger1.samples?.length || 0) >= 3 && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border ${(finger2.samples?.length || 0) >= 3
                        ? 'bg-blue-50 text-blue-800 border-blue-300'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                  >
                    <span>Backup: {finger2.samples?.length || 0}/3</span>
                    {(finger2.samples?.length || 0) >= 3 && <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />}
                  </span>
                </div>

                {/* Right: Actions */}
                <div className="flex items-center space-x-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRegisteringNew(false);
                      stopCamera();
                    }}
                    className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black shadow-md shadow-emerald-600/30 flex items-center space-x-2 transition-all transform active:scale-95 disabled:opacity-60 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Registering Worker...</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-4 h-4" />
                        <span>Complete Registration</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* EDIT WORKER MODAL (DUAL BIOMETRICS RESCAN & FACE UPDATE)      */}
      {/* ============================================================= */}
      {editingEmployee && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-6xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden relative animate-in zoom-in-95 duration-200">

            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shadow-indigo-600/30">
                  <Edit2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-base sm:text-lg tracking-tight">
                    Edit Worker: {editingEmployee.name}
                  </h3>
                  <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>Update worker details and re-enroll multi-angle biometric touches if required.</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <span
                  className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-mono text-xs font-bold border ${hwPhase === 'initializing'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : hwStatus.connected
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${hwPhase === 'initializing'
                        ? 'bg-amber-500 animate-pulse'
                        : hwStatus.connected
                          ? 'bg-emerald-500 animate-pulse'
                          : 'bg-rose-500'
                      }`}
                  />
                  <span>
                    {hwPhase === 'initializing'
                      ? 'Initializing'
                      : hwStatus.connected
                        ? 'Sensor Connected'
                        : 'Sensor Disconnected'}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={hwBusy}
                  onClick={handleConnectScanner}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  <PlugZap className="w-3.5 h-3.5" />
                  <span>Connect Sensor</span>
                </button>
                <span className="text-xs font-mono font-black px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200">
                  {editingEmployee.id}
                </span>
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                  title="Close (Esc)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* In-Modal Alerts */}
            {editErrorMessage && (
              <div className="mx-6 mt-3 p-3 bg-rose-50 border border-rose-200 rounded-2xl flex items-center space-x-2 text-xs font-bold text-rose-800 animate-in fade-in shrink-0">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{editErrorMessage}</span>
              </div>
            )}

            {/* Modal Body */}
            <form onSubmit={handleSaveEdit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1 bg-slate-50/50">

                {/* 1. Worker Identity Card */}
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-3">
                  <div className="flex items-center space-x-2 text-xs font-bold text-slate-700">
                    <User className="w-4 h-4 text-indigo-600" />
                    <span>Worker Identity & Role</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
                    {/* Full Name */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Full Name *
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={editingEmployee.name}
                          onChange={(e) => setEditingEmployee({ ...editingEmployee, name: e.target.value })}
                          placeholder="e.g. Ananya Roy"
                          className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-medium"
                          required
                        />
                      </div>
                    </div>

                    {/* Worker ID */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Worker ID *
                      </label>
                      <div className="relative">
                        <Hash className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={editingEmployee.id}
                          onChange={(e) => setEditingEmployee({ ...editingEmployee, id: e.target.value.toUpperCase() })}
                          placeholder="e.g. EMP-1011"
                          className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-bold"
                          required
                        />
                      </div>
                    </div>

                    {/* Department */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Department / Role *
                      </label>
                      <select
                        value={editingEmployee.dept}
                        onChange={(e) => setEditingEmployee({ ...editingEmployee, dept: e.target.value })}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-bold"
                      >
                        {DEPARTMENTS.map((dept) => (
                          <option key={dept} value={dept}>
                            {dept}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Unit */}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Unit *
                      </label>
                      <select
                        value={editingEmployee.unit || 'Unit-1'}
                        onChange={(e) => setEditingEmployee({ ...editingEmployee, unit: e.target.value })}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-bold"
                      >
                        {['Unit-1', 'Unit-2', 'Texplus', 'Embroidery'].map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* 2. Dual-Mode Biometric Update Section */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center space-x-2 text-xs font-bold text-slate-700">
                      <ShieldCheck className="w-4 h-4 text-indigo-600" />
                      <span>Biometric Update — Face ID and/or Touch ID (Either Mode Required)</span>
                    </div>
                    <span className="text-[11px] font-medium text-slate-500 font-mono">
                      {(editingEmployee.face_descriptor || editingEmployee.embedding)?.length === 128 ? 'Face Enrolled' : 'No Face'} •{' '}
                      {(editFinger1.samples?.length || 0) + (editFinger2.samples?.length || 0)}/6 Taps
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {/* Face ID Card */}
                    <FaceEnrollmentCard
                      photo={
                        (editingEmployee.face_descriptor || editingEmployee.embedding)?.length === 128
                          ? editingEmployee.photo || ''
                          : ''
                      }
                      descriptor={editingEmployee.face_descriptor || editingEmployee.embedding}
                      onCaptured={(photoUrl, descriptor) =>
                        setEditingEmployee((prev) =>
                          prev
                            ? {
                              ...prev,
                              photo: photoUrl,
                              face_descriptor: descriptor,
                              embedding: descriptor,
                            }
                            : null
                        )
                      }
                      onReset={() =>
                        setEditingEmployee((prev) =>
                          prev
                            ? {
                              ...prev,
                              photo: '',
                              face_descriptor: null,
                              embedding: null,
                            }
                            : null
                        )
                      }
                      existingEmployees={employees}
                      currentEmpId={editingOriginalId || editingEmployee.id}
                      onNotify={showNotification}
                      onError={setEditErrorMessage}
                    />

                    {/* Primary Touch Card */}
                    <MultiSampleFingerCard
                      cardTitle="Primary Touch"
                      finger={editFinger1}
                      onNameChange={(name) => setEditFinger1({ ...editFinger1, fingerName: name })}
                      onScan={handleEditScanFinger1}
                      onReset={handleEditResetFinger1}
                      isScanning={editIsScanningFp1}
                      isDeviceConnected={hwStatus.connected}
                      themeColor="emerald"
                      fingerOptions={FINGER_OPTIONS}
                    />

                    {/* Backup Touch Card */}
                    <MultiSampleFingerCard
                      cardTitle="Backup Touch"
                      finger={editFinger2}
                      onNameChange={(name) => setEditFinger2({ ...editFinger2, fingerName: name })}
                      onScan={handleEditScanFinger2}
                      onReset={handleEditResetFinger2}
                      isScanning={editIsScanningFp2}
                      isDeviceConnected={hwStatus.connected}
                      themeColor="blue"
                      fingerOptions={FINGER_OPTIONS}
                    />
                  </div>
                </div>

              </div>

              {/* Modal Footer Bar */}
              <div className="px-6 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border ${(editingEmployee.face_descriptor || editingEmployee.embedding)?.length === 128
                        ? 'bg-purple-50 text-purple-800 border-purple-300'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                  >
                    <span>
                      Face: {(editingEmployee.face_descriptor || editingEmployee.embedding)?.length === 128 ? 'Ready' : 'Optional'}
                    </span>
                    {(editingEmployee.face_descriptor || editingEmployee.embedding)?.length === 128 && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-purple-600" />
                    )}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border ${(editFinger1.samples?.length || 0) >= 3
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                  >
                    <span>Primary: {editFinger1.samples?.length || 0}/3</span>
                    {(editFinger1.samples?.length || 0) >= 3 && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold border ${(editFinger2.samples?.length || 0) >= 3
                        ? 'bg-blue-50 text-blue-800 border-blue-300'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                  >
                    <span>Backup: {editFinger2.samples?.length || 0}/3</span>
                    {(editFinger2.samples?.length || 0) >= 3 && <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />}
                  </span>
                </div>

                <div className="flex items-center space-x-2 ml-auto">
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-md shadow-indigo-600/30 flex items-center space-x-2 transition-all transform active:scale-95 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Save Changes</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* TOP-RIGHT FLOATING NOTIFICATION POPUP (TOAST)                 */}
      {/* ============================================================= */}
      {notification && (
        <div className="fixed top-5 right-5 z-[100] max-w-sm sm:max-w-md w-full pointer-events-auto transition-all animate-in slide-in-from-top-4 fade-in duration-200">
          <div
            className={`p-4 rounded-2xl border shadow-2xl flex items-start gap-3 backdrop-blur-md ${notification.type === 'success'
                ? 'bg-emerald-950/95 text-white border-emerald-500/50 shadow-emerald-950/40'
                : notification.type === 'error'
                  ? 'bg-rose-950/95 text-white border-rose-500/50 shadow-rose-950/40'
                  : notification.type === 'warning'
                    ? 'bg-amber-950/95 text-white border-amber-500/50 shadow-amber-950/40'
                    : 'bg-slate-900/95 text-white border-blue-500/50 shadow-slate-950/40'
              }`}
          >
            {/* Status Icon */}
            <div className="shrink-0 mt-0.5">
              {notification.type === 'success' && <CheckCircle2 className="w-5 h-5 text-emerald-400" />}
              {notification.type === 'error' && <AlertTriangle className="w-5 h-5 text-rose-400" />}
              {notification.type === 'warning' && <AlertCircle className="w-5 h-5 text-amber-400" />}
              {notification.type === 'info' && <Info className="w-5 h-5 text-blue-400" />}
            </div>

            {/* Notification Body */}
            <div className="flex-1 min-w-0">
              <h4 className="text-xs font-black tracking-wide uppercase text-slate-200 mb-0.5">
                {notification.title}
              </h4>
              <p className="text-xs font-medium text-slate-100 leading-relaxed break-words">
                {notification.message}
              </p>
            </div>

            {/* Dismiss Button */}
            <button
              onClick={() => setNotification(null)}
              className="shrink-0 text-slate-400 hover:text-white p-1 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

    </div>
  );
};