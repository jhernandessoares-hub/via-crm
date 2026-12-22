import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { randomInt, randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { Logger } from '../../logger';
import type { LeadsService } from '../../leads/leads.service';
import { hashConviteToken } from '../pre-ocupacao-convite-token.util';
import type { FamiliaPortalRequestContext } from './familia-auth.guard';

const MINUTO = 60_000;
export const SESSAO_MS = 3 * 60 * MINUTO;
/** Dono da conta vendo o portal como a família. */
export const VISUALIZACAO_MS = 30 * MINUTO;
const CODIGO_VALIDADE_MS = 10 * MINUTO;
const CODIGO_INTERVALO_MS = MINUTO;
const CODIGO_MAX_TENTATIVAS = 5;
const CODIGO_MAX_ENVIOS_DIA = 12;

const digitos = (v: unknown) => (typeof v === 'string' ? v : '').replace(/\D/g, '');

function maskCpf(cpf: string): string {
  return `***.***.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
}

const CODIGO_DE_TESTE = '000000';

/** CPF que entra com código fixo, sem WhatsApp. Só no ambiente dev do Railway, nunca em produção. */
function cpfDeTeste(): string | null {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== 'dev') return null;
  return digitos(process.env.PORTAL_TESTE_CPF) || null;
}

type Destino = { familiaId: string; tenantId: string; leadId: string };

/**
 * Acesso da família: CPF + código no WhatsApp cadastrado. Cada pedido de código cria uma
 * linha em PreOcupacaoFamiliaSession; ela só vira sessão (`liberadoAte`) quando o código
 * confere, e vale 3 horas para tudo, inclusive documentos. Renovar é pedir outro código.
 */
@Injectable()
export class PortalAuthService {
  private readonly logger = new Logger('PortalAuthService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Import tardio pelo mesmo motivo de `AtividadesService.getLeadsService` (Baileys é ESM). */
  private async getLeadsService(): Promise<LeadsService> {
    const { LeadsService: Cls } = await import('../../leads/leads.service.js');
    return this.moduleRef.get(Cls, { strict: false });
  }

  private async tenantDoSite(slug: string): Promise<string> {
    const site = await this.prisma.tenantSite.findUnique({ where: { slug }, select: { tenantId: true } });
    if (!site) throw new NotFoundException('Site não encontrado.');
    return site.tenantId;
  }

  /**
   * A resposta é igual para qualquer CPF e não espera o envio: não pode revelar quem está
   * no cadastro. Por isso falha de envio e limite diário só aparecem no log e na auditoria.
   */
  async pedirCodigo(slug: string, cpfIn: unknown, ipAddress?: string): Promise<{ pedidoId: string }> {
    const cpf = digitos(cpfIn);
    if (cpf.length !== 11) throw new BadRequestException('Digite os 11 números do CPF.');
    const tenantId = await this.tenantDoSite(slug);

    const familias = await this.prisma.preOcupacaoFamilia.findMany({
      where: { tenantId, status: 'ATIVA', lead: { deletedAt: null, cpf: { not: null } } },
      select: { id: true, leadId: true, lead: { select: { cpf: true } } },
    });
    const achadas = familias.filter((f) => digitos(f.lead.cpf) === cpf);
    if (achadas.length !== 1) {
      await this.audit.log({
        tenantId,
        action: 'PORTAL_FAMILIA_LOGIN_FAILED',
        resourceType: 'PreOcupacaoFamilia',
        ipAddress,
        metadata: {
          cpf: maskCpf(cpf),
          motivo: achadas.length ? 'CPF_DUPLICADO' : 'CPF_NAO_ENCONTRADO',
          familiaIds: achadas.map((f) => f.id),
        },
      });
      return { pedidoId: randomUUID() };
    }

    const destino = { familiaId: achadas[0].id, tenantId, leadId: achadas[0].leadId };
    const pedido = await this.criarPedido(destino);
    if (pedido.motivo === 'LIMITE') {
      await this.registrar(destino, 'PORTAL_FAMILIA_LOGIN_FAILED', { motivo: 'LIMITE_DIARIO' }, ipAddress);
      return { pedidoId: randomUUID() };
    }
    if (pedido.codigo) void this.enviar(destino, pedido.pedidoId, pedido.codigo, ipAddress).catch(() => undefined);
    return { pedidoId: pedido.pedidoId };
  }

  /** Quem já está dentro pode saber se o envio falhou. */
  async pedirRenovacao(f: FamiliaPortalRequestContext, ipAddress?: string): Promise<{ pedidoId: string }> {
    const pedido = await this.criarPedido(f);
    if (pedido.motivo === 'LIMITE') {
      throw new BadRequestException('Muitos códigos pedidos hoje. Tente amanhã ou procure a equipe de atendimento.');
    }
    if (pedido.codigo) {
      try {
        await this.enviar(f, pedido.pedidoId, pedido.codigo, ipAddress);
      } catch {
        throw new BadRequestException('Não conseguimos enviar o código agora. Tente de novo ou procure a equipe de atendimento.');
      }
    }
    return { pedidoId: pedido.pedidoId };
  }

  async confirmarCodigo(slug: string, pedidoId: unknown, codigoIn: unknown, ipAddress?: string) {
    const codigo = digitos(codigoIn);
    if (codigo.length !== 6) throw new BadRequestException('Digite os 6 números do código.');
    if (typeof pedidoId !== 'string') throw new BadRequestException('Peça um novo código.');
    const tenantId = await this.tenantDoSite(slug);
    const agora = new Date();
    const pedido = {
      jti: pedidoId,
      revokedAt: null,
      codigoHash: { not: null },
      codigoExpiraEm: { gt: agora },
      familia: { tenantId, status: 'ATIVA' as const, lead: { deletedAt: null } },
    };
    // Gasta a tentativa antes de comparar, numa única operação: pedidos simultâneos não furam o limite
    const { count } = await this.prisma.preOcupacaoFamiliaSession.updateMany({
      where: { ...pedido, codigoTentativas: { lt: CODIGO_MAX_TENTATIVAS } },
      data: { codigoTentativas: { increment: 1 } },
    });
    // Mesma mensagem para CPF fora do cadastro, código vencido e código errado
    const recusa = new BadRequestException('Código incorreto ou vencido. Confira a mensagem no WhatsApp ou peça outro código.');
    if (count === 0) throw recusa;

    const expiraEm = new Date(agora.getTime() + SESSAO_MS);
    const ok = await this.prisma.preOcupacaoFamiliaSession.updateMany({
      where: { ...pedido, codigoHash: hashConviteToken(`${pedidoId}:${codigo}`) },
      data: { liberadoAte: expiraEm, expiresAt: expiraEm, codigoHash: null, codigoExpiraEm: null },
    });
    const sessao = await this.prisma.preOcupacaoFamiliaSession.findUnique({
      where: { jti: pedidoId },
      select: { familiaId: true, familia: { select: { leadId: true } } },
    });
    if (!sessao) throw recusa;
    const destino = { familiaId: sessao.familiaId, tenantId, leadId: sessao.familia.leadId };
    if (ok.count === 0) {
      await this.registrar(destino, 'PORTAL_FAMILIA_CODIGO_RECUSADO', {}, ipAddress);
      throw recusa;
    }
    await this.registrar(destino, 'PORTAL_FAMILIA_LOGIN', {}, ipAddress);
    const token = this.jwt.sign(
      { sub: sessao.familiaId, tenantId, jti: pedidoId, isFamiliaPortal: true },
      { expiresIn: SESSAO_MS / 1000 },
    );
    return { token, restanteMs: SESSAO_MS };
  }

  /** Abre o portal como a família, a partir do CRM: só leitura (ver FamiliaAuthGuard) e com registro de quem abriu. */
  async visualizarComo(tenantId: string, familiaId: string, userId: string, ipAddress?: string) {
    const [familia, site] = await Promise.all([
      this.prisma.preOcupacaoFamilia.findFirst({
        where: { id: familiaId, tenantId, status: 'ATIVA', lead: { deletedAt: null } },
        select: { id: true },
      }),
      this.prisma.tenantSite.findFirst({ where: { tenantId }, select: { slug: true } }),
    ]);
    if (!familia) throw new NotFoundException('Família não encontrada ou sem acesso ativo ao portal.');
    if (!site) throw new NotFoundException('Este empreendimento ainda não tem site com portal.');

    const jti = randomUUID();
    const expiraEm = new Date(Date.now() + VISUALIZACAO_MS);
    await this.prisma.preOcupacaoFamiliaSession.create({
      data: { jti, familiaId, expiresAt: expiraEm, liberadoAte: expiraEm },
    });
    await this.audit.log({
      tenantId,
      userId,
      action: 'PORTAL_FAMILIA_VISUALIZADO',
      resourceType: 'PreOcupacaoFamilia',
      resourceId: familiaId,
      ipAddress,
    });
    const token = this.jwt.sign(
      { sub: familiaId, tenantId, jti, isFamiliaPortal: true, visualizadoPor: userId },
      { expiresIn: VISUALIZACAO_MS / 1000 },
    );
    return { slug: site.slug, token };
  }

  async logout(jti: string) {
    await this.prisma.preOcupacaoFamiliaSession.updateMany({
      where: { jti, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  }

  async me(f: FamiliaPortalRequestContext) {
    const familia = await this.prisma.preOcupacaoFamilia.findUnique({
      where: { id: f.familiaId },
      include: { lead: { select: { nome: true, nomeCorreto: true, numero: true } } },
    });
    if (!familia) throw new NotFoundException('Família não encontrada.');
    return {
      familia: { numero: familia.numero, status: familia.status },
      lead: { nome: familia.lead.nomeCorreto || familia.lead.nome, numero: familia.lead.numero },
      // Em duração, não em hora: o relógio do celular pode estar errado
      restanteMs: Math.max(0, f.expiraEm.getTime() - Date.now()),
      visualizacao: !!f.visualizadoPor,
    };
  }

  private async criarPedido(
    d: Destino,
  ): Promise<{ motivo: 'LIMITE' } | { motivo?: undefined; pedidoId: string; codigo?: string }> {
    const agora = new Date();
    const recentes = await this.prisma.preOcupacaoFamiliaSession.findMany({
      where: { familiaId: d.familiaId, codigoEnviadoEm: { gte: new Date(agora.getTime() - 24 * 60 * MINUTO) } },
      orderBy: { codigoEnviadoEm: 'desc' },
      select: { jti: true, codigoEnviadoEm: true, codigoHash: true, revokedAt: true },
    });
    // Toque duplo ou página recarregada: segue valendo o código que acabou de sair
    const ultimo = recentes[0];
    if (
      ultimo?.codigoHash &&
      !ultimo.revokedAt &&
      agora.getTime() - ultimo.codigoEnviadoEm!.getTime() < CODIGO_INTERVALO_MS
    ) {
      return { pedidoId: ultimo.jti };
    }
    const teste = await this.ehFamiliaDeTeste(d);
    if (!teste && recentes.length >= CODIGO_MAX_ENVIOS_DIA) return { motivo: 'LIMITE' };

    const pedidoId = randomUUID();
    const codigo = teste ? CODIGO_DE_TESTE : String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expira = new Date(agora.getTime() + CODIGO_VALIDADE_MS);
    await this.prisma.preOcupacaoFamiliaSession.create({
      data: {
        jti: pedidoId,
        familiaId: d.familiaId,
        expiresAt: expira,
        codigoHash: hashConviteToken(`${pedidoId}:${codigo}`),
        codigoExpiraEm: expira,
        codigoEnviadoEm: agora,
        codigoEnvios: 1,
      },
    });
    // Sem `codigo` no retorno, nada é enviado
    return teste ? { pedidoId } : { pedidoId, codigo };
  }

  private async ehFamiliaDeTeste(d: Destino): Promise<boolean> {
    const cpf = cpfDeTeste();
    if (!cpf) return false;
    const lead = await this.prisma.lead.findFirst({ where: { id: d.leadId, tenantId: d.tenantId }, select: { cpf: true } });
    return digitos(lead?.cpf) === cpf;
  }

  private async enviar(d: Destino, pedidoId: string, codigo: string, ipAddress?: string) {
    try {
      const leads = await this.getLeadsService();
      const texto = (c: string) =>
        `Seu código para entrar no Portal da Família é ${c}. ` +
        'Ele vale por 10 minutos. Não passe este código para ninguém. Se não foi você que pediu, avise a equipe.';
      await leads.sendWhatsappMessage({ tenantId: d.tenantId, nome: 'Portal da Família' }, d.leadId, {
        message: texto(codigo),
        textoHistorico: texto('******'),
        abrirConversa: false,
      });
    } catch (e: any) {
      this.logger.error(`Falha ao enviar código do portal: familia=${d.familiaId} erro=${e?.message}`);
      // Código que não saiu não conta no limite diário nem segura o próximo pedido
      await this.prisma.preOcupacaoFamiliaSession.deleteMany({ where: { jti: pedidoId, liberadoAte: null } });
      throw e;
    }
    await this.registrar(d, 'PORTAL_FAMILIA_CODIGO_ENVIADO', {}, ipAddress);
  }

  private registrar(
    d: Destino,
    action: Parameters<AuditService['log']>[0]['action'],
    metadata: Record<string, any>,
    ipAddress?: string,
  ) {
    return this.audit.log({
      tenantId: d.tenantId,
      action,
      resourceType: 'PreOcupacaoFamilia',
      resourceId: d.familiaId,
      ipAddress,
      metadata,
    });
  }
}
