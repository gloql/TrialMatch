"use client";

import { useEffect, useRef, useState } from "react";
import type { PatientProfile } from "@/lib/profile";
import type { TrialMatch } from "@/lib/match";

interface ChatMsg {
  role: "user" | "assistant";
  content: string;
}

interface UsageStat {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

const INITIAL_GREETING: ChatMsg = {
  role: "assistant",
  content:
    "Hi — I'm TrialMatch. I'll ask you a few questions about your health and where you live, then search ClinicalTrials.gov for studies you may qualify for.\n\nThis is informational only, not medical advice. Please confirm any trial with your doctor and the study coordinator.\n\nTo get started: how old are you?",
};

export default function Home() {
  const [messages, setMessages] = useState<ChatMsg[]>([INITIAL_GREETING]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState<PatientProfile>({});
  const [matches, setMatches] = useState<TrialMatch[] | null>(null);
  const [matchSummary, setMatchSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastUsage, setLastUsage] = useState<UsageStat | null>(null);
  const [usageHistory, setUsageHistory] = useState<UsageStat[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, loading]);

  async function send() {
    const text = input.trim();
    if (!text || loading) return;
    setInput("");
    setError(null);
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: next, profile }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setMessages((m) => [...m, { role: "assistant", content: data.reply }]);
      if (data.profile) setProfile(data.profile);
      if (data.matches) setMatches(data.matches);
      if (data.matchSummary) setMatchSummary(data.matchSummary);
      if (data.usage) {
        setLastUsage(data.usage);
        setUsageHistory((h) => [...h, data.usage]);
      }
    } catch (e: any) {
      setError(e.message ?? "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  function reset() {
    setMessages([INITIAL_GREETING]);
    setProfile({});
    setMatches(null);
    setMatchSummary(null);
    setError(null);
    setLastUsage(null);
    setUsageHistory([]);
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="bg-stone-900 text-stone-100">
        <div className="max-w-5xl mx-auto px-4 py-4 sm:px-6 sm:py-5 flex items-center justify-between">
          <div>
            <h1 className="text-lg sm:text-xl font-semibold tracking-tight">
              TrialMatch
            </h1>
            <p className="text-xs text-stone-400">
              Find clinical trials you may qualify for · ClinicalTrials.gov
            </p>
          </div>
          <button
            onClick={reset}
            className="text-xs text-stone-300 hover:text-white px-3 py-1.5 rounded-md ring-1 ring-stone-700 hover:ring-stone-500"
          >
            New session
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 grid lg:grid-cols-[1fr_320px] gap-4 sm:gap-6">
        {/* Chat */}
        <section className="bg-white rounded-2xl ring-1 ring-stone-200 shadow-sm flex flex-col min-h-[60vh] lg:h-[calc(100vh-9rem)]">
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4"
          >
            {messages.map((m, i) => (
              <Bubble key={i} role={m.role} text={m.content} />
            ))}
            {loading && (
              <div className="text-stone-400 text-sm italic">Thinking…</div>
            )}
            {matches && matches.length > 0 && (
              <MatchesList matches={matches} summary={matchSummary} />
            )}
            {error && (
              <div className="rounded-lg bg-red-50 ring-1 ring-red-200 text-red-700 text-sm px-3 py-2">
                {error}
              </div>
            )}
          </div>
          {lastUsage && (
            <UsageStrip last={lastUsage} history={usageHistory} />
          )}
          <div className="border-t border-stone-200 p-3 sm:p-4">
            <div className="flex gap-2 items-end">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Type your answer…"
                rows={1}
                className="flex-1 resize-none rounded-xl ring-1 ring-stone-300 focus:ring-stone-900 focus:outline-none px-3 py-2 text-sm bg-stone-50"
              />
              <button
                onClick={send}
                disabled={loading || !input.trim()}
                className="bg-stone-900 text-white text-sm font-medium px-4 py-2 rounded-xl disabled:opacity-40 active:bg-stone-800"
              >
                Send
              </button>
            </div>
            <p className="text-[11px] text-stone-400 mt-2 px-1">
              Informational only — not medical advice. Always confirm with your
              physician and the study team.
            </p>
          </div>
        </section>

        {/* Profile sidebar */}
        <aside className="hidden lg:block">
          <ProfileCard profile={profile} />
        </aside>
      </main>
    </div>
  );
}

function Bubble({ role, text }: { role: "user" | "assistant"; text: string }) {
  const isUser = role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap text-sm leading-relaxed px-3.5 py-2.5 rounded-2xl ${
          isUser
            ? "bg-stone-900 text-white rounded-br-sm"
            : "bg-stone-100 text-stone-900 rounded-bl-sm ring-1 ring-stone-200"
        }`}
      >
        {text}
      </div>
    </div>
  );
}

function ProfileCard({ profile }: { profile: PatientProfile }) {
  const entries = Object.entries(profile).filter(
    ([, v]) => v != null && v !== "" && !(Array.isArray(v) && v.length === 0)
  );
  return (
    <div className="bg-white rounded-2xl ring-1 ring-stone-200 shadow-sm p-4 sticky top-4">
      <div className="text-xs font-semibold uppercase tracking-wider text-stone-400 mb-3">
        Your profile
      </div>
      {entries.length === 0 ? (
        <p className="text-sm text-stone-500">
          As you answer, I'll fill this in.
        </p>
      ) : (
        <dl className="space-y-2">
          {entries.map(([k, v]) => (
            <div key={k}>
              <dt className="text-[11px] uppercase tracking-wider text-stone-400">
                {humanize(k)}
              </dt>
              <dd className="text-sm text-stone-800">
                {Array.isArray(v) ? v.join(", ") : String(v)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function MatchesList({
  matches,
  summary,
}: {
  matches: TrialMatch[];
  summary: string | null;
}) {
  return (
    <div className="space-y-3 pt-2">
      {summary && (
        <div className="rounded-xl bg-amber-50 ring-1 ring-amber-200 px-4 py-3 text-sm text-amber-900">
          {summary}
        </div>
      )}
      {matches.map((m) => (
        <article
          key={m.trial.nctId}
          className="rounded-xl ring-1 ring-stone-200 bg-white overflow-hidden"
        >
          <header className="bg-stone-900 text-stone-100 px-4 py-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-stone-400">
                {m.trial.nctId} · {m.trial.phase || "Phase n/a"} ·{" "}
                {m.trial.status}
              </div>
              <h3 className="text-sm font-semibold leading-snug mt-0.5">
                {m.trial.title}
              </h3>
            </div>
            <ConfidenceBadge confidence={m.confidence} />
          </header>
          <div className="p-4 space-y-3 text-sm">
            {m.distanceNote && (
              <div className="text-stone-600 text-xs">{m.distanceNote}</div>
            )}
            {m.reasons.length > 0 && (
              <Section label="Why it could fit" tone="good">
                <ul className="list-disc list-inside space-y-1">
                  {m.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </Section>
            )}
            {m.concerns.length > 0 && (
              <Section label="Verify with the study team" tone="warn">
                <ul className="list-disc list-inside space-y-1">
                  {m.concerns.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </Section>
            )}
            {m.trial.locations.length > 0 && (
              <Section label="Locations (nearest first)" tone="neutral">
                <ul className="space-y-0.5 text-stone-700">
                  {m.trial.locations.slice(0, 4).map((l, i) => (
                    <li key={i} className="flex items-baseline gap-2">
                      <span className="flex-1 min-w-0">
                        {[l.facility, l.city, l.state, l.country]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {typeof l.miles === "number" && (
                        <span className="shrink-0 text-[11px] tabular-nums text-stone-500 font-mono">
                          {l.miles} mi
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {m.trial.contacts.length > 0 && (
              <Section label="Contact" tone="neutral">
                {m.trial.contacts.map((c, i) => (
                  <div key={i} className="text-stone-700">
                    {c.name}
                    {c.email && (
                      <>
                        {" · "}
                        <a
                          href={`mailto:${c.email}`}
                          className="underline hover:text-stone-900"
                        >
                          {c.email}
                        </a>
                      </>
                    )}
                    {c.phone && <> · {c.phone}</>}
                  </div>
                ))}
              </Section>
            )}
            <a
              href={m.trial.url}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-xs font-medium text-stone-900 underline hover:no-underline"
            >
              View on ClinicalTrials.gov ↗
            </a>
          </div>
        </article>
      ))}
    </div>
  );
}

function Section({
  label,
  tone,
  children,
}: {
  label: string;
  tone: "good" | "warn" | "neutral";
  children: React.ReactNode;
}) {
  const toneCls =
    tone === "good"
      ? "text-emerald-700"
      : tone === "warn"
      ? "text-amber-700"
      : "text-stone-500";
  return (
    <div>
      <div
        className={`text-[11px] uppercase tracking-wider font-semibold mb-1 ${toneCls}`}
      >
        {label}
      </div>
      <div className="text-stone-800 text-sm">{children}</div>
    </div>
  );
}

function ConfidenceBadge({
  confidence,
}: {
  confidence: TrialMatch["confidence"];
}) {
  const map: Record<TrialMatch["confidence"], { label: string; cls: string }> =
    {
      likely: {
        label: "Likely eligible",
        cls: "bg-emerald-500/20 text-emerald-200 ring-emerald-400/30",
      },
      possible: {
        label: "Possibly eligible",
        cls: "bg-amber-500/20 text-amber-200 ring-amber-400/30",
      },
      uncertain: {
        label: "Uncertain",
        cls: "bg-stone-500/20 text-stone-200 ring-stone-400/30",
      },
      unlikely: {
        label: "Unlikely",
        cls: "bg-red-500/20 text-red-200 ring-red-400/30",
      },
    };
  const { label, cls } = map[confidence];
  return (
    <span
      className={`shrink-0 text-[11px] font-medium px-2 py-1 rounded-md ring-1 ring-inset ${cls}`}
    >
      {label}
    </span>
  );
}

function UsageStrip({
  last,
  history,
}: {
  last: UsageStat;
  history: UsageStat[];
}) {
  const cached = last.cache_read_input_tokens ?? 0;
  const created = last.cache_creation_input_tokens ?? 0;
  // Effective billed input: full-rate input + 10% of cache reads + cache creation (full rate)
  const effective = Math.round(last.input_tokens + cached * 0.1 + created);
  const totalEffective = history.reduce((sum, u) => {
    const c = u.cache_read_input_tokens ?? 0;
    const cr = u.cache_creation_input_tokens ?? 0;
    return sum + Math.round(u.input_tokens + c * 0.1 + cr);
  }, 0);
  return (
    <div className="border-t border-stone-200 bg-stone-50 px-3 sm:px-4 py-2 text-[11px] text-stone-500 flex flex-wrap gap-x-4 gap-y-1 font-mono">
      <span>turn {history.length}</span>
      <span>in: {last.input_tokens}</span>
      <span title="cache read at 10% rate">
        cache_r: {cached}
      </span>
      {created > 0 && <span>cache_w: {created}</span>}
      <span>out: {last.output_tokens}</span>
      <span className="text-stone-700 font-semibold">
        billed≈{effective}
      </span>
      <span>total≈{totalEffective}</span>
    </div>
  );
}

function humanize(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (s) => s.toUpperCase())
    .trim();
}
