import DOMPurify from 'dompurify';
import { type Doc, docText } from '../core/model.ts';
import { type DocxSource, exportDocx, importDocx } from '../formats/docx.ts';
import { fromDom } from '../formats/dom.ts';
import { htmlFile, toHtml } from '../formats/html.ts';
import { fromGlyphs, type Glyphs } from '../formats/pdf.ts';
import { fromRtf } from '../formats/rtf.ts';
import { fromText, mdFrontMatter, mdToHtml, toMarkdown, toText } from '../formats/text.ts';

export type Kind = 'docx' | 'pdf' | 'txt' | 'rtf' | 'html' | 'md';
export interface Opened { doc: Doc; notes: string[]; name: string; kind: Kind; source?: DocxSource; pdf?: any }

/** Word puts lists on the clipboard as styled paragraphs. Turn them back into real lists. */
function wordLists(root: HTMLElement) {
  let stack: { el: HTMLElement; lvl: number }[] = [], prev: Element | null = null;
  for (const p of Array.from(root.querySelectorAll<HTMLElement>('p[style*="mso-list"],h1[style*="mso-list"]'))) {
    const lvl = +(/mso-list:\s*\S+\s+level(\d)/i.exec(p.getAttribute('style') ?? '')?.[1] ?? 0); if (!lvl || p.tagName !== 'P') continue;
    const mark = p.querySelector('span[style*="mso-list:Ignore"],span[style*="mso-list: Ignore"]'), t = mark?.textContent?.trim() ?? '·'; mark?.remove();
    if (p.previousElementSibling !== prev || !prev) stack = [];
    const tag = /[\p{L}\p{N}]/u.test(t) && t !== 'o' ? 'OL' : 'UL';
    while (stack.length && stack[stack.length - 1]!.lvl > lvl) stack.pop();
    let top = stack[stack.length - 1];
    if (!top || top.lvl < lvl) {
      const el = document.createElement(tag); if (top) (top.el.lastElementChild ?? top.el).append(el); else p.before(el); stack.push(top = { el, lvl });
    }
    const li = document.createElement('li'); li.append(...Array.from(p.childNodes)); top.el.append(li); prev = stack[0]!.el; p.remove();
  }
}
export function htmlToDoc(html: string, warn: (s: string) => void, own = false): Doc {
  if (/<(?:script|iframe|object|embed|video|audio|form)\b/i.test(html)) warn('Scripts, forms and embedded media were left out.');
  const body = DOMPurify.sanitize(html, { RETURN_DOM: true, FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'svg'], FORBID_ATTR: ['id', 'name'], ALLOW_DATA_ATTR: own }) as HTMLElement;
  wordLists(body);
  if (body.querySelector('img[src^="http"],img[src^="//"]')) warn('Images linked from other websites are kept but not loaded here, so those sites cannot track you.');
  return fromDom(body, warn);
}
const decodeText = (b: Uint8Array) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'windows-1252').decode(b); } };

