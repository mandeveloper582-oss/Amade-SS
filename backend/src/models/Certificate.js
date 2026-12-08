const mongoose = require('mongoose');

const certificateSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: true,
    },
    studentName: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    courseTitle: {
      type: String,
      trim: true,
      maxlength: 200,
    },
    certificateRequest: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CertificateRequest',
      default: null,
    },
    certificateNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    verificationCode: {
      type: String,
      uppercase: true,
      trim: true,
      unique: true,
      sparse: true,
    },
    completionDate: {
      type: Date,
      default: null,
    },
    issuedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  { timestamps: true },
);

certificateSchema.index({ student: 1, course: 1 }, { unique: true });

module.exports = mongoose.model('Certificate', certificateSchema);
