import { Todo } from '../models';
import { todaySlots } from './today-slots';

describe('todaySlots', () => {
  const now = new Date(2026, 11, 19, 13, 0);
  const task = (over: Partial<Todo>): Todo => ({
    id: 1, title: 'Pills', done: false, due: '2026-12-19', amount: null, dateKind: 'due', mainId: 'm', catIds: [],
    bankAccountId: null, note: null, doneAt: null, recurrence: 'daily', repeatTimes: ['18:00', '08:00', '12:00'],
    alarmAt: '2026-12-19T12:00', seriesId: 1, ...over,
  });

  it('lists today in order, with the open one and what comes after it', () => {
    const done = task({ id: 2, done: true, alarmAt: '2026-12-19T08:00' });
    expect(todaySlots([task({}), done], now).get(1)).toEqual([
      { time: '08:00', done: true, current: false, later: false },
      { time: '12:00', done: false, current: true, later: false },
      { time: '18:00', done: false, current: false, later: true },
    ]);
  });

  it('keeps them when the open one is already tomorrow', () => {
    const open = task({ due: '2026-12-20', alarmAt: '2026-12-20T08:00' });
    const done = task({ id: 2, done: true, alarmAt: '2026-12-19T18:00' });
    const slots = todaySlots([open, done], now).get(1)!;
    expect(slots.map((s) => [s.time, s.done, s.later])).toEqual([['08:00', false, false], ['12:00', false, false], ['18:00', true, false]]);
  });

  it('has none before the series began, when overdue, or without times', () => {
    expect(todaySlots([task({ due: '2026-12-20', alarmAt: '2026-12-20T08:00' })], now).size).toBe(0);
    expect(todaySlots([task({ due: '2026-12-18', alarmAt: '2026-12-18T18:00' })], now).size).toBe(0);
    expect(todaySlots([task({ repeatTimes: [] })], now).size).toBe(0);
    expect(todaySlots([task({ recurrence: 'weekly' })], now).size).toBe(0);
  });
});
