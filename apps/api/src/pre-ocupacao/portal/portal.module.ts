import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PrismaModule } from '../../prisma/prisma.module';
import { PreOcupacaoModule } from '../pre-ocupacao.module';
import { LeadDocumentsModule } from '../../lead-documents/lead-documents.module';
import { PortalInscritoService } from './portal-inscrito.service';
import { FamiliaAuthGuard } from './familia-auth.guard';
import { PortalAuthService } from './portal-auth.service';
import { PortalAlertaService } from './portal-alerta.service';
import { PortalDemandasService } from './portal-demandas.service';
import { PortalController } from './portal.controller';
import { PortalVisualizacaoController } from './portal-visualizacao.controller';
import { ConviteController } from './convite.controller';
import { ConviteService } from './convite.service';
import { QuestionarioPublicoController } from './questionario-publico.controller';
import { QuestionarioPublicoService } from './questionario-publico.service';
import { AssembleiaPublicoController } from './assembleia-publico.controller';
import { AssembleiaPublicoService } from './assembleia-publico.service';

@Module({
  imports: [PrismaModule, PreOcupacaoModule, LeadDocumentsModule, JwtModule.register({ secret: process.env.JWT_SECRET })],
  controllers: [PortalController, PortalVisualizacaoController, ConviteController, QuestionarioPublicoController, AssembleiaPublicoController],
  providers: [FamiliaAuthGuard, PortalAuthService, PortalAlertaService, PortalDemandasService, ConviteService, QuestionarioPublicoService, AssembleiaPublicoService, PortalInscritoService],
})
export class PreOcupacaoPortalModule {}
