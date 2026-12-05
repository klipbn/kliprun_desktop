import { expect, test } from 'bun:test';
import {
  defaultAutomationInput,
  describeSchedule,
  nextRunAfter,
  validateAutomation,
  validateCron,
} from '../automations';

test('nextRunAfter handles intervals, daily weekdays, weekly, once, and cron schedules', () => {
  // Saturday 2026-12-05 10:00 local
  const satMorning = new Date(2026, 11, 5, 10, 0, 0, 0).getTime();

  expect(nextRunAfter({ kind: 'interval', everyMinutes: 30 }, satMorning)).toBe(satMorning + 30 * 60_000);

  // Daily weekdaysOnly skips Saturday & Sunday -> Monday 09:00
  const nextWeekday = nextRunAfter({ kind: 'daily', time: '09:00', weekdaysOnly: true }, satMorning);
  expect(nextWeekday).toBe(new Date(2026, 11, 7, 9, 0, 0, 0).getTime());

  // Weekly on Sunday (0) at 18:30 -> Sunday Dec 6 18:30
  const nextSunday = nextRunAfter({ kind: 'weekly', days: [0], time: '18:30' }, satMorning);
  expect(nextSunday).toBe(new Date(2026, 11, 6, 18, 30, 0, 0).getTime());

  // Once in future vs past
  expect(nextRunAfter({ kind: 'once', runAt: satMorning + 60_000 }, satMorning)).toBe(satMorning + 60_000);
  expect(nextRunAfter({ kind: 'once', runAt: satMorning - 1 }, satMorning)).toBeNull();

  // Cron: 0 9 * * 1-5 -> Monday Dec 7 09:00
  expect(nextRunAfter({ kind: 'cron', expression: '0 9 * * 1-5' }, satMorning)).toBe(
    new Date(2026, 11, 7, 9, 0, 0, 0).getTime(),
  );
  // Cron: */15 * * * * from 10:00 -> 10:15
  expect(nextRunAfter({ kind: 'cron', expression: '*/15 * * * *' }, satMorning)).toBe(
    new Date(2026, 11, 5, 10, 15, 0, 0).getTime(),
  );
  // Cron: dow 7 maps to Sunday
  expect(nextRunAfter({ kind: 'cron', expression: '30 12 * * 7' }, satMorning)).toBe(
    new Date(2026, 11, 6, 12, 30, 0, 0).getTime(),
  );
});

test('validateCron and validateAutomation catch invalid inputs and describeSchedule formats cleanly', () => {
  expect(validateCron('0 9 * * 1-5')).toBe(true);
  expect(validateCron('*/5 8-18 * * 1,3,5')).toBe(true);
  expect(validateCron('60 * * * *')).toBe(false);
  expect(validateCron('* * *')).toBe(false);

  expect(describeSchedule({ kind: 'interval', everyMinutes: 120 })).toBe('Every 2h');
  expect(describeSchedule({ kind: 'daily', time: '09:00', weekdaysOnly: true })).toBe('Weekdays 09:00');
  expect(describeSchedule({ kind: 'weekly', days: [5, 1], time: '10:00' })).toBe('Mon, Fri 10:00');

  const invalid = defaultAutomationInput();
  const issues = validateAutomation(invalid);
  expect(issues).toContain('Enter a title (1–200 characters).');
  expect(issues).toContain('Enter a prompt.');
  expect(issues).toContain('Choose an absolute working folder.');

  const valid = {
    ...defaultAutomationInput(),
    title: 'Daily brief',
    prompt: 'Summarize today',
    directory: '/tmp',
  };
  expect(validateAutomation(valid)).toEqual([]);
});
