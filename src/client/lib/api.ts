import type {
  DeliveryChannelCode,
  IngredientType,
  KdsStatus,
  OrderStatus,
  OrderType,
  PaymentMethod,
  ProductHighlight,
  ProductType,
  RecipeRuleType,
  RestockDecision,
  Role,
  Station,
} from '../../shared/types';
import type { StandardGroupPreset, StandardOptionKey } from '../../shared/standardGroups';
import type { IngredientCategory } from '../../shared/ingredientCategories';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  responseType?: 'json' | 'text';
  signal?: AbortSignal;
  /** Gives up after this many milliseconds with an ApiError(0, 'TIMEOUT'). No limit when unset. */
  timeoutMs?: number;
}

function buildHeaders(hasBody: boolean): HeadersInit {
  const headers: Record<string, string> = {};
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function defaultErrorMessage(status: number): string {
  if (status === 401) {
    return 'Your session has expired. Sign in again.';
  }
  if (status === 403) {
    return "This account doesn't have permission to do that.";
  }
  if (status === 404) {
    return "The requested data wasn't found on the server.";
  }
  if (status >= 500) {
    return 'The server ran into a problem. Try again in a moment.';
  }
  return "The request couldn't be processed. Check the data you entered.";
}

async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const hasBody = options.body !== undefined;
  // FormData (file uploads) goes as-is so the browser sets the multipart boundary itself
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;

  // With a timeout the request gets its own controller, which the caller's signal also aborts.
  const controller = options.timeoutMs !== undefined ? new AbortController() : null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onCallerAbort: (() => void) | undefined;
  if (controller && options.timeoutMs !== undefined) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs);
    const caller = options.signal;
    if (caller) {
      if (caller.aborted) {
        controller.abort();
      } else {
        onCallerAbort = () => controller.abort();
        caller.addEventListener('abort', onCallerAbort, { once: true });
      }
    }
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'include',
      headers: buildHeaders(hasBody && !isForm),
      body: !hasBody ? undefined : isForm ? (options.body as FormData) : JSON.stringify(options.body),
      signal: controller ? controller.signal : options.signal,
    });
  } catch {
    if (timedOut) {
      throw new ApiError(
        0,
        'TIMEOUT',
        'The server took too long to answer. Check your connection and try again.',
      );
    }
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      "Can't reach the server. Check your connection and try again.",
    );
  } finally {
    clearTimeout(timer);
    if (onCallerAbort) {
      options.signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  if (!response.ok) {
    let message = defaultErrorMessage(response.status);
    let code = 'REQUEST_FAILED';
    let details: Record<string, unknown> | undefined;
    try {
      const payload = (await response.json()) as {
        error?: unknown;
        code?: unknown;
        details?: unknown;
      };
      if (typeof payload.error === 'string' && payload.error.trim().length > 0) {
        message = payload.error;
      }
      if (typeof payload.code === 'string' && payload.code.trim().length > 0) {
        code = payload.code;
      }
      if (
        typeof payload.details === 'object' &&
        payload.details !== null &&
        !Array.isArray(payload.details)
      ) {
        details = payload.details as Record<string, unknown>;
      }
    } catch {
      // Gunakan pesan default berbahasa Indonesia
    }
    const pathname = path.split('?')[0];
    if (
      response.status === 401 &&
      (code === 'UNAUTHORIZED' || code === 'SESSION_EXPIRED') &&
      pathname !== '/api/auth/login' &&
      pathname !== '/api/auth/me'
    ) {
      unauthorizedHandler?.();
    }
    throw new ApiError(response.status, code, message, details);
  }

  if (options.responseType === 'text') {
    return (await response.text()) as T;
  }

  return (await response.json()) as T;
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && String(value).length > 0) {
      sp.set(key, String(value));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

// Auth DTOs
export interface PublicUserDto {
  id: string;
  outlet_id: string;
  name: string;
  email: string | null;
  role: Role;
  is_active: boolean;
  has_pin: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuthTokenDto {
  token: string;
  expiresAt: string;
  user: PublicUserDto;
}

export interface CreateUserPayload {
  name: string;
  email?: string | null;
  password?: string | null;
  role: Role;
  pin?: string | null;
  is_active?: boolean;
}

export interface UpdateUserPayload {
  name?: string;
  email?: string | null;
  password?: string | null;
  role?: Role;
  pin?: string | null;
  is_active?: boolean;
}

export interface LoginBrandingDto {
  name: string;
  logoUrl: string | null;
}

export const authApi = {
  branding(): Promise<{ branding: LoginBrandingDto | null }> {
    return apiRequest<{ branding: LoginBrandingDto | null }>('/api/auth/branding');
  },
  login(email: string, password: string): Promise<AuthTokenDto> {
    return apiRequest<AuthTokenDto>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
  },
  async logout(): Promise<void> {
    await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  me(options: { timeoutMs?: number } = {}): Promise<{ user: PublicUserDto }> {
    return apiRequest<{ user: PublicUserDto }>('/api/auth/me', { timeoutMs: options.timeoutMs });
  },
  switchPin(pin: string): Promise<AuthTokenDto> {
    return apiRequest<AuthTokenDto>('/api/auth/switch-pin', {
      method: 'POST',
      body: { pin },
    });
  },
  verifyOwnerPin(pin: string): Promise<{ valid: boolean; ownerId?: string }> {
    return apiRequest<{ valid: boolean; ownerId?: string }>('/api/auth/verify-owner-pin', {
      method: 'POST',
      body: { pin },
    });
  },
  listUsers(): Promise<{ users: PublicUserDto[] }> {
    return apiRequest<{ users: PublicUserDto[] }>('/api/auth/users');
  },
  createUser(payload: CreateUserPayload): Promise<{ user: PublicUserDto }> {
    return apiRequest<{ user: PublicUserDto }>('/api/auth/users', {
      method: 'POST',
      body: payload,
    });
  },
  updateUser(id: string, payload: UpdateUserPayload): Promise<{ user: PublicUserDto }> {
    return apiRequest<{ user: PublicUserDto }>(`/api/auth/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
    });
  },
};

// Inventory DTOs
export type StockMovementType =
  | 'STOCK_IN'
  | 'BATCH_CONSUME'
  | 'BATCH_PRODUCE'
  | 'SALE'
  | 'VOID_RESTOCK'
  | 'WASTE'
  | 'OPNAME';

export interface IngredientDto {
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

export interface CreateIngredientPayload {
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

export interface UpdateIngredientPayload {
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

export interface StockInPayload {
  ingredientId: string;
  qtyBase?: number;
  purchaseQty?: number;
  totalCostRp: number;
  note?: string;
}

export interface StockInResultDto {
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

export interface StockInReceiptResultDto {
  receiptId: string;
  photoIds: string[];
  stockIns: StockInResultDto[];
}

/** Where the browser loads a stock-in proof photo (owner session cookie required). */
export function stockInPhotoUrl(photoId: string): string {
  return `/api/inventory/stock-in/photos/${encodeURIComponent(photoId)}`;
}

export interface OpnameResultDto {
  id: string;
  ingredientId: string;
  systemQty: number;
  physicalStock: number;
  diffQty: number;
  totalCostRp: number;
  note: string;
}

export interface WasteResultDto {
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

export interface StockMovementDto {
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
  /** Proof photos of the stock-in receipt (empty for other movements and older stock ins). */
  photoIds: string[];
  /** A stock in the owner deleted; its reversal row has referenceType STOCK_IN_REVERSAL. */
  deleted: boolean;
}

/** referenceType of the row that cancels a deleted stock in. */
export const STOCK_IN_REVERSAL = 'STOCK_IN_REVERSAL';

export interface DeleteStockInResultDto {
  movementId: string;
  deletedMovementId: string;
  ingredientId: string;
  removedQtyBase: number;
  previousStock: number;
  newStock: number;
  previousWacMicros: number;
  newWacMicros: number;
}

export const inventoryApi = {
  listIngredients(params?: {
    type?: IngredientType;
    includeInactive?: boolean;
    search?: string;
  }): Promise<{ ingredients: IngredientDto[] }> {
    const query = buildQuery({
      type: params?.type,
      includeInactive: params?.includeInactive,
      search: params?.search,
    });
    return apiRequest<{ ingredients: IngredientDto[] }>(`/api/inventory/ingredients${query}`);
  },
  createIngredient(payload: CreateIngredientPayload): Promise<{ ingredient: IngredientDto }> {
    return apiRequest<{ ingredient: IngredientDto }>('/api/inventory/ingredients', {
      method: 'POST',
      body: payload,
    });
  },
  updateIngredient(
    id: string,
    payload: UpdateIngredientPayload,
  ): Promise<{ ingredient: IngredientDto }> {
    return apiRequest<{ ingredient: IngredientDto }>(
      `/api/inventory/ingredients/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
  },
  /** Cancels a stock in recorded by mistake; the stock card keeps it, marked deleted. */
  deleteStockIn(movementId: string): Promise<{ deleted: DeleteStockInResultDto }> {
    return apiRequest<{ deleted: DeleteStockInResultDto }>(
      `/api/inventory/stock-in/${encodeURIComponent(movementId)}`,
      { method: 'DELETE' },
    );
  },
  deleteIngredient(id: string): Promise<{ deletedId: string }> {
    return apiRequest<{ deletedId: string }>(
      `/api/inventory/ingredients/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
  },
  /** One purchase (one or more lines) with up to 3 proof photos, saved all-or-nothing. */
  recordStockInReceipt(
    payload: { lines: StockInPayload[]; note?: string },
    photos: Blob[],
  ): Promise<{ receipt: StockInReceiptResultDto }> {
    const form = new FormData();
    form.append('payload', JSON.stringify(payload));
    photos.forEach((photo, index) => {
      form.append('photos', photo, `photo-${index + 1}.jpg`);
    });
    return apiRequest<{ receipt: StockInReceiptResultDto }>('/api/inventory/stock-in/receipt', {
      method: 'POST',
      body: form,
    });
  },
  recordStockIn(payload: StockInPayload): Promise<{ stockIn: StockInResultDto }> {
    return apiRequest<{ stockIn: StockInResultDto }>('/api/inventory/stock-in', {
      method: 'POST',
      body: payload,
    });
  },
  recordOpname(items: { ingredientId: string; physicalStock: number; note?: string }[]): Promise<{
    opnames: OpnameResultDto[];
  }> {
    return apiRequest<{ opnames: OpnameResultDto[] }>('/api/inventory/opname', {
      method: 'POST',
      body: { items },
    });
  },
  recordWaste(payload: {
    ingredientId: string;
    qtyBase: number;
    reason: string;
    note?: string;
  }): Promise<{ waste: WasteResultDto }> {
    return apiRequest<{ waste: WasteResultDto }>('/api/inventory/waste', {
      method: 'POST',
      body: payload,
    });
  },
  listLedger(params?: {
    ingredientId?: string;
    movementType?: StockMovementType;
    limit?: number;
  }): Promise<{ movements: StockMovementDto[] }> {
    const query = buildQuery({
      ingredientId: params?.ingredientId,
      movementType: params?.movementType,
      limit: params?.limit,
    });
    return apiRequest<{ movements: StockMovementDto[] }>(`/api/inventory/ledger${query}`);
  },
};

// Catalog & Settings DTOs
export interface CategoryDto {
  id: string;
  outletId: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  /** Add-on category (syrup, topping); missing in a catalog cached before add-ons existed. */
  isAddon?: boolean;
  addonKind?: 'ADD' | 'SWAP';
  /**
   * Drink or Food for a menu category (a menu picked into it is made at the Bar or the Kitchen by default);
   * null for an add-on category. Missing in a catalog cached before category types existed.
   */
  kind?: CategoryKindDto | null;
  createdAt: string;
}

export type CategoryKindDto = 'DRINK' | 'FOOD';

export interface ProductRecipeLineDto {
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  qty: number;
  roleTag: string | null;
}

export interface VariantRecipeRuleInputDto {
  ruleType: RecipeRuleType;
  targetRoleTag?: string | null;
  targetIngredientId?: string | null;
  replacementIngredientId?: string | null;
  ingredientId?: string | null;
  qty?: number | null;
  scaleFactor?: number | null;
}

export interface VariantRecipeRuleDto {
  id: string;
  ruleType: RecipeRuleType;
  targetRoleTag: string | null;
  targetIngredientId: string | null;
  replacementIngredientId: string | null;
  qty: number | null;
  scaleFactor: number | null;
}

export interface VariantDto {
  id: string;
  name: string;
  /** Which standard option this is (Hot, Large, Less ice…); null for hand-made options. */
  presetKey?: StandardOptionKey | null;
  priceDeltaRp: number;
  isDefault: boolean;
  sortOrder: number;
  isActive: boolean;
  isAvailable: boolean;
  rules: VariantRecipeRuleDto[];
}

export interface VariantGroupDto {
  id: string;
  name: string;
  /** Set on groups made by the menu form's standard groups; null for hand-made groups. */
  preset?: StandardGroupPreset | null;
  /** Set on groups the server copies from an add-on category (syrup, topping). */
  addonCategoryId?: string | null;
  addonTargetIngredientId?: string | null;
  isRequired: boolean;
  isMultiSelect: boolean;
  sortOrder: number;
  variants: VariantDto[];
}

export interface ChannelPriceOverrideDto {
  channelCode: DeliveryChannelCode;
  overridePriceRp: number;
}

export interface ComboItemDto {
  productId: string;
  componentName: string;
  componentStation: Station;
  qty: number;
  allowVariantSelection: boolean;
  sortOrder: number;
}

/** A menu in Deleted menus (owner's call 2026-12-31): hidden everywhere, restorable at any time. */
export interface DeletedProductDto {
  id: string;
  categoryId: string | null;
  name: string;
  imageUrl: string | null;
  productType: ProductType;
  priceRp: number;
  /** SQLite UTC time, `YYYY-MM-DD HH:MM:SS`. */
  deletedAt: string;
}

export interface CatalogProductDto {
  id: string;
  outletId: string;
  categoryId: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  imageUrl: string | null;
  productType: ProductType;
  station: Station;
  priceRp: number;
  isActive: boolean;
  manualAvailableOverride: boolean;
  sortOrder: number;
  isAvailable: boolean;
  unavailableVariantIds: string[];
  channelPrices: Record<string, number>;
  channelPriceOverrides: ChannelPriceOverrideDto[];
  estimatedCogsRp: number;
  normalMarginPct: number;
  ojolNetMarginPct: Record<string, number>;
  baseRecipe: ProductRecipeLineDto[];
  variantGroups: VariantGroupDto[];
  comboItems: ComboItemDto[];
  /** The owner's menu label, shown as a category chip on the cashier screen. */
  highlight: ProductHighlight | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaveProductPayload {
  categoryId?: string | null;
  sku?: string;
  barcode?: string | null;
  name: string;
  description?: string;
  imageUrl?: string | null;
  highlight?: ProductHighlight | null;
  productType: ProductType;
  station: Station;
  priceRp: number;
  isActive?: boolean;
  sortOrder?: number;
  baseRecipe?: { ingredientId: string; qty: number; roleTag?: string | null }[];
  variantGroups?: {
    id?: string;
    name: string;
    preset?: StandardGroupPreset | null;
    isRequired?: boolean;
    isMultiSelect?: boolean;
    sortOrder?: number;
    variants: {
      id?: string;
      name: string;
      presetKey?: StandardOptionKey | null;
      priceDeltaRp?: number;
      isDefault?: boolean;
      sortOrder?: number;
      isActive?: boolean;
      rules?: VariantRecipeRuleInputDto[];
    }[];
  }[];
  /** Add-on categories this menu ticks; the server builds their option groups. */
  addonCategoryIds?: string[];
  addonTargets?: Record<string, string>;
  channelPrices?: { channelCode: DeliveryChannelCode; overridePriceRp: number | null }[];
  comboItems?: {
    productId: string;
    qty: number;
    allowVariantSelection?: boolean;
    sortOrder?: number;
  }[];
}

export interface TableDto {
  id: string;
  outletId: string;
  area: string;
  /** Made by the server from the area, like `IND-01`; never typed in. */
  code: string;
  label: string;
  qrToken: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A place tables are grouped in (Indoor, Teras). A table holds its area's name in `TableDto.area`. The API lists areas A to Z. */
export interface TableAreaDto {
  id: string;
  name: string;
  isActive: boolean;
  /** Tables listed under the area; deleted tables are not counted. */
  tableCount: number;
  /** The 3 letters the codes of this area start with; fixed when the area is made. */
  codePrefix: string;
  /** The code the next table made in this area gets, for the New table form to show. */
  nextCode: string;
}

export type CouponDiscountType = 'PERCENT' | 'FIXED';
export type CouponChannelScope = 'POS' | 'QR' | 'BOTH';

export interface CouponDto {
  id: string;
  outletId: string;
  code: string;
  name: string;
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  channelScope: CouponChannelScope;
  quota: number | null;
  usedCount: number;
  validFrom: string | null;
  validUntil: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SaveCouponPayload {
  code: string;
  name: string;
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscountAmount?: number | null;
  minOrderAmount?: number;
  channelScope?: CouponChannelScope;
  quota?: number | null;
  validFrom?: string | null;
  validUntil?: string | null;
  isActive?: boolean;
}

export interface OutletProfileDto {
  id: string;
  name: string;
  address: string;
  phone: string;
  logoUrl: string | null;
  staticQrisUrl: string | null;
  demoPaymentEnabled: boolean;
  kdsSlaWarnMin: number;
  kdsSlaCriticalMin: number;
  standCount: number;
  printerConfig: Record<string, unknown>;
  language: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaxRuleDto {
  id: string;
  outletId: string;
  orderType: OrderType;
  serviceChargePct: number;
  taxPct: number;
  taxIncludesService: boolean;
  updatedAt: string;
}

export interface DeliveryChannelDto {
  id: string;
  outletId: string;
  channelCode: DeliveryChannelCode;
  displayName: string;
  isActive: boolean;
  defaultMarkupPct: number;
  commissionPct: number;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogResponseDto {
  categories: CategoryDto[];
  products: CatalogProductDto[];
  deliveryChannels: DeliveryChannelDto[];
  taxRules?: TaxRuleDto[];
}

export const catalogApi = {
  /** Stores a menu photo and returns the address to save as the menu's imageUrl. */
  uploadMenuPhoto(photo: Blob): Promise<{ imageUrl: string }> {
    const form = new FormData();
    form.append('photo', photo, 'menu.jpg');
    return apiRequest<{ imageUrl: string }>('/api/catalog/menu-photos', { method: 'POST', body: form });
  },
  getCatalog(includeInactive = true): Promise<CatalogResponseDto> {
    const query = buildQuery({ includeInactive });
    return apiRequest<CatalogResponseDto>(`/api/catalog${query}`);
  },
  listCategories(includeInactive = true): Promise<{ categories: CategoryDto[] }> {
    const query = buildQuery({ includeInactive });
    return apiRequest<{ categories: CategoryDto[] }>(`/api/catalog/categories${query}`);
  },
  createCategory(payload: {
    name: string;
    sortOrder?: number;
    isActive?: boolean;
    isAddon?: boolean;
    addonKind?: 'ADD' | 'SWAP';
    /** Required for a menu category; leave it out for an add-on category. */
    kind?: CategoryKindDto;
  }): Promise<{ category: CategoryDto }> {
    return apiRequest<{ category: CategoryDto }>('/api/catalog/categories', {
      method: 'POST',
      body: payload,
    });
  },
  updateCategory(
    id: string,
    payload: {
      name?: string;
      sortOrder?: number;
      isActive?: boolean;
      isAddon?: boolean;
      addonKind?: 'ADD' | 'SWAP';
      /** Needed when an add-on category becomes a menu category; the server clears it on an add-on. */
      kind?: CategoryKindDto;
    },
  ): Promise<{ category: CategoryDto }> {
    return apiRequest<{ category: CategoryDto }>(
      `/api/catalog/categories/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
  },
  deleteCategory(id: string): Promise<{ deletedId: string }> {
    return apiRequest<{ deletedId: string }>(
      `/api/catalog/categories/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
    );
  },
  createProduct(payload: SaveProductPayload): Promise<{ product: CatalogProductDto }> {
    return apiRequest<{ product: CatalogProductDto }>('/api/catalog/products', {
      method: 'POST',
      body: payload,
    });
  },
  deleteProduct(id: string): Promise<{ deletedId: string }> {
    return apiRequest<{ deletedId: string }>(`/api/catalog/products/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  restoreProduct(id: string): Promise<{ product: CatalogProductDto }> {
    return apiRequest<{ product: CatalogProductDto }>(
      `/api/catalog/products/${encodeURIComponent(id)}/restore`,
      { method: 'POST' },
    );
  },
  listDeletedProducts(): Promise<{ products: DeletedProductDto[] }> {
    return apiRequest<{ products: DeletedProductDto[] }>('/api/catalog/products/deleted');
  },
  updateProduct(
    id: string,
    payload: Partial<SaveProductPayload>,
  ): Promise<{ product: CatalogProductDto }> {
    return apiRequest<{ product: CatalogProductDto }>(
      `/api/catalog/products/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
  },
  setManualOverride(
    id: string,
    manualOverride: boolean,
  ): Promise<{ product: CatalogProductDto }> {
    return apiRequest<{ product: CatalogProductDto }>(
      `/api/catalog/products/${encodeURIComponent(id)}/override`,
      {
        method: 'PATCH',
        body: { manualOverride },
      },
    );
  },
  listTableAreas(): Promise<{ areas: TableAreaDto[] }> {
    return apiRequest<{ areas: TableAreaDto[] }>('/api/catalog/table-areas');
  },
  createTableArea(payload: {
    name: string;
    isActive?: boolean;
  }): Promise<{ area: TableAreaDto }> {
    return apiRequest<{ area: TableAreaDto }>('/api/catalog/table-areas', {
      method: 'POST',
      body: payload,
    });
  },
  updateTableArea(
    id: string,
    payload: { name?: string; isActive?: boolean },
  ): Promise<{ area: TableAreaDto }> {
    return apiRequest<{ area: TableAreaDto }>(
      `/api/catalog/table-areas/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
  },
  deleteTableArea(id: string): Promise<{ deletedId: string }> {
    return apiRequest<{ deletedId: string }>(
      `/api/catalog/table-areas/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
    );
  },
  listTables(includeInactive = true): Promise<{ tables: TableDto[] }> {
    const query = buildQuery({ includeInactive });
    return apiRequest<{ tables: TableDto[] }>(`/api/catalog/tables${query}`);
  },
  createTable(payload: {
    area: string;
    label: string;
    isActive?: boolean;
  }): Promise<{ table: TableDto }> {
    return apiRequest<{ table: TableDto }>('/api/catalog/tables', {
      method: 'POST',
      body: payload,
    });
  },
  updateTable(
    id: string,
    payload: {
      label?: string;
      isActive?: boolean;
    },
  ): Promise<{ table: TableDto }> {
    return apiRequest<{ table: TableDto }>(
      `/api/catalog/tables/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
  },
  deleteTable(id: string): Promise<{ deletedId: string }> {
    return apiRequest<{ deletedId: string }>(
      `/api/catalog/tables/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
    );
  },
  regenerateTableQr(id: string): Promise<{ table: TableDto }> {
    return apiRequest<{ table: TableDto }>(
      `/api/catalog/tables/${encodeURIComponent(id)}/regenerate-qr`,
      {
        method: 'POST',
      },
    );
  },
  fetchTableQrSvg(id: string, origin?: string): Promise<string> {
    const query = buildQuery({ origin });
    return apiRequest<string>(
      `/api/catalog/tables/${encodeURIComponent(id)}/qr-svg${query}`,
      { responseType: 'text' },
    );
  },
  listCoupons(includeInactive = true): Promise<{ coupons: CouponDto[] }> {
    const query = buildQuery({ includeInactive });
    return apiRequest<{ coupons: CouponDto[] }>(`/api/catalog/coupons${query}`);
  },
  createCoupon(payload: SaveCouponPayload): Promise<{ coupon: CouponDto }> {
    return apiRequest<{ coupon: CouponDto }>('/api/catalog/coupons', {
      method: 'POST',
      body: payload,
    });
  },
  updateCoupon(
    id: string,
    payload: Partial<SaveCouponPayload>,
  ): Promise<{ coupon: CouponDto }> {
    return apiRequest<{ coupon: CouponDto }>(
      `/api/catalog/coupons/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
  },
};

export interface SettingsResponseDto {
  outlet: OutletProfileDto;
  taxRules: TaxRuleDto[];
  deliveryChannels: DeliveryChannelDto[];
}

export const settingsApi = {
  getSettings(): Promise<SettingsResponseDto> {
    return apiRequest<SettingsResponseDto>('/api/settings');
  },
  /** Stores the cafe's QRIS image and returns the address to save as the outlet's staticQrisUrl. */
  uploadQrisPhoto(photo: Blob): Promise<{ staticQrisUrl: string }> {
    const form = new FormData();
    form.append('photo', photo, 'qris.jpg');
    return apiRequest<{ staticQrisUrl: string }>('/api/settings/qris-photos', { method: 'POST', body: form });
  },
  updateOutlet(payload: {
    name?: string;
    address?: string;
    phone?: string;
    logoUrl?: string | null;
    staticQrisUrl?: string | null;
    demoPaymentEnabled?: boolean;
    kdsSlaWarnMin?: number;
    kdsSlaCriticalMin?: number;
    standCount?: number;
    printerConfig?: Record<string, unknown>;
    language?: string;
  }): Promise<{ outlet: OutletProfileDto }> {
    return apiRequest<{ outlet: OutletProfileDto }>('/api/settings/outlet', {
      method: 'PATCH',
      body: payload,
    });
  },
  updateTaxRules(
    rules: {
      orderType: OrderType;
      serviceChargePct: number;
      taxPct: number;
      taxIncludesService: boolean;
    }[],
  ): Promise<{ taxRules: TaxRuleDto[] }> {
    return apiRequest<{ taxRules: TaxRuleDto[] }>('/api/settings/tax-rules', {
      method: 'PUT',
      body: { rules },
    });
  },
  updateDeliveryChannels(
    channels: {
      channelCode: DeliveryChannelCode;
      displayName?: string;
      isActive: boolean;
      defaultMarkupPct: number;
      commissionPct: number;
    }[],
  ): Promise<{ deliveryChannels: DeliveryChannelDto[] }> {
    return apiRequest<{ deliveryChannels: DeliveryChannelDto[] }>(
      '/api/settings/delivery-channels',
      {
        method: 'PUT',
        body: { channels },
      },
    );
  },
};

export function formatWacPerUnit(wacCostMicros: number, baseUnit: string): string {
  const perUnit = wacCostMicros / 1000;
  const formatted = new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: perUnit < 100 ? 2 : 0,
  }).format(perUnit);
  return `Rp${formatted}/${baseUnit}`;
}

export function formatQty(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 3,
  }).format(value);
}

export function formatPct(value: number): string {
  const safe = Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : 0;
  return `${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(safe)}%`;
}

// Shifts DTOs & API
export type ShiftStatus = 'OPEN' | 'CLOSED';
export type CashMovementType = 'CASH_IN' | 'CASH_OUT';

export interface ShiftDto {
  id: string;
  outletId: string;
  openedByUserId: string;
  closedByUserId: string | null;
  openingCashRp: number;
  expectedCashRp: number | null;
  actualCashRp: number | null;
  varianceRp: number | null;
  notes: string;
  status: ShiftStatus;
  openedAt: string;
  closedAt: string | null;
}

export interface ShiftSummaryDto extends Omit<ShiftDto, 'expectedCashRp'> {
  cashSalesRp: number;
  cashInRp: number;
  cashOutRp: number;
  cashRefundsRp: number;
  expectedCashRp: number;
  openedByName: string | null;
  closedByName: string | null;
}

export interface CashMovementDto {
  id: string;
  outletId: string;
  shiftId: string;
  userId: string;
  userName: string | null;
  type: CashMovementType;
  amountRp: number;
  note: string;
  createdAt: string;
}

export interface ActiveShiftResponseDto {
  shift: ShiftDto | null;
  summary: ShiftSummaryDto | null;
  cashMovements: CashMovementDto[];
}

export const shiftsApi = {
  getActive(): Promise<ActiveShiftResponseDto> {
    return apiRequest<ActiveShiftResponseDto>('/api/shifts/active');
  },
  open(openingCashRp: number): Promise<{ shift: ShiftDto; summary: ShiftSummaryDto }> {
    return apiRequest<{ shift: ShiftDto; summary: ShiftSummaryDto }>('/api/shifts/open', {
      method: 'POST',
      body: { openingCashRp },
    });
  },
  recordCashMovement(payload: {
    type: CashMovementType;
    amountRp: number;
    note: string;
  }): Promise<{ movement: CashMovementDto; summary: ShiftSummaryDto }> {
    return apiRequest<{ movement: CashMovementDto; summary: ShiftSummaryDto }>(
      '/api/shifts/cash-movement',
      {
        method: 'POST',
        body: payload,
      },
    );
  },
  close(actualCashRp: number, notes?: string): Promise<{ shift: ShiftDto }> {
    return apiRequest<{ shift: ShiftDto }>('/api/shifts/close', {
      method: 'POST',
      body: notes !== undefined ? { actualCashRp, notes } : { actualCashRp },
    });
  },
  history(limit?: number): Promise<{ shifts: ShiftSummaryDto[] }> {
    const query = buildQuery({ limit });
    return apiRequest<{ shifts: ShiftSummaryDto[] }>(`/api/shifts/history${query}`);
  },
};

// Orders DTOs & API
export interface OrderItemComboSelectionInputDto {
  componentProductId: string;
  variantIds?: string[];
}

export interface OrderItemInputDto {
  productId?: string | null;
  isCustom?: boolean;
  name?: string;
  unitPriceRp?: number;
  station?: Station;
  qty: number;
  variantIds?: string[];
  comboSelections?: OrderItemComboSelectionInputDto[];
  notes?: string;
}

export interface OrderPaymentInputDto {
  method: PaymentMethod;
  amountRp: number;
  tenderRp?: number;
  cashReceivedRp?: number;
  referenceNo?: string | null;
}

export interface SaveDraftPayload {
  draftId?: string;
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  externalOrderRef?: string | null;
  tableId?: string | null;
  standNumber?: number | null;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: OrderItemInputDto[];
}

export interface CheckoutPosPayload {
  draftId?: string;
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  externalOrderRef?: string | null;
  tableId?: string | null;
  standNumber?: number | null;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: OrderItemInputDto[];
  payments: OrderPaymentInputDto[];
}

export interface OfflineOrderSyncItemDto {
  offlineClientId: string;
  localOrderNumber: string;
  createdAt: string;
  orderType: OrderType;
  deliveryChannel?: DeliveryChannelCode | null;
  externalOrderRef?: string | null;
  tableId?: string | null;
  standNumber?: number | null;
  customerName?: string;
  couponCode?: string | null;
  notes?: string;
  items: OrderItemInputDto[];
  payments: OrderPaymentInputDto[];
}

export interface OrderItemVariantDto {
  id: string;
  variantId: string | null;
  groupName: string;
  name: string;
  priceDeltaRp: number;
}

export interface OrderItemDto {
  id: string;
  orderId: string;
  productId: string | null;
  comboParentItemId: string | null;
  isCustom: boolean;
  productName: string;
  station: Station;
  qty: number;
  unitPriceRp: number;
  variantTotalDeltaRp: number;
  lineTotalRp: number;
  unitCogsSnapshot?: number;
  notes: string;
  variants: OrderItemVariantDto[];
}

export interface PaymentRecordDto {
  id: string;
  orderId: string;
  method: PaymentMethod;
  amountRp: number;
  cashReceivedRp: number | null;
  cashChangeRp: number | null;
  referenceNo: string | null;
  provider: string;
  providerRef: string | null;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED';
  confirmedByUserId: string | null;
  paidAt: string;
}

export interface RefundRecordDto {
  id: string;
  outletId: string;
  orderId: string;
  refundShiftId: string | null;
  refundMethod: PaymentMethod;
  amountRp: number;
  reason: string;
  restockDecision: RestockDecision;
  approvedByUserId: string;
  processedByUserId: string;
  refundedAt: string;
  createdAt: string;
}

export interface VoidRefundResultDto {
  id: string | null;
  outletId: string;
  orderId: string;
  orderStatus: 'VOIDED' | 'REFUNDED';
  refundShiftId: string | null;
  refundMethod: PaymentMethod;
  amountRp: number;
  reason: string;
  restockDecision: RestockDecision;
  approvedByUserId: string;
  processedByUserId: string;
  refundedAt: string;
  createdAt: string;
}

export interface KdsTicketItemDto {
  orderItemId: string;
  productName: string;
  displayName: string;
  comboParentName: string | null;
  qty: number;
  variants: string[];
  notes: string;
}

export interface KdsTicketDto {
  id: string;
  outletId: string;
  orderId: string;
  station: 'BAR' | 'KITCHEN';
  kdsStatus: KdsStatus;
  items: KdsTicketItemDto[];
  startedAt: string | null;
  readyAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PrintJobDto {
  id: string;
  outletId: string;
  orderId: string | null;
  shiftId: string | null;
  target: 'RECEIPT' | 'BAR' | 'KITCHEN' | 'SHIFT_SUMMARY';
  payload: Record<string, unknown>;
  status: 'PENDING' | 'SENT' | 'PRINTED' | 'FAILED';
  attempts: number;
  createdAt: string;
}

export interface NegativeStockIngredientDto {
  ingredientId: string;
  name: string;
  balanceAfter: number;
  baseUnit: string;
}

export interface OrderRecordDto {
  id: string;
  outletId: string;
  orderNumber: string;
  offlineClientId: string | null;
  source: 'POS' | 'QR';
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
  tableId: string | null;
  standNumber: number | null;
  shiftId: string | null;
  cashierId: string | null;
  customerName: string;
  queueNumber: string | null;
  status: OrderStatus;
  subtotalRp: number;
  discountRp: number;
  couponId: string | null;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
  platformCommissionPct: number;
  platformCommissionRp: number;
  totalCogsSnapshot?: number;
  notes: string;
  paidAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: OrderItemDto[];
  payments: PaymentRecordDto[];
  refund: RefundRecordDto | null;
}

export interface PaidOrderResultDto {
  order: OrderRecordDto;
  kdsTickets: KdsTicketDto[];
  printJobs: PrintJobDto[];
  hasStockAnomaly: boolean;
  negativeStockIngredients: NegativeStockIngredientDto[];
}

export interface SyncOfflineResultDto {
  offlineClientId: string;
  localOrderNumber: string;
  ok: boolean;
  duplicate: boolean;
  orderId?: string;
  orderNumber?: string;
  order?: OrderRecordDto;
  hasStockAnomaly: boolean;
  negativeStockIngredients?: NegativeStockIngredientDto[];
  hasPricingDrift?: boolean;
  pricingDriftRp?: number;
  error?: string;
  code?: string;
}

export interface VoidRefundPayload {
  ownerPin: string;
  reason: string;
  restockDecision: RestockDecision;
  refundMethod: PaymentMethod;
}

export interface ActiveOrderStationDto {
  station: 'BAR' | 'KITCHEN';
  status: KdsStatus;
}

export interface ActiveOrderSummaryDto {
  id: string;
  orderNumber: string;
  orderType: OrderType;
  source: 'POS' | 'QR';
  customerName: string;
  queueNumber: string | null;
  tableCode: string | null;
  /** The table label, or `Stand N` for a cashier order with a stand number. */
  tableLabel: string | null;
  standNumber: number | null;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
  /** Same text the KDS card shows. */
  locationLabel: string;
  status: OrderStatus;
  createdAt: string;
  /** Latest ticket ready time when every ticket is READY, otherwise null. */
  readyAt: string | null;
  /** One entry per ticket, BAR before KITCHEN. */
  stations: ActiveOrderStationDto[];
}

export interface ActiveOrdersDto {
  ready: ActiveOrderSummaryDto[];
  inKitchen: ActiveOrderSummaryDto[];
}

export const ordersApi = {
  listActive(): Promise<ActiveOrdersDto> {
    return apiRequest<ActiveOrdersDto>('/api/orders/active');
  },
  complete(orderId: string): Promise<{ order: ActiveOrderSummaryDto }> {
    return apiRequest<{ order: ActiveOrderSummaryDto }>(
      `/api/orders/${encodeURIComponent(orderId)}/complete`,
      { method: 'POST' },
    );
  },
  listDrafts(): Promise<{ drafts: OrderRecordDto[] }> {
    return apiRequest<{ drafts: OrderRecordDto[] }>('/api/orders/drafts');
  },
  saveDraft(payload: SaveDraftPayload): Promise<{ draft: OrderRecordDto }> {
    return apiRequest<{ draft: OrderRecordDto }>('/api/orders/drafts', {
      method: 'POST',
      body: payload,
    });
  },
  deleteDraft(id: string): Promise<{ ok: boolean; id: string }> {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/orders/drafts/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      },
    );
  },
  checkout(payload: CheckoutPosPayload): Promise<PaidOrderResultDto> {
    return apiRequest<PaidOrderResultDto>('/api/orders/checkout', {
      method: 'POST',
      body: payload,
    });
  },
  syncOffline(orders: OfflineOrderSyncItemDto[]): Promise<{ results: SyncOfflineResultDto[] }> {
    return apiRequest<{ results: SyncOfflineResultDto[] }>('/api/orders/sync-offline', {
      method: 'POST',
      body: { orders },
    });
  },
  listOrders(params?: {
    status?: Exclude<OrderStatus, 'DRAFT'>;
    shiftId?: string;
    limit?: number;
  }): Promise<{ orders: OrderRecordDto[] }> {
    const query = buildQuery({
      status: params?.status,
      shiftId: params?.shiftId,
      limit: params?.limit,
    });
    return apiRequest<{ orders: OrderRecordDto[] }>(`/api/orders${query}`);
  },
  voidRefund(
    orderId: string,
    payload: VoidRefundPayload,
  ): Promise<{ refund: VoidRefundResultDto; order: OrderRecordDto }> {
    return apiRequest<{ refund: VoidRefundResultDto; order: OrderRecordDto }>(
      `/api/orders/${encodeURIComponent(orderId)}/void-refund`,
      {
        method: 'POST',
        body: payload,
      },
    );
  },
};

// Public QR Menu DTOs & API (never redirects anonymous guests to /login)
async function publicApiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const hasBody = options.body !== undefined;

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: buildHeaders(hasBody),
      body: hasBody ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      "Can't reach the server. Check your connection and try again.",
    );
  }

  if (!response.ok) {
    let message = defaultErrorMessage(response.status);
    let code = 'REQUEST_FAILED';
    let details: Record<string, unknown> | undefined;
    try {
      const payload = (await response.json()) as {
        error?: unknown;
        code?: unknown;
        details?: unknown;
      };
      if (typeof payload.error === 'string' && payload.error.trim().length > 0) {
        message = payload.error;
      }
      if (typeof payload.code === 'string' && payload.code.trim().length > 0) {
        code = payload.code;
      }
      if (
        typeof payload.details === 'object' &&
        payload.details !== null &&
        !Array.isArray(payload.details)
      ) {
        details = payload.details as Record<string, unknown>;
      }
    } catch {
      // Gunakan pesan default berbahasa Indonesia
    }
    throw new ApiError(response.status, code, message, details);
  }

  return (await response.json()) as T;
}

export interface PublicQrMenuCategoryDto {
  id: string;
  name: string;
  sortOrder: number;
}

export interface PublicQrMenuVariantDto {
  id: string;
  name: string;
  presetKey?: StandardOptionKey | null;
  priceDeltaRp: number;
  isDefault: boolean;
  sortOrder: number;
  isAvailable: boolean;
}

export interface PublicQrMenuVariantGroupDto {
  id: string;
  name: string;
  preset?: StandardGroupPreset | null;
  isRequired: boolean;
  isMultiSelect: boolean;
  sortOrder: number;
  variants: PublicQrMenuVariantDto[];
}

export interface PublicQrMenuComboItemDto {
  productId: string;
  componentName: string;
  componentStation: Station;
  qty: number;
  allowVariantSelection: boolean;
  sortOrder: number;
}

export interface PublicQrMenuProductDto {
  id: string;
  categoryId: string | null;
  sku: string;
  name: string;
  description: string;
  imageUrl: string | null;
  productType: ProductType;
  station: Station;
  priceRp: number;
  sortOrder: number;
  isAvailable: boolean;
  unavailableVariantIds: string[];
  variantGroups: PublicQrMenuVariantGroupDto[];
  comboItems: PublicQrMenuComboItemDto[];
}

export interface PublicQrMenuDto {
  outlet: {
    name: string;
    address: string;
    phone: string;
    logoUrl: string | null;
    staticQrisUrl: string | null;
    demoPaymentEnabled: boolean;
  };
  table: {
    id: string;
    code: string;
    label: string;
    area: string;
  };
  isOpen: boolean;
  taxRule: {
    orderType: OrderType;
    serviceChargePct: number;
    taxPct: number;
    taxIncludesService: boolean;
  };
  categories: PublicQrMenuCategoryDto[];
  products: PublicQrMenuProductDto[];
}

export interface QrOrderComboSelectionInputDto {
  componentProductId: string;
  variantIds?: string[];
}

export interface QrOrderItemInputDto {
  productId: string;
  qty: number;
  variantIds?: string[];
  comboSelections?: QrOrderComboSelectionInputDto[];
  notes?: string;
}

export interface PublicQrOrderItemDto {
  id: string;
  productId: string | null;
  comboParentItemId: string | null;
  productName: string;
  station: Station;
  qty: number;
  unitPriceRp: number;
  variantTotalDeltaRp: number;
  lineTotalRp: number;
  notes: string;
  variants: OrderItemVariantDto[];
}

export interface PublicQrOrderSummaryDto {
  id: string;
  orderNumber: string;
  source: 'QR';
  orderType: OrderType;
  status: OrderStatus;
  tableId: string | null;
  tableLabel: string | null;
  customerName: string;
  queueNumber: string | null;
  subtotalRp: number;
  discountRp: number;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
  paymentProofUrl: string | null;
  rejectionReason: string | null;
  expiresAt: string | null;
  notes: string;
  paidAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  paymentMethod: PaymentMethod | null;
  paymentStatus: PaymentRecordDto['status'] | null;
  paymentProvider: string | null;
  paymentReferenceNo: string | null;
  items: PublicQrOrderItemDto[];
}

export interface QrPaymentInstructionDto {
  providerCode: string;
  paymentId: string;
  orderId: string;
  orderNumber: string;
  totalRp: number;
  staticQrisUrl: string | null;
  expiresAtMs: number;
  expiresAtIso: string;
  isDemo: boolean;
}

export interface CreateQrOrderResultDto {
  order: PublicQrOrderSummaryDto;
  trackingToken: string;
  paymentInstruction: QrPaymentInstructionDto;
}

export interface MarkQrOrderResultDto {
  order: PublicQrOrderSummaryDto;
  alreadySubmitted?: boolean;
  demoSettled?: boolean;
}

export interface PublicQrOrderStationStatusDto {
  station: 'BAR' | 'KITCHEN';
  status: KdsStatus;
  startedAt: string | null;
  readyAt: string | null;
}

export interface PublicQrOrderReceiptDto {
  outletName: string;
  outletAddress: string;
  outletPhone: string;
  orderNumber: string;
  tableLabel: string | null;
  subtotalRp: number;
  discountRp: number;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
  paidAt: string | null;
  paymentMethod: PaymentMethod | null;
}

export interface PublicQrOrderTrackingDto {
  order: PublicQrOrderSummaryDto & {
    staticQrisUrl: string | null;
    demoPaymentEnabled: boolean;
  };
  stations: PublicQrOrderStationStatusDto[];
  receipt: PublicQrOrderReceiptDto;
}

export interface ValidateQrCouponResultDto {
  valid: true;
  coupon: {
    code: string;
    name: string;
    discountType: 'FIXED' | 'PERCENT';
    discountValue: number;
    maxDiscountAmount: number | null;
    minOrderAmount: number;
  };
  subtotalRp: number;
  discountRp: number;
  serviceChargePct: number;
  serviceChargeRp: number;
  taxPct: number;
  taxRp: number;
  totalRp: number;
}

export interface StockShortageItemDto {
  ingredientId: string;
  name: string;
  neededQty: number;
  availableQty: number;
  baseUnit: string;
}

export const qrPublicApi = {
  getMenu(
    tableCode: string,
    qrToken: string,
    signal?: AbortSignal,
  ): Promise<PublicQrMenuDto> {
    const query = buildQuery({ t: qrToken });
    return publicApiRequest<PublicQrMenuDto>(
      `/api/qr/${encodeURIComponent(tableCode)}${query}`,
      { signal },
    );
  },
  validateCoupon(
    tableCode: string,
    payload: {
      qrToken: string;
      couponCode: string;
      items: QrOrderItemInputDto[];
    },
  ): Promise<ValidateQrCouponResultDto> {
    return publicApiRequest<ValidateQrCouponResultDto>(
      `/api/qr/${encodeURIComponent(tableCode)}/validate-coupon`,
      { method: 'POST', body: payload },
    );
  },
  createOrder(
    tableCode: string,
    payload: {
      qrToken: string;
      customerName?: string;
      couponCode?: string | null;
      notes?: string;
      items: QrOrderItemInputDto[];
    },
  ): Promise<CreateQrOrderResultDto> {
    return publicApiRequest<CreateQrOrderResultDto>(
      `/api/qr/${encodeURIComponent(tableCode)}/orders`,
      { method: 'POST', body: payload },
    );
  },
  markPaid(
    orderId: string,
    payload: {
      trackingToken: string;
      paymentProofUrl?: string | null;
      simulateDemoPay?: boolean;
    },
  ): Promise<MarkQrOrderResultDto> {
    return publicApiRequest<MarkQrOrderResultDto>(
      `/api/qr/orders/${encodeURIComponent(orderId)}/mark-paid`,
      { method: 'POST', body: payload },
    );
  },
  trackOrder(
    orderId: string,
    trackingToken: string,
    signal?: AbortSignal,
  ): Promise<PublicQrOrderTrackingDto> {
    const query = buildQuery({ token: trackingToken });
    return publicApiRequest<PublicQrOrderTrackingDto>(
      `/api/qr/orders/${encodeURIComponent(orderId)}/track${query}`,
      { signal },
    );
  },
};

// Kasir QR Verification Queue DTOs & API
export interface QrQueuePendingOrderDto extends OrderRecordDto {
  tableLabel: string | null;
  tableCode: string | null;
  tableArea: string | null;
  paymentProofUrl: string | null;
  hasPaymentProof?: boolean;
  rejectionReason: string | null;
  expiresAt: string | null;
}

export interface QrOrderPaymentProofDto {
  orderId: string;
  orderNumber: string;
  paymentProofUrl: string | null;
}

export interface QrVerificationQueueDto {
  pendingOrders: QrQueuePendingOrderDto[];
}

export const posQrApi = {
  getQueue(): Promise<QrVerificationQueueDto> {
    return apiRequest<QrVerificationQueueDto>('/api/pos/qr-queue');
  },
  getOrderProof(orderId: string): Promise<QrOrderPaymentProofDto> {
    return apiRequest<QrOrderPaymentProofDto>(
      `/api/pos/qr-queue/${encodeURIComponent(orderId)}/proof`,
    );
  },
  confirmOrder(
    orderId: string,
    opts?: { allowNegativeStock?: boolean },
  ): Promise<PaidOrderResultDto> {
    return apiRequest<PaidOrderResultDto>(
      `/api/pos/qr-queue/${encodeURIComponent(orderId)}/confirm`,
      {
        method: 'POST',
        body: { allowNegativeStock: Boolean(opts?.allowNegativeStock) },
      },
    );
  },
  rejectOrder(
    orderId: string,
    reason: string,
  ): Promise<{ order: OrderRecordDto & { rejectionReason?: string } }> {
    return apiRequest<{ order: OrderRecordDto & { rejectionReason?: string } }>(
      `/api/pos/qr-queue/${encodeURIComponent(orderId)}/reject`,
      {
        method: 'POST',
        body: { reason },
      },
    );
  },
};

// KDS DTOs & API
export type KdsStationFilter = 'ALL' | 'BAR' | 'KITCHEN';
export type KdsQueueStatusFilter = 'ACTIVE' | 'READY';

export interface KdsTicketItemViewDto {
  orderItemId: string;
  name: string;
  qty: number;
  comboTag: string | null;
  variants: string[];
  variantsText: string;
  note: string;
}

export interface KdsTicketViewDto {
  id: string;
  outletId: string;
  orderId: string;
  orderNumber: string;
  source: 'POS' | 'QR';
  orderType: OrderType;
  deliveryChannel: DeliveryChannelCode | null;
  externalOrderRef: string | null;
  locationLabel: string;
  station: 'BAR' | 'KITCHEN';
  status: KdsStatus;
  orderStatus: OrderStatus;
  createdAt: string;
  startedAt: string | null;
  readyAt: string | null;
  updatedAt: string;
  items: KdsTicketItemViewDto[];
}

export interface KdsTicketsResponseDto {
  tickets: KdsTicketViewDto[];
  slaWarnMinutes: number;
  slaCriticalMinutes: number;
}

export const kdsApi = {
  listTickets(params?: {
    station?: KdsStationFilter;
    status?: KdsQueueStatusFilter;
  }): Promise<KdsTicketsResponseDto> {
    const query = buildQuery({
      station: params?.station,
      status: params?.status,
    });
    return apiRequest<KdsTicketsResponseDto>(`/api/kds/tickets${query}`);
  },
  updateTicketStatus(
    ticketId: string,
    status: 'PREPARING' | 'READY',
  ): Promise<{ ticket: KdsTicketViewDto }> {
    return apiRequest<{ ticket: KdsTicketViewDto }>(
      `/api/kds/tickets/${encodeURIComponent(ticketId)}/status`,
      {
        method: 'POST',
        body: { status },
      },
    );
  },
  undoTicket(ticketId: string): Promise<{ ticket: KdsTicketViewDto }> {
    return apiRequest<{ ticket: KdsTicketViewDto }>(
      `/api/kds/tickets/${encodeURIComponent(ticketId)}/undo`,
      {
        method: 'POST',
      },
    );
  },
};

// Reports DTOs & API
export type ReportExportType =
  | 'orders'
  | 'products'
  | 'inventory'
  | 'waste'
  | 'shifts';

export interface ReportDateRangeParams {
  from?: string;
  to?: string;
}

export interface ChannelBreakdownEntryDto {
  orderCount: number;
  subtotalRp: number;
  totalRp: number;
}

export interface HourlyOrderBucketDto {
  hour: number;
  label: string;
  count: number;
  totalRp: number;
}

export interface DailyBucketDto {
  /** WIB calendar day as a `YYYY-MM-DD` slug. */
  date: string;
  orderCount: number;
  totalRp: number;
}

export interface CategorySalesDto {
  /** `null` groups items whose menu has no category (or no menu at all, like a custom line). */
  categoryId: string | null;
  categoryName: string | null;
  sortOrder: number | null;
  qtySold: number;
  /** Sum of top-level `line_total` of paid orders; refunds are not subtracted. */
  itemSalesRp: number;
}

export interface FinancialSummaryDto {
  fromIso: string;
  toIso: string;
  orderCount: number;
  refundCount: number;
  grossSalesRp: number;
  discountRp: number;
  refundsRp: number;
  refundedNetSubtotalRp: number;
  ojolCommissionRp: number;
  netSalesRp: number;
  serviceChargeRp: number;
  taxRp: number;
  totalCogsRp: number;
  grossProfitRp: number;
  grossMarginPct: number;
  byPaymentMethod: Record<PaymentMethod, number>;
  byOrderType: Record<OrderType, ChannelBreakdownEntryDto>;
  bySource: Record<'POS' | 'QR', ChannelBreakdownEntryDto>;
  hourlyOrderCounts: HourlyOrderBucketDto[];
  dailyBuckets: DailyBucketDto[];
  paymentMethodCounts: Record<PaymentMethod, number>;
  salesByCategory: CategorySalesDto[];
}

export interface ProductPerformanceItemDto {
  productId: string | null;
  productName: string;
  productType: ProductType | 'CUSTOM';
  qtySold: number;
  grossSalesRp: number;
  totalCogsRp: number;
  grossProfitRp: number;
  marginPct: number;
}

export interface ProductPerformanceReportDto {
  fromIso: string;
  toIso: string;
  items: ProductPerformanceItemDto[];
}

export interface LowStockItemDto {
  id: string;
  sku: string;
  name: string;
  ingredientType: IngredientType;
  baseUnit: string;
  currentStock: number;
  minStock: number;
  deficitQty: number;
  wacCostMicros: number;
}

export interface IngredientValuationItemDto {
  id: string;
  sku: string;
  name: string;
  ingredientType: IngredientType;
  baseUnit: string;
  currentStock: number;
  minStock: number;
  wacCostMicros: number;
  valuationRp: number;
}

export interface WasteReportItemDto {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  qtyLost: number;
  unitCostMicros: number;
  totalCostRp: number;
  notes: string;
  userName: string | null;
  createdAt: string;
}

export interface OpnameReportItemDto {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  systemQty: number;
  actualQty: number;
  diffQty: number;
  reason: string;
  userName: string | null;
  createdAt: string;
}

export interface BatchProductionReportItemDto {
  id: string;
  subRecipeIngredientId: string;
  subRecipeName: string;
  baseUnit: string;
  batchMultiplier: number;
  theoreticalYield: number;
  actualYield: number;
  totalCostRp: number;
  unitCostMicros: number;
  notes: string;
  userName: string | null;
  createdAt: string;
}

export interface InventoryReportDto {
  fromIso: string;
  toIso: string;
  lowStockItems: LowStockItemDto[];
  totalInventoryValuationRp: number;
  ingredientsValuation: IngredientValuationItemDto[];
  wasteSummary: {
    totalEvents: number;
    totalCostRp: number;
    items: WasteReportItemDto[];
  };
  opnameSummary: {
    totalEvents: number;
    totalAbsDiffQty: number;
    items: OpnameReportItemDto[];
  };
  batchProductions: BatchProductionReportItemDto[];
}

export interface ShiftReportDto {
  fromIso: string;
  toIso: string;
  activeShift: ShiftSummaryDto | null;
  shifts: ShiftSummaryDto[];
}

/** One paid order taken back. `VOID` is an Rp0 order, `REFUND` returned money. */
export interface VoidRefundEntryDto {
  orderId: string;
  orderNumber: string;
  kind: 'VOID' | 'REFUND';
  amountRp: number;
  refundMethod: PaymentMethod | null;
  reason: string;
  restockDecision: 'RESTOCK' | 'WASTE';
  approvedByName: string | null;
  processedByName: string | null;
  at: string;
}

export interface VoidRefundReportDto {
  fromIso: string;
  toIso: string;
  /** Newest first. */
  entries: VoidRefundEntryDto[];
  totalRefundedRp: number;
}

function parseCsvFilename(
  contentDisposition: string | null,
  fallbackType: ReportExportType,
): string {
  const fallback = `report-${fallbackType}.csv`;
  if (!contentDisposition) return fallback;
  const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(contentDisposition);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim()).replace(/[/\\]/g, '_');
      if (decoded.length > 0) return decoded;
    } catch {
      return fallback;
    }
  }
  const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(contentDisposition);
  if (plainMatch?.[1]) {
    const cleaned = plainMatch[1].trim().replace(/[/\\]/g, '_');
    if (cleaned.length > 0) return cleaned;
  }
  return fallback;
}

