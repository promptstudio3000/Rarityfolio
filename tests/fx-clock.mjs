// Pins the JS clock of a test file to the day of the shipped ČNB fixing (data/fixing.json).
// convertFx() refuses a fixing older than seven days, so without this every CZK/EUR conversion
// in the tests turns into null a week after the fixing was committed.
import { mock } from 'node:test';
import { readFileSync } from 'node:fs';

const { date } = JSON.parse(readFileSync(new URL('../data/fixing.json', import.meta.url), 'utf8'));
export const fixingNow = new Date(date + 'T12:00:00Z');
mock.timers.enable({ apis: ['Date'], now: fixingNow });
