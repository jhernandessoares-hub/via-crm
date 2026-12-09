"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import AppShell from "@/components/AppShell";
import { Card, CardBody } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { apiFetch } from "@/lib/api";
import { maskPhone } from "@/lib/format";
import { useSP9Guard } from "../_lib/useSP9Guard";
import { TEAL } from "../_lib/assembleia";
import { usePodeLancar } from "../_lib/usePodeLancar";
import ChatGrupo from "./ChatGrupo";
import IncluirNoGrupoModal, { FamiliaParaIncluir } from "./IncluirNoGrupoModal";

type FamiliaResumo = {
  familiaId: string;
  numero: number;
  leadId: string;
  leadNumero: number | null;
  nome: string;
  telefone: string | null;
  unidade: string | null;
};

type Membro = {
  jid: string;
  telefone: string | null;
  nomeWhatsapp: string | null;
  admin: boolean;
  souEu: boolean;
  familia: (FamiliaResumo & { pessoa: string | null }) | null;
};

type Grupo = {
  id: string;
  nome: string;
  descricao: string | null;
  somenteAdminsFalam: boolean;
  souAdmin: boolean;
  totalMembros: number;
  familiasNoGrupo: number;
  naoIdentificados: number;
  membros: Membro[];
};

type Sessao = { id: string; nome: string; status: string; phoneNumber: string | null };

type Resposta = {
  sessoes: Sessao[];
  sessaoId: string | null;
  totalFamilias: number;
  grupos: Grupo[];
  familiasSemGrupo: (FamiliaResumo & { telefones: { telefone: string; pessoa: string }[] })[];
  familiasEmVariosGrupos: (FamiliaResumo & { grupos: string[] })[];
};

type Aba = "grupos" | "sem-grupo" | "varios";
type Filtro = "todos" | "familias" | "nao-identificados";

const fone = (t: string | null) => (t ? maskPhone(t) : "sem telefone");

