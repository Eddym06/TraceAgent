# Identidad TraceAgent: "Hilo"

Estado: propuesta de diseño, solo documento. Etiquetas: **VERIFICADO** (código, script o app en ejecución) e **INFERIDO**. Ningún valor de este documento está aplicado salvo el que indique la Fase 1.

Reproducir los ratios: `node docs/design/scripts/contrast.mjs` (lee solo `packages/client/ui-theme/src/styles/traceagent-tokens.css`, sin dependencias).

## 0. Definición vigente (2026-11-20)

Esta sección fija la identidad completa y prevalece sobre cualquier frase posterior del documento que la contradiga (las contradicciones se corrigieron donde se detectaron: vidrio, efectos y movimiento).

### 0.1 Qué significa TraceAgent

"Trace" tiene dos lecturas y las dos son del producto. **Rastro:** lo que el agente hizo queda registrado, es navegable y se puede revertir. **Trazar:** el agente traza un camino y lo recorre solo. La traza es el rasgo firma y la razón por la que se puede confiar en la autonomía, pero no es la identidad entera.

**Posicionamiento:** el agente que trabaja solo, con elegancia y a la vanguardia, y en el que puedes confiar porque todo queda trazado.

### 0.2 Los seis pilares

1. **La traza.** Elemento firma. Resumen calmado por defecto, detalle a un gesto de distancia; sirve para confiar, no para llenar la pantalla.
2. **Modernidad, suavidad y elegancia.** Estética profunda: profundidad, materia, luz y movimiento bien diseñados. El lujo está en la precisión y en efectos modernos, suaves y coherentes, no en la ausencia de efectos.
3. **Calidad premium de élite en cada detalle.** Estados vacíos, errores, carga, móvil y teclado reciben el mismo cuidado que la pantalla principal.
4. **Funcionalidad real de punta a punta.** Del primer arranque a la revisión final, sin callejones sin salida.
5. **Autonomía máxima supervisable.** El uso real de un agente es dejarlo trabajar solo durante largos periodos; la conversación corta es el caso ligero. La interfaz se diseña para supervisar por excepción.
6. **Vanguardia agéntica pura.** Funciones que ayudan de verdad al usuario o al agente, no adornos: más profundas que el control básico (§0.5).

**Tensión central.** Autonomía, elegancia y transparencia compiten. Se resuelve así: la interfaz se calma mientras todo va bien y se enciende solo ante una decisión, una anomalía o evidencia que revisar; la traza es lo que hace seguro dejar al agente solo.

### 0.3 Efectos y animación: criterios en lugar de prohibiciones

Se permiten animaciones, profundidad, vidrio, luz y fondos vivos. Dan elegancia y un rasgo propio; un ejemplo es la tarjeta de sugerencia de la pantalla de inicio, que es a la vez estética y útil. Un efecto entra si cumple los siete criterios:

1. **Propósito:** informa, orienta, confirma o da profundidad a la jerarquía. Lo que solo estorba queda fuera.
2. **Moderno y bien diseñado:** curvas y duraciones coherentes con el vocabulario de movimiento; nada exagerado, ni rebotes en acciones destructivas.
3. **Suave:** transiciones de 140 a 420 ms; los efectos ambientales, lentos y de baja amplitud.
4. **Rápido de verdad:** se anima `transform` y `opacity`; el desenfoque (`backdrop-filter`) se limita a superficies pequeñas o efímeras y se mide.
5. **Legible:** ningún efecto baja el contraste del texto por debajo de AA (el script `docs/design/scripts/contrast.mjs` lo comprueba).
6. **Accesible:** con `prefers-reduced-motion` el estado cambia sin movimiento, y siempre existe una alternativa no animada del significado.
7. **Coherente:** usa tokens de movimiento, color y profundidad del sistema, nunca valores sueltos.

### 0.4 Cómo lo percibe el usuario

La medida de calidad es lo que el usuario ve, cómo lo percibe y cómo lo asimila.

- **Primera impresión (menos de 5 s):** sensación de profundidad, calma y modernidad; el siguiente paso es obvio.
- **Lectura:** una cosa importante a la vez; la jerarquía se entiende sin leer.
- **Movimiento:** el cambio de estado se ve nacer y asentarse; nada salta ni se teletransporta (ver §13).
- **Control:** el usuario siempre sabe qué hace el agente, qué espera de él y cómo deshacerlo.
- **Aprendizaje:** el sistema se descubre usándolo (paleta de acciones, atajos, sugerencias), sin manual.

### 0.5 Vanguardia agéntica: más allá del control básico

Candidatas a evaluar, todas con un beneficio funcional comprobable (cada una pasa por valor, riesgo y complejidad como en §10):

- **Vista previa de intención:** antes de actuar, qué archivos tocará y con qué cambios (diff en seco), con aprobar o ajustar.
- **Explicación por acción:** "¿por qué hiciste esto?" respondida desde la traza, a un clic.
- **Línea de tiempo reversible:** deshacer a cualquier punto de la sesión, con la traza como mapa.
- **Plan editable:** el usuario reordena, quita o añade pasos y el agente continúa sin perder contexto.
- **Trabajo en paralelo visible:** subagentes y rutas alternativas comparables lado a lado.
- **Contexto vivo:** qué sabe el agente del proyecto (memoria, convenciones) visible y editable.
- **Autoverificación como evidencia:** pruebas, linter y build presentados como pruebas antes de declarar éxito.
- **Supervisión móvil:** aprobar, redirigir o pausar desde el teléfono en pocos toques.
- **Sugerencias que ahorran trabajo:** siguiente paso propuesto y arrancable con un gesto, como la tarjeta de inicio.
- **Agente que lee el sistema de diseño:** el agente genera UI con los tokens del sistema.

