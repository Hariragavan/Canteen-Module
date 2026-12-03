import { Router } from 'express';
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

const router = Router();

// Ensure DB is connected (skip blocking local hardware discovery/capture routes when DB is offline/connecting)
router.use(async (req, res, next) => {
  const isHardwareHotPath =
    req.path === '/biometric/devices' ||
    req.path === '/biometric/capture' ||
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
    const employees = await Employee.find({ is_active: { $ne: false } }).sort({ createdAt: -1 });
    res.json(employees);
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
      role,
      photo_url,
      face_descriptor,
      has_fingerprint,
      fingerprint_sensor,
      biometric_modes,
      confidence_score,
      subsidy_rate,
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
      dept: dept || 'Employee',
      role: role || (dept?.toLowerCase().includes('staff') ? 'Staff' : 'Employee'),
      photo_url: photo_url || '',
      face_descriptor: face_descriptor || null,
      has_fingerprint: Boolean(has_fingerprint),
      fingerprint_sensor: fingerprint_sensor || '',
      biometric_modes: computedModes,
      confidence_score: confidence_score ?? 0.98,
      subsidy_rate: subsidy_rate ?? 1.0,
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
    const limit = parseInt(req.query.limit, 10) || 3000;
    const orders = await Order.find().sort({ timestamp: -1 }).limit(limit);
    res.json(orders);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/orders/batch', async (req, res) => {
  try {
    const { orders } = req.body;
    if (!Array.isArray(orders) || orders.length === 0) {
      return res.status(400).json({ error: 'Orders array is required.' });
    }

    // Atomic increment for daily token numbers if needed
    const today = new Date().toISOString().slice(0, 10);
    const counter = await DailyCounter.findOneAndUpdate(
      { counterDate: today },
      { $inc: { lastToken: orders.length } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    let startToken = counter.lastToken - orders.length + 1;

    const docsToInsert = orders.map((ord, idx) => ({
      ...ord,
      token: ord.token || (startToken + idx),
      status: ord.status || 'PRINTED',
      timestamp: ord.timestamp || Date.now(),
      dateStr: ord.dateStr || today,
    }));

    const inserted = await Order.insertMany(docsToInsert);
    res.status(201).json(inserted);
  } catch (error) {
    res.status(500).json({ error: error.message });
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

    const servedTimeStr = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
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
// 6. UNIVERSAL BIOMETRIC FINGERPRINT STORE (ZKTeco Live20M / ISO / RD)
// ============================================================================
function normalizeFingerPayload(finger = {}, defaultName = 'Primary Touch', defaultFormat = 'ZKFINGER_V10') {
  const canonical = finger.template || finger.isoTemplate || '';
  const samples = Array.isArray(finger.samples)
    ? finger.samples.map((s, idx) => {
        const st = s.template || s.isoTemplate || '';
        return {
          sampleIndex: s.sampleIndex || idx + 1,
          template: st,
          isoTemplate: st,
          templateFormat: s.templateFormat || finger.templateFormat || defaultFormat,
          adapterType: s.adapterType || 'auto',
          quality: s.quality || 0,
          livenessPassed: s.livenessPassed !== false,
          bitmapData: s.bitmapData || '',
          label: s.label || '',
        };
      })
    : [];

  return {
    fingerName: finger.fingerName || defaultName,
    template: canonical,
    isoTemplate: canonical,
    templateFormat: finger.templateFormat || defaultFormat,
    ansiTemplate: finger.ansiTemplate || '',
    bitmapData: finger.bitmapData || '',
    quality: finger.quality || 0,
    livenessPassed: finger.livenessPassed !== false,
    zkFid: finger.zkFid ?? null,
    samples,
  };
}

router.get('/fingerprints', async (req, res) => {
  try {
    const list = await Fingerprint.find({ isActive: true }).lean();
    res.json(list);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/fingerprints/:employeeId', async (req, res) => {
  try {
    const cleanId = String(req.params.employeeId).trim().toUpperCase();
    const fp = await Fingerprint.findOne({ employeeId: cleanId, isActive: true }).lean();
    if (!fp) {
      return res.status(404).json({ error: 'Fingerprint not found for employee' });
    }
    res.json(fp);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/fingerprints', async (req, res) => {
  try {
    const {
      employeeId,
      employeeName,
      dept,
      finger1,
      finger2,
      sensorMake,
      deviceModel,
      sensorSerialNo,
      adapterType,
      templateFormat,
      imageWidth,
      imageHeight,
    } = req.body;

    if (!employeeId) {
      return res.status(400).json({ error: 'employeeId is required.' });
    }

    const fmt = templateFormat || 'ZKFINGER_V10';
    const normF1 = normalizeFingerPayload(finger1, 'Primary Touch', fmt);
    const normF2 = normalizeFingerPayload(finger2, 'Backup Touch', fmt);

    if (!normF1.template && !normF2.template) {
      return res.status(400).json({ error: 'At least one biometric finger template is required.' });
    }

    const cleanId = String(employeeId).trim().toUpperCase();
    const activeCfg = await getActiveBiometricConfig();

    // 1. Prevent duplicate touch between Primary and Backup using real matcher
    if (normF1.template && normF2.template) {
      const sameCheck = await biometricAdapterManager.matchTemplates(normF1.template, normF2.template, {
        threshold: activeCfg.matchThreshold || 55,
        adapterHint: adapterType || 'auto',
      });
      if (sameCheck.isMatch) {
        return res.status(400).json({
          error: 'Primary and Backup Touch cannot be the same finger. Please scan two different fingers.',
        });
      }
    }

    // 2. Prevent duplicate touch across all other registered personnel
    const existingRecords = await Fingerprint.find({
      employeeId: { $ne: cleanId },
      isActive: { $ne: false },
    }).lean();

    for (const rec of existingRecords) {
      const candidateTemplates = [
        rec.finger1?.template || rec.finger1?.isoTemplate,
        ...(rec.finger1?.samples || []).map((s) => s.template || s.isoTemplate),
        rec.finger2?.template || rec.finger2?.isoTemplate,
        ...(rec.finger2?.samples || []).map((s) => s.template || s.isoTemplate),
      ].filter(Boolean);

      for (const candidateTpl of candidateTemplates) {
        if (normF1.template) {
          const m1 = await biometricAdapterManager.matchTemplates(normF1.template, candidateTpl, {
            threshold: activeCfg.matchThreshold || 55,
            adapterHint: adapterType || rec.adapterType || 'auto',
          });
          if (m1.isMatch) {
            return res.status(409).json({
              error: `Primary Touch matches registered worker: ${rec.employeeName || rec.employeeId} (${rec.employeeId})! Duplicate registration is not allowed.`,
            });
          }
        }
        if (normF2.template) {
          const m2 = await biometricAdapterManager.matchTemplates(normF2.template, candidateTpl, {
            threshold: activeCfg.matchThreshold || 55,
            adapterHint: adapterType || rec.adapterType || 'auto',
          });
          if (m2.isMatch) {
            return res.status(409).json({
              error: `Backup Touch matches registered worker: ${rec.employeeName || rec.employeeId} (${rec.employeeId})! Duplicate registration is not allowed.`,
            });
          }
        }
      }
    }

    // Upsert universal fingerprint record
    const record = await Fingerprint.findOneAndUpdate(
      { employeeId: cleanId },
      {
        $set: {
          employeeId: cleanId,
          employeeName: employeeName || '',
          dept: dept || 'Employee',
          finger1: normF1,
          finger2: normF2,
          sensorMake: sensorMake || 'ZKTeco',
          deviceModel: deviceModel || 'Live20M',
          sensorSerialNo: sensorSerialNo || '',
          adapterType: adapterType || 'zkteco-live20m',
          templateFormat: fmt,
          imageWidth: imageWidth || 300,
          imageHeight: imageHeight || 400,
          biometricVersion: 'v2-universal',
          isActive: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Sync Employee metadata seamlessly
    await Employee.findOneAndUpdate(
      { id: cleanId },
      {
        $set: {
          has_fingerprint: true,
          fingerprint_sensor: `${sensorMake || 'ZKTeco'} ${deviceModel || 'Live20M'}`.trim(),
        },
        $addToSet: { biometric_modes: 'FINGERPRINT' },
      }
    ).catch(() => {});

    res.status(201).json(record);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/fingerprints/:employeeId', async (req, res) => {
  try {
    const cleanId = String(req.params.employeeId).trim().toUpperCase();
    await Fingerprint.findOneAndDelete({ employeeId: cleanId });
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
async function getActiveBiometricConfig() {
  try {
    const doc = await BiometricConfig.findOne({ key: 'default' }).lean();
    if (doc) return doc;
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
    res.json(result);
  } catch (error) {
    res.status(500).json({
      success: false,
      errorCode: -1,
      errorDescription: error.message || 'Biometric capture error',
    });
  }
});

router.post('/biometric/match', async (req, res) => {
  try {
    const { probe, candidate, adapterHint, excludeEmployeeId, threshold } = req.body;
    if (!probe) {
      return res.status(400).json({ isMatch: false, score: 0, error: 'probe template is required' });
    }

    const cfg = await getActiveBiometricConfig();
    const effectiveThreshold = Number(threshold ?? cfg.matchThreshold ?? 55);

    // 1:1 Match Mode when candidate template is supplied
    if (candidate) {
      const m = await biometricAdapterManager.matchTemplates(probe, candidate, {
        threshold: effectiveThreshold,
        adapterHint: adapterHint || cfg.preferredAdapter || 'auto',
      });
      return res.json(m);
    }

    // 1:N Identification Mode across stored active Fingerprint records
    const query = { isActive: { $ne: false } };
    if (excludeEmployeeId) {
      query.employeeId = { $ne: String(excludeEmployeeId).trim().toUpperCase() };
    }
    const records = await Fingerprint.find(query).lean();

    let bestMatch = null;
    let bestFinger = null;
    let bestScore = 0;
    let bestEngine = 'none';

    for (const rec of records) {
      const probes = [
        { finger: rec.finger1?.fingerName || 'Primary Touch', tpl: rec.finger1?.template || rec.finger1?.isoTemplate },
        ...(rec.finger1?.samples || []).map((s) => ({
          finger: rec.finger1?.fingerName || 'Primary Touch',
          tpl: s.template || s.isoTemplate,
        })),
        { finger: rec.finger2?.fingerName || 'Backup Touch', tpl: rec.finger2?.template || rec.finger2?.isoTemplate },
        ...(rec.finger2?.samples || []).map((s) => ({
          finger: rec.finger2?.fingerName || 'Backup Touch',
          tpl: s.template || s.isoTemplate,
        })),
      ].filter((p) => Boolean(p.tpl));

      for (const p of probes) {
        const resMatch = await biometricAdapterManager.matchTemplates(probe, p.tpl, {
          threshold: effectiveThreshold,
          adapterHint: adapterHint || rec.adapterType || 'auto',
        });
        if (resMatch.isMatch && resMatch.score > bestScore) {
          bestScore = resMatch.score;
          bestMatch = rec;
          bestFinger = p.finger;
          bestEngine = resMatch.engine;
          if (bestScore >= 95) break;
        }
      }
      if (bestScore >= 95) break;
    }

    return res.json({
      isMatch: Boolean(bestMatch),
      score: bestScore,
      engine: bestEngine,
      matchedRecord: bestMatch,
      matchedFinger: bestFinger,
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
    res.json(result);
  } catch (error) {
    res.json({
      success: false,
      errorCode: -1,
      errorDescription: error.message || 'Sensor communication error',
    });
  }
});

export default router;
