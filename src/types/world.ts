import type { AgentEquipmentSlots } from '../simulation/equipmentSets';

export type SimulationSpeed = 0 | 1 | 2 | 5;

export type Season = 'Primavera' | 'Verão' | 'Outono' | 'Inverno';

export type DayPhase = 'Madrugada' | 'Manhã' | 'Meio-Dia' | 'Entardecer' | 'Noite';

export type MapArchetype = 'winding_river' | 'lake_basin' | 'green_island';

export type RiverOrientation =
  | 'vertical'
  | 'horizontal'
  | 'diagonal_nw_se'
  | 'diagonal_ne_sw'
  | 'none';

export type LifeStage = 'child' | 'youth' | 'adult' | 'elder';

export type AgentGender = 'male' | 'female';

export type AgentExpression =
  | 'happy'
  | 'focused'
  | 'tired'
  | 'hungry'
  | 'sleeping'
  | 'combat'
  | 'sad';

export type BasePersonality =
  | 'Corajoso'
  | 'Cauteloso'
  | 'Curioso'
  | 'Sociável'
  | 'Ambicioso'
  | 'Pacífico';

export type InnateTrait =
  | 'Trabalhador'
  | 'Preguiçoso'
  | 'Generoso'
  | 'Ganancioso'
  | 'Vigoroso'
  | 'Afinidade Mágica';

export type AcquiredTrait =
  | 'Veterano'
  | 'Cicatrizado'
  | 'Traumatizado'
  | 'Luto'
  | 'Devoto'
  | 'Cético'
  | 'Iluminado';

export type Profession =
  | 'Sobrevivente'
  | 'Caçador'
  | 'Pescador'
  | 'Construtor'
  | 'Fazendeiro'
  | 'Curandeiro'
  | 'Mercador'
  | 'Ferreiro';

export type MasteryLevel = 'Aprendiz' | 'Experiente' | 'Mestre';

export type AgentSpecies = 'human' | 'goblin' | 'bandit';

export type CivilizedRace = 'human' | 'elf' | 'dwarf' | 'orc';

export type BackyardKind = 'coop' | 'garden' | 'apiary';

export type GoblinRole =
  | 'scavenger'
  | 'tent_builder'
  | 'warrior'
  | 'archer'
  | 'shaman'
  | 'hobgoblin';

export type BanditRole = 'raider' | 'archer' | 'leader';
export type BanditState = 'idle' | 'patrolling' | 'extorting' | 'fighting' | 'retreating';

export type AgentAction =
  | 'wandering'
  | 'foraging'
  | 'chopping'
  | 'hunting'
  | 'fishing'
  | 'farming'
  | 'healing'
  | 'trading'
  | 'socializing'
  | 'eating'
  | 'resting'
  | 'building'
  | 'delivering'
  | 'discovering'
  | 'exploring'
  | 'raiding'
  | 'retreating'
  | 'fleeing'
  | 'defending'
  | 'mining'
  | 'forging'
  | 'looting'
  | 'unconscious'
  | 'captive'
  | 'rescuing'
  | 'ritual'
  | 'mental_break'
  | 'herbalism'
  | 'watching'
  | 'visiting_memorial'
  | 'celebrating'
  | 'praying';

export type HeldItem =
  | 'none'
  | 'basket'
  | 'axe'
  | 'spear'
  | 'bow'
  | 'sword'
  | 'dagger'
  | 'mace'
  | 'fishing_rod'
  | 'hoe'
  | 'staff'
  | 'hammer'
  | 'wood'
  | 'food'
  | 'meat'
  | 'torch'
  | 'crossbow'
  | 'greataxe';

export type EquipmentTier = 'wood' | 'stone' | 'iron';

export type ArmorTier = 'none' | 'wood' | 'stone' | 'iron';

export type ArmorCategory = 'none' | 'light' | 'medium' | 'heavy';

export type ShieldKind = 'buckler' | 'shield';

export type WeaponKind =
  | 'spear'
  | 'bow'
  | 'sword'
  | 'dagger'
  | 'mace'
  | 'staff'
  | 'crossbow'
  | 'greataxe';

export type SpecialItemEffect = 'lifesteal' | 'fire_damage' | 'thorns' | 'swift';

export interface SpecialItem {
  id: string;
  name: string;
  effect: SpecialItemEffect;
  weaponKind?: 'sword' | 'dagger' | 'mace';
}

export type EconomyStage = '5A' | '5B' | '6A' | '6B' | '6C' | '7A';

export type BiomeMaterialId =
  | 'stone'
  | 'fiber'
  | 'hardwood'
  | 'ironOre'
  | 'granite'
  | 'arcaneCrystal'
  | 'monsterPart';

export type ItemRarity = 'Comum' | 'Raro' | 'Lendário' | 'Único';

export interface EquipRequirements {
  vig?: number;
  agi?: number;
  ast?: number;
  cor?: number;
  /** Requisito alternativo (OR): satisfazer qualquer atributo listado também aprova */
  orStats?: Partial<Record<keyof AgentStats, number>>;
  /** Alternativa racial de Anão por VIG (ex.: Besta Leve AGI 6 ou VIG 6 para Anão) */
  dwarfVig?: number;
  /** Rank mínimo da Guilda para peças avançadas/pesadas */
  minGuildRank?: GuildRank;
}

export type CraftedItemSlot = 'weapon' | 'armor' | 'shield' | 'tool';

export interface CraftedItemBonuses {
  attackBonus?: number;
  damageBonus?: number;
  armorClassBonus?: number;
  maxHpBonus?: number;
  damageReduction?: number;
  coldResist?: number;
  workSpeedBonus?: number;
  /** Bônus na margem de crítico (ex.: 0.10 -> crítico em 19-20 no d20) */
  critChanceBonus?: number;
  /** Bônus multiplicador em magia/cura (ex.: 0.20 -> +20%) */
  magicPowerBonus?: number;
  /** Ignora pontos de CA leve/média do alvo (ex.: 1 na Besta Leve) */
  armorPiercing?: number;
  /** Bônus leve de esquiva/furtividade */
  dodgeBonus?: number;
  /** Penalidade percentual de deslocamento (ex.: -0.02 na Cota de Malha) */
  moveSpeedPenalty?: number;
}

export interface CraftedItem {
  id: string;
  recipeId: string;
  name: string;
  slot: CraftedItemSlot;
  weaponKind?: WeaponKind;
  tier: EquipmentTier;
  rarity: ItemRarity;
  craftedByName?: string;
  durability: number;
  maxDurability: number;
  baseValue: number;
  price: number;
  bonuses: CraftedItemBonuses;
  requirements: EquipRequirements;
  specialEffect?: SpecialItemEffect;
  spriteKey?: string;
  armorCategory?: ArmorCategory;
  twoHanded?: boolean;
  requiresShieldProficiency?: boolean;
  shieldKind?: ShieldKind;
  damageDie?: number;
  /** v0.29.2 (esparso): nome do antigo dono quando o item foi herdado */
  heirloomFromName?: string;
}

export interface AgentEquipment {
  weaponKind: WeaponKind;
  weaponTier: EquipmentTier;
  armorTier: ArmorTier;
  hasShield: boolean;
  specialItem: SpecialItem | null;
  weaponRarity?: ItemRarity;
  weaponName?: string;
  weaponCraftedBy?: string;
  weaponDurability?: number;
  weaponMaxDurability?: number;
  weaponBonuses?: CraftedItemBonuses;
  weaponRequirements?: EquipRequirements;
  weaponSpriteKey?: string;
  weaponTwoHanded?: boolean;
  weaponDamageDie?: number;
  armorRarity?: ItemRarity;
  armorName?: string;
  armorCraftedBy?: string;
  armorDurability?: number;
  armorMaxDurability?: number;
  armorBonuses?: CraftedItemBonuses;
  armorRequirements?: EquipRequirements;
  armorCategory?: ArmorCategory;
  armorSpriteKey?: string;
  shieldRarity?: ItemRarity;
  shieldName?: string;
  shieldCraftedBy?: string;
  shieldDurability?: number;
  shieldMaxDurability?: number;
  shieldBonuses?: CraftedItemBonuses;
  shieldRequirements?: EquipRequirements;
  shieldKind?: ShieldKind;
  shieldSpriteKey?: string;
  /** v0.29.2 (esparso): nome do antigo dono quando o equipamento foi herdado */
  weaponHeirloomFrom?: string;
  armorHeirloomFrom?: string;
  shieldHeirloomFrom?: string;
}

