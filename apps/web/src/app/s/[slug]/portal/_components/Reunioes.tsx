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

/** Uma reunião com a situação da família e o que ela pode fazer. */
export function CartaoReuniao({ slug, r }: { slug: string; r: PortalReuniao }) {
  const s = SITUACAO[r.situacao];
  const link = r.minicurso ? `/s/${slug}/portal/minicursos/${r.minicurso.id}` : null;
  return (
    <div className={`${cartao} space-y-3`}>
      <div>
        <p className="text-xl font-semibold leading-snug text-[var(--p-texto)]">{r.titulo}</p>
        <p className="mt-1 text-base capitalize text-[var(--p-texto)]">{dataHoraBr(r.data)}</p>
        {r.local && <p className="text-base text-[var(--p-suave)]">Local: {r.local}</p>}
      </div>
      <span className={`inline-block rounded-full px-3 py-1 text-sm font-semibold ${s.cor}`}>{s.texto}</span>
      {r.minicurso?.concluidoEm && (
        <p className="text-base text-[var(--p-suave)]">Conteúdo online concluído em {dataBr(r.minicurso.concluidoEm)}.</p>
      )}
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
    </div>
  );
}
