# mcp-n8n – documentação

**Última atualização:** 2026-11-11

Servidor MCP (Model Context Protocol) para a API REST do **n8n**: listar, criar, editar, ativar e executar
workflows, consultar execuções e demais recursos da API a partir do chat de um cliente MCP (Claude Code, Claude
Desktop, Cursor, Windsurf, VS Code). Expõe **43 tools**, todas listadas em [TOOLS.md](TOOLS.md).

---

## Estrutura da documentação

| Arquivo | Conteúdo |
|---------|----------|
| [README.md](README.md) | Este arquivo – visão geral e índice. |
| [SETUP.md](SETUP.md) | Instalação, variáveis de ambiente e configuração por cliente MCP. |
| [TOOLS.md](TOOLS.md) | As 43 tools expostas. |
| [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | Problemas comuns e soluções. |
| [MCP_VS_API.md](MCP_VS_API.md) | Quando usar o MCP no chat vs. chamar a API do n8n direto. |

---

## Localização no projeto

- **Código do MCP:** `mcp-n8n/`
  - `src/index.ts` – servidor MCP e registro das tools
  - `src/n8n-client.ts` – cliente HTTP da API n8n
- **Documentação:** `mcp-n8n/docs/` (esta pasta)
- **Configuração:** ver [SETUP.md](SETUP.md). Credenciais (`N8N_BASE_URL`, `N8N_API_KEY`) vão no ambiente do
  processo do MCP, nunca no repositório.

---

## Uso rápido

Com o MCP n8n conectado, no chat você pode pedir por exemplo:

- *"Lista os workflows do n8n"*
- *"Executa o workflow X no n8n"*
- *"Mostra os detalhes do workflow Y"*
- *"Cria um workflow no n8n com..."*

Para este fluxo (usar n8n a partir do chat), **recomenda-se usar o MCP**. Para scripts, CI/CD ou outros sistemas,
use a [API direta do n8n](MCP_VS_API.md).
