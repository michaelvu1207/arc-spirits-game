# 0.3.33

Wording: texts say "gain 1 Barrier token" in place of "gain 1 Max Barrier" (Water Fairy, Cursed Spirit, Cultivator, Traveling Trader, Old Master, Sun Chorus, Sunflower Maiden, Pixia). No rule changes.

Changes since 0.3.32: 9 changed

## Classes

- **Water Fairy**
  - description: Grants 1 Max Barrier to all players in your location when you encounter a player. → Grants 1 Barrier token to all players in your location when you encounter a player.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you [Encounter] a player at your location, grant 1 Max [Barrier] to all play… → [{"count":1,"effects":[{"type":"benefit","description":"When you [Encounter] a player at your location, grant 1 [Barrier] token to all pl…
- **Cursed Spirit**
  - effect_schema: [{"count":"1+","effects":[{"type":"benefit","description":"In the [Awakening] phase, if you became Tainted this round, gain 1 Max [Barrie… → [{"count":"1+","effects":[{"type":"benefit","description":"In the [Awakening] phase, if you became Tainted this round, gain 1 [Barrier] t…
- **Cultivator**
  - description: Gains Max Barrier when you Rest, more with more Cultivators. 5 Cultivators also gain 1 rune of your choice. → Gains Barrier tokens when you Rest, more with more Cultivators. 5 Cultivators also gain 1 rune of your choice.
  - effect_schema: [{"count":2,"effects":[{"type":"benefit","description":"When you Rest, gain 1 Max [Barrier]."}]},{"count":3,"effects":[{"type":"benefit",… → [{"count":2,"effects":[{"type":"benefit","description":"When you Rest, gain 1 [Barrier] token."}]},{"count":3,"effects":[{"type":"benefit…
- **Traveling Trader**
  - description: Trades a rune for Max Barrier, Basic Attack Dice or restored Barrier. → Trades a rune for Barrier tokens, Basic Attack Dice or restored Barrier.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, you may discard 1 [Rune] to gain 2 Max [Barrier] or 3 Bas… → [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, you may discard 1 [Rune] to gain 2 [Barrier] tokens or 3 …
- **Old Master**
  - description: Gains Max Barrier or restores Barrier when you Cultivate, and takes 1 less damage. → Gains Barrier tokens or restores Barrier when you Cultivate, and takes 1 less damage.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you [Cultivate], gain 2 Max [Barrier] or restore 2 [Barrier]. In [Combat], w… → [{"count":1,"effects":[{"type":"benefit","description":"When you [Cultivate], gain 2 [Barrier] tokens or restore 2 [Barrier]. In [Combat]…
- **Sun Chorus**
  - description: Restores Barrier and gains Max Barrier when you awaken a spirit. → Restores Barrier and gains Barrier tokens when you awaken a spirit.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you awaken a spirit (this one included), restore all your [Barrier] and gain… → [{"count":1,"effects":[{"type":"benefit","description":"When you awaken a spirit (this one included), restore all your [Barrier] and gain…
- **Sunflower Maiden**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, if you are not Evil, restore 3 [Barrier] and gain 1 Max [… → [{"count":1,"effects":[{"type":"benefit","description":"Each [Awakening] phase, if you are not Evil, restore 3 [Barrier] and gain 1 [Barr…

## Icons

- **rare_search_artifact**
  - description: Has no inherent benefit, but is used by many spirits to gain Max Barrier, attack dice, and to upgrade attack dice. → Has no inherent benefit, but is used by many spirits to gain Barrier tokens, attack dice, and to upgrade attack dice.
- **Avatar Barrier**
  - description: Gain 1 Max Barrier. This increases capacity only and does not restore current barrier. → Gain 1 Barrier token. This increases capacity only and does not restore current barrier.

