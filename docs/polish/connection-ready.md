# Connection start

Scope: `src/client/connection.ts`, `src/server/rooms.test.ts` (`RoomConnection client`).

## Problem

`create`, `join` and `resume` started `socket.timeout(requestTimeoutMs).emitWithAck(...)` right after `socket.connect()`. Socket.IO starts that acknowledgement timer while the socket is still opening its transport and namespace. A slow start used up the request budget before the request reached the server. The client reported `You are offline.` and disconnected the still-connecting socket. A saved seat stayed stranded until a manual retry.

## Fix

`RoomConnection.ready()` waits for the socket `connect` event before those three requests send. The acknowledgement timeout starts only after that.

- A slow connection start no longer counts against `requestTimeoutMs`. Socket.IO still bounds each attempt itself (default 20 s) and emits `connect_error`, which is reported as `offline`.
- A server that connects but never acknowledges still reports `timeout` after `requestTimeoutMs`.
- A forced close of the attempt, such as a concurrent `leave()` that times out and disconnects the socket, also settles the wait with `offline`. So does a `leave()` called after the request started: it overtakes the request, which then never seats the client.
- `dispose()` settles a pending wait with `offline` and removes its listeners. Every request checks for disposal, and create/join/resume also for a later `leave()`, at the emit boundary, so a client disposed while its connection comes up rejects with `offline` instead of waiting for the request timeout.
- Once the transport is open the namespace admission gets `requestTimeoutMs`; a server that never admits the socket reports `offline`.
- A failed wait with no seat disconnects the socket, as a failed request did before.
- `act`, `leave`, `signal`, the menu and the reconnect `reclaim` loop are unchanged.

## Test

`recovers a saved seat when the transport starts slower than the request timeout` holds every HTTP request of a real `createSushiServer()` behind a forwarding proxy for 800 ms with `requestTimeoutMs: 200`. WebSocket upgrades are refused, so polling carries the session. On the old source `resume()` rejects with `RequestError` `You are offline.`. With the fix it resolves the same seat and hand.

`stops waiting for a connection that never starts when the client is disposed` uses a 60 s request timeout. On the old source the pending `create()` never settles.
