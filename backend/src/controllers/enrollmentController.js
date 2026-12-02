const mongoose = require('mongoose');
const Enrollment = require('../models/Enrollment');
const Course = require('../models/Course');
const Lesson = require('../models/Lesson');
const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const { sendSuccess, sendError } = require('../utils/apiResponse');
const recordLearningActivity = require('../utils/recordLearningActivity');
const createNotification = require('../utils/createNotification');
const {
  buildStudentLessonView,
  calculateRequiredLessonProgress,
  getOrderedPublishedLessons,
  getRequiredPublishedLessons,
  getStudentVisiblePublishedLessons,
  isLessonUnlocked,
} = require('../utils/lessonAccess');

const verifyEnrollmentCompletion = async (enrollment) => {
  const courseId = enrollment.course?._id || enrollment.course;
  const [visibleLessons, lessons] = await Promise.all([
    getStudentVisiblePublishedLessons(courseId),
    getRequiredPublishedLessons(courseId),
  ]);

  if (!visibleLessons.length) return { valid: false, progress: 0 };

  const completedLessonIds = new Set(enrollment.completedLessons.map(String));
  if (lessons.some(({ _id }) => !completedLessonIds.has(String(_id)))) {
    return { valid: false, progress: 0 };
  }

  const quizLessonIds = (await Quiz.find({
    lesson: { $in: lessons.map(({ _id }) => _id) },
  }).select('lesson').lean()).map(({ lesson }) => lesson);

  if (quizLessonIds.length) {
    const passedLessonIds = new Set((await QuizAttempt.distinct('lesson', {
      student: enrollment.student,
      lesson: { $in: quizLessonIds },
      passed: true,
    })).map(String));

    if (quizLessonIds.some((lessonId) => !passedLessonIds.has(String(lessonId)))) {
      return { valid: false, progress: 0 };
    }
  }

  return { valid: true, progress: 100 };
};

const getEnrollments = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.user && req.user.role !== 'super_admin' && req.user.role !== 'admin') {
    filter.student = req.user._id;
  }

  const enrollments = await Enrollment.find(filter)
    .populate('student', 'name email')
    .populate('course', 'title slug status isPublished');

  return sendSuccess(res, 'Enrollments fetched successfully.', enrollments);
});

const getAdminEnrollments = asyncHandler(async (req, res) => {
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 10);
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = req.query.status || 'all';
  const courseId = req.query.courseId;

  if (req.query.search !== undefined && typeof req.query.search !== 'string') {
    return sendError(res, 'Search must be a single text value.', 400);
  }
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return sendError(res, 'Page must be positive and limit must be between 1 and 100.', 400);
  }
  if (!['all', 'active', 'completed', 'cancelled'].includes(status)) {
    return sendError(res, 'Status must be active, completed, cancelled, or all.', 400);
  }
  if (courseId !== undefined && !mongoose.isValidObjectId(courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }
  if (search.length > 100) {
    return sendError(res, 'Search must be 100 characters or fewer.', 400);
  }

  const filter = {};
  if (status !== 'all') filter.status = status;
  if (courseId) filter.course = courseId;
  if (search) {
    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escapedSearch, 'i');
    const [students, courses] = await Promise.all([
      User.find({ role: 'student', $or: [{ name: expression }, { email: expression }] }).select('_id').lean(),
      Course.find({ title: expression }).select('_id').lean(),
    ]);
    const matchingStudents = students.map(({ _id }) => _id);
    const matchingCourses = courses.map(({ _id }) => _id);
    filter.$or = [
      { student: { $in: matchingStudents } },
      { course: { $in: matchingCourses } },
    ];
  }

  const [enrollments, total] = await Promise.all([
    Enrollment.find(filter)
      .populate('student', 'name email isActive')
      .populate('course', 'title slug status')
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Enrollment.countDocuments(filter),
  ]);
  const enrollmentAnalytics = await Promise.all(enrollments.map(async (enrollment) => {
    if (!enrollment.course?._id) return { ...enrollment, progress: 0 };
    const [visibleLessons, requiredLessons] = await Promise.all([
      getStudentVisiblePublishedLessons(enrollment.course._id),
      getRequiredPublishedLessons(enrollment.course._id),
    ]);
    const progress = calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    );
    return {
      ...enrollment,
      progress: progress.progress,
      completedLessonCount: progress.completedLessonCount,
      requiredLessonCount: progress.requiredLessonCount,
    };
  }));

  return sendSuccess(res, 'Enrollments fetched successfully.', {
    data: enrollmentAnalytics,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
});

