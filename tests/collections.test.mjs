// Collection palettes (public/collections-palettes.js): WCAG AA contrast in both themes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PALETTES, CUSTOM_PALETTES, SURFACE, contrast, paletteCss } from '../public/collections-palettes.js';

test('every palette passes WCAG AA for accent text and text on the accent, light and dark', () => {
  for (const [key, p] of Object.entries(PALETTES)) {
    for (const theme of ['light', 'dark']) {
      const c = p[theme];
      const text = contrast(c.accentText, SURFACE[theme]);
      assert.ok(text >= 4.5, `${key}/${theme}: --accent-text on --surface ${text.toFixed(2)} < 4.5`);
      const on = contrast(c.onAccent, c.accent);
      assert.ok(on >= 4.5, `${key}/${theme}: --on-accent on --accent ${on.toFixed(2)} < 4.5`);
    }
    // White button text on every stop of the primary gradient (UI text, ≥ 3 : 1; the first stop ≥ 4.5).
    p.grad.forEach((stop, i) => {
      const w = contrast('#ffffff', stop);
      assert.ok(w >= (i === 0 ? 4.5 : 3), `${key}: white on gradient stop ${i} ${w.toFixed(2)}`);
    });
  }
});

test('custom collections pick from eight palettes; the CSS covers both themes of each', () => {
  assert.equal(CUSTOM_PALETTES.length, 8);
  for (const k of CUSTOM_PALETTES) assert.ok(PALETTES[k], k);
  const css = paletteCss();
  for (const k of Object.keys(PALETTES)) {
    assert.ok(css.includes(`:root[data-palette='${k}'] {`), k + ' light');
    assert.ok(css.includes(`:root[data-palette='${k}'][data-theme='dark'] {`), k + ' dark');
    assert.ok(css.includes(`:root[data-palette='${k}']:not([data-theme='light'])`), k + ' system dark');
  }
});
