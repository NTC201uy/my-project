// Unthrottled Web Worker Autonomous Heartbeat + Real OS/Browser Notifications
// Browsers throttle setInterval in background tabs—a dedicated Web Worker keeps
// Zohar & Yuki's autonomous pulse alive and sends real OS notifications when they reach out!

export class AutonomousHeartbeatWorker {
  private worker: Worker | null = null;

  start(intervalMs: number, onTick: () => void): void {
    this.stop();
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined') return;
    try {
      const code = `setInterval(() => postMessage({ type: 'tick', ts: Date.now() }), ${Math.max(15000, intervalMs)});`;
      const blob = new Blob([code], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = () => onTick();
      this.worker = worker;
    } catch {
      // CSP or Worker unsupported
    }
  }

  stop(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

export async function requestOsNotifications(): Promise<NotificationPermission> {
  if (typeof Notification === 'undefined') return 'denied';
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

export function sendOsNotification(title: string, body: string): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible') return; // only notify when user is in another tab/app!
  try {
    new Notification(title, { body: body.slice(0, 140), silent: false });
  } catch {
    // ignore OS block
  }
}
