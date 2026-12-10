// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/vfx/vfxList.mjs) for umakamon2. Not modified.

// vfxList.mjs
//
// VFXの番号とファイルの対応表。番号は 0〜31。CONT-W(Switch Bankモード)からは bank×4 + スイッチ(左から0〜3) で選ぶ。
// VFXを足すときは、このフォルダ(libs/vfx/)にファイルを置いて、ここに1行足す。
// 載っていない番号は、start()しても何も起きない。
// ファイルの書き方は sample.mjs を参照。

export const VFX_MAX = 32;

// stop() (Note Off)のあと、消えるまでのフェードアウトの長さ(秒)
export const VFX_FADE_SEC = 8;

// 1つの番号のVFXを同時に出せる数(フェードアウト中のものも数える)。超えるときは一番古いものをすぐに消す
export const VFX_INSTANCE_MAX = 16;

export const VFX_LIST = {
  0: "scene.mjs",
  1: "line.mjs",
  2: "fish.mjs",
  3: "circles.mjs",
  4: "particles.mjs",
  5: "rings.mjs",
  6: "bars.mjs",
  7: "testOrbit.mjs",
  8: "news.mjs",
  9: "drive.mjs",
  10: "march.mjs",
  11: "mono.mjs",
  12: "ripple.mjs",
  13: "castle.mjs"
};
