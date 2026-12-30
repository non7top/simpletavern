import { MAX_DOCUMENT_CHARS, MAX_PDF_BYTES, MAX_PDF_PAGES } from './logic';

// Checked between chunks of text, so one very slow step is not cut off.
const TIME_LIMIT_MS = 60_000;

// Only the text layer is read: pdfjs runs scripts in a separate sandbox build that is never loaded.
export async function extractPdfText(data: unknown, name: string): Promise<string> {
  if (!(data instanceof Uint8Array)) throw new Error(`${name} could not be read.`);
  if (data.byteLength > MAX_PDF_BYTES) throw new Error(`${name} is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB.`);
  // Importing the worker here makes pdfjs use it in-process; a worker file path would not survive bundling.
  await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // A copy, as pdfjs takes over the buffer and refuses a Node Buffer.
  const task = getDocument({ data: new Uint8Array(data), verbosity: VerbosityLevel.ERRORS, useWasm: false, useSystemFonts: false });
  const deadline = Date.now() + TIME_LIMIT_MS;
  const parts: string[] = [];
  let length = 0;
  try {
    const document = await task.promise;
    if (document.numPages > MAX_PDF_PAGES) throw new RefusedPdf(`${name} has more than ${MAX_PDF_PAGES} pages.`);
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const reader = page.streamTextContent().getReader();
      let text = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const item of value.items) {
          if (!('str' in item)) continue;
          const piece = item.hasEOL ? `${item.str}\n` : item.str;
          text += piece;
          length += piece.length;
        }
        if (length > MAX_DOCUMENT_CHARS) throw new RefusedPdf(`${name} is longer than ${MAX_DOCUMENT_CHARS} characters.`);
        if (Date.now() > deadline) throw new RefusedPdf(`${name} takes too long to read.`);
      }
      page.cleanup();
      if (text.trim()) parts.push(text.trim());
    }
  } catch (failure) {
    if (failure instanceof RefusedPdf) throw failure;
    if ((failure as Error).name === 'PasswordException') throw new Error(`${name} is protected by a password.`);
    throw new Error(`${name} could not be read as a PDF.`, { cause: failure });
  } finally {
    await task.destroy();
  }
  if (!parts.length) throw new Error(`${name} has no text in it. It may be a scan (pictures of pages); run text recognition (OCR) on it first.`);
  return parts.join('\n\n');
}

class RefusedPdf extends Error {}
