import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import {
  MAX_DEAL_BYTES,
  bytesToWorkbookBase64,
  downloadExcelBytes,
  isMasterDescriptor,
  isSitePayload,
  isSiteRecord,
  siteExportFilename,
  normalizeSiteName,
  WORKBOOK_FILENAME,
  workbookBytes,
} from "./excelUnderwriting";
import { prefillWorkbook } from "./prefillWorkbook";
import "./excelUnderwriting.css";

const MASTER_TABLE = "uw_excel_templates";
const DEALS_TABLE = "uw_excel_deals";
const SITE_LIST_COLUMNS = "id,owner_id,site_name,byte_count,created_at,updated_at";
const WorkbookGrid = lazy(() => import("./ExcelWorkbookGrid.jsx"));

export default function ExcelUnderwriting({ userId, fallback = null, onExit = null, dealSeed = null, onSeedUsed = null }) {
  if (!userId) return fallback;
  return <OwnerExcelUnderwriting key={userId} userId={userId} fallback={fallback} onExit={onExit} dealSeed={dealSeed} onSeedUsed={onSeedUsed} />;
}

function sortSites(list) {
  return [...list].sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
}

function OwnerExcelUnderwriting({ userId, fallback, onExit, dealSeed, onSeedUsed }) {
  const [prefill, setPrefill] = useState(null);
  // status: "loading" | "ready" | "none" | "error"
  const [status, setStatus] = useState("loading");
  const [masterBytes, setMasterBytes] = useState(null);
  const [activeBytes, setActiveBytes] = useState(null);
  const [workbookKey, setWorkbookKey] = useState(0);
  const [sites, setSites] = useState([]);
  const [activeSiteId, setActiveSiteId] = useState(null);
  const [siteName, setSiteName] = useState("");
  const [savedSiteName, setSavedSiteName] = useState("");
  const [savedAt, setSavedAt] = useState(null);
  const [siteBusy, setSiteBusy] = useState("");
  const [siteError, setSiteError] = useState("");
  const [loadError, setLoadError] = useState("");
  const active = useRef(null);

  const loadWorkspace = useCallback(async () => {
    if (!userId) return;
    const token = Symbol();
    active.current = token;
    setStatus("loading");
    setLoadError("");
    setSiteError("");
    try {
      const [masterRes, dealsRes] = await Promise.all([
        supabase.from(MASTER_TABLE)
          .select("owner_id,byte_count,xlsx_base64")
          .eq("owner_id", userId)
          .maybeSingle(),
        supabase.from(DEALS_TABLE)
          .select(SITE_LIST_COLUMNS)
          .eq("owner_id", userId)
          .order("updated_at", { ascending: false }),
      ]);
      if (active.current !== token) return;
      if (masterRes.error || !isMasterDescriptor(masterRes.data, userId)) {
        setStatus("none");
        return;
      }
      const bytes = workbookBytes(masterRes.data.xlsx_base64, masterRes.data.byte_count);
      const validSites = !dealsRes.error && Array.isArray(dealsRes.data)
        ? sortSites(dealsRes.data.filter((row) => isSiteRecord(row, userId)))
        : [];
      setMasterBytes(bytes);
      let start = bytes, startName = "";
      if (dealSeed) {
        try {
          const r = prefillWorkbook(bytes, dealSeed);
          if (r.filled.length) { start = r.bytes; startName = normalizeSiteName(dealSeed.address || ""); setPrefill({ bytes: r.bytes, name: dealSeed.address, filled: r.filled, seed: dealSeed }); }
        } catch { /* open the plain master */ }
        onSeedUsed?.();
      }
      setActiveBytes(start);
      setSites(validSites);
      setActiveSiteId(null);
      setSiteName(startName);
      setSavedSiteName("");
      setSavedAt(null);
      setWorkbookKey((k) => k + 1);
      setStatus("ready");
    } catch {
      if (active.current !== token) return;
      setLoadError("Couldn’t load your Excel underwriting workspace.");
      setStatus("error");
    }
  }, [userId]);

  useEffect(() => {
    loadWorkspace();
    return () => { active.current = null; };
  }, [loadWorkspace]);

  const handleSelectSite = useCallback(async (targetId) => {
    const token = active.current;
    setSiteError("");
    if (!targetId || targetId === "__master__") {
      if (!masterBytes) return false;
      setActiveBytes(masterBytes);
      setActiveSiteId(null);
      setSiteName("");
      setSavedSiteName("");
      setSavedAt(null);
      setWorkbookKey((k) => k + 1);
      return true;
    }
    setSiteBusy("loading");
    try {
      const { data, error } = await supabase.from(DEALS_TABLE)
        .select(`${SITE_LIST_COLUMNS},xlsx_base64`)
        .eq("id", targetId)
        .eq("owner_id", userId)
        .single();
      if (active.current !== token) return false;
      if (error || !isSitePayload(data, userId)) {
        throw new Error("Couldn’t open that saved site.");
      }
      const bytes = workbookBytes(data.xlsx_base64, data.byte_count, MAX_DEAL_BYTES);
      setActiveBytes(bytes);
      setActiveSiteId(data.id);
      setSiteName(data.site_name);
      setSavedSiteName(data.site_name);
      setSavedAt(data.updated_at || data.created_at || null);
      setWorkbookKey((k) => k + 1);
      return true;
    } catch (err) {
      if (active.current === token) {
        setSiteError(err?.message || "Couldn’t open that saved site. Try again.");
      }
      return false;
    } finally {
      if (active.current === token) setSiteBusy("");
    }
  }, [masterBytes, userId]);

  const handleSaveSite = useCallback(async (bytes, rawName) => {
    const token = active.current;
    const cleanName = normalizeSiteName(rawName);
    if (!cleanName) {
      setSiteError("Enter a site or deal name before saving.");
      return { ok: false };
    }
    setSiteBusy("saving");
    setSiteError("");
    try {
      const xlsxBase64 = bytesToWorkbookBase64(bytes, MAX_DEAL_BYTES);
      const now = new Date().toISOString();
      const query = activeSiteId
        ? supabase.from(DEALS_TABLE)
          .update({
            site_name: cleanName,
            xlsx_base64: xlsxBase64,
            byte_count: bytes.length,
            updated_at: now,
          })
          .eq("id", activeSiteId)
          .eq("owner_id", userId)
          .select(SITE_LIST_COLUMNS)
          .single()
        : supabase.from(DEALS_TABLE)
          .insert({
            owner_id: userId,
            site_name: cleanName,
            xlsx_base64: xlsxBase64,
            byte_count: bytes.length,
            updated_at: now,
          })
          .select(SITE_LIST_COLUMNS)
          .single();

      const { data, error } = await query;
      if (active.current !== token) return { ok: false };
      if (error || !isSiteRecord(data, userId)) {
        throw new Error("Couldn’t save this site. Try again.");
      }
      setSites((prev) => sortSites([data, ...prev.filter((row) => row.id !== data.id)]));
      setActiveSiteId(data.id);
      setSiteName(data.site_name);
      setSavedSiteName(data.site_name);
      setSavedAt(data.updated_at || now);
      return { ok: true, row: data };
    } catch (err) {
      if (active.current === token) {
        setSiteError(err?.message || "Couldn’t save this site. Try again.");
      }
      return { ok: false };
    } finally {
      if (active.current === token) setSiteBusy("");
    }
  }, [activeSiteId, userId]);

  const handleNewSite = useCallback(() => {
    if (!masterBytes) return;
    setSiteError("");
    setActiveBytes(masterBytes);
    setActiveSiteId(null);
    setSiteName("");
    setSavedSiteName("");
    setSavedAt(null);
    setWorkbookKey((k) => k + 1);
  }, [masterBytes]);

  const handleDeleteSite = useCallback(async (targetId) => {
    const token = active.current;
    if (!targetId) return false;
    setSiteBusy("deleting");
    setSiteError("");
    try {
      const { error } = await supabase.from(DEALS_TABLE)
        .delete()
        .eq("id", targetId)
        .eq("owner_id", userId);
      if (active.current !== token) return false;
      if (error) throw new Error("Couldn’t delete that saved site.");
      setSites((prev) => prev.filter((row) => row.id !== targetId));
      if (activeSiteId === targetId && masterBytes) {
        setActiveBytes(masterBytes);
        setActiveSiteId(null);
        setSiteName("");
        setSavedSiteName("");
        setSavedAt(null);
        setWorkbookKey((k) => k + 1);
      }
      return true;
    } catch (err) {
      if (active.current === token) {
        setSiteError(err?.message || "Couldn’t delete that saved site.");
      }
      return false;
    } finally {
      if (active.current === token) setSiteBusy("");
    }
  }, [activeSiteId, masterBytes, userId]);

  const handleDownloadMaster = useCallback(() => {
    if (!masterBytes) return;
    downloadExcelBytes(masterBytes, WORKBOOK_FILENAME);
  }, [masterBytes]);

  if (status === "none") return fallback;
  if (status === "loading") {
    return (
      <div className="uwExcelLoading" role="status">
        Loading Excel underwriting workspace…
      </div>
    );
  }
  if (status === "error") {
    return (
      <section className="uwExcel uwExcel--error" role="alert">
        <div>
          <h2>Development Pro Forma</h2>
          <p className="uwExcel__error">{loadError || "Couldn’t open the spreadsheet."}</p>
        </div>
        <div className="uwExcel__choices">
          <button type="button" className="uwExcel__action" onClick={loadWorkspace}>Try again</button>
          {onExit && <button type="button" className="uwExcel__action uwExcel__download" onClick={onExit}>← Back to deal</button>}
        </div>
      </section>
    );
  }

  return (
    <>
    {prefill && !activeSiteId && (
      <div className="uwPrefill">
        <div><strong>Prefilled for {prefill.name}</strong>
          <span>{[prefill.seed.lotSf ? `Lot ${Number(prefill.seed.lotSf).toLocaleString("en-US")} SF` : "", prefill.seed.buildableSf ? `Buildable ${Number(prefill.seed.buildableSf).toLocaleString("en-US")} SF` : "", prefill.seed.far ? `FAR ${prefill.seed.far}` : ""].filter(Boolean).join(" · ")}</span></div>
        <button type="button" className="xlBtn" onClick={() => downloadExcelBytes(prefill.bytes, siteExportFilename(prefill.name))}>Download for Excel ↓</button>
      </div>
    )}
    <Suspense fallback={<div className="uwExcelLoading" role="status">Opening spreadsheet…</div>}>
      <WorkbookGrid
        key={workbookKey}
        bytes={activeBytes}
        isMaster={!activeSiteId}
        sites={sites}
        activeSiteId={activeSiteId}
        siteName={siteName}
        savedSiteName={savedSiteName}
        savedAt={savedAt}
        siteBusy={siteBusy}
        siteError={siteError}
        onSiteNameChange={(val) => { setSiteName(val); if (siteError) setSiteError(""); }}
        onSelectSite={handleSelectSite}
        onSaveSite={handleSaveSite}
        onNewSite={handleNewSite}
        onDeleteSite={handleDeleteSite}
        onDownloadMaster={handleDownloadMaster}
        onExit={onExit}
      />
    </Suspense>
    </>
  );
}
