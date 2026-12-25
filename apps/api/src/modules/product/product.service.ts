import { Prisma, packagedStockBalance } from '@cafe-project/database';
import { extractCloudinaryPublicId } from '../../common/cloudinary';
import { HttpError } from '../../common/http-error';
import { productDeleteReasons, productRepository, type ProductRecord } from './product.repository';
import { createProductSchema, updateProductFieldsSchema, updateProductSchema, type CreateProductInput, type UpdateProductInput } from './product.validator';
import { cleanupProductImage, discardStagedProductImage, productImageId, stageProductImage } from './product-image.service';
import { isIngredientBatchUsable } from '../../common/ingredient-batch-availability';
import { roundQty3 } from '../../common/ingredient-cost.utils';

type SaleUnavailableReason = 'INSUFFICIENT_INGREDIENTS' | 'RECIPE_INVALID' | 'STOCK_UNVERIFIED' | 'OUT_OF_STOCK' | 'CLASSIFICATION_REQUIRED';

export type ProductDto = {
    id: string;
    name: string;
    sku: string;
    description: string | null;
    price: number;
    costPrice: number;
    unit: string;
    imageUrl: string | null;
    isActive: boolean;
    canSell: boolean;
    saleStatus: 'AVAILABLE' | 'TEMPORARILY_UNAVAILABLE' | 'INACTIVE' | 'PENDING_DELETE';
    saleUnavailableReason: SaleUnavailableReason | null;
    missingIngredients: string[];
    ingredientAvailability?: {
        recipeId: string;
        items: Array<{
            ingredientId: string;
            status: 'SUFFICIENT' | 'INSUFFICIENT' | 'UNKNOWN';
        }>;
    } | null;
    requiresRecipe: boolean | null;
    categoryId: string;
    category: {
        id: string;
        name: string;
        description: string | null;
    };
    inventory: {
        quantity: number;
        minThreshold: number;
        unit: string;
    } | null;
    inventoryQuantity: number | null;
    nutritionFacts: string | null;
    usageInstructions: string | null;
    storageInstructions: string | null;
    origin: string | null;
    certifications: string | null;
    expiryInfo: string | null;
    deletedAt: Date | null;
    pendingDeleteUntil: Date | null;
    createdAt: Date;
    updatedAt: Date;
};

