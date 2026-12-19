import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Instance, Instances, Todo } from '../models';
import { addDays, pastDayLabel, startOfToday, toISO } from './date-util';

// Ticking off the occurrences of a repeating task one by one in its dialog, also afterwards.
describe('repeating task occurrences', () => {
  const today = toISO(startOfToday());
  const yesterday = toISO(addDays(startOfToday(), -1));
  const pills = (id: number, done = false): Todo => ({
    id, title: 'Pills', done, due: today, amount: null, dateKind: 'due', mainId: 'm', catIds: [],
    bankAccountId: null, note: null, doneAt: null, recurrence: 'daily', repeatTimes: ['08:00', '20:00'], seriesId: 1,
  });
  const inst = (due: string, time: string, done: boolean, current = false, todoId: number | null = null): Instance =>
    ({ due, time, done, current, todoId });

  let store: TaskStore;
  let todos: Todo[];
  let answer: Instances;
  const api = {
    getTodos: () => of(todos),
    getInstances: vi.fn(() => of(answer)),
    setInstance: vi.fn((_id: number, _b: unknown) => of(answer)),
  };

  beforeEach(async () => {
    todos = [pills(1)];
    answer = { currentId: 1, instances: [inst(today, '08:00', false, true, 1), inst(yesterday, '20:00', true, false, 9), inst(yesterday, '08:00', false)] };
    api.setInstance.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    store = TestBed.inject(TaskStore);
    await store.refreshTodos();
  });

  it('loads them when a repeating task opens, grouped by day', async () => {
    store.openEdit(1);
    await vi.waitFor(() => expect(store.instances()).not.toBeNull());
    expect(store.instanceDays().map((d) => [d.label, d.items.map((i) => i.time)])).toEqual([
      ['Today', ['08:00']],
      ['Yesterday', ['08:00', '20:00']],
    ]);
  });

  it('ticks an earlier one off and shows the new state', async () => {
    store.openEdit(1);
    await vi.waitFor(() => expect(store.instances()).not.toBeNull());
    answer = { ...answer, instances: answer.instances.map((i) => (i.time === '08:00' && i.due === yesterday ? { ...i, done: true } : i)) };
    await store.toggleInstance(inst(yesterday, '08:00', false));
    expect(api.setInstance).toHaveBeenCalledWith(1, { due: yesterday, time: '08:00', done: true });
    expect(store.instanceDays()[1].items.every((i) => i.done)).toBe(true);
    expect(store.taskDialog()?.id).toBe(1);
  });

  it('moves on to the next one after ticking off the open one', async () => {
    store.openEdit(1);
    await vi.waitFor(() => expect(store.instances()).not.toBeNull());
    todos = [pills(1, true), pills(2)];
    answer = { currentId: 2, instances: [] };
    await store.toggleInstance(inst(today, '08:00', false, true, 1));
    expect(store.taskDialog()?.id).toBe(2);
  });

  it('keeps a several-times-a-day task in today while today has its times, and ticks one off from the row', async () => {
    const tomorrow = toISO(addDays(startOfToday(), 1));
    todos = [{ ...pills(1), due: tomorrow, alarmAt: tomorrow + 'T08:00' }, { ...pills(5, true), alarmAt: today + 'T08:00' }];
    await store.refreshTodos();
    expect(store.dueTodayTodos().map((t) => t.id)).toEqual([1]);
    expect(store.comingTodos()).toEqual([]);
    const slots = store.todaySlots().get(1)!;
    expect(slots.map((s) => [s.time, s.done])).toEqual([['08:00', true], ['20:00', false]]);
    await store.toggleSlot(1, slots[1]);
    expect(api.setInstance).toHaveBeenCalledWith(1, { due: today, time: '20:00', done: true });
  });

  it('says so when it could not be saved', async () => {
    store.openEdit(1);
    api.setInstance.mockReturnValueOnce(throwError(() => new Error('down')));
    const notify = vi.spyOn(store, 'notify');
    await store.toggleInstance(inst(yesterday, '08:00', false));
    expect(notify).toHaveBeenCalledWith('Could not save that occurrence.');
  });

  it('does not load anything for a task that does not repeat', () => {
    todos = [{ ...pills(1), recurrence: 'none', seriesId: null }];
    api.getInstances.mockClear();
    return store.refreshTodos().then(() => {
      store.openEdit(1);
      expect(api.getInstances).not.toHaveBeenCalled();
    });
  });

  it('labels past days', () => {
    expect(pastDayLabel(today, 'en')).toBe('Today');
    expect(pastDayLabel(yesterday, 'sv')).toBe('Igår');
    expect(pastDayLabel(toISO(addDays(startOfToday(), -3)), 'en')).toMatch(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/);
  });
});
