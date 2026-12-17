import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
  Request,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AddonGuard, RequiresAddon } from '../auth/plan.guard';
import { LIMITE_APRESENTACAO, MinicursosService } from './minicursos.service';

@UseGuards(JwtAuthGuard, AddonGuard)
@RequiresAddon('PRE_OCUPACAO')
@Controller('pre-ocupacao/atividades/:atividadeId/minicurso')
export class MinicursosController {
  constructor(private readonly svc: MinicursosService) {}

  @Get()
  detalhe(@Request() req: any, @Param('atividadeId') atividadeId: string) {
    return this.svc.detalhe(req.user.tenantId, atividadeId);
  }

  @Put()
  salvar(@Request() req: any, @Param('atividadeId') atividadeId: string, @Body() body: any) {
    return this.svc.salvar(req.user.tenantId, atividadeId, body, this.quemEdita(req));
  }

  @Post('apresentacao')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: LIMITE_APRESENTACAO } }))
  anexar(@Request() req: any, @Param('atividadeId') atividadeId: string, @UploadedFile() file: any) {
    return this.svc.anexarApresentacao(req.user.tenantId, atividadeId, file, this.quemEdita(req));
  }

  @Get('apresentacao')
  async apresentacao(@Request() req: any, @Param('atividadeId') atividadeId: string) {
    const f = await this.svc.apresentacaoEquipe(req.user.tenantId, atividadeId);
    return new StreamableFile(f.stream, { type: f.mimeType });
  }

  @Post('publicar')
  publicar(@Request() req: any, @Param('atividadeId') atividadeId: string, @Body('publicar') publicar?: boolean) {
    return this.svc.publicar(req.user.tenantId, atividadeId, publicar !== false, this.quemEdita(req));
  }

  @Post('familias/:familiaId/respostas')
  lancar(
    @Request() req: any,
    @Param('atividadeId') atividadeId: string,
    @Param('familiaId') familiaId: string,
    @Body() body: any,
  ) {
    return this.svc.lancarManual(req.user.tenantId, atividadeId, familiaId, body, this.quemEdita(req));
  }

  /** Externo Consultivo (Verificadora) só consulta. */
  private quemEdita(req: any): string {
    if (req.user?.role === 'PARTNER') throw new ForbiddenException('Seu perfil só pode consultar os minicursos.');
    return req.user?.nome || req.user?.email || req.user?.id || 'desconhecido';
  }
}
