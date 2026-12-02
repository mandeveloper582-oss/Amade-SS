const mongoose = require('mongoose');

const learningActivitySchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    enrollment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Enrollment',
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
      default: null,
    },
    activityType: {
      type: String,
      enum: [
        'enrolled',
        'lesson_started',
        'lesson_completed',
        'quiz_submitted',
        'bookmark_added',
        'bookmark_removed',
        'note_saved',
        'course_completed',
      ],
      required: true,
    },
  },
  { timestamps: true },
);

learningActivitySchema.index({ student: 1, createdAt: -1 });
learningActivitySchema.index({ enrollment: 1, createdAt: -1 });

module.exports = mongoose.model('LearningActivity', learningActivitySchema);
