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
//   - 1〜39  : プラス。36 がいちばん高い
//   - 40〜127: マイナス(強く叩きすぎ)
//
// 境目は、2026-12-16 に実機で測ったベロシティに合わせた(1ゲームとふつうの連打、あわせて 211回)。
//   中央値 12、25% 点 6、75% 点 20、90% 点 36、最大 104(77 より上は 1回だけ)。
//   ふつうに叩くと値は低めに出るので、下のしきい値は置かない。ピークは、中央値(12)だと取りやすすぎたので、
//   少し強めに叩いたとき(75% 点と 90% 点の間)にした。
//   ファームウェアを、待ち 50ms・叩きはじめだけを数える形にしてからは、連打が速くなったぶん値が下がった
//   (中央値 9、90% 点 21、最大 41)ので、マイナスを 80 → 40 からにした。ピークは 36(強めに叩いたとき)。
//   ピークを下げると、ふつうの連打でも高い点が入って簡単になるので、ピークは高めにしてある。
// ファームウェア(mi:muz piezo の PEAK_MAX など)を変えたら、測り直して境目を合わせる。
const POINTS = [
  [1,    100],
  [36,   500],   // ピーク(強めに叩いたとき)
  [39,    50],
  [40,  -500],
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
