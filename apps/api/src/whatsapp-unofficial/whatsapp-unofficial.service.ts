import { Injectable, OnModuleDestroy, BadRequestException } from '@nestjs/common';
import makeWASocket, { WASocket, DisconnectReason, downloadMediaMessage, generateMessageID, WAMessageUpdate } from '@whiskeysockets/baileys';
import { initAuthCreds, BufferJSON, Browsers, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import { Prisma } from '@prisma/client';
import pino from 'pino';
import * as QRCode from 'qrcode';
import OpenAI from 'openai';
import { v2 as cloudinary } from 'cloudinary';
import { Readable } from 'stream';
import { Logger } from '../logger';
import { registrarAvisoEntregaQuestionario } from '../pre-ocupacao/questionario-entrega.util';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { upsertLeadFromWhatsapp, telefoneKeyFrom, findOrCreateLeadByPhone } from '../whatsapp/lead-upsert.helper';
import { resolveAiModel } from '../ai/resolve-ai-model';
import { LimitsService } from '../plans/limits.service';
import { LimitExceededException } from '../plans/usage.service';
import { WhatsappService } from '../secretary/whatsapp.service';
import { userWantsEvent, recordUserNotice } from '../users/notification-prefs.helper';
import {
  computeAuthStatePrune,
  isContactScopedAuthKey,
  preKeyIdOf,
  type AuthStatePruneOpts,
  type AuthStatePruneResult,
} from './auth-state-prune.util';
import { autorDaReacao, jidSemAparelho, juntarReacoes, type MapaReacoes } from './group-reactions.util';
import { lidDaConversa, mesmoTelefone } from './destino-envio.util';

const logger = new Logger('WhatsappUnofficialService');

// Tipos que não representam intenção do lead — não acionam IA nem criam lead de campanha
const SILENT_INBOUND_TYPES = new Set(['sticker', 'poll', 'system', 'unknown', 'edited']);

const WA_LIGHT_CHANNELS = ['whatsapp.unofficial.in', 'whatsapp.unofficial.out'];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Contexto de uma importação de histórico em andamento (por sessão).
// O handler `messaging-history.set` só persiste mensagens quando há um contexto ativo,
// atribuindo cada mensagem ao lead dono do `remoteJid` e deduplicando por `key.id`.
export interface WaGroupMember {
  jid: string;
  telefone: string | null;
  nomeWhatsapp: string | null;
  admin: boolean;
  souEu: boolean;
}

export interface WaGroupInfo {
  id: string;
  nome: string;
  descricao: string | null;
  somenteAdminsFalam: boolean;
  souAdmin: boolean;
  membros: WaGroupMember[];
}

interface HistoryImportCtx {
  tenantId: string;
  jidToLead: Map<string, { leadId: string; knownKeyIds: Set<string> }>;
  inserted: number;
  processMedia: boolean;
  since?: Date;          // se definido, ignora msgs com timestamp anterior a esta data
  minTsThisPage: number; // menor timestamp visto na página atual (para avanço de âncora)
  minKeyThisPage: any;   // key da msg mais antiga da página atual
  // Só usado pelo sync automático (handleAutoHistorySync): quando true, mensagens
  // inbound reais marcam o lead como conversaAberta (pendente de revisão manual).
  // O backfill manual por lead (fetchMessageHistory) nunca seta isso.
  flagOpen?: boolean;
  openLeadIds?: Set<string>;
}

// ── Extrator de texto/tipo de mensagens Baileys ───────────────────────────────

// Desembrulha os tipos container do WhatsApp (visualização única, temporárias, documento com legenda).
// Aninhados (ex.: ephemeral > viewOnceV2) são resolvidos em loop.
function unwrapBaileysMessage(msgContent: any): any {
  let cur = msgContent || {};
  for (let i = 0; i < 5; i++) {
    const next =
      cur.viewOnceMessage?.message ||
      cur.viewOnceMessageV2?.message ||
      cur.viewOnceMessageV2Extension?.message ||
      cur.ephemeralMessage?.message ||
      cur.documentWithCaptionMessage?.message;
    if (!next) break;
    cur = next;
  }
  return cur;
}

// Edição (protocolMessage type 14) ou "apagar para todos" (type 0) apontando pra
// mensagem original via `key.id`. Aceita também o formato envelopado `editedMessage.message`.
function extractEditOrRevoke(
  msgContent: any,
): { kind: 'edit'; targetId: string; text: string } | { kind: 'revoke'; targetId: string } | null {
  let inner = unwrapBaileysMessage(msgContent);
  if (inner?.editedMessage?.message) inner = inner.editedMessage.message;
  const pm = inner?.protocolMessage;
  const targetId: string | undefined = pm?.key?.id;
  if (!pm || !targetId) return null;
  const pmType = Number(pm.type);
  if (pmType === 0) return { kind: 'revoke', targetId };
  if (pmType === 14 && pm.editedMessage) {
    const { text } = extractBaileysText(pm.editedMessage);
    return { kind: 'edit', targetId, text };
  }
  return null;
}

function extractBaileysText(msgContent: any): { type: string; text: string } {
  if (!msgContent) return { type: 'unknown', text: '[MENSAGEM]' };

  const inner = unwrapBaileysMessage(msgContent);

  if (inner.conversation) return { type: 'text', text: inner.conversation };
  if (inner.extendedTextMessage?.text) return { type: 'text', text: inner.extendedTextMessage.text };
  if (inner.imageMessage) return { type: 'image', text: inner.imageMessage.caption || '[IMAGEM]' };
  if (inner.videoMessage) return { type: 'video', text: inner.videoMessage.caption || '[VÍDEO]' };
  if (inner.ptvMessage) return { type: 'video', text: '[VÍDEO]' }; // vídeo-bolinha (recado em vídeo)
  if (inner.audioMessage) return { type: 'audio', text: '[ÁUDIO]' };
  if (inner.documentMessage) return { type: 'document', text: inner.documentMessage.fileName || '[DOCUMENTO]' };
  if (inner.stickerMessage) return { type: 'sticker', text: '[STICKER]' };
  if (inner.locationMessage) return { type: 'location', text: '[LOCALIZAÇÃO]' };
  if (inner.contactMessage) return { type: 'contact', text: `[CONTATO: ${inner.contactMessage.displayName || ''}]` };
  if (inner.reactionMessage) return { type: 'reaction', text: `[REAÇÃO: ${inner.reactionMessage.text || ''}]` };
  if (inner.buttonsResponseMessage) return { type: 'text', text: inner.buttonsResponseMessage.selectedDisplayText || '[RESPOSTA]' };
  if (inner.listResponseMessage) return { type: 'text', text: inner.listResponseMessage.title || '[RESPOSTA LISTA]' };
  if (inner.templateButtonReplyMessage) return { type: 'text', text: inner.templateButtonReplyMessage.selectedDisplayText || '[RESPOSTA]' };
  if (inner.pollUpdateMessage) return { type: 'poll', text: '[VOTAÇÃO]' };
  if (inner.pollCreationMessage || inner.pollCreationMessageV2 || inner.pollCreationMessageV3) {
    const question = inner.pollCreationMessage?.name || inner.pollCreationMessageV2?.name || inner.pollCreationMessageV3?.name || '';
    return { type: 'poll', text: `[ENQUETE: ${question}]` };
  }
  if (inner.editedMessage) {
    const edited = inner.editedMessage.message;
    const extracted = extractBaileysText(edited);
    return { type: 'edited', text: extracted.text };
  }

  // Mensagens de sistema do protocolo WhatsApp — não representam intenção do lead
  if (inner.protocolMessage) {
    const descriptions: Record<number, string> = {
      0: '[Mensagem apagada pelo remetente]',
      3: '[Sincronização de histórico]',
      4: '[Mensagens temporárias atualizadas]',
      14: '[Chave de criptografia atualizada]',
    };
    const desc = descriptions[inner.protocolMessage.type] ?? '[Mensagem de sistema]';
    return { type: 'system', text: desc };
  }
  if (inner.senderKeyDistributionMessage || (inner as any).senderKeyDistributionMessageWithIdentity) {
    return { type: 'system', text: '[Protocolo de criptografia]' };
  }
  if (inner.callLogMessage) {
    const missed = inner.callLogMessage.callResult === 'MISSED';
    return { type: 'system', text: missed ? '[Chamada perdida]' : '[Chamada de voz]' };
  }

  // Formatos mais novos/raros do WhatsApp
  if (inner.liveLocationMessage) return { type: 'location', text: '[LOCALIZAÇÃO]' };
  if (inner.contactsArrayMessage) return { type: 'contact', text: '[CONTATOS]' };
  if (inner.lottieStickerMessage) return { type: 'unknown', text: '[Figurinha animada]' };
  if (inner.eventMessage) return { type: 'unknown', text: `[EVENTO: ${inner.eventMessage.name || ''}]` };
  if (inner.groupInviteMessage) return { type: 'text', text: '[Convite de grupo]' };
  if (inner.productMessage) return { type: 'text', text: '[Produto compartilhado]' };
  const rich = inner.interactiveMessage?.body?.text || inner.templateMessage?.hydratedTemplate?.hydratedContentText
    || inner.buttonsMessage?.contentText || inner.listMessage?.description;
  if (rich) return { type: 'text', text: rich };
  // Fixar mensagem / manter no chat / mensagem vazia: só protocolo, sem conteúdo para o atendimento
  if (inner.pinInChatMessage || inner.keepInChatMessage) return { type: 'system', text: '[Mensagem de sistema]' };
  const keys = Object.keys(inner).filter((k) => k !== 'messageContextInfo');
  if (keys.length === 0) return { type: 'system', text: '[Mensagem de sistema]' };

  // Registra o tipo real para podermos tratá-lo da próxima vez
  logger.warn(`Mensagem WhatsApp Light não reconhecida — tipos: ${keys.join(', ')}`);
  return { type: 'unknown', text: '[Mensagem não reconhecida]' };
}

// Mapeia o enum de ACK do Baileys (proto.WebMessageInfo.Status) para os 3 estados
// exibidos na UI (check simples / duplo cinza / duplo azul).
// ERROR=0, PENDING=1, SERVER_ACK=2, DELIVERY_ACK=3, READ=4, PLAYED=5
function mapBaileysAckToStatus(rawStatus: number): 'SENT' | 'DELIVERED' | 'READ' | null {
  if (rawStatus === 1 || rawStatus === 2) return 'SENT';
  if (rawStatus === 3) return 'DELIVERED';
  if (rawStatus === 4 || rawStatus === 5) return 'READ';
  return null; // ERROR (0) ou valor desconhecido
}

function statusRank(status: string | null | undefined): number {
  if (status === 'READ') return 3;
  if (status === 'DELIVERED') return 2;
  if (status === 'SENT') return 1;
  return 0;
}

function digitsOnly(value: string | null | undefined) {
  return String(value || '').replace(/\D/g, '');
}

function phoneFromJid(jid: string | null | undefined): string | null {
  if (!jid) return null;
  if (!jid.includes('@s.whatsapp.net') && !jid.includes('@c.us')) return null;
  const phone = digitsOnly(jid.split('@')[0].split(':')[0]);
  return phone || null;
}

function lidFromJid(jid: string | null | undefined): string | null {
  if (!jid?.endsWith('@lid')) return null;
  const lid = jid.split('@')[0].split(':')[0];
  return lid || null;
}

function phoneMatchSuffix(value: string) {
  const digits = digitsOnly(value);
  if (digits.length >= 11) return digits.slice(-11);
  if (digits.length >= 9) return digits.slice(-9);
  return digits;
}

function nameTokens(value: string | null | undefined) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.replace(/[^a-z0-9]/g, ''))
    .filter((token) => token.length >= 4);
}

function namesLookRelated(a: string | null | undefined, b: string | null | undefined) {
  const aTokens = nameTokens(a);
  const bTokens = nameTokens(b);
  if (aTokens.length === 0 || bTokens.length === 0) return false;
  return aTokens.some((aToken) =>
    bTokens.some((bToken) => aToken.startsWith(bToken) || bToken.startsWith(aToken)),
  );
}

// ── Auth state persistido no banco ───────────────────────────────────────────
//
// Guarda credenciais + chaves do protocolo Signal (Baileys) por sessão. O objeto
// `keys` acumula pre-keys, sessões e sender-keys por contato — sem poda, cresce
// sem limite pelo tempo de vida da sessão (uma sessão ativa há meses acumula
// dezenas de milhares de chaves, vários MB — foi a causa raiz de um vazamento de
// memória em produção: toda mensagem trocada reserializava e regravava o blob
// INTEIRO). Duas defesas:
//
//   1. Persistência incremental (applyAuthStatePatch): cada set()/saveCreds()
//      grava só o delta via jsonb_set/#- no Postgres — nunca mais o objeto
//      `keys` inteiro, mesmo que ele já tenha milhares de entradas.
//   2. Poda periódica (pruneNow / pruneAuthStateInDb, chamada 1x/dia pelo
//      WaAuthPruneWorker — ver pruneAllSessions): remove pre-keys já
//      consumidas (mantém sempre as AUTH_STATE_MAX_PREKEYS mais recentes — o
//      protocolo só usa cada pre-key uma vez) e sessões/sender-keys de
//      contatos sem atividade há mais de AUTH_STATE_PRUNE_INACTIVE_DAYS dias.
//      NUNCA remove sessão/sender-key com atividade recente. Se o contato
//      nunca teve timestamp registrado (dado anterior a este fix), a primeira
//      poda só grava "ativo agora" — nunca remove sem antes ter um histórico.

const AUTH_STATE_MAX_PREKEYS = Number(process.env.WA_AUTH_MAX_PREKEYS || 1000);
const AUTH_STATE_PRUNE_INACTIVE_DAYS = Number(process.env.WA_AUTH_PRUNE_INACTIVE_DAYS || 90);
const AUTH_STATE_PRUNE_CHUNK_SIZE = 200;

type AuthStatePatch = {
  creds?: any;
  upsertKeys?: Record<string, any>;
  deleteKeys?: string[];
  touchMeta?: Record<string, number>;
};

// Monta a expressão SQL do patch incremental — só o delta desta chamada entra no
// jsonb_set/#-, nunca o objeto `keys`/`meta` inteiro.
function buildAuthStatePatchExpr(patch: AuthStatePatch) {
  let expr = Prisma.sql`coalesce("authStateJson", '{}'::jsonb)`;

  if (patch.creds !== undefined) {
    expr = Prisma.sql`jsonb_set(${expr}, '{creds}', ${JSON.stringify(patch.creds)}::jsonb, true)`;
  }
  if (patch.upsertKeys && Object.keys(patch.upsertKeys).length > 0) {
    expr = Prisma.sql`jsonb_set(${expr}, '{keys}', coalesce((${expr})->'keys', '{}'::jsonb) || ${JSON.stringify(patch.upsertKeys)}::jsonb, true)`;
  }
  if (patch.deleteKeys && patch.deleteKeys.length > 0) {
    for (const k of patch.deleteKeys) {
      expr = Prisma.sql`(${expr}) #- ARRAY['keys', ${k}]::text[]`;
    }
  }
  if (patch.touchMeta && Object.keys(patch.touchMeta).length > 0) {
    // path de 2 níveis: jsonb_set só cria o ÚLTIMO elemento faltante do path —
    // se 'meta' também não existir ainda, a chamada vira no-op. Por isso
    // garante 'meta' como objeto primeiro, e só então seta 'lastUsedAt' nele.
    expr = Prisma.sql`jsonb_set(
      ${expr},
      '{meta}',
      jsonb_set(
        coalesce((${expr})->'meta', '{}'::jsonb),
        '{lastUsedAt}',
        coalesce((${expr})->'meta'->'lastUsedAt', '{}'::jsonb) || ${JSON.stringify(patch.touchMeta)}::jsonb,
        true
      ),
      true
    )`;
  }
  return expr;
}

