"use client";

import Image from "next/image";
import Link from "next/link";
import { CSSProperties, ReactNode, createContext, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CalendarCheck, ChevronLeft, Contrast, FolderOpen, Home, LogOut, Menu, MessageSquare, X } from "lucide-react";
import { clearPortalToken, getPortalToken, portalLogout, portalMe } from "@/lib/portal-familia.service";

const LOGO_URL =
  "https://res.cloudinary.com/divurdnpz/image/upload/e_trim/v1783042264/via-crm/sites/sp9/yvzu4cu5xuswjbgayc35.jpg";

export const cartao = "rounded-2xl border border-[var(--p-borda)] bg-[var(--p-cartao)] p-5 shadow-sm sm:p-6";
export const botaoCheio =
  "block w-full rounded-full bg-[var(--p-destaque)] px-5 py-3 text-center text-base font-semibold text-[var(--p-destaque-texto)] transition hover:opacity-90 disabled:opacity-50";
export const botaoContorno =
  "block w-full rounded-full border-2 border-[var(--p-destaque)] bg-[var(--p-cartao)] px-5 py-3 text-center text-base font-semibold text-[var(--p-destaque-forte)] transition hover:bg-[var(--p-realce)]";

export const dataBr = (v: string) => new Date(v).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
export const dataHoraBr = (v: string) =>
  new Date(v).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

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

const FamiliaCtx = createContext<{ nome: string }>({ nome: "" });
/** Nome da família logada, já carregado pela moldura. */
export const usePortalFamilia = () => useContext(FamiliaCtx);

type Item = { href: string; rotulo: string; icone: typeof Home; ativo: boolean };

