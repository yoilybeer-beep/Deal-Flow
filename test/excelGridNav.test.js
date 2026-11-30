import assert from "node:assert/strict";
import { test } from "node:test";
import { isPrintableEditKey, nextCellAddress } from "../src/excelGridNav.js";

function makeLayout(bounds, merges = []) {
  const anchors = new Map();
  const covered = new Map();
  for (const m of merges) {
    const a = `${String.fromCharCode(64 + m.c1)}${m.r1}`;
    anchors.set(a, { rowSpan: m.r2 - m.r1 + 1, colSpan: m.c2 - m.c1 + 1 });
    for (let r = m.r1; r <= m.r2; r++) {
      for (let c = m.c1; c <= m.c2; c++) {
        if (r !== m.r1 || c !== m.c1) covered.set(`${String.fromCharCode(64 + c)}${r}`, a);
      }
    }
  }
  return { sheet: { bounds }, layout: { anchors, covered } };
}

test("arrow, Enter, and Tab navigation move cleanly and clamp at sheet bounds", () => {
  const { sheet, layout } = makeLayout({ r1: 1, r2: 5, c1: 1, c2: 4 });
  assert.equal(nextCellAddress(sheet, layout, "B2", 1, 0), "B3");   // Down / Enter
  assert.equal(nextCellAddress(sheet, layout, "B2", -1, 0), "B1");  // Up / Shift+Enter
  assert.equal(nextCellAddress(sheet, layout, "B2", 0, 1), "C2");   // Right / Tab
  assert.equal(nextCellAddress(sheet, layout, "B2", 0, -1), "A2");  // Left / Shift+Tab
  // Clamping at edges
  assert.equal(nextCellAddress(sheet, layout, "A1", -1, 0), "A1");
  assert.equal(nextCellAddress(sheet, layout, "A1", 0, -1), "A1");
  assert.equal(nextCellAddress(sheet, layout, "D5", 1, 0), "D5");
  assert.equal(nextCellAddress(sheet, layout, "D5", 0, 1), "D5");
});

test("navigation skips across merged cells without getting trapped", () => {
  // Merge B2:C3 (cols 2..3, rows 2..3)
  const { sheet, layout } = makeLayout({ r1: 1, r2: 6, c1: 1, c2: 5 }, [{ r1: 2, r2: 3, c1: 2, c2: 3 }]);
  assert.equal(nextCellAddress(sheet, layout, "B2", 0, 1), "D2");   // Right over 2-col merge
  assert.equal(nextCellAddress(sheet, layout, "B2", 1, 0), "B4");   // Down over 2-row merge
  assert.equal(nextCellAddress(sheet, layout, "D2", 0, -1), "B2");  // Left into merge lands on anchor
  assert.equal(nextCellAddress(sheet, layout, "C4", -1, 0), "B2");  // Up into merge lands on anchor
  assert.equal(nextCellAddress(sheet, layout, "B2", 0, -1), "A2");  // Left out of merge
});

test("printable edit key detection matches single printable chars and excludes shortcuts", () => {
  assert.equal(isPrintableEditKey({ key: "=" }), true);
  assert.equal(isPrintableEditKey({ key: "5" }), true);
  assert.equal(isPrintableEditKey({ key: "a" }), true);
  assert.equal(isPrintableEditKey({ key: "z", ctrlKey: true }), false);
  assert.equal(isPrintableEditKey({ key: "s", metaKey: true }), false);
  assert.equal(isPrintableEditKey({ key: "a", altKey: true }), false);
  assert.equal(isPrintableEditKey({ key: "Enter" }), false);
  assert.equal(isPrintableEditKey({ key: "ArrowDown" }), false);
  assert.equal(isPrintableEditKey({ key: "F2" }), false);
});
