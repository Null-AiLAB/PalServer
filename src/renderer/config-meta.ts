// Japanese labels + UI control metadata for PalWorldSettings options.
// Labels/behaviour follow the official server guide v1.0.4:
//   https://docs.palworldgame.com/ja/settings-and-operation/configuration
//   https://docs.palworldgame.com/ja/settings-and-operation/pvp
// Keys that exist in older ini files but are NOT in the 1.0.4 docs are kept,
// moved to "その他", and marked with UNDOCUMENTED (they may be deprecated or
// reserved; the docs do not say which).
// Slider ranges mirror the in-game world settings where practical; values
// outside a slider's range are still accepted (the slider auto-expands).

import type { PalOptionValue } from '../shared/types';

export type Group = 'server' | 'balance' | 'feature' | 'perf' | 'other';

export interface FieldMeta {
  label: string;
  group: Group;
  control: 'toggle' | 'slider' | 'number' | 'select' | 'text';
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  help?: string;
  example?: string;
  password?: boolean;
}

// Categories mirror the official 1.0.0 configuration page:
//   Server management / Features / Game balances / Performances (+ その他).
export const GROUP_ORDER: Group[] = ['server', 'feature', 'balance', 'perf', 'other'];
export const GROUP_LABELS: Record<Group, string> = {
  server: 'サーバー管理 (Server management)',
  feature: '機能 (Features)',
  balance: 'ゲームバランス (Game balances)',
  perf: 'パフォーマンス (Performances)',
  other: 'その他・詳細（手入力）',
};

const UNDOCUMENTED = '公式の設定一覧（1.0.4）に記載がない項目です。効果は保証されません。';

const rate = (min: number, max: number, help?: string): FieldMeta => ({
  label: '',
  group: 'balance',
  control: 'slider',
  min,
  max,
  step: 0.1,
  help,
});

