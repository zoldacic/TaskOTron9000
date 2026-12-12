import { matchCategories, parseImportVoice, readAmount, voiceWords } from './import-voice';
import { Main, Sub } from '../models';

// Shaped like the real (Swedish) category tree, awkward names included.
const mains: Main[] = [
  { id: 'fordon', name: 'Fordon' },
  { id: 'hem', name: 'Hem' },
  { id: 'inkomst', name: 'Inkomst' },
  { id: 'mat', name: 'Mat' },
  { id: 'noje', name: 'Nöje' },
];
const subs: Sub[] = [
  { id: 'tankning', mainId: 'fordon', name: 'Tankning', taskCount: 0 },
  { id: 'parkering', mainId: 'fordon', name: 'Parkeringsavgifter', taskCount: 0 },
  { id: 'el', mainId: 'hem', name: 'El', taskCount: 0 },
  { id: 'larm', mainId: 'hem', name: 'Larm', taskCount: 0 },
  { id: 'vatten', mainId: 'hem', name: 'Vatten & Sophantering', taskCount: 0 },
  { id: 'lonf', mainId: 'inkomst', name: 'Lön - Fredrik', taskCount: 0 },
  { id: 'matvaror', mainId: 'mat', name: 'Matvaror', taskCount: 0 },
  { id: 'resto', mainId: 'mat', name: 'Restaurang/Café', taskCount: 0 },
  { id: 'musik', mainId: 'noje', name: 'Streaming - Musik', taskCount: 0 },
  { id: 'tv', mainId: 'noje', name: 'Streaming - TV', taskCount: 0 },
];

const p = (s: string) => parseImportVoice(s, mains, subs);

