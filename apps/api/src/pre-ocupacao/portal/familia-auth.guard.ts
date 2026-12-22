import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';

export interface FamiliaPortalRequestContext {
  familiaId: string;
  tenantId: string;
  leadId: string;
  jti: string;
  /** Quem está usando o portal: o titular ou o cônjuge. */
  nome: string;
  /** Preenchido quando quem entrou é o cônjuge. */
  participanteId: string | null;
  expiraEm: Date;
  /** Usuário do CRM que abriu o portal no lugar da família, só para ver. */
  visualizadoPor?: string;
}

/** Para a auditoria: titular e cônjuge usam o mesmo portal, mas o registro distingue. */
export const quemEntrou = (p: { participanteId?: string | null }) =>
  p.participanteId ? { quem: 'CONJUGE', participanteId: p.participanteId } : { quem: 'TITULAR' };

/**
 * Guard do portal de famílias — diferente do CorrespondentAuthGuard (stateless),
 * este faz lookup no banco a cada request (família ATIVA + sessão não revogada),
 * para permitir revogar acesso instantaneamente se o contrato for cancelado.
 */
@Injectable()
export class FamiliaAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) throw new UnauthorizedException('Token não fornecido.');

    let payload: any;
    try {
      payload = this.jwt.verify(auth.replace('Bearer ', ''));
    } catch {
      throw new UnauthorizedException('Token inválido ou expirado.');
    }

    if (!payload?.isFamiliaPortal || !payload.sub || !payload.jti) {
      throw new UnauthorizedException('Token inválido.');
    }

    // Única porta de escrita do modo "só ver": tudo que não é leitura para aqui, menos sair
    if (payload.visualizadoPor && req.method !== 'GET' && !req.path.endsWith('/logout')) {
      throw new ForbiddenException('Você está só vendo o portal desta família. Nada é gravado.');
    }

    const session = await this.prisma.preOcupacaoFamiliaSession.findUnique({
      where: { jti: payload.jti },
      include: { participante: { select: { nome: true, classificacao: true, leadId: true } } },
    });
    // Sem `liberadoAte` = nasceu do login antigo (sem código): precisa entrar de novo
    if (
      !session ||
      session.revokedAt ||
      !session.liberadoAte ||
      session.liberadoAte < new Date() ||
      session.familiaId !== payload.sub
    ) {
      throw new UnauthorizedException('Sessão inválida ou expirada.');
    }

    const familia = await this.prisma.preOcupacaoFamilia.findFirst({
      where: { id: payload.sub, tenantId: payload.tenantId, status: 'ATIVA', lead: { deletedAt: null } },
      select: { id: true, tenantId: true, leadId: true, lead: { select: { nome: true, nomeCorreto: true } } },
    });
    if (!familia) throw new UnauthorizedException('Acesso não disponível para esta família.');
    // Deixou de ser cônjuge no cadastro: perde o acesso na hora
    const conjuge = session.participanteId ? session.participante : null;
    if (session.participanteId && (conjuge?.classificacao !== 'CONJUGE' || conjuge.leadId !== familia.leadId)) {
      throw new UnauthorizedException('Acesso não disponível para esta família.');
    }

    const context: FamiliaPortalRequestContext = {
      familiaId: familia.id,
      tenantId: familia.tenantId,
      leadId: familia.leadId,
      jti: payload.jti,
      nome: conjuge?.nome || familia.lead.nomeCorreto || familia.lead.nome,
      participanteId: session.participanteId,
      expiraEm: session.liberadoAte,
      visualizadoPor: payload.visualizadoPor,
    };
    req.familia = context;
    return true;
  }
}
