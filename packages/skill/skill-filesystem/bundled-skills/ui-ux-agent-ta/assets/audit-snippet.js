/*
 * ui-ux-agent-ta · audit-snippet.js — auditoría rápida de una página en el navegador.
 *
 * Úsalo con la herramienta de JavaScript del navegador (o page.evaluate de Playwright)
 * sobre la vista que acabas de construir, en cada viewport y tema. Devuelve un objeto
 * con hallazgos; una lista vacía significa "nada detectado", no "perfecto": complétalo
 * con axe-core y con tu propia mirada (self-critique-loop.md).
 */
(() => {
  const out = { overflowX: 0, smallTargets: [], tinyText: [], unnamedControls: [], imagesWithoutSize: [], lowContrast: [], focusless: [] };
  const vis = (el) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0;
  };
  const label = (el) => (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '')).slice(0, 80);
  const hasText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());

  out.overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;

  const min = matchMedia('(pointer: coarse)').matches ? 44 : 24;
  document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [tabindex]:not([tabindex="-1"])').forEach((el) => {
    if (!vis(el)) return;
    const r = el.getBoundingClientRect();
    if (r.width < min || r.height < min) out.smallTargets.push(`${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    const name = (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.textContent || el.getAttribute('title') || el.getAttribute('alt') || (el.labels && el.labels.length ? 'label' : '')).trim();
    if (!name && !el.getAttribute('placeholder')) out.unnamedControls.push(label(el));
  });

  const textEls = document.querySelectorAll('p, span, li, td, th, label, a, button, small, h1, h2, h3, h4, h5, h6');
  textEls.forEach((el) => {
    if (!vis(el) || !hasText(el)) return;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 11) out.tinyText.push(`${label(el)} ${fs}px`);
  });

  document.querySelectorAll('img').forEach((img) => {
    if (!vis(img)) return;
    if (!(img.getAttribute('width') && img.getAttribute('height')) && !/\d/.test(getComputedStyle(img).aspectRatio)) out.imagesWithoutSize.push(label(img));
  });

  // Contraste aproximado: color del texto frente al primer fondo opaco de los ancestros.
  // El canvas normaliza cualquier formato CSS (oklch, color-mix, hsl, nombres) a RGBA.
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const parse = (c) => {
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    return d[3] === 0 ? [0, 0, 0, 0] : [d[0], d[1], d[2], +(d[3] / 255).toFixed(3)];
  };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c[3] > 0.95) return c; } return [255, 255, 255]; };
  textEls.forEach((el) => {
    if (!vis(el) || !hasText(el)) return;
    const cs = getComputedStyle(el), fg = parse(cs.color);
    const bg = bgOf(el);
    const a = fg[3], mix = [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a));   // texto translúcido: se compone sobre su fondo
    const l1 = lum(mix), l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const size = parseFloat(cs.fontSize), big = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
    if (ratio < (big ? 3 : 4.5)) out.lowContrast.push(`${label(el)} ${ratio.toFixed(1)}:1`);
  });

  // Interactivos que quedan sin indicador de foco (ni contorno ni sombra).
  document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])').forEach((el) => {
    if (!vis(el)) return;
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) return;
    const cs = getComputedStyle(el);
    const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
    if (!outline && cs.boxShadow === 'none' && el.matches(':focus-visible')) out.focusless.push(label(el));
    el.blur();
  });

  for (const k of Object.keys(out)) if (Array.isArray(out[k])) out[k] = [...new Set(out[k])].slice(0, 25);
  return out;
})();
