"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { maskPhone } from "@/lib/format";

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
  editedAt: string | null;
  deletedAt: string | null;
  sentByName: string | null;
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
}: {
  groupJid: string;
  sessionId: string | null;
  podeEnviar: boolean;
  motivoSemEnvio?: string | null;
}) {
  const [mensagens, setMensagens] = useState<MensagemGrupo[]>([]);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [temMaisAntigas, setTemMaisAntigas] = useState(false);
  const [carregandoAntigas, setCarregandoAntigas] = useState(false);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);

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

  async function enviar() {
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      await apiFetch("/pre-ocupacao/grupos-whatsapp/mensagens", {
        method: "POST",
        body: JSON.stringify({ groupJid, sessionId, texto: t }),
      });
      setTexto("");
      // Busca já a mensagem gravada, sem esperar o próximo ciclo.
      const desde = ultimaAlteracao.current ?? new Date(0).toISOString();
      const r: Resposta = await apiFetch(
        `/pre-ocupacao/grupos-whatsapp/mensagens?${qsBase()}&alteradasDesde=${encodeURIComponent(desde)}`,
      );
      rolarParaFim.current = true;
      juntar(r.mensagens);
      marcarAlteracao(r.ultimaAlteracao);
    } catch (e: any) {
      setErro(e?.message ?? "Erro ao enviar");
    } finally {
      setEnviando(false);
    }
  }

  const porId = new Map(mensagens.map((m) => [m.messageId, m]));

  return (
    <div className="flex flex-col rounded-lg border overflow-hidden" style={{ borderColor: "var(--shell-card-border)", height: "calc(100vh - 340px)", minHeight: 420 }}>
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
                  <Balao m={m} mostrarNome={!mesmoRemetente} citada={m.quotedMessageId ? porId.get(m.quotedMessageId) : undefined} />
                </div>
              );
            })}
          </>
        )}
      </div>

      {erro && <p className="px-3 py-1 text-xs text-red-600" style={{ background: "var(--shell-card-bg)" }}>{erro}</p>}

      <div className="border-t p-2 sm:p-3" style={{ borderColor: "var(--shell-card-border)", background: "var(--shell-card-bg)" }}>
        {podeEnviar ? (
          <div className="flex items-end gap-2">
            <textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  enviar();
                }
              }}
              rows={Math.min(5, Math.max(1, texto.split("\n").length))}
              placeholder="Mensagem para o grupo (Enter envia, Shift+Enter pula linha)"
              className="flex-1 resize-none rounded-lg border px-3 py-2 text-sm"
              style={{ background: "var(--shell-bg)", color: "var(--shell-text)", borderColor: "var(--shell-card-border)" }}
            />
            <button
              onClick={enviar}
              disabled={enviando || !texto.trim()}
              className="rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              style={{ background: "var(--via-teal, #1D9E75)" }}
            >
              {enviando ? "Enviando..." : "Enviar"}
            </button>
          </div>
        ) : (
          <p className="text-center text-xs" style={{ color: "var(--shell-subtext)" }}>
            {motivoSemEnvio || "Seu perfil só pode consultar os grupos."}
          </p>
        )}
      </div>
    </div>
  );
}

function Balao({ m, mostrarNome, citada }: { m: MensagemGrupo; mostrarNome: boolean; citada?: MensagemGrupo }) {
  const nome = nomeRemetente(m);
  const cor = corDoNome(m.senderPhone ?? m.senderName ?? "x");
  const reacoes = Object.values(m.reactions ?? {});
  const agrupadas = new Map<string, string[]>();
  for (const r of reacoes) agrupadas.set(r.emoji, [...(agrupadas.get(r.emoji) ?? []), r.nome || "Alguém"]);

  return (
    <div className={`flex ${m.fromMe ? "justify-end" : "justify-start"} ${mostrarNome ? "mt-2" : "mt-0.5"} ${reacoes.length ? "mb-3" : ""}`}>
      <div className="relative max-w-[85%] sm:max-w-[70%]">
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
            {[...agrupadas.entries()].map(([emoji, nomes]) => (
              <span
                key={emoji}
                title={nomes.join(", ")}
                className="rounded-full border px-1.5 text-xs shadow-sm"
                style={{ background: "var(--shell-card-bg)", borderColor: "var(--shell-card-border)" }}
              >
                {emoji}
                {nomes.length > 1 ? <span className="ml-0.5 text-[10px]" style={{ color: "var(--shell-subtext)" }}>{nomes.length}</span> : null}
              </span>
            ))}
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
