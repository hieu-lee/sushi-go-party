import type { IceServer, RoomView, VoiceSignal } from '../shared/protocol';

/**
 * Browser voice chat: an audio-only WebRTC mesh between the seats of one table, signaled through the room
 * socket (`voice:signal`, scoped to the table by the server).
 *
 * ```ts
 * const voice = new VoiceChat(connection);                 // connection: RoomConnection
 * connection.subscribe((s) => voice.update(s.view, s.iceServers));
 * micButton.onclick = () => (voice.state.status === 'on' ? voice.toggleMic() : voice.enable());
 * ```
 *
 * Nothing is captured until `enable()` is called from a user gesture; that call is the consent step and triggers
 * the browser's own microphone prompt. Peers only connect to seats that also enabled voice (each side announces
 * itself with a `hello` signal), and negotiation follows the WebRTC "perfect negotiation" pattern so both sides
 * may offer at once without deadlock.
 */

export type VoiceStatus = 'off' | 'requesting' | 'on' | 'denied' | 'insecure' | 'unsupported' | 'error';
export type PeerStatus = 'connecting' | 'connected' | 'failed';

export interface VoiceState {
  status: VoiceStatus;
  /** Your microphone is sending audio (false = muted). */
  micEnabled: boolean;
  /** Seats you hear, by player id. */
  peers: Record<string, PeerStatus>;
  /** Human readable explanation for denied / insecure / unsupported / error. */
  message: string | null;
}

/** Where signals go and come from. `RoomConnection` implements this. */
export interface SignalChannel {
  signal(to: string, signal: VoiceSignal): Promise<void>;
  onVoiceSignal(handler: (from: string, signal: VoiceSignal) => void): () => void;
}

/** The slice of RTCPeerConnection used here (the DOM type satisfies it; tests can fake it). */
export interface PeerConnectionLike {
  readonly signalingState: string;
  readonly connectionState: string;
  readonly localDescription: { type: string; sdp?: string } | null;
  onicecandidate: ((event: RTCPeerConnectionIceEvent) => void) | null;
  onnegotiationneeded: ((event: Event) => void) | null;
  ontrack: ((event: RTCTrackEvent) => void) | null;
  onconnectionstatechange: ((event: Event) => void) | null;
  addTrack(track: MediaStreamTrack, stream: MediaStream): unknown;
  setLocalDescription(description?: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  addIceCandidate(candidate: RTCIceCandidateInit | null): Promise<void>;
  restartIce(): void;
  close(): void;
}

export interface AudioSink {
  srcObject: MediaProvider | null;
  play(): Promise<void>;
  remove(): void;
}

export interface VoiceEnvironment {
  isSecureContext: boolean;
  getUserMedia: ((constraints: MediaStreamConstraints) => Promise<MediaStream>) | null;
  createPeerConnection(iceServers: IceServer[]): PeerConnectionLike;
  createAudioSink(): AudioSink;
  randomNonce(): string;
}

function browserEnvironment(container: HTMLElement | undefined): VoiceEnvironment {
  const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  return {
    isSecureContext: typeof isSecureContext === 'boolean' ? isSecureContext : false,
    getUserMedia: devices?.getUserMedia ? (constraints) => devices.getUserMedia(constraints) : null,
    createPeerConnection: (iceServers) => new RTCPeerConnection({ iceServers }),
    createAudioSink: () => {
      const audio = document.createElement('audio');
      audio.autoplay = true;
      audio.setAttribute('playsinline', '');
      audio.hidden = true;
      (container ?? document.body).appendChild(audio);
      return audio;
    },
    randomNonce: () => crypto.randomUUID(),
  };
}

interface Peer {
  id: string;
  pc: PeerConnectionLike;
  audio: AudioSink;
  /** The remote session nonce from its hello, if one arrived. */
  nonce: string | null;
  /** Perfect negotiation: the polite side yields on an offer collision. */
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  status: PeerStatus;
  iceRestarted: boolean;
}

type Listener = (state: Readonly<VoiceState>) => void;

export class VoiceChat {
  private current: VoiceState = { status: 'off', micEnabled: true, peers: {}, message: null };
  private readonly env: VoiceEnvironment;
  private readonly listeners = new Set<Listener>();
  private readonly peers = new Map<string, Peer>();
  /** Seats we already announced ourselves to; cleared when they go offline so they hear us again on return. */
  private readonly greeted = new Set<string>();
  private readonly unsubscribe: () => void;
  private nonce: string;
  private stream: MediaStream | null = null;
  private selfId: string | null = null;
  private iceServers: IceServer[] = [];
  private present: ReadonlySet<string> = new Set();
  private enabling: Promise<void> | null = null;
  private captureGeneration = 0;
  private disposed = false;

