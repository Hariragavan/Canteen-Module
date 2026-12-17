export type MealSlotName = 'Tiffin' | 'Lunch' | 'Tea/Snacks' | 'Breakfast' | 'Tea or Coffee' | 'Snacks' | 'Dinner';

export type UserRole = 'Worker' | 'Staff';

export type BiometricAdapterType =
  | 'auto'
  | 'zkteco-live20m'
  | 'zkteco-uart'
  | 'rd-service'
  | 'mantra-client'
  | 'secugen-webapi'
  | 'mock';

export type BiometricTemplateFormat =
  | 'ZKFINGER_V10'
  | 'ISO_19794_2'
  | 'ANSI_378'
  | 'PID_XML'
  | 'BITMAP_RAW'
  | 'UNKNOWN';

export interface BiometricDeviceInfo {
  id: string;
  adapterType: BiometricAdapterType;
  isConnected: boolean;
  make: string;           // e.g. 'ZKTeco', 'Mantra', 'Morpho', 'Startek', 'SecuGen'
  model: string;          // e.g. 'Live20M', 'MFS110', 'MFS100'
  serialNo: string;
  firmware?: string;
  port?: number | string; // e.g. 24008, 'COM3', 11100, 8032
  protocol?: string;      // e.g. 'ZKFinger V10.0 USB/UART', 'UIDAI RD Service', 'MFS100 Client'
  templateFormat?: BiometricTemplateFormat;
  width: number;          // e.g. 300 (Live20M)
  height: number;         // e.g. 400 (Live20M)
  supportsLiveness?: boolean;
  supportsOnboardStorage?: boolean;
  capacity?: number;      // e.g. 2000 for Live20M
  error?: string;
}

export interface BiometricSensorConfig {
  id?: string;
  preferredAdapter: BiometricAdapterType;
  zkAgentUrl: string;       // e.g. http://127.0.0.1:24008
  zkConnectionMode: 'auto' | 'usb-sdk' | 'zkbioonline' | 'uart';
  zkUartPort: string;       // e.g. COM3 or /dev/ttyUSB0
  zkBaudRate: number;       // 115200
  minQuality: number;       // Default 60
  matchThreshold: number;   // Default 55 (0-100 scale)
  enableLivenessCheck: boolean;
  mockMode: boolean;
  updatedAt?: string;
}

export interface FingerSample {
  sampleIndex: number;  // 1, 2, or 3 (3-tap angle capture)
  template?: string;    // Canonical Base64 template (ZKFinger V10 / ISO 19794-2 / PID XML)
  isoTemplate: string;  // Kept synced with template for compatibility
  templateFormat?: BiometricTemplateFormat;
  adapterType?: BiometricAdapterType;
  quality: number;      // Capture quality score 0-100
  livenessPassed?: boolean;
  bitmapData?: string;  // Base64 preview thumbnail (300x400 BMP/PNG)
  label?: string;       // e.g. 'Flat Touch', 'Tilt Touch', 'Firm Press'
}

export interface SingleFingerData {
  fingerName: string;   // e.g. 'Right Thumb', 'Primary Touch', 'Backup Touch'
  template?: string;    // Canonical Base64 template
  isoTemplate: string;  // Alias synced with template
  templateFormat?: BiometricTemplateFormat;
  ansiTemplate?: string;
  bitmapData?: string;  // Base64 preview image
  quality: number;      // Capture quality score 0-100
  livenessPassed?: boolean;
  zkFid?: number;       // Optional Live20M onboard slot ID (1..2000)
  samples?: FingerSample[]; // Multi-tap enrollment samples (up to 3 scans)
}