### 0.6 El sistema de diseño propio

Hilo es el sistema de diseño de TraceAgent: fundamentos (color OKLCH, tipografía, espaciado, forma, profundidad, movimiento) expresados como design tokens, tokens del dominio agéntico (estados y riesgo), componentes, un contrato para plugins, versionado, lint y un catálogo ligero. Los prefijos públicos siguen siendo `--ta-*`. La arquitectura de plugins lo favorece: un plugin que usa solo tokens públicos hereda tema, movimiento y accesibilidad. Hoy existe el diseño y una capa de tokens parcial; lo demás se construye por fases (§14).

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
| Vidrio "muy limitado" en overlays | **Revisado el 2026-11-20: se conserva bajo criterios** (sección 0.3) | La primera versión lo eliminaba por legibilidad y coste de GPU. La dirección vigente admite efectos modernos y suaves si pasan los siete criterios (propósito, diseño, suavidad, rendimiento medido, contraste AA, reduced-motion, tokens). Hoy `backdrop-filter` está en `OverviewRail.module.css:36,68`, `DropOverlay` e `ImageLightbox`; se evalúa caso por caso, no se retira en bloque. |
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

**Forma y profundidad.** Radios: `6` (controles, filas), `10` (tarjetas, bloques de código), `14` (compositor, modales, hojas), `pill` (solo contadores e interruptores). Elevación 1: `0 1px 2px oklch(.2 .03 265/.06)`; elevación 2 (overlays): `0 8px 24px -6px oklch(.2 .03 265/.14)`. Volumen con borde interior: `inset 0 1px 0 oklch(1 0 0/.55)` en claro y `/.06` en oscuro. El vidrio, la luz y los fondos vivos se admiten bajo los criterios de la sección 0.3; lo decorativo que no informa ni mejora la lectura queda fuera.

**Movimiento (vocabulario base de 5, 3 curvas; se admiten más si cumplen la sección 0.3).** Aparecer (fade 180 ms), plegar/desplegar (altura 280 ms), pulso de estado (1 punto, 1.6 s), hoja de atención (needs-you entra una vez, 280 ms), confirmación (check 160 ms). Curvas: `standard cubic-bezier(.2,0,0,1)`, `out cubic-bezier(.16,1,.3,1)`, `exit cubic-bezier(.4,0,1,1)`. Sin rebote en acciones destructivas ni en paneles. `prefers-reduced-motion`: cambio instantáneo; el pulso se vuelve punto fijo con texto.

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
- **`BRAND_GUIDELINES.md:8` ("TA").** El texto recomienda la abreviatura "TA" para proyectos de terceros (VERIFICADO). **Texto de reemplazo propuesto, no aplicado:** "Si quieres indicar que tu proyecto funciona con TraceAgent, usa «<nombre> para TraceAgent» o «<nombre> (plugin de TraceAgent)». No uses abreviaturas ni marcas que sugieran respaldo oficial."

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
4. ¿Qué hacemos con el vidrio de `OverviewRail`? *Suposición: se evalúa con los criterios de la sección 0.3 (contraste y coste medidos) y se conserva si pasa.*
5. ¿Renombrar la pestaña `Trajectory` a "Traza"? *Suposición: sí, junto con el glosario, en fase posterior.*

---

# Ampliación: funciones agénticas, narración, sistema Hilo, modos y hoja de ruta

Solo diseño. No se implementa nada de las secciones 10 a 15. Etiquetas: **VERIFICADO** (código o app, 2026-11-19) e **INFERIDO**. Lo que toca `agent-loop` o ambos SDK (regla de `AGENTS.md`: "Both SDKs project the loop") requiere un diseño aparte y se marca **[LOOP/SDK]**.

Valores aplicados en la Fase 1 (rama `ta/fase1-fundamentos`) que difieren de la tabla de la sección 3: acento claro `oklch(0.50 0.125 200)` (la tabla decía `0.52 … 195`: `0.52` cumple sobre canvas y superficie 1, pero queda en 4.4 sobre `surface-3`/`accent-soft`, y el spec del repo exige 4.5 en las cuatro superficies); `--ta-ink-4` claro `0.53` y oscuro `0.645` (la tabla lo trataba como solo-decoración; el repo lo usa como texto de pie y por eso se subió a 4.5:1). El tono `195` se pospone: es un cambio de marca, no de contraste.

## 2.1 Qué cambié y por qué (secciones 10–15)

