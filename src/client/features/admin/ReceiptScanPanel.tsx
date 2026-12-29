import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, CheckCircle, UploadSimple, WarningCircle } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { ApiError, formatQty, inventoryApi, type IngredientDto } from '../../lib/api';
import { countLabel, formatRupiah } from '../../lib/format';
import {
  cleanRupiahInput,
  formatRupiahInput,
  unusualCostMessage,
  unusualUnitCost,
} from './inventoryHelpers';
import { compressPhoto, PhotoReadError } from './photoCompress';
import {
  makeProofPhoto,
  ProofPhotosField,
  releaseProofPhotos,
  type ProofPhoto,
} from './ProofPhotosField';
import { readReceiptText } from './receiptOcr';
import {
  matchIngredient,
  parseReceiptText,
  readPackSize,
  receiptQtyFor,
  type PackSize,
} from './receiptParser';

export const NO_ITEMS_FOUND =
  "We couldn't find any items on this receipt. Check the photo or enter the purchase manually.";

interface ScanRow {
  key: string;
  rawText: string;
  name: string;
  include: boolean;
  ingredientId: string;
  /** The count printed on the receipt, and the pack size in the item name, if any */
  count: number;
  pack: PackSize | null;
  qty: string;
  mode: 'purchase' | 'base';
  totalRp: string;
}

interface RowErrors {
  ingredient?: string;
  qty?: string;
}

type Phase =
  | { kind: 'start' }
  | { kind: 'reading'; progress: number }
  | { kind: 'review' }
  | { kind: 'empty' };

interface ReceiptScanPanelProps {
  ingredients: IngredientDto[];
  /** Called after a save so the page can reload stock and the recent list. */
  onSaved: (message: string) => void;
  /** Switches the page to manual entry and hands over the photos taken so far. */
  onEnterManually: (photos: ProofPhoto[]) => void;
}

/** Warning for a line whose price is far from the ingredient's usual cost per unit, or ''. */
function rowCostWarning(row: ScanRow, ingredient: IngredientDto | undefined): string {
  if (!ingredient) return '';
  const qty = Number(row.qty);
  const total = Number(row.totalRp);
  if (!(qty > 0) || !(total > 0)) return '';
  const baseQty = row.mode === 'purchase' ? qty * ingredient.purchaseConversion : qty;
  if (!(baseQty > 0)) return '';
  const unitCostMicros = Math.round((total * 1000) / baseQty);
  const kind = unusualUnitCost(unitCostMicros, ingredient.wacCostMicros);
  return kind
    ? unusualCostMessage(kind, unitCostMicros, ingredient.wacCostMicros, ingredient.baseUnit)
    : '';
}

const FIELD_CLASS =
  'min-h-[48px] w-full min-w-0 rounded-[var(--radius-md)] border bg-[var(--color-surface)] px-3.5 py-2 text-[1rem] tabular-nums text-[var(--color-text-primary)]';

