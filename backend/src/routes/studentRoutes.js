const express = require('express');
const {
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
} = require('../controllers/studentController');
const { protect, authorize } = require('../middleware/authMiddleware');
const validateRequest = require('../middleware/validateMiddleware');
const { updateProfileValidator } = require('../validators/studentValidator');
const {
  requestCertificate,
  getCertificateRequestStatus,
  getMyCertificateRequests,
  downloadCertificate,
} = require('../controllers/certificateController');

const router = express.Router();

router.get('/admin', protect, authorize('admin', 'super_admin'), getAdminStudents);
router.get('/admin/:id', protect, authorize('admin', 'super_admin'), getAdminStudentById);
router.patch('/admin/:id/status', protect, authorize('admin', 'super_admin'), updateAdminStudentStatus);
router.get('/profile', protect, authorize('student'), getProfile);
router.put('/profile', protect, authorize('student'), updateProfileValidator, validateRequest, updateProfile);
router.get('/dashboard', protect, authorize('student'), getDashboard);
router.get('/courses', protect, authorize('student'), getAvailableCourses);
router.get('/my-courses', protect, authorize('student'), getMyCourses);
router.get('/certificates', protect, authorize('student'), getMyCertificateRequests);
router.post('/courses/:courseId/certificate', protect, authorize('student'), requestCertificate);
router.get('/courses/:courseId/certificate/status', protect, authorize('student'), getCertificateRequestStatus);
router.get('/courses/:courseId/certificate/download', protect, authorize('student'), downloadCertificate);
router.get('/courses/:courseId/lessons', protect, authorize('student'), getCourseLessons);
router.get('/learning-history', protect, authorize('student'), getLearningHistory);
router.get('/progress', protect, authorize('student'), getProgress);
router.put('/lessons/:lessonId/bookmark', protect, authorize('student'), updateLessonBookmark);
router.put('/lessons/:lessonId/note', protect, authorize('student'), updateLessonNote);
router.put('/lessons/:lessonId/complete', protect, authorize('student'), markLessonComplete);

module.exports = router;
