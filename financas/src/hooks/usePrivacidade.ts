import { useSyncExternalStore } from "react";
import { definirOcultacao } from "../utils/dinheiro";

const CHAVE = "finflow-ocultar-valores";

function salvo(): boolean {
  try {
    return localStorage.getItem(CHAVE) === "1";
  } catch {
    return false;
  }
}

// Estado fora do React para que formatarMoeda (função pura de utils) consiga lê-lo.
let oculto = salvo();
const ouvintes = new Set<() => void>();

definirOcultacao(() => oculto);

function assinar(ouvinte: () => void) {
  ouvintes.add(ouvinte);
  return () => ouvintes.delete(ouvinte);
}

function alternarOculto() {
  oculto = !oculto;
  try {
    localStorage.setItem(CHAVE, oculto ? "1" : "0");
  } catch {
    // sem armazenamento: vale só nesta sessão
  }
  ouvintes.forEach((o) => o());
}

// "Olho" para ocultar valores em dinheiro. Use UMA vez, no topo da árvore (Painel): quando
// o estado muda, o Painel re-renderiza e, com ele, todas as telas, que então chamam
// formatarMoeda de novo já com o novo estado. A escolha fica salva neste navegador.
export function usePrivacidade() {
  const ocultos = useSyncExternalStore(assinar, () => oculto, () => false);
  return { ocultos, alternar: alternarOculto };
}
