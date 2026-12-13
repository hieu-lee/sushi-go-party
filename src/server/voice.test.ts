import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { RoomConnection } from '../client/net/connection';
import { VoiceChat, type AudioSink, type PeerConnectionLike, type VoiceEnvironment } from '../client/net/voice';
import { createSushiServer, type SushiServer } from './app';
import { iceConfigFromEnv } from './ice';

/** Voice signaling over the real socket server; only the browser media stack (RTCPeerConnection, microphone) is faked. */

class FakeTrack {
  enabled = true;
  stopped = false;
  stop(): void {
    this.stopped = true;
  }
}

class FakeStream {
  readonly track = new FakeTrack();
  getTracks(): FakeTrack[] {
    return [this.track];
  }
  getAudioTracks(): FakeTrack[] {
    return [this.track];
  }
}

class FakePeerConnection implements PeerConnectionLike {
  signalingState = 'stable';
  connectionState = 'new';
  localDescription: { type: string; sdp?: string } | null = null;
  onicecandidate: PeerConnectionLike['onicecandidate'] = null;
  onnegotiationneeded: PeerConnectionLike['onnegotiationneeded'] = null;
  ontrack: PeerConnectionLike['ontrack'] = null;
  onconnectionstatechange: PeerConnectionLike['onconnectionstatechange'] = null;
  closed = false;
  tracksAdded = 0;
  remoteSet = false;
  localSet = false;
  private serial = 0;

  /** Like a browser, "negotiationneeded" is a queued task delivered only while signalingState is stable. */
  private negotiationPending = false;

  addTrack(): void {
    this.tracksAdded += 1;
    this.negotiationPending = true;
    setTimeout(() => this.fireNegotiation(), 0);
  }
  private fireNegotiation(): void {
    if (!this.negotiationPending || this.signalingState !== 'stable' || this.closed) return;
    this.negotiationPending = false;
    this.onnegotiationneeded?.(new Event('negotiationneeded'));
  }
  async setLocalDescription(): Promise<void> {
    const type = this.signalingState === 'have-remote-offer' ? 'answer' : 'offer';
    this.serial += 1;
    this.localDescription = { type, sdp: `sdp-${type}-${this.serial}` };
    this.signalingState = type === 'offer' ? 'have-local-offer' : 'stable';
    this.localSet = true;
    this.settle();
  }
  async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    if (description.type === 'offer') {
      // like a browser: an offer arriving in have-local-offer implicitly rolls the local offer back
      this.signalingState = 'have-remote-offer';
    } else if (description.type === 'answer') {
      if (this.signalingState !== 'have-local-offer') throw new Error('answer without offer');
      this.signalingState = 'stable';
    }
    this.remoteSet = true;
    this.settle();
  }
  async addIceCandidate(): Promise<void> {
    if (!this.remoteSet) throw new Error('candidate before remote description');
  }
  restartIce(): void {}
  close(): void {
    this.closed = true;
  }
  private settle(): void {
    setTimeout(() => this.fireNegotiation(), 0);
    if (this.signalingState === 'stable' && this.localSet && this.remoteSet && this.connectionState !== 'connected') {
      this.connectionState = 'connected';
      this.ontrack?.({ streams: [new FakeStream() as unknown as MediaStream] } as unknown as RTCTrackEvent);
      this.onconnectionstatechange?.(new Event('connectionstatechange'));
    }
  }
}

interface Rig {
  voice: VoiceChat;
  connection: RoomConnection;
  peerConnections: FakePeerConnection[];
  sinks: { srcObject: unknown; removed: boolean }[];
  mic: FakeStream[];
}

const servers: SushiServer[] = [];
const connections: RoomConnection[] = [];
const voices: VoiceChat[] = [];

after(async () => {
  voices.forEach((v) => v.dispose());
  connections.forEach((c) => c.dispose());
  await Promise.all(servers.map((s) => s.close()));
});

function rig(url: string, overrides: Partial<VoiceEnvironment> = {}): Rig {
  const connection = new RoomConnection({ url, reconnectDelayMs: 20 });
  connections.push(connection);
  const peerConnections: FakePeerConnection[] = [];
  const sinks: Rig['sinks'] = [];
  const mic: FakeStream[] = [];
  const env: VoiceEnvironment = {
    isSecureContext: true,
    getUserMedia: async () => {
      const stream = new FakeStream();
      mic.push(stream);
      return stream as unknown as MediaStream;
    },
    createPeerConnection: () => {
      const pc = new FakePeerConnection();
      peerConnections.push(pc);
      return pc;
    },
    createAudioSink: (): AudioSink => {
      const sink = { srcObject: null as unknown, removed: false, play: async () => {}, remove: () => void (sink.removed = true) };
      sinks.push(sink);
      return sink as unknown as AudioSink;
    },
    randomNonce: () => crypto.randomUUID(),
    ...overrides,
  };
  const voice = new VoiceChat(connection, { env });
  voices.push(voice);
  connection.subscribe((state) => voice.update(state.view, state.iceServers));
  return { voice, connection, peerConnections, sinks, mic };
}

