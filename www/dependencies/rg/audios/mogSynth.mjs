// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/mogSynth.mjs) for umakamon2. Unmodified below this header.

// mogSynth.mjs
//
// 2026版 Mog (Model D) 風 WebAssembly アナログモデリング・シンセサイザー ラッパー
// LeadSynth / AnalogBass / OdysseySynth と互換インターフェースを持ち、lead / bass / arp で利用可能。

import CHORD_NAMES from "./chordNames.mjs";

const DEB = false;

// ビブラート・ピッチモジュレーション係数
const VIB_PITCH_SCALE = 1 / 100; // cents -> pitch_mod_depth
const VIB_PITCH_ADD_MAX = 0.35;

// 役割ごとの音量の既定倍率。chordPlayer / droneSynth / odysseySynth と同じ意味論で、
// setGain(val) は「defaultGain × val」を出力ゲインに設定する。
// defaultGain は「役割の倍率 × プリセットの gain」なので、他の音源との音量バランスは
// player 側のミキサーではなくここで取る。
const DEFAULT_GAIN_VALUE = {
  lead: 1.4,
  bass: 1.2,
  arp:  1.3
};
const DEFAULT_ROLE = "lead";

// 音名→MIDIノート番号変換
const NOTE_SEMI = {
  "C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3,
  "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8,
  "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11
};
const NOTE_RE = /^([A-G][#b]?)(-?\d+)$/;

function parseMidiNote(note) {
  if (typeof note === 'number') return note;
  if (typeof note === 'string') {
    const idx = CHORD_NAMES.indexOf(note);
    if (idx !== -1) return idx;
    const m = NOTE_RE.exec(note);
    if (m) {
      const semi = NOTE_SEMI[m[1]] ?? 0;
      const oct = parseInt(m[2], 10);
      return (oct + 1) * 12 + semi;
    }
  }
  return 60; // Default C4
}

// パラメータID対応表
export const MOG_PARAMS = {
  // VCO 1
  vco1_wave: 1,      // 0: Tri, 1: TriSaw, 2: Saw, 3: Square, 4: WidePulse, 5: NarrowPulse
  vco1_range: 2,     // 0: 32', 1: 16', 2: 8', 3: 4', 4: 2', 5: LO
  vco1_level: 3,     // 0.0 .. 1.0
  vco1_coarse: 4,    // semitones (-24 .. +24)
  vco1_fine: 5,      // cents (-100 .. +100)

  // VCO 2
  vco2_wave: 10,
  vco2_range: 11,
  vco2_level: 12,
  vco2_coarse: 13,
  vco2_fine: 14,

  // VCO 3
  vco3_wave: 20,
  vco3_range: 21,
  vco3_level: 22,
  vco3_coarse: 23,
  vco3_fine: 24,
  vco3_kbd_ctrl: 25, // 0: Off (LO/Drone), 1: On (Keyboard track)

  // Mixer & Noise & Drive & Mod
  noise_level: 30,
  noise_type: 31,    // 0: White, 1: Pink
  drive: 32,         // 1.0 .. 5.0 (saturation feedback)
  mod_mix: 33,       // 0.0: VCO3 .. 1.0: Noise
  pitch_mod_depth: 34,
  filter_mod_depth: 35,
  lfo_freq: 36,

  // Mog Ladder Filter (VCF)
  cutoff: 40,        // Hz (20 .. 20000)
  resonance: 41,     // 0.0 .. 4.0 (Emphasis)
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

  // Performance
  glide_time: 70,
  master_gain: 71
};

// 自動化(setControl)の線形補間
const RAMP_MIN_SEC = 0.05;
// triggerAttack が音ごとに書き戻すパラメータ(毎音上書きされるためランプにしない)
const PER_NOTE_PARAM_IDS = [
  MOG_PARAMS.pitch_mod_depth,
  MOG_PARAMS.filter_mod_depth,
  MOG_PARAMS.lfo_freq,
  MOG_PARAMS.glide_time
];

// 代表的な Mog プリセット集
export const MOG_PRESETS = {
  // ---- Lead プリセット ----
  "mog-fat-lead": {
    name: "Classic Fat Lead", category: "lead", gain: 0.85,
    vco1_wave: 2, vco1_range: 2, vco1_level: 0.8, vco1_coarse: 0, vco1_fine: 0,       // Saw 8'
    vco2_wave: 2, vco2_range: 2, vco2_level: 0.75, vco2_coarse: 0, vco2_fine: 5,     // Saw 8' detuned
    vco3_wave: 2, vco3_range: 3, vco3_level: 0.7, vco3_coarse: 0, vco3_fine: -5,     // Saw 4'
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 1.6, mod_mix: 0.0,
    cutoff: 3500, resonance: 1.1, filter_env_depth: 0.65, filter_key_track: 0.8,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 5.5,
    filter_attack: 0.015, filter_decay: 0.35, filter_sustain: 0.5, filter_release: 0.25,
    amp_attack: 0.01, amp_decay: 0.25, amp_sustain: 0.8, amp_release: 0.35, glide_time: 0.03
  },
  "mog-prog-lead": {
    name: "70s Prog Rock Lead", category: "lead", gain: 0.82,
    vco1_wave: 2, vco1_range: 2, vco1_level: 0.85, vco1_coarse: 0, vco1_fine: 0,      // Saw 8'
    vco2_wave: 3, vco2_range: 3, vco2_level: 0.7, vco2_coarse: 0, vco2_fine: 7,       // Square 4'
    vco3_wave: 4, vco3_range: 2, vco3_level: 0.65, vco3_coarse: 0, vco3_fine: -4,     // Pulse 8'
    vco3_kbd_ctrl: 1, noise_level: 0.01, noise_type: 1, drive: 1.8, mod_mix: 0.0,
    cutoff: 2800, resonance: 1.6, filter_env_depth: 0.7, filter_key_track: 0.75,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.05, lfo_freq: 6.0,
    filter_attack: 0.01, filter_decay: 0.28, filter_sustain: 0.6, filter_release: 0.3,
    amp_attack: 0.008, amp_decay: 0.2, amp_sustain: 0.75, amp_release: 0.3, glide_time: 0.025
  },
  "mog-lucky-lead": {
    name: "Lucky Square Solo", category: "lead", gain: 0.85,
    vco1_wave: 3, vco1_range: 2, vco1_level: 0.8, vco1_coarse: 0, vco1_fine: 0,       // Square 8'
    vco2_wave: 3, vco2_range: 2, vco2_level: 0.8, vco2_coarse: 0, vco2_fine: 9,       // Square 8' detune
    vco3_wave: 0, vco3_range: 1, vco3_level: 0.5, vco3_coarse: 0, vco3_fine: 0,       // Tri 16' (sub body)
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 1.4, mod_mix: 0.0,
    cutoff: 3200, resonance: 0.8, filter_env_depth: 0.45, filter_key_track: 0.85,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 5.0,
    filter_attack: 0.02, filter_decay: 0.3, filter_sustain: 0.7, filter_release: 0.35,
    amp_attack: 0.015, amp_decay: 0.25, amp_sustain: 0.85, amp_release: 0.4, glide_time: 0.035
  },
  "mog-warm-triangle": {
    name: "Warm Fluty Triangle", category: "lead", gain: 0.9,
    vco1_wave: 0, vco1_range: 2, vco1_level: 0.9, vco1_coarse: 0, vco1_fine: 0,       // Tri 8'
    vco2_wave: 0, vco2_range: 3, vco2_level: 0.7, vco2_coarse: 0, vco2_fine: 4,       // Tri 4'
    vco3_wave: 1, vco3_range: 1, vco3_level: 0.5, vco3_coarse: 0, vco3_fine: -3,      // TriSaw 16'
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 1.1, mod_mix: 0.0,
    cutoff: 1900, resonance: 0.4, filter_env_depth: 0.3, filter_key_track: 0.9,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 4.8,
    filter_attack: 0.03, filter_decay: 0.25, filter_sustain: 0.8, filter_release: 0.4,
    amp_attack: 0.025, amp_decay: 0.2, amp_sustain: 0.9, amp_release: 0.45, glide_time: 0.02
  },

  // ---- Bass プリセット (多彩でパンチのある6種) ----
  "mog-model-d-bass": {
    name: "Classic Model D Fat Bass", category: "bass", gain: 1.05,
    vco1_wave: 2, vco1_range: 1, vco1_level: 0.95, vco1_coarse: 0, vco1_fine: 0,      // Saw 16'
    vco2_wave: 2, vco2_range: 1, vco2_level: 0.85, vco2_coarse: 0, vco2_fine: 2,      // Saw 16' tight detuned
    vco3_wave: 0, vco3_range: 0, vco3_level: 0.90, vco3_coarse: 0, vco3_fine: 0,      // Tri 32' (solid sub-bass)
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 2.4, mod_mix: 0.0,
    cutoff: 280, resonance: 1.2, filter_env_depth: 0.92, filter_key_track: 0.3,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 1.5,
    filter_attack: 0.001, filter_decay: 0.12, filter_sustain: 0.08, filter_release: 0.12,
    amp_attack: 0.001, amp_decay: 0.20, amp_sustain: 0.65, amp_release: 0.12, glide_time: 0.0
  },
  "mog-sub-punch": {
    name: "Punchy Square & Sub Impact", category: "bass", gain: 1.08,
    vco1_wave: 3, vco1_range: 1, vco1_level: 0.95, vco1_coarse: 0, vco1_fine: 0,      // Square 16' (snappy punch)
    vco2_wave: 2, vco2_range: 1, vco2_level: 0.75, vco2_coarse: 0, vco2_fine: 1,      // Saw 16'
    vco3_wave: 0, vco3_range: 0, vco3_level: 0.95, vco3_coarse: 0, vco3_fine: 0,      // Tri 32' (pure sub)
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 2.6, mod_mix: 0.0,
    cutoff: 220, resonance: 0.8, filter_env_depth: 0.95, filter_key_track: 0.2,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 1.0,
    filter_attack: 0.001, filter_decay: 0.09, filter_sustain: 0.05, filter_release: 0.08,
    amp_attack: 0.001, amp_decay: 0.18, amp_sustain: 0.55, amp_release: 0.09, glide_time: 0.0
  },
  "mog-funk-auto-bass": {
    name: "Snappy Funk Filter Bass", category: "bass", gain: 1.0,
    vco1_wave: 2, vco1_range: 1, vco1_level: 0.90, vco1_coarse: 0, vco1_fine: 0,      // Saw 16'
    vco2_wave: 4, vco2_range: 1, vco2_level: 0.80, vco2_coarse: 0, vco2_fine: 2,      // Pulse 16'
    vco3_wave: 3, vco3_range: 0, vco3_level: 0.75, vco3_coarse: 0, vco3_fine: 0,      // Square 32'
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 2.3, mod_mix: 0.0,
    cutoff: 350, resonance: 2.8, filter_env_depth: 0.95, filter_key_track: 0.45,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 2.0,
    filter_attack: 0.001, filter_decay: 0.14, filter_sustain: 0.10, filter_release: 0.12,
    amp_attack: 0.001, amp_decay: 0.22, amp_sustain: 0.50, amp_release: 0.12, glide_time: 0.0
  },
  "mog-acid-growl-bass": {
    name: "Acid Overdrive Growl Bass", category: "bass", gain: 0.98,
    vco1_wave: 2, vco1_range: 1, vco1_level: 0.95, vco1_coarse: 0, vco1_fine: 0,      // Saw 16'
    vco2_wave: 1, vco2_range: 1, vco2_level: 0.85, vco2_coarse: 0, vco2_fine: 3,      // TriSaw 16'
    vco3_wave: 2, vco3_range: 0, vco3_level: 0.80, vco3_coarse: 0, vco3_fine: -2,     // Saw 32'
    vco3_kbd_ctrl: 1, noise_level: 0.01, noise_type: 1, drive: 3.4, mod_mix: 0.0,
    cutoff: 420, resonance: 2.2, filter_env_depth: 0.90, filter_key_track: 0.4,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 2.5,
    filter_attack: 0.001, filter_decay: 0.15, filter_sustain: 0.12, filter_release: 0.12,
    amp_attack: 0.001, amp_decay: 0.22, amp_sustain: 0.60, amp_release: 0.12, glide_time: 0.01
  },
  "mog-deep-sub-boom": {
    name: "Deep Sub Boom", category: "bass", gain: 1.10,
    vco1_wave: 0, vco1_range: 0, vco1_level: 1.00, vco1_coarse: 0, vco1_fine: 0,      // Tri 32'
    vco2_wave: 4, vco2_range: 0, vco2_level: 0.60, vco2_coarse: 0, vco2_fine: 0,      // WidePulse 32'
    vco3_wave: 0, vco3_range: 0, vco3_level: 0.90, vco3_coarse: 0, vco3_fine: 0,      // Tri 32'
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 2.8, mod_mix: 0.0,
    cutoff: 160, resonance: 0.4, filter_env_depth: 0.80, filter_key_track: 0.15,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 1.0,
    filter_attack: 0.001, filter_decay: 0.18, filter_sustain: 0.30, filter_release: 0.15,
    amp_attack: 0.001, amp_decay: 0.25, amp_sustain: 0.70, amp_release: 0.15, glide_time: 0.0
  },
  "mog-warm-round-bass": {
    name: "Warm Round Tone Bass", category: "bass", gain: 1.02,
    vco1_wave: 0, vco1_range: 1, vco1_level: 0.95, vco1_coarse: 0, vco1_fine: 0,      // Tri 16'
    vco2_wave: 0, vco2_range: 1, vco2_level: 0.80, vco2_coarse: 0, vco2_fine: 3,      // Tri 16'
    vco3_wave: 0, vco3_range: 0, vco3_level: 0.85, vco3_coarse: 0, vco3_fine: 0,      // Tri 32'
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 1.8, mod_mix: 0.0,
    cutoff: 320, resonance: 0.6, filter_env_depth: 0.70, filter_key_track: 0.60,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 1.2,
    filter_attack: 0.001, filter_decay: 0.15, filter_sustain: 0.20, filter_release: 0.14,
    amp_attack: 0.001, amp_decay: 0.20, amp_sustain: 0.60, amp_release: 0.14, glide_time: 0.0
  },

  // ---- Arp プリセット ----
  "mog-classic-arp": {
    name: "Snappy Mog Arp", category: "arp", gain: 0.9,
    vco1_wave: 2, vco1_range: 2, vco1_level: 0.8, vco1_coarse: 0, vco1_fine: 0,       // Saw 8'
    vco2_wave: 4, vco2_range: 2, vco2_level: 0.7, vco2_coarse: 0, vco2_fine: 5,       // Pulse 8'
    vco3_wave: 0, vco3_range: 1, vco3_level: 0.5, vco3_coarse: 0, vco3_fine: 0,       // Tri 16'
    vco3_kbd_ctrl: 1, noise_level: 0.0, noise_type: 0, drive: 1.5, mod_mix: 0.0,
    cutoff: 2400, resonance: 1.8, filter_env_depth: 0.75, filter_key_track: 0.8,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.0, lfo_freq: 4.0,
    filter_attack: 0.005, filter_decay: 0.18, filter_sustain: 0.3, filter_release: 0.15,
    amp_attack: 0.005, amp_decay: 0.16, amp_sustain: 0.4, amp_release: 0.15, glide_time: 0.0
  },
  "mog-space-arp": {
    name: "Space Filter Arp", category: "arp", gain: 0.85,
    vco1_wave: 2, vco1_range: 2, vco1_level: 0.75, vco1_coarse: 0, vco1_fine: 0,      // Saw 8'
    vco2_wave: 3, vco2_range: 3, vco2_level: 0.65, vco2_coarse: 0, vco2_fine: 8,      // Square 4'
    vco3_wave: 2, vco3_range: 2, vco3_level: 0.5, vco3_coarse: 0, vco3_fine: -6,      // Saw 8'
    vco3_kbd_ctrl: 1, noise_level: 0.03, noise_type: 1, drive: 1.7, mod_mix: 0.2,
    cutoff: 1800, resonance: 2.4, filter_env_depth: 0.6, filter_key_track: 0.7,
    pitch_mod_depth: 0.0, filter_mod_depth: 0.15, lfo_freq: 3.5,
    filter_attack: 0.01, filter_decay: 0.22, filter_sustain: 0.4, filter_release: 0.2,
    amp_attack: 0.008, amp_decay: 0.2, amp_sustain: 0.5, amp_release: 0.22, glide_time: 0.015
  }
};

let g_wasmBytesPromise = null;
function getWasmBytes() {
  if (!g_wasmBytesPromise) {
    const wasmUrl = new URL("./mog.wasm", import.meta.url).href;
    g_wasmBytesPromise = fetch(wasmUrl)
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load mog.wasm: ${res.status}`);
        return res.arrayBuffer();
      });
  }
  return g_wasmBytesPromise;
}

// plan4 §5.5 P1-2: addModule は AudioContext ごとに1回だけにする。
// init() のたびに呼ぶと、2回目以降は registerProcessor の重複で必ず reject する上、
// サーバーは .js を no-store で返すので**毎回ネットワークへ出る**(曲頭・区間頭で数回ぶん)。
// 失敗したときはキャッシュを捨てて、次の生成でやり直せるようにする。
const g_moduleAdded = new WeakMap();
function ensureMogSynthWorkletModule(context) {
  if (!context || !context.audioWorklet) return Promise.resolve();
  let p = g_moduleAdded.get(context);
  if (p == null) {
    const workletUrl = new URL("./mog-worklet.js", import.meta.url).href;
    p = context.audioWorklet.addModule(workletUrl).catch((e) => {
      g_moduleAdded.delete(context);
      throw e;
    });
    g_moduleAdded.set(context, p);
  }
  return p;
}

export class MogSynth {
  static async preload(context) {
    if (!context || !context.audioWorklet) return;
    try {
      await ensureMogSynthWorkletModule(context);
    } catch(e) {}
    try {
      await getWasmBytes();
    } catch(e) {}
  }

  constructor(context, options = {}) {
    this.context = context;
    this.output = this.context.createGain();
    // 役割 (lead / bass / arp)
    this.role = (typeof options.role === 'string' && DEFAULT_GAIN_VALUE[options.role] !== undefined) ? options.role : null;
    this.defaultGain = this._roleGain() * (options.gain ?? 1.0);
    this.gainValue = 1.0;
    this.nowGain = this.defaultGain * this.gainValue;
    this.output.gain.value = this.nowGain;
    this.node = null;
    this.ready = false;
    this.currentPreset = null;
    this.params = {};
    this._paramNow = {};   // paramId -> 直近に設定した値 (ランプの始点)
    this._lastMidi = null; // 直前に鳴らした音程 (glideの換算用)
    this._bendActive = false;
    this.activeNote = null;
    this._pending = [];

    // 音ごとの表現で上書きする値の戻し先
    this._baseGlide = 0;
    this._basePitchMod = 0;
    this._baseFilterMod = 0;
    this._baseLfoFreq = 5.0;

    if (DEB) console.log("[MogSynth] Created instance", options);
  }

  _roleGain() {
    let r = this.role;
    if (r == null) {
      const c = (this.currentPreset != null) ? this.currentPreset.category : null;
      r = (typeof c === 'string' && DEFAULT_GAIN_VALUE[c] !== undefined) ? c : DEFAULT_ROLE;
    }
    return DEFAULT_GAIN_VALUE[r];
  }

  _postMsg(msg) {
    if (this.node) {
      this.node.port.postMessage(msg);
    } else {
      this._pending.push(msg);
    }
  }

  async init(presetOrName = "mog-fat-lead") {
    if (DEB) console.log("[MogSynth] Initializing with preset:", presetOrName);
    try {
      await ensureMogSynthWorkletModule(this.context);
    } catch(e) {}

    const wasmBytes = await getWasmBytes();
    this.node = new AudioWorkletNode(this.context, "mog-processor", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: {
        wasmBytes: wasmBytes,
        sampleRate: this.context.sampleRate
      }
    });

    // Worklet からの ready メッセージを待機 (オフラインレンダリング対応)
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

    this.node.connect(this.output);
    this.ready = true;

    this.loadPreset(presetOrName);

    // キューに溜まったメッセージを送信
    const q = this._pending;
    this._pending = [];
    if (DEB) console.log(`[MogSynth] Ready! Flushing ${q.length} pending messages.`);
    for (const msg of q) {
      this.node.port.postMessage(msg);
    }

    return this;
  }

  /**
   * プリセットの読み込み
   * @param {string|Object} presetOrName
   */
  loadPreset(presetOrName) {
    let preset = null;
    if (typeof presetOrName === 'string') {
      preset = MOG_PRESETS[presetOrName] || MOG_PRESETS["mog-fat-lead"];
    } else if (typeof presetOrName === 'object' && presetOrName !== null) {
      preset = presetOrName;
    }
    if (!preset) return;

    this.currentPreset = preset;
    this._baseGlide = (preset.glide_time !== undefined) ? preset.glide_time : 0;
    this._basePitchMod = (preset.pitch_mod_depth !== undefined) ? preset.pitch_mod_depth : 0;
    this._baseFilterMod = (preset.filter_mod_depth !== undefined) ? preset.filter_mod_depth : 0;
    this._baseLfoFreq = (preset.lfo_freq !== undefined) ? preset.lfo_freq : 5.0;

    if (preset.gain !== undefined) {
      this.defaultGain = this._roleGain() * preset.gain;
      this.nowGain = this.defaultGain * this.gainValue;
      this.output.gain.setValueAtTime(this.nowGain, this.context.currentTime);
    }

    for (const [key, val] of Object.entries(preset)) {
      if (MOG_PARAMS[key] !== undefined) {
        this.setParam(key, val);
      }
    }
  }

  /**
   * パラメータの個別設定
   * @param {string|number} paramNameOrId
   * @param {number} value
   * @param {number} [time]
   */
  setParam(paramNameOrId, value, time) {
    const paramId = typeof paramNameOrId === 'number' ? paramNameOrId : (MOG_PARAMS[paramNameOrId] ?? this._resolveParamId(paramNameOrId));
    if (paramId === undefined) return;

    const nv = Number(value);
    if (nv === nv) {
      this._paramNow[paramId] = nv;
      if (paramId === MOG_PARAMS.glide_time) this._baseGlide = nv;
      else if (paramId === MOG_PARAMS.pitch_mod_depth) this._basePitchMod = nv;
      else if (paramId === MOG_PARAMS.filter_mod_depth) this._baseFilterMod = nv;
      else if (paramId === MOG_PARAMS.lfo_freq) this._baseLfoFreq = nv;
    }

    this.params[paramNameOrId] = value;
    this._postParam(paramId, value, time);
  }

  _baseFine(paramId) {
    const v = this._paramNow[paramId];
    return (typeof v === 'number') ? v : 0;
  }

  _bendFine(paramId, cents, at, sec) {
    const base = this._baseFine(paramId);
    this._postMsg({
      type: "rampParam",
      paramId: paramId,
      from: base + cents,
      to: base,
      startTime: at,
      endTime: at + sec
    });
  }

  _postParam(paramId, value, time) {
    this._postMsg({
      type: "setParam",
      paramId: paramId,
      value: Number(value),
      time: (typeof time === 'number' && time > 0) ? time : this.context.currentTime
    });
  }

  /**
   * 汎用パラメータ制御 (IParamControllable 準拠)
   * @param {string} paramName
   * @param {number} value
   * @param {number} [time]
   * @param {number} [rampTime=0]
   * @param {'linear'|'exponential'} [rampType='linear']
   */
  setControl(paramName, value, time, rampTime = 0, rampType = 'linear') {
    const t = (typeof time === 'number' && time > 0) ? time : this.context.currentTime;
    if (paramName === 'gain' || paramName === 'volume') {
      this.setGain(value, t + rampTime);
      return;
    }
    const paramId = MOG_PARAMS[paramName] ?? this._resolveParamId(paramName);
    if (paramId === undefined) return;

    const from = this._paramNow[paramId];
    const to = Number(value);
    if ((rampTime >= RAMP_MIN_SEC) && (typeof from === 'number') && (to === to) &&
        (PER_NOTE_PARAM_IDS.indexOf(paramId) < 0)) {
      this.params[paramName] = value;
      this._paramNow[paramId] = to;
      this._postMsg({
        type: "rampParam",
        paramId: paramId,
        from: from,
        to: to,
        startTime: t,
        endTime: t + rampTime
      });
      return;
    }
    this.setParam(paramName, value, t);
  }

  _resolveParamId(name) {
    const aliases = {
      "filter": 40, "cutoff": 40,
      "q": 41, "reso": 41, "resonance": 41, "emphasis": 41,
      "env": 42, "env_depth": 42, "filter_env": 42, "contour": 42,
      "drive": 32, "saturation": 32, "overdrive": 32,
      "noise": 30, "noise_level": 30,
      "speed": 36, "lfo_freq": 36, "lfo_speed": 36,
      "glide": 70, "glide_time": 70, "portamento": 70,
      "mod": 34, "pitch_mod": 34, "vibrato": 34,
      "attack": 60, "decay": 61, "sustain": 62, "release": 63
    };
    return aliases[name];
  }

  /**
   * ノートオン (LeadSynth / AnalogBass / OdysseySynth 完全互換)
   * @param {string|number} note
   * @param {number} [time]
   * @param {number} [maxAttackSec]
   * @param {number} [glideSec]
   * @param {Object} [vib]
   * @param {number} [cents]
   * @param {Object} [bend]
   * @param {number} [vel]
   */
  triggerAttack(note, time, maxAttackSec, glideSec, vib, cents, bend, vel) {
    const attackTime = (typeof time === 'number' && time > 0) ? time : this.context.currentTime;
    let midi = parseMidiNote(note);
    if (typeof cents === 'number') {
      midi += cents / 100.0;
    }
    this.activeNote = midi;

    let v = 0.85;
    if (typeof vel === 'number') {
      v = vel;
    } else if (typeof maxAttackSec === 'number' && maxAttackSec > 0 && maxAttackSec <= 1.0 && glideSec === undefined) {
      v = maxAttackSec;
    }

    // glideSec のレート換算
    let glideParam = this._baseGlide;
    if (typeof glideSec === 'number' && glideSec >= 0.005) {
      const semi = (this._lastMidi != null) ? Math.abs(midi - this._lastMidi) : 1;
      glideParam = glideSec / Math.max(1, semi);
    }
    this._postParam(MOG_PARAMS.glide_time, glideParam, attackTime);
    this._lastMidi = midi;

    // ベンド (掬い上げ)
    if (bend && typeof bend.from === 'number' && bend.from !== 0) {
      const bendSec = Math.max(0.01, (typeof bend.time === 'number') ? bend.time : 0.04);
      this._bendFine(MOG_PARAMS.vco1_fine, bend.from, attackTime, bendSec);
      this._bendFine(MOG_PARAMS.vco2_fine, bend.from, attackTime, bendSec);
      this._bendFine(MOG_PARAMS.vco3_fine, bend.from, attackTime, bendSec);
      this._bendActive = true;
    } else if (this._bendActive === true) {
      this._postParam(MOG_PARAMS.vco1_fine, this._baseFine(MOG_PARAMS.vco1_fine), attackTime);
      this._postParam(MOG_PARAMS.vco2_fine, this._baseFine(MOG_PARAMS.vco2_fine), attackTime);
      this._postParam(MOG_PARAMS.vco3_fine, this._baseFine(MOG_PARAMS.vco3_fine), attackTime);
      this._bendActive = false;
    }

    // ビブラート・ピッチ変調
    let pitchMod = this._basePitchMod;
    let lfoFreq = this._baseLfoFreq;
    if (vib && typeof vib.depthCents === 'number' && vib.depthCents > 0) {
      pitchMod = this._basePitchMod + Math.min(VIB_PITCH_ADD_MAX, vib.depthCents * VIB_PITCH_SCALE);
      if (typeof vib.rateHz === 'number' && vib.rateHz > 0) lfoFreq = vib.rateHz;
    }
    this._postParam(MOG_PARAMS.pitch_mod_depth, pitchMod, attackTime);
    this._postParam(MOG_PARAMS.lfo_freq, lfoFreq, attackTime);

    if (DEB) console.log(`[MogSynth] triggerAttack: note=${note} (midi=${midi.toFixed(1)}) vel=${v.toFixed(2)} at=${attackTime.toFixed(3)}`);

    this._postMsg({
      type: "noteOn",
      note: midi,
      velocity: Math.min(1.0, v),
      time: attackTime,
      // 2026-12-05: リードは拍より少し早く鳴らす(player の前倒し)ので、前の音のノートオフ(拍の時刻)がこの音より後に来る。
      // そのまま実行するとこの音が切れるため、worklet でこの音より後のノートオフを捨てる(リードだけ。この音のノートオフはこの後で送られる)
      dropLaterOff: (this.role === "lead")
    });
  }

  /**
   * ノートオフ
   * @param {number} [time]
   */
  triggerRelease(time) {
    const releaseTime = (typeof time === 'number' && time > 0) ? time : this.context.currentTime;
    this._postMsg({
      type: "noteOff",
      time: releaseTime
    });
    this.activeNote = null;
  }

  /**
   * 全音停止 (STOP時)
   */
  allSoundOff() {
    this._postMsg({
      type: "allNotesOff"
    });
    this.activeNote = null;
  }

  /**
   * ゲイン設定
   * @param {number} gain
   * @param {number} [time]
   */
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

  /**
   * 2026-12-05: 音が聞こえ始めるまでの時間(秒)。呼び出し側はこの分だけ早く鳴らす。
   * mog.cpp の音量 EG のアタックは直線(0→1 を amp_attack 秒)なので、最大の半分に届くのは amp_attack の半分
   */
  getAttackLead() {
    const p = this.currentPreset;
    if ((p == null) || (typeof p.amp_attack != "number")) return 0;
    return p.amp_attack * 0.5;
  }

  /**
   * 出力先への接続 (AudioNode connect 互換)
   * @param {AudioNode} dest
   */
  connect(dest) {
    if (this.output && dest) {
      this.output.connect(dest);
    }
  }

  /**
   * 既存シンセ互換の chain メソッド
   * @param {AudioNode} dest
   */
  chain(dest) {
    this.connect(dest);
  }

  /**
   * 切断・破棄
   */
  dispose() {
    this.triggerRelease();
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

export default MogSynth;
