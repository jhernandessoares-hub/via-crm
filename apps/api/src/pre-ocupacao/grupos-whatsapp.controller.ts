import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Request, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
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

  @Post('mensagens/arquivo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024 } }))
  enviarArquivo(
    @Request() req: any,
    @Body() body: { sessionId?: string; groupJid: string; legenda?: string; audio?: string },
    @UploadedFile() file?: any,
  ) {
    return this.svc.enviarArquivo(req.user, body, file);
  }

  @Patch('mensagens/:id')
  editar(@Request() req: any, @Param('id') id: string, @Body('texto') texto: string) {
    return this.svc.editar(req.user, id, texto);
  }

  @Delete('mensagens/:id')
  apagar(@Request() req: any, @Param('id') id: string) {
    return this.svc.apagar(req.user, id);
  }

  @Post('incluir')
  incluir(@Request() req: any, @Body() body: { sessionId?: string; groupJid: string; familiaId: string; telefone: string }) {
    return this.svc.incluirNoGrupo(req.user, body);
  }

  @Post('convite')
  convite(
    @Request() req: any,
    @Body() body: { sessionId?: string; groupJid: string; familiaId: string; telefone: string; nomeGrupo?: string },
  ) {
    return this.svc.enviarConvite(req.user, body);
  }

  @Post('encaminhar')
  encaminhar(@Request() req: any, @Body() body: { sessionId?: string; mensagemId: string; groupJids: string[] }) {
    return this.svc.encaminhar(req.user, body);
  }
}
