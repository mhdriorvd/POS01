import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle,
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
  formatQty,
  formatWacPerUnit,
  inventoryApi,
  type BatchProductionResultDto,
  type IngredientDto,
  type StockMovementDto,
  type StockMovementType,
} from '../../lib/api';
import { countLabel, formatDateTimeWib, formatRupiah } from '../../lib/format';
import type { IngredientType } from '../../../shared/types';
import { pageTitle } from '../../../shared/brand';
import { computeNewWacMicros } from '../../../shared/wac';
import {
  BASE_UNIT_CHOICES,
  canRecordStockIn,
  cleanRupiahInput,
  filterIngredientChoices,
  formatRupiahInput,
  purchaseFieldsForBaseUnit,
  STOCK_IN_SEARCH_FROM,
  stockStatus,
  suggestSku,
  cleanSkuInput,
  SKU_LENGTH,
  SKU_PATTERN,
} from './inventoryHelpers';

type InventoryTab = 'ingredients' | 'stock-in' | 'sub-recipes' | 'opname-waste' | 'ledger';

const TABS: { id: InventoryTab; label: string }[] = [
  { id: 'ingredients', label: 'Ingredients' },
  { id: 'stock-in', label: 'Stock in' },
  { id: 'sub-recipes', label: 'Sub-recipes & batches' },
  { id: 'opname-waste', label: 'Stock count & waste' },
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
  ingredientType: IngredientType;
  baseUnit: string;
  purchaseUnit: string;
  purchaseConversion: string;
  minStock: string;
  subRecipeYieldQty: string;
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
  ingredientType: 'RAW',
  baseUnit: 'gram',
  purchaseUnit: 'kg',
  purchaseConversion: '1000',
  minStock: '0',
  subRecipeYieldQty: '',
  isActive: true,
  baseUnitCustom: false,
  skuAuto: true,
};

interface FormulaLineDraft {
  key: string;
  ingredientId: string;
  qty: string;
}

interface OpnameRowDraft {
  key: string;
  ingredientId: string;
  physicalStock: string;
  note: string;
}

type StockInEntry = 'manual' | 'scan';

