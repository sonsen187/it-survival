import type {
  ClientMsg,
  EndMsg,
  LobbyMsg,
  ServerMsg,
  SnapshotMsg,
  StartMsg,
  WelcomeMsg,
} from '@is/protocol';

const WS_URL = `ws://${location.hostname}:8080`;

export class Net {
  ws: WebSocket | null = null;
  /** Artificial round-trip delay in ms, from ?lag=150. */
  lag = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('lag') ?? 0) : 0;
  rtt = 0;
  lastTick = 0;
  playerCount = 0;

  onWelcome: (msg: WelcomeMsg) => void = () => {};
  onLobby: (msg: LobbyMsg) => void = () => {};
  onStart: (msg: StartMsg) => void = () => {};
  onSnapshot: (msg: SnapshotMsg) => void = () => {};
  onEnd: (msg: EndMsg) => void = () => {};

  connect(): void {
    const ws = new WebSocket(WS_URL);
    this.ws = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ t: 'join', name: `guest${Math.floor(Math.random() * 1000)}` }));
      this.pingLoop();
    };

    ws.onmessage = (ev) => {
      let msg: ServerMsg;
      try {
        msg = JSON.parse(ev.data as string) as ServerMsg;
      } catch {
        return;
      }
      if (this.lag > 0) window.setTimeout(() => this.handle(msg), this.lag / 2);
      else this.handle(msg);
    };
  }

  private handle(msg: ServerMsg): void {
    switch (msg.t) {
      case 'welcome':
        this.onWelcome(msg);
        break;
      case 'lobby':
        this.onLobby(msg);
        break;
      case 'start':
        this.onStart(msg);
        break;
      case 'snapshot':
        this.lastTick = msg.tick;
        this.playerCount = msg.players.length;
        this.onSnapshot(msg);
        break;
      case 'end':
        this.onEnd(msg);
        break;
      case 'pong':
        this.rtt = performance.now() - msg.t0;
        break;
      case 'error':
        console.warn('[server]', msg.msg);
        break;
    }
  }

  send(msg: ClientMsg): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const data = JSON.stringify(msg);
    if (this.lag > 0) {
      window.setTimeout(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data);
      }, this.lag / 2);
    } else {
      ws.send(data);
    }
  }

  private pingLoop(): void {
    const tick = () => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this.send({ t: 'ping', t0: performance.now() });
      window.setTimeout(tick, 1000);
    };
    window.setTimeout(tick, 500);
  }
}
