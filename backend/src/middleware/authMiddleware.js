const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { sendError } = require('../utils/apiResponse');

const protect = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  const tokenFromHeader = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.split(' ')[1]
    : null;
  const token = req.cookies?.token || tokenFromHeader;

  if (!token) {
    return sendError(res, 'Not authorized, token missing.', 401);
  }

  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    return sendError(res, 'Authentication configuration is missing.', 500);
  }

  let decoded;
  try {
    decoded = jwt.verify(token, jwtSecret);
  } catch (error) {
    return sendError(res, 'Invalid or expired token.', 401);
  }

  let user;
  try {
    user = await User.findById(decoded.id || decoded.sub || decoded._id).select('-password');
  } catch (error) {
    return next(error);
  }

  if (!user) {
    return sendError(res, 'User not found.', 404);
  }

  if (!user.isActive) {
    return sendError(res, 'This account is inactive.', 401);
  }

  req.user = user;
  return next();
};

const authorize = (...allowedRoles) => (req, res, next) => {
  if (!req.user) {
    return sendError(res, 'Authentication required.', 401);
  }

  if (!allowedRoles.includes(req.user.role)) {
    return sendError(res, 'Forbidden: insufficient permissions.', 403);
  }

  next();
};

module.exports = { protect, authorize };
