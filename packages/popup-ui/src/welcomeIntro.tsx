import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { LOCALE_OPTIONS } from "@moonly-farm/shared/i18n";
import type { LanguageOverride } from "@moonly-farm/shared/models";
import { MOONLY_LOGO_URI } from "./moonlyLogo";

// Moonly Stream · intro de bienvenida (solo la primera vez).
//
// Galaxia rosada que gira despacio detrás del logo. Los rosas son los del logo,
// medidos en branding/moonly-farm-256.png: el aro (#E51F4F) y la esfera
// (#EE2B72 → #EF4683). Con "reducir movimiento" se dibuja una sola vez, quieta.

export const INTRO_SEEN_KEY = "moonly.introSeen";

export const LOGO_PINK = "#E51F4F";
const SPHERE_PINK = "#EE2B72";
const SPHERE_LIGHT = "#EF4683";
const SPACE = "#07020a";

const COPY: Record<string, { tagline: string; start: string; language: string }> = {
  es: {
    tagline: "Farmea Twitch y Kick mientras vives.",
    start: "Empezar",
    language: "Idioma",
  },
  en: {
    tagline: "Farm Twitch and Kick while you live.",
    start: "Get started",
    language: "Language",
  },
};

function copyFor(language: string): (typeof COPY)[string] {
  const base = language.split(/[-_]/)[0] ?? "en";
  return COPY[base] ?? COPY.en!;
}

interface Star {
  radius: number;
  angle: number;
  size: number;
  speed: number;
  twinkle: number;
  hue: "white" | "pink" | "light";
}

function makeStars(count: number, random: () => number): Star[] {
  return Array.from({ length: count }, (_, i) => {
    // Dos brazos en espiral más un halo de estrellas sueltas.
    const arm = i % 3;
    const t = random();
    const radius = arm === 2 ? random() : t ** 0.7;
    const angle =
      arm === 2
        ? random() * Math.PI * 2
        : arm * Math.PI + t * Math.PI * 2.6 + (random() - 0.5) * 0.5;
    return {
      radius,
      angle,
      size: 0.4 + random() * (arm === 2 ? 1.1 : 1.6),
      speed: 0.6 + random() * 0.8,
      twinkle: random() * Math.PI * 2,
      hue: arm === 2 ? "white" : random() < 0.55 ? "pink" : "light",
    };
  });
}

