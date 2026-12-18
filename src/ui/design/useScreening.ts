import { useState, useEffect } from 'react';
import type { Screening } from '../../model/design';
import type { Project } from '../../model/types';
import { type Candidate } from '../../engine/sizing';

// Project snapshots are immutable. Never reuse a result after a model or load edit.
const cache = new WeakMap<Project, Map<string, Candidate[]>>();
interface Progress {
  job: Screening;
  done: number;
  error?: string;
}

export function useScreening(project: Project, id: string, job: Screening | null) {
  const [progress, setProgress] = useState<Progress>();
  const rows = cache.get(project)?.get(id);
  useEffect(() => {
    if (!job || rows) return;
    let worker: Worker | undefined;
    const fail = () => {
      worker?.terminate();
      setProgress({ job, done: 0, error: 'Section search stopped. Reload Design to retry. No partial results were used.' });
    };
    try {
      worker = new Worker(new URL('./screen.worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.onmessage = ({ data }: MessageEvent<{ rows?: Candidate[]; done?: number }>) => {
        if (data.rows) {
          const saved = cache.get(project) ?? new Map<string, Candidate[]>();
          saved.set(id, data.rows);
          cache.set(project, saved);
          worker?.terminate();
        }
        setProgress({ job, done: data.done ?? 0 });
      };
      worker.postMessage(job);
    } catch {
      fail();
    }
    return () => worker?.terminate();
  }, [project, id, job, rows]);
  return { rows, done: progress?.job === job ? progress.done : 0, error: progress?.job === job ? progress.error : undefined };
}
