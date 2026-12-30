import { hashConviteToken } from '../pre-ocupacao-convite-token.util';
import { FamiliaAuthGuard } from './familia-auth.guard';
import { PortalAuthService, SESSAO_MS } from './portal-auth.service';

const familia = (id: string, cpf: string, outro?: string) => ({
  id,
  leadId: `l-${id}`,
  lead: { cpf, nome: 'Ana', nomeCorreto: null, participantes: outro ? [{ id: `p-${id}`, cpf: outro, nome: 'José Exemplo' }] : [] },
});
const ctx = { familiaId: 'f1', tenantId: 't1', leadId: 'l-f1', jti: 'j1', nome: 'Ana', participanteId: null, expiraEm: new Date() };

function montar() {
  const sessao = {
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn().mockResolvedValue({ familiaId: 'f1', familia: { leadId: 'l-f1' } }),
    create: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  };
  const prisma: any = {
    tenantSite: { findUnique: jest.fn().mockResolvedValue({ tenantId: 't1' }) },
    preOcupacaoFamilia: {
      findMany: jest.fn().mockResolvedValue([familia('f1', '111.444.777-35')]),
      findUnique: jest.fn().mockResolvedValue({ codigosLiberadosEm: null }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $executeRaw: jest.fn(),
    preOcupacaoFamiliaSession: sessao,
    lead: { findFirst: jest.fn().mockResolvedValue({ telefone: '5511988879000', cpf: null }) },
    auditLog: { count: jest.fn().mockResolvedValue(0) },
  };
  prisma.$transaction = jest.fn((f: any) => f(prisma));
  const alerta = { falhou: jest.fn(), enviou: jest.fn().mockResolvedValue(undefined) };
  const jwt = { sign: jest.fn().mockReturnValue('token') };
  const svc = new PortalAuthService(prisma, jwt as any, { log: jest.fn() } as any, {} as any, alerta as any);
  const enviar = jest.fn();
  (svc as any).getLeadsService = async () => ({ sendWhatsappMessage: enviar });
  return { svc, prisma, sessao, jwt, enviar, alerta };
}

describe('PortalAuthService', () => {
  const antes = process.env.WEBHOOK_HMAC_SECRET;
  beforeAll(() => (process.env.WEBHOOK_HMAC_SECRET = 'teste'));
  afterAll(() => {
    if (antes === undefined) delete process.env.WEBHOOK_HMAC_SECRET;
    else process.env.WEBHOOK_HMAC_SECRET = antes;
  });

  it('soma o tempo só enquanto o portal fica aberto', async () => {
    const { svc, sessao } = montar();
    const ha = (s: number) => sessao.findUnique.mockResolvedValueOnce({ ultimaAtividadeEm: s ? new Date(Date.now() - s * 1000) : null });
    const gravado = () => sessao.updateMany.mock.calls.at(-1)[0].data;
    ha(0);
    await svc.presenca('j1');
    expect(gravado().segundosNaTela).toBeUndefined();
    ha(60);
    await svc.presenca('j1');
    expect(gravado().segundosNaTela).toEqual({ increment: 60 });
    ha(3600);
    await svc.presenca('j1');
    expect(gravado().segundosNaTela).toBeUndefined();
    expect(gravado().ultimaAtividadeEm).toBeInstanceOf(Date);
  });

  it('envia o código, guarda só o hash e não o deixa no histórico', async () => {
    const { svc, sessao, enviar } = montar();
    const { pedidoId } = await svc.pedirCodigo('sp9', '111.444.777-35');
    const [, leadId, msg] = enviar.mock.calls[0];
    const codigo = msg.message.match(/\d{6}/)[0];
    expect(leadId).toBe('l-f1');
    expect(msg.textoHistorico).not.toContain(codigo);
    const { data } = sessao.create.mock.calls[0][0];
    expect(data).toMatchObject({ jti: pedidoId, codigoHash: hashConviteToken(`${pedidoId}:${codigo}`) });
    expect(data.liberadoAte).toBeUndefined();
  });

  it('diz quando não dá: CPF fora do cadastro, repetido, no limite, sem WhatsApp ou envio com falha', async () => {
    const { svc, prisma, sessao, enviar } = montar();
    await expect(svc.pedirCodigo('sp9', '52998224725')).rejects.toThrow('não está no cadastro');
    prisma.preOcupacaoFamilia.findMany.mockResolvedValueOnce([familia('f1', '11144477735'), familia('f2', '11144477735')]);
    await expect(svc.pedirCodigo('sp9', '11144477735')).rejects.toThrow('mais de um cadastro');
    const velho = new Date(Date.now() - 3_600_000);
    sessao.findMany.mockResolvedValueOnce(Array(12).fill({ jti: 'x', codigoEnviadoEm: velho, codigoHash: null, revokedAt: null }));
    await expect(svc.pedirCodigo('sp9', '11144477735')).rejects.toThrow('Muitos códigos');
    prisma.lead.findFirst.mockResolvedValueOnce({ telefone: '123', cpf: null });
    await expect(svc.pedirCodigo('sp9', '11144477735')).rejects.toThrow('Não há WhatsApp');
    expect(sessao.create).not.toHaveBeenCalled();
    enviar.mockRejectedValueOnce(new Error('WhatsApp fora'));
    await expect(svc.pedirCodigo('sp9', '11144477735')).rejects.toThrow('Não conseguimos enviar');
    expect(sessao.deleteMany).toHaveBeenCalled();
  });

  it('CPF com dígito errado é avisado como digitação e não conta para o bloqueio da rede', async () => {
    const { svc } = montar();
    await expect(svc.pedirCodigo('sp9', '52998224726', '1.2.3.4')).rejects.toThrow('não existe');
    expect((svc as any).audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ motivo: 'CPF_INVALIDO' }) }),
    );
  });

  it('trava antes de contar, e recusa quando o total de todas as famílias no minuto enche', async () => {
    const { svc, prisma, sessao, enviar } = montar();
    await svc.pedirCodigo('sp9', '11144477735');
    expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(sessao.findMany.mock.invocationCallOrder[0]);
    sessao.count.mockResolvedValue(15);
    await expect(svc.pedirCodigo('sp9', '11144477735')).rejects.toThrow('Muita gente');
    prisma.$transaction.mockRejectedValueOnce({ code: 'P2028' });
    await expect(svc.pedirCodigo('sp9', '11144477735')).rejects.toThrow('Muita gente');
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it('depois que a equipe libera, os códigos anteriores deixam de contar', async () => {
    const { svc, prisma, sessao } = montar();
    const velho = new Date(Date.now() - 3_600_000);
    sessao.findMany.mockResolvedValue(Array(12).fill({ jti: 'x', codigoEnviadoEm: velho, codigoHash: null, revokedAt: null }));
    await expect(svc.pedirCodigo('sp9', '11144477735')).rejects.toThrow('Muitos códigos');
    await svc.liberarCodigos('t1', 'f1', 'u1');
    expect(prisma.preOcupacaoFamilia.updateMany.mock.calls[0][0].where).toEqual({ id: 'f1', tenantId: 't1', status: 'ATIVA' });
    prisma.preOcupacaoFamilia.findUnique.mockResolvedValue({ codigosLiberadosEm: new Date() });
    await expect(svc.pedirCodigo('sp9', '11144477735')).resolves.toBeDefined();
    prisma.preOcupacaoFamilia.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(svc.liberarCodigos('outro', 'f1', 'u1')).rejects.toThrow('não encontrada');
  });

  it('WhatsApp travado: em 20 segundos leva à tela do código sem apagar o pedido, e conta como falha', async () => {
    jest.useFakeTimers();
    try {
      const { svc, sessao, enviar, alerta } = montar();
      enviar.mockReturnValue(new Promise(() => undefined));
      const r = svc.pedirCodigo('sp9', '11144477735');
      await jest.advanceTimersByTimeAsync(20_000);
      await expect(r).resolves.toMatchObject({ demorou: true });
      expect(sessao.deleteMany).not.toHaveBeenCalled();
      expect(alerta.falhou).toHaveBeenCalledWith('t1');
    } finally {
      jest.useRealTimers();
    }
  });

  it('muitos CPFs fora do cadastro no mesmo endereço param de ser consultados', async () => {
    const { svc, prisma } = montar();
    prisma.auditLog.count.mockResolvedValue(20);
    await expect(svc.pedirCodigo('sp9', '11144477735', '1.2.3.4')).rejects.toThrow('Muitas tentativas');
    expect(prisma.auditLog.count.mock.calls[0][0].where).toMatchObject({ tenantId: 't1', ipAddress: '1.2.3.4' });
    expect(prisma.preOcupacaoFamilia.findMany).not.toHaveBeenCalled();
  });

  it('pedir de novo em menos de 1 minuto mantém o código que já saiu', async () => {
    const { svc, sessao, enviar } = montar();
    sessao.findMany.mockResolvedValue([{ jti: 'atual', codigoEnviadoEm: new Date(), codigoHash: 'h', revokedAt: null }]);
    expect(await svc.pedirCodigo('sp9', '11144477735')).toMatchObject({ pedidoId: 'atual' });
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
      prisma.lead.findFirst.mockResolvedValue({ telefone: '5511988879000', cpf: cpfDoLead });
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

  describe('outra pessoa do lead', () => {
    const TITULAR = '11144477735';
    const JOSE = '52998224725';
    const comJose = () => {
      const m = montar();
      m.prisma.preOcupacaoFamilia.findMany.mockResolvedValue([familia('f1', TITULAR, '529.982.247-25')]);
      return m;
    };

    it('entra com o próprio CPF, vê o próprio nome, e o código vai para o telefone do lead', async () => {
      const { svc, prisma, sessao, enviar } = comJose();
      const r = await svc.pedirCodigo('sp9', JOSE);
      expect(r).toEqual({ pedidoId: expect.any(String), nome: 'José Exemplo', telefone: '(11) •••••-9000' });
      const [, leadId, msg] = enviar.mock.calls[0];
      expect([leadId, msg.participanteId]).toEqual(['l-f1', undefined]);
      expect(msg.message).toContain('Código para José Exemplo entrar');
      expect(msg.textoHistorico).not.toMatch(/\d{6}/);
      expect(sessao.create.mock.calls[0][0].data).toMatchObject({ familiaId: 'f1', participanteId: 'p-f1' });
      // qualquer vínculo entra
      const { where } = prisma.preOcupacaoFamilia.findMany.mock.calls[0][0].select.lead.select.participantes;
      expect(where).toEqual({ cpf: { not: null } });
    });

    it('titular entra na própria família mesmo aparecendo em outra; participante de duas não entra', async () => {
      const { svc, prisma, sessao } = comJose();
      prisma.preOcupacaoFamilia.findMany.mockResolvedValueOnce([familia('f1', TITULAR, JOSE), familia('f2', JOSE)]);
      await svc.pedirCodigo('sp9', JOSE);
      expect(sessao.create.mock.calls[0][0].data).toMatchObject({ familiaId: 'f2', participanteId: null });
      sessao.create.mockClear();
      prisma.preOcupacaoFamilia.findMany.mockResolvedValueOnce([familia('f1', TITULAR, JOSE), familia('f3', '39053344705', JOSE)]);
      await expect(svc.pedirCodigo('sp9', JOSE)).rejects.toThrow('mais de um cadastro');
      expect(sessao.create).not.toHaveBeenCalled();
    });

    it('não herda o pedido que o titular acabou de fazer', async () => {
      const { svc, sessao } = comJose();
      sessao.findMany.mockResolvedValue([
        { jti: 'do-titular', codigoEnviadoEm: new Date(), codigoHash: 'h', revokedAt: null, participanteId: null },
      ]);
      expect((await svc.pedirCodigo('sp9', JOSE)).pedidoId).not.toBe('do-titular');
      expect((await svc.pedirCodigo('sp9', TITULAR)).pedidoId).toBe('do-titular');
    });

    it('registra na auditoria quem entrou', async () => {
      const { svc, sessao } = comJose();
      sessao.updateMany.mockResolvedValue({ count: 1 });
      sessao.findUnique.mockResolvedValue({ familiaId: 'f1', participanteId: 'p-f1', familia: { leadId: 'l-f1' } });
      await svc.confirmarCodigo('sp9', 'p1', '123456');
      expect((svc as any).audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PORTAL_FAMILIA_LOGIN', metadata: { quem: 'PARTICIPANTE', participanteId: 'p-f1' } }),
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

  it('quem sai do cadastro do lead perde o acesso na hora', async () => {
    const base = { familiaId: 'f1', revokedAt: null, liberadoAte: depois, participanteId: 'p1' };
    await expect(abrir({ ...base, participante: { nome: 'José', leadId: 'l1' } })).resolves.toBe(true);
    for (const participante of [null, { nome: 'José', leadId: 'l2' }]) {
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
