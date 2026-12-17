"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { PortalInformacoes, portalMinhasInformacoes } from "@/lib/portal-familia.service";
import { Aviso, PortalShell, cartao } from "../_components/PortalShell";
import { CodigoWhatsapp } from "../_components/CodigoWhatsapp";

const VINCULO: Record<string, string> = { CONJUGE: "Cônjuge", SOCIO: "Sócio(a)", FIADOR: "Fiador(a)" };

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

function Dados({ itens }: { itens: [string, string][] }) {
  return (
    <dl className="mt-3 grid gap-3 sm:grid-cols-2">
      {itens.map(([rotulo, valor]) => (
        <div key={rotulo}>
          <dt className="text-sm text-slate-500">{rotulo}</dt>
          <dd className="text-base font-medium text-slate-950">{valor}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function PortalInformacoesPage() {
  const { slug } = useParams<{ slug: string }>();
  const [info, setInfo] = useState<PortalInformacoes | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(() => {
    portalMinhasInformacoes(slug)
      .then(setInfo)
      .catch((e: Error) => setErro(e.message));
  }, [slug]);
  useEffect(carregar, [carregar]);

  return (
    <PortalShell slug={slug} titulo="Minhas informações">
      {erro && <Aviso>{erro}</Aviso>}
      {!info && !erro && <p className="text-sm text-slate-500">Carregando...</p>}
      {info && (
        <>
          <section className={cartao}>
            <h2 className="text-base font-semibold text-slate-950">Titular</h2>
            <Dados
              itens={[
                ["Nome", info.nome],
                ["CPF", cpfBr(info.cpf)],
                ["Telefone", telefoneBr(info.telefone)],
              ]}
            />
          </section>
          <section className={cartao}>
            <h2 className="text-base font-semibold text-slate-950">Participantes do contrato</h2>
            {info.participantes.length === 0 && (
              <p className="mt-2 text-sm text-slate-600">Não há outros participantes no seu cadastro.</p>
            )}
            <div className="divide-y divide-slate-100">
              {info.participantes.map((p) => (
                <div key={p.id} className="py-4 last:pb-0">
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
          {!info.liberado && (
            <CodigoWhatsapp
              slug={slug}
              motivo="Para sua segurança, parte dos dados fica escondida. Enviamos um código ao seu WhatsApp para mostrar tudo."
              onLiberado={carregar}
            />
          )}
          <p className="text-sm text-slate-600">Encontrou algum dado errado? Abra uma solicitação na tela Início.</p>
        </>
      )}
    </PortalShell>
  );
}
