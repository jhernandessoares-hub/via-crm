"use client";

import { useCallback, useEffect, useRef } from "react";

export type Avanco = { video: number[]; slides: number[] };

const INTERVALO = 30_000;

/**
 * Junta o que a pessoa já viu e grava a cada 30 segundos, ao pausar e ao sair da tela.
 * Falha de internet nunca aparece nem trava: fica pendente e vai na próxima vez.
 */
export function useAvanco(gravarNoServidor: (avanco: Avanco) => Promise<void>, ligado: boolean) {
  const vistos = useRef({ video: new Set<number>(), slides: new Set<number>() });
  const pendente = useRef(false);
  const enviar = useRef(gravarNoServidor);
  useEffect(() => {
    enviar.current = gravarNoServidor;
  });

  const gravar = useCallback(async () => {
    if (!ligado || !pendente.current) return;
    pendente.current = false;
    try {
      // Vai tudo o que foi visto nesta visita, então um envio perdido se corrige no seguinte
      await enviar.current({ video: [...vistos.current.video], slides: [...vistos.current.slides] });
    } catch {
      pendente.current = true;
    }
  }, [ligado]);

  const anotar = useCallback(
    (tipo: keyof Avanco, posicoes: number[], gravarJa = false) => {
      const conjunto = vistos.current[tipo];
      const antes = conjunto.size;
      posicoes.forEach((p) => conjunto.add(p));
      if (conjunto.size > antes) pendente.current = true;
      if (gravarJa) void gravar();
    },
    [gravar],
  );

  useEffect(() => {
    const aoEsconder = () => {
      if (document.visibilityState === "hidden") void gravar();
    };
    const relogio = setInterval(() => void gravar(), INTERVALO);
    document.addEventListener("visibilitychange", aoEsconder);
    return () => {
      clearInterval(relogio);
      document.removeEventListener("visibilitychange", aoEsconder);
      void gravar();
    };
  }, [gravar]);

  return { anotar, gravar };
}