const toProductDto = (product: ProductRecord): ProductDto => {
    if (!product) {
        return {} as ProductDto; // Fallback an toàn nếu undefined
    }

    let computedInventory: ProductDto['inventory'] = null;
    let saleUnavailableReason: SaleUnavailableReason | null = null;
    const missingIngredients: string[] = [];
    let ingredientAvailability: ProductDto['ingredientAvailability'] = null;
    if (product.requiresRecipe === true) {
        // Prepared drinks have no independent finished-stock inventory.
        const now = new Date();
        const recipes = product.recipes ?? [];
        const recipe = recipes[0];
        let servings = 0;
        if (recipes.length !== 1 || !recipe.isActive || recipe.effectiveFrom > now ||
            (recipe.effectiveTo !== null && recipe.effectiveTo <= now) || !recipe.yieldQuantity.gt(0) ||
            !recipe.ingredients.some(item => !item.isOptional) ||
            recipe.ingredients.some(item => !item.ingredient.isActive || item.ingredient.deletedAt !== null ||
                !item.quantityBase.gt(0) || (!item.isOptional && !roundQty3(item.quantityBase.div(recipe.yieldQuantity)).gt(0)))) {
            saleUnavailableReason = 'RECIPE_INVALID';
        } else {
            servings = Number.MAX_SAFE_INTEGER;
            ingredientAvailability = { recipeId: recipe.id, items: [] };
            for (const item of recipe.ingredients.filter(row => row.isOptional)) {
                ingredientAvailability.items.push({ ingredientId: item.ingredient.id, status: 'UNKNOWN' });
            }
            for (const item of recipe.ingredients.filter(row => !row.isOptional)) {
                const ingredient = item.ingredient;
                const batches = ingredient.batches;
                const total = batches.reduce((sum, batch) => sum.add(batch.quantityRemaining), new Prisma.Decimal(0));
                const usable = batches.filter(batch => isIngredientBatchUsable(batch, now))
                    .reduce((sum, batch) => sum.add(batch.quantityRemaining), new Prisma.Decimal(0));
                if (!total.eq(ingredient.quantity) || ingredient.reserved.lt(0) || batches.some(batch => batch.quantityRemaining.lt(0))) {
                    saleUnavailableReason = 'STOCK_UNVERIFIED';
                    ingredientAvailability.items.push({ ingredientId: ingredient.id, status: 'UNKNOWN' });
                    servings = 0;
                    continue;
                }
                const available = Prisma.Decimal.max(0, usable.sub(ingredient.reserved));
                // Order reservation rounds the total recipe demand to 0.001 base units.
                // Half-up rounding has an exclusive upper boundary at available + 0.0005.
                const capacity = available.add('0.0005').mul(recipe.yieldQuantity).div(item.quantityBase).ceil().sub(1);
                servings = Math.min(servings, Math.max(0, capacity.toNumber()));
                const insufficient = available.lt(roundQty3(item.quantityBase.div(recipe.yieldQuantity)));
                if (insufficient) missingIngredients.push(ingredient.name);
                ingredientAvailability.items.push({
                    ingredientId: ingredient.id,
                    status: insufficient ? 'INSUFFICIENT' : 'SUFFICIENT',
                });
            }
            if (servings === 0 && saleUnavailableReason === null) saleUnavailableReason = 'INSUFFICIENT_INGREDIENTS';
        }
        computedInventory = { quantity: servings, minThreshold: 10, unit: product.servingUnit || 'Ly' };
    } else if (product.requiresRecipe === false && product.inventory) {
        const balance = packagedStockBalance(product.inventory);
        const availableQty = balance.valid ? balance.available : 0;
        computedInventory = {
            quantity: availableQty,
            minThreshold: product.inventory.minThreshold,
            unit: product.inventory.unit
        };
        if (!balance.valid) saleUnavailableReason = 'STOCK_UNVERIFIED';
        else if (availableQty <= 0) saleUnavailableReason = 'OUT_OF_STOCK';
    } else {
        saleUnavailableReason = product.requiresRecipe === null ? 'CLASSIFICATION_REQUIRED' : 'OUT_OF_STOCK';
        computedInventory = {
            quantity: 0,
            minThreshold: 10,
            unit: product.servingUnit || 'Ly'
        };
    }
    const saleStatus: ProductDto['saleStatus'] = product.pendingDeleteUntil ? 'PENDING_DELETE' :
        !product.isActive || product.deletedAt ? 'INACTIVE' :
            saleUnavailableReason === null && computedInventory.quantity > 0 ? 'AVAILABLE' : 'TEMPORARILY_UNAVAILABLE';

    return {
        id: product.id,
        name: product.name,
        sku: product.sku,
        description: product.description ?? null,
        price: Number(product.price || 0),
        costPrice: Number(product.costPrice || 0),
        unit: product.servingUnit || 'Ly',
        imageUrl: product.imageUrl ?? null,
        isActive: product.isActive ?? true,
        canSell: saleStatus === 'AVAILABLE',
        saleStatus,
        saleUnavailableReason,
        missingIngredients,
        ingredientAvailability,
        requiresRecipe: product.requiresRecipe,
        categoryId: product.categoryId,
        category: product.category ? {
            id: product.category.id,
            name: product.category.name,
            description: product.category.description ?? null
        } : { id: product.categoryId || '', name: 'Unknown', description: null },
        inventory: computedInventory,
        inventoryQuantity: computedInventory?.quantity ?? null,
        nutritionFacts: product.nutritionFacts ?? null,
        usageInstructions: product.usageInstructions ?? null,
        storageInstructions: product.storageInstructions ?? null,
        origin: product.origin ?? null,
        certifications: product.certifications ?? null,
        expiryInfo: product.expiryInfo ?? null,
        deletedAt: product.deletedAt ?? null,
        pendingDeleteUntil: product.pendingDeleteUntil ?? null,
        createdAt: product.createdAt ?? new Date(),
        updatedAt: product.updatedAt ?? new Date()
    };
};

