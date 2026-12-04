/**
 * Arranque: garante o esquema (se a base estiver vazia), índices de pesquisa
 * e dados iniciais (idempotente). Corre uma vez por processo, na primeira
 * chamada à API ou a uma página.
 */
import { db, pool } from "@/db";
import * as schema from "@/db/schema";
import { sql } from "drizzle-orm";
import { ensureSeeded } from "@/db/seed";

let ready: Promise<void> | null = null;

async function tableExists(name: string): Promise<boolean> {
  const res = await db.execute(sql`SELECT to_regclass(${`public.${name}`}) AS t`);
  return Boolean((res.rows[0] as { t: string | null } | undefined)?.t);
}

/**
 * Rede de segurança: se a base de dados estiver vazia (por exemplo, num novo
 * ambiente), aplica o esquema a partir de src/db/schema.ts. Em produção, o
 * procedimento recomendado continua a ser `npx drizzle-kit push`.
 */
async function ensureSchema(): Promise<void> {
  if (await tableExists("users")) return;
  console.log("[bootstrap] esquema em falta — a aplicar o esquema a partir de src/db/schema.ts");
  const { generateDrizzleJson, generateMigration } = await import("drizzle-kit/api");
  const current = generateDrizzleJson(schema as unknown as Record<string, unknown>);
  const empty = { ...current, tables: {}, enums: {} };
  const statements = await generateMigration(empty as any, current as any);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const statement of statements) await client.query(statement);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
  console.log(`[bootstrap] esquema aplicado (${statements.length} instruções)`);
}

async function run(): Promise<void> {
  await ensureSchema();
  // Índice GIN para a pesquisa textual usada pelo RAG (expressão idêntica à das consultas).
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS document_pages_tsv_idx ON document_pages USING GIN (to_tsvector('simple', content))`,
  );
  await ensureSeeded();
}

export async function ensureReady(): Promise<void> {
  if (!ready) {
    ready = run().catch((e) => {
      console.error("[bootstrap] falha na inicialização:", e);
      ready = null;
      throw e;
    });
  }
  return ready;
}
