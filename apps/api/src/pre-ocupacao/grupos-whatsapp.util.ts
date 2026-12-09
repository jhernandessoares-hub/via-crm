/**
 * Cruzamento dos membros dos grupos de WhatsApp com as famílias da Pré-Ocupação.
 * Puro (sem Prisma/Baileys) para ser testável.
 */

/**
 * Chave de comparação de telefone: DDD + últimos 8 dígitos. Ignora o 55 e o 9 extra
 * do celular — o WhatsApp de números antigos às vezes vem sem o 9, e o cadastro com.
 */
export function chaveTelefone(telefone: string | null | undefined): string | null {
  let d = String(telefone ?? '').replace(/\D/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length === 10 || d.length === 11) return d.slice(0, 2) + d.slice(-8);
  return null;
}

export interface PessoaFamilia {
  familiaId: string;
  /** Titular do lead ou nome do participante (cônjuge etc.). */
  nomePessoa: string;
  telefone: string;
}

export interface MembroGrupo {
  jid: string;
  telefone: string | null;
  nomeWhatsapp: string | null;
  admin: boolean;
  souEu: boolean;
}

export interface GrupoEntrada {
  id: string;
  nome: string;
  membros: MembroGrupo[];
}

export interface MembroCruzado extends MembroGrupo {
  familiaId: string | null;
  nomePessoa: string | null;
}

export interface ResultadoCruzamento {
  grupos: Array<{ id: string; nome: string; membros: MembroCruzado[] }>;
  /** familiaId → ids dos grupos em que alguém da família está. */
  gruposPorFamilia: Map<string, string[]>;
}

export function cruzarGruposComFamilias(grupos: GrupoEntrada[], pessoas: PessoaFamilia[]): ResultadoCruzamento {
  const porChave = new Map<string, PessoaFamilia>();
  for (const p of pessoas) {
    const k = chaveTelefone(p.telefone);
    if (k && !porChave.has(k)) porChave.set(k, p);
  }

  const gruposPorFamilia = new Map<string, string[]>();
  const saida = grupos.map((g) => {
    const membros: MembroCruzado[] = g.membros.map((m) => {
      const k = chaveTelefone(m.telefone);
      const pessoa = k ? porChave.get(k) : undefined;
      if (pessoa) {
        const lista = gruposPorFamilia.get(pessoa.familiaId) ?? [];
        if (!lista.includes(g.id)) lista.push(g.id);
        gruposPorFamilia.set(pessoa.familiaId, lista);
      }
      return { ...m, familiaId: pessoa?.familiaId ?? null, nomePessoa: pessoa?.nomePessoa ?? null };
    });
    return { id: g.id, nome: g.nome, membros };
  });

  return { grupos: saida, gruposPorFamilia };
}
