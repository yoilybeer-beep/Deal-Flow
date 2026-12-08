import React, { useState, useEffect, useMemo } from "react";
import { supabase } from "./supabaseClient";
import { QuickActions, FollowUpQuick, todayISO, shortDay } from "./crmKit";
import { readOpportunityState, commitOpportunityState } from "./opportunityState";
import { prospectKey, prospectStage, street, CLOSED_STAGES, BOARD_BOROUGHS } from "./opportunityBoard";
import { opportunityCard } from "./opportunityEdits";
import "./followUps.css";

/* ============================================================
   FOLLOW-UPS — every follow-up in one list, soonest first.
   Sources (no schema change):
   - contacts.follow_up_date          (people; those added from New Opportunities
                                       are linked to their opportunity via the
                                       opps-state row: contacts[id].prospectKey)
   - buyers.data.followUpDate, deals.data.followUpDate
   - opportunity cards: opps-state prospects[key].followUp (a date set on the
     card itself, no contact needed)
   Marking one Done / moving its date also updates the opportunity's call-back,
   so the board and this list always agree.
   ============================================================ */

const plusDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const dayDiff = (iso) => {
  const a = new Date(iso + "T12:00:00"), b = new Date(todayISO() + "T12:00:00");
  return Math.round((a - b) / 86400000);
};
const bigDate = (iso) => {
  const d = new Date(iso + "T12:00:00");
  return { dow: d.toLocaleDateString("en-US", { weekday: "short" }), md: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) };
};
const whenWord = (iso) => {
  const n = dayDiff(iso);
  if (n < -1) return `${-n} days overdue`;
  if (n === -1) return "Yesterday";
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return `In ${n} days`;
};
const SECTIONS = [
  ["fuOverdue", "Overdue", (n) => n < 0],
  ["fuToday", "Today", (n) => n === 0],
  ["fuWeek", "Next 7 days", (n) => n > 0 && n <= 7],
  ["fuLater", "Later", (n) => n > 7],
];
const FILTERS = [["all", "All"], ["opportunity", "Opportunities"], ["contact", "Contacts"], ["buyer", "Buyers"], ["deal", "Deals"]];

