import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  evaluateProductAvailability,
  resolveItemIngredientUsage,
  type ProductAvailabilityResult,
  type RecipeLine,
  type RequiredVariantGroupInput,
  type VariantOptionAvailabilityInput,
  type VariantRecipeRule,
} from '../../shared/bom';
import type { IngredientType, ProductType, RecipeRuleType } from '../../shared/types';
import { computeNewWacMicros } from '../../shared/wac';
import { isIngredientCategory, type IngredientCategory } from '../../shared/ingredientCategories';
import { afterCommit, withTransaction } from '../db/transaction';
import { getRealtimeHub } from '../realtime/hub';

function scheduleCatalogAvailabilityEvent(
  db: DatabaseSync,
  outletId: string,
  reason: 'STOCK_IN' | 'BATCH_PRODUCTION' | 'STOCK_OPNAME' | 'WASTE',
  details?: Record<string, unknown>,
): void {
  afterCommit(db, () => {
    const hub = getRealtimeHub(db);
    if (!hub) return;
    const payload = {
      reason,
      ...details,
      updatedAt: new Date().toISOString(),
    };
    hub.publish(outletId, 'pos', 'catalog.availability.updated', payload);
    hub.publish(outletId, 'catalog', 'catalog.availability.updated', payload);
  });
}

export type StockMovementType =
  | 'STOCK_IN'
  | 'BATCH_CONSUME'
  | 'BATCH_PRODUCE'
  | 'SALE'
  | 'VOID_RESTOCK'
  | 'WASTE'
  | 'OPNAME';

export class InventoryError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  readonly code: string;
  readonly userMessage: string;

  constructor(
    status: 400 | 403 | 404 | 409,
    code: string,
    userMessage: string,
    technicalMessage?: string,
  ) {
    super(technicalMessage ?? userMessage);
    this.name = 'InventoryError';
    this.status = status;
    this.code = code;
    this.userMessage = userMessage;
  }
}

export interface IngredientRecord {
  id: string;
  outletId: string;
  sku: string;
  name: string;
  ingredientType: IngredientType;
  category: IngredientCategory | null;
  baseUnit: string;
  purchaseUnit: string;
  purchaseConversion: number;
  currentStock: number;
  minStock: number;
  wacCostMicros: number;
  subRecipeYieldQty: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateIngredientInput {
  name: string;
  sku: string;
  ingredientType: IngredientType;
  category?: IngredientCategory | null;
  baseUnit: string;
  purchaseUnit?: string;
  purchaseConversion?: number;
  minStock?: number;
  subRecipeYieldQty?: number | null;
  isActive?: boolean;
}

export interface UpdateIngredientInput {
  name?: string;
  sku?: string;
  category?: IngredientCategory | null;
  baseUnit?: string;
  purchaseUnit?: string;
  purchaseConversion?: number;
  minStock?: number;
  subRecipeYieldQty?: number | null;
  isActive?: boolean;
}

export interface ListIngredientsFilter {
  ingredientType?: IngredientType;
  includeInactive?: boolean;
  search?: string;
}

export interface RecordStockInInput {
  ingredientId: string;
  qtyBase?: number;
  purchaseQty?: number;
  totalCostRp: number;
  note?: string;
}

export interface StockInResult {
  movementId: string;
  ingredientId: string;
  addedQtyBase: number;
  previousStock: number;
  newStock: number;
  previousWacMicros: number;
  newWacMicros: number;
  unitCostMicros: number;
  totalCostRp: number;
}

export interface SubRecipeFormulaLineInput {
  ingredientId: string;
  qty: number;
}

export interface SaveSubRecipeFormulaInput {
  yieldQty: number;
  lines: SubRecipeFormulaLineInput[];
}

export interface SubRecipeFormulaRecord {
  subRecipeId: string;
  yieldQty: number;
  lines: SubRecipeFormulaLineInput[];
}

export interface SubRecipeFormulaDetailLine {
  ingredientId: string;
  ingredientName: string;
  ingredientSku: string;
  baseUnit: string;
  qty: number;
}

export interface SubRecipeFormulaDetail {
  ingredientId: string;
  yieldQty: number | null;
  lines: SubRecipeFormulaDetailLine[];
}

export interface ProduceBatchInput {
  subRecipeId: string;
  batchMultiplier: number;
  actualYieldQty?: number;
  note?: string;
}

export interface BatchProductionResult {
  id: string;
  subRecipeId: string;
  batchMultiplier: number;
  theoreticalYieldQty: number;
  actualYieldQty: number;
  totalCostRp: number;
  unitCostMicros: number;
  newStock: number;
  newWacMicros: number;
}

export interface StockOpnameItemInput {
  ingredientId: string;
  physicalStock: number;
  note?: string;
}

export interface RecordStockOpnameInput {
  items: StockOpnameItemInput[];
}

export interface StockOpnameResult {
  id: string;
  ingredientId: string;
  systemQty: number;
  physicalStock: number;
  diffQty: number;
  totalCostRp: number;
  note: string;
}

export interface RecordWasteInput {
  ingredientId: string;
  qtyBase: number;
  reason: string;
  note?: string;
}

export interface WasteResult {
  movementId: string;
  ingredientId: string;
  qtyBase: number;
  previousStock: number;
  newStock: number;
  unitCostMicros: number;
  totalCostRp: number;
  reason: string;
  note: string;
}

export interface ListStockMovementsFilter {
  ingredientId?: string;
  movementType?: StockMovementType;
  limit?: number;
}

export interface StockMovementRecord {
  id: string;
  outletId: string;
  ingredientId: string;
  ingredientName: string;
  ingredientSku: string;
  baseUnit: string;
  movementType: StockMovementType;
  qtyDelta: number;
  balanceAfter: number;
  unitCostMicros: number;
  totalCostRp: number;
  referenceType: string | null;
  referenceId: string | null;
  notes: string;
  userId: string | null;
  userName: string | null;
  createdAt: string;
  /** Proof photos of the stock-in receipt this movement belongs to (empty for everything else). */
  photoIds: string[];
  /** A stock in that the owner deleted: a STOCK_IN_REVERSAL row points at it. */
  deleted: boolean;
}

/** referenceType of the row that cancels a deleted stock in; referenceId is the deleted row's id. */
export const STOCK_IN_REVERSAL = 'STOCK_IN_REVERSAL';

export interface DeleteStockInResult {
  /** The reversal row written to the stock card */
  movementId: string;
  deletedMovementId: string;
  ingredientId: string;
  removedQtyBase: number;
  previousStock: number;
  newStock: number;
  previousWacMicros: number;
  newWacMicros: number;
}

export interface OutletAvailabilityResult {
  products: Record<string, ProductAvailabilityResult>;
}

interface IngredientRow {
  id: string;
  outlet_id: string;
  sku: string;
  name: string;
  ingredient_type: IngredientType;
  category: IngredientCategory | null;
  base_unit: string;
  purchase_unit: string;
  purchase_conversion: number;
  current_stock: number;
  min_stock: number;
  wac_cost_micros: number;
  sub_recipe_yield_qty: number | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface FormulaLineWithComponentRow {
  component_ingredient_id: string;
  qty: number;
  current_stock: number;
  wac_cost_micros: number;
}

interface StockMovementRow {
  id: string;
  outlet_id: string;
  ingredient_id: string;
  ingredient_name: string;
  ingredient_sku: string;
  base_unit: string;
  movement_type: StockMovementType;
  qty_delta: number;
  balance_after: number;
  unit_cost_micros: number;
  total_cost: number;
  reference_type: string | null;
  reference_id: string | null;
  notes: string;
  user_id: string | null;
  user_name: string | null;
  created_at: string;
}

interface ProductRow {
  id: string;
  product_type: ProductType;
  is_active: number;
  manual_available_override: number;
}

interface ProductRecipeRow {
  product_id: string;
  ingredient_id: string;
  qty: number;
  role_tag: string | null;
}

interface VariantGroupRow {
  id: string;
  product_id: string;
  is_required: number;
}

interface VariantRow {
  id: string;
  variant_group_id: string;
}

interface VariantRuleRow {
  variant_id: string;
  rule_type: RecipeRuleType;
  target_role_tag: string | null;
  target_ingredient_id: string | null;
  replacement_ingredient_id: string | null;
  qty: number | null;
  scale_factor: number | null;
}

interface ComboItemRow {
  combo_product_id: string;
  component_product_id: string;
  quantity: number;
}

interface SubRecipeFormulaDetailRow {
  component_ingredient_id: string;
  component_name: string;
  component_sku: string;
  component_base_unit: string;
  qty: number;
}

function roundQty(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function roundPositiveQty(
  value: number,
  code: string,
  message: string,
): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new InventoryError(400, code, message);
  }
  const rounded = roundQty(value);
  if (rounded <= 0) {
    throw new InventoryError(400, code, message);
  }
  return rounded;
}

function computeTotalCostMagnitudeRp(
  qty: number,
  wacCostMicros: number,
): number {
  const rounded = Math.round((Math.abs(qty) * wacCostMicros) / 1000);
  return rounded === 0 ? 0 : rounded;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Error && /UNIQUE constraint failed/i.test(err.message)
  );
}

