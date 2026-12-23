import { LimitePorCpfGuard, LimitePorPedidoGuard, LimitePorRedeGuard } from './portal-login-throttler.guard';
import { PortalAlertaService } from './portal-alerta.service';

describe('limites do login do portal', () => {
  const chave = (Guard: any, req: any) => Guard.prototype.getTracker.call({}, req);

  it('campo a mais no corpo não muda a chave da contagem', async () => {
    const cpf = '529.982.247-25';
    expect(await chave(LimitePorCpfGuard, { body: { cpf, pedidoId: 'novo' } })).toBe(await chave(LimitePorCpfGuard, { body: { cpf } }));
    expect(await chave(LimitePorPedidoGuard, { body: { pedidoId: 'p', cpf } })).toBe(await chave(LimitePorPedidoGuard, { body: { pedidoId: 'p' } }));
  });

  it('a rede é o endereço real, não o do proxy', async () => {
    expect(await chave(LimitePorRedeGuard, { headers: { 'x-real-ip': '1.2.3.4' }, ip: '10.0.0.1' })).toBe('portal-rede:1.2.3.4');
  });
});

describe('PortalAlertaService', () => {
  const montar = (codigosNaHora = 0) => {
    const sendAviso = jest.fn();
    const prisma: any = {
      preOcupacaoFamiliaSession: { count: jest.fn().mockResolvedValue(codigosNaHora) },
      user: { findMany: jest.fn().mockResolvedValue([{ email: 'dono@exemplo.com' }]) },
    };
    return { svc: new PortalAlertaService(prisma, { sendAviso } as any), sendAviso, prisma };
  };

  it('avisa o dono na 3ª falha seguida, uma vez por hora; um envio no meio zera a conta', async () => {
    const { svc, sendAviso, prisma } = montar();
    await svc.falhou('t1');
    await svc.falhou('t1');
    await svc.enviou('t1');
    await svc.falhou('t1');
    await svc.falhou('t1');
    expect(sendAviso).not.toHaveBeenCalled();
    await svc.falhou('t1');
    await svc.falhou('t1');
    expect(sendAviso).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ tenantId: 't1', role: 'OWNER', ativo: true });
  });

  it('avisa quando saem 60 códigos em uma hora', async () => {
    const pouco = montar(59);
    await pouco.svc.enviou('t1');
    expect(pouco.sendAviso).not.toHaveBeenCalled();
    const muito = montar(60);
    await muito.svc.enviou('t1');
    await muito.svc.enviou('t1');
    expect(muito.sendAviso).toHaveBeenCalledTimes(1);
  });
});
