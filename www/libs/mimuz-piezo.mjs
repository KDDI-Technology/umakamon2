/*

 mimuz-piezo.mjs  mi:muz piezo（ピエゾ MIDI コントローラー）の Web アプリ用ドライバ（Web MIDI / Node.js）

 Programmed by Claude Code

 ver. history

 - 2026/12/14 : Start Writing

*/
// USB-MIDI でつながった mi:muz piezo を見つけ、叩かれたことをイベントで知らせる。
// ブラウザ（Web MIDI）と Node.js（20 以降、@julusian/midi）の両方で、同じコードが動く。
// API の形は mimuz-link（https://github.com/mimuz/mimuz-link）の web/www/drivers/mimuz-link.mjs に合わせている。
//
// 1 台だけ使うとき（デバイスドライバ。mimuz-link の MimuzDevice に相当）:
//   import PiezoDevice from './drivers/mimuz-piezo.mjs';
//   const pad = new PiezoDevice();                  // 複数台から選ぶなら new PiezoDevice({ uid: 'f&7PAeB8sFE' })
//   pad.addEventListener('hit', (e) => console.log(e.detail.velocity));
//   pad.addEventListener('connect', () => console.log('connected', pad.name));
//   await pad.open();                               // MIDI が使えなければ理由付きで reject
//
// 何台もまとめて扱うとき（mimuz-link の MimuzLink に相当）:
//   import { PiezoLink } from './drivers/mimuz-piezo.mjs';
//   const link = await new PiezoLink().init();      // MIDI が使えなければ null（理由は link.error）
//   link.addEventListener('hit', (e) => console.log(e.detail.piezo.uid, e.detail.velocity));
//   link.addEventListener('change', () => console.log(link.devices.map((p) => p.name)));
//
// Node.js では @julusian/midi を渡す（アプリの node_modules から読み込ませるため）。終わったら close() する。
// 開いた MIDI ポートがあるあいだ、Node.js のプロセスは終わらない:
//   const pad = await new PiezoDevice().open({ nodeMidi: await import('@julusian/midi') });
//   ...
//   pad.close();
//
// デバイスについて（firmware/piezo_midi/piezo_midi.ino）:
//   - USB-MIDI のデバイス名とポート名は "mi:muz:piezo-<固有 ID 11 文字>"。固有 ID は RP2040 のチップごとに異なり、
//     0-9 A-Z a-z @ & の 11 文字。ポート名は OS によって前後に文字が付くので、名前の中から探す。
//   - 叩かれると Note ON（CH2、Note 90、ベロシティ 1〜127）を送る。Note OFF は送らない。
//   - PC からデバイスへ送るものは無いので、このドライバは入力ポートだけを開く。SysEx の許可も求めない。

export const NAME_PREFIX = 'mi:muz:piezo-';
export const UID_LEN = 11;
export const CHANNEL = 2;   // 叩いたときの Note ON のチャンネル（1〜16）
export const NOTE = 90;     // 叩いたときの Note ON のノート番号

const NAME_RE = /mi:muz:piezo-([0-9A-Za-z@&]{11})/;

const isNode = typeof process !== 'undefined' && !!process.versions?.node;

class Emitter extends EventTarget {
  emit(type, detail = {}) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

// ポート名からデバイス名と固有 ID を取り出す。mi:muz piezo のポートでなければ null。
export function parseName(portName) {
  const m = NAME_RE.exec(portName ?? '');
  return m ? { name: NAME_PREFIX + m[1], uid: m[1] } : null;
}

// 叩いたときの Note ON なら、そのベロシティ（1〜127）。そうでなければ 0。
export function hitVelocity(data) {
  const [status, d1, d2] = data;
  return status === (0x90 | (CHANNEL - 1)) && d1 === NOTE && d2 > 0 ? d2 : 0;
}

// ======================================================================================================
// Piezo: 1 台の mi:muz piezo（固有 ID ごとに 1 つ）。
// 抜き差ししても同じオブジェクトのままなので、持ち続けてよい。PiezoLink の devices / find() / findAll() から得る。
//   プロパティ: name, uid, connected, input（MIDIInput、つながっていないときは null）, hits（叩かれた回数）
//   イベント  : connect, disconnect, hit（{ velocity, timeStamp }）, midi（{ data, timeStamp }。受けたすべて）
// ======================================================================================================
export class Piezo extends Emitter {
  constructor(link, name, uid) {
    super();
    this.link = link;
    this.name = name;
    this.uid = uid;
    this.input = null;
    this.connected = false;
    this.hits = 0;
    this._onMessage = (e) => this._message(e);
  }

