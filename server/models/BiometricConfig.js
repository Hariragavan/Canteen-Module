import mongoose from 'mongoose';

const BiometricConfigSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: 'default',
    },
    preferredAdapter: {
      type: String,
      enum: ['auto', 'zkteco-live20m', 'zkteco-uart', 'rd-service', 'mantra-client', 'secugen-webapi', 'mock'],
      default: 'auto',
    },
    zkAgentUrl: {
      type: String,
      default: 'http://127.0.0.1:24008',
    },
    zkConnectionMode: {
      type: String,
      enum: ['auto', 'usb-sdk', 'zkbioonline', 'uart'],
      default: 'auto',
    },
    zkUartPort: {
      type: String,
      default: 'COM3',
    },
    zkBaudRate: {
      type: Number,
      default: 115200,
    },
    minQuality: {
      type: Number,
      default: 60,
    },
    matchThreshold: {
      type: Number,
      default: 55,
    },
    enableLivenessCheck: {
      type: Boolean,
      default: true,
    },
    mockMode: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    collection: 'biometric_configs',
  }
);

export const BiometricConfig =
  mongoose.models.BiometricConfig || mongoose.model('BiometricConfig', BiometricConfigSchema);
