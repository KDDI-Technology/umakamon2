// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/fm7Synth.mjs) for umakamon2. Unmodified below this header.

// fm7Synth.mjs
//
// 2026版 FM7 (6-Operator 32-Algorithm) WebAssembly FM音源シンセサイザー ラッパー
//
// plan3 §18: MIDI は持たない。
// - ボイスは attack() が返す ID で指定する。ノート番号では指定しない。
// - ピッチは連続量(半音のfloat)。glide / bend / vibrato / 微分音はすべて pitch() と bend() で表す。
// - level() はボイスごとの音量(6つのEGの後段のVCA)。音色の時間変化はEGが作るので置き換えではない。
//
//   const v = synth.attack({ pitch: 60.5, level: 0.88, vel: 0.9, at: t, group: g });
//   synth.pitch(v, { to: 62, sec: 0.05, at: t1 });
//   synth.level(v, { to: 0.3, sec: 0.2, at: t2 });
//   synth.vib(v, { rateHz: 5.2, cents: 24, delay: 0.15, at: t });
//   synth.release(v, { at: t3 });

const DEB = false;

// 役割ごとの音量基準
const DEFAULT_GAIN_VALUE = {
  lead: 1.1,
  bass: 1.15,
  arp:  1.0,
  chord: 0.95
};
const DEFAULT_ROLE = "arp";

// §27: プリセットの音量を「単音のRMSが0.10」へ校正した分の埋め合わせ。
// クリップの後ろ(出力ノード)に掛けるので、これを上げても内部の歪みは増えない。
const POST_MAKEUP = 3.6;

// ---- 代表的 FM7 プリセット集 ----
// 各オペレータ: { coarse, fine, detune, outLevel, vSens, r1, r2, r3, r4, l1, l2, l3, l4 }
// OP1=0 .. OP6=5
//
// gain (§27): **そのプリセットの音量。WASM の masterGain として、内部のクリップより前に掛かる。**
// 6オペレータのFM音源は音色ごとに出力レベルが10倍以上違い、そのままでは
//   ・音色を変えると聴感の音量が変わる
//   ・和音では内部の f_clamp(±1) に当たって歪む(実測で最大58%のサンプル)
// という2つの問題が出る。そこで単音(C4 / vel 0.88 / 1秒)のRMSが 0.10 に揃うよう校正し、
// カテゴリごとの「最悪だが現実的な使い方」(chord=4声 / arp=2声 / lead・bass=単音)で
// ピークが 1.5 を超えないよう上限を掛けた値を入れている。
// 校正のやり直しは 2026/plan3.md §27 の手順を参照。
// 2026-12-05 ユーザー指摘「立ち上がりの遅い音をコードやリードで使うとリズムと合わない」: getAttackLead() 用。
// 音量が最大の半分に届くまでの時間(ms)。FM7 の EG は搬送波と変調波の組み合わせで決まり、値から計算しにくいので実測した
// (2026/tools/measure-onset.mjs。fm7.wasm で C4 を1音鳴らし、5ms ごとの RMS で測る)。ここに無い音色は 5ms 未満。
// プリセットの EG(r1/l1)を変えたら測り直すこと。
const FM7_ONSET_MS = {
  "DX BRASS (Classic FM Brass)": 5,
  "FULL STRINGS (Rich FM Strings)": 25,
  "WARM PAD (FM Warm Pad)": 85,
  "FLUTE (DX Flute)": 5,
  "SOFT PAD (Breathy Round)": 100,
  "MELLOW BRASS PAD (Soft Swell)": 10
};

