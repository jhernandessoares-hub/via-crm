import { autorDaReacao, jidSemAparelho, juntarReacoes } from './group-reactions.util';

describe('reações dos grupos vindas do histórico', () => {
  it('identifica o autor: eu, telefone alternativo, participante sem aparelho', () => {
    expect(autorDaReacao({ fromMe: true, participant: '1@lid' })).toBe('eu');
    expect(autorDaReacao({ participant: '99@lid', participantAlt: '5511999990000@s.whatsapp.net' })).toBe('5511999990000@s.whatsapp.net');
    expect(autorDaReacao({ participant: '5511999990000:12@s.whatsapp.net' })).toBe('5511999990000@s.whatsapp.net');
  });

  it('não trata o grupo como pessoa quando falta o autor', () => {
    expect(autorDaReacao({ remoteJid: '123@g.us' })).toBeNull();
    expect(autorDaReacao({ participant: '123@g.us' })).toBeNull();
    expect(jidSemAparelho('')).toBeNull();
  });

  it('soma pessoas diferentes sem perder as já gravadas', () => {
    const atuais = { 'a@s.whatsapp.net': { emoji: '👍', nome: 'Ana', em: '2026-12-09T17:00:00.000Z' } };
    const { mapa, mudou } = juntarReacoes(atuais, [{ autor: 'b@s.whatsapp.net', emoji: '❤️', em: new Date('2026-12-09T18:00:00Z') }]);
    expect(mudou).toBe(true);
    expect(mapa['a@s.whatsapp.net'].nome).toBe('Ana');
    expect(mapa['b@s.whatsapp.net'].emoji).toBe('❤️');
    expect(Object.keys(atuais)).toHaveLength(1);
  });

  it('a mais recente da mesma pessoa vence e a antiga não sobrescreve', () => {
    const atuais = { a: { emoji: '🙏', nome: 'Ana', em: '2026-12-15T10:00:00.000Z' } };
    expect(juntarReacoes(atuais, [{ autor: 'a', emoji: '👍', em: new Date('2026-12-09T10:00:00Z') }]).mudou).toBe(false);
    const r = juntarReacoes(atuais, [{ autor: 'a', emoji: '👍', em: new Date('2026-12-16T10:00:00Z') }]);
    expect(r.mapa.a).toMatchObject({ emoji: '👍', nome: 'Ana' });
  });

  it('ignora reação retirada (emoji vazio) e pacote repetido', () => {
    const novas = [{ autor: 'a', emoji: '👍', em: new Date('2026-12-09T10:00:00Z') }];
    const { mapa } = juntarReacoes(null, novas);
    expect(juntarReacoes(mapa, novas).mudou).toBe(false);
    expect(juntarReacoes(null, [{ autor: 'a', emoji: '', em: new Date() }]).mudou).toBe(false);
  });
});
