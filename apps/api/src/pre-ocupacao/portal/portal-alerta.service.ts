import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../../email/email.service';
import { Logger } from '../../logger';

const HORA = 3_600_000;
const FALHAS_SEGUIDAS = 3;
const CODIGOS_POR_HORA = 60;

/**
 * Avisa o dono da conta, por e-mail, quando os códigos do portal param de sair ou saem
 * demais. Por e-mail porque o WhatsApp pode ser justamente o que caiu. A contagem fica em
 * memória (uma instância só): reiniciar a API no máximo atrasa ou repete um aviso.
 */
@Injectable()
export class PortalAlertaService {
  private readonly logger = new Logger('PortalAlertaService');
  private readonly falhas = new Map<string, number>();
  private readonly avisadoEm = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async falhou(tenantId: string) {
    const n = (this.falhas.get(tenantId) ?? 0) + 1;
    this.falhas.set(tenantId, n);
    if (n < FALHAS_SEGUIDAS) return;
    await this.avisar(tenantId, 'FALHA', 'Portal da Família: os códigos não estão chegando', [
      `${n} pedidos de código seguidos falharam. Enquanto isso, as famílias não conseguem entrar no portal.`,
      'O que fazer: abra as configurações de WhatsApp no CRM e veja se o número de atendimento está conectado.',
    ]);
  }

  async enviou(tenantId: string) {
    this.falhas.delete(tenantId);
    const total = await this.prisma.preOcupacaoFamiliaSession.count({
      where: { codigoEnviadoEm: { gte: new Date(Date.now() - HORA) }, familia: { tenantId } },
    });
    if (total < CODIGOS_POR_HORA) return;
    await this.avisar(tenantId, 'VOLUME', 'Portal da Família: muitos códigos enviados', [
      `Saíram ${total} códigos na última hora.`,
      'Se vocês acabaram de avisar as famílias, é esperado. Se não, alguém pode estar testando CPFs: avise o suporte.',
    ]);
  }

  /** No máximo um aviso de cada tipo por hora. Falha no aviso nunca atrapalha a família. */
  private async avisar(tenantId: string, tipo: string, assunto: string, textos: string[]) {
    const chave = `${tenantId}:${tipo}`;
    if (Date.now() - (this.avisadoEm.get(chave) ?? 0) < HORA) return;
    this.avisadoEm.set(chave, Date.now());
    this.logger.warn(`${assunto} — tenant=${tenantId} ${textos[0]}`);
    try {
      const donos = await this.prisma.user.findMany({
        where: { tenantId, role: 'OWNER', ativo: true },
        select: { email: true },
      });
      await Promise.all(donos.map((d) => this.email.sendAviso(d.email, assunto, textos)));
    } catch (e: any) {
      this.logger.error(`Falha ao avisar sobre o portal: tenant=${tenantId} erro=${e?.message}`);
    }
  }
}
