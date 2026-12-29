import Link from "next/link";
import type { PortalReuniao } from "@/lib/portal-familia.service";
import { botaoCheio, botaoContorno, dataBr, dataHoraBr } from "./PortalShell";
import { SeloMinicurso } from "./SeloMinicurso";

/** Reunião que já tem minicurso e onde a família não tem presença, reposição nem minicurso feito. */
export const precisaFazer = (r: PortalReuniao) =>
  !!r.minicurso && !r.minicurso.concluidoEm && (r.situacao === "FALTOU" || r.situacao === "SEM_LANCAMENTO");

/** Reuniões uma embaixo da outra: dia em destaque, situação da família e o minicurso. */
export function ListaReunioes({ slug, reunioes }: { slug: string; reunioes: PortalReuniao[] }) {
  return (
    <ul className="divide-y divide-[var(--p-borda)] overflow-hidden rounded-2xl border border-[var(--p-borda)] bg-[var(--p-cartao)] shadow-sm">
      {reunioes.map((r) => {
        const m = r.minicurso;
        const titulo = m?.titulo ?? r.titulo;
        const acao = precisaFazer(r) ? "Ver a apresentação" : m?.concluidoEm ? "Ver de novo" : "Rever a apresentação";
        return (
          <li key={r.id} className="flex flex-col gap-4 px-5 py-5 sm:px-6 lg:flex-row lg:items-center lg:gap-6">
            <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex min-w-0 items-center gap-4 sm:contents">
                <DiaDaReuniao data={r.data} />
                <p className="min-w-0 text-xl font-semibold leading-snug text-[var(--p-texto)] sm:hidden [overflow-wrap:anywhere]">{titulo}</p>
              </div>
              <div className="min-w-0 space-y-2">
                <p className="hidden text-xl font-semibold leading-snug text-[var(--p-texto)] sm:block">{titulo}</p>
                {r.situacao === "AGENDADA" && (
                  <p className="text-base text-[var(--p-texto)]">
                    <span className="capitalize">{dataHoraBr(r.data)}</span>
                    {r.local && <span className="block text-[var(--p-suave)]">Local: {r.local}</span>}
                  </p>
                )}
                <SeloMinicurso situacao={r.situacao} temMinicurso={!!m} concluidoEm={m?.concluidoEm ?? null} />
              </div>
            </div>
            {m && (
              <Link
                href={`/s/${slug}/portal/minicursos/${m.id}`}
                aria-label={`${acao}: ${titulo}`}
                className={`${precisaFazer(r) ? botaoCheio : botaoContorno} lg:w-56 lg:shrink-0`}
              >
                {acao}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function DiaDaReuniao({ data }: { data: string }) {
  const parte = (o: Intl.DateTimeFormatOptions) =>
    new Date(data).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", ...o });
  return (
    <p className="w-24 shrink-0 rounded-xl sm:w-28 bg-[var(--p-ativo)] px-1 py-3 text-center text-[var(--p-ativo-texto)]">
      <span className="sr-only">Reunião de {dataBr(data)}</span>
      <span aria-hidden>
        <span className="block text-sm font-semibold">Reunião de</span>
        <span className="block text-4xl font-bold leading-tight">{parte({ day: "2-digit" })}</span>
        <span className="block text-base font-semibold capitalize">{parte({ month: "long" })}</span>
      </span>
    </p>
  );
}
