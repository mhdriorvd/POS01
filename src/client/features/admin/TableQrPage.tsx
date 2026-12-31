import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  DownloadSimple,
  PencilSimple,
  Plus,
  Printer,
  QrCode,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { FilterChips } from '../../components/ui/FilterChips';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import { ApiError, catalogApi, type TableAreaDto, type TableDto } from '../../lib/api';
import { pageTitle } from '../../../shared/brand';
import { tableCodeNumber } from '../../../shared/tableCodes';
import {
  TableAreaDeleteDialog,
  TableAreaFormModal,
  TableAreasPanel,
} from './TableAreasPanel';
import { buildStickerSheetHtml } from './tableStickers';

type TableTab = 'tables' | 'areas';

const TABLE_TABS: { id: TableTab; label: string }[] = [
  { id: 'tables', label: 'Tables' },
  { id: 'areas', label: 'Areas' },
];

const SELECT_CLASS =
  'min-h-[48px] w-full rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] px-3.5 py-2 text-lead text-[var(--color-text-primary)] disabled:cursor-not-allowed disabled:opacity-60';

// The code is not in the form: the server makes it from the area (IND-01), and it cannot be changed.
interface TableFormState {
  id: string | null;
  area: string;
  label: string;
  isActive: boolean;
}

const EMPTY_TABLE_FORM: TableFormState = {
  id: null,
  area: '',
  label: '',
  isActive: true,
};

const PRINT_BLOCKED_TEXT = 'The browser blocked the print window. Allow pop-ups or use Download SVG.';

