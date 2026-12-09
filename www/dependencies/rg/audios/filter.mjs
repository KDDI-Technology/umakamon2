// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/filter.mjs) for umakamon2. Unmodified below this header.

// filter.mjs
// Per-instrument lowpass filter insert.
// Connect: instrument output → filter.input → filter → destination
//
// Cutoff / resonance both accept MIDI 0-127.

const DEB = false;

// MIDI 0-127 → Hz: 20 (closed) → 20000 (fully open)
function midiToCutoff(midi) {
  return 20 * Math.pow(1000, midi / 127);
}

// MIDI 0-127 → Q: 0.5 → 20
function midiToQ(midi) {
  return 0.5 + (midi / 127) * 19.5;
}

class Filter {
  constructor(context) {
    this.context = context;
    this._input = context.createGain();
    this._filter = context.createBiquadFilter();
    this._filter.type = "lowpass";
    this._filter.frequency.value = midiToCutoff(127);
    this._filter.Q.value = midiToQ(0);
    this._input.connect(this._filter);
    if (DEB) console.log("Filter created");
  }

  get input() {
    return this._input;
  }

  connect(destination) {
    this._filter.connect(destination);
    return this;
  }

  setCutoff(midi) {
    this._filter.frequency.setValueAtTime(midiToCutoff(midi), this.context.currentTime);
    if (DEB) console.log("Filter.setCutoff " + midi + " => " + midiToCutoff(midi).toFixed(0) + "Hz");
  }

  setResonance(midi) {
    this._filter.Q.setValueAtTime(midiToQ(midi), this.context.currentTime);
    if (DEB) console.log("Filter.setResonance " + midi + " => Q=" + midiToQ(midi).toFixed(2));
  }

  dispose() {
    if (this._input) { this._input.disconnect(); this._input = null; }
    if (this._filter) { this._filter.disconnect(); this._filter = null; }
  }
}

export default Filter;
