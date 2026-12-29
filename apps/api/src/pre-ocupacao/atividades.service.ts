import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Logger } from '../logger';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MessagingService } from '../messaging/messaging.service';
import type { LeadsService } from '../leads/leads.service';
import type { WhatsappUnofficialService } from '../whatsapp-unofficial/whatsapp-unofficial.service';
import { resolvePermissions } from '../tenants/permissions.config';
import { PRE_OCUPACAO_CATEGORIA_LABEL, SituacaoPresenca, dataReposicao, situacaoPresenca } from './pre-ocupacao-status.util';
import { uploadPreOcupacaoFile } from './pre-ocupacao-upload.util';
import { CONVITE_TOKEN_VALIDADE_MS, gerarConviteToken, hashConviteToken } from './pre-ocupacao-convite-token.util';
import { resolvePortalBaseUrl } from './pre-ocupacao-portal-url.util';

const DURACAO_PADRAO_MS = 2 * 60 * 60 * 1000; // 2h — não há horário de término no desenho da sessão

@Injectable()
export class AtividadesService {
  private readonly logger = new Logger('PreOcupacaoAtividadesService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly moduleRef: ModuleRef,
    private readonly messaging: MessagingService,
  ) {}

  /**
   * Resolve `LeadsService`/`WhatsappUnofficialService` via `ModuleRef` (em vez
   * de injeção direta no construtor) para evitar importar
   * `whatsapp-unofficial.service.ts` no topo deste arquivo — esse import
   * transitivo puxa o pacote ESM `@whiskeysockets/baileys`, que o Jest não
   * consegue transformar por padrão e quebraria QUALQUER spec que importe
   * este arquivo, mesmo sem exercitar o envio de convite (mesmo bug
   * pré-existente em `leads.service.spec.ts`, alheio a esta mudança).
   * `MessagingService` (Meta) não tem essa dependência — pode ser injetado
   * normalmente.
   */
  private async getLeadsService(): Promise<LeadsService> {
    const { LeadsService: LeadsServiceClass } = await import('../leads/leads.service.js');
    return this.moduleRef.get(LeadsServiceClass, { strict: false });
  }

  private async getUnofficialService(): Promise<WhatsappUnofficialService> {
    const { WhatsappUnofficialService: Cls } = await import('../whatsapp-unofficial/whatsapp-unofficial.service.js');
    return this.moduleRef.get(Cls, { strict: false });
  }

  /**
   * Envia uma imagem (com legenda) pro lead, pelo mesmo canal ativo da
   * conversa (Light ou Oficial) — usado quando o convite tem um template
   * com imagem anexada. Espelha a lógica de `LeadsService.sendWhatsappMessage`
   * pra texto, mas para mídia.
   */
  private async enviarImagemWhatsapp(tenantId: string, leadId: string, imagemUrl: string, caption: string) {
    const lead = await this.prisma.lead.findFirst({ where: { id: leadId, tenantId } });
    if (!lead) throw new NotFoundException('Lead não encontrado.');
    if (!lead.telefone) throw new BadRequestException('Lead não possui telefone cadastrado.');

    if (lead.conversaCanal === 'WHATSAPP_LIGHT' && lead.conversaSessionId) {
      const unofficial = await this.getUnofficialService();
      const sessionId = lead.conversaSessionId;
      const sent = await unofficial.sendImage(sessionId, lead.telefone, imagemUrl, caption);
      await this.prisma.leadEvent.create({
        data: {
          tenantId,
          leadId,
          channel: 'whatsapp.unofficial.out',
          sourceRef: sent?.id ?? null,
          payloadRaw: { to: lead.telefone, sessionId, type: 'image', media: { kind: 'image', url: imagemUrl }, caption },
        },
      });
      await this.prisma.lead.update({ where: { id: leadId }, data: { conversaAberta: true } });
      return;
    }

    const result = await this.messaging.sendMetaImageByUrl(lead.telefone, imagemUrl, caption, tenantId);
    await this.prisma.leadEvent.create({
      data: {
        tenantId,
        leadId,
        channel: 'whatsapp.out',
        payloadRaw: {
          to: result.to,
          type: 'image',
          media: { kind: 'image', url: imagemUrl },
          caption,
          metaResponse: result.metaResponse,
        },
      },
    });
    await this.prisma.lead.update({
      where: { id: leadId },
      data: { conversaAberta: true, ...(!lead.conversaCanal ? { conversaCanal: 'WHATSAPP_OFICIAL' } : {}) },
    });
  }

