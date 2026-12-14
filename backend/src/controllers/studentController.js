const mongoose = require('mongoose');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const Lesson = require('../models/Lesson');
const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const StudentLessonData = require('../models/StudentLessonData');
const LearningActivity = require('../models/LearningActivity');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const { sendSuccess, sendError } = require('../utils/apiResponse');
const recordLearningActivity = require('../utils/recordLearningActivity');
const {
  buildStudentLessonView,
  calculateRequiredLessonProgress,
  getOrderedPublishedLessons,
  getRequiredPublishedLessons,
  getStudentVisiblePublishedLessons,
  isLessonUnlocked,
} = require('../utils/lessonAccess');

const getAccessibleLessonForStudent = async (studentId, lessonId) => {
  if (!mongoose.isValidObjectId(lessonId)) {
    return { error: 'Invalid lesson id.', statusCode: 400 };
  }

  const lesson = await Lesson.findById(lessonId);
  if (!lesson || !lesson.isPublished) {
    return { error: 'Lesson not found.', statusCode: 404 };
  }

  const enrollment = await Enrollment.findOne({
    student: studentId,
    course: lesson.course,
    status: { $in: ['active', 'completed'] },
  });
  if (!enrollment) {
    return { error: 'You are not enrolled in this course.', statusCode: 403 };
  }
  if (!(await isLessonUnlocked(lesson, enrollment))) {
    return { error: 'Complete the previous lesson before accessing this lesson.', statusCode: 403 };
  }

  return { lesson, enrollment };
};

const getProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('-password');

  if (!user) {
    return sendError(res, 'User not found.', 404);
  }

  return sendSuccess(res, 'Profile fetched successfully.', user);
});

const updateProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);

  if (!user) {
    return sendError(res, 'User not found.', 404);
  }

  const allowedFields = ['name', 'phone', 'avatar'];
  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) {
      user[field] = req.body[field];
    }
  });

  await user.save();
  return sendSuccess(res, 'Profile updated successfully.', {
    _id: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    avatar: user.avatar,
    role: user.role,
  });
});

const getAvailableCourses = asyncHandler(async (req, res) => {
  const courses = await Course.find({ status: 'published', isPublished: true }).sort({ createdAt: -1 });
  return sendSuccess(res, 'Available courses fetched successfully.', courses);
});

const getMyCourses = asyncHandler(async (req, res) => {
  const courses = await Enrollment.find({
    student: req.user._id,
    status: { $in: ['active', 'completed'] },
  })
    .populate('course', 'title description thumbnail slug status duration level price')
    .sort({ createdAt: -1 });

  return sendSuccess(res, 'Enrolled courses fetched successfully.', courses);
});

