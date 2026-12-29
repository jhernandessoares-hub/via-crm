"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CalendarCheck, CirclePlay, FolderOpen, MessageSquare } from "lucide-react";
import { MOSTRAR_PRESENCAS, MOSTRAR_SOLICITACOES, PortalDemanda, PortalReuniao, portalListarDemandas, portalReunioes } from "@/lib/portal-familia.service";
import { Aviso, PortalShell, cartao, usePortalFamilia } from "./_components/PortalShell";
import { CartaoReuniao } from "./_components/Reunioes";

export default function PortalFamiliaInicioPage() {
  const { slug } = useParams<{ slug: string }>();
  return (
    <PortalShell slug={slug}>
      <Inicio slug={slug} />
    </PortalShell>
  );
}

function Inicio({ slug }: { slug: string }) {
  const { nome } = usePortalFamilia();
  const [reunioes, setReunioes] = useState<PortalReuniao[] | null>(null);
  const [demandas, setDemandas] = useState<PortalDemanda[]>([]);
  const [erro, setErro] = useState(false);
  const base = `/s/${slug}/portal`;

  useEffect(() => {
    portalReunioes(slug).then(setReunioes).catch(() => setErro(true));
    if (MOSTRAR_SOLICITACOES) portalListarDemandas(slug).then(setDemandas).catch(() => undefined);
  }, [slug]);

  const faltas = MOSTRAR_PRESENCAS ? (reunioes ?? []).filter((r) => r.situacao === "FALTOU") : [];
  const proxima = (reunioes ?? []).filter((r) => r.situacao === "AGENDADA").at(-1);
  const abertas = demandas.filter((d) => d.status === "ABERTA").length;
  const temAtencao = MOSTRAR_PRESENCAS || abertas > 0;
  const duasColunas = temAtencao || !!proxima;

  const secoes = [
    ...(MOSTRAR_PRESENCAS
      ? [{ href: `${base}/presencas`, icone: CalendarCheck, titulo: "Presenças em reuniões", texto: "Veja todas as reuniões, se sua presença foi registrada e faça a reposição online das que perdeu." }]
      : []),
    { href: `${base}/minicursos`, icone: CirclePlay, titulo: "Minicursos", texto: "Assista ao que foi apresentado em cada reunião e responda às perguntas." },
    ...(MOSTRAR_SOLICITACOES
      ? [{ href: `${base}/solicitacoes`, icone: MessageSquare, titulo: "Minhas solicitações", texto: "Tire dúvidas, faça pedidos e acompanhe as respostas da equipe." }]
      : []),
    { href: `${base}/informacoes`, icone: FolderOpen, titulo: "Meus documentos e informações", texto: "Seu apartamento, seu cadastro, quem participa do contrato e seus documentos." },
  ];

  return (
    <>
      <section className="rounded-2xl border border-[var(--p-borda)] p-6 sm:p-8" style={{ background: "var(--p-boasvindas)" }}>
        <p className="text-base font-semibold text-[var(--p-destaque-forte)]">Boas-vindas ao Portal da Família</p>
        <h1 className="mt-1 text-3xl font-bold text-[var(--p-texto)]">Olá, {nome}!</h1>
        <p className="mt-3 max-w-3xl text-lg leading-relaxed text-[var(--p-texto)]">
          Este é o seu espaço junto à equipe do trabalho social do SIM José Bonifácio. Aqui você{" "}
          {MOSTRAR_PRESENCAS && "acompanha as reuniões, repõe as que perdeu sem sair de casa, "}
          {MOSTRAR_SOLICITACOES && "fala com a equipe e "}
          vê os minicursos das reuniões e consulta seu cadastro, seu apartamento e seus documentos.
        </p>
      </section>

      <div className={duasColunas ? "grid gap-6 xl:grid-cols-5" : undefined}>
        {duasColunas && (
        <div className="space-y-6 xl:col-span-3">
          {temAtencao && (
          <section className="space-y-3">
            <h2 className="text-2xl font-semibold text-[var(--p-texto)]">O que precisa da sua atenção</h2>
            {MOSTRAR_PRESENCAS && erro && <Aviso>Não foi possível carregar suas reuniões. Atualize a página.</Aviso>}
            {MOSTRAR_PRESENCAS && reunioes && faltas.length === 0 && (
              <div className={`${cartao} text-lg text-[var(--p-texto)]`}>
                <span className="font-semibold text-emerald-800">Tudo em dia.</span> Você não tem reunião para repor.
              </div>
            )}
            {faltas.map((r) => (
              <CartaoReuniao key={r.id} slug={slug} r={r} />
            ))}
            {abertas > 0 && (
              <Link href={`${base}/solicitacoes`} className={`block ${cartao} text-lg text-[var(--p-texto)] hover:border-[var(--p-destaque)]`}>
                Você tem <strong>{abertas}</strong> {abertas === 1 ? "solicitação em aberto" : "solicitações em aberto"}.{" "}
                <span className="font-semibold text-[var(--p-destaque-forte)] underline">Acompanhar</span>
              </Link>
            )}
          </section>
          )}

          {proxima && (
            <section className="space-y-3">
              <h2 className="text-2xl font-semibold text-[var(--p-texto)]">Próxima reunião</h2>
              <CartaoReuniao slug={slug} r={proxima} />
            </section>
          )}
        </div>
        )}

        <section className={duasColunas ? "space-y-3 xl:col-span-2" : "space-y-3"}>
          <h2 className="text-2xl font-semibold text-[var(--p-texto)]">Para que serve este portal</h2>
          <div className={duasColunas ? `grid gap-3 ${secoes.length > 2 ? "md:grid-cols-3" : "md:grid-cols-2"} xl:grid-cols-1` : "grid gap-3 md:grid-cols-2"}>
          {secoes.map(({ href, icone: Icone, titulo, texto }) => (
            <Link key={href} href={href} className={`${cartao} flex gap-4 transition hover:border-[var(--p-destaque)]`}>
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--p-ativo)] text-[var(--p-ativo-texto)]">
                <Icone className="h-6 w-6" aria-hidden />
              </span>
              <span>
                <span className="block text-lg font-semibold leading-snug text-[var(--p-texto)]">{titulo}</span>
                <span className="mt-1 block text-base text-[var(--p-suave)]">{texto}</span>
              </span>
            </Link>
          ))}
          </div>
        </section>
      </div>
    </>
  );
}
