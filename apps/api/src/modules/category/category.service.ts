import { CategoryKind, Prisma, type Category } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import {
    categoryRepository,
    type AdminCategoryRecord,
    type StorefrontCategoryRecord
} from './category.repository';
import {
    normalizeCategoryDisplayName,
    normalizeCategorySearchText,
    normalizeCategoryUniqueKey,
    type CreateCategoryInput,
    type ListCategoriesQuery,
    type UpdateCategoryInput
} from './category.validator';

export type CategoryDto = Pick<Category, 'id' | 'name' | 'kind' | 'description' | 'sortOrder' | 'createdAt' | 'updatedAt'> & {
    productCount?: number;
    ingredientCount?: number;
    products?: { id: string; name: string; sku: string }[];
};

export type StorefrontCategoryDto = Pick<Category, 'id' | 'name' | 'description' | 'sortOrder' | 'createdAt' | 'updatedAt'> & {
    kind: 'PRODUCT';
    activeProductCount: number;
};

const toCategoryDto = (category: AdminCategoryRecord | Category): CategoryDto => {
    const withRelations = category as AdminCategoryRecord;
    return {
        id: category.id,
        name: category.name,
        kind: category.kind,
        description: category.description,
        sortOrder: category.sortOrder,
        createdAt: category.createdAt,
        updatedAt: category.updatedAt,
        productCount: withRelations._count?.products,
        ingredientCount: withRelations._count?.ingredients,
        products: withRelations.products
    };
};

const toStorefrontCategoryDto = (category: StorefrontCategoryRecord): StorefrontCategoryDto => ({
    id: category.id,
    name: category.name,
    kind: 'PRODUCT',
    description: category.description,
    sortOrder: category.sortOrder,
    activeProductCount: category._count.products,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt
});

const normalizeDescription = (description: string | null | undefined): string | null | undefined => {
    if (description === undefined) return undefined;
    if (description === null) return null;

    const trimmed = description.normalize('NFC').trim();
    return trimmed === '' ? null : trimmed;
};

const ensureCategoryExists = async (id: string): Promise<AdminCategoryRecord> => {
    const category = await categoryRepository.findById(id);

    if (!category) {
        throw new HttpError(404, 'Không tìm thấy danh mục.');
    }

    return category;
};

const ensureUniqueName = async (name: string, kind: CategoryKind, ignoreId?: string): Promise<void> => {
    const normalizedKey = normalizeCategoryUniqueKey(name);
    const existing = await categoryRepository.findByNormalizedNameAndKind(normalizedKey, kind, ignoreId);

    if (existing) {
        throw new HttpError(409, 'Tên danh mục đã tồn tại trong cùng loại danh mục.');
    }
};

export const getCategories = async (query: Partial<ListCategoriesQuery> = {}): Promise<CategoryDto[]> => {
    const kind = query.kind ?? CategoryKind.PRODUCT;
    const categories = await categoryRepository.findManyAdmin(kind);
    const normalizedQuery = query.search ? normalizeCategorySearchText(query.search) : '';

    const filtered = normalizedQuery
        ? categories.filter((cat) => normalizeCategorySearchText(cat.name).includes(normalizedQuery))
        : categories;

    return filtered.map(toCategoryDto);
};

export const getStorefrontCategories = async (): Promise<StorefrontCategoryDto[]> => {
    const categories = await categoryRepository.findManyStorefront();

    return categories.map(toStorefrontCategoryDto);
};

export const createCategory = async (input: CreateCategoryInput): Promise<CategoryDto> => {
    const displayName = normalizeCategoryDisplayName(input.name);
    const kind = input.kind ?? CategoryKind.PRODUCT;

    await ensureUniqueName(displayName, kind);

    try {
        const category = await categoryRepository.create({
            name: displayName,
            kind,
            description: normalizeDescription(input.description),
            ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {})
        });

        return toCategoryDto(category);
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw new HttpError(409, 'Tên danh mục đã tồn tại trong cùng loại danh mục.');
        }

        throw error;
    }
};

export const updateCategory = async (id: string, input: UpdateCategoryInput): Promise<CategoryDto> => {
    const category = await ensureCategoryExists(id);

    if (input.kind !== undefined && input.kind !== category.kind) {
        throw new HttpError(400, 'Không được phép thay đổi loại danh mục sau khi tạo.');
    }

    const nextName = input.name !== undefined ? normalizeCategoryDisplayName(input.name) : undefined;
    if (nextName !== undefined) {
        await ensureUniqueName(nextName, category.kind, category.id);
    }

    try {
        const updatedCategory = await categoryRepository.update(id, {
            ...(nextName !== undefined ? { name: nextName } : {}),
            ...(input.description !== undefined ? { description: normalizeDescription(input.description) } : {}),
            ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {})
        });

        return toCategoryDto(updatedCategory);
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
            throw new HttpError(404, 'Không tìm thấy danh mục.');
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw new HttpError(409, 'Tên danh mục đã tồn tại trong cùng loại danh mục.');
        }

        throw error;
    }
};

export const deleteCategory = async (id: string): Promise<CategoryDto> => {
    const category = await ensureCategoryExists(id);
    const refs = await categoryRepository.countReferences(category.id);

    const blockers: string[] = [];
    if (refs.products > 0) blockers.push(`${refs.products} sản phẩm`);
    if (refs.ingredients > 0) blockers.push(`${refs.ingredients} nguyên liệu`);
    if (refs.shelfLifeRules > 0) blockers.push(`${refs.shelfLifeRules} quy tắc hạn sử dụng`);

    if (blockers.length > 0) {
        throw new HttpError(
            409,
            `Không thể xóa danh mục "${category.name}" vì đang được sử dụng bởi ${blockers.join(', ')}. Vui lòng chuyển sang danh mục khác trước khi xóa.`
        );
    }

    try {
        return toCategoryDto(await categoryRepository.delete(category.id));
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
            throw new HttpError(404, 'Không tìm thấy danh mục.');
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
            throw new HttpError(
                409,
                `Không thể xóa danh mục "${category.name}" vì đang có dữ liệu liên quan tham chiếu đến danh mục này.`
            );
        }

        throw error;
    }
};
