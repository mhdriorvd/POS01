import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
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
  catalogApi,
  formatPct,
  inventoryApi,
  type CatalogProductDto,
  type CategoryDto,
  type DeliveryChannelDto,
  type IngredientDto,
  type SaveProductPayload,
} from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import type {
  DeliveryChannelCode,
  ProductType,
  RecipeRuleType,
  Station,
} from '../../../shared/types';

type MenuTab = 'products' | 'categories';

const SELECT_CLASS =
  'min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 py-2 text-[0.9375rem] text-[var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-60';

const STATION_LABELS: Record<Station, string> = {
  BAR: 'Bar',
  KITCHEN: 'Dapur',
  NONE: 'Tanpa stasiun',
};

const RULE_TYPE_LABELS: Record<RecipeRuleType, string> = {
  ADD: 'Tambah bahan',
  REPLACE: 'Ganti bahan',
  REMOVE: 'Hapus bahan',
  SCALE: 'Skala takaran',
};

const MENU_TABS: { id: MenuTab; label: string }[] = [
  { id: 'products', label: 'Daftar Menu & Resep' },
  { id: 'categories', label: 'Kategori Menu' },
];

function formatIngredientOption(ing: IngredientDto): string {
  return `${ing.name} (${ing.baseUnit})${ing.isActive ? '' : ' (Nonaktif)'}`;
}

interface RecipeLineDraft {
  key: string;
  ingredientId: string;
  qty: string;
  roleTag: string;
}

interface VariantRuleDraft {
  key: string;
  ruleType: RecipeRuleType;
  targetRoleTag: string;
  targetIngredientId: string;
  replacementIngredientId: string;
  qty: string;
  scaleFactor: string;
}

interface VariantOptionDraft {
  key: string;
  id?: string;
  name: string;
  priceDeltaRp: string;
  isDefault: boolean;
  isActive: boolean;
  rules: VariantRuleDraft[];
}

interface VariantGroupDraft {
  key: string;
  id?: string;
  name: string;
  isRequired: boolean;
  isMultiSelect: boolean;
  variants: VariantOptionDraft[];
}

interface ComboItemDraft {
  key: string;
  productId: string;
  qty: string;
  allowVariantSelection: boolean;
}

interface ProductFormState {
  id: string | null;
  name: string;
  sku: string;
  barcode: string;
  categoryId: string;
  description: string;
  imageUrl: string;
  productType: ProductType;
  station: Station;
  priceRp: string;
  isActive: boolean;
  baseRecipe: RecipeLineDraft[];
  variantGroups: VariantGroupDraft[];
  comboItems: ComboItemDraft[];
  channelOverrides: Partial<Record<DeliveryChannelCode, string>>;
}

function emptyProductForm(): ProductFormState {
  return {
    id: null,
    name: '',
    sku: '',
    barcode: '',
    categoryId: '',
    description: '',
    imageUrl: '',
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: '',
    isActive: true,
    baseRecipe: [],
    variantGroups: [],
    comboItems: [],
    channelOverrides: {},
  };
}