const getMyCourses = asyncHandler(async (req, res) => {
  const enrollments = await Enrollment.find({
    student: req.user._id,
    status: { $in: ['active', 'completed'] },
  })
    .populate({
      path: 'course',
      select: 'title slug description thumbnail status isPublished duration level price category instructor',
      populate: { path: 'instructor', select: 'name' },
    })
    .populate('currentLesson', 'title module')
    .populate('currentModule', 'title order')
    .sort({ createdAt: -1 });

  const courses = await Promise.all(enrollments.map(async (enrollment) => {
    const courseId = enrollment.course?._id;
    const lessons = courseId ? await getOrderedPublishedLessons(courseId) : [];
    const visibleLessons = courseId ? await getStudentVisiblePublishedLessons(courseId) : [];
    const requiredLessons = courseId ? await getRequiredPublishedLessons(courseId) : [];
    const lessonViews = await buildStudentLessonView(lessons, enrollment, req.user._id);
    const progressSummary = calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    );
    const completedLessonIds = new Set(enrollment.completedLessons.map(String));
    const savedLessonId = String(enrollment.currentLesson?._id || enrollment.currentLesson || '');
    const currentLesson = lessonViews.find((lesson) => (
      String(lesson._id) === savedLessonId && !lesson.isLocked
    )) || lessonViews.find((lesson) => (
      !lesson.isLocked && !completedLessonIds.has(String(lesson._id))
    )) || [...lessonViews].reverse().find((lesson) => !lesson.isLocked) || null;

    return {
      ...enrollment.toObject(),
      currentLesson: currentLesson
        ? { _id: currentLesson._id, title: currentLesson.title }
        : null,
      currentModule: currentLesson?.module
        ? {
            _id: currentLesson.module,
            title: currentLesson.moduleTitle,
            order: currentLesson.moduleOrder,
          }
        : null,
      ...progressSummary,
      lastActivityAt: enrollment.lastActivityAt || null,
    };
  }));

  return sendSuccess(res, 'My enrolled courses fetched successfully.', courses);
});

const getEnrollmentById = asyncHandler(async (req, res) => {
  const enrollment = await Enrollment.findById(req.params.id).populate('student', 'name email').populate('course');

  if (!enrollment) {
    return sendError(res, 'Enrollment not found.', 404);
  }

  if (req.user.role !== 'admin' && req.user.role !== 'super_admin' && enrollment.student._id.toString() !== req.user._id.toString()) {
    return sendError(res, 'Forbidden.', 403);
  }

  return sendSuccess(res, 'Enrollment fetched successfully.', enrollment);
});