const normalizeOptionalString = (value: string | null | undefined): string | null | undefined => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;

    return value;
};

const MAX_SKU_LENGTH = 100;

const normalizeSkuInput = (value: string | null | undefined): string | undefined => {
    const sku = value?.trim();

    return sku || undefined;
};

const createSkuBase = (name: string): string => {
    const base = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

    return base.slice(0, MAX_SKU_LENGTH).replace(/-+$/g, '') || 'PRODUCT';
};

const ensureProductExists = async (id: string, includeInactive = false): Promise<ProductRecord> => {
    const product = await productRepository.findById(id, includeInactive);

    if (!product) {
        throw new HttpError(404, 'Product not found.');
    }

    return product;
};

const ensureCategoryExists = async (categoryId: string): Promise<void> => {
    const category = await productRepository.findCategoryById(categoryId);

    if (!category) {
        throw new HttpError(404, 'Không tìm thấy danh mục sản phẩm.');
    }

    if (category.kind !== 'PRODUCT') {
        throw new HttpError(
            400,
            'Sản phẩm chỉ được gán vào danh mục sản phẩm (PRODUCT), không thể gán vào danh mục nguyên liệu.'
        );
    }
};

const ensureUniqueSku = async (sku: string, ignoreId?: string): Promise<void> => {
    const product = await productRepository.findBySku(sku);

    if (product && product.id !== ignoreId) {
        throw new HttpError(409, 'Product SKU already exists.');
    }
};

const generateUniqueSku = async (name: string, ignoreId?: string): Promise<string> => {
    const base = createSkuBase(name);
    let suffix = 1;

    while (true) {
        const suffixPart = suffix === 1 ? '' : `-${suffix}`;
        const prefix = base.slice(0, MAX_SKU_LENGTH - suffixPart.length).replace(/-+$/g, '') || 'PRODUCT';
        const sku = `${prefix}${suffixPart}`;
        const existing = await productRepository.findBySku(sku);

        if (!existing || existing.id === ignoreId) {
            return sku;
        }

        suffix += 1;
    }
};

export const getProductDeletionEligibility = async (id: string) => {
    const product = await ensureProductExists(id, true);
    const reasons = productDeleteReasons(await productRepository.getDeleteBlockers(id));
    if (product.pendingDeleteUntil && product.pendingDeleteUntil > new Date()) {
        reasons.push('Chưa hết thời hạn chờ xóa 7 ngày.');
    }
    return { reasons };
};

const deleteProductRecord = async (id: string): Promise<ProductDto> => {
    try {
        const deleted = await productRepository.delete(id);
        await cleanupProductImage(productImageId(deleted));
        return toProductDto(deleted);
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2003', 'P2034'].includes(error.code)) {
            throw new HttpError(409, 'Sản phẩm đã thay đổi hoặc còn dữ liệu liên quan. Vui lòng kiểm tra lại.', 'PRODUCT_DELETE_CHANGED');
        }
        throw error;
    }
};

const assertImageUrlAllowed = (imageUrl: string | null | undefined, existingUrl?: string | null): void => {
    if (imageUrl && imageUrl !== existingUrl && extractCloudinaryPublicId(imageUrl)) {
        throw new HttpError(400, 'Vui lòng chọn tệp ảnh để lưu lên Cloudinary.', 'PRODUCT_IMAGE_INVALID');
    }
};

const STAFF_OMITTED_FIELDS = ['costPrice', 'deletedAt', 'createdAt', 'updatedAt'] as const;
const CUSTOMER_OMITTED_FIELDS = [
    ...STAFF_OMITTED_FIELDS,
    'pendingDeleteUntil',
    'missingIngredients',
    'ingredientAvailability',
    'inventory'
] as const;

const omitProductFields = <K extends keyof ProductDto>(
    product: ProductDto,
    keys: readonly K[]
): Omit<ProductDto, K> => {
    const excluded = new Set<string>(keys);
    const projected: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(product)) {
        if (!excluded.has(key)) projected[key] = value;
    }
    return projected as Omit<ProductDto, K>;
};