async function applyAuthStatePatch(prisma: PrismaService, sessionId: string, patch: AuthStatePatch) {
  const hasChange =
    patch.creds !== undefined ||
    !!(patch.upsertKeys && Object.keys(patch.upsertKeys).length) ||
    !!(patch.deleteKeys && patch.deleteKeys.length) ||
    !!(patch.touchMeta && Object.keys(patch.touchMeta).length);
  if (!hasChange) return;

  const expr = buildAuthStatePatchExpr(patch);
  await prisma.$executeRaw`UPDATE whatsapp_unofficial_sessions SET "authStateJson" = ${expr} WHERE id = ${sessionId}`;
}

// Poda direto no banco — usada para sessões sem socket vivo neste processo
// (status DISCONNECTED, ou vivas em outra réplica). Lê o blob atual do banco,
// decide o que remover e aplica via applyAuthStatePatch (nunca reescreve o
// blob inteiro, mesmo estando podando milhares de chaves de uma vez — em
// lotes de AUTH_STATE_PRUNE_CHUNK_SIZE).
async function pruneAuthStateInDb(
  prisma: PrismaService,
  sessionId: string,
  opts?: AuthStatePruneOpts,
): Promise<AuthStatePruneResult> {
  const row = await prisma.whatsappUnofficialSession.findUnique({
    where: { id: sessionId },
    select: { authStateJson: true },
  });
  const blob = (row?.authStateJson as any) ?? {};
  const keys: Record<string, any> = blob.keys ?? {};
  const lastUsedAt: Record<string, number> = blob.meta?.lastUsedAt ?? {};

  const { toDelete, seedMeta } = computeAuthStatePrune(keys, lastUsedAt, {
    maxPreKeys: opts?.maxPreKeys ?? AUTH_STATE_MAX_PREKEYS,
    inactiveDays: opts?.inactiveDays ?? AUTH_STATE_PRUNE_INACTIVE_DAYS,
  });

  let deletedPreKeys = 0;
  let deletedSessions = 0;
  for (const k of toDelete) {
    if (preKeyIdOf(k) !== null) deletedPreKeys++;
    else deletedSessions++;
  }

  for (let i = 0; i < toDelete.length; i += AUTH_STATE_PRUNE_CHUNK_SIZE) {
    await applyAuthStatePatch(prisma, sessionId, { deleteKeys: toDelete.slice(i, i + AUTH_STATE_PRUNE_CHUNK_SIZE) });
  }
  if (Object.keys(seedMeta).length > 0) {
    await applyAuthStatePatch(prisma, sessionId, { touchMeta: seedMeta });
  }

  return { deletedPreKeys, deletedSessions };
}

async function useDatabaseAuthState(prisma: PrismaService, sessionId: string) {
  const row = await prisma.whatsappUnofficialSession.findUnique({
    where: { id: sessionId },
    select: { authStateJson: true },
  });

  const stored = (row?.authStateJson as any) ?? {};
  const creds = stored.creds
    ? JSON.parse(JSON.stringify(stored.creds), BufferJSON.reviver)
    : initAuthCreds();
  const keys: Record<string, any> = { ...(stored.keys ?? {}) };
  const lastUsedAt: Record<string, number> = { ...(stored.meta?.lastUsedAt ?? {}) };

  const persistCreds = async () => {
    await applyAuthStatePatch(prisma, sessionId, {
      creds: JSON.parse(JSON.stringify(creds, BufferJSON.replacer)),
    });
  };

  // Poda o estado LIVE em memória desta sessão (socket conectado neste
  // processo) — mantém `keys`/`lastUsedAt` locais em sincronia com o que é
  // gravado no banco, para não desalinhar do que o Baileys ainda enxerga.
  const pruneNow = async (opts?: AuthStatePruneOpts): Promise<AuthStatePruneResult> => {
    const { toDelete, seedMeta } = computeAuthStatePrune(keys, lastUsedAt, {
      maxPreKeys: opts?.maxPreKeys ?? AUTH_STATE_MAX_PREKEYS,
      inactiveDays: opts?.inactiveDays ?? AUTH_STATE_PRUNE_INACTIVE_DAYS,
    });

    let deletedPreKeys = 0;
    let deletedSessions = 0;
    for (const k of toDelete) {
      delete keys[k];
      delete lastUsedAt[k];
      if (preKeyIdOf(k) !== null) deletedPreKeys++;
      else deletedSessions++;
    }
    for (const k of Object.keys(seedMeta)) lastUsedAt[k] = seedMeta[k];

    for (let i = 0; i < toDelete.length; i += AUTH_STATE_PRUNE_CHUNK_SIZE) {
      await applyAuthStatePatch(prisma, sessionId, { deleteKeys: toDelete.slice(i, i + AUTH_STATE_PRUNE_CHUNK_SIZE) });
    }
    if (Object.keys(seedMeta).length > 0) {
      await applyAuthStatePatch(prisma, sessionId, { touchMeta: seedMeta });
    }

    return { deletedPreKeys, deletedSessions };
  };

  return {
    state: {
      creds,
      keys: {
        get: async (type: string, ids: string[]) => {
          const data: Record<string, any> = {};
          for (const id of ids) {
            const k = `${type}-${id}`;
            if (keys[k] !== undefined) {
              data[id] = JSON.parse(JSON.stringify(keys[k]), BufferJSON.reviver);
            }
          }
          return data;
        },
        set: async (data: Record<string, Record<string, any>>) => {
          const upsertKeys: Record<string, any> = {};
          const deleteKeys: string[] = [];
          const touchMeta: Record<string, number> = {};

          for (const type in data) {
            for (const id in data[type]) {
              const k = `${type}-${id}`;
              const v = data[type][id];
              if (v != null) {
                const serialized = JSON.parse(JSON.stringify(v, BufferJSON.replacer));
                keys[k] = serialized;
                upsertKeys[k] = serialized;
                if (isContactScopedAuthKey(k)) {
                  const now = Date.now();
                  lastUsedAt[k] = now;
                  touchMeta[k] = now;
                }
              } else {
                delete keys[k];
                delete lastUsedAt[k];
                deleteKeys.push(k);
              }
            }
          }

          // Persistência incremental: grava só o delta desta chamada (nunca o
          // objeto `keys` inteiro, por maior que ele já esteja).
          await applyAuthStatePatch(prisma, sessionId, {
            upsertKeys: Object.keys(upsertKeys).length ? upsertKeys : undefined,
            deleteKeys: deleteKeys.length ? deleteKeys : undefined,
            touchMeta: Object.keys(touchMeta).length ? touchMeta : undefined,
          });
        },
        clear: async () => {
          for (const k in keys) delete keys[k];
          for (const k in lastUsedAt) delete lastUsedAt[k];
          // Reset completo (logout) — evento raro, escrever o blob inteiro aqui
          // é aceitável (é exatamente um estado vazio).
          await prisma.whatsappUnofficialSession.update({
            where: { id: sessionId },
            data: {
              authStateJson: {
                creds: JSON.parse(JSON.stringify(creds, BufferJSON.replacer)),
                keys: {},
                meta: { lastUsedAt: {} },
              },
            },
          });
        },
        transaction: async <T>(code: () => Promise<T>): Promise<T> => code(),
      },
    },
    saveCreds: persistCreds,
    pruneNow,
  };
}

// ── Service ───────────────────────────────────────────────────────────────────

@Injectable()
export class WhatsappUnofficialService implements OnModuleDestroy {
  private sockets = new Map<string, WASocket>();
  private connectedAt = new Map<string, number>();
  private disconnectedAt = new Map<string, number>();
  private manuallyDisconnected = new Set<string>();
  // Mapa LID → phone por sessão (WhatsApp multi-device usa LIDs como ID interno)
  // Ex: { sessionId → Map('95236772601989' → '5513991431834') }
  private lidToPhone = new Map<string, Map<string, string>>();
  // Importações de histórico ativas por sessão (backfill de mensagens antigas)
  private historyImports = new Map<string, HistoryImportCtx>();
  // Mensagens enviadas pelo próprio CRM (Baileys `messageId` pré-gerado → expira em ms epoch, TTL ~5min).
  // Usado pra diferenciar o eco do próprio envio de uma mensagem genuína mandada direto do celular
  // do corretor (mesma conta, outro dispositivo) — ambas chegam com `key.fromMe: true`.
  private recentlySentByCrm = new Map<string, number>();
  // Dedup da janela de catchup (reconexão) — evita reprocessar a mesma mensagem se o
  // WhatsApp reenviar o backlog em múltiplas reconexões seguidas. TTL de processo (não
  // persiste, mas cobre o caso comum de reconexões repetidas em sequência).
  private catchupSeenMsgIds = new Map<string, Set<string>>();
  // Handle do auth-state (Baileys/Signal) da sessão com socket vivo neste processo —
  // usado pela poda periódica pra operar sobre o mesmo estado em memória que o
  // socket enxerga, em vez de reescrever o banco por baixo dele (ver pruneSession).
  private authStates = new Map<string, Awaited<ReturnType<typeof useDatabaseAuthState>>>();

  private updateLidMap(sessionId: string, contacts: Array<{ id: string; lid?: string | null }>) {
    let map = this.lidToPhone.get(sessionId);
    if (!map) { map = new Map(); this.lidToPhone.set(sessionId, map); }
    const newly: Array<[string, string]> = [];
    for (const c of contacts) {
      if (c.lid && c.id.includes('@s.whatsapp.net')) {
        const lid = c.lid.split('@')[0].split(':')[0];
        const phone = c.id.split('@')[0].split(':')[0];
        if (lid && phone && map.get(lid) !== phone) {
          map.set(lid, phone);
          newly.push([lid, phone]);
        }
      }
    }
    if (newly.length) this.persistLidPhoneMap(sessionId, newly);
  }

  private async resolveLidPhone(sessionId: string, lid: string, msg: any): Promise<string | null> {
    const altPhone = phoneFromJid(msg?.key?.remoteJidAlt) ?? phoneFromJid(msg?.key?.participantAlt);
    if (altPhone) {
      this.rememberLidPhone(sessionId, lid, altPhone);
      return altPhone;
    }

    const memoryPhone = this.lidToPhone.get(sessionId)?.get(lid) ?? null;
    if (memoryPhone) return memoryPhone;

    const session = await this.prisma.whatsappUnofficialSession.findUnique({
      where: { id: sessionId },
      select: { authStateJson: true, lidPhoneMapJson: true },
    });

    // Cache persistido (sobrevive a restart do processo) — checado antes do authStateJson
    // porque é a fonte mais barata e mais confiável (populada por resoluções anteriores).
    const persisted = (session?.lidPhoneMapJson as Record<string, string> | null) ?? null;
    const persistedPhone = persisted?.[lid];
    if (persistedPhone) {
      this.rememberLidPhone(sessionId, lid, persistedPhone, { skipPersist: true });
      return persistedPhone;
    }

    const storedKeys = ((session?.authStateJson as any)?.keys ?? {}) as Record<string, any>;
    const pnUser = storedKeys[`lid-mapping-${lid}_reverse`];
    if (typeof pnUser === 'string' && pnUser) {
      const phone = digitsOnly(pnUser);
      if (phone) {
        this.rememberLidPhone(sessionId, lid, phone);
        return phone;
      }
    }

    return null;
  }

  private rememberLidPhone(sessionId: string, lid: string, phone: string, opts?: { skipPersist?: boolean }) {
    let map = this.lidToPhone.get(sessionId);
    if (!map) { map = new Map(); this.lidToPhone.set(sessionId, map); }
    const isNew = map.get(lid) !== phone;
    map.set(lid, phone);
    if (isNew && !opts?.skipPersist) this.persistLidPhoneMap(sessionId, [[lid, phone]]);
  }

  // Grava o mapa LID→telefone no banco (best-effort) pra sobreviver a restart/deploy da API —
  // sem isso, mensagens de contatos de baixa frequência (LID sem remoteJidAlt) somem
  // silenciosamente sempre que o processo reinicia antes de um novo inbound re-popular o cache.
  private async persistLidPhoneMap(sessionId: string, entries: Array<[string, string]>) {
    try {
      const session = await this.prisma.whatsappUnofficialSession.findUnique({
        where: { id: sessionId },
        select: { lidPhoneMapJson: true },
      });
      const current = (session?.lidPhoneMapJson as Record<string, string> | null) ?? {};
      const merged = { ...current };
      for (const [lid, phone] of entries) merged[lid] = phone;
      await this.prisma.whatsappUnofficialSession.update({
        where: { id: sessionId },
        data: { lidPhoneMapJson: merged },
      });
    } catch (e) {
      logger.warn(`Falha ao persistir lidPhoneMapJson (sessão=${sessionId}): ${(e as Error).message}`);
    }
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly limitsService: LimitsService,
    private readonly whatsapp: WhatsappService,
  ) {}

  // Registra um messageId gerado pelo próprio CRM antes do envio, com TTL de ~5min.
  // Faz limpeza oportunista de entradas expiradas a cada chamada (sem setInterval dedicado).
  private rememberSentByCrm(messageId: string) {
    const now = Date.now();
    for (const [id, expiresAt] of this.recentlySentByCrm) {
      if (expiresAt < now) this.recentlySentByCrm.delete(id);
    }
    this.recentlySentByCrm.set(messageId, now + 5 * 60 * 1000);
  }

  async onModuleDestroy() {
    for (const [, socket] of this.sockets) {
      try { socket.end(undefined); } catch {}
    }
  }

  /**
   * Notifica o corretor responsável sobre um lead novo do Light.
   * Entrega inteligente: tenta primeiro pela própria sessão Light que recebeu o lead
   * (cobre tenant sem WhatsApp oficial); se falhar, cai para o WhatsApp oficial (Meta).
   */
  private async notifyResponsibleNewLead(
    tenantId: string,
    assignedUserId: string,
    contactName: string | null | undefined,
    phone: string,
    sessionId: string | null,
  ) {
    const user = await this.prisma.user.findFirst({
      where: { id: assignedUserId, tenantId, ativo: true, whatsappNumber: { not: null } },
      select: { whatsappNumber: true },
    });
    if (!user?.whatsappNumber) return;
    // Respeita a preferência do usuário (tela de Notificações).
    if (!(await userWantsEvent(this.prisma, assignedUserId, 'new_lead'))) return;
    const nome = contactName || phone || 'Novo lead';
    const msg = `🔔 Novo lead chegou: *${nome}*${phone ? `\nWhatsApp: ${phone}` : ''}`;

    // 1) Light primeiro (sessão que recebeu o lead está conectada).
    if (sessionId) {
      try {
        await this.sendText(sessionId, user.whatsappNumber, msg);
        return;
      } catch (e: any) {
        logger.warn(`Notif novo lead via Light falhou, tentando oficial: ${e?.message ?? e}`);
      }
    }

    // 2) Fallback: WhatsApp oficial (Meta).
    const r = await this.whatsapp.sendMessage(user.whatsappNumber, msg, tenantId);

    // 3) Ambos falharam → deixa aviso in-app (sininho) para o responsável.
    if (!r) {
      await recordUserNotice(this.prisma, {
        tenantId,
        userId: assignedUserId,
        kind: 'delivery_failed',
        title: 'Não consegui te avisar de um novo lead',
        body: `${nome}${phone ? ' — ' + phone : ''}`,
      });
    }
  }

