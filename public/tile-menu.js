// Card tile actions by long press (touch) or right click: the tile shows only the picture, the
// name and the price, so everything it can do is listed in one sheet. The sheet reads the tile's
// own buttons, so a tile offers here exactly what it offers on hover.
import { t } from './ui.js';
import { pickSheet } from './picker.js';

const HOLD = 480, // ms a finger rests before the sheet opens
  DRIFT = 10; // px of movement that makes it a scroll instead
let timer = null,
  start = null,
  swallow = 0;

function open(tile) {
  const link = tile.querySelector('.tile-link');
  // "+" first: it is the last button of the tile, and the action used most.
  const buttons = [...tile.querySelectorAll('.tile-actions > [data-action]')].reverse();
  if (!link || !buttons.length) return false;
  const name = tile.querySelector('.tile-name')?.textContent || '';
  pickSheet({
    title: name,
    anchor: tile,
    search: false,
    options: [
      ...buttons.map((b, i) => ({
        value: String(i),
        label: b.dataset.action === 'quick-pull' ? t('Vylosoval jsem', 'I pulled this') : t('Přidat do sbírky', 'Add to collection'),
      })),
      { value: 'open', label: t('Otevřít detail', 'Open details') },
    ],
    pick: (o) => (o.value === 'open' ? link.click() : buttons[Number(o.value)].click()),
  });
  return true;
}
const cancel = () => {
  clearTimeout(timer);
  timer = start = null;
};

document.addEventListener(
  'touchstart',
  (ev) => {
    cancel();
    const tile = ev.touches.length === 1 && ev.target.closest('.tile');
    if (!tile || ev.target.closest('.tile-actions, .tile-missing')) return;
    const { clientX: x, clientY: y } = ev.touches[0];
    start = { x, y };
    timer = setTimeout(() => {
      timer = start = null;
      // The finger is still down: the tap that follows its lift must not open the card.
      if (open(tile)) swallow = Date.now();
    }, HOLD);
  },
  { passive: true },
);
document.addEventListener(
  'touchmove',
  (ev) => {
    if (!start) return;
    const p = ev.touches[0];
    if (Math.abs(p.clientX - start.x) > DRIFT || Math.abs(p.clientY - start.y) > DRIFT) cancel();
  },
  { passive: true },
);
document.addEventListener('touchend', cancel, { passive: true });
document.addEventListener('touchcancel', cancel, { passive: true });
document.addEventListener(
  'click',
  (ev) => {
    if (Date.now() - swallow < 700 && ev.target.closest?.('.tile')) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    swallow = 0;
  },
  true,
);
document.addEventListener('contextmenu', (ev) => {
  const tile = ev.target.closest?.('.tile');
  if (!tile || ev.target.closest('.tile-missing')) return;
  // A long press already opened the sheet; otherwise this is a right click.
  if (Date.now() - swallow < 700 || open(tile)) ev.preventDefault();
});