function toIngredientRecord(row: IngredientRow): IngredientRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    sku: row.sku,
    name: row.name,
    ingredientType: row.ingredient_type,
    category: row.category ?? null,
    baseUnit: row.base_unit,
    purchaseUnit: row.purchase_unit,
    purchaseConversion: row.purchase_conversion,
    currentStock: row.current_stock,
    minStock: row.min_stock,
    wacCostMicros: row.wac_cost_micros,
    subRecipeYieldQty: row.sub_recipe_yield_qty,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toStockMovementRecord(
  row: StockMovementRow,
  photoIds: string[] = [],
  deleted = false,
): StockMovementRecord {
  return {
    id: row.id,
    outletId: row.outlet_id,
    ingredientId: row.ingredient_id,
    ingredientName: row.ingredient_name,
    ingredientSku: row.ingredient_sku,
    baseUnit: row.base_unit,
    movementType: row.movement_type,
    qtyDelta: row.qty_delta,
    balanceAfter: row.balance_after,
    unitCostMicros: row.unit_cost_micros,
    totalCostRp: row.total_cost,
    referenceType: row.reference_type,
    referenceId: row.reference_id,
    notes: row.notes,
    userId: row.user_id,
    userName: row.user_name,
    createdAt: row.created_at,
    photoIds,
    deleted,
  };
}

function requireIngredientRow(
  db: DatabaseSync,
  outletId: string,
  ingredientId: string,
): IngredientRow {
  const row = db
    .prepare(
      'SELECT * FROM ingredients WHERE id = ? AND outlet_id = ?',
    )
    .get(ingredientId, outletId) as IngredientRow | undefined;
  if (!row) {
    throw new InventoryError(404, 'INGREDIENT_NOT_FOUND', 'Ingredient not found.');
  }
  return row;
}

function hasCycleFrom(
  startId: string,
  adjacency: Map<string, string[]>,
): boolean {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function dfs(nodeId: string): boolean {
    if (visiting.has(nodeId)) {
      return true;
    }
    if (visited.has(nodeId)) {
      return false;
    }
    visiting.add(nodeId);
    const neighbors = adjacency.get(nodeId) ?? [];
    for (const nextId of neighbors) {
      if (dfs(nextId)) {
        return true;
      }
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
    return false;
  }

  return dfs(startId);
}

export function createIngredient(
  db: DatabaseSync,
  outletId: string,
  input: CreateIngredientInput,
): IngredientRecord {
  const name = input.name.trim();
  const sku = input.sku.trim();
  const baseUnit = input.baseUnit.trim();
  const purchaseUnit = (input.purchaseUnit ?? baseUnit).trim();
  const purchaseConversion = input.purchaseConversion ?? 1;
  const minStock = input.minStock ?? 0;
  const isActive = input.isActive ?? true;
  const category = input.category ?? null;

  if (!name) {
    throw new InventoryError(400, 'VALIDATION_ERROR', 'Enter an ingredient name.');
  }
  if (!sku) {
    throw new InventoryError(400, 'VALIDATION_ERROR', 'Enter an ingredient SKU.');
  }
  if (!baseUnit) {
    throw new InventoryError(400, 'VALIDATION_ERROR', 'Enter a base unit.');
  }
  if (!purchaseUnit) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      'Enter a purchase unit.',
    );
  }
  if (!Number.isFinite(purchaseConversion) || purchaseConversion <= 0) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      'The purchase conversion must be greater than 0.',
    );
  }
  if (!Number.isFinite(minStock) || minStock < 0) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      "Minimum stock can't be negative.",
    );
  }
  if (category !== null && !isIngredientCategory(category)) {
    throw new InventoryError(400, 'VALIDATION_ERROR', 'Choose a category from the list.');
  }

  let subRecipeYieldQty: number | null = null;
  if (input.subRecipeYieldQty !== undefined && input.subRecipeYieldQty !== null) {
    if (input.ingredientType !== 'SUB_RECIPE') {
      throw new InventoryError(
        400,
        'VALIDATION_ERROR',
        'Production yield only applies to sub-recipe ingredients.',
      );
    }
    if (!Number.isFinite(input.subRecipeYieldQty) || input.subRecipeYieldQty <= 0) {
      throw new InventoryError(
        400,
        'VALIDATION_ERROR',
        'The sub-recipe production yield must be greater than 0.',
      );
    }
    subRecipeYieldQty = input.subRecipeYieldQty;
  }

  const id = randomUUID();
  try {
    db.prepare(
      `INSERT INTO ingredients (
        id, outlet_id, sku, name, ingredient_type, category,
        base_unit, purchase_unit, purchase_conversion,
        current_stock, min_stock, wac_cost_micros,
        sub_recipe_yield_qty, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)`,
    ).run(
      id,
      outletId,
      sku,
      name,
      input.ingredientType,
      category,
      baseUnit,
      purchaseUnit,
      purchaseConversion,
      minStock,
      subRecipeYieldQty,
      isActive ? 1 : 0,
    );
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new InventoryError(409, 'DUPLICATE_SKU', 'That ingredient SKU is already used.');
    }
    throw err;
  }

  return toIngredientRecord(requireIngredientRow(db, outletId, id));
}