export const FM7_PRESETS = [
  // 0: E.PIANO 1 (Classic FM7 Rhodes)
  {
    name: "E.PIANO 1 (DX Rhodes)", category: "chord", gain: 0.309,
    algorithm: 5, feedback: 3.5,
    reverb: { wet: 0.26, decay: 2.2, damping: 5200, predelay: 0.02 }, // Warm Rhodes Ambient
    ops: [
      // 2026-08-25 ユーザー指摘: FM7コードで音がピタッと止まる。原因はl3(NoteOn中に落ち着く
      // サステインレベル)が0だったため、コードを少し長く保持しただけで内部的に無音まで
      // 減衰しきってしまい、そこから離鍵しても(r4のリリースがあっても)聞こえる音が残っていなかった。
      // アタック(r1/l1)はそのまま、l3をl2の45%前後に引き上げ、r4(リリース)も遅くして
      // 離鍵後に自然に長く鳴り続けるようにした。
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 95, r2: 85, r3: 40, r4: 40, l1: 99, l2: 85, l3: 38, l4: 0 },  // OP1 (Carrier 1)
      { coarse: 1, fine: 0, detune: 2, outLevel: 80, vSens: 5, r1: 95, r2: 70, r3: 35, r4: 35, l1: 99, l2: 75, l3: 34, l4: 0 },  // OP2 (Mod 1)
      { coarse: 14,fine: 0, detune: -2,outLevel: 68, vSens: 6, r1: 99, r2: 90, r3: 20, r4: 35, l1: 99, l2: 60, l3: 27, l4: 0 },  // OP3 (Mod 2 - Tine Attack)
      { coarse: 1, fine: 0, detune: -1,outLevel: 94, vSens: 2, r1: 95, r2: 82, r3: 38, r4: 40, l1: 99, l2: 80, l3: 36, l4: 0 },  // OP4 (Carrier 2)
      { coarse: 1, fine: 0, detune: 3, outLevel: 78, vSens: 4, r1: 95, r2: 72, r3: 32, r4: 35, l1: 99, l2: 70, l3: 32, l4: 0 },  // OP5 (Mod 3)
      { coarse: 1, fine: 0, detune: 0, outLevel: 70, vSens: 3, r1: 95, r2: 65, r3: 30, r4: 30, l1: 99, l2: 65, l3: 29, l4: 0 }   // OP6 (FB)
    ]
  },
  // 1: E.PIANO 2 (Bright DX Piano)
  {
    name: "E.PIANO 2 (Bright Bell Piano)", category: "chord", gain: 0.241,
    algorithm: 5, feedback: 3.8,
    reverb: { wet: 0.32, decay: 2.8, damping: 7500, predelay: 0.025 }, // Sparkling Bright Plate
    ops: [
      // 2026-08-25: E.PIANO1と同じ理由でl3を引き上げ、r4を遅くした(アタックr1/l1は不変)。
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 96, r2: 86, r3: 45, r4: 45, l1: 99, l2: 88, l3: 40, l4: 0 },
      { coarse: 1, fine: 0, detune: 3, outLevel: 82, vSens: 6, r1: 96, r2: 75, r3: 35, r4: 40, l1: 99, l2: 78, l3: 35, l4: 0 },
      { coarse: 14,fine: 0, detune: 0, outLevel: 84, vSens: 7, r1: 99, r2: 92, r3: 25, r4: 40, l1: 99, l2: 65, l3: 29, l4: 0 },
      { coarse: 1, fine: 0, detune: -2,outLevel: 95, vSens: 2, r1: 96, r2: 84, r3: 42, r4: 45, l1: 99, l2: 82, l3: 37, l4: 0 },
      { coarse: 3, fine: 0, detune: 2, outLevel: 82, vSens: 5, r1: 96, r2: 78, r3: 30, r4: 40, l1: 99, l2: 72, l3: 32, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 80, vSens: 4, r1: 96, r2: 70, r3: 30, r4: 35, l1: 99, l2: 70, l3: 32, l4: 0 }
    ]
  },
  // 2: CLAV 1 (Funk Clavinet)
  {
    name: "CLAV 1 (Funk Clavinet)", category: "lead", gain: 1.381,
    algorithm: 1, feedback: 6.5,
    reverb: { wet: 0.12, decay: 0.8, damping: 4000, predelay: 0.01 }, // Tight Funk Room
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 99, r2: 85, r3: 60, r4: 75, l1: 99, l2: 70, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: 2, outLevel: 88, vSens: 5, r1: 99, r2: 78, r3: 50, r4: 70, l1: 99, l2: 65, l3: 0, l4: 0 },
      { coarse: 3, fine: 0, detune: -1,outLevel: 84, vSens: 4, r1: 99, r2: 82, r3: 45, r4: 70, l1: 99, l2: 60, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 80, vSens: 3, r1: 99, r2: 80, r3: 40, r4: 65, l1: 99, l2: 55, l3: 0, l4: 0 },
      { coarse: 4, fine: 0, detune: 1, outLevel: 75, vSens: 4, r1: 99, r2: 75, r3: 35, r4: 60, l1: 99, l2: 50, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: 0, outLevel: 78, vSens: 5, r1: 99, r2: 85, r3: 30, r4: 60, l1: 99, l2: 60, l3: 0, l4: 0 }
    ]
  },
  // 3: TUB BELLS (Tubular Bells)
  {
    name: "TUB BELLS (Tubular Bells)", category: "arp", gain: 0.259,
    algorithm: 5, feedback: 5.0,
    reverb: { wet: 0.48, decay: 3.6, damping: 8000, predelay: 0.03 }, // Cathedral Bell Echo
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 99, r2: 65, r3: 30, r4: 35, l1: 99, l2: 70, l3: 0, l4: 0 },
      { coarse: 3, fine: 50,detune: 3, outLevel: 88, vSens: 5, r1: 99, r2: 58, r3: 25, r4: 30, l1: 99, l2: 60, l3: 0, l4: 0 },
      { coarse: 7, fine: 20,detune: -2,outLevel: 80, vSens: 6, r1: 99, r2: 70, r3: 15, r4: 30, l1: 99, l2: 50, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: -1,outLevel: 92, vSens: 2, r1: 99, r2: 62, r3: 28, r4: 35, l1: 99, l2: 68, l3: 0, l4: 0 },
      { coarse: 5, fine: 10,detune: 2, outLevel: 84, vSens: 4, r1: 99, r2: 55, r3: 22, r4: 30, l1: 99, l2: 55, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: 0, outLevel: 75, vSens: 3, r1: 99, r2: 50, r3: 20, r4: 25, l1: 99, l2: 50, l3: 0, l4: 0 }
    ]
  },
  // 4: MARIMBA (DX Marimba)
  {
    name: "MARIMBA (DX Marimba)", category: "arp", gain: 0.509,
    algorithm: 5, feedback: 4.0,
    reverb: { wet: 0.20, decay: 1.2, damping: 4500, predelay: 0.015 }, // Warm Wooden Studio
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 99, r2: 78, r3: 50, r4: 60, l1: 99, l2: 50, l3: 0, l4: 0 },
      { coarse: 4, fine: 0, detune: 0, outLevel: 86, vSens: 6, r1: 99, r2: 85, r3: 40, r4: 60, l1: 99, l2: 30, l3: 0, l4: 0 },
      { coarse: 10,fine: 0, detune: 2, outLevel: 78, vSens: 7, r1: 99, r2: 95, r3: 20, r4: 60, l1: 99, l2: 15, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 1, outLevel: 90, vSens: 3, r1: 99, r2: 75, r3: 48, r4: 60, l1: 99, l2: 45, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 75, vSens: 4, r1: 99, r2: 80, r3: 35, r4: 55, l1: 99, l2: 25, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 70, vSens: 3, r1: 99, r2: 75, r3: 30, r4: 50, l1: 99, l2: 20, l3: 0, l4: 0 }
    ]
  },
  // 5: SOLID BASS (LatelyBass / TX81Z Classic)
  {
    name: "SOLID BASS (LatelyBass / TX81Z)", category: "bass", gain: 1.388,
    algorithm: 1, feedback: 6.8,
    reverb: { wet: 0.05, decay: 0.6, damping: 2500, predelay: 0.005 }, // Tight Dry Bass
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 99, r2: 88, r3: 65, r4: 75, l1: 99, l2: 82, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 2, outLevel: 88, vSens: 4, r1: 99, r2: 82, r3: 55, r4: 70, l1: 99, l2: 70, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: -1,outLevel: 84, vSens: 5, r1: 99, r2: 78, r3: 45, r4: 70, l1: 99, l2: 60, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: 0, outLevel: 78, vSens: 4, r1: 99, r2: 75, r3: 40, r4: 65, l1: 99, l2: 50, l3: 0, l4: 0 },
      { coarse: 0, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 92, vSens: 6, r1: 99, r2: 90, r3: 30, r4: 60, l1: 99, l2: 65, l3: 0, l4: 0 }
    ]
  },
  // 6: SLAP BASS (FM Slap Bass)
  {
    name: "SLAP BASS (FM Slap Bass)", category: "bass", gain: 0.846,
    algorithm: 5, feedback: 6.2,
    reverb: { wet: 0.08, decay: 0.7, damping: 3000, predelay: 0.005 },
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 99, r2: 84, r3: 60, r4: 72, l1: 99, l2: 75, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: 1, outLevel: 90, vSens: 6, r1: 99, r2: 80, r3: 45, r4: 68, l1: 99, l2: 60, l3: 0, l4: 0 },
      { coarse: 6, fine: 0, detune: 2, outLevel: 82, vSens: 7, r1: 99, r2: 92, r3: 20, r4: 68, l1: 99, l2: 30, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 95, vSens: 2, r1: 99, r2: 80, r3: 58, r4: 72, l1: 99, l2: 70, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: -2,outLevel: 85, vSens: 5, r1: 99, r2: 75, r3: 40, r4: 65, l1: 99, l2: 55, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: 0, outLevel: 86, vSens: 6, r1: 99, r2: 85, r3: 25, r4: 60, l1: 99, l2: 50, l3: 0, l4: 0 }
    ]
  },
  // 7: DX BRASS (Classic FM Brass)
  {
    name: "DX BRASS (Classic FM Brass)", category: "lead", gain: 0.115,
    algorithm: 5, feedback: 6.0,
    reverb: { wet: 0.32, decay: 2.2, damping: 6000, predelay: 0.02 }, // Brass Hall
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 82, r2: 85, r3: 88, r4: 65, l1: 99, l2: 92, l3: 92, l4: 0 },
      { coarse: 1, fine: 0, detune: 2, outLevel: 86, vSens: 5, r1: 78, r2: 80, r3: 82, r4: 60, l1: 99, l2: 85, l3: 85, l4: 0 },
      { coarse: 2, fine: 0, detune: -1,outLevel: 78, vSens: 6, r1: 80, r2: 82, r3: 80, r4: 60, l1: 99, l2: 80, l3: 80, l4: 0 },
      { coarse: 1, fine: 0, detune: -2,outLevel: 96, vSens: 2, r1: 82, r2: 85, r3: 88, r4: 65, l1: 99, l2: 90, l3: 90, l4: 0 },
      { coarse: 1, fine: 0, detune: 1, outLevel: 84, vSens: 4, r1: 78, r2: 80, r3: 82, r4: 60, l1: 99, l2: 82, l3: 82, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 82, vSens: 5, r1: 78, r2: 80, r3: 80, r4: 55, l1: 99, l2: 80, l3: 80, l4: 0 }
    ]
  },
  // 8: FULL STRINGS (Rich FM Strings)
  {
    name: "FULL STRINGS (Rich FM Strings)", category: "chord", gain: 0.096,
    algorithm: 16, feedback: 3.5,
    reverb: { wet: 0.48, decay: 3.8, damping: 6500, predelay: 0.03 }, // Symphonic Concert Hall
    ops: [
      // 2026-08-25: 元々l3≈l2で保持中の減衰は少ないため、r4(リリース)だけ遅くして
      // 離鍵後の余韻を伸ばす(アタックr1/l1は不変)。
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 65, r2: 75, r3: 90, r4: 43, l1: 99, l2: 95, l3: 95, l4: 0 },
      { coarse: 1, fine: 0, detune: 3, outLevel: 95, vSens: 2, r1: 65, r2: 75, r3: 90, r4: 43, l1: 99, l2: 95, l3: 95, l4: 0 },
      { coarse: 2, fine: 0, detune: -2,outLevel: 80, vSens: 3, r1: 62, r2: 72, r3: 85, r4: 40, l1: 99, l2: 88, l3: 88, l4: 0 },
      { coarse: 2, fine: 0, detune: 2, outLevel: 92, vSens: 2, r1: 65, r2: 75, r3: 90, r4: 43, l1: 99, l2: 95, l3: 95, l4: 0 },
      { coarse: 1, fine: 0, detune: -3,outLevel: 82, vSens: 4, r1: 60, r2: 70, r3: 82, r4: 38, l1: 99, l2: 85, l3: 85, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 84, vSens: 4, r1: 60, r2: 70, r3: 82, r4: 38, l1: 99, l2: 85, l3: 85, l4: 0 }
    ]
  },
  // 9: WARM PAD (FM Warm Pad)
  {
    name: "WARM PAD (FM Warm Pad)", category: "chord", gain: 0.181,
    algorithm: 32, feedback: 3.0,
    reverb: { wet: 0.58, decay: 4.8, damping: 5500, predelay: 0.04 }, // Cosmic Deep Space
    ops: [
      // 2026-08-25: FULL STRINGSと同じ理由でr4だけ遅くした(アタックr1/l1は不変)。
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 55, r2: 70, r3: 92, r4: 36, l1: 99, l2: 95, l3: 95, l4: 0 },
      { coarse: 1, fine: 0, detune: 4, outLevel: 94, vSens: 2, r1: 52, r2: 68, r3: 90, r4: 36, l1: 99, l2: 92, l3: 92, l4: 0 },
      { coarse: 2, fine: 0, detune: -3,outLevel: 90, vSens: 2, r1: 58, r2: 72, r3: 92, r4: 36, l1: 99, l2: 90, l3: 90, l4: 0 },
      { coarse: 2, fine: 0, detune: 3, outLevel: 88, vSens: 2, r1: 54, r2: 70, r3: 90, r4: 36, l1: 99, l2: 88, l3: 88, l4: 0 },
      { coarse: 4, fine: 0, detune: -2,outLevel: 75, vSens: 3, r1: 60, r2: 75, r3: 88, r4: 36, l1: 99, l2: 80, l3: 80, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 82, vSens: 3, r1: 50, r2: 65, r3: 88, r4: 33, l1: 99, l2: 85, l3: 85, l4: 0 }
    ]
  },
  // 10: FLUTE (DX Flute)
  {
    name: "FLUTE (DX Flute)", category: "lead", gain: 0.122,
    algorithm: 5, feedback: 4.5,
    reverb: { wet: 0.36, decay: 2.4, damping: 6000, predelay: 0.02 }, // Airy Flute Echo
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 85, r2: 80, r3: 90, r4: 65, l1: 99, l2: 90, l3: 90, l4: 0 },
      { coarse: 1, fine: 0, detune: 2, outLevel: 72, vSens: 5, r1: 82, r2: 78, r3: 85, r4: 60, l1: 99, l2: 80, l3: 80, l4: 0 },
      { coarse: 2, fine: 0, detune: 0, outLevel: 65, vSens: 6, r1: 95, r2: 85, r3: 40, r4: 60, l1: 99, l2: 50, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: -1,outLevel: 90, vSens: 3, r1: 85, r2: 80, r3: 90, r4: 65, l1: 99, l2: 88, l3: 88, l4: 0 },
      { coarse: 1, fine: 0, detune: 1, outLevel: 68, vSens: 4, r1: 80, r2: 75, r3: 82, r4: 60, l1: 99, l2: 75, l3: 75, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 70, vSens: 4, r1: 80, r2: 75, r3: 80, r4: 55, l1: 99, l2: 75, l3: 75, l4: 0 }
    ]
  },
  // 11: HARMONICA (DX Harmonica)
  {
    name: "HARMONICA (DX Harmonica)", category: "lead", gain: 0.161,
    algorithm: 1, feedback: 6.0,
    reverb: { wet: 0.30, decay: 2.0, damping: 5500, predelay: 0.02 },
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 92, r2: 85, r3: 90, r4: 70, l1: 99, l2: 90, l3: 90, l4: 0 },
      { coarse: 2, fine: 0, detune: 2, outLevel: 88, vSens: 4, r1: 90, r2: 82, r3: 85, r4: 65, l1: 99, l2: 85, l3: 85, l4: 0 },
      { coarse: 3, fine: 0, detune: -2,outLevel: 84, vSens: 5, r1: 88, r2: 80, r3: 82, r4: 65, l1: 99, l2: 80, l3: 80, l4: 0 },
      { coarse: 1, fine: 0, detune: 1, outLevel: 78, vSens: 3, r1: 88, r2: 80, r3: 80, r4: 60, l1: 99, l2: 78, l3: 78, l4: 0 },
      { coarse: 4, fine: 0, detune: 0, outLevel: 75, vSens: 4, r1: 85, r2: 78, r3: 75, r4: 58, l1: 99, l2: 75, l3: 75, l4: 0 },
      { coarse: 2, fine: 0, detune: 0, outLevel: 82, vSens: 5, r1: 88, r2: 82, r3: 78, r4: 60, l1: 99, l2: 80, l3: 80, l4: 0 }
    ]
  },
  // 12: KOTO (FM Koto / Harp)
  {
    name: "KOTO (FM Koto / Harp)", category: "arp", gain: 0.481,
    algorithm: 5, feedback: 6.5,
    reverb: { wet: 0.40, decay: 3.2, damping: 7000, predelay: 0.025 }, // Resonant Oriental Hall
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 99, r2: 75, r3: 40, r4: 55, l1: 99, l2: 60, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: 3, outLevel: 88, vSens: 6, r1: 99, r2: 85, r3: 30, r4: 50, l1: 99, l2: 45, l3: 0, l4: 0 },
      { coarse: 7, fine: 0, detune: -2,outLevel: 80, vSens: 7, r1: 99, r2: 95, r3: 15, r4: 50, l1: 99, l2: 25, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: -1,outLevel: 90, vSens: 3, r1: 99, r2: 72, r3: 38, r4: 55, l1: 99, l2: 55, l3: 0, l4: 0 },
      { coarse: 3, fine: 0, detune: 1, outLevel: 82, vSens: 5, r1: 99, r2: 80, r3: 28, r4: 50, l1: 99, l2: 40, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 85, vSens: 5, r1: 99, r2: 88, r3: 22, r4: 45, l1: 99, l2: 45, l3: 0, l4: 0 }
    ]
  },
  // 13: SITAR (FM Sitar)
  {
    name: "SITAR (FM Sitar)", category: "arp", gain: 0.765,
    algorithm: 1, feedback: 6.8,
    reverb: { wet: 0.38, decay: 3.0, damping: 7000, predelay: 0.025 },
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 99, r2: 72, r3: 45, r4: 55, l1: 99, l2: 65, l3: 0, l4: 0 },
      { coarse: 3, fine: 20,detune: 2, outLevel: 92, vSens: 5, r1: 99, r2: 78, r3: 40, r4: 50, l1: 99, l2: 60, l3: 0, l4: 0 },
      { coarse: 5, fine: 0, detune: -3,outLevel: 86, vSens: 6, r1: 99, r2: 82, r3: 35, r4: 50, l1: 99, l2: 50, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 80, vSens: 4, r1: 99, r2: 75, r3: 35, r4: 45, l1: 99, l2: 45, l3: 0, l4: 0 },
      { coarse: 7, fine: 0, detune: 1, outLevel: 82, vSens: 6, r1: 99, r2: 88, r3: 25, r4: 45, l1: 99, l2: 40, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: 0, outLevel: 90, vSens: 6, r1: 99, r2: 85, r3: 25, r4: 40, l1: 99, l2: 50, l3: 0, l4: 0 }
    ]
  },
  // 14: CRYSTAL FX (Atmosphere Bell)
  {
    name: "CRYSTAL FX (Atmosphere Bell)", category: "arp", gain: 0.234,
    algorithm: 5, feedback: 6.0,
    reverb: { wet: 0.65, decay: 5.5, damping: 9000, predelay: 0.05 }, // Infinite Crystal Shimmer
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 90, r2: 60, r3: 30, r4: 35, l1: 99, l2: 75, l3: 0, l4: 0 },
      { coarse: 7, fine: 50,detune: 3, outLevel: 85, vSens: 5, r1: 88, r2: 55, r3: 25, r4: 30, l1: 99, l2: 65, l3: 0, l4: 0 },
      { coarse: 11,fine: 0, detune: -2,outLevel: 80, vSens: 6, r1: 95, r2: 65, r3: 15, r4: 30, l1: 99, l2: 50, l3: 0, l4: 0 },
      { coarse: 2, fine: 0, detune: -1,outLevel: 94, vSens: 2, r1: 90, r2: 58, r3: 28, r4: 35, l1: 99, l2: 70, l3: 0, l4: 0 },
      { coarse: 3, fine: 20,detune: 2, outLevel: 82, vSens: 4, r1: 85, r2: 50, r3: 22, r4: 30, l1: 99, l2: 55, l3: 0, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 88, vSens: 4, r1: 85, r2: 52, r3: 20, r4: 25, l1: 99, l2: 60, l3: 0, l4: 0 }
    ]
  },
  // 15: SYNTH LEAD (Punchy FM Lead)
  {
    name: "SYNTH LEAD (Punchy FM Lead)", category: "lead", gain: 0.172,
    algorithm: 1, feedback: 6.5,
    reverb: { wet: 0.28, decay: 1.8, damping: 5000, predelay: 0.02 }, // Lead Space
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 98, r2: 85, r3: 88, r4: 70, l1: 99, l2: 85, l3: 85, l4: 0 },
      { coarse: 2, fine: 0, detune: 2, outLevel: 90, vSens: 5, r1: 98, r2: 82, r3: 80, r4: 65, l1: 99, l2: 80, l3: 80, l4: 0 },
      { coarse: 1, fine: 0, detune: -2,outLevel: 86, vSens: 4, r1: 98, r2: 80, r3: 78, r4: 65, l1: 99, l2: 75, l3: 75, l4: 0 },
      { coarse: 3, fine: 0, detune: 1, outLevel: 80, vSens: 4, r1: 98, r2: 78, r3: 75, r4: 60, l1: 99, l2: 70, l3: 70, l4: 0 },
      { coarse: 2, fine: 0, detune: 0, outLevel: 78, vSens: 5, r1: 98, r2: 75, r3: 72, r4: 58, l1: 99, l2: 68, l3: 68, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 85, vSens: 5, r1: 98, r2: 82, r3: 75, r4: 60, l1: 99, l2: 75, l3: 75, l4: 0 }
    ]
  },
  // 16: JAZZ ORGAN (Drawbar Tone Wheel)
  {
    name: "JAZZ ORGAN (Drawbar Tone Wheel)", category: "chord", gain: 0.217,
    algorithm: 32, feedback: 3.5,
    reverb: { wet: 0.28, decay: 1.8, damping: 4800, predelay: 0.015 }, // Rotary Club Ambience
    ops: [
      // 2026-08-25: l3=l2(パイプオルガンとして正しい、離鍵まで減衰しない)なのに
      // r4(リリース)が75と速すぎて離鍵直後にほぼ即断していた。r4だけ遅くする(他は不変)。
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 1, r1: 99, r2: 99, r3: 99, r4: 40, l1: 99, l2: 99, l3: 99, l4: 0 }, // 8' (Fundamental)
      { coarse: 2, fine: 0, detune: 1, outLevel: 86, vSens: 1, r1: 99, r2: 99, r3: 99, r4: 40, l1: 99, l2: 99, l3: 99, l4: 0 }, // 4' (2nd harmonic)
      { coarse: 3, fine: 0, detune: 0, outLevel: 76, vSens: 1, r1: 99, r2: 99, r3: 99, r4: 40, l1: 99, l2: 99, l3: 99, l4: 0 }, // 2-2/3' (3rd harmonic)
      { coarse: 4, fine: 0, detune: -1,outLevel: 82, vSens: 1, r1: 99, r2: 99, r3: 99, r4: 40, l1: 99, l2: 99, l3: 99, l4: 0 }, // 2' (4th harmonic)
      { coarse: 6, fine: 0, detune: 0, outLevel: 68, vSens: 1, r1: 99, r2: 99, r3: 99, r4: 40, l1: 99, l2: 99, l3: 99, l4: 0 }, // 1-1/3' (6th harmonic)
      { coarse: 8, fine: 0, detune: 2, outLevel: 60, vSens: 1, r1: 99, r2: 99, r3: 99, r4: 40, l1: 99, l2: 99, l3: 99, l4: 0 }  // 1' (8th harmonic)
    ]
  },
  // 17: PERC ORGAN (Percussive Rock Organ)
  {
    name: "PERC ORGAN (Percussive Rock Organ)", category: "chord", gain: 0.150,
    algorithm: 5, feedback: 3.6,
    reverb: { wet: 0.18, decay: 1.2, damping: 4000, predelay: 0.01 }, // Tight Rock Stage
    ops: [
      // 2026-08-25: "Click" op(l3=0の短い打撃音)は名前通りの意図的な演出なので不変。
      // 持続する"Carrier"/"Feedback warmth"層(l3≈l2)だけリリースを穏やかに遅くする。
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 99, r2: 95, r3: 95, r4: 55, l1: 99, l2: 96, l3: 96, l4: 0 }, // Carrier
      { coarse: 3, fine: 0, detune: 0, outLevel: 90, vSens: 6, r1: 99, r2: 88, r3: 35, r4: 65, l1: 99, l2: 30, l3: 0,  l4: 0 }, // Sharp Percussive Click
      { coarse: 2, fine: 0, detune: 1, outLevel: 88, vSens: 2, r1: 99, r2: 95, r3: 95, r4: 55, l1: 99, l2: 92, l3: 92, l4: 0 }, // Carrier 4'
      { coarse: 4, fine: 0, detune: 0, outLevel: 75, vSens: 4, r1: 99, r2: 90, r3: 40, r4: 65, l1: 99, l2: 40, l3: 0,  l4: 0 }, // Click 2
      { coarse: 1, fine: 0, detune: -1,outLevel: 90, vSens: 2, r1: 99, r2: 95, r3: 95, r4: 55, l1: 99, l2: 90, l3: 90, l4: 0 }, // Carrier sub
      { coarse: 1, fine: 0, detune: 0, outLevel: 72, vSens: 3, r1: 99, r2: 92, r3: 90, r4: 50, l1: 99, l2: 85, l3: 85, l4: 0 }  // Feedback warmth
    ]
  },
  // 18: HOUSE ORGAN (90s TX Club Organ)
  {
    name: "HOUSE ORGAN (90s TX Club Organ)", category: "chord", gain: 0.192,
    algorithm: 14, feedback: 3.8,
    reverb: { wet: 0.22, decay: 1.4, damping: 5500, predelay: 0.015 }, // 90s Club Reverb
    ops: [
      // 2026-08-25: "Punch Modulator"/"Hard transient"(l3=0)は意図的な演出なので不変。
      // 持続する層(l3>0)だけリリースを遅くする。
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 99, r2: 88, r3: 82, r4: 50, l1: 99, l2: 88, l3: 75, l4: 0 },
      { coarse: 2, fine: 0, detune: 1, outLevel: 86, vSens: 5, r1: 99, r2: 82, r3: 45, r4: 65, l1: 99, l2: 60, l3: 0,  l4: 0 }, // Punch Modulator
      { coarse: 1, fine: 0, detune: -1,outLevel: 94, vSens: 3, r1: 99, r2: 88, r3: 82, r4: 50, l1: 99, l2: 88, l3: 75, l4: 0 },
      { coarse: 4, fine: 0, detune: 0, outLevel: 78, vSens: 6, r1: 99, r2: 90, r3: 35, r4: 60, l1: 99, l2: 45, l3: 0,  l4: 0 }, // Hard transient
      { coarse: 2, fine: 0, detune: 2, outLevel: 86, vSens: 2, r1: 99, r2: 88, r3: 80, r4: 45, l1: 99, l2: 85, l3: 70, l4: 0 },
      { coarse: 1, fine: 0, detune: 0, outLevel: 75, vSens: 4, r1: 99, r2: 85, r3: 78, r4: 40, l1: 99, l2: 80, l3: 65, l4: 0 }
    ]
  },
  // 19: CHURCH ORGAN (Pipe / Cathedral Organ)
  {
    name: "CHURCH ORGAN (Pipe / Cathedral Organ)", category: "chord", gain: 0.187,
    algorithm: 32, feedback: 3.0,
    reverb: { wet: 0.65, decay: 5.2, damping: 7500, predelay: 0.04 }, // Monumental Cathedral
    ops: [
      // 2026-08-25: JAZZ ORGANと同じ理由でr4だけ遅くする(パイプが実際に鳴り止むまでの
      // 自然な余韻+reverbのdecay4.8sと合わせて、離鍵直後の"ピタッ"を無くす)。
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 1, r1: 95, r2: 98, r3: 99, r4: 42, l1: 99, l2: 99, l3: 99, l4: 0 }, // 8'
      { coarse: 1, fine: 0, detune: 3, outLevel: 95, vSens: 1, r1: 95, r2: 98, r3: 99, r4: 42, l1: 99, l2: 99, l3: 99, l4: 0 }, // 8' Detuned pipe
      { coarse: 2, fine: 0, detune: -2,outLevel: 90, vSens: 1, r1: 96, r2: 98, r3: 99, r4: 42, l1: 99, l2: 99, l3: 99, l4: 0 }, // 4'
      { coarse: 3, fine: 0, detune: 1, outLevel: 78, vSens: 1, r1: 96, r2: 98, r3: 99, r4: 42, l1: 99, l2: 99, l3: 99, l4: 0 }, // 2-2/3'
      { coarse: 4, fine: 0, detune: -1,outLevel: 84, vSens: 1, r1: 98, r2: 99, r3: 99, r4: 42, l1: 99, l2: 99, l3: 99, l4: 0 }, // 2'
      { coarse: 8, fine: 0, detune: 2, outLevel: 70, vSens: 1, r1: 98, r2: 99, r3: 99, r4: 42, l1: 99, l2: 99, l3: 99, l4: 0 }  // 1'
    ]
  },
  // ---- plan6 §11.7: 柔らかい音色(ユーザー指摘「FM7の音が金属音ばかりでうるさい。柔らかめの音も入れて」) ----
  // 既存のコード/ARP向けプリセットは、どれも高い倍率(×3〜×14)のオペレータで強く変調しているか、
  // 打撃音(Click)の層を持っていて、アタックのスペクトル重心が 2〜11kHz(C4)ある。
  // ここでは変調を1倍(と2倍)だけ・低いレベルに留め、フィードバックも0〜1.5にして、
  // アタックの重心を 0.3〜0.6kHz に抑えた(2026-12-04 計測。手順は §27 と同じ、gain も同じ方法で校正)。
  // 20: SOFT E.PIANO (Mellow Keys)
  {
    name: "SOFT E.PIANO (Mellow Keys)", category: "chord", gain: 0.231,
    algorithm: 5, feedback: 0,
    reverb: { wet: 0.30, decay: 2.4, damping: 3800, predelay: 0.02 }, // Soft Room
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 92, r2: 62, r3: 38, r4: 42, l1: 99, l2: 82, l3: 45, l4: 0 },  // OP1 (Carrier 1)
      { coarse: 1, fine: 0, detune: 1, outLevel: 62, vSens: 5, r1: 95, r2: 72, r3: 35, r4: 40, l1: 99, l2: 55, l3: 30, l4: 0 },  // OP2 (Mod 1: 1倍のみ・打鍵の瞬間だけ少し明るい)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: -2,outLevel: 92, vSens: 2, r1: 92, r2: 60, r3: 36, r4: 42, l1: 99, l2: 80, l3: 42, l4: 0 },  // OP4 (Carrier 2)
      { coarse: 2, fine: 0, detune: 1, outLevel: 48, vSens: 6, r1: 96, r2: 85, r3: 30, r4: 40, l1: 99, l2: 30, l3: 15, l4: 0 },  // OP5 (Mod 2: 2倍・弱く短い)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 }  // (未使用)
    ]
  },
  // 21: WARM KEYS (Round Additive)
  {
    name: "WARM KEYS (Round Additive)", category: "chord", gain: 0.483,
    algorithm: 32, feedback: 0,
    reverb: { wet: 0.34, decay: 2.6, damping: 3500, predelay: 0.02 }, // Warm Room
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 2, r1: 88, r2: 58, r3: 40, r4: 40, l1: 99, l2: 85, l3: 55, l4: 0 },  // 1倍音
      { coarse: 1, fine: 0, detune: 3, outLevel: 92, vSens: 2, r1: 86, r2: 56, r3: 40, r4: 40, l1: 99, l2: 82, l3: 52, l4: 0 },  // 1倍音(デチューンでコーラス)
      { coarse: 2, fine: 0, detune: -2,outLevel: 70, vSens: 3, r1: 88, r2: 64, r3: 35, r4: 40, l1: 99, l2: 70, l3: 35, l4: 0 },  // 2倍音
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 }  // (未使用)
    ]
  },
  // 22: SOFT MALLET (Wood Vibes)
  {
    name: "SOFT MALLET (Wood Vibes)", category: "arp", gain: 0.748,
    algorithm: 5, feedback: 0,
    reverb: { wet: 0.32, decay: 2.2, damping: 4000, predelay: 0.02 }, // Soft Studio
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 99, r2: 66, r3: 40, r4: 50, l1: 99, l2: 55, l3: 0, l4: 0 },  // OP1 (Carrier 1)
      { coarse: 1, fine: 0, detune: 0, outLevel: 58, vSens: 6, r1: 99, r2: 88, r3: 30, r4: 50, l1: 99, l2: 20, l3: 0, l4: 0 },  // OP2 (Mod: 1倍・すぐ減衰=木の打撃)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 },  // (未使用)
      { coarse: 4, fine: 0, detune: 1, outLevel: 56, vSens: 4, r1: 99, r2: 82, r3: 40, r4: 50, l1: 99, l2: 25, l3: 0, l4: 0 },  // OP4 (Carrier 2: 4倍音を弱く=マレットの胴鳴り)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 }  // (未使用)
    ]
  },
  // 23: NYLON PLUCK (Oud / Nylon)
  {
    name: "NYLON PLUCK (Oud / Nylon)", category: "arp", gain: 0.407,
    algorithm: 5, feedback: 1.5,
    reverb: { wet: 0.26, decay: 1.8, damping: 3800, predelay: 0.015 }, // Small Wooden Room
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 99, vSens: 3, r1: 99, r2: 60, r3: 38, r4: 52, l1: 99, l2: 62, l3: 0, l4: 0 },  // OP1 (Carrier 1)
      { coarse: 1, fine: 0, detune: 2, outLevel: 70, vSens: 6, r1: 99, r2: 90, r3: 40, r4: 50, l1: 99, l2: 22, l3: 0, l4: 0 },  // OP2 (Mod: 撥いた瞬間だけ明るい)
      { coarse: 2, fine: 0, detune: 0, outLevel: 40, vSens: 6, r1: 99, r2: 92, r3: 40, r4: 50, l1: 99, l2: 10, l3: 0, l4: 0 },  // OP3 (Mod of Mod: 弱い2倍)
      { coarse: 1, fine: 0, detune: -2,outLevel: 88, vSens: 3, r1: 99, r2: 58, r3: 36, r4: 52, l1: 99, l2: 58, l3: 0, l4: 0 },  // OP4 (Carrier 2)
      { coarse: 1, fine: 0, detune: 1, outLevel: 60, vSens: 6, r1: 99, r2: 88, r3: 40, r4: 50, l1: 99, l2: 18, l3: 0, l4: 0 },  // OP5 (Mod)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 }  // (未使用)
    ]
  },
  // 24: SOFT PAD (Breathy Round)
  {
    name: "SOFT PAD (Breathy Round)", category: "chord", gain: 0.106,
    algorithm: 16, feedback: 1.0,
    reverb: { wet: 0.50, decay: 4.0, damping: 4200, predelay: 0.03 }, // Soft Hall
    ops: [
      { coarse: 1, fine: 0, detune: 0, outLevel: 96, vSens: 1, r1: 62, r2: 60, r3: 90, r4: 38, l1: 99, l2: 92, l3: 90, l4: 0 },  // OP1 (Carrier)
      { coarse: 1, fine: 0, detune: 4, outLevel: 92, vSens: 1, r1: 60, r2: 60, r3: 90, r4: 38, l1: 99, l2: 90, l3: 88, l4: 0 },  // OP2 (Carrier, デチューン)
      { coarse: 1, fine: 0, detune: 0, outLevel: 50, vSens: 2, r1: 58, r2: 60, r3: 88, r4: 38, l1: 99, l2: 85, l3: 80, l4: 0 },  // OP3 (Mod of OP2: 弱い1倍)
      { coarse: 1, fine: 0, detune: -4,outLevel: 92, vSens: 1, r1: 60, r2: 60, r3: 90, r4: 38, l1: 99, l2: 90, l3: 88, l4: 0 },  // OP4 (Carrier, デチューン)
      { coarse: 2, fine: 0, detune: 0, outLevel: 46, vSens: 2, r1: 58, r2: 60, r3: 88, r4: 38, l1: 99, l2: 80, l3: 75, l4: 0 },  // OP5 (Mod of OP4: 弱い2倍)
      { coarse: 1, fine: 0, detune: 0, outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0,  l2: 0,  l3: 0,  l4: 0 }  // (未使用)
    ]
  },
  // 25: FELT PIANO (Muted Upright)
  // 2026-12-04 ユーザー要望「柔らかい音色を追加」: フェルトのピアノ。変調は1倍だけで、打鍵の瞬間に少し明るく、すぐ丸くなる(用途: chord,arp)
  {
    name: "FELT PIANO (Muted Upright)", category: "chord", gain: 0.255,
    algorithm: 5, feedback: 0,
    reverb: { wet: 0.30, decay: 2.2, damping: 3200, predelay: 0.02 },
    ops: [
      { coarse: 1, fine: 0, detune: 0,  outLevel: 99, vSens: 3, r1: 95, r2: 55, r3: 30, r4: 45, l1: 99, l2: 72, l3: 34, l4: 0 },  // OP1
      { coarse: 1, fine: 0, detune: 1,  outLevel: 55, vSens: 6, r1: 97, r2: 82, r3: 35, r4: 45, l1: 99, l2: 28, l3: 12, l4: 0 },  // OP2
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: -3, outLevel: 86, vSens: 3, r1: 95, r2: 52, r3: 30, r4: 45, l1: 99, l2: 70, l3: 32, l4: 0 },  // OP4
      { coarse: 1, fine: 0, detune: 2,  outLevel: 42, vSens: 6, r1: 97, r2: 85, r3: 35, r4: 45, l1: 99, l2: 22, l3: 10, l4: 0 },  // OP5
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 }  // (未使用)
    ]
  },
  // 26: SOFT VIBES (Round Vibraphone)
  // 2026-12-04 ユーザー要望「柔らかい音色を追加」: 丸いヴィブラフォン。1倍の搬送波2つを少しずらして揺らす(4倍音のベル成分は持たない)(用途: arp)
  {
    name: "SOFT VIBES (Round Vibraphone)", category: "arp", gain: 0.367,
    algorithm: 16, feedback: 0,
    reverb: { wet: 0.36, decay: 2.6, damping: 4200, predelay: 0.02 },
    ops: [
      { coarse: 1, fine: 0, detune: 0,  outLevel: 99, vSens: 3, r1: 99, r2: 48, r3: 40, r4: 40, l1: 99, l2: 60, l3: 0, l4: 0 },  // OP1
      { coarse: 1, fine: 0, detune: 4,  outLevel: 84, vSens: 3, r1: 99, r2: 46, r3: 40, r4: 40, l1: 99, l2: 58, l3: 0, l4: 0 },  // OP2
      { coarse: 1, fine: 0, detune: 0,  outLevel: 38, vSens: 6, r1: 99, r2: 90, r3: 40, r4: 40, l1: 99, l2: 15, l3: 0, l4: 0 },  // OP3
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 }  // (未使用)
    ]
  },
  // 27: HOLLOW CHOIR (Soft Aah)
  // 2026-12-04 ユーザー要望「柔らかい音色を追加」: 空洞的な声(アー)。加算合成の1・3・5倍音。立ち上がりは速い(コードの刻みで遅れないように)(用途: chord,drone)
  {
    name: "HOLLOW CHOIR (Soft Aah)", category: "chord", gain: 0.29,
    algorithm: 32, feedback: 0,
    reverb: { wet: 0.50, decay: 4, damping: 4000, predelay: 0.03 },
    ops: [
      { coarse: 1, fine: 0, detune: 0,  outLevel: 96, vSens: 1, r1: 88, r2: 60, r3: 90, r4: 38, l1: 99, l2: 92, l3: 88, l4: 0 },  // OP1
      { coarse: 1, fine: 0, detune: 5,  outLevel: 88, vSens: 1, r1: 86, r2: 60, r3: 90, r4: 38, l1: 99, l2: 90, l3: 86, l4: 0 },  // OP2
      { coarse: 1, fine: 0, detune: -5, outLevel: 86, vSens: 1, r1: 86, r2: 60, r3: 90, r4: 38, l1: 99, l2: 90, l3: 86, l4: 0 },  // OP3
      { coarse: 3, fine: 0, detune: 0,  outLevel: 48, vSens: 1, r1: 80, r2: 60, r3: 90, r4: 38, l1: 99, l2: 85, l3: 80, l4: 0 },  // OP4
      { coarse: 5, fine: 0, detune: 0,  outLevel: 28, vSens: 1, r1: 76, r2: 60, r3: 90, r4: 38, l1: 99, l2: 80, l3: 72, l4: 0 },  // OP5
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 }  // (未使用)
    ]
  },
  // 28: SOFT STRINGS (Soft Ensemble)
  // 2026-12-04 ユーザー要望「柔らかい音色を追加」: 柔らかい弦。1倍のデチューン3本に弱い変調。立ち上がりは速い(用途: chord,drone)
  {
    name: "SOFT STRINGS (Soft Ensemble)", category: "chord", gain: 0.118,
    algorithm: 16, feedback: 0,
    reverb: { wet: 0.44, decay: 3.4, damping: 4500, predelay: 0.025 },
    ops: [
      { coarse: 1, fine: 0, detune: 0,  outLevel: 92, vSens: 1, r1: 86, r2: 60, r3: 90, r4: 40, l1: 99, l2: 92, l3: 90, l4: 0 },  // OP1
      { coarse: 1, fine: 0, detune: 6,  outLevel: 88, vSens: 1, r1: 85, r2: 60, r3: 90, r4: 40, l1: 99, l2: 90, l3: 88, l4: 0 },  // OP2
      { coarse: 1, fine: 0, detune: 0,  outLevel: 52, vSens: 2, r1: 80, r2: 60, r3: 88, r4: 40, l1: 99, l2: 86, l3: 80, l4: 0 },  // OP3
      { coarse: 1, fine: 0, detune: -6, outLevel: 88, vSens: 1, r1: 85, r2: 60, r3: 90, r4: 40, l1: 99, l2: 90, l3: 88, l4: 0 },  // OP4
      { coarse: 2, fine: 0, detune: 0,  outLevel: 40, vSens: 2, r1: 78, r2: 60, r3: 88, r4: 40, l1: 99, l2: 80, l3: 72, l4: 0 },  // OP5
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 }  // (未使用)
    ]
  },
  // 29: FLUTE ORGAN (Soft Drawbar)
  // 2026-12-04 ユーザー要望「柔らかい音色を追加」: フルート系のドローバー。1・2・4倍音の加算合成で、打撃音(Click)なし(用途: chord,stab)
  {
    name: "FLUTE ORGAN (Soft Drawbar)", category: "chord", gain: 0.332,
    algorithm: 32, feedback: 0,
    reverb: { wet: 0.32, decay: 2.4, damping: 4000, predelay: 0.02 },
    ops: [
      { coarse: 1, fine: 0, detune: 0,  outLevel: 99, vSens: 1, r1: 90, r2: 60, r3: 90, r4: 60, l1: 99, l2: 95, l3: 95, l4: 0 },  // OP1
      { coarse: 2, fine: 0, detune: 0,  outLevel: 72, vSens: 1, r1: 90, r2: 60, r3: 90, r4: 60, l1: 99, l2: 95, l3: 95, l4: 0 },  // OP2
      { coarse: 1, fine: 0, detune: 3,  outLevel: 70, vSens: 1, r1: 90, r2: 60, r3: 90, r4: 60, l1: 99, l2: 95, l3: 95, l4: 0 },  // OP3
      { coarse: 4, fine: 0, detune: 0,  outLevel: 34, vSens: 1, r1: 90, r2: 60, r3: 90, r4: 60, l1: 99, l2: 95, l3: 95, l4: 0 },  // OP4
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 }  // (未使用)
    ]
  },
  // 30: MUTED PLUCK (Soft Guitar)
  // 2026-12-04 ユーザー要望「柔らかい音色を追加」: ミュートしたギター風の撥弦。短く減衰する(用途: arp)
  {
    name: "MUTED PLUCK (Soft Guitar)", category: "arp", gain: 0.55,
    algorithm: 5, feedback: 0,
    reverb: { wet: 0.24, decay: 1.6, damping: 3500, predelay: 0.015 },
    ops: [
      { coarse: 1, fine: 0, detune: 0,  outLevel: 99, vSens: 3, r1: 99, r2: 66, r3: 40, r4: 55, l1: 99, l2: 40, l3: 0, l4: 0 },  // OP1
      { coarse: 1, fine: 0, detune: 2,  outLevel: 60, vSens: 6, r1: 99, r2: 90, r3: 40, r4: 55, l1: 99, l2: 14, l3: 0, l4: 0 },  // OP2
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: -2, outLevel: 82, vSens: 3, r1: 99, r2: 64, r3: 40, r4: 55, l1: 99, l2: 38, l3: 0, l4: 0 },  // OP4
      { coarse: 1, fine: 0, detune: 0,  outLevel: 46, vSens: 6, r1: 99, r2: 92, r3: 40, r4: 55, l1: 99, l2: 10, l3: 0, l4: 0 },  // OP5
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 }  // (未使用)
    ]
  },
  // 31: SINE PLUCK (Pure Round)
  // 2026-12-04 ユーザー要望「柔らかい音色を追加」: 正弦波に近い丸い撥弦。1倍と弱い2倍(用途: arp)
  {
    name: "SINE PLUCK (Pure Round)", category: "arp", gain: 1.108,
    algorithm: 32, feedback: 0,
    reverb: { wet: 0.38, decay: 2.8, damping: 4500, predelay: 0.025 },
    ops: [
      { coarse: 1, fine: 0, detune: 0,  outLevel: 99, vSens: 3, r1: 99, r2: 52, r3: 40, r4: 45, l1: 99, l2: 50, l3: 0, l4: 0 },  // OP1
      { coarse: 2, fine: 0, detune: 0,  outLevel: 50, vSens: 4, r1: 99, r2: 70, r3: 40, r4: 45, l1: 99, l2: 30, l3: 0, l4: 0 },  // OP2
      { coarse: 1, fine: 0, detune: 4,  outLevel: 80, vSens: 3, r1: 99, r2: 50, r3: 40, r4: 45, l1: 99, l2: 48, l3: 0, l4: 0 },  // OP3
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 }  // (未使用)
    ]
  },
  // 32: MELLOW BRASS PAD (Soft Swell)
  // 2026-12-04 ユーザー要望「柔らかい音色を追加」: 柔らかい金管のパッド。変調の EG をゆっくり開いて、フィルターが開くように明るくなる(用途: chord,stab)
  {
    name: "MELLOW BRASS PAD (Soft Swell)", category: "chord", gain: 0.154,
    algorithm: 5, feedback: 1,
    reverb: { wet: 0.38, decay: 3, damping: 3800, predelay: 0.02 },
    ops: [
      { coarse: 1, fine: 0, detune: 0,  outLevel: 99, vSens: 2, r1: 70, r2: 60, r3: 90, r4: 42, l1: 99, l2: 92, l3: 88, l4: 0 },  // OP1
      { coarse: 1, fine: 0, detune: 0,  outLevel: 66, vSens: 3, r1: 58, r2: 55, r3: 80, r4: 42, l1: 99, l2: 78, l3: 62, l4: 0 },  // OP2
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 },  // (未使用)
      { coarse: 1, fine: 0, detune: 4,  outLevel: 90, vSens: 2, r1: 68, r2: 60, r3: 90, r4: 42, l1: 99, l2: 90, l3: 86, l4: 0 },  // OP4
      { coarse: 1, fine: 0, detune: -2, outLevel: 56, vSens: 3, r1: 56, r2: 55, r3: 80, r4: 42, l1: 99, l2: 72, l3: 56, l4: 0 },  // OP5
      { coarse: 1, fine: 0, detune: 0,  outLevel: 0,  vSens: 0, r1: 99, r2: 99, r3: 99, r4: 99, l1: 0, l2: 0, l3: 0, l4: 0 }  // (未使用)
    ]
  }
];

