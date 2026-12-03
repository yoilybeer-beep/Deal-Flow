import { loadGridBook, exportGridBook, makeGridEdit } from "./excelGridBook.js";
import { cellPosition, cellAddress, gridKey } from "./excelGridCalc.js";

// Writes a deal's numbers into a copy of the master workbook by finding the
// labelled input cells ("Address:", "Lot SF:", ...) and filling the cell to the
// right. Formula cells are never overwritten. Returns { bytes, filled }.
const LABELS = [
  ["address", /^address\b/i], ["cityState", /^city\s*\/?\s*state/i], ["area", /^area\b/i],
  ["lotSf", /^lot\s*(sf|size|area)/i], ["buildableSf", /^(buildable|available)\s*sf/i],
  ["far", /^far\b/i], ["price", /^purchase\s*price/i],
];
export function prefillWorkbook(bytes, seed) {
  const book = loadGridBook(bytes);
  const sheet = book.sheets[0];
  const edits = new Map(), filled = [];
  const values = { address: seed.address, cityState: seed.cityState, area: seed.area,
    lotSf: seed.lotSf, buildableSf: seed.buildableSf, far: seed.far, price: seed.price };
  const done = new Set();
  for (const [addr, cell] of sheet.cells) {
    if (cell.kind !== "text" || typeof cell.value !== "string") continue;
    const text = cell.value.trim();
    for (const [key, re] of LABELS) {
      if (done.has(key) || !re.test(text)) continue;
      const v = values[key];
      if (v == null || v === "" || v === 0) continue;
      const pos = cellPosition(addr);
      // value cell: first non-label cell to the right within 3 columns, on the same row
      let target = null;
      for (let c = pos.col + 1; c <= pos.col + 3 && !target; c++) {
        const a = cellAddress(pos.row, c), t = sheet.cells.get(a);
        if (!t || t.kind === "blank" || t.kind === "number" || (t.kind === "text" && !LABELS.some(([, r]) => r.test(String(t.value).trim())))) target = a;
      }
      if (!target) continue;
      const existing = sheet.cells.get(target);
      if (existing?.kind === "formula") continue;
      const style = book.styles[existing?.style || 0] || {};
      edits.set(gridKey(sheet.name, target), makeGridEdit(String(v), style, book.date1904));
      filled.push(key); done.add(key);
    }
  }
  if (!edits.size) return { bytes, filled };
  return { bytes: exportGridBook(book, edits), filled };
}