const forReader = (product: ProductDto, role?: string) => {
    if (role === 'ADMIN') return product;
    if (role === 'STAFF') return omitProductFields(product, STAFF_OMITTED_FIELDS);
    return {
        ...omitProductFields(product, CUSTOMER_OMITTED_FIELDS),
        inventory: product.inventory && {
            quantity: product.inventory.quantity,
            unit: product.inventory.unit
        }
    };
};

const visibleToReader = (product: ProductRecord, internal: boolean) =>
    internal || (product.isActive && !product.deletedAt && !product.pendingDeleteUntil);

export const getProducts = async (includeInactive = false, role?: string) => {
    const internal = includeInactive && (role === 'ADMIN' || role === 'STAFF');
    const products = await productRepository.findMany(internal);
    return products.filter(product => visibleToReader(product, internal))
        .map(product => forReader(toProductDto(product), role));
};

export const getProductById = async (id: string): Promise<ProductDto> =>
    toProductDto(await ensureProductExists(id, true));

export const getProductForReader = async (id: string, role: string | undefined) => {
    const internal = role === 'ADMIN' || role === 'STAFF';
    if (internal) return forReader(await getProductById(id), role);
    const product = await ensureProductExists(id);
    if (!visibleToReader(product, internal)) throw new HttpError(404, 'Product not found.');
    return forReader(toProductDto(product), role);
};

export const createProduct = async (input: CreateProductInput, imageFile?: Express.Multer.File): Promise<ProductDto> => {
    const parsed = createProductSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid product.');
    input = parsed.data;
    await ensureCategoryExists(input.categoryId);
    const sku = normalizeSkuInput(input.sku) ?? (await generateUniqueSku(input.name));

    await ensureUniqueSku(sku);

    if (input.requiresRecipe !== false && input.costPrice !== undefined && !new Prisma.Decimal(input.costPrice).isZero()) {
        throw new HttpError(400, 'Chỉ sản phẩm đóng gói được khởi tạo giá vốn.');
    }
    if (!imageFile) assertImageUrlAllowed(input.imageUrl);
    const staged = imageFile ? await stageProductImage(imageFile) : undefined;
    try {
        const product = await productRepository.create({
            name: input.name,
            sku,
            description: normalizeOptionalString(input.description),
            price: input.price,
            costPrice: input.costPrice ?? 0,
            servingUnit: input.unit?.trim() || 'hộp',
            categoryId: input.categoryId,
            imageUrl: staged?.imageUrl ?? normalizeOptionalString(input.imageUrl),
            ...(staged ? { imagePublicId: staged.imagePublicId } : {}),
            isActive: input.isActive ?? true,
            requiresRecipe: input.requiresRecipe ?? null,
            nutritionFacts: normalizeOptionalString(input.nutritionFacts ?? input.nutrition_facts),
            usageInstructions: normalizeOptionalString(input.usageInstructions ?? input.usage_instructions),
            storageInstructions: normalizeOptionalString(input.storageInstructions ?? input.storage_instructions),
            origin: normalizeOptionalString(input.origin),
            certifications: normalizeOptionalString(input.certifications),
            expiryInfo: normalizeOptionalString(input.expiryInfo ?? input.expiry_info)
        });

        return toProductDto(product);
    } catch (error) {
        if (staged) await discardStagedProductImage(staged.imagePublicId, error);
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw new HttpError(409, 'Product SKU already exists.');
        }

        throw error;
    }
};

