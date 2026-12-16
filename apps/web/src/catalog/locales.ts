/**
 * Locale dictionary for the `?catalog` primitive showcase in `apps/web`.
 * Keeps copy owned by a `locales.ts` module per `verify-client-ui-i18n`.
 */

export type CatalogPaletteId = 'light' | 'dark' | 'hc-light' | 'hc-dark'

/** Copy of the side-by-side comparison of the current tokens and the proposed refinement. */
export interface TokenProposalCopy {
  readonly intro: string
  readonly hcNote: string
  readonly columns: Readonly<Record<'current' | 'mono' | 'silver', string>>
  readonly inkTitle: string
  readonly inkLevels: readonly [string, string, string, string]
  readonly inkSample: string
  readonly turnTitle: string
  readonly turnRequest: string
  readonly turnMeta: string
  readonly turnBody: string
  readonly toolRead: string
  readonly toolEdit: string
  readonly toolRun: string
  readonly toolRunning: string
  /** Target and duration of the four sample tool rows: read, edit, run, running. */
  readonly toolRows: readonly [readonly [string, string], readonly [string, string], readonly [string, string], readonly [string, string]]
  readonly radiusLabels: readonly [string, string, string, string]
  readonly controlsTitle: string
  readonly primary: string
  readonly secondary: string
  readonly selectedRow: string
  readonly idleRow: string
  readonly focusSample: string
  readonly typeTitle: string
  readonly typeHeading: string
  readonly typeBody: string
  readonly typeCode: string
  readonly shapeTitle: string
  readonly elevationCard: string
}

/** Copy of the typeface comparison. Font names are proper nouns and stay the same in every locale. */
export interface TypeComparisonCopy {
  readonly intro: string
  readonly fonts: Readonly<Record<'inter' | 'geist' | 'plex', { readonly name: string; readonly note: string }>>
  readonly specimenTitle: string
  readonly glyphsTitle: string
  /** Letters and code characters whose shapes differ most between the candidate faces. */
  readonly glyphs: string
  readonly codeGlyphs: string
  readonly upper: string
  readonly lower: string
  readonly figures: string
  /** A sentence that uses every letter of the alphabet. */
  readonly pangram: string
  readonly codeSample: string
  readonly display: string
  readonly paragraph: string
  readonly small: string
  readonly numbers: string
  readonly code: string
}

