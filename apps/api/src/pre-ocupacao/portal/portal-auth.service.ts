import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Prisma } from '@prisma/client';
import { randomInt, randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { Logger } from '../../logger';
import { isValidWhatsappNumber, normalizePhoneBR } from '../../common/phone.util';
import { isValidCPF } from '../../leads/cpf.util';
import type { LeadsService } from '../../leads/leads.service';
import { hashConviteToken } from '../pre-ocupacao-convite-token.util';
import { FamiliaPortalRequestContext, quemEntrou } from './familia-auth.guard';
import { PortalAlertaService } from './portal-alerta.service';

const MINUTO = 60_000;
export const SESSAO_MS = 3 * 60 * MINUTO;
/** Dono da conta vendo o portal como a família. */
export const VISUALIZACAO_MS = 30 * MINUTO;
/** O portal avisa a cada minuto; intervalo maior que isto é tela fechada e não conta. */
const PRESENCA_MAX_MS = 90_000;
const CODIGO_VALIDADE_MS = 10 * MINUTO;
const CODIGO_INTERVALO_MS = MINUTO;
const CODIGO_MAX_TENTATIVAS = 5;
const CODIGO_MAX_ENVIOS_DIA = 12;
/** Somando todas as famílias: todos saem pelo mesmo número, um por vez. */
const CODIGO_MAX_ENVIOS_MINUTO = 15;
const ENVIO_ESPERA_MS = 20_000;
/** CPFs fora do cadastro por endereço de rede, em 15 minutos. */
const CPF_MAX_ERROS = 20;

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

/** Espera até `ms`; depois disso devolve false e o envio segue sozinho. */
async function noPrazo(envio: Promise<unknown>, ms: number): Promise<boolean> {
  envio.catch(() => undefined);
  let relogio: NodeJS.Timeout | undefined;
  const fim = new Promise<false>((r) => (relogio = setTimeout(() => r(false), ms)));
  try {
    return await Promise.race([envio.then(() => true as const), fim]);
  } finally {
    clearTimeout(relogio);
  }
}

type ResultadoDoPedido = { motivo: 'LIMITE' } | { motivo: 'CHEIO' } | { motivo?: undefined; pedidoId: string; codigo?: string };
/** Sem `participanteId`, é o titular do lead. */
type Destino = { familiaId: string; tenantId: string; leadId: string; participanteId?: string | null };
type Pessoa = Destino & { nome: string };
/** `telefone` vem mascarado: a pessoa precisa reconhecer o número, não lê-lo inteiro. */
type PedidoDeCodigo = { pedidoId: string; nome: string; telefone: string; demorou?: true };

/**
 * Acesso da família: CPF de quem está no lead + código no WhatsApp principal dele. Cada pedido de código cria uma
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
    private readonly alerta: PortalAlertaService,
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
   * Diz na hora se o CPF está no cadastro, de quem é e para onde o código foi: sem isso a
   * pessoa não sabe a quem pedir. O preço é revelar quem está cadastrado, por isso o limite
   * de CPFs não encontrados por endereço de rede.
   */
  async pedirCodigo(slug: string, cpfIn: unknown, ipAddress?: string): Promise<PedidoDeCodigo> {
    const cpf = digitos(cpfIn);
    if (cpf.length !== 11) throw new BadRequestException('Digite os 11 números do CPF.');
    const tenantId = await this.tenantDoSite(slug);
    await this.barrarVarredura(tenantId, ipAddress);

    const achadas = await this.pessoasDoCpf(tenantId, cpf);
    if (achadas.length !== 1) {
      // Dígito verificador errado é erro de digitação: avisa, mas não conta para o bloqueio da rede
      const digitouErrado = !achadas.length && !isValidCPF(cpf);
      await this.audit.log({
        tenantId,
        action: 'PORTAL_FAMILIA_LOGIN_FAILED',
        resourceType: 'PreOcupacaoFamilia',
        ipAddress,
        metadata: {
          cpf: maskCpf(cpf),
          motivo: achadas.length ? 'CPF_DUPLICADO' : digitouErrado ? 'CPF_INVALIDO' : 'CPF_NAO_ENCONTRADO',
          familiaIds: achadas.map((f) => f.familiaId),
        },
      });
      throw new BadRequestException(
        achadas.length
          ? 'Este CPF está em mais de um cadastro. Fale com a equipe de atendimento.'
          : digitouErrado
            ? 'Este CPF não existe. Confira os números e digite de novo.'
            : 'Este CPF não está no cadastro. Confira os números ou fale com a equipe de atendimento.',
      );
    }
    return this.pedir(achadas[0], ipAddress);
  }

  async pedirRenovacao(f: FamiliaPortalRequestContext, ipAddress?: string): Promise<PedidoDeCodigo> {
    return this.pedir(f, ipAddress);
  }

  /** O código vai sempre para o telefone principal do lead, o mesmo dos avisos e questionários. */
  private async pedir(d: Pessoa, ipAddress?: string): Promise<PedidoDeCodigo> {
    const lead = await this.prisma.lead.findFirst({
      where: { id: d.leadId, tenantId: d.tenantId },
      select: { telefone: true, cpf: true },
    });
    const telefone = normalizePhoneBR(lead?.telefone);
    if (!telefone || !isValidWhatsappNumber(telefone)) {
      throw new BadRequestException('Não há WhatsApp no seu cadastro. Fale com a equipe de atendimento.');
    }
    const pedido = await this.criarPedido(d, digitos(lead?.cpf) === cpfDeTeste());
    if (pedido.motivo === 'LIMITE') {
      await this.registrar(d, 'PORTAL_FAMILIA_LOGIN_FAILED', { motivo: 'LIMITE_DIARIO' }, ipAddress);
      throw new BadRequestException('Muitos códigos pedidos hoje. Fale com a equipe de atendimento para liberar, ou tente amanhã.');
    }
    if (pedido.motivo === 'CHEIO') {
      throw new BadRequestException('Muita gente está entrando agora. Aguarde 2 minutos e peça o código de novo.');
    }
    const resposta = { pedidoId: pedido.pedidoId, nome: d.nome, telefone: `(${telefone.slice(2, 4)}) •••••-${telefone.slice(-4)}` };
    if (!pedido.codigo) return resposta;
    try {
      const saiu = await noPrazo(this.enviar(d, pedido.pedidoId, pedido.codigo, ipAddress), ENVIO_ESPERA_MS);
      if (saiu) return resposta;
    } catch {
      throw new BadRequestException('Não conseguimos enviar o código agora. Tente de novo ou fale com a equipe de atendimento.');
    }
    // O pedido continua valendo: a mensagem ainda pode sair
    void this.alerta.falhou(d.tenantId);
    return { ...resposta, demorou: true };
  }

  private async barrarVarredura(tenantId: string, ipAddress?: string) {
    if (!ipAddress) return;
    const erros = await this.prisma.auditLog.count({
      where: {
        tenantId,
        action: 'PORTAL_FAMILIA_LOGIN_FAILED',
        ipAddress,
        createdAt: { gte: new Date(Date.now() - 15 * MINUTO) },
        metadata: { path: ['motivo'], equals: 'CPF_NAO_ENCONTRADO' },
      },
    });
    if (erros >= CPF_MAX_ERROS) {
      throw new BadRequestException('Muitas tentativas com CPF fora do cadastro. Aguarde 15 minutos ou fale com a equipe de atendimento.');
    }
  }

  /**
   * Entra qualquer pessoa com CPF no lead, seja qual for o vínculo. Titular tem preferência:
   * quem é titular de uma família entra nela, mesmo aparecendo como participante em outra.
   */
  private async pessoasDoCpf(tenantId: string, cpf: string): Promise<Pessoa[]> {
    const familias = await this.prisma.preOcupacaoFamilia.findMany({
      where: { tenantId, status: 'ATIVA', lead: { deletedAt: null } },
      select: {
        id: true,
        leadId: true,
        lead: {
          select: {
            cpf: true,
            nome: true,
            nomeCorreto: true,
            participantes: { where: { cpf: { not: null } }, select: { id: true, cpf: true, nome: true } },
          },
        },
      },
    });
    const pessoa = (f: (typeof familias)[number], nome: string, participanteId: string | null) => ({
      familiaId: f.id,
      tenantId,
      leadId: f.leadId,
      nome,
      participanteId,
    });
    const titular = familias.filter((f) => digitos(f.lead.cpf) === cpf);
    if (titular.length) return titular.map((f) => pessoa(f, f.lead.nomeCorreto || f.lead.nome, null));
    return familias.flatMap((f) => {
      const p = f.lead.participantes.find((x) => digitos(x.cpf) === cpf);
      return p ? [pessoa(f, p.nome, p.id)] : [];
    });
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
    // Mesma mensagem para código vencido, errado ou de outro site
    const recusa = new BadRequestException('Código incorreto ou vencido. Confira a mensagem no WhatsApp ou peça outro código.');
    if (count === 0) throw recusa;

    const expiraEm = new Date(agora.getTime() + SESSAO_MS);
    const ok = await this.prisma.preOcupacaoFamiliaSession.updateMany({
      where: { ...pedido, codigoHash: hashConviteToken(`${pedidoId}:${codigo}`) },
      data: { liberadoAte: expiraEm, expiresAt: expiraEm, codigoHash: null, codigoExpiraEm: null },
    });
    const sessao = await this.prisma.preOcupacaoFamiliaSession.findUnique({
      where: { jti: pedidoId },
      select: { familiaId: true, participanteId: true, familia: { select: { leadId: true } } },
    });
    if (!sessao) throw recusa;
    const destino = { familiaId: sessao.familiaId, tenantId, leadId: sessao.familia.leadId, participanteId: sessao.participanteId };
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

  /** A equipe zera a conta diária: sem isso, um estranho com o CPF deixaria a família de fora por 24 horas. */
  async liberarCodigos(tenantId: string, familiaId: string, userId: string, ipAddress?: string) {
    const { count } = await this.prisma.preOcupacaoFamilia.updateMany({
      where: { id: familiaId, tenantId, status: 'ATIVA' },
      data: { codigosLiberadosEm: new Date() },
    });
    if (!count) throw new NotFoundException('Família não encontrada ou sem acesso ativo ao portal.');
    await this.audit.log({
      tenantId,
      userId,
      action: 'PORTAL_FAMILIA_CODIGOS_LIBERADOS',
      resourceType: 'PreOcupacaoFamilia',
      resourceId: familiaId,
      ipAddress,
    });
    return { ok: true };
  }

  /** Portal aberto na tela: soma o tempo desde o último aviso. */
  async presenca(jti: string) {
    const sessao = await this.prisma.preOcupacaoFamiliaSession.findUnique({
      where: { jti },
      select: { ultimaAtividadeEm: true },
    });
    if (!sessao) return { ok: true };
    const agora = new Date();
    const anterior = sessao.ultimaAtividadeEm;
    const passou = anterior ? agora.getTime() - anterior.getTime() : 0;
    // Duas abas avisando juntas: só a primeira soma, porque a condição deixa de valer para a outra
    await this.prisma.preOcupacaoFamiliaSession.updateMany({
      where: { jti, ultimaAtividadeEm: anterior },
      data: {
        ultimaAtividadeEm: agora,
        ...(passou > 0 && passou <= PRESENCA_MAX_MS ? { segundosNaTela: { increment: Math.round(passou / 1000) } } : {}),
      },
    });
    return { ok: true };
  }

  /** Entradas da família no portal, para a ficha dela no CRM. Pedido sem entrada e visita da equipe ficam de fora. */
  async acessos(tenantId: string, familiaId: string) {
    const sessoes = await this.prisma.preOcupacaoFamiliaSession.findMany({
      where: { familiaId, familia: { tenantId }, codigoEnviadoEm: { not: null }, liberadoAte: { not: null } },
      orderBy: { liberadoAte: 'desc' },
      take: 50,
      select: {
        id: true,
        liberadoAte: true,
        revokedAt: true,
        segundosNaTela: true,
        ultimaAtividadeEm: true,
        participante: { select: { nome: true } },
        familia: { select: { lead: { select: { nome: true, nomeCorreto: true } } } },
      },
    });
    return sessoes.map((s) => ({
      id: s.id,
      nome: s.participante?.nome || s.familia.lead.nomeCorreto || s.familia.lead.nome,
      entrouEm: new Date(s.liberadoAte!.getTime() - SESSAO_MS),
      // Nulo: entrou antes de o tempo começar a ser medido
      segundosNaTela: s.ultimaAtividadeEm ? s.segundosNaTela : null,
      abertoAgora: !s.revokedAt && !!s.ultimaAtividadeEm && Date.now() - s.ultimaAtividadeEm.getTime() <= PRESENCA_MAX_MS,
    }));
  }

  async logout(jti: string) {
    await this.presenca(jti);
    await this.prisma.preOcupacaoFamiliaSession.updateMany({
      where: { jti, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  }

  async me(f: FamiliaPortalRequestContext) {
    const familia = await this.prisma.preOcupacaoFamilia.findUnique({
      where: { id: f.familiaId },
      include: { lead: { select: { numero: true } } },
    });
    if (!familia) throw new NotFoundException('Família não encontrada.');
    return {
      familia: { numero: familia.numero, status: familia.status },
      lead: { nome: f.nome, numero: familia.lead.numero },
      // Em duração, não em hora: o relógio do celular pode estar errado
      restanteMs: Math.max(0, f.expiraEm.getTime() - Date.now()),
      visualizacao: !!f.visualizadoPor,
    };
  }

  /** Confere os limites e cria o pedido num passo só: a trava impede que pedidos simultâneos passem juntos. */
  private async criarPedido(
    d: Destino,
    teste: boolean,
  ): Promise<ResultadoDoPedido> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`portal-codigo:${d.tenantId}`}))`;
        return this.criarPedidoNaTrava(tx, d, teste);
      });
    } catch (e: any) {
      // P2028: a fila da trava passou do tempo da transação
      if (e?.code === 'P2028') return { motivo: 'CHEIO' };
      throw e;
    }
  }

  private async criarPedidoNaTrava(
    tx: Prisma.TransactionClient,
    d: Destino,
    teste: boolean,
  ): Promise<ResultadoDoPedido> {
    const agora = new Date();
    const recentes = await tx.preOcupacaoFamiliaSession.findMany({
      where: { familiaId: d.familiaId, codigoEnviadoEm: { gte: new Date(agora.getTime() - 24 * 60 * MINUTO) } },
      orderBy: { codigoEnviadoEm: 'desc' },
      select: { jti: true, codigoEnviadoEm: true, codigoHash: true, revokedAt: true, participanteId: true },
    });
    // Toque duplo ou página recarregada: segue valendo o código que acabou de sair
    // (só para a mesma pessoa: ninguém herda o pedido de outro da família)
    const ultimo = recentes.find((r) => (r.participanteId ?? null) === (d.participanteId ?? null));
    if (
      ultimo?.codigoHash &&
      !ultimo.revokedAt &&
      agora.getTime() - ultimo.codigoEnviadoEm!.getTime() < CODIGO_INTERVALO_MS
    ) {
      return { pedidoId: ultimo.jti };
    }
    if (!teste) {
      const familia = await tx.preOcupacaoFamilia.findUnique({
        where: { id: d.familiaId },
        select: { codigosLiberadosEm: true },
      });
      const desde = familia?.codigosLiberadosEm?.getTime() ?? 0;
      if (recentes.filter((r) => r.codigoEnviadoEm!.getTime() > desde).length >= CODIGO_MAX_ENVIOS_DIA) return { motivo: 'LIMITE' };
      const noMinuto = await tx.preOcupacaoFamiliaSession.count({
        where: { codigoEnviadoEm: { gte: new Date(agora.getTime() - MINUTO) }, familia: { tenantId: d.tenantId } },
      });
      if (noMinuto >= CODIGO_MAX_ENVIOS_MINUTO) return { motivo: 'CHEIO' };
    }

    const pedidoId = randomUUID();
    const codigo = teste ? CODIGO_DE_TESTE : String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expira = new Date(agora.getTime() + CODIGO_VALIDADE_MS);
    await tx.preOcupacaoFamiliaSession.create({
      data: {
        jti: pedidoId,
        familiaId: d.familiaId,
        participanteId: d.participanteId ?? null,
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

  private async enviar(d: Pessoa, pedidoId: string, codigo: string, ipAddress?: string) {
    try {
      const leads = await this.getLeadsService();
      const texto = (c: string) =>
        `Código para ${d.nome} entrar no Portal da Família: ${c}. Ele vale por 10 minutos. ` +
        'Passe este código só para essa pessoa. Se não reconhece este pedido, avise a equipe.';
      await leads.sendWhatsappMessage({ tenantId: d.tenantId, nome: 'Portal da Família' }, d.leadId, {
        message: texto(codigo),
        textoHistorico: texto('******'),
        abrirConversa: false,
      });
    } catch (e: any) {
      this.logger.error(`Falha ao enviar código do portal: familia=${d.familiaId} erro=${e?.message}`);
      // Código que não saiu não conta no limite diário nem segura o próximo pedido
      await this.prisma.preOcupacaoFamiliaSession.deleteMany({ where: { jti: pedidoId, liberadoAte: null } });
      await this.registrar(d, 'PORTAL_FAMILIA_CODIGO_FALHOU', { erro: String(e?.message ?? e).slice(0, 200) }, ipAddress);
      void this.alerta.falhou(d.tenantId);
      throw e;
    }
    void this.alerta.enviou(d.tenantId).catch((e: any) => this.logger.error(`Falha no alerta do portal: ${e?.message}`));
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
      metadata: { ...metadata, ...quemEntrou(d) },
    });
  }
}
