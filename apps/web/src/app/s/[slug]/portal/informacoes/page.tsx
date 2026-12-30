"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Building2, Download, FileText } from "lucide-react";
import {
  PortalDocumentos,
  PortalInformacoes,
  portalAbrirArquivo,
  portalBaixarArquivo,
  portalMeusDocumentos,
  portalMinhasInformacoes,
} from "@/lib/portal-familia.service";
import { Aviso, PortalShell, cartao, dataBr } from "../_components/PortalShell";

/** Gravado como "Tipo — descrição"; em "Outros", a descrição é o próprio nome do documento. */
function nomeDocumento(nome: string) {
  const [tipo, ...resto] = nome.split(" — ");
  const descricao = resto.join(" — ");
  return tipo === "Outros" && descricao ? { titulo: descricao, descricao: "" } : { titulo: tipo, descricao };
}

function cpfBr(v: string | null) {
  if (!v) return "Não informado";
  const d = v.replace(/\D/g, "");
  return d.length === 11 && !v.includes("*") ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : v;
}

function telefoneBr(v: string | null) {
  if (!v) return "Não informado";
  if (v.includes("*")) return v;
  const d = v.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  return d.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
}

function Dados({ itens }: { itens: [string, string | null | undefined][] }) {
  return (
    <dl className="mt-4 grid gap-4 sm:grid-cols-2">
      {itens
        .filter(([, valor]) => valor)
        .map(([rotulo, valor]) => (
          <div key={rotulo}>
            <dt className="text-base text-[var(--p-suave)]">{rotulo}</dt>
            <dd className="text-lg font-semibold text-[var(--p-texto)]">{valor}</dd>
          </div>
        ))}
    </dl>
  );
}

