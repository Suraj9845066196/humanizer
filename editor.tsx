import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Doc, type Inline, isAtom, isText, plain, walk } from '../core/model.ts';
import { fromDom } from '../formats/dom.ts';
import { toHtml } from '../formats/html.ts';
import { htmlToDoc } from './files.ts';
import { Icon } from './icons.tsx';

export interface Handle { get(): Doc; set(d: Doc, keepHistory?: boolean): void; selected(): string[]; mark(name: string, spans: Map<string, [number, number][]>): void; show(id: string): void; focus(): void }
const EMPTY = '<p><br></p>';
const canHighlight = typeof CSS !== 'undefined' && 'highlights' in CSS;

/** Text nodes that belong to this block itself, not to blocks nested inside it. */
function* own(el: Element): Generator<Text | Element> {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: n => (n.nodeType === 1 && ((n as Element).hasAttribute('data-id') || /^(?:UL|OL|TABLE|BLOCKQUOTE)$/.test((n as Element).tagName)) ? NodeFilter.FILTER_REJECT : (n.parentElement!.closest('[data-a]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)) });
  for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeType === 3) yield n as Text; else if ((n as Element).hasAttribute('data-a') || (n as Element).tagName === 'IMG') yield n as Element;
}
function ranges(el: Element, spans: [number, number][]): Range[] {
  const out: Range[] = []; let p = 0; const nodes = [...own(el)].map(n => { const s = p; p += n.nodeType === 3 ? (n as Text).length : 1; return { n, s, e: p }; });
  for (const [a, b] of spans) for (const { n, s, e } of nodes) if (n.nodeType === 3 && a < e && b > s) { const r = new Range(); r.setStart(n, Math.max(0, a - s)); r.setEnd(n, Math.min((n as Text).length, b - s)); out.push(r); }
  return out;
}

export function Editor(q: { id: string; label: string; placeholder: string; handle: { current: Handle | null }; onChange(d: Doc): void; onNote(s: string): void; readOnly?: boolean; extra?: any; onFile?(f: File): void }) {
  const box = useRef<HTMLDivElement | null>(null), hist = useRef<{ html: string; at: number }[]>([{ html: EMPTY, at: 0 }]), pos = useRef(0), timer = useRef(0), marks = useRef(new Map<string, any>());
  const [, tick] = useState(0), [empty, setEmpty] = useState(true), [kind, setKind] = useState('p'), [link, setLink] = useState<string | null>(null), range = useRef<Range | null>(null);
  const el = () => box.current!;
  const caret = () => { const s = getSelection(); if (!s?.rangeCount || !el().contains(s.anchorNode)) return 0; const r = document.createRange(); r.selectNodeContents(el()); r.setEnd(s.anchorNode!, s.anchorOffset); return r.toString().length; };
  const place = (at: number) => { const w = document.createTreeWalker(el(), NodeFilter.SHOW_TEXT); let p = 0; for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) { if (p + n.length >= at) { getSelection()?.collapse(n, at - p); return; } p += n.length; } };
  const isEmpty = () => !el().textContent?.trim() && !el().querySelector('img,table,hr,[data-a]:not(br)');
  const read = () => fromDom(el(), () => {}, true);
  const push = () => { const html = el().innerHTML; if (html === hist.current[pos.current]?.html) return; hist.current = hist.current.slice(0, pos.current + 1); hist.current.push({ html, at: caret() }); while (hist.current.length > 200 || (hist.current.length > 2 && hist.current.reduce((n, h) => n + h.html.length, 0) > 4e7)) hist.current.shift(); pos.current = hist.current.length - 1; tick(n => n + 1); };
  const commit = () => { clearTimeout(timer.current); timer.current = 0; const d = read(); push(); q.onChange(d); };
  const changed = () => { if (!el().firstChild) el().innerHTML = EMPTY; setEmpty(isEmpty()); clearTimeout(timer.current); timer.current = window.setTimeout(commit, 350); };
  const step = (d: -1 | 1) => { if (timer.current) commit(); const h = hist.current[pos.current + d]; if (!h || q.readOnly) return; pos.current += d; el().innerHTML = h.html; el().focus(); place(h.at); setEmpty(isEmpty()); tick(n => n + 1); q.onChange(read()); };
  const cmd = (c: string, v?: string) => {
    el().focus(); const list = /List$/.test(c), s = getSelection(), r = list && s?.rangeCount ? s.getRangeAt(0) : null;
    const off = (n: globalThis.Node, o: number) => { const q = document.createRange(); q.selectNodeContents(el()); q.setEnd(n, o); return q.toString().length; }, at = r && [off(r.startContainer, r.startOffset), off(r.endContainer, r.endOffset)];
    document.execCommand(c, false, v);
    if (at) { // browsers may leave the new list inside the old paragraph and lose the caret
      el().querySelectorAll('p > ul, p > ol, h1 > ul, h2 > ul, h3 > ul, h1 > ol, h2 > ol, h3 > ol').forEach(l => l.parentElement!.replaceWith(...Array.from(l.parentElement!.childNodes)));
      const find = (x: number): [Text, number] | null => { const w = document.createTreeWalker(el(), NodeFilter.SHOW_TEXT); let p = 0; for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) { if (p + n.length >= x) return [n, x - p]; p += n.length; } return null; }, a = find(at[0]!), b = find(at[1]!);
      if (a && b && el().textContent) s!.setBaseAndExtent(a[0], a[1], b[0], b[1]);
    }
    changed();
  };

  useLayoutEffect(() => {
    document.execCommand('defaultParagraphSeparator', false, 'p'); el().innerHTML = EMPTY;
    q.handle.current = {
      get: () => { if (timer.current) commit(); return read(); },
      set: (d, keep = true) => { clearTimeout(timer.current); timer.current = 0; const y = el().scrollTop; el().innerHTML = toHtml(d, true) || EMPTY; el().scrollTop = y; setEmpty(isEmpty()); if (keep) push(); else { hist.current = [{ html: el().innerHTML, at: 0 }]; pos.current = 0; tick(n => n + 1); } },
      selected: () => { const s = getSelection(); if (!s?.rangeCount || !el().contains(s.anchorNode)) return []; const r = s.getRangeAt(0); if (r.collapsed) { const b = (r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement!)?.closest('[data-id]'); return b ? [b.getAttribute('data-id')!] : []; } return Array.from(el().querySelectorAll('[data-id]')).filter(b => [...own(b)].some(n => r.intersectsNode(n))).map(b => b.getAttribute('data-id')!); },
      mark: (name, spans) => {
        if (!canHighlight) return; const H = (window as any).Highlight, all: Range[] = [];
        for (const [id, s] of spans) { const b = el().querySelector(`[data-id="${CSS.escape(id)}"]`); if (b) all.push(...ranges(b, s)); }
        const key = `${name}-${q.id}`; (CSS as any).highlights.set(key, new H(...all)); marks.current.set(key, 1);
      },
      show: id => { const b = el().querySelector(`[data-id="${CSS.escape(id)}"]`); b?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); b?.classList.add('found'); setTimeout(() => b?.classList.remove('found'), 1600); },
      focus: () => el().focus(),
    };
    return () => { clearTimeout(timer.current); for (const k of marks.current.keys()) (CSS as any).highlights?.delete(k); q.handle.current = null; };
  }, []);
  useEffect(() => { const f = () => { const s = getSelection(); if (!s?.anchorNode || !el()?.contains(s.anchorNode)) return; const b = (s.anchorNode.nodeType === 1 ? (s.anchorNode as Element) : s.anchorNode.parentElement)?.closest('h1,h2,h3,h4,h5,h6,p,li'); setKind(b && /^H/.test(b.tagName) ? b.tagName.toLowerCase() : 'p'); }; document.addEventListener('selectionchange', f); return () => document.removeEventListener('selectionchange', f); }, []);

  const paste = (e: any) => {
    e.preventDefault(); const f = e.clipboardData.files?.[0], html = e.clipboardData.getData('text/html'), text = e.clipboardData.getData('text/plain');
    if (f && !html && !text) { if (q.onFile && !f.type.startsWith('image/')) q.onFile(f); else q.onNote('Pasted pictures on their own are not supported. Put them in a Word file and open that.'); return; }
    const said = new Set<string>(), d: Doc = html ? htmlToDoc(html, s => said.add(s)) : { blocks: text.replace(/\r\n?/g, '\n').split('\n').map((l: string) => ({ k: 'p' as const, id: '', inl: l ? [{ t: l }] : [] })) };
    said.forEach(q.onNote);
    if (isEmpty()) { q.handle.current!.set({ blocks: d.blocks }); commit(); return; }
    const only = d.blocks.length === 1 && isText(d.blocks[0]!) && d.blocks[0]!.k === 'p' ? d.blocks[0]! : null;
    let h = toHtml(d, true).replace(/ data-id="[^"]*"/g, ''); if (only) h = h.replace(/^<p[^>]*>|<\/p>$/g, '');
    document.execCommand('insertHTML', false, h); commit();
  };
  const keys = (e: any) => {
    if (!(e.ctrlKey || e.metaKey)) { if (e.key === 'Tab' && getSelection()?.anchorNode?.parentElement?.closest('li')) { e.preventDefault(); cmd(e.shiftKey ? 'outdent' : 'indent'); } return; }
    const k = e.key.toLowerCase(); if (k === 'z') { e.preventDefault(); step(e.shiftKey ? 1 : -1); } if (k === 'y') { e.preventDefault(); step(1); } if (k === 'k') { e.preventDefault(); openLink(); }
  };
  const openLink = () => { const s = getSelection(); if (!s?.rangeCount || !el().contains(s.anchorNode)) return; range.current = s.getRangeAt(0).cloneRange(); setLink((s.anchorNode!.parentElement?.closest('a')?.getAttribute('data-l')) ?? 'https://'); };
  const addLink = (e: any) => { e.preventDefault(); const u = (link ?? '').trim(); setLink(null); el().focus(); const s = getSelection()!; s.removeAllRanges(); if (range.current) s.addRange(range.current); if (!u || u === 'https://') { cmd('unlink'); return; } if (!/^(?:https?:\/\/|mailto:|#)/i.test(u)) { q.onNote('Links must start with https://, http:// or mailto:.'); return; } if (s.isCollapsed) { q.onNote('Select the words to link first.'); return; } cmd('createLink', u); };
  const B = (p: { i: string; t: string; on(): void; off?: boolean }) => <button type="button" className="tool" aria-label={p.t} title={p.t} disabled={q.readOnly || p.off} onMouseDown={(e: any) => e.preventDefault()} onClick={p.on}><Icon n={p.i} /></button>;
  return <>
    <div className="toolbar" role="toolbar" aria-label={`${q.label} formatting`}>
      <B i="undo" t="Undo" on={() => step(-1)} off={pos.current === 0} /><B i="redo" t="Redo" on={() => step(1)} off={pos.current >= hist.current.length - 1} />
      <select className="kind" aria-label="Paragraph style" value={kind} disabled={q.readOnly} onChange={(e: any) => { setKind(e.target.value); cmd('formatBlock', e.target.value); }}><option value="p">Text</option>{[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={`h${n}`}>Heading {n}</option>)}</select>
      <B i="bold" t="Bold" on={() => cmd('bold')} /><B i="italic" t="Italic" on={() => cmd('italic')} /><B i="underline" t="Underline" on={() => cmd('underline')} /><B i="strike" t="Strikethrough" on={() => cmd('strikeThrough')} />
      <B i="link" t="Link" on={openLink} /><B i="ul" t="Bulleted list" on={() => cmd('insertUnorderedList')} /><B i="ol" t="Numbered list" on={() => cmd('insertOrderedList')} /><B i="clear" t="Clear formatting" on={() => cmd('removeFormat')} />
      {q.extra}
    </div>
    {link !== null && <form className="linkbar" onSubmit={addLink}><label htmlFor={`${q.id}-link`}>Link address</label><input id={`${q.id}-link`} autoFocus value={link} onChange={(e: any) => setLink(e.target.value)} onKeyDown={(e: any) => e.key === 'Escape' && setLink(null)} /><button className="plain">Set link</button><button type="button" className="plain" onClick={() => setLink(null)}>Cancel</button></form>}
    <div className="scroll">
      {empty && <p className="placeholder" aria-hidden="true">{q.placeholder}</p>}
      <div ref={box} id={q.id} className="page" role="textbox" aria-multiline="true" aria-label={q.label} contentEditable={!q.readOnly} suppressContentEditableWarning spellCheck onInput={changed} onPaste={paste} onKeyDown={keys} onBlur={() => timer.current && commit()} onClick={(e: any) => { const a = e.target.closest?.('a'); if (a) e.preventDefault(); }} />
    </div>
  </>;
}
export const spansOf = (doc: Doc, fn: (id: string, text: string, inl: Inline[]) => [number, number][]) => { const m = new Map<string, [number, number][]>(); walk(doc.blocks, b => { if (b.k === 'code') return; const s = fn(b.id, plain(b.inl), b.inl); if (s.length) m.set(b.id, s); }); return m; };
export const lengthOf = (inl: Inline[]) => inl.reduce((n, x) => n + (isAtom(x) ? 1 : x.t.length), 0);
