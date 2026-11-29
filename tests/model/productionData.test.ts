// The real src/data/code-values.json: shape only. No test reads its values (M4 step 0),
// so Baher can change or verify values without breaking a test.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { listEntries } from '../../src/model/codeValues';
import aliased from '../../src/data/code-values.json';

const real = JSON.parse(readFileSync(fileURLToPath(new URL('../../src/data/code-values.json', import.meta.url)), 'utf8'));

describe('src/data/code-values.json (production file, shape only)', () => {
  it('every entry has value, units, source, verified, verifiedBy, verifiedDate and note', () => {
    expect(() => listEntries(real)).not.toThrow();
    expect(listEntries(real).size).toBeGreaterThan(30);
  });
  it('tests run on the TEST DATA fixture, not on this file', () => {
    expect(listEntries().has('combinations')).toBe(true);
    expect('_testData' in (aliased as object)).toBe(true);
    // The fixture carries a _testData marker; the production file does not.
    expect('_testData' in real).toBe(false);
  });
});
