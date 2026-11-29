# 0.3.5

Moon Cultist: no spirit sacrifice when corrupted. Veiled Acolyte: reduce incoming damage by the damage you deal. Night Witch: at Navigation Reveal you may move to the location of the player with the most VP; that player gains 1 less VP this round. Traveling Trader: in the Awakening Phase, discard 1 Rune for 2 Max Barrier or 3 Basic Attack Dice. Hero Ironmane: the extra battle action only while you have the least VP. A player holds 1 monster card. The Lurker is one card: taken by one player, it leaves the pool until it is defeated or given up. Held monster cards are visible to every player.

Changes since 0.3.4: 5 changed

## Classes

- **Monster Hunter**
  - description: Has 1 extra battle action each round. → Has 1 extra battle action each round while you have the fewest Victory Points.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"You have 1 extra battle action each round."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"While you have the fewest Victory Points, you have 1 extra battle action each rou…
- **Trader**
  - description: Your runes can pay as runes of any type. → Trades a rune for Max Barrier or Basic Attack Dice.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"You may pay your runes as runes of any type."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"In the Awakening Phase, you may discard 1 Rune to gain 2 Max Barrier or 3 Basic A…
- **Witch**
  - description: Takes the best attack dice of a player for one combat. → Follows the player with the most VP and reduces the VP they gain.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"At the start of combat with a player, take the best attack dice of that player fo… → [{"count":1,"effects":[{"type":"benefit","description":"On Navigation Reveal, you may move to the location of the player with the most VP…
- **Cultist**
  - description: Sacrifices fewer spirits and gains VP on corruption. → Sacrifices no spirits when you become Corrupted.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you become Corrupted, sacrifice 1 fewer spirit."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"When you become Corrupted, you sacrifice no spirits."}]}]
- **Acolyte**
  - description: Restores Barrier when you deal damage to a player. → Reduces incoming damage by the damage you deal to a player.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you deal damage to a player, restore the same quantity of Barrier."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"When you deal damage to a player, reduce incoming damage by the same quantity."}]}]