export function updateIngredient(
  db: DatabaseSync,
  outletId: string,
  ingredientId: string,
  input: UpdateIngredientInput,
): IngredientRecord {
  const existing = requireIngredientRow(db, outletId, ingredientId);
  const updates: string[] = [];
  const params: Array<string | number | null> = [];

  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) {
      throw new InventoryError(400, 'VALIDATION_ERROR', 'Enter an ingredient name.');
    }
    updates.push('name = ?');
    params.push(trimmed);
  }
  if (input.sku !== undefined) {
    const trimmed = input.sku.trim();
    if (!trimmed) {
      throw new InventoryError(400, 'VALIDATION_ERROR', 'Enter an ingredient SKU.');
    }
    updates.push('sku = ?');
    params.push(trimmed);
  }
  if (input.category !== undefined) {
    if (input.category !== null && !isIngredientCategory(input.category)) {
      throw new InventoryError(400, 'VALIDATION_ERROR', 'Choose a category from the list.');
    }
    updates.push('category = ?');
    params.push(input.category);
  }
  if (input.baseUnit !== undefined) {
    const trimmed = input.baseUnit.trim();
    if (!trimmed) {
      throw new InventoryError(400, 'VALIDATION_ERROR', 'Enter a base unit.');
    }
    updates.push('base_unit = ?');
    params.push(trimmed);
  }
  if (input.purchaseUnit !== undefined) {
    const trimmed = input.purchaseUnit.trim();
    if (!trimmed) {
      throw new InventoryError(
        400,
        'VALIDATION_ERROR',
        'Enter a purchase unit.',
      );
    }
    updates.push('purchase_unit = ?');
    params.push(trimmed);
  }
  if (input.purchaseConversion !== undefined) {
    if (!Number.isFinite(input.purchaseConversion) || input.purchaseConversion <= 0) {
      throw new InventoryError(
        400,
        'VALIDATION_ERROR',
        'The purchase conversion must be greater than 0.',
      );
    }
    updates.push('purchase_conversion = ?');
    params.push(input.purchaseConversion);
  }
  if (input.minStock !== undefined) {
    if (!Number.isFinite(input.minStock) || input.minStock < 0) {
      throw new InventoryError(
        400,
        'VALIDATION_ERROR',
        "Minimum stock can't be negative.",
      );
    }
    updates.push('min_stock = ?');
    params.push(input.minStock);
  }
  if (input.subRecipeYieldQty !== undefined) {
    if (input.subRecipeYieldQty !== null) {
      if (existing.ingredient_type !== 'SUB_RECIPE') {
        throw new InventoryError(
          400,
          'VALIDATION_ERROR',
          'Production yield only applies to sub-recipe ingredients.',
        );
      }
      if (!Number.isFinite(input.subRecipeYieldQty) || input.subRecipeYieldQty <= 0) {
        throw new InventoryError(
          400,
          'VALIDATION_ERROR',
          'The sub-recipe production yield must be greater than 0.',
        );
      }
    }
    updates.push('sub_recipe_yield_qty = ?');
    params.push(input.subRecipeYieldQty);
  }
  if (input.isActive !== undefined) {
    updates.push('is_active = ?');
    params.push(input.isActive ? 1 : 0);
  }

  if (updates.length === 0) {
    throw new InventoryError(400, 'EMPTY_UPDATE', 'Nothing was changed.');
  }

  updates.push("updated_at = datetime('now')");
  params.push(ingredientId, outletId);

  try {
    db.prepare(
      `UPDATE ingredients SET ${updates.join(', ')} WHERE id = ? AND outlet_id = ?`,
    ).run(...params);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new InventoryError(409, 'DUPLICATE_SKU', 'That ingredient SKU is already used.');
    }
    throw err;
  }

  return toIngredientRecord(requireIngredientRow(db, outletId, ingredientId));
}