  // ── Criação e reconexão ───────────────────────────────────────────────────

  async createSession(tenantId: string, nome: string) {
    const existing = await this.prisma.whatsappUnofficialSession.count({ where: { tenantId } });
    const maxWaSessions = await this.limitsService.resolveLimit(tenantId, 'maxWaSessions');
    if (maxWaSessions >= 0 && existing >= maxWaSessions) {
      throw new LimitExceededException('maxWaSessions', existing, maxWaSessions);
    }
    const session = await this.prisma.whatsappUnofficialSession.create({
      data: { tenantId, nome, status: 'CONNECTING' },
    });
    await this.connect(session.id);
    return session;
  }

  async deleteSession(sessionId: string) {
    this.manuallyDisconnected.add(sessionId);
    this.closeSocket(sessionId);
    this.lidToPhone.delete(sessionId);
    this.disconnectedAt.delete(sessionId);
    this.authStates.delete(sessionId);
    await this.prisma.whatsappUnofficialSession.delete({ where: { id: sessionId } });
  }

  async reconnectAll() {
    const sessions = await this.prisma.whatsappUnofficialSession.findMany({
      where: { status: { in: ['CONNECTED', 'CONNECTING'] } },
      select: { id: true },
    });
    for (const s of sessions) {
      this.connect(s.id).catch((e) =>
        logger.warn(`Falha ao reconectar sessão ${s.id}: ${e?.message}`),
      );
    }
    logger.log(`Reconectando ${sessions.length} sessão(ões) WhatsApp Light`);
  }

  // Poda uma sessão específica. Se o socket estiver vivo neste processo, poda o
  // estado EM MEMÓRIA (mesmo objeto que o Baileys usa) pra manter tudo em
  // sincronia; senão poda direto no banco (sessão desconectada ou viva em outra
  // réplica). Nunca remove chave contact-scoped com atividade recente.
  async pruneSession(sessionId: string, opts?: AuthStatePruneOpts): Promise<AuthStatePruneResult> {
    const live = this.authStates.get(sessionId);
    if (live) return live.pruneNow(opts);
    return pruneAuthStateInDb(this.prisma, sessionId, opts);
  }

  // Roda a poda em TODAS as sessões de TODOS os tenants — chamada 1x/dia pelo
  // WaAuthPruneWorker. O vazamento é estrutural (nasce de como o auth-state é
  // guardado), não de um tenant específico, então a poda cobre todo mundo.
  async pruneAllSessions(opts?: AuthStatePruneOpts): Promise<{ sessions: number } & AuthStatePruneResult> {
    const sessions = await this.prisma.whatsappUnofficialSession.findMany({ select: { id: true } });
    let deletedPreKeys = 0;
    let deletedSessions = 0;

    for (const s of sessions) {
      try {
        const result = await this.pruneSession(s.id, opts);
        deletedPreKeys += result.deletedPreKeys;
        deletedSessions += result.deletedSessions;
        if (result.deletedPreKeys || result.deletedSessions) {
          logger.log(
            `🧹 Poda auth-state sessão=${s.id}: preKeys=${result.deletedPreKeys} sessões=${result.deletedSessions}`,
          );
        }
      } catch (e: any) {
        logger.warn(`Falha ao podar auth-state sessão=${s.id}: ${e?.message}`);
      }
    }

    logger.log(
      `🧹 Poda auth-state concluída: ${sessions.length} sessão(ões), ${deletedPreKeys} pre-keys removidas, ${deletedSessions} sessões de contato removidas`,
    );
    return { sessions: sessions.length, deletedPreKeys, deletedSessions };
  }

  async connect(sessionId: string) {
    if (this.sockets.has(sessionId)) {
      logger.warn(`Sessão ${sessionId} já possui socket ativo — ignorando connect`);
      return;
    }

    const authHandle = await useDatabaseAuthState(this.prisma, sessionId);
    const { state, saveCreds } = authHandle;
    this.authStates.set(sessionId, authHandle);
    const { version } = await fetchLatestBaileysVersion();

    // Hidrata o cache LID→telefone em memória a partir do que já foi persistido —
    // sem isso, todo restart/deploy zera o cache e mensagens do celular do corretor
    // pra contatos de baixa frequência (LID sem remoteJidAlt) somem até um novo inbound
    // re-popular o Map.
    try {
      const persisted = await this.prisma.whatsappUnofficialSession.findUnique({
        where: { id: sessionId },
        select: { lidPhoneMapJson: true },
      });
      const map = (persisted?.lidPhoneMapJson as Record<string, string> | null) ?? null;
      if (map) {
        let memMap = this.lidToPhone.get(sessionId);
        if (!memMap) { memMap = new Map(); this.lidToPhone.set(sessionId, memMap); }
        for (const [lid, phone] of Object.entries(map)) memMap.set(lid, phone);
      }
    } catch (e) {
      logger.warn(`Falha ao hidratar lidPhoneMapJson (sessão=${sessionId}): ${(e as Error).message}`);
    }

    const socket = makeWASocket({
      version,
      auth: state,
      browser: Browsers.ubuntu('Chrome'),
      // 'warn': mostra falhas internas do Baileys (envio, criptografia, stream).
      // Ficava 'silent', o que deixava o envio quebrado sem nenhum rastro no log.
      logger: pino({ level: 'warn' }),
    });

    this.sockets.set(sessionId, socket);

    socket.ev.on('creds.update', saveCreds);

    socket.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        logger.log(`QR gerado para sessão ${sessionId}`);
        const qrImage = await QRCode.toDataURL(qr, { width: 256, margin: 1 }).catch(() => qr);
        await this.prisma.whatsappUnofficialSession.update({
          where: { id: sessionId },
          data: { status: 'QR_PENDING', qrCode: qrImage },
        });
      }

      if (connection === 'open') {
        const phoneNumber = socket.user?.id?.split(':')[0] ?? null;
        const pushName = socket.user?.name ?? null;
        this.connectedAt.set(sessionId, Date.now()); // marca o momento de conexão

        // Se o processo reiniciou durante a queda, a memória perdeu `disconnectedAt` —
        // recupera do banco (persistido em connection.close) pra janela de catchup
        // continuar cobrindo a queda inteira, não só desde o boot do processo.
        if (!this.disconnectedAt.has(sessionId)) {
          const persisted = await this.prisma.whatsappUnofficialSession.findUnique({
            where: { id: sessionId },
            select: { lastDisconnectedAt: true },
          }).catch(() => null);
          if (persisted?.lastDisconnectedAt) {
            this.disconnectedAt.set(sessionId, persisted.lastDisconnectedAt.getTime());
          }
        }

        logger.log(`✅ WhatsApp Light conectado — sessão=${sessionId} número=${phoneNumber}`);
        await this.prisma.whatsappUnofficialSession.update({
          where: { id: sessionId },
          data: { status: 'CONNECTED', qrCode: null, phoneNumber, pushName },
        });
      }

