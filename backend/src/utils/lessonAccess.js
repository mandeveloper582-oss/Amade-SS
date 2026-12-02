const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const CourseModule = require('../models/CourseModule');
const Lesson = require('../models/Lesson');
const Enrollment = require('../models/Enrollment');
const StudentLessonData = require('../models/StudentLessonData');

const getOrderedPublishedLessons = async (courseId) => {
  const [lessons, modules] = await Promise.all([
    Lesson.find({ course: courseId, isPublished: true }).lean(),
    CourseModule.find({ course: courseId }).select('_id order').lean(),
  ]);
  const moduleOrderById = new Map(modules.map((module) => [String(module._id), module.order]));

  return lessons.sort((left, right) => {
    const leftModuleOrder = left.module
      ? moduleOrderById.get(String(left.module)) ?? Number.MAX_SAFE_INTEGER
      : Number.MAX_SAFE_INTEGER;
    const rightModuleOrder = right.module
      ? moduleOrderById.get(String(right.module)) ?? Number.MAX_SAFE_INTEGER
      : Number.MAX_SAFE_INTEGER;

    return leftModuleOrder - rightModuleOrder
      || left.order - right.order
      || String(left._id).localeCompare(String(right._id));
  });
};

const getStudentVisiblePublishedLessons = async (courseId) => {
  const [lessons, publishedModules] = await Promise.all([
    getOrderedPublishedLessons(courseId),
    CourseModule.find({ course: courseId, isPublished: true }).select('_id').lean(),
  ]);
  const publishedModuleIds = new Set(publishedModules.map((module) => String(module._id)));

  return lessons.filter((lesson) => !lesson.module || publishedModuleIds.has(String(lesson.module)));
};

const getRequiredPublishedLessons = async (courseId) => {
  const lessons = await getStudentVisiblePublishedLessons(courseId);
  return lessons.filter((lesson) => lesson.isRequired !== false);
};

const calculateRequiredLessonProgress = (visibleLessons, requiredLessons, completedLessons) => {
  const completedLessonIds = new Set((completedLessons || []).map((lesson) => (
    String(lesson?._id || lesson)
  )));
  const completedLessonCount = requiredLessons.filter((lesson) => (
    completedLessonIds.has(String(lesson._id))
  )).length;
  const progress = requiredLessons.length
    ? Math.min(100, Math.round((completedLessonCount / requiredLessons.length) * 100))
    : visibleLessons.length
      ? 100
      : 0;

  return {
    progress,
    completedLessonCount,
    requiredLessonCount: requiredLessons.length,
  };
};

const refreshActiveEnrollmentProgress = async (courseId) => {
  const [visibleLessons, enrollments] = await Promise.all([
    getStudentVisiblePublishedLessons(courseId),
    Enrollment.find({ course: courseId, status: 'active' }),
  ]);
  const requiredLessons = visibleLessons.filter((lesson) => lesson.isRequired !== false);

  await Promise.all(enrollments.map(async (enrollment) => {
    enrollment.progress = calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    ).progress;
    await enrollment.save();
  }));
};