  constructor(
    private readonly channel: SignalChannel,
    options: { container?: HTMLElement; env?: VoiceEnvironment } = {},
  ) {
    this.env = options.env ?? browserEnvironment(options.container);
    this.nonce = this.env.randomNonce();
    this.unsubscribe = channel.onVoiceSignal((from, signal) => void this.handleSignal(from, signal));
  }

  get state(): Readonly<VoiceState> {
    return this.current;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Feed every connection update: tracks who is seated/online and drops voice when you leave the table. */
  update(view: RoomView | null, iceServers: IceServer[]): void {
    this.iceServers = iceServers;
    if (!view) {
      this.selfId = null;
      this.present = new Set();
      this.disable();
      return;
    }
    this.selfId = view.selfId;
    this.present = new Set(view.players.filter((p) => p.connected && p.id !== view.selfId).map((p) => p.id));
    const seated = new Set(view.players.map((p) => p.id));
    for (const id of [...this.peers.keys()]) if (!seated.has(id)) this.closePeer(id);
    for (const id of [...this.greeted]) if (!this.present.has(id)) this.greeted.delete(id);
    if (this.current.status === 'on') this.greetPresent();
  }

  /** Ask for the microphone (consent) and join the table's voice mesh. Call from a click handler. */
  enable(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.enabling) return this.enabling;
    const generation = ++this.captureGeneration;
    this.enabling = this.startCapture(generation).finally(() => {
      if (generation === this.captureGeneration) this.enabling = null;
    });
    return this.enabling;
  }

  /** Leave voice: tell peers, close connections, release the microphone. */
  disable(): void {
    this.captureGeneration += 1;
    this.enabling = null;
    if (this.current.status === 'off') return;
    for (const id of this.peers.keys()) void this.channel.signal(id, { bye: true }).catch(() => undefined);
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    this.greeted.clear();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.patch({ status: 'off', peers: {}, message: null });
  }

  /** Mute/unmute your microphone while staying connected. Returns whether the mic is now live. */
  toggleMic(): boolean {
    const micEnabled = !this.current.micEnabled;
    this.stream?.getAudioTracks().forEach((track) => (track.enabled = micEnabled));
    this.patch({ micEnabled });
    return micEnabled;
  }

  dispose(): void {
    this.disposed = true;
    this.disable();
    this.unsubscribe();
    this.listeners.clear();
  }

  private async startCapture(generation: number): Promise<void> {
    if (this.current.status === 'on') return;
    if (!this.env.isSecureContext) {
      return this.patch({ status: 'insecure', message: 'Voice needs a secure page. Open the https:// table link (or use localhost).' });
    }
    if (!this.env.getUserMedia) {
      return this.patch({ status: 'unsupported', message: 'This browser cannot capture a microphone.' });
    }
    this.patch({ status: 'requesting', message: null });
    let stream: MediaStream;
    try {
      stream = await this.env.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    } catch (error) {
      if (generation !== this.captureGeneration) return;
      const blocked = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      return this.patch(
        blocked
          ? { status: 'denied', message: "Microphone access was blocked. Allow it in your browser's site settings to talk." }
          : { status: 'error', message: 'No microphone could be opened.' },
      );
    }
    if (generation !== this.captureGeneration) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    this.nonce = this.env.randomNonce();
    this.stream.getAudioTracks().forEach((track) => (track.enabled = this.current.micEnabled));
    this.patch({ status: 'on' });
    this.greetPresent();
  }

  private greetPresent(): void {
    for (const id of this.present) {
      if (this.greeted.has(id)) continue;
      this.greeted.add(id);
      this.send(id, { hello: this.nonce });
    }
  }

  private send(to: string, signal: VoiceSignal): void {
    void this.channel.signal(to, signal).catch(() => undefined);
  }

  private async handleSignal(from: string, signal: VoiceSignal): Promise<void> {
    if (this.current.status !== 'on' || !this.selfId) return;
    try {
      if ('hello' in signal) {
        const existing = this.peers.get(from);
        if (existing?.nonce === signal.hello) return;
        if (existing && existing.nonce === null) {
          // Their offer beat their hello here: same session, keep the negotiation already in flight.
          existing.nonce = signal.hello;
        } else {
          if (existing) this.closePeer(from);
          this.createPeer(from, signal.hello);
        }
        this.greeted.add(from);
        this.send(from, { hello: this.nonce });
      } else if ('bye' in signal) {
        this.closePeer(from);
        this.greeted.delete(from);
      } else {
        const peer = this.peers.get(from) ?? this.createPeer(from, null);
        if ('description' in signal) await this.applyDescription(peer, signal.description);
        else await this.applyCandidate(peer, signal.candidate);
      }
    } catch {
      this.markPeer(from, 'failed');
    }
  }

