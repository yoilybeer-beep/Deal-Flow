import { cellAddress, cellPosition } from "./excelGridCalc.js";

export function withinSheet(sheet, pos) {
  return !!pos && pos.row >= sheet.bounds.r1 && pos.row <= sheet.bounds.r2
    && pos.col >= sheet.bounds.c1 && pos.col <= sheet.bounds.c2;
}

/**
 * Compute the next visible cell address when moving by (dr, dc) in Excel-style
 * keyboard navigation (Arrow keys, Enter/Shift+Enter, Tab/Shift+Tab), skipping
 * cleanly past merged-cell spans and clamping at sheet boundaries.
 */
export function nextCellAddress(sheet, layout, fromAddr, dr, dc) {
  const anchor = layout.covered.get(fromAddr) || fromAddr;
  const pos = cellPosition(anchor);
  if (!pos) return anchor;
  const span = layout.anchors.get(anchor);
  let r = pos.row + (dr > 0 ? (span?.rowSpan || 1) : dr);
  let c = pos.col + (dc > 0 ? (span?.colSpan || 1) : dc);
  if (!withinSheet(sheet, { row: r, col: c })) return anchor;
  let target = cellAddress(r, c);
  target = layout.covered.get(target) || target;
  // If moving backward/upward landed on a merged cell whose anchor is still our starting cell, step once more.
  if (target === anchor) {
    const nextPos = { row: r + Math.sign(dr), col: c + Math.sign(dc) };
    if (!withinSheet(sheet, nextPos)) return anchor;
    const alt = cellAddress(nextPos.row, nextPos.col);
    return layout.covered.get(alt) || alt;
  }
  return target;
}

export function isPrintableEditKey(event) {
  if (!event || typeof event.key !== "string") return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return event.key.length === 1;
}
