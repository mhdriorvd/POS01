import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  DownloadSimple,
  PencilSimple,
  Plus,
  Printer,
  QrCode,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import { ApiError, catalogApi, type TableDto } from '../../lib/api';
import type { TableStatus } from '../../../shared/types';
import { countLabel } from '../../lib/format';
import { pageTitle } from '../../../shared/brand';

interface TableFormState {
  id: string | null;
  area: string;
  code: string;
  label: string;
  capacity: string;
  status: TableStatus;
  isActive: boolean;
}

const EMPTY_TABLE_FORM: TableFormState = {
  id: null,
  area: 'Indoor',
  code: '',
  label: '',
  capacity: '4',
  status: 'AVAILABLE',
  isActive: true,
};

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function TableQrPage() {
  const [tables, setTables] = useState<TableDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Create/edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState<TableFormState>(EMPTY_TABLE_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // QR preview modal
  const [qrTable, setQrTable] = useState<TableDto | null>(null);
  const [qrSvgText, setQrSvgText] = useState('');
  const [qrBlobUrl, setQrBlobUrl] = useState('');
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState('');

  // Regenerate QR token (inside the edit form, with an inline confirmation)
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regenError, setRegenError] = useState('');
  const [regeneratedTable, setRegeneratedTable] = useState<TableDto | null>(null);
  // The token section swaps its buttons, so focus is moved explicitly to the
  // button that replaces the one just pressed (keyboard users would land on <body>).
  const regenFocusIdRef = useRef<string | null>(null);

  useEffect(() => {
    const id = regenFocusIdRef.current;
    if (!id) return;
    regenFocusIdRef.current = null;
    document.getElementById(id)?.focus();
  }, [regenConfirmOpen, regeneratedTable]);

  useEffect(() => {
    document.title = pageTitle('Tables & QR');
  }, []);

  const loadTables = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await catalogApi.listTables(true);
      setTables(res.tables);
    } catch (err) {
      setError(getErrorMessage(err, "Couldn't load the table list from the server."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  // Clean up blob URL when changed or unmounted
  useEffect(() => {
    if (!qrSvgText) {
      setQrBlobUrl('');
      return;
    }
    const blob = new Blob([qrSvgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setQrBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [qrSvgText]);

  const areas = useMemo(() => {
    const unique = new Set<string>();
    for (const table of tables) {
      if (table.area.trim()) {
        unique.add(table.area.trim());
      }
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b, 'id-ID'));
  }, [tables]);

  const filteredTables = useMemo(() => {
    if (areaFilter === 'ALL') return tables;
    return tables.filter((table) => table.area.trim() === areaFilter);
  }, [tables, areaFilter]);

  const editingTable = formState.id
    ? tables.find((table) => table.id === formState.id) ?? null
    : null;

  function resetRegenState() {
    setRegenConfirmOpen(false);
    setRegenError('');
    setRegeneratedTable(null);
  }

  function openCreateModal() {
    setFormState(EMPTY_TABLE_FORM);
    setFormError('');
    resetRegenState();
    setFormOpen(true);
  }

  function openEditModal(table: TableDto) {
    setFormState({
      id: table.id,
      area: table.area,
      code: table.code,
      label: table.label,
      capacity: String(table.capacity),
      status: table.status,
      isActive: table.isActive,
    });
    setFormError('');
    resetRegenState();
    setFormOpen(true);
  }

  async function handleSaveTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');

    const code = formState.code.trim();
    const label = formState.label.trim();
    const area = formState.area.trim();
    const capacity = Number(formState.capacity);

    if (!code) return setFormError('Enter a table code.');
    if (!label) return setFormError('Enter a table label.');
    if (!Number.isInteger(capacity) || capacity <= 0) {
      return setFormError('Table capacity must be a whole number greater than 0.');
    }

    setSaving(true);
    try {
      if (formState.id) {
        await catalogApi.updateTable(formState.id, {
          area: area || undefined,
          code,
          label,
          capacity,
          status: formState.status,
          isActive: formState.isActive,
        });
        setBanner({ kind: 'success', text: `Table "${label}" updated.` });
      } else {
        await catalogApi.createTable({
          area: area || 'Indoor',
          code,
          label,
          capacity,
          isActive: formState.isActive,
        });
        setBanner({ kind: 'success', text: `Table "${label}" added.` });
      }
      setFormOpen(false);
      await loadTables();
    } catch (err) {
      setFormError(getErrorMessage(err, "Couldn't save the table."));
    } finally {
      setSaving(false);
    }
  }

  const openQrPreview = useCallback(async (table: TableDto) => {
    setQrTable(table);
    setQrSvgText('');
    setQrError('');
    setQrLoading(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
      const svg = await catalogApi.fetchTableQrSvg(table.id, origin);
      setQrSvgText(svg);
    } catch (err) {
      setQrError(getErrorMessage(err, "The server couldn't generate the QR image."));
    } finally {
      setQrLoading(false);
    }
  }, []);

  function handleDownloadSvg() {
    if (!qrTable || !qrBlobUrl) return;
    const anchor = document.createElement('a');
    anchor.href = qrBlobUrl;
    anchor.download = `qr-${qrTable.code}.svg`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  function handlePrintSticker() {
    if (!qrTable || !qrSvgText) return;
    const popup = window.open('', '_blank', 'width=480,height=640');
    if (!popup) {
      setBanner({
        kind: 'error',
        text: 'The browser blocked the print window. Allow pop-ups or use Download SVG.',
      });
      return;
    }
    popup.opener = null;

    const svgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvgText)}`;
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>QR sticker ${escapeHtml(qrTable.label)}</title>
  <style>
    body { font-family: 'Plus Jakarta Sans', system-ui, sans-serif; margin: 0; padding: 32px; display: flex; justify-content: center; color: #1C1917; }
    .sticker { border: 2px solid #1C1917; border-radius: 16px; padding: 28px; text-align: center; width: 320px; }
    .label { font-size: 28px; font-weight: 800; margin: 0 0 4px; }
    .meta { font-size: 14px; color: #57534E; margin: 0 0 18px; }
    img { width: 240px; height: 240px; display: block; margin: 0 auto 16px; }
    .hint { font-size: 14px; font-weight: 600; margin: 0; }
    .code { font-family: 'IBM Plex Mono', monospace; font-size: 13px; color: #57534E; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="sticker">
    <p class="label">${escapeHtml(qrTable.label)}</p>
    <p class="meta">Area: ${escapeHtml(qrTable.area || 'Main')}</p>
    <img src="${svgDataUri}" alt="QR code for ${escapeHtml(qrTable.label)}" />
    <p class="hint">Scan to see the menu and order</p>
    <p class="code">${escapeHtml(qrTable.code)}</p>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`;
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
  }

  async function handleConfirmRegenerate() {
    if (!formState.id) return;
    setRegenerating(true);
    setRegenError('');
    try {
      const res = await catalogApi.regenerateTableQr(formState.id);
      setBanner({
        kind: 'success',
        text: `New QR token for ${res.table.label} is active. Print a new sticker.`,
      });
      regenFocusIdRef.current = 'table-qr-regen-view';
      setRegenConfirmOpen(false);
      setRegeneratedTable(res.table);
      await loadTables();
    } catch (err) {
      setRegenError(getErrorMessage(err, "Couldn't update the QR token."));
    } finally {
      setRegenerating(false);
    }
  }

  function closeFormModal() {
    setFormOpen(false);
    resetRegenState();
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Tables & QR
          </h1>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Set table areas and capacity, preview table QR codes, download SVGs, print stickers, and rotate QR tokens when needed.
          </p>
        </div>
        <Button variant="primary" onClick={openCreateModal}>
          <Plus size={18} weight="regular" aria-hidden="true" />
          <span>Add table</span>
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
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-[var(--radius-sm)] px-3 text-[0.8125rem] font-semibold underline"
          >
            Close
          </button>
        </div>
      ) : null}

      {loading ? (
        <StateView status="loading" title="Loading tables..." />
      ) : error ? (
        <StateView
          status="error"
          title="Couldn't load the table list from the server."
          description={error}
          actionLabel="Try again"
          onAction={() => void loadTables()}
        />
      ) : tables.length === 0 ? (
        <StateView
          status="empty"
          title="No tables yet."
          description="Add your first table so the system can make QR stickers for customer orders."
          actionLabel="Add table"
          onAction={openCreateModal}
        />
      ) : (
        <>
          {areas.length > 0 ? (
            <div role="group" aria-label="Table area filter" className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={areaFilter === 'ALL'}
                onClick={() => setAreaFilter('ALL')}
                className={[
                  'pressable min-h-[48px] rounded-[var(--radius-md)] px-4 text-[0.875rem]',
                  areaFilter === 'ALL'
                    ? 'bg-[var(--color-ink)] font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]'
                    : 'bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
                ].join(' ')}
              >
                All areas
              </button>
              {areas.map((area) => (
                <button
                  key={area}
                  type="button"
                  aria-pressed={areaFilter === area}
                  onClick={() => setAreaFilter(area)}
                  className={[
                    'pressable min-h-[48px] rounded-[var(--radius-md)] px-4 text-[0.875rem]',
                    areaFilter === area
                      ? 'bg-[var(--color-ink)] font-bold text-[var(--color-on-ink)] hover:bg-[var(--color-ink-hover)]'
                      : 'bg-[var(--color-surface-subtle)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
                  ].join(' ')}
                >
                  {area}
                </button>
              ))}
            </div>
          ) : null}

          {filteredTables.length === 0 ? (
            <StateView
              status="empty"
              title="No tables in this area."
              description="Choose another area or show all areas again."
              actionLabel="Show all areas"
              onAction={() => setAreaFilter('ALL')}
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
              <table className="w-full min-w-[720px] border-collapse text-left text-[0.875rem]">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Table</th>
                    <th className="px-4 py-3">Area</th>
                    <th className="px-4 py-3 text-right">Capacity</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">QR token</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {filteredTables.map((table) => (
                    <tr key={table.id}>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{table.label}</p>
                        <p className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                          {table.code}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                        {table.area || 'Main'}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{countLabel(table.capacity, 'seat')}</td>
                      <td className="px-4 py-3">
                        {!table.isActive ? (
                          <span className="inline-flex rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-secondary)]">
                            Inactive
                          </span>
                        ) : table.status === 'OCCUPIED' ? (
                          <span className="inline-flex rounded-[var(--radius-xs)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-warning-text)]">
                            Occupied
                          </span>
                        ) : (
                          <span className="inline-flex rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-[0.8125rem] font-semibold text-[var(--color-text-primary)]">
                            Free
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                        {table.qrToken.slice(0, 8)}...
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button variant="secondary" onClick={() => void openQrPreview(table)}>
                            <QrCode size={16} weight="regular" aria-hidden="true" />
                            <span>View QR</span>
                          </Button>
                          <Button
                            variant="secondary"
                            aria-label={`Edit ${table.label}`}
                            onClick={() => openEditModal(table)}
                          >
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
        </>
      )}

      {/* Modal Add/Edit Table */}
      <Modal
        open={formOpen}
        title={formState.id ? 'Edit table' : 'New table'}
        onClose={closeFormModal}
        footer={
          <>
            <Button variant="secondary" onClick={closeFormModal}>
              Cancel
            </Button>
            <Button type="submit" form="table-form" variant="primary" disabled={saving}>
              <span>{saving ? 'Saving...' : 'Save table'}</span>
            </Button>
          </>
        }
      >
        <form id="table-form" onSubmit={handleSaveTable} noValidate className="space-y-4">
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
              id="table-code"
              label="Table code"
              placeholder="e.g. T01"
              value={formState.code}
              onChange={(event) => setFormState((prev) => ({ ...prev, code: event.target.value }))}
            />
            <LabeledInput
              id="table-label"
              label="Table label"
              placeholder="e.g. Table 01"
              value={formState.label}
              onChange={(event) => setFormState((prev) => ({ ...prev, label: event.target.value }))}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <LabeledInput
              id="table-area"
              label="Area"
              placeholder="Indoor, Outdoor, 2nd floor"
              value={formState.area}
              onChange={(event) => setFormState((prev) => ({ ...prev, area: event.target.value }))}
            />
            <LabeledInput
              id="table-capacity"
              label="Seats"
              type="number"
              step="1"
              min="1"
              value={formState.capacity}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, capacity: event.target.value }))
              }
            />
          </div>

          {formState.id ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="table-status" className="text-[0.875rem] font-semibold">
                Table status
              </label>
              <select
                id="table-status"
                value={formState.status}
                onChange={(event) =>
                  setFormState((prev) => ({
                    ...prev,
                    status: event.target.value as TableStatus,
                  }))
                }
                className="min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3.5 py-2 text-[0.9375rem]"
              >
                <option value="AVAILABLE">Free</option>
                <option value="OCCUPIED">Occupied</option>
              </select>
            </div>
          ) : null}

          <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
            <input
              type="checkbox"
              checked={formState.isActive}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, isActive: event.target.checked }))
              }
              className="h-5 w-5 accent-[var(--color-ink)]"
            />
            <span className="text-[0.875rem] font-medium">Available for cashier and QR orders</span>
          </label>

          {editingTable ? (
            <section
              aria-labelledby="table-qr-token-heading"
              className="space-y-3 border-t border-[var(--color-border-divider)] pt-4"
            >
              <div className="space-y-1">
                <h3 id="table-qr-token-heading" className="text-[0.875rem] font-semibold">
                  QR token
                </h3>
                <p className="text-[0.8125rem] text-[var(--color-text-secondary)]">
                  Current token{' '}
                  <span className="font-mono-code text-[var(--color-text-primary)]">
                    {editingTable.qrToken.slice(0, 8)}...
                  </span>
                  . Regenerate it only if the old sticker is lost, damaged, or misused.
                </p>
              </div>

              {regeneratedTable ? (
                <div
                  role="status"
                  className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] p-3"
                >
                  <p className="text-[0.875rem] text-[var(--color-text-primary)]">
                    The new token is active. The old sticker no longer works, so print a new sticker for <strong>{regeneratedTable.label}</strong>.
                  </p>
                  <Button
                    id="table-qr-regen-view"
                    variant="secondary"
                    onClick={() => {
                      closeFormModal();
                      void openQrPreview(regeneratedTable);
                    }}
                  >
                    <QrCode size={16} weight="regular" aria-hidden="true" />
                    <span>View new QR</span>
                  </Button>
                </div>
              ) : regenConfirmOpen ? (
                <div
                  role="group"
                  aria-labelledby="table-qr-regen-warning"
                  className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] p-3"
                >
                  <p
                    id="table-qr-regen-warning"
                    className="text-[0.875rem] leading-relaxed text-[var(--color-destructive-text)]"
                  >
                    The old QR token for <strong>{editingTable.label}</strong> stops working right away. Customers who scan the old sticker can't order until the new sticker is up.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      id="table-qr-regen-cancel"
                      variant="secondary"
                      onClick={() => {
                        regenFocusIdRef.current = 'table-qr-regen-trigger';
                        setRegenConfirmOpen(false);
                      }}
                    >
                      Keep current token
                    </Button>
                    <Button
                      variant="danger"
                      disabled={regenerating}
                      onClick={() => void handleConfirmRegenerate()}
                    >
                      <span>{regenerating ? 'Regenerating...' : 'Yes, regenerate token'}</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  id="table-qr-regen-trigger"
                  variant="secondary"
                  onClick={() => {
                    regenFocusIdRef.current = 'table-qr-regen-cancel';
                    setRegenConfirmOpen(true);
                  }}
                >
                  <ArrowsClockwise size={16} weight="regular" aria-hidden="true" />
                  <span>Regenerate QR token</span>
                </Button>
              )}

              {regenError ? (
                <p role="alert" className="text-[0.8125rem] font-medium text-[var(--color-destructive-text)]">
                  {regenError}
                </p>
              ) : null}
            </section>
          ) : null}
        </form>
      </Modal>

      {/* Modal QR Preview */}
      <Modal
        open={Boolean(qrTable)}
        title={qrTable ? `QR ${qrTable.label}` : 'QR preview'}
        onClose={() => {
          setQrTable(null);
          setQrSvgText('');
        }}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={!qrBlobUrl}
              onClick={handleDownloadSvg}
            >
              <DownloadSimple size={18} weight="regular" aria-hidden="true" />
              <span>Download SVG</span>
            </Button>
            <Button
              variant="primary"
              disabled={!qrSvgText}
              onClick={handlePrintSticker}
            >
              <Printer size={18} weight="regular" aria-hidden="true" />
              <span>Print sticker</span>
            </Button>
          </>
        }
      >
        {qrLoading ? (
          <StateView status="loading" title="Generating the QR code..." />
        ) : qrError ? (
          <StateView
            status="error"
            title="Couldn't load the QR code."
            description={qrError}
            actionLabel="Try again"
            onAction={() => qrTable && void openQrPreview(qrTable)}
          />
        ) : qrTable && qrBlobUrl ? (
          <div className="flex flex-col items-center space-y-4 text-center">
            {/* Literal white on purpose: a scannable QR needs pure white whatever the theme surface is. */}
            <div className="rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-white p-4">
              <img
                src={qrBlobUrl}
                alt={`QR code for ${qrTable.label}`}
                width={260}
                height={260}
                className="h-[260px] w-[260px] object-contain"
              />
            </div>
            <div className="space-y-1">
              <p className="text-[1.125rem] font-bold">{qrTable.label}</p>
              <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
                Area: {qrTable.area || 'Main'} | Code:{' '}
                <span className="font-mono-code">{qrTable.code}</span>
              </p>
              <p className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                Token: {qrTable.qrToken}
              </p>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
