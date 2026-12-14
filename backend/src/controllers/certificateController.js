const mongoose = require('mongoose');
const { randomBytes, randomUUID } = require('crypto');
const Certificate = require('../models/Certificate');
const CertificateRequest = require('../models/CertificateRequest');
const Course = require('../models/Course');
const CourseModule = require('../models/CourseModule');
const Enrollment = require('../models/Enrollment');
const Quiz = require('../models/Quiz');
const QuizAttempt = require('../models/QuizAttempt');
const User = require('../models/User');
const asyncHandler = require('../utils/asyncHandler');
const { sendSuccess, sendError } = require('../utils/apiResponse');
const createNotification = require('../utils/createNotification');
const {
  calculateRequiredLessonProgress,
  getRequiredPublishedLessons,
  getStudentVisiblePublishedLessons,
} = require('../utils/lessonAccess');

const verifyCourseCompletion = async ({ studentId, courseId }) => {
  const enrollment = await Enrollment.findOne({
    student: studentId,
    course: courseId,
    status: { $in: ['active', 'completed'] },
  });
  if (!enrollment) {
    return { error: 'Enroll in the course before requesting a certificate.', statusCode: 403 };
  }

  const [visibleLessons, requiredLessons] = await Promise.all([
    getStudentVisiblePublishedLessons(courseId),
    getRequiredPublishedLessons(courseId),
  ]);
  if (!visibleLessons.length) {
    return { error: 'This course has no published lessons to certify.', statusCode: 403 };
  }

  const completedLessonIds = new Set(enrollment.completedLessons.map(String));
  const requiredLessonIds = requiredLessons.map(({ _id }) => _id);
  if (requiredLessonIds.some((lessonId) => !completedLessonIds.has(String(lessonId)))) {
    return { error: 'Complete every required lesson before requesting a certificate.', statusCode: 403 };
  }

  const quizzes = requiredLessonIds.length
    ? await Quiz.find({ lesson: { $in: requiredLessonIds } }).select('lesson').lean()
    : [];
  const quizLessonIds = quizzes.map(({ lesson }) => lesson);
  if (quizLessonIds.length) {
    const passedLessonIds = new Set((await QuizAttempt.distinct('lesson', {
      student: studentId,
      lesson: { $in: quizLessonIds },
      passed: true,
    })).map(String));
    if (quizLessonIds.some((lessonId) => !passedLessonIds.has(String(lessonId)))) {
      return { error: 'Pass every required lesson quiz before requesting a certificate.', statusCode: 403 };
    }
  }

  return {
    enrollment,
    visibleLessons,
    requiredLessons,
    quizzes,
    progress: calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    ),
  };
};

const ensureVerificationCode = async (certificate) => {
  if (certificate.verificationCode) return certificate;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const updatedCertificate = await Certificate.findOneAndUpdate(
        { _id: certificate._id, verificationCode: { $in: [null, ''] } },
        { $set: { verificationCode: randomBytes(16).toString('hex') } },
        { new: true, runValidators: true },
      );
      if (updatedCertificate) return updatedCertificate;

      const currentCertificate = await Certificate.findById(certificate._id);
      if (!currentCertificate || currentCertificate.verificationCode) return currentCertificate;
    } catch (error) {
      if (error.code !== 11000 || attempt === 2) throw error;
    }
  }

  const currentCertificate = await Certificate.findById(certificate._id);
  if (!currentCertificate?.verificationCode) {
    throw new Error('Unable to assign a unique certificate verification code.');
  }
  return currentCertificate;
};

