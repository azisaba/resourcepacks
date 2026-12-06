<h1 align="center">
  リソースパック (アジ鯖)
</h1>

[![GitHub Actions](https://badgen.net/github/checks/azisaba/resourcepacks/main?label=build&icon=github)](https://github.com/azisaba/resourcepacks/actions)
[![GitHub Releases](https://badgen.net/github/release/azisaba/resourcepacks?icon=github)](https://github.com/azisaba/resourcepacks/releases/latest)
[![Twitter](https://badgen.net/twitter/follow/AzisabaNetwork?icon=twitter)](https://twitter.com/AzisabaNetwork)
[![Discord](https://discord.com/api/guilds/357134045328572418/widget.png)](https://discord.gg/azisaba)

## 変更方法

1. 変更したいフォルダまで行き、右上で `Add file` から `Upload files` を選択します。※クローンでもOK
2. ファイルを追加または削除してコミットします。
3. [actions](https://github.com/azisaba/resourcepacks/actions) の一番上の実行が ✅ になるまで待ちます。
4. [releases/latest](https://github.com/azisaba/resourcepacks/releases/latest) にリリースされます。
5. 完了！^w^

## リソースパックの検証

Node.js 24 で TypeScript を直接実行できます。npm パッケージのインストールは不要です。

```sh
node scripts/validate_packs.ts
node scripts/validate_packs.ts life newlife --max-png-size 2048
```

`pack.mcmeta` があるパックについて、JSON・`.mcmeta` の構文、パック情報とオーバーレイの配置、PNGヘッダーと画像寸法、パックアイコンの縦横比を確認します。PNGは幅または高さが既定の4096pxを超えると警告します。しきい値は `--max-png-size` で変更できます。

追加の警告は次のとおりです。

- `Bad PNG Signature`。PNGの先頭8バイトが正しい署名でない場合に表示します。
- `Missing block model`。ブロックステート、アイテム定義、モデルの親や上書き先から参照したモデルが見つからない場合に表示します。
- `Missing textures in model` / `Missing texture references in model`。親モデルから継承した定義も含め、参照先のテクスチャや解決できない `#変数` を表示します。
- ミップマップの低下。ブロックアトラスの各スプライトとアトラス全体について、画像やアニメーションフレームの寸法が許すレベルを計算します。既定の要求レベルは2で、`--mip-level 0-4` で変更できます。

`minecraft:` の参照は、指定したバージョンのクライアントJARを展開し、`--vanilla-assets /path/to/extracted/assets` を指定するとバニラ側も含めて検証できます。省略時はパック内に見つからない `minecraft:` の参照をバニラ由来として扱います。オーバーレイはベースと個別に組み合わせて確認します。ミップマップはブロック・アイテムの既定ディレクトリと、`blocks.json` の `directory`・`single`・`filter` を対象とした静的な見積もりです。

GitHub Actions では全ブランチへのpushと、プルリクエストで実行します。リリースは main へのpushで行い、そのビルドでは FloatingImage が生成したファイルも対象です。検出した問題はファイルごとに警告を表示し、検証は終了コード0で完了します。

## 使用しているサウンド・グラフィック・モデルなど

### Life

- サクラ・サクラ人形 : [VOICEVOX: 四国めたん](https://zunko.jp/con_ongen_kiyaku.html)
- ティターニア : [VOICEVOX: ずんだもん](https://zunko.jp/con_ongen_kiyaku.html)
- Twemoji (絵文字) : [CC-BY-4.0](https://github.com/twitter/twemoji/blob/master/LICENSE-GRAPHICS)
