// controller-map.mjs
// umakamon2 center app : which picture set each input shows
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 入力(コントローラー)ごとに、押したときに出す絵のセットを決める。
// セットは animation-center-worker.mjs の SETS にある("nagasaki" = 長崎の食べもの / "sushi" = 寿司 / "taiko" = 太鼓)。
// 割り当てを変えるときは、ここだけを書き換える。

const controllerMap = {
  gamepad: "nagasaki",   // USBゲームパッド
  onebtn: "nagasaki",    // 1ボタンMIDIコントローラー
  piezo: "sushi",        // ピエゾのコントローラー(mi:muz piezo。何台つないでも寿司)
  taiko: "taiko",        // 太鼓(mimuz-link の taiko。何台つないでも太鼓)
  key0: "nagasaki",      // キーボードの 0(ファミコンのテスト発火。1ボタンも同じ動きなので、これで兼ねる)
  key9: "sushi",         // キーボードの 9(寿司のテスト発火)
  key6: "taiko"          // キーボードの 6(太鼓のテスト発火)
  // キーボードの 8(カステラのテスト発火)は、カステラと同じく spongeSet で決める(1台目の長崎の食べもの)。
  // キーボードの 7 はチキンのテスト発火(絵のセットは使わない)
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

// 押したときに絵を出す場所(zone)。つながっているコントローラーの種類の数だけ、画面を左から分ける
// (となりとは重なる。animation-center-worker.mjs の ZONE_*)。
//   4つ: ファミコンのコントローラー(USBゲームパッド) / カステラ / 寿司(ピエゾ) / 1ボタン
//   3つ: カステラを中央にし、残りの 2つを上の順で左右に置く(例: ファミコンが無ければ 寿司 / カステラ / 1ボタン)
//        カステラが無いときは、上の順のまま
//   2つ: 上の順で左右に 2分割 / 1つ: 中央
// 展示ではファミコンのコントローラーは予備なので、ふだんは 3つ(寿司 / カステラ / 1ボタン)になる。
// チキンは、これまでどおり画面の中央に出す(ここでは決めない)。
// 太鼓は場所を持たない(画面の外から外へ横切る。animation-center-worker.mjs の FLY_*)ので、ここの並びには入れない
const KIND_ORDER = ["gamepad", "sponge", "piezo", "onebtn"];
const CENTER_KIND = "sponge";   // 3つのときに中央に置く種類
const KINDS = {
  gamepad: "gamepad",
  onebtn: "onebtn",
  key0: "gamepad",   // テスト発火(ファミコン)は、ファミコンのコントローラーの場所
  key9: "piezo",     // テスト発火(寿司)は、寿司の場所
  key8: "sponge"     // テスト発火(カステラ)は、カステラの場所
};
const SPONGE_KIND_PREFIX = SPONGE_PREFIX;   // カステラ(spongeMIDI)は、何台でもカステラの場所
const PIEZO_PREFIX = "mi:muz:piezo-";       // 寿司(mi:muz piezo)は、何台でも寿司の場所

const connected = {gamepad: false, sponge: false, piezo: false, onebtn: false};

// つながっているかを知らせる(index.html の接続の表示と同じところから呼ぶ)。kind: KIND_ORDER のどれか
export function setConnected(kind, on){
  if(!(kind in connected)) return;
  if(connected[kind] == (on === true)) return;
  connected[kind] = (on === true);
  console.log("zones: " + zoneOrder().join(" / "));
}

// いまの並び(左から)。extra: つながっていなくても入れる種類(テスト発火のときに使う)
export function zoneOrder(extra){
  let list = KIND_ORDER.filter((k) => connected[k] || (k === extra));
  if((list.length == 3) && (list.indexOf(CENTER_KIND) >= 0)){
    let rest = list.filter((k) => (k !== CENTER_KIND));
    list = [rest[0], CENTER_KIND, rest[1]];
  }
  return list;
}

function controllerKind(ctrl){
  if(typeof ctrl != "string") return null;
  if(ctrl in KINDS) return KINDS[ctrl];
  if(ctrl.startsWith(SPONGE_KIND_PREFIX)) return "sponge";
  if(ctrl.startsWith(PIEZO_PREFIX)) return "piezo";
  return null;
}

// ctrl: コントローラーの名前("gamepad" / "onebtn" / "key0" など / カステラ・ピエゾのデバイス名)
// 場所を {slot(左から 0〜), count(分ける数)} で返す。分からないときは undefined(画面の中央に出る)。
// つながっていない種類から届いたとき(テスト発火など)は、それもつながっているとした並びで決める
export function controllerZone(ctrl){
  let kind = controllerKind(ctrl);
  if(kind == null) return undefined;
  let list = zoneOrder(kind);
  return {slot: list.indexOf(kind), count: list.length};
}

export default controllerMap;
