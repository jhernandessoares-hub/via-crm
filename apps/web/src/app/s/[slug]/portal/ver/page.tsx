"use client";

import { startTransition, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { iniciarVisualizacao } from "@/lib/portal-familia.service";

/**
 * Entrada do modo "só ver", aberto pelo botão do CRM. O acesso chega depois do `#` (que o
 * navegador não manda ao servidor) e sai do endereço assim que é lido. O encerramento fica no
 * PortalShell: voltar para cá poderia reler o endereço antigo e reabrir a visualização.
 */
export default function PortalVerPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get("acesso");
    if (token) {
      iniciarVisualizacao(slug, token);
      window.history.replaceState(null, "", window.location.pathname);
    }
    startTransition(() => router.replace(`/s/${slug}/portal`));
  }, [slug, router]);

  return (
    <main className="flex min-h-screen items-center justify-center px-6 text-center text-lg" style={{ background: "#FAF6EF", color: "#1E2A32" }}>
      Abrindo o portal...
    </main>
  );
}
