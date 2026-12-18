// Copied from ~/c/_midi/controller/taiko/driver/taiko.mjs (2026-12-18) for umakamon2.
// Only the import path of mimuz-link.mjs is changed (it is read from RG: /dependencies/rg/audios/).
/*

 taiko.mjs mimuz-link device driver for the hand drum piezo client (taiko_piezo, model "taiko")

 ©2026 by D.F.Mac.@TripArts Music
 Programmed by Claude Code

 ver. history

 - 2026/12/17 : Start Writing
 - 2026/12/17 : Host awake: notes on keepAwake()
 - 2026/12/18 : Defaults as in the firmware of 2026/12/18

*/
// The driver of the taiko: a piezo on a hand drum. Each hit sends a Note On with a velocity from the hit's strength.
//
//   import Taiko from './taiko.mjs';
//   const dev = new Taiko();                   // or new Taiko({ label: 'left' }) when there are several
//   dev.addEventListener('hit', (e) => console.log(e.detail.velocity, e.detail.timeStamp));
//   dev.addEventListener('sync', () => console.log(dev.settings, dev.state));   // read from the device
//   await dev.open();                          // asks for MIDI; rejects with the reason when it is not available
//
//   settings : { channel (1-16), note (0-127), curve ('fixed' = always 127, 'linear', 'log'), threshold (ADC counts
//              1-4094), peakMax (peak for velocity 127, 1-4095), windowUs (peak window, us, 100-20000), maskMs (no
//              detection after a hit, ms, 0-255), risePct (a hit must be this much above the ringing level, %, 0-255,
//              0 = off), ringFallMs (time constant the ringing level falls with, ms, 1-60000), noteOffMs (Note Off
//              after the Note On, ms, 0-10000, 0 = no Note Off), minVelocity (a weaker hit sends nothing, 1-127) }
//   state    : { peak (of the last hit), velocity (of the last hit), hits (number of hits sent, wraps at 256),
//              threshold (in use at the last hit: higher than the setting while the drum still rings), clipped
//              (samples of the last hit at the clip level), noise (largest sample at least 500 ms after a hit) }
//              The state is read with the settings and by readState(); a hit does not read it (the 'hit' event
//              carries the velocity only).
//   synced   : settings and state have been read from the device since it connected. Before that they hold the
//              firmware's defaults.
//   unsaved  : settings were changed with { save: false } and not saved since (as far as this driver knows)
//   events   : hit ({ velocity, note, timeStamp }) for each Note On of the drum (timeStamp: ms on the
//              performance.now() clock), sync ({ settings, state }) each time they have been read from the device,
//              and those of MimuzDevice (connect, disconnect, change, midi)
//   methods  : sync(), readState(), setSettings(), saveSettings(), resetSettings(), resetNoise(), and those of
//              MimuzDevice. They resolve { ok: true } or { ok: false, error } and do not reject.
//
// Reading: the driver reads the settings and the state when the device connects. On its battery the taiko stops
// listening after 10 s without a hit, and the bridge then answers "asleep": the driver reads as soon as the device
// sends something (the next hit). Every set method needs the device to be listening in the same way. An application
// that uses the settings keeps the taiko awake with keepAwake(true) (of MimuzDevice; firmware 2026/12/17 on allows it).
// The settings and the state travel as config commands, so they work through a bridge (ESP-NOW) and over the USB
// serial (openSerial()), not over BLE-MIDI. Hits arrive over every path. The layout of the application area is in
// taiko_piezo.ino.
//
// Several drums, plug and play: Taiko.watch() gives one driver per drum as each connects for the first time.
//   const watch = await Taiko.watch();         // rejects with the reason when MIDI is not available
//   watch.addEventListener('add', (e) => show(e.detail.device));   // a Taiko, already open
//   watch.devices                              // those found so far
//   watch.close();
//
// The import below is the path inside the project folder; change it to where mimuz-link.mjs lies in the application.
import MimuzLink, { MimuzDevice } from '/dependencies/rg/audios/mimuz-link.mjs';   // umakamon2: mimuz-link は RG から読む(サーバーが配る)

