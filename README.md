# Palworld Server Manager

Windows向けの Palworld専用サーバー 管理デスクトップアプリ（Electron + React + TypeScript）。
`yuzum` 氏の [bedrock-server-manager](https://github.com/yuzum00nnight-wq/bedrock-server-manager)（MIT）を
**Palworld用に作り替えた**ものです（原作者表記は LICENSE に保持）。

## 主な機能
- **SteamCMD** による専用サーバーの導入 / 更新（App ID 2394010）
- 起動 / 停止 / 再起動（停止は **REST API** で保存してから安全に）とライブコンソール
- `PalWorldSettings.ini` の GUI 編集（サーバー名・パスワード・ポート・難易度・各種倍率 など）
- **playit.gg** 連携でポート開放不要の外部公開＋友人への案内文コピー
- セーブデータ（SaveGames）のバックアップ / 復元
- オンラインプレイヤー一覧（レベル・ping）/ キック / BAN（REST API）
- CPU / メモリ / 稼働時間の表示

## 開発
```bash
npm install
npm run dev      # 開発起動（Electron + Vite）
npm run build    # 型チェック + ビルド
npm run dist     # Windowsインストーラ(.exe)を release/ に生成
```

## Bedrock版からの主な変更点
| 領域 | Bedrock | Palworld |
|---|---|---|
| 導入 | 公式ZIP直DL | SteamCMD `app_update 2394010` |
| 設定 | server.properties | PalWorldSettings.ini (`OptionSettings=(...)`) |
| 停止/コマンド | 標準入力 | REST API（RCONは公式で非推奨） |
| ポート | 19132 | 8211 |
| ワールド/アドオン | あり | Palworldは非対応のため廃止（セーブのバックアップに置換） |

## 更新履歴
### v0.2.2
- サーバー本体 `PalServer-Win64-Shipping-Cmd.exe` を直接起動するように修正（ランチャー経由だと停止・状態表示ができなかった）
- 再起動の約10秒後に新しいサーバーが保存なしで強制終了される不具合を修正
- アプリ終了・アップデート時に、サーバーを保存してから停止するように修正
- 待ち受けポートを独立した設定に（`-port=`、既定 8211）。iniの公開ポートは外部向けの表示用
- 旧マルチスレッド最適化フラグを既定オフに（公式: v1.0以降は付けないほうが性能向上が期待できる）
- 設定項目を公式ドキュメント 1.0.4 に合わせて更新（新項目の追加、サーバー更新で増えた項目も表示）
- バックアップ：稼働中は保存してから取得、稼働中の復元を禁止、復元前に自動バックアップ、古いものを自動削除
- 管理者パスワードが空なら自動生成、WorldOption.sav があれば警告
- プレイヤー一覧にレベルと ping を表示

## 免責
本アプリは非公式であり、Pocketpair, Inc. とは関係ありません。SteamCMD /
Palworld Dedicated Server / playit-agent は実行時に各配布元から取得され、
それぞれのライセンスに従います。