export const updateProduct = async (id: string, input: UpdateProductInput, actorId?: string, imageFile?: Express.Multer.File): Promise<ProductDto> => {
    const parsed = (imageFile ? updateProductFieldsSchema : updateProductSchema).safeParse(input);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid product.');
    input = parsed.data;
    const product = await ensureProductExists(id, true);
    const expectedUpdatedAt = new Date(input.expectedUpdatedAt);
    if (product.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
        throw new HttpError(409, 'Product changed. Reload before updating.');
    }

    if (input.categoryId) {
        await ensureCategoryExists(input.categoryId);
    }

    const sku = input.sku !== undefined ? normalizeSkuInput(input.sku) ?? (await generateUniqueSku(input.name ?? product.name, product.id)) : undefined;
    if (sku !== undefined) await ensureUniqueSku(sku, product.id);

    if (input.costPrice !== undefined && !new Prisma.Decimal(input.costPrice).equals(product.costPrice)) {
        throw new HttpError(409, 'Giá vốn được cập nhật qua nhập kho hoặc công thức.');
    }
    if (!imageFile) assertImageUrlAllowed(input.imageUrl, product.imageUrl);
    const staged = imageFile ? await stageProductImage(imageFile) : undefined;
    try {
        const updatedProduct = await productRepository.update(id, {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(sku !== undefined ? { sku } : {}),
            ...(input.description !== undefined ? { description: normalizeOptionalString(input.description) } : {}),
            ...(input.price !== undefined ? { price: input.price } : {}),
            ...(input.unit !== undefined ? { servingUnit: input.unit.trim() || 'hộp' } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            ...(input.requiresRecipe !== undefined ? { requiresRecipe: input.requiresRecipe } : {}),
            ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
            ...(staged ? staged : input.imageUrl !== undefined && normalizeOptionalString(input.imageUrl) !== product.imageUrl
                ? { imageUrl: normalizeOptionalString(input.imageUrl), imagePublicId: null } : {}),
            ...(input.nutritionFacts !== undefined || input.nutrition_facts !== undefined ? { nutritionFacts: normalizeOptionalString(input.nutritionFacts ?? input.nutrition_facts) } : {}),
            ...(input.usageInstructions !== undefined || input.usage_instructions !== undefined ? { usageInstructions: normalizeOptionalString(input.usageInstructions ?? input.usage_instructions) } : {}),
            ...(input.storageInstructions !== undefined || input.storage_instructions !== undefined ? { storageInstructions: normalizeOptionalString(input.storageInstructions ?? input.storage_instructions) } : {}),
            ...(input.origin !== undefined ? { origin: normalizeOptionalString(input.origin) } : {}),
            ...(input.certifications !== undefined ? { certifications: normalizeOptionalString(input.certifications) } : {}),
            ...(input.expiryInfo !== undefined || input.expiry_info !== undefined ? { expiryInfo: normalizeOptionalString(input.expiryInfo ?? input.expiry_info) } : {})
        }, expectedUpdatedAt, actorId);

        const previousId = productImageId(product);
        if (previousId !== productImageId(updatedProduct)) await cleanupProductImage(previousId);
        return toProductDto(updatedProduct);
    } catch (error) {
        if (staged) await discardStagedProductImage(staged.imagePublicId, error);
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw new HttpError(409, 'Product SKU already exists.');
        }

        throw error;
    }
};

export const deleteProduct = async (id: string): Promise<ProductDto> => {
    return deleteProductRecord(id);
};

export const scheduleDelete = async (id: string, actorId?: string): Promise<ProductDto> => {
    await ensureProductExists(id, true);

    const pendingDeleteUntil = new Date();
    pendingDeleteUntil.setDate(pendingDeleteUntil.getDate() + 7);

    const updatedProduct = await productRepository.update(id, {
        isActive: false,
        deletedAt: new Date(),
        pendingDeleteUntil
    }, undefined, actorId);

    return toProductDto(updatedProduct);
};

export const restore = async (id: string, actorId?: string): Promise<ProductDto> => {
    await ensureProductExists(id, true);

    const updatedProduct = await productRepository.update(id, {
        isActive: true,
        deletedAt: null,
        pendingDeleteUntil: null
    }, undefined, actorId);

    return toProductDto(updatedProduct);
};

export const purge = async (id: string): Promise<ProductDto> => {
    const product = await ensureProductExists(id, true);

    if (!product.pendingDeleteUntil || new Date(product.pendingDeleteUntil) > new Date()) {
        throw new HttpError(400, 'Sản phẩm chỉ có thể xoá vĩnh viễn sau 7 ngày.');
    }

    return deleteProductRecord(id);
};