  /** Resolve a URL pública base do site do tenant, pra montar o link de convite. */
  private async resolvePortalBaseUrl(tenantId: string): Promise<string> {
    return resolvePortalBaseUrl(this.prisma, tenantId);
  }

  /**
   * Cria uma sessão (Atividade). Cria também um `CalendarEvent` correspondente.
   *
   * Decisão: o `CalendarEvent` é criado diretamente via `tx.calendarEvent.create()`
   * dentro da MESMA transação que cria a Atividade e os Participantes — não se
   * reaproveita `CalendarService.create()` porque esse método sempre usa
   * `this.prisma` (não aceita um client de transação), o que quebraria a
   * atomicidade entre CalendarEvent + Atividade + Participantes. `eventType:
   * 'REUNIAO'`, `status: 'AGENDADO'`, `visibility: 'PUBLIC'` (visível para toda
   * a equipe, não é uma agenda pessoal).
   */
  async criar(
    tenantId: string,
    userId: string,
    body: {
      categoria: string;
      dataAgendada: string;
      local?: string;
      titulo?: string;
      prazoPreenchimentoDias?: number;
      familiaIds?: string[];
    },
  ) {
    if (!body.categoria) throw new BadRequestException('categoria é obrigatória.');
    if (!body.dataAgendada) throw new BadRequestException('dataAgendada é obrigatória.');

    const dataAgendada = new Date(body.dataAgendada);
    if (Number.isNaN(dataAgendada.getTime())) throw new BadRequestException('dataAgendada inválida.');
    const endAt = new Date(dataAgendada.getTime() + DURACAO_PADRAO_MS);

    let familiaIds = body.familiaIds?.filter(Boolean) ?? [];
    if (familiaIds.length === 0) {
      const ativas = await this.prisma.preOcupacaoFamilia.findMany({
        where: { tenantId, status: 'ATIVA' },
        select: { id: true },
      });
      familiaIds = ativas.map((f) => f.id);
    }
    if (familiaIds.length === 0) {
      throw new BadRequestException('Nenhuma família ativa disponível para vincular à sessão.');
    }

    const titulo = body.titulo?.trim() || PRE_OCUPACAO_CATEGORIA_LABEL[body.categoria] || 'Sessão Pré-Ocupação';

    const atividade = await this.prisma.$transaction(async (tx) => {
      const calendarEvent = await tx.calendarEvent.create({
        data: {
          tenantId,
          userId,
          title: titulo,
          startAt: dataAgendada,
          endAt,
          eventType: 'REUNIAO',
          status: 'AGENDADO',
          visibility: 'PUBLIC',
          location: body.local?.trim() || null,
        },
      });

      const created = await tx.preOcupacaoAtividade.create({
        data: {
          tenantId,
          categoria: body.categoria as any,
          calendarEventId: calendarEvent.id,
          dataAgendada,
          local: body.local?.trim() || null,
          titulo: body.titulo?.trim() || null,
          prazoPreenchimentoDias: body.prazoPreenchimentoDias ?? undefined,
        },
      });

      await tx.preOcupacaoAtividadeParticipante.createMany({
        data: familiaIds.map((familiaId) => ({
          atividadeId: created.id,
          familiaId,
          status: 'AGUARDANDO_PREENCHIMENTO' as any,
        })),
      });

      return created;
    });

    this.logger.log(`Sessão criada: id=${atividade.id} categoria=${body.categoria} familias=${familiaIds.length}`);
    return atividade;
  }

  async listar(tenantId: string) {
    const atividades = await this.prisma.preOcupacaoAtividade.findMany({
      where: { tenantId },
      include: { participantes: { select: { status: true, reposicaoEm: true } } },
      orderBy: { dataAgendada: 'desc' },
    });

    return atividades.map((a) => ({
      id: a.id,
      categoria: a.categoria,
      categoriaLabel: PRE_OCUPACAO_CATEGORIA_LABEL[a.categoria] ?? a.categoria,
      dataAgendada: a.dataAgendada,
      local: a.local,
      titulo: a.titulo,
      totalFamilias: a.participantes.length,
      concluidas: a.participantes.filter((p) => p.status === 'CONCLUIDA').length,
      faltas: a.participantes.filter((p) => situacaoPresenca(p) === 'FALTOU').length,
      reposicoes: a.participantes.filter((p) => situacaoPresenca(p) === 'REPOSICAO').length,
      semLancamento: a.participantes.filter((p) => situacaoPresenca(p) === 'SEM_LANCAMENTO').length,
    }));
  }

