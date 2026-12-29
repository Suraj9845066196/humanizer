import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { type Doc, type Inline, applyMissing, docText, plain, textBlocks } from './support.ts';
import { applyResults } from '../core/units.ts';
import { diffInline, isHunk } from '../core/diff.ts';
import { collectNames, findLocks } from '../core/protect.ts';
import { report, wordsOf } from '../core/report.ts';
import { DEFAULTS, lengthFactor, lengthWarning, MODES, type Settings, type Task, TASKS } from '../core/settings.ts';
import { plan } from '../core/units.ts';
import { importDocx, type DocxSource } from '../formats/docx.ts';
import { Compare } from './compare.tsx';
import { Editor, type Handle, lengthOf, spansOf } from './editor.tsx';
import { copyDoc, type Kind, type Opened, openFile, saveAs } from './files.ts';
import { Icon } from './icons.tsx';
import { call, type Info, Run, type RunState } from './run.ts';
import { Dialog, SettingsPanel } from './settings.tsx';

interface Prov { id: string; name: string; model: string; external: boolean; priceIn?: number; priceOut?: number }
interface Cfg { providers: Prov[]; limits: { chunkWords: number; docWords: number; fileMb: number; dailyWords: number }; pdf: boolean }
const store = { get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }, set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } } };
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const SAVE: [Exclude<Kind, 'rtf'>, string][] = [['docx', 'Word (.docx)'], ['pdf', 'PDF'], ['html', 'HTML'], ['md', 'Markdown'], ['txt', 'Plain text']];
const nf = (n: number) => n.toLocaleString('en');
const EXAMPLE = '<h2>Quarterly site update</h2><p>It is important to note that the northern station <b>utilizes</b> a newer sensor in order to track tidal flow, which rose by 12.5% in March 2024. Furthermore, the team was able to demonstrate that a large number of readings were not affected by the storm.</p><ul><li>Due to the fact that the cable failed, Dr. Amara Okafor said “the backup did its job”.</li><li>Repairs cost $3,400 and were completed prior to 14 April 2024.</li></ul>';

