import type { GrokReport } from '@agy-monitor/shared'
export function openUsageMirror(path:string): undefined | {
  report(): GrokReport
  events(start:number,page:number): unknown[]
  close(): void
}
