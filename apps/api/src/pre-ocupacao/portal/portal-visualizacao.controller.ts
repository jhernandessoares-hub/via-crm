import { Controller, ForbiddenException, Param, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { AddonGuard, RequiresAddon } from '../../auth/plan.guard';
import { PortalAuthService } from './portal-auth.service';

/** Lado do CRM: o dono da conta abre o portal no lugar da família, só para ver. */
@UseGuards(JwtAuthGuard, AddonGuard)
@RequiresAddon('PRE_OCUPACAO')
@Controller('pre-ocupacao')
export class PortalVisualizacaoController {
  constructor(private readonly auth: PortalAuthService) {}

  @Post('familias/:familiaId/ver-portal')
  verPortal(@Request() req: any, @Param('familiaId') familiaId: string) {
    if (req.user?.role !== 'OWNER') throw new ForbiddenException('Acesso restrito ao OWNER do tenant.');
    return this.auth.visualizarComo(req.user.tenantId, familiaId, req.user.id, req.ip);
  }
}
