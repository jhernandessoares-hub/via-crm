import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MinicursosService } from './minicursos.service';
import { corrigirMinicurso, faltasParaPublicar, normalizarPerguntasMinicurso, ordenarSlides } from './minicurso.util';

const perguntas = ['p1', 'p2', 'p3'].map((id) => ({
  id,
  enunciado: `Pergunta ${id}`,
  opcoes: [
    { id: `${id}-a`, texto: 'Certa' },
    { id: `${id}-b`, texto: 'Errada' },
  ],
  corretaId: `${id}-a`,
  explicacao: 'Porque sim',
}));
const certas = { p1: 'p1-a', p2: 'p2-a', p3: 'p3-a' };

function montar(opts: { progresso?: any; participante?: any; reposicoes?: number; status?: string; material?: any } = {}) {
  const minicurso = {
    id: 'm1',
    tenantId: 't1',
    atividadeId: 'a1',
    titulo: 'Condomínio',
    introducao: null,
    explicacoes: [{ titulo: 'x', texto: 'y' }],
    perguntas,
    apresentacaoPublicId: 'pid',
    status: opts.status ?? 'PUBLICADO',
    ...opts.material,
    atividade: {
      dataAgendada: new Date('2026-11-28T13:00:00Z'),
      participantes: opts.participante ? [opts.participante] : [],
    },
    progressos: opts.progresso ? [opts.progresso] : [],
  };
  const tx = {
    preOcupacaoMinicursoTentativa: { create: jest.fn() },
    preOcupacaoMinicursoProgresso: { upsert: jest.fn(), updateMany: jest.fn() },
    preOcupacaoAtividadeParticipante: { updateMany: jest.fn().mockResolvedValue({ count: opts.reposicoes ?? 1 }) },
  };
  const prisma: any = {
    preOcupacaoMinicurso: {
      findFirst: jest.fn().mockResolvedValue(minicurso),
      findMany: jest.fn().mockResolvedValue([minicurso]),
    },
    preOcupacaoAtividade: {
      findFirst: jest.fn().mockResolvedValue({ id: 'a1', dataAgendada: new Date('2026-11-28T13:00:00Z') }),
    },
    preOcupacaoFamilia: { findFirst: jest.fn().mockResolvedValue({ id: 'f1' }) },
    preOcupacaoMinicursoProgresso: { upsert: jest.fn() },
    $transaction: jest.fn((cb: any) => cb(tx)),
  };
  const svc = new MinicursosService(prisma, { log: jest.fn() } as any);
  return { svc, prisma, tx };
}

