import { Router } from 'express';
import { Prisma, prisma } from '@cafe-project/database';
import { z } from 'zod';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import { findSupplier, listProductsBySupplier, listSupplierProducts, listSuppliers, listSuppliersByProduct, patchSupplier, patchSupplierProduct, removeSupplier, removeSupplierProduct, storeSupplier, storeSupplierProduct } from './supplier.controller';
import { createSupplierProductSchema, createSupplierSchema, updateSupplierProductSchema, updateSupplierSchema } from './supplier.validator';
import { readIngredientSupplierEligibility } from './supplier-eligibility.read';
import { sendSuccess } from '../../common/response';
import { HttpError } from '../../common/http-error';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import { supplierSupplyEvidenceService, supplyEvidenceInput } from './supplier-supply-evidence.service';
import { supplierService } from './supplier.service';
import { selectSupplierTermsViaAgentService } from '../agent/agent.client';

const supplierRoutes = Router();
const supplierProductRoutes = Router();
const canView = [authenticate, requireRole(['ADMIN'])];
const adminOnly = [authenticate, requireRole(['ADMIN'])];

supplierRoutes.get('/', ...canView, asyncHandler(listSuppliers));
// Catalog eligibility is not a supplier stock confirmation. No writes here.
supplierRoutes.get('/ingredients/:ingredientId/eligibility', ...adminOnly,
    asyncHandler(async (req, res) => sendSuccess(res, 200,
        'Supplier catalog and authoritative reorder inputs; capacity unverified.',
        await readIngredientSupplierEligibility(req.params.ingredientId))));
supplierRoutes.get('/:id', ...canView, asyncHandler(findSupplier));
supplierRoutes.get('/:supplierId/products', ...canView, asyncHandler(listProductsBySupplier));
supplierRoutes.post('/:supplierId/products/:productId/terms-suggestion', ...adminOnly,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        if (!req.user?.id) throw new HttpError(403, 'Không xác minh được người quản lý.');
        const { supplierId, productId } = req.params;
        const evidence = await supplierService.readPurchaseTermsCandidates(supplierId, productId);
        const context = { supplierId, itemId: productId, baseUnit: evidence.baseUnit };
        if (!evidence.candidates.length)
            return sendSuccess(res, 200, 'Chưa có quy cách và giá đã lưu hợp lệ hoặc lịch sử nhận hàng.', { ...context, state: 'NO_EVIDENCE' });
        try {
            const result = await selectSupplierTermsViaAgentService({ baseUnit: evidence.baseUnit,
                candidates: evidence.candidates.map(({ reference, conversionTargetUnit, ...row }) => {
                    // Keep internal evidence reference and conversion metadata out of Agent input.
                    void reference; void conversionTargetUnit;
                    return row;
                }) }, req.user.id);
            if (result.state === 'DISABLED')
                return sendSuccess(res, 200, 'AI Agent đang tắt.', { ...context, state: 'DISABLED' });
            if (result.state !== 'SELECTED' || !Number.isInteger(result.candidateIndex) ||
                result.candidateIndex! < 0 || result.candidateIndex! >= evidence.candidates.length)
                throw new Error('Invalid AI selection');
            return sendSuccess(res, 200, 'Gợi ý từ dữ liệu đã ghi nhận; cần người quản lý xác nhận.', {
                ...context, state: 'SUGGESTED', suggestion: evidence.candidates[result.candidateIndex!]
            });
        } catch {
            return sendSuccess(res, 200, 'Chưa nhận được gợi ý hợp lệ từ AI Agent.', { ...context, state: 'UNAVAILABLE' });
        }
    }));
supplierRoutes.post('/', ...adminOnly, validateBody(createSupplierSchema), asyncHandler(storeSupplier));
supplierRoutes.put('/:id', ...adminOnly, validateBody(updateSupplierSchema), asyncHandler(patchSupplier));
supplierRoutes.delete('/:id', ...adminOnly, asyncHandler(removeSupplier));

supplierProductRoutes.get('/', ...canView, asyncHandler(listSupplierProducts));
supplierProductRoutes.get('/:id/supply-evidence', ...adminOnly,
    asyncHandler(async (req, res) => sendSuccess(res, 200, 'Thông tin cung ứng đã ghi nhận.',
        await supplierSupplyEvidenceService.read(req.params.id))));
supplierProductRoutes.post('/:id/supply-evidence', ...adminOnly, validateBody(supplyEvidenceInput),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        if (!req.user?.id) throw new HttpError(403, 'Không xác minh được người ghi nhận.');
        sendSuccess(res, 201, 'Đã lưu thông tin cung ứng do người quản lý ghi nhận.',
            await supplierSupplyEvidenceService.record(req.params.id, req.user.id, req.body));
    }));
supplierProductRoutes.post('/', ...adminOnly, validateBody(createSupplierProductSchema), asyncHandler(storeSupplierProduct));
supplierProductRoutes.post('/with-evidence', ...adminOnly, validateBody(z.strictObject({
    mapping: createSupplierProductSchema, evidence: supplyEvidenceInput
})), asyncHandler(async (req: AuthenticatedRequest, res) => {
    const actorId = req.user?.id;
    if (!actorId) throw new HttpError(403, 'Không xác minh được người ghi nhận.');
    const supplierProduct = await prisma.$transaction(async tx => {
        const mapping = await supplierService.createSupplierProduct(req.body.mapping, tx);
        await supplierSupplyEvidenceService.record(mapping.id, actorId, req.body.evidence, tx);
        return mapping;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    sendSuccess(res, 201, 'Đã gán mặt hàng và lưu thông tin cung ứng.', { supplierProduct });
}));
supplierProductRoutes.put('/:id', ...adminOnly, validateBody(updateSupplierProductSchema), asyncHandler(patchSupplierProduct));
supplierProductRoutes.delete('/:id', ...adminOnly, asyncHandler(removeSupplierProduct));

const productSupplierRoutes = Router();
productSupplierRoutes.get('/:productId/suppliers', ...canView, asyncHandler(listSuppliersByProduct));

export { supplierRoutes, supplierProductRoutes, productSupplierRoutes };
export default supplierRoutes;
