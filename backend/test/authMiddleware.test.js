const assert = require('node:assert/strict');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const User = require('../src/models/User');
const { protect } = require('../src/middleware/authMiddleware');

test('database lookup errors are passed to Express instead of returned as unauthorized', async () => {
  const originalJwtSecret = process.env.JWT_SECRET;
  const originalFindById = User.findById;
  const jwtSecret = 'auth-middleware-test-secret';
  process.env.JWT_SECRET = jwtSecret;

  User.findById = () => ({
    select: async () => {
      throw new Error('Database unavailable');
    },
  });

  const req = {
    headers: {
      authorization: `Bearer ${jwt.sign({ id: '507f1f77bcf86cd799439011' }, jwtSecret)}`,
    },
    cookies: {},
  };
  const res = {
    statusCode: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json() {
      return this;
    },
  };
  let forwardedError;

  try {
    await protect(req, res, (error) => {
      forwardedError = error;
    });
  } finally {
    User.findById = originalFindById;
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }
  }

  assert.equal(forwardedError?.message, 'Database unavailable');
  assert.equal(res.statusCode, null);
});
