import { describe, expect, it } from 'vitest';
import {
  dedupeRecipientsByEmail,
  filterAllowed,
  isAllowedEmail,
  isUniqueConstraintError,
} from '../services/email/scheduled/shared/scheduled-sender.util';

describe('scheduled sender utils', () => {
  it('matches allow-list case-insensitively and allows all without a list', () => {
    const list = new Set(['a@x.com']);
    expect(isAllowedEmail(' A@X.com ', list)).toBe(true);
    expect(isAllowedEmail('b@x.com', list)).toBe(false);
    expect(isAllowedEmail('b@x.com')).toBe(true);
    expect(
      filterAllowed([{ email: 'a@x.com' }, { email: 'b@x.com' }], list)
    ).toEqual([{ email: 'a@x.com' }]);
  });

  it('dedupes by normalized email and drops blanks', () => {
    expect(
      dedupeRecipientsByEmail([
        { email: 'A@x.com' },
        { email: 'a@x.com ' },
        { email: ' ' },
      ])
    ).toEqual([{ email: 'A@x.com' }]);
  });

  it('detects prisma unique constraint errors', () => {
    expect(isUniqueConstraintError({ code: 'P2002' })).toBe(true);
    expect(isUniqueConstraintError(new Error('x'))).toBe(false);
  });
});