export default function FollowUps({ userId, notify, onGo, top, onFollowUpChange }) {
  const [items, setItems] = useState(null);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState("all");
  const [areas, setAreas] = useState([]);

  const load = async () => {
    try {
      const [c, b, d, bt, st] = await Promise.all([
        supabase.from("contacts").select("id, name, phone, email, area, address, follow_up_date, last_contacted").not("follow_up_date", "is", null),
        supabase.from("buyers").select("id, data"),
        supabase.from("deals").select("id, data"),
        supabase.from("models").select("id, data").like("id", "opps-batch-%"),
        readOpportunityState(supabase, userId, new AbortController().signal).catch(() => ({ prospects: {}, contacts: {} })),
      ]);
      const firstErr = c.error || b.error || d.error;
      if (firstErr) setErr(firstErr.message || "Couldn't load follow-ups.");
      const prospects = new Map();
      for (const r of bt.data || []) for (const p of r.data?.prospects || []) { const m = { ...p, date: p.date || r.data?.date }; prospects.set(prospectKey(m), m); }
      const ac = {};
      for (const p of prospects.values()) {
        const b = opportunityCard(p, st.prospects?.[prospectKey(p)] || {}, []).borough || "Other";
        const bb = BOARD_BOROUGHS.includes(b) ? b : "Other";
        ac[bb] = (ac[bb] || 0) + 1;
      }
      setAreas([["All", Object.values(ac).reduce((a, x) => a + x, 0)], ...[...BOARD_BOROUGHS, "Other"].filter((b) => ac[b]).map((b) => [b, ac[b]])]);
      const out = [];
      for (const k of c.data || []) {
        const link = st.contacts?.[k.id];
        if (link && (link.status === "Converted" || link.status === "Not interested")) continue;
        const p = link?.prospectKey ? prospects.get(link.prospectKey) : null;
        const addr = p ? street(p.base?.address || k.address || "") : "";
        const time = link?.callbackAt && link.callbackAt.length > 10 ? link.callbackAt.slice(11, 16) : "";
        if (p || link) {
          out.push({ type: "opportunity", kind: "Opportunity", view: "opps", id: k.id, table: "contacts", title: addr || k.address || k.name,
            sub: [k.name, link?.role && link.role !== "owner" ? link.role : "", p ? prospectStage(st.prospects?.[link.prospectKey] || {}, "", []) : link?.status].filter(Boolean).join(" · "),
            date: k.follow_up_date, time, phone: k.phone, email: k.email, last: k.last_contacted, linked: !!link });
        } else {
          out.push({ type: "contact", kind: "Contact", view: "contacts", id: k.id, table: "contacts", title: k.name, sub: [k.area, k.address].filter(Boolean).join(" · "),
            date: k.follow_up_date, phone: k.phone, email: k.email, last: k.last_contacted });
        }
      }
      for (const [key, entry] of Object.entries(st.prospects || {})) {
        const fu = entry?.followUp;
        if (!fu) continue;
        const p = prospects.get(key);
        if (!p) continue;
        const stage = prospectStage(entry, "", []);
        if (CLOSED_STAGES.includes(stage)) continue;
        out.push({ type: "opportunity", kind: "Opportunity", view: "opps", id: key, table: "opps-state", title: street(p.base?.address || "") || "Opportunity",
          sub: [p.neighborhood || "", stage].filter(Boolean).join(" · "), date: fu, note: entry.note || "", linked: false });
      }
      for (const r of b.data || []) { const x = r.data || {}; if (x.followUpDate) out.push({ type: "buyer", kind: "Buyer", view: "buyers", id: r.id, table: "buyers", title: x.name || "Buyer", sub: x.company || "", date: x.followUpDate, phone: x.phone, email: x.email }); }
      for (const r of d.data || []) { const x = r.data || {}; if (x.followUpDate && x.stage !== "Closed") out.push({ type: "deal", kind: "Deal", view: "deals", id: r.id, table: "deals", title: x.address || "Untitled deal", sub: [x.contactName, x.stage].filter(Boolean).join(" · "), note: x.followUpNotes, date: x.followUpDate, phone: x.contactPhone, email: x.contactEmail }); }
      out.sort((a, z) => a.date.localeCompare(z.date) || (a.time || "").localeCompare(z.time || ""));
      setItems(out);
    } catch (e) { setErr(e?.message || "Couldn't load follow-ups."); setItems([]); }
  };
  useEffect(() => { load(); }, [userId]);

  const act = async (it, nextDate) => {
    const t = todayISO();
    let error;
    if (it.table === "opps-state") {
      try {
        await commitOpportunityState(supabase, userId, new AbortController().signal, (s) => {
          const cur = s.prospects?.[it.id];
          if (!cur) return s;
          return { ...s, prospects: { ...s.prospects, [it.id]: { ...cur, followUp: nextDate || "" } } };
        });
      } catch { notify?.("Couldn't update the opportunity follow-up. Try again."); return; }
    } else if (it.table === "contacts") {
      ({ error } = await supabase.from("contacts").update({ follow_up_date: nextDate || null, last_contacted: t, updated_at: new Date().toISOString() }).eq("id", it.id));
      if (!error && it.linked) {
        try {
          await commitOpportunityState(supabase, userId, new AbortController().signal, (s) => {
            const cur = s.contacts?.[it.id]; if (!cur) return s;
            const cb = nextDate ? nextDate + "T" + (it.time || "10:00") : "";
            return { ...s, contacts: { ...s.contacts, [it.id]: { ...cur, callbackAt: cb, status: nextDate && cur.status === "Lead" ? "Follow-up" : cur.status } } };
          });
        } catch { notify?.("Saved here, but the opportunity board didn't update. Try again."); }
      }
    } else {
      const { data: row, error: e1 } = await supabase.from(it.table).select("data").eq("id", it.id).maybeSingle();
      if (e1 || !row) { notify?.(e1?.message || "Couldn't find that record."); return; }
      const extra = it.table === "buyers" ? { lastContacted: t } : { lastFollowUp: t };
      ({ error } = await supabase.from(it.table).update({ data: { ...row.data, followUpDate: nextDate || "", ...extra }, updated_at: new Date().toISOString() }).eq("id", it.id));
    }
    if (error) { notify?.(error.message || "Couldn't update."); return; }
    setItems((list) => (nextDate
      ? list.map((x) => (x.table === it.table && x.id === it.id ? { ...x, date: nextDate } : x)).sort((a, z) => a.date.localeCompare(z.date))
      : list.filter((x) => !(x.table === it.table && x.id === it.id))));
    onFollowUpChange?.();
    notify?.(nextDate ? `${it.title}: next follow-up ${shortDay(nextDate)}` : `${it.title}: follow-up done ✓`);
  };

  const shown = useMemo(() => (items || []).filter((x) => filter === "all" || x.type === filter), [items, filter]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([id]) => [id, (items || []).filter((x) => id === "all" || x.type === id).length])), [items]);
  if (!items) return <div className="fuPage"><header className="pageHead"><h1>Follow-ups</h1></header><div className="fuEmpty">Loading…</div></div>;

  return (
    <div className="fuPage">
      <header className="pageHead"><h1>Follow-ups</h1></header>
      {top}
      <div className="fuSummary">
        {items.length === 0 ? "Nothing scheduled." : `${items.length} scheduled`}
        {items.some((x) => dayDiff(x.date) < 0) && <b className="fuRed"> · {items.filter((x) => dayDiff(x.date) < 0).length} overdue</b>}
      </div>
      <div className="fuFilters">
        {FILTERS.map(([id, label]) => <button key={id} className="fuChip" data-on={filter === id} onClick={() => setFilter(id)}>{label} <span>{counts[id]}</span></button>)}
      </div>
      {areas.length > 1 && (
        <div className="fuJump">
          <span>Jump to area</span>
          {areas.map(([b, n]) => <button key={b} className="fuChip" onClick={() => onGo("opps", "area:" + b, "followups")}>{b} <span>{n}</span></button>)}
        </div>
      )}
      {err && <div className="notice">{err}</div>}
      {shown.length === 0 && !err && <div className="fuEmpty">No follow-ups here. Set a follow-up date on an opportunity, contact, buyer or deal and it shows up in this list.</div>}
      {SECTIONS.map(([id, label, test]) => {
        const rows = shown.filter((x) => test(dayDiff(x.date)));
        if (!rows.length) return null;
        return (
          <section key={id} className="fuSection">
            <h2 className={"fuH " + id}>{label} <span>{rows.length}</span></h2>
            {rows.map((it) => {
              const bd = bigDate(it.date);
              return (
                <div key={it.table + it.id} className={"fuRow " + id} onClick={() => onGo(it.view, it.id, "followups")}>
                  <div className="fuDate"><span>{bd.dow}</span><b>{bd.md}</b></div>
                  <div className="fuMain">
                    <div className="fuTop"><span className={"tag kind " + it.type}>{it.kind}</span><span className={"fuWhen " + id}>{whenWord(it.date)}{it.time ? ` · ${new Date("2000-01-01T" + it.time).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}</span></div>
                    <b className="fuTitle">{it.title}</b>
                    {(it.sub || it.note) && <div className="rowSub">{[it.sub, it.note].filter(Boolean).join(" — ")}</div>}
                  </div>
                  <div className="fuActs">
                    <QuickActions phone={it.phone} email={it.email} small />
                    <button className="fuCalled" onClick={(e) => { e.stopPropagation(); act(it, plusDays(3)); }} title="Log a call today and set the next follow-up in 3 days">Called · next in 3 days</button>
                    <FollowUpQuick compact onDone={() => act(it, null)} onNext={(x) => act(it, x)} />
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

// number of follow-ups due today or overdue (for the tab badge)
export async function countDue(userId) {
  const t = todayISO();
  const [c, b, d, st] = await Promise.all([
    supabase.from("contacts").select("id", { count: "exact", head: true }).lte("follow_up_date", t),
    supabase.from("buyers").select("id, data"),
    supabase.from("deals").select("id, data"),
    userId ? readOpportunityState(supabase, userId, new AbortController().signal).catch(() => ({ prospects: {} })) : Promise.resolve({ prospects: {} }),
  ]);
  const n = (rows, skipClosed) => (rows || []).filter((r) => r.data?.followUpDate && r.data.followUpDate <= t && !(skipClosed && r.data.stage === "Closed")).length;
  const cards = Object.values(st.prospects || {}).filter((e) => e?.followUp && e.followUp <= t && !CLOSED_STAGES.includes(prospectStage(e, "", []))).length;
  return (c.count || 0) + n(b.data) + n(d.data, true) + cards;
}
