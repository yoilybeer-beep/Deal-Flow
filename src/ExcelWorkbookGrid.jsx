import React, { useEffect, useMemo, useRef, useState } from "react";
import { cellAddress, cellPosition, colLabel, gridKey, recalculate } from "./excelGridCalc.js";
import { loadGridBook, verifyTemplate, editableText, displayGridValue, makeGridEdit } from "./excelGridBook.js";
import { changeGridStructure, downloadStructuredBytes } from "./excelGridStructure.js";
import { isPrintableEditKey, nextCellAddress, withinSheet } from "./excelGridNav.js";
import {
  downloadExcelBytes,
  formatSavedTime,
  formatShortDate,
  normalizeSiteName,
  siteExportFilename,
} from "./excelUnderwriting.js";
import "./excelGrid.css";

function worksheetLayout(sheet) {
  const { r1, r2, c1, c2 } = sheet.bounds;
  const anchors = new Map();
  const covered = new Map();
  for (const b of sheet.merges) {
    const endRow = Math.min(r2, b.r2);
    const endCol = Math.min(c2, b.c2);
    if (b.r1 < r1 || b.c1 < c1 || b.r1 > endRow || b.c1 > endCol) continue;
    const a = cellAddress(b.r1, b.c1);
    anchors.set(a, { rowSpan: endRow - b.r1 + 1, colSpan: endCol - b.c1 + 1 });
    for (let r = b.r1; r <= endRow; r++) {
      for (let c = b.c1; c <= endCol; c++) {
        if (r !== b.r1 || c !== b.c1) covered.set(cellAddress(r, c), a);
      }
    }
  }
  const rows = Array.from({ length: r2 - r1 + 1 }, (_, i) => i + r1);
  const cols = Array.from({ length: c2 - c1 + 1 }, (_, i) => i + c1);
  return { anchors, covered, rows, cols };
}

const firstCell = (s) => cellAddress(s.bounds.r1, s.bounds.c1);

export default function ExcelWorkbookGrid({
  bytes,
  isMaster = true,
  sites = [],
  activeSiteId = null,
  siteName = "",
  savedSiteName = "",
  savedAt = null,
  siteBusy = "",
  siteError = "",
  onSiteNameChange,
  onSelectSite,
  onSaveSite,
  onNewSite,
  onDeleteSite,
  onDownloadMaster,
  onExit = null,
}) {
  const loaded = useMemo(() => {
    try {
      const book = loadGridBook(bytes);
      const baseline = isMaster ? verifyTemplate(book).out : recalculate(book);
      return { book, baseline };
    } catch (error) {
      return { error: error.message || "Couldn’t open the spreadsheet." };
    }
  }, [bytes, isMaster]);

  if (loaded.error) {
    return (
      <div className="egFail" role="alert">
        <p>{loaded.error} You can still download the original master or start a fresh site.</p>
        <div className="egFailActions">
          {!isMaster && onNewSite && (
            <button type="button" className="egButton egMain" onClick={onNewSite}>New from Master</button>
          )}
          {onDownloadMaster && (
            <button type="button" className="egButton egSecondary" onClick={onDownloadMaster}>Download master</button>
          )}
        </div>
      </div>
    );
  }

  return (
    <Grid
      book={loaded.book}
      baseline={loaded.baseline}
      sites={sites}
      activeSiteId={activeSiteId}
      siteName={siteName}
      savedSiteName={savedSiteName}
      savedAt={savedAt}
      siteBusy={siteBusy}
      siteError={siteError}
      onSiteNameChange={onSiteNameChange}
      onSelectSite={onSelectSite}
      onSaveSite={onSaveSite}
      onNewSite={onNewSite}
      onDeleteSite={onDeleteSite}
      onDownloadMaster={onDownloadMaster}
      onExit={onExit}
    />
  );
}

