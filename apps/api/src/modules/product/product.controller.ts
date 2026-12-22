import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/response';
import { createProduct, deleteProduct, getProductForReader, getProducts, updateProduct, scheduleDelete, restore, purge, getProductDeletionEligibility } from './product.service';
import type { CreateProductInput, UpdateProductInput } from './product.validator';
import type { AuthenticatedRequest } from '../auth/auth.middleware';

export const listProducts = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const includeInactive = req.query.includeInactive === 'true';
    const products = await getProducts(includeInactive, req.user?.role);

    sendSuccess(res, 200, 'Get products successfully.', { products });
};

export const findProduct = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const product = await getProductForReader(req.params.id, req.user?.role);

    sendSuccess(res, 200, 'Get product successfully.', { product });
};

export const storeProduct = async (req: Request, res: Response): Promise<void> => {
    const product = await createProduct(req.body as CreateProductInput, req.file);

    sendSuccess(res, 201, 'Create product successfully.', { product });
};

export const patchProduct = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const product = await updateProduct(req.params.id, req.body as UpdateProductInput, req.user?.id, req.file);

    sendSuccess(res, 200, 'Update product successfully.', { product });
};

export const removeProduct = async (req: Request, res: Response): Promise<void> => {
    const product = await deleteProduct(req.params.id);

    sendSuccess(res, 200, 'Delete product successfully.', { product });
};

export const checkProductDeletion = async (req: Request, res: Response): Promise<void> => {
    sendSuccess(res, 200, 'Đã kiểm tra điều kiện xóa sản phẩm.', await getProductDeletionEligibility(req.params.id));
};

export const scheduleDeleteProduct = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const product = await scheduleDelete(req.params.id, req.user?.id);

    sendSuccess(res, 200, 'Product scheduled for deletion.', { product });
};

export const restoreProduct = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const product = await restore(req.params.id, req.user?.id);

    sendSuccess(res, 200, 'Product restored successfully.', { product });
};

export const purgeProduct = async (req: Request, res: Response): Promise<void> => {
    const product = await purge(req.params.id);

    sendSuccess(res, 200, 'Product purged successfully.', { product });
};
