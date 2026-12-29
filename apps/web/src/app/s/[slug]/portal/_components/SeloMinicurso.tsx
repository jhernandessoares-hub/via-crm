import type { PortalReuniao } from "@/lib/portal-familia.service";
import { dataBr } from "./PortalShell";

const verde = "bg-emerald-50 text-emerald-900";
const amarelo = "bg-amber-100 text-amber-950";
const azul = "bg-sky-50 text-sky-900";
const neutro = "bg-[var(--p-realce)] text-[var(--p-suave)]";

/**
 * Situação da família em uma reunião. Nunca escreve "faltou": a lista de presença pode ter erro,
 * e quem esteve lá precisa saber que é só falar com a equipe.
 */
export function SeloMinicurso({
  situacao,
  temMinicurso,
  concluidoEm,
}: {
  situacao: PortalReuniao["situacao"];
  temMinicurso: boolean;
  concluidoEm: string | null;
}) {
  const selos: { texto: string; cor: string }[] = [];
  let ajuda: string | null = null;
  if (situacao === "AGENDADA") selos.push({ texto: "Agendada", cor: azul });
  if (situacao === "PRESENTE") {
    selos.push({ texto: "Você esteve presente", cor: verde });
    if (temMinicurso && !concluidoEm) ajuda = "Apresentação disponível, se quiser rever.";
  }
  if (concluidoEm) selos.push({ texto: `Apresentação concluída em ${dataBr(concluidoEm)}`, cor: azul });
  else if (situacao === "REPOSICAO") selos.push({ texto: "Reposição registrada", cor: azul });
  else if (situacao === "FALTOU" || (situacao === "SEM_LANCAMENTO" && temMinicurso)) {
    selos.push({ texto: "Não encontramos sua presença", cor: amarelo });
    ajuda = `${temMinicurso ? "Veja a apresentação e responda às perguntas." : "A apresentação ainda vai ser liberada."} Se você esteve na reunião, fale com a equipe.`;
  } else if (situacao === "SEM_LANCAMENTO") {
    selos.push({ texto: "Presença ainda não registrada", cor: neutro });
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {selos.map((s) => (
          <span key={s.texto} className={`rounded-2xl px-3 py-1 text-base font-semibold ${s.cor}`}>{s.texto}</span>
        ))}
      </div>
      {ajuda && <p className="text-base text-[var(--p-texto)]">{ajuda}</p>}
    </div>
  );
}
