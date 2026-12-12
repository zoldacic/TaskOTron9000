// Turns one spoken phrase into a command for the bank-import preview: "tankning" sets the
// current row's category, "nästa" moves on, "dela 300 kronor" splits the row, and so on.
//
// Pure, like voice-command.ts next to it: the listening loop lives in the import view's
// voice controller, the row changes in TaskStore, and every rule here is covered by
// import-voice.spec.ts. Both languages are always understood, whichever is being spoken,
// because the recogniser often hears a Swedish word in an English sentence or the reverse.
//
// Category names are matched against the user's own categories (never a fixed list), so the
// words a person uses in the sidebar are the words that work here.

import { Main, Sub } from '../models';

export type ImportVoiceCommand =
  | { kind: 'category'; mainId: string; /** The main category was named, not just taken from a sub. */ mainSaid: boolean; subIds: string[]; add: boolean; remember: boolean; applyAll: boolean }
  | { kind: 'next' }
  | { kind: 'prev' }
  | { kind: 'first' }
  | { kind: 'last' }
  /** 1-based row number, as shown next to each row while voice is on. */
  | { kind: 'goto'; row: number }
  | { kind: 'find'; text: string }
  | { kind: 'select' }
  | { kind: 'skip' }
  | { kind: 'remove' }
  /** Remember the current row's categories for its title, without changing them. */
  | { kind: 'remember' }
  /** Copy the current row's categories to every row with the same title. */
  | { kind: 'applyAll' }
  /** Size of the part to split off; always positive, the row's sign is applied later. */
  | { kind: 'split'; amount: number }
  /** '' clears the note. */
  | { kind: 'note'; text: string }
  | { kind: 'undo' }
  /** Open the "Assign categories" dialog, to pick by name while seeing every choice. */
  | { kind: 'openCats' }
  /** Save the open dialog. */
  | { kind: 'save' }
  | { kind: 'import' }
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'stop' }
  /** Scroll the list (or the open dialog) a screen down (1) or up (-1); the highlight stays. */
  | { kind: 'scroll'; dir: 1 | -1 }
  | { kind: 'unknown' };

// ---- vocabulary (English and Swedish, always both) ----

const STOP = [
  'stop listening', 'stop', 'quit', 'turn off', 'pause', 'voice off',
  'sluta lyssna', 'sluta', 'stopp', 'stoppa', 'stoppa lyssnandet', 'stäng av', 'stäng av rösten', 'avsluta', 'pausa',
];
const SCROLL_DOWN = [
  'scroll down', 'page down', 'scrolla ner', 'scrolla ned', 'skrolla ner', 'skrolla ned',
  'rulla ner', 'rulla ned', 'bläddra ner', 'bläddra ned',
];
const SCROLL_UP = [
  'scroll up', 'page up', 'scrolla upp', 'skrolla upp', 'rulla upp', 'bläddra upp',
];
const UNDO = ['undo', 'ångra', 'ångra det'];
const YES = ['yes', 'yeah', 'yep', 'ok', 'okay', 'ja', 'japp', 'jajamen', 'kör'];
const NO = ['no', 'nope', 'cancel', 'nej', 'avbryt'];
const IMPORT = ['import', 'import all', 'import selected', 'import them', 'importera', 'importera alla', 'importera markerade'];
const NEXT = ['next', 'next row', 'down', 'nästa', 'nästa rad', 'ner', 'neråt'];
const PREV = ['previous', 'previous row', 'back', 'go back', 'up', 'föregående', 'föregående rad', 'tillbaka', 'upp', 'uppåt'];
const FIRST = ['first', 'first row', 'top', 'första', 'första raden', 'början'];
const LAST = ['last', 'last row', 'bottom', 'sista', 'sista raden', 'slutet'];
const SELECT = ['select', 'select it', 'pick', 'include', 'tick', 'markera', 'välj', 'ta med', 'bocka'];
const SKIP = ['skip', 'skip it', 'deselect', 'unselect', 'untick', 'hoppa över', 'hoppa', 'avmarkera', 'ta inte med'];
const REMOVE = ['remove', 'remove it', 'delete', 'delete it', 'ta bort', 'radera', 'släng'];
const OPEN_CATS = [
  'edit categories', 'categories', 'open categories', 'show categories', 'choose categories', 'pick categories',
  'redigera kategorier', 'kategorier', 'öppna kategorier', 'visa kategorier', 'ändra kategorier', 'välj kategorier',
];
const SAVE = ['save', 'save it', 'done', 'apply', 'spara', 'spara det', 'klar', 'färdig', 'verkställ'];
const CLEAR_NOTE =['clear note', 'remove note', 'delete note', 'no note', 'ta bort anteckning', 'ta bort anteckningen', 'rensa anteckning', 'ingen anteckning'];

