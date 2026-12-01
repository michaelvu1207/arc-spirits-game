# 0.3.12

Snow Hunter (Hunter): 4 more damage against a monster (was 5). Nhal awakens from any status. Eagle Keeper (Falconer): gains a rune of the region it navigates to (not the Arcane Abyss), costs 3 Mountain Runes; the reward doubling is gone. Stubborn Prince is renamed Cocky Fighter (Prince): 5 more damage in every combat, discarded after a combat in which you defeat an enemy. Hollowbloom (Summoner): 5 VP in every Awakening Phase. Yak Herder costs 1 Mountain Rune (was 2). Solar Cleric (Cleric): 3 less damage for each unique relic (was 2). Powers: Forest Bounty gives no second augment slot, Mountain Bastion gives no VP above the cap of 10, Dark Bargain is removed (21 Powers). The printed cards of Nhal, Eagle Keeper, Cocky Fighter, Hollowbloom, Yak Herder, Solar Cleric and Snow Hunter still show the texts of 0.3.11.

Changes since 0.3.11: 9 changed

## Classes

- **Cleric**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"On this spirit's Awakening, gain 1 relic of your choice. For every unique Relic y… → [{"count":1,"effects":[{"type":"benefit","description":"On this spirit's Awakening, gain 1 relic of your choice. For every unique Relic y…
- **Summoner**
  - description: Gains 2 points when you Cultivate with 7 Forest spirits. → Gains 5 VP in every Awakening Phase.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you Cultivate with at least 7 Forest spirits, gain 2 points.","description_t… → [{"count":1,"effects":[{"type":"benefit","description":"In the Awakening Phase, gain 5 VP.","description_translations":{"de":"Erhalte 1 A…
- **Falconer**
  - description: Doubles the rewards of one monster kill, then leaves. → Gains a rune of the region you navigate to.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"On your next monster kill you may gain double the rewards, except Victory Points.… → [{"count":1,"effects":[{"type":"benefit","description":"When you navigate to a region, gain 1 rune of that region."}]}]
- **Prince**
  - description: Deals more damage when your side has more initiative than the enemy. → Deals 5 more damage, and is discarded after a combat in which you defeat an enemy.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When your side has more initiative than the enemy, deal 3 more damage."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"Deal 5 more damage. After a combat in which you defeat an enemy, discard this spi…
- **Hunter**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"In combat with a monster, deal 5 more damage."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"In combat with a monster, deal 4 more damage."}]}]

## Spirits

- **Nhal**
  - awaken_condition: {"type":"text","text":"Navigate to the Arcane Abyss while Corrupt or Fallen, but don't fight the monster."} → {"type":"text","text":"Navigate to the Arcane Abyss, but don't fight the monster."}
- **Cocky Fighter**
  - name: Stubborn Prince → Cocky Fighter
- **Yak Herder**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Mountain Rune","Mountain Rune"]} → {"type":"rune_cost","rune_ids":["Mountain Rune"]}
- **Eagle Keeper**
  - awaken_condition: {"type":"rune_cost","rune_ids":["Mountain Rune"]} → {"type":"rune_cost","rune_ids":["Mountain Rune","Mountain Rune","Mountain Rune"]}

