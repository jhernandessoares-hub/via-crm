const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export type DemandaTipo =
  | "DUVIDA"
  | "DENUNCIA"
  | "RECLAMACAO"
  | "SUGESTAO"
  | "ACOLHIMENTO"
  | "SOLICITACAO"
  | "ELOGIO"
  | "OUTRO";

export const DEMANDA_TIPO_LABEL: Record<DemandaTipo, string> = {
  DUVIDA: "Dúvida",
  DENUNCIA: "Denúncia",
  RECLAMACAO: "Reclamação",
  SUGESTAO: "Sugestão",
  ACOLHIMENTO: "Acolhimento",
  SOLICITACAO: "Solicitação",
  ELOGIO: "Elogio",
  OUTRO: "Outro",
};

export type PortalDemandaAndamento = {
  id: string;
  texto: string;
  criadoPor?: string | null;
  criadoEm: string;
  anexos: { id: string; url: string; nome: string }[];
};

export type PortalDemanda = {
  id: string;
  numero: number;
  titulo: string;
  tipo: DemandaTipo;
  status: "ABERTA" | "ENCERRADA";
  observacoes?: string | null;
  abertaEm: string;
  encerradaEm?: string | null;
  resolucao?: string | null;
  anexos: { id: string; url: string; nome: string }[];
  andamentos?: PortalDemandaAndamento[];
};

export type PortalFamiliaSession = {
  familia: { numero: number; status: string };
  lead: { nome: string; numero: number | null };
  restanteMs: number;
  /** Alguém do CRM vendo no lugar da família. */
  visualizacao: boolean;
};

function tokenKey(slug: string) {
  return `portalFamiliaToken_${slug}`;
}

// Modo "só ver" do CRM: o acesso vive só na aba. A chave vazia marca uma visualização já
// encerrada, para a aba não cair no login de outra família salvo neste navegador.
function chaveVer(slug: string) {
  return `portalFamiliaVer_${slug}`;
}

export function emVisualizacao(slug: string): boolean {
  return typeof window !== "undefined" && sessionStorage.getItem(chaveVer(slug)) !== null;
}

export function iniciarVisualizacao(slug: string, token: string) {
  sessionStorage.setItem(chaveVer(slug), token);
}

export function getPortalToken(slug: string): string | null {
  if (typeof window === "undefined") return null;
  if (emVisualizacao(slug)) return sessionStorage.getItem(chaveVer(slug)) || null;
  return localStorage.getItem(tokenKey(slug));
}

export function setPortalToken(slug: string, token: string) {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(chaveVer(slug));
  localStorage.setItem(tokenKey(slug), token);
}

export function clearPortalToken(slug: string) {
  if (typeof window === "undefined") return;
  if (emVisualizacao(slug)) sessionStorage.setItem(chaveVer(slug), "");
  else localStorage.removeItem(tokenKey(slug));
}

async function portalFetch(slug: string, path: string, opts?: RequestInit) {
  const token = getPortalToken(slug);
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      ...(opts?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    clearPortalToken(slug);
    throw new Error("Sessão expirada. Faça login novamente.");
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message ?? res.statusText);
  }
  return res.status === 204 ? null : res.json();
}

/** Pede o código de acesso. A resposta é a mesma para qualquer CPF, esteja ou não no cadastro. */
/** Pedido de código aceito: de quem é o CPF e para qual WhatsApp (mascarado) o código foi. */
export type PortalPedido = {
  pedidoId: string;
  nome: string;
  telefone: string;
  /** O WhatsApp está lento: o código ainda pode chegar. */
  demorou?: boolean;
};

export async function portalPedirCodigo(slug: string, cpf: string): Promise<PortalPedido> {
  return portalFetch(slug, `/pre-ocupacao-portal/${slug}/login/codigo`, { method: "POST", body: JSON.stringify({ cpf }) });
}

/** Código para ganhar mais 3 horas, pedido por quem já está dentro. */
export async function portalPedirRenovacao(slug: string): Promise<PortalPedido> {
  return portalFetch(slug, `/pre-ocupacao-portal/renovar`, { method: "POST" });
}

/** Confirma o código (do login ou da renovação), guarda o acesso e devolve quanto tempo ele dura. */
export async function portalConfirmarCodigo(slug: string, pedidoId: string, codigo: string): Promise<number> {
  const data = await portalFetch(slug, `/pre-ocupacao-portal/${slug}/login/confirmar`, {
    method: "POST",
    body: JSON.stringify({ pedidoId, codigo }),
  });
  setPortalToken(slug, data.token);
  return data.restanteMs;
}

export async function portalLogout(slug: string) {
  try {
    await portalFetch(slug, `/pre-ocupacao-portal/logout`, { method: "POST" });
  } finally {
    clearPortalToken(slug);
  }
}

export async function portalMe(slug: string): Promise<PortalFamiliaSession> {
  return portalFetch(slug, `/pre-ocupacao-portal/me`);
}

export async function portalListarDemandas(slug: string): Promise<PortalDemanda[]> {
  const data = await portalFetch(slug, `/pre-ocupacao-portal/demandas`);
  return Array.isArray(data) ? data : [];
}

export async function portalDetalheDemanda(slug: string, id: string): Promise<PortalDemanda> {
  return portalFetch(slug, `/pre-ocupacao-portal/demandas/${id}`);
}