  _attach(input) {
    if (this.input && this.input !== input) this._unlisten();
    this.input = input;
    input.addEventListener('midimessage', this._onMessage);
    // addEventListener では Web MIDI の入力ポートは開かないので、明示して開く
    input.open().catch((e) => this.link._warn(`${this.name}: ${e.message}`));
    if (!this.connected) {
      this.connected = true;
      this.emit('connect');
    }
  }

  _detach({ close = false } = {}) {
    const input = this.input;
    this._unlisten();
    this.input = null;
    if (close && input) input.close().catch(() => {});
    if (this.connected) {
      this.connected = false;
      this.emit('disconnect');
    }
  }

  _unlisten() {
    this.input?.removeEventListener('midimessage', this._onMessage);
  }

  _message(e) {
    const data = e.data;
    if (!data?.length) return;
    const timeStamp = e.timeStamp ?? performance.now();
    this.emit('midi', { data, timeStamp });
    this.link.emit('midi', { piezo: this, data, timeStamp });
    const velocity = hitVelocity(data);
    if (!velocity) return;
    this.hits++;
    this.emit('hit', { velocity, timeStamp });
    this.link.emit('hit', { piezo: this, velocity, timeStamp });
  }
}

// ======================================================================================================
// PiezoLink: アプリから見えるすべての mi:muz piezo。
//   new PiezoLink({ nodeMidi, pollMs })
//     nodeMidi: Node.js のみ。@julusian/midi のモジュール（省略すると node-midi-access.mjs の場所から読み込む）
//     pollMs  : Node.js のみ。抜き差しを調べる間隔（ミリ秒、既定 500）。RtMidi は抜き差しを知らせないため
//   await init()       MIDI を開き、探し始める。自身を返す。MIDI が使えなければ null（理由は error）
//   error              init() が null を返した理由（利用者向けの文）。それ以外は ''
//   close()            ポートを閉じて止める（Node.js ではこのあとプロセスが終われる）
//   devices            つながっている Piezo[]（名前順）
//   all                これまでに見つかった Piezo[]（抜かれたものも含む、名前順）
//   find(sel)          sel に合う最初のつながっている Piezo、無ければ null
//   findAll(sel)       sel に合うつながっている Piezo[]
//   matches(p, sel)    p が sel に合うか
//   midi               使っている MIDIAccess（init() 前は null）
//   sel（セレクタ）は { name, uid } のどちらか、または両方。書いたキーはすべて一致する必要がある。{} はすべてに合う。
//   イベント:
//     change  { added: Piezo[], removed: Piezo[] }  つながった／抜かれた（PiezoDevice が追従したあとに知らせる）
//     hit     { piezo, velocity, timeStamp }         どれかが叩かれた
//     midi    { piezo, data, timeStamp }             どれかから MIDI を受けた（hit を含むすべて）
//   timeStamp は Web MIDI と同じく performance.now() の時計のミリ秒。
// ======================================================================================================
export class PiezoLink extends Emitter {
  constructor(options = {}) {
    super();
    this.options = { nodeMidi: null, pollMs: 500, ...options };
    this.midi = null;
    this.error = '';
    this._piezos = new Map();   // uid → Piezo
    this._refs = new Set();     // 追従している PiezoDevice
    this._onState = () => this._scan();
  }

