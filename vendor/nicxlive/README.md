# nicxlive の Web 版

AIVTuber は [nicxlive](https://github.com/nijigenerate/nicxlive/tree/6ff544470b0f851ab998d8a12220aa750dac0d6b) の WebAssembly と WebGL 2 バックエンドを INX / INP の選択時に読み込みます。描画に必要なファイルはすべてローカルから読み込みます。再配布条件は同梱の [BSD 2-Clause License](LICENSE) を参照してください。

[公式の nightly 配布](https://github.com/nijigenerate/nicxlive/releases/tag/nightly) は差し替わるため、2026-09-03 UTC に公開された個別のファイルを使います。配布時のタグが指すコミットは `6ff544470b0f851ab998d8a12220aa750dac0d6b` です。

| ファイル | 取得元 | SHA-256 |
| --- | --- | --- |
| `nicxlive.wasm` | [配布物 542342132](https://api.github.com/repos/nijigenerate/nicxlive/releases/assets/542342132) をそのまま使用 | `3d64ab50dd1ac9f3926302837270e7fa029d338d39869e63e50370ce906388f7` |
| `nicxlive.js` の原本 | [配布物 542342134](https://api.github.com/repos/nijigenerate/nicxlive/releases/assets/542342134) | `12c9f7c7d41c60303a90b090cb19bd630f1b0905e018bd19d10795d913e8c6d2` |
| `nicxlive.js` の同梱版 | 下記の ES モジュール化後 | `d58d03b95009e325d838bca9f47b3c375792e3d6586d9bfc75cdaf29d8e9ebe0` |
| `webgl_backend.js` | [同じコミットのソース](https://github.com/nijigenerate/nicxlive/blob/6ff544470b0f851ab998d8a12220aa750dac0d6b/webgl_backend/webgl_backend.js) をそのまま使用 | `370dee27111a6b61c3fb50bdfa4f9ad49cf4e07f3de281e94740785b12856233` |

## JavaScript の変更を再現する

モデルの切り替え中は、現在の描画を続けながら次のモデルを検査します。終了処理が別の描画に影響しないよう、ブラウザ向けの初期化をインスタンスごとに実行します。Node.js 専用のファイル読み込みと乱数取得の分岐を取り除き、起動完了後の Module を返します。

上の配布物 542342134 を `Accept: application/octet-stream` で取得し、作業用フォルダに `original.js` として保存します。次のコードをそのフォルダで実行すると、結果を同梱版のハッシュと照合できます。

```python
import hashlib
import re
from pathlib import Path

original = Path('original.js').read_bytes()
assert hashlib.sha256(original).hexdigest() == '12c9f7c7d41c60303a90b090cb19bd630f1b0905e018bd19d10795d913e8c6d2'
s = original.decode().strip()
start = s.index('var ENVIRONMENT_IS_WEB')
node = s.index('if(ENVIRONMENT_IS_NODE){var fs=')
web = s.index('if(ENVIRONMENT_IS_WEB||ENVIRONMENT_IS_WORKER)', node)
s = s[start:node] + s[web:]
s = re.sub('var ENVIRONMENT_IS_NODE=[^;]+;', 'var ENVIRONMENT_IS_NODE=false;', s, count=1)
s = re.sub(r'if\(ENVIRONMENT_IS_NODE\)\{var nodeCrypto=[^}]+\}', '', s, count=1)
s = s.removesuffix('createWasm().then(()=>run());')
module = 'export default async function create(Module) {\n' + s + '\nawait createWasm()\nawait run()\nreturn Module\n}\n'
assert hashlib.sha256(module.encode()).hexdigest() == 'd58d03b95009e325d838bca9f47b3c375792e3d6586d9bfc75cdaf29d8e9ebe0'
Path('nicxlive.js').write_bytes(module.encode())
```
