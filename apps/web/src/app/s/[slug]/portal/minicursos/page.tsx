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
        <ul className="grid gap-4 md:grid-cols-2">
          {cursos.map((c) => (
            <li key={c.id} className={`${cartao} flex flex-col gap-3`}>
              <div className="flex-1 space-y-2">
                <p className="text-xl font-semibold leading-snug text-[var(--p-texto)]">{c.titulo}</p>
                <p className="text-base text-[var(--p-suave)]">Reunião de {dataBr(c.dataReuniao)}</p>
                <SeloMinicurso curso={c} />
              </div>
              <Link href={`/s/${slug}/portal/minicursos/${c.id}`} className={c.concluidoEm ? botaoContorno : botaoCheio}>
                {c.concluidoEm ? "Ver de novo" : "Começar"}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PortalShell>
  );
}
