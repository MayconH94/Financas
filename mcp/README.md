# Finflow MCP

Servidor [MCP](https://modelcontextprotocol.io) que deixa uma IA (Claude Desktop, Claude Code etc.) consultar e **criar** dados no Finflow, por exemplo: "lancei R$ 49,90 de mercado hoje" ou "quanto gastei em outubro?".

## Como funciona e por que é seguro

- A IA entra no Supabase **como o seu usuário** (e-mail e senha), com a chave `anon`, a mesma do app. Por isso o **RLS continua valendo**: ela só vê e grava as linhas da sua conta. O servidor **não usa** a `service_role` key.
- As ferramentas são só de **leitura e criação**. Não existe ferramenta para apagar nem editar transações.
- Regras reaproveitadas do próprio app (`financas/src/utils`): valores em centavos, teto de R$ 999.999.999,99, parcelas de 1 a 60, receita só em `Salário`/`Outros`, parcelas contadas no mês como na Visão geral.
- Erros do banco não chegam à IA com detalhes internos: o detalhe vai só para o log (stderr) do servidor.

| Ferramenta | O que faz |
| --- | --- |
| `listar_transacoes` | lista com filtros (período, tipo, categoria) |
| `resumo_do_mes` | receitas, despesas, saldo e despesas por categoria (transações + parcelas do mês) |
| `listar_parcelamentos` | compras parceladas, pagas/restantes e próxima parcela |
| `listar_metas` | metas de gasto por categoria |
| `criar_transacao` | cria receita ou despesa |
| `criar_parcelamento` | cria compra parcelada |
| `definir_meta` | cria ou substitui o limite de uma categoria (ou `Total`) |

Investimentos ficam de fora por enquanto.

## Configuração

Pré-requisito: Node.js 24+.

```bash
cd mcp
npm install
cp .env.example .env     # e preencha FINFLOW_EMAIL e FINFLOW_PASSWORD
```

A URL e a chave anon do Supabase são lidas de `financas/.env.local`. Use, de preferência, uma conta do Finflow criada só para a IA: a senha fica em texto no seu `.env`.

### Claude Desktop

Em `claude_desktop_config.json` (Settings → Developer → Edit Config), ajuste os caminhos:

```json
{
  "mcpServers": {
    "finflow": {
      "command": "node",
      "args": [
        "C:\\caminho\\Financas\\mcp\\node_modules\\tsx\\dist\\cli.mjs",
        "C:\\caminho\\Financas\\mcp\\src\\index.ts"
      ]
    }
  }
}
```

Reinicie o Claude Desktop. O servidor lê o `.env` da pasta `mcp`, então a senha não precisa ir neste JSON.

### Claude Code

```bash
claude mcp add finflow -- node "C:\caminho\Financas\mcp\node_modules\tsx\dist\cli.mjs" "C:\caminho\Financas\mcp\src\index.ts"
```

## Desenvolvimento

```bash
npm test            # testes (servidor MCP real + repositório em memória)
npm run typecheck
```

Os testes não acessam o Supabase. Quem fala com o banco é `src/repositorio.ts`.
