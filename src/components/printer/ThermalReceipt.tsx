import React, { useEffect } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import type { Order } from '../../types';
import { canteenService, formatTokenNumber } from '../../services/canteenService';
import { Printer, CheckCircle2 } from 'lucide-react';

import { ESSLEE_LOGO_BASE64 } from '../../assets/logoBase64';

interface ThermalReceiptProps {
  order?: Order;
  orders?: Order[];
  onSendToScanner?: (orderUuid: string) => void;
  onPrint?: () => void;
}

// Single slip layout matching user reference specifications and esslee branding
const ThermalSlipContent: React.FC<{
  ord: Order;
  rateVal: number;
  formattedDate: string;
  formattedTime: string;
  tamilMealName: string;
}> = ({ ord, rateVal, formattedDate, formattedTime, tamilMealName }) => {
  return (
    <div
      data-order-uuid={ord.orderUuid}
      data-token={ord.token}
      className="tvs-slip-page w-[268px] max-w-[268px] bg-white text-black font-sans px-1 py-0.5 print:w-[68mm] print:max-w-[68mm] print:p-0 print:mx-auto select-none border-0 shadow-none outline-none"
    >
      {/* Top 2-Column Side-by-Side Content */}
      <div className="flex items-stretch justify-between gap-1.5">
        {/* Left Column: esslee Logo, QR Code, ORD UUID */}
        <div className="w-[114px] print:w-[30mm] shrink-0 flex flex-col items-center text-left">
          {/* esslee Logo - Elongated in top of QR code */}
          <div className="flex items-center justify-center w-full mb-1 h-[34px] overflow-hidden">
            <img
              src={ESSLEE_LOGO_BASE64}
              alt="esslee"
              className="w-full h-full object-fill"
            />
          </div>

          {/* QR Code Container with 2px solid black border */}
          <div className="p-0.5 bg-white border-2 border-black flex items-center justify-center w-full aspect-square">
            <QRCodeSVG
              value={ord.orderUuid}
              size={104}
              level="M"
              includeMargin={false}
              fgColor="#000000"
              bgColor="#ffffff"
            />
          </div>

          {/* ORD UUID */}
          <div className="text-[9px] font-mono font-medium text-black tracking-tighter mt-1 select-all break-all leading-tight w-full text-left">
            {ord.orderUuid}
          </div>
        </div>

        {/* Right Column: Rate Box, QTY, Food Type Box (Tamil & English) */}
        <div className="flex-1 min-w-0 flex flex-col justify-between pl-0.5 text-left">
          {/* Top Right: Big Amount Box */}
          <div className="border-2 border-black py-1 px-1.5 flex items-center justify-center relative min-h-[74px] w-full">
            <span className="absolute top-1 left-1.5 text-xs font-black text-black font-sans leading-none tracking-tight">
              RS:
            </span>
            <span className="text-[58px] font-black text-black leading-none tracking-tight text-center">
              {rateVal}
            </span>
          </div>

          {/* Meal Logo (Pure Inline SVG Code, No Image, No Outer Box) */}
          <div className="flex items-center justify-center py-0.5 my-0.5">
            {ord.meal === 'Lunch' ? (
              <svg viewBox="0 0 100 100" className="h-12 w-12" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="50" cy="50" r="46" stroke="#000" strokeWidth="3.2" fill="#fff" />
                <path d="M41 25c-2-4 2-7 0-11M50 23c-2-4 2-7 0-11M59 25c-2-4 2-7 0-11" stroke="#000" strokeWidth="2.6" strokeLinecap="round" />
                <path d="M31 44c4-9 34-9 38 0" stroke="#000" strokeWidth="2.4" fill="#fff" />
                <path d="M29 44h42c0 12-9 19-21 19s-21-7-21-19Z" fill="#000" />
                <ellipse cx="22" cy="50" rx="10" ry="5" fill="#fff" stroke="#000" strokeWidth="2.2" />
                <path d="M12 50c0 6 4 10 10 10s10-4 10-10Z" fill="#000" />
                <ellipse cx="34" cy="60" rx="10" ry="5" fill="#fff" stroke="#000" strokeWidth="2.2" />
                <path d="M24 60c0 6 4 10 10 10s10-4 10-10Z" fill="#000" />
                <path d="M51 67l23-17c3 8-2 16-10 19-6 2-11 0-13-2Z" fill="#fff" stroke="#000" strokeWidth="2.2" strokeLinejoin="round" />
                <text x="50" y="85" textAnchor="middle" fill="#000" fontSize="13" fontWeight="900" fontFamily="sans-serif">LUNCH</text>
              </svg>
            ) : ord.meal === 'Tiffin' ? (
              <svg viewBox="0 0 100 100" className="h-12 w-12" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="50" cy="50" r="46" stroke="#000" strokeWidth="3.2" fill="#fff" />
                <path d="M41 25c-2-4 2-7 0-11M50 23c-2-4 2-7 0-11M59 25c-2-4 2-7 0-11" stroke="#000" strokeWidth="2.6" strokeLinecap="round" />
                <path d="M24 44l46-13c5 2 6 13 1 17l-45 6c-4-2-4-8-2-10Z" fill="#fff" stroke="#000" strokeWidth="2.6" strokeLinejoin="round" />
                <ellipse cx="70" cy="40" rx="4" ry="8" stroke="#000" strokeWidth="2" fill="#fff" />
                <ellipse cx="26" cy="54" rx="10" ry="5" fill="#fff" stroke="#000" strokeWidth="2.2" />
                <path d="M16 54c0 6 4 10 10 10s10-4 10-10Z" fill="#000" />
                <path d="M45 62c0-7 7-11 14-11s14 4 14 11c0 4-6 6-14 6s-14-2-14-6Z" fill="#fff" stroke="#000" strokeWidth="2.4" />
                <path d="M33 66c0-7 7-11 14-11s14 4 14 11c0 4-6 6-14 6s-14-2-14-6Z" fill="#fff" stroke="#000" strokeWidth="2.4" />
                <text x="50" y="85" textAnchor="middle" fill="#000" fontSize="13" fontWeight="900" fontFamily="sans-serif">TIFFIN</text>
              </svg>
            ) : (ord.meal as string) === 'Dinner' ? (
              <svg viewBox="0 0 100 100" className="h-12 w-12" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="50" cy="50" r="46" stroke="#000" strokeWidth="3.2" fill="#fff" />
                <path d="M56 14a11 11 0 1 0 12 15 9 9 0 0 1-12-15Z" fill="#000" />
                <circle cx="34" cy="22" r="2" fill="#000" />
                <circle cx="72" cy="20" r="1.5" fill="#000" />
                <ellipse cx="50" cy="56" rx="28" ry="12" fill="#fff" stroke="#000" strokeWidth="2.8" />
                <ellipse cx="42" cy="54" rx="11" ry="6" fill="#000" />
                <path d="M54 57c3-5 11-5 15 0-3 4-11 4-15 0Z" fill="#000" />
                <text x="50" y="85" textAnchor="middle" fill="#000" fontSize="13" fontWeight="900" fontFamily="sans-serif">DINNER</text>
              </svg>
            ) : (
              <svg viewBox="0 0 100 100" className="h-12 w-12" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="50" cy="50" r="46" stroke="#000" strokeWidth="3.2" fill="#fff" />
                <path d="M41 24c-2-4 2-7 0-11M50 22c-2-4 2-7 0-11M59 24c-2-4 2-7 0-11" stroke="#000" strokeWidth="2.6" strokeLinecap="round" />
                <path d="M34 36h32v14c0 9-7 15-16 15s-16-6-16-15V36Z" fill="#fff" stroke="#000" strokeWidth="2.8" />
                <path d="M66 40h6a5 5 0 0 1 0 10h-6" stroke="#000" strokeWidth="2.8" strokeLinecap="round" />
                <path d="M22 65c8 5 48 5 56 0" stroke="#000" strokeWidth="3" strokeLinecap="round" />
                <path d="M46 53c3-6 9-6 9-6s0 6-6 9c-2 1-3-1-3-3Z" fill="#000" />
                <path d="M20 62l10-16 10 16H20Z" fill="#fff" stroke="#000" strokeWidth="2.4" strokeLinejoin="round" />
                <path d="M31 64l10-16 10 16H31Z" fill="#fff" stroke="#000" strokeWidth="2.4" strokeLinejoin="round" />
                <text x="50" y="79" textAnchor="middle" fill="#000" fontSize="9.5" fontWeight="900" fontFamily="sans-serif">TEA &amp;</text>
                <text x="50" y="89" textAnchor="middle" fill="#000" fontSize="9.5" fontWeight="900" fontFamily="sans-serif">SNACKS</text>
              </svg>
            )}
          </div>

          {/* Food Type Box */}
          <div className="border-2 border-black text-center py-1 px-1 flex flex-col justify-center mt-auto">
            <div className="font-black text-[14px] text-black leading-tight">
              {(ord.meal as string) === 'Dinner'
                ? 'இரவு உணவு'
                : (ord.meal as string) === 'Morning Tea/Snacks'
                ? 'காலை தேநீர் & ஸ்நாக்ஸ்'
                : tamilMealName}
            </div>
            <div className="border-t-2 border-black font-black text-base text-black leading-tight pt-0.5 mt-0.5">
              {ord.meal}
            </div>
          </div>
        </div>
      </div>

      {/* Spanning Info Below Columns: Token #, Name, ID & Time/Date */}
      <div className="w-full mt-1 text-left">
        <div className="text-[20px] font-black text-black leading-tight tracking-tight">
          Token # {formatTokenNumber(ord.token)}
        </div>

        <div className="text-xs font-bold text-black mt-0.5 leading-tight truncate">
          Name: {ord.name}
        </div>

        <div className="flex items-center justify-between text-[11px] font-bold text-black mt-0.5 leading-tight">
          <span>
            ID: {ord.userId} (
            {ord.unit ||
              canteenService
                .getEmployees()
                .find((e) => String(e.id).trim().toUpperCase() === String(ord.userId).trim().toUpperCase())
                ?.unit ||
              'Unit-1'}
            )
          </span>
          <span className="font-sans font-bold">{formattedTime} | {formattedDate}</span>
        </div>
      </div>

      {/* Bottom Dashed Separator Line */}
      <div className="w-full border-t border-dashed border-black my-1" />

      {/* Footer Notice (tight bottom edge, no trailing margin) */}
      <div className="w-full text-center text-[9.5px] font-sans font-bold text-black leading-tight tracking-tight">
        Present the slip at canteen counter
      </div>
      <div className="w-full flex items-center justify-center gap-1 mt-0.5 mb-0 pb-0 leading-none">
        <span className="text-[9px] font-black tracking-tight text-black">Suvayum</span>
        <span className="text-[8px] font-sans font-bold text-black">by Texplus</span>
      </div>
    </div>
  );
};

