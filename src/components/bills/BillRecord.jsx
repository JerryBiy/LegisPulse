import React from "react";
import { officialBillLink } from "@/services/legiscan";

const rows = items => Array.isArray(items) ? items.filter(Boolean) : [];
const chamber = code => ({H:"House",S:"Senate",house:"House",senate:"Senate"})[code];

function Source({ url, children }) {
  const link = officialBillLink(url);
  return link ? (
    <a href={link} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-800 underline underline-offset-2">
      {children}
    </a>
  ) : <span>{children}</span>;
}

function Entries({ title, items, render }) {
  if (!items.length) return null;
  return (
    <details>
      <summary className="cursor-pointer px-4 py-3 font-medium text-slate-800 hover:bg-slate-50">
        {title} <span className="ml-1 font-normal tabular-nums text-slate-500">({items.length})</span>
      </summary>
      <ol className="max-h-80 divide-y divide-slate-100 overflow-y-auto px-4">
        {items.map((item,index)=>(
          <li key={index} className="grid gap-x-3 gap-y-1 py-2.5 sm:grid-cols-[7rem_1fr]">
            <span className="text-xs leading-5 tabular-nums text-slate-500">
              {[item.date,chamber(item.chamber)].filter(Boolean).join(" · ")}
            </span>
            <div className="min-w-0 break-words">{render(item)}</div>
          </li>
        ))}
      </ol>
    </details>
  );
}

export default function BillRecord({bill,provenance}) {
  const history = rows(bill.history);
  const votes = rows(bill.votes);
  const texts = rows(bill.texts);
  const committees = [...new Set(rows(bill.committees).map(c=>c.name).filter(Boolean))];
  if (!history.length && !votes.length && !texts.length && !committees.length) return null;
  return (
    <section aria-label="Bill record" className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm text-slate-700">
      <header className="bg-slate-50 px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold text-slate-900">Bill record</h3>
          <span className="text-xs text-slate-600">
            <Source url={bill.url}>{provenance || "Saved record"}</Source>
          </span>
        </div>
        {committees.length > 0 && <p className="mt-1.5 text-xs leading-5">Committees on record · {committees.join(", ")}</p>}
      </header>
      <Entries title="Action history" items={history} render={event=>
        typeof event === "string" ? event : event.action || event.description || event.committee_name
      } />
      <Entries title="Roll calls" items={votes} render={vote=>(
        <>
          <Source url={vote.url}>{vote.desc || vote.description || "Roll call"}</Source>
          <p className="mt-1 text-xs tabular-nums text-slate-600">
            Yea {vote.yea ?? "—"} · Nay {vote.nay ?? "—"} · Not voting {vote.nv ?? "—"} · Absent {vote.absent ?? "—"}
          </p>
        </>
      )} />
      <Entries title="Versions" items={texts} render={text=>(
        <Source url={text.state_link || text.url}>
          {[text.version_number && "Version " + text.version_number,text.name || text.type,text.lc].filter(Boolean).join(" · ") || "Bill text"}
        </Source>
      )} />
    </section>
  );
}
