const integerFormatter = new Intl.NumberFormat('id-ID', {
  maximumFractionDigits: 0,
});

const wibDateTimeFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatRupiah(amount: number): string {
  const rounded = Math.round(amount);
  if (Object.is(rounded, -0) || rounded === 0) {
    return 'Rp0';
  }
  const absFormatted = integerFormatter.format(Math.abs(rounded));
  return rounded < 0 ? `-Rp${absFormatted}` : `Rp${absFormatted}`;
}

const SQLITE_UTC_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

export function formatDateTimeWib(iso: string): string {
  const trimmed = iso.trim();
  const normalized = SQLITE_UTC_TIMESTAMP_REGEX.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return `${wibDateTimeFormatter.format(date)} WIB`;
}

/** "1 order", "3 orders". English UI copy needs the plural that Indonesian never marked. */
export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
