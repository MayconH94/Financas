// Ponto de entrada (stdio). ATENÇÃO: nunca use console.log aqui; stdout é o canal do protocolo MCP.
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { RepositorioSupabase } from "./repositorio.ts";
import { ErroSeguro } from "./regras.ts";
import { criarServidor } from "./servidor.ts";

// Variáveis já definidas (config do cliente MCP) têm prioridade; depois mcp/.env; por fim o
// .env.local do próprio app, para reaproveitar a URL e a chave anon sem copiar.
for (const rel of ["../.env", "../../financas/.env.local"]) {
  try {
    process.loadEnvFile(fileURLToPath(new URL(rel, import.meta.url)));
  } catch {
    /* arquivo opcional */
  }
}

function lerConfig() {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  const email = process.env.FINFLOW_EMAIL;
  const senha = process.env.FINFLOW_PASSWORD;
  const faltando = [
    !url && "SUPABASE_URL", !anonKey && "SUPABASE_ANON_KEY", !email && "FINFLOW_EMAIL", !senha && "FINFLOW_PASSWORD",
  ].filter(Boolean);
  if (faltando.length || !url || !anonKey || !email || !senha) {
    throw new ErroSeguro(`Configuração incompleta do servidor MCP. Defina: ${faltando.join(", ")} (veja mcp/README.md).`);
  }
  return { url, anonKey, email, senha };
}

// Criado só na primeira ferramenta usada: assim, config faltando vira uma mensagem clara para a IA
// em vez de o servidor cair na inicialização.
let repositorio: RepositorioSupabase | null = null;
const servidor = criarServidor(() => (repositorio ??= new RepositorioSupabase(lerConfig())));

await servidor.connect(new StdioServerTransport());
console.error("[finflow-mcp] pronto (stdio)");
