"use client";

import Image from "next/image";
import Link from "next/link";
import { ReactNode, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { getPortalToken, portalLogout } from "@/lib/portal-familia.service";

const LOGO_URL =
  "https://res.cloudinary.com/divurdnpz/image/upload/e_trim/v1783042264/via-crm/sites/sp9/yvzu4cu5xuswjbgayc35.jpg";

export const cartao = "rounded-[1.5rem] border border-slate-200 bg-white p-5 shadow-sm";
export const botaoCheio =
  "block w-full rounded-full bg-slate-950 px-5 py-3 text-center text-base font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50";

export const dataBr = (v: string) => new Date(v).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** Moldura das telas da área logada: logo, sair, menu e proteção de login. */
export function PortalShell({ slug, titulo, children }: { slug: string; titulo: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const base = `/s/${slug}/portal`;

  useEffect(() => {
    if (!getPortalToken(slug)) router.replace(`${base}/login`);
  }, [slug, base, router]);

  async function sair() {
    await portalLogout(slug).catch(() => undefined);
    router.replace(`${base}/login`);
  }

  // No domínio próprio do site o caminho visível pode vir sem /s/<slug>
  const atual = pathname.replace(/^\/s\/[^/]+/, "");
  const itens = [
    { href: base, rotulo: "Início", ativo: atual === "/portal" || atual.startsWith("/portal/minicursos") },
    { href: `${base}/informacoes`, rotulo: "Minhas informações", ativo: atual === "/portal/informacoes" },
    { href: `${base}/documentos`, rotulo: "Meus documentos", ativo: atual === "/portal/documentos" },
  ];

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <div className="relative h-12 w-28 shrink-0">
            <Image src={LOGO_URL} alt="SIM José Bonifácio" fill unoptimized className="object-contain object-left" />
          </div>
          <button onClick={sair} className="px-2 py-2 text-sm font-medium text-slate-600 hover:text-slate-950">Sair</button>
        </div>
        <nav aria-label="Menu do portal" className="grid grid-cols-3 gap-2">
          {itens.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              aria-current={i.ativo ? "page" : undefined}
              className={`flex min-h-12 items-center justify-center rounded-2xl border px-2 text-center text-sm font-semibold ${
                i.ativo ? "border-slate-950 bg-slate-950 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
              }`}
            >
              {i.rotulo}
            </Link>
          ))}
        </nav>
        <h1 className="text-xl font-bold text-slate-950">{titulo}</h1>
        {children}
      </div>
    </div>
  );
}

export function Aviso({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
      {children}
    </div>
  );
}
