// Builds the REAL MIND Cloud system prompt and tool list for a turn sent from the Daebot desktop app (desktop_* relay tools included), sends the
// scenario's conversation and returns the model's first reply. Nothing is executed.
import { composeSystemPrompt } from "../../runtime.ts";
import { createBuiltinTools } from "../../tools/index.ts";
import { createComputerTool } from "../../tools/computer.ts";
import { createDesktopRelayTools } from "../../tools/desktop-relay.ts";
import { filterHostedTools } from "../../hosted.ts";
import { createMindTools } from "../../mind/tools.ts";
import type { Message, MindClient, Provider, StreamEvent, Tool, ToolCall, ToolSpec } from "../../types.ts";
import type { ConductScenario } from "./scenarios.ts";

/** What a MIND Cloud turn offers: the hosted list, plus desktop_* when the desktop app sent it. */
export function cloudTools(desktop: boolean): Tool[] {
  const client = {} as MindClient;
  const builtin = createBuiltinTools({ computer: false, app: false });
  const hostedList = filterHostedTools([...builtin, ...createMindTools({ home: "main", roster: () => [], clientFor: () => client }, { user: "danielle" })]);
  return desktop ? [...hostedList, ...createDesktopRelayTools([...builtin, createComputerTool(undefined, undefined, { platform: "darwin", native: false })])] : hostedList;
}

export function conductPrompt(tools: Tool[], desktop: boolean): string {
  return composeSystemPrompt({
    tier: "admin", bootContext: "", surface: "desktop", cwd: "/opt/render/project/src/agent", model: "nvidia/nemotron-3-super-120b-a12b:free",
    toolNames: tools.map((t) => t.spec.name), desktop,
  } as Parameters<typeof composeSystemPrompt>[0]);
}

/** The model's first ACTION: a MIND lookup first (the MIND-first rule) is answered "nothing stored" and the next step is read, up to 3 steps. */
export async function firstReply(provider: Provider, model: string, s: ConductScenario): Promise<{ tool?: string; text: string }> {
  const tools = cloudTools(s.desktop);
  const specs: ToolSpec[] = tools.map((t) => t.spec);
  const messages: Message[] = [{ role: "system", content: conductPrompt(tools, s.desktop) }, ...s.messages];
  for (let step = 0; step < 3; step++) {
    let text = "";
    const calls: ToolCall[] = [];
    for await (const ev of provider.stream({ model, pinModel: true, tools: specs, messages }) as AsyncIterable<StreamEvent>) {
      if (ev.type === "text") text += ev.delta;
      if (ev.type === "toolCall") calls.push(ev.call);
    }
    const action = calls.find((c) => !c.name.startsWith("mind_"));
    if (action || !calls.length) return { tool: action?.name, text };
    messages.push({ role: "assistant", content: text, toolCalls: calls });
    for (const c of calls) messages.push({ role: "tool", toolCallId: c.id, name: c.name, content: "[#c" + (step + 1) + "] no context, nothing stored" });
  }
  return { text: "" };
}
