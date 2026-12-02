const mongoose = require('mongoose');

const studentLessonDataSchema = new mongoose.Schema(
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
    lesson: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Lesson',
      required: true,
    },
    isBookmarked: {
      type: Boolean,
      default: false,
    },
    note: {
      type: String,
      default: '',
      maxlength: 5000,
    },
  },
  { timestamps: true },
);

studentLessonDataSchema.index({ student: 1, lesson: 1 }, { unique: true });

module.exports = mongoose.model('StudentLessonData', studentLessonDataSchema);
