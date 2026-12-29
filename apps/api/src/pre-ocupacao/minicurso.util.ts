import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'crypto';

export const MINICURSO_MIN_PERGUNTAS = 3;
export const MINICURSO_MAX_PERGUNTAS = 6;

export type MinicursoExplicacao = { titulo: string; texto: string };
export type MinicursoPergunta = {
  id: string;
  enunciado: string;
  opcoes: { id: string; texto: string }[];
  corretaId: string | null;
  explicacao: string;
};

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Limpa o que veio da tela. Rascunho pode estar incompleto; quem cobra tudo é `faltasParaPublicar`. */
export function normalizarExplicacoes(v: unknown): MinicursoExplicacao[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, 20)
    .map((e) => ({ titulo: texto(e?.titulo, 200), texto: texto(e?.texto, 5000) }))
    .filter((e) => e.titulo || e.texto);
}

export function normalizarPerguntasMinicurso(v: unknown): MinicursoPergunta[] {
  if (!Array.isArray(v)) return [];
  if (v.length > MINICURSO_MAX_PERGUNTAS) {
    throw new BadRequestException(`Use no máximo ${MINICURSO_MAX_PERGUNTAS} perguntas.`);
  }
  const usados = new Set<string>();
  const idUnico = (valor: unknown) => {
    const valido = typeof valor === 'string' && /^[\w-]{1,64}$/.test(valor) && !usados.has(valor);
    const id = valido ? valor : randomUUID();
    usados.add(id);
    return id;
  };
  return v.map((p) => {
    let corretaId: string | null = null;
    const opcoes = (Array.isArray(p?.opcoes) ? p.opcoes.slice(0, 6) : []).map((o: any) => {
      const opcao = { id: idUnico(o?.id), texto: texto(o?.texto, 500) };
      if (o?.id && o.id === p?.corretaId && corretaId === null) corretaId = opcao.id;
      return opcao;
    });
    return {
      id: idUnico(p?.id),
      enunciado: texto(p?.enunciado, 1000),
      opcoes,
      corretaId,
      explicacao: texto(p?.explicacao, 2000),
    };
  });
}

/** Slides enviados juntos entram na ordem do número no nome do arquivo (s2 antes de s10). */
export function ordenarSlides<T extends { originalname?: string }>(arquivos: T[]): T[] {
  return [...arquivos].sort((a, b) =>
    (a.originalname ?? '').localeCompare(b.originalname ?? '', 'pt-BR', { numeric: true }),
  );
}

/** O que ainda falta para o minicurso poder ir ao ar. Vazio = pronto. */
export function faltasParaPublicar(m: {
  titulo: string;
  explicacoes: MinicursoExplicacao[];
  perguntas: MinicursoPergunta[];
  temApresentacao: boolean;
  temVideo: boolean;
  temSlides: boolean;
}): string[] {
  const faltas: string[] = [];
  if (!m.titulo.trim()) faltas.push('Preencha o título.');
  if (!m.temApresentacao && !m.temVideo && !m.temSlides) {
    faltas.push('Anexe o vídeo, os slides ou a apresentação da reunião.');
  }
  // O vídeo já explica; sem ele, a família precisa de um texto
  if (!m.temVideo && !m.explicacoes.some((e) => e.texto)) faltas.push('Escreva pelo menos uma explicação.');
  if (m.perguntas.length < MINICURSO_MIN_PERGUNTAS) {
    faltas.push(`Cadastre pelo menos ${MINICURSO_MIN_PERGUNTAS} perguntas.`);
  }
  m.perguntas.forEach((p, i) => {
    if (!p.enunciado) faltas.push(`Pergunta ${i + 1}: escreva o enunciado.`);
    if (p.opcoes.length < 2 || p.opcoes.some((o) => !o.texto)) {
      faltas.push(`Pergunta ${i + 1}: preencha pelo menos 2 alternativas, sem deixar nenhuma em branco.`);
    }
    if (!p.opcoes.some((o) => o.id === p.corretaId)) faltas.push(`Pergunta ${i + 1}: marque a resposta certa.`);
  });
  return faltas;
}

/** Corrige as respostas e devolve a cópia que fica guardada como evidência. */
export function corrigirMinicurso(perguntas: MinicursoPergunta[], respostas: unknown) {
  const dadas = (respostas && typeof respostas === 'object' ? respostas : {}) as Record<string, unknown>;
  const itens = perguntas.map((p) => {
    const escolhida = p.opcoes.find((o) => o.id === dadas[p.id]);
    if (!escolhida) throw new BadRequestException('Responda todas as perguntas.');
    return {
      perguntaId: p.id,
      enunciado: p.enunciado,
      resposta: escolhida.texto,
      respostaCerta: p.opcoes.find((o) => o.id === p.corretaId)?.texto ?? '',
      correta: escolhida.id === p.corretaId,
    };
  });
  const acertos = itens.filter((i) => i.correta).length;
  return { itens, acertos, total: itens.length, aprovado: itens.length > 0 && acertos === itens.length };
}