/** Phrases that may also ride along with a category ("tankning, kom ihåg"). */
// Not "spara": that saves the category dialog.
const REMEMBER = ['remember this', 'remember', 'kom ihåg det', 'kom ihåg'];
const APPLY_ALL = [
  'all like this', 'all like that', 'apply to all', 'for all', 'all of them', 'all of these', 'same for all',
  'alla likadana', 'alla liknande', 'för alla', 'alla sådana', 'samma för alla', 'på alla',
];

/** Lead-ins: whatever follows them is the command's argument. */
const GOTO_LEAD = ['go to row', 'row number', 'row', 'number', 'gå till rad', 'rad nummer', 'rad', 'nummer'];
const FIND_LEAD = ['go to', 'find', 'jump to', 'gå till', 'hitta', 'sök', 'hoppa till'];
const SPLIT_LEAD = ['split off', 'split', 'dela av', 'dela upp', 'dela'];
const NOTE_LEAD = ['add note', 'note', 'anteckning', 'notering', 'kommentar', 'anteckna'];
const ALSO_LEAD = ['also add', 'also', 'add', 'plus', 'och också', 'också', 'lägg till', 'lägg också till'];

const CURRENCY = new Set(['kr', 'kronor', 'krona', 'spänn', 'sek', 'dollar', 'dollars', 'euro', 'euros']);

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
  ett: 1, en: 1, ettan: 1, två: 2, tvåan: 2, tre: 3, trean: 3, fyra: 4, fyran: 4, fem: 5, femman: 5,
  sex: 6, sexan: 6, sju: 7, sjuan: 7, åtta: 8, åttan: 8, nio: 9, nian: 9, tio: 10, tian: 10,
  elva: 11, tolv: 12, tretton: 13, fjorton: 14, femton: 15, sexton: 16, sjutton: 17, arton: 18,
  nitton: 19, tjugo: 20,
};

/**
 * Words ignored around category names: joining words ("vatten och sophantering"), and lead-ins
 * that give the recogniser more to hear — a lone "El" is often heard as nothing at all, while
 * "kategori El" or "välj El" comes through.
 */
const FILLER = new Set([
  'och', 'and', 'the', 'to', 'till', 'som', 'as', 'it', 'det', 'den', 'is', 'är', 'please', 'tack',
  'kategori', 'kategorin', 'underkategori', 'underkategorin', 'välj', 'sätt', 'ta', 'blir',
  'category', 'subcategory', 'set', 'choose', 'pick', 'make',
]);

// ---- tokens ----

/** Lower case, punctuation off the edges, "Lön - Fredrik" and "Restaurang/Café" split into words. */
export function voiceWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[/&\-–—]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean);
}

function phraseWords(phrases: string[]): string[][] {
  return phrases.map(voiceWords).sort((a, b) => b.length - a.length);
}

function eq(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((w, i) => w === b[i]);
}

/** The utterance is exactly one of the phrases. */
function isOneOf(toks: string[], phrases: string[]): boolean {
  return phraseWords(phrases).some((p) => eq(toks, p));
}

