/** `settings.theme` namespace dictionaries (the Appearance and font-size rows' copy). */

/** The settings.theme namespace key union. */
export type ThemeKey = keyof typeof en

/** English dictionary (the key-set source of truth). */
export const en = {
  'appearance.title': 'Appearance',
  'appearance.light': 'Light',
  'appearance.dark': 'Dark',
  'appearance.system': 'System',
  'fontSize.title': 'Font size',
  'fontSize.description': 'Only affects conversation content',
  'fontSize.unit': 'px',
  'fontSize.increase': 'Increase font size',
  'fontSize.decrease': 'Decrease font size',
  'display.title': 'Display',
  'display.description': 'Interface density and contrast, for this browser only',
  'display.density.title': 'Density',
  'display.density.compact': 'Compact',
  'display.density.comfortable': 'Comfortable',
  'display.density.spacious': 'Spacious',
  'display.contrast.title': 'Contrast',
  'display.contrast.system': 'System',
  'display.contrast.normal': 'Normal',
  'display.contrast.high': 'High',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'appearance.title': 'Apariencia',
  'appearance.light': 'Claro',
  'appearance.dark': 'Oscuro',
  'appearance.system': 'Sistema',
  'fontSize.title': 'Tamaño de fuente',
  'fontSize.description': 'Afecta solo al contenido de la conversación',
  'fontSize.unit': 'px',
  'fontSize.increase': 'Aumentar el tamaño de fuente',
  'fontSize.decrease': 'Reducir el tamaño de fuente',
  'display.title': 'Pantalla',
  'display.description': 'Densidad y contraste de la interfaz, solo para este navegador',
  'display.density.title': 'Densidad',
  'display.density.compact': 'Compacta',
  'display.density.comfortable': 'Cómoda',
  'display.density.spacious': 'Espaciosa',
  'display.contrast.title': 'Contraste',
  'display.contrast.system': 'Sistema',
  'display.contrast.normal': 'Normal',
  'display.contrast.high': 'Alto',
}