| Punto del encargo | Decisión | Motivo |
| --- | --- | --- |
| Modo misión como función nueva | **Descartado como concepto**; se amplía `GoalBar` | Ya existen Goal (`ui-goal/src/client/GoalBar.tsx`, pausa en `ui-goal/src/client/index.ts:112`) y modo Plan. Un tercer término agrava la colisión de vocabulario. "Misión" queda como Goal con criterios de éxito y presupuesto. |
| Dial de 3 niveles por riesgo | Se conserva, pero **extiende `PermissionSelect`**, no añade un control | El compositor ya tiene `Full access` y un interruptor de sandbox (VERIFICADO en la app). Dos controles de autonomía serían contradictorios. |
| Límites con aviso al 80 % | Se conserva; aviso **una vez**, sin modal | Evita la fatiga de alertas. El corte duro vive en `packages/guard` (plugin), no en el bucle. |
| Pausar/reanudar turno | Se conserva, marcado **[LOOP/SDK]** | Solo existe pausa de Goal (VERIFICADO). Pausar un turno exige un punto de suspensión en `agent-loop`. |
| Bandeja de decisiones | **Reducida a dos etapas**: primero aprobaciones simultáneas (solo UI), luego preguntas no bloqueantes **[LOOP/SDK]** | Hoy `QuestionComposer` y `ApprovalPanel` son bloqueantes. Agrupar sin cambiar el bucle solo sirve para aprobaciones paralelas (subagentes). |
| Digest | Se conserva; se calcula **en el cliente** desde el log de sesión | La regla "model-visible ⟺ logged" garantiza que el log contiene todo; no hace falta backend. |
| Autoverificación visible | Se conserva con **etiqueta "inferida"** hasta que haya evento propio | Detectar `test`/`lint`/`build` por el comando es heurística; mostrarla como verde violaría el principio 2. |
| Aprobación móvil en 3 toques | Se conserva; la hoja es solo UI, el push es backend | Hoy solo hay `Notification` del navegador (`ui-jobs/src/client/index.ts:40,130,154`), sin service worker (VERIFICADO). |
| Costes en USD | Se conserva como **estimado** | Existe `packages/llm/token-meter` con precios por ruta (VERIFICADO en sus tests); falta confirmar que el precio de texto llega al cliente (INFERIDO). |
| Checkpoints y reversión | **No es función nueva**: se unifica lo existente | Existen `EditedFilesDock` (Keep/Undo), `CheckpointTree`, el pill `No rewind` (captura) y el almacén de checkpoints de la app. |
| Lista jerárquica de subagentes | Se reduce a un **panel plano con indentación** en el Overview | `SubagentHeaderLineage.tsx` ya resuelve el linaje en la cabecera. |
| "Agentes que leen los tokens" | Se convierte en un entregable concreto (§12.8) | Es barato y evita que un agente invente colores. |

## 10. Funciones agénticas de vanguardia

Columnas: **V**alor · **R**iesgo · **C**omplejidad. Valores: A(lto) M(edio) B(ajo).

### 10.1 Resumen

| # | Función | V | R | C | Cambia loop/SDK |
| --- | --- | --- | --- | --- | --- |
| 1 | Goal ampliado ("misión") | A | B | M | Contrato de Goal: probable SDK |
| 2 | Dial de autonomía por riesgo | A | M | M | No (política en `interaction/permission`) |
| 3 | Límites tiempo/pasos/coste + aviso 80 % | A | B | M | No (plugin en `guard`) |
| 4 | Pausar/reanudar turno | A | M | A | **Sí** |
| 5 | Bandeja de decisiones | A | M | M → A | Etapa 1 no; etapa 2 **sí** |
| 6 | Digest | A | B | M | No |
| 7 | Autoverificación visible | A | B | M | No (heurística); evento propio **SDK** |
| 8 | Aprobación móvil en 3 toques | A | B | B (UI) / A (push) | Push: backend nuevo |
| 9 | Costes en USD | M | B | B | No |
| 10 | Checkpoints y reversión unificados | A | B | B | No |
| 11 | Subagentes en panel jerárquico | M | B | B | No |

### 10.2 Detalle por función

Para cada una: dónde encaja (archivos reales), backend/eventos y estado en la trayectoria.

**1. Goal ampliado.** Un objetivo con criterios de éxito comprobables y presupuesto reutiliza lo que el usuario ya conoce. Riesgo: criterios ambiguos producen un falso "hecho"; cada criterio se marca *verificado* solo con evidencia (§10.7). Encaja en `ui-goal/src/client/GoalBar.tsx` (`phase.paused` y `action.pause` ya existen en `ui-goal/src/client/locales.ts:10,16`). Backend: `ctx.remote.goals.*` existe; añadir `criteria` y `budget` cambia el contrato de Goal (probable **SDK**, INFERIDO). Trayectoria: el Goal es un nodo de decisión al fijarse y una verificación al cerrarse.

**2. Dial de autonomía.** Tres niveles: *Paso a paso* (pregunta antes de escribir o ejecutar), *Guiada* (pregunta riesgo medio y alto), *Autónoma* (solo riesgo alto). Riesgo alto siempre pasa por `ApprovalGate`. Encaja en `ui-conversation/src/client/skeleton/PermissionSelect.tsx` y `ui-approval/src/client/ApprovalPanel.tsx`. Backend: la decisión se aplica en la operación que la toma (`packages/AGENTS.md`: "Enforce a decision in the operation that makes it"), en `packages/interaction`; nunca solo ocultando botones. Trayectoria: cada aprobación omitida por el dial se registra como "auto-aprobada · nivel Guiada" para que la traza no mienta.