export interface FingerprintRecord {
  id?: string;
  _id?: string;
  employeeId: string;
  employeeName?: string;
  dept?: string;
  finger1: SingleFingerData;
  finger2: SingleFingerData;
  sensorMake?: string;       // e.g. 'ZKTeco', 'Mantra'
  deviceModel?: string;      // e.g. 'Live20M', 'MFS110'
  sensorSerialNo?: string;
  adapterType?: BiometricAdapterType;
  templateFormat?: BiometricTemplateFormat;
  imageWidth?: number;       // 300 for Live20M
  imageHeight?: number;      // 400 for Live20M
  biometricVersion?: string; // 'v2-universal'
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface Employee {
  id: string;          // e.g. EMP-1001 or STF-2001
  name: string;
  dept: string;
  unit?: string;
  photo?: string;
  confidence?: number;
  subsidyRate: number; // 1.0 = 100% covered
  role: UserRole;
  // Universal Biometric details:
  biometricModes?: ('FACE' | 'FINGERPRINT')[];
  fingerprintSensor?: string; // e.g. 'ZKTeco Live20M'
  fingerprints?: FingerprintRecord | null;
  hasFingerprint?: boolean;
  mealEligible?: boolean;
  registrationStatus?: 'PENDING' | 'REGISTERED' | 'SUSPENDED';
  fingerprintTemplateReference?: string;
  // Face Recognition details:
  face_descriptor?: number[] | null;
  embedding?: number[] | null;
}

export interface FingerprintHardwareStatus {
  connected: boolean;
  deviceName: string;
  serialNumber: string;
  firmwareVersion: string;
  sdkInitialized: boolean;
  sensorCount: number;
  width?: number;
  height?: number;
  dpi?: number;
  isCapturing?: boolean;
  errorMessage?: string;
}

export interface MealSlotConfig {
  name: MealSlotName;
  startTime: string;   // '07:30'
  endTime: string;     // '11:00'
  displayName: string;
  tamilDisplayName?: string;
  emoji: string;
  category: 'Morning' | 'Active Now' | 'Afternoon' | 'Evening' | 'Night Slot';
  description: string;
  calories?: number;
  rate?: number;       // Meal cost / rate e.g. 40
  cost?: number;       // Alias for rate
  isEligible: boolean;
  isActive?: boolean;
}

export type OrderStatus = 'PRINTED' | 'SERVED' | 'CANCELLED';

export interface Order {
  id: string;               // UUID or token UUID
  token: number;            // Sequential number e.g. 150
  orderUuid: string;        // ORD-2026-X812
  userId: string;           // EMP-1001
  name: string;
  dept: string;
  unit?: string;
  meal: MealSlotName;
  items?: any[];            // Selected dishes / vertical menu items
  rate?: number;            // Rate / price e.g. 40
  qty?: number;             // Quantity of servings e.g. 1
  status: OrderStatus;
  issuedAt: string;         // '12:35:10 PM'
  servedAt: string | null;  // '12:38:05 PM'
  timestamp: number;        // Epoch ms
  dateStr: string;          // YYYY-MM-DD
}

export interface PersonSpendingRow {
  sNo: number;
  workerId: string;
  empId?: string; // alias for compatibility
  name: string;
  dept: string;
  unit?: string;
  tiffinAmount: number;
  lunchAmount: number;
  snacksAmount: number;
  totalAmount: number;
  tiffinCount: number;
  lunchCount: number;
  snacksCount: number;
  totalOrders: number;
}

export interface VerificationResult {
  type: 'SUCCESS' | 'DUPLICATE_CLAIM' | 'INVALID_TOKEN' | 'IDLE';
  order?: Order;
  message?: string;
  scanTime?: string;
  previousServedTime?: string;
}

export interface PrinterStatus {
  online: boolean;
  model: string;
  paperWidth: string;       // '80mm'
  paperLevelPercent: number;
  headTemperatureC: number;
  cutterStatus: 'OK' | 'WARNING';
}

export interface ScannerStatus {
  connected: boolean;
  model: string;
  mode: 'USB HID Keyboard Wedge';
  lastScanLatencyMs: number;
  lastRawPayload: string;
}

export interface MealFeedback {
  id?: string;
  mealSlot: MealSlotName;
  rating: number; // 1 to 5
  comment?: string;
  timestamp: number;
  dateStr: string;
}

export interface TransportUnit {
  id: string;
  name: string;
  location?: string;
  contactPerson?: string;
}

export interface TransportItem {
  id: string;
  name: string;
  quantity: number;
  unit: 'kg' | 'count' | 'litres' | 'packets';
}

export interface FoodTransportRecord {
  id: string;
  unitName: string;
  mealType: string;
  menuItems: string;
  personCount: number;
  primaryQuantity: number;
  primaryUnit: 'kg' | 'count';
  items?: TransportItem[];
  returnedItems?: TransportItem[];
  returnedQuantity?: number;
  dispatchDate: string; // YYYY-MM-DD
  dispatchTime: string; // e.g. 12:30 PM
  vehicleOrDriver?: string;
  status: 'DISPATCHED' | 'DELIVERED' | 'IN_TRANSIT';
  notes?: string;
  timestamp: number;
  created_at?: string;
}
