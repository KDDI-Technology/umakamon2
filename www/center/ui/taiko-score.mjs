// taiko-score.mjs
// umakamon2 center app : score table for the taiko controller (mimuz-link, model "taiko")
// (C)2026 by KDDI Technology
// Programmed by Claude Code
//
// 太鼓(~/c/_midi/controller/taiko。手持ち太鼓のピエゾを mimuz-link で無線で送る)を叩いたときの得点を、
// ベロシティ(1〜127)ごとに決める表。作りは寿司(piezo-score.mjs)と同じで、高さは寿司の 90%。
//
// 下の POINTS に [ベロシティ, 得点のもと] を書き、その間はまっすぐ結んで埋めてから、SCALE 倍する。
//   - 1〜126: プラス。110 がいちばん高い
//   - 127   : マイナス(強く叩きすぎ)
//
// ★ 境目は見込み(2026-12-18。太鼓の実機の値はまだ測っていない)。
//   太鼓のファームウェアの初期値は、ベロシティを対数のカーブで決め、しきい値 25、ベロシティ 127 になるピーク 350。
//   README の記録では、1打ずつ叩くとピーク 100〜370、連打で 50〜90 なので、ベロシティはおよそ
//   連打 33〜62、1打ずつ 67〜127 になる見込み。ピーク 350 以上(いちばん強く叩いたとき)は、すべて 127 に張り付く。
//   そこで、127 だけをマイナスにし、ピークは強めの 1打(110)にした。寿司のマイナス(約 10%)に近くなるかは、
//   実機で測って合わせる(太鼓の設定のしきい値・ピーク・カーブを変えたときも)。
const POINTS = [
  [1,    100],
  [110,  500],   // ピーク(強めに叩いたとき)
  [126,  250],
  [127, -500]
];

// 全体の倍率。寿司(piezo-score.mjs の SCALE 1.9)の 90%。最高得点(ピーク)は 500 × 1.71 = 855、マイナスは -855
const SCALE = 1.9 * 0.9;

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

export const TAIKO_SCORE = makeTable(POINTS);

// ベロシティから得点を返す
export function taikoScore(velocity){
  const v = Math.max(1, Math.min(127, Math.round(velocity)));
  return TAIKO_SCORE[v];
}