**3. Límites con aviso al 80 %.** Tres contadores (tiempo, pasos, coste). Al 80 %, una línea ámbar única en la barra de estado ("Coste 4,00 $ de 5 $"); al 100 %, el turno se detiene en un punto seguro. Encaja en `ui-chat/src/client/chat/StatsPills.tsx` y `GoalBar.tsx`. Backend: plugin en `packages/guard` (aloja `loop-hygiene` y `tool-timeout`). Detenerse reutiliza el abort existente (`packages/core/agent-loop/src/tool-calls.ts` maneja `aborted`), por lo que el límite duro no exige pausar, solo abortar con motivo; evento nuevo aditivo con `ignorable: true`.

**4. Pausar/reanudar turno [LOOP/SDK].** Hoy: Stop (abort) y steering (`pendingSteering`, `ChatView.tsx` ~861, VERIFICADO). Pausar es distinto: suspende entre herramientas, conserva contexto y permite editar antes de reanudar. Requiere un estado `paused` en el turno, eventos de pausa y reanudación (no `ignorable`, porque cambian lo que el cliente debe mostrar, con posible bump de `SESSION_FORMAT_VERSION` según el mecanismo de versión) y proyección en los SDK de TypeScript y Python. **Diseño aparte obligatorio**; hasta entonces el botón *Pausar* no se muestra (no se finge).

**5. Bandeja de decisiones.** Etapa 1 (solo UI): agrupar aprobaciones simultáneas de subagentes paralelos con recomendación por defecto. Etapa 2 **[LOOP/SDK]**: preguntas no bloqueantes; el agente sigue con la rama independiente. Encaja en un `DecisionTray` sobre el compositor, en el hueco que hoy comparten `ui-conversation/src/client/skeleton/TodoPanel.tsx`, `queue/QueueDock.tsx` y `ui-chat/src/client/chat/EditedFilesDock.tsx` (presupuesto vertical único). Riesgo: decisiones acumuladas pueden dejar al agente esperando horas; mitigación: contador visible y recordatorio por notificación.

**6. Digest.** Al volver (inactividad >5 min o pestaña oculta), una tarjeta con hecho, verificado, esperando, falló, reversible y coste. Backend: ninguno; se proyecta desde el log y guarda `lastSeenSeq` por cliente en almacenamiento local. Encaja en la cabecera de sesión y en `ui-jobs`. Trayectoria: enlaza a nodos L1 por número de turno.

**7. Autoverificación visible.** Estado *sin verificar* por defecto; pasa a ✓/✗ cuando un comando reconocido (`test`, `lint`, `build`, `typecheck`) termina con su código de salida; etiqueta "inferida del comando" hasta que exista un evento `verification` **[SDK]**. Encaja en `ui-chat/src/client/chat/TurnTailNodeView.tsx`.

**8. Aprobación móvil en 3 toques.** Pantalla en §8.2. La hoja es UI; el push requiere service worker y Web Push (VAPID) en backend: no existe hoy (VERIFICADO).

**9. Costes en USD.** Siempre "estimado"; tabla de precios por modelo desde `Config` (regla "no hardcoded tunables"), mostrada en `StatsPills.tsx` y `TurnUsagePanel.tsx`. Backend: `packages/llm/token-meter` modela precios; falta verificar que el evento de uso lleve modelo y tokens por tipo (INFERIDO).

**10. Checkpoints y reversión.** Una sola gramática: cada paso editor lleva `↺` (checkpoint) o `irreversible`. Unifica `EditedFilesDock`, `ui-trajectory/src/client/CheckpointTree.tsx` (confirmación inline en lugar de `window.confirm`) y el pill `No rewind`.

**11. Subagentes jerárquicos.** Panel plano con indentación y estado (`running/waiting/done/failed`) en el Overview; reutiliza el linaje de `ui-subagent/src/client/SubagentHeaderLineage.tsx`.

### 10.3 Wireframes

