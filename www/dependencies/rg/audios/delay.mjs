// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/delay.mjs) for umakamon2. Unmodified below this header.

// delay.mjs
// Stereo ping-pong delay insert.
// Connect: source → delay.input → delay → destination
//
// Delay time tracks BPM (1/4 beat = 16th note); feedback accepts MIDI 0-127.

const DEB = false;

const FEEDBACK_MAX = 0.7;
const WET_LEVEL    = 0.3;
const DEFAULT_BPM  = 130;

function bpmToDelayTime(bpm) {
  return 60 / bpm / 4; // 1/4 beat (16th note)
}

class Delay {
  constructor(context) {
    this.context = context;
    this._input = context.createGain();

    let t = bpmToDelayTime(DEFAULT_BPM);
    this._delayL = context.createDelay(2.0);
    this._delayR = context.createDelay(2.0);
    this._delayL.delayTime.value = t;
    this._delayR.delayTime.value = t;

    this._feedbackL = context.createGain();
    this._feedbackR = context.createGain();
    this._feedbackL.gain.value = 0;
    this._feedbackR.gain.value = 0;

    this._panL = context.createStereoPanner();
    this._panR = context.createStereoPanner();
    this._panL.pan.value = -1;
    this._panR.pan.value =  1;

    this._wetGain = context.createGain();
    this._wetGain.gain.value = WET_LEVEL;

    // input → delayL → panL → wetGain (left tap)
    this._input.connect(this._delayL);
    this._delayL.connect(this._panL);
    this._panL.connect(this._wetGain);

    // delayL → feedbackL → delayR → panR → wetGain (right tap)
    this._delayL.connect(this._feedbackL);
    this._feedbackL.connect(this._delayR);
    this._delayR.connect(this._panR);
    this._panR.connect(this._wetGain);

    // delayR → feedbackR → delayL (ping-pong loop)
    this._delayR.connect(this._feedbackR);
    this._feedbackR.connect(this._delayL);

    if(DEB) console.log("Delay created t=" + (t * 1000).toFixed(1) + "ms");
  }

  get input() {
    return this._input;
  }

  connect(destination) {
    this._wetGain.connect(destination);
    return this;
  }

  setBPM(bpm) {
    let t = bpmToDelayTime(bpm);
    this._delayL.delayTime.setValueAtTime(t, this.context.currentTime);
    this._delayR.delayTime.setValueAtTime(t, this.context.currentTime);
    if(DEB) console.log("Delay.setBPM " + bpm + " => " + (t * 1000).toFixed(1) + "ms");
  }

  // BPM非依存の秒指定(最大2.0秒)。ドローン用ロングディレイに使う
  setTimeSec(sec) {
    let t = Math.min(2.0, Math.max(0.001, sec));
    this._delayL.delayTime.setValueAtTime(t, this.context.currentTime);
    this._delayR.delayTime.setValueAtTime(t, this.context.currentTime);
    if(DEB) console.log("Delay.setTimeSec " + t);
  }

  setFeedback(midi) {
    let fb = (midi / 127) * FEEDBACK_MAX;
    this._feedbackL.gain.setValueAtTime(fb, this.context.currentTime);
    this._feedbackR.gain.setValueAtTime(fb, this.context.currentTime);
    if(DEB) console.log("Delay.setFeedback " + midi + " => " + fb.toFixed(3));
  }

  // 2026版追加: wetレベルを直接指定する(既定はWET_LEVEL=0.3)
  setWet(level) {
    this._wetGain.gain.setValueAtTime(level, this.context.currentTime);
    if(DEB) console.log("Delay.setWet " + level);
  }

  dispose() {
    if(this._input)     { this._input.disconnect();     this._input = null; }
    if(this._delayL)    { this._delayL.disconnect();    this._delayL = null; }
    if(this._delayR)    { this._delayR.disconnect();    this._delayR = null; }
    if(this._feedbackL) { this._feedbackL.disconnect(); this._feedbackL = null; }
    if(this._feedbackR) { this._feedbackR.disconnect(); this._feedbackR = null; }
    if(this._panL)      { this._panL.disconnect();      this._panL = null; }
    if(this._panR)      { this._panR.disconnect();      this._panR = null; }
    if(this._wetGain)   { this._wetGain.disconnect();   this._wetGain = null; }
  }
}

export default Delay;
