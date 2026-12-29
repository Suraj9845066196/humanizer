import { useMemo, useState } from 'react';
import { type Doc, type Inline, type TextBlock, countWords, plain, textBlocks, visible, walk } from '../core/model.ts';
import { type Hunk, type Part, diffInline, isHunk, revert } from '../core/diff.ts';
import { inlineHtml } from '../formats/html.ts';
import type { Info } from './run.ts';

const Html = ({ inl }: { inl: Inline[] }) => <span dangerouslySetInnerHTML={{ __html: inlineHtml(inl, true).replace(/ contenteditable="false"/g, '') }} />;
export const hunkKey = (id: string, h: Hunk) => `${id}:${plain(h.del)}>${plain(h.add)}`;
export interface Row { id: string; a?: TextBlock; b?: TextBlock; parts: Part[]; where: string }

export function rowsOf(orig: Doc, cur: Doc): Row[] {
  const B = new Map(textBlocks(cur).map(b => [b.id, b])), A = textBlocks(orig), known = new Set(A.map(a => a.id)), where = new Map<string, string>(), rows: Row[] = [];
  const label = (d: Doc) => walk(d.blocks, (b, c) => { if (b.k === 'code') return; where.set(b.id, b.k === 'h' ? `Heading ${b.lvl}` : c.table ? 'Table cell' : c.list ? (c.ordered ? 'Numbered item' : 'Bullet') : c.quote ? 'Quotation' : b.cls === 'caption' ? 'Caption' : ''); }); label(orig); label(cur);
  for (const a of A) { const b = B.get(a.id); rows.push({ id: a.id, a, b, parts: b && plain(a.inl) === plain(b.inl) && JSON.stringify(a.inl) === JSON.stringify(b.inl) ? [{ same: b.inl }] : diffInline(a.inl, b?.inl ?? []), where: where.get(a.id)! }); }
  let at = -1; for (const b of textBlocks(cur)) { if (known.has(b.id)) at = rows.findIndex(r => r.id === b.id); else rows.splice(++at, 0, { id: b.id, b, parts: diffInline([], b.inl), where: where.get(b.id)! }); }
  return rows;
}
export function Compare(q: { orig: Doc; cur: Doc; info: Map<string, Info>; kept: Set<string>; busy: boolean; onKeep(k: string[]): void; onSet(id: string, inl: Inline[]): void; onAgain(id: string): void }) {
  const rows = useMemo(() => rowsOf(q.orig, q.cur), [q.orig, q.cur]), [all, setAll] = useState(false), [open, setOpen] = useState(''), [max, setMax] = useState(150);
  const changed = rows.filter(r => r.parts.some(isHunk)), pending = changed.flatMap(r => r.parts.filter(isHunk).map(h => hunkKey(r.id, h))).filter(k => !q.kept.has(k));
  const list = (all ? rows : rows.filter(r => r.parts.some(isHunk) || q.info.get(r.id)?.status === 'kept')).filter(r => visible(r.a?.inl ?? []).trim() || visible(r.b?.inl ?? []).trim() || (r.a?.inl.length ?? 0));
  const piece = (r: Row, p: Part, i: number, side: 'a' | 'b') => {
    if (!isHunk(p)) return <Html key={i} inl={p.same} />;
    const k = hunkKey(r.id, p), inl = side === 'a' ? p.del : p.add, kind = !p.del.length ? 'added' : !p.add.length ? 'removed' : 'replaced'; if (!inl.length && !(side === 'b' && p.del.length)) return null;
    if (q.kept.has(k)) return <Html key={i} inl={inl} />;
    if (side === 'a') return <del key={i} className={kind}><Html inl={inl} /></del>;
    return <span key={i} className="hunk"><button type="button" className={`ins ${kind}`} aria-expanded={open === k} aria-label={kind === 'removed' ? `Removed: ${visible(p.del)}` : undefined} onClick={() => setOpen(open === k ? '' : k)}>{inl.length ? <Html inl={inl} /> : <span className="gap" />}</button>
      {open === k && <span className="choose"><button type="button" onClick={() => { q.onKeep([k]); setOpen(''); }}>Keep</button><button type="button" disabled={q.busy || !r.a} onClick={() => { q.onSet(r.id, revert(r.parts, p.id)); setOpen(''); }}>Undo</button></span>}</span>;
  };
  return <div className="compare">
    <div className="cmpbar"><span>{changed.length ? `${changed.length} of ${rows.length} paragraphs changed` : 'No differences'}{pending.length ? `, ${pending.length} ${pending.length === 1 ? 'edit' : 'edits'} to review` : ''}</span>
      <label className="check"><input type="checkbox" checked={all} onChange={(e: any) => setAll(e.target.checked)} />Show unchanged text</label>
      <button type="button" className="plain" disabled={!pending.length} onClick={() => q.onKeep(pending)}>Keep all edits</button></div>
    <div className="cmphead" aria-hidden="true"><span>Original</span><span>Humanized</span></div>
    {list.slice(0, max).map(r => {
      const inf = q.info.get(r.id), diff = r.parts.some(isHunk), wa = countWords(visible(r.a?.inl ?? [])), wb = countWords(visible(r.b?.inl ?? [])), cls = (r.b ?? r.a)!.k === 'h' ? 'row head' : 'row';
      return <section key={r.id} className={cls}>
        <div className="side a">{r.where && <span className="where">{r.where}</span>}{r.a ? r.parts.map((p, i) => piece(r, p, i, 'a')) : <em className="none">Not in the original</em>}</div>
        <div className="side b">{r.b ? r.parts.map((p, i) => piece(r, p, i, 'b')) : <em className="none">Removed</em>}</div>
        {(diff || (inf && inf.status !== 'skipped')) && <div className="rowfoot">
          {diff && inf?.flags.map(f => <span key={f} className="flag">Check: {f}</span>)}
          {inf?.status === 'kept' && !diff && <span className="flag">Original kept. {inf.reason}</span>}
          <span className="count">{wa === wb ? `${wa} words` : `${wa} to ${wb} words`}</span>
          {diff && r.a && r.b && <button type="button" className="plain" disabled={q.busy} onClick={() => q.onSet(r.id, r.a!.inl)}>Restore original</button>}
          {r.a && r.b && inf && inf.status !== 'skipped' && <button type="button" className="plain" disabled={q.busy} onClick={() => q.onAgain(r.id)}>Rewrite again</button>}
        </div>}
      </section>;
    })}
    {list.length > max && <button type="button" className="plain more" onClick={() => setMax(max + 300)}>Show more ({list.length - max} left)</button>}
    {!list.length && <p className="nothing">The two versions are the same.</p>}
  </div>;
}
