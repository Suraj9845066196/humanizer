import { type Doc, type Inline, textBlocks } from '../core/model.ts';
import { lengthFactor, type Settings, type Task } from '../core/settings.ts';
import { type Chunk, chunk, glossary, hydrate, plan, strip } from '../core/units.ts';

export interface Info { status: 'rewritten' | 'unchanged' | 'kept' | 'skipped'; flags: string[]; reason?: string }
export class ApiError extends Error { code: string; constructor(code: string, m: string) { super(m); this.code = code; } }
export async function call<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let r: Response;
  try { r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }); }
  catch (e) { if (signal?.aborted) throw e; throw new ApiError('offline', 'Could not reach the server. Check your connection, then continue.'); }
  const j = await r.json().catch(() => null); if (!r.ok) throw new ApiError(j?.error?.code ?? 'server', j?.error?.message ?? 'The server had a problem.'); return j as T;
}
export interface Hooks { result(done: Map<string, { inl?: Inline[]; info: Info }>): void; state(s: RunState): void }
export interface RunState { phase: 'running' | 'pausing' | 'paused' | 'stopped' | 'done' | 'error'; done: number; total: number; message?: string; tokens: number; cost: number; left: string[] }
export interface Setup { doc: Doc; settings: Settings; task: Task; provider: string; chunkWords: number; only?: string[]; priceIn?: number; priceOut?: number }

/** Works through the document section by section. Nothing is kept on the server, so pausing or resuming is just a matter of what is sent next. */
export class Run {
  queue: Chunk[]; private active = 0; private ac = new AbortController(); private paused = false; private failed = ''; private done = 0; total: number; private tokens = 0; private cost = 0; private inflight = new Set<Chunk>();
  private p; private factor: number; private src: Map<string, Inline[]>; readonly skipped; private tries = new Map<Chunk, number>();
  private s: Setup; private h: Hooks;
  constructor(s: Setup, h: Hooks) { this.s = s; this.h = h;
    const terms = s.settings.terms.split(/[\n,]/).map(t => t.trim()).filter(Boolean);
    this.p = plan(s.doc, { headings: s.settings.headings, strict: s.settings.strict, terms }, s.only ? new Set(s.only) : undefined);
    this.skipped = this.p.skipped; this.queue = chunk(this.p.units, s.chunkWords); this.total = this.p.units.length; this.factor = lengthFactor(s.settings, s.task, this.p.words);
    this.src = new Map(textBlocks(s.doc).map(b => [b.id, b.inl])); this.gloss = glossary(this.p, terms);
  }
  private gloss: string[];
  private emit(phase: RunState['phase'], message?: string) { this.h.state({ phase, done: this.done, total: this.total, message, tokens: this.tokens, cost: this.cost, left: [...this.inflight, ...this.queue].flatMap(c => c.units.map(u => u.id)) }); }
  start() { this.paused = false; this.failed = ''; this.ac = new AbortController(); if (!this.queue.length && !this.active) return this.emit('done'); this.emit('running'); for (let i = this.active; i < 2; i++) void this.next(); }
  pause() { this.paused = true; this.emit(this.active ? 'pausing' : 'paused'); }
  stop() { this.paused = true; this.ac.abort(); if (!this.active) this.emit('stopped'); }
  private async next(): Promise<void> {
    if (this.paused || this.failed) return this.settle(); const c = this.queue.shift(); if (!c) return this.settle();
    this.active++; this.inflight.add(c); let again = 0;
    try {
      const { s, p } = this, r = await call<{ results: { id: string; status: Info['status']; inl?: Inline[]; flags?: string[]; reason?: string }[]; input: number; output: number }>('/api/rewrite', {
        provider: s.provider, task: s.task, settings: s.settings, factor: Math.min(5, Math.max(0.1, this.factor)), title: p.title.slice(0, 600), outline: p.outline.map(o => o.slice(0, 600)), before: c.before, after: c.after, names: p.names.map(n => n.slice(0, 300)), glossary: this.gloss.map(g => g.slice(0, 200)),
        units: c.units.map(u => ({ id: u.id, kind: u.kind, inl: strip(u.inl), words: u.words })),
      }, this.ac.signal);
      const out = new Map<string, { inl?: Inline[]; info: Info }>();
      for (const u of c.units) {
        const x = r.results.find(y => y.id === u.id); let inl: Inline[] | undefined, info: Info;
        try { if (!x) throw new Error('No result came back'); inl = x.inl && hydrate(x.inl, this.src.get(u.id)!); info = { status: x.status, flags: x.flags ?? [], reason: x.reason }; }
        catch (e) { inl = undefined; info = { status: 'kept', flags: [], reason: (e as Error).message }; }
        out.set(u.id, { inl, info });
      }
      this.done += c.units.length; this.tokens += r.input + r.output; this.cost += (r.input * (this.s.priceIn ?? 0) + r.output * (this.s.priceOut ?? 0)) / 1e6; this.h.result(out);
    } catch (e) {
      this.queue.unshift(c); const n = (this.tries.get(c) ?? 0) + 1; this.tries.set(c, n);
      if (!this.ac.signal.aborted) { if (e instanceof ApiError && ['busy', 'upstream', 'network', 'timeout', 'format', 'server', 'length'].includes(e.code) && n < 3) again = 1500 * n; else this.failed = (e as Error).message; }
    }
    this.inflight.delete(c); if (again) await new Promise(r => setTimeout(r, again)); this.active--;
    if (!this.paused && !this.failed && this.queue.length) this.emit('running');
    return this.next();
  }
  private settle() { if (this.active) { if (this.paused && !this.ac.signal.aborted) this.emit('pausing'); return; } if (this.failed) this.emit('error', this.failed); else if (this.queue.length) this.emit(this.ac.signal.aborted ? 'stopped' : 'paused'); else this.emit('done'); }
}
