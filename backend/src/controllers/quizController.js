const mongoose = require('mongoose');
const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const Lesson = require('../models/Lesson');
const Enrollment = require('../models/Enrollment');
const Course = require('../models/Course');
const asyncHandler = require('../utils/asyncHandler');
const { sendSuccess, sendError } = require('../utils/apiResponse');
const recordLearningActivity = require('../utils/recordLearningActivity');
const createNotification = require('../utils/createNotification');
const {
  calculateRequiredLessonProgress,
  getOrderedPublishedLessons,
  getRequiredPublishedLessons,
  getStudentVisiblePublishedLessons,
  isLessonUnlocked,
} = require('../utils/lessonAccess');

const ensureLessonAccess = async (studentId, lessonId) => {
  const lesson = await Lesson.findById(lessonId).select('course module isPublished');
  if (!lesson) {
    return { error: 'Lesson not found.', statusCode: 404 };
  }
  if (!lesson.isPublished) {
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

const sanitizeQuizForStudent = (quiz) => {
  if (!quiz) {
    return null;
  }

  return {
    ...quiz,
    questions: (quiz.questions || []).map(({ _id, prompt, type, options }) => ({
      _id,
      prompt,
      type,
      options,
    })),
  };
};

const normalizeQuestion = (question) => {
  const prompt = String(question?.prompt || '').trim();
  if (!prompt) {
    throw new Error('Every quiz question must include a prompt.');
  }

  const type = question?.type || 'multiple_choice';
  if (!['multiple_choice', 'true_false'].includes(type)) {
    throw new Error('Quiz questions must use multiple choice or true/false format.');
  }

  const safeOptions = Array.isArray(question?.options)
    ? question.options.map((option) => (typeof option === 'string' ? option.trim() : ''))
    : [];
  if (
    safeOptions.length < 2
    || safeOptions.length > 8
    || safeOptions.some((option) => !option)
    || (type === 'true_false' && safeOptions.length !== 2)
  ) {
    throw new Error(type === 'true_false'
      ? 'True/false questions must include exactly two non-empty answer options.'
      : 'Multiple-choice questions must include between two and eight non-empty answer options.');
  }

  const correctIndex = question?.correctOptionIndex;
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= safeOptions.length) {
    throw new Error('Each question must identify one of its answer options as correct.');
  }

  return {
    prompt,
    type,
    options: safeOptions,
    correctOptionIndex: correctIndex,
  };
};

const getQuiz = asyncHandler(async (req, res) => {
  const lessonId = req.params.lessonId;
  if (!mongoose.isValidObjectId(lessonId)) {
    return sendError(res, 'Invalid lesson id.', 400);
  }

  if (req.user.role === 'student') {
    const access = await ensureLessonAccess(req.user._id, lessonId);
    if (access.error) {
      return sendError(res, access.error, access.statusCode);
    }
  }

  const quiz = await Quiz.findOne({ lesson: lessonId }).lean();
  if (!quiz) {
    return sendSuccess(res, 'Quiz not found.', null);
  }

  const isStudentView = req.user?.role === 'student';
  const safeQuiz = isStudentView ? sanitizeQuizForStudent(quiz) : quiz;
  return sendSuccess(res, 'Quiz fetched successfully.', safeQuiz);
});

const createOrUpdateQuiz = asyncHandler(async (req, res) => {
  const lessonId = req.params.lessonId || req.body.lessonId;
  if (!mongoose.isValidObjectId(lessonId)) {
    return sendError(res, 'Invalid lesson id.', 400);
  }

  const lesson = await Lesson.findById(lessonId);
  if (!lesson) {
    return sendError(res, 'Lesson not found.', 404);
  }

  let questions;
  try {
    questions = Array.isArray(req.body.questions) ? req.body.questions.map(normalizeQuestion) : [];
  } catch (error) {
    return sendError(res, error.message, 400);
  }
  if (questions.length < 1 || questions.length > 50) {
    return sendError(res, 'A quiz must include between one and fifty questions.', 400);
  }

  const existingQuiz = await Quiz.findOne({ lesson: lessonId }).select('maxAttempts').lean();
  const passScoreInput = req.body.passScore ?? 80;
  const maxAttemptsInput = req.body.maxAttempts ?? existingQuiz?.maxAttempts ?? 0;
  if (
    (typeof passScoreInput === 'string' && !passScoreInput.trim())
    || (typeof maxAttemptsInput === 'string' && !maxAttemptsInput.trim())
  ) {
    return sendError(res, 'Quiz pass score and maximum attempts must be valid numbers.', 400);
  }
  const payload = {
    lesson: lessonId,
    title: String(req.body.title || 'Lesson quiz').trim() || 'Lesson quiz',
    instructions: String(req.body.instructions || '').trim(),
    passScore: Number(passScoreInput),
    maxAttempts: Number(maxAttemptsInput),
    questions,
  };

  if (!Number.isInteger(payload.passScore) || payload.passScore < 0 || payload.passScore > 100) {
    return sendError(res, 'Quiz pass score must be between 0 and 100.', 400);
  }
  if (!Number.isInteger(payload.maxAttempts) || payload.maxAttempts < 0 || payload.maxAttempts > 100) {
    return sendError(res, 'Maximum quiz attempts must be a whole number from 0 to 100.', 400);
  }

  const quiz = await Quiz.findOneAndUpdate(
    { lesson: lessonId },
    payload,
    { new: true, upsert: true, runValidators: true },
  );

  return sendSuccess(res, 'Quiz saved successfully.', quiz, 201);
});

const submitQuizAttempt = asyncHandler(async (req, res) => {
  const lessonId = req.params.lessonId;
  if (!mongoose.isValidObjectId(lessonId)) {
    return sendError(res, 'Invalid lesson id.', 400);
  }

  const access = await ensureLessonAccess(req.user._id, lessonId);
  if (access.error) {
    return sendError(res, access.error, access.statusCode);
  }
  const { lesson, enrollment } = access;
  const wasCompleted = enrollment.status === 'completed';
  const quiz = await Quiz.findOne({ lesson: lessonId });
  if (!quiz) {
    return sendError(res, 'No quiz is available for this lesson.', 404);
  }
  const attemptsUsed = await QuizAttempt.countDocuments({
    quiz: quiz._id,
    student: req.user._id,
  });
  if (quiz.maxAttempts > 0 && attemptsUsed >= quiz.maxAttempts) {
    return sendError(res, 'You have used all attempts available for this quiz.', 429);
  }

  const answerEntries = Array.isArray(req.body.answers) ? req.body.answers : [];
  if (answerEntries.length !== quiz.questions.length) {
    return sendError(res, `Please answer all ${quiz.questions.length} questions before submitting.`, 400);
  }
  if (answerEntries.some((answer) => !answer || typeof answer !== 'object')) {
    return sendError(res, 'Each answer must include a question id and selected option.', 400);
  }

  const answeredQuestionIds = new Set();
  const normalizedAnswers = answerEntries.map((answer) => {
    const question = quiz.questions.find((item) => String(item._id) === String(answer.questionId));
    if (
      !question
      || answer.selectedIndex === undefined
      || answer.selectedIndex === null
      || answeredQuestionIds.has(String(question._id))
    ) {
      return null;
    }
    answeredQuestionIds.add(String(question._id));

    const selectedIndex = answer.selectedIndex;
    if (typeof selectedIndex !== 'number' || !Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= question.options.length) {
      return null;
    }
    const isCorrect = selectedIndex === question.correctOptionIndex;
    return {
      questionId: String(question._id),
      selectedIndex,
      isCorrect,
    };
  });
  if (normalizedAnswers.some((answer) => answer === null) || answeredQuestionIds.size !== quiz.questions.length) {
    return sendError(res, 'Answers must include one valid option for every quiz question.', 400);
  }

  const correctCount = normalizedAnswers.filter((answer) => answer.isCorrect).length;
  const percentage = quiz.questions.length > 0 ? Math.round((correctCount / quiz.questions.length) * 100) : 0;
  const passed = percentage >= quiz.passScore;

  const attempt = await QuizAttempt.create({
    quiz: quiz._id,
    lesson: lesson._id,
    student: req.user._id,
    course: lesson.course,
    score: percentage,
    points: correctCount,
    maxScore: quiz.questions.length,
    passed,
    answers: normalizedAnswers,
  });

  if (passed) {
    const completed = new Set(enrollment.completedLessons.map((id) => id.toString()));
    completed.add(lessonId);
    enrollment.completedLessons = Array.from(completed);
    const [visibleLessons, requiredLessons] = await Promise.all([
      getStudentVisiblePublishedLessons(lesson.course),
      getRequiredPublishedLessons(lesson.course),
    ]);
    const requiredLessonIds = new Set(requiredLessons.map(({ _id }) => String(_id)));
    enrollment.progress = calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    ).progress;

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
    enrollment.completedAt = enrollment.status === 'completed'
      ? enrollment.completedAt || new Date()
      : null;
  }

  const completedLessonIds = new Set(enrollment.completedLessons.map(String));
  let nextLesson = null;
  if (passed) {
    const publishedLessons = await getOrderedPublishedLessons(lesson.course);
    for (const candidate of publishedLessons) {
      if (completedLessonIds.has(String(candidate._id))) continue;
      if (await isLessonUnlocked(candidate, enrollment)) {
        nextLesson = candidate;
        break;
      }
    }
  }
  const currentLesson = nextLesson || lesson;
  enrollment.currentLesson = currentLesson._id;
  enrollment.currentModule = currentLesson.module || null;
  enrollment.lastActivityAt = new Date();
  await enrollment.save();
  await recordLearningActivity(enrollment, 'quiz_submitted', lesson._id);
  if (!wasCompleted && enrollment.status === 'completed') {
    await recordLearningActivity(enrollment, 'course_completed', lesson._id);
  }
  await createNotification({
    recipient: req.user._id,
    type: 'quiz_result',
    title: passed ? 'Quiz passed' : 'Quiz result',
    message: passed
      ? `You passed "${lesson.title}" with ${percentage}%.`
      : `You scored ${percentage}% on "${lesson.title}". Review and try again.`,
    link: `/academy/${lesson.course?._id || lesson.course}?lesson=${lesson._id}`,
  });

  return sendSuccess(res, passed ? 'Quiz passed! Lesson unlocked.' : 'Quiz submitted. Review your results and try again.', {
    attempt,
    passed,
    score: percentage,
    points: correctCount,
    maxScore: quiz.questions.length,
    passScore: quiz.passScore,
    attemptsUsed: attemptsUsed + 1,
    attemptsRemaining: quiz.maxAttempts > 0
      ? Math.max(0, quiz.maxAttempts - attemptsUsed - 1)
      : null,
  });
});

const getQuizAttemptHistory = asyncHandler(async (req, res) => {
  const lessonId = req.params.lessonId;
  if (!mongoose.isValidObjectId(lessonId)) {
    return sendError(res, 'Invalid lesson id.', 400);
  }

  const access = await ensureLessonAccess(req.user._id, lessonId);
  if (access.error) {
    return sendError(res, access.error, access.statusCode);
  }
  const { lesson } = access;
  const attempts = await QuizAttempt.find({ lesson: lessonId, student: req.user._id })
    .sort({ createdAt: -1 })
    .lean();

  return sendSuccess(res, 'Quiz attempts fetched successfully.', {
    lessonId: lesson._id,
    attempts,
  });
});

module.exports = {
  getQuiz,
  createOrUpdateQuiz,
  submitQuizAttempt,
  getQuizAttemptHistory,
};
