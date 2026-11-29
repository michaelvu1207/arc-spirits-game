# 0.3.10

Moonrend (Assassin): 5 more damage in a round when you use a Power; 1 random Power when you defeat a monster or corrupt a player. Night Witch (Witch): when you Cultivate, you may restore 4 Barrier of another player's monster, and if you do, restore 4 Barrier. Moonrend, The Argent Loom, Vespera, Night Witch, Moon Cultist and Veiled Acolyte awaken the same way: navigate to the Arcane Abyss while Fallen, but don't fight the monster. New printed backs for these six cards and for Feral Beast, Hero Ivern and Hero Ironmane.

Changes since 0.3.9: 8 changed

## Classes

- **Assassin**
  - description: Deals more damage to a player who has more attack dice. → Deals 5 more damage in a round when you use a Power; gains a random Power when you defeat a monster or corrupt a player.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"In combat with a player who has more attack dice than you, deal 3 more damage."}]}] → [{"count":1,"effects":[{"type":"benefit","description":"When you use a Power, deal 5 more damage this round. When you defeat an enemy, ga…
- **Witch**
  - description: Follows the player with the most VP and reduces the VP they gain. → Restores Barrier of another player's monster when you Cultivate, and then your own.
  - effect_schema: [{"count":1,"effects":[{"type":"benefit","description":"On Navigation Reveal, you may move to the location of the player with the most VP… → [{"count":1,"effects":[{"type":"benefit","description":"When you Cultivate, you may restore 4 Barrier of another player's monster. If you…

## Spirits

- **Moonrend**
  - awaken_condition: {"type":"text","text":"While Fallen, attack another player."} → {"type":"text","text":"Navigate to the Arcane Abyss while Fallen, but don't fight the monster."}
- **The Argent Loom**
  - awaken_condition: {"type":"text","text":"Be Fallen in the Awakening Phase."} → {"type":"text","text":"Navigate to the Arcane Abyss while Fallen, but don't fight the monster."}
- **Vespera**
  - awaken_condition: {"type":"text","text":"Cultivate while Fallen."} → {"type":"text","text":"Navigate to the Arcane Abyss while Fallen, but don't fight the monster."}
- **Night Witch**
  - awaken_condition: {"type":"text","text":"Become Corrupted while Fallen."} → {"type":"text","text":"Navigate to the Arcane Abyss while Fallen, but don't fight the monster."}
- **Moon Cultist**
  - awaken_condition: {"type":"text","text":"While Fallen, sacrifice a spirit."} → {"type":"text","text":"Navigate to the Arcane Abyss while Fallen, but don't fight the monster."}
- **Veiled Acolyte**
  - awaken_condition: {"type":"text","text":"While Fallen, deal damage to another player."} → {"type":"text","text":"Navigate to the Arcane Abyss while Fallen, but don't fight the monster."}

