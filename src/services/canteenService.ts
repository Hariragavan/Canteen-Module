import type {
  Employee,
  FingerprintRecord,
  MealFeedback,
  MealSlotConfig,
  MealSlotName,
  Order,
  VerificationResult,
  TransportUnit,
  FoodTransportRecord,
} from '../types';
import { apiClient } from './apiClient';
import {
  exportOrdersToCSV,
  exportOrdersToExcel,
  exportOrdersToPDF,
  exportPersonSpendingCSV,
  exportPersonSpendingExcel,
  exportPersonSpendingPDF,
  computePersonSpendingRows,
} from './reportExportService';

const STORAGE_ORDERS_KEY = 'canteen_local_orders_v3';
const STORAGE_TOKEN_KEY = 'canteen_token_seq_v3';
const STORAGE_EMPLOYEES_KEY = 'canteen_local_employees_v4';
const STORAGE_MEAL_SLOTS_KEY = 'canteen_custom_menu_slots_permanent';
const STORAGE_FEEDBACK_KEY = 'canteen_customer_feedbacks_v1';
const STORAGE_DELETED_EMPLOYEES_KEY = 'canteen_deleted_employees_tombstone_v1';
const STORAGE_TRANSPORT_UNITS_KEY = 'canteen_transport_units_v1';
const STORAGE_FOOD_TRANSPORT_KEY = 'canteen_food_transport_records_v1';
export const HARD_PURGED_USER_IDS = new Set<string>();

export const DEFAULT_TRANSPORT_UNITS: TransportUnit[] = [
  { id: 'UNIT-1', name: 'Unit 1 - Spinning Division', location: 'Block A, North Wing', contactPerson: 'Suresh Kumar' },
  { id: 'UNIT-2', name: 'Unit 2 - Weaving Division', location: 'Block B, Main Plant', contactPerson: 'Murugan R' },
  { id: 'UNIT-3', name: 'Unit 3 - Processing & Dyeing', location: 'Industrial Sector 4', contactPerson: 'Anand P' },
  { id: 'UNIT-4', name: 'Unit 4 - Garments & Packing', location: 'South Campus Gate 2', contactPerson: 'Karthik S' },
  { id: 'UNIT-HQ', name: 'Admin Block & Executive Office', location: 'Central Headquarters', contactPerson: 'HR Frontdesk' },
];

export const DEFAULT_MEAL_SLOTS: MealSlotConfig[] = [
  {
    name: 'Tiffin',
    startTime: '07:30',
    endTime: '11:00',
    displayName: 'Tiffin',
    tamilDisplayName: 'காலை உணவு',
    emoji: '🥞',
    category: 'Morning',
    description: '',
    rate: 40,
    cost: 40,
    isEligible: true,
    isActive: true,
  },
  {
    name: 'Lunch',
    startTime: '12:00',
    endTime: '15:30',
    displayName: 'Lunch',
    tamilDisplayName: 'மதிய உணவு',
    emoji: '🍛',
    category: 'Active Now',
    description: '',
    rate: 40,
    cost: 40,
    isEligible: true,
    isActive: true,
  },
  {
    name: 'Tea/Snacks',
    startTime: '15:30',
    endTime: '18:30',
    displayName: 'Tea/Snacks',
    tamilDisplayName: 'தேநீர் & ஸ்நாக்ஸ்',
    emoji: '☕',
    category: 'Evening',
    description: '',
    rate: 20,
    cost: 20,
    isEligible: true,
    isActive: true,
  },
];

export const MEAL_SLOTS: MealSlotConfig[] = DEFAULT_MEAL_SLOTS;

export function normalizeDescriptor(val: unknown): number[] | null {
  if (!val) return null;
  if (Array.isArray(val) && val.length === 128) {
    return val.map(Number);
  }
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed) && parsed.length === 128) {
        return parsed.map(Number);
      }
      if (typeof parsed === 'object' && parsed !== null) {
        const values = Object.values(parsed).map(Number);
        if (values.length === 128) return values;
      }
    } catch {
      return null;
    }
  }
  if (typeof val === 'object' && val !== null) {
    const values = Object.values(val).map(Number);
    if (values.length === 128) return values;
  }
  return null;
}

export const INITIAL_EMPLOYEES: Employee[] = [];

export const isStaleDummyDescription = (desc?: string): boolean => {
  if (!desc) return false;
  const d = desc.toLowerCase().trim();
  return (
    d.includes('steamed idli, crispy medu vada') ||
    d.includes('executive lunch platter') ||
    d.includes('executive meals, basmati rice') ||
    d.includes('special masala tea, filter coffee, hot samosa') ||
    d.includes('complete south indian veg thali') ||
    d.includes('special masala chai & hot snacks')
  );
};

