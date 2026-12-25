import { Router } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import { findSystemSetting, listSystemSettings, patchSystemSetting } from './system-setting.controller';
import { updateSystemSettingSchema } from './system-setting.validator';

const router = Router();
const adminOnly = [authenticate, requireRole(['ADMIN'])];

router.get('/', ...adminOnly, asyncHandler(listSystemSettings));
router.get('/:key', ...adminOnly, asyncHandler(findSystemSetting));
router.patch('/:key', ...adminOnly, validateBody(updateSystemSettingSchema), asyncHandler(patchSystemSetting));

export default router;
