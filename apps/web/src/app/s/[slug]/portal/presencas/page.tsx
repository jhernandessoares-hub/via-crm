"use client";

import { startTransition, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { MOSTRAR_PRESENCAS, PortalReuniao, portalReunioes } from "@/lib/portal-familia.service";
import { Aviso, PortalShell, cartao } from "../_components/PortalShell";
import { ListaReunioes } from "../_components/Reunioes";

export default function PortalPresencasPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const [reunioes, setReunioes] = useState<PortalReuniao[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!MOSTRAR_PRESENCAS) {
      startTransition(() => router.replace(`/s/${slug}/portal`));
      return;
    }
    portalReunioes(slug)
      .then(setReunioes)
      .catch((e: Error) => setErro(e.message));
  }, [slug, router]);

  const conta = (s: PortalReuniao["situacao"]) => (reunioes ?? []).filter((r) => r.situacao === s).length;
  const proximas = (reunioes ?? []).filter((r) => r.situacao === "AGENDADA").reverse();
  const realizadas = (reunioes ?? []).filter((r) => r.situacao !== "AGENDADA");

  if (!MOSTRAR_PRESENCAS) return null;

  return (
    <PortalShell slug={slug} titulo="Presenças em reuniões">
      <p className="max-w-3xl text-lg text-[var(--p-texto)]">
        Aqui ficam todas as reuniões do trabalho social. Se você faltou em alguma, faça a reposição online pelo botão da reunião.
      </p>
      {erro && <Aviso>{erro}</Aviso>}
      {!reunioes && !erro && <p className="text-base text-[var(--p-suave)]">Carregando...</p>}
      {reunioes && (
        <>
          <div className="grid grid-cols-3 gap-3">
            {(
              [
                ["Presenças", conta("PRESENTE"), "text-emerald-800"],
                ["Faltas repostas", conta("REPOSICAO"), "text-emerald-800"],
                ["Faltas para repor", conta("FALTOU"), "text-amber-800"],
              ] as const
            ).map(([rotulo, n, cor]) => (
              <div key={rotulo} className="rounded-2xl border border-[var(--p-borda)] bg-[var(--p-cartao)] px-1 py-4 text-center shadow-sm sm:p-6">
                <p className={`text-3xl font-bold ${cor}`}>{n}</p>
                <p className="mt-1 text-base font-medium leading-tight text-[var(--p-suave)]">{rotulo}</p>
              </div>
            ))}
          </div>

          {proximas.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-2xl font-semibold text-[var(--p-texto)]">Próximas reuniões</h2>
              <ListaReunioes slug={slug} reunioes={proximas} />
            </section>
          )}

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold text-[var(--p-texto)]">Reuniões realizadas</h2>
            {realizadas.length > 0 ? (
              <ListaReunioes slug={slug} reunioes={realizadas} />
            ) : (
              <div className={`${cartao} text-base text-[var(--p-suave)]`}>Nenhuma reunião realizada ainda.</div>
            )}
          </section>
        </>
      )}
    </PortalShell>
  );
}
