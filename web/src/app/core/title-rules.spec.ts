import { bestRule, parseRuleAmount, ruleApplies, ruleKey, sameAmount } from './title-rules';
import { TitleDefault } from '../models';

const rule = (normalizedTitle: string, mainId: string, amount: number | null = null): TitleDefault =>
  ({ normalizedTitle, mainId, catIds: [], amount });

describe('title rules', () => {
  const rules = [rule('premie förs.', 'insurance'), rule('premie förs.', 'savings', -2500), rule('ica', 'food')];

  it('limits a rule with an amount to exactly that amount', () => {
    expect(ruleApplies(rules[1], 'PREMIE FÖRS.', -2500)).toBe(true);
    expect(ruleApplies(rules[1], 'PREMIE FÖRS.', -2500.004)).toBe(true); // same to the cent
    expect(ruleApplies(rules[1], 'PREMIE FÖRS.', -109)).toBe(false);
    expect(ruleApplies(rules[1], 'PREMIE FÖRS.', null)).toBe(false);
    expect(ruleApplies(rules[0], 'PREMIE FÖRS.', -109)).toBe(true);
  });

  it('prefers the rule for this amount over the same text for any amount', () => {
    expect(bestRule(rules, 'PREMIE FÖRS.', -2500)?.mainId).toBe('savings');
    expect(bestRule(rules, 'PREMIE FÖRS.', -162)?.mainId).toBe('insurance');
    expect(bestRule(rules, 'MAXI ICA STO', -1)?.mainId).toBe('food');
    expect(bestRule(rules, 'NETFLIX', -1)).toBeNull();
  });

  it('keys rules by text and amount', () => {
    expect(ruleKey(rules[0])).not.toBe(ruleKey(rules[1]));
    expect(ruleKey({ normalizedTitle: 'x', amount: -2500 })).toBe(ruleKey({ normalizedTitle: 'x', amount: -2500.0 }));
  });

  it('reads amounts typed the Swedish or English way', () => {
    expect(parseRuleAmount('')).toBeNull();
    expect(parseRuleAmount('-2 500,00')).toBe(-2500);
    expect(parseRuleAmount('−109,5')).toBe(-109.5);
    expect(parseRuleAmount('162.00')).toBe(162);
    expect(parseRuleAmount('abc')).toBeNaN();
    expect(sameAmount(null, undefined)).toBe(true);
  });
});