const LAYOUT_VERSION = 2;
const OFS_SETTINGS = 0;
const SETTINGS_SIZE = 17;
const OFS_STATE = 64;
const STATE_SIZE = 10;
const OFS_NOISE = OFS_STATE + 8;
const CURVES = ['fixed', 'linear', 'log'];   // settings.curve, in the order of the device's numbers

const DEFAULTS = Object.freeze({
  channel: 2, note: 90, curve: 'log', threshold: 25, peakMax: 350, windowUs: 2000, maskMs: 40, risePct: 100,
  ringFallMs: 40, noteOffMs: 0, minVelocity: 1,
});
const defaultState = () => ({ peak: 0, velocity: 0, hits: 0, threshold: 0, clipped: 0, noise: 0 });

// The settings: their range, and their size in the application area (1 or 2 bytes, after the layout version)
const FIELDS = [
  ['channel', 1, 16, 1], ['note', 0, 127, 1], ['curve', 0, 2, 1], ['threshold', 1, 4094, 2], ['peakMax', 1, 4095, 2],
  ['windowUs', 100, 20000, 2], ['maskMs', 0, 255, 1], ['risePct', 0, 255, 1], ['ringFallMs', 1, 60000, 2],
  ['noteOffMs', 0, 10000, 2], ['minVelocity', 1, 127, 1],
];

const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const fieldValue = (s, key) => (key === 'curve' ? CURVES.indexOf(s.curve) : s[key]);

function settingsError(s) {
  return FIELDS.every(([key, lo, hi]) => isInt(fieldValue(s, key), lo, hi)) ? null : 'bad_value';
}

function settingsBytes(s) {
  const out = [LAYOUT_VERSION];
  for (const [key, , , size] of FIELDS) {
    const v = fieldValue(s, key);
    out.push(v & 0xFF);
    if (size === 2) out.push(v >> 8 & 0xFF);
  }
  return out;
}

function settingsFrom(d) {
  const s = {};
  let at = 1;
  for (const [key, , , size] of FIELDS) {
    const v = size === 2 ? d[at] | d[at + 1] << 8 : d[at];
    s[key] = key === 'curve' ? CURVES[v] ?? 'linear' : v;
    at += size;
  }
  return s;
}

function stateFrom(d) {
  const u16 = (i) => d[i] | d[i + 1] << 8;
  return { peak: u16(0), velocity: d[2], hits: d[3], threshold: u16(4), clipped: u16(6), noise: u16(8) };
}

// What Taiko.watch() resolves: the drums found so far, and 'add' ({ device }) for each new one
class TaikoWatch extends EventTarget {
  constructor(link, Driver) {
    super();
    this.link = link;
    this._byName = new Map();
    this._scan = () => {
      for (const c of link.findAll({ model: Driver.model })) {
        if (this._byName.has(c.name)) continue;
        const device = new Driver({ name: c.name });
        this._byName.set(c.name, device);
        device.open({ link }).then(() => this.dispatchEvent(new CustomEvent('add', { detail: { device } })));
      }
    };
    link.addEventListener('change', this._scan);
    queueMicrotask(this._scan);   // after the caller has added its listener
  }

  get devices() { return [...this._byName.values()]; }

  close() {
    this.link.removeEventListener('change', this._scan);
    for (const d of this._byName.values()) d.close();
    this._byName.clear();
    this.link.close();
  }
}

export default class Taiko extends MimuzDevice {
  static model = 'taiko';
  static defaults = DEFAULTS;

  // Follows every drum (see the top of the file). options: those of new MimuzLink() (in Node.js
  // { nodeMidi: await import('@julusian/midi') })
  static async watch(options = {}) {
    const link = new MimuzLink(options);
    if (!(await link.init())) throw new Error(link.error);
    return new TaikoWatch(link, this);
  }

  constructor(sel) {
    super(sel);
    this.settings = { ...DEFAULTS };
    this.state = defaultState();
    this.synced = false;
    this.unsaved = false;
    this._unsavedBytes = '';          // the settings that wait to be saved
    this._syncing = null;
    this._busy = Promise.resolve();   // the set methods run one after another
    this.addEventListener('connect', () => {
      this.synced = false;
      this.sync();
    });
    this.addEventListener('disconnect', () => { this.synced = false; });
  }