/** The utterance starts with one of the phrases; returns the words after it, or null. */
function afterLead(toks: string[], phrases: string[]): string[] | null {
  for (const p of phraseWords(phrases)) {
    if (p.length < toks.length && eq(toks.slice(0, p.length), p)) return toks.slice(p.length);
  }
  return null;
}

/** Removes the first occurrence of any phrase; reports whether one was there. */
function strip(toks: string[], phrases: string[]): { rest: string[]; found: boolean } {
  for (const p of phraseWords(phrases)) {
    for (let i = 0; i + p.length <= toks.length; i++) {
      if (eq(toks.slice(i, i + p.length), p)) {
        return { rest: [...toks.slice(0, i), ...toks.slice(i + p.length)], found: true };
      }
    }
  }
  return { rest: toks, found: false };
}

// ---- numbers ----

/**
 * "300", "299,50", "1 250", "1.250,00", "three" — the recogniser writes numbers however it
 * likes, and a Swedish thousands separator arrives as a space between two tokens.
 */
export function readAmount(words: string[]): number | null {
  const ws = words.filter((w) => !CURRENCY.has(w));
  if (ws.length === 0) return null;
  if (ws.length === 1 && ws[0] in NUMBER_WORDS) return NUMBER_WORDS[ws[0]];
  const joined = ws.join('');
  if (!/^\d[\d.,]*$/.test(joined)) return null;
  let norm = joined;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(norm)) norm = norm.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(norm)) norm = norm.replace(/,/g, '');
  else norm = norm.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(norm)) return null;
  const n = Number(norm);
  return n > 0 ? n : null;
}

function readRowNumber(words: string[]): number | null {
  if (words.length !== 1) return null;
  const w = words[0].replace(/(st|nd|rd|th|:e|:a)$/, '');
  if (/^\d{1,4}$/.test(w)) return Number(w) || null;
  return NUMBER_WORDS[w] ?? null;
}

// ---- categories ----

interface CatHit {
  mainId: string | null;
  subIds: string[];
}

/**
 * Finds every category named in the words. Whole names first, longest first, so "Mat ute"
 * beats "Mat"; then a single word that belongs to exactly one category name ("musik" for
 * "Streaming - Musik"), so a short name still works. Returns null when nothing matched.
 */
export function matchCategories(words: string[], mains: Main[], subs: Sub[]): CatHit | null {
  const cands = [
    ...subs.map((s) => ({ id: s.id, isSub: true, w: voiceWords(s.name).filter((x) => !FILLER.has(x)) })),
    ...mains.map((m) => ({ id: m.id, isSub: false, w: voiceWords(m.name).filter((x) => !FILLER.has(x)) })),
  ]
    .filter((c) => c.w.length > 0)
    // Stable sort: on a tie a sub (listed first) wins over a main of the same name.
    .sort((a, b) => b.w.length - a.w.length || b.w.join('').length - a.w.join('').length);
  // A definite or plural form counts as the name: "elen", "maten", "hemmet" → El, Mat, Hem.
  const nameWords = new Set(cands.flatMap((c) => c.w));
  const toks = words.filter((w) => !FILLER.has(w)).map((w) => baseForm(w, nameWords));
  const used = new Array<boolean>(toks.length).fill(false);

  // Mains and subs with the word position they were heard at, so subs come back in spoken order.
  const mainsHit: { id: string; at: number }[] = [];
  const subsHit: { id: string; at: number }[] = [];
  const take = (c: { id: string; isSub: boolean }, at: number) => {
    const list = c.isSub ? subsHit : mainsHit;
    if (!list.some((h) => h.id === c.id)) list.push({ id: c.id, at });
  };

  // 1. whole names
  for (const c of cands) {
    for (let i = 0; i + c.w.length <= toks.length; i++) {
      if (used.slice(i, i + c.w.length).some(Boolean)) continue;
      if (!eq(toks.slice(i, i + c.w.length), c.w)) continue;
      for (let k = i; k < i + c.w.length; k++) used[k] = true;
      take(c, i);
      break;
    }
  }

  // 2. a leftover word that only one multi-word name contains
  toks.forEach((t, i) => {
    if (used[i] || t.length < 3) return;
    const owners = cands.filter((c) => c.w.length > 1 && c.w.includes(t));
    if (owners.length === 1) {
      used[i] = true;
      take(owners[0], i);
    }
  });

  // 3. nothing exact: a word that sounds like one name ("L", "Ell", "Hel" → El) or is one
  //    letter off a longer one ("tackning" → Tankning). Only when exactly one category fits.
  if (mainsHit.length === 0 && subsHit.length === 0) {
    toks.forEach((t, i) => {
      if (used[i]) return;
      const near = cands.filter((c) => c.w.some((w) => soundsLike(t, w)));
      if (near.length === 1) {
        used[i] = true;
        take(near[0], i);
      }
    });
  }

  if (mainsHit.length === 0 && subsHit.length === 0) return null;
  const byPosition =(a: { at: number }, b: { at: number }) => a.at - b.at;
  return {
    mainId: mainsHit.sort(byPosition)[0]?.id ?? null,
    subIds: subsHit.sort(byPosition).map((h) => h.id),
  };
}

