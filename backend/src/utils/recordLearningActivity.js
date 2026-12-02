const LearningActivity = require('../models/LearningActivity');

const recordLearningActivity = (enrollment, activityType, lessonId = null) => (
  LearningActivity.create({
    student: enrollment.student?._id || enrollment.student,
    enrollment: enrollment._id,
    course: enrollment.course?._id || enrollment.course,
    lesson: lessonId,
    activityType,
  })
);

module.exports = recordLearningActivity;
