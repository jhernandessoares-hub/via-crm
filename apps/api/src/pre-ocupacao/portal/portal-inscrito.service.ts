import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomInt } from 'crypto';
import { Logger } from '../../logger';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { LeadDocumentsService } from '../../lead-documents/lead-documents.service';
import type { LeadsService } from '../../leads/leads.service';
import { hashConviteToken } from '../pre-ocupacao-convite-token.util';
import { PRE_OCUPACAO_CATEGORIA_LABEL, situacaoPresenca } from '../pre-ocupacao-status.util';
import type { FamiliaPortalRequestContext } from './familia-auth.guard';

const MINUTO = 60_000;
const CODIGO_VALIDADE_MS = 10 * MINUTO;
const CODIGO_INTERVALO_MS = MINUTO;
const CODIGO_MAX_TENTATIVAS = 5;
const CODIGO_MAX_ENVIOS_DIA = 8;
const LIBERADO_MS = 60 * MINUTO;

/**
 * Nomes gravados pela equipe ao subir o contrato (ver EvidenceUploadModal no web).
 * Das evidências de etapa, só o contrato vai ao portal: as demais são registro interno.
 */
export const DOCUMENTOS_DO_PORTAL = ['Contrato de financiamento registrado', 'Contrato de financiamento assinado'];

const digitos = (v: string | null | undefined) => (v || '').replace(/\D/g, '');

export function ocultarCpf(cpf: string | null): string | null {
  const d = digitos(cpf);
  return d.length === 11 ? `***.***.${d.slice(6, 9)}-${d.slice(9)}` : d ? '***' : null;
}

export function ocultarTelefone(telefone: string | null): string | null {
  const d = digitos(telefone);
  return d ? `*****-${d.slice(-4)}` : null;
}

/**
 * Cadastro e contrato da família no portal. O login (CPF + final do telefone) é fraco
 * para esses dados, então eles só aparecem completos após confirmar um código
 * enviado ao WhatsApp cadastrado. A liberação vale só para a sessão que confirmou.
 */
