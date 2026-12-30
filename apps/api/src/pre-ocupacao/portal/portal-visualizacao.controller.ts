import { Controller, ForbiddenException, Get, Param, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { AddonGuard, RequiresAddon } from '../../auth/plan.guard';
import { PortalAuthService } from './portal-auth.service';
import { ipDoCliente } from './ip-do-cliente.util';

/** Lado do CRM: ações da equipe sobre o acesso da família ao portal. */
@UseGuards(JwtAuthGuard, AddonGuard)
@RequiresAddon('PRE_OCUPACAO')
@Controller('pre-ocupacao')
export class PortalVisualizacaoController {
  constructor(private readonly auth: PortalAuthService) {}

  @Post('familias/:familiaId/ver-portal')
  verPortal(@Request() req: any, @Param('familiaId') familiaId: string) {
    if (req.user?.role !== 'OWNER') throw new ForbiddenException('Acesso restrito ao OWNER do tenant.');
    return this.auth.visualizarComo(req.user.tenantId, familiaId, req.user.id, ipDoCliente(req));
  }

  @Get('familias/:familiaId/acessos-portal')
  acessos(@Request() req: any, @Param('familiaId') familiaId: string) {
    return this.auth.acessos(req.user.tenantId, familiaId);
  }

  @Post('familias/:familiaId/liberar-codigos')
  liberarCodigos(@Request() req: any, @Param('familiaId') familiaId: string) {
    if (req.user?.role === 'PARTNER') throw new ForbiddenException('Seu perfil não pode liberar códigos.');
    return this.auth.liberarCodigos(req.user.tenantId, familiaId, req.user.id, ipDoCliente(req));
  }
}
