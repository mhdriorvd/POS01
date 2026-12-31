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
import { pageTitle } from '../../../shared/brand';
import {
  MAX_STAND_COUNT,
  MIN_STAND_COUNT,
  STAND_COUNT_MESSAGE,
} from '../../../shared/stands';
import { PhotoUploadField } from './PhotoUploadField';

/** A QR code needs sharp edges to scan from a screen; 1200 px keeps a phone photo of it readable. */
const QRIS_PHOTO_MAX_SIDE = 1200;

type SettingsTab = 'coupons' | 'outlet' | 'tax' | 'channels' | 'staff';

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'coupons', label: 'Promo coupons' },
  { id: 'outlet', label: 'Outlet profile & QRIS' },
  { id: 'tax', label: 'Tax & service' },
  { id: 'channels', label: 'Delivery channels' },
  { id: 'staff', label: 'Staff & PIN' },
];

const ORDER_TYPE_ORDER: OrderType[] = ['DINE_IN', 'TAKEAWAY', 'DELIVERY'];
const OJOL_CHANNEL_ORDER: DeliveryChannelCode[] = [
  'GOFOOD',
  'GRABFOOD',
  'SHOPEEFOOD',
];

const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  DINE_IN: 'Dine in',
  TAKEAWAY: 'Takeaway',
  DELIVERY: 'Delivery',
};

const CHANNEL_LABELS: Record<DeliveryChannelCode, string> = {
  GOFOOD: 'GoFood',
  GRABFOOD: 'GrabFood',
  SHOPEEFOOD: 'ShopeeFood',
  CAFE_COURIER: 'Cafe courier',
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
  OWNER: 'Owner',
  CASHIER: 'Cashier',
  BARISTA: 'Barista',
  KITCHEN: 'Kitchen',
};

const SCOPE_LABELS: Record<CouponChannelScope, string> = {
  BOTH: 'Cashier & QR',
  POS: 'Cashier only',
  QR: 'QR only',
};

