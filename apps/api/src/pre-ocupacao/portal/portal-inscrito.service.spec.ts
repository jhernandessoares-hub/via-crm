import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { hashConviteToken } from '../pre-ocupacao-convite-token.util';
import { DOCUMENTOS_DO_PORTAL, PortalInscritoService } from './portal-inscrito.service';

jest.mock('../../lead-documents/lead-documents.service', () => ({ LeadDocumentsService: class {} }));

const f = { familiaId: 'f1', tenantId: 't1', leadId: 'l1', jti: 'j1', nomeFamilia: 'Ana' };

function montar(liberadoAte: Date | null = null) {
  const prisma: any = {
    lead: {
      findFirst: jest.fn().mockResolvedValue({
        nome: 'Ana',
        nomeCorreto: null,
        cpf: '11144477735',
        telefone: '5511988879000',
        participantes: [{ id: 'p', nome: 'Beto', classificacao: 'CONJUGE', cpf: '52998224725', telefone: null }],
        developmentUnits: [
          {
            nome: '34', andar: 3, quartos: 2, areaM2: 43.5, pne: false,
            tower: { nome: 'Bloco A' }, development: { nome: 'SIM José Bonifácio', endereco: null },
          },
        ],
      }),
    },
    leadDocument: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn() },
    preOcupacaoFamiliaSession: {
      findUnique: jest.fn().mockResolvedValue({ liberadoAte }),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const documentos = { viewDocument: jest.fn().mockResolvedValue('arquivo') };
  const svc = new PortalInscritoService(prisma, { log: jest.fn() } as any, documentos as any, {} as any);
  const sendWhatsappMessage = jest.fn();
  (svc as any).getLeadsService = async () => ({ sendWhatsappMessage });
  return { svc, prisma, documentos, sendWhatsappMessage };
}

describe('PortalInscritoService', () => {
  const antes = process.env.WEBHOOK_HMAC_SECRET;
  beforeAll(() => (process.env.WEBHOOK_HMAC_SECRET = 'teste'));
  afterAll(() => {
    if (antes === undefined) delete process.env.WEBHOOK_HMAC_SECRET;
    else process.env.WEBHOOK_HMAC_SECRET = antes;
  });
  const daquiAPouco = () => new Date(Date.now() + 60_000);

  it('esconde CPF e telefone até confirmar o código', async () => {
    const r = await montar().svc.minhasInformacoes(f);
    expect(r).toMatchObject({ liberado: false, cpf: '***.***.777-35', telefone: '*****-9000' });
    expect(r.unidades).toEqual([expect.objectContaining({ torre: 'Bloco A', unidade: '34', andar: 3 })]);
    expect(JSON.stringify(r)).not.toContain('52998224725');
    const completo = await montar(daquiAPouco()).svc.minhasInformacoes(f);
    expect(completo.participantes[0].cpf).toBe('52998224725');
  });

  it('não abre o contrato sem código, nem com liberação vencida', async () => {
    for (const ate of [null, new Date(Date.now() - 1000)]) {
      const { svc, documentos } = montar(ate);
      await expect(svc.abrirDocumento(f, 'd1')).rejects.toThrow(ForbiddenException);
      expect(documentos.viewDocument).not.toHaveBeenCalled();
    }
  });

  it('só entrega documento do próprio lead, e das evidências só o contrato', async () => {
    const { svc, prisma, documentos } = montar(daquiAPouco());
    prisma.leadDocument.findFirst.mockResolvedValue(null);
    await expect(svc.abrirDocumento(f, 'rg-ou-de-outro')).rejects.toThrow(NotFoundException);
    expect(prisma.leadDocument.findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'rg-ou-de-outro',
      leadId: 'l1',
      tenantId: 't1',
      OR: [{ tipo: { not: 'EVIDENCIA_TRANSICAO' } }, { nome: { in: DOCUMENTOS_DO_PORTAL } }],
    });
    expect(documentos.viewDocument).not.toHaveBeenCalled();
  });

  it('envia o código ao WhatsApp cadastrado e guarda só o hash', async () => {
    const { svc, prisma, sendWhatsappMessage } = montar();
    expect(await svc.enviarCodigo(f)).toEqual({ telefone: '*****-9000' });
    const codigo = sendWhatsappMessage.mock.calls[0][2].message.match(/\d{6}/)[0];
    const { data } = prisma.preOcupacaoFamiliaSession.update.mock.calls[0][0];
    expect(data.codigoHash).toBe(hashConviteToken(`j1:${codigo}`));
  });

  it('limita os envios por família, mesmo em outra sessão', async () => {
    const { svc, prisma, sendWhatsappMessage } = montar();
    prisma.preOcupacaoFamiliaSession.findMany.mockResolvedValue([{ codigoEnviadoEm: new Date(), codigoEnvios: 1 }]);
    await expect(svc.enviarCodigo(f)).rejects.toThrow('Aguarde 1 minuto');
    prisma.preOcupacaoFamiliaSession.findMany.mockResolvedValue([
      { codigoEnviadoEm: new Date(Date.now() - 3_600_000), codigoEnvios: 8 },
    ]);
    await expect(svc.enviarCodigo(f)).rejects.toThrow('Muitos códigos');
    expect(sendWhatsappMessage).not.toHaveBeenCalled();
  });

  it('código errado não libera; vencido ou sem tentativas pede outro', async () => {
    const { svc, prisma } = montar();
    const { updateMany } = prisma.preOcupacaoFamiliaSession;
    updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(svc.confirmarCodigo(f, '123456')).rejects.toThrow('Código incorreto');
    updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(svc.confirmarCodigo(f, '123456')).rejects.toThrow('venceu');
    await expect(svc.confirmarCodigo(f, '12')).rejects.toThrow(BadRequestException);
    updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 });
    expect((await svc.confirmarCodigo(f, '123456')).liberadoAte.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('PortalInscritoService.reunioes', () => {
  it('lista toda reunião para a família, com a situação dela e só minicurso publicado', async () => {
    const passado = new Date('2026-11-28T13:00:00Z');
    const futuro = new Date(Date.now() + 86_400_000);
    const findMany = jest.fn().mockResolvedValue([
      { id: 'a3', titulo: null, categoria: 'GERACAO_RENDA', dataAgendada: futuro, local: null, participantes: [], minicurso: null },
      {
        id: 'a2', titulo: 'Reunião 2', categoria: 'ORGANIZACAO_CONDOMINIAL', dataAgendada: passado, local: 'Salão',
        participantes: [{ status: 'FALTOU', reposicaoEm: null }],
        minicurso: { id: 'm2', status: 'PUBLICADO', progressos: [] },
      },
      {
        id: 'a1', titulo: 'Reunião 1', categoria: 'REUNIAO_ORIENTACAO', dataAgendada: passado, local: null,
        participantes: [], minicurso: { id: 'm1', status: 'RASCUNHO', progressos: [] },
      },
    ]);
    const svc = new PortalInscritoService({ preOcupacaoAtividade: { findMany } } as any, {} as any, {} as any, {} as any);
    const r = await svc.reunioes({ familiaId: 'f1', tenantId: 't1', leadId: 'l1', jti: 'j1', nomeFamilia: 'Ana' });
    expect(findMany.mock.calls[0][0].where).toEqual({ tenantId: 't1' });
    expect(r.map((x) => [x.id, x.situacao, x.minicurso?.id ?? null])).toEqual([
      ['a3', 'AGENDADA', null],
      ['a2', 'FALTOU', 'm2'],
      ['a1', 'SEM_LANCAMENTO', null],
    ]);
    expect(r[0].titulo).toContain('Geração de Renda');
  });
});
