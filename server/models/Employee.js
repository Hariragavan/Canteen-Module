import mongoose from 'mongoose';

const EmployeeSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    dept: {
      type: String,
      required: true,
      trim: true,
    },
    unit: {
      type: String,
      default: 'Unit-1',
      trim: true,
    },
    photo_url: {
      type: String,
      default: '',
    },
    role: {
      type: String,
      enum: ['Worker', 'Staff', 'Employee'],
      default: 'Worker',
    },
    face_descriptor: {
      type: [Number],
      default: null, // 128-dimensional floating point vector
    },
    has_fingerprint: {
      type: Boolean,
      default: false,
    },
    fingerprint_sensor: {
      type: String,
      default: '', // e.g. 'ZKTeco Live20M', 'Mantra MFS110'
    },
    biometric_modes: {
      type: [String],
      default: [], // e.g. ['FACE', 'FINGERPRINT']
    },
    confidence_score: {
      type: Number,
      default: 0.98,
    },
    subsidy_rate: {
      type: Number,
      default: 1.0,
    },
    meal_eligible: {
      type: Boolean,
      default: true,
    },
    registration_status: {
      type: String,
      enum: ['PENDING', 'REGISTERED', 'SUSPENDED'],
      default: 'PENDING',
    },
    fingerprint_template_reference: {
      type: String,
      default: '',
    },
    is_active: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
    collection: 'employees',
  }
);

export const Employee = mongoose.models.Employee || mongoose.model('Employee', EmployeeSchema);
