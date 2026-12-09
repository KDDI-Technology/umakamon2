// controller-map.mjs
// umakamon2 center app : which picture set each input shows
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 入力(コントローラー)ごとに、押したときに出す絵のセットを決める。
// セットは animation-center-worker.mjs の SETS にある("nagasaki" = 長崎の食べもの / "sushi" = 寿司)。
// 割り当てを変えるときは、ここだけを書き換える。

const controllerMap = {
  gamepad: "nagasaki",   // USBゲームパッド
  onebtn: "nagasaki",    // 1ボタンMIDIコントローラー
  sponge: "nagasaki",    // カステラ(スポンジ)コントローラー
  key0: "nagasaki",      // キーボードの 0(テスト発火)
  key2: "sushi"          // キーボードの 2(寿司のテスト発火)
};

export default controllerMap;
