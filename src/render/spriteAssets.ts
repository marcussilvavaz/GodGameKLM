/**
 * Carregador híbrido de sprites pintados (`/sprites/`) com recorte automático de fundo branco.
 * - Flood-fill BFS a partir das 4 bordas removendo apenas pixels externos quase brancos
 *   (`r > 240 && g > 240 && b > 240`) + suavização suave de anti-aliasing nas bordas.
 * - Preserva brilhos internos (chamas da fogueira, janelas e lanternas acesas).
 * - Para `construction_site`, remove também ilhas brancas fechadas entre as vigas vazadas.
 * - Fallback automático e instantâneo para o desenho em Canvas 2D caso algum arquivo não carregue.
 */

export type SpriteKey =
  | 'house'
  | 'hut_primitive'
  | 'construction_site'
  | 'tree_oak'
  | 'tree_pine'
  | 'tree_stump'
  | 'campfire'
  | 'rock_01'
  | 'rabbit'
  | 'bush_full'
  | 'bush_half'
  | 'bush_empty'
  | 'tree_fruit_full'
  | 'tree_fruit_half'
  | 'tree_fruit_empty'
  | 'deer'
  | 'boar'
  | 'boar_attack'
  | 'boar_hit'
  | 'deer_run'
  | 'rabbit_hop'
  // Pack 2 (Paper Doll)
  | 'body_base'
  | 'hair_short'
  | 'hair_braids'
  | 'hair_long'
  | 'hair_bun'
  | 'hair_curly'
  | 'beard_short'
  | 'outfit_summer'
  | 'outfit_autumn'
  | 'outfit_winter'
  | 'hat_straw'
  | 'hat_winter'
  | 'hood_healer'
  | 'back_quiver'
  | 'tool_axe'
  | 'tool_pickaxe'
  | 'tool_hoe'
  | 'tool_fishing_rod'
  | 'tool_staff'
  | 'tool_spear'
  | 'weapon_bow'
  | 'weapon_sword'
  | 'weapon_dagger'
  | 'weapon_mace'
  | 'offhand_shield'
  // Estruturas civis (Lote D) e hortas (v0.18.8)
  | 'water_well'
  | 'market_stall'
  | 'farm_plot_seeded'
  | 'farm_plot_sprouts'
  | 'farm_plot_winter'
  | 'crop_greens'
  | 'crop_roots'
  | 'crop_wheat'
  // Biomas periféricos, Dungeons e Bestiário D&D animado (v0.19.0 — carregamento lazy sob demanda)
  | 'tree_swamp'
  | 'dungeon_cave'
  | 'dungeon_ruins'
  | 'treasure_chest'
  | 'treasure_chest_open'
  | 'monster_slime'
  | 'monster_wolf'
  | 'monster_spider'
  | 'monster_skeleton'
  | 'monster_skeleton_hit'
  | 'monster_troll'
  | 'boss_golem'
  | 'boss_golem_attack'
  | 'boss_golem_hit'
  | 'boss_dragon'
  | 'boss_dragon_attack'
  | 'boss_dragon_hit'
  // Evento Lich & Zumbis (v0.19.6 — carregamento estritamente lazy sob demanda)
  | 'boss_lich'
  | 'boss_lich_attack'
  | 'boss_lich_hit'
  | 'monster_zombie'
  | 'monster_zombie_attack'
  | 'monster_zombie_hit'
  // Acampamento de expedição (v0.19.1 — carregamento lazy sob demanda)
  | 'camp_tent'
  // Facção Goblin autônoma (v0.19.5 — carregamento lazy sob demanda)
  | 'body_goblin'
  | 'outfit_goblin'
  | 'hat_shaman'
  | 'goblin_tent'
  | 'goblin_banner'
  // Biomas periféricos ricos (carregamento estritamente lazy sob demanda)
  | 'tree_amber_grove'
  | 'tree_ash_dead'
  | 'highland_frost_shrub'
  | 'swamp_reeds'
  | 'swamp_mushrooms'
  | 'ruins_pillar_arch'
  | 'swamp_mud_pool'
  | 'ruins_flagstone'
  | 'alpine_boulder_cluster'
  | 'goblin_totem'
  | 'broken_statue'
  | 'ancient_waystone'
  | 'fallen_log_moss'
  | 'bone_pile_camp'
  | 'wildflower_patch'
  | 'goblin_cage'
  | 'goblin_cage_occupied'
  // Passos 5A, 5B, 6A, 6B (Novos cenários, estruturas, recursos, loot e chefes — carregamento lazy)
  | 'adventurer_guild_lv1'
  | 'guild_hall'
  | 'blacksmith_forge_lv1'
  | 'blacksmith_forge_lv2'
  | 'ore_vein_iron'
  | 'ore_vein_arcane'
  | 'loot_pouch'
  | 'outpost_shelter'
  | 'watchtower_wood'
  | 'herbalist_hut'
  | 'memorial_gravestone'
  | 'memorial_family_tomb'
  | 'herb_patch_wild'
  | 'bandit_tent'
  | 'boss_king_slime'
  | 'monster_alpha_wolf'
  | 'monster_spider_matriarch'
  | 'monster_skeleton_knight'
  | 'merchant_wagon'
  | 'trade_cart'
  // Passos 5 & 6 (Novos equipamentos Paper Doll — carregamento lazy)
  | 'weapon_sunblade'
  | 'outfit_bandit'
  | 'hat_bandit_hood'
  | 'hat_hobgoblin_helm'
  | 'armor_hobgoblin'
  | 'hat_merchant'
  | 'outfit_merchant'
  | 'back_merchant_pack'
  // Novos cabelos por gênero e poça neutra
  | 'hair_male_spiky'
  | 'hair_male_undercut'
  | 'hair_male_swept'
  | 'hair_female_ponytail'
  | 'hair_female_bob'
  | 'hair_female_sidebraid'
  | 'blood_puddle'
  // Corpos base raciais (carregamento lazy)
  | 'body_elf'
  | 'body_orc'
  | 'body_dwarf'
  // Casas raciais (carregamento lazy)
  | 'house_dwarf'
  | 'house_elf'
  | 'house_orc'
  // Armas e armaduras extras (carregamento lazy)
  | 'armor_orc_hide'
  | 'armor_elven_cloak'
  | 'armor_chainmail'
  | 'weapon_crossbow'
  | 'weapon_staff'
  | 'weapon_spear'
  | 'offhand_buckler'
  | 'weapon_greataxe'
  // Monstros das 4 masmorras (carregamento lazy)
  | 'monster_ankheg'
  | 'monster_ettercap'
  | 'monster_mimic'
  | 'monster_giant_wasp'
  | 'monster_strangler_fungus'
  | 'monster_stirge'
  | 'monster_spiderling'
  | 'monster_drider'
  | 'monster_gargoyle'
  | 'monster_wraith'
  | 'monster_flameskull'
  | 'monster_animated_armor'
  | 'monster_shadow'
  | 'monster_mummy'
  | 'monster_earth_elemental'
  | 'monster_hell_hound'
  | 'monster_xorn'
  | 'monster_obsidian_gargoyle'
  | 'monster_magmin'
  | 'monster_kobold'
  | 'monster_salamander'
  | 'monster_shambling_mound'
  | 'monster_gelatinous_cube'
  | 'monster_lizardfolk'
  | 'monster_bullywug'
  | 'monster_giant_leech'
  | 'monster_mud_mephit'
  | 'monster_green_hag'
  // Adereços e texturas seamless de interior de masmorra (carregamento lazy)
  | 'dungeon_torch'
  | 'dungeon_door_closed'
  | 'dungeon_door_open'
  | 'dungeon_web_cluster'
  | 'dungeon_altar'
  | 'dungeon_spike_trap'
  | 'dungeon_floor_crypt'
  | 'dungeon_floor_spider'
  | 'dungeon_floor_volcanic'
  | 'dungeon_floor_toxic'
  | 'dungeon_wall_stone'
  // Slots de Alta Prioridade agora preenchidos com WebPs dedicados (v0.35.0)
  | 'dungeon_fountain'
  | 'dungeon_stairs_down'
  | 'dungeon_lava_crack'
  | 'dungeon_sarcophagus'
  // Equipamentos e estruturas avançadas (v0.19.5 — carregamento lazy sob demanda)
  | 'armor_leather'
  | 'armor_plate'
  | 'back_cape'
  | 'hat_helmet'
  | 'hat_wizard'
  | 'hat_crown'
  | 'robe_cleric'
  | 'robe_mage'
  | 'house_stone'
  | 'clan_banner'
  | 'hill_grass_mound'
  | 'hill_grass_mound_large'
  | 'hill_rocky_ridge'
  // Legados / opcionais
  | 'house_0'
  | 'house_1'
  | 'house_2'
  | 'tree_birch'
  | 'berry_bush'
  | 'portrait_child'
  | 'portrait_adult'
  | 'portrait_elder'
  // Onda 7 (v0.33.0 — Água viva 3 camadas, props de vila, tiras animadas e rig articulado)
  | 'water_base_tile'
  | 'water_foam_strip'
  | 'water_ripple_strip'
  | 'water_wheel_strip'
  | 'campfire_strip'
  | 'chimney_smoke_strip'
  | 'village_well'
  | 'fishing_boat'
  | 'firewood_pile'
  | 'market_crates_barrels'
  | 'villager_human_rigsheet'
  | 'villager_elf_rigsheet'
  | 'villager_dwarf_rigsheet'
  | 'villager_orc_rigsheet'
  | 'armor_leather_rigsheet'
  | 'armor_iron_rigsheet'
  | 'armor_steel_rigsheet'
  | 'villager_goblin_rigsheet'
  | 'head_human_female_bald'
  | 'head_dwarf_female_bald'
  | 'head_elf_female_bald'
  | 'head_orc_female_bald'
  // v0.33.8 — Monstros humanoides, quadrúpedes articulados e ciclo 4-quadros de Slime
  | 'monster_zombie_rigsheet'
  | 'monster_skeleton_rigsheet'
  | 'monster_bandit_rigsheet'
  | 'monster_troll_rigsheet'
  | 'boss_lich_rigsheet'
  | 'wolf_rigsheet'
  | 'alpha_wolf_rigsheet'
  | 'deer_rigsheet'
  | 'boar_rigsheet'
  | 'slime_idle'
  | 'slime_jump_prep'
  | 'slime_jump_up'
  | 'slime_fall_land'
  // v0.35.0 — 36 novos sprites (Lotes 1..6 + Lote Extra + capuz isolado)
  | 'tool_hammer'
  | 'tool_torch'
  | 'item_wood_bundle'
  | 'item_basket_berries'
  | 'item_apple'
  | 'item_meat_cut'
  | 'item_walking_cane'
  | 'hat_hood'
  | 'outfit_winter_rigsheet'
  | 'robe_caster_rigsheet'
  | 'armor_hobgoblin_rigsheet'
  | 'spider_rigsheet'
  | 'soil_tilled_dry'
  | 'soil_tilled_watered'
  | 'soil_seeded'
  | 'fence_corner'
  | 'fence_vertical'
  | 'crop_spring_growing'
  | 'crop_spring_ready'
  | 'crop_summer_growing'
  | 'crop_summer_ready'
  | 'crop_autumn_growing'
  | 'crop_autumn_ready'
  | 'crop_winter_dormant'
  | 'backyard_coop'
  | 'backyard_apiary'
  | 'backyard_garden'
  | 'animal_chicken_idle'
  | 'animal_chicken_peck'
  | 'pet_dog_rigsheet'
  | 'pet_cat_rigsheet'
  | 'pet_fox_rigsheet'
  // v0.35.1 — Cercas horizontais retas para hortas (`farmPlots`)
  | 'fence_horizontal'
  | 'fence_gate_horizontal'
  // v0.35.2 — Alabarda, capuz élfico e 3 novos sets completos em rigsheet (10 peças)
  | 'weapon_halberd'
  | 'hat_elf_hood'
  | 'armor_elven_cloak_rigsheet'
  | 'armor_chainmail_rigsheet'
  | 'armor_orc_hide_rigsheet'
  // v0.36.8b — Escudos raciais de reinos (carregamento lazy)
  | 'realm_crest_human'
  | 'realm_crest_elf'
  | 'realm_crest_dwarf'
  | 'realm_crest_orc'
  // v0.36.10a — 4 estátuas do Deus Perdido e 4 vestes sacerdotais em rigsheet (carregamento lazy)
  | 'statue_lost_god_light'
  | 'statue_lost_god_flame'
  | 'statue_lost_god_nature'
  | 'statue_lost_god_shadow'
  | 'robe_priest_light_rigsheet'
  | 'robe_priest_flame_rigsheet'
  | 'robe_priest_nature_rigsheet'
  | 'robe_priest_shadow_rigsheet'
  // v0.38.0 — Fase 8A / Cut 1: Santuário da Fé (lazy, 292/295)
  | 'shrine_sanctuary'
  // v0.41.3 — Corte 1B (Passo A): 8 rigsheets de fauna e aves vivas (lazy, 300/320)
  | 'bird_woodland_rigsheet'
  | 'bird_eagle_rigsheet'
  | 'bird_crow_rigsheet'
  | 'duck_rigsheet'
  | 'pheasant_rigsheet'
  | 'bear_rigsheet'
  | 'goat_rigsheet'
  | 'elk_rigsheet'
  // v0.41.5 — Corte 2 (Passo A): 2 rigsheets de montarias Nêmesis (lazy, 302/320)
  | 'mount_warg_rigsheet'
  | 'mount_warhorse_rigsheet';

