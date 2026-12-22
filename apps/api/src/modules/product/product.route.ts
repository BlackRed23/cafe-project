import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import { findProduct, listProducts, patchProduct, removeProduct, storeProduct, scheduleDeleteProduct, restoreProduct, purgeProduct, checkProductDeletion } from './product.controller';
import { createProductSchema, updateProductFieldsSchema, updateProductSchema } from './product.validator';
import { upload } from '../../common/upload';
import { HttpError } from '../../common/http-error';

const router = Router();
const adminOnly = [authenticate, requireRole(['ADMIN'])];
const receiveProductImage = upload.single('image') as unknown as RequestHandler;
const parseProductBody: RequestHandler = (req, _res, next) => {
    if (!req.is('multipart/form-data')) return next();
    if (!req.file || Object.keys(req.body ?? {}).length !== 1 || typeof req.body.product !== 'string') {
        return next(new HttpError(400, 'Yêu cầu lưu ảnh sản phẩm không hợp lệ.'));
    }
    try {
        req.body = JSON.parse(req.body.product);
    } catch {
        return next(new HttpError(400, 'Thông tin sản phẩm không hợp lệ.'));
    }
    next();
};
const validateUpdate: RequestHandler = (req, res, next) =>
    validateBody(req.file ? updateProductFieldsSchema : updateProductSchema)(req, res, next);

const authenticateReader: RequestHandler = (req, res, next) => {
    if (req.headers.authorization) return authenticate(req, res, next);
    next();
};

router.get('/', authenticateReader, asyncHandler(listProducts));
router.get('/:id/deletion-eligibility', ...adminOnly, asyncHandler(checkProductDeletion));
router.get('/:id', authenticateReader, asyncHandler(findProduct));
router.post('/', ...adminOnly, receiveProductImage, parseProductBody, validateBody(createProductSchema), asyncHandler(storeProduct));
router.put('/:id', ...adminOnly, receiveProductImage, parseProductBody, validateUpdate, asyncHandler(patchProduct));
router.delete('/:id', ...adminOnly, asyncHandler(removeProduct));

// New soft-delete and purge routes
router.patch('/:id/schedule-delete', ...adminOnly, asyncHandler(scheduleDeleteProduct));
router.patch('/:id/restore', ...adminOnly, asyncHandler(restoreProduct));
router.delete('/:id/purge', ...adminOnly, asyncHandler(purgeProduct));

export default router;