export interface AgentStats {
  /** Vigor (1-10): HP máximo, combate corpo a corpo e resistência física */
  vig: number;
  /** Agilidade (1-10): CA, esquiva e precisão com arco */
  agi: number;
  /** Astúcia (1-10): descobertas, precisão mística/cura e percepção */
  ast: number;
  /** Coragem (1-10): firmeza contra recuo, moral e presença social */
  cor: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export type AgentHairStyle =
  | 'short'
  | 'long'
  | 'bun'
  | 'curly'
  | 'braids'
  | 'male_spiky'
  | 'male_undercut'
  | 'male_swept'
  | 'female_ponytail'
  | 'female_bob'
  | 'female_sidebraid';

export interface AgentAppearance {
  skinTone: string;
  hairColor: string;
  originalHairColor: string;
  tunicColor: string;
  tunicAccent: string;
  hairStyle: AgentHairStyle;
  beardStyle: 'none' | 'short';
  outfitDetail: 'vest' | 'apron' | 'shawl' | 'belt';
}

export interface AgentNeeds {
  /** 0 = saciado, 100 = fome extrema */
  hunger: number;
  /** 0 = exausto, 100 = descansado */
  energy: number;
  /** 0 = morto, 100 = saudável */
  health: number;
}

export type FrictionCode =
  | 'argument'
  | 'brawl'
  | 'sabotage'
  | 'duel'
  | 'exile'
  | 'theft'
  | 'rivalry'
  | 'trait_clash'
  | 'culture_clash'
  | 'ambition_clash';

export interface RelationshipEntry {
  targetId: string;
  /** -100 (rivalidade intensa) a +100 (laço profundo) */
  affinity: number;
  relation: 'stranger' | 'friend' | 'partner' | 'rival';
  lastFriction?: { code: FrictionCode; day: number };
}

export type BondMemoryCode =
  | 'shared_danger'
  | 'saved_life'
  | 'forged_gift'
  | 'childhood'
  | 'mentored'
  | 'married'
  | 'parent_child'
  | 'long_talk'
  | 'rivalry'
  | 'inherited';

/** v0.29.2 (compacto/esparso — máx. 4 por agente vivo, limpo em mortos) */
export interface BondMemory {
  /** ID do agente alvo */
  t: string;
  /** Código curto do vínculo (label PT-BR derivado na UI) */
  k: BondMemoryCode;
  /** Dia total em que ocorreu */
  d: number;
}

export type LifeGoalKind =
  | 'master_craft'
  | 'build_home'
  | 'raise_family'
  | 'guild_glory'
  | 'protect_village'
  | 'wealth'
  | 'lore_seeker';

/** v0.29.2 (esparso — 1 meta pessoal ativa por adulto vivo após o Dia 7) */
export interface LifeGoalState {
  k: LifeGoalKind;
  p?: number;
  target?: number;
}

export type DiaryCategory =
  | 'birth'
  | 'discovery'
  | 'profession'
  | 'social'
  | 'family'
  | 'clan'
  | 'loss'
  | 'milestone';

export type ClanShieldShape = 'heater' | 'round' | 'kite' | 'banner';
export type ClanCrestPattern = 'solid' | 'split' | 'chevron' | 'cross' | 'band';
export type ClanCrestSymbol =
  | 'oak'
  | 'flame'
  | 'antler'
  | 'wheat'
  | 'star'
  | 'wave'
  | 'axe'
  | 'bird';

export interface ClanCrest {
  shield: ClanShieldShape;
  pattern: ClanCrestPattern;
  symbol: ClanCrestSymbol;
  /** Cor heráldica principal (alinhada à paleta curada de túnicas do Paper Doll em O(1)) */
  primaryColor: string;
  /** Cor secundária/acento quente para divisões e detalhes */
  secondaryColor: string;
}

export interface Clan {
  id: string;
  /** Nome completo da casa, ex.: "Casa do Carvalho" */
  name: string;
  /** Sobrenome composto apenas na exibição, ex.: "do Carvalho" */
  surname: string;
  founderId: string;
  leaderId: string;
  /** Quando o clã nasceu de uma rebelião interna, guarda o ID do clã original */
  originClanId: string | null;
  foundedDay: number;
  foundedYear: number;
  crest: ClanCrest;
  extinct: boolean;
  history?: string[];
  /** Fase 5A: vila à qual o clã pertence */
  villageId?: string;
  /** Fase 5B: rivalidade dinástica (0–100) e clã rival dentro da mesma vila */
  rivalryScore?: number;
  rivalClanId?: string | null;
}

export type ClanRelationReason =
  | 'marriage'
  | 'brawl'
  | 'sabotage'
  | 'duel'
  | 'exile'
  | 'blood_feud'
  | 'rebellion'
  | 'coup'
  | 'rivalry'
  | 'peace';

export interface ClanRelationEntry {
  score: number;
  lastReason?: ClanRelationReason;
  lastDay?: number;
  lastFeudDuelDay?: number;
  feudInstigatorAgentId?: string;
}

export interface DiaryEntry {
  id: string;
  day: number;
  year: number;
  season: Season;
  category: DiaryCategory;
  text: string;
  /** v0.30.2 (esparso — presente apenas em marcos refinados pela IA para Protagonistas) */
  aiRefined?: boolean;
}

export interface AgentSpeech {
  text: string;
  /** Segundos restantes de exibição em zoom próximo */
  timer: number;
  /** Prioridade maior para conversas na fogueira, descobertas e romance */
  priority: number;
}

/** v0.29.0 (transitório — nunca salvo): resposta agendada em mini-diálogo A -> B */
export interface AgentPendingReply {
  text: string;
  fromId: string;
  triggerAtSec: number;
  priority: number;
}

export type ChatterCategory =
  | 'world_news'
  | 'campfire_story'
  | 'work'
  | 'weather'
  | 'dungeon_rumor';

export type ChatterTone =
  | 'corajoso'
  | 'cauteloso'
  | 'ganancioso'
  | 'generoso'
  | 'elfo'
  | 'anao'
  | 'orc'
  | 'elder'
  | 'child';

export type ChatterRelationTag =
  | 'any'
  | 'friends'
  | 'couple'
  | 'rivals'
  | 'veteran_rookie';

export interface AiChatterSoloEntry {
  text: string;
  category: ChatterCategory;
  tone?: ChatterTone;
}

export interface AiChatterDuetEntry {
  lineA: string;
  lineB: string;
  relationTag?: ChatterRelationTag;
}

/** v0.29.0 (transitório — nunca salvo): pool leve de falas geradas pela IA */
export interface AiChatterPool {
  solo: AiChatterSoloEntry[];
  duets: AiChatterDuetEntry[];
  lastFetchedDay: number;
  lastFetchedAtMs?: number;
  lastMilestoneKey?: string;
  lastProvider?: string;
  lastModel?: string;
}

export type WorldRumorKind =
  | 'diplomacy'
  | 'boss'
  | 'dungeon'
  | 'forge'
  | 'rescue'
  | 'settlement'
  | 'death'
  | 'marriage'
  | 'general';

/** v0.29.0: fofoca/rumor curto que circula pela aldeia por 2–4 dias (teto 6 no mundo) */
export interface WorldRumor {
  id: string;
  text: string;
  day: number;
  expiresDay: number;
  kind: WorldRumorKind;
  witnessIds?: string[];
}

export type ProtagonistAlertKind =
  | 'family'
  | 'clan'
  | 'profession'
  | 'milestone'
  | 'danger'
  | 'death';

export interface ProtagonistAlert {
  id: string;
  agentId: string;
  agentName: string;
  kind: ProtagonistAlertKind;
  message: string;
  day: number;
  year: number;
  season: Season;
  unread: boolean;
}

/** Bolsa individual de expedição e carga (v0.19.1) */
export interface AgentBag {
  /** Barraca de acampamento desmontável (reserva 1 slot permanente mesmo armada no chão) */
  hasCampTent: boolean;
  /** Cargas de ração de viagem (4 cargas/pacote, máx. 2 pacotes = 8 cargas) */
  travelRations: number;
  /** Espólios de masmorra/monstros vendáveis na Barraquinha (até 2 itens/slot) */
  dungeonLoot: number;
  /** Relíquia sobressalente na bolsa (ocupa 1 slot; vendida ao Mercador quando já equipado) */
  spareRelic: SpecialItem | null;
  /** Materiais brutos por bioma (empilhamento 8/slot, depositados automaticamente no retorno à vila) */
  materials?: Partial<Record<BiomeMaterialId, number>>;
  /** Item forjado/loot sobressalente que o agente não pôde equipar (levado à Barraca para venda) */
  spareCraftedItem?: CraftedItem | null;
  /** v0.37.1: Poções de cura portáteis (teto rígido 2; não ocupa slot extra) */
  potions?: number;
}

/** Acampamento temporário montado pelo agente fora da aldeia (nunca entra em world.structures) */
export interface ActiveCampTent {
  x: number;
  y: number;
  pitchedDay: number;
  cookedMeal: boolean;
}

export type MoodMemoryKind =
  | 'good_meal'
  | 'injured'
  | 'slept_outdoors'
  | 'lost_loved_one'
  | 'combat_victory'
  | 'rescued'
  | 'festival'
  | 'recovered_illness'
  | 'inspired_work'
  | 'memorial_comfort'
  | 'stargazing'
  | 'care_comfort'
  | 'daily_joy'
  | 'goal_fulfilled'
  | 'heirloom_equipped'
  | 'heirloom_broken'
  | 'mentored'
  | 'social_friction'
  | 'visitor_cheer'
  | 'miracle_awe'
  | 'statue_desecrated'
  | 'war_mercy'
  | 'vengeance_settled';

export interface MoodMemory {
  kind: MoodMemoryKind;
  label: string;
  delta: number;
  expiresDay: number;
}

export type InspirationKind = 'forge_masterwork' | 'xp_surge';

export interface AgentInspiration {
  kind: InspirationKind;
  expiresDay: number;
}

export type MentalBreakKind = 'daze_wander' | 'hide_in_room' | 'binge_eat';

export interface MentalBreakState {
  kind: MentalBreakKind;
  remainingSec: number;
}

export type HealthConditionKind = 'wound_severe' | 'winter_fever' | 'swamp_rot';

export interface HealthCondition {
  kind: HealthConditionKind;
  /** 1..100 severidade da condição */
  severity: number;
  daysLeft: number;
}

export interface WorldCorpse {
  id: string;
  entityId: string;
  x: number;
  y: number;
  kind: 'human' | 'goblin' | 'monster' | 'animal';
  subKind?: string;
  ttl: number;
}

export interface Agent {
  id: string;
  name: string;
  gender: AgentGender;
  species: AgentSpecies;
  /** Fase 5A: sub-raça civilizada (default 'human' quando species === 'human') */
  race?: CivilizedRace;
  /** v0.40.8: Habitante civilizado invocado em campo aberto (> 600 px de vilas) sem vila ainda */
  isUnsettled?: boolean;
  goblinRole?: GoblinRole;
  goblinCampId?: string | null;
  goblinRaidState?: 'idle' | 'raiding' | 'retreating';
  goblinRitualBuffUntilDay?: number;
  /** Desordem temporária (em segundos simulados) após morte de Hobgoblin Chefe de Guerra (não persistida) */
  goblinDisorderTimer?: number;
  /** v0.40.7: Verdadeiro quando o goblin ascendeu a hobgoblin ao equipar Arma Única/Relíquia (coexiste com o chefe do acampamento) */
  goblinRelicAscended?: boolean;
  /** v0.40.7: Cópias completas dos itens valiosos (Único/Relíquia/Raro-T3) equipados ou guardados por NPCs saqueadores */
  equippedValuableItems?: Partial<Record<'weapon' | 'armor' | 'shield', CraftedItem>>;
  storedValuableItems?: CraftedItem[];
  storedRelics?: SpecialItem[];
  banditCampId?: string | null;
  banditRole?: BanditRole;
  banditState?: BanditState;
  banditExtortCooldownUntilDay?: number;
  /** Fase 5A (transitório — nunca salvo): reunião breve de milícia no clan_banner (máx. 3.5s) */
  militiaRallyBannerId?: string;
  militiaRallyUntilSec?: number;
  /** Fase 5C (transitório — nunca salvo): missão diplomática breve de escaramuça ou reforço aliado */
  diplomaticMission?: {
    kind: 'war_raid' | 'ally_reinforce';
    targetVillageId: string;
    expiresSec: number;
    resolved?: boolean;
    initialCount?: number;
    arrived?: boolean;
    /** v0.37.0 (transitório): estátua rival alvo durante incursão em guerra */
    targetStatueId?: string;
  };
  /** v0.37.0 (transitório — nunca salvo): missão solo de duelo de vingança 1×1 */
  vendettaMission?: {
    kind: 'duel_challenge';
    targetAgentId: string;
    targetVillageId: string;
    clanRelationKey?: string;
    expiresSec: number;
    phase: 'traveling' | 'dueling';
    blessedByAspect?: LostGodAspect;
    blessedAgentId?: string;
    prophetInterceded?: boolean;
  };
  isProtagonist: boolean;
  lastDangerAlertDay?: number;

