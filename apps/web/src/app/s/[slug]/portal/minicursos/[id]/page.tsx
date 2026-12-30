"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  PortalMinicurso,
  PortalMinicursoResultado,
  emVisualizacao,
  portalAbrirArquivo,
  portalAbrirMinicurso,
  portalGravarAvanco,
  portalMarcarVisto,
  portalResponderMinicurso,
} from "@/lib/portal-familia.service";
import { Aviso, PortalShell, botaoCheio, botaoContorno, cartao, dataBr } from "../../_components/PortalShell";
import { useAvanco } from "../../_components/useAvanco";
import { MaterialMinicurso } from "../../_components/MaterialMinicurso";
import { SeloMinicurso } from "../../_components/SeloMinicurso";

export default function PortalMinicursoPage() {
  const { slug, id } = useParams<{ slug: string; id: string }>();
  const [curso, setCurso] = useState<PortalMinicurso | null>(null);
  const [respostas, setRespostas] = useState<Record<string, string>>({});
  const [resultado, setResultado] = useState<PortalMinicursoResultado | null>(null);
  const [vista, setVista] = useState(false);
  const [perguntasAbertas, setPerguntasAbertas] = useState(false);
  const vistoGravado = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const { anotar, gravar: gravarAvanco } = useAvanco((a) => portalGravarAvanco(slug, id, a), !emVisualizacao(slug));
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    portalAbrirMinicurso(slug, id)
      .then((c) => {
        setCurso(c);
        const temMaterial = c.temApresentacao || !!c.videoUrl || c.slides.length > 0;
        vistoGravado.current = c.apresentacaoVista || !temMaterial;
        setVista(vistoGravado.current);
      })
      .catch((e: Error) => setErro(e.message));
  }, [slug, id]);

  useEffect(() => {
    if (resultado) fim.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [resultado]);

  async function executar(acao: () => Promise<void>) {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir. Tente novamente.");
    } finally {
      setOcupado(false);
    }
  }

  const abrirApresentacao = () =>
    executar(async () => {
      await portalAbrirArquivo(slug, `/pre-ocupacao-portal/minicursos/${id}/apresentacao`);
      vistoGravado.current = true;
      setVista(true);
    });
  async function gravarVisto() {
    if (vistoGravado.current) return;
    vistoGravado.current = true;
    try {
      await portalMarcarVisto(slug, id);
    } catch (e) {
      vistoGravado.current = false;
      throw e;
    }
  }
  // Internet falhando não pode travar o vídeo: libera na tela e grava de novo ao enviar as respostas
  const aoVer = () => {
    setVista(true);
    void gravarVisto().catch(() => undefined);
  };
  const responder = () =>
    executar(async () => {
      await gravarVisto();
      void gravarAvanco();
      setResultado(await portalResponderMinicurso(slug, id, respostas));
    });
  const situacao = (perguntaId: string) => resultado?.resultado.find((r) => r.perguntaId === perguntaId);
  const temMidia = !!curso && (!!curso.videoUrl || curso.slides.length > 0);
  const temLeitura = !!curso && curso.explicacoes.length > 0;
  const passoPerguntas = 1 + (temMidia || curso?.temApresentacao ? 1 : 0) + (temLeitura ? 1 : 0);
  const completo = !!curso && curso.perguntas.every((p) => respostas[p.id]);

  return (
    <PortalShell slug={slug} titulo={curso?.titulo ?? "Conteúdo da reunião"} voltar={{ href: `/s/${slug}/portal/minicursos`, rotulo: "Reuniões e apresentações" }}>
      {!curso && !erro && <p className="text-base text-[var(--p-suave)]">Carregando...</p>}
      {curso && (
        <>
          <div className="space-y-2">
            <p className="text-base text-[var(--p-suave)]">Reunião de {dataBr(curso.dataReuniao)}</p>
            <SeloMinicurso situacao={curso.presenca ?? "SEM_LANCAMENTO"} temMinicurso concluidoEm={curso.concluidoEm} />
            {curso.introducao && <p className="whitespace-pre-line text-base text-[var(--p-suave)]">{curso.introducao}</p>}
          </div>

          {temMidia && (
            <section className={`${cartao} space-y-4`}>
              <div>
                <h2 className="text-lg font-semibold text-[var(--p-texto)]">1. Veja o que foi apresentado</h2>
                {curso.videoUrl && curso.slides.length > 0 && (
                  <p className="mt-1 text-base text-[var(--p-suave)]">Escolha: assistir ao vídeo ou passar os slides no seu ritmo.</p>
                )}
              </div>
              <MaterialMinicurso videoUrl={curso.videoUrl} slides={curso.slides} onVisto={aoVer} onAvanco={anotar} />
              {curso.temApresentacao && (
                <button onClick={abrirApresentacao} disabled={ocupado} className={botaoContorno}>Abrir a apresentação em PDF</button>
              )}
            </section>
          )}

          {!temMidia && curso.temApresentacao && (
            <section className={`${cartao} space-y-3`}>
              <h2 className="text-lg font-semibold text-[var(--p-texto)]">1. Veja a apresentação</h2>
              <p className="text-base text-[var(--p-suave)]">É a mesma que foi usada na reunião.</p>
              <button onClick={abrirApresentacao} disabled={ocupado} className={botaoCheio}>
                {vista ? "Abrir de novo" : "Abrir apresentação"}
              </button>
            </section>
          )}

          {temLeitura && (
          <section className={`${cartao} space-y-5`}>
            <h2 className="text-lg font-semibold text-[var(--p-texto)]">{passoPerguntas - 1}. Leia as explicações</h2>
            {curso.explicacoes.map((e, i) => (
              <div key={i}>
                {e.titulo && <h3 className="text-base font-semibold text-[var(--p-texto)]">{e.titulo}</h3>}
                <p className="mt-1 whitespace-pre-line text-base leading-relaxed text-[var(--p-suave)]">{e.texto}</p>
              </div>
            ))}
          </section>
          )}

          <section className={`${cartao} space-y-6`}>
            <div>
              <h2 className="text-lg font-semibold text-[var(--p-texto)]">{passoPerguntas}. Responda as perguntas</h2>
              <p className="mt-1 text-base text-[var(--p-suave)]">
                {perguntasAbertas ? "Se errar, você pode tentar de novo quantas vezes quiser." : "Quando terminar de ver, toque no botão abaixo."}
              </p>
            </div>
            {!perguntasAbertas && (
              <button onClick={() => setPerguntasAbertas(true)} className={botaoCheio}>
                {temMidia ? "Já assisti" : "Já vi"} e quero responder {curso.perguntas.length === 1 ? "a pergunta" : `as ${curso.perguntas.length} perguntas`}
              </button>
            )}
            {perguntasAbertas &&
              curso.perguntas.map((p, i) => {
                const r = situacao(p.id);
                return (
                  <fieldset key={p.id} disabled={ocupado || resultado?.aprovado} className="space-y-2">
                    <legend className="mb-2 text-base font-medium text-[var(--p-texto)]">{i + 1}. {p.enunciado}</legend>
                    {p.opcoes.map((o) => (
                      <label
                        key={o.id}
                        className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-base ${
                          respostas[p.id] === o.id ? "border-[var(--p-destaque)] bg-[var(--p-fundo)]" : "border-[var(--p-borda)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name={p.id}
                          className="h-5 w-5 shrink-0"
                          checked={respostas[p.id] === o.id}
                          onChange={() => {
                            setRespostas((v) => ({ ...v, [p.id]: o.id }));
                            setResultado(null);
                          }}
                        />
                        <span className="text-[var(--p-texto)]">{o.texto}</span>
                      </label>
                    ))}
                    {r && (
                      <p className={`text-base font-medium ${r.correta ? "text-emerald-700" : "text-red-700"}`}>
                        {r.correta ? `Certa! ${r.explicacao ?? ""}` : "Não é essa. Veja de novo e escolha outra."}
                      </p>
                    )}
                  </fieldset>
                );
              })}

            <div ref={fim} aria-live="polite">
              {resultado && (
                <div
                  className={`rounded-xl border px-4 py-3 text-base ${
                    resultado.aprovado ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"
                  }`}
                >
                  {resultado.aprovado
                    ? `Parabéns, você concluiu esta etapa!${resultado.reposicaoRegistrada ? " A reposição desta reunião foi registrada." : ""}`
                    : `Você acertou ${resultado.acertos} de ${resultado.total}. Corrija as marcadas e envie de novo.`}
                </div>
              )}
            </div>
            {perguntasAbertas && !resultado && (
              <button onClick={responder} disabled={ocupado || !completo} className={botaoCheio}>
                {ocupado ? "Enviando..." : "Enviar respostas"}
              </button>
            )}
          </section>
        </>
      )}
      {erro && <Aviso>{erro}</Aviso>}
    </PortalShell>
  );
}