function Grid({
  book: originalBook,
  baseline,
  sites,
  activeSiteId,
  siteName,
  savedSiteName,
  savedAt,
  siteBusy,
  siteError,
  onSiteNameChange,
  onSelectSite,
  onSaveSite,
  onNewSite,
  onDeleteSite,
  onDownloadMaster,
  onExit,
}) {
  const [book, setBook] = useState(originalBook);
  const [structureCount, setStructureCount] = useState(0);
  const [tab, setTab] = useState(0);
  const [edits, setEdits] = useState(() => new Map());
  const [sel, setSel] = useState(() => firstCell(originalBook.sheets[0]));
  const [pending, setPending] = useState(null);
  const [editingMode, setEditingMode] = useState(null); // null | "cell" | "bar"
  const [hint, setHint] = useState("");
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [undoLength, setUndoLength] = useState(0);
  const [axisPanel, setAxisPanel] = useState(null);
  const [confirmDeleteAxis, setConfirmDeleteAxis] = useState(null);
  const [confirmDeleteSite, setConfirmDeleteSite] = useState(false);
  const [pendingAction, setPendingAction] = useState(null); // { type: "new" } | { type: "select", id, label }
  const [savedState, setSavedState] = useState(() => ({ book: originalBook, edits }));

  const currentEdits = useRef(edits);
  const currentPending = useRef(null);
  const undo = useRef([]);
  const focusRef = useRef(null);
  const cancellingRef = useRef(false);
  const inputRef = useRef(null);
  const cellInputRef = useRef(null);
  const siteInputRef = useRef(null);
  const viewport = useRef(null);
  const axisMenu = useRef(null);

  const sheet = book.sheets[tab];
  const layout = useMemo(() => worksheetLayout(sheet), [sheet]);

  const widths = useMemo(() => {
    const out = new Map(layout.cols.map((c) => [c, sheet.colWidths.get(c) || 86]));
    for (const [addr, cell] of sheet.cells) {
      if (typeof cell.value !== "number" || layout.covered.has(addr) || (layout.anchors.get(addr)?.colSpan || 1) > 1) continue;
      const p = cellPosition(addr);
      if (!withinSheet(sheet, p)) continue;
      const fmt = book.styles[cell.style] || {};
      const displayed = displayGridValue(cell.value, fmt.numFmt || "General", book.date1904);
      const min = Math.min(280, Math.ceil(displayed.length * (fmt.size || 12) * 0.63 + 19));
      out.set(p.col, Math.max(min, out.get(p.col) || 86));
    }
    return out;
  }, [book, sheet, layout]);

  const key = gridKey(sheet.name, sel);
  const original = sheet.cells.get(sel);
  const source = edits.get(key) || original;
  const style = book.styles[original?.style ?? 0] || {};
  const label = `${sheet.name} ${sel}`;
  const textValue = pending?.key === key ? pending.text : editableText(source, style, book.date1904);

  const hasCellOrStructureChanges = savedState.book !== book || savedState.edits !== edits || pending !== null;
  const hasNameRename = !!activeSiteId && normalizeSiteName(siteName) !== normalizeSiteName(savedSiteName);
  const isDirty = hasCellOrStructureChanges || hasNameRename;

  const setDraft = (draft) => {
    currentPending.current = draft;
    setPending(draft);
  };

  const snapshot = () => ({ book, edits: currentEdits.current, structureCount, tab, sel });

  const pushUndo = () => {
    undo.current = [...undo.current.slice(-29), snapshot()];
    setUndoLength(undo.current.length);
  };

  const putChanges = (next) => {
    pushUndo();
    currentEdits.current = next;
    setEdits(next);
    setNotice("");
  };

  const changeSet = useMemo(() => {
    if (!pending || pending.key !== key || pending.text.startsWith("=")) return edits;
    try {
      const v = makeGridEdit(pending.text, style, book.date1904);
      const next = new Map(edits);
      next.set(key, v);
      return next;
    } catch {
      return edits;
    }
  }, [edits, pending, key, style, book.date1904]);

  const results = useMemo(
    () => (changeSet.size || book !== originalBook ? recalculate(book, changeSet) : baseline),
    [book, originalBook, changeSet, baseline],
  );
  const errorCount = Array.from(results.values()).filter((r) => r.error).length;

  useEffect(() => {
    if (!focusRef.current) return;
    const id = focusRef.current;
    focusRef.current = null;
    viewport.current?.querySelector(`[data-cell="${id}"]`)?.focus();
  }, [sel, tab, book]);

  useEffect(() => {
    if (editingMode !== "cell") return;
    const el = cellInputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const len = el.value.length;
    try { el.setSelectionRange(len, len); } catch { /* ignore */ }
  }, [editingMode, sel, tab]);

  function focusCell(addr = sel) {
    viewport.current?.querySelector(`[data-cell="${addr}"]`)?.focus();
  }

  function saveDraft() {
    const draft = currentPending.current;
    if (!draft || draft.key !== key) return true;
    try {
      const v = makeGridEdit(draft.text, style, book.date1904);
      const next = new Map(currentEdits.current);
      next.set(key, v);
      putChanges(next);
      setDraft(null);
      setHint("");
      return true;
    } catch (err) {
      setHint(err.message);
      return false;
    }
  }

  function select(addr, focus = true) {
    if (!saveDraft()) return;
    setEditingMode(null);
    const target = layout.covered.get(addr) || addr;
    if (focus) {
      if (sel === target) focusCell(target);
      else focusRef.current = target;
    }
    setHint("");
    setSel(target);
    setAxisPanel(null);
    setConfirmDeleteAxis(null);
  }

  function startInlineEdit(initialText, replace) {
    setDraft({ key, text: initialText });
    setEditingMode("cell");
    setHint("");
    setAxisPanel(null);
    setConfirmDeleteAxis(null);
    if (!replace && cellInputRef.current) {
      cellInputRef.current.focus({ preventScroll: true });
    }
  }

  function clickCell(addr) {
    const target = layout.covered.get(addr) || addr;
    if (editingMode === "cell" && target === sel) return;
    const tapping = window.matchMedia?.("(pointer: coarse)").matches;
    select(target, !tapping);
    if (tapping) {
      setEditingMode("bar");
      inputRef.current?.focus({ preventScroll: true });
    }
  }

  function selectSheet(i) {
    if (i === tab || !saveDraft()) return;
    setEditingMode(null);
    const s = book.sheets[i];
    setSel(firstCell(s));
    setTab(i);
    setHint("");
    setNotice("");
    setAxisPanel(null);
    setConfirmDeleteAxis(null);
    if (viewport.current) {
      viewport.current.scrollTop = 0;
      viewport.current.scrollLeft = 0;
    }
  }

  function moveBy(dr, dc) {
    const target = nextCellAddress(sheet, layout, sel, dr, dc);
    select(target, true);
  }

  function clearSelectedCell() {
    const next = new Map(currentEdits.current);
    next.set(key, { kind: "blank", value: null });
    putChanges(next);
  }

  function keyboard(e) {
    if (editingMode !== null) return;
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT" || e.target.tagName === "BUTTON") return;
    const dirs = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
      e.preventDefault();
      undoEdit();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      triggerSaveSite();
    } else if (dirs[e.key]) {
      e.preventDefault();
      moveBy(...dirs[e.key]);
    } else if (e.key === "Tab") {
      e.preventDefault();
      moveBy(0, e.shiftKey ? -1 : 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      moveBy(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === "F2") {
      e.preventDefault();
      startInlineEdit(textValue, false);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      clearSelectedCell();
    } else if (isPrintableEditKey(e)) {
      e.preventDefault();
      startInlineEdit(e.key, true);
    }
  }

  function handleEditKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancellingRef.current = true;
      setDraft(null);
      setEditingMode(null);
      setHint("");
      focusCell(sel);
      setTimeout(() => { cancellingRef.current = false; }, 0);
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (saveDraft()) {
        setEditingMode(null);
        moveBy(e.shiftKey ? -1 : 1, 0);
      }
    } else if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      if (saveDraft()) {
        setEditingMode(null);
        moveBy(0, e.shiftKey ? -1 : 1);
      }
    }
  }

  function handleEditorBlur(e) {
    if (cancellingRef.current) return;
    const nextFocus = e.relatedTarget;
    if (nextFocus && (nextFocus === inputRef.current || nextFocus === cellInputRef.current)) {
      setEditingMode(nextFocus === inputRef.current ? "bar" : "cell");
      return;
    }
    if (saveDraft()) {
      setEditingMode(null);
    }
  }

  function handlePaste(e) {
    const val = e.clipboardData?.getData("text/plain");
    if (val == null) return;
    if ((e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") && !/[\n\t]/.test(val)) return;
    if (e.target === siteInputRef.current) return;
    if (val.length > 40000) {
      e.preventDefault();
      setHint("That paste is too large. Try a smaller cell range.");
      return;
    }
    const rows = val.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").map((line) => line.split("\t"));
    const { row, col } = cellPosition(sel);
    const items = [];
    try {
      for (const [i, line] of rows.entries()) {
        for (const [j, cell] of line.entries()) {
          const r = row + i;
          const c = col + j;
          if (!withinSheet(sheet, { row: r, col: c })) throw new Error("The pasted range runs off this sheet.");
          const a = cellAddress(r, c);
          if (layout.covered.has(a)) continue;
          const fmt = book.styles[sheet.cells.get(a)?.style ?? 0] || {};
          items.push([gridKey(sheet.name, a), makeGridEdit(cell, fmt, book.date1904)]);
        }
      }
      e.preventDefault();
      setDraft(null);
      setEditingMode(null);
      const next = new Map(currentEdits.current);
      for (const [k, v] of items) next.set(k, v);
      putChanges(next);
      setHint("");
    } catch (err) {
      e.preventDefault();
      setHint(err.message);
    }
  }

  function handleCopy(e) {
    if (e.target.tagName === "INPUT") return;
    const r = results.get(key);
    const v = r?.error || r?.value;
    if (v == null) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", displayGridValue(v, style.numFmt || "General", book.date1904));
  }

  function undoEdit() {
    const prior = undo.current.pop();
    if (!prior) return;
    setDraft(null);
    setEditingMode(null);
    currentEdits.current = prior.edits;
    setEdits(prior.edits);
    setBook(prior.book);
    setStructureCount(prior.structureCount);
    setSel(prior.sel);
    setTab(prior.tab);
    setUndoLength(undo.current.length);
    setHint("");
    setNotice("Undid last change.");
    setAxisPanel(null);
    setConfirmDeleteAxis(null);
  }

  function showAxis(axis = null, index = null) {
    if (!saveDraft()) return;
    setEditingMode(null);
    setConfirmDeleteAxis(null);
    setConfirmDeleteSite(false);
    setPendingAction(null);
    setHint("");
    setNotice("");
    setAxisPanel(axisPanel && axis === null ? null : { axis, index });
  }

  const currentPosition = cellPosition(sel);
  const axisCol = axisPanel?.axis === "col" ? axisPanel.index : currentPosition.col;
  const axisRow = axisPanel?.axis === "row" ? axisPanel.index : currentPosition.row;

  function runStructure(axis, mode, at) {
    if (!saveDraft()) return;
    setEditingMode(null);
    try {
      const next = changeGridStructure(book, currentEdits.current, { sheet: sheet.name, axis, mode, at });
      const s = next.sheets[tab];
      pushUndo();
      setBook(next);
      const blank = new Map();
      currentEdits.current = blank;
      setEdits(blank);
      setStructureCount((n) => n + 1);
      setDraft(null);
      const b = s.bounds;
      const sl = worksheetLayout(s);
      const p = { ...currentPosition };
      if (axis === "col") p.col = Math.min(at, b.c2);
      else p.row = Math.min(at, b.r2);
      let pos = cellAddress(p.row, p.col);
      if (sl.covered.has(pos)) {
        const candidates = axis === "col" ? sl.rows.map((r) => cellAddress(r, p.col)) : sl.cols.map((c) => cellAddress(p.row, c));
        pos = candidates.find((a) => !sl.covered.has(a)) || sl.covered.get(pos);
      }
      focusRef.current = pos;
      setSel(pos);
      setAxisPanel(null);
      setConfirmDeleteAxis(null);
      setHint("");
      const loc = axis === "col" ? `column ${colLabel(at)}` : `row ${at}`;
      setNotice(`${mode === "insert" ? "Inserted" : "Deleted"} ${loc}.`);
    } catch (error) {
      setHint(error.message || "Couldn’t change the sheet.");
      setConfirmDeleteAxis(null);
    }
  }

  async function triggerSaveSite() {
    if (!onSaveSite || siteBusy || !saveDraft()) return;
    setEditingMode(null);
    setPendingAction(null);
    setConfirmDeleteSite(false);
    const cleanName = normalizeSiteName(siteName);
    if (!cleanName) {
      setHint("Enter a site or deal name (e.g. 2017 Walton Ave) to save.");
      siteInputRef.current?.focus();
      return;
    }
    setHint("");
    try {
      const current = currentEdits.current;
      const outBytes = downloadStructuredBytes(book, current, book !== originalBook || current.size > 0);
      const res = await onSaveSite(outBytes, cleanName);
      if (res?.ok) {
        setSavedState({ book, edits: current });
        setNotice(`Saved "${cleanName}".`);
      }
    } catch (error) {
      setHint(error.message || "Couldn’t prepare workbook for saving.");
    }
  }

  function requestSiteSwitch(nextValue) {
    if (!onSelectSite || siteBusy) return;
    if (!saveDraft()) return;
    setEditingMode(null);
    setConfirmDeleteSite(false);
    const currentValue = activeSiteId || "__master__";
    if (nextValue === currentValue) return;
    const found = sites.find((s) => s.id === nextValue);
    const targetLabel = nextValue === "__master__" ? "New from Master" : (found?.site_name || "selected site");
    if (isDirty) {
      setPendingAction({ type: "select", id: nextValue, label: targetLabel });
      return;
    }
    onSelectSite(nextValue);
  }

  function requestNewSite() {
    if (!onNewSite || siteBusy) return;
    if (!saveDraft()) return;
    setEditingMode(null);
    setConfirmDeleteSite(false);
    if (isDirty) {
      setPendingAction({ type: "new", label: "a fresh site from Master" });
      return;
    }
    onNewSite();
  }

  async function confirmPendingAction() {
    const act = pendingAction;
    setPendingAction(null);
    if (!act) return;
    if (act.type === "new") {
      onNewSite?.();
    } else if (act.type === "select") {
      await onSelectSite?.(act.id);
    }
  }

  async function confirmRemoveSite() {
    if (!activeSiteId || !onDeleteSite) return;
    setConfirmDeleteSite(false);
    await onDeleteSite(activeSiteId);
  }

  function saveExcelCopy() {
    if (exporting || !saveDraft()) return;
    setEditingMode(null);
    setExporting(true);
    setHint("");
    try {
      const current = currentEdits.current;
      const outBytes = downloadStructuredBytes(book, current, book !== originalBook);
      const filename = siteExportFilename(siteName);
      downloadExcelBytes(outBytes, filename);
      setNotice(`Downloaded ${filename}. Master is unchanged.`);
    } catch (error) {
      setHint(error.message || "Couldn’t export the workbook.");
    } finally {
      setExporting(false);
    }
  }

  const savedLabel = savedAt ? formatSavedTime(savedAt) : "";

  return (
    <section className="excelGrid" aria-label="Development Pro Forma spreadsheet" onPaste={handlePaste}>
      <div className="egToolbar" role="toolbar" aria-label="Workbook controls">
        <div className="egToolbarRow egToolbarRow--sites">
          {onExit && (
            <button type="button" className="egButton egSecondary" onClick={onExit}>← Back</button>
          )}
          <label className="egSelectWrap">
            <span className="egSrOnly">Saved sites</span>
            <select
              className="egSelect"
              aria-label="Saved sites"
              value={activeSiteId || "__master__"}
              disabled={!!siteBusy}
              onChange={(e) => requestSiteSwitch(e.target.value)}
            >
              <option value="__master__">New from Master</option>
              {sites.map((s) => {
                const dt = formatShortDate(s.updated_at || s.created_at);
                return (
                  <option key={s.id} value={s.id}>
                    {s.site_name}{dt ? ` · ${dt}` : ""}
                  </option>
                );
              })}
            </select>
          </label>
          <input
            ref={siteInputRef}
            type="text"
            className="egSiteInput"
            maxLength={160}
            aria-label="Site or deal name"
            placeholder="Site / Deal name (e.g. 2017 Walton Ave)"
            value={siteName}
            disabled={!!siteBusy}
            onChange={(e) => onSiteNameChange?.(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                triggerSaveSite();
              }
            }}
          />
          <button
            type="button"
            className="egButton egPrimary"
            onClick={triggerSaveSite}
            disabled={!!siteBusy}
          >
            {siteBusy === "saving" ? "Saving…" : "Save site"}
          </button>
          <button
            type="button"
            className="egButton egSecondary"
            onClick={requestNewSite}
            disabled={!!siteBusy}
          >
            + New site
          </button>
          {activeSiteId && (
            <button
              type="button"
              className="egButton egDeleteOutline"
              onClick={() => { setPendingAction(null); setConfirmDeleteSite(true); }}
              disabled={!!siteBusy}
            >
              {siteBusy === "deleting" ? "Deleting…" : "Delete site"}
            </button>
          )}
          <div className="egSaveStatus" aria-live="polite">
            {isDirty && (
              <span className="egDirtyBadge" title="Unsaved changes">
                <span className="egDirtyDot" aria-hidden="true" />Unsaved
              </span>
            )}
            {!isDirty && savedLabel && (
              <span className="egSavedBadge">Saved {savedLabel}</span>
            )}
            {!isDirty && !savedLabel && (
              <span className="egMasterBadge">Master template</span>
            )}
          </div>
        </div>

        <div className="egToolbarRow egToolbarRow--tools">
          <div className="egToolGroup">
            <button className="egButton egSecondary" type="button" onClick={undoEdit} disabled={!undoLength}>
              Undo
            </button>
            <button
              className="egButton egSecondary"
              ref={axisMenu}
              type="button"
              onClick={() => showAxis()}
              aria-expanded={axisPanel !== null}
              aria-controls="excel-grid-structure"
            >
              Rows &amp; columns
            </button>
          </div>
          <div className="egToolGroup">
            <button className="egButton egSecondary" type="button" onClick={saveExcelCopy} disabled={exporting}>
              {exporting ? "Exporting…" : "Save Excel copy"}
            </button>
            {onDownloadMaster && (
              <button className="egButton egGhost" type="button" onClick={onDownloadMaster}>
                Download master
              </button>
            )}
          </div>
        </div>
      </div>

      {pendingAction && (
        <div className="egConfirm" role="alert">
          <span>You have unsaved changes. Discard them and open {pendingAction.label}?</span>
          <button type="button" className="egButton egSecondary" onClick={() => setPendingAction(null)}>
            Keep editing
          </button>
          <button type="button" className="egButton egDanger" onClick={confirmPendingAction}>
            Discard changes
          </button>
        </div>
      )}

      {confirmDeleteSite && activeSiteId && (
        <div className="egConfirm" role="alert">
          <span>Delete saved site “{savedSiteName || siteName}”? Your master template will not change.</span>
          <button type="button" className="egButton egSecondary" onClick={() => setConfirmDeleteSite(false)}>
            Cancel
          </button>
          <button type="button" className="egButton egDanger" onClick={confirmRemoveSite}>
            Delete site
          </button>
        </div>
      )}

      {axisPanel !== null && (
        <div id="excel-grid-structure" className="egStructure" role="region" aria-label="Insert or delete rows and columns">
          <fieldset>
            <legend>Row {axisRow}</legend>
            <button type="button" className="egButton egSecondary" onClick={() => runStructure("row", "insert", axisRow)}>Insert above</button>
            <button type="button" className="egButton egSecondary" onClick={() => runStructure("row", "insert", axisRow + 1)}>Insert below</button>
            <button type="button" className="egButton egDelete" onClick={() => setConfirmDeleteAxis({ axis: "row", at: axisRow, label: `row ${axisRow}` })}>Delete row</button>
          </fieldset>
          <fieldset>
            <legend>Column {colLabel(axisCol)}</legend>
            <button type="button" className="egButton egSecondary" onClick={() => runStructure("col", "insert", axisCol)}>Insert left</button>
            <button type="button" className="egButton egSecondary" onClick={() => runStructure("col", "insert", axisCol + 1)}>Insert right</button>
            <button type="button" className="egButton egDelete" onClick={() => setConfirmDeleteAxis({ axis: "col", at: axisCol, label: `column ${colLabel(axisCol)}` })}>Delete column</button>
          </fieldset>
          <button type="button" className="egButton egGhost" onClick={() => { setAxisPanel(null); setConfirmDeleteAxis(null); }}>Done</button>
          {confirmDeleteAxis && (
            <div className="egConfirm egDeleteConfirm" role="alert">
              <span>Delete {confirmDeleteAxis.label} on {sheet.name}? Formulas pointing to deleted cells will show #REF!.</span>
              <button type="button" className="egButton egSecondary" onClick={() => setConfirmDeleteAxis(null)}>Keep {confirmDeleteAxis.label}</button>
              <button type="button" className="egButton egDanger" onClick={() => runStructure(confirmDeleteAxis.axis, "delete", confirmDeleteAxis.at)}>Delete {confirmDeleteAxis.label}</button>
            </div>
          )}
        </div>
      )}

      <div className="egFormulaBar">
        <output className="egAddress" aria-label="Selected cell">{sel}</output>
        <label htmlFor="excel-grid-fx" aria-label="Formula bar" className="egFx">fx</label>
        <input
          id="excel-grid-fx"
          ref={inputRef}
          type="text"
          maxLength={4096}
          aria-label={`Edit ${label}`}
          value={textValue}
          onFocus={() => setEditingMode("bar")}
          onChange={(e) => setDraft({ key, text: e.target.value })}
          onBlur={handleEditorBlur}
          onKeyDown={handleEditKey}
          spellCheck={false}
          autoComplete="off"
        />
        <button
          type="button"
          className="egButton egApply"
          onClick={() => {
            if (saveDraft()) {
              setEditingMode(null);
              focusCell(sel);
            }
          }}
        >
          Apply
        </button>
      </div>

      {(hint || siteError || errorCount > 0 || notice) && (
        <div className="egStatusStrip" role={hint || siteError || errorCount > 0 ? "alert" : "status"}>
          {(hint || siteError) && <span className="egHint">{hint || siteError}</span>}
          {errorCount > 0 && (
            <span className="egHint">
              {errorCount} formula {errorCount === 1 ? "cell has" : "cells have"} an error. Undo or edit the formula.
            </span>
          )}
          {notice && !hint && !siteError && <span className="egNotice">{notice}</span>}
        </div>
      )}

      <div className="egViewport" ref={viewport} onKeyDown={keyboard} onCopy={handleCopy}>
        <table
          className="egCells"
          aria-label={sheet.name}
          style={{ width: 44 + layout.cols.reduce((t, c) => t + (widths.get(c) || 86), 0) }}
        >
          <colgroup>
            <col style={{ width: 44 }} />
            {layout.cols.map((c) => <col key={c} style={{ width: widths.get(c) || 86 }} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="egCorner" aria-hidden="true" />
              {layout.cols.map((c) => (
                <th
                  key={c}
                  scope="col"
                  className={c === (axisPanel?.axis === "col" ? axisCol : currentPosition.col) ? "egHeaderSelected" : ""}
                >
                  <button
                    type="button"
                    className="egHeaderButton"
                    title={`Column ${colLabel(c)} options`}
                    aria-label={`Column ${colLabel(c)} options`}
                    onClick={() => showAxis("col", c)}
                    onContextMenu={(e) => { e.preventDefault(); showAxis("col", c); }}
                  >
                    {colLabel(c)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {layout.rows.map((row) => (
              <tr key={row} style={{ height: sheet.rowHeights.get(row) || 26 }}>
                <th
                  scope="row"
                  className={row === (axisPanel?.axis === "row" ? axisRow : currentPosition.row) ? "egHeaderSelected" : ""}
                >
                  <button
                    type="button"
                    className="egHeaderButton"
                    title={`Row ${row} options`}
                    aria-label={`Row ${row} options`}
                    onClick={() => showAxis("row", row)}
                    onContextMenu={(e) => { e.preventDefault(); showAxis("row", row); }}
                  >
                    {row}
                  </button>
                </th>
                {layout.cols.map((col) => {
                  const a = cellAddress(row, col);
                  if (layout.covered.has(a)) return null;
                  const k = gridKey(sheet.name, a);
                  const base = sheet.cells.get(a);
                  const fmt = book.styles[base?.style ?? 0] || {};
                  const r = results.get(k);
                  const selected = a === sel;
                  const inlineEditing = selected && editingMode === "cell";
                  const calc = (changeSet.get(k) || base)?.kind === "formula";
                  const val = r?.error || displayGridValue(r?.value, fmt.numFmt || "General", book.date1904);
                  const { rowSpan = 1, colSpan = 1 } = layout.anchors.get(a) || {};
                  const color = r?.error ? "#9B262B" : fmt.color || (calc ? "#111827" : "#0b4f8c");
                  return (
                    <td
                      key={a}
                      data-cell={a}
                      colSpan={colSpan}
                      rowSpan={rowSpan}
                      tabIndex={selected && !inlineEditing ? 0 : -1}
                      aria-label={`${a}${val !== "" ? ": " + val : ""}`}
                      title={`${a}${val !== "" ? ": " + val : ""}`}
                      className={`${selected ? "egSelected " : ""}${inlineEditing ? "egEditing " : ""}${r?.error ? "egError" : ""}`}
                      style={{
                        backgroundColor: fmt.background || "#ffffff",
                        color,
                        fontWeight: fmt.bold ? 700 : 400,
                        fontStyle: fmt.italic ? "italic" : "normal",
                        fontSize: fmt.size || 12,
                        textAlign: fmt.align === "center" ? "center" : (fmt.align === "right" || typeof r?.value === "number") ? "right" : "left",
                      }}
                      onClick={() => clickCell(a)}
                      onDoubleClick={() => startInlineEdit(editableText(edits.get(k) || base, fmt, book.date1904), false)}
                    >
                      {inlineEditing ? (
                        <input
                          ref={cellInputRef}
                          type="text"
                          className="egInlineInput"
                          maxLength={4096}
                          aria-label={`Inline edit ${a}`}
                          value={textValue}
                          onChange={(e) => setDraft({ key, text: e.target.value })}
                          onKeyDown={handleEditKey}
                          onBlur={handleEditorBlur}
                          spellCheck={false}
                          autoComplete="off"
                        />
                      ) : (
                        <span className={fmt.wrap ? "egWrap" : "egCellValue"}>{val}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="egBottomBar">
        <div className="egTabs" role="tablist" aria-label="Workbook tabs">
          {book.sheets.map((s, i) => (
            <button
              key={s.name}
              type="button"
              role="tab"
              className="egTab"
              aria-selected={i === tab}
              aria-pressed={i === tab}
              onClick={() => selectSheet(i)}
            >
              {s.name}
            </button>
          ))}
        </div>
        <div className="egMeta">
          <span>
            {edits.size} {edits.size === 1 ? "edit" : "edits"}
            {structureCount ? ` · ${structureCount} layout ${structureCount === 1 ? "change" : "changes"}` : ""}
          </span>
        </div>
      </div>
    </section>
  );
}
