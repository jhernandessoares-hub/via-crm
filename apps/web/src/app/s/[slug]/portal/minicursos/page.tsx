"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { PortalMinicursoResumo, portalListarMinicursos } from "@/lib/portal-familia.service";
import { Aviso, PortalShell, botaoCheio, botaoContorno, cartao, dataBr } from "../_components/PortalShell";
import { SeloMinicurso } from "../_components/SeloMinicurso";

/** Um minicurso por reunião, abertos a todas as famílias, na ordem em que as reuniões aconteceram. */
export default function PortalMinicursosPage() {
  const { slug } = useParams<{ slug: string }>();
  const [cursos, setCursos] = useState<PortalMinicursoResumo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    portalListarMinicursos(slug)
      .then((l) => setCursos([...l].sort((a, b) => a.dataReuniao.localeCompare(b.dataReuniao))))
      .catch((e: Error) => setErro(e.message));
  }, [slug]);

  return (
    <PortalShell slug={slug} titulo="Minicursos">
      <p className="max-w-3xl text-lg text-[var(--p-texto)]">
        Aqui está o que foi apresentado em cada reunião. Assista ao vídeo ou veja os slides e, no final, responda às perguntas.
      </p>
      {erro && <Aviso>{erro}</Aviso>}
      {!cursos && !erro && <p className="text-base text-[var(--p-suave)]">Carregando...</p>}
      {cursos?.length === 0 && (
        <div className={`${cartao} text-base text-[var(--p-suave)]`}>Os minicursos ainda vão ser liberados pela equipe.</div>
      )}
      {cursos && cursos.length > 0 && (
        <ul className="divide-y divide-[var(--p-borda)] overflow-hidden rounded-2xl border border-[var(--p-borda)] bg-[var(--p-cartao)] shadow-sm">
          {cursos.map((c) => (
            <li key={c.id} className="flex flex-col gap-4 px-5 py-5 sm:px-6 lg:flex-row lg:items-center lg:gap-6">
              <div className="flex min-w-0 flex-1 items-center gap-4">
                <DiaDaReuniao data={c.dataReuniao} />
                <div className="min-w-0 space-y-2">
                  <p className="text-xl font-semibold leading-snug text-[var(--p-texto)]">{c.titulo}</p>
                  <SeloMinicurso curso={c} />
                </div>
              </div>
              <Link
                href={`/s/${slug}/portal/minicursos/${c.id}`}
                aria-label={`${c.concluidoEm ? "Ver de novo" : "Começar"}: ${c.titulo}`}
                className={`${c.concluidoEm ? botaoContorno : botaoCheio} lg:w-52 lg:shrink-0`}
              >
                {c.concluidoEm ? "Ver de novo" : "Começar"}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PortalShell>
  );
}

/** Dia em que a reunião foi apresentada, em destaque. */
function DiaDaReuniao({ data }: { data: string }) {
  const parte = (o: Intl.DateTimeFormatOptions) =>
    new Date(data).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", ...o });
  return (
    <p className="w-28 shrink-0 rounded-xl bg-[var(--p-ativo)] px-2 py-3 text-center text-[var(--p-ativo-texto)]">
      <span className="sr-only">Reunião de {dataBr(data)}</span>
      <span aria-hidden>
        <span className="block text-sm font-semibold">Reunião de</span>
        <span className="block text-4xl font-bold leading-tight">{parte({ day: "2-digit" })}</span>
        <span className="block text-base font-semibold capitalize">{parte({ month: "long" })}</span>
      </span>
    </p>
  );
}
