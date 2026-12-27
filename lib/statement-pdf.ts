import { GlobalWorkerOptions, getDocument, PasswordResponses } from "pdfjs-dist";
import { extractPdfStatement, type PdfText } from "@/lib/statement-pdf-layout";

export const MAX_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_PAGES = 40;

export class StatementPasswordRequired extends Error {}

export async function readStatementPdf(file: File, password: string | undefined, signal: AbortSignal) {
  if (file.size > MAX_PDF_BYTES) {
    throw new Error("The PDF exceeds 5 MB. Download a statement for a shorter period.");
  }
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if (!new TextDecoder().decode(data.subarray(0, 5)).startsWith("%PDF-")) {
    throw new Error("This file is not a valid PDF. Download the statement again.");
  }

  GlobalWorkerOptions.workerSrc ||= new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
  const task = getDocument({ data, password, stopAtErrors: true, verbosity: 0 });
  const abort = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });

  try {
    // PDF.js rejects the load when no password callback is installed.
    const document = await task.promise;
    if (document.numPages > MAX_PDF_PAGES) {
      throw new Error(`The PDF exceeds ${MAX_PDF_PAGES} pages. Download a statement for a shorter period.`);
    }
    const pages: PdfText[][] = [];
    for (let number = 1; number <= document.numPages; number++) {
      signal.throwIfAborted();
      const page = await document.getPage(number);
      const { items } = await page.getTextContent();
      pages.push(items.flatMap((item) => "str" in item && item.str.trim() ? [{
        text: item.str.trim(), x: item.transform[4], y: item.transform[5], width: item.width,
      }] : []));
      page.cleanup();
    }
    return extractPdfStatement(pages);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.name === "PasswordException" && "code" in error) {
      throw new StatementPasswordRequired(error.code === PasswordResponses.INCORRECT_PASSWORD
        ? "Incorrect PDF password. Try again." : "Enter the password to open this PDF.");
    }
    if (error instanceof Error && error.name === "Error") throw error;
    throw new Error("Could not read this PDF. Download the statement again or use a CSV.");
  } finally {
    signal.removeEventListener("abort", abort);
    if (!signal.aborted) await task.destroy();
  }
}
