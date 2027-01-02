import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describePendingSplit } from './splits-prompt.ts';

test('formats forward, fractional and reverse split questions in plain language', () => {
  const forward = describePendingSplit(
    {
      broker: 'xtb',
      holding: 'typed-aapl',
      name: 'Apple',
      code: 'AAPL',
      date: '2026-06-09',
      ratio: 4,
      splits: [{ date: '2026-06-09', ratio: 4 }],
    },
    { qty: 10, form: 'share' },
    2026,
  );
  assert.equal(forward.question, 'Apple split 4 for 1 on 9 June. You typed 10 shares before that. Change to 40?');
  assert.equal(forward.confirmLabel, 'Change to 40');

  const earlierYear = describePendingSplit(
    {
      broker: 'xtb',
      holding: 'typed-nvda',
      name: 'Nvidia',
      code: 'NVDA',
      date: '2024-06-10',
      ratio: 10,
      splits: [{ date: '2024-06-10', ratio: 10 }],
    },
    { qty: 1, form: 'share' },
    2026,
  );
  assert.equal(earlierYear.question, 'Nvidia split 10 for 1 on 10 June 2024. You typed 1 share before that. Change to 10?');

  const reverse = describePendingSplit(
    {
      broker: 'ibkr',
      holding: 'typed-rev',
      name: 'Example Co',
      code: 'EXM',
      date: '2026-08-03',
      ratio: 0.1,
      splits: [{ date: '2026-08-03', ratio: 0.1 }],
    },
    { qty: 50, form: 'share' },
    2026,
  );
  assert.equal(reverse.question, 'Example Co reverse-split 1 for 10 on 3 August. You typed 50 shares before that. Change to 5?');
});
