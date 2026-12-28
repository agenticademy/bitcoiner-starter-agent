// Long-running work on a node (downloads, builds, starts and stops), which the page shows as it goes.

/** service → { action, startedAt, line, done, error }. One job per node at a time: see idle() in nodes.js. */
export const jobs = new Map();

export function startJob(services, action, work) {
  const job = { action, startedAt: Date.now(), line: '', done: false, error: null };
  for (const s of [services].flat()) jobs.set(s, job);
  job.promise = work((line) => { job.line = line.slice(0, 200); }).then(
    (r) => { job.done = true; job.endedAt = Date.now(); if (r?.error) job.error = r.error; return job; },
    (e) => { job.done = true; job.endedAt = Date.now(); job.error = e.message; return job; },
  );
  return job;
}