function countLabelPlain(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Deletes an ingredient that was never used. Anything that points at it (a menu recipe, an
 * option rule, a sub-recipe formula, a batch, a stock movement or a stock count) keeps it,
 * because deleting it would break that history and the cost of goods built on it: the
 * owner deactivates it instead. A sub-recipe's own formula lines go with it.
 */
export function deleteIngredient(
  db: DatabaseSync,
  outletId: string,
  ingredientId: string,
): { deletedId: string } {
  const existing = requireIngredientRow(db, outletId, ingredientId);
  const count = (sql: string, ...params: string[]): number =>
    Number((db.prepare(sql).get(...params) as { n: number }).n);

  const recipes = count(
    'SELECT COUNT(DISTINCT product_id) AS n FROM product_recipes WHERE outlet_id = ? AND ingredient_id = ?',
    outletId,
    ingredientId,
  );
  const rules = count(
    `SELECT COUNT(*) AS n FROM variant_recipe_rules
     WHERE outlet_id = ? AND (target_ingredient_id = ? OR replacement_ingredient_id = ?)`,
    outletId,
    ingredientId,
    ingredientId,
  );
  const formulas = count(
    `SELECT COUNT(DISTINCT sub_recipe_ingredient_id) AS n FROM sub_recipe_formulas
     WHERE component_ingredient_id = ?`,
    ingredientId,
  );
  const history =
    count(
      'SELECT COUNT(*) AS n FROM stock_movements WHERE outlet_id = ? AND ingredient_id = ?',
      outletId,
      ingredientId,
    ) +
    count(
      'SELECT COUNT(*) AS n FROM stock_opnames WHERE outlet_id = ? AND ingredient_id = ?',
      outletId,
      ingredientId,
    ) +
    count(
      'SELECT COUNT(*) AS n FROM batch_productions WHERE sub_recipe_ingredient_id = ?',
      ingredientId,
    );

  const places: string[] = [];
  if (recipes > 0) places.push(countLabelPlain(recipes, 'menu recipe', 'menu recipes'));
  if (rules > 0) places.push(countLabelPlain(rules, 'option rule', 'option rules'));
  if (formulas > 0) {
    places.push(countLabelPlain(formulas, 'sub-recipe formula', 'sub-recipe formulas'));
  }
  const reasons: string[] = [];
  if (places.length > 0) {
    const list =
      places.length === 1
        ? places[0]
        : `${places.slice(0, -1).join(', ')} and ${places[places.length - 1]}`;
    reasons.push(`is used in ${list}`);
  }
  if (history > 0) reasons.push('has stock history');
  if (reasons.length > 0) {
    throw new InventoryError(
      409,
      'INGREDIENT_IN_USE',
      `"${existing.name}" can't be deleted because it ${reasons.join(' and ')}. Deactivate it instead.`,
    );
  }

  db.prepare('DELETE FROM ingredients WHERE id = ? AND outlet_id = ?').run(ingredientId, outletId);
  return { deletedId: ingredientId };
}

export function listIngredients(
  db: DatabaseSync,
  outletId: string,
  filter?: ListIngredientsFilter,
): IngredientRecord[] {
  const conditions: string[] = ['outlet_id = ?'];
  const params: Array<string | number> = [outletId];

  if (filter?.ingredientType) {
    conditions.push('ingredient_type = ?');
    params.push(filter.ingredientType);
  }
  if (filter?.includeInactive === false) {
    conditions.push('is_active = 1');
  }
  if (filter?.search && filter.search.trim().length > 0) {
    const pattern = `%${filter.search.trim()}%`;
    conditions.push('(name LIKE ? OR sku LIKE ?)');
    params.push(pattern, pattern);
  }

  const rows = db
    .prepare(
      `SELECT * FROM ingredients
       WHERE ${conditions.join(' AND ')}
       ORDER BY name ASC, sku ASC`,
    )
    .all(...params) as unknown as IngredientRow[];

  return rows.map(toIngredientRecord);
}

export function recomputeProductAvailabilityForOutlet(
  db: DatabaseSync,
  outletId: string,
): OutletAvailabilityResult {
  const ingredientRows = db
    .prepare('SELECT id, current_stock FROM ingredients WHERE outlet_id = ?')
    .all(outletId) as Array<{ id: string; current_stock: number }>;
  const stockByIngredient = new Map<string, number>();
  for (const row of ingredientRows) {
    stockByIngredient.set(row.id, row.current_stock);
  }

  const products = db
    .prepare(
      `SELECT id, product_type, is_active, manual_available_override
       FROM products
       WHERE outlet_id = ?`,
    )
    .all(outletId) as unknown as ProductRow[];

  const recipeRows = db
    .prepare(
      `SELECT product_id, ingredient_id, qty, role_tag
       FROM product_recipes
       WHERE outlet_id = ?`,
    )
    .all(outletId) as unknown as ProductRecipeRow[];
  const recipesByProduct = new Map<string, RecipeLine[]>();
  for (const row of recipeRows) {
    const list = recipesByProduct.get(row.product_id) ?? [];
    list.push({
      ingredientId: row.ingredient_id,
      qty: row.qty,
      roleTag: row.role_tag,
    });
    recipesByProduct.set(row.product_id, list);
  }

  const groupRows = db
    .prepare(
      `SELECT id, product_id, is_required
       FROM variant_groups
       WHERE outlet_id = ?
       ORDER BY sort_order ASC, id ASC`,
    )
    .all(outletId) as unknown as VariantGroupRow[];
  const groupsByProduct = new Map<string, VariantGroupRow[]>();
  for (const row of groupRows) {
    const list = groupsByProduct.get(row.product_id) ?? [];
    list.push(row);
    groupsByProduct.set(row.product_id, list);
  }

  const variantRows = db
    .prepare(
      `SELECT id, variant_group_id
       FROM variants
       WHERE outlet_id = ? AND is_active = 1
       ORDER BY sort_order ASC, id ASC`,
    )
    .all(outletId) as unknown as VariantRow[];
  const variantsByGroup = new Map<string, VariantRow[]>();
  for (const row of variantRows) {
    const list = variantsByGroup.get(row.variant_group_id) ?? [];
    list.push(row);
    variantsByGroup.set(row.variant_group_id, list);
  }

  const ruleRows = db
    .prepare(
      `SELECT variant_id, rule_type, target_role_tag, target_ingredient_id,
              replacement_ingredient_id, qty, scale_factor
       FROM variant_recipe_rules
       WHERE outlet_id = ?`,
    )
    .all(outletId) as unknown as VariantRuleRow[];
  const rulesByVariant = new Map<string, VariantRecipeRule[]>();
  for (const row of ruleRows) {
    const list = rulesByVariant.get(row.variant_id) ?? [];
    list.push({
      ruleType: row.rule_type,
      targetRoleTag: row.target_role_tag,
      targetIngredientId: row.target_ingredient_id,
      replacementIngredientId: row.replacement_ingredient_id,
      qty: row.qty,
      scaleFactor: row.scale_factor,
    });
    rulesByVariant.set(row.variant_id, list);
  }

  const comboRows = db
    .prepare(
      `SELECT combo_product_id, component_product_id, quantity
       FROM combo_items
       WHERE outlet_id = ?
       ORDER BY sort_order ASC, id ASC`,
    )
    .all(outletId) as unknown as ComboItemRow[];
  const componentsByCombo = new Map<
    string,
    Array<{ productId: string; quantity: number }>
  >();
  for (const row of comboRows) {
    const list = componentsByCombo.get(row.combo_product_id) ?? [];
    list.push({
      productId: row.component_product_id,
      quantity: row.quantity,
    });
    componentsByCombo.set(row.combo_product_id, list);
  }

  const productById = new Map<string, ProductRow>();
  for (const product of products) {
    productById.set(product.id, product);
  }

  const results: Record<string, ProductAvailabilityResult> = {};
  const requiredGroupsByProduct = new Map<string, RequiredVariantGroupInput[]>();

  // Pass 1: evaluate all REGULAR products
  for (const product of products) {
    if (product.product_type !== 'REGULAR') {
      continue;
    }

    const baseRecipe = recipesByProduct.get(product.id) ?? [];
    const productGroups = groupsByProduct.get(product.id) ?? [];
    const requiredVariantGroups: RequiredVariantGroupInput[] = [];
    const optionalVariants: VariantOptionAvailabilityInput[] = [];

    for (const group of productGroups) {
      const groupVariants = (variantsByGroup.get(group.id) ?? []).map((v) => ({
        id: v.id,
        rules: rulesByVariant.get(v.id) ?? [],
      }));
      if (group.is_required === 1) {
        requiredVariantGroups.push({
          id: group.id,
          variants: groupVariants,
        });
      } else {
        optionalVariants.push(...groupVariants);
      }
    }
    requiredGroupsByProduct.set(product.id, requiredVariantGroups);

    const evaluated = evaluateProductAvailability(
      {
        productType: 'REGULAR',
        manualOverride: product.manual_available_override === 1,
        baseRecipe,
        requiredVariantGroups,
        optionalVariants,
      },
      stockByIngredient,
    );

    results[product.id] = evaluated;
  }

  // Build unit ingredient usage options for each regular product (handles variant alternatives)
  const unitOptionsCache = new Map<string, Array<Map<string, number>>>();
  function getRegularUnitUsageOptions(
    product: ProductRow,
  ): Array<Map<string, number>> {
    const cached = unitOptionsCache.get(product.id);
    if (cached) {
      return cached;
    }
    if (product.manual_available_override === 1) {
      const opts = [new Map<string, number>()];
      unitOptionsCache.set(product.id, opts);
      return opts;
    }

    const baseRecipe = recipesByProduct.get(product.id) ?? [];
    const requiredGroups = requiredGroupsByProduct.get(product.id) ?? [];
    if (requiredGroups.length === 0) {
      const opts = [resolveItemIngredientUsage(baseRecipe, [], 1)];
      unitOptionsCache.set(product.id, opts);
      return opts;
    }
    if (requiredGroups.some((g) => g.variants.length === 0)) {
      unitOptionsCache.set(product.id, []);
      return [];
    }

    let combinations: VariantOptionAvailabilityInput[][] = [[]];
    for (const group of requiredGroups) {
      const next: VariantOptionAvailabilityInput[][] = [];
      for (const prefix of combinations) {
        for (const variant of group.variants) {
          next.push([...prefix, variant]);
        }
      }
      combinations = next;
    }

    const opts = combinations.map((combo) =>
      resolveItemIngredientUsage(
        baseRecipe,
        combo.flatMap((v) => v.rules),
        1,
      ),
    );
    unitOptionsCache.set(product.id, opts);
    return opts;
  }

  const STOCK_EPSILON = 1e-9;

  function hasStockForScaledUsage(
    usage: Map<string, number>,
    quantity: number,
    remainingStock: Map<string, number>,
  ): boolean {
    for (const [ingredientId, unitQty] of usage) {
      if (
        (remainingStock.get(ingredientId) ?? 0) + STOCK_EPSILON <
        unitQty * quantity
      ) {
        return false;
      }
    }
    return true;
  }

  function flattenComboComponents(
    comboProductId: string,
    multiplier: number,
    resolving: Set<string>,
  ): Array<{ product: ProductRow; quantity: number }> | null {
    if (resolving.has(comboProductId)) {
      return null;
    }
    const items = componentsByCombo.get(comboProductId) ?? [];
    if (items.length === 0) {
      return null;
    }
    resolving.add(comboProductId);
    const flattened: Array<{ product: ProductRow; quantity: number }> = [];
    for (const item of items) {
      const comp = productById.get(item.productId);
      if (!comp || comp.is_active !== 1) {
        resolving.delete(comboProductId);
        return null;
      }
      const totalQty = item.quantity * multiplier;
      if (comp.product_type === 'COMBO') {
        if (comp.manual_available_override === 1) {
          continue;
        }
        const nested = flattenComboComponents(comp.id, totalQty, resolving);
        if (!nested) {
          resolving.delete(comboProductId);
          return null;
        }
        flattened.push(...nested);
      } else {
        flattened.push({ product: comp, quantity: totalQty });
      }
    }
    resolving.delete(comboProductId);
    return flattened;
  }

  function canSatisfyFlattenedCombo(
    items: Array<{ product: ProductRow; quantity: number }>,
    remainingStock: Map<string, number>,
    index: number,
  ): boolean {
    if (index >= items.length) {
      return true;
    }
    const current = items[index];
    const options = getRegularUnitUsageOptions(current.product);
    for (const optionUsage of options) {
      if (
        !hasStockForScaledUsage(optionUsage, current.quantity, remainingStock)
      ) {
        continue;
      }
      // Save exact prior stock before subtracting scaled usage to prevent floating-point drift on restore
      const previousEntries: Array<[string, number | undefined]> = [];
      for (const [ingredientId, unitQty] of optionUsage) {
        const prev = remainingStock.get(ingredientId);
        previousEntries.push([ingredientId, prev]);
        remainingStock.set(
          ingredientId,
          (prev ?? 0) - unitQty * current.quantity,
        );
      }
      const satisfied = canSatisfyFlattenedCombo(
        items,
        remainingStock,
        index + 1,
      );
      // Restore exact previous stock before returning or trying the next option
      for (const [ingredientId, prev] of previousEntries) {
        if (prev === undefined) {
          remainingStock.delete(ingredientId);
        } else {
          remainingStock.set(ingredientId, prev);
        }
      }
      if (satisfied) {
        return true;
      }
    }
    return false;
  }

  // Pass 2: evaluate all COMBO products dynamically using component quantities & shared stock
  for (const product of products) {
    if (product.product_type !== 'COMBO') {
      continue;
    }
    if (product.manual_available_override === 1) {
      results[product.id] = evaluateProductAvailability(
        {
          productType: 'COMBO',
          manualOverride: true,
          componentAvailability: [],
        },
        stockByIngredient,
      );
      continue;
    }

    const rawItems = componentsByCombo.get(product.id) ?? [];
    if (rawItems.length === 0) {
      results[product.id] = evaluateProductAvailability(
        {
          productType: 'COMBO',
          manualOverride: false,
          componentAvailability: [],
        },
        stockByIngredient,
      );
      continue;
    }

    const flattened = flattenComboComponents(product.id, 1, new Set());
    const canFulfill =
      flattened !== null &&
      canSatisfyFlattenedCombo(flattened, new Map(stockByIngredient), 0);

    results[product.id] = evaluateProductAvailability(
      {
        productType: 'COMBO',
        manualOverride: false,
        componentAvailability: [canFulfill],
      },
      stockByIngredient,
    );
  }

  return { products: results };
}

export function recordStockIn(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: RecordStockInInput,
  receiptId: string | null = null,
): StockInResult {
  if (input.qtyBase !== undefined && input.purchaseQty !== undefined) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      'Fill in either the base unit quantity or the purchase quantity.',
    );
  }
  if (input.qtyBase === undefined && input.purchaseQty === undefined) {
    throw new InventoryError(
      400,
      'INVALID_QTY',
      'Enter the stock-in quantity.',
    );
  }
  if (!Number.isInteger(input.totalCostRp) || input.totalCostRp < 0) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      'The total cost must be a whole number of 0 or more.',
    );
  }

  const note = (input.note ?? '').trim();

  return withTransaction(db, () => {
    const ingredient = requireIngredientRow(db, outletId, input.ingredientId);

    let addedQtyBase: number;
    if (input.qtyBase !== undefined) {
      addedQtyBase = roundPositiveQty(
        input.qtyBase,
        'INVALID_QTY',
        'The stock-in quantity must be greater than 0.',
      );
    } else {
      const purchaseQty = input.purchaseQty as number;
      if (!Number.isFinite(purchaseQty) || purchaseQty <= 0) {
        throw new InventoryError(
          400,
          'INVALID_QTY',
          'The purchase quantity must be greater than 0.',
        );
      }
      addedQtyBase = roundPositiveQty(
        purchaseQty * ingredient.purchase_conversion,
        'INVALID_QTY',
        'The stock-in quantity must be greater than 0.',
      );
    }

    const totalCostRp = input.totalCostRp === 0 ? 0 : input.totalCostRp;
    const previousStock = ingredient.current_stock;
    const previousWacMicros = ingredient.wac_cost_micros;
    const newStock = roundQty(previousStock + addedQtyBase);
    const newWacMicros = computeNewWacMicros(
      previousStock,
      previousWacMicros,
      addedQtyBase,
      totalCostRp,
    );
    const unitCostMicros = Math.round((totalCostRp * 1000) / addedQtyBase) || 0;
    const movementId = randomUUID();

    db.prepare(
      `UPDATE ingredients
       SET current_stock = ?, wac_cost_micros = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(newStock, newWacMicros, ingredient.id, outletId);

    db.prepare(
      `INSERT INTO stock_movements (
        id, outlet_id, ingredient_id, movement_type,
        qty_delta, balance_after, unit_cost_micros, total_cost,
        reference_type, reference_id, notes, user_id
      ) VALUES (?, ?, ?, 'STOCK_IN', ?, ?, ?, ?, 'STOCK_IN', ?, ?, ?)`,
    ).run(
      movementId,
      outletId,
      ingredient.id,
      addedQtyBase,
      newStock,
      unitCostMicros,
      totalCostRp,
      receiptId,
      note,
      userId,
    );

    recomputeProductAvailabilityForOutlet(db, outletId);
    scheduleCatalogAvailabilityEvent(db, outletId, 'STOCK_IN', {
      ingredientId: ingredient.id,
    });

    return {
      movementId,
      ingredientId: ingredient.id,
      addedQtyBase,
      previousStock,
      newStock,
      previousWacMicros,
      newWacMicros,
      unitCostMicros,
      totalCostRp,
    };
  });
}

export interface StockInReceiptPhoto {
  id: string;
  fileName: string;
  mime: string;
  size: number;
}

export interface StockInReceiptResult {
  receiptId: string;
  photoIds: string[];
  stockIns: StockInResult[];
}

/**
 * Saves one purchase (typed by hand or read from a receipt) as a receipt row, its proof photos,
 * and one stock movement per line, all in one transaction: if any line fails nothing is kept.
 * The photo files must already be on disk; the caller removes them when this throws.
 */
export function recordStockInReceipt(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: { lines: RecordStockInInput[]; note?: string },
  photos: StockInReceiptPhoto[],
): StockInReceiptResult {
  if (input.lines.length === 0) {
    throw new InventoryError(400, 'NO_LINES', 'Add at least one item.');
  }
  const note = (input.note ?? '').trim();

  return withTransaction(db, () => {
    const receiptId = randomUUID();
    db.prepare(
      `INSERT INTO stock_in_receipts (id, outlet_id, user_id, note) VALUES (?, ?, ?, ?)`,
    ).run(receiptId, outletId, userId, note);

    photos.forEach((photo, index) => {
      db.prepare(
        `INSERT INTO stock_in_photos (id, receipt_id, outlet_id, file_name, mime_type, size_bytes, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(photo.id, receiptId, outletId, photo.fileName, photo.mime, photo.size, index);
    });

    const stockIns = input.lines.map((line, index) => {
      try {
        return recordStockIn(
          db,
          outletId,
          userId,
          { ...line, note: line.note ?? note },
          receiptId,
        );
      } catch (err) {
        if (err instanceof InventoryError && input.lines.length > 1) {
          throw new InventoryError(err.status, err.code, `Line ${index + 1}: ${err.userMessage}`);
        }
        throw err;
      }
    });

    return { receiptId, photoIds: photos.map((photo) => photo.id), stockIns };
  });
}

