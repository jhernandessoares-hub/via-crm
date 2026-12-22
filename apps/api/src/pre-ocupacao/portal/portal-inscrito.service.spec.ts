import { NotFoundException } from '@nestjs/common';
import { PortalInscritoService } from './portal-inscrito.service';

jest.mock('../../lead-documents/lead-documents.service', () => ({ LeadDocumentsService: class {} }));

const f = { familiaId: 'f1', tenantId: 't1', leadId: 'l1', jti: 'j1', nomeFamilia: 'Ana', expiraEm: new Date() };

function montar() {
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
  };
  const documentos = { viewDocument: jest.fn().mockResolvedValue('arquivo') };
  const audit = { log: jest.fn() };
  const svc = new PortalInscritoService(prisma, audit as any, documentos as any);
  return { svc, prisma, documentos, audit };
}

describe('PortalInscritoService', () => {
  it('mostra cadastro completo, unidade e participantes', async () => {
    const r = await montar().svc.minhasInformacoes(f);
    expect(r).toMatchObject({ cpf: '11144477735', telefone: '5511988879000' });
    expect(r.unidades).toEqual([expect.objectContaining({ torre: 'Bloco A', unidade: '34', andar: 3 })]);
    expect(r.participantes[0].cpf).toBe('52998224725');
  });

  it('só entrega documento do próprio lead e da lista do portal, nunca documento pessoal', async () => {
    const { svc, prisma, documentos } = montar();
    prisma.leadDocument.findFirst.mockResolvedValue(null);
    await expect(svc.abrirDocumento(f, 'rg-ou-de-outro')).rejects.toThrow(NotFoundException);
    const { where } = prisma.leadDocument.findFirst.mock.calls[0][0];
    expect(where).toMatchObject({
      id: 'rg-ou-de-outro',
      leadId: 'l1',
      tenantId: 't1',
      tipo: 'EVIDENCIA_TRANSICAO',
    });
    expect(where.OR).toContainEqual({ nome: 'Termo de vistoria' });
    expect(where.OR).toContainEqual({ nome: { startsWith: 'Outros — ' } });
    expect(where.OR).toContainEqual({ nome: { startsWith: 'Contrato de financiamento registrado — ' } });
    expect(documentos.viewDocument).not.toHaveBeenCalled();
  });

  it('registra baixar separado de abrir, e informa a extensão do arquivo', async () => {
    const { svc, prisma, audit } = montar();
    prisma.leadDocument.findFirst.mockResolvedValue({ id: 'd1' });
    await svc.abrirDocumento(f, 'd1');
    await svc.abrirDocumento(f, 'd1', undefined, true);
    expect(audit.log.mock.calls.map(([l]) => l.action)).toEqual([
      'PORTAL_FAMILIA_DOCUMENTO_ABERTO',
      'PORTAL_FAMILIA_DOCUMENTO_BAIXADO',
    ]);
    prisma.leadDocument.findMany.mockResolvedValue([{ id: 'd1', nome: 'Termo de vistoria', filename: 'scan 01.PDF' }]);
    expect((await svc.meusDocumentos(f)).documentos).toEqual([{ id: 'd1', nome: 'Termo de vistoria', extensao: 'pdf' }]);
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
    const svc = new PortalInscritoService({ preOcupacaoAtividade: { findMany } } as any, {} as any, {} as any);
    const r = await svc.reunioes({ familiaId: 'f1', tenantId: 't1', leadId: 'l1', jti: 'j1', nomeFamilia: 'Ana', expiraEm: new Date() });
    expect(findMany.mock.calls[0][0].where).toEqual({ tenantId: 't1' });
    expect(r.map((x) => [x.id, x.situacao, x.minicurso?.id ?? null])).toEqual([
      ['a3', 'AGENDADA', null],
      ['a2', 'FALTOU', 'm2'],
      ['a1', 'SEM_LANCAMENTO', null],
    ]);
    expect(r[0].titulo).toContain('Geração de Renda');
  });
});
