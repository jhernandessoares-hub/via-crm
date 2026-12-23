/** O proxy do Railway informa o endereço real em X-Real-IP; `req.ip` seria o do próprio proxy. */
export const ipDoCliente = (req: any): string => String(req.headers?.['x-real-ip'] || req.ip);
