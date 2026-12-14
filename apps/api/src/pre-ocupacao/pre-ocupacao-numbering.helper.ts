import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '@prisma/client';

/**
 * Contadores sequenciais próprios do módulo Pré-Ocupação (TTS).
 *
 * - `getNextFamiliaNumber` numera `PreOcupacaoFamilia` via `TenantPreOcupacaoFamiliaCounter`.
 * - `getNextDemandaNumber` numera `PreOcupacaoOcorrencia` (protocolo da demanda) via
 *   `TenantPreOcupacaoDemandaCounter`.
 *
 * Ambos são contadores atômicos por tenant, independentes entre si e do
 * `TenantLeadCounter` já existente para o Lead de venda — ver
 * `leads/lead-numbering.helper.ts` para o padrão original.
 *
 * - `upsert` + `increment` é atômico no Postgres, então é seguro contra
 *   race conditions em criação concorrente.
 * - Pode ser chamado fora ou dentro de uma transação maior — basta passar
 *   o client `tx` no parâmetro `client`.
 *
 * Decisão (mesma regra do Lead — ver CLAUDE.md): números deletados NÃO são
 * reciclados — pulam. O contador só sobe, nunca desce.
 */
export async function getNextFamiliaNumber(
  client: PrismaService | Prisma.TransactionClient,
  tenantId: string,
): Promise<number> {
  const counter = await client.tenantPreOcupacaoFamiliaCounter.upsert({
    where: { tenantId },
    create: { tenantId, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });

  // Mesma autocorreção de getNextDemandaNumber (ver comentário lá): se o
  // contador ficou atrás da maior família existente, pula para depois dela.
  const { _max } = await client.preOcupacaoFamilia.aggregate({
    where: { tenantId },
    _max: { numero: true },
  });
  const maiorExistente = _max.numero ?? 0;
  if (counter.lastNumber <= maiorExistente) {
    const corrigido = await client.tenantPreOcupacaoFamiliaCounter.update({
      where: { tenantId },
      data: { lastNumber: maiorExistente + 1 },
      select: { lastNumber: true },
    });
    return corrigido.lastNumber;
  }
  return counter.lastNumber;
}

export async function getNextDemandaNumber(
  client: PrismaService | Prisma.TransactionClient,
  tenantId: string,
): Promise<number> {
  const counter = await client.tenantPreOcupacaoDemandaCounter.upsert({
    where: { tenantId },
    create: { tenantId, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });

  // Autocorreção: se o contador ficou para trás das demandas que já existem
  // (ex.: contador apagado/recriado, demandas inseridas por script ou import),
  // o número gerado colide com @@unique([tenantId, numero]) e a criação dá 500
  // para sempre — o rollback da transação desfaz o increment, então toda nova
  // tentativa cai no mesmo número. Aqui o contador pula para depois do maior
  // número existente. O upsert acima já travou a linha do contador, então
  // criações concorrentes esperam esta transação e não repetem o número.
  const { _max } = await client.preOcupacaoOcorrencia.aggregate({
    where: { tenantId },
    _max: { numero: true },
  });
  const maiorExistente = _max.numero ?? 0;
  if (counter.lastNumber <= maiorExistente) {
    const corrigido = await client.tenantPreOcupacaoDemandaCounter.update({
      where: { tenantId },
      data: { lastNumber: maiorExistente + 1 },
      select: { lastNumber: true },
    });
    return corrigido.lastNumber;
  }
  return counter.lastNumber;
}
