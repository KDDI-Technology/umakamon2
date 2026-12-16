// piezo-score.mjs
// umakamon2 center app : score table for the piezo (sushi) controller
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// ピエゾのコントローラー(mi:muz piezo)を叩いたときの得点を、ベロシティ(1〜127)ごとに決める表。
// 叩いたベロシティの値を、そのまま加点する(マイナスのときは、はずれの絵と音になる)。
//
// 下の POINTS に [ベロシティ, 得点のもと] を書き、その間はまっすぐ結んで埋めてから、SCALE 倍する。
// 形を変えるときは POINTS を、全体の高さを変えるときは SCALE を書き換える。
//   - 1〜23   : マイナス(弱すぎ)
//   - 24〜119 : プラス。72 がいちばん高い
//   - 120〜127: 大きくマイナス(強すぎ)
const POINTS = [
  [1,   -100],
  [23,   -20],
  [24,    10],
  [72,   500],   // ピーク
  [119,   50],
  [120, -500],
  [127, -1000]
];

// 全体の倍率。最高得点(ピーク)は 500 × 1.9 = 950。
// カステラ(旧スポンジ)は index.html の onSponge でプラスを 2倍にしてあり(SPONGE_SCALE)、
// ベロシティ 39 のときの平均が約 1911、最高が 3822(39 × 乱数の最大 49 × 2)。
// ピエゾは叩く操作で狙いやすく、毎回ほぼ同じ点を出せるので、カステラの半分ほどにしてつり合いをとる
// (長崎の出し物なので、うまく使えばカステラが有利になるようにする)
const SCALE = 1.9;

function makeTable(points){
  const table = new Array(128).fill(0);   // 0 は使わない(ベロシティ 0 は届かない)
  for(let cnt=0;cnt<points.length-1;cnt++){
    const [v0,s0] = points[cnt];
    const [v1,s1] = points[cnt+1];
    for(let v=v0;v<=v1;v++){
      table[v] = Math.round((s0 + (s1 - s0) * (v - v0) / (v1 - v0)) * SCALE);
    }
  }
  return table;
}

export const PIEZO_SCORE = makeTable(POINTS);

// ベロシティから得点を返す
export function piezoScore(velocity){
  const v = Math.max(1, Math.min(127, Math.round(velocity)));
  return PIEZO_SCORE[v];
}