export const CONFIG_META: Record<string, FieldMeta> = {
  // ---- サーバー ----
  ServerName: { label: 'サーバー名', group: 'server', control: 'text', example: '例: My Server 01' },
  ServerDescription: { label: 'サーバー説明', group: 'server', control: 'text', example: '一覧に表示される紹介文' },
  ServerPassword: {
    label: '参加パスワード',
    group: 'server',
    control: 'text',
    password: true,
    help: '空欄にすると誰でも参加できます。',
  },
  AdminPassword: {
    label: '管理者パスワード',
    group: 'server',
    control: 'text',
    password: true,
    help: 'REST API 認証・アプリからの停止/操作に必要です。例: Kx7-3pR9mq',
  },
  ServerPlayerMaxNum: { label: '最大参加人数', group: 'server', control: 'slider', min: 1, max: 32, step: 1, help: 'ハード上限は 32。近づくほど負荷が増えます。' },
  PublicPort: {
    label: '公開ポート',
    group: 'server',
    control: 'number',
    help: '外部に知らせるポート番号（コミュニティサーバー用）。待ち受けポートは変わりません（マネージャー設定の「待ち受けポート」で変更）。',
  },
  PublicIP: {
    label: '公開IP',
    group: 'server',
    control: 'text',
    help: 'コミュニティ掲載時のみ。ポートは含めずIPだけを入力。',
    example: '例: 198.51.100.42',
  },
  CrossplayPlatforms: {
    label: 'クロスプレイ対象',
    group: 'server',
    control: 'text',
    help: '接続を許可するプラットフォーム。',
    example: '例: (Steam,Xbox,PS5,Mac)',
  },
  AllowConnectPlatform: {
    label: '接続プラットフォーム（旧）',
    group: 'server',
    control: 'text',
    help: 'このバージョンでは使いません。CrossplayPlatforms を使用してください。',
  },
  bEnableBuildingPlayerUIdDisplay: {
    label: '建材に設置者IDを表示',
    group: 'server',
    control: 'toggle',
    help: '誰が建てたか可視化（管理・荒らし対策向け）。',
  },
  bIsShowJoinLeftMessage: { label: '参加/退出メッセージを表示', group: 'server', control: 'toggle' },
  ChatPostLimitPerMinute: { label: 'チャット投稿制限（1分あたり）', group: 'server', control: 'number' },
  bAllowClientMod: { label: 'Mod使用者の参加を許可', group: 'server', control: 'toggle' },
  bIsUseBackupSaveData: {
    label: 'ワールドバックアップを有効化',
    group: 'server',
    control: 'toggle',
    help: 'ディスク負荷が増えますが、セーブの自動バックアップが作られます。',
  },
  LogFormatType: { label: 'ログ形式', group: 'server', control: 'select', options: ['Text', 'Json'] },
  RESTAPIEnabled: {
    label: 'REST API を有効化（アプリが使用）',
    group: 'server',
    control: 'toggle',
    help: 'アプリの制御に使用します。保存時に自動でオンになります。',
  },
  RESTAPIPort: { label: 'REST API ポート', group: 'server', control: 'number', help: '既定 8212。' },
  RCONEnabled: {
    label: 'RCON を有効化（非推奨）',
    group: 'server',
    control: 'toggle',
    help: '非推奨（廃止予定）。アプリは REST API を使用します。',
  },
  RCONPort: { label: 'RCON ポート（非推奨）', group: 'server', control: 'number' },

  // ---- ゲームバランス（倍率＝スライダー） ----
  ExpRate: { ...rate(0.1, 20, '経験値の入手倍率。ソロは高めが快適。'), label: '経験値倍率' },
  PalCaptureRate: { ...rate(0.5, 2, '捕獲成功率の倍率。'), label: 'パル捕獲率' },
  PalSpawnNumRate: { ...rate(0.5, 3, '野生パルの出現数。上げると重くなります。'), label: 'パル出現数倍率' },
  DayTimeSpeedRate: { ...rate(0.1, 5, '高いほど昼が速く過ぎ、昼が短くなります。'), label: '昼の経過速度' },
  NightTimeSpeedRate: { ...rate(0.1, 5, '高いほど夜が速く過ぎ、夜が短くなります。'), label: '夜の経過速度' },
  PlayerDamageRateAttack: { ...rate(0.1, 5, 'プレイヤーの与ダメージ。'), label: 'プレイヤー与ダメージ倍率' },
  PlayerDamageRateDefense: { ...rate(0.1, 5, '高いほど受けるダメージが増えます。'), label: 'プレイヤー被ダメージ倍率' },
  PalDamageRateAttack: { ...rate(0.1, 5), label: 'パル与ダメージ倍率' },
  PalDamageRateDefense: { ...rate(0.1, 5, '高いほどパルが受けるダメージが増えます。'), label: 'パル被ダメージ倍率' },
  PlayerStomachDecreaceRate: { ...rate(0.1, 5, '高いほど早く空腹になります。'), label: 'プレイヤー満腹度の減少' },
  PlayerStaminaDecreaceRate: { ...rate(0.1, 5, '高いほど早くスタミナが減ります。'), label: 'プレイヤースタミナの減少' },
  PlayerAutoHPRegeneRate: { ...rate(0.1, 5, '高いほど自然回復が速い。'), label: 'プレイヤーHP自然回復' },
  PlayerAutoHpRegeneRateInSleep: { ...rate(0.1, 5), label: 'プレイヤー睡眠時HP回復' },
  PalStomachDecreaceRate: { ...rate(0.1, 5, '高いほど早く空腹になります。'), label: 'パル満腹度の減少' },
  PalStaminaDecreaceRate: { ...rate(0.1, 5, '高いほど早くスタミナが減ります。'), label: 'パルスタミナの減少' },
  PalAutoHPRegeneRate: { ...rate(0.1, 5), label: 'パルHP自然回復' },
  PalAutoHpRegeneRateInSleep: { ...rate(0.1, 5, 'パルボックス内での回復。'), label: 'パル睡眠時HP回復' },
  BuildObjectDamageRate: { ...rate(0.5, 3), label: '建築物への被ダメージ倍率' },
  BuildObjectDeteriorationDamageRate: { ...rate(0, 3, '高いほど早く劣化します。0で劣化なし。'), label: '建築物の劣化速度' },
  CollectionDropRate: { ...rate(0.5, 3, '採集で入手できる量。'), label: '採集アイテム入手量' },
  CollectionObjectHpRate: { ...rate(0.5, 3, '高いほど採集に必要な手数が増えます。'), label: '採集オブジェクトのHP' },
  CollectionObjectRespawnSpeedRate: { ...rate(0.5, 3, '高いほど再出現までが遅く（間隔が長く）なります。'), label: '採集オブジェクトの再出現間隔' },
  EnemyDropItemRate: { ...rate(0.5, 3), label: '敵ドロップ量倍率' },
  EquipmentDurabilityDamageRate: { ...rate(0, 3, '高いほど早く耐久が減ります。0で減りません。'), label: '装備の耐久消耗' },
  ItemWeightRate: { ...rate(0, 5, '高いほどアイテムが重くなります。'), label: 'アイテム重量倍率' },
  ItemCorruptionMultiplier: { ...rate(0, 5, '高いほど早く腐敗します。0で腐敗しません。'), label: 'アイテム腐敗速度' },
  RespawnPenaltyTimeScale: { ...rate(1, 5, '高いほどリスポーン待ち時間が長くなります。'), label: 'リスポーン時間の倍率' },
  DeathPenalty: {
    label: 'デスペナルティ',
    group: 'balance',
    control: 'select',
    options: ['None', 'Item', 'ItemAndEquipment', 'All'],
    help: 'None:ロスト無し / Item:装備以外 / ItemAndEquipment:装備とアイテム / All:手持ちパルも',
  },
  bPalLost: { label: '死亡時にパルをロスト', group: 'balance', control: 'toggle' },
  BlockRespawnTime: { label: 'リスポーン待機時間（秒）', group: 'balance', control: 'number' },
  RespawnPenaltyDurationThreshold: { label: '連続死亡ペナルティ判定（秒）', group: 'balance', control: 'number' },
  PalEggDefaultHatchingTime: { label: 'キョダイタマゴ孵化時間（時間）', group: 'balance', control: 'number', help: '実時間。既定72は長いので下げる人が多い。0で即時。' },
  SupplyDropSpan: { label: '隕石・補給物資の投下間隔（分）', group: 'balance', control: 'number' },
  GuildPlayerMaxNum: { label: 'ギルド最大人数', group: 'balance', control: 'slider', min: 1, max: 100, step: 1 },
  GuildRejoinCooldownMinutes: { label: 'ギルド再加入クールタイム（分）', group: 'balance', control: 'number' },
  DenyTechnologyList: {
    label: '無効化するテクノロジー',
    group: 'balance',
    control: 'text',
    help: '習得を禁止するテクノロジーID。',
    example: '例: ("PALBOX","RepairBench")',
  },
  MonsterFarmActionSpeedRate: { ...rate(0.1, 5, '放牧によるアイテム生産速度。'), label: '放牧の生産速度倍率' },
  FishingDifficultyRate: { ...rate(0.1, 1, '公式の範囲は 0.1〜1.0。'), label: '釣りの難易度' },
  bAdditionalDropItemWhenPlayerKillingInPvPMode: { label: 'PvPキル時に専用アイテムをドロップ', group: 'balance', control: 'toggle' },
  AdditionalDropItemNumWhenPlayerKillingInPvPMode: { label: 'PvPキル時ドロップ数', group: 'balance', control: 'number' },
  AdditionalDropItemWhenPlayerKillingInPvPMode: {
    label: 'PvPキル時ドロップのアイテムID',
    group: 'balance',
    control: 'text',
    example: 'アイテムIDを指定',
  },

  // ---- ゲーム機能（トグル中心） ----
  Difficulty: {
    label: '難易度',
    group: 'other',
    control: 'select',
    options: ['None', 'Casual', 'Normal', 'Hard'],
    help: `${UNDOCUMENTED} None のままにしておくのが無難です。`,
  },
  bIsPvP: { label: 'PvP を許可', group: 'feature', control: 'toggle', help: 'PvPには本項目＋プレイヤー間ダメージ＋他ギルド攻撃の3つを全てオンにする必要があります。' },
  bEnableDefenseOtherGuildPlayer: {
    label: '拠点パルが他ギルドのプレイヤーを迎撃（PvP必須）',
    group: 'feature',
    control: 'toggle',
    help: 'PvP有効化に必要な3つのうちの1つ（公式PvPページ）。',
  },
  EnablePredatorBossPal: { label: '徘徊ボス（プレデター）を有効化', group: 'other', control: 'toggle', help: UNDOCUMENTED },
  bAllowEnemyCampSpawnNearBaseCamp: { label: '拠点の近くでもエネミー拠点の生成を許可', group: 'feature', control: 'toggle' },
  bEnableInvaderEnemy: { label: '襲撃（侵入者）を有効化', group: 'feature', control: 'toggle' },
  bEnableFastTravel: { label: 'ファストトラベルを有効化', group: 'feature', control: 'toggle' },
  bEnableFastTravelOnlyBaseCamp: { label: 'ファストトラベルを拠点間のみに制限', group: 'feature', control: 'toggle' },
  bIsStartLocationSelectByMap: { label: '開始地点を選択可能に', group: 'feature', control: 'toggle' },
  bExistPlayerAfterLogout: { label: 'ログアウト後もその場に残る', group: 'feature', control: 'toggle' },
  bShowPlayerList: { label: '参加者一覧を表示（ESC画面）', group: 'feature', control: 'toggle' },
  bBuildAreaLimit: { label: 'ファストトラベル付近の建築を禁止', group: 'feature', control: 'toggle' },
  bInvisibleOtherGuildBaseCampAreaFX: {
    label: '他ギルドの拠点範囲を非表示',
    group: 'feature',
    control: 'toggle',
    help: 'オンで非表示。PvPでは見えるようにオフが推奨されています。',
  },
  bHardcore: { label: 'ハードコア（死亡でリスポーン不可）', group: 'feature', control: 'toggle' },
  bCharacterRecreateInHardcore: { label: 'ハードコア死亡時にキャラ再作成', group: 'feature', control: 'toggle' },
  bAllowEnhanceStat_Attack: { label: 'ステ振り: 攻撃を許可', group: 'feature', control: 'toggle' },
  bAllowEnhanceStat_Health: { label: 'ステ振り: HPを許可', group: 'feature', control: 'toggle' },
  bAllowEnhanceStat_Stamina: { label: 'ステ振り: スタミナを許可', group: 'feature', control: 'toggle' },
  bAllowEnhanceStat_Weight: { label: 'ステ振り: 所持重量を許可', group: 'feature', control: 'toggle' },
  bAllowEnhanceStat_WorkSpeed: { label: 'ステ振り: 作業速度を許可', group: 'feature', control: 'toggle' },
  bAllowGlobalPalboxExport: { label: 'グローバルパルボックスへ保存', group: 'feature', control: 'toggle' },
  bAllowGlobalPalboxImport: { label: 'グローバルパルボックスから読込', group: 'feature', control: 'toggle' },
  bAutoResetGuildNoOnlinePlayers: { label: '無人ギルドを自動削除', group: 'feature', control: 'toggle' },
  AutoResetGuildTimeNoOnlinePlayers: { label: '自動削除までのオフライン時間（秒）', group: 'feature', control: 'number' },
  bDisplayPvPItemNumOnWorldMap_BaseCamp: { label: 'PvP専用アイテム数を拠点に表示', group: 'feature', control: 'toggle' },
  bDisplayPvPItemNumOnWorldMap_Player: { label: 'PvP専用アイテム数を自位置に表示', group: 'feature', control: 'toggle' },
  bIsRandomizerPalLevelRandom: { label: '野生パルのレベルを完全ランダム化', group: 'feature', control: 'toggle' },
  RandomizerType: {
    label: '出現パルのランダム化',
    group: 'feature',
    control: 'select',
    options: ['None', 'Region', 'All'],
    help: 'None:しない / Region:地域ごと / All:完全ランダム',
  },
  RandomizerSeed: { label: 'ランダム化シード', group: 'feature', control: 'text', help: 'ランダム化時の再現用の値（空で無効）。' },
  bEnableVoiceChat: { label: 'ボイスチャットを有効化', group: 'feature', control: 'toggle', help: '1.0で追加。' },
  VoiceChatMaxVolumeDistance: { label: 'ボイス最大音量の距離', group: 'feature', control: 'number', help: 'この距離までは減衰しません。' },
  VoiceChatZeroVolumeDistance: { label: 'ボイス音量ゼロの距離', group: 'feature', control: 'number', help: 'この距離で音量が0になります。' },

  // 設定一覧には無いが、公式PvPページに記載がある項目
  bEnablePlayerToPlayerDamage: {
    label: 'プレイヤー間ダメージ',
    group: 'feature',
    control: 'toggle',
    help: 'PvP有効化に必要な3つのうちの1つ（公式PvPページ）。',
  },
  bCanPickupOtherGuildDeathPenaltyDrop: { label: '他ギルドのデスドロップ回収可', group: 'feature', control: 'toggle' },
  bEnableAimAssistPad: { label: 'エイムアシスト（パッド）', group: 'feature', control: 'toggle' },

  // 公式ドキュメント（1.0.4）に記載がない項目
  bEnableFriendlyFire: { label: 'フレンドリーファイア', group: 'other', control: 'toggle', help: UNDOCUMENTED },
  bEnableNonLoginPenalty: { label: '未ログインペナルティ', group: 'other', control: 'toggle', help: UNDOCUMENTED },
  bEnableAimAssistKeyboard: { label: 'エイムアシスト（キーボード）', group: 'other', control: 'toggle', help: UNDOCUMENTED },
  bActiveUNKO: { label: '落とし物(UNKO)表現を有効化', group: 'other', control: 'toggle', help: UNDOCUMENTED },

  // ---- パフォーマンス ----
  BaseCampMaxNumInGuild: { label: 'ギルドあたり最大拠点数', group: 'perf', control: 'slider', min: 1, max: 10, step: 1, help: '既定4・最大10。大きいほど負荷増。' },
  BaseCampWorkerMaxNum: { label: '拠点あたり最大パル数', group: 'perf', control: 'slider', min: 1, max: 50, step: 1, help: '最大50。大きいほど負荷増。' },
  MaxBuildingLimitNum: { label: 'プレイヤーごとの建築数上限', group: 'perf', control: 'number', help: '0 で無制限。' },
  ItemContainerForceMarkDirtyInterval: { label: 'コンテナ同期間隔（秒）', group: 'perf', control: 'number' },
  ServerReplicatePawnCullDistance: {
    label: 'パル同期距離（cm）',
    group: 'perf',
    control: 'slider',
    min: 5000,
    max: 15000,
    step: 500,
    help: '公式の範囲は 5000〜15000。',
  },
  PhysicsActiveDropItemMaxNum: {
    label: '物理挙動する落下アイテム上限',
    group: 'perf',
    control: 'number',
    help: '1.0で追加。落下アイテムのラグ抑制に使えます。',
  },

  // 公式ドキュメント（1.0.4）に記載がない項目（古いiniに残っていることがある）
  WorkSpeedRate: { ...rate(0.1, 5, `拠点パルの作業速度。${UNDOCUMENTED}`), label: '作業速度倍率', group: 'other' },
  AutoSaveSpan: { label: 'オートセーブ間隔（秒）', group: 'other', control: 'number', help: UNDOCUMENTED },
  DropItemMaxNum: { label: '地面アイテムの総数上限', group: 'other', control: 'number', help: UNDOCUMENTED },
  DropItemMaxNum_UNKO: { label: '落とし物(UNKO)の総数上限', group: 'other', control: 'number', help: UNDOCUMENTED },
  DropItemAliveMaxHours: { label: '地面アイテムの保持時間（時間）', group: 'other', control: 'number', help: UNDOCUMENTED },
  BaseCampMaxNum: { label: 'ワールド全体の拠点上限', group: 'perf', control: 'number', help: 'サーバー全体の拠点数。' },
  CoopPlayerMaxNum: { label: 'co-op最大人数', group: 'other', control: 'number', help: UNDOCUMENTED },
  bUseAuth: { label: '認証を要求', group: 'other', control: 'toggle', help: `${UNDOCUMENTED} 通常はオンのままにしてください。` },
  BanListURL: { label: 'BANリストURL', group: 'other', control: 'text', help: UNDOCUMENTED },
  Region: { label: 'リージョン表記', group: 'other', control: 'text', help: UNDOCUMENTED },
  bIsMultiplay: { label: 'co-opフラグ', group: 'other', control: 'toggle', help: UNDOCUMENTED },
};

/** Resolve metadata for a key, falling back to a sensible control by value type. */
export function metaFor(key: string, value: PalOptionValue): FieldMeta {
  const m = CONFIG_META[key];
  if (m) return m;
  if (typeof value === 'boolean') return { label: key, group: 'other', control: 'toggle' };
  if (typeof value === 'number') return { label: key, group: 'other', control: 'number' };
  return { label: key, group: 'other', control: 'text', help: '手入力の項目です。' };
}
