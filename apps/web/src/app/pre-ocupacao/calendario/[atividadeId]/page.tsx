"use client";

import { useEffect, useState, startTransition } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import AppShell from "@/components/AppShell";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { apiFetch } from "@/lib/api";
import { usePermissions } from "@/lib/permissions";
import { maskPhone } from "@/lib/format";
import { formatLeadNumber } from "@/lib/format-lead-number";
import { useSP9Guard } from "../../_lib/useSP9Guard";
import { usePodeLancar } from "../../_lib/usePodeLancar";
import { ColarLista } from "../../_lib/ColarLista";
import { FamiliaLista } from "../../_lib/casar-lista";
import { MinicursoCard } from "./MinicursoCard";
import { FileUploadButton } from "../../_lib/FileUploadButton";
import {
  CATEGORIA_LABEL,
  AVALIACAO_LABEL,
  AVALIACAO_OPTIONS,
  PARTICIPANTE_STATUS_LABEL,
  ANEXO_TIPO_LABEL,
  formatDateTime,
} from "../../_lib/constants";

type Anexo = { id: string; tipo: string; url: string; nome: string; legenda: string | null };

type Participante = {
  id: string;
  familiaId: string;
  status: string;
  preenchidoEm: string | null;
  avaliacao: string | null;
  marcadoFaltaPor: string | null;
  reposicaoEm: string | null;
  rsvpStatus: "AGUARDANDO" | "CONFIRMOU" | "RECUSOU";
  conviteEnviadoEm: string | null;
  ultimaTentativaEnvioEm: string | null;
  ultimoEnvioErro: string | null;
  linkAbertoEm: string | null;
  enviosCount: number;
  familia: {
    id: string;
    leadId: string;
    numero: number;
    lead: {
      id: string;
      nome: string;
      nomeCorreto: string | null;
      numero: number | null;
      telefone: string | null;
      reentradaCount: number | null;
    };
  };
  anexos: { id: string; url: string; nome: string }[];
};

type FiltroParticipante =
  | "ENVIADOS" | "ERRO" | "ABRIRAM" | "CONFIRMOU" | "RECUSOU" | "AGUARDANDO"
  | "PRESENTES" | "FALTAS" | "REPOSICAO" | "SEM_LANCAMENTO"
  | null;

const RSVP_LABEL: Record<string, string> = {
  AGUARDANDO: "Aguardando confirmação",
  CONFIRMOU: "Confirmou presença",
  RECUSOU: "Não vai comparecer",
};

type MensagemTemplate = { id: string; nome: string; corpo: string; imagemUrl: string | null };

type Agendamento = {
  id: string;
  mensagem: string;
  agendadoPara: string;
  status: "PENDENTE" | "ERRO";
  erro: string | null;
  familiaIds: string[] | null;
};

type Atividade = {
  id: string;
  categoria: string;
  dataAgendada: string;
  local: string | null;
  titulo: string | null;
  relatorio: string | null;
  anexos: Anexo[];
  participantes: Participante[];
};

