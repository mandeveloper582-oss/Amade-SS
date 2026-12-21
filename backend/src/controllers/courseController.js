const mongoose = require('mongoose');
const Course = require('../models/Course');
const Lesson = require('../models/Lesson');
const Enrollment = require('../models/Enrollment');
const CourseModule = require('../models/CourseModule');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const { sendSuccess, sendError } = require('../utils/apiResponse');
const slugify = require('../utils/slugify');
const createNotification = require('../utils/createNotification');
const {
  buildStudentLessonView,
  calculateRequiredLessonProgress,
  getOrderedPublishedLessons,
  getRequiredPublishedLessons,
  getStudentVisiblePublishedLessons,
} = require('../utils/lessonAccess');

const validatePublishableCourse = (course) => {
  const requiredTextFields = [
    ['title', course.title],
    ['description', course.description],
    ['category', course.category],
    ['level', course.level],
    ['duration', course.duration],
  ];
  const missingField = requiredTextFields.find(([, value]) => typeof value !== 'string' || !value.trim());
  if (missingField) {
    return `Add a course ${missingField[0]} before publishing.`;
  }
  if (!Array.isArray(course.learningObjectives) || !course.learningObjectives.some(
    (objective) => typeof objective === 'string' && objective.trim(),
  )) {
    return 'Add at least one learning objective before publishing.';
  }
  return null;
};

const announcePublishedCourse = async (course) => {
  if (course.status !== 'published' || !course.isPublished) return;
  const students = await User.find({ role: 'student', isActive: true }).select('_id').lean();
  await Promise.all(students.map((student) => createNotification({
    recipient: student._id,
    type: 'new_course',
    title: 'New course available',
    message: `${course.title} is now available in the AMADE Academy.`,
    link: `/academy/${course._id}`,
  })));
};

const getAdminCourses = asyncHandler(async (req, res) => {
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
  if (!['all', 'draft', 'coming_soon', 'published', 'archived'].includes(status)) {
    return sendError(res, 'Invalid course status filter.', 400);
  }
  if (search.length > 100) {
    return sendError(res, 'Search must be 100 characters or fewer.', 400);
  }

  const filter = {};
  if (status !== 'all') filter.status = status;
  if (search) {
    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escapedSearch, 'i');
    filter.$or = [
      { title: expression },
      { description: expression },
      { category: expression },
    ];
  }

  const [courses, total] = await Promise.all([
    Course.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Course.countDocuments(filter),
  ]);

  return sendSuccess(res, 'Courses fetched successfully.', {
    data: courses,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
});

const getCourses = asyncHandler(async (req, res) => {
  if ((req.query.page !== undefined && typeof req.query.page !== 'string')
    || (req.query.limit !== undefined && typeof req.query.limit !== 'string')) {
    return sendError(res, 'Page and limit must be single numeric values.', 400);
  }

  const rawPage = req.query.page === undefined ? 1 : Number(req.query.page);
  const rawLimit = req.query.limit === undefined ? 10 : Number(req.query.limit);
  const { search = '', category = '', level = '', status = '' } = req.query;

  if (!Number.isInteger(rawPage) || rawPage < 1
    || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) {
    return sendError(res, 'Page must be positive and limit must be between 1 and 100.', 400);
  }
  if ([search, category, level, status].some((value) => typeof value !== 'string')) {
    return sendError(res, 'Search, category, level, and status must be single text values.', 400);
  }
  if (search.length > 100 || category.length > 100 || level.length > 100) {
    return sendError(res, 'Search, category, and level must be 100 characters or fewer.', 400);
  }
  if (status && !['draft', 'coming_soon', 'published', 'archived'].includes(status)) {
    return sendError(res, 'Invalid course status filter.', 400);
  }

  const query = {};

  if (search) {
    const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escapedSearch, 'i');
    query.$or = [
      { title: expression },
      { description: expression },
      { category: expression },
    ];
  }

  if (category.trim()) query.category = category.trim();
  if (level.trim()) {
    const escapedLevel = level.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.level = new RegExp(`^${escapedLevel}$`, 'i');
  }
  if (status) query.status = status;

  const skip = (rawPage - 1) * rawLimit;
  const activeQuery = { ...query };
  const publicFilters = [];
  if (activeQuery.$or) {
    publicFilters.push({ $or: activeQuery.$or });
    delete activeQuery.$or;
  }
  if (status === 'published') {
    publicFilters.push({ status: 'published', isPublished: true });
  } else if (status === 'coming_soon') {
    publicFilters.push({ status: 'coming_soon' });
  } else if (!status) {
    publicFilters.push({
      $or: [
        { status: 'published', isPublished: true },
        { status: 'coming_soon' },
      ],
    });
  } else {
    publicFilters.push({ _id: { $exists: false } });
  }
  activeQuery.$and = [...(activeQuery.$and || []), ...publicFilters];

  const coursesQuery = Course.find(activeQuery);
  coursesQuery.select('-finalProject');

  const [data, total] = await Promise.all([
    coursesQuery
      .populate('instructor', 'name')
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(rawLimit),
    Course.countDocuments(activeQuery),
  ]);

  return sendSuccess(res, 'Courses fetched successfully.', {
    data,
    pagination: {
      page: rawPage,
      limit: rawLimit,
      total,
      pages: Math.ceil(total / rawLimit) || 0,
    },
  });
});

