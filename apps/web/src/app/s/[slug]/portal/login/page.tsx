"use client";

import Image from "next/image";
import { FormEvent, startTransition, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { portalPedirCodigo } from "@/lib/portal-familia.service";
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
  const [pedidoId, setPedidoId] = useState<string | null>(null);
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
      setPedidoId((await portalPedirCodigo(slug, cpf)).pedidoId);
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

        {pedidoId ? (
          <div className={`${cartao} space-y-4`}>
            <p className="text-base">
              Se este CPF estiver no cadastro, o código chega em instantes no <strong>WhatsApp cadastrado</strong>. Ele vale por 10 minutos.
            </p>
            <p className="text-base text-[var(--p-suave)]">
              Cônjuge sem telefone no cadastro: o código vai para o WhatsApp do titular.
            </p>
            <ConfirmarCodigo
              slug={slug}
              pedidoId={pedidoId}
              pedirOutro={() => portalPedirCodigo(slug, cpf)}
              onConfirmado={() => startTransition(() => router.replace(`/s/${slug}/portal`))}
            />
            <button type="button" onClick={() => setPedidoId(null)} className="min-h-11 w-full text-base font-semibold underline">
              Corrigir o CPF
            </button>
          </div>
        ) : (
          <form onSubmit={pedir} className={`${cartao} space-y-4`}>
            {erro && <Aviso>{erro}</Aviso>}
            <label className="block text-base font-semibold">
              Seu CPF (titular ou cônjuge)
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
          O código não chegou ou você trocou de número? Procure a equipe de atendimento.
        </p>
      </main>
    </div>
  );
}
