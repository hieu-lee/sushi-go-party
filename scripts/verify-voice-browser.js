// Run the default export in a task-owned Chromium page on the dev server.
// Generated audio replaces the microphone; sockets, codecs, ICE and RTP are real.
export default async function verifyVoice() {
  const { RoomConnection } = await import('/src/client/connection.ts');
  const { VoiceChat } = await import('/src/client/voice.ts');
  const rigs = [];
  const audio = new AudioContext();
  const until = async (check, label) => {
    const deadline = Date.now() + 15000;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  };
  try {
    for (let index = 0; index < 3; index++) {
      const saved = new Map();
      const connection = new RoomConnection({ storage: {
        getItem: key => saved.get(key) ?? null,
        setItem: (key, value) => saved.set(key, value),
        removeItem: key => saved.delete(key),
      }});
      const pcs = [];
      const tracks = [];
      const voice = new VoiceChat(connection, { env: {
        isSecureContext,
        getUserMedia: async () => {
          const oscillator = audio.createOscillator();
          oscillator.frequency.value = 220 + index * 110;
          const sink = audio.createMediaStreamDestination();
          oscillator.connect(sink);
          oscillator.start();
          tracks.push(...sink.stream.getTracks());
          return sink.stream;
        },
        createPeerConnection: iceServers => {
          const pc = new RTCPeerConnection({ iceServers });
          pcs.push(pc);
          return pc;
        },
        createAudioSink: () => {
          const sink = document.createElement('audio');
          sink.muted = true;
          document.body.appendChild(sink);
          return sink;
        },
        randomNonce: () => crypto.randomUUID(),
      }});
      const unsubscribe = connection.subscribe(state => voice.update(state.view, state.iceServers));
      rigs.push({ connection, voice, pcs, tracks, unsubscribe });
    }
    const host = await rigs[0].connection.create('Voice proof A');
    await rigs[1].connection.join(host.code, 'Voice proof B');
    await rigs[2].connection.join(host.code, 'Voice proof C');
    await rigs[0].connection.start();
    if (rigs.some(rig => rig.voice.state.status !== 'off')) throw new Error('Voice captured before consent');
    // Fix the enable order so the polite seat starts first.
    rigs.sort((a, b) => a.connection.state.view.selfId.localeCompare(b.connection.state.view.selfId));
    await Promise.all(rigs.map(rig => rig.voice.enable()));
    await until(() => rigs.every(rig => Object.values(rig.voice.state.peers).length === 2 && Object.values(rig.voice.state.peers).every(state => state === 'connected')), 'three-seat mesh');
    let packets = [];
    await until(async () => {
      packets = await Promise.all(rigs.flatMap(rig => rig.pcs.filter(pc => pc.connectionState === 'connected').map(async pc => {
        let received = 0;
        (await pc.getStats()).forEach(stat => { if (stat.type === 'inbound-rtp' && stat.kind === 'audio') received += stat.packetsReceived; });
        return received;
      })));
      return packets.length === 6 && packets.every(n => n > 0);
    }, 'audio RTP on all six directed links');
    rigs[0].voice.toggleMic();
    if (rigs[0].voice.state.micEnabled || rigs[0].tracks.some(track => track.enabled)) throw new Error('Mute did not disable the track');
    rigs[2].voice.disable();
    await until(() => rigs.slice(0, 2).every(rig => Object.keys(rig.voice.state.peers).length === 1), 'voice leave');
    await rigs[1].connection.leave();
    await rigs[1].connection.resume(host.code);
    await rigs[1].voice.enable();
    await until(() => rigs.slice(0, 2).every(rig => Object.values(rig.voice.state.peers).length === 1 && Object.values(rig.voice.state.peers)[0] === 'connected'), 'voice after seat reclaim');
    await until(async () => {
      const received = await Promise.all(rigs.slice(0, 2).map(async rig => {
        const pc = rig.pcs.findLast(pc => pc.connectionState === 'connected');
        if (!pc) return false;
        let packets = 0;
        (await pc.getStats()).forEach(stat => { if (stat.type === 'inbound-rtp' && stat.kind === 'audio') packets += stat.packetsReceived; });
        return packets > 0;
      }));
      return received.every(Boolean);
    }, 'rejoined audio RTP');
    return { seats: 3, directedLinks: packets.length, inboundAudioPackets: packets, mute: 'passed', leave: 'passed', rejoin: 'passed', microphone: 'generated test tone' };
  } finally {
    for (const rig of rigs) {
      rig.unsubscribe();
      rig.voice.dispose();
      await rig.connection.leave().catch(() => {});
      rig.connection.dispose();
    }
    await audio.close();
  }
}