const buildStudentLessonView = async (lessons, enrollment, studentId) => {
  const lessonIds = lessons.map((lesson) => lesson._id);
  const moduleIds = lessons.map((lesson) => lesson.module).filter(Boolean);
  const [quizzes, attempts, modules, personalLessonData] = await Promise.all([
    lessonIds.length
      ? Quiz.find({ lesson: { $in: lessonIds } }).select('lesson title instructions passScore maxAttempts questions').lean()
      : [],
    lessonIds.length
      ? QuizAttempt.find({ student: studentId, lesson: { $in: lessonIds } })
          .sort({ createdAt: -1 })
          .lean()
      : [],
    moduleIds.length
      ? CourseModule.find({ _id: { $in: moduleIds }, isPublished: true }).select('_id title order').lean()
      : [],
    lessonIds.length
      ? StudentLessonData.find({ student: studentId, lesson: { $in: lessonIds } })
          .select('lesson isBookmarked note')
          .lean()
      : [],
  ]);
  const quizByLesson = new Map(quizzes.map((quiz) => [String(quiz.lesson), quiz]));
  const publishedModuleById = new Map(modules.map((module) => [String(module._id), module]));
  const latestAttemptByLesson = new Map();
  const passedQuizLessonIds = new Set();
  const attemptCountByLesson = new Map();
  const personalDataByLesson = new Map(personalLessonData.map((item) => [String(item.lesson), item]));
  attempts.forEach((attempt) => {
    const key = String(attempt.lesson);
    attemptCountByLesson.set(key, (attemptCountByLesson.get(key) || 0) + 1);
    if (attempt.passed) passedQuizLessonIds.add(key);
    if (!latestAttemptByLesson.has(key)) {
      latestAttemptByLesson.set(key, attempt);
    }
  });
  const completedLessonIds = new Set(enrollment.completedLessons.map(String));

  return lessons.map((lesson, index) => {
    const lessonId = String(lesson._id);
    const requiredPreviousLessons = lessons.slice(0, index).filter((previousLesson) => (
      previousLesson.isRequired !== false
      && (!previousLesson.module || publishedModuleById.has(String(previousLesson.module)))
    ));
    const hasIncompleteRequiredLesson = requiredPreviousLessons.some((previousLesson) => {
      const previousLessonId = String(previousLesson._id);
      return quizByLesson.has(previousLessonId)
        ? !passedQuizLessonIds.has(previousLessonId)
        : !completedLessonIds.has(previousLessonId);
    });
    const module = lesson.module ? publishedModuleById.get(String(lesson.module)) : null;
    const moduleIsAvailable = !lesson.module || Boolean(module);
    const isLocked = !moduleIsAvailable || hasIncompleteRequiredLesson;
    const attempt = latestAttemptByLesson.get(lessonId) || null;
    const personalData = personalDataByLesson.get(lessonId);
    const quiz = quizByLesson.get(lessonId) || null;
    const visibleQuiz = quiz
      ? {
          ...quiz,
          questions: (quiz.questions || []).map(({ _id, prompt, type, options }) => ({
            _id,
            prompt,
            type,
            options,
          })),
        }
      : null;
    const visibleLesson = { ...lesson };

    if (isLocked) {
      [
        'content',
        'englishContent',
        'introduction',
        'stepByStep',
        'practicalExamples',
        'commonMistakes',
        'expectedOutput',
        'importantPoints',
        'oromoSummary',
        'codeExamples',
        'codeLanguage',
        'codeLineExplanations',
        'exercises',
        'videoUrl',
        'resources',
        'learningObjectives',
        'pdfName',
        'pdfPath',
        'pdfMimeType',
        'pdfSize',
        'pdfStorageId',
      ].forEach(
        (field) => delete visibleLesson[field],
      );
    }

    return {
      ...visibleLesson,
      moduleTitle: module?.title || '',
      moduleOrder: module?.order || null,
      pdfUrl: !isLocked && visibleLesson.pdfStorageId ? `/uploads/pdf/${visibleLesson.pdfStorageId}` : '',
      pdfAvailable: !isLocked && Boolean(visibleLesson.pdfStorageId),
      pdfPath: undefined,
      pdfStorageId: undefined,
      quiz: isLocked ? null : visibleQuiz,
      lastQuizAttempt: !isLocked && attempt
        ? {
            score: attempt.score,
            points: attempt.points,
            maxScore: attempt.maxScore,
            passed: attempt.passed,
            createdAt: attempt.createdAt,
          }
        : null,
      quizAttemptsUsed: !isLocked ? (attemptCountByLesson.get(lessonId) || 0) : 0,
      isBookmarked: !isLocked && personalData?.isBookmarked === true,
      personalNote: !isLocked ? personalData?.note || '' : '',
      isLocked,
      status: completedLessonIds.has(lessonId)
        ? 'completed'
        : isLocked
          ? 'locked'
          : attempt?.passed
            ? 'quiz_passed'
            : attempt
              ? 'quiz_failed'
              : 'available',
      canAccess: !isLocked,
    };
  });
};

const isLessonUnlocked = async (lesson, enrollment) => {
  if (!lesson.isPublished) {
    return false;
  }

  const courseId = lesson.course?._id || lesson.course;
  if (lesson.module && !(await CourseModule.exists({ _id: lesson.module, course: courseId, isPublished: true }))) {
    return false;
  }
  const lessons = await getOrderedPublishedLessons(courseId);
  const lessonIndex = lessons.findIndex((item) => String(item._id) === String(lesson._id));

  if (lessonIndex < 0 || lessonIndex === 0) {
    return lessonIndex === 0;
  }

  const publishedModules = await CourseModule.find({ course: courseId, isPublished: true }).select('_id').lean();
  const publishedModuleIds = new Set(publishedModules.map((module) => String(module._id)));
  const requiredPreviousLessons = lessons.slice(0, lessonIndex).filter((previousLesson) => (
    previousLesson.isRequired !== false
    && (!previousLesson.module || publishedModuleIds.has(String(previousLesson.module)))
  ));
  if (!requiredPreviousLessons.length) return true;

  const requiredPreviousLessonIds = requiredPreviousLessons.map((previousLesson) => previousLesson._id);
  const quizLessons = await Quiz.find({ lesson: { $in: requiredPreviousLessonIds } }).select('lesson').lean();
  const requiredQuizLessonIds = new Set(quizLessons.map((quiz) => String(quiz.lesson)));
  const passedQuizLessonIds = new Set((await QuizAttempt.distinct('lesson', {
    student: enrollment.student,
    lesson: { $in: Array.from(requiredQuizLessonIds) },
    passed: true,
  })).map(String));
  const completedLessonIds = new Set(enrollment.completedLessons.map(String));
  return requiredPreviousLessons.every((previousLesson) => {
    const previousLessonId = String(previousLesson._id);
    return requiredQuizLessonIds.has(previousLessonId)
      ? passedQuizLessonIds.has(previousLessonId)
      : completedLessonIds.has(previousLessonId);
  });
};

module.exports = {
  buildStudentLessonView,
  calculateRequiredLessonProgress,
  getOrderedPublishedLessons,
  getRequiredPublishedLessons,
  getStudentVisiblePublishedLessons,
  isLessonUnlocked,
  refreshActiveEnrollmentProgress,
};
