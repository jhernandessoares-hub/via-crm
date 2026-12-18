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
      <p className="text-lg text-[var(--p-texto)]">Tem uma dúvida ou precisa de algo? Registre aqui e acompanhe a resposta da equipe.</p>
      <Link href={`/s/${slug}/portal/nova`} className={`${botaoCheio} sm:w-auto sm:inline-block sm:px-8`}>Nova solicitação</Link>
      {erro && <Aviso>{erro}</Aviso>}
      {demandas?.length === 0 && (
        <div className={`${cartao} text-base text-[var(--p-suave)]`}>Você ainda não tem nenhuma solicitação registrada.</div>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
      {demandas?.map((d) => (
        <Link key={d.id} href={`/s/${slug}/portal/demandas/${d.id}`} className={`block ${cartao} transition hover:border-[var(--p-destaque)]`}>
          <div className="flex items-start justify-between gap-3">
            <p className="text-lg font-semibold text-[var(--p-texto)]">{d.titulo}</p>
            <span
              className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ${
                d.status === "ABERTA" ? "bg-emerald-50 text-emerald-700" : "bg-[var(--p-realce)] text-[var(--p-suave)]"
              }`}
            >
              {d.status === "ABERTA" ? "Em aberto" : "Encerrada"}
            </span>
          </div>
          <p className="mt-1 text-base text-[var(--p-suave)]">
            {DEMANDA_TIPO_LABEL[d.tipo]} · {dataBr(d.abertaEm)}
          </p>
        </Link>
      ))}
      </div>
    </PortalShell>
  );
}
