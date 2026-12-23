"use client";

import { FormEvent, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  DEMANDA_TIPO_LABEL,
  PortalDemanda,
  portalAdicionarAndamento,
  portalDetalheDemanda,
} from "@/lib/portal-familia.service";
import { PortalShell } from "../../_components/PortalShell";

export default function PortalFamiliaDemandaDetalhePage() {
  const params = useParams<{ slug: string; id: string }>();
  const slug = params.slug as string;
  const id = params.id as string;

  const [demanda, setDemanda] = useState<PortalDemanda | null>(null);
  const [texto, setTexto] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const data = await portalDetalheDemanda(slug, id);
      setDemanda(data);
    } catch (err: any) {
      setError(err.message ?? "Não foi possível carregar a solicitação.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, id]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!texto.trim() && !file) return;
    setSending(true);
    setError(null);
    try {
      await portalAdicionarAndamento(slug, id, texto.trim(), file);
      setTexto("");
      setFile(null);
      await load();
    } catch (err: any) {
      setError(err.message ?? "Não foi possível enviar sua resposta.");
    } finally {
      setSending(false);
    }
  }

  const voltar = { href: `/s/${slug}/portal/solicitacoes`, rotulo: "Minhas solicitações" };
  if (loading || !demanda) {
    return (
      <PortalShell slug={slug} voltar={voltar}>
        <p className={`text-base ${loading ? "text-[var(--p-suave)]" : "text-red-700"}`}>
          {loading ? "Carregando..." : (error ?? "Solicitação não encontrada.")}
        </p>
      </PortalShell>
    );
  }

  return (
    <PortalShell slug={slug} voltar={voltar}>

        <div className="rounded-[1.5rem] border border-[var(--p-borda)] bg-[var(--p-cartao)] p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-lg font-bold text-[var(--p-texto)]">{demanda.titulo}</p>
            <span
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                demanda.status === "ABERTA" ? "bg-emerald-50 text-emerald-700" : "bg-[var(--p-realce)] text-[var(--p-suave)]"
              }`}
            >
              {demanda.status === "ABERTA" ? "Em aberto" : "Encerrada"}
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--p-suave)]">
            {DEMANDA_TIPO_LABEL[demanda.tipo]} · {new Date(demanda.abertaEm).toLocaleDateString("pt-BR")}
          </p>
          {demanda.observacoes && <p className="mt-3 text-base text-[var(--p-suave)]">{demanda.observacoes}</p>}
          {demanda.status === "ENCERRADA" && demanda.resolucao && (
            <div className="mt-4 rounded-xl bg-[var(--p-fundo)] px-4 py-3 text-base text-[var(--p-suave)]">
              <p className="text-xs font-semibold text-[var(--p-suave)] uppercase tracking-wide mb-1">Retorno</p>
              {demanda.resolucao}
            </div>
          )}
        </div>

        {demanda.andamentos && demanda.andamentos.length > 0 && (
          <div className="space-y-3">
            {demanda.andamentos.map((a) => (
              <div key={a.id} className="rounded-2xl border border-[var(--p-borda)] bg-[var(--p-cartao)] p-4 text-base">
                <p className="text-[var(--p-suave)]">{a.texto}</p>
                {a.anexos.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {a.anexos.map((anexo) => (
                      <a
                        key={anexo.id}
                        href={anexo.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-medium text-[var(--p-suave)] underline hover:text-[var(--p-texto)]"
                      >
                        {anexo.nome}
                      </a>
                    ))}
                  </div>
                )}
                <p className="mt-2 text-xs text-[var(--p-suave)]">{new Date(a.criadoEm).toLocaleString("pt-BR")}</p>
              </div>
            ))}
          </div>
        )}

        {demanda.status === "ABERTA" && (
          <form onSubmit={handleSubmit} className="rounded-[1.5rem] border border-[var(--p-borda)] bg-[var(--p-cartao)] p-6 shadow-sm space-y-3">
            {error && <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-base text-red-700">{error}</div>}
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              rows={3}
              disabled={sending}
              placeholder="Escreva uma mensagem"
              className="w-full rounded-xl border border-[var(--p-borda)] px-3 py-2.5 text-base outline-none focus:border-[var(--p-destaque)] disabled:opacity-50"
            />
            <input
              type="file"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              disabled={sending}
              className="w-full text-xs text-[var(--p-suave)]"
            />
            <button
              type="submit"
              disabled={sending || (!texto.trim() && !file)}
              className="w-full rounded-full bg-[var(--p-destaque)] py-2.5 text-base font-semibold text-[var(--p-destaque-texto)] transition hover:opacity-90 disabled:opacity-60"
            >
              {sending ? "Enviando..." : "Enviar"}
            </button>
          </form>
        )}
    </PortalShell>
  );
}