  /** Famílias ativas com as pessoas do cadastro (cônjuge, moradores) para reconhecer lista colada. */
  async familiasParaLista(tenantId: string) {
    const familias = await this.prisma.preOcupacaoFamilia.findMany({
      where: { tenantId, status: 'ATIVA' },
      select: {
        id: true,
        numero: true,
        lead: {
          select: {
            nome: true,
            nomeCorreto: true,
            cpf: true,
            participantes: { where: { tenantId }, select: { nome: true, cpf: true } },
          },
        },
      },
      orderBy: { numero: 'asc' },
    });
    return familias.map((f) => {
      const nome = f.lead.nomeCorreto ?? f.lead.nome;
      const outros = [...f.lead.participantes];
      // Nome antigo do cadastro também vale para reconhecer
      if (f.lead.nome !== nome) outros.push({ nome: f.lead.nome, cpf: null });
      return { familiaId: f.id, numero: f.numero, nome, cpf: f.lead.cpf, outros };
    });
  }

  /**
   * Quadro famílias × atividades: quem compareceu, faltou ou fez reposição em cada
   * uma. Família que não foi convocada para a atividade fica sem marcação.
   */
  async quadroPresenca(tenantId: string) {
    const [atividades, familias] = await Promise.all([
      this.prisma.preOcupacaoAtividade.findMany({
        where: { tenantId },
        select: {
          id: true,
          titulo: true,
          categoria: true,
          dataAgendada: true,
          participantes: { select: { familiaId: true, status: true, reposicaoEm: true } },
        },
        orderBy: { dataAgendada: 'asc' },
      }),
      this.prisma.preOcupacaoFamilia.findMany({
        where: { tenantId },
        select: { id: true, numero: true, status: true, lead: { select: { nome: true, nomeCorreto: true, cpf: true } } },
        orderBy: { numero: 'asc' },
      }),
    ]);

    const porFamilia = new Map<string, Record<string, SituacaoPresenca>>();
    for (const a of atividades) {
      for (const p of a.participantes) {
        const atual = porFamilia.get(p.familiaId) ?? {};
        atual[a.id] = situacaoPresenca(p);
        porFamilia.set(p.familiaId, atual);
      }
    }

    return {
      atividades: atividades.map((a) => ({
        id: a.id,
        titulo: a.titulo || PRE_OCUPACAO_CATEGORIA_LABEL[a.categoria] || a.categoria,
        dataAgendada: a.dataAgendada,
      })),
      familias: familias.map((f) => ({
        id: f.id,
        numero: f.numero,
        statusFamilia: f.status,
        nome: f.lead.nomeCorreto ?? f.lead.nome,
        cpf: f.lead.cpf,
        presencas: porFamilia.get(f.id) ?? {},
      })),
    };
  }

