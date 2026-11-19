# Identidad TraceAgent: "Hilo"

Estado: propuesta de diseño, solo documento. Etiquetas: **VERIFICADO** (código, script o app en ejecución) e **INFERIDO**. Ningún valor de este documento está aplicado salvo el que indique la Fase 1.

Reproducir los ratios: `node docs/design/scripts/contrast.mjs` (lee solo `packages/client/ui-theme/src/styles/traceagent-tokens.css`, sin dependencias).

## 1. Identidad final

**Posicionamiento.** "El agente trabaja. Tú decides lo que importa. Cada cambio queda a la vista y, si se puede, se revierte."

**Idea central.** TraceAgent se mantiene serena mientras el agente trabaja y se enciende solo ante tres cosas: una decisión que es tuya, una anomalía, o evidencia que merece revisión. Fuera de eso, la pantalla es un lugar tranquilo para leer.

**Personalidad (6).** Serena, precisa, cálida, honesta, reversible, elegante.
**Anti-personalidad.** Chat de consumo; "IA mágica" (neón, degradados morados, orbes, brillos gratuitos); panel de control saturado; frialdad de laboratorio; falsa seguridad (verde sin evidencia).

### Principios (cada uno con una decisión concreta)

1. **Silencio por defecto, evidencia a demanda.** Un turno cerrado es una línea: `Editó 4 archivos · tests ✓ · 12 min`. Decisión: la lista de pasos no se renderiza hasta que el usuario abre el turno.
2. **La UI nunca parece más segura que el agente.** Decisión: sin verificación, el estado se pinta neutro y dice "sin verificar"; el verde solo aparece si hay una verificación registrada (test, lint, build).
3. **Toda acción es reversible o está marcada como irreversible.** Decisión: cada paso lleva uno de dos sellos (`↺ checkpoint` o `irreversible`); un paso sin sello no puede mostrarse en L0 como "hecho".
4. **Calidez en el acabado.** Decisión: radios 6/10/14, borde interior sutil en lugar de sombra pesada, lienzo claro ligeramente cálido, y copy en segunda persona.
5. **Densidad proporcional a la tarea.** Decisión: una conversación corta no activa ningún elemento de misión; el modo se **deduce** del turno (sin herramientas o ≤2 pasos = conversación), no se elige con un interruptor.

### La traza ("el hilo")

- **Forma.** Línea de 2 px en el eje izquierdo, color `--ta-line-3` (neutro). Los nodos son marcas de 8 px sobre la línea; solo los nodos y el tramo activo toman color de estado.
- **Nodos visibles por defecto (4).** Decisión (aprobación/pregunta), edición con checkpoint, verificación (✓/✗), anomalía (reintento, timeout, bucle). Lecturas, búsquedas y comandos inocuos se pliegan en contadores: `14 lecturas · 6 búsquedas`.
- **Niveles.** L0 una línea · L1 nodos clave · L2 todos los pasos · L3 evento crudo (`Trajectory`).
- **Tiempos.** Exactos solo en pasos lentos (>10 s), anómalos o al expandir. Nunca en cada fila.
- **Movimiento.** Nada decorativo; la línea cambia solo cuando hay un estado nuevo.
- **Evaluación crítica.** Una línea de 2 px en *cada* turno de una sesión de 100 turnos forma una "reja" continua que compite con el texto: es ruido, y es el punto débil del borrador. Cambio: el hilo se dibuja **solo en el turno vivo y en los turnos abiertos**; un turno cerrado en L0 muestra un único nodo (punto de estado) sin línea. Así el elemento firma aparece cuando informa y no se repite.

## 2. Qué cambié y por qué

