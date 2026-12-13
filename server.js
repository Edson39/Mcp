import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = process.env.PORT || 3000;
// Defina WEBHOOK_TOKEN nas variáveis de ambiente da hospedagem
const WEBHOOK_TOKEN = process.env.WEBHOOK_TOKEN || "troque-este-token";

// Armazenamento em memória (troque por banco de dados depois)
// reunioes: id -> { id, titulo, inicio, trechos: [{ quem, texto, hora }] }
const reunioes = new Map();

function textoDaReuniao(r) {
  return r.trechos.map((t) => `[${t.hora}] ${t.quem}: ${t.texto}`).join("\n");
}

function criarServidor() {
  const server = new McpServer({ name: "meet-conector", version: "0.1.0" });

  server.registerTool(
    "listar_reunioes",
    { description: "Lista as reuniões do Google Meet já capturadas." },
    async () => {
      const lista = [...reunioes.values()].map(
        (r) => `${r.id} | ${r.titulo} | ${r.inicio} | ${r.trechos.length} trechos`
      );
      return {
        content: [{ type: "text", text: lista.join("\n") || "Nenhuma reunião ainda." }],
      };
    }
  );

  server.registerTool(
    "buscar_transcricao",
    {
      description: "Retorna a transcrição completa de uma reunião pelo id.",
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      const r = reunioes.get(id);
      if (!r) return { content: [{ type: "text", text: "Reunião não encontrada." }], isError: true };
      return { content: [{ type: "text", text: textoDaReuniao(r) || "(sem texto ainda)" }] };
    }
  );

  server.registerTool(
    "buscar_no_texto",
    {
      description: "Procura uma palavra ou frase nas transcrições de todas as reuniões.",
      inputSchema: { termo: z.string() },
    },
    async ({ termo }) => {
      const achados = [];
      for (const r of reunioes.values())
        for (const t of r.trechos)
          if (t.texto.toLowerCase().includes(termo.toLowerCase()))
            achados.push(`${r.titulo} [${t.hora}] ${t.quem}: ${t.texto}`);
      return { content: [{ type: "text", text: achados.join("\n") || "Nada encontrado." }] };
    }
  );

  return server;
}

const app = express();
app.use(express.json());

// Endpoint MCP (modo stateless)
app.post("/mcp", async (req, res) => {
  const server = criarServidor();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.get("/mcp", (_req, res) => res.status(405).send("Método não permitido"));
app.delete("/mcp", (_req, res) => res.status(405).send("Método não permitido"));

// O bot que entra no Meet manda os trechos transcritos para cá
// POST /webhook/transcricao  Authorization: Bearer <WEBHOOK_TOKEN>
// corpo: { "reuniao_id": "abc", "titulo": "Daily", "quem": "Ana", "texto": "Bom dia", "hora": "10:01" }
app.post("/webhook/transcricao", (req, res) => {
  if (req.headers.authorization !== `Bearer ${WEBHOOK_TOKEN}`)
    return res.status(401).json({ erro: "não autorizado" });
  const { reuniao_id, titulo, quem, texto, hora } = req.body || {};
  if (!reuniao_id || !texto) return res.status(400).json({ erro: "reuniao_id e texto são obrigatórios" });
  if (!reunioes.has(reuniao_id))
    reunioes.set(reuniao_id, {
      id: reuniao_id,
      titulo: titulo || reuniao_id,
      inicio: new Date().toISOString(),
      trechos: [],
    });
  reunioes.get(reuniao_id).trechos.push({
    quem: quem || "Desconhecido",
    texto,
    hora: hora || new Date().toLocaleTimeString("pt-BR"),
  });
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`Servidor MCP em http://localhost:${PORT}/mcp`));
