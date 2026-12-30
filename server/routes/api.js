import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Employee } from '../models/Employee.js';
import { Fingerprint } from '../models/Fingerprint.js';
import { BiometricConfig } from '../models/BiometricConfig.js';
import { Order } from '../models/Order.js';
import { MealSlot } from '../models/MealSlot.js';
import { TransportUnit } from '../models/TransportUnit.js';
import { FoodTransport } from '../models/FoodTransport.js';
import { Feedback } from '../models/Feedback.js';
import { DailyCounter } from '../models/DailyCounter.js';
import { connectDB, getDbStatus } from '../config/db.js';
import { biometricAdapterManager } from '../services/biometricAdapterManager.js';
import {
  encryptTemplate,
  decryptTemplate,
  sanitizeFingerprintForClient,
  storeCaptureSession,
  getCaptureSession,
  deleteCaptureSession,
} from '../services/biometricCrypto.js';

const router = Router();

// Ensure DB is connected (skip blocking local hardware discovery/capture routes when DB is offline/connecting)
router.use(async (req, res, next) => {
  const isHardwareHotPath =
    req.path === '/biometric/devices' ||
    req.path === '/biometric/capture' ||
    req.path === '/fingerprint/status' ||
    req.path === '/fingerprint/connect' ||
    req.path === '/fingerprint/disconnect' ||
    req.path === '/fingerprint/capture' ||
    req.path === '/fingerprint/cancel' ||
    req.path === '/mantra/info' ||
    req.path === '/mantra/capture';

  if (isHardwareHotPath) {
    connectDB().catch(() => {});
    return next();
  }

  try {
    await connectDB();
  } catch {
    // continue, errors handled gracefully in endpoints
  }
  next();
});