// Shown in the print window while the QR images are fetched. Plain and unstyled: it is gone in a moment.
const PREPARING_STICKERS_HTML =
  '<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>QR stickers</title></head>' +
  '<body style="font-family: system-ui, sans-serif; padding: 32px;"><p>Preparing QR stickers...</p></body></html>';

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/** Area names match whatever their letter case, as the server counts them. */
function sameArea(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * The label a new table in this area starts with: the area's name and the number in the code it will get,
 * with no leading zero ("Indoor 9" for IND-09). Empty when that number cannot be read, rather than a guess.
 */
function suggestedLabel(area: TableAreaDto | undefined): string {
  if (!area) return '';
  const number = tableCodeNumber(area.nextCode, area.codePrefix);
  return number === null ? '' : `${area.name} ${number}`;
}

export function TableQrPage() {
  const [activeTab, setActiveTab] = useState<TableTab>('tables');
  const tabRefs = useRef<Partial<Record<TableTab, HTMLButtonElement | null>>>({});
  const [tables, setTables] = useState<TableDto[]>([]);
  const [areas, setAreas] = useState<TableAreaDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [printingAll, setPrintingAll] = useState(false);

  // Create/edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [formState, setFormState] = useState<TableFormState>(EMPTY_TABLE_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // The area of the last table saved here, by id so a rename keeps it. Page state only: it is gone
  // when the owner leaves the page, and only a saved table sets it, not a cancelled form.
  const [lastAreaId, setLastAreaId] = useState<string | null>(null);

  // Delete table: opened from the Edit form, and answered in its own dialog
  const [deleteTarget, setDeleteTarget] = useState<TableDto | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  // Area form and delete confirmation: each is mounted while it is open
  const [areaForm, setAreaForm] = useState<{ area: TableAreaDto | null } | null>(null);
  const [deleteAreaTarget, setDeleteAreaTarget] = useState<TableAreaDto | null>(null);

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

  // `nextAreaFilter` is set in the same update as the new lists, so the filter never points at a
  // name the list on screen does not have yet (a renamed area, while its reload is on the way).
  const loadAll = useCallback(async (nextAreaFilter?: string) => {
    setLoading(true);
    setError('');
    try {
      const [tableRes, areaRes] = await Promise.all([
        catalogApi.listTables(true),
        catalogApi.listTableAreas(),
      ]);
      setTables(tableRes.tables);
      setAreas(areaRes.areas);
      if (nextAreaFilter !== undefined) {
        setAreaFilter(nextAreaFilter);
      }
    } catch (err) {
      setError(getErrorMessage(err, "Couldn't load the table list from the server."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  const filteredTables = useMemo(() => {
    if (areaFilter === 'ALL') return tables;
    return tables.filter((table) => sameArea(table.area, areaFilter));
  }, [tables, areaFilter]);

  // All, then the areas (A to Z, as the API lists them) that have a table listed under them (inactive tables
  // included, as the list shows them). A chosen area whose last table just moved away stays as a
  // chip, so the filter is still visible and can be changed.
  const areaChips = useMemo(
    () => [
      { value: 'ALL', label: 'All', count: tables.length },
      ...areas
        .map((area) => ({
          value: area.name,
          label: area.name,
          count: tables.filter((table) => sameArea(table.area, area.name)).length,
        }))
        .filter((chip) => chip.count > 0 || sameArea(chip.value, areaFilter)),
    ],
    [areas, areaFilter, tables],
  );

  // Print all stickers covers the active tables of the area on screen.
  const printableTables = useMemo(
    () => filteredTables.filter((table) => table.isActive),
    [filteredTables],
  );

  const editingTable = formState.id
    ? tables.find((table) => table.id === formState.id) ?? null
    : null;

  // The areas a new table can be put in: the active ones, A to Z. A table that is made stays in its
  // area for good, so the Edit form has no list to choose from.
  const areaOptions = useMemo(
    () => areas.filter((area) => area.isActive).map((area) => ({ value: area.name, label: area.name })),
    [areas],
  );

  // The code the New table form says the table will get: the next number of the chosen area.
  const nextCode = useMemo(
    () => areas.find((area) => sameArea(area.name, formState.area))?.nextCode ?? '',
    [areas, formState.area],
  );

  // A new table has no label to type until its area is chosen: the label is made from the area.
  const labelWaitsForArea = !editingTable && !formState.area;

  const labelField = (
    <LabeledInput
      id="table-label"
      label="Table label"
      value={formState.label}
      disabled={labelWaitsForArea}
      hint={labelWaitsForArea ? 'Choose an area first.' : undefined}
      onChange={(event) => setFormState((prev) => ({ ...prev, label: event.target.value }))}
    />
  );

  function resetRegenState() {
    setRegenConfirmOpen(false);
    setRegenError('');
    setRegeneratedTable(null);
  }

  function openCreateArea() {
    setAreaForm({ area: null });
  }

  function openCreateModal() {
    const activeAreas = areas.filter((area) => area.isActive);
    // No area to put the table in yet: start with the area, like Add add-on does with no add-on category.
    if (activeAreas.length === 0) {
      setActiveTab('areas');
      openCreateArea();
      return;
    }
    // The owner picks the area first. Only the area of the table saved just before is already chosen
    // (Indoor 9, Indoor 10, Indoor 11 in a row), and only while it is still on offer.
    const remembered = lastAreaId ? activeAreas.find((area) => area.id === lastAreaId) : undefined;
    setFormState({
      ...EMPTY_TABLE_FORM,
      area: remembered?.name ?? '',
      label: suggestedLabel(remembered),
    });
    setFormError('');
    resetRegenState();
    setFormOpen(true);
  }

  function openEditModal(table: TableDto) {
    setFormState({
      id: table.id,
      area: areas.find((area) => sameArea(area.name, table.area))?.name ?? table.area,
      label: table.label,
      isActive: table.isActive,
    });
    setFormError('');
    resetRegenState();
    setFormOpen(true);
  }

  // The label follows the area while it is still the pre-fill (or empty); a label the owner typed stays.
  function handleAreaChange(areaName: string) {
    setFormState((prev) => {
      const pickedBefore = areas.find((area) => sameArea(area.name, prev.area));
      const picked = areas.find((area) => sameArea(area.name, areaName));
      const untouched = prev.label === '' || prev.label === suggestedLabel(pickedBefore);
      return { ...prev, area: areaName, label: untouched ? suggestedLabel(picked) : prev.label };
    });
  }

  async function handleSaveTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');

    const label = formState.label.trim();
    const area = formState.area.trim();

    // The area is asked for first: with none chosen the label is off, so it would always be empty.
    if (!formState.id && !area) return setFormError('Choose an area from the list.');
    if (!label) return setFormError('Enter a table label.');

    setSaving(true);
    try {
      if (formState.id) {
        // Neither the area nor the code is sent: both are fixed once the table is made.
        await catalogApi.updateTable(formState.id, {
          label,
          isActive: formState.isActive,
        });
        setBanner({ kind: 'success', text: `Table "${label}" updated.` });
      } else {
        const savedAreaId = areas.find((item) => sameArea(item.name, area))?.id ?? null;
        await catalogApi.createTable({
          area,
          label,
          isActive: formState.isActive,
        });
        setLastAreaId(savedAreaId);
        setBanner({ kind: 'success', text: `Table "${label}" added.` });
      }
      setFormOpen(false);
      await loadAll();
    } catch (err) {
      setFormError(getErrorMessage(err, "Couldn't save the table."));
    } finally {
      setSaving(false);
    }
  }

  function handleAreaSaved(message: string, saved: TableAreaDto, previousName: string | null) {
    setBanner({ kind: 'success', text: message });
    setAreaForm(null);
    // The filter follows a renamed area, once the reload brings the new name.
    const renamedFilter = previousName && sameArea(areaFilter, previousName) ? saved.name : undefined;
    void loadAll(renamedFilter);
  }

  function handleAreaDeleted(area: TableAreaDto) {
    setBanner({ kind: 'success', text: `Area "${area.name}" deleted.` });
    setDeleteAreaTarget(null);
    // A deleted area cannot stay the filter.
    void loadAll(sameArea(areaFilter, area.name) ? 'ALL' : undefined);
  }

  function handleAreaDeleteFailed(message: string) {
    setBanner({ kind: 'error', text: message });
    setDeleteAreaTarget(null);
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % TABLE_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABLE_TABS.length) % TABLE_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABLE_TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const targetTab = TABLE_TABS[nextIndex];
    setActiveTab(targetTab.id);
    tabRefs.current[targetTab.id]?.focus();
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
      setBanner({ kind: 'error', text: PRINT_BLOCKED_TEXT });
      return;
    }
    popup.opener = null;

    const html = buildStickerSheetHtml(
      [{ label: qrTable.label, area: qrTable.area, code: qrTable.code, svgText: qrSvgText }],
      `QR sticker ${qrTable.label}`,
    );
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
  }

  async function handlePrintAllStickers() {
    if (printingAll || printableTables.length === 0) return;
    // The window opens here, before any await, so the browser still counts it as the click's doing.
    const popup = window.open('', '_blank', 'width=900,height=700');
    if (!popup) {
      setBanner({ kind: 'error', text: PRINT_BLOCKED_TEXT });
      return;
    }
    popup.opener = null;
    popup.document.open();
    popup.document.write(PREPARING_STICKERS_HTML);
    popup.document.close();

    const toPrint = printableTables;
    const origin = window.location.origin;
    setBanner(null);
    setPrintingAll(true);
    try {
      const svgs = await Promise.all(
        toPrint.map((table) => catalogApi.fetchTableQrSvg(table.id, origin)),
      );
      // Closed while waiting: nothing left to write to.
      if (popup.closed) return;
      const html = buildStickerSheetHtml(
        toPrint.map((table, index) => ({
          label: table.label,
          area: table.area,
          code: table.code,
          svgText: svgs[index],
        })),
        'QR stickers',
      );
      popup.document.open();
      popup.document.write(html);
      popup.document.close();
    } catch (err) {
      popup.close();
      setBanner({
        kind: 'error',
        text: `Couldn't prepare the QR stickers. ${getErrorMessage(err, 'Try again in a moment.')}`,
      });
    } finally {
      setPrintingAll(false);
    }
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
      await loadAll();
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

  // The confirmation opens over the Edit form, so Cancel or Escape leaves the form as it was, with
  // what was typed in it.
  function openDeleteConfirm() {
    if (!editingTable) return;
    setDeleteTarget(editingTable);
    setDeleteError('');
  }

  function closeDeleteConfirm() {
    setDeleteTarget(null);
    setDeleteError('');
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    const gone = deleteTarget;
    setDeleting(true);
    setDeleteError('');
    try {
      await catalogApi.deleteTable(gone.id);
      // The area stays the filter while it still has tables; its last one going takes us back to All.
      const areaStillListed =
        areaFilter === 'ALL' ||
        tables.some((table) => table.id !== gone.id && sameArea(table.area, areaFilter));
      closeDeleteConfirm();
      closeFormModal();
      setBanner({ kind: 'success', text: `Table "${gone.label}" deleted.` });
      await loadAll(areaStillListed ? undefined : 'ALL');
    } catch (err) {
      // A table with an open order answers 409 with its reason; it is shown here, in the dialog.
      setDeleteError(getErrorMessage(err, "Couldn't delete the table."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-border-divider)] pb-4">
        <div className="space-y-1">
          <h1 className="text-heading font-extrabold tracking-tight text-[var(--color-text-primary)]">
            Tables & QR
          </h1>
          <p className="text-body text-[var(--color-text-secondary)]">
            Print a QR sticker for each table.
          </p>
        </div>
        {/* The add button follows the open tab, like on Menu & recipes */}
        {activeTab === 'tables' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={printingAll || printableTables.length === 0}
              onClick={() => void handlePrintAllStickers()}
            >
              <Printer size={18} weight="regular" aria-hidden="true" />
              <span>Print all stickers</span>
            </Button>
            {/* Off while the lists load: before the first load there are no areas (it would open New area),
                and during a reload they still hold the old next numbers (a label that repeats one). */}
            <Button variant="primary" disabled={loading} onClick={openCreateModal}>
              <Plus size={18} weight="regular" aria-hidden="true" />
              <span>Add table</span>
            </Button>
          </div>
        ) : (
          <Button variant="primary" onClick={openCreateArea}>
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Add area</span>
          </Button>
        )}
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

      <div role="tablist" aria-label="Table sections" className="flex flex-wrap gap-2">
        {TABLE_TABS.map((tab, index) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`table-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`table-panel-${tab.id}`}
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
        <StateView status="loading" title="Loading tables..." />
      ) : error ? (
        <StateView
          status="error"
          title="Couldn't load the table list from the server."
          description={error}
          actionLabel="Try again"
          onAction={() => void loadAll()}
        />
      ) : activeTab === 'areas' ? (
        <section
          id="table-panel-areas"
          role="tabpanel"
          aria-labelledby="table-tab-areas"
          tabIndex={0}
          className="space-y-4"
        >
          <TableAreasPanel
            areas={areas}
            onAdd={openCreateArea}
            onEdit={(area) => setAreaForm({ area })}
            onDelete={setDeleteAreaTarget}
          />
        </section>
      ) : tables.length === 0 ? (
        <section
          id="table-panel-tables"
          role="tabpanel"
          aria-labelledby="table-tab-tables"
          tabIndex={0}
        >
          <StateView
            status="empty"
            title="No tables yet."
            description="Add your first table so the system can make QR stickers for customer orders."
            actionLabel="Add table"
            onAction={openCreateModal}
          />
        </section>
      ) : (
        <section
          id="table-panel-tables"
          role="tabpanel"
          aria-labelledby="table-tab-tables"
          tabIndex={0}
          className="space-y-6"
        >
          {areaChips.length > 1 ? (
            <FilterChips
              label="Filter tables by area"
              chips={areaChips}
              value={areaFilter}
              onChange={setAreaFilter}
              size="compact"
            />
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
              <table className="w-full min-w-[480px] border-collapse text-left text-body">
                <thead>
                  <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-meta font-semibold text-[var(--color-text-secondary)]">
                    <th className="px-4 py-3">Table</th>
                    <th className="px-4 py-3">Area</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-divider)]">
                  {filteredTables.map((table) => (
                    <tr key={table.id}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{table.label}</p>
                          {!table.isActive ? (
                            <span className="inline-flex rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-secondary)]">
                              Inactive
                            </span>
                          ) : null}
                        </div>
                        <p className="font-mono-code text-meta text-[var(--color-text-secondary)]">
                          {table.code}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                        {table.area || 'Main'}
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
        </section>
      )}

      {areaForm ? (
        <TableAreaFormModal
          area={areaForm.area}
          onClose={() => setAreaForm(null)}
          onSaved={handleAreaSaved}
        />
      ) : null}

      {deleteAreaTarget ? (
        <TableAreaDeleteDialog
          area={deleteAreaTarget}
          onClose={() => setDeleteAreaTarget(null)}
          onDeleted={handleAreaDeleted}
          onFailed={handleAreaDeleteFailed}
        />
      ) : null}

      {/* Modal Add/Edit Table */}
      <Modal
        open={formOpen}
        title={formState.id ? 'Edit table' : 'New table'}
        onClose={closeFormModal}
        footer={
          <>
            {formState.id ? (
              <Button variant="danger" onClick={openDeleteConfirm} className="mr-auto">
                <Trash size={18} weight="regular" aria-hidden="true" />
                <span>Delete table</span>
              </Button>
            ) : null}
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
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-body font-semibold text-[var(--color-destructive-text)]"
            >
              <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{formError}</span>
            </div>
          ) : null}

          {/* Edit: the label, then the area it is fixed in. New: the area first, then the label made from it. */}
          {editingTable ? labelField : null}

          {editingTable ? (
            <div className="flex flex-col gap-1.5">
              <p id="table-area-label" className="text-body font-semibold text-[var(--color-text-primary)]">
                Area
              </p>
              {/* A group, so the label names the value and a screen reader reads them as one. */}
              <p
                role="group"
                aria-labelledby="table-area-label"
                className="flex min-h-[48px] items-center rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-3.5 py-2 text-lead text-[var(--color-text-primary)]"
              >
                {editingTable.area}
              </p>
              <p className="text-meta text-[var(--color-text-secondary)]">Code: {editingTable.code}</p>
              <p className="text-meta text-[var(--color-text-secondary)]">
                To move this table, delete it and add a new one in the other area.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="table-area" className="text-body font-semibold text-[var(--color-text-primary)]">
                Area
              </label>
              <select
                id="table-area"
                value={formState.area}
                onChange={(event) => handleAreaChange(event.target.value)}
                className={SELECT_CLASS}
              >
                <option value="" disabled>
                  Choose an area
                </option>
                {areaOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {nextCode ? (
                <p className="text-meta text-[var(--color-text-secondary)]">Code: {nextCode}</p>
              ) : null}
            </div>
          )}

          {editingTable ? null : labelField}

          <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
            <input
              type="checkbox"
              checked={formState.isActive}
              onChange={(event) =>
                setFormState((prev) => ({ ...prev, isActive: event.target.checked }))
              }
              className="h-5 w-5 accent-[var(--color-ink)]"
            />
            <span className="text-body font-semibold">Available for cashier and QR orders</span>
          </label>

          {editingTable ? (
            <section
              aria-labelledby="table-qr-token-heading"
              className="space-y-3 border-t border-[var(--color-border-divider)] pt-4"
            >
              <div className="space-y-1">
                <h3 id="table-qr-token-heading" className="text-body font-semibold">
                  QR token
                </h3>
                <p className="text-meta text-[var(--color-text-secondary)]">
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
                  <p className="text-body text-[var(--color-text-primary)]">
                    New QR is active. Print a new sticker for <strong>{regeneratedTable.label}</strong>.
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
                    className="text-body leading-relaxed text-[var(--color-destructive-text)]"
                  >
                    The old sticker for <strong>{editingTable.label}</strong> stops working right away. Customers can't order with it.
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
                <p role="alert" className="text-meta font-semibold text-[var(--color-destructive-text)]">
                  {regenError}
                </p>
              ) : null}
            </section>
          ) : null}
        </form>
      </Modal>

      {/* Modal Confirm Delete Table */}
      <Modal
        open={deleteTarget !== null}
        title={deleteTarget ? `Delete ${deleteTarget.label}?` : 'Delete table?'}
        onClose={closeDeleteConfirm}
        footer={
          <>
            <Button variant="secondary" onClick={closeDeleteConfirm}>
              Cancel
            </Button>
            <Button variant="danger" disabled={deleting} onClick={() => void handleConfirmDelete()}>
              <Trash size={18} weight="regular" aria-hidden="true" />
              <span>{deleting ? 'Deleting...' : 'Delete table'}</span>
            </Button>
          </>
        }
      >
        {deleteTarget ? (
          <div className="space-y-3 text-body text-[var(--color-text-primary)]">
            <p>
              <strong>{deleteTarget.label}</strong> ({deleteTarget.code}) leaves the list and its QR sticker
              stops working. Past orders keep the table name.
            </p>
            {deleteError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 font-semibold text-[var(--color-destructive-text)]"
              >
                <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>{deleteError}</span>
              </div>
            ) : null}
          </div>
        ) : null}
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
              <p className="text-title font-bold">{qrTable.label}</p>
              <p className="text-body text-[var(--color-text-secondary)]">
                Area: {qrTable.area || 'Main'} | Code:{' '}
                <span className="font-mono-code">{qrTable.code}</span>
              </p>
              <p className="font-mono-code text-meta text-[var(--color-text-secondary)]">
                Token: {qrTable.qrToken}
              </p>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
