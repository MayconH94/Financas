// Definição das ferramentas MCP. Só leitura e criação: de propósito não há apagar nem editar.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatarMoeda } from "../../financas/src/utils/dinheiro.ts";
import { hojeISO, mesAtual } from "../../financas/src/utils/datas.ts";
import { dataDaParcela, resumir, valorDaParcela } from "../../financas/src/utils/parcelamentos.ts";
import type { Repositorio } from "./repositorio.ts";
import {
  CategoriaZ, CATEGORIAS, Dia, ErroSeguro, MAX_PARCELAS, META_TOTAL, Mes, Reais, Tipo,
  categoriasDoTipo, paraCentavos, resumoDoMes, ultimoDiaDoMes,
} from "./regras.ts";
import type { Parcelamento, Transacao } from "./regras.ts";

type Resultado = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (dados: unknown): Resultado => ({ content: [{ type: "text", text: JSON.stringify(dados, null, 2) }] });
const erro = (msg: string): Resultado => ({ content: [{ type: "text", text: msg }], isError: true });

const dinheiro = (centavos: number) => ({ valor: formatarMoeda(centavos), centavos });

const verTransacao = (t: Transacao) => ({
  id: t.id, data: t.data, descricao: t.descricao, tipo: t.tipo, categoria: t.categoria, ...dinheiro(t.valorEmCentavos),
});

function verParcelamento(p: Parcelamento) {
  const r = resumir(p);
  return {
    id: p.id, descricao: p.descricao, categoria: p.categoria, parcelas: p.parcelas,
    totalDaCompra: dinheiro(p.valorTotalEmCentavos),
    primeiraParcela: p.primeiraParcela,
    ultimaParcela: dataDaParcela(p, p.parcelas - 1),
    valorDaParcela: dinheiro(valorDaParcela(p, 0)),
    pagas: r.pagas, restantes: r.restantes, quitado: r.quitado,
    valorRestante: dinheiro(r.valorRestante),
    proxima: r.proxima && { numero: r.proxima.numero, data: r.proxima.data, ...dinheiro(r.proxima.valor) },
  };
}

const CATEGORIAS_DESPESA = categoriasDoTipo("despesa");
const Descricao = z.string().trim().min(1, "Informe a descrição").max(200, "Descrição muito longa (máx. 200)");

