import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { LeadsModule } from '../leads/leads.module';
import { MessagingModule } from '../messaging/messaging.module';
import { AddonGuard } from '../auth/plan.guard';
import { FamiliasController } from './familias.controller';
import { FamiliasService } from './familias.service';
import { AtividadesController } from './atividades.controller';
import { AtividadesService } from './atividades.service';
import { DemandasController } from './demandas.controller';
import { DemandasService } from './demandas.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';
import { AgendamentoConviteService } from './agendamento-convite.service';
import { AgendamentoConviteWorker } from './agendamento-convite.worker';
import { AtendimentosController } from './atendimentos.controller';
import { AtendimentosService } from './atendimentos.service';
import { QuestionariosController } from './questionarios.controller';
import { QuestionariosService } from './questionarios.service';
import { QuestionarioEnvioService } from './questionario-envio.service';
import { QuestionarioEnvioWorker } from './questionario-envio.worker';
import { AssembleiasController } from './assembleias.controller';
import { AssembleiasService } from './assembleias.service';
import { AssembleiaConvocacaoService } from './assembleia-convocacao.service';
import { AssembleiaConvocacaoWorker } from './assembleia-convocacao.worker';
import { GruposWhatsappController } from './grupos-whatsapp.controller';
import { GruposWhatsappService } from './grupos-whatsapp.service';

@Module({
  imports: [PrismaModule, LeadsModule, MessagingModule],
  controllers: [
    FamiliasController,
    AtividadesController,
    DemandasController,
    TemplatesController,
    AtendimentosController,
    QuestionariosController,
    AssembleiasController,
    GruposWhatsappController,
  ],
  providers: [
    AddonGuard,
    FamiliasService,
    AtividadesService,
    DemandasService,
    TemplatesService,
    AgendamentoConviteService,
    AgendamentoConviteWorker,
    AtendimentosService,
    QuestionariosService,
    QuestionarioEnvioService,
    QuestionarioEnvioWorker,
    AssembleiasService,
    AssembleiaConvocacaoService,
    AssembleiaConvocacaoWorker,
    GruposWhatsappService,
  ],
  exports: [FamiliasService, AtividadesService, DemandasService, QuestionarioEnvioService, AssembleiasService],
})
export class PreOcupacaoModule {}