// ============================================================================
// SYSTEM / DATABASE STATUS
// ============================================================================
router.get('/status', async (req, res) => {
  try {
    const status = getDbStatus();
    if (status.isConnected) {
      const [empCount, fpCount, orderCount, slotCount, transportCount, feedbackCount] = await Promise.all([
        Employee.countDocuments(),
        Fingerprint.countDocuments(),
        Order.countDocuments(),
        MealSlot.countDocuments(),
        FoodTransport.countDocuments(),
        Feedback.countDocuments(),
      ]);
      return res.json({
        ...status,
        counts: {
          employees: empCount,
          fingerprints: fpCount,
          orders: orderCount,
          mealSlots: slotCount,
          foodTransports: transportCount,
          feedbacks: feedbackCount,
        },
      });
    }
    res.json(status);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// 1. EMPLOYEES
// ============================================================================
router.get('/employees', async (req, res) => {
  try {
    const isLight = req.query.light === '1' || req.query.light === 'true';
    const isPhotosOnly = req.query.photos === '1' || req.query.photos === 'true';
    const isDescriptorsOnly = req.query.descriptors === '1' || req.query.descriptors === 'true';
    const projection = isDescriptorsOnly
      ? { photo_url: 0 }
      : isPhotosOnly
      ? { id: 1, photo_url: 1, biometric_modes: 1 }
      : isLight
      ? { photo_url: 0, face_descriptor: 0 }
      : undefined;
    const employees = await Employee.find({ is_active: { $ne: false } }, projection)
      .sort({ createdAt: -1 })
      .lean();
    res.json(employees);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/employees/:id/biometrics', async (req, res) => {
  try {
    const cleanId = String(req.params.id).trim().toUpperCase();
    const emp = await Employee.findOne(
      { id: cleanId },
      { id: 1, photo_url: 1, face_descriptor: 1, has_fingerprint: 1, fingerprint_sensor: 1, biometric_modes: 1 }
    ).lean();
    if (!emp) {
      return res.status(404).json({ error: 'Employee not found.' });
    }
    res.json(emp);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/employees', async (req, res) => {
  try {
    const {
      id,
      name,
      dept,
      unit,
      role,
      photo_url,
      face_descriptor,
      has_fingerprint,
      fingerprint_sensor,
      biometric_modes,
      confidence_score,
      subsidy_rate,
      meal_eligible,
      registration_status,
      fingerprint_template_reference,
    } = req.body;
    if (!id || !name) {
      return res.status(400).json({ error: 'ID and Name are required.' });
    }

    const cleanId = String(id).trim().toUpperCase();
    const existing = await Employee.findOne({ id: cleanId });
    if (existing) {
      return res.status(409).json({ error: `Employee with ID ${cleanId} already exists.` });
    }

    const computedModes = Array.isArray(biometric_modes) ? biometric_modes : [];
    if (computedModes.length === 0) {
      if (Array.isArray(face_descriptor) && face_descriptor.length === 128) computedModes.push('FACE');
      if (has_fingerprint) computedModes.push('FINGERPRINT');
    }

    const employee = await Employee.create({
      id: cleanId,
      name: String(name).trim(),
      dept: dept || 'Worker',
      unit: unit || 'Unit-1',
      role: role || (dept?.toLowerCase().includes('staff') ? 'Staff' : 'Worker'),
      photo_url: photo_url || '',
      face_descriptor: face_descriptor || null,
      has_fingerprint: Boolean(has_fingerprint),
      fingerprint_sensor: fingerprint_sensor || '',
      biometric_modes: computedModes,
      confidence_score: confidence_score ?? 0.98,
      subsidy_rate: subsidy_rate ?? 1.0,
      meal_eligible: meal_eligible !== false,
      registration_status: registration_status || (has_fingerprint ? 'REGISTERED' : 'PENDING'),
      fingerprint_template_reference: fingerprint_template_reference || '',
      is_active: true,
    });

    res.status(201).json(employee);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/employees/:id', async (req, res) => {
  try {
    const cleanId = String(req.params.id).trim().toUpperCase();
    const updateData = { ...req.body };
    if (updateData.id) {
      updateData.id = String(updateData.id).trim().toUpperCase();
    }

    const updated = await Employee.findOneAndUpdate(
      { id: cleanId },
      { $set: updateData },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ error: 'Employee not found.' });
    }
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/employees/:id', async (req, res) => {
  try {
    const cleanId = String(req.params.id).trim().toUpperCase();
    await Employee.findOneAndDelete({ id: cleanId });
    await Fingerprint.findOneAndDelete({ employeeId: cleanId });
    removeFingerprintGalleryEntry(cleanId);
    res.json({ success: true, message: `Employee and fingerprint details for ${cleanId} permanently deleted.` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// 2. ORDERS & DAILY TOKEN COUNTER
// ============================================================================
router.get('/orders', async (req, res) => {
  try {
    const rawLimit = String(req.query.limit ?? '').trim().toLowerCase();
    const isUnlimited = rawLimit === '0' || rawLimit === 'all';
    const parsedLimit = parseInt(rawLimit, 10);
    const limit = isUnlimited
      ? 50000
      : Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, 50000)
      : 500;
    const filter = {};
    if (req.query.date && req.query.includePrinted === '1') {
      filter.$or = [{ dateStr: String(req.query.date) }, { status: 'PRINTED' }];
    } else if (req.query.date) {
      filter.dateStr = String(req.query.date);
    } else if (req.query.from || req.query.to) {
      filter.dateStr = {};
      if (req.query.from) filter.dateStr.$gte = String(req.query.from);
      if (req.query.to) filter.dateStr.$lte = String(req.query.to);
    }
    const orders = await Order.find(filter).sort({ timestamp: -1 }).limit(limit).lean();
    res.json(orders);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

function getIstDateString(dateObj = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dateObj);
}

function wrapTokenNumber(rawNum) {
  const n = Math.floor(Number(rawNum) || 1);
  return ((((n - 1) % 999) + 999) % 999) + 1;
}

function syncOrderUuidTokenSuffix(orderUuid, tokenNo) {
  const padded = String(tokenNo).padStart(3, '0');
  if (!orderUuid || typeof orderUuid !== 'string') {
    const timePart = Date.now().toString(36).toUpperCase().slice(-5).padStart(5, '0');
    const randPart = Math.random().toString(36).substring(2, 4).toUpperCase().padStart(2, '0');
    return `ORD-${timePart}${randPart}-${padded}`;
  }
  if (/-\d{1,4}$/.test(orderUuid)) {
    return orderUuid.replace(/-\d{1,4}$/, `-${padded}`);
  }
  return orderUuid;
}

const GLOBAL_TOKEN_COUNTER_KEY = 'GLOBAL_ROLLING_999';
let globalCounterSeeded = false;

async function allocateNextTokens(count) {
  const safeCount = Math.max(1, Math.floor(Number(count) || 1));

  // One-time safe seed from the latest issued order so switching from daily counters continues seamlessly
  if (!globalCounterSeeded) {
    const existing = await DailyCounter.findOne({ counterDate: GLOBAL_TOKEN_COUNTER_KEY }).lean();
    if (!existing) {
      const latestOrder = await Order.findOne({}, { token: 1 }).sort({ timestamp: -1 }).lean();
      const seedVal = latestOrder && Number(latestOrder.token) > 0 ? Math.floor(Number(latestOrder.token)) : 0;
      try {
        await DailyCounter.updateOne(
          { counterDate: GLOBAL_TOKEN_COUNTER_KEY },
          { $setOnInsert: { counterDate: GLOBAL_TOKEN_COUNTER_KEY, lastToken: seedVal } },
          { upsert: true }
        );
      } catch {
        // Concurrent insert won the race — safe to proceed to atomic $inc
      }
    }
    globalCounterSeeded = true;
  }

  const counter = await DailyCounter.findOneAndUpdate(
    { counterDate: GLOBAL_TOKEN_COUNTER_KEY },
    { $inc: { lastToken: safeCount } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  const startToken = counter.lastToken - safeCount + 1;
  return Array.from({ length: safeCount }, (_, idx) => wrapTokenNumber(startToken + idx));
}

router.post('/orders/batch', async (req, res) => {
  try {
    const { orders } = req.body;
    if (!Array.isArray(orders) || orders.length === 0) {
      return res.status(400).json({ error: 'Orders array is required.' });
    }

    // Deduplicate idempotent retries BEFORE incrementing counter so no token numbers are skipped
    const uuids = orders.map((o) => o?.orderUuid).filter(Boolean);
    const existing = uuids.length > 0
      ? await Order.find({ orderUuid: { $in: uuids } }).select('orderUuid').lean()
      : [];
    const existingSet = new Set(existing.map((e) => e.orderUuid));
    const uniqueIncoming = orders.filter((o) => !o?.orderUuid || !existingSet.has(o.orderUuid));

    if (uniqueIncoming.length === 0) {
      return res.status(201).json([]);
    }

    // Atomic continuous server-side token counter (#001..#999, only resets after #999 — never resets daily)
    const today = getIstDateString();
    const assignedTokens = await allocateNextTokens(uniqueIncoming.length);

    const docsToInsert = uniqueIncoming.map((ord, idx) => {
      const assignedToken = assignedTokens[idx];
      return {
        ...ord,
        token: assignedToken,
        orderUuid: syncOrderUuidTokenSuffix(ord.orderUuid, assignedToken),
        status: ord.status || 'PRINTED',
        timestamp: ord.timestamp || Date.now() + idx,
        dateStr: ord.dateStr || today,
      };
    });

    const inserted = await Order.insertMany(docsToInsert);
    res.status(201).json(inserted);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.patch('/orders/:orderUuid/reset', async (req, res) => {
  try {
    const { orderUuid } = req.params;
    const order = await Order.findOneAndUpdate(
      { orderUuid },
      { $set: { status: 'PRINTED', servedAt: '' } },
      { new: true }
    );
    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    return res.json(order);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.patch('/orders/:orderUuid/serve', async (req, res) => {
  try {
    const { orderUuid } = req.params;
    const order = await Order.findOne({ orderUuid });

    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    if (order.status === 'SERVED') {
      return res.status(409).json({
        type: 'DUPLICATE_CLAIM',
        order,
        message: `Meal was already served at ${order.servedAt}.`,
      });
    }

    const servedTimeStr = new Date().toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });

    order.status = 'SERVED';
    order.servedAt = servedTimeStr;
    await order.save();

    res.json({
      type: 'SUCCESS',
      order,
      message: 'Verified and served successfully.',
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/orders/:orderUuid', async (req, res) => {
  try {
    const { orderUuid } = req.params;
    await Order.findOneAndDelete({ orderUuid });
    res.json({ success: true, message: `Order ${orderUuid} cancelled/deleted.` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// 3. MEAL SLOTS
// ============================================================================
router.get('/meal-slots', async (req, res) => {
  try {
    const slots = await MealSlot.find().sort({ startTime: 1 });
    res.json(slots);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/meal-slots', async (req, res) => {
  try {
    const { slots } = req.body;
    if (!Array.isArray(slots)) {
      return res.status(400).json({ error: 'Slots array is required.' });
    }

    const operations = slots.map((slot) => ({
      updateOne: {
        filter: { name: slot.name },
        update: { $set: slot },
        upsert: true,
      },
    }));

    await MealSlot.bulkWrite(operations);
    const updated = await MealSlot.find().sort({ startTime: 1 });
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// 4. TRANSPORT UNITS & FOOD TRANSPORTS
// ============================================================================
router.get('/transport-units', async (req, res) => {
  try {
    const units = await TransportUnit.find().sort({ id: 1 });
    res.json(units);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/transport-units', async (req, res) => {
  try {
    const unit = await TransportUnit.create(req.body);
    res.status(201).json(unit);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/transport-units/:id', async (req, res) => {
  try {
    await TransportUnit.findOneAndDelete({ id: req.params.id });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/food-transports', async (req, res) => {
  try {
    const transports = await FoodTransport.find().sort({ timestamp: -1 });
    res.json(transports);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/food-transports', async (req, res) => {
  try {
    const record = await FoodTransport.create(req.body);
    res.status(201).json(record);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/food-transports/:id', async (req, res) => {
  try {
    await FoodTransport.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// 5. FEEDBACKS
// ============================================================================
router.get('/feedbacks', async (req, res) => {
  try {
    const feedbacks = await Feedback.find().sort({ timestamp: -1 });
    res.json(feedbacks);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/feedbacks', async (req, res) => {
  try {
    const fb = await Feedback.create(req.body);
    res.status(201).json(fb);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/feedbacks/:id', async (req, res) => {
  try {
    await Feedback.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// 6. UNIVERSAL BIOMETRIC FINGERPRINT STORE (Encrypted at Rest, Never Exposed)
// ============================================================================
function resolveRawTemplate(candidateOrCaptureId) {
  if (!candidateOrCaptureId || typeof candidateOrCaptureId !== 'string') return '';
  if (candidateOrCaptureId.startsWith('cap_')) {
    const sess = getCaptureSession(candidateOrCaptureId);
    return sess?.template || '';
  }
  return candidateOrCaptureId;
}

function normalizeFingerPayload(finger = {}, defaultName = 'Primary Touch', defaultFormat = 'ZKFINGER_V10') {
  const samples = Array.isArray(finger.samples)
    ? finger.samples
        .map((s, idx) => {
          const rawTpl = resolveRawTemplate(s.captureId || s.template || s.isoTemplate || '');
          const encTpl = encryptTemplate(rawTpl);
          return {
            sampleIndex: s.sampleIndex || idx + 1,
            template: encTpl,
            isoTemplate: encTpl,
            templateFormat: s.templateFormat || finger.templateFormat || defaultFormat,
            adapterType: s.adapterType || 'auto',
            quality: s.quality || 0,
            livenessPassed: s.livenessPassed !== false,
            bitmapData: '', // Never persist raw fingerprint images at rest
            label: s.label || '',
          };
        })
        .filter((s) => Boolean(s.template))
    : [];

  let rawCanonical = resolveRawTemplate(finger.enrolledCaptureId || finger.captureId || finger.template || finger.isoTemplate || '');
  if (!rawCanonical && samples.length > 0) {
    rawCanonical = decryptTemplate(samples[0].template);
  }
  const encryptedCanonical = encryptTemplate(rawCanonical);

  return {
    rawCanonical,
    stored: {
      fingerName: finger.fingerName || defaultName,
      template: encryptedCanonical,
      isoTemplate: encryptedCanonical,
      templateFormat: finger.templateFormat || defaultFormat,
      ansiTemplate: '',
      bitmapData: '', // Never store raw fingerprint images in MongoDB
      quality: finger.quality || 0,
      livenessPassed: finger.livenessPassed !== false,
      zkFid: finger.zkFid ?? null,
      samples,
    },
  };
}

function extractDecryptedGalleryFromRecord(rec) {
  const items = [];
  const pushItem = (fingerName, storedTpl) => {
    const raw = decryptTemplate(storedTpl);
    if (raw) {
      items.push({ employeeId: rec.employeeId, fingerName, template: raw });
      return true;
    }
    return false;
  };
  const hasF1 = pushItem(rec.finger1?.fingerName || 'Primary Touch', rec.finger1?.template || rec.finger1?.isoTemplate);
  if (!hasF1) {
    (rec.finger1?.samples || []).forEach((s) =>
      pushItem(rec.finger1?.fingerName || 'Primary Touch', s.template || s.isoTemplate)
    );
  }
  const hasF2 = pushItem(rec.finger2?.fingerName || 'Backup Touch', rec.finger2?.template || rec.finger2?.isoTemplate);
  if (!hasF2) {
    (rec.finger2?.samples || []).forEach((s) =>
      pushItem(rec.finger2?.fingerName || 'Backup Touch', s.template || s.isoTemplate)
    );
  }
  if (items.length === 0 && rec.encrypted_template) {
    pushItem('Primary Touch', rec.encrypted_template);
  }
  return items;
}

// In-memory decrypted fingerprint gallery cache:
// - Uses strict projection (NO samples, NO duplicate isoTemplate, NO bitmapData) -> ~8x smaller than full docs
// - Single-flight promise lock so concurrent identify/enroll/scan-meal share ONE load
// - Stale-while-revalidate: once warm, ALWAYS returns RAM in 0 ms and refreshes silently in background
// - Incremental upsert/remove on register/edit/delete (0.1 ms, zero full re-download)
const FP_CACHE_TTL_MS = 30 * 60 * 1000;
const FP_SNAPSHOT_VERSION = 2;
const FP_GALLERY_PROJECTION = {
  employeeId: 1,
  employeeName: 1,
  dept: 1,
  adapterType: 1,
  'finger1.fingerName': 1,
  'finger1.template': 1,
  'finger1.samples.template': 1,
  'finger2.fingerName': 1,
  'finger2.template': 1,
  'finger2.samples.template': 1,
};

const __apiDirname = path.dirname(fileURLToPath(import.meta.url));
const FP_SNAPSHOT_FILE = path.join(__apiDirname, '..', '.fp-index.cache.json');

let fpGalleryCache = null; // { version: string, records: Map<string, object>, flatGallery: Array, loadedAt: number }
let fpGalleryLoadPromise = null;
let fpGallerySeq = 0;
let lastSyncedBridgeVersion = '';
let lastSyncWarnAt = 0;

function nextGalleryVersion() {
  fpGallerySeq += 1;
  return `v${Date.now()}_${fpGallerySeq}`;
}

function slimFingerForCache(finger, defaultName) {
  const canonicalEnc = finger?.template || finger?.isoTemplate || '';
  const canonicalRaw = decryptTemplate(canonicalEnc);
  const rawSamples = Array.isArray(finger?.samples) ? finger.samples : [];
  // Keep extra distinct samples ONLY when canonical matches a raw sample (legacy un-merged enrollment)
  // Newly DBMerge-enrolled workers only need their single merged canonical template.
  let extraSamples = [];
  if (canonicalRaw && rawSamples.length > 0) {
    const samplePairs = rawSamples
      .map((s) => ({ enc: s?.template || s?.isoTemplate || '', raw: decryptTemplate(s?.template || s?.isoTemplate || '') }))
      .filter((p) => Boolean(p.enc && p.raw));
    const isUnmerged = samplePairs.some((p) => p.raw === canonicalRaw);
    if (isUnmerged) {
      const seen = new Set([canonicalRaw]);
      for (const p of samplePairs) {
        if (!seen.has(p.raw)) {
          seen.add(p.raw);
          extraSamples.push({ template: p.enc });
        }
      }
    }
  } else if (!canonicalRaw && rawSamples.length > 0) {
    extraSamples = rawSamples
      .map((s) => ({ template: s?.template || s?.isoTemplate || '' }))
      .filter((s) => Boolean(s.template));
  }
  return {
    fingerName: finger?.fingerName || defaultName,
    template: canonicalEnc,
    ...(extraSamples.length > 0 ? { samples: extraSamples } : {}),
  };
}

function saveEncryptedSnapshotToDisk(recordsMap) {
  if (process.env.VERCEL) return;
  try {
    const slimList = Array.from(recordsMap.values()).map((rec) => ({
      employeeId: rec.employeeId,
      employeeName: rec.employeeName || '',
      dept: rec.dept || 'Worker',
      adapterType: rec.adapterType || 'zkteco-live20m',
      finger1: {
        fingerName: rec.finger1?.fingerName || 'Primary Touch',
        template: rec.finger1?.template || '',
        ...(Array.isArray(rec.finger1?.samples) && rec.finger1.samples.length > 0
          ? { samples: rec.finger1.samples.map((s) => ({ template: s?.template || '' })).filter((s) => Boolean(s.template)) }
          : {}),
      },
      finger2: {
        fingerName: rec.finger2?.fingerName || 'Backup Touch',
        template: rec.finger2?.template || '',
        ...(Array.isArray(rec.finger2?.samples) && rec.finger2.samples.length > 0
          ? { samples: rec.finger2.samples.map((s) => ({ template: s?.template || '' })).filter((s) => Boolean(s.template)) }
          : {}),
      },
    }));
    fs.writeFileSync(
      FP_SNAPSHOT_FILE,
      JSON.stringify({ snapshotVersion: FP_SNAPSHOT_VERSION, savedAt: Date.now(), list: slimList }),
      'utf8'
    );
  } catch {
    // Non-fatal if read-only disk
  }
}

function loadEncryptedSnapshotFromDisk() {
  if (process.env.VERCEL) return null;
  try {
    if (!fs.existsSync(FP_SNAPSHOT_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(FP_SNAPSHOT_FILE, 'utf8'));
    if (raw?.snapshotVersion !== FP_SNAPSHOT_VERSION) return null;
    if (!Array.isArray(raw?.list) || raw.list.length === 0) return null;
    const records = new Map();
    const flatGallery = [];
    let decryptFails = 0;
    for (const rec of raw.list) {
      const empId = String(rec.employeeId || '').trim().toUpperCase();
      if (!empId) continue;
      records.set(empId, { ...rec, employeeId: empId });
      const built = buildGalleryItemsForRecord(rec);
      flatGallery.push(...built.items);
      decryptFails += built.decryptFails;
    }
    if (records.size === 0 || flatGallery.length === 0) return null;
    if (decryptFails > 0) {
      console.warn(`[fp-cache] WARNING: ${decryptFails} snapshot template(s) failed to decrypt (check BIOMETRIC_ENCRYPTION_KEY / MONGODB_URI).`);
    }
    console.log(`[fp-cache] Boot-loaded ${records.size} workers (${flatGallery.length} templates) from local snapshot`);
    return { version: nextGalleryVersion(), records, flatGallery, loadedAt: raw.savedAt || Date.now() };
  } catch {
    return null;
  }
}

function buildGalleryItemsForRecord(rec) {
  const empId = String(rec?.employeeId || '').trim().toUpperCase();
  if (!empId) return { items: [], decryptFails: 0 };
  const items = [];
  const seen = new Set();
  let decryptFails = 0;
  const pushTpl = (fingerName, storedTpl) => {
    if (!storedTpl) return;
    const raw = decryptTemplate(storedTpl);
    if (!raw) {
      decryptFails += 1;
      return;
    }
    if (seen.has(raw)) return;
    seen.add(raw);
    items.push({ employeeId: empId, fingerName, template: raw });
  };
  const f1Name = rec.finger1?.fingerName || 'Primary Touch';
  pushTpl(f1Name, rec.finger1?.template || rec.finger1?.isoTemplate);
  if (Array.isArray(rec.finger1?.samples)) {
    for (const s of rec.finger1.samples) {
      pushTpl(f1Name, s?.template || s?.isoTemplate);
    }
  }
  const f2Name = rec.finger2?.fingerName || 'Backup Touch';
  pushTpl(f2Name, rec.finger2?.template || rec.finger2?.isoTemplate);
  if (Array.isArray(rec.finger2?.samples)) {
    for (const s of rec.finger2.samples) {
      pushTpl(f2Name, s?.template || s?.isoTemplate);
    }
  }
  return { items, decryptFails };
}

async function ensureBridgeIndexSynced(cacheObj) {
  if (!cacheObj || cacheObj.flatGallery.length === 0) return false;
  if (lastSyncedBridgeVersion === cacheObj.version) return true;
  const syncRes = await biometricAdapterManager.syncGalleryToBridge(cacheObj.version, cacheObj.flatGallery);
  if (syncRes && syncRes.success && (syncRes.count > 0 || cacheObj.flatGallery.length === 0)) {
    lastSyncedBridgeVersion = cacheObj.version;
    if (syncRes.dbFailed > 0 || !syncRes.alreadySynced) {
      console.log(
        `[fp-sync] Index synced: version=${syncRes.version} count=${syncRes.count} dbAdded=${syncRes.dbAdded ?? syncRes.count} dbFailed=${syncRes.dbFailed ?? 0}${syncRes.firstDbAddErr ? ` firstErr=${syncRes.firstDbAddErr}` : ''}`
      );
    }
    return true;
  }
  const now = Date.now();
  if (now - lastSyncWarnAt > 15000) {
    lastSyncWarnAt = now;
    console.warn(
      `[fp-sync] Bridge /gallery/sync failed (success=${syncRes?.success} count=${syncRes?.count} error=${syncRes?.error || syncRes?.errorMessage || 'no response'}). Rebuild or update hardware-bridge.`
    );
  }
  return false;
}

function upsertFingerprintGalleryEntry(rec) {
  if (!fpGalleryCache || !rec?.employeeId) return;
  const empId = String(rec.employeeId).trim().toUpperCase();
  const slimRec = {
    employeeId: empId,
    employeeName: rec.employeeName || '',
    dept: rec.dept || 'Worker',
    adapterType: rec.adapterType || 'zkteco-live20m',
    finger1: slimFingerForCache(rec.finger1, 'Primary Touch'),
    finger2: slimFingerForCache(rec.finger2, 'Backup Touch'),
  };
  fpGalleryCache.records.set(empId, slimRec);
  fpGalleryCache.flatGallery = fpGalleryCache.flatGallery.filter((g) => g.employeeId !== empId);
  fpGalleryCache.flatGallery.push(...buildGalleryItemsForRecord(slimRec).items);
  fpGalleryCache.version = nextGalleryVersion();
  saveEncryptedSnapshotToDisk(fpGalleryCache.records);
  // Push updated native index in background (non-blocking)
  ensureBridgeIndexSynced(fpGalleryCache).catch(() => {});
}

function removeFingerprintGalleryEntry(employeeId) {
  if (!fpGalleryCache || !employeeId) return;
  const empId = String(employeeId).trim().toUpperCase();
  fpGalleryCache.records.delete(empId);
  fpGalleryCache.flatGallery = fpGalleryCache.flatGallery.filter((g) => g.employeeId !== empId);
  fpGalleryCache.version = nextGalleryVersion();
  saveEncryptedSnapshotToDisk(fpGalleryCache.records);
  ensureBridgeIndexSynced(fpGalleryCache).catch(() => {});
}

function refreshFingerprintGalleryInBackground() {
  if (fpGalleryLoadPromise) return fpGalleryLoadPromise;
  const t0 = Date.now();
  fpGalleryLoadPromise = (async () => {
    try {
      const list = await Fingerprint.find({ isActive: { $ne: false } }, FP_GALLERY_PROJECTION).lean();
      const records = new Map();
      const flatGallery = [];
      let decryptFails = 0;
      for (const rec of list) {
        const empId = String(rec.employeeId || '').trim().toUpperCase();
        if (!empId) continue;
        const slimRec = {
          employeeId: empId,
          employeeName: rec.employeeName || '',
          dept: rec.dept || 'Worker',
          adapterType: rec.adapterType || 'zkteco-live20m',
          finger1: slimFingerForCache(rec.finger1, 'Primary Touch'),
          finger2: slimFingerForCache(rec.finger2, 'Backup Touch'),
        };
        records.set(empId, slimRec);
        const built = buildGalleryItemsForRecord(slimRec);
        flatGallery.push(...built.items);
        decryptFails += built.decryptFails;
      }
      fpGalleryCache = { version: nextGalleryVersion(), records, flatGallery, loadedAt: Date.now() };
      saveEncryptedSnapshotToDisk(records);
      if (decryptFails > 0) {
        console.warn(`[fp-cache] WARNING: ${decryptFails} DB template(s) failed to decrypt! Ensure kiosk .env BIOMETRIC_ENCRYPTION_KEY / MONGODB_URI matches the DB.`);
      }
      console.log(`[fp-cache] Loaded ${records.size} workers (${flatGallery.length} templates) from DB in ${Date.now() - t0}ms`);
      // Pre-load into native ZKTeco C++ DBHandle index immediately
      ensureBridgeIndexSynced(fpGalleryCache).catch(() => {});
      return fpGalleryCache;
    } catch (err) {
      console.warn('[fp-cache] Load error:', err?.message || err);
      return fpGalleryCache;
    } finally {
      fpGalleryLoadPromise = null;
    }
  })();
  return fpGalleryLoadPromise;
}

export function warmFingerprintGalleryCache() {
  // Step 1: Instant boot from encrypted local snapshot (< 20 ms!) if RAM cache is empty
  if (!fpGalleryCache) {
    const snap = loadEncryptedSnapshotFromDisk();
    if (snap) {
      fpGalleryCache = snap;
      ensureBridgeIndexSynced(fpGalleryCache).catch(() => {});
      // Silently reconcile with MongoDB in the background (non-blocking)
      refreshFingerprintGalleryInBackground().catch(() => {});
      return Promise.resolve(fpGalleryCache);
    }
  }
  if (fpGalleryCache && Date.now() - fpGalleryCache.loadedAt < FP_CACHE_TTL_MS) {
    ensureBridgeIndexSynced(fpGalleryCache).catch(() => {});
    return Promise.resolve(fpGalleryCache);
  }
  return refreshFingerprintGalleryInBackground();
}

async function getCachedFingerprintGallery() {
  if (!fpGalleryCache) {
    const snap = loadEncryptedSnapshotFromDisk();
    if (snap) {
      fpGalleryCache = snap;
      refreshFingerprintGalleryInBackground().catch(() => {});
    }
  }
  if (fpGalleryCache) {
    if (Date.now() - fpGalleryCache.loadedAt >= FP_CACHE_TTL_MS) {
      refreshFingerprintGalleryInBackground();
    }
    return fpGalleryCache;
  }
  return (await refreshFingerprintGalleryInBackground()) || { version: '', records: new Map(), flatGallery: [], loadedAt: 0 };
}

async function identifyAgainstStoredRecords(probeRaw, { excludeEmployeeId, threshold = 55, adapterHint = 'auto' } = {}) {
  const excludeUpper = excludeEmployeeId ? String(excludeEmployeeId).trim().toUpperCase() : '';
  const cached = await getCachedFingerprintGallery();
  if (!cached || cached.records.size === 0) {
    return { isMatch: false, score: 0, engine: 'empty-db', matchedRecord: null, matchedFinger: null };
  }

  // Fastest path (Aadhaar-style): query persistent native ZKTeco C++ DBHandle index (sends ONLY 2 KB probe!)
  if (adapterHint === 'zkteco-live20m' || adapterHint === 'auto') {
    const synced = await ensureBridgeIndexSynced(cached);
    if (synced) {
      let fastRes = await biometricAdapterManager.identifyFastBridge(probeRaw, threshold, excludeUpper);
      // If bridge restarted and lost RAM index, re-sync ONCE and retry
      if (fastRes && fastRes.needsSync) {
        lastSyncedBridgeVersion = '';
        if (await ensureBridgeIndexSynced(cached)) {
          fastRes = await biometricAdapterManager.identifyFastBridge(probeRaw, threshold, excludeUpper);
        }
      }
      if (fastRes && typeof fastRes.isMatch === 'boolean' && !fastRes.needsSync) {
        if (fastRes.isMatch && fastRes.matchedEmployeeId) {
          const matchedRec = cached.records.get(String(fastRes.matchedEmployeeId).trim().toUpperCase());
          if (matchedRec) {
            return {
              isMatch: true,
              score: fastRes.score || 85,
              engine: fastRes.engine || 'zkfp2.DBIdentify-indexed',
              matchedRecord: matchedRec,
              matchedFinger: fastRes.matchedFinger || 'Primary Touch',
            };
          }
        }
        return {
          isMatch: false,
          score: fastRes.score || 0,
          engine: fastRes.engine || 'zkfp2.DBIdentify-indexed',
          matchedRecord: null,
          matchedFinger: null,
        };
      }
      if (fastRes?.errorMessage) {
        console.warn(`[fp-identify] identifyFastBridge error: ${fastRes.errorMessage}`);
      }
      // Persistent native index IS synced; do not double-hammer the busy bridge lock with a redundant full-gallery /identify upload
      return {
        isMatch: false,
        score: 0,
        engine: 'zkfp2.DBIdentify-indexed-timeout',
        matchedRecord: null,
        matchedFinger: null,
        errorMessage: fastRes?.errorMessage || 'Biometric matcher timed out; please retry.',
      };
    }

    // Legacy bridge fallback (older Start-ZkBridge without /identify-fast)
    const flatGallery = excludeUpper
      ? cached.flatGallery.filter((g) => g.employeeId !== excludeUpper)
      : cached.flatGallery;
    if (flatGallery.length > 0) {
      const bridgeIdRes = await biometricAdapterManager.identifyBridge(probeRaw, flatGallery, threshold);
      if (bridgeIdRes && bridgeIdRes.isMatch && bridgeIdRes.matchedEmployeeId) {
        const matchedRec = cached.records.get(String(bridgeIdRes.matchedEmployeeId).trim().toUpperCase());
        if (matchedRec) {
          return {
            isMatch: true,
            score: bridgeIdRes.score || 85,
            engine: bridgeIdRes.engine || 'zkfp2.DBIdentify',
            matchedRecord: matchedRec,
            matchedFinger: bridgeIdRes.matchedFinger || 'Primary Touch',
          };
        }
      }
      if (bridgeIdRes && typeof bridgeIdRes.isMatch === 'boolean') {
        return {
          isMatch: false,
          score: bridgeIdRes.score || 0,
          engine: bridgeIdRes.engine || 'zkfp2.DBIdentify',
          matchedRecord: null,
          matchedFinger: null,
        };
      }
      console.warn(`[fp-identify] Legacy identifyBridge returned no result for ${flatGallery.length} templates.`);
    }
  }

  // Offline/non-Windows bridge fallback only
  const flatGallery = excludeUpper
    ? cached.flatGallery.filter((g) => g.employeeId !== excludeUpper)
    : cached.flatGallery;
  let bestMatch = null;
  let bestFinger = null;
  let bestScore = 0;
  let bestEngine = 'none';

  for (const item of flatGallery) {
    const resMatch = await biometricAdapterManager.matchTemplates(probeRaw, item.template, {
      threshold,
      adapterHint: adapterHint || 'auto',
    });
    if (resMatch.isMatch && resMatch.score > bestScore) {
      bestScore = resMatch.score;
      bestMatch = cached.records.get(item.employeeId) || null;
      bestFinger = item.fingerName;
      bestEngine = resMatch.engine;
      if (bestScore >= 95) break;
    }
  }

  return {
    isMatch: Boolean(bestMatch),
    score: bestScore,
    engine: bestEngine,
    matchedRecord: bestMatch,
    matchedFinger: bestFinger,
  };
}

const FP_LIST_PROJECTION = {
  encrypted_template: 0,
  'finger1.template': 0,
  'finger1.isoTemplate': 0,
  'finger1.samples.template': 0,
  'finger1.samples.isoTemplate': 0,
  'finger2.template': 0,
  'finger2.isoTemplate': 0,
  'finger2.samples.template': 0,
  'finger2.samples.isoTemplate': 0,
};

router.get('/fingerprints', async (req, res) => {
  try {
    const list = await Fingerprint.find({ isActive: true }, FP_LIST_PROJECTION).lean();
    res.json(list.map(sanitizeFingerprintForClient));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/fingerprints/:employeeId', async (req, res) => {
  try {
    const cleanId = String(req.params.employeeId).trim().toUpperCase();
    const fp = await Fingerprint.findOne({ employeeId: cleanId, isActive: true }, FP_LIST_PROJECTION).lean();
    if (!fp) {
      return res.status(404).json({ error: 'Fingerprint not found for employee' });
    }
    res.json(sanitizeFingerprintForClient(fp));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/fingerprints', async (req, res) => {
  try {
    const {
      employeeId,
      previousEmployeeId,
      employeeName,
      dept,
      unit,
      finger1,
      finger2,
      sensorMake,
      deviceModel,
      sensorSerialNo,
      adapterType,
      templateFormat,
      imageWidth,
      imageHeight,
      mealEligible,
    } = req.body;

    if (!employeeId) {
      return res.status(400).json({ error: 'employeeId is required.' });
    }

    const cleanId = String(employeeId).trim().toUpperCase();
    const lookupExistingId = previousEmployeeId
      ? String(previousEmployeeId).trim().toUpperCase()
      : cleanId;
    const existingFpRecord = (finger1?.keepExisting || finger2?.keepExisting)
      ? await Fingerprint.findOne({ employeeId: lookupExistingId, isActive: true }).lean()
      : null;

    const fmt = templateFormat || existingFpRecord?.templateFormat || 'ZKFINGER_V10';
    let norm1 = normalizeFingerPayload(finger1, 'Primary Touch', fmt);
    if (finger1?.keepExisting && existingFpRecord?.finger1?.template) {
      norm1 = {
        rawCanonical: decryptTemplate(existingFpRecord.finger1.template),
        stored: existingFpRecord.finger1,
      };
    }

    let norm2 = normalizeFingerPayload(finger2, 'Backup Touch', fmt);
    if (finger2?.keepExisting && existingFpRecord?.finger2?.template) {
      norm2 = {
        rawCanonical: decryptTemplate(existingFpRecord.finger2.template),
        stored: existingFpRecord.finger2,
      };
    }

    if (!norm1.rawCanonical && !norm2.rawCanonical) {
      return res.status(400).json({ error: 'At least one valid non-empty biometric finger template is required.' });
    }

    const activeCfg = await getActiveBiometricConfig();
    const effThreshold = activeCfg.matchThreshold || 55;

    // 1. Prevent duplicate touch between Primary and Backup using real hardware matcher
    if (norm1.rawCanonical && norm2.rawCanonical) {
      const sameCheck = await biometricAdapterManager.matchTemplates(norm1.rawCanonical, norm2.rawCanonical, {
        threshold: effThreshold,
        adapterHint: adapterType || 'auto',
      });
      if (sameCheck.isMatch) {
        return res.status(400).json({
          error: 'Primary and Backup Touch cannot be the same finger. Please scan two different fingers.',
        });
      }
    }

    // 2. Prevent duplicate touch across all other registered workers
    // Skip redundant full-DB 1:N scan if the template was already verified via enrolledCaptureId
    const f1AlreadyVerified = Boolean(finger1?.enrolledCaptureId);
    if (norm1.rawCanonical && !finger1?.keepExisting && !f1AlreadyVerified) {
      const dup1 = await identifyAgainstStoredRecords(norm1.rawCanonical, {
        excludeEmployeeId: lookupExistingId || cleanId,
        threshold: effThreshold,
        adapterHint: adapterType || 'auto',
      });
      if (
        dup1.isMatch &&
        dup1.matchedRecord &&
        String(dup1.matchedRecord.employeeId).toUpperCase() !== cleanId &&
        String(dup1.matchedRecord.employeeId).toUpperCase() !== lookupExistingId
      ) {
        return res.status(409).json({
          error: `Primary Touch matches registered employee: ${dup1.matchedRecord.employeeName || dup1.matchedRecord.employeeId} (${dup1.matchedRecord.employeeId})! Duplicate registration is not allowed.`,
        });
      }
    }

    const f2AlreadyVerified = Boolean(finger2?.enrolledCaptureId);
    if (norm2.rawCanonical && !finger2?.keepExisting && !f2AlreadyVerified) {
      const dup2 = await identifyAgainstStoredRecords(norm2.rawCanonical, {
        excludeEmployeeId: lookupExistingId || cleanId,
        threshold: effThreshold,
        adapterHint: adapterType || 'auto',
      });
      if (
        dup2.isMatch &&
        dup2.matchedRecord &&
        String(dup2.matchedRecord.employeeId).toUpperCase() !== cleanId &&
        String(dup2.matchedRecord.employeeId).toUpperCase() !== lookupExistingId
      ) {
        return res.status(409).json({
          error: `Backup Touch matches registered employee: ${dup2.matchedRecord.employeeName || dup2.matchedRecord.employeeId} (${dup2.matchedRecord.employeeId})! Duplicate registration is not allowed.`,
        });
      }
    }

    // Clean up ephemeral capture sessions once consumed
    [finger1?.captureId, finger1?.enrolledCaptureId, finger2?.captureId, finger2?.enrolledCaptureId]
      .concat((finger1?.samples || []).map((s) => s.captureId))
      .concat((finger2?.samples || []).map((s) => s.captureId))
      .filter(Boolean)
      .forEach((id) => deleteCaptureSession(id));

    const record = await Fingerprint.findOneAndUpdate(
      { employeeId: cleanId },
      {
        $set: {
          employeeId: cleanId,
          employeeName: employeeName || '',
          dept: dept || 'Worker',
      unit: unit || 'Unit-1',
          finger1: norm1.stored,
          finger2: norm2.stored,
          encrypted_template: norm1.stored.template || norm2.stored.template || '',
          template_format: fmt,
          sdk_version: 'ZKFinger V10.0',
          sensorMake: sensorMake || 'ZKTeco',
          deviceModel: deviceModel || 'Live20M',
          sensorSerialNo: sensorSerialNo || '',
          adapterType: adapterType || 'zkteco-live20m',
          templateFormat: fmt,
          imageWidth: imageWidth || 300,
          imageHeight: imageHeight || 400,
          biometricVersion: 'v3-encrypted',
          isActive: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    upsertFingerprintGalleryEntry(record);

    // Sync Employee metadata cleanly without storing any biometric template inside Employee
    await Employee.findOneAndUpdate(
      { id: cleanId },
      {
        $set: {
          has_fingerprint: true,
          fingerprint_sensor: `${sensorMake || 'ZKTeco'} ${deviceModel || 'Live20M'}`.trim(),
          registration_status: 'REGISTERED',
          fingerprint_template_reference: String(record._id),
          ...(mealEligible !== undefined ? { meal_eligible: Boolean(mealEligible) } : {}),
        },
        $addToSet: { biometric_modes: 'FINGERPRINT' },
      }
    ).catch(() => {});

    res.status(201).json(sanitizeFingerprintForClient(record));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/fingerprints/:employeeId', async (req, res) => {
  try {
    const cleanId = String(req.params.employeeId).trim().toUpperCase();
    await Fingerprint.findOneAndDelete({ employeeId: cleanId });
    removeFingerprintGalleryEntry(cleanId);
    await Employee.findOneAndUpdate(
      { id: cleanId },
      { $set: { has_fingerprint: false }, $pull: { biometric_modes: 'FINGERPRINT' } }
    ).catch(() => {});
    res.json({ success: true, message: `Fingerprint for ${cleanId} deleted.` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============================================================================
// 7. UNIVERSAL BIOMETRIC SENSOR ENDPOINTS (ZKTeco Live20M / RD / Client)
// ============================================================================
let cachedBiometricCfg = null;
let cachedBiometricCfgAt = 0;

async function getActiveBiometricConfig() {
  const now = Date.now();
  if (cachedBiometricCfg && now - cachedBiometricCfgAt < 5 * 60 * 1000) {
    return cachedBiometricCfg;
  }
  try {
    const doc = await BiometricConfig.findOne({ key: 'default' }).lean();
    if (doc) {
      cachedBiometricCfg = doc;
      cachedBiometricCfgAt = now;
      return doc;
    }
  } catch {
    // ignore if offline
  }
  return {
    preferredAdapter: 'auto',
    zkAgentUrl: process.env.ZKTECO_AGENT_URL || 'http://127.0.0.1:24008',
    zkConnectionMode: 'auto',
    zkUartPort: process.env.ZKTECO_UART_PORT || 'COM3',
    zkBaudRate: Number(process.env.ZKTECO_BAUD_RATE || 115200),
    minQuality: 60,
    matchThreshold: 55,
    enableLivenessCheck: true,
    mockMode: false,
  };
}

router.get('/biometric/config', async (req, res) => {
  try {
    const cfg = await getActiveBiometricConfig();
    res.json(cfg);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/biometric/config', async (req, res) => {
  try {
    const allowed = {
      preferredAdapter: req.body.preferredAdapter,
      zkAgentUrl: req.body.zkAgentUrl,
      zkConnectionMode: req.body.zkConnectionMode,
      zkUartPort: req.body.zkUartPort,
      zkBaudRate: req.body.zkBaudRate,
      minQuality: req.body.minQuality,
      matchThreshold: req.body.matchThreshold,
      enableLivenessCheck: req.body.enableLivenessCheck,
      mockMode: req.body.mockMode,
    };
    Object.keys(allowed).forEach((k) => allowed[k] === undefined && delete allowed[k]);

    const updated = await BiometricConfig.findOneAndUpdate(
      { key: 'default' },
      { $set: { key: 'default', ...allowed } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    cachedBiometricCfg = updated;
    cachedBiometricCfgAt = Date.now();
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/biometric/devices', async (req, res) => {
  try {
    const cfg = await getActiveBiometricConfig();
    const devices = await biometricAdapterManager.discoverAll(cfg);
    let hintError;
    if (devices.length === 0) {
      hintError = await biometricAdapterManager.getWindowsHardwareHint();
    }
    res.json({
      devices,
      activeDevice: devices[0] || null,
      config: cfg,
      ...(hintError ? { error: hintError } : {}),
    });
  } catch (error) {
    res.status(500).json({ devices: [], activeDevice: null, error: error.message });
  }
});

router.post('/biometric/capture', async (req, res) => {
  try {
    const cfg = await getActiveBiometricConfig();
    const runtimeCfg = req.body.preferredAdapter ? { ...cfg, preferredAdapter: req.body.preferredAdapter } : cfg;
    const timeout = parseInt(req.body.timeout || '10000', 10);
    const quality = parseInt(req.body.quality || String(cfg.minQuality || 60), 10);

    const result = await biometricAdapterManager.capture(runtimeCfg, { timeout, quality });
    let captureId = '';
    if (result.success && result.template) {
      captureId = storeCaptureSession({
        template: result.template,
        templateFormat: result.templateFormat || 'ZKFINGER_V10',
        adapterType: result.adapterType || 'zkteco-live20m',
        quality: result.quality || 0,
      });
    }
    res.json({
      ...result,
      captureId,
      template: captureId,
      isoTemplate: captureId,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      errorCode: -1,
      errorDescription: error.message || 'Biometric capture error',
    });
  }
});

// ============================================================================
// 8. DEDICATED ZKTECO LIVE20M HARDWARE BRIDGE API (/api/fingerprint/*)
// ============================================================================
router.get('/fingerprint/status', async (req, res) => {
  try {
    const bridgeStatus = await biometricAdapterManager.getBridgeStatus();
    if (bridgeStatus) {
      return res.json(bridgeStatus);
    }

    const cfg = await getActiveBiometricConfig();
    const devices = await biometricAdapterManager.discoverAll(cfg);
    const active = devices[0] || null;
    if (active && active.isConnected) {
      return res.json({
        connected: true,
        deviceName: `${active.make} ${active.model}`.trim(),
        serialNumber: active.serialNo || '',
        firmwareVersion: active.firmware || 'ZKFinger V10.0',
        sdkInitialized: true,
        sensorCount: devices.length,
        width: active.width || 300,
        height: active.height || 400,
        dpi: 500,
        errorMessage: '',
      });
    }

    const hint = await biometricAdapterManager.getWindowsHardwareHint();
    return res.json({
      connected: false,
      deviceName: 'ZKTeco Live20M',
      serialNumber: '',
      firmwareVersion: '',
      sdkInitialized: false,
      sensorCount: 0,
      width: 300,
      height: 400,
      dpi: 500,
      errorMessage: hint || 'Fingerprint Device Disconnected',
    });
  } catch (error) {
    res.status(500).json({
      connected: false,
      deviceName: 'ZKTeco Live20M',
      serialNumber: '',
      firmwareVersion: '',
      sdkInitialized: false,
      sensorCount: 0,
      errorMessage: error.message,
    });
  }
});

router.post('/fingerprint/connect', async (req, res) => {
  try {
    const deviceIndex = parseInt(req.body?.deviceIndex ?? '0', 10) || 0;
    const bridgeRes = await biometricAdapterManager.connectBridge(deviceIndex);
    if (bridgeRes) {
      return res.json(bridgeRes);
    }
    const cfg = await getActiveBiometricConfig();
    const devices = await biometricAdapterManager.discoverAll(cfg);
    const active = devices[0] || null;
    if (active?.isConnected) {
      return res.json({
        connected: true,
        deviceName: `${active.make} ${active.model}`.trim(),
        serialNumber: active.serialNo || '',
        firmwareVersion: active.firmware || 'ZKFinger V10.0',
        sdkInitialized: true,
        sensorCount: devices.length,
        errorMessage: '',
      });
    }
    const hint = await biometricAdapterManager.getWindowsHardwareHint();
    return res.json({
      connected: false,
      deviceName: 'ZKTeco Live20M',
      serialNumber: '',
      firmwareVersion: '',
      sdkInitialized: false,
      sensorCount: 0,
      errorMessage: hint || 'Unable to connect to ZKTeco Live20M scanner.',
    });
  } catch (error) {
    res.status(500).json({ connected: false, errorMessage: error.message });
  }
});

router.post('/fingerprint/disconnect', async (req, res) => {
  try {
    const bridgeRes = await biometricAdapterManager.disconnectBridge();
    if (bridgeRes) return res.json(bridgeRes);
    return res.json({
      connected: false,
      sdkInitialized: false,
      sensorCount: 0,
      deviceName: 'ZKTeco Live20M',
      serialNumber: '',
      firmwareVersion: '',
      errorMessage: '',
    });
  } catch (error) {
    res.status(500).json({ connected: false, errorMessage: error.message });
  }
});

router.post('/fingerprint/cancel', async (req, res) => {
  try {
    const bridgeRes = await biometricAdapterManager.cancelBridge();
    return res.json(bridgeRes || { success: true, message: 'Capture cancelled' });
  } catch (error) {
    res.status(500).json({ success: false, errorMessage: error.message });
  }
});

router.post('/fingerprint/capture', async (req, res) => {
  try {
    const cfg = await getActiveBiometricConfig();
    const timeout = parseInt(req.body?.timeout || '10000', 10);
    const quality = parseInt(req.body?.quality || String(cfg.minQuality || 55), 10);

    const cap = await biometricAdapterManager.capture(cfg, { timeout, quality });
    if (!cap.success || !cap.template) {
      return res.json({
        success: false,
        errorCode: cap.errorCode ?? -8,
        errorMessage: cap.errorDescription || 'Fingerprint capture failed',
        quality: cap.quality || 0,
        connected: cap.errorCode !== -10 && cap.errorCode !== -23 && cap.errorCode !== -3,
      });
    }

    // Store raw template ONLY in server RAM; send safe captureId + optional real SDK BMP preview to client
    const captureId = storeCaptureSession({
      template: cap.template,
      templateFormat: cap.templateFormat || 'ZKFINGER_V10',
      adapterType: cap.adapterType || 'zkteco-live20m',
      make: cap.make || 'ZKTeco',
      model: cap.model || 'Live20M',
      serialNo: cap.serialNo || '',
      quality: cap.quality || 0,
    });

    return res.json({
      success: true,
      errorCode: 0,
      errorMessage: 'Capture successful',
      captureId,
      templateFormat: cap.templateFormat || 'ZKFINGER_V10',
      adapterType: cap.adapterType || 'zkteco-live20m',
      deviceName: `${cap.make || 'ZKTeco'} ${cap.model || 'Live20M'}`.trim(),
      serialNumber: cap.serialNo || '',
      quality: cap.quality || 0,
      livenessPassed: cap.livenessPassed !== false,
      width: cap.imageWidth || 300,
      height: cap.imageHeight || 400,
      bitmapData: cap.bitmapData || '',
    });
  } catch (error) {
    res.status(500).json({ success: false, errorCode: -1, errorMessage: error.message });
  }
});

router.post('/fingerprint/enroll', async (req, res) => {
  try {
    const { captureIds = [], employeeId, otherCaptureId, skipDuplicateCheck = false } = req.body || {};
    const rawSamples = [];
    for (const id of captureIds) {
      const s = getCaptureSession(id);
      if (s?.template) rawSamples.push(s.template);
    }

    if (rawSamples.length === 0) {
      return res.status(400).json({ success: false, errorMessage: 'No valid fingerprint capture samples provided.' });
    }

    const activeCfg = await getActiveBiometricConfig();
    const effThreshold = Number(activeCfg.matchThreshold || 55);

    let mergedTemplate = rawSamples[0];
    let sdkVersion = 'ZKFinger V10.0';
    let templateFormat = 'ZKFINGER_V10';

    if (rawSamples.length >= 3) {
      const mergeRes = await biometricAdapterManager.enrollBridge(rawSamples.slice(0, 3));
      if (mergeRes && mergeRes.success && mergeRes.template) {
        mergedTemplate = mergeRes.template;
        sdkVersion = mergeRes.sdkVersion || sdkVersion;
        templateFormat = mergeRes.templateFormat || templateFormat;
      } else if (mergeRes && mergeRes.errorMessage && /ZKFP_ERR_MERGE|-22/i.test(mergeRes.errorMessage)) {
        return res.status(400).json({ success: false, errorMessage: mergeRes.errorMessage });
      }
    }

    if (!mergedTemplate) {
      return res.status(400).json({ success: false, errorMessage: 'Generated template is empty or invalid.' });
    }

    // Check against the other finger on the same enrollment form if supplied
    if (otherCaptureId) {
      const otherSess = getCaptureSession(otherCaptureId);
      if (otherSess?.template) {
        const sameCheck = await biometricAdapterManager.matchTemplates(mergedTemplate, otherSess.template, {
          threshold: effThreshold,
          adapterHint: 'zkteco-live20m',
        });
        if (sameCheck.isMatch) {
          return res.status(409).json({
            success: false,
            duplicate: true,
            errorMessage: 'Primary and Backup Touch match the same finger. Scan a different finger.',
          });
        }
      }
    }

    // Check 1:N duplicate across all other registered employees in DB (skipped if Touch 1 bg check already passed)
    const cleanId = employeeId ? String(employeeId).trim().toUpperCase() : undefined;
    if (!skipDuplicateCheck) {
      const dupRes = await identifyAgainstStoredRecords(mergedTemplate, {
        excludeEmployeeId: cleanId,
        threshold: effThreshold,
        adapterHint: 'zkteco-live20m',
      });

      if (dupRes.isMatch && dupRes.matchedRecord) {
        return res.status(409).json({
          success: false,
          duplicate: true,
          matchedEmployee: {
            employeeId: dupRes.matchedRecord.employeeId,
            employeeName: dupRes.matchedRecord.employeeName,
            dept: dupRes.matchedRecord.dept,
            score: dupRes.score,
          },
          errorMessage: `Duplicate fingerprint matches existing employee ${dupRes.matchedRecord.employeeName || dupRes.matchedRecord.employeeId} (${dupRes.matchedRecord.employeeId}).`,
        });
      }
    }

    const enrolledCaptureId = storeCaptureSession({
      template: mergedTemplate,
      templateFormat,
      adapterType: 'zkteco-live20m',
      quality: 90,
    });

    return res.json({
      success: true,
      enrolledCaptureId,
      templateFormat,
      sdkVersion,
      duplicate: false,
      errorMessage: '',
    });
  } catch (error) {
    res.status(500).json({ success: false, errorMessage: error.message });
  }
});

router.post('/fingerprint/verify', async (req, res) => {
  try {
    const { employeeId, captureId } = req.body || {};
    if (!employeeId) {
      return res.status(400).json({ isMatch: false, score: 0, errorMessage: 'employeeId is required.' });
    }

    const cleanId = String(employeeId).trim().toUpperCase();
    const fpDoc = await Fingerprint.findOne({ employeeId: cleanId, isActive: { $ne: false } }).lean();
    if (!fpDoc) {
      return res.status(404).json({ isMatch: false, score: 0, errorMessage: `No registered fingerprint found for ${cleanId}.` });
    }

    let probeRaw = captureId ? getCaptureSession(captureId)?.template : '';
    if (!probeRaw) {
      const cfg = await getActiveBiometricConfig();
      const cap = await biometricAdapterManager.capture(cfg, { timeout: 10000, quality: 50 });
      if (!cap.success || !cap.template) {
        return res.json({
          isMatch: false,
          score: 0,
          errorMessage: cap.errorDescription || 'Fingerprint capture failed',
        });
      }
      probeRaw = cap.template;
    }

    const cfg = await getActiveBiometricConfig();
    const effThreshold = Number(cfg.matchThreshold || 55);
    const storedCandidates = extractDecryptedGalleryFromRecord(fpDoc);

    let bestScore = 0;
    let bestFinger = '';
    let isMatch = false;
    let engine = 'none';

    for (const c of storedCandidates) {
      const m = await biometricAdapterManager.matchTemplates(probeRaw, c.template, {
        threshold: effThreshold,
        adapterHint: fpDoc.adapterType || 'auto',
      });
      if (m.score > bestScore) {
        bestScore = m.score;
        bestFinger = c.fingerName;
        engine = m.engine;
      }
      if (m.isMatch) {
        isMatch = true;
      }
    }

    return res.json({
      isMatch,
      score: bestScore,
      matchedFinger: bestFinger,
      engine,
      errorMessage: isMatch ? '' : '1:1 Fingerprint Verification Failed',
    });
  } catch (error) {
    res.status(500).json({ isMatch: false, score: 0, errorMessage: error.message });
  }
});

router.post('/fingerprint/identify', async (req, res) => {
  try {
    const { captureId } = req.body || {};
    let probeRaw = captureId ? getCaptureSession(captureId)?.template : '';
    if (!probeRaw) {
      const cfg = await getActiveBiometricConfig();
      const cap = await biometricAdapterManager.capture(cfg, { timeout: 10000, quality: 45 });
      if (!cap.success || !cap.template) {
        return res.json({
          isMatch: false,
          score: 0,
          errorMessage: cap.errorDescription || 'Fingerprint capture failed',
        });
      }
      probeRaw = cap.template;
    }

    const cfg = await getActiveBiometricConfig();
    const idRes = await identifyAgainstStoredRecords(probeRaw, {
      threshold: Number(cfg.matchThreshold || 55),
      adapterHint: cfg.preferredAdapter || 'auto',
    });

    if (!idRes.isMatch || !idRes.matchedRecord) {
      return res.json({
        isMatch: false,
        score: idRes.score || 0,
        errorMessage: idRes.errorMessage || 'Fingerprint Not Recognized',
      });
    }

    const emp = await Employee.findOne({ id: idRes.matchedRecord.employeeId, is_active: { $ne: false } }).lean();
    return res.json({
      isMatch: true,
      employeeId: idRes.matchedRecord.employeeId,
      employeeName: emp?.name || idRes.matchedRecord.employeeName || '',
      department: emp?.dept || idRes.matchedRecord.dept || 'Worker',
      mealEligible: emp ? emp.meal_eligible !== false : true,
      matchedFinger: idRes.matchedFinger,
      score: idRes.score,
      engine: idRes.engine,
      errorMessage: '',
    });
  } catch (error) {
    res.status(500).json({ isMatch: false, score: 0, errorMessage: error.message });
  }
});

router.post('/fingerprint/scan-meal', async (req, res) => {
  const t0 = Date.now();
  try {
    const { mealType = 'Lunch', captureId, autoCreateOrder = false, qty = 1, rate = 40, items = [] } = req.body || {};
    const cfg = await getActiveBiometricConfig();
    const tCfg = Date.now();

    let probeRaw = captureId ? getCaptureSession(captureId)?.template : '';
    let captureQuality = 0;

    if (!probeRaw) {
      const status = await biometricAdapterManager.getBridgeStatus();
      if (status && !status.connected) {
        return res.json({
          verified: false,
          status: 'DISCONNECTED',
          message: 'Fingerprint Device Disconnected',
          errorMessage: status.errorMessage || 'Device Disconnected',
        });
      }

      const cap = await biometricAdapterManager.capture(cfg, { timeout: 10000, quality: 35 });
      if (!cap.success || !cap.template) {
        const isConnErr = cap.errorCode === -10 || cap.errorCode === -23 || cap.errorCode === -3;
        return res.json({
          verified: false,
          status: isConnErr ? 'DISCONNECTED' : 'CAPTURE_FAILED',
          message: isConnErr ? 'Fingerprint Device Disconnected' : (cap.errorDescription || 'Finger not detected'),
          quality: cap.quality || 0,
        });
      }
      probeRaw = cap.template;
      captureQuality = cap.quality || 0;
    }

    // Perform 1:N identification against DB
    const idRes = await identifyAgainstStoredRecords(probeRaw, {
      threshold: Number(cfg.matchThreshold || 55),
      adapterHint: cfg.preferredAdapter || 'auto',
    });
    const tId = Date.now();
    console.log(`[scan-meal] cfg=${tCfg - t0}ms identify=${tId - tCfg}ms match=${idRes.isMatch} score=${idRes.score || 0} engine=${idRes.engine}`);

    if (!idRes.isMatch || !idRes.matchedRecord) {
      return res.json({
        verified: false,
        status: 'NOT_RECOGNIZED',
        message: 'Fingerprint Not Recognized',
        quality: captureQuality,
      });
    }

    const empId = idRes.matchedRecord.employeeId;
    const today = new Date().toISOString().slice(0, 10);
    const mealLower = String(mealType).toLowerCase();

    // Run Employee lookup (no heavy photo/face_descriptor) and today's Orders lookup in parallel
    const [emp, todaysOrders] = await Promise.all([
      Employee.findOne(
        { id: empId, is_active: { $ne: false } },
        { id: 1, name: 1, dept: 1, unit: 1, role: 1, meal_eligible: 1, registration_status: 1, subsidy_rate: 1 }
      ).lean(),
      Order.find(
        { userId: empId, dateStr: today, status: { $ne: 'CANCELLED' } },
        { meal: 1, qty: 1 }
      ).lean(),
    ]);
    console.log(`[scan-meal] db=${Date.now() - tId}ms total=${Date.now() - t0}ms emp=${empId}`);

    if (!emp) {
      return res.json({
        verified: false,
        status: 'NOT_RECOGNIZED',
        message: 'Fingerprint Not Recognized',
      });
    }

    if (emp.meal_eligible === false || emp.registration_status === 'SUSPENDED') {
      return res.json({
        verified: false,
        status: 'NOT_ELIGIBLE',
        message: `Meal access restricted for ${emp.name} (${emp.id}).`,
        employee: {
          id: emp.id,
          name: emp.name,
          dept: emp.dept,
          unit: emp.unit || 'Unit-1',
          role: emp.role,
          mealEligible: false,
        },
      });
    }

    if (mealLower === 'lunch') {
      const lunchTaken = todaysOrders
        .filter((o) => String(o.meal).toLowerCase() === 'lunch')
        .reduce((sum, o) => sum + (o.qty ?? 1), 0);
      if (lunchTaken + Number(qty || 1) > 5) {
        return res.json({
          verified: false,
          status: 'ALREADY_COLLECTED',
          message: 'Daily Lunch Limit Reached (Max 5 per day)',
          employee: { id: emp.id, name: emp.name, dept: emp.dept, unit: emp.unit || 'Unit-1', role: emp.role },
        });
      }
    } else {
      const takenCount = todaysOrders
        .filter((o) => String(o.meal).toLowerCase() === mealLower)
        .reduce((sum, o) => sum + (o.qty ?? 1), 0);
      if (takenCount + Number(qty || 1) > 10) {
        return res.json({
          verified: false,
          status: 'ALREADY_COLLECTED',
          message: 'Meal Already Collected',
          employee: { id: emp.id, name: emp.name, dept: emp.dept, unit: emp.unit || 'Unit-1', role: emp.role },
        });
      }
    }

    let createdOrders = [];
    if (autoCreateOrder) {
      const orderQty = Math.max(1, Number(qty || 1));
      const todayIst = getIstDateString();
      const assignedTokens = await allocateNextTokens(orderQty);
      const now = new Date();
      const issuedAt = now.toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      for (let i = 0; i < orderQty; i++) {
        const tokenNo = assignedTokens[i];
        const paddedToken = String(tokenNo).padStart(3, '0');
        const orderDoc = await Order.create({
          token: tokenNo,
          orderUuid: `TK-${todayIst.replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${paddedToken}`,
          userId: emp.id,
          name: emp.name,
          dept: emp.dept,
          unit: emp.unit || 'Unit-1',
          meal: mealType,
          items,
          rate,
          qty: 1,
          status: 'PRINTED',
          issuedAt,
          timestamp: Date.now() + i,
          dateStr: todayIst,
        });
        createdOrders.push(orderDoc);
      }
    }

    return res.json({
      verified: true,
      status: 'APPROVED',
      message: `Approved: ${emp.name}`,
      matchedFinger: idRes.matchedFinger,
      matchScore: idRes.score,
      quality: captureQuality,
      employee: {
        id: emp.id,
        name: emp.name,
        dept: emp.dept,
        unit: emp.unit || 'Unit-1',
        role: emp.role,
        photo: emp.photo_url || '',
        mealEligible: emp.meal_eligible !== false,
        subsidyRate: emp.subsidy_rate ?? 1.0,
      },
      orders: createdOrders,
    });
  } catch (error) {
    res.status(500).json({ verified: false, status: 'ERROR', message: error.message });
  }
});

router.post('/biometric/match', async (req, res) => {
  try {
    const { probe, captureId, candidate, adapterHint, excludeEmployeeId, threshold } = req.body;
    const probeRaw = resolveRawTemplate(captureId || probe);
    if (!probeRaw) {
      return res.status(400).json({ isMatch: false, score: 0, error: 'probe template or captureId is required' });
    }

    const cfg = await getActiveBiometricConfig();
    const effectiveThreshold = Number(threshold ?? cfg.matchThreshold ?? 55);

    // 1:1 Match Mode when candidate template is supplied
    if (candidate) {
      const m = await biometricAdapterManager.matchTemplates(probeRaw, resolveRawTemplate(candidate), {
        threshold: effectiveThreshold,
        adapterHint: adapterHint || cfg.preferredAdapter || 'auto',
      });
      return res.json(m);
    }

    // 1:N Identification Mode across stored active Fingerprint records (decrypted in RAM only)
    const idRes = await identifyAgainstStoredRecords(probeRaw, {
      excludeEmployeeId,
      threshold: effectiveThreshold,
      adapterHint: adapterHint || cfg.preferredAdapter || 'auto',
    });

    return res.json({
      isMatch: idRes.isMatch,
      score: idRes.score,
      engine: idRes.engine,
      matchedRecord: sanitizeFingerprintForClient(idRes.matchedRecord),
      matchedFinger: idRes.matchedFinger,
    });
  } catch (error) {
    res.status(500).json({ isMatch: false, score: 0, error: error.message });
  }
});

// Backwards-compatible aliases forwarding /api/mantra/* to Universal Biometric Adapter Manager
router.get('/mantra/info', async (req, res) => {
  try {
    const cfg = await getActiveBiometricConfig();
    const device = await biometricAdapterManager.resolveTargetDevice(cfg);
    if (device) {
      return res.json(device);
    }
    return res.json({
      isConnected: false,
      make: 'Universal Sensor',
      model: 'ZKTeco Live20M / RD',
      serialNo: '',
      error: 'No fingerprint sensor detected. Check USB/UART cable or Diagnostics settings.',
    });
  } catch (error) {
    res.json({ isConnected: false, error: error.message });
  }
});

router.post('/mantra/capture', async (req, res) => {
  try {
    const cfg = await getActiveBiometricConfig();
    const timeout = parseInt(req.body.timeout || '10000', 10);
    const quality = parseInt(req.body.quality || String(cfg.minQuality || 60), 10);
    const result = await biometricAdapterManager.capture(cfg, { timeout, quality });
    let captureId = '';
    if (result.success && result.template) {
      captureId = storeCaptureSession({
        template: result.template,
        templateFormat: result.templateFormat || 'ZKFINGER_V10',
        adapterType: result.adapterType || 'zkteco-live20m',
        quality: result.quality || 0,
      });
    }
    res.json({
      ...result,
      captureId,
      template: captureId,
      isoTemplate: captureId,
    });
  } catch (error) {
    res.json({
      success: false,
      errorCode: -1,
      errorDescription: error.message || 'Sensor communication error',
    });
  }
});

// ============================================================================
// ESP32 QR READER INGESTION & COUNTER POLLING
// ============================================================================
let latestEsp32QrScan = null;

router.post('/qr/ingest', async (req, res) => {
  try {
    const raw =
      req.body?.D10 ??
      req.body?.d10 ??
      req.body?.QR ??
      req.body?.qr ??
      req.body?.qr_id ??
      req.body?.code ??
      '';
    const qrCode = String(raw).trim();
    if (!qrCode || qrCode === '0') {
      return res.json({ ok: true, ignored: true, reason: 'Empty or 0 QR value' });
    }
    const receivedAt = Date.now();
    latestEsp32QrScan = { qrCode, receivedAt };

    // Persist to MongoDB so Vercel serverless /api/qr/latest sees it across instances
    try {
      const db = Order.db?.db;
      if (db) {
        await db.collection('qr_ingest_state').updateOne(
          { _id: 'latest' },
          { $set: { qrCode, receivedAt } },
          { upsert: true }
        );
      }
    } catch (dbErr) {
      console.warn('qr_ingest_state persist warning:', dbErr?.message || dbErr);
    }

    const existingOrder = await Order.findOne({ orderUuid: qrCode }).lean();
    const orderStatus = !existingOrder
      ? 'NOT_FOUND'
      : existingOrder.status === 'SERVED'
      ? 'ALREADY_SCANNED'
      : 'PENDING_SERVE';

    return res.json({ ok: true, qrCode, receivedAt, orderStatus });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message || 'QR ingest error' });
  }
});

router.get('/qr/latest', async (req, res) => {
  const since = Number(req.query?.since || 0);
  let scan = latestEsp32QrScan;
  try {
    const db = Order.db?.db;
    if (db) {
      const doc = await db.collection('qr_ingest_state').findOne({ _id: 'latest' });
      if (doc && doc.qrCode && (!scan || (doc.receivedAt || 0) >= scan.receivedAt)) {
        scan = { qrCode: doc.qrCode, receivedAt: doc.receivedAt };
      }
    }
  } catch {
    // Fallback to in-memory scan
  }
  if (!scan || scan.receivedAt <= since) {
    return res.json({ hasNew: false, D10: null, scan: null });
  }
  return res.json({ hasNew: true, D10: scan.qrCode, scan });
});

// ============================================================================
// DATE-BASED MENU & ENABLED FOOD PARTICULARS SETTINGS
// ============================================================================
router.get('/menu-by-date', async (req, res) => {
  try {
    const date = String(req.query?.date || new Date().toISOString().slice(0, 10));
    const db = Order.db?.db;
    if (!db) return res.json({ date, slots: null });
    const doc = await db.collection('daily_menus').findOne({ date });
    return res.json({ date, slots: doc?.slots || null });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.post('/menu-by-date', async (req, res) => {
  try {
    const { date, slots } = req.body || {};
    if (!date || !Array.isArray(slots)) {
      return res.status(400).json({ error: 'date and slots array are required' });
    }
    const db = Order.db?.db;
    if (db) {
      await db.collection('daily_menus').updateOne(
        { date: String(date) },
        { $set: { date: String(date), slots, updatedAt: new Date() } },
        { upsert: true }
      );
    }
    return res.json({ ok: true, date, slots });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

const DEFAULT_PARTICULARS = {
  Tiffin: true,
  'Morning Tea/Snacks': false,
  Lunch: true,
  'Tea/Snacks': true,
  Dinner: false,
};

router.get('/settings/particulars', async (_req, res) => {
  try {
    const db = Order.db?.db;
    if (!db) return res.json({ particulars: DEFAULT_PARTICULARS });
    const doc = await db.collection('app_settings').findOne({ _id: 'enabled_particulars' });
    return res.json({ particulars: doc?.particulars || DEFAULT_PARTICULARS });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

router.post('/settings/particulars', async (req, res) => {
  try {
    const particulars = req.body?.particulars;
    if (!particulars || typeof particulars !== 'object') {
      return res.status(400).json({ error: 'particulars object is required' });
    }
    const db = Order.db?.db;
    if (db) {
      await db.collection('app_settings').updateOne(
        { _id: 'enabled_particulars' },
        { $set: { particulars, updatedAt: new Date() } },
        { upsert: true }
      );
    }
    return res.json({ ok: true, particulars });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

export default router;
