import type {
  ReceiptPrintData,
  ReceiptPrintItem,
  StationTicketItem,
  StationTicketPrintData,
} from '../../../shared/escpos';
import type { OrderType, PaymentMethod, Station } from '../../../shared/types';
import type { KdsTicketDto, KdsTicketViewDto, OrderRecordDto } from '../api';
import { formatDateTimeWib } from '../format';
import { APP_NAME } from '../../../shared/brand';

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  QRIS_POS: 'Static QRIS',
  QRIS_TABLE: 'Table QRIS',
  CARD: 'Debit/credit card',
  TRANSFER: 'Bank transfer',
  GOFOOD_SETTLEMENT: 'GoFood settlement',
  GRABFOOD_SETTLEMENT: 'GrabFood settlement',
  SHOPEEFOOD_SETTLEMENT: 'ShopeeFood settlement',
};

const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  DINE_IN: 'Dine in',
  TAKEAWAY: 'Takeaway',
  DELIVERY: 'Delivery',
};

export interface OfflineComboComponentPrintItem {
  componentProductId?: string;
  componentName: string;
  variantLabels: string[];
  /** Component's own station, resolved from the catalog (see resolveOfflineComboComponentStations). */
  station?: Station;
  /** Units of this component inside one combo (combo_items.quantity). */
  qtyPerCombo?: number;
}

export interface OfflineCartPrintItem {
  productId?: string | null;
  name: string;
  station: Station;
  qty: number;
  unitPriceRp: number;
  variantsDeltaRp: number;
  selectedVariants: { name: string }[];
  comboSelections: OfflineComboComponentPrintItem[];
  notes: string;
}

/** Minimal catalog shape needed to route offline combo components to their stations. */
export interface ComboStationCatalogProduct {
  station: Station;
  comboItems: { productId: string; componentStation: Station; qty: number }[];
}

/**
 * Same shape as the server KDS view (`kdsService.formatComboTag`): "Combo <name>", or the name as-is
 * when it already starts with "Combo" or "Paket" (menu names stay in the outlet's own language).
 * The ESC/POS builder wraps it once as "[Combo ...]".
 */
export function formatStationComboTag(comboName: string | null | undefined): string | null {
  const trimmed = typeof comboName === 'string' ? comboName.trim() : '';
  if (!trimmed) return null;
  return /^(paket|combo)\b/i.test(trimmed) ? trimmed : `Combo ${trimmed}`;
}

/**
 * Offline cart combo components carry no station. Resolve each component's station (and its
 * per-combo quantity) from catalog product data by componentProductId, the way the server
 * expands combos (`products.station`, `combo_items.quantity`).
 */
export function resolveOfflineComboComponentStations(
  items: OfflineCartPrintItem[],
  productsById: ReadonlyMap<string, ComboStationCatalogProduct>,
): OfflineCartPrintItem[] {
  return items.map((item) => {
    if (item.comboSelections.length === 0) return item;
    const comboProduct = item.productId ? productsById.get(item.productId) : undefined;
    return {
      ...item,
      comboSelections: item.comboSelections.map((selection) => {
        const comboItem = selection.componentProductId
          ? comboProduct?.comboItems.find((ci) => ci.productId === selection.componentProductId)
          : undefined;
        const componentProduct = selection.componentProductId
          ? productsById.get(selection.componentProductId)
          : undefined;
        return {
          ...selection,
          station: componentProduct?.station ?? comboItem?.componentStation ?? 'NONE',
          qtyPerCombo: comboItem?.qty ?? 1,
        };
      }),
    };
  });
}

export interface OfflinePaymentPrintInput {
  method: PaymentMethod;
  amountRp: number;
  tenderRp?: number;
}

export interface OutletPrintMeta {
  name: string;
  address?: string;
  phone?: string;
}

function resolveLocationLabel(
  orderType: OrderType,
  tableLabel?: string | null,
  deliveryChannel?: string | null,
  externalOrderRef?: string | null,
): string {
  if (orderType === 'DINE_IN' && tableLabel?.trim()) {
    return tableLabel.trim();
  }
  if (orderType === 'DELIVERY') {
    const ch = deliveryChannel?.trim() || 'Delivery';
    const ref = externalOrderRef?.trim();
    return ref ? `${ch} (${ref})` : ch;
  }
  return ORDER_TYPE_LABELS[orderType];
}