function productToForm(product: CatalogProductDto): ProductFormState {
  const channelOverrides: Partial<Record<DeliveryChannelCode, string>> = {};
  for (const ov of product.channelPriceOverrides) {
    channelOverrides[ov.channelCode] = String(ov.overridePriceRp);
  }
  return {
    id: product.id,
    name: product.name,
    sku: product.sku,
    barcode: product.barcode ?? '',
    categoryId: product.categoryId ?? '',
    description: product.description,
    imageUrl: product.imageUrl ?? '',
    productType: product.productType,
    station: product.station,
    priceRp: String(product.priceRp),
    isActive: product.isActive,
    baseRecipe: product.baseRecipe.map((line, i) => ({
      key: `br-${line.ingredientId}-${i}`,
      ingredientId: line.ingredientId,
      qty: String(line.qty),
      roleTag: line.roleTag ?? '',
    })),
    variantGroups: product.variantGroups.map((group, gi) => ({
      key: `vg-${group.id}-${gi}`,
      id: group.id,
      name: group.name,
      isRequired: group.isRequired,
      isMultiSelect: group.isMultiSelect,
      variants: group.variants.map((variant, vi) => ({
        key: `vo-${variant.id}-${vi}`,
        id: variant.id,
        name: variant.name,
        priceDeltaRp: String(variant.priceDeltaRp),
        isDefault: variant.isDefault,
        isActive: variant.isActive,
        rules: variant.rules.map((rule, ri) => ({
          key: `vr-${rule.id}-${ri}`,
          ruleType: rule.ruleType,
          targetRoleTag: rule.targetRoleTag ?? '',
          targetIngredientId: rule.targetIngredientId ?? '',
          replacementIngredientId: rule.replacementIngredientId ?? '',
          qty: rule.qty !== null && rule.qty !== undefined ? String(rule.qty) : '',
          scaleFactor:
            rule.scaleFactor !== null && rule.scaleFactor !== undefined
              ? String(rule.scaleFactor)
              : '',
        })),
      })),
    })),
    comboItems: product.comboItems.map((item, ci) => ({
      key: `ci-${item.productId}-${ci}`,
      productId: item.productId,
      qty: String(item.qty),
      allowVariantSelection: item.allowVariantSelection,
    })),
    channelOverrides,
  };
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function MenuRecipePage() {
  const [activeTab, setActiveTab] = useState<MenuTab>('products');
  const tabRefs = useRef<Partial<Record<MenuTab, HTMLButtonElement | null>>>({});
  const [categories, setCategories] = useState<CategoryDto[]>([]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % MENU_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + MENU_TABS.length) % MENU_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = MENU_TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const targetTab = MENU_TABS[nextIndex];
    setActiveTab(targetTab.id);
    tabRefs.current[targetTab.id]?.focus();
  }
  const [products, setProducts] = useState<CatalogProductDto[]>([]);
  const [deliveryChannels, setDeliveryChannels] = useState<DeliveryChannelDto[]>([]);
  const [ingredients, setIngredients] = useState<IngredientDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ProductType>('ALL');

  // Category modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catForm, setCatForm] = useState<{
    id: string | null;
    name: string;
    sortOrder: string;
    isActive: boolean;
  }>({ id: null, name: '', sortOrder: '0', isActive: true });
  const [catError, setCatError] = useState('');
  const [savingCat, setSavingCat] = useState(false);
  const [deleteCatTarget, setDeleteCatTarget] = useState<CategoryDto | null>(null);
  const [deletingCat, setDeletingCat] = useState(false);

  // Product modal
  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [prodForm, setProdForm] = useState<ProductFormState>(emptyProductForm);
  const [prodError, setProdError] = useState('');
  const [savingProd, setSavingProd] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Menu & Resep | POS01';
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [catalogRes, ingRes] = await Promise.all([
        catalogApi.getCatalog(true),
        inventoryApi.listIngredients({ includeInactive: true }),
      ]);
      const sortedIngredients = [...ingRes.ingredients].sort((a, b) => {
        if (a.isActive !== b.isActive) {
          return a.isActive ? -1 : 1;
        }
        return a.name.localeCompare(b.name, 'id-ID');
      });
      setCategories(catalogRes.categories);
      setProducts(catalogRes.products);
      setDeliveryChannels(catalogRes.deliveryChannels);
      setIngredients(sortedIngredients);
    } catch (err) {
      setError(getErrorMessage(err, 'Katalog menu gagal dimuat dari server.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, CategoryDto>();
    for (const cat of categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categories]);

  const ingredientMap = useMemo(() => {
    const map = new Map<string, IngredientDto>();
    for (const ing of ingredients) {
      map.set(ing.id, ing);
    }
    return map;
  }, [ingredients]);

  const productMap = useMemo(() => {
    const map = new Map<string, CatalogProductDto>();
    for (const prod of products) {
      map.set(prod.id, prod);
    }
    return map;
  }, [products]);

  const regularProducts = useMemo(
    () => products.filter((p) => p.productType === 'REGULAR'),
    [products],
  );

  const activeDeliveryChannels = useMemo(
    () => deliveryChannels.filter((ch) => ch.isActive),
    [deliveryChannels],
  );

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'ALL' && (p.categoryId ?? 'NONE') !== categoryFilter) {
        return false;
      }
      if (typeFilter !== 'ALL' && p.productType !== typeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, categoryFilter, typeFilter]);

  // Live estimated HPP preview inside product modal
  const livePreviewCogsRp = useMemo(() => {
    if (prodForm.productType === 'REGULAR') {
      let totalMicros = 0;
      for (const line of prodForm.baseRecipe) {
        const ing = ingredientMap.get(line.ingredientId);
        const qty = Number(line.qty);
        if (ing && Number.isFinite(qty) && qty > 0) {
          totalMicros += ing.wacCostMicros * qty;
        }
      }
      return Math.round(totalMicros / 1000);
    }
    let total = 0;
    for (const item of prodForm.comboItems) {
      const comp = productMap.get(item.productId);
      const qty = Number(item.qty);
      if (comp && Number.isFinite(qty) && qty > 0) {
        total += comp.estimatedCogsRp * qty;
      }
    }
    return Math.round(total);
  }, [prodForm.productType, prodForm.baseRecipe, prodForm.comboItems, ingredientMap, productMap]);

  const formPriceNum = Number(prodForm.priceRp);
  const liveNormalMarginPct =
    Number.isFinite(formPriceNum) && formPriceNum > 0
      ? ((formPriceNum - livePreviewCogsRp) / formPriceNum) * 100
      : 0;

  // Category CRUD
  function openCreateCategory() {
    setCatForm({ id: null, name: '', sortOrder: String(categories.length), isActive: true });
    setCatError('');
    setCatModalOpen(true);
  }

  function openEditCategory(cat: CategoryDto) {
    setCatForm({
      id: cat.id,
      name: cat.name,
      sortOrder: String(cat.sortOrder),
      isActive: cat.isActive,
    });
    setCatError('');
    setCatModalOpen(true);
  }

  async function handleSaveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCatError('');
    const name = catForm.name.trim();
    const sortOrder = Number(catForm.sortOrder || '0');
    if (!name) return setCatError('Nama kategori wajib diisi.');
    if (!Number.isInteger(sortOrder)) return setCatError('Urutan kategori harus bilangan bulat.');

    setSavingCat(true);
    try {
      if (catForm.id) {
        await catalogApi.updateCategory(catForm.id, {
          name,
          sortOrder,
          isActive: catForm.isActive,
        });
        setBanner({ kind: 'success', text: `Kategori "${name}" berhasil diperbarui.` });
      } else {
        await catalogApi.createCategory({ name, sortOrder, isActive: catForm.isActive });
        setBanner({ kind: 'success', text: `Kategori "${name}" berhasil ditambahkan.` });
      }
      setCatModalOpen(false);
      await loadAll();
    } catch (err) {
      setCatError(getErrorMessage(err, 'Gagal menyimpan kategori.'));
    } finally {
      setSavingCat(false);
    }
  }

  async function handleConfirmDeleteCategory() {
    if (!deleteCatTarget) return;
    setDeletingCat(true);
    setBanner(null);
    try {
      await catalogApi.deleteCategory(deleteCatTarget.id);
      setBanner({
        kind: 'success',
        text: `Kategori "${deleteCatTarget.name}" berhasil dihapus.`,
      });
      setDeleteCatTarget(null);
      await loadAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, 'Kategori gagal dihapus. Pastikan tidak sedang dipakai.'),
      });
      setDeleteCatTarget(null);
    } finally {
      setDeletingCat(false);
    }
  }

  // Product CRUD
  function openCreateProduct() {
    setProdForm(emptyProductForm());
    setProdError('');
    setProdModalOpen(true);
  }

  function openEditProduct(product: CatalogProductDto) {
    setProdForm(productToForm(product));
    setProdError('');
    setProdModalOpen(true);
  }

  async function handleSaveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProdError('');

    const name = prodForm.name.trim();
    const priceRp = Number(prodForm.priceRp);
    if (!name) return setProdError('Nama menu wajib diisi.');
    if (!Number.isInteger(priceRp) || priceRp < 0) {
      return setProdError('Harga jual harus berupa bilangan bulat Rupiah non-negatif.');
    }

    const baseRecipe: SaveProductPayload['baseRecipe'] = [];
    if (prodForm.productType === 'REGULAR') {
      for (const line of prodForm.baseRecipe) {
        if (!line.ingredientId) {
          return setProdError('Semua baris resep dasar wajib memilih bahan.');
        }
        const qty = Number(line.qty);
        if (!Number.isFinite(qty) || qty <= 0) {
          return setProdError('Takaran bahan resep dasar harus lebih besar dari 0.');
        }
        baseRecipe.push({
          ingredientId: line.ingredientId,
          qty,
          roleTag: line.roleTag.trim() || null,
        });
      }
    }

    const comboItems: SaveProductPayload['comboItems'] = [];
    if (prodForm.productType === 'COMBO') {
      if (prodForm.comboItems.length === 0) {
        return setProdError('Paket combo minimal memiliki satu komponen produk reguler.');
      }
      for (let i = 0; i < prodForm.comboItems.length; i++) {
        const item = prodForm.comboItems[i];
        if (!item.productId) {
          return setProdError('Semua komponen paket wajib memilih produk.');
        }
        const qty = Number(item.qty);
        if (!Number.isInteger(qty) || qty <= 0) {
          return setProdError('Jumlah komponen paket harus berupa bilangan bulat lebih dari 0.');
        }
        comboItems.push({
          productId: item.productId,
          qty,
          allowVariantSelection: item.allowVariantSelection,
          sortOrder: i,
        });
      }
    }

    const variantGroups: SaveProductPayload['variantGroups'] = [];
    for (let gi = 0; gi < prodForm.variantGroups.length; gi++) {
      const group = prodForm.variantGroups[gi];
      if (!group.name.trim()) {
        return setProdError(`Nama grup varian #${gi + 1} wajib diisi.`);
      }
      if (group.variants.length === 0) {
        return setProdError(`Grup varian "${group.name}" minimal memiliki satu opsi.`);
      }
      const variants = [];
      for (let vi = 0; vi < group.variants.length; vi++) {
        const v = group.variants[vi];
        if (!v.name.trim()) {
          return setProdError(`Nama opsi varian pada grup "${group.name}" wajib diisi.`);
        }
        const delta = Number(v.priceDeltaRp || '0');
        if (!Number.isInteger(delta)) {
          return setProdError(`Selisih harga opsi "${v.name}" harus bilangan bulat Rupiah.`);
        }
        const rules = [];
        for (const r of v.rules) {
          const roleTag = r.targetRoleTag.trim() || null;
          const targetIng = r.targetIngredientId.trim() || null;
          const replIng = r.replacementIngredientId.trim() || null;
          const qty = r.qty.trim() ? Number(r.qty) : null;
          const scaleFactor = r.scaleFactor.trim() ? Number(r.scaleFactor) : null;

          if (r.ruleType === 'ADD') {
            if (!targetIng) {
              return setProdError(`Aturan Tambah bahan pada "${v.name}" wajib memilih bahan tambahan.`);
            }
            if (qty === null || !Number.isFinite(qty) || qty <= 0) {
              return setProdError(`Aturan Tambah bahan pada "${v.name}" wajib mengisi takaran lebih dari 0.`);
            }
            rules.push({
              ruleType: r.ruleType,
              targetIngredientId: targetIng,
              qty,
            });
          } else if (r.ruleType === 'REPLACE') {
            if (!roleTag && !targetIng) {
              return setProdError(
                `Aturan Ganti bahan pada "${v.name}" wajib mengisi tag peran atau bahan target.`,
              );
            }
            if (!replIng) {
              return setProdError(`Aturan Ganti bahan pada "${v.name}" wajib memilih bahan pengganti.`);
            }
            rules.push({
              ruleType: r.ruleType,
              targetRoleTag: roleTag,
              targetIngredientId: targetIng,
              replacementIngredientId: replIng,
              qty: qty && qty > 0 ? qty : null,
            });
          } else if (r.ruleType === 'REMOVE') {
            if (!roleTag && !targetIng) {
              return setProdError(
                `Aturan Hapus bahan pada "${v.name}" wajib mengisi tag peran atau bahan target.`,
              );
            }
            rules.push({
              ruleType: r.ruleType,
              targetRoleTag: roleTag,
              targetIngredientId: targetIng,
            });
          } else if (r.ruleType === 'SCALE') {
            if (!roleTag && !targetIng) {
              return setProdError(
                `Aturan Skala takaran pada "${v.name}" wajib mengisi tag peran atau bahan target.`,
              );
            }
            if (scaleFactor === null || !Number.isFinite(scaleFactor) || scaleFactor <= 0) {
              return setProdError(`Aturan Skala takaran pada "${v.name}" wajib mengisi faktor skala lebih dari 0.`);
            }
            rules.push({
              ruleType: r.ruleType,
              targetRoleTag: roleTag,
              targetIngredientId: targetIng,
              scaleFactor,
            });
          }
        }
        variants.push({
          id: v.id,
          name: v.name.trim(),
          priceDeltaRp: delta,
          isDefault: v.isDefault,
          sortOrder: vi,
          isActive: v.isActive,
          rules,
        });
      }
      variantGroups.push({
        id: group.id,
        name: group.name.trim(),
        isRequired: group.isRequired,
        isMultiSelect: group.isMultiSelect,
        sortOrder: gi,
        variants,
      });
    }

    // Always send full active override array for channelPrices
    const channelPrices: { channelCode: DeliveryChannelCode; overridePriceRp: number }[] = [];
    for (const ch of deliveryChannels) {
      const raw = prodForm.channelOverrides[ch.channelCode]?.trim() ?? '';
      if (!raw) continue;
      const num = Number(raw);
      if (!Number.isInteger(num) || num < 0) {
        return setProdError(`Harga khusus ${ch.displayName} harus bilangan bulat non-negatif.`);
      }
      channelPrices.push({ channelCode: ch.channelCode, overridePriceRp: num });
    }

    const payload: SaveProductPayload = {
      categoryId: prodForm.categoryId || null,
      sku: prodForm.sku.trim() || undefined,
      barcode: prodForm.barcode.trim() || null,
      name,
      description: prodForm.description.trim(),
      imageUrl: prodForm.imageUrl.trim() || null,
      productType: prodForm.productType,
      station: prodForm.station,
      priceRp,
      isActive: prodForm.isActive,
      baseRecipe: prodForm.productType === 'REGULAR' ? baseRecipe : [],
      variantGroups: prodForm.productType === 'REGULAR' ? variantGroups : [],
      comboItems: prodForm.productType === 'COMBO' ? comboItems : [],
      channelPrices,
    };

    setSavingProd(true);
    try {
      if (prodForm.id) {
        await catalogApi.updateProduct(prodForm.id, payload);
        setBanner({ kind: 'success', text: `Menu "${name}" berhasil diperbarui.` });
      } else {
        await catalogApi.createProduct(payload);
        setBanner({ kind: 'success', text: `Menu "${name}" berhasil ditambahkan.` });
      }
      setProdModalOpen(false);
      await loadAll();
    } catch (err) {
      setProdError(getErrorMessage(err, 'Gagal menyimpan menu.'));
    } finally {
      setSavingProd(false);
    }
  }

  async function handleToggleOverride(product: CatalogProductDto) {
    setTogglingId(product.id);
    setBanner(null);
    try {
      const next = !product.manualAvailableOverride;
      await catalogApi.setManualOverride(product.id, next);
      setBanner({
        kind: 'success',
        text: next
          ? `Override tersedia diaktifkan untuk "${product.name}".`
          : `Override tersedia dinonaktifkan untuk "${product.name}".`,
      });
      await loadAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, 'Gagal mengubah status override ketersediaan.'),
      });
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Menu & Resep
          </h1>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Atur kategori, menu reguler, paket combo, resep bahan baku, aturan varian, harga ojol, serta pantau HPP dan margin bersih.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={openCreateCategory}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Tambah kategori</span>
          </Button>
          <Button variant="primary" onClick={openCreateProduct}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Tambah menu</span>
          </Button>
        </div>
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

      <div role="tablist" aria-label="Bagian katalog" className="flex flex-wrap gap-2">
        {MENU_TABS.map((tab, index) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`menu-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`menu-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              onClick={() => setActiveTab(tab.id)}
              className={[
                'pressable min-h-[48px] rounded-[var(--radius-md)] px-4 text-[0.875rem]',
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

      {loading ? (
        <StateView status="loading" title="Memuat katalog menu dan resep..." />
      ) : error ? (
        <StateView
          status="error"
          title="Katalog menu gagal dimuat dari server."
          description={error}
          actionLabel="Coba lagi"
          onAction={() => void loadAll()}
        />
      ) : activeTab === 'products' ? (
        <section
          id="menu-panel-products"
          role="tabpanel"
          aria-labelledby="menu-tab-products"
          tabIndex={0}
          className="space-y-4"
        >
          {products.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada menu aktif."
              description="Tambahkan menu reguler atau paket combo pertama beserta resepnya untuk mulai menghitung HPP dan ketersediaan stok."
              actionLabel="Tambah menu"
              onAction={openCreateProduct}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-4">
                <div className="min-w-[220px] flex-1">
                  <LabeledInput
                    id="menu-search"
                    label="Cari menu, SKU, atau barcode"
                    placeholder="Contoh: Kopi Susu, MNU-001"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </div>
                <div className="min-w-[180px]">
                  <label htmlFor="menu-cat-filter" className="mb-1.5 block text-[0.875rem] font-semibold">
                    Kategori
                  </label>
                  <select
                    id="menu-cat-filter"
                    value={categoryFilter}
                    onChange={(event) => setCategoryFilter(event.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="ALL">Semua kategori</option>
                    <option value="NONE">Tanpa kategori</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-[150px]">
                  <label htmlFor="menu-type-filter" className="mb-1.5 block text-[0.875rem] font-semibold">
                    Tipe menu
                  </label>
                  <select
                    id="menu-type-filter"
                    value={typeFilter}
                    onChange={(event) => setTypeFilter(event.target.value as 'ALL' | ProductType)}
                    className={SELECT_CLASS}
                  >
                    <option value="ALL">Semua tipe</option>
                    <option value="REGULAR">Reguler</option>
                    <option value="COMBO">Paket</option>
                  </select>
                </div>
              </div>

              {filteredProducts.length === 0 ? (
                <StateView
                  status="empty"
                  title="Menu sesuai filter tidak ditemukan."
                  description="Ubah pencarian atau reset filter kategori dan tipe menu."
                  actionLabel="Reset filter"
                  onAction={() => {
                    setSearchQuery('');
                    setCategoryFilter('ALL');
                    setTypeFilter('ALL');
                  }}
                />
              ) : (
                <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)]">
                  <table className="w-full min-w-[920px] border-collapse text-left text-[0.875rem]">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                        <th className="px-4 py-3">Menu</th>
                        <th className="px-4 py-3">Ketersediaan</th>
                        <th className="px-4 py-3 text-right">Harga Jual</th>
                        <th className="px-4 py-3 text-right">HPP Estimasi</th>
                        <th className="px-4 py-3 text-right">Margin Normal</th>
                        <th className="px-4 py-3">Margin Bersih Ojol</th>
                        <th className="px-4 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border-divider)]">
                      {filteredProducts.map((product) => {
                        const catName = product.categoryId
                          ? categoryMap.get(product.categoryId)?.name ?? 'Tanpa kategori'
                          : 'Tanpa kategori';
                        return (
                          <tr key={product.id} className="align-top">
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[var(--color-text-primary)]">
                                  {product.name}
                                </span>
                                {product.productType === 'COMBO' ? (
                                  <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-[0.8125rem] font-semibold">
                                    Paket
                                  </span>
                                ) : null}
                              </div>
                              <p className="mt-0.5 font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                                {product.sku} | {catName} | {STATION_LABELS[product.station]}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-col items-start gap-1">
                                {!product.isActive ? (
                                  <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                                    Nonaktif
                                  </span>
                                ) : product.isAvailable ? (
                                  <span className="rounded-[var(--radius-xs)] bg-[var(--color-status-online-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]">
                                    Tersedia
                                  </span>
                                ) : (
                                  <span className="rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-[0.8125rem] font-bold text-white">
                                    Habis
                                  </span>
                                )}
                                {product.manualAvailableOverride ? (
                                  <span className="rounded-[var(--radius-xs)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-warning-text)]">
                                    Override aktif
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums">
                              {formatRupiah(product.priceRp)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-[var(--color-text-secondary)]">
                              {formatRupiah(product.estimatedCogsRp)}
                            </td>
                            <td
                              className={[
                                'px-4 py-3 text-right font-semibold tabular-nums',
                                product.normalMarginPct < 0
                                  ? 'text-[var(--color-destructive-text)]'
                                  : 'text-[var(--color-text-primary)]',
                              ].join(' ')}
                            >
                              {formatPct(product.normalMarginPct)}
                            </td>
                            <td className="px-4 py-3 text-[0.8125rem] tabular-nums">
                              {activeDeliveryChannels.length === 0 ? (
                                <span className="text-[var(--color-text-secondary)]">
                                  Tidak ada channel aktif
                                </span>
                              ) : (
                                <div className="space-y-0.5">
                                  {activeDeliveryChannels.map((ch) => {
                                    const net = product.ojolNetMarginPct[ch.channelCode];
                                    const price = product.channelPrices[ch.channelCode];
                                    return (
                                      <p key={ch.channelCode}>
                                        <span className="font-semibold">{ch.displayName}:</span>{' '}
                                        {price !== undefined ? formatRupiah(price) : 'Belum diatur'}{' '}
                                        {net !== undefined ? (
                                          <span
                                            className={
                                              net < 0
                                                ? 'font-semibold text-[var(--color-destructive-text)]'
                                                : 'text-[var(--color-text-secondary)]'
                                            }
                                          >
                                            ({formatPct(net)})
                                          </span>
                                        ) : null}
                                      </p>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap justify-end gap-2">
                                <Button
                                  variant={product.manualAvailableOverride ? 'primary' : 'secondary'}
                                  disabled={togglingId === product.id}
                                  aria-pressed={product.manualAvailableOverride}
                                  onClick={() => void handleToggleOverride(product)}
                                >
                                  <span>
                                    {product.manualAvailableOverride
                                      ? 'Matikan override'
                                      : 'Override tersedia'}
                                  </span>
                                </Button>
                                <Button
                                  variant="secondary"
                                  aria-label={`Ubah ${product.name}`}
                                  onClick={() => openEditProduct(product)}
                                >
                                  <PencilSimple size={16} weight="regular" aria-hidden="true" />
                                  <span>Ubah</span>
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
      ) : (
        <section
          id="menu-panel-categories"
          role="tabpanel"
          aria-labelledby="menu-tab-categories"
          tabIndex={0}
          className="space-y-4"
        >
          {categories.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada kategori menu."
              description="Tambahkan kategori seperti Kopi, Non-Kopi, Makanan, atau Paket Hemat."
              actionLabel="Tambah kategori"
              onAction={openCreateCategory}
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)]">
              <table className="w-full min-w-[540px] border-collapse text-left text-[0.875rem]">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Nama Kategori</th>
                    <th className="px-4 py-3 text-right">Urutan</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {categories.map((cat) => (
                    <tr key={cat.id}>
                      <td className="px-4 py-3 font-semibold">{cat.name}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{cat.sortOrder}</td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            cat.isActive
                              ? 'rounded-[var(--radius-xs)] bg-[var(--color-status-online-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]'
                              : 'rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]'
                          }
                        >
                          {cat.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" onClick={() => openEditCategory(cat)}>
                            <PencilSimple size={16} weight="regular" aria-hidden="true" />
                            <span>Ubah</span>
                          </Button>
                          <Button
                            variant="danger"
                            aria-label={`Hapus kategori ${cat.name}`}
                            onClick={() => setDeleteCatTarget(cat)}
                          >
                            <Trash size={16} weight="regular" aria-hidden="true" />
                            <span>Hapus</span>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Modal Category */}
      <Modal
        open={catModalOpen}
        title={catForm.id ? 'Ubah Kategori' : 'Tambah Kategori'}
        onClose={() => setCatModalOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCatModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" form="category-form" variant="primary" disabled={savingCat}>
              <span>{savingCat ? 'Menyimpan...' : 'Simpan kategori'}</span>
            </Button>
          </>
        }
      >
        <form id="category-form" onSubmit={handleSaveCategory} noValidate className="space-y-4">
          {catError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{catError}</span>
            </div>
          ) : null}
          <LabeledInput
            id="cat-name"
            label="Nama kategori"
            value={catForm.name}
            onChange={(event) => setCatForm((prev) => ({ ...prev, name: event.target.value }))}
          />
          <LabeledInput
            id="cat-order"
            label="Urutan tampilan"
            type="number"
            step="1"
            value={catForm.sortOrder}
            onChange={(event) =>
              setCatForm((prev) => ({ ...prev, sortOrder: event.target.value }))
            }
          />
          <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
            <input
              type="checkbox"
              checked={catForm.isActive}
              onChange={(event) =>
                setCatForm((prev) => ({ ...prev, isActive: event.target.checked }))
              }
              className="h-5 w-5 accent-[var(--color-nav-active)]"
            />
            <span className="text-[0.875rem] font-medium">Aktif di katalog kasir dan QR</span>
          </label>
        </form>
      </Modal>

      {/* Modal Confirm Delete Category */}
      <Modal
        open={Boolean(deleteCatTarget)}
        title="Hapus kategori?"
        onClose={() => setDeleteCatTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteCatTarget(null)}>
              Batal
            </Button>
            <Button
              variant="danger"
              disabled={deletingCat}
              onClick={() => void handleConfirmDeleteCategory()}
            >
              <span>{deletingCat ? 'Menghapus...' : 'Ya, hapus kategori'}</span>
            </Button>
          </>
        }
      >
        <p className="text-[0.875rem] text-[var(--color-text-primary)]">
          Kategori <strong>{deleteCatTarget?.name}</strong> akan dihapus permanen.
        </p>
      </Modal>

      {/* Modal Product / Recipe / Variants / Combo / Channel Prices */}
      <Modal
        open={prodModalOpen}
        title={prodForm.id ? 'Ubah Menu & Resep' : 'Tambah Menu Baru'}
        onClose={() => setProdModalOpen(false)}
        maxWidthClass="max-w-4xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setProdModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" form="product-form" variant="primary" disabled={savingProd}>
              <span>{savingProd ? 'Menyimpan...' : 'Simpan menu'}</span>
            </Button>
          </>
        }
      >
        <form id="product-form" onSubmit={handleSaveProduct} noValidate className="space-y-6">
          {prodError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{prodError}</span>
            </div>
          ) : null}

          {/* Basic Info */}
          <div className="space-y-4">
            <h3 className="text-[1rem] font-bold">Informasi Dasar</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <LabeledInput
                id="prod-name"
                label="Nama menu"
                value={prodForm.name}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, name: event.target.value }))
                }
              />
              <LabeledInput
                id="prod-price"
                label="Harga jual dasar (Rp)"
                type="number"
                step="1"
                min="0"
                value={prodForm.priceRp}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, priceRp: event.target.value }))
                }
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="prod-cat" className="text-[0.875rem] font-semibold">
                  Kategori
                </label>
                <select
                  id="prod-cat"
                  value={prodForm.categoryId}
                  onChange={(event) =>
                    setProdForm((prev) => ({ ...prev, categoryId: event.target.value }))
                  }
                  className={SELECT_CLASS}
                >
                  <option value="">Tanpa kategori</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="prod-type" className="text-[0.875rem] font-semibold">
                  Tipe menu
                </label>
                <select
                  id="prod-type"
                  value={prodForm.productType}
                  onChange={(event) =>
                    setProdForm((prev) => ({
                      ...prev,
                      productType: event.target.value as ProductType,
                    }))
                  }
                  className={SELECT_CLASS}
                >
                  <option value="REGULAR">Reguler</option>
                  <option value="COMBO">Paket</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="prod-station" className="text-[0.875rem] font-semibold">
                  Stasiun KDS
                </label>
                <select
                  id="prod-station"
                  value={prodForm.station}
                  onChange={(event) =>
                    setProdForm((prev) => ({
                      ...prev,
                      station: event.target.value as Station,
                    }))
                  }
                  className={SELECT_CLASS}
                >
                  <option value="BAR">Bar</option>
                  <option value="KITCHEN">Dapur</option>
                  <option value="NONE">Tanpa stasiun</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <LabeledInput
                id="prod-sku"
                label="SKU (opsional saat tambah)"
                value={prodForm.sku}
                onChange={(event) => setProdForm((prev) => ({ ...prev, sku: event.target.value }))}
              />
              <LabeledInput
                id="prod-barcode"
                label="Barcode (opsional)"
                value={prodForm.barcode}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, barcode: event.target.value }))
                }
              />
              <LabeledInput
                id="prod-image"
                label="URL foto (opsional)"
                placeholder="https://..."
                value={prodForm.imageUrl}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, imageUrl: event.target.value }))
                }
              />
            </div>

            <LabeledInput
              id="prod-desc"
              label="Deskripsi singkat (opsional)"
              value={prodForm.description}
              onChange={(event) =>
                setProdForm((prev) => ({ ...prev, description: event.target.value }))
              }
            />

            <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
              <input
                type="checkbox"
                checked={prodForm.isActive}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, isActive: event.target.checked }))
                }
                className="h-5 w-5 accent-[var(--color-nav-active)]"
              />
              <span className="text-[0.875rem] font-medium">Tampilkan aktif di kasir dan menu QR</span>
            </label>
          </div>

          {/* Live HPP preview strip */}
          <div className="rounded-[var(--radius-sm)] border border-dashed border-[var(--color-border-control)] bg-[var(--color-surface-receipt)] p-4">
            <div className="grid gap-3 text-[0.875rem] tabular-nums sm:grid-cols-3">
              <div>
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                  Estimasi HPP (langsung)
                </p>
                <p className="text-[1rem] font-bold">{formatRupiah(livePreviewCogsRp)}</p>
              </div>
              <div>
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                  Harga jual normal
                </p>
                <p className="text-[1rem] font-bold">
                  {Number.isFinite(formPriceNum) && formPriceNum >= 0
                    ? formatRupiah(formPriceNum)
                    : 'Rp0'}
                </p>
              </div>
              <div>
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                  Estimasi margin normal
                </p>
                <p
                  className={[
                    'text-[1rem] font-bold',
                    liveNormalMarginPct < 0
                      ? 'text-[var(--color-destructive-text)]'
                      : 'text-[var(--color-status-online-text)]',
                  ].join(' ')}
                >
                  {formatPct(liveNormalMarginPct)}
                </p>
              </div>
            </div>
          </div>

          {/* Regular: Base Recipe + Variant Groups */}
          {prodForm.productType === 'REGULAR' ? (
            <>
              <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[1rem] font-bold">Resep Dasar</h3>
                    <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                      Gunakan tag peran (misal MILK atau SHOT) agar aturan varian dapat mengganti atau menskalakan takaran dengan tepat.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setProdForm((prev) => ({
                        ...prev,
                        baseRecipe: [
                          ...prev.baseRecipe,
                          {
                            key: `br-${Date.now()}-${prev.baseRecipe.length}`,
                            ingredientId: '',
                            qty: '',
                            roleTag: '',
                          },
                        ],
                      }))
                    }
                  >
                    <Plus size={16} weight="regular" aria-hidden="true" />
                    <span>Tambah bahan resep</span>
                  </Button>
                </div>

                {prodForm.baseRecipe.length === 0 ? (
                  <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                    Belum ada baris resep. Tambahkan bahan baku atau sub-resep untuk memotong stok otomatis saat penjualan.
                  </p>
                ) : (
                  prodForm.baseRecipe.map((line, index) => (
                    <div key={line.key} className="grid gap-2 sm:grid-cols-[1fr_110px_140px_auto] sm:items-end">
                      <div>
                        <label
                          htmlFor={`br-ing-${line.key}`}
                          className="mb-1 block text-[0.8125rem] font-semibold"
                        >
                          Bahan #{index + 1}
                        </label>
                        <select
                          id={`br-ing-${line.key}`}
                          value={line.ingredientId}
                          onChange={(event) =>
                            setProdForm((prev) => ({
                              ...prev,
                              baseRecipe: prev.baseRecipe.map((row) =>
                                row.key === line.key
                                  ? { ...row, ingredientId: event.target.value }
                                  : row,
                              ),
                            }))
                          }
                          className={SELECT_CLASS}
                        >
                          <option value="">Pilih bahan...</option>
                          {ingredients.map((ing) => (
                            <option key={ing.id} value={ing.id}>
                              {formatIngredientOption(ing)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <LabeledInput
                        id={`br-qty-${line.key}`}
                        label="Takaran"
                        type="number"
                        step="any"
                        min="0"
                        value={line.qty}
                        onChange={(event) =>
                          setProdForm((prev) => ({
                            ...prev,
                            baseRecipe: prev.baseRecipe.map((row) =>
                              row.key === line.key ? { ...row, qty: event.target.value } : row,
                            ),
                          }))
                        }
                      />
                      <LabeledInput
                        id={`br-role-${line.key}`}
                        label="Tag peran"
                        placeholder="MILK"
                        value={line.roleTag}
                        onChange={(event) =>
                          setProdForm((prev) => ({
                            ...prev,
                            baseRecipe: prev.baseRecipe.map((row) =>
                              row.key === line.key
                                ? { ...row, roleTag: event.target.value }
                                : row,
                            ),
                          }))
                        }
                      />
                      <Button
                        variant="danger"
                        aria-label={`Hapus bahan resep ${index + 1}`}
                        onClick={() =>
                          setProdForm((prev) => ({
                            ...prev,
                            baseRecipe: prev.baseRecipe.filter((row) => row.key !== line.key),
                          }))
                        }
                      >
                        <Trash size={18} weight="regular" aria-hidden="true" />
                      </Button>
                    </div>
                  ))
                )}
              </div>

              {/* Variant Groups */}
              <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[1rem] font-bold">Grup Varian & Aturan Resep</h3>
                    <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                      Aturan Ganti bahan diterapkan sebelum Skala takaran agar perubahan susu dan ukuran gelas tetap akurat.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setProdForm((prev) => ({
                        ...prev,
                        variantGroups: [
                          ...prev.variantGroups,
                          {
                            key: `vg-${Date.now()}-${prev.variantGroups.length}`,
                            name: '',
                            isRequired: true,
                            isMultiSelect: false,
                            variants: [],
                          },
                        ],
                      }))
                    }
                  >
                    <Plus size={16} weight="regular" aria-hidden="true" />
                    <span>Tambah grup varian</span>
                  </Button>
                </div>

                {prodForm.variantGroups.map((group, gi) => (
                  <div
                    key={group.key}
                    className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                  >
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="min-w-[200px] flex-1">
                        <LabeledInput
                          id={`vg-name-${group.key}`}
                          label={`Nama grup varian #${gi + 1}`}
                          placeholder="Misal: Ukuran atau Jenis Susu"
                          value={group.name}
                          onChange={(event) =>
                            setProdForm((prev) => ({
                              ...prev,
                              variantGroups: prev.variantGroups.map((g) =>
                                g.key === group.key ? { ...g, name: event.target.value } : g,
                              ),
                            }))
                          }
                        />
                      </div>
                      <label className="flex min-h-[48px] items-center gap-2 text-[0.8125rem] font-medium">
                        <input
                          type="checkbox"
                          checked={group.isRequired}
                          onChange={(event) =>
                            setProdForm((prev) => ({
                              ...prev,
                              variantGroups: prev.variantGroups.map((g) =>
                                g.key === group.key
                                  ? { ...g, isRequired: event.target.checked }
                                  : g,
                              ),
                            }))
                          }
                          className="h-4 w-4 accent-[var(--color-nav-active)]"
                        />
                        <span>Wajib</span>
                      </label>
                      <label className="flex min-h-[48px] items-center gap-2 text-[0.8125rem] font-medium">
                        <input
                          type="checkbox"
                          checked={group.isMultiSelect}
                          onChange={(event) =>
                            setProdForm((prev) => ({
                              ...prev,
                              variantGroups: prev.variantGroups.map((g) =>
                                g.key === group.key
                                  ? { ...g, isMultiSelect: event.target.checked }
                                  : g,
                              ),
                            }))
                          }
                          className="h-4 w-4 accent-[var(--color-nav-active)]"
                        />
                        <span>Pilih banyak</span>
                      </label>
                      <Button
                        variant="danger"
                        aria-label={`Hapus grup varian ${gi + 1}`}
                        onClick={() =>
                          setProdForm((prev) => ({
                            ...prev,
                            variantGroups: prev.variantGroups.filter((g) => g.key !== group.key),
                          }))
                        }
                      >
                        <Trash size={16} weight="regular" aria-hidden="true" />
                      </Button>
                    </div>

                    <div className="space-y-2 pl-2">
                      {group.variants.map((variant, vi) => (
                        <div
                          key={variant.key}
                          className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-3"
                        >
                          <div className="flex flex-wrap items-end gap-2">
                            <div className="min-w-[160px] flex-1">
                              <LabeledInput
                                id={`vo-name-${variant.key}`}
                                label={`Opsi #${vi + 1}`}
                                value={variant.name}
                                onChange={(event) =>
                                  setProdForm((prev) => ({
                                    ...prev,
                                    variantGroups: prev.variantGroups.map((g) =>
                                      g.key === group.key
                                        ? {
                                            ...g,
                                            variants: g.variants.map((o) =>
                                              o.key === variant.key
                                                ? { ...o, name: event.target.value }
                                                : o,
                                            ),
                                          }
                                        : g,
                                    ),
                                  }))
                                }
                              />
                            </div>
                            <div className="w-[140px]">
                              <LabeledInput
                                id={`vo-delta-${variant.key}`}
                                label="Selisih harga (Rp)"
                                type="number"
                                step="1"
                                value={variant.priceDeltaRp}
                                onChange={(event) =>
                                  setProdForm((prev) => ({
                                    ...prev,
                                    variantGroups: prev.variantGroups.map((g) =>
                                      g.key === group.key
                                        ? {
                                            ...g,
                                            variants: g.variants.map((o) =>
                                              o.key === variant.key
                                                ? { ...o, priceDeltaRp: event.target.value }
                                                : o,
                                            ),
                                          }
                                        : g,
                                    ),
                                  }))
                                }
                              />
                            </div>
                            <label className="flex min-h-[48px] items-center gap-1.5 text-[0.8125rem]">
                              <input
                                type="checkbox"
                                checked={variant.isDefault}
                                onChange={(event) =>
                                  setProdForm((prev) => ({
                                    ...prev,
                                    variantGroups: prev.variantGroups.map((g) =>
                                      g.key === group.key
                                        ? {
                                            ...g,
                                            variants: g.variants.map((o) =>
                                              o.key === variant.key
                                                ? { ...o, isDefault: event.target.checked }
                                                : o,
                                            ),
                                          }
                                        : g,
                                    ),
                                  }))
                                }
                                className="h-4 w-4 accent-[var(--color-nav-active)]"
                              />
                              <span>Bawaan</span>
                            </label>
                            <Button
                              variant="danger"
                              aria-label={`Hapus opsi ${variant.name || vi + 1}`}
                              onClick={() =>
                                setProdForm((prev) => ({
                                  ...prev,
                                  variantGroups: prev.variantGroups.map((g) =>
                                    g.key === group.key
                                      ? {
                                          ...g,
                                          variants: g.variants.filter(
                                            (o) => o.key !== variant.key,
                                          ),
                                        }
                                      : g,
                                  ),
                                }))
                              }
                            >
                              <Trash size={16} weight="regular" aria-hidden="true" />
                            </Button>
                          </div>

                          {/* Variant Recipe Rules */}
                          <div className="space-y-2 border-t border-dashed border-[var(--color-border-divider)] pt-2">
                            {variant.rules.map((rule, ri) => (
                              <div key={rule.key} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[160px_1fr_1fr_1fr_auto] lg:items-end">
                                <div>
                                  <label
                                    htmlFor={`vr-type-${rule.key}`}
                                    className="mb-1 block text-[0.8125rem] font-semibold"
                                  >
                                    Aturan #{ri + 1}
                                  </label>
                                  <select
                                    id={`vr-type-${rule.key}`}
                                    value={rule.ruleType}
                                    onChange={(event) => {
                                      const nextType = event.target.value as RecipeRuleType;
                                      setProdForm((prev) => ({
                                        ...prev,
                                        variantGroups: prev.variantGroups.map((g) =>
                                          g.key === group.key
                                            ? {
                                                ...g,
                                                variants: g.variants.map((o) =>
                                                  o.key === variant.key
                                                    ? {
                                                        ...o,
                                                        rules: o.rules.map((rl) =>
                                                          rl.key === rule.key
                                                            ? {
                                                                key: rl.key,
                                                                ruleType: nextType,
                                                                targetRoleTag: '',
                                                                targetIngredientId: '',
                                                                replacementIngredientId: '',
                                                                qty: '',
                                                                scaleFactor:
                                                                  nextType === 'SCALE' ? '1.35' : '',
                                                              }
                                                            : rl,
                                                        ),
                                                      }
                                                    : o,
                                                ),
                                              }
                                            : g,
                                        ),
                                      }));
                                    }}
                                    className={SELECT_CLASS}
                                  >
                                    {(Object.keys(RULE_TYPE_LABELS) as RecipeRuleType[]).map(
                                      (rt) => (
                                        <option key={rt} value={rt}>
                                          {RULE_TYPE_LABELS[rt]}
                                        </option>
                                      ),
                                    )}
                                  </select>
                                </div>

                                {rule.ruleType === 'ADD' ? (
                                  <>
                                    <div>
                                      <label
                                        htmlFor={`vr-add-ing-${rule.key}`}
                                        className="mb-1 block text-[0.8125rem] font-semibold"
                                      >
                                        Bahan tambahan
                                      </label>
                                      <select
                                        id={`vr-add-ing-${rule.key}`}
                                        value={rule.targetIngredientId}
                                        onChange={(event) =>
                                          setProdForm((prev) => ({
                                            ...prev,
                                            variantGroups: prev.variantGroups.map((g) =>
                                              g.key === group.key
                                                ? {
                                                    ...g,
                                                    variants: g.variants.map((o) =>
                                                      o.key === variant.key
                                                        ? {
                                                            ...o,
                                                            rules: o.rules.map((rl) =>
                                                              rl.key === rule.key
                                                                ? {
                                                                    ...rl,
                                                                    targetIngredientId:
                                                                      event.target.value,
                                                                  }
                                                                : rl,
                                                            ),
                                                          }
                                                        : o,
                                                    ),
                                                  }
                                                : g,
                                            ),
                                          }))
                                        }
                                        className={SELECT_CLASS}
                                      >
                                        <option value="">Pilih bahan...</option>
                                        {ingredients.map((ing) => (
                                          <option key={ing.id} value={ing.id}>
                                            {formatIngredientOption(ing)}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <LabeledInput
                                      id={`vr-add-qty-${rule.key}`}
                                      label="Takaran tambah"
                                      type="number"
                                      step="any"
                                      min="0"
                                      value={rule.qty}
                                      onChange={(event) =>
                                        setProdForm((prev) => ({
                                          ...prev,
                                          variantGroups: prev.variantGroups.map((g) =>
                                            g.key === group.key
                                              ? {
                                                  ...g,
                                                  variants: g.variants.map((o) =>
                                                    o.key === variant.key
                                                      ? {
                                                          ...o,
                                                          rules: o.rules.map((rl) =>
                                                            rl.key === rule.key
                                                              ? { ...rl, qty: event.target.value }
                                                              : rl,
                                                          ),
                                                        }
                                                      : o,
                                                  ),
                                                }
                                              : g,
                                          ),
                                        }))
                                      }
                                    />
                                  </>
                                ) : (
                                  <>
                                    <LabeledInput
                                      id={`vr-role-${rule.key}`}
                                      label="Tag peran target"
                                      placeholder="MILK"
                                      value={rule.targetRoleTag}
                                      onChange={(event) =>
                                        setProdForm((prev) => ({
                                          ...prev,
                                          variantGroups: prev.variantGroups.map((g) =>
                                            g.key === group.key
                                              ? {
                                                  ...g,
                                                  variants: g.variants.map((o) =>
                                                    o.key === variant.key
                                                      ? {
                                                          ...o,
                                                          rules: o.rules.map((rl) =>
                                                            rl.key === rule.key
                                                              ? {
                                                                  ...rl,
                                                                  targetRoleTag: event.target.value,
                                                                }
                                                              : rl,
                                                          ),
                                                        }
                                                      : o,
                                                  ),
                                                }
                                              : g,
                                          ),
                                        }))
                                      }
                                    />
                                    {rule.ruleType === 'REPLACE' ? (
                                      <>
                                        <div>
                                          <label
                                            htmlFor={`vr-target-ing-${rule.key}`}
                                            className="mb-1 block text-[0.8125rem] font-semibold"
                                          >
                                            Atau bahan target
                                          </label>
                                          <select
                                            id={`vr-target-ing-${rule.key}`}
                                            value={rule.targetIngredientId}
                                            onChange={(event) =>
                                              setProdForm((prev) => ({
                                                ...prev,
                                                variantGroups: prev.variantGroups.map((g) =>
                                                  g.key === group.key
                                                    ? {
                                                        ...g,
                                                        variants: g.variants.map((o) =>
                                                          o.key === variant.key
                                                            ? {
                                                                ...o,
                                                                rules: o.rules.map((rl) =>
                                                                  rl.key === rule.key
                                                                    ? {
                                                                        ...rl,
                                                                        targetIngredientId:
                                                                          event.target.value,
                                                                      }
                                                                    : rl,
                                                                ),
                                                              }
                                                            : o,
                                                        ),
                                                      }
                                                    : g,
                                                ),
                                              }))
                                            }
                                            className={SELECT_CLASS}
                                          >
                                            <option value="">Berdasarkan tag peran</option>
                                            {ingredients.map((ing) => (
                                              <option key={ing.id} value={ing.id}>
                                                {formatIngredientOption(ing)}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <div>
                                          <label
                                            htmlFor={`vr-repl-${rule.key}`}
                                            className="mb-1 block text-[0.8125rem] font-semibold"
                                          >
                                            Ganti dengan
                                          </label>
                                          <select
                                            id={`vr-repl-${rule.key}`}
                                            value={rule.replacementIngredientId}
                                            onChange={(event) =>
                                              setProdForm((prev) => ({
                                                ...prev,
                                                variantGroups: prev.variantGroups.map((g) =>
                                                  g.key === group.key
                                                    ? {
                                                        ...g,
                                                        variants: g.variants.map((o) =>
                                                          o.key === variant.key
                                                            ? {
                                                                ...o,
                                                                rules: o.rules.map((rl) =>
                                                                  rl.key === rule.key
                                                                    ? {
                                                                        ...rl,
                                                                        replacementIngredientId:
                                                                          event.target.value,
                                                                      }
                                                                    : rl,
                                                                ),
                                                              }
                                                            : o,
                                                        ),
                                                      }
                                                    : g,
                                                ),
                                              }))
                                            }
                                            className={SELECT_CLASS}
                                          >
                                            <option value="">Pilih bahan pengganti...</option>
                                            {ingredients.map((ing) => (
                                              <option key={ing.id} value={ing.id}>
                                                {formatIngredientOption(ing)}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      </>
                                    ) : rule.ruleType === 'SCALE' ? (
                                      <>
                                        <div>
                                          <label
                                            htmlFor={`vr-scale-ing-${rule.key}`}
                                            className="mb-1 block text-[0.8125rem] font-semibold"
                                          >
                                            Atau bahan target
                                          </label>
                                          <select
                                            id={`vr-scale-ing-${rule.key}`}
                                            value={rule.targetIngredientId}
                                            onChange={(event) =>
                                              setProdForm((prev) => ({
                                                ...prev,
                                                variantGroups: prev.variantGroups.map((g) =>
                                                  g.key === group.key
                                                    ? {
                                                        ...g,
                                                        variants: g.variants.map((o) =>
                                                          o.key === variant.key
                                                            ? {
                                                                ...o,
                                                                rules: o.rules.map((rl) =>
                                                                  rl.key === rule.key
                                                                    ? {
                                                                        ...rl,
                                                                        targetIngredientId:
                                                                          event.target.value,
                                                                      }
                                                                    : rl,
                                                                ),
                                                              }
                                                            : o,
                                                        ),
                                                      }
                                                    : g,
                                                ),
                                              }))
                                            }
                                            className={SELECT_CLASS}
                                          >
                                            <option value="">Berdasarkan tag peran</option>
                                            {ingredients.map((ing) => (
                                              <option key={ing.id} value={ing.id}>
                                                {formatIngredientOption(ing)}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <LabeledInput
                                          id={`vr-scale-${rule.key}`}
                                          label="Faktor skala"
                                          type="number"
                                          step="any"
                                          min="0"
                                          placeholder="1.35"
                                          value={rule.scaleFactor}
                                          onChange={(event) =>
                                            setProdForm((prev) => ({
                                              ...prev,
                                              variantGroups: prev.variantGroups.map((g) =>
                                                g.key === group.key
                                                  ? {
                                                      ...g,
                                                      variants: g.variants.map((o) =>
                                                        o.key === variant.key
                                                          ? {
                                                              ...o,
                                                              rules: o.rules.map((rl) =>
                                                                rl.key === rule.key
                                                                  ? {
                                                                      ...rl,
                                                                      scaleFactor: event.target.value,
                                                                    }
                                                                  : rl,
                                                              ),
                                                            }
                                                          : o,
                                                      ),
                                                    }
                                                  : g,
                                              ),
                                            }))
                                          }
                                        />
                                      </>
                                    ) : (
                                      <div>
                                        <label
                                          htmlFor={`vr-rem-ing-${rule.key}`}
                                          className="mb-1 block text-[0.8125rem] font-semibold"
                                        >
                                          Atau bahan target
                                        </label>
                                        <select
                                          id={`vr-rem-ing-${rule.key}`}
                                          value={rule.targetIngredientId}
                                          onChange={(event) =>
                                            setProdForm((prev) => ({
                                              ...prev,
                                              variantGroups: prev.variantGroups.map((g) =>
                                                g.key === group.key
                                                  ? {
                                                      ...g,
                                                      variants: g.variants.map((o) =>
                                                        o.key === variant.key
                                                          ? {
                                                              ...o,
                                                              rules: o.rules.map((rl) =>
                                                                rl.key === rule.key
                                                                  ? {
                                                                      ...rl,
                                                                      targetIngredientId:
                                                                        event.target.value,
                                                                    }
                                                                  : rl,
                                                              ),
                                                            }
                                                          : o,
                                                      ),
                                                    }
                                                  : g,
                                              ),
                                            }))
                                          }
                                          className={SELECT_CLASS}
                                        >
                                          <option value="">Berdasarkan tag peran</option>
                                          {ingredients.map((ing) => (
                                            <option key={ing.id} value={ing.id}>
                                              {formatIngredientOption(ing)}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    )}
                                  </>
                                )}

                                <Button
                                  variant="danger"
                                  aria-label={`Hapus aturan resep ${ri + 1}`}
                                  onClick={() =>
                                    setProdForm((prev) => ({
                                      ...prev,
                                      variantGroups: prev.variantGroups.map((g) =>
                                        g.key === group.key
                                          ? {
                                              ...g,
                                              variants: g.variants.map((o) =>
                                                o.key === variant.key
                                                  ? {
                                                      ...o,
                                                      rules: o.rules.filter(
                                                        (rl) => rl.key !== rule.key,
                                                      ),
                                                    }
                                                  : o,
                                              ),
                                            }
                                          : g,
                                      ),
                                    }))
                                  }
                                >
                                  <Trash size={16} weight="regular" aria-hidden="true" />
                                </Button>
                              </div>
                            ))}

                            <Button
                              variant="ghost"
                              onClick={() =>
                                setProdForm((prev) => ({
                                  ...prev,
                                  variantGroups: prev.variantGroups.map((g) =>
                                    g.key === group.key
                                      ? {
                                          ...g,
                                          variants: g.variants.map((o) =>
                                            o.key === variant.key
                                              ? {
                                                  ...o,
                                                  rules: [
                                                    ...o.rules,
                                                    {
                                                      key: `vr-${Date.now()}-${o.rules.length}`,
                                                      ruleType: 'SCALE',
                                                      targetRoleTag: '',
                                                      targetIngredientId: '',
                                                      replacementIngredientId: '',
                                                      qty: '',
                                                      scaleFactor: '1.35',
                                                    },
                                                  ],
                                                }
                                              : o,
                                          ),
                                        }
                                      : g,
                                  ),
                                }))
                              }
                            >
                              <Plus size={14} weight="regular" aria-hidden="true" />
                              <span>Tambah aturan resep</span>
                            </Button>
                          </div>
                        </div>
                      ))}

                      <Button
                        variant="secondary"
                        onClick={() =>
                          setProdForm((prev) => ({
                            ...prev,
                            variantGroups: prev.variantGroups.map((g) =>
                              g.key === group.key
                                ? {
                                    ...g,
                                    variants: [
                                      ...g.variants,
                                      {
                                        key: `vo-${Date.now()}-${g.variants.length}`,
                                        name: '',
                                        priceDeltaRp: '0',
                                        isDefault: g.variants.length === 0,
                                        isActive: true,
                                        rules: [],
                                      },
                                    ],
                                  }
                                : g,
                            ),
                          }))
                        }
                      >
                        <Plus size={14} weight="regular" aria-hidden="true" />
                        <span>Tambah opsi varian</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            /* Combo Components */
            <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[1rem] font-bold">Komponen Paket</h3>
                  <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                    Jika salah satu komponen wajib habis, seluruh paket otomatis berstatus Habis.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  onClick={() =>
                    setProdForm((prev) => ({
                      ...prev,
                      comboItems: [
                        ...prev.comboItems,
                        {
                          key: `ci-${Date.now()}-${prev.comboItems.length}`,
                          productId: '',
                          qty: '1',
                          allowVariantSelection: false,
                        },
                      ],
                    }))
                  }
                >
                  <Plus size={16} weight="regular" aria-hidden="true" />
                  <span>Tambah komponen</span>
                </Button>
              </div>

              {regularProducts.length === 0 ? (
                <StateView
                  status="empty"
                  title="Belum ada produk reguler untuk dijadikan komponen paket."
                  description="Simpan minimal satu produk bertipe Reguler terlebih dahulu."
                />
              ) : prodForm.comboItems.length === 0 ? (
                <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                  Belum ada komponen paket dipilih.
                </p>
              ) : (
                prodForm.comboItems.map((item, index) => (
                  <div
                    key={item.key}
                    className="flex flex-wrap items-end gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] p-3"
                  >
                    <div className="min-w-[200px] flex-1">
                      <label
                        htmlFor={`ci-prod-${item.key}`}
                        className="mb-1 block text-[0.8125rem] font-semibold"
                      >
                        Komponen #{index + 1}
                      </label>
                      <select
                        id={`ci-prod-${item.key}`}
                        value={item.productId}
                        onChange={(event) =>
                          setProdForm((prev) => ({
                            ...prev,
                            comboItems: prev.comboItems.map((ci) =>
                              ci.key === item.key ? { ...ci, productId: event.target.value } : ci,
                            ),
                          }))
                        }
                        className={SELECT_CLASS}
                      >
                        <option value="">Pilih produk reguler...</option>
                        {regularProducts.map((rp) => (
                          <option key={rp.id} value={rp.id}>
                            {rp.name} (HPP {formatRupiah(rp.estimatedCogsRp)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="w-[100px]">
                      <LabeledInput
                        id={`ci-qty-${item.key}`}
                        label="Qty"
                        type="number"
                        step="1"
                        min="1"
                        value={item.qty}
                        onChange={(event) =>
                          setProdForm((prev) => ({
                            ...prev,
                            comboItems: prev.comboItems.map((ci) =>
                              ci.key === item.key ? { ...ci, qty: event.target.value } : ci,
                            ),
                          }))
                        }
                      />
                    </div>
                    <label className="flex min-h-[48px] items-center gap-2 text-[0.8125rem]">
                      <input
                        type="checkbox"
                        checked={item.allowVariantSelection}
                        onChange={(event) =>
                          setProdForm((prev) => ({
                            ...prev,
                            comboItems: prev.comboItems.map((ci) =>
                              ci.key === item.key
                                ? { ...ci, allowVariantSelection: event.target.checked }
                                : ci,
                            ),
                          }))
                        }
                        className="h-4 w-4 accent-[var(--color-nav-active)]"
                      />
                      <span>Boleh pilih varian</span>
                    </label>
                    <Button
                      variant="danger"
                      aria-label={`Hapus komponen ${index + 1}`}
                      onClick={() =>
                        setProdForm((prev) => ({
                          ...prev,
                          comboItems: prev.comboItems.filter((ci) => ci.key !== item.key),
                        }))
                      }
                    >
                      <Trash size={16} weight="regular" aria-hidden="true" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Delivery Channel Price Overrides */}
          <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
            <div>
              <h3 className="text-[1rem] font-bold">Harga Khusus Channel Ojol</h3>
              <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                Kosongkan jika ingin memakai markup otomatis channel. Saat menyimpan, semua override yang terisi dikirim lengkap.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {deliveryChannels.map((ch) => {
                const rawVal = prodForm.channelOverrides[ch.channelCode] ?? '';
                const defaultMarkedUp =
                  Number.isFinite(formPriceNum) && formPriceNum > 0
                    ? Math.round(formPriceNum * (1 + ch.defaultMarkupPct / 100))
                    : 0;
                const parsedOverride = rawVal.trim() !== '' ? Number(rawVal) : defaultMarkedUp;
                const effectivePrice =
                  Number.isFinite(parsedOverride) && parsedOverride >= 0
                    ? Math.round(parsedOverride)
                    : 0;
                const commissionRp = Math.round(effectivePrice * (ch.commissionPct / 100));
                const netRevenueRp = effectivePrice - commissionRp;
                const rawNetMargin =
                  netRevenueRp > 0
                    ? Math.round(((netRevenueRp - livePreviewCogsRp) / netRevenueRp) * 10000) / 100
                    : 0;
                const netMargin = Object.is(rawNetMargin, -0) ? 0 : rawNetMargin;

                return (
                  <div
                    key={ch.channelCode}
                    className="rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] p-3"
                  >
                    <LabeledInput
                      id={`ch-ov-${ch.channelCode}`}
                      label={`${ch.displayName} (markup ${formatPct(ch.defaultMarkupPct)}, komisi ${formatPct(ch.commissionPct)})`}
                      type="number"
                      step="1"
                      min="0"
                      placeholder={`Otomatis: ${formatRupiah(defaultMarkedUp)}`}
                      value={rawVal}
                      onChange={(event) =>
                        setProdForm((prev) => ({
                          ...prev,
                          channelOverrides: {
                            ...prev.channelOverrides,
                            [ch.channelCode]: event.target.value,
                          },
                        }))
                      }
                    />
                    <p className="mt-1.5 text-[0.8125rem] tabular-nums text-[var(--color-text-secondary)]">
                      Harga efektif: {formatRupiah(effectivePrice)} | Est. margin bersih:{' '}
                      <span
                        className={
                          netMargin < 0
                            ? 'font-semibold text-[var(--color-destructive-text)]'
                            : 'font-semibold text-[var(--color-text-primary)]'
                        }
                      >
                        {formatPct(netMargin)}
                      </span>
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
