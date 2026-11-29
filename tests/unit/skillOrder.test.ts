import { describe, expect, it } from 'vitest'
import { orderSkills } from '~/services/skillOrder'

const labels = (g: { skills: { label: string }[] }) => g.skills.map(s => s.label)

describe('orderSkills', () => {
  it('defaults to one alphabetical list', () => {
    const groups = orderSkills(undefined, {})
    expect(groups).toHaveLength(1)
    expect(groups[0]!.ability).toBeNull()
    expect(labels(groups[0]!)).toHaveLength(18)
    expect(labels(groups[0]!)).toEqual([...labels(groups[0]!)].sort((a, b) => a.localeCompare(b)))
  })

  it('ignores proficiency when alphabetical', () => {
    const groups = orderSkills('alphabetical', { stealth: 2 })
    expect(labels(groups[0]!)[0]).toBe('Acrobatics')
  })

  it('groups by ability: expertise, proficiency, half, then the rest, each alphabetical', () => {
    const groups = orderSkills('ability', { stealth: 2, sleightOfHand: 1, perception: 1, religion: 1 }, {
      acrobatics: 'Jack of All Trades', arcana: 'Jack of All Trades', religion: 'Jack of All Trades', history: null,
    })
    expect(groups.map(g => g.ability)).toEqual(['str', 'dex', 'int', 'wis', 'cha'])
    expect(labels(groups[1]!)).toEqual(['Stealth', 'Sleight of Hand', 'Acrobatics'])
    expect(labels(groups[2]!)).toEqual(['Religion', 'Arcana', 'History', 'Investigation', 'Nature'])
    expect(labels(groups[3]!)).toEqual(['Perception', 'Animal Handling', 'Insight', 'Medicine', 'Survival'])
    expect(groups.flatMap(g => g.skills)).toHaveLength(18)
  })
  it('proficiency puts expertise, proficiency and half first in one list', () => {
    const groups = orderSkills('proficiency', { stealth: 2, perception: 1, athletics: 1 }, { arcana: 'Jack of All Trades' })
    expect(groups).toHaveLength(1)
    expect(labels(groups[0]!).slice(0, 5)).toEqual(['Stealth', 'Athletics', 'Perception', 'Arcana', 'Acrobatics'])
    expect(labels(groups[0]!)).toHaveLength(18)
  })
})