const requestCertificate = asyncHandler(async (req, res) => {
  const { courseId } = req.params;
  if (!mongoose.isValidObjectId(courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const existing = await CertificateRequest.findOne({ student: req.user._id, course: courseId });
  if (existing?.status === 'approved') {
    const certificate = existing.certificate
      ? await Certificate.findById(existing.certificate)
      : null;
    if (!certificate) {
      return sendError(res, 'The approved certificate record is unavailable.', 404);
    }
    const certificateWithCode = await ensureVerificationCode(certificate);
    if (!certificateWithCode) {
      return sendError(res, 'The approved certificate record is unavailable.', 404);
    }
    const course = await Course.findById(courseId).select('title slug').lean();
    return sendSuccess(res, 'Certificate request is approved.', {
      status: 'approved',
      certificateNumber: certificateWithCode.certificateNumber,
      verificationCode: certificateWithCode.verificationCode,
      completionDate: certificateWithCode.completionDate || certificateWithCode.issuedAt,
      issuedAt: certificateWithCode.issuedAt,
      studentName: certificateWithCode.studentName || req.user.name,
      courseTitle: certificateWithCode.courseTitle || course?.title || '',
      courseSlug: course?.slug || '',
    });
  }

  if (existing?.status === 'pending') {
    return sendSuccess(res, 'Certificate request is pending admin approval.', {
      status: 'pending',
      requestedAt: existing.requestedAt,
    }, 202);
  }

  const completion = await verifyCourseCompletion({ studentId: req.user._id, courseId });
  if (completion.error) {
    return sendError(res, completion.error, completion.statusCode);
  }

  let request;
  try {
    request = existing
      ? await CertificateRequest.findByIdAndUpdate(
        existing._id,
        { status: 'pending', rejectionReason: '', requestedAt: new Date(), reviewedAt: null, reviewedBy: null, certificate: null },
        { new: true, runValidators: true },
      )
      : await CertificateRequest.create({
        student: req.user._id,
        course: courseId,
        enrollment: completion.enrollment._id,
      });
  } catch (error) {
    if (error.code !== 11000) throw error;
    request = await CertificateRequest.findOne({ student: req.user._id, course: courseId });
    if (!request) throw error;
  }
  await createNotification({
    recipient: req.user._id,
    type: 'certificate_pending',
    title: 'Certificate request submitted',
    message: 'Your certificate request is pending administrator review.',
    link: `/student/courses/${courseId}/certificate`,
  });

  return sendSuccess(res, 'Certificate request submitted for admin approval.', {
    status: 'pending',
    requestedAt: request.requestedAt,
  }, 202);
});

const getCertificateRequestStatus = asyncHandler(async (req, res) => {
  const { courseId } = req.params;
  if (!mongoose.isValidObjectId(courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const request = await CertificateRequest.findOne({ student: req.user._id, course: courseId })
    .populate('student', 'name')
    .populate('course', 'title slug')
    .populate('certificate');
  if (!request) {
    return sendSuccess(res, 'No certificate request found.', { status: 'none' });
  }

  const certificate = request.status === 'approved' && request.certificate
    ? await ensureVerificationCode(request.certificate)
    : null;
  if (request.status === 'approved' && !certificate) {
    return sendError(res, 'The approved certificate record is unavailable.', 404);
  }
  return sendSuccess(res, 'Certificate request status fetched successfully.', {
    status: request.status,
    requestedAt: request.requestedAt,
    reviewedAt: request.reviewedAt,
    rejectionReason: request.rejectionReason,
    studentName: certificate?.studentName || request.student?.name || req.user.name,
    courseTitle: certificate?.courseTitle || request.course?.title || '',
    courseSlug: request.course?.slug || '',
    certificate: certificate
      ? {
          certificateNumber: certificate.certificateNumber,
          studentName: certificate.studentName || request.student?.name || req.user.name,
          courseTitle: certificate.courseTitle || request.course?.title || '',
          verificationCode: certificate.verificationCode,
          completionDate: certificate.completionDate,
          issuedAt: certificate.issuedAt,
        }
      : null,
  });
});

const getMyCertificateRequests = asyncHandler(async (req, res) => {
  const requests = await CertificateRequest.find({ student: req.user._id })
    .populate('course', 'title slug')
    .populate('certificate', 'certificateNumber studentName courseTitle completionDate issuedAt')
    .sort({ requestedAt: -1 })
    .lean();

  return sendSuccess(res, 'Your certificate requests fetched successfully.', requests.map((request) => ({
    _id: request._id,
    status: request.status,
    requestedAt: request.requestedAt,
    reviewedAt: request.reviewedAt,
    rejectionReason: request.rejectionReason,
    course: request.course
      ? { _id: request.course._id, title: request.course.title, slug: request.course.slug }
      : null,
    certificate: request.status === 'approved' && request.certificate
      ? {
          certificateNumber: request.certificate.certificateNumber,
          completionDate: request.certificate.completionDate,
          issuedAt: request.certificate.issuedAt,
        }
      : null,
  })));
});

const getCertificateRequests = asyncHandler(async (req, res) => {
  const status = req.query.status || 'pending';
  if (!['pending', 'approved', 'rejected', 'all'].includes(status)) {
    return sendError(res, 'Invalid certificate request status.', 400);
  }

  const filter = status === 'all' ? {} : { status };
  const requests = await CertificateRequest.find(filter)
    .populate('student', 'name email phone')
    .populate('course', 'title slug description category level status')
    .populate('certificate', 'certificateNumber studentName courseTitle completionDate issuedAt')
    .populate('reviewedBy', 'name email')
    .sort({ requestedAt: -1 });

  const requestsWithReview = await Promise.all(requests.map(async (request) => {
    const studentId = request.student?._id;
    const courseId = request.course?._id;
    const enrollment = studentId && courseId
      ? await Enrollment.findOne({
          _id: request.enrollment,
          student: studentId,
          course: courseId,
          status: { $in: ['active', 'completed'] },
        }).lean()
      : null;

    if (!enrollment) {
      return { ...request.toObject(), review: null };
    }

    const [visibleLessons, requiredLessons] = await Promise.all([
      getStudentVisiblePublishedLessons(courseId),
      getRequiredPublishedLessons(courseId),
    ]);
    const lessonIds = requiredLessons.map(({ _id }) => _id);
    const [quizzes, attempts, modules] = await Promise.all([
      lessonIds.length ? Quiz.find({ lesson: { $in: lessonIds } }).select('lesson').lean() : [],
      lessonIds.length
        ? QuizAttempt.find({ student: studentId, lesson: { $in: lessonIds } })
            .select('lesson score points maxScore passed createdAt')
            .sort({ createdAt: -1 })
            .lean()
        : [],
      requiredLessons.some((lesson) => lesson.module)
        ? CourseModule.find({
            _id: { $in: requiredLessons.map((lesson) => lesson.module).filter(Boolean) },
          }).select('_id title').lean()
        : [],
    ]);
    const completedLessonIds = new Set(enrollment.completedLessons.map(String));
    const quizLessonIds = new Set(quizzes.map(({ lesson }) => String(lesson)));
    const requiredQuizAttempts = attempts.filter((attempt) => (
      quizLessonIds.has(String(attempt.lesson))
    ));
    const passedQuizLessonIds = new Set(requiredQuizAttempts.filter((attempt) => attempt.passed).map(
      (attempt) => String(attempt.lesson),
    ));
    const attemptsByLesson = new Map();
    requiredQuizAttempts.forEach((attempt) => {
      const lessonId = String(attempt.lesson);
      if (!attemptsByLesson.has(lessonId)) attemptsByLesson.set(lessonId, []);
      attemptsByLesson.get(lessonId).push({
        score: attempt.score,
        points: attempt.points,
        maxScore: attempt.maxScore,
        passed: attempt.passed,
        createdAt: attempt.createdAt,
      });
    });
    const moduleById = new Map(modules.map((module) => [String(module._id), module.title]));
    const progress = calculateRequiredLessonProgress(
      visibleLessons,
      requiredLessons,
      enrollment.completedLessons,
    );
    const reviewLessons = requiredLessons.map((lesson) => {
      const lessonId = String(lesson._id);
      return {
        _id: lesson._id,
        title: lesson.title,
        moduleTitle: lesson.module ? moduleById.get(String(lesson.module)) || '' : '',
        completed: completedLessonIds.has(lessonId),
        quizRequired: quizLessonIds.has(lessonId),
        quizPassed: passedQuizLessonIds.has(lessonId),
        quizAttempts: attemptsByLesson.get(lessonId) || [],
      };
    });

    return {
      ...request.toObject(),
      review: {
        enrollmentStatus: enrollment.status,
        progress: progress.progress,
        completedRequiredLessons: progress.completedLessonCount,
        requiredLessonCount: progress.requiredLessonCount,
        requiredLessons: reviewLessons,
        eligible: visibleLessons.length > 0
          && reviewLessons.every((lesson) => (
            lesson.completed && (!lesson.quizRequired || lesson.quizPassed)
          )),
      },
    };
  }));

  return sendSuccess(res, 'Certificate requests fetched successfully.', requestsWithReview);
});

const approveCertificateRequest = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.requestId)) {
    return sendError(res, 'Invalid certificate request id.', 400);
  }

  const request = await CertificateRequest.findById(req.params.requestId);
  if (!request) {
    return sendError(res, 'Certificate request not found.', 404);
  }
  if (request.status !== 'pending') {
    return sendError(res, 'Only pending certificate requests can be approved.', 409);
  }

  const completion = await verifyCourseCompletion({
    studentId: request.student,
    courseId: request.course,
  });
  if (completion.error) {
    return sendError(res, completion.error, completion.statusCode);
  }

  const [student, course] = await Promise.all([
    User.findById(request.student).select('name').lean(),
    Course.findById(request.course).select('title').lean(),
  ]);
  if (!student || !course) {
    return sendError(res, 'Student or course details are unavailable for certificate issuance.', 404);
  }

  let certificate;
  try {
    certificate = await Certificate.findOneAndUpdate(
      { student: request.student, course: request.course },
      {
        $setOnInsert: {
          certificateNumber: `AMADE-${randomUUID().replace(/-/g, '').toUpperCase()}`,
          studentName: student.name,
          courseTitle: course.title,
          certificateRequest: request._id,
          verificationCode: randomBytes(16).toString('hex'),
          completionDate: completion.enrollment.completedAt
            || completion.enrollment.lastActivityAt
            || completion.enrollment.updatedAt,
          issuedAt: new Date(),
        },
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    certificate = await Certificate.findOne({ student: request.student, course: request.course });
    if (!certificate) throw error;
  }

  certificate = await ensureVerificationCode(certificate);
  const approvedRequest = await CertificateRequest.findOneAndUpdate(
    { _id: request._id, status: 'pending' },
    {
      $set: {
        status: 'approved',
        rejectionReason: '',
        reviewedAt: new Date(),
        reviewedBy: req.user._id,
        certificate: certificate._id,
      },
    },
    { new: true, runValidators: true },
  );
  if (!approvedRequest) {
    return sendError(res, 'This certificate request has already been reviewed.', 409);
  }
  await createNotification({
    recipient: request.student,
    type: 'certificate_approved',
    title: 'Certificate approved',
    message: `Your certificate for ${course.title} has been approved.`,
    link: `/student/courses/${request.course}/certificate`,
  });

  return sendSuccess(res, 'Certificate request approved.', {
    request: approvedRequest,
    certificateNumber: certificate.certificateNumber,
  });
});

const rejectCertificateRequest = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.requestId)) {
    return sendError(res, 'Invalid certificate request id.', 400);
  }

  const rejectionReason = String(req.body?.rejectionReason || '').trim();
  if (!rejectionReason || rejectionReason.length > 1000) {
    return sendError(res, 'A rejection reason of 1 to 1000 characters is required.', 400);
  }

  const request = await CertificateRequest.findById(req.params.requestId);
  if (!request) {
    return sendError(res, 'Certificate request not found.', 404);
  }
  if (request.status !== 'pending') {
    return sendError(res, 'Only pending certificate requests can be rejected.', 409);
  }

  const rejectedRequest = await CertificateRequest.findOneAndUpdate(
    { _id: request._id, status: 'pending' },
    {
      $set: {
        status: 'rejected',
        rejectionReason,
        reviewedAt: new Date(),
        reviewedBy: req.user._id,
        certificate: null,
      },
    },
    { new: true, runValidators: true },
  );
  if (!rejectedRequest) {
    return sendError(res, 'This certificate request has already been reviewed.', 409);
  }
  const course = await Course.findById(request.course).select('title').lean();
  await createNotification({
    recipient: request.student,
    type: 'certificate_rejected',
    title: 'Certificate request rejected',
    message: `Your certificate request${course?.title ? ` for ${course.title}` : ''} was rejected. ${rejectionReason}`,
    link: `/student/courses/${request.course}/certificate`,
  });

  return sendSuccess(res, 'Certificate request rejected.', rejectedRequest);
});

