/** `plan` namespace dictionaries (the composer plan chip's copy). */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'chip.label': 'Plan',
  'chip.on.aria': 'plan mode 已开启，按下关闭',
  'chip.on.title': 'plan mode 已开启 — 点击关闭（/plan off）',
  'chip.off.aria': 'plan mode 已关闭，按下开启',
  'chip.off.title': 'plan mode 已关闭 — 点击开启（/plan）',
  'chip.exitFailed': '退出 plan mode 失败',
} satisfies Record<string, string>

/** The plan namespace key union. */
export type PlanKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'chip.label': 'Plan',
  'chip.on.aria': 'Plan mode on, press to turn off',
  'chip.on.title': 'Plan mode on — click to turn off (/plan off)',
  'chip.off.aria': 'Plan mode off, press to turn on',
  'chip.off.title': 'Plan mode off — click to turn on (/plan)',
  'chip.exitFailed': 'Failed to exit plan mode',
} satisfies Record<PlanKey, string>

/** Spanish dictionary; missing keys fall back to English. */
export const es: Partial<Record<PlanKey, string>> = {
  'chip.label': 'Plan',
  'chip.on.aria': 'Modo Plan activado, pulsar para desactivar',
  'chip.on.title': 'Modo Plan activado — clic para desactivar (/plan off)',
  'chip.off.aria': 'Modo Plan desactivado, pulsar para activar',
  'chip.off.title': 'Modo Plan desactivado — clic para activar (/plan)',
  'chip.exitFailed': 'No se pudo salir del modo Plan',
}
