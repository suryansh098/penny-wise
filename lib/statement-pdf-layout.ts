import { MAX_PDF_IMPORT_ROWS } from "@/lib/import-review";
import type { Statement } from "@/lib/statement-import";

export type PdfText = { text: string; x: number; y: number; width: number };

const headings = ["Date", "Description", "Debit", "Credit", "Currency"];
// Column positions in PDF points for the supported Axis Bank statement layout.
const headerColumns = [
  ["sr no", 19], ["date", 64], ["particulars", 170],
  ["debit", 354], ["credit", 409], ["balance", 479],
] as const;
const amountPattern = /^(?:\d+|\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)\.\d{2}$/;

function headerPosition(items: PdfText[]) {
  for (const item of items) {
    if (item.text.toLowerCase() !== "particulars") continue;
    if (headerColumns.every(([label, x]) => items.some((part) =>
      part.text.toLowerCase() === label && Math.abs(part.x - x) < 4 && Math.abs(part.y - item.y) < 2,
    ))) return item.y;
  }
  return undefined;
}

export function extractPdfStatement(pages: PdfText[][]): Statement {
  if (pages.every((page) => !page.length)) {
    throw new Error("This PDF has no selectable text. Export a text-based statement or CSV from your bank.");
  }
  if (headerPosition(pages[0]) === undefined) {
    throw new Error("This PDF layout is unsupported. Choose a supported Axis Bank statement or import a CSV.");
  }

  const rows: string[][] = [];
  const rowPages: number[] = [];
  let finished = false;
  const totals = { debit: BigInt(0), credit: BigInt(0) };
  for (const [index, page] of pages.entries()) {
    const pageNumber = index + 1;
    if (finished) continue;
    const header = headerPosition(page) ?? Infinity;
    const summary = page.find(({ text, x }) => x < 35 && /^total transaction count\b/i.test(text));
    const bottom = summary?.y ?? 32;
    const table = page.filter(({ y }) => y < header && y > bottom);
    const anchors = table.filter(({ text, x, width }) =>
      /^\d+$/.test(text) && x > 10 && x + width < 43,
    ).sort((a, b) => b.y - a.y);
    const dates = table.filter(({ x }) => x > 49 && x < 59);
    if (dates.some(({ y }) => !anchors.some((anchor) => Math.abs(anchor.y - y) < 1.5))) {
      throw new Error(`Could not find a transaction number on PDF page ${pageNumber}. Download the statement again or use a CSV.`);
    }
    if (!anchors.length && !summary) {
      throw new Error(`Could not read transactions on PDF page ${pageNumber}. Download a complete text-based statement or use a CSV.`);
    }

    // Amounts and dates share a baseline. Wrapped particulars sit above or below it.
    const descriptions = anchors.map(() => [] as PdfText[]);
    const particulars = table.flatMap((part) => {
      if (part.x <= 99 || part.x >= 110) return [];
      const right = part.x + part.width;
      if (right < 277) return [part];
      // PDF.js can combine particulars with the adjacent 12-digit reference.
      if (Math.abs(right - 323) < 2 && /\s\d{12}$/.test(part.text)) {
        return [{ ...part, text: part.text.replace(/\s+\d{12}$/, "") }];
      }
      return [];
    });
    let nearest = 0;
    for (const part of particulars.sort((a, b) => b.y - a.y)) {
      while (nearest + 1 < anchors.length
        && Math.abs(anchors[nearest + 1].y - part.y) < Math.abs(anchors[nearest].y - part.y)) nearest++;
      if (anchors[nearest] && Math.abs(anchors[nearest].y - part.y) <= 9) descriptions[nearest].push(part);
    }

    for (const [offset, anchor] of anchors.entries()) {
      const number = rows.length + 1;
      const row = table.filter(({ y }) => Math.abs(y - anchor.y) < 1.5);
      const date = row.find(({ x }) => x > 49 && x < 59)?.text ?? "";
      const debit = row.filter(({ x, width }) => x > 329 && Math.abs(x + width - 389) < 3);
      const credit = row.filter(({ x, width }) => x > 390 && Math.abs(x + width - 447) < 3);
      const balance = row.find(({ x, width }) => x > 450 && Math.abs(x + width - 533) < 3);
      const amounts = [...debit, ...credit];
      if (Number(anchor.text) !== number || !/^\d{2}\/\d{2}\/\d{4}$/.test(date)
        || amounts.length !== 1 || !amountPattern.test(amounts[0].text) || !balance) {
        throw new Error(`Could not read transaction ${number} on PDF page ${pageNumber}. Download the statement again or use a CSV.`);
      }
      totals[debit.length ? "debit" : "credit"] += BigInt(amounts[0].text.replace(/[,.]/g, ""));
      const [day, month, year] = date.split("/");
      const description = descriptions[offset].map(({ text }) => text).join(" ");
      rows.push([`${year}-${month}-${day}`, description,
        debit[0]?.text.replaceAll(",", "") ?? "", credit[0]?.text.replaceAll(",", "") ?? "", "INR"]);
      rowPages.push(pageNumber);
      if (rows.length > MAX_PDF_IMPORT_ROWS) {
        throw new Error(`This PDF has more than ${MAX_PDF_IMPORT_ROWS.toLocaleString()} transactions. Download a statement for a shorter period.`);
      }
    }

    if (summary) {
      const count = page.find(({ x, y, text }) => x > 220 && x < 255 && Math.abs(y - summary.y) < 2 && /^[\d,]+$/.test(text));
      if (!count || Number(count.text.replaceAll(",", "")) !== rows.length) {
        throw new Error("The extracted transaction count differs from the PDF summary. Download the statement again or use a CSV.");
      }
      for (const [direction, label] of [["debit", "Total Debit Amount"], ["credit", "Total Credit Amount"]] as const) {
        const heading = page.find(({ text, x }) => text === label && x > 275 && x < 300);
        const amount = heading && page.find(({ text, x, y }) =>
          x > 460 && x < 480 && Math.abs(y - heading.y) < 2 && amountPattern.test(text),
        );
        if (!amount || BigInt(amount.text.replace(/[,.]/g, "")) !== totals[direction]) {
          throw new Error("The extracted amounts differ from the PDF summary. Download the statement again or use a CSV.");
        }
      }
      finished = true;
    }
  }

  if (!finished || !rows.length) {
    throw new Error("Could not verify the complete PDF statement. Download the original statement with its transaction summary or use a CSV.");
  }
  return { headings, rows, rowLines: rows.map((_, index) => index + 2), rowPages };
}
