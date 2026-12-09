import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AddonGuard, RequiresAddon } from '../auth/plan.guard';
import { GruposWhatsappService } from './grupos-whatsapp.service';

@UseGuards(JwtAuthGuard, AddonGuard)
@RequiresAddon('PRE_OCUPACAO')
@Controller('pre-ocupacao/grupos-whatsapp')
export class GruposWhatsappController {
  constructor(private readonly svc: GruposWhatsappService) {}

  @Get()
  visaoGeral(@Request() req: any, @Query('sessionId') sessionId?: string) {
    return this.svc.visaoGeral(req.user.tenantId, sessionId || undefined);
  }
}