export type ForageVisualPhase = 'full' | 'half' | 'empty';

/**
 * Seleciona a fase visual de arbustos e árvores frutíferas:
 * - > 60% do estoque: cheio (`full`)
 * - 1% a 60% do estoque: pela metade (`half`)
 * - 0%: vazio (`empty`)
 */
export function getForageSpritePhase(amount: number, maxAmount: number): ForageVisualPhase {
  if (amount <= 0) return 'empty';
  const ratio = amount / Math.max(1, maxAmount);
  return ratio > 0.6 ? 'full' : 'half';
}

export interface ProcessedSprite {
  source: HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
  /** Fração (0..1) da altura onde termina a base visível do sprite para ancoragem precisa */
  contentBottomRatio: number;
}

export const DEFAULT_SPRITE_PATHS: Partial<Record<SpriteKey, string>> = {
  house: '/sprites/house.webp',
  hut_primitive: '/sprites/hut_primitive.webp',
  construction_site: '/sprites/construction_site.webp',
  tree_oak: '/sprites/tree_oak.webp',
  tree_pine: '/sprites/tree_pine.webp',
  tree_stump: '/sprites/tree_stump.webp',
  campfire: '/sprites/campfire.webp',
  rock_01: '/sprites/rock_01.webp',
  rabbit: '/sprites/rabbit.webp',
  bush_full: '/sprites/bush_full.webp',
  bush_half: '/sprites/1797337429612.webp',
  bush_empty: '/sprites/1797337441268.webp',
  tree_fruit_full: '/sprites/1797337890503.webp',
  tree_fruit_half: '/sprites/1797337448773.webp',
  tree_fruit_empty: '/sprites/1797337460919.webp',
  deer: '/sprites/1797337709739.webp',
  boar: '/sprites/1797337697676.webp',
  boar_attack: '/sprites/boar_attack.webp',
  boar_hit: '/sprites/boar_hit.webp',
  deer_run: '/sprites/deer_run.webp',
  rabbit_hop: '/sprites/rabbit_hop.webp',
  // Pack 2 (Paper Doll — cabeças/acessórios; corpos/roupas legados movidos para lazy em v0.35.6)
  hair_short: '/sprites/agents/hair_short.webp',
  hair_braids: '/sprites/agents/hair_braids.webp',
  hair_long: '/sprites/agents/hair_long.webp',
  hair_bun: '/sprites/agents/hair_bun.webp',
  hair_curly: '/sprites/agents/hair_curly.webp',
  beard_short: '/sprites/agents/beard_short.webp',
  hat_straw: '/sprites/agents/hat_straw.webp',
  hat_winter: '/sprites/agents/hat_winter.webp',
  hood_healer: '/sprites/agents/hood_healer.webp',
  back_quiver: '/sprites/agents/back_quiver.webp',
  tool_axe: '/sprites/agents/tool_axe.webp',
  tool_pickaxe: '/sprites/agents/tool_pickaxe.webp',
  tool_hoe: '/sprites/agents/tool_hoe.webp',
  tool_fishing_rod: '/sprites/agents/tool_fishing_rod.webp',
  tool_staff: '/sprites/agents/tool_staff.webp',
  tool_spear: '/sprites/agents/tool_spear.webp',
  weapon_bow: '/sprites/agents/weapon_bow.webp',
  weapon_sword: '/sprites/agents/weapon_sword.webp',
  weapon_dagger: '/sprites/agents/weapon_dagger.webp',
  weapon_mace: '/sprites/agents/weapon_mace.webp',
  offhand_shield: '/sprites/agents/offhand_shield.webp',
  // Lote D (Estruturas civis) e hortas (v0.18.8)
  water_well: '/sprites/water_well.webp',
  market_stall: '/sprites/market_stall.webp',
  farm_plot_seeded: '/sprites/farm_plot_seeded.webp',
  farm_plot_sprouts: '/sprites/farm_plot_sprouts.webp',
  farm_plot_winter: '/sprites/farm_plot_winter.webp',
  crop_greens: '/sprites/crop_greens.webp',
  crop_roots: '/sprites/crop_roots.webp',
  crop_wheat: '/sprites/crop_wheat.webp',
  hill_grass_mound: '/sprites/hill_grass_mound.webp',
  hill_grass_mound_large: '/sprites/hill_grass_mound_large.webp',
  hill_rocky_ridge: '/sprites/hill_rocky_ridge.webp',
  // Onda 7 (todos os 13 ativos pré-carregados no boot — ~440KB total em WebP)
  water_base_tile: '/assets/env/water_base_tile.webp',
  water_foam_strip: '/assets/env/water_foam_strip.webp',
  water_ripple_strip: '/assets/env/water_ripple_strip.webp',
  water_wheel_strip: '/assets/env/water_wheel_strip.webp',
  campfire_strip: '/assets/env/campfire_strip.webp',
  chimney_smoke_strip: '/assets/env/chimney_smoke_strip.webp',
  village_well: '/assets/props/village_well.webp',
  fishing_boat: '/assets/props/fishing_boat.webp',
  firewood_pile: '/assets/props/firewood_pile.webp',
  market_crates_barrels: '/assets/props/market_crates_barrels.webp',
  villager_human_rigsheet: '/assets/characters/villager_human_rigsheet.webp',
  head_human_female_bald: '/assets/characters/head_human_female_bald.webp',
};

