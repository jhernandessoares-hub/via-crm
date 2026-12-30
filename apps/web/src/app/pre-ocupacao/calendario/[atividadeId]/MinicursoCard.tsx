"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { apiFetch } from "@/lib/api";
import { FileUploadButton } from "../../_lib/FileUploadButton";
import { formatDateTime } from "../../_lib/constants";

type Opcao = { id: string; texto: string };
type Pergunta = { id: string; enunciado: string; opcoes: Opcao[]; corretaId: string | null; explicacao: string };
type Explicacao = { titulo: string; texto: string };
type Minicurso = {
  id: string;
  titulo: string;
  introducao: string | null;
  explicacoes: Explicacao[];
  perguntas: Pergunta[];
  apresentacaoNome: string | null;
  videoUrl: string | null;
  videoNome: string | null;
  slides: string[];
  status: "RASCUNHO" | "PUBLICADO";
};
type Tentativa = {
  id: string;
  origem: "PORTAL" | "MANUAL";
  respostas: { perguntaId: string; enunciado: string; resposta: string; respostaCerta: string; correta: boolean }[];
  acertos: number;
  total: number;
  aprovado: boolean;
  feitoEm: string;
  lancadoPor: string | null;
  observacao: string | null;
};
type Familia = {
  id: string;
  numero: number;
  nome: string;
  presenca: "PRESENTE" | "FALTOU" | "REPOSICAO" | "SEM_LANCAMENTO" | null;
  abertoEm: string | null;
  apresentacaoVistaEm: string | null;
  concluidoEm: string | null;
  videoPercentual: number;
  slidesVistos: number;
  avancoEm: string | null;
  tentativas: Tentativa[];
};
type Detalhe = { minicurso: Minicurso | null; faltas: string[]; familias: Familia[] };

const MAX_PERGUNTAS = 6;

function textoAvanco(f: Familia, totalSlides: number) {
  const partes = [
    f.videoPercentual > 0 && `Assistiu a ${f.videoPercentual}% do vídeo`,
    f.slidesVistos > 0 && `Viu ${f.slidesVistos} de ${totalSlides} slides`,
  ].filter(Boolean);
  if (partes.length === 0 || !f.avancoEm) return null;
  return `${partes.join(" · ")} · Última vez em ${formatDateTime(f.avancoEm)}`;
}

const campo =
  "w-full rounded-lg border px-3 py-2 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]";
const botao = "px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-50";
const contorno = `${botao} border border-[var(--shell-card-border)] text-[var(--shell-text)]`;
const verde = { background: "var(--via-teal, #1D9E75)", color: "#fff" };
const sub = { color: "var(--shell-subtext)" };
const txt = { color: "var(--shell-text)" };

const PRESENCA: Record<string, { texto: string; variant: "success" | "error" | "warning" | "neutral" }> = {
  PRESENTE: { texto: "Esteve presente", variant: "success" },
  FALTOU: { texto: "Faltou", variant: "error" },
  REPOSICAO: { texto: "Fez reposição", variant: "warning" },
  SEM_LANCAMENTO: { texto: "Presença não lançada", variant: "neutral" },
};

const novaPergunta = (): Pergunta => ({
  id: crypto.randomUUID(),
  enunciado: "",
  opcoes: [0, 1, 2].map(() => ({ id: crypto.randomUUID(), texto: "" })),
  corretaId: null,
  explicacao: "",
});
const erroDe = (e: unknown) => (e instanceof Error ? e.message : "Não foi possível concluir.");

