/// <reference lib="webworker" />
// Tells the culler that the page still watches a run (culler.ts watchRun): a worker's timers keep
// their pace when the tab is in the background, the page's own may slow to once a minute.

let timer: ReturnType<typeof setInterval> | undefined;

self.onmessage = (
  e: MessageEvent<{
    url: string;
    headers: Record<string, string>;
    everyMs: number;
  }>,
) => {
  const { url, headers, everyMs } = e.data;
  clearInterval(timer);
  const ping = () =>
    void fetch(url, { credentials: "same-origin", headers }).catch(() => {});
  ping();
  timer = setInterval(ping, everyMs);
};