| Borrador | Cambio | Motivo |
| --- | --- | --- |
| "Todo se puede deshacer" | "Cada cambio queda a la vista y, si se puede, se revierte" | Contradice el principio 3: un `git push` o un `rm` fuera del workspace no se deshacen. Prometerlo viola "nunca más seguro que el agente". |
| Hilo en cada turno | Hilo solo en turno vivo/abierto; L0 = un punto | 2 px × N turnos genera ruido repetido (§1). |
| "Modo conversación vs. misión" | Se deduce del turno; sin interruptor | Un tercer concepto junto a Goal y Plan agrava la colisión de vocabulario ("Plan" aparece 3 veces, auditoría parte 1). |
| Personalidad "fiable" | "honesta" | "Fiable" es una promesa; "honesta" describe un comportamiento verificable (principio 2). |
| Ámbar `oklch(0.75 0.14 75)` como color de estado | Dos valores: relleno y texto | Medido: `0.75` sobre canvas claro da 2.17:1, no llega a 3:1 ni como borde. Relleno claro `0.64 0.14 72` (3.31:1) y texto `0.50 0.11 68` (5.90:1). |
| Verde `0.62 0.13 155` | Texto `0.50 0.12 155`; relleno se mantiene | Texto en claro: 3.29:1, falla AA; con `0.50` da 5.42:1. |
| Radios 6/10/14/pill | Se conservan; 4 px desaparece | La auditoría parte 2 listaba 12+ radios; cuatro pasos bastan y es una regla comprobable. |
| Vidrio "muy limitado" en overlays | Se elimina | Hoy `backdrop-filter` está en `OverviewRail.module.css:36,68` (no es overlay efímero) y en `DropOverlay`/`ImageLightbox`. El vidrio sobre texto reduce legibilidad y cuesta GPU; un overlay opaco con borde interior da la misma elegancia. |
| Pulso de estado | Un solo punto, opacidad 1.6 s; con `reduced-motion` queda fijo y el texto dice "Trabajando" | Una animación infinita junto al texto leído debe tener alternativa no animada (WCAG 2.3.3). |
| Calidez | Se concreta en 5 palancas (lienzo cálido, radios, borde interior, copy, movimiento) | El borrador la pedía pero no decía cómo medirla; sin palancas el resultado vuelve a ser frío. |
| Acento teal hue 195 | Se mantiene 195; claro `0.52` | 4.71:1 sobre canvas cálido y 4.91 sobre superficie; `0.52` es el mínimo que cumple. |
| Lienzo claro cálido | Se acepta con croma `0.005` y hue 90 | El oscuro permanece frío (hue 255): papel cálido + grafito frío es coherente porque el croma es casi imperceptible; riesgo: fondos de código tintados (INFERIDO, validar en capturas). |

## 3. Paleta y tokens candidatos (ratios calculados)

Mínimos: texto ≥4.5:1, punto/borde/foco/UI ≥3:1. Ratios del script (VERIFICADO), canvas claro `oklch(0.985 0.005 90)`, oscuro `oklch(0.16 0.008 255)`.

| Rol | Claro | Oscuro | HC claro | HC oscuro |
| --- | --- | --- | --- | --- |
| canvas | `.985 .005 90` | `.16 .008 255` | `.985 .005 90` | `.12 .008 255` |
| surface | `1 0 0` | `.20 .010 255` | `1 0 0` | `.16 .008 255` |
| ink / ink-2 / ink-3 | `.21 .02 255` / `.40 .018` / `.48 .015` | `.96 .006` / `.80 .01` / `.71 .012` | `.10` / `.22` / `.30` | `1 0 0` / `.93` / `.86` |
| accent (teal) | `.52 .125 195` | `.78 .12 195` | `.42 .14 200` | `.88 .12 195` |
| needs-you relleno / texto | `.64 .14 72` / `.50 .11 68` | `.80 .14 78` | `.40 .10 68` | `.90 .14 85` |
| failed | `.55 .19 25` | `.70 .17 25` | `.42 .17 25` | `.80 .17 25` |
| verified relleno / texto | `.62 .13 155` / `.50 .12 155` | `.74 .14 155` | `.38 .11 155` | `.86 .15 155` |
| paused / neutral | `.50 .02 250` | `.72 .02 250` | `.35 .02 250` | `.85 .02 250` |
| line-control | ink α .50 | blanco α .36 | ink α .90 | blanco α .82 |
| focus | `.50 .14 200` | `.82 .12 195` | `.38 .16 255` | `.90 .14 100` |

