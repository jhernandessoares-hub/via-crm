"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { apiFetch } from "@/lib/api";
import { maskPhone } from "@/lib/format";

export type FamiliaParaIncluir = {
  familiaId: string;
  numero: number;
  nome: string;
  telefones: { telefone: string; pessoa: string }[];
};

type GrupoOpcao = { id: string; nome: string; souAdmin: boolean };

type Resultado = "ADICIONADO" | "JA_ESTA" | "PRIVACIDADE" | "SAIU_RECENTE" | "SEM_WHATSAPP" | "ERRO";

const MENSAGEM: Record<Resultado, string> = {
  ADICIONADO: "Pronto! A pessoa entrou no grupo.",
  JA_ESTA: "Essa pessoa já está no grupo.",
  PRIVACIDADE:
    "O WhatsApp não deixou incluir direto: a pessoa só aceita entrar em grupo por convite. Dá para mandar o link do grupo para ela no privado.",
  SAIU_RECENTE:
    "A pessoa saiu desse grupo há pouco tempo e o WhatsApp não deixa incluir de volta agora. Dá para mandar o link do grupo para ela no privado.",
  SEM_WHATSAPP: "Esse número não tem WhatsApp.",
  ERRO: "Não deu certo.",
};

export default function IncluirNoGrupoModal({
  familia,
  grupos,
  sessionId,
  onClose,
  onIncluido,
}: {
  familia: FamiliaParaIncluir | null;
  grupos: GrupoOpcao[];
  sessionId: string | null;
  onClose: () => void;
  onIncluido: () => void;
}) {
  const [grupoId, setGrupoId] = useState("");
  const [telefone, setTelefone] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ tipo: Resultado; detalhe?: string } | null>(null);
  const [conviteEnviado, setConviteEnviado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setGrupoId("");
    setTelefone(familia?.telefones[0]?.telefone ?? "");
    setResultado(null);
    setConviteEnviado(false);
    setErro(null);
  }, [familia]);

  if (!familia) return null;
  const grupo = grupos.find((g) => g.id === grupoId);
  const podeConvidar = resultado?.tipo === "PRIVACIDADE" || resultado?.tipo === "SAIU_RECENTE";

  async function incluir() {
    if (!grupoId || !telefone) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await apiFetch("/pre-ocupacao/grupos-whatsapp/incluir", {
        method: "POST",
        body: JSON.stringify({ sessionId, groupJid: grupoId, familiaId: familia!.familiaId, telefone }),
      });
      setResultado({ tipo: r.resultado, detalhe: r.detalhe });
      if (r.resultado === "ADICIONADO") onIncluido();
    } catch (e: any) {
      setErro(e?.message ?? "Erro ao incluir");
    } finally {
      setEnviando(false);
    }
  }

  async function convidar() {
    setEnviando(true);
    setErro(null);
    try {
      await apiFetch("/pre-ocupacao/grupos-whatsapp/convite", {
        method: "POST",
        body: JSON.stringify({ sessionId, groupJid: grupoId, familiaId: familia!.familiaId, telefone, nomeGrupo: grupo?.nome }),
      });
      setConviteEnviado(true);
    } catch (e: any) {
      setErro(e?.message ?? "Erro ao mandar o convite");
    } finally {
      setEnviando(false);
    }
  }

  const terminou = resultado?.tipo === "ADICIONADO" || resultado?.tipo === "JA_ESTA" || conviteEnviado;
  const corBorda = "var(--shell-card-border)";

  return (
    <Modal
      open
      onClose={onClose}
      title={`Incluir no grupo: Família ${familia.numero}`}
      description={familia.nome}
      footer={
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border px-4 py-2 text-sm" style={{ borderColor: corBorda, color: "var(--shell-text)" }}>
            {terminou ? "Fechar" : "Cancelar"}
          </button>
          {!resultado && (
            <button
              onClick={incluir}
              disabled={enviando || !grupoId || !telefone}
              className="rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              style={{ background: "var(--via-teal, #1D9E75)" }}
            >
              {enviando ? "Incluindo..." : "Incluir no grupo"}
            </button>
          )}
          {podeConvidar && !conviteEnviado && (
            <button
              onClick={convidar}
              disabled={enviando}
              className="rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              style={{ background: "var(--via-teal, #1D9E75)" }}
            >
              {enviando ? "Mandando..." : "Mandar link no privado"}
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1 text-sm font-semibold" style={{ color: "var(--shell-text)" }}>Qual grupo?</p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {grupos.map((g) => (
              <label
                key={g.id}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${g.souAdmin ? "cursor-pointer" : "opacity-50"}`}
                style={{ borderColor: grupoId === g.id ? "var(--via-teal, #1D9E75)" : corBorda, color: "var(--shell-text)" }}
                title={g.souAdmin ? "" : "Este número não é administrador deste grupo"}
              >
                <input
                  type="radio"
                  name="grupo"
                  disabled={!g.souAdmin || !!resultado}
                  checked={grupoId === g.id}
                  onChange={() => setGrupoId(g.id)}
                />
                <span className="truncate">{g.nome}</span>
              </label>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1 text-sm font-semibold" style={{ color: "var(--shell-text)" }}>Quem entra?</p>
          {familia.telefones.length === 0 ? (
            <p className="text-sm text-red-600">Ninguém da família tem telefone no cadastro.</p>
          ) : (
            <div className="space-y-1.5">
              {familia.telefones.map((t) => (
                <label
                  key={t.telefone}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                  style={{ borderColor: telefone === t.telefone ? "var(--via-teal, #1D9E75)" : corBorda, color: "var(--shell-text)" }}
                >
                  <input type="radio" name="telefone" disabled={!!resultado} checked={telefone === t.telefone} onChange={() => setTelefone(t.telefone)} />
                  <span>
                    {t.pessoa} · {maskPhone(t.telefone)}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        {!resultado && grupo && (
          <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>
            A pessoa entra no {grupo.nome} na hora e todo mundo do grupo vê que ela foi adicionada.
          </p>
        )}

        {resultado && (
          <div
            className="rounded-lg border px-3 py-2 text-sm"
            style={{
              borderColor: resultado.tipo === "ADICIONADO" || resultado.tipo === "JA_ESTA" ? "#10b981" : "#f59e0b",
              color: "var(--shell-text)",
            }}
          >
            {MENSAGEM[resultado.tipo]}
            {resultado.detalhe ? <span className="block text-xs mt-1" style={{ color: "var(--shell-subtext)" }}>{resultado.detalhe}</span> : null}
          </div>
        )}
        {conviteEnviado && (
          <div className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "#10b981", color: "var(--shell-text)" }}>
            Link enviado no privado. Quando a pessoa clicar, ela entra no grupo.
          </div>
        )}
        {erro && <p className="text-sm text-red-600">{erro}</p>}
      </div>
    </Modal>
  );
}