const downloadCertificate = asyncHandler(async (req, res, next) => {
  const { courseId } = req.params;
  if (!mongoose.isValidObjectId(courseId)) {
    return sendError(res, 'Invalid course id.', 400);
  }

  const request = await CertificateRequest.findOne({
    student: req.user._id,
    course: courseId,
    status: 'approved',
  });
  if (!request?.certificate) {
    return sendError(res, 'An approved certificate is required to download this PDF.', 404);
  }

  let certificate = await Certificate.findOne({
    _id: request.certificate,
    student: req.user._id,
    course: courseId,
  });
  if (!certificate) {
    return sendError(res, 'The issued certificate record is unavailable.', 404);
  }
  certificate = await ensureVerificationCode(certificate);
  if (!certificate) {
    return sendError(res, 'The issued certificate record is unavailable.', 404);
  }

  const course = await Course.findById(courseId).select('title').lean();
  if (!course) {
    return sendError(res, 'The certificate course is unavailable.', 404);
  }

  const studentName = certificate.studentName || req.user.name;
  const courseTitle = certificate.courseTitle || course.title;
  const verificationBaseUrl = String(
    process.env.CLIENT_URL || 'https://amade-ss.vercel.app',
  ).replace(/\/+$/, '');
  const verificationUrl = `${verificationBaseUrl}/certificate/verify/${encodeURIComponent(certificate.certificateNumber)}?code=${encodeURIComponent(certificate.verificationCode)}`;
  const completionDate = certificate.completionDate || certificate.issuedAt;
  const filename = `${certificate.certificateNumber}.pdf`;

  const PDFDocument = require('pdfkit');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  const document = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 48 });
  document.on('error', (error) => {
    if (!res.headersSent) return next(error);
    res.destroy(error);
  });
  document.pipe(res);
  document.rect(28, 28, 786, 540).lineWidth(8).strokeColor('#15803d').stroke();
  document.rect(44, 44, 754, 508).lineWidth(1).strokeColor('#bbf7d0').stroke();
  document.moveDown(2);
  document.fillColor('#166534').font('Helvetica-Bold').fontSize(18).text('AMADE SOFTWARE SOLUTIONS', 64, 105, {
    align: 'center',
    characterSpacing: 2,
  });
  document.fillColor('#0f172a').font('Helvetica-Bold').fontSize(34).text('Certificate of Completion', 72, 160, {
    align: 'center',
    width: 700,
  });
  document.fillColor('#475569').font('Helvetica').fontSize(16).text('This certificate is awarded to', 72, 230, {
    align: 'center',
    width: 700,
  });
  document.fillColor('#0f172a').font('Helvetica-Bold').fontSize(28).text(studentName, 72, 260, {
    align: 'center',
    width: 700,
  });
  document.fillColor('#475569').font('Helvetica').fontSize(16).text('for successfully completing the required learning in', 72, 310, {
    align: 'center',
    width: 700,
  });
  document.fillColor('#166534').font('Helvetica-Bold').fontSize(23).text(courseTitle, 72, 340, {
    align: 'center',
    width: 700,
  });
  document.fillColor('#334155').font('Helvetica').fontSize(11)
    .text(`Completion date: ${new Date(completionDate).toLocaleDateString('en-US')}`, 70, 410, {
      align: 'center',
      width: 700,
    })
    .text(`Certificate number: ${certificate.certificateNumber}`, 70, 432, {
      align: 'center',
      width: 700,
    })
    .text(`Verification code: ${certificate.verificationCode}`, 70, 454, {
      align: 'center',
      width: 700,
    })
    .fillColor('#166534')
    .text(verificationUrl, 70, 482, {
      align: 'center',
      link: verificationUrl,
      width: 700,
    });
  document.end();
});