export default function AtividadeDetalhePage() {
  const guard = useSP9Guard();
  const params = useParams();
  const atividadeId = params?.atividadeId as string;

  const [data, setData] = useState<Atividade | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [filtroParticipante, setFiltroParticipante] = useState<FiltroParticipante>(null);

  const [relatorio, setRelatorio] = useState("");
  const [savingRelatorio, setSavingRelatorio] = useState(false);

  const [anexoTipo, setAnexoTipo] = useState("FOTO");

  const [editOpen, setEditOpen] = useState(false);
  const [editData, setEditData] = useState("");
  const [editTitulo, setEditTitulo] = useState("");
  const [editLocal, setEditLocal] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const router = useRouter();
  const { can } = usePermissions();
  const podeLancar = usePodeLancar();

  const [fichaModal, setFichaModal] = useState<Participante | null>(null);
  const [presencaModal, setPresencaModal] = useState(false);
  const [reposicaoDe, setReposicaoDe] = useState<Participante | null>(null);
  const [addFamiliaModal, setAddFamiliaModal] = useState(false);
  const [conviteModal, setConviteModal] = useState<string[] | "todos" | null>(null);
  const [agendamentos, setAgendamentos] = useState<Agendamento[]>([]);
  const [templates, setTemplates] = useState<MensagemTemplate[]>([]);
  const [novoTemplateForm, setNovoTemplateForm] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [novoTemplateNomeForm, setNovoTemplateNomeForm] = useState("");
  const [novoTemplateCorpoForm, setNovoTemplateCorpoForm] = useState("");
  const [novoTemplateImagemFile, setNovoTemplateImagemFile] = useState<File | null>(null);
  const [novoTemplateImagemAtualUrl, setNovoTemplateImagemAtualUrl] = useState<string | null>(null);
  const [novoTemplateRemoverImagem, setNovoTemplateRemoverImagem] = useState(false);
  const [savingTemplateForm, setSavingTemplateForm] = useState(false);

  useEffect(() => {
    if (guard !== true || !atividadeId) return;
    load();
    loadAgendamentos();
    loadTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guard, atividadeId]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/pre-ocupacao/atividades/${atividadeId}`);
      setData(res);
      setRelatorio(res.relatorio ?? "");
    } catch (e: any) {
      setError(e?.message ?? "Erro ao carregar sessão");
    } finally {
      setLoading(false);
    }
  }

  async function loadAgendamentos() {
    try {
      const res = await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/agendamentos`);
      setAgendamentos(Array.isArray(res) ? res : []);
    } catch {
      setAgendamentos([]);
    }
  }

  async function handleCancelarAgendamento(id: string) {
    try {
      await apiFetch(`/pre-ocupacao/atividades/agendamentos/${id}/cancelar`, { method: "PATCH" });
      showToast("Agendamento cancelado.");
      await loadAgendamentos();
    } catch (e: any) {
      showToast(e?.message ?? "Erro ao cancelar agendamento");
    }
  }

  async function loadTemplates() {
    try {
      const res = await apiFetch("/pre-ocupacao/templates");
      setTemplates(Array.isArray(res) ? res : []);
    } catch {
      setTemplates([]);
    }
  }

  function resetTemplateForm() {
    setNovoTemplateForm(false);
    setEditingTemplateId(null);
    setNovoTemplateNomeForm("");
    setNovoTemplateCorpoForm("");
    setNovoTemplateImagemFile(null);
    setNovoTemplateImagemAtualUrl(null);
    setNovoTemplateRemoverImagem(false);
  }

  function handleEditarTemplateClick(t: MensagemTemplate) {
    setEditingTemplateId(t.id);
    setNovoTemplateNomeForm(t.nome);
    setNovoTemplateCorpoForm(t.corpo);
    setNovoTemplateImagemFile(null);
    setNovoTemplateImagemAtualUrl(t.imagemUrl);
    setNovoTemplateRemoverImagem(false);
    setNovoTemplateForm(true);
  }

  async function handleSalvarTemplate() {
    if (!novoTemplateNomeForm.trim() || !novoTemplateCorpoForm.trim()) return;
    setSavingTemplateForm(true);
    try {
      const fd = new FormData();
      fd.append("nome", novoTemplateNomeForm.trim());
      fd.append("corpo", novoTemplateCorpoForm.trim());
      if (novoTemplateImagemFile) fd.append("file", novoTemplateImagemFile);
      if (editingTemplateId && novoTemplateRemoverImagem) fd.append("removerImagem", "true");

      if (editingTemplateId) {
        await apiFetch(`/pre-ocupacao/templates/${editingTemplateId}`, { method: "PATCH", body: fd });
        showToast("Modelo atualizado.");
      } else {
        await apiFetch("/pre-ocupacao/templates", { method: "POST", body: fd });
        showToast("Modelo salvo.");
      }
      resetTemplateForm();
      await loadTemplates();
    } catch (e: any) {
      showToast(e?.message ?? "Erro ao salvar modelo");
    } finally {
      setSavingTemplateForm(false);
    }
  }

  async function handleExcluirTemplate(id: string) {
    try {
      await apiFetch(`/pre-ocupacao/templates/${id}`, { method: "DELETE" });
      showToast("Modelo excluído.");
      await loadTemplates();
    } catch (e: any) {
      showToast(e?.message ?? "Erro ao excluir modelo");
    }
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }

  function abrirEdicao() {
    if (!data) return;
    const d = new Date(data.dataAgendada);
    const pad = (n: number) => String(n).padStart(2, "0");
    setEditData(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
    setEditTitulo(data.titulo ?? "");
    setEditLocal(data.local ?? "");
    setEditOpen(true);
  }

  async function handleSalvarEdicao() {
    if (!editData) {
      showToast("Informe a data e hora.");
      return;
    }
    setSavingEdit(true);
    try {
      await apiFetch(`/pre-ocupacao/atividades/${atividadeId}`, {
        method: "PATCH",
        body: JSON.stringify({
          dataAgendada: new Date(editData).toISOString(),
          titulo: editTitulo.trim() || null,
          local: editLocal.trim() || null,
        }),
      });
      setEditOpen(false);
      showToast("Sessão atualizada.");
      await load();
    } catch (e: any) {
      showToast(e?.message ?? "Erro ao atualizar sessão");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleExcluirSessao() {
    if (!data) return;
    const total = data.participantes.length;
    if (!confirm(`Excluir esta sessão? Serão apagados ${total} participante(s), anexos, convites agendados e o compromisso da agenda. Não dá para desfazer.`)) return;
    try {
      await apiFetch(`/pre-ocupacao/atividades/${atividadeId}`, { method: "DELETE" });
      startTransition(() => router.replace("/pre-ocupacao/calendario"));
    } catch (e: any) {
      showToast(e?.message ?? "Erro ao excluir sessão");
    }
  }

  async function handleSaveRelatorio() {
    setSavingRelatorio(true);
    try {
      await apiFetch(`/pre-ocupacao/atividades/${atividadeId}`, {
        method: "PATCH",
        body: JSON.stringify({ relatorio: relatorio.trim() || null }),
      });
      showToast("Relatório salvo.");
      await load();
    } catch (e: any) {
      showToast(e?.message ?? "Erro ao salvar relatório");
    } finally {
      setSavingRelatorio(false);
    }
  }

  async function handleUploadEvidencia(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("tipo", anexoTipo);
    try {
      await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/anexos`, { method: "POST", body: fd });
      showToast("Evidência enviada com sucesso.");
      await load();
    } catch (e: any) {
      showToast(e?.message ?? "Erro ao enviar evidência");
    }
  }

  async function handleMarcarFalta(familiaId: string) {
    try {
      await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/participantes/${familiaId}/falta`, {
        method: "PATCH",
      });
      showToast("Falta registrada.");
      await load();
    } catch (e: any) {
      showToast(e?.message ?? "Erro ao registrar falta");
    }
  }

  async function handleDesfazerReposicao(p: Participante) {
    const nome = p.familia.lead.nomeCorreto ?? p.familia.lead.nome;
    if (!confirm(`Desfazer a reposição de ${nome}? A família volta a ficar com falta.`)) return;
    try {
      await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/participantes/${p.familiaId}/reposicao`, {
        method: "PATCH",
        body: JSON.stringify({ feita: false }),
      });
      showToast("Reposição desfeita.");
      await load();
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Erro ao desfazer reposição");
    }
  }

  function participanteBate(p: Participante, filtro: FiltroParticipante): boolean {
    if (!filtro) return true;
    if (filtro === "ENVIADOS") return !!p.conviteEnviadoEm;
    if (filtro === "ERRO") return !!p.ultimoEnvioErro;
    if (filtro === "ABRIRAM") return !!p.linkAbertoEm;
    if (filtro === "PRESENTES") return p.status === "CONCLUIDA";
    if (filtro === "FALTAS") return p.status === "FALTOU" && !p.reposicaoEm;
    if (filtro === "REPOSICAO") return p.status === "FALTOU" && !!p.reposicaoEm;
    if (filtro === "SEM_LANCAMENTO") return p.status !== "CONCLUIDA" && p.status !== "FALTOU";
    return p.rsvpStatus === filtro;
  }

  const participantes = data?.participantes ?? [];
  const resumoConvites = {
    total: participantes.length,
    enviados: participantes.filter((p) => p.conviteEnviadoEm).length,
    erro: participantes.filter((p) => p.ultimoEnvioErro).length,
    abriram: participantes.filter((p) => p.linkAbertoEm).length,
    confirmou: participantes.filter((p) => p.rsvpStatus === "CONFIRMOU").length,
    recusou: participantes.filter((p) => p.rsvpStatus === "RECUSOU").length,
    aguardando: participantes.filter((p) => p.rsvpStatus === "AGUARDANDO").length,
  };
  const jaComecou = !!data && new Date(data.dataAgendada) <= new Date();
  const contar = (f: FiltroParticipante) => participantes.filter((p) => participanteBate(p, f)).length;
  const participantesFiltrados = participantes.filter((p) => participanteBate(p, filtroParticipante));

  if (guard === null) return null;

  return (
    <AppShell title="Pré-Ocupação — Atividade">
      <div className="max-w-5xl mx-auto px-4 py-8">
        <Link href="/pre-ocupacao/calendario" className="text-sm mb-4 inline-block" style={{ color: "var(--shell-subtext)" }}>
          ← Voltar para Atividades e Presença
        </Link>

        {loading && <p style={{ color: "var(--shell-subtext)" }}>Carregando...</p>}
        {error && (
          <div className="mb-4 rounded-md px-4 py-3 text-sm" style={{ background: "#fef2f2", color: "#dc2626" }}>
            {error}
          </div>
        )}

        {data && (
          <>
            <Card className="mb-4">
              <CardBody>
                <div className="flex justify-end gap-2 mb-2">
                  {can("pre_ocupacao", "edit") && (
                  <button
                    onClick={abrirEdicao}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--shell-card-border)]"
                    style={{ color: "var(--shell-text)" }}
                  >
                    Editar atividade
                  </button>
                  )}
                  {can("pre_ocupacao", "delete") && (
                  <button
                    onClick={handleExcluirSessao}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium"
                    style={{ background: "#fef2f2", color: "#dc2626" }}
                  >
                    Excluir atividade
                  </button>
                  )}
                </div>
                <h1 className="text-xl font-bold" style={{ color: "var(--shell-text)" }}>
                  {CATEGORIA_LABEL[data.categoria] ?? data.categoria}
                  {data.titulo ? ` — ${data.titulo}` : ""}
                </h1>
                <p className="text-sm mt-1" style={{ color: "var(--shell-subtext)" }}>
                  {formatDateTime(data.dataAgendada)}
                  {data.local ? ` · ${data.local}` : ""}
                </p>
              </CardBody>
            </Card>

            {jaComecou && (
              <Card className="mb-4">
                <CardHeader className="flex items-center justify-between">
                  <CardTitle>Presença</CardTitle>
                  {podeLancar && (
                    <button
                      onClick={() => setPresencaModal(true)}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium"
                      style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
                    >
                      Lançar presença
                    </button>
                  )}
                </CardHeader>
                <CardBody>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(
                      [
                        { key: "PRESENTES", label: "Presentes", cor: "#16a34a" },
                        { key: "FALTAS", label: "Faltas sem reposição", cor: "#dc2626" },
                        { key: "REPOSICAO", label: "Fizeram reposição", cor: "#b45309" },
                        { key: "SEM_LANCAMENTO", label: "Sem lançamento", cor: "var(--shell-text)" },
                      ] as { key: FiltroParticipante; label: string; cor: string }[]
                    ).map((bloco) => (
                      <button
                        key={bloco.label}
                        onClick={() => setFiltroParticipante((prev) => (prev === bloco.key ? null : bloco.key))}
                        className="rounded-lg border px-3 py-2 text-left transition-colors hover:bg-[var(--shell-hover)]"
                        style={
                          filtroParticipante === bloco.key
                            ? { borderColor: "var(--via-teal, #1D9E75)", boxShadow: "inset 0 0 0 1px var(--via-teal, #1D9E75)" }
                            : { borderColor: "var(--shell-card-border)" }
                        }
                      >
                        <p className="text-xl font-bold" style={{ color: bloco.cor }}>{contar(bloco.key)}</p>
                        <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>{bloco.label}</p>
                      </button>
                    ))}
                  </div>
                </CardBody>
              </Card>
            )}

            <Card className="mb-4">
              <CardHeader className="flex items-center justify-between">
                <CardTitle>
                  Famílias convocadas ({participantesFiltrados.length}{filtroParticipante ? ` de ${resumoConvites.total}` : ""})
                </CardTitle>
                <div className="flex items-center gap-2">
                  {filtroParticipante && (
                    <button
                      onClick={() => setFiltroParticipante(null)}
                      className="text-xs font-medium"
                      style={{ color: "var(--via-teal, #1D9E75)" }}
                    >
                      Limpar filtro
                    </button>
                  )}
                  {podeLancar && (
                    <>
                      <button
                        onClick={() => setConviteModal("todos")}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--shell-card-border)]"
                        style={{ color: "var(--shell-text)" }}
                      >
                        Enviar convite a todos
                      </button>
                      <button
                        onClick={() => setAddFamiliaModal(true)}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium"
                        style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
                      >
                        + Adicionar família
                      </button>
                    </>
                  )}
                </div>
              </CardHeader>
              <CardBody className="space-y-2">
                {participantesFiltrados.length === 0 && (
                  <p className="text-sm" style={{ color: "var(--shell-subtext)" }}>Nenhuma família nesse filtro.</p>
                )}
                {participantesFiltrados.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg border px-3 py-2 space-y-2"
                    style={{ borderColor: "var(--shell-card-border)" }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium truncate" style={{ color: "var(--shell-text)" }}>
                          {p.familia.lead.nomeCorreto ?? p.familia.lead.nome}
                        </p>
                        <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>
                          Família #{String(p.familia.numero).padStart(4, "0")}
                          {p.familia.lead.numero != null && ` · Lead ${formatLeadNumber(p.familia.lead.numero, p.familia.lead.reentradaCount) ? `#${formatLeadNumber(p.familia.lead.numero, p.familia.lead.reentradaCount)}` : ""}`}
                          {p.familia.lead.telefone && ` · ${maskPhone(p.familia.lead.telefone)}`}
                        </p>
                        {p.status === "CONCLUIDA" && p.avaliacao && (
                          <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>
                            Nota: {AVALIACAO_LABEL[p.avaliacao] ?? p.avaliacao}
                          </p>
                        )}
                      </div>
                      {p.status === "CONCLUIDA" && p.anexos.length === 0 && podeLancar && (
                        <button
                          onClick={() => setFichaModal(p)}
                          className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--shell-card-border)] shrink-0"
                          style={{ color: "var(--shell-text)" }}
                        >
                          Anexar ficha
                        </button>
                      )}
                      {podeLancar && p.status !== "CONCLUIDA" && p.status !== "FALTOU" && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => setConviteModal([p.familiaId])}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--shell-card-border)]"
                            style={{ color: "var(--shell-text)" }}
                          >
                            Enviar convite
                          </button>
                          {podeLancar && jaComecou && (
                            <button
                              onClick={() => handleMarcarFalta(p.familiaId)}
                              className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--shell-card-border)]"
                              style={{ color: "var(--shell-text)" }}
                            >
                              Marcar falta
                            </button>
                          )}
                          <button
                            onClick={() => setFichaModal(p)}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium"
                            style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
                          >
                            Enviar ficha
                          </button>
                        </div>
                      )}
                      {p.status === "FALTOU" && podeLancar && (
                        <button
                          onClick={() => (p.reposicaoEm ? handleDesfazerReposicao(p) : setReposicaoDe(p))}
                          className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--shell-card-border)] shrink-0"
                          style={{ color: "var(--shell-text)" }}
                        >
                          {p.reposicaoEm ? "Desfazer reposição" : "Fez reposição"}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {p.ultimoEnvioErro ? (
                        <Badge variant="error">Erro no envio</Badge>
                      ) : p.conviteEnviadoEm ? (
                        <Badge variant="success">Convite enviado</Badge>
                      ) : (
                        <Badge variant="default">Convite não enviado</Badge>
                      )}
                      <Badge variant={p.linkAbertoEm ? "success" : "default"}>
                        {p.linkAbertoEm ? "Abriu o link" : "Não abriu o link"}
                      </Badge>
                      <Badge variant={p.rsvpStatus === "CONFIRMOU" ? "success" : p.rsvpStatus === "RECUSOU" ? "error" : "default"}>
                        {RSVP_LABEL[p.rsvpStatus] ?? p.rsvpStatus}
                      </Badge>
                      <Badge variant={p.status === "FALTOU" ? (p.reposicaoEm ? "warning" : "error") : p.status === "CONCLUIDA" ? "success" : "default"}>
                        {p.status === "FALTOU" && p.reposicaoEm
                          ? `Faltou, fez reposição em ${new Date(p.reposicaoEm).toLocaleDateString("pt-BR")}`
                          : PARTICIPANTE_STATUS_LABEL[p.status] ?? p.status}
                      </Badge>
                    </div>

                    {p.ultimoEnvioErro && (
                      <p className="text-xs" style={{ color: "#dc2626" }}>Erro: {p.ultimoEnvioErro}</p>
                    )}
                    {p.conviteEnviadoEm && !p.ultimoEnvioErro && (
                      <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>
                        Enviado {p.enviosCount}x · última vez em {new Date(p.conviteEnviadoEm).toLocaleString("pt-BR")}
                        {p.linkAbertoEm && ` · Abriu em ${new Date(p.linkAbertoEm).toLocaleString("pt-BR")}`}
                      </p>
                    )}
                  </div>
                ))}
              </CardBody>
            </Card>

            <Card className="mb-4">
              <CardHeader className="flex items-center justify-between">
                <CardTitle>Modelos de mensagem ({templates.length})</CardTitle>
                <button
                  onClick={() => (novoTemplateForm ? resetTemplateForm() : setNovoTemplateForm(true))}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium"
                  style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
                >
                  + Novo modelo
                </button>
              </CardHeader>
              <CardBody className="space-y-2">
                {novoTemplateForm && (
                  <div className="rounded-lg border p-3 space-y-2" style={{ borderColor: "var(--shell-card-border)" }}>
                    <p className="text-xs font-medium" style={{ color: "var(--shell-subtext)" }}>
                      {editingTemplateId ? "Editando modelo" : "Novo modelo"}
                    </p>
                    <input
                      type="text"
                      value={novoTemplateNomeForm}
                      onChange={(e) => setNovoTemplateNomeForm(e.target.value)}
                      placeholder="Nome do modelo (ex: Lembrete 1 dia antes)"
                      className="w-full h-9 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
                    />
                    <textarea
                      value={novoTemplateCorpoForm}
                      onChange={(e) => setNovoTemplateCorpoForm(e.target.value)}
                      rows={3}
                      placeholder="Mensagem (use {{nome}} pra personalizar)"
                      className="w-full rounded-lg border px-3 py-2 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)] resize-none"
                    />
                    <div>
                      <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>
                        Imagem (opcional)
                      </label>
                      {novoTemplateImagemAtualUrl && !novoTemplateRemoverImagem && !novoTemplateImagemFile && (
                        <div className="mb-2 flex items-center gap-2">
                          <img src={novoTemplateImagemAtualUrl} alt="" className="h-16 w-16 object-cover rounded-lg border" style={{ borderColor: "var(--shell-card-border)" }} />
                          <button
                            type="button"
                            onClick={() => setNovoTemplateRemoverImagem(true)}
                            className="text-xs"
                            style={{ color: "#dc2626" }}
                          >
                            Remover imagem
                          </button>
                        </div>
                      )}
                      {novoTemplateImagemFile && (
                        <p className="text-xs mb-1" style={{ color: "var(--shell-subtext)" }}>
                          Nova imagem selecionada: {novoTemplateImagemFile.name}
                        </p>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          setNovoTemplateImagemFile(e.target.files?.[0] ?? null);
                          setNovoTemplateRemoverImagem(false);
                        }}
                        className="w-full text-sm"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={resetTemplateForm}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--shell-card-border)]"
                        style={{ color: "var(--shell-text)" }}
                      >
                        Cancelar
                      </button>
                      <button
                        onClick={handleSalvarTemplate}
                        disabled={savingTemplateForm || !novoTemplateNomeForm.trim() || !novoTemplateCorpoForm.trim()}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-50"
                        style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
                      >
                        {savingTemplateForm ? "Salvando..." : editingTemplateId ? "Salvar alterações" : "Salvar modelo"}
                      </button>
                    </div>
                  </div>
                )}
                {templates.length === 0 && !novoTemplateForm && (
                  <p className="text-sm" style={{ color: "var(--shell-subtext)" }}>
                    Nenhum modelo salvo ainda — crie um pra reusar em convites e lembretes futuros.
                  </p>
                )}
                {templates.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-start justify-between gap-3 rounded-lg border px-3 py-2"
                    style={{ borderColor: "var(--shell-card-border)" }}
                  >
                    <div className="min-w-0 flex items-start gap-2">
                      {t.imagemUrl && (
                        <img src={t.imagemUrl} alt="" className="h-10 w-10 object-cover rounded-md shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium" style={{ color: "var(--shell-text)" }}>{t.nome}</p>
                        <p className="text-xs truncate" style={{ color: "var(--shell-subtext)" }}>{t.corpo}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        onClick={() => handleEditarTemplateClick(t)}
                        className="text-xs font-medium"
                        style={{ color: "var(--via-teal, #1D9E75)" }}
                      >
                        Editar
                      </button>
                      <button
                        onClick={() => handleExcluirTemplate(t.id)}
                        className="text-xs"
                        style={{ color: "#dc2626" }}
                      >
                        Excluir
                      </button>
                    </div>
                  </div>
                ))}
              </CardBody>
            </Card>

            <Card className="mb-4">
              <CardHeader>
                <CardTitle>Resumo de Convites</CardTitle>
              </CardHeader>
              <CardBody>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { key: null, label: "Total", valor: resumoConvites.total, cor: "var(--shell-text)" },
                      { key: "ENVIADOS", label: "Convites enviados", valor: resumoConvites.enviados, cor: "#16a34a" },
                      { key: "ERRO", label: "Erro no envio", valor: resumoConvites.erro, cor: "#dc2626" },
                      { key: "ABRIRAM", label: "Abriram o link", valor: resumoConvites.abriram, cor: "var(--via-teal, #1D9E75)" },
                      { key: "CONFIRMOU", label: "Confirmaram presença", valor: resumoConvites.confirmou, cor: "#16a34a" },
                      { key: "RECUSOU", label: "Não vão comparecer", valor: resumoConvites.recusou, cor: "#dc2626" },
                      { key: "AGUARDANDO", label: "Aguardando resposta", valor: resumoConvites.aguardando, cor: "#b45309" },
                    ] as { key: FiltroParticipante; label: string; valor: number; cor: string }[]
                  ).map((bloco) => (
                    <button
                      key={bloco.label}
                      onClick={() => setFiltroParticipante((prev) => (prev === bloco.key ? null : bloco.key))}
                      className="rounded-lg border px-3 py-2 text-left transition-colors hover:bg-[var(--shell-hover)]"
                      style={
                        filtroParticipante === bloco.key
                          ? { borderColor: "var(--via-teal, #1D9E75)", boxShadow: "inset 0 0 0 1px var(--via-teal, #1D9E75)" }
                          : { borderColor: "var(--shell-card-border)" }
                      }
                    >
                      <p className="text-xl font-bold" style={{ color: bloco.cor }}>{bloco.valor}</p>
                      <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>{bloco.label}</p>
                    </button>
                  ))}
                </div>
              </CardBody>
            </Card>

            {agendamentos.length > 0 && (
              <Card className="mb-4">
                <CardHeader>
                  <CardTitle>Envios agendados ({agendamentos.length})</CardTitle>
                </CardHeader>
                <CardBody className="space-y-2">
                  {agendamentos.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2"
                      style={{ borderColor: "var(--shell-card-border)" }}
                    >
                      <div className="min-w-0">
                        <p className="text-sm truncate" style={{ color: "var(--shell-text)" }}>{a.mensagem}</p>
                        <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>
                          {a.familiaIds ? `${a.familiaIds.length} família(s)` : "Todas as famílias"} · Para{" "}
                          {new Date(a.agendadoPara).toLocaleString("pt-BR")}
                          {a.status === "ERRO" && a.erro ? ` · Erro: ${a.erro}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant={a.status === "ERRO" ? "error" : "warning"}>
                          {a.status === "ERRO" ? "Erro no envio" : "Pendente"}
                        </Badge>
                        <button
                          onClick={() => handleCancelarAgendamento(a.id)}
                          className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--shell-card-border)]"
                          style={{ color: "var(--shell-text)" }}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ))}
                </CardBody>
              </Card>
            )}

            <Card className="mb-4">
              <CardHeader>
                <CardTitle>Evidências gerais</CardTitle>
              </CardHeader>
              <CardBody className="space-y-3">
                <div className="flex items-center gap-2">
                  <select
                    value={anexoTipo}
                    onChange={(e) => setAnexoTipo(e.target.value)}
                    className="h-9 rounded-lg border px-2 text-xs bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
                  >
                    {Object.entries(ANEXO_TIPO_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                  <FileUploadButton label="Enviar evidência" onSelect={handleUploadEvidencia} />
                </div>
                {data.anexos.length === 0 ? (
                  <p className="text-sm" style={{ color: "var(--shell-subtext)" }}>Nenhuma evidência enviada ainda.</p>
                ) : (
                  <ul className="space-y-1">
                    {data.anexos.map((a) => (
                      <li key={a.id} className="text-sm flex items-center gap-2">
                        <Badge variant="default">{ANEXO_TIPO_LABEL[a.tipo] ?? a.tipo}</Badge>
                        <a href={a.url} target="_blank" rel="noreferrer" className="underline" style={{ color: "var(--via-teal, #1D9E75)" }}>
                          {a.nome}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>

            <MinicursoCard
              atividadeId={atividadeId}
              tituloSugerido={data.titulo || CATEGORIA_LABEL[data.categoria] || ""}
              podeEditar={podeLancar}
              onMudou={load}
            />

            <Card>
              <CardHeader>
                <CardTitle>Relatório da sessão</CardTitle>
              </CardHeader>
              <CardBody className="space-y-2">
                <textarea
                  value={relatorio}
                  onChange={(e) => setRelatorio(e.target.value)}
                  rows={4}
                  placeholder="Anotações gerais sobre a sessão..."
                  className="w-full rounded-lg border px-3 py-2 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
                />
                <div className="flex justify-end">
                  <button
                    onClick={handleSaveRelatorio}
                    disabled={savingRelatorio}
                    className="px-4 py-2 rounded-lg text-sm font-medium"
                    style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
                  >
                    {savingRelatorio ? "Salvando..." : "Salvar relatório"}
                  </button>
                </div>
              </CardBody>
            </Card>
          </>
        )}
      </div>

      {fichaModal && (
        <FichaModal
          participante={fichaModal}
          onClose={() => setFichaModal(null)}
          onSaved={async () => {
            setFichaModal(null);
            showToast("Ficha registrada com sucesso.");
            await load();
          }}
          atividadeId={atividadeId}
        />
      )}

      {reposicaoDe && data && (
        <ReposicaoModal
          atividadeId={atividadeId}
          participante={reposicaoDe}
          dataAtividade={data.dataAgendada}
          onClose={() => setReposicaoDe(null)}
          onSaved={async () => {
            setReposicaoDe(null);
            showToast("Reposição registrada.");
            await load();
          }}
        />
      )}

      {presencaModal && data && (
        <PresencaModal
          atividadeId={atividadeId}
          participantes={data.participantes}
          onClose={() => setPresencaModal(false)}
          onSaved={async (mensagem) => {
            setPresencaModal(false);
            showToast(mensagem);
            await load();
          }}
        />
      )}

      {addFamiliaModal && data && (
        <AddFamiliaModal
          atividadeId={atividadeId}
          jaParticipantes={new Set(data.participantes.map((p) => p.familiaId))}
          onClose={() => setAddFamiliaModal(false)}
          onSaved={async (qtd) => {
            setAddFamiliaModal(false);
            showToast(`${qtd} família(s) adicionada(s) à sessão.`);
            await load();
          }}
        />
      )}

      {conviteModal && data && (
        <ConviteModal
          atividadeId={atividadeId}
          atividade={data}
          familiaIds={conviteModal === "todos" ? undefined : conviteModal}
          templates={templates}
          onTemplateSaved={loadTemplates}
          onClose={() => setConviteModal(null)}
          onSaved={async (mensagem) => {
            setConviteModal(null);
            showToast(mensagem);
            await loadAgendamentos();
            await load();
          }}
        />
      )}

      {toast && (
        <div
          className="fixed bottom-6 right-6 z-50 rounded-lg px-4 py-3 text-sm font-medium shadow-lg"
          style={{ background: "#16a34a", color: "#fff" }}
        >
          {toast}
        </div>
      )}
      {editOpen && (
        <Modal
          open
          onClose={() => setEditOpen(false)}
          title="Editar sessão"
          footer={
            <>
              <button
                onClick={() => setEditOpen(false)}
                disabled={savingEdit}
                className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--shell-card-border)]"
                style={{ color: "var(--shell-text)" }}
              >
                Cancelar
              </button>
              <button
                onClick={handleSalvarEdicao}
                disabled={savingEdit}
                className="px-4 py-2 rounded-lg text-sm font-medium"
                style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
              >
                {savingEdit ? "Salvando..." : "Salvar"}
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>Data e hora *</label>
              <input
                type="datetime-local"
                value={editData}
                onChange={(e) => setEditData(e.target.value)}
                className="w-full h-10 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>Título</label>
              <input
                type="text"
                value={editTitulo}
                onChange={(e) => setEditTitulo(e.target.value)}
                className="w-full h-10 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>Local</label>
              <input
                type="text"
                value={editLocal}
                onChange={(e) => setEditLocal(e.target.value)}
                className="w-full h-10 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
              />
            </div>
          </div>
        </Modal>
      )}
    </AppShell>
  );
}

/** Dia local em YYYY-MM-DD (para <input type="date">). */
function diaLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Registra o dia em que a família que faltou fez a reposição. */
function ReposicaoModal({
  atividadeId,
  participante,
  dataAtividade,
  onClose,
  onSaved,
}: {
  atividadeId: string;
  participante: Participante;
  dataAtividade: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [dia, setDia] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/participantes/${participante.familiaId}/reposicao`, {
        method: "PATCH",
        body: JSON.stringify({ feita: true, dia }),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao registrar reposição");
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Fez reposição"
      description={`${participante.familia.lead.nomeCorreto ?? participante.familia.lead.nome}: a falta continua no histórico, mas deixa de ser pendência.`}
      footer={
        <>
          <button
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--shell-card-border)]"
            style={{ color: "var(--shell-text)" }}
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving || !dia}
            className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
            style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
          >
            {saving ? "Salvando..." : "Salvar"}
          </button>
        </>
      }
    >
      <label className="block text-xs font-medium" style={{ color: "var(--shell-subtext)" }}>
        Em que dia a reposição aconteceu? *
        <input
          type="date"
          value={dia}
          min={diaLocal(new Date(dataAtividade))}
          max={diaLocal(new Date())}
          onChange={(e) => setDia(e.target.value)}
          className="mt-1 w-full h-10 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
        />
      </label>
      {error && <p className="mt-3 text-sm" style={{ color: "#dc2626" }}>{error}</p>}
    </Modal>
  );
}

type Marcacao = "PRESENTE" | "FALTOU";

/** Lança a lista de presença da atividade de uma vez (colada ou marcada na mão): marca quem veio e joga o resto como falta. */
function PresencaModal({
  atividadeId,
  participantes,
  onClose,
  onSaved,
}: {
  atividadeId: string;
  participantes: Participante[];
  onClose: () => void;
  onSaved: (mensagem: string) => void;
}) {
  const original = (p: Participante): Marcacao | null =>
    p.status === "CONCLUIDA" ? "PRESENTE" : p.status === "FALTOU" ? "FALTOU" : null;

  const [marcas, setMarcas] = useState<Record<string, Marcacao | null>>(() =>
    Object.fromEntries(participantes.map((p) => [p.familiaId, original(p)]))
  );
  const [busca, setBusca] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [colar, setColar] = useState(false);
  const [familias, setFamilias] = useState<FamiliaLista[] | null>(null);
  // Estava na lista colada, mas não foi convocada para esta atividade
  const [foraDaAtividade, setForaDaAtividade] = useState<FamiliaLista[]>([]);

  async function abrirColar() {
    setColar(true);
    if (familias) return;
    try {
      setFamilias(await apiFetch("/pre-ocupacao/atividades/familias-para-lista"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao carregar as famílias");
    }
  }

  function aplicarLista(ids: string[]) {
    const convocadas = new Set(participantes.map((p) => p.familiaId));
    setMarcas((prev) => {
      const next = { ...prev };
      for (const id of ids) if (convocadas.has(id)) next[id] = "PRESENTE";
      return next;
    });
    setForaDaAtividade((familias ?? []).filter((f) => ids.includes(f.familiaId) && !convocadas.has(f.familiaId)));
    setColar(false);
  }

  const nomeDe = (p: Participante) => p.familia.lead.nomeCorreto ?? p.familia.lead.nome;
  const temFicha = (p: Participante) => p.anexos.length > 0;
  const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  const termo = semAcento(busca.trim());
  const lista = [...participantes]
    .sort((a, b) => nomeDe(a).localeCompare(nomeDe(b), "pt-BR"))
    .filter((p) => !termo || semAcento(nomeDe(p)).includes(termo) || String(p.familia.numero).includes(termo));

  const total = (m: Marcacao | null) => participantes.filter((p) => marcas[p.familiaId] === m).length;
  const alteradas = participantes.filter((p) => marcas[p.familiaId] && marcas[p.familiaId] !== original(p));

  function marcar(familiaId: string, m: Marcacao) {
    setMarcas((prev) => ({ ...prev, [familiaId]: m }));
  }

  function marcarRestantesComoFalta() {
    setMarcas((prev) =>
      Object.fromEntries(participantes.map((p) => [p.familiaId, prev[p.familiaId] ?? ("FALTOU" as Marcacao)]))
    );
  }

  async function handleSubmit() {
    setSaving(true);
    setError(null);
    try {
      const r = await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/presenca`, {
        method: "PUT",
        body: JSON.stringify({
          itens: alteradas.map((p) => ({ familiaId: p.familiaId, situacao: marcas[p.familiaId] })),
        }),
      });
      onSaved(`Presença salva: ${r.presentes} presente(s) e ${r.faltas} falta(s).`);
    } catch (e: any) {
      setError(e?.message ?? "Erro ao salvar a presença");
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Lançar presença"
      description="Cole a lista de presença ou marque na mão quem veio. Depois, use o botão para marcar o restante como falta."
      size="lg"
      footer={
        <>
          <button
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--shell-card-border)]"
            style={{ color: "var(--shell-text)" }}
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving || alteradas.length === 0}
            className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
            style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
          >
            {saving ? "Salvando..." : `Salvar (${alteradas.length} alteração(ões))`}
          </button>
        </>
      }
    >
      <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
        {!colar && (
          <button
            onClick={abrirColar}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--shell-card-border)]"
            style={{ color: "var(--shell-text)" }}
          >
            Colar lista de presença
          </button>
        )}
        {colar && !familias && !error && (
          <p className="text-sm" style={{ color: "var(--shell-subtext)" }}>Carregando famílias...</p>
        )}
        {colar && familias && (
          <ColarLista
            familias={familias}
            rotuloAplicar={(n) => `Marcar ${n} famílias como presentes`}
            onAplicar={aplicarLista}
          />
        )}
        {foraDaAtividade.length > 0 && (
          <div className="rounded-lg px-3 py-2 text-xs" style={{ background: "#fffbeb", color: "#92400e" }}>
            <p className="font-semibold">
              {foraDaAtividade.length} família(s) da lista não foram convocadas para esta atividade e não foram marcadas.
              Para incluir, feche e use “+ Adicionar família”:
            </p>
            {foraDaAtividade.map((f) => (
              <p key={f.familiaId}>{String(f.numero).padStart(4, "0")} {f.nome}</p>
            ))}
          </div>
        )}
        <input
          type="text"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome ou número da família..."
          className="w-full h-10 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)] outline-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>
            {total("PRESENTE")} presentes · {total("FALTOU")} faltas · {total(null)} sem lançamento
          </p>
          <button
            onClick={marcarRestantesComoFalta}
            disabled={total(null) === 0}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--shell-card-border)] disabled:opacity-50"
            style={{ color: "var(--shell-text)" }}
          >
            Marcar os {total(null)} restantes como falta
          </button>
        </div>
        <div className="max-h-96 overflow-y-auto rounded-lg border divide-y" style={{ borderColor: "var(--shell-card-border)" }}>
          {lista.length === 0 && (
            <p className="text-sm px-3 py-4" style={{ color: "var(--shell-subtext)" }}>Nenhuma família encontrada.</p>
          )}
          {lista.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-3 px-3 py-2"
              style={{ borderColor: "var(--shell-card-border)" }}
            >
              <p className="text-sm min-w-0 truncate" style={{ color: "var(--shell-text)" }}>
                <b>{String(p.familia.numero).padStart(4, "0")}</b> {nomeDe(p)}
              </p>
              <div className="flex gap-1 shrink-0">
                {(["PRESENTE", "FALTOU"] as const).map((m) => {
                  const ativo = marcas[p.familiaId] === m;
                  const cor = m === "PRESENTE" ? "#16a34a" : "#dc2626";
                  return (
                    <button
                      key={m}
                      onClick={() => marcar(p.familiaId, m)}
                      disabled={m === "FALTOU" && temFicha(p)}
                      title={m === "FALTOU" && temFicha(p) ? "Já tem ficha anexada" : undefined}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium border disabled:opacity-40"
                      style={
                        ativo
                          ? { background: cor, borderColor: cor, color: "#fff" }
                          : { borderColor: "var(--shell-card-border)", color: "var(--shell-text)" }
                      }
                    >
                      {m === "PRESENTE" ? "Presente" : "Faltou"}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {error && <p className="text-sm" style={{ color: "#dc2626" }}>{error}</p>}
      </div>
    </Modal>
  );
}

function FichaModal({
  participante,
  atividadeId,
  onClose,
  onSaved,
}: {
  participante: Participante;
  atividadeId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [avaliacao, setAvaliacao] = useState("");
  const [transcricaoFicha, setTranscricaoFicha] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!file) {
      setError("Selecione o arquivo da ficha.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (avaliacao) fd.append("avaliacao", avaliacao);
      if (transcricaoFicha.trim()) fd.append("transcricaoFicha", transcricaoFicha.trim());
      await apiFetch(
        `/pre-ocupacao/atividades/${atividadeId}/participantes/${participante.familiaId}/ficha`,
        { method: "POST", body: fd }
      );
      onSaved();
    } catch (e: any) {
      setError(e?.message ?? "Erro ao enviar ficha");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Ficha de ${participante.familia.lead.nomeCorreto ?? participante.familia.lead.nome}`}
      description="Envie o documento da ficha individual de pontuação preenchida na sessão."
      footer={
        <>
          <button
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--shell-card-border)]"
            style={{ color: "var(--shell-text)" }}
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={loading}
            className="px-4 py-2 rounded-lg text-sm font-medium"
            style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
          >
            {loading ? "Enviando..." : "Salvar ficha"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>Arquivo da ficha *</label>
          <input
            type="file"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="w-full text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>Avaliação (opcional)</label>
          <select
            value={avaliacao}
            onChange={(e) => setAvaliacao(e.target.value)}
            className="w-full h-10 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
          >
            <option value="">Não informar</option>
            {AVALIACAO_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>Transcrição (opcional)</label>
          <textarea
            value={transcricaoFicha}
            onChange={(e) => setTranscricaoFicha(e.target.value)}
            rows={3}
            className="w-full rounded-lg border px-3 py-2 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
          />
        </div>
        {error && <p className="text-sm" style={{ color: "#dc2626" }}>{error}</p>}
      </div>
    </Modal>
  );
}

type FamiliaOption = { id: string; numero: number; nome: string };

function AddFamiliaModal({
  atividadeId,
  jaParticipantes,
  onClose,
  onSaved,
}: {
  atividadeId: string;
  jaParticipantes: Set<string>;
  onClose: () => void;
  onSaved: (qtd: number) => void;
}) {
  const [familias, setFamilias] = useState<FamiliaOption[]>([]);
  const [loadingFamilias, setLoadingFamilias] = useState(true);
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busca, setBusca] = useState("");

  const familiasFiltradas = familias.filter((f) => {
    if (!busca.trim()) return true;
    const termo = busca.trim().toLowerCase();
    return f.nome.toLowerCase().includes(termo) || String(f.numero).includes(termo);
  });

  useEffect(() => {
    apiFetch("/pre-ocupacao/familias")
      .then((res) => {
        const opts: FamiliaOption[] = (res.items ?? [])
          .filter((f: any) => !jaParticipantes.has(f.id))
          .map((f: any) => ({ id: f.id, numero: f.numero, nome: f.nome }));
        setFamilias(opts);
      })
      .catch(() => setFamilias([]))
      .finally(() => setLoadingFamilias(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggle(id: string) {
    setSelecionadas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSubmit() {
    if (selecionadas.size === 0) {
      setError("Selecione ao menos uma família.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/participantes`, {
        method: "POST",
        body: JSON.stringify({ familiaIds: [...selecionadas] }),
      });
      onSaved(selecionadas.size);
    } catch (e: any) {
      setError(e?.message ?? "Erro ao adicionar famílias");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Adicionar família à sessão"
      description="Selecione as famílias que participarão desta sessão."
      footer={
        <>
          <button
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--shell-card-border)]"
            style={{ color: "var(--shell-text)" }}
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving || selecionadas.size === 0}
            className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
            style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
          >
            {saving ? "Adicionando..." : `Adicionar (${selecionadas.size})`}
          </button>
        </>
      }
    >
      <div className="space-y-2">
        {!loadingFamilias && familias.length > 0 && (
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome ou número..."
            className="w-full h-9 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)] outline-none"
          />
        )}
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {loadingFamilias && <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>Carregando famílias...</p>}
          {!loadingFamilias && familias.length === 0 && (
            <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>
              Todas as famílias já participam desta sessão.
            </p>
          )}
          {!loadingFamilias && familias.length > 0 && familiasFiltradas.length === 0 && (
            <p className="text-xs" style={{ color: "var(--shell-subtext)" }}>Nenhuma família encontrada.</p>
          )}
          {familiasFiltradas.map((f) => (
            <label key={f.id} className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={selecionadas.has(f.id)} onChange={() => toggle(f.id)} />
              #{String(f.numero).padStart(4, "0")} — {f.nome}
            </label>
          ))}
        </div>
        {error && <p className="text-sm" style={{ color: "#dc2626" }}>{error}</p>}
      </div>
    </Modal>
  );
}