const getCourseLessons = asyncHandler(async (req, res) => {
  const courseId = req.params.courseId;
  if (!mongoose.isValidObjectId(courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const enrollment = await Enrollment.findOne({
    student: req.user._id,
    course: courseId,
    status: { $in: ['active', 'completed'] },
  });

  if (!enrollment) {
    return sendError(res, 'Access denied. You are not enrolled in this course.', 403);
  }

  const lessons = await getOrderedPublishedLessons(courseId);
  const enrichedLessons = await buildStudentLessonView(lessons, enrollment, req.user._id);

  return sendSuccess(res, 'Course lessons fetched successfully.', enrichedLessons);
});

const getProgress = asyncHandler(async (req, res) => {
  const enrollments = await Enrollment.find({
    student: req.user._id,
    status: { $in: ['active', 'completed'] },
  })
    .populate('course', 'title slug thumbnail status')
    .populate({ path: 'completedLessons', match: { isPublished: true }, select: '_id' })
    .sort({ createdAt: -1 });

  const data = await Promise.all(enrollments.map(async (enrollment) => {
    const [requiredLessons, visibleLessons] = await Promise.all([
      getRequiredPublishedLessons(enrollment.course._id),
      getStudentVisiblePublishedLessons(enrollment.course._id),
    ]);
    const progressSummary = calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    );
    return {
      enrollmentId: enrollment._id,
      course: enrollment.course,
      progress: progressSummary.progress,
      status: enrollment.status,
      completedLessons: progressSummary.completedLessonCount,
      totalLessons: progressSummary.requiredLessonCount,
      completedAt: enrollment.completedAt,
    };
  }));

  return sendSuccess(res, 'Student progress fetched successfully.', data);
});

const getLearningHistory = asyncHandler(async (req, res) => {
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 20);
  if (
    !Number.isInteger(page)
    || page < 1
    || !Number.isInteger(limit)
    || limit < 1
    || limit > 50
  ) {
    return sendError(res, 'Page must be positive and limit must be between 1 and 50.', 400);
  }
  if (req.query.courseId && !mongoose.isValidObjectId(req.query.courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const filter = { student: req.user._id };
  if (req.query.courseId) {
    filter.course = req.query.courseId;
  }

  const [activities, total] = await Promise.all([
    LearningActivity.find(filter)
      .populate('course', 'title')
      .populate('lesson', 'title')
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    LearningActivity.countDocuments(filter),
  ]);

  return sendSuccess(res, 'Learning history fetched successfully.', {
    activities,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
});

const updateLessonBookmark = asyncHandler(async (req, res) => {
  const access = await getAccessibleLessonForStudent(req.user._id, req.params.lessonId);
  if (access.error) {
    return sendError(res, access.error, access.statusCode);
  }
  if (typeof req.body?.isBookmarked !== 'boolean') {
    return sendError(res, 'isBookmarked must be a boolean.', 400);
  }

  const { lesson, enrollment } = access;
  const filter = { student: req.user._id, lesson: lesson._id };
  let personalData;
  if (req.body.isBookmarked) {
    personalData = await StudentLessonData.findOneAndUpdate(
      filter,
      {
        $set: { course: lesson.course, isBookmarked: true },
        $setOnInsert: { student: req.user._id, lesson: lesson._id },
      },
      { new: true, upsert: true, runValidators: true },
    );
  } else {
    personalData = await StudentLessonData.findOneAndUpdate(
      filter,
      { $set: { isBookmarked: false } },
      { new: true },
    );
    if (personalData && !personalData.note) {
      await personalData.deleteOne();
    }
  }

  enrollment.lastActivityAt = new Date();
  await enrollment.save();
  await recordLearningActivity(
    enrollment,
    req.body.isBookmarked ? 'bookmark_added' : 'bookmark_removed',
    lesson._id,
  );

  return sendSuccess(res, 'Lesson bookmark updated.', {
    lessonId: lesson._id,
    isBookmarked: req.body.isBookmarked,
    lastActivityAt: enrollment.lastActivityAt,
  });
});

const updateLessonNote = asyncHandler(async (req, res) => {
  const access = await getAccessibleLessonForStudent(req.user._id, req.params.lessonId);
  if (access.error) {
    return sendError(res, access.error, access.statusCode);
  }
  if (typeof req.body?.note !== 'string' || req.body.note.length > 5000) {
    return sendError(res, 'Lesson note must be text with a maximum of 5000 characters.', 400);
  }

  const { lesson, enrollment } = access;
  const note = req.body.note.trim();
  const filter = { student: req.user._id, lesson: lesson._id };
  let personalData;
  if (note) {
    personalData = await StudentLessonData.findOneAndUpdate(
      filter,
      {
        $set: { course: lesson.course, note },
        $setOnInsert: { student: req.user._id, lesson: lesson._id },
      },
      { new: true, upsert: true, runValidators: true },
    );
  } else {
    personalData = await StudentLessonData.findOne(filter);
    if (personalData) {
      personalData.note = '';
      if (personalData.isBookmarked) {
        await personalData.save();
      } else {
        await personalData.deleteOne();
      }
    }
  }

  enrollment.lastActivityAt = new Date();
  await enrollment.save();
  await recordLearningActivity(enrollment, 'note_saved', lesson._id);

  return sendSuccess(res, 'Personal lesson note saved.', {
    lessonId: lesson._id,
    note: personalData && note ? personalData.note : '',
    lastActivityAt: enrollment.lastActivityAt,
  });
});

const markLessonComplete = asyncHandler(async (req, res) => {
  const { lessonId } = req.params;
  if (!mongoose.isValidObjectId(lessonId)) {
    return sendError(res, 'Invalid lesson id.', 400);
  }

  const lesson = await Lesson.findById(lessonId);

  if (!lesson) {
    return sendError(res, 'Lesson not found.', 404);
  }
  if (!lesson.isPublished) {
    return sendError(res, 'This lesson is not available.', 403);
  }

  const enrollment = await Enrollment.findOne({
    student: req.user._id,
    course: lesson.course,
    status: { $in: ['active', 'completed'] },
  });
  if (!enrollment) {
    return sendError(res, 'You are not enrolled in this course.', 403);
  }
  const wasCompleted = enrollment.status === 'completed';
  if (!(await isLessonUnlocked(lesson, enrollment))) {
    return sendError(res, 'Complete the previous lesson before accessing this lesson.', 403);
  }

  const quiz = await Quiz.findOne({ lesson: lessonId });
  if (quiz) {
    const passedAttempt = await QuizAttempt.exists({
      lesson: lessonId,
      student: req.user._id,
      passed: true,
    });
    if (!passedAttempt) {
      return sendError(res, 'You must pass the lesson quiz before marking this lesson complete.', 403);
    }
  }

  const completed = new Set(enrollment.completedLessons.map((id) => id.toString()));
  const wasLessonCompleted = completed.has(lessonId);
  completed.add(lessonId);
  enrollment.completedLessons = Array.from(completed);

  const [publishedLessons, visibleLessons, requiredLessons] = await Promise.all([
    getOrderedPublishedLessons(lesson.course),
    getStudentVisiblePublishedLessons(lesson.course),
    getRequiredPublishedLessons(lesson.course),
  ]);
  const progressSummary = calculateRequiredLessonProgress(
    visibleLessons,
    requiredLessons,
    enrollment.completedLessons,
  );
  enrollment.progress = progressSummary.progress;
  const requiredLessonIds = new Set(requiredLessons.map(({ _id }) => String(_id)));
  let nextLesson = null;
  for (const candidate of publishedLessons) {
    if (completed.has(String(candidate._id))) continue;
    if (await isLessonUnlocked(candidate, enrollment)) {
      nextLesson = candidate;
      break;
    }
  }
  const currentLesson = nextLesson || lesson;
  enrollment.currentLesson = currentLesson._id;
  enrollment.currentModule = currentLesson.module || null;
  enrollment.lastActivityAt = new Date();

  if (visibleLessons.length && enrollment.progress >= 100) {
    const courseQuizLessonIds = (await Quiz.find({
      lesson: { $in: Array.from(requiredLessonIds) },
    }).select('lesson').lean()).map(({ lesson }) => lesson);

    let allQuizzesPassed = true;
    if (courseQuizLessonIds.length) {
      const passedLessonIds = new Set((await QuizAttempt.distinct('lesson', {
        student: req.user._id,
        lesson: { $in: courseQuizLessonIds },
        passed: true,
      })).map(String));
      allQuizzesPassed = courseQuizLessonIds.every((quizLessonId) => (
        passedLessonIds.has(String(quizLessonId))
      ));
    }

    enrollment.status = allQuizzesPassed ? 'completed' : 'active';
  } else {
    enrollment.status = 'active';
  }

  if (enrollment.status === 'completed') {
    enrollment.completedAt = new Date();
  } else {
    enrollment.completedAt = null;
  }

  await enrollment.save();
  if (!wasLessonCompleted) {
    await recordLearningActivity(enrollment, 'lesson_completed', lesson._id);
  }
  if (!wasCompleted && enrollment.status === 'completed') {
    await recordLearningActivity(enrollment, 'course_completed', lesson._id);
  }
  return sendSuccess(res, 'Lesson marked as completed.', enrollment);
});

const getDashboard = asyncHandler(async (req, res) => {
  const [allEnrollments, recentEnrollments] = await Promise.all([
    Enrollment.find({ student: req.user._id, status: { $in: ['active', 'completed'] } }).select('status course completedLessons').lean(),
    Enrollment.find({ student: req.user._id, status: { $in: ['active', 'completed'] } })
      .populate('course', 'title slug thumbnail instructor')
      .sort({ createdAt: -1 })
      .limit(5)
      .lean(),
  ]);
  const totalEnrollments = allEnrollments.length;
  const totalCompleted = allEnrollments.filter((enrollment) => enrollment.status === 'completed').length;
  const totalInProgress = allEnrollments.filter((enrollment) => enrollment.status === 'active').length;
  const calculatedProgress = await Promise.all(allEnrollments.map(async (enrollment) => {
    const [visibleLessons, requiredLessons] = await Promise.all([
      getStudentVisiblePublishedLessons(enrollment.course),
      getRequiredPublishedLessons(enrollment.course),
    ]);
    return calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    ).progress;
  }));
  const progressByEnrollmentId = new Map(allEnrollments.map((enrollment, index) => (
    [String(enrollment._id), calculatedProgress[index]]
  )));
  const recentCoursesWithProgress = recentEnrollments.map((enrollment) => ({
    ...enrollment,
    progress: progressByEnrollmentId.get(String(enrollment._id)) ?? 0,
  }));
  const overallProgress = totalEnrollments
    ? Math.round(calculatedProgress.reduce((total, progress) => total + progress, 0) / totalEnrollments)
    : 0;

  return sendSuccess(res, 'Student dashboard data fetched successfully.', {
    totalEnrollments,
    totalCompleted,
    totalInProgress,
    overallProgress,
    recentEnrollments: recentCoursesWithProgress,
  });
});

const getAdminStudents = asyncHandler(async (req, res) => {
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 10);
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = req.query.status || 'all';

  if (req.query.search !== undefined && typeof req.query.search !== 'string') {
    return sendError(res, 'Search must be a single text value.', 400);
  }

  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return sendError(res, 'Page must be positive and limit must be between 1 and 100.', 400);
  }

  if (status !== 'all' && status !== 'active' && status !== 'inactive') {
    return sendError(res, 'Status must be active, inactive, or all.', 400);
  }

  const filter = { role: 'student' };
  if (status === 'active') filter.isActive = true;
  if (status === 'inactive') filter.isActive = false;
  if (search) {
    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const searchExpression = new RegExp(escapedSearch, 'i');
    filter.$or = [{ name: searchExpression }, { email: searchExpression }];
  }

  const [students, total] = await Promise.all([
    User.find(filter)
      .select('name email phone avatar role isActive createdAt')
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);
  const studentIds = students.map((student) => student._id);
  const enrollmentCounts = studentIds.length
    ? await Enrollment.aggregate([
      { $match: { student: { $in: studentIds } } },
      { $group: { _id: '$student', count: { $sum: 1 } } },
    ])
    : [];
  const countsByStudent = new Map(enrollmentCounts.map(({ _id, count }) => [_id.toString(), count]));

  return sendSuccess(res, 'Students fetched successfully.', {
    data: students.map((student) => ({
      ...student,
      enrollmentCount: countsByStudent.get(student._id.toString()) || 0,
    })),
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  });
});

const getAdminStudentById = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return sendError(res, 'Invalid student id.', 400);
  }

  const student = await User.findOne({ _id: req.params.id, role: 'student' })
    .select('name email phone avatar role isActive createdAt')
    .lean();

  if (!student) {
    return sendError(res, 'Student not found.', 404);
  }

  const enrollments = await Enrollment.find({ student: student._id })
    .populate('course', 'title slug status thumbnail')
    .sort({ createdAt: -1 })
    .lean();
  const quizAttempts = await QuizAttempt.find({ student: student._id })
    .populate('lesson', 'title')
    .populate('course', 'title')
    .select('lesson course score points maxScore passed createdAt')
    .sort({ createdAt: -1 })
    .lean();
  const enrollmentAnalytics = await Promise.all(enrollments.map(async (enrollment) => {
    if (!enrollment.course?._id) return enrollment;
    const [visibleLessons, requiredLessons] = await Promise.all([
      getStudentVisiblePublishedLessons(enrollment.course._id),
      getRequiredPublishedLessons(enrollment.course._id),
    ]);
    const progress = calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    );
    return { ...enrollment, ...progress };
  }));

  return sendSuccess(res, 'Student details fetched successfully.', {
    ...student,
    enrollments: enrollmentAnalytics,
    quizAttempts,
  });
});

const updateAdminStudentStatus = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return sendError(res, 'Invalid student id.', 400);
  }

  if (typeof req.body?.isActive !== 'boolean') {
    return sendError(res, 'isActive must be a boolean.', 400);
  }

  const student = await User.findOneAndUpdate(
    { _id: req.params.id, role: 'student' },
    { $set: { isActive: req.body.isActive } },
    { new: true, runValidators: true },
  ).select('name email phone avatar role isActive createdAt');

  if (!student) {
    return sendError(res, 'Student not found.', 404);
  }

  return sendSuccess(res, 'Student status updated successfully.', student);
});

module.exports = {
  getProfile,
  updateProfile,
  getAvailableCourses,
  getMyCourses,
  getCourseLessons,
  getProgress,
  getLearningHistory,
  updateLessonBookmark,
  updateLessonNote,
  markLessonComplete,
  getDashboard,
  getAdminStudents,
  getAdminStudentById,
  updateAdminStudentStatus,
};