**Dial de autonomía (extiende el selector de acceso)**
```
[ ◐ Guiada ▾ ]  Tiempo 12/60 min · Pasos 41/200 · Coste 1,94 $ / 5 $
   ┌───────────────────────────────────────────────────────────────┐
   │ ○ Paso a paso   Pregunta antes de escribir o ejecutar         │
   │ ● Guiada        Pregunta riesgo medio y alto                  │
   │ ○ Autónoma      Solo se detiene ante riesgo alto              │
   │ ───────────────────────────────────────────────────────────── │
   │ Límites   Tiempo [60 min]  Pasos [200]  Coste [5,00 $]        │
   │ Avisar al [80 %]   Al llegar al límite: [Parar ▾]             │
   │ Riesgo alto (borrar, red, fuera del proyecto): siempre pregunta│
   └───────────────────────────────────────────────────────────────┘
```
**Bandeja de decisiones**
```
┌ 3 decisiones esperan · el agente sigue con el resto ─── [Decidir todas] ┐
│ ◇ Instalar zod@3 (+1 dependencia)      recomendado: Sí       riesgo bajo│
│    ( Sí )  ( No )  ( Más tarde )                                        │
│ ◇ Migrar users.age a integer           recomendado: Sí  ↺ checkpoint    │
│ ◇ Borrar legacy/ (14 archivos)         sin recomendación    riesgo alto │
│    [ Ver archivos ]  ( Borrar con checkpoint )  ( Mantener )            │
└─────────────────────────────────────────────────────────────────────────┘
```
**Digest**
```
┌ Mientras no estabas · 47 min ───────────────────────────────────────────┐
│ ● Hecho         Refactor de auth · 9 archivos · +212 −88                │
│ ✓ Verificado    tests 142/142 · lint ok          (inferido del comando) │
│ ◇ Esperan       2 decisiones                        [Abrir bandeja]     │
│ ✕ Falló         1 intento (npm install), reintentado                    │
│ ↺ Reversible    6 checkpoints · coste 1,94 $ de 5 $                     │
│ [ Revisar cambios ]   [ Continuar ]   [ Deshacer todo ]                 │
└─────────────────────────────────────────────────────────────────────────┘
```
**Barra de pausa y redirección (solo cuando exista pausa [LOOP/SDK])**
```
● Trabajando · Editando src/auth.ts · 2:14     [ ⏸ Pausar ] [ ↳ Redirigir ] [ ■ Parar ]
↓ al pausar
⏸ Pausado tras el paso 7 · nada en curso        [ ▶ Reanudar ] [ ✎ Editar instrucción ]
```

## 11. Narración de avance

**Objetivo.** El usuario entiende el progreso sin leer pasos y sin que la pantalla se mueva. El avance es un nodo de **una línea**, no un mensaje.

**Nodo `Avance`.** Texto de hasta 90 caracteres, un verbo en pasado y un dato medible: `Autenticación migrada · 9 archivos`, `Pruebas en verde · 142/142`, `Cambio de enfoque: sesiones en lugar de JWT`, `Bloqueado: falta DATABASE_URL`.

**Hitos que lo generan (solo cuatro).** Fase del plan completada (`todo_write`), verificación cerrada (§10.7), cambio de enfoque (el agente reintenta con otra estrategia) y bloqueo.

**Verbosidad** (Ajustes, `packages/settings`): *Callado* (solo bloqueo y fin), *Normal* (los cuatro hitos), *Detallado* (añade avances por subtarea). Por defecto *Normal*.

**Reglas anti-ruido.**
1. Máximo un avance cada 20 s por turno; los que llegan antes se **fusionan** en el último (`Pruebas en verde · 142/142` reemplaza a `Ejecutando pruebas`).
2. Un avance idéntico al anterior no se emite.
3. Nunca por token ni por herramienta.
4. En L0 se pliega: el turno cerrado muestra solo el último avance como subtítulo.

**Accesibilidad.** Una única región `aria-live="polite"` por sesión, actualizada **solo al cambiar de fase**, nunca por token ni por subtarea; no se duplica con `ConnectionIndicator` (que hoy anuncia dos veces, auditoría parte 1). Con `prefers-reduced-motion` el avance cambia sin transición.

**Móvil.** Una línea bajo la tira viva, con elipsis; tocar abre el texto completo; no se apila.

**Digest.** Los avances forman la lista cronológica del digest (`Hecho`, `Verificado`, `Bloqueo`) sin leer pasos.

**¿Exige cambios en el prompt o en los eventos?** Dos opciones.

- *A (primero; sin prompt ni evento nuevo)*: derivar los avances de eventos existentes (`todo_write` completado, resultado de un comando de verificación, reintento tras error). Costo en tokens: cero.
- *B*: herramienta `report_progress` que el modelo llama en los hitos. Cambia el prompt y las herramientas, el resultado queda en el log (cumple "model-visible ⟺ logged") y toca el contrato de herramientas **[SDK]**; añade tokens por turno (se documentan con el formato "Model Experience" de los README de paquete) y puede afectar la caché del prefijo.

Decisión: empezar con A; B solo si A resulta pobre en tareas sin plan.

## 12. Sistema de diseño Hilo

### 12.1 Tres capas de tokens

| Capa | Prefijo | Quién la usa | Ejemplo |
| --- | --- | --- | --- |
| Globales (valores) | `--ta-ref-*` | solo el sistema | `--ta-ref-teal-500: oklch(.5 .125 200)` |
| Semánticos (públicos para plugins) | `--ta-*` | plugins y componentes | `--ta-ink`, `--ta-accent`, `--ta-line-control`, `--ta-focus-ring`, `--ta-on-accent` |
| De componente | `--ta-<comp>-*` | privados; pueden romperse sin aviso | `--ta-approval-gate-edge` |

La capa semántica `--ta-*` ya existe en `packages/client/ui-theme/src/styles/traceagent-tokens.css` y la heredada `--dsw-*` se redefine a partir de ella (VERIFICADO, y su spec lo comprueba). Faltan la capa de referencia y los tokens de componente.

### 12.2 Contrato para plugins

1. Un plugin usa solo tokens semánticos públicos (lista generada en `docs/design/TOKENS.md`).
2. No define colores literales; un gate de lint lo comprueba.
3. No fija `outline` de foco ni tamaños de fuente menores de 11 px.
4. Usa las primitivas de `@eddym06/traceagent-client-ui-primitives` para los controles.
5. Cada plugin con UI aporta una captura de referencia en las cuatro paletas.

