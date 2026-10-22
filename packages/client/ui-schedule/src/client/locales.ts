/** `schedule.catalog` namespace dictionaries. */

/** Dictionary namespace owned by this plugin. */
export const NS = 'schedule.catalog'

/** English dictionary (the key-set source of truth). */
export const en = {
  'trigger.one': '{count} reminder',
  'trigger.other': '{count} reminders',
  'list.aria': 'Active reminders',
  'status.scheduled': 'Scheduled',
  'status.overdue': 'Overdue',
  'frequency.once': 'Once',
  'frequency.every': 'Every {value} {unit}',
  'unit.day.one': 'day',
  'unit.day.other': 'days',
  'unit.hour.one': 'hour',
  'unit.hour.other': 'hours',
  'unit.minute.one': 'minute',
  'unit.minute.other': 'minutes',
  'unit.second.one': 'second',
  'unit.second.other': 'seconds',
  'relative.now': 'Due now',
  'relative.future': 'in {value} {unit}',
  'relative.overdue': '{value} {unit} overdue',
} satisfies Record<string, string>

/** Spanish dictionary, checked complete against the English key set. */
export const es: Record<keyof typeof en, string> = {
  'trigger.one': '{count} recordatorio',
  'trigger.other': '{count} recordatorios',
  'list.aria': 'Recordatorios activos',
  'status.scheduled': 'Programado',
  'status.overdue': 'Vencido',
  'frequency.once': 'Una vez',
  'frequency.every': 'Cada {value} {unit}',
  'unit.day.one': 'día',
  'unit.day.other': 'días',
  'unit.hour.one': 'hora',
  'unit.hour.other': 'horas',
  'unit.minute.one': 'minuto',
  'unit.minute.other': 'minutos',
  'unit.second.one': 'segundo',
  'unit.second.other': 'segundos',
  'relative.now': 'Vence ahora',
  'relative.future': 'en {value} {unit}',
  'relative.overdue': 'vencido hace {value} {unit}',
}

/** Key domain of the Schedule catalog namespace. */
export type ScheduleCatalogKey = keyof typeof en
