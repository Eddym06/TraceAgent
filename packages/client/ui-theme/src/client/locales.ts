/** `settings.theme` namespace dictionaries (the Appearance and font-size rows' copy). */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'appearance.title': '外观',
  'appearance.light': '浅色',
  'appearance.dark': '深色',
  'appearance.system': '跟随系统',
  'fontSize.title': '字号大小',
  'fontSize.description': '仅影响会话内容的字号',
  'fontSize.unit': 'px',
  'fontSize.increase': '增大字号',
  'fontSize.decrease': '减小字号',
  'display.title': '显示',
  'display.description': '仅影响此浏览器的界面密度与对比度',
  'display.density.title': '密度',
  'display.density.compact': '紧凑',
  'display.density.comfortable': '舒适',
  'display.density.spacious': '宽松',
  'display.contrast.title': '对比度',
  'display.contrast.system': '跟随系统',
  'display.contrast.normal': '标准',
  'display.contrast.high': '高',
} satisfies Record<string, string>

/** The settings.theme namespace key union. */
export type ThemeKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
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
} satisfies Record<ThemeKey, string>
