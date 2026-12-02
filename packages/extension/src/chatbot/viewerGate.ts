// Moonly Stream · Chat IA: "Pausar si bajan los espectadores".
//
// El bot deja de escribir cuando el directo baja del umbral y vuelve solo cuando
// lo supera. Para no alternar cuando el número oscila cerca del umbral, cada
// cambio pide VIEWER_GATE_READINGS lecturas seguidas y, para volver, además un
// margen por encima del umbral (histéresis). El número sale de la API pública de
// Kick (livestream.viewer_count), que se lee cada 30 s.

export const DEFAULT_MIN_VIEWERS = 100;
export const VIEWER_GATE_READINGS = 3;

export interface ViewerGate {
  paused: boolean;
  viewers?: number;
  // Lecturas seguidas por debajo del umbral (para pausar) o por encima del margen (para volver).
  streak: number;
  since?: number;
}

export const INITIAL_VIEWER_GATE: ViewerGate = { paused: false, streak: 0 };

/** Umbral para volver a escribir: un 10 % por encima (mínimo 5 espectadores más). */
export function resumeThreshold(minViewers: number): number {
  return Math.max(minViewers + 5, Math.ceil((minViewers * 11) / 10));
}

export function nextViewerGate(
  prev: ViewerGate,
  viewers: number | undefined,
  options: { enabled: boolean; minViewers: number; now: number },
): ViewerGate {
  if (!options.enabled) return INITIAL_VIEWER_GATE;
  // Sin dato (Kick no lo dio): se mantiene el estado y se reinicia la racha.
  if (typeof viewers !== "number" || !Number.isFinite(viewers)) return { ...prev, streak: 0 };
  const min = Math.max(0, Math.round(options.minViewers));
  if (!prev.paused) {
    const streak = viewers < min ? prev.streak + 1 : 0;
    return streak >= VIEWER_GATE_READINGS
      ? { paused: true, viewers, streak: 0, since: options.now }
      : { paused: false, viewers, streak };
  }
  const streak = viewers >= resumeThreshold(min) ? prev.streak + 1 : 0;
  return streak >= VIEWER_GATE_READINGS
    ? { paused: false, viewers, streak: 0, since: options.now }
    : { ...prev, viewers, streak };
}
