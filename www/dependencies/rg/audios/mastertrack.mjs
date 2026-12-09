// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/mastertrack.mjs) for umakamon2. Unmodified below this header.

// mastertrack.mjs
//
// 2026版 マスタートラック (MasterTrack)
// 全音源の最終集約先として、全体ゲイン・マスターエフェクト・マスターコンプレッサー・
// マスターリミッター・アナライザーを一元管理する。

const DEB = false;

// マスター段の既定パラメータ
// コンプレッサー: トランジェント(打撃感)を損なわずに全体を接着(Glue)するソフト設定
const DEFAULT_MASTER_COMP = {
  threshold: -12.0, // dB
  knee: 12.0,       // soft knee
  ratio: 2.5,       // 緩やかなコンプレッション
  attack: 0.025,    // 25ms (アタック感を逃さず維持)
  release: 0.200    // 200ms
};

// リミッター: 突発的な過大入力やレゾナンスによるクリッピングを確実に防ぐ安全リミッター
const DEFAULT_MASTER_LIMITER = {
  ceiling: -1.5,    // threshold dB
  knee: 0.0,
  ratio: 20.0,
  attack: 0.002,    // 2ms
  release: 0.150    // 150ms
};

const DEFAULT_MASTER_GAIN = 0.5;

export class MasterTrack {
  /**
   * @param {AudioContext|OfflineAudioContext} [audioContext]
   * @param {AudioNode} [destination]
   */
  constructor(audioContext, destination) {
    this.ctx = audioContext || null;
    this.destination = destination || null;

    this.inputNode = null;
    this.gainNode = null;
    this.compressorNode = null;
    this.limiterNode = null;
    this.analyserNode = null;

    this.effectNodes = [];
    this.tracks = new Map(); // trackId -> AudioNode

    if (this.ctx) {
      this.init(this.ctx, this.destination);
    }
  }

  /**
   * 初期化 (AudioContextおよびマスターノードチェーンの構築)
   * @param {AudioContext|OfflineAudioContext} ctx
   * @param {AudioNode} [destination=ctx.destination]
   */
  init(ctx, destination) {
    this.ctx = ctx;
    this.destination = destination || ctx.destination;

    this.inputNode = this.ctx.createGain();
    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = DEFAULT_MASTER_GAIN;

    // マスターバスコンプレッサー (接着・ダイナミクス保持)
    this.compressorNode = this.ctx.createDynamicsCompressor();
    this.compressorNode.threshold.value = DEFAULT_MASTER_COMP.threshold;
    this.compressorNode.knee.value = DEFAULT_MASTER_COMP.knee;
    this.compressorNode.ratio.value = DEFAULT_MASTER_COMP.ratio;
    this.compressorNode.attack.value = DEFAULT_MASTER_COMP.attack;
    this.compressorNode.release.value = DEFAULT_MASTER_COMP.release;

    // マスターリミッター (安全シーリング)
    this.limiterNode = this.ctx.createDynamicsCompressor();
    this.limiterNode.threshold.value = DEFAULT_MASTER_LIMITER.ceiling;
    this.limiterNode.knee.value = DEFAULT_MASTER_LIMITER.knee;
    this.limiterNode.ratio.value = DEFAULT_MASTER_LIMITER.ratio;
    this.limiterNode.attack.value = DEFAULT_MASTER_LIMITER.attack;
    this.limiterNode.release.value = DEFAULT_MASTER_LIMITER.release;

    // アナライザー (メーター・可視化用)
    this.analyserNode = this.ctx.createAnalyser();
    this.analyserNode.fftSize = 1024;

    this.rebuildChain();
  }

  /**
   * マスター音量の設定
   * 引数パターン1: setGain({ gain, at, rampType })
   * 引数パターン2: setGain(gain, at) (後方互換用)
   * @param {number|Object} optionsOrGain
   * @param {number} [atTime]
   */
  setGain(optionsOrGain, atTime) {
    if (!this.gainNode) return;

    let gain = DEFAULT_MASTER_GAIN;
    let at = undefined;
    let rampType = 'linear';

    if (typeof optionsOrGain === 'object' && optionsOrGain !== null) {
      gain = optionsOrGain.gain ?? DEFAULT_MASTER_GAIN;
      at = optionsOrGain.at;
      rampType = optionsOrGain.rampType || 'linear';
    } else if (typeof optionsOrGain === 'number') {
      gain = optionsOrGain;
      at = atTime;
    }

    const currentTime = this.ctx ? this.ctx.currentTime : 0;
    if (at === undefined || at === null || at <= currentTime) {
      this.gainNode.gain.cancelScheduledValues(currentTime);
      this.gainNode.gain.setValueAtTime(gain, currentTime);
    } else {
      if (rampType === 'exponential') {
        const safeGain = Math.max(0.0001, gain);
        this.gainNode.gain.exponentialRampToValueAtTime(safeGain, at);
      } else {
        this.gainNode.gain.linearRampToValueAtTime(gain, at);
      }
    }
  }

  /**
   * 現在のマスターゲイン値を取得
   * @returns {number}
   */
  getGain() {
    return this.gainNode ? this.gainNode.gain.value : DEFAULT_MASTER_GAIN;
  }

  /**
   * マスターエフェクトの挿入
   * @param {AudioNode|Object} effect
   * @param {number} [at]
   */
  addEffect(effect, at) {
    if (!effect) return;
    if (!this.effectNodes.includes(effect)) {
      this.effectNodes.push(effect);
      this.rebuildChain();
    }
  }

