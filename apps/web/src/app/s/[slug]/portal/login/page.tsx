"use client";

import Image from "next/image";
import { FormEvent, startTransition, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { PortalPedido, portalPedirCodigo } from "@/lib/portal-familia.service";
import { useAcessibilidade } from "../_components/Acessibilidade";
import { ConfirmarCodigo } from "../_components/ConfirmarCodigo";
import { Aviso, botaoCheio, cartao } from "../_components/PortalShell";

const LOGO_URL =
  "https://res.cloudinary.com/divurdnpz/image/upload/e_trim/v1783042264/via-crm/sites/sp9/yvzu4cu5xuswjbgayc35.jpg";

function mascararCpf(v: string) {
  return v
    .replace(/\D/g, "")
    .slice(0, 11)
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/(\d{3})(\d{1,2})$/, (m, a, b, i) => (i >= 8 ? `${a}-${b}` : m));
}

export default function PortalFamiliaLoginPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const { barra, tema, classe, estilos } = useAcessibilidade();

  const [cpf, setCpf] = useState("");
  const [pedido, setPedido] = useState<PortalPedido | null>(null);
  const [tempoAcabou, setTempoAcabou] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    // O endereço só pode ser lido depois de montar (não existe no servidor)
    setTempoAcabou(new URLSearchParams(window.location.search).has("tempo"));
  }, []);

  async function pedir(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setOcupado(true);
    try {
      setPedido(await portalPedirCodigo(slug, cpf));
      setTempoAcabou(false);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Não foi possível pedir o código. Tente novamente.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div style={tema} className={`${classe} min-h-screen bg-[var(--p-fundo)] px-4 py-5 text-[var(--p-texto)]`}>
      {estilos}
      {barra}
      <main className="mx-auto mt-8 w-full max-w-md space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold">Portal da Família</h1>
            <p className="mt-1 text-base text-[var(--p-suave)]">SIM José Bonifácio</p>
          </div>
          <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-lg bg-white">
            <Image src={LOGO_URL} alt="" fill unoptimized className="object-contain" />
          </div>
        </div>

        {tempoAcabou && (
          <p role="status" className="rounded-xl border-2 border-[var(--p-borda)] bg-[var(--p-realce)] px-4 py-3 text-base">
            Seu tempo de acesso acabou. Entre de novo para continuar.
          </p>
        )}

        {pedido ? (
          <div className={`${cartao} space-y-4`}>
            <div role="status" className="space-y-2">
              <p className="text-xl font-bold">Olá, {pedido.nome}!</p>
              <p className="text-base">
                {pedido.demorou ? "O WhatsApp está demorando. O código vai para" : "Enviamos o código para o WhatsApp"}{" "}
                <strong className="whitespace-nowrap">{pedido.telefone}</strong>.{" "}
                {pedido.demorou ? "Se não chegar em 1 minuto, peça outro." : "Ele vale por 10 minutos."}
              </p>
            </div>
            <ConfirmarCodigo
              slug={slug}
              pedidoId={pedido.pedidoId}
              pedirOutro={() => portalPedirCodigo(slug, cpf)}
              onConfirmado={() => startTransition(() => router.replace(`/s/${slug}/portal`))}
            />
            <button type="button" onClick={() => setPedido(null)} className="min-h-11 w-full text-base font-semibold underline">
              Não sou eu, corrigir o CPF
            </button>
            <p className="border-t border-[var(--p-borda)] pt-4 text-base text-[var(--p-suave)]">
              <strong>Este número não é seu?</strong> Peça o código para a pessoa da família que usa este WhatsApp. Se ninguém da família usa este número, fale com a equipe de atendimento.
            </p>
          </div>
        ) : (
          <form onSubmit={pedir} className={`${cartao} space-y-4`}>
            {erro && <Aviso>{erro}</Aviso>}
            <label className="block text-base font-semibold">
              Seu CPF
              <input
                value={cpf}
                onChange={(e) => setCpf(mascararCpf(e.target.value))}
                required
                inputMode="numeric"
                placeholder="000.000.000-00"
                className="mt-2 w-full rounded-xl border-2 border-[var(--p-borda)] bg-[var(--p-cartao)] px-4 py-3 text-xl outline-none focus:border-[var(--p-destaque)]"
              />
            </label>
            <button type="submit" disabled={ocupado || cpf.length !== 14} className={botaoCheio}>
              {ocupado ? "Enviando..." : "Receber código no WhatsApp"}
            </button>
          </form>
        )}

        <p className="text-base text-[var(--p-suave)]">
          O código não chegou ou o número mudou? Fale com a equipe de atendimento.
        </p>
      </main>
    </div>
  );
}
