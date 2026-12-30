import { Body, Controller, Get, Param, Post, Query, Request, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { FamiliaAuthGuard } from './familia-auth.guard';
import { MinicursosService } from '../minicursos.service';
import { PortalInscritoService } from './portal-inscrito.service';
import { PortalAuthService } from './portal-auth.service';
import { LimitePorCpfGuard, LimitePorPedidoGuard, LimitePorRedeGuard } from './portal-login-throttler.guard';
import { ipDoCliente } from './ip-do-cliente.util';
import { PortalDemandasService } from './portal-demandas.service';

@Controller('pre-ocupacao-portal')
export class PortalController {
  constructor(
    private readonly auth: PortalAuthService,
    private readonly demandas: PortalDemandasService,
    private readonly minicursos: MinicursosService,
    private readonly inscrito: PortalInscritoService,
  ) {}

  @UseGuards(LimitePorRedeGuard, LimitePorCpfGuard)
  @Throttle({ auth: { ttl: 900_000, limit: 10 } })
  @Post(':slug/login/codigo')
  pedirCodigo(@Request() req: any, @Param('slug') slug: string, @Body('cpf') cpf: unknown) {
    return this.auth.pedirCodigo(slug, cpf, ipDoCliente(req));
  }

  @UseGuards(LimitePorPedidoGuard)
  @Throttle({ auth: { ttl: 900_000, limit: 10 } })
  @Post(':slug/login/confirmar')
  confirmarCodigo(
    @Request() req: any,
    @Param('slug') slug: string,
    @Body('pedidoId') pedidoId: unknown,
    @Body('codigo') codigo: unknown,
  ) {
    return this.auth.confirmarCodigo(slug, pedidoId, codigo, ipDoCliente(req));
  }

  /** Novo código para ganhar mais 3 horas; confirma pelo mesmo endpoint do login. */
  @UseGuards(FamiliaAuthGuard)
  @Post('renovar')
  renovar(@Request() req: any) {
    return this.auth.pedirRenovacao(req.familia, ipDoCliente(req));
  }

  @UseGuards(FamiliaAuthGuard)
  @Post('logout')
  logout(@Request() req: any) {
    return this.auth.logout(req.familia.jti);
  }

  @UseGuards(FamiliaAuthGuard)
  @Post('presenca')
  presenca(@Request() req: any) {
    return this.auth.presenca(req.familia.jti);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('me')
  me(@Request() req: any) {
    return this.auth.me(req.familia);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('minicursos')
  listarMinicursos(@Request() req: any) {
    return this.minicursos.listarDaFamilia(req.familia.tenantId, req.familia.familiaId);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('minicursos/:id')
  abrirMinicurso(@Request() req: any, @Param('id') id: string) {
    return this.minicursos.abrirDaFamilia(req.familia.tenantId, req.familia.familiaId, id, !!req.familia.visualizadoPor);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('minicursos/:id/apresentacao')
  async apresentacaoMinicurso(@Request() req: any, @Param('id') id: string) {
    const f = await this.minicursos.apresentacaoDaFamilia(req.familia.tenantId, req.familia.familiaId, id, !!req.familia.visualizadoPor);
    return new StreamableFile(f.stream, { type: f.mimeType });
  }

  @UseGuards(FamiliaAuthGuard)
  @Post('minicursos/:id/visto')
  vistoMinicurso(@Request() req: any, @Param('id') id: string) {
    return this.minicursos.vistoDaFamilia(req.familia.tenantId, req.familia.familiaId, id);
  }

  @UseGuards(FamiliaAuthGuard)
  @Post('minicursos/:id/avanco')
  avancoMinicurso(@Request() req: any, @Param('id') id: string, @Body() body: { video?: unknown; slides?: unknown }) {
    return this.minicursos.avancoDaFamilia(req.familia.tenantId, req.familia.familiaId, id, body);
  }

  @UseGuards(FamiliaAuthGuard)
  @Post('minicursos/:id/respostas')
  responderMinicurso(@Request() req: any, @Param('id') id: string, @Body('respostas') respostas: unknown) {
    return this.minicursos.responderDaFamilia(req.familia.tenantId, req.familia.familiaId, id, respostas);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('reunioes')
  reunioes(@Request() req: any) {
    return this.inscrito.reunioes(req.familia);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('minhas-informacoes')
  minhasInformacoes(@Request() req: any) {
    return this.inscrito.minhasInformacoes(req.familia);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('documentos')
  meusDocumentos(@Request() req: any) {
    return this.inscrito.meusDocumentos(req.familia);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('documentos/:id/arquivo')
  async abrirDocumento(@Request() req: any, @Param('id') id: string, @Query('baixar') baixar?: string) {
    const f = await this.inscrito.abrirDocumento(req.familia, id, ipDoCliente(req), baixar === '1');
    return new StreamableFile(f.stream, { type: f.mimeType });
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('demandas')
  listarDemandas(@Request() req: any) {
    return this.demandas.listarMinhas(req.familia.tenantId, req.familia.familiaId);
  }

  @UseGuards(FamiliaAuthGuard)
  @Get('demandas/:id')
  detalheDemanda(@Request() req: any, @Param('id') id: string) {
    return this.demandas.detalhe(req.familia.tenantId, req.familia.familiaId, id);
  }

  @UseGuards(FamiliaAuthGuard)
  @Post('demandas')
  criarDemanda(@Request() req: any, @Body() body: any) {
    return this.demandas.criar(req.familia.tenantId, req.familia.familiaId, req.familia.nome, body);
  }

  @UseGuards(FamiliaAuthGuard)
  @Post('demandas/:id/andamentos')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024, files: 1 } }))
  adicionarAndamento(
    @Request() req: any,
    @Param('id') id: string,
    @UploadedFile() file: any,
    @Body('texto') texto?: string,
    @Body('nome') nome?: string,
  ) {
    return this.demandas.adicionarAndamento(
      req.familia.tenantId,
      req.familia.familiaId,
      id,
      texto,
      req.familia.nome,
      file,
      nome,
    );
  }
}