function GalaxyCanvas({ reducedMotion }: { reducedMotion: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return undefined;
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const stars = makeStars(520, random);
    let frame = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const draw = (time: number) => {
      const cx = width / 2;
      const cy = height * 0.42;
      const reach = Math.hypot(width, height) * 0.55;
      context.fillStyle = SPACE;
      context.fillRect(0, 0, width, height);

      // Nebulosa: halos del rosa del logo, que respiran muy despacio.
      const breathe = 1 + Math.sin(time / 4200) * 0.04;
      const core = context.createRadialGradient(cx, cy, 0, cx, cy, reach * 0.55 * breathe);
      core.addColorStop(0, "rgba(238,43,114,0.55)");
      core.addColorStop(0.35, "rgba(229,31,79,0.22)");
      core.addColorStop(1, "rgba(229,31,79,0)");
      context.fillStyle = core;
      context.fillRect(0, 0, width, height);
      const glow = context.createRadialGradient(
        cx + reach * 0.35,
        cy + reach * 0.3,
        0,
        cx + reach * 0.35,
        cy + reach * 0.3,
        reach * 0.5,
      );
      glow.addColorStop(0, "rgba(239,70,131,0.16)");
      glow.addColorStop(1, "rgba(239,70,131,0)");
      context.fillStyle = glow;
      context.fillRect(0, 0, width, height);

      // Estrellas en un disco inclinado que gira.
      const spin = time / 90_000;
      for (const star of stars) {
        const angle = star.angle + spin * star.speed * (1.2 - star.radius);
        const r = star.radius * reach;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r * 0.48;
        if (x < -4 || x > width + 4 || y < -4 || y > height + 4) continue;
        const alpha = 0.45 + Math.sin(time / 900 + star.twinkle) * 0.3;
        context.globalAlpha = Math.max(0.08, alpha);
        context.fillStyle =
          star.hue === "white" ? "#fff5f8" : star.hue === "pink" ? SPHERE_PINK : SPHERE_LIGHT;
        context.beginPath();
        context.arc(x, y, star.size, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
    };

    resize();
    const loop = (time: number) => {
      draw(time);
      frame = requestAnimationFrame(loop);
    };
    if (reducedMotion) draw(0);
    else frame = requestAnimationFrame(loop);
    const onResize = () => {
      resize();
      if (reducedMotion) draw(0);
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [reducedMotion]);

  return <canvas ref={ref} aria-hidden className="absolute inset-0 h-full w-full" />;
}

export function WelcomeIntro({
  language,
  browserLanguage,
  onLanguageChange,
  onDone,
}: {
  language: LanguageOverride;
  browserLanguage: string;
  onLanguageChange(value: LanguageOverride): void;
  onDone(): void;
}): React.ReactElement {
  const [leaving, setLeaving] = useState(false);
  const selectId = useId();
  const reducedMotion =
    typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const copy = copyFor(language === "browser" ? browserLanguage : language);
  const startRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    startRef.current?.focus();
  }, []);

  function finish() {
    if (leaving) return;
    setLeaving(true);
    setTimeout(onDone, reducedMotion ? 0 : 420);
  }

  return (
    <div
      data-welcome-intro
      role="dialog"
      aria-modal="true"
      aria-label="Moonly Stream"
      className="fixed inset-0 z-[200] overflow-hidden text-white"
      style={{
        background: SPACE,
        opacity: leaving ? 0 : 1,
        transform: leaving ? "scale(1.03)" : "none",
        transition: reducedMotion ? undefined : "opacity 420ms ease, transform 420ms ease",
      }}
    >
      <GalaxyCanvas reducedMotion={reducedMotion} />
      <style>{`
        @keyframes moonly-intro-rise { from { opacity: 0; transform: translateY(10px) scale(.96) } to { opacity: 1; transform: none } }
        @keyframes moonly-intro-fade { from { opacity: 0 } to { opacity: 1 } }
        @media (prefers-reduced-motion: reduce) { [data-welcome-intro] * { animation: none !important } }
      `}</style>
      <div className="relative flex h-full flex-col items-center px-6">
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <div
            className="relative"
            style={{ animation: "moonly-intro-rise 900ms cubic-bezier(.2,.8,.2,1) both" }}
          >
            <div
              aria-hidden
              className="absolute -inset-6 rounded-full blur-2xl"
              style={{ background: `radial-gradient(circle, ${LOGO_PINK}66, transparent 70%)` }}
            />
            <img
              src={MOONLY_LOGO_URI}
              alt=""
              width={96}
              height={96}
              className="relative h-24 w-24 rounded-full"
              style={{ boxShadow: `0 0 0 1px ${LOGO_PINK}55, 0 18px 50px -12px ${LOGO_PINK}` }}
            />
          </div>
          <h1
            className="mt-5 text-[28px] font-bold tracking-tight"
            style={{
              animation: "moonly-intro-rise 900ms 120ms cubic-bezier(.2,.8,.2,1) both",
              textShadow: `0 2px 24px ${LOGO_PINK}99`,
            }}
          >
            Moonly <span style={{ color: SPHERE_LIGHT }}>Stream</span>
          </h1>
          <p
            className="mt-1.5 text-[13px] text-white/70"
            style={{ animation: "moonly-intro-fade 900ms 300ms both" }}
          >
            {copy.tagline}
          </p>
        </div>

        <div
          className="mb-7 flex w-full max-w-[320px] flex-col items-stretch gap-2.5"
          style={{ animation: "moonly-intro-fade 900ms 450ms both" }}
        >
          <button
            ref={startRef}
            type="button"
            data-welcome-start
            onClick={finish}
            className="rounded-xl py-2.5 text-[13px] font-semibold text-white outline-none transition-[filter,transform] hover:brightness-110 active:scale-[.98] focus-visible:ring-2 focus-visible:ring-white/70"
            style={{
              background: `linear-gradient(135deg, ${LOGO_PINK}, ${SPHERE_PINK})`,
              boxShadow: `0 10px 30px -10px ${LOGO_PINK}`,
            }}
          >
            {copy.start}
          </button>
          <div className="flex items-center justify-center gap-2 text-[11.5px] text-white/60">
            <label htmlFor={selectId}>{copy.language}</label>
            <select
              id={selectId}
              data-welcome-language
              value={language}
              onChange={(e) => onLanguageChange(e.target.value as LanguageOverride)}
              className="rounded-lg border border-white/15 bg-white/[0.06] px-2 py-1 text-[11.5px] text-white outline-none backdrop-blur focus-visible:ring-2 focus-visible:ring-white/50 [&>option]:text-zinc-900"
            >
              {LOCALE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.value === "browser"
                    ? copyFor(browserLanguage).language === "Idioma"
                      ? "Idioma del navegador"
                      : "Browser language"
                    : option.nativeName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}