const enrollInCourse = asyncHandler(async (req, res) => {
  const { courseId } = req.body;

  if (!mongoose.isValidObjectId(courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const course = await Course.findById(courseId);
  if (!course) {
    return sendError(res, 'Course not found.', 404);
  }

  if (course.status === 'coming_soon' || course.status !== 'published' || !course.isPublished) {
    return sendError(res, 'This course is not available for enrollment.', 403);
  }

  const existing = await Enrollment.findOne({ student: req.user._id, course: courseId });
  if (existing) {
    return sendError(res, 'You are already enrolled in this course.', 409);
  }

  let enrollment;
  try {
    enrollment = await Enrollment.create({
      student: req.user._id,
      course: courseId,
      status: 'active',
      progress: 0,
      completedLessons: [],
      lastActivityAt: new Date(),
    });
  } catch (error) {
    if (error.code === 11000) {
      return sendError(res, 'You are already enrolled in this course.', 409);
    }
    throw error;
  }

  const lessons = await getOrderedPublishedLessons(courseId);
  const firstAvailableLesson = (await buildStudentLessonView(lessons, enrollment, req.user._id))
    .find((lesson) => !lesson.isLocked);
  if (firstAvailableLesson) {
    enrollment.currentLesson = firstAvailableLesson._id;
    enrollment.currentModule = firstAvailableLesson.module || null;
    await enrollment.save();
  }
  await recordLearningActivity(enrollment, 'enrolled', firstAvailableLesson?._id || null);
  await createNotification({
    recipient: req.user._id,
    type: 'enrollment_confirmed',
    title: 'Enrollment confirmed',
    message: `You are now enrolled in ${course.title}.`,
    link: `/academy/${courseId}`,
  });

  return sendSuccess(res, 'Enrollment created successfully.', enrollment, 201);
});

const updateEnrollment = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return sendError(res, 'Invalid enrollment id.', 400);
  }

  const fields = Object.keys(req.body || {});
  if (fields.length !== 1 || fields[0] !== 'status') {
    return sendError(res, 'Only the enrollment status can be updated here.', 400);
  }
  if (!['active', 'completed', 'cancelled'].includes(req.body.status)) {
    return sendError(res, 'Status must be active, completed, or cancelled.', 400);
  }

  const enrollment = await Enrollment.findById(req.params.id);
  if (!enrollment) {
    return sendError(res, 'Enrollment not found.', 404);
  }

  if (req.body.status === 'completed') {
    const completion = await verifyEnrollmentCompletion(enrollment);
    if (!completion.valid) {
      return sendError(res, 'The student has not completed every published lesson and required quiz.', 409);
    }
  }

  enrollment.status = req.body.status;
  enrollment.progress = req.body.status === 'completed' ? 100 : enrollment.progress;
  enrollment.completedAt = req.body.status === 'completed' ? (enrollment.completedAt || new Date()) : null;
  await enrollment.save();
  return sendSuccess(res, 'Enrollment updated successfully.', enrollment);
});

const updateAdminEnrollmentStatus = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return sendError(res, 'Invalid enrollment id.', 400);
  }
  if (typeof req.body?.status !== 'string' || !['active', 'completed', 'cancelled'].includes(req.body.status)) {
    return sendError(res, 'Status must be active, completed, or cancelled.', 400);
  }

  const enrollment = await Enrollment.findById(req.params.id);
  if (!enrollment) {
    return sendError(res, 'Enrollment not found.', 404);
  }

  if (req.body.status === 'completed') {
    const completion = await verifyEnrollmentCompletion(enrollment);
    if (!completion.valid) {
      return sendError(res, 'The student has not completed every published lesson and required quiz.', 409);
    }
  }

  enrollment.status = req.body.status;
  enrollment.progress = req.body.status === 'completed' ? 100 : enrollment.progress;
  enrollment.completedAt = req.body.status === 'completed' ? (enrollment.completedAt || new Date()) : null;
  await enrollment.save();

  return sendSuccess(res, 'Enrollment status updated successfully.', enrollment);
});