const verifyCertificate = asyncHandler(async (req, res) => {
  const certificateNumber = String(req.params.certificateNumber || '').trim().toUpperCase();
  if (!/^AMADE-[A-F0-9]{32}$/.test(certificateNumber)) {
    return sendError(res, 'Certificate number is invalid.', 400);
  }

  const verificationCode = String(req.query.code || '').trim().toUpperCase();
  if (verificationCode && !/^[A-F0-9]{32}$/.test(verificationCode)) {
    return sendError(res, 'Verification code is invalid.', 400);
  }

  const certificate = await Certificate.findOne({ certificateNumber })
    .populate('student', 'name')
    .populate('course', 'title');
  if (!certificate || !certificate.student || !certificate.course) {
    return sendError(res, 'Certificate not found.', 404);
  }
  if (verificationCode && certificate.verificationCode !== verificationCode) {
    return sendError(res, 'Certificate not found.', 404);
  }

  const certificateRequest = await CertificateRequest.findOne({
    student: certificate.student._id,
    course: certificate.course._id,
  }).select('status certificate requestedAt').lean();
  if (certificateRequest) {
    const linkedApprovedRequest = certificateRequest.status === 'approved'
      && String(certificateRequest.certificate) === String(certificate._id);
    const wasIssuedBeforeRequest = new Date(certificate.issuedAt) <= new Date(certificateRequest.requestedAt);
    if (
      (certificate.certificateRequest && !linkedApprovedRequest)
      || (!certificate.certificateRequest && !linkedApprovedRequest && !wasIssuedBeforeRequest)
    ) {
      return sendError(res, 'Certificate not found.', 404);
    }
  }

  return sendSuccess(res, 'Certificate is valid.', {
    certificateNumber: certificate.certificateNumber,
    completionDate: certificate.completionDate || certificate.issuedAt,
    issuedAt: certificate.issuedAt,
    studentName: certificate.studentName || certificate.student.name,
    courseTitle: certificate.courseTitle || certificate.course.title,
  });
});

module.exports = {
  requestCertificate,
  getCertificateRequestStatus,
  getMyCertificateRequests,
  getCertificateRequests,
  approveCertificateRequest,
  rejectCertificateRequest,
  downloadCertificate,
  verifyCertificate,
};
