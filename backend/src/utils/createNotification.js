const Notification = require('../models/Notification');

const createNotification = async ({ recipient, type, title, message, link = '' }) => {
  if (!recipient) return null;
  return Notification.create({ recipient, type, title, message, link });
};

module.exports = createNotification;
