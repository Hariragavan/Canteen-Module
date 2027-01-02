import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Employee, FingerprintRecord, MealSlotConfig, MealSlotName, Order } from '../../types';
import { canteenService, DEFAULT_MEAL_SLOTS } from '../../services/canteenService';
import { apiClient, getApiBaseUrl } from '../../services/apiClient';
import { soundEngine } from '../../services/soundEngine';
import { FingerprintScannerHUD } from './FingerprintScannerHUD';
import { FaceScannerHUD, type FaceScannerHUDHandle } from './FaceScannerHUD';
import { ThermalReceipt, type ThermalReceiptHandle } from '../printer/ThermalReceipt';
import {
  Printer,
  AlertTriangle,
  CheckCircle,
  Clock,
  BadgeCheck,
  Maximize,
  Minimize,
  User,
  Check,
  RotateCcw,
  Calendar,
  UtensilsCrossed,
  Building,
  Camera,
  Fingerprint as FingerprintIcon,
  ChevronUp,
  ChevronDown,
  Star,
} from 'lucide-react';
import { FeedbackModal } from '../modals/FeedbackModal';

interface TabletKioskViewProps {
  onNavigateToStaffScanner?: (orderUuid: string) => void;
  onOpenAdminModal?: () => void;
}

export const TabletKioskView: React.FC<TabletKioskViewProps> = ({
  onNavigateToStaffScanner,
  onOpenAdminModal,
}) => {
  const [kioskStep, setKioskStep] = useState<'SCANNING' | 'VERIFIED'>('SCANNING');
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [fingerprints, setFingerprints] = useState<FingerprintRecord[]>([]);
  const [mealSlots, setMealSlots] = useState<MealSlotConfig[]>(canteenService.getMealSlots());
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
    const syncFromStorage = () => {
      try {
        const saved = localStorage.getItem('suvayum_enabled_particulars');
        if (saved) setEnabledParticulars(JSON.parse(saved));
      } catch {
        // ignore
      }
    };
    window.addEventListener('suvayum_particulars_updated', syncFromStorage);
    window.addEventListener('storage', syncFromStorage);
    fetch(`${getApiBaseUrl()}/settings/particulars`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.particulars) {
          setEnabledParticulars(data.particulars);
          localStorage.setItem('suvayum_enabled_particulars', JSON.stringify(data.particulars));
        }
      })
      .catch(() => {});
    return () => {
      window.removeEventListener('suvayum_particulars_updated', syncFromStorage);
      window.removeEventListener('storage', syncFromStorage);
    };
  }, []);
  const [currentEmployee, setCurrentEmployee] = useState<Employee | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);

  const [selectedMealSlot, setSelectedMealSlot] = useState<MealSlotName>('Lunch');
  const [duplicateOrder, setDuplicateOrder] = useState<Order | null>(null);
  const [lastPrintedOrder, setLastPrintedOrder] = useState<Order | null>(null);
  const [lastPrintedOrders, setLastPrintedOrders] = useState<Order[]>([]);
  const [isDispensing, setIsDispensing] = useState<boolean>(false);
  const [isScanVerified, setIsScanVerified] = useState<boolean>(false);
  const [currentTimeStr, setCurrentTimeStr] = useState<string>('');
  const [currentDateStr, setCurrentDateStr] = useState<string>('');
  const [activeSlotName, setActiveSlotName] = useState<MealSlotName>('Lunch');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Biometric verification mode: 'fingerprint' (Touch ID) or 'face' (Camera)
  const [authMode, setAuthMode] = useState<'fingerprint' | 'face'>('fingerprint');
  const [verifiedByMode, setVerifiedByMode] = useState<'fingerprint' | 'face'>('fingerprint');
  const faceHudRef = useRef<FaceScannerHUDHandle | null>(null);

  // Snapshot or biometric identifier
  const [capturedSnapshot, setCapturedSnapshot] = useState<string | null>(null);
  const [autoResetSeconds, setAutoResetSeconds] = useState<number>(10);
  const [snacksQty, setSnacksQty] = useState<number>(1);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState<boolean>(false);
  const [verifiedTimeoutSeconds, setVerifiedTimeoutSeconds] = useState<number>(30);
  const [shouldAutoStartCamera, setShouldAutoStartCamera] = useState<boolean>(false);

  // Daily token limit per person per food type (Lunch: 5/day, Tiffin & Tea/Snacks: 10/day)
  const isQtyAvailable = true;

  const alreadyTakenToday = (currentEmployee && isQtyAvailable)
    ? canteenService.getEmployeeMealTokensCountToday(currentEmployee.id, selectedMealSlot)
    : 0;

  const maxAllowedToday = selectedMealSlot.toLowerCase() === 'lunch' ? 5 : 10;
  const remainingToday = isQtyAvailable ? Math.max(0, maxAllowedToday - alreadyTakenToday) : 1;
  const isDailyLimitReached = isQtyAvailable && remainingToday === 0;

  // Auto-adjust snacksQty when food slot or employee changes
  useEffect(() => {
    if (isQtyAvailable) {
      if (remainingToday === 0) {
        setSnacksQty(0);
      } else if (snacksQty > remainingToday) {
        setSnacksQty(remainingToday);
      } else if (snacksQty < 1 && remainingToday > 0) {
        setSnacksQty(1);
      }
    } else {
      setSnacksQty(1);
    }
  }, [isQtyAvailable, remainingToday, selectedMealSlot, currentEmployee?.id]);
  const receiptRef = useRef<ThermalReceiptHandle | null>(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const [isPrintingActive, setIsPrintingActive] = useState<boolean>(false);

  // Initialize and sync roster from local/MongoDB
  const loadRoster = useCallback(() => {
    const emps = canteenService.getEmployees();
    setEmployees(emps);
    const fps = canteenService.getFingerprints();
    setFingerprints(fps);
  }, []);

  const loadMealSlots = useCallback(() => {
    const slots = canteenService.getMealSlots();
    setMealSlots(slots);
    const active = canteenService.getActiveMealSlot();
    setActiveSlotName(active);
    setSelectedMealSlot((prev) => {
      // If current selection is still active keep it, otherwise switch to active
      const exists = slots.some((s) => s.name === prev && s.isActive !== false);
      return exists ? prev : active;
    });
  }, []);

  useEffect(() => {
    loadRoster();
    loadMealSlots();

    // Fetch latest cloud menu & roster on startup across all devices
    canteenService
      .syncFromDatabase()
      .then(() => {
        loadRoster();
        loadMealSlots();
      })
      .catch(() => {});

    const handleMenuEvent = () => loadMealSlots();
    window.addEventListener('canteen_menu_updated', handleMenuEvent);

    const unsub = apiClient.subscribe(() => {
      loadRoster();
      loadMealSlots();
    });

    return () => {
      window.removeEventListener('canteen_menu_updated', handleMenuEvent);
      unsub();
    };
  }, [loadRoster, loadMealSlots]);

  // Real-time clock & calendar date update
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTimeStr(
        now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
      setCurrentDateStr(
        now.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      );
      setActiveSlotName(canteenService.getActiveMealSlot());
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  // Track fullscreen state across all browsers (including iOS webkit, Android WebView, tablets)
  useEffect(() => {
    const handleFullscreenChange = () => {
      const doc = document as any;
      setIsFullscreen(Boolean(
        doc.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.mozFullScreenElement ||
        doc.msFullscreenElement
      ));
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
    };
  }, []);

  const toggleFullscreen = async () => {
    try {
      const doc = document as any;
      const docEl = document.documentElement as any;
      const isFs = Boolean(
        doc.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.mozFullScreenElement ||
        doc.msFullscreenElement
      );

      if (!isFs) {
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen();
        } else if (docEl.webkitRequestFullscreen) {
          docEl.webkitRequestFullscreen();
        } else if (docEl.mozRequestFullScreen) {
          docEl.mozRequestFullScreen();
        } else if (docEl.msRequestFullscreen) {
          docEl.msRequestFullscreen();
        }
      } else {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          doc.webkitExitFullscreen();
        } else if (doc.mozCancelFullScreen) {
          doc.mozCancelFullScreen();
        } else if (doc.msExitFullscreen) {
          doc.msExitFullscreen();
        }
      }
    } catch (err) {
      console.warn('Fullscreen toggle failed:', err);
    }
  };

  // Check duplicate booking whenever employee or meal slot changes
  const checkDuplicate = useCallback(() => {
    if (!currentEmployee) return;
    const existing = canteenService.checkDuplicateBooking(currentEmployee.id, selectedMealSlot);
    setDuplicateOrder(existing || null);
  }, [currentEmployee, selectedMealSlot]);

  useEffect(() => {
    checkDuplicate();
  }, [checkDuplicate]);

  // Callback when employee is verified by Fingerprint or Face ID
  const handleUserIdentified = useCallback((matchedEmployee: Employee, mode: 'fingerprint' | 'face' = 'fingerprint') => {
    if (kioskStep === 'VERIFIED' || isScanVerified) return;
    soundEngine.playVerificationChime();
    setVerifiedByMode(mode);
    setCurrentEmployee(matchedEmployee);
    setIsScanVerified(true);
    setVerificationError(null);
    setLastPrintedOrder(null);
    setSnacksQty(1);

    setTimeout(() => {
      setIsScanVerified(false);
      setKioskStep('VERIFIED');
    }, 500);
  }, [kioskStep, isScanVerified]);

  // Stable callbacks for FingerprintScannerHUD and FaceScannerHUD
  const handleHUDIdentified = useCallback((emp: Employee) => {
    setVerificationError(null);
    handleUserIdentified(emp, 'fingerprint');
  }, [handleUserIdentified]);

  const handleFaceIdentified = useCallback((emp: Employee) => {
    setVerificationError(null);
    try {
      const snap = faceHudRef.current?.captureSnapshot() || '';
      if (snap) setCapturedSnapshot(snap);
      faceHudRef.current?.stopCamera();
    } catch {
      // ignore snapshot errors
    }
    handleUserIdentified(emp, 'face');
  }, [handleUserIdentified]);

  const handleSwitchAuthMode = useCallback((nextMode: 'fingerprint' | 'face') => {
    if (nextMode === authMode) return;
    soundEngine.playSelectSound();
    setVerificationError(null);
    if (authMode === 'face') {
      faceHudRef.current?.stopCamera();
    }
    setAuthMode(nextMode);
    if (nextMode === 'face') {
      canteenService
        .syncEmployeeDescriptors()
        .then(() => {
          setEmployees([...canteenService.getEmployees()]);
        })
        .catch(() => {});
    }
  }, [authMode]);

  const handleHUDError = useCallback((err: string) => {
    setVerificationError(err);
    setTimeout(() => setVerificationError(null), 3500);
  }, []);

  // Reset back to Biometric Scan view (Step 1)
  const handleResetToScan = useCallback(() => {
    faceHudRef.current?.stopCamera();
    setKioskStep('SCANNING');
    setIsScanVerified(false);
    setCurrentEmployee(null);
    setCapturedSnapshot(null);
    setVerificationError(null);
    setLastPrintedOrder(null);
    setLastPrintedOrders([]);
    setSnacksQty(1);
    setAutoResetSeconds(10);
    setVerifiedTimeoutSeconds(30);
    setShouldAutoStartCamera(authMode === 'face');
  }, [authMode]);

  // Auto-close food type selection in 12 seconds after verified user, returning to scanning page
  useEffect(() => {
    if (kioskStep !== 'VERIFIED' || lastPrintedOrder) {
      setVerifiedTimeoutSeconds(30);
      return;
    }

    setVerifiedTimeoutSeconds(30);
    const interval = setInterval(() => {
      setVerifiedTimeoutSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleResetToScan();
          return 12;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [kioskStep, lastPrintedOrder, handleResetToScan]);

  // Auto-reset timer when thermal slip is displayed (pauses while printing is active)
  useEffect(() => {
    if (!lastPrintedOrder || isPrintingActive) {
      return;
    }
    const interval = setInterval(() => {
      setAutoResetSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleResetToScan();
          return 10;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [lastPrintedOrder, isPrintingActive, handleResetToScan]);

  // Auto-scroll selected meal card into view of vertical carousel
  useEffect(() => {
    if (kioskStep === 'VERIFIED') {
      const timer = setTimeout(() => {
        const card = document.getElementById(`kiosk-meal-card-${selectedMealSlot}`);
        if (card && carouselRef.current) {
          card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [kioskStep, selectedMealSlot]);

  // Handle meal slot selection with mild, pleasant sound
  const handleSelectMealSlot = (slot: MealSlotName) => {
    soundEngine.playSelectSound();
    setSelectedMealSlot(slot);
    setSnacksQty(1);
    const card = document.getElementById(`kiosk-meal-card-${slot}`);
    if (card && carouselRef.current) {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  // Vertical carousel arrow navigation
  const handleSlideUp = () => {
    soundEngine.playSelectSound();
    if (carouselRef.current) {
      carouselRef.current.scrollBy({ top: -140, behavior: 'smooth' });
    }
  };

  const handleSlideDown = () => {
    soundEngine.playSelectSound();
    if (carouselRef.current) {
      carouselRef.current.scrollBy({ top: 140, behavior: 'smooth' });
    }
  };

  // Execute Order Confirmation & Print Slip immediately with zero artificial delay
  const handleConfirmAndPrint = async () => {
    if (!currentEmployee) return;

    // Double check duplicate guard
    const existing = canteenService.checkDuplicateBooking(currentEmployee.id, selectedMealSlot);
    if (existing) {
      soundEngine.playWarningBuzzer();
      setDuplicateOrder(existing);
      return;
    }

    try {
      setIsDispensing(true);
      // Play 80mm stepper motor noise
      soundEngine.playThermalMotorSound();

      const chosenSlot = mealSlots.find((s) => s.name === selectedMealSlot);
      const chosenItems = chosenSlot
        ? [{ name: chosenSlot.name, description: chosenSlot.description }]
        : [];

      const maxPerDay = selectedMealSlot.toLowerCase() === 'lunch' ? 5 : 10;
      const chosenQty = Math.max(1, Math.min(maxPerDay, snacksQty));
      const chosenRate = chosenSlot?.rate ?? chosenSlot?.cost ?? 40;

      // Create batch of orders (e.g. qty = 3 creates 3 distinct tokens with different QRs)
      const orders = await canteenService.createOrdersBatch(
        currentEmployee,
        selectedMealSlot,
        chosenItems,
        chosenQty,
        chosenRate
      );

      setLastPrintedOrders(orders);
      setLastPrintedOrder(orders[0]);
      setIsDispensing(false);
      soundEngine.playVerificationChime();
      checkDuplicate();

      // Trigger sequential printing: prints slips one by one separately (e.g. 3 quantity opens print 3 times)
      setTimeout(() => {
        try {
          receiptRef.current?.printAll();
        } catch (e) {
          console.warn('Auto print trigger error:', e);
        }
      }, 350);

      const drawer = document.getElementById('printerDrawerSection');
      if (drawer) {
        drawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (err) {
      console.error('Order generation error:', err);
      soundEngine.playWarningBuzzer();
      setIsDispensing(false);
    }
  };

  return (
    <div className="w-full flex-1 flex flex-col gap-2.5 sm:gap-3 min-h-0">
      
      {/* ================================================================= */}
      {/* TOP HEADER: Matches Both Sketches                                 */}
      {/* Left: "Smartcanteen OS", Right: Fullscreen icon & Admin icon (👤) */}
      {/* ================================================================= */}
      <div className="bg-white border border-slate-200 px-4 sm:px-6 py-2.5 sm:py-3 rounded-2xl sm:rounded-3xl flex items-center justify-between shadow-sm shrink-0 relative">
        
        {/* Left: Esstee Exports India Private Limited */}
        <div className="flex items-center space-x-3 z-10">
          <span className="w-3 h-3 rounded-full bg-emerald-500 animate-ping mr-0.5 shrink-0"></span>
          <div className="flex flex-col">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight font-sans leading-none">
              Esstee Exports
            </h1>
            <span className="text-[11px] sm:text-xs font-semibold text-slate-500 tracking-normal mt-0.5">
              India Private Limited
            </span>
          </div>
        </div>

        {/* Center: Exact Suvayum Logo (True Center, Large, Transparent PNG) */}
        <div className="flex items-center justify-center select-none pointer-events-none absolute left-1/2 -translate-x-1/2">
          <img
            src={`${import.meta.env.BASE_URL}suvayum-logo.png`}
            alt="Suvayum"
            className="h-14 sm:h-16 md:h-20 w-auto object-contain"
          />
        </div>

        {/* Right: Fullscreen icon [ ] and Admin icon (👤) */}
        <div className="flex items-center space-x-2 sm:space-x-2.5">
          
          {/* Fullscreen Icon [ ] */}
          <button
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen Mode"}
            className="p-2 sm:p-2.5 rounded-xl sm:rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-all shadow-2xs active:scale-95 flex items-center justify-center cursor-pointer"
          >
            {isFullscreen ? <Minimize className="w-4 h-4 sm:w-5 sm:h-5" /> : <Maximize className="w-4 h-4 sm:w-5 sm:h-5" />}
          </button>

          {/* Admin Icon (👤 inside circle as in sketches) */}
          {onOpenAdminModal && (
            <button
              onClick={onOpenAdminModal}
              title="Open Administration Portal"
              className="p-2 sm:p-2.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-2 border-emerald-500 transition-all shadow-sm active:scale-95 flex items-center justify-center cursor-pointer"
            >
              <User className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-700" />
            </button>
          )}

        </div>

      </div>

      {/* ================================================================= */}
      {/* STEP 1: INITIAL CAMERA VIEW (Matching User's First Hand Sketch)    */}
      {/* Top Banner (Serving Timing & Today's Menu) + Camera Viewfinder    */}
      {/* ================================================================= */}
      {kioskStep === 'SCANNING' && (
        <div className="w-full flex-1 flex flex-col items-center justify-start pt-3 sm:pt-6 gap-3 sm:gap-4 py-2 animate-in fade-in duration-300 max-w-2xl lg:max-w-3xl mx-auto min-h-0">
          
          {/* Top Live Serving Timing & Today's Menu Banner */}
          {(() => {
            const enabledSlots = mealSlots.filter(
              (s) => s.isActive !== false && enabledParticulars[s.name] !== false
            );
            const activeSlot = enabledSlots.find((s) => s.name === activeSlotName) || enabledSlots[0];
            if (!activeSlot) return null;

            const format12h = (hhmm?: string) => {
              const [hRaw, mRaw] = (hhmm || '00:00').split(':').map(Number);
              const h = Number.isFinite(hRaw) ? hRaw : 0;
              const m = Number.isFinite(mRaw) ? mRaw : 0;
              const period = h >= 12 ? 'PM' : 'AM';
              const h12 = h % 12 === 0 ? 12 : h % 12;
              return {
                time: `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
                period,
              };
            };

            const startParts = format12h(activeSlot.startTime);
            const endParts = format12h(activeSlot.endTime);
            const tamilLabel =
              activeSlot.name === 'Tiffin' || activeSlot.tamilDisplayName === 'டிபன்'
                ? 'காலை உணவு'
                : activeSlot.tamilDisplayName ||
                  (activeSlot.name === 'Lunch' ? 'மதிய உணவு' : 'தேநீர் & ஸ்நாக்ஸ்');
            const mealCost = activeSlot.rate ?? activeSlot.cost ?? 40;
            const slotLower = activeSlot.name.toLowerCase();

            return (
              <div className="w-full relative overflow-hidden rounded-[22px] border-2 border-[#0A4D24] bg-[#FCFDF9] shadow-sm shrink-0 px-3 py-1.5 sm:px-5 sm:py-2">
                {/* Left Curved Dark Green + Orange Accent Wave */}
                <svg
                  viewBox="0 0 180 220"
                  preserveAspectRatio="none"
                  className="hidden sm:block absolute left-0 top-0 h-full w-28 sm:w-32 pointer-events-none select-none"
                  aria-hidden="true"
                >
                  <path
                    d="M0,0 L152,0 C118,85 112,155 64,220 L0,220 Z"
                    fill="#F97316"
                  />
                  <path
                    d="M0,0 L140,0 C106,85 100,155 52,220 L0,220 Z"
                    fill="#0A4D24"
                  />
                </svg>

                <div className="relative z-10 flex flex-col gap-1.5">
                  {/* Upper Row: Left Circular Badge + Center Title/Timing/Cost + Top-Right Serving Now */}
                  <div className="flex flex-col sm:flex-row items-center gap-2.5">
                    {/* Circular Meal Illustration Badge */}
                    <div className="w-[68px] h-[68px] sm:w-[74px] sm:h-[74px] rounded-full bg-white border-2 border-[#166534] ring-2 ring-[#F97316] shadow-sm flex items-center justify-center shrink-0 sm:ml-1 overflow-hidden">
                      {slotLower.includes('tiffin') || slotLower.includes('breakfast') ? (
                        <img
                          src={`${import.meta.env.BASE_URL}tiffin-icon.jpg`}
                          alt="Tiffin"
                          className="w-full h-full object-cover scale-105"
                        />
                      ) : slotLower.includes('lunch') ? (
                        <img
                          src={`${import.meta.env.BASE_URL}lunch-icon.jpg`}
                          alt="Lunch"
                          className="w-full h-full object-cover scale-105"
                        />
                      ) : (
                        <img
                          src={`${import.meta.env.BASE_URL}tea-snacks-icon.jpg`}
                          alt="Tea and Snacks"
                          className="w-full h-full object-cover scale-105"
                        />
                      )}
                    </div>

                    {/* Right Content Block */}
                    <div className="flex-1 w-full flex flex-col gap-2">
                      {/* Title Row (Centered) + Serving Now Pill (Top Right) */}
                      <div className="relative flex flex-col sm:flex-row items-center justify-center gap-1.5">
                        <div className="flex flex-col items-center text-center">
                          <svg viewBox="0 0 28 18" className="w-5 h-3.5" fill="none" aria-hidden="true">
                            <path d="M14 16C8 14 4 8 6 2C12 3 15 8 14 16Z" fill="#16A34A" />
                            <path d="M14 16C18 13 22 9 22 4C17 5 14 9 14 16Z" fill="#4ADE80" />
                          </svg>
                          <h2 className="text-xl sm:text-2xl font-black text-[#0A3318] tracking-tight leading-none font-serif">
                            {activeSlot.name}
                          </h2>
                          <div className="flex items-center justify-center gap-2 w-56 sm:w-64 mt-1">
                            <span className="h-px flex-1 bg-[#F97316]/70" />
                            <span className="px-3.5 py-0.5 rounded-full bg-[#F97316] text-white text-xs font-bold shadow-2xs shrink-0">
                              {tamilLabel}
                            </span>
                            <span className="h-px flex-1 bg-[#F97316]/70" />
                          </div>
                        </div>

                        <div className="sm:absolute sm:right-0 sm:top-0 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#ECF7D9] border border-[#65A30D] text-[#0A3318] text-xs font-bold shadow-2xs shrink-0">
                          <span className="w-4 h-4 rounded-full bg-[#65A30D] text-white flex items-center justify-center shrink-0">
                            <CheckCircle className="w-3 h-3" />
                          </span>
                          <span className="w-px h-3.5 bg-[#65A30D]/40" />
                          <span>Serving Now</span>
                        </div>
                      </div>

                      {/* Timing & Meal Cost Row */}
                      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-2 pt-0.5">
                        <div className="flex items-center justify-center gap-2.5">
                          <Clock className="w-6 h-6 text-[#16A34A] shrink-0" />
                          <span className="w-px h-7 bg-[#0A3318]/20 hidden sm:inline-block" />
                          <div className="flex flex-col">
                            <span className="text-[11px] font-semibold text-slate-600 leading-tight">
                              Serving Timing
                            </span>
                            <div className="flex items-center gap-1 text-sm sm:text-base font-black text-[#0A3318] font-mono">
                              <span>{startParts.time}</span>
                              <span className="px-1.5 py-0.5 rounded bg-[#0A3318] text-white text-[9px] font-bold leading-none">
                                {startParts.period}
                              </span>
                              <span>–</span>
                              <span>{endParts.time}</span>
                              <span className="px-1.5 py-0.5 rounded bg-[#0A3318] text-white text-[9px] font-bold leading-none">
                                {endParts.period}
                              </span>
                            </div>
                          </div>
                        </div>

                        <span className="hidden sm:inline-block w-px h-7 bg-[#0A3318]/25" />

                        <div className="flex items-center justify-center gap-2.5">
                          <svg viewBox="0 0 28 28" className="w-6 h-6 text-[#16A34A] shrink-0" fill="none" aria-hidden="true">
                            <ellipse cx="11" cy="9" rx="7" ry="3" stroke="currentColor" strokeWidth="2" />
                            <path d="M4 9V19C4 20.7 7.1 22 11 22C14.9 22 18 20.7 18 19V9" stroke="currentColor" strokeWidth="2" />
                            <path d="M4 14C4 15.7 7.1 17 11 17C14.9 17 18 15.7 18 14" stroke="currentColor" strokeWidth="2" />
                            <ellipse cx="19" cy="14" rx="5.5" ry="2.2" fill="#FCFDF9" stroke="currentColor" strokeWidth="1.8" />
                            <path d="M13.5 14V21.5C13.5 22.8 16 23.8 19 23.8C22 23.8 24.5 22.8 24.5 21.5V14" stroke="currentColor" strokeWidth="1.8" />
                          </svg>
                          <span className="text-[11px] font-semibold text-slate-600 leading-tight">
                            Meal Cost
                          </span>
                          <span className="px-4 py-0.5 rounded-lg bg-[#DCF2D2] text-[#0A3318] font-black text-base sm:text-lg leading-tight">
                            ₹{mealCost}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bottom Menu Bar (starts after left curve) */}
                  <div className="sm:ml-24 bg-white border border-[#166534]/35 rounded-full px-3.5 py-1 flex items-center gap-2.5 shadow-2xs">
                    <UtensilsCrossed className="w-4 h-4 text-[#16A34A] shrink-0" />
                    <span className="w-px h-3.5 bg-[#0A3318]/25 shrink-0" />
                    <span className="font-black text-[#0A3318] text-[11px] sm:text-xs shrink-0">
                      MENU / உணவு:
                    </span>
                    <span className="w-px h-3.5 bg-[#0A3318]/25 shrink-0" />
                    <p className="font-semibold text-slate-800 text-xs leading-snug font-sans truncate sm:whitespace-normal">
                      {activeSlot.description ? activeSlot.description : 'Menu ready • Available at counter'}
                    </p>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Centered Biometric Authentication Box (Touch ID / Camera Face ID Switchable) */}
          <div className="w-full bg-white border border-slate-200 rounded-3xl p-4 sm:p-6 shadow-sm flex flex-col items-center gap-3">
            <div className="w-full flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                {authMode === 'fingerprint' ? (
                  <FingerprintIcon className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Camera className="w-4 h-4 text-emerald-600" />
                )}
                <span>
                  {authMode === 'fingerprint' ? 'Touch ID Authentication' : 'Face ID Authentication'}
                </span>
              </span>

              <div className="flex-1 flex justify-center">
                <span className="text-xs font-mono font-extrabold text-slate-900">
                  {currentTimeStr}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {/* Compact Dual-Mode Icon Switch Button (Fingerprint <-> Camera) */}
                <div
                  className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 border border-slate-200 shadow-2xs"
                  role="group"
                  aria-label="Swap Verification Mode"
                >
                  <button
                    type="button"
                    onClick={() => handleSwitchAuthMode('fingerprint')}
                    title="Use Fingerprint Scanner (Touch ID)"
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      authMode === 'fingerprint'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 hover:bg-white/70'
                    }`}
                  >
                    <FingerprintIcon className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Touch</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchAuthMode('face')}
                    title="Use Camera (Face ID)"
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      authMode === 'face'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 hover:bg-white/70'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Face</span>
                  </button>
                </div>
              </div>
            </div>

            {authMode === 'fingerprint' ? (
              <FingerprintScannerHUD
                employees={employees}
                fingerprints={fingerprints}
                activeMealSlot={activeSlotName}
                onUserIdentified={handleHUDIdentified}
                onError={handleHUDError}
              />
            ) : (
              <FaceScannerHUD
                ref={faceHudRef}
                knownEmployees={employees}
                isScanning={isDispensing}
                isVerified={isScanVerified}
                autoStartCamera={shouldAutoStartCamera}
                onUserIdentified={handleFaceIdentified}
                onFaceNotRegistered={handleHUDError}
              />
            )}
          </div>

          <div className="w-full text-center pt-1">
            <span className="text-[11px] font-medium text-slate-400">
              Powered by{' '}
              <a
                href="https://texplus-booklet.vercel.app/booklet"
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-emerald-700 hover:underline"
              >
                TEXPLUS
              </a>
            </span>
          </div>

          {/* Verification Error Alert if person is NOT registered */}
          {verificationError && (
            <div className="w-full bg-rose-50 border-2 border-rose-300 text-rose-900 px-4 py-2.5 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-2.5 animate-shake shadow-sm shrink-0">
              <div className="flex items-center space-x-2.5">
                <div className="p-1.5 bg-rose-100 rounded-xl text-rose-700 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-xs sm:text-sm text-rose-950">
                    Verification Failed: Person Not Registered!
                  </h4>
                  <p className="text-[11px] text-rose-700">
                    {verificationError}
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2 shrink-0">
                {onOpenAdminModal && (
                  <button
                    onClick={onOpenAdminModal}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs active:scale-95"
                  >
                    + Register Person
                  </button>
                )}
                <button
                  onClick={() => {
                    setVerificationError(null);
                  }}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold transition-all"
                >
                  Try Again
                </button>
              </div>
            </div>
          )}

        </div>
      )}

      {/* ================================================================= */}
      {/* STEP 2: VERIFIED STATE (Matching User's New Hand Sketch Exactly!)  */}
      {/* Left side: Name, Id, Dept., Date & Time                          */}
      {/* Center: Food type selection slide / scroll view                  */}
      {/* Optimized for Lenovo Tab K11 Gen 2 (16:10 aspect ratio landscape)  */}
      {/* ================================================================= */}
      {kioskStep === 'VERIFIED' && currentEmployee && (
        <div className="w-full flex-1 grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-3.5 items-stretch min-h-0 overflow-y-auto animate-in fade-in duration-200">
          
          {/* ============================================================= */}
          {/* LEFT COLUMN: Exactly matching sketch:                         */}
          {/* Name, Id, Dept., Date & Time                                  */}
          {/* ============================================================= */}
          <div className="md:col-span-4 bg-white border border-slate-200 rounded-3xl p-4 sm:p-5 flex flex-col justify-between shadow-xs min-h-0 overflow-y-auto">
            
            <div className="flex flex-col gap-2.5">
              {/* Top Verified Header & Live Photo */}
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <div className="flex items-center space-x-2">
                  <BadgeCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold">
                    {verifiedByMode === 'face' ? 'FACE ID VERIFIED' : 'TOUCH ID VERIFIED'}
                  </span>
                </div>
                <span className="text-[10px] font-mono text-emerald-700 font-bold">
                  Biometric Verified
                </span>
              </div>

              {/* Photo & Name Tag */}
              <div className="flex items-center space-x-3 pt-0.5">
                <div className="relative w-16 h-16 sm:w-18 sm:h-18 rounded-2xl overflow-hidden border-2 border-emerald-500 shadow-xs shrink-0 bg-slate-100 flex items-center justify-center">
                  {capturedSnapshot || currentEmployee.photo ? (
                    <img
                      src={capturedSnapshot || currentEmployee.photo}
                      alt={currentEmployee.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-8 h-8 text-slate-400" />
                  )}
                  <span className="absolute bottom-1 right-1 p-0.5 bg-emerald-600 text-white rounded-full">
                    <Check className="w-3 h-3" />
                  </span>
                  <span className="absolute top-1 left-1 bg-slate-900/80 text-emerald-300 font-mono text-[7px] font-bold px-1 rounded">
                    LIVE
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                    Name
                  </span>
                  <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight truncate leading-tight mt-0.5">
                    {currentEmployee.name}
                  </h2>
                  <span
                    className={`inline-block text-[9px] uppercase font-mono px-2 py-0.2 rounded-full font-bold border mt-1 ${
                      currentEmployee.role === 'Staff'
                        ? 'bg-purple-100 text-purple-800 border-purple-200'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    {currentEmployee.role === 'Staff' ? 'Staff' : 'Worker'}
                  </span>
                </div>
              </div>

              {/* The other 3 Identity fields drawn in user sketch */}
              <div className="flex flex-col gap-1.5 pt-1.5 border-t border-slate-100 text-xs">
                
                {/* 2. Id */}
                <div className="flex items-center justify-between py-1 border-b border-slate-50">
                  <span className="text-slate-400 font-bold uppercase text-[10px]">
                    Id
                  </span>
                  <span className="font-mono font-bold text-slate-800 text-xs">
                    {currentEmployee.id}
                  </span>
                </div>

                {/* 3. Dept. */}
                <div className="flex items-center justify-between py-1 border-b border-slate-50">
                  <span className="text-slate-400 font-bold uppercase text-[10px] flex items-center gap-1">
                    <Building className="w-3 h-3 text-slate-400" />
                    <span>Dept.</span>
                  </span>
                  <span className="text-slate-700 font-medium truncate max-w-[170px] text-right">
                    {currentEmployee.dept}
                  </span>
                </div>

                {/* 4. Date & Time */}
                <div className="flex items-center justify-between py-1 border-b border-slate-50 font-mono text-[11px]">
                  <span className="text-slate-400 font-bold uppercase text-[10px] flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-slate-400" />
                    <span>Date & Time</span>
                  </span>
                  <div className="text-right flex flex-col items-end">
                    <span className="text-slate-800 font-semibold">{currentDateStr}</span>
                    <span className="text-emerald-700 font-bold text-[10px] flex items-center gap-0.5">
                      <Clock className="w-2.5 h-2.5 text-emerald-600" />
                      <span>{currentTimeStr}</span>
                    </span>
                  </div>
                </div>

                {/* Subsidy Tag */}
                <div className="flex items-center space-x-1.5 text-[11px] text-emerald-800 font-bold bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-xl mt-0.5">
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>100% Free Canteen Subsidy</span>
                </div>

              </div>
            </div>

            {/* Return / Scan Next Button */}
            <button
              onClick={() => handleResetToScan()}
              className="mt-2.5 w-full py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center justify-center space-x-2 shadow-2xs active:scale-95 shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
              <span>Scan Another Person</span>
            </button>

          </div>

          {/* ============================================================= */}
          {/* RIGHT COLUMN: Food Type Selection Slide / Scroll View         */}
          {/* Shows Tiffin, Lunch, Tea & Snacks - Spacious Free Scrolling    */}
          {/* ============================================================= */}
          <div className="md:col-span-8 bg-white border border-slate-200 rounded-3xl p-4 sm:p-5 flex flex-col justify-between shadow-xs min-h-0 relative">
            
            {/* When Thermal Slip is Dispensed: Dedicated High-Fidelity Slip Showcase */}
            {lastPrintedOrder ? (
              <div className="flex-1 flex flex-col justify-between p-3.5 bg-emerald-50/50 rounded-2xl border-2 border-emerald-300 animate-in fade-in zoom-in-95 duration-200 min-h-0 overflow-y-auto">
                <div className="w-full flex items-center justify-between pb-2 border-b border-emerald-200 shrink-0">
                  <div className="flex items-center space-x-2">
                    <CheckCircle className="w-5 h-5 text-emerald-600" />
                    <span className="text-sm font-black text-emerald-950">
                      Order Confirmed & Slip Dispensed!
                    </span>
                  </div>
                  <span className="text-[10px] font-mono font-bold bg-emerald-600 text-white px-2.5 py-0.5 rounded-full">
                    80mm Printed
                  </span>
                </div>

                <div className="my-2 flex justify-center max-h-[320px] overflow-y-auto shadow-md rounded-xl bg-white p-2">
                  <ThermalReceipt
                    ref={receiptRef}
                    order={lastPrintedOrder}
                    orders={lastPrintedOrders}
                    onSendToScanner={onNavigateToStaffScanner}
                    onPrintingStateChange={(isPrinting) => setIsPrintingActive(isPrinting)}
                  />
                </div>

                <div className="w-full flex items-center justify-between gap-3 pt-2.5 border-t border-emerald-200 shrink-0">
                  <span className="text-xs text-emerald-800 font-medium font-mono">
                    {isPrintingActive
                      ? 'Printing slips one by one...'
                      : `Auto-resetting in ${autoResetSeconds}s...`}
                  </span>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => receiptRef.current?.printAll()}
                      disabled={isPrintingActive}
                      className="px-3.5 py-2 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
                    >
                      {isPrintingActive
                        ? 'Printing...'
                        : lastPrintedOrders.length > 1
                        ? `Print All (${lastPrintedOrders.length} Slips)`
                        : 'Print Physical Slip'}
                    </button>
                    <button
                      onClick={() => handleResetToScan()}
                      className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95 flex items-center gap-1.5"
                    >
                      <span>Done (Next Person)</span>
                      <span>➔</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* Top Bar: Clean Title, Active Session Info & Vertical Carousel Controls */}
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 shrink-0">
                  <div className="flex items-center space-x-2">
                    <UtensilsCrossed className="w-4 h-4 text-emerald-600" />
                    <h3 className="font-black text-slate-900 text-base sm:text-lg tracking-tight">
                      Select the Particular
                    </h3>
                    <span className="text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                      Active: {activeSlotName}
                    </span>
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                      Auto-close: {verifiedTimeoutSeconds}s
                    </span>
                  </div>

                  {/* Vertical Carousel Up / Down Controls */}
                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      onClick={handleSlideUp}
                      className="p-1.5 rounded-xl bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-600 border border-slate-200 transition-all active:scale-95 shadow-2xs cursor-pointer"
                      title="Scroll Up (Previous meal)"
                    >
                      <ChevronUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleSlideDown}
                      className="p-1.5 rounded-xl bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-600 border border-slate-200 transition-all active:scale-95 shadow-2xs cursor-pointer"
                      title="Scroll Down (Next meal)"
                    >
                      <ChevronDown className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Duplicate Order Alert if this user already booked today */}
                {duplicateOrder && (
                  <div className="text-xs bg-rose-50 border border-rose-200 text-rose-800 px-3 py-1.5 rounded-xl flex items-center space-x-2 font-medium my-1 animate-shake shrink-0">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span className="text-[11px]">
                      <strong>Duplicate Lock:</strong> {duplicateOrder.meal} already booked today at{' '}
                      <span className="font-mono font-bold">{duplicateOrder.issuedAt}</span>!
                    </span>
                  </div>
                )}

                {/* =========================================================== */}
                {/* CENTER FOOD SELECTION: Free-Scrolling Spacious Selection Area */}
                {/* Cards have compact width and are never clipped             */}
                {/* =========================================================== */}
                <div
                  ref={carouselRef}
                  className="flex-1 flex flex-col gap-3 overflow-y-auto py-2 px-1 sm:px-2 my-1 min-h-[220px] select-none scroll-smooth"
                  style={{ scrollbarWidth: 'thin' }}
                >
                  {(() => {
                    const baseSlots: MealSlotConfig[] = (mealSlots && mealSlots.length > 0 ? [...mealSlots] : [...DEFAULT_MEAL_SLOTS]);
                    if (enabledParticulars['Morning Tea/Snacks'] && !baseSlots.some((s) => (s.name as string) === 'Morning Tea/Snacks')) {
                      baseSlots.push({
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
                      } as unknown as MealSlotConfig);
                    }
                    if (enabledParticulars['Dinner'] && !baseSlots.some((s) => s.name === 'Dinner')) {
                      baseSlots.push({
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
                      } as unknown as MealSlotConfig);
                    }
                    const validSlots: MealSlotConfig[] = baseSlots
                      .filter((s: MealSlotConfig) => s.isActive !== false && enabledParticulars[s.name] !== false);
                    const slotsToShow: MealSlotConfig[] = validSlots.length > 0 ? validSlots : DEFAULT_MEAL_SLOTS;

                    return slotsToShow.map((slot: MealSlotConfig, index: number) => {
                      const isSelected = selectedMealSlot === slot.name;
                      const isCurrentTimeSlot = activeSlotName === slot.name;
                      const isAlreadyBooked = Boolean(
                        canteenService.checkDuplicateBooking(currentEmployee.id, slot.name)
                      );

                      return (
                        <div
                          key={slot.name}
                          id={`kiosk-meal-card-${slot.name}`}
                          onClick={() => !isAlreadyBooked && handleSelectMealSlot(slot.name)}
                          style={{ animationDelay: `${index * 50}ms` }}
                          className={`w-full max-w-xl mx-auto rounded-2xl border-2 transition-all duration-250 p-3 sm:p-3.5 cursor-pointer relative shadow-2xs animate-in fade-in slide-in-from-bottom-2 duration-300 fill-mode-both ${
                            isSelected
                              ? 'border-emerald-600 bg-gradient-to-r from-emerald-50/90 via-emerald-50/40 to-white ring-2 ring-emerald-500/20 shadow-md scale-[1.008]'
                              : isAlreadyBooked
                              ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                              : 'border-slate-200 bg-white hover:border-emerald-400 hover:bg-slate-50/70 hover:shadow-xs'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center space-x-3.5 min-w-0">
                              {/* 1. AMOUNT FIRST IN BIG BOLD TEXT */}
                              <div
                                className={`px-3 py-2 rounded-2xl flex flex-col items-center justify-center shrink-0 border transition-all ${
                                  isSelected
                                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-md'
                                    : 'bg-emerald-50 text-emerald-950 border-emerald-200'
                                }`}
                              >
                                <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 leading-none">
                                  Price
                                </span>
                                <div className="flex items-baseline font-mono font-black text-2xl sm:text-3xl leading-tight">
                                  <span className="text-sm mr-0.5">₹</span>
                                  <span>{slot.rate ?? slot.cost ?? 40}</span>
                                </div>
                              </div>

                              {/* 2. FOOD TYPE & REMAINING DETAILS */}
                              <div className="min-w-0">
                                <div className="flex items-center space-x-2 flex-wrap">
                                  <span className="text-xl">{slot.emoji}</span>
                                  <h4 className="font-black text-slate-900 text-base sm:text-lg tracking-tight">
                                    {slot.name}
                                  </h4>
                                  <span className="font-black text-slate-900 text-base sm:text-lg tracking-tight">
                                    /{' '}
                                    {slot.name === 'Tiffin' || slot.tamilDisplayName === 'டிபன்'
                                      ? 'காலை உணவு'
                                      : slot.name === 'Lunch'
                                      ? 'மதிய உணவு'
                                      : (slot.name as string) === 'Dinner'
                                      ? 'இரவு உணவு'
                                      : (slot.name as string) === 'Morning Tea/Snacks'
                                      ? 'காலை தேநீர் & ஸ்நாக்ஸ்'
                                      : slot.tamilDisplayName || 'தேநீர் & ஸ்நாக்ஸ்'}
                                  </span>
                                  {isCurrentTimeSlot && (
                                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full font-bold bg-emerald-600 text-white animate-pulse">
                                      Active Now
                                    </span>
                                  )}
                                  {isAlreadyBooked && (
                                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                      Booked
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center space-x-2 text-[11px] text-slate-500 font-mono mt-1">
                                  <span className="flex items-center gap-1 font-bold text-slate-600">
                                    <Clock className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>{slot.startTime} - {slot.endTime}</span>
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center space-x-2 shrink-0">
                              <div
                                className={`w-7 h-7 rounded-full flex items-center justify-center border-2 transition-all ${
                                  isSelected
                                    ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                                    : 'border-slate-300 bg-white text-transparent'
                                }`}
                              >
                                <Check className="w-4 h-4 stroke-[3]" />
                              </div>
                            </div>
                          </div>

                          {/* Menu Items description displayed in small text */}
                          <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                            <p className="text-slate-600 text-[11px] leading-tight font-sans line-clamp-1 sm:line-clamp-2 max-w-[340px]">
                              <strong className="text-slate-900 font-semibold">Menu / உணவு:</strong>{' '}
                              <span className={slot.description ? 'text-slate-700 font-medium' : 'text-slate-400 italic'}>
                                {slot.description ? slot.description : 'Menu items available at counter'}
                              </span>
                            </p>
                            <span
                              className={`text-[10px] font-bold shrink-0 ${
                                isSelected ? 'text-emerald-700 font-extrabold' : 'text-slate-400'
                              }`}
                            >
                              {isSelected ? '✓ Selected' : isAlreadyBooked ? 'Locked' : 'Tap to Select'}
                            </span>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>

                {/* =========================================================== */}
                {/* QUANTITY SELECTOR: For Tiffin & Tea/Snacks (Min 1, Max 10)  */}
                {/* Enforces 10 tokens maximum per employee per food type today */}
                {/* =========================================================== */}
                {isQtyAvailable && (
                  <div className="bg-amber-50/95 border-2 border-amber-300 rounded-2xl p-3 flex flex-row items-center justify-between gap-3 shadow-2xs animate-in fade-in slide-in-from-bottom-2 duration-300 shrink-0 my-1 w-full max-w-xl mx-auto">
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-amber-500 text-white flex items-center justify-center font-black text-sm shadow-xs shrink-0">
                        Qty
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center space-x-2">
                          <span className="text-xs sm:text-sm font-black text-slate-900 uppercase tracking-tight">
                            Select Quantity
                          </span>
                          <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                            isDailyLimitReached
                              ? 'bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-amber-200 text-amber-900 border-amber-300'
                          }`}>
                            {isDailyLimitReached ? `Daily Limit Reached (${maxAllowedToday}/${maxAllowedToday})` : `Remaining: ${remainingToday} of ${maxAllowedToday}`}
                          </span>
                        </div>
                        <p className="text-[10px] text-amber-900 font-medium mt-0.5 truncate">
                          {alreadyTakenToday > 0
                            ? `Taken today: ${alreadyTakenToday} tokens • Max ${maxAllowedToday} per day`
                            : `Maximum ${maxAllowedToday} tokens per day for this food type`}
                        </p>
                      </div>
                    </div>

                    {/* Plus and Minus buttons to select quantity: min 1, max remainingToday */}
                    <div className="flex items-center space-x-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playSelectSound();
                          setSnacksQty((q) => Math.max(1, q - 1));
                        }}
                        disabled={snacksQty <= 1 || isDailyLimitReached}
                        className="w-10 h-10 rounded-xl bg-white hover:bg-slate-100 text-slate-900 border border-slate-300 font-black text-xl flex items-center justify-center shadow-2xs active:scale-95 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                        title="Decrease quantity"
                      >
                        -
                      </button>

                      <div className="w-10 text-center">
                        <span className="font-black text-2xl text-slate-950 font-mono">
                          {isDailyLimitReached ? 0 : snacksQty}
                        </span>
                        <span className="text-[8px] text-slate-500 block -mt-1 font-bold">
                          QTY
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playSelectSound();
                          setSnacksQty((q) => Math.min(remainingToday, q + 1));
                        }}
                        disabled={snacksQty >= remainingToday || isDailyLimitReached}
                        className="w-10 h-10 rounded-xl bg-white hover:bg-slate-100 text-slate-900 border border-slate-300 font-black text-xl flex items-center justify-center shadow-2xs active:scale-95 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                        title="Increase quantity"
                      >
                        +
                      </button>
                    </div>
                  </div>
                )}


                {/* Bottom Row: Selected Meal Session & Confirm Print Button */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-2.5 sm:p-3 flex flex-row items-center justify-between gap-3 shrink-0 w-full max-w-xl mx-auto">
                  <div className="min-w-0">
                    <span className="text-[10px] text-slate-400 font-semibold uppercase block">
                      Selected Session
                    </span>
                    <div className="flex items-center space-x-2 mt-0.5">
                      <span className="text-sm font-black text-slate-900 truncate">
                        {selectedMealSlot}
                      </span>
                      {isQtyAvailable && snacksQty > 1 && !isDailyLimitReached && (
                        <span className="text-[10px] font-mono bg-amber-100 text-amber-900 px-2 py-0.5 rounded-full font-bold border border-amber-300">
                          {snacksQty} Slips
                        </span>
                      )}
                      <span className="text-[9px] font-mono bg-emerald-100 text-emerald-800 px-2 py-0.2 rounded-full font-bold border border-emerald-200">
                        80mm Thermal
                      </span>
                    </div>
                  </div>

                  <button
                    id="btnConfirmAndPrintSlip"
                    onClick={handleConfirmAndPrint}
                    disabled={Boolean(duplicateOrder) || isDispensing || (isQtyAvailable && isDailyLimitReached)}
                    className={`px-6 py-2.5 rounded-xl font-bold text-xs sm:text-sm shadow-sm transition-all transform active:scale-95 flex items-center justify-center space-x-2 shrink-0 cursor-pointer ${
                      duplicateOrder || isDispensing || (isQtyAvailable && isDailyLimitReached)
                        ? 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20'
                    }`}
                  >
                    <Printer className="w-4 h-4" />
                    <span>
                      {isDispensing
                        ? 'Dispensing...'
                        : isDailyLimitReached
                        ? 'Daily Limit Reached (10/10)'
                        : isQtyAvailable && snacksQty > 1
                        ? `Confirm & Print ${snacksQty} Slips (₹${(mealSlots.find(s => s.name === selectedMealSlot)?.rate ?? 40) * snacksQty})`
                        : `Confirm & Print Slip (₹${mealSlots.find(s => s.name === selectedMealSlot)?.rate ?? 40})`}
                    </span>
                  </button>
                </div>
              </>
            )}

          </div>

        </div>
      )}


      {/* Floating Feedback Button in Right Down Corner: ONLY in first scanning page, disappears when verified */}
      {kioskStep === 'SCANNING' && !isScanVerified && !currentEmployee && !lastPrintedOrder && (
        <div className="fixed bottom-3 right-3 sm:bottom-4 sm:right-4 z-40 print:hidden">
          <button
            type="button"
            onClick={() => {
              soundEngine.playSelectSound();
              setIsFeedbackModalOpen(true);
            }}
            className="group px-4 py-2.5 bg-white hover:bg-emerald-50 text-slate-800 hover:text-emerald-900 border-2 border-emerald-500 rounded-full font-bold shadow-lg shadow-emerald-900/10 flex items-center space-x-2 transition-all transform active:scale-95 cursor-pointer backdrop-blur"
            title="Give Food & Service Feedback"
          >
            <div className="w-6 h-6 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs">
              <Star className="w-3.5 h-3.5 fill-amber-300 stroke-amber-400" />
            </div>
            <span className="text-xs sm:text-sm font-black tracking-tight">
              Feedback <span className="text-[11px] text-emerald-700 font-sans hidden sm:inline">(கருத்து)</span>
            </span>
          </button>
        </div>
      )}

      {/* Food Feedback Modal */}
      <FeedbackModal
        isOpen={isFeedbackModalOpen}
        onClose={() => setIsFeedbackModalOpen(false)}
        defaultSlot={selectedMealSlot}
      />

    </div>
  );
};