export async function openFile(f: File, maxMb: number): Promise<Opened> {
  const ext = /\.([a-z]+)$/i.exec(f.name)?.[1]?.toLowerCase() ?? '', name = f.name.replace(/\.[^.]+$/, ''), kind = ({ docx: 'docx', pdf: 'pdf', txt: 'txt', text: 'txt', rtf: 'rtf', html: 'html', htm: 'html', md: 'md', markdown: 'md' } as Record<string, Kind>)[ext];
  if (ext === 'doc') throw new Error('Older .doc files cannot be read. Open it in Word and save it as .docx.');
  if (!kind) throw new Error('This file type is not supported. Use Word (.docx), PDF, RTF, HTML, Markdown or plain text.');
  if (f.size > maxMb * 1e6) throw new Error(`This file is ${(f.size / 1e6).toFixed(1)} MB. The limit is ${maxMb} MB.`);
  if (!f.size) throw new Error('This file is empty.');
  const bytes = new Uint8Array(await f.arrayBuffer()), notes = new Set<string>(), warn = (s: string) => void notes.add(s); let doc: Doc, source: DocxSource | undefined, pdf: any;
  if (kind === 'docx') { const r = await importDocx(bytes); doc = r.doc; source = r.source; r.notes.forEach(warn); }
  else if (kind === 'pdf') { const r = await openPdf(bytes); doc = r.doc; pdf = r.pdf; r.notes.forEach(warn); }
  else {
    if (kind !== 'txt' && bytes.subarray(0, 4000).some(b => b === 0)) throw new Error('This file does not contain readable text.');
    if (kind === 'rtf') { const r = fromRtf(new TextDecoder('latin1').decode(bytes)); doc = r.doc; r.notes.forEach(warn); }
    else {
      const s = decodeText(bytes);
      if (kind === 'txt') { if (/\0/.test(s)) throw new Error('This file does not contain readable text.'); doc = fromText(s); }
      else if (kind === 'md') { if (mdFrontMatter(s)) warn('The settings block at the top of the Markdown file was left out.'); doc = htmlToDoc(mdToHtml(s), warn, true); }
      else { doc = htmlToDoc(s, warn); if (/<style|<link[^>]+stylesheet/i.test(s)) warn('Page stylesheets are not kept. Formatting set directly on the text is.'); }
    }
  }
  if (!docText(doc).trim()) throw new Error(kind === 'pdf' ? 'This PDF has no text to read. It is probably a scan; run it through text recognition (OCR) first.' : 'No text was found in this file.');
  return { doc, notes: [...notes], name, kind, source, pdf };
}
async function openPdf(bytes: Uint8Array) {
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).indexOf('%PDF-') < 0) throw new Error('This is not a valid PDF file.');
  const lib = await import('pdfjs-dist'); lib.GlobalWorkerOptions.workerSrc = '/pdf.worker.js';
  let d: any;
  try { d = await lib.getDocument({ data: bytes, standardFontDataUrl: '/pdfjs/standard_fonts/', cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, isEvalSupported: false, enableXfa: false, verbosity: 0 }).promise; }
  catch (e) { throw new Error((e as Error)?.name === 'PasswordException' ? 'This PDF is password-protected. Remove the password first.' : 'This PDF is damaged and cannot be read.'); }
  if (d.numPages > 500) throw new Error('This PDF has more than 500 pages. Split it first.');
  const items: Glyphs[] = [], widths: number[] = [], fonts = new Map<string, string>();
  for (let n = 1; n <= d.numPages; n++) {
    const pg = await d.getPage(n); widths.push(pg.getViewport({ scale: 1 }).width); await pg.getOperatorList();
    for (const i of (await pg.getTextContent()).items) if ('str' in i) {
      items.push({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, size: Math.hypot(i.transform[2], i.transform[3]), font: i.fontName, page: n });
      if (!fonts.has(i.fontName)) { try { fonts.set(i.fontName, pg.commonObjs.get(i.fontName)?.name ?? ''); } catch { /* font not loaded */ } }
    }
  }
  return { ...fromGlyphs(items, widths, f => fonts.get(f) ?? ''), pdf: d };
}

const save = (data: BlobPart, type: string, name: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); };
export async function saveAs(kind: Exclude<Kind, 'rtf'>, doc: Doc, name: string, o: { source?: DocxSource; plain: boolean; pdf: boolean }): Promise<string[]> {
  const notes: string[] = [], warn = (s: string) => { if (!notes.includes(s)) notes.push(s); };
  const file = `${name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'document'}`;
  if (kind === 'txt') save(toText(doc, o.plain), 'text/plain;charset=utf-8', `${file}.txt`);
  else if (kind === 'md') save(toMarkdown(doc, warn), 'text/markdown;charset=utf-8', `${file}.md`);
  else if (kind === 'html') save(htmlFile(doc, name), 'text/html;charset=utf-8', `${file}.html`);
  else if (kind === 'docx') {
    const r = o.source ? await exportDocx(o.source, doc) : await (await import('../formats/docx-new.ts')).buildDocx(doc, name); r.notes.forEach(warn);
    save(r.bytes as BlobPart, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', `${file}.docx`);
  } else {
    if (o.source) warn('The PDF is laid out from the text and formatting shown here. For the exact Word layout, download the Word file and save it as PDF in Word.');
    if (o.pdf) {
      const r = await fetch('/api/pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc, title: name }) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? 'The PDF could not be made.');
      save(await r.blob(), 'application/pdf', `${file}.pdf`);
    } else {
      const el = document.createElement('div'); el.id = 'print'; el.innerHTML = DOMPurify.sanitize(toHtml(doc)); document.body.append(el); document.body.classList.add('printing');
      window.print(); document.body.classList.remove('printing'); el.remove(); warn('Choose “Save as PDF” in the print window.');
    }
  }
  return notes;
}
export async function copyDoc(doc: Doc) {
  const html = toHtml(doc), text = toText(doc);
  try { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]); }
  catch {
    const on = (e: ClipboardEvent) => { e.preventDefault(); e.clipboardData!.setData('text/html', html); e.clipboardData!.setData('text/plain', text); };
    document.addEventListener('copy', on); const ok = document.execCommand('copy'); document.removeEventListener('copy', on); if (!ok) throw new Error('Your browser blocked copying. Select the text and press Ctrl+C.');
  }
}
