const digitos = (v: unknown) => (typeof v === 'string' ? v : '').replace(/\D/g, '');

/** DDD + 8 últimos números: ignora o 55 e o nono dígito, que variam entre cadastro e WhatsApp. */
function chave(telefone: unknown): string | null {
  let d = digitos(telefone);
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? d.slice(0, 2) + d.slice(-8) : null;
}

export function mesmoTelefone(a: unknown, b: unknown): boolean {
  const k = chave(a);
  return k !== null && k === chave(b);
}

/**
 * LID da mensagem recebida mais nova que veio DESTE telefone. O lead pode guardar mensagens
 * de outro número (telefone antigo, participante incorporado): usar a última sem conferir
 * a origem entregaria a mensagem à pessoa errada.
 */
export function lidDaConversa(payloads: unknown[], telefone: string): string | null {
  for (const p of payloads as any[]) {
    const jid = p?.rawMsg?.key?.remoteJid;
    if (typeof jid === 'string' && jid.endsWith('@lid') && mesmoTelefone(p?.from, telefone)) return jid;
  }
  return null;
}