Riesgo: `low` = neutral mineral, `medium` = needs-you, `high` = failed (carmín); todo estado lleva además forma y etiqueta (no solo color).

| Par | Mín | Claro | Oscuro | HC claro | HC oscuro |
| --- | --- | --- | --- | --- | --- |
| ink / canvas | 4.5 | 16.97 | 17.28 | 19.72 | 20.3 |
| ink / surface | 4.5 | 17.71 | 16.12 | 20.59 | 19.41 |
| ink2 / canvas | 4.5 | 8.81 | 10.39 | 16.58 | 16.52 |
| ink3 / canvas | 4.5 | 6.26 | 7.55 | 13.05 | 13.27 |
| ink3 / surface | 4.5 | 6.53 | 7.04 | 13.62 | 12.68 |
| accent / canvas | 4.5 | 4.71 | 10.18 | 6.91 | 14.78 |
| accent / surface | 4.5 | 4.91 | 9.49 | 7.22 | 14.13 |
| onAccent / accent | 4.5 | 4.91 | 10.18 | 7.22 | 14.78 |
| link / canvas | 4.5 | 6.02 | 10.16 | 11.04 | 13.61 |
| needsText / canvas | 4.5 | 5.9 | 10.23 | 9.01 | 14.6 |
| failed / canvas | 4.5 | 5.12 | 6.74 | 8.86 | 9.08 |
| verifiedText / canvas | 4.5 | 5.42 | 8.92 | 8.96 | 14.02 |
| neutral / canvas | 4.5 | 5.73 | 7.84 | 10.81 | 12.86 |
| needsFill / canvas | 3 | 3.31 | 10.23 | 9.01 | 14.6 |
| verifiedFill / canvas | 3 | 3.29 | 8.92 | 8.96 | 14.02 |
| lineControl / canvas | 3 | 3.35 | 3.29 | 13.28 | 13.44 |
| lineControl / surface | 3 | 3.38 | 3.34 | 13.77 | 13.02 |
| focus / canvas | 3 | 4.98 | 11.65 | 9.62 | 15.18 |
| focus / surface | 3 | 5.2 | 10.86 | 10.04 | 14.51 |
| ink4 / canvas (solo disabled) | 3 | 3.49 | 4.17 | 9.58 | 9.46 |

### Estado actual medido (VERIFICADO con el mismo script, `--ta-*` del repo)

Fallan hoy: claro `--ta-ink-4` 3.49, `--ta-accent` 3.73 (3.90 sobre superficie), `--ta-ok` 3.26, `--ta-line-4` 1.50 (borde de control); oscuro `--ta-ink-4` 4.14, `--ta-line-4` 1.81; alto contraste claro `--ta-ok` 3.26; **alto contraste oscuro `--ta-link` 1.67**: el bloque `body[data-ta-contrast='high']` (`traceagent-tokens.css:153-167`) pone `--ta-link` claro y el bloque oscuro HC (`:169-181`) no lo redefine, así que en oscuro+HC el enlace queda casi invisible (INFERIDO por cascada, se confirma en la app en el ítem 1). Esto contradice la auditoría parte 1, que afirmaba `line-4` ≥3:1.

## 4. Tipografía, forma, movimiento

**Tipografía.** Inter Variable (interfaz) y JetBrains Mono Variable (código, rutas, hashes, métricas). Escala: 11 / 12 / 13 / 14 / 15 (lectura) / 17 / 22 px; interlineado 16/18/20/22/24/24/30. Medida de lectura 68–74ch. `font-variant-numeric: tabular-nums` en métricas, tiempos y contadores. Sin tamaños fraccionarios: hoy el DOM vivo tiene `11.375px` y `12.25px` (VERIFICADO), producto de `--ta-density`.

