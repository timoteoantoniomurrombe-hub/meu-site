import "dotenv/config";
import { ensureReady } from "../src/server/bootstrap";
import { retrieve, ocrImage } from "../src/server/ai/rag";
import { readFile } from "node:fs/promises";

async function main() {
  await ensureReady();
  console.log("seed ok");
  const hits = await retrieve("como resolver equações do segundo grau e o que é o discriminante");
  console.log("hits:", hits.length);
  for (const h of hits) console.log(" -", h.title, "p.", h.page, "score", h.score);
  const bio = await retrieve("fotossíntese fases", { subjectId: undefined });
  console.log("bio hits:", bio.length, bio[0]?.title);
  try {
    const buf = await readFile("public/images/educa-ia.jpg");
    const t0 = Date.now();
    const text = await ocrImage(buf);
    console.log("ocr ok in", Date.now() - t0, "ms; chars:", text.length, JSON.stringify(text.slice(0, 80)));
  } catch (e) {
    console.log("ocr failed:", (e as Error).message);
  }
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
