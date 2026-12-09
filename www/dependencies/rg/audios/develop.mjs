// (C)2026 D.F.Mac. @TripArts Music
// Copied from RG (ommf2024/2026/libs/audios/develop.mjs) for umakamon2. Unmodified below this header.

// develop.mjs (クライアント側)
//
// 刻みの「発展」(2026/plan3.md §15)の適用部分。ARPの小節組み立ては player.mjs 側にあるため、
// ここに置いて player._buildArpBar() から使う。
//
// **曲ごとの性格(plan)はサーバーが決める**(lib2026/develop.mjs の plan())。
// クライアントで乱数を引くと書き出しと再生で別物になるため(plan3 §8.1)、
// ここには plan() を置かず、master.arpDevelop で渡ってきたものをそのまま使う。
// 変形の中身と定数はサーバー側と同じにすること(片方だけ変えると書き出しとズレる)。

const STEPS = 16;

// その小節で変形を掛けるか。bar だけで決まる(乱数を使わない)。
function active(p, bar, energyValue){
  if(p.restateEvery > 0 && (bar % p.restateEvery) == 0) return false; // 素の型を再提示する小節
  // strength と energy で「掛かりやすさ」を作る。barのハッシュで散らす(毎回同じ結果になる)
  let h = ((bar * 2654435761) ^ 0x9e3779b9) >>> 0;
  let r = ((h ^ (h >>> 13)) % 1000) / 1000;
  let th = Math.min(0.95, p.strength + (energyValue * 0.25));
  return r < th;
}

// 16ステップのスロット配列(null=休符)を発展させる。
//   slots: 長さ16の配列。中身は何でもよい(ベースは{off,vel,...}、コード/ARPは true)
//   ctx: {bar, energy, isFill, letter}
function slots(src, p, ctx){
  if(src == null || p == null) return src;
  let bar = (ctx != undefined && ctx.bar != undefined)? ctx.bar : 0;
  let energyValue = (ctx != undefined && ctx.energy != undefined)? ctx.energy : 0.5;
  let out = new Array(STEPS).fill(null);

  // ① ポリメーター: 型を p.cycle の周期で並べ、この小節の窓を切り出す
  let base = src;
  if(p.cycle != STEPS){
    let cell = new Array(p.cycle).fill(null);
    for(let s=0;s<STEPS;s++){
      if(src[s] == null) continue;
      let c = s % p.cycle;
      if(cell[c] == null) cell[c] = src[s];
    }
    base = new Array(STEPS).fill(null);
    for(let i=0;i<STEPS;i++){
      base[i] = cell[((bar * STEPS) + i) % p.cycle];
    }
  }

  if(!active(p, bar, energyValue)){
    return base; // 素の型(ポリメーターだけは常時掛ける=曲の骨格になるため)
  }

  // ② 逆行
  let cur = base;
  if((p.retroEvery > 0) && ((bar % p.retroEvery) == (p.retroEvery - 1))){
    let r = new Array(STEPS).fill(null);
    for(let s=0;s<STEPS;s++){
      if(cur[s] != null) r[STEPS - 1 - s] = cur[s];
    }
    cur = r;
  }

  // ③ 伸縮(非対称な格子へ写す)
  if((p.stretchEvery > 0) && ((bar % p.stretchEvery) >= (p.stretchEvery - 2))){
    let r = new Array(STEPS).fill(null);
    for(let s=0;s<STEPS;s++){
      if(cur[s] == null) continue;
      let d = Math.round(s * p.stretchNum / p.stretchDen) % STEPS;
      if(r[d] == null) r[d] = cur[s];
    }
    cur = r;
  }

  // ④ 位相ずらし
  let rot = (p.rotStep > 0 && p.rotEvery > 0)? ((p.rotStep * Math.floor(bar / p.rotEvery)) % STEPS) : 0;
  if(rot > 0){
    for(let s=0;s<STEPS;s++){
      if(cur[s] != null) out[(s + rot) % STEPS] = cur[s];
    }
  }else{
    for(let s=0;s<STEPS;s++) out[s] = cur[s];
  }
  return out;
}

// 位置配列(例 [0,3,6,10])版。コード/ARPのように「鳴らす位置」だけを持つパート用。
function steps(list, p, ctx){
  if(list == null || p == null) return list;
  let src = new Array(STEPS).fill(null);
  for(let cnt=0;cnt<list.length;cnt++){
    let s = list[cnt];
    if((s >= 0)&&(s < STEPS)) src[s] = true;
  }
  let out = slots(src, p, ctx);
  let res = [];
  for(let s=0;s<STEPS;s++){
    if(out[s] != null) res.push(s);
  }
  return res;
}

export default { slots, steps };
