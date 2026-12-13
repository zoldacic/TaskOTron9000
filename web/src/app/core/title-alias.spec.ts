import { aliasApplies, aliasSuggestion, findAlias, phoneKey, phonesIn } from './title-alias';

describe('title-alias', () => {
  it('reads phone numbers however they are written', () => {
    expect(phoneKey('46730396076')).toBe('46730396076');
    expect(phoneKey('073-039 60 76')).toBe('46730396076');
    expect(phoneKey('+46 73 039 60 76')).toBe('46730396076');
    expect(phoneKey('0046730396076')).toBe('46730396076');
    expect(phoneKey('ICA 1234567')).toBeNull();
    expect(phoneKey('12345')).toBeNull();
    expect(phoneKey('39179644')).toBeNull(); // a loan number
  });

  it('finds phone numbers inside a title', () => {
    expect(phonesIn('46730396076')).toEqual(['46730396076']);
    expect(phonesIn('SWISH 0730396076 TACK')).toEqual(['46730396076']);
    expect(phonesIn('MAXI ICA STO/26-06-03')).toEqual([]);
  });

  it('matches a phone alias on the number, and a text alias on contained text', () => {
    expect(aliasApplies({ match: '073-039 60 76', name: 'Mamma' }, '46730396076')).toBe(true);
    expect(aliasApplies({ match: '073-039 60 76', name: 'Mamma' }, '46730396077')).toBe(false);
    expect(aliasApplies({ match: 'ok-q8 bank a', name: 'OKQ8 card' }, 'OK-Q8 BANK AB')).toBe(true);
    expect(aliasApplies({ match: 'ok-q8 bank a', name: 'OKQ8 card' }, 'OKQ8')).toBe(false);
  });

  it('prefers the longest matching alias', () => {
    const aliases = [{ match: 'ica', name: 'Food' }, { match: 'maxi ica', name: 'Maxi' }];
    expect(findAlias(aliases, 'MAXI ICA STO/26-06-03')?.name).toBe('Maxi');
    expect(findAlias(aliases, 'ICA NARA')?.name).toBe('Food');
    expect(findAlias(aliases, 'COOP')).toBeNull();
  });

  it('suggests the phone number, or the text without its purchase date', () => {
    expect(aliasSuggestion('46730396076')).toBe('46730396076');
    expect(aliasSuggestion('MAXI ICA STO/26-06-03')).toBe('MAXI ICA STO');
    expect(aliasSuggestion('LÅN 39179644')).toBe('LÅN 39179644');
  });
});
