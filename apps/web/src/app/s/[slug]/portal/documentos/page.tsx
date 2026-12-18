"use client";

import { startTransition, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

/** Documentos agora ficam junto das informações; o endereço antigo continua funcionando. */
export default function PortalDocumentosPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  useEffect(() => {
    startTransition(() => router.replace(`/s/${slug}/portal/informacoes`));
  }, [slug, router]);
  return null;
}