const STOCK_IN_ENTRY_MODES = [
  { id: 'manual', label: 'Manual', Icon: PencilSimple },
  { id: 'scan', label: 'Scan receipt', Icon: Receipt },
] as const;

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function parseInventoryTab(value: string | null): InventoryTab {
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
  const [typeFilter, setTypeFilter] = useState<'ALL' | IngredientType>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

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
  const [stockInSearch, setStockInSearch] = useState('');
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
  const [recentStockIns, setRecentStockIns] = useState<StockMovementDto[] | null>(null);
  const [recentStockInsFailed, setRecentStockInsFailed] = useState(false);

  // Sub-Recipe Formula & Batch Production tab
  const [selectedSubRecipeId, setSelectedSubRecipeId] = useState('');
  const [formulaYield, setFormulaYield] = useState('');
  const [formulaLines, setFormulaLines] = useState<FormulaLineDraft[]>([]);
  const [loadingFormula, setLoadingFormula] = useState(false);
  const [formulaError, setFormulaError] = useState('');
  const [savingFormula, setSavingFormula] = useState(false);

  const [batchSubRecipeId, setBatchSubRecipeId] = useState('');
  const [batchMultiplier, setBatchMultiplier] = useState('1');
  const [batchActualYield, setBatchActualYield] = useState('');
  const [batchNote, setBatchNote] = useState('');
  const [savingBatch, setSavingBatch] = useState(false);
  const [lastBatch, setLastBatch] = useState<BatchProductionResultDto | null>(null);

  // Opname & Waste tab
  const [opnameRows, setOpnameRows] = useState<OpnameRowDraft[]>([
    { key: 'op-1', ingredientId: '', physicalStock: '', note: '' },
  ]);
  const [savingOpname, setSavingOpname] = useState(false);

  const [wasteIngredientId, setWasteIngredientId] = useState('');
  const [wasteQty, setWasteQty] = useState('');
  const [wasteReason, setWasteReason] = useState('');
  const [wasteNote, setWasteNote] = useState('');
  const [savingWaste, setSavingWaste] = useState(false);

  // Ledger tab
  const [ledgerMovements, setLedgerMovements] = useState<StockMovementDto[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [ledgerIngredientFilter, setLedgerIngredientFilter] = useState('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<'' | StockMovementType>('');

  useEffect(() => {
    document.title = pageTitle('Stock & ingredients');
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

  const activeIngredients = useMemo(
    () => ingredients.filter((item) => item.isActive),
    [ingredients],
  );
  const stockInIngredients = useMemo(
    () => ingredients.filter((item) => canRecordStockIn(item)),
    [ingredients],
  );
  const subRecipes = useMemo(
    () => ingredients.filter((item) => item.ingredientType === 'SUB_RECIPE'),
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

    const nextSubRecipeId = subRecipes[0]?.id ?? '';
    if (
      subRecipes.length === 0
        ? selectedSubRecipeId !== ''
        : !subRecipes.some((item) => item.id === selectedSubRecipeId)
    ) {
      setSelectedSubRecipeId(nextSubRecipeId);
    }
    if (
      subRecipes.length === 0
        ? batchSubRecipeId !== ''
        : !subRecipes.some((item) => item.id === batchSubRecipeId)
    ) {
      setBatchSubRecipeId(nextSubRecipeId);
    }
  }, [
    activeIngredients,
    stockInIngredients,
    subRecipes,
    stockInIngredientId,
    wasteIngredientId,
    selectedSubRecipeId,
    batchSubRecipeId,
  ]);

  const loadFormula = useCallback(async (ingredientId: string) => {
    if (!ingredientId) {
      setFormulaYield('');
      setFormulaLines([]);
      setFormulaError('');
      return;
    }
    setLoadingFormula(true);
    setFormulaError('');
    try {
      const detail = await inventoryApi.getSubRecipeFormula(ingredientId);
      setFormulaYield(detail.yieldQty ? String(detail.yieldQty) : '');
      setFormulaLines(
        detail.lines.map((line, index) => ({
          key: `fl-${line.ingredientId}-${index}`,
          ingredientId: line.ingredientId,
          qty: String(line.qty),
        })),
      );
    } catch (err) {
      setFormulaYield('');
      setFormulaLines([]);
      setFormulaError(getErrorMessage(err, "Couldn't load the sub-recipe formula."));
    } finally {
      setLoadingFormula(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'sub-recipes' && selectedSubRecipeId) {
      void loadFormula(selectedSubRecipeId);
    }
  }, [activeTab, selectedSubRecipeId, loadFormula]);

  const filteredIngredients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ingredients.filter((item) => {
      if (typeFilter !== 'ALL' && item.ingredientType !== typeFilter) {
        return false;
      }
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.sku.toLowerCase().includes(q);
    });
  }, [ingredients, typeFilter, searchQuery]);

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
    setFormState({
      id: item.id,
      name: item.name,
      sku: item.sku,
      ingredientType: item.ingredientType,
      baseUnit: item.baseUnit,
      purchaseUnit: item.purchaseUnit,
      purchaseConversion: String(item.purchaseConversion),
      minStock: String(item.minStock),
      subRecipeYieldQty: item.subRecipeYieldQty ? String(item.subRecipeYieldQty) : '',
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
    setStockInSearch('');
    setStockInErrors({});
    setStockInSaved('');
    releaseProofPhotos(stockInPhotos);
    setStockInPhotos([]);
    setBanner(null);
    pendingFocusIdRef.current = 'stockin-qty';
    setActiveTab('stock-in');
  }

  function openBatchFor(subRecipeId: string) {
    setSelectedSubRecipeId(subRecipeId);
    setBatchSubRecipeId(subRecipeId);
    setBanner(null);
    setActiveTab('sub-recipes');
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
    const minStock = Number(formState.minStock || '0');
    const yieldVal = formState.subRecipeYieldQty.trim()
      ? Number(formState.subRecipeYieldQty)
      : null;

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
    if (formState.ingredientType === 'SUB_RECIPE' && yieldVal !== null) {
      if (!Number.isFinite(yieldVal) || yieldVal <= 0) {
        return setFormError('The sub-recipe expected yield must be greater than 0.');
      }
    }

    setSavingIngredient(true);
    try {
      if (formState.id) {
        await inventoryApi.updateIngredient(formState.id, {
          name,
          sku,
          baseUnit,
          purchaseUnit,
          purchaseConversion,
          minStock,
          subRecipeYieldQty: formState.ingredientType === 'SUB_RECIPE' ? yieldVal : null,
          isActive: formState.isActive,
        });
        setModalOpen(false);
        await loadIngredients();
        setBanner({ kind: 'success', text: `Ingredient "${name}" updated.` });
      } else {
        const created = await inventoryApi.createIngredient({
          name,
          sku,
          ingredientType: formState.ingredientType,
          baseUnit,
          purchaseUnit,
          purchaseConversion,
          minStock,
          subRecipeYieldQty: formState.ingredientType === 'SUB_RECIPE' ? yieldVal : null,
          isActive: formState.isActive,
        });
        setModalOpen(false);
        await loadIngredients();
        const newId = created.ingredient.id;
        if (!formState.isActive) {
          setBanner({ kind: 'success', text: `Ingredient "${name}" added.` });
        } else if (formState.ingredientType === 'SUB_RECIPE') {
          setBanner({
            kind: 'success',
            text: `Sub-recipe "${name}" added. Set its formula, then make a batch to give it stock.`,
            action: { label: 'Set formula', onClick: () => openBatchFor(newId) },
          });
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

  async function handleSaveFormula(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    setFormulaError('');

    if (!selectedSubRecipeId) {
      return setFormulaError('Choose a sub-recipe first.');
    }
    const yieldQty = Number(formulaYield);
    if (!Number.isFinite(yieldQty) || yieldQty <= 0) {
      return setFormulaError("The formula's expected yield must be greater than 0.");
    }
    const parsedLines = formulaLines.map((line) => ({
      ingredientId: line.ingredientId,
      qty: Number(line.qty),
    }));
    if (parsedLines.length === 0) {
      return setFormulaError('Add at least one component ingredient to the formula.');
    }
    for (const line of parsedLines) {
      if (!line.ingredientId) {
        return setFormulaError('Every formula row needs a component ingredient.');
      }
      if (!Number.isFinite(line.qty) || line.qty <= 0) {
        return setFormulaError('Every component amount must be greater than 0.');
      }
    }

    setSavingFormula(true);
    try {
      await inventoryApi.saveSubRecipeFormula(selectedSubRecipeId, {
        yieldQty,
        lines: parsedLines,
      });
      setBanner({ kind: 'success', text: 'Sub-recipe formula saved.' });
      await loadIngredients();
      await loadFormula(selectedSubRecipeId);
    } catch (err) {
      const msg = getErrorMessage(err, "Couldn't save the sub-recipe formula.");
      setFormulaError(msg);
    } finally {
      setSavingFormula(false);
    }
  }

  async function handleProduceBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    setLastBatch(null);

    if (!batchSubRecipeId) {
      return setBanner({ kind: 'error', text: 'Choose the sub-recipe to produce.' });
    }
    const multiplier = Number(batchMultiplier);
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      return setBanner({ kind: 'error', text: 'The batch multiplier must be greater than 0.' });
    }
    const actualYield = batchActualYield.trim() ? Number(batchActualYield) : undefined;
    if (actualYield !== undefined && (!Number.isFinite(actualYield) || actualYield <= 0)) {
      return setBanner({ kind: 'error', text: 'The actual yield must be greater than 0.' });
    }

    setSavingBatch(true);
    try {
      const res = await inventoryApi.produceBatch({
        subRecipeId: batchSubRecipeId,
        batchMultiplier: multiplier,
        actualYieldQty: actualYield,
        note: batchNote.trim() || undefined,
      });
      setLastBatch(res.batch);
      setBatchActualYield('');
      setBatchNote('');
      setBanner({ kind: 'success', text: 'Batch production recorded and stock updated.' });
      await loadIngredients();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, "Couldn't record the batch production.") });
    } finally {
      setSavingBatch(false);
    }
  }

  async function handleOpnameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);

    for (let i = 0; i < opnameRows.length; i++) {
      const row = opnameRows[i];
      const hasIngredient = Boolean(row.ingredientId);
      const hasPhysical = row.physicalStock.trim() !== '';
      if (hasIngredient !== hasPhysical) {
        return setBanner({
          kind: 'error',
          text: `Stock count row #${i + 1} is incomplete. Choose an ingredient and enter the counted stock, or remove the row.`,
        });
      }
    }

    const items = opnameRows
      .filter((row) => row.ingredientId && row.physicalStock.trim() !== '')
      .map((row) => ({
        ingredientId: row.ingredientId,
        physicalStock: Number(row.physicalStock),
        note: row.note.trim() || undefined,
      }));

    if (items.length === 0) {
      return setBanner({
        kind: 'error',
        text: 'Choose at least one ingredient and enter the counted stock.',
      });
    }
    for (const item of items) {
      if (!Number.isFinite(item.physicalStock) || item.physicalStock < 0) {
        return setBanner({ kind: 'error', text: "Counted stock can't be negative." });
      }
    }

    setSavingOpname(true);
    try {
      const res = await inventoryApi.recordOpname(items);
      setBanner({
        kind: 'success',
        text: `Stock count saved for ${countLabel(res.opnames.length, 'ingredient')}.`,
      });
      setOpnameRows([{ key: `op-${Date.now()}`, ingredientId: '', physicalStock: '', note: '' }]);
      await loadIngredients();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, "Couldn't save the stock count.") });
    } finally {
      setSavingOpname(false);
    }
  }

  async function handleWasteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);

    if (!wasteIngredientId) {
      return setBanner({ kind: 'error', text: 'Choose the wasted ingredient.' });
    }
    const qtyBase = Number(wasteQty);
    if (!Number.isFinite(qtyBase) || qtyBase <= 0) {
      return setBanner({ kind: 'error', text: 'The waste quantity must be greater than 0.' });
    }
    if (!wasteReason.trim()) {
      return setBanner({ kind: 'error', text: 'Enter a reason for the waste.' });
    }

    setSavingWaste(true);
    try {
      const res = await inventoryApi.recordWaste({
        ingredientId: wasteIngredientId,
        qtyBase,
        reason: wasteReason.trim(),
        note: wasteNote.trim() || undefined,
      });
      setBanner({
        kind: 'success',
        text: `Waste recorded: ${formatRupiah(res.waste.totalCostRp)}.`,
      });
      setWasteQty('');
      setWasteReason('');
      setWasteNote('');
      await loadIngredients();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, "Couldn't record the waste.") });
    } finally {
      setSavingWaste(false);
    }
  }

  // Stock-in live preview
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
  const stockInChoices = filterIngredientChoices(
    stockInIngredients,
    stockInSearch,
    stockInIngredientId,
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Stock & ingredients
          </h1>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Manage ingredients, sub-recipes, stock in, batch production, stock counts, waste, and the stock card.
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
              title="No ingredients or sub-recipes yet."
              description="Add your first ingredient or sub-recipe to start recording stock and calculating cost of goods."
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
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="ing-type-filter"
                    className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
                  >
                    Ingredient type
                  </label>
                  <select
                    id="ing-type-filter"
                    value={typeFilter}
                    onChange={(event) => setTypeFilter(event.target.value as 'ALL' | IngredientType)}
                    className={SELECT_CLASS}
                  >
                    <option value="ALL">All types</option>
                    <option value="RAW">Raw ingredient</option>
                    <option value="SUB_RECIPE">Sub-recipe</option>
                  </select>
                </div>
              </div>

              {filteredIngredients.length === 0 ? (
                <StateView
                  status="empty"
                  title="No ingredients match the filter."
                  description="Change the search or choose another ingredient type."
                  actionLabel="Reset filters"
                  onAction={() => {
                    setSearchQuery('');
                    setTypeFilter('ALL');
                  }}
                />
              ) : (
                <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
                  <table className="w-full min-w-[760px] border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                        {/* The table already scrolls below ~1280px; a floor here keeps names from stacking into 4+ lines */}
                        <th className="min-w-[13rem] px-4 py-3">Ingredient</th>
                        <th className="px-4 py-3 text-right">Current stock</th>
                        <th className="px-4 py-3 text-right">Min. stock</th>
                        <th className="px-4 py-3 text-right">Avg. cost (WAC)</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="relative px-4 py-3 text-right">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border-divider)]">
                      {filteredIngredients.map((item) => {
                        const status = stockStatus(item);
                        return (
                          <tr key={item.id} className="align-middle">
                            <td className="px-4 py-3">
                              <p className="font-semibold text-[var(--color-text-primary)]">
                                {item.name}
                              </p>
                              <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                                {item.ingredientType === 'SUB_RECIPE' ? (
                                  <>
                                    <span className="mr-1.5 inline-flex rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-1.5 font-medium text-[var(--color-text-primary)]">
                                      Sub-recipe
                                    </span>
                                    <span className="font-mono-code">{item.sku}</span>
                                    {item.subRecipeYieldQty
                                      ? ` · Makes ${formatQty(item.subRecipeYieldQty)} ${item.baseUnit} per batch`
                                      : null}
                                  </>
                                ) : (
                                  <>
                                    <span className="font-mono-code">{item.sku}</span> · Buy 1{' '}
                                    {item.purchaseUnit} = {formatQty(item.purchaseConversion)}{' '}
                                    {item.baseUnit}
                                  </>
                                )}
                              </p>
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
                                ) : item.isActive && item.ingredientType === 'SUB_RECIPE' ? (
                                  <Button
                                    variant="secondary"
                                    onClick={() => openBatchFor(item.id)}
                                    aria-label={`Make a batch of ${item.name}`}
                                    className="whitespace-nowrap"
                                  >
                                    Make batch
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
              )}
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
          className="max-w-5xl"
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
              description="Stock in records what you buy. Sub-recipes get their stock from batches on the Sub-recipes & batches tab."
              actionLabel="Add ingredient"
              onAction={openCreateModal}
            />
          ) : (
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
              <div className="min-w-0 space-y-4">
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

                  {stockInIngredients.length >= STOCK_IN_SEARCH_FROM ? (
                    <LabeledInput
                      id="stockin-search"
                      label="Find ingredient"
                      type="search"
                      placeholder="Name or SKU"
                      autoComplete="off"
                      value={stockInSearch}
                      hint={
                        stockInSearch.trim()
                          ? `${countLabel(stockInChoices.length, 'ingredient')} in the list below.`
                          : undefined
                      }
                      onChange={(event) => {
                        const query = event.target.value;
                        setStockInSearch(query);
                        // Jump to the first match when the current choice no longer fits the search
                        const matches = filterIngredientChoices(stockInIngredients, query, '');
                        if (matches.length > 0 && !matches.some((item) => item.id === stockInIngredientId)) {
                          setStockInIngredientId(matches[0].id);
                          setStockInSaved('');
                        }
                      }}
                    />
                  ) : null}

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
                      {stockInChoices.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.sku})
                        </option>
                      ))}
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

                  <Button type="submit" variant="primary" disabled={savingStockIn}>
                    <span>{savingStockIn ? 'Saving...' : 'Save stock in'}</span>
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
                    Recent stock in
                  </h3>
                  {recentStockInsFailed ? (
                    <p className="mt-2 text-[0.875rem] text-[var(--color-text-secondary)]">
                      Couldn't load recent stock in.{' '}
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
                              <span className="min-w-0 truncate font-semibold text-[var(--color-text-primary)]">
                                {mov.ingredientName}
                              </span>
                              <span className="shrink-0 font-semibold tabular-nums">
                                +{formatQty(mov.qtyDelta)} {mov.baseUnit}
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

      {/* Tab 3: Sub-Resep & Produksi Batch */}
      {activeTab === 'sub-recipes' ? (
        <section
          id="inv-panel-sub-recipes"
          role="tabpanel"
          aria-labelledby="inv-tab-sub-recipes"
          tabIndex={0}
          className="space-y-6"
        >
          {loadingIngredients ? (
            <StateView status="loading" title="Loading sub-recipes..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Couldn't load sub-recipes from the server."
              description={ingredientsError}
              actionLabel="Try again"
              onAction={() => void loadIngredients()}
            />
          ) : subRecipes.length === 0 ? (
            <StateView
              status="empty"
              title="No Sub-recipe ingredients yet."
              description="Create an ingredient with the Sub-recipe type (for example sugar syrup or espresso concentrate) to build a formula and record batch production."
              actionLabel="Add ingredient"
              onAction={() => {
                setFormState({ ...EMPTY_INGREDIENT_FORM, ingredientType: 'SUB_RECIPE', baseUnit: 'ml', purchaseUnit: 'ml', purchaseConversion: '1', subRecipeYieldQty: '1000' });
                setFormError('');
                setModalOpen(true);
              }}
            />
          ) : (
            <div className="grid gap-6 xl:grid-cols-2">
              {/* Editor Formula Sub-Resep */}
              <form
                onSubmit={handleSaveFormula}
                noValidate
                className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
              >
                <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                  Sub-recipe formula
                </h2>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="sr-select" className="text-[0.875rem] font-semibold">
                    Choose sub-recipe
                  </label>
                  <select
                    id="sr-select"
                    value={selectedSubRecipeId}
                    onChange={(event) => setSelectedSubRecipeId(event.target.value)}
                    className={SELECT_CLASS}
                  >
                    {subRecipes.map((sr) => (
                      <option key={sr.id} value={sr.id}>
                        {sr.name} ({sr.baseUnit})
                      </option>
                    ))}
                  </select>
                </div>

                {loadingFormula ? (
                  <StateView status="loading" title="Loading the sub-recipe formula..." />
                ) : (
                  <>
                    {formulaError ? (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
                      >
                        <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span>{formulaError}</span>
                      </div>
                    ) : null}

                    <LabeledInput
                      id="sr-yield"
                      label={`Expected yield per batch (${ingredientById.get(selectedSubRecipeId)?.baseUnit ?? 'unit'})`}
                      type="number"
                      step="any"
                      min="0"
                      value={formulaYield}
                      onChange={(event) => setFormulaYield(event.target.value)}
                    />

                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[0.875rem] font-semibold">Component ingredients</p>
                        <Button
                          variant="secondary"
                          onClick={() =>
                            setFormulaLines((prev) => [
                              ...prev,
                              { key: `fl-${Date.now()}-${prev.length}`, ingredientId: '', qty: '' },
                            ])
                          }
                        >
                          <Plus size={16} weight="regular" aria-hidden="true" />
                          <span>Add row</span>
                        </Button>
                      </div>

                      {formulaLines.length === 0 ? (
                        <StateView
                          status="empty"
                          title="This formula has no component ingredients yet."
                          description="Add at least one ingredient or another sub-recipe."
                        />
                      ) : (
                        formulaLines.map((line, index) => (
                          <div key={line.key} className="flex flex-wrap items-end gap-2">
                            <div className="min-w-[180px] flex-1">
                              <label
                                htmlFor={`fl-ing-${line.key}`}
                                className="mb-1 block text-[0.8125rem] font-semibold"
                              >
                                Ingredient #{index + 1}
                              </label>
                              <select
                                id={`fl-ing-${line.key}`}
                                value={line.ingredientId}
                                onChange={(event) =>
                                  setFormulaLines((prev) =>
                                    prev.map((row) =>
                                      row.key === line.key
                                        ? { ...row, ingredientId: event.target.value }
                                        : row,
                                    ),
                                  )
                                }
                                className={SELECT_CLASS}
                              >
                                <option value="">Choose ingredient...</option>
                                {ingredients
                                  .filter((item) => item.id !== selectedSubRecipeId)
                                  .map((item) => (
                                    <option key={item.id} value={item.id}>
                                      {item.name} ({item.baseUnit})
                                    </option>
                                  ))}
                              </select>
                            </div>
                            <div className="w-[120px]">
                              <LabeledInput
                                id={`fl-qty-${line.key}`}
                                label="Amount"
                                type="number"
                                step="any"
                                min="0"
                                value={line.qty}
                                onChange={(event) =>
                                  setFormulaLines((prev) =>
                                    prev.map((row) =>
                                      row.key === line.key
                                        ? { ...row, qty: event.target.value }
                                        : row,
                                    ),
                                  )
                                }
                              />
                            </div>
                            <Button
                              variant="danger"
                              aria-label={`Remove ingredient row ${index + 1}`}
                              onClick={() =>
                                setFormulaLines((prev) => prev.filter((row) => row.key !== line.key))
                              }
                            >
                              <Trash size={18} weight="regular" aria-hidden="true" />
                            </Button>
                          </div>
                        ))
                      )}
                    </div>

                    <Button type="submit" variant="primary" disabled={savingFormula}>
                      <span>{savingFormula ? 'Saving...' : 'Save sub-recipe formula'}</span>
                    </Button>
                  </>
                )}
              </form>

              {/* Produksi Batch */}
              <form
                onSubmit={handleProduceBatch}
                noValidate
                className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
              >
                <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                  Batch production
                </h2>
                <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                  Raw ingredients are deducted by the batch multiplier. Enter the actual yield if the volume shrinks from evaporation, so the cost per unit stays accurate.
                </p>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="batch-sr" className="text-[0.875rem] font-semibold">
                    Sub-recipe to produce
                  </label>
                  <select
                    id="batch-sr"
                    value={batchSubRecipeId}
                    onChange={(event) => setBatchSubRecipeId(event.target.value)}
                    className={SELECT_CLASS}
                  >
                    {subRecipes.map((sr) => (
                      <option key={sr.id} value={sr.id}>
                        {sr.name} (stock: {formatQty(sr.currentStock)} {sr.baseUnit})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <LabeledInput
                    id="batch-mult"
                    label="Batch multiplier"
                    type="number"
                    step="any"
                    min="0"
                    value={batchMultiplier}
                    onChange={(event) => setBatchMultiplier(event.target.value)}
                  />
                  <LabeledInput
                    id="batch-actual"
                    label={`Actual yield (${ingredientById.get(batchSubRecipeId)?.baseUnit ?? 'unit'}, optional)`}
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Leave blank if it matches the expected yield"
                    value={batchActualYield}
                    onChange={(event) => setBatchActualYield(event.target.value)}
                  />
                </div>

                <LabeledInput
                  id="batch-note"
                  label="Production note (optional)"
                  placeholder="e.g. 8% lost while boiling"
                  value={batchNote}
                  onChange={(event) => setBatchNote(event.target.value)}
                />

                <Button type="submit" variant="primary" disabled={savingBatch}>
                  <span>{savingBatch ? 'Recording...' : 'Record batch production'}</span>
                </Button>

                {lastBatch ? (
                  <div className="rounded-[var(--radius-sm)] border border-dashed border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] p-4 text-[0.875rem]">
                    <p className="font-bold text-[var(--color-status-online-text)]">
                      Last batch result
                    </p>
                    <dl className="mt-2 space-y-1 tabular-nums">
                      <div className="flex justify-between gap-4">
                        <dt>Expected yield</dt>
                        <dd className="font-semibold">
                          {formatQty(lastBatch.theoreticalYieldQty)}{' '}
                          {ingredientById.get(lastBatch.subRecipeId)?.baseUnit ?? ''}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Actual yield</dt>
                        <dd className="font-semibold">
                          {formatQty(lastBatch.actualYieldQty)}{' '}
                          {ingredientById.get(lastBatch.subRecipeId)?.baseUnit ?? ''}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Total ingredient cost</dt>
                        <dd className="font-semibold">{formatRupiah(lastBatch.totalCostRp)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Cost per unit for this batch</dt>
                        <dd className="font-semibold">
                          {formatWacPerUnit(
                            lastBatch.unitCostMicros,
                            ingredientById.get(lastBatch.subRecipeId)?.baseUnit ?? 'unit',
                          )}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Stock after production</dt>
                        <dd className="font-semibold">
                          {formatQty(lastBatch.newStock)}{' '}
                          {ingredientById.get(lastBatch.subRecipeId)?.baseUnit ?? ''}
                        </dd>
                      </div>
                    </dl>
                  </div>
                ) : null}
              </form>
            </div>
          )}
        </section>
      ) : null}

      {/* Tab 4: Stok Opname & Waste */}
      {activeTab === 'opname-waste' ? (
        <section
          id="inv-panel-opname-waste"
          role="tabpanel"
          aria-labelledby="inv-tab-opname-waste"
          tabIndex={0}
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
          ) : (
            <div className="grid gap-6 xl:grid-cols-2">
          <form
            onSubmit={handleOpnameSubmit}
            noValidate
            className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                  Stock count
                </h2>
                <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                  Enter what you counted. The difference goes to the stock card automatically.
                </p>
              </div>
              <Button
                variant="secondary"
                onClick={() =>
                  setOpnameRows((prev) => [
                    ...prev,
                    { key: `op-${Date.now()}-${prev.length}`, ingredientId: '', physicalStock: '', note: '' },
                  ])
                }
              >
                <Plus size={16} weight="regular" aria-hidden="true" />
                <span>Add row</span>
              </Button>
            </div>

            {activeIngredients.length === 0 ? (
              <StateView
                status="empty"
                title="No active ingredients to count yet."
                description="Add ingredients on the Ingredients tab first."
              />
            ) : (
              <div className="space-y-4">
                {opnameRows.map((row, index) => {
                  const selected = row.ingredientId ? ingredientById.get(row.ingredientId) : undefined;
                  const phys = row.physicalStock.trim() !== '' ? Number(row.physicalStock) : null;
                  const diff =
                    selected && phys !== null && Number.isFinite(phys)
                      ? phys - selected.currentStock
                      : null;

                  return (
                    <div
                      key={row.key}
                      className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                    >
                      <div className="flex items-end gap-2">
                        <div className="flex-1">
                          <label
                            htmlFor={`op-ing-${row.key}`}
                            className="mb-1 block text-[0.8125rem] font-semibold"
                          >
                            Ingredient #{index + 1}
                          </label>
                          <select
                            id={`op-ing-${row.key}`}
                            value={row.ingredientId}
                            onChange={(event) =>
                              setOpnameRows((prev) =>
                                prev.map((item) =>
                                  item.key === row.key
                                    ? { ...item, ingredientId: event.target.value }
                                    : item,
                                ),
                              )
                            }
                            className={SELECT_CLASS}
                          >
                            <option value="">Choose ingredient...</option>
                            {activeIngredients.map((ing) => (
                              <option key={ing.id} value={ing.id}>
                                {ing.name} (system: {formatQty(ing.currentStock)} {ing.baseUnit})
                              </option>
                            ))}
                          </select>
                        </div>
                        {opnameRows.length > 1 ? (
                          <Button
                            variant="danger"
                            aria-label={`Remove stock count row ${index + 1}`}
                            onClick={() =>
                              setOpnameRows((prev) => prev.filter((item) => item.key !== row.key))
                            }
                          >
                            <Trash size={18} weight="regular" aria-hidden="true" />
                          </Button>
                        ) : null}
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <LabeledInput
                          id={`op-phys-${row.key}`}
                          label={`Counted stock (${selected?.baseUnit ?? 'unit'})`}
                          type="number"
                          step="any"
                          min="0"
                          value={row.physicalStock}
                          onChange={(event) =>
                            setOpnameRows((prev) =>
                              prev.map((item) =>
                                item.key === row.key
                                  ? { ...item, physicalStock: event.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                        <LabeledInput
                          id={`op-note-${row.key}`}
                          label="Note (optional)"
                          value={row.note}
                          onChange={(event) =>
                            setOpnameRows((prev) =>
                              prev.map((item) =>
                                item.key === row.key ? { ...item, note: event.target.value } : item,
                              ),
                            )
                          }
                        />
                      </div>
                      {diff !== null && selected ? (
                        <p className="text-[0.8125rem] font-semibold tabular-nums text-[var(--color-text-secondary)]">
                          Difference from system ({formatQty(selected.currentStock)} {selected.baseUnit}):{' '}
                          <span
                            className={
                              diff < 0
                                ? 'text-[var(--color-destructive-text)]'
                                : 'text-[var(--color-text-primary)]'
                            }
                          >
                            {diff > 0 ? `+${formatQty(diff)}` : formatQty(diff)} {selected.baseUnit}
                          </span>
                        </p>
                      ) : null}
                    </div>
                  );
                })}
                <Button type="submit" variant="primary" disabled={savingOpname}>
                  <span>{savingOpname ? 'Saving...' : 'Save stock count'}</span>
                </Button>
              </div>
            )}
          </form>

          <form
            onSubmit={handleWasteSubmit}
            noValidate
            className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
          >
            <div>
              <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                Record waste
              </h2>
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                Record spoiled, spilled, or expired ingredients so the cost difference is clear.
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
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="waste-ing" className="text-[0.875rem] font-semibold">
                    Choose ingredient
                  </label>
                  <select
                    id="waste-ing"
                    value={wasteIngredientId}
                    onChange={(event) => setWasteIngredientId(event.target.value)}
                    className={SELECT_CLASS}
                  >
                    {activeIngredients.map((ing) => (
                      <option key={ing.id} value={ing.id}>
                        {ing.name} (stock: {formatQty(ing.currentStock)} {ing.baseUnit})
                      </option>
                    ))}
                  </select>
                </div>

                <LabeledInput
                  id="waste-qty"
                  label={`Wasted quantity (${ingredientById.get(wasteIngredientId)?.baseUnit ?? 'unit'})`}
                  type="number"
                  step="any"
                  min="0"
                  value={wasteQty}
                  onChange={(event) => setWasteQty(event.target.value)}
                />

                <LabeledInput
                  id="waste-reason"
                  label="Waste reason"
                  placeholder="e.g. Spoiled milk, spilled cup"
                  value={wasteReason}
                  onChange={(event) => setWasteReason(event.target.value)}
                />

                <LabeledInput
                  id="waste-note"
                  label="Extra note (optional)"
                  value={wasteNote}
                  onChange={(event) => setWasteNote(event.target.value)}
                />

                <Button type="submit" variant="danger" disabled={savingWaste}>
                  <span>{savingWaste ? 'Recording...' : 'Record waste'}</span>
                </Button>
              </>
            )}
          </form>
            </div>
          )}
        </section>
      ) : null}

      {/* Tab 5: Kartu Stok */}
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
                {(Object.keys(MOVEMENT_LABELS) as StockMovementType[]).map((key) => (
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
              description="Record stock in, batch production, stock counts, or waste to see the movement history here."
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
                        <span className="inline-flex rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-medium">
                          {MOVEMENT_LABELS[mov.movementType]}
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
                          {mov.photoIds.length > 0 ? (
                            <PhotoButton
                              photoIds={mov.photoIds}
                              name={mov.ingredientName}
                              onOpen={() =>
                                setPhotoViewer({ photoIds: mov.photoIds, title: mov.ingredientName })
                              }
                            />
                          ) : null}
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
            <label htmlFor="ing-form-type" className="text-[0.875rem] font-semibold">
              Ingredient type
            </label>
            <select
              id="ing-form-type"
              value={formState.ingredientType}
              disabled={Boolean(formState.id)}
              onChange={(event) =>
                setFormState((prev) => ({
                  ...prev,
                  ingredientType: event.target.value as IngredientType,
                }))
              }
              className={SELECT_CLASS}
            >
              <option value="RAW">Raw ingredient</option>
              <option value="SUB_RECIPE">Mixed sub-recipe</option>
            </select>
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
            <LabeledInput
              id="ing-form-min-stock"
              label="Minimum stock alert"
              hint="Shows Low when stock reaches this amount. 0 turns the alert off."
              type="number"
              step="any"
              min="0"
              value={formState.minStock}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, minStock: event.target.value }))
              }
            />
            {formState.ingredientType === 'SUB_RECIPE' ? (
              <LabeledInput
                id="ing-form-yield"
                label="Expected yield per batch"
                type="number"
                step="any"
                min="0"
                placeholder="e.g. 1000"
                value={formState.subRecipeYieldQty}
                onChange={(event) =>
                  setFormState((prev) => ({ ...prev, subRecipeYieldQty: event.target.value }))
                }
              />
            ) : null}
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
