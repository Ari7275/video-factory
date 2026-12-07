import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { JobDto, JobEvent } from '@vf/contracts';
import { api } from './api';

export type LogLine = Extract<JobEvent, { type: 'log' }>;

/** Live job state and logs via Server-Sent Events, with an initial log backfill. */
export function useJobStream(jobId: string | null | undefined, projectId: string) {
  const [job, setJob] = useState<JobDto | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [connected, setConnected] = useState(false);
  const qc = useQueryClient();
  const lastStatus = useRef<string | null>(null);

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    setLogs([]);
    setJob(null);
    api.jobLogs(jobId).then((l) => !cancelled && setLogs(l.filter((x) => x.message !== 'heartbeat')));
    const es = new EventSource(`/api/jobs/${jobId}/events`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (msg) => {
      const ev = JSON.parse(msg.data) as JobEvent;
      if (ev.type === 'log') {
        if (ev.message === 'heartbeat') return;
        setLogs((prev) => (prev.length > 3000 ? [...prev.slice(-2000), ev] : [...prev, ev]));
      } else {
        setJob(ev.job);
        if (lastStatus.current !== ev.job.status) {
          lastStatus.current = ev.job.status;
          void qc.invalidateQueries({ queryKey: ['project', projectId] });
          void qc.invalidateQueries({ queryKey: ['projects'] });
        }
      }
    };
    return () => {
      cancelled = true;
      es.close();
    };
  }, [jobId, projectId, qc]);

  return { job, logs, connected };
}
