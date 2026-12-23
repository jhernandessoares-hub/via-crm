import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ipDoCliente } from './ip-do-cliente.util';

const PEDIDOS_POR_REDE = 40;

/**
 * Limites do login do portal. Cada um conta por uma chave só, fixa na rota: se a chave
 * dependesse do que veio no corpo, bastaria mandar um campo a mais para zerar a conta.
 */
@Injectable()
abstract class LimiteDoPortalGuard extends ThrottlerGuard {
  protected async throwThrottlingException(): Promise<void> {
    throw new HttpException(
      'Muitas tentativas seguidas. Aguarde 15 minutos e tente de novo, ou fale com a equipe de atendimento.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/** Pedidos de código por CPF. */
@Injectable()
export class LimitePorCpfGuard extends LimiteDoPortalGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return `portal-cpf:${String(req.body?.cpf ?? '').replace(/\D/g, '').slice(0, 11)}`;
  }
}

/** Tentativas de confirmar por pedido de código. */
@Injectable()
export class LimitePorPedidoGuard extends LimiteDoPortalGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return `portal-pedido:${String(req.body?.pedidoId ?? '').slice(0, 64)}`;
  }
}

/**
 * Pedidos de código por endereço de rede, certos ou errados: quem tem uma lista de CPFs
 * válidos não esbarra no limite de CPFs fora do cadastro. Folgado por causa do Wi-Fi
 * dividido em plantões e reuniões.
 */
@Injectable()
export class LimitePorRedeGuard extends LimiteDoPortalGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return `portal-rede:${ipDoCliente(req)}`;
  }

  protected handleRequest(props: Parameters<ThrottlerGuard['handleRequest']>[0]): Promise<boolean> {
    return super.handleRequest({ ...props, limit: PEDIDOS_POR_REDE });
  }
}
