import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Limite do login do portal contado por CPF (ou por pedido de código), não por IP: atrás do
 * proxy do Railway todas as famílias dividiriam o mesmo limite e travariam umas às outras
 * (mesmo motivo de `QuestionarioThrottlerGuard`).
 */
@Injectable()
export class PortalLoginThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const { pedidoId, cpf } = req.body ?? {};
    const chave = typeof pedidoId === 'string' ? pedidoId : String(cpf ?? '').replace(/\D/g, '');
    return `portal-login:${chave.slice(0, 64)}`;
  }
}
