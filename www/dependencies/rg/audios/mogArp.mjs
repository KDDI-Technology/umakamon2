// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/mogArp.mjs) for umakamon2. Unmodified below this header.

// moogArp.mjs
//
// 2026版 Mog (Model D) Wasm シンセサイザーによるアルペジエーター
// LightArp / Arp と共通のインターフェースを持ち、player.mjs から透過的に利用可能。

import MogSynth, { MOG_PRESETS } from "./mogSynth.mjs";

const DEB = false;
const ARP_MAX_NOTE = 96;
const GLIDE_TIME = 0.035;
const GLIDE_INTERVAL = 2.5;
const GLIDE_MIN_RATIO = 1.49; // 7半音以上の跳躍

const MOOG_ARP_PRESETS = [
  "mog-classic-arp",
  "mog-space-arp",
  "mog-fat-lead",
  "mog-lucky-lead",
  "mog-prog-lead"
];

export class MogArp {
  constructor(context, options = {}) {
    this.context = context;
    this.bpm = 120;
    this.intvTime = 60 / this.bpm / 4;
    this.cnt = 0;
    this.lastFreq = 440;
    this.lastMidi = 60;
    this.phrase = null;
    this.phraseA = null;
    this.phraseB = null;
    this.freeRun = false;
    this.chordCore = 0;
    this.rotate = 0;
    this.bars = 0;
    this.program = null;
    this.glideProb = 0;
    this._lastGlideAt = -100;
    this.mughajamCents = null;

    this.presetKey = options.preset || "mog-classic-arp";
    this.synth = new MogSynth(context, { role: "arp", gain: options.gain ?? 1.0 });
    this.synth.init(this.presetKey);
    this.gain = this.synth.output;
    this.loaded = true;
  }

  get ready() {
    return this.synth ? this.synth.ready : true;
  }

  setBPM(bpm) {
    this.bpm = bpm;
    this.intvTime = 60 / this.bpm / 4;
  }

  setReverb(lv) {
    // no-op
  }

  setGain(gain, at) {
    if (this.synth) {
      this.synth.setGain(gain, at);
    }
  }

  resetParam() {
    const idx = Math.floor(Math.random() * MOOG_ARP_PRESETS.length);
    this.presetKey = MOOG_ARP_PRESETS[idx];
    if (this.synth) {
      this.synth.loadPreset(this.presetKey);
    }
  }

  resetPos() {
    this.cnt = 0;
  }

  setPhrase(plan) {
    this.phrase = (plan != null && plan.steps != undefined && plan.steps.length > 0) ? plan : null;
    this.phraseA = (this.phrase != null) ? this.phrase.steps : null;
    this.phraseB = ((plan != null) && (plan.altSteps != undefined) && (plan.altSteps.length > 0)) ? plan.altSteps : null;
    this.freeRun = ((plan != null) && (plan.freeRun == true));
    this.rotate = 0;
    this.bars = 0;
  }

  useVariant(useB) {
    if (this.phrase == null) return;
    const want = (useB && (this.phraseB != null)) ? this.phraseB : this.phraseA;
    if ((want == null) || (this.phrase.steps === want)) return;
    this.phrase.steps = want;
    this.rotate = 0;
  }

  setChordCore(core) {
    this.chordCore = (core != undefined) ? core : 0;
  }

  advanceBar() {
    this.bars++;
    if ((this.phrase != null) && (this.phrase.rotateBars > 0) && ((this.bars % this.phrase.rotateBars) == 0)) {
      this.rotate = (this.rotate + 1) % this.phrase.steps.length;
    }
  }

  setGlide(prob) {
    this.glideProb = (prob > 0) ? prob : 0;
  }

  setMughajam(cents) {
    this.mughajamCents = (cents != null) ? cents : null;
  }

  _centsFor(note) {
    if (this.mughajamCents == null) return 0;
    return this.mughajamCents[((note % 12) + 12) % 12] || 0;
  }

