// Puxar para atualizar (celular): no topo da página, arrastar para baixo e soltar recarrega os dados.
import { h } from './ui.js';
import { icon } from './icons.js';

const TRIGGER = 70;   // quanto o círculo precisa descer (px) para valer
const MAX = 110;

/** O toque começou dentro de algo que rola e não está no topo? Então o gesto é dele. */
function innerScrolled(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) if (n.scrollTop > 0) return true;
  return false;
}

export function pullToRefresh({ enabled, onRefresh }) {
  const dot = h('div', { class: 'pull', 'aria-hidden': 'true' }, icon('refresh', 20));
  document.body.append(dot);
  let start = null;      // { x, y } do toque
  let pulling = false;
  let dist = 0;
  let busy = false;

  const place = (d) => {
    dot.style.transform = `translateY(${d - 70}px) rotate(${busy ? 0 : d * 3}deg)`;
    dot.style.opacity = String(Math.min(1, d / 40));
    dot.classList.toggle('ready', d >= TRIGGER);
  };
  const settle = (d) => {
    dot.classList.add('settle');
    place(d);
  };

  document.addEventListener('touchstart', (e) => {
    start = null;
    if (busy || e.touches.length !== 1 || window.scrollY > 0 || !enabled()) return;
    if (e.target.closest?.('input, textarea, select, .tabbar') || innerScrolled(e.target)) return;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    pulling = false;
    dist = 0;
  }, { passive: true });

  // passive: false porque, enquanto puxa, a página não pode "esticar" junto (efeito elástico do iPhone).
  document.addEventListener('touchmove', (e) => {
    if (!start) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    if (!pulling) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (e.touches.length !== 1 || dy <= Math.abs(dx) || window.scrollY > 0) {
        start = null;     // rolagem normal ou gesto para o lado
        return;
      }
      pulling = true;
      dot.classList.remove('settle');
    }
    if (e.cancelable) e.preventDefault();
    dist = Math.min(MAX, Math.max(0, dy * 0.5));
    place(dist);
  }, { passive: false });

  const end = async (cancelled) => {
    if (!start) return;
    start = null;
    if (!pulling) return;
    pulling = false;
    if (cancelled || dist < TRIGGER || !enabled()) return settle(0);
    busy = true;
    dot.classList.add('loading');
    settle(TRIGGER);
    try {
      await onRefresh();
    } finally {
      busy = false;
      dot.classList.remove('loading');
      settle(0);
    }
  };
  document.addEventListener('touchend', () => end(false));
  document.addEventListener('touchcancel', () => end(true));
}