export async function portalCriarDemanda(
  slug: string,
  body: { tipo: DemandaTipo; tituloPersonalizado?: string; observacoes?: string },
): Promise<PortalDemanda> {
  return portalFetch(slug, `/pre-ocupacao-portal/demandas`, { method: "POST", body: JSON.stringify(body) });
}

export async function portalAdicionarAndamento(slug: string, id: string, texto: string, file?: File | null) {
  const fd = new FormData();
  if (texto) fd.set("texto", texto);
  if (file) fd.set("file", file);
  return portalFetch(slug, `/pre-ocupacao-portal/demandas/${id}/andamentos`, { method: "POST", body: fd });
}

// ─── Minicursos, cadastro e documentos ──────────────────────────────────────

export type PortalMinicursoResumo = {
  id: string;
  titulo: string;
  dataReuniao: string;
  presenca: "PRESENTE" | "FALTOU" | "REPOSICAO" | "SEM_LANCAMENTO" | null;
  concluidoEm: string | null;
};

export type PortalMinicurso = PortalMinicursoResumo & {
  introducao: string | null;
  explicacoes: { titulo: string; texto: string }[];
  temApresentacao: boolean;
  videoUrl: string | null;
  slides: string[];
  apresentacaoVista: boolean;
  perguntas: { id: string; enunciado: string; opcoes: { id: string; texto: string }[] }[];
};

export type PortalMinicursoResultado = {
  aprovado: boolean;
  acertos: number;
  total: number;
  reposicaoRegistrada: boolean;
  resultado: { perguntaId: string; correta: boolean; explicacao: string | null }[];
};

/**
 * Solicitações fora do portal: a lista trazia também os atendimentos registrados pela equipe,
 * com anotações internas. O servidor também bloqueia (PortalDemandasService, na API).
 */
export const MOSTRAR_SOLICITACOES: boolean = false;

export type PortalReuniao = {
  id: string;
  titulo: string;
  tema: string | null;
  data: string;
  local: string | null;
  situacao: "PRESENTE" | "FALTOU" | "REPOSICAO" | "SEM_LANCAMENTO" | "AGENDADA";
  minicurso: { id: string; titulo: string; concluidoEm: string | null } | null;
};

export async function portalReunioes(slug: string): Promise<PortalReuniao[]> {
  return portalFetch(slug, `/pre-ocupacao-portal/reunioes`);
}

export type PortalInformacoes = {
  nome: string;
  cpf: string | null;
  telefone: string | null;
  unidades: {
    empreendimento: string;
    endereco: string | null;
    torre: string;
    unidade: string;
    andar: number | null;
    quartos: number | null;
    areaM2: number | null;
    pne: boolean;
  }[];
  participantes: { id: string; nome: string; cpf: string | null; telefone: string | null }[];
};

export type PortalDocumentos = {
  documentos: { id: string; nome: string; extensao: string | null; criadoEm: string }[];
};

export async function portalAbrirMinicurso(slug: string, id: string): Promise<PortalMinicurso> {
  return portalFetch(slug, `/pre-ocupacao-portal/minicursos/${id}`);
}

export async function portalMarcarVisto(slug: string, id: string): Promise<void> {
  await portalFetch(slug, `/pre-ocupacao-portal/minicursos/${id}/visto`, { method: "POST" });
}

/** Até onde a família chegou no vídeo e nos slides. `keepalive`: chega mesmo se a aba estiver fechando. */
export async function portalGravarAvanco(slug: string, id: string, avanco: { video: number[]; slides: number[] }): Promise<void> {
  await portalFetch(slug, `/pre-ocupacao-portal/minicursos/${id}/avanco`, {
    method: "POST",
    body: JSON.stringify(avanco),
    keepalive: true,
  });
}

/** Portal aberto na tela, para o CRM saber quanto tempo a visita durou. */
export async function portalAvisarPresenca(slug: string): Promise<void> {
  await portalFetch(slug, `/pre-ocupacao-portal/presenca`, { method: "POST", keepalive: true });
}

export async function portalResponderMinicurso(
  slug: string,
  id: string,
  respostas: Record<string, string>,
): Promise<PortalMinicursoResultado> {
  return portalFetch(slug, `/pre-ocupacao-portal/minicursos/${id}/respostas`, {
    method: "POST",
    body: JSON.stringify({ respostas }),
  });
}

export async function portalMinhasInformacoes(slug: string): Promise<PortalInformacoes> {
  return portalFetch(slug, `/pre-ocupacao-portal/minhas-informacoes`);
}

export async function portalMeusDocumentos(slug: string): Promise<PortalDocumentos> {
  return portalFetch(slug, `/pre-ocupacao-portal/documentos`);
}

async function buscarArquivo(slug: string, path: string): Promise<Blob> {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${getPortalToken(slug)}` } });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message ?? "Não foi possível abrir o arquivo.");
  }
  return res.blob();
}

/** Salva o arquivo protegido no aparelho, com um nome que a família reconhece. */
export async function portalBaixarArquivo(slug: string, path: string, nome: string) {
  const url = URL.createObjectURL(await buscarArquivo(slug, path));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome.replace(/[\\/:*?"<>|]/g, "-");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Abre um PDF protegido em outra aba. A aba nasce já no clique porque, depois do
 * download, o navegador do celular bloquearia a janela.
 */
export async function portalAbrirArquivo(slug: string, path: string) {
  const janela = window.open("", "_blank");
  try {
    const url = URL.createObjectURL(await buscarArquivo(slug, path));
    if (janela) janela.location.href = url;
    else window.location.href = url;
  } catch (e) {
    janela?.close();
    throw e;
  }
}
