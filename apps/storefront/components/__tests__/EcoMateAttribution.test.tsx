import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import EcoMateAttribution from '../EcoMateAttribution';

describe('EcoMateAttribution', () => {
  it('renders the V2 three-leaf EcoMate mark in EcoMate blue', () => {
    const html = renderToString(<EcoMateAttribution storeName="Test Store" />);

    expect(html).toContain('on EcoMate');
    expect(html).toContain('text-[#1446CB]');
    // V2 three-leaf paths (components/EcoMateLogo), not the old two-petal file.
    expect(html).toContain('M 98.33 26.71');
    expect(html).toContain('M 115.08 56.21');
    expect(html).toContain('M 131.83 85.71');
    expect(html).not.toContain('/icons/ecomate.svg');
  });
});
