<script setup lang="ts">
import type { Character, SkillKey, ProficiencyLevel } from '~/types/character'
import { useCharacterStats } from '~/composables/useCharacterStats'
import { useLongPress } from '~/composables/useLongPress'
import { orderSkills, SKILLS, SKILL_ABILITY_LABELS, type SkillAbility, type SkillSort } from '~/services/skillOrder'

const props = defineProps<{ character: Character }>()
const emit = defineEmits<{ update: [Partial<Character>] }>()

const characterRef = computed(() => props.character)
const stats = useCharacterStats(characterRef)

const sort = computed(() => props.character.skillSort ?? 'alphabetical')
const groups = computed(() => orderSkills(sort.value, props.character.skillProficiencies, stats.skillHalfProficiency.value))

const SORT_OPTIONS: { value: SkillSort; label: string }[] = [
  { value: 'alphabetical', label: 'A–Z' },
  { value: 'proficiency', label: 'Proficient' },
  { value: 'ability', label: 'By ability' },
]

function setSort(value: SkillSort) {
  if (value !== sort.value) emit('update', { skillSort: value })
}

function abilityShort(a: SkillAbility) { return a.charAt(0).toUpperCase() + a.slice(1) }

/**
 * The dots only show proficiency; changing it takes a hold on the skill, which opens its
 * own modal. A single tap on a dot used to cycle it, and a thumb scrolling the sheet
 * tapped them by accident.
 */
const editing = ref<SkillKey | null>(null)
const { pressing, bind: bindHold } = useLongPress<SkillKey>(key => editing.value = key)

const editingLabel = computed(() => SKILLS.find(s => s.key === editing.value)?.label ?? '')

function saveSkill(patch: Pick<Character, 'skillProficiencies' | 'skillBonuses' | 'skillHalfProficiency'>) {
  emit('update', patch)
}

function fmt(n: number) { return n >= 0 ? `+${n}` : `${n}` }

function profLevel(key: SkillKey): ProficiencyLevel {
  return (props.character.skillProficiencies[key] ?? 0) as ProficiencyLevel
}

/**
 * The feature lending this skill half a proficiency bonus, or null.
 *
 * Derived unless the player ticked or cleared Half for this skill in its modal, and never
 * a proficiency level — a bard who takes the proficiency loses the half on its own.
 */
function halfSource(key: SkillKey): string | null {
  return stats.skillHalfProficiency.value[key] ?? null
}

function dotTitle(key: SkillKey): string | undefined {
  const half = halfSource(key)
  return half ? `${half}: half proficiency` : undefined
}
</script>

<template>
  <div>
    <div class="flex items-center justify-between gap-2">
      <p class="section-header flex items-baseline gap-2">
        Skills
        <span class="text-[10px] normal-case tracking-normal font-normal text-slate-600">hold to edit</span>
      </p>
      <div class="flex rounded-md bg-surface-800 p-0.5 text-[11px]" role="group" aria-label="Sort skills">
        <button
          v-for="opt in SORT_OPTIONS"
          :key="opt.value"
          type="button"
          class="px-2 py-0.5 rounded transition-colors"
          :class="sort === opt.value ? 'bg-surface-600 text-white' : 'text-slate-500 hover:text-slate-300'"
          :aria-pressed="sort === opt.value"
          @click="setSort(opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>
    <div class="card space-y-3">
      <div v-for="group in groups" :key="group.ability ?? 'all'">
        <p v-if="group.ability" class="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
          {{ SKILL_ABILITY_LABELS[group.ability] }}
        </p>
        <div class="divide-y divide-surface-700/50">
          <div
            v-for="skill in group.skills"
            :key="skill.key"
            class="flex items-center gap-3 py-1.5 first:pt-0 last:pb-0 -mx-2 px-2 rounded select-none transition-colors"
            :class="pressing === skill.key ? 'bg-surface-700' : ''"
            :title="`Hold to edit ${skill.label}`"
            v-bind="bindHold(skill.key)"
          >
            <span
              class="proficiency-dot cursor-default"
              :class="{
                'half': halfSource(skill.key) !== null,
                'active': profLevel(skill.key) === 1,
                'expertise': profLevel(skill.key) === 2,
              }"
              :title="dotTitle(skill.key)"
            />
            <span class="flex-1 text-sm text-slate-300">{{ skill.label }}</span>
            <span v-if="!group.ability" class="text-[10px] text-slate-500 w-6 text-right">{{ abilityShort(skill.ability) }}</span>
            <span class="font-mono text-sm font-semibold w-8 text-right" :class="stats.skills.value[skill.key] >= 0 ? 'text-white' : 'text-slate-400'">
              {{ fmt(stats.skills.value[skill.key]) }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <SheetSkillModal
      v-if="editing"
      :open="!!editing"
      :character="character"
      :skill="editing"
      :label="editingLabel"
      @save="saveSkill"
      @close="editing = null"
    />
  </div>
</template>
