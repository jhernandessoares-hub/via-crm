"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { DEMANDA_TIPO_LABEL, PortalDemanda, portalListarDemandas } from "@/lib/portal-familia.service";
import { Aviso, PortalShell, botaoCheio, cartao, dataBr } from "../_components/PortalShell";

export default function PortalSolicitacoesPage() {
  const { slug } = useParams<{ slug: string }>();
  const [demandas, setDemandas] = useState<PortalDemanda[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    portalListarDemandas(slug)
      .then(setDemandas)
      .catch((e: Error) => setErro(e.message));
  }, [slug]);

  return (
    <PortalShell slug={slug} titulo="Minhas solicitações">
      <p className="text-base text-slate-600">Tem uma dúvida ou precisa de algo? Registre aqui e acompanhe a resposta da equipe.</p>
      <Link href={`/s/${slug}/portal/nova`} className={botaoCheio}>Nova solicitação</Link>
      {erro && <Aviso>{erro}</Aviso>}
      {demandas?.length === 0 && (
        <div className={`${cartao} text-base text-slate-600`}>Você ainda não tem nenhuma solicitação registrada.</div>
      )}
      {demandas?.map((d) => (
        <Link key={d.id} href={`/s/${slug}/portal/demandas/${d.id}`} className={`block ${cartao} transition hover:border-slate-400`}>
          <div className="flex items-start justify-between gap-3">
            <p className="text-lg font-semibold text-slate-950">{d.titulo}</p>
            <span
              className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ${
                d.status === "ABERTA" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
              }`}
            >
              {d.status === "ABERTA" ? "Em aberto" : "Encerrada"}
            </span>
          </div>
          <p className="mt-1 text-base text-slate-500">
            {DEMANDA_TIPO_LABEL[d.tipo]} · {dataBr(d.abertaEm)}
          </p>
        </Link>
      ))}
    </PortalShell>
  );
}