export interface CatalogCopy {
  readonly brandTitle: string
  readonly subtitle: string
  readonly paletteLabel: string
  readonly palettes: Readonly<Record<CatalogPaletteId, string>>
  readonly navLabel: string
  readonly sections: {
    readonly actions: string
    readonly overlays: string
    readonly status: string
    readonly code: string
    readonly markdown: string
    readonly brand: string
    readonly proposal: string
    readonly type: string
  }
  readonly proposal: TokenProposalCopy
  readonly typeComparison: TypeComparisonCopy
  readonly samples: {
    readonly buttonPrimary: string
    readonly buttonGhost: string
    readonly buttonOutline: string
    readonly buttonToolbar: string
    readonly buttonSmall: string
    readonly buttonDisabled: string
    readonly buttonIconAria: string
    readonly pillIdle: string
    readonly pillActive: string
    readonly tagOutline: string
    readonly tagSolid: string
    readonly tagNeutral: string
    readonly tagQuiet: string
    readonly tagSuccess: string
    readonly tagInfo: string
    readonly tagWarning: string
    readonly tagDanger: string
    readonly switchOn: string
    readonly switchOff: string
    readonly switchDisabled: string
    readonly switchDisabledTitle: string
    readonly inputPlaceholder: string
    readonly inputAria: string
    readonly inputDisabledPlaceholder: string
    readonly inputDisabledAria: string
    readonly inputDefaultValue: string
    readonly menuTrigger: string
    readonly menuGroupLabel: string
    readonly menuItemInspect: string
    readonly menuItemPin: string
    readonly menuItemDelete: string
    readonly openModal: string
    readonly modalTitle: string
    readonly modalDescription: string
    readonly modalBody: string
    readonly modalClose: string
    readonly modalConfirm: string
    readonly openSheet: string
    readonly sheetTitle: string
    readonly sheetBody: string
    readonly openRisk: string
    readonly openOnboarding: string
    readonly closeOnboarding: string
    readonly riskTitle: string
    readonly riskDescription: string
    readonly riskAck: string
    readonly riskCancel: string
    readonly riskConfirm: string
    readonly hoverTrigger: string
    readonly hoverCardText: string
    readonly hoverCopyLabel: string
    readonly hoverCopiedLabel: string
    readonly tooltipLabel: string
    readonly tooltipTrigger: string
    readonly toastTrigger: string
    readonly toastMessage: string
    readonly onboardingHeading: string
    readonly onboardingBody: string
    readonly connectionDisconnected: string
    readonly connectionReconnect: string
    readonly connectionConnecting: string
    readonly connectionRecovered: string
    readonly connectionReconnectAria: string
    readonly connectionRestartAria: string
    readonly disclosureTitle: string
    readonly disclosureCollapsed: string
    readonly disclosureBody: string
    readonly progressLabel: string
    readonly checklistLabels: {
      readonly list: string
      readonly statuses: {
        readonly pending: string
        readonly in_progress: string
        readonly completed: string
      }
    }
    readonly taskItems: readonly [string, string, string]
    readonly terminalLabels: {
      readonly signal: (signal: string) => string
      readonly exitCode: (code: number) => string
      readonly running: string
      readonly failed: string
      readonly done: string
      readonly copy: string
      readonly copied: string
      readonly noOutput: string
      readonly collapseAria: string
      readonly collapse: string
      readonly expandAria: (hidden: number) => string
      readonly expand: (hidden: number) => string
    }
    readonly readLabels: {
      readonly window: (shown: number, total: number) => string
      readonly copy: string
      readonly copied: string
      readonly collapseAria: string
      readonly expandAria: (hidden: number) => string
      readonly collapse: string
      readonly expand: (hidden: number) => string
    }
    readonly diffLabels: {
      readonly copy: string
      readonly copied: string
      readonly collapseAria: string
      readonly expandAria: (hidden: number) => string
      readonly collapse: string
      readonly expand: (hidden: number) => string
      readonly files: (count: number) => string
    }
    readonly searchLabels: {
      readonly pathsSummary: (shown: number, total: number, truncated: boolean) => string
      readonly matchesSummary: (shown: number, total: number, files: number, truncated: boolean) => string
      readonly copy: string
      readonly copied: string
      readonly noResults: string
      readonly collapseAria: string
      readonly expandAria: (hidden: number) => string
      readonly collapse: string
      readonly expand: (hidden: number) => string
    }
    readonly webLabels: {
      readonly noResults: string
      readonly sourcesTruncated: string
      readonly http: string
      readonly contentTruncated: string
      readonly markdown: {
        readonly code: {
          readonly copyLabel: string
          readonly copiedLabel: string
          readonly mermaidLabel: string
        }
        readonly footnotes: string
      }
    }
    readonly webAnswer: string
    readonly webTitle: string
    readonly webSnippet: string
    readonly jsonLabel: string
    readonly jsonCopy: {
      readonly copyValue: string
      readonly copyJson: string
      readonly copyPath: string
      readonly copyPrettyJson: string
      readonly copyCompactJson: string
      readonly copied: string
      readonly copyFailed: string
      readonly collapseNode: string
      readonly expandNode: string
      readonly copyButtonTitle: (action: string) => string
    }
    readonly markdownSample: string
    readonly codeSample: string
    readonly terminalCommand: string
    readonly terminalCwd: string
    readonly terminalOutput: string
    readonly readFilePath: string
    readonly readLines: readonly string[]
    readonly diffFilePath: string
    readonly diffOldLine: string
    readonly diffNewLine: string
    readonly searchFilePath: string
    readonly searchMatchLine: string
    readonly webSourceUrl: string
    readonly changeAdded: (count: number) => string
    readonly changeRemoved: (count: number) => string
  }
}

