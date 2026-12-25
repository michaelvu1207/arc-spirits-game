# 0.3.20

24 December 2026 (evening), second and third batch: Moon Traitor is Exiled Princess; Be Fallen and do no location actions; location actions wording; Dark Loom; Aurelion; the Combat tag on seven cards; Ash Paladin 3 Fire Runes. 25 card pictures.

Changes since 0.3.19: 18 changed

## Classes

- **Aurelion**
  - description: Gains 1 VP each Awakening phase. Discarded when you are not Good (Corrupt or Fallen). → Gains 1 VP each Awakening phase while you are Good.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, gain 1 VP. If you are not Good, discard me."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, if you are Good, gain 1 VP."}]}]
- **World Ender**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you corrupt another player, gain 2 more VP."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"When you corrupt another player in [Combat], gain 2 more VP."}]}]
- **Shorekeeper**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you take damage, take 1 less for every Water spirit."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], when you take damage, take 1 less for every Water spirit."}]}]
- **Star Traveler**
  - description: Can perform each location interaction up to twice, except at the Arcane Abyss. → Can perform each location action up to twice, except at the Arcane Abyss.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"In the [Location] phase, you may do each location interaction up to two times, ex… → [{"count":1,"effects":[{"type":"benefit","description":"In the [Location] phase, you may do each location action up to two times, except …
- **Dark Loom**
  - description: Gains an Enchanted Attack Dice in the Awakening Phase while you are Evil. → Gains an Enchanted Attack Dice in the Awakening Phase.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, if you are Evil, gain 1 Enchanted Attack Dice."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, gain 1 Enchanted Attack Dice."}]}]
- **Mountain Monk**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"While you are not Evil and have no Cursed Spirits, take 2 less damage."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], while you are not Evil and have no Cursed Spirits, take 2 less damag…
- **Solar Guardian**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"For every Sun spirit you have, reduce incoming damage by 1 and deal 1 more damage… → [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], for every Sun spirit you have, reduce incoming damage by 1 and deal …
- **Hero Captain**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"If you are Good, when you defeat a monster other than Abyss Lurker, you may gain … → [{"count":1,"effects":[{"type":"benefit","description":"If you are Good, when you defeat a monster other than Abyss Lurker in [Combat], y…
- **Old Master**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you [Cultivate], gain 2 Max [Barrier] or restore 2 [Barrier]. When you take … → [{"count":1,"effects":[{"type":"benefit","description":"When you [Cultivate], gain 2 Max [Barrier] or restore 2 [Barrier]. In [Combat], w…
- **Exiled Princess**
  - name: Moon Traitor → Exiled Princess
- **Dawn Knight**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you take damage, if your [Barrier] is full, take 5 less."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], when you take damage, if your [Barrier] is full, take 5 less."}]}]

## Spirits

- **Ash Paladin**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune","Fire Rune","Fire Rune"]} → {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune","Fire Rune"]}
- **The Corruptor**
  - awaken_condition: {"type":"text","text":"Go to the Arcane Abyss. Do no location interactions."} → {"type":"text","text":"Go to the Arcane Abyss. Do no location actions."}
- **Shadow Fighter**
  - awaken_condition: {"type":"text","text":"Go to the Arcane Abyss while Fallen. Do no location interactions."} → {"type":"text","text":"Be Fallen and do no location actions."}
- **Dark Loom**
  - awaken_condition: {"type":"text","text":"Go to the Arcane Abyss while Fallen. Do no location interactions."} → {"type":"text","text":"Be Fallen and do no location actions."}
- **World Ender**
  - awaken_condition: {"type":"text","text":"Go to the Arcane Abyss while Fallen. Do no location interactions."} → {"type":"text","text":"Be Fallen and do no location actions."}
- **Night Witch**
  - awaken_condition: {"type":"text","text":"Go to the Arcane Abyss while Fallen. Do no location interactions."} → {"type":"text","text":"Be Fallen and do no location actions."}
- **Exiled Princess**
  - name: Moon Traitor → Exiled Princess
  - awaken_condition: {"type":"text","text":"Go to the Arcane Abyss while Good. Do no location interactions."} → {"type":"text","text":"Go to the Arcane Abyss while Good. Do no location actions."}

