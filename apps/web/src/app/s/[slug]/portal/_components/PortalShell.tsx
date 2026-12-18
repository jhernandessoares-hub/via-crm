"use client";

import Image from "next/image";
import Link from "next/link";
import { ReactNode, createContext, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CalendarCheck, ChevronLeft, FileText, Home, LogOut, Menu, MessageSquare, UserRound, X } from "lucide-react";
import { clearPortalToken, getPortalToken, portalLogout, portalMe } from "@/lib/portal-familia.service";

const LOGO_URL =
  "https://res.cloudinary.com/divurdnpz/image/upload/e_trim/v1783042264/via-crm/sites/sp9/yvzu4cu5xuswjbgayc35.jpg";

export const cartao = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6";
export const botaoCheio =
  "block w-full rounded-full bg-slate-950 px-5 py-3 text-center text-base font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50";
export const botaoContorno =
  "block w-full rounded-full border border-slate-300 bg-white px-5 py-3 text-center text-base font-semibold text-slate-800 transition hover:border-slate-950";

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

/** Moldura da área logada: menu lateral, proteção de login e título da página. */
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
    { href: `${base}/informacoes`, rotulo: "Minhas informações", icone: UserRound, ativo: em("/informacoes") },
    { href: `${base}/documentos`, rotulo: "Meus documentos", icone: FileText, ativo: em("/documentos") },
  ];

  if (nome === null) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-50 text-base text-slate-500">Carregando...</div>;
  }

  const menu = (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-100 px-6 pb-5 pt-6">
        <div className="relative h-14 w-32">
          <Image src={LOGO_URL} alt="SIM José Bonifácio" fill unoptimized className="object-contain object-left" />
        </div>
        <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Portal da Família</p>
        <p className="mt-1 text-base font-semibold leading-snug text-slate-950">{nome}</p>
      </div>
      <nav aria-label="Menu do portal" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {itens.map(({ href, rotulo, icone: Icone, ativo }) => (
          <Link
            key={href}
            href={href}
            onClick={() => setMenuAberto(false)}
            aria-current={ativo ? "page" : undefined}
            className={`flex min-h-12 items-center gap-3 rounded-xl px-4 text-base font-medium transition ${
              ativo ? "bg-slate-950 text-white" : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            <Icone className="h-5 w-5 shrink-0" aria-hidden />
            {rotulo}
          </Link>
        ))}
      </nav>
      <div className="border-t border-slate-100 p-3">
        <button
          onClick={sair}
          className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 text-base font-medium text-slate-600 hover:bg-slate-100"
        >
          <LogOut className="h-5 w-5" aria-hidden />
          Sair
        </button>
      </div>
    </div>
  );

  return (
    <FamiliaCtx.Provider value={{ nome }}>
      <div className="min-h-screen bg-slate-50">
        <aside className="fixed inset-y-0 left-0 hidden w-72 border-r border-slate-200 bg-white lg:block">{menu}</aside>

        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 lg:hidden">
          <div className="relative h-11 w-24">
            <Image src={LOGO_URL} alt="SIM José Bonifácio" fill unoptimized className="object-contain object-left" />
          </div>
          <button
            onClick={() => setMenuAberto(true)}
            aria-expanded={menuAberto}
            className="flex min-h-11 items-center gap-2 rounded-full border border-slate-300 px-4 text-base font-semibold text-slate-800"
          >
            <Menu className="h-5 w-5" aria-hidden />
            Menu
          </button>
        </header>

        {menuAberto && (
          <div className="fixed inset-0 z-30 lg:hidden" style={{ backgroundColor: "rgba(15,23,42,0.55)" }}>
            <div role="dialog" aria-modal="true" aria-label="Menu" className="relative h-full w-80 max-w-[85%] bg-white shadow-xl">
              <button
                onClick={() => setMenuAberto(false)}
                aria-label="Fechar menu"
                className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"
              >
                <X className="h-6 w-6" />
              </button>
              {menu}
            </div>
          </div>
        )}

        <main className="lg:pl-72">
          <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-8 sm:py-10">
            {voltar && (
              <Link href={voltar.href} className="inline-flex items-center gap-1 text-base font-medium text-slate-600 hover:text-slate-950">
                <ChevronLeft className="h-5 w-5" aria-hidden />
                {voltar.rotulo}
              </Link>
            )}
            {titulo && <h1 className="text-2xl font-bold text-slate-950">{titulo}</h1>}
            {children}
          </div>
        </main>
      </div>
    </FamiliaCtx.Provider>
  );
}

export function Aviso({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-base text-red-700">
      {children}
    </div>
  );
}