/** Moldura da área logada: menu lateral, acessibilidade, proteção de login e título. */
export function PortalShell({
  slug,
  titulo,
  voltar,
  children,
}: {
  slug: string;
  titulo?: string;
  voltar?: { href: string; rotulo: string };
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const base = `/s/${slug}/portal`;
  const [nome, setNome] = useState<string | null>(null);
  const [menuAberto, setMenuAberto] = useState(false);
  const [tamanho, setTamanho] = useState(0);
  const [contraste, setContraste] = useState(false);

  useEffect(() => {
    if (!getPortalToken(slug)) {
      router.replace(`${base}/login`);
      return;
    }
    portalMe(slug)
      .then((me) => setNome(me.lead.nome))
      .catch(() => {
        clearPortalToken(slug);
        router.replace(`${base}/login`);
      });
  }, [slug, base, router]);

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

  async function sair() {
    await portalLogout(slug).catch(() => undefined);
    router.replace(`${base}/login`);
  }

  // No domínio próprio do site o caminho visível pode vir sem /s/<slug>
  const atual = pathname.replace(/^\/s\/[^/]+/, "");
  const em = (...p: string[]) => p.some((x) => atual === `/portal${x}` || atual.startsWith(`/portal${x}/`));
  const itens: Item[] = [
    { href: base, rotulo: "Início", icone: Home, ativo: atual === "/portal" },
    { href: `${base}/presencas`, rotulo: "Presenças em reuniões", icone: CalendarCheck, ativo: em("/presencas", "/minicursos") },
    { href: `${base}/solicitacoes`, rotulo: "Minhas solicitações", icone: MessageSquare, ativo: em("/solicitacoes", "/nova", "/demandas") },
    { href: `${base}/informacoes`, rotulo: "Meus documentos e informações", icone: FolderOpen, ativo: em("/informacoes", "/documentos") },
  ];

  const tema = contraste ? TEMA_CONTRASTE : TEMA_CLARO;
  const classeTema = `p-portal ${contraste ? "p-contraste" : ""}`;

  if (nome === null) {
    return (
      <div style={tema} className={`${classeTema} flex min-h-screen items-center justify-center bg-[var(--p-fundo)] text-base text-[var(--p-suave)]`}>
        Carregando...
      </div>
    );
  }

  const botaoAcess =
    "flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border-2 border-[var(--p-borda)] bg-[var(--p-cartao)] px-3 text-base font-semibold text-[var(--p-texto)] hover:border-[var(--p-destaque)] disabled:opacity-40";
  const acessibilidade = (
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

  const menu = (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--p-borda)] px-6 pb-5 pt-6">
        <div className="relative h-14 w-32 overflow-hidden rounded-lg bg-white">
          <Image src={LOGO_URL} alt="SIM José Bonifácio" fill unoptimized className="object-contain object-left" />
        </div>
        <p className="mt-4 text-sm font-semibold uppercase tracking-wide text-[var(--p-suave)]">Portal da Família</p>
        <p className="mt-1 text-base font-semibold leading-snug text-[var(--p-texto)]">{nome}</p>
      </div>
      <nav aria-label="Menu do portal" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {itens.map(({ href, rotulo, icone: Icone, ativo }) => (
          <Link
            key={href}
            href={href}
            onClick={() => setMenuAberto(false)}
            aria-current={ativo ? "page" : undefined}
            className={`flex min-h-12 items-center gap-3 rounded-xl px-4 py-2 text-base font-medium leading-snug transition ${
              ativo
                ? "bg-[var(--p-ativo)] font-semibold text-[var(--p-ativo-texto)]"
                : "text-[var(--p-texto)] hover:bg-[var(--p-realce)]"
            }`}
          >
            <Icone className="h-5 w-5 shrink-0" aria-hidden />
            {rotulo}
          </Link>
        ))}
      </nav>
      <div className="border-t border-[var(--p-borda)] p-3">
        <button
          onClick={sair}
          className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 text-base font-medium text-[var(--p-texto)] hover:bg-[var(--p-realce)]"
        >
          <LogOut className="h-5 w-5" aria-hidden />
          Sair
        </button>
      </div>
    </div>
  );

  return (
    <FamiliaCtx.Provider value={{ nome }}>
      <style>{CSS_CONTRASTE}</style>
      <div style={tema} className={`${classeTema} min-h-screen bg-[var(--p-fundo)] text-[var(--p-texto)]`}>
        <aside className="fixed inset-y-0 left-0 hidden w-72 border-r border-[var(--p-borda)] bg-[var(--p-cartao)] lg:block">{menu}</aside>

        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-[var(--p-borda)] bg-[var(--p-cartao)] px-4 lg:hidden">
          <div className="relative h-11 w-24 overflow-hidden rounded-md bg-white">
            <Image src={LOGO_URL} alt="SIM José Bonifácio" fill unoptimized className="object-contain object-left" />
          </div>
          <button
            onClick={() => setMenuAberto(true)}
            aria-expanded={menuAberto}
            className="flex min-h-11 items-center gap-2 rounded-full border-2 border-[var(--p-borda)] px-4 text-base font-semibold text-[var(--p-texto)]"
          >
            <Menu className="h-5 w-5" aria-hidden />
            Menu
          </button>
        </header>

        {menuAberto && (
          <div className="fixed inset-0 z-30 lg:hidden" style={{ backgroundColor: "rgba(15,23,42,0.55)" }}>
            <div role="dialog" aria-modal="true" aria-label="Menu" className="relative h-full w-80 max-w-[85%] bg-[var(--p-cartao)] shadow-xl">
              <button
                onClick={() => setMenuAberto(false)}
                aria-label="Fechar menu"
                className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-[var(--p-texto)] hover:bg-[var(--p-realce)]"
              >
                <X className="h-6 w-6" />
              </button>
              {menu}
            </div>
          </div>
        )}

        <main className="lg:pl-72">
          <div className="mx-auto max-w-6xl space-y-6 px-4 py-5 sm:px-8 lg:px-10 lg:py-8">
            {acessibilidade}
            {voltar && (
              <Link href={voltar.href} className="inline-flex items-center gap-1 text-base font-semibold text-[var(--p-destaque-forte)] underline-offset-4 hover:underline">
                <ChevronLeft className="h-5 w-5" aria-hidden />
                {voltar.rotulo}
              </Link>
            )}
            {titulo && <h1 className="text-3xl font-bold text-[var(--p-texto)]">{titulo}</h1>}
            {children}
          </div>
        </main>
      </div>
    </FamiliaCtx.Provider>
  );
}

export function Aviso({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-base text-red-800">
      {children}
    </div>
  );
}
