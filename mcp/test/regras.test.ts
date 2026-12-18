import assert from "node:assert/strict";
import { test } from "node:test";
import { Reais, dataValida, resumoDoMes, ultimoDiaDoMes } from "../src/regras.ts";

test("último dia do mês, inclusive bissexto", () => {
  assert.equal(ultimoDiaDoMes("2026-02"), "2026-02-28");
  assert.equal(ultimoDiaDoMes("2028-02"), "2028-02-29");
  assert.equal(ultimoDiaDoMes("2026-04"), "2026-04-30");
  assert.equal(ultimoDiaDoMes("2026-12"), "2026-12-31");
});

test("datas inexistentes são recusadas", () => {
  assert.ok(dataValida("2026-10-11"));
  assert.ok(!dataValida("2026-02-30"));
  assert.ok(!dataValida("11/10/2026"));
  assert.ok(!dataValida("2026-13-01"));
});

test("Reais: centavos exatos e limites", () => {
  assert.ok(Reais.safeParse(0.1).success);
  assert.ok(Reais.safeParse(999_999_999.99).success);
  assert.ok(!Reais.safeParse(1_000_000_000).success);
  assert.ok(!Reais.safeParse(0.001).success);
  assert.ok(!Reais.safeParse(NaN).success);
});

test("resumo do mês sem dados", () => {
  const r = resumoDoMes([], [], "2026-10");
  assert.deepEqual([r.receitasEmCentavos, r.despesasEmCentavos, r.saldoEmCentavos], [0, 0, 0]);
  assert.deepEqual(r.despesasPorCategoria, []);
});

test("última parcela absorve os centavos que sobram (mesma regra do app)", () => {
  // R$ 100,00 em 3x: 33,33 + 33,33 + 33,34
  const p = { id: "p", descricao: "x", valorTotalEmCentavos: 10000, parcelas: 3, primeiraParcela: "2026-01-31", categoria: "Lazer" as const };
  const mes = (m: string) => resumoDoMes([], [p], m).despesasEmCentavos;
  assert.deepEqual([mes("2026-01"), mes("2026-02"), mes("2026-03")], [3333, 3333, 3334]); // dia 31 vira 28 em fevereiro
});
