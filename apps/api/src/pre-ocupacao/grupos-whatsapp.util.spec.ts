import { chaveTelefone, cruzarGruposComFamilias } from './grupos-whatsapp.util';

describe('chaveTelefone', () => {
  it('ignora 55 e o 9 extra do celular', () => {
    expect(chaveTelefone('5517991234567')).toBe('1791234567');
    expect(chaveTelefone('551791234567')).toBe('1791234567');
    expect(chaveTelefone('(17) 99123-4567')).toBe('1791234567');
  });

  it('retorna null para número fora do padrão', () => {
    expect(chaveTelefone(null)).toBeNull();
    expect(chaveTelefone('123')).toBeNull();
    expect(chaveTelefone('14155550123')).toBe('1455550123'); // 11 dígitos sem 55: tratado como BR
  });
});

describe('cruzarGruposComFamilias', () => {
  const pessoas = [
    { familiaId: 'f1', nomePessoa: 'Maria', telefone: '5517991111111' },
    { familiaId: 'f1', nomePessoa: 'João (cônjuge)', telefone: '5517992222222' },
    { familiaId: 'f2', nomePessoa: 'Ana', telefone: '5517993333333' },
  ];
  const membro = (telefone: string | null) => ({ jid: `${telefone}@s.whatsapp.net`, telefone, nomeWhatsapp: null, admin: false, souEu: false });

  it('identifica a família pelo telefone do titular ou do participante', () => {
    const r = cruzarGruposComFamilias(
      [
        { id: 'g1', nome: 'G1', membros: [membro('551791111111'), membro('5517999999999')] },
        { id: 'g2', nome: 'G2', membros: [membro('5517992222222'), membro(null)] },
      ],
      pessoas,
    );
    expect(r.grupos[0].membros[0]).toMatchObject({ familiaId: 'f1', nomePessoa: 'Maria' });
    expect(r.grupos[0].membros[1].familiaId).toBeNull();
    expect(r.grupos[1].membros[0]).toMatchObject({ familiaId: 'f1', nomePessoa: 'João (cônjuge)' });
    expect(r.grupos[1].membros[1].familiaId).toBeNull();
    expect(r.gruposPorFamilia.get('f1')).toEqual(['g1', 'g2']);
    expect(r.gruposPorFamilia.has('f2')).toBe(false);
  });
});
