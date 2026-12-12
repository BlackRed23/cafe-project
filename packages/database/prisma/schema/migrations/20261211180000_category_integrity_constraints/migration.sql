-- Enforce normalized case-insensitive unique category names within each CategoryKind
-- and protect Category deletions from cascading/nullifying Ingredient references.

-- 1. Change Ingredient.categoryId FK from ON DELETE SET NULL to ON DELETE RESTRICT
ALTER TABLE "Ingredient" DROP CONSTRAINT IF EXISTS "Ingredient_categoryId_fkey";
ALTER TABLE "Ingredient"
  ADD CONSTRAINT "Ingredient_categoryId_fkey"
  FOREIGN KEY ("categoryId") REFERENCES "Category"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2. Unique index on normalized name (Unicode NFC + trim + collapse whitespace + lowercase) per kind
CREATE UNIQUE INDEX IF NOT EXISTS "Category_normalized_name_kind_key"
  ON "Category" (lower(btrim(regexp_replace(normalize("name", NFC), '\s+', ' ', 'g'))), "kind");
