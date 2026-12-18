import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Meta, Repositorio } from "../src/repositorio.ts";
import { criarServidor } from "../src/servidor.ts";
import type { Parcelamento, Transacao } from "../src/regras.ts";

// Repositório em memória: o servidor MCP real roda por cima dele.
function repoEmMemoria(): Repositorio & { transacoesSalvas: Transacao[] } {
  const transacoesSalvas: Transacao[] = [];
  const parcelamentos: Parcelamento[] = [];
  const metas = new Map<string, number>();
  let n = 0;
  return {
    transacoesSalvas,
    async transacoes(f) {
      return transacoesSalvas
        .filter((t) => (!f.de || t.data >= f.de) && (!f.ate || t.data <= f.ate) && (!f.tipo || t.tipo === f.tipo))
        .filter((t) => !f.categoria || t.categoria === f.categoria)
        .sort((a, b) => b.data.localeCompare(a.data))
        .slice(0, f.limite);
    },
    async criarTransacao(d) { const t = { id: `t${++n}`, ...d }; transacoesSalvas.push(t); return t; },
    async parcelamentos() { return parcelamentos; },
    async criarParcelamento(d) { const p = { id: `p${++n}`, ...d }; parcelamentos.push(p); return p; },
    async metas() { return [...metas].map(([categoria, limiteEmCentavos]): Meta => ({ categoria, limiteEmCentavos })); },
    async definirMeta(categoria, limiteEmCentavos) { metas.set(categoria, limiteEmCentavos); return { categoria, limiteEmCentavos }; },
  };
}

async function conectar(repo: Repositorio) {
  const servidor = criarServidor(() => repo);
  const cliente = new Client({ name: "teste", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([servidor.connect(b), cliente.connect(a)]);

  // Valida contra o servidor inteiro, inclusive a validação de entrada do SDK
  // (que pode responder com isError ou rejeitar a chamada, conforme a versão).
  async function chamar(nome: string, args: Record<string, unknown> = {}) {
    try {
      const r = await cliente.callTool({ name: nome, arguments: args });
      const texto = (r.content as { text: string }[])[0]?.text ?? "";
      return { erro: Boolean(r.isError), texto, dados: r.isError ? null : JSON.parse(texto) };
    } catch (e) {
      return { erro: true, texto: (e as Error).message, dados: null };
    }
  }
  return { cliente, chamar };
}

test("expõe só leitura e criação, nada que apague ou edite", async () => {
  const { cliente } = await conectar(repoEmMemoria());
  const nomes = (await cliente.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(nomes, [
    "criar_parcelamento", "criar_transacao", "definir_meta",
    "listar_metas", "listar_parcelamentos", "listar_transacoes", "resumo_do_mes",
  ]);
  assert.ok(!nomes.some((n) => /apagar|remover|excluir|editar|deletar/.test(n)));
});

test("fluxo completo: a IA cria e o resumo bate com a conta do app (transações + parcelas)", async () => {
  const { chamar } = await conectar(repoEmMemoria());

  const sal = await chamar("criar_transacao", { descricao: "Salário", valor: 3000, tipo: "receita", categoria: "Salário", data: "2026-10-05" });
  assert.equal(sal.dados.criada.centavos, 300000);

  const mercado = await chamar("criar_transacao", { descricao: "Mercado", valor: 49.9, tipo: "despesa", categoria: "Alimentação", data: "2026-10-07" });
  assert.equal(mercado.dados.criada.centavos, 4990); // 49.9 -> 4990, sem erro de ponto flutuante

  const tv = await chamar("criar_parcelamento", { descricao: "TV", valor_total: 600, parcelas: 3, primeira_parcela: "2026-10-10", categoria: "Lazer" });
  assert.equal(tv.dados.criado.valorDaParcela.centavos, 20000);

  const r = (await chamar("resumo_do_mes", { mes: "2026-10" })).dados;
  assert.equal(r.receitas.centavos, 300000);
  assert.equal(r.despesas.centavos, 4990 + 20000); // mercado + 1ª parcela da TV
  assert.equal(r.saldo.centavos, 300000 - 24990);
  assert.deepEqual(r.despesasPorCategoria.map((c: { categoria: string }) => c.categoria), ["Lazer", "Alimentação"]);

  // a 2ª parcela cai em novembro
  const nov = (await chamar("resumo_do_mes", { mes: "2026-11" })).dados;
  assert.equal(nov.despesas.centavos, 20000);
});

test("meta: cria e depois substitui o limite da mesma categoria", async () => {
  const { chamar } = await conectar(repoEmMemoria());
  await chamar("definir_meta", { categoria: "Lazer", limite: 300 });
  await chamar("definir_meta", { categoria: "Lazer", limite: 450.5 });
  const metas = (await chamar("listar_metas")).dados;
  assert.equal(metas.length, 1);
  assert.equal(metas[0].limite.centavos, 45050);
});

test("recusa entradas que o app também recusaria", async () => {
  const { chamar } = await conectar(repoEmMemoria());
  const base = { descricao: "x", valor: 10, tipo: "despesa", categoria: "Lazer", data: "2026-10-01" };

  const casos: [string, string, Record<string, unknown>][] = [
    ["criar_transacao", "não combina", { ...base, categoria: "Salário" }],   // despesa com Salário
    ["criar_transacao", "não combina", { ...base, tipo: "receita", categoria: "Lazer" }],
    ["criar_transacao", "maior que zero", { ...base, valor: 0 }],
    ["criar_transacao", "maior que zero", { ...base, valor: -5 }],
    ["criar_transacao", "casas decimais", { ...base, valor: 19.999 }],
    ["criar_transacao", "máximo", { ...base, valor: 1_000_000_000 }],
    ["criar_transacao", "data real", { ...base, data: "2026-02-31" }],
    ["criar_transacao", "descrição", { ...base, descricao: "   " }],
    ["criar_parcelamento", "", { descricao: "x", valor_total: 100, parcelas: 61, categoria: "Lazer" }],
    ["criar_parcelamento", "", { descricao: "x", valor_total: 100, parcelas: 0, categoria: "Lazer" }],
    ["criar_parcelamento", "despesa", { descricao: "x", valor_total: 100, parcelas: 2, categoria: "Salário" }],
    ["resumo_do_mes", "AAAA-MM", { mes: "outubro" }],
    ["definir_meta", "", { categoria: "Salário", limite: 100 }],
  ];
  for (const [ferramenta, trecho, args] of casos) {
    const r = await chamar(ferramenta, args);
    assert.ok(r.erro, `${ferramenta} deveria recusar ${JSON.stringify(args)}`);
    assert.ok(r.texto.toLowerCase().includes(trecho.toLowerCase()), `mensagem útil p/ a IA em ${JSON.stringify(args)}: ${r.texto}`);
  }
});

test("data omitida vira hoje", async () => {
  const repo = repoEmMemoria();
  const { chamar } = await conectar(repo);
  await chamar("criar_transacao", { descricao: "Café", valor: 8, tipo: "despesa", categoria: "Alimentação" });
  assert.match(repo.transacoesSalvas[0].data, /^\d{4}-\d{2}-\d{2}$/);
});

test("erro inesperado não vaza detalhes internos para a IA", async () => {
  const repo = repoEmMemoria();
  repo.transacoes = async () => { throw new Error("connection string postgres://admin:segredo@db"); };
  const { chamar } = await conectar(repo);
  const r = await chamar("listar_transacoes");
  assert.ok(r.erro);
  assert.ok(!r.texto.includes("segredo"));
  assert.match(r.texto, /Erro inesperado/);
});