**Forma y profundidad.** Radios: `6` (controles, filas), `10` (tarjetas, bloques de código), `14` (compositor, modales, hojas), `pill` (solo contadores e interruptores). Elevación 1: `0 1px 2px oklch(.2 .03 265/.06)`; elevación 2 (overlays): `0 8px 24px -6px oklch(.2 .03 265/.14)`. Volumen con borde interior: `inset 0 1px 0 oklch(1 0 0/.55)` en claro y `/.06` en oscuro. Sin vidrio, sin fondos animados, sin manchas decorativas.

**Movimiento (5, 3 curvas).** Aparecer (fade 180 ms), plegar/desplegar (altura 280 ms), pulso de estado (1 punto, 1.6 s), hoja de atención (needs-you entra una vez, 280 ms), confirmación (check 160 ms). Curvas: `standard cubic-bezier(.2,0,0,1)`, `out cubic-bezier(.16,1,.3,1)`, `exit cubic-bezier(.4,0,1,1)`. Sin rebote en acciones destructivas ni en paneles. `prefers-reduced-motion`: cambio instantáneo; el pulso se vuelve punto fijo con texto.

## 5. Voz y microcopy

Un término por concepto: **Turno, Paso, Traza, Aprobación, Checkpoint, Revertir** (sustituye "Restaurar punto" de la parte 1 §9 y alinea la pestaña `Trajectory` a "Traza" en una fase posterior). Cero aproximaciones (`~`, "unos segundos").

| Situación | ES | EN |
| --- | --- | --- |
| Aprobación | Ejecutar `npm run migrate` en `api/`. Se puede revertir. | Run `npm run migrate` in `api/`. Reversible. |
| Error | `npm test` falló (código 1). Ver la salida o reintentar. | `npm test` failed (exit 1). View output or retry. |
| Vacío | Elige un proyecto y cuéntale qué necesitas. | Pick a project and tell it what you need. |
| Éxito | Listo: 4 archivos editados, tests ✓. | Done: 4 files edited, tests ✓. |
| Pausa | Pausado tras el paso 7. Reanuda cuando quieras. | Paused after step 7. Resume anytime. |
| Digest | Mientras no estabas: 47 min, 2 decisiones esperan. | While you were away: 47 min, 2 decisions waiting. |
| Sin verificar | Sin verificar: no se ejecutó ningún test. | Unverified: no tests ran. |
| Irreversible | Esta acción no se puede revertir. | This action can't be reverted. |
| Límite de coste | Alcanzó 5,00 $. Subir el límite o detener. | Reached $5.00. Raise the limit or stop. |
| Reconexión | Conexión perdida. Reintentando en 3 s. | Connection lost. Retrying in 3 s. |
| Bienvenida | Hola. Esto es TraceAgent. | Hi. This is TraceAgent. |
| Conversación | Pregunta lo que quieras. | Ask anything. |

## 6. Marca

- **Nombre del sistema.** "Hilo" funciona como nombre interno y motivo visual (la traza). Riesgo: es español y los plugins de terceros suelen escribir en inglés. Alternativa: "Strand". Recomendación: **Hilo** como nombre del sistema; los prefijos públicos siguen siendo `--ta-*`.
- **Glifo.** Uno solo (`TraceGlyph`), vectorial, `currentColor`; aparece en la marca y en el estado vivo de la sesión, nunca repetido por turno. Hoy `FishLogo.tsx` y `TraceGlyph.tsx` conviven en `ui-primitives/src` y `TraceGlyph.tsx:303-326` usa `#fff` duros (VERIFICADO).
- **`BRAND_GUIDELINES.md:8` ("DSH").** El texto recomienda la abreviatura "DSH" para proyectos de terceros (VERIFICADO). **Texto de reemplazo propuesto, no aplicado:** "Si quieres indicar que tu proyecto funciona con TraceAgent, usa «<nombre> para TraceAgent» o «<nombre> (plugin de TraceAgent)». No uses abreviaturas ni marcas que sugieran respaldo oficial."