const EN_COPY: CatalogCopy = {
  brandTitle: 'Hilo UI Primitives Catalog',
  subtitle: 'All @eddym06/traceagent-client-ui-primitives states across the four Hilo palettes.',
  paletteLabel: 'Palette preview',
  palettes: {
    light: 'Light',
    dark: 'Dark',
    'hc-light': 'HC Light',
    'hc-dark': 'HC Dark',
  },
  navLabel: 'Catalog sections',
  sections: {
    actions: 'Actions, Pills, Tags, Switch & Input',
    overlays: 'Overlays, Menus, Confirmations & Toast',
    status: 'State Dots, Connection, Counts, Disclosure & Tasks',
    code: 'Terminal, Read, Diff, Search & Web Blocks',
    markdown: 'JSON Tree, Code Block & Markdown',
    brand: 'Brand Marks, Glyph & Reference Icons',
    proposal: 'Token Proposal: Current vs Proposed',
    type: 'Typeface Comparison',
  },
  typeComparison: {
    intro: 'The same specimen, chat turn and controls in each candidate face. All three columns use the silver token proposal, so only the typeface changes.',
    fonts: {
      inter: { name: 'Inter + JetBrains Mono', note: 'Current. Neutral and very legible; the face most tools ship.' },
      geist: { name: 'Geist + Geist Mono', note: 'Geometric and precise, with a matching mono; quiet but distinctive.' },
      plex: { name: 'IBM Plex Sans + Plex Mono', note: 'Engineered character with grotesque details; more personality.' },
    },
    specimenTitle: 'Specimen',
    glyphsTitle: 'Distinctive glyphs',
    glyphs: 'Ragty 1lI0O',
    codeGlyphs: 'il1| 0O {} => !=',
    upper: 'ABCDEFGHIJKLMNÑOPQRSTUVWXYZ',
    lower: 'abcdefghijklmnñopqrstuvwxyz áéíóú ü',
    figures: '0123456789 ¿? ¡! () [] {} @ # % & * + − = / \\ € $',
    codeSample: 'const total = items.filter(i => i.ok).reduce((a, b) => a + b.ms, 0) // 1lI|0O',
    pangram: 'The quick brown fox jumps over the lazy dog.',
    display: 'Every step, traced',
    paragraph: 'The agent read three files, edited one and ran the tests. Each step stays in the trace, so you can open it, see what the model saw and undo it.',
    small: 'Session · 7 turns · 22 steps · Cache hit 93%',
    numbers: '0123456789 · 1,024 ms · 12.4 s · $0.0371 · +128 −64',
    code: 'if (token.expiresAt <= Date.now()) throw new ExpiredError(id)',
  },
  proposal: {
    intro: 'The same content drawn with today\'s tokens and with the proposed refinement: four clearly separated ink steps, a neutral signal for focus, selection and agent activity (monochrome: white on dark, near-black on light; or a cool silver), tighter heading tracking, 4/8/12/16 radii and one elevation rule.',
    hcNote: 'The proposal only overrides the light and dark palettes; in high contrast every column shows the current tokens.',
    columns: { current: 'Current', mono: 'Proposal: monochrome', silver: 'Proposal: silver' },
    inkTitle: 'Ink scale',
    inkLevels: ['Primary', 'Secondary', 'Tertiary', 'Muted'],
    inkSample: 'Every step, traced',
    turnTitle: 'A turn in the chat',
    turnRequest: 'Fix the failing auth test',
    turnMeta: '14:32 · 3 steps · 12.4 s',
    turnBody: 'The token expiry check compared seconds with milliseconds. I converted both to milliseconds and the test passes.',
    toolRead: 'Read',
    toolEdit: 'Edited',
    toolRun: 'Ran',
    toolRunning: 'Running',
    toolRows: [['src/auth/token.ts', '48 ms'], ['src/auth/token.ts', '+3 −2'], ['pnpm test auth', '6.1 s'], ['pnpm run typecheck', '2.3 s']],
    radiusLabels: ['sm', 'md', 'lg', 'xl'],
    controlsTitle: 'Controls, selection and focus',
    primary: 'Commit',
    secondary: 'Review diff',
    selectedRow: 'Selected session',
    idleRow: 'Another session',
    focusSample: 'Keyboard focus',
    typeTitle: 'Type',
    typeHeading: 'Session overview',
    typeBody: 'Body text at 14 px with relaxed leading, set for reading long agent answers.',
    typeCode: 'const ok = expiresAt > Date.now() // 1,024 ms',
    shapeTitle: 'Radii and elevation',
    elevationCard: 'Floating card',
  },
  samples: {
    buttonPrimary: 'Primary action',
    buttonGhost: 'Ghost action',
    buttonOutline: 'Outline action',
    buttonToolbar: 'Toolbar',
    buttonSmall: 'Compact sm',
    buttonDisabled: 'Disabled',
    buttonIconAria: 'Leading icon button',
    pillIdle: 'Unselected filter',
    pillActive: 'Active filter',
    tagOutline: 'outline',
    tagSolid: 'solid',
    tagNeutral: 'neutral',
    tagQuiet: 'quiet',
    tagSuccess: 'success',
    tagInfo: 'info',
    tagWarning: 'warning',
    tagDanger: 'danger',
    switchOn: 'Streaming mode',
    switchOff: 'Verbose trace',
    switchDisabled: 'Locked setting',
    switchDisabledTitle: 'Managed by preset policy',
    inputPlaceholder: 'Filter tools or paths...',
    inputAria: 'Filter input',
    inputDisabledPlaceholder: 'Read-only setting',
    inputDisabledAria: 'Disabled input',
    inputDefaultValue: 'src/tokens.css',
    menuTrigger: 'Open action menu',
    menuGroupLabel: 'Step actions',
    menuItemInspect: 'Inspect diff',
    menuItemPin: 'Pin turn',
    menuItemDelete: 'Discard draft',
    openModal: 'Open modal',
    modalTitle: 'Session checkpoint',
    modalDescription: 'Review the selected workspace state before restoring.',
    modalBody: 'Checkpoints preserve tracked edits and ignore transient logs.',
    modalClose: 'Close dialog',
    modalConfirm: 'Continue',
    openSheet: 'Open bottom sheet',
    sheetTitle: 'Mobile tool inspector',
    sheetBody: 'Rendered as a bottom sheet on narrow viewports and mobile mode.',
    openRisk: 'Open risk confirmation',
    openOnboarding: 'Open onboarding surface',
    closeOnboarding: 'Close onboarding surface',
    riskTitle: 'Allow destructive shell command',
    riskDescription: 'Running git clean removes untracked build artifacts.',
    riskAck: 'I understand this deletes untracked files.',
    riskCancel: 'Cancel',
    riskConfirm: 'Approve command',
    hoverTrigger: 'Hover session card',
    hoverCardText: 'packages/client/ui-primitives',
    hoverCopyLabel: 'Copy path',
    hoverCopiedLabel: 'Copied',
    tooltipTrigger: 'Inspect tooltip',
    tooltipLabel: 'Keyboard shortcut: Ctrl+K',
    toastTrigger: 'Trigger toast',
    toastMessage: 'Applied Hilo palette preview to DOM.',
    onboardingHeading: 'Welcome to Hilo',
    onboardingBody: 'Connect a model provider or inspect an existing local session.',
    connectionDisconnected: 'Disconnected',
    connectionReconnect: 'Reconnect',
    connectionConnecting: 'Reconnecting',
    connectionRecovered: 'Connected',
    connectionReconnectAria: 'Reconnect session transport',
    connectionRestartAria: 'Restart connection attempt',
    disclosureTitle: 'Verification run summary',
    disclosureCollapsed: '3 checks passed',
    disclosureBody: 'vitest, tsc, and contrast checks completed without failures.',
    progressLabel: 'Two of three steps complete',
    checklistLabels: {
      list: 'Agent verification checklist',
      statuses: {
        pending: 'Pending',
        in_progress: 'In progress',
        completed: 'Completed',
      },
    },
    taskItems: [
      'Audit semantic --ta-* tokens',
      'Render primitive catalog states',
      'Capture four-palette screenshots',
    ],
    terminalLabels: {
      signal: s => `Signal ${s}`,
      exitCode: c => `Exit ${c}`,
      running: 'Running',
      failed: 'Failed',
      done: 'Done',
      copy: 'Copy',
      copied: 'Copied',
      noOutput: 'No output',
      collapseAria: 'Collapse output',
      collapse: 'Collapse',
      expandAria: n => `Show ${n} more lines`,
      expand: n => `+${n} lines`,
    },
    readLabels: {
      window: (shown, total) => `${shown} of ${total} lines`,
      copy: 'Copy',
      copied: 'Copied',
      collapseAria: 'Collapse file view',
      expandAria: n => `Show ${n} more lines`,
      collapse: 'Collapse',
      expand: n => `+${n} lines`,
    },
    diffLabels: {
      copy: 'Copy diff',
      copied: 'Copied',
      collapseAria: 'Collapse diff',
      expandAria: n => `Expand ${n} lines`,
      collapse: 'Collapse',
      expand: n => `+${n} lines`,
      files: n => `${n} file`,
    },
    searchLabels: {
      pathsSummary: (shown, total, truncated) => (truncated ? `${shown} of ${total} paths` : `${total} paths`),
      matchesSummary: (shown, total, files, truncated) => (truncated ? `${shown} of ${total} matches in ${files} files` : `${total} matches in ${files} files`),
      copy: 'Copy',
      copied: 'Copied',
      noResults: 'No matches found',
      collapseAria: 'Collapse search results',
      expandAria: n => `Expand ${n} rows`,
      collapse: 'Collapse',
      expand: n => `+${n} rows`,
    },
    webLabels: {
      noResults: 'No web results',
      sourcesTruncated: 'Results capped',
      http: 'HTTP',
      contentTruncated: 'Excerpt capped',
      markdown: {
        code: {
          copyLabel: 'Copy',
          copiedLabel: 'Copied',
          mermaidLabel: 'Diagram',
        },
        footnotes: 'Footnotes',
      },
    },
    webAnswer: 'Use `node docs/design/scripts/contrast.mjs current` to verify WCAG ratios across palettes.',
    webTitle: 'TraceAgent Hilo Design Tokens',
    webSnippet: 'Three-layer OKLCH token sheet supporting Light, Dark, HC Light, and HC Dark.',
    jsonLabel: 'Sample token payload',
    jsonCopy: {
      copyValue: 'Copy value',
      copyJson: 'Copy JSON',
      copyPath: 'Copy path',
      copyPrettyJson: 'Copy formatted JSON',
      copyCompactJson: 'Copy compact JSON',
      copied: 'Copied',
      copyFailed: 'Copy failed',
      collapseNode: 'Collapse node',
      expandNode: 'Expand node',
      copyButtonTitle: action => action,
    },
    markdownSample: '### Hilo Token Contract\n\nConsume semantic `--ta-*` tokens (`--ta-ink`, `--ta-surface-1`) and verify `contrast.mjs` before merging.\n\n| Scale | Value |\n| --- | --- |\n| `--ta-text-sm` | `13px` |\n| `--ta-text-md` | `14px` |',
    codeSample: 'export const HILO_SCALE = [11, 12, 13, 14, 15, 17, 22] as const\n',
    terminalCommand: 'node docs/design/scripts/contrast.mjs current',
    terminalCwd: 'repo',
    terminalOutput: '| current | light | --ta-ink | --ta-canvas | 4.5 | 17.36 | ok |',
    readFilePath: 'packages/client/ui-theme/src/styles/traceagent-tokens.css',
    readLines: [
      'body {',
      '  --ta-canvas: var(--ta-ref-neutral-50);',
      '  --ta-ink: var(--ta-ref-neutral-900);',
    ],
    diffFilePath: 'packages/client/ui-primitives/src/Button.module.css',
    diffOldLine: 'background: var(--ta-surface-2);',
    diffNewLine: 'background: var(--ta-toolbar-fill);',
    searchFilePath: 'docs/design/TOKENS.md',
    searchMatchLine: '# TraceAgent Design Tokens ("Hilo")',
    webSourceUrl: 'https://traceagent.local/tokens',
    changeAdded: count => `${count} added`,
    changeRemoved: count => `${count} removed`,
  },
}

