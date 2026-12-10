// rgvfx-config.mjs
// umakamon2 center app : which RG VFX to load and show
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// RG の VFX(/dependencies/rg/vfx/)のうち、このアプリで使うものを決める。
// VFX のファイルと表(vfxList.mjs)は RG から読むが、合うもの・合わないものがあるので、読み込むものはここで絞る。
// ここに書いていない VFX は、読み込まない(RG 側で VFX が増えても、ここに足すまでは何も変わらない)。
//
// 書き方: RG の表(vfxList.mjs)の番号か、ファイル名。どちらでもよい。
//   番号     … RG 側で番号を付け替えると、別の VFX を指すようになる
//   ファイル名 … 番号が変わっても同じ VFX を指す(おすすめ)
//   例: export const RGVFX_USE = ["rings.mjs", "particles.mjs", 12];

// 読み込む VFX(使えるようにするもの)。空なら、何も読み込まない
export const RGVFX_USE = [];

// 曲が鳴っている間に出す VFX。RGVFX_USE に書いていなくても、ここに書いたものは読み込む
export const RGVFX_SONG = [];

// 確認用: URL に ?rgvfx=5 や ?rgvfx=5,rings.mjs を付けると、その VFX を読み込んで、曲の間に出す(RGVFX_SONG の代わり)。
// ?rgvfx=all は、RG の表の VFX を全部読み込む(出すものは RGVFX_SONG のまま)

// ?rgvfx= の値を、番号とファイル名の並びにする。無ければ null
export function parseRgVfxParam(str){
  if((str == null) || (str == "")) return null;
  let out = [];
  let parts = String(str).split(",");
  for(let cnt=0;cnt<parts.length;cnt++){
    let v = parts[cnt].trim();
    if(v == "") continue;
    out.push(/^[0-9]+$/.test(v)? Number(v) : v);
  }
  return out;
}

// RG の表 list = {番号: ファイル名} から、want(番号かファイル名の並び)に当たるものだけを残した表を返す。
// want に "all" があれば、全部
export function pickRgVfx(list, want){
  let out = {};
  if((list == null) || !Array.isArray(want)) return out;
  let all = (want.indexOf("all") >= 0);
  for(let key in list){
    if(all || (want.indexOf(Number(key)) >= 0) || (want.indexOf(list[key]) >= 0)) out[key] = list[key];
  }
  return out;
}

// want(番号かファイル名の並び)を、表 list の番号の並びにする(表に無いものは捨てる)
export function rgVfxNumbers(list, want){
  let out = [];
  if((list == null) || !Array.isArray(want)) return out;
  for(let cnt=0;cnt<want.length;cnt++){
    for(let key in list){
      if(((Number(key) === want[cnt]) || (list[key] === want[cnt])) && (out.indexOf(Number(key)) < 0)) out.push(Number(key));
    }
  }
  return out;
}
