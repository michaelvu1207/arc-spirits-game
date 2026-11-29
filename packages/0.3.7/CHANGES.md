# 0.3.7

Initiative texts reworded (more initiative attacks first, the same attacks at the same time): Feral, Mystic (2), Sharpshooter, Bastion, Firecracker. Paladin also gains 2 Arcane Attack Dice on its awakening. Spellblade (Storm King) gives no initiative: at Navigation Reveal it flips 2 Barriers of all other players at its location, which cannot be reduced.

Changes since 0.3.6: 7 changed

## Classes

- **Bastion**
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"If the opponent's side has more initiative than your side, or is a monster, when … → [{"count":1,"effects":[{"type":"benefit","description":"Halve incoming damage (round up) from a monster, or from a side with more initiat…
- **Spellblade**
  - description: Can redirect navigation and gains the initiative in combat. → Flips 2 Barriers of the other players at your location on Navigation Reveal, and can redirect navigation.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"On Navigation Reveal, you may change your destination. In combat, gain the initia… → [{"count":1,"effects":[{"type":"benefit","description":"On Navigation Reveal, flip 2 Barriers of all other players at your location (this…
- **Mystic**
  - description: Reshapes spirit summons and unlocks doubled Cultivate runes, simultaneous attacks, and additional augment placement. → Reshapes spirit summons and unlocks doubled Cultivate runes, 1 initiative against monsters, and additional augment placement.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"On a Spirit World or Abyss Summon, you may put all spirits back and draw again."}… → [{"count":1,"effects":[{"type":"benefit","description":"On a Spirit World or Abyss Summon, you may put all spirits back and draw again."}…
- **Paladin**
  - description: Gains 1 Initiative Die for the rest of the game when it awakens. → Gains 1 Initiative Die for the rest of the game and 2 Arcane Attack Dice when it awakens.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"On this spirit's Awakening, gain 1 Initiative Die permanently."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"On this spirit's Awakening, gain 1 Initiative Die permanently and 2 Arcane Attack…
- **Sharpshooter**
  - description: Lets your side attack simultaneously with the enemy; grants an Enchanted Attack when discarded. → Attacks at the same time when the enemy would attack first; grants an Enchanted Attack when discarded.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"Your side may always attack at the same time as the enemy. When discarded, gain 1… → [{"count":1,"effects":[{"type":"benefit","description":"If the enemy attacks first, you attack at the same time. When discarded, gain 1 E…
- **Feral**
  - description: Gains the initiative and deals more damage when an Evil player or a monster attacks you. → Has at least 1 initiative when a monster or an Evil player attacks you.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When an Evil player or a monster attacks you, your side gains the initiative if i… → [{"count":1,"effects":[{"type":"benefit","description":"When a monster or an Evil player attacks you, your side has at least 1 initiative…

## Relics

- **Firecracker**
  - ability: You may strike first in one combat, then discard this. → You may give your side at least 1 initiative in one combat, then discard this.