  /** Lista visível enxuta (teto de ~4 traços totais, sincronizada para compatibilidade) */
  traits: string[];
  personality: BasePersonality;
  /** v0.41.5: Personalidade tática esparsa (apenas goblin/bandit; omitida em humanos -> 0 bytes) */
  factionPersonality?: FactionPersonality;
  innateTraits: InnateTrait[];
  acquiredTraits: AcquiredTrait[];

  profession: Profession;
  mastery: MasteryLevel;
  masteryXp: number;
  /** v0.40.7: XP acumulado por profissão praticada (esparso — salva apenas chaves > 0) */
  professionMastery?: Partial<Record<Profession, number>>;
  careerHistory: Profession[];
  tasksCompleted: number;

  villageId: string;
  homeId: string | null;
  /** Verdadeiro quando o habitante entrou de fato em sua casa/abrigo para dormir à noite */
  isInsideHouse: boolean;
  age: number;
  lifeStage: LifeStage;
  maxAge: number;
  alive: boolean;
  deathYear?: number;

  /** Relações, família e clã */
  clanId: string | null;
  /** Fase 5B: cargo atual no Conselho da Vila (derivável de Village.council) */
  councilRole?: CouncilRole | null;
  parents: [string, string] | null;
  partnerId: string | null;
  childrenIds: string[];
  relationships: Record<string, RelationshipEntry>;
  fertilityCooldown: number;

  /** Pensamento vivo, fala contextual e Diário Vivo */
  thought: string;
  speech: AgentSpeech | null;
  speechCooldown: number;
  /** v0.29.0 (transitório — nunca salvo): resposta pendente de mini-diálogo A -> B */
  pendingReply?: AgentPendingReply | null;
  diary: DiaryEntry[];

  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  walkPhase: number;
  actionProgress: number;

  /** Ficha enxuta (v0.16.0): atributos 1-10, nível/XP e HP sincronizado com needs.health (%) */
  stats: AgentStats;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  combatCooldown?: number;
  /** Fase 5C (Traço Orc): true após acionar Vigor Implacável (fica a 1 HP 1× por descanso) */
  relentlessEnduranceUsed?: boolean;
  carryingMeat?: boolean;

  /** Economia global & equipamento individual (v0.17.0) */
  coins: number;
  carryingPelts: number;
  equipment?: AgentEquipment;
  /** v0.35.0 (opcional, retrocompatível): slots estilo D&D para mix-and-match visual e bônus de conjunto */
  equipmentSlots?: AgentEquipmentSlots;

  needs: AgentNeeds;
  action: AgentAction;
  actionLabel: string;
  heldItem: HeldItem;
  targetPos: Vec2 | null;
  targetId: string | null;
  carryingFood: number;
  carryingWood: number;
  actionTimer: number;
  healCooldown?: number;
  slowTimer?: number;
  lastBossSightingDay?: number;
  /** Bolsa individual, acampamento temporário e controle de emboscada noturna (v0.19.1) */
  bag?: AgentBag;
  activeCamp?: ActiveCampTent | null;
  lastAmbushDay?: number;
  shortRestTimer?: number;
  lastForgeDay?: number;
  /** Passo 5B: Estado Inconsciente (Kenshi), Death Saves (D&D 5e), Toughness, Guilda & Cativeiro */
  unconscious?: boolean;
  unconsciousTimer?: number;
  deathSaves?: DeathSavesState | null;
  downedByLabel?: string | null;
  /** v0.37.0 (transitório — nunca salvo): id do agente responsável pela queda para atribuir rixa de sangue */
  downedByAgentId?: string | null;
  /** v0.41.0 (persistido): último agente que causou dano real (creditar abates tardios de Nêmesis com causa legítima) */
  lastAttackerId?: string | null;
  /** v0.41.0 (esparso): contagem de aldeões abatidos por goblin/bandido antes da promoção a Nêmesis */
  nemesisKills?: number;
  /** v0.41.0 (esparso): guarda idempotente persistida de drop de saque na morte (substitui Set em RAM) */
  lootDroppedOnDeath?: boolean;
  /** v0.41.0 (esparso): perfil do Sistema Nêmesis (apenas para goblins/bandidos promovidos por feito real) */
  nemesis?: NemesisProfile | null;
  toughnessXp?: number;
  guildMember?: boolean;
  guildClass?: GuildClass;
  guildRank?: GuildRank;
  guildQuestsCompleted?: number;
  /** v0.37.1: Missões da Guilda fracassadas/abortadas */
  guildQuestsFailed?: number;
  partyId?: string | null;
  captiveInStructureId?: string | null;
  /** v0.25.3: Cooldown de habilidade ativa da Guilda e desvantagem temporária (0 bytes no save) */
  classSkillCooldown?: number;
  disadvantageTimer?: number;
  /** v0.37.1 (transitório — nunca salvo): cooldown de poção de cura em combate de superfície (12s) */
  potionCooldownSec?: number;
  /** v0.25.3 / v0.27.0a: Ganchos leves para Passo 6C (Dungeons Instanciadas) */
  inDungeonId?: string | null;
  dungeonFloor?: number;
  dungeonRetreatDebuffUntilDay?: number;
  defeatMarks?: number;
  /** Passo 6A.1: Memórias de Humor, Inspiração, Colapso Leve, Condições de Saúde & Cooldown Mágico */
  moodMemories?: MoodMemory[];
  moodScore?: number;
  lowMoodSustainedSec?: number;
  inspiration?: AgentInspiration | null;
  mentalBreak?: MentalBreakState | null;
  lastMentalBreakDay?: number;
  condition?: HealthCondition | null;
  magicHealCooldown?: number;
  carryingHerbs?: number;
  /** v0.29.2 (esparso): apelido orgânico, meta pessoal ativa e memórias de vínculo compactas (<= 4) */
  nickname?: string;
  lifeGoal?: LifeGoalState;
  bondMemories?: BondMemory[];
  thoughtCooldown: number;
  /** v0.36.10b: Vínculo sagrado do Primeiro Iluminado (Profeta do Deus Perdido) */
  prophet?: AgentProphetState;
  /** v0.40.1: Marca independente de que o agente já recebeu bônus permanente de atributos de Profeta */
  prophetStatsGranted?: boolean;

