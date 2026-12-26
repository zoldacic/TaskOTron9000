import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiService } from './api.service';
import { DialogBackService } from './dialog-back.service';
import { TaskStore } from './task.store';

// Back (a swipe on the phone) closes the open dialog rather than leaving the page.
describe('DialogBackService', () => {
  let store: TaskStore;
  const confirm = { title: '', message: '', confirmLabel: '', run: () => undefined };
  const drill = { id: 'm' } as unknown as Parameters<TaskStore['repDrill']['set']>[0];
  const back = async () => {
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }));
    history.back();
    await popped;
    TestBed.tick();
  };
  const page = () => history.state?.page;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ApiService, useValue: {} }] });
    history.pushState({ page: 'before' }, '', '/start');
    history.pushState({ page: 'import' }, '', '/import');
    store = TestBed.inject(TaskStore);
    TestBed.inject(DialogBackService);
    TestBed.tick();
  });

  it('closes the dialog and stays on the page', async () => {
    store.repDrill.set(drill);
    TestBed.tick();
    await back();
    expect(store.repDrill()).toBeNull();
    expect(page()).toBe('import');
    expect(location.pathname).toBe('/import');
  });

  it('closes one dialog at a time, the top one first', async () => {
    store.repDrill.set(drill);
    store.confirm.set(confirm);
    TestBed.tick();
    await back();
    expect(store.confirm()).toBeNull();
    expect(store.repDrill()).not.toBeNull();
    await back();
    expect(store.repDrill()).toBeNull();
    expect(location.pathname).toBe('/import');
  });

  it('adds one entry however many dialogs were opened and closed, and back then leaves at once', async () => {
    const before = history.length;
    for (let i = 0; i < 3; i++) {
      store.repDrill.set(drill);
      TestBed.tick();
      store.repDrill.set(null);
      TestBed.tick();
    }
    expect(history.length).toBe(before + 1);
    await back();
    await vi.waitFor(() => expect(page()).toBe('before'));
    expect(location.pathname).toBe('/start');
  });
});
