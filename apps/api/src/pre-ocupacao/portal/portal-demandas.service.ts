import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { DemandasService } from '../demandas.service';

/**
 * Solicitações desligadas no portal: a mesma tabela guarda os atendimentos registrados pela
 * equipe, com anotações internas sobre a família. Antes de religar (junto com
 * MOSTRAR_SOLICITACOES, no web), separar o que a família pode ver, inclusive nos andamentos.
 */
const SOLICITACOES_NO_PORTAL: boolean = false;

/**
 * Camada de ownership sobre DemandasService — a família só pode ver/criar/responder
 * as próprias demandas. Não expõe encerrar()/vincularFamilia() (ações de staff).
 */
@Injectable()
export class PortalDemandasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly demandas: DemandasService,
  ) {}

  async listarMinhas(tenantId: string, familiaId: string) {
    if (!SOLICITACOES_NO_PORTAL) return [];
    return this.prisma.preOcupacaoOcorrencia.findMany({
      where: { tenantId, familiaId },
      include: { anexos: true },
      orderBy: { abertaEm: 'desc' },
    });
  }

  private exigirLigado() {
    if (!SOLICITACOES_NO_PORTAL) {
      throw new NotFoundException('Solicitações indisponíveis no portal. Fale com a nossa equipe pelo WhatsApp.');
    }
  }

  private async assertOwnership(tenantId: string, familiaId: string, id: string) {
    this.exigirLigado();
    const ocorrencia = await this.demandas.detalhe(tenantId, id);
    if (ocorrencia.familiaId !== familiaId) {
      throw new ForbiddenException('Você não tem acesso a esta demanda.');
    }
    return ocorrencia;
  }

  async detalhe(tenantId: string, familiaId: string, id: string) {
    // O cadastro vem junto para a equipe (CPF, dados internos): não vai para o portal
    const { familia: _familia, ...demanda } = await this.assertOwnership(tenantId, familiaId, id);
    return demanda;
  }

  async criar(
    tenantId: string,
    familiaId: string,
    autor: string,
    body: { tipo: string; tituloPersonalizado?: string; local?: string; localDescricao?: string; observacoes?: string },
  ) {
    this.exigirLigado();
    return this.demandas.criar(tenantId, { ...body, familiaId, origem: 'PORTAL_FAMILIA' }, autor);
  }

  async adicionarAndamento(
    tenantId: string,
    familiaId: string,
    id: string,
    texto: string | undefined,
    autor: string,
    file?: any,
    nomeAnexo?: string,
  ) {
    await this.assertOwnership(tenantId, familiaId, id);
    return this.demandas.adicionarAndamento(tenantId, id, texto, autor, file, nomeAnexo);
  }
}