### 12.3 Versionado y deprecación (semver de tokens)

- *Patch*: cambia un valor sin cambiar su rol (por ejemplo `--ta-accent` de `.58` a `.50` para cumplir AA).
- *Minor*: añade un token o alias.
- *Major*: elimina o renombra un token público.
- Un token se declara `deprecated` con fecha; vive **dos versiones menores** como alias y emite una advertencia de consola en desarrollo; se retira en la siguiente mayor. La capa `--dsw-*` nunca se elimina en una menor.

### 12.4 Migración `--dsw-*`/`--ds-*` a `--ta-*`

Medido: 2 507 usos de `var(--dsw-*)`, 96 de `var(--ds-*)` y 308 de `var(--ta-*)` en `packages/client` (VERIFICADO con `tgrep`, antes de la Fase 1). La capa de compatibilidad **ya contiene el mapa** (bloque `--dsw-alias-*: var(--ta-*)` de `traceagent-tokens.css`), así que el codemod se genera leyendo ese bloque.

1. **Codemod** (`docs/design/scripts/migrate-dsw-tokens.mjs`, solo Node, sin dependencias): reescribe `var(--dsw-alias-X)` a `var(--ta-Y)` cuando el alias mapea a un único `--ta-Y`; lista los alias sin mapa único para decisión manual. Los alias que no están definidos en ninguna hoja (hallados en la Fase 1: `--dsw-alias-label-danger`, `--dsw-alias-surface-overlay`, `--dsw-alias-state-warning-primary`) se marcan como errores, no se migran.
2. **Por paquete**, un commit por paquete, con el test del paquete como red.
3. **Gate de trinquete**: el recuento de `--dsw-*` solo puede bajar.
4. **Retirada**: la capa de compatibilidad se mantiene hasta que el recuento sea 0 y los plugins externos conocidos migren; propuesta: dos versiones menores después (SUPOSICIÓN, a fijar con el dueño).

### 12.5 DTCG y generador propio (decisión tomada)

Decisión tomada tras completar la migración de tokens: `docs/design/scripts/export-dtcg.mjs` exporta los tokens en formato W3C Design Tokens (`$type`, `$value`, alias `{ref.*}` y `{semantic.*}`) hacia `tokens/hilo.tokens.json` leyendo directamente `traceagent-tokens.css` y `traceagent-brand.css`, con salida determinista comprobada por prueba automatizada. Se descarta incorporar Style Dictionary (dependencia no aprobada que además duplicaría la transformación que el generador propio cubre sin dependencias externas, en línea con `AGENTS.md`). La documentación legible (`docs/design/TOKENS.md`) se genera igualmente con `docs/design/scripts/gen-tokens-doc.mjs` y ambos comandos admiten `--check` para validar frescura.

### 12.6 Catálogo, lint y regresión visual

- **Catálogo ligero**: ruta interna `?catalog` en `apps/web` (`apps/web/src/catalog/`) con carga perezosa que renderiza las primitivas en sus estados y alterna las cuatro paletas vía atributos DOM sin persistir en preferencias.
- **Lint CSS**: `stylelint.config.mjs` + `docs/design/scripts/lint-css.mjs` (`pnpm run lint:css`) con línea base en `docs/design/stylelint-baseline.json` contra literales hex, `border-radius` en px y `outline` fijo, junto con `verify-client-ui-i18n`.
- **Regresión visual**: `docs/design/scripts/visual-regression.mjs` levanta un servidor aislado en el puerto `3190`, captura las 6 secciones de `?catalog` en 4 paletas y 2 anchos (`1440`, `390`) con Playwright y compara vía `pixelmatch`/`pngjs` contra `docs/design/visual-baseline/` (`--update` actualiza la base).

### 12.7 Componentes insignia (API y estados)

```ts
type TurnId = string
type Risk = 'low' | 'medium' | 'high'
type StepState = 'running' | 'waiting' | 'blocked' | 'done' | 'failed'

// TraceThread: el hilo. Dibuja solo los nodos clave por defecto.
interface TraceThreadProps { turnId: TurnId; level: 0 | 1 | 2 | 3; onLevelChange(level: 0 | 1 | 2 | 3): void }
//   estados: collapsed (L0) · key-nodes (L1) · all-steps (L2) · raw (L3) · live

// ApprovalGate: aprobación.
interface ApprovalGateProps {
  tool: string; target: string; risk: Risk; reversible: boolean
  recommendation?: 'allow' | 'deny'
  onDecide(decision: 'allow-once' | 'allow-session' | 'deny'): void
}
//   estados: pending · deciding · allowed · denied · auto (permitida por el dial)

// AutonomyDial: extiende PermissionSelect.
interface AutonomyDialProps {
  level: 'stepwise' | 'guided' | 'autonomous'
  limits: { minutes?: number; steps?: number; usd?: number }
  warnAt: number
}

// También: DecisionTray, Digest, ProgressNote (Avance), CheckpointMark, AgentMap, DiffReview.
```
Cada componente documenta sus estados (default, hover, focus-visible, active, disabled, loading, error, empty, selected), su tamaño mínimo (24 px; 44 px en móvil) y los tokens públicos que consume.

