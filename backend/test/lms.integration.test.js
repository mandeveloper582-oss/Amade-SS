const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.JWT_SECRET = 'amade-lms-integration-test-secret';

const User = require('../src/models/User');
const Course = require('../src/models/Course');
const CourseModule = require('../src/models/CourseModule');
const Lesson = require('../src/models/Lesson');
const Quiz = require('../src/models/Quiz');
const QuizAttempt = require('../src/models/QuizAttempt');
const Enrollment = require('../src/models/Enrollment');
const Certificate = require('../src/models/Certificate');
const CertificateRequest = require('../src/models/CertificateRequest');
const Notification = require('../src/models/Notification');
const app = require('../src/app');
const {
  getOrderedPublishedLessons,
  getRequiredPublishedLessons,
} = require('../src/utils/lessonAccess');

let mongo;
let server;
let baseUrl;
let student;
let studentToken;
let course;
let firstLesson;
let secondLesson;
let quiz;
let enrollment;

before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { version: '7.0.24' },
    instance: {
      dbName: 'amade-lms-integration-test',
      storageEngine: 'wiredTiger',
      args: ['--wiredTigerCacheSizeGB=0.25'],
      launchTimeout: 45000,
    },
  });
  await mongoose.connect(mongo.getUri(), { serverSelectionTimeoutMS: 10000 });

  student = await User.create({
    name: 'LMS Test Student',
    email: 'lms-test-student@example.test',
    password: 'integration-test-password',
    role: 'student',
  });
  const instructor = await User.create({
    name: 'LMS Test Instructor',
    email: 'lms-test-instructor@example.test',
    password: 'integration-test-password',
    role: 'instructor',
  });
  course = await Course.create({
    title: 'LMS Integration Test',
    slug: 'lms-integration-test',
    description: 'Temporary test course',
    category: 'Integration fixture',
    level: 'Advanced',
    status: 'published',
    isPublished: true,
    learningObjectives: ['Understand course fundamentals'],
    prerequisites: ['Basic computer skills'],
    finalProject: {
      title: 'Private final project',
      instructions: 'Complete this after enrollment.',
      requirements: ['Submit project'],
    },
    instructor: instructor._id,
  });
  const module = await CourseModule.create({
    course: course._id,
    title: 'Module One',
    order: 1,
    isPublished: true,
  });
  firstLesson = await Lesson.create({
    course: course._id,
    module: module._id,
    title: 'Quiz Lesson',
    order: 1,
    content: 'First lesson content',
    isPublished: true,
  });
  secondLesson = await Lesson.create({
    course: course._id,
    module: module._id,
    title: 'Following Lesson',
    order: 2,
    content: 'Second lesson content',
    commonMistakes: 'A private locked lesson mistake note.',
    codeLineExplanations: 'A private locked code explanation.',
    isPublished: true,
  });
  quiz = await Quiz.create({
    lesson: firstLesson._id,
    passScore: 80,
    questions: Array.from({ length: 5 }, (_, index) => ({
      prompt: `Question ${index + 1}`,
      options: ['Incorrect', 'Correct', 'Option C', 'Option D'],
      correctOptionIndex: 1,
    })),
  });
  enrollment = await Enrollment.create({
    student: student._id,
    course: course._id,
    status: 'active',
  });

  studentToken = jwt.sign({ id: student._id }, process.env.JWT_SECRET);
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
}, { timeout: 90000 });

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('student enrollment persists and learning progress enforces secure sequential access', async () => {
  const request = async (method, path, body, token = studentToken) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, json: await response.json() };
  };

  const author = await User.create({
    name: 'LMS Test Admin',
    email: 'lms-test-admin@example.test',
    password: 'integration-test-password',
    role: 'admin',
  });
  const adminToken = jwt.sign({ id: author._id }, process.env.JWT_SECRET);
  const initialDashboard = await request('GET', '/dashboard/stats', undefined, adminToken);
  assert.equal(initialDashboard.status, 200);
  assert.equal(typeof initialDashboard.json.data.totalStudents, 'number');
  assert.equal(typeof initialDashboard.json.data.draftCourses, 'number');
  assert.equal(typeof initialDashboard.json.data.activeLearners, 'number');
  assert.equal(typeof initialDashboard.json.data.pendingCertificateRequests, 'number');
  assert.equal(typeof initialDashboard.json.data.approvedCertificates, 'number');
  assert.equal(typeof initialDashboard.json.data.rejectedCertificateRequests, 'number');
  const invalidPublishedCourse = await request('POST', '/courses', {
    title: 'Missing Objective Course',
    description: 'This course is missing a learning objective.',
    category: 'General',
    duration: '2 weeks',
    level: 'Beginner',
    status: 'published',
    isPublished: true,
    learningObjectives: [],
  }, adminToken);
  assert.equal(invalidPublishedCourse.status, 400);

  const draftCourseResponse = await request('POST', '/courses', {
    title: 'Phase Four Draft Course',
    subtitle: 'Complete LMS authoring flow',
    description: 'A course used to verify draft visibility.',
    category: 'General',
    duration: '2 weeks',
    level: 'Beginner',
    language: 'English',
    instructorName: 'AMADE Instructor',
    status: 'draft',
    isPublished: false,
    whatStudentsWillLearn: ['Create and publish LMS courses'],
  }, adminToken);
  assert.equal(draftCourseResponse.status, 201);
  assert.equal(draftCourseResponse.json.data.subtitle, 'Complete LMS authoring flow');
  assert.equal(draftCourseResponse.json.data.language, 'English');
  assert.equal(draftCourseResponse.json.data.instructorName, 'AMADE Instructor');
  assert.deepEqual(draftCourseResponse.json.data.whatStudentsWillLearn, ['Create and publish LMS courses']);
  const createdModule = await request(
    'POST',
    `/modules/course/${draftCourseResponse.json.data._id}`,
    { title: 'Getting started', description: 'First module', isPublished: false },
    adminToken,
  );
  assert.equal(createdModule.status, 201);
  const createdLesson = await request(
    'POST',
    `/courses/${draftCourseResponse.json.data._id}/lessons`,
    {
      title: 'Your first lesson',
      module: createdModule.json.data._id,
      description: 'Lesson summary',
      englishContent: 'English instructional content',
      oromoSummary: 'Cuunfaa Afaan Oromoo',
      practicalExamples: 'Try the example',
      codeExamples: 'console.log("hello");',
      codeLanguage: 'javascript',
      isPublished: false,
    },
    adminToken,
  );
  assert.equal(createdLesson.status, 201);
  assert.equal(createdLesson.json.data.englishContent, 'English instructional content');
  assert.equal(createdLesson.json.data.oromoSummary, 'Cuunfaa Afaan Oromoo');
  assert.equal(createdLesson.json.data.practicalExamples, 'Try the example');
  assert.equal(createdLesson.json.data.codeExamples, 'console.log("hello");');
  const updatedModule = await request(
    'PUT',
    `/modules/${createdModule.json.data._id}`,
    { title: 'Getting started updated', description: 'Updated module details' },
    adminToken,
  );
  assert.equal(updatedModule.status, 200);
  assert.equal(updatedModule.json.data.title, 'Getting started updated');
  const updatedLesson = await request(
    'PUT',
    `/lessons/${createdLesson.json.data._id}`,
    {
      englishContent: 'Updated English lesson content',
      oromoSummary: 'Cuunfaa Afaan Oromoo haaromfame',
      practicalExamples: 'Updated practical example',
    },
    adminToken,
  );
  assert.equal(updatedLesson.status, 200);
  assert.equal(updatedLesson.json.data.englishContent, 'Updated English lesson content');
  assert.equal(updatedLesson.json.data.oromoSummary, 'Cuunfaa Afaan Oromoo haaromfame');
  const updatedDraftCourse = await request(
    'PUT',
    `/courses/${draftCourseResponse.json.data._id}`,
    {
      title: 'Phase Four Draft Course',
      subtitle: 'Updated course subtitle',
      description: 'A course used to verify draft visibility.',
      category: 'General',
      duration: '3 weeks',
      level: 'Intermediate',
      language: 'Afaan Oromo and English',
      instructorName: 'Updated AMADE Instructor',
      whatStudentsWillLearn: ['Create and update LMS courses'],
    },
    adminToken,
  );
  assert.equal(updatedDraftCourse.status, 200);
  assert.equal(updatedDraftCourse.json.data.subtitle, 'Updated course subtitle');
  assert.equal(updatedDraftCourse.json.data.duration, '3 weeks');
  assert.equal(updatedDraftCourse.json.data.instructorName, 'Updated AMADE Instructor');
  const hiddenDraftCourse = await request('GET', '/courses?search=Phase%20Four%20Draft', undefined, null);
  assert.equal(hiddenDraftCourse.status, 200);
  assert.equal(hiddenDraftCourse.json.data.pagination.total, 0);
  const hiddenDraftDetails = await request(
    'GET',
    `/courses/${draftCourseResponse.json.data._id}`,
    undefined,
    null,
  );
  assert.equal(hiddenDraftDetails.status, 403);
  const anonymousEnrollmentStatus = await request(
    'GET',
    `/courses/${draftCourseResponse.json.data._id}/enrollment-status`,
    undefined,
    null,
  );
  assert.equal(anonymousEnrollmentStatus.status, 401);
  const adminEnrollmentStatus = await request(
    'GET',
    `/courses/${draftCourseResponse.json.data._id}/enrollment-status`,
    undefined,
    adminToken,
  );
  assert.equal(adminEnrollmentStatus.status, 403);
  const studentEnrollmentStatus = await request(
    'GET',
    `/courses/${course._id}/enrollment-status`,
  );
  assert.equal(studentEnrollmentStatus.status, 200);
  assert.equal(String(studentEnrollmentStatus.json.data.enrollment._id), String(enrollment._id));
  const hiddenDraftEnrollmentStatus = await request(
    'GET',
    `/courses/${draftCourseResponse.json.data._id}/enrollment-status`,
  );
  assert.equal(hiddenDraftEnrollmentStatus.status, 403);

  const invalidDraftPublish = await request('PUT', `/courses/${draftCourseResponse.json.data._id}`, {
    title: 'Phase Four Draft Course',
    description: 'A course used to verify draft visibility.',
    category: 'General',
    duration: '2 weeks',
    level: 'Beginner',
    status: 'published',
    isPublished: true,
    learningObjectives: [],
  }, adminToken);
  assert.equal(invalidDraftPublish.status, 400);

  const invalidImplicitPublish = await request('PUT', `/courses/${draftCourseResponse.json.data._id}`, {
    title: 'Phase Four Draft Course',
    description: 'A course used to verify draft visibility.',
    category: 'General',
    duration: '2 weeks',
    level: 'Beginner',
    isPublished: true,
    learningObjectives: [],
  }, adminToken);
  assert.equal(invalidImplicitPublish.status, 400);

  const validDraftPublish = await request('PUT', `/courses/${draftCourseResponse.json.data._id}`, {
    title: 'Phase Four Draft Course',
    description: 'A course used to verify draft visibility.',
    category: 'General',
    duration: '2 weeks',
    level: 'Beginner',
    status: 'published',
    isPublished: true,
    learningObjectives: ['Understand draft and published visibility.'],
  }, adminToken);
  assert.equal(validDraftPublish.status, 200);

  const unpublishedLesson = await request('POST', `/courses/${course._id}/lessons`, {
    title: 'Phase Four Draft Lesson',
    module: firstLesson.module,
    description: 'This lesson must remain inaccessible while drafted.',
    order: 3,
    isPublished: false,
  }, adminToken);
  assert.equal(unpublishedLesson.status, 201);
  const studentLessonList = await request('GET', `/students/courses/${course._id}/lessons`);
  assert.equal(studentLessonList.status, 200);
  assert.equal(studentLessonList.json.data.some(({ title }) => title === 'Phase Four Draft Lesson'), false);

  const invalidLessonPublish = await request('PUT', `/lessons/${unpublishedLesson.json.data._id}`, {
    isPublished: true,
  }, adminToken);
  assert.equal(invalidLessonPublish.status, 400);

  const filteredCatalog = await request('GET', '/courses?search=Integration&page=1&limit=1', undefined, null);
  assert.equal(filteredCatalog.status, 200);
  assert.equal(filteredCatalog.json.data.pagination.total, 1);
  assert.equal(filteredCatalog.json.data.data[0]._id, String(course._id));
  assert.equal(filteredCatalog.json.data.data[0].finalProject, undefined);

  const categorizedCatalog = await request(
    'GET',
    '/courses?category=General&level=beginner&page=1&limit=1',
    undefined,
    null,
  );
  assert.equal(categorizedCatalog.status, 200);
  assert.equal(categorizedCatalog.json.data.pagination.total, 1);

  const literalSearch = await request('GET', '/courses?search=.*', undefined, null);
  assert.equal(literalSearch.status, 200);
  assert.equal(literalSearch.json.data.pagination.total, 0);

  const comingSoonCourse = await Course.create({
    title: 'Coming Soon Visibility Test',
    slug: 'coming-soon-visibility-test',
    description: 'A course announced before enrollment opens.',
    status: 'coming_soon',
    isPublished: false,
  });
  const comingSoonCatalog = await request(
    'GET',
    '/courses?search=Coming%20Soon%20Visibility',
    undefined,
    null,
  );
  assert.equal(comingSoonCatalog.status, 200);
  assert.equal(comingSoonCatalog.json.data.pagination.total, 1);
  assert.equal(
    comingSoonCatalog.json.data.data[0]._id,
    String(comingSoonCourse._id),
  );
  const comingSoonDetails = await request(
    'GET',
    `/courses/${comingSoonCourse._id}`,
    undefined,
    null,
  );
  assert.equal(comingSoonDetails.status, 200);
  const unpublishedEnrollmentStatus = await request(
    'GET',
    `/courses/${comingSoonCourse._id}/enrollment-status`,
  );
  assert.equal(unpublishedEnrollmentStatus.status, 403);

  const invalidCatalogPage = await request('GET', '/courses?page=0&limit=1', undefined, null);
  assert.equal(invalidCatalogPage.status, 400);

  const orderedCourse = await Course.create({
    title: 'Module Order Test',
    slug: 'module-order-test',
    description: 'Verify module-first learning order',
    status: 'published',
    isPublished: true,
  });
  const firstModule = await CourseModule.create({
    course: orderedCourse._id,
    title: 'First Module',
    order: 1,
    isPublished: true,
  });
  const secondModule = await CourseModule.create({
    course: orderedCourse._id,
    title: 'Second Module',
    order: 2,
    isPublished: true,
  });
  await Lesson.create({
    course: orderedCourse._id,
    module: secondModule._id,
    title: 'Second Module Lesson',
    order: 1,
    isPublished: true,
  });
  await Lesson.create({
    course: orderedCourse._id,
    module: firstModule._id,
    title: 'First Module Lesson',
    order: 2,
    isPublished: true,
  });
  const orderingStudent = await User.create({
    name: 'Module Order Test Student',
    email: 'module-order-student@example.test',
    password: 'integration-test-password',
    role: 'student',
  });
  const orderingStudentToken = jwt.sign({ id: orderingStudent._id }, process.env.JWT_SECRET);
  await Enrollment.create({
    student: orderingStudent._id,
    course: orderedCourse._id,
    status: 'active',
  });
  const moduleOrderedLessons = await getOrderedPublishedLessons(orderedCourse._id);
  assert.deepEqual(moduleOrderedLessons.map(({ title }) => title), [
    'First Module Lesson',
    'Second Module Lesson',
  ]);
  const orderedLessonView = await request(
    'GET',
    `/students/courses/${orderedCourse._id}/lessons`,
    undefined,
    orderingStudentToken,
  );
  assert.equal(orderedLessonView.status, 200);
  assert.equal(orderedLessonView.json.data[0].isLocked, false);
  assert.equal(orderedLessonView.json.data[1].isLocked, true);

  const privatePreview = await request('GET', `/courses/${course._id}`, undefined, null);
  assert.equal(privatePreview.status, 200);
  assert.equal(privatePreview.json.data.curriculumPreview, undefined);
  assert.equal(privatePreview.json.data.finalProject, undefined);
  assert.deepEqual(privatePreview.json.data.learningObjectives, ['Understand course fundamentals']);
  assert.deepEqual(privatePreview.json.data.prerequisites, ['Basic computer skills']);

  const unpublishedModule = await CourseModule.create({
    course: course._id,
    title: 'Private Module',
    order: 2,
    isPublished: false,
  });
  await Lesson.create({
    course: course._id,
    module: unpublishedModule._id,
    title: 'Private Lesson',
    order: 1,
    content: 'Private lesson content',
    isPublished: true,
  });
  course.isCurriculumPublic = true;
  await course.save();

  const publicPreview = await request('GET', `/courses/${course._id}`, undefined, null);
  assert.equal(publicPreview.status, 200);
  const previewLessons = publicPreview.json.data.curriculumPreview.flatMap(({ lessons }) => lessons);
  assert.deepEqual(
    publicPreview.json.data.curriculumPreview.map(({ title }) => title),
    ['Module One'],
  );
  assert.deepEqual(previewLessons.map(({ title }) => title), ['Quiz Lesson', 'Following Lesson']);
  assert.equal(previewLessons[0].content, undefined);

  const lockedLessons = await request('GET', `/students/courses/${course._id}/lessons`);
  assert.equal(lockedLessons.status, 200);
  const hiddenLesson = lockedLessons.json.data.find(({ _id }) => _id === String(secondLesson._id));
  assert.equal(hiddenLesson.isLocked, true);
  assert.equal(hiddenLesson.content, undefined);
  assert.equal(hiddenLesson.englishContent, undefined);
  assert.equal(hiddenLesson.introduction, undefined);
  assert.equal(hiddenLesson.stepByStep, undefined);
  assert.equal(hiddenLesson.commonMistakes, undefined);
  assert.equal(hiddenLesson.codeLineExplanations, undefined);
  assert.equal(hiddenLesson.oromoSummary, undefined);

  const bypassProgress = await request('PUT', `/enrollments/${enrollment._id}/progress`, {
    completedLessons: [String(firstLesson._id), String(secondLesson._id)],
  });
  assert.equal(bypassProgress.status, 403);

  const completeLockedLesson = await request('PUT', `/students/lessons/${secondLesson._id}/complete`, {});
  assert.equal(completeLockedLesson.status, 403);

  const attempt = await request('POST', `/quizzes/lessons/${firstLesson._id}/submit`, {
    answers: quiz.questions.map(({ _id }) => ({ questionId: String(_id), selectedIndex: 1 })),
    score: 0,
  });
  assert.equal(attempt.status, 200);
  assert.equal(attempt.json.data.score, 100);
  assert.equal(attempt.json.data.passed, true);

  const unlockedLessons = await request('GET', `/students/courses/${course._id}/lessons`);
  const unlockedLesson = unlockedLessons.json.data.find(({ _id }) => _id === String(secondLesson._id));
  assert.equal(unlockedLesson.isLocked, false);
  assert.equal(unlockedLesson.commonMistakes, 'A private locked lesson mistake note.');
  assert.equal(unlockedLesson.codeLineExplanations, 'A private locked code explanation.');
  const updatedPosition = await request('GET', '/enrollments/my-courses');
  assert.equal(String(updatedPosition.json.data[0].currentLesson._id), String(secondLesson._id));
  const prematureCertificateRequest = await request(
    'POST',
    `/students/courses/${course._id}/certificate`,
    {},
  );
  assert.equal(prematureCertificateRequest.status, 403);

  const completed = await request('PUT', `/students/lessons/${secondLesson._id}/complete`, {});
  assert.equal(completed.status, 200);
  assert.equal(completed.json.data.progress, 100);
  assert.equal(completed.json.data.status, 'completed');
  assert.equal(String(completed.json.data.currentLesson), String(secondLesson._id));

  const certificateRequest = await request('POST', `/students/courses/${course._id}/certificate`, {});
  assert.equal(certificateRequest.status, 202);
  assert.equal(certificateRequest.json.data.status, 'pending');

  const certificateStatus = await request('GET', `/students/courses/${course._id}/certificate/status`);
  assert.equal(certificateStatus.status, 200);
  assert.equal(certificateStatus.json.data.status, 'pending');
  const pendingNotifications = await request('GET', '/notifications?limit=20');
  assert.equal(pendingNotifications.status, 200);
  assert.ok(pendingNotifications.json.data.notifications.some(({ type }) => type === 'certificate_pending'));
  const pendingNotification = pendingNotifications.json.data.notifications.find(({ type }) => type === 'certificate_pending');
  const markedRead = await request(
    'PATCH',
    `/notifications/${pendingNotification._id}/read`,
    {},
  );
  assert.equal(markedRead.status, 200);
  assert.equal(markedRead.json.data.isRead, true);
  const reminderSent = await request(
    'POST',
    '/notifications/learning-reminder',
    { enrollmentId: enrollment._id, message: 'Continue your course lesson today.' },
    adminToken,
  );
  assert.equal(reminderSent.status, 201);
  const pendingCertificateDownload = await request(
    'GET',
    `/students/courses/${course._id}/certificate/download`,
  );
  assert.equal(pendingCertificateDownload.status, 404);
  const adminSelfIssueAttempt = await request(
    'POST',
    `/students/courses/${course._id}/certificate`,
    {},
    adminToken,
  );
  assert.equal(adminSelfIssueAttempt.status, 403);
  const certificateRequestId = (await CertificateRequest.findOne({
    student: student._id,
    course: course._id,
  }))._id;
  const studentApprovalAttempt = await request(
    'PATCH',
    `/certificates/requests/${certificateRequestId}/approve`,
    {},
  );
  assert.equal(studentApprovalAttempt.status, 403);

  const pendingCertificateRequests = await request(
    'GET',
    '/certificates/requests?status=pending',
    undefined,
    adminToken,
  );
  assert.equal(pendingCertificateRequests.status, 200);
  assert.equal(pendingCertificateRequests.json.data[0].review.progress, 100);
  assert.equal(pendingCertificateRequests.json.data[0].review.eligible, true);
  assert.equal(pendingCertificateRequests.json.data[0].review.completedRequiredLessons, 2);
  assert.equal(pendingCertificateRequests.json.data[0].review.requiredLessons[0].quizAttempts.length, 1);
  const missingRejectionReason = await request(
    'PATCH',
    `/certificates/requests/${certificateRequestId}/reject`,
    {},
    adminToken,
  );
  assert.equal(missingRejectionReason.status, 400);
  const rejectedCertificateRequest = await request(
    'PATCH',
    `/certificates/requests/${certificateRequestId}/reject`,
    { rejectionReason: 'Please confirm your student profile details.' },
    adminToken,
  );
  assert.equal(rejectedCertificateRequest.status, 200);
  const rejectedCertificateStatus = await request(
    'GET',
    `/students/courses/${course._id}/certificate/status`,
  );
  assert.equal(rejectedCertificateStatus.json.data.status, 'rejected');
  assert.equal(
    rejectedCertificateStatus.json.data.rejectionReason,
    'Please confirm your student profile details.',
  );
  const resubmittedCertificateRequest = await request(
    'POST',
    `/students/courses/${course._id}/certificate`,
    {},
  );
  assert.equal(resubmittedCertificateRequest.status, 202);
  assert.equal(resubmittedCertificateRequest.json.data.status, 'pending');

  const approvedCertificate = await request(
    'PATCH',
    `/certificates/requests/${certificateRequestId}/approve`,
    {},
    adminToken,
  );
  assert.equal(approvedCertificate.status, 200);
  assert.match(approvedCertificate.json.data.certificateNumber, /^AMADE-[A-F0-9]{32}$/);
  const duplicateApproval = await request(
    'PATCH',
    `/certificates/requests/${certificateRequestId}/approve`,
    {},
    adminToken,
  );
  assert.equal(duplicateApproval.status, 409);

  const approvedStatus = await request(
    'GET',
    `/students/courses/${course._id}/certificate/status`,
  );
  assert.equal(approvedStatus.json.data.status, 'approved');
  assert.equal(approvedStatus.json.data.certificate.verificationCode.length, 32);
  assert.notEqual(
    approvedStatus.json.data.certificate.verificationCode,
    approvedStatus.json.data.certificate.certificateNumber,
  );
  const certificateRecord = await Certificate.findOne({ student: student._id, course: course._id });
  assert.equal(String(certificateRecord.certificateRequest), String(certificateRequestId));

  const profileCertificateRequests = await request('GET', '/students/certificates');
  assert.equal(profileCertificateRequests.status, 200);
  assert.equal(profileCertificateRequests.json.data.length, 1);
  assert.equal(profileCertificateRequests.json.data[0].status, 'approved');
  assert.equal(profileCertificateRequests.json.data[0].certificate.verificationCode, undefined);

  const publicCertificate = await request(
    'GET',
    `/certificates/verify/${approvedStatus.json.data.certificate.certificateNumber}?code=${approvedStatus.json.data.certificate.verificationCode}`,
    undefined,
    null,
  );
  assert.equal(publicCertificate.status, 200);
  assert.equal(publicCertificate.json.data.studentName, student.name);
  assert.equal(publicCertificate.json.data.email, undefined);
  assert.equal(publicCertificate.json.data.verificationCode, undefined);
  const oldVerificationUrl = await request(
    'GET',
    `/certificates/verify/${approvedStatus.json.data.certificate.certificateNumber}`,
    undefined,
    null,
  );
  assert.equal(oldVerificationUrl.status, 200);
  const invalidVerificationCode = await request(
    'GET',
    `/certificates/verify/${approvedStatus.json.data.certificate.certificateNumber}?code=${'0'.repeat(32)}`,
    undefined,
    null,
  );
  assert.equal(invalidVerificationCode.status, 404);

  const pdfResponse = await fetch(
    `${baseUrl}/students/courses/${course._id}/certificate/download`,
    { headers: { Authorization: `Bearer ${studentToken}` } },
  );
  assert.equal(pdfResponse.status, 200);
  assert.match(pdfResponse.headers.get('content-type'), /application\/pdf/);
  assert.match(pdfResponse.headers.get('content-disposition'), /AMADE-[A-F0-9]{32}\.pdf/);
  const pdfBytes = Buffer.from(await pdfResponse.arrayBuffer());
  assert.equal(pdfBytes.subarray(0, 4).toString(), '%PDF');
  assert.equal(await Certificate.countDocuments({ student: student._id, course: course._id }), 1);
  const repeatedCertificateRequest = await request(
    'POST',
    `/students/courses/${course._id}/certificate`,
    {},
  );
  assert.equal(repeatedCertificateRequest.status, 200);
  assert.equal(
    repeatedCertificateRequest.json.data.certificateNumber,
    approvedStatus.json.data.certificate.certificateNumber,
  );

  const invalidCourse = await request('POST', '/enrollments', { courseId: 'not-an-object-id' });
  assert.equal(invalidCourse.status, 400);
  const missingCourse = await request('POST', '/enrollments', {
    courseId: String(new mongoose.Types.ObjectId()),
  });
  assert.equal(missingCourse.status, 404);

  const invalidRegistration = await request('POST', '/auth/register', {
    name: 'A',
    email: 'not-an-email',
    password: 'weak',
    acceptedTerms: false,
  }, null);
  assert.equal(invalidRegistration.status, 400);

  const registration = await request('POST', '/auth/register', {
    name: 'Persistent Test Student',
    email: 'persistent-test-student@example.test',
    password: 'PersistentTest123',
    acceptedTerms: true,
  }, null);
  assert.equal(registration.status, 201);
  const duplicateRegistration = await request('POST', '/auth/register', {
    name: 'Persistent Test Student',
    email: 'persistent-test-student@example.test',
    password: 'PersistentTest123',
    acceptedTerms: true,
  }, null);
  assert.equal(duplicateRegistration.status, 409);

  const login = await request('POST', '/auth/login', {
    email: 'persistent-test-student@example.test',
    password: 'PersistentTest123',
  }, null);
  assert.equal(login.status, 200);
  const persistentStudentToken = login.json.data.token;

  const draftCourse = await Course.create({
    title: 'Unpublished Enrollment Test',
    slug: 'unpublished-enrollment-test',
    description: 'A course that is not open for enrollment',
    status: 'draft',
    isPublished: false,
  });
  const unpublishedEnrollment = await request(
    'POST',
    '/enrollments',
    { courseId: draftCourse._id },
    persistentStudentToken,
  );
  assert.equal(unpublishedEnrollment.status, 403);

  const createdEnrollment = await request('POST', '/enrollments', { courseId: course._id }, persistentStudentToken);
  assert.equal(createdEnrollment.status, 201);
  assert.equal(String(createdEnrollment.json.data.student), String(registration.json.data.user._id));
  assert.equal(String(createdEnrollment.json.data.currentLesson), String(firstLesson._id));
  assert.equal(String(createdEnrollment.json.data.currentModule), String(firstLesson.module || ''));

  const duplicateEnrollment = await request('POST', '/enrollments', { courseId: course._id }, persistentStudentToken);
  assert.equal(duplicateEnrollment.status, 409);

  const myCourses = await request('GET', '/enrollments/my-courses', undefined, persistentStudentToken);
  assert.equal(myCourses.status, 200);
  assert.equal(myCourses.json.data.length, 1);
  assert.equal(myCourses.json.data[0].requiredLessonCount, 2);
  assert.equal(myCourses.json.data[0].completedLessonCount, 0);
  assert.equal(String(myCourses.json.data[0].currentLesson._id), String(firstLesson._id));
  assert.equal(String(myCourses.json.data[0].currentModule._id), String(firstLesson.module));

  const crossStudentEnrollment = await request(
    'GET',
    `/enrollments/${enrollment._id}`,
    undefined,
    persistentStudentToken,
  );
  assert.equal(crossStudentEnrollment.status, 403);
  const crossStudentPosition = await request(
    'PUT',
    `/enrollments/${enrollment._id}/progress`,
    { currentLesson: firstLesson._id },
    persistentStudentToken,
  );
  assert.equal(crossStudentPosition.status, 403);

  const savedPosition = await request(
    'PUT',
    `/enrollments/${createdEnrollment.json.data._id}/progress`,
    { currentLesson: firstLesson._id },
    persistentStudentToken,
  );
  assert.equal(savedPosition.status, 200);
  assert.equal(String(savedPosition.json.data.currentLesson), String(firstLesson._id));
  assert.ok(savedPosition.json.data.lastActivityAt);

  await Enrollment.updateOne({ _id: createdEnrollment.json.data._id }, { $set: { progress: 75 } });
  const legacyMyCourses = await request('GET', '/enrollments/my-courses', undefined, persistentStudentToken);
  assert.equal(legacyMyCourses.status, 200);
  assert.equal(legacyMyCourses.json.data[0].progress, 0);
  const legacyProgress = await request('GET', '/students/progress', undefined, persistentStudentToken);
  assert.equal(legacyProgress.status, 200);
  assert.equal(legacyProgress.json.data[0].progress, 0);
  assert.equal((await Enrollment.findById(createdEnrollment.json.data._id)).progress, 75);

  const lockedPosition = await request(
    'PUT',
    `/enrollments/${createdEnrollment.json.data._id}/progress`,
    { currentLesson: secondLesson._id },
    persistentStudentToken,
  );
  assert.equal(lockedPosition.status, 403);

  const logout = await request('POST', '/auth/logout', {}, persistentStudentToken);
  assert.equal(logout.status, 200);
  const loginAgain = await request('POST', '/auth/login', {
    email: 'persistent-test-student@example.test',
    password: 'PersistentTest123',
  }, null);
  assert.equal(loginAgain.status, 200);
  const persistedCourses = await request('GET', '/enrollments/my-courses', undefined, loginAgain.json.data.token);
  assert.equal(persistedCourses.status, 200);
  assert.equal(persistedCourses.json.data.length, 1);
  assert.equal(String(persistedCourses.json.data[0].currentLesson._id), String(firstLesson._id));
  assert.equal(persistedCourses.json.data[0].progress, 0);
  const persistedHistory = await request(
    'GET',
    '/students/learning-history?limit=20',
    undefined,
    loginAgain.json.data.token,
  );
  assert.ok(persistedHistory.json.data.activities.some(({ activityType }) => activityType === 'enrolled'));
  assert.ok(persistedHistory.json.data.activities.some(({ activityType }) => activityType === 'lesson_started'));

  const invalidQuiz = await request('POST', `/quizzes/${firstLesson._id}`, {
    questions: [{
      prompt: 'Invalid question type',
      type: 'unsupported',
      options: ['A', 'B'],
      correctOptionIndex: 0,
    }],
  }, adminToken);
  assert.equal(invalidQuiz.status, 400);

  const savedQuiz = await request('POST', `/quizzes/${firstLesson._id}`, {
    title: 'Configurable quiz',
    passScore: 100,
    maxAttempts: 2,
    questions: [
      {
        prompt: 'Is this true?',
        type: 'true_false',
        options: ['True', 'False'],
        correctOptionIndex: 0,
      },
      {
        prompt: 'Choose the correct option.',
        type: 'multiple_choice',
        options: ['Incorrect', 'Correct', 'Another option'],
        correctOptionIndex: 1,
      },
    ],
  }, adminToken);
  assert.equal(savedQuiz.status, 201);
  assert.equal(savedQuiz.json.data.questions.length, 2);
  assert.equal(savedQuiz.json.data.maxAttempts, 2);

  const studentQuiz = await request('GET', `/quizzes/${firstLesson._id}`, undefined, loginAgain.json.data.token);
  assert.equal(studentQuiz.status, 200);
  assert.equal(studentQuiz.json.data.maxAttempts, 2);
  assert.equal(studentQuiz.json.data.questions[0].correctOptionIndex, undefined);
  assert.equal(studentQuiz.json.data.questions[1].correctOptionIndex, undefined);

  const wrongAnswers = studentQuiz.json.data.questions.map(({ _id }) => ({
    questionId: String(_id),
    selectedIndex: 1,
  }));
  const firstQuizAttempt = await request(
    'POST',
    `/quizzes/lessons/${firstLesson._id}/submit`,
    { answers: wrongAnswers, score: 100, passed: true },
    loginAgain.json.data.token,
  );
  assert.equal(firstQuizAttempt.status, 200);
  assert.equal(firstQuizAttempt.json.data.passed, false);
  assert.equal(firstQuizAttempt.json.data.attemptsUsed, 1);
  assert.equal(firstQuizAttempt.json.data.attemptsRemaining, 1);

  const secondQuizAttempt = await request(
    'POST',
    `/quizzes/lessons/${firstLesson._id}/submit`,
    { answers: wrongAnswers },
    loginAgain.json.data.token,
  );
  assert.equal(secondQuizAttempt.status, 200);
  assert.equal(secondQuizAttempt.json.data.attemptsRemaining, 0);

  const exhaustedQuizAttempt = await request(
    'POST',
    `/quizzes/lessons/${firstLesson._id}/submit`,
    { answers: wrongAnswers },
    loginAgain.json.data.token,
  );
  assert.equal(exhaustedQuizAttempt.status, 429);

  const visibleQuizLessons = await request(
    'GET',
    `/students/courses/${course._id}/lessons`,
    undefined,
    loginAgain.json.data.token,
  );
  const visibleFirstLesson = visibleQuizLessons.json.data.find(({ _id }) => _id === String(firstLesson._id));
  assert.equal(visibleFirstLesson.quizAttemptsUsed, 2);
  assert.equal(visibleFirstLesson.quiz.maxAttempts, 2);
  assert.equal(visibleFirstLesson.quiz.questions[0].correctOptionIndex, undefined);

  const optionalLesson = await Lesson.create({
    course: course._id,
    module: firstLesson.module,
    title: 'Optional lesson',
    order: 3,
    content: 'Optional material',
    isPublished: true,
    isRequired: false,
  });
  assert.equal(firstLesson.isRequired, true);
  const finalRequiredLesson = await Lesson.create({
    course: course._id,
    module: firstLesson.module,
    title: 'Final required lesson',
    order: 4,
    content: 'Required material after optional lesson',
    isPublished: true,
  });
  const progressionStudent = await User.create({
    name: 'Optional Progression Student',
    email: 'optional-progression@example.test',
    password: 'integration-test-password',
    role: 'student',
  });
  const progressionToken = jwt.sign({ id: progressionStudent._id }, process.env.JWT_SECRET);
  const progressionEnrollment = await Enrollment.create({
    student: progressionStudent._id,
    course: course._id,
    status: 'active',
    completedLessons: [firstLesson._id, secondLesson._id],
  });
  const savedQuizDocument = await Quiz.findOne({ lesson: firstLesson._id });
  await QuizAttempt.create({
    quiz: savedQuizDocument._id,
    lesson: firstLesson._id,
    student: progressionStudent._id,
    course: course._id,
    score: 100,
    points: 2,
    maxScore: 2,
    passed: true,
    answers: savedQuizDocument.questions.map((question) => ({
      questionId: String(question._id),
      selectedIndex: question.correctOptionIndex,
      isCorrect: true,
    })),
  });

  const optionalProgression = await request(
    'GET',
    `/students/courses/${course._id}/lessons`,
    undefined,
    progressionToken,
  );
  const visibleOptionalLesson = optionalProgression.json.data.find(({ _id }) => _id === String(optionalLesson._id));
  const visibleFinalRequiredLesson = optionalProgression.json.data.find(({ _id }) => _id === String(finalRequiredLesson._id));
  assert.equal(visibleOptionalLesson.isRequired, false);
  assert.equal(visibleOptionalLesson.isLocked, false);
  assert.equal(visibleFinalRequiredLesson.isLocked, false);

  const completedAfterOptional = await request(
    'PUT',
    `/students/lessons/${finalRequiredLesson._id}/complete`,
    {},
    progressionToken,
  );
  assert.equal(completedAfterOptional.status, 200);
  assert.equal(completedAfterOptional.json.data.progress, 100);
  assert.equal(completedAfterOptional.json.data.status, 'completed');
  assert.equal(completedAfterOptional.json.data.completedLessons.some((id) => String(id) === String(optionalLesson._id)), false);
  const optionalLessonCertificateRequest = await request(
    'POST',
    `/students/courses/${course._id}/certificate`,
    {},
    progressionToken,
  );
  assert.equal(optionalLessonCertificateRequest.status, 202);
  assert.equal(optionalLessonCertificateRequest.json.data.status, 'pending');
  const otherStudentCertificateDownload = await fetch(
    `${baseUrl}/students/courses/${course._id}/certificate/download`,
    { headers: { Authorization: `Bearer ${progressionToken}` } },
  );
  assert.equal(otherStudentCertificateDownload.status, 404);

  const savedBookmark = await request(
    'PUT',
    `/students/lessons/${optionalLesson._id}/bookmark`,
    { isBookmarked: true },
    progressionToken,
  );
  assert.equal(savedBookmark.status, 200);
  assert.equal(savedBookmark.json.data.isBookmarked, true);

  const savedNote = await request(
    'PUT',
    `/students/lessons/${optionalLesson._id}/note`,
    { note: 'Review this concept before the final assessment.' },
    progressionToken,
  );
  assert.equal(savedNote.status, 200);
  assert.equal(savedNote.json.data.note, 'Review this concept before the final assessment.');

  const personalLessonView = await request(
    'GET',
    `/students/courses/${course._id}/lessons`,
    undefined,
    progressionToken,
  );
  const savedPersonalLesson = personalLessonView.json.data.find(({ _id }) => _id === String(optionalLesson._id));
  assert.equal(savedPersonalLesson.isBookmarked, true);
  assert.equal(savedPersonalLesson.personalNote, 'Review this concept before the final assessment.');

  const anotherStudentNote = await request(
    'PUT',
    `/students/lessons/${optionalLesson._id}/note`,
    { note: 'This note belongs to a different student.' },
    studentToken,
  );
  assert.equal(anotherStudentNote.status, 200);
  const progressionLessonViewAfterOtherStudentEdit = await request(
    'GET',
    `/students/courses/${course._id}/lessons`,
    undefined,
    progressionToken,
  );
  assert.equal(
    progressionLessonViewAfterOtherStudentEdit.json.data.find(({ _id }) => _id === String(optionalLesson._id)).personalNote,
    'Review this concept before the final assessment.',
  );

  const history = await request(
    'GET',
    `/students/learning-history?limit=20&studentId=${student._id}`,
    undefined,
    progressionToken,
  );
  assert.equal(history.status, 200);
  assert.ok(history.json.data.activities.some(({ activityType }) => activityType === 'lesson_completed'));
  assert.ok(history.json.data.activities.some(({ activityType }) => activityType === 'bookmark_added'));
  assert.ok(history.json.data.activities.some(({ activityType }) => activityType === 'note_saved'));
  assert.ok(history.json.data.activities.every(({ student: activityStudentId }) => (
    String(activityStudentId) === String(progressionStudent._id)
  )));

  const progressSummary = await request('GET', '/enrollments/my-courses', undefined, progressionToken);
  assert.equal(progressSummary.status, 200);
  assert.equal(progressSummary.json.data[0].completedLessonCount, 3);
  assert.equal(progressSummary.json.data[0].requiredLessonCount, 3);
  assert.equal(progressSummary.json.data[0].progress, 100);
  assert.equal(progressSummary.json.data[0].status, 'completed');

  const outsider = await User.create({
    name: 'Unenrolled Learning Tools User',
    email: 'unenrolled-tools@example.test',
    password: 'integration-test-password',
    role: 'student',
  });
  const outsiderToken = jwt.sign({ id: outsider._id }, process.env.JWT_SECRET);
  const rejectedBookmark = await request(
    'PUT',
    `/students/lessons/${optionalLesson._id}/bookmark`,
    { isBookmarked: true },
    outsiderToken,
  );
  assert.equal(rejectedBookmark.status, 403);

  await Lesson.collection.updateOne({ _id: optionalLesson._id }, { $unset: { isRequired: '' } });
  const legacyRequiredLessons = await getRequiredPublishedLessons(course._id);
  assert.ok(legacyRequiredLessons.some(({ _id }) => String(_id) === String(optionalLesson._id)));

  const deletableCourse = await Course.create({
    title: 'Safe Course Deletion Test',
    slug: 'safe-course-deletion-test',
    description: 'Verify course deletion permission and data preservation.',
  });
  const unauthorizedDelete = await request(
    'DELETE',
    `/courses/${deletableCourse._id}`,
    undefined,
    adminToken,
  );
  assert.equal(unauthorizedDelete.status, 403);

  const superAdmin = await User.create({
    name: 'LMS Test Super Admin',
    email: 'lms-test-super-admin@example.test',
    password: 'integration-test-password',
    role: 'super_admin',
  });
  const superAdminToken = jwt.sign({ id: superAdmin._id }, process.env.JWT_SECRET);
  const protectedCourseDelete = await request(
    'DELETE',
    `/courses/${course._id}`,
    undefined,
    superAdminToken,
  );
  assert.equal(protectedCourseDelete.status, 409);
  assert.ok(await Course.exists({ _id: course._id }));

  const deletedEmptyCourse = await request(
    'DELETE',
    `/courses/${deletableCourse._id}`,
    undefined,
    superAdminToken,
  );
  assert.equal(deletedEmptyCourse.status, 200);
  assert.equal(await Course.exists({ _id: deletableCourse._id }), null);
});
