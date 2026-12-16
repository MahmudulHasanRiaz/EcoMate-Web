import { BadRequestException } from '@nestjs/common';
import {
  assertValidCustomCode,
  validateCustomCode,
  CUSTOM_CSS_MAX_BYTES,
  CUSTOM_HTML_MAX_BYTES,
  CUSTOM_JS_MAX_BYTES,
} from '../custom-code-validation';

/**
 * Full-freedom custom code: no construct bans (script/form/handlers/
 * @import all allowed — the sandboxed iframe is the boundary), only
 * type/shape + byte-size caps. No mocks needed (pure functions).
 */
describe('validateCustomCode (sandbox model)', () => {
  it('allows script, iframe, form, handlers, javascript: URLs and @import', () => {
    expect(
      validateCustomCode({
        customHtml:
          '<script>go()</script><form><input></form><a href="javascript:void(0)" onclick="x()">y</a><iframe src="https://www.youtube.com/embed/1"></iframe>',
        customCss: '@import url("https://fonts.googleapis.com/css2"); .a{color:red}',
        customJs: 'fetch("/api/orders")',
      }),
    ).toEqual([]);
  });

  it('caps each field by byte length and reports every violation at once', () => {
    const violations = validateCustomCode({
      customHtml: 'x'.repeat(CUSTOM_HTML_MAX_BYTES + 1),
      customCss: 'x'.repeat(CUSTOM_CSS_MAX_BYTES + 1),
      customJs: 'x'.repeat(CUSTOM_JS_MAX_BYTES + 1),
    });
    expect(violations).toHaveLength(3);
    expect(violations.join('\n')).toContain('customHtml exceeds the 384 KB');
    expect(violations.join('\n')).toContain('customCss exceeds the 128 KB');
    expect(violations.join('\n')).toContain('customJs exceeds the 128 KB');
  });

  it('multi-byte content counts bytes, not chars', () => {
    // '৳' is 3 bytes in UTF-8: chars under cap, bytes over cap.
    const js = '৳'.repeat(Math.floor(CUSTOM_JS_MAX_BYTES / 3) + 1);
    expect(validateCustomCode({ customJs: js })).toHaveLength(1);
  });

  it('rejects non-string fields and oversize JSON/id lists', () => {
    expect(validateCustomCode({ customJs: 42 as any })).toEqual([
      'customJs must be a string',
    ]);
    expect(
      validateCustomCode({ productIds: Array.from({ length: 201 }, (_, i) => `p${i}`) }),
    ).toHaveLength(1);
    expect(validateCustomCode({ productIds: ['x'.repeat(65)] })).toHaveLength(1);
  });

  it('empty/null/undefined payloads are valid; assert throws one 400 listing all', () => {
    expect(validateCustomCode({})).toEqual([]);
    expect(validateCustomCode({ customHtml: null, customJs: null })).toEqual([]);
    expect(() =>
      assertValidCustomCode({ customHtml: 'x'.repeat(CUSTOM_HTML_MAX_BYTES + 1) }),
    ).toThrow(BadRequestException);
  });
});
