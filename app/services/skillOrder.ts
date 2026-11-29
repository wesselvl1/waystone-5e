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
 * The skills in display order. `alphabetical` is one list; `ability` groups them by the
 * ability they use (Str, Dex, Int, Wis, Cha — no skill uses Con), and within a group puts
 * the proficient and expertise skills first, each half alphabetical. Half proficiency is
 * not a proficiency here, as everywhere else.
 */
export function orderSkills(
  sort: SkillSort | undefined,
  proficiencies: Partial<Record<SkillKey, number>>,
): SkillGroup[] {
  if (sort !== 'ability') return [{ ability: null, skills: [...SKILLS].sort(byLabel) }]
  const proficient = (s: SkillInfo) => (proficiencies[s.key] ?? 0) > 0
  return ABILITY_ORDER.map(ability => {
    const inGroup = SKILLS.filter(s => s.ability === ability)
    return {
      ability,
      skills: [
        ...inGroup.filter(proficient).sort(byLabel),
        ...inGroup.filter(s => !proficient(s)).sort(byLabel),
      ],
    }
  })
}