/**
 * Fallback de caminhos para sprites periféricos/bestiário (v0.19.0).
 * NÃO são pré-carregados no boot para preservar memória mobile; entram sob demanda
 * apenas quando o jogador explora ou visualiza o chunk/entidade correspondente.
 */
export const LAZY_SPRITE_FALLBACK_PATHS: Partial<Record<SpriteKey, string>> = {
  tree_swamp: '/sprites/tree_swamp.webp',
  dungeon_cave: '/sprites/dungeon_cave.webp',
  dungeon_ruins: '/sprites/dungeon_ruins.webp',
  treasure_chest: '/sprites/treasure_chest.webp',
  treasure_chest_open: '/sprites/treasure_chest_open.webp',
  monster_slime: '/sprites/monster_slime.webp',
  monster_wolf: '/sprites/monster_wolf.webp',
  monster_spider: '/sprites/monster_spider.webp',
  monster_skeleton: '/sprites/monster_skeleton.webp',
  monster_skeleton_hit: '/sprites/monster_skeleton_hit.webp',
  monster_troll: '/sprites/monster_troll.webp',
  boss_golem: '/sprites/boss_golem.webp',
  boss_golem_attack: '/sprites/boss_golem_attack.webp',
  boss_golem_hit: '/sprites/boss_golem_hit.webp',
  boss_dragon: '/sprites/boss_dragon.webp',
  boss_dragon_attack: '/sprites/boss_dragon_attack.webp',
  boss_dragon_hit: '/sprites/boss_dragon_hit.webp',
  boss_lich: '/sprites/boss_lich.webp',
  boss_lich_attack: '/sprites/boss_lich_attack.webp',
  boss_lich_hit: '/sprites/boss_lich_hit.webp',
  monster_zombie: '/sprites/monster_zombie.webp',
  monster_zombie_attack: '/sprites/monster_zombie_attack.webp',
  monster_zombie_hit: '/sprites/monster_zombie_hit.webp',
  camp_tent: '/sprites/camp_tent.webp',
  body_goblin: '/sprites/agents/body_goblin.webp',
  outfit_goblin: '/sprites/agents/outfit_goblin.webp',
  hat_shaman: '/sprites/agents/hat_shaman.webp',
  goblin_tent: '/sprites/goblin_tent.webp',
  goblin_banner: '/sprites/goblin_banner.webp',
  tree_amber_grove: '/sprites/tree_amber_grove.webp',
  tree_ash_dead: '/sprites/tree_ash_dead.webp',
  highland_frost_shrub: '/sprites/highland_frost_shrub.webp',
  swamp_reeds: '/sprites/swamp_reeds.webp',
  swamp_mushrooms: '/sprites/swamp_mushrooms.webp',
  ruins_pillar_arch: '/sprites/ruins_pillar_arch.webp',
  swamp_mud_pool: '/sprites/swamp_mud_pool.webp',
  ruins_flagstone: '/sprites/ruins_flagstone.webp',
  alpine_boulder_cluster: '/sprites/alpine_boulder_cluster.webp',
  goblin_totem: '/sprites/goblin_totem.webp',
  armor_leather: '/sprites/agents/armor_leather.webp',
  armor_plate: '/sprites/agents/armor_plate.webp',
  back_cape: '/sprites/agents/back_cape.webp',
  hat_helmet: '/sprites/agents/hat_helmet.webp',
  hat_wizard: '/sprites/agents/hat_wizard.webp',
  hat_crown: '/sprites/agents/hat_crown.webp',
  robe_cleric: '/sprites/agents/robe_cleric.webp',
  robe_mage: '/sprites/agents/robe_mage.webp',
  house_stone: '/sprites/house_stone.webp',
  clan_banner: '/sprites/clan_banner.webp',
  broken_statue: '/sprites/broken_statue.webp',
  ancient_waystone: '/sprites/ancient_waystone.webp',
  fallen_log_moss: '/sprites/fallen_log_moss.webp',
  bone_pile_camp: '/sprites/bone_pile_camp.webp',
  wildflower_patch: '/sprites/wildflower_patch.webp',
  goblin_cage: '/sprites/goblin_cage.webp',
  goblin_cage_occupied: '/sprites/goblin_cage_occupied.webp',
  // Passos 5A, 5B, 6A, 6B (Novos cenários, estruturas, recursos, loot e chefes)
  adventurer_guild_lv1: '/sprites/adventurer_guild_lv1.webp',
  guild_hall: '/sprites/guild_hall.webp',
  blacksmith_forge_lv1: '/sprites/blacksmith_forge_lv1.webp',
  blacksmith_forge_lv2: '/sprites/blacksmith_forge_lv2.webp',
  ore_vein_iron: '/sprites/ore_vein_iron.webp',
  ore_vein_arcane: '/sprites/ore_vein_arcane.webp',
  loot_pouch: '/sprites/loot_pouch.webp',
  outpost_shelter: '/sprites/outpost_shelter.webp',
  watchtower_wood: '/sprites/watchtower_wood.webp',
  herbalist_hut: '/sprites/herbalist_hut.webp',
  memorial_gravestone: '/sprites/memorial_gravestone.webp',
  memorial_family_tomb: '/sprites/memorial_family_tomb.webp',
  herb_patch_wild: '/sprites/herb_patch_wild.webp',
  bandit_tent: '/sprites/bandit_tent.webp',
  boss_king_slime: '/sprites/boss_king_slime.webp',
  monster_alpha_wolf: '/sprites/monster_alpha_wolf.webp',
  monster_spider_matriarch: '/sprites/monster_spider_matriarch.webp',
  monster_skeleton_knight: '/sprites/monster_skeleton_knight.webp',
  merchant_wagon: '/sprites/merchant_wagon.webp',
  trade_cart: '/sprites/trade_cart.webp',
  // Passos 5 & 6 (Novos equipamentos Paper Doll)
  weapon_sunblade: '/sprites/agents/weapon_sunblade.webp',
  outfit_bandit: '/sprites/agents/outfit_bandit.webp',
  hat_bandit_hood: '/sprites/agents/hat_bandit_hood.webp',
  hat_hobgoblin_helm: '/sprites/agents/hat_hobgoblin_helm.webp',
  armor_hobgoblin: '/sprites/agents/armor_hobgoblin.webp',
  hat_merchant: '/sprites/agents/hat_merchant.webp',
  outfit_merchant: '/sprites/agents/outfit_merchant.webp',
  back_merchant_pack: '/sprites/agents/back_merchant_pack.webp',
  hair_male_spiky: '/sprites/agents/hair_male_spiky.webp',
  hair_male_undercut: '/sprites/agents/hair_male_undercut.webp',
  hair_male_swept: '/sprites/agents/hair_male_swept.webp',
  hair_female_ponytail: '/sprites/agents/hair_female_ponytail.webp',
  hair_female_bob: '/sprites/agents/hair_female_bob.webp',
  hair_female_sidebraid: '/sprites/agents/hair_female_sidebraid.webp',
  blood_puddle: '/sprites/blood_puddle.webp',
  // Corpos base raciais (lazy)
  body_elf: '/sprites/agents/body_elf.webp',
  body_orc: '/sprites/agents/body_orc.webp',
  body_dwarf: '/sprites/agents/body_dwarf.webp',
  // Casas raciais (lazy)
  house_dwarf: '/sprites/house_dwarf.webp',
  house_elf: '/sprites/house_elf.webp',
  house_orc: '/sprites/house_orc.webp',
  // Armas e armaduras extras (lazy)
  armor_orc_hide: '/sprites/agents/armor_orc_hide.webp',
  armor_elven_cloak: '/sprites/agents/armor_elven_cloak.webp',
  armor_chainmail: '/sprites/agents/armor_chainmail.webp',
  weapon_crossbow: '/sprites/agents/weapon_crossbow.webp',
  weapon_staff: '/sprites/agents/weapon_staff.webp',
  weapon_spear: '/sprites/agents/weapon_spear.webp',
  offhand_buckler: '/sprites/agents/offhand_buckler.webp',
  weapon_greataxe: '/sprites/agents/weapon_greataxe.webp',
  // Monstros das 4 masmorras (lazy)
  monster_ankheg: '/sprites/monster_ankheg.webp',
  monster_ettercap: '/sprites/monster_ettercap.webp',
  monster_mimic: '/sprites/monster_mimic.webp',
  monster_giant_wasp: '/sprites/monster_giant_wasp.webp',
  monster_strangler_fungus: '/sprites/monster_strangler_fungus.webp',
  monster_stirge: '/sprites/monster_stirge.webp',
  monster_spiderling: '/sprites/monster_spiderling.webp',
  monster_drider: '/sprites/monster_drider.webp',
  monster_gargoyle: '/sprites/monster_gargoyle.webp',
  monster_wraith: '/sprites/monster_wraith.webp',
  monster_flameskull: '/sprites/monster_flameskull.webp',
  monster_animated_armor: '/sprites/monster_animated_armor.webp',
  monster_shadow: '/sprites/monster_shadow.webp',
  monster_mummy: '/sprites/monster_mummy.webp',
  monster_earth_elemental: '/sprites/monster_earth_elemental.webp',
  monster_hell_hound: '/sprites/monster_hell_hound.webp',
  monster_xorn: '/sprites/monster_xorn.webp',
  monster_obsidian_gargoyle: '/sprites/monster_obsidian_gargoyle.webp',
  monster_magmin: '/sprites/monster_magmin.webp',
  monster_kobold: '/sprites/monster_kobold.webp',
  monster_salamander: '/sprites/monster_salamander.webp',
  monster_shambling_mound: '/sprites/monster_shambling_mound.webp',
  monster_gelatinous_cube: '/sprites/monster_gelatinous_cube.webp',
  monster_lizardfolk: '/sprites/monster_lizardfolk.webp',
  monster_bullywug: '/sprites/monster_bullywug.webp',
  monster_giant_leech: '/sprites/monster_giant_leech.webp',
  monster_mud_mephit: '/sprites/monster_mud_mephit.webp',
  monster_green_hag: '/sprites/monster_green_hag.webp',
  // Adereços e texturas seamless de interior de masmorra (lazy)
  dungeon_torch: '/sprites/dungeon_torch.webp',
  dungeon_door_closed: '/sprites/dungeon_door_closed.webp',
  dungeon_door_open: '/sprites/dungeon_door_open.webp',
  dungeon_web_cluster: '/sprites/dungeon_web_cluster.webp',
  dungeon_altar: '/sprites/dungeon_altar.webp',
  dungeon_spike_trap: '/sprites/dungeon_spike_trap.webp',
  dungeon_floor_crypt: '/sprites/terrain/dungeon_floor_crypt.webp',
  dungeon_floor_spider: '/sprites/terrain/dungeon_floor_spider.webp',
  dungeon_floor_volcanic: '/sprites/terrain/dungeon_floor_volcanic.webp',
  dungeon_floor_toxic: '/sprites/terrain/dungeon_floor_toxic.webp',
  dungeon_wall_stone: '/sprites/terrain/dungeon_wall_stone.webp',
  // Props de masmorra dedicados (v0.35.0)
  dungeon_fountain: '/sprites/dungeon_fountain.webp',
  dungeon_stairs_down: '/sprites/dungeon_stairs_down.webp',
  dungeon_lava_crack: '/sprites/dungeon_lava_crack.webp',
  dungeon_sarcophagus: '/sprites/dungeon_sarcophagus.webp',
  // Onda 7 (ativos já pinados em DEFAULT_SPRITE_PATHS foram removidos desta lista para evitar duplicatas)
  villager_elf_rigsheet: '/assets/characters/villager_elf_rigsheet.webp',
  villager_dwarf_rigsheet: '/assets/characters/villager_dwarf_rigsheet.webp',
  villager_orc_rigsheet: '/assets/characters/villager_orc_rigsheet.webp',
  armor_leather_rigsheet: '/assets/characters/armor_leather_rigsheet.webp',
  armor_iron_rigsheet: '/assets/characters/armor_iron_rigsheet.webp',
  armor_steel_rigsheet: '/assets/characters/armor_steel_rigsheet.webp',
  villager_goblin_rigsheet: '/assets/characters/villager_goblin_rigsheet.webp',
  head_dwarf_female_bald: '/assets/characters/head_dwarf_female_bald.webp',
  head_elf_female_bald: '/assets/characters/head_elf_female_bald.webp',
  head_orc_female_bald: '/assets/characters/head_orc_female_bald.webp',
  // v0.35.6 — Legados Paper Doll despinados do boot (mantidos em disco para corpseManager/testes)
  body_base: '/sprites/agents/body_base.webp',
  outfit_summer: '/sprites/agents/outfit_summer.webp',
  outfit_autumn: '/sprites/agents/outfit_autumn.webp',
  outfit_winter: '/sprites/agents/outfit_winter.webp',
  // v0.33.8 — Monstros humanoides, quadrúpedes e ciclo 4-quadros de Slime
  monster_zombie_rigsheet: '/assets/characters/monster_zombie_rigsheet.webp',
  monster_skeleton_rigsheet: '/assets/characters/monster_skeleton_rigsheet.webp',
  monster_bandit_rigsheet: '/assets/characters/monster_bandit_rigsheet.webp',
  monster_troll_rigsheet: '/assets/characters/monster_troll_rigsheet.webp',
  boss_lich_rigsheet: '/assets/characters/boss_lich_rigsheet.webp',
  wolf_rigsheet: '/assets/characters/wolf_rigsheet.webp',
  alpha_wolf_rigsheet: '/assets/characters/alpha_wolf_rigsheet.webp',
  deer_rigsheet: '/assets/characters/deer_rigsheet.webp',
  boar_rigsheet: '/assets/characters/boar_rigsheet.webp',
  slime_idle: '/sprites/slime_idle.webp',
  slime_jump_prep: '/sprites/slime_jump_prep.webp',
  slime_jump_up: '/sprites/slime_jump_up.webp',
  slime_fall_land: '/sprites/slime_fall_land.webp',
  // v0.35.0 — Itens de mão, capuz, outfits, aranha, fazendas retas, quintais, galinhas e pets articulados
  tool_hammer: '/sprites/agents/tool_hammer.webp',
  tool_torch: '/sprites/agents/tool_torch.webp',
  item_wood_bundle: '/sprites/agents/item_wood_bundle.webp',
  item_basket_berries: '/sprites/agents/item_basket_berries.webp',
  item_apple: '/sprites/agents/item_apple.webp',
  item_meat_cut: '/sprites/agents/item_meat_cut.webp',
  item_walking_cane: '/sprites/agents/item_walking_cane.webp',
  hat_hood: '/sprites/agents/hat_hood.webp',
  outfit_winter_rigsheet: '/assets/characters/outfit_winter_rigsheet.webp',
  robe_caster_rigsheet: '/assets/characters/robe_caster_rigsheet.webp',
  armor_hobgoblin_rigsheet: '/assets/characters/armor_hobgoblin_rigsheet.webp',
  spider_rigsheet: '/assets/characters/spider_rigsheet.webp',
  soil_tilled_dry: '/sprites/soil_tilled_dry.webp',
  soil_tilled_watered: '/sprites/soil_tilled_watered.webp',
  soil_seeded: '/sprites/soil_seeded.webp',
  fence_corner: '/sprites/fence_corner.webp',
  fence_vertical: '/sprites/fence_vertical.webp',
  crop_spring_growing: '/sprites/crop_spring_growing.webp',
  crop_spring_ready: '/sprites/crop_spring_ready.webp',
  crop_summer_growing: '/sprites/crop_summer_growing.webp',
  crop_summer_ready: '/sprites/crop_summer_ready.webp',
  crop_autumn_growing: '/sprites/crop_autumn_growing.webp',
  crop_autumn_ready: '/sprites/crop_autumn_ready.webp',
  crop_winter_dormant: '/sprites/crop_winter_dormant.webp',
  backyard_coop: '/sprites/backyard_coop.webp',
  backyard_apiary: '/sprites/backyard_apiary.webp',
  backyard_garden: '/sprites/backyard_garden.webp',
  animal_chicken_idle: '/sprites/animal_chicken_idle.webp',
  animal_chicken_peck: '/sprites/animal_chicken_peck.webp',
  pet_dog_rigsheet: '/assets/characters/pet_dog_rigsheet.webp',
  pet_cat_rigsheet: '/assets/characters/pet_cat_rigsheet.webp',
  pet_fox_rigsheet: '/assets/characters/pet_fox_rigsheet.webp',
  // v0.35.1 — Cercas horizontais retas para hortas (`farmPlots`)
  fence_horizontal: '/sprites/fence_horizontal.webp',
  fence_gate_horizontal: '/sprites/fence_gate_horizontal.webp',
  // v0.35.2 — Alabarda, capuz élfico e 3 rigsheets de armadura
  weapon_halberd: '/sprites/agents/weapon_halberd.webp',
  hat_elf_hood: '/sprites/agents/hat_elf_hood.webp',
  armor_elven_cloak_rigsheet: '/assets/characters/armor_elven_cloak_rigsheet.webp',
  armor_chainmail_rigsheet: '/assets/characters/armor_chainmail_rigsheet.webp',
  armor_orc_hide_rigsheet: '/assets/characters/armor_orc_hide_rigsheet.webp',
  // v0.36.8b — Escudos raciais de reinos (lazy)
  realm_crest_human: '/sprites/realm_crest_human.webp',
  realm_crest_elf: '/sprites/realm_crest_elf.webp',
  realm_crest_dwarf: '/sprites/realm_crest_dwarf.webp',
  realm_crest_orc: '/sprites/realm_crest_orc.webp',
  // v0.36.10a — 4 estátuas do Deus Perdido e 4 vestes sacerdotais em rigsheet (lazy)
  statue_lost_god_light: '/sprites/statue_lost_god_light.webp',
  statue_lost_god_flame: '/sprites/statue_lost_god_flame.webp',
  statue_lost_god_nature: '/sprites/statue_lost_god_nature.webp',
  statue_lost_god_shadow: '/sprites/statue_lost_god_shadow.webp',
  robe_priest_light_rigsheet: '/assets/characters/robe_priest_light_rigsheet.webp',
  robe_priest_flame_rigsheet: '/assets/characters/robe_priest_flame_rigsheet.webp',
  robe_priest_nature_rigsheet: '/assets/characters/robe_priest_nature_rigsheet.webp',
  robe_priest_shadow_rigsheet: '/assets/characters/robe_priest_shadow_rigsheet.webp',
  // v0.38.0 — Santuário da Fé (lazy)
  shrine_sanctuary: '/sprites/shrine_sanctuary.webp',
  // v0.41.3 — Corte 1B (Passo A): Fauna & Aves Vivas (lazy, 300/320)
  bird_woodland_rigsheet: '/assets/characters/bird_woodland_rigsheet.webp',
  bird_eagle_rigsheet: '/assets/characters/bird_eagle_rigsheet.webp',
  bird_crow_rigsheet: '/assets/characters/bird_crow_rigsheet.webp',
  duck_rigsheet: '/assets/characters/duck_rigsheet.webp',
  pheasant_rigsheet: '/assets/characters/pheasant_rigsheet.webp',
  bear_rigsheet: '/assets/characters/bear_rigsheet.webp',
  goat_rigsheet: '/assets/characters/goat_rigsheet.webp',
  elk_rigsheet: '/assets/characters/elk_rigsheet.webp',
  // v0.41.5 — Corte 2 (Passo A): Montarias Nêmesis (lazy, 302/320; fora de INTERIOR_HOLE_SPRITES)
  mount_warg_rigsheet: '/assets/characters/mount_warg_rigsheet.webp',
  mount_warhorse_rigsheet: '/assets/characters/mount_warhorse_rigsheet.webp',
};

