import type { Character, SkillKey } from '~/types/character'

export type SkillAbility = 'str' | 'dex' | 'int' | 'wis' | 'cha'

export interface SkillInfo {
  key: SkillKey
  label: string
  ability: SkillAbility
}

/** How the skills list is ordered on the sheet; stored per character as `skillSort`. */
export type SkillSort = NonNullable<Character['skillSort']>

export const SKILLS: SkillInfo[] = [
  { key: 'acrobatics', label: 'Acrobatics', ability: 'dex' },
  { key: 'animalHandling', label: 'Animal Handling', ability: 'wis' },
  { key: 'arcana', label: 'Arcana', ability: 'int' },
  { key: 'athletics', label: 'Athletics', ability: 'str' },
  { key: 'deception', label: 'Deception', ability: 'cha' },
  { key: 'history', label: 'History', ability: 'int' },
  { key: 'insight', label: 'Insight', ability: 'wis' },
  { key: 'intimidation', label: 'Intimidation', ability: 'cha' },
  { key: 'investigation', label: 'Investigation', ability: 'int' },
  { key: 'medicine', label: 'Medicine', ability: 'wis' },
  { key: 'nature', label: 'Nature', ability: 'int' },
  { key: 'perception', label: 'Perception', ability: 'wis' },
  { key: 'performance', label: 'Performance', ability: 'cha' },
  { key: 'persuasion', label: 'Persuasion', ability: 'cha' },
  { key: 'religion', label: 'Religion', ability: 'int' },
  { key: 'sleightOfHand', label: 'Sleight of Hand', ability: 'dex' },
  { key: 'stealth', label: 'Stealth', ability: 'dex' },
  { key: 'survival', label: 'Survival', ability: 'wis' },
]

export const SKILL_ABILITY_LABELS: Record<SkillAbility, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
}

const ABILITY_ORDER: SkillAbility[] = ['str', 'dex', 'int', 'wis', 'cha']

export interface SkillGroup {
  /** Null for the single, ungrouped alphabetical list. */
  ability: SkillAbility | null
  skills: SkillInfo[]
}

const byLabel = (a: SkillInfo, b: SkillInfo) => a.label.localeCompare(b.label)

/**
 * The skills in display order, each tier alphabetical:
 * - `alphabetical` (default): one list.
 * - `proficiency`: one list — expertise, then proficiency, then half proficiency, then the rest.
 * - `ability`: grouped by the ability they use (Str, Dex, Int, Wis, Cha — no skill uses
 *   Con), each group ordered as `proficiency` is.
 * `halfProficient` is the derived half (a truthy value per skill, e.g. the feature's name
 * from `useCharacterStats`); it only counts where there is no proficiency.
 */
export function orderSkills(
  sort: SkillSort | undefined,
  proficiencies: Partial<Record<SkillKey, number>>,
  halfProficient: Partial<Record<SkillKey, unknown>> = {},
): SkillGroup[] {
  const tier = (s: SkillInfo) => {
    const prof = proficiencies[s.key] ?? 0
    if (prof >= 2) return 0
    if (prof === 1) return 1
    return halfProficient[s.key] ? 2 : 3
  }
  const byTier = (a: SkillInfo, b: SkillInfo) => tier(a) - tier(b) || byLabel(a, b)
  if (sort === 'proficiency') return [{ ability: null, skills: [...SKILLS].sort(byTier) }]
  if (sort !== 'ability') return [{ ability: null, skills: [...SKILLS].sort(byLabel) }]
  return ABILITY_ORDER.map(ability => ({
    ability,
    skills: SKILLS.filter(s => s.ability === ability).sort(byTier),
  }))
}
