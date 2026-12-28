# 検証範囲

初回統合の検証には Apple Silicon の Mac、Node.js 26、Playwright の Chromium、Blender 5.2、OBS Studio 33 を使用しました。上流の全ツールを一括起動するテストは含みません。

## 実行して確認したもの

| 対象 | 入力と確認内容 |
| --- | --- |
| スタジオ | 別プロセスの操作画面と配信用画面で表示、透過、表情、表示サイズ、再接続を確認。画面幅 320〜1440 px で横方向のはみ出しを確認 |
| 2D | 「こはく」を Iki でリギングし、保存した `.iki` を再読込。独自のレイヤーから作った `.mavatar` とテスト用 Still2Rig PSD を両画面で描画。不正な VRM への切り替え後も以前のモデルを保持 |
| 3D | Blender で15ボーンの「Orbit」を作成し、MCP アドオンでシーンを検査。VRM Add-on で書き出し、両画面に表示。TalkingHead の `mpfb.glb` も描画 |
| 顔追跡 | レンダリングした 3D の顔をテスト動画にして、MediaPipe と OpenSeeFace で顔を検出。OpenSeeFace の実プロセスから UDP で送った姿勢を配信用接続で受信 |
| VMC | 合成した OSC メッセージを UDP で送信。腕と脚の回転、Hips による全身表示、入力停止後の姿勢と画角の復帰を VRM で確認 |
| モーション | ウインクを1秒収録し、Live2D Add Motion で生成したファイルのカーブ数、終端、開眼度、笑顔の値を検査 |
| 会話 | Apple の端末内モデルで日本語応答を生成し、macOS の音声で再生。音量、字幕、停止、ローカル発話 API からの字幕専用出力を確認 |
| OBS | 生成したシーンを隔離したプロファイルで読み込み、ブラウザソースでウインクを描画。下に色ソースを追加し、合成結果の四隅に元の色が残ることも確認 |

## 検証に使った代替入力と未確認の項目

- See-through は `optimized/info.json` と切り出した PNG の形式を再現して座標、左右、欠損時の扱いを確認しました。GPU での画像分割と隠れた部分の補完は未実行です。
- UniVRM と lilToon はパッケージのパス、識別子、シェーダー名を照合しました。Unity Editor でのコンパイル、インポート、見た目は未確認です。
- XR Animator と VMagicMirror の実アプリ、物理カメラとマイク、Windows の Persona Engine と Spout2 の組み合わせは未確認です。
- AIRI は公式 SDK とテスト用 WebSocket サーバーを使いました。AITuberKit と OpenAI 互換 API は模擬 HTTP 応答で確認しました。VTube Studio と VCClient は模擬 WebSocket と仮想マイクで検証しました。各外部アプリの実際の応答、声質変換、配信先への接続は未確認です。
- OS ごとのローカル音声の有無、任意のモデルの互換性、長時間の配信性能は保証しません。実際の録画・配信は行っていません。

## 再実行する

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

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
