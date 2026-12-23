import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle,
  PencilSimple,
  Plus,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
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
import { formatDateTimeWib, formatRupiah } from '../../lib/format';
import type { IngredientType } from '../../../shared/types';

type InventoryTab = 'ingredients' | 'stock-in' | 'sub-recipes' | 'opname-waste' | 'ledger';

const TABS: { id: InventoryTab; label: string }[] = [
  { id: 'ingredients', label: 'Daftar Bahan' },
  { id: 'stock-in', label: 'Stok Masuk' },
  { id: 'sub-recipes', label: 'Sub-Resep & Produksi Batch' },
  { id: 'opname-waste', label: 'Stok Opname & Waste' },
  { id: 'ledger', label: 'Kartu Stok' },
];

const MOVEMENT_LABELS: Record<StockMovementType, string> = {
  STOCK_IN: 'Stok masuk',
  BATCH_CONSUME: 'Bahan batch',
  BATCH_PRODUCE: 'Hasil batch',
  SALE: 'Penjualan',
  VOID_RESTOCK: 'Batal / kembali',
  WASTE: 'Waste',
  OPNAME: 'Stok opname',
};

const SELECT_CLASS =
  'min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 py-2 text-[0.9375rem] text-[var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-60';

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
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Ingredient modal
  const [modalOpen, setModalOpen] = useState(false);
  const [formState, setFormState] = useState<IngredientFormState>(EMPTY_INGREDIENT_FORM);
  const [formError, setFormError] = useState('');
  const [savingIngredient, setSavingIngredient] = useState(false);

  // Stock-In tab
  const [stockInIngredientId, setStockInIngredientId] = useState('');
  const [stockInMode, setStockInMode] = useState<'purchase' | 'base'>('purchase');
  const [stockInQty, setStockInQty] = useState('');
  const [stockInTotalCost, setStockInTotalCost] = useState('');
  const [stockInNote, setStockInNote] = useState('');
  const [savingStockIn, setSavingStockIn] = useState(false);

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
    document.title = 'Stok & Bahan | POS01';
  }, []);

  const loadIngredients = useCallback(async () => {
    setLoadingIngredients(true);
    setIngredientsError('');
    try {
      const res = await inventoryApi.listIngredients({ includeInactive: true });
      setIngredients(res.ingredients);
    } catch (err) {
      setIngredientsError(
        getErrorMessage(err, 'Periksa koneksi jaringan lalu coba muat ulang.'),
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
      setLedgerError(getErrorMessage(err, 'Gagal memuat riwayat mutasi stok.'));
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
  const subRecipes = useMemo(
    () => ingredients.filter((item) => item.ingredientType === 'SUB_RECIPE'),
    [ingredients],
  );

  // Reconcile selected defaults whenever ingredients reload (handles deactivation/deletion)
  useEffect(() => {
    const nextActiveId = activeIngredients[0]?.id ?? '';
    // Apply the deep-linked ingredient once, as soon as the active ingredient list is loaded
    const requestedId = requestedStockInIngredientIdRef.current;
    if (requestedId && activeIngredients.length > 0) {
      requestedStockInIngredientIdRef.current = '';
      if (
        requestedId !== stockInIngredientId &&
        activeIngredients.some((item) => item.id === requestedId)
      ) {
        setStockInIngredientId(requestedId);
      } else if (!activeIngredients.some((item) => item.id === stockInIngredientId)) {
        setStockInIngredientId(nextActiveId);
      }
    } else if (
      activeIngredients.length === 0
        ? stockInIngredientId !== ''
        : !activeIngredients.some((item) => item.id === stockInIngredientId)
    ) {
      setStockInIngredientId(nextActiveId);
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
      setFormulaError(getErrorMessage(err, 'Formula sub-resep gagal dimuat.'));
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
    });
    setFormError('');
    setModalOpen(true);
  }

  async function handleSaveIngredient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');

    const name = formState.name.trim();
    const sku = formState.sku.trim();
    const baseUnit = formState.baseUnit.trim();
    const purchaseUnit = formState.purchaseUnit.trim() || baseUnit;
    const purchaseConversion = Number(formState.purchaseConversion || '1');
    const minStock = Number(formState.minStock || '0');
    const yieldVal = formState.subRecipeYieldQty.trim()
      ? Number(formState.subRecipeYieldQty)
      : null;

    if (!name) return setFormError('Nama bahan wajib diisi.');
    if (!sku) return setFormError('SKU bahan wajib diisi.');
    if (!baseUnit) return setFormError('Satuan dasar wajib diisi.');
    if (!Number.isFinite(purchaseConversion) || purchaseConversion <= 0) {
      return setFormError('Konversi satuan pembelian harus lebih besar dari 0.');
    }
    if (!Number.isFinite(minStock) || minStock < 0) {
      return setFormError('Stok minimum tidak boleh negatif.');
    }
    if (formState.ingredientType === 'SUB_RECIPE' && yieldVal !== null) {
      if (!Number.isFinite(yieldVal) || yieldVal <= 0) {
        return setFormError('Hasil teoritis sub-resep harus lebih besar dari 0.');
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
        setBanner({ kind: 'success', text: `Bahan "${name}" berhasil diperbarui.` });
      } else {
        await inventoryApi.createIngredient({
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
        setBanner({ kind: 'success', text: `Bahan "${name}" berhasil ditambahkan.` });
      }
      setModalOpen(false);
      await loadIngredients();
    } catch (err) {
      setFormError(getErrorMessage(err, 'Gagal menyimpan data bahan.'));
    } finally {
      setSavingIngredient(false);
    }
  }

  async function handleStockInSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);

    if (!stockInIngredientId) {
      return setBanner({ kind: 'error', text: 'Pilih bahan terlebih dahulu.' });
    }
    const qtyNum = Number(stockInQty);
    const totalCostNum = Number(stockInTotalCost);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      return setBanner({ kind: 'error', text: 'Jumlah stok masuk harus lebih besar dari 0.' });
    }
    if (!Number.isInteger(totalCostNum) || totalCostNum < 0) {
      return setBanner({ kind: 'error', text: 'Total biaya harus berupa bilangan bulat Rupiah.' });
    }

    setSavingStockIn(true);
    try {
      const payload =
        stockInMode === 'purchase'
          ? {
              ingredientId: stockInIngredientId,
              purchaseQty: qtyNum,
              totalCostRp: totalCostNum,
              note: stockInNote.trim() || undefined,
            }
          : {
              ingredientId: stockInIngredientId,
              qtyBase: qtyNum,
              totalCostRp: totalCostNum,
              note: stockInNote.trim() || undefined,
            };
      const res = await inventoryApi.recordStockIn(payload);
      const ing = ingredientById.get(stockInIngredientId);
      setBanner({
        kind: 'success',
        text: `Stok masuk tercatat: +${formatQty(res.stockIn.addedQtyBase)} ${ing?.baseUnit ?? ''}. WAC baru ${formatWacPerUnit(res.stockIn.newWacMicros, ing?.baseUnit ?? 'unit')}.`,
      });
      setStockInQty('');
      setStockInTotalCost('');
      setStockInNote('');
      await loadIngredients();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, 'Gagal mencatat stok masuk.') });
    } finally {
      setSavingStockIn(false);
    }
  }

  async function handleSaveFormula(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);
    setFormulaError('');

    if (!selectedSubRecipeId) {
      return setFormulaError('Pilih sub-resep terlebih dahulu.');
    }
    const yieldQty = Number(formulaYield);
    if (!Number.isFinite(yieldQty) || yieldQty <= 0) {
      return setFormulaError('Hasil teoritis formula harus lebih besar dari 0.');
    }
    const parsedLines = formulaLines.map((line) => ({
      ingredientId: line.ingredientId,
      qty: Number(line.qty),
    }));
    if (parsedLines.length === 0) {
      return setFormulaError('Tambahkan minimal satu bahan komponen untuk formula.');
    }
    for (const line of parsedLines) {
      if (!line.ingredientId) {
        return setFormulaError('Semua baris formula wajib memilih bahan komponen.');
      }
      if (!Number.isFinite(line.qty) || line.qty <= 0) {
        return setFormulaError('Takaran setiap bahan komponen harus lebih besar dari 0.');
      }
    }

    setSavingFormula(true);
    try {
      await inventoryApi.saveSubRecipeFormula(selectedSubRecipeId, {
        yieldQty,
        lines: parsedLines,
      });
      setBanner({ kind: 'success', text: 'Formula sub-resep berhasil disimpan.' });
      await loadIngredients();
      await loadFormula(selectedSubRecipeId);
    } catch (err) {
      const msg = getErrorMessage(err, 'Gagal menyimpan formula sub-resep.');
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
      return setBanner({ kind: 'error', text: 'Pilih sub-resep yang akan diproduksi.' });
    }
    const multiplier = Number(batchMultiplier);
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      return setBanner({ kind: 'error', text: 'Pengali batch harus lebih besar dari 0.' });
    }
    const actualYield = batchActualYield.trim() ? Number(batchActualYield) : undefined;
    if (actualYield !== undefined && (!Number.isFinite(actualYield) || actualYield <= 0)) {
      return setBanner({ kind: 'error', text: 'Hasil aktual harus lebih besar dari 0.' });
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
      setBanner({ kind: 'success', text: 'Produksi batch berhasil dicatat dan stok diperbarui.' });
      await loadIngredients();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, 'Gagal mencatat produksi batch.') });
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
          text: `Baris opname #${i + 1} belum lengkap. Pilih bahan dan isi stok fisik, atau hapus baris tersebut.`,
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
        text: 'Pilih minimal satu bahan dan masukkan stok fisik hasil hitung.',
      });
    }
    for (const item of items) {
      if (!Number.isFinite(item.physicalStock) || item.physicalStock < 0) {
        return setBanner({ kind: 'error', text: 'Stok fisik tidak boleh negatif.' });
      }
    }

    setSavingOpname(true);
    try {
      const res = await inventoryApi.recordOpname(items);
      setBanner({
        kind: 'success',
        text: `Stok opname selesai untuk ${res.opnames.length} bahan.`,
      });
      setOpnameRows([{ key: `op-${Date.now()}`, ingredientId: '', physicalStock: '', note: '' }]);
      await loadIngredients();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, 'Gagal menyimpan stok opname.') });
    } finally {
      setSavingOpname(false);
    }
  }

  async function handleWasteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);

    if (!wasteIngredientId) {
      return setBanner({ kind: 'error', text: 'Pilih bahan yang terbuang.' });
    }
    const qtyBase = Number(wasteQty);
    if (!Number.isFinite(qtyBase) || qtyBase <= 0) {
      return setBanner({ kind: 'error', text: 'Jumlah waste harus lebih besar dari 0.' });
    }
    if (!wasteReason.trim()) {
      return setBanner({ kind: 'error', text: 'Alasan waste wajib diisi.' });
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
        text: `Waste tercatat sebesar ${formatRupiah(res.waste.totalCostRp)}.`,
      });
      setWasteQty('');
      setWasteReason('');
      setWasteNote('');
      await loadIngredients();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, 'Gagal mencatat waste bahan.') });
    } finally {
      setSavingWaste(false);
    }
  }

  // Stock-in live preview
  const selectedStockInIng = stockInIngredientId ? ingredientById.get(stockInIngredientId) : undefined;
  const stockInQtyNum = Number(stockInQty);
  const stockInTotalCostNum = Number(stockInTotalCost);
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

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Stok & Bahan
          </h1>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Kelola bahan baku, sub-resep, pencatatan stok masuk, produksi batch, stok opname, waste, dan kartu stok.
          </p>
        </div>
        <Button variant="primary" onClick={openCreateModal}>
          <Plus size={18} weight="regular" aria-hidden="true" />
          <span>Tambah bahan</span>
        </Button>
      </header>

      {banner ? (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={[
            'flex items-start gap-2 rounded-[var(--radius-md)] border px-4 py-3 text-[0.875rem] font-medium',
            banner.kind === 'error'
              ? 'border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] text-[var(--color-destructive-text)]'
              : 'border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] text-[var(--color-status-online-text)]',
          ].join(' ')}
        >
          {banner.kind === 'error' ? (
            <WarningCircle size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
          ) : (
            <CheckCircle size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
          )}
          <span className="flex-1">{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] px-3 text-[0.8125rem] font-semibold underline"
          >
            Tutup
          </button>
        </div>
      ) : null}

      <div
        role="tablist"
        aria-label="Bagian inventory"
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
                  ? 'bg-[var(--color-nav-active)] font-bold text-[var(--color-on-nav-active)]'
                  : 'border border-[var(--color-border-control)] bg-[var(--color-surface)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]',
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
            <StateView status="loading" title="Memuat daftar bahan..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Daftar bahan gagal dimuat dari server."
              description={ingredientsError}
              actionLabel="Coba lagi"
              onAction={() => void loadIngredients()}
            />
          ) : ingredients.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada bahan baku atau sub-resep."
              description="Tambahkan bahan baku pertama atau sub-resep racikan untuk mulai mencatat stok dan menghitung HPP."
              actionLabel="Tambah bahan"
              onAction={openCreateModal}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4">
                <div className="min-w-[220px] flex-1">
                  <LabeledInput
                    id="ing-search"
                    label="Cari bahan atau SKU"
                    placeholder="Contoh: susu, kopi, SKU-001"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="ing-type-filter"
                    className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]"
                  >
                    Tipe bahan
                  </label>
                  <select
                    id="ing-type-filter"
                    value={typeFilter}
                    onChange={(event) => setTypeFilter(event.target.value as 'ALL' | IngredientType)}
                    className={SELECT_CLASS}
                  >
                    <option value="ALL">Semua tipe</option>
                    <option value="RAW">Bahan baku</option>
                    <option value="SUB_RECIPE">Sub-resep</option>
                  </select>
                </div>
              </div>

              {filteredIngredients.length === 0 ? (
                <StateView
                  status="empty"
                  title="Bahan sesuai filter tidak ditemukan."
                  description="Ubah kata kunci pencarian atau pilih tipe bahan lain."
                  actionLabel="Reset filter"
                  onAction={() => {
                    setSearchQuery('');
                    setTypeFilter('ALL');
                  }}
                />
              ) : (
                <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)]">
                  <table className="w-full min-w-[760px] border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                        <th className="px-4 py-3">Bahan</th>
                        <th className="px-4 py-3">Tipe</th>
                        <th className="px-4 py-3 text-right">Stok Saat Ini</th>
                        <th className="px-4 py-3 text-right">Stok Min.</th>
                        <th className="px-4 py-3 text-right">HPP Rata-rata (WAC)</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border-divider)]">
                      {filteredIngredients.map((item) => {
                        const isLow = item.isActive && item.currentStock <= item.minStock;
                        return (
                          <tr key={item.id} className="align-middle">
                            <td className="px-4 py-3">
                              <p className="font-semibold text-[var(--color-text-primary)]">
                                {item.name}
                              </p>
                              <p className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                                {item.sku} | Beli: 1 {item.purchaseUnit} = {formatQty(item.purchaseConversion)} {item.baseUnit}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-medium text-[var(--color-text-primary)]">
                                {item.ingredientType === 'SUB_RECIPE' ? 'Sub-resep' : 'Bahan baku'}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums">
                              {formatQty(item.currentStock)} {item.baseUnit}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-[var(--color-text-secondary)]">
                              {formatQty(item.minStock)} {item.baseUnit}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {formatWacPerUnit(item.wacCostMicros, item.baseUnit)}
                            </td>
                            <td className="px-4 py-3">
                              {!item.isActive ? (
                                <span className="inline-flex rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                                  Nonaktif
                                </span>
                              ) : isLow ? (
                                <span className="inline-flex items-center gap-1 rounded-[var(--radius-xs)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-warning-text)]">
                                  <WarningCircle size={14} weight="fill" aria-hidden="true" />
                                  <span>Menipis</span>
                                </span>
                              ) : (
                                <span className="inline-flex rounded-[var(--radius-xs)] bg-[var(--color-status-online-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]">
                                  Aman
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Button
                                variant="secondary"
                                onClick={() => openEditModal(item)}
                                aria-label={`Ubah ${item.name}`}
                              >
                                <PencilSimple size={16} weight="regular" aria-hidden="true" />
                                <span>Ubah</span>
                              </Button>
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
          className="max-w-2xl"
        >
          {loadingIngredients ? (
            <StateView status="loading" title="Memuat daftar bahan..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Daftar bahan gagal dimuat dari server."
              description={ingredientsError}
              actionLabel="Coba lagi"
              onAction={() => void loadIngredients()}
            />
          ) : activeIngredients.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada bahan aktif untuk stok masuk."
              description="Tambahkan bahan baku terlebih dahulu pada tab Daftar Bahan."
              actionLabel="Tambah bahan"
              onAction={openCreateModal}
            />
          ) : (
            <form
              onSubmit={handleStockInSubmit}
              noValidate
              className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6"
            >
              <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                Catat Stok Masuk
              </h2>
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                Sistem menghitung ulang harga rata-rata tertimbang (WAC) otomatis. Jika stok awal nol atau minus, WAC langsung mengikuti harga beli baru.
              </p>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="stockin-ingredient" className="text-[0.875rem] font-semibold">
                  Pilih bahan
                </label>
                <select
                  id="stockin-ingredient"
                  value={stockInIngredientId}
                  onChange={(event) => setStockInIngredientId(event.target.value)}
                  className={SELECT_CLASS}
                >
                  {activeIngredients.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.sku}) | Stok: {formatQty(item.currentStock)} {item.baseUnit}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="stockin-mode" className="text-[0.875rem] font-semibold">
                  Input jumlah berdasarkan
                </label>
                <select
                  id="stockin-mode"
                  value={stockInMode}
                  onChange={(event) => setStockInMode(event.target.value as 'purchase' | 'base')}
                  className={SELECT_CLASS}
                >
                  <option value="purchase">
                    Satuan pembelian ({selectedStockInIng?.purchaseUnit ?? 'unit'})
                  </option>
                  <option value="base">
                    Satuan dasar ({selectedStockInIng?.baseUnit ?? 'unit'})
                  </option>
                </select>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <LabeledInput
                  id="stockin-qty"
                  label={
                    stockInMode === 'purchase'
                      ? `Jumlah (${selectedStockInIng?.purchaseUnit ?? 'unit'})`
                      : `Jumlah (${selectedStockInIng?.baseUnit ?? 'unit'})`
                  }
                  type="number"
                  step="any"
                  min="0"
                  value={stockInQty}
                  onChange={(event) => setStockInQty(event.target.value)}
                />
                <LabeledInput
                  id="stockin-total-cost"
                  label="Total biaya pembelian (Rp)"
                  type="number"
                  step="1"
                  min="0"
                  value={stockInTotalCost}
                  onChange={(event) => setStockInTotalCost(event.target.value)}
                />
              </div>

              <LabeledInput
                id="stockin-note"
                label="Catatan (opsional)"
                placeholder="Nomor nota atau nama pemasok"
                value={stockInNote}
                onChange={(event) => setStockInNote(event.target.value)}
              />

              {selectedStockInIng && stockInBaseAdded > 0 ? (
                <div className="rounded-[var(--radius-sm)] border border-dashed border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] p-4 text-[0.875rem]">
                  <p className="font-semibold text-[var(--color-text-primary)]">
                    Ringkasan stok masuk
                  </p>
                  <dl className="mt-2 space-y-1 tabular-nums">
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">Masuk dalam satuan dasar</dt>
                      <dd className="font-semibold">
                        +{formatQty(stockInBaseAdded)} {selectedStockInIng.baseUnit}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">Estimasi harga beli per satuan</dt>
                      <dd className="font-semibold">
                        {formatWacPerUnit(stockInUnitMicros, selectedStockInIng.baseUnit)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[var(--color-text-secondary)]">Perkiraan stok sesudah masuk</dt>
                      <dd className="font-semibold">
                        {formatQty(selectedStockInIng.currentStock + stockInBaseAdded)}{' '}
                        {selectedStockInIng.baseUnit}
                      </dd>
                    </div>
                  </dl>
                </div>
              ) : null}

              <Button type="submit" variant="primary" disabled={savingStockIn}>
                <span>{savingStockIn ? 'Menyimpan...' : 'Simpan stok masuk'}</span>
              </Button>
            </form>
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
            <StateView status="loading" title="Memuat daftar sub-resep..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Daftar sub-resep gagal dimuat dari server."
              description={ingredientsError}
              actionLabel="Coba lagi"
              onAction={() => void loadIngredients()}
            />
          ) : subRecipes.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada bahan bertipe Sub-resep."
              description="Buat bahan baru dengan tipe Sub-resep (misalnya sirup gula atau espresso konsentrat) untuk menyusun formula dan mencatat produksi batch."
              actionLabel="Tambah bahan"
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
                className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6"
              >
                <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                  Formula Sub-Resep
                </h2>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="sr-select" className="text-[0.875rem] font-semibold">
                    Pilih sub-resep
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
                  <StateView status="loading" title="Memuat formula sub-resep..." />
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
                      label={`Hasil teoritis per 1 batch (${ingredientById.get(selectedSubRecipeId)?.baseUnit ?? 'unit'})`}
                      type="number"
                      step="any"
                      min="0"
                      value={formulaYield}
                      onChange={(event) => setFormulaYield(event.target.value)}
                    />

                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[0.875rem] font-semibold">Komponen bahan</p>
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
                          <span>Tambah baris</span>
                        </Button>
                      </div>

                      {formulaLines.length === 0 ? (
                        <StateView
                          status="empty"
                          title="Belum ada komponen bahan pada formula ini."
                          description="Tambahkan minimal satu bahan baku atau sub-resep lain."
                        />
                      ) : (
                        formulaLines.map((line, index) => (
                          <div key={line.key} className="flex flex-wrap items-end gap-2">
                            <div className="min-w-[180px] flex-1">
                              <label
                                htmlFor={`fl-ing-${line.key}`}
                                className="mb-1 block text-[0.8125rem] font-semibold"
                              >
                                Bahan #{index + 1}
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
                                <option value="">Pilih bahan...</option>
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
                                label="Takaran"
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
                              aria-label={`Hapus baris bahan ${index + 1}`}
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
                      <span>{savingFormula ? 'Menyimpan...' : 'Simpan formula sub-resep'}</span>
                    </Button>
                  </>
                )}
              </form>

              {/* Produksi Batch */}
              <form
                onSubmit={handleProduceBatch}
                noValidate
                className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6"
              >
                <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                  Produksi Batch
                </h2>
                <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                  Bahan mentah dipotong sesuai pengali batch. Isi hasil aktual jika volume menyusut karena penguapan agar biaya per unit tetap akurat.
                </p>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="batch-sr" className="text-[0.875rem] font-semibold">
                    Sub-resep yang diproduksi
                  </label>
                  <select
                    id="batch-sr"
                    value={batchSubRecipeId}
                    onChange={(event) => setBatchSubRecipeId(event.target.value)}
                    className={SELECT_CLASS}
                  >
                    {subRecipes.map((sr) => (
                      <option key={sr.id} value={sr.id}>
                        {sr.name} (stok: {formatQty(sr.currentStock)} {sr.baseUnit})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <LabeledInput
                    id="batch-mult"
                    label="Pengali batch"
                    type="number"
                    step="any"
                    min="0"
                    value={batchMultiplier}
                    onChange={(event) => setBatchMultiplier(event.target.value)}
                  />
                  <LabeledInput
                    id="batch-actual"
                    label={`Hasil aktual (${ingredientById.get(batchSubRecipeId)?.baseUnit ?? 'unit'}, opsional)`}
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Kosongkan jika sama teoritis"
                    value={batchActualYield}
                    onChange={(event) => setBatchActualYield(event.target.value)}
                  />
                </div>

                <LabeledInput
                  id="batch-note"
                  label="Catatan produksi (opsional)"
                  placeholder="Misal: penyusutan rebusan 8%"
                  value={batchNote}
                  onChange={(event) => setBatchNote(event.target.value)}
                />

                <Button type="submit" variant="primary" disabled={savingBatch}>
                  <span>{savingBatch ? 'Mencatat...' : 'Catat produksi batch'}</span>
                </Button>

                {lastBatch ? (
                  <div className="rounded-[var(--radius-sm)] border border-dashed border-[var(--color-accent-pay)] bg-[var(--color-status-online-bg)] p-4 text-[0.875rem]">
                    <p className="font-bold text-[var(--color-status-online-text)]">
                      Hasil produksi batch terakhir
                    </p>
                    <dl className="mt-2 space-y-1 tabular-nums">
                      <div className="flex justify-between gap-4">
                        <dt>Hasil teoritis</dt>
                        <dd className="font-semibold">
                          {formatQty(lastBatch.theoreticalYieldQty)}{' '}
                          {ingredientById.get(lastBatch.subRecipeId)?.baseUnit ?? ''}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Hasil aktual</dt>
                        <dd className="font-semibold">
                          {formatQty(lastBatch.actualYieldQty)}{' '}
                          {ingredientById.get(lastBatch.subRecipeId)?.baseUnit ?? ''}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Total biaya bahan</dt>
                        <dd className="font-semibold">{formatRupiah(lastBatch.totalCostRp)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Biaya per satuan batch ini</dt>
                        <dd className="font-semibold">
                          {formatWacPerUnit(
                            lastBatch.unitCostMicros,
                            ingredientById.get(lastBatch.subRecipeId)?.baseUnit ?? 'unit',
                          )}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt>Stok sesudah produksi</dt>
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
            <StateView status="loading" title="Memuat daftar bahan..." />
          ) : ingredientsError ? (
            <StateView
              status="error"
              title="Daftar bahan gagal dimuat dari server."
              description={ingredientsError}
              actionLabel="Coba lagi"
              onAction={() => void loadIngredients()}
            />
          ) : (
            <div className="grid gap-6 xl:grid-cols-2">
          <form
            onSubmit={handleOpnameSubmit}
            noValidate
            className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                  Stok Opname
                </h2>
                <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                  Masukkan hasil hitung fisik. Selisih tercatat otomatis ke kartu stok.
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
                <span>Tambah baris</span>
              </Button>
            </div>

            {activeIngredients.length === 0 ? (
              <StateView
                status="empty"
                title="Belum ada bahan aktif untuk opname."
                description="Tambahkan bahan di tab Daftar Bahan terlebih dahulu."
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
                            Bahan #{index + 1}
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
                            <option value="">Pilih bahan...</option>
                            {activeIngredients.map((ing) => (
                              <option key={ing.id} value={ing.id}>
                                {ing.name} (sistem: {formatQty(ing.currentStock)} {ing.baseUnit})
                              </option>
                            ))}
                          </select>
                        </div>
                        {opnameRows.length > 1 ? (
                          <Button
                            variant="danger"
                            aria-label={`Hapus baris opname ${index + 1}`}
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
                          label={`Stok fisik (${selected?.baseUnit ?? 'unit'})`}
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
                          label="Catatan (opsional)"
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
                          Selisih terhadap sistem ({formatQty(selected.currentStock)} {selected.baseUnit}):{' '}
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
                  <span>{savingOpname ? 'Menyimpan...' : 'Simpan stok opname'}</span>
                </Button>
              </div>
            )}
          </form>

          <form
            onSubmit={handleWasteSubmit}
            noValidate
            className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6"
          >
            <div>
              <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">
                Catat Waste / Bahan Terbuang
              </h2>
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                Catat bahan rusak, tumpah, atau kedaluwarsa agar selisih HPP terukur jelas.
              </p>
            </div>

            {activeIngredients.length === 0 ? (
              <StateView
                status="empty"
                title="Belum ada bahan aktif untuk pencatatan waste."
                description="Tambahkan bahan di tab Daftar Bahan terlebih dahulu."
              />
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="waste-ing" className="text-[0.875rem] font-semibold">
                    Pilih bahan
                  </label>
                  <select
                    id="waste-ing"
                    value={wasteIngredientId}
                    onChange={(event) => setWasteIngredientId(event.target.value)}
                    className={SELECT_CLASS}
                  >
                    {activeIngredients.map((ing) => (
                      <option key={ing.id} value={ing.id}>
                        {ing.name} (stok: {formatQty(ing.currentStock)} {ing.baseUnit})
                      </option>
                    ))}
                  </select>
                </div>

                <LabeledInput
                  id="waste-qty"
                  label={`Jumlah terbuang (${ingredientById.get(wasteIngredientId)?.baseUnit ?? 'unit'})`}
                  type="number"
                  step="any"
                  min="0"
                  value={wasteQty}
                  onChange={(event) => setWasteQty(event.target.value)}
                />

                <LabeledInput
                  id="waste-reason"
                  label="Alasan waste"
                  placeholder="Contoh: Susu basi, gelas tumpah"
                  value={wasteReason}
                  onChange={(event) => setWasteReason(event.target.value)}
                />

                <LabeledInput
                  id="waste-note"
                  label="Catatan tambahan (opsional)"
                  value={wasteNote}
                  onChange={(event) => setWasteNote(event.target.value)}
                />

                <Button type="submit" variant="danger" disabled={savingWaste}>
                  <span>{savingWaste ? 'Mencatat...' : 'Catat waste'}</span>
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
          <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4">
            <div className="min-w-[200px] flex-1">
              <label htmlFor="ledger-ing" className="mb-1.5 block text-[0.875rem] font-semibold">
                Filter bahan
              </label>
              <select
                id="ledger-ing"
                value={ledgerIngredientFilter}
                onChange={(event) => setLedgerIngredientFilter(event.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">Semua bahan</option>
                {ingredients.map((ing) => (
                  <option key={ing.id} value={ing.id}>
                    {ing.name} ({ing.sku})
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[180px]">
              <label htmlFor="ledger-type" className="mb-1.5 block text-[0.875rem] font-semibold">
                Jenis mutasi
              </label>
              <select
                id="ledger-type"
                value={ledgerTypeFilter}
                onChange={(event) =>
                  setLedgerTypeFilter(event.target.value as '' | StockMovementType)
                }
                className={SELECT_CLASS}
              >
                <option value="">Semua mutasi</option>
                {(Object.keys(MOVEMENT_LABELS) as StockMovementType[]).map((key) => (
                  <option key={key} value={key}>
                    {MOVEMENT_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>
            <Button variant="secondary" onClick={() => void loadLedger()}>
              Muat ulang
            </Button>
          </div>

          {loadingLedger ? (
            <StateView status="loading" title="Memuat kartu stok..." />
          ) : ledgerError ? (
            <StateView
              status="error"
              title="Kartu stok gagal dimuat."
              description={ledgerError}
              actionLabel="Coba lagi"
              onAction={() => void loadLedger()}
            />
          ) : ledgerMovements.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada mutasi stok tercatat."
              description="Catat stok masuk, produksi batch, opname, atau waste agar riwayat mutasi tampil di sini."
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)]">
              <table className="w-full min-w-[820px] border-collapse text-left text-[0.875rem]">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Waktu</th>
                    <th className="px-4 py-3">Bahan</th>
                    <th className="px-4 py-3">Mutasi</th>
                    <th className="px-4 py-3 text-right">Perubahan</th>
                    <th className="px-4 py-3 text-right">Saldo Akhir</th>
                    <th className="px-4 py-3 text-right">Nilai Biaya</th>
                    <th className="px-4 py-3">Catatan & Petugas</th>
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
                        <p>{mov.notes || 'Tidak ada catatan'}</p>
                        {mov.userName ? <p>Oleh: {mov.userName}</p> : null}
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
        title={formState.id ? 'Ubah Data Bahan' : 'Tambah Bahan Baru'}
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Batal
            </Button>
            <Button
              type="submit"
              form="ingredient-form"
              variant="primary"
              disabled={savingIngredient}
            >
              <span>{savingIngredient ? 'Menyimpan...' : 'Simpan bahan'}</span>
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
              label="Nama bahan"
              placeholder="Misal: Susu Full Cream"
              value={formState.name}
              onChange={(event) => setFormState((prev) => ({ ...prev, name: event.target.value }))}
            />
            <LabeledInput
              id="ing-form-sku"
              label="SKU"
              placeholder="Misal: ING-SUSU-01"
              value={formState.sku}
              onChange={(event) => setFormState((prev) => ({ ...prev, sku: event.target.value }))}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="ing-form-type" className="text-[0.875rem] font-semibold">
              Tipe bahan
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
              <option value="RAW">Bahan mentah</option>
              <option value="SUB_RECIPE">Sub-resep racikan</option>
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <LabeledInput
              id="ing-form-base-unit"
              label="Satuan dasar"
              placeholder="ml, gram, pcs"
              value={formState.baseUnit}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, baseUnit: event.target.value }))
              }
            />
            <LabeledInput
              id="ing-form-purchase-unit"
              label="Satuan beli"
              placeholder="liter, kg, pack"
              value={formState.purchaseUnit}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, purchaseUnit: event.target.value }))
              }
            />
            <LabeledInput
              id="ing-form-conversion"
              label="Isi per satuan beli"
              type="number"
              step="any"
              min="0"
              value={formState.purchaseConversion}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, purchaseConversion: event.target.value }))
              }
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <LabeledInput
              id="ing-form-min-stock"
              label="Stok minimum peringatan"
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
                label="Hasil teoritis per batch"
                type="number"
                step="any"
                min="0"
                placeholder="Misal: 1000"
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
              className="h-5 w-5 accent-[var(--color-nav-active)]"
            />
            <span className="text-[0.875rem] font-medium">Aktif digunakan di resep dan stok</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}
