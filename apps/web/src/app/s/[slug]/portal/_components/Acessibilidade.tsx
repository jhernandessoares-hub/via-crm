"use client";

import { CSSProperties, useEffect, useState } from "react";
import { Contrast } from "lucide-react";

/** Tons claros e quentes, combinando com o logo. Texto sempre com contraste alto (AAA). */
const TEMA_CLARO = {
  "--p-fundo": "#FAF6EF",
  "--p-cartao": "#FFFFFF",
  "--p-texto": "#1E2A32",
  "--p-suave": "#465260",
  "--p-borda": "#E4D9C8",
  "--p-realce": "#F6ECDF",
  "--p-destaque": "#9C3D1C",
  "--p-destaque-forte": "#7A2E12",
  "--p-destaque-texto": "#FFFFFF",
  "--p-ativo": "#FBE3CC",
  "--p-ativo-texto": "#6B2810",
  "--p-boasvindas": "linear-gradient(135deg, #FFF4E4 0%, #FCE5CB 100%)",
} as CSSProperties;

/** Alto contraste para baixa visão: fundo preto, texto branco e destaques em amarelo. */
const TEMA_CONTRASTE = {
  "--p-fundo": "#000000",
  "--p-cartao": "#000000",
  "--p-texto": "#FFFFFF",
  "--p-suave": "#FFFFFF",
  "--p-borda": "#FFFFFF",
  "--p-realce": "#1F1F1F",
  "--p-destaque": "#FFE600",
  "--p-destaque-forte": "#FFE600",
  "--p-destaque-texto": "#000000",
  "--p-ativo": "#FFE600",
  "--p-ativo-texto": "#000000",
  "--p-boasvindas": "#000000",
} as CSSProperties;

// As cores de situação (verde, âmbar, azul, vermelho) viram amarelo sobre preto no alto contraste
const CSS_CONTRASTE = `
.p-contraste [class*="bg-emerald-"],.p-contraste [class*="bg-amber-"],.p-contraste [class*="bg-sky-"],.p-contraste [class*="bg-red-"]{background:#000!important;border:2px solid #FFE600!important}
.p-contraste [class*="text-emerald-"],.p-contraste [class*="text-amber-"],.p-contraste [class*="text-sky-"],.p-contraste [class*="text-red-"]{color:#FFE600!important}
.p-contraste .shadow-sm{box-shadow:none}
.p-contraste a:focus-visible,.p-contraste button:focus-visible{outline:3px solid #FFE600;outline-offset:2px}
.p-portal a:focus-visible,.p-portal button:focus-visible{outline:3px solid #9C3D1C;outline-offset:2px}
`;

const TAMANHOS = [18, 20, 23]; // px da letra base
const CHAVE_ACESSIBILIDADE = "portalAcessibilidade";

/** Tema, tamanho da letra e contraste, lembrados no aparelho. Usado na área logada e no login. */
export function useAcessibilidade() {
  const [tamanho, setTamanho] = useState(0);
  const [contraste, setContraste] = useState(false);

  useEffect(() => {
    try {
      const salvo = JSON.parse(localStorage.getItem(CHAVE_ACESSIBILIDADE) || "{}");
      // Preferência salva só pode ser lida depois de montar (localStorage não existe no servidor)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (typeof salvo.tamanho === "number") setTamanho(Math.min(Math.max(salvo.tamanho, 0), TAMANHOS.length - 1));
      if (typeof salvo.contraste === "boolean") setContraste(salvo.contraste);
    } catch {
      // preferência corrompida: fica o padrão
    }
  }, []);

  // A letra cresce pela raiz, então todo o portal (inclusive espaçamentos) acompanha
  useEffect(() => {
    document.documentElement.style.fontSize = `${TAMANHOS[tamanho]}px`;
    return () => {
      document.documentElement.style.fontSize = "";
    };
  }, [tamanho]);

  function salvar(v: { tamanho?: number; contraste?: boolean }) {
    const novo = { tamanho, contraste, ...v };
    setTamanho(novo.tamanho);
    setContraste(novo.contraste);
    localStorage.setItem(CHAVE_ACESSIBILIDADE, JSON.stringify(novo));
  }

  const botaoAcess =
    "flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border-2 border-[var(--p-borda)] bg-[var(--p-cartao)] px-3 text-base font-semibold text-[var(--p-texto)] hover:border-[var(--p-destaque)] disabled:opacity-40";
  const barra = (
    <div role="group" aria-label="Acessibilidade" className="flex flex-wrap items-center justify-end gap-2">
      <span className="mr-1 text-sm font-medium text-[var(--p-suave)]">Letra</span>
      <button
        className={botaoAcess}
        onClick={() => salvar({ tamanho: tamanho - 1 })}
        disabled={tamanho === 0}
        aria-label="Diminuir a letra"
      >
        A−
      </button>
      <button
        className={botaoAcess}
        onClick={() => salvar({ tamanho: tamanho + 1 })}
        disabled={tamanho === TAMANHOS.length - 1}
        aria-label="Aumentar a letra"
      >
        A+
      </button>
      <button className={botaoAcess} onClick={() => salvar({ contraste: !contraste })} aria-pressed={contraste}>
        <Contrast className="h-5 w-5" aria-hidden />
        {contraste ? "Cores normais" : "Alto contraste"}
      </button>
    </div>
  );

  return {
    barra,
    tema: contraste ? TEMA_CONTRASTE : TEMA_CLARO,
    classe: `p-portal ${contraste ? "p-contraste" : ""}`,
    estilos: <style>{CSS_CONTRASTE}</style>,
  };
}
