import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  CheckCircle,
  PencilSimple,
  Plus,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import {
  ApiError,
  authApi,
  catalogApi,
  formatPct,
  settingsApi,
  type CouponChannelScope,
  type CouponDiscountType,
  type CouponDto,
  type DeliveryChannelDto,
  type OutletProfileDto,
  type PublicUserDto,
  type TaxRuleDto,
  type UpdateUserPayload,
} from '../../lib/api';
import { formatRupiah } from '../../lib/format';
import type { DeliveryChannelCode, OrderType, Role } from '../../../shared/types';

type SettingsTab = 'coupons' | 'outlet' | 'tax' | 'channels' | 'staff';

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'coupons', label: 'Kupon Promo' },
  { id: 'outlet', label: 'Profil Outlet & QRIS' },
  { id: 'tax', label: 'Pajak & Layanan' },
  { id: 'channels', label: 'Channel Ojol' },
  { id: 'staff', label: 'Staf & PIN' },
];

const ORDER_TYPE_ORDER: OrderType[] = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'];
const OJOL_CHANNEL_ORDER: DeliveryChannelCode[] = [
  'GOFOOD',
  'GRABFOOD',
  'SHOPEEFOOD',
];

const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  DINE_IN: 'Makan di Tempat',
  TAKEAWAY: 'Bungkus',
  DELIVERY: 'Antar',
};

const CHANNEL_LABELS: Record<DeliveryChannelCode, string> = {
  GOFOOD: 'GoFood',
  GRABFOOD: 'GrabFood',
  SHOPEEFOOD: 'ShopeeFood',
  CAFE_COURIER: 'Kurir Kafe',
};

interface TaxRuleDraft {
  orderType: OrderType;
  serviceChargePct: string;
  taxPct: string;
  taxIncludesService: boolean;
}

interface DeliveryChannelDraft {
  channelCode: DeliveryChannelCode;
  displayName: string;
  isActive: boolean;
  defaultMarkupPct: string;
  commissionPct: string;
}

function buildOrderedTaxRuleDrafts(rules: TaxRuleDto[]): TaxRuleDraft[] {
  const taxMap = new Map(rules.map((r) => [r.orderType, r]));
  return ORDER_TYPE_ORDER.map((orderType) => {
    const found = taxMap.get(orderType);
    return {
      orderType,
      serviceChargePct: String(found?.serviceChargePct ?? 0),
      taxPct: String(found?.taxPct ?? 0),
      taxIncludesService: found?.taxIncludesService ?? false,
    };
  });
}

function buildOrderedChannelDrafts(
  channels: DeliveryChannelDto[],
): DeliveryChannelDraft[] {
  const chMap = new Map(channels.map((ch) => [ch.channelCode, ch]));
  return OJOL_CHANNEL_ORDER.map((channelCode) => {
    const found = chMap.get(channelCode);
    return {
      channelCode,
      displayName: found?.displayName ?? CHANNEL_LABELS[channelCode],
      isActive: found?.isActive ?? false,
      defaultMarkupPct: String(found?.defaultMarkupPct ?? 0),
      commissionPct: String(found?.commissionPct ?? 0),
    };
  });
}

function parseDraftPct(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  return Number(trimmed);
}

function formatDraftPctForHeading(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return formatPct(0);
  return formatPct(Number(trimmed));
}

const ROLE_LABELS: Record<Role, string> = {
  OWNER: 'Pemilik',
  CASHIER: 'Kasir',
  BARISTA: 'Barista',
  KITCHEN: 'Dapur',
};

const SCOPE_LABELS: Record<CouponChannelScope, string> = {
  BOTH: 'Kasir & QR',
  POS: 'Khusus Kasir',
  QR: 'Khusus QR',
};

const SELECT_CLASS =
  'min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3.5 py-2 text-[0.9375rem] text-[var(--color-text-primary)]';

interface CouponFormState {
  id: string | null;
  code: string;
  name: string;
  discountType: CouponDiscountType;
  discountValue: string;
  maxDiscountAmount: string;
  minOrderAmount: string;
  channelScope: CouponChannelScope;
  quota: string;
  validFrom: string;
  validUntil: string;
  origValidFrom: string | null;
  origValidUntil: string | null;
  isActive: boolean;
}

const EMPTY_COUPON_FORM: CouponFormState = {
  id: null,
  code: '',
  name: '',
  discountType: 'PERCENT',
  discountValue: '10',
  maxDiscountAmount: '',
  minOrderAmount: '0',
  channelScope: 'BOTH',
  quota: '',
  validFrom: '',
  validUntil: '',
  origValidFrom: null,
  origValidUntil: null,
  isActive: true,
};

interface StaffFormState {
  id: string | null;
  name: string;
  role: Role;
  email: string;
  password: string;
  pin: string;
  clearPin: boolean;
  isActive: boolean;
}

const EMPTY_STAFF_FORM: StaffFormState = {
  id: null,
  name: '',
  role: 'CASHIER',
  email: '',
  password: '',
  pin: '',
  clearPin: false,
  isActive: true,
};

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export interface CouponSettingsPageProps {
  onOutletNameChange?: (nextName: string) => void;
}

