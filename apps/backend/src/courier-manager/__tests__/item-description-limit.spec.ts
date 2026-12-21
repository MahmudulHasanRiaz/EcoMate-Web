import {
  COURIER_FIELD_LIMITS,
  summarizeItemDescription,
} from '../courier-settle-guard';

/**
 * Steadfast live rejection (fixedplus, 2026-12-21): item_description was
 * capped at the 480 note limit, Steadfast allows 255. The summary must
 * always fit, keep the first items readable, and leave short orders
 * byte-identical.
 */
describe('summarizeItemDescription (Steadfast 255 cap)', () => {
  it('short list passes through unchanged', () => {
    expect(summarizeItemDescription(['Panjabi', 'Pajama'])).toBe(
      'Panjabi, Pajama',
    );
  });

  it('long multi-item order fits 255 with +N more', () => {
    const names = Array.from(
      { length: 12 },
      (_, i) => `Premium Cotton Panjabi Variant Number ${i + 1} Eid Collection`,
    );
    const out = summarizeItemDescription(names);
    expect(out.length).toBeLessThanOrEqual(255);
    expect(out).toContain(names[0]);
    expect(out).toMatch(/\+\d+ more$/);
  });

  it('single over-long name is ellipsis-cut within 255', () => {
    const out = summarizeItemDescription(['X'.repeat(400)]);
    expect(out.length).toBeLessThanOrEqual(255);
    expect(out.endsWith('…')).toBe(true);
  });

  it('exactly-255 joined list is unchanged', () => {
    const a = 'A'.repeat(127);
    const b = 'B'.repeat(126);
    expect(summarizeItemDescription([a, b])).toBe(`${a}, ${b}`);
  });

  it('empty / blank names yield empty string', () => {
    expect(summarizeItemDescription([])).toBe('');
    expect(summarizeItemDescription(['', '  '])).toBe('');
  });

  it('limit constant is the Steadfast 255, not the 480 note cap', () => {
    expect(COURIER_FIELD_LIMITS.itemDescription).toBe(255);
    expect(COURIER_FIELD_LIMITS.note).toBe(480);
  });
});