  /**
   * エフェクトパラメータの変更
   * @param {AudioNode|Object} effect
   * @param {string} param
   * @param {number} value
   * @param {number} [at]
   */
  setEffectParam(effect, param, value, at) {
    if (!effect) return;
    const target = effect[param] || (effect.params && effect.params[param]);
    const currentTime = this.ctx ? this.ctx.currentTime : 0;
    const targetTime = at ?? currentTime;

    if (target && target instanceof AudioParam) {
      if (at === undefined) {
        target.cancelScheduledValues(currentTime);
        target.setValueAtTime(value, currentTime);
      } else {
        target.linearRampToValueAtTime(value, targetTime);
      }
    } else if (typeof effect.setParam === 'function') {
      effect.setParam(param, value, at);
    } else if (target !== undefined) {
      effect[param] = value;
    }
  }

  /**
   * マスターエフェクトの削除
   * @param {AudioNode|Object} effect
   * @param {number} [at]
   */
  removeEffect(effect, at) {
    const idx = this.effectNodes.indexOf(effect);
    if (idx !== -1) {
      this.effectNodes.splice(idx, 1);
      this.rebuildChain();
    }
  }

  /**
   * 個別トラック(パート出力ノード)の追加・接続
   * @param {AudioNode} trackNode
   * @param {string} [trackId]
   * @returns {string} trackId
   */
  addTrack(trackNode, trackId) {
    if (!trackNode || !this.inputNode) return null;
    const id = trackId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `track_${Date.now()}_${Math.random()}`);
    trackNode.connect(this.inputNode);
    this.tracks.set(id, trackNode);
    return id;
  }

  /**
   * 個別トラックの切断・削除
   * @param {AudioNode|string} track
   */
  removeTrack(track) {
    if (!this.inputNode) return;
    if (typeof track === 'string') {
      const node = this.tracks.get(track);
      if (node) {
        try { node.disconnect(this.inputNode); } catch(e) {}
        this.tracks.delete(track);
      }
    } else if (track instanceof AudioNode) {
      try { track.disconnect(this.inputNode); } catch(e) {}
      for (const [id, node] of this.tracks.entries()) {
        if (node === track) {
          this.tracks.delete(id);
          break;
        }
      }
    }
  }

  /**
   * マスター入力ノードを取得
   * @returns {AudioNode}
   */
  getInputNode() {
    return this.inputNode || (this.ctx ? this.ctx.destination : null);
  }

  /**
   * コンプレッサー / リミッターのゲインリダクション量(dB)を取得
   * @returns {number}
   */
  getReduction() {
    let r = 0;
    if (this.limiterNode && typeof this.limiterNode.reduction === 'number') {
      r += this.limiterNode.reduction;
    }
    if (this.compressorNode && typeof this.compressorNode.reduction === 'number') {
      r += this.compressorNode.reduction;
    }
    return r;
  }

  /**
   * アナライザーノードを取得
   * @returns {AnalyserNode}
   */
  getAnalyser() {
    return this.analyserNode;
  }

  /**
   * アナライザーの周波数データを取得
   * @param {Uint8Array} array
   * @returns {Uint8Array}
   */
  getByteFrequencyData(array) {
    if (this.analyserNode) {
      this.analyserNode.getByteFrequencyData(array);
    }
    return array;
  }

  /**
   * 内部ノードチェーンの再構築
   * inputNode -> [effects...] -> gainNode -> compressorNode -> limiterNode -> analyserNode -> destination
   */
  rebuildChain() {
    if (!this.inputNode || !this.gainNode || !this.compressorNode || !this.limiterNode || !this.analyserNode) {
      return;
    }

    try { this.inputNode.disconnect(); } catch(e) {}
    try { this.gainNode.disconnect(); } catch(e) {}
    try { this.compressorNode.disconnect(); } catch(e) {}
    try { this.limiterNode.disconnect(); } catch(e) {}
    try { this.analyserNode.disconnect(); } catch(e) {}

    let current = this.inputNode;

    for (const effect of this.effectNodes) {
      const effectIn = effect.inputNode || effect.input || effect;
      const effectOut = effect.outputNode || effect.output || effect;
      try { current.disconnect(); } catch(e) {}
      current.connect(effectIn);
      current = effectOut;
    }

    current.connect(this.gainNode);
    this.gainNode.connect(this.compressorNode);
    this.compressorNode.connect(this.limiterNode);
    this.limiterNode.connect(this.analyserNode);

    const dest = this.destination || (this.ctx ? this.ctx.destination : null);
    if (dest) {
      this.analyserNode.connect(dest);
    }
  }

  /**
   * マスタートラックの破棄・ノード切断
   */
  dispose() {
    try { if (this.inputNode) this.inputNode.disconnect(); } catch(e) {}
    try { if (this.gainNode) this.gainNode.disconnect(); } catch(e) {}
    try { if (this.compressorNode) this.compressorNode.disconnect(); } catch(e) {}
    try { if (this.limiterNode) this.limiterNode.disconnect(); } catch(e) {}
    try { if (this.analyserNode) this.analyserNode.disconnect(); } catch(e) {}
    for (const [id, node] of this.tracks.entries()) {
      try { node.disconnect(); } catch(e) {}
    }
    this.tracks.clear();
    this.effectNodes = [];
    this.inputNode = null;
    this.gainNode = null;
    this.compressorNode = null;
    this.limiterNode = null;
    this.analyserNode = null;
    this.ctx = null;
    this.destination = null;
  }
}

export default MasterTrack;
