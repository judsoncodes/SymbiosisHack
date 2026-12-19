import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './tokens.css';
import './components.css';

const swatchGroups = [
  ['Surfaces', ['bg', 'surface-1', 'surface-2', 'surface-3', 'line', 'line-strong']],
  ['Text', ['text', 'text-2', 'text-3']],
  ['Brand', ['brand', 'brand-soft']],
  ['Risk state', ['stable', 'watch', 'high']],
  ['Waveforms', ['wave-pressure', 'wave-flow', 'wave-volume']],
];

const root = document.documentElement;
const swatches = document.getElementById('swatches');

function hex(v) {
  const probe = document.createElement('i');
  probe.style.color = v;
  document.body.append(probe);
  const rgb = getComputedStyle(probe).color.match(/\d+/g).slice(0, 3).map(Number);
  probe.remove();
  return '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('');
}

function renderSwatches() {
  swatches.replaceChildren();
  for (const [, names] of swatchGroups) {
    for (const name of names) {
      const el = document.createElement('div');
      el.className = 'sw';
      const value = hex(`var(--vy-${name})`);
      el.innerHTML = `<div class="chip" style="background:var(--vy-${name})"></div><div class="meta"><b>--vy-${name}</b>${value}</div>`;
      swatches.append(el);
    }
  }
}

const spacing = document.getElementById('spacing');
[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].forEach((n) => {
  const px = parseInt(getComputedStyle(root).getPropertyValue(`--vy-s-${n}`), 10);
  const row = document.createElement('div');
  row.className = 'space';
  row.innerHTML = `<span style="width:90px">--vy-s-${n}</span><i style="width:${px}px"></i><span>${px}px</span>`;
  spacing.append(row);
});

const motions = [
  ['dur-1 · 120ms', 'hover, press', 'var(--vy-dur-1)', 'var(--vy-ease-out)'],
  ['dur-2 · 240ms', 'state change', 'var(--vy-dur-2)', 'var(--vy-ease-out)'],
  ['dur-3 · 480ms', 'gauge, reveal', 'var(--vy-dur-3)', 'var(--vy-ease-out)'],
  ['dur-4 · 900ms', 'hero, page', 'var(--vy-dur-4)', 'var(--vy-ease-inout)'],
];
const motionHost = document.getElementById('motions');
motions.forEach(([name, use, d, e]) => {
  const card = document.createElement('div');
  card.className = 'm-card';
  card.tabIndex = 0;
  card.style.setProperty('--d', d);
  card.style.setProperty('--e', e);
  card.innerHTML = `<b style="font-size:var(--vy-fs-sm)">${name}</b><div class="track"><span class="dot"></span></div><code>${use}</code>`;
  motionHost.append(card);
});

const toggle = document.getElementById('theme');
toggle.addEventListener('click', () => {
  const light = root.dataset.theme !== 'light';
  root.dataset.theme = light ? 'light' : 'dark';
  toggle.textContent = light ? 'Dark theme' : 'Light theme';
  toggle.setAttribute('aria-pressed', String(light));
  renderSwatches();
});

renderSwatches();

import('./StyleguideComponents.jsx').then((m) => m.mount(document.getElementById('components-root')));
