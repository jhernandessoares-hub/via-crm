import { hashConviteToken } from '../pre-ocupacao-convite-token.util';
import { FamiliaAuthGuard } from './familia-auth.guard';
import { PortalAuthService, SESSAO_MS } from './portal-auth.service';

const familia = (id: string, cpf: string, conjuge?: string) => ({
  id,
  leadId: `l-${id}`,
  lead: { cpf, participantes: conjuge ? [{ id: `c-${id}`, cpf: conjuge }] : [] },
});
const ctx = { familiaId: 'f1', tenantId: 't1', leadId: 'l-f1', jti: 'j1', nome: 'Ana', participanteId: null, expiraEm: new Date() };

function montar() {
  const sessao = {
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn().mockResolvedValue({ familiaId: 'f1', familia: { leadId: 'l-f1' } }),
    create: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  };
  const prisma: any = {
    tenantSite: { findUnique: jest.fn().mockResolvedValue({ tenantId: 't1' }) },
    preOcupacaoFamilia: { findMany: jest.fn().mockResolvedValue([familia('f1', '111.444.777-35')]) },
    preOcupacaoFamiliaSession: sessao,
  };
  const jwt = { sign: jest.fn().mockReturnValue('token') };
  const svc = new PortalAuthService(prisma, jwt as any, { log: jest.fn() } as any, {} as any);
  const enviar = jest.fn();
  (svc as any).getLeadsService = async () => ({ sendWhatsappMessage: enviar });
  return { svc, prisma, sessao, jwt, enviar };
}
const aguardarEnvio = () => new Promise((r) => setImmediate(r));

