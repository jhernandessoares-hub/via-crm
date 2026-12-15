// Lógica pura das reações dos grupos, sem Baileys/Prisma, para poder ser testada
// isolada (mesmo motivo do auth-state-prune.util.ts).

export type ReacaoSalva = { emoji: string; nome: string | null; em: string };
export type MapaReacoes = Record<string, ReacaoSalva>;

/** Tira o sufixo de aparelho do JID ("5511...:12@s.whatsapp.net" → "5511...@s.whatsapp.net"). */
export function jidSemAparelho(jid: string | null | undefined): string | null {
  if (!jid || !jid.includes('@')) return null;
  const [user, dominio] = jid.split('@');
  const limpo = user.split(':')[0];
  return limpo ? `${limpo}@${dominio}` : null;
}

/**
 * Autor da reação a partir da `key` que vem no histórico. `null` quando o WhatsApp
 * não diz quem foi (nunca usar o JID do grupo como se fosse uma pessoa).
 */
export function autorDaReacao(key: any): string | null {
  if (key?.fromMe) return 'eu';
  const jid = jidSemAparelho(key?.participantAlt) ?? jidSemAparelho(key?.participant);
  return jid && !jid.endsWith('@g.us') ? jid : null;
}

/**
 * Junta as reações do histórico às já gravadas. Uma por pessoa; entre duas da mesma
 * pessoa fica a mais recente. Não apaga nada. `mudou` = há algo a gravar.
 */
export function juntarReacoes(
  atuais: MapaReacoes | null | undefined,
  novas: Array<{ autor: string; emoji: string; em: Date }>,
): { mapa: MapaReacoes; mudou: boolean } {
  const mapa: MapaReacoes = { ...(atuais ?? {}) };
  let mudou = false;
  for (const n of novas) {
    if (!n.emoji) continue;
    const atual = mapa[n.autor];
    if (atual && new Date(atual.em).getTime() >= n.em.getTime()) continue;
    if (atual && atual.emoji === n.emoji) continue;
    mapa[n.autor] = { emoji: n.emoji, nome: n.autor === 'eu' ? 'Você' : (atual?.nome ?? null), em: n.em.toISOString() };
    mudou = true;
  }
  return { mapa, mudou };
}
