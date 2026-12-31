import { useState, type FormEvent } from 'react';
import { PencilSimple, Trash, WarningCircle } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { LabeledInput } from '../../components/ui/LabeledInput';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import { ApiError, catalogApi, type TableAreaDto } from '../../lib/api';

const AREA_NAME_MAX = 40;

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function tableCountLabel(count: number): string {
  if (count === 0) return 'No tables yet';
  return count === 1 ? '1 table' : `${count} tables`;
}

/**
 * The Areas tab on Tables & QR (owner's call 2026-12-31: areas are managed like the menu categories,
 * and a table picks one from a list). Same table as Menu categories, plus how many tables each holds.
 */
export function TableAreasPanel({
  areas,
  onAdd,
  onEdit,
  onDelete,
}: {
  areas: TableAreaDto[];
  onAdd: () => void;
  onEdit: (area: TableAreaDto) => void;
  onDelete: (area: TableAreaDto) => void;
}) {
  if (areas.length === 0) {
    return (
      <StateView
        status="empty"
        title="No areas yet."
        description="Add areas such as Indoor, Teras, or 2nd floor. Each table is put in one of them."
        actionLabel="Add area"
        onAction={onAdd}
      />
    );
  }

  return (
    <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--color-surface)] shadow-[var(--shadow-card)]">
      <table className="w-full min-w-[540px] border-collapse text-left text-body">
        <thead>
          <tr className="border-b border-[var(--color-border-divider)] bg-[var(--color-surface-receipt)] text-meta font-semibold text-[var(--color-text-secondary)]">
            {/* Display order sits first, away from the table count, so the two numbers are not
                read as the same thing (owner 2026-12-31). */}
            <th className="w-[1%] whitespace-nowrap px-4 py-3">Display order</th>
            <th className="px-4 py-3">Area</th>
            <th className="px-4 py-3">Tables</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3 text-right">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-border-divider)]">
          {areas.map((area) => (
            <tr key={area.id}>
              <td className="px-4 py-3 tabular-nums text-[var(--color-text-secondary)]">
                {area.sortOrder}
              </td>
              <td className="px-4 py-3 font-semibold">{area.name}</td>
              <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                {tableCountLabel(area.tableCount)}
              </td>
              <td className="px-4 py-3">
                <span
                  className={
                    area.isActive
                      ? 'rounded-[var(--radius-xs)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-primary)]'
                      : 'rounded-[var(--radius-xs)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-meta font-semibold text-[var(--color-text-secondary)]'
                  }
                >
                  {area.isActive ? 'Active' : 'Hidden'}
                </span>
              </td>
              <td className="px-4 py-3">
                <div className="flex justify-end gap-2">
                  <Button
                    variant="secondary"
                    aria-label={`Edit area ${area.name}`}
                    onClick={() => onEdit(area)}
                  >
                    <PencilSimple size={16} weight="regular" aria-hidden="true" />
                    <span>Edit</span>
                  </Button>
                  <Button
                    variant="danger"
                    aria-label={`Delete area ${area.name}`}
                    onClick={() => onDelete(area)}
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
  );
}

/**
 * The New area / Edit area form. Mount it to open it and unmount it to close it, so each opening
 * starts from the area it is given. `onSaved` also gets the area's old name when an edit renamed it.
 */
export function TableAreaFormModal({
  area,
  defaultOrder,
  onClose,
  onSaved,
}: {
  /** The area to edit; null for a new one. */
  area: TableAreaDto | null;
  /** The order a new area starts with. */
  defaultOrder: number;
  onClose: () => void;
  onSaved: (message: string, saved: TableAreaDto, previousName: string | null) => void;
}) {
  const [name, setName] = useState(area?.name ?? '');
  const [sortOrder, setSortOrder] = useState(String(area?.sortOrder ?? defaultOrder));
  const [isActive, setIsActive] = useState(area?.isActive ?? true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const trimmed = name.trim();
    const order = Number(sortOrder || '0');
    if (!trimmed) return setError('Enter an area name.');
    if (trimmed.length > AREA_NAME_MAX) {
      return setError(`The area name can be at most ${AREA_NAME_MAX} characters.`);
    }
    if (!Number.isInteger(order)) return setError('Area order must be a whole number.');

    setSaving(true);
    try {
      const payload = { name: trimmed, sortOrder: order, isActive };
      if (area) {
        const res = await catalogApi.updateTableArea(area.id, payload);
        onSaved(`Area "${trimmed}" updated.`, res.area, area.name);
      } else {
        const res = await catalogApi.createTableArea(payload);
        onSaved(`Area "${trimmed}" added.`, res.area, null);
      }
    } catch (err) {
      setError(getErrorMessage(err, "Couldn't save the area."));
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      title={area ? 'Edit area' : 'New area'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="area-form" variant="primary" disabled={saving}>
            <span>{saving ? 'Saving...' : 'Save area'}</span>
          </Button>
        </>
      }
    >
      <form id="area-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-destructive)] bg-[var(--color-destructive-bg)] px-4 py-3 text-body font-semibold text-[var(--color-destructive-text)]"
          >
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}
        <LabeledInput
          id="area-name"
          label="Area name"
          placeholder="e.g. Indoor, Teras, 2nd floor"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <LabeledInput
          id="area-order"
          label="Display order"
          type="number"
          step="1"
          value={sortOrder}
          onChange={(event) => setSortOrder(event.target.value)}
        />
        <label className="flex min-h-[48px] items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--color-border-divider)] px-3">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
            className="h-5 w-5 accent-[var(--color-ink)]"
          />
          <span className="text-body font-semibold">Show in the table form</span>
        </label>
      </form>
    </Modal>
  );
}

/** The confirmation before an area is deleted. A refusal from the server (tables still use it) goes to `onFailed`. */
export function TableAreaDeleteDialog({
  area,
  onClose,
  onDeleted,
  onFailed,
}: {
  area: TableAreaDto;
  onClose: () => void;
  onDeleted: (area: TableAreaDto) => void;
  onFailed: (message: string) => void;
}) {
  const [deleting, setDeleting] = useState(false);

  async function handleConfirm() {
    setDeleting(true);
    try {
      await catalogApi.deleteTableArea(area.id);
      onDeleted(area);
    } catch (err) {
      onFailed(getErrorMessage(err, "Couldn't delete the area. Make sure no table uses it."));
    }
  }

  return (
    <Modal
      open
      title="Delete area?"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={deleting} onClick={() => void handleConfirm()}>
            <span>{deleting ? 'Deleting...' : 'Yes, delete area'}</span>
          </Button>
        </>
      }
    >
      <p className="text-body text-[var(--color-text-primary)]">
        Area <strong>{area.name}</strong> will be deleted permanently.
      </p>
    </Modal>
  );
}
