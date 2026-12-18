import assert from "node:assert/strict";
import { test } from "node:test";
import { VALOR_OCULTO, definirOcultacao, formatarMoeda } from "../../financas/src/utils/dinheiro.ts";

// O app registra a ocultação ("olho") em formatarMoeda; o MCP usa a mesma função e nunca registra,
// então ele precisa continuar devolvendo o valor real.
test("sem registro, formatarMoeda mostra o valor (é o caso do MCP)", () => {
  assert.equal(formatarMoeda(1990).replace(/\u00A0/g, " "), "R$ 19,90");
});

test("com ocultação ligada mascara o valor, e desligar restaura", () => {
  let oculto = true;
  definirOcultacao(() => oculto);
  assert.equal(formatarMoeda(1990), VALOR_OCULTO);
  assert.ok(!VALOR_OCULTO.match(/\d/), "a máscara não pode conter dígitos");
  oculto = false;
  assert.equal(formatarMoeda(-247236).replace(/\u00A0/g, " "), "-R$ 2.472,36");
  definirOcultacao(() => false);
});