// ---- Swedish word forms ----

/** Definite and plural endings, longest first: "matvarorna", "larmen", "elen", "lånet". */
const ENDINGS = ['erna', 'arna', 'orna', 'na', 'en', 'et', 'n', 't'];

/**
 * The category word a heard word is a form of, or the word itself. "elen" → "el", "maten" →
 * "mat", "hemmet" → "hem" (the doubled consonant before -et goes too), "tankningen" →
 * "tankning". Only ever returns one of the user's own category words, so an ordinary word
 * that merely ends in -en stays as it is.
 */
export function baseForm(word: string, nameWords: ReadonlySet<string>): string {
  if (nameWords.has(word)) return word;
  for (const end of ENDINGS) {
    if (!word.endsWith(end) || word.length - end.length < 2) continue;
    const stem = word.slice(0, -end.length);
    if (nameWords.has(stem)) return stem;
    const single = stem.replace(/(.)\1$/, '$1');
    if (single !== stem && nameWords.has(single)) return single;
  }
  return word;
}

// ---- fuzzy matching ----

/** How a recogniser spells a letter it heard on its own ("L" for "el"). */
const LETTER_NAMES: Record<string, string> = { l: 'el', m: 'em', n: 'en', f: 'ef', s: 'es', r: 'er', x: 'ex' };

/**
 * A rough sound key: a lone letter becomes its name, a silent-ish leading h goes, double
 * letters collapse and a trailing vowel drops — so "L", "Ell", "Elle", "Hel" and "Ella" all
 * key to "el". Accents are kept: å, ä and ö are different sounds in Swedish.
 */
export function soundKey(w: string): string {
  let k = LETTER_NAMES[w] ?? w;
  k = k.replace(/^h(?=[aeiouyåäö])/, '').replace(/ck/g, 'k').replace(/ph/g, 'f').replace(/(.)\1+/g, '$1');
  if (k.length > 2) k = k.replace(/[aeiouyåäö]$/, '');
  return k;
}

/** One substitution, insertion or deletion apart. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** A heard word close enough to a category word to count, when nothing matched exactly. */
function soundsLike(heard: string, word: string): boolean {
  // Same sound, and not much longer or shorter — else "hello" would key to "el" too.
  if (Math.abs(heard.length - word.length) <= 2 && soundKey(heard) === soundKey(word)) return true;
  // Spelling slips only on longer words: two short words one letter apart are just different.
  return heard.length >= 5 && word.length >= 5 && oneEditApart(heard, word);
}

// ---- the parser ----

/**
 * One spoken phrase → one command. `mains`/`subs` are the user's categories; `raw` keeps the
 * original case for a note.
 */
