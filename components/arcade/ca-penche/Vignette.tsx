"use client";

import { useEffect, useRef } from "react";
import type { PropsVignette } from "../types";
import { basDeVue, dessinerScene } from "./dessin";
import { decoder } from "./instantane";

/** La tour d'un adversaire, redessinée à chaque instantané reçu. */
export default function Vignette({ scene }: PropsVignette) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current, ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const l = el.clientWidth, h = el.clientHeight, ppp = window.devicePixelRatio || 1;
    el.width = l * ppp; el.height = h * ppp;
    ctx.setTransform(ppp, 0, 0, ppp, 0, 0);
    const d = scene ? decoder(scene) : null;
    dessinerScene(ctx, l, h, basDeVue(d?.sommet ?? 0, l, h), d?.scene ?? { objets: [], tenu: null, inclinaison: 0 }, false);
  }, [scene]);
  return <canvas ref={ref} style={{ width: "100%", height: "100%", display: "block" }} />;
}
