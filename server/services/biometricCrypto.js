import crypto from 'crypto';

const ALGO = 'aes-256-gcm';
const PREFIX = 'enc:v1:';
const CAPTURE_TTL_MS = 180 * 1000;

let cachedKey = null;

function getEncryptionKey() {
  if (cachedKey) return cachedKey;
  const rawSecret =
    process.env.BIOMETRIC_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    `suvayum-zkteco-biometric-key-${process.env.MONGODB_URI || 'local-kiosk'}`;
  cachedKey = crypto.createHash('sha256').update(String(rawSecret), 'utf8').digest();
  return cachedKey;
}

/**
 * Encrypt a raw Base64 biometric template with AES-256-GCM before persisting at rest.
 */
export function encryptTemplate(plainTemplate) {
  if (!plainTemplate || typeof plainTemplate !== 'string') return '';
  const trimmed = plainTemplate.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith(PREFIX)) return trimmed;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypt an AES-256-GCM encrypted biometric template inside server memory for hardware matching.
 */
export function decryptTemplate(storedTemplate) {
  if (!storedTemplate || typeof storedTemplate !== 'string') return '';
  const trimmed = storedTemplate.trim();
  if (!trimmed) return '';
  if (!trimmed.startsWith(PREFIX)) {
    return trimmed; // Legacy unencrypted template fallback
  }

  try {
    const body = trimmed.slice(PREFIX.length);
    const parts = body.split(':');
    if (parts.length !== 3) return '';
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');

    const decipher = crypto.createDecipheriv(ALGO, getEncryptionKey(), iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

/**
 * Strip all raw and encrypted biometric templates & raw images before sending API responses to frontend.
 */
export function sanitizeFingerprintForClient(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;

  const sanitizeFinger = (f, defaultName) => {
    const samples = Array.isArray(f?.samples) ? f.samples : [];
    const hasTpl = Boolean(f?.template || f?.isoTemplate || samples.length > 0);
    return {
      fingerName: f?.fingerName || defaultName,
      enrolled: hasTpl,
      quality: f?.quality || 0,
      livenessPassed: f?.livenessPassed !== false,
      templateFormat: f?.templateFormat || obj.templateFormat || 'ZKFINGER_V10',
      isoTemplate: '',
      template: '',
      bitmapData: '',
      sampleCount: samples.length || (hasTpl ? 1 : 0),
      samples: samples.map((s, idx) => ({
        sampleIndex: s.sampleIndex || idx + 1,
        quality: s.quality || 0,
        livenessPassed: s.livenessPassed !== false,
        label: s.label || '',
        isoTemplate: '',
        template: '',
        bitmapData: '',
      })),
    };
  };

  return {
    id: obj._id ? String(obj._id) : obj.id,
    employeeId: obj.employeeId,
    employeeName: obj.employeeName || '',
    dept: obj.dept || 'Employee',
    sensorMake: obj.sensorMake || 'ZKTeco',
    deviceModel: obj.deviceModel || 'Live20M',
    sensorSerialNo: obj.sensorSerialNo || '',
    adapterType: obj.adapterType || 'zkteco-live20m',
    templateFormat: obj.template_format || obj.templateFormat || 'ZKFINGER_V10',
    sdkVersion: obj.sdk_version || obj.biometricVersion || 'ZKFinger V10.0',
    imageWidth: obj.imageWidth || 300,
    imageHeight: obj.imageHeight || 400,
    isActive: obj.isActive !== false,
    finger1: sanitizeFinger(obj.finger1, 'Primary Touch'),
    finger2: sanitizeFinger(obj.finger2, 'Backup Touch'),
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

/**
 * Ephemeral in-memory capture session store so raw biometric templates NEVER traverse frontend APIs.
 */
const captureSessions = new Map();

function sweepExpiredCaptures() {
  const now = Date.now();
  for (const [k, v] of captureSessions.entries()) {
    if (now - v.createdAt > CAPTURE_TTL_MS) {
      captureSessions.delete(k);
    }
  }
}

export function storeCaptureSession(payload) {
  sweepExpiredCaptures();
  const captureId = `cap_${crypto.randomBytes(12).toString('hex')}`;
  captureSessions.set(captureId, {
    ...payload,
    createdAt: Date.now(),
  });
  return captureId;
}

export function getCaptureSession(captureId) {
  sweepExpiredCaptures();
  if (!captureId || typeof captureId !== 'string') return null;
  return captureSessions.get(captureId) || null;
}

export function deleteCaptureSession(captureId) {
  if (captureId) captureSessions.delete(captureId);
}
