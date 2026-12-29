import { useEffect, useRef } from 'react';
import { DEFAULTS, type Settings } from '../core/settings.ts';
import { Icon } from './icons.tsx';
export function Dialog(q: { title: string; onClose(): void; children?: any; wide?: boolean; side?: boolean }) {
  const r = useRef<any>(null); useEffect(() => { r.current.showModal(); }, []);
  return <dialog ref={r} className={`${q.side ? 'drawer' : ''} ${q.wide ? 'wide' : ''}`} aria-label={q.title} onCancel={(e: any) => { e.preventDefault(); q.onClose(); }} onClick={(e: any) => e.target === r.current && q.onClose()}><div className="dlg"><header><h2>{q.title}</h2><button type="button" className="tool" aria-label="Close" onClick={q.onClose}><Icon n="close" /></button></header>{q.children}</div></dialog>;
}
const Pick = (q: { label: string; value: string; opts: [string, string][]; on(v: any): void; hint?: string }) => <label className="field"><span>{q.label}</span><select value={q.value} onChange={(e: any) => q.on(e.target.value)}>{q.opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>{q.hint && <small>{q.hint}</small>}</label>;
export function SettingsPanel({ s, set, onClose, basic, warning, words }: { s: Settings; set(p: Partial<Settings>): void; onClose(): void; basic: boolean; warning: string | null; words: number }) {
  return <Dialog title="Settings" side onClose={onClose}>
    {basic && <p className="hint boxed">The built-in clean-up uses only the editing mode, English variant, locked terms and headings settings. The rest need an AI provider.</p>}
    <fieldset><legend>Keep safe</legend>
      <label className="check"><input type="checkbox" checked={s.strict} onChange={(e: any) => set({ strict: e.target.checked })} /><span>Strict preservation<small>Also locks names, organisations and legal terms. Numbers, dates, quotations, citations, links, equations and code are always locked.</small></span></label>
      <label className="check"><input type="checkbox" checked={s.headings} onChange={(e: any) => set({ headings: e.target.checked })} /><span>Allow heading wording to change<small>Heading levels never change.</small></span></label>
      <label className="field"><span>Never change these words</span><textarea rows={2} maxLength={4000} value={s.terms} placeholder="One per line, or separated by commas" onChange={(e: any) => set({ terms: e.target.value })} /></label>
    </fieldset>
    <fieldset><legend>Style</legend>
      <div className="two">
        <Pick label="English" value={s.variant} on={variant => set({ variant })} opts={[['keep', 'As written'], ['us', 'American'], ['gb', 'British'], ['ca', 'Canadian'], ['au', 'Australian']]} />
        <Pick label="Tone" value={s.tone} on={tone => set({ tone })} opts={[['auto', 'As written'], ['neutral', 'Neutral'], ['warm', 'Warm'], ['confident', 'Confident'], ['persuasive', 'Persuasive'], ['diplomatic', 'Diplomatic']]} />
        <Pick label="Formality" value={s.formality} on={formality => set({ formality })} opts={[['auto', 'As written'], ['casual', 'Casual'], ['neutral', 'Neutral'], ['formal', 'Formal']]} />
        <Pick label="Vocabulary" value={s.vocabulary} on={vocabulary => set({ vocabulary })} opts={[['auto', 'As written'], ['plain', 'Plain'], ['standard', 'Standard'], ['advanced', 'Advanced']]} />
        <Pick label="Sentences" value={s.sentences} on={sentences => set({ sentences })} opts={[['auto', 'As written'], ['short', 'Short'], ['varied', 'Varied'], ['long', 'Long']]} />
        <Pick label="Reading level" value={s.level} on={level => set({ level })} opts={[['auto', 'As written'], ['grade6', 'Age 12'], ['grade9', 'Age 15'], ['college', 'University'], ['expert', 'Specialist']]} />
      </div>
    </fieldset>
    <fieldset><legend>Length</legend>
      <Pick label="Word count" value={s.length} on={length => set({ length, ...(length === 'range' && !s.max ? { min: Math.round(words * 0.9), max: Math.round(words * 1.1) } : {}) })} opts={[['same', 'About the same'], ['shorter', 'Shorter'], ['longer', 'Longer, without new facts'], ['range', 'My own range']]} />
      {s.length === 'range' && <div className="two"><label className="field"><span>At least</span><input type="number" min="0" value={s.min || ''} onChange={(e: any) => set({ min: Math.max(0, +e.target.value || 0) })} /></label><label className="field"><span>At most</span><input type="number" min="0" value={s.max || ''} onChange={(e: any) => set({ max: Math.max(0, +e.target.value || 0) })} /></label></div>}
      {warning && <p className="warn" role="status">{warning}</p>}
    </fieldset>
    <fieldset><legend>Your style</legend>
      <label className="field"><span>Instructions</span><textarea rows={3} maxLength={2000} value={s.instructions} placeholder="For example: keep the first person, avoid exclamation marks" onChange={(e: any) => set({ instructions: e.target.value })} /></label>
      <label className="field"><span>A sample of your writing</span><textarea rows={5} maxLength={4000} value={s.sample} placeholder="Paste a few paragraphs you wrote" onChange={(e: any) => set({ sample: e.target.value })} /><small>Used for rhythm and word choice only. Sent with each request.</small></label>
    </fieldset>
    <footer><button type="button" className="plain" onClick={() => set({ ...DEFAULTS, mode: s.mode })}>Reset settings</button><button type="button" className="main small" onClick={onClose}>Done</button></footer>
  </Dialog>;
}
