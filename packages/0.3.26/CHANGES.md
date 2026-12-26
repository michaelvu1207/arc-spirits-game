# 0.3.26

Ash Paladin caps incoming damage at 6. Aureate Mage is Star Aligner: 1 Arcane die, and an even sum on your side's attack dice doubles your side's damage. Shadow Fighter: 3 more damage with 0 initiative. Dark Loom is Dark Mystic. Ocean King gains 1 Arcane die. Mystic (5): 1 initiative in combat.

Changes since 0.3.25: 8 changed

## Classes

- **Ocean King**
  - description: Can change your destination at the Navigation reveal, and gains 2 Arcane Attack Dice there. → Can change your destination at the Navigation reveal, and gains 1 Arcane Attack Dice there.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"At the [Navigation] reveal, you may change your destination and gain 2 Arcane Att… → [{"count":1,"effects":[{"type":"benefit","description":"At the [Navigation] reveal, you may change your destination and gain 1 Arcane Att…
- **Mystic**
  - description: Reshapes spirit summons and unlocks doubled Cultivate runes, an initiative reroll in combat, and additional augment placement. → Reshapes spirit summons and unlocks doubled Cultivate runes, an initiative reroll in combat, additional augment placement, and 1 more ini…
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When you make a Spirit World Summon or an Arcane Abyss Summon, you may put all sp… → [{"count":1,"effects":[{"type":"benefit","description":"When you make a Spirit World Summon or an Arcane Abyss Summon, you may put all sp…
- **Dark Mystic**
  - name: Dark Loom → Dark Mystic
- **Star Aligner**
  - name: Aureate Mage → Star Aligner
  - description: Gains 2 Arcane Attack Dice when awakened. → Gains 1 Arcane Attack Dice when awakened, and doubles your side's damage when the rolled attack dice sum to an even number.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When I awaken, gain 2 Arcane Attack Dice."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"When I awaken, gain 1 Arcane Attack Dice. In [Combat], when your side's rolled at…
- **Ash Paladin**
  - description: Gains 2 Arcane Attack Dice when it awakens. → Gains 2 Arcane Attack Dice when it awakens, and takes at most 6 damage from a hit in combat.
  - tags: ["Combat"] → ["Combat","Defensive"]
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"When I awaken, gain 2 Arcane Attack Dice."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"When I awaken, gain 2 Arcane Attack Dice. In [Combat], after all damage reduction…
- **Shadow Fighter**
  - description: Deals 5 more damage in combat while you have at least 1 initiative. → Deals 3 more damage in combat while you have 0 initiative.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], if you have at least 1 initiative, deal 5 more damage."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"In [Combat], if you have 0 initiative, deal 3 more damage."}]}]

## Spirits

- **Star Aligner**
  - name: Aureate Mage → Star Aligner
- **Dark Mystic**
  - name: Dark Loom → Dark Mystic

