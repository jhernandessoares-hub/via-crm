"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { ChevronRight } from "lucide-react";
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
      {!!demandas?.length && (
        <ul className="divide-y divide-[var(--p-borda)] overflow-hidden rounded-2xl border border-[var(--p-borda)] bg-[var(--p-cartao)] shadow-sm">
          {demandas.map((d) => (
            <li key={d.id}>
              <Link
                href={`/s/${slug}/portal/demandas/${d.id}`}
                className="flex items-center gap-3 px-5 py-4 transition hover:bg-[var(--p-realce)] sm:px-6"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-semibold text-[var(--p-texto)]">{d.titulo}</p>
                  <p className="text-base text-[var(--p-suave)]">
                    {DEMANDA_TIPO_LABEL[d.tipo]} · {dataBr(d.abertaEm)}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ${
                    d.status === "ABERTA" ? "bg-emerald-50 text-emerald-700" : "bg-[var(--p-realce)] text-[var(--p-suave)]"
                  }`}
                >
                  {d.status === "ABERTA" ? "Em aberto" : "Encerrada"}
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-[var(--p-suave)]" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PortalShell>
  );
}