  appearance: AgentAppearance;
}

export type GuildClass =
  | 'Cavaleiro'
  | 'Arqueiro'
  | 'Mago'
  | 'Clérigo'
  | 'Paladino'
  | 'Ladrão';
export type GuildRank = 'Bronze' | 'Prata' | 'Ouro';

export type GuildQuestKind =
  | 'mining'
  | 'escort'
  | 'hunt'
  | 'clear_camp'
  | 'clear_dungeon'
  | 'rescue_captive';

export interface GuildQuest {
  id: string;
  kind: GuildQuestKind;
  title: string;
  dangerTier: 1 | 2 | 3 | 4;
  targetX: number;
  targetY: number;
  targetId?: string | null;
  targetChunk?: Vec2;
  targetMaterial?: BiomeMaterialId;
  rewardCoins: number;
  rewardXp: number;
  createdDay: number;
  expiresDay: number;
  status: 'open' | 'active' | 'completed' | 'expired';
  assignedPartyId?: string | null;
  source?: 'board' | 'macro' | 'auto' | 'player';
  fundedBy?: 'coins' | 'faith' | 'free';
  targetCampId?: string | null;
  targetDungeonId?: string | null;
  targetZoneId?: string | null;
  /** v0.40.4: ID específico do cativo vinculado a contratos rescue_captive (evita telepatia e confusão na jaula) */
  captiveAgentId?: string | null;
  /** Fase 5A: vila emissora do contrato */
  villageId?: string;
  /** v0.40.9: Rank visual/funcional da missão (S para chefes locais; sem criar escala paralela de patentes) */
  questRank?: 'C' | 'B' | 'A' | 'S';
  /** v0.40.9 / v0.41.2b: Tipo de entidade alvo para resolução canônica (prepara Nêmesis v0.41.0 e zonas dz_*) */
  targetEntityKind?: 'monster' | 'agent' | 'camp' | 'dungeon' | 'resource' | 'caravan' | 'zone';
  /** v0.40.9: Persistência real de dano causado ao alvo (elimina WeakMap em RAM) */
  hasDealtDamageToTarget?: boolean;
  /** v0.40.9: Contrato de mobilização global contra ameaça de Lich (fora da trava Rank S) */
  isGlobalCrisis?: boolean;
}

export type GuildPartyStatus =
  | 'idle'
  | 'gathering'
  | 'marching'
  | 'fighting'
  | 'retreating'
  | 'in_dungeon';

export type GuildPartyRank = 'Bronze' | 'Prata' | 'Ouro' | 'Lendário';

export interface GuildParty {
  id: string;
  name: string;
  villageId: string;
  fame: number;
  history: string[];
  leaderId: string;
  viceLeaderId: string | null;
  contractorIds: string[];
  activeQuestId: string | null;
  status: GuildPartyStatus;
  inDungeonId?: string | null;
  activeDungeonRunId?: string | null;
  deepestFloorReached?: number;
  deepestFloorByTheme?: Record<string, number>;
  questsCompleted?: number;
  questsFailed?: number;
  defeatMarks?: number;
  lastDefeatReason?: string;
}

export interface AdventurerParty {
  id: string;
  leaderId: string;
  memberIds: string[];
  questId: string | null;
  state: 'forming' | 'departing' | 'executing' | 'retreating' | 'returning';
  targetX: number;
  targetY: number;
  targetId?: string | null;
  startedDay: number;
  maxDays: number;
  carryingUnconsciousId?: string | null;
  retreatReason?: string;
  /** Fase 5A: vila de origem da party */
  villageId?: string;
}

export interface DeathSavesState {
  successes: number;
  failures: number;
  stable: boolean;
  rollTimer: number;
}

export type AnimalState = 'grazing' | 'wandering' | 'fleeing' | 'fighting' | 'dead';

export type AnimalSpecies =
  | 'deer'
  | 'rabbit'
  | 'boar'
  | 'bear'
  | 'goat'
  | 'elk'
  | 'duck'
  | 'pheasant';

export interface Animal {
  id: string;
  species: AnimalSpecies;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  walkPhase: number;
  state: AnimalState;
  stateTimer: number;
  targetPos: Vec2 | null;
  health: number;
  maxHealth: number;
  armorClass: number;
  combatCooldown?: number;
  aggroTargetId?: string | null;
  chargeTimer?: number;
  hitAnimTimer?: number;
  /** v0.41.3: Altura visual em voo (px) para aves híbridas (omitida no save quando 0) */
  altitude?: number;
  /** v0.41.3: Tempo restante de voo (s) para aves híbridas (omitido no save quando 0) */
  flightTimer?: number;
  /** v0.41.3: Âncora territorial opcional (urso natural) */
  homeX?: number;
  homeY?: number;
  /** v0.41.3: Marca invocação divina pela Gaveta WorldBox (isenta de restrições naturais) */
  isDivineSummon?: boolean;
  hasAntlers: boolean;
  scale: number;
  coatColor: string;
  fadeTimer: number;
}

export type MonsterTag =
  | 'undead'
  | 'poison'
  | 'fire'
  | 'ice'
  | 'beast'
  | 'construct'
  | 'flying'
  | 'ranged'
  | 'acid'
  | 'aquatic';

export type MonsterArchetype =
  | 'ranged_backline'
  | 'aoe_cleave'
  | 'poison_dot'
  | 'lifesteal'
  | 'summoner'
  | 'armor_shred'
  | 'explode_on_death'
  | 'pack';

export type MonsterSpecies =
  | 'slime'
  | 'wolf'
  | 'spider'
  | 'skeleton'
  | 'troll'
  | 'golem'
  | 'dragon'
  | 'zombie'
  | 'lich'
  | 'king_slime'
  | 'alpha_wolf'
  | 'spider_matriarch'
  | 'skeleton_knight'
  | 'slime_fire'
  | 'slime_ice'
  | 'slime_toxic'
  | 'ghoul'
  | 'ancient_troll'
  // v0.28.2 — Toca das Aranhas (8)
  | 'spiderling'
  | 'stirge'
  | 'strangler_fungus'
  | 'giant_wasp'
  | 'mimic'
  | 'ettercap'
  | 'ankheg'
  | 'drider'
  // v0.28.2 — Cripta Amaldiçoada (6)
  | 'shadow'
  | 'animated_armor'
  | 'flameskull'
  | 'wraith'
  | 'gargoyle'
  | 'mummy'
  // v0.28.2 — Caverna Vulcânica (7)
  | 'kobold'
  | 'magmin'
  | 'obsidian_gargoyle'
  | 'xorn'
  | 'hell_hound'
  | 'earth_elemental'
  | 'salamander'
  // v0.28.2 — Fosso Tóxico (7)
  | 'giant_leech'
  | 'mud_mephit'
  | 'bullywug'
  | 'lizardfolk'
  | 'gelatinous_cube'
  | 'shambling_mound'
  | 'green_hag';

export type MonsterState =
  | 'idle'
  | 'patrolling'
  | 'chasing'
  | 'fighting'
  | 'fleeing'
  | 'feeding'
  | 'dead';

export interface Monster {
  id: string;
  species: MonsterSpecies;
  name: string;
  isBoss: boolean;
  dangerTier: 1 | 2 | 3 | 4;
  dungeonId: string | null;
  homeX: number;
  homeY: number;
  leashRadius: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  walkPhase: number;
  state: MonsterState;
  stateTimer: number;
  targetPos: Vec2 | null;
  aggroTargetId: string | null;
  stats: AgentStats;
  hp: number;
  maxHp: number;
  armorClass: number;
  attackBonus: number;
  damageDie: number;
  damageBonus: number;
  attackCooldownMax: number;
  combatCooldown: number;
  attackAnimTimer: number;
  hitAnimTimer: number;
  attackCount: number;
  regenTimer: number;
  fireSuppressedTimer: number;
  fadeTimer: number;
  /** Passo 6A.1: Alimentação de carnívoros em corpos frescos */
  feedingCorpseId?: string | null;
  feedingTimer?: number;
  /** Identificador do Lich/criador quando este monstro foi invocado em evento */
  summonedById?: string | null;
  /** Verdadeiro quando a criatura foi invocada via Gaveta Divina */
  isDivineSummon?: boolean;
  /** Permite atravessar livremente os limites do Chunk Central (1,1) (invocações divinas e Lich em marcha) */
  canEnterCentralChunk?: boolean;
  /** v0.25.2b: Fome (0–100) exclusiva para espécies predadoras carnívoras */
  hunger?: number;
  /** v0.25.3: Penalidade temporária de desvantagem aplicada por habilidade de classe */
  disadvantageTimer?: number;
  /** v0.28.2: Indica guarda de entrada de portal infinito (não marca o portal como limpo ao morrer) */
  isPortalGuard?: boolean;
  /** v0.40.7: Identificador da vila dona do Campo de Slimes dedicado (orçamento separado de roaming) */
  slimeFieldVillageId?: string;
  /** v0.40.9: Vila alvo para marcha de lacaios de Lich */
  targetVillageId?: string | null;
  /** v0.40.9: Ciclo de vida independente por Lich (independente de activeBossThreat) */
  lichSpawnedDay?: number;
  lichLastWaveDay?: number;
  lichNextSpecies?: 'skeleton' | 'zombie';
  lichVillageCursor?: number;
  /** v0.40.9: Vínculo estrutural de escolta para lobos do Lobo Alfa (separado de summonedById) */
  escortLeaderId?: string | null;
  /** v0.40.9: Trava da rolagem única de moral após morte do Lobo Alfa */
  moraleCheckedLeaderId?: string | null;
  /** v0.40.9: Temporizador de fuga por quebra de moral (~9s) sem corromper homeX/Y */
  moraleFleeTimer?: number;
  /** v0.40.9: Cooldown e duração do Uivo Feroz do Lobo Alfa / buff de escolta */
  howlCooldown?: number;
  howlActiveTimer?: number;
}

export interface SlimeFieldState {
  villageId: string;
  chunkCol: number;
  chunkRow: number;
  centerX: number;
  centerY: number;
  kills: number;
  lastRefillDay?: number;
}

export type DungeonKind = 'cave' | 'ruins';
export type DungeonState = 'active' | 'cleared' | 'dormant';

export interface DungeonChest {
  x: number;
  y: number;
  opened: boolean;
  coins: number;
  specialItem: SpecialItem | null;
}

export type DungeonTheme =
  | 'spider_den'
  | 'cursed_crypt'
  | 'volcanic_cavern'
  | 'toxic_pit';

export type DungeonRunPhase = 'entering' | 'combat' | 'rest_choice' | 'extracting';

export type DungeonRoomKind =
  | 'combat'
  | 'altar'
  | 'chest'
  | 'fountain'
  | 'trap'
  | 'elite'
  | 'boss'
  | 'rest';

export interface DungeonRoomMonster {
  id: string;
  species: MonsterSpecies;
  hp: number;
  maxHp: number;
  ac: number;
  attackBonus?: number;
  damageDie?: number;
  damageBonus?: number;
  isElite?: boolean;
  isBoss?: boolean;
  enraged?: boolean;
  /** v0.28.2: Metadados transitórios de combate (não persistidos se padrão) */
  tags?: MonsterTag[];
  archetype?: MonsterArchetype;
  hitCount?: number;
  attackCooldown?: number;
  hasSummoned?: boolean;
  isSummonedMinion?: boolean;
  isMimicAmbush?: boolean;
  /** Temporizadores transitórios de feedback visual no DungeonWatchModal */
  attackFlashTimer?: number;
  hitFlashTimer?: number;
  /** v0.40.4: Timer transitório de desvantagem aplicada por Golpe de Escudo na masmorra (0 bytes no save) */
  disadvantageTimer?: number;
}

export interface DungeonRunBlockLoot {
  coins: number;
  materials: Partial<Record<BiomeMaterialId, number>>;
  rarityBoost: number;
}

export interface DungeonRunSecuredLoot {
  coins: number;
  materials: Partial<Record<BiomeMaterialId, number>>;
  items: SpecialItem[];
}

export interface DungeonRunDivineModifiers {
  valorUntilSec?: number;
  curseUntilSec?: number;
  guardianFury?: boolean;
  safeRefuge?: boolean;
}

export interface ActiveDungeonRun {
  id: string;
  dungeonId: string;
  theme: DungeonTheme;
  villageId: string;
  guildPartyId: string | null;
  memberIds: string[];
  floor: number;
  startFloor: number;
  roomIndex: number;
  totalRooms: number;
  seed: number;
  phase: DungeonRunPhase;
  phaseTimerSec: number;
  startedDay: number;
  blockLoot: DungeonRunBlockLoot;
  securedLoot: DungeonRunSecuredLoot;
  divineModifiers?: DungeonRunDivineModifiers;
  roomMonsters?: DungeonRoomMonster[];
  /** Metadados transitórios da sala atual (não persistir posições no saveManager) */
  roomKind?: DungeonRoomKind;
  roomEventResolved?: boolean;
  roomPositions?: Record<string, Vec2>;
  /** v0.36.11: contagem leve de baixas acumuladas na run para resumo de extração/wipe */
  casualtyCount?: number;
}

export interface DungeonSite {
  id: string;
  kind: DungeonKind;
  name: string;
  biomeTheme: ChunkBiomeRegion['theme'];
  chunkCol: number;
  chunkRow: number;
  dangerTier: 1 | 2 | 3 | 4;
  isBossLair: boolean;
  guardianSpecies: MonsterSpecies;
  guardianCount: number;
  x: number;
  y: number;
  state: DungeonState;
  clearedDay: number | null;
  respawnAfterDays: number;
  chest: DungeonChest;
  /** v0.27.0a: Portais temáticos infinitos (Passo 6C) */
  theme?: DungeonTheme;
  isInfinitePortal?: boolean;
  activeRunId?: string | null;
  /** v0.36.13: Maior andar visitado nesta masmorra (independente do marco de atalho 5/10/15) */
  deepestReachedFloor?: number;
}

export type ResourceKind =
  | 'tree'
  | 'berry_bush'
  | 'fruit_tree'
  | 'ore_vein_iron'
  | 'ore_vein_arcane'
  | 'herb_patch_wild';
export type TreeStage = 'adult' | 'falling' | 'stump' | 'sapling';

export interface ResourceNode {
  id: string;
  kind: ResourceKind;
  variant:
    | 'oak'
    | 'pine'
    | 'birch'
    | 'swamp'
    | 'amber'
    | 'ash'
    | 'berry'
    | 'fruit'
    | 'iron'
    | 'arcane'
    | 'herb';
  x: number;
  y: number;
  scale: number;
  /** Espelhamento horizontal por Seed para variar silhuetas naturais */
  flipX: 1 | -1;
  amount: number;
  maxAmount: number;
  regenTimer: number;
  /** Dia do mundo em que um veio exaurido voltará a ficar disponível (12–18 dias) */
  depletedUntilDay?: number;
  /** Dia em que um veio temporário de meteoro desaparece */
  expiresDay?: number;
  isTemporaryMeteor?: boolean;
  swayOffset: number;
  hitFlash: number;
  /** Estágio vivo da árvore: adulta -> tombando -> toco -> muda/broto crescendo */
  treeStage: TreeStage;
  /** 0..1 progresso da queda lateral quando cortada */
  fallProgress: number;
  fallDirection: 1 | -1;
  /** 0..1 escala de crescimento da muda até voltar a ser adulta */
  growthProgress: number;
  /** Temporizador curto de tremor horizontal a cada golpe de machado ou colheita */
  shakeTimer: number;
}

export type CropStage = 'empty' | 'planted' | 'growing' | 'ripe';

export interface FarmPlot {
  id: string;
  villageId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  stage: CropStage;
  /** 0..100 progresso de crescimento até colheita */
  growth: number;
  /** 0..100 nível de irrigação/cuidado */
  tended: number;
  cropKind: 'wheat' | 'greens' | 'roots';
}

export type StructureKind =
  | 'campfire'
  | 'house'
  | 'water_well'
  | 'market_stall'
  | 'blacksmith_forge'
  | 'adventurer_guild'
  | 'herbalist_hut'
  | 'watchtower_wood'
  | 'outpost_shelter'
  | 'memorial_gravestone'
  | 'memorial_family_tomb'
  | 'clan_banner'
  | 'goblin_tent'
  | 'goblin_banner'
  | 'goblin_totem'
  | 'goblin_cage'
  | 'bandit_tent'
  | 'faith_shrine';
export type HouseLevel = 1 | 2 | 3;

export interface MemorialEntry {
  name: string;
  age: number;
  deathYear: number;
  cause: string;
  /** Líderes históricos de clã ou protagonistas nunca são podados do jazigo */
  protected?: boolean;
}

export interface MarketGearInventory {
  stoneWeapons: number;
  ironWeapons: number;
  woodArmor: number;
  stoneArmor: number;
  ironArmor: number;
  shields: number;
}

export interface Structure {
  id: string;
  kind: StructureKind;
  name: string;
  villageId: string;
  x: number;
  y: number;
  /** 0..100; 100 significa concluída */
  buildProgress: number;
  complete: boolean;
  /** Nível atual da estrutura (1 = Abrigo/Forja/Guilda Lv.1, 2 = Casa de Madeira/Forja/Guilda Lv.2, 3 = Casa de Pedra) */
  level: HouseLevel;
  /** Nível alvo quando em construção ou reforma */
  targetLevel: HouseLevel;
  /** Verdadeiro durante reforma in-place (ex.: Casa Lv.1→2→3, Forja Lv.1→2, Guilda Lv.1→2) */
  upgrading: boolean;
  capacity: number;
  roofColor: string;
  woodTone: string;
  variant: number;
  /** Estoque e caixa rotativo quando `kind === 'market_stall'` */
  stallCoins?: number;
  stallFood?: number;
  stallPelts?: number;
  stallGearStock?: number;
  stallGearInventory?: MarketGearInventory;
  stallTents?: number;
  stallSpecialItem?: SpecialItem | null;
  /** Vitrine unificada de itens forjados com raridade/autoria na Barraca */
  stallCraftedItems?: CraftedItem[];
  /** Controle interno da Forja */
  forgeWorkProgress?: number;
  lastForgeCycleDay?: number;
  /** Cofre e mural da Guilda dos Aventureiros */
  guildVault?: CraftedItem[];
  guildVaultRelics?: SpecialItem[];
  lastQuestRefreshDay?: number;
  /** Cativeiro Goblin (`goblin_cage`) */
  captiveAgentId?: string | null;
  captiveSinceDay?: number | null;
  /** Botica (`herbalist_hut`): estoque de ervas, unguentos/antídotos e poções portáteis */
  herbStock?: number;
  medicineStock?: number;
  potionStock?: number;
  /** Passo 6A.2: Torre de Vigia (`watchtower_wood`) e Memorial (`memorial_gravestone` / `memorial_family_tomb`) */
  assignedWatcherId?: string | null;
  memorialNames?: string[];
  memorialClanId?: string | null;
  memorialEntries?: MemorialEntry[];
  /** v0.29.2 (esparso): 0–2 flores deixadas em visitas ao túmulo/memorial */
  flowersCount?: number;
  /** Fase 5A: ID do clã dono do estandarte (`clan_banner`), separado de `structure.villageId` */
  clanId?: string;
  /** Fase 5A (Manor Lords): quintal produtivo doméstico em casas Lv.2 / Lv.3 */
  backyardKind?: BackyardKind;
  /** Fase 8A / Cut 1: aspecto sagrado exibido no Santuário da Fé (`faith_shrine`) */
  shrineAspect?: LostGodAspect;
}

export interface LootPouch {
  id: string;
  x: number;
  y: number;
  coins: number;
  dungeonLoot: number;
  materials?: Partial<Record<BiomeMaterialId, number>>;
  craftedItem?: CraftedItem | null;
  specialItem?: SpecialItem | null;
  rarity: ItemRarity;
  isHighRarity: boolean;
  /** Saquinhos contendo item Único (ex.: Lâmina Solar) nunca expiram no mapa */
  neverExpires?: boolean;
  /** Saquinho contém Mapa Rasgado (~15% drop de bandidos) que revela parte da névoa */
  tornMap?: boolean;
  sourceName?: string;
  createdDay: number;
  expiresDay: number;
  claimed: boolean;
}

export type CouncilRole = 'chief' | 'marshal' | 'treasurer';
export type CouncilRulingFocus = 'expansion' | 'defense' | 'trade' | 'balanced';

export interface CouncilFaithDispute {
  day: number;
  aspect: LostGodAspect;
  prophetName: string;
  requestedFocus: CouncilRulingFocus;
  councilFocusBefore: CouncilRulingFocus;
  councilFocusAfter: CouncilRulingFocus;
  outcome: 'yielded' | 'resisted';
  reason: string;
}

export interface VillageCouncilState {
  chiefAgentId: string | null;
  marshalAgentId: string | null;
  treasurerAgentId: string | null;
  chiefClanId: string | null;
  nextElectionYear: number;
  rulingFocus: CouncilRulingFocus;
  /** v0.38.0: Tensão acumulada entre Profeta e Conselho (0..3) */
  faithTension?: number;
  /** v0.38.0: Último dia em que houve choque doutrinário nesta vila */
  lastFaithClashDay?: number;
  /** v0.38.0: Detalhe compacto do último choque Profeta × Conselho */
  lastFaithDispute?: CouncilFaithDispute;
}

export interface Village {
  id: string;
  name: string;
  centerX: number;
  centerY: number;
  food: number;
  wood: number;
  pelts?: number;
  materials?: Partial<Record<BiomeMaterialId, number>>;
  nextHouseNumber: number;
  /** Fase 5A: identidade multi-vila e Influência Territorial 3×3 */
  race?: CivilizedRace;
  settlementOrigin?: 'founding' | 'split' | 'racial';
  parentVillageId?: string | null;
  foundedYear?: number;
  foundedDay?: number;
  influence?: number;
  claimedChunks?: string[];
  /** Fase 5B: Conselho da Vila autônomo (Chefe, Marechal e Tesoureiro) */
  council?: VillageCouncilState;
  /** v0.31.4: Cooldowns por vila (retrocompatível) */
  lastRebellionDay?: number;
  lastSalvationImmigrationDay?: number;
  /** v0.36.10b: Vertentes do Deus Perdido já descobertas por esta vila */
  discoveredStatues?: LostGodAspect[];
  /** v0.38.0: Fé primária ancorada da vila (1ª estátua descoberta ou Profeta vivo) */
  primaryFaith?: LostGodAspect;
  /** v0.36.11: Diário do Reino (teto 16 marcos, preservando [0] de fundação, <= 120 chars/linha) */
  history?: string[];
}

export type DiplomaticState = 'neutral' | 'trade_pact' | 'defensive_alliance' | 'war';

export type HolyWarReason = 'desecration' | 'sacred_land' | 'zeal' | 'divine_decree';

export interface DiplomaticRelation {
  villageAId: string;
  villageBId: string;
  state: DiplomaticState;
  trust: number;
  warExhaustion: number;
  truceUntilDay: number;
  lastStateChangeDay: number;
  lastSkirmishDay: number;
  lastCaravanDay?: number;
  lastCaravanFromVillageId?: string;
  /** v0.39.0: Escalada orgânica de guerra para Guerra Santa */
  holyWar?: boolean;
  holyWarInitiatorId?: string;
  holyWarReason?: HolyWarReason;
  /** v0.39.0: Cooldown anti-spam/anti-retroativo de incidentes sagrados */
  lastSacredIncidentDay?: number;
  /** v0.39.0: Duto compartilhado de pressão sagrada pendente ao Conselho (reutilizável na v0.40.0) */
  pendingSacredCouncilReview?: boolean;
  pendingSacredVillageId?: string;
  pendingSacredReason?: HolyWarReason;
}

export interface InterVillageCaravan {
  id: string;
  fromVillageId: string;
  toVillageId: string;
  x: number;
  y: number;
  progress: number;
  cargoKind: 'wood' | 'stone' | 'iron' | 'herbs' | 'food';
  returning?: boolean;
  startedDay: number;
}

export type DiscoveryKey = 'fire' | 'tools' | 'shelter' | 'agriculture';

export interface DiscoveryState {
  fire: boolean;
  tools: boolean;
  shelter: boolean;
  agriculture: boolean;
  fireProgress: number;
  toolsProgress: number;
  shelterProgress: number;
  agricultureProgress: number;
}

export type WorldEventType =
  | 'settlement'
  | 'discovery'
  | 'construction'
  | 'hunt'
  | 'harvest'
  | 'trade'
  | 'season'
  | 'birth'
  | 'death'
  | 'social'
  | 'clan'
  | 'divine'
  | 'monster'
  | 'dungeon'
  | 'raid'
  | 'weather'
  | 'guild';

export interface GoblinCamp {
  id: string;
  name: string;
  chunkCol: number;
  chunkRow: number;
  biomeTheme: ChunkBiomeRegion['theme'];
  centerX: number;
  centerY: number;
  bannerId: string | null;
  food: number;
  wood: number;
  plunder: number;
  foundedDay: number;
  nextTentNumber: number;
  state: 'active' | 'destroyed';
  destroyedDay: number | null;
  respawnAfterDays: number;
  lastRaidDay: number;
  lastSpawnDay: number;
  /** Dia total em que o último Hobgoblin deste acampamento morreu (retrocompatibilidade de saves antigos). */
  lastHobgoblinDeathDay?: number | null;
  /** Instante contínuo em dias (`totalDays + dayProgress`) da morte do último Hobgoblin (espera exata de 3.0 dias). */
  lastHobgoblinDeathTime?: number | null;
  /** v0.40.8: Acampamento âncora mínimo criado por invocação divina de 1 goblin (sem extras) */
  isDivineAnchor?: boolean;
  /** v0.41.4: Último dia em que houve canibalismo de desespero (cooldown 4d + bloqueio de recrutamento 6d; omitido quando ausente) */
  lastCannibalismDay?: number;
  /** v0.41.5: Rival interno do acampamento (hierarquia Shadow of Mordor; omitido quando ausente) */
  rivalAgentId?: string | null;
  /** v0.41.5: Último dia de disputa interna entre Chefe e Rival (cooldown 6–8d; omitido quando ausente) */
  lastInternalDisputeDay?: number;
}

export interface GoblinRaidState {
  id: string;
  campId: string;
  targetVillageId: string;
  phase: 'marching' | 'skirmishing' | 'retreating';
  raiderIds: string[];
  initialRaiderCount: number;
  startedDay: number;
  lootStolen: number;
  alertedVillage: boolean;
}

export interface BanditCamp {
  id: string;
  name: string;
  chunkCol: number;
  chunkRow: number;
  biomeTheme: ChunkBiomeRegion['theme'];
  centerX: number;
  centerY: number;
  tentIds: string[];
  plunder: number;
  foundedDay: number;
  state: 'active' | 'destroyed';
  destroyedDay: number | null;
  respawnAfterDays: number;
  lastPatrolDay: number;
  lastExtortDay: number;
  initialBandSize: number;
  /** IDs de bandidos já processados como derrotados (evita drop duplo após save/reload). */
  defeatedBanditIds?: string[];
  /** v0.31.4: Sobrevivência nômade e migração de acampamento */
  food?: number;
  lastMigrationDay?: number;
  anchorChunkKey?: string;
  /** v0.40.8: Acampamento âncora mínimo criado por invocação divina de 1 bandido (não dissolve com 1 vivo) */
  isDivineAnchor?: boolean;
  /** v0.41.0: Dia da morte do último Capitão Bandido (cooldown de 2 dias para sucessão) */
  lastLeaderDeathDay?: number | null;
  /** v0.41.5: Rival interno do bando (hierarquia Shadow of Mordor; omitido quando ausente) */
  rivalAgentId?: string | null;
  /** v0.41.5: Último dia de disputa interna entre Chefe e Rival (cooldown 6–8d; omitido quando ausente) */
  lastInternalDisputeDay?: number;
}

export type FactionPersonality = 'cowardly' | 'ambitious' | 'bloodthirsty' | 'cunning';

export type NemesisStrengthId =
  | 'bloodthirsty'
  | 'iron_skin'
  | 'ambusher'
  | 'war_cry'
  | 'fleet_footed'
  | 'relic_hunter';

export type NemesisWeaknessId =
  | 'weak_to_ranged'
  | 'weak_to_magic'
  | 'exposed_flank'
  | 'cowardly_alone'
  | 'brittle_guard'
  | 'reckless';

export type NemesisMountKind = 'warg' | 'warhorse';

export interface NemesisDeed {
  day: number;
  text: string;
}

export interface NemesisProfile {
  /** 1 = Notório, 2 = Temido, 3 = Flagelo */
  rank: 1 | 2 | 3;
  epithet: string;
  strength: NemesisStrengthId;
  weakness: NemesisWeaknessId;
  promotedDay: number;
  notoriety: number;
  killsCount: number;
  guildEncountersSurvived: number;
  /** Trava persistida: Cheated Death pode disparar no máximo 1 vez na vida */
  cheatedDeathUsed: boolean;
  /** Ativado quando o vilão reaparece após enganar a morte */
  scarred?: boolean;
  /** Enquanto totalDays < hiddenUntilDay, vilão fica em ocultação global pós-Cheated Death */
  hiddenUntilDay?: number | null;
  /** Sobrevivente solitário sem acampamento ativo */
  fugitive?: boolean;
  /** Cooldown de 4 dias para duelos 1v1 de liderança */
  lastChallengeDay?: number | null;
  /** Último nome de bando conhecido (preservado para UI mesmo após dissolução/morte) */
  lastCampName?: string;
  /** Dia da morte definitiva (mantido 12 dias em "Mortos recentes") */
  deathDay?: number | null;
  /** Trava persistida de idempotência: recompensas de abate real disparam no máximo 1 vez */
  rewardGranted?: boolean;
  /** Montaria Nêmesis opcional e esparsa (omitida quando desmontado; goblin='warg', bandit='warhorse') */
  mountKind?: NemesisMountKind;
  /** Histórico compacto (máx. 5 feitos) */
  deeds: NemesisDeed[];
}

export interface WorldEventTarget {
  agentId?: string;
  structureId?: string;
  monsterId?: string;
  dungeonId?: string;
  x: number;
  y: number;
}

export interface WorldEvent {
  id: string;
  day: number;
  year: number;
  season: Season;
  type: WorldEventType;
  message: string;
  target?: WorldEventTarget;
  crest?: ClanCrest;
  isMilestone?: boolean;
}

export interface RiverPoint {
  x: number;
  y: number;
  width: number;
}

export interface WaterLake {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rotation: number;
}

export interface CoastHarmonic {
  freq: number;
  amp: number;
  phase: number;
}

export interface HillOutcrop {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rotation: number;
  rockCount: number;
  hillKind?: 'grass' | 'large' | 'rocky';
}

export interface MountainPeak {
  x: number;
  y: number;
  width: number;
  height: number;
  layer: 0 | 1;
  snowCap: number;
}

export interface DecorProp {
  x: number;
  y: number;
  kind:
    | 'flower'
    | 'rock'
    | 'tuft'
    | 'reed'
    | 'mushroom'
    | 'lily'
    | 'coastal_rock'
    | 'frost_shrub'
    | 'swamp_reeds'
    | 'swamp_mushrooms'
    | 'ruins_pillar'
    | 'swamp_mud'
    | 'ruins_flagstone'
    | 'alpine_boulder'
    | 'wildflower_patch'
    | 'fallen_log_moss'
    | 'ancient_waystone'
    | 'broken_statue'
    | 'bone_pile_camp';
  color: string;
  scale: number;
  flipX?: 1 | -1;
}

export interface Bridge {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Ângulo em radianos do eixo de travessia perpendicular ao rio (0 = travessia Leste-Oeste) */
  angle?: number;
  /** false quando o mapa não possui rio central (ex.: Bacia de Lagos) */
  enabled?: boolean;
}

export interface WorldTime {
  totalDays: number;
  dayOfSeason: number;
  seasonIndex: number;
  season: Season;
  year: number;
  /** 0..1 progresso contínuo dentro do dia (0 = meia-noite, 0.25 = 06h, 0.5 = meio-dia, 0.75 = 18h) */
  dayProgress: number;
  dayPhase: DayPhase;
}

export type MapSizePreset = '3x3' | '5x5' | '7x7';
export type StartingMode = 'single_village' | 'four_kingdoms' | 'genesis';

export const CHUNK_WIDTH = 2400;
export const CHUNK_HEIGHT = 1600;
export const CHUNK_GRID_COLS = 3;
export const CHUNK_GRID_ROWS = 3;
export const WORLD_WIDTH_TOTAL = CHUNK_WIDTH * CHUNK_GRID_COLS; // 7200
export const WORLD_HEIGHT_TOTAL = CHUNK_HEIGHT * CHUNK_GRID_ROWS; // 4800

export const FOG_CELL_SIZE = 120;
export const FOG_GRID_COLS = WORLD_WIDTH_TOTAL / FOG_CELL_SIZE; // 60
export const FOG_GRID_ROWS = WORLD_HEIGHT_TOTAL / FOG_CELL_SIZE; // 40

export interface FogOfWarState {
  cols: number;
  rows: number;
  cellSize: number;
  /** String em Base64 contendo os bytes da máscara de bits (1 = revelado, 0 = névoa) */
  exploredData: string;
}

export const TRAIL_CELL_SIZE = 80;
export const TRAIL_GRID_COLS = WORLD_WIDTH_TOTAL / TRAIL_CELL_SIZE; // 90
export const TRAIL_GRID_ROWS = WORLD_HEIGHT_TOTAL / TRAIL_CELL_SIZE; // 60

export interface OrganicTrailsState {
  cols: number;
  rows: number;
  cellSize: number;
  /** String em Base64 (2 bits por célula = níveis 0..3; 90x60 = 1350 bytes ~ 1.8 KB) */
  data: string;
}

export type MapGridSource = Pick<WorldMapData, 'width' | 'height'> & {
  chunks?: ReadonlyArray<{ col: number; row: number }>;
};

export interface MapGridDims {
  cols: number;
  rows: number;
  totalChunks: number;
}

/**
 * Deriva dinamicamente as dimensões em chunks (`3×3`, `5×5` ou `7×7`) usando `map.width`, `map.height`
 * e `map.chunks` como fonte da verdade, mantendo `3×3` como fallback retrógrado seguro.
 */
export function getMapGridDims(map?: MapGridSource | null): MapGridDims {
  if (map) {
    if (
      typeof map.width === 'number' &&
      Number.isFinite(map.width) &&
      map.width >= CHUNK_WIDTH &&
      typeof map.height === 'number' &&
      Number.isFinite(map.height) &&
      map.height >= CHUNK_HEIGHT
    ) {
      const cols = Math.max(1, Math.round(map.width / CHUNK_WIDTH));
      const rows = Math.max(1, Math.round(map.height / CHUNK_HEIGHT));
      return { cols, rows, totalChunks: cols * rows };
    }
    if (Array.isArray(map.chunks) && map.chunks.length > 0) {
      let maxCol = 0;
      let maxRow = 0;
      for (let i = 0; i < map.chunks.length; i++) {
        if (map.chunks[i].col > maxCol) maxCol = map.chunks[i].col;
        if (map.chunks[i].row > maxRow) maxRow = map.chunks[i].row;
      }
      const cols = maxCol + 1;
      const rows = maxRow + 1;
      return { cols, rows, totalChunks: cols * rows };
    }
  }
  return {
    cols: CHUNK_GRID_COLS,
    rows: CHUNK_GRID_ROWS,
    totalChunks: CHUNK_GRID_COLS * CHUNK_GRID_ROWS,
  };
}

/**
 * Retorna `{ col, row }` do chunk central do mapa (`1,1` no `3×3`; `2,2` no `5×5`; `3,3` no `7×7`).
 */
export function getCenterChunk(map?: MapGridSource | null): { col: number; row: number } {
  const { cols, rows } = getMapGridDims(map);
  return {
    col: Math.floor(cols / 2),
    row: Math.floor(rows / 2),
  };
}

/**
 * Verifica se `(x, y)` pertence ao chunk central dinâmico do mapa (com margem opcional).
 */
export function isPointInCenterChunk(
  map: MapGridSource | null | undefined,
  x: number,
  y: number,
  margin = 0
): boolean {
  const center = getCenterChunk(map);
  const minX = center.col * CHUNK_WIDTH - margin;
  const maxX = (center.col + 1) * CHUNK_WIDTH + margin;
  const minY = center.row * CHUNK_HEIGHT - margin;
  const maxY = (center.row + 1) * CHUNK_HEIGHT + margin;
  return x >= minX && x <= maxX && y >= minY && y <= maxY;
}

/**
 * Converte coordenadas globais `(x, y)` na chave `"col,row"` respeitando a grade dinâmica do mapa.
 */
export function getChunkKeyFromPoint(
  map: MapGridSource | null | undefined,
  x: number,
  y: number
): string {
  const { cols, rows } = getMapGridDims(map);
  const col = Math.max(0, Math.min(cols - 1, Math.floor(x / CHUNK_WIDTH)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor(y / CHUNK_HEIGHT)));
  return `${col},${row}`;
}

/**
 * Dimensões dinâmicas da grade de Névoa de Guerra (`60×40` no `3×3`; `100×67` no `5×5`; `140×94` no `7×7`).
 */
export function getFogGridDims(map?: MapGridSource | null): {
  cols: number;
  rows: number;
  cellSize: number;
} {
  const width = map?.width && map.width >= CHUNK_WIDTH ? map.width : WORLD_WIDTH_TOTAL;
  const height = map?.height && map.height >= CHUNK_HEIGHT ? map.height : WORLD_HEIGHT_TOTAL;
  return {
    cols: Math.ceil(width / FOG_CELL_SIZE),
    rows: Math.ceil(height / FOG_CELL_SIZE),
    cellSize: FOG_CELL_SIZE,
  };
}

/**
 * Dimensões dinâmicas da grade de Trilhas Orgânicas (`90×60` no `3×3`; `150×100` no `5×5`; `210×140` no `7×7`).
 */
export function getTrailGridDims(map?: MapGridSource | null): {
  cols: number;
  rows: number;
  cellSize: number;
} {
  const width = map?.width && map.width >= CHUNK_WIDTH ? map.width : WORLD_WIDTH_TOTAL;
  const height = map?.height && map.height >= CHUNK_HEIGHT ? map.height : WORLD_HEIGHT_TOTAL;
  return {
    cols: Math.ceil(width / TRAIL_CELL_SIZE),
    rows: Math.ceil(height / TRAIL_CELL_SIZE),
    cellSize: TRAIL_CELL_SIZE,
  };
}

export interface ActiveFestivalState {
  season: Season;
  remainingSec: number;
  startedDay: number;
}

export type WorldEventPt2Kind =
  | 'bountiful_season'
  | 'crop_blight'
  | 'winter_fever_outbreak'
  | 'blood_moon';

export interface ActiveWorldEventState {
  kind: WorldEventPt2Kind;
  expiresDay: number;
}

export type MerchantCaravanPhase = 'arriving' | 'parked' | 'departing';

export interface MerchantCaravanState {
  id: string;
  merchantName: string;
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  facing: 1 | -1;
  phase: MerchantCaravanPhase;
  arrivedDay: number;
  departDay: number;
  coins: number;
  /** Multiplicador de ágio padrão (+20% = 1.2; reduzido para 1.0 sob escolta no 6B.2) */
  markupMultiplier: number;
  craftedStock: CraftedItem[];
  materialsOffer: Partial<Record<BiomeMaterialId, number>>;
  medicineOffer: number;
  /** v0.37.1: Poções de cura portáteis ofertadas pela Caravana (2–3 por parada, preço acima da Botica) */
  potionOffer?: number;
  /** Quantidade de Mapas da Névoa disponíveis (25 moedas base; revelam 1 setor periférico) */
  fogMapOffer: number;
  specialItem?: SpecialItem | null;
  lastTradeDay?: number;
  roadIndex?: number;
  roadDirection?: 1 | -1;
  travelerAlive?: boolean;
  travelerHp?: number;
  travelerMaxHp?: number;
  travelerFacing?: 1 | -1;
  travelerCombatCooldown?: number;
  travelerWalkPhase?: number;
  ambushedDay?: number;
  ambushActive?: boolean;
  escortPartyId?: string | null;
  /** v0.36.9: circuito multi-vila (<= 4 vilas por tour) */
  targetVillageId?: string;
  routeVillageIds?: string[];
  routeIndex?: number;
  fogMapsOfferedThisTour?: number;
}

export interface ChunkBiomeRegion {
  col: number;
  row: number;
  name: string;
  theme:
    | 'settled_valley'
    | 'northern_mountains'
    | 'pine_highlands'
    | 'whispering_woods'
    | 'beast_plains'
    | 'sunken_marshes'
    | 'rocky_ridges'
    | 'south_coast'
    | 'ancient_wilds';
}

export interface WorldMapData {
  width: number;
  height: number;
  archetype: MapArchetype;
  archetypeLabel: string;
  river: RiverPoint[];
  riverOrientation?: RiverOrientation;
  riverSide?: 'left' | 'right' | 'north' | 'south';
  lakes: WaterLake[];
  hills: HillOutcrop[];
  bridge: Bridge;
  mountains: MountainPeak[];
  decor: DecorProp[];
  meadowPatches: { x: number; y: number; rx: number; ry: number; tone: string }[];
  islandCenter?: Vec2;
  islandRadii?: { rx: number; ry: number };
  coastHarmonics?: CoastHarmonic[];
  chunks?: ChunkBiomeRegion[];
  /** v0.25.3: Estrada comercial segura de 10–14 waypoints em terra seca */
  tradeRoad?: Vec2[];
}

export type SoundCueType =
  | 'chop'
  | 'forage'
  | 'hunt'
  | 'build'
  | 'discovery'
  | 'step'
  | 'heal'
  | 'splash'
  | 'storm';

export interface VoiceCue {
  agentId: string;
  lifeStage: LifeStage;
  x: number;
  y: number;
}

export interface VisualEffectCue {
  kind:
    | 'chop_chips'
    | 'tree_fall'
    | 'forage_leaves'
    | 'build_dust'
    | 'heal_sparkle'
    | 'water_ripple'
    | 'love_heart'
    | 'mastery_glow'
    | 'divine_blessing'
    | 'storm_bolt'
    | 'arrow_shot'
    | 'fire_breath'
    | 'magic_bolt';
  x: number;
  y: number;
  toX?: number;
  toY?: number;
  color?: string;
  direction?: 1 | -1;
}

export type CombatOutcomeKind = 'hit' | 'crit' | 'dodge' | 'block' | 'miss' | 'heal';

export interface CombatTextCue {
  id: number;
  x: number;
  y: number;
  text: string;
  outcome: CombatOutcomeKind;
  targetAgentId?: string;
}

export type SurfaceCombatVfxKind =
  | 'slash'
  | 'heavy_impact'
  | 'pierce_thrust'
  | 'magic_cast'
  | 'heal_blessing'
  | 'block_parry'
  | 'dodge_ghost'
  | 'shield_bash'
  | 'precise_shot'
  | 'arcane_bolt'
  | 'backstab'
  | 'holy_smite'
  | 'holy_heal';

export type SurfaceMagicElement = 'arcane' | 'fire' | 'poison' | 'holy';

export interface SurfaceCombatVfxCue {
  kind: SurfaceCombatVfxKind;
  x: number;
  y: number;
  targetX?: number;
  targetY?: number;
  facing?: 1 | -1;
  isCrit?: boolean;
  element?: SurfaceMagicElement;
  color?: string;
  targetEntityId?: string;
  /** Etiqueta legível transitória da habilidade da Guilda (0 bytes no save). */
  skillLabel?: string;
}

export type DivineWeatherKind = 'fertile_rain' | 'controlled_storm';

export interface DivineWeatherState {
  kind: DivineWeatherKind;
  remainingSeconds: number;
  durationSeconds: number;
  epicenter?: Vec2;
}

export type NaturalWeatherKind =
  | 'severe_storm'
  | 'passing_hurricane'
  | 'heatwave_drought';

export interface NaturalWeatherState {
  kind: NaturalWeatherKind;
  remainingSeconds: number;
  durationSeconds: number;
  intensity: number;
  startedDay: number;
}

/** Diretriz assíncrona do Diretor Macro (Gemini no cliente ou fallback offline) */
export interface MacroDirective {
  focusGoal: 'expand' | 'fortify' | 'expedition' | 'trade' | 'prepare_winter';
  economyFocus?: 'balanced' | 'forge' | 'harvest' | 'expansion';
  craftPriority?: 'weapons' | 'armor' | 'tools' | 'legendary';
  questFocus?: GuildQuestKind;
  missionTitle?: string;
  expeditionTarget?: Vec2;
  targetChunk?: Vec2;
  riskAppetiteDelta: number;
  narrativeHook?: string;
  expiresDay: number;
}

export type StorytellerId = 'classic' | 'serene' | 'chaos';

export type ChronicleVignetteKey =
  | 'settlement'
  | 'discovery'
  | 'clan'
  | 'raid'
  | 'boss'
  | 'hero'
  | 'forge'
  | 'guild'
  | 'season';

export interface ChronicleChapter {
  id: string;
  year: number;
  eraLabel: string;
  title: string;
  summary: string;
  highlights: string[];
  vignetteKind: ChronicleVignetteKey;
  aiRefined?: boolean;
  statsSnapshot: {
    population: number;
    birthsOrNewcomers: number;
    deaths: number;
    houses: number;
    clans: number;
  };
}

export type MacroDirectorStatus = 'online' | 'fallback' | 'disabled' | 'cooldown';

export interface MacroDirectorState {
  enabled: boolean;
  lastEvaluatedDay: number;
  activeDirective?: MacroDirective | null;
  aiChronicleEnabled?: boolean;
  lastProvider?: string;
  lastModel?: string;
  lastStatus?: MacroDirectorStatus;
  lastErrorReason?: string;
  cooldownUntilMs?: number;
  lastAppliedAtDay?: number;
}

export interface DangerZone {
  id: string;
  x: number;
  y: number;
  radius: number;
  expiresDay: number;
  threatTier: number;
  hits: number;
}

/** Estado de ameaça ativa de Chefe Especial (Lich / Cerco Necromântico) */
export interface ActiveBossThreat {
  bossId: string;
  species: MonsterSpecies;
  chunkX: number;
  chunkY: number;
  riftX: number;
  riftY: number;
  spawnedDay: number;
  minionIds: string[];
  state: 'rift' | 'marching' | 'defeated';
  lastWaveDay: number;
}

export type WorldRulesPresetId = 'default' | 'relaxed' | 'survival';

export interface WorldRulesConfig {
  // 1. Vilas & Raças
  racialVillagesEnabled: boolean;
  racialFirstSpawnDay: number;
  racialSpawnCooldownDays: number;
  diplomaticGraceDays: number;
  borderTensionMultiplier: number;
  // 2. Goblins, Bandidos & Raptos
  goblinsEnabled: boolean;
  captivityEnabled: boolean;
  captiveMaxDays: number;
  banditsEnabled: boolean;
  // 3. Combate, Proficiência & Economia
  strictClassProficiency: boolean;
  durabilityEnabled: boolean;
  forgeSpeedMultiplier: number;
  caravanRacialItemsEnabled: boolean;
  lootPouchExpireDays: number;
  // 4. Masmorras & Monstros
  portalEntryGuardsEnabled: boolean;
  reducedEntryChestEnabled: boolean;
  maxGlobalMonsters: number;
  monsterStatMultiplier: number;
  shortcutRankLockEnabled: boolean;
  dungeonRespawnDays: number;
  // 5. Clima & Eventos Mundiais
  extremeWeatherEnabled: boolean;
  worldBossEventsEnabled: boolean;
  earlyDeathProtection: boolean;
  // 6. Vida no Vale (v0.29.0)
  aiChatterEnabled: boolean;
}

export type VillagePetKind = 'dog' | 'cat' | 'fox';

export interface VillagePet {
  id: string;
  villageId: string;
  kind: VillagePetKind;
  name: string;
  ownerId?: string;
  x: number;
  y: number;
}

export type MiracleKind =
  | 'earth_bounty'
  | 'fertile_rain'
  | 'controlled_storm'
  | 'divine_creature'
  | 'divine_weather';

export interface MiracleMemory {
  k: MiracleKind;
  x: number;
  y: number;
  day: number;
  positive: boolean;
}

export interface WorldState {
  seed: number;
  seedCode: string;
  valleyName: string;
  eraLabel: string;
  time: WorldTime;
  speed: SimulationSpeed;
  map: WorldMapData;
  villages: Village[];
  structures: Structure[];
  farmPlots: FarmPlot[];
  resources: ResourceNode[];
  animals: Animal[];
  monsters?: Monster[];
  dungeons?: DungeonSite[];
  deepestFloorByTheme?: Record<DungeonTheme, number>;
  /** v0.36.13: Maior andar visitado por tema (inclui andares 1–4 e recuos antes do marco 5/10/15) */
  highestVisitedFloorByTheme?: Record<DungeonTheme, number>;
  dungeonRuns?: ActiveDungeonRun[];
  lootPouches?: LootPouch[];
  goblinCamps?: GoblinCamp[];
  activeGoblinRaid?: GoblinRaidState | null;
  lastGoblinRaidDay?: number;
  banditCamps?: BanditCamp[];
  lastBanditRespawnDay?: number;
  agents: Agent[];
  protagonistIds: string[];
  protagonistAlerts: ProtagonistAlert[];
  clans: Clan[];
  /** Fase 7C: Matriz esparsa e simétrica de relações Clã × Clã (chave canônica idA::idB, score -100..+100) */
  clanRelations?: Record<string, ClanRelationEntry>;
  lastRebellionDay: number;
  divineWeather: DivineWeatherState | null;
  naturalWeather?: NaturalWeatherState | null;
  macroDirector?: MacroDirectorState | null;
  activeBossThreat?: ActiveBossThreat | null;
  lastLichDay?: number;
  /** v0.40.9: Dia em que a 1ª vila do mundo foi fundada (null em Gênesis até fundação) */
  firstVillageFoundedDay?: number | null;
  /** v0.40.9: Cursor persistente de rodízio justo de ondas entre múltiplos Liches */
  lichWaveCursor?: number;
  lastNaturalWeatherDay?: number;
  discoveries: DiscoveryState;
  events: WorldEvent[];
  /** Passo 6A.1: Corpos frescos transitórios na simulação (teto 16; zerados ao salvar) */
  corpses?: WorldCorpse[];
  /** IDs de corpos consumidos por carnívoros aguardando remoção em corpseManager */
  consumedCorpseIds?: string[];
  /** v0.25.2b: Memória transitória O(1) de áreas de risco (teto 12; não persistida no save) */
  dangerZones?: DangerZone[];
  pendingSounds: SoundCueType[];
  pendingVoices: VoiceCue[];
  pendingEffects: VisualEffectCue[];
  pendingCombatTexts: CombatTextCue[];
  /** v0.31.5: Fila transitória de VFX de combate na superfície (esvaziada no renderer e omitida no save) */
  pendingSurfaceVfx?: SurfaceCombatVfxCue[];
  nextId: number;
  elapsedRealSeconds: number;
  fogOfWar?: FogOfWarState;
  divineEyeActive?: boolean;
  divineFaith?: number;
  freeFaithMode?: boolean;
  /** Passo 5B: Guilda, Parties, Itens Únicos e Eventos Mundiais */
  guildQuests?: GuildQuest[];
  adventurerParties?: AdventurerParty[];
  guildParties?: GuildParty[];
  uniqueItemsSpawned?: string[];
  lastWorldEventDay?: number;
  lastSalvationImmigrationDay?: number;
  lastStrayHumanDay?: number;
  /** Passo 5C: Perfis de Narrador, Coordenador de Crises e Livro das Crônicas */
  storytellerId?: StorytellerId;
  globalCrisisCooldownUntilDay?: number;
  chronicles?: ChronicleChapter[];
  /** Passo 6A.2: Trilhas Orgânicas, Festivais Sazonais e Eventos Pt.2 */
  organicTrails?: OrganicTrailsState;
  activeFestival?: ActiveFestivalState | null;
  lastFestivalYear?: number;
  activeWorldEvent?: ActiveWorldEventState | null;
  /** Passo 6B.1: Caravana do Mercador Itinerante */
  merchantCaravan?: MerchantCaravanState | null;
  lastCaravanDay?: number;
  lastCaravanAmbushEventDay?: number;
  /** v0.36.9: rotação justa e cooldown estendido de circuito multi-vila */
  lastCaravanVisitedIds?: string[];
  lastCaravanCooldownExtraDays?: number;
  /** v0.25.4: Configurações visuais do usuário */
  showActionBubbles?: boolean;
  showOrganicTrails?: boolean;
  /** Fase 5C: Matriz diplomática entre vilas (máx. 10 pares, chave canônica idA::idB) */
  diplomacy?: Record<string, DiplomaticRelation>;
  /** Fase 5C: Rotas comerciais entre vilas em pacto ou aliança (máx. 3) */
  interVillageCaravans?: InterVillageCaravan[];
  /** Fase 5C: Último dia em que um assentamento racial periférico foi fundado */
  lastRacialSettlementDay?: number;
  /** v0.28.1b: Regras customizadas do mundo (persistidas de forma esparsa) */
  rules?: Partial<WorldRulesConfig>;
  /** v0.29.0: Rumores recentes que circulam entre aldeões (teto 6 entradas curtas) */
  recentRumors?: WorldRumor[];
  /** v0.29.0 (transitório — nunca salvo): pool de falas enriquecidas pela IA */
  liveChatterPool?: AiChatterPool;
  /** v0.29.3 (esparso): pets comunitários da vila (teto global 6) */
  villagePets?: VillagePet[];
  /** v0.29.3 (esparso): memória dos últimos 3 milagres/catástrofes divinas */
  miracleMemories?: MiracleMemory[];
  /** v0.32.0: Fila orgânica ultraleve de orações pendentes (máx. 2; < 0,5 KB no save) */
  pendingPrayers?: PrayerRequest[];
  /** v0.32.0: Último dia em que uma oração orgânica foi gerada */
  lastPrayerDay?: number;
  /** v0.36.10b: As 4 Estátuas antigas do Deus Perdido no mapa (fora de world.structures) */
  lostGodStatues?: LostGodStatue[];
  /** v0.40.7: Campos de Slimes dedicados por vila (1 por vila ativa) e cooldown global do Rei Slime natural */
  slimeFields?: Record<string, SlimeFieldState>;
  kingSlimeCooldownUntilDay?: number;
  /** v0.40.8: Modo inicial do mundo ('single_village' | 'four_kingdoms' | 'genesis') e alternância de sexo por raça */
  startingMode?: StartingMode;
  lastSummonedGenderByRace?: Partial<Record<CivilizedRace, AgentGender>>;
  /** v0.41.2e: Indica que a hidratação periférica única já foi concluída (impede repovoamento em reloads) */
  peripheralHydrated?: boolean;
}

export type LostGodAspect = 'light' | 'flame' | 'nature' | 'shadow';

export interface LostGodStatue {
  id: string;
  aspect: LostGodAspect;
  name: string;
  x: number;
  y: number;
  discoveredByVillageIds: string[];
  firstDiscovererName?: string;
  silentUntilDayByVillage?: Record<string, number>;
  /** v0.37.0: estado transitório/reversível de profanação em guerra */
  desecratedByVillageId?: string;
  desecratedDay?: number;
  desecratedUntilDay?: number;
}

export interface AgentProphetState {
  aspect: LostGodAspect;
  statueId: string;
  ordainedDay: number;
  statsGranted: true;
}

export type PrayerContextKind =
  | 'grief'
  | 'famine_winter'
  | 'raid_threat'
  | 'boss_threat'
  | 'illness_wound'
  | 'goal_doubt'
  | 'devotion';

export type PrayerEffectType =
  | 'bless_heal'
  | 'bless_courage'
  | 'guide_goal'
  | 'comfort'
  | 'omen';

export type PrayerShortcutId = 'bless' | 'courage' | 'silence';

export interface PrayerRequest {
  id: string;
  agentId: string;
  agentName: string;
  villageId: string;
  villageName: string;
  race: CivilizedRace;
  contextKind: PrayerContextKind;
  promptText: string;
  createdDay: number;
  expiresAtDay: number;
}

export interface PrayerReplyPayload {
  villagerReply: string;
  effectType: PrayerEffectType;
  targetGoal?: LifeGoalKind;
  faithDelta: number;
  moodDelta: number;
  diaryNote: string;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
}

export type SelectionTarget =
  | { type: 'agent'; id: string }
  | { type: 'structure'; id: string }
  | { type: 'monster'; id: string }
  | { type: 'dungeon'; id: string }
  | { type: 'caravan'; id: string }
  | { type: 'lost_god_statue'; id: string }
  | null;