describe('import-voice', () => {
  describe('categories', () => {
    it('sets a subcategory and takes its main from it', () => {
      expect(p('Tankning')).toEqual({
        kind: 'category', mainId: 'fordon', mainSaid: false, subIds: ['tankning'], add: false, remember: false, applyAll: false,
      });
    });

    it('takes a main on its own', () => {
      expect(p('fordon')).toMatchObject({ kind: 'category', mainId: 'fordon', mainSaid: true, subIds: [] });
      expect(p('hem el')).toMatchObject({ mainSaid: true });
      expect(p('el')).toMatchObject({ mainId: 'hem', mainSaid: false });
    });

    it('prefers a spoken main over the owner of the sub', () => {
      expect(p('hem el')).toMatchObject({ mainId: 'hem', subIds: ['el'] });
      expect(p('fordon larm')).toMatchObject({ mainId: 'fordon', subIds: ['larm'] });
    });

    it('collects several subcategories', () => {
      expect(p('el och larm')).toMatchObject({ mainId: 'hem', subIds: ['el', 'larm'] });
    });

    it('matches names with punctuation and joining words', () => {
      expect(p('vatten och sophantering')).toMatchObject({ subIds: ['vatten'] });
      expect(p('lön fredrik')).toMatchObject({ mainId: 'inkomst', subIds: ['lonf'] });
      expect(p('restaurang café')).toMatchObject({ subIds: ['resto'] });
    });

    it('accepts one distinctive word of a longer name, but not a shared one', () => {
      expect(p('musik')).toMatchObject({ mainId: 'noje', subIds: ['musik'] });
      expect(p('fredrik')).toMatchObject({ subIds: ['lonf'] });
      // "streaming" belongs to two names, so it decides nothing.
      expect(p('streaming').kind).toBe('unknown');
    });

    it('never matches inside a longer word', () => {
      // "mat" must not hit "matvaror", and "matvaror" must not count as "mat".
      expect(p('matvaror')).toMatchObject({ mainId: 'mat', subIds: ['matvaror'] });
      expect(p('elräkning').kind).toBe('unknown');
    });

    it('adds instead of replacing after "also" / "också"', () => {
      expect(p('också larm')).toMatchObject({ kind: 'category', subIds: ['larm'], add: true });
      expect(p('also el')).toMatchObject({ add: true, subIds: ['el'] });
    });

    it('carries "remember" and "for all" along with a category', () => {
      expect(p('tankning kom ihåg')).toMatchObject({ subIds: ['tankning'], remember: true, applyAll: false });
      expect(p('matvaror för alla')).toMatchObject({ subIds: ['matvaror'], applyAll: true });
      expect(p('larm remember for all')).toMatchObject({ remember: true, applyAll: true });
    });

    it('treats "remember" or "for all" on their own as row commands', () => {
      expect(p('kom ihåg')).toEqual({ kind: 'remember' });
      expect(p('remember this')).toEqual({ kind: 'remember' });
      expect(p('alla likadana')).toEqual({ kind: 'applyAll' });
      expect(p('apply to all')).toEqual({ kind: 'applyAll' });
    });

    it('gives up on words that are no category', () => {
      expect(p('banana').kind).toBe('unknown');
      expect(p('också').kind).toBe('unknown');
    });
  });

  describe('moving', () => {
    it('steps between rows in either language', () => {
      expect(p('next')).toEqual({ kind: 'next' });
      expect(p('Nästa.')).toEqual({ kind: 'next' });
      expect(p('tillbaka')).toEqual({ kind: 'prev' });
      expect(p('previous row')).toEqual({ kind: 'prev' });
      expect(p('första')).toEqual({ kind: 'first' });
      expect(p('last row')).toEqual({ kind: 'last' });
    });

    it('jumps to a row number, digits or words', () => {
      expect(p('rad 5')).toEqual({ kind: 'goto', row: 5 });
      expect(p('row twelve')).toEqual({ kind: 'goto', row: 12 });
      expect(p('gå till rad tre')).toEqual({ kind: 'goto', row: 3 });
      expect(p('go to 7')).toEqual({ kind: 'goto', row: 7 });
      expect(p('8')).toEqual({ kind: 'goto', row: 8 });
    });

    it('finds a row by its title', () => {
      expect(p('gå till Shell')).toEqual({ kind: 'find', text: 'shell' });
      expect(p('find city power')).toEqual({ kind: 'find', text: 'city power' });
    });
  });

  describe('row actions', () => {
    it('selects, skips and removes', () => {
      expect(p('markera')).toEqual({ kind: 'select' });
      expect(p('select')).toEqual({ kind: 'select' });
      expect(p('hoppa över')).toEqual({ kind: 'skip' });
      expect(p('skip')).toEqual({ kind: 'skip' });
      expect(p('ta bort')).toEqual({ kind: 'remove' });
      expect(p('delete it')).toEqual({ kind: 'remove' });
    });

    it('splits off an amount, however the recogniser wrote it', () => {
      expect(p('dela 300 kronor')).toEqual({ kind: 'split', amount: 300 });
      expect(p('split 299,50')).toEqual({ kind: 'split', amount: 299.5 });
      expect(p('dela 1 250 kr')).toEqual({ kind: 'split', amount: 1250 });
      expect(p('split off 12.75')).toEqual({ kind: 'split', amount: 12.75 });
      expect(p('dela ingenting').kind).toBe('unknown');
    });

    it('keeps the wording of a note and clears one', () => {
      expect(p('anteckning Julklapp till Anna')).toEqual({ kind: 'note', text: 'Julklapp till Anna' });
      expect(p('note: paid back by Erik')).toEqual({ kind: 'note', text: 'paid back by Erik' });
      expect(p('anteckning Juli-räkningen, betald')).toEqual({ kind: 'note', text: 'Juli-räkningen, betald' });
      expect(p('ta bort anteckningen')).toEqual({ kind: 'note', text: '' });
    });

    it('understands undo, import and the confirmation', () => {
      expect(p('ångra')).toEqual({ kind: 'undo' });
      expect(p('importera')).toEqual({ kind: 'import' });
      expect(p('import selected')).toEqual({ kind: 'import' });
      expect(p('ja')).toEqual({ kind: 'yes' });
      expect(p('Yes!')).toEqual({ kind: 'yes' });
      expect(p('nej')).toEqual({ kind: 'no' });
      expect(p('avbryt')).toEqual({ kind: 'no' });
      expect(p('sluta lyssna')).toEqual({ kind: 'stop' });
    });

    it('opens and saves the category dialog', () => {
      expect(p('redigera kategorier')).toEqual({ kind: 'openCats' });
      expect(p('Kategorier')).toEqual({ kind: 'openCats' });
      expect(p('edit categories')).toEqual({ kind: 'openCats' });
      // One word is enough, however the recogniser punctuates it.
      expect(p('categories')).toEqual({ kind: 'openCats' });
      expect(p('Categories.')).toEqual({ kind: 'openCats' });
      expect(p('kategorier!')).toEqual({ kind: 'openCats' });
      expect(p('spara')).toEqual({ kind: 'save' });
      expect(p('klar')).toEqual({ kind: 'save' });
      expect(p('done')).toEqual({ kind: 'save' });
    });

    it('does not read "ta bort" inside a note-clearing phrase as remove', () => {
      expect(p('ta bort anteckning').kind).toBe('note');
    });
  });

  it('accepts a lead-in word around a short name, so there is more to hear', () => {
    for (const s of ['kategori El', 'välj el', 'sätt El', 'El tack', 'underkategori el', 'category el', 'pick el']) {
      expect(p(s)).toMatchObject({ kind: 'category', mainId: 'hem', subIds: ['el'] });
    }
    expect(p('kategori L')).toMatchObject({ subIds: ['el'] }); // and still forgiving
    // On their own those words keep their own meaning.
    expect(p('välj')).toEqual({ kind: 'select' });
    expect(p('kategorier')).toEqual({ kind: 'openCats' });
  });

  describe('Swedish definite and plural forms', () => {
    it('match the category they are a form of', () => {
      expect(p('elen')).toMatchObject({ mainId: 'hem', subIds: ['el'] });
      expect(p('maten')).toMatchObject({ mainId: 'mat', subIds: [] });
      expect(p('hemmet')).toMatchObject({ mainId: 'hem', subIds: [] });
      expect(p('larmet')).toMatchObject({ subIds: ['larm'] });
      expect(p('tankningen')).toMatchObject({ subIds: ['tankning'] });
      expect(p('matvarorna')).toMatchObject({ subIds: ['matvaror'] });
    });

    it('work together with other words and lead-ins', () => {
      expect(p('hemmet elen')).toMatchObject({ mainId: 'hem', subIds: ['el'] });
      expect(p('kategori maten')).toMatchObject({ mainId: 'mat' });
      expect(p('också larmet')).toMatchObject({ subIds: ['larm'], add: true });
    });

    it('leave ordinary words that just end the same way alone', () => {
      expect(p('kaffet').kind).toBe('unknown');
      expect(p('helen').kind).toBe('unknown'); // not "hel" + -en: no category "hel"
    });
  });

  describe('misheard names', () => {
    it('catches a short name the recogniser spelled as it sounds', () => {
      // Swedish "El" alone tends to come back as a letter or a near word.
      for (const heard of ['L', 'l.', 'Ell', 'Elle', 'Hel', 'Ella']) {
        expect(p(heard)).toMatchObject({ kind: 'category', mainId: 'hem', subIds: ['el'] });
      }
    });

    it('forgives one wrong letter in a longer name', () => {
      expect(p('tackning')).toMatchObject({ subIds: ['tankning'] });
      expect(p('matvaro')).toMatchObject({ subIds: ['matvaror'] });
    });

    it('stays strict when an exact name was heard, or when more than one name fits', () => {
      expect(p('larm')).toMatchObject({ subIds: ['larm'] });
      expect(p('karm').kind).toBe('unknown'); // short: one letter off is a different word
      expect(p('banan').kind).toBe('unknown');
      expect(p('hello').kind).toBe('unknown'); // sounds a bit like "el", but far too long
    });
  });

  it('stops listening, however it is said', () => {
    for (const s of ['stop listening', 'Sluta lyssna.', 'stäng av', 'stoppa', 'pausa', 'stop']) {
      expect(p(s)).toEqual({ kind: 'stop' });
    }
  });

  it('scrolls without moving the highlight', () => {
    expect(p('scrolla ner')).toEqual({ kind: 'scroll', dir: 1 });
    expect(p('Skrolla ned')).toEqual({ kind: 'scroll', dir: 1 });
    expect(p('rulla upp')).toEqual({ kind: 'scroll', dir: -1 });
    expect(p('scroll up')).toEqual({ kind: 'scroll', dir: -1 });
    // Plain up/down still move the highlight.
    expect(p('ner')).toEqual({ kind: 'next' });
    expect(p('upp')).toEqual({ kind: 'prev' });
  });

  it('returns unknown for silence', () => {
    expect(p('').kind).toBe('unknown');
    expect(p('  ...  ').kind).toBe('unknown');
  });

  describe('helpers', () => {
    it('splits names into comparable words', () => {
      expect(voiceWords('Lön - Fredrik')).toEqual(['lön', 'fredrik']);
      expect(voiceWords('Restaurang/Café')).toEqual(['restaurang', 'café']);
      expect(voiceWords('“Tankning.”')).toEqual(['tankning']);
    });

    it('reads amounts in Swedish and English notation', () => {
      expect(readAmount(['1.250,00'])).toBe(1250);
      expect(readAmount(['1,250.00'])).toBe(1250);
      expect(readAmount(['45', 'kr'])).toBe(45);
      expect(readAmount(['fem'])).toBe(5);
      expect(readAmount(['0'])).toBeNull();
    });

    it('reports nothing when no category is named', () => {
      expect(matchCategories(['hello'], mains, subs)).toBeNull();
    });
  });
});
