// web search via Tavily (docs.tavily.com)

import { WEB } from "../config";

export type SearchResult = { title: string; url: string; snippet: string };

// evals point this at a fake service
const searchUrl = () =>
  process.env.JIG_SEARCH_URL ?? "https://api.tavily.com/search";

export async function searchWeb(
  query: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const timeout = AbortSignal.timeout(WEB.timeoutMs);
  const res = await fetch(searchUrl(), {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ query, max_results: WEB.searchResults }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) {
    // error body: {"detail": {"error": "..."}}
    const body = (await res.json().catch(() => ({}))) as {
      detail?: { error?: string };
    };
    throw new Error(
      `search failed (HTTP ${res.status}): ${body.detail?.error ?? res.statusText}`,
    );
  }
  const data = (await res.json()) as {
    results?: { title?: string; url?: string; content?: string }[];
  };
  return (data.results ?? []).map((r) => ({
    title: r.title ?? "",
    url: r.url ?? "",
    snippet: (r.content ?? "").slice(0, WEB.snippetChars),
  }));
}
