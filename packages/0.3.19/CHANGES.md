# 0.3.19

Rule changes of 24 December 2026 (evening): Max Barrier at 10 restores Barrier; Fire Fox, Mountain Monk, Fire Salamander, Traveling Trader, Ocean Princess, World Ender, Hero Ivern. Eleven card pictures.

Changes since 0.3.18: 9 changed

## Classes

- **World Ender**
  - description: Steals 2 more VP from each player you corrupt. → Gains 2 more VP for each player you corrupt.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you corrupt another player, steal 2 more VP from them."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"When you corrupt another player, gain 2 more VP."}]}]
- **Hero Ivern**
  - description: While you are Good, deals 2 more damage in combat while you have at least 1 initiative. → While you are Good, in combat: deals 2 more damage with at least 1 initiative, takes 1 less damage without.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"If you are Good and have at least 1 initiative in [Combat], deal 2 more damage."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"If you are Good, in [Combat], if you have at least 1 initiative, deal 2 more dama…
- **Ocean Princess**
  - description: Gains a rune of your choice in the Awakening phase while you are not Evil and all your spirits are awake. → Gains 1 Water Rune in the Awakening phase while you are Good.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, if you are not Evil and all your spirits are awakened, ga… → [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, if you are Good, gain 1 Water Rune."}]}]
- **Traveling Trader**
  - description: Trades a rune for Max Barrier or Basic Attack Dice. → Trades a rune for Max Barrier, Basic Attack Dice or restored Barrier.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, you may discard 1 [Rune] to gain 2 Max [Barrier] or 3 Bas… → [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, you may discard 1 [Rune] to gain 2 Max [Barrier] or 3 Bas…
- **Fire Fox**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], if another player is at your location, deal 4 more damage."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], if another player is at your location, deal 3 more damage."}]}]

## Spirits

- **Traveling Trader**
  - awaken_condition: {"type":"text","text":"Go to the Spirit Sanctuary; do no interactions."} → {"type":"text","text":"Do no location actions at the Spirit Sanctuary."}
- **Mountain Monk**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Mountain Rune","Mountain Rune"]} → {"type":"text","text":"Do a Spirit World Summon while you have no Cursed Spirits."}
- **Fire Salamander**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune"]} → {"type":"rune_cost","rune_ids":["Any basic rune","Any basic rune"]}
- **Fire Fox**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Fire Rune","Fire Rune"]} → {"type":"text","text":"Enter Combat while another player is at your location."}