export function ReceiptScanPanel({ ingredients, onSaved, onEnterManually }: ReceiptScanPanelProps) {
  const baseId = useId();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'start' });
  const [rows, setRows] = useState<ScanRow[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<string, RowErrors>>({});
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // A newer read or Cancel makes an older read's result stale
  const readRunRef = useRef(0);
  const photosRef = useRef(photos);
  photosRef.current = photos;

  useEffect(() => () => releaseProofPhotos(photosRef.current), []);

  const ingredientById = new Map(ingredients.map((item) => [item.id, item]));

  function updatePhotos(next: ProofPhoto[]) {
    photosRef.current = next;
    setPhotos(next);
  }

  function resetToStart() {
    readRunRef.current += 1;
    releaseProofPhotos(photosRef.current);
    updatePhotos([]);
    setRows([]);
    setRowErrors({});
    setNote('');
    setPhase({ kind: 'start' });
  }

  async function readPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    resetToStart();
    setError('');
    setSaved('');
    const run = readRunRef.current;
    setPhase({ kind: 'reading', progress: 0 });

    let photo: ProofPhoto;
    try {
      photo = makeProofPhoto(await compressPhoto(file));
    } catch (err) {
      if (run !== readRunRef.current) return;
      setPhase({ kind: 'start' });
      setError(err instanceof PhotoReadError ? err.message : "This photo can't be opened.");
      return;
    }
    if (run !== readRunRef.current) {
      releaseProofPhotos([photo]);
      return;
    }
    updatePhotos([photo]);

    let text: string;
    try {
      text = await readReceiptText(photo.blob, (fraction) => {
        if (run === readRunRef.current) setPhase({ kind: 'reading', progress: fraction });
      });
    } catch {
      if (run !== readRunRef.current) return;
      resetToStart();
      setError("We couldn't read this photo. Try again, or switch to Manual and enter the purchase.");
      return;
    }
    if (run !== readRunRef.current) return;

    const drafts = parseReceiptText(text);
    if (drafts.length === 0) {
      setPhase({ kind: 'empty' });
      return;
    }
    setRows(
      drafts.map((draft) => {
        const ingredientId = matchIngredient(draft.name, ingredients) ?? '';
        const pack = readPackSize(draft.name);
        const amount = receiptQtyFor(
          draft.qty,
          pack,
          ingredients.find((item) => item.id === ingredientId),
        );
        return {
          key: draft.key,
          rawText: draft.rawText,
          name: draft.name,
          include: ingredientId !== '',
          ingredientId,
          count: draft.qty,
          pack,
          qty: String(amount.qty),
          mode: amount.mode,
          totalRp: String(draft.totalRp),
        };
      }),
    );
    setPhase({ kind: 'review' });
  }

  function updateRow(key: string, patch: Partial<ScanRow>) {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    setRowErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev[key] };
      if ('ingredientId' in patch || 'include' in patch) delete next.ingredient;
      if ('qty' in patch || 'include' in patch) delete next.qty;
      return { ...prev, [key]: next };
    });
    setError('');
  }

  function enterManually() {
    const handed = photosRef.current;
    updatePhotos([]);
    onEnterManually(handed);
  }

  const ticked = rows.filter((row) => row.include);
  const tickedWithOddPrice = ticked.some(
    (row) => rowCostWarning(row, ingredientById.get(row.ingredientId)) !== '',
  );
  const tickedTotal = ticked.reduce((sum, row) => sum + (Number(row.totalRp) || 0), 0);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current || ticked.length === 0) return;

    const errors: Record<string, RowErrors> = {};
    let firstInvalid = '';
    for (const row of ticked) {
      const rowError: RowErrors = {};
      if (!row.ingredientId) rowError.ingredient = 'Choose an ingredient or untick this line.';
      const qty = Number(row.qty);
      if (row.qty.trim() === '' || !Number.isFinite(qty) || qty <= 0) {
        rowError.qty = 'Enter how much you bought, more than 0.';
      }
      if (rowError.ingredient || rowError.qty) {
        errors[row.key] = rowError;
        if (!firstInvalid) {
          firstInvalid = `${baseId}-${row.key}-${rowError.ingredient ? 'ingredient' : 'qty'}`;
        }
      }
    }
    setRowErrors(errors);
    if (firstInvalid) {
      document.getElementById(firstInvalid)?.focus();
      return;
    }

    setError('');
    savingRef.current = true;
    setSaving(true);
    try {
      const lines = ticked.map((row) => {
        const qty = Number(row.qty);
        const totalCostRp = row.totalRp === '' ? 0 : Number(row.totalRp);
        return row.mode === 'purchase'
          ? { ingredientId: row.ingredientId, purchaseQty: qty, totalCostRp }
          : { ingredientId: row.ingredientId, qtyBase: qty, totalCostRp };
      });
      const trimmedNote = note.trim();
      await inventoryApi.recordStockInReceipt(
        trimmedNote ? { lines, note: trimmedNote } : { lines },
        photosRef.current.map((photo) => photo.blob),
      );
      const message = `Saved ${countLabel(lines.length, 'stock in')} from the receipt.`;
      resetToStart();
      setSaved(message);
      onSaved(message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the stock ins. Try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const errorBox = error ? (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-destructive-text)]"
    >
      <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
      <span>{error}</span>
    </p>
  ) : null;

  return (
    <form
      onSubmit={handleSave}
      noValidate
      className="space-y-4 rounded-[var(--radius-lg)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-card)]"
    >
      <h2 className="text-[1.125rem] font-bold text-[var(--color-text-primary)]">Scan a receipt</h2>

      {phase.kind === 'start' ? (
        <>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Take a photo of the whole receipt in good light. You check every line before anything is
            saved.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="primary" onClick={() => cameraRef.current?.click()}>
              <Camera size={18} aria-hidden="true" />
              <span>Take receipt photo</span>
            </Button>
            <Button type="button" variant="secondary" onClick={() => galleryRef.current?.click()}>
              <UploadSimple size={18} aria-hidden="true" />
              <span>Upload receipt photo</span>
            </Button>
          </div>
          {saved ? (
            <p
              role="status"
              className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-status-online-dot)] bg-[var(--color-status-online-bg)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-status-online-text)]"
            >
              <CheckCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{saved}</span>
            </p>
          ) : null}
          {errorBox}
        </>
      ) : null}

      {phase.kind === 'reading' ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-[0.9375rem] font-semibold tabular-nums">
            Reading the receipt... {Math.round(phase.progress * 100)}%
          </p>
          <Button type="button" variant="secondary" onClick={resetToStart}>
            <span>Cancel</span>
          </Button>
        </div>
      ) : null}

      {phase.kind === 'empty' ? (
        <>
          <p
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)] px-4 py-3 text-[0.875rem] font-medium text-[var(--color-text-primary)]"
          >
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{NO_ITEMS_FOUND}</span>
          </p>
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="primary" onClick={enterManually}>
              <span>Enter manually</span>
            </Button>
            <Button type="button" variant="secondary" onClick={() => galleryRef.current?.click()}>
              <UploadSimple size={18} aria-hidden="true" />
              <span>Try another photo</span>
            </Button>
          </div>
        </>
      ) : null}

      {phase.kind === 'review' ? (
        <>
          <p className="text-[0.875rem] text-[var(--color-text-secondary)]">
            Tick the lines to save and pick the ingredient for each. Lines that match an ingredient
            are ticked for you.
          </p>
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Items found on the receipt</caption>
            <thead className="sr-only">
              <tr>
                <th scope="col">Include</th>
                <th scope="col">Item</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <ScanRowView
                  key={row.key}
                  idPrefix={`${baseId}-${row.key}`}
                  row={row}
                  errors={rowErrors[row.key] ?? {}}
                  ingredients={ingredients}
                  ingredient={ingredientById.get(row.ingredientId)}
                  disabled={saving}
                  onChange={(patch) => updateRow(row.key, patch)}
                />
              ))}
            </tbody>
          </table>

          <p className="text-[0.9375rem] font-semibold tabular-nums text-[var(--color-text-primary)]">
            {countLabel(ticked.length, 'item')}, {formatRupiah(tickedTotal)}
          </p>

          <ProofPhotosField photos={photos} onChange={updatePhotos} disabled={saving} />

          <LabeledInput
            id={`${baseId}-note`}
            label="Note (optional)"
            placeholder="Receipt number or supplier name"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />

          {errorBox}

          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="primary" disabled={saving || ticked.length === 0}>
              <span>
                {saving
                  ? 'Saving...'
                  : `${ticked.length === 1 ? 'Save 1 stock in' : `Save ${ticked.length} stock ins`}${
                      tickedWithOddPrice ? ' anyway' : ''
                    }`}
              </span>
            </Button>
            <Button type="button" variant="secondary" disabled={saving} onClick={resetToStart}>
              <span>Start over</span>
            </Button>
          </div>
        </>
      ) : null}

      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        data-testid="receipt-photo-camera"
        onChange={(event) => void readPhoto(event)}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        data-testid="receipt-photo-upload"
        onChange={(event) => void readPhoto(event)}
      />
    </form>
  );
}