/**
 * Fallbacks removidos na v0.35.0: os 4 props de masmorra possuem sprites WebP dedicados.
 */
export const DUNGEON_SLOT_FALLBACK_KEYS: Partial<Record<SpriteKey, SpriteKey>> = {};

/**
 * Tiles seamless opacos e tiras `'screen'` em fundo preto carregados em O(1)
 * sem disparar recorte de fundo branco.
 */
export const OPAQUE_TILE_SPRITES = new Set<SpriteKey>([
  'dungeon_floor_crypt',
  'dungeon_floor_spider',
  'dungeon_floor_volcanic',
  'dungeon_floor_toxic',
  'dungeon_wall_stone',
  'water_base_tile',
  'water_foam_strip',
  'water_ripple_strip',
  'chimney_smoke_strip',
  'soil_tilled_dry',
  'soil_tilled_watered',
  'soil_seeded',
]);

/**
 * Tiras 4×1 (até 1024×512) já pré-recortadas no pipeline offline para bypass instantâneo em O(1).
 */
export const PREPROCESSED_STRIP_SPRITES = new Set<SpriteKey>([
  'water_wheel_strip',
  'campfire_strip',
]);

export const INTERIOR_HOLE_SPRITES = new Set<SpriteKey>([
  'construction_site',
  'tree_fruit_full',
  'tree_fruit_half',
  'tree_fruit_empty',
  'bush_full',
  'bush_half',
  'bush_empty',
  'hood_healer',
  'beard_short',
  'hair_bun',
  'back_quiver',
  'tool_fishing_rod',
  'tool_staff',
  'weapon_bow',
  'weapon_sword',
  'weapon_dagger',
  'weapon_mace',
  'offhand_shield',
  'water_well',
  'market_stall',
  'hat_crown',
  'hat_shaman',
  'clan_banner',
  'boss_lich',
  'boss_lich_attack',
  'boss_lich_hit',
  'goblin_cage',
  'goblin_cage_occupied',
  'watchtower_wood',
  'back_merchant_pack',
  'bandit_tent',
  'monster_spider_matriarch',
  'monster_skeleton_knight',
  'hair_female_bob',
  'hair_female_ponytail',
  'hair_female_sidebraid',
  'house_orc',
  'weapon_crossbow',
  'monster_drider',
  'monster_ettercap',
  'monster_green_hag',
  'fence_horizontal',
  'fence_gate_horizontal',
  'camp_tent',
  'backyard_coop',
  'herbalist_hut',
  'armor_elven_cloak',
  'armor_chainmail',
  'hat_hood',
  'hat_elf_hood',
]);

