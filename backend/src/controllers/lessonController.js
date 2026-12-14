const mongoose = require('mongoose');
const Lesson = require('../models/Lesson');
const Course = require('../models/Course');
const CourseModule = require('../models/CourseModule');
const Enrollment = require('../models/Enrollment');
const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const asyncHandler = require('../utils/asyncHandler');
const { sendSuccess, sendError } = require('../utils/apiResponse');
const {
  isLessonUnlocked,
  refreshActiveEnrollmentProgress,
} = require('../utils/lessonAccess');
const supportedCodeLanguages = new Set([
  'javascript',
  'typescript',
  'python',
  'html',
  'css',
  'json',
  'bash',
  'text',
]);

const validateLessonContent = (lesson, shouldPublish) => {
  if (typeof lesson.title !== 'string' || !lesson.title.trim() || lesson.title.trim().length > 180) {
    return 'Lesson title is required and must be 180 characters or fewer.';
  }
  if (lesson.order !== undefined && (!Number.isInteger(Number(lesson.order)) || Number(lesson.order) < 1)) {
    return 'Lesson position must be a positive whole number.';
  }
  if (
    lesson.estimatedMinutes !== undefined
    && (!Number.isInteger(Number(lesson.estimatedMinutes))
      || Number(lesson.estimatedMinutes) < 1
      || Number(lesson.estimatedMinutes) > 1440)
  ) {
    return 'Estimated study time must be a whole number between 1 and 1440 minutes.';
  }
  if (lesson.codeLanguage !== undefined && !supportedCodeLanguages.has(lesson.codeLanguage)) {
    return 'Choose a supported code language.';
  }
  if (shouldPublish && ![lesson.englishContent, lesson.content, lesson.introduction].some(
    (content) => typeof content === 'string' && content.trim(),
  )) {
    return 'Add lesson content or an introduction before publishing.';
  }
  return null;
};

const getLessons = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.courseId) {
    filter.course = req.query.courseId;
  }

  const lessons = await Lesson.find(filter).sort({ course: 1, order: 1 });
  return sendSuccess(res, 'Lessons fetched successfully.', lessons);
});

const getLessonById = asyncHandler(async (req, res) => {
  const lesson = await Lesson.findById(req.params.id).populate('course');
  if (!lesson) {
    return sendError(res, 'Lesson not found.', 404);
  }

  if (req.user.role === 'student') {
    if (!lesson.isPublished) {
      return sendError(res, 'Lesson not found.', 404);
    }

    const courseId = lesson.course?._id;
    if (!courseId) {
      return sendError(res, 'Course not found.', 404);
    }

    const enrollment = await Enrollment.findOne({
      student: req.user._id,
      course: courseId,
      status: { $in: ['active', 'completed'] },
    });
    if (!enrollment) {
      return sendError(res, 'You are not enrolled in this course.', 403);
    }
    if (!(await isLessonUnlocked(lesson, enrollment))) {
      return sendError(res, 'Complete the previous lesson before accessing this lesson.', 403);
    }
  }

  if (req.user.role === 'student') {
    const lessonData = lesson.toObject();
    delete lessonData.pdfPath;
    delete lessonData.pdfStorageId;
    lessonData.pdfUrl = lesson.pdfStorageId ? `/uploads/pdf/${lesson.pdfStorageId}` : '';
    return sendSuccess(res, 'Lesson fetched successfully.', lessonData);
  }

  return sendSuccess(res, 'Lesson fetched successfully.', lesson);
});