      if (connection === 'close') {
        const reason = (lastDisconnect?.error as Boom)?.output?.statusCode;
        const isLoggedOut = reason === DisconnectReason.loggedOut;
        const manual = this.manuallyDisconnected.has(sessionId);
        const shouldReconnect = !manual;
        logger.warn(`Sessão ${sessionId} fechada — reason=${reason} loggedOut=${isLoggedOut} manual=${manual} reconnect=${shouldReconnect}`);
        const nowTs = Date.now();
        this.disconnectedAt.set(sessionId, nowTs);
        this.catchupSeenMsgIds.delete(sessionId); // nova queda → novo ciclo de dedup
        this.sockets.delete(sessionId);
        if (manual) this.manuallyDisconnected.delete(sessionId);

        // Persiste o momento da queda (não só em memória) — sobrevive a restart/deploy
        // e alimenta a busca automática de "desde quando" no botão de recuperar mensagens perdidas.
        // Só grava na primeira queda de uma sequência (evita sobrescrever com retries de reconexão).
        const existing = await this.prisma.whatsappUnofficialSession.findUnique({
          where: { id: sessionId },
          select: { lastDisconnectedAt: true, status: true },
        }).catch(() => null);
        const alreadyDown = existing && existing.status !== 'CONNECTED';
        const lastDisconnectedAt = alreadyDown && existing?.lastDisconnectedAt ? undefined : new Date(nowTs);

        if (shouldReconnect) {
          // Logout invalida as creds no servidor do WA — limpa para forçar novo QR
          await this.prisma.whatsappUnofficialSession.update({
            where: { id: sessionId },
            data: {
              status: 'CONNECTING',
              ...(lastDisconnectedAt ? { lastDisconnectedAt } : {}),
              ...(isLoggedOut ? { authStateJson: Prisma.DbNull } : {}),
            },
          }).catch(() => {});
          setTimeout(() => this.connect(sessionId).catch(() => {}), 5000);
        } else {
          await this.prisma.whatsappUnofficialSession.update({
            where: { id: sessionId },
            data: { status: 'DISCONNECTED', ...(lastDisconnectedAt ? { lastDisconnectedAt } : {}) },
          }).catch(() => {});
        }
      }
    });

    // Popula mapa LID→phone quando contatos são sincronizados (acontece na conexão)
    socket.ev.on('contacts.upsert', (contacts) => {
      this.updateLidMap(sessionId, contacts);
    });
    socket.ev.on('contacts.update', (updates) => {
      this.updateLidMap(sessionId, updates as any[]);
    });

    socket.ev.on('messages.upsert', async ({ messages, type }) => {
      // 'notify' = mensagem ao vivo normal. 'append' = backlog entregue pelo WhatsApp
      // ao reconectar (mensagens que chegaram durante a queda) — confirmado via log
      // de diagnóstico que esse é o canal real de recuperação, não fetchMessageHistory.
      if (type !== 'notify' && type !== 'append') {
        logger.log(`messages.upsert tipo=${type} (ignorado) sessão=${sessionId} qtd=${messages?.length ?? 0}`);
        return;
      }
      const connectionTs = this.connectedAt.get(sessionId) ?? Date.now();
      const disconnectedAt = this.disconnectedAt.get(sessionId);
      // Janela de catchup: processa mensagens desde a última desconexão. Teto de
      // segurança de 48h (cobre o cenário de restrição do WhatsApp, que pode ficar
      // até ~24h fora) — antes era só 10min, o que descartava tudo que chegou durante
      // quedas longas mesmo o WhatsApp reentregando via este mesmo canal ao vivo.
      // Se não há registro de desconexão (restart abrupto sem `lastDisconnectedAt`
      // persistido), usa 60s antes da conexão.
      const maxCatchupMs = 48 * 60 * 60 * 1000;
      const cutoff = disconnectedAt
        ? Math.max(disconnectedAt - 2_000, connectionTs - maxCatchupMs)
        : connectionTs - 60_000;

      let seen = this.catchupSeenMsgIds.get(sessionId);
      if (!seen) {
        seen = new Set<string>();
        this.catchupSeenMsgIds.set(sessionId, seen);
      }

      for (const msg of messages) {
        const msgTs = Number(msg.messageTimestamp) * 1000;
        // Diagnóstico (temporário): rastro de cada mensagem recebida, sem conteúdo.
        logger.log(
          `📥 upsert tipo=${type} sessão=${sessionId} grupo=${!!msg.key?.remoteJid?.endsWith('@g.us')} fromMe=${!!msg.key?.fromMe} ` +
            `conteudo=${msg.message ? Object.keys(msg.message).filter((k) => k !== 'messageContextInfo').join(',') : 'NENHUM'} ` +
            `stub=${msg.messageStubType ?? '-'} idade=${Math.round((Date.now() - msgTs) / 1000)}s antesDoCorte=${msgTs < cutoff}`,
        );
        if (msgTs < cutoff) continue;

        // Dedup: janela ampliada pode receber o mesmo backlog em reconexões seguidas.
        const dedupKey = msg.key?.id;
        if (dedupKey) {
          if (seen.has(dedupKey)) continue;
          seen.add(dedupKey);
        }

        // Grupo nunca vira lead: vai só para o chat dos grupos (WaGroupMessage).
        if (msg.key?.remoteJid?.endsWith('@g.us')) {
          await this.handleGroupMessage(sessionId, msg).catch((e) =>
            logger.error(`Erro ao processar mensagem de grupo sessão=${sessionId}: ${e?.message}`),
          );
          continue;
        }

        if (msg.key.fromMe) {
          const msgId = msg.key.id;
          if (msgId && this.recentlySentByCrm.has(msgId)) {
            // Eco do próprio envio do CRM (sendText/sendImage/sendVideo/sendDocument) — ignora.
            this.recentlySentByCrm.delete(msgId);
            continue;
          }
          // Mensagem genuína enviada direto do celular do corretor (mesma conta, outro dispositivo).
          await this.handleOutboundFromPhone(sessionId, msg).catch((e) =>
            logger.error(`Erro ao processar outbound-from-phone sessão=${sessionId}: ${e?.message}`),
          );
          continue;
        }

        await this.handleInbound(sessionId, msg).catch((e) =>
          logger.error(`Erro ao processar inbound sessão=${sessionId}: ${e?.message}`),
        );
      }
    });

    // Confirmação de leitura (✓✓ azul): status de entrega/leitura das mensagens enviadas.
    socket.ev.on('messages.update', async (updates) => {
      for (const u of updates) {
        await this.handleMessageStatusUpdate(sessionId, u).catch((e) =>
          logger.error(`Erro ao processar messages.update sessão=${sessionId}: ${e?.message}`),
        );
      }
    });

    // Histórico (on-demand): resultados de `fetchMessageHistory` chegam aqui.
    // Só age quando há uma importação ativa para a sessão — caso contrário ignora,
    // para não interferir no fluxo normal de mensagens novas.
    socket.ev.on('messaging-history.set', async (payload: any) => {
      const { messages, isLatest, syncType, progress } = payload;
      const ctx = this.historyImports.get(sessionId);
      if (!ctx) {
        // Sync automático do WhatsApp (acontece principalmente ao vincular o
        // dispositivo do zero, via QR novo). Aproveita esse pacote pra recuperar
        // mensagens que ficaram só no celular durante uma queda/restrição — algo
        // que o fetchMessageHistory manual não consegue trazer (o WhatsApp
        // considera aquele intervalo já sincronizado).
        logger.log(`📜 messaging-history.set (sync automático) sessão=${sessionId} msgs=${messages?.length ?? 0} isLatest=${isLatest} syncType=${syncType} progress=${progress}`);
        if (messages?.length) {
          await this.handleAutoHistorySync(sessionId, messages).catch((e) =>
            logger.warn(`Erro no sync automático de histórico sessão=${sessionId}: ${e?.message}`),
          );
        }
        return;
      }
      if (!messages?.length) return;
      logger.log(`📜 messaging-history.set sessão=${sessionId} msgs=${messages.length} (import ativo)`);
      for (const msg of messages) {
        await this.persistHistoryMessage(ctx, msg).catch((e) =>
          logger.warn(`Erro ao persistir histórico sessão=${sessionId}: ${e?.message}`),
        );
      }
    });
  }

  async disconnect(sessionId: string) {
    this.manuallyDisconnected.add(sessionId);
    this.closeSocket(sessionId);
    this.authStates.delete(sessionId); // desconexão manual não reconecta sozinha — não fica handle zumbi em memória
    await this.prisma.whatsappUnofficialSession.update({
      where: { id: sessionId },
      data: { status: 'DISCONNECTED' },
    });
  }

  private closeSocket(sessionId: string) {
    const socket = this.sockets.get(sessionId);
    if (socket) {
      try { socket.end(undefined); } catch {}
      this.sockets.delete(sessionId);
    }
  }

  // ── Envio de mensagens ────────────────────────────────────────────────────

  async sendText(sessionId: string, to: string, text: string): Promise<{ id: string | null; jid: string }> {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException(`Sessão ${sessionId} não está conectada`);
    const jid = await this.resolveSendJid(sessionId, socket, to);
    const messageId = generateMessageID();
    this.rememberSentByCrm(messageId);
    logger.log(`➡️ Enviando texto — sessão=${sessionId} para=${to} jid=${jid} msgId=${messageId}`);
    await socket.sendMessage(jid, { text }, { messageId });
    return { id: messageId, jid };
  }

  // Editar/apagar mensagem já enviada. A key precisa do MESMO remoteJid usado no envio
  // (LID vs telefone) — por isso o envio grava `remoteJid` no payloadRaw; mensagens
  // antigas sem isso caem no resolveSendJid. O eco do protocolMessage é marcado como
  // enviado pelo CRM pra não virar evento "pelo celular".
  async editMessage(sessionId: string, to: string, messageId: string, newText: string, remoteJid?: string | null) {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException('Canal WhatsApp Light desconectado');
    const jid = remoteJid || (await this.resolveSendJid(sessionId, socket, to));
    const echoId = generateMessageID();
    this.rememberSentByCrm(echoId);
    logger.log(`✏️ Editando mensagem — sessão=${sessionId} jid=${jid} msgId=${messageId}`);
    await socket.sendMessage(
      jid,
      { text: newText, edit: { remoteJid: jid, fromMe: true, id: messageId } },
      { messageId: echoId },
    );
  }

  async deleteMessage(sessionId: string, to: string, messageId: string, remoteJid?: string | null) {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException('Canal WhatsApp Light desconectado');
    const jid = remoteJid || (await this.resolveSendJid(sessionId, socket, to));
    const echoId = generateMessageID();
    this.rememberSentByCrm(echoId);
    logger.log(`🗑️ Apagando mensagem p/ todos — sessão=${sessionId} jid=${jid} msgId=${messageId}`);
    await socket.sendMessage(jid, { delete: { remoteJid: jid, fromMe: true, id: messageId } }, { messageId: echoId });
  }

  async sendImage(sessionId: string, to: string, content: string | Buffer, caption?: string): Promise<{ id: string | null }> {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException(`Sessão ${sessionId} não está conectada`);
    const jid = await this.resolveSendJid(sessionId, socket, to);
    const image: any = Buffer.isBuffer(content) ? content : { url: content };
    const messageId = generateMessageID();
    this.rememberSentByCrm(messageId);
    await socket.sendMessage(jid, {
      image,
      caption: caption ?? undefined,
    }, { messageId });
    return { id: messageId };
  }

  async sendVideo(sessionId: string, to: string, content: string | Buffer, caption?: string): Promise<{ id: string | null }> {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException(`Sessão ${sessionId} não está conectada`);
    const jid = await this.resolveSendJid(sessionId, socket, to);
    const video: any = Buffer.isBuffer(content) ? content : { url: content };
    const messageId = generateMessageID();
    this.rememberSentByCrm(messageId);
    await socket.sendMessage(jid, {
      video,
      caption: caption ?? undefined,
    }, { messageId });
    return { id: messageId };
  }

  /** Áudio. ptt=true: mensagem de voz (ogg/opus). ptt=false: arquivo de áudio comum (ex.: m4a, audio/mp4). */
  async sendAudio(
    sessionId: string,
    to: string,
    content: Buffer,
    opts: { ptt: boolean; mimetype: string } = { ptt: true, mimetype: 'audio/ogg; codecs=opus' },
  ): Promise<{ id: string | null }> {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException(`Sessão ${sessionId} não está conectada`);
    const jid = await this.resolveSendJid(sessionId, socket, to);
    const messageId = generateMessageID();
    this.rememberSentByCrm(messageId);
    await socket.sendMessage(jid, {
      audio: content,
      ptt: opts.ptt,
      mimetype: opts.mimetype,
    }, { messageId });
    return { id: messageId };
  }

  async sendDocument(sessionId: string, to: string, content: string | Buffer, filename: string, mimetype?: string): Promise<{ id: string | null }> {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException(`Sessão ${sessionId} não está conectada`);
    const jid = await this.resolveSendJid(sessionId, socket, to);
    const document: any = Buffer.isBuffer(content) ? content : { url: content };
    const messageId = generateMessageID();
    this.rememberSentByCrm(messageId);
    await socket.sendMessage(jid, {
      document,
      fileName: filename,
      mimetype: mimetype ?? 'application/octet-stream',
    }, { messageId });
    return { id: messageId };
  }

  // ── Processamento de áudio inbound (download + Cloudinary + Whisper) ───────

  private async processAudioInbound(msg: any, rawMime: string): Promise<{ mediaUrl: string | null; mimeType: string | null; transcription: string | null }> {
    let buffer: Buffer;
    try {
      buffer = await downloadMediaMessage(msg, 'buffer', {}) as Buffer;
      if (!buffer || buffer.length === 0) return { mediaUrl: null, mimeType: null, transcription: null };
    } catch (err: any) {
      logger.warn(`⚠️ Erro ao baixar áudio inbound (Baileys): ${err?.message}`);
      return { mediaUrl: null, mimeType: null, transcription: null };
    }

    const mimeType = rawMime.split(';')[0].trim();
    const ext = mimeType.includes('mp4') ? 'mp4' : 'ogg';

    let mediaUrl: string | null = null;
    try {
      mediaUrl = await new Promise<string>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { folder: 'via-crm/whatsapp-light/audio', resource_type: 'video', format: ext, type: 'upload', access_mode: 'public' },
          (err, result) => (err || !result ? reject(err) : resolve(result.secure_url)),
        );
        Readable.from(buffer).pipe(stream);
      });
    } catch (err: any) {
      logger.warn(`⚠️ Erro ao subir áudio inbound ao Cloudinary: ${err?.message}`);
      return { mediaUrl: null, mimeType: null, transcription: null };
    }

    // A partir daqui o áudio já está salvo no Cloudinary — falha na transcrição
    // não pode descartar a mediaUrl, senão o download no CRM também quebra.
    try {
      const model = await resolveAiModel(this.prisma, 'TRANSCRIPTION');
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
      const audioFile = new File([new Uint8Array(buffer)], `audio.${ext}`, { type: mimeType });
      const result = await openai.audio.transcriptions.create({ file: audioFile, model, language: 'pt' });

      logger.log(`🎤 Áudio transcrito (${buffer.length} bytes): "${result.text.slice(0, 80)}"`);
      return { mediaUrl, mimeType, transcription: result.text };
    } catch (err: any) {
      logger.warn(`⚠️ Erro ao transcrever áudio inbound (Whisper): ${err?.message}`);
      return { mediaUrl, mimeType, transcription: null };
    }
  }

  // Baixa a mídia de uma mensagem Baileys. Com `socket`, se o link do WhatsApp expirou o Baileys
  // pede ao celular para reenviar o arquivo (reuploadRequest) — usado na recuperação de mídias antigas.
  private async downloadBuffer(msg: any, socket?: WASocket): Promise<Buffer> {
    if (!socket) return (await downloadMediaMessage(msg, 'buffer', {})) as Buffer;
    return (await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { reuploadRequest: socket.updateMediaMessage, logger: (socket as any).logger },
    )) as Buffer;
  }

  // ── Processamento de mídia inbound (image/video/document → Cloudinary) ──

  private async processMediaInbound(
    msg: any,
    type: 'image' | 'video' | 'document' | 'sticker',
    socket?: WASocket,
  ): Promise<{ mediaUrl: string | null; mimeType: string | null; filename: string | null }> {
    try {
      const buffer = await this.downloadBuffer(msg, socket);
      if (!buffer || buffer.length === 0) return { mediaUrl: null, mimeType: null, filename: null };

      const inner = unwrapBaileysMessage(msg.message);

      let rawMime: string;
      let filename: string | null = null;
      let resourceType: 'image' | 'video' | 'raw';

      if (type === 'image') {
        rawMime = inner.imageMessage?.mimetype ?? 'image/jpeg';
        resourceType = 'image';
      } else if (type === 'sticker') {
        rawMime = inner.stickerMessage?.mimetype ?? 'image/webp';
        resourceType = 'image';
      } else if (type === 'video') {
        rawMime = inner.videoMessage?.mimetype ?? inner.ptvMessage?.mimetype ?? 'video/mp4';
        resourceType = 'video';
      } else {
        rawMime = inner.documentMessage?.mimetype ?? 'application/octet-stream';
        filename = inner.documentMessage?.fileName ?? null;
        resourceType = 'raw';
      }

      const mimeType = rawMime.split(';')[0].trim();

      const mediaUrl = await new Promise<string>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { folder: 'via-crm/whatsapp-light/files', resource_type: resourceType, type: 'upload', access_mode: 'public' },
          (err, result) => (err || !result ? reject(err) : resolve(result.secure_url)),
        );
        Readable.from(buffer).pipe(stream);
      });

      logger.log(`📎 Mídia inbound (${type}, ${buffer.length} bytes) salva no Cloudinary`);
      return { mediaUrl, mimeType, filename };
    } catch (err: any) {
      logger.warn(`⚠️ Erro ao processar mídia inbound (${type}): ${err?.message}`);
      return { mediaUrl: null, mimeType: null, filename: null };
    }
  }

  // ── Recuperação de mídias antigas sem arquivo (sticker/foto/vídeo/doc/áudio) ──
  // Eventos Light antigos guardam o rawMsg do Baileys (mediaKey + directPath), então dá para
  // baixar de novo enquanto o WhatsApp ainda tem o arquivo (ou o celular ainda o reenvia).
  // Idempotente: só toca eventos sem media.url/mediaUrl; falhas ficam como estão.
  async recoverLeadMedia(
    leadId: string,
    opts?: { since?: Date; limit?: number; delayMs?: number },
  ): Promise<{ leadId: string; checked: number; recovered: number; failed: number }> {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { id: true, conversaSessionId: true },
    });
    if (!lead) throw new BadRequestException('Lead não encontrado');
    if (!lead.conversaSessionId) throw new BadRequestException('Lead sem sessão WhatsApp Light vinculada (conversaSessionId)');
    const socket = this.sockets.get(lead.conversaSessionId);
    if (!socket) throw new BadRequestException(`Sessão Light ${lead.conversaSessionId} não está conectada`);

    const MEDIA_TYPES = ['sticker', 'image', 'video', 'document', 'audio'];
    const events = await this.prisma.leadEvent.findMany({
      where: {
        leadId,
        channel: { in: WA_LIGHT_CHANNELS },
        ...(opts?.since ? { criadoEm: { gte: opts.since } } : {}),
      },
      select: { id: true, payloadRaw: true },
      orderBy: { criadoEm: 'desc' },
    });

    const delayMs = opts?.delayMs ?? 1500;
    const limit = opts?.limit ?? 200;
    let checked = 0;
    let recovered = 0;
    let failed = 0;

    for (const ev of events) {
      if (checked >= limit) break;
      const p = (ev.payloadRaw as any) || {};
      if (!MEDIA_TYPES.includes(p.type)) continue;
      if (p.media?.url || p.mediaUrl) continue;
      if (!p.rawMsg?.message || !p.rawMsg?.key) continue; // sem rawMsg não há como baixar
      checked++;

      let patch: Record<string, any> | null = null;
      if (p.type === 'audio') {
        const a = await this.processHistoryAudio(p.rawMsg, socket);
        if (a.mediaUrl) patch = { mediaUrl: a.mediaUrl, ...(a.mimeType ? { mimeType: a.mimeType } : {}) };
      } else {
        const r = await this.processMediaInbound(p.rawMsg, p.type, socket);
        if (r.mediaUrl) {
          patch = { media: { url: r.mediaUrl, mimeType: r.mimeType ?? 'application/octet-stream', filename: r.filename, kind: p.type } };
        }
      }

      if (patch) {
        await this.prisma.leadEvent.update({
          where: { id: ev.id },
          data: { payloadRaw: { ...p, ...patch } },
        });
        recovered++;
      } else {
        failed++;
      }
      await sleep(delayMs);
    }

    logger.log(`🛟 Recuperação de mídia lead=${leadId}: verificadas=${checked} recuperadas=${recovered} falhas=${failed}`);
    return { leadId, checked, recovered, failed };
  }

  // ── Importação de histórico antigo (backfill de mensagens) ─────────────────

  // Persiste UMA mensagem histórica como LeadEvent, de forma inerte:
  // sem mexer em lastInboundAt/conversaCanal/SLA, sem acionar IA, sem criar lead.
  // Atribui ao lead dono do `remoteJid` (já conhecido no contexto) e deduplica por `key.id`.
  private async persistHistoryMessage(ctx: HistoryImportCtx, msg: any) {
    const jid: string | undefined = msg?.key?.remoteJid;
    if (!jid) return;
    const target = ctx.jidToLead.get(jid);
    if (!target) return; // não é um lead rastreado nesta importação

    const keyId: string | undefined = msg?.key?.id;
    if (!keyId || target.knownKeyIds.has(keyId)) return; // dedup

    const { type, text } = extractBaileysText(msg.message);
    if (type === 'reaction') return; // reações não viram evento

    const channel = msg.key.fromMe ? 'whatsapp.unofficial.out' : 'whatsapp.unofficial.in';
    const tsSec = Number(msg.messageTimestamp) || 0;
    const criadoEm = tsSec > 0 ? new Date(tsSec * 1000) : new Date();

    // Rastreia a mensagem mais antiga desta página para avanço de âncora
    if (tsSec > 0 && tsSec < (ctx.minTsThisPage ?? Infinity)) {
      ctx.minTsThisPage = tsSec;
      ctx.minKeyThisPage = msg.key;
    }

    // Filtra mensagens anteriores ao since (backfill de gap recente)
    if (ctx.since && criadoEm < ctx.since) return;

    // Mídia best-effort: imagem/vídeo/documento sobem ao Cloudinary; áudio sobe sem transcrever.
    let media: { url: string; mimeType: string; filename: string | null; kind: string } | null = null;
    let audioMediaUrl: string | null = null;
    let audioMimeType: string | null = null;
    if (ctx.processMedia) {
      if (type === 'image' || type === 'video' || type === 'document' || type === 'sticker') {
        const r = await this.processMediaInbound(msg, type);
        if (r.mediaUrl) {
          media = { url: r.mediaUrl, mimeType: r.mimeType ?? 'application/octet-stream', filename: r.filename, kind: type };
        }
      } else if (type === 'audio') {
        const a = await this.processHistoryAudio(msg);
        audioMediaUrl = a.mediaUrl;
        audioMimeType = a.mimeType;
      }
    }

    await this.prisma.leadEvent.create({
      data: {
        tenantId: ctx.tenantId,
        leadId: target.leadId,
        channel,
        isReentry: false,
        criadoEm, // sobrescreve @default(now()) — preserva a ordem cronológica real
        payloadRaw: {
          from: jid,
          type,
          text,
          rawMsg: msg,
          historyImport: true,
          ...(audioMediaUrl ? { mediaUrl: audioMediaUrl } : {}),
          ...(audioMimeType ? { mimeType: audioMimeType } : {}),
          ...(media ? { media } : {}),
        },
      },
    });

    target.knownKeyIds.add(keyId);
    ctx.inserted++;

    // Mensagem inbound real (não eco nosso, não silenciosa) recuperada pelo sync
    // automático → marca o lead como conversaAberta pra revisão manual (sem IA/SLA).
    if (ctx.flagOpen && ctx.openLeadIds && !msg.key.fromMe && !SILENT_INBOUND_TYPES.has(type)) {
      ctx.openLeadIds.add(target.leadId);
    }
  }

  // Upload de áudio histórico ao Cloudinary (sem transcrição Whisper — economiza custo/tempo).
  private async processHistoryAudio(msg: any, socket?: WASocket): Promise<{ mediaUrl: string | null; mimeType: string | null }> {
    try {
      const buffer = await this.downloadBuffer(msg, socket);
      if (!buffer || buffer.length === 0) return { mediaUrl: null, mimeType: null };
      const inner = unwrapBaileysMessage(msg.message);
      const rawMime: string = inner?.audioMessage?.mimetype ?? 'audio/ogg; codecs=opus';
      const mimeType = rawMime.split(';')[0].trim();
      const ext = mimeType.includes('mp4') ? 'mp4' : 'ogg';
      const mediaUrl = await new Promise<string>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { folder: 'via-crm/whatsapp-light/audio', resource_type: 'video', format: ext, type: 'upload', access_mode: 'public' },
          (err, result) => (err || !result ? reject(err) : resolve(result.secure_url)),
        );
        Readable.from(buffer).pipe(stream);
      });
      return { mediaUrl, mimeType };
    } catch (err: any) {
      logger.warn(`⚠️ Erro ao subir áudio histórico: ${err?.message}`);
      return { mediaUrl: null, mimeType: null };
    }
  }

  // Aproveita o pacote de histórico que o WhatsApp manda sozinho (sync automático,
  // típico de quando o dispositivo é vinculado do zero por QR novo) pra recuperar
  // mensagens que ficaram só no celular — ex.: respostas que chegaram durante uma
  // restrição/queda e que o fetchMessageHistory manual não devolve.
  //
  // Completa leads já existentes E cria lead novo pra contato que nunca tinha
  // escrito (sem isso a conversa some — não aparece nem no Inbox WA Light, que é
  // montado a partir de Lead/LeadEvent). Em ambos os casos: deduplica por key.id,
  // preserva o timestamp original, marca conversaAberta (revisão manual) e NUNCA
  // aciona IA/SLA — mesmo espírito do backfill manual. Janela limitada a
  // AUTO_SYNC_MAX_DIAS pra não trazer contato pessoal/antigo de anos atrás como
  // lead automático num sync inicial.
  private static readonly AUTO_SYNC_MAX_DIAS = 30;
  private static readonly AUTO_SYNC_GRUPOS_DIAS = 14;

  /**
   * No pacote de histórico as reações vêm dentro de cada mensagem (`msg.reactions`),
   * e não como mensagens soltas. Grava nas mensagens já salvas, novas ou antigas.
   */
  private async recuperarReacoesDosGrupos(sessionId: string, groupMsgs: any[]) {
    const comReacao = groupMsgs.filter((m) => m?.key?.id && m.reactions?.length);
    let gravadas = 0;
    let semAutor = 0;
    let semMensagem = 0;
    let semTelefone = 0;

    if (comReacao.length) {
      // LID → telefone pelos membros dos grupos: sem telefone não dá para achar a família.
      const telefonePorJid = new Map<string, string>();
      const grupos = await this.listGroups(sessionId).catch((e) => {
        logger.warn(`Reações do histórico: não leu os membros dos grupos sessão=${sessionId}: ${e?.message}`);
        return [] as WaGroupInfo[];
      });
      for (const m of grupos.flatMap((g) => g.membros)) {
        const jid = jidSemAparelho(m.jid);
        if (jid && m.telefone) telefonePorJid.set(jid, m.telefone);
      }

      for (const msg of comReacao) {
        const alvo = await this.prisma.waGroupMessage.findUnique({
          where: { sessionId_messageId: { sessionId, messageId: msg.key.id } },
          select: { id: true, reactions: true },
        });
        if (!alvo) {
          semMensagem++;
          continue;
        }
        const novas: Array<{ autor: string; emoji: string; em: Date }> = [];
        for (const r of msg.reactions) {
          if (!r?.text) continue;
          let autor = autorDaReacao(r.key);
          if (!autor) {
            semAutor++;
            continue;
          }
          const lid = lidFromJid(autor);
          if (lid) {
            const telefone = telefonePorJid.get(autor) ?? (await this.resolveLidPhone(sessionId, lid, null).catch(() => null));
            if (telefone) autor = `${telefone}@s.whatsapp.net`;
            else semTelefone++;
          }
          const ms = Number(r.senderTimestampMs ?? 0) || Number(msg.messageTimestamp ?? 0) * 1000;
          novas.push({ autor, emoji: r.text, em: new Date(ms) });
        }
        const { mapa, mudou } = juntarReacoes(alvo.reactions as MapaReacoes | null, novas);
        if (!mudou) continue;
        await this.prisma.waGroupMessage.update({ where: { id: alvo.id }, data: { reactions: mapa } });
        gravadas++;
      }
    }

    // Sai sempre, mesmo zerado: é o que mostra se o WhatsApp mandou ou não as reações.
    logger.log(
      `📜 Reações do histórico (grupos) sessão=${sessionId} msgsComReacao=${comReacao.length} msgsAtualizadas=${gravadas} ` +
        `semMensagem=${semMensagem} semAutor=${semAutor} semTelefone=${semTelefone}`,
    );
  }

  private async handleAutoHistorySync(sessionId: string, messages: any[]) {
    const session = await this.prisma.whatsappUnofficialSession.findUnique({
      where: { id: sessionId },
      select: { tenantId: true },
    });
    if (!session) return;

    const since = new Date(
      Date.now() - WhatsappUnofficialService.AUTO_SYNC_MAX_DIAS * 24 * 60 * 60 * 1000,
    );

    // Grupos: recupera o chat dos grupos (WaGroupMessage) que ficou só no celular.
    // Janela menor (AUTO_SYNC_GRUPOS_DIAS, 14 dias) porque cada mídia é baixada e áudio é
    // transcrito. Em ordem cronológica, para reações/edições acharem a mensagem alvo.
    const groupSince = Date.now() - WhatsappUnofficialService.AUTO_SYNC_GRUPOS_DIAS * 24 * 60 * 60 * 1000;
    const groupMsgs = messages
      .filter((m) => m?.key?.remoteJid?.endsWith('@g.us') && Number(m.messageTimestamp ?? 0) * 1000 >= groupSince)
      .sort((a, b) => Number(a.messageTimestamp ?? 0) - Number(b.messageTimestamp ?? 0));
    if (groupMsgs.length) {
      const before = await this.prisma.waGroupMessage.count({ where: { sessionId } });
      for (const msg of groupMsgs) {
        await this.handleGroupMessage(sessionId, msg).catch((e) =>
          logger.warn(`Erro ao recuperar msg de grupo no sync automático sessão=${sessionId}: ${e?.message}`),
        );
      }
      const after = await this.prisma.waGroupMessage.count({ where: { sessionId } });
      logger.log(`📜 Sync automático (grupos) sessão=${sessionId} lidas=${groupMsgs.length} recuperadas=${after - before}`);
      await this.recuperarReacoesDosGrupos(sessionId, groupMsgs).catch((e) =>
        logger.warn(`Erro ao recuperar reações dos grupos sessão=${sessionId}: ${e?.message}`),
      );
    }

    // JIDs presentes neste pacote, com: se tem inbound real (não fromMe, não
    // silencioso) dentro da janela `since`, e o pushName mais recente visto.
    const jids = new Map<string, { hasRealInbound: boolean; pushName: string | null; sample: any }>();
    for (const msg of messages) {
      const jid: string | undefined = msg?.key?.remoteJid;
      if (!jid || jid.endsWith('@g.us') || jid.endsWith('@newsletter') || jid === 'status@broadcast') continue;

      const info = jids.get(jid) ?? { hasRealInbound: false, pushName: null, sample: msg };
      if (msg.pushName) info.pushName = msg.pushName;
      if (!info.sample?.key?.remoteJidAlt && msg.key?.remoteJidAlt) info.sample = msg;
      if (!msg.key.fromMe) {
        const msgTs = (msg.messageTimestamp as number) * 1000;
        if (msgTs >= since.getTime()) {
          const { type } = extractBaileysText(msg.message);
          if (type !== 'reaction' && !SILENT_INBOUND_TYPES.has(type)) info.hasRealInbound = true;
        }
      }
      jids.set(jid, info);
    }
    if (!jids.size) return;

    const jidToLead = new Map<string, { leadId: string; knownKeyIds: Set<string> }>();
    let newLeadsCreated = 0;
    let lidSemTelefone = 0;
    for (const [jid, info] of jids) {
      let phone: string | null | undefined = null;
      if (jid.endsWith('@lid')) {
        const lid = lidFromJid(jid) ?? '';
        // Ordem: mapa em memória → remoteJidAlt/mapas salvos → mapa ao vivo do Baileys
        // (que recebe os pares LID↔telefone do próprio pacote de histórico).
        phone = lid ? await this.resolveLidPhone(sessionId, lid, info.sample).catch(() => null) : null;
        if (!phone && lid) {
          try {
            const pnJid = await (this.sockets.get(sessionId) as any)?.signalRepository?.lidMapping?.getPNForLID(`${lid}@lid`);
            phone = phoneFromJid(pnJid ?? undefined) ?? null;
            if (phone) this.rememberLidPhone(sessionId, lid, phone);
          } catch {
            /* sem mapa ao vivo */
          }
        }
        if (!phone) lidSemTelefone++;
      } else {
        phone = phoneFromJid(jid);
      }
      const telefoneKey = phone ? telefoneKeyFrom(phone) : null;
      if (!telefoneKey || !phone) continue;

      const lead = await this.prisma.lead.findFirst({
        where: { tenantId: session.tenantId, telefoneKey, deletedAt: null },
        select: { id: true },
        orderBy: { criadoEm: 'desc' },
      });

      if (!lead) {
        // Contato sem lead: só cria se realmente escreveu pra gente dentro da
        // janela de recuperação (não cria lead a partir só de mensagem nossa,
        // nem de contato antigo fora da janela).
        if (!info.hasRealInbound) continue;
        const created = await findOrCreateLeadByPhone(this.prisma, {
          tenantId: session.tenantId,
          from: phone,
          contactName: info.pushName,
          origem: 'WhatsApp Light',
          canal: 'WHATSAPP_LIGHT',
          conversaSessionId: sessionId,
          conversaAberta: true,
        }).catch((e) => {
          logger.warn(`Erro ao criar lead do sync automático sessão=${sessionId} jid=${jid}: ${e?.message}`);
          return null;
        });
        if (!created) continue;
        newLeadsCreated++;
        jidToLead.set(jid, { leadId: created.leadId, knownKeyIds: new Set() });
        continue;
      }

      const eventos = await this.prisma.leadEvent.findMany({
        where: { leadId: lead.id, channel: { in: WA_LIGHT_CHANNELS } },
        select: { sourceRef: true, payloadRaw: true },
      });
      const knownKeyIds = new Set<string>();
      for (const ev of eventos) {
        const kid = (ev.payloadRaw as any)?.rawMsg?.key?.id;
        if (kid) knownKeyIds.add(kid);
        if (ev.sourceRef) knownKeyIds.add(ev.sourceRef);
      }
      jidToLead.set(jid, { leadId: lead.id, knownKeyIds });
    }
    if (lidSemTelefone > 0) {
      logger.warn(`📜 Sync automático: ${lidSemTelefone} conversa(s) LID sem telefone conhecido — ignoradas sessão=${sessionId}`);
    }
    if (!jidToLead.size) return;

    const ctx: HistoryImportCtx = {
      tenantId: session.tenantId,
      jidToLead,
      inserted: 0,
      processMedia: true,
      since,
      minTsThisPage: Infinity,
      minKeyThisPage: null,
      flagOpen: true,
      openLeadIds: new Set<string>(),
    };

    for (const msg of messages) {
      await this.persistHistoryMessage(ctx, msg).catch((e) =>
        logger.warn(`Erro ao persistir msg do sync automático sessão=${sessionId}: ${e?.message}`),
      );
    }

    if (ctx.openLeadIds?.size) {
      await this.prisma.lead.updateMany({
        where: { id: { in: [...ctx.openLeadIds] } },
        data: { conversaAberta: true },
      });
    }

    if (ctx.inserted > 0 || newLeadsCreated > 0) {
      logger.log(
        `📜 Sync automático recuperou ${ctx.inserted} mensagem(ns) em ${jidToLead.size} conversa(s) — ` +
        `${newLeadsCreated} lead(s) novo(s), ${ctx.openLeadIds?.size ?? 0} marcado(s) como aberto — sessão=${sessionId}`,
      );
    }
  }

  // Carrega a âncora (msg mais antiga/recente com key) e o set de key.id já conhecidos de um lead.
  // Eventos inbound (e histórico importado) guardam o rawMsg completo do Baileys — dali sai a
  // âncora "ideal" (key + remoteJid + timestamp reais). Mas leads de campanha que ainda não
  // responderam só têm eventos OUTBOUND (enviados por nós/IA), que guardam só `sourceRef`
  // (o messageId do Baileys), sem o rawMsg — mesmo assim é uma key válida na mesma conversa,
  // então serve de âncora quando não existe nenhum evento inbound ainda (senão nunca dava pra
  // recuperar mensagens perdidas de quem nunca respondeu antes da queda de conexão).
  private async loadLeadAnchor(
    leadId: string,
    strategy: 'oldest' | 'newest' = 'oldest',
    fallbackPhone?: string | null,
  ): Promise<{
    knownKeyIds: Set<string>;
    anchorKey: any;
    anchorTs: number;
    anchorJid: string;
  } | null> {
    const events = await this.prisma.leadEvent.findMany({
      where: { leadId, channel: { in: WA_LIGHT_CHANNELS } },
      select: { channel: true, sourceRef: true, payloadRaw: true, criadoEm: true },
      orderBy: { criadoEm: strategy === 'newest' ? 'desc' : 'asc' },
    });
    const knownKeyIds = new Set<string>();
    let anchor: { key: any; ts: number; jid: string } | null = null;
    const fallbackJid = fallbackPhone ? this.toJid(fallbackPhone) : null;
    for (const ev of events) {
      const r = (ev.payloadRaw as any)?.rawMsg;
      const kid = r?.key?.id;
      if (kid) knownKeyIds.add(kid);
      if (ev.sourceRef) knownKeyIds.add(ev.sourceRef);
      // Para 'newest': itera desc, pega o primeiro válido (= mais recente)
      // Para 'oldest': itera asc, pega o primeiro válido (= mais antigo)
      if (!anchor && r?.key?.id && r?.key?.remoteJid) {
        anchor = { key: r.key, ts: Number(r.messageTimestamp) || 0, jid: r.key.remoteJid };
      } else if (!anchor && ev.sourceRef && fallbackJid) {
        anchor = {
          key: { id: ev.sourceRef, remoteJid: fallbackJid, fromMe: true },
          ts: Math.floor(new Date(ev.criadoEm).getTime() / 1000),
          jid: fallbackJid,
        };
      }
    }
    if (!anchor) return null;
    return { knownKeyIds, anchorKey: anchor.key, anchorTs: anchor.ts, anchorJid: anchor.jid };
  }

  // Backfill do histórico de UM lead.
  // anchorStrategy:
  //   'oldest' (padrão) — pagina para trás a partir do evento mais antigo (recupera história pré-CRM)
  //   'newest'          — pagina para trás a partir do evento mais recente em direção a `since`
  //                       (preenche gap de período recente onde msgs do celular não eram capturadas)
  async backfillLeadHistory(
    leadId: string,
    opts?: {
      maxPages?: number;
      pageSize?: number;
      delayMs?: number;
      processMedia?: boolean;
      since?: Date;
      anchorStrategy?: 'oldest' | 'newest';
    },
  ) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { id: true, tenantId: true, conversaSessionId: true, numero: true, nome: true, telefone: true },
    });
    if (!lead) throw new BadRequestException('Lead não encontrado');
    const sessionId = lead.conversaSessionId;
    if (!sessionId) throw new BadRequestException('Lead sem sessão WhatsApp Light vinculada (conversaSessionId)');
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException(`Sessão Light ${sessionId} não está conectada`);
    if (this.historyImports.has(sessionId)) {
      throw new BadRequestException('Já existe uma importação de histórico em andamento nesta sessão');
    }

    const anchorStrategy = opts?.anchorStrategy ?? 'oldest';
    const anchor = await this.loadLeadAnchor(leadId, anchorStrategy, lead.telefone);
    if (!anchor) {
      throw new BadRequestException('Lead sem âncora — nenhum evento Light com rawMsg.key para paginar o histórico');
    }

    const pageSize = opts?.pageSize ?? 50;
    const maxPages = opts?.maxPages ?? 10;
    const delayMs = opts?.delayMs ?? 6000;
    const processMedia = opts?.processMedia ?? true;
    const since = opts?.since;

    const ctx: HistoryImportCtx = {
      tenantId: lead.tenantId,
      jidToLead: new Map([[anchor.anchorJid, { leadId, knownKeyIds: anchor.knownKeyIds }]]),
      inserted: 0,
      processMedia,
      since,
      minTsThisPage: Infinity,
      minKeyThisPage: null,
    };
    this.historyImports.set(sessionId, ctx);

    let pages = 0;
    let curKey = anchor.anchorKey;
    let curTs = anchor.anchorTs;
    try {
      for (pages = 0; pages < maxPages; pages++) {
        const before = ctx.inserted;
        ctx.minTsThisPage = Infinity;
        ctx.minKeyThisPage = null;

        logger.log(`📜 fetchMessageHistory lead=#${lead.numero} page=${pages + 1} anchorTs=${curTs} strategy=${anchorStrategy}`);
        await socket.fetchMessageHistory(pageSize, curKey, curTs);
        await sleep(delayMs);

        if (ctx.inserted === before) break; // nada novo chegou → fim do histórico disponível

        if (anchorStrategy === 'newest' && ctx.minKeyThisPage) {
          // Para 'newest': avança pela página atual (não pelo DB — o oldest no DB é anterior ao gap)
          curKey = ctx.minKeyThisPage;
          curTs = ctx.minTsThisPage;
        } else {
          // Para 'oldest': avança para a mensagem mais antiga agora armazenada no DB
          const oldest = await this.prisma.leadEvent.findFirst({
            where: { leadId, channel: { in: WA_LIGHT_CHANNELS } },
            select: { payloadRaw: true },
            orderBy: { criadoEm: 'asc' },
          });
          const ro = (oldest?.payloadRaw as any)?.rawMsg;
          if (!ro?.key?.id) break;
          curKey = ro.key;
          curTs = Number(ro.messageTimestamp) || 0;
        }

        // Parar quando já passamos da data-limite (since)
        if (since && curTs > 0 && curTs * 1000 < since.getTime()) break;
      }
    } finally {
      this.historyImports.delete(sessionId);
    }

    logger.log(`📜 Backfill lead=#${lead.numero} concluído — inseridos=${ctx.inserted} páginas=${pages} strategy=${anchorStrategy}`);
    return { leadId, numero: lead.numero, nome: lead.nome, inserted: ctx.inserted, pages };
  }


  // ── Status ────────────────────────────────────────────────────────────────

  async getStatus(sessionId: string) {
    return this.prisma.whatsappUnofficialSession.findUnique({
      where: { id: sessionId },
      select: { id: true, nome: true, status: true, qrCode: true, phoneNumber: true, pushName: true, lastDisconnectedAt: true },
    });
  }

  async listSessions(tenantId: string) {
    return this.prisma.whatsappUnofficialSession.findMany({
      where: { tenantId },
      select: { id: true, nome: true, status: true, phoneNumber: true, pushName: true, createdAt: true, lastDisconnectedAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  // ── Processamento de mensagem recebida ────────────────────────────────────

  private async handleInbound(sessionId: string, msg: any) {
    const session = await this.prisma.whatsappUnofficialSession.findUnique({
      where: { id: sessionId },
      select: { tenantId: true, phoneNumber: true },
    });
    if (!session) return;

    const { tenantId } = session;
    const from: string = msg.key.remoteJid ?? '';

    // Ignora mensagens enviadas pelo próprio dispositivo (sync, "Recados", auto-mensagens)
    if (msg.key.fromMe) return;

    // Ignora grupos, status e newsletters — nunca criam leads
    if (from.endsWith('@g.us')) return;
    if (from === 'status@broadcast' || from.endsWith('@newsletter')) return;

    // Ignora mensagens cuja origem seja o próprio número da sessão
    // (notificações do WhatsApp, mensagens salvas, echo de outros dispositivos)
    if (session.phoneNumber) {
      const ownDigits = digitsOnly(session.phoneNumber);
      const fromDigits = digitsOnly(from.split('@')[0].split(':')[0]);
      if (ownDigits && fromDigits && fromDigits === ownDigits) {
        logger.log(`Inbound ignorado: mensagem do próprio número da sessão (sessão=${sessionId})`);
        return;
      }
    }

    // Resolve JID para telefone. WhatsApp multi-device pode entregar LIDs
    // internos (ex: '95236772601989@lid'), que não podem virar telefone de lead.
    let phone: string | null;
    let unresolvedLid: string | null = null;
    if (from.endsWith('@lid')) {
      const lid = lidFromJid(from);
      const resolved = lid ? await this.resolveLidPhone(sessionId, lid, msg) : null;
      if (resolved) {
        phone = resolved;
        logger.log(`LID ${lid} resolvido → ${phone}`);
      } else {
        phone = null;
        unresolvedLid = lid;
        logger.warn(`LID ${lid} sem mapeamento — aguardando resolução por campanha (sessão=${sessionId})`);
      }
    } else {
      phone = phoneFromJid(from) ?? from.split('@')[0].split(':')[0];
    }
    const contactName: string | null = (msg.pushName as string | null) || null;

    // Extrai texto e tipo da mensagem
    const { type, text } = extractBaileysText(msg.message);

    // Reações não criam lead nem evento
    if (type === 'reaction') return;

    // Processa áudio: baixa buffer, sobe ao Cloudinary, transcreve com Whisper
    let audioMediaUrl: string | null = null;
    let audioMimeType: string | null = null;
    let audioTranscription: string | null = null;
    if (type === 'audio') {
      const inner = unwrapBaileysMessage(msg.message);
      const rawMime: string = inner?.audioMessage?.mimetype ?? 'audio/ogg; codecs=opus';
      const audioResult = await this.processAudioInbound(msg, rawMime);
      audioMediaUrl = audioResult.mediaUrl;
      audioMimeType = audioResult.mimeType;
      audioTranscription = audioResult.transcription;
    }

    // Processa imagem/vídeo/documento: baixa buffer via Baileys, sobe ao Cloudinary
    let inboundMedia: { url: string; mimeType: string; filename: string | null; kind: string } | null = null;
    if (type === 'image' || type === 'video' || type === 'document' || type === 'sticker') {
      const result = await this.processMediaInbound(msg, type);
      if (result.mediaUrl) {
        inboundMedia = {
          url: result.mediaUrl,
          mimeType: result.mimeType ?? 'application/octet-stream',
          filename: result.filename,
          kind: type,
        };
      }
    }

    // Verifica se é contato de disparo aguardando resposta
    const phoneSuffix = phone ? phoneMatchSuffix(phone) : '';
    let contatoDisparo = phoneSuffix
      ? await this.prisma.campanhaContato.findFirst({
          where: {
            telefone: { endsWith: phoneSuffix },
            status: 'ENVIADO',
            disparo: { tenantId, sessionId, status: { in: ['RODANDO', 'PAUSADA', 'CONCLUIDA'] } },
          },
          include: {
            disparo: { include: { modelo: { select: { mensagem: true } } } },
          },
        })
      : null;

    if (!contatoDisparo && unresolvedLid) {
      const candidates = await this.prisma.campanhaContato.findMany({
        where: {
          status: 'ENVIADO',
          leadId: null,
          disparo: { tenantId, sessionId, status: { in: ['RODANDO', 'PAUSADA', 'CONCLUIDA'] } },
        },
        include: {
          disparo: { include: { modelo: { select: { mensagem: true } } } },
        },
        orderBy: { enviadoEm: 'desc' },
        take: 2,
      });

      const nameMatches = contactName
        ? candidates.filter((candidate) => namesLookRelated(candidate.nome, contactName))
        : [];
      const selected = nameMatches.length === 1
        ? nameMatches[0]
        : candidates.length === 1
          ? candidates[0]
          : null;

      if (selected) {
        contatoDisparo = selected;
        phone = contatoDisparo.telefone;
        logger.warn(`LID ${unresolvedLid} casado com campanha contato=${contatoDisparo.id} telefone=${phone}`);
      } else {
        logger.warn(`LID ${unresolvedLid} sem campanha inequivoca; candidates=${candidates.length} nameMatches=${nameMatches.length}`);
      }
    }

    if (contatoDisparo) {
      phone = contatoDisparo.telefone;
    }

    if (!phone) {
      logger.warn(`Inbound WhatsApp Light ignorado: LID ${unresolvedLid} sem telefone real (sessão=${sessionId})`);
      return;
    }

    // Mensagens silenciosas de contato de campanha: acumula como preview sem criar lead
    if (contatoDisparo && SILENT_INBOUND_TYPES.has(type)) {
      const preview = { type, text, at: new Date().toISOString() };
      const existing = (contatoDisparo.previewMessages as any[] | null) ?? [];
      await this.prisma.campanhaContato.update({
        where: { id: contatoDisparo.id },
        data: { previewMessages: [...existing, preview] },
      });
      logger.log(`Mensagem silenciosa (${type}) de campanha → previewMessages contatoId=${contatoDisparo.id}`);
      return;
    }

    if (contatoDisparo) {
      await this.prisma.$transaction(async (tx) => {
        await tx.campanhaContato.update({
          where: { id: contatoDisparo.id },
          data: { status: 'RESPONDEU', respondeuEm: new Date() },
        });
        await tx.campanhaDisparo.update({
          where: { id: contatoDisparo.disparoId },
          data: { responderam: { increment: 1 } },
        });
      });

      // Reativação da Base Fria: se o lead vinculado à campanha está na etapa
      // BASE_FRIA, volta para NOVO_LEAD e marca passouBaseFria (SLA pula + IA não
      // assume; o corretor é notificado após o silêncio via base-fria-settle).
      if (contatoDisparo.leadId) {
        try {
          const bfLead = await this.prisma.lead.findFirst({
            where: { id: contatoDisparo.leadId, tenantId, deletedAt: null, stage: { key: { startsWith: 'BASE_FRIA' } } },
            select: { id: true, stage: { select: { name: true } } },
          });
          if (bfLead) {
            const novoLeadStage =
              (await this.prisma.pipelineStage.findFirst({
                where: { tenantId, key: 'NOVO_LEAD', isActive: true },
                select: { id: true, name: true, pipelineId: true },
              })) ??
              (await this.prisma.pipelineStage.findFirst({
                where: { tenantId, isActive: true },
                orderBy: { sortOrder: 'asc' },
                select: { id: true, name: true, pipelineId: true },
              }));
            if (novoLeadStage) {
              await this.prisma.lead.update({
                where: { id: bfLead.id },
                data: {
                  stageId: novoLeadStage.id,
                  ...(novoLeadStage.pipelineId ? { pipelineId: novoLeadStage.pipelineId } : {}),
                  passouBaseFria: true,
                  baseFriaDesde: null,
                },
              });
              await this.prisma.leadTransitionLog.create({
                data: {
                  tenantId,
                  leadId: bfLead.id,
                  fromStage: bfLead.stage?.name ?? 'Base Fria',
                  toStage: novoLeadStage.name,
                  changedBy: 'SYSTEM',
                  cascade: true,
                },
              });
              await this.prisma.leadEvent.create({
                data: { tenantId, leadId: bfLead.id, channel: 'base_fria.reactivated', payloadRaw: { at: new Date().toISOString() } },
              });
              logger.log(`❄️→🔥 Lead reativado da Base Fria leadId=${bfLead.id}`);
            }
          }
        } catch (e: any) {
          logger.warn(`Falha ao reativar lead da Base Fria: ${e?.message ?? e}`);
        }
      }
    }

    // Foto do contato — fire-and-forget, não bloqueia o processamento
    const socket = this.sockets.get(sessionId);
    const jid = `${phone}@s.whatsapp.net`;
    let avatarUrl: string | null = null;
    if (socket) {
      avatarUrl = await Promise.race([
        socket.profilePictureUrl(jid, 'image').catch((): null => null),
        new Promise<null>((r) => setTimeout(() => r(null), 2000)),
      ]) ?? null;
    }

    // Cria/atualiza lead e cria LeadEvent (inbound)
    const { leadId, isReentry, assignedUserId } = await upsertLeadFromWhatsapp(this.prisma, this.queue, {
      tenantId,
      from: phone,
      text: text,
      type,
      sessionId,
      rawMsg: msg,
      contactName,
      avatarUrl,
      mediaUrl: audioMediaUrl,
      mimeType: audioMimeType,
      transcription: audioTranscription,
      media: inboundMedia,
    });

    // Notifica o corretor responsável quando um lead NOVO entra pelo WhatsApp Light.
    // Só lead novo (não reentrada), só mensagens reais (não silenciosas), só o responsável.
    const SILENT_TYPES = new Set(['reaction', 'system', 'sticker', 'poll', 'edited', 'unknown']);
    if (!isReentry && assignedUserId && !SILENT_TYPES.has(type)) {
      this.notifyResponsibleNewLead(tenantId, assignedUserId, contactName, phone, sessionId).catch(() => {});
    }

    // Se é resposta de campanha e o lead NÃO foi criado pelo worker (fluxo legado),
    // registra a mensagem original + previews acumulados como contexto para a IA
    if (contatoDisparo && !contatoDisparo.leadId) {
      const sentAt = new Date(Date.now() - 2000);

      // 1. Mensagem original da campanha (outbound)
      const mensagemOriginal = contatoDisparo.disparo?.modelo?.mensagem;
      if (mensagemOriginal) {
        const textoEnviado = mensagemOriginal
          .replace(/\{\{nome\}\}/gi, contatoDisparo.nome || 'Prezado(a)')
          .replace(/\{\{telefone\}\}/gi, contatoDisparo.telefone);
        await this.prisma.leadEvent.create({
          data: {
            tenantId,
            leadId,
            channel: 'whatsapp.unofficial.out',
            criadoEm: sentAt,
            payloadRaw: {
              text: textoEnviado,
              source: 'campanha',
              disparoId: contatoDisparo.disparoId,
              sentAt: sentAt.toISOString(),
            },
          },
        });
      }

      // 2. Replay das mensagens silenciosas acumuladas antes da resposta real
      const previews = (contatoDisparo.previewMessages as any[] | null) ?? [];
      for (const preview of previews) {
        const previewAt = preview.at ? new Date(preview.at) : new Date(sentAt.getTime() + 500);
        await this.prisma.leadEvent.create({
          data: {
            tenantId,
            leadId,
            channel: 'whatsapp.unofficial.in',
            criadoEm: previewAt,
            payloadRaw: {
              type: preview.type,
              text: preview.text,
              source: 'campanha.preview',
            },
          },
        });
      }

      // 3. Vincula o lead ao contato da campanha
      await this.prisma.campanhaContato.update({
        where: { id: contatoDisparo.id },
        data: { leadId },
      });
    }
  }

  // ── Mensagem enviada direto do celular do corretor (fora do CRM) ───────────
  //
  // WhatsApp multi-device entrega `fromMe: true` tanto pro eco do próprio envio do CRM
  // quanto pra mensagens mandadas pelo corretor direto no app do celular (mesma conta,
  // outro dispositivo). O listener já filtrou o eco (via `recentlySentByCrm`) antes de
  // chegar aqui — então isso é sempre uma mensagem genuína do celular do corretor.
  //
  // Regras: nunca cria lead novo (só anexa a leads já existentes); dedup por
  // `sourceRef` (waMessageId).
  private async handleOutboundFromPhone(sessionId: string, msg: any) {
    const session = await this.prisma.whatsappUnofficialSession.findUnique({
      where: { id: sessionId },
      select: { tenantId: true },
    });
    if (!session) return;
    const { tenantId } = session;

    const to: string = msg.key.remoteJid ?? '';
    if (!to) return;
    // Mesmos filtros de sempre — nunca vira LeadEvent de grupo/broadcast/newsletter
    if (to.endsWith('@g.us')) return;
    if (to === 'status@broadcast' || to.endsWith('@newsletter')) return;

    let phone: string | null;
    let lidForLog: string | null = null;
    if (to.endsWith('@lid')) {
      const lid = lidFromJid(to);
      lidForLog = lid;
      phone = lid ? await this.resolveLidPhone(sessionId, lid, msg) : null;
    } else {
      phone = phoneFromJid(to) ?? to.split('@')[0].split(':')[0];
    }
    if (!phone) {
      logger.warn(
        `Outbound-from-phone ignorado: destino sem telefone resolvível (sessão=${sessionId}, to=${to}, lid=${lidForLog ?? '-'}, msgId=${msg?.key?.id ?? '-'})`,
      );
      return;
    }

    // Edição / "apagar para todos" feita pelo celular: atualiza o balão original
    // (localizado pelo sourceRef) em vez de criar evento novo.
    const editOrRevoke = extractEditOrRevoke(msg.message);
    if (editOrRevoke) {
      await this.applyOutgoingEditOrRevoke(tenantId, editOrRevoke);
      return;
    }

    const { type, text } = extractBaileysText(msg.message);
    // Reações e mensagens de sistema não representam comunicação real do corretor
    if (type === 'reaction' || type === 'system' || type === 'edited') return;

    const telefoneKey = telefoneKeyFrom(phone);
    if (!telefoneKey) return;

    // NUNCA cria lead a partir dessa mensagem — só anexa a um lead já existente
    const lead = await this.prisma.lead.findFirst({
      where: { tenantId, telefoneKey, deletedAt: null },
      select: { id: true, conversaCanal: true },
      orderBy: { criadoEm: 'desc' },
    });
    if (!lead) return;

    const waMessageId: string | undefined = msg?.key?.id;
    if (waMessageId) {
      const already = await this.prisma.leadEvent.findFirst({
        where: { leadId: lead.id, channel: 'whatsapp.unofficial.out', sourceRef: waMessageId },
        select: { id: true },
      });
      if (already) return; // dedup por waMessageId
    }

    // Mídia (foto/vídeo/documento/áudio) enviada direto do celular: baixa via Baileys
    // e sobe ao Cloudinary — sem isso o download no CRM sempre falha (payloadRaw sem media.url).
    let media: { url: string; mimeType: string; filename: string | null; kind: string } | null = null;
    let audioMediaUrl: string | null = null;
    let audioMimeType: string | null = null;
    if (type === 'image' || type === 'video' || type === 'document' || type === 'sticker') {
      const r = await this.processMediaInbound(msg, type);
      if (r.mediaUrl) {
        media = { url: r.mediaUrl, mimeType: r.mimeType ?? 'application/octet-stream', filename: r.filename, kind: type };
      }
    } else if (type === 'audio') {
      const a = await this.processHistoryAudio(msg);
      audioMediaUrl = a.mediaUrl;
      audioMimeType = a.mimeType;
    }

    await this.prisma.leadEvent.create({
      data: {
        tenantId,
        leadId: lead.id,
        channel: 'whatsapp.unofficial.out',
        sourceRef: waMessageId ?? null,
        payloadRaw: {
          text,
          type,
          to: phone,
          remoteJid: to,
          source: 'corretor_celular',
          sentAt: new Date().toISOString(),
          ...(audioMediaUrl ? { mediaUrl: audioMediaUrl } : {}),
          ...(audioMimeType ? { mimeType: audioMimeType } : {}),
          ...(media ? { media } : {}),
        },
      },
    });

    // Lead ainda sem canal: a conversa está acontecendo neste WhatsApp Light, então ele
    // passa a ser o canal do lead (senão o CRM — e o questionário — não sabem por onde mandar).
    if (!lead.conversaCanal) {
      await this.prisma.lead
        .update({ where: { id: lead.id }, data: { conversaCanal: 'WHATSAPP_LIGHT', conversaSessionId: sessionId } })
        .catch((e: any) => logger.warn(`Falha ao gravar canal do lead ${lead.id} (msg pelo celular): ${e?.message}`));
    }

    logger.log(`📱 Mensagem enviada direto do celular do corretor registrada — leadId=${lead.id} sessão=${sessionId}`);
  }

  private async applyOutgoingEditOrRevoke(
    tenantId: string,
    op: { kind: 'edit'; targetId: string; text: string } | { kind: 'revoke'; targetId: string },
  ) {
    const ev = await this.prisma.leadEvent.findFirst({
      where: { tenantId, channel: 'whatsapp.unofficial.out', sourceRef: op.targetId },
      select: { id: true, payloadRaw: true },
    });
    if (!ev) return;
    const p = (ev.payloadRaw as any) || {};
    const now = new Date().toISOString();
    let next: any;
    if (op.kind === 'edit') {
      // Eco da edição feita pelo próprio CRM chega com o mesmo texto — nada a fazer
      if ((p.text ?? p.message) === op.text) return;
      next = {
        ...p,
        originalText: p.originalText ?? p.text ?? p.message ?? null,
        text: op.text,
        message: op.text,
        body: op.text,
        editedAt: now,
        editedByNome: '📱 Pelo celular',
      };
    } else {
      if (p.deletedForAllAt) return;
      next = { ...p, deletedForAllAt: now, deletedByNome: '📱 Pelo celular' };
    }
    await this.prisma.leadEvent.update({ where: { id: ev.id }, data: { payloadRaw: next } });
    logger.log(`📱 ${op.kind === 'edit' ? 'Edição' : 'Exclusão'} vinda do celular aplicada — eventId=${ev.id}`);
  }

  // ── Confirmação de leitura (✓✓ azul) ────────────────────────────────────────
  //
  // Baileys emite `messages.update` com o novo status de entrega/leitura de mensagens
  // outbound. Mapeia pra 3 estados simplificados e grava no `payloadRaw` do LeadEvent
  // já existente (localizado pelo `sourceRef` = messageId pré-gerado no envio) — nunca
  // cria evento novo (isGhostEvent filtraria mesmo).
  private async handleMessageStatusUpdate(sessionId: string, update: WAMessageUpdate) {
    const messageId = update.key?.id;
    if (!messageId) return;

    const rawStatus = (update.update as any)?.status;
    if (rawStatus === undefined || rawStatus === null) return;

    // Questionário da Pré-Ocupação: "Recebeu" só com o aviso de entrega (3+) do celular;
    // ERROR (0) = WhatsApp recusou (ex.: 463 de LID). Não faz nada se não for de questionário.
    if (update.key?.fromMe !== false) {
      if (rawStatus === 0) await registrarAvisoEntregaQuestionario(this.prisma, messageId, 'ERRO');
      else if (rawStatus >= 3) await registrarAvisoEntregaQuestionario(this.prisma, messageId, 'ENTREGUE');
    }

    const newStatus = mapBaileysAckToStatus(rawStatus);
    if (!newStatus) return; // ERROR ou valor desconhecido — ignora

    const session = await this.prisma.whatsappUnofficialSession.findUnique({
      where: { id: sessionId },
      select: { tenantId: true },
    });
    if (!session) return;

    const ev = await this.prisma.leadEvent.findFirst({
      where: { tenantId: session.tenantId, channel: 'whatsapp.unofficial.out', sourceRef: messageId },
      select: { id: true, payloadRaw: true },
    });
    if (!ev) return; // mensagem não rastreada (ex: enviada antes desta feature) — ignora

    const currentStatus: string | undefined = (ev.payloadRaw as any)?.waMessageStatus;
    if (statusRank(newStatus) <= statusRank(currentStatus)) return; // evita regressão por ordem de chegada

    await this.prisma.leadEvent.update({
      where: { id: ev.id },
      data: {
        payloadRaw: {
          ...(ev.payloadRaw as any),
          waMessageStatus: newStatus,
          waMessageStatusAt: new Date().toISOString(),
        },
      },
    });
  }

  // ── Validação de números no WhatsApp ─────────────────────────────────────

  async validateNumbers(sessionId: string, phones: string[]): Promise<Array<{ telefone: string; noWhatsapp: boolean }>> {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException('Sessão não está conectada — reconecte o número e tente novamente');

    const results: Array<{ telefone: string; noWhatsapp: boolean }> = [];

    for (const phone of phones) {
      const digits = phone.replace(/\D/g, '');
      try {
        const res = await socket.onWhatsApp(digits);
        const result = Array.isArray(res) ? res[0] : undefined;
        results.push({ telefone: digits, noWhatsapp: !result?.exists });
      } catch {
        results.push({ telefone: digits, noWhatsapp: false });
      }
    }

    return results;
  }

  // ── Grupos (somente leitura) ──────────────────────────────────────────────

  /**
   * Grupos em que o número da sessão participa, com os membros e o telefone de
   * cada um. Membro com LID sem telefone conhecido volta com `telefone: null`.
   * Só lê — não altera nada no WhatsApp.
   */
  async listGroups(sessionId: string): Promise<WaGroupInfo[]> {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException('WhatsApp Light não está conectado — reconecte o número e tente novamente');

    const meuTelefone = digitsOnly(socket.user?.id?.split('@')[0].split(':')[0] ?? '');
    const meuLid = lidFromJid(socket.user?.lid ?? null);

    const all = await socket.groupFetchAllParticipating();

    // LID → telefone: memória, mapa ao vivo do socket e, por último, o que está salvo
    // no banco (lido UMA vez — o authStateJson é grande, não dá pra ler por membro).
    let salvo: { persisted: Record<string, string>; keys: Record<string, any> } | null = null;
    const telefoneDoLid = async (lid: string): Promise<string | null> => {
      const mem = this.lidToPhone.get(sessionId)?.get(lid);
      if (mem) return mem;
      try {
        const pnJid: string | null | undefined = await (socket as any).signalRepository?.lidMapping?.getPNForLID(`${lid}@lid`);
        const live = phoneFromJid(pnJid ?? undefined);
        if (live) { this.rememberLidPhone(sessionId, lid, live); return live; }
      } catch { /* segue para o banco */ }
      if (!salvo) {
        const row = await this.prisma.whatsappUnofficialSession.findUnique({
          where: { id: sessionId },
          select: { authStateJson: true, lidPhoneMapJson: true },
        });
        salvo = {
          persisted: (row?.lidPhoneMapJson as Record<string, string> | null) ?? {},
          keys: ((row?.authStateJson as any)?.keys ?? {}) as Record<string, any>,
        };
      }
      const fromMap = salvo.persisted[lid];
      if (fromMap) return fromMap;
      const pnUser = salvo.keys[`lid-mapping-${lid}_reverse`];
      return typeof pnUser === 'string' && pnUser ? digitsOnly(pnUser) || null : null;
    };

    const grupos: WaGroupInfo[] = [];
    for (const g of Object.values(all)) {
      if (g.isCommunity || g.isCommunityAnnounce) continue;
      const membros: WaGroupMember[] = [];
      for (const p of g.participants ?? []) {
        const lid = lidFromJid(p.lid ?? null) ?? lidFromJid(p.id);
        let telefone = phoneFromJid(p.phoneNumber) ?? phoneFromJid(p.id);
        if (!telefone && lid) telefone = await telefoneDoLid(lid);
        const souEu = (!!telefone && telefone === meuTelefone) || (!!lid && lid === meuLid);
        membros.push({
          jid: p.id,
          telefone,
          nomeWhatsapp: p.notify ?? p.name ?? null,
          admin: p.admin === 'admin' || p.admin === 'superadmin',
          souEu,
        });
      }
      grupos.push({
        id: g.id,
        nome: g.subject,
        descricao: g.desc ?? null,
        somenteAdminsFalam: !!g.announce,
        souAdmin: membros.some((m) => m.souEu && m.admin),
        membros,
      });
    }
    grupos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true }));
    return grupos;
  }

  // ── Chat dos grupos ───────────────────────────────────────────────────────

  /** Mensagem, reação, edição ou "apagar para todos" vinda de um grupo. */
  private async handleGroupMessage(sessionId: string, msg: any) {
    const groupJid: string = msg.key?.remoteJid ?? '';
    const messageId: string | undefined = msg.key?.id;
    if (!groupJid || !messageId || !msg.message) return;

    const inner = unwrapBaileysMessage(msg.message);
    const fromMe = !!msg.key.fromMe;
    const participant: string | null = msg.key.participant ?? null;
    const reactorKey = autorDaReacao(msg.key) ?? 'desconhecido';

    // Reação: guarda no mapa de reações da mensagem alvo (texto vazio = removeu a reação).
    if (inner.reactionMessage) {
      const r = inner.reactionMessage;
      const targetId: string | undefined = r.key?.id;
      if (!targetId) return;
      const target = await this.prisma.waGroupMessage.findUnique({
        where: { sessionId_messageId: { sessionId, messageId: targetId } },
        select: { id: true, reactions: true },
      });
      if (!target) return;
      const map = { ...((target.reactions as Record<string, any> | null) ?? {}) };
      if (!r.text) delete map[reactorKey];
      else map[reactorKey] = { emoji: r.text, nome: fromMe ? 'Você' : (msg.pushName ?? null), em: new Date().toISOString() };
      await this.prisma.waGroupMessage.update({ where: { id: target.id }, data: { reactions: map } });
      return;
    }

    const editOrRevoke = extractEditOrRevoke(msg.message);
    if (editOrRevoke) {
      await this.prisma.waGroupMessage.updateMany({
        where: { sessionId, messageId: editOrRevoke.targetId },
        data:
          editOrRevoke.kind === 'edit'
            ? { text: editOrRevoke.text, editedAt: new Date() }
            : { deletedAt: new Date() },
      });
      return;
    }

    const { type, text } = extractBaileysText(msg.message);
    if (type === 'system' || inner.pollUpdateMessage) return;

    // Eco de envio feito pelo CRM (já gravado no envio) ou mensagem repetida no backlog.
    const exists = await this.prisma.waGroupMessage.findUnique({
      where: { sessionId_messageId: { sessionId, messageId } },
      select: { id: true },
    });
    if (exists) return;

    const session = await this.prisma.whatsappUnofficialSession.findUnique({
      where: { id: sessionId },
      select: { tenantId: true, phoneNumber: true },
    });
    if (!session) return;

    let senderPhone: string | null = null;
    if (fromMe) {
      senderPhone = session.phoneNumber ? digitsOnly(session.phoneNumber) : null;
    } else {
      senderPhone = phoneFromJid(msg.key.participantAlt) ?? phoneFromJid(participant);
      const lid = lidFromJid(participant);
      if (!senderPhone && lid) senderPhone = await this.resolveLidPhone(sessionId, lid, msg);
    }

    let mediaUrl: string | null = null;
    let mimeType: string | null = null;
    let fileName: string | null = null;
    let finalText: string | null = text;
    if (type === 'image' || type === 'video' || type === 'document' || type === 'sticker') {
      const media = await this.processMediaInbound(msg, type);
      mediaUrl = media.mediaUrl;
      mimeType = media.mimeType;
      fileName = media.filename;
      if (/^\[(IMAGEM|VÍDEO|STICKER)\]$/.test(text)) finalText = null;
    } else if (type === 'audio') {
      const audio = await this.processAudioInbound(msg, inner.audioMessage?.mimetype ?? 'audio/ogg');
      mediaUrl = audio.mediaUrl;
      mimeType = audio.mimeType;
      finalText = audio.transcription;
    }

    // Resposta a outra mensagem (citação).
    const contextInfo: any = (Object.values(inner) as any[]).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo ?? null;
    const quotedMessageId: string | null = contextInfo?.stanzaId ?? null;
    const quotedText = contextInfo?.quotedMessage ? extractBaileysText(contextInfo.quotedMessage).text : null;
    const quotedSender = contextInfo?.participant
      ? phoneFromJid(contextInfo.participant) ?? lidFromJid(contextInfo.participant)
      : null;

    try {
      await this.prisma.waGroupMessage.create({
        data: {
          tenantId: session.tenantId,
          sessionId,
          groupJid,
          messageId,
          fromMe,
          senderJid: fromMe ? null : participant,
          senderPhone,
          senderName: fromMe ? null : (msg.pushName ?? null),
          type,
          text: finalText,
          mediaUrl,
          mimeType,
          fileName,
          quotedMessageId,
          quotedText,
          quotedSender,
          encaminhada: !!contextInfo?.isForwarded,
          timestamp: new Date(Number(msg.messageTimestamp ?? Date.now() / 1000) * 1000),
        },
      });
    } catch (e: any) {
      if (e?.code !== 'P2002') throw e; // P2002 = já gravada (concorrência com o eco)
    }
  }

  /**
   * Envia texto, áudio, foto, vídeo ou arquivo num grupo pelo CRM e já grava no
   * chat do grupo (antes do envio — o eco do WhatsApp chega rápido e não pode duplicar).
   */
  async sendGroupMessage(
    sessionId: string,
    groupJid: string,
    content:
      | { kind: 'text'; text: string }
      | { kind: 'audio'; buffer: Buffer; mimetype: string }
      | { kind: 'image' | 'video'; buffer: Buffer; mimetype: string; caption?: string }
      | { kind: 'document'; buffer: Buffer; mimetype: string; fileName: string; caption?: string }
      | { kind: 'sticker'; buffer: Buffer; mimetype: string },
    enviadoPor: { userId: string; nome: string | null },
    opts: { encaminhada?: boolean } = {},
  ) {
    if (!groupJid.endsWith('@g.us')) throw new BadRequestException('Grupo inválido.');
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException('WhatsApp Light não está conectado — reconecte o número e tente novamente');
    const session = await this.prisma.whatsappUnofficialSession.findUnique({
      where: { id: sessionId },
      select: { tenantId: true, phoneNumber: true },
    });
    if (!session) throw new BadRequestException('Sessão não encontrada.');

    // Cópia da mídia para o chat do CRM poder mostrar (o WhatsApp guarda criptografado).
    let mediaUrl: string | null = null;
    if (content.kind !== 'text') {
      const resourceType =
        content.kind === 'image' || content.kind === 'sticker' ? 'image' : content.kind === 'document' ? 'raw' : 'video';
      const folder = content.kind === 'audio' ? 'via-crm/whatsapp-light/audio' : 'via-crm/whatsapp-light/files';
      const extra: Record<string, any> = {};
      if (content.kind === 'document') extra.public_id = `${Date.now()}-${content.fileName.replace(/[^\w.\-]+/g, '_')}`;
      if (content.kind === 'audio') extra.format = 'm4a';
      mediaUrl = await new Promise<string>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          { folder, resource_type: resourceType, type: 'upload', access_mode: 'public', ...extra },
          (err, result) => (err || !result ? reject(err) : resolve(result.secure_url)),
        );
        Readable.from(content.buffer).pipe(stream);
      }).catch((e) => {
        logger.warn(`Falha ao copiar mídia de grupo para o Cloudinary: ${e?.message}`);
        return null as any;
      });
    }

    const messageId = generateMessageID();
    this.rememberSentByCrm(messageId);
    const caption = 'caption' in content ? content.caption?.trim() || null : null;
    const row = await this.prisma.waGroupMessage.create({
      data: {
        tenantId: session.tenantId,
        sessionId,
        groupJid,
        messageId,
        fromMe: true,
        senderPhone: session.phoneNumber ? digitsOnly(session.phoneNumber) : null,
        type: content.kind,
        text: content.kind === 'text' ? content.text : caption,
        mediaUrl,
        mimeType: content.kind === 'text' ? null : content.mimetype,
        fileName: content.kind === 'document' ? content.fileName : null,
        sentByUserId: enviadoPor.userId,
        sentByName: enviadoPor.nome,
        encaminhada: !!opts.encaminhada,
        timestamp: new Date(),
      },
    });

    let payload: any;
    if (content.kind === 'text') payload = { text: content.text };
    else if (content.kind === 'audio') payload = { audio: content.buffer, ptt: false, mimetype: content.mimetype };
    else if (content.kind === 'image') payload = { image: content.buffer, caption: caption ?? undefined };
    else if (content.kind === 'video') payload = { video: content.buffer, caption: caption ?? undefined };
    else if (content.kind === 'sticker') payload = { sticker: content.buffer };
    else payload = { document: content.buffer, fileName: 'fileName' in content ? content.fileName : 'arquivo', mimetype: content.mimetype, caption: caption ?? undefined };
    // Selo "Encaminhada" no WhatsApp de quem recebe.
    if (opts.encaminhada) payload.contextInfo = { isForwarded: true, forwardingScore: 1 };

    try {
      await socket.sendMessage(groupJid, payload, { messageId });
    } catch (e: any) {
      await this.prisma.waGroupMessage.delete({ where: { id: row.id } }).catch(() => undefined);
      throw new BadRequestException(`Não foi possível enviar ao grupo: ${e?.message ?? 'erro desconhecido'}`);
    }
    logger.log(`➡️ ${content.kind} enviado ao grupo ${groupJid} sessão=${sessionId} msgId=${messageId}`);
    return row;
  }

  /** Edita ou apaga (para todos) uma mensagem que o CRM/este número mandou no grupo. */
  async changeGroupMessage(
    tenantId: string,
    rowId: string,
    action: { kind: 'edit'; text: string } | { kind: 'delete' },
  ) {
    const row = await this.prisma.waGroupMessage.findFirst({ where: { id: rowId, tenantId } });
    if (!row) throw new BadRequestException('Mensagem não encontrada.');
    if (!row.fromMe) throw new BadRequestException('Só dá para editar ou apagar mensagens enviadas por este número.');
    if (row.deletedAt) throw new BadRequestException('Mensagem já apagada.');
    if (action.kind === 'edit' && row.type !== 'text') throw new BadRequestException('Só mensagens de texto podem ser editadas.');
    const socket = this.sockets.get(row.sessionId);
    if (!socket) throw new BadRequestException('WhatsApp Light não está conectado — reconecte o número e tente novamente');

    const key = { remoteJid: row.groupJid, fromMe: true, id: row.messageId };
    if (action.kind === 'edit') {
      await socket.sendMessage(row.groupJid, { edit: key, text: action.text } as any);
      return this.prisma.waGroupMessage.update({ where: { id: row.id }, data: { text: action.text, editedAt: new Date() } });
    }
    await socket.sendMessage(row.groupJid, { delete: key } as any);
    return this.prisma.waGroupMessage.update({ where: { id: row.id }, data: { deletedAt: new Date() } });
  }

  /**
   * Coloca uma pessoa no grupo (este número precisa ser administrador).
   * O WhatsApp pode recusar por privacidade da pessoa — aí o caminho é mandar o link de convite.
   */
  async addToGroup(
    sessionId: string,
    groupJid: string,
    phone: string,
  ): Promise<{ resultado: 'ADICIONADO' | 'JA_ESTA' | 'PRIVACIDADE' | 'SAIU_RECENTE' | 'SEM_WHATSAPP' | 'ERRO'; detalhe?: string }> {
    if (!groupJid.endsWith('@g.us')) throw new BadRequestException('Grupo inválido.');
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException('WhatsApp Light não está conectado — reconecte o número e tente novamente');
    const digits = digitsOnly(phone);
    if (!digits) return { resultado: 'SEM_WHATSAPP', detalhe: 'Telefone vazio.' };

    let jid: string | null = null;
    try {
      const res = await socket.onWhatsApp(digits);
      const found = Array.isArray(res) ? res[0] : undefined;
      if (!found?.exists) return { resultado: 'SEM_WHATSAPP' };
      jid = found.jid;
    } catch (e: any) {
      return { resultado: 'ERRO', detalhe: `Não foi possível verificar o número: ${e?.message ?? ''}` };
    }

    try {
      const [r] = await socket.groupParticipantsUpdate(groupJid, [jid!], 'add');
      const status = String(r?.status ?? '');
      logger.log(`👥 Incluir no grupo ${groupJid} telefone=${digits} status=${status}`);
      if (status === '200') return { resultado: 'ADICIONADO' };
      if (status === '409') return { resultado: 'JA_ESTA' };
      if (status === '403') return { resultado: 'PRIVACIDADE' };
      if (status === '408') return { resultado: 'SAIU_RECENTE' };
      if (status === '401') return { resultado: 'ERRO', detalhe: 'Este número não é administrador do grupo.' };
      return { resultado: 'ERRO', detalhe: `O WhatsApp respondeu código ${status || 'desconhecido'}.` };
    } catch (e: any) {
      return { resultado: 'ERRO', detalhe: e?.message ?? 'erro desconhecido' };
    }
  }

  /** Link de convite do grupo (este número precisa ser administrador). */
  async groupInviteLink(sessionId: string, groupJid: string): Promise<string> {
    const socket = this.sockets.get(sessionId);
    if (!socket) throw new BadRequestException('WhatsApp Light não está conectado — reconecte o número e tente novamente');
    const code = await socket.groupInviteCode(groupJid).catch((e: any) => {
      throw new BadRequestException(`Não foi possível pegar o link do grupo: ${e?.message ?? ''}`);
    });
    if (!code) throw new BadRequestException('O WhatsApp não devolveu o link do grupo.');
    return `https://chat.whatsapp.com/${code}`;
  }

  private toJid(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    return `${digits}@s.whatsapp.net`;
  }

  // Resolve o JID correto via onWhatsApp (trata variações do 9º dígito no Brasil).
  // Fallback para JID padrão se a consulta falhar ou o número não existir.
  // Resolve o destino de ENVIO. O WhatsApp vem migrando contas pro endereçamento por
  // LID: nesses casos, enviar pro JID de telefone (`@s.whatsapp.net`) é rejeitado com
  // `error: 463` no ack — a mensagem "sai" mas nunca é entregue. Então prefere o LID
  // quando a gente conhece um pra esse telefone (mapa de contatos ou última mensagem
  // recebida da conversa), e só cai no JID de telefone como último recurso.
  private async resolveSendJid(sessionId: string, socket: WASocket, phone: string): Promise<string> {
    const digits = digitsOnly(phone);

    // 1) Mapa LID→telefone da sessão (populado no sync de contatos), invertido.
    const map = this.lidToPhone.get(sessionId);
    if (map) {
      for (const [lid, ph] of map) {
        if (mesmoTelefone(ph, digits)) return `${lid}@lid`;
      }
    }

    // 2) Último `remoteJid` visto em mensagem recebida DESTE telefone — é o endereço que o
    //    WhatsApp realmente usa. O lead pode ter mensagens de outro número (ver util).
    const telefoneKey = telefoneKeyFrom(digits);
    if (telefoneKey) {
      const eventos = await this.prisma.leadEvent.findMany({
        where: {
          channel: 'whatsapp.unofficial.in',
          lead: { telefoneKey, deletedAt: null },
        },
        orderBy: { criadoEm: 'desc' },
        take: 30,
        select: { payloadRaw: true },
      }).catch(() => []);
      const lid = lidDaConversa(eventos.map((e) => e.payloadRaw), digits);
      if (lid) return lid;
    }

    return this.resolveJid(socket, phone);
  }

  private async resolveJid(socket: WASocket, phone: string): Promise<string> {
    const digits = phone.replace(/\D/g, '');
    try {
      const res = await Promise.race([
        socket.onWhatsApp(digits),
        new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000)),
      ]);
      const found = Array.isArray(res) ? res[0] : undefined;
      if (found?.exists && found.jid) return found.jid;
    } catch {
      // fallback abaixo
    }
    return `${digits}@s.whatsapp.net`;
  }
}
