import { Router } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import {
    activateEmailAccount,
    getEmailAccountStatus,
    listEmailAccountHistory,
    patchEmailAccountCredential,
    verifyEmailAccount
} from './email-account.controller';
import {
    activateEmailAccountSchema,
    updateEmailCredentialSchema,
    verifyEmailAccountSchema
} from './email-account.validator';

const router = Router();
const adminOnly = [authenticate, requireRole(['ADMIN'])];

router.get('/', ...adminOnly, asyncHandler(getEmailAccountStatus));
router.post('/verify', ...adminOnly, validateBody(verifyEmailAccountSchema), asyncHandler(verifyEmailAccount));
router.post('/activate', ...adminOnly, validateBody(activateEmailAccountSchema), asyncHandler(activateEmailAccount));
router.patch('/credential', ...adminOnly, validateBody(updateEmailCredentialSchema), asyncHandler(patchEmailAccountCredential));
router.get('/history', ...adminOnly, asyncHandler(listEmailAccountHistory));

export default router;
