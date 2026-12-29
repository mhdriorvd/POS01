import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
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
  ProductHighlight,
  ProductType,
  RecipeRuleType,
  Station,
} from '../../../shared/types';
import { pageTitle } from '../../../shared/brand';
import {
  StandardGroupsPanel,
  addonPayload,
  emptyStandardForm,
  standardFormFromGroups,
  standardGroupsPayload,
  type StandardFormState,
} from './StandardGroupsPanel';
import { NON_RECIPE_CATEGORIES } from '../../../shared/ingredientCategories';

type MenuTab = 'products' | 'categories';

const SELECT_CLASS =
  'min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3.5 py-2 text-lead text-[var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-60';

const STATION_LABELS: Record<Station, string> = {
  BAR: 'Bar',
  KITCHEN: 'Kitchen',
  NONE: 'No station',
};

const RULE_TYPE_LABELS: Record<RecipeRuleType, string> = {
  ADD: 'Add ingredient',
  REPLACE: 'Replace ingredient',
  REMOVE: 'Remove ingredient',
  SCALE: 'Scale amount',
};

const MENU_TABS: { id: MenuTab; label: string }[] = [
  { id: 'products', label: 'Menus & recipes' },
  { id: 'categories', label: 'Menu categories' },
];

function formatIngredientOption(ing: IngredientDto): string {
  return `${ing.name} (${ing.baseUnit})${ing.isActive ? '' : ' (inactive)'}`;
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
  /** '' is None. */
  highlight: ProductHighlight | '';
  description: string;
  imageUrl: string;
  productType: ProductType;
  station: Station;
  priceRp: string;
  isActive: boolean;
  manualAvailableOverride: boolean;
  baseRecipe: RecipeLineDraft[];
  /** Temperature, Size, Ice level and Sugar level, made from the base recipe. */
  standard: StandardFormState;
  /** Hand-made groups, saved after the standard ones. */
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
    highlight: '',
    description: '',
    imageUrl: '',
    productType: 'REGULAR',
    station: 'BAR',
    priceRp: '',
    isActive: true,
    manualAvailableOverride: false,
    baseRecipe: [],
    standard: emptyStandardForm(),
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
    highlight: product.highlight ?? '',
    description: product.description,
    imageUrl: product.imageUrl ?? '',
    productType: product.productType,
    station: product.station,
    priceRp: String(product.priceRp),
    isActive: product.isActive,
    manualAvailableOverride: product.manualAvailableOverride,
    baseRecipe: product.baseRecipe.map((line, i) => ({
      key: `br-${line.ingredientId}-${i}`,
      ingredientId: line.ingredientId,
      qty: String(line.qty),
      roleTag: line.roleTag ?? '',
    })),
    standard: standardFormFromGroups(product.variantGroups, product.baseRecipe),
    variantGroups: product.variantGroups
      .filter((group) => !group.preset && !group.addonCategoryId)
      .map((group, gi) => ({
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
    isAddon: boolean;
    addonKind: 'ADD' | 'SWAP';
  }>({ id: null, name: '', sortOrder: '0', isActive: true, isAddon: false, addonKind: 'ADD' });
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
    document.title = pageTitle('Menu & recipes');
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
      setError(getErrorMessage(err, "Couldn't load the menu catalog from the server."));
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

  // Office supplies and cleaning items are stock, never part of a menu recipe
  const recipeIngredients = useMemo(
    () => ingredients.filter((ing) => !ing.category || !NON_RECIPE_CATEGORIES.includes(ing.category)),
    [ingredients],
  );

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

  // An item in an add-on category (syrup, topping) is sold only as an option inside other menus.
  const isAddonItem = categories.some((cat) => cat.id === prodForm.categoryId && cat.isAddon === true);
  // A swap item (milk type, beans) exchanges one line of a menu's recipe for its ingredient.
  const isSwapItem = categories.some(
    (cat) => cat.id === prodForm.categoryId && cat.isAddon === true && cat.addonKind === 'SWAP',
  );
  // Drinks (Bar menus) get their choices from Standard options and the add-on categories, so the
  // hand-made groups section is hidden for them unless the menu still has such groups.
  const isDrinkMenu = prodForm.station === 'BAR';
  const showManualGroups = !isDrinkMenu || prodForm.variantGroups.length > 0;
  const addonCategoryOptions = useMemo(
    () =>
      categories
        .filter((cat) => cat.isAddon === true && cat.isActive)
        .map((cat) => {
          const items = products
            .filter((p) => p.categoryId === cat.id && p.isActive && p.productType === 'REGULAR')
            .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
          return {
            id: cat.id,
            name: cat.name,
            kind: cat.addonKind === 'SWAP' ? ('SWAP' as const) : ('ADD' as const),
            optionNames: items.map((p) => p.name),
            ingredientIds: items.flatMap((p) => (p.baseRecipe[0] ? [p.baseRecipe[0].ingredientId] : [])),
          };
        }),
    [categories, products],
  );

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
    setCatForm({
      id: null,
      name: '',
      sortOrder: String(categories.length),
      isActive: true,
      isAddon: false,
      addonKind: 'ADD',
    });
    setCatError('');
    setCatModalOpen(true);
  }

  function openEditCategory(cat: CategoryDto) {
    setCatForm({
      id: cat.id,
      name: cat.name,
      sortOrder: String(cat.sortOrder),
      isActive: cat.isActive,
      isAddon: cat.isAddon === true,
      addonKind: cat.addonKind === 'SWAP' ? 'SWAP' : 'ADD',
    });
    setCatError('');
    setCatModalOpen(true);
  }

  async function handleSaveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCatError('');
    const name = catForm.name.trim();
    const sortOrder = Number(catForm.sortOrder || '0');
    if (!name) return setCatError('Enter a category name.');
    if (!Number.isInteger(sortOrder)) return setCatError('Category order must be a whole number.');

    setSavingCat(true);
    try {
      if (catForm.id) {
        await catalogApi.updateCategory(catForm.id, {
          name,
          sortOrder,
          isActive: catForm.isActive,
          isAddon: catForm.isAddon,
          addonKind: catForm.addonKind,
        });
        setBanner({ kind: 'success', text: `Category "${name}" updated.` });
      } else {
        await catalogApi.createCategory({
          name,
          sortOrder,
          isActive: catForm.isActive,
          isAddon: catForm.isAddon,
          addonKind: catForm.addonKind,
        });
        setBanner({ kind: 'success', text: `Category "${name}" added.` });
      }
      setCatModalOpen(false);
      await loadAll();
    } catch (err) {
      setCatError(getErrorMessage(err, "Couldn't save the category."));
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
        text: `Category "${deleteCatTarget.name}" deleted.`,
      });
      setDeleteCatTarget(null);
      await loadAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, "Couldn't delete the category. Make sure no menu uses it."),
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
    if (!name) return setProdError('Enter a menu name.');
    if (!Number.isInteger(priceRp) || priceRp < 0) {
      return setProdError('The selling price must be a whole Rupiah amount of 0 or more.');
    }

    const baseRecipe: SaveProductPayload['baseRecipe'] = [];
    if (prodForm.productType === 'REGULAR') {
      for (const line of prodForm.baseRecipe) {
        if (!line.ingredientId) {
          return setProdError('Every base recipe row needs an ingredient.');
        }
        const qty = Number(line.qty);
        if (!Number.isFinite(qty) || qty <= 0) {
          return setProdError('Base recipe amounts must be greater than 0.');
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
        return setProdError('A combo needs at least one regular product.');
      }
      for (let i = 0; i < prodForm.comboItems.length; i++) {
        const item = prodForm.comboItems[i];
        if (!item.productId) {
          return setProdError('Every combo component needs a product.');
        }
        const qty = Number(item.qty);
        if (!Number.isInteger(qty) || qty <= 0) {
          return setProdError('Combo component quantities must be whole numbers greater than 0.');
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
        return setProdError(`Enter a name for variant group #${gi + 1}.`);
      }
      if (group.variants.length === 0) {
        return setProdError(`Variant group "${group.name}" needs at least one option.`);
      }
      const variants = [];
      for (let vi = 0; vi < group.variants.length; vi++) {
        const v = group.variants[vi];
        if (!v.name.trim()) {
          return setProdError(`Every option in variant group "${group.name}" needs a name.`);
        }
        const delta = Number(v.priceDeltaRp || '0');
        if (!Number.isInteger(delta)) {
          return setProdError(`The price difference for "${v.name}" must be a whole Rupiah amount.`);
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
              return setProdError(`The Add ingredient rule on "${v.name}" needs an ingredient to add.`);
            }
            if (qty === null || !Number.isFinite(qty) || qty <= 0) {
              return setProdError(`The Add ingredient rule on "${v.name}" needs an amount greater than 0.`);
            }
            rules.push({
              ruleType: r.ruleType,
              targetIngredientId: targetIng,
              qty,
            });
          } else if (r.ruleType === 'REPLACE') {
            if (!roleTag && !targetIng) {
              return setProdError(
                `The Replace ingredient rule on "${v.name}" needs a role tag or a target ingredient.`,
              );
            }
            if (!replIng) {
              return setProdError(`The Replace ingredient rule on "${v.name}" needs a replacement ingredient.`);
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
                `The Remove ingredient rule on "${v.name}" needs a role tag or a target ingredient.`,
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
                `The Scale amount rule on "${v.name}" needs a role tag or a target ingredient.`,
              );
            }
            if (scaleFactor === null || !Number.isFinite(scaleFactor) || scaleFactor <= 0) {
              return setProdError(`The Scale amount rule on "${v.name}" needs a scale factor greater than 0.`);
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
        preset: null,
        isRequired: group.isRequired,
        isMultiSelect: group.isMultiSelect,
        sortOrder: gi,
        variants,
      });
    }

    if (prodForm.productType === 'REGULAR' && !isAddonItem) {
      const standard = standardGroupsPayload(
        prodForm.standard,
        baseRecipe,
        prodForm.variantGroups.map((group) => group.name),
      );
      if ('error' in standard) return setProdError(standard.error);
      const offset = standard.groups.length;
      variantGroups.forEach((group) => {
        group.sortOrder = (group.sortOrder ?? 0) + offset;
      });
      variantGroups.unshift(...standard.groups);
    }

    // Always send full active override array for channelPrices
    const channelPrices: { channelCode: DeliveryChannelCode; overridePriceRp: number }[] = [];
    for (const ch of deliveryChannels) {
      const raw = prodForm.channelOverrides[ch.channelCode]?.trim() ?? '';
      if (!raw) continue;
      const num = Number(raw);
      if (!Number.isInteger(num) || num < 0) {
        return setProdError(`The ${ch.displayName} price must be a whole number of 0 or more.`);
      }
      channelPrices.push({ channelCode: ch.channelCode, overridePriceRp: num });
    }

    let addons: { addonCategoryIds: string[]; addonTargets: Record<string, string> } | null = null;
    if (prodForm.productType === 'REGULAR' && !isAddonItem) {
      const result = addonPayload(prodForm.standard, addonCategoryOptions, baseRecipe);
      if ('error' in result) return setProdError(result.error);
      addons = result;
    }

    const payload: SaveProductPayload = {
      categoryId: prodForm.categoryId || null,
      highlight: isAddonItem ? null : prodForm.highlight || null,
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
      variantGroups: prodForm.productType === 'REGULAR' && !isAddonItem ? variantGroups : [],
      addonCategoryIds: addons ? addons.addonCategoryIds : [],
      addonTargets: addons ? addons.addonTargets : {},
      comboItems: prodForm.productType === 'COMBO' ? comboItems : [],
      channelPrices: isAddonItem ? [] : channelPrices,
    };

    setSavingProd(true);
    try {
      // The override has its own endpoint; send it only when the checkbox changed.
      if (prodForm.id) {
        await catalogApi.updateProduct(prodForm.id, payload);
        const savedOverride =
          products.find((product) => product.id === prodForm.id)?.manualAvailableOverride ?? false;
        if (prodForm.manualAvailableOverride !== savedOverride) {
          await catalogApi.setManualOverride(prodForm.id, prodForm.manualAvailableOverride);
        }
        setBanner({ kind: 'success', text: `Menu "${name}" updated.` });
      } else {
        const created = await catalogApi.createProduct(payload);
        if (prodForm.manualAvailableOverride) {
          await catalogApi.setManualOverride(created.product.id, true);
        }
        setBanner({ kind: 'success', text: `Menu "${name}" added.` });
      }
      setProdModalOpen(false);
      await loadAll();
    } catch (err) {
      setProdError(getErrorMessage(err, "Couldn't save the menu."));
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
          ? `"${product.name}" is now forced available.`
          : `Availability override turned off for "${product.name}".`,
      });
      await loadAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, "Couldn't change the availability override."),
      });
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-heading font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Menu & recipes
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={openCreateCategory}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Add category</span>
          </Button>
          <Button variant="primary" onClick={openCreateProduct}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Add menu</span>
          </Button>
        </div>
      </header>

      {banner ? (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={[
            'flex items-start gap-2 rounded-[var(--radius-md)] border px-4 py-3 text-body font-semibold',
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
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] px-3 text-meta font-semibold underline"
          >
            Close
          </button>
        </div>
      ) : null}

      <div role="tablist" aria-label="Catalog sections" className="flex flex-wrap gap-2">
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
                'pressable min-h-[48px] rounded-[var(--radius-md)] px-4 text-body',
                selected
                  ? 'bg-[var(--color-ink)] font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]'
                  : 'bg-[var(--color-surface-subtle)] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
              ].join(' ')}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <StateView status="loading" title="Loading menus and recipes..." />
      ) : error ? (
        <StateView
          status="error"
          title="Couldn't load the menu catalog from the server."
          description={error}
          actionLabel="Try again"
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
              title="No active menus yet."
              description="Add your first menu to start selling."
              actionLabel="Add menu"
              onAction={openCreateProduct}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-card)]">
                <div className="min-w-[220px] flex-1">
                  <LabeledInput
                    id="menu-search"
                    label="Search menu, SKU, or barcode"
                    placeholder="e.g. Kopi Susu, MNU-001"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </div>
                <div className="min-w-[180px]">
                  <label htmlFor="menu-cat-filter" className="mb-1.5 block text-body font-semibold">
                    Category
                  </label>
                  <select
                    id="menu-cat-filter"
                    value={categoryFilter}
                    onChange={(event) => setCategoryFilter(event.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="ALL">All categories</option>
                    <option value="NONE">No category</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-[150px]">
                  <label htmlFor="menu-type-filter" className="mb-1.5 block text-body font-semibold">
                    Menu type
                  </label>
                  <select
                    id="menu-type-filter"
                    value={typeFilter}
                    onChange={(event) => setTypeFilter(event.target.value as 'ALL' | ProductType)}
                    className={SELECT_CLASS}
                  >
                    <option value="ALL">All types</option>
                    <option value="REGULAR">Regular</option>
                    <option value="COMBO">Combo</option>
                  </select>
                </div>
              </div>

              {filteredProducts.length === 0 ? (
                <StateView
                  status="empty"
                  title="No menus match the filter."
                  description="Change the search or reset the category and menu type filters."
                  actionLabel="Reset filters"
                  onAction={() => {
                    setSearchQuery('');
                    setCategoryFilter('ALL');
                    setTypeFilter('ALL');
                  }}
                />
              ) : (
                <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
                  <table className="w-full min-w-[920px] border-collapse text-left text-body">
                    <thead>
                      <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-meta font-semibold text-[var(--color-text-secondary)]">
                        <th className="px-3 py-3">Menu</th>
                        <th className="px-3 py-3">Availability</th>
                        <th className="px-3 py-3 text-right">Price</th>
                        <th className="px-3 py-3 text-right">Est. cost</th>
                        <th className="px-3 py-3 text-right">Margin</th>
                        <th className="px-3 py-3">Net delivery margin</th>
                        <th className="px-3 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border-divider)]">
                      {filteredProducts.map((product) => {
                        const catName = product.categoryId
                          ? categoryMap.get(product.categoryId)?.name ?? 'No category'
                          : 'No category';
                        return (
                          <tr key={product.id} className="align-top">
                            <td className="px-3 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[var(--color-text-primary)]">
                                  {product.name}
                                </span>
                                {product.productType === 'COMBO' ? (
                                  <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-1.5 py-0.5 text-meta font-semibold">
                                    Combo
                                  </span>
                                ) : null}
                              </div>
                              <p className="mt-0.5 text-meta text-[var(--color-text-secondary)]">
                                <span className="font-mono-code">{product.sku}</span> · {catName} ·{' '}
                                {STATION_LABELS[product.station]}
                              </p>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex flex-col items-start gap-1">
                                {!product.isActive ? (
                                  <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-secondary)]">
                                    Inactive
                                  </span>
                                ) : product.isAvailable ? (
                                  <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-primary)]">
                                    Available
                                  </span>
                                ) : (
                                  <span className="rounded-[var(--radius-xs)] bg-[var(--color-scrim-solid)] px-2 py-0.5 text-meta font-bold text-[var(--color-on-ink)]">
                                    Sold out
                                  </span>
                                )}
                                {product.manualAvailableOverride ? (
                                  <span className="rounded-[var(--radius-xs)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-meta font-semibold text-[var(--color-warning-text)]">
                                    Override on
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right font-semibold tabular-nums">
                              {formatRupiah(product.priceRp)}
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums text-[var(--color-text-secondary)]">
                              {formatRupiah(product.estimatedCogsRp)}
                            </td>
                            <td
                              className={[
                                'px-3 py-3 text-right font-semibold tabular-nums',
                                product.normalMarginPct < 0
                                  ? 'text-[var(--color-destructive-text)]'
                                  : 'text-[var(--color-text-primary)]',
                              ].join(' ')}
                            >
                              {formatPct(product.normalMarginPct)}
                            </td>
                            <td className="px-3 py-3 text-meta tabular-nums">
                              {activeDeliveryChannels.length === 0 ? (
                                <span className="text-[var(--color-text-secondary)]">
                                  No active channels
                                </span>
                              ) : (
                                // One line per channel (name, price, net margin) keeps the row at button height.
                                <dl className="grid grid-cols-[auto_auto_auto] gap-x-2.5 whitespace-nowrap leading-4">
                                  {activeDeliveryChannels.map((ch) => {
                                    const net = product.ojolNetMarginPct[ch.channelCode];
                                    const price = product.channelPrices[ch.channelCode];
                                    return (
                                      <Fragment key={ch.channelCode}>
                                        <dt className="font-semibold">{ch.displayName}</dt>
                                        <dd className="text-right">
                                          {price !== undefined ? formatRupiah(price) : 'Not set'}
                                        </dd>
                                        <dd
                                          className={[
                                            'text-right',
                                            net !== undefined && net < 0
                                              ? 'font-semibold text-[var(--color-destructive-text)]'
                                              : 'text-[var(--color-text-secondary)]',
                                          ].join(' ')}
                                        >
                                          {net !== undefined ? formatPct(net) : '–'}
                                        </dd>
                                      </Fragment>
                                    );
                                  })}
                                </dl>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex flex-wrap justify-end gap-2">
                                {/* Quick override only where it changes something: a sold-out menu, or one already overridden. Otherwise it lives in the edit form. */}
                                {product.manualAvailableOverride || (product.isActive && !product.isAvailable) ? (
                                  <Button
                                    variant={product.manualAvailableOverride ? 'primary' : 'secondary'}
                                    disabled={togglingId === product.id}
                                    aria-pressed={product.manualAvailableOverride}
                                    onClick={() => void handleToggleOverride(product)}
                                  >
                                    <span>
                                      {product.manualAvailableOverride
                                        ? 'Turn off override'
                                        : 'Force available'}
                                    </span>
                                  </Button>
                                ) : null}
                                <Button
                                  variant="secondary"
                                  aria-label={`Edit ${product.name}`}
                                  onClick={() => openEditProduct(product)}
                                >
                                  <PencilSimple size={16} weight="regular" aria-hidden="true" />
                                  <span>Edit</span>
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
              title="No menu categories yet."
              description="Add categories such as Coffee, Non-coffee, Food, or Value combos."
              actionLabel="Add category"
              onAction={openCreateCategory}
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
              <table className="w-full min-w-[540px] border-collapse text-left text-body">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-meta font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Category name</th>
                    <th className="px-4 py-3 text-right">Order</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {categories.map((cat) => (
                    <tr key={cat.id}>
                      <td className="px-4 py-3 font-semibold">
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <span>{cat.name}</span>
                          {cat.isAddon ? (
                            <span className="rounded-[var(--radius-xs)] bg-[var(--color-surface-active)] px-2 py-0.5 text-meta font-semibold text-[var(--color-ink)]">
                              {cat.addonKind === 'SWAP' ? 'Swap' : 'Add-on'}
                            </span>
                          ) : null}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{cat.sortOrder}</td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            cat.isActive
                              ? 'rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-primary)]'
                              : 'rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-secondary)]'
                          }
                        >
                          {cat.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" onClick={() => openEditCategory(cat)}>
                            <PencilSimple size={16} weight="regular" aria-hidden="true" />
                            <span>Edit</span>
                          </Button>
                          <Button
                            variant="danger"
                            aria-label={`Delete category ${cat.name}`}
                            onClick={() => setDeleteCatTarget(cat)}
                          >
                            <Trash size={16} weight="regular" aria-hidden="true" />
                            <span>Delete</span>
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
        title={catForm.id ? 'Edit category' : 'Add category'}
        onClose={() => setCatModalOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCatModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="category-form" variant="primary" disabled={savingCat}>
              <span>{savingCat ? 'Saving...' : 'Save category'}</span>
            </Button>
          </>
        }
      >
        <form id="category-form" onSubmit={handleSaveCategory} noValidate className="space-y-4">
          {catError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-body font-semibold text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{catError}</span>
            </div>
          ) : null}
          <LabeledInput
            id="cat-name"
            label="Category name"
            value={catForm.name}
            onChange={(event) => setCatForm((prev) => ({ ...prev, name: event.target.value }))}
          />
          <LabeledInput
            id="cat-order"
            label="Display order"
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
              className="h-5 w-5 accent-[var(--color-ink)]"
            />
            <span className="text-body font-semibold">Active in the cashier and QR catalog</span>
          </label>
          <label className="flex min-h-[48px] items-start gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3 py-3">
            <input
              type="checkbox"
              checked={catForm.isAddon}
              onChange={(event) =>
                setCatForm((prev) => ({ ...prev, isAddon: event.target.checked }))
              }
              className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-ink)]"
            />
            <span>
              <span className="block text-body font-semibold">Add-on category</span>
              <span className="block text-meta text-[var(--color-text-secondary)]">
                Hidden from the cashier and QR menu. Its items show up as options in the menus
                that tick it.
              </span>
            </span>
          </label>
          {catForm.isAddon ? (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-body font-semibold">How the items work</legend>
              {(
                [
                  {
                    kind: 'ADD',
                    title: 'Added on top',
                    hint: 'Like syrup or topping. Customers pick any, each adds its recipe and price.',
                  },
                  {
                    kind: 'SWAP',
                    title: 'Swaps an ingredient',
                    hint: 'Like milk type or beans. Customers pick one, it takes the place of a recipe line in the same amount.',
                  },
                ] as const
              ).map((option) => (
                <label
                  key={option.kind}
                  className="flex min-h-[48px] items-start gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3 py-3"
                >
                  <input
                    type="radio"
                    name="cat-addon-kind"
                    checked={catForm.addonKind === option.kind}
                    onChange={() => setCatForm((prev) => ({ ...prev, addonKind: option.kind }))}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-ink)]"
                  />
                  <span>
                    <span className="block text-body font-semibold">{option.title}</span>
                    <span className="block text-meta text-[var(--color-text-secondary)]">
                      {option.hint}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
        </form>
      </Modal>

      {/* Modal Confirm Delete Category */}
      <Modal
        open={Boolean(deleteCatTarget)}
        title="Delete category?"
        onClose={() => setDeleteCatTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteCatTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deletingCat}
              onClick={() => void handleConfirmDeleteCategory()}
            >
              <span>{deletingCat ? 'Deleting...' : 'Yes, delete category'}</span>
            </Button>
          </>
        }
      >
        <p className="text-body text-[var(--color-text-primary)]">
          Category <strong>{deleteCatTarget?.name}</strong> will be deleted permanently.
        </p>
      </Modal>

      {/* Modal Product / Recipe / Variants / Combo / Channel Prices */}
      <Modal
        open={prodModalOpen}
        title={prodForm.id ? 'Edit menu & recipe' : 'New menu'}
        onClose={() => setProdModalOpen(false)}
        maxWidthClass="max-w-4xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setProdModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="product-form" variant="primary" disabled={savingProd}>
              <span>{savingProd ? 'Saving...' : 'Save menu'}</span>
            </Button>
          </>
        }
      >
        <form id="product-form" onSubmit={handleSaveProduct} noValidate className="space-y-6">
          {prodError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-body font-semibold text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{prodError}</span>
            </div>
          ) : null}

          {/* Basic Info */}
          <div className="space-y-4">
            <h3 className="text-lead font-bold">Basics</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <LabeledInput
                id="prod-name"
                label="Menu name"
                value={prodForm.name}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, name: event.target.value }))
                }
              />
              <LabeledInput
                id="prod-price"
                label={isAddonItem ? 'Extra price (Rp)' : 'Base price (Rp)'}
                type="number"
                step="1"
                min="0"
                value={prodForm.priceRp}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, priceRp: event.target.value }))
                }
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="prod-cat" className="text-body font-semibold">
                  Category
                </label>
                <select
                  id="prod-cat"
                  value={prodForm.categoryId}
                  onChange={(event) => {
                    const categoryId = event.target.value;
                    const addon = categories.some((cat) => cat.id === categoryId && cat.isAddon === true);
                    // Add-on items are plain items with no station of their own.
                    setProdForm((prev) =>
                      addon
                        ? { ...prev, categoryId, productType: 'REGULAR', station: 'NONE' }
                        : { ...prev, categoryId },
                    );
                  }}
                  className={SELECT_CLASS}
                >
                  <option value="">No category</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.isAddon ? `${cat.name} (add-on)` : cat.name}
                    </option>
                  ))}
                </select>
              </div>
              {isAddonItem ? (
                <p className="self-end rounded-[var(--radius-sm)] bg-[var(--color-surface-active)] px-3 py-2.5 text-meta text-[var(--color-text-primary)]">
                  {isSwapItem
                    ? 'Swap item. The price is the extra charge; the recipe names the one ingredient it swaps in.'
                    : 'Add-on item. The price is the extra charge; the recipe is what one portion uses.'}
                </p>
              ) : (
              <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="prod-highlight" className="text-body font-semibold">
                  Menu label
                </label>
                <select
                  id="prod-highlight"
                  value={prodForm.highlight}
                  aria-describedby="prod-highlight-hint"
                  onChange={(event) =>
                    setProdForm((prev) => ({
                      ...prev,
                      highlight: event.target.value as ProductHighlight | '',
                    }))
                  }
                  className={SELECT_CLASS}
                >
                  <option value="">None</option>
                  <option value="BEST_SELLER">Best Seller</option>
                  <option value="NEW_MENU">New Menu</option>
                </select>
                <p id="prod-highlight-hint" className="text-meta text-[var(--color-text-secondary)]">
                  Shown as a category on the cashier screen.
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="prod-type" className="text-body font-semibold">
                  Menu type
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
                  <option value="REGULAR">Regular</option>
                  <option value="COMBO">Combo</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="prod-station" className="text-body font-semibold">
                  KDS station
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
                  <option value="KITCHEN">Kitchen</option>
                  <option value="NONE">No station</option>
                </select>
              </div>
              </>
              )}
            </div>

            {isAddonItem ? null : (
            <>
            <div className="grid gap-4 sm:grid-cols-3">
              <LabeledInput
                id="prod-sku"
                label="SKU (optional when adding)"
                value={prodForm.sku}
                onChange={(event) => setProdForm((prev) => ({ ...prev, sku: event.target.value }))}
              />
              <LabeledInput
                id="prod-barcode"
                label="Barcode (optional)"
                value={prodForm.barcode}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, barcode: event.target.value }))
                }
              />
              <LabeledInput
                id="prod-image"
                label="Photo URL (optional)"
                placeholder="https://..."
                value={prodForm.imageUrl}
                onChange={(event) =>
                  setProdForm((prev) => ({ ...prev, imageUrl: event.target.value }))
                }
              />
            </div>

            <LabeledInput
              id="prod-desc"
              label="Short description (optional)"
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
                className="h-5 w-5 accent-[var(--color-ink)]"
              />
              <span className="text-body font-semibold">Show as active in the cashier and QR menu</span>
            </label>

            <label className="flex min-h-[48px] items-start gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3 py-2.5">
              <input
                type="checkbox"
                checked={prodForm.manualAvailableOverride}
                onChange={(event) =>
                  setProdForm((prev) => ({
                    ...prev,
                    manualAvailableOverride: event.target.checked,
                  }))
                }
                aria-describedby="prod-override-hint"
                className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-ink)]"
              />
              <span>
                <span className="block text-body font-semibold">Force available</span>
                <span
                  id="prod-override-hint"
                  className="block text-meta text-[var(--color-text-secondary)]"
                >
                  The menu stays on sale even when the recipe says an ingredient is out of stock.
                </span>
              </span>
            </label>
            </>
            )}
            {isAddonItem ? (
              <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
                <input
                  type="checkbox"
                  checked={prodForm.isActive}
                  onChange={(event) =>
                    setProdForm((prev) => ({ ...prev, isActive: event.target.checked }))
                  }
                  className="h-5 w-5 accent-[var(--color-ink)]"
                />
                <span className="text-body font-semibold">Offer this add-on in menus</span>
              </label>
            ) : null}
          </div>

          {/* Live HPP preview strip */}
          <div className="rounded-[var(--radius-sm)] border border-dashed border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4">
            <div className="grid gap-3 text-body tabular-nums sm:grid-cols-3">
              <div>
                <p className="text-meta text-[var(--color-text-secondary)]">
                  Estimated cost of goods
                </p>
                <p className="text-lead font-bold">{formatRupiah(livePreviewCogsRp)}</p>
              </div>
              <div>
                <p className="text-meta text-[var(--color-text-secondary)]">
                  {isAddonItem ? 'Extra price' : 'Regular price'}
                </p>
                <p className="text-lead font-bold">
                  {Number.isFinite(formPriceNum) && formPriceNum >= 0
                    ? formatRupiah(formPriceNum)
                    : 'Rp0'}
                </p>
              </div>
              <div>
                <p className="text-meta text-[var(--color-text-secondary)]">
                  Estimated margin
                </p>
                <p
                  className={[
                    'text-lead font-bold',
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

          {/* Regular: Base Recipe + Variant Groups (an add-on item is always regular, recipe only) */}
          {prodForm.productType === 'REGULAR' || isAddonItem ? (
            <>
              <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lead font-bold">
                      {isAddonItem ? 'Recipe per portion' : 'Base recipe'}
                    </h3>
                    <p className="text-meta text-[var(--color-text-secondary)]">
                      {isSwapItem
                        ? 'Add one ingredient. The amount is ignored: each menu keeps the amount of the line it swaps.'
                        : isAddonItem
                        ? 'What one portion uses. It comes off stock each time a customer adds it.'
                        : 'Use role tags (e.g. MILK or SHOT) so variant rules can replace or scale amounts accurately.'}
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
                    <span>Add recipe ingredient</span>
                  </Button>
                </div>

                {prodForm.baseRecipe.length === 0 ? (
                  <p className="text-body text-[var(--color-text-secondary)]">
                    No recipe rows yet. Add ingredients so stock is deducted automatically on each sale.
                  </p>
                ) : (
                  prodForm.baseRecipe.map((line, index) => (
                    <div key={line.key} className="grid gap-2 sm:grid-cols-[1fr_110px_140px_auto] sm:items-end">
                      <div>
                        <label
                          htmlFor={`br-ing-${line.key}`}
                          className="mb-1 block text-meta font-semibold"
                        >
                          Ingredient #{index + 1}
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
                          <option value="">Choose ingredient...</option>
                          {recipeIngredients.map((ing) => (
                            <option key={ing.id} value={ing.id}>
                              {formatIngredientOption(ing)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <LabeledInput
                        id={`br-qty-${line.key}`}
                        label="Amount"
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
                        label="Role tag"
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
                        aria-label={`Remove recipe ingredient ${index + 1}`}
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

              {isAddonItem ? null : (
              <>
              <StandardGroupsPanel
                addonCategories={addonCategoryOptions}
                value={prodForm.standard}
                onChange={(standard) => setProdForm((prev) => ({ ...prev, standard }))}
                baseRecipe={prodForm.baseRecipe}
                onPickRoleLine={(roleTag, lineKey) =>
                  setProdForm((prev) => ({
                    ...prev,
                    baseRecipe: prev.baseRecipe.map((row) =>
                      row.key === lineKey
                        ? { ...row, roleTag }
                        : row.roleTag === roleTag
                          ? { ...row, roleTag: '' }
                          : row,
                    ),
                  }))
                }
                ingredientLabel={(ingredientId) => {
                  const ing = ingredientMap.get(ingredientId);
                  return { name: ing?.name ?? 'Unknown ingredient', unit: ing?.baseUnit ?? '' };
                }}
              />

              {/* Variant Groups: food only; drinks keep it only while they still have such groups */}
              {showManualGroups ? (
              <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lead font-bold">More option groups & recipe rules</h3>
                    <p className="text-meta text-[var(--color-text-secondary)]">
                      {isDrinkMenu
                        ? 'Drinks use Standard options now. Remove these groups when you no longer need them.'
                        : 'For choices only this menu has, like spice level or rice portion.'}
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
                    <span>Add variant group</span>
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
                          label={`Variant group #${gi + 1} name`}
                          placeholder="e.g. Size or Milk type"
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
                      <label className="flex min-h-[48px] items-center gap-2 text-meta font-semibold">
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
                          className="h-4 w-4 accent-[var(--color-ink)]"
                        />
                        <span>Required</span>
                      </label>
                      <label className="flex min-h-[48px] items-center gap-2 text-meta font-semibold">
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
                          className="h-4 w-4 accent-[var(--color-ink)]"
                        />
                        <span>Multiple choice</span>
                      </label>
                      <Button
                        variant="danger"
                        aria-label={`Remove variant group ${gi + 1}`}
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
                                label={`Option #${vi + 1}`}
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
                                label="Price difference (Rp)"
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
                            <label className="flex min-h-[48px] items-center gap-1.5 text-meta">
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
                                className="h-4 w-4 accent-[var(--color-ink)]"
                              />
                              <span>Default</span>
                            </label>
                            <Button
                              variant="danger"
                              aria-label={`Remove option ${variant.name || vi + 1}`}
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
                                    className="mb-1 block text-meta font-semibold"
                                  >
                                    Rule #{ri + 1}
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
                                        className="mb-1 block text-meta font-semibold"
                                      >
                                        Ingredient to add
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
                                        <option value="">Choose ingredient...</option>
                                        {recipeIngredients.map((ing) => (
                                          <option key={ing.id} value={ing.id}>
                                            {formatIngredientOption(ing)}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <LabeledInput
                                      id={`vr-add-qty-${rule.key}`}
                                      label="Amount to add"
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
                                      label="Target role tag"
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
                                            className="mb-1 block text-meta font-semibold"
                                          >
                                            Or target ingredient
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
                                            <option value="">By role tag</option>
                                            {recipeIngredients.map((ing) => (
                                              <option key={ing.id} value={ing.id}>
                                                {formatIngredientOption(ing)}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <div>
                                          <label
                                            htmlFor={`vr-repl-${rule.key}`}
                                            className="mb-1 block text-meta font-semibold"
                                          >
                                            Replace with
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
                                            <option value="">Choose replacement ingredient...</option>
                                            {recipeIngredients.map((ing) => (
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
                                            className="mb-1 block text-meta font-semibold"
                                          >
                                            Or target ingredient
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
                                            <option value="">By role tag</option>
                                            {recipeIngredients.map((ing) => (
                                              <option key={ing.id} value={ing.id}>
                                                {formatIngredientOption(ing)}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                        <LabeledInput
                                          id={`vr-scale-${rule.key}`}
                                          label="Scale factor"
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
                                          className="mb-1 block text-meta font-semibold"
                                        >
                                          Or target ingredient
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
                                          <option value="">By role tag</option>
                                          {recipeIngredients.map((ing) => (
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
                                  aria-label={`Remove recipe rule ${ri + 1}`}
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
                              <span>Add recipe rule</span>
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
                        <span>Add variant option</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              ) : null}
              </>
              )}
            </>
          ) : (
            /* Combo Components */
            <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-lead font-bold">Combo components</h3>
                  <p className="text-meta text-[var(--color-text-secondary)]">
                    If any required component sells out, the whole combo shows as Sold out.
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
                  <span>Add component</span>
                </Button>
              </div>

              {regularProducts.length === 0 ? (
                <StateView
                  status="empty"
                  title="No regular products to use as combo components yet."
                  description="Save at least one Regular product first."
                />
              ) : prodForm.comboItems.length === 0 ? (
                <p className="text-body text-[var(--color-text-secondary)]">
                  No combo components chosen yet.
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
                        className="mb-1 block text-meta font-semibold"
                      >
                        Component #{index + 1}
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
                        <option value="">Choose regular product...</option>
                        {regularProducts.map((rp) => (
                          <option key={rp.id} value={rp.id}>
                            {rp.name} (cost {formatRupiah(rp.estimatedCogsRp)})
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
                    <label className="flex min-h-[48px] items-center gap-2 text-meta">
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
                        className="h-4 w-4 accent-[var(--color-ink)]"
                      />
                      <span>Variants allowed</span>
                    </label>
                    <Button
                      variant="danger"
                      aria-label={`Remove component ${index + 1}`}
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

          {/* Delivery Channel Price Overrides (add-on items are never sold on their own) */}
          {isAddonItem ? null : (
          <div className="space-y-3 border-t border-[var(--color-border-divider)] pt-4">
            <div>
              <h3 className="text-lead font-bold">Delivery channel prices</h3>
              <p className="text-meta text-[var(--color-text-secondary)]">
                Leave blank to use the channel's automatic markup. Saving sends every filled-in price.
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
                      label={`${ch.displayName} (markup ${formatPct(ch.defaultMarkupPct)}, commission ${formatPct(ch.commissionPct)})`}
                      type="number"
                      step="1"
                      min="0"
                      placeholder={`Automatic: ${formatRupiah(defaultMarkedUp)}`}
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
                    <p className="mt-1.5 text-meta tabular-nums text-[var(--color-text-secondary)]">
                      Effective price: {formatRupiah(effectivePrice)} | Est. net margin:{' '}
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
          )}
        </form>
      </Modal>
    </div>
  );
}