## 7. Dos direcciones alternativas

| | **Hilo** (recomendada) | **Cuaderno** | **Instrumento** |
| --- | --- | --- | --- |
| Idea | Calma + traza discreta | Registro editorial, papel y tipografía con serifa en titulares | Banco de instrumentación (parte 1): denso, cifras exactas |
| Pros | Equilibrio calidez/precisión; menos ruido | Muy distintiva y cálida; lectura larga cómoda | Máxima precisión; ideal para depurar |
| Contras | Menos diferenciación visual inmediata | Serifa choca con código y paneles; costo de fuentes | Fría, densa; choca con el pedido de suavidad |
| Riesgo | Hilo demasiado sutil pasa desapercibido | Parecerse a una app de notas | Parecer cabina saturada |

Recomendación: Hilo, tomando de Instrumento la regla de cifras exactas en L2/L3.

## 8. Tres pantallas (estructura)

**8.1 Sesión larga con turno cerrado en L0**
```
┌ Sidebar ┐ ┌ Sesión: Migrar auth ──────────────────────  ● Trabajando · paso 9 ┐
│ ...     │ │ Tú · 10:02  Migra auth a tokens de sesión                          │
│         │ │ ● Editó 4 archivos · tests ✓ · 12 min                      ▸ abrir │
│         │ │ Tú · 10:20  Añade pruebas de expiración                            │
│         │ │ │ ◇ Decisión: ¿subir TTL a 24 h?   [Sí] [No]  recomendado: Sí      │
│         │ │ │ ● Editó src/auth.ts  ↺ checkpoint                                │
│         │ │ │ 14 lecturas · 6 búsquedas                                        │
│         │ │ ▌ Escribiendo…                                                     │
│         │ │ [ compositor ]                              Coste 0,62 $ / 5 $     │
└─────────┘ └────────────────────────────────────────────────────────────────────┘
```
El hilo (│) solo recorre el turno vivo; el turno cerrado es un punto + una línea.

**8.2 Aprobación en móvil (3 toques)**
```
┌──────────────────────────┐
│ ◇ Necesita tu decisión   │  toque 1: abrir
│ Ejecutar                 │
│  npm run migrate         │
│ en api/ · riesgo medio   │
│ ↺ Revertible (checkpoint)│
│ [ Rechazar ] [ Permitir ]│  toque 2: Permitir (≥44 px)
│ ☐ Recordar en esta sesión│  toque 3: opcional
└──────────────────────────┘
```

**8.3 Modo conversación corta**
```
┌ Nueva conversación ───────────────────────┐
│ Tú   ¿Qué hace `useChat`?                 │
│ Agente  Es el hook que lee el store…      │
│ [ Pregunta lo que quieras…        Enviar ]│
└───────────────────────────────────────────┘
```
Sin hilo, sin barra de coste, sin L0: no hubo pasos.

## 9. Riesgos y preguntas abiertas

1. ¿Se acepta que "Revertir" convive con acciones marcadas "irreversible"? *Suposición: sí, y es el núcleo de la confianza.*
2. ¿El lienzo claro cálido (hue 90) se acepta sin ver código tintado? *Suposición: sí, a validar con capturas en Fase 2.*
3. ¿Nombre "Hilo" público o interno? *Suposición: interno; público sigue siendo TraceAgent.*
4. ¿Se retira el vidrio de `OverviewRail`? *Suposición: sí, en fase posterior (fuera de Fase 1).*
5. ¿Renombrar la pestaña `Trajectory` a "Traza"? *Suposición: sí, junto con el glosario, en fase posterior.*