export function formatTokenNumber(token: number | string | undefined | null): string {
  const n = Math.floor(Number(token) || 0);
  if (n <= 0) return '001';
  const wrapped = ((((n - 1) % 999) + 999) % 999) + 1;
  return String(wrapped).padStart(3, '0');
}

function getIstDateStr(dateObj: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dateObj);
}

class CanteenService {
  private employees: Employee[] = [];
  private fingerprints: FingerprintRecord[] = [];
  private orders: Order[] = [];
  private mealSlots: MealSlotConfig[] = [...DEFAULT_MEAL_SLOTS];
  private transportUnits: TransportUnit[] = [...DEFAULT_TRANSPORT_UNITS];
  private foodTransports: FoodTransportRecord[] = [];
  private feedbacks: MealFeedback[] = [];
  private tokenSeq: number = 1;
  private isLoaded: boolean = false;

  constructor() {
    this.init();
  }

  public getDeletedEmployeeIds(): Set<string> {
    const s = new Set<string>();
    try {
      const raw = localStorage.getItem(STORAGE_DELETED_EMPLOYEES_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          arr.forEach((id: string) => s.add(String(id).trim().toLowerCase()));
        }
      }
    } catch {}
    return s;
  }

  public addDeletedEmployeeId(id: string) {
    const s = this.getDeletedEmployeeIds();
    s.add(String(id).trim().toLowerCase());
    try {
      localStorage.setItem(STORAGE_DELETED_EMPLOYEES_KEY, JSON.stringify(Array.from(s)));
    } catch {}
  }

  public removeDeletedEmployeeId(id: string) {
    const s = this.getDeletedEmployeeIds();
    s.delete(String(id).trim().toLowerCase());
    try {
      localStorage.setItem(STORAGE_DELETED_EMPLOYEES_KEY, JSON.stringify(Array.from(s)));
    } catch {}
  }

  public isDeletedOrSystemId(id: string): boolean {
    if (!id) return true;
    const clean = String(id).trim().toLowerCase();
    if (clean.startsWith('__system_')) return true;
    if (HARD_PURGED_USER_IDS.has(clean)) return true;
    if (this.getDeletedEmployeeIds().has(clean)) return true;
    return false;
  }

  private init() {
    if (this.isLoaded) return;
    try {
      // Do not persist orders, counter tokens, transport, or feedback in localStorage/sessionStorage
      try {
        localStorage.removeItem(STORAGE_ORDERS_KEY);
        localStorage.removeItem(STORAGE_TOKEN_KEY);
        localStorage.removeItem(STORAGE_FOOD_TRANSPORT_KEY);
        localStorage.removeItem(STORAGE_FEEDBACK_KEY);
      } catch {}

      const storedEmployees = localStorage.getItem(STORAGE_EMPLOYEES_KEY);
      const rawSlots = localStorage.getItem(STORAGE_MEAL_SLOTS_KEY);

      if (rawSlots) {
        try {
          const parsed = JSON.parse(rawSlots);
          if (Array.isArray(parsed) && parsed.length > 0) {
            this.mealSlots = parsed;
          }
        } catch {
          this.mealSlots = [...DEFAULT_MEAL_SLOTS];
        }
      }

      this.orders = [];
      this.tokenSeq = 1;
      this.foodTransports = [];
      this.feedbacks = [];

      if (storedEmployees) {
        this.employees = JSON.parse(storedEmployees)
          .filter((emp: any) => !this.isDeletedOrSystemId(emp.id))
          .map((emp: Employee) => ({
            ...emp,
            dept: emp.dept === 'Worker' ? 'Worker' : (emp.dept || 'Worker'),
            role: emp.role === 'Staff' || emp.dept?.toLowerCase().includes('staff') ? 'Staff' : 'Worker',
            face_descriptor: normalizeDescriptor(emp.face_descriptor || emp.embedding),
            embedding: normalizeDescriptor(emp.face_descriptor || emp.embedding),
          }));
      } else {
        this.employees = [...INITIAL_EMPLOYEES];
      }

      const storedUnits = localStorage.getItem(STORAGE_TRANSPORT_UNITS_KEY);
      if (storedUnits) {
        try {
          this.transportUnits = JSON.parse(storedUnits);
        } catch {
          this.transportUnits = [...DEFAULT_TRANSPORT_UNITS];
        }
      }

      this.isLoaded = true;

      // Subscribe to backend updates (debounced light refresh only, no full 7-collection storm)
      apiClient.subscribe(() => {
        // Subscribers pull only what they need; avoid full multi-collection re-fetch storms
      });

      // Fast parallel initial sync of only core kiosk data (no base64 photos / no admin-only collections)
      Promise.all([
        this.syncOrdersToday(),
        this.syncMealSlots(),
        this.syncEmployeesLight(),
      ]).catch(() => {});
    } catch (e) {
      console.warn('Failed loading local canteen data:', e);
      this.orders = [];
      this.employees = [];
    }
  }

  private saveEmployeesLocal() {
    try {
      const sanitized = this.employees.map(({ fingerprints: _fp, photo, ...rest }) => ({
        ...rest,
        photo: photo && photo.startsWith('data:') ? '' : photo,
      }));
      localStorage.setItem(STORAGE_EMPLOYEES_KEY, JSON.stringify(sanitized));
    } catch (e) {
      console.warn('Failed saving Workers to localStorage:', e);
    }
  }

  private saveLocal() {
    // Orders & tokenSeq are strictly live-synced from Atlas DB (no local/session storage)
  }

  private saveTransportUnitsLocal() {
    try {
      localStorage.setItem(STORAGE_TRANSPORT_UNITS_KEY, JSON.stringify(this.transportUnits));
    } catch (e) {
      console.warn('Failed saving transport units to localStorage:', e);
    }
  }

  private saveFoodTransportsLocal() {
    // Food transport records are strictly live-synced from Atlas DB (no local/session storage)
  }

  private saveFeedbacksLocal() {
    // Feedback records are strictly live-synced from Atlas DB (no local/session storage)
  }

  private seedDefaultOrders() {
    this.orders = [];
    this.tokenSeq = 1;
    this.saveLocal();
  }

  public applyRemoteMenuSlots(remoteSlots: MealSlotConfig[]): void {
    if (!Array.isArray(remoteSlots) || remoteSlots.length === 0) return;
    this.mealSlots = remoteSlots;
    this.saveMealSlotsLocal();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('canteen_menu_updated', { detail: this.mealSlots }));
    }
  }

  private syncPromise: Promise<void> | null = null;
  private employeesLightPromise: Promise<void> | null = null;
  private employeesFullPromise: Promise<void> | null = null;
  private employeesPhotosPromise: Promise<void> | null = null;
  private employeesDescriptorsPromise: Promise<void> | null = null;
  private fingerprintsPromise: Promise<void> | null = null;
  private fingerprintsLoaded = false;

  public async syncEmployeesLight(): Promise<void> {
    if (this.employeesLightPromise) return this.employeesLightPromise;
    this.employeesLightPromise = (async () => {
      try {
        const remoteEmps = await apiClient.getEmployees(true);
        if (Array.isArray(remoteEmps) && remoteEmps.length > 0) {
          this.employees = remoteEmps.filter((e) => !this.isDeletedOrSystemId(e.id));
          this.saveEmployeesLocal();
        }
      } finally {
        this.employeesLightPromise = null;
      }
    })();
    return this.employeesLightPromise;
  }

  public async syncEmployeePhotos(): Promise<void> {
    if (this.employeesPhotosPromise) return this.employeesPhotosPromise;
    this.employeesPhotosPromise = (async () => {
      try {
        const photos = await apiClient.getEmployeePhotos();
        if (photos.length > 0) {
          const map = new Map(photos.map((p) => [String(p.id).toUpperCase(), p]));
          this.employees = this.employees.map((e) => {
            const match = map.get(String(e.id).toUpperCase());
            if (!match) return e;
            return {
              ...e,
              photo: match.photo || e.photo,
              biometricModes:
                match.biometricModes && match.biometricModes.length > 0
                  ? match.biometricModes
                  : e.biometricModes,
            };
          });
        }
      } finally {
        this.employeesPhotosPromise = null;
      }
    })();
    return this.employeesPhotosPromise;
  }

  public async syncEmployeeDescriptors(): Promise<void> {
    if (this.employeesDescriptorsPromise) return this.employeesDescriptorsPromise;
    this.employeesDescriptorsPromise = (async () => {
      try {
        const remoteEmps = await apiClient.getEmployees(false, true);
        if (Array.isArray(remoteEmps) && remoteEmps.length > 0) {
          const map = new Map(remoteEmps.map((e) => [String(e.id).toUpperCase(), e]));
          this.employees = remoteEmps
            .filter((e) => !this.isDeletedOrSystemId(e.id))
            .map((e) => {
              const prev = this.employees.find((p) => String(p.id).toUpperCase() === String(e.id).toUpperCase());
              return {
                ...e,
                photo: prev?.photo || e.photo || '',
              };
            });
          void map;
        }
      } finally {
        this.employeesDescriptorsPromise = null;
      }
    })();
    return this.employeesDescriptorsPromise;
  }

  public async syncEmployeesFull(): Promise<void> {
    if (this.employeesFullPromise) return this.employeesFullPromise;
    this.employeesFullPromise = (async () => {
      try {
        const remoteEmps = await apiClient.getEmployees(false);
        if (Array.isArray(remoteEmps) && remoteEmps.length > 0) {
          this.employees = remoteEmps.filter((e) => !this.isDeletedOrSystemId(e.id));
          this.saveEmployeesLocal();
        }
      } finally {
        this.employeesFullPromise = null;
      }
    })();
    return this.employeesFullPromise;
  }

  private ordersTodayPromise: Promise<void> | null = null;

  public async syncOrdersToday(): Promise<void> {
    if (this.ordersTodayPromise) return this.ordersTodayPromise;
    this.ordersTodayPromise = (async () => {
      try {
        const today = this.getTodayDateString();
        // Fetch all recent orders (no date filter) so all unclaimed PRINTED slips appear in Counter View
        const remoteOrders = await apiClient.getOrders(1000);
        if (Array.isArray(remoteOrders)) {
          this.orders = [...remoteOrders].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          const todayTokens = this.orders.filter((o) => o.dateStr === today).map((o) => o.token);
          const maxTodayToken = todayTokens.length > 0 ? Math.max(...todayTokens) : 0;
          this.tokenSeq = maxTodayToken <= 0 ? 1 : (maxTodayToken >= 999 ? 1 : maxTodayToken + 1);
        }
      } finally {
        this.ordersTodayPromise = null;
      }
    })();
    return this.ordersTodayPromise;
  }

  public async syncOrdersByDateRange(from?: string, to?: string, limit = 1000): Promise<void> {
    const remoteOrders = await apiClient.getOrders(limit, { from, to });
    if (Array.isArray(remoteOrders)) {
      this.orders = [...remoteOrders].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    }
  }

  public async syncMealSlots(): Promise<void> {
    const remoteSlots = await apiClient.getMealSlots();
    if (Array.isArray(remoteSlots) && remoteSlots.length > 0) {
      this.applyRemoteMenuSlots(remoteSlots);
    }
  }

  public async syncTransports(): Promise<void> {
    const [remoteUnits, remoteTrans] = await Promise.all([
      apiClient.getTransportUnits(),
      apiClient.getFoodTransports(),
    ]);
    if (Array.isArray(remoteUnits) && remoteUnits.length > 0) {
      this.transportUnits = remoteUnits;
      this.saveTransportUnitsLocal();
    }
    if (Array.isArray(remoteTrans)) {
      this.foodTransports = remoteTrans;
    }
  }

  public async syncFeedbacks(): Promise<void> {
    const remoteFbs = await apiClient.getFeedbacks();
    if (Array.isArray(remoteFbs)) {
      this.feedbacks = remoteFbs;
    }
  }

  public async syncFingerprints(force = false): Promise<void> {
    if (!force && this.fingerprintsLoaded) return;
    if (this.fingerprintsPromise) return this.fingerprintsPromise;
    this.fingerprintsPromise = (async () => {
      try {
        const remoteFps = await apiClient.getFingerprints();
        if (Array.isArray(remoteFps)) {
          this.fingerprints = remoteFps;
          this.fingerprintsLoaded = true;
          const fpMap = new Map<string, FingerprintRecord>();
          remoteFps.forEach((fp) => {
            if (fp.employeeId) fpMap.set(fp.employeeId.toUpperCase(), fp);
          });
          this.employees.forEach((emp) => {
            const matchedFp = fpMap.get(emp.id.toUpperCase());
            if (matchedFp) {
              emp.fingerprints = matchedFp;
              emp.hasFingerprint = true;
              emp.registrationStatus = 'REGISTERED';
              emp.fingerprintTemplateReference = emp.fingerprintTemplateReference || matchedFp.id;
            }
          });
        }
      } finally {
        this.fingerprintsPromise = null;
      }
    })();
    return this.fingerprintsPromise;
  }

  /**
   * Synchronize data with MongoDB backend (deduplicated & parallelized)
   */
  public async syncFromDatabase(): Promise<void> {
    if (this.syncPromise) return this.syncPromise;
    this.syncPromise = (async () => {
      try {
        await Promise.all([
          this.syncEmployeesLight(),
          this.syncOrdersToday(),
          this.syncMealSlots(),
        ]);
      } catch (err) {
        console.warn('syncFromDatabase warning:', err);
      } finally {
        this.syncPromise = null;
      }
    })();
    return this.syncPromise;
  }

  public getFingerprints(): FingerprintRecord[] {
    return this.fingerprints.filter((f) => f.isActive !== false);
  }

  public async saveFingerprint(fp: Partial<FingerprintRecord>): Promise<FingerprintRecord> {
    const saved = await apiClient.saveFingerprint(fp);
    const cleanId = String(saved.employeeId).toUpperCase();
    const existingIdx = this.fingerprints.findIndex((f) => String(f.employeeId).toUpperCase() === cleanId);
    if (existingIdx >= 0) {
      this.fingerprints[existingIdx] = saved;
    } else {
      this.fingerprints.unshift(saved);
    }

    const emp = this.employees.find((e) => String(e.id).toUpperCase() === cleanId);
    if (emp) {
      emp.fingerprints = saved;
      emp.hasFingerprint = true;
      emp.registrationStatus = 'REGISTERED';
      emp.fingerprintTemplateReference = saved.id || emp.fingerprintTemplateReference;
    }
    return saved;
  }

  public async deleteFingerprint(employeeId: string): Promise<void> {
    await apiClient.deleteFingerprint(employeeId);
    const cleanId = String(employeeId).toUpperCase();
    this.fingerprints = this.fingerprints.filter((f) => String(f.employeeId).toUpperCase() !== cleanId);
    const emp = this.employees.find((e) => String(e.id).toUpperCase() === cleanId);
    if (emp) {
      emp.fingerprints = null;
      emp.hasFingerprint = false;
      emp.registrationStatus = 'PENDING';
      emp.fingerprintTemplateReference = '';
    }
  }

  // Alias for backward compatibility
  public async syncFromSupabase(): Promise<void> {
    return this.syncFromDatabase();
  }

  public getEmployees(): Employee[] {
    return this.employees.filter((e) => !this.isDeletedOrSystemId(e.id));
  }

  public async addEmployee(emp: Employee): Promise<void> {
    const targetId = String(emp.id).trim().toUpperCase();
    this.removeDeletedEmployeeId(emp.id);

    const existingIndex = this.employees.findIndex((e) => String(e.id).trim().toUpperCase() === targetId);
    if (existingIndex >= 0) {
      throw new Error(`User with ID ${emp.id} already exists.`);
    }

    const cleanEmp: Employee = {
      ...emp,
      id: targetId,
      face_descriptor: emp.face_descriptor || emp.embedding || null,
      embedding: emp.face_descriptor || emp.embedding || null,
    };

    // Save to MongoDB backend
    try {
      await apiClient.createEmployee(cleanEmp);
    } catch (err) {
      console.warn('Backend Worker creation warning:', err);
    }

    this.employees.unshift(cleanEmp);
    this.saveEmployeesLocal();
  }

  public async updateEmployee(id: string, updated: Partial<Employee>): Promise<void> {
    const targetId = String(id).trim().toUpperCase();
    const index = this.employees.findIndex((e) => String(e.id).trim().toUpperCase() === targetId);
    if (index === -1) {
      throw new Error(`User with ID ${id} not found.`);
    }

    this.employees[index] = { ...this.employees[index], ...updated };
    this.saveEmployeesLocal();

    try {
      await apiClient.updateEmployee(id, updated);
    } catch (err) {
      console.warn('Backend Worker update warning:', err);
    }
  }

  public async deleteEmployee(id: string): Promise<void> {
    const targetId = String(id).trim().toUpperCase();
    this.addDeletedEmployeeId(id);

    this.employees = this.employees.filter((e) => String(e.id).trim().toUpperCase() !== targetId);
    this.saveEmployeesLocal();

    // Also remove from local fingerprints state
    this.fingerprints = this.fingerprints.filter((fp) => String(fp.employeeId).trim().toUpperCase() !== targetId);

    try {
      await apiClient.deleteEmployee(id);
    } catch (err) {
      console.warn('Backend Worker delete warning:', err);
    }

    try {
      await apiClient.deleteFingerprint(id);
    } catch (err) {
      console.warn('Backend fingerprint delete warning:', err);
    }
  }

  public getOrders(): Order[] {
    return [...this.orders];
  }

  public getOrdersByDate(dateStr: string): Order[] {
    return this.orders.filter((o) => o.dateStr === dateStr);
  }

  public getMealSlots(): MealSlotConfig[] {
    return [...this.mealSlots];
  }

  public saveMealSlotsLocal(): void {
    try {
      localStorage.setItem(STORAGE_MEAL_SLOTS_KEY, JSON.stringify(this.mealSlots));
    } catch (e) {
      console.warn('Failed saving meal slots to localStorage:', e);
    }
  }

  public async updateMealSlots(newSlots: MealSlotConfig[]): Promise<void> {
    this.applyRemoteMenuSlots(newSlots);

    try {
      await apiClient.updateMealSlots(this.mealSlots);
    } catch (e) {
      console.warn('Failed saving meal slots to backend:', e);
    }
  }

  public getTodayDateString(): string {
    return getIstDateStr();
  }

  public getEmployeeMealTokensCountToday(userId: string, meal: MealSlotName): number {
    const today = this.getTodayDateString();
    const userOrdersToday = this.orders.filter(
      (o) =>
        o.userId === userId &&
        (o.meal === meal ||
          (meal === 'Tiffin' && (o.meal === 'Tiffin' || o.meal === 'Breakfast')) ||
          (meal === 'Tea/Snacks' &&
            (o.meal === 'Tea/Snacks' || o.meal === 'Snacks' || (o.meal as string) === 'Tea' || o.meal === 'Tea or Coffee'))) &&
        o.dateStr === today &&
        o.status !== 'CANCELLED'
    );
    return userOrdersToday.reduce((sum, o) => sum + (o.qty ?? 1), 0);
  }

  public getActiveMealSlot(): MealSlotName {
    const now = new Date();
    const curMinutes = now.getHours() * 60 + now.getMinutes();

    const activeSlots = this.mealSlots.filter((s) => s.isActive !== false);
    for (const slot of activeSlots) {
      const [startH, startM] = (slot.startTime || '00:00').split(':').map(Number);
      const [endH, endM] = (slot.endTime || '23:59').split(':').map(Number);
      const startMin = (startH || 0) * 60 + (startM || 0);
      const endMin = (endH || 0) * 60 + (endM || 0);

      if (curMinutes >= startMin && curMinutes <= endMin) {
        return slot.name;
      }
    }

    return activeSlots[0]?.name || 'Lunch';
  }

  public checkDuplicateBooking(userId: string, meal: MealSlotName): Order | undefined {
    if (meal.toLowerCase() !== 'lunch') {
      return undefined;
    }
    const lunchCount = this.getEmployeeMealTokensCountToday(userId, meal);
    if (lunchCount < 5) {
      return undefined;
    }
    const today = new Date().toISOString().slice(0, 10);
    return this.orders.find(
      (o) =>
        o.userId === userId &&
        o.meal.toLowerCase() === 'lunch' &&
        o.dateStr === today &&
        o.status !== 'CANCELLED'
    );
  }

  public async createOrdersBatch(
    employee: Employee,
    meal: MealSlotName,
    items: any[] = [],
    qty: number = 1,
    rate?: number
  ): Promise<Order[]> {
    const count = Math.max(1, Math.min(10, qty || 1));
    const maxPerDay = meal.toLowerCase() === 'lunch' ? 5 : 10;
    const alreadyTaken = this.getEmployeeMealTokensCountToday(employee.id, meal);

    if (alreadyTaken + count > maxPerDay) {
      const remaining = Math.max(0, maxPerDay - alreadyTaken);
      throw new Error(
        `Daily Limit Exceeded: Maximum ${maxPerDay} tokens per day for ${meal}. You have already taken ${alreadyTaken}, only ${remaining} remaining today.`
      );
    }
    const configuredSlot = this.getMealSlots().find((s) => s.name === meal);
    const resolvedRate =
      rate !== undefined && rate !== null ? rate : (configuredSlot?.rate ?? configuredSlot?.cost ?? 40);

    const pendingOrders: Order[] = [];
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dateStr = this.getTodayDateString();

    for (let i = 0; i < count; i++) {
      const tokenNo = ((this.tokenSeq - 1) % 999) + 1;
      this.tokenSeq = tokenNo >= 999 ? 1 : tokenNo + 1;
      const timePart = Date.now().toString(36).toUpperCase().slice(-5).padStart(5, '0');
      const randPart = Math.random().toString(36).substring(2, 4).toUpperCase().padStart(2, '0');
      const numPart = String(tokenNo).padStart(3, '0');
      const orderUuid = `ORD-${timePart}${randPart}-${numPart}`;

      pendingOrders.push({
        id: orderUuid.toLowerCase(),
        token: tokenNo,
        orderUuid,
        userId: employee.id,
        name: employee.name,
        dept: employee.dept,
        unit: employee.unit || 'Unit-1',
        meal,
        items: items || [],
        rate: resolvedRate,
        qty: 1,
        status: 'PRINTED',
        issuedAt: timeStr,
        servedAt: null,
        timestamp: now.getTime() + i,
        dateStr,
      });
    }

    // Use authoritative server-assigned token numbers (atomic DailyCounter #001..#999 across all kiosks)
    let finalOrders: Order[] = pendingOrders;
    try {
      const savedOrders = await apiClient.createOrdersBatch(pendingOrders);
      if (Array.isArray(savedOrders) && savedOrders.length > 0) {
        finalOrders = savedOrders;
        const lastSavedToken = savedOrders[savedOrders.length - 1]?.token || 1;
        this.tokenSeq = lastSavedToken >= 999 ? 1 : lastSavedToken + 1;
      }
    } catch (e) {
      console.warn('Backend createOrdersBatch warning:', e);
    }

    for (const ord of finalOrders) {
      this.orders.unshift(ord);
    }
    this.saveLocal();

    return finalOrders;
  }

  public async createOrder(
    employee: Employee,
    meal: MealSlotName,
    items: any[] = [],
    qty: number = 1,
    rate?: number
  ): Promise<Order> {
    const orders = await this.createOrdersBatch(employee, meal, items, qty, rate);
    return orders[0];
  }

  public async verifyAndServe(rawQuery: string): Promise<VerificationResult> {
    const query = rawQuery.trim();
    if (!query) {
      return { type: 'INVALID_TOKEN', message: 'Empty scan payload' };
    }

    const qUpper = query.toUpperCase();
    const numericMatch = qUpper.match(/^#?0*(\d{1,3})$/);
    const numericToken = numericMatch ? parseInt(numericMatch[1], 10) : null;
    const today = this.getTodayDateString();

    let order = this.orders.find(
      (o) =>
        o.orderUuid.toUpperCase() === qUpper ||
        qUpper.includes(o.orderUuid.toUpperCase())
    );

    if (!order && numericToken !== null) {
      // Prefer today's PRINTED slip, then today's newest slip, then most recent slip matching that token number
      order =
        this.orders.find((o) => o.dateStr === today && o.token === numericToken && o.status === 'PRINTED') ||
        this.orders.find((o) => o.dateStr === today && o.token === numericToken) ||
        this.orders.find((o) => o.token === numericToken && o.status === 'PRINTED') ||
        this.orders.find((o) => o.token === numericToken);
    }

    if (!order) {
      return {
        type: 'INVALID_TOKEN',
        message: `Token "${query}" does not exist in the active canteen ledger.`,
      };
    }

    if (order.status === 'SERVED') {
      return {
        type: 'DUPLICATE_CLAIM',
        order,
        message: `SECURITY ALERT: This meal was already claimed at ${order.servedAt}!`,
        previousServedTime: order.servedAt || 'Earlier today',
      };
    }

    const now = new Date();
    const servedTimeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    order.status = 'SERVED';
    order.servedAt = servedTimeStr;

    this.saveLocal();

    try {
      await apiClient.serveOrder(order.orderUuid);
    } catch (err) {
      console.warn('Backend serveOrder warning:', err);
    }

    return {
      type: 'SUCCESS',
      order,
      scanTime: servedTimeStr,
      message: 'ORDER VERIFIED & DISPENSED',
    };
  }

  public async resetOrder(orderUuidOrId: string): Promise<boolean> {
    const clean = orderUuidOrId.trim().replace(/^#/, '');
    const numericToken = /^\d{1,3}$/.test(clean) ? parseInt(clean, 10) : null;
    const today = this.getTodayDateString();
    const target =
      this.orders.find((o) => o.orderUuid === orderUuidOrId || o.id === orderUuidOrId) ||
      (numericToken !== null
        ? this.orders.find((o) => o.dateStr === today && o.token === numericToken) ||
          this.orders.find((o) => o.token === numericToken)
        : undefined);
    if (!target) return false;

    this.orders = this.orders.filter(
      (o) => o.orderUuid !== target.orderUuid && o.id !== target.id
    );
    this.saveLocal();

    try {
      await apiClient.cancelOrder(target.orderUuid);
    } catch (err) {
      console.warn('Backend cancelOrder warning:', err);
    }

    return true;
  }

  public simulatePeakRush(): void {
    const rushEmployees = this.getEmployees().slice(0, 5);
    if (rushEmployees.length === 0) return;

    const now = new Date();
    const dateStr = this.getTodayDateString();

    rushEmployees.forEach((emp, i) => {
      const token = ((this.tokenSeq - 1) % 999) + 1;
      this.tokenSeq = token >= 999 ? 1 : token + 1;
      const timeMs = now.getTime() - (rushEmployees.length - i) * 25000;
      const timeDate = new Date(timeMs);
      const isServed = i < 3;

      const newOrder: Order = {
        id: `ord-rush-${token}`,
        token,
        orderUuid: `ORD-RUSH-${token}`,
        userId: emp.id,
        name: emp.name,
        dept: emp.dept,
        meal: 'Lunch',
        status: isServed ? 'SERVED' : 'PRINTED',
        issuedAt: timeDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        servedAt: isServed ? new Date(timeMs + 35000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null,
        timestamp: timeMs,
        dateStr,
      };

      this.orders.unshift(newOrder);
    });

    this.saveLocal();
  }

  public resetAllData(): void {
    this.seedDefaultOrders();
    this.employees = [...INITIAL_EMPLOYEES];
    this.saveEmployeesLocal();
  }

  private getTargetOrdersForExport(fromDate?: string, toDate?: string, customOrders?: Order[]): Order[] {
    if (customOrders && customOrders.length > 0) {
      return [...customOrders];
    }
    let targetOrders = [...this.orders];
    if (fromDate && toDate) {
      targetOrders = targetOrders.filter((o) => o.dateStr >= fromDate && o.dateStr <= toDate);
    } else if (fromDate) {
      targetOrders = targetOrders.filter((o) => o.dateStr === fromDate);
    }
    return targetOrders;
  }

  public exportAuditCSV(fromDate?: string, toDate?: string, customOrders?: Order[]): void {
    const targetOrders = this.getTargetOrdersForExport(fromDate, toDate, customOrders);
    exportOrdersToCSV(targetOrders, fromDate, toDate);
  }

  public exportAuditExcel(fromDate?: string, toDate?: string, customOrders?: Order[]): void {
    const targetOrders = this.getTargetOrdersForExport(fromDate, toDate, customOrders);
    exportOrdersToExcel(targetOrders, fromDate, toDate);
  }

  public exportAuditPDF(fromDate?: string, toDate?: string, customOrders?: Order[]): void {
    const targetOrders = this.getTargetOrdersForExport(fromDate, toDate, customOrders);
    exportOrdersToPDF(targetOrders, fromDate, toDate);
  }

  // =========================================================================
  // PERSON-WISE SPENDING EXPORTS (PRINT ALL / SUMMARY REQUIREMENT)
  // =========================================================================
  public getPersonSpendingRows(fromDate?: string, toDate?: string, customOrders?: Order[]) {
    const targetOrders = this.getTargetOrdersForExport(fromDate, toDate, customOrders);
    return computePersonSpendingRows(targetOrders);
  }

  public exportPersonSpendingCSV(fromDate?: string, toDate?: string, customOrders?: Order[]): void {
    const targetOrders = this.getTargetOrdersForExport(fromDate, toDate, customOrders);
    exportPersonSpendingCSV(targetOrders, fromDate, toDate);
  }

  public exportPersonSpendingExcel(fromDate?: string, toDate?: string, customOrders?: Order[]): void {
    const targetOrders = this.getTargetOrdersForExport(fromDate, toDate, customOrders);
    exportPersonSpendingExcel(targetOrders, fromDate, toDate);
  }

  public exportPersonSpendingPDF(fromDate?: string, toDate?: string, customOrders?: Order[]): void {
    const targetOrders = this.getTargetOrdersForExport(fromDate, toDate, customOrders);
    exportPersonSpendingPDF(targetOrders, fromDate, toDate);
  }

  // =========================================================================
  // 1. TRANSPORT UNITS MANAGEMENT
  // =========================================================================
  public getTransportUnits(): TransportUnit[] {
    return [...this.transportUnits];
  }

  public async addTransportUnit(unit: Omit<TransportUnit, 'id'> | TransportUnit): Promise<TransportUnit> {
    const newUnit: TransportUnit = {
      ...unit,
      id: 'id' in unit && unit.id ? unit.id : `UNIT-${Date.now().toString(36).toUpperCase()}`,
    };
    this.transportUnits.push(newUnit);
    this.saveTransportUnitsLocal();

    try {
      await apiClient.createTransportUnit(newUnit);
    } catch (e) {
      console.warn('Transport unit backend save warning:', e);
    }
    return newUnit;
  }

  public async deleteTransportUnit(id: string): Promise<void> {
    this.transportUnits = this.transportUnits.filter((u) => u.id !== id);
    this.saveTransportUnitsLocal();

    try {
      await apiClient.deleteTransportUnit(id);
    } catch (e) {
      console.warn('Transport unit backend delete warning:', e);
    }
  }

  // =========================================================================
  // 2. FOOD TRANSPORT & DISPATCH LEDGER
  // =========================================================================
  public getFoodTransports(): FoodTransportRecord[] {
    return [...this.foodTransports];
  }

  public async addFoodTransport(
    record: Omit<FoodTransportRecord, 'id' | 'timestamp'>
  ): Promise<FoodTransportRecord> {
    const timestamp = Date.now();
    const id = `TRP-${Date.now().toString(36).toUpperCase()}`;
    const newRecord: FoodTransportRecord = {
      ...record,
      id,
      timestamp,
      created_at: new Date(timestamp).toISOString(),
    };

    this.foodTransports.unshift(newRecord);
    this.saveFoodTransportsLocal();

    try {
      await apiClient.createFoodTransport(newRecord);
    } catch (e) {
      console.warn('Food transport backend save warning:', e);
    }
    return newRecord;
  }

  public async deleteFoodTransport(id: string): Promise<void> {
    this.foodTransports = this.foodTransports.filter((t) => t.id !== id);
    this.saveFoodTransportsLocal();

    try {
      await apiClient.deleteFoodTransport(id);
    } catch (e) {
      console.warn('Food transport backend delete warning:', e);
    }
  }

  // =========================================================================
  // 3. MEAL FEEDBACK & EMPLOYEE REVIEWS
  // =========================================================================
  public getFeedbacks(): MealFeedback[] {
    return [...this.feedbacks];
  }

  public async submitFeedback(feedback: MealFeedback): Promise<void> {
    const fb: MealFeedback = {
      ...feedback,
      id: feedback.id || `FB-${Date.now().toString(36).toUpperCase()}`,
    };
    this.feedbacks.unshift(fb);
    this.saveFeedbacksLocal();

    try {
      await apiClient.createFeedback(fb);
    } catch (e) {
      console.warn('Feedback save warning:', e);
    }
  }

  public async deleteFeedback(id: string): Promise<void> {
    this.feedbacks = this.feedbacks.filter((f) => f.id !== id);
    this.saveFeedbacksLocal();

    try {
      await apiClient.deleteFeedback(id);
    } catch (e) {
      console.warn('Feedback delete warning:', e);
    }
  }
}

export const canteenService = new CanteenService();