describe('PortalAuthService', () => {
  const antes = process.env.WEBHOOK_HMAC_SECRET;
  beforeAll(() => (process.env.WEBHOOK_HMAC_SECRET = 'teste'));
  afterAll(() => {
    if (antes === undefined) delete process.env.WEBHOOK_HMAC_SECRET;
    else process.env.WEBHOOK_HMAC_SECRET = antes;
  });

  it('envia o código, guarda só o hash e não o deixa no histórico', async () => {
    const { svc, sessao, enviar } = montar();
    const { pedidoId } = await svc.pedirCodigo('sp9', '111.444.777-35');
    await aguardarEnvio();
    const [, leadId, msg] = enviar.mock.calls[0];
    const codigo = msg.message.match(/\d{6}/)[0];
    expect(leadId).toBe('l-f1');
    expect(msg.textoHistorico).not.toContain(codigo);
    const { data } = sessao.create.mock.calls[0][0];
    expect(data).toMatchObject({ jti: pedidoId, codigoHash: hashConviteToken(`${pedidoId}:${codigo}`) });
    expect(data.liberadoAte).toBeUndefined();
  });

  it('responde igual para CPF desconhecido, repetido, no limite ou com falha no envio', async () => {
    const formato = { pedidoId: expect.any(String) };
    const { svc, prisma, sessao, enviar } = montar();
    expect(await svc.pedirCodigo('sp9', '52998224725')).toEqual(formato);
    prisma.preOcupacaoFamilia.findMany.mockResolvedValueOnce([familia('f1', '11144477735'), familia('f2', '11144477735')]);
    expect(await svc.pedirCodigo('sp9', '11144477735')).toEqual(formato);
    const velho = new Date(Date.now() - 3_600_000);
    sessao.findMany.mockResolvedValueOnce(Array(12).fill({ jti: 'x', codigoEnviadoEm: velho, codigoHash: null, revokedAt: null }));
    expect(await svc.pedirCodigo('sp9', '11144477735')).toEqual(formato);
    expect(sessao.create).not.toHaveBeenCalled();
    enviar.mockRejectedValueOnce(new Error('WhatsApp fora'));
    expect(await svc.pedirCodigo('sp9', '11144477735')).toEqual(formato);
    await aguardarEnvio();
    expect(sessao.deleteMany).toHaveBeenCalled();
  });

  it('pedir de novo em menos de 1 minuto mantém o código que já saiu', async () => {
    const { svc, sessao, enviar } = montar();
    sessao.findMany.mockResolvedValue([{ jti: 'atual', codigoEnviadoEm: new Date(), codigoHash: 'h', revokedAt: null }]);
    expect(await svc.pedirCodigo('sp9', '11144477735')).toEqual({ pedidoId: 'atual' });
    expect(enviar).not.toHaveBeenCalled();
  });

  it('código certo abre 3 horas; errado, vencido ou de outro site não abre', async () => {
    const { svc, sessao, jwt } = montar();
    sessao.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(svc.confirmarCodigo('sp9', 'p1', '123456')).rejects.toThrow('incorreto ou vencido');
    sessao.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(svc.confirmarCodigo('sp9', 'p1', '123456')).rejects.toThrow('incorreto ou vencido');
    expect(jwt.sign).not.toHaveBeenCalled();
    sessao.updateMany.mockClear();
    sessao.updateMany.mockResolvedValue({ count: 1 });
    expect(await svc.confirmarCodigo('sp9', 'p1', '123456')).toEqual({ token: 'token', restanteMs: 3 * 3_600_000 });
    const [gasta, abre] = sessao.updateMany.mock.calls.map((c: any) => c[0]);
    expect(gasta.where).toMatchObject({ jti: 'p1', revokedAt: null, familia: { tenantId: 't1', status: 'ATIVA' } });
    expect(abre.where.codigoHash).toBe(hashConviteToken('p1:123456'));
    expect(abre.data.liberadoAte.getTime()).toBeLessThanOrEqual(Date.now() + SESSAO_MS);
  });

  it('código fixo só vale para o CPF de teste no ambiente dev', async () => {
    const { RAILWAY_ENVIRONMENT_NAME: amb, PORTAL_TESTE_CPF: cpfAntes } = process.env;
    process.env.PORTAL_TESTE_CPF = '11144477735';
    const fixo = async (ambiente: string, cpfDoLead: string) => {
      process.env.RAILWAY_ENVIRONMENT_NAME = ambiente;
      const { svc, prisma, sessao, enviar } = montar();
      prisma.lead = { findFirst: jest.fn().mockResolvedValue({ cpf: cpfDoLead }) };
      const { pedidoId } = await svc.pedirRenovacao(ctx);
      const usouFixo = sessao.create.mock.calls[0][0].data.codigoHash === hashConviteToken(`${pedidoId}:000000`);
      return [usouFixo, enviar.mock.calls.length];
    };
    try {
      expect(await fixo('dev', '111.444.777-35')).toEqual([true, 0]);
      expect(await fixo('dev', '52998224725')).toEqual([false, 1]);
      expect(await fixo('production', '111.444.777-35')).toEqual([false, 1]);
    } finally {
      if (amb === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
      else process.env.RAILWAY_ENVIRONMENT_NAME = amb;
      if (cpfAntes === undefined) delete process.env.PORTAL_TESTE_CPF;
      else process.env.PORTAL_TESTE_CPF = cpfAntes;
    }
  });

  it('ver como a família: 30 minutos, registra quem abriu e respeita o tenant', async () => {
    const { svc, prisma, sessao, jwt } = montar();
    const log = (svc as any).audit.log;
    prisma.tenantSite.findFirst = jest.fn().mockResolvedValue({ slug: 'sp9' });
    prisma.preOcupacaoFamilia.findFirst = jest.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: 'f1' });
    await expect(svc.visualizarComo('t1', 'de-outro', 'u1')).rejects.toThrow('não encontrada');
    expect(await svc.visualizarComo('t1', 'f1', 'u1')).toEqual({ slug: 'sp9', token: 'token' });
    expect(prisma.preOcupacaoFamilia.findFirst.mock.calls[1][0].where).toMatchObject({ id: 'f1', tenantId: 't1', status: 'ATIVA' });
    expect(jwt.sign).toHaveBeenCalledWith(expect.objectContaining({ visualizadoPor: 'u1' }), { expiresIn: 1800 });
    expect(sessao.create).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', action: 'PORTAL_FAMILIA_VISUALIZADO', resourceId: 'f1' }));
  });

  describe('cônjuge', () => {
    const TITULAR = '11144477735';
    const CONJUGE = '52998224725';
    const comConjuge = (telefone: string | null) => {
      const m = montar();
      m.prisma.preOcupacaoFamilia.findMany.mockResolvedValue([familia('f1', TITULAR, '529.982.247-25')]);
      m.prisma.leadParticipante = {
        findFirst: jest.fn().mockResolvedValue({ nome: 'João Exemplo', telefone, lead: { telefone: '5511988879000' } }),
      };
      return m;
    };

    it('com telefone próprio, recebe o código no telefone dele', async () => {
      const { svc, prisma, sessao, enviar } = comConjuge('(11) 97777-1234');
      await svc.pedirCodigo('sp9', CONJUGE);
      await aguardarEnvio();
      expect(enviar.mock.calls[0][2]).toMatchObject({ participanteId: 'c-f1', message: expect.stringContaining('Seu código') });
      expect(sessao.create.mock.calls[0][0].data).toMatchObject({ familiaId: 'f1', participanteId: 'c-f1' });
      const { where } = prisma.preOcupacaoFamilia.findMany.mock.calls[0][0].select.lead.select.participantes;
      expect(where.classificacao).toBe('CONJUGE');
    });

    it('sem telefone próprio, ou com o mesmo do titular, o titular recebe e é avisado de quem pediu', async () => {
      for (const telefone of [null, '123', '11988879000']) {
        const { svc, enviar } = comConjuge(telefone);
        await svc.pedirCodigo('sp9', CONJUGE);
        await aguardarEnvio();
        const msg = enviar.mock.calls[0][2];
        expect(msg.participanteId).toBeUndefined();
        expect(msg.message).toContain('João, cônjuge no seu cadastro');
        expect(msg.textoHistorico).not.toMatch(/\d{6}/);
      }
    });

    it('titular entra na própria família mesmo sendo cônjuge em outra; cônjuge de duas não entra', async () => {
      const { svc, prisma, sessao } = comConjuge(null);
      prisma.preOcupacaoFamilia.findMany.mockResolvedValueOnce([familia('f1', TITULAR, CONJUGE), familia('f2', CONJUGE)]);
      await svc.pedirCodigo('sp9', CONJUGE);
      expect(sessao.create.mock.calls[0][0].data).toMatchObject({ familiaId: 'f2', participanteId: null });
      sessao.create.mockClear();
      prisma.preOcupacaoFamilia.findMany.mockResolvedValueOnce([familia('f1', TITULAR, CONJUGE), familia('f3', '39053344705', CONJUGE)]);
      await svc.pedirCodigo('sp9', CONJUGE);
      expect(sessao.create).not.toHaveBeenCalled();
    });

    it('não herda o pedido que o titular acabou de fazer', async () => {
      const { svc, sessao } = comConjuge(null);
      sessao.findMany.mockResolvedValue([
        { jti: 'do-titular', codigoEnviadoEm: new Date(), codigoHash: 'h', revokedAt: null, participanteId: null },
      ]);
      expect((await svc.pedirCodigo('sp9', CONJUGE)).pedidoId).not.toBe('do-titular');
      expect((await svc.pedirCodigo('sp9', TITULAR)).pedidoId).toBe('do-titular');
    });

    it('registra na auditoria quem entrou', async () => {
      const { svc, sessao } = comConjuge(null);
      sessao.updateMany.mockResolvedValue({ count: 1 });
      sessao.findUnique.mockResolvedValue({ familiaId: 'f1', participanteId: 'c-f1', familia: { leadId: 'l-f1' } });
      await svc.confirmarCodigo('sp9', 'p1', '123456');
      expect((svc as any).audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PORTAL_FAMILIA_LOGIN', metadata: { quem: 'CONJUGE', participanteId: 'c-f1' } }),
      );
    });
  });

  it('na renovação, avisa quando o WhatsApp falha', async () => {
    const { svc, enviar } = montar();
    enviar.mockRejectedValueOnce(new Error('fora'));
    await expect(svc.pedirRenovacao(ctx)).rejects.toThrow('Não conseguimos enviar');
  });
});

