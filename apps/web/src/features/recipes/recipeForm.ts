import type { Ingredient } from '../../types/ingredient.types';
import type { CreateRecipePayload, Recipe } from '../../types/recipe.types';

export type RecipeDraft = Required<Pick<CreateRecipePayload, 'yieldQuantity' | 'laborCost' | 'overheadCost' | 'note' | 'ingredients'>>;

export function recipeUnits(baseUnit: string): string[] {
  return baseUnit === 'g' ? ['g', 'kg'] : baseUnit === 'ml' ? ['ml', 'l'] : baseUnit ? [baseUnit] : [];
}

export function recipeVersionToDraft(recipe: Recipe, ingredients: Ingredient[] = []): RecipeDraft {
  const mappedIngredients = recipe.ingredients.map(({ ingredientId, quantity, unit, baseUnit, isOptional, allowSubstitute, note }) => {
    const matched = ingredients.find(item => item.id === ingredientId);
    const effectiveBaseUnit = matched?.baseUnit ?? baseUnit ?? '';
    const allowedUnits = recipeUnits(effectiveBaseUnit);
    const resolvedUnit = allowedUnits.includes(unit)
      ? unit
      : (!unit && effectiveBaseUnit ? effectiveBaseUnit : unit);
    return {
      ingredientId,
      quantity,
      unit: resolvedUnit,
      isOptional,
      allowSubstitute,
      note: note ?? undefined,
    };
  });

  return {
    yieldQuantity: recipe.yieldQuantity,
    laborCost: recipe.laborCost,
    overheadCost: recipe.overheadCost,
    note: recipe.note ?? '',
    ingredients: mappedIngredients.length > 0
      ? mappedIngredients
      : [{ ingredientId: '', quantity: NaN, unit: '' }],
  };
}

export function normalizedQuantity(quantity: number, unit: string, baseUnit: string): number | null {
  if (!Number.isFinite(quantity) || quantity <= 0 || !recipeUnits(baseUnit).includes(unit)) return null;
  return quantity * (unit === baseUnit ? 1 : 1000);
}

export function validateRecipe(draft: RecipeDraft, ingredients: Ingredient[]) {
  const fields: Record<string, string> = {};
  if (!draft.ingredients.length) fields.ingredients = 'Công thức cần ít nhất một nguyên liệu.';
  if (!Number.isFinite(draft.yieldQuantity) || draft.yieldQuantity <= 0) fields.yieldQuantity = 'Sản lượng phải lớn hơn 0.';
  for (const key of ['laborCost', 'overheadCost'] as const) {
    if (!Number.isFinite(draft[key]) || draft[key] < 0) fields[key] = 'Chi phí phải là số không âm.';
  }
  const used = new Set<string>();
  draft.ingredients.forEach((row, index) => {
    const ingredient = ingredients.find(item => item.id === row.ingredientId);
    if (!ingredient || !ingredient.isActive) fields[`row-${index}`] = 'Chọn nguyên liệu đang hoạt động.';
    else if (normalizedQuantity(row.quantity, row.unit, ingredient.baseUnit) === null) fields[`row-${index}`] = 'Định lượng phải lớn hơn 0; đơn vị phải cùng chiều khối lượng hoặc thể tích với nguyên liệu.';
    else if (used.has(row.ingredientId)) fields[`row-${index}`] = 'Nguyên liệu bị lặp. Gộp định lượng trong một dòng.';
    used.add(row.ingredientId);
  });
  return fields;
}

const SAFE_RECIPE_400_MESSAGES = new Set([
  'Sản phẩm đóng gói hoặc chưa phân loại không được phép sử dụng công thức.',
  'Một nguyên liệu không được lặp lại nhiều dòng trong cùng một công thức.',
]);

export function recipeError(error: unknown): string {
  const response = (error as {
    response?: {
      status?: number;
      data?: {
        message?: string;
        errors?: Array<{ message?: string }>;
      };
    };
  })?.response;
  const rawMessage = response?.data?.message?.trim() ?? '';
  const rawDetail = response?.data?.errors?.find(item => item?.message?.trim())?.message?.trim() ?? '';
  const combinedRaw = `${rawMessage} ${rawDetail}`.trim();

  if (response?.status === 400) {
    if (SAFE_RECIPE_400_MESSAGES.has(rawMessage)) {
      return rawMessage;
    }
    if (/dimension|conversion|khác chiều/i.test(combinedRaw)) {
      return 'Đơn vị nguyên liệu khác chiều đo với đơn vị cơ sở. Vui lòng chọn đơn vị cùng chiều khối lượng hoặc thể tích.';
    }
    return 'Dữ liệu công thức chưa hợp lệ. Kiểm tra định lượng, đơn vị và chi phí.';
  }
  if (response?.status === 409) {
    if (/invalid|unavailable|inactive|ngừng hoạt động/i.test(combinedRaw)) {
      return 'Công thức chứa nguyên liệu không hợp lệ hoặc đã ngừng hoạt động. Vui lòng kiểm tra và tải lại dữ liệu.';
    }
    return 'Công thức xung đột với dữ liệu hiện tại. Kiểm tra trạng thái nguyên liệu và tải lại trước khi thử lại.';
  }
  const messages: Record<number, string> = {
    401: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
    403: 'Bạn không có quyền thực hiện thao tác này. Chỉ ADMIN được tạo và kích hoạt công thức.',
    404: 'Không tìm thấy sản phẩm, nguyên liệu hoặc phiên bản công thức. Vui lòng tải lại dữ liệu.',
    500: 'Máy chủ chưa thể xử lý công thức. Vui lòng thử lại sau.',
  };
  return response?.status ? messages[response.status] ?? 'Không thể hoàn tất thao tác công thức. Vui lòng thử lại sau.' : 'Chưa nhận được xác nhận từ máy chủ. Nội dung nhập được giữ nguyên; tải lại danh sách phiên bản trước khi gửi lại.';
}
