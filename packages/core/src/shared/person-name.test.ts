import { describe, expect, it } from 'vitest';
import { displayName, sameName, splitName } from './person-name.js';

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

describe('splitName', () => {
  it('takes the first word as the first name and keeps every other word', () => {
    expect(splitName('Mary Jane van der Merwe')).toEqual({
      firstName: 'Mary',
      lastName: 'Jane van der Merwe',
    });
    expect(splitName('Ada Lovelace')).toEqual({ firstName: 'Ada', lastName: 'Lovelace' });
  });

  it('splits on a run of whitespace and ignores it around the name', () => {
    expect(splitName('Mary  Smith')).toEqual({ firstName: 'Mary', lastName: 'Smith' });
    expect(splitName('  Mary\tSmith ')).toEqual({ firstName: 'Mary', lastName: 'Smith' });
  });

  it('gives no last name for one word, and nothing for a blank name', () => {
    expect(splitName(' Ada ')).toEqual({ firstName: 'Ada' });
    expect(splitName('  ')).toEqual({});
  });
});

describe('sameName', () => {
  it('compares the words, wherever the name is split', () => {
    const invited = { firstName: 'Mary Jane', lastName: 'van der Merwe' };
    expect(sameName(splitName('Mary Jane van der Merwe'), invited)).toBe(true);
    expect(sameName(splitName('Mary  Jane van der  Merwe'), invited)).toBe(true);
    expect(sameName(splitName('Mary Jane Smith'), invited)).toBe(false);
    expect(sameName({}, { firstName: null, lastName: null })).toBe(true);
  });
});
