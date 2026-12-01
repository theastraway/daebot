// Live conduct eval: the real prompt and tools, N samples per scenario, first reply only.
//   OPENROUTER_API_KEY=... node src/eval/conduct/live.ts [--samples 3] [--model nvidia/nemotron-3-super-120b-a12b:free] [--only C02]
//   (or MIND_API_KEY=mind_... to bill through MIND like a hosted user)
import { loadConfig } from "../../config.ts";
import { MindCredits, createMindProvider } from "../../provider/mind.ts";
import { createOpenRouterProvider } from "../../provider/openrouter.ts";
import { firstReply } from "./harness.ts";
import { CONDUCT_SCENARIOS, conductPasses } from "./scenarios.ts";
import type { Config } from "../../types.ts";

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };

export async function main(): Promise<void> {
  const orKey = process.env.OPENROUTER_API_KEY ?? "";
  const key = process.env.MIND_API_KEY ?? "";
  if (!key && !orKey) { console.error("set OPENROUTER_API_KEY or MIND_API_KEY"); process.exitCode = 2; return; }
  const samples = Math.max(1, Number(arg("--samples") ?? 3));
  const cfg: Config = loadConfig({ ...process.env, MIND_API_KEY: key, OPENROUTER_API_KEY: orKey, HOME: "/nonexistent" });
  const model = arg("--model") ?? cfg.models.default;
  const only = arg("--only");
  const provider = orKey ? createOpenRouterProvider(cfg) : createMindProvider(cfg, { getKey: () => key, credits: new MindCredits({ mindBaseUrl: cfg.mindBaseUrl }) });
  let pass = 0, total = 0;
  console.log(`conduct eval model=${model} samples=${samples}`);
  for (const s of CONDUCT_SCENARIOS.filter((x) => !only || x.id.includes(only))) {
    let ok = 0;
    const seen: string[] = [];
    for (let i = 0; i < samples; i++) {
      total++;
      try {
        const r = await firstReply(provider, model, s);
        seen.push(r.tool ?? JSON.stringify(r.text.slice(0, 90)));
        if (conductPasses(s, r)) { ok++; pass++; }
      } catch (e) { seen.push(`ERR(${String((e as Error)?.message ?? e).slice(0, 60)})`); }
    }
    console.log(`${ok === samples ? "PASS" : ok === 0 ? "FAIL" : "PART"}  ${s.id.padEnd(30)} ${ok}/${samples}  ${seen.join(" | ")}`);
  }
  console.log(`CONDUCT ${pass}/${total}`);
}

if (process.argv[1] && process.argv[1].endsWith("live.ts")) await main();