function App() {
  const left = useRef<Handle | null>(null), right = useRef<Handle | null>(null), pick = useRef<HTMLInputElement | null>(null), run = useRef<Run | null>(null), work = useRef<Doc | null>(null), saver = useRef(0);
  const [cfg, setCfg] = useState<Cfg | null>(null), [down, setDown] = useState(''), [s, setS] = useState<Settings>(() => ({ ...DEFAULTS, ...store.get<Partial<Settings>>('hf.settings', {}) })), [task, setTask] = useState<Task>('humanize'), [prov, setProv] = useState('basic');
  const [L, setL] = useState<Doc>({ blocks: [] }), [R, setR] = useState<Doc | null>(null), [orig, setOrig] = useState<Doc | null>(null), [info, setInfo] = useState(new Map<string, Info>()), [kept, setKept] = useState(new Set<string>());
  const [st, setSt] = useState<RunState | null>(null), [view, setView] = useState<'edit' | 'compare'>('edit'), [tab, setTab] = useState<'left' | 'right'>('left'), [hl, setHl] = useState(true), [panel, setPanel] = useState<'' | 'settings' | 'report' | 'save'>('');
  const [notes, setNotes] = useState<string[]>([]), [toast, setToast] = useState<{ t: string; bad?: boolean; more?: string[] } | null>(null), [file, setFile] = useState<{ name: string; kind: Kind | ''; source?: DocxSource }>({ name: '', kind: '' }), [pdf, setPdf] = useState<Opened | null>(null), [ask, setAsk] = useState<(() => void) | null>(null), [sum, setSum] = useState<string[] | 'wait' | null>(null), [drag, setDrag] = useState(false), [theme, setTheme] = useState(() => store.get('hf.theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')), [scope, setScope] = useState<'all' | 'sel'>('all'), [loading, setLoading] = useState(''), [saving, setSaving] = useState('');
  const say = (t: string, bad = false, more?: string[]) => setToast({ t, bad, more });
  const busy = st?.phase === 'running' || st?.phase === 'pausing', P = cfg?.providers.find(p => p.id === prov), T = TASKS.find(t => t.id === task)!, terms = useMemo(() => s.terms.split(/[\n,]/).map(t => t.trim()).filter(Boolean), [s.terms]);
  const set = (p: Partial<Settings>) => setS(o => { const n = { ...o, ...p }; store.set('hf.settings', n); return n; });

  useEffect(() => { document.documentElement.dataset.theme = theme; store.set('hf.theme', theme); }, [theme]);
  const load = () => fetch('/api/config').then(r => { if (!r.ok) throw 0; return r.json(); }).then((c: Cfg) => { setCfg(c); setDown(''); const last = store.get<string>('hf.provider', ''); setProv(c.providers.some(p => p.id === last) || last === 'basic' ? last : c.providers[0]?.id ?? 'basic'); }).catch(() => setDown('The server is not answering, so rewriting is unavailable.'));
  useEffect(() => { void load(); void restore(); }, []);
  useEffect(() => { if (!toast || toast.bad || toast.more?.length) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); }, [toast]);

  // Work survives a reload in this tab only (sessionStorage) and is gone when the tab closes.
  useEffect(() => { clearTimeout(saver.current); saver.current = window.setTimeout(() => { try { if (!docText(L).trim() && !R) { sessionStorage.removeItem('hf.work'); return; } sessionStorage.setItem('hf.work', JSON.stringify({ L, R, orig, info: [...info], file: { name: file.name, kind: file.kind }, left: st && st.phase !== 'done' ? st.left : [], task, src: file.source && file.source.bytes.length < 1.5e6 ? b64(file.source.bytes) : '' })); } catch { /* too large to keep */ } }, 600); }, [L, R, orig, info, file, st]);
  async function restore() {
    try {
      const w = JSON.parse(sessionStorage.getItem('hf.work') ?? 'null'); if (!w) return; left.current!.set(w.L, false); setL(w.L); if (w.task) setTask(w.task);
      const source = w.src ? (await importDocx(Uint8Array.from(atob(w.src), c => c.charCodeAt(0)))).source : undefined; setFile({ ...w.file, source });
      if (w.R && w.orig) { right.current!.set(w.R, false); work.current = w.R; setR(w.R); setOrig(w.orig); setInfo(new Map(w.info)); if (w.left?.length) setSt({ phase: 'stopped', done: 0, total: w.left.length, left: w.left, tokens: 0, cost: 0, message: 'This was interrupted by a page reload.' }); }
    } catch { sessionStorage.removeItem('hf.work'); }
  }
  useEffect(() => { const f = (e: any) => { if (busy) e.preventDefault(); }; addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f); }, [busy]);

  // Locked facts are underlined and edits are tinted without touching the document itself.
  useEffect(() => { const t = setTimeout(() => {
    const mark = (h: Handle | null, d: Doc | null) => { if (!h || !d) return; const names = collectNames(textBlocks(d).filter(b => b.k === 'p').map(b => plain(b.inl))); h.mark('held', hl ? spansOf(d, (_i, t) => findLocks(t, { strict: s.strict, names, terms }).filter(x => x.kind !== 'object').map(x => [x.start, x.end])) : new Map()); };
    mark(left.current, L); mark(right.current, R);
    if (R && orig) { const o = new Map(textBlocks(orig).map(b => [b.id, b.inl])); right.current?.mark('edit', hl && !busy ? spansOf(R, (id, t, inl) => { const a = o.get(id); if (!a) return [[0, t.length]]; if (plain(a) === t) return []; let p = 0; const out: [number, number][] = []; for (const x of diffInline(a, inl)) { const n = lengthOf(isHunk(x) ? x.add : x.same); if (isHunk(x) && n) out.push([p, p + n]); p += n; } return out; }) : new Map()); }
  }, 250); return () => clearTimeout(t); }, [L, R, orig, hl, s.strict, terms, view, busy]);

  const stats = useMemo(() => { const t = docText(L); return { words: wordsOf(L), chars: t.replace(/\n/g, '').length }; }, [L]), statsR = useMemo(() => (R ? { words: wordsOf(R), chars: docText(R).replace(/\n/g, '').length } : null), [R]);
  const pl = useMemo(() => plan(L, { headings: s.headings, strict: s.strict, terms }), [L, s.headings, s.strict, terms]);
  const rep = useMemo(() => (orig && R && !busy ? report(orig, R, s.strict, terms) : null), [orig, R, busy, s.strict, terms]);
  const warning = lengthWarning(s, task, pl.words, pl.locked), unavailable = !cfg ? (down || 'Connecting to the server.') : prov === 'basic' && !T.offline ? `${T.name} needs an AI provider. ${cfg.providers.length ? 'Choose one under Engine.' : 'None is set up on this server yet.'}` : '';
  const stale = useMemo(() => !!orig && docText(orig) !== docText(L), [orig, L]);

  function begin(source: Doc, base: Doc, only?: string[], old?: Map<string, Info>) {
    const r = new Run({ doc: source, settings: s, task, provider: prov, chunkWords: cfg!.limits.chunkWords, only, priceIn: P?.priceIn, priceOut: P?.priceOut }, {
      state: x => { setSt(x); if (x.phase === 'done' || x.phase === 'stopped' || x.phase === 'error') { const d = work.current!; setR(d); } },
      result: m => { const next = applyResults(work.current!, new Map([...m].filter(([, v]) => v.inl).map(([k, v]) => [k, v.inl!]))); work.current = next; right.current!.set(next); setR(next); setInfo(i => { const n = new Map(i); m.forEach((v, k) => n.set(k, v.info)); return n; }); },
    });
    if (!r.total) { say(only ? 'The selected text is kept as it is: headings, quotations, code, references and very short lines are not rewritten.' : 'There is nothing here to rewrite. Headings, quotations, code, references and very short lines are kept as they are.'); return; }
    if (r.total && pl.words > cfg!.limits.docWords) { say(`This document has ${nf(pl.words)} words. The limit is ${nf(cfg!.limits.docWords)}. Rewrite it in parts by selecting paragraphs.`, true); return; }
    run.current = r; work.current = base; setOrig(source); setKept(new Set()); setInfo(new Map([...(old ?? []), ...r.skipped.map(x => [x.id, { status: 'skipped', flags: [], reason: x.why }] as [string, Info])]));
    right.current!.set(base, !!R); setR(base); setTab('right'); r.start();
  }
  const consent = (go: () => void) => { if (!P?.external || store.get(`hf.ok.${P.id}`, false)) return go(); setAsk(() => () => { store.set(`hf.ok.${P.id}`, true); setAsk(null); go(); }); };
  function humanize() {
    const d = left.current!.get(); setL(d);
    if (!docText(d).trim()) { say('Add some text first: type, paste or open a file.'); left.current!.focus(); return; }
    const only = scope === 'sel' ? picked.current : undefined; if (only && !only.length) { say('Select some text in the Original panel first.'); return; }
    if (task === 'summarize') { consent(async () => { setSum('wait'); try { const texts = textBlocks(d).filter(b => !only || only.includes(b.id)).map(b => plain(b.inl).replace(/\uFFFC/g, '')).filter(t => t.trim()); setSum((await call<{ points: string[] }>('/api/summarize', { provider: prov, settings: s, texts })).points); } catch (e) { setSum(null); say((e as Error).message, true); } }); return; }
    if (task === 'instruction' && !s.instructions.trim()) { say('Write your instruction in Settings first.'); setPanel('settings'); return; }
    // A selection run keeps earlier results for the rest of the document.
    const same = only && R && orig && docText(orig) === docText(d); consent(() => begin(d, same ? right.current!.get() : d, only, same ? info : undefined));
  }
  const again = (ids: string[]) => { if (!orig || !R) return; if (!ids.length) { say('Place the cursor in the paragraph you want rewritten, or select several.'); return; } consent(() => begin(orig, right.current!.get(), ids.filter(i => textBlocks(orig).some(b => b.id === i)), info)); };
  const resume = () => { if (run.current?.queue.length) return run.current.start(); if (st?.left.length && orig && cfg) consent(() => begin(orig, right.current!.get(), st.left, info)); };
  const picked = useRef<string[]>([]); useEffect(() => { const f = () => { const ids = left.current?.selected() ?? []; if (ids.length) picked.current = ids; }; document.addEventListener('selectionchange', f); return () => document.removeEventListener('selectionchange', f); }, []);

  const accept = (o: Opened) => { run.current?.stop(); run.current = null; left.current!.set(o.doc); setL(o.doc); setFile({ name: o.name, kind: o.kind, source: o.source }); setNotes(o.notes); setR(null); setOrig(null); setSt(null); setInfo(new Map()); right.current!.set({ blocks: [] }, false); setPdf(null); setTab('left'); setView('edit'); };
  const open = async (f?: File) => { if (!f) return; if (busy) { say('Stop the current rewrite before opening another file.'); return; } setLoading(f.name); try { const o = await openFile(f, cfg?.limits.fileMb ?? 20); if (o.kind === 'pdf') setPdf(o); else accept(o); } catch (e) { say((e as Error).message, true); } finally { setLoading(''); if (pick.current) pick.current.value = ''; } };
  const wipe = () => { run.current?.stop(); run.current = null; left.current!.set({ blocks: [] }); setL({ blocks: [] }); setFile({ name: '', kind: '' }); setNotes([]); setR(null); setOrig(null); setSt(null); right.current!.set({ blocks: [] }, false); left.current!.focus(); };
  const save = async (k: Exclude<Kind, 'rtf'>) => {
    setSaving(k); setPanel(''); const d = right.current!.get(), bad = orig ? report(orig, d, s.strict, terms) : null;
    try { const n = await saveAs(k, d, `${file.name || 'Humanized text'}${file.name ? ' - humanized' : ''}`, { source: file.source, plain: file.kind === 'txt' || file.kind === '', pdf: !!cfg?.pdf }); if (bad?.lost.length) n.unshift(`${bad.lost.length} locked ${bad.lost.length === 1 ? 'fact is' : 'facts are'} missing after your edits. Open Checks to see which.`); say(k === 'pdf' && !cfg?.pdf ? 'Print window opened.' : 'Downloaded.', false, n); }
    catch (e) { say((e as Error).message, true); } finally { setSaving(''); }
  };
  const setBlock = (id: string, inl: Inline[]) => { const n = applyMissing(right.current!.get(), orig!, id, inl); right.current!.set(n); setR(n); work.current = n; };
  const tokens = Math.round(pl.words * (1.9 + lengthFactor(s, task, pl.words) * 1.5) + Math.ceil(pl.words / 600) * 900), cost = P?.priceIn !== undefined && P.priceOut !== undefined ? (tokens * 0.62 * P.priceIn + tokens * 0.38 * P.priceOut) / 1e6 : null;
  const keptN = [...info.values()].filter(i => i.status === 'kept').length, flagged = [...info].filter(([, i]) => i.status === 'rewritten' && i.flags.length), M = MODES.find(m => m.id === s.mode)!;

  return <div className="app" onDragOver={(e: any) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true); } }} onDragLeave={(e: any) => { if (!e.relatedTarget) setDrag(false); }} onDrop={(e: any) => { setDrag(false); if (e.dataTransfer.files.length) { e.preventDefault(); void open(e.dataTransfer.files[0]); } }}>
    <header className="top"><h1>Holdfast</h1><p className="line">Rewrites the sentences. Holds the facts and the layout.</p><nav><a href="/privacy.html">Privacy</a><button type="button" className="tool" aria-label={theme === 'dark' ? 'Use light mode' : 'Use dark mode'} title={theme === 'dark' ? 'Light mode' : 'Dark mode'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon n={theme === 'dark' ? 'sun' : 'moon'} /></button></nav></header>

    <section className="controls" aria-label="Rewrite options">
      <label className="ctl"><span>Task</span><select value={task} disabled={busy} onChange={(e: any) => setTask(e.target.value)}>{TASKS.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label className="ctl"><span>Editing mode</span><select value={s.mode} disabled={busy || ['grammar', 'proofread', 'summarize'].includes(task)} onChange={(e: any) => set({ mode: e.target.value })}>{MODES.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label className="ctl amount"><span>Strength</span><input type="range" min="1" max="5" value={s.intensity} disabled={busy || prov === 'basic' || ['grammar', 'proofread', 'summarize'].includes(task)} aria-valuetext={['', 'Lightest', 'Light', 'Medium', 'Strong', 'Strongest'][s.intensity]} onChange={(e: any) => set({ intensity: +e.target.value as 3 })} /></label>
      <label className="ctl"><span>Apply to</span><select value={scope} disabled={busy} onChange={(e: any) => setScope(e.target.value)}><option value="all">Whole text</option><option value="sel">Selected paragraphs</option></select></label>
      <label className="ctl engine"><span>Engine</span><select value={prov} disabled={busy || !cfg} onChange={(e: any) => { setProv(e.target.value); store.set('hf.provider', e.target.value); }}>{cfg?.providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="basic">Built-in clean-up (no AI)</option></select></label>
      <button type="button" className="plain gear" onClick={() => setPanel('settings')}><Icon n="sliders" />Settings</button>
      <button type="button" className="main" disabled={busy || !!unavailable || sum === 'wait'} onClick={humanize}>{sum === 'wait' ? 'Summarizing' : T.verb}</button>
    </section>
    <p className="explain">
      {unavailable ? <strong>{unavailable} {down && <button type="button" className="plain" onClick={load}>Try again</button>}</strong> : <>{task === 'humanize' ? M.hint : T.hint} {prov === 'basic' ? 'Built-in clean-up makes fixed corrections only, such as “in order to” to “to”. It is not AI, and natural rewriting needs an AI provider.' : P?.external ? <>Your text is sent to {P.name} ({P.model}).{pl.words > 0 && ` About ${nf(Math.max(100, Math.round(tokens / 100) * 100))} tokens${cost !== null ? `, roughly $${cost < 0.01 ? '0.01 or less' : cost.toFixed(2)}` : ''}.`}</> : <>Runs on {P?.model} on this server. Nothing goes to an outside company.</>}</>}
      {warning && <strong className="warn"> {warning}</strong>}
    </p>

    <div className="tabs" role="tablist" aria-label="Panel">{(['left', 'right'] as const).map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === 'left' ? 'Original' : 'Humanized'}</button>)}</div>
    <main className={`desk show-${tab} ${view === 'compare' && orig && R ? 'cmp' : ''}`}>
      <section className="sheet left" aria-label="Original text">
        <header><h2>Original</h2>{file.name && <span className="fname" title={file.name}>{file.name}.{file.kind}</span>}<span className="push" /><input ref={pick} type="file" hidden accept=".docx,.pdf,.txt,.rtf,.html,.htm,.md,.markdown" onChange={(e: any) => open(e.target.files[0])} /><button type="button" className="plain" onClick={() => pick.current!.click()}><Icon n="open" />Open file</button><button type="button" className="plain" disabled={!stats.words && !file.name} onClick={wipe}><Icon n="trash" />Clear</button></header>
        {notes.length > 0 && <div className="notice"><ul>{notes.map(n => <li key={n}>{n}</li>)}</ul><button type="button" className="tool" aria-label="Dismiss" onClick={() => setNotes([])}><Icon n="close" /></button></div>}
        <Editor id="orig" label="Original text" placeholder="Type or paste your text, or drop a file here." handle={left} onChange={setL} onNote={n => setNotes(o => (o.includes(n) ? o : [...o, n]))} onFile={open} readOnly={busy} />
        <footer><span>{nf(stats.words)} words</span><span>{nf(stats.chars)} characters</span>{pl.locked > 0 && <span className="held"><Icon n="lock" />{nf(pl.locked)} words locked</span>}{!stats.words && <button type="button" className="plain" onClick={() => { void import('./files.ts').then(f => { const d = f.htmlToDoc(EXAMPLE, () => {}); left.current!.set(d); setL(d); }); }}>Try an example</button>}</footer>
      </section>
      <section className="sheet right" aria-label="Humanized text">
        <header><h2>{view === 'compare' && orig && R ? 'Compare versions' : 'Humanized'}</h2><span className="push" />
          <button type="button" className="plain" disabled={!R || busy} aria-pressed={view === 'compare'} onClick={() => { const d = right.current!.get(); setR(d); work.current = d; setView(view === 'compare' ? 'edit' : 'compare'); }}>{view === 'compare' ? 'Back to editing' : 'Compare'}</button>
          <button type="button" className="plain" disabled={!R || busy} onClick={() => copyDoc(right.current!.get()).then(() => say('Copied with formatting.'), e => say(e.message, true))}><Icon n="copy" />Copy</button>
          <span className="menuwrap"><button type="button" className="plain" disabled={!R || busy || !!saving} aria-expanded={panel === 'save'} aria-haspopup="true" onClick={() => setPanel(panel === 'save' ? '' : 'save')}><Icon n="down" />{saving ? 'Preparing' : 'Download'}</button>{panel === 'save' && <span className="menu" onKeyDown={(e: any) => e.key === 'Escape' && setPanel('')}>{SAVE.map(([k, t]) => <button key={k} type="button" autoFocus={k === 'docx'} onClick={() => save(k)}>{t}{k === 'docx' && file.source ? <small>Your original file, with new wording</small> : null}</button>)}</span>}</span>
        </header>
        {st && st.phase !== 'done' && <div className={`progress ${st.phase}`} role="status"><progress max={st.total} value={st.done} aria-label="Paragraphs finished" /><span>{st.phase === 'error' ? st.message : st.phase === 'stopped' ? (st.message ?? `Stopped. ${st.left.length} paragraphs still have their original wording.`) : st.phase === 'pausing' ? 'Pausing after the current section' : `${st.done} of ${st.total} paragraphs${st.phase === 'paused' ? ', paused' : ''}`}</span>
          {st.phase === 'running' && <button type="button" className="plain" onClick={() => run.current!.pause()}>Pause</button>}{busy && <button type="button" className="plain" onClick={() => run.current!.stop()}>Stop</button>}{['paused', 'stopped', 'error'].includes(st.phase) && st.left.length > 0 && <button type="button" className="plain" onClick={resume}>Continue</button>}</div>}
        <div className={view === 'compare' && orig && R ? 'hide' : 'fillbox'}><Editor id="new" label="Humanized text" placeholder="Your rewritten text appears here, ready to edit." handle={right} readOnly={busy || !R} onChange={d => { if (work.current) { work.current = d; setR(d); } }} onNote={n => say(n)} extra={<button type="button" className="tool wide" disabled={busy || !R} title="Rewrite the selected paragraphs again" onMouseDown={(e: any) => e.preventDefault()} onClick={() => again(right.current!.selected())}><Icon n="again" />Rewrite selection</button>} /></div>
        {view === 'compare' && orig && R && <Compare orig={orig} cur={R} info={info} kept={kept} busy={busy} onKeep={k => setKept(o => new Set([...o, ...k]))} onSet={setBlock} onAgain={id => again([id])} />}
        <footer>{statsR && <><span>{nf(statsR.words)} words</span><span>{nf(statsR.chars)} characters</span></>}{rep && <button type="button" className={`checks ${rep.lost.length || !rep.structure ? 'bad' : flagged.length || keptN ? 'look' : 'good'}`} onClick={() => setPanel('report')}>{rep.lost.length ? `${rep.lost.length} locked ${rep.lost.length === 1 ? 'fact' : 'facts'} missing` : !rep.structure ? 'Layout edited' : `${nf(rep.facts)} facts and layout intact`}{(flagged.length + keptN) > 0 && `, ${flagged.length + keptN} to check`}</button>}{stale && !busy && <span className="stale">Original edited since this version</span>}</footer>
      </section>
    </main>
    <footer className="base"><label className="check"><input type="checkbox" checked={hl} onChange={(e: any) => setHl(e.target.checked)} />Mark <span className="k held">locked facts</span> and <span className="k edit">edits</span></label></footer>

    {toast && <div className={`toast ${toast.bad ? 'bad' : ''}`} role={toast.bad ? 'alert' : 'status'}><div><p>{toast.t}</p>{!!toast.more?.length && <ul>{toast.more.map(m => <li key={m}>{m}</li>)}</ul>}</div><button type="button" className="tool" aria-label="Dismiss" onClick={() => setToast(null)}><Icon n="close" /></button></div>}
    {(drag || loading) && <div className="drop">{loading ? `Reading ${loading}` : 'Drop to open this file'}</div>}
    {panel === 'settings' && <SettingsPanel s={s} set={set} onClose={() => setPanel('')} basic={prov === 'basic'} warning={warning} words={pl.words} />}
    {panel === 'report' && rep && <Dialog title="Checks" onClose={() => setPanel('')}>
      <table className="facts"><thead><tr><th /><th>Original</th><th>Humanized</th></tr></thead><tbody><tr><th>Words</th><td>{nf(rep.before.words)}</td><td>{nf(rep.after.words)}</td></tr><tr><th>Words per sentence</th><td>{rep.before.perSentence}</td><td>{rep.after.perSentence}</td></tr>{rep.before.ease !== null && rep.after.ease !== null && <><tr><th>Reading ease (0 to 100, higher is easier)</th><td>{rep.before.ease}</td><td>{rep.after.ease}</td></tr><tr><th>US school grade</th><td>{rep.before.grade}</td><td>{rep.after.grade}</td></tr></>}</tbody></table>
      {rep.before.ease === null && <p className="hint">Reading scores need at least 20 words of English.</p>}
      <h3>Locked facts</h3>{rep.lost.length ? <ul>{rep.lost.map((l, i) => <li key={i}>“{l.text.slice(0, 80)}” is missing. {l.id && <button type="button" className="plain" onClick={() => { setPanel(''); setView('edit'); setTab('right'); setTimeout(() => right.current!.show(l.id), 50); }}>Show</button>}</li>)}</ul> : <p>All {nf(rep.facts)} names, figures, dates, quotations, citations and links found in the original are still there.</p>}
      <h3>Layout</h3>{rep.structure ? <p>Headings, paragraphs, lists and tables match the original.</p> : <p>{[rep.added && `${rep.added} added`, rep.removed && `${rep.removed} removed`].filter(Boolean).join(', ') || 'The arrangement changed'}{rep.added || rep.removed ? ' paragraphs compared with the original.' : ' compared with the original.'}</p>}{rep.formatting.length > 0 && <p>{rep.formatting.length} paragraphs lost some formatting through later edits.</p>}
      {flagged.length > 0 && <><h3>Possible changes of meaning</h3><p className="hint">These are automatic hints. Read these paragraphs yourself.</p><ul>{flagged.map(([id, i]) => <li key={id}>{i.flags.join('; ')}. <button type="button" className="plain" onClick={() => { setPanel(''); setView('edit'); setTab('right'); setTimeout(() => right.current!.show(id), 50); }}>Show</button></li>)}</ul></>}
      {keptN > 0 && <><h3>Kept as they were</h3><p className="hint">No rewrite of these passed the checks, so the original wording was put back.</p><ul>{[...info].filter(([, i]) => i.status === 'kept').map(([id, i]) => <li key={id}>{i.reason} <button type="button" className="plain" onClick={() => { setPanel(''); setView('edit'); setTab('right'); setTimeout(() => right.current!.show(id), 50); }}>Show</button></li>)}</ul></>}
      <p className="hint">These checks cover facts and layout, not every shade of meaning. Read the result before you use it.</p>
    </Dialog>}
    {ask && <Dialog title={`Send your text to ${P?.name}?`} onClose={() => setAsk(null)}><p>Rewriting sends the text of your document to {P?.name} for processing under that company’s terms. Pictures and the file itself stay in your browser. This site does not store your document.</p><p className="hint">This is asked once per provider. The provider charges the site’s owner for each request.</p><footer><button type="button" className="plain" onClick={() => setAsk(null)}>Cancel</button><button type="button" className="main small" onClick={ask}>Send and continue</button></footer></Dialog>}
    {Array.isArray(sum) && <Dialog title="Summary" onClose={() => setSum(null)}><ul className="sum">{sum.map(x => <li key={x}>{x}</li>)}</ul><p className="hint">Your document has not been changed.</p><footer><button type="button" className="main small" onClick={() => navigator.clipboard.writeText(sum.map(x => `- ${x}`).join('\n')).then(() => say('Copied.'), () => say('Your browser blocked copying.', true))}>Copy summary</button></footer></Dialog>}
    {pdf && <PdfCheck o={pdf} onUse={() => accept(pdf)} onClose={() => setPdf(null)} />}
  </div>;
}
function PdfCheck({ o, onUse, onClose }: { o: Opened; onUse(): void; onClose(): void }) {
  const c = useRef<HTMLCanvasElement | null>(null), [n, setN] = useState(1), html = useMemo(() => o.doc.blocks.slice(0, 400), [o]);
  const box = useRef<HTMLDivElement | null>(null); useEffect(() => { void import('../formats/html.ts').then(m => { if (box.current) box.current.innerHTML = m.toHtml({ blocks: html }); }); }, [html]);
  useEffect(() => { let task: any, off = false; void o.pdf.getPage(n).then((p: any) => { if (off || !c.current) return; const v = p.getViewport({ scale: 1.3 }); c.current.width = v.width; c.current.height = v.height; task = p.render({ canvas: c.current, canvasContext: c.current.getContext('2d')!, viewport: v }); task.promise.catch(() => {}); }); return () => { off = true; task?.cancel(); }; }, [n, o]);
  return <Dialog title="Check the text from this PDF" wide onClose={onClose}><ul className="hint">{o.notes.map(x => <li key={x}>{x}</li>)}</ul>
    <div className="pdfcheck"><div><div className="pager"><button type="button" className="plain" disabled={n < 2} onClick={() => setN(n - 1)}>Previous</button><span>Page {n} of {o.pdf.numPages}</span><button type="button" className="plain" disabled={n >= o.pdf.numPages} onClick={() => setN(n + 1)}>Next</button></div><canvas ref={c} aria-label={`Page ${n} of the PDF`} /></div><div><div className="pager">Recovered text</div><div className="page recovered" ref={box} /></div></div>
    <footer><button type="button" className="plain" onClick={onClose}>Cancel</button><button type="button" className="main small" onClick={onUse}>Use this text</button></footer></Dialog>;
}
createRoot(document.getElementById('root')!).render(<App />);
