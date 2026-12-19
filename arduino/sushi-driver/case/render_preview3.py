#!/usr/bin/env python3
# Programmed by Claude Code
"""パターン 3 の確認用の図: preview3_3d.png（分解図）、preview3_top.png（上から見た図と基板の位置）。"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "case"))

import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import Rectangle  # noqa: E402
from mpl_toolkits.mplot3d.art3d import Poly3DCollection  # noqa: E402

import make_case3 as m3  # noqa: E402
import render_preview as rp  # noqa: E402  パターン 1 の描画の部品（読むだけ）


def render_3d(tray, lid):
    fig = plt.figure(figsize=(9, 9))
    ax = fig.add_subplot(projection="3d")
    for m, dz, color in ((tray, 0, "#d9a066"), (lid, 16, "#8fb3d9")):
        t = rp.tris(m.translate((0, 0, dz)))
        ax.add_collection3d(Poly3DCollection(t, facecolors=rp.shade(t, color), edgecolors="none"))
    ax.set_xlim(-8, 38); ax.set_ylim(-10, 36); ax.set_zlim(0, 50)
    ax.set_box_aspect((46, 46, 50))
    ax.view_init(elev=28, azim=40)
    ax.set_axis_off()
    ax.set_title("分解図（ふたを 16 mm 持ち上げて表示）\n右奥がコネクタの切り欠き", fontsize=13)
    fig.savefig(HERE / "preview3_3d.png", dpi=110, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def render_top(tray):
    fig, ax = plt.subplots(figsize=(8, 8))
    for z, col in ((m3.FLOOR - 0.5, "#eeeeee"), (m3.TRAY_H - 0.5, "#d9a066")):
        polys = [p for p in tray.slice(z).to_polygons()]
        ax.add_patch(rp.region_patch(polys, facecolor=col, edgecolor="k", lw=0.8))
    ax.add_patch(Rectangle((0, 0), m3.BOARD_W, m3.GREEN_D, fc="#4caf50", alpha=0.35, ec="g", label="緑基板"))
    ax.add_patch(Rectangle((0, 0), m3.BLUE_W, m3.BOARD_D, fc="#2962ff", alpha=0.3, ec="b", label="RP2040-Zero（推定 18 mm 幅）"))
    ax.add_patch(Rectangle((23, 17), 6, 4, fc="k", alpha=0.6, label="ピエゾのコネクタ（推定）"))
    ax.add_patch(Rectangle((m3.USB_CX - 4.5, 0), 9, 7.5, fc="#999", alpha=0.7, label="USB-C"))
    for x, y, _, d in m3.PRESSERS:
        ax.add_patch(plt.Circle((x, y), d / 2, fc="none", ec="r", ls="--", lw=1.5))
    ax.plot([], [], "r--", label="ふたの押さえ柱")
    ax.set_xlim(-8, 38); ax.set_ylim(-8, 34); ax.set_aspect("equal")
    ax.legend(loc="upper left", fontsize=9, bbox_to_anchor=(0, -0.06), ncol=2)
    ax.set_title("上から見た図（白い面 = 底、茶 = 壁の上面、丸い穴 = ピンの穴）\n手前の辺に USB-C の窓", fontsize=12)
    fig.savefig(HERE / "preview3_top.png", dpi=110, bbox_inches="tight", facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    tray, lid = m3.make_tray(), m3.make_lid()
    render_3d(tray, lid)
    render_top(tray)