### 12.8 Cómo un agente de IA lee los tokens al generar UI

1. `tokens/` en DTCG como fuente legible por máquina.
2. `docs/design/TOKENS.md` generado, de no más de 200 líneas: roles, valores, ratios y "usa X, no Y".
3. Una skill del repo (`.agents/skills/traceagent-ui-tokens`, siguiendo las skills existentes) que ordena leer `TOKENS.md` antes de escribir CSS.
4. El lint cierra el bucle: un color literal falla con el nombre del token sugerido.
5. Verificación: `docs/design/scripts/contrast.mjs` ya calcula ratios entre tokens y sale con código 1 si un par no cumple.

## 13. Modo conversación frente a misión: sin salto de layout

**Problema.** Si la regla "2 pasos o menos = conversación" se evalúa mientras el turno corre, el turno puede cruzar el umbral a mitad y la interfaz cambia de forma.

**Decisión.** El modo **no se evalúa durante el turno**. Es una propiedad de la presentación **al cerrar**; la presentación viva es la misma para todos los turnos.

1. **Una sola línea viva de altura fija (24 px) existe desde el primer token** en todos los turnos: `● Pensando`, `● Editando src/auth.ts`, `● Escribiendo`.
2. **La línea viva es la línea L0.** Al cerrarse el turno, la misma fila cambia de texto (`Editó 4 archivos · tests ✓ · 12 min`) sin cambiar de posición ni de alto; no aparece ni desaparece ningún nodo.
3. Los nodos del hilo (L1 en adelante) se montan **debajo** de la línea, en un contenedor plegado (`height: 0`, `overflow: hidden`, `contain: layout`); abrirlo es una acción del usuario (280 ms, `--ta-ease-out`).
4. Un turno de conversación (0 pasos) **no tiene contenedor L1**: nunca hubo nada que plegar, así que no hay transición.
5. Un turno que pasa de conversación a "con herramientas" a mitad: la línea viva ya existía; solo aparece un contador (`3 pasos`) **dentro de esa misma línea**. No se inserta ninguna fila.
6. `overflow-anchor: auto` en el contenedor del transcript y la altura fija de la línea evitan el desplazamiento de lectura.
7. Con `prefers-reduced-motion`, abrir L1 es instantáneo.

**Hoy.** `chat-snapshot-builder.ts:379` hace que `turn-process` salte al cerrarse el turno (`Number.MAX_SAFE_INTEGER`, VERIFICADO); este diseño elimina el salto como efecto y la Fase 4 lo corrige en el origen. Aceptación: `CLS = 0` en la transición abierto a cerrado de un turno con herramientas.

## 14. Hoja de ruta actualizada (fases 2 a 6)

Los plazos son estimaciones (SUPOSICIÓN) para una persona. Las fases con **[LOOP/SDK]** incluyen diseño, nota de agente, ambos SDK y snapshots, y son las menos predecibles. La Fase 1 está en la rama `ta/fase1-fundamentos`.

| Fase | Contenido | Paquetes | Riesgo | Plugins | Aceptación | Backend |
| --- | --- | --- | --- | --- | --- | --- |
| **2. Visible sin backend** (1–2 semanas) | Línea L0 para turno cerrado, etiqueta "sin verificar", coste USD estimado, digest local, registro de atajos y paleta de acciones, deep link `#/s/<id>/t/<n>` | `ui-chat`, `ui-conversation`, `ui-commands`, `ui-layout` | Bajo | Sin cambio de API | Snapshot actualizado; `CLS = 0`; atajos documentados | Ninguno (INFERIDO: el precio del modelo llega al cliente) |
| **3. Sistema de tokens** (2–3 semanas, por paquete) | Capa `--ta-ref-*`, codemod `--dsw` a `--ta`, 4 radios, escala tipográfica sin fraccionarios, ordenar vidrio y fondos bajo los criterios de efectos (sección 0.3), gate de trinquete | `ui-theme` y los `ui-*` | Medio (cambio visual transversal) | Capa de compatibilidad intacta | Recuento `--dsw-*` baja de forma monótona; script de contraste en verde | Ninguno |
| **4. El hilo y el modo** (3–4 semanas) | `TraceThread` L0–L3, ancla estable de `turn-process` (`chat-snapshot-builder.ts:379`), `Avance` derivado (opción A), modo sin salto, glifo único | `ui-chat`, `ui-trajectory`, `ui-primitives` | Medio-alto (toca la proyección del chat) | `register-node-renderers` sin cambio de contrato | Snapshots de sesión; `Trajectory` sigue siendo L3 | Ninguno |
| **5. Control con backend ligero** (implementada) | Dial sobre `PermissionSelect` (`stepwise`/`guided`/`autonomous`), límites `minutes`/`steps`/`usd` y aviso 80 % en `timeout-policy`, bandeja de aprobaciones simultáneas (`DecisionTray` etapa 1), verificación inferida y notificaciones de escritorio | `core/session`, `interaction/*`, `guard/timeout-policy`, `ui-conversation`, `ui-approval`, `ui-chat`, `ui-goal`, `ui-jobs`, `ui-trajectory` | Medio (la política se aplica en la operación) | Evento aditivo con `ignorable: true` | Pruebas unitarias en `interaction/*`, `timeout-policy`, y `ui-*` (snapshots cross-platform en CI Linux/macOS) | Plugin `guard`; **sin** cambio del bucle |
| **6. Toca el bucle [LOOP/SDK]** (pendiente) | Pausar/reanudar turno, preguntas no bloqueantes, `report_progress` (opción B), evento `verification`, Web Push y service worker | `core/agent-loop`, `core/session`, `sdk`, SDK Python, notificaciones | **Alto** | Cambio de contrato de eventos; posible bump de formato de sesión | Diseño aprobado antes de codificar; ambos SDK y snapshots; migración adyacente según la política de versión | **Sí** |

