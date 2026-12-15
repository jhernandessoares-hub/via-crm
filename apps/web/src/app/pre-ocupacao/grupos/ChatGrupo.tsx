"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { maskPhone } from "@/lib/format";
import EmojiPicker from "@/components/EmojiPicker";
import QuickReplies from "@/components/leads/QuickReplies";
import RecordingIndicator from "@/components/RecordingIndicator";
import { Modal } from "@/components/ui/Modal";

type Reacao = { emoji: string; nome: string | null; em: string };

export type MensagemGrupo = {
  id: string;
  messageId: string;
  fromMe: boolean;
  senderPhone: string | null;
  senderName: string | null;
  familia: { familiaId: string; familiaNumero: number | null; nome: string } | null;
  type: string;
  text: string | null;
  mediaUrl: string | null;
  mimeType: string | null;
  fileName: string | null;
  quotedMessageId: string | null;
  quotedText: string | null;
  quotedSender: string | null;
  reactions: Record<string, Reacao> | null;
  reacoes?: {
    emoji: string;
    nome: string | null;
    em: string | null;
    eu: boolean;
    telefone: string | null;
    familia: { familiaId: string; familiaNumero: number | null; nome: string | null } | null;
  }[];
  editedAt: string | null;
  deletedAt: string | null;
  sentByName: string | null;
  encaminhada?: boolean;
  timestamp: string;
};

type Resposta = {
  sessionId: string;
  temMaisAntigas: boolean;
  ultimaAlteracao: string | null;
  mensagens: MensagemGrupo[];
};

const INTERVALO_MS = 4000;

