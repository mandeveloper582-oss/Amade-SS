const { body } = require('express-validator');

const courseValidator = [
  body('title').trim().notEmpty().withMessage('Course title is required.'),
  body('subtitle').optional({ nullable: true }).isString().trim().isLength({ max: 220 }).withMessage('Subtitle must be 220 characters or fewer.'),
  body('description').trim().notEmpty().withMessage('Course description is required.'),
  body('status').optional().isIn(['draft', 'coming_soon', 'published', 'archived']).withMessage('Invalid course status.'),
  body('thumbnail').optional({ nullable: true }).isString().withMessage('Thumbnail must be a URL string.'),
  body('category').optional({ nullable: true }).isString().trim().withMessage('Category must be text.'),
  body('duration').optional({ nullable: true }).isString().trim().withMessage('Duration must be text.'),
  body('level').optional({ nullable: true }).isString().trim().withMessage('Level must be text.'),
  body('language').optional({ nullable: true }).isString().trim().withMessage('Language must be text.'),
  body('instructorName').optional({ nullable: true }).isString().trim().isLength({ max: 160 }).withMessage('Instructor name must be 160 characters or fewer.'),
  body('price').optional().isFloat({ min: 0 }).withMessage('Price must be zero or greater.'),
  body('isPublished').optional().isBoolean().withMessage('isPublished must be a boolean.'),
  body('isCurriculumPublic').optional().isBoolean().withMessage('isCurriculumPublic must be a boolean.'),
  body('technologies').optional().isArray().withMessage('Technologies must be a list.'),
  body('technologies.*').optional().isString().trim().withMessage('Each technology must be text.'),
  body('learningObjectives').optional().isArray().withMessage('Learning objectives must be a list.'),
  body('learningObjectives.*').optional().isString().trim().withMessage('Each learning objective must be text.'),
  body('whatStudentsWillLearn').optional().isArray().withMessage('What students will learn must be a list.'),
  body('whatStudentsWillLearn.*').optional().isString().trim().withMessage('Each what-students-will-learn item must be text.'),
  body('prerequisites').optional().isArray().withMessage('Prerequisites must be a list.'),
  body('prerequisites.*').optional().isString().trim().withMessage('Each prerequisite must be text.'),
];

module.exports = { courseValidator };
