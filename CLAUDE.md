# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
pnpm install          # also runs `nuxt prepare` (postinstall) — required before typecheck
pnpm dev              # dev server on http://localhost:3000
pnpm generate         # static build into .output/public (what CI deploys)
pnpm build            # Node-server build
pnpm preview
pnpm test             # vitest run
pnpm test:watch
pnpm pack:rulepacks   # zip every non-SRD app/data/ fragment into out/rulepacks.zip
```

`pack:rulepacks` writes to `out/` (gitignored), *not* `dist/` — after a build `dist/` is
Nuxt's link to `.output/public`, the directory the deploy workflow uploads, so a zip of
non-SRD book content written there would ride along into a public deploy.

Single test file / single test:

```bash
pnpm test tests/unit/levelUpService.test.ts
pnpm test -t "applies an ASI"
```

Typecheck (no npm script exists for this):

```bash
pnpm exec vue-tsc -b --force
```

**Build mode (`-b`) is required.** `tsconfig.json` has `"files": []` plus `"references"`, so
`vue-tsc --noEmit -p tsconfig.json` type-checks *nothing* and exits 0 — it silently passes
even with dozens of real errors, including template errors in `.vue` files. Note `tests/`
is not covered by either form, since the `.nuxt` project configs only include `app/`.

`@antfu/eslint-config` and `eslint` are installed but there is **no `eslint.config.*` file and no `lint` script** — `pnpm exec eslint .` fails. Don't tell the user to run lint; match surrounding style manually.

CI (`.github/workflows/ci.yml`) runs only `pnpm build` + `pnpm test` on PRs to `main`. Pushing a `v*.*.*` tag deploys `pnpm generate` output to Cloudflare Pages.

## Architecture

Nuxt 4 with `ssr: false` — a pure client-side SPA/PWA. There is no backend and no server routes; everything lives in IndexedDB (Dexie, `app/db/index.ts`, two tables: `characters`, `rulepacks`). `~` aliases `app/` in both `nuxt.config.ts` and `vitest.config.ts`.

### Rulepacks are the rules engine

Game content is data, not code. A **rulepack** (`app/types/rulepack.ts`) holds races, classes, subclasses, backgrounds, feats, spells, weapons and optional features. Characters store only ids (`race`, `background`, `classes[].classId`, `spells[].spellId`) plus denormalized display names so a sheet still renders if a pack is missing.

`RulepackSchema` (`app/schemas/rulepackSchema.ts`) is actually a **fragment** schema: every content array is optional and defaults to `[]`, and it accepts top-level `subclasses` / `subraces` arrays whose entries carry a `classId` / `raceId`. `useRulepacksStore().add(fragment)` merges a fragment into an existing pack **by matching `id`** (`mergeById`, incoming wins) and distributes those patch entries into the target class/race. This is how the bundled SRD is assembled from the JSON files in `app/data/srd/`, which all share `"id": "srd-5.1"`. There is one fragment per class (`fighter.json`, `wizard.json`, …), each carrying its own subclasses nested inside the class, plus `races.json`, `subraces.json`, `backgrounds.json`, `feats.json`, `spells.json` and `beasts.json`. No SRD fragment uses the top-level `subclasses` patch array any more — `subraces.json` is the only remaining patch fragment.

The rulepacks store is also the lookup layer — `getClass`, `getSpell`, `getAllSpells`, `getSubclass`, `getOptionalFeaturesForClass`, `getAllCreatures`, `getCreature`, `getCreaturesMatching`, `getAllWeapons`, `getWeapon`, `getAllArmor`, `getArmor` search across *all* loaded packs, so custom packs transparently extend or override the SRD.

Because ids are the merge key, a custom pack is expected to **prefix its entry ids with a source abbreviation** (`mpmm-satyr`). Reusing another pack's id does **not** override it: the singular getters take the first pack in `inLookupOrder()`, which after the homebrew pack is IndexedDB key order on a reload but arrival order within a session, so a character storing a shared id can resolve to either pack. The only deliberate override is the homebrew pack, below. So two books' versions of the same race are two entries, not a conflict — the `getAll*` list getters return both, each tagged with a `sourceName` (`WithSource<T>`), and every picker labels them. Don't "fix" that by de-duplicating a list by name; the source label is the disambiguator. Those getters also sort — by name, or level-then-name for spells — so merging a pack in never reshuffles a list. `composedPack()` deliberately stays on the raw arrays: `sourceName` is for display, not for the level-up pipeline.

The search box on the Rulepacks page is `searchRulepacks()` in `app/services/rulepackSearch.ts`: by name only, across every kind plus nested subclasses/subraces and, ranked below those, named prose (features, traits). It applies the same homebrew shadowing as the list getters, and links into a pack page with `?tab=<kind>&open=<entry id>`.

### SRD seeding

`app/plugins/srd-loader.client.ts` merges the files in `app/data/srd/` on client startup. Only `SRD_FRAGMENT_ORDER` (`races`, then `subraces`) is ordered, because a patch fragment must follow the fragment defining its target; everything else is self-contained and loads alphabetically after. The loader globs the directory rather than importing each file, so adding a fragment needs no loader change. Re-seeding is gated by two things: the pack's `version` field and a `SRD_SEED_REVISION` constant tracked in `localStorage`.

**When you change anything in `app/data/srd/*.json`, bump `SRD_SEED_REVISION` in the loader** — otherwise existing users keep their stale IndexedDB copy. Load order matters: a patch fragment (`subraces.json`) must come after the fragment that defines its target.

`docs/rulepacks.md` is the pack author's guide — file format, every event type, known gaps.
When a change adds or alters something a pack can declare (a field, an event type, a merge
rule) or closes one of its listed gaps, update it in the same change; its examples are
meant to validate against `RulepackSchema`.

`tests/unit/srdData.test.ts` validates every SRD JSON file against `RulepackSchema`, so schema-invalid data fails CI.

### Editing content, and the homebrew pack

Every rulepack entry is editable in the app, and nothing is ever written back to the pack
it came from. A book is a document — re-imported whole, and the bundled SRD re-seeded from
the build whenever `SRD_SEED_REVISION` moves — so an in-place edit would be lost the next
time the app updated itself, silently. Editing an entry instead **copies it into a pack
with id `homebrew`**, keeping the original id, and `app/services/homebrew.ts` is the whole
of that mechanism.

- **The homebrew pack shadows by id.** `inLookupOrder()` sorts it to the front, so every
  singular getter in the rulepacks store finds it first; `claimedIds()` / `unshadowed()`
  drop the book's version from every *list* getter and from `composedPack()`, so a
  corrected healing word is one spell in the picker rather than two told apart by a source
  label. Two **books** sharing an id are still two entries, as they always were — that is a
  second take on the same content, where this is one take that has been edited.
- **`Rulepack.forkedFrom` records what a copy was copied from**, keyed `<kind>:<id>`, with
  an FNV-1a `hash` of the source entry as it stood at that moment. `forkStatuses()`
  re-hashes the source and reports `changed` / `source-missing`, which is what the homebrew
  page leads with. This matters because the rules data is still being corrected: a copy
  taken today shadows tomorrow's fix with nothing on screen to say so. "Keep mine"
  re-snapshots the hash; deleting the copy is the whole of the undo, since the book was
  never touched.
- **The editor exposes wording, not structure.** `ENTRY_KINDS` declares a short field list
  per kind (the scalars printed beside the name), and `proseBlocks()` finds every
  `{ name, description }` pair at any depth by *shape* — race traits, class features,
  subclass features at 6th level, creature actions, pool options — so a book this app has
  never read is editable without enumerating its paths. Level tables, `levelUpEvents` and
  ability distributions are left to the JSON tab, validated by `EntrySchemas[kind]` (one
  entry, not the whole file). A form that got those half-right would be worse than none.
- **`optionPools` has no id**, so `poolKey()` (`group|choiceId`) stands in — the same key
  `mergeOptionPools` already uses, so a copied pool patch shadows the one it came from
  instead of arriving beside it. It cannot be duplicated for the same reason.
- New entries mint `hb-<slug>` ids (`mintEntryId`), numbered only on a clash; a
  **duplicate** blanks the id so it stands beside the original rather than replacing it.
  Export on the pack page is the only way homebrew leaves the browser, since there is no
  backend.
- **A pack's name and description are the exception**: they label the pack rather than
  being rules, so `updatePackDetails` writes them onto the book itself and sets
  `labelledByPlayer`. A re-import keeps them (`applyFragment` spreads the stored pack), and
  the SRD loader re-applies only the flagged fields after a re-seed — a flag rather than a
  diff against the bundled text, which would freeze the old wording the day a build
  corrects it.

### The service worker gates the re-seed

The PWA registers with `registerType: 'prompt'`, **not** `autoUpdate`. That is a data
decision, not a UX one: the re-seed above and `migrateCharacterShape` both run at boot, so
a build that takes over unasked rewrites IndexedDB unasked. A new deploy precaches in the
background and waits; `app/composables/usePwaUpdate.ts` owns the whole decision
(`describeUpdateState` is pure and unit-tested, the rest needs Nuxt), `UpdateBanner.vue`
offers it above the bottom nav, and the About page keeps the button after a "Later" —
which is why the dismissal is a `ref` and never `localStorage`. Nothing else may call
`updateServiceWorker()`.

The version on the About page is `runtimeConfig.public.appVersion`, baked in at build time
from `NUXT_PUBLIC_APP_VERSION`, which `deploy.yml` sets to the pushed tag. Outside that
workflow it reads `dev`.

One consequence worth remembering: a client running an older `autoUpdate` worker applies
the *next* release unasked whatever this says, because that decision lives in the worker
already installed. A release that changes stored data therefore wants a release of its own
in front of it.

### Non-SRD books

`scripts/book-manifest.mjs` is a names-only table of contents per sourcebook;
`scaffold-books.mjs` turns it into empty stubs under `app/data/<abbrev>/`, and
`fill-book-prose.mjs` fills their `description` fields from a 5etools corpus on your own
machine (`--five <path>`). Everything under `app/data/` except `srd/` is gitignored by an
allow-list, so book text never enters the repo; `pnpm pack:rulepacks` is how you move it
between browsers. Re-running either script is additive — filled-in text is never
overwritten, and `_todo` clears once an entry has no empty descriptions left.

`optionPools` is the one scaffolded category that is not a flat list: the manifest lists
options one per line (`['Eldritch Mind', { group: 'eldritch-invocation' }]`, plus any
`minLevel` / `requiresOption` / `requiresSpell` gate the book prints), and the scaffold
groups them into one pool entry per target on the way out, flattening again on the way in
so ids still match.

### Level-up event pipeline

Level-up is a three-stage pipeline in `app/services/levelUpService.ts`, driven by `levelUpEvents` declared per class-level (and per subclass-level) in rulepack JSON:

1. `resolveLevelUpEvents(character, classId, newLevel, rulepack, optionalFeatures)` — translates the declarative `LevelUpEventDef`s (`app/types/rulepack.ts`) into runtime `LevelUpEvent`s (`app/types/events.ts`), skipping choices already made (e.g. a subclass already chosen) and adding the implicit HP / hit-die events.
2. `getAutomaticEvents` / `getChoiceEvents` split them; `app/pages/characters/[id]/levelup.vue` drives the UI for the choice events and produces `ResolvedChoice` objects.
3. `applyAutomaticEvents(...)` then `applyResolvedChoices(...)` return new `Character` objects.

There are three distinct type families here — `*EventDef` (JSON/rulepack), `*Event` (runtime), `Resolved*` (player answer). Adding a new level-up mechanic means touching all three plus the Zod `LevelUpEventDefSchema` discriminated union and the wizard page.

Non-obvious rules encoded in that service:

- **Regular spell slots are derived, not stored.** `baseSpellSlots()` in `app/services/spellcasting.ts` reads them off the character's classes: full casters count fully, half casters halve rounded down, pact magic not at all. With a *single* spellcasting class that class's own table applies — a paladin 5 has four 1st- and two 2nd-level slots, where a caster level of 2 would give three 1st only. `character.spellSlots` persists only `used` plus an optional manual `bonus`, so no level-up event writes slots. **Warlock `pactMagic` slots are absolute** and live in `character.warlockSlots`, separate from `character.spellSlots`.
- Slots come from the combined caster level, but **what a class may learn is capped by that class's own level** (`maxSpellLevelForClass`): a cleric 1 / wizard 1 has a 2nd-level slot yet may only prepare 1st-level spells from either list.
- **Multiclassing** lives in `app/services/multiclass.ts`. Entering a class as an additional class grants the SRD's reduced proficiency set from `ClassDefinition.multiclassing` and never saving throws; prerequisites warn rather than block.
- Class level tables contain placeholder feature names for subclass features ("Primal Path Feature", "Martial Archetype"). `isSubclassPlaceholder` regex-filters them out when the character's subclass supplies real features at that level. The pick-level names that share a word with a real feature ("Sacred Oath" / "Oath Spells", "Arcane Tradition" / "Arcane Recovery") are matched as whole names only.
- Changing CON (via ASI or feat) retroactively adjusts `hp.max`/`hp.current` by the modifier delta × total level. Feats with `hpBonusPerLevel` (Tough) apply retroactively *and* set `character.hpBonusPerLevel` for future level-ups.
- **A `CHOOSE_OPTION` pool gates its own entries.** `ChooseOptionDef` carries `minLevel`, `requiresOption` (another choice's answer — the Pact Boon behind Thirsting Blade) and `requiresSpell` (eldritch blast behind Agonizing Blast); `optionAvailable()` is the single check, and the service applies it against the *stored* character. A gate the same level-up run answers is not stored yet, so the wizard re-answers against a projected character — see `projectedCharacter` in `levelup.vue`.
- **A pack can widen a pool it does not own.** A book's Eldritch Invocations have nowhere
  to live otherwise: the SRD prints the whole pool inline on every warlock level that
  picks from it, and fragments merge by id, so adding one invocation would mean
  redeclaring the warlock class. A top-level `optionPools` array (`OptionPoolPatch`) names
  the *pool* instead — `group` for a shared pool (`eldritch-invocation`, `metamagic`,
  `fighting-style`) or `choiceId` for a choice that declares no group (`pact-boon`, which
  Tasha's widens with Pact of the Talisman). `poolExtras()` in `levelUpService` unions
  them in wherever the pool is read: the pick, the `REPLACE_OPTION` offer, and
  `poolPickFeature`. Nothing distributes them into a class, so they only have to reach
  `composedPack()`; a book therefore stays a separately removable pack.
- **`REPLACE_OPTION` trades one pool pick for another** (a warlock swapping an invocation on every level). It is declared per class-level like any other event, and `resolveOptionReplacement()` returns undefined unless there is both something to trade and something to trade it for. The swap overwrites the *same* choice id, so a pool's number of picks cannot drift.
- **`CHANGE_SPELL` is the same trade for a known spell.** The SRD bard, ranger, sorcerer and warlock declare it on levels 2–20; `resolveSpellChange()` offers it only when the class knows a spell to give up and there is one to take, filtering the replacement through `spellMatchesChoice` at the class's own cap (`classes` defaults to the `addTo` list when a pack names neither `classes` nor `schools`). What may be given up is found by `isTradeableSpell` — filed under that class, not always-prepared, no free cast or resource cost — and `RESOLVED_CHANGE_SPELL` removes by the same test, so a granted copy of the same spell survives. `amount: 2` raises two events, and the wizard re-resolves each against `projectedCharacter`, whose stubs for this run's picks are marked always-prepared so a spell learnt this level is not offered back up.
- **A pick from a grouped pool gets its own feature**, id `option-<choiceId>`, so the sheet names it — `chosenOptions` alone left a warlock showing "Eldritch Invocations" and nothing else. Ungrouped one-off choices (Pact Boon, Totem Spirit) keep the older behavior of renaming the feature that raised them. `backfillPoolPickFeatures()` adds them to characters levelled before this existed.
- **Which feature an ungrouped pick renames is found structurally, never by substring.** `findOptionChoiceSite()` looks only at the features declared on the very level that declares the choice, and picks the one the choice id is named after, or the level's sole feature, or the one a pack names outright in `CHOOSE_OPTION.feature`. Matching `feature.id.includes(choiceId)` over the whole character both destroyed a Cavalier's Bonus Proficiency and missed a Storm Herald's Storm Aura entirely. A grouped pick annotates nothing — it already has its `option-` feature, and doing both showed the pick twice. The option's text is **appended** to the feature's, never substituted: the book paragraph is what the sheet is for.
- **A saving-throw proficiency is its own event.** `GAIN_SAVE_PROFICIENCY` writes `Character.savingThrowProficiencies`, because `GAIN_PROFICIENCY` files a word in `otherProficiencies` and nothing reads that list for an ability name. Its `ability` takes `'increased'` in the sense `SpellAbilityRef` already means, so Resilient's save follows the feat's own increase without a second question; a still-unanswered increase emits nothing, and `RESOLVED_FEAT_ABILITY` replays it. A book offering a *choice* of save (Elegant Courtier's Int-or-Cha) is a `CHOOSE_OPTION` whose arms carry the grant via `whenOption`.
- **The expertise question is asked before a subclass is stored.** `projectSkillProficiencies()` therefore folds in both this run's `RESOLVED_SKILL` answers and the automatic `GAIN_PROFICIENCY` skills of a subclass `RESOLVED_SUBCLASS` confirmed in the same run — the Scout's Survivalist grants Nature and Survival and then doubles those same two.
- **A subrace can replace one of the race's traits.** `Subrace.replacesRaceTraits` names them, and a race's `levelUpEvents` group carries an optional `trait` tag so the events go with the trait — the SCAG tiefling bloodlines replace Infernal Legacy (spells and all), a half-elf descent replaces Skill Versatility. The creation wizard filters the same names out of the trait list and the stored features.
- **`CHOOSE_SKILL` is declarable from JSON**, with `from` defaulting to all eighteen skills — the half-elf's two, a feat's three. The wizard's picker greys out skills the character already has. It takes `whenOption` like a `GRANT_SPELLS` does, so one arm of a variant can ask for skills while another grants spells; `resolveUnlockedChoices` raises it when the option is answered in the same run.
- **A race or subrace `CHOOSE_OPTION` pick becomes a named feature**, and its guarded grants are applied by `RESOLVED_OPTION` — through `grantSpellsEvent`, so the ability, free casts and fixed slot level survive. Grants sitting at a later level are held back by the group's `level`, since the answer is given once. This is how the half-elf descents are modelled: one choice, each arm carrying its own consequence.
- **`GAIN_PROFICIENCY` and `SET_SPEED` take `whenOption` too**, so an arm of a choice can grant weapon proficiencies (Elf Weapon Training) or a speed (Fleet of Foot). `SET_SPEED` writes one movement mode on the character; a subrace that simply *has* the speed uses `speedOverrides` instead.
- **`Subrace.speedOverrides` is merged over the race's speeds** by `raceSpeeds()` in `multiclass.ts`, key by key, and the sheet prints fly/swim/climb beside the walk box. The character's stored `speeds.walk` stays editable, so the sheet's backfill for older characters adds only the modes beyond walking.
- **`Race.subraceOptional` makes the wizard offer "None".** A dwarf or an elf must pick a subrace; a half-elf, human, tiefling, half-orc or dragonborn is complete as printed, and once a sourcebook adds variants to one of those, forcing a pick made the plain race unbuildable.
- **`GRANT_FEAT` names the feat where `CHOOSE_FEAT` asks for one** — thirteen backgrounds
  across five books are printed "you gain the Tough feat". `resolveGrantFeat` denormalizes
  everything the feat does without the player into one automatic event, the way
  `GRANT_SPELLS` is denormalized, because `applyAutomaticEvents` has no rulepack to look
  the feat back up in. `withOption` pre-answers a question the feat itself asks (Magic
  Initiate's class) by recording the answer on the character view `resolveFeatEvents` is
  handed, so the feat's guarded events come back unlocked and its `CHOOSE_OPTION` is not
  asked a second time; the answer is written onto the feat's own feature name, since no
  `RESOLVED_OPTION` in the run will do it. A feat the character already has, or an id the
  pack lacks, emits nothing — an unresolvable grant must not break the level-up around it.
  A granted feat carrying an `abilityScoreChoice` is still a *question*: the grant comes
  with a `CHOOSE_FEAT_ABILITY` beside it, and `RESOLVED_FEAT_ABILITY` re-runs the feat's
  automatic events once the answer is in, because a spell keyed to `'increased'` resolved
  to nothing while the increase was pending. `CHOOSE_FEAT` from a *race* is the one arm
  still missing: it is declarable, and Variant Human and Custom Lineage declare it, but the
  race/subrace/background switch in `resolveLevelUpEvents` has no case for it, so that feat
  is never asked.
- **`Character.senses` and the three damage/condition lists merge unlike a speed does.**
  `raceSenses()` takes the **larger** range per mode, because a subrace granting *less*
  darkvision than its race is a variant widening one sense, not an instruction to blind the
  character down to the smaller number. `raceResistances()` **unions**
  `damageResistances` / `damageImmunities` / `conditionImmunities`, since Hellish
  Resistance and a bloodline's own resistance were both printed. `Subrace.speedOverrides`
  alone **overwrites**, which it can afford to because a race rarely prints two conflicting
  speeds for one mode. Do not assume the three behave alike; `SET_SENSE` is the separate
  event for a sense hanging off a choice (Custom Lineage's darkvision-or-skill arm), the
  way `SET_SPEED` is for a speed.
- **An optional class feature can carry mechanics.** `OptionalClassFeature.levelUpEvents`
  is resolved by `resolveOptionalFeatureEvents`, with `addTo` defaulting to the feature's
  own class and `origin` to `'class'` — without it a Tasha's feature was inert text the
  wizard offered and the sheet listed while nothing it granted reached the character. Like
  a feat it has no level of its own, so it fires everything the moment it is taken, and it
  mirrors `resolveFeatEvents`'s excluded set for the same reason (`ADD_FEATURE`, slots,
  `CHOOSE_SUBCLASS`, a nested `CHOOSE_FEAT` presuppose a level being gained). The
  limitation that falls out: `GRANT_SPELLS` has no `minLevel`, so Primal Awareness can
  express only its 3rd-level *speak with animals* — the 5th, 9th, 13th and 17th rows of its
  table have nowhere to go.
- **`applyFeatAutomaticEvents` is the single applier for the automatic half** of a feat, an
  optional feature and a subclass's confirmation level. The shapes those three resolvers
  produce are identical, so none of them needs a copy — and every copy that existed was a
  whitelist of event types that grew one incident at a time and dropped the rest in
  silence: a Moon druid lost `SET_WILD_SHAPE_LIMITS`, a granted feat's nested `GRANT_FEAT`
  and a feat's `GRANT_SPELLCASTING` went the same way. Several bugs on this branch were
  that one shape. Call it rather than listing types; what it does not cover is what
  presupposes a level actually being gained — `ADD_HP`, hit dice, slots, `ADD_FEATURE`.
- **Character creation applies the whole of level 1 through the pipeline**, via
  `resolveFirstClassLevel`, which resolves the level once so the decision and the
  application can never read it differently. It has two endings: a level that raises a
  question returns the character untouched and hands the whole level to the level-up wizard
  (stored back at `level: 0`), and a level that raises none is applied on the spot at `max`
  hit points. **`new.vue` must hand it `hp {0,0,0}`, `hitDice []` and
  `classes[0].level = 1`** — `ADD_HP` and `UPDATE_HIT_DIE` are automatic events like any
  other and supply both, a figure worked out beside the pipeline is counted twice, and the
  level being gained has to be on the character already or a granted feat's retroactive hit
  points (Tough's +2 per level) miss the 1st level. `classes[0].subclassId` may already be
  set, by the class step of a class that picks at 1st level, and is absent — never `''` —
  when nothing was picked, since the pipeline asks for a subclass only while the id is
  undefined. `RESOLVED_SUBCLASS` drops that level's class-table placeholder ("Divine
  Domain") when the subclass has features there, as `resolveLevelUpEvents` does, so a
  subclass set before level 1 and one picked in the level-up wizard build the same
  character. That contract is guarded by comments in a page file and nothing else: no
  test reaches into `new.vue`.

### Derived stats

`app/composables/useCharacterStats.ts` computes everything derivable (modifiers, proficiency bonus, saves, skills, AC, initiative, spell DC, bardic inspiration) — nothing derived is persisted. Fields typed `number | null` on `Character` (`armorClass`, `initiative`, `attacks[].bonus`) mean "null = use the computed value"; the composable resolves them. It uses Nuxt auto-imports (`ref`, `computed`), so under the `node` vitest environment only its pure exports (`abilityMod`, `proficiencyBonus`) are unit-testable.

### Persistence gotcha

Dexie cannot structured-clone Vue reactive proxies. Anything going into IndexedDB is deep-cloned first (`JSON.parse(JSON.stringify(...))` in both stores), and `structuredClone` inside `levelUpService` requires callers to pass `toRaw(...)`. Keep that when adding write paths.

`app/pages/characters/[id]/index.vue` also runs `repairFeatures()` on load — back-filling missing `description`/`usesMax`/`recharge` on stored features from the rulepack's `featureDefinitions` and re-saving. This is the migration mechanism for characters created before feature data was enriched; there is no Dexie version migration (schema is still `version(1)`).

**Shape migrations go in `app/services/characterMigration.ts`.** The characters store reads raw from Dexie in *both* `loadAll` and `getById`, so a migration placed only in `CharacterSchema` never runs for stored characters — the schema guards the import boundary alone. `migrateCharacterShape()` is called from both the store and the schema's transform so there is one implementation, and it is deliberately tolerant: it never rejects a character.

### Validation boundary

All external JSON (character import, rulepack import from file or URL) goes through Zod in `app/services/characterIO.ts` / `rulepackImport.ts`. Both rulepack entry points return an *array* of fragments: they sniff the leading bytes and unpack a zip through `app/services/zip.ts` (a dependency-free reader over `DecompressionStream`), so one file can carry a whole book. Zip entries are re-ordered so patch fragments merge last, mirroring `SRD_FRAGMENT_ORDER`, and a single invalid fragment fails the whole import rather than merging half a book. `importFromUrl` restricts to http/https and uses `credentials: 'omit'`; the *caller* is responsible for showing the URL to the user for confirmation before fetching (documented anti-SSRF contract in that file). `CharacterSchema` must stay in sync with `app/types/character.ts` by hand — they are separate declarations.

## Notes

- Every SRD fragment declares `"version": "5.1"`. Keep them in sync — the loader reads the version from `races.json` only, so a mismatch there silently changes re-seed behavior for existing users.
- `Character` carries a few deprecated/transitional fields. `spellcastingAbility` is superseded by `classSpellcasting[sourceId].ability`, which `SpellsPanel` now reads so a multiclass caster gets a DC per list; the old field is still what `useCharacterStats` exposes as `spellSaveDC`/`spellAttackBonus` and what feat `spellcasting` prerequisites check, so it is written at creation and left alone. The flat `spells` array is still the source the sheet renders from; `classSpellcasting` carries the per-source ability and is populated by migration and by `SET_SPELLCASTING_ABILITY` on level-up.
- `classSpellcasting` is keyed by *source*, not strictly by class: entries carry `origin` (`class` | `race` | `background` | `feat`), an optional `label`, and `abilityChosen`, so a race or background grant can use its own ability without another shape change.
- `Character.hitDice` is one pool **per class** (`HitDicePool[]`), because a fighter/wizard spends d10s and d6s separately. A long rest recovers half the character's total, largest die first.
- Tailwind uses a custom dark palette (`surface`, `primary`, `accent`, `danger`, `success`) in `tailwind.config.ts` with `darkMode: 'class'`; the app is dark-only in practice. Prefer these tokens over raw hex/slate values in new components.
- **`primary` and `accent` are player-chosen**, per character (`Character.theme`) over a
  per-device default (localStorage, `useTheme.ts`) over the built-in palette, resolved per
  colour by `resolveTheme()` in `app/services/theme.ts`. Tailwind reads both from CSS
  custom properties, the built-in values sit on `:root` in `main.css` (a test keeps the
  two in step), and a theme is one swatch per colour with the other shades derived. Only
  the shades the config defines exist — `primary-300`, `accent-600` and friends generate
  no CSS — so adding a shade means adding it in all three places. The sheet calls the
  accent "Secondary". In CSS, write `rgb(var(--color-primary-500))`, not
  `theme(colors.primary.500)`.
- **An attack is derived the way a save is.** `app/services/attacks.ts` computes the roll
  from `ability` + proficiency + three named bonus slots (`magic`, `feat`, `misc`), with
  the same three again on damage and its own `damageAbility` — a thrown finesse weapon
  need not damage with the ability it attacks with. The slots stay apart rather than
  summed because they leave independently: the +1 with the weapon, the style with a
  retrain. `AttackEntry.bonus` survives as a total that overrides the lot, and is what a
  character created before this carries; `migrateCharacterShape` gives those an explicit
  ability and proficiency reproducing exactly what the old sheet displayed, plus
  `damageAbility: 'none'`, since a legacy `damageDice` ("1d8+3") already has the modifier
  written into it. Weapons are rulepack data (`app/data/srd/weapons.json`), so the
  picker in `AttackEditModal.vue` lists a book's weapons beside the SRD's; `properties`
  are lowercased by the schema because `finesse` and `thrown` pick the default ability.
- **Character art is stored in the character**, as a list of base64 data URLs
  (`Character.images`), shown on the Notes tab. There is no file store to point at, so a
  picture that does not travel inside the record does not survive an export or a move to
  another browser. `app/services/characterArt.ts` downscales and re-encodes every upload
  before storing it (WebP where the browser has it, JPEG otherwise) — it is what keeps a
  phone photo from putting megabytes into IndexedDB and into every export after it, and it
  drops the EXIF GPS tag on the way. `CharacterSchema` checks the data URL against the
  raster types that pipeline writes, since an imported file otherwise decides what the
  sheet puts in an `<img src>`.
- **Armour class is derived the way an attack is.** `app/services/armorClass.ts` builds it
  from a base, the Dexterity that base admits, an optional second ability, a shield and
  the same three named slots (`magic`, `feat`, `misc`), stored on the character as
  `armorClassConfig`; `armorClass` survives as the hand-entered total that overrides the
  lot, which is what a character created before this carries. Armour is rulepack data
  (`app/data/srd/armor.json`), and the `unarmored` category is where the features that
  stand in for armour live — Unarmored Defense, Draconic Resilience, natural armour are
  all "base + Dex + maybe a second ability", so they are rows in the same list rather
  than a hard-coded union, and a book can add a tortle's shell without code. An entry
  sets `shieldAllowed: false` where its wording forbids one (a monk's Unarmored Defense,
  not a barbarian's); the calculator drops the shield and says why rather than silently
  dropping it. Nothing switched on mid-fight belongs here — Shield, Blade Song and
  barkskin last a minute, and this is the number on the sheet.
- **Starting equipment is class data turned into a kit.** A class declares its printed
  bullets (`startingEquipment`) and its wealth roll (`startingWealth`);
  `app/services/startingEquipment.ts` resolves the creation wizard's picks into items,
  weapons and armour, and `new.vue` carries the items, makes an attack of every weapon and
  stores the best of the ways to dress as `armorClassConfig` (`bestStartingArmorClass`),
  a tie going to the unarmored feature — the armour is then left to be sold, where Unarmored
  Defense costs nothing to keep. Gold buy *replaces* the class's and the background's items,
  coin included: the figure rolled or entered is the whole purse. "(If proficient)"
  options, the armour candidates and each attack's proficiency are judged against every
  1st-level grant — class, chosen subclass, and the race's, subrace's and background's
  unguarded `GAIN_PROFICIENCY` events (`originProficienciesAtFirstLevel`), so a hill
  dwarf's warhammer counts. The selection is reset whenever the class, subclass, race,
  subrace or background changes, because `isSelectionComplete` accepts any known weapon
  id and a pick made under other proficiencies would otherwise pass it.
- **A saving throw is derived the way an attack is, and what adds to it is found by
  wording.** `app/services/savingThrows.ts` builds the roll from the ability modifier, the
  proficiency bonus where the class grants it, whatever the character's features say, and
  the same three named slots an attack, an armour class and an initiative roll keep apart
  (`magic`, `feat`, `misc`, stored as `savingThrowBonuses`). The sniff reads the sentence
  rather than a list of names: a paladin's Aura of Protection says the creature "gains a
  bonus to the saving throw equal to your Charisma modifier (with a minimum bonus of +1)",
  so a book this app has never read gets the same treatment. A flat "+2 bonus to
  Constitution saving throws" is scoped to the ability it names; an unqualified one lands
  on all six. `savingThrowAbilityBonus` overrides that one reading — `null`/absent derives
  it, `{ ability: 'none' }` switches a misread aura off, naming an ability turns one on
  for homebrew or for the round spent inside someone else's aura — and it *replaces* the
  derived aura rather than stacking, since both answer the same question. The slots come
  in two layers: `savingThrowBonuses` applies to every save, because nearly everything
  that adds a number to a save adds it to all of them and a cloak of protection entered
  six times is six chances to enter it differently, and `savingThrowBonusesByAbility` is
  the same three slots for the one save that does not share them (a periapt of health on
  Constitution). They stack rather than override; the working labels the per-ability lines
  `Magic (Constitution only)` so two `Magic` rows do not read as a bug, and
  `compactBonusesByAbility()` drops the abilities nobody singled out, so opening the
  editor on all six leaves nothing behind in the record.
- **Half a proficiency bonus is derived too, and never stored as a proficiency level.**
  `app/services/halfProficiency.ts` reads a bard's Jack of All Trades off the wording the
  way an aura is read: the sentence has to name half a proficiency bonus *and* a check, so
  a half that goes to a saving throw or to damage is not one. The sniff also carries what
  the sentence scopes it to — a Champion's Remarkable Athlete names Strength, Dexterity
  and Constitution and rounds *up*, where Jack of All Trades names no ability and rounds
  down — which is why the abilities and the rounding are read per feature rather than
  hard-coded; two features covering the same check take the better rounding rather than
  stacking. `Character.halfProficiencyChecks` overrides it (null = derive, false switches
  a misread off, true turns it on for all six), the `carryingCapacityMultiplier` idiom.
  Nothing about it is persisted and `ProficiencyLevel` stays `0 | 1 | 2`: it applies only
  where there is no proficiency, so it can never stack with the whole. The skill modal's
  three boxes (half, proficient, expertise) are one answer and clear each other; Half
  writes `Character.skillHalfProficiency[skill]` only where it disagrees with the
  features (`skillHalfProficiencyBonus`), the same override idiom one skill at a time. The half shows as a diagonally
  half-filled dot (`.proficiency-dot.half`), since a hollow ring is already the "none"
  state. Initiative gets it as well — it is a Dexterity check — added in
  `initiativeBreakdown` rather than by the feature sniff, and suppressed when a part on
  the roll already carries a whole proficiency bonus (a harengon's trait).

- **Carrying capacity is derived, and what doubles it is found by wording.**
  `app/services/equipment.ts` builds it from Strength × 15, doubled once per feature
  whose text both mentions carrying capacity and says it is doubled or counts you one size
  larger — Powerful Build and the bear Aspect of the Beast both phrase it that way, so a
  race or totem from any book works without a code change where a name list would only
  know the names written into it. A sniff is a guess, so
  `Character.carryingCapacityMultiplier` overrides it (null = derive), which is the
  `armorClass` idiom again. Nothing stores a character's size, so size is not a factor.
  Weight is optional per `EquipmentEntry` because a list that demands a number per line is
  one nobody fills in: the total covers what has been weighed and the sheet says how many
  entries it skipped. Coins count at fifty to the pound, which `countCoinWeight` turns
  off for a table that ignores it — `coinWeight()` reports the purse either way and only
  the total forgets it, so turning it back on is an informed choice.
- **A proficiency's group is derived, and the list stays flat strings.**
  `otherProficiencies` mixes four things — "simple", "light", "Common", "thieves' tools" —
  because that is the wording `isProficientWithWeapon` and `isProficientWithArmor` match
  against, and nothing in the data says which is which.
  `app/services/proficiencies.ts` works the group out from the wording and from the
  weapon, armour and race-language names the loaded books supply, and `proficiencyLabel`
  prints the noun a bare category leaves out ("simple" → "Simple Weapons"), re-casing only
  the names that came out of a data file. A guess is a guess, so
  `Character.proficiencyGroups` overrides it per entry — the `armorClass` idiom — and the
  sheet's editor writes one only where it disagrees, so a book that later teaches the
  sheet that word changes nothing. Creation adds the class's and background's tools and
  the background's language count, which used to be dropped; a count is stored as the
  prompt it is, and the panel prints an entry whose wording is still a prompt as a dashed
  chip.

- **The item tracker under Attacks counts the inventory line itself.** − and + change
  `EquipmentEntry.quantity`; nothing stores a second number, so the tracker and the Items
  tab cannot drift. The character keeps only presentation, by inventory id:
  `trackedItemIds` (row order) and `untrackedItemIds` (ammunition the player took off).
  Ammunition is tracked without asking, read off the name by `isAmmunition()` in
  `app/services/itemTracker.ts`, which is how characters made before this get their
  arrows too. Adding, removing and reordering live behind the card's Edit button; the drag
  handle stops its touches reaching the page so the tab swipe cannot fire mid-drag.
- **An item name loses the source it was filed under.** Book content names an item the way
  5etools does (`fine clothes|phb`), and the pipe is a corpus disambiguator that was never
  meant to be read. `cleanEquipmentName()` strips it at creation *and* in
  `migrateCharacterShape`, which is what fixes the sheets already carrying it. It
  re-cases only names that carried a source — those came from a lowercase data file — and
  leaves a name a player typed exactly as typed.
- Tailwind's `capitalize` title-cases *every* word, so it belongs only on values the
  schema stores lowercase — a damage type, a weapon property. Over a range or free text it
  produces "150/600 Ft." and re-cases whatever the player typed.
- **The skill and saving-throw dots only display.** A single tap used to change them and a
  thumb scrolling the sheet tapped them by accident, so holding a row (`useLongPress`)
  opens that one skill's `SkillModal.vue` or that save's `SavingThrowsModal.vue`, where
  proficiency is a checkbox (three exclusive ones for a skill: half, proficient,
  expertise). A tap on a save's number still opens its modal too.
  `Character.skillBonuses` is the per-skill misc bonus the skill modal edits, sparse and
  added in `useCharacterStats`' `skillBreakdowns`.
- The sheet is mobile-first: six tabs (Combat, Abilities — the skills, Spells, Features, Items, Notes) with touch-swipe navigation implemented in `app/pages/characters/[id]/index.vue`; tab components in `app/components/sheet/` receive the character and emit `update` patches upward (the page owns saving).
