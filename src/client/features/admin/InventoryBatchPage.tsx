import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle,
  FunnelSimple,
  PencilSimple,
  Plus,
  Receipt,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import {
  ProofPhotosField,
  releaseProofPhotos,
  type ProofPhoto,
} from './ProofPhotosField';
import { PhotoButton, PhotoViewer } from './PhotoViewer';
import { ReceiptScanPanel } from './ReceiptScanPanel';
import {
  ApiError,
  STOCK_IN_REVERSAL,
  formatQty,
  formatWacPerUnit,
  inventoryApi,
  type IngredientDto,
  type StockMovementDto,
  type StockMovementType,
} from '../../lib/api';
import { countLabel, formatDateTimeWib, formatRupiah } from '../../lib/format';
import { pageTitle } from '../../../shared/brand';
import { computeNewWacMicros } from '../../../shared/wac';
import {
  INGREDIENT_CATEGORIES,
  INGREDIENT_CATEGORY_HINTS,
  INGREDIENT_CATEGORY_LABELS,
  isIngredientCategory,
  type IngredientCategory,
} from '../../../shared/ingredientCategories';
import {
  BASE_UNIT_CHOICES,
  canRecordStockIn,
  cleanRupiahInput,
  filterIngredientChoices,
  formatQtyInput,
  formatRupiahInput,
  minStockForForm,
  minStockToBase,
  parseQtyInput,
  type QtyUnitMode,
  unusualCostMessage,
  unusualUnitCost,
  purchaseFieldsForBaseUnit,
  STOCK_IN_SEARCH_FROM,
  stockStatus,
  type StockStatus,
  suggestSku,
  cleanSkuInput,
  countedToBase,
  hasPurchaseUnit,
  SKU_LENGTH,
  SKU_PATTERN,
  categoryChips,
  categoryLabel,
  groupByCategory,
  matchesCategory,
  sortByCategory,
  type CategoryFilter,
} from './inventoryHelpers';

type InventoryTab = 'ingredients' | 'stock-in' | 'opname' | 'waste' | 'ledger';

const TABS: { id: InventoryTab; label: string }[] = [
  { id: 'ingredients', label: 'Ingredients' },
  { id: 'stock-in', label: 'Stock in' },
  // Stock count is a daily job and waste a now-and-then one, so each has its own tab
  { id: 'opname', label: 'Stock count' },
  { id: 'waste', label: 'Waste' },
  { id: 'ledger', label: 'Stock card' },
];

const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  STOCK_IN: 'Stock in',
  BATCH_CONSUME: 'Batch input',
  BATCH_PRODUCE: 'Batch output',
  SALE: 'Sale',
  VOID_RESTOCK: 'Void / return',
  WASTE: 'Waste',
  OPNAME: 'Stock count',
};

const SELECT_CLASS =
  'min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3.5 py-2 text-[0.9375rem] text-[var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-60';

interface IngredientFormState {
  id: string | null;
  name: string;
  sku: string;
  /** Empty until the owner picks one */
  category: IngredientCategory | '';
  baseUnit: string;
  purchaseUnit: string;
  purchaseConversion: string;
  minStock: string;
  /** Whether the minimum is typed in the purchase unit (kg) or the base unit (gram) */
  minStockMode: QtyUnitMode;
  isActive: boolean;
  /** Base unit typed by hand instead of picked from BASE_UNIT_CHOICES */
  baseUnitCustom: boolean;
  /** SKU follows the name until the owner types their own */
  skuAuto: boolean;
}

const EMPTY_INGREDIENT_FORM: IngredientFormState = {
  id: null,
  name: '',
  sku: '',
  category: '',
  baseUnit: 'gram',
  purchaseUnit: 'kg',
  purchaseConversion: '1000',
  minStock: '0',
  minStockMode: 'purchase',
  isActive: true,
  baseUnitCustom: false,
  skuAuto: true,
};

/** True when the form's purchase unit is a different unit from its base unit, so a unit choice makes sense. */
function formUnitsDiffer(form: IngredientFormState): boolean {
  const base = form.baseUnit.trim();
  const purchase = form.purchaseUnit.trim();
  const conversion = Number(form.purchaseConversion);
  return base !== '' && purchase !== '' && purchase !== base && Number.isFinite(conversion) && conversion > 0;
}

/** What the owner typed for one ingredient on the stock count sheet. Empty counted = not counted. */
interface CountDraft {
  counted: string;
  note: string;
}

type StockInEntry = 'manual' | 'scan';

function isStockInReversal(mov: StockMovementDto): boolean {
  return mov.movementType === 'STOCK_IN' && mov.referenceType === STOCK_IN_REVERSAL;
}

function canDeleteStockIn(mov: StockMovementDto): boolean {
  return mov.movementType === 'STOCK_IN' && !isStockInReversal(mov) && !mov.deleted && mov.qtyDelta > 0;
}

function DeletedBadge() {
  return (
    <span className="inline-flex shrink-0 rounded-[var(--radius-xs)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-1.5 py-px text-[0.75rem] font-semibold text-[var(--color-destructive-text)]">
      Deleted
    </span>
  );
}

