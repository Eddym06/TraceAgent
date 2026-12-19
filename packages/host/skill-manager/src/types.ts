/** Wire types of the `skillManager` Remote: the skills the model chooses from by description. */

/** One skill as the manager lists it. */
export interface SkillRow {
  /** Kebab-case identifier the model and `/name` address the skill by. */
  name: string
  /** Routing description the model reads to decide whether to load the skill. */
  description: string
  /** Where the skill comes from (`user-ta` for skills this manager owns). */
  source: string
  /** Absolute path of the skill's instruction file, when it has one. */
  path: string
  /** Whether this manager can edit and remove the skill (only skills in this installation's own skills folder). */
  managed: boolean
  /** Whether the model may load the skill. */
  modelInvocable: boolean
  /** Estimated tokens the skill's line in the model's skill catalog costs; 0 when the model cannot load it. */
  catalogTokens: number
}

/** Point-in-time skill list. */
export interface SkillManagerSnapshot {
  /** Absolute path of the folder new skills are written to. */
  root: string
  /** Managed skills first, then the read-only ones other sources contribute. */
  skills: SkillRow[]
}

/** Input of `skillManager/createSkill`. */
export interface SkillCreateInput {
  /** Kebab-case name: lowercase letters, digits, single hyphens. */
  name: string
  /** Routing description; when empty the model writes one from the instructions. */
  description?: string
  /** The skill's instructions, loaded only when the model chooses the skill. */
  body: string
}

/** Input of `skillManager/removeSkill`. */
export interface SkillRemoveInput {
  /** Name of a managed skill. */
  name: string
}

/** Input of `skillManager/describeSkill`. */
export interface SkillDescribeInput {
  /** Name of a managed skill. */
  name: string
  /** Text to store; when omitted the model writes one from the skill's instructions. */
  description?: string
}

/** Outcome of a mutating call: a failure is data, so the UI shows the reason inline. */
export interface SkillActionResult {
  /** Whether the call changed the skills folder. */
  ok: boolean
  /** Failure reason when `ok` is false. */
  error?: string
  /** Name the call acted on. */
  name?: string
  /** The description that was stored, so the UI can show what the model wrote. */
  description?: string
}
