// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/pro5Synth.mjs) for umakamon2. Unmodified below this header.

// pro5Synth.mjs
//
// 2026版 Sequential Prophet-5 風 WebAssembly アナログポリフォニック・シンセサイザー ラッパー
//
// plan3 §18 準拠: MIDI は持たない。
// - ボイスは attack() が返す ID で指定する。
// - ピッチは連続量 (半音の float)。glide / bend / vibrato / 微分音はすべて pitch() と bend() で表す。
// - level() はボイスごとの音量 (VCA)。
//
//   const v = synth.attack({ pitch: 60.5, level: 0.88, vel: 0.9, at: t, group: g });
//   synth.pitch(v, { to: 62, sec: 0.05, at: t1 });
//   synth.level(v, { to: 0.3, sec: 0.2, at: t2 });
//   synth.vib(v, { rateHz: 5.2, cents: 24, delay: 0.15, at: t });
//   synth.release(v, { at: t3 });

import CHORD_NAMES from "./chordNames.mjs";

const DEB = false;

// 役割ごとの音量基準
const DEFAULT_GAIN_VALUE = {
  lead: 1.1,
  bass: 1.15,
  arp: 1.0,
  chord: 0.95
};
const DEFAULT_ROLE = "chord";

// §27: プリセットの音量を「単音のRMSが0.10」へ校正した分の埋め合わせ。
const POST_MAKEUP = 3.6;