  async detalhe(tenantId: string, id: string) {
    const atividade = await this.prisma.preOcupacaoAtividade.findFirst({
      where: { id, tenantId },
      include: {
        anexos: true,
        participantes: {
          include: {
            anexos: { select: { id: true, url: true, nome: true } },
            familia: {
              include: {
                lead: {
                  select: {
                    id: true,
                    nome: true,
                    nomeCorreto: true,
                    numero: true,
                    telefone: true,
                    reentradaCount: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!atividade) throw new NotFoundException('Sessão não encontrada.');
    return atividade;
  }

  /** OWNER sempre pode; demais perfis dependem de `pre_ocupacao.<action>` em Permissões (padrão: negado). */
  private async exigirPermissao(tenantId: string, role: string | undefined, action: 'edit' | 'delete') {
    if (role === 'OWNER') return;
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { permissionsConfig: true } });
    const perms = resolvePermissions(tenant?.permissionsConfig as Record<string, any> | null);
    if (!perms[(role ?? '').toLowerCase() as 'manager']?.pre_ocupacao?.[action]) {
      throw new ForbiddenException('Seu perfil não tem permissão para esta ação nas sessões da Pré-Ocupação.');
    }
  }

  async atualizar(
    tenantId: string,
    id: string,
    role: string | undefined,
    body: { local?: string | null; titulo?: string | null; relatorio?: string | null; dataAgendada?: string },
  ) {
    const alteraSessao = body.dataAgendada !== undefined || body.titulo !== undefined || body.local !== undefined;
    if (alteraSessao) await this.exigirPermissao(tenantId, role, 'edit');
    const atual = await this.getAtividadeOrThrow(tenantId, id);
    const data: any = {};
    if (body.local !== undefined) data.local = body.local?.trim() || null;
    if (body.titulo !== undefined) data.titulo = body.titulo?.trim() || null;
    if (body.relatorio !== undefined) data.relatorio = body.relatorio?.trim() || null;
    if (body.dataAgendada !== undefined) {
      const nova = new Date(body.dataAgendada);
      if (Number.isNaN(nova.getTime())) throw new BadRequestException('dataAgendada inválida.');
      data.dataAgendada = nova;
    }

    const titulo = data.titulo !== undefined ? data.titulo : atual.titulo;
    const sincronizaAgenda = data.dataAgendada || data.local !== undefined || data.titulo !== undefined;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.preOcupacaoAtividade.update({ where: { id }, data });
      if (sincronizaAgenda && atual.calendarEventId) {
        const eventData: any = {
          title: titulo || PRE_OCUPACAO_CATEGORIA_LABEL[atual.categoria] || 'Sessão Pré-Ocupação',
          location: updated.local,
        };
        if (data.dataAgendada) {
          eventData.startAt = data.dataAgendada;
          eventData.endAt = new Date(data.dataAgendada.getTime() + DURACAO_PADRAO_MS);
          eventData.reminderSentAt = null;
        }
        await tx.calendarEvent.updateMany({ where: { id: atual.calendarEventId, tenantId }, data: eventData });
      }
      return updated;
    });
  }

  /**
   * Exclui a sessão — só se ainda não tiver nada das famílias (presença, falta,
   * resposta ao convite, ficha) nem evidência anexada. Participantes, anexos e agendamentos de convite saem em
   * cascata; o `CalendarEvent` (FK do lado da atividade, SetNull) é removido
   * aqui para não sobrar compromisso órfão na agenda. Itens do planejamento TTS
   * vinculados apenas perdem o vínculo (SetNull).
   */
  async remover(tenantId: string, id: string, role: string | undefined, userId?: string) {
    await this.exigirPermissao(tenantId, role, 'delete');
    const atividade = await this.getAtividadeOrThrow(tenantId, id);
    const [total, comDados, evidencias, minicursos] = await Promise.all([
      this.prisma.preOcupacaoAtividadeParticipante.count({ where: { atividadeId: id } }),
      this.prisma.preOcupacaoAtividadeParticipante.count({
        where: {
          atividadeId: id,
          OR: [
            { status: { in: ['CONCLUIDA', 'FALTOU'] } },
            { rsvpRespondidoEm: { not: null } },
            { anexos: { some: {} } },
          ],
        },
      }),
      this.prisma.preOcupacaoAtividadeAnexo.count({ where: { atividadeId: id } }),
      this.prisma.preOcupacaoMinicurso.count({ where: { atividadeId: id } }),
    ]);
    if (minicursos > 0) {
      throw new BadRequestException('Esta atividade tem uma apresentação cadastrada e não pode ser excluída.');
    }
    if (comDados > 0 || evidencias > 0) {
      throw new BadRequestException(
        'Esta atividade já tem presença, resposta de convite ou evidência registrada e não pode ser excluída.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.preOcupacaoAtividade.delete({ where: { id } });
      if (atividade.calendarEventId) {
        await tx.calendarEvent.deleteMany({ where: { id: atividade.calendarEventId, tenantId } });
      }
    });

    this.logger.log(`Sessão excluída: id=${id} categoria=${atividade.categoria} participantes=${total}`);
    await this.audit.log({
      tenantId,
      userId,
      action: 'PRE_OCUPACAO_EXCLUIR_SESSAO',
      resourceType: 'PreOcupacaoAtividade',
      resourceId: id,
      metadata: { categoria: atividade.categoria, titulo: atividade.titulo, dataAgendada: atividade.dataAgendada, participantes: total },
    });
    return { ok: true };
  }

  /** Upload de evidência geral da sessão (lista de presença, foto, vídeo). */
  async adicionarAnexo(
    tenantId: string,
    atividadeId: string,
    file: any,
    tipo: string,
    legenda?: string,
  ) {
    await this.getAtividadeOrThrow(tenantId, atividadeId);
    if (!file) throw new BadRequestException('Arquivo é obrigatório.');
    if (!tipo) throw new BadRequestException('tipo é obrigatório (LISTA_PRESENCA|FOTO|VIDEO).');

    const { url, publicId } = await uploadPreOcupacaoFile(file, tenantId, `atividades/${atividadeId}`);

    return this.prisma.preOcupacaoAtividadeAnexo.create({
      data: {
        atividadeId,
        tipo: tipo as any,
        url,
        publicId,
        nome: file.originalname || 'arquivo',
        mimeType: file.mimetype || null,
        legenda: legenda?.trim() || null,
      },
    });
  }

  /** Adiciona famílias a uma sessão já criada — ignora as que já são participantes (idempotente). */
  async adicionarParticipantes(tenantId: string, atividadeId: string, familiaIds: string[]) {
    await this.getAtividadeOrThrow(tenantId, atividadeId);
    const ids = [...new Set((familiaIds ?? []).filter(Boolean))];
    if (ids.length === 0) throw new BadRequestException('familiaIds é obrigatório.');

    const familiasValidas = await this.prisma.preOcupacaoFamilia.findMany({
      where: { id: { in: ids }, tenantId },
      select: { id: true },
    });
    const validasSet = new Set(familiasValidas.map((f) => f.id));
    const invalidas = ids.filter((id) => !validasSet.has(id));
    if (invalidas.length > 0) {
      throw new BadRequestException(`Família(s) inválida(s) para este tenant: ${invalidas.join(', ')}.`);
    }

    const jaParticipantes = await this.prisma.preOcupacaoAtividadeParticipante.findMany({
      where: { atividadeId, familiaId: { in: ids } },
      select: { familiaId: true },
    });
    const jaParticipantesSet = new Set(jaParticipantes.map((p) => p.familiaId));
    const novos = ids.filter((id) => !jaParticipantesSet.has(id));

    if (novos.length > 0) {
      await this.prisma.preOcupacaoAtividadeParticipante.createMany({
        data: novos.map((familiaId) => ({
          atividadeId,
          familiaId,
          status: 'AGUARDANDO_PREENCHIMENTO' as any,
        })),
      });
      this.logger.log(`Participantes adicionados: atividade=${atividadeId} familias=${novos.length}`);
    }

    return this.detalhe(tenantId, atividadeId);
  }

  /**
   * Envia convite via WhatsApp para uma ou mais famílias participantes desta
   * sessão. Reaproveita `LeadsService.sendWhatsappMessage()` — mesma lógica de
   * escolha de canal (Light/Oficial) já usada no resto do CRM. Falha de uma
   * família não aborta as demais; retorna um resumo por família.
   *
   * Cada envio gera (ou renova) um token de confirmação por participante,
   * válido por `CONVITE_TOKEN_VALIDADE_MS` (24h) a partir do envio — a
   * família confirma/recusa presença por um link público, sem login, e pode
   * trocar de resposta dentro dessa janela.
   */
  async enviarConvites(
    tenantId: string,
    atividadeId: string,
    user: { tenantId: string; id?: string; nome?: string },
    familiaIds?: string[],
    mensagem?: string,
    imagemUrl?: string,
  ) {
    const atividade = await this.prisma.preOcupacaoAtividade.findFirst({
      where: { id: atividadeId, tenantId },
      include: {
        participantes: {
          include: { familia: { include: { lead: { select: { id: true, nome: true, nomeCorreto: true } } } } },
        },
      },
    });
    if (!atividade) throw new NotFoundException('Sessão não encontrada.');

    const alvo = familiaIds?.length
      ? atividade.participantes.filter((p) => familiaIds.includes(p.familiaId))
      : atividade.participantes;
    if (alvo.length === 0) throw new BadRequestException('Nenhuma família participante encontrada para o envio.');

    const categoriaLabel = PRE_OCUPACAO_CATEGORIA_LABEL[atividade.categoria] ?? atividade.categoria;
    const dataLabel = atividade.dataAgendada.toLocaleDateString('pt-BR');
    const horaLabel = atividade.dataAgendada.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const localTrecho = atividade.local ? `, em ${atividade.local}` : '';
    const tituloSessao = atividade.titulo || categoriaLabel;

    const template =
      mensagem?.trim() ||
      `Olá, {{nome}}! Você está convidado(a) para a sessão "${tituloSessao}" ` +
        `do Trabalho Técnico Social, no dia ${dataLabel} às ${horaLabel}${localTrecho}.`;

    const baseUrl = await this.resolvePortalBaseUrl(tenantId);
    const leadsService = await this.getLeadsService();
    const resultados: { familiaId: string; nome: string; ok: boolean; erro?: string }[] = [];
    const now = new Date();
    const expiraEm = new Date(now.getTime() + CONVITE_TOKEN_VALIDADE_MS);

    for (const p of alvo) {
      const nome = p.familia.lead.nomeCorreto ?? p.familia.lead.nome;
      const tentativaEm = new Date();
      try {
        // Gera e "hasheia" o token ANTES de enviar — se hashConviteToken()
        // falhar (ex.: WEBHOOK_HMAC_SECRET ausente), o erro precisa estourar
        // aqui, antes do WhatsApp sair, senão uma mensagem já entregue fica
        // registrada como falha (e o usuário reenvia, duplicando o envio real).
        const token = gerarConviteToken();
        const tokenHash = hashConviteToken(token);
        const link = `${baseUrl}/portal/convite/${token}`;
        const texto = `${template.replace(/\{\{nome\}\}/gi, nome)}\n\nConfirme sua presença: ${link}`;

        if (imagemUrl) {
          await this.enviarImagemWhatsapp(tenantId, p.familia.leadId, imagemUrl, texto);
        } else {
          await leadsService.sendWhatsappMessage(user, p.familia.leadId, { message: texto });
        }

        await this.prisma.preOcupacaoAtividadeParticipante.update({
          where: { id: p.id },
          data: {
            convidaTokenHash: tokenHash,
            convidaTokenExpiraEm: expiraEm,
            conviteEnviadoEm: tentativaEm,
            ultimaTentativaEnvioEm: tentativaEm,
            ultimoEnvioErro: null,
            enviosCount: { increment: 1 },
            // reenvio de lembrete não deve apagar uma confirmação/recusa já dada
            ...(p.rsvpRespondidoEm ? {} : { rsvpStatus: 'AGUARDANDO' as any }),
          },
        });
        resultados.push({ familiaId: p.familiaId, nome, ok: true });
      } catch (e: any) {
        const erro = (e?.message || String(e)).slice(0, 500);
        this.logger.error(`Falha ao enviar convite: familiaId=${p.familiaId} erro=${erro}`);
        await this.prisma.preOcupacaoAtividadeParticipante
          .update({ where: { id: p.id }, data: { ultimaTentativaEnvioEm: tentativaEm, ultimoEnvioErro: erro } })
          .catch((updateErr: any) =>
            this.logger.error(`Falha ao registrar erro de envio: familiaId=${p.familiaId}`, { error: updateErr?.message }),
          );
        resultados.push({ familiaId: p.familiaId, nome, ok: false, erro });
      }
    }

    const enviados = resultados.filter((r) => r.ok).length;
    this.logger.log(`Convites enviados: atividade=${atividadeId} enviados=${enviados}/${resultados.length}`);
    await this.audit.log({
      tenantId,
      action: 'PRE_OCUPACAO_ENVIAR_CONVITE',
      resourceType: 'PreOcupacaoAtividade',
      resourceId: atividadeId,
      metadata: { enviados, total: resultados.length, familiaIds: alvo.map((p) => p.familiaId) },
    });

    return { resultados, enviados, total: resultados.length };
  }

  /**
   * Lança a presença da sessão em lote (a lista de presença do dia). Só mexe nas
   * famílias enviadas e só nas que mudam de situação; quem já tem ficha anexada não
   * pode virar falta por aqui (a ficha prova que participou).
   */
  async lancarPresenca(
    tenantId: string,
    atividadeId: string,
    itens: { familiaId: string; situacao: string }[],
    por: string,
  ) {
    const atividade = await this.getAtividadeOrThrow(tenantId, atividadeId);
    if (atividade.dataAgendada.getTime() > Date.now()) {
      throw new BadRequestException('A presença só pode ser lançada depois que a sessão começar.');
    }
    if (!Array.isArray(itens) || itens.length === 0) throw new BadRequestException('Nenhuma presença informada.');
    if (itens.some((i) => !['PRESENTE', 'FALTOU'].includes(i?.situacao))) {
      throw new BadRequestException('Situação inválida (use PRESENTE ou FALTOU).');
    }

    const participantes = await this.prisma.preOcupacaoAtividadeParticipante.findMany({
      where: { atividadeId, familiaId: { in: itens.map((i) => i.familiaId) } },
      select: {
        id: true,
        familiaId: true,
        status: true,
        preenchidoEm: true,
        marcadoFaltaPor: true,
        _count: { select: { anexos: true } },
      },
    });
    const porFamilia = new Map(participantes.map((p) => [p.familiaId, p]));
    if (itens.some((i) => !porFamilia.has(i.familiaId))) {
      throw new BadRequestException('Há família que não participa desta sessão.');
    }

    const presentes: string[] = [];
    const faltas: string[] = [];
    let comFicha = 0;
    for (const i of itens) {
      const p = porFamilia.get(i.familiaId)!;
      if (i.situacao === 'PRESENTE') {
        if (p.status !== 'CONCLUIDA') presentes.push(p.id);
      } else if (p._count.anexos > 0) {
        comFicha += 1;
      } else if (p.status !== 'FALTOU') {
        faltas.push(p.id);
      }
    }

    const quem = por || 'desconhecido';
    await this.prisma.$transaction([
      this.prisma.preOcupacaoAtividadeParticipante.updateMany({
        where: { id: { in: presentes } },
        data: { status: 'CONCLUIDA', preenchidoEm: new Date() },
      }),
      this.prisma.preOcupacaoAtividadeParticipante.updateMany({
        where: { id: { in: faltas } },
        data: { status: 'FALTOU', marcadoFaltaPor: quem },
      }),
    ]);

    if (faltas.length > 0) await this.aplicarMinicursosConcluidos(atividadeId);

    this.logger.log(`Presença lançada: atividade=${atividadeId} presentes=${presentes.length} faltas=${faltas.length}`);
    await this.audit.log({
      tenantId,
      action: 'PRE_OCUPACAO_LANCAR_PRESENCA',
      resourceType: 'PreOcupacaoAtividade',
      resourceId: atividadeId,
      metadata: {
        presentes: presentes.length,
        faltas: faltas.length,
        comFicha,
        por: quem,
        // Situação anterior de cada família alterada: permite reconstituir o histórico
        alteradas: participantes
          .filter((p) => presentes.includes(p.id) || faltas.includes(p.id))
          .map((p) => ({
            familiaId: p.familiaId,
            para: presentes.includes(p.id) ? 'CONCLUIDA' : 'FALTOU',
            de: p.status,
            preenchidoEm: p.preenchidoEm,
            marcadoFaltaPor: p.marcadoFaltaPor,
          })),
      },
    });
    return { presentes: presentes.length, faltas: faltas.length, comFicha };
  }

  /** Marca (ou desfaz) que a família que faltou fez a reposição da sessão. */
  async marcarReposicao(
    tenantId: string,
    atividadeId: string,
    familiaId: string,
    feita: boolean,
    por: string,
    dia?: string,
  ) {
    const atividade = await this.getAtividadeOrThrow(tenantId, atividadeId);
    const participante = await this.getParticipanteOrThrow(tenantId, atividadeId, familiaId);
    const reposicaoEm = feita ? dataReposicao(dia, atividade.dataAgendada) : null;
    if (participante.status !== 'FALTOU') {
      throw new BadRequestException('A reposição só vale para família que faltou.');
    }
    const quem = por || 'desconhecido';
    const updated = await this.prisma.preOcupacaoAtividadeParticipante.update({
      where: { id: participante.id },
      data: feita ? { reposicaoEm, reposicaoPor: quem } : { reposicaoEm: null, reposicaoPor: null },
    });
    await this.audit.log({
      tenantId,
      action: feita ? 'PRE_OCUPACAO_REPOSICAO' : 'PRE_OCUPACAO_DESFAZER_REPOSICAO',
      resourceType: 'PreOcupacaoAtividadeParticipante',
      resourceId: updated.id,
      metadata: {
        atividadeId,
        familiaId,
        por: quem,
        reposicaoEm,
        anterior: { reposicaoEm: participante.reposicaoEm, reposicaoPor: participante.reposicaoPor },
      },
    });
    return updated;
  }

  async marcarFalta(tenantId: string, atividadeId: string, familiaId: string, marcadoFaltaPor: string) {
    const participante = await this.getParticipanteOrThrow(tenantId, atividadeId, familiaId);

    const updated = await this.prisma.preOcupacaoAtividadeParticipante.update({
      where: { id: participante.id },
      data: { status: 'FALTOU', marcadoFaltaPor: marcadoFaltaPor || 'desconhecido' },
    });
    await this.aplicarMinicursosConcluidos(atividadeId);

    await this.audit.log({
      tenantId,
      action: 'PRE_OCUPACAO_MARCAR_FALTA',
      resourceType: 'PreOcupacaoAtividadeParticipante',
      resourceId: updated.id,
      metadata: { atividadeId, familiaId, marcadoFaltaPor },
    });

    return updated;
  }

  /** Upload da ficha individual de pontuação — marca o participante como CONCLUIDA. */
  async preencherFicha(
    tenantId: string,
    atividadeId: string,
    familiaId: string,
    file: any,
    data: { avaliacao?: string; transcricaoFicha?: string },
  ) {
    const participante = await this.getParticipanteOrThrow(tenantId, atividadeId, familiaId);
    if (!file) throw new BadRequestException('Arquivo é obrigatório.');

    const { url, publicId } = await uploadPreOcupacaoFile(
      file,
      tenantId,
      `atividades/${atividadeId}/participantes/${familiaId}`,
    );

    await this.prisma.preOcupacaoParticipanteAnexo.create({
      data: {
        participanteId: participante.id,
        url,
        publicId,
        nome: file.originalname || 'ficha',
        mimeType: file.mimetype || null,
      },
    });

    return this.prisma.preOcupacaoAtividadeParticipante.update({
      where: { id: participante.id },
      data: {
        status: 'CONCLUIDA',
        preenchidoEm: new Date(),
        avaliacao: (data.avaliacao as any) ?? undefined,
        transcricaoFicha: data.transcricaoFicha?.trim() || undefined,
      },
    });
  }

  /**
   * Família que concluiu o minicurso antes de a presença ser lançada: ao virar falta,
   * a reposição já feita precisa valer.
   */
  private async aplicarMinicursosConcluidos(atividadeId: string) {
    const concluidos = await this.prisma.preOcupacaoMinicursoProgresso.findMany({
      where: { minicurso: { atividadeId }, concluidoEm: { not: null } },
      select: { familiaId: true, concluidoEm: true },
    });
    for (const c of concluidos) {
      await this.prisma.preOcupacaoAtividadeParticipante.updateMany({
        where: { atividadeId, familiaId: c.familiaId, status: 'FALTOU', reposicaoEm: null },
        data: { reposicaoEm: c.concluidoEm, reposicaoPor: 'Minicurso' },
      });
    }
  }

  // ─── Helpers de isolamento de tenant ────────────────────────────────────────
  // PreOcupacaoAtividadeParticipante/Anexo não têm tenantId próprio — o isolamento
  // é garantido validando a Atividade (que tem tenantId) ANTES de qualquer
  // consulta que use o atividadeId já verificado.

  private async getAtividadeOrThrow(tenantId: string, atividadeId: string) {
    const atividade = await this.prisma.preOcupacaoAtividade.findFirst({ where: { id: atividadeId, tenantId } });
    if (!atividade) throw new NotFoundException('Sessão não encontrada.');
    return atividade;
  }

  private async getParticipanteOrThrow(tenantId: string, atividadeId: string, familiaId: string) {
    await this.getAtividadeOrThrow(tenantId, atividadeId);
    const participante = await this.prisma.preOcupacaoAtividadeParticipante.findUnique({
      where: { atividadeId_familiaId: { atividadeId, familiaId } },
    });
    if (!participante) throw new NotFoundException('Família não é participante desta sessão.');
    return participante;
  }
}
