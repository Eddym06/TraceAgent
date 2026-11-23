# Ejemplos "evita / prefiere" con código

> **Skill:** [`../SKILL.md`](../SKILL.md) · Pares concretos para calibrar el gusto. Las capturas renderizadas están en `assets/examples/before-after-light.png` y `assets/examples/gallery-*.png`; el código fuente de ambas (`before-after.html`, `gallery.html`) usa `assets/tokens.css`, `type-scale.css` y `components.css`. Mira las capturas antes de diseñar una pantalla nueva y compara la tuya al final.

---

## 1. Hero

```html
<!-- Evita: promesa vacía, degradado de moda, centrado, gris ilegible, un solo estilo para todo -->
<h1 style="background:linear-gradient(90deg,#6366f1,#c084fc);-webkit-background-clip:text;color:transparent;text-align:center">
  Revoluciona el futuro de tu negocio con IA
</h1>
<p style="color:#9ca3af;text-align:center">La plataforma todo en uno que transforma tu flujo de trabajo.</p>
<button style="transition:all .3s;box-shadow:0 10px 40px rgba(139,92,246,.5)">Empezar ahora</button>
```
```html
<!-- Prefiere: promesa concreta, medida corta, una acción, prueba de baja fricción -->
<span class="ui-eyebrow">Facturación para estudios</span>
<h1 class="ui-h1" style="max-inline-size:18ch">Cobra a tus clientes en dos clics</h1>
<p class="ui-lead">Genera la factura, envíala y recibe el pago sin salir de tu correo.</p>
<button class="ui-btn ui-btn--primary ui-btn--lg">Crear mi primera factura</button>
<span class="ui-small">Sin tarjeta · cancela cuando quieras</span>
```
**Por qué:** el titular dice qué hace el producto y para quién; el contraste del texto secundario cumple; hay una única acción primaria.

## 2. Tarjetas de capacidades

```html
<!-- Evita: tres tarjetas idénticas, emoji en caja, adjetivos sin prueba -->
<div class="card"><b>🚀</b>Rápido — Rendimiento increíble</div>
<div class="card"><b>🔒</b>Seguro — Protección total</div>
<div class="card"><b>✨</b>Simple — Fácil de usar</div>
```
```html
<!-- Prefiere: tamaños distintos según importancia, un dato verificable, sin decoración vacía -->
<div style="display:grid;grid-template-columns:1.4fr 1fr;gap:var(--space-3)">
  <article class="ui-card"><span class="ui-eyebrow">Conciliación</span><strong class="ui-h3">Cruza cada cobro con su factura</strong>
    <span class="ui-small">El 94 % de los movimientos se concilia solo; ves únicamente las excepciones.</span></article>
  <article class="ui-card"><span class="ui-small">Tiempo de cierre</span><span class="ui-num">−6 h</span><span class="ui-caption">por mes y por equipo</span></article>
</div>
```
**Por qué:** asimetría con intención, evidencia en lugar de adjetivos y jerarquía de texto de tres niveles.

## 3. Indicador (KPI)

```html
<!-- Evita: etiqueta más grande que el dato, sin formato, gris sobre gris -->
<div style="background:#1f2937;color:#6b7280"><span style="font-size:14px">Ingresos totales del mes</span><strong style="font-size:18px;font-weight:400">48200</strong></div>
```
```html
<!-- Prefiere: el dato manda, formato local, delta con texto y color semántico -->
<article class="ui-card"><span class="ui-small">Ingresos</span>
  <span class="ui-num" style="font-size:var(--step-5);font-weight:650;letter-spacing:var(--tracking-display)">$48.200</span>
  <span class="ui-badge" data-tone="success">+12,4 % vs. mes anterior</span></article>
```

## 4. Tabla de datos

```html
<!-- Evita: rejilla completa, números a la izquierda, estados como texto plano -->
<table border="1"><tr><td>Marta</td><td>1240</td><td>ok</td></tr></table>
```
```html
<!-- Prefiere: cabecera sutil, líneas horizontales, cifras a la derecha, badge con color Y texto -->
<div class="ui-table-wrap"><table class="ui-table"><thead><tr><th>Cliente</th><th>Estado</th><th class="is-num">Importe</th></tr></thead>
<tbody><tr><td>Marta Quiroga</td><td><span class="ui-badge" data-tone="success">Pagado</span></td><td class="is-num">$1.240,00</td></tr></tbody></table></div>
```

## 5. Estado vacío

```html
<!-- Evita -->
<p>No data</p>
```
```html
<!-- Prefiere: qué es, qué verás, acción directa -->
<div class="ui-empty"><p class="ui-empty__title">Aún no has creado facturas</p>
<p class="ui-empty__text">Cuando envíes la primera, aquí verás su estado de cobro y los recordatorios automáticos.</p>
<button class="ui-btn ui-btn--primary">Crear factura</button></div>
```

## 6. Botón: estados completos

```css
/* Evita */
.btn { background: linear-gradient(#6366f1,#8b5cf6); transition: all .3s; border: none; }
.btn:hover { transform: scale(1.1); }          /* crece al pasar y no hay :active ni foco */

/* Prefiere */
.btn { transition: transform 100ms var(--ease-out), background-color 200ms var(--ease-out); }
.btn:active:not(:disabled) { transform: scale(.97); }
.btn:focus-visible { box-shadow: var(--ring); }
@media (hover: hover) { .btn:hover { background: var(--accent-hover); } }
```

## 7. Formulario

```html
<!-- Evita: placeholder como etiqueta, error genérico en bloque, valida en la primera tecla -->
<input placeholder="Email"><div style="color:red">Error</div>
```
```html
<!-- Prefiere -->
<div class="ui-field"><label class="ui-label" for="email">Correo electrónico</label>
<input class="ui-input" id="email" type="email" autocomplete="email" aria-describedby="email-msg" required>
<span class="ui-hint" id="email-msg">Recibirá un enlace válido durante 7 días.</span></div>
<!-- Error (al salir del campo): <span class="ui-error" id="email-msg">Falta la @: prueba con nombre@empresa.com</span> -->
```

## 8. Movimiento

```css
/* Evita: todo entra igual, lento y a la vez */
section, .card { animation: fadeUp 1s ease both; }

/* Prefiere: entrada breve y escalonada solo del primer pantallazo; resto estático */
.hero [data-i] { animation: m-enter 240ms var(--ease-out) both; animation-delay: calc(var(--i) * 35ms); }
@media (prefers-reduced-motion: reduce) { .hero [data-i] { animation: none; } }
```

## 9. Jerarquía tipográfica

```css
/* Evita: todo 16 px / 400, gris sobre gris */
h1,h2,p,small { font-size: 16px; font-weight: 400; color: #888; }

/* Prefiere: tres niveles claros y peso antes que color */
h1 { font-size: var(--step-4); font-weight: 650; letter-spacing: var(--tracking-display); }
p  { font-size: var(--step-0); color: var(--ink-2); max-width: 68ch; }
small { font-size: var(--step--1); color: var(--ink-3); }
```

## 10. Qué comparten los buenos ejemplos

1. **Una idea por pantalla:** un foco principal y una acción primaria.
2. **Contenido real:** cifras, nombres y frases específicas del producto.
3. **Restricción:** una paleta corta, un acento, un radio, una escala de espaciado.
4. **Detalle en lo pequeño:** bordes de 1 px, realces interiores, `tabular-nums`, foco visible, estados completos.
5. **Densidad útil:** el espacio agrupa y respira; no se reparte uniformemente.
