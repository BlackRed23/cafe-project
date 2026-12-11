import { Router } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import {
    findCategory,
    listCategories,
    listStorefrontCategories,
    patchCategory,
    removeCategory,
    storeCategory
} from './category.controller';
import { createCategorySchema, updateCategorySchema } from './category.validator';

const router = Router();
const adminOrStaff = [authenticate, requireRole(['ADMIN', 'STAFF'])];
const adminOnly = [authenticate, requireRole(['ADMIN'])];

// Static route /storefront MUST be declared before dynamic /:id
router.get('/storefront', asyncHandler(listStorefrontCategories));
router.get('/', ...adminOrStaff, asyncHandler(listCategories));
router.get('/:id', ...adminOrStaff, asyncHandler(findCategory));
router.post('/', ...adminOnly, validateBody(createCategorySchema), asyncHandler(storeCategory));
router.put('/:id', ...adminOnly, validateBody(updateCategorySchema), asyncHandler(patchCategory));
router.delete('/:id', ...adminOnly, asyncHandler(removeCategory));

export default router;