  private async applyDescription(peer: Peer, description: Extract<VoiceSignal, { description: unknown }>['description']): Promise<void> {
    const collision = description.type === 'offer' && (peer.makingOffer || peer.pc.signalingState !== 'stable');
    peer.ignoreOffer = !peer.polite && collision;
    if (peer.ignoreOffer) return;
    await peer.pc.setRemoteDescription(description);
    if (description.type === 'offer') {
      await peer.pc.setLocalDescription();
      this.sendDescription(peer);
    }
  }

  private async applyCandidate(peer: Peer, candidate: Extract<VoiceSignal, { candidate: unknown }>['candidate']): Promise<void> {
    try {
      await peer.pc.addIceCandidate(
        candidate === null
          ? null
          : { candidate: candidate.candidate, sdpMid: candidate.sdpMid ?? null, sdpMLineIndex: candidate.sdpMLineIndex ?? null, usernameFragment: candidate.usernameFragment ?? undefined },
      );
    } catch (error) {
      if (!peer.ignoreOffer) throw error;
    }
  }

  private sendDescription(peer: Peer): void {
    const local = peer.pc.localDescription;
    if (!local) return;
    const type = local.type;
    if (type !== 'offer' && type !== 'answer' && type !== 'pranswer' && type !== 'rollback') return;
    this.send(peer.id, { description: { type, sdp: local.sdp } });
  }

  private createPeer(id: string, nonce: string | null): Peer {
    const selfId = this.selfId ?? '';
    const pc = this.env.createPeerConnection(this.iceServers);
    const audio = this.env.createAudioSink();
    const peer: Peer = { id, pc, audio, nonce, polite: selfId < id, makingOffer: false, ignoreOffer: false, status: 'connecting', iceRestarted: false };
    this.peers.set(id, peer);
    this.stream?.getTracks().forEach((track) => this.stream && pc.addTrack(track, this.stream));

    pc.onnegotiationneeded = () => {
      // One seat starts the initial offer; both may renegotiate after the first answer.
      if (peer.polite && pc.localDescription === null) return;
      void (async () => {
        try {
          peer.makingOffer = true;
          await pc.setLocalDescription();
          this.sendDescription(peer);
        } catch {
          this.markPeer(id, 'failed');
        } finally {
          peer.makingOffer = false;
        }
      })();
    };
    pc.onicecandidate = ({ candidate }) => {
      if (this.peers.get(id) !== peer) return;
      if (candidate === null) return this.send(id, { candidate: null });
      const init = candidate.toJSON();
      this.send(id, {
        candidate: {
          candidate: init.candidate ?? '',
          sdpMid: init.sdpMid ?? null,
          sdpMLineIndex: init.sdpMLineIndex ?? null,
          usernameFragment: init.usernameFragment ?? null,
        },
      });
    };
    pc.ontrack = ({ streams }) => {
      audio.srcObject = streams[0] ?? null;
      void audio.play().catch(() => undefined);
    };
    pc.onconnectionstatechange = () => {
      if (this.peers.get(id) !== peer) return;
      if (pc.connectionState === 'connected') this.markPeer(id, 'connected');
      else if (pc.connectionState === 'failed') {
        this.markPeer(id, 'failed');
        if (!peer.iceRestarted) {
          peer.iceRestarted = true;
          pc.restartIce();
        }
      } else if (pc.connectionState === 'connecting') this.markPeer(id, 'connecting');
    };
    this.patch({ peers: { ...this.current.peers, [id]: 'connecting' } });
    return peer;
  }

  private markPeer(id: string, status: PeerStatus): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    peer.status = status;
    this.patch({ peers: { ...this.current.peers, [id]: status } });
  }

  private closePeer(id: string): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.pc.onicecandidate = peer.pc.onnegotiationneeded = peer.pc.ontrack = peer.pc.onconnectionstatechange = null;
    peer.pc.close();
    peer.audio.srcObject = null;
    peer.audio.remove();
    const { [id]: _removed, ...rest } = this.current.peers;
    this.patch({ peers: rest });
  }

  private patch(change: Partial<VoiceState>): void {
    this.current = { ...this.current, ...change };
    this.listeners.forEach((listener) => listener(this.current));
  }
}