const getCourseById = asyncHandler(async (req, res) => {
  const identifier = req.params.id || req.params.slug || req.params.identifier;
  const query = mongoose.isValidObjectId(identifier) ? { _id: identifier } : { slug: identifier };
  const courseQuery = Course.findOne(query).populate('instructor', 'name');
  if (!req.user) courseQuery.select('-finalProject');
  const course = await courseQuery;

  if (!course) {
    return sendError(res, 'Course not found.', 404);
  }

  const canManageUnpublishedCourse = ['admin', 'super_admin', 'instructor'].includes(req.user?.role);
  const isPubliclyAvailable = course.status === 'published' && course.isPublished;
  const isComingSoon = course.status === 'coming_soon';
  if (!canManageUnpublishedCourse && !isPubliclyAvailable && !isComingSoon) {
    return sendError(res, 'Course is not available for public access.', 403);
  }

  if (isComingSoon && !canManageUnpublishedCourse) {
    return sendSuccess(res, 'Course fetched successfully.', course);
  }

  if (!req.user && course.isCurriculumPublic) {
    const modules = await CourseModule.find({
      course: course._id,
      isPublished: true,
    })
      .select('_id title description order')
      .sort({ order: 1, _id: 1 })
      .lean();
    const moduleIds = modules.map((module) => module._id);
    const lessons = await Lesson.find({
      course: course._id,
      isPublished: true,
      $or: [
        { module: { $in: moduleIds } },
        { module: null },
      ],
    })
      .select('_id module title description estimatedMinutes order')
      .sort({ order: 1, _id: 1 })
      .lean();
    const curriculumPreview = modules.map((module) => ({
      ...module,
      lessons: lessons.filter((lesson) => String(lesson.module) === String(module._id)),
    }));
    const ungroupedLessons = lessons.filter((lesson) => !lesson.module);

    if (ungroupedLessons.length) {
      curriculumPreview.push({
        _id: null,
        title: 'Course lessons',
        description: '',
        order: modules.length + 1,
        lessons: ungroupedLessons,
      });
    }

    return sendSuccess(res, 'Course fetched successfully.', {
      ...course.toObject(),
      curriculumPreview,
    });
  }

  return sendSuccess(res, 'Course fetched successfully.', course);
});

const createCourse = asyncHandler(async (req, res) => {
  const {
    title, subtitle, description, thumbnail, category, status, duration,
    level, language, instructorName, technologies, price, isPublished, isCurriculumPublic,
    learningObjectives, whatStudentsWillLearn, prerequisites,
  } = req.body;
  const normalizedStatus = status || 'draft';
  if (normalizedStatus === 'published' && isPublished === true) {
    const validationError = validatePublishableCourse(req.body);
    if (validationError) {
      return sendError(res, validationError, 400);
    }
  }

  const course = await Course.create({
    title,
    subtitle,
    description,
    thumbnail,
    category,
    status: normalizedStatus,
    duration,
    level,
    language,
    instructorName,
    technologies,
    price,
    learningObjectives,
    whatStudentsWillLearn,
    prerequisites,
    isPublished: normalizedStatus === 'published' && isPublished === true,
    isCurriculumPublic: isCurriculumPublic === true,
    slug: slugify(title),
  });
  await announcePublishedCourse(course);

  return sendSuccess(res, 'Course created successfully.', course, 201);
});

const updateCourse = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const course = await Course.findById(req.params.id);

  if (!course) {
    return sendError(res, 'Course not found.', 404);
  }
  const wasPublished = course.status === 'published' && course.isPublished;

  const nextStatus = req.body.status !== undefined
    ? req.body.status
    : req.body.isPublished === true
      ? 'published'
      : course.status;
  const nextIsPublished = nextStatus === 'published'
    && (req.body.isPublished !== undefined ? req.body.isPublished === true : course.isPublished);
  if (nextIsPublished && !course.isPublished) {
    const validationError = validatePublishableCourse({ ...course.toObject(), ...req.body });
    if (validationError) {
      return sendError(res, validationError, 400);
    }
  }

  const editableFields = [
    'title', 'subtitle', 'description', 'thumbnail', 'category', 'status',
    'duration', 'level', 'language', 'instructorName', 'technologies', 'price',
    'learningObjectives', 'whatStudentsWillLearn', 'prerequisites', 'isCurriculumPublic',
  ];
  editableFields.forEach((field) => {
    if (req.body[field] !== undefined) {
      course[field] = req.body[field];
    }
  });

  if (req.body.title) {
    course.slug = slugify(req.body.title);
  }
  if (req.body.isPublished === true && req.body.status === undefined) {
    course.status = 'published';
  }
  course.isPublished = course.status === 'published'
    && (req.body.isPublished !== undefined ? req.body.isPublished === true : course.isPublished);

  await course.save();
  if (!wasPublished && course.status === 'published' && course.isPublished) {
    await announcePublishedCourse(course);
  }
  return sendSuccess(res, 'Course updated successfully.', course);
});

