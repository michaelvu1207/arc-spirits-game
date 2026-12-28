# 0.3.31

Hero Ivern deals 1 more damage, not 2. Fire Fox awakens for 2 Fire Runes. Apothecary Fairy gives 1 VP for each Arcane spirit you awaken, nothing else. Star Aligner gives no Arcane Attack Dice. Ocean Princess costs 3 Water Runes.

Changes since 0.3.30: 5 changed

## Classes

- **Star Aligner**
  - description: Gains 1 Arcane Attack Dice when awakened, and doubles your side's dice damage when the rolled attack dice sum to an even number. → Doubles your side's dice damage when the rolled attack dice sum to an even number.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When I awaken, gain 1 Arcane Attack Dice. In [Combat], when your side's rolled at… → [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], when your side's rolled attack dice values sum to an even number, do…
- **Hero Ivern**
  - description: While you are Good, in combat: deals 2 more damage with at least 1 initiative, takes 1 less damage without. → While you are Good, in combat: deals 1 more damage with at least 1 initiative, takes 1 less damage without.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"If you are Good, in [Combat], if you have at least 1 initiative, deal 2 more dama… → [{"count":1,"effects":[{"type":"benefit","description":"If you are Good, in [Combat], if you have at least 1 initiative, deal 1 more dama…
- **Apothecary Fairy**
  - description: Awakens all your spirits when you Cultivate, and gives 1 VP, 1 Max Barrier or 1 Arcane Attack Dice for every Arcane spirit you awaken. → Awakens all your spirits when you Cultivate, whatever they need, and gives 1 VP for every Arcane spirit you awaken.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you [Cultivate], awaken all your spirits. When you awaken an Arcane spirit, … → [{"count":1,"effects":[{"type":"benefit","description":"When you [Cultivate], unconditionally awaken all your spirits. When you awaken an…

## Spirits

- **Ocean Princess**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Water Rune","Water Rune"]} → {"type":"rune_cost","rune_ids":["Water Rune","Water Rune","Water Rune"]}
- **Fire Fox**
  - awaken_condition: {"type":"text","text":"Enter Combat while another player is at your location."} → {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune"]}

