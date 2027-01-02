// Hosted multi-tenancy: one Runtime (MindClient + kernel + tools) per signed-in MIND user, built from THAT
// user's own credentials. The server-wide MIND_API_KEY never reaches a user runtime.
import { DailyCostCap } from "../hosted.ts";
import { createRuntime } from "../runtime.ts";
import { CLOUD_ENV } from "../env.ts";
import type { Provider, Config, Runtime } from "../types.ts";
import type { SessionStore } from "../persist.ts";
import type { BootCache } from "../mind/boot-cache.ts";
import type { MindCredits } from "../provider/mind.ts";
import type { BotsContext } from "../bots/types.ts";
import { MindOAuth } from "./mind-auth.ts";
import { OWNER } from "./users.ts";
import type { TenantDirectory } from "./tenants.ts";
import type { EntryCodes, RuntimeAllowList } from "./provision.ts";
import type { Principal, UserStore } from "./users.ts";
import type { CoderGrant } from "../kernel/coder.ts";
import { fallbackSpeech } from "../voice/speech.ts";
import { hostedBrowserFor } from "../browser/remote.ts";
import { createHostedSimulatorTool, hostedSimRouterFor } from "../devices/simulator-hosted.ts";

export interface AuthContext {
  store: UserStore;
  /** Absent when OAuth is not configured; API-key sign-in works regardless. */
  oauth?: MindOAuth;
  /** DAEBOT_ALLOWED_USERS (lowercased); empty = any MIND account may sign in. */
  allowedUsers: string[];
  /** Usernames added at runtime by POST /auth/provision (persisted); unioned with allowedUsers. */
  runtimeAllow?: RuntimeAllowList;
  /** One-time sign-in codes minted by POST /auth/provision. */
  entryCodes?: EntryCodes;
  /** DAEBOT_PROVISION_TOKEN; unset = provisioning endpoint is off. */
  provisionToken?: string;
  /** The runtime a principal acts through. Owner -> the shared server-key runtime; user -> their own. */
  runtimeFor(p: Principal): Runtime;
  /** Drops a user's cached runtime (call after they sign in again with fresh credentials). */
  evict(uid: string): void;
  /** Use another valid key of the same user in place, keeping their runtime. false = no cached runtime (the caller evicts as before). */
  rekey?(uid: string, key: string): boolean;
  /** DAEBOT_BILLING=mind only: tier + credits cache shared with every provider, and the MIND key a principal's calls are billed to. */
  credits?: MindCredits;
  billingKey(p: Principal): string | undefined;
  /** MIND tenants the signed-in user owns (MIND's accounts API); powers the Switch account list. */
  tenants?: TenantDirectory;
  /** Live MIND API base the sign-in checks against. */
  mindBaseUrl: string;
  fetchImpl?: typeof fetch;
}

export interface HubOptions {
  baseCfg: Config;
  ownerRuntime: Runtime;
  store: UserStore;
  oauth?: MindOAuth;
  globalCap: DailyCostCap;
  userCapUsd: number;
  provider?: Provider;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Shared session store + boot cache: records carry the owning user id; the boot cache is keyed by the user's MIND key hash. */
  sessionStore?: SessionStore;
  bootCache?: BootCache;
  /** Set in mind billing mode. */
  credits?: MindCredits;
  /** Bots + settings dir and the late-bound bot bus (shared with the gateway). */
  bots?: BotsContext;
  /** MCP servers users connect from the web UI. */
  mcpConnect?: import("../mcpconnect/service.ts").McpConnectService;
  /** DAEBOT_UNCAPPED_USERS (lowercased MIND usernames): staff accounts with no Daebot USD caps (the owner's own companies). Tier is unchanged. */
  uncapped?: string[];
  /** DAEBOT_CODERS, parsed: lowercase MIND username to the GitHub repos that user may write to. Staff only; absent = nobody. */
  coders?: Map<string, CoderGrant>;
}

interface UserSlot { runtime: Runtime; key: string; refreshing?: Promise<boolean> }

