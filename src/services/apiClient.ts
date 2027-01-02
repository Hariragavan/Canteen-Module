import type {
  BiometricAdapterType,
  BiometricDeviceInfo,
  BiometricSensorConfig,
  BiometricTemplateFormat,
  Employee,
  FingerprintHardwareStatus,
  FingerprintRecord,
  FoodTransportRecord,
  MealFeedback,
  MealSlotConfig,
  Order,
  TransportUnit,
} from '../types';

export interface DbStatusInfo {
  isConnected: boolean;
  readyState: number;
  host: string;
  name: string;
  uri?: string;
  counts?: {
    employees: number;
    fingerprints?: number;
    orders: number;
    mealSlots: number;
    foodTransports: number;
    feedbacks: number;
  };
}

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/canteen-module')) {
    return '/canteen-module/api';
  }
  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
  return base ? `${base}/api` : '/api';
}

class ApiClient {
  private baseUrl = getApiBaseUrl();
  private subscribers: Set<() => void> = new Set();
  private pollInterval: number | null = null;
  private localHardwareBaseUrl: string | null = null;
  private localHardwareCheckedAt = 0;

  constructor() {
    this.startPolling();
  }

  private isRemoteBrowser(): boolean {
    if (typeof window === 'undefined') return false;
    return !['localhost', '127.0.0.1'].includes(window.location.hostname);
  }

  private async resolveLocalBiometricBase(force = false): Promise<string> {
    if (!this.isRemoteBrowser()) return '';
    const now = Date.now();
    const ttl = this.localHardwareBaseUrl ? 5 * 60 * 1000 : 4000;
    if (!force && now - this.localHardwareCheckedAt < ttl) {
      return this.localHardwareBaseUrl || '';
    }

    for (const candidate of ['http://127.0.0.1:5000', 'http://localhost:5000']) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        // Probe /health (pure Express, zero USB lock) so an active scan never causes a false fallback to Vercel
        const res = await fetch(`${candidate}/health`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (res.ok) {
          this.localHardwareBaseUrl = candidate;
          this.localHardwareCheckedAt = Date.now();
          return candidate;
        }
      } catch {
        // Local kiosk server not running on this candidate URL
      } finally {
        clearTimeout(timer);
      }
    }

