import React, { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";

// The workbook link is private: it is stored in the signed-in user's own
// row in `models` (id excel-link-<userId>), never in source code.
export default function OpenInExcel({ userId }) {
  const rowId = "excel-link-" + userId;
  const [url, setUrl] = useState(null);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    supabase.from("models").select("data").eq("id", rowId).maybeSingle().then(({ data }) => {
      if (!live) return;
      setUrl(data?.data?.url || null);
      setReady(true);
    });
    return () => { live = false; };
  }, [rowId]);

  const save = async () => {
    const v = draft.trim();
    if (!/^https:\/\//i.test(v)) { setErr("Paste the full https link."); return; }
    const { error } = await supabase.from("models").upsert({
      id: rowId, data: { url: v }, owner_id: userId, is_public: false, updated_at: new Date().toISOString(),
    });
    if (error) { setErr(error.message || "Could not save."); return; }
    setUrl(v); setEditing(false); setDraft(""); setErr("");
  };

  if (!ready) return null;
  if (!url || editing) {
    return (
      <div className="xlBar">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Paste your OneDrive Excel link (saved privately)" />
        <button className="xlBtn" onClick={save}>Save link</button>
        {editing && <button className="xlGhost" onClick={() => { setEditing(false); setErr(""); }}>Cancel</button>}
        {err && <div className="xlErr">{err}</div>}
      </div>
    );
  }
  return (
    <div className="xlBar">
      <a className="xlBtn" href={url} target="_blank" rel="noopener noreferrer">Open in Excel ↗</a>
      <button className="xlGhost" onClick={() => setEditing(true)}>Change link</button>
    </div>
  );
}