// Cores dos nomes no grupo, como no WhatsApp: cada remetente sempre com a mesma cor.
const CORES_NOME = ["#1f7aec", "#d63384", "#0f9d58", "#e8710a", "#7b3fe4", "#c2185b", "#00897b", "#5d4037"];
function corDoNome(chave: string) {
  let h = 0;
  for (let i = 0; i < chave.length; i++) h = (h * 31 + chave.charCodeAt(i)) >>> 0;
  return CORES_NOME[h % CORES_NOME.length];
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dia = (iso: string) => {
  const d = new Date(iso);
  const hoje = new Date();
  const ontem = new Date();
  ontem.setDate(hoje.getDate() - 1);
  if (d.toDateString() === hoje.toDateString()) return "Hoje";
  if (d.toDateString() === ontem.toDateString()) return "Ontem";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
};

function nomeRemetente(m: MensagemGrupo) {
  if (m.fromMe) return m.sentByName ? `Você (${m.sentByName})` : "Você";
  if (m.familia) return `Família ${m.familia.familiaNumero ?? "?"} · ${m.familia.nome}`;
  return m.senderName || (m.senderPhone ? maskPhone(m.senderPhone) : "Participante");
}

export default function ChatGrupo({
  groupJid,
  sessionId,
  podeEnviar,
  motivoSemEnvio,
  podeEncaminhar = false,
  gruposDestino = [],
}: {
  groupJid: string;
  sessionId: string | null;
  podeEnviar: boolean;
  motivoSemEnvio?: string | null;
  podeEncaminhar?: boolean;
  gruposDestino?: { id: string; nome: string; podeEnviar: boolean }[];
}) {
  const [mensagens, setMensagens] = useState<MensagemGrupo[]>([]);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [temMaisAntigas, setTemMaisAntigas] = useState(false);
  const [carregandoAntigas, setCarregandoAntigas] = useState(false);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [emojiAberto, setEmojiAberto] = useState(false);
  const [anexo, setAnexo] = useState<File | null>(null);
  const [gravando, setGravando] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [streamGravacao, setStreamGravacao] = useState<MediaStream | null>(null);
  const [podeGravar, setPodeGravar] = useState(false);
  const [editando, setEditando] = useState<MensagemGrupo | null>(null);
  const [textoEdicao, setTextoEdicao] = useState("");
  const [apagando, setApagando] = useState<MensagemGrupo | null>(null);
  const [acaoMsg, setAcaoMsg] = useState(false);
  const [encaminhando, setEncaminhando] = useState<MensagemGrupo | null>(null);
  const [vendoReacoes, setVendoReacoes] = useState<MensagemGrupo | null>(null);
  const [destinos, setDestinos] = useState<string[]>([]);
  const [resultadoEncaminhar, setResultadoEncaminhar] = useState<{ groupJid: string; ok: boolean; erro?: string }[] | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const arquivoRef = useRef<HTMLInputElement>(null);
  const gravadorRef = useRef<MediaRecorder | null>(null);
  const pedacosRef = useRef<Blob[]>([]);

  const ultimaAlteracao = useRef<string | null>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const noFim = useRef(true);
  const rolarParaFim = useRef(false);
  const alturaAntes = useRef<number | null>(null);

  const qsBase = useCallback(
    () => `groupJid=${encodeURIComponent(groupJid)}${sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : ""}`,
    [groupJid, sessionId],
  );

  const juntar = useCallback((novas: MensagemGrupo[]) => {
    if (!novas.length) return;
    setMensagens((atual) => {
      const mapa = new Map(atual.map((m) => [m.id, m]));
      for (const n of novas) mapa.set(n.id, n);
      return [...mapa.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    });
  }, []);

  const marcarAlteracao = (iso: string | null) => {
    if (iso && (!ultimaAlteracao.current || iso > ultimaAlteracao.current)) ultimaAlteracao.current = iso;
  };

  // Carga inicial ao trocar de grupo.
  useEffect(() => {
    let cancelado = false;
    setMensagens([]);
    setLoading(true);
    setErro(null);
    ultimaAlteracao.current = null;
    (async () => {
      try {
        const r: Resposta = await apiFetch(`/pre-ocupacao/grupos-whatsapp/mensagens?${qsBase()}`);
        if (cancelado) return;
        setMensagens(r.mensagens);
        setTemMaisAntigas(r.temMaisAntigas);
        marcarAlteracao(r.ultimaAlteracao ?? new Date(0).toISOString());
        rolarParaFim.current = true;
      } catch (e: any) {
        if (!cancelado) setErro(e?.message ?? "Erro ao carregar a conversa");
      } finally {
        if (!cancelado) setLoading(false);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [qsBase]);

  // Atualização automática enquanto o grupo está aberto (e a aba do navegador visível).
  useEffect(() => {
    if (loading) return;
    const t = setInterval(async () => {
      if (document.hidden) return;
      try {
        const desde = ultimaAlteracao.current ?? new Date(0).toISOString();
        const r: Resposta = await apiFetch(
          `/pre-ocupacao/grupos-whatsapp/mensagens?${qsBase()}&alteradasDesde=${encodeURIComponent(desde)}`,
        );
        if (r.mensagens.length) {
          if (noFim.current) rolarParaFim.current = true;
          juntar(r.mensagens);
        }
        marcarAlteracao(r.ultimaAlteracao);
      } catch {
        /* tenta de novo no próximo ciclo */
      }
    }, INTERVALO_MS);
    return () => clearInterval(t);
  }, [loading, qsBase, juntar]);

  useLayoutEffect(() => {
    const el = caixa.current;
    if (!el) return;
    if (alturaAntes.current !== null) {
      el.scrollTop = el.scrollHeight - alturaAntes.current;
      alturaAntes.current = null;
    } else if (rolarParaFim.current) {
      el.scrollTop = el.scrollHeight;
      rolarParaFim.current = false;
    }
  }, [mensagens]);

  function aoRolar() {
    const el = caixa.current;
    if (!el) return;
    noFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  async function carregarAntigas() {
    if (!mensagens.length) return;
    setCarregandoAntigas(true);
    try {
      const r: Resposta = await apiFetch(
        `/pre-ocupacao/grupos-whatsapp/mensagens?${qsBase()}&antes=${encodeURIComponent(mensagens[0].timestamp)}`,
      );
      alturaAntes.current = caixa.current?.scrollHeight ?? null;
      juntar(r.mensagens);
      setTemMaisAntigas(r.temMaisAntigas);
    } catch (e: any) {
      setErro(e?.message ?? "Erro ao carregar mensagens antigas");
    } finally {
      setCarregandoAntigas(false);
    }
  }

  async function buscarNovidades() {
    const desde = ultimaAlteracao.current ?? new Date(0).toISOString();
    const r: Resposta = await apiFetch(
      `/pre-ocupacao/grupos-whatsapp/mensagens?${qsBase()}&alteradasDesde=${encodeURIComponent(desde)}`,
    );
    rolarParaFim.current = true;
    juntar(r.mensagens);
    marcarAlteracao(r.ultimaAlteracao);
  }

  useEffect(() => {
    setPodeGravar(
      typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof (window as any).MediaRecorder !== "undefined",
    );
  }, []);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  function pararStream() {
    streamGravacao?.getTracks().forEach((t) => t.stop());
    setStreamGravacao(null);
  }

  async function comecarGravacao() {
    setErro(null);
    descartarAudio();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setStreamGravacao(stream);
      pedacosRef.current = [];
      const MR = (window as any).MediaRecorder as typeof MediaRecorder;
      const tipo = ["audio/ogg;codecs=opus", "audio/ogg", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((c) => {
        try {
          return (MR as any).isTypeSupported?.(c);
        } catch {
          return false;
        }
      });
      const rec = tipo ? new MediaRecorder(stream, { mimeType: tipo }) : new MediaRecorder(stream);
      gravadorRef.current = rec;
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) pedacosRef.current.push(e.data);
      };
      rec.onstop = () => {
        const blob = new Blob(pedacosRef.current, { type: rec.mimeType || "audio/webm" });
        setAudioBlob(blob);
        setAudioUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach((t) => t.stop());
        setStreamGravacao(null);
      };
      rec.start();
      setGravando(true);
    } catch (e: any) {
      setErro(e?.message || "Não foi possível usar o microfone.");
      pararStream();
    }
  }

  function pararGravacao() {
    try {
      const rec = gravadorRef.current;
      if (rec && rec.state !== "inactive") rec.stop();
    } finally {
      setGravando(false);
    }
  }

  function descartarAudio() {
    setAudioBlob(null);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null);
  }

  function inserirNoTexto(trecho: string) {
    const el = textareaRef.current;
    if (!el) {
      setTexto((t) => t + trecho);
      return;
    }
    const ini = el.selectionStart ?? texto.length;
    const fim = el.selectionEnd ?? texto.length;
    const novo = texto.slice(0, ini) + trecho + texto.slice(fim);
    setTexto(novo);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = ini + trecho.length;
    });
  }

  async function enviarArquivo(arquivo: File | Blob, opts: { audio?: boolean; legenda?: string; nome?: string }) {
    const fd = new FormData();
    const file =
      arquivo instanceof File
        ? arquivo
        : new File([arquivo], opts.nome || `audio-${Date.now()}.${arquivo.type.includes("ogg") ? "ogg" : arquivo.type.includes("mp4") ? "m4a" : "webm"}`, {
            type: arquivo.type || "audio/webm",
          });
    fd.append("file", file);
    fd.append("groupJid", groupJid);
    if (sessionId) fd.append("sessionId", sessionId);
    if (opts.audio) fd.append("audio", "1");
    if (opts.legenda) fd.append("legenda", opts.legenda);
    await apiFetch("/pre-ocupacao/grupos-whatsapp/mensagens/arquivo", { method: "POST", body: fd });
  }

  async function enviar() {
    if (enviando) return;
    const t = texto.trim();
    if (!t && !anexo && !audioBlob) return;
    setEnviando(true);
    setErro(null);
    try {
      if (audioBlob) {
        await enviarArquivo(audioBlob, { audio: true });
        descartarAudio();
      } else if (anexo) {
        await enviarArquivo(anexo, { legenda: t || undefined });
        setAnexo(null);
        setTexto("");
      } else {
        await apiFetch("/pre-ocupacao/grupos-whatsapp/mensagens", {
          method: "POST",
          body: JSON.stringify({ groupJid, sessionId, texto: t }),
        });
        setTexto("");
      }
      await buscarNovidades();
    } catch (e: any) {
      setErro(e?.message ?? "Erro ao enviar");
    } finally {
      setEnviando(false);
      textareaRef.current?.focus();
    }
  }

  async function salvarEdicao() {
    if (!editando || !textoEdicao.trim()) return;
    setAcaoMsg(true);
    try {
      await apiFetch(`/pre-ocupacao/grupos-whatsapp/mensagens/${editando.id}`, {
        method: "PATCH",
        body: JSON.stringify({ texto: textoEdicao.trim() }),
      });
      setEditando(null);
      await buscarNovidades();
    } catch (e: any) {
      setErro(e?.message ?? "Erro ao editar");
    } finally {
      setAcaoMsg(false);
    }
  }

  async function confirmarApagar() {
    if (!apagando) return;
    setAcaoMsg(true);
    try {
      await apiFetch(`/pre-ocupacao/grupos-whatsapp/mensagens/${apagando.id}`, { method: "DELETE" });
      setApagando(null);
      await buscarNovidades();
    } catch (e: any) {
      setErro(e?.message ?? "Erro ao apagar");
    } finally {
      setAcaoMsg(false);
    }
  }

  async function confirmarEncaminhar() {
    if (!encaminhando || !destinos.length) return;
    setAcaoMsg(true);
    setErro(null);
    try {
      const r = await apiFetch("/pre-ocupacao/grupos-whatsapp/encaminhar", {
        method: "POST",
        body: JSON.stringify({ sessionId, mensagemId: encaminhando.id, groupJids: destinos }),
      });
      setResultadoEncaminhar(r.resultados);
      if (destinos.includes(groupJid)) await buscarNovidades();
    } catch (e: any) {
      setErro(e?.message ?? "Erro ao encaminhar");
      setEncaminhando(null);
    } finally {
      setAcaoMsg(false);
    }
  }

  const porId = new Map(mensagens.map((m) => [m.messageId, m]));

  return (
    <div className="flex min-h-[420px] lg:min-h-0 flex-1 flex-col overflow-hidden rounded-lg border" style={{ borderColor: "var(--shell-card-border)" }}>
      <div ref={caixa} onScroll={aoRolar} className="flex-1 overflow-auto px-3 sm:px-6 py-4" style={{ background: "var(--chat-wallpaper)" }}>
        {loading ? (
          <p className="text-sm text-center" style={{ color: "var(--shell-subtext)" }}>Carregando conversa...</p>
        ) : mensagens.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="max-w-sm rounded-lg px-4 py-3 text-center text-sm" style={{ background: "var(--shell-card-bg)", color: "var(--shell-subtext)" }}>
              Nenhuma mensagem guardada ainda. O CRM começou a guardar as conversas dos grupos agora: as próximas
              mensagens vão aparecer aqui sozinhas.
            </p>
          </div>
        ) : (
          <>
            {temMaisAntigas && (
              <div className="mb-3 flex justify-center">
                <button
                  onClick={carregarAntigas}
                  disabled={carregandoAntigas}
                  className="rounded-full px-3 py-1 text-xs shadow-sm disabled:opacity-50"
                  style={{ background: "var(--shell-card-bg)", color: "var(--shell-text)" }}
                >
                  {carregandoAntigas ? "Carregando..." : "Ver mensagens anteriores"}
                </button>
              </div>
            )}
            {mensagens.map((m, i) => {
              const anterior = mensagens[i - 1];
              const novoDia = !anterior || dia(anterior.timestamp) !== dia(m.timestamp);
              const mesmoRemetente =
                !novoDia && anterior && anterior.fromMe === m.fromMe && anterior.senderPhone === m.senderPhone;
              return (
                <div key={m.id}>
                  {novoDia && (
                    <div className="my-3 flex justify-center">
                      <span className="rounded-md px-3 py-1 text-[11px] shadow-sm" style={{ background: "var(--shell-card-bg)", color: "var(--shell-subtext)" }}>
                        {dia(m.timestamp)}
                      </span>
                    </div>
                  )}
                  <Balao
                    onVerReacoes={() => setVendoReacoes(m)}
                    m={m}
                    mostrarNome={!mesmoRemetente}
                    citada={m.quotedMessageId ? porId.get(m.quotedMessageId) : undefined}
                    onEditar={podeEnviar && m.fromMe && !m.deletedAt && m.type === "text" ? () => { setEditando(m); setTextoEdicao(m.text ?? ""); } : undefined}
                    onApagar={podeEnviar && m.fromMe && !m.deletedAt ? () => setApagando(m) : undefined}
                    onEncaminhar={
                      podeEncaminhar && !m.deletedAt && (m.text || m.mediaUrl)
                        ? () => {
                            setEncaminhando(m);
                            setDestinos([]);
                            setResultadoEncaminhar(null);
                          }
                        : undefined
                    }
                  />
                </div>
              );
            })}
          </>
        )}
      </div>

      {erro && <p className="px-3 py-1 text-xs text-red-600" style={{ background: "var(--shell-card-bg)" }}>{erro}</p>}

      <div className="border-t p-2 sm:p-3" style={{ borderColor: "var(--shell-card-border)", background: "var(--shell-card-bg)" }}>
        {podeEnviar ? (
          <div className="space-y-2">
            {gravando && <RecordingIndicator stream={streamGravacao} />}
            {audioUrl && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2" style={{ borderColor: "var(--shell-card-border)" }}>
                <audio src={audioUrl} controls className="h-9 max-w-full" />
                <button onClick={descartarAudio} className="rounded-md border px-2 py-1 text-xs" style={{ borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}>
                  Descartar
                </button>
                <span className="text-xs" style={{ color: "var(--shell-subtext)" }}>Confira o áudio e clique em enviar.</span>
              </div>
            )}
            {anexo && (
              <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}>
                <span>📎</span>
                <span className="flex-1 truncate">{anexo.name}</span>
                <span className="text-xs" style={{ color: "var(--shell-subtext)" }}>{(anexo.size / 1024 / 1024).toFixed(1)} MB · o texto vira legenda</span>
                <button onClick={() => setAnexo(null)} className="text-xs underline" style={{ color: "var(--shell-subtext)" }}>
                  remover
                </button>
              </div>
            )}
            <div className="flex items-end gap-2">
              {gravando ? (
                <button type="button" onClick={pararGravacao} title="Parar gravação" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border bg-red-50 hover:bg-red-100">
                  ⏹️
                </button>
              ) : (
                <button
                  type="button"
                  onClick={comecarGravacao}
                  disabled={!podeGravar || !!anexo}
                  title={podeGravar ? "Gravar áudio" : "Seu navegador não grava áudio"}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border disabled:opacity-40"
                  style={{ background: "var(--shell-card-bg)", borderColor: "var(--shell-card-border)" }}
                >
                  🎤
                </button>
              )}
              <input
                ref={arquivoRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  e.target.value = "";
                  if (f && f.size > 50 * 1024 * 1024) {
                    setErro("Arquivo maior que 50 MB.");
                    return;
                  }
                  descartarAudio();
                  setAnexo(f);
                }}
              />
              <button
                type="button"
                onClick={() => arquivoRef.current?.click()}
                disabled={gravando}
                title="Anexar foto, vídeo ou arquivo"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border disabled:opacity-40"
                style={{ background: "var(--shell-card-bg)", borderColor: "var(--shell-card-border)" }}
              >
                📎
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setEmojiAberto((v) => !v)}
                  title="Emoji"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border"
                  style={{ background: "var(--shell-card-bg)", borderColor: "var(--shell-card-border)" }}
                >
                  😂
                </button>
                {emojiAberto && <EmojiPicker onSelect={(e) => inserirNoTexto(e)} onClose={() => setEmojiAberto(false)} />}
              </div>
              <textarea
                ref={textareaRef}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    enviar();
                  }
                }}
                readOnly={enviando}
                rows={Math.min(5, Math.max(1, texto.split("\n").length))}
                placeholder={
                  gravando
                    ? "Gravando... (pare para conferir e enviar)"
                    : anexo
                      ? "Legenda (opcional)"
                      : "Mensagem para o grupo (Enter envia, Shift+Enter pula linha)"
                }
                className="flex-1 resize-none rounded-lg border px-3 py-2 text-sm"
                style={{ background: "var(--shell-bg)", color: "var(--shell-text)", borderColor: "var(--shell-card-border)" }}
              />
              <QuickReplies onInsert={inserirNoTexto} />
              <button
                onClick={enviar}
                disabled={enviando || gravando || (!texto.trim() && !anexo && !audioBlob)}
                title={enviando ? "Enviando..." : "Enviar"}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white disabled:opacity-50"
                style={{ background: "var(--via-teal, #1D9E75)" }}
              >
                {enviando ? <span className="text-xs">...</span> : <Send className="h-4 w-4" />}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-center text-xs" style={{ color: "var(--shell-subtext)" }}>
            {motivoSemEnvio || "Seu perfil só pode consultar os grupos."}
          </p>
        )}
      </div>

      <Modal
        open={!!editando}
        onClose={() => setEditando(null)}
        title="Editar mensagem"
        footer={
          <div className="flex justify-end gap-2">
            <button onClick={() => setEditando(null)} className="rounded-lg border px-4 py-2 text-sm" style={{ borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}>
              Cancelar
            </button>
            <button onClick={salvarEdicao} disabled={acaoMsg || !textoEdicao.trim()} className="rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" style={{ background: "var(--via-teal, #1D9E75)" }}>
              {acaoMsg ? "Salvando..." : "Salvar"}
            </button>
          </div>
        }
      >
        <textarea
          value={textoEdicao}
          onChange={(e) => setTextoEdicao(e.target.value)}
          rows={4}
          className="w-full rounded-lg border px-3 py-2 text-sm"
          style={{ background: "var(--shell-bg)", color: "var(--shell-text)", borderColor: "var(--shell-card-border)" }}
        />
        <p className="mt-2 text-xs" style={{ color: "var(--shell-subtext)" }}>A mensagem muda no WhatsApp de todo mundo do grupo e aparece como "editada".</p>
      </Modal>

      <Modal
        open={!!apagando}
        onClose={() => setApagando(null)}
        title="Apagar para todos?"
        footer={
          <div className="flex justify-end gap-2">
            <button onClick={() => setApagando(null)} className="rounded-lg border px-4 py-2 text-sm" style={{ borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}>
              Cancelar
            </button>
            <button onClick={confirmarApagar} disabled={acaoMsg} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {acaoMsg ? "Apagando..." : "Apagar para todos"}
            </button>
          </div>
        }
      >
        <p className="text-sm" style={{ color: "var(--shell-text)" }}>
          A mensagem some do WhatsApp de todo mundo do grupo e fica como &quot;Mensagem apagada&quot;. Não dá para desfazer.
        </p>
      </Modal>

      <Modal
        open={!!encaminhando}
        onClose={() => setEncaminhando(null)}
        title="Encaminhar para"
        description={encaminhando ? resumoMensagem(encaminhando) : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <button onClick={() => setEncaminhando(null)} className="rounded-lg border px-4 py-2 text-sm" style={{ borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}>
              {resultadoEncaminhar ? "Fechar" : "Cancelar"}
            </button>
            {!resultadoEncaminhar && (
              <button
                onClick={confirmarEncaminhar}
                disabled={acaoMsg || !destinos.length}
                className="rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                style={{ background: "var(--via-teal, #1D9E75)" }}
              >
                {acaoMsg ? "Encaminhando..." : `Encaminhar${destinos.length ? ` (${destinos.length})` : ""}`}
              </button>
            )}
          </div>
        }
      >
        {resultadoEncaminhar ? (
          <ul className="space-y-1 text-sm" style={{ color: "var(--shell-text)" }}>
            {resultadoEncaminhar.map((r) => (
              <li key={r.groupJid}>
                {r.ok ? "✅" : "❌"} {gruposDestino.find((g) => g.id === r.groupJid)?.nome ?? r.groupJid}
                {r.erro ? <span className="block text-xs text-red-600">{r.erro}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="space-y-1.5">
            <div className="mb-2 flex justify-end">
              <button
                onClick={() => {
                  const todos = gruposDestino.filter((g) => g.podeEnviar).map((g) => g.id);
                  setDestinos(destinos.length === todos.length ? [] : todos);
                }}
                className="text-xs underline"
                style={{ color: "var(--shell-subtext)" }}
              >
                Marcar/desmarcar todos
              </button>
            </div>
            {gruposDestino.map((g) => (
              <label
                key={g.id}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${g.podeEnviar ? "cursor-pointer" : "opacity-50"}`}
                style={{ borderColor: destinos.includes(g.id) ? "var(--via-teal, #1D9E75)" : "var(--shell-card-border)", color: "var(--shell-text)" }}
                title={g.podeEnviar ? "" : "Neste grupo só administradores mandam mensagem, e este número não é administrador"}
              >
                <input
                  type="checkbox"
                  disabled={!g.podeEnviar}
                  checked={destinos.includes(g.id)}
                  onChange={(e) => setDestinos((d) => (e.target.checked ? [...d, g.id] : d.filter((x) => x !== g.id)))}
                />
                <span className="truncate">{g.nome}</span>
                {g.id === groupJid && <span className="text-xs" style={{ color: "var(--shell-subtext)" }}>(este grupo)</span>}
              </label>
            ))}
            <p className="pt-1 text-xs" style={{ color: "var(--shell-subtext)" }}>
              Chega com o selo &quot;Encaminhada&quot;, igual ao WhatsApp.
            </p>
          </div>
        )}
      </Modal>
      <Modal
        open={!!vendoReacoes}
        onClose={() => setVendoReacoes(null)}
        title={`Reações (${vendoReacoes?.reacoes?.length ?? 0})`}
        description={vendoReacoes ? resumoMensagem(vendoReacoes) : undefined}
        footer={
          <div className="flex justify-end">
            <button onClick={() => setVendoReacoes(null)} className="rounded-lg border px-4 py-2 text-sm" style={{ borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}>
              Fechar
            </button>
          </div>
        }
      >
        {vendoReacoes && <ListaReacoes reacoes={vendoReacoes.reacoes ?? []} />}
      </Modal>
    </div>
  );
}

function ListaReacoes({ reacoes }: { reacoes: NonNullable<MensagemGrupo["reacoes"]> }) {
  const [filtro, setFiltro] = useState<string | null>(null);
  const contagem = new Map<string, number>();
  for (const r of reacoes) contagem.set(r.emoji, (contagem.get(r.emoji) ?? 0) + 1);
  const lista = reacoes
    .filter((r) => !filtro || r.emoji === filtro)
    .sort((a, b) => (a.familia?.familiaNumero ?? 1e9) - (b.familia?.familiaNumero ?? 1e9));
  const familias = new Set(reacoes.map((r) => r.familia?.familiaId).filter(Boolean)).size;
  return (
    <div>
      <p className="mb-2 text-xs" style={{ color: "var(--shell-subtext)" }}>
        {reacoes.length} {reacoes.length === 1 ? "pessoa reagiu" : "pessoas reagiram"} · {familias} {familias === 1 ? "família" : "famílias"} identificadas
      </p>
      <div className="mb-3 flex flex-wrap gap-1">
        <button
          onClick={() => setFiltro(null)}
          className="rounded-full border px-2.5 py-0.5 text-xs"
          style={{ borderColor: !filtro ? "var(--via-teal, #1D9E75)" : "var(--shell-card-border)", color: "var(--shell-text)" }}
        >
          Todas {reacoes.length}
        </button>
        {[...contagem.entries()].map(([emoji, n]) => (
          <button
            key={emoji}
            onClick={() => setFiltro(emoji)}
            className="rounded-full border px-2.5 py-0.5 text-xs"
            style={{ borderColor: filtro === emoji ? "var(--via-teal, #1D9E75)" : "var(--shell-card-border)", color: "var(--shell-text)" }}
          >
            {emoji} {n}
          </button>
        ))}
      </div>
      <ul className="max-h-[50vh] divide-y overflow-y-auto" style={{ borderColor: "var(--shell-card-border)" }}>
        {lista.map((r, i) => (
          <li key={i} className="flex items-center gap-3 py-2 text-sm" style={{ color: "var(--shell-text)" }}>
            <span className="text-lg">{r.emoji}</span>
            <div className="min-w-0">
              {r.eu ? (
                <span>Você (este número)</span>
              ) : r.familia ? (
                <Link href={`/pre-ocupacao/familias/${r.familia.familiaId}`} target="_blank" className="hover:underline">
                  <strong>Família {r.familia.familiaNumero}</strong> · {r.familia.nome}
                </Link>
              ) : (
                <span>{r.nome || "Não identificado"}</span>
              )}
              <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>
                {r.telefone ? maskPhone(r.telefone) : ""}
                {r.familia && r.nome ? `${r.telefone ? " · " : ""}no WhatsApp: ${r.nome}` : ""}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function resumoMensagem(m: MensagemGrupo) {
  const tipo: Record<string, string> = { image: "📷 Foto", video: "🎥 Vídeo", audio: "🎤 Áudio", document: "📄 Arquivo", sticker: "Figurinha" };
  const t = (m.text ?? "").replace(/\s+/g, " ").trim();
  const base = tipo[m.type] ? `${tipo[m.type]}${t ? `: ${t}` : ""}` : t;
  return base.length > 120 ? base.slice(0, 120) + "…" : base;
}

function Balao({
  m,
  mostrarNome,
  citada,
  onEditar,
  onApagar,
  onEncaminhar,
  onVerReacoes,
}: {
  onVerReacoes?: () => void;
  m: MensagemGrupo;
  mostrarNome: boolean;
  citada?: MensagemGrupo;
  onEditar?: () => void;
  onApagar?: () => void;
  onEncaminhar?: () => void;
}) {
  const nome = nomeRemetente(m);
  const cor = corDoNome(m.senderPhone ?? m.senderName ?? "x");
  const reacoes = Object.values(m.reactions ?? {});
  const agrupadas = new Map<string, string[]>();
  for (const r of reacoes) agrupadas.set(r.emoji, [...(agrupadas.get(r.emoji) ?? []), r.nome || "Alguém"]);

  return (
    <div className={`flex ${m.fromMe ? "justify-end" : "justify-start"} ${mostrarNome ? "mt-2" : "mt-0.5"} ${reacoes.length ? "mb-3" : ""}`}>
      <div className="group/balao relative max-w-[85%] sm:max-w-[70%]">
        {(onEditar || onApagar || onEncaminhar) && (
          <MenuMensagem lado={m.fromMe ? "esquerda" : "direita"} onEncaminhar={onEncaminhar} onEditar={onEditar} onApagar={onApagar} />
        )}
        <div
          className={`rounded-lg px-2.5 py-1.5 text-sm shadow-sm ${m.fromMe ? "bg-emerald-100 text-emerald-950" : ""}`}
          style={m.fromMe ? undefined : { background: "var(--shell-card-bg)", color: "var(--shell-text)" }}
        >
          {mostrarNome && !m.fromMe && (
            <div className="mb-0.5 text-xs font-semibold" style={{ color: cor }}>
              {m.familia ? (
                <Link href={`/pre-ocupacao/familias/${m.familia.familiaId}`} className="hover:underline" style={{ color: cor }}>
                  {nome}
                </Link>
              ) : (
                nome
              )}
              {m.familia && m.senderName ? <span className="ml-1 font-normal opacity-70">~ {m.senderName}</span> : null}
            </div>
          )}
          {mostrarNome && m.fromMe && <div className="mb-0.5 text-[11px] font-semibold text-emerald-800">{nome}</div>}
          {m.encaminhada && !m.deletedAt && <div className="mb-0.5 text-[11px] italic opacity-60">↪ Encaminhada</div>}

          {m.quotedMessageId && (
            <div className="mb-1 rounded border-l-4 px-2 py-1 text-xs" style={{ borderColor: "#1D9E75", background: "rgba(0,0,0,0.05)" }}>
              <div className="font-semibold opacity-80">{citada ? nomeRemetente(citada) : m.quotedSender ? maskPhone(m.quotedSender) : "Mensagem"}</div>
              <div className="line-clamp-2 opacity-80">{citada?.text ?? m.quotedText ?? ""}</div>
            </div>
          )}

          {m.deletedAt ? (
            <p className="italic opacity-60">Mensagem apagada</p>
          ) : (
            <Conteudo m={m} />
          )}

          <div className="mt-0.5 flex justify-end gap-1 text-[10px] opacity-60">
            {m.editedAt && !m.deletedAt && <span>editada</span>}
            <span>{hora(m.timestamp)}</span>
          </div>
        </div>

        {agrupadas.size > 0 && (
          <div className={`absolute -bottom-3 ${m.fromMe ? "right-2" : "left-2"} flex gap-1`}>
            <button
              type="button"
              onClick={onVerReacoes}
              title="Ver quem reagiu"
              className="flex items-center gap-1 rounded-full border px-1.5 text-xs shadow-sm hover:shadow"
              style={{ background: "var(--shell-card-bg)", borderColor: "var(--shell-card-border)" }}
            >
              {[...agrupadas.keys()].join("")}
              <span className="text-[10px]" style={{ color: "var(--shell-subtext)" }}>{reacoes.length}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Conteudo({ m }: { m: MensagemGrupo }) {
  const texto = m.text ? <p className="whitespace-pre-wrap break-words">{m.text}</p> : null;
  if ((m.type === "image" || m.type === "sticker") && m.mediaUrl) {
    return (
      <>
        <a href={m.mediaUrl} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={m.mediaUrl} alt="" className={`rounded ${m.type === "sticker" ? "max-w-[140px]" : "max-h-80 max-w-full"}`} />
        </a>
        {texto}
      </>
    );
  }
  if (m.type === "video" && m.mediaUrl) {
    return (
      <>
        <video src={m.mediaUrl} controls className="max-h-80 max-w-full rounded" />
        {texto}
      </>
    );
  }
  if (m.type === "audio") {
    return (
      <>
        {m.mediaUrl ? <audio src={m.mediaUrl} controls className="max-w-full" /> : <p className="italic opacity-60">[Áudio]</p>}
        {m.text && <p className="mt-1 text-xs italic opacity-80">“{m.text}”</p>}
      </>
    );
  }
  if (m.type === "document") {
    return m.mediaUrl ? (
      <a href={m.mediaUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded px-2 py-1.5 underline" style={{ background: "rgba(0,0,0,0.05)" }}>
        📄 {m.fileName || m.text || "Documento"}
      </a>
    ) : (
      <p className="italic opacity-60">📄 {m.fileName || m.text || "Documento"}</p>
    );
  }
  return texto ?? <p className="italic opacity-60">[mensagem]</p>;
}

/** Três pontinhos ao lado da mensagem: clica e escolhe a ação (fica aberto até escolher ou clicar fora). */
function MenuMensagem({
  lado,
  onEncaminhar,
  onEditar,
  onApagar,
}: {
  lado: "esquerda" | "direita";
  onEncaminhar?: () => void;
  onEditar?: () => void;
  onApagar?: () => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [paraCima, setParaCima] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", esc);
    };
  }, [aberto]);

  const opcoes = [
    onEncaminhar && { rotulo: "↪️  Encaminhar", acao: onEncaminhar, perigo: false },
    onEditar && { rotulo: "✏️  Editar", acao: onEditar, perigo: false },
    onApagar && { rotulo: "🗑️  Apagar para todos", acao: onApagar, perigo: true },
  ].filter(Boolean) as { rotulo: string; acao: () => void; perigo: boolean }[];

  return (
    <div
      ref={ref}
      className={`absolute top-0 z-20 ${lado === "esquerda" ? "right-full pr-1" : "left-full pl-1"} ${
        aberto ? "opacity-100" : "opacity-0 group-hover/balao:opacity-100"
      } transition-opacity`}
    >
      <button
        type="button"
        title="Opções da mensagem"
        onClick={(e) => {
          // Mede o espaço até o fim da área do chat (que rola), não da janela.
          const el = e.currentTarget as HTMLElement;
          const r = el.getBoundingClientRect();
          const fim = el.closest(".overflow-auto")?.getBoundingClientRect().bottom ?? window.innerHeight;
          setParaCima(fim - r.bottom < 140);
          setAberto((v) => !v);
        }}
        className="flex h-7 w-7 items-center justify-center rounded-full border text-base leading-none shadow-sm"
        style={{ background: "var(--shell-card-bg)", borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}
      >
        ⋮
      </button>
      {aberto && (
        <div
          className={`absolute ${paraCima ? "bottom-full mb-1" : "top-full mt-1"} ${lado === "esquerda" ? "right-0" : "left-0"} min-w-[180px] overflow-hidden rounded-lg border py-1 shadow-lg`}
          style={{ background: "var(--shell-card-bg)", borderColor: "var(--shell-card-border)" }}
        >
          {opcoes.map((o) => (
            <button
              key={o.rotulo}
              type="button"
              onClick={() => {
                setAberto(false);
                o.acao();
              }}
              className="block w-full whitespace-nowrap px-3 py-2 text-left text-sm hover:bg-black/5"
              style={{ color: o.perigo ? "#dc2626" : "var(--shell-text)" }}
            >
              {o.rotulo}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