const MAX_LOADED_SPRITES = 320;
const loadedSprites = new Map<SpriteKey, ProcessedSprite>();
const spriteUrls = new Map<SpriteKey, string>();
const manifestUrls = new Map<SpriteKey, string>();
const requestedSprites = new Set<SpriteKey>();
const failedSpriteRetries = new Map<SpriteKey, { count: number; nextRetryAt: number }>();
const spriteLoadListeners = new Set<() => void>();
let spriteLoadVersion = 0;
let preloadStarted = false;
let cornerProbeCanvas: HTMLCanvasElement | null = null;
let cornerProbeCtx: CanvasRenderingContext2D | null = null;
let cutoutScratchCanvas: HTMLCanvasElement | null = null;
let cutoutScratchCtx: CanvasRenderingContext2D | null = null;

function setLoadedSpriteBounded(key: SpriteKey, sprite: ProcessedSprite): void {
  if (loadedSprites.has(key)) {
    loadedSprites.delete(key);
  }
  loadedSprites.set(key, sprite);
  if (loadedSprites.size > MAX_LOADED_SPRITES) {
    for (const [candidateKey, candidate] of loadedSprites) {
      if (loadedSprites.size <= MAX_LOADED_SPRITES) break;
      // Preserva sprites críticos do boot (vila/agentes/interface)
      if (DEFAULT_SPRITE_PATHS[candidateKey]) continue;
      if (candidate.source instanceof HTMLCanvasElement) {
        candidate.source.width = 0;
        candidate.source.height = 0;
      }
      loadedSprites.delete(candidateKey);
      requestedSprites.delete(candidateKey);
    }
  }
}