let g_fm7WasmBytesPromise = null;
function getFm7WasmBytes() {
  if (!g_fm7WasmBytesPromise) {
    const wasmUrl = new URL("./fm7.wasm", import.meta.url).href;
    g_fm7WasmBytesPromise = fetch(wasmUrl)
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load fm7.wasm: ${res.status}`);
        return res.arrayBuffer();
      });
  }
  return g_fm7WasmBytesPromise;
}

const g_irCache = new Map();

function generateStereoIR(context, decaySec = 2.2, dampingHz = 6000) {
  const sr = context.sampleRate || 44100;
  const d = Math.max(0.3, Math.min(8.0, Number(decaySec)));
  const f = Math.max(500, Math.min(18000, Number(dampingHz)));
  const key = `${d.toFixed(2)}_${Math.round(f)}`;
  if (g_irCache.has(key)) {
    return g_irCache.get(key);
  }

  const length = Math.ceil(sr * d);
  const buffer = context.createBuffer(2, length, sr);
  const decayConst = 6.908 / (d * sr); // -60dB (0.001) decay

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let last = 0.0;
    // 1次ローパスフィルタで高域減衰(damping)
    const alpha = Math.min(1.0, (2.0 * Math.PI * f) / sr);

    for (let i = 0; i < length; i++) {
      const noise = (Math.random() * 2.0 - 1.0);
      const env = Math.exp(-decayConst * i);
      last += alpha * (noise * env - last);
      data[i] = last;
    }
  }

  g_irCache.set(key, buffer);
  return buffer;
}

// plan4 §5.5 P1-2: addModule は AudioContext ごとに1回だけにする。
// init() のたびに呼ぶと、2回目以降は registerProcessor の重複で必ず reject する上、
// サーバーは .js を no-store で返すので**毎回ネットワークへ出る**(曲頭・区間頭で数回ぶん)。
// 失敗したときはキャッシュを捨てて、次の生成でやり直せるようにする。
const g_moduleAdded = new WeakMap();
function ensureFm7SynthWorkletModule(context) {
  if (!context || !context.audioWorklet) return Promise.resolve();
  let p = g_moduleAdded.get(context);
  if (p == null) {
    const workletUrl = new URL("./fm7-worklet.js", import.meta.url).href;
    p = context.audioWorklet.addModule(workletUrl).catch((e) => {
      g_moduleAdded.delete(context);
      throw e;
    });
    g_moduleAdded.set(context, p);
  }
  return p;
}

export class Fm7Synth {
  static async preload(context) {
    if (!context || !context.audioWorklet) return;
    try {
      await ensureFm7SynthWorkletModule(context);
    } catch(e) {}
    try {
      await getFm7WasmBytes();
    } catch(e) {}
  }

  constructor(context, options = {}) {
    this.context = context;
    this.output = this.context.createGain();
    this.role = (typeof options.role === 'string' && DEFAULT_GAIN_VALUE[options.role] !== undefined) ? options.role : DEFAULT_ROLE;
    this.defaultGain = this._roleGain() * (options.gain ?? 1.0);
    this.gainValue = 1.0;
    this.nowGain = this.defaultGain * this.gainValue;
    this.output.gain.value = this.nowGain;

    this.node = null;
    this.ready = false;
    this.currentPreset = null;
    this.program = 0;
    this._pending = [];
    this._seq = 0; // ボイスIDの発行元(単調増加)。0は「未使用」の意味なので使わない

    // リバーブノード
    this.dryGain = this.context.createGain();
    this.dryGain.gain.value = 1.0;

    this.predelayNode = this.context.createDelay(0.2);
    this.predelayNode.delayTime.value = 0.02;

    this.convolverNode = this.context.createConvolver();
    this.reverbFilter = this.context.createBiquadFilter();
    this.reverbFilter.type = "lowpass";
    this.reverbFilter.frequency.value = 6000;

    this.wetGain = this.context.createGain();
    this.wetGain.gain.value = 0.25;

    // 初期 IR
    try {
      this.convolverNode.buffer = generateStereoIR(this.context, 2.2, 6000);
    } catch(e) {}

    // ルーティング: dry & wet -> output
    this.dryGain.connect(this.output);
    this.predelayNode.connect(this.convolverNode);
    this.convolverNode.connect(this.reverbFilter);
    this.reverbFilter.connect(this.wetGain);
    this.wetGain.connect(this.output);

    if (DEB) console.log("[Fm7Synth] Created instance with Stereo Reverb", options);
  }

  _roleGain() {
    let r = this.role;
    if (r == null) {
      const c = (this.currentPreset != null) ? this.currentPreset.category : null;
      r = (typeof c === 'string' && DEFAULT_GAIN_VALUE[c] !== undefined) ? c : DEFAULT_ROLE;
    }
    return DEFAULT_GAIN_VALUE[r] || 1.0;
  }

  _postMsg(msg) {
    if (this.node) {
      this.node.port.postMessage(msg);
    } else {
      this._pending.push(msg);
    }
  }

  // 発音時刻。省略時は「今すぐ」
  _at(at) {
    return (typeof at === 'number' && at > 0) ? at : this.context.currentTime;
  }

  _nextId() {
    this._seq = (this._seq + 1) >>> 0;
    if (this._seq === 0) this._seq = 1;
    return this._seq;
  }

  async init(presetOrName = 0) {
    if (DEB) console.log("[Fm7Synth] Initializing with preset:", presetOrName);
    try {
      await ensureFm7SynthWorkletModule(this.context);
    } catch(e) {}

    const wasmBytes = await getFm7WasmBytes();
    this.node = new AudioWorkletNode(this.context, "fm7-processor", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: {
        wasmBytes: wasmBytes,
        sampleRate: this.context.sampleRate
      }
    });

    await new Promise((resolve) => {
      let resolved = false;
      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      }, 250);

      this.node.port.onmessage = (e) => {
        if (e.data && e.data.type === "ready") {
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            resolve();
          }
        }
      };
    });

    // WASM出力を Dry と Reverb (Predelay) にスプリット接続
    this.node.connect(this.dryGain);
    this.node.connect(this.predelayNode);
    this.ready = true;

    this.loadPreset(presetOrName);

    const q = this._pending;
    this._pending = [];
    for (const msg of q) {
      this.node.port.postMessage(msg);
    }

    return this;
  }

  // ---- ボイス操作 (すべて ID 指定 / 連続量) ----

  /**
   * 発音を開始し、ボイスIDを返す。
   * @param {Object} o - { pitch: 半音のfloat, level: 0-1, vel: 0-1, at: 時刻, group: グループ番号 }
   * @returns {number} ボイスID
   */
  attack(o) {
    const pitch = Number(o.pitch);
    if (!Number.isFinite(pitch)) return 0; // NaN/Infinity は鳴らさない(混ざると回復できない)
    const id = this._nextId();
    this._postMsg({
      type: "attack",
      id: id,
      group: (o.group != null) ? (o.group | 0) : 0,
      pitch: pitch,
      level: (o.level != null) ? Number(o.level) : 1.0,
      vel: (o.vel != null) ? Number(o.vel) : 0.85,
      time: this._at(o.at)
    });
    return id;
  }

  // 発音を離す(6つのEGをリリースへ)。すでにスチールされたIDは無視される。
  release(id, o = {}) {
    if (!id) return;
    this._postMsg({ type: "release", id: id, time: this._at(o.at) });
  }

  // グループ単位で離す(group=0 で全ボイス)
  releaseGroup(group, o = {}) {
    this._postMsg({ type: "releaseGroup", group: (group | 0), time: this._at(o.at) });
  }

  releaseAll(o = {}) {
    this._postMsg({ type: "releaseGroup", group: 0, time: this._at(o.at) });
  }

  // 即時の強制停止(リリースを待たずに無音化。STOP用)
  allSoundOff() {
    this._postMsg({ type: "allNotesOff" });
  }

  // ピッチ移動。glide / 微分音の付け替え / ポリのレガートはすべてこれ。
  // @param {Object} o - { to: 半音のfloat, sec: 移動時間(0で即時), at: 時刻 }
  pitch(id, o) {
    if (!id) return;
    const to = Number(o.to);
    if (!Number.isFinite(to)) return;
    this._postMsg({ type: "pitch", id: id, to: to, sec: Number(o.sec ?? 0), time: this._at(o.at) });
  }

  // ボイスごとの音量。表情付け / ダッキング / フェードアウトに使う。
  level(id, o) {
    if (!id) return;
    this._postMsg({ type: "level", id: id, to: Number(o.to), sec: Number(o.sec ?? 0), time: this._at(o.at) });
  }

  // ベンド: from セント下(上)から入って sec 秒で本来の音程へ戻る
  bend(id, o) {
    if (!id) return;
    this._postMsg({ type: "bend", id: id, from: Number(o.from), sec: Number(o.sec ?? 0.04), time: this._at(o.at) });
  }

  // ビブラート: delay 秒後に cents セントの深さで rateHz で揺らす
  vib(id, o) {
    if (!id) return;
    this._postMsg({
      type: "vib", id: id,
      rateHz: Number(o.rateHz ?? 0), cents: Number(o.cents ?? 0), delay: Number(o.delay ?? 0),
      time: this._at(o.at)
    });
  }

  // 和音まるごと相対で動かす(グループ内の全ボイス)
  groupPitch(group, o) {
    this._postMsg({ type: "groupPitch", group: (group | 0), semi: Number(o.semi), sec: Number(o.sec ?? 0), time: this._at(o.at) });
  }

  groupLevel(group, o) {
    this._postMsg({ type: "groupLevel", group: (group | 0), to: Number(o.to), sec: Number(o.sec ?? 0), time: this._at(o.at) });
  }

  // ---- 音色 ----

  loadPreset(presetOrIdx) {
    let preset = null;
    if (typeof presetOrIdx === 'number') {
      const idx = (presetOrIdx % FM7_PRESETS.length + FM7_PRESETS.length) % FM7_PRESETS.length;
      preset = FM7_PRESETS[idx];
      this.program = idx;
    } else if (typeof presetOrIdx === 'string') {
      preset = FM7_PRESETS.find(p => p.name === presetOrIdx) || FM7_PRESETS[0];
    } else if (typeof presetOrIdx === 'object' && presetOrIdx !== null) {
      preset = presetOrIdx;
    }
    if (!preset) return;

    this.currentPreset = preset;
    // §27: プリセットの音量は WASM の masterGain(クリップ前)で合わせる。
    // 出力ノード側は役割ごとのバランス(_roleGain)と、校正で下げた分の埋め合わせだけを持つ。
    this.defaultGain = this._roleGain() * POST_MAKEUP;
    this.nowGain = this.defaultGain * this.gainValue;
    this.output.gain.setValueAtTime(this.nowGain, this.context.currentTime);

    // アルゴリズム & フィードバック設定
    this.setParam(0, 50, preset.algorithm);
    this.setParam(0, 51, preset.feedback);
    this.setParam(0, 52, (preset.gain !== undefined)? preset.gain : 0.2); // §27: プリセットの音量

    // 6 オペレータのパラメータ設定
    for (let op = 0; op < 6; op++) {
      const opData = preset.ops[op];
      if (!opData) continue;
      this.setParam(op, 1, opData.coarse);
      this.setParam(op, 2, opData.fine);
      this.setParam(op, 3, opData.detune);
      this.setParam(op, 4, opData.outLevel);
      this.setParam(op, 5, opData.vSens);
      this.setParam(op, 10, opData.r1);
      this.setParam(op, 11, opData.r2);
      this.setParam(op, 12, opData.r3);
      this.setParam(op, 13, opData.r4);
      this.setParam(op, 14, opData.l1);
      this.setParam(op, 15, opData.l2);
      this.setParam(op, 16, opData.l3);
      this.setParam(op, 17, opData.l4);
    }

    // プリセット固有のリバーブ設定を自動適用
    if (preset.reverb) {
      this.setReverb(preset.reverb);
    }
  }

  setParam(opIdx, paramId, value) {
    this._postMsg({
      type: "setParam",
      opIdx: Number(opIdx),
      paramId: Number(paramId),
      value: Number(value),
      time: this.context.currentTime
    });
  }

  setReverb(params = {}) {
    if (!this.context) return;
    const now = this.context.currentTime;
    if (params.wet !== undefined && this.wetGain) {
      const w = Math.max(0.0, Math.min(0.85, Number(params.wet)));
      this.wetGain.gain.cancelScheduledValues(now);
      this.wetGain.gain.setValueAtTime(this.wetGain.gain.value, now);
      this.wetGain.gain.linearRampToValueAtTime(w, now + 0.03);
    }
    if (params.predelay !== undefined && this.predelayNode) {
      const pd = Math.max(0.0, Math.min(0.1, Number(params.predelay)));
      this.predelayNode.delayTime.setValueAtTime(pd, now);
    }
    if (params.damping !== undefined && this.reverbFilter) {
      const f = Math.max(500, Math.min(18000, Number(params.damping)));
      this.reverbFilter.frequency.setValueAtTime(f, now);
    }
    if (params.decay !== undefined && this.convolverNode) {
      const decay = Math.max(0.3, Math.min(8.0, Number(params.decay)));
      const damping = (params.damping !== undefined) ? Number(params.damping) : (this.reverbFilter ? this.reverbFilter.frequency.value : 6000);
      try {
        const ir = generateStereoIR(this.context, decay, damping);
        this.convolverNode.buffer = ir;
      } catch(e) {}
    }
  }

  // ---- パート全体 ----

  setGain(gain, time) {
    if (!this.output) return;
    this.gainValue = gain;
    this.nowGain = this.defaultGain * gain;
    const t = time ?? this.context.currentTime;
    if (time === undefined) {
      this.output.gain.cancelScheduledValues(this.context.currentTime);
      this.output.gain.setValueAtTime(this.nowGain, this.context.currentTime);
    } else {
      this.output.gain.linearRampToValueAtTime(this.nowGain, t);
    }
  }

  // 2026-12-05: 音が聞こえ始めるまでの時間(秒。音量が最大の半分に届くまで)。呼び出し側はこの分だけ早く鳴らす
  getAttackLead() {
    const p = this.currentPreset;
    if ((p == null) || (FM7_ONSET_MS[p.name] == undefined)) return 0;
    return FM7_ONSET_MS[p.name] / 1000;
  }

  connect(dest) {
    if (this.output && dest) {
      this.output.connect(dest);
    }
  }

  chain(dest) {
    this.connect(dest);
  }

  dispose() {
    this.allSoundOff();
    if (this.node) {
      // plan4 §5.5 P1-1: worklet側へ停止を伝える。これが無いと process() が true を返し続け、
      // disconnect してもプロセッサ(と確保済みのwasmメモリ)が残り続ける。
      // port.close() はしない: 直前の postMessage が確実に届くことを優先する
      // (node = null で参照は切れるので、回収にはこれで足りる)。
      try { this.node.port.postMessage({ type: "dispose" }); } catch(e) {}
      try { this.node.port.onmessage = null; } catch(e) {}
      try { this.node.disconnect(); } catch(e) {}
      this.node = null;
    }
    if (this.output) {
      try { this.output.disconnect(); } catch(e) {}
      this.output = null;
    }
    this.ready = false;
  }
}

export default Fm7Synth;
