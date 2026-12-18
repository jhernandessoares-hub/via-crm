"use client";

import { FormEvent, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { DEMANDA_TIPO_LABEL, DemandaTipo, portalCriarDemanda } from "@/lib/portal-familia.service";
import { PortalShell } from "../_components/PortalShell";

const TIPOS = Object.keys(DEMANDA_TIPO_LABEL) as DemandaTipo[];

export default function PortalFamiliaNovaDemandaPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug as string;
  const router = useRouter();

  const [tipo, setTipo] = useState<DemandaTipo>("DUVIDA");
  const [tituloPersonalizado, setTituloPersonalizado] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const demanda = await portalCriarDemanda(slug, {
        tipo,
        tituloPersonalizado: tipo === "OUTRO" ? tituloPersonalizado : undefined,
        observacoes: observacoes || undefined,
      });
      router.replace(`/s/${slug}/portal/demandas/${demanda.id}`);
    } catch (err: any) {
      setError(err.message ?? "Não foi possível registrar sua solicitação.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <PortalShell slug={slug} titulo="Nova solicitação" voltar={{ href: `/s/${slug}/portal/solicitacoes`, rotulo: "Minhas solicitações" }}>

        <form onSubmit={handleSubmit} className="rounded-[1.5rem] border border-[var(--p-borda)] bg-[var(--p-cartao)] p-6 shadow-sm space-y-4">
          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-base text-red-700">{error}</div>
          )}
          <div className="space-y-1.5">
            <label className="text-base font-medium text-[var(--p-suave)]">Tipo</label>
            <select
              value={tipo}
              onChange={(e) => setTipo(e.target.value as DemandaTipo)}
              disabled={loading}
              className="w-full rounded-xl border border-[var(--p-borda)] px-3 py-2.5 text-base outline-none focus:border-[var(--p-destaque)] disabled:opacity-50"
            >
              {TIPOS.map((t) => (
                <option key={t} value={t}>
                  {DEMANDA_TIPO_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          {tipo === "OUTRO" && (
            <div className="space-y-1.5">
              <label className="text-base font-medium text-[var(--p-suave)]">Título</label>
              <input
                value={tituloPersonalizado}
                onChange={(e) => setTituloPersonalizado(e.target.value)}
                required
                disabled={loading}
                className="w-full rounded-xl border border-[var(--p-borda)] px-3 py-2.5 text-base outline-none focus:border-[var(--p-destaque)] disabled:opacity-50"
                placeholder="Descreva em poucas palavras"
              />
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-base font-medium text-[var(--p-suave)]">Detalhes (opcional)</label>
            <textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              rows={4}
              disabled={loading}
              className="w-full rounded-xl border border-[var(--p-borda)] px-3 py-2.5 text-base outline-none focus:border-[var(--p-destaque)] disabled:opacity-50"
              placeholder="Conte com mais detalhes o que você precisa"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-full bg-[var(--p-destaque)] py-2.5 text-base font-semibold text-[var(--p-destaque-texto)] transition hover:opacity-90 disabled:opacity-60"
          >
            {loading ? "Enviando..." : "Enviar solicitação"}
          </button>
        </form>
    </PortalShell>
  );
}
