# Materialidad, elevación e instrumentos de datos

> **Skill:** [`../SKILL.md`](../SKILL.md) · Superficies, profundidad, gráficos y medidores. Úsalo cuando la interfaz necesite sensación de capas (barras flotantes, paletas, paneles) o mostrar datos. Las animaciones están en la skill `ui-motion-design-ta`.

---

## 1. Superficies y profundidad

Evita losas planas de color puro y sombras grandes y borrosas. La profundidad se construye con luz, translucidez y bordes de un píxel.

- **Elevación en tres niveles:** plano (fondo), elevado (cards, paneles), flotante (menús, paletas, barras fijas). Cada nivel cambia luminosidad, borde y sombra de forma consistente.
- **Borde óptico:** 1 px con baja opacidad (`color-mix(in oklch, var(--ink) 10%, transparent)`). En superficies oscuras añade un realce interior superior (`inset 0 1px 0 rgb(255 255 255 / .06)`) para separarlas sin sombra pesada.
- **Sombras:** dos capas (contacto cercano y difusa lejana) con opacidad baja y desplazamiento vertical; coherentes en toda la interfaz.
- **Esquinas:** un radio base coherente. Para curvatura tipo "squircle" usa `corner-shape: superellipse(1.5)` dentro de `@supports (corner-shape: superellipse(2))` y deja `border-radius` normal como respaldo. Los círculos reales (avatares, botones redondos) mantienen `border-radius: 999px` y `corner-shape: round`.

## 2. Cristal (liquid glass) con criterio

Úsalo en elementos que flotan sobre contenido cambiante (barras, paletas, popovers, composers), no en cuerpos de lectura.

```css
.glass-surface {
  background: color-mix(in oklch, var(--surface) 76%, transparent);
  backdrop-filter: blur(20px) saturate(1.5);
  border: 1px solid color-mix(in oklch, var(--ink) 10%, transparent);
  box-shadow:
    inset 0 1px 0 color-mix(in oklch, white 22%, transparent),
    0 12px 32px -12px oklch(0 0 0 / 0.18);
}

@media (prefers-reduced-transparency: reduce) {
  .glass-surface { backdrop-filter: none; background: var(--surface); }
}

@supports not (backdrop-filter: blur(1px)) {
  .glass-surface { background: var(--surface); }
}
```

Reglas:
- El texto sobre cristal debe cumplir contraste sobre el **peor** fondo que pueda quedar detrás, no sobre el medio. Si no puedes garantizarlo, sube la opacidad de la capa.
- Pocas capas de cristal a la vez (el blur es caro en GPU móvil); nunca anides dos `backdrop-filter`.
- Un ancestro con `transform`, `filter` o `contain` rompe `backdrop-filter` en hijos y atrapa a los `position: fixed`; monta overlays en `<dialog>`, `[popover]` o un portal en `body`.
- Refracción y distorsión avanzadas (SVG `feDisplacementMap`, WebGL) solo en superficies pequeñas y como mejora progresiva.

## 3. Instrumentos SVG para datos en vivo

Medidores, anillos de progreso, sparklines y gauges nítidos en SVG se sienten más precisos que un icono estático o un gráfico genérico.

- **Anillo de progreso:** `<circle>` con `stroke-dasharray` igual al perímetro, `stroke-dashoffset` según el porcentaje, `stroke-linecap="round"`, rotado −90° para empezar a las 12. Transiciona `stroke-dashoffset` y `stroke`.
- **Aguja o indicador:** rota con una variable CSS (`transform: rotate(calc(var(--pct) * 1.8deg - 90deg))`) y define `transform-origin` en el pivote.
- **Rampa semántica continua** en lugar de saltos binarios, por ejemplo: 0–40 % cian frío, 40–65 % verde, 65–85 % ámbar, 85–100 % rojo coral (en `oklch`, con la luminosidad parecida entre pasos). Ajusta los umbrales al significado: un 90 % de disco lleno es crítico; un 90 % de tests aprobados no.
- **Accesibilidad:** `role="img"` con `aria-label` que diga el valor y su significado ("Contexto usado: 72 %"), o `role="progressbar"` con `aria-valuenow`, `aria-valuemin`, `aria-valuemax`. El color nunca es el único canal: añade el número o un icono.
- **Valores que cambian:** `tabular-nums`, animación corta y respeto a `prefers-reduced-motion`.

## 4. Gráficos

Elige según el proyecto: lo que ya use (Recharts, Chart.js, ECharts, visx, Tremor, Plotly, D3) tiene prioridad.

| Necesidad | Opción habitual |
|---|---|
| Dashboard con gráficos estándar en React | Recharts o Tremor |
| Muchos puntos, series complejas, mapas, rendimiento | Apache ECharts (canvas) |
| Control total, visualizaciones a medida | D3 o visx |
| Sparklines y mini-gráficos | SVG propio (cientos de bytes) |
| Sin framework | Chart.js, ECharts o SVG a mano |

Prácticas:
- Un mensaje por gráfico; el título dice la conclusión o el dato, no solo el nombre de la métrica.
- Paleta categórica de ≤ 6 colores distinguibles también para daltonismo, y con etiquetas directas en vez de leyendas lejanas cuando se pueda.
- Ejes mínimos, rejilla tenue, números con unidad y `tabular-nums`; escala cero en barras.
- Tooltips accesibles con teclado y alternativa de tabla de datos para lectores de pantalla.
- Estados vacío, cargando y error también para gráficos; skeleton con la misma altura para evitar saltos de layout.
- Series largas: decimación o agregación antes de pintar; en canvas, redibuja solo lo que cambia.
