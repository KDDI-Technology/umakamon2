// (C)2026 D.F.Mac. @TripArts Music
// Based on RG (ommf2024/2026/libs/vfx/vfxList.mjs). The list itself is umakamon2's own.

// vfxList.mjs
//
// VFXの番号とファイルの対応表(RG の vfxList.mjs と同じ形)。vfxHost.mjs と vfxController.mjs が読む。
// RG で作った VFX を取り込むときは、このフォルダへファイルをコピーして、ここに 1行足す(手順は README の「RG の VFX」)。
// 番号は RG と同じにしておくと、RG 側の説明と照らし合わせやすい。載っていない番号は、start()しても何も起きない。

export const VFX_MAX = 32;

// stop() のあと、消えるまでのフェードアウトの長さ(秒)
export const VFX_FADE_SEC = 8;

// 1つの番号のVFXを同時に出せる数(フェードアウト中のものも数える)。超えるときは一番古いものをすぐに消す
export const VFX_INSTANCE_MAX = 16;

export const VFX_LIST = {
  31: "sample.mjs"   // RG のひな形(動作確認用。?rgvfx=31 で出る)
};
