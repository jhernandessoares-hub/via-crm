import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { filtroDocumentosDoPortal } from '../../lead-documents/documentos-portal';
import { LeadDocumentsService } from '../../lead-documents/lead-documents.service';
import { PRE_OCUPACAO_CATEGORIA_LABEL, situacaoPresenca } from '../pre-ocupacao-status.util';
import { FamiliaPortalRequestContext, quemEntrou } from './familia-auth.guard';

/**
 * Reuniões, cadastro e documentos da família no portal. Toda sessão já nasceu de um
 * código confirmado no WhatsApp cadastrado (ver PortalAuthService e FamiliaAuthGuard).
 */
@Injectable()
export class PortalInscritoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly documentos: LeadDocumentsService,
  ) {}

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
            titulo: true,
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
        minicurso: m ? { id: m.id, titulo: m.titulo, concluidoEm: m.progressos[0]?.concluidoEm ?? null } : null,
      };
    });
  }

  async minhasInformacoes(f: FamiliaPortalRequestContext) {
    const lead = await this.prisma.lead.findFirst({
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
    });
    if (!lead) throw new NotFoundException('Cadastro não encontrado.');
    return {
      nome: lead.nomeCorreto || lead.nome,
      cpf: lead.cpf,
      telefone: lead.telefone,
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
        cpf: p.cpf,
        telefone: p.telefone,
      })),
    };
  }

  async meusDocumentos(f: FamiliaPortalRequestContext) {
    const documentos = await this.prisma.leadDocument.findMany({
      where: this.filtroDocumentos(f),
      select: { id: true, nome: true, filename: true, criadoEm: true },
      orderBy: [{ nome: 'asc' }, { criadoEm: 'desc' }],
    });
    return {
      documentos: documentos.map(({ filename, ...d }) => ({
        ...d,
        extensao: filename?.match(/\.([a-z0-9]{1,5})$/i)?.[1].toLowerCase() ?? null,
      })),
    };
  }

  async abrirDocumento(f: FamiliaPortalRequestContext, id: string, ipAddress?: string, baixar = false) {
    const doc = await this.prisma.leadDocument.findFirst({
      where: { ...this.filtroDocumentos(f), id },
      select: { id: true },
    });
    if (!doc) throw new NotFoundException('Documento não encontrado.');
    const arquivo = await this.documentos.viewDocument(f.tenantId, f.leadId, doc.id);
    const acao = baixar ? 'PORTAL_FAMILIA_DOCUMENTO_BAIXADO' : 'PORTAL_FAMILIA_DOCUMENTO_ABERTO';
    await this.registrar(f, acao, { documentoId: doc.id }, ipAddress);
    return arquivo;
  }

  private filtroDocumentos(f: FamiliaPortalRequestContext) {
    return {
      leadId: f.leadId,
      tenantId: f.tenantId,
      ...filtroDocumentosDoPortal(),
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
      userId: f.visualizadoPor,
      action,
      resourceType: 'PreOcupacaoFamilia',
      resourceId: f.familiaId,
      ipAddress,
      metadata: f.visualizadoPor ? metadata : { ...metadata, ...quemEntrou(f) },
    });
  }
}