interface ScanRowViewProps {
  idPrefix: string;
  row: ScanRow;
  errors: RowErrors;
  ingredients: IngredientDto[];
  ingredient: IngredientDto | undefined;
  disabled: boolean;
  onChange: (patch: Partial<ScanRow>) => void;
}

function ScanRowView({
  idPrefix,
  row,
  errors,
  ingredients,
  ingredient,
  disabled,
  onChange,
}: ScanRowViewProps) {
  const unitsDiffer = !!ingredient && ingredient.purchaseUnit !== ingredient.baseUnit;
  const unit = ingredient ? (row.mode === 'purchase' ? ingredient.purchaseUnit : ingredient.baseUnit) : '';
  const ingredientErrorId = `${idPrefix}-ingredient-error`;
  const qtyErrorId = `${idPrefix}-qty-error`;
  const qtyHintId = `${idPrefix}-qty-hint`;
  const costWarning = rowCostWarning(row, ingredient);
  const costWarningId = `${idPrefix}-total-warning`;
  const fromReceipt = receiptQtyFor(row.count, row.pack, ingredient);
  const qtyHint =
    row.pack && ingredient && fromReceipt.pack === 'mismatch'
      ? `The receipt shows ${row.pack.label} per item, but ${ingredient.name} is counted in ${ingredient.baseUnit}. Check the quantity.`
      : row.pack && ingredient && fromReceipt.pack === 'applied'
        ? `From the receipt: ${formatQty(row.count)} × ${row.pack.label} = ${formatQty(fromReceipt.qty)} ${
            fromReceipt.mode === 'purchase' ? ingredient.purchaseUnit : ingredient.baseUnit
          }`
        : unitsDiffer && ingredient && row.mode === 'purchase'
          ? `1 ${ingredient.purchaseUnit} = ${formatQty(ingredient.purchaseConversion)} ${ingredient.baseUnit}`
          : '';

  return (
    <tr className="border-t border-[var(--color-border-divider)] align-top">
      <td className="w-11 py-3 pr-2">
        <label className="grid h-11 w-11 cursor-pointer place-items-center">
          <input
            type="checkbox"
            checked={row.include}
            disabled={disabled}
            aria-label={`Include ${row.name}`}
            onChange={(event) => onChange({ include: event.target.checked })}
            className="h-5 w-5 accent-[var(--color-ink)]"
          />
        </label>
      </td>
      <td className={`py-3 ${row.include ? '' : 'opacity-70'}`}>
        <p className="break-words pb-2 pt-2.5 font-mono text-[0.8125rem] text-[var(--color-text-secondary)]">
          {row.rawText}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label htmlFor={`${idPrefix}-ingredient`} className="text-[0.8125rem] font-semibold">
              Ingredient<span className="sr-only"> for {row.name}</span>
            </label>
            <select
              id={`${idPrefix}-ingredient`}
              value={row.ingredientId}
              disabled={disabled}
              aria-invalid={errors.ingredient ? 'true' : undefined}
              aria-describedby={errors.ingredient ? ingredientErrorId : undefined}
              onChange={(event) => {
                const nextId = event.target.value;
                // The quantity depends on the ingredient's units, so work it out again
                const amount = receiptQtyFor(
                  row.count,
                  row.pack,
                  ingredients.find((item) => item.id === nextId),
                );
                onChange({
                  ingredientId: nextId,
                  include: nextId !== '' ? true : row.include,
                  qty: String(amount.qty),
                  mode: amount.mode,
                });
              }}
              className={`${FIELD_CLASS} text-[0.9375rem] ${
                errors.ingredient ? 'border-[var(--color-destructive)]' : 'border-[var(--color-border-input)]'
              }`}
            >
              <option value="">Choose ingredient...</option>
              {ingredients.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.sku})
                </option>
              ))}
            </select>
            {errors.ingredient ? <RowError id={ingredientErrorId} message={errors.ingredient} /> : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${idPrefix}-qty`} className="text-[0.8125rem] font-semibold">
              {unit ? `Quantity (${unit})` : 'Quantity'}
              <span className="sr-only"> for {row.name}</span>
            </label>
            <div className="flex gap-2">
              <input
                id={`${idPrefix}-qty`}
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={row.qty}
                disabled={disabled}
                aria-invalid={errors.qty ? 'true' : undefined}
                aria-describedby={errors.qty ? qtyErrorId : qtyHint ? qtyHintId : undefined}
                onChange={(event) => onChange({ qty: event.target.value })}
                className={`${FIELD_CLASS} flex-1 ${
                  errors.qty ? 'border-[var(--color-destructive)]' : 'border-[var(--color-border-input)]'
                }`}
              />
              {unitsDiffer && ingredient ? (
                <fieldset className="flex shrink-0 gap-1 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] p-1">
                  <legend className="sr-only">Quantity unit for {row.name}</legend>
                  {(['purchase', 'base'] as const).map((mode) => (
                    <label
                      key={mode}
                      className={[
                        'inline-flex min-h-[40px] min-w-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-sm)] px-2.5 text-[0.8125rem] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-focus-ring)]',
                        row.mode === mode
                          ? 'bg-[var(--color-ink)] text-[var(--color-on-ink)]'
                          : 'text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle-hover)]',
                      ].join(' ')}
                    >
                      <input
                        type="radio"
                        name={`${idPrefix}-mode`}
                        value={mode}
                        checked={row.mode === mode}
                        disabled={disabled}
                        onChange={() => onChange({ mode })}
                        className="sr-only"
                      />
                      {mode === 'purchase' ? ingredient.purchaseUnit : ingredient.baseUnit}
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </div>
            {errors.qty ? (
              <RowError id={qtyErrorId} message={errors.qty} />
            ) : qtyHint ? (
              <p
                id={qtyHintId}
                className={`text-[0.8125rem] tabular-nums ${
                  fromReceipt.pack === 'mismatch'
                    ? 'font-medium text-[var(--color-warning-text)]'
                    : 'text-[var(--color-text-secondary)]'
                }`}
              >
                {qtyHint}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${idPrefix}-total`} className="text-[0.8125rem] font-semibold">
              Total<span className="sr-only"> in Rupiah for {row.name}</span>
            </label>
            <div className="flex min-h-[48px] items-center rounded-[var(--radius-md)] border border-[var(--color-border-input)] bg-[var(--color-surface)] focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-[var(--color-focus-ring)]">
              <span
                aria-hidden="true"
                className="pl-3.5 text-[1rem] font-semibold text-[var(--color-text-secondary)]"
              >
                Rp
              </span>
              <input
                id={`${idPrefix}-total`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="0"
                value={formatRupiahInput(row.totalRp)}
                disabled={disabled}
                aria-describedby={costWarning ? costWarningId : undefined}
                onChange={(event) => onChange({ totalRp: cleanRupiahInput(event.target.value) })}
                className="min-h-[46px] w-full min-w-0 flex-1 rounded-[var(--radius-md)] bg-transparent py-2 pl-2 pr-3.5 text-[1rem] tabular-nums text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] focus-visible:outline-none"
              />
            </div>
            {costWarning ? (
              <p
                id={costWarningId}
                className="text-[0.8125rem] font-medium tabular-nums text-[var(--color-warning-text)]"
              >
                {costWarning}
              </p>
            ) : null}
          </div>
        </div>
      </td>
    </tr>
  );
}

function RowError({ id, message }: { id: string; message: string }) {
  return (
    <p
      id={id}
      className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]"
    >
      <WarningCircle size={16} weight="fill" aria-hidden="true" className="shrink-0" />
      <span>{message}</span>
    </p>
  );
}
