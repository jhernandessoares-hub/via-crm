import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Logger } from '../logger';
import { PrismaService } from '../prisma/prisma.service';
import { FamiliasService } from './familias.service';
import type { WhatsappUnofficialService } from '../whatsapp-unofficial/whatsapp-unofficial.service';
import { cruzarGruposComFamilias, PessoaFamilia } from './grupos-whatsapp.util';

/**
 * Grupos de WhatsApp das famílias (G1–G6 na SP9), lidos pelo WhatsApp Light
 * conectado. Somente leitura: mostra os membros e cruza com o cadastro.
 */
@Injectable()
export class GruposWhatsappService {
  private readonly logger = new Logger('PreOcupacaoGruposWhatsappService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly familias: FamiliasService,
  ) {}

  /** Mesmo motivo do `AtividadesService`: evita puxar o Baileys (ESM) no Jest. */
  private async getUnofficialService(): Promise<WhatsappUnofficialService> {
    const { WhatsappUnofficialService: Cls } = await import('../whatsapp-unofficial/whatsapp-unofficial.service.js');
    return this.moduleRef.get(Cls, { strict: false });
  }

  async visaoGeral(tenantId: string, sessionId?: string) {
    const sessoes = await this.prisma.whatsappUnofficialSession.findMany({
      where: { tenantId },
      select: { id: true, nome: true, status: true, phoneNumber: true },
      orderBy: { createdAt: 'asc' },
    });
    const conectadas = sessoes.filter((s) => s.status === 'CONNECTED');
    const sessao = sessionId ? conectadas.find((s) => s.id === sessionId) : conectadas[0];
    if (!sessao) {
      if (sessionId) throw new BadRequestException('Esse WhatsApp Light não está conectado.');
      return { sessoes, sessaoId: null, grupos: [], familiasSemGrupo: [], familiasEmVariosGrupos: [], totalFamilias: 0 };
    }

    const unofficial = await this.getUnofficialService();
    const gruposWa = await unofficial.listGroups(sessao.id);

    const familias = await this.prisma.preOcupacaoFamilia.findMany({
      where: { tenantId, status: { not: 'INATIVA' } },
      select: {
        id: true,
        numero: true,
        status: true,
        leadId: true,
        lead: {
          select: {
            numero: true,
            nome: true,
            nomeCorreto: true,
            telefone: true,
            participantes: { select: { nome: true, telefone: true, classificacao: true } },
          },
        },
      },
      orderBy: { numero: 'asc' },
    });

    const pessoas: PessoaFamilia[] = [];
    for (const f of familias) {
      const titular = f.lead.nomeCorreto ?? f.lead.nome;
      if (f.lead.telefone) pessoas.push({ familiaId: f.id, nomePessoa: titular, telefone: f.lead.telefone });
      for (const p of f.lead.participantes) {
        if (!p.telefone) continue;
        const rotulo = p.classificacao ? `${p.nome} (${p.classificacao.toLowerCase()})` : p.nome;
        pessoas.push({ familiaId: f.id, nomePessoa: rotulo, telefone: p.telefone });
      }
    }

    const { grupos, gruposPorFamilia } = cruzarGruposComFamilias(gruposWa, pessoas);
    const unidadePorLead = await this.familias.buscarUnidadesPorLead(tenantId, familias.map((f) => f.leadId));

    const resumoFamilia = (f: (typeof familias)[number]) => {
      const u = unidadePorLead.get(f.leadId);
      return {
        familiaId: f.id,
        numero: f.numero,
        leadId: f.leadId,
        leadNumero: f.lead.numero,
        nome: f.lead.nomeCorreto ?? f.lead.nome,
        telefone: f.lead.telefone,
        unidade: u ? `${u.empreendimento} · ${u.unidade}` : null,
      };
    };
    const familiaPorId = new Map(familias.map((f) => [f.id, f]));
    const nomeGrupo = new Map(grupos.map((g) => [g.id, g.nome]));

    const gruposSaida = grupos.map((g) => {
      const original = gruposWa.find((x) => x.id === g.id)!;
      const membros = g.membros.map((m) => {
        const f = m.familiaId ? familiaPorId.get(m.familiaId) : undefined;
        return {
          ...m,
          familia: f ? { ...resumoFamilia(f), pessoa: m.nomePessoa } : null,
        };
      });
      return {
        id: g.id,
        nome: g.nome,
        descricao: original.descricao,
        somenteAdminsFalam: original.somenteAdminsFalam,
        souAdmin: original.souAdmin,
        totalMembros: membros.length,
        familiasNoGrupo: new Set(membros.filter((m) => m.familia).map((m) => m.familia!.familiaId)).size,
        naoIdentificados: membros.filter((m) => !m.familia && !m.admin && !m.souEu).length,
        membros,
      };
    });

    this.logger.log(`Grupos lidos: tenant=${tenantId} sessao=${sessao.id} grupos=${gruposSaida.length}`);

    return {
      sessoes,
      sessaoId: sessao.id,
      totalFamilias: familias.length,
      grupos: gruposSaida,
      familiasSemGrupo: familias.filter((f) => !gruposPorFamilia.has(f.id)).map(resumoFamilia),
      familiasEmVariosGrupos: familias
        .filter((f) => (gruposPorFamilia.get(f.id)?.length ?? 0) > 1)
        .map((f) => ({ ...resumoFamilia(f), grupos: gruposPorFamilia.get(f.id)!.map((id) => nomeGrupo.get(id) ?? id) })),
    };
  }
}
