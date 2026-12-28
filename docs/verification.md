# 検証範囲

初回統合の検証には Apple Silicon の Mac、Node.js 26.15.1、npm 11.21.3、Playwright の Chromium、Blender 5.2、OBS Studio 33 を使用しました。上流の全ツールを一括起動するテストは含みません。

## 実行して確認したもの

| 対象 | 入力と確認内容 |
| --- | --- |
| スタジオ | 別プロセスの操作画面と配信用画面で表示、透過、表情、表示サイズを確認。モデル取得に失敗すると直前の表示を維持し、再接続後に同じモデルを再取得。画面幅 320〜1440 px で横方向のはみ出しを確認 |
| 2D | 「こはく」を Iki でリギングし、保存した `.iki` を再読込。独自のレイヤーから作った `.mavatar` とテスト用 Still2Rig PSD を両画面で描画。不正な VRM への切り替え後も以前のモデルを保持 |
| 3D | Blender で15ボーンの「Orbit」を作成し、MCP アドオンでシーンを検査。VRM Add-on で同じ出力先に同時に書き出し、先に成功した1件を保持。両画面で VRM と TalkingHead の `mpfb.glb` を描画。左右別と両目共通のまばたきは VRM の表情管理クラスで検証 |
| 顔追跡 | レンダリングした 3D の顔をテスト動画にして、MediaPipe と OpenSeeFace で顔を検出。OpenSeeFace の実プロセスから UDP で送った姿勢を配信用接続で受信 |
| VMC | 合成した OSC メッセージを UDP で送信。腕と脚の回転、Hips による全身表示、入力停止後の姿勢と画角の復帰を VRM で確認 |
| モーション | ウインクを1秒収録し、Live2D Add Motion で生成したファイルのカーブ数、終端、開眼度、笑顔の値を検査 |
| 会話 | Apple の端末内モデルで日本語応答を生成し、macOS の音声で再生。音量、字幕、停止、ローカル発話 API からの字幕専用出力を確認 |
| AIRI | 公式サーバーと SDK で認証し、テスト用の受信役から端末内モデルの応答を返送。別の会話の応答を除外し、受信役が不在ならエラーを返すことを確認 |
| AITuberKit | 固定版の発話 API を Node.js 24.17.0 と 26.15.1 で起動。スタジオから認証付きのリクエストを送り、末尾 `/` 付きの経路で HTTP 202 を確認。依存パッケージのインストールには上流指定の Node.js 24 系を使用 |
| VCClient | 固定版のサーバーをビルドし、Chromium から WebSocket で接続。変換停止中はマイクを有効にしないことを確認。接続途中の切断、経路の不一致、変換後の音声フレームは仮想マイクと模擬サーバーで検証 |
| OBS | 生成したシーンを隔離したプロファイルで読み込み、ブラウザソースでウインクを描画。下に色ソースを追加し、合成結果の四隅に元の色が残ることも確認 |

## Soul2D から nijilive への受け渡し