export const reportsApi = {
  getSummary(
    params?: ReportDateRangeParams,
    signal?: AbortSignal,
  ): Promise<FinancialSummaryDto> {
    const query = buildQuery({ from: params?.from, to: params?.to });
    return apiRequest<FinancialSummaryDto>(`/api/reports/summary${query}`, { signal });
  },
  getProducts(
    params?: ReportDateRangeParams,
    signal?: AbortSignal,
  ): Promise<ProductPerformanceReportDto> {
    const query = buildQuery({ from: params?.from, to: params?.to });
    return apiRequest<ProductPerformanceReportDto>(`/api/reports/products${query}`, {
      signal,
    });
  },
  getInventory(
    params?: ReportDateRangeParams,
    signal?: AbortSignal,
  ): Promise<InventoryReportDto> {
    const query = buildQuery({ from: params?.from, to: params?.to });
    return apiRequest<InventoryReportDto>(`/api/reports/inventory${query}`, { signal });
  },
  getShifts(
    params?: ReportDateRangeParams,
    signal?: AbortSignal,
  ): Promise<ShiftReportDto> {
    const query = buildQuery({ from: params?.from, to: params?.to });
    return apiRequest<ShiftReportDto>(`/api/reports/shifts${query}`, { signal });
  },
  getRefunds(
    params?: ReportDateRangeParams,
    signal?: AbortSignal,
  ): Promise<VoidRefundReportDto> {
    const query = buildQuery({ from: params?.from, to: params?.to });
    return apiRequest<VoidRefundReportDto>(`/api/reports/refunds${query}`, { signal });
  },
  getExportCsvUrl(type: ReportExportType, params?: ReportDateRangeParams): string {
    const query = buildQuery({
      type,
      from: params?.from,
      to: params?.to,
    });
    return `/api/reports/export.csv${query}`;
  },
  async downloadCsv(
    type: ReportExportType,
    params?: ReportDateRangeParams,
  ): Promise<{ filename: string }> {
    const url = reportsApi.getExportCsvUrl(type, params);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        credentials: 'include',
      });
    } catch {
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        "Couldn't download the CSV. Check your connection and try again.",
      );
    }

    if (!response.ok) {
      let message = defaultErrorMessage(response.status);
      let code = 'REQUEST_FAILED';
      try {
        const payload = (await response.json()) as {
          error?: unknown;
          code?: unknown;
        };
        if (typeof payload.error === 'string' && payload.error.trim().length > 0) {
          message = payload.error;
        }
        if (typeof payload.code === 'string' && payload.code.trim().length > 0) {
          code = payload.code;
        }
      } catch {
        // Gunakan pesan default berbahasa Indonesia
      }
      if (
        response.status === 401 &&
        (code === 'UNAUTHORIZED' || code === 'SESSION_EXPIRED')
      ) {
        unauthorizedHandler?.();
      }
      throw new ApiError(response.status, code, message);
    }

    const filename = parseCsvFilename(response.headers.get('Content-Disposition'), type);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      try {
        anchor.click();
      } finally {
        document.body.removeChild(anchor);
      }
    } finally {
      globalThis.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }

    return { filename };
  },
};
