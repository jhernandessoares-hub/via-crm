import { MOSTRAR_PRESENCAS, type PortalMinicursoResumo } from "@/lib/portal-familia.service";
import { dataBr } from "./PortalShell";

/** Situação da família na reunião e no conteúdo online. Quem foi à reunião pode assistir, sem obrigação. */
export function SeloMinicurso({ curso }: { curso: PortalMinicursoResumo }) {
  const selos: { texto: string; cor: string }[] = [];
  if (MOSTRAR_PRESENCAS && curso.presenca === "PRESENTE") {
    selos.push({ texto: "Esteve presente presencialmente", cor: "bg-emerald-50 text-emerald-800" });
  }
  if (MOSTRAR_PRESENCAS && curso.presenca === "REPOSICAO") selos.push({ texto: "Falta reposta", cor: "bg-emerald-50 text-emerald-800" });
  if (MOSTRAR_PRESENCAS && curso.presenca === "FALTOU") {
    selos.push({ texto: "Faltou: faça a reposição online abaixo", cor: "bg-amber-50 text-amber-900" });
  }
  if (curso.concluidoEm) {
    selos.push({ texto: `Conteúdo concluído em ${dataBr(curso.concluidoEm)}`, cor: "bg-sky-50 text-sky-800" });
  }
  if (selos.length === 0) selos.push({ texto: "Disponível para assistir", cor: "bg-[var(--p-realce)] text-[var(--p-suave)]" });
  return (
    <div className="flex flex-wrap gap-2">
      {selos.map((s) => (
        <span key={s.texto} className={`rounded-full px-3 py-1 text-base font-medium ${s.cor}`}>{s.texto}</span>
      ))}
    </div>
  );
}
