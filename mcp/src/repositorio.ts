// Acesso aos dados. A interface existe para o servidor MCP poder ser testado com um repositório
// em memória; a implementação real fala com o Supabase como o usuário logado (RLS vale).
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ErroSeguro } from "./regras.ts";
import type { Parcelamento, Transacao } from "./regras.ts";

export type FiltroTransacoes = {
  de?: string;
  ate?: string;
  tipo?: Transacao["tipo"];
  categoria?: Transacao["categoria"];
  limite: number;
};
export type Meta = { categoria: string; limiteEmCentavos: number };

export interface Repositorio {
  transacoes(filtro: FiltroTransacoes): Promise<Transacao[]>;
  criarTransacao(dados: Omit<Transacao, "id">): Promise<Transacao>;
  parcelamentos(): Promise<Parcelamento[]>;
  criarParcelamento(dados: Omit<Parcelamento, "id">): Promise<Parcelamento>;
  metas(): Promise<Meta[]>;
  definirMeta(categoria: string, limiteEmCentavos: number): Promise<Meta>;
}

export type ConfigSupabase = { url: string; anonKey: string; email: string; senha: string };

const COLS_TRANSACAO = "id, descricao, valor_em_centavos, data, categoria, tipo";
const COLS_PARCELAMENTO = "id, descricao, valor_total_em_centavos, parcelas, primeira_parcela, categoria";

type LinhaTransacao = {
  id: string; descricao: string; valor_em_centavos: number; data: string;
  categoria: Transacao["categoria"]; tipo: Transacao["tipo"];
};
type LinhaParcelamento = {
  id: string; descricao: string; valor_total_em_centavos: number; parcelas: number;
  primeira_parcela: string; categoria: Parcelamento["categoria"];
};

const deTransacao = (l: LinhaTransacao): Transacao => ({
  id: l.id, descricao: l.descricao, valorEmCentavos: l.valor_em_centavos, data: l.data, categoria: l.categoria, tipo: l.tipo,
});
const deParcelamento = (l: LinhaParcelamento): Parcelamento => ({
  id: l.id, descricao: l.descricao, valorTotalEmCentavos: l.valor_total_em_centavos, parcelas: l.parcelas,
  primeiraParcela: l.primeira_parcela, categoria: l.categoria,
});

// Erros do banco podem trazer detalhes internos: loga no stderr e devolve só uma mensagem segura.
function falha(contexto: string, erro: { message: string }): never {
  console.error(`[finflow-mcp] ${contexto}: ${erro.message}`);
  throw new ErroSeguro(`Não foi possível ${contexto}.`);
}

export class RepositorioSupabase implements Repositorio {
  private cliente: Promise<SupabaseClient> | null = null;

  constructor(private config: ConfigSupabase) {}

  // Login só na primeira chamada; o supabase-js renova o token sozinho depois.
  private db(): Promise<SupabaseClient> {
    this.cliente ??= (async () => {
      const c = createClient(this.config.url, this.config.anonKey, {
        auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
      });
      const { error } = await c.auth.signInWithPassword({ email: this.config.email, password: this.config.senha });
      if (error) {
        console.error(`[finflow-mcp] login: ${error.message}`);
        throw new ErroSeguro("Login no Finflow falhou. Confira FINFLOW_EMAIL e FINFLOW_PASSWORD.");
      }
      return c;
    })().catch((e) => {
      this.cliente = null; // permite tentar de novo na próxima chamada
      throw e;
    });
    return this.cliente;
  }

  async transacoes(f: FiltroTransacoes) {
    let q = (await this.db()).from("transacoes").select(COLS_TRANSACAO);
    if (f.de) q = q.gte("data", f.de);
    if (f.ate) q = q.lte("data", f.ate);
    if (f.tipo) q = q.eq("tipo", f.tipo);
    if (f.categoria) q = q.eq("categoria", f.categoria);
    const { data, error } = await q.order("data", { ascending: false }).limit(f.limite);
    if (error) falha("carregar as transações", error);
    return (data as LinhaTransacao[]).map(deTransacao);
  }

  async criarTransacao(d: Omit<Transacao, "id">) {
    // user_id não é enviado: o banco preenche (como no app) e o RLS garante o dono.
    const { data, error } = await (await this.db())
      .from("transacoes")
      .insert({ descricao: d.descricao, valor_em_centavos: d.valorEmCentavos, data: d.data, categoria: d.categoria, tipo: d.tipo })
      .select(COLS_TRANSACAO)
      .single();
    if (error) falha("salvar a transação", error);
    return deTransacao(data as LinhaTransacao);
  }

  async parcelamentos() {
    const { data, error } = await (await this.db())
      .from("parcelamentos").select(COLS_PARCELAMENTO).order("primeira_parcela", { ascending: false });
    if (error) falha("carregar as compras parceladas", error);
    return (data as LinhaParcelamento[]).map(deParcelamento);
  }

  async criarParcelamento(d: Omit<Parcelamento, "id">) {
    const { data, error } = await (await this.db())
      .from("parcelamentos")
      .insert({
        descricao: d.descricao, valor_total_em_centavos: d.valorTotalEmCentavos, parcelas: d.parcelas,
        primeira_parcela: d.primeiraParcela, categoria: d.categoria,
      })
      .select(COLS_PARCELAMENTO)
      .single();
    if (error) falha("salvar a compra parcelada", error);
    return deParcelamento(data as LinhaParcelamento);
  }

  async metas() {
    const { data, error } = await (await this.db()).from("metas").select("categoria, limite_em_centavos");
    if (error) falha("carregar as metas", error);
    return (data as { categoria: string; limite_em_centavos: number }[]).map((l) => ({
      categoria: l.categoria, limiteEmCentavos: l.limite_em_centavos,
    }));
  }

  // Igual ao app (useMetas.salvar): atualiza a meta da categoria se existir, senão cria.
  async definirMeta(categoria: string, limiteEmCentavos: number) {
    const db = await this.db();
    const { data: existente, error: e1 } = await db.from("metas").select("id").eq("categoria", categoria).maybeSingle();
    if (e1) falha("consultar a meta", e1);

    const consulta = existente
      ? db.from("metas").update({ limite_em_centavos: limiteEmCentavos }).eq("id", existente.id)
      : db.from("metas").insert({ categoria, limite_em_centavos: limiteEmCentavos });
    const { data, error } = await consulta.select("categoria, limite_em_centavos").single();
    if (error) falha("salvar a meta", error);
    return { categoria: data.categoria as string, limiteEmCentavos: data.limite_em_centavos as number };
  }
}