function getCutoutScratch(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  if (!cutoutScratchCanvas) {
    cutoutScratchCanvas = document.createElement('canvas');
  }
  if (cutoutScratchCanvas.width !== w || cutoutScratchCanvas.height !== h) {
    cutoutScratchCanvas.width = w;
    cutoutScratchCanvas.height = h;
    cutoutScratchCtx = null;
  }
  if (!cutoutScratchCtx) {
    cutoutScratchCtx = cutoutScratchCanvas.getContext('2d', { willReadFrequently: true });
    if (cutoutScratchCtx) {
      cutoutScratchCtx.imageSmoothingEnabled = true;
      cutoutScratchCtx.imageSmoothingQuality = 'high';
    }
  }
  if (!cutoutScratchCtx) return null;
  return { canvas: cutoutScratchCanvas, ctx: cutoutScratchCtx };
}

export function getSpriteLoadVersion(): number {
  return spriteLoadVersion;
}

export function subscribeSpriteLoads(listener: () => void): () => void {
  spriteLoadListeners.add(listener);
  return () => {
    spriteLoadListeners.delete(listener);
  };
}

function notifySpriteLoaded(): void {
  spriteLoadVersion += 1;
  for (const fn of spriteLoadListeners) {
    fn();
  }
}

export function notifyExternalSpriteAssetLoaded(): void {
  notifySpriteLoaded();
}

