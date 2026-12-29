import { type Doc, type Inline, textBlocks } from '../core/model.ts';
import { applyResults } from '../core/units.ts';
export { type Doc, type Inline, docText, plain, textBlocks } from '../core/model.ts';
/** Put wording back into one block. A block the user deleted is not re-created here; undo does that. */
export const applyMissing = (cur: Doc, _orig: Doc, id: string, inl: Inline[]): Doc => (textBlocks(cur).some(b => b.id === id) ? applyResults(cur, new Map([[id, inl]])) : cur);