export function buildReceiptPrintDataFromOrder(
  order: OrderRecordDto,
  outlet: OutletPrintMeta,
  cashierName?: string,
  tableLabel?: string | null,
): ReceiptPrintData {
  const parentNameById = new Map<string, string>();
  for (const item of order.items) {
    if (!item.comboParentItemId) {
      parentNameById.set(item.id, item.productName);
    }
  }

  const items: ReceiptPrintItem[] = order.items.map((item) => {
    const details: string[] = [];
    for (const v of item.variants) {
      details.push(v.name);
    }
    const parentName = item.comboParentItemId
      ? parentNameById.get(item.comboParentItemId)
      : undefined;

    return {
      name: item.productName,
      qty: item.qty,
      lineTotalRp: item.lineTotalRp,
      unitPriceRp: item.unitPriceRp + item.variantTotalDeltaRp,
      comboTag: parentName ? `Combo: ${parentName}` : null,
      details: details.length > 0 ? details : undefined,
      note: item.notes.trim() || undefined,
    };
  });

  const payments = order.payments.map((p) => ({
    label: PAYMENT_LABELS[p.method] ?? p.method,
    amountRp: p.method === 'CASH' ? (p.cashReceivedRp ?? p.amountRp) : p.amountRp,
  }));

  const changeRp = order.payments.reduce((sum, p) => sum + (p.cashChangeRp ?? 0), 0);

  return {
    outletName: outlet.name.trim() || APP_NAME,
    outletAddress: outlet.address?.trim() || undefined,
    outletPhone: outlet.phone?.trim() || undefined,
    orderNumber: order.orderNumber,
    timestampLabel: formatDateTimeWib(order.paidAt ?? order.createdAt),
    cashierName: cashierName?.trim() || undefined,
    locationLabel: resolveLocationLabel(
      order.orderType,
      tableLabel,
      order.deliveryChannel,
      order.externalOrderRef,
    ),
    customerName: order.customerName.trim() || undefined,
    items,
    subtotalRp: order.subtotalRp,
    discountRp: order.discountRp > 0 ? order.discountRp : undefined,
    serviceChargeRp: order.serviceChargeRp > 0 ? order.serviceChargeRp : undefined,
    serviceChargeLabel:
      order.serviceChargePct > 0 ? `Service ${order.serviceChargePct}%` : 'Service',
    taxRp: order.taxRp > 0 ? order.taxRp : undefined,
    taxLabel: order.taxPct > 0 ? `PB1 tax ${order.taxPct}%` : 'PB1 tax',
    totalRp: order.totalRp,
    payments: payments.length > 0 ? payments : [{ label: 'Coupon', amountRp: 0 }],
    changeRp: changeRp > 0 ? changeRp : undefined,
    notes: order.notes.trim() || undefined,
  };
}

export function buildReceiptPrintDataFromOffline(params: {
  outlet: OutletPrintMeta;
  orderNumber: string;
  createdAt: string;
  cashierName?: string;
  orderType: OrderType;
  deliveryChannel?: string | null;
  externalOrderRef?: string | null;
  tableLabel?: string | null;
  customerName?: string;
  orderNotes?: string;
  items: OfflineCartPrintItem[];
  subtotalRp: number;
  discountRp: number;
  serviceChargeRp: number;
  serviceChargePct: number;
  taxRp: number;
  taxPct: number;
  totalRp: number;
  payments: OfflinePaymentPrintInput[];
  changeRp: number;
}): ReceiptPrintData {
  const items: ReceiptPrintItem[] = params.items.map((item) => {
    const details: string[] = [];
    for (const v of item.selectedVariants) {
      details.push(v.name);
    }
    for (const combo of item.comboSelections) {
      const varSuffix =
        combo.variantLabels.length > 0 ? ` (${combo.variantLabels.join(', ')})` : '';
      details.push(`${combo.componentName}${varSuffix}`);
    }
    return {
      name: item.name,
      qty: item.qty,
      lineTotalRp: (item.unitPriceRp + item.variantsDeltaRp) * item.qty,
      unitPriceRp: item.unitPriceRp + item.variantsDeltaRp,
      details: details.length > 0 ? details : undefined,
      note: item.notes.trim() || undefined,
    };
  });

  const payments = params.payments.map((p) => ({
    label: PAYMENT_LABELS[p.method] ?? p.method,
    amountRp: p.method === 'CASH' ? (p.tenderRp ?? p.amountRp) : p.amountRp,
  }));

  return {
    outletName: params.outlet.name.trim() || APP_NAME,
    outletAddress: params.outlet.address?.trim() || undefined,
    outletPhone: params.outlet.phone?.trim() || undefined,
    orderNumber: params.orderNumber,
    timestampLabel: formatDateTimeWib(params.createdAt),
    cashierName: params.cashierName?.trim() || undefined,
    locationLabel: resolveLocationLabel(
      params.orderType,
      params.tableLabel,
      params.deliveryChannel,
      params.externalOrderRef,
    ),
    customerName: params.customerName?.trim() || undefined,
    items,
    subtotalRp: params.subtotalRp,
    discountRp: params.discountRp > 0 ? params.discountRp : undefined,
    serviceChargeRp: params.serviceChargeRp > 0 ? params.serviceChargeRp : undefined,
    serviceChargeLabel:
      params.serviceChargePct > 0 ? `Service ${params.serviceChargePct}%` : 'Service',
    taxRp: params.taxRp > 0 ? params.taxRp : undefined,
    taxLabel: params.taxPct > 0 ? `PB1 tax ${params.taxPct}%` : 'PB1 tax',
    totalRp: params.totalRp,
    payments: payments.length > 0 ? payments : [{ label: 'Coupon', amountRp: 0 }],
    changeRp: params.changeRp > 0 ? params.changeRp : undefined,
    notes: params.orderNotes?.trim() || undefined,
  };
}