function DeleteStockInButton({ mov, onClick }: { mov: StockMovementDto; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Delete stock in of ${mov.ingredientName}`}
      title="Delete stock in"
      onClick={onClick}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-[var(--radius-md)] text-[var(--color-text-secondary)] hover:bg-[var(--color-destructive-bg)] hover:text-[var(--color-destructive-text)] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]"
    >
      <Trash size={20} aria-hidden="true" />
    </button>
  );
}

/** Category filter chips above a stock list. Only categories that have ingredients get a chip. */
function CategoryChips({
  items,
  value,
  onChange,
  label,
}: {
  items: { category?: IngredientCategory | null }[];
  value: CategoryFilter;
  onChange: (filter: CategoryFilter) => void;
  label: string;
}) {
  const chips = categoryChips(items);
  // One chip besides All means every ingredient is in the same group: nothing to filter
  if (chips.length <= 2) return null;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {chips.map((chip) => {
        const active = chip.filter === value;
        return (
          <button
            key={chip.filter}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(chip.filter)}
            className={[
              'pressable inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] px-3.5 text-[0.875rem]',
              active
                ? 'bg-[var(--color-ink)] font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]'
                : 'bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
            ].join(' ')}
          >
            <span>{chip.label}</span>
            <span className={`tabular-nums ${active ? 'opacity-80' : 'text-[var(--color-text-secondary)]'}`}>
              {chip.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const STATUS_FILTER_LABELS: Record<StockStatus, string> = {
  ok: 'OK',
  low: 'Low',
  out: 'Out of stock',
  inactive: 'Inactive',
};

/**
 * A table column title that is also a filter: tapping it opens the native dropdown.
 * The select sits invisibly over the title, so keyboard, screen readers, and phones get a real select.
 */
function HeaderFilter<T extends string>({
  title,
  label,
  value,
  allValue,
  options,
  onChange,
}: {
  title: string;
  label: string;
  value: T;
  allValue: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const active = value !== allValue;
  const activeLabel = options.find((option) => option.value === value)?.label ?? '';
  return (
    <span className="relative inline-flex min-h-[40px] items-center">
      <span
        aria-hidden="true"
        className={[
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] px-2 py-1',
          active
            ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
            : 'text-[var(--color-text-secondary)]',
        ].join(' ')}
      >
        <span>{active ? `${title}: ${activeLabel.replace(/ \(\d+\)$/, '')}` : title}</span>
        <FunnelSimple size={16} weight="bold" />
      </span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -inset-0.5 rounded-[var(--radius-sm)] peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-[var(--color-focus-ring)]"
      />
    </span>
  );
}

/** First step of the Stock in and Waste forms: pick a category, then the ingredient in the next dropdown. */
function CategorySelect({
  id,
  items,
  value,
  onChange,
}: {
  id: string;
  items: { category?: IngredientCategory | null }[];
  value: CategoryFilter;
  onChange: (filter: CategoryFilter) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[0.875rem] font-semibold">
        Category
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as CategoryFilter)}
        className={SELECT_CLASS}
      >
        {categoryChips(items).map((chip) => (
          <option key={chip.filter} value={chip.filter}>
            {chip.filter === 'ALL' ? 'All categories' : chip.label} ({chip.count})
          </option>
        ))}
      </select>
    </div>
  );
}

/** Options of an ingredient select, grouped by category once any ingredient has one. */
function IngredientOptions({ items }: { items: IngredientDto[] }) {
  const option = (item: IngredientDto) => (
    <option key={item.id} value={item.id}>
      {item.name} ({item.sku})
    </option>
  );
  const groups = groupByCategory(items);
  if (groups.length <= 1) return <>{items.map(option)}</>;
  return (
    <>
      {groups.map((group) => (
        <optgroup key={group.category ?? 'none'} label={group.label}>
          {group.items.map(option)}
        </optgroup>
      ))}
    </>
  );
}

const STOCK_IN_ENTRY_MODES = [
  { id: 'manual', label: 'Manual', Icon: PencilSimple },
  { id: 'scan', label: 'Scan receipt', Icon: Receipt },
] as const;

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function parseInventoryTab(value: string | null): InventoryTab {
  // Old links to the combined "Stock count & waste" tab open Stock count
  if (value === 'opname-waste') return 'opname';
  const match = TABS.find((tab) => tab.id === value);
  return match ? match.id : 'ingredients';
}

export function InventoryBatchPage() {
  // Deep link from the dashboard / reports "Stok Masuk" buttons: ?tab=stock-in&ingredientId=<id>
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<InventoryTab>(() =>
    parseInventoryTab(searchParams.get('tab')),
  );
  const requestedStockInIngredientIdRef = useRef(searchParams.get('ingredientId')?.trim() ?? '');
  const tabRefs = useRef<Partial<Record<InventoryTab, HTMLButtonElement | null>>>({});
  const [ingredients, setIngredients] = useState<IngredientDto[]>([]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const targetTab = TABS[nextIndex];
    setActiveTab(targetTab.id);
    setBanner(null);
    tabRefs.current[targetTab.id]?.focus();
  }
  const [loadingIngredients, setLoadingIngredients] = useState(true);
  const [ingredientsError, setIngredientsError] = useState('');

  // Filters on Daftar Bahan
  const [searchQuery, setSearchQuery] = useState('');
  const [ingCategoryFilter, setIngCategoryFilter] = useState<CategoryFilter>('ALL');
  const [ingStatusFilter, setIngStatusFilter] = useState<'ALL' | StockStatus>('ALL');

  // Feedback toast/banner
  const [banner, setBanner] = useState<{
    kind: 'success' | 'error';
    text: string;
    action?: { label: string; onClick: () => void };
  } | null>(null);
  // Field to focus once a row action has switched tabs (e.g. the stock-in quantity)
  const pendingFocusIdRef = useRef('');

  // Ingredient modal
  const [modalOpen, setModalOpen] = useState(false);
  const [formState, setFormState] = useState<IngredientFormState>(EMPTY_INGREDIENT_FORM);
  const [formError, setFormError] = useState('');
  const [savingIngredient, setSavingIngredient] = useState(false);

  // Delete ingredient (opened from the Edit form)
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    name: string;
    isActive: boolean;
  } | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleteBlocked, setDeleteBlocked] = useState(false);
  const [deletingIngredient, setDeletingIngredient] = useState(false);

  // Stock-In tab
  const [stockInIngredientId, setStockInIngredientId] = useState('');
  const [stockInMode, setStockInMode] = useState<'purchase' | 'base'>('purchase');
  const [stockInQty, setStockInQty] = useState('');
  const [stockInTotalCost, setStockInTotalCost] = useState('');
  const [stockInNote, setStockInNote] = useState('');
  const [savingStockIn, setSavingStockIn] = useState(false);
  const [stockInCategory, setStockInCategory] = useState<CategoryFilter>('ALL');
  // Messages stay inside the stock-in card, next to the fields, so they are seen after scrolling
  const [stockInErrors, setStockInErrors] = useState<{ qty?: string; cost?: string; form?: string }>(
    {},
  );
  const [stockInSaved, setStockInSaved] = useState('');
  const [stockInPhotos, setStockInPhotos] = useState<ProofPhoto[]>([]);
  const [stockInEntry, setStockInEntry] = useState<StockInEntry>('manual');
  const [photoViewer, setPhotoViewer] = useState<{ photoIds: string[]; title: string } | null>(
    null,
  );
  // Blocks a second save from a quick double tap before the disabled state renders
  const savingStockInRef = useRef(false);
  // Delete a stock in (from Stock in history or the stock card)
  const [stockInToDelete, setStockInToDelete] = useState<StockMovementDto | null>(null);
  const [deleteStockInError, setDeleteStockInError] = useState('');
  const [deletingStockIn, setDeletingStockIn] = useState(false);
  const [recentStockIns, setRecentStockIns] = useState<StockMovementDto[] | null>(null);
  const [recentStockInsFailed, setRecentStockInsFailed] = useState(false);


  // Stock count tab: one row per active ingredient, keyed by ingredient id
  const [countDrafts, setCountDrafts] = useState<Record<string, CountDraft>>({});
  const [countSearch, setCountSearch] = useState('');
  const [countCategoryFilter, setCountCategoryFilter] = useState<CategoryFilter>('ALL');
  const [countError, setCountError] = useState('');
  const [countSaved, setCountSaved] = useState('');
  const [savingOpname, setSavingOpname] = useState(false);

  const [wasteIngredientId, setWasteIngredientId] = useState('');
  const [wasteQty, setWasteQty] = useState('');
  const [wasteReason, setWasteReason] = useState('');
  const [wasteNote, setWasteNote] = useState('');
  const [savingWaste, setSavingWaste] = useState(false);
  // Unit the waste is typed in; set to the purchase unit each time another ingredient is picked
  const [wasteMode, setWasteMode] = useState<QtyUnitMode>('purchase');
  const [wasteCategory, setWasteCategory] = useState<CategoryFilter>('ALL');
  const [wasteErrors, setWasteErrors] = useState<{ qty?: string; reason?: string; form?: string }>({});
  const [wasteSaved, setWasteSaved] = useState('');
  const [recentWastes, setRecentWastes] = useState<StockMovementDto[] | null>(null);
  const [recentWastesFailed, setRecentWastesFailed] = useState(false);

  // Ledger tab
  const [ledgerMovements, setLedgerMovements] = useState<StockMovementDto[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [ledgerIngredientFilter, setLedgerIngredientFilter] = useState('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<'' | StockMovementType>('');

  useEffect(() => {
    document.title = pageTitle('Stock');
  }, []);

  const loadIngredients = useCallback(async () => {
    setLoadingIngredients(true);
    setIngredientsError('');
    try {
      const res = await inventoryApi.listIngredients({ includeInactive: true });
      setIngredients(res.ingredients);
    } catch (err) {
      setIngredientsError(
        getErrorMessage(err, 'Check your network connection, then try reloading.'),
      );
    } finally {
      setLoadingIngredients(false);
    }
  }, []);

  useEffect(() => {
    void loadIngredients();
  }, [loadIngredients]);

  const loadLedger = useCallback(async () => {
    setLoadingLedger(true);
    setLedgerError('');
    try {
      const res = await inventoryApi.listLedger({
        ingredientId: ledgerIngredientFilter || undefined,
        movementType: ledgerTypeFilter || undefined,
        limit: 100,
      });
      setLedgerMovements(res.movements);
    } catch (err) {
      setLedgerError(getErrorMessage(err, "Couldn't load the stock movement history."));
    } finally {
      setLoadingLedger(false);
    }
  }, [ledgerIngredientFilter, ledgerTypeFilter]);

  useEffect(() => {
    if (activeTab === 'ledger') {
      void loadLedger();
    }
  }, [activeTab, loadLedger]);

  // Category order, so the selects, their first choice, and the count sheet read the same way
  const activeIngredients = useMemo(
    () => sortByCategory(ingredients.filter((item) => item.isActive)),
    [ingredients],
  );
  const stockInIngredients = useMemo(
    () => sortByCategory(ingredients.filter((item) => canRecordStockIn(item))),
    [ingredients],
  );

  // Reconcile selected defaults whenever ingredients reload (handles deactivation/deletion)
  useEffect(() => {
    const nextActiveId = activeIngredients[0]?.id ?? '';
    const nextStockInId = stockInIngredients[0]?.id ?? '';
    // Apply the deep-linked ingredient once, as soon as the stock-in ingredient list is loaded
    const requestedId = requestedStockInIngredientIdRef.current;
    if (requestedId && stockInIngredients.length > 0) {
      requestedStockInIngredientIdRef.current = '';
      if (
        requestedId !== stockInIngredientId &&
        stockInIngredients.some((item) => item.id === requestedId)
      ) {
        setStockInIngredientId(requestedId);
      } else if (!stockInIngredients.some((item) => item.id === stockInIngredientId)) {
        setStockInIngredientId(nextStockInId);
      }
    } else if (
      stockInIngredients.length === 0
        ? stockInIngredientId !== ''
        : !stockInIngredients.some((item) => item.id === stockInIngredientId)
    ) {
      setStockInIngredientId(nextStockInId);
    }
    if (
      activeIngredients.length === 0
        ? wasteIngredientId !== ''
        : !activeIngredients.some((item) => item.id === wasteIngredientId)
    ) {
      setWasteIngredientId(nextActiveId);
    }
  }, [
    activeIngredients,
    stockInIngredients,
    stockInIngredientId,
    wasteIngredientId,
  ]);

  useEffect(() => {
    const fits = (list: IngredientDto[], id: string, filter: CategoryFilter) =>
      list.some((item) => item.id === id && matchesCategory(item, filter));
    if (stockInCategory !== 'ALL' && !fits(stockInIngredients, stockInIngredientId, stockInCategory)) {
      setStockInCategory('ALL');
    }
    if (wasteCategory !== 'ALL' && !fits(activeIngredients, wasteIngredientId, wasteCategory)) {
      setWasteCategory('ALL');
    }
  }, [activeIngredients, stockInIngredients, stockInIngredientId, stockInCategory, wasteIngredientId, wasteCategory]);

  const filteredIngredients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortByCategory(ingredients).filter((item) => {
      if (!matchesCategory(item, ingCategoryFilter)) return false;
      if (ingStatusFilter !== 'ALL' && stockStatus(item) !== ingStatusFilter) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.sku.toLowerCase().includes(q);
    });
  }, [ingredients, searchQuery, ingCategoryFilter, ingStatusFilter]);

  const ingredientById = useMemo(() => {
    const map = new Map<string, IngredientDto>();
    for (const item of ingredients) {
      map.set(item.id, item);
    }
    return map;
  }, [ingredients]);

  function openCreateModal() {
    setFormState(EMPTY_INGREDIENT_FORM);
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(item: IngredientDto) {
    const minStockShown = minStockForForm(
      item.minStock,
      item.purchaseConversion,
      item.purchaseUnit !== item.baseUnit,
    );
    setFormState({
      id: item.id,
      name: item.name,
      sku: item.sku,
      category: item.category ?? '',
      baseUnit: item.baseUnit,
      purchaseUnit: item.purchaseUnit,
      purchaseConversion: String(item.purchaseConversion),
      minStock: minStockShown.value,
      minStockMode: minStockShown.mode,
      isActive: item.isActive,
      baseUnitCustom: !(BASE_UNIT_CHOICES as readonly string[]).includes(item.baseUnit),
      skuAuto: false,
    });
    setFormError('');
    setModalOpen(true);
  }

  useEffect(() => {
    const id = pendingFocusIdRef.current;
    if (!id) return;
    pendingFocusIdRef.current = '';
    document.getElementById(id)?.focus();
  }, [activeTab, stockInEntry]);

  function openStockInFor(ingredientId: string) {
    setStockInEntry('manual');
    setStockInIngredientId(ingredientId);
    setStockInQty('');
    setStockInTotalCost('');
    setStockInNote('');
    setStockInCategory('ALL');
    setStockInErrors({});
    setStockInSaved('');
    releaseProofPhotos(stockInPhotos);
    setStockInPhotos([]);
    setBanner(null);
    pendingFocusIdRef.current = 'stockin-qty';
    setActiveTab('stock-in');
  }

  // SKU shown as the hint while the field is empty, and saved when the owner leaves it empty
  const suggestedSku = useMemo(
    () =>
      suggestSku(
        formState.name,
        ingredients.filter((item) => item.id !== formState.id).map((item) => item.sku),
      ),
    [formState.name, formState.id, ingredients],
  );

  // "Buy 1 kg = 1.000 gram", the same sentence the ingredients table shows
  const conversionPreview = (() => {
    const baseUnit = formState.baseUnit.trim();
    const purchaseUnit = formState.purchaseUnit.trim() || baseUnit;
    const conversion = Number(formState.purchaseConversion);
    if (!baseUnit || !Number.isFinite(conversion) || conversion <= 0) return '';
    return `Buy 1 ${purchaseUnit} = ${formatQty(conversion)} ${baseUnit}`;
  })();

  async function handleSaveIngredient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');

    const name = formState.name.trim();
    const sku = formState.sku.trim() || suggestedSku;
    const baseUnit = formState.baseUnit.trim();
    const purchaseUnit = formState.purchaseUnit.trim() || baseUnit;
    const purchaseConversion = Number(formState.purchaseConversion || '1');
    const minStockTyped = Number(formState.minStock || '0');
    const minStock = minStockToBase(
      minStockTyped,
      formState.minStockMode,
      purchaseConversion,
      formUnitsDiffer(formState),
    );

    if (!name) return setFormError('Enter an ingredient name.');
    if (!SKU_PATTERN.test(sku)) {
      return setFormError(`The SKU must be exactly ${SKU_LENGTH} letters (A-Z).`);
    }
    if (!baseUnit) return setFormError('Enter a base unit.');
    if (!Number.isFinite(purchaseConversion) || purchaseConversion <= 0) {
      return setFormError('The purchase unit conversion must be greater than 0.');
    }
    if (!Number.isFinite(minStock) || minStock < 0) {
      return setFormError("Minimum stock can't be negative.");
    }
    const category = formState.category;
    if (!isIngredientCategory(category)) return setFormError('Choose a category.');

    setSavingIngredient(true);
    try {
      if (formState.id) {
        await inventoryApi.updateIngredient(formState.id, {
          name,
          sku,
          category,
          baseUnit,
          purchaseUnit,
          purchaseConversion,
          minStock,
          isActive: formState.isActive,
        });
        setModalOpen(false);
        await loadIngredients();
        setBanner({ kind: 'success', text: `Ingredient "${name}" updated.` });
      } else {
        const created = await inventoryApi.createIngredient({
          name,
          sku,
          ingredientType: 'RAW',
          category,
          baseUnit,
          purchaseUnit,
          purchaseConversion,
          minStock,
          isActive: formState.isActive,
        });
        setModalOpen(false);
        await loadIngredients();
        const newId = created.ingredient.id;
        if (!formState.isActive) {
          setBanner({ kind: 'success', text: `Ingredient "${name}" added.` });
        } else {
          setBanner({
            kind: 'success',
            text: `Ingredient "${name}" added. Record its first stock in to set its cost.`,
            action: { label: 'Stock in', onClick: () => openStockInFor(newId) },
          });
        }
      }
    } catch (err) {
      setFormError(getErrorMessage(err, "Couldn't save the ingredient."));
    } finally {
      setSavingIngredient(false);
    }
  }

  function skusOtherThan(id: string | null): string[] {
    return ingredients.filter((item) => item.id !== id).map((item) => item.sku);
  }

  function openDeleteConfirm() {
    if (!formState.id) return;
    const saved = ingredientById.get(formState.id);
    setDeleteTarget({
      id: formState.id,
      name: saved?.name ?? formState.name,
      isActive: saved?.isActive ?? formState.isActive,
    });
    setDeleteError('');
    setDeleteBlocked(false);
    setModalOpen(false);
  }

  function closeDeleteConfirm() {
    setDeleteTarget(null);
    setDeleteError('');
    setDeleteBlocked(false);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeletingIngredient(true);
    setDeleteError('');
    try {
      await inventoryApi.deleteIngredient(deleteTarget.id);
      const name = deleteTarget.name;
      closeDeleteConfirm();
      await loadIngredients();
      setBanner({ kind: 'success', text: `Ingredient "${name}" deleted.` });
    } catch (err) {
      setDeleteBlocked(err instanceof ApiError && err.code === 'INGREDIENT_IN_USE');
      setDeleteError(getErrorMessage(err, "Couldn't delete the ingredient."));
    } finally {
      setDeletingIngredient(false);
    }
  }

  async function handleDeactivateInstead() {
    if (!deleteTarget) return;
    setDeletingIngredient(true);
    try {
      await inventoryApi.updateIngredient(deleteTarget.id, { isActive: false });
      const name = deleteTarget.name;
      closeDeleteConfirm();
      await loadIngredients();
      setBanner({
        kind: 'success',
        text: `Ingredient "${name}" deactivated. Its history and costs are kept.`,
      });
    } catch (err) {
      setDeleteBlocked(false);
      setDeleteError(getErrorMessage(err, "Couldn't deactivate the ingredient."));
    } finally {
      setDeletingIngredient(false);
    }
  }

  const loadRecentStockIns = useCallback(async () => {
    setRecentStockInsFailed(false);
    try {
      const res = await inventoryApi.listLedger({ movementType: 'STOCK_IN', limit: 5 });
      setRecentStockIns(res.movements ?? []);
    } catch {
      setRecentStockInsFailed(true);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'stock-in') void loadRecentStockIns();
  }, [activeTab, loadRecentStockIns]);

  const loadRecentWastes = useCallback(async () => {
    setRecentWastesFailed(false);
    try {
      const res = await inventoryApi.listLedger({ movementType: 'WASTE', limit: 5 });
      setRecentWastes(res.movements ?? []);
    } catch {
      setRecentWastesFailed(true);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'waste') void loadRecentWastes();
  }, [activeTab, loadRecentWastes]);

  function closeDeleteStockIn() {
    setStockInToDelete(null);
    setDeleteStockInError('');
  }

  async function handleConfirmDeleteStockIn() {
    if (!stockInToDelete || deletingStockIn) return;
    const mov = stockInToDelete;
    setDeletingStockIn(true);
    setDeleteStockInError('');
    try {
      const { deleted } = await inventoryApi.deleteStockIn(mov.id);
      closeDeleteStockIn();
      setBanner({
        kind: 'success',
        text: `Stock in deleted: ${formatQty(deleted.removedQtyBase)} ${mov.baseUnit} of ${
          mov.ingredientName
        } taken back out. ${
          deleted.newWacMicros > 0
            ? `Cost per unit is now ${formatWacPerUnit(deleted.newWacMicros, mov.baseUnit)}.`
            : 'It has no cost per unit yet.'
        }`,
      });
      await Promise.all([
        loadIngredients(),
        loadRecentStockIns(),
        activeTab === 'ledger' ? loadLedger() : Promise.resolve(),
      ]);
    } catch (err) {
      setDeleteStockInError(getErrorMessage(err, "Couldn't delete the stock in."));
    } finally {
      setDeletingStockIn(false);
    }
  }

  // "Enter manually" from a receipt with no items: keep its photos for the manual form
  function enterStockInManually(photos: ProofPhoto[]) {
    releaseProofPhotos(stockInPhotos);
    setStockInPhotos(photos);
    setStockInErrors({});
    setStockInSaved('');
    pendingFocusIdRef.current = 'stockin-ingredient';
    setStockInEntry('manual');
  }

  async function handleStockInSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingStockInRef.current) return;
    setBanner(null);
    setStockInSaved('');

    if (!stockInIngredientId) {
      setStockInErrors({ form: 'Choose an ingredient first.' });
      document.getElementById('stockin-ingredient')?.focus();
      return;
    }
    const qtyNum = Number(stockInQty);
    const totalCostNum = stockInTotalCost === '' ? 0 : Number(stockInTotalCost);
    const errors: { qty?: string; cost?: string } = {};
    if (stockInQty.trim() === '' || !Number.isFinite(qtyNum) || qtyNum <= 0) {
      errors.qty = 'Enter how much you bought, more than 0.';
    }
    if (!Number.isInteger(totalCostNum) || totalCostNum < 0) {
      errors.cost = 'Enter the total you paid in whole Rupiah.';
    }
    if (errors.qty || errors.cost) {
      setStockInErrors(errors);
      document.getElementById(errors.qty ? 'stockin-qty' : 'stockin-total-cost')?.focus();
      return;
    }
    setStockInErrors({});

    savingStockInRef.current = true;
    setSavingStockIn(true);
    try {
      const line =
        stockInMode === 'purchase'
          ? { ingredientId: stockInIngredientId, purchaseQty: qtyNum, totalCostRp: totalCostNum }
          : { ingredientId: stockInIngredientId, qtyBase: qtyNum, totalCostRp: totalCostNum };
      const note = stockInNote.trim();
      const res = await inventoryApi.recordStockInReceipt(
        note ? { lines: [line], note } : { lines: [line] },
        stockInPhotos.map((photo) => photo.blob),
      );
      const saved = res.receipt.stockIns[0];
      const ing = ingredientById.get(stockInIngredientId);
      const unit = ing?.baseUnit ?? 'unit';
      setStockInSaved(
        `Saved: +${formatQty(saved.addedQtyBase)} ${unit} of ${ing?.name ?? 'the ingredient'}. Cost per unit is now ${formatWacPerUnit(saved.newWacMicros, unit)}.`,
      );
      setStockInQty('');
      setStockInTotalCost('');
      setStockInNote('');
      releaseProofPhotos(stockInPhotos);
      setStockInPhotos([]);
      await Promise.all([loadIngredients(), loadRecentStockIns()]);
    } catch (err) {
      setStockInErrors({ form: getErrorMessage(err, "Couldn't record the stock in.") });
    } finally {
      savingStockInRef.current = false;
      setSavingStockIn(false);
    }
  }


  function updateCountDraft(ingredientId: string, patch: Partial<CountDraft>) {
    setCountDrafts((prev) => ({
      ...prev,
      [ingredientId]: { ...(prev[ingredientId] ?? { counted: '', note: '' }), ...patch },
    }));
    setCountError('');
    setCountSaved('');
  }

  async function handleOpnameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    setCountError('');
    setCountSaved('');

    // Rows left empty are not counted, so their stock stays as it is
    const items = activeIngredients
      .filter((ing) => (countDrafts[ing.id]?.counted ?? '').trim() !== '')
      .map((ing) => {
        const typed = parseQtyInput(countDrafts[ing.id].counted) ?? Number.NaN;
        return {
          ingredient: ing,
          typed,
          // Counted in the base unit, the same unit the stock is kept in
          physicalStock: typed,
          note: countDrafts[ing.id].note.trim() || undefined,
        };
      });

    if (items.length === 0) {
      setCountError('Enter the counted stock for at least one ingredient.');
      document.getElementById(`count-${activeIngredients[0]?.id ?? ''}`)?.focus();
      return;
    }
    const wrong = items.find((item) => !Number.isFinite(item.typed) || item.typed < 0);
    if (wrong) {
      setCountError(`Check the counted stock of ${wrong.ingredient.name}. Use numbers only, like 1.250.`);
      document.getElementById(`count-${wrong.ingredient.id}`)?.focus();
      return;
    }

    setSavingOpname(true);
    try {
      const res = await inventoryApi.recordOpname(
        items.map((item) => ({
          ingredientId: item.ingredient.id,
          physicalStock: item.physicalStock,
          note: item.note,
        })),
      );
      setCountDrafts({});
      setCountSaved(
        `Stock count saved for ${countLabel(res.opnames.length, 'ingredient')}. Stock now matches what you counted.`,
      );
      await loadIngredients();
    } catch (err) {
      setCountError(getErrorMessage(err, "Couldn't save the stock count."));
    } finally {
      setSavingOpname(false);
    }
  }

  function pickWasteIngredient(id: string) {
    setWasteIngredientId(id);
    setWasteMode('purchase');
    setWasteErrors({});
    setWasteSaved('');
  }

  async function handleWasteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    setWasteSaved('');

    const ing = ingredientById.get(wasteIngredientId);
    if (!ing) {
      setWasteErrors({ form: 'Choose the wasted ingredient.' });
      document.getElementById('waste-ing')?.focus();
      return;
    }
    const typed = Number(wasteQty);
    const errors: { qty?: string; reason?: string } = {};
    if (wasteQty.trim() === '' || !Number.isFinite(typed) || typed <= 0) {
      errors.qty = 'Enter how much was wasted, more than 0.';
    }
    if (!wasteReason.trim()) errors.reason = 'Enter why it was wasted.';
    if (errors.qty || errors.reason) {
      setWasteErrors(errors);
      document.getElementById(errors.qty ? 'waste-qty' : 'waste-reason')?.focus();
      return;
    }
    const qtyBase = countedToBase(typed, wasteUnitMode, ing.purchaseConversion);

    setSavingWaste(true);
    setWasteErrors({});
    try {
      const res = await inventoryApi.recordWaste({
        ingredientId: ing.id,
        qtyBase,
        reason: wasteReason.trim(),
        note: wasteNote.trim() || undefined,
      });
      setWasteSaved(
        `Waste recorded: -${formatQty(res.waste.qtyBase)} ${ing.baseUnit} of ${ing.name}, ${formatRupiah(
          res.waste.totalCostRp,
        )}.`,
      );
      setWasteQty('');
      setWasteReason('');
      setWasteNote('');
      await Promise.all([loadIngredients(), loadRecentWastes()]);
    } catch (err) {
      setWasteErrors({ form: getErrorMessage(err, "Couldn't record the waste.") });
    } finally {
      setSavingWaste(false);
    }
  }

  // Waste live preview
  const selectedWasteIng = ingredientById.get(wasteIngredientId);
  const wasteHasPurchaseUnit = selectedWasteIng ? hasPurchaseUnit(selectedWasteIng) : false;
  const wasteUnitMode: QtyUnitMode = wasteHasPurchaseUnit ? wasteMode : 'base';
  const wasteTyped = Number(wasteQty);
  const wasteBase =
    selectedWasteIng && wasteQty.trim() !== '' && Number.isFinite(wasteTyped) && wasteTyped > 0
      ? countedToBase(wasteTyped, wasteUnitMode, selectedWasteIng.purchaseConversion)
      : 0;
  const wasteCostRp = selectedWasteIng
    ? Math.round((wasteBase * selectedWasteIng.wacCostMicros) / 1000)
    : 0;
  // Stock in and Waste: pick the category first, then search inside it
  const wasteCategoryItems = activeIngredients.filter((item) => matchesCategory(item, wasteCategory));
  const wasteChoices = wasteCategoryItems;

  function pickWasteCategory(filter: CategoryFilter) {
    setWasteCategory(filter);
    const items = activeIngredients.filter((item) => matchesCategory(item, filter));
    if (items.length > 0 && !items.some((item) => item.id === wasteIngredientId)) {
      pickWasteIngredient(items[0].id);
    }
  }

  // Stock count sheet: search and category filter only hide rows; typed counts on hidden rows are kept and saved
  const countRows = filterIngredientChoices(activeIngredients, countSearch, '').filter((item) =>
    matchesCategory(item, countCategoryFilter),
  );
  const countGroups = groupByCategory(countRows);
  const showCountGroupHeads = activeIngredients.some((item) => item.category);

  // Stock-in live preview
  const minUnitsDiffer = formUnitsDiffer(formState);
  const minStockUnit = minUnitsDiffer ? '' : formState.baseUnit.trim();
  const minStockTypedNum = Number(formState.minStock);
  // "That is 2.000 gram" under the field while the minimum is typed in the purchase unit
  const minStockInBase =
    minUnitsDiffer &&
    formState.minStockMode === 'purchase' &&
    formState.minStock.trim() !== '' &&
    Number.isFinite(minStockTypedNum) &&
    minStockTypedNum > 0
      ? minStockToBase(minStockTypedNum, 'purchase', Number(formState.purchaseConversion), true)
      : null;

  // Switching kg <-> gram keeps the same amount: 2 kg becomes 2000 gram
  function changeMinStockMode(mode: QtyUnitMode) {
    setFormState((prev) => {
      if (prev.minStockMode === mode) return prev;
      const value = Number(prev.minStock);
      const conversion = Number(prev.purchaseConversion);
      if (prev.minStock.trim() === '' || !Number.isFinite(value) || !(conversion > 0)) {
        return { ...prev, minStockMode: mode };
      }
      const next = mode === 'base' ? value * conversion : value / conversion;
      return { ...prev, minStockMode: mode, minStock: String(Math.round(next * 1000) / 1000) };
    });
  }

  const selectedStockInIng = stockInIngredientId ? ingredientById.get(stockInIngredientId) : undefined;
  const stockInQtyNum = Number(stockInQty);
  const stockInTotalCostNum = stockInTotalCost === '' ? 0 : Number(stockInTotalCost);
  const stockInBaseAdded =
    selectedStockInIng && Number.isFinite(stockInQtyNum) && stockInQtyNum > 0
      ? stockInMode === 'purchase'
        ? stockInQtyNum * selectedStockInIng.purchaseConversion
        : stockInQtyNum
      : 0;
  const stockInUnitMicros =
    stockInBaseAdded > 0 && Number.isFinite(stockInTotalCostNum) && stockInTotalCostNum >= 0
      ? Math.round((stockInTotalCostNum * 1000) / stockInBaseAdded)
      : 0;
  // What the cost per unit becomes after this purchase (same rule as the server)
  const stockInNextWacMicros =
    selectedStockInIng && stockInBaseAdded > 0 && stockInTotalCostNum >= 0
      ? computeNewWacMicros(
          selectedStockInIng.currentStock,
          selectedStockInIng.wacCostMicros,
          stockInBaseAdded,
          stockInTotalCostNum,
        )
      : null;
  const stockInUnitsDiffer =
    !!selectedStockInIng && selectedStockInIng.purchaseUnit !== selectedStockInIng.baseUnit;
  // A zero too many or too few in the total: warn before saving, and ask for Save anyway
  const stockInCostKind =
    selectedStockInIng && stockInUnitMicros > 0
      ? unusualUnitCost(stockInUnitMicros, selectedStockInIng.wacCostMicros)
      : null;
  const stockInCostWarning =
    selectedStockInIng && stockInCostKind
      ? unusualCostMessage(
          stockInCostKind,
          stockInUnitMicros,
          selectedStockInIng.wacCostMicros,
          selectedStockInIng.baseUnit,
        )
      : '';
  const stockInCategoryItems = stockInIngredients.filter((item) =>
    matchesCategory(item, stockInCategory),
  );
  const stockInChoices = stockInCategoryItems;

  function pickStockInCategory(filter: CategoryFilter) {
    setStockInCategory(filter);
    const items = stockInIngredients.filter((item) => matchesCategory(item, filter));
    if (items.length > 0 && !items.some((item) => item.id === stockInIngredientId)) {
      setStockInIngredientId(items[0].id);
      setStockInErrors({});
      setStockInSaved('');
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Stock
          </h1>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Manage ingredients, stock in, stock counts, waste, and the stock card.
          </p>
        </div>
        <Button variant="primary" onClick={openCreateModal}>
          <Plus size={18} weight="regular" aria-hidden="true" />
          <span>Add ingredient</span>
        </Button>
      </header>

      {banner ? (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={[
            'flex items-start gap-2 rounded-[var(--radius-md)] border px-4 py-3 text-[0.875rem] font-medium',
            banner.kind === 'error'
              ? 'border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
              : 'border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
          ].join(' ')}
        >
          {banner.kind === 'error' ? (
            <WarningCircle size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
          ) : (
            <CheckCircle size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
          )}
          <span className="flex-1">{banner.text}</span>
          {banner.action ? (
            <Button variant="primary" onClick={banner.action.onClick} className="shrink-0">
              {banner.action.label}
            </Button>
          ) : null}
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] px-3 text-[0.8125rem] font-semibold underline"
          >
            Close
          </button>
        </div>
      ) : null}

      <div
        role="tablist"
        aria-label="Inventory sections"
        className="flex flex-wrap gap-2"
      >
        {TABS.map((tab, index) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`inv-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`inv-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              onClick={() => {
                setActiveTab(tab.id);
                setBanner(null);
              }}
              className={[
                'pressable min-h-[48px] rounded-[var(--radius-md)] px-4 text-[0.875rem] transition-colors',
                selected
                  ? 'bg-[var(--color-ink)] font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]'
                  : 'bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
              ].join(' ')}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Daftar Bahan */}
      {activeTab === 'ingredients' ? (
        <section
          id="inv-panel-ingredients"
          role="tabpanel"
          aria-labelledby="inv-tab-ingredients"
          tabIndex={0}
          className="space-y-4"
        >
          {loadingIngredients ? (
            <StateView status="loading" title="Loading ingredients..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Couldn't load ingredients from the server."
              description={ingredientsError}
              actionLabel="Try again"
              onAction={() => void loadIngredients()}
            />
          ) : ingredients.length === 0 ? (
            <StateView
              status="empty"
              title="No ingredients yet."
              description="Add your first ingredient to start recording stock and calculating cost of goods."
              actionLabel="Add ingredient"
              onAction={openCreateModal}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-card)]">
                <div className="min-w-[220px] flex-1">
                  <LabeledInput
                    id="ing-search"
                    label="Search ingredient or SKU"
                    placeholder="e.g. milk, coffee, SUSFC"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </div>
                <div className="basis-full empty:hidden">
                  <CategoryChips
                    items={ingredients}
                    value={ingCategoryFilter}
                    onChange={setIngCategoryFilter}
                    label="Filter ingredients by category"
                  />
                </div>
              </div>

              <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
                <table className="w-full min-w-[760px] border-collapse text-left text-[0.875rem]">
                  <thead>
                    <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                      {/* The table already scrolls below ~1280px; a floor here keeps names from stacking into 4+ lines */}
                      <th className="min-w-[13rem] px-4 py-3">Ingredient</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3 text-right">Current stock</th>
                      <th className="px-4 py-3 text-right">Min. stock</th>
                      <th className="px-4 py-3 text-right">Avg. cost (WAC)</th>
                      <th className="px-2 py-1.5">
                        <HeaderFilter
                          title="Status"
                          label="Filter by status"
                          value={ingStatusFilter}
                          allValue="ALL"
                          options={[
                            { value: 'ALL' as const, label: `All statuses (${ingredients.length})` },
                            ...(['ok', 'low', 'out', 'inactive'] as const)
                              .map((status) => ({
                                value: status,
                                count: ingredients.filter((item) => stockStatus(item) === status).length,
                              }))
                              .filter((option) => option.count > 0 || option.value === ingStatusFilter)
                              .map((option) => ({
                                value: option.value,
                                label: `${STATUS_FILTER_LABELS[option.value]} (${option.count})`,
                              })),
                          ]}
                          onChange={setIngStatusFilter}
                        />
                      </th>
                      <th className="relative px-4 py-3 text-right">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border-divider)]">
                    {filteredIngredients.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center">
                          <p className="font-semibold text-[var(--color-text-primary)]">
                            No ingredients match the filter.
                          </p>
                          <p className="mt-1 text-[var(--color-text-secondary)]">
                            {ingCategoryFilter === 'ALL' && ingStatusFilter === 'ALL'
                              ? 'Check the spelling, or search by SKU instead.'
                              : 'Pick another category or status, or clear the filters to see every ingredient.'}
                          </p>
                          <Button
                            variant="secondary"
                            className="mt-4"
                            onClick={() => {
                              setSearchQuery('');
                              setIngCategoryFilter('ALL');
                              setIngStatusFilter('ALL');
                            }}
                          >
                            Clear filters
                          </Button>
                        </td>
                      </tr>
                    ) : null}
                    {filteredIngredients.map((item) => {
                      const status = stockStatus(item);
                      return (
                        <tr key={item.id} className="align-middle">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[var(--color-text-primary)]">
                              {item.name}
                            </p>
                            <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                              <span className="font-mono-code">{item.sku}</span> · Buy 1{' '}
                              {item.purchaseUnit} = {formatQty(item.purchaseConversion)}{' '}
                              {item.baseUnit}
                            </p>
                          </td>
                          <td
                            className={`whitespace-nowrap px-4 py-3 ${
                              item.category ? 'text-[var(--color-text-primary)]' : 'text-[var(--color-text-secondary)]'
                            }`}
                          >
                            {categoryLabel(item.category)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">
                            {formatQty(item.currentStock)} {item.baseUnit}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-[var(--color-text-secondary)]">
                            {formatQty(item.minStock)} {item.baseUnit}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                            {item.wacCostMicros > 0 ? (
                              formatWacPerUnit(item.wacCostMicros, item.baseUnit)
                            ) : (
                              <span className="text-[var(--color-text-secondary)]">No cost yet</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {status === 'inactive' ? (
                              <span className="inline-flex whitespace-nowrap rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                                Inactive
                              </span>
                            ) : status === 'out' ? (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-[var(--radius-xs)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-destructive-text)]">
                                <WarningCircle size={14} weight="fill" aria-hidden="true" />
                                <span>Out of stock</span>
                              </span>
                            ) : status === 'low' ? (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-[var(--radius-xs)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-warning-text)]">
                                <WarningCircle size={14} weight="fill" aria-hidden="true" />
                                <span>Low</span>
                              </span>
                            ) : (
                              <span className="inline-flex rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                                OK
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              {canRecordStockIn(item) ? (
                                <Button
                                  variant="secondary"
                                  onClick={() => openStockInFor(item.id)}
                                  aria-label={`Stock in ${item.name}`}
                                  className="whitespace-nowrap"
                                >
                                  Stock in
                                </Button>
                              ) : null}
                              <Button
                                variant="ghost"
                                onClick={() => openEditModal(item)}
                                aria-label={`Edit ${item.name}`}
                                title="Edit"
                              >
                                <PencilSimple size={20} weight="regular" aria-hidden="true" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : null}

      {/* Tab 2: Stok Masuk */}
      {activeTab === 'stock-in' ? (
        <section
          id="inv-panel-stock-in"
          role="tabpanel"
          aria-labelledby="inv-tab-stock-in"
          tabIndex={0}
        >
          {/* Only the first load replaces the tab: a reload after a save keeps the forms (and the
              scan panel's own state) on screen */}
          {loadingIngredients && ingredients.length === 0 ? (
            <StateView status="loading" title="Loading ingredients..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Couldn't load ingredients from the server."
              description={ingredientsError}
              actionLabel="Try again"
              onAction={() => void loadIngredients()}
            />
          ) : stockInIngredients.length === 0 ? (
            <StateView
              status="empty"
              title="No active raw ingredients for stock in yet."
              description="Stock in records what you buy. Add an ingredient first, or turn an inactive one back on."
              actionLabel="Add ingredient"
              onAction={openCreateModal}
            />
          ) : (
            <div className="space-y-4">
              <fieldset className="inline-flex gap-1 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1">
                <legend className="sr-only">How to enter the purchase</legend>
                {STOCK_IN_ENTRY_MODES.map(({ id, label, Icon }) => (
                  <label
                    key={id}
                    className={[
                      'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-4 text-[0.875rem] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-focus-ring)]',
                      stockInEntry === id
                        ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
                        : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
                    ].join(' ')}
                  >
                    <input
                      type="radio"
                      name="stockin-entry"
                      value={id}
                      checked={stockInEntry === id}
                      onChange={() => setStockInEntry(id)}
                      className="sr-only"
                    />
                    <Icon size={18} aria-hidden="true" />
                    {label}
                  </label>
                ))}
              </fieldset>

              <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <div className="min-w-0">
                  {stockInEntry === 'scan' ? (
                    <ReceiptScanPanel
                      ingredients={stockInIngredients}
                      onSaved={() => void Promise.all([loadIngredients(), loadRecentStockIns()])}
                      onEnterManually={enterStockInManually}
                    />
                  ) : (
                    <form
                    onSubmit={handleStockInSubmit}
                    noValidate
                    className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
                  >
                    <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                      Record stock in
                    </h2>
                    <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                      Record what you bought. Stock and cost per unit update automatically.
                    </p>

                    <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                      <CategorySelect
                        id="stockin-category"
                        items={stockInIngredients}
                        value={stockInCategory}
                        onChange={pickStockInCategory}
                      />
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="stockin-ingredient" className="text-[0.875rem] font-semibold">
                          Choose ingredient
                        </label>
                        <select
                          id="stockin-ingredient"
                          value={stockInIngredientId}
                          aria-describedby={selectedStockInIng ? 'stockin-ingredient-info' : undefined}
                          onChange={(event) => {
                            setStockInIngredientId(event.target.value);
                            setStockInErrors({});
                            setStockInSaved('');
                          }}
                          className={SELECT_CLASS}
                        >
                          <IngredientOptions items={stockInChoices} />
                        </select>
                        {selectedStockInIng ? (
                          <p
                            id="stockin-ingredient-info"
                            className="text-[0.8125rem] tabular-nums text-[var(--color-text-secondary)]"
                          >
                            In stock: {formatQty(selectedStockInIng.currentStock)}{' '}
                            {selectedStockInIng.baseUnit} · Cost per unit:{' '}
                            {selectedStockInIng.wacCostMicros > 0
                              ? formatWacPerUnit(
                                  selectedStockInIng.wacCostMicros,
                                  selectedStockInIng.baseUnit,
                                )
                              : 'No cost yet'}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="stockin-qty"
                          className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
                        >
                          {`Quantity (${
                            stockInMode === 'purchase'
                              ? (selectedStockInIng?.purchaseUnit ?? 'unit')
                              : (selectedStockInIng?.baseUnit ?? 'unit')
                          })`}
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="stockin-qty"
                            type="number"
                            inputMode="decimal"
                            step="any"
                            min="0"
                            value={stockInQty}
                            aria-invalid={stockInErrors.qty ? 'true' : undefined}
                            aria-describedby={
                              stockInErrors.qty
                                ? 'stockin-qty-error'
                                : stockInUnitsDiffer && stockInMode === 'purchase'
                                  ? 'stockin-qty-hint'
                                  : undefined
                            }
                            onChange={(event) => {
                              setStockInQty(event.target.value);
                              setStockInErrors((prev) => ({ ...prev, qty: undefined, form: undefined }));
                              setStockInSaved('');
                            }}
                            className={`min-h-[48px] w-full min-w-0 flex-1 rounded-[var(--radius-md)] border bg-[var(--color-surface)] px-3.5 py-2 text-[1rem] tabular-nums text-[var(--color-text-primary)] ${
                              stockInErrors.qty
                                ? 'border-[var(--color-destructive)]'
                                : 'border-[var(--color-border-input)]'
                            }`}
                          />
                          {stockInUnitsDiffer && selectedStockInIng ? (
                            <fieldset className="flex shrink-0 gap-1 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1">
                              <legend className="sr-only">Quantity unit</legend>
                              {(['purchase', 'base'] as const).map((mode) => (
                                <label
                                  key={mode}
                                  className={[
                                    'inline-flex min-h-[40px] min-w-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-sm)] px-3 text-[0.875rem] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-focus-ring)]',
                                    stockInMode === mode
                                      ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
                                      : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
                                  ].join(' ')}
                                >
                                  <input
                                    type="radio"
                                    name="stockin-mode"
                                    value={mode}
                                    checked={stockInMode === mode}
                                    onChange={() => setStockInMode(mode)}
                                    className="sr-only"
                                  />
                                  {mode === 'purchase'
                                    ? selectedStockInIng.purchaseUnit
                                    : selectedStockInIng.baseUnit}
                                </label>
                              ))}
                            </fieldset>
                          ) : null}
                        </div>
                        {stockInErrors.qty ? (
                          <p
                            id="stockin-qty-error"
                            role="alert"
                            className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]"
                          >
                            <WarningCircle size={16} weight="fill" aria-hidden="true" className="shrink-0" />
                            <span>{stockInErrors.qty}</span>
                          </p>
                        ) : stockInUnitsDiffer && selectedStockInIng && stockInMode === 'purchase' ? (
                          <p
                            id="stockin-qty-hint"
                            className="text-[0.8125rem] tabular-nums text-[var(--color-text-secondary)]"
                          >
                            1 {selectedStockInIng.purchaseUnit} ={' '}
                            {formatQty(selectedStockInIng.purchaseConversion)}{' '}
                            {selectedStockInIng.baseUnit}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="stockin-total-cost"
                          className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
                        >
                          Total purchase cost<span className="sr-only"> in Rupiah</span>
                        </label>
                        <div
                          className={`flex min-h-[48px] items-center rounded-[var(--radius-md)] border bg-[var(--color-surface)] focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-[var(--color-focus-ring)] ${
                            stockInErrors.cost
                              ? 'border-[var(--color-destructive)]'
                              : 'border-[var(--color-border-input)]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="pl-3.5 text-[1rem] font-semibold text-[var(--color-text-secondary)]"
                          >
                            Rp
                          </span>
                          <input
                            id="stockin-total-cost"
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            placeholder="0"
                            value={formatRupiahInput(stockInTotalCost)}
                            aria-invalid={stockInErrors.cost ? 'true' : undefined}
                            aria-describedby={
                              stockInErrors.cost ? 'stockin-total-cost-error' : 'stockin-total-cost-hint'
                            }
                            onChange={(event) => {
                              setStockInTotalCost(cleanRupiahInput(event.target.value));
                              setStockInErrors((prev) => ({ ...prev, cost: undefined, form: undefined }));
                              setStockInSaved('');
                            }}
                            className="min-h-[46px] w-full min-w-0 flex-1 rounded-[var(--radius-md)] bg-transparent py-2 pl-2 pr-3.5 text-[1rem] tabular-nums text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] focus-visible:outline-none"
                          />
                        </div>
                        {stockInErrors.cost ? (
                          <p
                            id="stockin-total-cost-error"
                            role="alert"
                            className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]"
                          >
                            <WarningCircle size={16} weight="fill" aria-hidden="true" className="shrink-0" />
                            <span>{stockInErrors.cost}</span>
                          </p>
                        ) : (
                          <p
                            id="stockin-total-cost-hint"
                            className="text-[0.8125rem] text-[var(--color-text-secondary)]"
                          >
                            The whole amount on the receipt. Leave empty if it was free.
                          </p>
                        )}
                      </div>
                    </div>

                    <ProofPhotosField
                      photos={stockInPhotos}
                      onChange={setStockInPhotos}
                      disabled={savingStockIn}
                    />

                    <LabeledInput
                      id="stockin-note"
                      label="Note (optional)"
                      placeholder="Receipt number or supplier name"
                      value={stockInNote}
                      onChange={(event) => setStockInNote(event.target.value)}
                    />

                    {stockInErrors.form ? (
                      <p
                        role="alert"
                        className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
                      >
                        <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span>{stockInErrors.form}</span>
                      </p>
                    ) : null}
                    {stockInSaved ? (
                      <p
                        role="status"
                        className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-status-online-text)]"
                      >
                        <CheckCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span>{stockInSaved}</span>
                      </p>
                    ) : null}

                    {stockInCostWarning ? (
                      <p
                        role="status"
                        className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-warning-text)]"
                      >
                        <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span>{stockInCostWarning}</span>
                      </p>
                    ) : null}

                    <Button type="submit" variant="primary" disabled={savingStockIn}>
                      <span>
                        {savingStockIn ? 'Saving...' : stockInCostWarning ? 'Save anyway' : 'Save stock in'}
                      </span>
                    </Button>
                  </form>
                  )}
                </div>

                <div className="space-y-4">
                  {stockInEntry === 'manual' && selectedStockInIng ? (
                    <section
                      aria-labelledby="stockin-summary-title"
                      className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]"
                    >
                      <h3
                        id="stockin-summary-title"
                        className="text-[1rem] font-bold text-[var(--color-text-primary)]"
                      >
                        Stock in summary
                      </h3>
                      <p className="mt-0.5 truncate text-[0.875rem] text-[var(--color-text-secondary)]">
                        {selectedStockInIng.name}
                      </p>
                      <dl className="mt-3 space-y-2 text-[0.875rem] tabular-nums">
                        <div className="flex justify-between gap-4">
                          <dt className="text-[var(--color-text-secondary)]">In stock now</dt>
                          <dd className="font-semibold">
                            {formatQty(selectedStockInIng.currentStock)} {selectedStockInIng.baseUnit}
                          </dd>
                        </div>
                        {stockInBaseAdded > 0 ? (
                          <>
                            <div className="flex justify-between gap-4">
                              <dt className="text-[var(--color-text-secondary)]">Adding</dt>
                              <dd className="font-semibold">
                                +{formatQty(stockInBaseAdded)} {selectedStockInIng.baseUnit}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2">
                              <dt className="font-semibold text-[var(--color-text-primary)]">
                                Stock after this
                              </dt>
                              <dd className="font-bold">
                                {formatQty(selectedStockInIng.currentStock + stockInBaseAdded)}{' '}
                                {selectedStockInIng.baseUnit}
                              </dd>
                            </div>
                          </>
                        ) : null}
                        <div className="flex justify-between gap-4 pt-2">
                          <dt className="text-[var(--color-text-secondary)]">Cost per unit now</dt>
                          <dd className="font-semibold">
                            {selectedStockInIng.wacCostMicros > 0
                              ? formatWacPerUnit(
                                  selectedStockInIng.wacCostMicros,
                                  selectedStockInIng.baseUnit,
                                )
                              : 'No cost yet'}
                          </dd>
                        </div>
                        {stockInNextWacMicros !== null ? (
                          <>
                            <div className="flex justify-between gap-4">
                              <dt className="text-[var(--color-text-secondary)]">This purchase</dt>
                              <dd className="font-semibold">
                                {formatWacPerUnit(stockInUnitMicros, selectedStockInIng.baseUnit)}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2">
                              <dt className="font-semibold text-[var(--color-text-primary)]">
                                Cost per unit after this
                              </dt>
                              <dd className="font-bold">
                                {formatWacPerUnit(stockInNextWacMicros, selectedStockInIng.baseUnit)}
                              </dd>
                            </div>
                          </>
                        ) : null}
                      </dl>
                      <p className="mt-3 text-[0.8125rem] text-[var(--color-text-secondary)]">
                        {stockInBaseAdded <= 0
                          ? 'Enter a quantity to see the stock and cost after this purchase.'
                          : selectedStockInIng.currentStock > 0
                            ? 'The new cost per unit is the average of the stock you have and this purchase.'
                            : 'With no stock left, the cost per unit becomes the price of this purchase.'}
                      </p>
                    </section>
                  ) : null}

                  <section
                    aria-labelledby="stockin-recent-title"
                    className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]"
                  >
                    <h3
                      id="stockin-recent-title"
                      className="text-[1rem] font-bold text-[var(--color-text-primary)]"
                    >
                      Stock in history
                    </h3>
                    {recentStockInsFailed ? (
                      <p className="mt-2 text-[0.875rem] text-[var(--color-text-secondary)]">
                        Couldn't load the stock in history.{' '}
                        <button
                          type="button"
                          onClick={() => void loadRecentStockIns()}
                          className="font-semibold text-[var(--color-text-primary)] underline underline-offset-2"
                        >
                          Try again
                        </button>
                      </p>
                    ) : recentStockIns === null ? (
                      <p className="mt-2 text-[0.875rem] text-[var(--color-text-secondary)]">
                        Loading...
                      </p>
                    ) : recentStockIns.length === 0 ? (
                      <p className="mt-2 text-[0.875rem] text-[var(--color-text-secondary)]">
                        Nothing recorded yet. Saved purchases show up here.
                      </p>
                    ) : (
                      <ul className="mt-1 divide-y divide-[var(--color-border-divider)]">
                        {recentStockIns.map((mov) => (
                          <li key={mov.id} className="flex items-start gap-1 py-2.5 text-[0.875rem]">
                            <div className="min-w-0 flex-1">
                              <div className="flex justify-between gap-3">
                                <span className="flex min-w-0 items-center gap-2">
                                  <span className="truncate font-semibold text-[var(--color-text-primary)]">
                                    {mov.ingredientName}
                                  </span>
                                  {mov.deleted || isStockInReversal(mov) ? <DeletedBadge /> : null}
                                </span>
                                <span
                                  className={`shrink-0 font-semibold tabular-nums ${
                                    mov.deleted ? 'text-[var(--color-text-secondary)] line-through' : ''
                                  }`}
                                >
                                  {mov.qtyDelta > 0 ? '+' : ''}
                                  {formatQty(mov.qtyDelta)} {mov.baseUnit}
                                </span>
                              </div>
                              <div className="flex justify-between gap-3 text-[0.8125rem] text-[var(--color-text-secondary)]">
                                <span>{formatDateTimeWib(mov.createdAt)}</span>
                                <span className="shrink-0 tabular-nums">
                                  {formatRupiah(mov.totalCostRp)}
                                </span>
                              </div>
                              {mov.notes ? (
                                <p className="truncate text-[0.8125rem] text-[var(--color-text-secondary)]">
                                  {mov.notes}
                                </p>
                              ) : null}
                            </div>
                            {mov.photoIds.length > 0 ? (
                              <PhotoButton
                                photoIds={mov.photoIds}
                                name={mov.ingredientName}
                                onOpen={() =>
                                  setPhotoViewer({ photoIds: mov.photoIds, title: mov.ingredientName })
                                }
                              />
                            ) : null}
                            {canDeleteStockIn(mov) ? (
                              <DeleteStockInButton mov={mov} onClick={() => setStockInToDelete(mov)} />
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* Tab 4: Stock count (daily) */}
      {activeTab === 'opname' ? (
        <section
          id="inv-panel-opname"
          role="tabpanel"
          aria-labelledby="inv-tab-opname"
          tabIndex={0}
        >
          {loadingIngredients && ingredients.length === 0 ? (
            <StateView status="loading" title="Loading ingredients..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Couldn't load ingredients from the server."
              description={ingredientsError}
              actionLabel="Try again"
              onAction={() => void loadIngredients()}
            />
          ) : (
            <form
              onSubmit={handleOpnameSubmit}
              noValidate
              className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
            >
              <div>
                <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                  Stock count
                </h2>
                <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                  Count what is on the shelf and type it next to each ingredient. Rows left empty stay
                  as they are. Every difference goes to the stock card.
                </p>
              </div>

              {activeIngredients.length === 0 ? (
                <StateView
                  status="empty"
                  title="No active ingredients to count yet."
                  description="Add ingredients on the Ingredients tab first."
                />
              ) : (
                <>
                  {activeIngredients.length >= STOCK_IN_SEARCH_FROM ? (
                    <div className="max-w-sm">
                      <LabeledInput
                        id="count-search"
                        label="Find ingredient"
                        placeholder="Name or SKU"
                        value={countSearch}
                        onChange={(event) => setCountSearch(event.target.value)}
                      />
                    </div>
                  ) : null}
                  <CategoryChips
                    items={activeIngredients}
                    value={countCategoryFilter}
                    onChange={setCountCategoryFilter}
                    label="Show ingredients of one category"
                  />

                  <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border-divider)]">
                    <table className="w-full border-collapse text-left text-[0.875rem] md:min-w-[720px]">
                      <thead>
                        <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                          <th scope="col" className="px-3 py-3 sm:px-4">Ingredient</th>
                          <th scope="col" className="px-3 py-3 text-right sm:px-4">Stock</th>
                          <th scope="col" className="w-[8.5rem] px-3 py-3 sm:w-[11rem] sm:px-4">Counted</th>
                          <th scope="col" className="hidden px-4 py-3 text-right sm:table-cell">Difference</th>
                          <th scope="col" className="hidden px-4 py-3 md:table-cell">Note (optional)</th>
                        </tr>
                      </thead>
                      {countGroups.map((group) => (
                        <tbody
                          key={group.category ?? 'none'}
                          className="divide-y divide-[var(--color-border-divider)] border-t border-[var(--color-border-divider)] first-of-type:border-t-0"
                        >
                          {showCountGroupHeads ? (
                            <tr className="bg-[var(--color-surface-subtle)]">
                              <th
                                scope="colgroup"
                                colSpan={5}
                                className="px-3 py-2 text-[0.8125rem] font-semibold text-[var(--color-text-primary)] sm:px-4"
                              >
                                {group.label}{' '}
                                <span className="font-normal tabular-nums text-[var(--color-text-secondary)]">
                                  · {countLabel(group.items.length, 'ingredient')}
                                </span>
                              </th>
                            </tr>
                          ) : null}
                          {group.items.map((ing) => {
                            const draft = countDrafts[ing.id] ?? { counted: '', note: '' };
                            const typed = draft.counted.trim();
                            const countedBase = typed === '' ? null : parseQtyInput(typed);
                            const diff = countedBase !== null ? countedBase - ing.currentStock : null;
                            const status = stockStatus(ing);
                            const diffLabel =
                              diff === null ? (
                                <span className="font-normal text-[var(--color-text-secondary)]">-</span>
                              ) : diff === 0 ? (
                                <span className="font-normal text-[var(--color-text-secondary)]">
                                  Matches
                                </span>
                              ) : (
                                <span
                                  className={
                                    diff < 0
                                      ? 'text-[var(--color-destructive-text)]'
                                      : 'text-[var(--color-text-primary)]'
                                  }
                                >
                                  {diff > 0 ? '+' : ''}
                                  {formatQty(diff)} {ing.baseUnit}
                                </span>
                              );
                            return (
                              <tr key={ing.id} className="align-middle">
                                <th scope="row" className="px-3 py-2.5 font-normal sm:px-4">
                                  <p className="font-semibold text-[var(--color-text-primary)]">
                                    {ing.name}
                                  </p>
                                  <p className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                                    {ing.sku}
                                  </p>
                                </th>
                                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums sm:px-4">
                                  <span
                                    className={
                                      status === 'out'
                                        ? 'font-semibold text-[var(--color-destructive-text)]'
                                        : status === 'low'
                                          ? 'font-semibold text-[var(--color-warning-text)]'
                                          : 'font-semibold text-[var(--color-text-primary)]'
                                    }
                                  >
                                    {formatQty(ing.currentStock)} {ing.baseUnit}
                                  </span>
                                  {status === 'out' || status === 'low' ? (
                                    <span
                                      className={`block text-[0.75rem] font-semibold ${
                                        status === 'out'
                                          ? 'text-[var(--color-destructive-text)]'
                                          : 'text-[var(--color-warning-text)]'
                                      }`}
                                    >
                                      {status === 'out' ? 'Out of stock' : 'Low'}
                                    </span>
                                  ) : null}
                                </td>
                                <td className="px-3 py-2.5 sm:px-4">
                                  <div className="relative">
                                    <input
                                      id={`count-${ing.id}`}
                                      type="text"
                                      inputMode="decimal"
                                      autoComplete="off"
                                      aria-label={`Counted stock of ${ing.name} in ${ing.baseUnit}`}
                                      value={draft.counted}
                                      onChange={(event) =>
                                        updateCountDraft(ing.id, {
                                          counted: formatQtyInput(event.target.value),
                                        })
                                      }
                                      className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] py-2 pl-3 pr-14 text-right text-[1rem] tabular-nums text-[var(--color-text-primary)]"
                                    />
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[0.8125rem] text-[var(--color-text-secondary)]"
                                    >
                                      {ing.baseUnit}
                                    </span>
                                  </div>
                                  {diff !== null ? (
                                    <p className="mt-1 text-right text-[0.8125rem] font-semibold tabular-nums sm:hidden">
                                      {diffLabel}
                                    </p>
                                  ) : null}
                                </td>
                                <td className="hidden whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums sm:table-cell">
                                  {diffLabel}
                                </td>
                                <td className="hidden px-4 py-2.5 md:table-cell">
                                  <input
                                    id={`count-note-${ing.id}`}
                                    aria-label={`Note for ${ing.name}`}
                                    value={draft.note}
                                    onChange={(event) =>
                                      updateCountDraft(ing.id, { note: event.target.value })
                                    }
                                    className="min-h-[44px] w-full min-w-[9rem] rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3 py-2 text-[0.9375rem] text-[var(--color-text-primary)]"
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      ))}
                    </table>
                    {countRows.length === 0 ? (
                      <p className="px-4 py-6 text-center text-[0.875rem] text-[var(--color-text-secondary)]">
                        {countSearch.trim()
                          ? `No ingredient matches "${countSearch.trim()}"${
                              countCategoryFilter === 'ALL'
                                ? ''
                                : ` in ${categoryLabel(countCategoryFilter === 'NONE' ? null : countCategoryFilter)}`
                            }. Search by name or SKU.`
                          : 'No ingredients in this category.'}
                      </p>
                    ) : null}
                  </div>

                  {countError ? (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
                    >
                      <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                      <span>{countError}</span>
                    </p>
                  ) : null}
                  {countSaved ? (
                    <p
                      role="status"
                      className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-status-online-text)]"
                    >
                      <CheckCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                      <span>{countSaved}</span>
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <Button type="submit" variant="primary" disabled={savingOpname}>
                      <span>{savingOpname ? 'Saving...' : 'Save stock count'}</span>
                    </Button>
                    <p className="text-[0.875rem] tabular-nums text-[var(--color-text-secondary)]">
                      {
                        activeIngredients.filter(
                          (ing) => (countDrafts[ing.id]?.counted ?? '').trim() !== '',
                        ).length
                      }{' '}
                      of {activeIngredients.length} counted
                    </p>
                  </div>
                </>
              )}
            </form>
          )}
        </section>
      ) : null}

      {/* Tab 5: Waste */}
      {activeTab === 'waste' ? (
        <section
          id="inv-panel-waste"
          role="tabpanel"
          aria-labelledby="inv-tab-waste"
          tabIndex={0}
        >
          {loadingIngredients && ingredients.length === 0 ? (
            <StateView status="loading" title="Loading ingredients..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Couldn't load ingredients from the server."
              description={ingredientsError}
              actionLabel="Try again"
              onAction={() => void loadIngredients()}
            />
          ) : (
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <form
                onSubmit={handleWasteSubmit}
                noValidate
                className="min-w-0 space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
              >
                <div>
                  <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                    Record waste
                  </h2>
                  <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                    Record spoiled, spilled, or expired ingredients. Stock goes down and the cost goes
                    to the waste report.
                  </p>
                </div>

                {activeIngredients.length === 0 ? (
                  <StateView
                    status="empty"
                    title="No active ingredients to record waste for yet."
                    description="Add ingredients on the Ingredients tab first."
                  />
                ) : (
                  <>
                    <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                      <CategorySelect
                        id="waste-category"
                        items={activeIngredients}
                        value={wasteCategory}
                        onChange={pickWasteCategory}
                      />
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor="waste-ing" className="text-[0.875rem] font-semibold">
                          Choose ingredient
                        </label>
                        <select
                          id="waste-ing"
                          value={wasteIngredientId}
                          aria-describedby={selectedWasteIng ? 'waste-ing-info' : undefined}
                          onChange={(event) => pickWasteIngredient(event.target.value)}
                          className={SELECT_CLASS}
                        >
                          <IngredientOptions items={wasteChoices} />
                        </select>
                        {selectedWasteIng ? (
                          <p
                            id="waste-ing-info"
                            className="text-[0.8125rem] tabular-nums text-[var(--color-text-secondary)]"
                          >
                            In stock: {formatQty(selectedWasteIng.currentStock)} {selectedWasteIng.baseUnit} ·
                            Cost per unit:{' '}
                            {selectedWasteIng.wacCostMicros > 0
                              ? formatWacPerUnit(selectedWasteIng.wacCostMicros, selectedWasteIng.baseUnit)
                              : 'No cost yet'}
                          </p>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="waste-qty"
                          className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
                        >
                          {`Wasted quantity (${
                            wasteUnitMode === 'purchase'
                              ? (selectedWasteIng?.purchaseUnit ?? 'unit')
                              : (selectedWasteIng?.baseUnit ?? 'unit')
                          })`}
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="waste-qty"
                            type="number"
                            inputMode="decimal"
                            step="any"
                            min="0"
                            value={wasteQty}
                            aria-invalid={wasteErrors.qty ? 'true' : undefined}
                            aria-describedby={
                              wasteErrors.qty
                                ? 'waste-qty-error'
                                : wasteUnitMode === 'purchase'
                                  ? 'waste-qty-hint'
                                  : undefined
                            }
                            onChange={(event) => {
                              setWasteQty(event.target.value);
                              setWasteErrors((prev) => ({ ...prev, qty: undefined, form: undefined }));
                              setWasteSaved('');
                            }}
                            className={`min-h-[48px] w-full min-w-0 flex-1 rounded-[var(--radius-md)] border bg-[var(--color-surface)] px-3.5 py-2 text-[1rem] tabular-nums text-[var(--color-text-primary)] ${
                              wasteErrors.qty
                                ? 'border-[var(--color-destructive)]'
                                : 'border-[var(--color-border-input)]'
                            }`}
                          />
                          {wasteHasPurchaseUnit && selectedWasteIng ? (
                            <fieldset className="flex shrink-0 gap-1 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1">
                              <legend className="sr-only">Waste unit</legend>
                              {(['purchase', 'base'] as const).map((mode) => (
                                <label
                                  key={mode}
                                  className={[
                                    'inline-flex min-h-[40px] min-w-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-sm)] px-3 text-[0.875rem] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-focus-ring)]',
                                    wasteMode === mode
                                      ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
                                      : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
                                  ].join(' ')}
                                >
                                  <input
                                    type="radio"
                                    name="waste-mode"
                                    value={mode}
                                    checked={wasteMode === mode}
                                    onChange={() => setWasteMode(mode)}
                                    className="sr-only"
                                  />
                                  {mode === 'purchase'
                                    ? selectedWasteIng.purchaseUnit
                                    : selectedWasteIng.baseUnit}
                                </label>
                              ))}
                            </fieldset>
                          ) : null}
                        </div>
                        {wasteErrors.qty ? (
                          <p
                            id="waste-qty-error"
                            role="alert"
                            className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]"
                          >
                            <WarningCircle size={16} weight="fill" aria-hidden="true" className="shrink-0" />
                            <span>{wasteErrors.qty}</span>
                          </p>
                        ) : wasteUnitMode === 'purchase' && selectedWasteIng ? (
                          <p
                            id="waste-qty-hint"
                            className="text-[0.8125rem] tabular-nums text-[var(--color-text-secondary)]"
                          >
                            1 {selectedWasteIng.purchaseUnit} ={' '}
                            {formatQty(selectedWasteIng.purchaseConversion)} {selectedWasteIng.baseUnit}
                          </p>
                        ) : null}
                      </div>

                      <LabeledInput
                        id="waste-reason"
                        label="Waste reason"
                        placeholder="e.g. Spoiled milk, spilled cup"
                        value={wasteReason}
                        error={wasteErrors.reason}
                        onChange={(event) => {
                          setWasteReason(event.target.value);
                          setWasteErrors((prev) => ({ ...prev, reason: undefined, form: undefined }));
                          setWasteSaved('');
                        }}
                      />
                    </div>

                    <LabeledInput
                      id="waste-note"
                      label="Note (optional)"
                      placeholder="Batch number, who found it"
                      value={wasteNote}
                      onChange={(event) => setWasteNote(event.target.value)}
                    />

                    {wasteErrors.form ? (
                      <p
                        role="alert"
                        className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
                      >
                        <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span>{wasteErrors.form}</span>
                      </p>
                    ) : null}
                    {wasteSaved ? (
                      <p
                        role="status"
                        className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-status-online-text)]"
                      >
                        <CheckCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span>{wasteSaved}</span>
                      </p>
                    ) : null}

                    <Button type="submit" variant="primary" disabled={savingWaste}>
                      <span>{savingWaste ? 'Recording...' : 'Record waste'}</span>
                    </Button>
                  </>
                )}
              </form>

              <div className="space-y-4">
                {selectedWasteIng ? (
                  <section
                    aria-labelledby="waste-current-title"
                    className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]"
                  >
                    <h3
                      id="waste-current-title"
                      className="text-[1rem] font-bold text-[var(--color-text-primary)]"
                    >
                      Current stock
                    </h3>
                    <p className="mt-0.5 truncate text-[0.875rem] text-[var(--color-text-secondary)]">
                      {selectedWasteIng.name}
                    </p>
                    <dl className="mt-3 space-y-2 text-[0.875rem] tabular-nums">
                      <div className="flex justify-between gap-4">
                        <dt className="text-[var(--color-text-secondary)]">In stock now</dt>
                        <dd className="font-semibold">
                          {formatQty(selectedWasteIng.currentStock)} {selectedWasteIng.baseUnit}
                        </dd>
                      </div>
                      {wasteBase > 0 ? (
                        <>
                          <div className="flex justify-between gap-4">
                            <dt className="text-[var(--color-text-secondary)]">Wasting</dt>
                            <dd className="font-semibold text-[var(--color-destructive-text)]">
                              -{formatQty(wasteBase)} {selectedWasteIng.baseUnit}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2">
                            <dt className="font-semibold text-[var(--color-text-primary)]">
                              Stock after this
                            </dt>
                            <dd
                              className={`font-bold ${
                                selectedWasteIng.currentStock - wasteBase < 0
                                  ? 'text-[var(--color-destructive-text)]'
                                  : ''
                              }`}
                            >
                              {formatQty(selectedWasteIng.currentStock - wasteBase)}{' '}
                              {selectedWasteIng.baseUnit}
                            </dd>
                          </div>
                        </>
                      ) : null}
                      <div className="flex justify-between gap-4 pt-2">
                        <dt className="text-[var(--color-text-secondary)]">Cost per unit</dt>
                        <dd className="font-semibold">
                          {selectedWasteIng.wacCostMicros > 0
                            ? formatWacPerUnit(selectedWasteIng.wacCostMicros, selectedWasteIng.baseUnit)
                            : 'No cost yet'}
                        </dd>
                      </div>
                      {wasteBase > 0 ? (
                        <div className="flex justify-between gap-4 border-t border-[var(--color-border-divider)] pt-2">
                          <dt className="font-semibold text-[var(--color-text-primary)]">
                            Cost of this waste
                          </dt>
                          <dd className="font-bold">{formatRupiah(wasteCostRp)}</dd>
                        </div>
                      ) : null}
                    </dl>
                    <p className="mt-3 text-[0.8125rem] text-[var(--color-text-secondary)]">
                      {wasteBase <= 0
                        ? 'Enter a quantity to see the stock and cost after this waste.'
                        : selectedWasteIng.currentStock - wasteBase < 0
                          ? 'This is more than the stock in the system. Count the shelf on the Stock count tab.'
                          : 'Waste lowers the stock. The cost per unit stays the same.'}
                    </p>
                  </section>
                ) : null}

                <section
                  aria-labelledby="waste-history-title"
                  className="rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-card)]"
                >
                  <h3
                    id="waste-history-title"
                    className="text-[1rem] font-bold text-[var(--color-text-primary)]"
                  >
                    Waste history
                  </h3>
                  {recentWastesFailed ? (
                    <p className="mt-2 text-[0.875rem] text-[var(--color-text-secondary)]">
                      Couldn't load the waste history.{' '}
                      <button
                        type="button"
                        onClick={() => void loadRecentWastes()}
                        className="font-semibold text-[var(--color-text-primary)] underline underline-offset-2"
                      >
                        Try again
                      </button>
                    </p>
                  ) : recentWastes === null ? (
                    <p className="mt-2 text-[0.875rem] text-[var(--color-text-secondary)]">Loading...</p>
                  ) : recentWastes.length === 0 ? (
                    <p className="mt-2 text-[0.875rem] text-[var(--color-text-secondary)]">
                      No waste recorded yet. Recorded waste shows up here.
                    </p>
                  ) : (
                    <ul className="mt-1 divide-y divide-[var(--color-border-divider)]">
                      {recentWastes.map((mov) => (
                        <li key={mov.id} className="py-2.5 text-[0.875rem]">
                          <div className="flex justify-between gap-3">
                            <span className="truncate font-semibold text-[var(--color-text-primary)]">
                              {mov.ingredientName}
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums text-[var(--color-destructive-text)]">
                              {formatQty(mov.qtyDelta)} {mov.baseUnit}
                            </span>
                          </div>
                          <div className="flex justify-between gap-3 text-[0.8125rem] text-[var(--color-text-secondary)]">
                            <span>{formatDateTimeWib(mov.createdAt)}</span>
                            <span className="shrink-0 tabular-nums">
                              {formatRupiah(Math.abs(mov.totalCostRp))}
                            </span>
                          </div>
                          {mov.notes ? (
                            <p className="truncate text-[0.8125rem] text-[var(--color-text-secondary)]">
                              {mov.notes}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* Tab 6: Kartu Stok */}
      {activeTab === 'ledger' ? (
        <section
          id="inv-panel-ledger"
          role="tabpanel"
          aria-labelledby="inv-tab-ledger"
          tabIndex={0}
          className="space-y-4"
        >
          <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-card)]">
            <div className="min-w-[200px] flex-1">
              <label htmlFor="ledger-ing" className="mb-1.5 block text-[0.875rem] font-semibold">
                Ingredient filter
              </label>
              <select
                id="ledger-ing"
                value={ledgerIngredientFilter}
                onChange={(event) => setLedgerIngredientFilter(event.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">All ingredients</option>
                {ingredients.map((ing) => (
                  <option key={ing.id} value={ing.id}>
                    {ing.name} ({ing.sku})
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[180px]">
              <label htmlFor="ledger-type" className="mb-1.5 block text-[0.875rem] font-semibold">
                Movement type
              </label>
              <select
                id="ledger-type"
                value={ledgerTypeFilter}
                onChange={(event) =>
                  setLedgerTypeFilter(event.target.value as '' | StockMovementType)
                }
                className={SELECT_CLASS}
              >
                <option value="">All movements</option>
                {(Object.keys(MOVEMENT_LABELS) as StockMovementType[])
                  .filter((key) => key !== 'BATCH_CONSUME' && key !== 'BATCH_PRODUCE')
                  .map((key) => (
                  <option key={key} value={key}>
                    {MOVEMENT_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>
            <Button variant="secondary" onClick={() => void loadLedger()}>
              Reload
            </Button>
          </div>

          {loadingLedger ? (
            <StateView status="loading" title="Loading the stock card..." />
          ) : ledgerError ? (
            <StateView
              status="error"
              title="Couldn't load the stock card."
              description={ledgerError}
              actionLabel="Try again"
              onAction={() => void loadLedger()}
            />
          ) : ledgerMovements.length === 0 ? (
            <StateView
              status="empty"
              title="No stock movements recorded yet."
              description="Record stock in, stock counts, or waste to see the movement history here."
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
              <table className="w-full min-w-[820px] border-collapse text-left text-[0.875rem]">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Ingredient</th>
                    <th className="px-4 py-3">Movement</th>
                    <th className="px-4 py-3 text-right">Change</th>
                    <th className="px-4 py-3 text-right">Balance</th>
                    <th className="px-4 py-3 text-right">Cost value</th>
                    <th className="px-4 py-3">Note & staff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {ledgerMovements.map((mov) => (
                    <tr key={mov.id}>
                      <td className="px-4 py-3 whitespace-nowrap text-[0.8125rem] text-[var(--color-text-secondary)]">
                        {formatDateTimeWib(mov.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{mov.ingredientName}</p>
                        <p className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                          {mov.ingredientSku}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-medium">
                            {isStockInReversal(mov) ? 'Stock in deleted' : MOVEMENT_LABELS[mov.movementType]}
                          </span>
                          {mov.deleted ? <DeletedBadge /> : null}
                        </span>
                      </td>
                      <td
                        className={[
                          'px-4 py-3 text-right font-semibold tabular-nums',
                          mov.qtyDelta < 0
                            ? 'text-[var(--color-destructive-text)]'
                            : 'text-[var(--color-status-online-text)]',
                        ].join(' ')}
                      >
                        {mov.qtyDelta > 0 ? `+${formatQty(mov.qtyDelta)}` : formatQty(mov.qtyDelta)}{' '}
                        {mov.baseUnit}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatQty(mov.balanceAfter)} {mov.baseUnit}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatRupiah(mov.totalCostRp)}
                      </td>
                      <td className="px-4 py-3 text-[0.8125rem] text-[var(--color-text-secondary)]">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p>{mov.notes || 'No note'}</p>
                            {mov.userName ? <p>By: {mov.userName}</p> : null}
                          </div>
                          <div className="flex shrink-0">
                            {mov.photoIds.length > 0 ? (
                              <PhotoButton
                                photoIds={mov.photoIds}
                                name={mov.ingredientName}
                                onOpen={() =>
                                  setPhotoViewer({ photoIds: mov.photoIds, title: mov.ingredientName })
                                }
                              />
                            ) : null}
                            {canDeleteStockIn(mov) ? (
                              <DeleteStockInButton mov={mov} onClick={() => setStockInToDelete(mov)} />
                            ) : null}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* Modal Create/Edit Ingredient */}
      <Modal
        open={modalOpen}
        title={formState.id ? 'Edit ingredient' : 'New ingredient'}
        onClose={() => setModalOpen(false)}
        footer={
          <>
            {formState.id ? (
              <Button variant="danger" onClick={openDeleteConfirm} className="mr-auto">
                <Trash size={18} weight="regular" aria-hidden="true" />
                <span>Delete</span>
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="ingredient-form"
              variant="primary"
              disabled={savingIngredient}
            >
              <span>{savingIngredient ? 'Saving...' : 'Save ingredient'}</span>
            </Button>
          </>
        }
      >
        <form id="ingredient-form" onSubmit={handleSaveIngredient} noValidate className="space-y-4">
          {formError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{formError}</span>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <LabeledInput
              id="ing-form-name"
              label="Ingredient name"
              placeholder="e.g. Full cream milk"
              value={formState.name}
              onChange={(event) => {
                const name = event.target.value;
                setFormState((prev) => {
                  if (!prev.skuAuto) return { ...prev, name };
                  const sku = name.trim() ? suggestSku(name, skusOtherThan(prev.id)) : '';
                  return { ...prev, name, sku };
                });
              }}
            />
            <LabeledInput
              id="ing-form-sku"
              label="SKU (5 letters)"
              placeholder="Made from the name"
              maxLength={SKU_LENGTH}
              autoCapitalize="characters"
              spellCheck={false}
              className="font-mono-code uppercase tracking-wider"
              hint={
                formState.sku
                  ? formState.skuAuto
                    ? 'Made from the name. Type your own 5 letters to change it.'
                    : SKU_PATTERN.test(formState.sku)
                      ? undefined
                      : `Letters A-Z only, ${formState.sku.length} of ${SKU_LENGTH}.`
                  : formState.name.trim()
                    ? `Leave empty to use ${suggestedSku}.`
                    : 'Fills in as you type the name.'
              }
              value={formState.sku}
              onChange={(event) => {
                const sku = cleanSkuInput(event.target.value);
                setFormState((prev) => ({ ...prev, sku, skuAuto: sku === '' }));
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="ing-form-category" className="text-[0.875rem] font-semibold">
              Category
            </label>
            <select
              id="ing-form-category"
              value={formState.category}
              aria-describedby="ing-form-category-hint"
              onChange={(event) => {
                const value = event.target.value;
                setFormState((prev) => ({ ...prev, category: isIngredientCategory(value) ? value : '' }));
              }}
              className={SELECT_CLASS}
            >
              <option value="" disabled>
                Choose a category
              </option>
              {INGREDIENT_CATEGORIES.map((code) => (
                <option key={code} value={code}>
                  {INGREDIENT_CATEGORY_LABELS[code]}
                </option>
              ))}
            </select>
            <p id="ing-form-category-hint" className="text-[0.8125rem] text-[var(--color-text-secondary)]">
              {formState.category
                ? INGREDIENT_CATEGORY_HINTS[formState.category]
                : 'Groups the ingredient on Stock count, Waste, and Stock in, so it is quicker to find.'}
            </p>
          </div>

          <div className="grid items-start gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ing-form-base-unit" className="text-[0.875rem] font-semibold">
                Base unit
              </label>
              <select
                id="ing-form-base-unit"
                value={formState.baseUnitCustom ? 'other' : formState.baseUnit}
                onChange={(event) => {
                  const choice = event.target.value;
                  setFormState((prev) => {
                    if (choice === 'other') {
                      return { ...prev, baseUnit: '', baseUnitCustom: true };
                    }
                    return {
                      ...prev,
                      ...purchaseFieldsForBaseUnit(prev.baseUnit, choice, prev),
                      baseUnit: choice,
                      baseUnitCustom: false,
                    };
                  });
                }}
                className={SELECT_CLASS}
              >
                {BASE_UNIT_CHOICES.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
                <option value="other">Other unit...</option>
              </select>
              {formState.baseUnitCustom ? (
                <LabeledInput
                  id="ing-form-base-unit-custom"
                  label="Other base unit"
                  srOnlyLabel
                  placeholder="e.g. slice"
                  value={formState.baseUnit}
                  onChange={(event) =>
                    setFormState((prev) => ({ ...prev, baseUnit: event.target.value }))
                  }
                />
              ) : null}
            </div>
            <LabeledInput
              id="ing-form-purchase-unit"
              label="Purchase unit"
              placeholder="liter, kg, pack"
              value={formState.purchaseUnit}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, purchaseUnit: event.target.value }))
              }
            />
            <LabeledInput
              id="ing-form-conversion"
              label="Per purchase unit"
              type="number"
              step="any"
              min="0"
              value={formState.purchaseConversion}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, purchaseConversion: event.target.value }))
              }
            />
          </div>
          {conversionPreview ? (
            <p
              aria-live="polite"
              className="-mt-2 rounded-[var(--radius-sm)] bg-[var(--color-surface-receipt)] px-3 py-2 text-[0.875rem] tabular-nums text-[var(--color-text-secondary)]"
            >
              {conversionPreview}
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="ing-form-min-stock"
                className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
              >
                Minimum stock alert
              </label>
              <div className="flex gap-2">
                <div className="flex min-h-[48px] min-w-0 flex-1 items-center rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-[var(--color-focus-ring)]">
                  <input
                    id="ing-form-min-stock"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    value={formState.minStock}
                    aria-describedby={
                      minUnitsDiffer || !minStockUnit
                        ? 'ing-form-min-stock-hint'
                        : 'ing-form-min-stock-unit ing-form-min-stock-hint'
                    }
                    onChange={(event) =>
                      setFormState((prev) => ({ ...prev, minStock: event.target.value }))
                    }
                    className="min-h-[46px] w-full min-w-0 flex-1 rounded-[var(--radius-md)] bg-transparent px-3.5 py-2 text-[1rem] tabular-nums text-[var(--color-text-primary)] focus-visible:outline-none"
                  />
                  {!minUnitsDiffer && minStockUnit ? (
                    <span
                      id="ing-form-min-stock-unit"
                      className="shrink-0 pr-3.5 text-[0.9375rem] font-semibold text-[var(--color-text-secondary)]"
                    >
                      {minStockUnit}
                    </span>
                  ) : null}
                </div>
                {minUnitsDiffer ? (
                  <fieldset className="flex shrink-0 gap-1 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1">
                    <legend className="sr-only">Minimum stock unit</legend>
                    {(['purchase', 'base'] as const).map((mode) => (
                      <label
                        key={mode}
                        className={[
                          'inline-flex min-h-[40px] min-w-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-sm)] px-3 text-[0.875rem] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-focus-ring)]',
                          formState.minStockMode === mode
                            ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
                            : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
                        ].join(' ')}
                      >
                        <input
                          type="radio"
                          name="ing-form-min-stock-mode"
                          value={mode}
                          checked={formState.minStockMode === mode}
                          onChange={() => changeMinStockMode(mode)}
                          className="sr-only"
                        />
                        {mode === 'purchase' ? formState.purchaseUnit.trim() : formState.baseUnit.trim()}
                      </label>
                    ))}
                  </fieldset>
                ) : null}
              </div>
              <p
                id="ing-form-min-stock-hint"
                className="text-[0.8125rem] tabular-nums text-[var(--color-text-secondary)]"
              >
                {minStockInBase !== null
                  ? `That is ${formatQty(minStockInBase)} ${formState.baseUnit.trim()}. Shows Low when stock reaches it. 0 turns the alert off.`
                  : 'Shows Low when stock reaches this amount. 0 turns the alert off.'}
              </p>
            </div>
          </div>

          <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
            <input
              type="checkbox"
              checked={formState.isActive}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, isActive: event.target.checked }))
              }
              className="h-5 w-5 accent-[var(--color-ink)]"
            />
            <span className="text-[0.875rem] font-medium">Active in recipes and stock</span>
          </label>
        </form>
      </Modal>

      {/* Modal Confirm Delete Ingredient */}
      <Modal
        open={Boolean(deleteTarget)}
        title={deleteBlocked ? "Can't delete ingredient" : 'Delete ingredient?'}
        onClose={closeDeleteConfirm}
        footer={
          <>
            <Button variant="secondary" onClick={closeDeleteConfirm}>
              {deleteBlocked ? 'Close' : 'Cancel'}
            </Button>
            {deleteBlocked ? (
              deleteTarget?.isActive ? (
                <Button
                  variant="primary"
                  disabled={deletingIngredient}
                  onClick={() => void handleDeactivateInstead()}
                >
                  <span>{deletingIngredient ? 'Saving...' : 'Deactivate instead'}</span>
                </Button>
              ) : null
            ) : (
              <Button
                variant="danger"
                disabled={deletingIngredient}
                onClick={() => void handleConfirmDelete()}
              >
                <Trash size={18} weight="regular" aria-hidden="true" />
                <span>{deletingIngredient ? 'Deleting...' : 'Yes, delete ingredient'}</span>
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3 text-[0.875rem] text-[var(--color-text-primary)]">
          {deleteBlocked ? null : (
            <p>
              <strong>{deleteTarget?.name}</strong> will be deleted permanently. Only an ingredient
              that was never used in a recipe or stock record can be deleted.
            </p>
          )}
          {deleteError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{deleteError}</span>
            </div>
          ) : null}
        </div>
      </Modal>

      {/* Modal Confirm Delete Stock In */}
      <Modal
        open={Boolean(stockInToDelete)}
        title="Delete this stock in?"
        onClose={closeDeleteStockIn}
        footer={
          <>
            <Button variant="secondary" onClick={closeDeleteStockIn}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deletingStockIn}
              onClick={() => void handleConfirmDeleteStockIn()}
            >
              <Trash size={18} weight="regular" aria-hidden="true" />
              <span>{deletingStockIn ? 'Deleting...' : 'Delete stock in'}</span>
            </Button>
          </>
        }
      >
        {stockInToDelete ? (
          <div className="space-y-3 text-[0.875rem] text-[var(--color-text-primary)]">
            <p>
              <strong className="tabular-nums">
                +{formatQty(stockInToDelete.qtyDelta)} {stockInToDelete.baseUnit} of{' '}
                {stockInToDelete.ingredientName}
              </strong>
              , {formatRupiah(stockInToDelete.totalCostRp)}, saved{' '}
              {formatDateTimeWib(stockInToDelete.createdAt)}
              {stockInToDelete.userName ? ` by ${stockInToDelete.userName}` : ''}.
            </p>
            <p className="text-[var(--color-text-secondary)]">
              Stock goes down by {formatQty(stockInToDelete.qtyDelta)} {stockInToDelete.baseUnit} and
              the cost per unit is worked out again without this purchase. The record stays in the
              Stock card, marked Deleted.
            </p>
            {(() => {
              const ing = ingredientById.get(stockInToDelete.ingredientId);
              if (!ing || ing.currentStock >= stockInToDelete.qtyDelta) return null;
              return (
                <p className="rounded-[var(--radius-md)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-4 py-3 font-medium tabular-nums text-[var(--color-warning-text)]">
                  Only {formatQty(ing.currentStock)} {ing.baseUnit} is in stock now, so stock will
                  show {formatQty(ing.currentStock - stockInToDelete.qtyDelta)} {ing.baseUnit} until
                  you count it.
                </p>
              );
            })()}
            {deleteStockInError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 font-medium text-[var(--color-destructive-text)]"
              >
                <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>{deleteStockInError}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {photoViewer ? (
        <PhotoViewer
          photoIds={photoViewer.photoIds}
          title={photoViewer.title}
          onClose={() => setPhotoViewer(null)}
        />
      ) : null}
    </div>
  );
}
