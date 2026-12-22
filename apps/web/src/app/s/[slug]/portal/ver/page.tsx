"use client";

import { startTransition, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { getPortalToken, iniciarVisualizacao } from "@/lib/portal-familia.service";

/**
 * Entrada e saída do modo "só ver", aberto pelo botão do CRM. O acesso chega depois do `#`
 * (que o navegador não manda ao servidor) e sai do endereço assim que é lido.
 */
export default function PortalVerPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const [encerrada, setEncerrada] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get("acesso");
    if (token) {
      iniciarVisualizacao(slug, token);
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (getPortalToken(slug)) startTransition(() => router.replace(`/s/${slug}/portal`));
    // O armazenamento da aba só pode ser lido depois de montar
    // eslint-disable-next-line react-hooks/set-state-in-effect
    else setEncerrada(true);
  }, [slug, router]);

  return (
    <main className="flex min-h-screen items-center justify-center px-6 text-center text-lg" style={{ background: "#FAF6EF", color: "#1E2A32" }}>
      {encerrada ? "Visualização encerrada. Pode fechar esta aba e voltar ao CRM." : "Abrindo o portal..."}
    </main>
  );
}