describe('FamiliaAuthGuard', () => {
  const abrir = (sessao: any, extra: any = {}, pedido: any = { method: 'GET', path: '/me' }) => {
    const req: any = { headers: { authorization: 'Bearer x' }, ...pedido };
    const prisma: any = {
      preOcupacaoFamiliaSession: { findUnique: jest.fn().mockResolvedValue(sessao) },
      preOcupacaoFamilia: {
        findFirst: jest.fn().mockResolvedValue({ id: 'f1', tenantId: 't1', leadId: 'l1', lead: { nome: 'Ana', nomeCorreto: null } }),
      },
    };
    const jwt: any = { verify: () => ({ isFamiliaPortal: true, sub: 'f1', jti: 'j1', tenantId: 't1', ...extra }) };
    return new FamiliaAuthGuard(jwt, prisma).canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as any);
  };
  const depois = new Date(Date.now() + 60_000);

  it('quem está só vendo lê e sai, mas não grava nada', async () => {
    const sessao = { familiaId: 'f1', revokedAt: null, liberadoAte: depois };
    const ver = { visualizadoPor: 'u1' };
    const rota = (method: string, path: string) => ({ method, path: `/pre-ocupacao-portal/${path}` });
    await expect(abrir(sessao, ver, rota('GET', 'documentos'))).resolves.toBe(true);
    await expect(abrir(sessao, ver, rota('POST', 'logout'))).resolves.toBe(true);
    for (const p of ['demandas', 'minicursos/m1/respostas', 'renovar']) {
      await expect(abrir(sessao, ver, rota('POST', p))).rejects.toThrow('Nada é gravado');
      await expect(abrir(sessao, {}, rota('POST', p))).resolves.toBe(true);
    }
  });

  it('cônjuge perde o acesso na hora se sair do cadastro ou mudar de vínculo', async () => {
    const base = { familiaId: 'f1', revokedAt: null, liberadoAte: depois, participanteId: 'c1' };
    const conjuge = { nome: 'João', classificacao: 'CONJUGE', leadId: 'l1' };
    await expect(abrir({ ...base, participante: conjuge })).resolves.toBe(true);
    for (const participante of [null, { ...conjuge, classificacao: 'OUTRO' }, { ...conjuge, leadId: 'l2' }]) {
      await expect(abrir({ ...base, participante })).rejects.toThrow('Acesso não disponível');
    }
  });

  it('só aceita sessão com código confirmado e dentro das 3 horas', async () => {
    const base = { familiaId: 'f1', revokedAt: null, expiresAt: depois };
    await expect(abrir({ ...base, liberadoAte: depois })).resolves.toBe(true);
    await expect(abrir({ ...base, liberadoAte: null })).rejects.toThrow('expirada'); // login antigo
    await expect(abrir({ ...base, liberadoAte: new Date(Date.now() - 1) })).rejects.toThrow('expirada');
    await expect(abrir({ ...base, liberadoAte: depois, revokedAt: new Date() })).rejects.toThrow('expirada');
  });
});
