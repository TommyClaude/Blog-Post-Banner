import { describe, expect, it } from 'vitest';
import { measureInk, parseCssColor, sanitizeSvg, SvgError, withViewBox } from '../server/src/svg';

describe('sanitizeSvg', () => {
  it('removes scripts, styles, event handlers, foreign content and external references', () => {
    const { svg } = sanitizeSvg(`<?xml version="1.0"?><svg viewBox="0 0 100 100" onload="alert(1)" width="900" height="900">
      <script>alert(1)</script><style>*{fill:red}</style><title>t</title>
      <foreignObject><div onclick="x()">hi</div></foreignObject>
      <image href="https://example.com/x.png" width="10" height="10"/>
      <a href="javascript:alert(1)"><circle r="3"/></a>
      <rect x="1" y="1" width="20" height="20" fill="url(https://example.com/a.svg#x)" onclick="alert(1)"/>
      <use href="https://example.com/a.svg#x"/><use xlink:href="#ok"/>
      <path d="M0 0h10" stroke="red" style="stroke: javascript:alert(1)"/>
    </svg>`);
    expect(svg).not.toMatch(/script|onload|onclick|foreignObject|<image|<style|javascript|example\.com|<a[ >]|<title|alert/);
    expect(svg).toContain('<rect x="1" y="1" width="20" height="20"/>');
    expect(svg).toContain('<use href="#ok"/>');
    // The root keeps its viewBox but not a fixed size.
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">')).toBe(true);
  });

  it('writes every colour as #rrggbb and moves alpha into the opacity attribute', () => {
    const { svg } = sanitizeSvg(
      `<svg viewBox="0 0 10 10"><rect width="5" height="5" fill="red" stroke="rgba(0, 0, 255, 0.5)"/><circle r="2" style="fill:#0f08; opacity:.5"/><path d="M0 0" fill="none"/></svg>`,
    );
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('stroke="#0000ff"');
    expect(svg).toContain('stroke-opacity="0.5"');
    expect(svg).toContain('fill="#00ff00"');
    expect(svg).toContain('fill-opacity="0.533"');
    expect(svg).toContain('opacity=".5"');
    expect(svg).toContain('fill="none"');
  });

  it('keeps gradients, filters and local references', () => {
    const { svg } = sanitizeSvg(
      `<svg viewBox='0 0 10 10'><defs><linearGradient id='g'><stop offset='0' stop-color='#fff'/><stop offset='1' stop-color='#000'/></linearGradient>
       <filter id='f'><feDropShadow dx='0' dy='2' stdDeviation='2' flood-color='black' flood-opacity='.2'/></filter></defs>
       <rect width='10' height='10' fill='url(#g)' filter='url(#f)'/></svg>`,
    );
    expect(svg).toContain('<linearGradient id="g">');
    expect(svg).toContain('fill="url(#g)"');
    expect(svg).toContain('filter="url(#f)"');
    expect(svg).toContain('flood-color="#000000"');
  });

  it('gives text a font that the tool ships', () => {
    const { svg } = sanitizeSvg(
      `<svg viewBox="0 0 10 10"><text x="1" y="5" font-family="Comic Sans MS, cursive">a &lt; b</text><text font-family="'Inter', sans-serif">x</text><text>y</text></svg>`,
      { defaultFont: 'Poppins' },
    );
    expect(svg).toContain('font-family="Poppins">a &lt; b</text>');
    expect(svg).toContain('font-family="Inter">x</text>');
    expect(svg.match(/font-family="Poppins"/g)).toHaveLength(2);
  });

  it('derives a missing viewBox from the size and ignores text around the markup', () => {
    const out = sanitizeSvg('Here it is:\n```svg\n<svg width="200" height="100"><rect width="1" height="1"/></svg>\n```');
    expect(out.viewBox).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    expect(out.svg).toContain('viewBox="0 0 200 100"');
  });

  it('rejects input that is not usable artwork', () => {
    expect(() => sanitizeSvg('')).toThrow(SvgError);
    expect(() => sanitizeSvg('<div>no svg</div>')).toThrow(SvgError);
    expect(() => sanitizeSvg('<svg><rect width="1" height="1"/></svg>')).toThrow(SvgError);
    expect(() => sanitizeSvg(`<svg viewBox="0 0 1 1">${'<g>'.repeat(60)}${'</g>'.repeat(60)}</svg>`)).toThrow(SvgError);
  });
});

describe('parseCssColor', () => {
  it('understands the common colour notations', () => {
    expect(parseCssColor('#abc')).toEqual({ hex: '#aabbcc', alpha: 1 });
    expect(parseCssColor('rgb(255 128 0 / 50%)')).toEqual({ hex: '#ff8000', alpha: 0.5 });
    expect(parseCssColor('hsl(120, 100%, 50%)')).toEqual({ hex: '#00ff00', alpha: 1 });
    expect(parseCssColor('rebeccapurple')?.hex).toBe('#663399');
    expect(parseCssColor('url(#g)')).toBeNull();
    expect(parseCssColor('none')).toBeNull();
  });
});

describe('measureInk', () => {
  it('finds the painted area, including what spills over the view box', () => {
    const { svg, viewBox } = sanitizeSvg(`<svg viewBox="0 0 100 100"><rect x="10" y="20" width="40" height="30" fill="#ff0000"/><circle cx="105" cy="50" r="5" fill="#00ff00"/></svg>`);
    const ink = measureInk(svg, viewBox)!;
    expect(ink.solid.x).toBeCloseTo(10, 0);
    expect(ink.solid.y).toBeCloseTo(20, 0);
    expect(ink.solid.x + ink.solid.w).toBeCloseTo(110, 0);
    expect(ink.solid.y + ink.solid.h).toBeCloseTo(55, 0);
  });

  it('separates soft shadows from solid shapes', () => {
    const { svg, viewBox } = sanitizeSvg(
      `<svg viewBox="0 0 200 200"><defs><filter id="s" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="10" stdDeviation="8" flood-color="#000" flood-opacity=".25"/></filter></defs>
       <rect x="60" y="60" width="80" height="60" fill="#ffffff" filter="url(#s)"/></svg>`,
    );
    const ink = measureInk(svg, viewBox)!;
    expect(ink.solid.y + ink.solid.h).toBeLessThan(123);
    expect(ink.full.y + ink.full.h).toBeGreaterThan(ink.solid.y + ink.solid.h + 8);
    expect(ink.full.w).toBeGreaterThan(ink.solid.w);
  });

  it('returns null for artwork that paints nothing', () => {
    const { svg, viewBox } = sanitizeSvg('<svg viewBox="0 0 10 10"><rect width="5" height="5" fill="none"/></svg>');
    expect(measureInk(svg, viewBox)).toBeNull();
  });
});

describe('withViewBox', () => {
  it('replaces the view box of sanitized markup', () => {
    const { svg } = sanitizeSvg('<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>');
    expect(withViewBox(svg, { x: 1.234, y: 2, w: 3, h: 4 })).toContain('viewBox="1.23 2 3 4"');
  });
});
