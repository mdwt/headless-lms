import { describe, expect, it } from 'vitest';
import { displayName } from './person-name.js';

describe('displayName', () => {
  it('joins the parts that are set and skips a missing one', () => {
    expect(displayName({ firstName: 'Ada', lastName: 'Lovelace' })).toBe('Ada Lovelace');
    expect(displayName({ firstName: 'Ada', lastName: null })).toBe('Ada');
    expect(displayName({ firstName: null, lastName: 'Lovelace' })).toBe('Lovelace');
    expect(displayName({ firstName: '', lastName: 'Lovelace' })).toBe('Lovelace');
  });

  it('uses the fallback when neither name is set', () => {
    expect(displayName({ firstName: null, lastName: null }, 'ada@example.com')).toBe(
      'ada@example.com',
    );
    expect(displayName({ firstName: null, lastName: null })).toBe('');
  });

  it('trims each part and treats a blank one as missing', () => {
    expect(displayName({ firstName: ' Ada ', lastName: ' Lovelace ' })).toBe('Ada Lovelace');
    expect(displayName({ firstName: ' ', lastName: 'Lovelace' })).toBe('Lovelace');
    expect(displayName({ firstName: ' ' }, 'ada@example.com')).toBe('ada@example.com');
    expect(displayName({ firstName: '\t', lastName: ' ' })).toBe('');
  });
});
