# 0.3.4

Prince deals 3 more damage. Paladin gives 1 Initiative Die for the rest of the game when it awakens, and costs 4 Fire Runes. Fire Fox costs 2 Fire Runes and gives 4 more damage. Summoner needs 7 Forest spirits. Battle Adept: overkill by 1. Mountain Goat costs 4 Mountain Runes.

Changes since 0.3.3: 8 changed

## Classes

- **Battle Adept**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"If you overkill by 2 damage, gain 1 Max Barrier."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"If you overkill by 1 damage, gain 1 Max Barrier."}]}]
- **Paladin**
  - description: Attacks first when both sides have the same initiative. → Gains 1 Initiative Die for the rest of the game when it awakens.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"If both sides have the same initiative (1 or more), your side attacks first."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"On this spirit's Awakening, gain 1 Initiative Die permanently."}]}]
- **Summoner**
  - description: Draws from the Arcane Abyss on Spirit World summons and gains VP for discarded Arcane Abyss spirits. → Gains 2 points when you Cultivate with 7 Forest spirits.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you Cultivate with at least 5 Forest spirits, gain 2 points.","description_t… → [{"count":1,"effects":[{"type":"benefit","description":"When you Cultivate with at least 7 Forest spirits, gain 2 points.","description_t…
- **Prince**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When your side has more initiative than the enemy, deal 2 more damage."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"When your side has more initiative than the enemy, deal 3 more damage."}]}]
- **Firetail**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"In a round when another player is at your location, deal 3 more damage in combat.… → [{"count":1,"effects":[{"type":"benefit","description":"In a round when another player is at your location, deal 4 more damage in combat.…

## Spirits

- **Ash Paladin**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune"]} → {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune","Fire Rune","Fire Rune"]}
- **Mountain Goat**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Mountain Rune","Mountain Rune"]} → {"type":"rune_cost","rune_ids":["Mountain Rune","Mountain Rune","Mountain Rune","Mountain Rune"]}
- **Fire Fox**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Fire Rune"]} → {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune"]}