const SELECT_CLASS =
  'min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3.5 py-2 text-lead text-[var(--color-text-primary)]';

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
  const [standCountDraft, setStandCountDraft] = useState('');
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
    document.title = pageTitle('Coupons & settings');
  }, []);

  const loadCoupons = useCallback(async () => {
    setLoadingCoupons(true);
    setCouponsError('');
    try {
      const res = await catalogApi.listCoupons(true);
      setCoupons(res.coupons);
    } catch (err) {
      setCouponsError(getErrorMessage(err, "Couldn't load the coupon list from the server."));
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
      setStandCountDraft(String(res.outlet.standCount));
      setTaxRules(buildOrderedTaxRuleDrafts(res.taxRules));
      setChannels(buildOrderedChannelDrafts(res.deliveryChannels));
    } catch (err) {
      setSettingsError(getErrorMessage(err, "Couldn't load outlet settings from the server."));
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
      setUsersError(getErrorMessage(err, "Couldn't load the staff list from the server."));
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

    if (!code) return setCouponFormError('Enter a coupon code.');
    if (!name) return setCouponFormError('Enter a coupon name.');
    if (!Number.isInteger(discountValue) || discountValue <= 0) {
      return setCouponFormError('The discount value must be a whole number greater than 0.');
    }
    if (couponForm.discountType === 'PERCENT' && discountValue > 100) {
      return setCouponFormError("A percentage discount can't be more than 100.");
    }
    if (!Number.isInteger(minOrderAmount) || minOrderAmount < 0) {
      return setCouponFormError('The minimum spend must be a whole number of 0 or more.');
    }
    if (maxDiscountAmount !== null && (!Number.isInteger(maxDiscountAmount) || maxDiscountAmount < 0)) {
      return setCouponFormError('The maximum discount must be a whole number of 0 or more.');
    }
    if (quota !== null && (!Number.isInteger(quota) || quota < 0)) {
      return setCouponFormError('The quota must be a whole number of 0 or more.');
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
        setBanner({ kind: 'success', text: `Coupon "${code}" updated.` });
      } else {
        await catalogApi.createCoupon(payload);
        setBanner({ kind: 'success', text: `Coupon "${code}" added.` });
      }
      setCouponModalOpen(false);
      await loadCoupons();
    } catch (err) {
      setCouponFormError(getErrorMessage(err, "Couldn't save the coupon."));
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
        text: `Coupon "${coupon.code}" status updated.`,
      });
      await loadCoupons();
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, "Couldn't change the coupon status.") });
    }
  }

  // Outlet profile handler
  async function handleSaveOutlet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!outlet) return;
    setBanner(null);

    if (!outlet.name.trim()) {
      return setBanner({ kind: 'error', text: 'Enter the outlet name.' });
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
        text: 'The KDS SLA limit must be a whole number of minutes greater than 0.',
      });
    }
    const standCountRaw = standCountDraft.trim();
    const standCount = /^\d+$/.test(standCountRaw) ? Number(standCountRaw) : Number.NaN;
    if (
      !Number.isInteger(standCount) ||
      standCount < MIN_STAND_COUNT ||
      standCount > MAX_STAND_COUNT
    ) {
      return setBanner({ kind: 'error', text: STAND_COUNT_MESSAGE });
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
        standCount,
      });
      setOutlet(res.outlet);
      setOutletSlaDraft({
        warn: String(res.outlet.kdsSlaWarnMin),
        critical: String(res.outlet.kdsSlaCriticalMin),
      });
      setStandCountDraft(String(res.outlet.standCount));
      onOutletNameChange?.(res.outlet.name);
      setBanner({ kind: 'success', text: 'Outlet profile and QRIS settings saved.' });
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, "Couldn't save the outlet profile.") });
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
          text: `Service charge for ${ORDER_TYPE_LABELS[rule.orderType]} must be a number from 0 to 100.`,
        });
      }
      if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct > 100) {
        return setBanner({
          kind: 'error',
          text: `PB1 tax for ${ORDER_TYPE_LABELS[rule.orderType]} must be a number from 0 to 100.`,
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
      setBanner({ kind: 'success', text: 'Tax and service charge rules saved.' });
    } catch (err) {
      setBanner({ kind: 'error', text: getErrorMessage(err, "Couldn't save the tax rules.") });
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
          text: `Default markup for ${CHANNEL_LABELS[ch.channelCode]} must be a number of 0 or more.`,
        });
      }
      if (
        !Number.isFinite(commissionPct) ||
        commissionPct < 0 ||
        commissionPct > 100
      ) {
        return setBanner({
          kind: 'error',
          text: `Platform commission for ${CHANNEL_LABELS[ch.channelCode]} must be a number from 0 to 100.`,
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
        text: 'Delivery channel markup and commission saved.',
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, "Couldn't save the delivery channel settings."),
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

    if (!name) return setStaffFormError("Enter the staff member's name.");
    if (pin && !/^\d{4,8}$/.test(pin)) {
      return setStaffFormError('The PIN must be 4 to 8 digits.');
    }
    if (password && password.length < 6) {
      return setStaffFormError('The password needs at least 6 characters.');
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
        setBanner({ kind: 'success', text: `Staff "${name}" updated.` });
      } else {
        await authApi.createUser({
          name,
          role: staffForm.role,
          email: email || null,
          password: password || null,
          pin: pin || null,
          is_active: staffForm.isActive,
        });
        setBanner({ kind: 'success', text: `Staff "${name}" added.` });
      }
      setStaffModalOpen(false);
      await loadUsers();
    } catch (err) {
      setStaffFormError(getErrorMessage(err, "Couldn't save the staff member."));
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
        text: `Account status for "${user.name}" updated.`,
      });
      await loadUsers();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: getErrorMessage(err, "Couldn't change the staff member's status."),
      });
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-heading font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Coupons & settings
          </h1>
        </div>
        {activeTab === 'coupons' ? (
          <Button variant="primary" onClick={openCreateCoupon}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Add coupon</span>
          </Button>
        ) : activeTab === 'staff' ? (
          <Button variant="primary" onClick={openCreateStaff}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Add staff</span>
          </Button>
        ) : null}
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

      <div role="tablist" aria-label="Settings sections" className="flex flex-wrap gap-2">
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

      {/* Tab 1: Kupon */}
      {activeTab === 'coupons' ? (
        <section
          id="settings-panel-coupons"
          role="tabpanel"
          aria-labelledby="settings-tab-coupons"
          tabIndex={0}
        >
          {loadingCoupons ? (
            <StateView status="loading" title="Loading coupons..." />
          ) : couponsError ? (
            <StateView
              status="error"
              title="Couldn't load coupons."
              description={couponsError}
              actionLabel="Try again"
              onAction={() => void loadCoupons()}
            />
          ) : coupons.length === 0 ? (
            <StateView
              status="empty"
              title="No promo coupons yet."
              description="Coupons work for cashier and QR orders."
              actionLabel="Add coupon"
              onAction={openCreateCoupon}
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
              <table className="w-full min-w-[780px] border-collapse text-left text-body">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-meta font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Code & name</th>
                    <th className="px-4 py-3 text-right">Discount</th>
                    <th className="px-4 py-3 text-right">Min. spend</th>
                    <th className="px-4 py-3">Scope</th>
                    <th className="px-4 py-3 text-right">Quota used</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {coupons.map((coupon) => (
                    <tr key={coupon.id}>
                      <td className="px-4 py-3">
                        <p className="font-mono-code font-bold text-[var(--color-text-primary)]">
                          {coupon.code}
                        </p>
                        <p className="text-meta text-[var(--color-text-secondary)]">
                          {coupon.name}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        {coupon.discountType === 'PERCENT'
                          ? `${coupon.discountValue}%`
                          : formatRupiah(coupon.discountValue)}
                        {coupon.maxDiscountAmount !== null ? (
                          <p className="text-meta font-normal text-[var(--color-text-secondary)]">
                            Max {formatRupiah(coupon.maxDiscountAmount)}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatRupiah(coupon.minOrderAmount)}
                      </td>
                      <td className="px-4 py-3">{SCOPE_LABELS[coupon.channelScope]}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {coupon.usedCount} / {coupon.quota !== null ? coupon.quota : 'No limit'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            coupon.isActive
                              ? 'rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-primary)]'
                              : 'rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-secondary)]'
                          }
                        >
                          {coupon.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="secondary"
                            onClick={() => void handleToggleCoupon(coupon)}
                          >
                            {coupon.isActive ? 'Deactivate' : 'Activate'}
                          </Button>
                          <Button variant="secondary" onClick={() => openEditCoupon(coupon)}>
                            <PencilSimple size={16} weight="regular" aria-hidden="true" />
                            <span>Edit</span>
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
            <StateView status="loading" title="Loading outlet profile..." />
          ) : settingsError || !outlet ? (
            <StateView
              status="error"
              title="Couldn't load the outlet profile."
              description={settingsError}
              actionLabel="Try again"
              onAction={() => void loadSettings()}
            />
          ) : (
            <form
              onSubmit={handleSaveOutlet}
              noValidate
              className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
            >
              <h2 className="text-title font-bold">Outlet profile & static QRIS</h2>

              <LabeledInput
                id="outlet-name"
                label="Outlet name"
                value={outlet.name}
                onChange={(event) => setOutlet({ ...outlet, name: event.target.value })}
              />
              <LabeledInput
                id="outlet-address"
                label="Address"
                value={outlet.address}
                onChange={(event) => setOutlet({ ...outlet, address: event.target.value })}
              />
              <LabeledInput
                id="outlet-phone"
                label="Phone number"
                value={outlet.phone}
                onChange={(event) => setOutlet({ ...outlet, phone: event.target.value })}
              />
              <LabeledInput
                id="outlet-logo"
                label="Cafe logo URL (optional)"
                placeholder="https://... or /logo.svg"
                value={outlet.logoUrl ?? ''}
                onChange={(event) => setOutlet({ ...outlet, logoUrl: event.target.value })}
              />
              <PhotoUploadField
                value={outlet.staticQrisUrl ?? ''}
                onChange={(staticQrisUrl) => setOutlet({ ...outlet, staticQrisUrl: staticQrisUrl || null })}
                upload={async (photo) => (await settingsApi.uploadQrisPhoto(photo)).staticQrisUrl}
                label="Cafe QRIS"
                hint="Shown in the cashier payment popup when QRIS is chosen, and to guests paying from the table QR menu. Use the QRIS image from your bank or payment app."
                alt="Cafe QRIS"
                uploadLabel="Upload QRIS photo"
                changeLabel="Change QRIS photo"
                removeLabel="Remove QRIS"
                maxSide={QRIS_PHOTO_MAX_SIDE}
                previewSizeClass="h-[12rem] w-[12rem]"
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <LabeledInput
                  id="outlet-sla-warn"
                  label="KDS SLA warning (minutes)"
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
                  label="KDS SLA critical limit (minutes)"
                  type="number"
                  step="1"
                  min="1"
                  value={outletSlaDraft.critical}
                  onChange={(event) =>
                    setOutletSlaDraft((prev) => ({ ...prev, critical: event.target.value }))
                  }
                />
              </div>

              <LabeledInput
                id="outlet-stand-count"
                label="Number stands"
                inputMode="numeric"
                autoComplete="off"
                hint={`How many numbered stands the cashier hands out for dine-in orders (${MIN_STAND_COUNT} to ${MAX_STAND_COUNT}).`}
                value={standCountDraft}
                onChange={(event) => setStandCountDraft(event.target.value)}
              />

              <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
                <input
                  type="checkbox"
                  checked={outlet.demoPaymentEnabled}
                  onChange={(event) =>
                    setOutlet({ ...outlet, demoPaymentEnabled: event.target.checked })
                  }
                  className="h-5 w-5 accent-[var(--color-ink)]"
                />
                <span className="text-body font-semibold">
                  Turn on payment simulation mode (demo)
                </span>
              </label>

              <Button type="submit" variant="primary" disabled={savingOutlet}>
                <span>{savingOutlet ? 'Saving...' : 'Save outlet profile'}</span>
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
            <StateView status="loading" title="Loading tax rules..." />
          ) : settingsError ? (
            <StateView
              status="error"
              title="Couldn't load the tax rules."
              description={settingsError}
              actionLabel="Try again"
              onAction={() => void loadSettings()}
            />
          ) : (
            <form
              onSubmit={handleSaveTax}
              noValidate
              className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
            >
              <h2 className="text-title font-bold">PB1 tax & service charge by order type</h2>

              <div className="space-y-4">
                {taxRules.map((rule) => (
                  <div
                    key={rule.orderType}
                    className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                  >
                    <p className="text-lead font-bold">{ORDER_TYPE_LABELS[rule.orderType]}</p>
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
                        label="PB1 tax (%)"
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
                        className="h-5 w-5 accent-[var(--color-ink)]"
                      />
                      <span className="text-body">
                        Calculate PB1 tax after adding the service charge
                      </span>
                    </label>
                  </div>
                ))}
              </div>

              <Button type="submit" variant="primary" disabled={savingTax}>
                <span>{savingTax ? 'Saving...' : 'Save tax rules'}</span>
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
            <StateView status="loading" title="Loading delivery channel settings..." />
          ) : settingsError ? (
            <StateView
              status="error"
              title="Couldn't load the delivery channel settings."
              description={settingsError}
              actionLabel="Try again"
              onAction={() => void loadSettings()}
            />
          ) : (
            <form
              onSubmit={handleSaveChannels}
              noValidate
              className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
            >
              <h2 className="text-title font-bold">Delivery channel markup & commission</h2>
              <p className="text-body text-[var(--color-text-secondary)]">
                You can set per-channel menu prices on the Menu & recipes page. Menus without one use this default markup.
              </p>

              <div className="space-y-4">
                {channels.map((ch) => (
                  <div
                    key={ch.channelCode}
                    className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-lead font-bold">
                        {CHANNEL_LABELS[ch.channelCode]} ({formatDraftPctForHeading(ch.defaultMarkupPct)} markup /{' '}
                        {formatDraftPctForHeading(ch.commissionPct)} commission)
                      </p>
                      <label className="flex min-h-[48px] items-center gap-2 text-body font-semibold">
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
                          className="h-5 w-5 accent-[var(--color-ink)]"
                        />
                        <span>Active</span>
                      </label>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <LabeledInput
                        id={`ch-name-${ch.channelCode}`}
                        label="Display name"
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
                        label="Default markup (%)"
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
                        label="Platform commission (%)"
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
                <span>{savingChannels ? 'Saving...' : 'Save channel settings'}</span>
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
            <StateView status="loading" title="Loading staff..." />
          ) : usersError ? (
            <StateView
              status="error"
              title="Couldn't load the staff list."
              description={usersError}
              actionLabel="Try again"
              onAction={() => void loadUsers()}
            />
          ) : users.length === 0 ? (
            <StateView
              status="empty"
              title="No staff accounts yet."
              description="Staff switch in with a PIN at the cashier."
              actionLabel="Add staff"
              onAction={openCreateStaff}
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
              <table className="w-full min-w-[700px] border-collapse text-left text-body">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-meta font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Staff name</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">PIN</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {users.map((user) => (
                    <tr key={user.id}>
                      <td className="px-4 py-3 font-semibold">{user.name}</td>
                      <td className="px-4 py-3">{ROLE_LABELS[user.role]}</td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                        {user.email ?? 'PIN only'}
                      </td>
                      <td className="px-4 py-3">
                        {user.has_pin ? (
                          <span className="rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-primary)]">
                            Set
                          </span>
                        ) : (
                          <span className="text-meta text-[var(--color-text-secondary)]">
                            None
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            user.is_active
                              ? 'rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-primary)]'
                              : 'rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-secondary)]'
                          }
                        >
                          {user.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="secondary"
                            onClick={() => void handleToggleStaffActive(user)}
                          >
                            {user.is_active ? 'Deactivate' : 'Activate'}
                          </Button>
                          <Button variant="secondary" onClick={() => openEditStaff(user)}>
                            <PencilSimple size={16} weight="regular" aria-hidden="true" />
                            <span>Edit</span>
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
        title={couponForm.id ? 'Edit promo coupon' : 'New coupon'}
        onClose={() => setCouponModalOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCouponModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="coupon-form" variant="primary" disabled={savingCoupon}>
              <span>{savingCoupon ? 'Saving...' : 'Save coupon'}</span>
            </Button>
          </>
        }
      >
        <form id="coupon-form" onSubmit={handleSaveCoupon} noValidate className="space-y-4">
          {couponFormError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-body font-semibold text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{couponFormError}</span>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <LabeledInput
              id="coupon-code"
              label="Coupon code"
              placeholder="PAGI10"
              value={couponForm.code}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, code: event.target.value }))
              }
            />
            <LabeledInput
              id="coupon-name"
              label="Promo name"
              placeholder="Morning discount 10%"
              value={couponForm.name}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, name: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="coupon-type" className="text-body font-semibold">
                Discount type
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
                <option value="PERCENT">Percent (%)</option>
                <option value="FIXED">Fixed amount (Rp)</option>
              </select>
            </div>
            <LabeledInput
              id="coupon-value"
              label={
                couponForm.discountType === 'PERCENT' ? 'Discount value (%)' : 'Discount value (Rp)'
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
              label="Min. spend (Rp)"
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
              label="Max. discount (Rp)"
              type="number"
              step="1"
              min="0"
              placeholder="Optional"
              value={couponForm.maxDiscountAmount}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, maxDiscountAmount: event.target.value }))
              }
            />
            <LabeledInput
              id="coupon-quota"
              label="Usage quota"
              type="number"
              step="1"
              min="0"
              placeholder="No limit"
              value={couponForm.quota}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, quota: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="coupon-scope" className="text-body font-semibold">
                Channel scope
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
                <option value="BOTH">Cashier & QR</option>
                <option value="POS">Cashier only</option>
                <option value="QR">QR only</option>
              </select>
            </div>
            <LabeledInput
              id="coupon-from"
              label="Valid from"
              type="date"
              value={couponForm.validFrom}
              onChange={(event) =>
                setCouponForm((prev) => ({ ...prev, validFrom: event.target.value }))
              }
            />
            <LabeledInput
              id="coupon-until"
              label="Valid until"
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
              className="h-5 w-5 accent-[var(--color-ink)]"
            />
            <span className="text-body font-semibold">Coupon is active</span>
          </label>
        </form>
      </Modal>

      {/* Modal Staff */}
      <Modal
        open={staffModalOpen}
        title={staffForm.id ? 'Edit staff' : 'New staff'}
        onClose={() => setStaffModalOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setStaffModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="staff-form" variant="primary" disabled={savingStaff}>
              <span>{savingStaff ? 'Saving...' : 'Save staff'}</span>
            </Button>
          </>
        }
      >
        <form id="staff-form" onSubmit={handleSaveStaff} noValidate className="space-y-4">
          {staffFormError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-body font-semibold text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{staffFormError}</span>
            </div>
          ) : null}
          <LabeledInput
            id="staff-name"
            label="Full name"
            value={staffForm.name}
            onChange={(event) => setStaffForm((prev) => ({ ...prev, name: event.target.value }))}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="staff-role" className="text-body font-semibold">
              Role
            </label>
            <select
              id="staff-role"
              value={staffForm.role}
              onChange={(event) =>
                setStaffForm((prev) => ({ ...prev, role: event.target.value as Role }))
              }
              className={SELECT_CLASS}
            >
              <option value="CASHIER">Cashier</option>
              <option value="BARISTA">Barista</option>
              <option value="KITCHEN">Kitchen</option>
              <option value="OWNER">Owner</option>
            </select>
          </div>
          <LabeledInput
            id="staff-email"
            label="Email (optional for PIN-only staff)"
            type="email"
            value={staffForm.email}
            onChange={(event) => setStaffForm((prev) => ({ ...prev, email: event.target.value }))}
          />
          <LabeledInput
            id="staff-password"
            label={staffForm.id ? 'New password (leave blank to keep it)' : 'Password (optional)'}
            type="password"
            value={staffForm.password}
            onChange={(event) =>
              setStaffForm((prev) => ({ ...prev, password: event.target.value }))
            }
          />
          <LabeledInput
            id="staff-pin"
            label={staffForm.id ? 'New PIN (4-8 digits, leave blank to keep it)' : 'PIN (4-8 digits)'}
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
                className="h-5 w-5 accent-[var(--color-ink)]"
              />
              <span className="text-body font-semibold">Remove this staff member's PIN</span>
            </label>
          ) : null}
          <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
            <input
              type="checkbox"
              checked={staffForm.isActive}
              onChange={(event) =>
                setStaffForm((prev) => ({ ...prev, isActive: event.target.checked }))
              }
              className="h-5 w-5 accent-[var(--color-ink)]"
            />
            <span className="text-body font-semibold">Staff account is active</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}
