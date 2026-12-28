# 制作から配信まで

スタジオは1つの操作画面で、2D と 3D のどちらにも同じ顔の向き、目の開き、口の開き、表情を渡します。制作ツールとはファイルで、トラッカーや音声アプリとはローカル通信で接続します。Unity や Blender が必要になるのは、それらでモデルを編集するときです。

## 22 件の参照プロジェクト

リンクは各プロジェクトで参照したコミットです。現在の固定先は [upstream ディレクトリ](../upstream) で確認できます。

| # | プロジェクト | 用途と連携範囲 |
| --- | --- | --- |
| 1 | [Iki](https://github.com/zeikar/iki/tree/d7483319c8c7b318a41a46842418a880bf3b32b9) | エディターで PNG のパーツを測定し、自動リグとテクスチャを生成。エンジンで描画し、物理演算を適用 |
| 2 | [See-through](https://github.com/shitagaki-lab/see-through/tree/fc4440db7c076518e313f378e28b1504e9886a95) | 立ち絵の分割結果を元の位置に戻し、Iki が認識する名前の透過 PNG に変換 |
| 3 | [Mesh Avatar Studio](https://github.com/shinshin86/mesh-avatar-studio/tree/cbe7020f559a0fd05b83f51eaf45122c0cfad858) | `.mavatar` をランタイムで開き、顔、目、眉、口を更新。カメラ用モデルの取得元 |
| 4 | [Live2D Add Motion](https://github.com/shinshin86/live2d-add-motion-sample-web-ui/tree/55307c861e8b463109075416acee25b880a8e4a3) | スタジオの動きをサンプリングし、上流の曲線生成処理で `.motion3.json` を作成 |
| 5 | [Still2Rig PSD](https://github.com/shinshin86/still2rig-psd/tree/5f13a7c1038bb8271fe75a8e28a72359d42387df) | 専用のレイヤーと情報を持つ PSD をランタイムで描画 |
| 6 | [MCP for Blender](https://github.com/ahujasid/mcp-for-blender/tree/ed60f22a78d1a30e57178622092dcb6bda0fa9e6) | Blender 内でアドオンのシーン検査を実行し、生成したオブジェクトとマテリアルを確認 |
| 7 | [VRM Add-on for Blender](https://github.com/saturday06/VRM-Addon-for-Blender/tree/e08a5510c7d1bb8130b64dedc580bf96674c23bd) | 人型ボーンと表情を設定し、VRM 1.0 を書き出し |
| 8 | [UniVRM](https://github.com/vrm-c/UniVRM/tree/0c9d3359e661af860938ec250eec79a0ac92df46) | Unity プロジェクトのローカルパッケージとして VRM をインポート |
| 9 | [lilToon](https://github.com/lilxyzw/lilToon/tree/e698a2f791bd28dd1aabf227c74f14bedeca3587) | Unity で選択中のマテリアルから基本色とテクスチャを引き継いだ新規マテリアルを作成 |
| 10 | [TalkingHead](https://github.com/met4citizen/TalkingHead/tree/7dfb8c08d76ade04d399c9f93347d606cfa426f1) | 対応 GLB に頭部回転、まばたき、笑顔、発声の値を入力 |
| 11 | [MediaPipe](https://github.com/google-ai-edge/mediapipe/tree/e41c6b6251f5a469f031e876ccd7d287568b0e2b) | Face Landmarker をブラウザ内で実行し、変換行列と表情係数を取得 |
| 12 | [OpenSeeFace](https://github.com/emilianavt/OpenSeeFace/tree/50c09741897010faad721a218b2bbe14ecad6251) | ローカル UDP 11573 で顔の角度、開眼度、口の開きを受信 |
| 13 | [XR Animator](https://github.com/ButzYung/SystemAnimatorOnline/tree/697c5c53168c5949ec802c6de88e9da4c75cc9c2) | Electron 版の VMC 出力からボーン回転と表情を受信 |
| 14 | [VMagicMirror](https://github.com/malaybaku/VMagicMirror/tree/d3bc8e3b8664e6f26c5d244ff523661ec14bf5fb) | VMCP 送信機能からボーン回転と表情を受信 |
| 15 | [VTube Studio API](https://github.com/DenchiSoft/VTubeStudio/tree/edc695a39ebc99b740c5898b519bb529a7cff6eb) | プラグイン認証後に顔の角度、左右の目、口の値を送信 |
| 16 | [AIRI](https://github.com/moeru-ai/airi/tree/4aa6c18861abc6d6bde5217b08678df059004a65) | 公式 SDK 経由で入力を送り、同じリクエストに対する返答を読み上げ |
| 17 | [AITuberKit](https://github.com/tegnike/aituber-kit/tree/84b8e346f9be2040662719b6f0f5249c36db3b7a) | ローカルの発話 API にセリフを送信 |
| 18 | [Voice Changer](https://github.com/w-okada/voice-changer/tree/dd771c9311e726b37d066010818245136a13987a) | VCClient の WebSocket 経由でマイク音声を変換し、変換後の音量で口を駆動 |
| 19 | [Handcrafted Persona Engine](https://github.com/elevenyellow/handcrafted-persona-engine/tree/a709b18b235c15ec361fb32dafaaa42c2c2af5ac) | Windows の Spout2 映像とスタジオの字幕を OBS で合成 |
| 20 | [OBS Studio](https://github.com/obsproject/obs-studio/tree/1aa92f2402ef4ef79c867e412a57ddc2f344e276) | 透過映像と専用音声を取り込み、認証付き WebSocket で送出を制御。[YouTube 配信手順](youtube-live.md) |
| 21 | [Soul2D](https://github.com/geekjapan/Soul2D/tree/00fdc68ff26a20fdc5908442bc543cc75d648ee3) | INX の編集と INP の書き出し。両形式を AIVTuber と OBS の透過出力で直接再生。[検証結果](verification.md#soul2d-から-nijilive-への受け渡し) |
| 22 | [chibi-tts](https://github.com/simulacra-inc/chibi-tts/tree/3434ee5d6ce0ce844a524ae7e73387c321b34867) | 公式ランタイムで mio と yamato の日本語音声を生成。操作画面または OBS の専用音声で再生 |

## 2D モデルを作る

すでにレイヤーがある場合は、操作画面の設定から「PNGからリギング」を選びます。各 PNG は透明部分を含む同じサイズで、最大40枚、1辺 4096 px、合計 9600 万画素までです。ファイル名は [Iki の役割一覧](https://github.com/zeikar/iki/blob/d7483319c8c7b318a41a46842418a880bf3b32b9/packages/editor/src/auto-rig/roles.ts) に合わせます。

- 基本は `face.png`、`eye_L.png`、`eye_R.png`、`mouth.png` の4枚です。左右はキャラクター本人から見た方向です。
- 例えば `iris_L.png`、`iris_R.png`、`brow_L.png`、`brow_R.png`、`hair_front.png`、`hair_back.png`、`body.png` を追加できます。
- `.iki` はテクスチャを内包するファイルを使います。PSD を直接開く場合は Still2Rig で処理したモデルが対象です。

### Soul2D で作ったモデルを開く

「読込」で編集用の [kohaku.inx](../examples/kohaku.inx) または、そこから Soul2D で書き出した [kohaku.inp](../examples/kohaku.inp) を選びます。AIVTuber は同梱の [nicxlive](../vendor/nicxlive/README.md) を使い、操作画面と OBS のブラウザソースで同じモデルを描画します。モデルの再変換や外部アプリの起動は不要です。

| 入力 | モデル内のパラメータ名 | 「こはく」で使う範囲 |
| --- | --- | --- |
| 口の開き | `ParamMouthOpenY` | 閉じた状態の 0 から全開の 1 |
| 本人から見た左目、右目 | `ParamEyeLOpen`、`ParamEyeROpen` | 閉じた状態の 0 から開いた状態の 1 |
| 顔の左右、上下、首かしげ | `ParamAngleX`、`ParamAngleY`、`ParamAngleZ` | それぞれ −30〜30 度、正面は 0 |

名前が一致する 1 軸のパラメータだけを動かします。口と目はモデルの最小値から最大値、顔の角度は既定値を中心に左右の範囲に合わせます。対応するパラメータが一つもない場合、操作画面に「表示のみ」と出ます。音声による口パクは音量に連動します。リグが母音別の口形を持っていても自動で使い分けません。

対象は nijilive 用のモデルで、画像は埋め込みの PNG または対応する TGA、最大 512 枠、合計 67,108,864 画素までです。1 辺の長さは端末の WebGL 2 の上限にも従います。拡張子が同じ Inochi2D の全モデルや、複合パラメータ、独自ノードの再現性は未確認です。本番前に「自動モーション」「通常」で、声、まばたき、明暗の違う背景での輪郭を録画して確認してください。

### 立ち絵を分割する

See-through の推論には上流の対応 GPU、Python 環境、重みが必要です。[上流のセットアップ手順](https://github.com/shitagaki-lab/see-through/blob/fc4440db7c076518e313f378e28b1504e9886a95/README.md) を確認してから実行します。初回は上流のモデル取得が発生することがあります。画像やモデルを Git に入れない場合は `local/` に置いてください。

```sh
git submodule update --init --depth=1 -- upstream/see-through
npm run layers -- local/portrait.png local/portrait-run
```

すでに See-through の `optimized/info.json` と各パーツの PNG があれば、Pillow を入れた環境で次の変換だけを実行できます。

```sh
npm run layers -- local/portrait/optimized local/converted
```

出力先には新しいディレクトリを指定します。その中の `layers/` にある PNG を一緒に読み込んでください。目が左右に分かれていない場合や口がない場合は、パーツを補ってから再度実行します。身体や服の一部は1枚の `body.png` に合成します。すべての装飾や全身のパーツを自動変換する機能はありません。

### 配信中の動きを書き出す

サーバーと操作画面を開いたまま、別のターミナルで実行します。引数の `5` は収録秒数です。1〜30秒を指定できます。Python 3 が必要です。

```sh
git submodule update --init --depth=1 -- upstream/live2d-add-motion-sample-web-ui
npm run motion -- local/take.motion3.json 5
```

収録中に表情を変えるか、トラッカーを使います。30 fps で顔の角度、左右の開眼度、口、眉、呼吸の計10カーブを保存します。モデルごとにパラメーター ID を確認してください。既存のモデル設定やモーションは書き換えません。

## 3D モデルを作る

| 通常の表示 | VMC で全身を動かしているとき |
| --- | --- |
| ![Blender で生成したロボット Orbit のウインク](orbit.png) | ![全身表示で左腕を上げた Orbit](vmc.png) |

### Blender

次の例は macOS の Blender で、ロボット「Orbit」を新規生成します。他の OS では Blender の実行ファイルのパスを変更してください。バックグラウンドの新規シーンを使い、MCP 用の待受サーバーは起動しません。

```sh
git submodule update --init --depth=1 -- upstream/mcp-for-blender upstream/VRM-Addon-for-Blender
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
  --disable-autoexec --python-exit-code 1 --python tools/robot.py -- local/Orbit.vrm
```

生成後に「読込」から `local/Orbit.vrm` を選びます。既存ファイルを上書きしないため、再生成時は別のファイル名を使ってください。

### Unity と GLB

```sh
git submodule update --init --depth=1 -- upstream/UniVRM upstream/lilToon
```

Unity Hub で `unity/` を開きます。プロジェクトの指定バージョンは 2022.3.62f2 です。初回は Unity パッケージの取得が発生します。VRM を `Assets/Avatars/` にコピーし、読み込まれたマテリアルを選んで **AIVTuber → Create lilToon Material from Selection** を実行します。新しいマテリアルをモデルに割り当て、光沢や透過を調整してください。Unity 用のシェーダーはブラウザの VRM 表示には引き継がれません。

GLB は [TalkingHead のアバター要件](https://github.com/met4citizen/TalkingHead/blob/7dfb8c08d76ade04d399c9f93347d606cfa426f1/README.md) に沿った骨格と表情が必要です。VRM は別のローダーで読み込みます。

## 顔を追跡する

操作画面の「トラッキング」で入力を1つ選びます。顔の情報が 750 ms 届かないと自動モーションに戻ります。検出が再開すると再び追従します。

- **MediaPipe** は `npm run camera` でモデルを取得してサーバーを再起動し、カメラの使用をブラウザで許可します。映像処理は操作画面内で行います。
- **OpenSeeFace** は「OpenSeeFace · UDP」を選び、次のコマンドを別のターミナルで実行します。uv が必要です。初回に Python 3.11 と動作確認済みの依存ライブラリを取得します。カメラを使う例の `0` は機器番号です。テスト動画のパスも指定できます。

```sh
git submodule update --init --depth=1 -- upstream/OpenSeeFace
npm run osf -- -c 0
```

- **XR Animator または VMagicMirror** では送信先を `127.0.0.1:39539` にして「VMC」を選びます。OSC の `/VMC/Ext/Bone/Pos`、`/VMC/Ext/Blend/Val`、`/VMC/Ext/Blend/Apply` を使います。VRM は Hips を受けると全身表示になり、モデルに存在する人型ボーンのローカル回転を反映します。ルートの移動は反映しません。2D と TalkingHead は頭部と表情に対応します。
- **VTube Studio** では Plugin API を有効にし、設定の「VTube Studio に送信」をオンにして接続を許可します。接続先は `ws://127.0.0.1:8001` です。認証トークンはディスクに保存しません。OBS に VTube Studio 側のモデルを映す場合はそちらの映像も別途取り込みます。

## 会話と音声

サーバー起動時に有効な接続先だけが「トーク」の選択肢に現れます。外部アプリ側のモデル、認証、利用料金の設定は引き継ぎません。外部アプリがクラウドサービスに接続する場合は、その設定を事前に確認してください。

| 使うもの | 設定 |
| --- | --- |
| macOS の端末内モデル | Apple Intelligence が有効で Swift の Foundation Models が利用可能な場合に「Apple で応答」が現れます。 |
| OpenAI 互換のローカルモデル | `LOCAL_MODEL` に導入済みのモデル名を設定します。接続先は `http://127.0.0.1:11434/v1/chat/completions` です。`LOCAL_MODEL_PORT` でポートを変更できます。 |
| AIRI | 応答できるステージとサーバーを起動し、スタジオ側で `AIRI=1` を設定します。`ws://127.0.0.1:6121/ws` が接続先です。必要な場合のみ `AIRI_TOKEN` を渡します。音声の重複を避けるため、片方だけで読み上げます。 |
| AITuberKit | 別プロセスの [AITuberKit は Node.js 24.x を指定](https://github.com/tegnike/aituber-kit/blob/84b8e346f9be2040662719b6f0f5249c36db3b7a/package.json#L132-L135)しています。スタジオの `AITUBER_RECEIVER` に受信先 ID、`AITUBER_KEY` にサーバーの `AITUBERKIT_API_KEY` と同じ値を設定します。`http://127.0.0.1:3000/api/v1/speak/` の HTTP 202 はキューへの受付です。発話と YouTube 連携は AITuberKit 側で行います。 |
| VCClient | v3 のローカルサーバーに接続し、変換後の声を再生します。以下の手順でサーバーと入出力を設定してください。 |

秘密値はプロセスに環境変数として渡します。ソース、URL、コマンド履歴には値を残さないでください。

### chibi-tts の音声データ

「トーク」→「声」→「mio・yamato を取得（約10 MB）」を選びます。起動前には `npm run voices` でも同じデータを取得できます。参照用サブモジュールの取得や Python のセットアップは不要です。

[chibi-runtime](https://github.com/simulacra-inc/chibi-runtime) 0.6.0 の一覧に従い、[chibi-tts](https://huggingface.co/simulacra-inc/chibi-tts) と [chibi-yomi](https://huggingface.co/simulacra-inc/chibi-yomi) の int4 モデルと読み辞書を `local/chibi/` に保存します。各ファイルのサイズと SHA-256 を照合します。取得後の音声合成は端末内で行います。文章をモデルの配布先には送りません。

- 取得に失敗した場合はネット接続と保存先の空き容量を確認して再試行します。「要修復」と表示されたら「声」から「音声データの確認・修復」を選びます。検証に通ったファイルは再利用し、不足や破損のあるものだけを取得します。選択中の声が使えなくなると自動応答が止まります。修復後は声を確認して、自動応答を手動で再開します。
- 日本語の短いセリフを使ってください。読み上げられない文や停止した発話を別の声で再生することはありません。音声ファイルや AITuberKit への転送には「声」の選択は適用されません。

### VCClient でマイク音声を変換する

[VCClient のサーバー](https://github.com/w-okada/voice-changer/tree/dd771c9311e726b37d066010818245136a13987a/src/apps/vcclient-server) をループバック専用で起動します。操作画面の設定に、現在の `PORT` に合わせたコマンドが表示されます。標準ポートの場合は次のとおりです。

```sh
vcclient-server --listen 127.0.0.1 --port 18888 --allow-origin http://127.0.0.1:4173
```

利用できる音声モデルを選択し、必要な共用モデルの準備が完了してから、別のターミナルで入出力を指定し変換を開始します。

```sh
curl --fail -X PUT -H 'Content-Type: application/json' \
  -d '{"input":"ws","output":"ws"}' http://127.0.0.1:18888/api/v1/route
curl --fail -X POST http://127.0.0.1:18888/api/v1/start
```

音声の接続は1つだけです。他の音声クライアントを切断し、ヘッドホンを装着します。スタジオの設定で「VCClient でマイク音声を変換」を有効にしてからマイクをオンにします。`ws://127.0.0.1:18888/ws/audio` へモノラルの Float32 音声を送ります。GUI 専用の動的なポートやトークンを使う構成には対応していません。

### 他のローカルアプリから読み上げる

操作画面で音声を出す場合は、ブラウザの自動再生制限を解除するため、最初に「話す」を一度押します。発話中に届いた次のセリフは再生が終わるまで待ちます。

```sh
curl --fail -H 'Content-Type: application/json' \
  -d '{"text":"配信に来てくれてありがとう！"}' http://127.0.0.1:4173/api/say
```

上限は500文字です。HTTP 202 は発話待ちへの受付を表し、その時点で操作画面の「声」が決まります。停止や切断で再生されない場合があります。操作画面や選択中の専用音声が接続されていない場合は 409、待ちが満杯の場合は 429、選択中の音声データに破損を検出した後は 503 を返します。

## Windows で Persona Engine を使う

[Persona Engine のセットアップ](https://github.com/elevenyellow/handcrafted-persona-engine/blob/a709b18b235c15ec361fb32dafaaa42c2c2af5ac/INSTALLATION.md) と [OBS Spout2 プラグイン](https://github.com/Off-World-Live/obs-spout2-plugin) の導入後、`npm run obs -- --persona` で `local/AIVTuber-Persona.json` を生成して OBS にインポートします。送信名は `Live2D` です。変更した場合は OBS の Spout2 Capture でも合わせてください。

スタジオ側は `/stage?captions` でスタジオの字幕だけを重ねます。Persona Engine が生成した会話や音声を取り込む機能はありません。Persona Engine 側で字幕を描画している場合は二重表示を避けてください。

## 利用条件

各上流のソースは Git サブモジュールで参照しています。公開リポジトリであることだけでは、各モデル、画像、音声、プラグインの再配布や商用利用の可否は判断できません。

- [AITuberKit の LICENSE](https://github.com/tegnike/aituber-kit/blob/84b8e346f9be2040662719b6f0f5249c36db3b7a/LICENSE) では非商用と商用の条件が分かれています。[XR Animator の README](https://github.com/ButzYung/SystemAnimatorOnline/blob/697c5c53168c5949ec802c6de88e9da4c75cc9c2/readme.md) はコードの改変、第三者素材、生成物を区別しています。
- [MCP for Blender](https://github.com/ahujasid/mcp-for-blender/blob/ed60f22a78d1a30e57178622092dcb6bda0fa9e6/LICENSE) と [OBS Studio](https://github.com/obsproject/obs-studio/blob/1aa92f2402ef4ef79c867e412a57ddc2f344e276/COPYING) にはそれぞれ GPL の条件があります。その他の上流も各リポジトリの LICENSE、COPYING、README を確認してください。
- Persona Engine は検証した固定先のルートで配布ライセンスを確認できなかったため、外部アプリの映像出力だけを参照しています。
- カメラ用モデル、See-through の重み、VRM のメタデータ、音声モデル、Live2D のモデルと SDK には、コードとは別の条件が設定されていることがあります。