function ConviteModal({
  atividadeId,
  atividade,
  familiaIds,
  templates,
  onTemplateSaved,
  onClose,
  onSaved,
}: {
  atividadeId: string;
  atividade: Atividade;
  familiaIds?: string[];
  templates: MensagemTemplate[];
  onTemplateSaved: () => void;
  onClose: () => void;
  onSaved: (mensagem: string) => void;
}) {
  const categoriaLabel = CATEGORIA_LABEL[atividade.categoria] ?? atividade.categoria;
  const dataLabel = new Date(atividade.dataAgendada).toLocaleDateString("pt-BR");
  const horaLabel = new Date(atividade.dataAgendada).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const localTrecho = atividade.local ? `, em ${atividade.local}` : "";
  const titulo = atividade.titulo || categoriaLabel;
  const defaultTemplate =
    `Olá, {{nome}}! Você está convidado(a) para a sessão "${titulo}" do Trabalho Técnico Social, ` +
    `no dia ${dataLabel} às ${horaLabel}${localTrecho}.`;

  const [mensagem, setMensagem] = useState(defaultTemplate);
  const [preview, setPreview] = useState(defaultTemplate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [templateSelecionado, setTemplateSelecionado] = useState("");
  const [imagemUrlSelecionada, setImagemUrlSelecionada] = useState<string | null>(null);
  const [showSalvarTemplate, setShowSalvarTemplate] = useState(false);
  const [novoTemplateNome, setNovoTemplateNome] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);

  const [modo, setModo] = useState<"agora" | "agendar">("agora");
  const [agendadoData, setAgendadoData] = useState("");
  const [agendadoHora, setAgendadoHora] = useState("");

  useEffect(() => {
    setPreview(mensagem.replace(/\{\{nome\}\}/gi, "Maria da Silva"));
  }, [mensagem]);

  const alvoLabel = familiaIds ? `${familiaIds.length} família(s)` : "todas as famílias participantes";

  function aplicarTemplate(id: string) {
    setTemplateSelecionado(id);
    const t = templates.find((tp) => tp.id === id);
    if (t) setMensagem(t.corpo);
    setImagemUrlSelecionada(t?.imagemUrl ?? null);
  }

  async function salvarComoTemplate() {
    if (!novoTemplateNome.trim() || !mensagem.trim()) return;
    setSavingTemplate(true);
    try {
      const novo = await apiFetch("/pre-ocupacao/templates", {
        method: "POST",
        body: JSON.stringify({ nome: novoTemplateNome.trim(), corpo: mensagem.trim() }),
      });
      onTemplateSaved();
      setTemplateSelecionado(novo.id);
      setShowSalvarTemplate(false);
      setNovoTemplateNome("");
    } catch (e: any) {
      setError(e?.message ?? "Erro ao salvar modelo");
    } finally {
      setSavingTemplate(false);
    }
  }

  async function handleSubmit() {
    setSaving(true);
    setError(null);
    try {
      if (modo === "agendar") {
        if (!agendadoData || !agendadoHora) {
          setError("Escolha a data e o horário do envio.");
          setSaving(false);
          return;
        }
        const agendadoParaDate = new Date(`${agendadoData}T${agendadoHora}`);
        if (Number.isNaN(agendadoParaDate.getTime())) {
          setError("Data/horário inválidos.");
          setSaving(false);
          return;
        }
        await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/convite/agendar`, {
          method: "POST",
          body: JSON.stringify({
            familiaIds,
            mensagem: mensagem.trim(),
            imagemUrl: imagemUrlSelecionada || undefined,
            agendadoPara: agendadoParaDate.toISOString(),
          }),
        });
        onSaved(`Envio agendado para ${agendadoParaDate.toLocaleString("pt-BR")}.`);
        return;
      }
      const res = await apiFetch(`/pre-ocupacao/atividades/${atividadeId}/convite`, {
        method: "POST",
        body: JSON.stringify({ familiaIds, mensagem: mensagem.trim(), imagemUrl: imagemUrlSelecionada || undefined }),
      });
      const falhas = (res.resultados ?? []).filter((r: any) => !r.ok);
      onSaved(
        falhas.length === 0
          ? `Convite enviado (${res.enviados}/${res.total}).`
          : `Enviado ${res.enviados}/${res.total} — ${falhas[0].nome}: ${falhas[0].erro}${falhas.length > 1 ? ` (+${falhas.length - 1}, ver lista)` : ""}`,
      );
    } catch (e: any) {
      setError(e?.message ?? "Erro ao enviar convite");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Enviar convite"
      description={`Convite para ${alvoLabel}. Use {{nome}} pra personalizar.`}
      footer={
        <>
          <button
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-lg text-sm font-medium border border-[var(--shell-card-border)]"
            style={{ color: "var(--shell-text)" }}
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={saving || !mensagem.trim()}
            className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
            style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
          >
            {saving ? (modo === "agendar" ? "Agendando..." : "Enviando...") : modo === "agendar" ? "Agendar" : "Enviar"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {templates.length > 0 && (
          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>
              Usar modelo salvo
            </label>
            <select
              value={templateSelecionado}
              onChange={(e) => aplicarTemplate(e.target.value)}
              className="w-full h-9 rounded-lg border px-2 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
            >
              <option value="">— Escrever mensagem —</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.nome}</option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>
            Mensagem
          </label>
          <textarea
            value={mensagem}
            onChange={(e) => setMensagem(e.target.value)}
            rows={5}
            className="w-full rounded-lg border px-3 py-2 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)] resize-none"
          />
          <p className="mt-1 text-xs" style={{ color: "var(--shell-subtext)" }}>
            O link de confirmação de presença é adicionado automaticamente no fim da mensagem.
          </p>
        </div>

        {imagemUrlSelecionada && (
          <div className="flex items-center gap-2">
            <img src={imagemUrlSelecionada} alt="" className="h-14 w-14 object-cover rounded-lg border" style={{ borderColor: "var(--shell-card-border)" }} />
            <div className="flex-1 text-xs" style={{ color: "var(--shell-subtext)" }}>Imagem do modelo será enviada junto.</div>
            <button
              type="button"
              onClick={() => setImagemUrlSelecionada(null)}
              className="text-xs shrink-0"
              style={{ color: "#dc2626" }}
            >
              Remover imagem
            </button>
          </div>
        )}

        {!showSalvarTemplate ? (
          <button
            type="button"
            onClick={() => setShowSalvarTemplate(true)}
            disabled={!mensagem.trim()}
            className="text-xs font-medium disabled:opacity-50"
            style={{ color: "var(--via-teal, #1D9E75)" }}
          >
            + Salvar mensagem como modelo
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={novoTemplateNome}
              onChange={(e) => setNovoTemplateNome(e.target.value)}
              placeholder="Nome do modelo (ex: Lembrete 1 dia antes)"
              className="flex-1 h-9 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
            />
            <button
              type="button"
              onClick={salvarComoTemplate}
              disabled={savingTemplate || !novoTemplateNome.trim()}
              className="px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-50"
              style={{ background: "var(--via-teal, #1D9E75)", color: "#fff" }}
            >
              Salvar
            </button>
            <button
              type="button"
              onClick={() => setShowSalvarTemplate(false)}
              className="text-xs"
              style={{ color: "var(--shell-subtext)" }}
            >
              Cancelar
            </button>
          </div>
        )}

        {preview !== mensagem && (
          <div className="rounded-lg p-3 text-sm" style={{ background: "var(--brand-accent-muted, #eef8f5)" }}>
            <p className="text-xs font-medium mb-1" style={{ color: "var(--brand-accent, #1D9E75)" }}>
              Preview:
            </p>
            <p style={{ color: "var(--shell-text)" }}>{preview}</p>
          </div>
        )}

        <div className="border-t pt-3" style={{ borderColor: "var(--shell-card-border)" }}>
          <div className="flex gap-2 mb-2">
            <button
              type="button"
              onClick={() => setModo("agora")}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium border ${modo === "agora" ? "" : "border-[var(--shell-card-border)]"}`}
              style={modo === "agora" ? { background: "var(--via-teal, #1D9E75)", color: "#fff", borderColor: "var(--via-teal, #1D9E75)" } : { color: "var(--shell-text)" }}
            >
              Enviar agora
            </button>
            <button
              type="button"
              onClick={() => setModo("agendar")}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium border ${modo === "agendar" ? "" : "border-[var(--shell-card-border)]"}`}
              style={modo === "agendar" ? { background: "var(--via-teal, #1D9E75)", color: "#fff", borderColor: "var(--via-teal, #1D9E75)" } : { color: "var(--shell-text)" }}
            >
              Agendar para depois
            </button>
          </div>
          {modo === "agendar" && (
            <div className="flex gap-2">
              <div className="flex-1">
                <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>Data</label>
                <input
                  type="date"
                  value={agendadoData}
                  onChange={(e) => setAgendadoData(e.target.value)}
                  min={new Date().toLocaleDateString("sv-SE")}
                  className="w-full h-9 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
                />
              </div>
              <div className="w-32">
                <label className="block text-xs font-medium mb-1" style={{ color: "var(--shell-subtext)" }}>Horário</label>
                <input
                  type="time"
                  value={agendadoHora}
                  onChange={(e) => setAgendadoHora(e.target.value)}
                  className="w-full h-9 rounded-lg border px-3 text-sm bg-[var(--shell-input-bg)] text-[var(--shell-input-text)] border-[var(--shell-input-border)]"
                />
              </div>
            </div>
          )}
        </div>

        {error && <p className="text-sm" style={{ color: "#dc2626" }}>{error}</p>}
      </div>
    </Modal>
  );
}
