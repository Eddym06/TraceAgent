/**
 * Which language the person at the terminal reads.
 *
 * The messages the launcher prints about its own machine (`dev`, the Node.js floor) are English or Spanish;
 * anything a profile prints follows that profile's own locale.
 *
 * @module @eddym06/traceagent/language
 */

/**
 * Whether the person running the command reads Spanish: `TRACEAGENT_LANG` decides when set, otherwise the usual
 * locale variables, otherwise the system locale.
 * @param env - the process environment.
 * @param system - the system locale, for when no variable says.
 * @returns `true` when the reader's language is Spanish.
 */
export function prefersSpanish(env: NodeJS.ProcessEnv, system: string): boolean {
  const named = env.TRACEAGENT_LANG ?? env.LC_ALL ?? env.LC_MESSAGES ?? env.LANG
  return /^es/iu.test(named !== undefined && named !== '' ? named : system)
}

/**
 * Whether this process reads Spanish, judged from its own environment and the system locale.
 * @returns `true` when the reader's language is Spanish.
 */
export function systemPrefersSpanish(): boolean {
  return prefersSpanish(process.env, Intl.DateTimeFormat().resolvedOptions().locale)
}