// 音名→MIDIノート番号変換
const NOTE_SEMI = {
  "C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3,
  "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8,
  "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11
};
const NOTE_RE = /^([A-G][#b]?)(-?\d+)$/;

function parseMidiNote(note) {
  if (typeof note === "number") return note;
  if (typeof note === "string") {
    const idx = CHORD_NAMES.indexOf(note);
    if (idx !== -1) return idx;
    const m = NOTE_RE.exec(note);
    if (m) {
      const semi = NOTE_SEMI[m[1]] ?? 0;
      const oct = parseInt(m[2], 10);
      return (oct + 1) * 12 + semi;
    }
  }
  return 60;
}

// パラメータID対応表
export const PRO5_PARAMS = {
  // VCO A
  vcoA_saw: 1,
  vcoA_pulse: 2,
  vcoA_pw: 3,
  vcoA_sync: 4,
  vcoA_level: 5,
  vcoA_coarse: 6,
  vcoA_fine: 7,

  // VCO B
  vcoB_saw: 10,
  vcoB_tri: 11,
  vcoB_pulse: 12,
  vcoB_pw: 13,
  vcoB_coarse: 14,
  vcoB_fine: 15,
  vcoB_kbd: 16,
  vcoB_low: 17,
  vcoB_level: 18,

  // Noise
  noise_level: 20,

  // Poly-Mod
  polymod_filenv_freqA: 30,
  polymod_filenv_pwA: 31,
  polymod_filenv_vcf: 32,
  polymod_vcoB_freqA: 33,
  polymod_vcoB_pwA: 34,
  polymod_vcoB_vcf: 35,

  // VCF Filter
  cutoff: 40,
  resonance: 41,
  filter_env_depth: 42,
  filter_key_track: 43,

  // Filter ADSR
  filter_attack: 50,
  filter_decay: 51,
  filter_sustain: 52,
  filter_release: 53,

  // Amp ADSR
  amp_attack: 60,
  amp_decay: 61,
  amp_sustain: 62,
  amp_release: 63,

  // Global LFO / Wheel-Mod
  lfo_freq: 70,
  lfo_wave: 71,
  lfo_to_freq: 72,
  lfo_to_pw: 73,
  lfo_to_vcf: 74,

  // Master & Drift
  master_gain: 80,
  vintage_drift: 81
};

// ---- 代表的 Prophet-5 プリセット集 ----
// gain: 各プリセットの音量。WASM の masterGain (クリップ前) として掛かる。
// 単音 (C4 / vel 0.85 / 1秒) の RMS が 0.10 に揃うよう校正。
export const PRO5_PRESETS = [
  // 0: PROPHET BRASS (Classic 80s Analog Brass / Jump style)
  {
    name: "PROPHET BRASS (Classic 80s Brass)", category: "chord", gain: 0.724,
    reverb: { wet: 0.28, decay: 2.2, damping: 6500, predelay: 0.02 },
    params: {
      vcoA_saw: 1, vcoA_pulse: 0, vcoA_pw: 0.5, vcoA_sync: 0, vcoA_level: 0.85, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 1, vcoB_tri: 0, vcoB_pulse: 0, vcoB_pw: 0.5, vcoB_coarse: 0, vcoB_fine: 4, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.85,
      noise_level: 0.0,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 1200, resonance: 0.6, filter_env_depth: 0.75, filter_key_track: 0.8,
      filter_attack: 0.05, filter_decay: 0.45, filter_sustain: 0.4, filter_release: 0.3,
      amp_attack: 0.015, amp_decay: 0.35, amp_sustain: 0.85, amp_release: 0.35,
      lfo_freq: 5.0, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.0, lfo_to_vcf: 0.0,
      master_gain: 0.724, vintage_drift: 0.3
    }
  },
  // 1: POLY LEAD / SYNC (Iconic Hard Sync Solo Lead)
  {
    name: "POLY LEAD / SYNC (Hard Sync Solo Lead)", category: "lead", gain: 1.168,
    reverb: { wet: 0.25, decay: 1.8, damping: 5500, predelay: 0.015 },
    params: {
      vcoA_saw: 1, vcoA_pulse: 0, vcoA_pw: 0.5, vcoA_sync: 1, vcoA_level: 0.95, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 1, vcoB_tri: 0, vcoB_pulse: 0, vcoB_pw: 0.5, vcoB_coarse: -12, vcoB_fine: 0, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.0,
      noise_level: 0.0,
      polymod_filenv_freqA: 0.65, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 4500, resonance: 1.2, filter_env_depth: 0.3, filter_key_track: 0.9,
      filter_attack: 0.02, filter_decay: 0.3, filter_sustain: 0.6, filter_release: 0.25,
      amp_attack: 0.008, amp_decay: 0.25, amp_sustain: 0.9, amp_release: 0.3,
      lfo_freq: 5.5, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.0, lfo_to_vcf: 0.0,
      master_gain: 1.168, vintage_drift: 0.2
    }
  },
  // 2: ANALOG STRINGS (Lush Warm Prophet Strings)
  {
    name: "ANALOG STRINGS (Lush Warm Strings)", category: "chord", gain: 0.984,
    reverb: { wet: 0.45, decay: 3.5, damping: 6500, predelay: 0.03 },
    params: {
      vcoA_saw: 1, vcoA_pulse: 1, vcoA_pw: 0.4, vcoA_sync: 0, vcoA_level: 0.8, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 1, vcoB_tri: 0, vcoB_pulse: 1, vcoB_pw: 0.6, vcoB_coarse: 0, vcoB_fine: 6, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.8,
      noise_level: 0.01,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.15, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 2200, resonance: 0.4, filter_env_depth: 0.45, filter_key_track: 0.7,
      filter_attack: 0.35, filter_decay: 0.6, filter_sustain: 0.75, filter_release: 0.65,
      amp_attack: 0.25, amp_decay: 0.5, amp_sustain: 0.9, amp_release: 0.7,
      lfo_freq: 3.2, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.35, lfo_to_vcf: 0.05,
      master_gain: 0.984, vintage_drift: 0.4
    }
  },
  // 3: WARM PAD (Cosmic Poly-Mod Pad)
  {
    name: "WARM PAD (Cosmic Poly-Mod Pad)", category: "chord", gain: 0.915,
    reverb: { wet: 0.52, decay: 4.2, damping: 5500, predelay: 0.035 },
    params: {
      vcoA_saw: 1, vcoA_pulse: 0, vcoA_pw: 0.5, vcoA_sync: 0, vcoA_level: 0.85, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 0, vcoB_tri: 1, vcoB_pulse: 1, vcoB_pw: 0.35, vcoB_coarse: 12, vcoB_fine: -5, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.7,
      noise_level: 0.02,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.15, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.1,
      cutoff: 1600, resonance: 0.7, filter_env_depth: 0.5, filter_key_track: 0.6,
      filter_attack: 0.4, filter_decay: 0.8, filter_sustain: 0.65, filter_release: 0.8,
      amp_attack: 0.3, amp_decay: 0.7, amp_sustain: 0.85, amp_release: 0.85,
      lfo_freq: 2.5, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.25, lfo_to_vcf: 0.1,
      master_gain: 0.915, vintage_drift: 0.35
    }
  },
  // 4: RES BASS (Punchy 24dB Resonant Bass)
  {
    name: "RES BASS (Punchy 24dB Resonant Bass)", category: "bass", gain: 1.148,
    reverb: { wet: 0.06, decay: 0.7, damping: 3000, predelay: 0.005 },
    params: {
      vcoA_saw: 1, vcoA_pulse: 0, vcoA_pw: 0.5, vcoA_sync: 0, vcoA_level: 0.9, vcoA_coarse: -12, vcoA_fine: 0,
      vcoB_saw: 0, vcoB_tri: 0, vcoB_pulse: 1, vcoB_pw: 0.2, vcoB_coarse: -12, vcoB_fine: 2, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.8,
      noise_level: 0.0,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 380, resonance: 2.4, filter_env_depth: 0.85, filter_key_track: 0.35,
      filter_attack: 0.002, filter_decay: 0.16, filter_sustain: 0.1, filter_release: 0.12,
      amp_attack: 0.002, amp_decay: 0.22, amp_sustain: 0.6, amp_release: 0.12,
      lfo_freq: 2.0, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.0, lfo_to_vcf: 0.0,
      master_gain: 1.148, vintage_drift: 0.15
    }
  },
  // 5: PLUCK / CLAV (Tight Percussive Clav)
  {
    name: "PLUCK / CLAV (Tight Percussive Clav)", category: "arp", gain: 2.329,
    reverb: { wet: 0.18, decay: 1.2, damping: 4500, predelay: 0.01 },
    params: {
      vcoA_saw: 0, vcoA_pulse: 1, vcoA_pw: 0.15, vcoA_sync: 0, vcoA_level: 0.9, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 1, vcoB_tri: 0, vcoB_pulse: 0, vcoB_pw: 0.5, vcoB_coarse: 0, vcoB_fine: 4, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.75,
      noise_level: 0.0,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 1400, resonance: 1.5, filter_env_depth: 0.8, filter_key_track: 0.75,
      filter_attack: 0.002, filter_decay: 0.14, filter_sustain: 0.05, filter_release: 0.12,
      amp_attack: 0.002, amp_decay: 0.18, amp_sustain: 0.2, amp_release: 0.12,
      lfo_freq: 4.0, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.0, lfo_to_vcf: 0.0,
      master_gain: 2.329, vintage_drift: 0.2
    }
  },
  // 6: BELL / METALLIC (Poly-Mod FM Bells)
  {
    name: "BELL / METALLIC (Poly-Mod FM Bells)", category: "arp", gain: 1.928,
    reverb: { wet: 0.42, decay: 3.2, damping: 7500, predelay: 0.025 },
    params: {
      vcoA_saw: 0, vcoA_pulse: 1, vcoA_pw: 0.5, vcoA_sync: 0, vcoA_level: 0.9, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 0, vcoB_tri: 1, vcoB_pulse: 0, vcoB_pw: 0.5, vcoB_coarse: 19, vcoB_fine: 0, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.0,
      noise_level: 0.0,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.45, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.3,
      cutoff: 2800, resonance: 1.8, filter_env_depth: 0.6, filter_key_track: 0.85,
      filter_attack: 0.002, filter_decay: 0.4, filter_sustain: 0.1, filter_release: 0.4,
      amp_attack: 0.002, amp_decay: 0.5, amp_sustain: 0.2, amp_release: 0.45,
      lfo_freq: 4.5, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.0, lfo_to_vcf: 0.0,
      master_gain: 1.928, vintage_drift: 0.25
    }
  },
  // 7: SCI-FI FX (Poly-Mod Filter Sweep / Space FX)
  {
    name: "SCI-FI FX (Poly-Mod Filter Sweep)", category: "arp", gain: 1.254,
    reverb: { wet: 0.55, decay: 4.8, damping: 8500, predelay: 0.04 },
    params: {
      vcoA_saw: 1, vcoA_pulse: 0, vcoA_pw: 0.5, vcoA_sync: 1, vcoA_level: 0.85, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 1, vcoB_tri: 0, vcoB_pulse: 0, vcoB_pw: 0.5, vcoB_coarse: -7, vcoB_fine: 0, vcoB_kbd: 0, vcoB_low: 1, vcoB_level: 0.4,
      noise_level: 0.08,
      polymod_filenv_freqA: 0.5, polymod_filenv_pwA: 0.3, polymod_filenv_vcf: 0.4, polymod_vcoB_freqA: 0.35, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.45,
      cutoff: 1800, resonance: 3.2, filter_env_depth: 0.7, filter_key_track: 0.5,
      filter_attack: 0.15, filter_decay: 0.6, filter_sustain: 0.3, filter_release: 0.7,
      amp_attack: 0.05, amp_decay: 0.5, amp_sustain: 0.7, amp_release: 0.75,
      lfo_freq: 1.8, lfo_wave: 2, lfo_to_freq: 0.1, lfo_to_pw: 0.2, lfo_to_vcf: 0.3,
      master_gain: 1.254, vintage_drift: 0.5
    }
  },
  // 8: ORGAN (Percussive Analog Organ)
  {
    name: "ORGAN (Percussive Analog Organ)", category: "chord", gain: 0.613,
    reverb: { wet: 0.22, decay: 1.6, damping: 4800, predelay: 0.015 },
    params: {
      vcoA_saw: 0, vcoA_pulse: 1, vcoA_pw: 0.5, vcoA_sync: 0, vcoA_level: 0.85, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 0, vcoB_tri: 1, vcoB_pulse: 1, vcoB_pw: 0.5, vcoB_coarse: 12, vcoB_fine: 1, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.8,
      noise_level: 0.0,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 3200, resonance: 0.8, filter_env_depth: 0.45, filter_key_track: 0.95,
      filter_attack: 0.001, filter_decay: 0.08, filter_sustain: 0.85, filter_release: 0.15,
      amp_attack: 0.001, amp_decay: 0.1, amp_sustain: 0.95, amp_release: 0.15,
      lfo_freq: 6.0, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.0, lfo_to_vcf: 0.0,
      master_gain: 0.613, vintage_drift: 0.2
    }
  },
  // 9: ELECTRIC PIANO (Warm Analog EP)
  {
    name: "ELECTRIC PIANO (Warm Analog EP)", category: "chord", gain: 0.757,
    reverb: { wet: 0.26, decay: 2.0, damping: 5200, predelay: 0.02 },
    params: {
      vcoA_saw: 0, vcoA_pulse: 1, vcoA_pw: 0.35, vcoA_sync: 0, vcoA_level: 0.85, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 0, vcoB_tri: 1, vcoB_pulse: 0, vcoB_pw: 0.5, vcoB_coarse: 12, vcoB_fine: 2, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.65,
      noise_level: 0.0,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 2100, resonance: 0.5, filter_env_depth: 0.65, filter_key_track: 0.8,
      filter_attack: 0.003, filter_decay: 0.35, filter_sustain: 0.3, filter_release: 0.3,
      amp_attack: 0.003, amp_decay: 0.45, amp_sustain: 0.5, amp_release: 0.35,
      lfo_freq: 4.8, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.15, lfo_to_vcf: 0.0,
      master_gain: 0.757, vintage_drift: 0.25
    }
  },
  // 10: UNISON LEAD (Fat Detuned Lead)
  {
    name: "UNISON LEAD (Fat Detuned Lead)", category: "lead", gain: 0.446,
    reverb: { wet: 0.28, decay: 2.0, damping: 5500, predelay: 0.02 },
    params: {
      vcoA_saw: 1, vcoA_pulse: 1, vcoA_pw: 0.5, vcoA_sync: 0, vcoA_level: 0.9, vcoA_coarse: 0, vcoA_fine: -3,
      vcoB_saw: 1, vcoB_tri: 0, vcoB_pulse: 1, vcoB_pw: 0.5, vcoB_coarse: 0, vcoB_fine: 5, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.9,
      noise_level: 0.01,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 3600, resonance: 1.1, filter_env_depth: 0.65, filter_key_track: 0.85,
      filter_attack: 0.01, filter_decay: 0.28, filter_sustain: 0.65, filter_release: 0.25,
      amp_attack: 0.008, amp_decay: 0.22, amp_sustain: 0.85, amp_release: 0.3,
      lfo_freq: 5.2, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.2, lfo_to_vcf: 0.05,
      master_gain: 0.446, vintage_drift: 0.35
    }
  },
  // 11: POLY SYNTH 5 (Iconic 80s Prophet Comping)
  {
    name: "POLY SYNTH 5 (Iconic 80s Comping)", category: "chord", gain: 0.851,
    reverb: { wet: 0.30, decay: 2.2, damping: 6000, predelay: 0.02 },
    params: {
      vcoA_saw: 1, vcoA_pulse: 0, vcoA_pw: 0.5, vcoA_sync: 0, vcoA_level: 0.85, vcoA_coarse: 0, vcoA_fine: 0,
      vcoB_saw: 0, vcoB_tri: 0, vcoB_pulse: 1, vcoB_pw: 0.3, vcoB_coarse: 0, vcoB_fine: 4, vcoB_kbd: 1, vcoB_low: 0, vcoB_level: 0.8,
      noise_level: 0.0,
      polymod_filenv_freqA: 0.0, polymod_filenv_pwA: 0.0, polymod_filenv_vcf: 0.0, polymod_vcoB_freqA: 0.0, polymod_vcoB_pwA: 0.0, polymod_vcoB_vcf: 0.0,
      cutoff: 1800, resonance: 1.2, filter_env_depth: 0.75, filter_key_track: 0.7,
      filter_attack: 0.015, filter_decay: 0.32, filter_sustain: 0.45, filter_release: 0.3,
      amp_attack: 0.01, amp_decay: 0.3, amp_sustain: 0.8, amp_release: 0.35,
      lfo_freq: 4.2, lfo_wave: 0, lfo_to_freq: 0.0, lfo_to_pw: 0.15, lfo_to_vcf: 0.0,
      master_gain: 0.851, vintage_drift: 0.3
    }
  }
];

let g_pro5WasmBytesPromise = null;
function getPro5WasmBytes() {
  if (!g_pro5WasmBytesPromise) {
    const wasmUrl = new URL("./pro5.wasm", import.meta.url).href;
    g_pro5WasmBytesPromise = fetch(wasmUrl)
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load pro5.wasm: ${res.status}`);
        return res.arrayBuffer();
      });
  }
  return g_pro5WasmBytesPromise;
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
  const decayConst = 6.908 / (d * sr); // -60dB decay

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let last = 0.0;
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
function ensurePro5SynthWorkletModule(context) {
  if (!context || !context.audioWorklet) return Promise.resolve();
  let p = g_moduleAdded.get(context);
  if (p == null) {
    const workletUrl = new URL("./pro5-worklet.js", import.meta.url).href;
    p = context.audioWorklet.addModule(workletUrl).catch((e) => {
      g_moduleAdded.delete(context);
      throw e;
    });
    g_moduleAdded.set(context, p);
  }
  return p;
}

export class Pro5Synth {
  static async preload(context) {
    if (!context || !context.audioWorklet) return;
    try {
      await ensurePro5SynthWorkletModule(context);
    } catch(e) {}
    try {
      await getPro5WasmBytes();
    } catch(e) {}
  }

  constructor(context, options = {}) {
    this.context = context;
    this.output = this.context.createGain();
    this.role = (typeof options.role === "string" && DEFAULT_GAIN_VALUE[options.role] !== undefined) ? options.role : DEFAULT_ROLE;
    this.defaultGain = this._roleGain() * (options.gain ?? 1.0);
    this.gainValue = 1.0;
    this.nowGain = this.defaultGain * this.gainValue;
    this.output.gain.value = this.nowGain;

    this.node = null;
    this.ready = false;
    this.currentPreset = null;
    this.program = 0;
    this._pending = [];
    this._seq = 0;

    // リード用単音保持
    this._activeLeadVoice = 0;
    this._lastMidi = null;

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

    // ルーティング
    this.dryGain.connect(this.output);
    this.predelayNode.connect(this.convolverNode);
    this.convolverNode.connect(this.reverbFilter);
    this.reverbFilter.connect(this.wetGain);
    this.wetGain.connect(this.output);

    if (DEB) console.log("[Pro5Synth] Created instance with Stereo Reverb", options);
  }

  _roleGain() {
    let r = this.role;
    if (r == null) {
      const c = (this.currentPreset != null) ? this.currentPreset.category : null;
      r = (typeof c === "string" && DEFAULT_GAIN_VALUE[c] !== undefined) ? c : DEFAULT_ROLE;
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

  _at(at) {
    return (typeof at === "number" && at > 0) ? at : this.context.currentTime;
  }

  _nextId() {
    this._seq = (this._seq + 1) >>> 0;
    if (this._seq === 0) this._seq = 1;
    return this._seq;
  }

  async init(presetOrName = 0) {
    if (DEB) console.log("[Pro5Synth] Initializing with preset:", presetOrName);
    try {
      await ensurePro5SynthWorkletModule(this.context);
    } catch(e) {}

    const wasmBytes = await getPro5WasmBytes();
    this.node = new AudioWorkletNode(this.context, "pro5-processor", {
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

    // WASM 出力を Dry と Reverb にスプリット接続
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
    if (!Number.isFinite(pitch)) return 0;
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

  // 発音を離す (ADSR をリリースへ)
  release(id, o = {}) {
    if (!id) return;
    this._postMsg({ type: "release", id: id, time: this._at(o.at) });
  }

  // グループ単位で離す (group=0 で全ボイス)
  releaseGroup(group, o = {}) {
    this._postMsg({ type: "releaseGroup", group: (group | 0), time: this._at(o.at) });
  }

  releaseAll(o = {}) {
    this._postMsg({ type: "releaseGroup", group: 0, time: this._at(o.at) });
  }

  // 即時の強制停止 (STOP用)
  allSoundOff() {
    this._postMsg({ type: "allNotesOff" });
    this._activeLeadVoice = 0;
  }

  // ピッチ移動 (glide / 微分音 / ポリレガート)
  pitch(id, o) {
    if (!id) return;
    const to = Number(o.to);
    if (!Number.isFinite(to)) return;
    this._postMsg({ type: "pitch", id: id, to: to, sec: Number(o.sec ?? 0), time: this._at(o.at) });
  }

  // ボイスごとの音量 (VCA)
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
      type: "vib",
      id: id,
      rateHz: Number(o.rateHz ?? 0),
      cents: Number(o.cents ?? 0),
      delay: Number(o.delay ?? 0),
      time: this._at(o.at)
    });
  }

  // 和音まるごと相対で動かす
  groupPitch(group, o) {
    this._postMsg({ type: "groupPitch", group: (group | 0), semi: Number(o.semi), sec: Number(o.sec ?? 0), time: this._at(o.at) });
  }

  groupLevel(group, o) {
    this._postMsg({ type: "groupLevel", group: (group | 0), to: Number(o.to), sec: Number(o.sec ?? 0), time: this._at(o.at) });
  }

  // ---- リード互換メソッド (LeadSynth / Mog / Ody 互換) ----
  triggerAttack(note, time, maxAttackSec, glideSec, vib, cents, bend, vel) {
    const attackTime = (typeof time === "number" && time > 0) ? time : this.context.currentTime;
    let midi = parseMidiNote(note);
    if (typeof cents === "number") {
      midi += cents / 100.0;
    }
    const v = (typeof vel === "number") ? vel : 0.85;

    // 前のリード音を解放
    if (this._activeLeadVoice) {
      this.release(this._activeLeadVoice, { at: attackTime + 0.01 });
    }

    const fromMidi = (typeof glideSec === "number" && glideSec >= 0.005 && this._lastMidi != null) ? this._lastMidi : midi;
    const voiceId = this.attack({ pitch: fromMidi, vel: v, at: attackTime });
    this._activeLeadVoice = voiceId;

    if (fromMidi !== midi && typeof glideSec === "number" && glideSec >= 0.005) {
      this.pitch(voiceId, { to: midi, sec: glideSec, at: attackTime });
    }

    if (bend && typeof bend.from === "number" && bend.from !== 0) {
      const bendSec = Math.max(0.01, (typeof bend.time === "number") ? bend.time : 0.04);
      this.bend(voiceId, { from: bend.from, sec: bendSec, at: attackTime });
    }

    if (vib && typeof vib.depthCents === "number" && vib.depthCents > 0) {
      this.vib(voiceId, {
        rateHz: vib.rateHz || 5.0,
        cents: vib.depthCents,
        delay: vib.delay || 0.15,
        at: attackTime
      });
    }

    this._lastMidi = midi;
    return voiceId;
  }

  triggerRelease(time) {
    const releaseTime = (typeof time === "number" && time > 0) ? time : this.context.currentTime;
    if (this._activeLeadVoice) {
      this.release(this._activeLeadVoice, { at: releaseTime });
      this._activeLeadVoice = 0;
    }
  }

  releaseFall(time, fall) {
    const releaseTime = (typeof time === "number" && time > 0) ? time : this.context.currentTime;
    if (this._activeLeadVoice && fall && typeof fall.semi === "number") {
      this.pitch(this._activeLeadVoice, {
        to: (this._lastMidi || 60) + fall.semi,
        sec: fall.sec || 0.1,
        at: releaseTime
      });
      this.release(this._activeLeadVoice, { at: releaseTime + (fall.sec || 0.1) });
      this._activeLeadVoice = 0;
    } else {
      this.triggerRelease(releaseTime);
    }
  }

  setControl(paramName, value, time, rampTime = 0) {
    const t = (typeof time === "number" && time > 0) ? time : this.context.currentTime;
    if (paramName === "gain" || paramName === "volume") {
      this.setGain(value, t + rampTime);
      return;
    }
    const aliases = {
      "filter": PRO5_PARAMS.cutoff, "cutoff": PRO5_PARAMS.cutoff,
      "q": PRO5_PARAMS.resonance, "reso": PRO5_PARAMS.resonance, "resonance": PRO5_PARAMS.resonance,
      "env": PRO5_PARAMS.filter_env_depth, "env_depth": PRO5_PARAMS.filter_env_depth,
      "lfo_freq": PRO5_PARAMS.lfo_freq, "lfo_speed": PRO5_PARAMS.lfo_freq,
      "pw": PRO5_PARAMS.vcoA_pw, "pwm": PRO5_PARAMS.lfo_to_pw,
      "drift": PRO5_PARAMS.vintage_drift
    };
    const paramId = PRO5_PARAMS[paramName] ?? aliases[paramName];
    if (paramId !== undefined) {
      this.setParam(paramId, value);
    }
  }

  // ---- 音色 ----

  loadPreset(presetOrIdx) {
    let preset = null;
    if (typeof presetOrIdx === "number") {
      const idx = (presetOrIdx % PRO5_PRESETS.length + PRO5_PRESETS.length) % PRO5_PRESETS.length;
      preset = PRO5_PRESETS[idx];
      this.program = idx;
    } else if (typeof presetOrIdx === "string") {
      preset = PRO5_PRESETS.find(p => p.name === presetOrIdx) || PRO5_PRESETS[0];
    } else if (typeof presetOrIdx === "object" && presetOrIdx !== null) {
      preset = presetOrIdx;
    }
    if (!preset) return;

    this.currentPreset = preset;
    this.defaultGain = this._roleGain() * POST_MAKEUP;
    this.nowGain = this.defaultGain * this.gainValue;
    this.output.gain.setValueAtTime(this.nowGain, this.context.currentTime);

    // パラメータ適用
    if (preset.params) {
      for (const [key, val] of Object.entries(preset.params)) {
        if (PRO5_PARAMS[key] !== undefined) {
          this.setParam(PRO5_PARAMS[key], val);
        }
      }
    }

    if (preset.gain !== undefined) {
      this.setParam(PRO5_PARAMS.master_gain, preset.gain);
    }

    if (preset.reverb) {
      this.setReverb(preset.reverb);
    }
  }

  setParam(paramNameOrId, value) {
    const paramId = typeof paramNameOrId === "number" ? paramNameOrId : PRO5_PARAMS[paramNameOrId];
    if (paramId === undefined) return;
    this._postMsg({
      type: "setParam",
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

  // 2026-12-05: 音が聞こえ始めるまでの時間(秒)。呼び出し側はこの分だけ早く鳴らす。
  // pro5.cpp の音量 EG のアタックは直線(0→1 を amp_attack 秒)なので、最大の半分に届くのは amp_attack の半分
  getAttackLead() {
    const p = this.currentPreset;
    if ((p == null) || (p.params == undefined) || (typeof p.params.amp_attack != "number")) return 0;
    return p.params.amp_attack * 0.5;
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

export default Pro5Synth;
