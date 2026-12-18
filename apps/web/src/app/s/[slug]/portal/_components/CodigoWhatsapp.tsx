"use client";

import { FormEvent, useState } from "react";
import { portalConfirmarCodigo, portalEnviarCodigo } from "@/lib/portal-familia.service";
import { Aviso, botaoCheio, cartao } from "./PortalShell";

/** Confirmação pelo WhatsApp cadastrado, que libera contrato e dados completos por 1 hora. */
export function CodigoWhatsapp({ slug, motivo, onLiberado }: { slug: string; motivo: string; onLiberado: () => void }) {
  const [telefone, setTelefone] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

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

  const enviar = () =>
    executar(async () => {
      setTelefone((await portalEnviarCodigo(slug)).telefone);
      setCodigo("");
    });

  function confirmar(e: FormEvent) {
    e.preventDefault();
    void executar(async () => {
      await portalConfirmarCodigo(slug, codigo);
      onLiberado();
    });
  }

  return (
    <div className={`${cartao} space-y-4`}>
      <div>
        <p className="text-base font-semibold text-[var(--p-texto)]">Confirme que é você</p>
        <p className="mt-1 text-base text-[var(--p-suave)]">
          {telefone ? `Enviamos um código de 6 números para o WhatsApp ${telefone}. Ele vale por 10 minutos.` : motivo}
        </p>
      </div>
      {erro && <Aviso>{erro}</Aviso>}
      {!telefone ? (
        <button onClick={enviar} disabled={ocupado} className={botaoCheio}>
          {ocupado ? "Enviando..." : "Receber código no WhatsApp"}
        </button>
      ) : (
        <form onSubmit={confirmar} className="space-y-3">
          <label className="block text-base font-medium text-[var(--p-suave)]">
            Código
            <input
              value={codigo}
              onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              className="mt-1 w-full rounded-xl border border-[var(--p-borda)] px-3 py-3 text-center text-2xl tracking-[0.4em] text-[var(--p-texto)] outline-none focus:border-[var(--p-destaque)]"
            />
          </label>
          <button type="submit" disabled={ocupado || codigo.length !== 6} className={botaoCheio}>
            {ocupado ? "Conferindo..." : "Confirmar"}
          </button>
          <button type="button" onClick={enviar} disabled={ocupado} className="w-full py-2 text-base font-medium text-[var(--p-suave)] underline">
            Enviar outro código
          </button>
        </form>
      )}
      <p className="text-base text-[var(--p-suave)]">Trocou de número? Procure a equipe de atendimento para atualizar o cadastro.</p>
    </div>
  );
}
