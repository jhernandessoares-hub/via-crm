import Link from "next/link";
import type { PortalReuniao } from "@/lib/portal-familia.service";
import { botaoCheio, botaoContorno, cartao, dataBr, dataHoraBr } from "./PortalShell";

export const SITUACAO: Record<PortalReuniao["situacao"], { texto: string; cor: string }> = {
  PRESENTE: { texto: "Esteve presente presencialmente", cor: "bg-emerald-50 text-emerald-900" },
  REPOSICAO: { texto: "Faltou e já repôs", cor: "bg-emerald-50 text-emerald-900" },
  FALTOU: { texto: "Faltou: precisa repor", cor: "bg-amber-100 text-amber-950" },
  SEM_LANCAMENTO: { texto: "Presença ainda não registrada", cor: "bg-[var(--p-realce)] text-[var(--p-suave)]" },
  AGENDADA: { texto: "Agendada", cor: "bg-sky-50 text-sky-900" },
};

type Props = { slug: string; r: PortalReuniao };

/** Uma reunião em destaque, na página inicial. */
export function CartaoReuniao({ slug, r }: Props) {
  return (
    <div className={`${cartao} space-y-3`}>
      <DadosReuniao r={r} />
      <AcaoReuniao slug={slug} r={r} />
    </div>
  );
}

/** Reuniões uma embaixo da outra: dados à esquerda e botão à direita (embaixo, no celular). */
export function ListaReunioes({ slug, reunioes }: { slug: string; reunioes: PortalReuniao[] }) {
  return (
    <ul className="divide-y divide-[var(--p-borda)] overflow-hidden rounded-2xl border border-[var(--p-borda)] bg-[var(--p-cartao)] shadow-sm">
      {reunioes.map((r) => (
        <li key={r.id} className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:gap-6">
          <div className="min-w-0 flex-1 space-y-2">
            <DadosReuniao r={r} />
          </div>
          {(r.situacao === "FALTOU" || r.minicurso) && (
            <div className="lg:w-72 lg:shrink-0">
              <AcaoReuniao slug={slug} r={r} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function DadosReuniao({ r }: { r: PortalReuniao }) {
  const s = SITUACAO[r.situacao];
  return (
    <>
      <div>
        <p className="text-xl font-semibold leading-snug text-[var(--p-texto)]">{r.titulo}</p>
        <p className="mt-1 text-base capitalize text-[var(--p-texto)]">{dataHoraBr(r.data)}</p>
        {r.local && <p className="text-base text-[var(--p-suave)]">Local: {r.local}</p>}
      </div>
      <span className={`inline-block rounded-full px-3 py-1 text-sm font-semibold ${s.cor}`}>{s.texto}</span>
      {r.minicurso?.concluidoEm && (
        <p className="text-base text-[var(--p-suave)]">Conteúdo online concluído em {dataBr(r.minicurso.concluidoEm)}.</p>
      )}
    </>
  );
}

function AcaoReuniao({ slug, r }: Props) {
  const link = r.minicurso ? `/s/${slug}/portal/minicursos/${r.minicurso.id}` : null;
  return (
    <>
      {r.situacao === "FALTOU" &&
        (link ? (
          <Link href={link} className={botaoCheio}>Fazer a reposição online</Link>
        ) : (
          <p className="text-base text-[var(--p-suave)]">A reposição online desta reunião ainda vai ser liberada pela equipe.</p>
        ))}
      {r.situacao !== "FALTOU" && link && (
        <Link href={link} className={botaoContorno}>
          {r.minicurso?.concluidoEm ? "Ver o conteúdo de novo" : "Ver o conteúdo da reunião"}
        </Link>
      )}
    </>
  );
}