export default function GruposWhatsappPage() {
  const guard = useSP9Guard();
  const [dados, setDados] = useState<Resposta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessaoId, setSessaoId] = useState<string>("");
  const [aba, setAba] = useState<Aba>("grupos");
  const [aberto, setAberto] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [painel, setPainel] = useState<"conversa" | "membros">("conversa");
  const podeLancar = usePodeLancar();
  const areaChatRef = useRef<HTMLDivElement>(null);
  const [incluindo, setIncluindo] = useState<FamiliaParaIncluir | null>(null);
  const [busca, setBusca] = useState("");

  useEffect(() => {
    if (guard !== true) return;
    load(sessaoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guard, sessaoId]);

  async function load(sid: string) {
    setLoading(true);
    setError(null);
    try {
      const qs = sid ? `?sessionId=${encodeURIComponent(sid)}` : "";
      setDados(await apiFetch(`/pre-ocupacao/grupos-whatsapp${qs}`));
    } catch (e: any) {
      setError(e?.message ?? "Erro ao carregar os grupos");
    } finally {
      setLoading(false);
    }
  }

  const familiasEmGrupo = dados ? dados.totalFamilias - dados.familiasSemGrupo.length : 0;
  const totalNaoIdentificados = dados?.grupos.reduce((s, g) => s + g.naoIdentificados, 0) ?? 0;
  const semAdmin = dados?.grupos.filter((g) => !g.souAdmin) ?? [];
  const conectadas = dados?.sessoes.filter((s) => s.status === "CONNECTED") ?? [];

  const termo = busca.trim().toLowerCase();
  const casaBusca = (...textos: (string | null | undefined | number)[]) =>
    !termo || textos.some((t) => t != null && String(t).toLowerCase().includes(termo));

  const grupoAberto = useMemo(() => dados?.grupos.find((g) => g.id === aberto) ?? null, [dados, aberto]);

  if (guard === null) return null;

  return (
    <AppShell title="Pré-Ocupação — Grupos de WhatsApp">
      <div className="w-full px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <div>
            <h1 className="text-2xl font-bold" style={{ color: "var(--shell-text)" }}>
              Grupos de WhatsApp
            </h1>
            <p className="text-sm mt-1" style={{ color: "var(--shell-subtext)" }}>
              Quem está em cada grupo, conferido com o cadastro das famílias, e a conversa de cada grupo.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dados && <StatusWhatsapp sessoes={dados.sessoes} sessaoId={dados.sessaoId} />}
            {conectadas.length > 1 && (
              <select
                value={sessaoId || dados?.sessaoId || ""}
                onChange={(e) => setSessaoId(e.target.value)}
                className="rounded-lg border px-3 py-2 text-sm"
                style={{ background: "var(--shell-card-bg)", color: "var(--shell-text)", borderColor: "var(--shell-card-border)" }}
              >
                {conectadas.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nome}
                    {s.phoneNumber ? ` (${maskPhone(s.phoneNumber)})` : ""}
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => load(sessaoId)}
              disabled={loading}
              className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50"
              style={{ background: TEAL }}
            >
              {loading ? "Lendo grupos..." : "Atualizar"}
            </button>
          </div>
        </div>

        {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

        {loading && !dados ? (
          <p className="text-sm" style={{ color: "var(--shell-subtext)" }}>Lendo os grupos no WhatsApp...</p>
        ) : !dados ? null : !dados.sessaoId ? (
          <Card>
            <CardBody>
              <p className="text-sm" style={{ color: "var(--shell-text)" }}>
                Nenhum WhatsApp Light conectado. Conecte o número que participa dos grupos em{" "}
                <Link href="/settings/whatsapp-light" className="underline">WhatsApp Light</Link> e volte aqui.
              </p>
            </CardBody>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
              <Resumo rotulo="Grupos" valor={dados.grupos.length} />
              <Resumo rotulo="Famílias em algum grupo" valor={`${familiasEmGrupo} de ${dados.totalFamilias}`} />
              <Resumo rotulo="Famílias fora dos grupos" valor={dados.familiasSemGrupo.length} alerta={dados.familiasSemGrupo.length > 0} onClick={() => setAba("sem-grupo")} />
              <Resumo rotulo="Famílias em mais de um grupo" valor={dados.familiasEmVariosGrupos.length} alerta={dados.familiasEmVariosGrupos.length > 0} onClick={() => setAba("varios")} />
              <Resumo rotulo="Membros não identificados" valor={totalNaoIdentificados} />
            </div>

            {semAdmin.length > 0 && (
              <div className="mb-6 rounded-lg border px-4 py-3 text-sm" style={{ borderColor: "#f59e0b", background: "rgba(245,158,11,0.08)", color: "var(--shell-text)" }}>
                Este número não é administrador de: <strong>{semAdmin.map((g) => g.nome).join(", ")}</strong>. Para
                consultar não faz diferença, mas para adicionar ou remover pessoas pelo CRM ele precisa ser administrador.
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 mb-4">
              {([
                ["grupos", `Grupos (${dados.grupos.length})`],
                ["sem-grupo", `Fora dos grupos (${dados.familiasSemGrupo.length})`],
                ["varios", `Em mais de um grupo (${dados.familiasEmVariosGrupos.length})`],
              ] as [Aba, string][]).map(([id, rotulo]) => (
                <button
                  key={id}
                  onClick={() => setAba(id)}
                  className="px-3 py-1.5 rounded-full text-sm border"
                  style={{
                    background: aba === id ? TEAL : "transparent",
                    color: aba === id ? "#fff" : "var(--shell-text)",
                    borderColor: aba === id ? TEAL : "var(--shell-card-border)",
                  }}
                >
                  {rotulo}
                </button>
              ))}
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar nome, telefone ou nº"
                className="ml-auto rounded-lg border px-3 py-1.5 text-sm w-full sm:w-64"
                style={{ background: "var(--shell-card-bg)", color: "var(--shell-text)", borderColor: "var(--shell-card-border)" }}
              />
            </div>

            {aba === "grupos" && (
              <div ref={areaChatRef} className="grid scroll-mt-4 gap-4 lg:grid-cols-[320px_1fr] lg:h-[calc(100vh-96px)] lg:min-h-[520px]">
                <div className="space-y-2 overflow-y-auto pr-1 max-h-[50vh] lg:max-h-none lg:h-full">
                  {dados.grupos.length === 0 && (
                    <p className="text-sm" style={{ color: "var(--shell-subtext)" }}>Este número não participa de nenhum grupo.</p>
                  )}
                  {dados.grupos.map((g) => (
                    <button
                      key={g.id}
                      onClick={() => {
                        setAberto(g.id);
                        // Leva a conversa para ocupar a tela; a lista rola por dentro.
                        areaChatRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                      className="w-full text-left rounded-lg border px-4 py-3 transition-colors"
                      style={{
                        background: aberto === g.id ? "var(--brand-accent-muted)" : "var(--shell-card-bg)",
                        borderColor: aberto === g.id ? TEAL : "var(--shell-card-border)",
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm" style={{ color: "var(--shell-text)" }}>{g.nome}</span>
                        {g.souAdmin ? <Badge variant="success">admin</Badge> : <Badge variant="warning">não é admin</Badge>}
                      </div>
                      <p className="text-xs mt-1" style={{ color: "var(--shell-subtext)" }}>
                        {g.totalMembros} membros · {g.familiasNoGrupo} famílias · {g.naoIdentificados} não identificados
                        {g.somenteAdminsFalam ? " · só admins falam" : ""}
                      </p>
                    </button>
                  ))}
                </div>

                <Card className="flex min-h-0 flex-col lg:h-full">
                  <CardBody className="flex min-h-0 flex-1 flex-col">
                    {!grupoAberto ? (
                      <p className="text-sm" style={{ color: "var(--shell-subtext)" }}>Escolha um grupo para abrir a conversa.</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                          <h2 className="text-lg font-bold" style={{ color: "var(--shell-text)" }}>{grupoAberto.nome}</h2>
                          <div className="flex gap-1">
                            {([
                              ["conversa", "Conversa"],
                              ["membros", `Membros (${grupoAberto.totalMembros})`],
                            ] as ["conversa" | "membros", string][]).map(([id, rotulo]) => (
                              <button
                                key={id}
                                onClick={() => setPainel(id)}
                                className="px-3 py-1 rounded-md text-xs border font-semibold"
                                style={{
                                  background: painel === id ? TEAL : "transparent",
                                  color: painel === id ? "#fff" : "var(--shell-text)",
                                  borderColor: painel === id ? TEAL : "var(--shell-card-border)",
                                }}
                              >
                                {rotulo}
                              </button>
                            ))}
                          </div>
                        </div>
                        {painel === "conversa" ? (
                          <ChatGrupo
                            key={grupoAberto.id}
                            groupJid={grupoAberto.id}
                            sessionId={dados.sessaoId}
                            podeEnviar={podeLancar && (!grupoAberto.somenteAdminsFalam || grupoAberto.souAdmin)}
                            motivoSemEnvio={
                              !podeLancar
                                ? "Seu perfil só pode consultar os grupos."
                                : "Neste grupo só administradores mandam mensagem, e este número não é administrador."
                            }
                            podeEncaminhar={podeLancar}
                            gruposDestino={dados.grupos.map((g) => ({ id: g.id, nome: g.nome, podeEnviar: !g.somenteAdminsFalam || g.souAdmin }))}
                          />
                        ) : (
                        <>
                        <div className="flex flex-wrap items-center justify-end gap-2 mb-3">
                          <div className="flex gap-1">
                            {([
                              ["todos", "Todos"],
                              ["familias", "Famílias"],
                              ["nao-identificados", "Não identificados"],
                            ] as [Filtro, string][]).map(([id, rotulo]) => (
                              <button
                                key={id}
                                onClick={() => setFiltro(id)}
                                className="px-2.5 py-1 rounded-md text-xs border"
                                style={{
                                  background: filtro === id ? TEAL : "transparent",
                                  color: filtro === id ? "#fff" : "var(--shell-text)",
                                  borderColor: filtro === id ? TEAL : "var(--shell-card-border)",
                                }}
                              >
                                {rotulo}
                              </button>
                            ))}
                          </div>
                        </div>
                        {grupoAberto.descricao && (
                          <p className="text-xs mb-3 whitespace-pre-line" style={{ color: "var(--shell-subtext)" }}>{grupoAberto.descricao}</p>
                        )}
                        <ul className="divide-y min-h-0 flex-1 overflow-y-auto" style={{ borderColor: "var(--shell-card-border)" }}>
                          {grupoAberto.membros
                            .filter((m) =>
                              filtro === "familias" ? !!m.familia : filtro === "nao-identificados" ? !m.familia && !m.souEu : true,
                            )
                            .filter((m) => casaBusca(m.telefone, m.nomeWhatsapp, m.familia?.nome, m.familia?.pessoa, m.familia?.numero))
                            .sort((a, b) => (a.familia?.numero ?? 1e9) - (b.familia?.numero ?? 1e9))
                            .map((m) => (
                              <li key={m.jid} className="py-2.5 flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  {m.familia ? (
                                    <Link href={`/pre-ocupacao/familias/${m.familia.familiaId}`} className="text-sm hover:underline" style={{ color: "var(--shell-text)" }}>
                                      <strong>Família {m.familia.numero}</strong> · {m.familia.nome}
                                    </Link>
                                  ) : (
                                    <span className="text-sm" style={{ color: "var(--shell-text)" }}>
                                      {m.souEu ? "Este número (CRM)" : m.nomeWhatsapp || "Não identificado"}
                                    </span>
                                  )}
                                  <p className="text-xs mt-0.5" style={{ color: "var(--shell-subtext)" }}>
                                    {fone(m.telefone)}
                                    {m.familia?.pessoa && m.familia.pessoa !== m.familia.nome ? ` · número de ${m.familia.pessoa}` : ""}
                                    {m.familia?.unidade ? ` · ${m.familia.unidade}` : ""}
                                  </p>
                                </div>
                                <div className="flex gap-1">
                                  {m.admin && <Badge variant="info">admin</Badge>}
                                  {!m.familia && !m.souEu && !m.admin && <Badge variant="neutral">fora do cadastro</Badge>}
                                </div>
                              </li>
                            ))}
                        </ul>
                        </>
                        )}
                      </>
                    )}
                  </CardBody>
                </Card>
              </div>
            )}

            {aba === "sem-grupo" && (
              <ListaFamilias
                vazio="Todas as famílias estão em algum grupo."
                explicacao="Famílias da Pré-Ocupação em que nenhum telefone do cadastro (titular ou participantes) aparece nos grupos."
                itens={dados.familiasSemGrupo.filter((f) => casaBusca(f.nome, f.telefone, f.numero))}
                onIncluir={podeLancar ? (f) => setIncluindo(f as FamiliaParaIncluir) : undefined}
              />
            )}

            {aba === "varios" && (
              <ListaFamilias
                vazio="Nenhuma família aparece em mais de um grupo."
                explicacao="Famílias com alguém em mais de um grupo (pode ser o titular num grupo e o cônjuge em outro)."
                itens={dados.familiasEmVariosGrupos.filter((f) => casaBusca(f.nome, f.telefone, f.numero, ...f.grupos))}
              />
            )}
          </>
        )}
      </div>
      <IncluirNoGrupoModal
        familia={incluindo}
        grupos={dados?.grupos.map((g) => ({ id: g.id, nome: g.nome, souAdmin: g.souAdmin })) ?? []}
        sessionId={dados?.sessaoId ?? null}
        onClose={() => setIncluindo(null)}
        onIncluido={() => load(sessaoId)}
      />
    </AppShell>
  );
}

function Resumo({ rotulo, valor, alerta, onClick }: { rotulo: string; valor: number | string; alerta?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className="rounded-lg border px-4 py-3 text-left disabled:cursor-default"
      style={{ background: "var(--shell-card-bg)", borderColor: alerta ? "#f59e0b" : "var(--shell-card-border)" }}
    >
      <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>{rotulo}</p>
      <p className="text-xl font-bold mt-1" style={{ color: "var(--shell-text)" }}>{valor}</p>
    </button>
  );
}

function StatusWhatsapp({ sessoes, sessaoId }: { sessoes: Sessao[]; sessaoId: string | null }) {
  const atual = sessoes.find((s) => s.id === sessaoId) ?? sessoes[0];
  if (!atual) return null;
  const conectado = atual.status === "CONNECTED";
  return (
    <Link
      href="/settings/whatsapp-light"
      title="Abrir a conexão do WhatsApp Light"
      className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
      style={{ background: "var(--shell-card-bg)", borderColor: conectado ? "#10b981" : "#ef4444", color: "var(--shell-text)" }}
    >
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: conectado ? "#10b981" : "#ef4444" }} />
      <span className="font-semibold">{atual.phoneNumber ? maskPhone(atual.phoneNumber) : atual.nome}</span>
      <span style={{ color: conectado ? "#059669" : "#dc2626" }}>{conectado ? "Conectado" : "Desconectado"}</span>
    </Link>
  );
}

function ListaFamilias({
  itens,
  vazio,
  explicacao,
  onIncluir,
}: {
  itens: (FamiliaResumo & { grupos?: string[]; telefones?: { telefone: string; pessoa: string }[] })[];
  vazio: string;
  explicacao: string;
  onIncluir?: (f: FamiliaResumo & { telefones?: { telefone: string; pessoa: string }[] }) => void;
}) {
  return (
    <Card>
      <CardBody>
        <p className="text-xs mb-3" style={{ color: "var(--shell-subtext)" }}>{explicacao}</p>
        {itens.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--shell-subtext)" }}>{vazio}</p>
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--shell-card-border)" }}>
            {itens.map((f) => (
              <li key={f.familiaId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                <Link href={`/pre-ocupacao/familias/${f.familiaId}`} className="text-sm hover:underline" style={{ color: "var(--shell-text)" }}>
                  <strong>Família {f.numero}</strong> · {f.nome}
                </Link>
                <p className="text-xs mt-0.5" style={{ color: "var(--shell-subtext)" }}>
                  {fone(f.telefone)}
                  {f.unidade ? ` · ${f.unidade}` : ""}
                  {f.grupos ? ` · ${f.grupos.join(", ")}` : ""}
                </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <a
                    href={`/pre-ocupacao/familias/${f.familiaId}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Abre a ficha da família em outra aba"
                    className="rounded-lg border px-3 py-1.5 text-xs font-semibold"
                    style={{ borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}
                  >
                    Ver família
                  </a>
                  <a
                    href={`/leads/${f.leadId}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Abre o lead em outra aba"
                    className="rounded-lg border px-3 py-1.5 text-xs font-semibold"
                    style={{ borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }}
                  >
                    Ver lead
                  </a>
                  {onIncluir && (
                    <button
                      onClick={() => onIncluir(f)}
                      className="rounded-lg border px-3 py-1.5 text-xs font-semibold"
                      style={{ borderColor: TEAL, color: TEAL }}
                    >
                      Incluir no grupo
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