export function getSubRecipeFormula(
  db: DatabaseSync,
  outletId: string,
  subRecipeId: string,
): SubRecipeFormulaDetail {
  const target = requireIngredientRow(db, outletId, subRecipeId);
  if (target.ingredient_type !== 'SUB_RECIPE') {
    throw new InventoryError(
      400,
      'NOT_SUB_RECIPE',
      'Formulas only apply to sub-recipe ingredients.',
    );
  }

  const rows = db
    .prepare(
      `SELECT
        f.component_ingredient_id,
        c.name AS component_name,
        c.sku AS component_sku,
        c.base_unit AS component_base_unit,
        f.qty
      FROM sub_recipe_formulas f
      INNER JOIN ingredients c
        ON c.id = f.component_ingredient_id AND c.outlet_id = f.outlet_id
      WHERE f.outlet_id = ? AND f.sub_recipe_ingredient_id = ?
      ORDER BY c.name ASC, c.sku ASC`,
    )
    .all(outletId, subRecipeId) as unknown as SubRecipeFormulaDetailRow[];

  return {
    ingredientId: target.id,
    yieldQty: target.sub_recipe_yield_qty,
    lines: rows.map((row) => ({
      ingredientId: row.component_ingredient_id,
      ingredientName: row.component_name,
      ingredientSku: row.component_sku,
      baseUnit: row.component_base_unit,
      qty: row.qty,
    })),
  };
}

