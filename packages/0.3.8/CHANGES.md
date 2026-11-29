# 0.3.8

Feral gains 1 initiative when a monster or an Evil player attacks (it was: at least 1). Sharpshooter (Hero Ivern): 2 more damage in a round when you use a Power; it no longer attacks at the same time. Monster Hunter (Hero Ironmane): 1 extra battle action in a round when you use a Power (it was: with the fewest Victory Points). The printed backs of Feral Beast, Hero Ivern and Hero Ironmane still show the texts of 0.3.7: the art could not be uploaded.

Changes since 0.3.7: 3 changed

## Classes

- **Monster Hunter**
  - description: Has 1 extra battle action each round while you have the fewest Victory Points. → Has 1 extra battle action in a round when you use a Power.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"While you have the fewest Victory Points, you have 1 extra battle action each rou… → [{"count":1,"effects":[{"type":"benefit","description":"When you use a Power, you have 1 extra battle action this round."}]}]
- **Sharpshooter**
  - description: Attacks at the same time when the enemy would attack first; grants an Enchanted Attack when discarded. → Deals more damage in a round when you use a Power; grants an Enchanted Attack when discarded.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"If the enemy attacks first, you attack at the same time. When discarded, gain 1 E… → [{"count":1,"effects":[{"type":"benefit","description":"When you use a Power, deal 2 more damage this round. When discarded, gain 1 Encha…
- **Feral**
  - description: Has at least 1 initiative when a monster or an Evil player attacks you. → Gains 1 initiative when a monster or an Evil player attacks you.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When a monster or an Evil player attacks you, your side has at least 1 initiative… → [{"count":1,"effects":[{"type":"benefit","description":"When a monster or an Evil player attacks you, gain 1 initiative."}]}]

