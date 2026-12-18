"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Building2, FileText } from "lucide-react";
import {
  PortalDocumentos,
  PortalInformacoes,
  portalAbrirArquivo,
  portalMeusDocumentos,
  portalMinhasInformacoes,
} from "@/lib/portal-familia.service";
import { Aviso, PortalShell, cartao } from "../_components/PortalShell";
import { CodigoWhatsapp } from "../_components/CodigoWhatsapp";

const VINCULO: Record<string, string> = { CONJUGE: "Cônjuge", SOCIO: "Sócio(a)", FIADOR: "Fiador(a)" };

const TIPO_DOCUMENTO: Record<string, string> = {
  EVIDENCIA_TRANSICAO: "Contrato",
  RG_CNH: "Documento de identidade (RG ou CNH)",
  CPF: "CPF",
  CERT_ESTADO_CIVIL: "Certidão de estado civil",
  COMP_RENDA: "Comprovante de renda",
  COMP_RESIDENCIA: "Comprovante de residência",
  CONTRATO_TRABALHO: "Carteira ou contrato de trabalho",
  DECL_IR: "Declaração de imposto de renda",
  OUTRO: "Outros documentos",
};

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
  const [abrindo, setAbrindo] = useState<string | null>(null);

  const carregar = useCallback(() => {
    portalMinhasInformacoes(slug)
      .then(setInfo)
      .catch((e: Error) => setErro(e.message));
    portalMeusDocumentos(slug)
      .then(setDocs)
      .catch((e: Error) => setErro(e.message));
  }, [slug]);
  useEffect(carregar, [carregar]);

  async function abrir(id: string) {
    setAbrindo(id);
    setErro(null);
    try {
      await portalAbrirArquivo(slug, `/pre-ocupacao-portal/documentos/${id}/arquivo`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível abrir o documento.");
      carregar(); // a liberação de 1 hora pode ter vencido
    } finally {
      setAbrindo(null);
    }
  }

  const liberado = !!info?.liberado;
  const titulo = (tipo: string) => TIPO_DOCUMENTO[tipo] ?? "Outros documentos";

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
              <div className="grid gap-x-8 lg:grid-cols-2">
                {info.participantes.map((p) => (
                  <div key={p.id} className="border-t border-[var(--p-borda)] pt-2 lg:border-t-0">
                    <Dados
                      itens={[
                        ["Nome", p.nome],
                        ["Vínculo", VINCULO[p.classificacao ?? ""] ?? "Participante"],
                        ["CPF", cpfBr(p.cpf)],
                        ["Telefone", telefoneBr(p.telefone)],
                      ]}
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {!liberado && (
            <CodigoWhatsapp
              slug={slug}
              motivo="Para sua segurança, o CPF, o telefone e os documentos completos só aparecem depois de confirmar um código enviado ao WhatsApp do seu cadastro."
              onLiberado={carregar}
            />
          )}

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold text-[var(--p-texto)]">Meus documentos</h2>
            {docs?.documentos.length === 0 && <div className={`${cartao} text-lg text-[var(--p-texto)]`}>Nenhum documento.</div>}
            <div className="grid gap-4 md:grid-cols-2">
              {docs?.documentos.map((d) => (
                <div key={d.id} className={`${cartao} flex items-center gap-4`}>
                  <FileText className="h-8 w-8 shrink-0 text-[var(--p-destaque-forte)]" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold leading-snug text-[var(--p-texto)]">{titulo(d.tipo)}</p>
                    <p className="truncate text-base text-[var(--p-suave)]">
                      {d.participanteNome ? `${d.participanteNome} · ` : ""}
                      {d.nome}
                    </p>
                  </div>
                  {liberado && (
                    <button
                      onClick={() => abrir(d.id)}
                      disabled={abrindo !== null}
                      className="shrink-0 rounded-full bg-[var(--p-destaque)] px-5 py-2.5 text-base font-semibold text-[var(--p-destaque-texto)] hover:opacity-90 disabled:opacity-50"
                    >
                      {abrindo === d.id ? "Abrindo..." : "Abrir"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          <p className="text-lg text-[var(--p-texto)]">
            Encontrou algum dado errado? Abra uma solicitação em <strong>Minhas solicitações</strong>.
          </p>
        </>
      )}
    </PortalShell>
  );
}
