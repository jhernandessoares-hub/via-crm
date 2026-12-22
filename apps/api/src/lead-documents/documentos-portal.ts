/**
 * Únicos documentos do lead que a família vê no Portal (Pré-Ocupação). Os nomes são os que a
 * equipe escolhe ao anexar (DOCS_DO_PORTAL em EvidenceUploadModal.tsx, no web): manter iguais.
 * Documento pessoal (RG, renda, IR...) nunca entra aqui: pode ser de cônjuge ou fiador.
 */
export const DOCUMENTOS_DO_PORTAL = [
  'Contrato de financiamento registrado',
  'Contrato de financiamento assinado',
  'Manual do proprietário',
  'Convenção do condomínio',
  'Regimento interno',
  'Ata de assembleia',
  'Termo de vistoria',
  'Termo de entrega das chaves',
  'Outros', // gravado como "Outros — nome escrito pela equipe"
];

/** O nome é gravado puro ou como "Tipo — descrição". */
export const filtroDocumentosDoPortal = () => ({
  tipo: 'EVIDENCIA_TRANSICAO',
  OR: DOCUMENTOS_DO_PORTAL.flatMap((nome) => [{ nome }, { nome: { startsWith: `${nome} — ` } }]),
});