export function saveSubRecipeFormula(
  db: DatabaseSync,
  outletId: string,
  subRecipeId: string,
  input: SaveSubRecipeFormulaInput,
): SubRecipeFormulaRecord {
  const yieldQty = roundPositiveQty(
    input.yieldQty,
    'VALIDATION_ERROR',
    'The sub-recipe expected yield must be greater than 0.',
  );
  if (!input.lines || input.lines.length === 0) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      'A sub-recipe formula needs at least one ingredient.',
    );
  }

  const normalizedLines: SubRecipeFormulaLineInput[] = [];
  const seenComponents = new Set<string>();
  for (const line of input.lines) {
    const qty = roundPositiveQty(
      line.qty,
      'VALIDATION_ERROR',
      'Formula ingredient amounts must be greater than 0.',
    );
    if (seenComponents.has(line.ingredientId)) {
      throw new InventoryError(
        400,
        'DUPLICATE_FORMULA_INGREDIENT',
        "An ingredient can't appear more than once in a formula.",
      );
    }
    seenComponents.add(line.ingredientId);
    normalizedLines.push({ ingredientId: line.ingredientId, qty });
  }

  return withTransaction(db, () => {
    const target = requireIngredientRow(db, outletId, subRecipeId);
    if (target.ingredient_type !== 'SUB_RECIPE') {
      throw new InventoryError(
        400,
        'NOT_SUB_RECIPE',
        'Formulas can only be set for sub-recipe ingredients.',
      );
    }

    for (const line of input.lines) {
      if (line.ingredientId === subRecipeId) {
        throw new InventoryError(
          400,
          'INVALID_RECIPE_CYCLE',
          "A sub-recipe formula can't form a cycle.",
          'INVALID_RECIPE_CYCLE: self-reference detected',
        );
      }
      requireIngredientRow(db, outletId, line.ingredientId);
    }

    // Build full outlet formula graph, substituting the proposed lines for subRecipeId
    const existingEdges = db
      .prepare(
        `SELECT sub_recipe_ingredient_id, component_ingredient_id
         FROM sub_recipe_formulas
         WHERE outlet_id = ?`,
      )
      .all(outletId) as Array<{
      sub_recipe_ingredient_id: string;
      component_ingredient_id: string;
    }>;

    const adjacency = new Map<string, string[]>();
    for (const edge of existingEdges) {
      if (edge.sub_recipe_ingredient_id === subRecipeId) {
        continue;
      }
      const list = adjacency.get(edge.sub_recipe_ingredient_id) ?? [];
      list.push(edge.component_ingredient_id);
      adjacency.set(edge.sub_recipe_ingredient_id, list);
    }
    adjacency.set(
      subRecipeId,
      input.lines.map((l) => l.ingredientId),
    );

    if (hasCycleFrom(subRecipeId, adjacency)) {
      throw new InventoryError(
        400,
        'INVALID_RECIPE_CYCLE',
        "A sub-recipe formula can't form a cycle.",
        'INVALID_RECIPE_CYCLE: cycle detected in sub_recipe_formulas',
      );
    }

    db.prepare(
      `UPDATE ingredients
       SET sub_recipe_yield_qty = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(yieldQty, subRecipeId, outletId);

    db.prepare(
      `DELETE FROM sub_recipe_formulas
       WHERE outlet_id = ? AND sub_recipe_ingredient_id = ?`,
    ).run(outletId, subRecipeId);

    const insertLine = db.prepare(
      `INSERT INTO sub_recipe_formulas (
        id, outlet_id, sub_recipe_ingredient_id, component_ingredient_id, qty
      ) VALUES (?, ?, ?, ?, ?)`,
    );
    for (const line of normalizedLines) {
      insertLine.run(
        randomUUID(),
        outletId,
        subRecipeId,
        line.ingredientId,
        line.qty,
      );
    }

    return {
      subRecipeId,
      yieldQty,
      lines: normalizedLines,
    };
  });
}

export function produceBatch(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: ProduceBatchInput,
): BatchProductionResult {
  if (!Number.isFinite(input.batchMultiplier) || input.batchMultiplier <= 0) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      'The batch multiplier must be greater than 0.',
    );
  }
  if (
    input.actualYieldQty !== undefined &&
    (!Number.isFinite(input.actualYieldQty) || input.actualYieldQty <= 0)
  ) {
    throw new InventoryError(
      400,
      'INVALID_YIELD',
      'The actual production yield must be greater than 0.',
    );
  }

  const note = (input.note ?? '').trim();

  return withTransaction(db, () => {
    const subRecipe = requireIngredientRow(db, outletId, input.subRecipeId);
    if (subRecipe.ingredient_type !== 'SUB_RECIPE') {
      throw new InventoryError(
        400,
        'NOT_SUB_RECIPE',
        'Batch production only applies to sub-recipe ingredients.',
      );
    }
    if (
      subRecipe.sub_recipe_yield_qty === null ||
      subRecipe.sub_recipe_yield_qty <= 0
    ) {
      throw new InventoryError(
        400,
        'FORMULA_NOT_CONFIGURED',
        "The sub-recipe formula isn't set yet.",
      );
    }

    const formulaLines = db
      .prepare(
        `SELECT f.component_ingredient_id, f.qty, c.current_stock, c.wac_cost_micros
         FROM sub_recipe_formulas f
         INNER JOIN ingredients c
           ON c.id = f.component_ingredient_id AND c.outlet_id = f.outlet_id
         WHERE f.outlet_id = ? AND f.sub_recipe_ingredient_id = ?`,
      )
      .all(outletId, subRecipe.id) as unknown as FormulaLineWithComponentRow[];

    if (formulaLines.length === 0) {
      throw new InventoryError(
        400,
        'FORMULA_NOT_CONFIGURED',
        'The sub-recipe formula has no ingredients yet.',
      );
    }

    const theoreticalYieldQty = roundPositiveQty(
      subRecipe.sub_recipe_yield_qty * input.batchMultiplier,
      'INVALID_YIELD',
      'The expected production yield must be greater than 0.',
    );
    const actualYieldQty =
      input.actualYieldQty !== undefined
        ? roundPositiveQty(
            input.actualYieldQty,
            'INVALID_YIELD',
            'The actual production yield must be greater than 0.',
          )
        : theoreticalYieldQty;

    const consumptions = formulaLines.map((line) => {
      const consumeQty = roundPositiveQty(
        line.qty * input.batchMultiplier,
        'INVALID_QTY',
        'The production ingredient amounts are too small after rounding.',
      );
      const lineCostMicros = consumeQty * line.wac_cost_micros;
      return {
        ingredientId: line.component_ingredient_id,
        previousStock: line.current_stock,
        wacCostMicros: line.wac_cost_micros,
        consumeQty,
        lineCostMicros,
        lineCostRp: computeTotalCostMagnitudeRp(
          consumeQty,
          line.wac_cost_micros,
        ),
      };
    });

    const totalBatchCostMicros = consumptions.reduce(
      (sum, item) => sum + item.lineCostMicros,
      0,
    );
    const totalCostRp = Math.round(totalBatchCostMicros / 1000) || 0;
    const batchUnitCostMicros =
      Math.round((totalCostRp * 1000) / actualYieldQty) || 0;
    const newWacMicros = computeNewWacMicros(
      subRecipe.current_stock,
      subRecipe.wac_cost_micros,
      actualYieldQty,
      totalCostRp,
    );
    const newStock = roundQty(subRecipe.current_stock + actualYieldQty);
    const batchId = randomUUID();

    db.prepare(
      `INSERT INTO batch_productions (
        id, outlet_id, sub_recipe_ingredient_id, user_id,
        batch_multiplier, theoretical_yield, actual_yield,
        total_cost, unit_cost_micros, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      batchId,
      outletId,
      subRecipe.id,
      userId,
      input.batchMultiplier,
      theoreticalYieldQty,
      actualYieldQty,
      totalCostRp,
      batchUnitCostMicros,
      note,
    );

    const updateIngredientStock = db.prepare(
      `UPDATE ingredients
       SET current_stock = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    );
    const insertMovement = db.prepare(
      `INSERT INTO stock_movements (
        id, outlet_id, ingredient_id, movement_type,
        qty_delta, balance_after, unit_cost_micros, total_cost,
        reference_type, reference_id, notes, user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'BATCH_PRODUCTION', ?, ?, ?)`,
    );

    for (const item of consumptions) {
      const nextCompStock = roundQty(item.previousStock - item.consumeQty);
      updateIngredientStock.run(nextCompStock, item.ingredientId, outletId);
      insertMovement.run(
        randomUUID(),
        outletId,
        item.ingredientId,
        'BATCH_CONSUME',
        -item.consumeQty,
        nextCompStock,
        item.wacCostMicros,
        item.lineCostRp,
        batchId,
        note,
        userId,
      );
    }

    db.prepare(
      `UPDATE ingredients
       SET current_stock = ?, wac_cost_micros = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(newStock, newWacMicros, subRecipe.id, outletId);

    insertMovement.run(
      randomUUID(),
      outletId,
      subRecipe.id,
      'BATCH_PRODUCE',
      actualYieldQty,
      newStock,
      batchUnitCostMicros,
      totalCostRp,
      batchId,
      note,
      userId,
    );

    recomputeProductAvailabilityForOutlet(db, outletId);
    scheduleCatalogAvailabilityEvent(db, outletId, 'BATCH_PRODUCTION', {
      batchId,
      ingredientId: subRecipe.id,
    });

    return {
      id: batchId,
      subRecipeId: subRecipe.id,
      batchMultiplier: input.batchMultiplier,
      theoreticalYieldQty,
      actualYieldQty,
      totalCostRp,
      unitCostMicros: batchUnitCostMicros,
      newStock,
      newWacMicros,
    };
  });
}

export function recordStockOpname(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: RecordStockOpnameInput,
): StockOpnameResult[] {
  if (!input.items || input.items.length === 0) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      'Enter at least one ingredient for the stock count.',
    );
  }

  const seenIngredientIds = new Set<string>();
  for (const item of input.items) {
    const normalizedId = item.ingredientId.trim();
    if (seenIngredientIds.has(normalizedId)) {
      throw new InventoryError(
        400,
        'DUPLICATE_OPNAME_INGREDIENT',
        "An ingredient can't be chosen more than once in one stock count.",
      );
    }
    seenIngredientIds.add(normalizedId);
  }

  return withTransaction(db, () => {
    const results: StockOpnameResult[] = [];
    const insertOpname = db.prepare(
      `INSERT INTO stock_opnames (
        id, outlet_id, ingredient_id, user_id,
        system_qty, actual_qty, diff_qty, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const updateStock = db.prepare(
      `UPDATE ingredients
       SET current_stock = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    );
    const insertMovement = db.prepare(
      `INSERT INTO stock_movements (
        id, outlet_id, ingredient_id, movement_type,
        qty_delta, balance_after, unit_cost_micros, total_cost,
        reference_type, reference_id, notes, user_id
      ) VALUES (?, ?, ?, 'OPNAME', ?, ?, ?, ?, 'STOCK_OPNAME', ?, ?, ?)`,
    );

    for (const item of input.items) {
      if (!Number.isFinite(item.physicalStock) || item.physicalStock < 0) {
        throw new InventoryError(
          400,
          'VALIDATION_ERROR',
          "Counted stock can't be negative.",
        );
      }

      const ingredient = requireIngredientRow(db, outletId, item.ingredientId);
      const physicalStock = roundQty(item.physicalStock);
      const systemQty = ingredient.current_stock;
      const diffQty = roundQty(physicalStock - systemQty);
      const totalCostRp = computeTotalCostMagnitudeRp(
        diffQty,
        ingredient.wac_cost_micros,
      );
      const note = (item.note ?? '').trim();
      const opnameId = randomUUID();

      insertOpname.run(
        opnameId,
        outletId,
        ingredient.id,
        userId,
        systemQty,
        physicalStock,
        diffQty,
        note,
      );
      updateStock.run(physicalStock, ingredient.id, outletId);
      insertMovement.run(
        randomUUID(),
        outletId,
        ingredient.id,
        diffQty,
        physicalStock,
        ingredient.wac_cost_micros,
        totalCostRp,
        opnameId,
        note,
        userId,
      );

      results.push({
        id: opnameId,
        ingredientId: ingredient.id,
        systemQty,
        physicalStock,
        diffQty,
        totalCostRp,
        note,
      });
    }

    recomputeProductAvailabilityForOutlet(db, outletId);
    scheduleCatalogAvailabilityEvent(db, outletId, 'STOCK_OPNAME', {
      ingredientIds: results.map((r) => r.ingredientId),
    });

    return results;
  });
}

