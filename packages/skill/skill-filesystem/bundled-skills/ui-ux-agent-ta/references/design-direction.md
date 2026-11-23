# Dirección visual, color, tipografía, layouts y estados

> **Skill:** [`../SKILL.md`](../SKILL.md) · Úsalo al diseñar pantallas nuevas, rediseñar o decidir cómo debe verse algo. En proyectos con sistema de diseño propio, este archivo informa tus decisiones pero el sistema existente manda.

---

## 1. Brief propio de 5 líneas

Antes de elegir un solo color, escribe (para ti, no para el usuario) y deja que el resto de decisiones salgan de ahí:

1. **Audiencia:** quién usa esto y en qué contexto (escritorio concentrado, móvil con prisa, cliente que compara).
2. **Tono:** técnico, sereno, editorial, lúdico, corporativo. Una palabra basta.
3. **Densidad:** alta (herramientas, tablas), media, baja (editorial, marketing).
4. **Restricciones:** marca, accesibilidad, dispositivos, rendimiento, idioma.
5. **Rasgo distintivo:** una sola decisión reconocible (una tipografía display, una retícula asimétrica, un acento inesperado, un tratamiento de bordes).

Si el usuario dio referencias o capturas, el brief sale de ellas.

## 2. Personalidad por dominio

| Dominio | Personalidad | Tipografía y materialidad |
|---|---|---|
| Herramientas de desarrollo, SaaS técnico | Alta densidad, bordes de 1 px nítidos, grafito, un acento puntual | Sans geométrica (Geist, Inter) + mono con `tabular-nums`; badges pequeños |
| Fintech, enterprise, admin | Confianza y claridad numérica, contraste impecable, mucho aire | Sans limpia; tablas con alineación decimal; verde/ámbar/rojo semánticos |
| Editorial, estudio, portafolio | Asimetría, display grande con `clamp()`, ritmo de scroll | Serif o grotesca con carácter + sans neutra; márgenes generosos |
| E-commerce, producto | Producto protagonista, jerarquía de precio y variante, CTA pegajoso en móvil | Cards sin bordes pesados, `aspect-ratio` fijo, quick-add táctil |
| Salud, educación, público general | Legibilidad primero, lenguaje claro, tamaños grandes, color cálido | Sans humanista, cuerpo ≥ 16 px, contraste alto |
| Herramientas creativas, medios | El contenido manda, interfaz que se retira, controles discretos | Neutros profundos, acentos mínimos, paneles acoplables |

## 3. Color

- **60-30-10:** 60 % lienzo (fondo), 30 % superficies y estructura (cards, sidebars, inputs, bordes), 10 % acento (CTA, activo, foco).
- **Construcción:** define una rampa de neutros con un matiz leve de la marca, un acento y colores semánticos (éxito, aviso, error, info). En `oklch()` es fácil ajustar luminosidad sin cambiar el matiz percibido.
- **Evita** `#000` y `#fff` puros como superficies grandes en modo oscuro/claro; usa grafito y blanco roto.
- **Modo oscuro:** no es la inversión del claro. Sube la luminosidad de las superficies elevadas, reduce la saturación del acento y comprueba el contraste de nuevo.
- **Color no es el único canal:** estados de error, éxito o selección llevan también icono, texto o forma.
- **Marca existente:** si el proyecto ya tiene paleta, derívala (hover, activo, tinte, borde) con `color-mix(in oklch, …)` en vez de inventar colores nuevos.

## 4. Tipografía

- Una familia principal y, como mucho, una de apoyo (mono o display).
- Escala modular coherente (p. ej. 12/14/16/20/24/32/48) y `clamp()` solo en titulares de página.
- Interlineado: 1.4–1.6 en cuerpo, 1.1–1.25 en titulares grandes. Medida de lectura de 60–75 caracteres (`max-width: 65ch`).
- Peso y tamaño marcan la jerarquía antes que el color. Números que cambian o se alinean: `font-variant-numeric: tabular-nums`.
- Fuentes: variables cuando sea posible, `font-display: swap`, precarga solo la que pinta el LCP. Respeta la tipografía del sistema operativo en apps de escritorio si el producto quiere sentirse nativo.

## 5. Espaciado, forma y elevación

- Rejilla base de 4 u 8 px; mismos pasos en todo el proyecto.
- Un solo radio base por familia de componentes y uno mayor para contenedores; no mezcles tres lenguajes de esquina.
- Elevación en 3 niveles como máximo (plano, elevado, flotante). Más detalle en `materiality-and-dataviz.md`.
- Densidad: define 2 niveles (cómodo y compacto) si la interfaz muestra listas largas o tablas.

## 6. Anatomía de una página web (landing, marketing, showcase)

1. **Primer pantallazo:** propuesta de valor en pocas palabras, subtítulo concreto, **una** acción primaria (y como mucho una secundaria) y una prueba visual real: producto, demo, captura, escena ligera.
2. **Ritmo:** alterna densidad: hero abierto, bloque de capacidades en retícula asimétrica (bento con `subgrid` para alinear), demo interactiva o showcase, prueba social o métricas, precios claros, preguntas, footer estructurado.
3. **Prueba antes que adjetivos:** capturas, cifras, logos, casos reales; si no hay, no inventes testimonios ni métricas: usa texto honesto o un placeholder marcado.
4. **Móvil:** acción primaria visible sin scroll, navegación en menú o drawer táctil, imágenes con `aspect-ratio` y `sizes`.
5. **Metadatos:** título, descripción, Open Graph y favicon (ver `quality-bars.md`).

## 7. Anatomía de una aplicación (dashboard, workspace, herramienta)

1. **App shell:** sidebar colapsable o barra superior, paleta de comandos (`⌘K`) si hay más de ~10 destinos o acciones, área de trabajo con `scrollbar-gutter: stable`.
2. **Estados obligatorios en toda vista con datos:**
   - **Vacío:** explica qué es, da la acción directa para empezar.
   - **Cargando:** skeleton con la geometría real del contenido (no spinners globales).
   - **Optimista:** la acción se refleja al instante y se concilia después.
   - **Error recuperable:** mensaje claro, causa si se conoce, botón de reintento, sin perder lo que el usuario escribió.
   - **Parcial / sin permisos / sin conexión** cuando aplique.
3. **Navegación responsive:** sidebars se vuelven drawer o barra inferior en móvil; nunca comprimas 6 columnas en 375 px: reduce a tarjetas o tabla con scroll horizontal controlado.
4. **Acciones destructivas:** confirmación con consecuencia explícita o deshacer (preferible a confirmar).
5. **Persistencia de contexto:** conserva filtros, orden, pestaña y scroll al volver.

## 8. Microcopy

- Verbos concretos en botones ("Guardar cambios", no "Enviar"). Mensajes de error dicen qué pasó y qué hacer.
- Mismo idioma y tono que el proyecto; si hay i18n, nada de texto fijo en componentes.
- Estados vacíos y confirmaciones breves, sin exclamaciones vacías.

## 9. Iconos, imágenes y datos

- Un único set de iconos con el mismo trazo y tamaño (Lucide, Phosphor, Tabler o el del proyecto). Botones de solo icono llevan `aria-label` y tooltip.
- Imágenes: dimensiones explícitas, formatos modernos (AVIF/WebP), `loading="lazy"` salvo la del LCP, texto alternativo útil o vacío si es decorativa.
- Tablas: encabezado fijo en listas largas, alineación numérica a la derecha, orden y filtro visibles, virtualización a partir de miles de filas (TanStack Virtual o equivalente).
- Gráficos: ver `materiality-and-dataviz.md`.