async function until(condition: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!condition()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function seatedRigs(names: string[], overrides: (index: number) => Partial<VoiceEnvironment> = () => ({})): Promise<{ rigs: Rig[]; ids: string[] }> {
  const server = createSushiServer({ ice: iceConfigFromEnv({}) });
  servers.push(server);
  const { url } = await server.listen(0, '127.0.0.1');
  const rigs = names.map((_, i) => rig(url, overrides(i)));
  const first = await rigs[0]!.connection.create(names[0]!);
  for (const [i, r] of rigs.entries()) if (i > 0) await r.connection.join(first.code, names[i]!);
  await until(() => rigs.every((r) => r.connection.state.view?.players.length === names.length), 'roster');
  return { rigs, ids: rigs.map((r) => r.connection.state.view!.selfId) };
}

describe('voice mesh over the room socket', () => {
  it('connects two seats that enable voice at the same instant and delivers audio', async () => {
    const { rigs, ids } = await seatedRigs(['A', 'B']);
    const [a, b] = rigs as [Rig, Rig];
    await Promise.all([a.voice.enable(), b.voice.enable()]);
    await until(() => a.voice.state.peers[ids[1]!] === 'connected' && b.voice.state.peers[ids[0]!] === 'connected', 'both connected');
    assert.equal(a.peerConnections.length, 1);
    assert.equal(b.peerConnections.length, 1);
    assert.equal(a.sinks[0]!.srcObject instanceof FakeStream, true);
    assert.equal(a.voice.state.status, 'on');
    assert.equal(a.mic[0]!.track.enabled, true);
    assert.equal(a.voice.toggleMic(), false);
    assert.equal(a.mic[0]!.track.enabled, false);
    assert.equal(a.voice.state.micEnabled, false);
    assert.equal(a.voice.toggleMic(), true);
  });

  it('shows who is talking from the audio each seat hears, with a short hold between words', async () => {
    // A hears B's stream at `heard` and its own microphone at `own`; B has no meters and sees no one talking.
    const levels = { heard: 0, own: 0 };
    const mine = new WeakSet<object>();
    const { rigs, ids } = await seatedRigs(['A', 'B'], (i) =>
      i === 0
        ? {
            getUserMedia: async () => {
              const stream = new FakeStream();
              mine.add(stream);
              return stream as unknown as MediaStream;
            },
            createMeter: (stream) => ({ level: () => (mine.has(stream) ? levels.own : levels.heard), close: () => undefined }),
          }
        : {},
    );
    const [a, b] = rigs as [Rig, Rig];
    const [idA, idB] = ids as [string, string];
    await Promise.all([a.voice.enable(), b.voice.enable()]);
    await until(() => a.voice.state.peers[idB] === 'connected', 'connected');
    assert.equal(a.voice.state.speaking.length, 0);
    levels.heard = 0.2;
    await until(() => a.voice.state.speaking.includes(idB), 'B heard talking');
    levels.heard = 0.02;
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.ok(a.voice.state.speaking.includes(idB), 'a quieter stretch above the stop level keeps the speaker up');
    levels.heard = 0;
    const quiet = Date.now();
    await until(() => !a.voice.state.speaking.includes(idB), 'B stops talking');
    assert.ok(Date.now() - quiet >= 300, 'the speaker stays up through a short pause');
    levels.own = 0.2;
    await until(() => a.voice.state.speaking.includes(idA), 'A hears itself talking');
    a.voice.toggleMic();
    await until(() => !a.voice.state.speaking.includes(idA), 'a muted microphone is not talking');
    a.voice.toggleMic();
    levels.heard = 0.2;
    await until(() => a.voice.state.speaking.length === 2, 'both talking');
    a.voice.disable();
    assert.deepEqual(a.voice.state.speaking, []);
    assert.deepEqual(b.voice.state.speaking, [], 'without meters nobody is shown talking');
  });

  it('only connects seats that opted in, and lets a late joiner connect to everyone', async () => {
    const { rigs, ids } = await seatedRigs(['A', 'B', 'C']);
    const [a, b, c] = rigs as [Rig, Rig, Rig];
    await a.voice.enable();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(b.peerConnections.length, 0, 'B never consented so no connection and no microphone');
    assert.equal(b.mic.length, 0);
    assert.deepEqual(a.voice.state.peers, {});
    await b.voice.enable();
    await until(() => a.voice.state.peers[ids[1]!] === 'connected' && b.voice.state.peers[ids[0]!] === 'connected', 'A-B connected');
    await c.voice.enable();
    await until(
      () => c.voice.state.peers[ids[0]!] === 'connected' && c.voice.state.peers[ids[1]!] === 'connected' && a.voice.state.peers[ids[2]!] === 'connected' && b.voice.state.peers[ids[2]!] === 'connected',
      'full mesh',
    );
    assert.equal(c.peerConnections.length, 2);
  });

  it('rejoins voice after leaving and reclaiming a reserved game seat', async () => {
    const { rigs, ids } = await seatedRigs(['A', 'B']);
    const a = rigs[0]!;
    const b = rigs[1]!;
    const code = a.connection.state.view!.code;
    await a.connection.start();
    await Promise.all([a.voice.enable(), b.voice.enable()]);
    await until(() => a.voice.state.peers[ids[1]!] === 'connected' && b.voice.state.peers[ids[0]!] === 'connected', 'initial voice');
    await b.connection.leave();
    await until(() => a.connection.state.view?.players.find(p => p.id === ids[1])?.connected === false, 'reserved seat offline');
    await b.connection.resume(code);
    await b.voice.enable();
    await until(() => a.voice.state.peers[ids[1]!] === 'connected' && b.voice.state.peers[ids[0]!] === 'connected', 'rejoined voice');
    assert.equal(a.peerConnections.length, 2);
    assert.equal(b.peerConnections.length, 2);
    assert.equal(b.mic[0]!.track.stopped, true);
    assert.equal(b.mic[1]!.track.enabled, true);
  });

  it('tears down on disable (bye), on leaving the table and on dispose', async () => {
    const { rigs, ids } = await seatedRigs(['A', 'B', 'C']);
    const [a, b, c] = rigs as [Rig, Rig, Rig];
    // Establish B-C first so the surviving connection is known regardless of signaling order.
    await Promise.all([b.voice.enable(), c.voice.enable()]);
    await until(() => b.voice.state.peers[ids[2]!] === 'connected', 'B-C connected');
    const [toC] = b.peerConnections, [audioC] = b.sinks;
    await a.voice.enable();
    await until(() => [a, b, c].every((r) => Object.values(r.voice.state.peers).filter((s) => s === 'connected').length === 2), 'mesh');
    a.voice.disable();
    assert.equal(a.voice.state.status, 'off');
    assert.deepEqual(a.voice.state.peers, {});
    assert.equal(a.mic[0]!.track.stopped, true);
    assert.ok(a.peerConnections.every((pc) => pc.closed));
    await until(() => b.voice.state.peers[ids[0]!] === undefined && c.voice.state.peers[ids[0]!] === undefined, 'peers hear bye');
    assert.equal(b.peerConnections.find((pc) => pc !== toC)?.closed, true);
    assert.equal(b.sinks.find((sink) => sink !== audioC)?.removed, true);
    assert.equal(toC.closed, false);
    assert.equal(audioC.removed, false);
    assert.equal(b.voice.state.peers[ids[2]!], 'connected', 'B-C stays up');

    await c.connection.leave();
    await until(() => c.voice.state.status === 'off', 'leaving the table ends voice');
    await until(() => b.voice.state.peers[ids[2]!] === undefined, 'B drops C');
    assert.equal(toC.closed, true);
    assert.equal(audioC.removed, true);
    b.voice.dispose();
    assert.equal(b.mic[0]!.track.stopped, true);
  });

  it('stops a late microphone after disable, leaving the room, or disposal', async () => {
    for (const cancel of [(v: VoiceChat) => v.disable(), (v: VoiceChat) => v.update(null, []), (v: VoiceChat) => v.dispose()]) {
      const mic = new FakeStream();
      let approve = () => {};
      const pending = new Promise<void>((resolve) => { approve = resolve; });
      const r = rig('http://127.0.0.1:1', { getUserMedia: async () => {
        await pending;
        return mic as unknown as MediaStream;
      }});
      const enabling = r.voice.enable();
      assert.equal(r.voice.state.status, 'requesting');
      cancel(r.voice);
      approve();
      await enabling;
      assert.equal(r.voice.state.status, 'off');
      assert.equal(mic.track.stopped, true);
      assert.deepEqual(r.voice.state.peers, {});
    }
  });

  it('explains why voice is unavailable instead of failing silently', async () => {
    const { rigs } = await seatedRigs(['A', 'B', 'C', 'D']);
    const insecure = rig('http://127.0.0.1:1', { isSecureContext: false });
    await insecure.voice.enable();
    assert.equal(insecure.voice.state.status, 'insecure');
    assert.match(insecure.voice.state.message ?? '', /https/);
    assert.equal(insecure.mic.length, 0);

    const unsupported = rig('http://127.0.0.1:1', { getUserMedia: null });
    await unsupported.voice.enable();
    assert.equal(unsupported.voice.state.status, 'unsupported');

    const denied = rig('http://127.0.0.1:1', { getUserMedia: async () => Promise.reject(new DOMException('no', 'NotAllowedError')) });
    await denied.voice.enable();
    assert.equal(denied.voice.state.status, 'denied');
    assert.match(denied.voice.state.message ?? '', /blocked/);

    const missing = rig('http://127.0.0.1:1', { getUserMedia: async () => Promise.reject(new DOMException('none', 'NotFoundError')) });
    await missing.voice.enable();
    assert.equal(missing.voice.state.status, 'error');
    void rigs;
  });
});
