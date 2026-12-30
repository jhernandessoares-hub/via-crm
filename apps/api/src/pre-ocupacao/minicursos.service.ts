import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import { Readable } from 'stream';
import { Logger } from '../logger';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { uploadPreOcupacaoFile } from './pre-ocupacao-upload.util';
import { dataReposicao, situacaoPresenca } from './pre-ocupacao-status.util';
import {
  MinicursoExplicacao,
  MinicursoPergunta,
  corrigirMinicurso,
  faltasParaPublicar,
  normalizarExplicacoes,
  normalizarPerguntasMinicurso,
  ordenarSlides,
} from './minicurso.util';

export const LIMITE_APRESENTACAO = 10 * 1024 * 1024; // teto do Cloudinary para PDF
export const LIMITE_VIDEO = 60 * 1024 * 1024;
export const LIMITE_SLIDE = 3 * 1024 * 1024;
export const MAX_SLIDES = 80;
/** O vídeo é dividido em 20 pedaços de 5%. Igual a PARTES_VIDEO em MaterialMinicurso.tsx, na web. */
export const PARTES_VIDEO = 20;

type Minicurso = Prisma.PreOcupacaoMinicursoGetPayload<object>;
const perguntasDe = (m: Minicurso) => m.perguntas as unknown as MinicursoPergunta[];
const slidesDe = (m: Minicurso) => (m.slides ?? []) as unknown as string[];
const temMaterial = (m: Minicurso) => !!m.apresentacaoPublicId || !!m.videoUrl || slidesDe(m).length > 0;
/** Junta o que já estava gravado com o que chegou, sem repetir nem aceitar posição que não existe. */
const juntarPosicoes = (gravadas: number[] | undefined, novas: unknown, total: number) =>
  [...new Set([...(gravadas ?? []), ...(Array.isArray(novas) ? novas.slice(0, MAX_SLIDES) : [])])]
    .filter((n) => Number.isInteger(n) && n >= 0 && n < total)
    .sort((a, b) => a - b);
const explicacoesDe = (m: Minicurso) => m.explicacoes as unknown as MinicursoExplicacao[];

/**
 * Minicurso de cada reunião: a equipe cadastra, a família faz no portal (ou a equipe
 * lança por ela) e, para quem faltou, concluir registra a reposição.
 */