const ES_COPY: CatalogCopy = {
  ...EN_COPY,
  brandTitle: 'Catálogo de primitivas Hilo',
  subtitle: 'Todos los estados de @eddym06/traceagent-client-ui-primitives en las cuatro paletas Hilo.',
  paletteLabel: 'Vista previa de paleta',
  palettes: {
    light: 'Claro',
    dark: 'Oscuro',
    'hc-light': 'AC Claro',
    'hc-dark': 'AC Oscuro',
  },
  navLabel: 'Secciones del catálogo',
  sections: {
    ...EN_COPY.sections,
    proposal: 'Propuesta de tokens: actual frente a propuesta',
    type: 'Comparación tipográfica',
  },
  typeComparison: {
    intro: 'El mismo espécimen, turno de chat y controles en cada fuente candidata. Las tres columnas usan la propuesta de tokens plateada, así que solo cambia la tipografía.',
    fonts: {
      inter: { name: 'Inter + JetBrains Mono', note: 'Actual. Neutra y muy legible; la que usan casi todas las herramientas.' },
      geist: { name: 'Geist + Geist Mono', note: 'Geométrica y precisa, con una mono a juego; sobria pero reconocible.' },
      plex: { name: 'IBM Plex Sans + Plex Mono', note: 'Carácter de ingeniería con detalles grotescos; más personalidad.' },
    },
    specimenTitle: 'Espécimen',
    glyphsTitle: 'Glifos distintivos',
    glyphs: 'Ragty 1lI0O',
    codeGlyphs: 'il1| 0O {} => !=',
    upper: 'ABCDEFGHIJKLMNÑOPQRSTUVWXYZ',
    lower: 'abcdefghijklmnñopqrstuvwxyz áéíóú ü',
    figures: '0123456789 ¿? ¡! () [] {} @ # % & * + − = / \\ € $',
    codeSample: 'const total = items.filter(i => i.ok).reduce((a, b) => a + b.ms, 0) // 1lI|0O',
    pangram: 'El veloz murciélago hindú comía feliz cardillo y kiwi. La cigüeña tocaba el saxofón detrás del palenque de paja.',
    display: 'Cada paso, trazado',
    paragraph: 'El agente leyó tres archivos, editó uno y ejecutó los tests. Cada paso queda en la traza: puedes abrirlo, ver lo que vio el modelo y deshacerlo.',
    small: 'Sesión · 7 turnos · 22 pasos · Caché 93 %',
    numbers: '0123456789 · 1.024 ms · 12,4 s · 0,0371 $ · +128 −64',
    code: 'if (token.expiresAt <= Date.now()) throw new ExpiredError(id)',
  },
  proposal: {
    ...EN_COPY.proposal,
    intro: 'El mismo contenido dibujado con los tokens de hoy y con el ajuste propuesto: cuatro escalones de tinta bien separados, una señal neutra para foco, selección y actividad del agente (monocromo: blanco en oscuro y casi negro en claro; o un plateado frío), titulares con espaciado más ajustado, radios 4/8/12/16 y una sola regla de elevación.',
    hcNote: 'La propuesta solo cambia las paletas clara y oscura; en alto contraste todas las columnas muestran los tokens actuales.',
    columns: { current: 'Actual', mono: 'Propuesta: monocromo', silver: 'Propuesta: plateado' },
    inkTitle: 'Escala de tinta',
    inkLevels: ['Primaria', 'Secundaria', 'Terciaria', 'Atenuada'],
    inkSample: 'Cada paso, trazado',
    turnTitle: 'Un turno en el chat',
    turnRequest: 'Arregla el test de auth que falla',
    turnMeta: '14:32 · 3 pasos · 12,4 s',
    turnBody: 'La comprobación de caducidad del token comparaba segundos con milisegundos. Pasé ambos a milisegundos y el test pasa.',
    toolRead: 'Leyó',
    toolEdit: 'Editó',
    toolRun: 'Ejecutó',
    toolRunning: 'Ejecutando',
    controlsTitle: 'Controles, selección y foco',
    primary: 'Confirmar',
    secondary: 'Revisar diff',
    selectedRow: 'Sesión seleccionada',
    idleRow: 'Otra sesión',
    focusSample: 'Foco de teclado',
    typeTitle: 'Tipografía',
    typeHeading: 'Resumen de la sesión',
    typeBody: 'Texto de cuerpo a 14 px con interlineado amplio, pensado para leer respuestas largas del agente.',
    typeCode: 'const ok = expiresAt > Date.now() // 1.024 ms',
    shapeTitle: 'Radios y elevación',
    elevationCard: 'Tarjeta flotante',
  },
}

/** Return locale copy matching the browser language (EN default, ES when `es*`). */
export function resolveCatalogCopy(): CatalogCopy {
  if (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('es')) {
    return ES_COPY
  }
  return EN_COPY
}
