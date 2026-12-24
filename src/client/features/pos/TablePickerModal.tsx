import { useMemo } from 'react';
import { Armchair, CheckCircle, Users } from '@phosphor-icons/react';
import type { TableDto } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StateView } from '../../components/ui/StateView';
import { countLabel } from '../../lib/format';

export interface TablePickerModalProps {
  open: boolean;
  tables: TableDto[];
  selectedTable: TableDto | null;
  onSelect: (table: TableDto | null) => void;
  onClose: () => void;
}

export function TablePickerModal({
  open,
  tables,
  selectedTable,
  onSelect,
  onClose,
}: TablePickerModalProps) {
  const groupedAreas = useMemo(() => {
    const active = tables.filter((table) => table.isActive);
    const map = new Map<string, TableDto[]>();
    for (const table of active) {
      const areaName = table.area.trim() || 'Main';
      const list = map.get(areaName) ?? [];
      list.push(table);
      map.set(areaName, list);
    }
    return Array.from(map.entries())
      .sort(([areaA], [areaB]) => areaA.localeCompare(areaB, 'id-ID'))
      .map(([areaName, list]) => ({
        areaName,
        tables: [...list].sort(
          (a, b) =>
            a.label.localeCompare(b.label, 'id-ID') ||
            a.code.localeCompare(b.code, 'id-ID'),
        ),
      }));
  }, [tables]);

  return (
    <Modal
      open={open}
      title="Choose table"
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        <>
          {selectedTable ? (
            <Button variant="secondary" onClick={() => onSelect(null)}>
              Release table
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {groupedAreas.length === 0 ? (
        <StateView
          status="empty"
          title="No active tables yet."
          description="Add tables under Tables & QR in Admin to start choosing tables."
        />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3 text-[0.8125rem] font-medium text-[var(--color-text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <Armchair size={16} weight="regular" aria-hidden="true" />
              <span>Free</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--color-warning-text)]">
              <Users size={16} weight="fill" aria-hidden="true" />
              <span>Occupied</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--color-status-online-text)]">
              <CheckCircle size={16} weight="fill" aria-hidden="true" />
              <span>Selected</span>
            </span>
          </div>

          {groupedAreas.map(({ areaName, tables: areaTables }) => (
            <section key={areaName} className="space-y-2.5">
              <h3 className="text-[0.875rem] font-bold text-[var(--color-text-primary)]">
                {areaName}
              </h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {areaTables.map((table) => {
                  const isSelected = selectedTable?.id === table.id;
                  const isOccupied = table.status === 'OCCUPIED';

                  const cardClasses = isSelected
                    ? 'border-2 border-[var(--color-accent-pay)] bg-[var(--color-surface-active)] text-[var(--color-text-primary)]'
                    : isOccupied
                      ? 'border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] hover:brightness-95'
                      : 'border border-[var(--color-border-control)] bg-[var(--color-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-receipt)]';

                  return (
                    <button
                      key={table.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => onSelect(table)}
                      className={`pressable flex min-h-[76px] flex-col items-start justify-between gap-1.5 rounded-[var(--radius-md)] px-3.5 py-2.5 text-left ${cardClasses}`}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-[0.9375rem] font-bold text-[var(--color-text-primary)]">
                          {table.label}
                        </span>
                        <span className="font-mono-code text-[0.8125rem] text-[var(--color-text-secondary)]">
                          {table.code}
                        </span>
                      </div>

                      <div className="flex w-full items-center justify-between gap-2 text-[0.8125rem] font-semibold">
                        <span
                          className={`inline-flex items-center gap-1 ${
                            isSelected
                              ? 'text-[var(--color-status-online-text)]'
                              : isOccupied
                                ? 'text-[var(--color-warning-text)]'
                                : 'text-[var(--color-text-secondary)]'
                          }`}
                        >
                          {isSelected ? (
                            <>
                              <CheckCircle size={15} weight="fill" aria-hidden="true" />
                              <span>Selected</span>
                            </>
                          ) : isOccupied ? (
                            <>
                              <Users size={15} weight="fill" aria-hidden="true" />
                              <span>Occupied</span>
                            </>
                          ) : (
                            <>
                              <Armchair size={15} weight="regular" aria-hidden="true" />
                              <span>Free</span>
                            </>
                          )}
                        </span>
                        <span className="font-normal text-[var(--color-text-secondary)]">
                          {countLabel(table.capacity, 'seat')}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </Modal>
  );
}