  async init() {
    if (this.midi) return this;
    try {
      if (globalThis.navigator?.requestMIDIAccess) {
        this.midi = await navigator.requestMIDIAccess();
      } else if (isNode) {
        const { requestMIDIAccess } = await import('./node-midi-access.mjs');
        this.midi = await requestMIDIAccess({ lib: this.options.nodeMidi, pollMs: this.options.pollMs });
      } else {
        this.error = 'このブラウザは Web MIDI に対応していません（Chrome か Edge を使ってください）。';
        return null;
      }
    } catch (e) {
      this.midi = null;
      this.error = isNode ? e.message : `MIDI が許可されませんでした（${e.message}）。`;
      return null;
    }
    this.midi.addEventListener('statechange', this._onState);
    this._scan();
    return this;
  }

  close() {
    if (!this.midi) return;
    this.midi.removeEventListener('statechange', this._onState);
    for (const ref of [...this._refs]) ref._unbind();
    this._refs.clear();
    for (const p of this._piezos.values()) p._detach({ close: true });
    this.midi.close?.();   // Node.js のみ（ブラウザの MIDIAccess には無い）
    this.midi = null;
  }

  get devices() { return this.all.filter((p) => p.connected); }
  get all() { return [...this._piezos.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); }

  matches(p, sel = {}) {
    return (sel.name === undefined || p.name === sel.name) && (sel.uid === undefined || p.uid === sel.uid);
  }

  find(sel = {}) { return this.devices.find((p) => this.matches(p, sel)) ?? null; }
  findAll(sel = {}) { return this.devices.filter((p) => this.matches(p, sel)); }

  _warn(msg) {
    if (isNode) console.warn(`mimuz-piezo: ${msg}`);
    else console.warn('mimuz-piezo:', msg);
  }

  // 入力ポートを見直し、つながった／抜かれた Piezo を更新する
  _scan() {
    if (!this.midi) return;
    const now = new Map();   // uid → MIDIInput（同じ ID のポートが複数あれば最初のもの）
    for (const input of this.midi.inputs.values()) {
      if (input.state === 'disconnected') continue;
      const id = parseName(input.name);
      if (id && !now.has(id.uid)) now.set(id.uid, { input, ...id });
    }
    const added = [];
    const removed = [];
    for (const { input, name, uid } of now.values()) {
      let p = this._piezos.get(uid);
      if (!p) {
        p = new Piezo(this, name, uid);
        this._piezos.set(uid, p);
      }
      if (p.connected && p.input === input) continue;
      const was = p.connected;
      p._attach(input);
      if (!was) added.push(p);
    }
    for (const p of this._piezos.values()) {
      if (p.connected && !now.has(p.uid)) {
        p._detach({ close: true });
        removed.push(p);
      }
    }
    if (!added.length && !removed.length) return;
    for (const ref of this._refs) ref._resolve();
    this.emit('change', { added, removed });
  }
}

// ======================================================================================================
// PiezoDevice: 1 台の mi:muz piezo のドライバ。アプリはこれだけを import すればよい。
// sel に合う最初のつながっている Piezo に追従し、抜かれたらほかの合う Piezo に移る（sel が {} のとき）。
//   new PiezoDevice(sel = {})   sel: { uid } か { name } で 1 台を選ぶ。{} ならどれか 1 台
//   await open(options)         探し始める。最初に開いたドライバが PiezoLink を作り、ページ内のドライバで共有する。
//                               options は new PiezoLink() のもの（Node.js では { nodeMidi: await import('@julusian/midi') }）。
//                               { link } でアプリ自身の PiezoLink を使う。MIDI が使えなければ理由付きで reject。自身を返す
//   close()                     追従をやめる（つながっていれば disconnect を知らせる）。
//                               共有の PiezoLink は使うドライバが無くなったら閉じる
//   await ready({ timeout })    つながるまで待つ（timeout ミリ秒で reject、0 は無期限）
//   opened, connected, piezo, link, name, uid
//   onHit(velocity, timeStamp)  継承して上書きできる（hit イベントの前に呼ばれる）
//   イベント:
//     connect     つながった（open() の前から つながっていれば、open() のときに知らせる）
//     disconnect  抜かれた
//     change      追従する Piezo が別の 1 台に替わった（つながったまま）
//     hit         { velocity, timeStamp }  叩かれた
//     midi        { data, timeStamp }      MIDI を受けた（hit を含むすべて）
// ======================================================================================================
let shared = null;   // { link, users: Set<PiezoDevice>, opening: Promise<PiezoLink> }

async function openShared(options) {
  if (!shared) {
    const s = { link: null, users: new Set(), opening: null };
    shared = s;
    s.opening = (async () => {
      const l = new PiezoLink(options);
      if (!(await l.init())) {
        if (shared === s) shared = null;   // 次の open() でもう一度試す
        throw new Error(l.error);
      }
      s.link = l;
      return l;
    })();
  }
  const s = shared;
  await s.opening;
  return s;
}

export default class PiezoDevice extends Emitter {
  constructor(sel = {}) {
    super();
    this.selector = { ...sel };
    this.link = null;
    this.piezo = null;
    this._shared = null;
    this._was = false;   // リスナーに最後に知らせた connected
    this._onHit = (e) => {
      this.onHit(e.detail.velocity, e.detail.timeStamp);
      this.emit('hit', e.detail);
    };
    this._onMidi = (e) => this.emit('midi', e.detail);
  }

