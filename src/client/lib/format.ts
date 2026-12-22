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

export function formatDateTimeWib(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return `${wibDateTimeFormatter.format(date)} WIB`;
}
