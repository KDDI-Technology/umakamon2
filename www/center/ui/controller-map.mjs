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
  piezo: "sushi",        // ピエゾのコントローラー(mi:muz piezo。何台つないでも寿司)
  key0: "nagasaki",      // キーボードの 0(テスト発火)
  key2: "sushi",         // キーボードの 2(寿司のテスト発火)
  key9: "sushi"          // キーボードの 9(同上)
};

// カステラ(スポンジ)コントローラー。2台を使い分ける(1台目 = 長崎の食べもの / 2台目 = 寿司)。
//
// どちらの台かは、MIDI のデバイス名 "spongeMIDI-<UID>" の UID で見分ける。
// ★ UID が分かったら、下の SPONGE_UIDS に書く(デバイス名は、つないだときにコンソールへ出る)。
//    例: const SPONGE_UIDS = {"0123456789A": "nagasaki", "0123456789B": "sushi"};
//
// UID を書いていない台は、SPONGE_ORDER の順に割り当てる:
// つながっている台(UID を書いた台を除く)をデバイス名の順に並べ、1番目・2番目… に当てる。
// 名前の順なので、同じ 2台なら、つなぐ順が変わっても割り当ては変わらない。
// (1台だけつないだときは、どちらの台でも 1番目になる)
const SPONGE_PREFIX = "spongeMIDI-";
const SPONGE_UIDS = {
};
const SPONGE_ORDER = ["nagasaki", "sushi"];

function spongeUid(device){
  if((typeof device != "string") || !device.startsWith(SPONGE_PREFIX)) return null;
  return device.slice(SPONGE_PREFIX.length);
}

// device: 叩かれた台のデバイス名 / devices: いまつながっている台のデバイス名の配列
// 絵のセットの名前を返す
export function spongeSet(device, devices){
  let uid = spongeUid(device);
  if((uid != null) && (uid in SPONGE_UIDS)) return SPONGE_UIDS[uid];
  let rest = [];
  if(Array.isArray(devices)){
    for(let cnt=0;cnt<devices.length;cnt++){
      let u = spongeUid(devices[cnt]);
      if((u != null) && (u in SPONGE_UIDS)) continue;
      if(rest.indexOf(devices[cnt]) < 0) rest.push(devices[cnt]);
    }
  }
  rest.sort();
  let idx = rest.indexOf(device);
  if(idx < 0) idx = 0;
  return SPONGE_ORDER[Math.min(idx, SPONGE_ORDER.length - 1)];
}

export default controllerMap;
