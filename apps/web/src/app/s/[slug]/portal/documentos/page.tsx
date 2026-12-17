"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { PortalDocumentos, portalAbrirArquivo, portalMeusDocumentos } from "@/lib/portal-familia.service";
import { Aviso, PortalShell, botaoCheio, cartao, dataBr } from "../_components/PortalShell";
import { CodigoWhatsapp } from "../_components/CodigoWhatsapp";

export default function PortalDocumentosPage() {
  const { slug } = useParams<{ slug: string }>();
  const [dados, setDados] = useState<PortalDocumentos | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState<string | null>(null);

  const carregar = useCallback(() => {
    portalMeusDocumentos(slug)
      .then(setDados)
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

  return (
    <PortalShell slug={slug} titulo="Meus documentos">
      {erro && <Aviso>{erro}</Aviso>}
      {!dados && !erro && <p className="text-sm text-slate-500">Carregando...</p>}
      {dados?.documentos.length === 0 && (
        <div className={`${cartao} text-sm text-slate-600`}>
          Seu contrato ainda não está disponível aqui. Se você já assinou e precisa de uma cópia, procure a equipe de atendimento.
        </div>
      )}
      {dados?.documentos.map((d) => (
        <div key={d.id} className={`${cartao} space-y-3`}>
          <div>
            <p className="text-base font-semibold text-slate-950">{d.nome}</p>
            <p className="text-sm text-slate-500">Disponível desde {dataBr(d.criadoEm)}</p>
          </div>
          {dados.liberado && (
            <button onClick={() => abrir(d.id)} disabled={abrindo !== null} className={botaoCheio}>
              {abrindo === d.id ? "Abrindo..." : "Abrir contrato"}
            </button>
          )}
        </div>
      ))}
      {dados && !dados.liberado && dados.documentos.length > 0 && (
        <CodigoWhatsapp
          slug={slug}
          motivo="O contrato tem dados pessoais. Para abrir, enviamos um código ao WhatsApp do seu cadastro."
          onLiberado={carregar}
        />
      )}
    </PortalShell>
  );
}