/** Runtime members forwarded as they are (functions bound to the user's own runtime). */
export const FORWARDED_TOO = ["mediaOutput", "workflows", "lessons", "voteLesson", "archiveSession", "studioBrain", "studioGoals", "studioGoalsWire", "studioGoalsMerge", "mindUsername", "steer"] as const;
/** Runtime members a hosted user's runtime deliberately does not expose (they act on the machine Daebot runs on). */
export const LOCAL_ONLY = ["runDesktopTool", "refreshLocal"] as const;

export function createRuntimeHub(o: HubOptions): { runtimeFor(p: Principal): Runtime; userCap(uid: string): DailyCostCap; evict(uid: string): void; rekey(uid: string, key: string): boolean } {
  const runtimes = new Map<string, Runtime>(); // keyed by `${userId}:${tier}` so a tier change rebuilds
  const slots = new Map<string, UserSlot>(); // userId -> the live credential slot of their cached runtime (rekey swaps the key in place)
  const caps = new Map<string, DailyCostCap>();

  function userCap(uid: string): DailyCostCap {
    let c = caps.get(uid);
    if (!c) { c = new DailyCostCap(o.userCapUsd, o.now); c.label = "Your daily cost cap"; caps.set(uid, c); }
    return c;
  }

  // Rotate an OAuth key pair after MIND answered 401 (key revoked or rotated). One refresh in flight per user.
  function refresher(uid: string, slot: UserSlot): () => Promise<boolean> {
    return () => {
      if (slot.refreshing) return slot.refreshing;
      const run = (async () => {
        const c = o.store.creds(uid);
        if (!c || c.kind !== "oauth" || !c.refreshToken || !o.oauth) return false;
        try {
          const t = await o.oauth.refresh(c.refreshToken, c.clientId);
          o.store.setCreds(uid, { kind: "oauth", accessToken: t.accessToken, refreshToken: t.refreshToken ?? c.refreshToken, clientId: c.clientId });
          slot.key = t.accessToken;
          return true;
        } catch {
          return false;
        }
      })().finally(() => { slot.refreshing = undefined; });
      slot.refreshing = run;
      return run;
    };
  }

  function build(p: Principal): Runtime {
    // Admins, and the accounts named in DAEBOT_UNCAPPED_USERS, are exempt from BOTH caps. Uncapped staff keep the staff tier (no outward tools).
    const exempt = p.tier === "admin" || (o.uncapped ?? []).includes(p.username.trim().toLowerCase());
    const creds = o.store.creds(p.id);
    // No readable credentials: a runtime that fails closed (every session open is refused; the client signs in again).
    if (!creds) return { openSession: async () => { throw new Error("Your MIND sign-in expired. Sign in again."); }, listSessions: () => [] };
    const key = creds.kind === "key" ? creds.mindKey : creds.accessToken;
    const slot: UserSlot = { runtime: undefined as unknown as Runtime, key };
    slots.set(p.id, slot);
    // The user's own tenant: their key for everything (tools, boot, Agent Session sync). Never the server's key.
    const cfg: Config = { ...o.baseCfg, mindApiKey: key, mindSessionApiKey: "" };
    const inner = createRuntime(cfg, {
      provider: o.provider,
      fetchImpl: o.fetchImpl,
      credits: o.credits,
      store: o.sessionStore,
      bootCache: o.bootCache,
      bots: o.bots,
      mcpConnect: o.mcpConnect,
      owner: p.id,
      hosted: {
        dailyUsdCap: o.globalCap.capUsd,
        sharedCap: o.globalCap,
        // Admins are exempt from BOTH caps (so strangers can never lock them out); non-admin spend counts toward the global cap.
        exempt,
        // Learning (admin tier only, see runtime.ts) uses THIS user's client above and files their model under their MIND username.
        username: p.username,
        coder: p.tier === "staff" ? o.coders?.get(p.username.trim().toLowerCase()) : undefined,
        userCap: exempt ? undefined : userCap(p.id),
        now: o.now,
        persona: `You are Daebot (Dae), a personal agent for the MIND user "${p.username}". Their MIND is your memory and the only source of truth about their world; never assume it holds anything about anyone else.`,
        sourceKey: (surface) => `daebot-${surface}`,
        adminKey: o.baseCfg.mindApiKey || undefined,
        mindClient: { getKey: () => slot.key, onUnauthorized: creds.kind === "oauth" ? refresher(p.id, slot) : undefined },
        // The user's own isolated browser in the daebot-browser service (when this deployment has one) and the routed Simulator.
        browser: hostedBrowserFor(p.id),
        simulator: createHostedSimulatorTool(hostedSimRouterFor({ userId: p.id, admin: p.tier === "admin" })),
      },
    });
    // The tier is forced here: a caller can never open a session above the signed-in user's tier.
    slot.runtime = {
      openSession: (opts) => inner.openSession({ ...opts, identity: p.tier }),
      listSessions: () => inner.listSessions(),
      history: (id) => inner.history?.(id),
      bots: inner.bots,
      // Hiring proposals and the Studio's Approve / "Hire a team" (bot_manage as this user's own request).
      hiring: inner.hiring,
      ...(inner.botManage ? { botManage: (a: Record<string, unknown>) => inner.botManage!(a) } : {}),
      sessionInfo: (id) => inner.sessionInfo?.(id),
      settings: inner.settings,
      permissions: inner.permissions,
      suggestReplies: (id, signal) => inner.suggestReplies?.(id, signal) ?? Promise.resolve({ replies: [] }),
      recordSuggestionFeedback: (id, fb) => inner.recordSuggestionFeedback?.(id, fb) ?? false,
      openingBrief: (o) => inner.openingBrief?.(o) ?? Promise.resolve(undefined),
      spokenReply: (id, text, signal, onFirstSentence) => inner.spokenReply?.(id, text, signal, onFirstSentence) ?? Promise.resolve({ text: fallbackSpeech(text ?? ""), rewritten: false }),
      purgeBotSessions: (id) => inner.purgeBotSessions?.(id) ?? Promise.resolve(0),
      deleteSession: (id) => inner.deleteSession?.(id) ?? Promise.resolve(false),
      renameSession: (id, title) => inner.renameSession?.(id, title) ?? Promise.resolve(false),
      setPinned: (id, on) => inner.setPinned?.(id, on) ?? Promise.resolve(false),
      ownEnv: () => inner.ownEnv?.() ?? CLOUD_ENV,
      setHome: (id, env, by, at) => inner.setHome?.(id, env, by, at) ?? Promise.resolve(false),
      messageMeta: (id) => inner.messageMeta?.(id),
      historyWithMeta: (id) => inner.historyWithMeta?.(id),
      archiveInfo: (id) => inner.archiveInfo?.(id),
      historyArchive: (id, seg) => inner.historyArchive ? inner.historyArchive(id, seg) : Promise.resolve(undefined),
      appendVoiceTranscript: (id, lines) => inner.appendVoiceTranscript?.(id, lines) ?? Promise.resolve(false),
      messageText: (id, mid) => inner.messageText?.(id, mid),
      setUnread: (id, mid) => inner.setUnread?.(id, mid) ?? Promise.resolve("nosession"),
      reactMessage: (id, mid, emoji) => inner.reactMessage?.(id, mid, emoji) ?? Promise.resolve("nosession"),
      feedbackMessage: (id, mid, f) => inner.feedbackMessage?.(id, mid, f) ?? Promise.resolve("nosession"),
      photos: inner.photos,
      boardRows: () => inner.boardRows?.() ?? [],
      boardPut: (sid, t) => inner.boardPut?.(sid, t) ?? Promise.resolve(false),
      boardCancel: (sid, tid) => inner.boardCancel?.(sid, tid) ?? Promise.resolve("nosession" as const),
      boardDelete: (sid, tid) => inner.boardDelete?.(sid, tid) ?? Promise.resolve("nosession" as const),
      boardReview: (sid, tid, v) => inner.boardReview?.(sid, tid, v) ?? Promise.resolve("nosession" as const),
      boardClose: (sid, tid, a) => inner.boardClose?.(sid, tid, a) ?? Promise.resolve("nosession" as const),
      boardSync: () => inner.boardSync?.() ?? Promise.resolve(0),
      mindReconcile: (o) => inner.mindReconcile?.(o) ?? Promise.resolve(undefined),
      decisionDoc: (id) => inner.decisionDoc?.(id) ?? Promise.resolve(undefined),
      // Daebot Studio: every signed-in user gets their own office (before 11/17 only the owner's runtime forwarded these, so every
      // other account read "the studio is not available").
      ...(inner.studio ? { studio: (x: Parameters<NonNullable<Runtime["studio"]>>[0]) => inner.studio!(x) } : {}),
      ...(inner.studioRebuild ? { studioRebuild: () => inner.studioRebuild!() } : {}),
      // The Audit room and "Edit office": this user's own audit trail and layout.
      ...(inner.studioAudit ? { studioAudit: (q: Parameters<NonNullable<Runtime["studioAudit"]>>[0]) => inner.studioAudit!(q) } : {}),
      ...(inner.studioEdit ? { studioEdit: (e: Parameters<NonNullable<Runtime["studioEdit"]>>[0]) => inner.studioEdit!(e) } : {}),
      // Studio 7: this user's teammates (and their sync with the user's desktop), and the Live room's helpers and loops.
      ...(inner.studioPeople ? { studioPeople: (c?: Parameters<NonNullable<Runtime["studioPeople"]>>[0]) => inner.studioPeople!(c) } : {}),
      ...(inner.studioPeopleWire ? { studioPeopleWire: () => inner.studioPeopleWire!() } : {}),
      ...(inner.studioPeopleMerge ? { studioPeopleMerge: (rows: unknown) => inner.studioPeopleMerge!(rows) } : {}),
      ...(inner.studioLive ? { studioLive: () => inner.studioLive!() } : {}),
      ...(inner.team ? { team: (sid?: string) => inner.team!(sid) } : {}),
      ...(inner.routing ? { routing: () => inner.routing!() } : {}),
      ...(inner.botBoardRows ? { botBoardRows: (id: string) => inner.botBoardRows!(id) } : {}),
      // The Studio Projects board (gateway/work.ts): this user's own MIND, with this user's own key (the inner runtime's client).
      ...(inner.mindRest ? { mindRest: inner.mindRest } : {}),
    };
    // Members the gateway reads off a signed-in user's runtime that the list above does not spell out. Before Dec 5 2026 these were
    // missing, so every hosted user got 404 for their own videos ("This video is no longer available"), an empty Workflows tab, and no
    // lessons, Brain or Goals room. test/core/user-runtime.test.ts fails when a new Runtime member is neither forwarded nor in LOCAL_ONLY.
    const fwd = slot.runtime as unknown as Record<string, unknown>;
    const src = inner as unknown as Record<string, unknown>;
    for (const k of FORWARDED_TOO) {
      const v = src[k];
      if (v === undefined || fwd[k] !== undefined) continue;
      fwd[k] = typeof v === "function" ? (...a: unknown[]) => (v as (...x: unknown[]) => unknown).apply(inner, a) : v;
    }
    return slot.runtime;
  }

  return {
    runtimeFor(p) {
      if (p.owner) return o.ownerRuntime;
      const ck = `${p.id}:${p.tier}`;
      const live = runtimes.get(ck);
      if (live) return live;
      const rt = build(p);
      // Only cache a runtime that has credentials (otherwise the next sign-in must build a fresh one).
      if (o.store.creds(p.id)) runtimes.set(ck, rt);
      return rt;
    },
    userCap,
    evict(uid) { slots.delete(uid); for (const k of [...runtimes.keys()]) if (k.startsWith(`${uid}:`)) runtimes.delete(k); },
    // Another valid key of the SAME user (a second desktop, a re-issued key): use it from now on without throwing the runtime away.
    // Evicting here rebuilt the user's whole workspace (caches, live sessions) on every request when two devices sync with different keys.
    rekey(uid, key) {
      const s = slots.get(uid);
      if (!s || ![...runtimes.keys()].some((k) => k.startsWith(`${uid}:`))) return false;
      s.key = key;
      return true;
    },
  };
}

export { OWNER };
