const express = require('express');
const {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  sendLearningReminder,
} = require('../controllers/notificationController');
const { protect, authorize } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/', protect, getNotifications);
router.patch('/read-all', protect, markAllNotificationsRead);
router.patch('/:notificationId/read', protect, markNotificationRead);
router.post('/learning-reminder', protect, authorize('admin', 'super_admin'), sendLearningReminder);

module.exports = router;
