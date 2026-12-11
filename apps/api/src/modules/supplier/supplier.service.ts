import { Prisma, prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { getUnitConversionFactor, isKnownUnit, normalizeUnitString } from '../../common/unit-conversion';
import { ALLOWED_PRODUCT_UNITS } from '../../common/units';
import { supplierRepository, type SupplierIngredientRecord, type SupplierProductRecord, type SupplierRecord } from './supplier.repository';
import type { CreateSupplierInput, CreateSupplierProductInput, UpdateSupplierInput, UpdateSupplierProductInput } from './supplier.validator';

const normalize = (value: string | null | undefined): string | null | undefined => value === undefined ? undefined : (!value ? null : value);
const contactFromInput = (input: { phone?: string | null; contact?: string | null }): string | null | undefined => normalize(input.phone ?? input.contact);

type ConversionInput = { purchaseUnit?: string | null; conversionQuantity?: number | null; conversionTargetUnit?: string | null };
/** Target units always come from the stock record, not from a free-form client selection.
 * Accept legacy equivalent aliases (e.g. gram/g), but never reinterpret a different unit. */
const resolveConversion = (input: ConversionInput, stockUnit: string, packaged: boolean) => {
    const purchaseUnit = input.purchaseUnit?.trim();
    const quantity = input.conversionQuantity;
    const target = input.conversionTargetUnit?.trim();
    if (!purchaseUnit && quantity == null && !target) return null;
    if (!purchaseUnit || quantity == null || !Number.isFinite(quantity) || quantity <= 0)
        throw new HttpError(400, 'Vui lòng nhập đơn vị đặt hàng và số lượng trong mỗi đơn vị.');
    if (target && target !== stockUnit && !(isKnownUnit(target) && isKnownUnit(stockUnit) &&
        getUnitConversionFactor(target, stockUnit).eq(1)))
        throw new HttpError(400, 'Đơn vị quy đổi phải khớp đơn vị tồn kho: ' + stockUnit + '. Vui lòng nhập lại quy cách.');
    const amount = new Prisma.Decimal(quantity);
    if (quantity > 99999999999 || (packaged || stockUnit === 'piece' ? !amount.isInteger() : amount.decimalPlaces() > 3))
        throw new HttpError(400, packaged || stockUnit === 'piece'
            ? 'Số lượng quy đổi phải là số nguyên dương.' : 'Số lượng quy đổi chỉ được có tối đa 3 chữ số thập phân.');
    if (normalizeUnitString(purchaseUnit) === normalizeUnitString(stockUnit) && !amount.eq(1))
        throw new HttpError(400, 'Khi mua theo đơn vị tồn kho, số lượng quy đổi phải bằng 1.');
    if (isKnownUnit(purchaseUnit) &&
        !getUnitConversionFactor(purchaseUnit, stockUnit).eq(amount))
        throw new HttpError(400, 'Số lượng không đúng quy đổi chuẩn giữa hai đơn vị đo.');
    return { purchaseUnit, conversionQuantity: quantity, conversionTargetUnit: stockUnit };
};
const hasConversionUpdate = (input: UpdateSupplierProductInput) =>
    input.purchaseUnit !== undefined || input.conversionQuantity !== undefined || input.conversionTargetUnit !== undefined ||
    input.productId !== undefined;
// Preserve the existing database basis: ingredient MOQ in purchase units,
// product MOQ and product price in stock units. Only explicit new form
// requests use the common purchase-unit input contract.
const resolvePurchaseTerms = (input: UpdateSupplierProductInput, factor: number, packaged: boolean) => {
    const price = new Prisma.Decimal(input.price!);
    const moq = input.minOrderQuantity!;
    const conversion = new Prisma.Decimal(factor);
    if (input.leadTimeDays === undefined)
        throw new HttpError(400, 'Vui lòng nhập thời gian giao hàng dự kiến (số ngày).');
    if (!Number.isSafeInteger(input.leadTimeDays) || input.leadTimeDays < 0 || input.leadTimeDays > 2147483647)
        throw new HttpError(400, 'Thời gian giao hàng phải là số nguyên không âm trong giới hạn cho phép.');
    if (!price.isFinite() || price.lte(0) || price.decimalPlaces() > 2 || price.gt('9999999999.99'))
        throw new HttpError(400, 'Giá mỗi đơn vị đặt hàng không hợp lệ.');
    if (!Number.isSafeInteger(moq) || moq <= 0)
        throw new HttpError(400, 'Số lượng đặt tối thiểu phải là số nguyên lớn hơn 0.');
    if (!conversion.isFinite() || conversion.lte(0))
        throw new HttpError(400, 'Số lượng quy đổi không hợp lệ.');
    const unitPrice = price.div(conversion).toDecimalPlaces(packaged ? 2 : 4);
    const storedMoq = packaged ? conversion.mul(moq) : new Prisma.Decimal(moq);
    if (unitPrice.lte(0) || !unitPrice.mul(conversion).toDecimalPlaces(2).eq(price) ||
        unitPrice.gt(packaged ? '9999999999.99' : '99999999999999.9999') ||
        !storedMoq.isInteger() || storedMoq.gt(2147483647))
        throw new HttpError(400, 'Giá hoặc số lượng sau quy đổi vượt độ chính xác của hệ thống. Vui lòng kiểm tra lại quy cách và giá.');
    return { unitPrice, minOrderQuantity: storedMoq.toNumber() };
};
const productStockUnit = async (productId: string, tx?: Prisma.TransactionClient) => {
    const inventory = await supplierRepository.findActiveProductInventoryUnit(productId, tx);
    if (!inventory?.unit) throw new HttpError(400, 'Sản phẩm đóng gói chưa có đơn vị tồn kho hợp lệ.');
    return inventory.unit;
};

const toSupplierIngredientDto = (mapping: SupplierIngredientRecord) => {
    const convQty = Number(mapping.conversionQuantity || 1);
    const pricePerPack = mapping.pricePerBaseUnit.mul(convQty).toDecimalPlaces(2).toNumber();
    return {
        id: mapping.id,
        supplierId: mapping.supplierId,
        supplierName: mapping.supplier.name,
        ingredientId: mapping.ingredientId,
        productId: mapping.ingredientId,
        productName: mapping.ingredient.name,
        productSku: mapping.ingredient.sku,
        price: pricePerPack,
        pricePerBaseUnit: Number(mapping.pricePerBaseUnit || 0),
        supplierSku: mapping.supplierSku,
        minOrderQuantity: mapping.minOrderQuantity,
        leadTimeDays: mapping.leadTimeDays,
        isPreferred: mapping.isPreferred,
        purchaseUnit: mapping.purchaseUnit,
        conversionQuantity: convQty,
        conversionTargetUnit: mapping.conversionTargetUnit ?? mapping.ingredient.baseUnit,
        createdAt: mapping.createdAt,
        updatedAt: mapping.updatedAt
    };
};

const toSupplierDto = (supplier: SupplierRecord) => {
    const mappedProducts = supplier.products.map((mapping) => ({
        id: mapping.id,
        supplierId: mapping.supplierId,
        supplierName: supplier.name,
        productId: mapping.productId,
        productName: mapping.product.name,
        productSku: mapping.product.sku,
        price: Number(mapping.price),
        supplierSku: mapping.supplierSku,
        minOrderQuantity: mapping.minOrderQuantity,
        leadTimeDays: mapping.leadTimeDays,
        isPreferred: mapping.isPreferred,
        purchaseUnit: mapping.purchaseUnit,
        conversionQuantity: mapping.conversionQuantity,
        conversionTargetUnit: mapping.conversionTargetUnit,
        createdAt: mapping.createdAt,
        updatedAt: mapping.updatedAt
    }));
    const mappedIngredients = (supplier.ingredients ?? []).map((mapping) => {
        const convQty = Number(mapping.conversionQuantity || 1);
        const pricePerPack = mapping.pricePerBaseUnit.mul(convQty).toDecimalPlaces(2).toNumber();
        return {
            id: mapping.id,
            supplierId: mapping.supplierId,
            supplierName: supplier.name,
            ingredientId: mapping.ingredientId,
            productId: mapping.ingredientId,
            productName: mapping.ingredient.name,
            productSku: mapping.ingredient.sku,
            price: pricePerPack,
            pricePerBaseUnit: Number(mapping.pricePerBaseUnit || 0),
            supplierSku: mapping.supplierSku,
            minOrderQuantity: mapping.minOrderQuantity,
            leadTimeDays: mapping.leadTimeDays,
            isPreferred: mapping.isPreferred,
            purchaseUnit: mapping.purchaseUnit,
            conversionQuantity: convQty,
            conversionTargetUnit: mapping.conversionTargetUnit ?? mapping.ingredient.baseUnit,
            createdAt: mapping.createdAt,
            updatedAt: mapping.updatedAt
        };
    });

    return {
        id: supplier.id,
        name: supplier.name,
        email: supplier.email,
        phone: supplier.contact,
        contact: supplier.contact,
        address: supplier.address,
        shippingFee: supplier.shippingFee == null ? null : Number(supplier.shippingFee),
        minimumOrderValue: supplier.minimumOrderValue == null ? null : Number(supplier.minimumOrderValue),
        freeShippingThreshold: supplier.freeShippingThreshold == null ? null : Number(supplier.freeShippingThreshold),
        neverFreeShipping: supplier.neverFreeShipping,
        paymentTerms: supplier.paymentTerms,
        status: supplier.status,
        products: [...mappedProducts, ...mappedIngredients],
        ingredients: mappedIngredients,
        createdAt: supplier.createdAt,
        updatedAt: supplier.updatedAt
    };
};

const toSupplierProductDto = (mapping: SupplierProductRecord) => ({
    id: mapping.id,
    supplierId: mapping.supplierId,
    supplierName: mapping.supplier.name,
    productId: mapping.productId,
    productName: mapping.product.name,
    productSku: mapping.product.sku,
    price: Number(mapping.price),
    supplierSku: mapping.supplierSku,
    minOrderQuantity: mapping.minOrderQuantity,
    leadTimeDays: mapping.leadTimeDays,
    isPreferred: mapping.isPreferred,
    purchaseUnit: mapping.purchaseUnit,
    conversionQuantity: mapping.conversionQuantity,
    conversionTargetUnit: mapping.conversionTargetUnit,
    createdAt: mapping.createdAt,
    updatedAt: mapping.updatedAt
});

const ensureSupplier = async (id: string, tx?: Prisma.TransactionClient): Promise<SupplierRecord> => {
    const supplier = await supplierRepository.findSupplierById(id, tx);
    if (!supplier) throw new HttpError(404, 'Supplier not found.');
    return supplier;
};

const ensureSupplierProduct = async (id: string): Promise<SupplierProductRecord> => {
    const mapping = await supplierRepository.findSupplierProductById(id);
    if (!mapping) throw new HttpError(404, 'Supplier product mapping not found.');
    return mapping;
};

const ensureProduct = async (productId: string, tx?: Prisma.TransactionClient): Promise<void> => {
    if (!(await supplierRepository.productExists(productId, tx))) throw new HttpError(404, 'Product not found.');
};

export const supplierService = {
    /** Suggestions are evidence only, never a new supplier quotation or a write. */
    async readPurchaseTermsCandidates(supplierId: string, itemId: string) {
        const supplier = await ensureSupplier(supplierId);
        if (supplier.status !== 'ACTIVE' || supplier.deletedAt)
            throw new HttpError(409, 'Nhà cung cấp đang ngừng hoạt động.');
        const ingredient = await supplierRepository.findActiveIngredientById(itemId);
        const baseUnit = ingredient?.baseUnit ?? await productStockUnit(itemId);
        const candidates: Array<{
            source: 'SAVED_MAPPING' | 'RECEIVED_ORDER'; reference: string; capturedAt: string;
            purchaseUnit: string; conversionQuantity: number; conversionTargetUnit: string;
            price: number; minOrderQuantity: number | null; leadTimeDays: number | null;
        }> = [];
        const allowed = new Set<string>([...ALLOWED_PRODUCT_UNITS, 'g', 'ml', 'lít', 'piece', 'lon', 'cái']);
        const add = (row: typeof candidates[number]) => {
            if (row.conversionTargetUnit !== baseUnit || !allowed.has(row.purchaseUnit) ||
                !Number.isFinite(row.price) || row.price <= 0 || row.price > 9999999999.99) return;
            try {
                if (!resolveConversion(row, baseUnit, !ingredient)) return;
            } catch { return; }
            if (!candidates.some(c => c.purchaseUnit === row.purchaseUnit &&
                c.conversionQuantity === row.conversionQuantity && c.price === row.price &&
                c.minOrderQuantity === row.minOrderQuantity && c.leadTimeDays === row.leadTimeDays))
                candidates.push(row);
        };
        if (ingredient) {
            const mapping = await supplierRepository.findSupplierIngredientByPair(supplierId, itemId);
            if (mapping) add({ source: 'SAVED_MAPPING', reference: mapping.id,
                capturedAt: mapping.updatedAt.toISOString(), purchaseUnit: mapping.purchaseUnit,
                conversionQuantity: mapping.conversionQuantity.toNumber(),
                conversionTargetUnit: mapping.conversionTargetUnit,
                price: mapping.pricePerBaseUnit.mul(mapping.conversionQuantity).toDecimalPlaces(2).toNumber(),
                minOrderQuantity: mapping.minOrderQuantity > 0 ? mapping.minOrderQuantity : null,
                leadTimeDays: mapping.leadTimeDays >= 0 ? mapping.leadTimeDays : null });
        } else {
            const mapping = await supplierRepository.findSupplierProductByPair(supplierId, itemId);
            if (mapping?.purchaseUnit && mapping.conversionQuantity && mapping.conversionTargetUnit) {
                const packMoq = mapping.minOrderQuantity / mapping.conversionQuantity;
                add({ source: 'SAVED_MAPPING', reference: mapping.id, capturedAt: mapping.updatedAt.toISOString(),
                    purchaseUnit: mapping.purchaseUnit, conversionQuantity: mapping.conversionQuantity,
                    conversionTargetUnit: mapping.conversionTargetUnit,
                    price: mapping.price.mul(mapping.conversionQuantity).toDecimalPlaces(2).toNumber(),
                    minOrderQuantity: Number.isSafeInteger(packMoq) && packMoq > 0 ? packMoq : null,
                    leadTimeDays: mapping.leadTimeDays >= 0 ? mapping.leadTimeDays : null });
            }
        }
        for (const row of await supplierRepository.findReceivedOrderTerms(supplierId, itemId, Boolean(ingredient))) {
            const receipt = row.purchaseOrder.receipts[0];
            if (!receipt || row.currency !== 'VND') continue;
            // A historical PO is evidence of price/pack, not a new MOQ or a lead-time commitment.
            add({ source: 'RECEIVED_ORDER', reference: row.purchaseOrder.code + ' / ' + receipt.receiptNumber,
                capturedAt: receipt.receivedAt.toISOString(), purchaseUnit: row.unit,
                conversionQuantity: row.conversionToBase.toNumber(), conversionTargetUnit: baseUnit,
                price: row.unitPrice.toNumber(), minOrderQuantity: null, leadTimeDays: null });
        }
        return { supplierId, itemId, baseUnit, candidates };
    },
    /** Tool read policy: no legacy Product fallback; informational prices only. */
    async findIngredientSuppliers(ingredientId: string) {
        const ingredient = await supplierRepository.findActiveIngredientById(ingredientId);
        if (!ingredient) throw new HttpError(404, 'Ingredient not found.');
        const mappings = await supplierRepository.findSupplierIngredientsByIngredient(ingredientId);
        return mappings.filter(row => row.supplier.status === 'ACTIVE' && row.supplier.deletedAt === null).map(row => {
            const conversion = Number(row.conversionQuantity);
            const price = Number(row.pricePerBaseUnit);
            const purchaseUnit = normalizeUnitString(row.purchaseUnit);
            if (row.ingredientId !== ingredientId || row.conversionTargetUnit !== ingredient.baseUnit || !purchaseUnit ||
                row.conversionQuantity == null || row.pricePerBaseUnit == null ||
                !Number.isFinite(conversion) || conversion <= 0 || !Number.isFinite(price) || price < 0 ||
                (ingredient.baseUnit === 'piece' && !Number.isInteger(conversion))) {
                throw new HttpError(409, 'Invalid supplier ingredient conversion.');
            }
            if ((isKnownUnit(purchaseUnit) || purchaseUnit === ingredient.baseUnit) && !getUnitConversionFactor(purchaseUnit, ingredient.baseUnit).eq(row.conversionQuantity)) {
                throw new HttpError(409, 'Supplier conversion differs from standard unit.');
            }
            return { ...toSupplierIngredientDto(row), purchaseUnit };
        });
    },
    async listSuppliers() { return (await supplierRepository.findSuppliers()).map(toSupplierDto); },
    async getSupplier(id: string) { return toSupplierDto(await ensureSupplier(id)); },
    async createSupplier(input: CreateSupplierInput) {
        if (input.neverFreeShipping && input.freeShippingThreshold != null)
            throw new HttpError(400, 'Không thể vừa không miễn phí vận chuyển vừa thiết lập ngưỡng miễn phí.');
        return toSupplierDto(await supplierRepository.createSupplier({
            name: input.name, email: normalize(input.email), contact: contactFromInput(input), address: normalize(input.address),
            shippingFee: input.shippingFee, minimumOrderValue: input.minimumOrderValue, freeShippingThreshold: input.freeShippingThreshold,
            neverFreeShipping: input.neverFreeShipping,
            paymentTerms: normalize(input.paymentTerms)
        }));
    },
    async updateSupplier(id: string, input: UpdateSupplierInput, tx?: Prisma.TransactionClient): Promise<ReturnType<typeof toSupplierDto>> {
        if (!tx) return prisma.$transaction(client => supplierService.updateSupplier(id, input, client),
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
        const existing = await ensureSupplier(id, tx);
        if ((input.neverFreeShipping ?? existing.neverFreeShipping) &&
            (input.freeShippingThreshold === undefined ? existing.freeShippingThreshold : input.freeShippingThreshold) != null)
            throw new HttpError(400, 'Không thể vừa không miễn phí vận chuyển vừa thiết lập ngưỡng miễn phí.');
        return toSupplierDto(await supplierRepository.updateSupplier(id, {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.email !== undefined ? { email: normalize(input.email) } : {}),
            ...(input.phone !== undefined || input.contact !== undefined ? { contact: contactFromInput(input) } : {}),
            ...(input.address !== undefined ? { address: normalize(input.address) } : {}),
            ...(input.shippingFee !== undefined ? { shippingFee: input.shippingFee } : {}),
            ...(input.minimumOrderValue !== undefined ? { minimumOrderValue: input.minimumOrderValue } : {}),
            ...(input.freeShippingThreshold !== undefined ? { freeShippingThreshold: input.freeShippingThreshold } : {}),
            ...(input.neverFreeShipping !== undefined ? { neverFreeShipping: input.neverFreeShipping } : {}),
            ...(input.paymentTerms !== undefined ? { paymentTerms: normalize(input.paymentTerms) } : {}),
            ...(input.status !== undefined ? { status: input.status } : {})
        }, tx));
    },
    async deleteSupplier(id: string) {
        const supplier = await ensureSupplier(id);
        const supplierProductsCount = supplier.products.length + (supplier.ingredients?.length ?? 0);
        const purchaseRequestsCount = await supplierRepository.countPurchaseRequests(id);
        const agentLogsCount = await supplierRepository.countAgentLogs(id);

        if (supplierProductsCount > 0 || purchaseRequestsCount > 0 || agentLogsCount > 0) {
            throw new HttpError(409, 'Không thể xoá nhà cung cấp vì đã có dữ liệu liên quan. Hãy chuyển nhà cung cấp sang trạng thái ngưng hoạt động.', 'SUPPLIER_HAS_RELATIONS');
        }

        return toSupplierDto(await supplierRepository.deleteSupplier(id));
    },

    async listSupplierProducts() {
        const [products, ingredients] = await Promise.all([
            supplierRepository.findSupplierProducts(),
            supplierRepository.findSupplierIngredients()
        ]);
        return [
            ...products.map(toSupplierProductDto),
            ...ingredients.map(toSupplierIngredientDto)
        ];
    },
    async listProductsBySupplier(supplierId: string) {
        await ensureSupplier(supplierId);
        const [products, ingredients] = await Promise.all([
            supplierRepository.findSupplierProductsBySupplier(supplierId),
            supplierRepository.findSupplierIngredientsBySupplier(supplierId)
        ]);
        return [
            ...products.map(toSupplierProductDto),
            ...ingredients.map(toSupplierIngredientDto)
        ];
    },
    async listSuppliersByProduct(productId: string) {
        const ingredient = await supplierRepository.findActiveIngredientById(productId);
        if (ingredient) {
            return (await supplierRepository.findSupplierIngredientsByIngredient(productId)).map(toSupplierIngredientDto);
        }
        await ensureProduct(productId);
        return (await supplierRepository.findSupplierProductsByProduct(productId)).map(toSupplierProductDto);
    },
    async createSupplierProduct(input: CreateSupplierProductInput, tx?: Prisma.TransactionClient) {
        await ensureSupplier(input.supplierId, tx);
        const ingredient = await supplierRepository.findActiveIngredientById(input.productId, tx);
        if (ingredient) {
            if (await supplierRepository.findSupplierIngredientByPair(input.supplierId, input.productId, tx)) {
                throw new HttpError(409, 'Nhà cung cấp này đã được gán cho nguyên liệu này.');
            }
            const conversion = resolveConversion(input, ingredient.baseUnit, false);
            const convQty = conversion?.conversionQuantity ?? 1;
            const terms = input.termsBasis === 'PURCHASE_UNIT' ? resolvePurchaseTerms(input, convQty, false) : undefined;
            const pricePerBaseUnit = terms?.unitPrice ?? new Prisma.Decimal(input.price || 0).div(convQty);
            try {
                return toSupplierIngredientDto(await supplierRepository.createSupplierIngredient({
                    supplierId: input.supplierId,
                    ingredientId: input.productId,
                    pricePerBaseUnit,
                    supplierSku: normalize(input.supplierSku),
                    minOrderQuantity: terms?.minOrderQuantity ?? input.minOrderQuantity ?? 1,
                    leadTimeDays: input.leadTimeDays ?? 2,
                    isPreferred: input.isPreferred ?? true,
                    purchaseUnit: conversion?.purchaseUnit ?? ingredient.baseUnit,
                    conversionQuantity: new Prisma.Decimal(convQty),
                    conversionTargetUnit: ingredient.baseUnit
                }, tx));
            } catch (error) {
                if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                    throw new HttpError(409, 'Nhà cung cấp này đã được gán cho nguyên liệu này.');
                }
                throw error;
            }
        }

        await ensureProduct(input.productId, tx);
        if (await supplierRepository.findSupplierProductByPair(input.supplierId, input.productId, tx)) throw new HttpError(409, 'Supplier already provides this product.');
        const conversion = resolveConversion(input, await productStockUnit(input.productId, tx), true);
        if (input.termsBasis === 'PURCHASE_UNIT' && !conversion)
            throw new HttpError(400, 'Vui lòng nhập quy cách đặt hàng.');
        const terms = input.termsBasis === 'PURCHASE_UNIT' ? resolvePurchaseTerms(input, conversion!.conversionQuantity, true) : undefined;
        try {
            return toSupplierProductDto(await supplierRepository.createSupplierProduct({
                supplierId: input.supplierId,
                productId: input.productId,
                price: terms?.unitPrice ?? input.price,
                supplierSku: normalize(input.supplierSku),
                minOrderQuantity: terms?.minOrderQuantity ?? input.minOrderQuantity ?? 1,
                leadTimeDays: input.leadTimeDays ?? 3,
                isPreferred: input.isPreferred ?? false,
                purchaseUnit: conversion?.purchaseUnit ?? null,
                conversionQuantity: conversion?.conversionQuantity ?? null,
                conversionTargetUnit: conversion?.conversionTargetUnit ?? null
            }, tx));
        }
        catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new HttpError(409, 'Supplier already provides this product.'); throw error; }
    },
    async updateSupplierProduct(id: string, input: UpdateSupplierProductInput) {
        const existingIngMapping = await supplierRepository.findSupplierIngredientById(id);
        if (existingIngMapping) {
            const supplierId = input.supplierId ?? existingIngMapping.supplierId;
            const ingredientId = input.productId ?? existingIngMapping.ingredientId;
            await ensureSupplier(supplierId);
            const ingredient = await supplierRepository.findActiveIngredientById(ingredientId);
            if (!ingredient) throw new HttpError(404, 'Ingredient not found.');
            const duplicate = await supplierRepository.findSupplierIngredientByPair(supplierId, ingredientId);
            if (duplicate && duplicate.id !== id) throw new HttpError(409, 'Nhà cung cấp này đã được gán cho nguyên liệu này.');

            const updateConversion = hasConversionUpdate(input);
            const conversion = updateConversion ? resolveConversion({
                purchaseUnit: input.purchaseUnit === undefined ? existingIngMapping.purchaseUnit : input.purchaseUnit,
                conversionQuantity: input.conversionQuantity === undefined ? Number(existingIngMapping.conversionQuantity) : input.conversionQuantity,
                conversionTargetUnit: input.conversionTargetUnit === undefined && input.purchaseUnit === undefined &&
                    input.conversionQuantity === undefined ? existingIngMapping.conversionTargetUnit : input.conversionTargetUnit
            }, ingredient.baseUnit, false) : undefined;
            const convQty = updateConversion ? conversion?.conversionQuantity ?? 1 : Number(existingIngMapping.conversionQuantity || 1);
            const packPrice = input.price !== undefined
                ? Number(input.price)
                : Number(existingIngMapping.pricePerBaseUnit || 0) * Number(existingIngMapping.conversionQuantity || 1);
            const terms = input.termsBasis === 'PURCHASE_UNIT' ? resolvePurchaseTerms(input, convQty, false) : undefined;
            const pricePerBaseUnit = terms?.unitPrice ?? new Prisma.Decimal(packPrice).div(convQty);

            return toSupplierIngredientDto(await supplierRepository.updateSupplierIngredient(id, {
                ...(input.supplierId !== undefined ? { supplierId } : {}),
                ...(input.productId !== undefined ? { ingredientId } : {}),
                pricePerBaseUnit,
                ...(input.supplierSku !== undefined ? { supplierSku: normalize(input.supplierSku) } : {}),
                ...(input.minOrderQuantity !== undefined ? { minOrderQuantity: terms?.minOrderQuantity ?? input.minOrderQuantity } : {}),
                ...(input.leadTimeDays !== undefined ? { leadTimeDays: input.leadTimeDays } : {}),
                ...(input.isPreferred !== undefined ? { isPreferred: input.isPreferred } : {}),
                ...(updateConversion ? { purchaseUnit: conversion?.purchaseUnit ?? ingredient.baseUnit,
                    conversionQuantity: new Prisma.Decimal(convQty), conversionTargetUnit: ingredient.baseUnit } : {})
            }));
        }

        const current = await ensureSupplierProduct(id);
        const supplierId = input.supplierId ?? current.supplierId;
        const productId = input.productId ?? current.productId;
        await ensureSupplier(supplierId); await ensureProduct(productId);
        const duplicate = await supplierRepository.findSupplierProductByPair(supplierId, productId);
        if (duplicate && duplicate.id !== id) throw new HttpError(409, 'Supplier already provides this product.');
        const updateConversion = hasConversionUpdate(input);
        const conversion = updateConversion ? resolveConversion({
            purchaseUnit: input.purchaseUnit === undefined ? current.purchaseUnit : input.purchaseUnit,
            conversionQuantity: input.conversionQuantity === undefined ? current.conversionQuantity : input.conversionQuantity,
            conversionTargetUnit: input.conversionTargetUnit === undefined && input.purchaseUnit === undefined &&
                input.conversionQuantity === undefined ? current.conversionTargetUnit : input.conversionTargetUnit
        }, await productStockUnit(productId), true) : undefined;
        if (input.termsBasis === 'PURCHASE_UNIT' && !conversion)
            throw new HttpError(400, 'Vui lòng nhập quy cách đặt hàng.');
        const terms = input.termsBasis === 'PURCHASE_UNIT' ? resolvePurchaseTerms(input, conversion!.conversionQuantity, true) : undefined;
        return toSupplierProductDto(await supplierRepository.updateSupplierProduct(id, {
            ...(input.supplierId !== undefined ? { supplierId } : {}),
            ...(input.productId !== undefined ? { productId } : {}),
            ...(input.price !== undefined ? { price: terms?.unitPrice ?? input.price } : {}),
            ...(input.supplierSku !== undefined ? { supplierSku: normalize(input.supplierSku) } : {}),
            ...(input.minOrderQuantity !== undefined ? { minOrderQuantity: terms?.minOrderQuantity ?? input.minOrderQuantity } : {}),
            ...(input.leadTimeDays !== undefined ? { leadTimeDays: input.leadTimeDays } : {}),
            ...(input.isPreferred !== undefined ? { isPreferred: input.isPreferred } : {}),
            ...(updateConversion ? { purchaseUnit: conversion?.purchaseUnit ?? null,
                conversionQuantity: conversion?.conversionQuantity ?? null,
                conversionTargetUnit: conversion?.conversionTargetUnit ?? null } : {})
        }));
    },
    async deleteSupplierProduct(id: string) {
        const existingIngMapping = await supplierRepository.findSupplierIngredientById(id);
        if (existingIngMapping) {
            return toSupplierIngredientDto(await supplierRepository.deleteSupplierIngredient(id));
        }
        await ensureSupplierProduct(id);
        return toSupplierProductDto(await supplierRepository.deleteSupplierProduct(id));
    }
};