describe('MinicursosService', () => {
  const visto = { apresentacaoVistaEm: new Date(), concluidoEm: null };

  it('não manda a resposta certa para o portal', async () => {
    const { svc } = montar();
    const r = await svc.abrirDaFamilia('t1', 'f1', 'm1');
    expect(r.perguntas).toHaveLength(3);
    expect(JSON.stringify(r)).not.toContain('corretaId');
    expect(JSON.stringify(r)).not.toContain('Porque sim');
  });

  it('mostra o minicurso a quem esteve presente, com a marcação', async () => {
    const { svc } = montar({ participante: { status: 'CONCLUIDA', reposicaoEm: null } });
    expect((await svc.listarDaFamilia('t1', 'f1'))[0]).toMatchObject({ id: 'm1', presenca: 'PRESENTE' });
  });

  it('exige abrir a apresentação antes de responder', async () => {
    const { svc, tx } = montar();
    await expect(svc.responderDaFamilia('t1', 'f1', 'm1', certas)).rejects.toThrow(BadRequestException);
    expect(tx.preOcupacaoMinicursoTentativa.create).not.toHaveBeenCalled();
  });

  it('com vídeo ou slides também exige ver antes, e ver libera as perguntas', async () => {
    const material = { apresentacaoPublicId: null, videoUrl: 'https://v.mp4', slides: ['https://1.jpg'] };
    const { svc, prisma } = montar({ material });
    await expect(svc.responderDaFamilia('t1', 'f1', 'm1', certas)).rejects.toThrow(BadRequestException);
    expect(await svc.abrirDaFamilia('t1', 'f1', 'm1', true)).toMatchObject({
      videoUrl: 'https://v.mp4', slides: ['https://1.jpg'], temApresentacao: false,
    });
    await svc.vistoDaFamilia('t1', 'f1', 'm1');
    expect(prisma.preOcupacaoMinicursoProgresso.upsert.mock.calls[0][0].update.apresentacaoVistaEm).toBeInstanceOf(Date);
    const visto1 = montar({ material, progresso: visto });
    expect((await visto1.svc.responderDaFamilia('t1', 'f1', 'm1', certas)).aprovado).toBe(true);
  });

  it('o avanço soma ao que já estava gravado e ignora posição que não existe', async () => {
    const material = { videoUrl: 'https://v.mp4', slides: ['1', '2', '3'] };
    const { svc, prisma } = montar({ material, progresso: { ...visto, videoPartes: [0, 1], slidesVistos: [2] } });
    await svc.avancoDaFamilia('t1', 'f1', 'm1', { video: [1, 5, 20, -1, 'x'], slides: [0, 3] });
    const { update } = prisma.preOcupacaoMinicursoProgresso.upsert.mock.calls[0][0];
    expect(update).toMatchObject({ videoPartes: [0, 1, 5], slidesVistos: [0, 2] });
    expect(update).not.toHaveProperty('apresentacaoVistaEm');
    await svc.avancoDaFamilia('t1', 'f1', 'm1', { video: 'nada' });
    expect(prisma.preOcupacaoMinicursoProgresso.upsert.mock.calls[1][0].update.videoPartes).toEqual([0, 1]);
  });

  it('com erro guarda a tentativa, mas não conclui nem repõe a falta', async () => {
    const { svc, tx } = montar({ progresso: visto });
    const r = await svc.responderDaFamilia('t1', 'f1', 'm1', { ...certas, p2: 'p2-b' });
    expect(r).toMatchObject({ aprovado: false, acertos: 2, total: 3, reposicaoRegistrada: false });
    expect(r.resultado[1]).toEqual({ perguntaId: 'p2', correta: false, explicacao: null });
    expect(tx.preOcupacaoMinicursoTentativa.create).toHaveBeenCalled();
    expect(tx.preOcupacaoAtividadeParticipante.updateMany).not.toHaveBeenCalled();
  });

  it('tudo certo registra a reposição só de quem faltou e ainda não repôs', async () => {
    const { svc, tx } = montar({ progresso: visto });
    const r = await svc.responderDaFamilia('t1', 'f1', 'm1', certas);
    expect(r).toMatchObject({ aprovado: true, reposicaoRegistrada: true });
    expect(tx.preOcupacaoAtividadeParticipante.updateMany.mock.calls[0][0].where).toEqual({
      atividadeId: 'a1',
      familiaId: 'f1',
      status: 'FALTOU',
      reposicaoEm: null,
    });
  });

  it('lançamento manual guarda o dia informado e quem lançou', async () => {
    const { svc, tx } = montar();
    await svc.lancarManual('t1', 'a1', 'f1', { dia: '2026-12-01', respostas: certas }, 'Elza');
    expect(tx.preOcupacaoMinicursoTentativa.create.mock.calls[0][0].data).toMatchObject({
      origem: 'MANUAL',
      lancadoPor: 'Elza',
      feitoEm: new Date('2026-12-01T15:00:00Z'),
    });
    await expect(
      svc.lancarManual('t1', 'a1', 'f1', { dia: '2026-11-01', respostas: certas }, 'Elza'),
    ).rejects.toThrow(BadRequestException);
  });

  it('não abre minicurso que não está no ar ou é de outro tenant', async () => {
    const { svc, prisma } = montar();
    prisma.preOcupacaoMinicurso.findFirst.mockResolvedValue(null);
    await expect(svc.abrirDaFamilia('t2', 'f1', 'm1')).rejects.toThrow(NotFoundException);
    expect(prisma.preOcupacaoMinicurso.findFirst.mock.calls[0][0].where).toEqual({
      id: 'm1',
      tenantId: 't2',
      status: 'PUBLICADO',
    });
  });
});

describe('minicurso.util', () => {
  it('mantém a resposta certa ao trocar ids repetidos', () => {
    const [a, b] = normalizarPerguntasMinicurso([
      { id: 'x', enunciado: 'A', opcoes: [{ id: '1', texto: 's' }, { id: '2', texto: 'n' }], corretaId: '2' },
      { id: 'x', enunciado: 'B', opcoes: [{ id: '1', texto: 's' }, { id: '2', texto: 'n' }], corretaId: '1' },
    ]);
    expect(a.id).not.toBe(b.id);
    expect(a.opcoes.find((o) => o.id === a.corretaId)?.texto).toBe('n');
    expect(b.opcoes.find((o) => o.id === b.corretaId)?.texto).toBe('s');
  });

  it('lista o que falta para publicar', () => {
    const ok = { titulo: 'T', explicacoes: [{ titulo: '', texto: 'x' }], perguntas, temApresentacao: true, temVideo: false, temSlides: false };
    expect(faltasParaPublicar(ok)).toEqual([]);
    expect(faltasParaPublicar({ ...ok, perguntas: perguntas.slice(0, 2) })).toHaveLength(1);
    expect(faltasParaPublicar({ ...ok, perguntas: [{ ...perguntas[0], corretaId: null }, ...perguntas.slice(1)] })).toEqual([
      'Pergunta 1: marque a resposta certa.',
    ]);
  });

  it('com vídeo dispensa o PDF e o texto; sem nenhum material não publica', () => {
    const m = { titulo: 'x', explicacoes: [], perguntas, temApresentacao: false, temVideo: true, temSlides: false };
    expect(faltasParaPublicar(m)).toEqual([]);
    expect(faltasParaPublicar({ ...m, temVideo: false })).toHaveLength(2);
  });

  it('põe os slides na ordem do número', () => {
    const nomes = ordenarSlides([{ originalname: 's10.jpg' }, { originalname: 's2.jpg' }, { originalname: 's01.jpg' }]);
    expect(nomes.map((n) => n.originalname)).toEqual(['s01.jpg', 's2.jpg', 's10.jpg']);
  });

  it('recusa resposta faltando', () => {
    expect(() => corrigirMinicurso(perguntas, { p1: 'p1-a' })).toThrow(BadRequestException);
  });
});