@Injectable()
export class PortalInscritoService {
  private readonly logger = new Logger('PortalInscritoService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly documentos: LeadDocumentsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Import tardio pelo mesmo motivo de `AtividadesService.getLeadsService` (Baileys é ESM). */
  private async getLeadsService(): Promise<LeadsService> {
    const { LeadsService: Cls } = await import('../../leads/leads.service.js');
    return this.moduleRef.get(Cls, { strict: false });
  }

  /**
   * Todas as reuniões do calendário, para toda família logada, com a situação dela em
   * cada uma e o minicurso de reposição quando estiver publicado.
   */
  async reunioes(f: FamiliaPortalRequestContext) {
    const atividades = await this.prisma.preOcupacaoAtividade.findMany({
      where: { tenantId: f.tenantId },
      orderBy: { dataAgendada: 'desc' },
      select: {
        id: true,
        titulo: true,
        categoria: true,
        dataAgendada: true,
        local: true,
        participantes: { where: { familiaId: f.familiaId }, select: { status: true, reposicaoEm: true } },
        minicurso: {
          select: {
            id: true,
            status: true,
            progressos: { where: { familiaId: f.familiaId }, select: { concluidoEm: true } },
          },
        },
      },
    });
    const agora = new Date();
    return atividades.map((a) => {
      const p = a.participantes[0];
      const m = a.minicurso?.status === 'PUBLICADO' ? a.minicurso : null;
      return {
        id: a.id,
        titulo: a.titulo || PRE_OCUPACAO_CATEGORIA_LABEL[a.categoria] || 'Reunião',
        tema: PRE_OCUPACAO_CATEGORIA_LABEL[a.categoria] || null,
        data: a.dataAgendada,
        local: a.local,
        situacao: a.dataAgendada > agora ? 'AGENDADA' : p ? situacaoPresenca(p) : 'SEM_LANCAMENTO',
        minicurso: m ? { id: m.id, concluidoEm: m.progressos[0]?.concluidoEm ?? null } : null,
      };
    });
  }

  async minhasInformacoes(f: FamiliaPortalRequestContext) {
    const [liberado, lead] = await Promise.all([
      this.estaLiberado(f.jti),
      this.prisma.lead.findFirst({
        where: { id: f.leadId, tenantId: f.tenantId, deletedAt: null },
        select: {
          nome: true,
          nomeCorreto: true,
          cpf: true,
          telefone: true,
          participantes: {
            select: { id: true, nome: true, classificacao: true, cpf: true, telefone: true },
            orderBy: { sortOrder: 'asc' },
          },
          developmentUnits: {
            where: { ativo: true },
            select: {
              nome: true,
              andar: true,
              quartos: true,
              areaM2: true,
              pne: true,
              tower: { select: { nome: true } },
              development: { select: { nome: true, endereco: true } },
            },
          },
        },
      }),
    ]);
    if (!lead) throw new NotFoundException('Cadastro não encontrado.');
    const cpf = (v: string | null) => (liberado ? v : ocultarCpf(v));
    const telefone = (v: string | null) => (liberado ? v : ocultarTelefone(v));
    return {
      liberado,
      nome: lead.nomeCorreto || lead.nome,
      cpf: cpf(lead.cpf),
      telefone: telefone(lead.telefone),
      unidades: lead.developmentUnits.map((u) => ({
        empreendimento: u.development.nome,
        endereco: u.development.endereco,
        torre: u.tower.nome,
        unidade: u.nome,
        andar: u.andar,
        quartos: u.quartos,
        areaM2: u.areaM2,
        pne: u.pne,
      })),
      participantes: lead.participantes.map((p) => ({
        id: p.id,
        nome: p.nome,
        classificacao: p.classificacao,
        cpf: cpf(p.cpf),
        telefone: telefone(p.telefone),
      })),
    };
  }

  async meusDocumentos(f: FamiliaPortalRequestContext) {
    const [liberado, documentos] = await Promise.all([
      this.estaLiberado(f.jti),
      this.prisma.leadDocument.findMany({
        where: this.filtroDocumentos(f),
        select: { id: true, nome: true, tipo: true, participanteNome: true, criadoEm: true },
        orderBy: [{ tipo: 'asc' }, { criadoEm: 'desc' }],
      }),
    ]);
    return { liberado, documentos };
  }

  async abrirDocumento(f: FamiliaPortalRequestContext, id: string, ipAddress?: string) {
    if (!(await this.estaLiberado(f.jti))) {
      throw new ForbiddenException('Confirme o código enviado no seu WhatsApp para abrir o documento.');
    }
    const doc = await this.prisma.leadDocument.findFirst({
      where: { ...this.filtroDocumentos(f), id },
      select: { id: true },
    });
    if (!doc) throw new NotFoundException('Documento não encontrado.');
    const arquivo = await this.documentos.viewDocument(f.tenantId, f.leadId, doc.id);
    await this.registrar(f, 'PORTAL_FAMILIA_DOCUMENTO_ABERTO', { documentoId: doc.id }, ipAddress);
    return arquivo;
  }

  async enviarCodigo(f: FamiliaPortalRequestContext, ipAddress?: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id: f.leadId, tenantId: f.tenantId, deletedAt: null },
      select: { telefone: true },
    });
    if (!lead?.telefone) throw new BadRequestException('Seu cadastro está sem telefone. Procure a equipe de atendimento.');

    const agora = new Date();
    // Conta por família, não por sessão: sair e entrar de novo não zera o limite
    const recentes = await this.prisma.preOcupacaoFamiliaSession.findMany({
      where: { familiaId: f.familiaId, codigoEnviadoEm: { gte: new Date(agora.getTime() - 24 * 60 * MINUTO) } },
      select: { codigoEnviadoEm: true, codigoEnvios: true },
    });
    if (recentes.some((s) => agora.getTime() - s.codigoEnviadoEm!.getTime() < CODIGO_INTERVALO_MS)) {
      throw new BadRequestException('Acabamos de enviar um código. Aguarde 1 minuto para pedir outro.');
    }
    if (recentes.reduce((n, s) => n + s.codigoEnvios, 0) >= CODIGO_MAX_ENVIOS_DIA) {
      throw new BadRequestException('Muitos códigos pedidos hoje. Tente amanhã ou procure a equipe de atendimento.');
    }

    const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.preOcupacaoFamiliaSession.update({
      where: { jti: f.jti },
      data: {
        codigoHash: hashConviteToken(`${f.jti}:${codigo}`),
        codigoExpiraEm: new Date(agora.getTime() + CODIGO_VALIDADE_MS),
        codigoEnviadoEm: agora,
        codigoEnvios: { increment: 1 },
        codigoTentativas: 0,
      },
    });
    try {
      const leads = await this.getLeadsService();
      await leads.sendWhatsappMessage({ tenantId: f.tenantId, nome: 'Portal da Família' }, f.leadId, {
        message:
          `Seu código para abrir o contrato e os dados no Portal da Família é ${codigo}. ` +
          'Ele vale por 10 minutos. Não passe este código para ninguém. Se não foi você que pediu, avise a equipe.',
        abrirConversa: false,
      });
    } catch (e: any) {
      this.logger.error(`Falha ao enviar código do portal: familia=${f.familiaId} erro=${e?.message}`);
      throw new BadRequestException('Não conseguimos enviar o código agora. Tente mais tarde ou procure a equipe de atendimento.');
    }
    await this.registrar(f, 'PORTAL_FAMILIA_CODIGO_ENVIADO', {}, ipAddress);
    return { telefone: ocultarTelefone(lead.telefone) };
  }

  async confirmarCodigo(f: FamiliaPortalRequestContext, codigoIn: unknown, ipAddress?: string) {
    const codigo = digitos(typeof codigoIn === 'string' ? codigoIn : '');
    if (codigo.length !== 6) throw new BadRequestException('Digite os 6 números do código.');
    const agora = new Date();
    // Gasta a tentativa antes de comparar, numa única operação: pedidos simultâneos não furam o limite
    const { count } = await this.prisma.preOcupacaoFamiliaSession.updateMany({
      where: {
        jti: f.jti,
        codigoHash: { not: null },
        codigoExpiraEm: { gt: agora },
        codigoTentativas: { lt: CODIGO_MAX_TENTATIVAS },
      },
      data: { codigoTentativas: { increment: 1 } },
    });
    if (count === 0) throw new BadRequestException('Este código venceu. Peça um novo.');

    const liberadoAte = new Date(agora.getTime() + LIBERADO_MS);
    const ok = await this.prisma.preOcupacaoFamiliaSession.updateMany({
      where: { jti: f.jti, codigoHash: hashConviteToken(`${f.jti}:${codigo}`) },
      data: { liberadoAte, codigoHash: null, codigoExpiraEm: null },
    });
    if (ok.count === 0) {
      await this.registrar(f, 'PORTAL_FAMILIA_CODIGO_RECUSADO', {}, ipAddress);
      throw new BadRequestException('Código incorreto. Confira a mensagem no seu WhatsApp.');
    }
    await this.registrar(f, 'PORTAL_FAMILIA_CODIGO_CONFIRMADO', {}, ipAddress);
    return { liberadoAte };
  }

  private async estaLiberado(jti: string): Promise<boolean> {
    const s = await this.prisma.preOcupacaoFamiliaSession.findUnique({ where: { jti }, select: { liberadoAte: true } });
    return !!s?.liberadoAte && s.liberadoAte > new Date();
  }

  private filtroDocumentos(f: FamiliaPortalRequestContext) {
    return {
      leadId: f.leadId,
      tenantId: f.tenantId,
      OR: [{ tipo: { not: 'EVIDENCIA_TRANSICAO' } }, { nome: { in: DOCUMENTOS_DO_PORTAL } }],
      naoAplicavel: false,
      status: 'ENVIADO',
      publicId: { not: null },
    };
  }

  private registrar(
    f: FamiliaPortalRequestContext,
    action: Parameters<AuditService['log']>[0]['action'],
    metadata: Record<string, any>,
    ipAddress?: string,
  ) {
    return this.audit.log({
      tenantId: f.tenantId,
      action,
      resourceType: 'PreOcupacaoFamilia',
      resourceId: f.familiaId,
      ipAddress,
      metadata,
    });
  }
}
