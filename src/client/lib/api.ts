import type {
  DeliveryChannelCode,
  IngredientType,
  OrderType,
  ProductType,
  RecipeRuleType,
  Role,
  Station,
  TableStatus,
} from '../../shared/types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

const TOKEN_STORAGE_KEY = 'pos01_auth_token';
let memoryToken: string | null = null;

export function getAuthToken(): string | null {
  if (memoryToken) {
    return memoryToken;
  }
  try {
    const stored = globalThis.sessionStorage?.getItem(TOKEN_STORAGE_KEY) ?? null;
    memoryToken = stored;
    return stored;
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) {
      globalThis.sessionStorage?.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      globalThis.sessionStorage?.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

export function clearAuthToken(): void {
  setAuthToken(null);
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  responseType?: 'json' | 'text';
  signal?: AbortSignal;
}

function buildHeaders(hasBody: boolean): HeadersInit {
  const headers: Record<string, string> = {};
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function defaultErrorMessage(status: number): string {
  if (status === 401) {
    return 'Sesi masuk tidak valid atau sudah berakhir. Silakan masuk kembali.';
  }
  if (status === 403) {
    return 'Akun ini tidak memiliki izin untuk menjalankan tindakan tersebut.';
  }
  if (status === 404) {
    return 'Data yang diminta tidak ditemukan di server.';
  }
  if (status >= 500) {
    return 'Terjadi gangguan pada server. Coba beberapa saat lagi.';
  }
  return 'Permintaan gagal diproses. Periksa kembali data yang diisi.';
}

async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const hasBody = options.body !== undefined;

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'include',
      headers: buildHeaders(hasBody),
      body: hasBody ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Tidak dapat terhubung ke server. Periksa koneksi jaringan lalu coba lagi.',
    );
  }

  if (!response.ok) {
    let message = defaultErrorMessage(response.status);
    let code = 'REQUEST_FAILED';
    try {
      const payload = (await response.json()) as { error?: unknown; code?: unknown };
      if (typeof payload.error === 'string' && payload.error.trim().length > 0) {
        message = payload.error;
      }
      if (typeof payload.code === 'string' && payload.code.trim().length > 0) {
        code = payload.code;
      }
    } catch {
      // Gunakan pesan default berbahasa Indonesia
    }
    throw new ApiError(response.status, code, message);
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

export const authApi = {
  async login(email: string, password: string): Promise<AuthTokenDto> {
    const result = await apiRequest<AuthTokenDto>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setAuthToken(result.token);
    return result;
  },
  async logout(): Promise<void> {
    try {
      await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      clearAuthToken();
    }
  },
  me(): Promise<{ user: PublicUserDto }> {
    return apiRequest<{ user: PublicUserDto }>('/api/auth/me');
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

export interface SubRecipeFormulaDetailLineDto {
  ingredientId: string;
  ingredientName: string;
  ingredientSku: string;
  baseUnit: string;
  qty: number;
}

export interface SubRecipeFormulaDetailDto {
  ingredientId: string;
  yieldQty: number | null;
  lines: SubRecipeFormulaDetailLineDto[];
}

export interface SaveSubRecipeFormulaPayload {
  yieldQty: number;
  lines: { ingredientId: string; qty: number }[];
}

export interface ProduceBatchPayload {
  subRecipeId: string;
  batchMultiplier: number;
  actualYieldQty?: number;
  note?: string;
}

export interface BatchProductionResultDto {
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
  recordStockIn(payload: StockInPayload): Promise<{ stockIn: StockInResultDto }> {
    return apiRequest<{ stockIn: StockInResultDto }>('/api/inventory/stock-in', {
      method: 'POST',
      body: payload,
    });
  },
  getSubRecipeFormula(ingredientId: string): Promise<SubRecipeFormulaDetailDto> {
    return apiRequest<SubRecipeFormulaDetailDto>(
      `/api/inventory/sub-recipes/${encodeURIComponent(ingredientId)}`,
    );
  },
  saveSubRecipeFormula(
    ingredientId: string,
    payload: SaveSubRecipeFormulaPayload,
  ): Promise<{ formula: { subRecipeId: string; yieldQty: number; lines: { ingredientId: string; qty: number }[] } }> {
    return apiRequest(`/api/inventory/sub-recipes/${encodeURIComponent(ingredientId)}`, {
      method: 'PUT',
      body: payload,
    });
  },
  produceBatch(payload: ProduceBatchPayload): Promise<{ batch: BatchProductionResultDto }> {
    return apiRequest<{ batch: BatchProductionResultDto }>('/api/inventory/batches', {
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
  createdAt: string;
}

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
  productType: ProductType;
  station: Station;
  priceRp: number;
  isActive?: boolean;
  sortOrder?: number;
  baseRecipe?: { ingredientId: string; qty: number; roleTag?: string | null }[];
  variantGroups?: {
    id?: string;
    name: string;
    isRequired?: boolean;
    isMultiSelect?: boolean;
    sortOrder?: number;
    variants: {
      id?: string;
      name: string;
      priceDeltaRp?: number;
      isDefault?: boolean;
      sortOrder?: number;
      isActive?: boolean;
      rules?: VariantRecipeRuleInputDto[];
    }[];
  }[];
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
  code: string;
  label: string;
  qrToken: string;
  capacity: number;
  status: TableStatus;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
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
}

export const catalogApi = {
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
  }): Promise<{ category: CategoryDto }> {
    return apiRequest<{ category: CategoryDto }>('/api/catalog/categories', {
      method: 'POST',
      body: payload,
    });
  },
  updateCategory(
    id: string,
    payload: { name?: string; sortOrder?: number; isActive?: boolean },
  ): Promise<{ category: CategoryDto }> {
    return apiRequest<{ category: CategoryDto }>(
      `/api/catalog/categories/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: payload,
      },
    );
  },
  deleteCategory(id: string): Promise<{ deleted: boolean }> {
    return apiRequest<{ deleted: boolean }>(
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
  listTables(includeInactive = true): Promise<{ tables: TableDto[] }> {
    const query = buildQuery({ includeInactive });
    return apiRequest<{ tables: TableDto[] }>(`/api/catalog/tables${query}`);
  },
  createTable(payload: {
    area?: string;
    code: string;
    label: string;
    capacity?: number;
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
      area?: string;
      code?: string;
      label?: string;
      capacity?: number;
      status?: TableStatus;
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
  updateOutlet(payload: {
    name?: string;
    address?: string;
    phone?: string;
    logoUrl?: string | null;
    staticQrisUrl?: string | null;
    demoPaymentEnabled?: boolean;
    kdsSlaWarnMin?: number;
    kdsSlaCriticalMin?: number;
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
