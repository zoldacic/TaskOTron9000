// Task alarms: local wall-clock times written yyyy-MM-ddTHH:mm, the way the server stores them
// (the server runs in the user's own time zone) and the way <input type="time"> splits them.

import { Lang } from './i18n/types';
import { dueLabel, toISO } from './date-util';

const pad = (n: number) => String(n).padStart(2, '0');

/** A Date as an alarm string, to the minute. */
export function toAlarm(d: Date): string {
  return `${toISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** An alarm string as a local Date. */
export function parseAlarm(a: string): Date {
  const [date, time] = a.split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = (time ?? '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, h, min);
}

export const alarmDate = (a: string) => a.slice(0, 10);
export const alarmTime = (a: string) => a.slice(11, 16);

/** The alarm moved to another day, same time. */
export function withDate(a: string, iso: string): string {
  return `${iso}T${alarmTime(a)}`;
}

/** The alarm at another time, same day. A blank or malformed time leaves it as it was. */
export function withTime(a: string, hhmm: string): string {
  return /^\d{2}:\d{2}$/.test(hhmm) ? `${alarmDate(a)}T${hhmm}` : a;
}

/** A time of day added to a daily task's times: HH:mm, sorted, no repeats. A malformed one is ignored. */
export function addRepeatTime(times: readonly string[], hhmm: string): string[] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return [...times];
  const t = `${pad(+m[1])}:${m[2]}`;
  return [...new Set([...times, t])].sort();
}

/**
 * Where a several-times-a-day task's alarm starts: the first of its times still ahead on its day
 * (today if it has none, or if that day is gone), else the first time the next day.
 */
export function nextRepeatAlarm(times: readonly string[], due: string | null, now: Date = new Date()): string | null {
  if (!times.length) return null;
  const today = toISO(now);
  const day = due && due > today ? due : today;
  const sorted = [...times].sort();
  for (const t of sorted) if (!isPast(`${day}T${t}`, now)) return `${day}T${t}`;
  const next = parseAlarm(`${day}T00:00`);
  next.setDate(next.getDate() + 1);
  return `${toISO(next)}T${sorted[0]}`;
}

/** True when the alarm's minute has already come (so it would never ring). */
export function isPast(a: string, now: Date = new Date()): boolean {
  return parseAlarm(a).getTime() <= now.getTime();
}

/** The next whole hour from now (at least 30 minutes away). */
function nextHour(now: Date): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1);
  return d.getTime() - now.getTime() < 30 * 60000 ? new Date(d.getTime() + 3600000) : d;
}

/** Where a new alarm starts: 09:00 on the task's date if that is still ahead, else the next whole hour. */
export function defaultAlarm(due: string | null, now: Date = new Date()): string {
  if (due) {
    const at = `${due}T09:00`;
    if (!isPast(at, now)) return at;
  }
  return toAlarm(nextHour(now));
}

export type AlarmPresetKey = 'alarm.preset.hour' | 'alarm.preset.evening' | 'alarm.preset.tomorrow';

/** Quick picks: in an hour, this evening at 20:00 (while that is still ahead), tomorrow at 09:00. */
export function alarmPresets(now: Date = new Date()): { key: AlarmPresetKey; at: string }[] {
  const out: { key: AlarmPresetKey; at: string }[] = [
    { key: 'alarm.preset.hour', at: toAlarm(new Date(now.getTime() + 3600000)) },
  ];
  const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20, 0);
  if (evening.getTime() - now.getTime() >= 30 * 60000) out.push({ key: 'alarm.preset.evening', at: toAlarm(evening) });
  out.push({ key: 'alarm.preset.tomorrow', at: toAlarm(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0)) });
  return out;
}

/** "Today 08:30", "Tomorrow 09:00", "Friday 20:00", "Dec 24 07:00". */
export function alarmLabel(a: string, lang: Lang = 'en'): string {
  return `${dueLabel(alarmDate(a), lang)} ${alarmTime(a)}`;
}
