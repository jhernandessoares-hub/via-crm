"use client";

import Image from "next/image";
import Link from "next/link";
import { ReactNode, createContext, startTransition, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, CirclePlay, FolderOpen, Home, LogOut, Menu, MessageSquare, X } from "lucide-react";
import { MOSTRAR_SOLICITACOES, emVisualizacao, getPortalToken, portalAvisarPresenca, portalLogout, portalMe } from "@/lib/portal-familia.service";
import { useAcessibilidade } from "./Acessibilidade";
import { TempoDeAcesso } from "./TempoDeAcesso";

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
  const [fimEm, setFimEm] = useState(0);
  const [semConexao, setSemConexao] = useState(false);
  const [soVer, setSoVer] = useState(false);
  const [encerrada, setEncerrada] = useState(false);
  const { barra, tema, classe, estilos } = useAcessibilidade();

  const irParaSaida = useCallback(
    (login: string) => {
      if (emVisualizacao(slug)) setEncerrada(true);
      else startTransition(() => router.replace(`${base}/${login}`));
    },
    [slug, base, router],
  );

  const entrar = useCallback(() => {
    if (!getPortalToken(slug)) {
      irParaSaida("login");
      return;
    }
    portalMe(slug)
      .then((me) => {
        setFimEm(Date.now() + me.restanteMs);
        setNome(me.lead.nome);
        setSoVer(me.visualizacao);
        setSemConexao(false);
      })
      .catch(() => {
        // Só o 401 apaga o token. Internet ruim não pode custar outro código à família
        if (getPortalToken(slug)) setSemConexao(true);
        else irParaSaida("login?tempo=1");
      });
  }, [slug, irParaSaida]);
  // O acesso salvo no navegador só pode ser lido depois de montar
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(entrar, [entrar]);

  // Tempo de visita: avisa ao abrir, a cada minuto com a tela à vista e ao sair dela
  const dentro = nome !== null && !soVer;
  useEffect(() => {
    if (!dentro) return;
    const avisar = () => {
      if (getPortalToken(slug)) void portalAvisarPresenca(slug).catch(() => undefined);
    };
    avisar();
    const relogio = setInterval(() => {
      if (document.visibilityState === "visible") avisar();
    }, 60_000);
    document.addEventListener("visibilitychange", avisar);
    return () => {
      clearInterval(relogio);
      document.removeEventListener("visibilitychange", avisar);
    };
  }, [dentro, slug]);

  const encerrar = useCallback(() => {
    void portalLogout(slug).catch(() => undefined);
    irParaSaida("login?tempo=1");
  }, [slug, irParaSaida]);

  async function sair() {
    await portalLogout(slug).catch(() => undefined);
    irParaSaida("login");
  }

  // No domínio próprio do site o caminho visível pode vir sem /s/<slug>
  const atual = pathname.replace(/^\/s\/[^/]+/, "");
  const em = (...p: string[]) => p.some((x) => atual === `/portal${x}` || atual.startsWith(`/portal${x}/`));
  const emSolicitacoes = em("/solicitacoes", "/nova", "/demandas");
  const escondida = emSolicitacoes && !MOSTRAR_SOLICITACOES;
  useEffect(() => {
    if (escondida) startTransition(() => router.replace(base));
  }, [escondida, router, base]);

  const itens: Item[] = [
    { href: base, rotulo: "Início", icone: Home, ativo: atual === "/portal" },
    { href: `${base}/minicursos`, rotulo: "Reuniões e apresentações", icone: CirclePlay, ativo: em("/minicursos") },
    ...(MOSTRAR_SOLICITACOES
      ? [{ href: `${base}/solicitacoes`, rotulo: "Minhas solicitações", icone: MessageSquare, ativo: emSolicitacoes }]
      : []),
    { href: `${base}/informacoes`, rotulo: "Meus documentos e informações", icone: FolderOpen, ativo: em("/informacoes", "/documentos") },
  ];

  if (encerrada) {
    return (
      <div style={tema} className={`${classe} flex min-h-screen items-center justify-center bg-[var(--p-fundo)] px-6 text-center text-lg text-[var(--p-texto)]`}>
        <p role="status">Visualização encerrada. Pode fechar esta aba e voltar ao CRM.</p>
      </div>
    );
  }

  if (nome === null || escondida) {
    return (
      <div style={tema} className={`${classe} flex min-h-screen items-center justify-center bg-[var(--p-fundo)] text-base text-[var(--p-suave)]`}>
        {semConexao ? (
          <div className="space-y-4 px-6 text-center">
            <p className="text-lg text-[var(--p-texto)]">Não conseguimos abrir o portal. Confira a internet e tente de novo.</p>
            <button onClick={entrar} className={botaoCheio}>Tentar de novo</button>
          </div>
        ) : (
          "Carregando..."
        )}
      </div>
    );
  }

  const botaoTopo =
    "flex min-h-11 items-center gap-1.5 rounded-full border-2 border-[var(--p-borda)] px-3 text-base font-semibold text-[var(--p-texto)]";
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
      {estilos}
      <div style={tema} className={`${classe} min-h-screen bg-[var(--p-fundo)] text-[var(--p-texto)]`}>
        <aside className="fixed inset-y-0 left-0 hidden w-72 border-r border-[var(--p-borda)] bg-[var(--p-cartao)] lg:block">{menu}</aside>

        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-[var(--p-borda)] bg-[var(--p-cartao)] px-4 lg:hidden">
          <div className="relative h-11 w-24 overflow-hidden rounded-md bg-white">
            <Image src={LOGO_URL} alt="SIM José Bonifácio" fill unoptimized className="object-contain object-left" />
          </div>
          <div className="flex gap-2">
            <button onClick={sair} className={botaoTopo}>
              <LogOut className="h-5 w-5" aria-hidden />
              Sair
            </button>
            <button onClick={() => setMenuAberto(true)} aria-expanded={menuAberto} className={botaoTopo}>
              <Menu className="h-5 w-5" aria-hidden />
              Menu
            </button>
          </div>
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
          {soVer && (
            <div className="sticky top-16 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-[#1E2A32] px-4 py-3 text-base text-white sm:px-8 lg:top-0 lg:px-10">
              <p>
                Você está vendo o portal de <strong>{nome}</strong>. Só para ver: nada é gravado.
              </p>
              <button onClick={sair} className="min-h-11 rounded-full border-2 border-white px-4 font-semibold">
                Encerrar
              </button>
            </div>
          )}
          <div className="mx-auto max-w-6xl space-y-6 px-4 py-5 sm:px-8 lg:px-10 lg:py-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <TempoDeAcesso slug={slug} fimEm={fimEm} soVer={soVer} onRenovado={setFimEm} onFim={encerrar} />
              {barra}
            </div>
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
