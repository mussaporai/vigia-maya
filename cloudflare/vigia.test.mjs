// Rodar: node --test   (não acessa a internet nem manda aviso de verdade)
import test from "node:test";
import assert from "node:assert/strict";
import vigia from "./worker.js";

async function rodada({ whatsapp, estado = "ok", ntfy }) {
  const kv = new Map([["estado", estado]]), avisos = [], conferidas = [];
  const fetchReal = globalThis.fetch, relogio = globalThis.setTimeout;
  globalThis.setTimeout = (f) => relogio(f, 0);
  globalThis.fetch = async (url, op = {}) => {
    if (String(url).startsWith("https://ntfy.sh")) {
      const status = ntfy.length > 1 ? ntfy.shift() : ntfy[0];
      avisos.push({ status, titulo: JSON.parse(op.body).title });
      return new Response("{}", { status });
    }
    conferidas.push({ url: String(url), op });
    return String(url).includes("/health")
      ? Response.json({ checks: { db: true, redis: true } })
      : Response.json({ whatsapp }, { status: whatsapp === "open" ? 200 : 503 });
  };
  const env = { NTFY_TOPICO: "canal-de-teste", VIGIA_MAYA: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v) } };
  let tarefa;
  try {
    await vigia.scheduled({}, env, { waitUntil: (p) => { tarefa = p; } });
    await tarefa.catch(() => {}); // falha de aviso aparece no log da Cloudflare
  } finally { globalThis.fetch = fetchReal; globalThis.setTimeout = relogio; }
  return { kv, avisos, conferidas };
}

test("confere sempre ao vivo, sem cópia guardada", async () => {
  const { conferidas } = await rodada({ whatsapp: "open", ntfy: [200] });
  for (const c of conferidas) {
    assert.match(c.url, /\?vigia=\d+$/);
    assert.equal(c.op.cache, "no-store");
    assert.equal(c.op.cf, undefined);
  }
});

test("ntfy recusa (429) e depois aceita: o aviso sai na mesma rodada", async () => {
  const { kv, avisos } = await rodada({ whatsapp: "close", ntfy: [429, 429, 200] });
  assert.deepEqual(avisos.map((a) => a.status), [429, 429, 200]);
  assert.match(kv.get("estado"), /^fora:/);
});

test("ntfy recusa sempre: fica registrado e a próxima rodada tenta de novo", async () => {
  const { kv } = await rodada({ whatsapp: "close", ntfy: [429] });
  assert.equal(kv.get("estado"), "ok");
  assert.match(kv.get("ultimo_aviso"), /FALHOU.*429/);
});

test("queda já avisada há pouco não repete aviso", async () => {
  const { avisos } = await rodada({ whatsapp: "close", estado: `fora:${Date.now()}`, ntfy: [200] });
  assert.equal(avisos.length, 0);
});
