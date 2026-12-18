"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CalendarCheck, FileText, MessageSquare, UserRound } from "lucide-react";
import { PortalDemanda, PortalReuniao, portalListarDemandas, portalReunioes } from "@/lib/portal-familia.service";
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
    portalListarDemandas(slug).then(setDemandas).catch(() => undefined);
  }, [slug]);

  const faltas = (reunioes ?? []).filter((r) => r.situacao === "FALTOU");
  const proxima = (reunioes ?? []).filter((r) => r.situacao === "AGENDADA").at(-1);
  const abertas = demandas.filter((d) => d.status === "ABERTA").length;

  const secoes = [
    { href: `${base}/presencas`, icone: CalendarCheck, titulo: "Presenças em reuniões", texto: "Veja todas as reuniões, se sua presença foi registrada e faça a reposição online das que perdeu." },
    { href: `${base}/solicitacoes`, icone: MessageSquare, titulo: "Minhas solicitações", texto: "Tire dúvidas, faça pedidos e acompanhe as respostas da equipe." },
    { href: `${base}/informacoes`, icone: UserRound, titulo: "Minhas informações", texto: "Confira seu nome, CPF, telefone e quem participa do seu contrato." },
    { href: `${base}/documentos`, icone: FileText, titulo: "Meus documentos", texto: "Abra a cópia do seu contrato quando quiser." },
  ];

  return (
    <>
      <section className="rounded-2xl bg-slate-950 p-6 text-white sm:p-8">
        <p className="text-base text-slate-300">Boas-vindas ao Portal da Família</p>
        <h1 className="mt-1 text-2xl font-bold sm:text-3xl">Olá, {nome}!</h1>
        <p className="mt-3 text-base leading-relaxed text-slate-200">
          Este é o seu espaço junto à equipe do trabalho social do SIM José Bonifácio. Aqui você acompanha as reuniões,
          repõe as que perdeu sem sair de casa, fala com a equipe e consulta seu cadastro e seu contrato.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-semibold text-slate-950">O que precisa da sua atenção</h2>
        {erro && <Aviso>Não foi possível carregar suas reuniões. Atualize a página.</Aviso>}
        {reunioes && faltas.length === 0 && (
          <div className={`${cartao} text-base text-slate-700`}>
            <span className="font-semibold text-emerald-700">Tudo em dia.</span> Você não tem reunião para repor.
          </div>
        )}
        {faltas.map((r) => (
          <CartaoReuniao key={r.id} slug={slug} r={r} />
        ))}
        {abertas > 0 && (
          <Link href={`${base}/solicitacoes`} className={`block ${cartao} text-base text-slate-700 hover:border-slate-400`}>
            Você tem <strong>{abertas}</strong> {abertas === 1 ? "solicitação em aberto" : "solicitações em aberto"}. Toque para acompanhar.
          </Link>
        )}
      </section>

      {proxima && (
        <section className="space-y-3">
          <h2 className="text-xl font-semibold text-slate-950">Próxima reunião</h2>
          <CartaoReuniao slug={slug} r={proxima} />
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-xl font-semibold text-slate-950">Para que serve este portal</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {secoes.map(({ href, icone: Icone, titulo, texto }) => (
            <Link key={href} href={href} className={`${cartao} block transition hover:border-slate-400`}>
              <Icone className="h-7 w-7 text-slate-950" aria-hidden />
              <p className="mt-3 text-lg font-semibold text-slate-950">{titulo}</p>
              <p className="mt-1 text-base text-slate-600">{texto}</p>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
