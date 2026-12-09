import { Body, Controller, Get, Post, Query, Request, UseGuards } from '@nestjs/common';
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

  @Get('mensagens')
  mensagens(
    @Request() req: any,
    @Query('groupJid') groupJid: string,
    @Query('sessionId') sessionId?: string,
    @Query('antes') antes?: string,
    @Query('alteradasDesde') alteradasDesde?: string,
  ) {
    return this.svc.mensagens(req.user.tenantId, groupJid, {
      sessionId: sessionId || undefined,
      antes: antes || undefined,
      alteradasDesde: alteradasDesde || undefined,
    });
  }

  @Post('mensagens')
  enviar(@Request() req: any, @Body() body: { sessionId?: string; groupJid: string; texto: string }) {
    return this.svc.enviar(req.user, body);
  }
}