export function parseImportVoice(raw: string, mains: Main[], subs: Sub[]): ImportVoiceCommand {
  const toks = voiceWords(raw);
  if (toks.length === 0) return { kind: 'unknown' };

  // Whole-phrase commands first: they are short and must never be read as a category.
  if (isOneOf(toks, STOP)) return { kind: 'stop' };
  if (isOneOf(toks, SCROLL_DOWN)) return { kind: 'scroll', dir: 1 };
  if (isOneOf(toks, SCROLL_UP)) return { kind: 'scroll', dir: -1 };
  if (isOneOf(toks, UNDO)) return { kind: 'undo' };
  if (isOneOf(toks, YES)) return { kind: 'yes' };
  if (isOneOf(toks, NO)) return { kind: 'no' };
  if (isOneOf(toks, IMPORT)) return { kind: 'import' };
  if (isOneOf(toks, OPEN_CATS)) return { kind: 'openCats' };
  if (isOneOf(toks, SAVE)) return { kind: 'save' };
  if (isOneOf(toks, NEXT)) return { kind: 'next' };
  if (isOneOf(toks, PREV)) return { kind: 'prev' };
  if (isOneOf(toks, FIRST)) return { kind: 'first' };
  if (isOneOf(toks, LAST)) return { kind: 'last' };
  if (isOneOf(toks, CLEAR_NOTE)) return { kind: 'note', text: '' };
  if (isOneOf(toks, SKIP)) return { kind: 'skip' };
  if (isOneOf(toks, SELECT)) return { kind: 'select' };
  if (isOneOf(toks, REMOVE)) return { kind: 'remove' };

  // Note: keep the original wording and case of everything after the lead-in.
  const noteRest = afterLead(toks, NOTE_LEAD);
  if (noteRest) {
    // Skip as many raw words as the lead-in used, then keep the rest exactly as spoken
    // (case, hyphens and all) — "anteckning Juli-räkningen" keeps "Juli-räkningen".
    let leadLeft = toks.length - noteRest.length;
    const rawWords = raw.trim().split(/\s+/);
    let i = 0;
    while (i < rawWords.length && leadLeft > 0) leadLeft -= voiceWords(rawWords[i++]).length;
    return { kind: 'note', text: rawWords.slice(i).join(' ').replace(/^[,.:;\s]+/, '').trim() };
  }

  const splitRest = afterLead(toks, SPLIT_LEAD);
  if (splitRest) {
    const amount = readAmount(splitRest);
    return amount === null ? { kind: 'unknown' } : { kind: 'split', amount };
  }

  const gotoRest = afterLead(toks, GOTO_LEAD);
  if (gotoRest) {
    const row = readRowNumber(gotoRest);
    if (row !== null) return { kind: 'goto', row };
  }
  // A bare number is a row number too ("fem", "12").
  const bare = readRowNumber(toks);
  if (bare !== null) return { kind: 'goto', row: bare };

  const findRest = afterLead(toks, FIND_LEAD);
  if (findRest) {
    const row = readRowNumber(findRest);
    return row !== null ? { kind: 'goto', row } : { kind: 'find', text: findRest.join(' ') };
  }

  // Category, optionally with "also", "remember" and "for all" riding along.
  const alsoRest = afterLead(toks, ALSO_LEAD);
  const add = alsoRest !== null;
  const rem = strip(alsoRest ?? toks, REMEMBER);
  const all = strip(rem.rest, APPLY_ALL);
  if (all.rest.length === 0) {
    if (rem.found && !all.found && !add) return { kind: 'remember' };
    if (all.found && !rem.found && !add) return { kind: 'applyAll' };
    return { kind: 'unknown' };
  }
  const hit = matchCategories(all.rest, mains, subs);
  if (!hit) return { kind: 'unknown' };
  const ownerOf = (subId: string) => subs.find((s) => s.id === subId)?.mainId ?? null;
  const mainId = hit.mainId ?? ownerOf(hit.subIds[0]);
  if (!mainId) return { kind: 'unknown' };
  return { kind: 'category', mainId, mainSaid: hit.mainId !== null, subIds: hit.subIds, add, remember: rem.found, applyAll: all.found };
}
