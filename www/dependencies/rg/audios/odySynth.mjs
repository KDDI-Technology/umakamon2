// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/odySynth.mjs) for umakamon2. Unmodified below this header.

// odySynth.mjs
//
// 2026版 Ody 風 WebAssembly アナログモデリング・シンセサイザー ラッパー
// LeadSynth / AnalogBass と互換インターフェースを持ち、リード・ベースの双方に差し替え可能。

import CHORD_NAMES from "./chordNames.mjs";

const DEB = false;

// ビブラートの効き。Odyのwasmには音程LFOが無いのでVCFの揺れで代用する。
// depthCents(セント) × VIB_VCF_SCALE を、そのときの vcf_lfo_depth(音色の既定値、または
// 自動化で設定された値)へ「足す」。上限は合計ではなく足す量に掛ける — 合計で頭打ちにすると、
// 自動化がすでに深いときにビブラートを掛けたほうが浅くなる、という逆転が起きるため。
// wasm側は vcf_lfo_depth 1.0 が±2オクターブ相当なので、上げすぎるとワウのように派手になる。
// 効きを変えたいときはこの2つだけを触ればよい。
const VIB_VCF_SCALE = 1 / 200;
const VIB_VCF_ADD_MAX = 0.25;

// 役割ごとの音量の既定倍率。chordPlayer / droneSynth / lightarp と同じ意味論で、
// setGain(val) は「defaultGain × val」を出力ゲインに設定する。
// defaultGain は「役割の倍率 × プリセットの gain」なので、他の音源との音量バランスは
// player 側のミキサーではなくここで取る(ミキサーは曲の演出で動くため調整先に向かない)。
// 役割は new OdySynth(ctx, {role:"bass"}) で明示する。省略時はプリセットの category、
// それも無ければ lead 扱い。
const DEFAULT_GAIN_VALUE = {
  lead: 1.3,
  bass: 1.0,
  arp:  1.1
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
export const ODY_PARAMS = {
  vco1_wave: 1,
  vco1_pw: 2,
  vco1_pwm_depth: 3,
  vco1_level: 4,
  vco1_coarse: 5,
  vco1_fine: 6,

  vco2_wave: 10,
  vco2_pw: 11,
  vco2_pwm_depth: 12,
  vco2_level: 13,
  vco2_coarse: 14,
  vco2_fine: 15,
  vco2_sync: 16,
  vco2_fm_depth: 17,

  ring_mod_level: 20,
  noise_level: 21,

  cutoff: 30,
  resonance: 31,
  vcf_env_depth: 32,
  vcf_lfo_depth: 33,
  vcf_key_track: 34,
  vcf_drive: 35,
  hpf_cutoff: 36,

  lfo_freq: 40,
  lfo_wave: 41,

  attack: 50,
  decay: 51,
  sustain: 52,
  release: 53,

  glide_time: 60,
  master_gain: 61
};

// 自動化(setControl)の線形補間。rampTime がこれ未満なら従来どおり即時設定する。
const RAMP_MIN_SEC = 0.05;
// triggerAttack が音ごとに書き戻すパラメータ。毎音上書きされるのでランプにはしない。
const PER_NOTE_PARAM_IDS = [ODY_PARAMS.vcf_lfo_depth, ODY_PARAMS.lfo_freq, ODY_PARAMS.glide_time];

// 代表的な Ody プリセット集
export const ODY_PRESETS = {
  // ---- Lead プリセット ----
  "ody-sync-lead": {
    name: "Sync Lead", category: "lead", gain: 0.8,
    vco1_wave: 0, vco1_level: 0.7, vco1_coarse: 0, vco1_fine: 0,
    vco2_wave: 0, vco2_level: 0.8, vco2_coarse: 7, vco2_fine: 5,
    vco2_sync: 1, vco2_fm_depth: 0.3,
    ring_mod_level: 0.0, noise_level: 0.0,
    cutoff: 3200, resonance: 1.2, vcf_env_depth: 0.6, vcf_lfo_depth: 0.1,
    vcf_key_track: 0.8, vcf_drive: 1.8, hpf_cutoff: 40,
    lfo_freq: 5.5, lfo_wave: 0,
    attack: 0.015, decay: 0.25, sustain: 0.75, release: 0.4, glide_time: 0.03
  },
  "ody-funky-pulse": {
    name: "Funky Pulse", category: "lead", gain: 0.85,
    vco1_wave: 1, vco1_pw: 0.35, vco1_pwm_depth: 0.4, vco1_level: 0.75, vco1_coarse: 0, vco1_fine: 0,
    vco2_wave: 1, vco2_pw: 0.65, vco2_pwm_depth: 0.3, vco2_level: 0.6, vco2_coarse: 12, vco2_fine: 8,
    vco2_sync: 0, vco2_fm_depth: 0.0,
    ring_mod_level: 0.0, noise_level: 0.02,
    cutoff: 2400, resonance: 1.8, vcf_env_depth: 0.7, vcf_lfo_depth: 0.05,
    vcf_key_track: 0.7, vcf_drive: 1.4, hpf_cutoff: 30,
    lfo_freq: 4.0, lfo_wave: 0,
    attack: 0.01, decay: 0.18, sustain: 0.6, release: 0.3, glide_time: 0.02
  },
  "ody-ringmod-lead": {
    name: "RingMod Space Lead", category: "lead", gain: 0.75,
    vco1_wave: 0, vco1_level: 0.4, vco1_coarse: 0, vco1_fine: 0,
    vco2_wave: 1, vco2_pw: 0.5, vco2_level: 0.3, vco2_coarse: 19, vco2_fine: 15,
    vco2_sync: 0, vco2_fm_depth: 0.1,
    ring_mod_level: 0.85, noise_level: 0.03,
    cutoff: 2800, resonance: 1.5, vcf_env_depth: 0.5, vcf_lfo_depth: 0.25,
    vcf_key_track: 0.5, vcf_drive: 1.5, hpf_cutoff: 80,
    lfo_freq: 3.5, lfo_wave: 0,
    attack: 0.02, decay: 0.35, sustain: 0.7, release: 0.5, glide_time: 0.04
  },
  "ody-warm-saw": {
    name: "Classic Warm Saw", category: "lead", gain: 0.8,
    vco1_wave: 0, vco1_level: 0.7, vco1_coarse: 0, vco1_fine: -6,
    vco2_wave: 0, vco2_level: 0.7, vco2_coarse: 0, vco2_fine: 6,
    vco2_sync: 0, vco2_fm_depth: 0.0,
    ring_mod_level: 0.0, noise_level: 0.0,
    cutoff: 1900, resonance: 0.8, vcf_env_depth: 0.4, vcf_lfo_depth: 0.1,
    vcf_key_track: 0.9, vcf_drive: 1.2, hpf_cutoff: 20,
    lfo_freq: 5.0, lfo_wave: 0,
    attack: 0.02, decay: 0.25, sustain: 0.8, release: 0.45, glide_time: 0.025
  },

  // ---- Bass プリセット ----
  "ody-punch-bass": {
    name: "Punchy Sub Bass", category: "bass", gain: 1.0,
    vco1_wave: 0, vco1_level: 0.8, vco1_coarse: 0, vco1_fine: 0,
    vco2_wave: 1, vco2_pw: 0.5, vco2_pwm_depth: 0.1, vco2_level: 0.8, vco2_coarse: -12, vco2_fine: 3,
    vco2_sync: 0, vco2_fm_depth: 0.0,
    ring_mod_level: 0.0, noise_level: 0.0,
    cutoff: 850, resonance: 1.0, vcf_env_depth: 0.8, vcf_lfo_depth: 0.0,
    vcf_key_track: 0.3, vcf_drive: 2.0, hpf_cutoff: 15,
    lfo_freq: 1.0, lfo_wave: 0,
    attack: 0.005, decay: 0.16, sustain: 0.4, release: 0.12, glide_time: 0.0
  },
  "ody-acid-bass": {
    name: "Acid Reso Bass", category: "bass", gain: 0.9,
    vco1_wave: 0, vco1_level: 0.9, vco1_coarse: 0, vco1_fine: 0,
    vco2_wave: 1, vco2_pw: 0.3, vco2_pwm_depth: 0.2, vco2_level: 0.5, vco2_coarse: 0, vco2_fine: 10,
    vco2_sync: 1, vco2_fm_depth: 0.2,
    ring_mod_level: 0.1, noise_level: 0.0,
    cutoff: 1200, resonance: 3.2, vcf_env_depth: 0.9, vcf_lfo_depth: 0.0,
    vcf_key_track: 0.6, vcf_drive: 2.5, hpf_cutoff: 25,
    lfo_freq: 2.0, lfo_wave: 0,
    attack: 0.005, decay: 0.22, sustain: 0.3, release: 0.15, glide_time: 0.02
  },
  "ody-growl-bass": {
    name: "Growl Sync Bass", category: "bass", gain: 0.95,
    vco1_wave: 0, vco1_level: 0.7, vco1_coarse: 0, vco1_fine: 0,
    vco2_wave: 0, vco2_level: 0.8, vco2_coarse: 7, vco2_fine: 12,
    vco2_sync: 1, vco2_fm_depth: 0.4,
    ring_mod_level: 0.3, noise_level: 0.02,
    cutoff: 1100, resonance: 2.0, vcf_env_depth: 0.75, vcf_lfo_depth: 0.15,
    vcf_key_track: 0.4, vcf_drive: 2.2, hpf_cutoff: 20,
    lfo_freq: 6.0, lfo_wave: 0,
    attack: 0.008, decay: 0.28, sustain: 0.5, release: 0.18, glide_time: 0.03
  }
};

let g_wasmBytesPromise = null;
function getWasmBytes() {
  if (!g_wasmBytesPromise) {
    const wasmUrl = new URL("./ody.wasm", import.meta.url).href;
    g_wasmBytesPromise = fetch(wasmUrl)
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load ody.wasm: ${res.status}`);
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
function ensureOdySynthWorkletModule(context) {
  if (!context || !context.audioWorklet) return Promise.resolve();
  let p = g_moduleAdded.get(context);
  if (p == null) {
    const workletUrl = new URL("./ody-worklet.js", import.meta.url).href;
    p = context.audioWorklet.addModule(workletUrl).catch((e) => {
      g_moduleAdded.delete(context);
      throw e;
    });
    g_moduleAdded.set(context, p);
  }
  return p;
}

export class OdySynth {
  static async preload(context) {
    if (!context || !context.audioWorklet) return;
    try {
      await ensureOdySynthWorkletModule(context);
    } catch(e) {}
    try {
      await getWasmBytes();
    } catch(e) {}
  }

  constructor(context, options = {}) {
    this.context = context;
    this.output = this.context.createGain();
    // 役割。指定が無ければ loadPreset() でプリセットの category から決める
    this.role = (typeof options.role === 'string' && DEFAULT_GAIN_VALUE[options.role] !== undefined)? options.role : null;
    this.defaultGain = this._roleGain() * (options.gain ?? 1.0); // loadPreset()で音色のgainに更新される
    this.gainValue = 1.0;                                        // setGain()/setControl()で渡される 0-1
    this.nowGain = this.defaultGain * this.gainValue;
    this.output.gain.value = this.nowGain;
    this.node = null;
    this.ready = false;
    this.currentPreset = null;
    this.params = {};
    this._paramNow = {};   // paramId -> 直近に設定した値(ランプの始点に使う)
    this._lastMidi = null; // 直前に鳴らした音程(glideの所要時間の換算に使う)
    this._bendActive = false;
    this.activeNote = null;
    this._pending = []; // init完了前のメッセージキュー
    // 音ごとの表現で上書きする値の戻し先(loadPresetで音色の値に更新する)
    this._baseGlide = 0;
    this._baseLfoDepth = 0;
    this._baseLfoFreq = 5.0;
    if(DEB) console.log("[OdySynth] Created instance", options);
  }

  // 役割の音量倍率。コンストラクタの role 指定 > プリセットの category > lead の順で決める。
  _roleGain() {
    let r = this.role;
    if (r == null) {
      const c = (this.currentPreset != null)? this.currentPreset.category : null;
      r = (typeof c === 'string' && DEFAULT_GAIN_VALUE[c] !== undefined)? c : DEFAULT_ROLE;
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

  async init(presetOrName = "ody-sync-lead") {
    if(DEB) console.log("[OdySynth] Initializing with preset:", presetOrName);
    try {
      await ensureOdySynthWorkletModule(this.context);
    } catch(e) {
      // 既に追加されている場合は無視
    }

    const wasmBytes = await getWasmBytes();
    this.node = new AudioWorkletNode(this.context, "ody-processor", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: {
        wasmBytes: wasmBytes,
        sampleRate: this.context.sampleRate
      }
    });

    // Worklet からの ready メッセージを待機 (オフラインレンダリングで即時発音できるようにする)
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

    // キューに溜まった先行メッセージをすべて送信
    const q = this._pending;
    this._pending = [];
    if(DEB) console.log(`[OdySynth] Ready! Flushing ${q.length} pending messages.`);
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
      preset = ODY_PRESETS[presetOrName] || ODY_PRESETS["ody-sync-lead"];
    } else if (typeof presetOrName === 'object' && presetOrName !== null) {
      preset = presetOrName;
    }
    if (!preset) return;

    this.currentPreset = preset;
    // グライド/ビブラートの指定が無い音で戻す先。音色ごとの既定値を控えておく
    this._baseGlide = (preset.glide_time !== undefined)? preset.glide_time : 0;
    this._baseLfoDepth = (preset.vcf_lfo_depth !== undefined)? preset.vcf_lfo_depth : 0;
    this._baseLfoFreq = (preset.lfo_freq !== undefined)? preset.lfo_freq : 5.0;
    if(DEB) console.log("[OdySynth] loadPreset: applied preset:", preset.name, "category:", preset.category);
    if (preset.gain !== undefined) {
      this.defaultGain = this._roleGain() * preset.gain;
      this.nowGain = this.defaultGain * this.gainValue;
      this.output.gain.setValueAtTime(this.nowGain, this.context.currentTime);
    }

    for (const [key, val] of Object.entries(preset)) {
      if (ODY_PARAMS[key] !== undefined) {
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
    const paramId = typeof paramNameOrId === 'number' ? paramNameOrId : (ODY_PARAMS[paramNameOrId] ?? this._resolveParamId(paramNameOrId));
    if (paramId === undefined) return;

    // glide/ビブラートの3つは triggerAttack が音ごとに書き戻すので、外から設定されたときは
    // 戻し先も一緒に動かす。これをやらないと、setControl()によるオートメーション
    // (plan3 §5 の mod.lead.lfo_depth など)や test-ody.html のスライダーが
    // 次の1音で音色の既定値へ戻されてしまう。
    const nv = Number(value);
    if (nv === nv) { // NaNは戻し先に入れない
      this._paramNow[paramId] = nv;
      if (paramId === ODY_PARAMS.glide_time) this._baseGlide = nv;
      else if (paramId === ODY_PARAMS.vcf_lfo_depth) this._baseLfoDepth = nv;
      else if (paramId === ODY_PARAMS.lfo_freq) this._baseLfoFreq = nv;
    }

    this.params[paramNameOrId] = value;
    this._postParam(paramId, value, time);
  }

  // ベンド用: 音色のファインチューン値(セント)。プリセットが持たない場合は0。
  _baseFine(paramId) {
    const v = this._paramNow[paramId];
    return (typeof v === 'number')? v : 0;
  }

  // ベンド1本ぶん。開始位置(音色の値+cents)から音色の値へ、worklet側で線形に戻す。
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

  // 内部用: 戻し先(_base*)を動かさずにパラメータを送る。音ごとのリセットで使う。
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
    const paramId = ODY_PARAMS[paramName] ?? this._resolveParamId(paramName);
    if (paramId === undefined) return;
    // cutoff / resonance などは worklet 側で線形補間させる。
    // 即値で送ると wasm の 8ms スルーリミッターで均されるだけの「段差」になり、
    // フィルターが動いている感じが出ない(自動化は4小節に1回しか来ないため特に目立つ)。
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
    // ランプにできないもの(音ごとに書き戻すパラメータ、始点不明、rampTimeが短い)は即時設定
    this.setParam(paramName, value, t);
  }

  _resolveParamId(name) {
    const aliases = {
      "filter": 30, "cutoff": 30,
      "q": 31, "reso": 31, "resonance": 31,
      "env": 32, "env_depth": 32, "vcf_env": 32,
      "lfo": 33, "lfo_depth": 33, "vcf_lfo": 33,
      "drive": 35, "saturation": 35, "vcf_drive": 35,
      "hpf": 36, "hpf_cutoff": 36,
      "speed": 40, "lfo_freq": 40, "lfo_speed": 40,
      "glide": 60, "glide_time": 60, "portamento": 60,
      "pw": 2, "pulse_width": 2, "vco1_pw": 2,
      "pwm": 3, "pwm_depth": 3,
      "fm": 17, "fm_depth": 17, "vco2_fm_depth": 17,
      "ring": 20, "ring_mod": 20, "ring_mod_level": 20,
      "noise": 21, "noise_level": 21
    };
    return aliases[name];
  }

  /**
   * ノートオン (LightSynth / LeadSynth / AnalogBass 完全互換)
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

    // velocity の解決
    let v = 0.85;
    if (typeof vel === 'number') {
      v = vel;
    } else if (typeof maxAttackSec === 'number' && maxAttackSec > 0 && maxAttackSec <= 1.0 && glideSec === undefined) {
      v = maxAttackSec;
    }

    // glide_time / vcf_lfo_depth / lfo_freq はwasm側に residual として残る。
    // 「指定のある音でだけ設定する」書き方だと、一度掛かった表現が以降の音すべてに残り続けるので、
    // 指定の無い音では必ず音色の既定値へ戻す(以前はglideもビブラートも入れっぱなしになっていた)。
    // wasm の glide_time は「1半音あたりの秒数」。呼び出し側は他の音源と同じ「滑り切る秒数」を
    // 渡してくるので、音程差で割って換算する(以前は秒数をそのまま入れていたため、
    // 跳躍するほど滑る時間が伸び、mughajamのように大きな値が入ると音程が張り付いていた)。
    let glideParam = this._baseGlide;
    if (typeof glideSec === 'number' && glideSec >= 0.005) {
      const semi = (this._lastMidi != null)? Math.abs(midi - this._lastMidi) : 1;
      glideParam = glideSec / Math.max(1, semi);
    }
    this._postParam(ODY_PARAMS.glide_time, glideParam, attackTime);
    this._lastMidi = midi;

    // ベンド(掬い上げ)。wasmに音程ベンド用のAPIが無いので、VCO1/VCO2のファインチューン(セント)を
    // 開始位置から音色の値へ線形に戻して作る。両オシレータへ同量掛けるのでデチューン関係は保たれる。
    if (bend && typeof bend.from === 'number' && bend.from !== 0) {
      const bendSec = Math.max(0.01, (typeof bend.time === 'number')? bend.time : 0.04);
      this._bendFine(ODY_PARAMS.vco1_fine, bend.from, attackTime, bendSec);
      this._bendFine(ODY_PARAMS.vco2_fine, bend.from, attackTime, bendSec);
      this._bendActive = true;
    } else if (this._bendActive === true) {
      // 前の音のベンドが残らないよう音色の値へ戻す(即時設定なのでworklet側のランプも打ち切られる)
      this._postParam(ODY_PARAMS.vco1_fine, this._baseFine(ODY_PARAMS.vco1_fine), attackTime);
      this._postParam(ODY_PARAMS.vco2_fine, this._baseFine(ODY_PARAMS.vco2_fine), attackTime);
      this._bendActive = false;
    }
    let lfoDepth = this._baseLfoDepth;
    let lfoFreq = this._baseLfoFreq;
    if (vib && typeof vib.depthCents === 'number' && vib.depthCents > 0) {
      lfoDepth = this._baseLfoDepth + Math.min(VIB_VCF_ADD_MAX, vib.depthCents * VIB_VCF_SCALE);
      if (typeof vib.rateHz === 'number' && vib.rateHz > 0) lfoFreq = vib.rateHz;
    }
    this._postParam(ODY_PARAMS.vcf_lfo_depth, lfoDepth, attackTime);
    this._postParam(ODY_PARAMS.lfo_freq, lfoFreq, attackTime);

    if(DEB) console.log(`[OdySynth] triggerAttack: note=${note} (midi=${midi.toFixed(1)}) vel=${v.toFixed(2)} at=${attackTime.toFixed(3)} preset=${this.currentPreset?.name}`);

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
   * ゲイン設定
   * @param {number} gain
   * @param {number} [time]
   */
  setGain(gain, time) {
    if (!this.output) return;
    // 他の音源と同じく、渡された値は 0-1 の倍率として扱い defaultGain に掛ける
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
   * ody.cpp の音量 EG のアタックは直線(0→1 を attack 秒)なので、最大の半分に届くのは attack の半分
   */
  getAttackLead() {
    const p = this.currentPreset;
    if ((p == null) || (typeof p.attack != "number")) return 0;
    return p.attack * 0.5;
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

export default OdySynth;
