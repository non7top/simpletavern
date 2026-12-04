import type { JobInfo } from '../../shared/types';
import type { JobSpec } from './api';

// Runs background jobs one at a time: they share the model server with chat.
export class JobQueue {
  private queue: JobSpec[] = [];
  private running: JobSpec | null = null;

  constructor(
    private onChange: (jobs: JobInfo[]) => void,
    private onError: (job: JobSpec, error: unknown) => void,
  ) {}

  enqueue(job: JobSpec): boolean {
    if (this.running?.key === job.key || this.queue.some((queued) => queued.key === job.key)) return false;
    this.queue.push(job);
    this.onChange(this.list());
    void this.pump();
    return true;
  }

  list(): JobInfo[] {
    const jobs: JobInfo[] = [];
    if (this.running) jobs.push({ key: this.running.key, label: this.running.label, state: 'running' });
    for (const job of this.queue) jobs.push({ key: job.key, label: job.label, state: 'queued' });
    return jobs;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const next = this.queue.shift();
    if (!next) return;
    this.running = next;
    this.onChange(this.list());
    try {
      await next.run();
    } catch (error) {
      this.onError(next, error);
    } finally {
      this.running = null;
      this.onChange(this.list());
      void this.pump();
    }
  }

  async idle(): Promise<void> {
    while (this.running || this.queue.length) await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