/** Minicurso da reunião: cadastro, publicação e acompanhamento por família. */
export function MinicursoCard({
  atividadeId,
  tituloSugerido,
  podeEditar,
  onMudou,
}: {
  atividadeId: string;
  tituloSugerido: string;
  podeEditar: boolean;
  onMudou: () => void;
}) {
  const [d, setD] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [editando, setEditando] = useState(false);
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<"FALTOU" | "CONCLUIU" | "TODAS">("FALTOU");
  const [lancando, setLancando] = useState<Familia | null>(null);
  const [vendo, setVendo] = useState<Familia | null>(null);
  const base = `/pre-ocupacao/atividades/${atividadeId}/minicurso`;

  const carregar = useCallback(async () => {
    try {
      setD(await apiFetch(base));
    } catch (e) {
      setErro(erroDe(e));
    }
  }, [base]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function executar(acao: () => Promise<unknown>) {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      await carregar();
    } catch (e) {
      setErro(erroDe(e));
    } finally {
      setOcupado(false);
    }
  }

  async function verApresentacao() {
    const janela = window.open("", "_blank");
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}${base}/apresentacao`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("accessToken")}` },
      });
      if (!res.ok) throw new Error("Não foi possível abrir a apresentação.");
      const url = URL.createObjectURL(await res.blob());
      if (janela) janela.location.href = url;
      else window.location.href = url;
    } catch (e) {
      janela?.close();
      setErro(erroDe(e));
    }
  }

  const m = d?.minicurso ?? null;
  const familias = d?.familias ?? [];
  const faltou = (f: Familia) => f.presenca === "FALTOU" || f.presenca === "REPOSICAO";
  const visiveis = familias.filter(
    (f) =>
      (filtro === "TODAS" || (filtro === "FALTOU" ? faltou(f) : !!f.concluidoEm)) &&
      (!busca.trim() || `${f.numero} ${f.nome}`.toLowerCase().includes(busca.trim().toLowerCase())),
  );

  return (
    <Card className="mb-4">
      <CardHeader className="flex items-center justify-between gap-2">
        <CardTitle>Apresentação da reunião</CardTitle>
        {m && (
          <Badge variant={m.status === "PUBLICADO" ? "success" : "neutral"}>
            {m.status === "PUBLICADO" ? "No ar no portal" : "Rascunho"}
          </Badge>
        )}
      </CardHeader>
      <CardBody className="space-y-4">
        {erro && <p className="text-sm" style={{ color: "#dc2626" }}>{erro}</p>}
        {!d && !erro && <p className="text-sm" style={sub}>Carregando...</p>}

        {d && !m && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm" style={sub}>
              Quem faltou vê a apresentação no portal, responde às perguntas e a reposição é registrada sozinha. Quem esteve na reunião também pode assistir.
            </p>
            {podeEditar && (
              <button className={botao} style={verde} onClick={() => setEditando(true)}>Criar apresentação</button>
            )}
          </div>
        )}

        {m && (
          <>
            <div>
              <p className="text-sm font-semibold" style={txt}>{m.titulo}</p>
              <p className="text-xs" style={sub}>
                {m.videoUrl ? `Vídeo: ${m.videoNome ?? "anexado"}` : "Sem vídeo"} · {m.slides.length} slides ·{" "}
                {m.explicacoes.length} {m.explicacoes.length === 1 ? "explicação" : "explicações"} · {m.perguntas.length} perguntas ·{" "}
                {m.apresentacaoNome ? `PDF: ${m.apresentacaoNome}` : "Sem PDF"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {m.videoUrl && <a className={contorno} href={m.videoUrl} target="_blank" rel="noreferrer">Ver vídeo</a>}
              {m.apresentacaoNome && <button className={contorno} onClick={verApresentacao}>Ver PDF</button>}
              {podeEditar && (
                <>
                  <button className={contorno} onClick={() => setEditando(true)}>Editar conteúdo</button>
                  <FileUploadButton
                    label={m.videoUrl ? "Trocar vídeo (MP4)" : "Anexar vídeo (MP4)"}
                    accept="video/mp4"
                    disabled={ocupado}
                    onSelect={(file) =>
                      executar(() => {
                        const fd = new FormData();
                        fd.set("file", file);
                        return apiFetch(`${base}/video`, { method: "POST", body: fd });
                      })
                    }
                  />
                  <label className={`${contorno} cursor-pointer`}>
                    {m.slides.length ? "Trocar slides (imagens)" : "Anexar slides (imagens)"}
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png"
                      className="sr-only"
                      disabled={ocupado}
                      onChange={(e) => {
                        const fd = new FormData();
                        for (const f of Array.from(e.target.files ?? [])) fd.append("files", f);
                        e.target.value = "";
                        if (fd.has("files")) void executar(() => apiFetch(`${base}/slides`, { method: "POST", body: fd }));
                      }}
                    />
                  </label>
                  <FileUploadButton
                    label={m.apresentacaoNome ? "Trocar PDF" : "Anexar PDF"}
                    accept="application/pdf"
                    disabled={ocupado}
                    onSelect={(file) =>
                      executar(() => {
                        const fd = new FormData();
                        fd.set("file", file);
                        return apiFetch(`${base}/apresentacao`, { method: "POST", body: fd });
                      })
                    }
                  />
                  <button
                    className={m.status === "PUBLICADO" ? contorno : botao}
                    style={m.status === "PUBLICADO" ? undefined : verde}
                    disabled={ocupado || (m.status === "RASCUNHO" && d!.faltas.length > 0)}
                    onClick={() =>
                      executar(() =>
                        apiFetch(`${base}/publicar`, {
                          method: "POST",
                          body: JSON.stringify({ publicar: m.status !== "PUBLICADO" }),
                        }),
                      )
                    }
                  >
                    {m.status === "PUBLICADO" ? "Tirar do portal" : "Publicar no portal"}
                  </button>
                </>
              )}
            </div>

            {m.status === "RASCUNHO" && d!.faltas.length > 0 && (
              <div className="rounded-lg border px-3 py-2 text-xs border-[var(--shell-card-border)]" style={txt}>
                <p className="font-medium">Para publicar, falta:</p>
                <ul className="list-disc pl-4">{d!.faltas.map((f) => <li key={f}>{f}</li>)}</ul>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ["FALTOU", `Faltaram (${familias.filter(faltou).length})`],
                  ["CONCLUIU", `Concluíram (${familias.filter((f) => f.concluidoEm).length})`],
                  ["TODAS", `Todas (${familias.length})`],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  aria-pressed={filtro === k}
                  onClick={() => setFiltro(k)}
                  className={filtro === k ? botao : contorno}
                  style={filtro === k ? verde : undefined}
                >
                  {label}
                </button>
              ))}
              <input
                aria-label="Buscar família"
                placeholder="Buscar família"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                className={`${campo} sm:ml-auto sm:w-56`}
              />
            </div>

            <div className="max-h-96 divide-y overflow-y-auto divide-[var(--shell-card-border)]">
              {visiveis.length === 0 && <p className="py-3 text-sm" style={sub}>Nenhuma família neste filtro.</p>}
              {visiveis.map((f) => (
                <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium" style={txt}>{String(f.numero).padStart(4, "0")} · {f.nome}</p>
                    <p className="text-xs" style={sub}>
                      {f.concluidoEm
                        ? `Concluiu em ${formatDateTime(f.concluidoEm)}`
                        : f.tentativas.length > 0
                          ? `Respondeu ${f.tentativas.length}x, ainda não acertou todas`
                          : f.apresentacaoVistaEm
                            ? "Viu o vídeo ou os slides"
                            : f.abertoEm
                              ? "Abriu a apresentação"
                              : "Ainda não abriu"}
                    </p>
                    {textoAvanco(f, m.slides.length) && <p className="text-xs" style={sub}>{textoAvanco(f, m.slides.length)}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {f.presenca && <Badge variant={PRESENCA[f.presenca].variant}>{PRESENCA[f.presenca].texto}</Badge>}
                    {f.tentativas.length > 0 && <button className={contorno} onClick={() => setVendo(f)}>Ver respostas</button>}
                    {podeEditar && m.status === "PUBLICADO" && !f.concluidoEm && (
                      <button className={contorno} onClick={() => setLancando(f)}>Lançar respostas</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </CardBody>

      {editando && (
        <EditorModal
          base={base}
          inicial={m}
          tituloSugerido={tituloSugerido}
          onClose={() => setEditando(false)}
          onSalvo={async () => {
            setEditando(false);
            await carregar();
          }}
        />
      )}
      {lancando && m && (
        <LancarModal
          base={base}
          familia={lancando}
          perguntas={m.perguntas}
          onClose={() => setLancando(null)}
          onSalvo={async () => {
            await carregar();
            onMudou();
          }}
        />
      )}
      {vendo && (
        <Modal open size="lg" onClose={() => setVendo(null)} title="Respostas" description={vendo.nome}>
          <div className="max-h-[65vh] space-y-5 overflow-y-auto">
            {vendo.tentativas.map((t) => (
              <div key={t.id}>
                <p className="text-sm font-semibold" style={txt}>
                  {formatDateTime(t.feitoEm)} · {t.acertos} de {t.total} certas
                </p>
                <p className="text-xs" style={sub}>
                  {t.origem === "PORTAL" ? "Respondido no portal" : `Lançado por ${t.lancadoPor}`}
                  {t.observacao ? ` · ${t.observacao}` : ""}
                </p>
                <ul className="mt-2 space-y-2">
                  {t.respostas.map((r) => (
                    <li key={r.perguntaId} className="text-sm" style={txt}>
                      {r.enunciado}
                      <span className="block text-xs" style={{ color: r.correta ? "#15803d" : "#dc2626" }}>
                        {r.correta ? "Certa" : "Errada"}: {r.resposta}
                        {!r.correta && ` (certa: ${r.respostaCerta})`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </Card>
  );
}

function EditorModal({
  base,
  inicial,
  tituloSugerido,
  onClose,
  onSalvo,
}: {
  base: string;
  inicial: Minicurso | null;
  tituloSugerido: string;
  onClose: () => void;
  onSalvo: () => void;
}) {
  const [titulo, setTitulo] = useState(inicial?.titulo ?? tituloSugerido);
  const [introducao, setIntroducao] = useState(inicial?.introducao ?? "");
  const [explicacoes, setExplicacoes] = useState<Explicacao[]>(
    inicial?.explicacoes.length ? inicial.explicacoes : [{ titulo: "", texto: "" }],
  );
  const [perguntas, setPerguntas] = useState<Pergunta[]>(() =>
    inicial?.perguntas.length ? inicial.perguntas : [0, 1, 2, 3].map(novaPergunta),
  );
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const mudarExplicacao = (i: number, v: Partial<Explicacao>) =>
    setExplicacoes((l) => l.map((e, k) => (k === i ? { ...e, ...v } : e)));
  const mudarPergunta = (id: string, v: Partial<Pergunta>) =>
    setPerguntas((l) => l.map((p) => (p.id === id ? { ...p, ...v } : p)));

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      await apiFetch(base, { method: "PUT", body: JSON.stringify({ titulo, introducao, explicacoes, perguntas }) });
      onSalvo();
    } catch (e) {
      setErro(erroDe(e));
      setSalvando(false);
    }
  }

  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      title={inicial ? "Editar apresentação" : "Criar apresentação"}
      description="Você pode salvar incompleto e terminar depois. O vídeo, os slides e o PDF são anexados depois de salvar."
      footer={
        <>
          <button className={contorno} onClick={onClose} disabled={salvando}>Cancelar</button>
          <button className={botao} style={verde} onClick={salvar} disabled={salvando || !titulo.trim()}>
            {salvando ? "Salvando..." : "Salvar"}
          </button>
        </>
      }
    >
      <div className="max-h-[65vh] space-y-6 overflow-y-auto pr-1">
        <label className="block text-xs font-medium" style={sub}>
          Título *
          <input className={`${campo} mt-1`} value={titulo} maxLength={200} onChange={(e) => setTitulo(e.target.value)} />
        </label>
        <label className="block text-xs font-medium" style={sub}>
          Texto de abertura
          <textarea className={`${campo} mt-1`} rows={2} value={introducao} onChange={(e) => setIntroducao(e.target.value)} />
        </label>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold" style={txt}>Explicações</h3>
          {explicacoes.map((e, i) => (
            <div key={i} className="space-y-2 rounded-lg border p-3 border-[var(--shell-card-border)]">
              <div className="flex gap-2">
                <input
                  className={campo}
                  aria-label={`Assunto da explicação ${i + 1}`}
                  placeholder="Assunto (ex.: Para onde vai a cota condominial)"
                  value={e.titulo}
                  onChange={(ev) => mudarExplicacao(i, { titulo: ev.target.value })}
                />
                <button
                  className={contorno}
                  aria-label={`Remover explicação ${i + 1}`}
                  onClick={() => setExplicacoes((l) => l.filter((_, k) => k !== i))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <textarea
                className={campo}
                rows={4}
                aria-label={`Texto da explicação ${i + 1}`}
                placeholder="Explique com palavras simples"
                value={e.texto}
                onChange={(ev) => mudarExplicacao(i, { texto: ev.target.value })}
              />
            </div>
          ))}
          <button className={contorno} onClick={() => setExplicacoes((l) => [...l, { titulo: "", texto: "" }])}>
            <Plus className="mr-1 inline h-3.5 w-3.5" />Adicionar explicação
          </button>
        </section>

        <section className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold" style={txt}>Perguntas ({perguntas.length})</h3>
            <p className="text-xs" style={sub}>De 3 a 6 perguntas. Marque a bolinha da resposta certa.</p>
          </div>
          {perguntas.map((p, i) => (
            <fieldset key={p.id} className="space-y-2 rounded-lg border p-3 border-[var(--shell-card-border)]">
              <div className="flex gap-2">
                <input
                  className={campo}
                  aria-label={`Pergunta ${i + 1}`}
                  placeholder={`Pergunta ${i + 1}`}
                  value={p.enunciado}
                  onChange={(e) => mudarPergunta(p.id, { enunciado: e.target.value })}
                />
                <button
                  className={contorno}
                  aria-label={`Remover pergunta ${i + 1}`}
                  onClick={() => setPerguntas((l) => l.filter((x) => x.id !== p.id))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              {p.opcoes.map((o, k) => (
                <div key={o.id} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`certa-${p.id}`}
                    aria-label={`Alternativa ${k + 1} é a certa`}
                    checked={p.corretaId === o.id}
                    onChange={() => mudarPergunta(p.id, { corretaId: o.id })}
                  />
                  <input
                    className={campo}
                    aria-label={`Alternativa ${k + 1} da pergunta ${i + 1}`}
                    placeholder={`Alternativa ${k + 1}`}
                    value={o.texto}
                    onChange={(e) =>
                      mudarPergunta(p.id, {
                        opcoes: p.opcoes.map((x) => (x.id === o.id ? { ...x, texto: e.target.value } : x)),
                      })
                    }
                  />
                  {p.opcoes.length > 2 && (
                    <button
                      className={contorno}
                      aria-label={`Remover alternativa ${k + 1}`}
                      onClick={() =>
                        mudarPergunta(p.id, {
                          opcoes: p.opcoes.filter((x) => x.id !== o.id),
                          corretaId: p.corretaId === o.id ? null : p.corretaId,
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {p.opcoes.length < 6 && (
                <button
                  className={contorno}
                  onClick={() => mudarPergunta(p.id, { opcoes: [...p.opcoes, { id: crypto.randomUUID(), texto: "" }] })}
                >
                  Adicionar alternativa
                </button>
              )}
              <input
                className={campo}
                aria-label={`Comentário da pergunta ${i + 1}`}
                placeholder="Comentário que aparece quando a família acerta (opcional)"
                value={p.explicacao}
                onChange={(e) => mudarPergunta(p.id, { explicacao: e.target.value })}
              />
            </fieldset>
          ))}
          {perguntas.length < MAX_PERGUNTAS && (
            <button className={contorno} onClick={() => setPerguntas((l) => [...l, novaPergunta()])}>
              <Plus className="mr-1 inline h-3.5 w-3.5" />Adicionar pergunta
            </button>
          )}
        </section>
      </div>
      {erro && <p className="mt-3 text-sm" style={{ color: "#dc2626" }}>{erro}</p>}
    </Modal>
  );
}

/** A família respondeu no plantão, por telefone ou no papel. */
function LancarModal({
  base,
  familia,
  perguntas,
  onClose,
  onSalvo,
}: {
  base: string;
  familia: Familia;
  perguntas: Pergunta[];
  onClose: () => void;
  onSalvo: () => Promise<void>;
}) {
  const [dia, setDia] = useState("");
  const [observacao, setObservacao] = useState("");
  const [respostas, setRespostas] = useState<Record<string, string>>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ aprovado: boolean; acertos: number; total: number; reposicaoRegistrada: boolean } | null>(null);

  async function salvar() {
    setSalvando(true);
    setErro(null);
    try {
      const r = await apiFetch(`${base}/familias/${familia.id}/respostas`, {
        method: "POST",
        body: JSON.stringify({ dia, respostas, observacao }),
      });
      setResultado(r);
      await onSalvo();
    } catch (e) {
      setErro(erroDe(e));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title="Lançar respostas"
      description={familia.nome}
      footer={
        resultado ? (
          <button className={botao} style={verde} onClick={onClose}>Fechar</button>
        ) : (
          <>
            <button className={contorno} onClick={onClose} disabled={salvando}>Cancelar</button>
            <button
              className={botao}
              style={verde}
              onClick={salvar}
              disabled={salvando || !dia || perguntas.some((p) => !respostas[p.id])}
            >
              {salvando ? "Salvando..." : "Salvar respostas"}
            </button>
          </>
        )
      }
    >
      {resultado ? (
        <p className="text-sm" style={txt}>
          {resultado.acertos} de {resultado.total} certas.{" "}
          {!resultado.aprovado
            ? "As respostas ficaram guardadas, mas a apresentação só conclui quando a família acerta todas. Revise com ela e lance de novo."
            : resultado.reposicaoRegistrada
              ? "Apresentação concluída e reposição registrada."
              : "Apresentação concluída."}
        </p>
      ) : (
        <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
          <label className="block text-xs font-medium" style={sub}>
            Em que dia a família respondeu? *
            <input type="date" className={`${campo} mt-1`} value={dia} onChange={(e) => setDia(e.target.value)} />
          </label>
          {perguntas.map((p, i) => (
            <fieldset key={p.id} className="space-y-1">
              <legend className="text-sm font-medium" style={txt}>{i + 1}. {p.enunciado}</legend>
              {p.opcoes.map((o) => (
                <label key={o.id} className="flex items-center gap-2 text-sm" style={txt}>
                  <input
                    type="radio"
                    name={`resp-${p.id}`}
                    checked={respostas[p.id] === o.id}
                    onChange={() => setRespostas((r) => ({ ...r, [p.id]: o.id }))}
                  />
                  {o.texto}
                </label>
              ))}
            </fieldset>
          ))}
          <label className="block text-xs font-medium" style={sub}>
            Observação
            <input
              className={`${campo} mt-1`}
              placeholder="Ex.: respondeu no plantão, por telefone"
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
            />
          </label>
        </div>
      )}
      {erro && <p className="mt-3 text-sm" style={{ color: "#dc2626" }}>{erro}</p>}
    </Modal>
  );
}
