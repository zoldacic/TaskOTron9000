// Today's times of day for a task that comes back several times a day, shown on its row so each
// one can be ticked off right there. Mirrors the server's occurrences (RecurrenceInstances): a
// time is done when the series holds a finished task with its alarm at that time.

import { Todo } from '../models';
import { toISO } from './date-util';

export interface TodaySlot {
  time: string;     // HH:mm
  done: boolean;
  current: boolean; // the open task is this one
  later: boolean;   // after the open task: it can't be ticked off yet
}

/** The open task's occurrence as yyyy-MM-ddTHH:mm: its alarm, else its day at its first time. */
function currentAt(t: Todo, times: readonly string[]): string {
  return t.alarmAt ?? `${t.due}T${times[0]}`;
}

/**
 * Per open several-times-a-day task: today's times, earliest first. A task only gets them when
 * its series has begun by today and its open occurrence is not before today (an overdue one is
 * ticked off with its own checkbox first).
 */
export function todaySlots(all: readonly Todo[], now: Date = new Date()): Map<number, TodaySlot[]> {
  const today = toISO(now);
  const start = new Map<number, string>();
  const doneAt = new Set<string>();
  for (const t of all) {
    const s = t.seriesId ?? t.id;
    if (t.due && t.dateKind !== 'transaction' && (!start.has(s) || t.due < start.get(s)!)) start.set(s, t.due);
    if (t.done && t.alarmAt) doneAt.add(`${s}|${t.alarmAt}`);
  }
  const out = new Map<number, TodaySlot[]>();
  for (const t of all) {
    const times = t.recurrence === 'daily' ? (t.repeatTimes ?? []) : [];
    if (t.done || !t.due || t.dateKind === 'transaction' || !times.length) continue;
    const s = t.seriesId ?? t.id;
    const cur = currentAt(t, times);
    if ((start.get(s) ?? t.due) > today || cur.slice(0, 10) < today) continue;
    out.set(t.id, [...times].sort().map((time) => {
      const at = `${today}T${time}`;
      return { time, done: doneAt.has(`${s}|${at}`), current: at === cur, later: at > cur };
    }));
  }
  return out;
}
