import {
  MESSAGE_HANDLER,
  PROTOCOL_VERSION,
  RECEIVE_GLOBAL,
  type NativeMessage,
  type PageMessageType,
} from './protocol';

/** Sends one message to native. */
export type PostMessage = (message: Record<string, unknown>) => void;

type Listener<T extends NativeMessage['type']> = (message: Extract<NativeMessage, { type: T }>) => void;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** The page's end of protocol v2: posts messages, matches replies to requests and dispatches native pushes. */
export class Bridge {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<(message: NativeMessage) => void>>();

  constructor(private readonly postMessage: PostMessage) {}

  /** A bridge over the app's `webxr` message handler, receiving through `window.__webxrIOS.receive`. */
  static connect(win: Window = window): Bridge | null {
    const handler = (win as unknown as WebKitWindow).webkit?.messageHandlers?.[MESSAGE_HANDLER];
    if (!handler) return null;
    const bridge = new Bridge((message) => handler.postMessage(message));
    Object.defineProperty(win, RECEIVE_GLOBAL, {
      value: Object.freeze({ receive: (message: NativeMessage) => bridge.receive(message) }),
      configurable: true,
    });
    return bridge;
  }

  post(type: PageMessageType, body: Record<string, unknown> = {}): void {
    this.postMessage({ ...body, v: PROTOCOL_VERSION, type });
  }

  request<T>(type: PageMessageType, body: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.postMessage({ ...body, v: PROTOCOL_VERSION, type, id });
    });
  }

  on<T extends NativeMessage['type']>(type: T, listener: Listener<T>): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    const wrapped = listener as (message: NativeMessage) => void;
    set.add(wrapped);
    return () => set.delete(wrapped);
  }

  receive(message: NativeMessage): void {
    if (message.type === 'reply') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.ok) {
        pending.resolve(message.result);
      } else {
        pending.reject(new DOMException(message.error?.message ?? 'Request failed', message.error?.name ?? 'OperationError'));
      }
      return;
    }
    for (const listener of [...(this.listeners.get(message.type) ?? [])]) listener(message);
  }
}

interface WebKitWindow {
  webkit?: { messageHandlers?: Record<string, { postMessage(message: unknown): void } | undefined> };
}