export default function PortalDocumentosInformacoesPage() {
  const { slug } = useParams<{ slug: string }>();
  const [info, setInfo] = useState<PortalInformacoes | null>(null);
  const [docs, setDocs] = useState<PortalDocumentos | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null); // "abrir:id" ou "baixar:id"

  const carregar = useCallback(() => {
    portalMinhasInformacoes(slug)
      .then(setInfo)
      .catch((e: Error) => setErro(e.message));
    portalMeusDocumentos(slug)
      .then(setDocs)
      .catch((e: Error) => setErro(e.message));
  }, [slug]);
  useEffect(carregar, [carregar]);

  async function pegar(acao: "abrir" | "baixar", d: PortalDocumentos["documentos"][number]) {
    setOcupado(`${acao}:${d.id}`);
    setErro(null);
    const arquivo = `/pre-ocupacao-portal/documentos/${d.id}/arquivo`;
    const { titulo, descricao } = nomeDocumento(d.nome);
    try {
      if (acao === "abrir") await portalAbrirArquivo(slug, arquivo);
      else await portalBaixarArquivo(slug, `${arquivo}?baixar=1`, [titulo, descricao].filter(Boolean).join(" - ") + (d.extensao ? `.${d.extensao}` : ""));
    } catch (e) {
      setErro(e instanceof Error ? e.message : `Não foi possível ${acao} o documento.`);
    } finally {
      setOcupado(null);
    }
  }

  return (
    <PortalShell slug={slug} titulo="Meus documentos e informações">
      {erro && <Aviso>{erro}</Aviso>}
      {!info && !erro && <p className="text-lg text-[var(--p-suave)]">Carregando...</p>}
      {info && (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <section className={cartao}>
              <h2 className="flex items-center gap-2 text-2xl font-semibold text-[var(--p-texto)]">
                <Building2 className="h-6 w-6" aria-hidden />
                Minha unidade
              </h2>
              {info.unidades.length === 0 && (
                <p className="mt-3 text-lg text-[var(--p-texto)]">Sua unidade ainda não está registrada aqui.</p>
              )}
              {info.unidades.map((u) => (
                <Dados
                  key={`${u.torre}-${u.unidade}`}
                  itens={[
                    ["Empreendimento", u.empreendimento],
                    ["Bloco / torre", u.torre],
                    ["Apartamento", u.unidade],
                    ["Andar", u.andar != null ? (u.andar === 0 ? "Térreo" : `${u.andar}º andar`) : null],
                    ["Quartos", u.quartos != null ? String(u.quartos) : null],
                    ["Área", u.areaM2 ? `${u.areaM2.toLocaleString("pt-BR")} m²` : null],
                    ["Adaptada (PNE)", u.pne ? "Sim" : null],
                    ["Endereço", u.endereco],
                  ]}
                />
              ))}
            </section>

            <section className={cartao}>
              <h2 className="text-2xl font-semibold text-[var(--p-texto)]">Titular</h2>
              <Dados
                itens={[
                  ["Nome", info.nome],
                  ["CPF", cpfBr(info.cpf)],
                  ["Telefone", telefoneBr(info.telefone)],
                ]}
              />
            </section>
          </div>

          {info.participantes.length > 0 && (
            <section className={cartao}>
              <h2 className="text-2xl font-semibold text-[var(--p-texto)]">Participantes do contrato</h2>
              <ul className="mt-4 divide-y divide-[var(--p-borda)]">
                {info.participantes.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline gap-x-6 gap-y-1 py-3 text-lg text-[var(--p-texto)] xl:grid xl:grid-cols-[minmax(0,1fr)_12.5rem_15rem]">
                    <span className="w-full font-semibold xl:w-auto">{p.nome}</span>
                    <span className="whitespace-nowrap"><span className="text-base text-[var(--p-suave)]">CPF</span> {cpfBr(p.cpf)}</span>
                    {p.telefone && (
                      <span className="whitespace-nowrap"><span className="text-base text-[var(--p-suave)]">Telefone</span> {telefoneBr(p.telefone)}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold text-[var(--p-texto)]">Meus documentos</h2>
            {docs?.documentos.length === 0 && <div className={`${cartao} text-lg text-[var(--p-texto)]`}>Nenhum documento.</div>}
            <div className="grid gap-4 md:grid-cols-2">
              {docs?.documentos.map((d) => (
                <div key={d.id} className={`${cartao} flex flex-col justify-between gap-4`}>
                  <div className="flex items-center gap-4">
                    <FileText className="h-8 w-8 shrink-0 text-[var(--p-destaque-forte)]" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="text-lg font-semibold leading-snug text-[var(--p-texto)]">{nomeDocumento(d.nome).titulo}</p>
                      <p className="text-base text-[var(--p-suave)]">{nomeDocumento(d.nome).descricao || dataBr(d.criadoEm)}</p>
                    </div>
                  </div>
                  <div className="flex gap-3">
                    <button
                      onClick={() => pegar("abrir", d)}
                      disabled={ocupado !== null}
                      className="flex-1 rounded-full border-2 border-transparent bg-[var(--p-destaque)] px-4 py-2.5 text-base font-semibold text-[var(--p-destaque-texto)] hover:opacity-90 disabled:opacity-50"
                    >
                      {ocupado === `abrir:${d.id}` ? "Abrindo..." : "Abrir"}
                    </button>
                    <button
                      onClick={() => pegar("baixar", d)}
                      disabled={ocupado !== null}
                      className="flex flex-1 items-center justify-center gap-2 rounded-full border-2 border-[var(--p-destaque-forte)] px-4 py-2.5 text-base font-semibold text-[var(--p-destaque-forte)] hover:bg-[var(--p-realce)] disabled:opacity-50"
                    >
                      <Download className="h-5 w-5 shrink-0" aria-hidden />
                      {ocupado === `baixar:${d.id}` ? "Baixando..." : "Baixar"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {!!docs?.documentos.length && (
              <p className="text-base text-[var(--p-suave)]">Se o celular não for seu, prefira Abrir: o arquivo baixado fica guardado no aparelho.</p>
            )}
          </section>

          <p className="text-lg text-[var(--p-texto)]">
            Encontrou algum dado errado? Fale com a nossa equipe pelo WhatsApp.
          </p>
        </>
      )}
    </PortalShell>
  );
}