  // Reads the settings and the state from the device. Resolves { ok: true } or { ok: false, error } ("asleep": the
  // device is not listening; it is read at its next hit). Tells 'sync' when it worked.
  sync() {
    if (!this._syncing) this._syncing = this._read().finally(() => { this._syncing = null; });
    return this._syncing;
  }

  // Reads the state only (the last hit and the noise): resolves { ok: true, state } or { ok: false, error }
  readState() {
    return this._queue(async () => {
      const r = await this._try(() => this.appRead(OFS_STATE, STATE_SIZE));
      if (!r.ok) return { ok: false, error: r.error };
      this.state = stateFrom(r.data);
      return { ok: true, state: { ...this.state } };
    });
  }

  // Changes settings and takes them into use from the next millisecond: { channel, note, curve, ... }, only the ones
  // to change. They are saved to the device's flash unless save is false (then they last until it restarts, or until
  // saveSettings() saves them; "unsaved" is true meanwhile). "not_taken": the device refused them.
  setSettings(change, { save = true } = {}) {
    return this._queue(async () => {
      if (!this.synced) {
        const r = await this.sync();
        if (!r.ok) return r;
      }
      const want = { ...this.settings, ...change };
      const bad = settingsError(want);
      if (bad) return { ok: false, error: bad };
      const bytes = settingsBytes(want);
      let r = await this._write(OFS_SETTINGS, bytes);
      if (!r.ok) return r;
      const waiting = this.unsaved;
      r = await this._read();
      if (!r.ok) return r;
      this.unsaved = waiting;   // the read saw new settings because they were just written, not because of a restart
      if (settingsBytes(this.settings).join() !== bytes.join()) return { ok: false, error: 'not_taken' };
      if (save) return this._save();
      this.unsaved = true;
      this._unsavedBytes = bytes.join();
      return { ok: true };
    });
  }

  // Saves the settings in use to the device's flash (after setSettings() with { save: false })
  saveSettings() { return this._queue(() => this._save()); }

  // Back to the firmware's defaults (saved unless save is false)
  resetSettings(opt) { return this.setSettings({ ...DEFAULTS }, opt); }

  // Starts the noise measurement over (state.noise)
  resetNoise() {
    return this._queue(async () => {
      const r = await this._write(OFS_NOISE, [0, 0]);
      if (r.ok) this.state.noise = 0;
      return r;
    });
  }

  // Every message from the device: a Note On of the drum's channel and note is a hit
  onMidi(data, timeStamp) {
    if (!this.synced) this.sync();   // it has just sent, so it is listening
    const [status, d1, d2] = data;
    const s = this.settings;
    if (status >= 0xF0 || (status & 0x0F) !== s.channel - 1) return;
    if ((status & 0xF0) === 0x90 && d2 > 0 && d1 === s.note) this.emit('hit', { velocity: d2, note: d1, timeStamp });
  }

  async _read() {
    const r = await this._try(() => this.appRead(OFS_SETTINGS, OFS_STATE + STATE_SIZE));
    if (!r.ok) return { ok: false, error: r.error };
    const d = r.data;
    if (d[0] !== LAYOUT_VERSION) return { ok: false, error: 'bad_layout' };
    this.settings = settingsFrom(d.subarray(OFS_SETTINGS, OFS_SETTINGS + SETTINGS_SIZE));
    // Other settings than those waiting to be saved: the device has restarted and is back on the saved ones
    if (this.unsaved && settingsBytes(this.settings).join() !== this._unsavedBytes) this.unsaved = false;
    this.state = stateFrom(d.subarray(OFS_STATE, OFS_STATE + STATE_SIZE));
    this.synced = true;
    this.emit('sync', { settings: { ...this.settings }, state: { ...this.state } });
    return { ok: true };
  }

  async _write(offset, bytes) {
    const r = await this._try(() => this.appWrite(offset, bytes));
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  }

  async _save() {
    const r = await this._try(() => this.appFlush());
    if (!r.ok) return { ok: false, error: r.error };
    this.unsaved = false;
    return { ok: true };
  }

  // A config command that got no reply rejects; here it is a result like the others
  async _try(run) {
    try {
      return await run();
    } catch (e) {
      return { ok: false, error: /^timeout/.test(e.message) ? 'timeout' : e.message };
    }
  }

  _queue(run) {
    const p = this._busy.then(run);
    this._busy = p.catch(() => {});
    return p;
  }
}
