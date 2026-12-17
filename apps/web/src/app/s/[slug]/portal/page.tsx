"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  DEMANDA_TIPO_LABEL,
  PortalDemanda,
  PortalMinicursoResumo,
  clearPortalToken,
  getPortalToken,
  portalListarDemandas,
  portalListarMinicursos,
  portalMe,
} from "@/lib/portal-familia.service";
import { PortalShell, cartao, dataBr } from "./_components/PortalShell";
import { SeloMinicurso } from "./_components/SeloMinicurso";

export default function PortalFamiliaDashboardPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();

  const [nome, setNome] = useState<string | null>(null);
  const [demandas, setDemandas] = useState<PortalDemanda[]>([]);
  const [minicursos, setMinicursos] = useState<PortalMinicursoResumo[] | null>([]);

  useEffect(() => {
    if (!getPortalToken(slug)) return; // o PortalShell leva ao login
    (async () => {
      try {
        const [me, lista, cursos] = await Promise.all([
          portalMe(slug),
          portalListarDemandas(slug),
          portalListarMinicursos(slug).catch(() => null), // falha aqui não derruba o login
        ]);
        setDemandas(lista);
        setMinicursos(cursos);
        setNome(me.lead.nome);
      } catch {
        clearPortalToken(slug);
        router.replace(`/s/${slug}/portal/login`);
      }
    })();
  }, [slug, router]);

  if (nome === null) {
    return <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">Carregando...</div>;
  }

  return (
    <PortalShell slug={slug} titulo={`Olá, ${nome}`}>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-950">Minicursos das reuniões</h2>
        {minicursos === null && (
          <div className={`${cartao} text-sm text-slate-600`}>Não foi possível carregar os minicursos. Atualize a página.</div>
        )}
        {minicursos?.length === 0 && (
          <div className={`${cartao} text-sm text-slate-600`}>Nenhum minicurso disponível no momento.</div>
        )}
        {minicursos?.map((c) => (
          <Link
            key={c.id}
            href={`/s/${slug}/portal/minicursos/${c.id}`}
            className={`block ${cartao} transition hover:border-slate-400`}
          >
            <p className="text-base font-semibold text-slate-950">{c.titulo}</p>
            <p className="mb-3 mt-1 text-sm text-slate-500">Reunião de {dataBr(c.dataReuniao)}</p>
            <SeloMinicurso curso={c} />
          </Link>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-950">Solicitações de atendimento</h2>
        <Link
          href={`/s/${slug}/portal/nova`}
          className="block w-full rounded-full bg-slate-950 py-3 text-center text-base font-semibold text-white transition hover:bg-slate-800"
        >
          Nova solicitação
        </Link>
        {demandas.length === 0 && (
          <div className={`${cartao} text-sm text-slate-600`}>Você ainda não tem nenhuma solicitação registrada.</div>
        )}
        {demandas.map((d) => (
          <Link
            key={d.id}
            href={`/s/${slug}/portal/demandas/${d.id}`}
            className={`block ${cartao} transition hover:border-slate-400`}
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-base font-semibold text-slate-950">{d.titulo}</p>
              <span
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                  d.status === "ABERTA" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                }`}
              >
                {d.status === "ABERTA" ? "Em aberto" : "Encerrada"}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {DEMANDA_TIPO_LABEL[d.tipo]} · {dataBr(d.abertaEm)}
            </p>
          </Link>
        ))}
      </section>
    </PortalShell>
  );
}
