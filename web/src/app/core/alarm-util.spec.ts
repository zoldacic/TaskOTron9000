import { alarmLabel, alarmPresets, defaultAlarm, isPast, parseAlarm, toAlarm, withDate, withTime } from './alarm-util';
import { addDays, startOfToday, toISO } from './date-util';

describe('alarm-util', () => {
  const now = new Date(2026, 11, 14, 10, 15); // Mon 14 Dec 2026, 10:15

  it('writes and reads local minute times', () => {
    expect(toAlarm(now)).toBe('2026-12-14T10:15');
    expect(parseAlarm('2026-12-14T10:15').getTime()).toBe(now.getTime());
  });

  it('changes the day or the time on their own', () => {
    expect(withDate('2026-12-14T08:30', '2026-12-24')).toBe('2026-12-24T08:30');
    expect(withTime('2026-12-14T08:30', '19:05')).toBe('2026-12-14T19:05');
    expect(withTime('2026-12-14T08:30', '')).toBe('2026-12-14T08:30');
  });

  it('knows when the time has passed', () => {
    expect(isPast('2026-12-14T10:15', now)).toBe(true);
    expect(isPast('2026-12-14T10:16', now)).toBe(false);
  });

  it('starts at 09:00 on the due date, else the next whole hour', () => {
    expect(defaultAlarm('2026-12-20', now)).toBe('2026-12-20T09:00');
    expect(defaultAlarm('2026-12-14', now)).toBe('2026-12-14T11:00'); // 09:00 today has passed
    expect(defaultAlarm(null, now)).toBe('2026-12-14T11:00');
    expect(defaultAlarm(null, new Date(2026, 11, 14, 10, 45))).toBe('2026-12-14T12:00'); // at least 30 min away
  });

  it('offers this evening only while it is ahead', () => {
    expect(alarmPresets(now).map((p) => p.at)).toEqual(['2026-12-14T11:15', '2026-12-14T20:00', '2026-12-15T09:00']);
    expect(alarmPresets(new Date(2026, 11, 14, 19, 45)).map((p) => p.key)).toEqual(['alarm.preset.hour', 'alarm.preset.tomorrow']);
  });

  it('labels the day like due dates', () => {
    const today = toISO(startOfToday());
    const tomorrow = toISO(addDays(startOfToday(), 1));
    expect(alarmLabel(`${today}T08:30`, 'en')).toBe('Today 08:30');
    expect(alarmLabel(`${tomorrow}T09:00`, 'sv')).toBe('Imorgon 09:00');
  });
});
