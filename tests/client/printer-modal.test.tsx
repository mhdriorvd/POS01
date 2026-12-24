import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PrinterModal } from '../../src/client/lib/hardware/PrinterModal';
import { DEFAULT_PRINTER_CONFIG, type PrintJobFailure, type PrintQueue } from '../../src/client/lib/hardware/printQueue';
import type { AndroidHardwareBridge } from '../../src/client/lib/hardware/androidBridge';
import { expectNoBorderedControls } from './helpers/themeGuards';

const failedJob: PrintJobFailure = {
  jobId: 'job-1',
  label: 'Receipt #42',
  macAddress: 'AA:BB:CC:DD:EE:01',
  base64Bytes: '',
  error: 'The Bluetooth printer disconnected.',
  failedAt: '2026-12-24T03:00:00.000Z',
  attempts: 1,
};

describe('PrinterModal failed print jobs', () => {
  it('shows Retry print in ink (not destructive) and keeps the row remove as a crimson icon button', () => {
    const onRetryJob = vi.fn();
    const onDismissJob = vi.fn();
    render(
      <PrinterModal
        open
        onClose={vi.fn()}
        bridge={{ isNativeAndroid: () => false } as unknown as AndroidHardwareBridge}
        printQueue={{} as PrintQueue}
        config={DEFAULT_PRINTER_CONFIG}
        failedJobs={[failedJob]}
        outletName="Test Cafe"
        onSaveConfig={vi.fn()}
        onRetryJob={onRetryJob}
        onDismissJob={onDismissJob}
      />,
    );

    const retry = screen.getByRole('button', { name: /Retry print/ });
    expect(retry.className).toContain('bg-[var(--color-ink)]');
    expect(retry.className).toContain('hover:bg-[var(--color-ink-hover)]');
    expect(retry.className).not.toContain('--color-destructive');
    fireEvent.click(retry);
    expect(onRetryJob).toHaveBeenCalledWith('job-1');

    const remove = screen.getByRole('button', { name: 'Remove failed print job Receipt #42' });
    expect(remove.className).toContain('bg-[var(--color-destructive-bg)]');
    expect(remove.className).toContain('text-[var(--color-destructive-text)]');
    fireEvent.click(remove);
    expect(onDismissJob).toHaveBeenCalledWith('job-1');

    expectNoBorderedControls(document.body);
  });
});
