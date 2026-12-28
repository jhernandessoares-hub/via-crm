import { NotFoundException } from '@nestjs/common';
import { PortalDemandasService } from './portal-demandas.service';

describe('PortalDemandasService (solicitações desligadas no portal)', () => {
  const prisma: any = { preOcupacaoOcorrencia: { findMany: jest.fn() } };
  const demandas: any = { detalhe: jest.fn(), criar: jest.fn(), adicionarAndamento: jest.fn() };
  const s = new PortalDemandasService(prisma, demandas);

  it('não entrega nem grava nada, nem com o endereço direto', async () => {
    await expect(s.listarMinhas('t', 'f')).resolves.toEqual([]);
    await expect(s.detalhe('t', 'f', 'd')).rejects.toBeInstanceOf(NotFoundException);
    await expect(s.criar('t', 'f', 'Maria', { tipo: 'DUVIDA' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(s.adicionarAndamento('t', 'f', 'd', 'oi', 'Maria')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.preOcupacaoOcorrencia.findMany).not.toHaveBeenCalled();
    for (const fn of Object.values(demandas)) expect(fn).not.toHaveBeenCalled();
  });
});