@Injectable()
export class MinicursosService {
  private readonly logger = new Logger('PreOcupacaoMinicursosService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ─── Equipe (CRM) ───────────────────────────────────────────────────────────

  async detalhe(tenantId: string, atividadeId: string) {
    await this.atividadeOuErro(tenantId, atividadeId);
    const m = await this.prisma.preOcupacaoMinicurso.findFirst({ where: { atividadeId, tenantId } });
    if (!m) return { minicurso: null, faltas: [], familias: [] };
    const [familias, participacoes, progressos, tentativas] = await Promise.all([
      this.prisma.preOcupacaoFamilia.findMany({
        where: { tenantId, status: 'ATIVA' },
        select: { id: true, numero: true, lead: { select: { nome: true, nomeCorreto: true } } },
        orderBy: { numero: 'asc' },
      }),
      this.prisma.preOcupacaoAtividadeParticipante.findMany({
        where: { atividadeId },
        select: { familiaId: true, status: true, reposicaoEm: true },
      }),
      this.prisma.preOcupacaoMinicursoProgresso.findMany({ where: { minicursoId: m.id } }),
      this.prisma.preOcupacaoMinicursoTentativa.findMany({
        where: { minicursoId: m.id },
        orderBy: { criadoEm: 'desc' },
      }),
    ]);
    const presenca = new Map(participacoes.map((p) => [p.familiaId, situacaoPresenca(p)]));
    const progresso = new Map(progressos.map((p) => [p.familiaId, p]));
    return {
      minicurso: this.paraEquipe(m),
      faltas: this.faltas(m),
      familias: familias.map((f) => ({
        id: f.id,
        numero: f.numero,
        nome: f.lead.nomeCorreto || f.lead.nome,
        presenca: presenca.get(f.id) ?? null,
        abertoEm: progresso.get(f.id)?.abertoEm ?? null,
        apresentacaoVistaEm: progresso.get(f.id)?.apresentacaoVistaEm ?? null,
        concluidoEm: progresso.get(f.id)?.concluidoEm ?? null,
        videoPercentual: Math.round(((progresso.get(f.id)?.videoPartes.length ?? 0) / PARTES_VIDEO) * 100),
        slidesVistos: juntarPosicoes(progresso.get(f.id)?.slidesVistos, [], slidesDe(m).length).length,
        avancoEm: progresso.get(f.id)?.avancoEm ?? null,
        tentativas: tentativas.filter((t) => t.familiaId === f.id),
      })),
    };
  }

  async salvar(
    tenantId: string,
    atividadeId: string,
    body: { titulo?: string; introducao?: string; explicacoes?: unknown; perguntas?: unknown },
    por: string,
  ) {
    await this.atividadeOuErro(tenantId, atividadeId);
    const titulo = String(body?.titulo ?? '').trim().slice(0, 200);
    if (!titulo) throw new BadRequestException('Preencha o título da apresentação.');
    const dados = {
      titulo,
      introducao: String(body.introducao ?? '').trim().slice(0, 5000) || null,
      explicacoes: normalizarExplicacoes(body.explicacoes) as unknown as Prisma.InputJsonValue,
      perguntas: normalizarPerguntasMinicurso(body.perguntas) as unknown as Prisma.InputJsonValue,
    };
    const atual = await this.prisma.preOcupacaoMinicurso.findFirst({ where: { atividadeId, tenantId } });
    if (atual?.status === 'PUBLICADO') {
      const faltas = this.faltas({ ...atual, ...dados } as Minicurso);
      if (faltas.length) throw new BadRequestException(`A apresentação está no ar. ${faltas.join(' ')}`);
    }
    const m = await this.prisma.preOcupacaoMinicurso.upsert({
      where: { atividadeId },
      create: { ...dados, tenantId, atividadeId, criadoPor: por },
      update: dados,
    });
    await this.registrar(tenantId, 'PRE_OCUPACAO_MINICURSO_SALVO', m.id, { atividadeId, por });
    return { minicurso: this.paraEquipe(m), faltas: this.faltas(m) };
  }

  async anexarApresentacao(tenantId: string, atividadeId: string, file: any, por: string) {
    const m = await this.minicursoOuErro(tenantId, atividadeId);
    if (!file?.buffer) throw new BadRequestException('Arquivo é obrigatório.');
    if (file.mimetype !== 'application/pdf') throw new BadRequestException('Envie a apresentação em PDF.');
    if (file.size > LIMITE_APRESENTACAO) throw new BadRequestException('O PDF pode ter no máximo 10 MB.');
    const { url, publicId } = await uploadPreOcupacaoFile(file, tenantId, `minicursos/${m.id}`);
    const salvo = await this.prisma.preOcupacaoMinicurso.update({
      where: { id: m.id },
      data: {
        apresentacaoUrl: url,
        apresentacaoPublicId: publicId,
        apresentacaoNome: file.originalname || 'apresentacao.pdf',
        apresentacaoMime: file.mimetype,
      },
    });
    await this.registrar(tenantId, 'PRE_OCUPACAO_MINICURSO_SALVO', m.id, { atividadeId, por, apresentacao: publicId });
    return { minicurso: this.paraEquipe(salvo), faltas: this.faltas(salvo) };
  }

  async anexarVideo(tenantId: string, atividadeId: string, file: any, por: string) {
    const m = await this.minicursoOuErro(tenantId, atividadeId);
    if (!file?.buffer) throw new BadRequestException('Arquivo é obrigatório.');
    if (file.mimetype !== 'video/mp4') throw new BadRequestException('Envie o vídeo em MP4.');
    if (file.size > LIMITE_VIDEO) throw new BadRequestException('O vídeo pode ter no máximo 60 MB.');
    const { url } = await uploadPreOcupacaoFile(file, tenantId, `minicursos/${m.id}`, { public: true });
    return this.salvarMaterial(m, { videoUrl: url, videoNome: file.originalname || 'video.mp4' }, por);
  }

  /** Troca todos os slides de uma vez: a ordem é a do número no nome do arquivo. */
  async anexarSlides(tenantId: string, atividadeId: string, files: any[], por: string) {
    const m = await this.minicursoOuErro(tenantId, atividadeId);
    if (!files?.length) throw new BadRequestException('Escolha as imagens dos slides.');
    if (files.some((f) => !['image/jpeg', 'image/png'].includes(f.mimetype))) {
      throw new BadRequestException('Envie os slides como imagem (JPG ou PNG).');
    }
    const slides: string[] = [];
    for (const f of ordenarSlides(files)) {
      slides.push((await uploadPreOcupacaoFile(f, tenantId, `minicursos/${m.id}`, { public: true })).url);
    }
    return this.salvarMaterial(m, { slides }, por);
  }

  private async salvarMaterial(m: Minicurso, data: Prisma.PreOcupacaoMinicursoUpdateInput, por: string) {
    const salvo = await this.prisma.preOcupacaoMinicurso.update({ where: { id: m.id }, data });
    await this.registrar(m.tenantId, 'PRE_OCUPACAO_MINICURSO_SALVO', m.id, {
      atividadeId: m.atividadeId, por, material: Object.keys(data),
    });
    return { minicurso: this.paraEquipe(salvo), faltas: this.faltas(salvo) };
  }

  async publicar(tenantId: string, atividadeId: string, publicar: boolean, por: string) {
    const m = await this.minicursoOuErro(tenantId, atividadeId);
    if (publicar) {
      const faltas = this.faltas(m);
      if (faltas.length) throw new BadRequestException(faltas.join(' '));
    }
    const salvo = await this.prisma.preOcupacaoMinicurso.update({
      where: { id: m.id },
      data: publicar
        ? { status: 'PUBLICADO', publicadoEm: m.publicadoEm ?? new Date(), publicadoPor: por }
        : { status: 'RASCUNHO' },
    });
    await this.registrar(
      tenantId,
      publicar ? 'PRE_OCUPACAO_MINICURSO_PUBLICADO' : 'PRE_OCUPACAO_MINICURSO_DESPUBLICADO',
      m.id,
      { atividadeId, por },
    );
    return { minicurso: this.paraEquipe(salvo), faltas: this.faltas(salvo) };
  }

  /** Lançamento manual: a família respondeu no plantão, por telefone ou no papel. */
  async lancarManual(
    tenantId: string,
    atividadeId: string,
    familiaId: string,
    body: { dia?: string; respostas?: unknown; observacao?: string },
    por: string,
  ) {
    const atividade = await this.atividadeOuErro(tenantId, atividadeId);
    const m = await this.minicursoOuErro(tenantId, atividadeId);
    if (m.status !== 'PUBLICADO') throw new BadRequestException('Publique a apresentação antes de lançar respostas.');
    const familia = await this.prisma.preOcupacaoFamilia.findFirst({
      where: { id: familiaId, tenantId, status: 'ATIVA' },
      select: { id: true },
    });
    if (!familia) throw new NotFoundException('Família não encontrada.');
    if (!body?.dia) throw new BadRequestException('Informe o dia em que a família respondeu.');
    const feitoEm = dataReposicao(body.dia, atividade.dataAgendada);
    const r = await this.gravarTentativa(m, familiaId, body.respostas, {
      origem: 'MANUAL',
      feitoEm,
      lancadoPor: por,
      observacao: String(body.observacao ?? '').trim().slice(0, 1000) || null,
    });
    await this.registrar(tenantId, 'PRE_OCUPACAO_MINICURSO_LANCADO', m.id, {
      atividadeId, familiaId, por, acertos: r.acertos, total: r.total, aprovado: r.aprovado, feitoEm,
    });
    return r;
  }

  async apresentacaoEquipe(tenantId: string, atividadeId: string) {
    return this.baixarApresentacao(await this.minicursoOuErro(tenantId, atividadeId));
  }

  // ─── Família (portal) ───────────────────────────────────────────────────────

  /** Todos os minicursos no ar, inclusive das reuniões em que a família esteve. */
  async listarDaFamilia(tenantId: string, familiaId: string) {
    const lista = await this.prisma.preOcupacaoMinicurso.findMany({
      where: { tenantId, status: 'PUBLICADO' },
      include: this.incluirFamilia(familiaId),
    });
    return lista
      .sort((a, b) => b.atividade.dataAgendada.getTime() - a.atividade.dataAgendada.getTime())
      .map((m) => this.resumoFamilia(m));
  }

  /** `soVer`: aberto pela equipe no lugar da família, então não marca que a família abriu. */
  async abrirDaFamilia(tenantId: string, familiaId: string, id: string, soVer = false) {
    const m = await this.publicadoOuErro(tenantId, familiaId, id);
    if (!soVer && !m.progressos[0]?.abertoEm) {
      const abertoEm = new Date();
      await this.prisma.preOcupacaoMinicursoProgresso.upsert({
        where: { minicursoId_familiaId: { minicursoId: id, familiaId } },
        create: { minicursoId: id, familiaId, abertoEm },
        update: { abertoEm },
      });
    }
    return {
      ...this.resumoFamilia(m),
      introducao: m.introducao,
      explicacoes: explicacoesDe(m),
      temApresentacao: !!m.apresentacaoPublicId,
      videoUrl: m.videoUrl,
      slides: slidesDe(m),
      apresentacaoVista: !!m.progressos[0]?.apresentacaoVistaEm,
      // A resposta certa nunca vai para o navegador da família
      perguntas: perguntasDe(m).map((p) => ({ id: p.id, enunciado: p.enunciado, opcoes: p.opcoes })),
    };
  }

  async apresentacaoDaFamilia(tenantId: string, familiaId: string, id: string, soVer = false) {
    const m = await this.publicadoOuErro(tenantId, familiaId, id);
    const arquivo = await this.baixarApresentacao(m);
    if (!soVer) await this.marcarVisto(m, familiaId);
    return arquivo;
  }

  /** A família começou o vídeo ou passou os slides: libera as perguntas. */
  async vistoDaFamilia(tenantId: string, familiaId: string, id: string) {
    const m = await this.publicadoOuErro(tenantId, familiaId, id);
    if (!temMaterial(m)) throw new BadRequestException('Esta apresentação não tem vídeo nem slides.');
    await this.marcarVisto(m, familiaId);
    return { ok: true };
  }

  /** Até onde a família chegou. Só soma: ver de novo ou em outro aparelho nunca diminui. */
  async avancoDaFamilia(tenantId: string, familiaId: string, id: string, body: { video?: unknown; slides?: unknown }) {
    const m = await this.publicadoOuErro(tenantId, familiaId, id);
    const atual = m.progressos[0];
    const agora = new Date();
    const dados = {
      videoPartes: juntarPosicoes(atual?.videoPartes, body?.video, m.videoUrl ? PARTES_VIDEO : 0),
      slidesVistos: juntarPosicoes(atual?.slidesVistos, body?.slides, slidesDe(m).length),
      avancoEm: agora,
    };
    await this.prisma.preOcupacaoMinicursoProgresso.upsert({
      where: { minicursoId_familiaId: { minicursoId: id, familiaId } },
      create: { minicursoId: id, familiaId, abertoEm: agora, ...dados },
      update: dados,
    });
    return { ok: true };
  }

  private async marcarVisto(m: { id: string; progressos: { apresentacaoVistaEm: Date | null }[] }, familiaId: string) {
    if (m.progressos[0]?.apresentacaoVistaEm) return;
    const agora = new Date();
    await this.prisma.preOcupacaoMinicursoProgresso.upsert({
      where: { minicursoId_familiaId: { minicursoId: m.id, familiaId } },
      create: { minicursoId: m.id, familiaId, abertoEm: agora, apresentacaoVistaEm: agora },
      update: { apresentacaoVistaEm: agora },
    });
  }

  async responderDaFamilia(tenantId: string, familiaId: string, id: string, respostas: unknown) {
    const m = await this.publicadoOuErro(tenantId, familiaId, id);
    if (temMaterial(m) && !m.progressos[0]?.apresentacaoVistaEm) {
      throw new BadRequestException('Veja o vídeo ou os slides antes de responder as perguntas.');
    }
    const r = await this.gravarTentativa(m, familiaId, respostas, { origem: 'PORTAL', feitoEm: new Date() });
    if (r.aprovado) {
      await this.registrar(tenantId, 'PORTAL_FAMILIA_MINICURSO_CONCLUIDO', id, {
        familiaId, atividadeId: m.atividadeId, reposicaoRegistrada: r.reposicaoRegistrada,
      });
    }
    const explicacao = new Map(perguntasDe(m).map((p) => [p.id, p.explicacao]));
    return {
      aprovado: r.aprovado,
      acertos: r.acertos,
      total: r.total,
      reposicaoRegistrada: r.reposicaoRegistrada,
      resultado: r.itens.map((i) => ({
        perguntaId: i.perguntaId,
        correta: i.correta,
        explicacao: i.correta ? explicacao.get(i.perguntaId) || null : null,
      })),
    };
  }

  // ─── Internos ───────────────────────────────────────────────────────────────

  private async gravarTentativa(
    m: Minicurso,
    familiaId: string,
    respostas: unknown,
    dados: { origem: 'PORTAL' | 'MANUAL'; feitoEm: Date; lancadoPor?: string; observacao?: string | null },
  ) {
    const r = corrigirMinicurso(perguntasDe(m), respostas);
    const reposicaoRegistrada = await this.prisma.$transaction(async (tx) => {
      await tx.preOcupacaoMinicursoTentativa.create({
        data: {
          minicursoId: m.id,
          familiaId,
          ...dados,
          respostas: r.itens as unknown as Prisma.InputJsonValue,
          acertos: r.acertos,
          total: r.total,
          aprovado: r.aprovado,
        },
      });
      if (!r.aprovado) return false;
      await tx.preOcupacaoMinicursoProgresso.upsert({
        where: { minicursoId_familiaId: { minicursoId: m.id, familiaId } },
        create: { minicursoId: m.id, familiaId },
        update: {},
      });
      // Refazer depois de concluir não muda a data da primeira conclusão
      await tx.preOcupacaoMinicursoProgresso.updateMany({
        where: { minicursoId: m.id, familiaId, concluidoEm: null },
        data: { concluidoEm: dados.feitoEm },
      });
      // Só quem faltou tem reposição; quem esteve presente continua como presente
      const { count } = await tx.preOcupacaoAtividadeParticipante.updateMany({
        where: { atividadeId: m.atividadeId, familiaId, status: 'FALTOU', reposicaoEm: null },
        data: {
          reposicaoEm: dados.feitoEm,
          reposicaoPor: dados.origem === 'PORTAL' ? 'Minicurso no portal' : `Minicurso lançado por ${dados.lancadoPor}`,
        },
      });
      return count > 0;
    });
    return { ...r, reposicaoRegistrada };
  }

  private incluirFamilia(familiaId: string) {
    return {
      atividade: {
        select: {
          dataAgendada: true,
          participantes: { where: { familiaId }, select: { status: true, reposicaoEm: true } },
        },
      },
      progressos: { where: { familiaId } },
    };
  }

  private resumoFamilia(m: {
    id: string;
    titulo: string;
    atividade: { dataAgendada: Date; participantes: { status: string; reposicaoEm: Date | null }[] };
    progressos: { concluidoEm: Date | null }[];
  }) {
    const p = m.atividade.participantes[0];
    return {
      id: m.id,
      titulo: m.titulo,
      dataReuniao: m.atividade.dataAgendada,
      presenca: p ? situacaoPresenca(p) : null,
      concluidoEm: m.progressos[0]?.concluidoEm ?? null,
    };
  }

  private async publicadoOuErro(tenantId: string, familiaId: string, id: string) {
    const m = await this.prisma.preOcupacaoMinicurso.findFirst({
      where: { id, tenantId, status: 'PUBLICADO' },
      include: this.incluirFamilia(familiaId),
    });
    if (!m) throw new NotFoundException('Apresentação não encontrada.');
    return m;
  }

  private async baixarApresentacao(m: Minicurso) {
    const publicId = m.apresentacaoPublicId;
    if (!publicId) throw new NotFoundException('Esta apresentação não tem PDF.');
    const assinar = (pid: string) =>
      (cloudinary.utils as any).private_download_url(pid, '', {
        resource_type: 'raw',
        type: 'authenticated',
        expires_at: Math.floor(Date.now() / 1000) + 120,
        attachment: false,
      }) as string;
    // O public_id de raw pode ou não trazer a extensão (ver CLAUDE.md)
    const urls = [assinar(publicId)];
    if (!publicId.endsWith('.pdf')) urls.push(assinar(`${publicId}.pdf`));
    if (m.apresentacaoUrl) urls.push(m.apresentacaoUrl);
    for (const url of urls) {
      const res = await fetch(url);
      if (res.ok && res.body) {
        return { stream: Readable.from(res.body as any), mimeType: m.apresentacaoMime || 'application/pdf' };
      }
    }
    this.logger.error(`Apresentação indisponível no storage: minicurso=${m.id}`);
    throw new NotFoundException('Não foi possível abrir a apresentação agora. Tente novamente.');
  }

  private faltas(m: Minicurso) {
    return faltasParaPublicar({
      titulo: m.titulo,
      explicacoes: explicacoesDe(m),
      perguntas: perguntasDe(m),
      temApresentacao: !!m.apresentacaoPublicId,
      temVideo: !!m.videoUrl,
      temSlides: slidesDe(m).length > 0,
    });
  }

  private paraEquipe(m: Minicurso) {
    const { id, titulo, introducao, explicacoes, perguntas, apresentacaoNome, status, publicadoEm, publicadoPor } = m;
    return {
      id, titulo, introducao, explicacoes, perguntas, apresentacaoNome, status, publicadoEm, publicadoPor,
      videoUrl: m.videoUrl, videoNome: m.videoNome, slides: slidesDe(m),
    };
  }

  private async atividadeOuErro(tenantId: string, id: string) {
    const a = await this.prisma.preOcupacaoAtividade.findFirst({ where: { id, tenantId } });
    if (!a) throw new NotFoundException('Sessão não encontrada.');
    return a;
  }

  private async minicursoOuErro(tenantId: string, atividadeId: string) {
    const m = await this.prisma.preOcupacaoMinicurso.findFirst({ where: { atividadeId, tenantId } });
    if (!m) throw new NotFoundException('Salve a apresentação primeiro.');
    return m;
  }

  private registrar(
    tenantId: string,
    action: Parameters<AuditService['log']>[0]['action'],
    resourceId: string,
    metadata: Record<string, any>,
  ) {
    return this.audit.log({ tenantId, action, resourceType: 'PreOcupacaoMinicurso', resourceId, metadata });
  }
}
