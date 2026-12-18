// Regras do Finflow usadas pelo MCP. Tudo que já existe no app é IMPORTADO de lá (dinheiro,
// parcelamentos, categorias), para o MCP e a tela nunca divergirem.
import { z } from "zod";
import { CATEGORIAS } from "../../financas/src/types/transacao.ts";
import type { Categoria, Transacao } from "../../financas/src/types/transacao.ts";
import { parcelasComoTransacoes } from "../../financas/src/utils/parcelamentos.ts";
import type { Parcelamento } from "../../financas/src/utils/parcelamentos.ts";
import { reaisParaCentavos } from "../../financas/src/utils/dinheiro.ts";

export type { Categoria, Transacao, Parcelamento };
export { CATEGORIAS };

// Mesmos limites do app (financas/src/utils/dinheiro.ts e components/EditarParcelamento.tsx)
export const MAX_CENTAVOS = 99_999_999_999;
export const MAX_PARCELAS = 60;

// Espelha financas/src/utils/categorias.ts (não importado lá porque aquele arquivo carrega ícones de UI):
// receita só combina com Salário/Outros; despesa com todas as demais.
const CATEGORIAS_RECEITA: readonly Categoria[] = ["Salário", "Outros"];
export const categoriasDoTipo = (tipo: Transacao["tipo"]): readonly Categoria[] =>
  tipo === "receita" ? CATEGORIAS_RECEITA : CATEGORIAS.filter((c) => c !== "Salário");

// Único tipo de erro cuja mensagem é mostrada à IA. Qualquer outro erro vira "erro inesperado"
// (o detalhe fica só no stderr do servidor), para não vazar internals do banco.
export class ErroSeguro extends Error {}

export const META_TOTAL = "Total"; // meta geral de despesas do mês (MetasGastos.tsx)

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function dataValida(s: string): boolean {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; // recusa 2026-02-31
}

// "2026-02" -> "2026-02-28" (o banco recusa datas inexistentes como 2026-02-31)
export function ultimoDiaDoMes(mes: string): string {
  const [ano, m] = mes.split("-").map(Number);
  return `${mes}-${String(new Date(Date.UTC(ano, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

export const Dia =z.string().refine(dataValida, "Use uma data real no formato AAAA-MM-DD");
export const Mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use o formato AAAA-MM, por exemplo 2026-10");

// Reais positivos, com no máximo 2 casas, dentro do teto do app. Ex.: 49.9 -> 4990 centavos.
export const Reais = z
  .number()
  .positive("O valor precisa ser maior que zero")
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Use no máximo 2 casas decimais (centavos)")
  .refine((v) => reaisParaCentavos(v) <= MAX_CENTAVOS, "Valor acima do máximo aceito (R$ 999.999.999,99)");

export const paraCentavos = reaisParaCentavos;

export const Tipo = z.enum(["receita", "despesa"]);
export const CategoriaZ = z.enum(CATEGORIAS);

export type ResumoMes = {
  mes: string;
  receitasEmCentavos: number;
  despesasEmCentavos: number;
  saldoEmCentavos: number;
  despesasPorCategoria: { categoria: string; totalEmCentavos: number }[];
};

// Mesma conta da Visão geral (Painel.tsx): transações do mês + parcelas que vencem no mês.
export function resumoDoMes(transacoes: Transacao[], parcelamentos: Parcelamento[], mes: string): ResumoMes {
  const doMes = [...transacoes, ...parcelasComoTransacoes(parcelamentos)].filter((t) => t.data.startsWith(mes));
  const soma = (tipo: Transacao["tipo"]) =>
    doMes.filter((t) => t.tipo === tipo).reduce((total, t) => total + t.valorEmCentavos, 0);

  const porCategoria = new Map<string, number>();
  for (const t of doMes) {
    if (t.tipo === "despesa") porCategoria.set(t.categoria, (porCategoria.get(t.categoria) ?? 0) + t.valorEmCentavos);
  }

  const receitas = soma("receita");
  const despesas = soma("despesa");
  return {
    mes,
    receitasEmCentavos: receitas,
    despesasEmCentavos: despesas,
    saldoEmCentavos: receitas - despesas,
    despesasPorCategoria: [...porCategoria]
      .map(([categoria, totalEmCentavos]) => ({ categoria, totalEmCentavos }))
      .sort((a, b) => b.totalEmCentavos - a.totalEmCentavos),
  };
}
