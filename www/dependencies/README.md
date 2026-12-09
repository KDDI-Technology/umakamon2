# dependencies

外部からコピーしたファイルの置き場所です。ここにあるファイルは本リポジトリで作成したものではありません。

| ファイル | 出どころ | ライセンス・著作権 |
| --- | --- | --- |
| `pixi-v8-webworker.min.mjs` | [PixiJS](https://pixijs.com) v8.6.6 の Web Worker 用ビルド（無改変） | MIT License (PixiJS) |
| `mediapipe-models/blaze_face_short_range.tflite` | [MediaPipe Face Detector](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector) のモデル（float16、無改変） | Apache License 2.0 (Google) |

RG（TripArts Music）からコピーしたファイルを置く場合は、ファイルの先頭に `(C)2026 D.F.Mac. @TripArts Music` と記載します。

MediaPipe Tasks Vision の本体（`/dependencies/mediapipe/`）は npm の `@mediapipe/tasks-vision`（Apache License 2.0）を `node_modules` から配っています。
