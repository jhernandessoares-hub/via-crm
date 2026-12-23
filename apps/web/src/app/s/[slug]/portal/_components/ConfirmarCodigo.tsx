"use client";

import { FormEvent, useEffect, useState } from "react";
import { portalConfirmarCodigo } from "@/lib/portal-familia.service";
import { Aviso, botaoCheio } from "./PortalShell";

const ESPERA_S = 60;

/** Campo do código de 6 números, usado no login e na renovação do tempo. */
export function ConfirmarCodigo({
  slug,
  pedidoId: inicial,
  pedirOutro,
  onConfirmado,
}: {
  slug: string;
  pedidoId: string;
  pedirOutro: () => Promise<{ pedidoId: string }>;
  onConfirmado: (restanteMs: number) => void;
}) {
  const [pedidoId, setPedidoId] = useState(inicial);
  const [codigo, setCodigo] = useState("");
  const [espera, setEspera] = useState(ESPERA_S);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera(espera - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  async function executar(acao: () => Promise<void>) {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir. Tente novamente.");
    } finally {
      setOcupado(false);
    }
  }

  function confirmar(e: FormEvent) {
    e.preventDefault();
    void executar(async () => onConfirmado(await portalConfirmarCodigo(slug, pedidoId, codigo)));
  }

  const reenviar = () =>
    executar(async () => {
      setPedidoId((await pedirOutro()).pedidoId);
      setCodigo("");
      setEspera(ESPERA_S);
    });

  return (
    <form onSubmit={confirmar} className="space-y-4">
      {erro && <Aviso>{erro}</Aviso>}
      <label className="block text-base font-semibold text-[var(--p-texto)]">
        Código de 6 números
        <input
          value={codigo}
          onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          className="mt-2 w-full rounded-xl border-2 border-[var(--p-borda)] bg-[var(--p-cartao)] px-3 py-3 text-center text-2xl tracking-[0.35em] text-[var(--p-texto)] outline-none focus:border-[var(--p-destaque)]"
        />
      </label>
      <button type="submit" disabled={ocupado || codigo.length !== 6} className={botaoCheio}>
        {ocupado ? "Aguarde..." : "Confirmar"}
      </button>
      <button
        type="button"
        onClick={reenviar}
        disabled={ocupado || espera > 0}
        className="min-h-11 w-full text-base font-semibold text-[var(--p-destaque-forte)] underline disabled:text-[var(--p-suave)] disabled:no-underline"
      >
        {espera > 0 ? `Pedir outro código em ${espera} s` : "Pedir outro código"}
      </button>
    </form>
  );
}
