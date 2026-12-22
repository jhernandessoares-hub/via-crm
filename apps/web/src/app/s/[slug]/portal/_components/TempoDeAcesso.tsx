"use client";

import { useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";
import { PortalPedido, portalPedirRenovacao } from "@/lib/portal-familia.service";
import { ConfirmarCodigo } from "./ConfirmarCodigo";
import { Aviso, botaoCheio } from "./PortalShell";

const AVISO_MS = 5 * 60_000;

function formatar(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const min = Math.floor((s % 3600) / 60);
  if (ms <= AVISO_MS) return `${min}:${String(s % 60).padStart(2, "0")}`;
  return h ? `${h}h ${String(min).padStart(2, "0")}min` : `${min} min`;
}

/** Quanto falta para o acesso acabar e, nos 5 minutos finais, a renovação por novo código. */
export function TempoDeAcesso({
  slug,
  fimEm,
  soVer,
  onRenovado,
  onFim,
}: {
  slug: string;
  fimEm: number;
  /** Visualização pelo CRM: não renova, é só abrir de novo pelo botão. */
  soVer: boolean;
  onRenovado: (fimEm: number) => void;
  onFim: () => void;
}) {
  // A moldura só monta este componente no navegador, depois de carregar a família
  const [agora, setAgora] = useState(() => Date.now());
  const [pedido, setPedido] = useState<PortalPedido | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const encerrado = useRef(false);

  useEffect(() => {
    const conferir = () => {
      setAgora(Date.now());
      if (Date.now() >= fimEm && !encerrado.current) {
        encerrado.current = true;
        onFim();
      }
    };
    const t = setInterval(conferir, 1000);
    // Celular bloqueado pausa o relógio da página: confere assim que ela volta
    document.addEventListener("visibilitychange", conferir);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", conferir);
    };
  }, [fimEm, onFim]);

  const falta = fimEm - agora;

  async function pedir() {
    setOcupado(true);
    setErro(null);
    try {
      setPedido(await portalPedirRenovacao(slug));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível pedir o código.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <>
      <p className="flex items-center gap-2 text-base text-[var(--p-texto)]">
        <Clock className="h-5 w-5 shrink-0" aria-hidden />
        <span>
          Tempo de acesso: <strong className="tabular-nums">{formatar(falta)}</strong>
        </span>
      </p>
      {!soVer && falta <= AVISO_MS && falta > 0 && (
        <section
          aria-label="Seu tempo está acabando"
          className="fixed inset-x-3 bottom-3 z-40 mx-auto max-h-[80vh] max-w-md space-y-3 overflow-y-auto rounded-2xl border-2 border-[var(--p-destaque)] bg-[var(--p-cartao)] p-5 shadow-xl"
        >
          <p role="status" className="text-lg font-bold text-[var(--p-texto)]">
            Seu tempo está acabando
          </p>
          <p className="text-base text-[var(--p-texto)]">
            O portal fecha em <strong className="tabular-nums">{formatar(falta)}</strong>.{" "}
            {pedido
              ? `Digite o código que enviamos para o WhatsApp ${pedido.telefone}.`
              : "Para continuar por mais 3 horas, peça um novo código no WhatsApp."}
          </p>
          {erro && <Aviso>{erro}</Aviso>}
          {pedido ? (
            <ConfirmarCodigo
              slug={slug}
              pedidoId={pedido.pedidoId}
              pedirOutro={() => portalPedirRenovacao(slug)}
              onConfirmado={(ms) => {
                setPedido(null);
                onRenovado(Date.now() + ms);
              }}
            />
          ) : (
            <button onClick={pedir} disabled={ocupado} className={botaoCheio}>
              {ocupado ? "Enviando..." : "Continuar por mais 3 horas"}
            </button>
          )}
        </section>
      )}
    </>
  );
}