[Soul2D](https://github.com/geekjapan/Soul2D/blob/00fdc68ff26a20fdc5908442bc543cc75d648ee3/doc/commands.md#L83-L111) で「こはく」の PNG 19 枚から編集用の `.inx` を作り、既定の設定で `.inp` に書き出しました。[#145](https://github.com/geekjapan/Soul2D/issues/145) の[修正後](https://github.com/geekjapan/Soul2D/pull/146)は、旧版で画像の読み込みに失敗した単色画像 6 サイズと「こはく」の全 7 件で、書き出した INP をそのまま [nijilive](https://github.com/nijigenerate/nijilive/tree/87ca86cfd8cb9d777b123bfe7f291f11f32dac1f) で読み込めました。

「こはく」は INX の画像 19 枚が INP では 5 枚にまとまり、19 パーツすべてでメッシュの頂点座標と対応する画像領域の画素が一致しました。nijilive の OpenGL 描画で INX と INP を比較すると、400 × 480 と 800 × 960 の両方で、透明度を含む全画素が一致しました。Soul2D でも 400 × 480 で両形式の静止画が一致しました。

読み込みとパーツ数は、[Soul2D の検証スクリプト](https://github.com/geekjapan/Soul2D/blob/00fdc68ff26a20fdc5908442bc543cc75d648ee3/tools/verify-inp-nijilive.sh) で再確認できます。今回の入力は静止画のレイヤーです。AIVTuber での直接再生は未対応で、口や目の動きと OBS への出力は未確認です。

## YouTube 配信の検証

Node.js 26.15.1 と macOS で、実際の OBS Studio を隔離したプロファイルで起動しました。YouTube API はテスト用の応答を使い、映像と音声の送信先は同じ Mac の RTMP 受信プロセスに限定しました。

- **実際に動かした部分**　Apple の端末内モデルで挨拶と質問に返答し、Kyoko の合成音声でアバターの口を動かしました。OBS WebSocket で専用シーンを確認し、送信を開始・停止しました。受信した 1280 × 720 の映像に挨拶、首かしげ、字幕が入り、AAC ステレオ1トラックに2件の発話を確認しました。専用音声を OBS でミュートすると自動応答が止まり、ミュート解除と設定の再確認後に手動で再開できました。
- **模擬した部分**　Google の同意とトークン応答、チャンネル一覧、配信枠と送信先の作成・紐付け、YouTube の状態遷移、コメントの配信を模擬しました。ローカルの OAuth コールバックは実際の HTTP 通信を使います。
- **未実施**　実チャンネルでの OAuth、配信枠作成、ストリームとの紐付け、YouTube 側の受信・公開・終了、実際の視聴者コメントから別端末に映像と音声が届くまでの確認は未実施です。

## 検証に使った代替入力と未確認の項目

- See-through は `optimized/info.json` と切り出した PNG の形式を再現して座標、左右、欠損時の扱いを確認しました。GPU での画像分割と隠れた部分の補完は未実行です。
- UniVRM と lilToon はパッケージのパス、識別子、シェーダー名を照合しました。Unity Editor でのコンパイル、インポート、見た目は未確認です。
- XR Animator と VMagicMirror の実アプリ、物理カメラとマイク、Windows の Persona Engine と Spout2 の組み合わせは未確認です。
- OpenAI 互換 API と VTube Studio は模擬応答で確認しました。AIRI の実際のステージ、AITuberKit 側の読み上げと YouTube 連携、VCClient の音声モデルを使った声質変換は未確認です。
- OS ごとのローカル音声の有無、任意のモデルの互換性、長時間の配信性能は未確認です。

## 再実行する

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
npm run test:live
```

`npm run test:live` は配信者の操作、同意画面からの戻り、配信枠、送出、チャット、終了をローカルで検証します。Google、YouTube、応答モデル、OBS の接続先はテスト用です。実チャンネルや起動中の OBS は操作しません。macOS 以外では Kyoko の再生と専用音声を使う試験をスキップします。

`npm test` はローカルの UDP 11573 と TCP 6121 を一時的に使います。Live2D Add Motion 未取得時はモーション試験をスキップします。`npm run test:browser` はカメラ用モデルがない場合はその初期化、macOS 以外では macOS 音声の確認をスキップします。

追加のモデルはブラウザテストの引数に指定できます。自分で用意したファイルを使ってください。

```sh
npm run test:browser -- local/avatar.mavatar local/avatar.psd local/Orbit.vrm upstream/TalkingHead/avatars/mpfb.glb
```

Python 3 と Pillow があれば `npm run test:layers` で See-through 形式からの変換を確認できます。顔追跡の再現には、前を向いた顔が写る短い YUV4MPEG2 動画、uv、OpenSeeFace、MediaPipe のモデルが必要です。実カメラは使用しません。

```sh
npm run camera
git submodule update --init --depth=1 -- upstream/OpenSeeFace
npm run test:trackers -- local/face.y4m
```

OpenSeeFace では OpenCV 5.1 と NumPy 2.5 の組み合わせで奥行き推定時に配列の形状エラーが出たため、`npm run osf` は動作を確認した OpenCV 4.11 と NumPy 1.26 などを指定しています。