const createLesson = asyncHandler(async (req, res) => {
  const courseId = req.params.courseId || req.body.course;
  const {
    title,
    module,
    description,
    content,
    englishContent,
    introduction,
    stepByStep,
    practicalExamples,
    commonMistakes,
    expectedOutput,
    importantPoints,
    estimatedMinutes,
    oromoSummary,
    codeExamples,
    codeLanguage,
    codeLineExplanations,
    exercises,
    videoUrl,
    resources,
    order,
    isPublished,
    isRequired,
    pdfName,
    pdfPath,
    pdfStorageId,
    pdfMimeType,
    pdfSize,
    learningObjectives,
    quizPassingScore,
  } = req.body;

  if (!mongoose.isValidObjectId(courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }
  if (isPublished !== undefined && typeof isPublished !== 'boolean') {
    return sendError(res, 'Lesson publication status must be a boolean.', 400);
  }
  if (isRequired !== undefined && typeof isRequired !== 'boolean') {
    return sendError(res, 'Lesson requirement status must be a boolean.', 400);
  }
  const shouldPublish = isPublished !== undefined ? isPublished : true;
  const validationError = validateLessonContent(req.body, shouldPublish);
  if (validationError) {
    return sendError(res, validationError, 400);
  }

  const courseExists = await Course.findById(courseId);
  if (!courseExists) {
    return sendError(res, 'Course not found.', 404);
  }
  if (module) {
    if (!mongoose.isValidObjectId(module)) {
      return sendError(res, 'Invalid module id.', 400);
    }
    const moduleExists = await CourseModule.exists({ _id: module, course: courseId });
    if (!moduleExists) {
      return sendError(res, 'Module not found in this course.', 400);
    }
  }

  const lesson = await Lesson.create({
    course: courseId,
    module: module || null,
    title,
    description,
    content,
    englishContent,
    introduction,
    stepByStep,
    practicalExamples,
    commonMistakes,
    expectedOutput,
    importantPoints,
    estimatedMinutes,
    oromoSummary,
    codeExamples,
    codeLanguage,
    codeLineExplanations,
    exercises,
    videoUrl,
    resources,
    order,
    isPublished: isPublished !== undefined ? isPublished : true,
    isRequired: isRequired !== undefined ? isRequired : true,
    pdfName,
    pdfPath,
    pdfStorageId,
    pdfMimeType,
    pdfSize,
    learningObjectives,
    quizPassingScore,
  });

  courseExists.lessonsCount = await Lesson.countDocuments({ course: courseId });
  await courseExists.save();
  if (lesson.isPublished) {
    await refreshActiveEnrollmentProgress(courseId);
  }

  return sendSuccess(res, 'Lesson created successfully.', lesson, 201);
});

const updateLesson = asyncHandler(async (req, res) => {
  const lesson = await Lesson.findById(req.params.id);
  if (!lesson) {
    return sendError(res, 'Lesson not found.', 404);
  }

  const allowedFields = [
    'title',
    'module',
    'description',
    'content',
    'englishContent',
    'introduction',
    'stepByStep',
    'practicalExamples',
    'commonMistakes',
    'expectedOutput',
    'importantPoints',
    'estimatedMinutes',
    'oromoSummary',
    'codeExamples',
    'codeLanguage',
    'codeLineExplanations',
    'exercises',
    'videoUrl',
    'resources',
    'order',
    'isPublished',
    'isRequired',
    'pdfName',
    'pdfPath',
    'pdfStorageId',
    'pdfMimeType',
    'pdfSize',
    'learningObjectives',
    'quizPassingScore',
  ];

  if (req.body.isPublished !== undefined && typeof req.body.isPublished !== 'boolean') {
    return sendError(res, 'Lesson publication status must be a boolean.', 400);
  }
  if (req.body.isRequired !== undefined && typeof req.body.isRequired !== 'boolean') {
    return sendError(res, 'Lesson requirement status must be a boolean.', 400);
  }
  if (req.body.module && !mongoose.isValidObjectId(req.body.module)) {
    return sendError(res, 'Invalid module id.', 400);
  }
  const validationError = validateLessonContent(
    { ...lesson.toObject(), ...req.body },
    req.body.isPublished !== undefined ? req.body.isPublished : lesson.isPublished,
  );
  if (validationError) {
    return sendError(res, validationError, 400);
  }

  if (req.body.module !== undefined && req.body.module !== null && req.body.module !== '') {
    const moduleExists = await CourseModule.exists({ _id: req.body.module, course: lesson.course });
    if (!moduleExists) {
      return sendError(res, 'Module not found in this course.', 400);
    }
  }

  const progressRulesChanged = (
    req.body.isPublished !== undefined && req.body.isPublished !== lesson.isPublished
  ) || (
    req.body.isRequired !== undefined && req.body.isRequired !== lesson.isRequired
  );

  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) {
      lesson[field] = field === 'module' && !req.body[field] ? null : req.body[field];
    }
  });

  await lesson.save();

  const course = await Course.findById(lesson.course);
  if (course) {
    course.lessonsCount = await Lesson.countDocuments({ course: lesson.course });
    await course.save();
  }
  if (progressRulesChanged) {
    await refreshActiveEnrollmentProgress(lesson.course);
  }

  return sendSuccess(res, 'Lesson updated successfully.', lesson);
});

const deleteLesson = asyncHandler(async (req, res) => {
  const lesson = await Lesson.findById(req.params.id);
  if (!lesson) {
    return sendError(res, 'Lesson not found.', 404);
  }

  const [hasAttempts, hasCompletionRecords] = await Promise.all([
    QuizAttempt.exists({ lesson: lesson._id }),
    Enrollment.exists({ completedLessons: lesson._id }),
  ]);
  if (hasAttempts || hasCompletionRecords) {
    return sendError(res, 'This lesson has student progress or quiz attempts. Unpublish it instead to preserve learning records.', 409);
  }

  const courseId = lesson.course;
  await Quiz.deleteOne({ lesson: lesson._id });
  await lesson.deleteOne();

  const course = await Course.findById(courseId);
  if (course) {
    course.lessonsCount = await Lesson.countDocuments({ course: courseId });
    await course.save();
  }

  await refreshActiveEnrollmentProgress(courseId);

  return sendSuccess(res, 'Lesson deleted successfully.');
});

module.exports = { getLessons, getLessonById, createLesson, updateLesson, deleteLesson };