export function criarServidor(obterRepositorio: () => Repositorio): McpServer {
  const servidor = new McpServer(
    { name: "finflow", version: "0.1.0" },
    {
      instructions:
        "Finanças pessoais do usuário no app Finflow. Valores de entrada são em reais (ex.: 49.90); " +
        "as respostas trazem o valor formatado e em centavos. Categorias válidas: " + CATEGORIAS.join(", ") +
        ". Receita só aceita Salário ou Outros; despesa aceita as demais. " +
        "Se faltar valor, data, categoria ou tipo e não der para ter certeza, pergunte ao usuário antes de criar.",
    },
  );

  // Executa a ferramenta; mensagens de ErroSeguro chegam à IA, o resto vira erro genérico.
  async function executar(fn: (repo: Repositorio) => Promise<unknown>): Promise<Resultado> {
    try {
      return ok(await fn(obterRepositorio()));
    } catch (e) {
      if (e instanceof ErroSeguro) return erro(e.message);
      console.error("[finflow-mcp] erro inesperado:", e);
      return erro("Erro inesperado no servidor do Finflow. Veja o log do servidor MCP.");
    }
  }

  const leitura = { readOnlyHint: true, openWorldHint: false };
  const criacao = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

  servidor.registerTool(
    "listar_transacoes",
    {
      title: "Listar transações",
      description: "Lista transações (não inclui parcelas de compras parceladas), da mais recente para a mais antiga.",
      inputSchema: {
        de: Dia.optional().describe("Data inicial, AAAA-MM-DD"),
        ate: Dia.optional().describe("Data final, AAAA-MM-DD"),
        tipo: Tipo.optional(),
        categoria: CategoriaZ.optional(),
        limite: z.number().int().min(1).max(200).default(50),
      },
      annotations: leitura,
    },
    (filtro) =>
      executar(async (repo) => (await repo.transacoes(filtro)).map(verTransacao)),
  );

  servidor.registerTool(
    "resumo_do_mes",
    {
      title: "Resumo do mês",
      description:
        "Receitas, despesas, saldo e despesas por categoria do mês, igual à Visão geral do app " +
        "(transações + parcelas que vencem no mês).",
      inputSchema: { mes: Mes.optional().describe("AAAA-MM; padrão: mês atual") },
      annotations: leitura,
    },
    ({ mes }) =>
      executar(async (repo) => {
        const alvo = mes ?? mesAtual();
        const [transacoes, parcelamentos] = await Promise.all([
          repo.transacoes({ de: `${alvo}-01`, ate: ultimoDiaDoMes(alvo), limite: 1000 }),
          repo.parcelamentos(),
        ]);
        const r = resumoDoMes(transacoes, parcelamentos, alvo);
        return {
          mes: r.mes,
          receitas: dinheiro(r.receitasEmCentavos),
          despesas: dinheiro(r.despesasEmCentavos),
          saldo: dinheiro(r.saldoEmCentavos),
          despesasPorCategoria: r.despesasPorCategoria.map((c) => ({ categoria: c.categoria, ...dinheiro(c.totalEmCentavos) })),
        };
      }),
  );

  servidor.registerTool(
    "listar_parcelamentos",
    {
      title: "Listar compras parceladas",
      description: "Compras parceladas com parcelas pagas, restantes, valor restante e próxima parcela.",
      inputSchema: {},
      annotations: leitura,
    },
    () => executar(async (repo) => (await repo.parcelamentos()).map(verParcelamento)),
  );

  servidor.registerTool(
    "listar_metas",
    {
      title: "Listar metas de gasto",
      description: `Metas mensais de gasto por categoria. "${META_TOTAL}" é a meta geral de despesas do mês.`,
      inputSchema: {},
      annotations: leitura,
    },
    () =>
      executar(async (repo) =>
        (await repo.metas()).map((m) => ({ categoria: m.categoria, limite: dinheiro(m.limiteEmCentavos) })),
      ),
  );

  servidor.registerTool(
    "criar_transacao",
    {
      title: "Criar transação",
      description:
        "Cria uma receita ou despesa. Receita aceita categoria Salário ou Outros; despesa aceita as demais. " +
        "Para compra parcelada use criar_parcelamento.",
      inputSchema: {
        descricao: Descricao,
        valor: Reais.describe("Valor em reais, positivo (ex.: 49.90). O tipo define se soma ou subtrai."),
        tipo: Tipo,
        categoria: CategoriaZ,
        data: Dia.optional().describe("AAAA-MM-DD; padrão: hoje"),
      },
      annotations: criacao,
    },
    (a) =>
      executar(async (repo) => {
        if (!categoriasDoTipo(a.tipo).includes(a.categoria)) {
          throw new ErroSeguro(
            `Categoria "${a.categoria}" não combina com ${a.tipo}. Use: ${categoriasDoTipo(a.tipo).join(", ")}.`,
          );
        }
        const criada = await repo.criarTransacao({
          descricao: a.descricao, valorEmCentavos: paraCentavos(a.valor), data: a.data ?? hojeISO(),
          categoria: a.categoria, tipo: a.tipo,
        });
        return { criada: verTransacao(criada) };
      }),
  );

  servidor.registerTool(
    "criar_parcelamento",
    {
      title: "Criar compra parcelada",
      description:
        `Cria uma compra parcelada (1 a ${MAX_PARCELAS} parcelas). As parcelas passam a entrar nas despesas de cada mês. ` +
        "Informe o valor TOTAL da compra, não o da parcela.",
      inputSchema: {
        descricao: Descricao,
        valor_total: Reais.describe("Valor total da compra em reais"),
        parcelas: z.number().int().min(1).max(MAX_PARCELAS),
        primeira_parcela: Dia.optional().describe("Vencimento da 1ª parcela, AAAA-MM-DD; padrão: hoje"),
        categoria: CategoriaZ.describe("Categoria de despesa (Salário não vale)"),
      },
      annotations: criacao,
    },
    (a) =>
      executar(async (repo) => {
        if (!CATEGORIAS_DESPESA.includes(a.categoria)) {
          throw new ErroSeguro(`Compra parcelada é despesa. Use: ${CATEGORIAS_DESPESA.join(", ")}.`);
        }
        const criado = await repo.criarParcelamento({
          descricao: a.descricao, valorTotalEmCentavos: paraCentavos(a.valor_total), parcelas: a.parcelas,
          primeiraParcela: a.primeira_parcela ?? hojeISO(), categoria: a.categoria,
        });
        return { criado: verParcelamento(criado) };
      }),
  );

  servidor.registerTool(
    "definir_meta",
    {
      title: "Definir meta de gasto",
      description:
        `Define o limite mensal de gasto de uma categoria de despesa, ou da meta geral ("${META_TOTAL}"). ` +
        "Se já existir meta para a categoria, o limite é substituído.",
      inputSchema: {
        categoria: z.enum([META_TOTAL, ...CATEGORIAS_DESPESA] as [string, ...string[]]),
        limite: Reais.describe("Limite mensal em reais"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (a) =>
      executar(async (repo) => {
        const meta = await repo.definirMeta(a.categoria, paraCentavos(a.limite));
        return { meta: { categoria: meta.categoria, limite: dinheiro(meta.limiteEmCentavos) } };
      }),
  );

  return servidor;
}
