import { redirect } from "next/navigation";

/** Endereço antigo: presenças e minicursos agora ficam na mesma lista. */
export default async function PortalPresencasPage({ params }: { params: Promise<{ slug: string }> }) {
  redirect(`/s/${(await params).slug}/portal/minicursos`);
}