  setProgram(program) {
    if ((program == null) || (program === this.program)) return;
    this.program = program;
    this.presetKey = MOOG_ARP_PRESETS[program % MOOG_ARP_PRESETS.length];
    if (this.synth) {
      this.synth.loadPreset(this.presetKey);
    }
  }

  getTimbreName() {
    return this.presetKey || MOOG_ARP_PRESETS[0];
  }

  play(chord, _div, nextTime, vel) {
    if (!chord || chord.length === 0 || !this.synth) return;
    const div = (_div > 4) ? 4 : _div;
    if (!(div >= 1)) return;
    const intv = this.intvTime / div;
    const velScale = (vel != undefined) ? (vel / 127) : 0.85;

    for (let cnt = 0; cnt < div; cnt++) {
      const t = nextTime + intv * cnt;
      const note = this.selectNote(chord);
      this.cnt++;

      let portamento = 0;
      if ((this.glideProb > 0) && (this.lastMidi > 0) && ((t - this._lastGlideAt) > GLIDE_INTERVAL)) {
        const diff = Math.abs(note - this.lastMidi);
        if (diff >= 7 && (Math.random() < this.glideProb)) {
          portamento = Math.min(GLIDE_TIME, intv * 0.6);
          this._lastGlideAt = t;
        }
      }

      const noteLen = Math.min(intv * 0.85, 0.22);
      const attackSec = Math.min(0.015, noteLen * 0.3);

      this.synth.triggerAttack(note, t, attackSec, portamento, null, this._centsFor(note), null, velScale);
      this.synth.triggerRelease(t + noteLen);

      this.lastMidi = note;
    }
  }

  // plan6: 主題を持つ ARP(サーバーの seq[].arpMel)。主題の音(1音)をそのまま鳴らす。
  // 2026-12-04: arp.mjs にしか無く、Mog の ARP で主題を持つ曲を鳴らすと player.playNote が毎ステップ例外を出して曲が進まなくなっていた
  playMel(note, nextTime, vel) {
    if ((note == undefined) || (note == null) || isNaN(note) || !this.synth) return;
    let n = note;
    while (n > ARP_MAX_NOTE) n -= 12;
    const velScale = (vel != undefined) ? (vel / 127) : 0.85;
    const noteLen = Math.min(this.intvTime * 0.85, 0.22); // 16分1つ分(play の div=1 と同じ)
    const attackSec = Math.min(0.015, noteLen * 0.3);
    this.synth.triggerAttack(n, nextTime, attackSec, 0, null, this._centsFor(n), null, velScale);
    this.synth.triggerRelease(nextTime + noteLen);
    this.lastMidi = n;
  }

  selectNote(chord) {
    if (this.phrase != null) {
      return this.selectFromPhrase(chord);
    }
    const rand = Math.random();
    let shift;
    if (rand > 0.95) {
      shift = 48;
    } else if (rand > 0.6) {
      shift = 36;
    } else {
      shift = 24;
    }
    const idx = (chord.length - 1) - (this.cnt % chord.length);
    return chord[idx] + shift;
  }

  selectFromPhrase(chord) {
    const steps = this.phrase.steps;
    const step = steps[(this.cnt + this.rotate) % steps.length];
    const core = (this.chordCore > 0 && this.chordCore <= chord.length) ? this.chordCore : chord.length;
    let idx;
    if ((step.t == true) && (core < chord.length)) {
      const tenNum = chord.length - core;
      idx = core + (this.cnt % tenNum);
    } else {
      idx = step.d % core;
    }
    let note = chord[idx] + step.o;
    if (this._liftOctave()) note += 12;
    return (note > ARP_MAX_NOTE) ? (note - 12) : note;
  }

  _liftOctave() {
    const p = this.phrase;
    if (p == null) return false;
    if ((p.liftEvery > 0) && ((this.bars % p.liftEvery) == (p.liftEvery - 1))) return true;
    return (p.liftProb > 0) && (Math.random() < p.liftProb);
  }

  dispose() {
    if (this.synth) {
      this.synth.dispose();
      this.synth = null;
    }
    this.gain = null;
    this.loaded = false;
  }
}

export default MogArp;
