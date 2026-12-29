// 23.12 (owner: "שגיאה בהקראה" kept coming back in extensions 1, 3 and others).
// Yemot's text-to-speech answers "שגיאה בהקראה" when a text item holds a
// character its voice cannot read (emoji, symbols, foreign scripts, the '¶'
// sentence marker, vowel points split from their letters, '=' of its own
// protocol) or when an item is empty. Every extension builds its prompts in
// its own code, and each fix so far closed one door (extension 1's answers,
// the song menu, extension 12) while the others stayed open.
// This is the one gate for ALL of them: every text item of every read and
// id_list_message of every call on this server passes here just before it
// goes to Yemot. Only what the Hebrew voice reads stays; an item that ends up
// empty is dropped; a long item is split (Yemot reads long items badly).
// Whatever had to be removed is logged with its character codes, so a new
// kind of character is found from the log, not from the owner's ear.

const KEEP = /[\u05d0-\u05ea\u05f3\u05f4A-Za-z0-9\s,?!:;()%+/]/u;
// 28.12 (requests 270/271/272, "no answer from the API server" in extensions 2 and 11): yemot-router2 THROWS on
// '.', '-', '"', "'", '&', '|' in an id_list_message (its removeInvalidChars default is false for it), and
// Yemot then says there is no answer from the API server. A message with a period ("... ביוטיוב. נא לנסות")
// killed the call. They are removed here for every read and id_list_message, so nothing reaches the router.
// Ported from main (d4cacff8): this server handles extensions 2 and 11/15, so it needs the same gate.

export function yemotSpeakableText(text) {
  const raw = String(text ?? '');
  const removed = new Set();
  let t = raw.normalize('NFD').replace(/[\u0300-\u036f\u0591-\u05c7]/gu, '').normalize('NFC')
    .replace(/https?:\/\/\S+/giu, ' ').replace(/\bwww\.\S+/giu, ' ').replace(/\S+@\S+\.\S+/gu, ' ')
    .replace(/\s*¶\s*/gu, ', ')
    .replace(/[\u05be\u2010-\u2015\u2212]/gu, ' ')       // maqaf and dashes: a pause
    .replace(/(\d)\.(\d)/gu, '$1 נקודה $2')
    .replace(/[“”«»„‟"]/gu, ' ').replace(/[‘’‚‛`´']/gu, '').replace(/[.&|]/gu, ', ')
    .replace(/[•·…]/gu, ', ')
    .replace(/(\d)\s*°/gu, '$1 מעלות')
    .replace(/[\r\n\t]+/gu, ' ');
  let out = '';
  for (const ch of t) {
    if (KEEP.test(ch)) out += ch;
    else { removed.add(ch); out += ' '; }
  }
  out = out.replace(/\s+/gu, ' ').replace(/\s*,\s*(?:,\s*)+/gu, ', ').replace(/^[\s,;:]+/u, '').replace(/[\s,;:]+$/u, '').trim();
  // Nothing readable left (only punctuation): no item at all.
  if (!/[\u05d0-\u05eaA-Za-z0-9]/u.test(out)) out = '';
  return { text: out, removed: [...removed] };
}

// 29.12 (owner: "שגיאה" after choosing a result in extension 11): three real calls got no key back from one item of
// over 300 letters, while the same step with up to 270 always worked. Items are now short, cut at a pause.
function splitLong(text, size = 180) {
  if (text.length <= size) return [text];
  const parts = []; let cur = '';
  if (text.includes(', ')) {
    for (const p of text.split(/(?<=,) /)) { if (cur && cur.length + p.length + 1 > size) { parts.push(cur); cur = ''; } cur += (cur ? ' ' : '') + p; }
    if (cur) parts.push(cur);
    return parts.flatMap(p => p.length > size ? splitWords(p, size) : [p]).map(p => p.replace(/,$/, '')).filter(Boolean);
  }
  return splitWords(text, size);
}
function splitWords(text, size) {
  const parts = []; let cur = '';
  for (const w of text.split(' ')) {
    if (cur && cur.length + w.length + 1 > size) { parts.push(cur); cur = ''; }
    if (w.length > size) { for (let i = 0; i < w.length; i += size) parts.push(w.slice(i, i + size)); continue; }
    cur += (cur ? ' ' : '') + w;
  }
  if (cur) parts.push(cur);
  return parts;
}

export function yemotSafeItems(messages, { log = console, where = '' } = {}) {
  if (!Array.isArray(messages)) return messages;
  const out = [];
  let removedAll = [];
  for (const m of messages) {
    if (!m || m.type !== 'text' || typeof m.data !== 'string') { out.push(m); continue; }
    const { text, removed } = yemotSpeakableText(m.data);
    if (removed.length) removedAll = removedAll.concat(removed);
    for (const part of text ? splitLong(text) : []) out.push({ ...m, data: part });
  }
  if (removedAll.length) {
    const uniq = [...new Set(removedAll)];
    log.warn?.('[YEMOT_TEXT] characters the voice cannot read were removed', { where, chars: uniq.map(c => 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ') });
  }
  // A prompt whose every item was empty would make Yemot say the error itself.
  if (!out.length && messages.length) out.push({ type: 'text', data: 'רגע' });
  return out;
}

// Installs the gate on yemot-router2's Call class (it is not exported, so it
// is reached through the first call object). Idempotent.
export function guardYemotCalls(call, { log = console } = {}) {
  const proto = call && Object.getPrototypeOf(call);
  if (!proto || proto.__speakableGate) return call;
  for (const name of ['read', 'id_list_message']) {
    const orig = proto[name];
    if (typeof orig !== 'function') continue;
    proto[name] = function (messages, ...rest) {
      return orig.call(this, yemotSafeItems(messages, { log, where: '/' + (this?.extension ?? '') + ' ' + name }), ...rest);
    };
  }
  Object.defineProperty(proto, '__speakableGate', { value: true });
  return call;
}
// For route registration: router.get(path, speakable(handler)).
export const speakable = (fn, opts) => (call, ...rest) => fn(guardYemotCalls(call, opts), ...rest);