Dependencias: la 3 antecede a la 4 (el hilo usa tokens nuevos); 2 y 3 pueden solaparse por paquete; la 5 requiere la 2 (digest y coste ya visibles); la 6 requiere diseño aparte tras la 5 y no debe empezar sin aprobación.

### Estado de la Fase 3 (VERIFICADO, 2026-11-20)

La migración `--dsw-*` → `--ta-*` redujo las referencias `var(--dsw-*)` en `packages/client/*/src/**/*.{css,ts,tsx}` (excluidas `traceagent-tokens.css` y `design-platform.css`) de **2 387** iniciales (1 004 tras el codemod mecánico) a **299** actuales, con **0** usos restantes de alias o específicos semánticos (`--dsw-specific-*` o `--dsw-alias-*` fuera del contrato de scrollbars y del trazo de elevación). Las 299 referencias conservadas corresponden a tokens no semánticos o fijados por contratos existentes: **163** de tipografía (`--dsw-font*`), **68** de barra de desplazamiento exigidas por `scrollbar-styles.client.spec.ts` (`--dsw-alias-scrollbar-*`), **34** de elevación y sombra verificadas por `elevation-styles.client.spec.ts` (`--dsw-elevation-*`, `--dsw-shadow-*` y `--dsw-alias-border-l4` en `gradient-shadow-text.css`), **33** colores estáticos (`--dsw-static-*`) y **1** esquina (`--dsw-corner-shape`). Además se añadió la capa `--ta-ref-*`, la escala tipográfica fija (`11/12/13/14/15/17/22 px`) y los tokens por componente (`--ta-modal-*`, `--ta-menu-*`, `--ta-toast-*`, `--ta-switch-*`, `--ta-input-*`, `--ta-toolbar-*`). El gate de trinquete queda actualizado en `docs/design/dsw-baseline.json` (`maxVarDswUsages: 299`) y comprobado en `packages/client/ui-theme/tests/dsw-ratchet.client.spec.ts`; las capas `--dsw-*` de `design-platform.css` y `traceagent-tokens.css` siguen intactas.

### Estado de la Fase 5 (VERIFICADO, 2026-11-21)

La Fase 5 queda implementada sin cambios en `agent-loop` ni salto de `SESSION_FORMAT_VERSION` ([nota de agente](../../.agents/notes/implemented/feature/2026-11-21-phase5-autonomy-dial-limits-decision-tray-and-verification.md)): `core/session` admite eventos `ignorable: true` fuera de superficie (`NonSurfaceAppendOptions`); `interaction/user-approval` e `interaction/permission-presets` implementan el dial `stepwise` / `guided` / `autonomous`, `/autonomy`, `/limits`, clasificación de riesgo (`low` / `medium` / `high`), `reversible`, `recommendation` y `approval/autonomy`; `guard/timeout-policy` aplica límites por tiempo, pasos y coste USD con aviso único al `warnAt` (80 % por defecto), lectura opcional de `modelPricing` desde `ui-chat` y corte seguro con `keepInbox: true`; y en cliente `ui-conversation` (selector de autonomía + modal de límites y dock acotado a `42vh`), `ui-approval` (`DecisionTray` etapa 1 multi-sesión con acciones por lote y avisos de autoaprobación), `ui-chat` (detección de `[exit code: N]`, señal y timeout en comandos, `assessVerification` con invalidación tras ediciones, etiqueta *"inferido del comando"*, coste acumulado en USD y `LimitPill`), `ui-goal` (motivo de bloqueo visible en línea), `ui-jobs` (notificaciones de escritorio deduplicadas para aprobaciones en segundo plano) y `ui-trajectory` (proyección de autoaprobaciones y eventos de límite) completan la experiencia. Quedan explícitamente en Fase 6 (`[LOOP/SDK]`): pausar/reanudar turno, etapa 2 de preguntas no bloqueantes, evento `verification` emitido por el modelo y Web Push con service worker.

## 15. Riesgos y preguntas añadidas

1. ¿Se aprueba una dependencia de desarrollo para regresión visual (Playwright) y otra para tokens (Style Dictionary)? *Suposición: Playwright sí; Style Dictionary se pospone y se evalúa un generador propio.*
2. ¿El Goal puede ganar `criteria` y `budget` sin versionar el SDK? *Suposición: no; se trata como cambio de SDK y entra en la Fase 6.*
3. ¿Se acepta que *Pausar* no se muestre hasta la Fase 6? *Suposición: sí, no se finge una función.*
4. ¿La fecha de retirada de `--dsw-*` se fija con el dueño? *Suposición: dos versiones menores tras llegar a 0 usos.*
