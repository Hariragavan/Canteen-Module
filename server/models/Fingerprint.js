import mongoose from 'mongoose';

const FingerSampleSchema = new mongoose.Schema(
  {
    sampleIndex: { type: Number, default: 1 },
    template: { type: String, default: '' },
    isoTemplate: { type: String, default: '' },
    templateFormat: { type: String, default: 'ZKFINGER_V10' },
    adapterType: { type: String, default: 'auto' },
    quality: { type: Number, default: 0 },
    livenessPassed: { type: Boolean, default: true },
    bitmapData: { type: String, default: '' },
    label: { type: String, default: '' },
    _id: false,
  },
  { _id: false }
);

const SingleFingerSchema = new mongoose.Schema(
  {
    fingerName: {
      type: String,
      default: 'Primary Touch',
    },
    template: {
      type: String,
      default: '', // Universal Base64 biometric template (ZKFinger V10.0 / ISO 19794-2 / PID XML)
    },
    isoTemplate: {
      type: String,
      default: '', // Backwards-compatible alias synced with template
    },
    templateFormat: {
      type: String,
      default: 'ZKFINGER_V10',
    },
    ansiTemplate: {
      type: String,
      default: '',
    },
    bitmapData: {
      type: String,
      default: '', // Base64 grayscale optical capture (300x400 for Live20M)
    },
    quality: {
      type: Number,
      default: 0,
    },
    livenessPassed: {
      type: Boolean,
      default: true,
    },
    zkFid: {
      type: Number,
      default: null, // Optional slot ID on ZKTeco Live20M internal 2,000-template memory
    },
    samples: [FingerSampleSchema],
  },
  { _id: false }
);

const FingerprintSchema = new mongoose.Schema(
  {
    employeeId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    employeeName: {
      type: String,
      default: '',
      trim: true,
    },
    dept: {
      type: String,
      default: 'Employee',
      trim: true,
    },
    finger1: {
      type: SingleFingerSchema,
      default: () => ({ fingerName: 'Primary Touch', template: '', isoTemplate: '', samples: [] }),
    },
    finger2: {
      type: SingleFingerSchema,
      default: () => ({ fingerName: 'Backup Touch', template: '', isoTemplate: '', samples: [] }),
    },
    sensorMake: {
      type: String,
      default: 'ZKTeco',
    },
    deviceModel: {
      type: String,
      default: 'Live20M',
    },
    sensorSerialNo: {
      type: String,
      default: '',
    },
    adapterType: {
      type: String,
      default: 'zkteco-live20m',
    },
    templateFormat: {
      type: String,
      default: 'ZKFINGER_V10',
    },
    encrypted_template: {
      type: String,
      default: '',
    },
    template_format: {
      type: String,
      default: 'ZKFINGER_V10',
    },
    sdk_version: {
      type: String,
      default: 'ZKFinger V10.0',
    },
    imageWidth: {
      type: Number,
      default: 300,
    },
    imageHeight: {
      type: Number,
      default: 400,
    },
    biometricVersion: {
      type: String,
      default: 'v3-encrypted',
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
    collection: 'fingerprints',
  }
);

export const Fingerprint =
  mongoose.models.Fingerprint || mongoose.model('Fingerprint', FingerprintSchema);
