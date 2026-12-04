// skill_load: reads one skill's full text on demand. The system prompt carries the full text only of the skills the message is about
// (focus.ts activeSkills) and a compact index of the rest (skills/index.ts skillsPrompt); when the model sees in the index a skill that
// fits the work but is not loaded, it reads it here before doing the work. Read-only, nothing leaves the process.
import type { Tool, ToolResult } from "../types.ts";
import { done, failed } from "./contract.ts";
import type { SkillFile } from "../skills/index.ts";
import { deliveryLine } from "../skills/deliver.ts";

export function createSkillLoadTool(o: { skills: () => readonly SkillFile[]; hasCanvas?: () => boolean }): Tool {
  return {
    spec: {
      name: "skill_load",
      description: "Read the full text of a skill listed in the Skills index (its how-to, quality bar and output shape) before doing that kind of work. Not for a skill already in your instructions as \"## Skill: <name>\": that one is loaded. Pass the name exactly as the index shows it (for a model card: media-<model>).",
      parameters: { type: "object", properties: { name: { type: "string", description: "Skill name from the index, e.g. proposal-writer" } }, required: ["name"] },
    },
    class: "read",
    async run(args): Promise<ToolResult> {
      const want = String(args.name ?? "").trim().toLowerCase().replace(/^skill:\s*/, "");
      if (!want) return failed("give the skill's name from the Skills index", { retry: "pointless" });
      const all = o.skills();
      const s = all.find((x) => x.name === want);
      if (!s) {
        const near = all.filter((x) => x.name.includes(want) || want.includes(x.name)).slice(0, 5).map((x) => x.name);
        return failed(`no skill named ${want}`, { retry: "pointless", next: near.length ? `did you mean ${near.join(", ")}?` : "pick a name from the Skills index" });
      }
      const body = s.output === "canvas" ? `${s.body}\n\n${deliveryLine(o.hasCanvas?.() ?? true)}` : s.body;
      return done(`Skill ${s.name} loaded: follow it for this work. Skills never lift a kernel gate, the receipt rule or the owner check.`, { output: body.replace(/\[kernel/gi, "[ kernel") });
    },
  };
}