const updateEnrollmentProgress = asyncHandler(async (req, res) => {
  const enrollment = await Enrollment.findById(req.params.id).populate('course');
  if (!enrollment) {
    return sendError(res, 'Enrollment not found.', 404);
  }

  if (req.user.role !== 'admin' && req.user.role !== 'super_admin' && enrollment.student.toString() !== req.user._id.toString()) {
    return sendError(res, 'Forbidden.', 403);
  }

  const { completedLessons } = req.body;
  let startedLessonId = null;
  if (
    req.user.role === 'student'
    && Object.prototype.hasOwnProperty.call(req.body || {}, 'completedLessons')
  ) {
    return sendError(res, 'Complete lessons through the lesson learning flow.', 403);
  }

  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'currentLesson')) {
    if (req.user.role !== 'student') {
      return sendError(res, 'Only students can update their current learning position.', 403);
    }
    if (!mongoose.isValidObjectId(req.body.currentLesson)) {
      return sendError(res, 'Invalid current lesson id.', 400);
    }

    const lesson = await Lesson.findOne({
      _id: req.body.currentLesson,
      course: enrollment.course._id,
      isPublished: true,
    });
    if (!lesson) {
      return sendError(res, 'Current lesson must be published and belong to this course.', 400);
    }
    if (!(await isLessonUnlocked(lesson, enrollment))) {
      return sendError(res, 'Complete the previous lesson before continuing from this lesson.', 403);
    }

    enrollment.currentLesson = lesson._id;
    enrollment.currentModule = lesson.module || null;
    enrollment.lastActivityAt = new Date();
    startedLessonId = lesson._id;
  }

  if (Array.isArray(completedLessons)) {
    const uniqueLessonIds = [...new Set(completedLessons.map((id) => id.toString()))];
    if (uniqueLessonIds.some((id) => !mongoose.isValidObjectId(id))) {
      return sendError(res, 'completedLessons must contain valid lesson ids.', 400);
    }
    const visibleLessons = await getStudentVisiblePublishedLessons(enrollment.course._id);
    const visibleLessonIds = new Set(visibleLessons.map((lesson) => String(lesson._id)));
    const matchingLessons = uniqueLessonIds.filter((id) => visibleLessonIds.has(id));
    if (matchingLessons.length !== uniqueLessonIds.length) {
      return sendError(res, 'All completed lessons must belong to this course and be published.', 400);
    }
    enrollment.completedLessons = uniqueLessonIds;
  }

  const [visibleLessons, requiredLessons] = await Promise.all([
    getStudentVisiblePublishedLessons(enrollment.course._id),
    getRequiredPublishedLessons(enrollment.course._id),
  ]);
  const requiredLessonIds = new Set(requiredLessons.map((lesson) => String(lesson._id)));
  const completedRequiredCount = enrollment.completedLessons.filter((lessonId) => (
    requiredLessonIds.has(String(lessonId))
  )).length;
  const completionRate = requiredLessons.length
    ? (completedRequiredCount / requiredLessons.length) * 100
    : visibleLessons.length
      ? 100
      : 0;
  enrollment.progress = Math.min(100, Math.round(completionRate));

  if (enrollment.progress >= 100) {
    const completion = await verifyEnrollmentCompletion(enrollment);
    if (completion.valid) {
      enrollment.status = 'completed';
    } else {
      enrollment.progress = Math.min(99, enrollment.progress);
      enrollment.status = 'active';
    }
  } else {
    enrollment.status = 'active';
  }

  if (enrollment.status === 'completed') {
    enrollment.completedAt = new Date();
  } else {
    enrollment.completedAt = null;
  }

  await enrollment.save();
  if (startedLessonId) {
    await recordLearningActivity(enrollment, 'lesson_started', startedLessonId);
  }
  return sendSuccess(res, 'Enrollment progress updated successfully.', enrollment);
});

const deleteEnrollment = asyncHandler(async (req, res) => {
  const enrollment = await Enrollment.findById(req.params.id);
  if (!enrollment) {
    return sendError(res, 'Enrollment not found.', 404);
  }

  if (req.user.role !== 'admin' && req.user.role !== 'super_admin' && enrollment.student.toString() !== req.user._id.toString()) {
    return sendError(res, 'Forbidden.', 403);
  }

  await enrollment.deleteOne();
  return sendSuccess(res, 'Enrollment deleted successfully.');
});

module.exports = {
  getEnrollments,
  getAdminEnrollments,
  getMyCourses,
  getEnrollmentById,
  enrollInCourse,
  updateEnrollment,
  updateAdminEnrollmentStatus,
  updateEnrollmentProgress,
  deleteEnrollment,
};