const updateCourseFinalProject = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const { title, instructions, requirements } = req.body;
  if (typeof title !== 'string' || title.trim().length > 160) {
    return sendError(res, 'Final project title must be text with at most 160 characters.', 400);
  }
  if (typeof instructions !== 'string' || instructions.length > 5000) {
    return sendError(res, 'Final project instructions must be text with at most 5000 characters.', 400);
  }
  if (!Array.isArray(requirements) || requirements.length > 20 || requirements.some(
    (requirement) => typeof requirement !== 'string' || requirement.trim().length > 500,
  )) {
    return sendError(res, 'Final project requirements must be an array of up to 20 text items.', 400);
  }

  const normalizedTitle = title.trim();
  const normalizedRequirements = requirements.map((requirement) => requirement.trim()).filter(Boolean);
  if (!normalizedTitle && (instructions.trim() || normalizedRequirements.length)) {
    return sendError(res, 'Add a final project title or clear its instructions and requirements.', 400);
  }

  const course = await Course.findById(req.params.id);
  if (!course) {
    return sendError(res, 'Course not found.', 404);
  }

  course.finalProject = {
    title: normalizedTitle,
    instructions: instructions.trim(),
    requirements: normalizedRequirements,
  };
  await course.save();
  return sendSuccess(res, 'Final project assignment saved successfully.', course.finalProject);
});

const deleteCourse = asyncHandler(async (req, res) => {
  const course = await Course.findById(req.params.id);

  if (!course) {
    return sendError(res, 'Course not found.', 404);
  }

  const [lessonExists, enrollmentExists, moduleExists] = await Promise.all([
    Lesson.exists({ course: course._id }),
    Enrollment.exists({ course: course._id }),
    CourseModule.exists({ course: course._id }),
  ]);
  if (lessonExists || enrollmentExists || moduleExists) {
    return sendError(res, 'This course has lessons, modules, or enrollment records. Archive it instead to preserve learning data.', 409);
  }

  await course.deleteOne();
  return sendSuccess(res, 'Course deleted successfully.');
});

const getCourseLessons = asyncHandler(async (req, res) => {
  const courseId = req.params.courseId || req.params.id;
  if (!mongoose.isValidObjectId(courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const course = await Course.findById(courseId);

  if (!course) {
    return sendError(res, 'Course not found.', 404);
  }

  let studentEnrollment = null;
  if (req.user.role === 'student') {
    studentEnrollment = await Enrollment.findOne({
      student: req.user._id,
      course: courseId,
      status: { $in: ['active', 'completed'] },
    });
    if (!studentEnrollment) {
      return sendError(res, 'Access denied. You are not enrolled in this course.', 403);
    }
  }

  const lessonFilter = { course: courseId };
  if (req.user.role === 'student') lessonFilter.isPublished = true;
  const lessons = req.user.role === 'student'
    ? await getOrderedPublishedLessons(courseId)
    : await Lesson.find(lessonFilter).sort({ order: 1, _id: 1 }).lean();
  const visibleLessons = req.user.role === 'student'
    ? await buildStudentLessonView(lessons, studentEnrollment, req.user._id)
    : lessons;
  return sendSuccess(res, 'Lessons fetched successfully.', visibleLessons);
});

const getCourseEnrollmentStatus = asyncHandler(async (req, res) => {
  const course = await Course.findById(req.params.courseId);
  if (!course) {
    return sendError(res, 'Course not found.', 404);
  }
  if (course.status !== 'published' || !course.isPublished) {
    return sendError(res, 'This course is not available for student access.', 403);
  }

  const enrollment = await Enrollment.findOne({ student: req.user._id, course: req.params.courseId });
  let visibleEnrollment = enrollment;
  if (enrollment && req.user.role === 'student') {
    const [visibleLessons, requiredLessons] = await Promise.all([
      getStudentVisiblePublishedLessons(req.params.courseId),
      getRequiredPublishedLessons(req.params.courseId),
    ]);
    visibleEnrollment = {
      ...enrollment.toObject(),
      ...calculateRequiredLessonProgress(
        visibleLessons,
        requiredLessons,
        enrollment.completedLessons,
      ),
    };
  }
  return sendSuccess(res, 'Enrollment status fetched successfully.', {
    course,
    enrollment: visibleEnrollment,
  });
});

module.exports = {
  getCourses,
  getAdminCourses,
  getCourseById,
  createCourse,
  updateCourse,
  updateCourseFinalProject,
  deleteCourse,
  getCourseLessons,
  getCourseEnrollmentStatus,
};
