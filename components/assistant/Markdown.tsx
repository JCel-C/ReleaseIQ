import Link from "next/link";
import { Fragment, type ReactNode } from "react";

/**
 * Minimal, safe markdown for assistant answers: headings, paragraphs, bullet and numbered
 * lists, tables, **bold**, *italic*, `code` and links. Never renders raw HTML. Links go to
 * internal paths (client-side navigation) or http(s) URLs (new tab); anything else is text.
 */

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "ul" | "ol"; items: string[] }
  | { t: "table"; head: string[]; rows: string[][] };

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", text: para.join(" ") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { flush(); continue; }
    let m;
    if ((m = trimmed.match(/^(#{1,4})\s+(.*)$/))) { flush(); out.push({ t: "h", level: m[1].length, text: m[2] }); continue; }
    if (/^\|.*\|$/.test(trimmed) && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1].trim())) {
      flush();
      const head = cells(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) rows.push(cells(lines[i++]));
      i--;
      out.push({ t: "table", head, rows });
      continue;
    }
    if ((m = trimmed.match(/^[-*•]\s+(.*)$/)) || (m = trimmed.match(/^\d+[.)]\s+(.*)$/))) {
      flush();
      const kind = /^\d/.test(trimmed) ? "ol" : "ul";
      const last = out.at(-1);
      if (last && last.t === kind) last.items.push(m[1]);
      else out.push({ t: kind, items: [m[1]] });
      continue;
    }
    // Continuation of a list item (indented line)
    const last = out.at(-1);
    if (!para.length && last && (last.t === "ul" || last.t === "ol") && /^\s{2,}/.test(line)) { last.items[last.items.length - 1] += ` ${trimmed}`; continue; }
    para.push(trimmed);
  }
  flush();
  return out;
}

const safeHref = (href: string) => (/^\/(?!\/)/.test(href) ? "internal" : /^https?:\/\//i.test(href) ? "external" : null);

export function inline(text: string, keyPrefix = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\[([^\]]+)\]\(([^)\s]+)\))|(\*([^*\s][^*]*)\*)|(_([^_\s][^_]*)_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyPrefix}-${k++}`;
    if (m[2] !== undefined) out.push(<strong key={key} className="font-semibold text-slate-900">{inline(m[2], key)}</strong>);
    else if (m[4] !== undefined) out.push(<code key={key} className="rounded bg-slate-100 px-1 py-px font-mono text-[12px] text-slate-800">{m[4]}</code>);
    else if (m[6] !== undefined) {
      const kind = safeHref(m[7]);
      if (kind === "internal") out.push(<Link key={key} href={m[7]} className="font-medium text-azure-700 underline decoration-azure-200 underline-offset-2 hover:decoration-azure-600">{inline(m[6], key)}</Link>);
      else if (kind === "external") out.push(<a key={key} href={m[7]} target="_blank" rel="noopener noreferrer" className="font-medium text-azure-700 underline decoration-azure-200 underline-offset-2 hover:decoration-azure-600">{inline(m[6], key)}</a>);
      else out.push(<Fragment key={key}>{m[6]}</Fragment>);
    } else if (m[9] !== undefined) out.push(<em key={key}>{m[9]}</em>);
    else if (m[11] !== undefined) out.push(<em key={key}>{m[11]}</em>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="space-y-2.5 text-[13px] leading-relaxed text-slate-700">
      {blocks.map((b, i) => {
        const key = `b${i}`;
        switch (b.t) {
          case "h":
            return <div key={key} className={b.level <= 2 ? "pt-1 text-[13.5px] font-semibold text-slate-900" : "pt-0.5 text-[13px] font-semibold text-slate-800"}>{inline(b.text, key)}</div>;
          case "p":
            return <p key={key}>{inline(b.text, key)}</p>;
          case "ul":
            return <ul key={key} className="list-disc space-y-1 pl-4 marker:text-slate-300">{b.items.map((it, j) => <li key={j}>{inline(it, `${key}-${j}`)}</li>)}</ul>;
          case "ol":
            return <ol key={key} className="list-decimal space-y-1 pl-4 marker:text-slate-400">{b.items.map((it, j) => <li key={j}>{inline(it, `${key}-${j}`)}</li>)}</ol>;
          case "table":
            return (
              <div key={key} className="overflow-x-auto rounded-md ring-1 ring-slate-200">
                <table className="w-full text-left text-[12px]">
                  <thead className="bg-slate-50 text-slate-500"><tr>{b.head.map((h, j) => <th key={j} className="px-2.5 py-1.5 font-medium">{inline(h, `${key}-h${j}`)}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-100">{b.rows.map((r, j) => <tr key={j}>{r.map((c, n) => <td key={n} className="px-2.5 py-1.5 align-top">{inline(c, `${key}-${j}-${n}`)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            );
        }
      })}
    </div>
  );
}