    this.localHardwareBaseUrl = null;
    this.localHardwareCheckedAt = Date.now();
    return '';
  }

  private async biometricRequest(endpoint: string, init: RequestInit = {}, forceProbe = false): Promise<Response> {
    const cleanPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const localBase = await this.resolveLocalBiometricBase(forceProbe);
    const headers = new Headers(init.headers || {});
    headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    headers.set('Pragma', 'no-cache');
    headers.set('Expires', '0');

    if (localBase) {
      try {
        return await fetch(`${localBase}/api${cleanPath}`, {
          ...init,
          cache: 'no-store',
          headers,
        });
      } catch {
        this.localHardwareBaseUrl = null;
        this.localHardwareCheckedAt = 0;
      }
    }

    return this.request(cleanPath, init);
  }

  // Helper method enforcing no-cache and fresh 200 OK responses
  private async request(endpoint: string, init: RequestInit = {}): Promise<Response> {
    const url = `${this.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
    const headers = new Headers(init.headers || {});
    headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    headers.set('Pragma', 'no-cache');
    headers.set('Expires', '0');

    return fetch(url, {
      ...init,
      cache: 'no-store',
      headers,
    });
  }

  public subscribe(callback: () => void): () => void {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  public notifySubscribers(): void {
    this.subscribers.forEach((cb) => {
      try {
        cb();
      } catch (err) {
        console.warn('Subscriber callback error:', err);
      }
    });
  }

  private startPolling(): void {
    if (typeof window !== 'undefined' && !this.pollInterval) {
      // Auto-refresh every 5 minutes only when tab is visible
      this.pollInterval = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          this.notifySubscribers();
        }
      }, 5 * 60 * 1000);
    }
  }

  // ==========================================================================
  // STATUS / HEALTH
  // ==========================================================================
  public async getDbStatus(): Promise<DbStatusInfo> {
    try {
      const res = await this.request('/status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch {
      return {
        isConnected: false,
        readyState: 0,
        host: '127.0.0.1',
        name: 'canteen_db (offline/disconnected)',
      };
    }
  }

  // ==========================================================================
  // EMPLOYEES
  // ==========================================================================
  public async getEmployees(light = false, descriptorsOnly = false): Promise<Employee[]> {
    try {
      const qs = descriptorsOnly ? '/employees?descriptors=1' : light ? '/employees?light=1' : '/employees';
      const res = await this.request(qs);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data.map((d: any) => ({
        id: d.id,
        name: d.name,
        dept: d.dept === 'Worker' ? 'Worker' : (d.dept || 'Worker'),
        unit: d.unit || 'Unit-1',
        role: d.role === 'Staff' || d.dept?.toLowerCase().includes('staff') ? 'Staff' : 'Worker',
        photo: d.photo_url || '',
        confidence: d.confidence_score ?? 0.98,
        subsidyRate: d.subsidy_rate ?? 1.0,
        hasFingerprint: Boolean(d.has_fingerprint),
        fingerprintSensor: d.fingerprint_sensor || '',
        mealEligible: d.meal_eligible !== false,
        registrationStatus: d.registration_status || (d.has_fingerprint ? 'REGISTERED' : 'PENDING'),
        fingerprintTemplateReference: d.fingerprint_template_reference || '',
        biometricModes: Array.isArray(d.biometric_modes) ? d.biometric_modes : [],
        face_descriptor: d.face_descriptor || null,
        embedding: d.face_descriptor || null,
      }));
    } catch (e) {
      console.warn('API getEmployees offline, falling back to local state:', e);
      return [];
    }
  }

  public async getEmployeePhotos(): Promise<Array<{ id: string; photo: string; biometricModes?: ('FACE' | 'FINGERPRINT')[] }>> {
    try {
      const res = await this.request('/employees?photos=1');
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data)
        ? data.map((d: any) => ({
            id: d.id,
            photo: d.photo_url || '',
            biometricModes: Array.isArray(d.biometric_modes) ? d.biometric_modes : [],
          }))
        : [];
    } catch {
      return [];
    }
  }

  public async getEmployeeBiometrics(id: string): Promise<{
    photo: string;
    face_descriptor: number[] | null;
    hasFingerprint?: boolean;
    fingerprintSensor?: string;
    biometricModes?: string[];
  } | null> {
    try {
      const res = await this.request(`/employees/${encodeURIComponent(id.trim().toUpperCase())}/biometrics`);
      if (!res.ok) return null;
      const d = await res.json();
      return {
        photo: d.photo_url || '',
        face_descriptor: d.face_descriptor || null,
        hasFingerprint: Boolean(d.has_fingerprint),
        fingerprintSensor: d.fingerprint_sensor || '',
        biometricModes: Array.isArray(d.biometric_modes) ? d.biometric_modes : [],
      };
    } catch {
      return null;
    }
  }

  public async createEmployee(emp: Partial<Employee>): Promise<Employee | null> {
    try {
      const payload = {
        id: emp.id,
        name: emp.name,
        dept: emp.dept,
        unit: emp.unit || 'Unit-1',
        role: emp.role,
        photo_url: emp.photo,
        face_descriptor: emp.face_descriptor || emp.embedding || null,
        has_fingerprint: Boolean(emp.hasFingerprint),
        fingerprint_sensor: emp.fingerprintSensor || '',
        meal_eligible: emp.mealEligible !== false,
        registration_status: emp.registrationStatus || (emp.hasFingerprint ? 'REGISTERED' : 'PENDING'),
        biometric_modes: emp.biometricModes || [],
        confidence_score: emp.confidence ?? 0.98,
        subsidy_rate: emp.subsidyRate ?? 1.0,
      };

      const res = await this.request('/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Failed to create employee (HTTP ${res.status})`);
      }

      const created = await res.json();
      this.notifySubscribers();
      return {
        id: created.id,
        name: created.name,
        dept: created.dept,
        unit: created.unit || 'Unit-1',
        role: created.role,
        photo: created.photo_url,
        confidence: created.confidence_score,
        subsidyRate: created.subsidy_rate,
        face_descriptor: created.face_descriptor,
        embedding: created.face_descriptor,
      };
    } catch (err) {
      console.warn('API createEmployee error:', err);
      throw err;
    }
  }

  public async updateEmployee(id: string, emp: Partial<Employee>): Promise<void> {
    try {
      const payload: Record<string, any> = {};
      if (emp.id) payload.id = emp.id;
      if (emp.name) payload.name = emp.name;
      if (emp.dept) payload.dept = emp.dept;
      if (emp.unit !== undefined) payload.unit = emp.unit;
      if (emp.role) payload.role = emp.role;
      if (emp.photo !== undefined) payload.photo_url = emp.photo;
      if (emp.face_descriptor !== undefined) payload.face_descriptor = emp.face_descriptor;
      if (emp.hasFingerprint !== undefined) payload.has_fingerprint = emp.hasFingerprint;
      if (emp.fingerprintSensor !== undefined) payload.fingerprint_sensor = emp.fingerprintSensor;
      if (emp.mealEligible !== undefined) payload.meal_eligible = emp.mealEligible;
      if (emp.registrationStatus !== undefined) payload.registration_status = emp.registrationStatus;
      if (emp.biometricModes !== undefined) payload.biometric_modes = emp.biometricModes;
      if (emp.subsidyRate !== undefined) payload.subsidy_rate = emp.subsidyRate;

      const res = await this.request(`/employees/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Failed to update employee (HTTP ${res.status})`);
      }
      this.notifySubscribers();
    } catch (err) {
      console.warn('API updateEmployee error:', err);
      throw err;
    }
  }

  public async deleteEmployee(id: string): Promise<void> {
    try {
      const res = await this.request(`/employees/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.notifySubscribers();
    } catch (err) {
      console.warn('API deleteEmployee error:', err);
      throw err;
    }
  }

  // ==========================================================================
  // ORDERS
  // ==========================================================================
  public async getOrders(
    limit = 500,
    options?: { date?: string; from?: string; to?: string; includePrinted?: boolean }
  ): Promise<Order[]> {
    try {
      const params = new URLSearchParams({ limit: String(limit) });
      if (options?.date) params.set('date', options.date);
      if (options?.from) params.set('from', options.from);
      if (options?.to) params.set('to', options.to);
      if (options?.includePrinted) params.set('includePrinted', '1');
      const res = await this.request(`/orders?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data.map((o: any) => ({
        id: o._id || o.id,
        token: o.token,
        orderUuid: o.orderUuid,
        userId: o.userId,
        name: o.name,
        dept: o.dept,
        unit: o.unit || 'Unit-1',
        meal: o.meal,
        items: o.items || [],
        rate: o.rate ?? 40,
        qty: o.qty ?? 1,
        status: o.status,
        issuedAt: o.issuedAt,
        servedAt: o.servedAt,
        timestamp: o.timestamp,
        dateStr: o.dateStr,
      }));
    } catch (e) {
      console.warn('API getOrders offline:', e);
      return [];
    }
  }

  public async createOrdersBatch(orders: Order[]): Promise<Order[]> {
    try {
      const res = await this.request('/orders/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orders }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const inserted = await res.json();
      this.notifySubscribers();
      return inserted.map((o: any) => ({
        id: o._id || o.id,
        token: o.token,
        orderUuid: o.orderUuid,
        userId: o.userId,
        name: o.name,
        dept: o.dept,
        unit: o.unit || 'Unit-1',
        meal: o.meal,
        items: o.items || [],
        rate: o.rate ?? 40,
        qty: o.qty ?? 1,
        status: o.status,
        issuedAt: o.issuedAt,
        servedAt: o.servedAt,
        timestamp: o.timestamp,
        dateStr: o.dateStr,
      }));
    } catch (err) {
      console.warn('API createOrdersBatch error:', err);
      throw err;
    }
  }

  public async serveOrder(orderUuid: string): Promise<any> {
    try {
      const res = await this.request(`/orders/${encodeURIComponent(orderUuid)}/serve`, {
        method: 'PATCH',
      });
      const data = await res.json();
      this.notifySubscribers();
      return data;
    } catch (err) {
      console.warn('API serveOrder error:', err);
      throw err;
    }
  }

  public async cancelOrder(orderUuid: string): Promise<void> {
    try {
      await this.request(`/orders/${encodeURIComponent(orderUuid)}`, {
        method: 'DELETE',
      });
      this.notifySubscribers();
    } catch (err) {
      console.warn('API cancelOrder error:', err);
    }
  }

  // ==========================================================================
  // MEAL SLOTS
  // ==========================================================================
  public async getMealSlots(): Promise<MealSlotConfig[]> {
    try {
      const res = await this.request('/meal-slots');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      console.warn('API getMealSlots offline:', e);
      return [];
    }
  }

  public async updateMealSlots(slots: MealSlotConfig[]): Promise<MealSlotConfig[]> {
    try {
      const res = await this.request('/meal-slots', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slots }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const updated = await res.json();
      this.notifySubscribers();
      return updated;
    } catch (err) {
      console.warn('API updateMealSlots error:', err);
      throw err;
    }
  }

  // ==========================================================================
  // TRANSPORT UNITS
  // ==========================================================================
  public async getTransportUnits(): Promise<TransportUnit[]> {
    try {
      const res = await this.request('/transport-units');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      console.warn('API getTransportUnits offline:', e);
      return [];
    }
  }

  public async createTransportUnit(unit: TransportUnit): Promise<TransportUnit> {
    try {
      const res = await this.request('/transport-units', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(unit),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const created = await res.json();
      this.notifySubscribers();
      return created;
    } catch (err) {
      console.warn('API createTransportUnit error:', err);
      throw err;
    }
  }

  public async deleteTransportUnit(id: string): Promise<void> {
    try {
      await this.request(`/transport-units/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      this.notifySubscribers();
    } catch (err) {
      console.warn('API deleteTransportUnit error:', err);
    }
  }

  // ==========================================================================
  // FOOD TRANSPORTS
  // ==========================================================================
  public async getFoodTransports(): Promise<FoodTransportRecord[]> {
    try {
      const res = await this.request('/food-transports');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data.map((t: any) => ({
        id: t._id || t.id,
        unitName: t.unitName,
        mealType: t.mealType,
        menuItems: t.menuItems,
        personCount: t.personCount,
        primaryQuantity: t.primaryQuantity,
        primaryUnit: t.primaryUnit,
        items: t.items || [],
        dispatchDate: t.dispatchDate,
        dispatchTime: t.dispatchTime,
        vehicleOrDriver: t.vehicleOrDriver,
        status: t.status,
        notes: t.notes,
        timestamp: t.timestamp,
        created_at: t.createdAt,
      }));
    } catch (e) {
      console.warn('API getFoodTransports offline:', e);
      return [];
    }
  }

  public async createFoodTransport(record: Partial<FoodTransportRecord>): Promise<FoodTransportRecord> {
    try {
      const res = await this.request('/food-transports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const created = await res.json();
      this.notifySubscribers();
      return created;
    } catch (err) {
      console.warn('API createFoodTransport error:', err);
      throw err;
    }
  }

  public async deleteFoodTransport(id: string): Promise<void> {
    try {
      await this.request(`/food-transports/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      this.notifySubscribers();
    } catch (err) {
      console.warn('API deleteFoodTransport error:', err);
    }
  }

  // ==========================================================================
  // FEEDBACKS
  // ==========================================================================
  public async getFeedbacks(): Promise<MealFeedback[]> {
    try {
      const res = await this.request('/feedbacks');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return data.map((f: any) => ({
        id: f._id || f.id,
        mealSlot: f.mealSlot,
        rating: f.rating,
        comment: f.comment,
        timestamp: f.timestamp,
        dateStr: f.dateStr,
      }));
    } catch (e) {
      console.warn('API getFeedbacks offline:', e);
      return [];
    }
  }

  public async createFeedback(fb: MealFeedback): Promise<MealFeedback> {
    try {
      const res = await this.request('/feedbacks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fb),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const created = await res.json();
      this.notifySubscribers();
      return created;
    } catch (err) {
      console.warn('API createFeedback error:', err);
      throw err;
    }
  }

  public async deleteFeedback(id: string): Promise<void> {
    try {
      await this.request(`/feedbacks/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      this.notifySubscribers();
    } catch (err) {
      console.warn('API deleteFeedback error:', err);
    }
  }

  // ==========================================================================
  // FINGERPRINTS (Mantra MFS100 Biometric Store)
  // ==========================================================================
  public async getFingerprints(): Promise<FingerprintRecord[]> {
    try {
      const res = await this.request('/fingerprints');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      console.warn('API getFingerprints offline:', e);
      return [];
    }
  }

  public async getFingerprintByEmployeeId(employeeId: string): Promise<FingerprintRecord | null> {
    try {
      const res = await this.request(`/fingerprints/${encodeURIComponent(employeeId)}`);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  public async saveFingerprint(fp: Partial<FingerprintRecord>): Promise<FingerprintRecord> {
    try {
      const res = await this.biometricRequest('/fingerprints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fp),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Failed to save touch ID (HTTP ${res.status})`);
      }
      const data = await res.json();
      this.notifySubscribers();
      return data;
    } catch (err) {
      console.warn('API saveFingerprint error:', err);
      throw err;
    }
  }

  public async deleteFingerprint(employeeId: string): Promise<void> {
    try {
      await this.biometricRequest(`/fingerprints/${encodeURIComponent(employeeId)}`, {
        method: 'DELETE',
      });
      this.notifySubscribers();
    } catch (err) {
      console.warn('API deleteFingerprint error:', err);
    }
  }

  // ==========================================================================
  // UNIVERSAL BIOMETRIC HARDWARE & MATCHING ENDPOINTS
  // ==========================================================================
  public async getBiometricDevices(): Promise<{
    devices: BiometricDeviceInfo[];
    activeDevice: BiometricDeviceInfo | null;
    config?: BiometricSensorConfig;
    error?: string;
  }> {
    try {
      const res = await this.biometricRequest('/biometric/devices');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err: any) {
      return {
        devices: [],
        activeDevice: null,
        error: err.message || 'Biometric backend proxy offline',
      };
    }
  }

  public async getBiometricConfig(): Promise<BiometricSensorConfig | null> {
    try {
      const res = await this.request('/biometric/config');
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  public async saveBiometricConfig(cfg: Partial<BiometricSensorConfig>): Promise<BiometricSensorConfig | null> {
    try {
      const res = await this.request('/biometric/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      this.notifySubscribers();
      return data;
    } catch (err) {
      console.warn('API saveBiometricConfig error:', err);
      return null;
    }
  }

  public async captureBiometricFingerprint(options: {
    timeout?: number;
    quality?: number;
    preferredAdapter?: BiometricAdapterType;
  } = {}): Promise<{
    success: boolean;
    errorCode: number;
    errorDescription: string;
    make?: string;
    model?: string;
    adapterType?: BiometricAdapterType;
    templateFormat?: BiometricTemplateFormat;
    template?: string;
    isoTemplate?: string;
    bitmapData?: string;
    imageWidth?: number;
    imageHeight?: number;
    quality?: number;
    livenessPassed?: boolean;
  }> {
    try {
      const res = await this.biometricRequest('/biometric/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeout: options.timeout ?? 10000,
          quality: options.quality ?? 60,
          preferredAdapter: options.preferredAdapter,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err: any) {
      return {
        success: false,
        errorCode: -1,
        errorDescription: err.message || 'Biometric scanner communication error',
      };
    }
  }

  public async matchBiometricTemplates(payload: {
    probe: string;
    candidate?: string;
    adapterHint?: BiometricAdapterType;
    excludeEmployeeId?: string;
    threshold?: number;
  }): Promise<{
    isMatch: boolean;
    score: number;
    engine?: string;
    matchedRecord?: FingerprintRecord | null;
    matchedFinger?: string | null;
    error?: string;
  }> {
    try {
      const res = await this.biometricRequest('/biometric/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err: any) {
      return {
        isMatch: false,
        score: 0,
        error: err.message || 'Biometric match API offline',
      };
    }
  }

  // Legacy wrappers preserved for backward compatibility
  public async getMantraInfo() {
    const res = await this.getBiometricDevices();
    if (res.activeDevice) return res.activeDevice;
    return {
      isConnected: false,
      make: 'Universal Sensor',
      model: 'ZKTeco Live20M / RD',
      serialNo: '',
      error: res.error || 'No fingerprint sensor detected',
    };
  }

  public async captureMantraFingerprint(timeout = 10000) {
    return this.captureBiometricFingerprint({ timeout });
  }

  // ==========================================================================
  // DEDICATED ZKTECO LIVE20M HARDWARE BRIDGE API (/api/fingerprint/*)
  // ==========================================================================
  public async getFingerprintStatus(forceProbe = false): Promise<FingerprintHardwareStatus> {
    try {
      const res = await this.biometricRequest('/fingerprint/status', {}, forceProbe);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err: any) {
      return {
        connected: false,
        deviceName: '',
        serialNumber: '',
        firmwareVersion: '',
        sdkInitialized: false,
        sensorCount: 0,
        errorMessage: err.message || 'Hardware bridge unavailable',
      };
    }
  }

  public async connectFingerprintScanner(deviceIndex = 0): Promise<FingerprintHardwareStatus> {
    try {
      const res = await this.biometricRequest(
        '/fingerprint/connect',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceIndex }),
        },
        true
      );
      return await res.json();
    } catch (err: any) {
      return {
        connected: false,
        deviceName: '',
        serialNumber: '',
        firmwareVersion: '',
        sdkInitialized: false,
        sensorCount: 0,
        errorMessage: err.message || 'Connect failed',
      };
    }
  }

  public async disconnectFingerprintScanner(): Promise<FingerprintHardwareStatus> {
    try {
      const res = await this.biometricRequest('/fingerprint/disconnect', { method: 'POST' });
      return await res.json();
    } catch (err: any) {
      return {
        connected: false,
        deviceName: '',
        serialNumber: '',
        firmwareVersion: '',
        sdkInitialized: false,
        sensorCount: 0,
        errorMessage: err.message || 'Disconnect failed',
      };
    }
  }

  public async cancelFingerprintCapture(): Promise<void> {
    try {
      await this.biometricRequest('/fingerprint/cancel', { method: 'POST' });
    } catch {
      // ignore
    }
  }

  public async captureFingerprintSample(timeout = 10000, quality = 55): Promise<{
    success: boolean;
    errorCode?: number;
    errorMessage?: string;
    captureId?: string;
    quality?: number;
    livenessPassed?: boolean;
    width?: number;
    height?: number;
    bitmapData?: string;
    deviceName?: string;
    serialNumber?: string;
    connected?: boolean;
  }> {
    try {
      const res = await this.biometricRequest('/fingerprint/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeout, quality }),
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, errorCode: -1, errorMessage: err.message || 'Capture request failed' };
    }
  }

  public async enrollFingerprintSamples(payload: {
    captureIds: string[];
    employeeId?: string;
    otherCaptureId?: string;
    skipDuplicateCheck?: boolean;
  }): Promise<{
    success: boolean;
    enrolledCaptureId?: string;
    duplicate?: boolean;
    matchedEmployee?: { employeeId: string; employeeName: string; dept: string; score: number };
    errorMessage?: string;
  }> {
    try {
      const res = await this.biometricRequest('/fingerprint/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, errorMessage: err.message || 'Enroll merge failed' };
    }
  }

  public async verifyFingerprint1To1(payload: {
    employeeId: string;
    captureId?: string;
  }): Promise<{
    isMatch: boolean;
    score: number;
    matchedFinger?: string;
    engine?: string;
    errorMessage?: string;
  }> {
    try {
      const res = await this.biometricRequest('/fingerprint/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return await res.json();
    } catch (err: any) {
      return { isMatch: false, score: 0, errorMessage: err.message || '1:1 Verify failed' };
    }
  }

  public async identifyFingerprint1ToN(captureId?: string): Promise<{
    isMatch: boolean;
    employeeId?: string;
    employeeName?: string;
    department?: string;
    mealEligible?: boolean;
    matchedFinger?: string;
    score: number;
    engine?: string;
    errorMessage?: string;
  }> {
    try {
      const res = await this.biometricRequest('/fingerprint/identify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(captureId ? { captureId } : {}),
      });
      return await res.json();
    } catch (err: any) {
      return { isMatch: false, score: 0, errorMessage: err.message || '1:N Identify failed' };
    }
  }

  public async scanMealWithFingerprint(payload: {
    mealType: string;
    captureId?: string;
    autoCreateOrder?: boolean;
  }): Promise<{
    verified: boolean;
    status: 'APPROVED' | 'NOT_RECOGNIZED' | 'ALREADY_COLLECTED' | 'NOT_ELIGIBLE' | 'DISCONNECTED' | 'CAPTURE_FAILED' | 'ERROR';
    message: string;
    matchedFinger?: string;
    matchScore?: number;
    quality?: number;
    employee?: Employee;
    errorMessage?: string;
  }> {
    try {
      const res = await this.biometricRequest('/fingerprint/scan-meal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return await res.json();
    } catch (err: any) {
      return { verified: false, status: 'DISCONNECTED', message: err.message || 'Fingerprint Device Disconnected' };
    }
  }
}

export const apiClient = new ApiClient();

 