"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Images, PlayCircle } from "lucide-react";

const aba = "flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full border-2 px-4 text-base font-semibold";
const abaAtiva = "border-[var(--p-destaque)] bg-[var(--p-destaque)] text-[var(--p-destaque-texto)]";
const abaInativa = "border-[var(--p-destaque)] bg-[var(--p-cartao)] text-[var(--p-destaque-forte)]";
const passar =
  "flex min-h-12 items-center gap-1 rounded-full border-2 border-[var(--p-destaque)] px-4 text-base font-semibold text-[var(--p-destaque-forte)] disabled:opacity-40";

/** Pedaços de 5%. Igual a PARTES_VIDEO em minicursos.service.ts, na API. */
const PARTES_VIDEO = 20;
const TEMPO_MINIMO_SLIDE = 2000;

/** Pedaços realmente tocados: o navegador informa os trechos, então pular para o fim não conta. */
function partesTocadas(v: HTMLVideoElement): number[] {
  if (!Number.isFinite(v.duration) || v.duration <= 0) return [];
  const tam = v.duration / PARTES_VIDEO;
  return Array.from({ length: PARTES_VIDEO }, (_, k) => k).filter((k) => {
    let tocado = 0;
    for (let t = 0; t < v.played.length; t++) {
      tocado += Math.max(0, Math.min(v.played.end(t), (k + 1) * tam) - Math.max(v.played.start(t), k * tam));
    }
    return tocado >= tam * 0.8;
  });
}

/** Vídeo da reunião ou só os slides, para a pessoa ir passando no ritmo dela. */
export function MaterialMinicurso({
  videoUrl,
  slides,
  onVisto,
  onAvanco,
}: {
  videoUrl: string | null;
  slides: string[];
  onVisto: () => void;
  /** Recebe as posições vistas; `gravarJa` quando a pessoa pausou ou terminou. */
  onAvanco: (tipo: "video" | "slides", posicoes: number[], gravarJa?: boolean) => void;
}) {
  const [modo, setModo] = useState<"video" | "slides">(videoUrl ? "video" : "slides");
  const [i, setI] = useState(0);
  const ir = (n: number) => {
    setI(n);
    onVisto();
  };
  // Só conta o slide que ficou um instante na tela, não o que passou correndo
  useEffect(() => {
    if (modo !== "slides" || slides.length === 0) return;
    const t = setTimeout(() => onAvanco("slides", [i], i === slides.length - 1), TEMPO_MINIMO_SLIDE);
    return () => clearTimeout(t);
  }, [modo, i, slides.length, onAvanco]);

  return (
    <div className="space-y-4">
      {videoUrl && slides.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <button aria-pressed={modo === "video"} onClick={() => setModo("video")} className={`${aba} ${modo === "video" ? abaAtiva : abaInativa}`}>
            <PlayCircle className="h-5 w-5" aria-hidden />
            Assistir ao vídeo
          </button>
          <button aria-pressed={modo === "slides"} onClick={() => setModo("slides")} className={`${aba} ${modo === "slides" ? abaAtiva : abaInativa}`}>
            <Images className="h-5 w-5" aria-hidden />
            Ver só os slides
          </button>
        </div>
      )}

      {modo === "video" && videoUrl && (
        <video
          src={videoUrl}
          controls
          playsInline
          preload="metadata"
          controlsList="nodownload"
          onPlay={onVisto}
          onTimeUpdate={(e) => onAvanco("video", partesTocadas(e.currentTarget))}
          onPause={(e) => onAvanco("video", partesTocadas(e.currentTarget), true)}
          className="aspect-video w-full rounded-xl bg-black"
        >
          Seu aparelho não abre este vídeo. Use a opção de ver só os slides.
        </video>
      )}

      {modo === "slides" && slides.length > 0 && (
        <div className="space-y-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={slides[i]}
            alt={`Slide ${i + 1} de ${slides.length}`}
            className="aspect-video w-full rounded-xl border border-[var(--p-borda)] bg-white object-contain"
          />
          {slides[i + 1] && <link rel="prefetch" as="image" href={slides[i + 1]} />}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button onClick={() => ir(i - 1)} disabled={i === 0} className={passar}>
              <ChevronLeft className="h-5 w-5" aria-hidden />
              Voltar
            </button>
            <p aria-live="polite" className="order-first w-full text-center sm:order-none sm:w-auto text-base font-medium text-[var(--p-texto)]">
              {i + 1} de {slides.length}
            </p>
            <button onClick={() => ir(i + 1)} disabled={i === slides.length - 1} className={passar}>
              Próximo
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