/**
 * Checagem O(1) nos 4 cantos (apenas 4 pixels): se o sprite já vier pré-recortado com
 * canal alpha transparente (ex.: WebP gerado por `npm run optimize-sprites`), pula o
 * flood-fill BFS no navegador para carregamento instantâneo no celular.
 */
function hasAlreadyTransparentCorners(img: HTMLImageElement): boolean {
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (nw <= 2 || nh <= 2) return false;

  if (!cornerProbeCanvas) {
    cornerProbeCanvas = document.createElement('canvas');
    cornerProbeCanvas.width = 2;
    cornerProbeCanvas.height = 2;
    cornerProbeCtx = cornerProbeCanvas.getContext('2d', { willReadFrequently: true });
  }
  const pctx = cornerProbeCtx;
  if (!pctx) return false;

  try {
    pctx.clearRect(0, 0, 2, 2);
    pctx.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1);
    pctx.drawImage(img, nw - 1, 0, 1, 1, 1, 0, 1, 1);
    pctx.drawImage(img, 0, nh - 1, 1, 1, 0, 1, 1, 1);
    pctx.drawImage(img, nw - 1, nh - 1, 1, 1, 1, 1, 1, 1);
    const px = pctx.getImageData(0, 0, 2, 2).data;
    return px[3] < 16 && px[7] < 16 && px[11] < 16 && px[15] < 16;
  } catch {
    return false;
  }
}

/**
 * Remove o fundo branco de um sprite pintado em um canvas offscreen (fallback automático
 * para PNG/JPEG cru) e aplica Auto-Trim na bounding box visível.
 * Sprites WebP já pré-recortados fazem bypass instantâneo sem rodar BFS.
 */
function processWhiteCutout(
  img: HTMLImageElement,
  removeInteriorHoles: boolean
): ProcessedSprite {
  if (
    img.naturalWidth <= 512 &&
    img.naturalHeight <= 512 &&
    hasAlreadyTransparentCorners(img)
  ) {
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      contentBottomRatio: 0.96,
    };
  }

  const maxDim = 512;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const scratch = getCutoutScratch(w, h);
  if (!scratch) {
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, contentBottomRatio: 0.92 };
  }
  const { canvas, ctx } = scratch;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch {
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, contentBottomRatio: 0.92 };
  }

  const data = imageData.data;
  const total = w * h;
  const visited = new Uint8Array(total);
  const removed = new Uint8Array(total);

  const isExteriorWhite = (idx: number): boolean => {
    const p = idx * 4;
    const a = data[p + 3];
    if (a < 20) return true;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    if (r > 240 && g > 240 && b > 240) return true;
    const minC = Math.min(r, g, b);
    const maxC = Math.max(r, g, b);
    return minC > 232 && maxC - minC < 14;
  };

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (idx: number) => {
    if (visited[idx]) return;
    if (!isExteriorWhite(idx)) return;
    visited[idx] = 1;
    removed[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < w; x++) {
    enqueue(x);
    enqueue((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    enqueue(y * w);
    enqueue(y * w + (w - 1));
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) enqueue(idx - 1);
    if (x < w - 1) enqueue(idx + 1);
    if (y > 0) enqueue(idx - w);
    if (y < h - 1) enqueue(idx + w);
  }

  // Para o canteiro de obras (estrutura vazada sem janelas ou chamas), remove ilhas brancas internas
  if (removeInteriorHoles) {
    for (let idx = 0; idx < total; idx++) {
      if (removed[idx]) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC > 234 && maxC - minC < 16) {
        removed[idx] = 1;
      }
    }
  }

  for (let idx = 0; idx < total; idx++) {
    if (removed[idx]) {
      data[idx * 4 + 3] = 0;
    }
  }

  // Passagem de suavização (anti-aliasing) nos pixels de borda adjacentes ao fundo removido
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (removed[idx]) continue;

      let emptyNeighbors = 0;
      if (removed[idx - 1]) emptyNeighbors++;
      if (removed[idx + 1]) emptyNeighbors++;
      if (removed[idx - w]) emptyNeighbors++;
      if (removed[idx + w]) emptyNeighbors++;
      if (emptyNeighbors === 0) continue;

      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      if (lum > 195 && chroma < 34) {
        const fade = Math.max(0, Math.min(1, (244 - lum) / 52));
        data[p + 3] = Math.round(data[p + 3] * fade);
        if (fade > 0.08 && lum > 212) {
          data[p] = Math.round(r * 0.78 + 59 * 0.22);
          data[p + 1] = Math.round(g * 0.78 + 47 * 0.22);
          data[p + 2] = Math.round(b * 0.78 + 36 * 0.22);
        }
      } else if (lum > 224 && emptyNeighbors >= 2) {
        data[p + 3] = Math.round(data[p + 3] * 0.45);
      }
    }
  }

  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);

  if (maxX <= minX || maxY <= minY) {
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const octx = out.getContext('2d');
    if (octx) {
      octx.drawImage(canvas, 0, 0, w, h);
      return { source: out, width: w, height: h, contentBottomRatio: 0.92 };
    }
    return { source: img, width: w, height: h, contentBottomRatio: 0.92 };
  }

  const pad = 2;
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropW = Math.min(w - cropX, maxX - minX + 1 + pad * 2);
  const cropH = Math.min(h - cropY, maxY - minY + 1 + pad * 2);

  // Canvas de destino final SEM willReadFrequently para permanecer acelerado na GPU
  const trimmed = document.createElement('canvas');
  trimmed.width = cropW;
  trimmed.height = cropH;
  const tctx = trimmed.getContext('2d');
  if (tctx) {
    tctx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    return {
      source: trimmed,
      width: cropW,
      height: cropH,
      contentBottomRatio: 0.96,
    };
  }

  return {
    source: img,
    width: w,
    height: h,
    contentBottomRatio: (maxY + 1) / h,
  };
}

