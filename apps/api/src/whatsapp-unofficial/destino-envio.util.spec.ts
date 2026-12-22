import { lidDaConversa, mesmoTelefone } from './destino-envio.util';

const msg = (from: string, jid: string) => ({ from, rawMsg: { key: { remoteJid: jid } } });

describe('destino do envio no WhatsApp Light', () => {
  it('compara telefones com DDD, tolerando 55 e nono dígito', () => {
    expect(mesmoTelefone('5511988879000', '551188879000')).toBe(true);
    expect(mesmoTelefone('11988879000', '5511988879000')).toBe(true);
    expect(mesmoTelefone('5511988879000', '5519988879000')).toBe(false);
    expect(mesmoTelefone('', '')).toBe(false);
  });

  it('não usa o endereço do número antigo nem o de um participante', () => {
    const payloads = [msg('5511977776666', '111@lid'), msg('5511988879000', '222@lid')];
    expect(lidDaConversa(payloads, '5511988879000')).toBe('222@lid');
    expect(lidDaConversa(payloads, '5511955554444')).toBeNull();
    expect(lidDaConversa([msg('5511988879000', '5511988879000@s.whatsapp.net'), null, {}], '5511988879000')).toBeNull();
  });
});
