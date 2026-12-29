"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { PortalReuniao, portalReunioes } from "@/lib/portal-familia.service";
import { Aviso, PortalShell, cartao } from "../_components/PortalShell";
import { ListaReunioes } from "../_components/Reunioes";

/** Todas as reuniões, na ordem do calendário, com a presença da família e o minicurso de cada uma. */
export default function PortalMinicursosPage() {
  const { slug } = useParams<{ slug: string }>();
  const [reunioes, setReunioes] = useState<PortalReuniao[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    portalReunioes(slug)
      .then((l) => setReunioes([...l].sort((a, b) => a.data.localeCompare(b.data))))
      .catch((e: Error) => setErro(e.message));
  }, [slug]);

  return (
    <PortalShell slug={slug} titulo="Reuniões e apresentações">
      <p className="max-w-3xl text-lg text-[var(--p-texto)]">
        Veja sua presença em cada reunião. Se não esteve ou quer rever, a apresentação está aqui, em vídeo ou só nos slides, com algumas perguntas no final.
      </p>
      {erro && <Aviso>{erro}</Aviso>}
      {!reunioes && !erro && <p className="text-base text-[var(--p-suave)]">Carregando...</p>}
      {reunioes?.length === 0 && (
        <div className={`${cartao} text-base text-[var(--p-suave)]`}>Nenhuma reunião cadastrada ainda.</div>
      )}
      {reunioes && reunioes.length > 0 && <ListaReunioes slug={slug} reunioes={reunioes} />}
    </PortalShell>
  );
}