const pendingProcessQueue: Array<{ key: SpriteKey; img: HTMLImageElement }> = [];
let processingScheduled = false;

function drainProcessQueue(): void {
  processingScheduled = false;
  const next = pendingProcessQueue.shift();
  if (!next) return;
  const removeInteriorHoles = INTERIOR_HOLE_SPRITES.has(next.key);
  const processed = processWhiteCutout(next.img, removeInteriorHoles);
  setLoadedSpriteBounded(next.key, processed);
  notifySpriteLoaded();
  if (pendingProcessQueue.length > 0) {
    processingScheduled = true;
    window.setTimeout(drainProcessQueue, 16);
  }
}

export function registerOptionalSprite(key: SpriteKey, url: string): void {
  if (typeof window === 'undefined') return;
  requestedSprites.add(key);
  spriteUrls.set(key, url);
  const img = new Image();
  img.decoding = 'async';

  const commitLoadedImage = () => {
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
    failedSpriteRetries.delete(key);
    const isOpaqueOrScreen = OPAQUE_TILE_SPRITES.has(key);
    const isPreprocessedStrip = PREPROCESSED_STRIP_SPRITES.has(key);
    const withinStandardDim = img.naturalWidth <= 512 && img.naturalHeight <= 512;
    const withinStripDim =
      (isOpaqueOrScreen || isPreprocessedStrip) &&
      img.naturalWidth <= 1024 &&
      img.naturalHeight <= 512;
    // Bypass imediato em O(1) para WebPs pré-recortados, tiles opacos e strips 4×1 (após decode garantido no mobile)
    if (
      (withinStandardDim || withinStripDim) &&
      (isOpaqueOrScreen || isPreprocessedStrip || hasAlreadyTransparentCorners(img))
    ) {
      setLoadedSpriteBounded(key, {
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        contentBottomRatio: isOpaqueOrScreen ? 1 : 0.96,
      });
      notifySpriteLoaded();
      return;
    }

    pendingProcessQueue.push({ key, img });
    if (!processingScheduled) {
      processingScheduled = true;
      window.setTimeout(drainProcessQueue, 0);
    }
  };

  const handleLoadFailure = () => {
    loadedSprites.delete(key);
    requestedSprites.delete(key);
    const prev = failedSpriteRetries.get(key);
    const count = (prev?.count ?? 0) + 1;
    const backoffMs = Math.min(30000, 1500 * Math.pow(2, Math.min(count - 1, 5)));
    failedSpriteRetries.set(key, { count, nextRetryAt: Date.now() + backoffMs });
  };

  img.onload = () => {
    if (typeof img.decode === 'function') {
      img.decode().then(commitLoadedImage, handleLoadFailure);
    } else {
      commitLoadedImage();
    }
  };
  img.onerror = handleLoadFailure;
  img.src = url;
}

export function resetFailedSpriteBackoff(): void {
  failedSpriteRetries.forEach((info) => {
    info.nextRetryAt = 0;
  });
}

let retryRecoveryListenersAttached = false;
function ensureRetryRecoveryListeners(): void {
  if (retryRecoveryListenersAttached || typeof window === 'undefined') return;
  retryRecoveryListenersAttached = true;
  const triggerRecovery = () => {
    if (failedSpriteRetries.size === 0) return;
    resetFailedSpriteBackoff();
    notifySpriteLoaded();
  };
  window.addEventListener('online', triggerRecovery);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        triggerRecovery();
      }
    });
  }
}

export function getLoadedSprite(key: SpriteKey): ProcessedSprite | null {
  const existing = loadedSprites.get(key);
  if (existing) {
    // Atualiza ordem LRU
    loadedSprites.delete(key);
    loadedSprites.set(key, existing);
    return existing;
  }

  // Carregamento sob demanda para sprites periféricos/bestiário listados no manifest ou fallback lazy
  if (!requestedSprites.has(key) && typeof window !== 'undefined') {
    const retryInfo = failedSpriteRetries.get(key);
    if (retryInfo && Date.now() < retryInfo.nextRetryAt) {
      const fbKey = DUNGEON_SLOT_FALLBACK_KEYS[key];
      return fbKey ? getLoadedSprite(fbKey) : null;
    }
    const lazyUrl =
      manifestUrls.get(key) ?? DEFAULT_SPRITE_PATHS[key] ?? LAZY_SPRITE_FALLBACK_PATHS[key];
    if (lazyUrl) {
      registerOptionalSprite(key, lazyUrl);
    } else {
      const fbKey = DUNGEON_SLOT_FALLBACK_KEYS[key];
      if (fbKey) {
        return getLoadedSprite(fbKey);
      }
    }
  }
  return null;
}

export function getLoadedSpriteUrl(key: SpriteKey): string | null {
  return loadedSprites.has(key) ? (spriteUrls.get(key) ?? null) : null;
}

export async function preloadOptionalSprites(): Promise<void> {
  if (preloadStarted || typeof window === 'undefined') return;
  preloadStarted = true;
  ensureRetryRecoveryListeners();

  for (const [key, url] of Object.entries(DEFAULT_SPRITE_PATHS)) {
    if (typeof url === 'string' && url.trim().length > 0) {
      manifestUrls.set(key as SpriteKey, url);
    }
  }

  try {
    const [spritesRes, assetsRes] = await Promise.all([
      fetch('/sprites/manifest.json').catch(() => null),
      fetch('/assets/manifest.json').catch(() => null),
    ]);
    if (spritesRes && spritesRes.ok) {
      const data = (await spritesRes.json()) as { sprites?: Partial<Record<SpriteKey, string>> };
      if (data.sprites) {
        for (const [key, url] of Object.entries(data.sprites)) {
          if (typeof url === 'string' && url.trim().length > 0) {
            manifestUrls.set(key as SpriteKey, url);
          }
        }
      }
    }
    if (assetsRes && assetsRes.ok) {
      const data = (await assetsRes.json()) as { assets?: Partial<Record<SpriteKey, string>> };
      if (data.assets) {
        for (const [key, url] of Object.entries(data.assets)) {
          if (typeof url === 'string' && url.trim().length > 0) {
            manifestUrls.set(key as SpriteKey, url);
          }
        }
      }
    }
  } catch {
    // Continua com os caminhos padrão + fallback Canvas 2D
  }

  // Pré-carrega apenas os sprites ativos no boot (vila, fauna, Paper Doll e hortas),
  // economizando memória mobile ao adiar sprites de fases futuras até o primeiro uso.
  for (const key of Object.keys(DEFAULT_SPRITE_PATHS) as SpriteKey[]) {
    const url = manifestUrls.get(key) ?? DEFAULT_SPRITE_PATHS[key];
    if (typeof url === 'string' && url.trim().length > 0 && !requestedSprites.has(key)) {
      registerOptionalSprite(key, url);
    }
  }
}
