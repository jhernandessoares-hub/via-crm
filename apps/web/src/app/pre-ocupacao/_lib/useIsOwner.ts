"use client";

import { useEffect, useState } from "react";

/**
 * true quando o usuário logado é o Proprietário (OWNER) do tenant.
 * Lê o localStorage só no useEffect (ler durante o render quebra a hidratação);
 * até lá devolve false, então botões de alteração só aparecem depois de confirmar.
 * A API também bloqueia — isto é só a camada de tela.
 */
export function useIsOwner(): boolean {
  return usePerfil() === "OWNER";
}

/** Perfil de quem está logado; null até ler o navegador. */
export function usePerfil(): string | null {
  const [perfil, setPerfil] = useState<string | null>(null);
  useEffect(() => {
    try {
      setPerfil(JSON.parse(localStorage.getItem("user") || "{}")?.role ?? null);
    } catch {
      setPerfil(null);
    }
  }, []);
  return perfil;
}
