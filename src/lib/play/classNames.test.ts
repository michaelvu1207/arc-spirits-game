import { describe, expect, it } from 'vitest';
import { currentClassCounts, currentClassName, fairyClassFor, LEGACY_CLASS_NAMES, REMOVED_CLASS_NAMES } from './classNames';
import { CLASS_ABILITIES } from './effects/abilities';
import { CATALOG_CLASSES } from './effects/__fixtures__/catalog-coverage';
import { ensureStateShape } from './runtime';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';

describe('renamed class identities', () => {
 it('resolves every previous name to an implemented class', () => {
  for(const previous of Object.keys(LEGACY_CLASS_NAMES)) {
   // Names chain (Aquamaiden → Tide Warden → Shorekeeper); every chain ends at an implemented class, or at
   // one of the three classes that left the game on 1 December 2026.
   const current=currentClassName(previous);
   expect(LEGACY_CLASS_NAMES[current], `${previous} must resolve to a current name`).toBeUndefined();
   if((REMOVED_CLASS_NAMES as readonly string[]).includes(current)) continue;
   // a class of the game: it has a module, or the engine plays it elsewhere (Moon Cultist)
   expect(CLASS_ABILITIES[current] ?? CATALOG_CLASSES.find((c)=>c.name===current), current).toBeDefined();
  }
 });
 it('follows the November 2026 renames by class id (not by ability)', () => {
  expect(currentClassName('Aquamaiden')).toBe('Shorekeeper');
  expect(currentClassName('Knight')).toBe('Mountain Monk');
  expect(currentClassName('Disruptor')).toBe('Mountain Monk');
  expect(currentClassName('Runic Bulwark')).toBe('Elk Guardian');
  expect(currentClassName('Tide Stalker')).toBe('Tide Huntress');
  expect(currentClassName('Arcane Vanguard')).toBe('Ocean King');
  expect(currentClassName('Berserker')).toBe('Mountain Goat');
  expect(currentClassName('Wayfinder')).toBe('Traveling Trader');
  expect(currentClassName('Beast')).toBe('Beast');
 });
 it('merges old and current trait counts without losing duplicates', () => {
  expect(currentClassCounts({'Fairy Droid': 2,'Runebound Vessel':1,Golem:1,Fighter:2})).toEqual({'Young Shepherd':4,Fighter:2});
 });
 it('migrates persisted spirits and augment restrictions when loading a game', () => {
  const player=makePlayer({spirits:[spirit(1,{'Dark Assassin':1,Infiltrator:2})],unplacedAugments:[{runeId:'test',hostClass:'Fairy Droid'} as never]});
  const state=makeState(player);
  ensureStateShape(state);
  expect(player.spirits[0].classes).toEqual({'Ash Paladin':1,'Mountain Goat':2});
  expect(player.unplacedAugments?.[0].hostClass).toBe('Young Shepherd');
  ensureStateShape(state);
  expect(player.spirits[0].classes['Mountain Goat']).toBe(2);
 });
 it('the class of an arcane spirit or a hero has the spirit name (1 December 2026)', () => {
  expect(currentClassName('Prince')).toBe('Fire Assassin');
  expect(currentClassName('Healer')).toBe('Hero Mintyheart');
  expect(currentClassName('Ironmane')).toBe('Hero Ironmane');
  // 23 December 2026: Rune Smith is Blacksmith
  expect(currentClassName('Rune Smith')).toBe('Blacksmith');
  expect(currentClassName('Smith')).toBe('Blacksmith');
  // a new name is never read as an old one: The Corruptor was a class name before November too
  for(const name of new Set(Object.values(LEGACY_CLASS_NAMES))) if(!LEGACY_CLASS_NAMES[name]) expect(currentClassName(name)).toBe(name);
  expect(currentClassName('The Corruptor')).toBe('The Corruptor');
 });
 it('the 14 spirits renamed on 2 December 2026 keep their class: old saves read as the new names', () => {
  expect(currentClassName('Vespera')).toBe('World Ender');
  expect(currentClassName('Queen')).toBe('World Ender');
  expect(currentClassName('Warden')).toBe('Shorekeeper');
  expect(currentClassName('Ocean King')).toBe('Ocean King');
  expect(currentClassName('Titan')).toBe('Fire Queen');
  expect(currentClassName('Fire Queen')).toBe('Fire Queen');
  expect(currentClassName('Hollowbloom')).toBe('Forest Queen');
  expect(currentClassName('Abyss Harbinger')).toBe('The Corruptor');
  expect(currentClassName('Corruptor')).toBe('The Corruptor');
  expect(currentClassName('Nhal')).toBe('The Corruptor');
  expect(currentClassCounts({'Veiled Acolyte':1,Acolyte:1,Fighter:1})).toEqual({'Exiled Princess':2,Fighter:1});
  expect(currentClassName('Moon Traitor')).toBe('Exiled Princess');
  expect(currentClassName('Fallen Princess')).toBe('Exiled Princess');
  expect(currentClassName('Dark Loom')).toBe('Dark Mystic'); // Michael, 2026-12-26: "rename dark loom to dark mystic"
  expect(currentClassName('The Argent Loom')).toBe('Dark Mystic');
  expect(currentClassCounts({'Dark Loom':1,Mystic:2})).toEqual({'Dark Mystic':1,Mystic:2}); // not a Mystic trait
  expect(currentClassName('Aureate Mage')).toBe('Star Aligner'); // Michael, 2026-12-26: "rename aureate mage to Star Aligner"
  expect(currentClassName('Fairy Queen')).toBe('Apothecary Fairy'); // Michael, 2026-12-26: "rename fairy queen to apothecary fairy"
  expect(currentClassCounts({'Fairy Queen':1,Fighter:1})).toEqual({'Apothecary Fairy':1,Fighter:1});
 });
 it('the old shared class Fairy becomes the class of that fairy', () => {
  expect(fairyClassFor({name:'Water Fairy',origins:{'Water Region':1}})).toBe('Water Fairy');
  expect(fairyClassFor({name:'Some host',origins:{'Forest Region':1}})).toBe('Forest Fairy');
  expect(currentClassCounts({Fairy:1,Fighter:1},{name:'Fire Fairy',origins:{}})).toEqual({'Fire Fairy':1,Fighter:1});
  const player=makePlayer({spirits:[{...spirit(1,{Fairy:1}),name:'Forest Fairy'}]});
  ensureStateShape(makeState(player));
  expect(player.spirits[0].classes).toEqual({'Forest Fairy':1});
 });
});
