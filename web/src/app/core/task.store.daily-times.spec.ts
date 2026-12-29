import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { TodoWrite } from '../models';
import { addRepeatTime, nextRepeatAlarm } from './alarm-util';
import { addDays, startOfToday, toISO } from './date-util';

// Daily tasks that come back several times a day: picking the times in the task dialog.
describe('daily times of day', () => {
  const now = new Date(2026, 11, 14, 10, 15); // Mon 14 Dec 2026, 10:15

  it('keeps times tidy: HH:mm, sorted, once each, nonsense ignored', () => {
    expect(addRepeatTime(['14:00'], '8:00')).toEqual(['08:00', '14:00']);
    expect(addRepeatTime(['08:00', '14:00'], '08:00')).toEqual(['08:00', '14:00']);
    expect(addRepeatTime(['08:00'], '25:00')).toEqual(['08:00']);
    expect(addRepeatTime([], '')).toEqual([]);
  });

  it('starts the alarm at the first time still ahead, else tomorrow', () => {
    expect(nextRepeatAlarm(['08:00', '14:00', '20:00'], '2026-12-14', now)).toBe('2026-12-14T14:00');
    expect(nextRepeatAlarm(['08:00'], '2026-12-14', now)).toBe('2026-12-15T08:00');
    expect(nextRepeatAlarm(['08:00'], '2026-12-20', now)).toBe('2026-12-20T08:00');
    expect(nextRepeatAlarm(['08:00', '20:00'], null, now)).toBe('2026-12-14T20:00');
    expect(nextRepeatAlarm(['08:00'], '2026-12-01', now)).toBe('2026-12-15T08:00'); // an old date: from today
    expect(nextRepeatAlarm([], '2026-12-14', now)).toBeNull();
  });

  describe('in the task dialog', () => {
    let store: TaskStore;
    const sent: TodoWrite[] = [];
    const api = {
      createTodo: vi.fn((b: TodoWrite) => { sent.push(b); return of({}); }),
      getTodos: () => of([]),
    };

    beforeEach(() => {
      sent.length = 0;
      TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
      store = TestBed.inject(TaskStore);
      store.openNew();
      store.updateDialog({ title: 'Pills', mainId: 'm', recurrence: 'daily' });
    });

    it('gives a task with no alarm one at its next time, and a date', () => {
      const tomorrow = toISO(addDays(startOfToday(), 1));
      store.updateDialog({ due: tomorrow });
      store.addRepeatTime('20:00');
      store.addRepeatTime('08:00'); // comes first, so the automatic alarm moves to it
      expect(store.taskDialog()).toMatchObject({ repeatTimes: ['08:00', '20:00'], alarmAt: `${tomorrow}T08:00`, due: tomorrow });
      store.removeRepeatTime('20:00');
      expect(store.taskDialog()?.repeatTimes).toEqual(['08:00']);
    });

    it('dates the task by its automatic alarm', () => {
      store.updateDialog({ due: '2026-01-01' }); // long gone: the alarm starts from today
      store.addRepeatTime('00:00');
      const alarm = store.taskDialog()!.alarmAt!;
      expect(store.taskDialog()?.due).toBe(alarm.slice(0, 10));
      expect(alarm.slice(0, 10)).toBe(toISO(addDays(startOfToday(), 1)));
    });

    it('keeps an alarm already set', () => {
      store.updateDialog({ due: '2030-01-01', alarmAt: '2030-01-01T07:30' });
      store.addRepeatTime('09:00');
      expect(store.taskDialog()?.alarmAt).toBe('2030-01-01T07:30');
    });

    it('saves a task only once it has a do-it date', async () => {
      await store.saveTask();
      expect(sent).toEqual([]);
      expect(store.taskDialog()).not.toBeNull();
      store.updateDialog({ due: '2030-01-01' });
      await store.saveTask();
      expect(sent[0]).toMatchObject({ due: '2030-01-01' });
    });

    it('sends the times only for a daily task', async () => {
      store.addRepeatTime('08:00');
      await store.saveTask();
      expect(sent[0]).toMatchObject({ recurrence: 'daily', repeatTimes: ['08:00'] });

      store.openNew();
      store.updateDialog({ title: 'Bill', mainId: 'm', due: '2030-01-01', recurrence: 'daily', repeatTimes: ['08:00'] });
      store.updateDialog({ recurrence: 'weekly' });
      await store.saveTask();
      expect(sent[1]).toMatchObject({ recurrence: 'weekly', repeatTimes: [] });
    });

    it('labels the row with its times', () => {
      expect(store.repeatLabel({ recurrence: 'daily', repeatTimes: ['08:00', '20:00'] })).toBe('Daily 08:00 · 20:00');
      expect(store.repeatLabel({ recurrence: 'daily', repeatTimes: [] })).toBe('Daily');
      expect(store.repeatLabel({ recurrence: 'weekly' })).toBe('Weekly');
    });
  });
});
