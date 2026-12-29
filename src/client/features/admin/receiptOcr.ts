// Reads the text on a receipt photo on this device. The reader and its
// language files are served from /tesseract (copied there by
// scripts/copy-tesseract-assets.mjs), so it works with no internet.

const READER_BASE = '/tesseract';
// 1 = LSTM only. The copy script ships only the LSTM core builds.
const LSTM_ONLY = 1;

export async function readReceiptText(
  image: Blob,
  onProgress: (fraction: number) => void,
): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('ind+eng', LSTM_ONLY, {
    workerPath: `${READER_BASE}/worker.min.js`,
    corePath: `${READER_BASE}/core`,
    langPath: `${READER_BASE}/lang`,
    gzip: true,
    logger: (message) => {
      if (message.status === 'recognizing text') onProgress(message.progress);
    },
  });
  try {
    const { data } = await worker.recognize(image);
    return data.text;
  } finally {
    await worker.terminate();
  }
}