  async open(options = {}) {
    if (this.link) return this;
    let link = options.link;
    let s = null;
    if (!link) {
      const { link: _ignored, ...linkOptions } = options;
      s = await openShared(linkOptions);
      if (this.link) return this;   // そのあいだに開かれた
      s.users.add(this);
      link = s.link;
    }
    this._shared = s;
    this.link = link;
    link._refs.add(this);
    this._resolve();
    return this;
  }

  close() {
    if (!this.link) return;
    this._unbind();
    this.link._refs.delete(this);
    this.link = null;
    const s = this._shared;
    this._shared = null;
    if (!s) return;
    s.users.delete(this);
    if (!s.users.size) {
      if (shared === s) shared = null;
      s.link.close();
    }
  }

  // 叩かれたときに呼ばれる（hit イベントの前）。継承したドライバが上書きする
  onHit(velocity, timeStamp) {}

  get opened() { return !!this.link; }
  get connected() { return !!this.piezo?.connected; }
  get name() { return this.piezo?.name ?? ''; }
  get uid() { return this.piezo?.uid ?? ''; }

  ready({ timeout = 0 } = {}) {
    if (!this.link) return Promise.reject(new Error('not_open'));
    if (this.connected) return Promise.resolve(this);
    return new Promise((resolve, reject) => {
      const ok = () => { clearTimeout(t); resolve(this); };
      const t = timeout ? setTimeout(() => { this.removeEventListener('connect', ok); reject(new Error('timeout')); }, timeout) : null;
      this.addEventListener('connect', ok, { once: true });
    });
  }

  _resolve() {
    const cur = this.piezo;
    if (cur?.connected && this.link.matches(cur, this.selector)) return;
    this._bind(this.link.find(this.selector));
  }

  _unbind() {
    this._bind(null);
  }

  // Piezo p（または無し）に追従し、リスナーに変わったことを知らせる
  _bind(p) {
    const old = this.piezo;
    if (old !== p) {
      if (old) {
        old.removeEventListener('hit', this._onHit);
        old.removeEventListener('midi', this._onMidi);
      }
      this.piezo = p;
      if (p) {
        p.addEventListener('hit', this._onHit);
        p.addEventListener('midi', this._onMidi);
      }
    }
    const now = !!p?.connected;
    if (now && !this._was) this.emit('connect');
    else if (!now && this._was) this.emit('disconnect');
    else if (now && old !== p) this.emit('change');
    this._was = now;
  }
}