export function CouponSettingsPage({ onOutletNameChange }: CouponSettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('coupons');
  const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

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

  // Coupons state
  const [coupons, setCoupons] = useState<CouponDto[]>([]);
  const [loadingCoupons, setLoadingCoupons] = useState(true);
  const [couponsError, setCouponsError] = useState('');
  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [couponForm, setCouponForm] = useState<CouponFormState>(EMPTY_COUPON_FORM);
  const [couponFormError, setCouponFormError] = useState('');
  const [savingCoupon, setSavingCoupon] = useState(false);

  // Settings state (outlet, tax, channels)
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [settingsError, setSettingsError] = useState('');
  const [outlet, setOutlet] = useState<OutletProfileDto | null>(null);
  const [outletSlaDraft, setOutletSlaDraft] = useState({ warn: '', critical: '' });
  const [taxRules, setTaxRules] = useState<TaxRuleDraft[]>([]);
  const [channels, setChannels] = useState<DeliveryChannelDraft[]>([]);
  const [savingOutlet, setSavingOutlet] = useState(false);
  const [savingTax, setSavingTax] = useState(false);
  const [savingChannels, setSavingChannels] = useState(false);

  // Staff state
  const [users, setUsers] = useState<PublicUserDto[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [staffForm, setStaffForm] = useState<StaffFormState>(EMPTY_STAFF_FORM);
  const [staffFormError, setStaffFormError] = useState('');
  const [savingStaff, setSavingStaff] = useState(false);

  useEffect(() => {
    document.title = 'Kupon & Pengaturan | POS01';
  }, []);

  const loadCoupons = useCallback(async () => {
    setLoadingCoupons(true);
    setCouponsError('');
    try {
      const res = await catalogApi.listCoupons(true);
      setCoupons(res.coupons);
    } catch (err) {
      setCouponsError(getErrorMessage(err, 'Daftar kupon gagal dimuat dari server.'));
    } finally {
      setLoadingCoupons(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setLoadingSettings(true);
    setSettingsError('');
    try {
      const res = await settingsApi.getSettings();
      setOutlet(res.outlet);
      setOutletSlaDraft({
        warn: String(res.outlet.kdsSlaWarnMin),
        critical: String(res.outlet.kdsSlaCriticalMin),
      });
      setTaxRules(buildOrderedTaxRuleDrafts(res.taxRules));
      setChannels(buildOrderedChannelDrafts(res.deliveryChannels));
    } catch (err) {
      setSettingsError(getErrorMessage(err, 'Pengaturan outlet gagal dimuat dari server.'));
    } finally {
      setLoadingSettings(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    setUsersError('');
    try {
      const res = await authApi.listUsers();
      setUsers(res.users);
    } catch (err) {
      setUsersError(getErrorMessage(err, 'Daftar staf gagal dimuat dari server.'));
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  useEffect(() => {
    void loadCoupons();
    void loadSettings();
  }, [loadCoupons, loadSettings]);

  useEffect(() => {
    if (activeTab === 'staff') {
      void loadUsers();
    }
  }, [activeTab, loadUsers]);

  // Coupon handlers
  function openCreateCoupon() {
    setCouponForm(EMPTY_COUPON_FORM);
    setCouponFormError('');
    setCouponModalOpen(true);
  }

  function openEditCoupon(coupon: CouponDto) {
    setCouponForm({
      id: coupon.id,
      code: coupon.code,
      name: coupon.name,
      discountType: coupon.discountType,
      discountValue: String(coupon.discountValue),
      maxDiscountAmount:
        coupon.maxDiscountAmount !== null ? String(coupon.maxDiscountAmount) : '',
      minOrderAmount: String(coupon.minOrderAmount),
      channelScope: coupon.channelScope,
      quota: coupon.quota !== null ? String(coupon.quota) : '',
      validFrom: coupon.validFrom ? coupon.validFrom.slice(0, 10) : '',
      validUntil: coupon.validUntil ? coupon.validUntil.slice(0, 10) : '',
      origValidFrom: coupon.validFrom,
      origValidUntil: coupon.validUntil,
      isActive: coupon.isActive,
    });
    setCouponFormError('');
    setCouponModalOpen(true);
  }

  async function handleSaveCoupon(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCouponFormError('');

    const code = couponForm.code.trim().toUpperCase();
    const name = couponForm.name.trim();
    const discountValue = Number(couponForm.discountValue);
    const minOrderAmount = Number(couponForm.minOrderAmount || '0');
    const maxDiscountAmount = couponForm.maxDiscountAmount.trim()
      ? Number(couponForm.maxDiscountAmount)
      : null;
    const quota = couponForm.quota.trim() ? Number(couponForm.quota) : null;

    if (!code) return setCouponFormError('Kode kupon wajib diisi.');
    if (!name) return setCouponFormError('Nama kupon wajib diisi.');
    if (!Number.isInteger(discountValue) || discountValue <= 0) {
      return setCouponFormError('Nilai diskon harus bilangan bulat lebih dari 0.');
    }
    if (couponForm.discountType === 'PERCENT' && discountValue > 100) {
      return setCouponFormError('Diskon persen tidak boleh melebihi 100.');
    }
    if (!Number.isInteger(minOrderAmount) || minOrderAmount < 0) {
      return setCouponFormError('Minimum belanja harus bilangan bulat non-negatif.');
    }
    if (maxDiscountAmount !== null && (!Number.isInteger(maxDiscountAmount) || maxDiscountAmount < 0)) {
      return setCouponFormError('Maksimum diskon harus bilangan bulat non-negatif.');
    }
    if (quota !== null && (!Number.isInteger(quota) || quota < 0)) {
      return setCouponFormError('Kuota harus bilangan bulat non-negatif.');
    }

    const trimmedValidFrom = couponForm.validFrom.trim();
    const trimmedValidUntil = couponForm.validUntil.trim();
    const validFrom = !trimmedValidFrom
      ? null
      : couponForm.origValidFrom &&
          trimmedValidFrom === couponForm.origValidFrom.slice(0, 10)
        ? couponForm.origValidFrom
        : trimmedValidFrom;
    const validUntil = !trimmedValidUntil
      ? null
      : couponForm.origValidUntil &&
          trimmedValidUntil === couponForm.origValidUntil.slice(0, 10)
        ? couponForm.origValidUntil
        : trimmedValidUntil;

    const payload = {
      code,
      name,
      discountType: couponForm.discountType,
      discountValue,
      maxDiscountAmount,
      minOrderAmount,
      channelScope: couponForm.channelScope,
      quota,
      validFrom,
      validUntil,
      isActive: couponForm.isActive,
    };

    setSavingCoupon(true);
    try {
      if (couponForm.id) {
        await catalogApi.updateCoupon(couponForm.id, payload);
        setBanner({ kind: 'success', text: `Kupon "${code}" berhasil diperbarui.` });
      } else {
        await catalogApi.createCoupon(payload);
        setBanner({ kind: 'success', text: `Kupon "${code}" berhasil ditambahkan.` });
      }
      setCouponModalOpen(false);
      await loadCoupons();
    } catch (err) {
      setCouponFormError(getErrorMessage(err, 'Gagal menyimpan kupon.'));
    } finally {
      setSavingCoupon(false);
    }
  }

  async function handleToggleCoupon(coupon: CouponDto) {
    setBanner(null);
    try {
      await catalogApi.updateCoupon(coupon.id, { isActive: !coupon.isActive });
      setBanner({
        kind: 'success',
        text: `Status kupon "${coupon.code}" diperbarui.`,
      });
      await loadCoupons();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, 'Gagal mengubah status kupon.') });
    }
  }

  // Outlet profile handler
  async function handleSaveOutlet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!outlet) return;
    setBanner(null);

    if (!outlet.name.trim()) {
      return setBanner({ kind: 'error', text: 'Nama outlet wajib diisi.' });
    }
    const warnRaw = outletSlaDraft.warn.trim();
    const criticalRaw = outletSlaDraft.critical.trim();
    const kdsSlaWarnMin = warnRaw ? Number(warnRaw) : Number.NaN;
    const kdsSlaCriticalMin = criticalRaw ? Number(criticalRaw) : Number.NaN;
    if (
      !Number.isInteger(kdsSlaWarnMin) ||
      kdsSlaWarnMin <= 0 ||
      !Number.isInteger(kdsSlaCriticalMin) ||
      kdsSlaCriticalMin <= 0
    ) {
      return setBanner({
        kind: 'error',
        text: 'Batas SLA KDS harus berupa bilangan bulat lebih dari 0 menit.',
      });
    }

    setSavingOutlet(true);
    try {
      const res = await settingsApi.updateOutlet({
        name: outlet.name.trim(),
        address: outlet.address.trim(),
        phone: outlet.phone.trim(),
        logoUrl: outlet.logoUrl?.trim() || null,
        staticQrisUrl: outlet.staticQrisUrl?.trim() || null,
        demoPaymentEnabled: outlet.demoPaymentEnabled,
        kdsSlaWarnMin,
        kdsSlaCriticalMin,
      });
      setOutlet(res.outlet);
      setOutletSlaDraft({
        warn: String(res.outlet.kdsSlaWarnMin),
        critical: String(res.outlet.kdsSlaCriticalMin),
      });
      onOutletNameChange?.(res.outlet.name);
      setBanner({ kind: 'success', text: 'Profil outlet dan konfigurasi QRIS berhasil disimpan.' });
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, 'Gagal menyimpan profil outlet.') });
    } finally {
      setSavingOutlet(false);
    }
  }

  // Tax rules handler
  async function handleSaveTax(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);

    const parsedRules: {
      orderType: OrderType;
      serviceChargePct: number;
      taxPct: number;
      taxIncludesService: boolean;
    }[] = [];
    for (const rule of taxRules) {
      const serviceChargePct = parseDraftPct(rule.serviceChargePct);
      const taxPct = parseDraftPct(rule.taxPct);
      if (
        !Number.isFinite(serviceChargePct) ||
        serviceChargePct < 0 ||
        serviceChargePct > 100
      ) {
        return setBanner({
          kind: 'error',
          text: `Service charge untuk ${ORDER_TYPE_LABELS[rule.orderType]} harus berupa angka 0 sampai 100.`,
        });
      }
      if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) {
        return setBanner({
          kind: 'error',
          text: `Pajak PB1 untuk ${ORDER_TYPE_LABELS[rule.orderType]} harus berupa angka 0 sampai 100.`,
        });
      }
      parsedRules.push({
        orderType: rule.orderType,
        serviceChargePct,
        taxPct,
        taxIncludesService: rule.taxIncludesService,
      });
    }

    setSavingTax(true);
    try {
      const res = await settingsApi.updateTaxRules(parsedRules);
      setTaxRules(buildOrderedTaxRuleDrafts(res.taxRules));
      setBanner({ kind: 'success', text: 'Aturan pajak dan biaya layanan berhasil disimpan.' });
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, 'Gagal menyimpan aturan pajak.') });
    } finally {
      setSavingTax(false);
    }
  }

  // Delivery channels handler
  async function handleSaveChannels(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBanner(null);

    const parsedChannels: {
      channelCode: DeliveryChannelCode;
      displayName: string;
      isActive: boolean;
      defaultMarkupPct: number;
      commissionPct: number;
    }[] = [];
    for (const ch of channels) {
      const defaultMarkupPct = parseDraftPct(ch.defaultMarkupPct);
      const commissionPct = parseDraftPct(ch.commissionPct);
      if (!Number.isFinite(defaultMarkupPct) || defaultMarkupPct < 0) {
        return setBanner({
          kind: 'error',
          text: `Markup default untuk ${CHANNEL_LABELS[ch.channelCode]} harus berupa angka non-negatif.`,
        });
      }
      if (
        !Number.isFinite(commissionPct) ||
        commissionPct < 0 ||
        commissionPct > 100
      ) {
        return setBanner({
          kind: 'error',
          text: `Komisi platform untuk ${CHANNEL_LABELS[ch.channelCode]} harus berupa angka 0 sampai 100.`,
        });
      }
      parsedChannels.push({
        channelCode: ch.channelCode,
        displayName: ch.displayName.trim() || CHANNEL_LABELS[ch.channelCode],
        isActive: ch.isActive,
        defaultMarkupPct,
        commissionPct,
      });
    }

    setSavingChannels(true);
    try {
      const res = await settingsApi.updateDeliveryChannels(parsedChannels);
      setChannels(buildOrderedChannelDrafts(res.deliveryChannels));
      setBanner({
        kind: 'success',
        text: 'Pengaturan markup dan komisi channel ojol berhasil disimpan.',
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, 'Gagal menyimpan pengaturan channel ojol.'),
      });
    } finally {
      setSavingChannels(false);
    }
  }

  // Staff handlers
  function openCreateStaff() {
    setStaffForm(EMPTY_STAFF_FORM);
    setStaffFormError('');
    setStaffModalOpen(true);
  }

  function openEditStaff(user: PublicUserDto) {
    setStaffForm({
      id: user.id,
      name: user.name,
      role: user.role,
      email: user.email ?? '',
      password: '',
      pin: '',
      clearPin: false,
      isActive: user.is_active,
    });
    setStaffFormError('');
    setStaffModalOpen(true);
  }

  async function handleSaveStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStaffFormError('');

    const name = staffForm.name.trim();
    const email = staffForm.email.trim();
    const password = staffForm.password;
    const pin = staffForm.pin.trim();

    if (!name) return setStaffFormError('Nama staf wajib diisi.');
    if (pin && !/^\d{4,8}$/.test(pin)) {
      return setStaffFormError('PIN harus berupa 4 sampai 8 digit angka.');
    }
    if (password && password.length < 6) {
      return setStaffFormError('Kata sandi minimal 6 karakter.');
    }

    setSavingStaff(true);
    try {
      if (staffForm.id) {
        const payload: UpdateUserPayload = {
          name,
          role: staffForm.role,
          email: email || null,
          is_active: staffForm.isActive,
        };
        if (password) payload.password = password;
        if (staffForm.clearPin) {
          payload.pin = null;
        } else if (pin) {
          payload.pin = pin;
        }
        await authApi.updateUser(staffForm.id, payload);
        setBanner({ kind: 'success', text: `Data staf "${name}" berhasil diperbarui.` });
      } else {
        await authApi.createUser({
          name,
          role: staffForm.role,
          email: email || null,
          password: password || null,
          pin: pin || null,
          is_active: staffForm.isActive,
        });
        setBanner({ kind: 'success', text: `Staf "${name}" berhasil ditambahkan.` });
      }
      setStaffModalOpen(false);
      await loadUsers();
    } catch (err) {
      setStaffFormError(getErrorMessage(err, 'Gagal menyimpan data staf.'));
    } finally {
      setSavingStaff(false);
    }
  }

  async function handleToggleStaffActive(user: PublicUserDto) {
    setBanner(null);
    try {
      await authApi.updateUser(user.id, { is_active: !user.is_active });
      setBanner({
        kind: 'success',
        text: `Status akun "${user.name}" berhasil diperbarui.`,
      });
      await loadUsers();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, 'Gagal mengubah status aktif staf.'),
      });
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Kupon & Pengaturan
          </h1>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Kelola kupon promo, profil outlet, QRIS statis, pajak PB1, layanan, channel ojol, serta akun dan PIN staf.
          </p>
        </div>
        {activeTab === 'coupons' ? (
          <Button variant="primary" onClick={openCreateCoupon}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Tambah kupon</span>
          </Button>
        ) : activeTab === 'staff' ? (
          <Button variant="primary" onClick={openCreateStaff}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Tambah staf</span>
          </Button>
        ) : null}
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

      <div role="tablist" aria-label="Bagian pengaturan" className="flex flex-wrap gap-2">
        {TABS.map((tab, index) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`settings-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`settings-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              onClick={() => {
                setActiveTab(tab.id);
                setBanner(null);
              }}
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

      {/* Tab 1: Kupon */}
      {activeTab === 'coupons' ? (
        <section
          id="settings-panel-coupons"
          role="tabpanel"
          aria-labelledby="settings-tab-coupons"
          tabIndex={0}
        >
          {loadingCoupons ? (
            <StateView status="loading" title="Memuat daftar kupon..." />
          ) : couponsError ? (
            <StateView
              status="error"
              title="Daftar kupon gagal dimuat."
              description={couponsError}
              actionLabel="Coba lagi"
              onAction={() => void loadCoupons()}
            />
          ) : coupons.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada kupon promo."
              description="Tambahkan kode kupon persen atau potongan nominal untuk transaksi kasir maupun QR."
              actionLabel="Tambah kupon"
              onAction={openCreateCoupon}
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)]">
              <table className="w-full min-w-[780px] border-collapse text-left text-[0.875rem]">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Kode & Nama</th>
                    <th className="px-4 py-3 text-right">Potongan</th>
                    <th className="px-4 py-3 text-right">Min. Belanja</th>
                    <th className="px-4 py-3">Cakupan</th>
                    <th className="px-4 py-3 text-right">Kuota Terpakai</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {coupons.map((coupon) => (
                    <tr key={coupon.id}>
                      <td className="px-4 py-3">
                        <p className="font-mono-code font-bold text-[var(--color-text-primary)]">
                          {coupon.code}
                        </p>
                        <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                          {coupon.name}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        {coupon.discountType === 'PERCENT'
                          ? `${coupon.discountValue}%`
                          : formatRupiah(coupon.discountValue)}
                        {coupon.maxDiscountAmount !== null ? (
                          <p className="text-[0.8125rem] font-normal text-[var(--color-text-secondary)]">
                            Maks {formatRupiah(coupon.maxDiscountAmount)}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatRupiah(coupon.minOrderAmount)}
                      </td>
                      <td className="px-4 py-3">{SCOPE_LABELS[coupon.channelScope]}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {coupon.usedCount} / {coupon.quota !== null ? coupon.quota : 'Tanpa batas'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            coupon.isActive
                              ? 'rounded-[var(--radius-xs)] bg-[var(--color-status-online-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]'
                              : 'rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]'
                          }
                        >
                          {coupon.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="secondary"
                            onClick={() => void handleToggleCoupon(coupon)}
                          >
                            {coupon.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                          </Button>
                          <Button variant="secondary" onClick={() => openEditCoupon(coupon)}>
                            <PencilSimple size={16} weight="regular" aria-hidden="true" />
                            <span>Ubah</span>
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
      ) : null}

      {/* Tab 2: Profil Outlet & QRIS */}
      {activeTab === 'outlet' ? (
        <section
          id="settings-panel-outlet"
          role="tabpanel"
          aria-labelledby="settings-tab-outlet"
          tabIndex={0}
          className="max-w-2xl"
        >
          {loadingSettings ? (
            <StateView status="loading" title="Memuat profil outlet..." />
          ) : settingsError || !outlet ? (
            <StateView
              status="error"
              title="Profil outlet gagal dimuat."
              description={settingsError}
              actionLabel="Coba lagi"
              onAction={() => void loadSettings()}
            />
          ) : (
            <form
              onSubmit={handleSaveOutlet}
              noValidate
              className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6"
            >
              <h2 className="text-[1.125rem] font-bold">Profil Outlet & QRIS Statis</h2>

              <LabeledInput
                id="outlet-name"
                label="Nama outlet"
                value={outlet.name}
                onChange={(event) => setOutlet({ ...outlet, name: event.target.value })}
              />
              <LabeledInput
                id="outlet-address"
                label="Alamat"
                value={outlet.address}
                onChange={(event) => setOutlet({ ...outlet, address: event.target.value })}
              />
              <LabeledInput
                id="outlet-phone"
                label="Nomor telepon"
                value={outlet.phone}
                onChange={(event) => setOutlet({ ...outlet, phone: event.target.value })}
              />
              <LabeledInput
                id="outlet-logo"
                label="URL logo kafe (opsional)"
                placeholder="Kosongkan untuk menampilkan [LOGO KAFE]"
                value={outlet.logoUrl ?? ''}
                onChange={(event) => setOutlet({ ...outlet, logoUrl: event.target.value })}
              />
              <LabeledInput
                id="outlet-qris"
                label="URL gambar QRIS statis (opsional)"
                placeholder="https://..."
                value={outlet.staticQrisUrl ?? ''}
                onChange={(event) => setOutlet({ ...outlet, staticQrisUrl: event.target.value })}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <LabeledInput
                  id="outlet-sla-warn"
                  label="Peringatan SLA KDS (menit)"
                  type="number"
                  step="1"
                  min="1"
                  value={outletSlaDraft.warn}
                  onChange={(event) =>
                    setOutletSlaDraft((prev) => ({ ...prev, warn: event.target.value }))
                  }
                />
                <LabeledInput
                  id="outlet-sla-crit"
                  label="Batas kritis SLA KDS (menit)"
                  type="number"
                  step="1"
                  min="1"
                  value={outletSlaDraft.critical}
                  onChange={(event) =>
                    setOutletSlaDraft((prev) => ({ ...prev, critical: event.target.value }))
                  }
                />
              </div>

              <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
                <input
                  type="checkbox"
                  checked={outlet.demoPaymentEnabled}
                  onChange={(event) =>
                    setOutlet({ ...outlet, demoPaymentEnabled: event.target.checked })
                  }
                  className="h-5 w-5 accent-[var(--color-nav-active)]"
                />
                <span className="text-[0.875rem] font-medium">
                  Aktifkan mode simulasi pembayaran (demo)
                </span>
              </label>

              <Button type="submit" variant="primary" disabled={savingOutlet}>
                <span>{savingOutlet ? 'Menyimpan...' : 'Simpan profil outlet'}</span>
              </Button>
            </form>
          )}
        </section>
      ) : null}

      {/* Tab 3: Pajak & Layanan */}
      {activeTab === 'tax' ? (
        <section
          id="settings-panel-tax"
          role="tabpanel"
          aria-labelledby="settings-tab-tax"
          tabIndex={0}
          className="max-w-3xl"
        >
          {loadingSettings ? (
            <StateView status="loading" title="Memuat aturan pajak..." />
          ) : settingsError ? (
            <StateView
              status="error"
              title="Aturan pajak gagal dimuat."
              description={settingsError}
              actionLabel="Coba lagi"
              onAction={() => void loadSettings()}
            />
          ) : (
            <form
              onSubmit={handleSaveTax}
              noValidate
              className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6"
            >
              <h2 className="text-[1.125rem] font-bold">Pajak PB1 & Biaya Layanan per Tipe Pesanan</h2>
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                Atur persentase service charge dan pajak PB1 untuk setiap tipe pesanan.
              </p>

              <div className="space-y-4">
                {taxRules.map((rule) => (
                  <div
                    key={rule.orderType}
                    className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                  >
                    <p className="text-[1rem] font-bold">{ORDER_TYPE_LABELS[rule.orderType]}</p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <LabeledInput
                        id={`tax-svc-${rule.orderType}`}
                        label="Service charge (%)"
                        type="number"
                        step="any"
                        min="0"
                        max="100"
                        value={rule.serviceChargePct}
                        onChange={(event) =>
                          setTaxRules((prev) =>
                            prev.map((item) =>
                              item.orderType === rule.orderType
                                ? { ...item, serviceChargePct: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                      <LabeledInput
                        id={`tax-pb1-${rule.orderType}`}
                        label="Pajak PB1 (%)"
                        type="number"
                        step="any"
                        min="0"
                        max="100"
                        value={rule.taxPct}
                        onChange={(event) =>
                          setTaxRules((prev) =>
                            prev.map((item) =>
                              item.orderType === rule.orderType
                                ? { ...item, taxPct: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </div>
                    <label className="flex min-h-[48px] items-center gap-3">
                      <input
                        type="checkbox"
                        checked={rule.taxIncludesService}
                        onChange={(event) =>
                          setTaxRules((prev) =>
                            prev.map((item) =>
                              item.orderType === rule.orderType
                                ? { ...item, taxIncludesService: event.target.checked }
                                : item,
                            ),
                          )
                        }
                        className="h-5 w-5 accent-[var(--color-nav-active)]"
                      />
                      <span className="text-[0.875rem]">
                        Hitung pajak PB1 setelah ditambah biaya layanan
                      </span>
                    </label>
                  </div>
                ))}
              </div>

              <Button type="submit" variant="primary" disabled={savingTax}>
                <span>{savingTax ? 'Menyimpan...' : 'Simpan aturan pajak'}</span>
              </Button>
            </form>
          )}
        </section>
      ) : null}

      {/* Tab 4: Channel Ojol */}
      {activeTab === 'channels' ? (
        <section
          id="settings-panel-channels"
          role="tabpanel"
          aria-labelledby="settings-tab-channels"
          tabIndex={0}
          className="max-w-3xl"
        >
          {loadingSettings ? (
            <StateView status="loading" title="Memuat pengaturan channel ojol..." />
          ) : settingsError ? (
            <StateView
              status="error"
              title="Pengaturan channel ojol gagal dimuat."
              description={settingsError}
              actionLabel="Coba lagi"
              onAction={() => void loadSettings()}
            />
          ) : (
            <form
              onSubmit={handleSaveChannels}
              noValidate
              className="space-y-4 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] p-6"
            >
              <h2 className="text-[1.125rem] font-bold">Markup & Komisi Channel Pengiriman</h2>
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                Harga khusus menu per channel dapat diubah di halaman Menu & Resep. Jika tidak diisi, harga dihitung dari markup default ini.
              </p>

              <div className="space-y-4">
                {channels.map((ch) => (
                  <div
                    key={ch.channelCode}
                    className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[1rem] font-bold">
                        {CHANNEL_LABELS[ch.channelCode]} ({formatDraftPctForHeading(ch.defaultMarkupPct)} markup /{' '}
                        {formatDraftPctForHeading(ch.commissionPct)} komisi)
                      </p>
                      <label className="flex min-h-[48px] items-center gap-2 text-[0.875rem] font-medium">
                        <input
                          type="checkbox"
                          checked={ch.isActive}
                          onChange={(event) =>
                            setChannels((prev) =>
                              prev.map((item) =>
                                item.channelCode === ch.channelCode
                                  ? { ...item, isActive: event.target.checked }
                                  : item,
                              ),
                            )
                          }
                          className="h-5 w-5 accent-[var(--color-nav-active)]"
                        />
                        <span>Aktif</span>
                      </label>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <LabeledInput
                        id={`ch-name-${ch.channelCode}`}
                        label="Nama tampilan"
                        value={ch.displayName}
                        onChange={(event) =>
                          setChannels((prev) =>
                            prev.map((item) =>
                              item.channelCode === ch.channelCode
                                ? { ...item, displayName: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                      <LabeledInput
                        id={`ch-markup-${ch.channelCode}`}
                        label="Markup default (%)"
                        type="number"
                        step="any"
                        min="0"
                        value={ch.defaultMarkupPct}
                        onChange={(event) =>
                          setChannels((prev) =>
                            prev.map((item) =>
                              item.channelCode === ch.channelCode
                                ? { ...item, defaultMarkupPct: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                      <LabeledInput
                        id={`ch-comm-${ch.channelCode}`}
                        label="Komisi platform (%)"
                        type="number"
                        step="any"
                        min="0"
                        max="100"
                        value={ch.commissionPct}
                        onChange={(event) =>
                          setChannels((prev) =>
                            prev.map((item) =>
                              item.channelCode === ch.channelCode
                                ? { ...item, commissionPct: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>

              <Button type="submit" variant="primary" disabled={savingChannels}>
                <span>{savingChannels ? 'Menyimpan...' : 'Simpan pengaturan channel'}</span>
              </Button>
            </form>
          )}
        </section>
      ) : null}

      {/* Tab 5: Staf & PIN */}
      {activeTab === 'staff' ? (
        <section
          id="settings-panel-staff"
          role="tabpanel"
          aria-labelledby="settings-tab-staff"
          tabIndex={0}
        >
          {loadingUsers ? (
            <StateView status="loading" title="Memuat daftar staf..." />
          ) : usersError ? (
            <StateView
              status="error"
              title="Daftar staf gagal dimuat."
              description={usersError}
              actionLabel="Coba lagi"
              onAction={() => void loadUsers()}
            />
          ) : users.length === 0 ? (
            <StateView
              status="empty"
              title="Belum ada akun staf terdaftar."
              description="Tambahkan akun kasir, barista, atau dapur beserta PIN untuk pergantian shift cepat."
              actionLabel="Tambah staf"
              onAction={openCreateStaff}
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)]">
              <table className="w-full min-w-[700px] border-collapse text-left text-[0.875rem]">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Nama Staf</th>
                    <th className="px-4 py-3">Peran</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">PIN</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {users.map((user) => (
                    <tr key={user.id}>
                      <td className="px-4 py-3 font-semibold">{user.name}</td>
                      <td className="px-4 py-3">{ROLE_LABELS[user.role]}</td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                        {user.email ?? 'Hanya PIN'}
                      </td>
                      <td className="px-4 py-3">
                        {user.has_pin ? (
                          <span className="rounded-[var(--radius-xs)] bg-[var(--color-status-online-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]">
                            Terpasang
                          </span>
                        ) : (
                          <span className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                            Belum ada
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            user.is_active
                              ? 'rounded-[var(--radius-xs)] bg-[var(--color-status-online-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-status-online-text)]'
                              : 'rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]'
                          }
                        >
                          {user.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="secondary"
                            onClick={() => void handleToggleStaffActive(user)}
                          >
                            {user.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                          </Button>
                          <Button variant="secondary" onClick={() => openEditStaff(user)}>
                            <PencilSimple size={16} weight="regular" aria-hidden="true" />
                            <span>Ubah</span>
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
      ) : null}

      {/* Modal Coupon */}
      <Modal
        open={couponModalOpen}
        title={couponForm.id ? 'Ubah Kupon Promo' : 'Tambah Kupon Baru'}
        onClose={() => setCouponModalOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCouponModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" form="coupon-form" variant="primary" disabled={savingCoupon}>
              <span>{savingCoupon ? 'Menyimpan...' : 'Simpan kupon'}</span>
            </Button>
          </>
        }
      >
        <form id="coupon-form" onSubmit={handleSaveCoupon} noValidate className="space-y-4">
          {couponFormError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{couponFormError}</span>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <LabeledInput
              id="coupon-code"
              label="Kode kupon"
              placeholder="PAGI10"
              value={couponForm.code}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, code: event.target.value }))
              }
            />
            <LabeledInput
              id="coupon-name"
              label="Nama promo"
              placeholder="Diskon Pagi 10%"
              value={couponForm.name}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, name: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="coupon-type" className="text-[0.875rem] font-semibold">
                Tipe diskon
              </label>
              <select
                id="coupon-type"
                value={couponForm.discountType}
                onChange={(event) =>
                  setCouponForm((prev) => ({
                    ...prev,
                    discountType: event.target.value as CouponDiscountType,
                  }))
                }
                className={SELECT_CLASS}
              >
                <option value="PERCENT">Persen (%)</option>
                <option value="FIXED">Nominal tetap (Rp)</option>
              </select>
            </div>
            <LabeledInput
              id="coupon-value"
              label={
                couponForm.discountType === 'PERCENT' ? 'Nilai diskon (%)' : 'Nilai diskon (Rp)'
              }
              type="number"
              step="1"
              min="1"
              value={couponForm.discountValue}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, discountValue: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <LabeledInput
              id="coupon-min"
              label="Min. belanja (Rp)"
              type="number"
              step="1"
              min="0"
              value={couponForm.minOrderAmount}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, minOrderAmount: event.target.value }))
              }
            />
            <LabeledInput
              id="coupon-max"
              label="Maks. diskon (Rp)"
              type="number"
              step="1"
              min="0"
              placeholder="Opsional"
              value={couponForm.maxDiscountAmount}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, maxDiscountAmount: event.target.value }))
              }
            />
            <LabeledInput
              id="coupon-quota"
              label="Kuota pakai"
              type="number"
              step="1"
              min="0"
              placeholder="Tanpa batas"
              value={couponForm.quota}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, quota: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="coupon-scope" className="text-[0.875rem] font-semibold">
                Cakupan channel
              </label>
              <select
                id="coupon-scope"
                value={couponForm.channelScope}
                onChange={(event) =>
                  setCouponForm((prev) => ({
                    ...prev,
                    channelScope: event.target.value as CouponChannelScope,
                  }))
                }
                className={SELECT_CLASS}
              >
                <option value="BOTH">Kasir & QR</option>
                <option value="POS">Khusus Kasir</option>
                <option value="QR">Khusus QR</option>
              </select>
            </div>
            <LabeledInput
              id="coupon-from"
              label="Berlaku dari"
              type="date"
              value={couponForm.validFrom}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, validFrom: event.target.value }))
              }
            />
            <LabeledInput
              id="coupon-until"
              label="Berlaku sampai"
              type="date"
              value={couponForm.validUntil}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, validUntil: event.target.value }))
              }
            />
          </div>
          <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
            <input
              type="checkbox"
              checked={couponForm.isActive}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, isActive: event.target.checked }))
              }
              className="h-5 w-5 accent-[var(--color-nav-active)]"
            />
            <span className="text-[0.875rem] font-medium">Kupon aktif digunakan</span>
          </label>
        </form>
      </Modal>

      {/* Modal Staff */}
      <Modal
        open={staffModalOpen}
        title={staffForm.id ? 'Ubah Data Staf' : 'Tambah Staf Baru'}
        onClose={() => setStaffModalOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setStaffModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" form="staff-form" variant="primary" disabled={savingStaff}>
              <span>{savingStaff ? 'Menyimpan...' : 'Simpan staf'}</span>
            </Button>
          </>
        }
      >
        <form id="staff-form" onSubmit={handleSaveStaff} noValidate className="space-y-4">
          {staffFormError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{staffFormError}</span>
            </div>
          ) : null}
          <LabeledInput
            id="staff-name"
            label="Nama lengkap"
            value={staffForm.name}
            onChange={(event) => setStaffForm((prev) => ({ ...prev, name: event.target.value }))}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="staff-role" className="text-[0.875rem] font-semibold">
              Peran
            </label>
            <select
              id="staff-role"
              value={staffForm.role}
              onChange={(event) =>
                setStaffForm((prev) => ({ ...prev, role: event.target.value as Role }))
              }
              className={SELECT_CLASS}
            >
              <option value="CASHIER">Kasir</option>
              <option value="BARISTA">Barista</option>
              <option value="KITCHEN">Dapur</option>
              <option value="OWNER">Pemilik</option>
            </select>
          </div>
          <LabeledInput
            id="staff-email"
            label="Email (opsional untuk staf PIN)"
            type="email"
            value={staffForm.email}
            onChange={(event) => setStaffForm((prev) => ({ ...prev, email: event.target.value }))}
          />
          <LabeledInput
            id="staff-password"
            label={staffForm.id ? 'Kata sandi baru (kosongkan bila tidak diubah)' : 'Kata sandi (opsional)'}
            type="password"
            value={staffForm.password}
            onChange={(event) =>
              setStaffForm((prev) => ({ ...prev, password: event.target.value }))
            }
          />
          <LabeledInput
            id="staff-pin"
            label={staffForm.id ? 'PIN baru (4-8 digit, kosongkan bila tetap)' : 'PIN (4-8 digit angka)'}
            type="password"
            inputMode="numeric"
            value={staffForm.pin}
            disabled={staffForm.clearPin}
            onChange={(event) => setStaffForm((prev) => ({ ...prev, pin: event.target.value }))}
          />
          {staffForm.id ? (
            <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
              <input
                type="checkbox"
                checked={staffForm.clearPin}
                onChange={(event) =>
                  setStaffForm((prev) => ({
                    ...prev,
                    clearPin: event.target.checked,
                    pin: event.target.checked ? '' : prev.pin,
                  }))
                }
                className="h-5 w-5 accent-[var(--color-nav-active)]"
              />
              <span className="text-[0.875rem] font-medium">Hapus PIN staf ini</span>
            </label>
          ) : null}
          <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
            <input
              type="checkbox"
              checked={staffForm.isActive}
              onChange={(event) =>
                setStaffForm((prev) => ({ ...prev, isActive: event.target.checked }))
              }
              className="h-5 w-5 accent-[var(--color-nav-active)]"
            />
            <span className="text-[0.875rem] font-medium">Akun staf aktif</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}
