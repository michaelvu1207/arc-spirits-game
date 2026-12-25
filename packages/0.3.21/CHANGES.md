# 0.3.21

24 December 2026 (evening): Raged Berserker rework (may leave the initiative dice unrolled for 3 more damage; awakens for 2 Fire Runes); a Spirit World Summon draws 4 spirits, no reward hex. 2 card pictures.

Changes since 0.3.20: 2 changed

## Classes

- **Raged Berserker**
  - description: Can discard attack dice before the roll to deal more damage. → Can skip the initiative roll in combat to deal 3 more damage.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"Before you roll in [Combat], you may discard attack dice. For each dice that you … → [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], you may choose to not roll your initiative dice. If so, deal 3 more …

## Spirits

- **Raged Berserker**
  - awaken_condition: {"type":"text","text":"Discard 2 Fire Runes, or 5 of any attack dice."} → {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune"]}

