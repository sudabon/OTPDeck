import { isOwnSender, type PrintJob, type PrintJobResponse } from '../messaging/types';
export function createPrintJobs() {
  const jobs = new Map<
    string,
    { job: PrintJob; expires: number; timer: ReturnType<typeof setTimeout> }
  >();
  function remove(id: string) {
    const item = jobs.get(id);
    if (item) {
      clearTimeout(item.timer);
      jobs.delete(id);
    }
  }
  return {
    clear() {
      jobs.forEach((_, id) => remove(id));
    },
    async open(job: PrintJob) {
      const id = crypto.randomUUID();
      jobs.set(id, {
        job,
        expires: Date.now() + 60000,
        timer: setTimeout(() => remove(id), 60000),
      });
      try {
        await chrome.tabs.create({ url: chrome.runtime.getURL('/print.html?job=' + id) });
      } catch {
        remove(id);
        throw new Error('PRINT_FAILED');
      }
    },
    receive(
      id: string,
      sender: chrome.runtime.MessageSender,
      reply: (response: PrintJobResponse) => void,
    ) {
      if (!isOwnSender(sender) || sender.url !== chrome.runtime.getURL('/print.html?job=' + id))
        return;
      const item = jobs.get(id);
      remove(id);
      if (item && Date.now() < item.expires) reply({ ok: true, job: item.job });
    },
  };
}
