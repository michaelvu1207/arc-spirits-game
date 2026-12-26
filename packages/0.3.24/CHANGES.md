# 0.3.24

Fairies reworked: Forest Fairy, Fire Fairy and Water Fairy awaken by 1 rune of their element while another player is in your location, and give their gain to all players in your location when you Encounter a player. Fairy Queen is now Apothecary Fairy.

Changes since 0.3.23: 8 changed

## Classes

- **Fire Fairy**
  - description: Gains Enchanted Attack dice or Max Barrier for Fire spirits when awakened. → Grants 1 Basic Attack Dice to all players in your location when you encounter a player.
  - tags: ["Economic"] → ["Player Interaction"]
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When I awaken, gain 1 Enchanted Attack Dice or 1 Max [Barrier] for every Fire spi… → [{"count":1,"effects":[{"type":"benefit","description":"When you [Encounter] a player at your location, grant 1 Basic Attack Dice to all …
- **Forest Fairy**
  - description: Gains Enchanted Attack dice or Max Barrier for Forest spirits when awakened. → Upgrades 1 attack dice of all players in your location when you encounter a player.
  - tags: ["Economic"] → ["Player Interaction"]
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When I awaken, gain 1 Enchanted Attack Dice or 1 Max [Barrier] for every Forest s… → [{"count":1,"effects":[{"type":"benefit","description":"When you [Encounter] a player at your location, upgrade 1 Attack Dice of all play…
- **Water Fairy**
  - description: Gains Enchanted Attack dice or Max Barrier for Water spirits when awakened. → Grants 1 Max Barrier to all players in your location when you encounter a player.
  - tags: ["Economic"] → ["Player Interaction"]
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When I awaken, gain 1 Enchanted Attack Dice or 1 Max [Barrier] for every Water sp… → [{"count":1,"effects":[{"type":"benefit","description":"When you [Encounter] a player at your location, grant 1 Max [Barrier] to all play…
- **Apothecary Fairy**
  - name: Fairy Queen → Apothecary Fairy

## Spirits

- **Water Fairy**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Water Rune"]} → {"type":"text","text":"Discard 1 Water Rune while you are in the same location as another player."}
- **Forest Fairy**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Plant Rune"]} → {"type":"text","text":"Discard 1 Forest Rune while you are in the same location as another player."}
- **Fire Fairy**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Fire Rune"]} → {"type":"text","text":"Discard 1 Fire Rune while you are in the same location as another player."}
- **Apothecary Fairy**
  - name: Fairy Queen → Apothecary Fairy

