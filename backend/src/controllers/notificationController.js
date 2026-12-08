const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const Enrollment = require('../models/Enrollment');
const asyncHandler = require('../utils/asyncHandler');
const { sendSuccess, sendError } = require('../utils/apiResponse');

const getNotifications = asyncHandler(async (req, res) => {
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 20);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    return sendError(res, 'Page must be positive and limit must be between 1 and 50.', 400);
  }

  const filter = { recipient: req.user._id };
  if (req.query.unreadOnly === 'true') filter.isRead = false;

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ recipient: req.user._id, isRead: false }),
  ]);

  return sendSuccess(res, 'Notifications fetched successfully.', {
    notifications,
    unreadCount,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
});

const markNotificationRead = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.notificationId)) {
    return sendError(res, 'Invalid notification id.', 400);
  }

  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.notificationId, recipient: req.user._id },
    { $set: { isRead: true } },
    { new: true, runValidators: true },
  );
  if (!notification) return sendError(res, 'Notification not found.', 404);
  return sendSuccess(res, 'Notification marked as read.', notification);
});

const markAllNotificationsRead = asyncHandler(async (req, res) => {
  const result = await Notification.updateMany(
    { recipient: req.user._id, isRead: false },
    { $set: { isRead: true } },
  );
  return sendSuccess(res, 'Notifications marked as read.', { modifiedCount: result.modifiedCount });
});

const sendLearningReminder = asyncHandler(async (req, res) => {
  const enrollmentId = req.body?.enrollmentId;
  if (!mongoose.isValidObjectId(enrollmentId)) {
    return sendError(res, 'A valid enrollment id is required.', 400);
  }
  const message = String(req.body?.message || '').trim();
  if (!message || message.length > 1000) {
    return sendError(res, 'Reminder message must contain 1 to 1000 characters.', 400);
  }

  const enrollment = await Enrollment.findById(enrollmentId)
    .populate('student', '_id')
    .populate('course', 'title');
  if (!enrollment) return sendError(res, 'Enrollment not found.', 404);

  const notification = await Notification.create({
    recipient: enrollment.student._id,
    type: 'learning_reminder',
    title: 'Learning reminder',
    message,
    link: `/academy/${enrollment.course?._id || enrollment.course}`,
  });
  return sendSuccess(res, 'Learning reminder sent.', notification, 201);
});

module.exports = {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  sendLearningReminder,
};
