import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Logger } from '../logger';
import { PrismaService } from '../prisma/prisma.service';
import { FamiliasService } from './familias.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { MessagingService } from '../messaging/messaging.service';

type UsuarioGrupo = { id: string; tenantId: string; role?: string; nome?: string | null; apelido?: string | null };
import type { WhatsappUnofficialService } from '../whatsapp-unofficial/whatsapp-unofficial.service';
import { chaveTelefone, cruzarGruposComFamilias, PessoaFamilia } from './grupos-whatsapp.util';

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
    private readonly audit: AuditService,
    private readonly messaging: MessagingService,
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

    const { familias, pessoas } = await this.carregarFamilias(tenantId);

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
      familiasSemGrupo: familias
        .filter((f) => !gruposPorFamilia.has(f.id))
        .map((f) => ({ ...resumoFamilia(f), telefones: pessoas.filter((p) => p.familiaId === f.id).map((p) => ({ telefone: p.telefone, pessoa: p.nomePessoa })) })),
      familiasEmVariosGrupos: familias
        .filter((f) => (gruposPorFamilia.get(f.id)?.length ?? 0) > 1)
        .map((f) => ({ ...resumoFamilia(f), grupos: gruposPorFamilia.get(f.id)!.map((id) => nomeGrupo.get(id) ?? id) })),
    };
  }

  /** Famílias (não inativas) e todos os telefones do cadastro de cada uma. */
  private async carregarFamilias(tenantId: string) {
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
    return { familias, pessoas };
  }

  /** Sessão conectada a usar: a pedida (se conectada) ou a primeira conectada do tenant. */
  private async sessaoConectada(tenantId: string, sessionId?: string) {
    const s = await this.prisma.whatsappUnofficialSession.findFirst({
      where: { tenantId, status: 'CONNECTED', ...(sessionId ? { id: sessionId } : {}) },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!s) throw new BadRequestException('Nenhum WhatsApp Light conectado.');
    return s.id;
  }

  /**
   * Mensagens de um grupo para a tela de chat.
   * - sem filtro: as 100 mais recentes;
   * - `antes` (ISO): 100 anteriores a essa data (rolar para cima);
   * - `alteradasDesde` (ISO): novas ou alteradas (reação/edição/apagada) — atualização automática.
   */
  async mensagens(
    tenantId: string,
    groupJid: string,
    opts: { sessionId?: string; antes?: string; alteradasDesde?: string },
  ) {
    if (!groupJid?.endsWith('@g.us')) throw new BadRequestException('Grupo inválido.');
    const sessionId = await this.sessaoConectada(tenantId, opts.sessionId);
    const base = { tenantId, sessionId, groupJid };
    const LIMITE = 100;

    let rows: Awaited<ReturnType<typeof this.prisma.waGroupMessage.findMany>>;
    if (opts.alteradasDesde) {
      rows = await this.prisma.waGroupMessage.findMany({
        where: { ...base, atualizadoEm: { gt: new Date(opts.alteradasDesde) } },
        orderBy: { timestamp: 'asc' },
        take: 500,
      });
    } else {
      rows = await this.prisma.waGroupMessage.findMany({
        where: { ...base, ...(opts.antes ? { timestamp: { lt: new Date(opts.antes) } } : {}) },
        orderBy: { timestamp: 'desc' },
        take: LIMITE,
      });
      rows.reverse();
    }

    const { familias, pessoas } = await this.carregarFamilias(tenantId);
    const numeroFamilia = new Map(familias.map((f) => [f.id, f.numero]));
    const porChave = new Map<string, PessoaFamilia>();
    for (const p of pessoas) {
      const k = chaveTelefone(p.telefone);
      if (k && !porChave.has(k)) porChave.set(k, p);
    }
    const quem = (telefone: string | null) => {
      const k = chaveTelefone(telefone);
      const p = k ? porChave.get(k) : undefined;
      return p ? { familiaId: p.familiaId, familiaNumero: numeroFamilia.get(p.familiaId) ?? null, nome: p.nomePessoa } : null;
    };

    const ultimaAlteracao = rows.reduce<Date | null>(
      (max, r) => (!max || r.atualizadoEm > max ? r.atualizadoEm : max),
      null,
    );

    return {
      sessionId,
      temMaisAntigas: !opts.alteradasDesde && rows.length === LIMITE,
      ultimaAlteracao: ultimaAlteracao?.toISOString() ?? null,
      mensagens: rows.map((r) => ({
        id: r.id,
        messageId: r.messageId,
        fromMe: r.fromMe,
        senderPhone: r.senderPhone,
        senderName: r.senderName,
        familia: r.fromMe ? null : quem(r.senderPhone),
        type: r.type,
        text: r.deletedAt ? null : r.text,
        mediaUrl: r.deletedAt ? null : r.mediaUrl,
        mimeType: r.mimeType,
        fileName: r.fileName,
        quotedMessageId: r.quotedMessageId,
        quotedText: r.quotedText,
        quotedSender: r.quotedSender,
        reactions: r.reactions,
        // Quem reagiu, já cruzado com o cadastro das famílias (para ver o engajamento).
        reacoes: Object.entries((r.reactions as Record<string, { emoji: string; nome: string | null; em?: string }> | null) ?? {}).map(
          ([chave, v]) => {
            const telefone = chave === 'eu' ? null : chave.endsWith('@s.whatsapp.net') ? chave.split('@')[0].split(':')[0] : null;
            return {
              emoji: v.emoji,
              nome: v.nome,
              em: v.em ?? null,
              eu: chave === 'eu',
              telefone,
              familia: telefone ? quem(telefone) : null,
            };
          },
        ),
        editedAt: r.editedAt,
        deletedAt: r.deletedAt,
        sentByName: r.sentByName,
        encaminhada: r.encaminhada,
        timestamp: r.timestamp,
      })),
    };
  }

  private remetente(user: { id: string; nome?: string | null; apelido?: string | null }) {
    return { userId: user.id, nome: user.apelido || user.nome || null };
  }

  private bloquearConsulta(user: { role?: string }) {
    if (user.role === 'PARTNER') throw new ForbiddenException('Seu perfil só pode consultar os grupos.');
  }

  private async auditar(user: { id: string; tenantId: string }, action: AuditAction, rowId: string, metadata: Record<string, any>) {
    await this.audit.log({ tenantId: user.tenantId, userId: user.id, action, resourceType: 'WaGroupMessage', resourceId: rowId, metadata });
  }

  async enviar(user: UsuarioGrupo, body: { sessionId?: string; groupJid: string; texto: string }) {
    this.bloquearConsulta(user);
    const texto = String(body.texto ?? '').trim();
    if (!texto) throw new BadRequestException('Escreva a mensagem.');
    if (texto.length > 4000) throw new BadRequestException('Mensagem muito longa (máximo 4.000 caracteres).');
    const sessionId = await this.sessaoConectada(user.tenantId, body.sessionId);
    const unofficial = await this.getUnofficialService();
    const row = await unofficial.sendGroupMessage(sessionId, body.groupJid, { kind: 'text', text: texto }, this.remetente(user));
    await this.auditar(user, 'PRE_OCUPACAO_GRUPO_ENVIAR_MENSAGEM', row.id, { groupJid: body.groupJid, tipo: 'text' });
    return { id: row.id };
  }

  /** Áudio gravado na tela, foto, vídeo ou arquivo. Áudio vai como AAC (o ogg/opus de voz não baixava). */
  async enviarArquivo(
    user: UsuarioGrupo,
    body: { sessionId?: string; groupJid: string; legenda?: string; audio?: string },
    file: { buffer: Buffer; mimetype?: string; originalname?: string; size?: number } | undefined,
  ) {
    this.bloquearConsulta(user);
    if (!file?.buffer?.length) throw new BadRequestException('Arquivo não enviado.');
    const sessionId = await this.sessaoConectada(user.tenantId, body.sessionId);
    const unofficial = await this.getUnofficialService();
    const mime = String(file.mimetype || 'application/octet-stream').toLowerCase();
    const nome = String(file.originalname || 'arquivo').trim() || 'arquivo';
    const legenda = String(body.legenda ?? '').trim().slice(0, 1000) || undefined;
    const remetente = this.remetente(user);

    let row;
    if (body.audio === '1' || mime.startsWith('audio/')) {
      const m4a = await this.messaging.convertToAacM4a(file.buffer);
      row = await unofficial.sendGroupMessage(sessionId, body.groupJid, { kind: 'audio', buffer: m4a, mimetype: 'audio/mp4' }, remetente);
    } else if (mime.startsWith('image/') && !mime.includes('svg')) {
      row = await unofficial.sendGroupMessage(sessionId, body.groupJid, { kind: 'image', buffer: file.buffer, mimetype: mime, caption: legenda }, remetente);
    } else if (mime.startsWith('video/')) {
      row = await unofficial.sendGroupMessage(sessionId, body.groupJid, { kind: 'video', buffer: file.buffer, mimetype: mime, caption: legenda }, remetente);
    } else {
      row = await unofficial.sendGroupMessage(
        sessionId,
        body.groupJid,
        { kind: 'document', buffer: file.buffer, mimetype: mime, fileName: nome, caption: legenda },
        remetente,
      );
    }
    await this.auditar(user, 'PRE_OCUPACAO_GRUPO_ENVIAR_MENSAGEM', row.id, { groupJid: body.groupJid, tipo: row.type });
    return { id: row.id };
  }

  async editar(user: UsuarioGrupo, id: string, texto: string) {
    this.bloquearConsulta(user);
    const t = String(texto ?? '').trim();
    if (!t) throw new BadRequestException('Escreva a mensagem.');
    const unofficial = await this.getUnofficialService();
    const row = await unofficial.changeGroupMessage(user.tenantId, id, { kind: 'edit', text: t });
    await this.auditar(user, 'PRE_OCUPACAO_GRUPO_EDITAR_MENSAGEM', row.id, { groupJid: row.groupJid });
    return { id: row.id };
  }

  async apagar(user: UsuarioGrupo, id: string) {
    this.bloquearConsulta(user);
    const unofficial = await this.getUnofficialService();
    const row = await unofficial.changeGroupMessage(user.tenantId, id, { kind: 'delete' });
    await this.auditar(user, 'PRE_OCUPACAO_GRUPO_APAGAR_MENSAGEM', row.id, { groupJid: row.groupJid });
    return { id: row.id };
  }

  /** Confere que o telefone é mesmo de alguém da família (titular ou participante). */
  private async telefoneDaFamilia(tenantId: string, familiaId: string, telefone: string) {
    const { familias, pessoas } = await this.carregarFamilias(tenantId);
    const familia = familias.find((f) => f.id === familiaId);
    if (!familia) throw new BadRequestException('Família não encontrada.');
    const k = chaveTelefone(telefone);
    const pessoa = pessoas.find((p) => p.familiaId === familiaId && chaveTelefone(p.telefone) === k);
    if (!k || !pessoa) throw new BadRequestException('Esse telefone não é de ninguém do cadastro da família.');
    return { familia, pessoa };
  }

  async incluirNoGrupo(user: UsuarioGrupo, body: { sessionId?: string; groupJid: string; familiaId: string; telefone: string }) {
    this.bloquearConsulta(user);
    const { familia, pessoa } = await this.telefoneDaFamilia(user.tenantId, body.familiaId, body.telefone);
    const sessionId = await this.sessaoConectada(user.tenantId, body.sessionId);
    const unofficial = await this.getUnofficialService();
    const r = await unofficial.addToGroup(sessionId, body.groupJid, pessoa.telefone);
    await this.audit.log({
      tenantId: user.tenantId,
      userId: user.id,
      action: 'PRE_OCUPACAO_GRUPO_INCLUIR_PESSOA',
      resourceType: 'PreOcupacaoFamilia',
      resourceId: familia.id,
      metadata: { groupJid: body.groupJid, familiaNumero: familia.numero, pessoa: pessoa.nomePessoa, resultado: r.resultado, detalhe: r.detalhe },
    });
    return r;
  }

  /** Para quem o WhatsApp não deixa incluir (privacidade): manda o link do grupo no privado. */
  async enviarConvite(user: UsuarioGrupo, body: { sessionId?: string; groupJid: string; familiaId: string; telefone: string; nomeGrupo?: string }) {
    this.bloquearConsulta(user);
    const { familia, pessoa } = await this.telefoneDaFamilia(user.tenantId, body.familiaId, body.telefone);
    const sessionId = await this.sessaoConectada(user.tenantId, body.sessionId);
    const unofficial = await this.getUnofficialService();
    const link = await unofficial.groupInviteLink(sessionId, body.groupJid);
    const primeiroNome = pessoa.nomePessoa.split(/\s+/)[0] ?? '';
    const grupo = body.nomeGrupo?.trim() ? ` "${body.nomeGrupo.trim()}"` : '';
    const texto = `Olá${primeiroNome ? `, ${primeiroNome}` : ''}! Este é o link para entrar no grupo${grupo} do seu condomínio. É por ele que mandamos os avisos importantes:\n${link}`;
    await unofficial.sendText(sessionId, pessoa.telefone, texto);
    await this.audit.log({
      tenantId: user.tenantId,
      userId: user.id,
      action: 'PRE_OCUPACAO_GRUPO_ENVIAR_CONVITE',
      resourceType: 'PreOcupacaoFamilia',
      resourceId: familia.id,
      metadata: { groupJid: body.groupJid, familiaNumero: familia.numero, pessoa: pessoa.nomePessoa },
    });
    return { enviado: true };
  }

  /**
   * Encaminha uma mensagem do chat para um ou mais grupos, com o selo "Encaminhada".
   * Mídia é baixada da cópia guardada no CRM e reenviada; áudio vai em AAC.
   */
  async encaminhar(user: UsuarioGrupo, body: { sessionId?: string; mensagemId: string; groupJids: string[] }) {
    this.bloquearConsulta(user);
    const destinos = [...new Set((body.groupJids ?? []).filter((g) => typeof g === 'string' && g.endsWith('@g.us')))];
    if (!destinos.length) throw new BadRequestException('Escolha pelo menos um grupo.');
    if (destinos.length > 20) throw new BadRequestException('Escolha no máximo 20 grupos por vez.');
    const msg = await this.prisma.waGroupMessage.findFirst({ where: { id: body.mensagemId, tenantId: user.tenantId } });
    if (!msg) throw new BadRequestException('Mensagem não encontrada.');
    if (msg.deletedAt) throw new BadRequestException('Mensagem apagada não pode ser encaminhada.');

    type Conteudo = Parameters<WhatsappUnofficialService['sendGroupMessage']>[2];
    let conteudo: Conteudo;
    if (msg.type === 'text' || msg.type === 'edited' || !msg.mediaUrl) {
      if (!msg.text?.trim()) throw new BadRequestException('Essa mensagem não tem conteúdo para encaminhar.');
      conteudo = { kind: 'text', text: msg.text };
    } else {
      const resp = await fetch(msg.mediaUrl);
      if (!resp.ok) throw new BadRequestException('Não foi possível baixar o arquivo dessa mensagem para encaminhar.');
      const buffer = Buffer.from(await resp.arrayBuffer());
      const mime = msg.mimeType || resp.headers.get('content-type') || 'application/octet-stream';
      const legenda = msg.text?.trim() || undefined;
      if (msg.type === 'audio') conteudo = { kind: 'audio', buffer: await this.messaging.convertToAacM4a(buffer), mimetype: 'audio/mp4' };
      else if (msg.type === 'image') conteudo = { kind: 'image', buffer, mimetype: mime, caption: legenda };
      else if (msg.type === 'video') conteudo = { kind: 'video', buffer, mimetype: mime, caption: legenda };
      else if (msg.type === 'sticker') conteudo = { kind: 'sticker', buffer, mimetype: mime };
      else conteudo = { kind: 'document', buffer, mimetype: mime, fileName: msg.fileName || 'arquivo', caption: legenda };
    }

    const sessionId = await this.sessaoConectada(user.tenantId, body.sessionId);
    const unofficial = await this.getUnofficialService();
    const resultados: { groupJid: string; ok: boolean; erro?: string }[] = [];
    for (const [i, groupJid] of destinos.entries()) {
      // Intervalo curto entre os envios para não parecer disparo em massa.
      if (i > 0) await new Promise((r) => setTimeout(r, 1500));
      try {
        const row = await unofficial.sendGroupMessage(sessionId, groupJid, conteudo, this.remetente(user), { encaminhada: true });
        await this.auditar(user, 'PRE_OCUPACAO_GRUPO_ENCAMINHAR_MENSAGEM', row.id, { de: msg.groupJid, para: groupJid, original: msg.id });
        resultados.push({ groupJid, ok: true });
      } catch (e: any) {
        resultados.push({ groupJid, ok: false, erro: e?.message ?? 'erro' });
      }
    }
    return { resultados };
  }
}