export interface ThermalReceiptHandle {
  printAll: () => Promise<void>;
  printSlip: (ord: Order) => Promise<void>;
}

interface ThermalReceiptProps {
  order?: Order;
  orders?: Order[];
  onSendToScanner?: (orderUuid: string) => void;
  onPrint?: () => void;
  onPrintingStateChange?: (isPrinting: boolean) => void;
}

export const ThermalReceipt = React.forwardRef<ThermalReceiptHandle, ThermalReceiptProps>((
  {
    order,
    orders,
    onPrint,
    onPrintingStateChange,
  },
  ref
) => {
  const ordersList: Order[] = orders && orders.length > 0 
    ? orders 
    : (order ? [order] : []);

  const [activePrintOrder, setActivePrintOrder] = React.useState<Order | null>(null);
  const [isPrintingBatch, setIsPrintingBatch] = React.useState<boolean>(false);
  const [printingIndex, setPrintingIndex] = React.useState<number>(0);
  const isPrintingRef = React.useRef<boolean>(false);

  // Deduplicate by orderUuid so each unique token is only ever rendered & printed once
  const uniqueOrdersList = React.useMemo(() => {
    const seen = new Set<string>();
    const out: Order[] = [];
    for (const o of ordersList) {
      const key = String(o?.orderUuid || o?.id || `${o?.token}-${o?.timestamp}`);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(o);
      }
    }
    return out;
  }, [ordersList]);

  // Wait until React commits and Chrome paints the exact slip inside #canteen-print-portal
  const waitForPortalSlipReady = async (expectedUuid: string) => {
    const deadline = Date.now() + 1200;
    while (Date.now() < deadline) {
      const portal = document.getElementById('canteen-print-portal');
      const slipEl = portal?.querySelector('[data-order-uuid]');
      const renderedUuid = slipEl?.getAttribute('data-order-uuid');
      const hasQr = Boolean(slipEl?.querySelector('svg'));
      if (renderedUuid === expectedUuid && hasQr) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    // Let Chrome flush two animation frames so QR SVG & text pixels are freshly painted before snapshotting
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
    await new Promise((r) => setTimeout(r, 180));
  };

  // Call window.print() and wait for Chrome's afterprint event (with safety fallback for --kiosk-printing)
  const triggerPrintAndWait = () =>
    new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener('afterprint', finish);
        clearTimeout(fallback);
        resolve();
      };
      const fallback = setTimeout(finish, 2500);
      window.addEventListener('afterprint', finish, { once: true });
      try {
        window.print();
      } catch (err) {
        console.warn('Print job error:', err);
        finish();
      }
    });

  // Hook body class for print isolation
  useEffect(() => {
    if (uniqueOrdersList.length > 0 && typeof document !== 'undefined') {
      document.body.classList.add('has-receipt-print');
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.body.classList.remove('has-receipt-print');
      }
    };
  }, [uniqueOrdersList.length]);

  // Print a single specific slip
  const printSingleSlip = async (ord: Order) => {
    if (isPrintingRef.current) return;
    isPrintingRef.current = true;
    try {
      flushSync(() => {
        setIsPrintingBatch(true);
        setActivePrintOrder(ord);
      });
      await waitForPortalSlipReady(ord.orderUuid);
      await triggerPrintAndWait();
      await new Promise((r) => setTimeout(r, 300));
    } finally {
      flushSync(() => {
        setActivePrintOrder(null);
        setIsPrintingBatch(false);
      });
      isPrintingRef.current = false;
    }
  };

  // Sequential Printing: Synchronously mounts each unique slip once, verifies DOM, waits for afterprint
  const printSequentially = async (listToPrint: Order[] = uniqueOrdersList) => {
    if (isPrintingRef.current) return;
    const deduped: Order[] = [];
    const seen = new Set<string>();
    for (const o of listToPrint || []) {
      if (!o) continue;
      const key = String(o.orderUuid || o.id || `${o.token}-${o.timestamp}`);
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(o);
      }
    }
    if (deduped.length === 0) return;

    isPrintingRef.current = true;
    flushSync(() => {
      setIsPrintingBatch(true);
      setPrintingIndex(0);
    });
    if (onPrintingStateChange) onPrintingStateChange(true);

    try {
      for (let i = 0; i < deduped.length; i++) {
        const target = deduped[i];
        flushSync(() => {
          setPrintingIndex(i + 1);
          setActivePrintOrder(target);
        });
        await waitForPortalSlipReady(target.orderUuid);
        await triggerPrintAndWait();
        if (i < deduped.length - 1) {
          // Give the thermal printer driver spooler time to finish cutting before swapping DOM for next slip
          await new Promise((resolve) => setTimeout(resolve, 450));
        }
      }
    } finally {
      flushSync(() => {
        setActivePrintOrder(null);
        setIsPrintingBatch(false);
        setPrintingIndex(0);
      });
      isPrintingRef.current = false;
      if (onPrintingStateChange) onPrintingStateChange(false);
    }
  };

  React.useImperativeHandle(ref, () => ({
    printAll: () => printSequentially(uniqueOrdersList),
    printSlip: (ord: Order) => printSingleSlip(ord),
  }));

  if (uniqueOrdersList.length === 0) return null;

  const handlePrintAll = () => {
    if (onPrint) {
      onPrint();
    } else {
      printSequentially(uniqueOrdersList);
    }
  };

  // Helper to format Date to DD-MM-YYYY
  const getFormattedDate = (ord: Order) => {
    if (ord.dateStr && /^\d{4}-\d{2}-\d{2}$/.test(ord.dateStr)) {
      const [y, m, d] = ord.dateStr.split('-');
      return `${d}-${m}-${y}`;
    }
    const d = ord.timestamp ? new Date(ord.timestamp) : new Date();
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    return `${day}-${month}-${d.getFullYear()}`;
  };

  // Helper to format Time to 12hr hh:mm am/pm
  const getFormattedTime = (ord: Order) => {
    if (ord.issuedAt) {
      const match = ord.issuedAt.match(/^(\d{1,2}:\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
      if (match) {
        return `${match[1]} ${(match[2] || '').toLowerCase()}`.trim();
      }
      return ord.issuedAt;
    }
    const d = ord.timestamp ? new Date(ord.timestamp) : new Date();
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }).toLowerCase();
  };

  // Helper for pure Tamil Meal Name (no brackets, no English)
  const getTamilMealName = (meal: string) => {
    const slot = canteenService.getMealSlots().find((s) => s.name === meal);
    let name = slot?.tamilDisplayName;
    if (!name) {
      const lower = (meal || '').toLowerCase();
      if (lower.includes('tiffin') || lower.includes('breakfast')) name = 'காலை உணவு';
      else if (lower.includes('lunch')) name = 'மதிய உணவு';
      else if (lower.includes('tea') || lower.includes('snack')) name = 'தேநீர் & ஸ்நாக்ஸ்';
      else name = meal;
    }
    if (name === 'டிபன்') name = 'காலை உணவு';
    // Strictly remove any parentheses, brackets, or English alphabet characters
    return name.replace(/\(.*?\)/g, '').replace(/[a-zA-Z]/g, '').trim();
  };

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      {/* On-Screen Receipt Preview Container (Hidden during physical print) */}
      <div
        id="tvsSlipPrintArea"
        className="flex flex-col items-center gap-3 print:hidden max-h-[360px] overflow-y-auto p-1 w-full"
      >
        {uniqueOrdersList.map((ord, idx) => (
          <div key={`preview-wrap-${ord.id || ord.orderUuid || idx}`} className="flex flex-col items-center gap-1.5 w-full">
            {uniqueOrdersList.length > 1 && (
              <div className="flex items-center justify-between w-[270px] px-1 text-[11px] font-mono text-slate-500 font-bold">
                <span>Slip {idx + 1} of {uniqueOrdersList.length}</span>
                <button
                  type="button"
                  onClick={() => printSingleSlip(ord)}
                  className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded text-[10px] font-bold border border-slate-300 transition-all cursor-pointer"
                >
                  Print Slip #{formatTokenNumber(ord.token)}
                </button>
              </div>
            )}
            <ThermalSlipContent
              ord={ord}
              rateVal={ord.rate ?? 40}
              formattedDate={getFormattedDate(ord)}
              formattedTime={getFormattedTime(ord)}
              tamilMealName={getTamilMealName(ord.meal)}
            />
          </div>
        ))}
      </div>

      {/* Dedicated Portal Directly on document.body for Physical Printing */}
      {/* CRITICAL: ONLY 1 SLIP IS RENDERED PER PRINT JOB; NEVER FALL BACK TO ordersList[0] DURING A BATCH */}
      {typeof document !== 'undefined' && createPortal(
        <div id="canteen-print-portal">
          {(() => {
            const ordToPrint = activePrintOrder ?? (isPrintingBatch ? null : uniqueOrdersList[0]);
            if (!ordToPrint) return null;
            return (
              <ThermalSlipContent
                key={`portal-slip-${ordToPrint.orderUuid || ordToPrint.id}`}
                ord={ordToPrint}
                rateVal={ordToPrint.rate ?? 40}
                formattedDate={getFormattedDate(ordToPrint)}
                formattedTime={getFormattedTime(ordToPrint)}
                tamilMealName={getTamilMealName(ordToPrint.meal)}
              />
            );
          })()}
        </div>,
        document.body
      )}

      {/* Quick Action buttons (hidden on physical print) */}
      <div className="flex flex-wrap items-center justify-center gap-2 print:hidden">
        <button
          onClick={handlePrintAll}
          disabled={isPrintingBatch}
          className="px-4 py-2 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-800 border border-slate-300 rounded-xl text-xs font-bold shadow-2xs flex items-center space-x-1.5 transition-colors cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5 text-slate-600" />
          <span>
            {isPrintingBatch
              ? `Printing Slip ${printingIndex} of ${uniqueOrdersList.length}...`
              : uniqueOrdersList.length > 1
              ? `Print All ${uniqueOrdersList.length} Slips (One by One)`
              : 'Physical Print (80mm)'}
          </span>
        </button>
      </div>

      <div className="flex items-center space-x-1.5 text-xs text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 print:hidden font-medium">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
        <span>
          {uniqueOrdersList.length > 1 
            ? `${uniqueOrdersList.length} Individual Slips Generated (${uniqueOrdersList.length} Unique QRs • Prints One-by-One)` 
            : 'Compact Thermal Slip Ready'}
        </span>
      </div>
    </div>
  );
});

ThermalReceipt.displayName = 'ThermalReceipt';
