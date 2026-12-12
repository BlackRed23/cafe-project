import type { Request, Response } from 'express';
import { HttpError } from '../../common/http-error';
import { sendSuccess } from '../../common/response';
import {
    createCategory,
    deleteCategory,
    getCategories,
    getCategoryById,
    getStorefrontCategories,
    updateCategory
} from './category.service';
import {
    listCategoriesQuerySchema,
    type CreateCategoryInput,
    type UpdateCategoryInput
} from './category.validator';

export const listStorefrontCategories = async (_req: Request, res: Response): Promise<void> => {
    const categories = await getStorefrontCategories();

    sendSuccess(res, 200, 'Lấy danh mục sản phẩm hiển thị thành công.', { categories });
};

export const listCategories = async (req: Request, res: Response): Promise<void> => {
    const parsed = listCategoriesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
        throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Tham số truy vấn danh mục không hợp lệ.');
    }

    const categories = await getCategories(parsed.data);

    sendSuccess(res, 200, 'Lấy danh sách danh mục thành công.', { categories });
};

export const findCategory = async (req: Request, res: Response): Promise<void> => {
    const category = await getCategoryById(req.params.id);

    sendSuccess(res, 200, 'Lấy thông tin danh mục thành công.', { category });
};

export const storeCategory = async (req: Request, res: Response): Promise<void> => {
    const category = await createCategory(req.body as CreateCategoryInput);

    sendSuccess(res, 201, 'Tạo danh mục thành công.', { category });
};

export const patchCategory = async (req: Request, res: Response): Promise<void> => {
    const category = await updateCategory(req.params.id, req.body as UpdateCategoryInput);

    sendSuccess(res, 200, 'Cập nhật danh mục thành công.', { category });
};

export const removeCategory = async (req: Request, res: Response): Promise<void> => {
    const category = await deleteCategory(req.params.id);

    sendSuccess(res, 200, 'Xóa danh mục thành công.', { category });
};
