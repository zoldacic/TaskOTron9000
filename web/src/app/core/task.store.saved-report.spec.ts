import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { ReportSettings, SavedReport } from '../models';

// A saved report keeps its settings; the figures always come from the current tasks.
describe('TaskStore saved reports', () => {
  let store: TaskStore;
  let asked: unknown[][];
  let written: ReportSettings | null;
  let refuse: boolean;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 15, 12));
    asked = [];
    written = null;
    refuse = false;
    const answer = (id: string, name: string, settings: ReportSettings) => {
      if (refuse) return throwError(() => new Error('409'));
      written = settings;
      return of({ id, name, settings });
    };
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        getReport: (...a: unknown[]) => { asked.push(a); return of(null); },
        addSavedReport: (name: string, s: ReportSettings) => answer('r1', name, s),
        updateSavedReport: answer,
        deleteSavedReport: () => of(undefined),
        getSavedReports: () => of([]),
      } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'car', name: 'Car' }]);
    store.subs.set([
      { id: 'park', mainId: 'car', name: 'Parking', taskCount: 0 },
      { id: 'fuel', mainId: 'car', name: 'Fuel', taskCount: 0 },
    ]);
  });
  afterEach(() => vi.useRealTimers());

  const save = async (name: string) => {
    store.openSaveReport();
    store.saveReportName.set(name);
    await store.confirmSaveReport();
  };
  const saved = (settings: Partial<ReportSettings>): SavedReport => ({ id: 'r1', name: 'Car', settings: {
    period: 'year', from: null, to: null, categories: null, groupBy: 'main', chart: 'bars', catChart: 'bars', ...settings,
  } });

  it('saves a quick range by name and works its dates out again when opened', async () => {
    store.quickRange('month');
    store.repNone();
    store.repToggle('fuel');
    store.setRepMode('sub');
    store.setRepChart('line');
    store.setRepCatChart('donut');
    await save(' Fuel ');
    expect(written).toEqual({
      period: 'month', from: null, to: null, categories: ['fuel'], groupBy: 'sub', chart: 'line', catChart: 'donut',
    });
    expect(store.saveReportName()).toBeNull();
    expect(store.repSaved()?.name).toBe('Fuel');

    store.repAll();
    store.setRepMode('main');
    store.setRepChart('bars');
    vi.setSystemTime(new Date(2026, 7, 2, 12));
    store.openSavedReport('r1');
    expect(asked.at(-1)).toEqual(['2026-08-01', '2026-08-31', ['fuel'], 'sub']);
    expect(store.repChart()).toBe('line');
    expect(store.repSavedChanged()).toBe(false);
  });

  it('keeps dates picked by hand', async () => {
    store.setRange('2026-01-05', '2026-02-06');
    await save('Winter');
    expect(written).toMatchObject({ period: 'custom', from: '2026-01-05', to: '2026-02-06' });
    store.quickRange('year');
    store.openSavedReport('r1');
    expect(asked.at(-1)?.slice(0, 2)).toEqual(['2026-01-05', '2026-02-06']);
  });

  it('notices changes to the open report and can save them', async () => {
    store.savedReports.set([saved({})]);
    store.openSavedReport('r1');
    store.repToggle('fuel');
    expect(store.repSavedChanged()).toBe(true);
    store.repToggle('fuel'); // back to everything, now ticked by hand
    expect(store.repSavedChanged()).toBe(false);
    store.repToggle('fuel');
    await store.updateSavedReport();
    expect(written?.categories).toEqual(['__none__', 'park']);
    expect(store.repSavedChanged()).toBe(false);
  });

  it('leaves out a sub deleted since', () => {
    store.savedReports.set([saved({ categories: ['fuel', 'gone'] })]);
    store.openSavedReport('r1');
    expect(store.repSel()).toEqual(['fuel']);
    expect(store.repSavedChanged()).toBe(false);
  });

  it('keeps the dialog open with a message when saving fails', async () => {
    refuse = true;
    await save('Car');
    expect(store.saveReportName()).toBe('Car');
    expect(store.repSaveError()).toContain('Car');
    expect(store.savedReports()).toEqual([]);
  });

  it('forgets a deleted report but leaves the view as it is', async () => {
    store.savedReports.set([saved({})]);
    store.openSavedReport('r1');
    store.askRemoveSavedReport('r1');
    await store.confirm()!.run();
    expect(store.savedReports()).toEqual([]);
    expect(store.repSavedId()).toBeNull();
    expect(store.repPeriod()).toBe('year');
  });
});
