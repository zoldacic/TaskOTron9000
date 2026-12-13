import { groupImportRows, groupTitle } from './import-groups';
import { ImportRow } from '../models';

const row = (key: number, title: string, amount: number | null, mainId: string | null = 'mat', catIds: string[] = []): ImportRow =>
  ({ key, title, date: '2026-01-02', amount, ok: true, catIds, mainId, note: '' });

describe('groupTitle', () => {
  it('drops the card purchase date and extra spaces', () => {
    expect(groupTitle('APOTEKET AVI/26-01-06')).toBe('APOTEKET AVI');
    expect(groupTitle('ICA  KVANTUM ')).toBe('ICA KVANTUM');
    expect(groupTitle('PREMIE FÖRS.')).toBe('PREMIE FÖRS.');
  });
});

describe('groupImportRows', () => {
  it('groups by text, biggest group first, with a total', () => {
    const groups = groupImportRows([
      row(1, 'SHELL', -300), row(2, 'ICA/26-01-02', -100), row(3, 'ica/26-01-09', -50.5), row(4, 'ICA', null),
    ]);
    expect(groups.map((g) => [g.title, g.rows.length, g.total])).toEqual([['ICA', 3, -150.5], ['SHELL', 1, -300]]);
  });

  it('shows the shared category, or mixed when rows differ', () => {
    const [same] = groupImportRows([row(1, 'A', -1, 'mat', ['x', 'y']), row(2, 'A', -1, 'mat', ['y', 'x'])]);
    expect(same).toMatchObject({ mixed: false, mainId: 'mat', catIds: ['x', 'y'] });
    const [mixed] = groupImportRows([row(1, 'A', -1, 'mat'), row(2, 'A', -1, 'hem')]);
    expect(mixed).toMatchObject({ mixed: true, mainId: null, catIds: [] });
  });
});