export function recordWaste(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  input: RecordWasteInput,
): WasteResult {
  const qtyBase = roundPositiveQty(
    input.qtyBase,
    'INVALID_QTY',
    'The wasted quantity must be greater than 0.',
  );
  const reason = input.reason.trim();
  if (!reason) {
    throw new InventoryError(
      400,
      'VALIDATION_ERROR',
      'Enter a waste reason.',
    );
  }
  const note = (input.note ?? '').trim();
  const combinedNote = note ? `${reason} - ${note}` : reason;

  return withTransaction(db, () => {
    const ingredient = requireIngredientRow(db, outletId, input.ingredientId);
    const previousStock = ingredient.current_stock;
    const newStock = roundQty(previousStock - qtyBase);
    const totalCostRp = computeTotalCostMagnitudeRp(
      qtyBase,
      ingredient.wac_cost_micros,
    );
    const movementId = randomUUID();

    db.prepare(
      `UPDATE ingredients
       SET current_stock = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(newStock, ingredient.id, outletId);

    db.prepare(
      `INSERT INTO stock_movements (
        id, outlet_id, ingredient_id, movement_type,
        qty_delta, balance_after, unit_cost_micros, total_cost,
        reference_type, reference_id, notes, user_id
      ) VALUES (?, ?, ?, 'WASTE', ?, ?, ?, ?, 'WASTE', NULL, ?, ?)`,
    ).run(
      movementId,
      outletId,
      ingredient.id,
      -qtyBase,
      newStock,
      ingredient.wac_cost_micros,
      totalCostRp,
      combinedNote,
      userId,
    );

    recomputeProductAvailabilityForOutlet(db, outletId);
    scheduleCatalogAvailabilityEvent(db, outletId, 'WASTE', {
      ingredientId: ingredient.id,
    });

    return {
      movementId,
      ingredientId: ingredient.id,
      qtyBase,
      previousStock,
      newStock,
      unitCostMicros: ingredient.wac_cost_micros,
      totalCostRp,
      reason,
      note,
    };
  });
}

export function listStockMovements(
  db: DatabaseSync,
  outletId: string,
  filter?: ListStockMovementsFilter,
): StockMovementRecord[] {
  const conditions: string[] = ['m.outlet_id = ?'];
  const params: Array<string | number> = [outletId];

  if (filter?.ingredientId) {
    conditions.push('m.ingredient_id = ?');
    params.push(filter.ingredientId);
  }
  if (filter?.movementType) {
    conditions.push('m.movement_type = ?');
    params.push(filter.movementType);
  }

  const rawLimit = filter?.limit ?? 100;
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(500, Math.trunc(rawLimit)))
    : 100;
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT
        m.id,
        m.outlet_id,
        m.ingredient_id,
        i.name AS ingredient_name,
        i.sku AS ingredient_sku,
        i.base_unit AS base_unit,
        m.movement_type,
        m.qty_delta,
        m.balance_after,
        m.unit_cost_micros,
        m.total_cost,
        m.reference_type,
        m.reference_id,
        m.notes,
        m.user_id,
        u.name AS user_name,
        m.created_at
      FROM stock_movements m
      INNER JOIN ingredients i
        ON i.id = m.ingredient_id AND i.outlet_id = m.outlet_id
      LEFT JOIN users u
        ON u.id = m.user_id AND u.outlet_id = m.outlet_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY m.created_at DESC, m.rowid DESC
      LIMIT ?`,
    )
    .all(...params) as unknown as StockMovementRow[];

  const isPurchase = (row: StockMovementRow) =>
    row.movement_type === 'STOCK_IN' && row.reference_type !== STOCK_IN_REVERSAL;

  // Photo ids per stock-in receipt, fetched in one query rather than one per row
  const receiptIds = [
    ...new Set(
      rows
        .filter((row) => isPurchase(row) && row.reference_id)
        .map((row) => row.reference_id as string),
    ),
  ];
  const photosByReceipt = new Map<string, string[]>();
  if (receiptIds.length > 0) {
    const photoRows = db
      .prepare(
        `SELECT receipt_id, id FROM stock_in_photos
         WHERE outlet_id = ? AND receipt_id IN (${receiptIds.map(() => '?').join(', ')})
         ORDER BY sort_order ASC`,
      )
      .all(outletId, ...receiptIds) as { receipt_id: string; id: string }[];
    for (const photo of photoRows) {
      const list = photosByReceipt.get(photo.receipt_id) ?? [];
      list.push(photo.id);
      photosByReceipt.set(photo.receipt_id, list);
    }
  }

  // Stock ins on this page that a later reversal cancelled
  const purchaseIds = rows.filter(isPurchase).map((row) => row.id);
  const deletedIds = new Set<string>();
  if (purchaseIds.length > 0) {
    const reversals = db
      .prepare(
        `SELECT reference_id FROM stock_movements
         WHERE outlet_id = ? AND movement_type = 'STOCK_IN' AND reference_type = ?
           AND reference_id IN (${purchaseIds.map(() => '?').join(', ')})`,
      )
      .all(outletId, STOCK_IN_REVERSAL, ...purchaseIds) as { reference_id: string }[];
    for (const reversal of reversals) deletedIds.add(reversal.reference_id);
  }

  return rows.map((row) =>
    toStockMovementRecord(
      row,
      isPurchase(row) && row.reference_id ? (photosByReceipt.get(row.reference_id) ?? []) : [],
      deletedIds.has(row.id),
    ),
  );
}

/**
 * Deletes a stock in the owner recorded by mistake. The row stays in the stock card and a
 * reversal row is added: it takes the quantity back out and removes the purchase from the cost
 * per unit, so past sales and reports keep the numbers they were made with.
 */
export function deleteStockIn(
  db: DatabaseSync,
  outletId: string,
  userId: string,
  movementId: string,
): DeleteStockInResult {
  return withTransaction(db, () => {
    const movement = db
      .prepare(
        `SELECT id, ingredient_id, qty_delta, total_cost FROM stock_movements
         WHERE id = ? AND outlet_id = ? AND movement_type = 'STOCK_IN'
           AND (reference_type IS NULL OR reference_type <> ?)`,
      )
      .get(movementId, outletId, STOCK_IN_REVERSAL) as
      | { id: string; ingredient_id: string; qty_delta: number; total_cost: number }
      | undefined;
    if (!movement) {
      throw new InventoryError(404, 'STOCK_IN_NOT_FOUND', 'Stock in not found.');
    }
    const already = db
      .prepare(
        `SELECT 1 FROM stock_movements
         WHERE outlet_id = ? AND movement_type = 'STOCK_IN' AND reference_type = ? AND reference_id = ?`,
      )
      .get(outletId, STOCK_IN_REVERSAL, movement.id);
    if (already) {
      throw new InventoryError(409, 'STOCK_IN_ALREADY_DELETED', 'This stock in was already deleted.');
    }

    const ingredient = requireIngredientRow(db, outletId, movement.ingredient_id);
    const removedQtyBase = movement.qty_delta;
    const previousStock = ingredient.current_stock;
    const previousWacMicros = ingredient.wac_cost_micros;
    const newStock = roundQty(previousStock - removedQtyBase);

    // Value of the stock that stays, without this purchase
    const remainingValueMicros =
      Math.max(previousStock, 0) * previousWacMicros - movement.total_cost * 1000;
    let newWacMicros: number;
    if (newStock > 0 && remainingValueMicros >= 0) {
      newWacMicros = Math.round(remainingValueMicros / newStock);
    } else {
      // Most of the purchase was already used, or no stock is left: take the last other
      // purchase price, or keep the cost until the next stock in replaces it
      const lastOther = db
        .prepare(
          `SELECT m.unit_cost_micros FROM stock_movements m
           WHERE m.outlet_id = ? AND m.ingredient_id = ? AND m.movement_type = 'STOCK_IN'
             AND m.id <> ? AND m.qty_delta > 0
             AND (m.reference_type IS NULL OR m.reference_type <> ?)
             AND NOT EXISTS (
               SELECT 1 FROM stock_movements r
               WHERE r.outlet_id = m.outlet_id AND r.movement_type = 'STOCK_IN'
                 AND r.reference_type = ? AND r.reference_id = m.id
             )
           ORDER BY m.created_at DESC, m.rowid DESC
           LIMIT 1`,
        )
        .get(outletId, ingredient.id, movement.id, STOCK_IN_REVERSAL, STOCK_IN_REVERSAL) as
        | { unit_cost_micros: number }
        | undefined;
      newWacMicros =
        lastOther && lastOther.unit_cost_micros > 0 ? lastOther.unit_cost_micros : previousWacMicros;
    }

    const reversalId = randomUUID();
    db.prepare(
      `UPDATE ingredients
       SET current_stock = ?, wac_cost_micros = ?, updated_at = datetime('now')
       WHERE id = ? AND outlet_id = ?`,
    ).run(newStock, newWacMicros, ingredient.id, outletId);

    db.prepare(
      `INSERT INTO stock_movements (
        id, outlet_id, ingredient_id, movement_type,
        qty_delta, balance_after, unit_cost_micros, total_cost,
        reference_type, reference_id, notes, user_id
      ) VALUES (?, ?, ?, 'STOCK_IN', ?, ?, ?, ?, ?, ?, '', ?)`,
    ).run(
      reversalId,
      outletId,
      ingredient.id,
      -removedQtyBase,
      newStock,
      Math.round((movement.total_cost * 1000) / removedQtyBase) || 0,
      -movement.total_cost,
      STOCK_IN_REVERSAL,
      movement.id,
      userId,
    );

    recomputeProductAvailabilityForOutlet(db, outletId);
    scheduleCatalogAvailabilityEvent(db, outletId, 'STOCK_IN', { ingredientId: ingredient.id });

    return {
      movementId: reversalId,
      deletedMovementId: movement.id,
      ingredientId: ingredient.id,
      removedQtyBase,
      previousStock,
      newStock,
      previousWacMicros,
      newWacMicros,
    };
  });
}

/** A stock-in proof photo of this outlet, or a 404 when it is unknown or belongs elsewhere. */
export function getStockInPhoto(
  db: DatabaseSync,
  outletId: string,
  photoId: string,
): { fileName: string; mime: string } {
  const row = db
    .prepare(
      `SELECT file_name, mime_type FROM stock_in_photos WHERE id = ? AND outlet_id = ?`,
    )
    .get(photoId, outletId) as { file_name: string; mime_type: string } | undefined;
  if (!row) {
    throw new InventoryError(404, 'PHOTO_NOT_FOUND', 'Photo not found.');
  }
  return { fileName: row.file_name, mime: row.mime_type };
}