export function buildStationTicketsFromOrder(
  order: OrderRecordDto,
  kdsTickets: KdsTicketDto[],
  tableLabel?: string | null,
): StationTicketPrintData[] {
  const locationLabel = resolveLocationLabel(
    order.orderType,
    tableLabel,
    order.deliveryChannel,
    order.externalOrderRef,
  );
  const timestampLabel = formatDateTimeWib(order.paidAt ?? order.createdAt);

  if (kdsTickets.length > 0) {
    return kdsTickets.map((ticket) => ({
      station: ticket.station,
      orderNumber: order.orderNumber,
      locationLabel,
      timestampLabel,
      customerName: order.customerName.trim() || undefined,
      orderNote: order.notes.trim() || undefined,
      items: ticket.items.map<StationTicketItem>((it) => ({
        // displayName already embeds "[Combo X]"; print the plain name and the tag once
        name: it.productName || it.displayName,
        qty: it.qty,
        comboTag: formatStationComboTag(it.comboParentName),
        details: it.variants.length > 0 ? it.variants : undefined,
        note: it.notes.trim() || undefined,
      })),
    }));
  }

  const byStation = new Map<'BAR' | 'KITCHEN', StationTicketItem[]>();
  for (const item of order.items) {
    if (item.station !== 'BAR' && item.station !== 'KITCHEN') continue;
    const list = byStation.get(item.station) ?? [];
    list.push({
      name: item.productName,
      qty: item.qty,
      details: item.variants.length > 0 ? item.variants.map((v) => v.name) : undefined,
      note: item.notes.trim() || undefined,
    });
    byStation.set(item.station, list);
  }

  return Array.from(byStation.entries()).map(([station, items]) => ({
    station,
    orderNumber: order.orderNumber,
    locationLabel,
    timestampLabel,
    customerName: order.customerName.trim() || undefined,
    orderNote: order.notes.trim() || undefined,
    items,
  }));
}

export function buildStationTicketsFromOffline(params: {
  orderNumber: string;
  createdAt: string;
  orderType: OrderType;
  deliveryChannel?: string | null;
  externalOrderRef?: string | null;
  tableLabel?: string | null;
  customerName?: string;
  orderNotes?: string;
  items: OfflineCartPrintItem[];
}): StationTicketPrintData[] {
  const byStation = new Map<'BAR' | 'KITCHEN', StationTicketItem[]>();
  const pushToStation = (station: Station | undefined, ticketItem: StationTicketItem) => {
    if (station !== 'BAR' && station !== 'KITCHEN') return;
    const list = byStation.get(station) ?? [];
    list.push(ticketItem);
    byStation.set(station, list);
  };

  for (const item of params.items) {
    if (item.comboSelections.length > 0) {
      // Match the online server path: the combo parent is not printed; each component goes to
      // its own station (NONE skipped), tagged with the combo name.
      const comboTag = formatStationComboTag(item.name);
      for (const component of item.comboSelections) {
        pushToStation(component.station, {
          name: component.componentName,
          qty: item.qty * (component.qtyPerCombo ?? 1),
          comboTag,
          details: component.variantLabels.length > 0 ? [...component.variantLabels] : undefined,
          note: undefined,
        });
      }
      continue;
    }

    const details: string[] = [];
    for (const v of item.selectedVariants) details.push(v.name);
    pushToStation(item.station, {
      name: item.name,
      qty: item.qty,
      details: details.length > 0 ? details : undefined,
      note: item.notes.trim() || undefined,
    });
  }

  const locationLabel = resolveLocationLabel(
    params.orderType,
    params.tableLabel,
    params.deliveryChannel,
    params.externalOrderRef,
  );
  const timestampLabel = formatDateTimeWib(params.createdAt);

  return Array.from(byStation.entries()).map(([station, items]) => ({
    station,
    orderNumber: params.orderNumber,
    locationLabel,
    timestampLabel,
    customerName: params.customerName?.trim() || undefined,
    orderNote: params.orderNotes?.trim() || undefined,
    items,
  }));
}

export function kdsTicketViewToPrintData(
  ticket: KdsTicketViewDto,
): StationTicketPrintData & { id: string } {
  return {
    id: ticket.id,
    station: ticket.station,
    orderNumber: ticket.orderNumber,
    locationLabel: ticket.locationLabel,
    timestampLabel: formatDateTimeWib(ticket.createdAt),
    items: ticket.items.map<StationTicketItem>((it) => ({
      name: it.name,
      qty: it.qty,
      comboTag: it.comboTag,
      details: it.variants.length > 0 ? it.variants : undefined,
      note: it.note.trim() || undefined,
    })),
  };
}
